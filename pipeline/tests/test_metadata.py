"""Unit tests for metadata extraction, OCR noise cleanup, and misfiled overrides."""

from pyq_pipeline.ftp_crawler import normalize_ftp_path
from pyq_pipeline.metadata import (
    clean_subject_fragment,
    extract_paper_metadata,
    infer_program_override,
    is_placeholder_subject,
)


def test_semesters_9_10_underscores_and_ocr_typos():
    p9 = normalize_ftp_path("/MBA(INTEGRATED)/REGULAR/WINTER-20/RW-20 NINTH SEMESTER/LOGISTICS.pdf")
    m9 = extract_paper_metadata(p9, ["RAMDEOBABA UNIVERSITY\nMBA Integrated Ninth Semester\nCourse Code: MIT401"])
    assert m9.semester == 9

    p10 = normalize_ftp_path("/MBA(INTEGRATED)/REGULAR/SUMMER-21/MIT501.pdf")
    m10 = extract_paper_metadata(p10, ["TENTH SEMESTER EXAMINATION\nCourse Code : MIT501\nStrategic Audit"])
    assert m10.semester == 10

    p_ocr = normalize_ftp_path("/B. E/CSE/REGULAR/WINTER-23/Paper.pdf")
    m_ocr = extract_paper_metadata(p_ocr, ["_Wifth Sefaester_ B.E.\nCourse Code : CST301\nCompiler Design"])
    assert m_ocr.semester == 5

    m_sel = extract_paper_metadata(p_ocr, ["Selnester : IV (Computer Science)\nCourse Code : CST205\nOperating Systems"])
    assert m_sel.semester == 4


def test_spaced_dotted_course_codes_and_clean_subject_fragment():
    p = normalize_ftp_path("/B. E/CSE/REGULAR/SUMMER-23/Paper.pdf")
    m = extract_paper_metadata(p, ["Course Code : MAT. 203\nDiscrete Mathematics\nMax. Marks : 60"])
    assert m.course_code == "MAT203"

    m2 = extract_paper_metadata(p, ["Course Code: ENT -303\nSignals and Systems"])
    assert m2.course_code == "ENT303"

    assert clean_subject_fragment("Machine Learning Lime: 3Hrs -Program Elective-IV") == "Machine Learning"
    assert clean_subject_fragment("Digital Electronics (Open Elective))") == "Digital Electronics"
    assert clean_subject_fragment("Intefrated Circuits L: 3Hrs") == "Integrated Circuits"


def test_placeholder_detection_and_misfiled_mca_override():
    assert is_placeholder_subject("Code")
    assert is_placeholder_subject("to")
    assert is_placeholder_subject("2nd Sem")
    assert is_placeholder_subject("Students will understand graphs")

    assert infer_program_override("/M. TECH/CSE/mca/REGULAR/SEM-2/MCT501.pdf", "MCT501", "mtech") == ("MCA", "mca", "General")
    assert infer_program_override(
        "/M. TECH/CSE/REGULAR/WINTER-22/723.pdf",
        "MCT723",
        "mtech",
        "Master of Computer Application Examination",
    ) == ("MCA", "mca", "General")

    fy_path = normalize_ftp_path("/B. E/FIRST YEAR/REGULAR/WINTER-23/PHYSICS.pdf")
    fy_meta = extract_paper_metadata(fy_path, ["First Semester B.E.\nCourse Code : PHT101\nEngineering Physics"])
    assert fy_meta.course_id.startswith("be__fy__")
    assert fy_meta.semester == 1


def test_config_removes_campus_lan_fallback_ip(tmp_path, monkeypatch):
    import re

    from pyq_pipeline.config import PipelineConfig

    monkeypatch.delenv("FTP_HOST", raising=False)
    monkeypatch.delenv("FTP_FALLBACK_HOST", raising=False)
    cfg_default = PipelineConfig(repo_root=tmp_path)
    cfg_env_empty = PipelineConfig.from_env(tmp_path)
    assert cfg_default.ftp_host == ""
    assert cfg_default.ftp_fallback_host == ""
    assert cfg_env_empty.ftp_host == ""
    assert cfg_env_empty.ftp_fallback_host == ""
    assert not re.search(r"\b(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|103\.220\.)", repr(cfg_default))

    monkeypatch.setenv("FTP_HOST", "ftp.example.edu")
    monkeypatch.setenv("FTP_FALLBACK_HOST", "mirror.example.edu")
    cfg_env_set = PipelineConfig(repo_root=tmp_path)
    cfg_from_env = PipelineConfig.from_env(tmp_path)
    assert cfg_env_set.ftp_host == "ftp.example.edu"
    assert cfg_env_set.ftp_fallback_host == "mirror.example.edu"
    assert cfg_from_env.ftp_host == "ftp.example.edu"
    assert cfg_from_env.ftp_fallback_host == "mirror.example.edu"
