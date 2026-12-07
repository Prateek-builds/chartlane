# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SMTP configuration and mail delivery for ChartLane jobs."""

import os
import smtplib
from dataclasses import dataclass, field
from email.message import EmailMessage
from typing import List, Optional, Tuple


class MailNotConfigured(Exception):
    """Raised when SMTP delivery has not been configured."""


@dataclass
class MailSettings:
    """Connection settings for an SMTP server."""

    host: str
    port: int = 587
    sender: str = ""
    user: str = ""
    password: str = field(default="", repr=False)
    starttls: bool = True
    ssl: bool = False

    @classmethod
    def from_env(cls) -> "MailSettings":
        """Read SMTP settings from the process environment."""
        return cls(
            host=os.environ.get("CHARTLANE_SMTP_HOST", ""),
            port=int(os.environ.get("CHARTLANE_SMTP_PORT", "587")),
            sender=os.environ.get("CHARTLANE_SMTP_FROM", ""),
            user=os.environ.get("CHARTLANE_SMTP_USER", ""),
            password=os.environ.get("CHARTLANE_SMTP_PASSWORD", ""),
            starttls=_environment_flag("CHARTLANE_SMTP_STARTTLS", True),
            ssl=_environment_flag("CHARTLANE_SMTP_SSL", False),
        )


def _environment_flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    value = raw.strip().lower()
    if value in {"1", "true", "yes", "on"}:
        return True
    if value in {"0", "false", "no", "off"}:
        return False
    raise ValueError("%s must be a boolean value" % name)


def _check_header(value: str, description: str) -> None:
    if not isinstance(value, str):
        raise ValueError("%s must be a string" % description)
    if "\r" in value or "\n" in value:
        raise ValueError("%s must not contain CR or LF" % description)


def send_mail(
    to: List[str],
    subject: str,
    text: str,
    html: Optional[str] = None,
    attachments: Optional[List[Tuple[str, bytes, str]]] = None,
    settings: Optional[MailSettings] = None,
) -> None:
    """Send an email, raising ``MailNotConfigured`` without an SMTP host."""
    if to is None or isinstance(to, (str, bytes)):
        raise ValueError("recipients must be a list of addresses")
    try:
        recipients = list(to)
    except TypeError as exc:
        raise ValueError("recipients must be a list of addresses") from exc

    if not recipients:
        raise ValueError("at least one recipient is required")
    for address in recipients:
        _check_header(address, "recipient address")
        if "@" not in address:
            raise ValueError("invalid recipient address: %s" % address)
    _check_header(subject, "subject")

    if settings is None:
        settings = MailSettings.from_env()
    if not settings.host:
        raise MailNotConfigured("SMTP is not configured: set CHARTLANE_SMTP_HOST")
    _check_header(settings.sender, "sender address")

    message = EmailMessage()
    message["From"] = settings.sender
    message["To"] = ", ".join(recipients)
    message["Subject"] = subject
    message.set_content(text)
    if html is not None:
        message.add_alternative(html, subtype="html")

    for filename, content, mimetype in attachments or []:
        try:
            maintype, subtype = mimetype.split("/", 1)
        except (AttributeError, ValueError) as exc:
            raise ValueError("invalid attachment mimetype: %r" % (mimetype,)) from exc
        if not maintype or not subtype:
            raise ValueError("invalid attachment mimetype: %r" % (mimetype,))
        message.add_attachment(
            content,
            maintype=maintype,
            subtype=subtype,
            filename=filename,
        )

    smtp_class = smtplib.SMTP_SSL if settings.ssl else smtplib.SMTP
    client = smtp_class(settings.host, settings.port, timeout=30)
    try:
        client.ehlo()
        if settings.starttls and not settings.ssl:
            client.starttls()
            client.ehlo()
        if settings.user:
            client.login(settings.user, settings.password or "")
        client.send_message(message, to_addrs=recipients)
    finally:
        # Cleanup must not hide a delivery exception. SMTP.quit normally closes
        # the socket itself; close is also called for incomplete SMTP fakes and
        # for connections whose QUIT command fails.
        try:
            client.quit()
        except Exception:
            pass
        try:
            client.close()
        except Exception:
            pass
