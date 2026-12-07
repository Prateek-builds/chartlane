# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import os
import stat

import pytest
from cryptography.fernet import Fernet

from chartlane.desktop import keychain as keychain_module
from chartlane.desktop.keychain import CredentialStore, CredentialStoreError


class FakeKeyring:
    def __init__(self):
        self.passwords = {}
        self.deleted = []
        self.fail = None
        self.mismatch_probe = False

    def set_password(self, service, account, password):
        if self.fail == "set":
            raise RuntimeError("keyring set failed")
        self.passwords[(service, account)] = password

    def get_password(self, service, account):
        if self.fail == "get":
            raise RuntimeError("keyring get failed")
        if self.mismatch_probe and account.startswith("__chartlane_probe__"):
            return "incorrect-marker"
        return self.passwords.get((service, account))

    def delete_password(self, service, account):
        self.deleted.append((service, account))
        if self.fail == "delete":
            raise RuntimeError("keyring delete failed")
        self.passwords.pop((service, account), None)


@pytest.fixture(autouse=True)
def isolate_system_keyring(monkeypatch):
    """Prevent every test from touching a real desktop keyring."""
    monkeypatch.setattr(keychain_module, "keyring", None)


def test_file_round_trip_is_encrypted_and_persistent(tmp_path):
    path = tmp_path / "nested" / "credentials.json"
    store = CredentialStore(fallback_path=path)
    first = {
        "user": "alice@example.invalid",
        "password": "p@ssword-NEVER-store-plaintext-123",
        "nested": [None, True, 3, {"city": "Montréal"}],
    }
    second = {"token": "token-NEVER-store-plaintext-456", "port": 443}

    assert store.backend_name == "file"
    assert store.get("connection:missing") is None
    store.set("connection:one", first)
    store.set("server:example", second)
    assert store.get("connection:one") == first
    assert store.get("server:example") == second

    raw = path.read_text(encoding="utf-8")
    assert first["password"] not in raw
    assert first["user"] not in raw
    assert second["token"] not in raw
    stored = json.loads(raw)
    assert set(stored) == {"connection:one", "server:example"}
    assert all(isinstance(value, str) for value in stored.values())

    key = store.key_path.read_bytes()
    for account, expected in (
        ("connection:one", first),
        ("server:example", second),
    ):
        plaintext = Fernet(key).decrypt(stored[account].encode("ascii"))
        assert json.loads(plaintext.decode("utf-8")) == expected

    assert store.key_path.parent == path.parent
    if os.name != "nt":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert stat.S_IMODE(store.key_path.stat().st_mode) == 0o600
    assert list(path.parent.glob(path.name + ".*")) == []

    reloaded = CredentialStore(fallback_path=path)
    assert reloaded.get("connection:one") == first
    replacement = {"user": "new@example.invalid", "password": "different@secret"}
    reloaded.set("connection:one", replacement)
    assert reloaded.get("connection:one") == replacement
    reloaded.delete("connection:one")
    assert reloaded.get("connection:one") is None
    assert reloaded.get("server:example") == second
    reloaded.delete("connection:one")
    assert "connection:one" not in json.loads(path.read_text(encoding="utf-8"))


def test_missing_accounts_do_not_create_fallback_files(tmp_path):
    path = tmp_path / "not-created" / "credentials.json"
    store = CredentialStore(fallback_path=path)
    assert store.get("connection:none") is None
    store.delete("connection:none")
    assert not path.exists()
    assert not store.key_path.exists()
    assert not path.parent.exists()


def test_default_fallback_path_uses_chartlane_home(tmp_path, monkeypatch):
    home = tmp_path / "chartlane home"
    monkeypatch.setenv("CHARTLANE_HOME", str(home))
    store = CredentialStore()
    assert store.service == "ChartLane Desktop"
    assert store.fallback_path == home / "credentials.json"
    assert store.key_path == home / "credentials.key"
    store.set("server:host", {"user": "u", "password": "p@ssword"})
    assert store.get("server:host") == {"user": "u", "password": "p@ssword"}
    assert store.fallback_path.is_file()


@pytest.mark.parametrize("account", ["", None, 7])
def test_account_must_be_a_nonempty_string(tmp_path, account):
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    with pytest.raises(ValueError):
        store.get(account)
    with pytest.raises(ValueError):
        store.set(account, {})
    with pytest.raises(ValueError):
        store.delete(account)
    assert not store.fallback_path.exists()


@pytest.mark.parametrize("value", [None, [], "secret", 1])
def test_secret_must_be_a_dict(tmp_path, value):
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    with pytest.raises(TypeError):
        store.set("connection:one", value)


def test_unserializable_secrets_have_sanitized_errors(tmp_path):
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    marker = "do-not-leak@example"
    with pytest.raises(ValueError) as exc_info:
        store.set("connection:one", {"password": marker, "bad": object()})
    assert marker not in str(exc_info.value)
    with pytest.raises(ValueError):
        store.set("connection:one", {"number": float("nan")})
    assert not store.fallback_path.exists()
    assert not store.key_path.exists()


@pytest.mark.parametrize(
    "raw",
    [
        "top-secret-not-json",
        '["top-secret"]',
        '{"connection:one": 7}',
        '{"connection:one": null}',
    ],
)
def test_corrupt_fallback_file_has_sanitized_errors(tmp_path, raw):
    path = tmp_path / "credentials.json"
    path.write_text(raw, encoding="utf-8")
    store = CredentialStore(fallback_path=path)
    with pytest.raises(CredentialStoreError) as exc_info:
        store.get("connection:one")
    assert "top-secret" not in str(exc_info.value)
    assert not store.key_path.exists()


