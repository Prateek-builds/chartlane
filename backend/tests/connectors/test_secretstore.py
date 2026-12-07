# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.connectors.base import SecretError
from chartlane.connectors.secrets import resolve_secret
from chartlane.connectors import secretstore as s
from tests.server.conftest import db  # noqa: F401


@pytest.fixture(autouse=True)
def _secret(monkeypatch):
    monkeypatch.setenv("CHARTLANE_SECRET", "s" * 48)


def test_roundtrip_and_ciphertext_hides_password(db):
    ref = s.put_secret(db, 1, 7, "svc", "hunter2-pw")
    assert ref.startswith("store:") and len(ref) == 6 + 32
    got = s.get_secret(db, ref)
    assert got == {"user": "svc", "password": "hunter2-pw"}
    row = db.execute(s.sa.text("SELECT ciphertext FROM connection_secrets")).scalar()
    assert "hunter2" not in row and "svc" not in row
    assert s.secret_exists(db, ref) and not s.secret_exists(db, "store:" + "0" * 32)


def test_wrong_key_cannot_decrypt(db, monkeypatch):
    ref = s.put_secret(db, 1, 7, "u", "p")
    monkeypatch.setenv("CHARTLANE_SECRET", "x" * 48)
    with pytest.raises(SecretError):
        s.get_secret(db, ref)


def test_unknown_and_delete(db):
    with pytest.raises(SecretError):
        s.get_secret(db, "store:" + "a" * 32)
    ref = s.put_secret(db, 1, 7, "u", "p")
    assert s.delete_secret(db, ref, owner_id=8) is False        # not the owner
    assert s.get_secret(db, ref)["user"] == "u"
    assert s.delete_secret(db, ref, owner_id=7) is True
    with pytest.raises(SecretError):
        s.get_secret(db, ref)
    assert s.delete_secret(db, ref) is False


def test_resolve_secret_store_scheme(api_secret):
    ref, expected = api_secret
    assert resolve_secret(ref) == expected
    with pytest.raises(SecretError) as e:
        resolve_secret("store:" + "b" * 32)
    assert "b" * 32 not in str(e.value)


@pytest.fixture
def api_secret(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "s.db"))
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    with bootstrap.get_session_factory()() as db:
        ref = s.put_secret(db, 1, 1, "svc", "pw-xyz")
        db.commit()
    yield ref, {"user": "svc", "password": "pw-xyz"}
    bootstrap.reset_factories()
