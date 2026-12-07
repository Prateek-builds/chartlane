# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Handler for queued SMTP mail jobs."""

import base64
import binascii

from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.mailer import MailNotConfigured, send_mail


@register("mail")
def handler(db, job) -> dict:
    """Send the message described by a mail job's JSON payload."""
    payload = job.payload or {}
    recipients = payload.get("to") or []

    try:
        attachments = [
            (
                item["filename"],
                base64.b64decode(item["contentB64"], validate=True),
                item["mimetype"],
            )
            for item in (payload.get("attachments") or [])
        ]
        send_mail(
            recipients,
            payload.get("subject", ""),
            payload.get("text", ""),
            html=payload.get("html"),
            attachments=attachments,
        )
    except (MailNotConfigured, ValueError, binascii.Error) as exc:
        raise PermanentFailure(str(exc)) from exc

    return {"sent": len(recipients)}
