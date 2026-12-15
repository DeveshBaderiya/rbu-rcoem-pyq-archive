"""Build sharded frontend JSON catalog bundles, Pagefind stubs, and static SEO pages."""

from __future__ import annotations

import hashlib
import html
import json
import re
import shutil
from collections import Counter, defaultdict
from datetime import UTC, datetime
from difflib import SequenceMatcher
from pathlib import Path

from .config import PipelineConfig
from .metadata import (
    _are_similar_for_merge,
    _extract_course_code,
    _extract_semester,
    clean_subject_fragment,
    format_course_title,
    infer_program_override,
    is_placeholder_subject,
    load_page_texts_map,
    normalize_subject_slug,
    resolve_subject_identity,
)
from .naming import DeptInfo, canonicalize_program, resolve_department
from .question_ai import (
    ExtractedQuestion,
    TextSimilarityBackend,
    analyze_course_questions,
    is_boilerplate_question,
    split_questions,
)
from .syllabus_parser import ParsedSyllabus, load_parsed_syllabi, lookup_syllabus

ANALYTICS_CACHE_VERSION = "v3"

_STOPWORDS_MERGE = frozenset({"and", "of", "the", "in", "for", "to", "on", "with", "using"})
_TRAILING_PART_RE = re.compile(r"(?:\s*[-–:]\s*|\s+)(i{1,3}|iv|v|[1-4])$", re.IGNORECASE)
_PART_ROMAN_NORM = {"i": "1", "ii": "2", "iii": "3", "iv": "4", "v": "5"}
_KEEP_TRAILING_S_ENDINGS = ("ss", "us", "is", "ics", "sis")


