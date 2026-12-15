import argparse
import gzip
import json
import sys
from unittest.mock import patch

from pyq_pipeline.cli import (
    _parse_roots,
    build_parser,
    cmd_build_web,
    cmd_check_ftp,
    cmd_merge_shards,
    cmd_sync_shard,
    load_text_cache,
    save_text_cache_by_program,
)
from pyq_pipeline.config import PipelineConfig
from pyq_pipeline.ftp_crawler import (
    RemoteEntry,
    load_manifest,
    normalize_ftp_path,
    save_manifest,
)
from pyq_pipeline.ocr_worker import OcrResult


def test_parse_roots_accepts_unquoted_path_with_spaces():
    args = argparse.Namespace(roots_raw="/B. E/AI AND APPLICATION", roots=None)

    assert _parse_roots(args) == ("/B. E/AI AND APPLICATION",)


def test_parse_roots_accepts_quoted_multiple_roots():
    args = argparse.Namespace(
        roots_raw='"/B. E/AI AND APPLICATION" "/B. E/OTHER"',
        roots=None,
    )

    assert _parse_roots(args) == ("/B. E/AI AND APPLICATION", "/B. E/OTHER")


def test_merge_shards_skips_failed_records(tmp_path, capsys):
    config = PipelineConfig(repo_root=tmp_path)
    shard_dir = tmp_path / "shards"
    shard_dir.mkdir()
    (shard_dir / "shard.json").write_text(
        json.dumps(
            {
                "records": {
                    "/good.pdf": {"ftp_path": "/good.pdf", "size": 10},
                    "/failed.pdf": {"ftp_path": "/failed.pdf", "error": "temporary FTP failure"},
                },
                "texts_by_program": {"be": {"good-id": ["recognized text"]}},
            }
        ),
        encoding="utf-8",
    )
    args = argparse.Namespace(shards_dir=str(shard_dir))

    assert cmd_merge_shards(args, config) == 0

    manifest = load_manifest(config.manifest_dir, config.manifest_path)
    assert set(manifest["records"]) == {"/good.pdf"}
    assert "skipped failed records: 1" in capsys.readouterr().out
    assert (config.state_dir / "texts" / "be.jsonl.gz").exists()


