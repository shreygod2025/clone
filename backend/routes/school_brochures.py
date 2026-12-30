"""
School CRM Offering Brochures — In-Place Personalization & Email Delivery
- Stores offering brochure templates in backend/uploads/school_brochures/
- Supports both canonical slug filenames and raw Desktop upload filenames (AWS Lightsail)
- Dynamically replaces the school name & date directly inside the existing brochure PDF pages
  (auto-stripping any old sample school/date placeholders in raw Canva PDFs before stamping)
- Provides live inline PDF preview (GET & POST) and Resend email delivery with either
  direct PDF attachments (<= 22 MB) or signed AWS-hosted download links (> 22 MB)
"""
import asyncio
import base64
from collections import OrderedDict
import hashlib
import hmac
import io
import logging
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import resend
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DecodedStreamObject, NameObject
from reportlab.lib.colors import HexColor
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

from config import SENDER_EMAIL
from database import db
from routes.admin_keys import get_current_user, get_resend_api_key
from routes.shared import can_access_school, get_school_assignee_reply_to, has_school_permission


async def _get_authorized_school_for_brochure(school_id: str, user: dict) -> dict:
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    if not await can_access_school(user, school):
        raise HTTPException(status_code=403, detail="Access denied.")
    return school

logger = logging.getLogger(__name__)
router = APIRouter()

BROCHURES_DIR = Path(__file__).resolve().parent.parent / "uploads" / "school_brochures"
GENERATED_PROPOSALS_DIR = Path(__file__).resolve().parent.parent / "uploads" / "generated_proposals"
DEFAULT_REPLY_TO = "info@oll.co"
# Keep total raw PDF attachments safely under Gmail (25 MB) and Resend (40 MB JSON/base64) limits
MAX_TOTAL_ATTACHMENT_BYTES = 22 * 1024 * 1024
LINK_TTL_SECONDS = 30 * 24 * 60 * 60  # 30 days for emailed proposal links

PROPOSAL_LINK_SECRET = (
    os.environ.get("PROPOSAL_LINK_SECRET")
    or os.environ.get("JWT_SECRET")
    or "oll-proposal-share-secret-change-me"
)


