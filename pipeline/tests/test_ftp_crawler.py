import ftplib
from unittest.mock import Mock

import pytest
from pyq_pipeline.config import PipelineConfig
from pyq_pipeline.ftp_crawler import (
    RemoteEntry,
    ResilientFTPClient,
    compute_diff,
    crawl_with_fallback,
    load_manifest,
    normalize_ftp_path,
    parse_list_line,
    save_manifest,
)


def test_ftp_client_handles_ftp_errors_in_listing_and_download(tmp_path):
    ftp = Mock()
    ftp.cwd.side_effect = ftplib.error_perm("550 File unavailable")
    client = ResilientFTPClient("example.invalid")
    client._ftp = ftp

    with pytest.raises(RuntimeError, match="Failed listing FTP directory"):
        client.list_dir("/", retries=1)

    ftp.retrbinary.side_effect = ftplib.error_perm("550 File unavailable")
    with pytest.raises(RuntimeError, match="Failed downloading"):
        client.download_file("/missing.pdf", tmp_path / "missing.pdf", retries=1)


def test_ftp_download_retries_when_initial_connection_fails(tmp_path, monkeypatch):
    ftp = Mock()
    ftp.retrbinary.side_effect = lambda _command, write, blocksize: write(b"pdf")
    client = ResilientFTPClient("example.invalid", timeout=1)
    attempts = 0

    def connect():
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise TimeoutError("temporary connection timeout")
        client._ftp = ftp

    monkeypatch.setattr(client, "connect", connect)

    output = client.download_file("/paper.pdf", tmp_path / "paper.pdf", retries=2)

    assert output.read_bytes() == b"pdf"
    assert attempts == 2


def test_ftp_listing_reconnects_with_cp1252_after_decode_error(monkeypatch):
    first_ftp = Mock()
    first_ftp.retrlines.side_effect = UnicodeDecodeError(
        "utf-8", b"\x96", 0, 1, "invalid start byte"
    )
    second_ftp = Mock()
    clients = iter([first_ftp, second_ftp])
    monkeypatch.setattr(ftplib, "FTP", lambda timeout: next(clients))
    client = ResilientFTPClient("example.invalid", timeout=1)

    assert client.list_dir("/", retries=2) == []

    assert second_ftp.encoding == "cp1252"
    second_ftp.retrlines.assert_called_once()
    client.close()


def test_ftp_download_toggles_encoding_on_550(tmp_path, monkeypatch):
    first_ftp = Mock()
    first_ftp.retrbinary.side_effect = ftplib.error_perm("550 The system cannot find the file specified.")
    second_ftp = Mock()
    second_ftp.retrbinary.side_effect = lambda _cmd, write, blocksize: write(b"pdf-bytes")
    clients = iter([first_ftp, second_ftp])
    monkeypatch.setattr(ftplib, "FTP", lambda timeout: next(clients))
    client = ResilientFTPClient("example.invalid", timeout=1)

    out = client.download_file("/MBA(INTEGRATED)/E \u2013 COMMERCE.pdf", tmp_path / "ecom.pdf", retries=2)
    assert out.read_bytes() == b"pdf-bytes"
    assert second_ftp.encoding == "cp1252"
    client.close()


def test_walk_pdfs_partitions_root_entries_without_duplicates(monkeypatch):
    listings = {
        "/": [
            RemoteEntry("/A", 0, "", "A", True),
            RemoteEntry("/B", 0, "", "B", True),
            RemoteEntry("/root.pdf", 10, "", "root.pdf"),
        ],
        "/A": [RemoteEntry("/A/a.pdf", 10, "", "a.pdf"), RemoteEntry("/A/branch", 0, "", "branch", True)],
        "/B": [RemoteEntry("/B/b.pdf", 10, "", "b.pdf"), RemoteEntry("/B/branch", 0, "", "branch", True)],
        "/A/branch": [RemoteEntry("/A/branch/REGULAR", 0, "", "REGULAR", True)],
        "/B/branch": [RemoteEntry("/B/branch/REGULAR", 0, "", "REGULAR", True)],
        "/A/branch/REGULAR": [RemoteEntry("/A/branch/REGULAR/SUMMER-2015", 0, "", "SUMMER-2015", True)],
        "/B/branch/REGULAR": [RemoteEntry("/B/branch/REGULAR/SUMMER-2015", 0, "", "SUMMER-2015", True)],
        "/A/branch/REGULAR/SUMMER-2015": [RemoteEntry("/A/branch/REGULAR/SUMMER-2015/a.pdf", 10, "", "a.pdf")],
        "/B/branch/REGULAR/SUMMER-2015": [RemoteEntry("/B/branch/REGULAR/SUMMER-2015/b.pdf", 10, "", "b.pdf")],
    }
    results = []

    for shard_index in range(2):
        client = ResilientFTPClient("example.invalid")
        monkeypatch.setattr(client, "list_dir", lambda path: listings.get(path, []))
        results.extend(
            entry.ftp_path
            for entry in client.walk_pdfs(partition=(shard_index, 2))
        )

    assert sorted(results) == [
        "/A/a.pdf",
        "/A/branch/REGULAR/SUMMER-2015/a.pdf",
        "/B/b.pdf",
        "/B/branch/REGULAR/SUMMER-2015/b.pdf",
        "/root.pdf",
    ]
    assert len(results) == len(set(results))


