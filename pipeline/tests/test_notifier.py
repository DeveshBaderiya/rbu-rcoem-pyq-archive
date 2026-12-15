import json
import urllib.error
from pathlib import Path
from unittest.mock import patch

from pyq_pipeline.cli import main
from pyq_pipeline.notifier import (
    format_change_summary,
    read_github_gist_json,
    send_change_email,
    update_github_gist,
)


def test_format_change_summary():
    subject, body = format_change_summary(
        status={"host": "ftp.example.invalid", "checked_at": "2026-11-30T00:00:00Z", "diff_hash": "abc123"},
        added=[{"ftp_path": "/B. E/CSE/OS.pdf", "size": 12345}],
        modified=[],
        removed=[],
        site_url="https://deveshbaderiya.github.io/projects/1249/",
        repo_url="https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive",
    )
    assert "1 new / 0 updated" in subject
    assert "/B. E/CSE/OS.pdf" in body
    assert "abc123" in body


def test_cmd_notify_uses_github_issue_without_smtp_password(tmp_path: Path, monkeypatch):
    diff_path = tmp_path / "ftp-diff.json"
    diff_path.write_text(
        json.dumps(
            {
                "status": {
                    "host": "ftp.example.invalid",
                    "checked_at": "2026-11-30T00:00:00Z",
                    "changed": True,
                    "diff_hash": "deadbeef01",
                },
                "added": [{"ftp_path": "/B. E/CSE/AI.pdf", "size": 999}],
                "modified": [],
                "removed": [],
            }
        ),
        encoding="utf-8",
    )

    monkeypatch.delenv("SMTP_PASS", raising=False)
    monkeypatch.setenv("GH_TOKEN", "dummy-token")
    monkeypatch.setenv("GITHUB_REPOSITORY", "DeveshBaderiya/rbu-rcoem-pyq-archive")

    captured = {}

    class FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return json.dumps({"html_url": "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/1"}).encode()

    def fake_urlopen(req, timeout=20):
        captured["url"] = req.full_url
        captured["body"] = json.loads(req.data.decode("utf-8"))
        return FakeResp()

    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        rc = main(["notify", "--diff-file", str(diff_path)])

    assert rc == 0
    assert captured["url"] == "https://api.github.com/repos/DeveshBaderiya/rbu-rcoem-pyq-archive/issues"
    assert captured["body"]["assignees"] == ["DeveshBaderiya"]
    assert "1 new / 0 updated" in captured["body"]["title"]


def test_read_github_gist_json_authenticates_and_skips_duplicate_hash(tmp_path: Path, monkeypatch, capsys):
    diff_path = tmp_path / "ftp-diff.json"
    diff_path.write_text(
        json.dumps(
            {
                "status": {
                    "host": "ftp.example.invalid",
                    "checked_at": "2026-12-01T00:00:00Z",
                    "changed": True,
                    "diff_hash": "already123",
                },
                "added": [{"ftp_path": "/B. E/CSE/AI.pdf", "size": 999}],
                "modified": [],
                "removed": [],
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("GIST_TOKEN", "gist-secret")
    monkeypatch.setenv("FTP_STATUS_GIST_ID", "gist-id-1")
    monkeypatch.delenv("LAST_NOTIFIED_HASH", raising=False)

    seen_headers = {}

    class FakeGistResp:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            return json.dumps(
                {"files": {"notified-state.json": {"content": json.dumps({"last_notified_hash": "already123"})}}}
            ).encode("utf-8")

    def fake_urlopen(req, timeout=15):
        seen_headers.update(dict(req.header_items()))
        return FakeGistResp()

    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        data = read_github_gist_json("gist-id-1", "notified-state.json")
        assert data == {"last_notified_hash": "already123"}
        assert seen_headers.get("Authorization") == "Bearer gist-secret"
        rc = main(["notify", "--diff-file", str(diff_path)])

    assert rc == 0
    assert "already notified" in capsys.readouterr().out


def test_update_github_gist_retries_transient_503_and_sends_smtp(monkeypatch):
    attempts = 0
    sleeps = []

    class FakePatchResp:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    def fake_urlopen(req, timeout=20):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise urllib.error.HTTPError(req.full_url, 503, "Service Unavailable", {}, None)
        return FakePatchResp()

    monkeypatch.setattr("pyq_pipeline.notifier.time.sleep", sleeps.append)
    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        update_github_gist("gist-id-1", "tok", {"ftp-status.json": {"ok": True}})

    assert attempts == 2
    assert sleeps == [1.0]

    sent_messages = []

    class FakeSMTP:
        def __init__(self, host, port, timeout=20):
            assert host == "smtp.gmail.com"
            assert port == 465

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def login(self, user, password):
            assert user == "bot@example.com"
            assert password == "app-pw"

        def send_message(self, msg):
            sent_messages.append(msg)

    monkeypatch.setenv("SMTP_USER", "bot@example.com")
    monkeypatch.setenv("SMTP_PASS", "app-pw")
    monkeypatch.setenv("NOTIFY_EMAIL", "owner@example.com")
    with patch("pyq_pipeline.notifier.smtplib.SMTP_SSL", FakeSMTP):
        send_change_email(
            status={"host": "ftp.example.invalid", "checked_at": "now", "diff_hash": "h1"},
            added=[{"ftp_path": "/a.pdf", "size": 42}],
            modified=[],
            removed=[],
            site_url="https://example.com",
            repo_url="https://github.com/o/r",
        )

    assert len(sent_messages) == 1
    assert sent_messages[0]["To"] == "owner@example.com"
    assert "1 new / 0 updated" in sent_messages[0]["Subject"]
