# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import base64
import email
import json
import smtplib
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from email import policy
from email.message import EmailMessage
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[3] / "tools" / "smtp_sink.py"


class SMTPSinkTest(unittest.TestCase):
    def test_message_with_attachment(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        with tempfile.TemporaryDirectory() as directory:
            out_path = Path(directory) / "messages.jsonl"
            process = subprocess.Popen([
                sys.executable,
                str(SCRIPT),
                "--port",
                str(port),
                "--out",
                str(out_path),
            ])
            try:
                deadline = time.monotonic() + 5
                while True:
                    if process.poll() is not None:
                        self.fail("SMTP sink exited before listening")
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                            break
                    except OSError:
                        if time.monotonic() >= deadline:
                            self.fail("SMTP sink did not start")
                        time.sleep(0.02)

                payload = b"\x00\x01attachment"
                message = EmailMessage()
                message["From"] = "sender@example.com"
                message["To"] = "recipient@example.com"
                message["Subject"] = "Sink test"
                message.set_content("Body text")
                message.add_attachment(
                    payload,
                    maintype="application",
                    subtype="octet-stream",
                    filename="hello.bin",
                )

                with smtplib.SMTP("127.0.0.1", port, timeout=5) as client:
                    client.send_message(message)

                deadline = time.monotonic() + 5
                while not out_path.exists() or not out_path.read_text(encoding="utf-8").strip():
                    if time.monotonic() >= deadline:
                        self.fail("SMTP sink did not write a message")
                    time.sleep(0.02)

                lines = out_path.read_text(encoding="utf-8").splitlines()
                self.assertEqual(len(lines), 1)
                record = json.loads(lines[0])
                self.assertEqual(record["from"], "sender@example.com")
                self.assertEqual(record["to"], ["recipient@example.com"])
                self.assertEqual(record["subject"], "Sink test")
                self.assertEqual(record["attachments"], [{
                    "filename": "hello.bin",
                    "contentType": "application/octet-stream",
                    "size": len(payload),
                }])

                raw = base64.b64decode(record["raw"], validate=True)
                parsed = email.message_from_bytes(raw, policy=policy.default)
                attachments = [
                    part for part in parsed.walk()
                    if part.get_content_disposition() == "attachment"
                ]
                self.assertEqual(len(attachments), 1)
                self.assertEqual(attachments[0].get_payload(decode=True), payload)
            finally:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    unittest.main()