def test_walk_pdfs_stops_discovery_after_enough_shard_directories(monkeypatch):
    listings = {
        "/": [RemoteEntry("/A", 0, "", "A", True), RemoteEntry("/B", 0, "", "B", True)],
        "/A": [
            RemoteEntry(f"/A/{index}", 0, "", str(index), True)
            for index in range(4)
        ],
        "/B": [],
    }
    for index in range(4):
        directory = f"/A/{index}"
        listings[directory] = [
            RemoteEntry(f"{directory}/nested", 0, "", "nested", True)
        ]
        listings[f"{directory}/nested"] = [
            RemoteEntry(f"{directory}/nested/paper.pdf", 10, "", "paper.pdf")
        ]

    calls = []
    results = []
    for shard_index in range(2):
        client = ResilientFTPClient("example.invalid")

        def list_dir(path):
            calls.append(path)
            return listings.get(path, [])

        monkeypatch.setattr(client, "list_dir", list_dir)
        results.extend(
            entry.ftp_path
            for entry in client.walk_pdfs(partition=(shard_index, 2))
        )

    assert sorted(results) == [
        f"/A/{index}/nested/paper.pdf" for index in range(4)
    ]
    assert all(calls.count(f"/A/{index}") == 1 for index in range(4))


def test_parse_iis_list_lines():
    dir_line = "05-02-26  02:50PM       <DIR>          B. E"
    file_line = "03-25-15 01:56PM               209682  DATA STRUCTURE AND PROGRAM DESIGN.pdf"

    d = parse_list_line(dir_line, "/")
    assert d is not None
    assert d.is_dir is True
    assert d.name == "B. E"
    assert d.ftp_path == "/B. E"

    f = parse_list_line(file_line, "/B. E/CSE/MAKE - UP/SUMMER - 2013")
    assert f is not None
    assert f.is_dir is False
    assert f.size == 209682
    assert f.name == "DATA STRUCTURE AND PROGRAM DESIGN.pdf"
    assert f.ftp_path == "/B. E/CSE/MAKE - UP/SUMMER - 2013/DATA STRUCTURE AND PROGRAM DESIGN.pdf"


def test_normalize_ftp_path_variants():
    p1 = normalize_ftp_path(
        "/B. E/AI AND APPLICATION/MAKE-UP/WINTER-2025/THIRD SEMESTER(RBU)/MACHINE LEARNING.pdf"
    )
    assert p1.program == "B. E"
    assert p1.program_slug == "be"
    assert p1.branch == "AI AND APPLICATION"
    assert p1.exam_type == "Make-Up"
    assert p1.session == "Winter"
    assert p1.year == 2025
    assert p1.semester_hint == 3
    assert p1.release_tag == "pyqs-be-2025"

    p2 = normalize_ftp_path(
        "/B. E/FIRST YEAR/MAKE-UP/SUMMER-15/ENGINEERING MATHEMATICS - I.pdf"
    )
    assert p2.year == 2015
    assert p2.session == "Summer"
    assert p2.semester_hint == 1
    assert p2.release_tag == "pyqs-be-2015"

    p3 = normalize_ftp_path("/BBA/MAKE -UP/WINTER - 2025/BUSINESS ECONOMICS.pdf")
    assert p3.program == "BBA"
    assert p3.branch == "General"
    assert p3.exam_type == "Make-Up"
    assert p3.session == "Winter"
    assert p3.year == 2025

    p4 = normalize_ftp_path("/RBU MCA/REGULAR/WINTER- 2021/OPERATING SYSTEMS.pdf")
    assert p4.program_slug == "rbu-mca"
    assert p4.exam_type == "Regular"
    assert p4.year == 2021


