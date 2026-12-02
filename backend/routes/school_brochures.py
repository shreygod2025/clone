"""
School CRM Offering Brochures — Personalization & Email Delivery
- Stores optimized offering brochure templates in backend/uploads/school_brochures/
- Dynamically stamps the lead's school name (and current date) onto Page 1 / Page 2
  (and Page 18 where applicable) using lightweight pypdf + reportlab
- Provides preview/download endpoint and Resend email delivery with personalized PDFs attached
"""
import asyncio
import base64
import io
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import resend
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DecodedStreamObject, NameObject
from reportlab.lib.colors import HexColor
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

from database import db
from routes.admin_keys import get_current_user, get_resend_api_key

logger = logging.getLogger(__name__)
router = APIRouter()

BROCHURES_DIR = Path(__file__).resolve().parent.parent / "uploads" / "school_brochures"
SENDER_EMAIL = "OLL Team <skills@oll.co>"
DEFAULT_REPLY_TO = "info@oll.co"
# Keep total raw PDF attachments safely under Gmail (25 MB) and Resend (40 MB base64) limits
MAX_TOTAL_ATTACHMENT_BYTES = 24 * 1024 * 1024


def _ordinal_date(dt: Optional[datetime] = None) -> str:
    """Format date like '2nd December 2026' matching the brochure templates."""
    now = dt or datetime.now(timezone.utc)
    day = now.day
    if 11 <= day % 100 <= 13:
        suffix = "th"
    else:
        suffix = {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
    return f"{day}{suffix} {now.strftime('%B %Y')}"


# ── Brochure Registry & Exact Stamp Coordinates (top-down PDF points, 595.5 x 842.2) ──
BROCHURE_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "robotics_individual_kit",
        "label": "Robotics & AI Foundation — Individual Kit",
        "filename": "robotics_individual_kit.pdf",
        "download_prefix": "OLL_Robotics_AI_Individual_Kit_Proposal",
        "offerings": [
            "Robotics Foundations - Individual Kit+Book",
            "Robotics Foundations - Individual Kit with Teacher",
        ],
        "stamps": [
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
        ],
    },
    {
        "id": "robotics_lab_book_teacher",
        "label": "Robotics & AI Foundation — Lab + Book with Teacher",
        "filename": "robotics_lab_book_teacher.pdf",
        "download_prefix": "OLL_Robotics_AI_Lab_Book_Teacher_Proposal",
        "offerings": [
            "Robotics Foundations - Lab + Book with Teacher",
        ],
        "stamps": [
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
        ],
    },
    {
        "id": "robotics_only_lab",
        "label": "Robotics & AI Foundation — Only Lab Kit",
        "filename": "robotics_only_lab.pdf",
        "download_prefix": "OLL_Robotics_AI_Only_Lab_Proposal",
        "offerings": [
            "Robotics Foundations - Only Lab Kit",
        ],
        "stamps": [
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
        ],
    },
    {
        "id": "beginner_package",
        "label": "Robotics Foundations — Beginner Package (Lab + Book)",
        "filename": "beginner_package.pdf",
        "download_prefix": "OLL_Robotics_Beginner_Package_Proposal",
        "offerings": [
            "Robotics Foundations - Package Lab + Book",
            "Robotics Foundations",
        ],
        "stamps": [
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
        ],
    },
    {
        "id": "future_skills_ict",
        "label": "Future Skills — ICT, Coding, AI & Robotics (Grades 1–8)",
        "filename": "future_skills_ict.pdf",
        "download_prefix": "OLL_Future_Skills_ICT_Proposal",
        "offerings": [
            "Future Skills - ICT Books",
        ],
        "stamps": [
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
    {
        "id": "financial_literacy_entrepreneurship",
        "label": "Financial Literacy & Entrepreneurship Bootcamp",
        "filename": "financial_literacy_entrepreneurship.pdf",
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
        "download_prefix": "OLL_Grade_9_10_ICSE_Proposal",
        "offerings": [
            "Grade 9&10 ICSE",
        ],
        "stamps": [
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
        ],
    },
    {
        "id": "computational_thinking_ai",
        "label": "Computational Thinking & AI (CBSE Grades 3–8)",
        "filename": "computational_thinking_ai.pdf",
        "download_prefix": "OLL_Computational_Thinking_AI_Proposal",
        "offerings": [
            "Computational Thinking & AI",
        ],
        "stamps": [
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
    {
        "id": "composite_lab",
        "label": "Composite Skill Lab (Grades 6–10)",
        "filename": "composite_lab.pdf",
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
        "label": "Robotics Lab Interior Design (Reference)",
        "filename": "robotics_lab_design.pdf",
        "download_prefix": "OLL_Robotics_Lab_Design",
        "offerings": [
            "Advance Robotics",
        ],
        "stamps": [],
    },
]

BROCHURE_BY_ID: Dict[str, Dict[str, Any]] = {b["id"]: b for b in BROCHURE_CATALOG}


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


# Exact + normalized lookup table from School CRM offering id/name -> brochure id
_OFFERING_EXACT_MAP: Dict[str, str] = {}
for _b in BROCHURE_CATALOG:
    for _off in _b["offerings"]:
        _OFFERING_EXACT_MAP[_norm(_off)] = _b["id"]


def resolve_brochure_ids_for_offerings(raw_offerings: List[str]) -> List[str]:
    """Map a school's selected offering strings to deduplicated brochure IDs.

    Handles the School CRM parent+child pattern: if a specific sub-option under
    'Robotics Foundations - ...' is selected alongside the parent 'Robotics Foundations',
    avoid redundantly adding the generic 'beginner_package' unless explicitly chosen.
    """
    cleaned = [o.strip() for o in (raw_offerings or []) if isinstance(o, str) and o.strip()]
    if not cleaned:
        return []

    has_robotics_sub = any(
        _norm(o).startswith("robotics foundations ") and _norm(o) != "robotics foundations"
        for o in cleaned
    )

    matched: List[str] = []
    for raw in cleaned:
        n = _norm(raw)
        # Skip generic parent if a specific Robotics Foundations sub-option is already selected
        if n == "robotics foundations" and has_robotics_sub:
            continue

        bid = _OFFERING_EXACT_MAP.get(n)
        if not bid:
            # Fuzzy fallback for legacy or custom offering labels
            if "individual kit" in n:
                bid = "robotics_individual_kit"
            elif "lab" in n and "teacher" in n:
                bid = "robotics_lab_book_teacher"
            elif "only lab" in n:
                bid = "robotics_only_lab"
            elif "package" in n and "lab" in n:
                bid = "beginner_package"
            elif "ict" in n or "future skills" in n:
                bid = "future_skills_ict"
            elif "financial" in n or "entrepreneurship" in n:
                bid = "financial_literacy_entrepreneurship"
            elif "atal" in n or "atl" in n:
                bid = "atal_tinkering_lab"
            elif "icse" in n or "9 10" in n or "9th" in n:
                bid = "grade_9_10_icse"
            elif "computational" in n or "ct ai" in n or "ct & ai" in raw.lower():
                bid = "computational_thinking_ai"
            elif "composite" in n:
                bid = "composite_lab"
            elif "advance robotics" in n or "lab design" in n:
                bid = "robotics_lab_design"
            elif "robotics" in n:
                bid = "beginner_package"

        if bid and bid not in matched:
            matched.append(bid)

    return matched


def extract_school_offerings(school: Dict[str, Any]) -> List[str]:
    """Collect offering strings from selected_offerings, proposal_data, and onboarding_data."""
    out: List[str] = []
    for val in (school.get("selected_offerings") or []):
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

    # 1. Try single line first by stepping down font size
    size = max_size
    while size >= min_size:
        if stringWidth(clean, font, size) <= max_width:
            return [clean], size
        size -= 0.5

    if max_lines <= 1:
        # Shrink slightly further if needed for a single-line template
        size = min_size
        while size >= 6.0 and stringWidth(clean, font, size) > max_width:
            size -= 0.4
        return [clean], max(size, 6.0)

    # 2. Wrap onto up to `max_lines` lines (prefer balanced 2-line split at larger font)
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

    # Fallback: hard wrap at min_size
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
            raw_text = st.get("template", "{school_name}").replace("{school_name}", school_name).replace("{date}", date_str)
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
            # Vertically center single line within the original text box
            mid_y_topdown = y_top + (box_h / 2.0)
            baseline_y = page_h - mid_y_topdown - (chosen_size * 0.32)
            c.drawString(x, baseline_y, lines[0])
        else:
            # Draw 2 lines neatly starting near y_top so line 2 stays clear of body copy below
            line_height = chosen_size * 1.15
            first_baseline = page_h - y_top - (chosen_size * 0.88)
            for idx, ln in enumerate(lines):
                c.drawString(x, first_baseline - idx * line_height, ln)

    c.save()
    return buf.getvalue()


def generate_personalized_brochure_pdf(
    brochure_id: str,
    school_name: str,
    date_str: Optional[str] = None,
) -> tuple[bytes, str]:
    """Stamp `school_name` (and date) onto the requested brochure PDF template.

    Returns `(pdf_bytes, safe_download_filename)`.
    """
    spec = BROCHURE_BY_ID.get(brochure_id)
    if not spec:
        raise ValueError(f"Unknown brochure_id: {brochure_id}")

    template_path = BROCHURES_DIR / spec["filename"]
    if not template_path.exists():
        raise FileNotFoundError(f"Brochure file not found on server: {spec['filename']}")

    clean_school = (school_name or "Your School").strip()
    formatted_date = date_str or _ordinal_date()

    # Fast path when no dynamic stamps are configured (e.g. Lab Design reference)
    stamps = spec.get("stamps") or []
    safe_school_slug = re.sub(r"[^A-Za-z0-9]+", "_", clean_school).strip("_")[:40] or "School"
    out_filename = f"{spec['download_prefix']}_{safe_school_slug}.pdf"

    if not stamps:
        return template_path.read_bytes(), out_filename

    writer = PdfWriter(clone_from=str(template_path))

    stamps_by_page: Dict[int, List[Dict[str, Any]]] = {}
    for st in stamps:
        stamps_by_page.setdefault(int(st["page"]), []).append(st)

    # First, detach /Contents on every page we plan to stamp into its own fresh
    # DecodedStreamObject BEFORE calling merge_page() on any page, because Canva PDFs
    # frequently share a single wrapper /Contents stream object across multiple pages.
    for page_idx in stamps_by_page:
        if page_idx >= len(writer.pages):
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

    # Keep overlay PdfReader instances alive until writer.write() completes so
    # Python never reuses an id() address in pypdf's internal clone cache.
    overlay_readers: List[PdfReader] = []
    for page_idx, page_stamps in stamps_by_page.items():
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
    return out_buf.getvalue(), out_filename


def _build_brochure_email_html(
    contact_name: str,
    school_name: str,
    brochure_labels: List[str],
    sender_name: str,
    custom_message: str = "",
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

    plural = "brochures" if len(brochure_labels) > 1 else "brochure"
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
        Please find attached the customized program {plural} prepared specifically for <strong>{school_name}</strong>:
      </p>
      <div style="background:#f0f7ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px 20px;margin:16px 0;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#1e40af;">Attached Program Proposal{('s' if len(brochure_labels) > 1 else '')}</p>
        <ul style="margin:0;padding-left:18px;">{items_html}</ul>
      </div>
      {custom_block}
      <p style="color:#475569;font-size:14px;line-height:1.7;margin:16px 0 0;">
        Each brochure outlines the curriculum roadmap, hands-on kits, teacher enablement, and implementation support tailored to your students.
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
        fpath = BROCHURES_DIR / b["filename"]
        exists = fpath.exists()
        size_mb = round(fpath.stat().st_size / (1024 * 1024), 2) if exists else 0.0
        items.append({
            "id": b["id"],
            "label": b["label"],
            "filename": b["filename"],
            "offerings": b["offerings"],
            "available": exists,
            "size_mb": size_mb,
            "personalizes_school_name": len(b.get("stamps") or []) > 0,
        })
    return items


# ── API Endpoints ────────────────────────────────────────────────────────────

@router.get("/schools/brochure-offerings")
async def list_brochure_offerings(user: dict = Depends(get_current_user)):
    """List all offering brochure templates available on the server."""
    return {"brochures": _catalog_summary()}


@router.get("/schools/{school_id}/brochures/resolve")
async def resolve_school_brochures(school_id: str, user: dict = Depends(get_current_user)):
    """Resolve the brochure IDs matching a school lead's selected offerings."""
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    selected = extract_school_offerings(school)
    matched_ids = resolve_brochure_ids_for_offerings(selected)
    return {
        "school_id": school_id,
        "school_name": school.get("school_name", ""),
        "selected_offerings": selected,
        "matched_brochure_ids": matched_ids,
        "brochures": _catalog_summary(),
    }


@router.get("/schools/{school_id}/brochures/{brochure_id}/preview")
async def preview_personalized_brochure(
    school_id: str,
    brochure_id: str,
    school_name_override: Optional[str] = Query(default=None),
    user: dict = Depends(get_current_user),
):
    """Stream a live personalized brochure PDF stamped with the school's name."""
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "school_name": 1})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    target_name = (school_name_override or school.get("school_name") or "Your School").strip()
    try:
        pdf_bytes, out_filename = await asyncio.to_thread(
            generate_personalized_brochure_pdf, brochure_id, target_name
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
            "Cache-Control": "no-store",
        },
    )


@router.post("/schools/{school_id}/send-brochure-email")
async def send_brochure_email(
    school_id: str,
    data: dict,
    user: dict = Depends(get_current_user),
):
    """Send personalized offering brochure PDF(s) to a School CRM lead via Resend.

    Body fields:
      - brochure_ids: list[str] (optional — auto-resolved from lead's selected_offerings if omitted)
      - to_email: str (optional — defaults to school.email)
      - additional_to: list[str]
      - cc: list[str]
      - bcc: list[str]
      - reply_to: str
      - subject_override: str
      - body_override: str
      - custom_message: str
      - school_name_override: str (optional — override name stamped on PDF)
      - preview: bool (if true, returns rendered subject/html/brochures without sending)
    """
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    school_name = (data.get("school_name_override") or school.get("school_name") or "").strip()
    contact_name = (school.get("contact_name") or "").strip()
    sender_name = user.get("name") or "OLL Team"

    to_email = (data.get("to_email") or school.get("email") or "").strip()
    is_preview = bool(data.get("preview"))

    if not is_preview and (not to_email or "@" not in to_email or to_email.endswith("@school.oll")):
        raise HTTPException(
            status_code=400,
            detail="Valid email address required. Please enter a recipient email address.",
        )

    # Resolve requested or auto-matched brochure IDs
    brochure_ids = [b for b in (data.get("brochure_ids") or []) if b in BROCHURE_BY_ID]
    if not brochure_ids:
        brochure_ids = resolve_brochure_ids_for_offerings(extract_school_offerings(school))

    if not brochure_ids and not is_preview:
        raise HTTPException(
            status_code=400,
            detail="Please select at least one offering brochure to attach.",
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
    html = (data.get("body_override") or "").strip() or _build_brochure_email_html(
        contact_name=contact_name,
        school_name=school_name or "your school",
        brochure_labels=brochure_labels or ["OLL Skill Education Programs"],
        sender_name=sender_name,
        custom_message=data.get("custom_message") or "",
    )

    recipients = [e.strip() for e in ([to_email] + (data.get("additional_to") or [])) if e and e.strip()]
    cc_list = [e.strip() for e in (data.get("cc") or []) if e and e.strip()]
    bcc_list = [e.strip() for e in (data.get("bcc") or []) if e and e.strip()]
    reply_to = (data.get("reply_to") or "").strip() or DEFAULT_REPLY_TO

    if is_preview:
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
        }

    api_key = await get_resend_api_key()
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="Email service not configured — please set Resend API key in Settings",
        )
    resend.api_key = api_key

    # Generate all personalized brochure PDFs off the event loop
    attachments: List[Dict[str, str]] = []
    attached_names: List[str] = []
    total_raw_bytes = 0

    for bid in brochure_ids:
        try:
            pdf_bytes, out_filename = await asyncio.to_thread(
                generate_personalized_brochure_pdf, bid, school_name
            )
        except FileNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        except Exception as e:
            logger.exception("Failed generating brochure %s for school %s", bid, school_id)
            raise HTTPException(status_code=500, detail=f"Failed preparing brochure '{bid}': {e}")

        total_raw_bytes += len(pdf_bytes)
        if total_raw_bytes > MAX_TOTAL_ATTACHMENT_BYTES:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Selected brochures total {total_raw_bytes / (1024 * 1024):.1f} MB, "
                    "which exceeds email attachment size limits (24 MB). Please send fewer brochures per email."
                ),
            )

        attachments.append({
            "filename": out_filename,
            "content": base64.b64encode(pdf_bytes).decode("ascii"),
        })
        attached_names.append(out_filename)

    params: Dict[str, Any] = {
        "from": SENDER_EMAIL,
        "to": recipients,
        "reply_to": reply_to,
        "subject": subject,
        "html": html,
        "attachments": attachments,
    }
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

    await db.school_inquiries.update_one(
        {"id": school_id},
        {
            "$push": {
                "activity_log": {
                    "id": str(uuid.uuid4()),
                    "action": "email_sent_brochure",
                    "description": (
                        f"Offering brochure email sent to {to_email} "
                        f"({', '.join(brochure_labels)}) — {len(attachments)} personalized PDF(s) attached"
                    ),
                    "performed_by": user.get("name", "Admin"),
                    "performed_at": datetime.now(timezone.utc).isoformat(),
                }
            }
        },
    )

    return {
        "success": True,
        "message": f"Brochure email sent to {to_email} with {len(attachments)} personalized PDF(s)!",
        "email_id": email_id,
        "attached_brochures": attached_names,
        "brochure_ids": brochure_ids,
    }