def test_sync_shard_incremental_crawl_after_rename_preserves_and_increments_counters(tmp_path):
    config = PipelineConfig(repo_root=tmp_path)
    old_ftp = "/B. E/CSE/REGULAR/SUMMER-2025/FIFTH SEMESTER/DBMS.pdf"
    mod_ftp = "/B. E/CSE/REGULAR/SUMMER-2025/FIFTH SEMESTER/OS.pdf"
    new_ftp = "/B. E/AIML/REGULAR/SUMMER-2025/FIFTH SEMESTER/DBMS.pdf"

    save_manifest(
        config.manifest_dir,
        {
            "version": 1,
            "records": {
                old_ftp: {
                    "ftp_path": old_ftp,
                    "size": 100,
                    "mtime_str": "01-01-25 10:00AM",
                    "release_url": "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/be_cse_dbms_cst301_sem5_regular_2025-summer_1.pdf",
                    "metadata": {
                        "paper_id": "aaa111111111",
                        "ftp_path": old_ftp,
                        "program": "B. E",
                        "program_slug": "be",
                        "branch": "CSE",
                        "raw_branch": "CSE",
                        "course_id": "be__dbms",
                        "course_code": "CST301",
                        "course_name": "DBMS",
                        "semester": 5,
                        "exam_type": "Regular",
                        "session": "Summer",
                        "year": 2025,
                        "release_tag": "pyqs-be-2025",
                        "release_asset_name": "be_cse_dbms_cst301_sem5_regular_2025-summer_1.pdf",
                    },
                },
                mod_ftp: {
                    "ftp_path": mod_ftp,
                    "size": 100,
                    "mtime_str": "01-01-25 10:00AM",
                    "release_url": "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025-p2/be_cse_os_cst302_sem5_regular_2025-summer_1.pdf",
                    "metadata": {
                        "paper_id": "bbb222222222",
                        "ftp_path": mod_ftp,
                        "program": "B. E",
                        "program_slug": "be",
                        "branch": "CSE",
                        "raw_branch": "CSE",
                        "course_id": "be__os",
                        "course_code": "CST302",
                        "course_name": "OS",
                        "semester": 5,
                        "exam_type": "Regular",
                        "session": "Summer",
                        "year": 2025,
                        "release_tag": "pyqs-be-2025-p2",
                        "release_asset_name": "be_cse_os_cst302_sem5_regular_2025-summer_1.pdf",
                    },
                },
            },
        },
    )

    remote = [
        RemoteEntry(old_ftp, 100, "01-01-25 10:00AM", "DBMS.pdf"),
        RemoteEntry(mod_ftp, 222, "02-01-25 10:00AM", "OS.pdf"),
        RemoteEntry(new_ftp, 333, "03-01-25 10:00AM", "DBMS.pdf"),
    ]
    upload_calls = []

    class FakeFTP:
        def __init__(self, **_kwargs):
            pass

        def download_file(self, _ftp_path, local_path):
            local_path.parent.mkdir(parents=True, exist_ok=True)
            local_path.write_bytes(b"pdf")

        def close(self):
            pass

    mod_paper_id = normalize_ftp_path(mod_ftp).paper_id

    def fake_process_pdf(raw_pdf, ocr_pdf, **_kwargs):
        ocr_pdf.parent.mkdir(parents=True, exist_ok=True)
        ocr_pdf.write_bytes(b"ocr-pdf")
        code = "CST302" if mod_paper_id in raw_pdf.name else "CST301"
        return OcrResult(
            input_path=raw_pdf,
            output_pdf_path=ocr_pdf,
            pages=2,
            page_texts=[f"Fifth Semester B.E. Examination\nCourse Code: {code}\n1. (a) Explain question. [5 Marks]"],
            full_text="",
            chars_per_page=80.0,
            ocr_engine="existing-text",
            sha256="deadbeef",
            low_confidence=False,
        )

    def fake_upload_single(**kwargs):
        upload_calls.append(("clobber", kwargs["tag"], kwargs["asset_name"], kwargs["allow_clobber"]))
        return f"https://github.com/{kwargs['repo']}/releases/download/{kwargs['tag']}/{kwargs['asset_name']}"

    def fake_upload_unique(**kwargs):
        name = f"{kwargs['base_key']}_{kwargs['start_counter']}.pdf"
        upload_calls.append(("unique", kwargs["tag"], name, kwargs["allow_clobber"]))
        return (
            f"https://github.com/{kwargs['repo']}/releases/download/{kwargs['tag']}/{name}",
            kwargs["tag"],
            name,
        )

    shard_out = tmp_path / "shard.json"
    args = argparse.Namespace(
        shard_index=0,
        shard_count=1,
        limit=0,
        ocr_jobs=1,
        upload_releases=True,
        local_pdf_out="",
        shard_out=str(shard_out),
        roots=None,
        roots_raw=None,
    )

    with (
        patch("pyq_pipeline.cli.crawl_with_fallback", return_value=("ftp.example.invalid", remote)),
        patch("pyq_pipeline.cli.ResilientFTPClient", FakeFTP),
        patch("pyq_pipeline.cli.process_pdf", side_effect=fake_process_pdf),
        patch("pyq_pipeline.cli.upload_pdf_to_release", side_effect=fake_upload_single),
        patch("pyq_pipeline.cli.upload_pdf_with_unique_counter", side_effect=fake_upload_unique),
    ):
        assert cmd_sync_shard(args, config) == 0

    payload = json.loads(shard_out.read_text(encoding="utf-8"))
    assert old_ftp not in payload["records"]
    assert payload["records"][mod_ftp]["metadata"]["release_tag"] == "pyqs-be-2025-p2"
    assert payload["records"][mod_ftp]["metadata"]["release_asset_name"] == "be_cse_os_cst302_sem5_regular_2025-summer_1.pdf"
    assert payload["records"][new_ftp]["metadata"]["release_asset_name"] == "be_cse_dbms_cst301_sem5_regular_2025-summer_2.pdf"
    assert upload_calls == [
        ("clobber", "pyqs-be-2025-p2", "be_cse_os_cst302_sem5_regular_2025-summer_1.pdf", True),
        ("unique", "pyqs-be-2025", "be_cse_dbms_cst301_sem5_regular_2025-summer_2.pdf", False),
    ]