def _ordinal_date(dt: Optional[datetime] = None) -> str:
    """Format date like '5th December 2026' matching the brochure templates."""
    now = dt or datetime.now(timezone.utc)
    day = now.day
    if 11 <= day % 100 <= 13:
        suffix = "th"
    else:
        suffix = {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
    return f"{day}{suffix} {now.strftime('%B %Y')}"


# ── Brochure Registry & Stamp Coordinates (top-down PDF points, 595.5 x 842.2) ──
_INDIVIDUAL_KIT_STAMPS = [
    {
        "page": 1,
        "kind": "school_name",
        "x": 28.9,
        "y_top": 158.0,
        "y_bottom": 191.0,
        "max_width": 232.0,
        "font": "Helvetica-BoldOblique",
        "size": 22.0,
        "min_size": 12.0,
        "color": "#131746",
        "uppercase": True,
        "max_lines": 2,
    },
    {
        "page": 1,
        "kind": "date",
        "x": 59.7,
        "y_top": 114.0,
        "y_bottom": 125.5,
        "max_width": 118.0,
        "font": "Helvetica-Bold",
        "size": 10.5,
        "min_size": 8.5,
        "color": "#1a1e66",
        "uppercase": False,
        "max_lines": 1,
    },
]

_ROBO_LAB_LEGACY_STAMPS = [
    {
        "page": 0,
        "kind": "template",
        "template": "for {school_name}, empowering students",
        "x": 38.2,
        "y_top": 468.3,
        "y_bottom": 483.1,
        "max_width": 285.0,
        "font": "Helvetica",
        "size": 13.5,
        "min_size": 9.0,
        "color": "#e2e8f0",
        "uppercase": False,
        "max_lines": 1,
    },
    {
        "page": 0,
        "kind": "school_name",
        "x": 127.6,
        "y_top": 709.0,
        "y_bottom": 733.3,
        "max_width": 146.0,
        "font": "Helvetica-BoldOblique",
        "size": 17.5,
        "min_size": 9.5,
        "color": "#e6e8eb",
        "uppercase": True,
        "max_lines": 2,
    },
    {
        "page": 0,
        "kind": "date",
        "x": 368.9,
        "y_top": 781.8,
        "y_bottom": 798.8,
        "max_width": 155.0,
        "font": "Helvetica-BoldOblique",
        "size": 13.0,
        "min_size": 9.5,
        "color": "#ffffff",
        "uppercase": True,
        "max_lines": 1,
    },
    {
        "page": 17,
        "kind": "template",
        "template": "We look forward to working with {school_name}",
        "x": 348.3,
        "y_top": 582.5,
        "y_bottom": 592.0,
        "max_width": 215.0,
        "font": "Helvetica",
        "size": 8.8,
        "min_size": 6.5,
        "color": "#a5b8d4",
        "uppercase": False,
        "max_lines": 1,
    },
]

_BEGINNER_LEGACY_STAMPS = [
    {
        "page": 0,
        "kind": "school_name",
        "x": 127.6,
        "y_top": 709.0,
        "y_bottom": 733.3,
        "max_width": 146.0,
        "font": "Helvetica-BoldOblique",
        "size": 17.5,
        "min_size": 9.5,
        "color": "#e6e8eb",
        "uppercase": True,
        "max_lines": 2,
    },
    {
        "page": 0,
        "kind": "date",
        "x": 368.9,
        "y_top": 781.8,
        "y_bottom": 798.8,
        "max_width": 155.0,
        "font": "Helvetica-BoldOblique",
        "size": 13.0,
        "min_size": 9.5,
        "color": "#ffffff",
        "uppercase": True,
        "max_lines": 1,
    },
]

BROCHURE_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "robotics_individual_kit",
        "label": "Robotics & AI Foundation — Individual Kit + Book",
        "filename": "robotics_individual_kit.pdf",
        "alt_filenames": [
            "OLL - Robotics And AI Foundation - Individual Kit + book Proposal .pdf",
            "robotics_individual_kit.pdf",
        ],
        "download_prefix": "OLL_Robotics_AI_Individual_Kit_Proposal",
        "offerings": [
            "Robotics Foundations - Individual Kit+Book",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
    },
    {
        "id": "robotics_individual_kit_teacher",
        "label": "Robotics & AI Foundation — Individual Kit + Book + Teacher",
        "filename": "robotics_individual_kit_teacher.pdf",
        "alt_filenames": [
            "Copy of OLL - Robotics And AI Foundation - Individual Kit + book + Teacher Proposal .pdf",
            "robotics_individual_kit_teacher.pdf",
            "robotics_individual_kit.pdf",
        ],
        "download_prefix": "OLL_Robotics_AI_Individual_Kit_Teacher_Proposal",
        "offerings": [
            "Robotics Foundations - Individual Kit with Teacher",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
    },
    {
        "id": "robotics_lab_book_teacher",
        "label": "Robotics & AI Foundation — Lab + Book with Teacher",
        "filename": "robotics_lab_book_teacher.pdf",
        "alt_filenames": [
            "OLL - Robotics And AI Foundation - lab Kit + Teacher + BOOK Proposal .pdf",
            "robotics_lab_book_teacher.pdf",
        ],
        "download_prefix": "OLL_Robotics_AI_Lab_Book_Teacher_Proposal",
        "offerings": [
            "Robotics Foundations - Lab + Book with Teacher",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
        "legacy_filename_stamps": {
            "robotics_lab_book_teacher.pdf": _ROBO_LAB_LEGACY_STAMPS,
        },
    },
    {
        "id": "robotics_only_lab",
        "label": "Robotics & AI Foundation — Only Lab Kit",
        "filename": "robotics_only_lab.pdf",
        "alt_filenames": [
            "OLL - Robotics And AI Foundation - Lab Kit Proposal .pdf",
            "robotics_only_lab.pdf",
        ],
        "download_prefix": "OLL_Robotics_AI_Only_Lab_Proposal",
        "offerings": [
            "Robotics Foundations - Only Lab Kit",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
        "legacy_filename_stamps": {
            "robotics_only_lab.pdf": _ROBO_LAB_LEGACY_STAMPS,
        },
    },
    {
        "id": "beginner_package",
        "label": "Robotics Foundations — Package (Lab + Book)",
        "filename": "beginner_package.pdf",
        "alt_filenames": [
            "OLL Robotics And AI Foundation - Package Lab + Book Proposal .pdf",
            "beginner_package.pdf",
        ],
        "download_prefix": "OLL_Robotics_Beginner_Package_Proposal",
        "offerings": [
            "Robotics Foundations - Package Lab + Book",
            "Robotics Foundations",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
        "legacy_filename_stamps": {
            "beginner_package.pdf": _BEGINNER_LEGACY_STAMPS,
        },
    },
    {
        "id": "future_skills_ict",
        "label": "Future Skills — ICT, Coding, AI & Robotics (Grades 1–8)",
        "filename": "future_skills_ict.pdf",
        "alt_filenames": [
            "OLL - ICT proposal.pdf",
            "future_skills_ict.pdf",
        ],
        "download_prefix": "OLL_Future_Skills_ICT_Proposal",
        "offerings": [
            "Future Skills - ICT Books",
        ],
        "stamps": [
            {
                "page": 1,
                "kind": "school_name",
                "x": 28.0,
                "y_top": 160.6,
                "y_bottom": 193.6,
                "max_width": 232.0,
                "font": "Helvetica-BoldOblique",
                "size": 17.5,
                "min_size": 11.0,
                "color": "#131746",
                "uppercase": True,
                "max_lines": 2,
            },
            {
                "page": 1,
                "kind": "date",
                "x": 59.7,
                "y_top": 111.1,
                "y_bottom": 122.6,
                "max_width": 118.0,
                "font": "Helvetica-Bold",
                "size": 10.5,
                "min_size": 8.5,
                "color": "#1a1e66",
                "uppercase": False,
                "max_lines": 1,
            },
        ],
        "legacy_filename_stamps": {
            "future_skills_ict.pdf": [
                {
                    "page": 1,
                    "kind": "school_name",
                    "x": 28.0,
                    "y_top": 184.0,
                    "y_bottom": 210.0,
                    "max_width": 232.0,
                    "font": "Helvetica-BoldOblique",
                    "size": 17.5,
                    "min_size": 11.0,
                    "color": "#131746",
                    "uppercase": True,
                    "max_lines": 2,
                },
                {
                    "page": 1,
                    "kind": "date",
                    "x": 59.7,
                    "y_top": 114.0,
                    "y_bottom": 125.5,
                    "max_width": 118.0,
                    "font": "Helvetica-Bold",
                    "size": 10.5,
                    "min_size": 8.5,
                    "color": "#1a1e66",
                    "uppercase": False,
                    "max_lines": 1,
                },
            ],
        },
    },
    {
        "id": "financial_literacy_entrepreneurship",
        "label": "Financial Literacy & Entrepreneurship Bootcamp",
        "filename": "financial_literacy_entrepreneurship.pdf",
        "alt_filenames": [
            "Financial Literacy and Entrepreneurship Proposal .pdf",
            "financial_literacy_entrepreneurship.pdf",
        ],
        "download_prefix": "OLL_Financial_Literacy_Entrepreneurship_Proposal",
        "offerings": [
            "Entrepreneurship & Financial Literacy Bootcamp",
        ],
        "stamps": [
            {
                "page": 1,
                "kind": "school_name",
                "x": 36.7,
                "y_top": 196.5,
                "y_bottom": 220.8,
                "max_width": 225.0,
                "font": "Helvetica-BoldOblique",
                "size": 18.5,
                "min_size": 11.0,
                "color": "#012c58",
                "uppercase": True,
                "max_lines": 2,
            },
            {
                "page": 1,
                "kind": "date",
                "x": 80.0,
                "y_top": 141.7,
                "y_bottom": 154.3,
                "max_width": 130.0,
                "font": "Helvetica-Bold",
                "size": 11.0,
                "min_size": 8.5,
                "color": "#111644",
                "uppercase": False,
                "max_lines": 1,
            },
        ],
    },
    {
        "id": "atal_tinkering_lab",
        "label": "Atal Tinkering Lab (ATL)",
        "filename": "atal_tinkering_lab.pdf",
        "alt_filenames": [
            "_OLL - ATAL  proposal.pdf",
            "atal_tinkering_lab.pdf",
        ],
        "download_prefix": "OLL_Atal_Tinkering_Lab_Proposal",
        "offerings": [
            "Atal",
        ],
        "stamps": [
            {
                "page": 1,
                "kind": "school_name",
                "x": 22.7,
                "y_top": 144.1,
                "y_bottom": 177.0,
                "max_width": 232.0,
                "font": "Helvetica-BoldOblique",
                "size": 22.0,
                "min_size": 12.0,
                "color": "#131746",
                "uppercase": True,
                "max_lines": 2,
            },
            {
                "page": 1,
                "kind": "date",
                "x": 53.5,
                "y_top": 100.1,
                "y_bottom": 111.6,
                "max_width": 118.0,
                "font": "Helvetica-Bold",
                "size": 10.5,
                "min_size": 8.5,
                "color": "#1a1e66",
                "uppercase": False,
                "max_lines": 1,
            },
        ],
    },
    {
        "id": "grade_9_10_icse",
        "label": "Robotics & AI — Grade 9 & 10 ICSE",
        "filename": "grade_9_10_icse.pdf",
        "alt_filenames": [
            "OLL - 9th & 10th ICSE proposal.pdf",
            "grade_9_10_icse.pdf",
        ],
        "download_prefix": "OLL_Grade_9_10_ICSE_Proposal",
        "offerings": [
            "Grade 9&10 ICSE",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
    },
    {
        "id": "computational_thinking_ai",
        "label": "Computational Thinking & AI (CBSE Grades 3–8)",
        "filename": "computational_thinking_ai.pdf",
        "alt_filenames": [
            "OLL - CT & AI proposal.pdf",
            "computational_thinking_ai.pdf",
        ],
        "download_prefix": "OLL_Computational_Thinking_AI_Proposal",
        "offerings": [
            "Computational Thinking & AI",
        ],
        "stamps": [
            {
                "page": 1,
                "kind": "school_name",
                "x": 22.1,
                "y_top": 151.7,
                "y_bottom": 182.0,
                "max_width": 238.0,
                "font": "Helvetica-BoldOblique",
                "size": 14.5,
                "min_size": 10.0,
                "color": "#131746",
                "uppercase": True,
                "max_lines": 2,
            },
            {
                "page": 1,
                "kind": "date",
                "x": 59.7,
                "y_top": 114.0,
                "y_bottom": 125.5,
                "max_width": 118.0,
                "font": "Helvetica-Bold",
                "size": 10.5,
                "min_size": 8.5,
                "color": "#1a1e66",
                "uppercase": False,
                "max_lines": 1,
            },
        ],
        "legacy_filename_stamps": {
            "computational_thinking_ai.pdf": [
                {
                    "page": 1,
                    "kind": "school_name",
                    "x": 22.1,
                    "y_top": 168.0,
                    "y_bottom": 186.0,
                    "max_width": 238.0,
                    "font": "Helvetica-BoldOblique",
                    "size": 14.5,
                    "min_size": 10.0,
                    "color": "#131746",
                    "uppercase": True,
                    "max_lines": 2,
                },
                {
                    "page": 1,
                    "kind": "date",
                    "x": 59.7,
                    "y_top": 114.0,
                    "y_bottom": 125.5,
                    "max_width": 118.0,
                    "font": "Helvetica-Bold",
                    "size": 10.5,
                    "min_size": 8.5,
                    "color": "#1a1e66",
                    "uppercase": False,
                    "max_lines": 1,
                },
            ],
        },
    },
    {
        "id": "composite_lab",
        "label": "Composite Skill Lab (Grades 6–10)",
        "filename": "composite_lab.pdf",
        "alt_filenames": [
            "OLL - Composite Lab   proposal.pdf",
            "composite_lab.pdf",
        ],
        "download_prefix": "OLL_Composite_Skill_Lab_Proposal",
        "offerings": [
            "Composite",
        ],
        "stamps": [
            {
                "page": 1,
                "kind": "school_name",
                "x": 22.7,
                "y_top": 144.1,
                "y_bottom": 177.0,
                "max_width": 232.0,
                "font": "Helvetica-BoldOblique",
                "size": 22.0,
                "min_size": 12.0,
                "color": "#131746",
                "uppercase": True,
                "max_lines": 2,
            },
            {
                "page": 1,
                "kind": "date",
                "x": 53.5,
                "y_top": 100.1,
                "y_bottom": 111.6,
                "max_width": 118.0,
                "font": "Helvetica-Bold",
                "size": 10.5,
                "min_size": 8.5,
                "color": "#1a1e66",
                "uppercase": False,
                "max_lines": 1,
            },
        ],
    },
    {
        "id": "robotics_lab_design",
        "label": "Advance Robotics & AI Proposal",
        "filename": "robotics_lab_design.pdf",
        "alt_filenames": [
            "OLL - Advance Robotics And AI .pdf",
            "advance_robotics.pdf",
            "robotics_lab_design.pdf",
        ],
        "download_prefix": "OLL_Advance_Robotics_AI_Proposal",
        "offerings": [
            "Advance Robotics",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
        "legacy_filename_stamps": {
            "robotics_lab_design.pdf": [],
        },
    },
    {
        "id": "school_managed_robo_club",
        "label": "School Managed — Robo Club Proposal",
        "filename": "school_managed_robo_club.pdf",
        "alt_filenames": [
            "OLL   School Managed- Robo club proposal.pdf",
            "school_managed_robo_club.pdf",
        ],
        "download_prefix": "OLL_School_Managed_Robo_Club_Proposal",
        "offerings": [
            "After school - School Managed Robo Club",
            "School Managed Robo Club",
            "After school",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
    },
    {
        "id": "oll_managed_robo_club",
        "label": "OLL Managed — Robo Club Proposal",
        "filename": "oll_managed_robo_club.pdf",
        "alt_filenames": [
            "OLL  Managed- Robo club proposal.pdf",
            "oll_managed_robo_club.pdf",
        ],
        "download_prefix": "OLL_Managed_Robo_Club_Proposal",
        "offerings": [
            "After school - OLL Managed Robo Club",
            "OLL Managed Robo Club",
            "After school",
        ],
        "stamps": _INDIVIDUAL_KIT_STAMPS,
    },
]

BROCHURE_BY_ID: Dict[str, Dict[str, Any]] = {b["id"]: b for b in BROCHURE_CATALOG}


def _resolve_brochure_path(spec: Dict[str, Any]) -> Optional[Path]:
    """Return the first existing template file path for `spec`, preferring AWS/Desktop uploads."""
    candidates = list(spec.get("alt_filenames") or [])
    if spec.get("filename") and spec["filename"] not in candidates:
        candidates.append(spec["filename"])
    for fname in candidates:
        p = BROCHURES_DIR / fname
        if p.exists() and p.is_file():
            return p
    return None


def _stamps_for_file(spec: Dict[str, Any], template_path: Path) -> List[Dict[str, Any]]:
    legacy_map = spec.get("legacy_filename_stamps") or {}
    if template_path.name in legacy_map:
        return legacy_map[template_path.name]
    return spec.get("stamps") or []


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


_OFFERING_EXACT_MAP: Dict[str, List[str]] = {}
for _b in BROCHURE_CATALOG:
    for _off in _b["offerings"]:
        _OFFERING_EXACT_MAP.setdefault(_norm(_off), []).append(_b["id"])


def resolve_brochure_ids_for_offerings(raw_offerings: List[str]) -> List[str]:
    """Map a school's selected offering strings to deduplicated brochure IDs."""
    cleaned = [o.strip() for o in (raw_offerings or []) if isinstance(o, str) and o.strip()]
    if not cleaned:
        return []

    has_robotics_sub = any(
        _norm(o).startswith("robotics foundations ") and _norm(o) != "robotics foundations"
        for o in cleaned
    )
    has_afterschool_sub = any(
        _norm(o).startswith("after school ") and _norm(o) != "after school"
        for o in cleaned
    )

    matched: List[str] = []
    for raw in cleaned:
        n = _norm(raw)
        if n == "robotics foundations" and has_robotics_sub:
            continue
        if n == "after school" and has_afterschool_sub:
            continue

        bids = list(_OFFERING_EXACT_MAP.get(n) or [])
        if not bids:
            if "individual kit" in n and "teacher" in n:
                bids = ["robotics_individual_kit_teacher"]
            elif "individual kit" in n:
                bids = ["robotics_individual_kit"]
            elif "lab" in n and "teacher" in n:
                bids = ["robotics_lab_book_teacher"]
            elif "only lab" in n:
                bids = ["robotics_only_lab"]
            elif "package" in n and "lab" in n:
                bids = ["beginner_package"]
            elif "ict" in n or "future skills" in n:
                bids = ["future_skills_ict"]
            elif "financial" in n or "entrepreneurship" in n:
                bids = ["financial_literacy_entrepreneurship"]
            elif "atal" in n or "atl" in n:
                bids = ["atal_tinkering_lab"]
            elif "icse" in n or "9 10" in n or "9th" in n:
                bids = ["grade_9_10_icse"]
            elif "computational" in n or "ct ai" in n or "ct & ai" in raw.lower():
                bids = ["computational_thinking_ai"]
            elif "composite" in n:
                bids = ["composite_lab"]
            elif "advance robotics" in n or "lab design" in n:
                bids = ["robotics_lab_design"]
            elif "school managed" in n:
                bids = ["school_managed_robo_club"]
            elif "oll managed" in n or "robo club" in n:
                bids = ["oll_managed_robo_club"]
            elif "after school" in n:
                bids = ["school_managed_robo_club", "oll_managed_robo_club"]
            elif "robotics" in n:
                bids = ["beginner_package"]

        for bid in bids:
            if bid and bid not in matched:
                matched.append(bid)

    return matched


def extract_school_offerings(school: Dict[str, Any]) -> List[str]:
    """Collect offering strings from selected_offerings, programs_interested, proposal_data, and onboarding_data."""
    out: List[str] = []
    for field in ("selected_offerings", "programs_interested"):
        for val in (school.get(field) or []):
            if isinstance(val, str) and val.strip() and val.strip() not in out:
                out.append(val.strip())
    for nested_key in ("proposal_data", "onboarding_data"):
        nested = school.get(nested_key) or {}
        off = nested.get("offering")
        if isinstance(off, str) and off.strip() and off.strip() not in out:
            out.append(off.strip())
    return out


def _wrap_and_fit_text(
    text: str,
    font: str,
    max_size: float,
    min_size: float,
    max_width: float,
    max_lines: int = 2,
) -> tuple[List[str], float]:
    """Choose the largest font size in [min_size, max_size] so `text` fits in <= max_lines."""
    clean = " ".join((text or "").split())
    if not clean:
        return [""], max_size

    size = max_size
    while size >= min_size:
        if stringWidth(clean, font, size) <= max_width:
            return [clean], size
        size -= 0.5

    if max_lines <= 1:
        size = min_size
        while size >= 6.0 and stringWidth(clean, font, size) > max_width:
            size -= 0.4
        return [clean], max(size, 6.0)

    words = clean.split(" ")
    for candidate_size in [max_size - i * 0.5 for i in range(int((max_size - min_size) * 2) + 1)]:
        lines: List[str] = []
        current = ""
        fits = True
        for w in words:
            trial = f"{current} {w}".strip()
            if stringWidth(trial, font, candidate_size) <= max_width:
                current = trial
            else:
                if current:
                    lines.append(current)
                current = w
                if stringWidth(w, font, candidate_size) > max_width:
                    fits = False
                    break
        if current:
            lines.append(current)
        if fits and len(lines) <= max_lines:
            return lines, candidate_size

    lines = []
    current = ""
    for w in words:
        trial = f"{current} {w}".strip()
        if stringWidth(trial, font, min_size) <= max_width or not current:
            current = trial
        else:
            lines.append(current)
            current = w
    if current:
        lines.append(current)
    return lines[:max_lines], min_size


_CLEAN_TEMPLATE_CACHE: "OrderedDict[Tuple[str, str, int], Tuple[bytes, int]]" = OrderedDict()
_RESULT_PDF_CACHE: "OrderedDict[Tuple[str, int, str, str, str], Tuple[bytes, str, int]]" = OrderedDict()
_PDF_CACHE_LOCK = threading.Lock()
_CLEAN_CACHE_MAX_BYTES = 120 * 1024 * 1024
_RESULT_CACHE_MAX_BYTES = 120 * 1024 * 1024


def _lru_get(cache: OrderedDict, key):
    with _PDF_CACHE_LOCK:
        val = cache.get(key)
        if val is not None:
            cache.move_to_end(key)
        return val


def _lru_put(cache: OrderedDict, key, val, max_bytes: int, size_fn) -> None:
    with _PDF_CACHE_LOCK:
        cache[key] = val
        cache.move_to_end(key)
        total = sum(size_fn(v) for v in cache.values())
        while len(cache) > 1 and total > max_bytes:
            _, evicted = cache.popitem(last=False)
            total -= size_fn(evicted)


def _page_outer_scale(page) -> float:
    """Detect Canva's outer page scale (typically ~0.24 on 595.5pt pages)."""
    try:
        raw_contents = page.raw_get("/Contents")
        if raw_contents is None:
            return 1.0
        resolved = raw_contents.get_object()
        if isinstance(resolved, ArrayObject):
            raw = b"\n".join(item.get_object().get_data() for item in resolved)
        else:
            raw = resolved.get_data()
        txt = raw.decode("latin1", "ignore")
        m = re.search(r"([0-9.-]+)\s+0\s+0\s+([0-9.-]+)\s+[0-9.-]+\s+[0-9.-]+\s+cm", txt)
        if m:
            sx = abs(float(m.group(1)))
            if 0.05 < sx < 1.0:
                return sx
    except Exception:
        pass
    return 1.0


def _strip_placeholder_in_page_xobjects(
    writer: PdfWriter,
    page,
    page_stamps: List[Dict[str, Any]],
) -> None:
    """Remove existing school-name BT..ET or small date/name Form XObject invocations
    that sit at the exact stamp coordinates inside raw Canva PDFs, so the new name
    and date replace the old ones cleanly without overlapping.
    """
    if not page_stamps:
        return
    try:
        res = page.get("/Resources")
        if not res:
            return
        res_obj = res.get_object()
        xobj_dict = res_obj.get("/XObject")
        if not xobj_dict:
            return
        xobj_map = xobj_dict.get_object()
        scale = _page_outer_scale(page)

        # Identify which nested XObject names are Images vs Forms
        def _is_form_xobj(parent_xobj, name_str: str) -> bool:
            try:
                sub_res = parent_xobj.get("/Resources")
                if not sub_res:
                    return False
                sub_x = sub_res.get_object().get("/XObject")
                if not sub_x:
                    return False
                target = sub_x.get_object().get(NameObject("/" + name_str))
                if not target:
                    return False
                return target.get_object().get("/Subtype") == NameObject("/Form")
            except Exception:
                return False

        def _matches_stamp(px: float, py_top: float, is_bt: bool) -> bool:
            for st in page_stamps:
                if abs(px - float(st["x"])) <= 12.0 and abs(py_top - float(st["y_top"])) <= 14.0:
                    return True
            return False

        for xkey in list(xobj_map.keys()):
            xobj = xobj_map[xkey].get_object()
            if xobj.get("/Subtype") != NameObject("/Form"):
                continue
            try:
                stream_txt = xobj.get_data().decode("latin1", "ignore")
            except Exception:
                continue

            changed = False

            def _repl_cm_bt(m):
                nonlocal changed
                a, d, tx, ty = float(m.group(1)), float(m.group(4)), float(m.group(5)), float(m.group(6))
                if abs(a) > 500 or abs(d) > 500:
                    return m.group(0)
                if _matches_stamp(tx * scale, ty * scale, is_bt=True):
                    changed = True
                    # Preserve the cm + graphics state setup, strip only BT...ET
                    return m.group(0)[: m.start(8) - m.start(0)] + m.group(0)[m.end(8) - m.start(0) :]
                return m.group(0)

            new_txt = re.sub(
                r"([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+cm((?:(?!\s+cm\b).){0,350}?)(BT(?:(?!\bET\b).){0,2000}?ET)",
                _repl_cm_bt,
                stream_txt,
                flags=re.S,
            )

            def _repl_cm_do(m):
                nonlocal changed
                a, d, tx, ty = float(m.group(1)), float(m.group(4)), float(m.group(5)), float(m.group(6))
                xname = m.group(9)
                if abs(a) > 50 or abs(d) > 50:
                    return m.group(0)
                if _matches_stamp(tx * scale, ty * scale, is_bt=False) and _is_form_xobj(xobj, xname):
                    changed = True
                    return m.group(0)[: m.start(8) - m.start(0)] + m.group(0)[m.end(8) - m.start(0) :]
                return m.group(0)

            new_txt = re.sub(
                r"([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+cm((?:(?!\s+cm\b).){0,350}?)(/([A-Za-z0-9_.-]+)\s+Do)",
                _repl_cm_do,
                new_txt,
                flags=re.S,
            )

            if changed:
                xobj.set_data(new_txt.encode("latin1"))
    except Exception as exc:
        logger.debug("Placeholder strip skipped: %s", exc)


def _build_overlay_pdf(
    page_w: float,
    page_h: float,
    stamps: List[Dict[str, Any]],
    school_name: str,
    date_str: str,
) -> bytes:
    """Create a transparent single-page ReportLab PDF containing the dynamic text stamps."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(page_w, page_h))

    for st in stamps:
        kind = st.get("kind", "school_name")
        if kind == "school_name":
            raw_text = school_name
        elif kind == "date":
            raw_text = date_str
        elif kind == "template":
            raw_text = (
                st.get("template", "{school_name}")
                .replace("{school_name}", school_name)
                .replace("{date}", date_str)
            )
        else:
            raw_text = school_name

        if st.get("uppercase"):
            raw_text = raw_text.upper()

        font = st.get("font", "Helvetica-BoldOblique")
        max_size = float(st.get("size", 18.0))
        min_size = float(st.get("min_size", 10.0))
        max_width = float(st.get("max_width", 230.0))
        max_lines = int(st.get("max_lines", 2))

        lines, chosen_size = _wrap_and_fit_text(
            raw_text, font, max_size, min_size, max_width, max_lines=max_lines
        )

        x = float(st["x"])
        y_top = float(st["y_top"])
        y_bottom = float(st["y_bottom"])
        box_h = max(y_bottom - y_top, chosen_size)

        c.setFillColor(HexColor(st.get("color", "#131746")))
        c.setFont(font, chosen_size)

        if len(lines) == 1:
            mid_y_topdown = y_top + (box_h / 2.0)
            baseline_y = page_h - mid_y_topdown - (chosen_size * 0.32)
            c.drawString(x, baseline_y, lines[0])
        else:
            line_height = chosen_size * 1.15
            first_baseline = page_h - y_top - (chosen_size * 0.88)
            for idx, ln in enumerate(lines):
                c.drawString(x, first_baseline - idx * line_height, ln)

    c.save()
    return buf.getvalue()


def _get_clean_template_bytes(
    brochure_id: str,
    template_path: Path,
    stamps: List[Dict[str, Any]],
) -> Tuple[bytes, int]:
    """Return pre-stripped template bytes (old placeholders removed & stamped /Contents detached)
    and total page count, cached in RAM and on disk by template mtime so expensive regex/stream
    stripping runs at most ONCE per brochure file version.
    """
    mtime_ns = template_path.stat().st_mtime_ns
    cache_key = (brochure_id, template_path.name, mtime_ns)
    cached = _lru_get(_CLEAN_TEMPLATE_CACHE, cache_key)
    if cached is not None:
        return cached

    if not stamps:
        raw_bytes = template_path.read_bytes()
        try:
            total_pages = len(PdfReader(io.BytesIO(raw_bytes)).pages)
        except Exception:
            total_pages = 0
        val = (raw_bytes, total_pages)
        _lru_put(_CLEAN_TEMPLATE_CACHE, cache_key, val, _CLEAN_CACHE_MAX_BYTES, lambda v: len(v[0]))
        return val

    clean_cache_dir = GENERATED_PROPOSALS_DIR / ".clean_cache"
    clean_cache_file = clean_cache_dir / f"{brochure_id}_{mtime_ns}.pdf"
    if clean_cache_file.exists():
        try:
            clean_bytes = clean_cache_file.read_bytes()
            total_pages = len(PdfReader(io.BytesIO(clean_bytes)).pages)
            val = (clean_bytes, total_pages)
            _lru_put(_CLEAN_TEMPLATE_CACHE, cache_key, val, _CLEAN_CACHE_MAX_BYTES, lambda v: len(v[0]))
            return val
        except Exception:
            pass

    writer = PdfWriter(clone_from=str(template_path))
    total_pages = len(writer.pages)

    stamps_by_page: Dict[int, List[Dict[str, Any]]] = {}
    for st in stamps:
        stamps_by_page.setdefault(int(st["page"]), []).append(st)

    for page_idx, page_stamps in stamps_by_page.items():
        if page_idx >= total_pages:
            continue
        page = writer.pages[page_idx]
        raw_contents = page.raw_get("/Contents")
        if raw_contents is not None:
            resolved = raw_contents.get_object()
            if isinstance(resolved, ArrayObject):
                raw_bytes = b"\n".join(item.get_object().get_data() for item in resolved)
            else:
                raw_bytes = resolved.get_data()
            fresh_stream = DecodedStreamObject()
            fresh_stream.set_data(raw_bytes)
            page[NameObject("/Contents")] = writer._add_object(fresh_stream)
        _strip_placeholder_in_page_xobjects(writer, page, page_stamps)

    out_buf = io.BytesIO()
    writer.write(out_buf)
    clean_bytes = out_buf.getvalue()

    try:
        clean_cache_dir.mkdir(parents=True, exist_ok=True)
        tmp_path = clean_cache_file.with_suffix(".tmp")
        tmp_path.write_bytes(clean_bytes)
        tmp_path.replace(clean_cache_file)
    except Exception as exc:
        logger.debug("Clean cache disk write skipped: %s", exc)

    val = (clean_bytes, total_pages)
    _lru_put(_CLEAN_TEMPLATE_CACHE, cache_key, val, _CLEAN_CACHE_MAX_BYTES, lambda v: len(v[0]))
    return val


def generate_personalized_brochure_pdf(
    brochure_id: str,
    school_name: str,
    date_str: Optional[str] = None,
    preview_mode: str = "full",
) -> tuple[bytes, str]:
    """Replace the school name and date directly inside the requested brochure PDF.

    When ``preview_mode == "fast"``, returns only the cover & personalized pages for
    near-instant modal live preview; ``"full"`` returns all pages for email / full view.
    """
    pdf_bytes, out_filename, _ = generate_personalized_brochure_pdf_with_meta(
        brochure_id=brochure_id,
        school_name=school_name,
        date_str=date_str,
        preview_mode=preview_mode,
    )
    return pdf_bytes, out_filename


def generate_personalized_brochure_pdf_with_meta(
    brochure_id: str,
    school_name: str,
    date_str: Optional[str] = None,
    preview_mode: str = "full",
) -> Tuple[bytes, str, int]:
    """Cached personalized brochure PDF builder returning ``(pdf_bytes, filename, total_pages)``."""
    spec = BROCHURE_BY_ID.get(brochure_id)
    if not spec:
        raise ValueError(f"Unknown brochure_id: {brochure_id}")

    template_path = _resolve_brochure_path(spec)
    if not template_path:
        raise FileNotFoundError(f"Brochure file not found on server: {spec['filename']}")

    mtime_ns = template_path.stat().st_mtime_ns
    clean_school = (school_name or "Your School").strip()
    formatted_date = (date_str or "").strip() or _ordinal_date()
    mode_norm = "fast" if preview_mode == "fast" else "full"

    result_key = (brochure_id, mtime_ns, clean_school, formatted_date, mode_norm)
    cached_res = _lru_get(_RESULT_PDF_CACHE, result_key)
    if cached_res is not None:
        return cached_res

    stamps = _stamps_for_file(spec, template_path)
    safe_school_slug = re.sub(r"[^A-Za-z0-9]+", "_", clean_school).strip("_")[:40] or "School"
    out_filename = f"{spec['download_prefix']}_{safe_school_slug}.pdf"

    clean_bytes, total_pages = _get_clean_template_bytes(brochure_id, template_path, stamps)

    stamps_by_page: Dict[int, List[Dict[str, Any]]] = {}
    for st in stamps:
        stamps_by_page.setdefault(int(st["page"]), []).append(st)

    # Fast preview: include only cover + personalized pages so live preview loads in <1s
    selected_indices: Optional[List[int]] = None
    if mode_norm == "fast" and total_pages > 3:
        keep = {0, 1} | {idx for idx in stamps_by_page if 0 <= idx < total_pages}
        selected_indices = sorted(keep)

    if selected_indices is not None:
        clean_reader = PdfReader(io.BytesIO(clean_bytes))
        writer = PdfWriter()
        writer.append(clean_reader, pages=selected_indices)
        idx_map = {orig: pos for pos, orig in enumerate(selected_indices)}
        target_stamps = {idx_map[k]: v for k, v in stamps_by_page.items() if k in idx_map}
    else:
        if not stamps:
            res_val = (clean_bytes, out_filename, total_pages)
            _lru_put(_RESULT_PDF_CACHE, result_key, res_val, _RESULT_CACHE_MAX_BYTES, lambda v: len(v[0]))
            return res_val
        # Fast C-native stamping via PyMuPDF when installed; falls back cleanly to pypdf
        try:
            import pymupdf  # type: ignore
            doc = pymupdf.open(stream=clean_bytes, filetype="pdf")
            for page_idx, page_stamps in stamps_by_page.items():
                if page_idx >= len(doc):
                    continue
                mpage = doc[page_idx]
                overlay_bytes = _build_overlay_pdf(
                    float(mpage.rect.width), float(mpage.rect.height),
                    page_stamps, clean_school, formatted_date,
                )
                overlay_doc = pymupdf.open(stream=overlay_bytes, filetype="pdf")
                mpage.show_pdf_page(mpage.rect, overlay_doc, 0)
                overlay_doc.close()
            out_bytes = doc.tobytes(garbage=0, deflate=False)
            doc.close()
            res_val = (out_bytes, out_filename, total_pages)
            _lru_put(_RESULT_PDF_CACHE, result_key, res_val, _RESULT_CACHE_MAX_BYTES, lambda v: len(v[0]))
            return res_val
        except Exception:
            writer = PdfWriter(clone_from=io.BytesIO(clean_bytes))
            target_stamps = stamps_by_page

    # Stamp overlays using pypdf
    overlay_readers: List[PdfReader] = []
    for page_idx, page_stamps in target_stamps.items():
        if page_idx >= len(writer.pages):
            continue
        page = writer.pages[page_idx]
        page_w = float(page.mediabox.width)
        page_h = float(page.mediabox.height)
        overlay_bytes = _build_overlay_pdf(
            page_w, page_h, page_stamps, clean_school, formatted_date
        )
        overlay_reader = PdfReader(io.BytesIO(overlay_bytes))
        overlay_readers.append(overlay_reader)
        page.merge_page(overlay_reader.pages[0])

    out_buf = io.BytesIO()
    writer.write(out_buf)
    del overlay_readers
    out_bytes = out_buf.getvalue()

    res_val = (out_bytes, out_filename, total_pages)
    _lru_put(_RESULT_PDF_CACHE, result_key, res_val, _RESULT_CACHE_MAX_BYTES, lambda v: len(v[0]))
    return res_val


def _sign_proposal_file(file_id: str, exp: int) -> str:
    return hmac.new(
        PROPOSAL_LINK_SECRET.encode(),
        f"{file_id}|{exp}".encode(),
        hashlib.sha256,
    ).hexdigest()[:32]


def _verify_proposal_file_sig(file_id: str, exp: int, sig: str) -> bool:
    if exp < int(time.time()):
        return False
    expected = _sign_proposal_file(file_id, exp)
    return hmac.compare_digest(sig or "", expected)


def _resolve_public_api_origin(request: Request) -> str:
    env_url = (os.getenv("PUBLIC_BACKEND_URL") or os.getenv("BACKEND_PUBLIC_URL") or "").strip().rstrip("/")
    if env_url:
        return env_url
    fwd_host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip()
    fwd_proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "https").split(",")[0].strip()
    if fwd_host:
        return f"{fwd_proto}://{fwd_host}"
    return "https://api.oll.co"


def _build_download_links_html(download_links: List[Dict[str, Any]]) -> str:
    if not download_links:
        return ""
    rows_html = "".join(
        f"""
        <div style="display:flex;align-items:center;justify-content:space-between;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px;margin:8px 0;">
          <div style="margin-right:12px;">
            <div style="font-size:13px;font-weight:700;color:#0f172a;">{dl['label']}</div>
            <div style="font-size:11px;color:#64748b;">{dl['filename']} · {dl['size_mb']:.1f} MB PDF</div>
          </div>
          <a href="{dl['url']}" target="_blank" rel="noopener noreferrer"
             style="display:inline-block;background:#1E3A5F;color:#ffffff;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:12px;font-weight:700;white-space:nowrap;">
            Download Proposal PDF
          </a>
        </div>"""
        for dl in download_links
    )
    return (
        '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:14px 16px;margin:18px 0;">'
        '<p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#1e40af;">'
        'Download Your Customized Proposal PDF(s)</p>'
        f'{rows_html}'
        '<p style="margin:8px 0 0;font-size:11px;color:#64748b;">Hosted securely on OLL servers (links valid for 30 days).</p>'
        '</div>'
    )


def _build_brochure_email_html(
    contact_name: str,
    school_name: str,
    brochure_labels: List[str],
    sender_name: str,
    custom_message: str = "",
    download_links: Optional[List[Dict[str, Any]]] = None,
) -> str:
    items_html = "".join(
        f'<li style="margin:6px 0;color:#1e293b;font-size:14px;"><strong>{lbl}</strong></li>'
        for lbl in brochure_labels
    )
    custom_block = ""
    if custom_message and custom_message.strip():
        safe_msg = custom_message.strip().replace("\n", "<br>")
        custom_block = (
            '<div style="background:#f8fafc;border-left:4px solid #1E3A5F;padding:14px 16px;'
            f'border-radius:0 8px 8px 0;margin:18px 0;color:#334155;font-size:14px;line-height:1.6;">{safe_msg}</div>'
        )
    links_block = _build_download_links_html(download_links or [])

    plural = "proposals" if len(brochure_labels) > 1 else "proposal"
    intro_note = (
        f"Please use the secure download link(s) below to view your customized program {plural} prepared specifically for <strong>{school_name}</strong>:"
        if download_links
        else f"Please find attached the customized program {plural} prepared specifically for <strong>{school_name}</strong>:"
    )
    list_heading = (
        f"Included Program Proposal{('s' if len(brochure_labels) > 1 else '')}"
        if download_links
        else f"Attached Program Proposal{('s' if len(brochure_labels) > 1 else '')}"
    )

    return f"""<!DOCTYPE html>
<html>
<body style="font-family:'Segoe UI',Arial,sans-serif;background:#f4f6f9;margin:0;padding:0;">
  <div style="max-width:620px;margin:28px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 14px rgba(15,23,42,0.08);">
    <div style="background:linear-gradient(135deg,#0f2647,#1E3A5F);padding:26px 32px;color:#ffffff;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#93c5fd;font-weight:700;">OLL · Skill Education Partner</p>
      <h1 style="margin:0;font-size:21px;line-height:1.3;">Program Proposal for {school_name}</h1>
    </div>
    <div style="padding:28px 32px;">
      <p style="color:#1e293b;font-size:15px;margin:0 0 14px;">Dear {contact_name or 'Principal / School Leadership Team'},</p>
      <p style="color:#475569;font-size:14px;line-height:1.7;margin:0 0 14px;">
        Thank you for your interest in partnering with <strong>OLL (Skills For All)</strong>.
        {intro_note}
      </p>
      <div style="background:#f0f7ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px 20px;margin:16px 0;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#1e40af;">{list_heading}</p>
        <ul style="margin:0;padding-left:18px;">{items_html}</ul>
      </div>
      {links_block}
      {custom_block}
      <p style="color:#475569;font-size:14px;line-height:1.7;margin:16px 0 0;">
        Each proposal outlines the curriculum roadmap, hands-on kits, teacher enablement, and implementation support tailored to your students.
        We would be delighted to walk your team through the details and answer any questions.
      </p>
      <div style="margin-top:22px;padding:14px 16px;background:#f8fafc;border-radius:8px;border-left:4px solid #dc2626;">
        <p style="margin:0;color:#1e293b;font-size:13px;">
          Reply directly to this email or reach us at <strong>+91 98921 50714</strong> · <strong>info@oll.co</strong>
        </p>
      </div>
      <p style="color:#334155;font-size:14px;margin:24px 0 0;line-height:1.6;">
        Warm regards,<br>
        <strong>{sender_name}</strong><br>
        <span style="color:#64748b;font-size:13px;">OLL · Skills For All</span>
      </p>
    </div>
    <div style="padding:14px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center;">
      OLL (One Life Learning) · www.oll.co · info@oll.co
    </div>
  </div>
</body>
</html>"""


def _catalog_summary() -> List[Dict[str, Any]]:
    items = []
    for b in BROCHURE_CATALOG:
        fpath = _resolve_brochure_path(b)
        exists = fpath is not None
        size_mb = round(fpath.stat().st_size / (1024 * 1024), 2) if fpath else 0.0
        stamps = _stamps_for_file(b, fpath) if fpath else (b.get("stamps") or [])
        items.append({
            "id": b["id"],
            "label": b["label"],
            "filename": fpath.name if fpath else b["filename"],
            "offerings": b["offerings"],
            "available": exists,
            "size_mb": size_mb,
            "personalizes_school_name": len(stamps) > 0,
        })
    return items


# ── API Endpoints ────────────────────────────────────────────────────────────

@router.get("/schools/brochure-offerings")
async def list_brochure_offerings(user: dict = Depends(get_current_user)):
    """List all offering brochure templates available on the server."""
    return {"brochures": _catalog_summary()}


@router.get("/schools/{school_id}/brochures/resolve")
async def resolve_school_brochures(school_id: str, user: dict = Depends(get_current_user)):
    """Resolve the brochure IDs matching a school lead's selected offerings and pre-build email preview."""
    school = await _get_authorized_school_for_brochure(school_id, user)

    selected = extract_school_offerings(school)
    matched_ids = resolve_brochure_ids_for_offerings(selected)
    catalog = _catalog_summary()

    # Pre-build initial email preview in the same response to save a sequential round-trip
    available_set = {b["id"] for b in catalog if b.get("available")}
    picked = [bid for bid in matched_ids if bid in available_set] or list(matched_ids)
    brochure_labels = [BROCHURE_BY_ID[bid]["label"] for bid in picked if bid in BROCHURE_BY_ID]
    school_name = (school.get("school_name") or school.get("name") or "").strip()
    short_programs = ", ".join(brochure_labels[:2]) + (
        f" (+{len(brochure_labels) - 2} more)" if len(brochure_labels) > 2 else ""
    )
    default_subject = (
        f"OLL Program Proposal for {school_name} — {short_programs}"
        if brochure_labels
        else f"OLL Program Proposal for {school_name}"
    )
    estimated_mb = sum(
        (next((b.get("size_mb", 0.0) for b in catalog if b["id"] == bid), 0.0))
        for bid in picked
    )
    will_use_links = estimated_mb > (MAX_TOTAL_ATTACHMENT_BYTES / (1024 * 1024))
    preview_links = (
        [
            {
                "label": BROCHURE_BY_ID[bid]["label"],
                "filename": f"{BROCHURE_BY_ID[bid]['download_prefix']}.pdf",
                "size_mb": next((b.get("size_mb", 0.0) for b in catalog if b["id"] == bid), 0.0),
                "url": "#aws-proposal-download-link",
            }
            for bid in picked if bid in BROCHURE_BY_ID
        ]
        if will_use_links
        else None
    )
    initial_html = _build_brochure_email_html(
        contact_name=(school.get("contact_name") or "").strip(),
        school_name=school_name or "your school",
        brochure_labels=brochure_labels or ["OLL Skill Education Programs"],
        sender_name=user.get("name") or "OLL Team",
        custom_message="",
        download_links=preview_links,
    )

    return {
        "school_id": school_id,
        "school_name": school_name,
        "selected_offerings": selected,
        "matched_brochure_ids": matched_ids,
        "brochures": catalog,
        "initial_email_preview": {
            "subject": default_subject,
            "html": initial_html,
            "estimated_size_mb": round(estimated_mb, 2),
            "delivery_method": "aws_link" if will_use_links else "attachment",
        },
    }


@router.get("/schools/{school_id}/brochures/{brochure_id}/preview")
async def preview_personalized_brochure(
    school_id: str,
    brochure_id: str,
    school_name_override: Optional[str] = Query(default=None),
    date_override: Optional[str] = Query(default=None),
    preview_mode: str = Query(default="full"),
    raw: bool = Query(default=False),
    user: dict = Depends(get_current_user),
):
    """Stream a live personalized brochure PDF with the school name & date edited inside."""
    if raw:
        if not has_school_permission(user):
            raise HTTPException(status_code=403, detail="Access denied.")
        spec = BROCHURE_BY_ID.get(brochure_id)
        if not spec:
            raise HTTPException(status_code=404, detail="Brochure not found")
        fpath = _resolve_brochure_path(spec)
        if not fpath or not fpath.exists():
            raise HTTPException(status_code=404, detail="Brochure file not found on server")
        return Response(
            content=fpath.read_bytes(),
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{fpath.name}"'},
        )
    school = await _get_authorized_school_for_brochure(school_id, user)

    target_name = (school_name_override or school.get("school_name") or "Your School").strip()
    try:
        pdf_bytes, out_filename, total_pages = await asyncio.to_thread(
            generate_personalized_brochure_pdf_with_meta,
            brochure_id,
            target_name,
            date_override,
            preview_mode,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.exception("Brochure preview generation failed")
        raise HTTPException(status_code=500, detail=f"Failed to generate brochure preview: {e}")

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{out_filename}"',
            "Cache-Control": "private, max-age=300",
            "X-Total-Pages": str(total_pages),
            "X-Preview-Mode": "fast" if preview_mode == "fast" and total_pages > 3 else "full",
            "Access-Control-Expose-Headers": "X-Total-Pages, X-Preview-Mode",
        },
    )


@router.post("/schools/{school_id}/brochures/{brochure_id}/preview")
async def preview_editable_brochure_post(
    school_id: str,
    brochure_id: str,
    data: dict,
    request: Request,
    format: Optional[str] = Query(default=None),
    user: dict = Depends(get_current_user),
):
    """Render and stream an offering PDF with edited school name & date inside, or return signed share URL."""
    school = await _get_authorized_school_for_brochure(school_id, user)

    target_name = (data.get("school_name_override") or school.get("school_name") or "Your School").strip()
    date_override = (data.get("date_override") or "").strip() or None
    preview_mode = (data.get("preview_mode") or "fast").strip().lower()
    want_url = bool(data.get("return_share_url")) or (format or "").strip().lower() == "url"

    try:
        pdf_bytes, out_filename, total_pages = await asyncio.to_thread(
            generate_personalized_brochure_pdf_with_meta,
            brochure_id,
            target_name,
            date_override,
            preview_mode,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.exception("Editable brochure preview generation failed")
        raise HTTPException(status_code=500, detail=f"Failed to generate brochure preview: {e}")

    if want_url:
        GENERATED_PROPOSALS_DIR.mkdir(parents=True, exist_ok=True)
        file_id = uuid.uuid4().hex
        exp_ts = int(time.time()) + LINK_TTL_SECONDS
        out_path = GENERATED_PROPOSALS_DIR / f"{file_id}.pdf"
        await asyncio.to_thread(out_path.write_bytes, pdf_bytes)
        sig = _sign_proposal_file(file_id, exp_ts)
        rel_url = f"/api/public/brochure-proposals/{file_id}/{out_filename}?exp={exp_ts}&sig={sig}"
        public_origin = _resolve_public_api_origin(request)
        return {
            "url": rel_url,
            "public_url": f"{public_origin}{rel_url}",
            "filename": out_filename,
            "brochure_id": brochure_id,
            "school_id": school_id,
            "total_pages": total_pages,
            "pdf_size_bytes": len(pdf_bytes),
        }

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{out_filename}"',
            "Cache-Control": "private, max-age=300",
            "X-Total-Pages": str(total_pages),
            "X-Preview-Mode": "fast" if preview_mode == "fast" and total_pages > 3 else "full",
            "Access-Control-Expose-Headers": "X-Total-Pages, X-Preview-Mode",
        },
    )


@router.get("/public/brochure-proposals/{file_id}/{filename}")
async def public_download_generated_proposal(
    file_id: str,
    filename: str,
    exp: int = Query(...),
    sig: str = Query(..., min_length=8, max_length=64),
):
    """Public, HMAC-signed download endpoint for personalized proposal PDFs stored on AWS."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", file_id):
        raise HTTPException(status_code=400, detail="Invalid proposal file id")
    if not _verify_proposal_file_sig(file_id, exp, sig):
        raise HTTPException(status_code=403, detail="Invalid or expired proposal link")

    fpath = GENERATED_PROPOSALS_DIR / f"{file_id}.pdf"
    if not fpath.exists() or not fpath.is_file():
        raise HTTPException(status_code=404, detail="Proposal PDF not found on server")

    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", filename) or f"{file_id}.pdf"
    if not safe_name.lower().endswith(".pdf"):
        safe_name += ".pdf"

    return Response(
        content=fpath.read_bytes(),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{safe_name}"',
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.post("/schools/{school_id}/send-brochure-email")
async def send_brochure_email(
    school_id: str,
    data: dict,
    request: Request,
    user: dict = Depends(get_current_user),
):
    """Send personalized offering proposal PDF(s) to a School CRM lead via Resend.

    Automatically attaches PDFs directly when total size <= 22 MB, or hosts the
    personalized snapshots on the AWS server with signed download links when larger.
    """
    school = await _get_authorized_school_for_brochure(school_id, user)

    school_name = (data.get("school_name_override") or school.get("school_name") or "").strip()
    date_override = (data.get("date_override") or "").strip() or None
    contact_name = (school.get("contact_name") or "").strip()
    sender_name = user.get("name") or "OLL Team"

    to_email = (data.get("to_email") or school.get("email") or "").strip()
    is_preview = bool(data.get("preview"))

    if not is_preview and (not to_email or "@" not in to_email or to_email.endswith("@school.oll")):
        raise HTTPException(
            status_code=400,
            detail="Valid email address required. Please enter a recipient email address.",
        )

    brochure_ids = [b for b in (data.get("brochure_ids") or []) if b in BROCHURE_BY_ID]
    if not brochure_ids:
        brochure_ids = resolve_brochure_ids_for_offerings(extract_school_offerings(school))

    if not brochure_ids and not is_preview:
        raise HTTPException(
            status_code=400,
            detail="Please select at least one offering proposal PDF to send.",
        )

    brochure_labels = [BROCHURE_BY_ID[bid]["label"] for bid in brochure_ids]
    short_programs = ", ".join(brochure_labels[:2]) + (
        f" (+{len(brochure_labels) - 2} more)" if len(brochure_labels) > 2 else ""
    )
    default_subject = (
        f"OLL Program Proposal for {school_name} — {short_programs}"
        if brochure_labels
        else f"OLL Program Proposal for {school_name}"
    )
    subject = (data.get("subject_override") or "").strip() or default_subject

    estimated_mb = 0.0
    for bid in brochure_ids:
        fp = _resolve_brochure_path(BROCHURE_BY_ID[bid])
        if fp:
            estimated_mb += fp.stat().st_size / (1024 * 1024)
    delivery_mode = (data.get("delivery_mode") or "auto").lower()
    will_use_links = delivery_mode == "link" or (
        delivery_mode != "attachment" and estimated_mb > (MAX_TOTAL_ATTACHMENT_BYTES / (1024 * 1024))
    )

    recipients = [e.strip() for e in ([to_email] + (data.get("additional_to") or [])) if e and e.strip()]
    cc_list = [e.strip() for e in (data.get("cc") or []) if e and e.strip()]
    bcc_list = [e.strip() for e in (data.get("bcc") or []) if e and e.strip()]
    reply_to = (data.get("reply_to") or "").strip() or await get_school_assignee_reply_to(school, user)

    if is_preview:
        preview_links = (
            [
                {
                    "label": BROCHURE_BY_ID[bid]["label"],
                    "filename": f"{BROCHURE_BY_ID[bid]['download_prefix']}.pdf",
                    "size_mb": round(
                        (_resolve_brochure_path(BROCHURE_BY_ID[bid]).stat().st_size / (1024 * 1024))
                        if _resolve_brochure_path(BROCHURE_BY_ID[bid])
                        else 0.0,
                        2,
                    ),
                    "url": "#aws-proposal-download-link",
                }
                for bid in brochure_ids
            ]
            if will_use_links
            else None
        )
        html = (data.get("body_override") or "").strip() or _build_brochure_email_html(
            contact_name=contact_name,
            school_name=school_name or "your school",
            brochure_labels=brochure_labels or ["OLL Skill Education Programs"],
            sender_name=sender_name,
            custom_message=data.get("custom_message") or "",
            download_links=preview_links,
        )
        return {
            "success": True,
            "preview": True,
            "subject": subject,
            "html": html,
            "to": recipients,
            "cc": cc_list,
            "bcc": bcc_list,
            "reply_to": reply_to,
            "brochure_ids": brochure_ids,
            "brochure_labels": brochure_labels,
            "estimated_size_mb": round(estimated_mb, 2),
            "delivery_method": "aws_link" if will_use_links else "attachment",
        }

    api_key = await get_resend_api_key()
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="Email service not configured — please set Resend API key in Settings",
        )
    resend.api_key = api_key

    # Generate all personalized proposal PDFs concurrently off the event loop
    async def _gen_one(bid: str):
        pdf_bytes, out_filename, _ = await asyncio.to_thread(
            generate_personalized_brochure_pdf_with_meta,
            bid,
            school_name,
            date_override,
            "full",
        )
        return bid, pdf_bytes, out_filename

    try:
        gen_results = await asyncio.gather(*[_gen_one(bid) for bid in brochure_ids])
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.exception("Failed generating brochure(s) for school %s", school_id)
        raise HTTPException(status_code=500, detail=f"Failed preparing brochure(s): {e}")

    generated_pdfs: List[Dict[str, Any]] = []
    total_raw_bytes = 0
    for bid, pdf_bytes, out_filename in gen_results:
        total_raw_bytes += len(pdf_bytes)
        generated_pdfs.append({
            "id": bid,
            "label": BROCHURE_BY_ID[bid]["label"],
            "filename": out_filename,
            "bytes": pdf_bytes,
            "size_mb": round(len(pdf_bytes) / (1024 * 1024), 2),
        })

    use_aws_links = delivery_mode == "link" or (
        delivery_mode != "attachment" and total_raw_bytes > MAX_TOTAL_ATTACHMENT_BYTES
    )
    if delivery_mode == "attachment" and total_raw_bytes > MAX_TOTAL_ATTACHMENT_BYTES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Selected brochures total {total_raw_bytes / (1024 * 1024):.1f} MB, "
                "which exceeds email attachment limits (22 MB). Use automatic or AWS link delivery."
            ),
        )

    attachments: List[Dict[str, str]] = []
    download_links: List[Dict[str, Any]] = []
    attached_names = [item["filename"] for item in generated_pdfs]

    if use_aws_links:
        GENERATED_PROPOSALS_DIR.mkdir(parents=True, exist_ok=True)
        public_origin = _resolve_public_api_origin(request)
        exp_ts = int(time.time()) + LINK_TTL_SECONDS
        for item in generated_pdfs:
            file_id = uuid.uuid4().hex
            out_path = GENERATED_PROPOSALS_DIR / f"{file_id}.pdf"
            await asyncio.to_thread(out_path.write_bytes, item["bytes"])
            sig = _sign_proposal_file(file_id, exp_ts)
            url = f"{public_origin}/api/public/brochure-proposals/{file_id}/{item['filename']}?exp={exp_ts}&sig={sig}"
            download_links.append({
                "id": item["id"],
                "label": item["label"],
                "filename": item["filename"],
                "size_mb": item["size_mb"],
                "url": url,
            })
    else:
        for item in generated_pdfs:
            attachments.append({
                "filename": item["filename"],
                "content": base64.b64encode(item["bytes"]).decode("ascii"),
            })

    body_override = (data.get("body_override") or "").strip()
    if body_override:
        html = body_override
        if use_aws_links and download_links and "/api/public/brochure-proposals/" not in html:
            links_html = _build_download_links_html(download_links)
            if "</body>" in html.lower():
                idx = html.lower().rfind("</body>")
                html = html[:idx] + links_html + html[idx:]
            else:
                html += links_html
    else:
        html = _build_brochure_email_html(
            contact_name=contact_name,
            school_name=school_name or "your school",
            brochure_labels=brochure_labels or ["OLL Skill Education Programs"],
            sender_name=sender_name,
            custom_message=data.get("custom_message") or "",
            download_links=download_links if use_aws_links else None,
        )

    params: Dict[str, Any] = {
        "from": SENDER_EMAIL,
        "to": recipients,
        "reply_to": reply_to,
        "subject": subject,
        "html": html,
    }
    if attachments:
        params["attachments"] = attachments
    if cc_list:
        params["cc"] = cc_list
    if bcc_list:
        params["bcc"] = bcc_list

    try:
        email_response = await asyncio.to_thread(resend.Emails.send, params)
    except Exception as e:
        logger.error("Resend brochure email error for school %s: %s", school_id, e)
        raise HTTPException(status_code=500, detail=f"Failed to send brochure email: {e}")

    email_id = email_response.get("id") if isinstance(email_response, dict) else str(email_response)

    delivery_note = (
        f"{len(download_links)} AWS-hosted PDF link(s)"
        if use_aws_links
        else f"{len(attachments)} personalized PDF(s) attached"
    )
    await db.school_inquiries.update_one(
        {"id": school_id},
        {
            "$push": {
                "activity_log": {
                    "id": str(uuid.uuid4()),
                    "action": "email_sent_brochure",
                    "description": (
                        f"Proposal email sent to {to_email} "
                        f"({', '.join(brochure_labels)}) — {delivery_note}"
                    ),
                    "performed_by": user.get("name", "Admin"),
                    "performed_at": datetime.now(timezone.utc).isoformat(),
                }
            }
        },
    )

    return {
        "success": True,
        "message": f"Proposal email sent to {to_email} ({delivery_note})!",
        "email_id": email_id,
        "attached_brochures": attached_names,
        "brochure_ids": brochure_ids,
        "delivery_method": "aws_link" if use_aws_links else "attachment",
        "download_links": download_links,
    }