def _dump_minified(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def _canonical_course_id(program_slug: str, dept_slug: str, subject_slug: str) -> str:
    """Build branch-scoped canonical course_id `<program>__<dept>__<subject>`."""
    return f"{program_slug}__{dept_slug}__{subject_slug}"


def _match_syllabus(
    course_record: dict,
    syllabi_map: dict[str, ParsedSyllabus],
    *,
    latest_only: bool = False,
) -> ParsedSyllabus | None:
    prog_slug = course_record.get("_program_slug", "")
    dept_slugs = course_record.get("_dept_slugs") or [""]
    codes = course_record.get("course_codes", [])
    slug = course_record.get("subject_slug") or ""

    for dept_slug in dept_slugs:
        hit = lookup_syllabus(
            syllabi_map,
            program_slug=prog_slug,
            dept_slug=dept_slug,
            course_codes=codes,
            subject_slug=slug,
            latest_only=latest_only,
        )
        if hit is not None:
            return hit
    return None


def _resolve_paper_record(
    rec: dict,
    syllabi_map: dict[str, ParsedSyllabus],
    fallback_page_texts: list[str] | None = None,
) -> dict:
    """Resolve canonical program, branch, semester, code, syllabus, and course_id once per paper."""
    meta = rec["metadata"]
    page_texts: list[str] = rec.get("page_texts") or list(fallback_page_texts or [])
    combined_head = "\n".join(page_texts[:4])[:6000] if page_texts else ""

    course_code = meta.get("course_code")
    if not course_code and combined_head:
        course_code = _extract_course_code(combined_head[:2500]) or _extract_course_code(combined_head)

    override = infer_program_override(
        meta.get("ftp_path", ""),
        course_code,
        meta.get("program_slug", ""),
        combined_head[:2500],
    )
    if override is not None:
        program_label, program_slug, effective_raw_branch = override
    else:
        program_label, program_slug = canonicalize_program(meta.get("program"), meta.get("program_slug"))
        effective_raw_branch = meta.get("raw_branch") or meta.get("branch") or "General"

    dept_info: DeptInfo = resolve_department(program_slug, effective_raw_branch, course_code)

    semester = meta.get("semester")
    if semester is None:
        semester = _extract_semester(meta.get("ftp_path", "")) or (
            _extract_semester(combined_head[:2500]) if combined_head else None
        )

    raw_course_name = str(meta.get("course_name") or meta.get("course_id", "").split("__")[-1] or "").strip()
    if is_placeholder_subject(raw_course_name, course_code) and page_texts:
        raw_clean_name, raw_slug = resolve_subject_identity(
            raw_course_name,
            page_texts,
            ftp_path=meta.get("ftp_path", ""),
            course_code=course_code,
        )
    else:
        raw_clean_name = format_course_title(raw_course_name)
        raw_slug = normalize_subject_slug(raw_course_name)

    matched_syl = lookup_syllabus(
        syllabi_map,
        program_slug=program_slug,
        dept_slug=dept_info.slug,
        course_codes=[course_code] if course_code else (),
        subject_slug=raw_slug,
        latest_only=True,
    ) or lookup_syllabus(
        syllabi_map,
        program_slug=program_slug,
        dept_slug=dept_info.slug,
        course_codes=[course_code] if course_code else (),
        subject_slug=raw_slug,
        latest_only=False,
    )

    if matched_syl is not None and not is_placeholder_subject(matched_syl.course_name, course_code):
        canon_slug = normalize_subject_slug(matched_syl.course_name)
        syl_clean = clean_subject_fragment(matched_syl.course_name) or matched_syl.course_name
        display_name = format_course_title(syl_clean) if syl_clean.isupper() else syl_clean
    else:
        canon_slug = raw_slug
        display_name = raw_clean_name

    course_id = _canonical_course_id(program_slug, dept_info.slug, canon_slug)
    return {
        "rec": rec,
        "meta": meta,
        "page_texts": page_texts,
        "program": program_label,
        "program_slug": program_slug,
        "dept_info": dept_info,
        "course_code": course_code,
        "semester": semester,
        "raw_clean_name": raw_clean_name,
        "display_name": display_name,
        "subject_slug": canon_slug,
        "course_id": course_id,
        "matched_syl": matched_syl,
    }


def _merge_bucket_into(
    target_id: str,
    src_id: str,
    courses_grouped: dict[str, dict],
    papers_by_course: dict[str, list[dict]],
) -> None:
    tgt = courses_grouped[target_id]
    src = courses_grouped.pop(src_id)
    tgt["dept_slugs"].update(src["dept_slugs"])
    tgt["branches"].update(src["branches"])
    tgt["origin_branches"].update(src["origin_branches"])
    tgt["is_legacy_dept"] = tgt["is_legacy_dept"] or src["is_legacy_dept"]
    tgt["semesters"].update(src["semesters"])
    tgt["course_codes"].update(src["course_codes"])
    tgt["years"].update(src["years"])
    tgt["title_counts"].update(src["title_counts"])
    if tgt.get("syllabus") is None and src.get("syllabus") is not None:
        tgt["syllabus"] = src["syllabus"]
    papers_by_course[target_id].extend(papers_by_course.pop(src_id))


def _bucket_rank_key(
    cid: str,
    courses_grouped: dict[str, dict],
    papers_by_course: dict[str, list[dict]],
    syllabi_map: dict[str, ParsedSyllabus],
) -> tuple[int, int, int, str]:
    info = courses_grouped[cid]
    syl = info.get("syllabus") or _match_syllabus(
        {
            "course_codes": sorted(info["course_codes"]),
            "subject_slug": info["subject_slug"],
            "_program_slug": info["program_slug"],
            "_dept_slugs": sorted(info["dept_slugs"]),
        },
        syllabi_map,
    )
    has_valid_syl = int(syl is not None and not is_placeholder_subject(syl.course_name, syl.course_code))
    return (-has_valid_syl, -len(papers_by_course[cid]), len(cid), cid)


def _pick_consensus_title_for_unresolved(
    bucket_name: str,
    code: str,
    papers: list[dict],
    candidates: Counter[tuple[str, str]],
) -> tuple[str, str] | None:
    """Resolve placeholder or clipped 1-word bucket names when peer papers/syllabi for `code` unambiguously match."""
    if not candidates:
        return None
    slug_titles: dict[str, tuple[str, int]] = {}
    for (cand_slug, cand_name), count in candidates.items():
        prev = slug_titles.get(cand_slug)
        if prev is None or count > prev[1]:
            slug_titles[cand_slug] = (cand_name, count)

    lower_cur = bucket_name.strip().lower()
    is_single_word = len(bucket_name.split()) == 1
    if is_single_word and not is_placeholder_subject(bucket_name, code):
        prefixed = [
            (slug, name, count)
            for (cand_slug, cand_name), count in candidates.items()
            for slug, name in [((cand_slug, slug_titles[cand_slug][0]))]
            if name.lower().startswith(lower_cur + " ")
        ]
        # Deduplicate by slug summing counts
        by_pref_slug: dict[str, tuple[str, int]] = {}
        for slug, name, count in prefixed:
            prev_n, prev_c = by_pref_slug.get(slug, (name, 0))
            by_pref_slug[slug] = (prev_n, prev_c + count)
        uniq_pref = [(s, n, c) for s, (n, c) in by_pref_slug.items()]
        uniq_pref.sort(key=lambda item: (-item[2], item[0]))
        if len(uniq_pref) == 1 or (
            len(uniq_pref) > 1 and all(_are_similar_for_merge(uniq_pref[0][0], other[0]) for other in uniq_pref[1:])
        ):
            return uniq_pref[0][0], uniq_pref[0][1]
        return None

    # Clipped OCR header match against exam header before Instructions (e.g. "CED THERMODYNAMICS" -> "Advanced Thermodynamics")
    if papers:
        p0_raw = " ".join((papers[0].get("page_texts") or [""])[:1]).upper()
        p0_head = re.split(r"\b(?:FA?STRUCTIONS\s+TO\s+CANDIDATES|INSTRUCTIONS\s+TO\s+CANDIDATES|TIME\s*[:\-])\b", p0_raw, maxsplit=1)[0][:350]
        p0_alpha = re.sub(r"[^A-Z ]+", " ", p0_head)
        matched_tails: list[tuple[str, str]] = []
        for slug, (name, _c) in slug_titles.items():
            words = [w for w in name.upper().split() if len(w) >= 4]
            if len(words) >= 2 and re.search(rf"\b{re.escape(words[-1])}\b", p0_alpha) and (
                re.search(rf"\b{re.escape(words[0][2:])}\b", p0_alpha)
                or re.search(rf"\b{re.escape(words[0][-3:])}\b", p0_alpha)
            ):
                matched_tails.append((slug, name))
        if len(matched_tails) == 1:
            return matched_tails[0]

    if len(slug_titles) == 1:
        only_slug, (only_name, _c) = next(iter(slug_titles.items()))
        return only_slug, only_name
    return None


def _reconcile_unresolved_code_buckets(
    courses_grouped: dict[str, dict],
    papers_by_course: dict[str, list[dict]],
    syllabi_map: dict[str, ParsedSyllabus],
) -> None:
    """Upgrade unresolved placeholder or single-word clipped buckets using unanimous `(program, code)` titles."""
    clean_by_code: dict[tuple[str, str], Counter[tuple[str, str]]] = defaultdict(Counter)
    for info in courses_grouped.values():
        prog_slug = info["program_slug"]
        cname = info["course_name"]
        cslug = info["subject_slug"]
        for code in info["course_codes"]:
            if not code or is_placeholder_subject(cname, code) or len(cname.split()) < 2:
                continue
            clean_by_code[(prog_slug, code.upper())][(cslug, cname)] += 1
    for syl in syllabi_map.values():
        if syl.course_code and syl.program_slug and not is_placeholder_subject(syl.course_name, syl.course_code):
            clean_by_code[(syl.program_slug, syl.course_code.upper())][(syl.course_slug, syl.course_name)] += 2

    for cid in sorted(courses_grouped.keys()):
        if cid not in courses_grouped:
            continue
        info = courses_grouped[cid]
        if info.get("syllabus") is not None or len(info["course_codes"]) != 1:
            continue
        code = next(iter(info["course_codes"]))
        cname = info["course_name"]
        if not (is_placeholder_subject(cname, code) or len(cname.split()) == 1):
            continue
        picked = _pick_consensus_title_for_unresolved(
            cname,
            code,
            papers_by_course.get(cid, []),
            clean_by_code.get((info["program_slug"], code.upper()), Counter()),
        )
        if not picked:
            continue
        new_slug, new_name = picked
        dept_slug = next(iter(info["dept_slugs"]), "general")
        target_id = _canonical_course_id(info["program_slug"], dept_slug, new_slug)
        if target_id == cid:
            continue
        info["subject_slug"] = new_slug
        info["course_name"] = new_name
        info["title_counts"][new_name] += len(papers_by_course[cid])
        if target_id in courses_grouped:
            _merge_bucket_into(target_id, cid, courses_grouped, papers_by_course)
        else:
            courses_grouped[target_id] = courses_grouped.pop(cid)
            courses_grouped[target_id]["course_id"] = target_id
            papers_by_course[target_id] = papers_by_course.pop(cid)


def _merge_similar_code_buckets(
    courses_grouped: dict[str, dict],
    papers_by_course: dict[str, list[dict]],
    syllabi_map: dict[str, ParsedSyllabus],
) -> None:
    """Merge near-duplicate typo/plural buckets sharing `(program_slug, dept_slug, course_code)` cleanly."""
    merged_into: dict[str, str] = {}

    def find_root(cid: str) -> str:
        while cid in merged_into:
            cid = merged_into[cid]
        return cid

    by_code: dict[tuple[str, tuple[str, ...], str], list[str]] = defaultdict(list)
    for cid, info in sorted(courses_grouped.items()):
        dept_key = tuple(sorted(info["dept_slugs"]))
        for code in sorted(info["course_codes"]):
            if code:
                by_code[(info["program_slug"], dept_key, code.upper())].append(cid)

    for (_prog_slug, _dept_key, _code), cids in sorted(by_code.items()):
        if len(cids) < 2:
            continue
        roots: list[str] = []
        for cid in cids:
            r = find_root(cid)
            if r not in roots:
                roots.append(r)
        if len(roots) < 2:
            continue

        roots.sort(key=lambda c: _bucket_rank_key(c, courses_grouped, papers_by_course, syllabi_map))
        kept: list[str] = []
        for cid in roots:
            cid = find_root(cid)
            if cid not in courses_grouped:
                continue
            target_id = None
            for k in kept:
                if _are_similar_for_merge(courses_grouped[k]["subject_slug"], courses_grouped[cid]["subject_slug"]):
                    target_id = k
                    break
            if target_id is None:
                kept.append(cid)
                continue
            merged_into[cid] = target_id
            _merge_bucket_into(target_id, cid, courses_grouped, papers_by_course)


def _singularize_word(word: str) -> str:
    if len(word) >= 5 and word.endswith("ies") and not word.endswith(("series",)):
        return word[:-3] + "y"
    if len(word) >= 5 and word.endswith("s") and not word.endswith(_KEEP_TRAILING_S_ENDINGS):
        return word[:-1]
    return word


def _cross_scheme_signature(name: str) -> tuple[str, str, bool]:
    """Build `(canonical_key, part_suffix, is_lab)` for cautious cross-scheme & typo merging."""
    cleaned = clean_subject_fragment(name).lower().replace("&", " and ")
    cleaned = re.sub(r"[^a-z0-9\s]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()

    part_tok = ""
    m_part = _TRAILING_PART_RE.search(cleaned)
    if m_part:
        raw_part = m_part.group(1).lower()
        part_tok = _PART_ROMAN_NORM.get(raw_part, raw_part)
        cleaned = cleaned[: m_part.start()].strip()

    is_lab = bool(re.search(r"\b(?:lab|laboratory|practical|workshop)\b", cleaned))

    cleaned = re.sub(r"\bfundamentals?\s+of\s+communication(?:\s+engineering)?\b", "fundamentals of communication", cleaned)
    cleaned = re.sub(r"\bengineering\s+thermodynamics\b", "thermodynamics", cleaned)
    cleaned = re.sub(r"\bengineering\s+chemistry\b", "chemistry", cleaned)
    cleaned = re.sub(r"\benvironment(?:al)?\s+education\b", "environmental education", cleaned)
    cleaned = re.sub(r"\bengg\b", "engineering", cleaned)

    tokens = [_singularize_word(t) for t in cleaned.split() if t and t not in _STOPWORDS_MERGE]
    key = "".join(tokens)
    return key, part_tok, is_lab


def _merge_cross_scheme_buckets(
    courses_grouped: dict[str, dict],
    papers_by_course: dict[str, list[dict]],
    syllabi_map: dict[str, ParsedSyllabus],
) -> None:
    """Merge cross-scheme (RCOEM vs NEP) and singular/plural/typo buckets within `(program_slug, dept_slug)`."""
    groups: dict[tuple[str, tuple[str, ...], str, bool], list[str]] = defaultdict(list)
    sigs: dict[str, str] = {}
    for cid, info in sorted(courses_grouped.items()):
        dept_key = tuple(sorted(info["dept_slugs"]))
        key, part_tok, is_lab = _cross_scheme_signature(info["course_name"])
        if not key:
            continue
        sigs[cid] = key
        groups[(info["program_slug"], dept_key, part_tok, is_lab)].append(cid)

    for _grp_key, cids in sorted(groups.items()):
        if len(cids) < 2:
            continue
        cids.sort(key=lambda c: _bucket_rank_key(c, courses_grouped, papers_by_course, syllabi_map))
        kept: list[str] = []
        for cid in cids:
            if cid not in courses_grouped:
                continue
            key_c = sigs[cid]
            depts_c = courses_grouped[cid]["dept_slugs"]
            target_id = None
            for k in kept:
                key_k = sigs[k]
                if key_c == key_k:
                    target_id = k
                    break
                if (
                    min(len(key_c), len(key_k)) >= 10
                    and (depts_c & courses_grouped[k]["dept_slugs"])
                    and SequenceMatcher(None, key_k, key_c).ratio() >= 0.93
                ):
                    target_id = k
                    break
            if target_id is None:
                kept.append(cid)
            else:
                _merge_bucket_into(target_id, cid, courses_grouped, papers_by_course)


def _resolve_bucket_display_name(
    info: dict,
    syllabus: ParsedSyllabus | None,
) -> str:
    if syllabus is not None and not is_placeholder_subject(syllabus.course_name, syllabus.course_code):
        cleaned = clean_subject_fragment(syllabus.course_name)
        if cleaned:
            return format_course_title(cleaned) if cleaned.isupper() else cleaned
    most_common = info["title_counts"].most_common()
    for title, _count in most_common:
        if title and not is_placeholder_subject(title):
            return title
    return info["course_name"]


def _is_failed_ocr_record(rec: dict, page_texts: list[str]) -> bool:
    engine = str(rec.get("ocr_engine") or "")
    if engine in {"encrypted-locked", "unreadable-pdf", "no-ocr-engine"} or engine.startswith("ocrmypdf-fallback"):
        return True
    has_text = any((t or "").strip() for t in page_texts)
    return not has_text and not rec.get("questions")


def _normalized_text_hash(page_texts: list[str]) -> str:
    norm = re.sub(r"\s+", " ", "\n".join(page_texts)).strip().lower()
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16] if norm else ""


def _item_completeness_rank(item: dict) -> tuple[int, int, int, int, int, str]:
    meta = item["meta"]
    dept_info: DeptInfo = item["dept_info"]
    return (
        int(meta.get("year") is not None),
        int(meta.get("session", "Unknown") != "Unknown"),
        int(meta.get("exam_type", "Unknown") != "Unknown"),
        int(bool(item.get("course_code"))),
        int(not dept_info.is_legacy),
        meta.get("paper_id", ""),
    )


def _deduplicate_analytics_items(resolved_items: list[dict]) -> tuple[list[dict], set[str], dict[str, str]]:
    """Quarantine failed-OCR items and deduplicate identical normalized text hashes."""
    quarantined_pids: set[str] = set()
    by_hash: dict[str, list[dict]] = defaultdict(list)
    unique_items: list[dict] = []

    for item in resolved_items:
        pid = item["meta"]["paper_id"]
        if _is_failed_ocr_record(item["rec"], item["page_texts"]):
            quarantined_pids.add(pid)
            continue
        th = _normalized_text_hash(item["page_texts"])
        if th:
            by_hash[th].append(item)
        else:
            unique_items.append(item)

    dup_to_canon_pid: dict[str, str] = {}
    for group in by_hash.values():
        if len(group) == 1:
            unique_items.append(group[0])
            continue
        canon = max(group, key=_item_completeness_rank)
        canon_pid = canon["meta"]["paper_id"]
        unique_items.append(canon)
        for other in group:
            other_pid = other["meta"]["paper_id"]
            if other_pid != canon_pid:
                dup_to_canon_pid[other_pid] = canon_pid

    unique_items.sort(key=lambda x: x["meta"]["paper_id"])
    return unique_items, quarantined_pids, dup_to_canon_pid


def _course_analytics_cache_key(
    course_id: str,
    resolved_items: list[dict],
    syllabus: ParsedSyllabus | None,
    config: PipelineConfig,
    backend_id: str = "tfidf",
) -> str:
    paper_sigs = []
    for item in sorted(resolved_items, key=lambda x: x["meta"]["paper_id"]):
        meta = item["meta"]
        pts = item["page_texts"]
        if pts:
            text_hash = hashlib.sha256("\n".join(pts).encode("utf-8")).hexdigest()[:16]
        else:
            text_hash = hashlib.sha256(
                _dump_minified({"questions": item["rec"].get("questions", [])}).encode("utf-8")
            ).hexdigest()[:16]
        paper_sigs.append(
            [
                meta["paper_id"],
                text_hash,
                meta.get("year"),
                meta.get("session", "Unknown"),
                meta.get("exam_type", "Unknown"),
                item["rec"].get("ocr_engine", ""),
            ]
        )
    syl_sig = syllabus.to_dict() if syllabus is not None else None
    payload = {
        "v": ANALYTICS_CACHE_VERSION,
        "course_id": course_id,
        "backend": backend_id,
        "model": config.embedding_model,
        "repeat": config.repeat_similarity_threshold,
        "high": config.high_weightage_share,
        "med": config.medium_weightage_share,
        "syl": syl_sig,
        "papers": paper_sigs,
    }
    return hashlib.sha256(_dump_minified(payload).encode("utf-8")).hexdigest()


def _load_course_cache(cache_file: Path, expected_key: str) -> dict | None:
    if not cache_file.is_file():
        return None
    try:
        cached = json.loads(cache_file.read_text(encoding="utf-8"))
        if cached.get("cache_key") == expected_key and "analytics" in cached and "questions" in cached:
            return cached
    except (OSError, json.JSONDecodeError, TypeError, ValueError):
        return None
    return None


def _save_course_cache(cache_file: Path, payload: dict) -> None:
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_file.with_name(f".{cache_file.name}.tmp")
    tmp_path.write_text(_dump_minified(payload), encoding="utf-8")
    tmp_path.replace(cache_file)


def _site_base_url(site_base_path: str) -> str:
    clean_path = "/" + "/".join(seg for seg in (site_base_path or "/projects/1249/").split("/") if seg)
    if clean_path != "/":
        clean_path += "/"
    return f"https://deveshbaderiya.github.io{clean_path}"


def build_web_bundle(
    manifest: dict,
    config: PipelineConfig,
    cache_dir: Path | None = None,
    require_embeddings: bool = False,
) -> dict:
    """Generate minified catalog.json, per-course shards, Pagefind stubs, SEO pages, and sitemap.xml."""
    records: dict[str, dict] = manifest.get("records", {})
    syllabi_map = load_parsed_syllabi(config.syllabi_parsed_dir)
    needs_text_cache = any(rec.get("metadata") and not rec.get("page_texts") for rec in records.values())
    text_cache = load_page_texts_map(config.state_dir / "texts") if needs_text_cache else {}
    backend = TextSimilarityBackend(model_name=config.embedding_model)
    if require_embeddings and not getattr(backend, "is_st_active", False):
        raise RuntimeError(
            f"SentenceTransformer embeddings required for '{config.embedding_model}' "
            f"but active backend is '{getattr(backend, 'active_backend', 'unknown')}'."
        )
    backend_id = getattr(backend, "active_backend", getattr(backend, "model_name", "tfidf"))
    repeat_arg = None if config.repeat_similarity_threshold == 0.80 else config.repeat_similarity_threshold
    effective_cache_dir = cache_dir if cache_dir is not None else (config.state_dir / "catalog_cache")

    out_data_dir = config.web_data_dir
    out_courses_dir = out_data_dir / "courses"
    out_data_dir.mkdir(parents=True, exist_ok=True)
    if out_courses_dir.exists():
        shutil.rmtree(out_courses_dir)
    out_courses_dir.mkdir(parents=True, exist_ok=True)

    stubs_dir = config.search_stubs_dir
    if stubs_dir.exists():
        shutil.rmtree(stubs_dir)
    stubs_dir.mkdir(parents=True, exist_ok=True)

    web_public_dir = out_data_dir.parent
    seo_courses_dir = web_public_dir / "c"
    if seo_courses_dir.exists():
        shutil.rmtree(seo_courses_dir)
    seo_courses_dir.mkdir(parents=True, exist_ok=True)

    courses_grouped: dict[str, dict] = {}
    papers_by_course: dict[str, list[dict]] = defaultdict(list)

    facets = {
        "programs": set(),
        "branches": set(),
        "semesters": set(),
        "years": set(),
        "sessions": set(),
        "exam_types": set(),
    }

    for _ftp_path, rec in sorted(records.items()):
        meta_raw = rec.get("metadata")
        if not meta_raw:
            continue
        pid = meta_raw.get("paper_id") or ""
        resolved = _resolve_paper_record(rec, syllabi_map, text_cache.get(pid))
        course_id = resolved["course_id"]
        dept_info: DeptInfo = resolved["dept_info"]

        bucket = courses_grouped.setdefault(
            course_id,
            {
                "course_id": course_id,
                "subject_slug": resolved["subject_slug"],
                "course_name": resolved["display_name"],
                "program": resolved["program"],
                "program_slug": resolved["program_slug"],
                "dept_slugs": set(),
                "branches": set(),
                "origin_branches": set(),
                "is_legacy_dept": False,
                "semesters": set(),
                "course_codes": set(),
                "years": set(),
                "title_counts": Counter(),
                "syllabus": resolved["matched_syl"],
            },
        )
        bucket["title_counts"][resolved["raw_clean_name"]] += 1
        branch_label = dept_info.ui_label
        bucket["dept_slugs"].add(dept_info.slug)
        bucket["branches"].add(branch_label)
        bucket["origin_branches"].add(dept_info.origin_label)
        if dept_info.is_legacy:
            bucket["is_legacy_dept"] = True
        if resolved["semester"]:
            bucket["semesters"].add(resolved["semester"])
            facets["semesters"].add(resolved["semester"])
        if resolved["course_code"]:
            bucket["course_codes"].add(resolved["course_code"])
        meta = resolved["meta"]
        if meta.get("year"):
            bucket["years"].add(meta["year"])
            facets["years"].add(meta["year"])

        facets["programs"].add(resolved["program"])
        if meta.get("session") and meta["session"] != "Unknown":
            facets["sessions"].add(meta["session"])
        if meta.get("exam_type") and meta["exam_type"] != "Unknown":
            facets["exam_types"].add(meta["exam_type"])

        papers_by_course[course_id].append(resolved)

    _reconcile_unresolved_code_buckets(courses_grouped, papers_by_course, syllabi_map)
    _merge_similar_code_buckets(courses_grouped, papers_by_course, syllabi_map)
    _merge_cross_scheme_buckets(courses_grouped, papers_by_course, syllabi_map)

    active_syl_depts = {
        (s.program_slug, s.dept_slug)
        for s in syllabi_map.values()
        if s.is_latest and s.program_slug and s.dept_slug and not s.dept_slug.startswith("legacy")
    }
    if any(p == "be" for p, _d in active_syl_depts):
        active_syl_depts.add(("be", "fy"))

    base_url = _site_base_url(config.site_base_path)
    catalog_courses: list[dict] = []

    for course_id, info in sorted(courses_grouped.items()):
        info_for_match = {
            "course_id": course_id,
            "subject_slug": info["subject_slug"],
            "course_name": info["course_name"],
            "program": info["program"],
            "semesters": sorted(info["semesters"]),
            "course_codes": sorted(info["course_codes"]),
            "years": sorted(info["years"], reverse=True),
            "_program_slug": info["program_slug"],
            "_dept_slugs": sorted(info["dept_slugs"]),
        }
        latest_syl = _match_syllabus(info_for_match, syllabi_map, latest_only=True)
        any_syl = latest_syl or _match_syllabus(info_for_match, syllabi_map, latest_only=False)
        syllabus = latest_syl or any_syl

        in_active_dept = any((info["program_slug"], d) in active_syl_depts for d in info["dept_slugs"])
        course_is_legacy = bool(info["is_legacy_dept"] or (in_active_dept and latest_syl is None))
        if course_is_legacy:
            branches_list = ["Legacy"]
            origin_branches_list = sorted(info["origin_branches"]) or ["Legacy"]
        else:
            branches_list = sorted(info["branches"])
            origin_branches_list = sorted(info["origin_branches"]) or branches_list

        for b in branches_list:
            facets["branches"].add(b)

        final_course_name = _resolve_bucket_display_name(info, syllabus)
        info_serialized = {
            "course_id": course_id,
            "subject_slug": info["subject_slug"],
            "course_name": final_course_name,
            "program": info["program"],
            "branches": branches_list,
            "origin_branches": origin_branches_list,
            "is_legacy": course_is_legacy,
            "semesters": sorted(info["semesters"]),
            "course_codes": sorted(info["course_codes"]),
            "years": sorted(info["years"], reverse=True),
        }

        resolved_items = papers_by_course[course_id]
        cache_key = _course_analytics_cache_key(course_id, resolved_items, syllabus, config, backend_id=backend_id)
        cache_file = effective_cache_dir / f"{course_id}.json"
        cached = _load_course_cache(cache_file, cache_key)

        raw_questions: list[ExtractedQuestion] = []
        paper_q_counts: dict[str, int] = {}

        if cached is not None:
            analytics = cached["analytics"]
            paper_q_counts = cached.get("paper_question_counts", {})
            for q_dict in cached["questions"]:
                raw_questions.append(ExtractedQuestion(**{**q_dict, "course_id": course_id}))
        else:
            analytics_items, quarantined_pids, dup_to_canon_pid = _deduplicate_analytics_items(resolved_items)
            for qpid in quarantined_pids:
                paper_q_counts[qpid] = 0
            for item in analytics_items:
                meta = item["meta"]
                page_texts = item["page_texts"]
                if page_texts:
                    q_objs = split_questions(
                        page_texts=page_texts,
                        paper_id=meta["paper_id"],
                        course_id=course_id,
                        year=meta.get("year"),
                        session=meta.get("session", "Unknown"),
                        exam_type=meta.get("exam_type", "Unknown"),
                    )
                else:
                    extracted = item["rec"].get("questions", [])
                    q_objs = [
                        ExtractedQuestion(**{**q, "course_id": course_id})
                        for q in extracted
                        if not is_boilerplate_question(q.get("text", ""))
                    ]
                paper_q_counts[meta["paper_id"]] = len(q_objs)
                raw_questions.extend(q_objs)
            for dup_pid, canon_pid in dup_to_canon_pid.items():
                paper_q_counts[dup_pid] = paper_q_counts.get(canon_pid, 0)

            analytics = analyze_course_questions(
                questions=raw_questions,
                syllabus=syllabus,
                backend=backend,
                repeat_threshold=repeat_arg,
                high_weightage_share=config.high_weightage_share,
                medium_weightage_share=config.medium_weightage_share,
            )
            _save_course_cache(
                cache_file,
                {
                    "cache_key": cache_key,
                    "analytics": analytics,
                    "paper_question_counts": paper_q_counts,
                    "questions": [{k: v for k, v in q.to_dict().items() if k != "course_id"} for q in raw_questions],
                },
            )

        paper_entries: list[dict] = []
        for item in resolved_items:
            rec = item["rec"]
            meta = item["meta"]
            page_texts = item["page_texts"]
            pdf_url = rec.get("release_url") or ""
            asset_filename = meta.get("release_asset_name") or (pdf_url.rsplit("/", 1)[-1] if pdf_url else "")
            paper_entries.append(
                {
                    "paper_id": meta["paper_id"],
                    "ftp_path": meta["ftp_path"],
                    "course_code": item["course_code"],
                    "course_name": item["raw_clean_name"],
                    "program": item["program"],
                    "branch": item["dept_info"].ui_label,
                    "semester": item["semester"],
                    "exam_type": meta.get("exam_type", "Unknown"),
                    "session": meta.get("session", "Unknown"),
                    "year": meta.get("year"),
                    "max_marks": meta.get("max_marks"),
                    "duration": meta.get("duration"),
                    "pdf_url": pdf_url,
                    "asset_filename": asset_filename,
                    "pages": rec.get("pages", 0),
                    "chars_per_page": rec.get("chars_per_page", 0),
                    "low_confidence": rec.get("low_confidence", False),
                    "ocr_engine": rec.get("ocr_engine", ""),
                    "full_text_excerpt": "\n".join(page_texts)[:4000],
                    "question_count": paper_q_counts.get(meta["paper_id"], 0),
                }
            )

        high_units = [u["unit_number"] for u in analytics["unit_stats"] if u["weightage_tier"] == "High"]
        serialized_questions = [{k: v for k, v in q.to_dict().items() if k != "course_id"} for q in raw_questions]
        has_latest_syl = bool(latest_syl is not None)
        marks_cov_pct = analytics.get("marks_coverage_pct", 0.0)

        course_detail = {
            **info_serialized,
            "paper_count": len(paper_entries),
            "question_count": len(raw_questions),
            "has_syllabus": has_latest_syl,
            "syllabus_is_latest": has_latest_syl,
            "marks_coverage_pct": marks_cov_pct,
            "syllabus": syllabus.to_dict() if syllabus else None,
            "unit_stats": analytics["unit_stats"],
            "repeated_clusters": analytics["repeated_clusters"],
            "papers": sorted(paper_entries, key=lambda p: (-(p["year"] or 0), p["session"], p["exam_type"])),
            "questions": serialized_questions,
        }
        (out_courses_dir / f"{course_id}.json").write_text(
            _dump_minified(course_detail),
            encoding="utf-8",
        )

        trimmed_topics = sorted(
            {
                t[:80]
                for u in (syllabus.units if syllabus else [])
                for t in u.topics
                if t and len(t) >= 3
            }
        )[:12]

        catalog_courses.append(
            {
                **info_serialized,
                "paper_count": len(paper_entries),
                "question_count": len(raw_questions),
                "has_syllabus": has_latest_syl,
                "syllabus_is_latest": has_latest_syl,
                "marks_coverage_pct": marks_cov_pct,
                "high_weightage_units": high_units,
                "repeated_cluster_count": len(analytics["repeated_clusters"]),
                "topics": trimmed_topics,
            }
        )

        (stubs_dir / f"{course_id}.html").write_text(_render_pagefind_stub(course_detail), encoding="utf-8")

        course_seo_dir = seo_courses_dir / course_id
        course_seo_dir.mkdir(parents=True, exist_ok=True)
        (course_seo_dir / "index.html").write_text(
            _render_course_seo_html(course_detail, base_url),
            encoding="utf-8",
        )

    if not catalog_courses:
        (stubs_dir / "welcome.html").write_text(
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>Campus PYQ Archive</title></head>"
            "<body><main data-pagefind-body><h1>Campus PYQ Archive</h1>"
            "<p>University PYQ archive portal ready. Run backfill-ocr workflow to index scanned papers.</p>"
            "</main></body></html>",
            encoding="utf-8",
        )

    catalog = {
        "generated_at": datetime.now(UTC).isoformat(),
        "total_papers": sum(c["paper_count"] for c in catalog_courses),
        "total_courses": len(catalog_courses),
        "total_questions": sum(c["question_count"] for c in catalog_courses),
        "facets": {
            "programs": sorted(facets["programs"]),
            "branches": sorted(facets["branches"]),
            "semesters": sorted(facets["semesters"]),
            "years": sorted(facets["years"], reverse=True),
            "sessions": sorted(facets["sessions"]),
            "exam_types": sorted(facets["exam_types"]),
        },
        "courses": catalog_courses,
    }
    (out_data_dir / "catalog.json").write_text(_dump_minified(catalog), encoding="utf-8")
    (web_public_dir / "sitemap.xml").write_text(
        _render_sitemap_xml([c["course_id"] for c in catalog_courses], base_url),
        encoding="utf-8",
    )
    return catalog


def _render_pagefind_stub(course_detail: dict) -> str:
    cid = html.escape(course_detail["course_id"])
    program = html.escape(course_detail["program"])
    title = html.escape(f"{course_detail['course_name']} ({course_detail['program']})")
    codes = html.escape(" ".join(course_detail.get("course_codes", [])))
    branches_list = course_detail.get("branches", [])
    origin_list = course_detail.get("origin_branches", [])
    semesters_list = course_detail.get("semesters", [])
    branches = html.escape(", ".join(branches_list))
    origins = html.escape(", ".join(origin_list))
    semesters = html.escape(", ".join(str(s) for s in semesters_list))
    years = html.escape(" ".join(str(y) for y in course_detail.get("years", [])))

    filter_spans = [f"<span data-pagefind-filter='program:{program}'></span>"]
    for b in branches_list:
        filter_spans.append(f"<span data-pagefind-filter='branch:{html.escape(str(b))}'></span>")
    for s in semesters_list:
        filter_spans.append(f"<span data-pagefind-filter='semester:{html.escape(str(s))}'></span>")
    if origins and (course_detail.get("is_legacy") or origin_list != branches_list):
        filter_spans.append(f"<span data-pagefind-meta='origin_branch:{origins}'></span>")

    syllabus = course_detail.get("syllabus")
    syl_blocks = []
    if syllabus:
        for u in syllabus.get("units", []):
            utitle = html.escape(u.get("title") or "")
            topics = html.escape("; ".join(u.get("topics", [])))
            syl_blocks.append(f"<p>{utitle}: {topics}</p>")

    questions = course_detail.get("questions", [])
    q_blocks = []
    for q in questions:
        topic = html.escape(q.get("topic") or "")
        q_blocks.append(f"<p>{html.escape(q['label'])} {topic}: {html.escape(q['text'])}</p>")

    # Emit raw OCR excerpts only when extracted questions are empty to preserve search coverage without ranking noise
    paper_blocks = []
    if not questions:
        for p in course_detail.get("papers", []):
            excerpt = html.escape(p.get("full_text_excerpt", ""))
            if excerpt:
                paper_blocks.append(
                    f"<section><h2>{html.escape(str(p.get('year') or ''))} {html.escape(p.get('session', ''))} "
                    f"{html.escape(p.get('exam_type', ''))}</h2><pre>{excerpt}</pre></section>"
                )

    branch_desc = f"{branches} ({origins})" if origins and origins != branches else branches
    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        f"<meta name='course_id' content='{cid}'>"
        f"<title>{title}</title></head><body><main data-pagefind-body>"
        f"<span data-pagefind-meta='course_id:{cid}'></span>"
        + "".join(filter_spans)
        + f"<div data-pagefind-weight='10'><h1 data-pagefind-meta='title'>{title}</h1>"
        + (f"<p>Codes: {codes}</p>" if codes else "")
        + "</div>"
        + f"<p data-pagefind-weight='6'>Program: {program} | Branches: {branch_desc} | Semesters: {semesters} | Years: {years}</p>"
        + (f"<section data-pagefind-weight='4'>{''.join(syl_blocks)}</section>" if syl_blocks else "")
        + (f"<section data-pagefind-weight='1.5'>{''.join(q_blocks)}</section>" if q_blocks else "")
        + (f"<section data-pagefind-weight='0.8'>{''.join(paper_blocks)}</section>" if paper_blocks else "")
        + "</main></body></html>"
    )


