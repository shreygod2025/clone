"""
IIT Techfest Participant Certification routes.

Supports three certificate modes backed by the official 2026 PDF templates:
1. Student Participation (`robo_sumo`, `robo_race`, `robo_innovation`) — Competition + Student Name + School Name
2. Mentor Appreciation (`mentor`) — Mentor Name
3. School Participation (`school`) — School Name

Logs every attempt, success (`certificate_generated: true`), download, and failure
(`certificate_generated: false`, `failed: true`, `failure_reason`) into `IIT_Techfest_Certification`.
Includes registered roster verification (`IIT_Techfest_Certification_Roster`) and Excel/CSV import
for when roster enforcement (`enforce_roster`) is enabled; kept open (`enforce_roster = False`) initially.
"""
from __future__ import annotations

import asyncio
import csv
import io
import logging
import re
import threading
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any, Literal, Optional

import openpyxl
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from pypdf import PdfReader, PdfWriter
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen import canvas

from .shared import db, require_admin_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Techfest Certification"])

COLLECTION_NAME = "IIT_Techfest_Certification"
ROSTER_COLLECTION = "Techfest_participants"
SETTINGS_COLLECTION = "settings"
SETTINGS_DOC_ID = "iit_techfest_certification_settings"
SUPPORT_PHONE = "9920188188"

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets" / "techfest_certificates"

_TEMPLATE_BYTES_CACHE: dict[str, bytes] = {}
_TEMPLATE_CACHE_LOCK = threading.Lock()
_INDEXES_ENSURED = False
_INDEX_LOCK = asyncio.Lock()

CertificateType = Literal["student", "mentor", "school"]

COMPETITIONS: dict[str, dict[str, Any]] = {
    "robo_sumo": {
        "key": "robo_sumo",
        "label": "Robo Sumo",
        "template_file": "student_robo_sumo.pdf",
        "aliases": ("robo sumo", "robosumo", "robo_sumo", "robo-sumo", "sumo"),
    },
    "robo_race": {
        "key": "robo_race",
        "label": "Robo Race",
        "template_file": "student_robo_race.pdf",
        "aliases": ("robo race", "roborace", "robo_race", "robo-race", "race"),
    },
    "robo_innovation": {
        "key": "robo_innovation",
        "label": "Robotic Innovation Challenge",
        "template_file": "student_robo_innovation.pdf",
        "aliases": (
            "robotic innovation",
            "robotic innovation challenge",
            "robotics innovation",
            "robo innovation",
            "robo_innovation",
            "robo-innovation",
            "innovation",
        ),
    },
}

# Measured PDF stamp coordinates in points (templates are landscape 841.89 x 595.28 pt; y measured from top).
TEMPLATE_STAMP_SPECS: dict[str, dict[str, Any]] = {
    "student_robo_sumo": {
        "file": "student_robo_sumo.pdf",
        "fields": {
            "participant_name": {
                "center_x": 421.0,
                "top_baseline_y": 226.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 28.0,
                "min_size": 14.0,
                "max_width": 480.0,
                "color_hex": "#052252",
            },
            "school_name": {
                "center_x": 442.0,
                "top_baseline_y": 264.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 20.0,
                "min_size": 10.0,
                "max_width": 450.0,
                "color_hex": "#052252",
            },
        },
    },
    "student_robo_race": {
        "file": "student_robo_race.pdf",
        "fields": {
            "participant_name": {
                "center_x": 421.0,
                "top_baseline_y": 226.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 28.0,
                "min_size": 14.0,
                "max_width": 480.0,
                "color_hex": "#052252",
            },
            "school_name": {
                "center_x": 442.0,
                "top_baseline_y": 264.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 20.0,
                "min_size": 10.0,
                "max_width": 450.0,
                "color_hex": "#052252",
            },
        },
    },
    "student_robo_innovation": {
        "file": "student_robo_innovation.pdf",
        "fields": {
            "participant_name": {
                "center_x": 421.0,
                "top_baseline_y": 226.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 28.0,
                "min_size": 14.0,
                "max_width": 480.0,
                "color_hex": "#052252",
            },
            "school_name": {
                "center_x": 442.0,
                "top_baseline_y": 264.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 20.0,
                "min_size": 10.0,
                "max_width": 450.0,
                "color_hex": "#052252",
            },
        },
    },
    "school": {
        "file": "school_participation.pdf",
        "fields": {
            "school_name": {
                "center_x": 421.0,
                "top_baseline_y": 295.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 30.0,
                "min_size": 10.0,
                "max_width": 480.0,
                "color_hex": "#052252",
            },
        },
    },
    "mentor": {
        "file": "mentor_certificate.pdf",
        "fields": {
            "participant_name": {
                "center_x": 415.0,
                "top_baseline_y": 339.5,
                "font_name": "Helvetica-BoldOblique",
                "start_size": 32.0,
                "min_size": 14.0,
                "max_width": 460.0,
                "color_hex": "#052252",
            },
        },
    },
}


class CertInitiateIn(BaseModel):
    certificate_type: CertificateType = "student"
    participant_name: str = Field(default="", max_length=160)
    school_name: str = Field(default="", max_length=200)
    email: str = Field(default="", max_length=200)
    lookup_by: Literal["name", "email", "auto"] = "auto"
    competition: str = Field(default="", max_length=80)


class CertStatusIn(BaseModel):
    status: str = Field(..., max_length=40)
    failure_reason: Optional[str] = Field(default=None, max_length=500)


class CertLogFailureIn(BaseModel):
    certificate_type: str = Field(default="student", max_length=32)
    participant_name: str = Field(default="", max_length=160)
    school_name: str = Field(default="", max_length=200)
    email: str = Field(default="", max_length=200)
    competition: str = Field(default="", max_length=80)
    failure_reason: str = Field(..., max_length=500)
    record_id: Optional[str] = Field(default=None, max_length=100)


class CertSettingsUpdateIn(BaseModel):
    enforce_roster: bool


class RosterItemIn(BaseModel):
    certificate_type: CertificateType = "student"
    participant_name: str = Field(default="", max_length=160)
    school_name: str = Field(default="", max_length=200)
    competition: str = Field(default="", max_length=80)


class RosterBulkImportIn(BaseModel):
    items: list[RosterItemIn] = Field(default_factory=list)
    replace_existing: bool = False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clean_text(value: str) -> str:
    return " ".join((value or "").strip().split())


def _to_title_case(value: str) -> str:
    """Format names/schools cleanly with first letter capitalized while preserving short acronyms."""
    cleaned = _clean_text(value)
    if not cleaned:
        return ""
    is_uniform_case = cleaned.islower() or cleaned.isupper()
    words: list[str] = []
    for word in cleaned.split():
        if not is_uniform_case and len(word) <= 6 and word.isupper():
            words.append(word)
            continue
        base = word.lower() if is_uniform_case else word
        words.append(re.sub(r"(^|[.\-/(])([a-z])", lambda m: m.group(1) + m.group(2).upper(), base))
    return " ".join(words)


