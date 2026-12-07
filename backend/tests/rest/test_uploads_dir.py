# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.rest import uploads
from tests.rest.conftest import Rest, source_site, rest  # noqa: F401
from tests.server.conftest import api  # noqa: F401


def chunk_body(data):
    boundary = "CHUNKB0UND"
    out = (
        b"--"
        + boundary.encode()
        + b"\r\nContent-Disposition: name=\"request_payload\"\r\n"
        + b"Content-Type: text/xml\r\n\r\n\r\n"
    )
    out += (
        b"--"
        + boundary.encode()
        + b"\r\nContent-Disposition: name=\"tableau_file\"; filename=\"chunk\"\r\n"
        + b"Content-Type: application/octet-stream\r\n\r\n"
        + data
        + b"\r\n"
    )
    out += b"--" + boundary.encode() + b"--\r\n"
    return out, {"Content-Type": "multipart/mixed; boundary=%s" % boundary}


def test_uploads_dir_env_priority(monkeypatch, tmp_path):
    upload_dir = tmp_path / "explicit-uploads"
    extract_dir = tmp_path / "shared-extracts"
    chartlane_home = tmp_path / "chartlane-home"

    monkeypatch.setenv("CHARTLANE_UPLOAD_DIR", str(upload_dir))
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(extract_dir))
    monkeypatch.setenv("CHARTLANE_HOME", str(chartlane_home))

    assert uploads._uploads_dir() == upload_dir
    assert upload_dir.is_dir()

    monkeypatch.delenv("CHARTLANE_UPLOAD_DIR")
    assert uploads._uploads_dir() == extract_dir / "_uploads"
    assert (extract_dir / "_uploads").is_dir()

    monkeypatch.delenv("CHARTLANE_EXTRACT_DIR")
    assert uploads._uploads_dir() == chartlane_home / "uploads"
    assert (chartlane_home / "uploads").is_dir()


def test_uploads_dir_default_home(monkeypatch, tmp_path):
    for name in ("CHARTLANE_UPLOAD_DIR", "CHARTLANE_EXTRACT_DIR", "CHARTLANE_HOME"):
        monkeypatch.delenv(name, raising=False)

    home = tmp_path / "user-home"
    monkeypatch.setattr(uploads.Path, "home", classmethod(lambda cls: home))

    directory = uploads._uploads_dir()
    assert directory == home / ".chartlane" / "uploads"
    assert directory.is_dir()


def test_extract_dir_shares_chunks_between_clients(api, rest, source_site, monkeypatch, tmp_path):
    monkeypatch.delenv("CHARTLANE_UPLOAD_DIR", raising=False)
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path))

    admin = rest.as_("admin")
    response = admin.post(rest.url("/fileUploads"))
    assert response.status_code == 201, response.text
    upload_id = response.json()["fileUpload"]["uploadSessionId"]

    part_path = tmp_path / "_uploads" / (upload_id + ".part")
    assert part_path.is_file()
    assert part_path.read_bytes() == b""

    # A new Rest helper creates a new TestClient and signs in the same user,
    # simulating a request routed to another API replica with the same volume.
    other_replica = Rest(api).as_("admin")
    chunk = b"chunk written through another replica"
    body, headers = chunk_body(chunk)
    response = other_replica.put(
        rest.url("/fileUploads/%s" % upload_id),
        content=body,
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["fileUpload"]["fileSize"] == str(len(chunk))
    assert part_path.read_bytes() == chunk
