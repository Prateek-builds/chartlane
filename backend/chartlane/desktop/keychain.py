# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Credential storage using the system keyring or an encrypted local file."""

import json
import os
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

from cryptography.fernet import Fernet

try:
    import keyring  # type: ignore
except Exception:
    keyring = None  # type: ignore


class CredentialStoreError(RuntimeError):
    """A storage failure whose message contains no credential material."""


class CredentialStore:
    def __init__(self, service: str = "ChartLane Desktop", fallback_path: Any = None):
        self.service = service
        if fallback_path is None:
            home = os.environ.get("CHARTLANE_HOME")
            base = Path(home).expanduser() if home else Path.home() / ".chartlane"
            fallback_path = base / "credentials.json"
        self.fallback_path = Path(fallback_path).expanduser()
        self._fallback_path = self.fallback_path
        self.key_path = self.fallback_path.with_suffix(".key")
        self._key_path = self.key_path
        self._lock = threading.RLock()
        self._backend = "file"
        self._keyring: Any = None
        if keyring is not None and self._probe_keyring(keyring):
            self._backend = "keyring"
            self._keyring = keyring

    @property
    def backend_name(self) -> str:
        return self._backend

    def _probe_keyring(self, backend: Any) -> bool:
        account = "__chartlane_probe__:" + uuid.uuid4().hex
        marker = uuid.uuid4().hex
        needs_cleanup = True
        try:
            backend.set_password(self.service, account, marker)
            if backend.get_password(self.service, account) != marker:
                return False
            backend.delete_password(self.service, account)
            needs_cleanup = False
            return True
        except Exception:
            return False
        finally:
            if needs_cleanup:
                try:
                    backend.delete_password(self.service, account)
                except Exception:
                    pass

    def _switch_to_file(self) -> None:
        self._backend = "file"
        self._keyring = None

    @staticmethod
    def _validate_account(account: Any) -> None:
        if not isinstance(account, str) or not account:
            raise ValueError("account must be a non-empty string")

    @staticmethod
    def _encode(secret_dict: Any) -> str:
        if not isinstance(secret_dict, dict):
            raise TypeError("secret_dict must be a dict")
        try:
            return json.dumps(
                secret_dict,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
                allow_nan=False,
            )
        except Exception:
            raise ValueError("secret_dict must be JSON serializable") from None

    @staticmethod
    def _decode(payload: Any) -> Dict[str, Any]:
        try:
            value = json.loads(payload)
        except Exception:
            raise CredentialStoreError("stored credential is invalid") from None
        if not isinstance(value, dict):
            raise CredentialStoreError("stored credential is invalid")
        return value

    def set(self, account: str, secret_dict: Dict[str, Any]) -> None:
        self._validate_account(account)
        payload = self._encode(secret_dict)
        with self._lock:
            backend = self._keyring
            if backend is not None:
                try:
                    backend.set_password(self.service, account, payload)
                except Exception:
                    self._switch_to_file()
                else:
                    return
            self._file_set(account, payload)

    def get(self, account: str) -> Optional[Dict[str, Any]]:
        self._validate_account(account)
        with self._lock:
            backend = self._keyring
            if backend is not None:
                try:
                    payload = backend.get_password(self.service, account)
                except Exception:
                    self._switch_to_file()
                else:
                    if payload is None:
                        return None
                    return self._decode(payload)
            return self._file_get(account)

    def delete(self, account: str) -> None:
        self._validate_account(account)
        with self._lock:
            backend = self._keyring
            if backend is not None:
                try:
                    backend.delete_password(self.service, account)
                except Exception:
                    self._switch_to_file()
                else:
                    return
            self._file_delete(account)

    def _read_data(self) -> Dict[str, str]:
        try:
            with self.fallback_path.open("r", encoding="utf-8") as stream:
                data = json.load(stream)
        except FileNotFoundError:
            return {}
        except Exception:
            raise CredentialStoreError("credential store could not be read") from None
        if not isinstance(data, dict) or any(
            not isinstance(key, str) or not isinstance(value, str)
            for key, value in data.items()
        ):
            raise CredentialStoreError("credential store is invalid")
        return data

    def _write_data(self, data: Dict[str, str]) -> None:
        temporary_name: Optional[str] = None
        try:
            self.fallback_path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self.fallback_path.parent),
                prefix=self.fallback_path.name + ".",
                delete=False,
            ) as stream:
                temporary_name = stream.name
                os.chmod(temporary_name, 0o600)
                json.dump(data, stream, sort_keys=True, separators=(",", ":"))
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary_name, str(self.fallback_path))
        except Exception:
            if temporary_name is not None:
                try:
                    os.unlink(temporary_name)
                except OSError:
                    pass
            raise CredentialStoreError("credential store could not be written") from None

    def _fernet(self) -> Fernet:
        try:
            self.key_path.parent.mkdir(parents=True, exist_ok=True)
            try:
                descriptor = os.open(
                    str(self.key_path),
                    os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                    0o600,
                )
            except FileExistsError:
                pass
            else:
                with os.fdopen(descriptor, "wb") as stream:
                    stream.write(Fernet.generate_key())
            os.chmod(str(self.key_path), 0o600)
            return Fernet(self.key_path.read_bytes())
        except Exception:
            raise CredentialStoreError(
                "credential encryption key is unavailable"
            ) from None

    def _file_set(self, account: str, payload: str) -> None:
        data = self._read_data()
        try:
            token = self._fernet().encrypt(payload.encode("utf-8")).decode("ascii")
        except Exception:
            raise CredentialStoreError("credential could not be encrypted") from None
        data[account] = token
        self._write_data(data)

    def _file_get(self, account: str) -> Optional[Dict[str, Any]]:
        token = self._read_data().get(account)
        if token is None:
            return None
        try:
            payload = (
                self._fernet().decrypt(token.encode("ascii")).decode("utf-8")
            )
        except Exception:
            raise CredentialStoreError(
                "stored credential could not be decrypted"
            ) from None
        return self._decode(payload)

    def _file_delete(self, account: str) -> None:
        data = self._read_data()
        if account in data:
            del data[account]
            self._write_data(data)