def _normalize_key(value: str) -> str:
    return _clean_text(value).lower()


def _normalize_alnum_key(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", (value or "").lower())).strip()


def _normalize_competition(raw: str) -> str:
    norm = _normalize_key(raw)
    if not norm:
        return ""
    if norm in COMPETITIONS:
        return norm
    for comp_key, cfg in COMPETITIONS.items():
        if norm in cfg["aliases"] or any(alias in norm for alias in cfg["aliases"]):
            return comp_key
    return ""


def _extract_competitions(raw: str) -> list[str]:
    """Extract one or more normalized competition keys from strings like 'Robo Sumo + Robo Race'."""
    norm = _normalize_key(raw)
    if not norm:
        return []
    parts = [p.strip() for p in re.split(r"[+,/&]| and ", norm) if p.strip()]
    found: list[str] = []
    for part in parts:
        comp = _normalize_competition(part)
        if comp and comp not in found:
            found.append(comp)
    if found:
        return found
    single = _normalize_competition(norm)
    return [single] if single else []


def _resolve_template_key(certificate_type: str, competition_key: str) -> str:
    if certificate_type == "mentor":
        return "mentor"
    if certificate_type == "school":
        return "school"
    if certificate_type == "student" and competition_key in COMPETITIONS:
        return f"student_{competition_key}"
    raise ValueError(f"Unsupported certificate template mapping: {certificate_type} / {competition_key}")


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for") or ""
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else ""


def _fit_font_size(text: str, font_name: str, start_size: float, min_size: float, max_width: float) -> float:
    size = float(start_size)
    while size > min_size and pdfmetrics.stringWidth(text, font_name, size) > max_width:
        size -= 0.5
    return size


def _safe_filename(display_name: str, cert_type: str, comp_key: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", display_name).strip("_")[:48] or "Participant"
    suffix = comp_key if cert_type == "student" and comp_key else cert_type
    return f"IIT_Techfest_2026_{suffix}_{slug}.pdf"


def _get_template_bytes(filename: str) -> bytes:
    """Cache raw certificate template PDF bytes in RAM to avoid repeated 2+ MB disk reads under load."""
    cached = _TEMPLATE_BYTES_CACHE.get(filename)
    if cached is not None:
        return cached
    template_path = ASSETS_DIR / filename
    if not template_path.exists():
        raise FileNotFoundError(f"Certificate PDF template missing: {filename}")
    raw = template_path.read_bytes()
    with _TEMPLATE_CACHE_LOCK:
        _TEMPLATE_BYTES_CACHE.setdefault(filename, raw)
        return _TEMPLATE_BYTES_CACHE[filename]


async def ensure_techfest_cert_indexes() -> None:
    """Idempotently create MongoDB indexes for Techfest certification lookups and audit logs."""
    global _INDEXES_ENSURED
    if _INDEXES_ENSURED:
        return
    async with _INDEX_LOCK:
        if _INDEXES_ENSURED:
            return
        try:
            cert_col = db[COLLECTION_NAME]
            roster_col = db[ROSTER_COLLECTION]
            await asyncio.gather(
                cert_col.create_index("id", unique=True),
                cert_col.create_index([("certificate_generated", 1), ("open_mode", 1), ("roster_record_id", 1)]),
                cert_col.create_index([("certificate_generated", 1), ("certificate_type", 1), ("competition", 1), ("normalized_name", 1)]),
                cert_col.create_index([("certificate_generated", 1), ("certificate_type", 1), ("normalized_school", 1)]),
                cert_col.create_index([("created_at", -1)]),
                roster_col.create_index("id"),
                roster_col.create_index([("certificate_type", 1), ("competition", 1), ("normalized_name", 1)]),
                roster_col.create_index([("certificate_type", 1), ("competition", 1), ("alnum_name", 1)]),
                roster_col.create_index([("certificate_type", 1), ("competition", 1), ("stripped_name", 1)]),
                roster_col.create_index([("certificate_type", 1), ("competition", 1), ("first_word", 1)]),
                roster_col.create_index([("certificate_type", 1), ("normalized_school", 1)]),
                roster_col.create_index([("certificate_type", 1), ("alnum_school", 1)]),
                roster_col.create_index([("certificate_type", 1), ("email", 1)]),
                roster_col.create_index([("certificate_type", 1), ("contact_email", 1)]),
                roster_col.create_index([("certificate_type", 1), ("student_email", 1)]),
            )
            _INDEXES_ENSURED = True
        except Exception as exc:
            logger.warning("Could not create all Techfest certification indexes: %s", exc)


def render_certificate_pdf_bytes(
    certificate_type: str,
    participant_name: str,
    school_name: str,
    competition_key: str,
) -> tuple[bytes, str]:
    """Overlay participant/school details onto the corresponding 2026 PDF template."""
    template_key = _resolve_template_key(certificate_type, competition_key)
    spec = TEMPLATE_STAMP_SPECS[template_key]
    template_bytes = _get_template_bytes(spec["file"])

    writer = PdfWriter(clone_from=BytesIO(template_bytes))
    base_page = writer.pages[0]
    width = float(base_page.mediabox.width)
    height = float(base_page.mediabox.height)

    overlay_buf = BytesIO()
    c = canvas.Canvas(overlay_buf, pagesize=(width, height))
    values = {
        "participant_name": _to_title_case(participant_name),
        "school_name": _to_title_case(school_name),
    }

    for field_name, field_spec in spec["fields"].items():
        text_val = values.get(field_name, "")
        if not text_val:
            continue
        font_size = _fit_font_size(
            text_val,
            field_spec["font_name"],
            field_spec["start_size"],
            field_spec["min_size"],
            field_spec["max_width"],
        )
        c.setFont(field_spec["font_name"], font_size)
        c.setFillColor(HexColor(field_spec["color_hex"]))
        c.drawCentredString(field_spec["center_x"], height - field_spec["top_baseline_y"], text_val)

    c.save()
    overlay_buf.seek(0)
    overlay_page = PdfReader(overlay_buf).pages[0]
    base_page.merge_page(overlay_page)

    out_buf = BytesIO()
    writer.write(out_buf)
    return out_buf.getvalue(), template_key


async def _get_cert_settings() -> dict:
    doc = await db[SETTINGS_COLLECTION].find_one({"id": SETTINGS_DOC_ID}, {"_id": 0})
    if not doc:
        return {"id": SETTINGS_DOC_ID, "enforce_roster": True}
    return {"id": SETTINGS_DOC_ID, "enforce_roster": bool(doc.get("enforce_roster", True))}


def _roster_mismatch_reason(certificate_type: str, via_email: bool = False) -> str:
    if via_email:
        if certificate_type == "student":
            return (
                "No student registration with this email was found for the selected competition. "
                f"Please verify using your Student Name or contact support at {SUPPORT_PHONE}."
            )
        if certificate_type == "mentor":
            return (
                "No mentor registration was found for this email address. "
                f"Please check your registered mentor email/name or contact support at {SUPPORT_PHONE}."
            )
        return (
            "No school registration was found for this email address. "
            f"Please check your registered school email/name or contact support at {SUPPORT_PHONE}."
        )
    if certificate_type == "student":
        return (
            "No matching student registration found for this name and competition. "
            "Students can only download their registered Student Participation certificate. "
            f"Need help? Contact {SUPPORT_PHONE}."
        )
    if certificate_type == "mentor":
        return (
            "No matching mentor registration found for this name. "
            "Only registered mentors can download the Mentor Certificate. "
            f"Need help? Contact {SUPPORT_PHONE}."
        )
    return (
        "No matching school registration found for this school name. "
        "Only registered schools can download the School Participation certificate. "
        f"Need help? Contact {SUPPORT_PHONE}."
    )


def _is_valid_email(value: str) -> bool:
    cleaned = _clean_text(value)
    return bool(re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned))


_HONORIFIC_RE = re.compile(r"^(master|mr|ms|mrs|miss|dr)\.?\s+", re.IGNORECASE)


def _strip_honorific(value: str) -> str:
    return _HONORIFIC_RE.sub("", _clean_text(value)).strip()


def _schools_compatible(entered: str, db_school: str) -> bool:
    """Verify entered school matches DB school (handles exact, punctuation, or city-suffix omissions)."""
    a = _normalize_alnum_key(entered)
    b = _normalize_alnum_key(db_school)
    if not a or not b:
        return False
    if a == b or b.startswith(a) or a.startswith(b):
        return True
    a_tokens = [t for t in a.split() if len(t) > 1]
    b_tokens = {t for t in b.split() if len(t) > 1}
    if len(a_tokens) >= 2 and all(t in b_tokens for t in a_tokens):
        return True
    return False


async def _check_roster_by_email(
    certificate_type: str,
    email: str,
    competition_key: str,
    school_name: str = "",
) -> Optional[dict]:
    clean_email = _clean_text(email).lower()
    if not clean_email:
        return None
    email_regex = r"^\s*" + re.escape(clean_email) + r"\s*$"

    if certificate_type == "student":
        query = {
            "certificate_type": "student",
            "competition": competition_key,
            "$or": [
                {"email": {"$regex": email_regex, "$options": "i"}},
                {"emails": {"$regex": email_regex, "$options": "i"}},
                {"student_email": {"$regex": email_regex, "$options": "i"}},
            ],
        }
        candidates = await db[ROSTER_COLLECTION].find(query, {"_id": 0}).to_list(30)
        matched_school = [c for c in candidates if _schools_compatible(school_name, c.get("school_name", ""))]
        if not matched_school:
            return None
        matched_school.sort(key=lambda c: len(c.get("participant_name") or ""), reverse=True)
        return matched_school[0]
    elif certificate_type == "mentor":
        query = {
            "certificate_type": "mentor",
            "$or": [
                {"email": {"$regex": email_regex, "$options": "i"}},
                {"emails": {"$regex": email_regex, "$options": "i"}},
                {"contact_email": {"$regex": email_regex, "$options": "i"}},
            ],
        }
    else:
        query = {
            "certificate_type": "school",
            "$or": [
                {"contact_email": {"$regex": email_regex, "$options": "i"}},
                {"email": {"$regex": email_regex, "$options": "i"}},
                {"emails": {"$regex": email_regex, "$options": "i"}},
            ],
        }

    return await db[ROSTER_COLLECTION].find_one(query, {"_id": 0})


def _build_ws_regex(value: str) -> str:
    tokens = [re.escape(part) for part in _clean_text(value).split()]
    if not tokens:
        return r"^$"
    return r"^\s*" + r"\s+".join(tokens) + r"\s*$"


async def _check_roster_entry(
    certificate_type: str,
    participant_name: str,
    school_name: str,
    competition_key: str,
) -> Optional[dict]:
    norm_name = _normalize_key(participant_name)
    alnum_name = _normalize_alnum_key(participant_name)
    stripped_lower = _normalize_key(_strip_honorific(participant_name))
    norm_school = _normalize_key(school_name)
    alnum_school = _normalize_alnum_key(school_name)
    name_regex = _build_ws_regex(participant_name)
    school_regex = _build_ws_regex(school_name)

    if certificate_type == "student":
        exact_query = {
            "certificate_type": "student",
            "competition": competition_key,
            "$or": [
                {"normalized_name": norm_name},
                {"alnum_name": alnum_name},
                {"stripped_name": stripped_lower},
                {"participant_name": {"$regex": name_regex, "$options": "i"}},
            ],
        }
        exact_candidates = await db[ROSTER_COLLECTION].find(exact_query, {"_id": 0}).to_list(30)
        school_matched = [c for c in exact_candidates if _schools_compatible(school_name, c.get("school_name", ""))]
        if school_matched:
            return school_matched[0]

        # Single-word / no-surname allowance: first token matches a DB single-word student at the same school
        tokens = stripped_lower.split()
        if tokens:
            single_query = {
                "certificate_type": "student",
                "competition": competition_key,
                "first_word": tokens[0],
                "$or": [
                    {"is_single_word": True},
                    {"name_flag": {"$regex": "single", "$options": "i"}},
                ],
            }
            single_candidates = await db[ROSTER_COLLECTION].find(single_query, {"_id": 0}).to_list(30)
            for sc in single_candidates:
                if _schools_compatible(school_name, sc.get("school_name", "")):
                    copy_doc = dict(sc)
                    copy_doc["_expanded_from_single_word"] = True
                    return copy_doc
        return None
    elif certificate_type == "mentor":
        query = {
            "certificate_type": "mentor",
            "$or": [
                {"normalized_name": norm_name},
                {"alnum_name": alnum_name},
                {"stripped_name": stripped_lower},
                {"participant_name": {"$regex": name_regex, "$options": "i"}},
            ],
        }
    else:
        query = {
            "certificate_type": "school",
            "$or": [
                {"normalized_school": norm_school},
                {"alnum_school": alnum_school},
                {"school_name": {"$regex": school_regex, "$options": "i"}},
            ],
        }

    return await db[ROSTER_COLLECTION].find_one(query, {"_id": 0})


async def _insert_failure_record(
    *,
    certificate_type: str,
    participant_name: str,
    school_name: str,
    competition_key: str,
    failure_reason: str,
    ip_address: str,
    user_agent: str,
    email: str = "",
    existing_record_id: Optional[str] = None,
) -> str:
    now = _now_iso()
    comp_label = COMPETITIONS.get(competition_key, {}).get("label", competition_key)
    if existing_record_id:
        existing = await db[COLLECTION_NAME].find_one({"id": existing_record_id}, {"_id": 0})
        if existing:
            await db[COLLECTION_NAME].update_one(
                {"id": existing_record_id},
                {
                    "$set": {
                        "certificate_generated": bool(existing.get("certificate_generated", False)),
                        "failed": True,
                        "status": "failed",
                        "failure_reason": failure_reason,
                        "updated_at": now,
                    }
                },
            )
            return existing_record_id

    record_id = str(uuid.uuid4())
    display_name = (school_name if certificate_type == "school" else participant_name) or email
    await db[COLLECTION_NAME].insert_one(
        {
            "id": record_id,
            "certificate_id": f"OLL-TF-{record_id[:8].upper()}",
            "certificate_type": certificate_type,
            "participant_name": participant_name,
            "school_name": school_name,
            "email": email,
            "competition": competition_key,
            "competition_label": comp_label,
            "display_name": display_name,
            "normalized_name": _normalize_key(display_name),
            "certificate_generated": False,
            "downloaded": False,
            "failed": True,
            "status": "failed",
            "failure_reason": failure_reason,
            "ip_address": ip_address,
            "user_agent": user_agent,
            "created_at": now,
            "updated_at": now,
        }
    )
    return record_id


def _validate_inputs(
    certificate_type: str,
    participant_name: str,
    school_name: str,
    raw_competition: str,
) -> tuple[str, str, str, str]:
    clean_name = _to_title_case(participant_name)
    clean_school = _to_title_case(school_name)
    comp_key = _normalize_competition(raw_competition) if certificate_type == "student" else ""

    if certificate_type == "student":
        if not comp_key:
            raise ValueError("Please select a valid competition (Robo Sumo, Robo Race, or Robotic Innovation Challenge).")
        if len(clean_name) < 2:
            raise ValueError("Please enter the student's full name (at least 2 characters).")
        if len(clean_school) < 2:
            raise ValueError("Please enter the school name (at least 2 characters).")
        return certificate_type, clean_name, clean_school, comp_key

    if certificate_type == "mentor":
        if len(clean_name) < 2:
            raise ValueError("Please enter the mentor's full name (at least 2 characters).")
        return certificate_type, clean_name, "", ""

    if certificate_type == "school":
        if len(clean_school) < 2:
            raise ValueError("Please enter the school name (at least 2 characters).")
        return certificate_type, "", clean_school, ""

    raise ValueError("Invalid certificate type. Must be student, mentor, or school.")


def _parse_roster_rows(filename: str, raw_bytes: bytes, default_type: str, default_comp: str) -> list[dict]:
    """Parse CSV or XLSX rows into normalized roster records."""
    rows: list[dict[str, str]] = []
    lower_name = (filename or "").lower()

    if lower_name.endswith(".csv"):
        text = raw_bytes.decode("utf-8-sig", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        for r in reader:
            rows.append({str(k or "").strip().lower(): str(v or "").strip() for k, v in (r or {}).items()})
    elif lower_name.endswith(".xlsx") or lower_name.endswith(".xlsm"):
        wb = openpyxl.load_workbook(BytesIO(raw_bytes), read_only=True, data_only=True)
        ws = wb.active
        header_row: list[str] = []
        for idx, row in enumerate(ws.iter_rows(values_only=True)):
            if idx == 0:
                header_row = [str(c or "").strip().lower() for c in row]
                continue
            if not any(row):
                continue
            item = {}
            for col_i, val in enumerate(row):
                key = header_row[col_i] if col_i < len(header_row) else f"col_{col_i}"
                item[key] = "" if val is None else str(val).strip()
            rows.append(item)
        wb.close()
    else:
        raise ValueError("Please upload a .xlsx or .csv file.")

    parsed: list[dict] = []
    for row in rows:
        raw_type = row.get("certificate_type") or row.get("type") or row.get("role") or default_type
        cert_type = _normalize_key(raw_type)
        if cert_type not in ("student", "mentor", "school"):
            cert_type = default_type

        name = _clean_text(
            row.get("participant_name")
            or row.get("student_name")
            or row.get("student name")
            or row.get("mentor_name")
            or row.get("mentor name")
            or row.get("name")
            or row.get("full_name")
            or ""
        )
        school = _clean_text(
            row.get("certificate name")
            or row.get("school_name")
            or row.get("school")
            or row.get("institution")
            or (name if cert_type == "school" else "")
        )
        raw_comp = (
            row.get("competition")
            or row.get("competition_name")
            or row.get("track")
            or row.get("category")
            or row.get("event")
            or default_comp
        )
        comp_keys = _extract_competitions(raw_comp) if cert_type == "student" else [""]

        if cert_type == "student" and (not name or not comp_keys):
            continue
        if cert_type == "mentor" and not name:
            continue
        if cert_type == "school" and not school:
            continue

        for comp_key in comp_keys:
            parsed.append(
                {
                    "certificate_type": cert_type,
                    "participant_name": "" if cert_type == "school" else name,
                    "school_name": "" if cert_type == "mentor" else school,
                    "competition": comp_key,
                    "competition_label": COMPETITIONS.get(comp_key, {}).get("label", ""),
                    "normalized_name": _normalize_key("" if cert_type == "school" else name),
                    "alnum_name": _normalize_alnum_key("" if cert_type == "school" else name),
                    "normalized_school": _normalize_key("" if cert_type == "mentor" else school),
                    "alnum_school": _normalize_alnum_key("" if cert_type == "mentor" else school),
                }
            )
    return parsed


@router.get("/techfest/certifications/meta")
async def get_certification_meta():
    settings, total_roster, student_roster, mentor_roster, school_roster = await asyncio.gather(
        _get_cert_settings(),
        db[ROSTER_COLLECTION].count_documents({}),
        db[ROSTER_COLLECTION].count_documents({"certificate_type": "student"}),
        db[ROSTER_COLLECTION].count_documents({"certificate_type": "mentor"}),
        db[ROSTER_COLLECTION].count_documents({"certificate_type": "school"}),
    )
    templates_ready = all((ASSETS_DIR / spec["file"]).exists() for spec in TEMPLATE_STAMP_SPECS.values())
    return {
        "collection": COLLECTION_NAME,
        "roster_collection": ROSTER_COLLECTION,
        "templates_ready": templates_ready,
        "enforce_roster": settings["enforce_roster"],
        "support_phone": SUPPORT_PHONE,
        "roster_counts": {
            "total": total_roster,
            "student": student_roster,
            "mentor": mentor_roster,
            "school": school_roster,
        },
        "certificate_types": [
            {"key": "student", "label": "Student"},
            {"key": "mentor", "label": "Mentor"},
            {"key": "school", "label": "School"},
        ],
        "competitions": [
            {"key": cfg["key"], "label": cfg["label"]}
            for cfg in COMPETITIONS.values()
        ],
    }


async def _find_existing_generated_cert(
    *,
    cert_type: str,
    comp_key: str,
    display_name: str,
    clean_school: str,
    matched_roster: Optional[dict],
) -> Optional[dict]:
    or_filters: list[dict[str, Any]] = []
    if matched_roster and matched_roster.get("id"):
        or_filters.append({"roster_record_id": matched_roster["id"]})
    if cert_type == "student" and display_name and clean_school and comp_key:
        or_filters.append(
            {
                "certificate_type": "student",
                "competition": comp_key,
                "normalized_name": _normalize_key(display_name),
                "normalized_school": _normalize_key(clean_school),
            }
        )
    elif cert_type == "mentor" and display_name:
        or_filters.append(
            {
                "certificate_type": "mentor",
                "normalized_name": _normalize_key(display_name),
            }
        )
    elif cert_type == "school" and clean_school:
        or_filters.append(
            {
                "certificate_type": "school",
                "normalized_school": _normalize_key(clean_school),
            }
        )
    if not or_filters:
        return None
    return await db[COLLECTION_NAME].find_one(
        {"certificate_generated": True, "open_mode": {"$ne": True}, "$or": or_filters},
        {"_id": 0, "id": 1, "certificate_id": 1, "display_name": 1},
    )


async def _resolve_certification_request(
    payload: CertInitiateIn,
    request: Request,
    *,
    skip_roster: bool = False,
) -> dict[str, Any]:
    ip_addr = _client_ip(request)
    ua = (request.headers.get("user-agent") or "")[:300]

    raw_email = "" if skip_roster else _clean_text(payload.email)
    if not skip_roster and not raw_email and payload.lookup_by == "auto":
        if "@" in (payload.participant_name or ""):
            raw_email = _clean_text(payload.participant_name)
        elif "@" in (payload.school_name or ""):
            raw_email = _clean_text(payload.school_name)

    use_email_lookup = (not skip_roster) and (payload.lookup_by == "email" or bool(raw_email))

    settings = await _get_cert_settings()
    matched_roster = None
    cert_type = payload.certificate_type
    clean_email = raw_email.lower()
    comp_key = _normalize_competition(payload.competition) if cert_type == "student" else ""

    if use_email_lookup:
        if cert_type == "student" and not comp_key:
            reason = "Please select a valid competition (Robo Sumo, Robo Race, or Robotic Innovation Challenge)."
            await _insert_failure_record(
                certificate_type=cert_type,
                participant_name="",
                school_name="",
                email=clean_email,
                competition_key="",
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=400, detail=reason)

        if not _is_valid_email(clean_email):
            reason = "Please enter a valid registered email address."
            await _insert_failure_record(
                certificate_type=cert_type,
                participant_name="",
                school_name=_to_title_case(payload.school_name) if cert_type == "student" else "",
                email=clean_email,
                competition_key=comp_key,
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=400, detail=reason)

        entered_school = _to_title_case(payload.school_name)
        if cert_type == "student" and len(entered_school) < 2:
            reason = "Please enter the school name (at least 2 characters)."
            await _insert_failure_record(
                certificate_type=cert_type,
                participant_name="",
                school_name=entered_school,
                email=clean_email,
                competition_key=comp_key,
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=400, detail=reason)

        matched_roster = await _check_roster_by_email(
            cert_type,
            clean_email,
            comp_key,
            school_name=entered_school if cert_type == "student" else "",
        )
        if not matched_roster:
            reason = _roster_mismatch_reason(cert_type, via_email=True)
            await _insert_failure_record(
                certificate_type=cert_type,
                participant_name="",
                school_name=entered_school if cert_type == "student" else "",
                email=clean_email,
                competition_key=comp_key,
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=403, detail=reason)

        clean_name = _to_title_case(matched_roster.get("participant_name") or "")
        clean_school = _to_title_case(matched_roster.get("school_name") or entered_school)
        if cert_type == "mentor":
            clean_school = ""
        elif cert_type == "school":
            clean_name = ""
        elif cert_type == "student" and (matched_roster.get("is_single_word") or matched_roster.get("name_missing")):
            existing_gen = await _find_existing_generated_cert(
                cert_type=cert_type,
                comp_key=comp_key,
                display_name=clean_name,
                clean_school=clean_school,
                matched_roster=matched_roster,
            )
            if existing_gen:
                reason = (
                    f"A certificate has already been generated for {existing_gen.get('display_name') or clean_name or clean_school}. "
                    f"You cannot generate or edit it again. Need help? Contact {SUPPORT_PHONE}."
                )
                await _insert_failure_record(
                    certificate_type=cert_type,
                    participant_name=clean_name,
                    school_name=clean_school,
                    email=clean_email,
                    competition_key=comp_key,
                    failure_reason=reason,
                    ip_address=ip_addr,
                    user_agent=ua,
                )
                raise HTTPException(status_code=403, detail=reason)

            supplied_name = _to_title_case(payload.participant_name)
            if len(supplied_name) < 2:
                first_disp = _to_title_case(matched_roster.get("participant_name") or "")
                return {
                    "early_response": {
                        "requires_full_name": True,
                        "first_name": first_disp,
                        "school_name": clean_school,
                        "name_missing": bool(matched_roster.get("name_missing")),
                        "message": (
                            f"Only your first name ({first_disp}) is recorded for this registration. Please enter your full name with surname."
                            if first_disp
                            else "Please enter your full name as you want it printed on your certificate."
                        ),
                    }
                }
            if not matched_roster.get("name_missing") and matched_roster.get("first_word"):
                sup_first = (_normalize_key(_strip_honorific(supplied_name)).split() or [""])[0]
                if sup_first != matched_roster["first_word"]:
                    reason = (
                        f"Entered full name must start with your registered first name ({_to_title_case(matched_roster['first_word'])}). "
                        f"Need help? Contact {SUPPORT_PHONE}."
                    )
                    await _insert_failure_record(
                        certificate_type=cert_type,
                        participant_name=supplied_name,
                        school_name=clean_school,
                        email=clean_email,
                        competition_key=comp_key,
                        failure_reason=reason,
                        ip_address=ip_addr,
                        user_agent=ua,
                    )
                    raise HTTPException(status_code=403, detail=reason)
            clean_name = supplied_name
    else:
        try:
            cert_type, clean_name, clean_school, comp_key = _validate_inputs(
                payload.certificate_type,
                payload.participant_name,
                payload.school_name,
                payload.competition,
            )
        except ValueError as val_err:
            reason = str(val_err)
            await _insert_failure_record(
                certificate_type=payload.certificate_type,
                participant_name=_clean_text(payload.participant_name),
                school_name=_clean_text(payload.school_name),
                competition_key=_normalize_competition(payload.competition),
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=400, detail=reason) from val_err

        if settings["enforce_roster"] and not skip_roster:
            matched_roster = await _check_roster_entry(cert_type, clean_name, clean_school, comp_key)
            if not matched_roster:
                reason = _roster_mismatch_reason(cert_type, via_email=False)
                await _insert_failure_record(
                    certificate_type=cert_type,
                    participant_name=clean_name,
                    school_name=clean_school,
                    competition_key=comp_key,
                    failure_reason=reason,
                    ip_address=ip_addr,
                    user_agent=ua,
                )
                raise HTTPException(status_code=403, detail=reason)

            # Use canonical database spelling unless a single-word DB entry was expanded with surname
            if matched_roster.get("_expanded_from_single_word"):
                clean_school = _to_title_case(matched_roster.get("school_name") or clean_school)
            else:
                if matched_roster.get("participant_name") and cert_type in ("student", "mentor"):
                    clean_name = _to_title_case(matched_roster["participant_name"])
                if matched_roster.get("school_name") and cert_type in ("student", "school"):
                    clean_school = _to_title_case(matched_roster["school_name"])

    display_name = clean_school if cert_type == "school" else clean_name
    comp_label = COMPETITIONS.get(comp_key, {}).get("label", "")

    if not skip_roster:
        existing_gen = await _find_existing_generated_cert(
            cert_type=cert_type,
            comp_key=comp_key,
            display_name=display_name,
            clean_school=clean_school,
            matched_roster=matched_roster,
        )
        if existing_gen:
            reason = (
                f"A certificate has already been generated for {existing_gen.get('display_name') or display_name}. "
                f"You cannot generate or edit it again. Need help? Contact {SUPPORT_PHONE}."
            )
            await _insert_failure_record(
                certificate_type=cert_type,
                participant_name=clean_name,
                school_name=clean_school,
                email=clean_email,
                competition_key=comp_key,
                failure_reason=reason,
                ip_address=ip_addr,
                user_agent=ua,
            )
            raise HTTPException(status_code=403, detail=reason)

    return {
        "cert_type": cert_type,
        "clean_name": clean_name,
        "clean_school": clean_school,
        "clean_email": clean_email,
        "comp_key": comp_key,
        "comp_label": comp_label,
        "display_name": display_name,
        "use_email_lookup": use_email_lookup,
        "matched_roster": matched_roster,
        "settings": settings,
        "ip_addr": ip_addr,
        "ua": ua,
    }


async def _initiate_cert_record(payload: CertInitiateIn, request: Request, *, open_mode: bool) -> dict[str, Any]:
    await ensure_techfest_cert_indexes()
    resolved = await _resolve_certification_request(payload, request, skip_roster=open_mode)
    if "early_response" in resolved:
        return resolved["early_response"]

    now = _now_iso()
    record_id = str(uuid.uuid4())
    certificate_id = f"OLL-TF-{record_id[:8].upper()}"
    cert_type = resolved["cert_type"]
    clean_name = resolved["clean_name"]
    clean_school = resolved["clean_school"]
    comp_key = resolved["comp_key"]
    comp_label = resolved["comp_label"]
    display_name = resolved["display_name"]
    roster_record_id = (resolved.get("matched_roster") or {}).get("id", "")

    doc = {
        "id": record_id,
        "certificate_id": certificate_id,
        "certificate_type": cert_type,
        "participant_name": clean_name,
        "school_name": clean_school,
        "email": resolved["clean_email"],
        "lookup_by": "email" if resolved["use_email_lookup"] else "name",
        "competition": comp_key,
        "competition_label": comp_label,
        "display_name": display_name,
        "normalized_name": _normalize_key(display_name),
        "normalized_school": _normalize_key(clean_school),
        "open_mode": open_mode,
        **({"generate_by": "admin"} if open_mode else {}),
        "roster_record_id": roster_record_id,
        "roster_verified": False if open_mode else bool(resolved["matched_roster"]),
        "enforce_roster_active": False if open_mode else resolved["settings"]["enforce_roster"],
        "certificate_generated": False,
        "preview_generated": False,
        "preview_count": 0,
        "downloaded": False,
        "failed": False,
        "edit_count": 0,
        "max_edits": 0 if open_mode else 1,
        "status": "initiated",
        "failure_reason": None,
        "ip_address": resolved["ip_addr"],
        "user_agent": resolved["ua"],
        "created_at": now,
        "updated_at": now,
    }
    await db[COLLECTION_NAME].insert_one(doc)
    return {
        "id": record_id,
        "certificate_id": certificate_id,
        "certificate_type": cert_type,
        "participant_name": clean_name,
        "school_name": clean_school,
        "competition": comp_key,
        "competition_label": comp_label,
        "display_name": display_name,
        "filename": _safe_filename(display_name, cert_type, comp_key),
        "edit_count": 0,
        "max_edits": 0 if open_mode else 1,
        "certificate_generated": False,
        **({"generate_by": "admin"} if open_mode else {}),
    }


async def _revise_cert_record(
    record_id: str,
    payload: CertInitiateIn,
    request: Request,
    *,
    open_mode: bool,
) -> dict[str, Any]:
    if open_mode:
        raise HTTPException(status_code=400, detail="Editing is not allowed on admin certification links.")

    doc = await db[COLLECTION_NAME].find_one({"id": record_id}, {"_id": 0})
    if not doc or bool(doc.get("open_mode")) != open_mode:
        raise HTTPException(status_code=404, detail="Certification request record not found.")

    if doc.get("certificate_generated") or doc.get("downloaded"):
        raise HTTPException(
            status_code=400,
            detail="Certificate has already been generated and cannot be edited or generated again.",
        )
    if int(doc.get("edit_count") or 0) >= 1:
        raise HTTPException(status_code=400, detail="Only one edit is allowed per certificate.")

    # Never re-check MongoDB Techfest_participants during the 1-time edit
    resolved = await _resolve_certification_request(payload, request, skip_roster=True)
    if "early_response" in resolved:
        return resolved["early_response"]

    now = _now_iso()
    cert_type = resolved["cert_type"]
    clean_name = resolved["clean_name"]
    clean_school = resolved["clean_school"]
    comp_key = resolved["comp_key"]
    comp_label = resolved["comp_label"]
    display_name = resolved["display_name"]

    update_result = await db[COLLECTION_NAME].update_one(
        {
            "id": record_id,
            "certificate_generated": {"$ne": True},
            "downloaded": {"$ne": True},
            "edit_count": {"$lt": 1},
        },
        {
            "$set": {
                "certificate_type": cert_type,
                "participant_name": clean_name,
                "school_name": clean_school,
                "email": resolved["clean_email"] or doc.get("email", ""),
                "lookup_by": "name",
                "competition": comp_key,
                "competition_label": comp_label,
                "display_name": display_name,
                "normalized_name": _normalize_key(display_name),
                "normalized_school": _normalize_key(clean_school),
                "open_mode": open_mode,
                "certificate_generated": False,
                "failed": False,
                "failure_reason": None,
                "edit_count": 1,
                "max_edits": 1,
                "status": "revised",
                "edited_at": now,
                "updated_at": now,
            }
        },
    )
    if update_result.matched_count == 0:
        raise HTTPException(
            status_code=400,
            detail="Certificate cannot be edited (already edited or generated).",
        )

    return {
        "id": record_id,
        "certificate_id": doc.get("certificate_id", f"OLL-TF-{record_id[:8].upper()}"),
        "certificate_type": cert_type,
        "participant_name": clean_name,
        "school_name": clean_school,
        "competition": comp_key,
        "competition_label": comp_label,
        "display_name": display_name,
        "filename": _safe_filename(display_name, cert_type, comp_key),
        "edit_count": 1,
        "max_edits": 1,
        "certificate_generated": False,
    }


async def _generate_cert_pdf_response(record_id: str, *, open_mode: bool) -> Response:
    doc = await db[COLLECTION_NAME].find_one({"id": record_id}, {"_id": 0})
    if not doc or bool(doc.get("open_mode")) != open_mode:
        raise HTTPException(status_code=404, detail="Certification request record not found.")

    if doc.get("certificate_generated") or doc.get("downloaded"):
        raise HTTPException(
            status_code=400,
            detail="Certificate has already been generated and cannot be generated or edited again.",
        )

    edit_count = int(doc.get("edit_count") or 0)
    preview_count = int(doc.get("preview_count") or 0)
    if edit_count == 0 and preview_count >= 1:
        raise HTTPException(
            status_code=400,
            detail="Certificate preview has already been generated. Download your PDF or use your 1 allowed edit.",
        )

    cert_type = doc.get("certificate_type") or "student"
    participant_name = doc.get("participant_name") or ""
    school_name = doc.get("school_name") or ""
    competition_key = doc.get("competition") or ""
    display_name = doc.get("display_name") or school_name or participant_name

    # Skip MongoDB Techfest_participants check in open_mode or after a 1-time edit
    if not open_mode and edit_count == 0:
        settings = await _get_cert_settings()
        if settings["enforce_roster"]:
            if doc.get("lookup_by") == "email" and doc.get("email"):
                matched = await _check_roster_by_email(cert_type, doc["email"], competition_key, school_name=school_name)
            else:
                matched = await _check_roster_entry(cert_type, participant_name, school_name, competition_key)
            if not matched:
                reason = _roster_mismatch_reason(cert_type)
                await db[COLLECTION_NAME].update_one(
                    {"id": record_id},
                    {
                        "$set": {
                            "certificate_generated": False,
                            "failed": True,
                            "status": "failed",
                            "failure_reason": reason,
                            "updated_at": _now_iso(),
                        }
                    },
                )
                raise HTTPException(status_code=403, detail=reason)

    try:
        pdf_bytes, template_key = await asyncio.to_thread(
            render_certificate_pdf_bytes,
            cert_type,
            participant_name,
            school_name,
            competition_key,
        )
    except Exception as exc:
        logger.exception("Techfest certificate generation failed for %s", record_id)
        await db[COLLECTION_NAME].update_one(
            {"id": record_id},
            {
                "$set": {
                    "certificate_generated": False,
                    "failed": True,
                    "status": "failed",
                    "failure_reason": f"PDF generation error: {str(exc)[:300]}",
                    "updated_at": _now_iso(),
                }
            },
        )
        raise HTTPException(status_code=500, detail="Could not generate certificate PDF.") from exc

    now = _now_iso()
    finalized = open_mode or (edit_count >= 1)
    await db[COLLECTION_NAME].update_one(
        {"id": record_id},
        {
            "$set": {
                "certificate_generated": finalized,
                "preview_generated": True,
                "preview_count": preview_count + 1,
                "failed": False,
                "status": "generated" if finalized else "preview",
                "template_mode": template_key,
                "pdf_size_bytes": len(pdf_bytes),
                "generated_at": now,
                "updated_at": now,
            }
        },
    )

    filename = _safe_filename(display_name, cert_type, competition_key)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "X-Certificate-Id": doc.get("certificate_id", ""),
        },
    )


