"""Central configuration and normalization rules for the PYQ pipeline."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class PipelineConfig:
    """Immutable configuration resolved from environment and repo layout."""

    repo_root: Path
    ftp_host: str = field(default_factory=lambda: os.environ.get("FTP_HOST", ""))
    ftp_fallback_host: str = field(default_factory=lambda: os.environ.get("FTP_FALLBACK_HOST", ""))
    ftp_port: int = 21
    ftp_user: str = "anonymous"
    ftp_password: str = "anonymous@example.com"
    ftp_timeout: int = 20
    github_repo: str = "deveshbaderiya/rbu-rcoem-pyq-archive"
    site_base_path: str = "/projects/1249/"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    repeat_similarity_threshold: float = 0.80
    high_weightage_share: float = 0.22
    medium_weightage_share: float = 0.14
    min_chars_for_digital_pdf: int = 120

    @property
    def state_dir(self) -> Path:
        return self.repo_root / "state"

    @property
    def manifest_path(self) -> Path:
        """Legacy monolithic manifest path, retained for migration reads."""
        return self.state_dir / "manifest.json"

    @property
    def manifest_dir(self) -> Path:
        return self.state_dir / "manifest"

    @property
    def syllabi_raw_dir(self) -> Path:
        return self.repo_root / "syllabi" / "raw"

    @property
    def syllabi_parsed_dir(self) -> Path:
        return self.repo_root / "syllabi" / "parsed"

    @property
    def web_data_dir(self) -> Path:
        return self.repo_root / "web" / "public" / "data"

    @property
    def search_stubs_dir(self) -> Path:
        return self.repo_root / "web" / "public" / "search-docs"

    @classmethod
    def from_env(cls, repo_root: Path | None = None) -> PipelineConfig:
        root = repo_root or Path(__file__).resolve().parents[3]
        return cls(
            repo_root=root,
            ftp_host=os.environ.get("FTP_HOST", ""),
            ftp_fallback_host=os.environ.get("FTP_FALLBACK_HOST", ""),
            ftp_port=int(os.getenv("FTP_PORT", "21")),
            ftp_user=os.getenv("FTP_USER", "anonymous"),
            ftp_password=os.getenv("FTP_PASSWORD", "anonymous@example.com"),
            ftp_timeout=int(os.getenv("FTP_TIMEOUT", "20")),
            github_repo=os.getenv("GITHUB_REPOSITORY", "deveshbaderiya/rbu-rcoem-pyq-archive"),
            site_base_path=os.getenv("VITE_BASE_PATH", "/projects/1249/"),
        )


SUPPORTED_EXTENSIONS = {".pdf"}

# Retain FTP folder slug compatibility for ftp_crawler/release tags.
PROGRAM_SLUGS = {
    "B. E": "be",
    "B.E": "be",
    "BE": "be",
    "M. TECH": "mtech",
    "M.TECH": "mtech",
    "MTECH": "mtech",
    "BBA": "bba",
    "BCA": "bca",
    "MBA": "mba",
    "MBA(INTEGRATED)": "mba-int",
    "MCA": "mca",
    "RBU MBA": "rbu-mba",
    "RBU MCA": "rbu-mca",
}

PROGRAM_LABELS: dict[str, str] = {
    "be": "B. E",
    "mtech": "M. TECH",
    "mba": "MBA",
    "mba-int": "MBA(INTEGRATED)",
    "mca": "MCA",
    "rbu-mba": "MBA",
    "rbu-mca": "MCA",
    "bca": "BCA",
    "bba": "BBA",
}

CANONICAL_PROGRAMS: dict[str, tuple[str, str]] = {
    "be": ("B. E", "be"),
    "b. e": ("B. E", "be"),
    "b.e": ("B. E", "be"),
    "mtech": ("M. TECH", "mtech"),
    "m. tech": ("M. TECH", "mtech"),
    "m.tech": ("M. TECH", "mtech"),
    "bba": ("BBA", "bba"),
    "bca": ("BCA", "bca"),
    "mba": ("MBA", "mba"),
    "rbu mba": ("MBA", "mba"),
    "rbu-mba": ("MBA", "mba"),
    "mba-int": ("MBA(INTEGRATED)", "mba-int"),
    "mba(integrated)": ("MBA(INTEGRATED)", "mba-int"),
    "mca": ("MCA", "mca"),
    "rbu mca": ("MCA", "mca"),
    "rbu-mca": ("MCA", "mca"),
}

DEPT_UI_LABELS: dict[str, str] = {
    "cse": "CSE",
    "ecs": "ECS",
    "ece": "ECE",
    "ee": "EE",
    "ce": "CE",
    "me": "ME",
    "rai": "RAI",
    "fy": "First Year",
    "common": "Common",
    "legacy": "Legacy",
    "legacy-it": "Legacy",
    "legacy-ind": "Legacy",
    "legacy-ent": "Legacy",
    "legacy-edt": "Legacy",
    "legacy-biomed": "Legacy",
    "gen": "General",
    "aiml": "AIML",
    "vlsi": "VLSI Design",
    "struct": "Structural",
    "geotech": "Geotechnical",
    "peps": "Power Electronics",
    "ind": "Industrial",
    "hp": "Heat Power",
    "env": "Environmental",
    "cm": "Construction Mgmt",
    "evt": "Electric Vehicle Tech",
    "oe": "Open Elective",
}

BRANCH_NAMES: tuple[str, ...] = tuple(sorted(set(DEPT_UI_LABELS.values())))

ROMAN_NUMERAL_MAP: dict[str, int] = {
    "I": 1,
    "II": 2,
    "III": 3,
    "IV": 4,
    "V": 5,
    "VI": 6,
    "VII": 7,
    "VIII": 8,
    "IX": 9,
    "X": 10,
}

ORDINAL_SEMESTER_MAP: dict[str, int] = {
    "FIRST": 1,
    "1ST": 1,
    "SECOND": 2,
    "2ND": 2,
    "THIRD": 3,
    "3RD": 3,
    "THIRDE": 3,
    "THRID": 3,
    "FOURTH": 4,
    "4TH": 4,
    "FORTH": 4,
    "FOUTH": 4,
    "FIFTH": 5,
    "5TH": 5,
    "WIFTH": 5,
    "FILTH": 5,
    "SIXTH": 6,
    "6TH": 6,
    "SIXTHE": 6,
    "SEVENTH": 7,
    "7TH": 7,
    "EIGHTH": 8,
    "8TH": 8,
    "EIGHT": 8,
    "EIGTH": 8,
    "NINTH": 9,
    "9TH": 9,
    "TENTH": 10,
    "10TH": 10,
}