def test_invalid_ciphertext_and_wrong_key_are_sanitized(tmp_path):
    path = tmp_path / "credentials.json"
    account = "connection:one"
    path.write_text(json.dumps({account: "not-a-fernet-token"}), encoding="utf-8")
    store = CredentialStore(fallback_path=path)
    with pytest.raises(CredentialStoreError):
        store.get(account)

    marker = "never-leak@password"
    store.set(account, {"password": marker})
    store.key_path.write_bytes(Fernet.generate_key())
    with pytest.raises(CredentialStoreError) as exc_info:
        store.get(account)
    assert marker not in str(exc_info.value)


def test_invalid_encryption_key_does_not_leak_secret(tmp_path):
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    store.key_path.write_text("not-a-valid-key", encoding="utf-8")
    marker = "never-leak@password"
    with pytest.raises(CredentialStoreError) as exc_info:
        store.set("connection:one", {"password": marker})
    assert marker not in str(exc_info.value)
    assert not store.fallback_path.exists()


def test_atomic_write_failure_cleans_up_and_hides_secret(tmp_path, monkeypatch):
    path = tmp_path / "nested" / "credentials.json"
    store = CredentialStore(fallback_path=path)
    marker = "never-leak@password"

    def fail_replace(*args):
        raise OSError("write failed while handling " + marker)

    monkeypatch.setattr(keychain_module.os, "replace", fail_replace)
    with pytest.raises(CredentialStoreError) as exc_info:
        store.set("connection:one", {"password": marker})
    assert marker not in str(exc_info.value)
    assert not path.exists()
    assert list(path.parent.glob(path.name + ".*")) == []


def test_keyring_probe_and_round_trip(tmp_path, monkeypatch):
    fake = FakeKeyring()
    monkeypatch.setattr(keychain_module, "keyring", fake)
    path = tmp_path / "credentials.json"
    store = CredentialStore(service="svc", fallback_path=path)
    assert store.backend_name == "keyring"
    assert fake.passwords == {}

    secret = {"user": "alice", "password": "p@ssword", "nested": {"a": 1}}
    store.set("connection:one", secret)
    assert set(fake.passwords) == {("svc", "connection:one")}
    payload = fake.passwords[("svc", "connection:one")]
    assert json.loads(payload) == secret
    assert store.get("connection:one") == secret
    assert not path.exists()
    assert not store.key_path.exists()

    store.delete("connection:one")
    assert store.get("connection:one") is None
    store.delete("connection:missing")
    assert store.backend_name == "keyring"
    assert fake.passwords == {}


@pytest.mark.parametrize("failure", ["set", "get", "delete", "mismatch"])
def test_failed_keyring_probe_uses_file(tmp_path, monkeypatch, failure):
    fake = FakeKeyring()
    if failure == "mismatch":
        fake.mismatch_probe = True
    else:
        fake.fail = failure
    monkeypatch.setattr(keychain_module, "keyring", fake)
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    assert store.backend_name == "file"
    secret = {"user": "u", "password": "p@ssword"}
    store.set("connection:one", secret)
    assert store.get("connection:one") == secret
    assert store.fallback_path.is_file()


def test_runtime_keyring_set_failure_switches_to_file(tmp_path, monkeypatch):
    fake = FakeKeyring()
    monkeypatch.setattr(keychain_module, "keyring", fake)
    store = CredentialStore(fallback_path=tmp_path / "credentials.json")
    fake.fail = "set"
    secret = {"user": "u", "password": "p@ssword"}
    store.set("connection:one", secret)
    assert store.backend_name == "file"
    assert store.get("connection:one") == secret
    assert store.fallback_path.is_file()


def test_runtime_keyring_get_failure_reads_fallback(tmp_path, monkeypatch):
    path = tmp_path / "credentials.json"
    secret = {"user": "u", "password": "p@ssword"}
    CredentialStore(service="svc", fallback_path=path).set("connection:one", secret)
    fake = FakeKeyring()
    monkeypatch.setattr(keychain_module, "keyring", fake)
    store = CredentialStore(service="svc", fallback_path=path)
    fake.fail = "get"
    assert store.get("connection:one") == secret
    assert store.backend_name == "file"


def test_runtime_keyring_delete_failure_deletes_fallback(tmp_path, monkeypatch):
    path = tmp_path / "credentials.json"
    CredentialStore(service="svc", fallback_path=path).set(
        "connection:one", {"password": "p@ssword"}
    )
    fake = FakeKeyring()
    monkeypatch.setattr(keychain_module, "keyring", fake)
    store = CredentialStore(service="svc", fallback_path=path)
    fake.fail = "delete"
    store.delete("connection:one")
    assert store.backend_name == "file"
    assert store.get("connection:one") is None


def test_invalid_keyring_payload_does_not_leak_contents(tmp_path, monkeypatch):
    fake = FakeKeyring()
    monkeypatch.setattr(keychain_module, "keyring", fake)
    store = CredentialStore(service="svc", fallback_path=tmp_path / "credentials.json")
    marker = "never-leak@password"
    fake.passwords[("svc", "connection:bad-json")] = (
        '{"password":"' + marker + '"'
    )
    fake.passwords[("svc", "connection:not-a-dict")] = "[]"
    for account in ("connection:bad-json", "connection:not-a-dict"):
        with pytest.raises(CredentialStoreError) as exc_info:
            store.get(account)
        assert marker not in str(exc_info.value)
    assert store.backend_name == "keyring"