def _render_course_seo_html(course_detail: dict, base_url: str) -> str:
    cid = course_detail["course_id"]
    cid_esc = html.escape(cid)
    cname = course_detail["course_name"]
    prog = course_detail["program"]
    title = html.escape(f"{cname} ({prog}) — RBU & RCOEM PYQ Archive")
    branches = ", ".join(course_detail.get("branches", []))
    codes = ", ".join(course_detail.get("course_codes", []))
    desc_parts = [
        f"{course_detail['paper_count']} PYQ papers",
        f"{course_detail['question_count']} extracted questions",
    ]
    if branches:
        desc_parts.append(f"Branches: {branches}")
    if codes:
        desc_parts.append(f"Codes: {codes}")
    desc = html.escape(f"{cname} ({prog}) previous year question papers, syllabus & repeat clusters. " + " | ".join(desc_parts) + ".")
    canonical = html.escape(f"{base_url}?c={cid}")
    redirect_rel = html.escape(f"../../?c={cid}")
    js_cid = json.dumps(cid)

    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>{title}</title>"
        f"<meta name='description' content='{desc}'>"
        f"<meta property='og:type' content='website'>"
        f"<meta property='og:title' content='{title}'>"
        f"<meta property='og:description' content='{desc}'>"
        f"<meta property='og:url' content='{canonical}'>"
        f"<link rel='canonical' href='{canonical}'>"
        f"<meta http-equiv='refresh' content='0; url={redirect_rel}'>"
        f"<script>window.location.replace('../../?c=' + encodeURIComponent({js_cid}));</script>"
        "</head><body data-pagefind-ignore>"
        f"<p>Redirecting to <a href='{redirect_rel}' data-course='{cid_esc}'>{title}</a>...</p>"
        "</body></html>"
    )


def _render_sitemap_xml(course_ids: list[str], base_url: str) -> str:
    urls = [f"<url><loc>{html.escape(base_url)}</loc></url>"]
    for cid in course_ids:
        urls.append(f"<url><loc>{html.escape(f'{base_url}c/{cid}/')}</loc></url>")
    return (
        "<?xml version='1.0' encoding='UTF-8'?>"
        "<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9'>"
        + "".join(urls)
        + "</urlset>"
    )