def test_compute_diff_detects_added_modified_removed():
    manifest = {
        "/B. E/CSE/REGULAR/SUMMER-2024/OS.pdf": {
            "ftp_path": "/B. E/CSE/REGULAR/SUMMER-2024/OS.pdf",
            "size": 1000,
            "mtime_str": "05-01-24 10:00AM",
        },
        "/B. E/CSE/REGULAR/SUMMER-2024/OLD.pdf": {
            "ftp_path": "/B. E/CSE/REGULAR/SUMMER-2024/OLD.pdf",
            "size": 2000,
            "mtime_str": "05-01-24 10:00AM",
        },
    }
    remote = [
        RemoteEntry("/B. E/CSE/REGULAR/SUMMER-2024/OS.pdf", 1500, "05-02-24 11:00AM", "OS.pdf"),
        RemoteEntry("/B. E/CSE/REGULAR/SUMMER-2025/AI.pdf", 3000, "05-02-25 11:00AM", "AI.pdf"),
    ]
    diff = compute_diff(remote, manifest, host="ftp.example.invalid")
    assert diff.changed is True
    assert len(diff.added) == 1
    assert diff.added[0]["ftp_path"].endswith("AI.pdf")
    assert len(diff.modified) == 1
    assert diff.modified[0]["ftp_path"].endswith("OS.pdf")
    assert diff.removed == ["/B. E/CSE/REGULAR/SUMMER-2024/OLD.pdf"]
    assert len(diff.diff_hash) == 16


def test_walk_pdfs_parallel_with_graceful_fallback(monkeypatch):
    listings = {
        "/": [
            RemoteEntry("/BE", 0, "", "BE", True),
            RemoteEntry("/MBA", 0, "", "MBA", True),
            RemoteEntry("/MCA", 0, "", "MCA", True),
            RemoteEntry("/root.pdf", 10, "", "root.pdf"),
        ],
        "/BE": [RemoteEntry("/BE/sem1.pdf", 10, "", "sem1.pdf")],
        "/MBA": [RemoteEntry("/MBA/fin.pdf", 10, "", "fin.pdf")],
        "/MCA": [RemoteEntry("/MCA/os.pdf", 10, "", "os.pdf")],
    }
    client = ResilientFTPClient("example.invalid")
    monkeypatch.setattr(client, "list_dir", lambda path: listings.get(path, []))

    class WorkerClient:
        def __init__(self):
            self.closed = False

        def list_dir(self, path):
            if path == "/MCA":
                raise RuntimeError("421 Too many connections from this IP")
            return listings.get(path, [])

        def close(self):
            self.closed = True

    spawned = []

    def spawn():
        w = WorkerClient()
        spawned.append(w)
        return w

    monkeypatch.setattr(client, "_spawn_worker_client", spawn)
    found = [e.ftp_path for e in client.walk_pdfs(max_workers=3)]
    assert found == ["/BE/sem1.pdf", "/MBA/fin.pdf", "/MCA/os.pdf", "/root.pdf"]
    assert len(spawned) == 3
    assert all(w.closed for w in spawned)


def test_parse_unix_list_lines_and_crawl_with_fallback(monkeypatch, tmp_path):
    unix_dir = parse_list_line("drwxr-xr-x 2 ftp ftp 0 May 02 14:50 REGULAR", "/B. E/CSE")
    unix_file = parse_list_line("-rw-r--r-- 1 ftp ftp 12345 Mar 25 13:56 OS.pdf", "/B. E/CSE/REGULAR")
    assert unix_dir is not None and unix_dir.is_dir is True and unix_dir.ftp_path == "/B. E/CSE/REGULAR"
    assert unix_file is not None and unix_file.size == 12345 and unix_file.ftp_path == "/B. E/CSE/REGULAR/OS.pdf"

    tried_hosts = []

    class FakeClient:
        def __init__(self, host, **_kwargs):
            self.host = host

        def connect(self):
            tried_hosts.append(self.host)
            if self.host == "primary.invalid":
                raise TimeoutError("primary offline")
            return "220 Welcome"

        def walk_pdfs(self, **_kwargs):
            return [RemoteEntry("/a.pdf", 10, "", "a.pdf")]

        def close(self):
            pass

    monkeypatch.setattr("pyq_pipeline.ftp_crawler.ResilientFTPClient", FakeClient)

    cfg_with_fallback = PipelineConfig(repo_root=tmp_path, ftp_host="primary.invalid", ftp_fallback_host="lan.invalid")
    host, entries = crawl_with_fallback(cfg_with_fallback)
    assert host == "lan.invalid"
    assert tried_hosts == ["primary.invalid", "lan.invalid"]
    assert len(entries) == 1

    tried_hosts.clear()
    cfg_no_fallback = PipelineConfig(repo_root=tmp_path, ftp_host="primary.invalid", ftp_fallback_host="")
    try:
        crawl_with_fallback(cfg_no_fallback)
        raise AssertionError("Expected RuntimeError when fallback disabled")
    except RuntimeError as exc:
        assert "primary.invalid" in str(exc)
    assert tried_hosts == ["primary.invalid"]