def test_sync_shard_stamps_ocr_error_for_retry_and_preserves_in_merge(tmp_path):
    config = PipelineConfig(repo_root=tmp_path)
    locked_ftp = "/MCA/REGULAR/SUMMER-2021/Third sem/OS.pdf"
    remote = [RemoteEntry(locked_ftp, 500, "01-01-25 10:00AM", "OS.pdf")]

    class FakeFTP:
        def __init__(self, **_kwargs):
            pass

        def download_file(self, _ftp_path, local_path):
            local_path.parent.mkdir(parents=True, exist_ok=True)
            local_path.write_bytes(b"locked")

        def close(self):
            pass

    def fake_locked_ocr(raw_pdf, ocr_pdf, **_kwargs):
        ocr_pdf.parent.mkdir(parents=True, exist_ok=True)
        ocr_pdf.write_bytes(b"locked")
        return OcrResult(
            input_path=raw_pdf,
            output_pdf_path=ocr_pdf,
            pages=0,
            page_texts=[],
            full_text="",
            chars_per_page=0.0,
            ocr_engine="encrypted-locked",
            sha256="deadbeef",
            low_confidence=True,
        )

    shard_dir = tmp_path / "shards"
    shard_out = shard_dir / "shard-0.json"
    args = argparse.Namespace(
        shard_index=0,
        shard_count=1,
        limit=0,
        ocr_jobs=1,
        upload_releases=False,
        local_pdf_out="",
        shard_out=str(shard_out),
        roots=None,
        roots_raw=None,
    )

    with (
        patch("pyq_pipeline.cli.crawl_with_fallback", return_value=("ftp.example.invalid", remote)),
        patch("pyq_pipeline.cli.ResilientFTPClient", FakeFTP),
        patch("pyq_pipeline.cli.process_pdf", side_effect=fake_locked_ocr),
    ):
        assert cmd_sync_shard(args, config) == 0

    assert cmd_merge_shards(argparse.Namespace(shards_dir=str(shard_dir)), config) == 0
    manifest = load_manifest(config.manifest_dir, config.manifest_path)
    assert locked_ftp in manifest["records"]
    assert manifest["records"][locked_ftp]["error"] == "ocr_failed:encrypted-locked"

    # Next sync-shard run sees prev.get("error") and schedules a retry
    retry_calls = []

    def fake_retry_ocr(raw_pdf, ocr_pdf, **_kwargs):
        retry_calls.append(raw_pdf.name)
        ocr_pdf.parent.mkdir(parents=True, exist_ok=True)
        ocr_pdf.write_bytes(b"unlocked")
        return OcrResult(
            input_path=raw_pdf,
            output_pdf_path=ocr_pdf,
            pages=1,
            page_texts=["1. Explain paging. [10 Marks]"],
            full_text="1. Explain paging. [10 Marks]",
            chars_per_page=150.0,
            ocr_engine="ocrmypdf",
            sha256="cafebabe",
            low_confidence=False,
        )

    with (
        patch("pyq_pipeline.cli.crawl_with_fallback", return_value=("ftp.example.invalid", remote)),
        patch("pyq_pipeline.cli.ResilientFTPClient", FakeFTP),
        patch("pyq_pipeline.cli.process_pdf", side_effect=fake_retry_ocr),
    ):
        assert cmd_sync_shard(args, config) == 0

    assert len(retry_calls) == 1
    assert cmd_merge_shards(argparse.Namespace(shards_dir=str(shard_dir)), config) == 0
    reloaded = load_manifest(config.manifest_dir, config.manifest_path)
    assert "error" not in reloaded["records"][locked_ftp]
    assert reloaded["records"][locked_ftp]["ocr_engine"] == "ocrmypdf"


