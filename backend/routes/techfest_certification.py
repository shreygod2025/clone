"""IIT Techfest Participant Certification generator & MongoDB logger.

Stores every initiation, successful generation (`certificate_generated: True`),
client download confirmation, and failure (`failed: True`, `failure_reason`)
in the standalone MongoDB collection `IIT_Techfest_Certification`.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .shared import db, get_current_user

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Techfest Certification"])

COLLECTION_NAME = "IIT_Techfest_Certification"
ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
TEMPLATE_PDF_PATH = ASSETS_DIR / "techfest_certificate_template.pdf"
TEMPLATE_CONFIG_PATH = ASSETS_DIR / "techfest_certificate_config.json"

_DEFAULT_TEMPLATE_CONFIG = {
    "page_index": 0,
    "name_y_ratio": 0.48,       # 0 = top of page, 1 = bottom of page (used by PyMuPDF)
    "name_x_ratio": 0.50,       # 0.50 = horizontally centered
    "font_size": 32,
    "min_font_size": 16,
    "max_width_ratio": 0.72,
    "color_hex": "#0A1F44",
    "font_name": "helv",
    "bold": True,
}


class CertInitiateIn(BaseModel):
    participant_name: str = Field(..., min_length=1, max_length=120)


class CertStatusIn(BaseModel):
    status: str = Field(..., pattern=r"^(downloaded|failed)$")
    failure_reason: Optional[str] = ""


class CertLogFailureIn(BaseModel):
    participant_name: Optional[str] = ""
    failure_reason: str = Field(..., min_length=1, max_length=1000)


def _load_template_config() -> dict:
    cfg = dict(_DEFAULT_TEMPLATE_CONFIG)
    if TEMPLATE_CONFIG_PATH.exists():
        try:
            loaded = json.loads(TEMPLATE_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cfg.update(loaded)
        except Exception as exc:
            logger.warning("Failed to read techfest_certificate_config.json: %s", exc)
    return cfg


def _hex_to_rgb_float(hex_color: str) -> tuple[float, float, float]:
    h = (hex_color or "#0A1F44").lstrip("#")
    if len(h) != 6:
        return (0.04, 0.12, 0.27)
    try:
        return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)
    except ValueError:
        return (0.04, 0.12, 0.27)


def _render_from_template_pdf(participant_name: str) -> bytes:
    """Stamp participant_name cleanly onto `backend/assets/techfest_certificate_template.pdf`."""
    import pymupdf  # PyMuPDF

    cfg = _load_template_config()
    doc = pymupdf.open(str(TEMPLATE_PDF_PATH))
    try:
        page_idx = int(cfg.get("page_index", 0))
        if page_idx < 0 or page_idx >= len(doc):
            page_idx = 0
        page = doc[page_idx]
        rect = page.rect

        font_name = "hebo" if cfg.get("bold", True) and cfg.get("font_name", "helv") == "helv" else str(cfg.get("font_name", "hebo"))
        font_size = float(cfg.get("font_size", 32))
        min_font = float(cfg.get("min_font_size", 16))
        max_text_width = rect.width * float(cfg.get("max_width_ratio", 0.72))

        text_width = pymupdf.get_text_length(participant_name, fontname=font_name, fontsize=font_size)
        while text_width > max_text_width and font_size > min_font:
            font_size -= 1.0
            text_width = pymupdf.get_text_length(participant_name, fontname=font_name, fontsize=font_size)

        center_x = rect.x0 + rect.width * float(cfg.get("name_x_ratio", 0.50))
        x = max(rect.x0 + 24.0, center_x - text_width / 2.0)
        y = rect.y0 + rect.height * float(cfg.get("name_y_ratio", 0.48))
        color = _hex_to_rgb_float(str(cfg.get("color_hex", "#0A1F44")))

        page.insert_text(
            pymupdf.Point(x, y),
            participant_name,
            fontname=font_name,
            fontsize=font_size,
            color=color,
        )
        return doc.tobytes(deflate=True)
    finally:
        doc.close()


def _render_fallback_certificate_pdf(participant_name: str, cert_id: str) -> bytes:
    """Fallback OLL × Techfest IIT Bombay certificate when custom template PDF is not yet uploaded."""
    from reportlab.lib.colors import HexColor, black, white
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.pdfgen import canvas

    buf = BytesIO()
    width, height = landscape(A4)
    c = canvas.Canvas(buf, pagesize=(width, height))

    navy = HexColor("#0A1F44")
    crimson = HexColor("#DC2626")
    slate = HexColor("#475569")

    c.setFillColor(white)
    c.rect(0, 0, width, height, fill=1)

    c.setStrokeColor(navy)
    c.setLineWidth(8)
    c.rect(28, 28, width - 56, height - 56, stroke=1, fill=0)
    c.setStrokeColor(crimson)
    c.setLineWidth(2)
    c.rect(40, 40, width - 80, height - 80, stroke=1, fill=0)

    c.setFillColor(crimson)
    c.setFont("Helvetica-Bold", 13)
    c.drawCentredString(width / 2, height - 92, "OLL × TECHFEST IIT BOMBAY ROBOTICS CHAMPIONSHIP")

    c.setFillColor(navy)
    c.setFont("Helvetica-Bold", 34)
    c.drawCentredString(width / 2, height - 145, "CERTIFICATE OF PARTICIPATION")

    c.setFillColor(slate)
    c.setFont("Helvetica", 15)
    c.drawCentredString(width / 2, height - 195, "This certificate is proudly presented to")

    font_size = 38
    while c.stringWidth(participant_name, "Helvetica-Bold", font_size) > (width - 140) and font_size > 20:
        font_size -= 2

    c.setFillColor(black)
    c.setFont("Helvetica-Bold", font_size)
    c.drawCentredString(width / 2, height - 258, participant_name)

    c.setStrokeColor(crimson)
    c.setLineWidth(1.5)
    c.line(width / 2 - 190, height - 275, width / 2 + 190, height - 275)

    c.setFillColor(slate)
    c.setFont("Helvetica", 14)
    c.drawCentredString(
        width / 2,
        height - 315,
        "for participating in the OLL Robotics Championship at Techfest, IIT Bombay.",
    )

    c.setFont("Helvetica", 11)
    c.drawString(64, 64, f"Issued: {datetime.now(timezone.utc).strftime('%d %B %Y')}")
    c.drawRightString(width - 64, 64, f"Certificate ID: {cert_id[:8].upper()}")

    c.showPage()
    c.save()
    buf.seek(0)
    return buf.read()


def generate_techfest_certificate_bytes(participant_name: str, cert_id: str) -> tuple[bytes, str]:
    clean_name = re.sub(r"\s+", " ", (participant_name or "").strip())
    if not clean_name:
        raise ValueError("Participant name is required")
    if TEMPLATE_PDF_PATH.exists():
        return _render_from_template_pdf(clean_name), "template_pdf"
    return _render_fallback_certificate_pdf(clean_name, cert_id), "generated_default"


def _client_ip(request: Request) -> str:
    fwd = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if fwd:
        return fwd
    return request.client.host if request.client else ""


@router.get("/techfest/certifications/meta")
async def get_certification_meta():
    return {
        "template_ready": TEMPLATE_PDF_PATH.exists(),
        "collection": COLLECTION_NAME,
    }


@router.post("/techfest/certifications/initiate")
async def initiate_participant_certification(payload: CertInitiateIn, request: Request):
    clean_name = re.sub(r"\s+", " ", (payload.participant_name or "").strip())
    if len(clean_name) < 2:
        now_iso = datetime.now(timezone.utc).isoformat()
        await db[COLLECTION_NAME].insert_one({
            "id": str(uuid.uuid4()),
            "participant_name": clean_name,
            "certificate_generated": False,
            "status": "failed",
            "failed": True,
            "failure_reason": "Participant name must be at least 2 characters",
            "template_used": "none",
            "ip_address": _client_ip(request),
            "user_agent": (request.headers.get("user-agent") or "")[:300],
            "created_at": now_iso,
            "updated_at": now_iso,
            "generated_at": None,
            "downloaded_at": None,
        })
        raise HTTPException(status_code=400, detail="Please enter your full name (at least 2 characters).")

    record_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": record_id,
        "participant_name": clean_name,
        "certificate_generated": False,
        "status": "initiated",
        "failed": False,
        "failure_reason": "",
        "template_used": "template_pdf" if TEMPLATE_PDF_PATH.exists() else "generated_default",
        "ip_address": _client_ip(request),
        "user_agent": (request.headers.get("user-agent") or "")[:300],
        "created_at": now_iso,
        "updated_at": now_iso,
        "generated_at": None,
        "downloaded_at": None,
    }
    await db[COLLECTION_NAME].insert_one(doc)
    return {"ok": True, "id": record_id, "participant_name": clean_name}


@router.post("/techfest/certifications/{record_id}/generate")
async def generate_participant_certification(record_id: str):
    doc = await db[COLLECTION_NAME].find_one({"id": record_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Certification request not found")

    participant_name = (doc.get("participant_name") or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        pdf_bytes, template_used = await asyncio.to_thread(
            generate_techfest_certificate_bytes,
            participant_name,
            record_id,
        )
        if not pdf_bytes or len(pdf_bytes) < 100:
            raise ValueError("Generated PDF output was empty")
    except Exception as exc:
        logger.exception("Certificate generation failed for %s (%s): %s", record_id, participant_name, exc)
        await db[COLLECTION_NAME].update_one(
            {"id": record_id},
            {
                "$set": {
                    "certificate_generated": False,
                    "status": "failed",
                    "failed": True,
                    "failure_reason": str(exc)[:500],
                    "updated_at": now_iso,
                }
            },
        )
        raise HTTPException(status_code=500, detail=f"Failed to generate certificate: {exc}")

    await db[COLLECTION_NAME].update_one(
        {"id": record_id},
        {
            "$set": {
                "certificate_generated": True,
                "status": "generated",
                "failed": False,
                "failure_reason": "",
                "template_used": template_used,
                "generated_at": now_iso,
                "updated_at": now_iso,
            }
        },
    )

    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", participant_name).strip("_") or "Participant"
    filename = f"OLL_Techfest_Certificate_{safe_name}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Certificate-Id": record_id,
            "Cache-Control": "no-store",
        },
    )


@router.post("/techfest/certifications/{record_id}/status")
async def update_participant_certification_status(record_id: str, payload: CertStatusIn):
    doc = await db[COLLECTION_NAME].find_one({"id": record_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Certification request not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    if payload.status == "downloaded":
        updates = {
            "certificate_generated": True,
            "status": "downloaded",
            "failed": False,
            "failure_reason": "",
            "downloaded_at": now_iso,
            "updated_at": now_iso,
        }
    else:
        updates = {
            "certificate_generated": False,
            "status": "failed",
            "failed": True,
            "failure_reason": (payload.failure_reason or "Download failed").strip()[:500],
            "updated_at": now_iso,
        }

    await db[COLLECTION_NAME].update_one({"id": record_id}, {"$set": updates})
    return {"ok": True, "id": record_id, **updates}


@router.post("/techfest/certifications/log-failure")
async def log_certification_failure(payload: CertLogFailureIn, request: Request):
    now_iso = datetime.now(timezone.utc).isoformat()
    record_id = str(uuid.uuid4())
    clean_name = re.sub(r"\s+", " ", (payload.participant_name or "").strip())
    await db[COLLECTION_NAME].insert_one({
        "id": record_id,
        "participant_name": clean_name,
        "certificate_generated": False,
        "status": "failed",
        "failed": True,
        "failure_reason": (payload.failure_reason or "Unknown client error").strip()[:500],
        "template_used": "template_pdf" if TEMPLATE_PDF_PATH.exists() else "generated_default",
        "ip_address": _client_ip(request),
        "user_agent": (request.headers.get("user-agent") or "")[:300],
        "created_at": now_iso,
        "updated_at": now_iso,
        "generated_at": None,
        "downloaded_at": None,
    })
    return {"ok": True, "id": record_id}


@router.get("/admin/techfest/certifications")
async def list_participant_certifications(
    limit: int = 200,
    user: dict = Depends(get_current_user),
):
    role = (user.get("role") or "").lower()
    if role not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Admin access required")
    safe_limit = max(1, min(int(limit), 1000))
    items, total, generated_count, failed_count = await asyncio.gather(
        db[COLLECTION_NAME].find({}, {"_id": 0}).sort("created_at", -1).limit(safe_limit).to_list(safe_limit),
        db[COLLECTION_NAME].count_documents({}),
        db[COLLECTION_NAME].count_documents({"certificate_generated": True}),
        db[COLLECTION_NAME].count_documents({"failed": True}),
    )
    return {
        "items": items,
        "total": total,
        "generated_count": generated_count,
        "failed_count": failed_count,
    }