@router.post("/techfest/certifications/initiate")
async def initiate_participant_certification(payload: CertInitiateIn, request: Request):
    return await _initiate_cert_record(payload, request, open_mode=False)


@router.post("/techfest/certifications/{record_id}/revise")
async def revise_participant_certification(record_id: str, payload: CertInitiateIn, request: Request):
    return await _revise_cert_record(record_id, payload, request, open_mode=False)


@router.post("/techfest/certifications/{record_id}/generate")
async def generate_participant_certification(record_id: str):
    return await _generate_cert_pdf_response(record_id, open_mode=False)


@router.post("/techfest/open-certifications/initiate")
async def initiate_open_certification(payload: CertInitiateIn, request: Request):
    return await _initiate_cert_record(payload, request, open_mode=True)


@router.post("/techfest/open-certifications/{record_id}/revise")
async def revise_open_certification(record_id: str, payload: CertInitiateIn, request: Request):
    return await _revise_cert_record(record_id, payload, request, open_mode=True)


@router.post("/techfest/open-certifications/{record_id}/generate")
async def generate_open_certification(record_id: str):
    return await _generate_cert_pdf_response(record_id, open_mode=True)


@router.post("/techfest/certifications/{record_id}/status")
async def update_participant_certification_status(record_id: str, payload: CertStatusIn):
    doc = await db[COLLECTION_NAME].find_one({"id": record_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Certification request record not found.")

    now = _now_iso()
    status_val = (payload.status or "").strip().lower()
    if status_val not in ("downloaded", "failed"):
        raise HTTPException(status_code=400, detail="status must be 'downloaded' or 'failed'")

    updates: dict[str, Any] = {"status": status_val, "updated_at": now}
    if status_val == "downloaded":
        updates["certificate_generated"] = True
        updates["downloaded"] = True
        updates["failed"] = False
        updates["downloaded_at"] = now
    else:
        updates["certificate_generated"] = bool(doc.get("certificate_generated", False))
        updates["failed"] = True
        updates["failure_reason"] = (payload.failure_reason or "Download failed in browser").strip()[:500]

    await db[COLLECTION_NAME].update_one({"id": record_id}, {"$set": updates})
    return {"ok": True, "id": record_id, "status": status_val}


@router.post("/techfest/certifications/log-failure")
async def log_certification_failure(payload: CertLogFailureIn, request: Request):
    cert_type = _normalize_key(payload.certificate_type)
    if cert_type not in ("student", "mentor", "school"):
        cert_type = "student"

    record_id = await _insert_failure_record(
        certificate_type=cert_type,
        participant_name=_clean_text(payload.participant_name),
        school_name=_clean_text(payload.school_name),
        email=_clean_text(payload.email).lower(),
        competition_key=_normalize_competition(payload.competition),
        failure_reason=(payload.failure_reason or "Unknown generation failure").strip()[:500],
        ip_address=_client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:300],
        existing_record_id=payload.record_id,
    )
    return {"ok": True, "id": record_id}


@router.get("/admin/techfest/certifications")
async def list_participant_certifications(
    limit: int = 200,
    certificate_type: Optional[str] = None,
    status: Optional[str] = None,
    user: dict = Depends(require_admin_user),
):
    safe_limit = min(max(limit, 1), 1000)
    query: dict[str, Any] = {}
    if certificate_type and certificate_type in ("student", "mentor", "school"):
        query["certificate_type"] = certificate_type
    if status:
        query["status"] = status

    items, total, generated_count, failed_count, settings, roster_total = await asyncio.gather(
        db[COLLECTION_NAME].find(query, {"_id": 0}).sort("created_at", -1).limit(safe_limit).to_list(safe_limit),
        db[COLLECTION_NAME].count_documents({}),
        db[COLLECTION_NAME].count_documents({"certificate_generated": True}),
        db[COLLECTION_NAME].count_documents({"failed": True}),
        _get_cert_settings(),
        db[ROSTER_COLLECTION].count_documents({}),
    )
    return {
        "items": items,
        "total": total,
        "generated_count": generated_count,
        "failed_count": failed_count,
        "enforce_roster": settings["enforce_roster"],
        "roster_total": roster_total,
    }


@router.patch("/admin/techfest/certifications/settings")
async def update_certification_settings(
    payload: CertSettingsUpdateIn,
    user: dict = Depends(require_admin_user),
):
    now = _now_iso()
    await db[SETTINGS_COLLECTION].update_one(
        {"id": SETTINGS_DOC_ID},
        {
            "$set": {
                "id": SETTINGS_DOC_ID,
                "enforce_roster": bool(payload.enforce_roster),
                "updated_by": user.get("email") or user.get("id") or "admin",
                "updated_at": now,
            }
        },
        upsert=True,
    )
    return {"ok": True, "enforce_roster": bool(payload.enforce_roster)}


@router.get("/admin/techfest/certifications/roster")
async def list_certification_roster(
    certificate_type: Optional[str] = None,
    competition: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 500,
    user: dict = Depends(require_admin_user),
):
    safe_limit = min(max(limit, 1), 2000)
    query: dict[str, Any] = {}
    if certificate_type in ("student", "mentor", "school"):
        query["certificate_type"] = certificate_type
    if competition:
        comp_key = _normalize_competition(competition)
        if comp_key:
            query["competition"] = comp_key
    if search and search.strip():
        escaped = re.escape(search.strip())
        query["$or"] = [
            {"participant_name": {"$regex": escaped, "$options": "i"}},
            {"school_name": {"$regex": escaped, "$options": "i"}},
        ]

    items, total = await asyncio.gather(
        db[ROSTER_COLLECTION].find(query, {"_id": 0}).sort("created_at", -1).limit(safe_limit).to_list(safe_limit),
        db[ROSTER_COLLECTION].count_documents(query),
    )
    return {"items": items, "total": total}


async def _upsert_roster_entries(entries: list[dict], actor: str) -> dict:
    now = _now_iso()
    inserted = 0
    updated = 0
    for entry in entries:
        cert_type = entry["certificate_type"]
        if cert_type == "student":
            filter_q = {
                "certificate_type": "student",
                "competition": entry["competition"],
                "normalized_name": entry["normalized_name"],
            }
        elif cert_type == "mentor":
            filter_q = {
                "certificate_type": "mentor",
                "normalized_name": entry["normalized_name"],
            }
        else:
            filter_q = {
                "certificate_type": "school",
                "normalized_school": entry["normalized_school"],
            }

        existing = await db[ROSTER_COLLECTION].find_one(filter_q, {"_id": 0, "id": 1})
        if existing:
            await db[ROSTER_COLLECTION].update_one(
                {"id": existing["id"]},
                {
                    "$set": {
                        **entry,
                        "updated_by": actor,
                        "updated_at": now,
                    }
                },
            )
            updated += 1
        else:
            await db[ROSTER_COLLECTION].insert_one(
                {
                    "id": str(uuid.uuid4()),
                    **entry,
                    "created_by": actor,
                    "created_at": now,
                    "updated_at": now,
                }
            )
            inserted += 1
    return {"inserted": inserted, "updated": updated, "processed": len(entries)}


@router.post("/admin/techfest/certifications/roster/import")
async def import_certification_roster_file(
    file: UploadFile = File(...),
    default_certificate_type: CertificateType = Form("student"),
    default_competition: str = Form(""),
    replace_scope: bool = Form(False),
    user: dict = Depends(require_admin_user),
):
    raw_bytes = await file.read()
    norm_default_comp = _normalize_competition(default_competition)
    try:
        entries = await asyncio.to_thread(
            _parse_roster_rows,
            file.filename or "",
            raw_bytes,
            default_certificate_type,
            norm_default_comp,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err

    if not entries:
        raise HTTPException(status_code=400, detail="No valid participant/mentor/school rows found in uploaded sheet.")

    if replace_scope:
        del_query: dict[str, Any] = {"certificate_type": default_certificate_type}
        if default_certificate_type == "student" and norm_default_comp:
            del_query["competition"] = norm_default_comp
        await db[ROSTER_COLLECTION].delete_many(del_query)

    actor = user.get("email") or user.get("id") or "admin"
    stats = await _upsert_roster_entries(entries, actor)
    return {"ok": True, **stats}


@router.post("/admin/techfest/certifications/roster/bulk")
async def bulk_upsert_certification_roster(
    payload: RosterBulkImportIn,
    user: dict = Depends(require_admin_user),
):
    entries: list[dict] = []
    for item in payload.items:
        comp_key = _normalize_competition(item.competition) if item.certificate_type == "student" else ""
        name = _clean_text(item.participant_name)
        school = _clean_text(item.school_name)
        if item.certificate_type == "student" and (not name or not comp_key):
            continue
        if item.certificate_type == "mentor" and not name:
            continue
        if item.certificate_type == "school" and not school:
            continue
        entries.append(
            {
                "certificate_type": item.certificate_type,
                "participant_name": "" if item.certificate_type == "school" else name,
                "school_name": "" if item.certificate_type == "mentor" else school,
                "competition": comp_key,
                "competition_label": COMPETITIONS.get(comp_key, {}).get("label", ""),
                "normalized_name": _normalize_key("" if item.certificate_type == "school" else name),
                "alnum_name": _normalize_alnum_key("" if item.certificate_type == "school" else name),
                "normalized_school": _normalize_key("" if item.certificate_type == "mentor" else school),
                "alnum_school": _normalize_alnum_key("" if item.certificate_type == "mentor" else school),
            }
        )

    if not entries:
        raise HTTPException(status_code=400, detail="No valid roster items provided.")

    if payload.replace_existing:
        await db[ROSTER_COLLECTION].delete_many({})

    actor = user.get("email") or user.get("id") or "admin"
    stats = await _upsert_roster_entries(entries, actor)
    return {"ok": True, **stats}


@router.delete("/admin/techfest/certifications/roster")
async def clear_certification_roster(
    certificate_type: Optional[str] = None,
    competition: Optional[str] = None,
    user: dict = Depends(require_admin_user),
):
    query: dict[str, Any] = {}
    if certificate_type in ("student", "mentor", "school"):
        query["certificate_type"] = certificate_type
    if competition:
        comp_key = _normalize_competition(competition)
        if comp_key:
            query["competition"] = comp_key

    res = await db[ROSTER_COLLECTION].delete_many(query)
    return {"ok": True, "deleted": res.deleted_count}