def test_save_text_cache_atomic_and_cmd_check_ftp_offline(tmp_path):
    config = PipelineConfig(repo_root=tmp_path)
    save_text_cache_by_program(config, {"be": {"p1": ["page one"]}})
    save_text_cache_by_program(config, {"be": {"p2": ["page two"]}})

    loaded = load_text_cache(config)
    assert loaded == {"p1": ["page one"], "p2": ["page two"]}
    target = config.state_dir / "texts" / "be.jsonl.gz"
    assert not target.with_name(f".{target.name}.tmp").exists()
    with gzip.open(target, "rt", encoding="utf-8") as fh:
        assert len(fh.readlines()) == 2

    status_out = tmp_path / "ftp-diff.json"
    with patch("pyq_pipeline.cli.crawl_with_fallback", side_effect=RuntimeError("FTP unreachable")):
        rc = cmd_check_ftp(
            argparse.Namespace(status_out=str(status_out), gist_id="", roots=None),
            config,
        )
    assert rc == 0
    payload = json.loads(status_out.read_text(encoding="utf-8"))
    assert payload["status"]["accessible"] is False
    assert payload["status"]["changed"] is False


def test_cli_imports_without_numpy_or_pymupdf(monkeypatch):
    for mod_name in list(sys.modules):
        if mod_name in {"pyq_pipeline.cli", "pyq_pipeline.build_catalog", "pyq_pipeline.question_ai"}:
            monkeypatch.delitem(sys.modules, mod_name, raising=False)
    monkeypatch.setitem(sys.modules, "numpy", None)
    monkeypatch.setitem(sys.modules, "rank_bm25", None)
    monkeypatch.setitem(sys.modules, "pymupdf", None)

    import importlib

    cli_mod = importlib.import_module("pyq_pipeline.cli")
    assert hasattr(cli_mod, "main")


def test_sync_shard_retries_legacy_failed_ocr_engine_without_error_key_and_drops_questions(tmp_path):
    config = PipelineConfig(repo_root=tmp_path)
    failed_ftp = "/B. E/CSE/REGULAR/SUMMER-2024/OS.pdf"
    save_manifest(
        config.manifest_dir,
        {
            "version": 1,
            "records": {
                failed_ftp: {
                    "ftp_path": failed_ftp,
                    "size": 500,
                    "mtime_str": "01-01-25 10:00AM",
                    "ocr_engine": "ocrmypdf-fallback(rc=8)",
                    "release_url": "https://example.invalid/os.pdf",
                    "metadata": {
                        "paper_id": "ccc333333333",
                        "ftp_path": failed_ftp,
                        "program": "B. E",
                        "program_slug": "be",
                        "branch": "CSE",
                        "raw_branch": "CSE",
                        "course_id": "be__os",
                        "course_code": "CST302",
                        "course_name": "OS",
                        "semester": 5,
                        "exam_type": "Regular",
                        "session": "Summer",
                        "year": 2024,
                        "release_tag": "pyqs-be-2024",
                        "release_asset_name": "be_cse_os_cst302_sem5_regular_2024-summer_1.pdf",
                    },
                }
            },
        },
    )

    remote = [RemoteEntry(failed_ftp, 500, "01-01-25 10:00AM", "OS.pdf")]
    ocr_calls = []

    class FakeFTP:
        def __init__(self, **_kwargs):
            pass

        def download_file(self, _ftp_path, local_path):
            local_path.parent.mkdir(parents=True, exist_ok=True)
            local_path.write_bytes(b"pdf")

        def close(self):
            pass

    def fake_ocr(raw_pdf, ocr_pdf, **_kwargs):
        ocr_calls.append(raw_pdf.name)
        ocr_pdf.parent.mkdir(parents=True, exist_ok=True)
        ocr_pdf.write_bytes(b"ok")
        return OcrResult(
            input_path=raw_pdf,
            output_pdf_path=ocr_pdf,
            pages=1,
            page_texts=["1. Explain semaphores. [10 Marks]"],
            full_text="1. Explain semaphores. [10 Marks]",
            chars_per_page=120.0,
            ocr_engine="ocrmypdf",
            sha256="facefeed",
            low_confidence=False,
        )

    shard_out = tmp_path / "shard.json"
    args = argparse.Namespace(
        shard_index=0,
        shard_count=1,
        limit=0,
        ocr_jobs=1,
        upload_releases=False,
        local_pdf_out="",
        shard_out=str(shard_out),
        roots=None,
        roots_raw=None,
    )

    with (
        patch("pyq_pipeline.cli.crawl_with_fallback", return_value=("ftp.example.invalid", remote)),
        patch("pyq_pipeline.cli.ResilientFTPClient", FakeFTP),
        patch("pyq_pipeline.cli.process_pdf", side_effect=fake_ocr),
    ):
        assert cmd_sync_shard(args, config) == 0

    assert len(ocr_calls) == 1
    shard_payload = json.loads(shard_out.read_text(encoding="utf-8"))
    assert "questions" not in shard_payload["records"][failed_ftp]


