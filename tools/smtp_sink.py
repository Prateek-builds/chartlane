#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Minimal SMTP sink that records received messages as JSON lines."""

import argparse
import base64
import email
import json
import socketserver
import threading
from email import policy
from typing import List, Optional


def _address(argument: str) -> Optional[str]:
    argument = argument.strip()
    if not argument.startswith("<") or ">" not in argument:
        return None
    return argument[1:argument.index(">")]


def _save_message(server, sender: str, recipients: List[str], raw: bytes) -> None:
    message = email.message_from_bytes(raw, policy=policy.default)
    attachments = []
    for part in message.walk():
        if part.get_content_disposition() != "attachment":
            continue
        payload = part.get_payload(decode=True) or b""
        attachments.append({
            "filename": part.get_filename() or "",
            "contentType": part.get_content_type(),
            "size": len(payload),
        })

    record = {
        "from": sender,
        "to": list(recipients),
        "raw": base64.b64encode(raw).decode("ascii"),
        "subject": str(message.get("Subject", "")),
        "attachments": attachments,
    }
    with server.write_lock:
        with open(server.out_path, "a", encoding="utf-8") as output:
            output.write(json.dumps(record) + "\n")


class SMTPHandler(socketserver.StreamRequestHandler):
    def _reply(self, text: str) -> None:
        self.connection.sendall((text + "\r\n").encode("ascii"))

    def handle(self) -> None:
        self._reply("220 127.0.0.1 SMTP sink")
        sender: Optional[str] = None
        recipients: List[str] = []

        while True:
            line = self.rfile.readline()
            if not line:
                return
            text = line.decode("utf-8", "replace").strip()
            command = text.upper()

            if command.startswith("EHLO") or command.startswith("HELO"):
                self._reply("250 127.0.0.1")
            elif command.startswith("MAIL FROM:"):
                address = _address(text[len("MAIL FROM:"):])
                if address is None:
                    self._reply("501 Invalid sender")
                else:
                    sender = address
                    recipients = []
                    self._reply("250 OK")
            elif command.startswith("RCPT TO:"):
                if sender is None:
                    self._reply("503 Need MAIL FROM first")
                    continue
                address = _address(text[len("RCPT TO:"):])
                if address is None:
                    self._reply("501 Invalid recipient")
                else:
                    recipients.append(address)
                    self._reply("250 OK")
            elif command == "DATA":
                if sender is None or not recipients:
                    self._reply("503 Need MAIL FROM and RCPT TO first")
                    continue
                self._reply("354 End data with <CRLF>.<CRLF>")
                chunks = []
                while True:
                    data_line = self.rfile.readline()
                    if not data_line:
                        return
                    if data_line in (b".\r\n", b".\n", b"."):
                        break
                    if data_line.startswith(b"."):
                        data_line = data_line[1:]
                    chunks.append(data_line)
                _save_message(self.server, sender, recipients, b"".join(chunks))
                sender = None
                recipients = []
                self._reply("250 OK")
            elif command == "RSET":
                sender = None
                recipients = []
                self._reply("250 OK")
            elif command == "NOOP":
                self._reply("250 OK")
            elif command == "QUIT":
                self._reply("221 Bye")
                return
            else:
                self._reply("502 Command not implemented")


class SMTPSink(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, port: int, out_path: str):
        self.out_path = out_path
        self.write_lock = threading.Lock()
        super().__init__(("127.0.0.1", port), SMTPHandler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    server = SMTPSink(args.port, args.out)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
