import subprocess
import sys
import types
from pathlib import Path

from pyq_pipeline.ocr_worker import process_pdf


class _FakePage:
    def __init__(self, text: str):
        self._text = text

    def get_text(self, _mode: str = "text") -> str:
        return self._text

    def get_pixmap(self, dpi: int = 200):
        return types.SimpleNamespace(tobytes=lambda _fmt: b"png-bytes")


class _FakeDoc:
    def __init__(self, pages: list[str], *, needs_pass: bool = False, auth_ok: bool = True):
        self._pages = [_FakePage(t) for t in pages]
        self.needs_pass = needs_pass
        self._auth_ok = auth_ok

    def authenticate(self, _pwd: str) -> bool:
        return self._auth_ok

    def __iter__(self):
        return iter(self._pages)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def test_process_pdf_handles_user_password_encrypted_pdf_gracefully(tmp_path, monkeypatch):
    src = tmp_path / "locked.pdf"
    out = tmp_path / "out.pdf"
    src.write_bytes(b"%PDF-locked")

    fake_pymupdf = types.SimpleNamespace(
        open=lambda _path: _FakeDoc([], needs_pass=True, auth_ok=False)
    )
    monkeypatch.setitem(sys.modules, "pymupdf", fake_pymupdf)

    res = process_pdf(src, out)
    assert res.ocr_engine == "encrypted-locked"
    assert res.low_confidence is True
    assert out.exists()


def test_process_pdf_digital_fast_path_skips_ocrmypdf(tmp_path, monkeypatch):
    src = tmp_path / "digital.pdf"
    out = tmp_path / "out.pdf"
    src.write_bytes(b"%PDF-digital")
    digital_text = "Q.1 Explain AVL tree rotations with insertion and deletion steps. [8 Marks]\n" * 4

    fake_pymupdf = types.SimpleNamespace(open=lambda _path: _FakeDoc([digital_text]))
    monkeypatch.setitem(sys.modules, "pymupdf", fake_pymupdf)
    monkeypatch.setattr("pyq_pipeline.ocr_worker.shutil.which", lambda _cmd: "/usr/bin/ocrmypdf")

    def fail_if_called(*_args, **_kwargs):
        raise AssertionError("ocrmypdf should not run on digital PDFs")

    monkeypatch.setattr("pyq_pipeline.ocr_worker.subprocess.run", fail_if_called)

    res = process_pdf(src, out, min_chars_for_digital_pdf=120)
    assert res.ocr_engine == "existing-text"
    assert res.low_confidence is False
    assert res.pages == 1
    assert out.read_bytes() == b"%PDF-digital"


def test_process_pdf_ocrmypdf_success_and_fallback(tmp_path, monkeypatch):
    src = tmp_path / "scan.pdf"
    out_ok = tmp_path / "out_ok.pdf"
    out_fail = tmp_path / "out_fail.pdf"
    src.write_bytes(b"%PDF-scan")
    ocr_text = "Q.1 Compare virtual memory paging and segmentation in detail. [10 Marks] " * 3

    def fake_open(path):
        if Path(path) == out_ok:
            return _FakeDoc([ocr_text])
        return _FakeDoc([""])

    monkeypatch.setitem(sys.modules, "pymupdf", types.SimpleNamespace(open=fake_open))
    monkeypatch.setattr("pyq_pipeline.ocr_worker.shutil.which", lambda _cmd: "/usr/bin/ocrmypdf")

    def fake_run_ok(cmd, **_kwargs):
        Path(cmd[-1]).write_bytes(b"%PDF-ocrd")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr("pyq_pipeline.ocr_worker.subprocess.run", fake_run_ok)
    res_ok = process_pdf(src, out_ok)
    assert res_ok.ocr_engine == "ocrmypdf"
    assert res_ok.low_confidence is False
    assert "virtual memory" in res_ok.full_text

    def fake_run_fail(cmd, **kwargs):
        assert kwargs.get("timeout") == 300
        return subprocess.CompletedProcess(cmd, 8, "", "EncryptedPdfError " + ("x" * 350))

    monkeypatch.setattr("pyq_pipeline.ocr_worker.subprocess.run", fake_run_fail)
    res_fail = process_pdf(src, out_fail)
    assert res_fail.ocr_engine.startswith("ocrmypdf-fallback(rc=8): EncryptedPdfError")
    suffix = res_fail.ocr_engine.split(": ", 1)[1]
    assert len(suffix) <= 300
    assert res_fail.low_confidence is True
    assert out_fail.read_bytes() == b"%PDF-scan"


def test_process_pdf_ocrmypdf_timeout_returns_fallback(tmp_path, monkeypatch):
    src = tmp_path / "hang.pdf"
    out = tmp_path / "hang_out.pdf"
    src.write_bytes(b"%PDF-hang")

    monkeypatch.setitem(sys.modules, "pymupdf", types.SimpleNamespace(open=lambda _p: _FakeDoc([""])))
    monkeypatch.setattr("pyq_pipeline.ocr_worker.shutil.which", lambda _cmd: "/usr/bin/ocrmypdf")

    def fake_timeout(cmd, **kwargs):
        assert kwargs.get("timeout") == 300
        raise subprocess.TimeoutExpired(cmd=cmd, timeout=300)

    monkeypatch.setattr("pyq_pipeline.ocr_worker.subprocess.run", fake_timeout)
    res = process_pdf(src, out)
    assert res.ocr_engine == "ocrmypdf-fallback(timeout=300s)"
    assert res.low_confidence is True
    assert out.read_bytes() == b"%PDF-hang"


def test_process_pdf_rapidocr_fallback_and_unreadable_pdf(tmp_path, monkeypatch):
    src = tmp_path / "scan.pdf"
    out = tmp_path / "out.pdf"
    src.write_bytes(b"%PDF-scan")

    monkeypatch.setitem(sys.modules, "pymupdf", types.SimpleNamespace(open=lambda _p: _FakeDoc([""])))
    monkeypatch.setattr("pyq_pipeline.ocr_worker.shutil.which", lambda _cmd: None)

    class _FakeRapidOCR:
        def __call__(self, _img_bytes):
            return ([[None, "Q.1 Explain TCP three-way handshake mechanism. [10 Marks] " * 2]], 0.9)

    monkeypatch.setitem(
        sys.modules,
        "rapidocr_onnxruntime",
        types.SimpleNamespace(RapidOCR=_FakeRapidOCR),
    )

    res_rapid = process_pdf(src, out)
    assert res_rapid.ocr_engine == "rapidocr-text-only"
    assert res_rapid.low_confidence is False
    assert "TCP three-way handshake" in res_rapid.full_text

    # Unreadable PDF branch
    bad_out = tmp_path / "bad_out.pdf"
    monkeypatch.setitem(
        sys.modules,
        "pymupdf",
        types.SimpleNamespace(open=lambda _p: (_ for _ in ()).throw(RuntimeError("corrupt xref"))),
    )
    res_bad = process_pdf(src, bad_out)
    assert res_bad.ocr_engine == "unreadable-pdf"
    assert res_bad.low_confidence is True
    assert bad_out.read_bytes() == b"%PDF-scan"