def test_ftp_retries_use_exponential_backoff(tmp_path, monkeypatch):
    from pyq_pipeline import ftp_crawler

    sleeps: list[float] = []
    monkeypatch.setattr(ftp_crawler.time, "sleep", sleeps.append)

    ftp = Mock()
    ftp.cwd.side_effect = ftplib.error_temp("421 temporary failure")
    client = ResilientFTPClient("example.invalid", timeout=1)
    client._ftp = ftp
    monkeypatch.setattr(client, "connect", lambda: (setattr(client, "_ftp", ftp) or "220 OK"))

    with pytest.raises(RuntimeError, match="Failed listing FTP directory"):
        client.list_dir("/", retries=4)
    assert sleeps == [0.5, 1.5, 3.0]

    sleeps.clear()
    ftp.retrbinary.side_effect = ftplib.error_temp("426 transfer aborted")
    with pytest.raises(RuntimeError, match="Failed downloading"):
        client.download_file("/paper.pdf", tmp_path / "paper.pdf", retries=4)
    assert sleeps == [0.5, 1.5, 3.0]


def test_walk_pdfs_parallel_false_runs_sequentially_without_spawning(monkeypatch):
    listings = {
        "/": [
            RemoteEntry("/BE", 0, "", "BE", True),
            RemoteEntry("/MBA", 0, "", "MBA", True),
        ],
        "/BE": [RemoteEntry("/BE/a.pdf", 10, "", "a.pdf")],
        "/MBA": [RemoteEntry("/MBA/b.pdf", 10, "", "b.pdf")],
    }
    client = ResilientFTPClient("example.invalid")
    monkeypatch.setattr(client, "list_dir", lambda path: listings.get(path, []))
    monkeypatch.setattr(
        client,
        "_spawn_worker_client",
        lambda: (_ for _ in ()).throw(AssertionError("_spawn_worker_client must not run when parallel=False")),
    )

    found = [e.ftp_path for e in client.walk_pdfs(max_workers=3, parallel=False)]
    assert found == ["/BE/a.pdf", "/MBA/b.pdf"]


def test_save_manifest_strips_derived_questions_and_parses_sem9_10(tmp_path):
    cfg = PipelineConfig(repo_root=tmp_path)
    save_manifest(
        cfg.manifest_dir,
        {
            "version": 1,
            "records": {
                "/MBA(INTEGRATED)/REGULAR/WINTER-2025/NINTH SEMESTER/STRATEGIC.pdf": {
                    "ftp_path": "/MBA(INTEGRATED)/REGULAR/WINTER-2025/NINTH SEMESTER/STRATEGIC.pdf",
                    "size": 100,
                    "release_url": "https://example.invalid/strategic.pdf",
                    "metadata": {"program_slug": "mba-int", "year": 2025},
                    "questions": [{"q_num": "1", "text": "Derived question should not persist"}],
                }
            },
        },
    )
    loaded = load_manifest(cfg.manifest_dir)
    rec = loaded["records"]["/MBA(INTEGRATED)/REGULAR/WINTER-2025/NINTH SEMESTER/STRATEGIC.pdf"]
    assert "questions" not in rec
    assert rec["release_url"] == "https://example.invalid/strategic.pdf"

    p9 = normalize_ftp_path("/MBA(INTEGRATED)/REGULAR/WINTER-2025/NINTH SEMESTER/STRATEGIC.pdf")
    p10 = normalize_ftp_path("/MBA(INTEGRATED)/REGULAR/SUMMER-2026/10TH SEM/CAPSTONE.pdf")
    assert p9.semester_hint == 9
    assert p10.semester_hint == 10