def test_merge_shards_never_deletes_existing_records_and_strips_questions(tmp_path):
    config = PipelineConfig(repo_root=tmp_path)
    removed_from_ftp = "/B. E/LEGACY/OLD_REMOVED_FROM_FTP.pdf"
    new_on_ftp = "/B. E/CSE/REGULAR/SUMMER-2026/NEW.pdf"

    save_manifest(
        config.manifest_dir,
        {
            "version": 1,
            "records": {
                removed_from_ftp: {
                    "ftp_path": removed_from_ftp,
                    "size": 123,
                    "release_url": "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-pre2020/old.pdf",
                    "metadata": {"paper_id": "old111111111", "program_slug": "be", "year": 2018},
                }
            },
        },
    )

    shard_dir = tmp_path / "shards"
    shard_dir.mkdir()
    (shard_dir / "shard-0.json").write_text(
        json.dumps(
            {
                "records": {
                    new_on_ftp: {
                        "ftp_path": new_on_ftp,
                        "size": 456,
                        "release_url": "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2026/new.pdf",
                        "metadata": {"paper_id": "new222222222", "program_slug": "be", "year": 2026},
                        "questions": [{"q_num": "1", "text": "Should be stripped"}],
                    }
                },
                "texts_by_program": {},
            }
        ),
        encoding="utf-8",
    )

    assert cmd_merge_shards(argparse.Namespace(shards_dir=str(shard_dir)), config) == 0
    merged = load_manifest(config.manifest_dir, config.manifest_path)["records"]
    assert removed_from_ftp in merged
    assert merged[removed_from_ftp]["release_url"].endswith("/pyqs-be-pre2020/old.pdf")
    assert new_on_ftp in merged
    assert "questions" not in merged[new_on_ftp]


def test_build_web_require_embeddings_flag_forwarding(tmp_path):
    parser = build_parser()
    args = parser.parse_args(["build-web", "--require-embeddings"])
    assert args.require_embeddings is True

    config = PipelineConfig(repo_root=tmp_path)
    save_manifest(config.manifest_dir, {"version": 1, "records": {}})
    seen_kwargs = {}

    def fake_build_with_flag(_manifest, config, require_embeddings=False):
        seen_kwargs["require_embeddings"] = require_embeddings
        return {"total_courses": 0, "total_papers": 0, "total_questions": 0}

    with patch("pyq_pipeline.build_catalog.build_web_bundle", fake_build_with_flag):
        assert cmd_build_web(args, config) == 0
    assert seen_kwargs["require_embeddings"] is True

    def fake_build_legacy(_manifest, config):
        return {"total_courses": 0, "total_papers": 0, "total_questions": 0}

    with patch("pyq_pipeline.build_catalog.build_web_bundle", fake_build_legacy):
        assert cmd_build_web(args, config) == 0
