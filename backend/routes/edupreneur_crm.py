"""OLL Edupreneur CRM & Automation Engine.

Implements the complete OLL Edupreneur CRM blueprint & Recruitment-to-Onboarding Playbook:
1. Six-stage pipeline (`new_lead`, `seminar_paid`, `attended`, `converted`, `active`, `lost`)
   with mobile-number deduplication and full immutable activity history.
2. Meta Lead Ads webhook & Public Landing Page application capture -> owner assignment -> Welcome WhatsApp.
3. WhatsApp follow-up & engagement engine (AiSensy + consent & opt-out enforcement + email fallback).
4. Seminar / Webinar (₹49) & Onboarding (₹5,000) Cashfree payments + HMAC webhook verification + fixed webinar link & reminders.
5. Attendance import/sync (`Attended` / `No Show`, duration) + Post-webinar assessment + Selection -> payment request.
6. LMS account provisioning, 12-module training & assessment tracking (>=80% gate), and strict activation rule
   (payment alone never activates; training completion + admin approval required).
7. Restricted Active Edupreneur Partner Portal (`edupreneur_partner` role):
   Future Skills products & brochures only, own school leads/pipeline/quotations/orders, individual 10-metric report,
   support contact & WhatsApp group link — zero visibility into other partners or internal financials.
8. OLL Admin Management Dashboard (9 KPIs), Individual Edupreneur Reports, Monthly Leaderboard, and 14-Automation scheduler.
"""
from __future__ import annotations

import asyncio
import csv
import hashlib
import hmac
import io
import json
import logging
import os
import random
import re
import secrets
import string
import time
import uuid
from base64 import b64encode
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import bcrypt
import httpx
import resend
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from openpyxl import load_workbook
from pydantic import BaseModel, Field

from .shared import SENDER_EMAIL, db, ensure_resend_api_key, get_current_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/edupreneur-crm", tags=["Edupreneur CRM"])

# ── Constants & Blueprint Pipeline ───────────────────────────────────────────

PIPELINE_STAGES: List[Dict[str, str]] = [
    {"value": "new_lead", "code": "01", "label": "Registered (Didn't Pay)", "description": "Lead registered, webinar payment pending"},
    {"value": "seminar_paid", "code": "02", "label": "Payment Done", "description": "Webinar fee paid, awaiting session"},
    {"value": "attended", "code": "03", "label": "Attended", "description": "Attended live webinar & assessment"},
    {"value": "converted", "code": "04", "label": "Converted (Onboarding)", "description": "Selected & onboarding fee paid / LMS training"},
    {"value": "active", "code": "05", "label": "Active", "description": "Certified & Partner CRM activated"},
    {"value": "lost", "code": "06", "label": "Lost", "description": "Not suitable / dropped"},
]
VALID_STAGES = {s["value"] for s in PIPELINE_STAGES}

ACADEMY_MODULES: List[Dict[str, Any]] = [
    {"id": 1, "title": "Welcome to OLL", "summary": "OLL vision, mission, programme credibility & role of the Edupreneur."},
    {"id": 2, "title": "Understanding the Edupreneur Business", "summary": "Independent partner model, commercial terms (₹275/₹690 & ₹300/₹790), ethics & compliance."},
    {"id": 3, "title": "Understanding the Education Industry", "summary": "Indian school ecosystem, boards, academic calendars, purchase cycles & decision-makers."},
    {"id": 4, "title": "OLL Product Masterclass", "summary": "Future Skills 4-in-1 (ICT, Coding, AI, Robotics) & grade-wise learning outcomes."},
    {"id": 5, "title": "Product Demonstration Training", "summary": "Presenting books, kits, virtual labs & navigating the OLL LMS during school demos."},
    {"id": 6, "title": "Finding & Generating School Leads", "summary": "Building your top 25 school list, LinkedIn, referrals & qualification."},
    {"id": 7, "title": "School Stakeholder Management", "summary": "Approaching principals, trustees, HODs & purchase departments professionally."},
    {"id": 8, "title": "School Sales Masterclass", "summary": "Getting appointments, discovery questions, pitch, proposal, negotiation & follow-up."},
    {"id": 9, "title": "Objection Handling", "summary": "Addressing existing computer books, budget, timetable & management approval questions."},
    {"id": 10, "title": "Commercial & Operational Processes", "summary": "Quotations, approved pricing, purchase orders, payment collection & fulfilment."},
    {"id": 11, "title": "Marketing & Business Development", "summary": "Local networking, WhatsApp guidelines, workshops & building a local reputation."},
    {"id": 12, "title": "Assessment & Certification", "summary": "OLL & product knowledge test, demo assessment, school pitch role-play & activation (>=80%)."},
]

FUTURE_SKILLS_CATALOG: List[Dict[str, Any]] = [
    {
        "code": "fs_primary_1_5",
        "name": "Future Skills — Primary (Grades 1–5)",
        "boards": ["CBSE", "ICSE", "State"],
        "learning_areas": ["ICT", "Coding", "AI", "Robotics"],
        "oll_price_per_student": 275,
        "suggested_school_price": 690,
        "gross_difference_per_student": 415,
        "inclusions": ["Printed Books", "Practical Kits", "Virtual Labs", "LMS Access", "Teacher Orientation"],
    },
    {
        "code": "fs_secondary_6_8",
        "name": "Future Skills — Secondary (Grades 6–8)",
        "boards": ["CBSE", "ICSE", "State"],
        "learning_areas": ["ICT", "Coding", "AI", "Robotics"],
        "oll_price_per_student": 300,
        "suggested_school_price": 790,
        "gross_difference_per_student": 490,
        "inclusions": ["Printed Books", "Robotics & AI Practical Kits", "Virtual Labs", "LMS Access", "Assessments"],
    },
]

AUTOMATION_MAP: List[Dict[str, Any]] = [
    {"no": 1, "name": "Meta -> CRM", "trigger": "New Meta Lead Ads lead (IG / FB)", "key": "meta_to_crm"},
    {"no": 2, "name": "Welcome WhatsApp", "trigger": "Lead added", "key": "welcome_whatsapp"},
    {"no": 3, "name": "Lead Follow-ups", "trigger": "No seminar payment (1d / 3d / 5d)", "key": "lead_followups"},
    {"no": 4, "name": "Webinar Confirmation", "trigger": "₹49 Webinar payment verified", "key": "seminar_confirmation"},
    {"no": 5, "name": "Joining Link + Reminders", "trigger": "Seminar paid (24h / 1h / 10m)", "key": "seminar_reminders"},
    {"no": 6, "name": "Attendance Update", "trigger": "Seminar completed / CSV sync", "key": "attendance_followup"},
    {"no": 7, "name": "₹5,000 Payment Follow-up", "trigger": "Selected after seminar (0h / 6h / 24h / 48h)", "key": "onboarding_followups"},
    {"no": 8, "name": "Conversion", "trigger": "₹5,000 Onboarding payment verified", "key": "conversion"},
    {"no": 9, "name": "LMS Account Creation", "trigger": "Converted to onboarding", "key": "lms_provision"},
    {"no": 10, "name": "Sales Training Enrolment", "trigger": "LMS account created (12 modules)", "key": "sales_training_enrol"},
    {"no": 11, "name": "Training Completion Update", "trigger": "LMS assessment passed (>=80%)", "key": "training_sync"},
    {"no": 12, "name": "Admin CRM Access", "trigger": "Edupreneur activated by Admin", "key": "partner_login_created"},
    {"no": 13, "name": "Individual Reporting", "trigger": "Daily / monthly metrics & leaderboard", "key": "reporting"},
    {"no": 14, "name": "Engagement Messages", "trigger": "Inactivity (7d/15d) & milestones", "key": "engagement"},
]

DEFAULT_SETTINGS: Dict[str, Any] = {
    "id": "default",
    "landing_page_url": os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/") + "/edupreneur",
    "seminar_fee": 49,
    "onboarding_fee": 5000,
    "passing_score_pct": 80,
    "webinar_title": "OLL Edupreneur Launch Webinar — How to Start Your Own Education Business",
    "webinar_join_link": "https://meet.google.com/oll-edupreneur-workshop",
    "webinar_date": "",
    "webinar_time": "",
    "webinar_scheduled_at": "",
    "support_contact_name": "OLL Partner Support",
    "support_contact_phone": "+91 98200 00000",
    "support_contact_email": "skills@oll.co",
    "edupreneur_whatsapp_group_link": "https://chat.whatsapp.com/oll-edupreneur-network",
    "future_skills_brochure_url": os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/") + "/for-schools",
    "future_skills_presentation_url": os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/") + "/offerings",
    "meta_verify_token": os.getenv("META_VERIFY_TOKEN", "oll_edupreneur_meta_verify"),
    "meta_access_token": os.getenv("META_PAGE_ACCESS_TOKEN", ""),
    "default_assignee_email": "",
    "whatsapp_templates": {
        "welcome": "edupreneur_welcome",
        "followup_1d": "edupreneur_followup_1d",
        "followup_3d": "edupreneur_followup_3d",
        "followup_5d": "edupreneur_followup_5d",
        "seminar_confirmed": "edupreneur_seminar_confirmed",
        "seminar_reminder_24h": "edupreneur_seminar_24h",
        "seminar_reminder_1h": "edupreneur_seminar_1h",
        "seminar_reminder_10m": "edupreneur_seminar_10m",
        "post_seminar_assessment": "edupreneur_post_seminar",
        "onboarding_selected": "edupreneur_selected_payment",
        "onboarding_reminder": "edupreneur_payment_reminder",
        "onboarding_welcome": "edupreneur_onboarding_welcome",
        "activated_welcome": "edupreneur_activated_welcome",
        "engagement_nudge": "edupreneur_engagement_nudge",
    },
}


# ── Helpers: Auth, Normalization, Activity & WhatsApp ────────────────────────

def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now_utc().isoformat()


def _norm_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) >= 10:
        return digits[-10:]
    return digits


def _first_name(full_name: str) -> str:
    cleaned = (full_name or "").strip()
    return cleaned.split()[0] if cleaned else "Educator"


def _is_admin_or_manager(user: Optional[dict]) -> bool:
    if not user:
        return False
    role = (user.get("role") or "").lower()
    if role in ("admin", "super_admin"):
        return True
    perms = user.get("permissions") or []
    return "edupreneur_crm" in perms or any(
        isinstance(p, str) and p.startswith("edupreneur_crm.") for p in perms
    )


def _is_edupreneur_partner(user: Optional[dict]) -> bool:
    if not user:
        return False
    role = (user.get("role") or "").lower()
    user_type = (user.get("user_type") or "").lower()
    return role == "edupreneur_partner" or user_type == "edupreneur_partner"


def _require_crm_access(user: dict) -> None:
    if _is_edupreneur_partner(user):
        raise HTTPException(status_code=403, detail="Edupreneur Partner accounts cannot access management CRM")
    if not _is_admin_or_manager(user):
        raise HTTPException(status_code=403, detail="Edupreneur CRM permission required")


def _sync_webinar_schedule_fields(settings: Dict[str, Any]) -> Dict[str, Any]:
    """Keep webinar_date (YYYY-MM-DD), webinar_time (HH:MM IST), and webinar_scheduled_at (ISO) in sync."""
    ist = timezone(timedelta(hours=5, minutes=30))
    w_date = (settings.get("webinar_date") or "").strip()
    w_time = (settings.get("webinar_time") or "").strip()
    w_iso = (settings.get("webinar_scheduled_at") or "").strip()

    if w_date and w_time:
        hhmm = w_time[:5]
        settings["webinar_date"] = w_date
        settings["webinar_time"] = hhmm
        settings["webinar_scheduled_at"] = f"{w_date}T{hhmm}:00+05:30"
    elif w_date and not w_time:
        settings["webinar_date"] = w_date
        settings["webinar_time"] = ""
        settings["webinar_scheduled_at"] = f"{w_date}T17:00:00+05:30"
    elif w_iso and (not w_date or not w_time):
        try:
            dt = datetime.fromisoformat(w_iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=ist)
            else:
                dt = dt.astimezone(ist)
            settings["webinar_date"] = dt.strftime("%Y-%m-%d")
            settings["webinar_time"] = dt.strftime("%H:%M")
        except Exception:
            pass
    return settings


async def _get_settings() -> Dict[str, Any]:
    doc = await db.edupreneur_settings.find_one({"id": "default"}, {"_id": 0})
    merged = {**DEFAULT_SETTINGS, **(doc or {})}
    if doc and isinstance(doc.get("whatsapp_templates"), dict):
        merged["whatsapp_templates"] = {
            **DEFAULT_SETTINGS["whatsapp_templates"],
            **doc["whatsapp_templates"],
        }
    return _sync_webinar_schedule_fields(merged)


async def _append_activity(
    lead_id: str,
    event_type: str,
    message: str,
    *,
    actor: str = "system",
    meta: Optional[Dict[str, Any]] = None,
) -> None:
    entry = {
        "id": str(uuid.uuid4()),
        "event_type": event_type,
        "message": message,
        "actor": actor,
        "meta": meta or {},
        "timestamp": _now_iso(),
    }
    await db.edupreneur_leads.update_one(
        {"id": lead_id},
        {"$push": {"activity_history": {"$each": [entry], "$slice": -200}}, "$set": {"updated_at": entry["timestamp"]}},
    )
    await db.edupreneur_activity_logs.insert_one({"lead_id": lead_id, **entry})


def _format_webinar_schedule_label(settings: dict) -> str:
    w_date = (settings.get("webinar_date") or "").strip()
    w_time = (settings.get("webinar_time") or "").strip()
    if not w_date and not w_time:
        return ""
    parts = []
    if w_date:
        try:
            parts.append(datetime.strptime(w_date, "%Y-%m-%d").strftime("%d %b %Y"))
        except Exception:
            parts.append(w_date)
    if w_time:
        try:
            parts.append(datetime.strptime(w_time[:5], "%H:%M").strftime("%I:%M %p IST").lstrip("0"))
        except Exception:
            parts.append(f"{w_time} IST")
    return " · ".join(parts)


def _render_whatsapp_copy(event_key: str, lead: dict, settings: dict, extra: Optional[dict] = None) -> str:
    extra = extra or {}
    fn = _first_name(lead.get("name", ""))
    lp_url = settings.get("landing_page_url") or "https://oll.co/edupreneur"
    join_link = extra.get("join_link") or settings.get("webinar_join_link") or lead.get("seminar_join_link") or ""
    pay_link = extra.get("payment_link") or ""
    assess_link = extra.get("assessment_link") or ""
    sem_fee = int(float(settings.get("seminar_fee", 49) or 49))
    paid_amt = int(float(lead.get("seminar_amount") or sem_fee))
    sched_label = _format_webinar_schedule_label(settings)
    sched_text = f" ({sched_label})" if sched_label else ""
    templates = {
        "welcome": (
            f"Hi {fn}!\n\n"
            "Thank you for showing interest in becoming an OLL Edupreneur.\n\n"
            "OLL is inviting educators and school professionals to explore the opportunity of building their own education business.\n\n"
            "We'd love to understand your background and school connections.\n\n"
            f"Meanwhile, discover the opportunity here: {lp_url}\n\n"
            "– Team OLL"
        ),
        "followup_1d": f"Hi {fn}, checking in from Team OLL! Have you explored our Edupreneur playbook and ₹{sem_fee} launch webinar{sched_text} details yet? Book your seat here: {lp_url}",
        "followup_3d": f"Hi {fn}, schools across India are adopting Future Skills (ICT, Coding, AI & Robotics). Join our upcoming OLL Edupreneur Launch Webinar (₹{sem_fee}){sched_text} to see how the partner model works: {lp_url}",
        "followup_5d": f"Hi {fn}, final reminder from Team OLL: reserve your spot for the practical OLL Edupreneur Launch Webinar{sched_text} here: {lp_url}. Reply STOP if you'd prefer not to receive updates.",
        "seminar_confirmed": f"Hi {fn}! Your ₹{paid_amt} registration for the OLL Edupreneur Launch Webinar{sched_text} is confirmed (Txn: {lead.get('seminar_transaction_id', 'verified')}). Join link: {join_link}",
        "seminar_reminder_24h": f"Hi {fn}, reminder: your OLL Edupreneur Launch Webinar{sched_text} is in 24 hours. Webinar joining link: {join_link}",
        "seminar_reminder_1h": f"Hi {fn}, your OLL Edupreneur Launch Webinar{sched_text} starts in 1 hour! Joining link: {join_link}",
        "seminar_reminder_10m": f"Hi {fn}, we start in 10 minutes! Please join the OLL Edupreneur Launch Webinar{sched_text} here: {join_link}",
        "post_seminar_assessment": f"Thank you for attending the OLL Edupreneur Launch Webinar, {fn}! Please complete the short post-webinar assessment here: {assess_link}",
        "onboarding_selected": f"Congratulations {fn}! Your application has been selected to proceed to OLL Edupreneur onboarding. Please review terms & complete your ₹{extra.get('amount', 5000)} onboarding payment here: {pay_link}",
        "onboarding_reminder": f"Hi {fn}, friendly reminder to complete your OLL Edupreneur ₹{extra.get('amount', 5000)} onboarding step here: {pay_link}",
        "onboarding_welcome": f"Welcome to the OLL Edupreneur Network, {fn}! Your ₹{lead.get('onboarding_amount', 5000)} payment is confirmed. Your Edupreneur Academy & training onboarding is now underway.",
        "activated_welcome": f"Congratulations {fn}! Your OLL Edupreneur account is now ACTIVE. Log in to your Partner Dashboard to manage Future Skills school leads & brochures: {extra.get('portal_url', '')}",
        "engagement_nudge": extra.get("custom_message") or f"Hi {fn}, stay active with OLL Edupreneur Network! Check your Academy & school pipeline for new updates.",
    }
    return templates.get(event_key, f"Hi {fn}, update from OLL Edupreneur Team.")


async def _dispatch_whatsapp(
    lead: dict,
    event_key: str,
    *,
    settings: Optional[dict] = None,
    extra: Optional[dict] = None,
    actor: str = "automation",
) -> Dict[str, Any]:
    """Send WhatsApp (AiSensy when configured) respecting consent & opt-out, and always log delivery state."""
    settings = settings or await _get_settings()
    if lead.get("whatsapp_opt_out"):
        await _append_activity(lead["id"], "whatsapp_skipped", f"Skipped {event_key} (opted out)", actor=actor)
        return {"sent": False, "skipped": "opt_out"}
    if lead.get("consent_whatsapp") is False:
        await _append_activity(lead["id"], "whatsapp_skipped", f"Skipped {event_key} (no WhatsApp consent)", actor=actor)
        return {"sent": False, "skipped": "no_consent"}

    phone = _norm_phone(lead.get("whatsapp") or lead.get("phone") or "")
    if len(phone) != 10:
        await _append_activity(lead["id"], "whatsapp_skipped", f"Skipped {event_key} (invalid phone)", actor=actor)
        return {"sent": False, "skipped": "invalid_phone"}

    body_text = _render_whatsapp_copy(event_key, lead, settings, extra=extra)
    aisensy_key = os.environ.get("AISENSY_API_KEY", "")
    campaign_name = (settings.get("whatsapp_templates") or {}).get(event_key) or f"edupreneur_{event_key}"

    delivered_via = "logged_queue"
    provider_status = "queued_for_template"
    if aisensy_key:
        try:
            payload = {
                "apiKey": aisensy_key,
                "campaignName": campaign_name,
                "destination": f"91{phone}",
                "userName": lead.get("name") or "Edupreneur",
                "templateParams": [
                    _first_name(lead.get("name", "")),
                    (extra or {}).get("join_link")
                    or (extra or {}).get("payment_link")
                    or (extra or {}).get("assessment_link")
                    or settings.get("landing_page_url")
                    or "https://oll.co/edupreneur",
                ],
                "source": "oll-edupreneur-crm",
            }
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post("https://backend.aisensy.com/campaign/t1/api/v2", json=payload)
                if resp.status_code in (200, 201, 202):
                    delivered_via = "aisensy"
                    provider_status = "sent"
                else:
                    provider_status = f"aisensy_{resp.status_code}"
        except Exception as exc:
            logger.warning("AiSensy dispatch error (%s): %s", event_key, exc)
            provider_status = f"error:{exc}"

    msg_doc = {
        "id": str(uuid.uuid4()),
        "lead_id": lead["id"],
        "phone": f"91{phone}",
        "event_key": event_key,
        "campaign_name": campaign_name,
        "message": body_text,
        "delivered_via": delivered_via,
        "provider_status": provider_status,
        "sent_at": _now_iso(),
    }
    await db.edupreneur_whatsapp_logs.insert_one(msg_doc)
    await _append_activity(
        lead["id"],
        f"whatsapp_{event_key}",
        f"WhatsApp [{event_key}] ({provider_status}): {body_text[:120]}",
        actor=actor,
        meta={"campaign_name": campaign_name, "provider_status": provider_status},
    )
    return {"sent": True, "provider_status": provider_status, "message": body_text}


async def _send_email(to_email: str, subject: str, html_body: str) -> bool:
    if not to_email or "@" not in to_email:
        return False
    if not await ensure_resend_api_key():
        return False
    try:
        await asyncio.to_thread(
            resend.Emails.send,
            {"from": SENDER_EMAIL, "to": [to_email], "subject": subject, "html": html_body},
        )
        return True
    except Exception as exc:
        logger.warning("Edupreneur email error to %s: %s", to_email, exc)
        return False


async def _pick_assignee(settings: dict) -> Dict[str, str]:
    """Pick default assignee from settings or round-robin active admin/manager team user."""
    default_email = (settings.get("default_assignee_email") or "").strip().lower()
    if default_email:
        u = await db.team_users.find_one({"email": default_email, "is_active": {"$ne": False}}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if u:
            return {"id": u["id"], "name": u.get("name") or u["email"], "email": u["email"]}

    candidates = await db.team_users.find(
        {"is_active": {"$ne": False}, "role": {"$in": ["admin", "super_admin", "growth_partner_manager", "team_member"]}},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "permissions": 1, "role": 1},
    ).to_list(200)
    eligible = [
        c for c in candidates
        if (c.get("role") in ("admin", "super_admin", "growth_partner_manager") or "edupreneur_crm" in (c.get("permissions") or []))
    ]
    if not eligible:
        eligible = candidates[:1]
    if not eligible:
        return {"id": "", "name": "OLL Team", "email": ""}
    total = await db.edupreneur_leads.count_documents({})
    chosen = eligible[total % len(eligible)]
    return {"id": chosen["id"], "name": chosen.get("name") or chosen["email"], "email": chosen.get("email", "")}


async def _ingest_edupreneur_lead(payload: Dict[str, Any], *, actor: str = "public_form") -> Dict[str, Any]:
    """Create or deduplicate an Edupreneur lead by 10-digit normalized mobile number."""
    settings = await _get_settings()
    phone_raw = payload.get("phone") or payload.get("mobile") or ""
    phone_norm = _norm_phone(phone_raw)
    if len(phone_norm) != 10:
        raise HTTPException(status_code=400, detail="Valid 10-digit mobile number is required")

    now_iso = _now_iso()
    existing = await db.edupreneur_leads.find_one({"phone_normalized": phone_norm}, {"_id": 0})
    if existing:
        updates = {"updated_at": now_iso}
        for k in ("email", "city", "state", "profession", "organisation", "campaign", "ad_set", "ad_name"):
            val = (payload.get(k) or "").strip() if isinstance(payload.get(k), str) else payload.get(k)
            if val and not existing.get(k):
                updates[k] = val
        if not existing.get("seminar_paid_at"):
            updates["seminar_amount"] = settings.get("seminar_fee", 49)
            updates["seminar_join_link"] = settings.get("webinar_join_link", "")
        await db.edupreneur_leads.update_one({"id": existing["id"]}, {"$set": updates})
        await _append_activity(
            existing["id"],
            "duplicate_submission_prevented",
            f"Duplicate lead attempt prevented for mobile {phone_norm} (source: {payload.get('source', actor)})",
            actor=actor,
            meta={"source": payload.get("source", actor), "campaign": payload.get("campaign", "")},
        )
        refreshed = await db.edupreneur_leads.find_one({"id": existing["id"]}, {"_id": 0})
        return {"lead": refreshed, "duplicate": True}

    assignee = await _pick_assignee(settings)
    if payload.get("assigned_to"):
        u = await db.team_users.find_one({"id": payload["assigned_to"]}, {"_id": 0, "id": 1, "name": 1})
        if u:
            assignee = {"id": u["id"], "name": u.get("name", ""), "email": ""}

    lead_id = str(uuid.uuid4())
    payment_token = secrets.token_urlsafe(12)
    onboarding_token = secrets.token_urlsafe(12)
    assessment_token = secrets.token_urlsafe(12)

    lead_doc: Dict[str, Any] = {
        "id": lead_id,
        "name": (payload.get("name") or payload.get("full_name") or "").strip() or "Prospective Edupreneur",
        "phone": phone_norm,
        "phone_normalized": phone_norm,
        "whatsapp": _norm_phone(payload.get("whatsapp") or phone_norm) or phone_norm,
        "email": (payload.get("email") or "").strip().lower(),
        "city": (payload.get("city") or "").strip(),
        "state": (payload.get("state") or "").strip(),
        "profession": (payload.get("profession") or payload.get("current_role") or "").strip(),
        "organisation": (payload.get("organisation") or "").strip(),
        "years_of_experience": payload.get("years_of_experience") or "",
        "applicant_category": (payload.get("applicant_category") or "").strip(),
        # Network & Playbook Screening Fields
        "schools_connected": payload.get("schools_connected") or "",
        "decision_makers_accessible": payload.get("decision_makers_accessible") or "",
        "school_boards": payload.get("school_boards") or "",
        "territory": (payload.get("territory") or payload.get("city") or "").strip(),
        "willing_to_visit_schools": bool(payload.get("willing_to_visit_schools", True)),
        "weekly_availability": payload.get("weekly_availability") or "",
        "comfort_with_demos": bool(payload.get("comfort_with_demos", True)),
        "investment_readiness": bool(payload.get("investment_readiness", True)),
        "currently_school_employed": bool(payload.get("currently_school_employed", False)),
        "outside_activity_permitted": bool(payload.get("outside_activity_permitted", True)),
        "book_portfolio": payload.get("book_portfolio") or "",
        # Source & Meta Ads Attribution
        "source": (payload.get("source") or "landing_page").strip(),
        "campaign": (payload.get("campaign") or payload.get("campaign_name") or "").strip(),
        "ad_set": (payload.get("ad_set") or payload.get("adset_name") or "").strip(),
        "ad_name": (payload.get("ad_name") or "").strip(),
        "meta_leadgen_id": (payload.get("meta_leadgen_id") or "").strip(),
        # Consent & Opt-out
        "consent_whatsapp": bool(payload.get("consent_whatsapp", True)),
        "consent_terms": bool(payload.get("consent_terms", True)),
        "whatsapp_opt_out": False,
        # Pipeline & Assignment
        "stage": "new_lead",
        "screening_category": (payload.get("screening_category") or "").strip(),  # ready | interested | nurture | not_suitable
        "shortlisted": bool(payload.get("shortlisted", False)),
        "assigned_to": assignee["id"],
        "assigned_to_name": assignee["name"],
        # Follow-ups
        "followup_1d_sent": False,
        "followup_3d_sent": False,
        "followup_5d_sent": False,
        "lead_followups_stopped": False,
        # Seminar Payment & Attendance
        "seminar_payment_token": payment_token,
        "seminar_amount": settings.get("seminar_fee", 49),
        "seminar_order_id": "",
        "seminar_transaction_id": "",
        "seminar_paid_at": "",
        "seminar_join_link": settings.get("webinar_join_link", ""),
        "seminar_reminder_24h_sent": False,
        "seminar_reminder_1h_sent": False,
        "seminar_reminder_10m_sent": False,
        "attendance_status": "pending",  # pending | attended | no_show
        "attendance_duration_mins": 0,
        # Post-Seminar Assessment & Selection
        "assessment_token": assessment_token,
        "assessment_submitted": False,
        "assessment_answers": {},
        "assessment_score_post_webinar": None,
        "selection_status": "pending",  # pending | selected | not_selected
        "selection_notes": "",
        # ₹5,000 Onboarding Payment
        "onboarding_payment_token": onboarding_token,
        "onboarding_amount": settings.get("onboarding_fee", 5000),
        "onboarding_payment_requested_at": "",
        "onboarding_order_id": "",
        "onboarding_transaction_id": "",
        "onboarding_paid_at": "",
        "onboarding_reminder_6h_sent": False,
        "onboarding_reminder_24h_sent": False,
        "onboarding_call_48h_created": False,
        "agreement_signed": False,
        "kit_dispatched": False,
        # 7 LMS & Activation Tracking Fields (strictly enforced)
        "lms_account_created": False,
        "lms_username": "",
        "login_credentials_sent": False,
        "training_started": False,
        "modules_completed": 0,
        "completed_modules": [],
        "assessment_score": 0,
        "sales_training_completed": False,
        "activation_approved": False,
        "activation_approved_by": "",
        "activation_approved_at": "",
        # Partner CRM Account & Engagement
        "partner_user_id": "",
        "partner_email": "",
        "last_login_at": "",
        "activated_at": "",
        "engagement_flags": {},
        "lost_reason": "",
        "notes": (payload.get("notes") or "").strip(),
        "activity_history": [],
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    await db.edupreneur_leads.insert_one(lead_doc)
    lead_doc.pop("_id", None)

    await _append_activity(
        lead_id,
        "lead_created",
        f"Edupreneur lead created via {lead_doc['source']} (Assigned to {assignee['name'] or 'OLL Team'})",
        actor=actor,
        meta={"campaign": lead_doc["campaign"], "ad_set": lead_doc["ad_set"], "ad_name": lead_doc["ad_name"]},
    )

    # Automation 2: Welcome WhatsApp + Payment link info
    wa_res = await _dispatch_whatsapp(lead_doc, "welcome", settings=settings, actor="automation_1")
    if lead_doc["email"]:
        frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
        seminar_url = f"{frontend_base}/edupreneur/pay/seminar/{payment_token}"
        await _send_email(
            lead_doc["email"],
            "Welcome to OLL Edupreneur — Build Your Own Education Business",
            f"<p>Hi {_first_name(lead_doc['name'])},</p>"
            "<p>Thank you for your interest in becoming an <strong>OLL Edupreneur</strong>.</p>"
            f"<p><a href='{settings.get('landing_page_url')}'>Explore the Edupreneur Playbook</a> &nbsp;|&nbsp; "
            f"<a href='{seminar_url}'>Register for ₹{lead_doc['seminar_amount']} Launch Webinar</a></p>"
            "<p>– Team OLL</p>",
        )
    refreshed = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    return {"lead": refreshed, "duplicate": False, "whatsapp": wa_res}


async def _mark_seminar_paid(
    lead: dict,
    *,
    transaction_id: str,
    amount: float,
    order_id: str = "",
    actor: str = "payment_webhook",
) -> dict:
    settings = await _get_settings()
    now_iso = _now_iso()
    join_link = settings.get("webinar_join_link") or lead.get("seminar_join_link") or ""
    sched_label = _format_webinar_schedule_label(settings)
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {
            "stage": "seminar_paid",
            "seminar_transaction_id": transaction_id,
            "seminar_order_id": order_id or lead.get("seminar_order_id", ""),
            "seminar_amount": float(amount),
            "seminar_paid_at": now_iso,
            "seminar_join_link": join_link,
            "lead_followups_stopped": True,
            "updated_at": now_iso,
        }},
    )
    updated = await db.edupreneur_leads.find_one({"id": lead["id"]}, {"_id": 0})
    await _append_activity(
        lead["id"],
        "seminar_paid",
        f"Webinar payment ₹{int(amount)} verified (Txn: {transaction_id}). Lead follow-ups stopped.",
        actor=actor,
        meta={"amount": float(amount), "transaction_id": transaction_id, "order_id": order_id},
    )
    await _dispatch_whatsapp(updated, "seminar_confirmed", settings=settings, extra={"join_link": join_link}, actor="automation_3")
    if updated.get("email"):
        sched_html = f"<p><strong>Schedule:</strong> {sched_label}</p>" if sched_label else ""
        await _send_email(
            updated["email"],
            "Confirmed: OLL Edupreneur Launch Webinar",
            f"<p>Hi {_first_name(updated['name'])},</p>"
            f"<p>Your ₹{int(amount)} webinar payment (Txn: <code>{transaction_id}</code>) is confirmed.</p>"
            f"{sched_html}"
            f"<p><strong>Joining Link:</strong> <a href='{join_link}'>{join_link}</a></p>",
        )
    return updated


async def _provision_lms_internal(lead: dict, settings: dict, *, actor: str = "automation_5") -> dict:
    """Provision Edupreneur LMS / Academy access (calls external LMS if configured, always activates built-in Academy)."""
    username = lead.get("lms_username") or f"oll_edu_{lead.get('phone_normalized') or lead['id'][:6]}"
    external_synced = False
    lms_base = os.environ.get("LMS_BASE_URL", "").rstrip("/")
    lms_key = os.environ.get("LMS_API_KEY", "")
    if lms_base and lms_key:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    f"{lms_base}/external/edupreneurs",
                    headers={"X-API-Key": lms_key, "Content-Type": "application/json"},
                    json={"name": lead["name"], "email": lead.get("email"), "phone": lead.get("phone"), "username": username, "course": "edupreneur_sales_training"},
                )
                external_synced = resp.status_code in (200, 201, 202)
        except Exception as exc:
            logger.info("External LMS provision fallback to internal Academy for %s: %s", lead["id"], exc)

    now_iso = _now_iso()
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {
            "lms_account_created": True,
            "lms_username": username,
            "login_credentials_sent": True,
            "updated_at": now_iso,
        }},
    )
    await _append_activity(
        lead["id"],
        "lms_provisioned",
        f"Edupreneur Academy / LMS account created ({username}) & enrolled in 12 Sales Training modules (external_lms={external_synced}).",
        actor=actor,
    )
    return await db.edupreneur_leads.find_one({"id": lead["id"]}, {"_id": 0})


async def _mark_onboarding_paid(
    lead: dict,
    *,
    transaction_id: str,
    amount: float,
    order_id: str = "",
    actor: str = "payment_webhook",
) -> dict:
    settings = await _get_settings()
    now_iso = _now_iso()
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {
            "stage": "converted",
            "onboarding_transaction_id": transaction_id,
            "onboarding_order_id": order_id or lead.get("onboarding_order_id", ""),
            "onboarding_amount": float(amount),
            "onboarding_paid_at": now_iso,
            "updated_at": now_iso,
        }},
    )
    updated = await db.edupreneur_leads.find_one({"id": lead["id"]}, {"_id": 0})
    await _append_activity(
        lead["id"],
        "onboarding_paid",
        f"Onboarding payment ₹{int(amount)} verified (Txn: {transaction_id}). Stage updated to Converted (Onboarding).",
        actor=actor,
        meta={"amount": float(amount), "transaction_id": transaction_id, "order_id": order_id},
    )
    # Automation 5: Automatically create LMS account & enrol in Sales Training (does NOT auto-activate!)
    updated = await _provision_lms_internal(updated, settings, actor="automation_5")
    await _dispatch_whatsapp(updated, "onboarding_welcome", settings=settings, actor="automation_4")
    return updated


async def _provision_partner_account(lead: dict, *, actor_email: str) -> Dict[str, Any]:
    """Create or activate restricted Edupreneur Partner login (`role='edupreneur_partner'`) in `db.team_users`."""
    email = (lead.get("email") or "").strip().lower() or f"edupreneur.{lead['phone_normalized']}@partner.oll.co"
    temp_password = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(10))
    pw_hash = bcrypt.hashpw(temp_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    now_iso = _now_iso()

    existing = await db.team_users.find_one({"email": email}, {"_id": 0})
    if existing:
        partner_user_id = existing["id"]
        await db.team_users.update_one(
            {"id": partner_user_id},
            {"$set": {
                "name": lead["name"],
                "phone": lead.get("phone", ""),
                "role": "edupreneur_partner",
                "role_name": "Edupreneur Partner",
                "user_type": "edupreneur_partner",
                "permissions": ["edupreneur_partner"],
                "edupreneur_lead_id": lead["id"],
                "is_active": True,
                "deactivated": False,
                "updated_at": now_iso,
            }},
        )
        password_note = "(existing password retained — reset via Users & Roles if needed)"
        returned_password = ""
    else:
        partner_user_id = str(uuid.uuid4())
        username = f"edu_{lead['phone_normalized']}"
        await db.team_users.insert_one({
            "id": partner_user_id,
            "email": email,
            "name": lead["name"],
            "phone": lead.get("phone", ""),
            "username": username,
            "password_hash": pw_hash,
            "role": "edupreneur_partner",
            "role_name": "Edupreneur Partner",
            "user_type": "edupreneur_partner",
            "permissions": ["edupreneur_partner"],
            "edupreneur_lead_id": lead["id"],
            "city": lead.get("city", ""),
            "is_active": True,
            "created_by": actor_email,
            "created_at": now_iso,
            "updated_at": now_iso,
        })
        password_note = temp_password
        returned_password = temp_password

    return {
        "partner_user_id": partner_user_id,
        "partner_email": email,
        "temp_password": returned_password,
        "password_note": password_note,
    }


# ── Pydantic Request Schemas ─────────────────────────────────────────────────

class PublicEdupreneurApplyRequest(BaseModel):
    name: str
    phone: str
    whatsapp: Optional[str] = ""
    email: Optional[str] = ""
    city: Optional[str] = ""
    state: Optional[str] = ""
    profession: Optional[str] = ""
    organisation: Optional[str] = ""
    years_of_experience: Optional[str] = ""
    applicant_category: Optional[str] = ""
    schools_connected: Optional[str] = ""
    decision_makers_accessible: Optional[str] = ""
    school_boards: Optional[str] = ""
    territory: Optional[str] = ""
    willing_to_visit_schools: bool = True
    weekly_availability: Optional[str] = ""
    comfort_with_demos: bool = True
    investment_readiness: bool = True
    currently_school_employed: bool = False
    outside_activity_permitted: bool = True
    book_portfolio: Optional[str] = ""
    consent_whatsapp: bool = True
    consent_terms: bool = True
    source: Optional[str] = "landing_page"
    campaign: Optional[str] = ""
    ad_set: Optional[str] = ""
    ad_name: Optional[str] = ""


class CreateLeadRequest(BaseModel):
    name: str
    phone: str
    whatsapp: Optional[str] = ""
    email: Optional[str] = ""
    city: Optional[str] = ""
    state: Optional[str] = ""
    profession: Optional[str] = ""
    organisation: Optional[str] = ""
    applicant_category: Optional[str] = ""
    schools_connected: Optional[str] = ""
    decision_makers_accessible: Optional[str] = ""
    school_boards: Optional[str] = ""
    territory: Optional[str] = ""
    source: str = "manual"
    campaign: Optional[str] = ""
    ad_set: Optional[str] = ""
    ad_name: Optional[str] = ""
    assigned_to: Optional[str] = ""
    screening_category: Optional[str] = ""
    notes: Optional[str] = ""


class UpdateLeadRequest(BaseModel):
    stage: Optional[str] = None
    assigned_to: Optional[str] = None
    screening_category: Optional[str] = None
    shortlisted: Optional[bool] = None
    notes: Optional[str] = None
    lost_reason: Optional[str] = None
    agreement_signed: Optional[bool] = None
    kit_dispatched: Optional[bool] = None
    whatsapp_opt_out: Optional[bool] = None
    city: Optional[str] = None
    territory: Optional[str] = None


class AttendanceUpdateRequest(BaseModel):
    attendance_status: str  # attended | no_show | pending
    attendance_duration_mins: Optional[int] = 0
    notes: Optional[str] = ""


class SelectionRequest(BaseModel):
    selection_status: str  # selected | not_selected | pending
    selection_notes: Optional[str] = ""
    onboarding_amount: Optional[float] = None
    send_payment_link: bool = True


class LmsSyncRequest(BaseModel):
    lms_account_created: Optional[bool] = None
    login_credentials_sent: Optional[bool] = None
    training_started: Optional[bool] = None
    modules_completed: Optional[int] = None
    completed_modules: Optional[List[int]] = None
    assessment_score: Optional[float] = None
    sales_training_completed: Optional[bool] = None


class ManualPaymentRecordRequest(BaseModel):
    kind: str  # seminar | onboarding
    transaction_id: str
    amount: Optional[float] = None


class AssessmentSubmitRequest(BaseModel):
    answers: Dict[str, Any] = Field(default_factory=dict)
    score: Optional[float] = None


class PartnerSchoolLeadCreate(BaseModel):
    school_name: str
    contact_name: str
    phone: str
    email: Optional[str] = ""
    location: str = ""
    state: Optional[str] = ""
    board: Optional[str] = "CBSE"
    student_count: Optional[str] = ""
    segment: str = "fs_primary_1_5"  # fs_primary_1_5 | fs_secondary_6_8
    status: str = "new"
    quoted_price: Optional[float] = None
    notes: Optional[str] = ""
    meeting_date: Optional[str] = None
    meeting_time: Optional[str] = None


class PartnerSchoolLeadUpdate(BaseModel):
    status: Optional[str] = None
    meeting_date: Optional[str] = None
    meeting_time: Optional[str] = None
    demo_completed: Optional[bool] = None
    proposal_submitted: Optional[bool] = None
    quoted_price: Optional[float] = None
    conversion_amount: Optional[float] = None
    students_enrolled: Optional[int] = None
    collected_amount: Optional[float] = None
    notes: Optional[str] = None


class SettingsUpdateRequest(BaseModel):
    landing_page_url: Optional[str] = None
    seminar_fee: Optional[float] = None
    onboarding_fee: Optional[float] = None
    passing_score_pct: Optional[float] = None
    webinar_title: Optional[str] = None
    webinar_join_link: Optional[str] = None
    webinar_date: Optional[str] = None
    webinar_time: Optional[str] = None
    webinar_scheduled_at: Optional[str] = None
    support_contact_name: Optional[str] = None
    support_contact_phone: Optional[str] = None
    support_contact_email: Optional[str] = None
    edupreneur_whatsapp_group_link: Optional[str] = None
    future_skills_brochure_url: Optional[str] = None
    future_skills_presentation_url: Optional[str] = None
    meta_verify_token: Optional[str] = None
    meta_access_token: Optional[str] = None
    default_assignee_email: Optional[str] = None


# ── Public Landing / Workshop / Payment / Meta Webhook Endpoints ─────────────

@router.get("/public/config")
async def get_public_edupreneur_config():
    """Public data for the Edupreneur landing page (fees, commercial rates, webinar schedule & info)."""
    settings = await _get_settings()
    return {
        "seminar_fee": settings.get("seminar_fee", 49),
        "onboarding_fee": settings.get("onboarding_fee", 5000),
        "webinar_title": settings.get("webinar_title"),
        "webinar_date": settings.get("webinar_date", ""),
        "webinar_time": settings.get("webinar_time", ""),
        "webinar_scheduled_at": settings.get("webinar_scheduled_at", ""),
        "webinar_link_configured": bool((settings.get("webinar_join_link") or "").strip()),
        "commercial_model": FUTURE_SKILLS_CATALOG,
        "academy_modules": ACADEMY_MODULES,
    }


@router.post("/public/apply")
async def public_apply_edupreneur(data: PublicEdupreneurApplyRequest):
    """Landing page application submission -> deduplicates by mobile, assigns owner, triggers Welcome WhatsApp."""
    if not data.consent_terms:
        raise HTTPException(status_code=400, detail="Please acknowledge the independent partner disclosure and terms")
    res = await _ingest_edupreneur_lead(data.model_dump(), actor="landing_page")
    lead = res["lead"]
    settings = await _get_settings()
    paid = bool(lead.get("seminar_paid_at"))
    return {
        "success": True,
        "duplicate": res["duplicate"],
        "lead_id": lead["id"],
        "stage": lead["stage"],
        "seminar_paid": paid,
        "seminar_payment_token": lead.get("seminar_payment_token"),
        "seminar_fee": lead.get("seminar_amount") if paid else settings.get("seminar_fee", 49),
        "webinar_date": settings.get("webinar_date", ""),
        "webinar_time": settings.get("webinar_time", ""),
        "webinar_scheduled_at": settings.get("webinar_scheduled_at", ""),
        "webinar_join_link": (settings.get("webinar_join_link") or lead.get("seminar_join_link") or "") if paid else "",
    }


@router.post("/public/opt-out")
async def public_whatsapp_opt_out(phone: str = Query(...)):
    """Respect WhatsApp opt-out requests."""
    norm = _norm_phone(phone)
    lead = await db.edupreneur_leads.find_one({"phone_normalized": norm}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {"whatsapp_opt_out": True, "consent_whatsapp": False, "updated_at": _now_iso()}},
    )
    await _append_activity(lead["id"], "whatsapp_opt_out", "Candidate opted out of WhatsApp communications", actor="public")
    return {"opted_out": True}


@router.get("/public/payment-info/{kind}/{token}")
async def get_public_payment_info(kind: str, token: str):
    if kind not in ("seminar", "onboarding"):
        raise HTTPException(status_code=400, detail="Invalid payment kind")
    field = "seminar_payment_token" if kind == "seminar" else "onboarding_payment_token"
    lead = await db.edupreneur_leads.find_one({field: token}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Payment link not found")
    settings = await _get_settings()
    paid = bool(lead.get("seminar_paid_at")) if kind == "seminar" else bool(lead.get("onboarding_paid_at"))
    if kind == "seminar":
        amount = lead.get("seminar_amount", settings.get("seminar_fee", 49)) if paid else settings.get("seminar_fee", 49)
    else:
        amount = lead.get("onboarding_amount", settings.get("onboarding_fee", 5000))
    return {
        "kind": kind,
        "lead_id": lead["id"],
        "name": lead["name"],
        "phone": lead.get("phone", ""),
        "email": lead.get("email", ""),
        "amount": float(amount),
        "already_paid": paid,
        "transaction_id": lead.get("seminar_transaction_id") if kind == "seminar" else lead.get("onboarding_transaction_id"),
        "webinar_title": settings.get("webinar_title"),
        "webinar_date": settings.get("webinar_date", ""),
        "webinar_time": settings.get("webinar_time", ""),
        "webinar_scheduled_at": settings.get("webinar_scheduled_at", ""),
        "webinar_join_link": (settings.get("webinar_join_link") or lead.get("seminar_join_link")) if paid else "",
        "selection_status": lead.get("selection_status"),
    }


@router.post("/public/create-payment-session/{kind}/{token}")
async def create_edupreneur_payment_session(kind: str, token: str):
    """Create a Cashfree Drop-in session for ₹49 Webinar or ₹5,000 Onboarding payment."""
    if kind not in ("seminar", "onboarding"):
        raise HTTPException(status_code=400, detail="Invalid payment kind")
    field = "seminar_payment_token" if kind == "seminar" else "onboarding_payment_token"
    lead = await db.edupreneur_leads.find_one({field: token}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    if kind == "onboarding" and lead.get("selection_status") != "selected":
        raise HTTPException(status_code=403, detail="Only selected candidates can access the onboarding payment")

    settings = await _get_settings()
    amount = float(settings.get("seminar_fee", 49) if kind == "seminar" else lead.get("onboarding_amount", settings.get("onboarding_fee", 5000)))
    order_id = f"OLL-EDU-{'SEM' if kind == 'seminar' else 'ONB'}-{lead['id'][:8]}-{int(time.time())}"

    cf_app_id = os.getenv("CASHFREE_APP_ID", "")
    cf_secret = os.getenv("CASHFREE_SECRET_KEY", "")
    if not cf_app_id or not cf_secret:
        raise HTTPException(status_code=503, detail="Cashfree payment gateway credentials not configured")

    from .payments import CASHFREE_API_VERSION, CASHFREE_ENVIRONMENT, CashfreeCustomerDetails, CreateOrderRequest, OrderMeta, get_cashfree_client

    frontend_url = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
    backend_url = os.getenv("REACT_APP_BACKEND_URL", frontend_url).rstrip("/")
    name_clean = (lead.get("name") or "Edupreneur").strip()
    if len(name_clean) < 3:
        name_clean = name_clean.ljust(3, " ")

    req = CreateOrderRequest(
        order_id=order_id,
        order_amount=amount,
        order_currency="INR",
        customer_details=CashfreeCustomerDetails(
            customer_id=lead["id"],
            customer_name=name_clean,
            customer_email=lead.get("email") or f"{lead['id'][:8]}@oll.co",
            customer_phone=_norm_phone(lead.get("phone", "")) or "9999999999",
        ),
        order_meta=OrderMeta(
            return_url=f"{frontend_url}/edupreneur/pay/{kind}/{token}?order_id={order_id}",
            notify_url=f"{backend_url}/api/edupreneur-crm/payments/webhook",
        ),
        order_note=f"OLL Edupreneur {kind.title()} Payment",
    )
    api_resp = await asyncio.to_thread(get_cashfree_client().PGCreateOrder, CASHFREE_API_VERSION, req, None, None)
    session_id = getattr(getattr(api_resp, "data", None), "payment_session_id", None)
    if not session_id:
        raise HTTPException(status_code=502, detail="Failed to create Cashfree payment session")

    await db.edupreneur_payments.insert_one({
        "id": str(uuid.uuid4()),
        "order_id": order_id,
        "lead_id": lead["id"],
        "kind": kind,
        "token": token,
        "amount": amount,
        "status": "pending",
        "created_at": _now_iso(),
    })
    order_field = "seminar_order_id" if kind == "seminar" else "onboarding_order_id"
    await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {order_field: order_id, "updated_at": _now_iso()}})
    return {
        "success": True,
        "order_id": order_id,
        "payment_session_id": session_id,
        "amount": amount,
        "environment": CASHFREE_ENVIRONMENT.lower(),
    }


@router.post("/payments/verify/{order_id}")
async def verify_edupreneur_cashfree_order(order_id: str):
    """Verify a Cashfree order status and apply seminar/onboarding state transition."""
    pay_rec = await db.edupreneur_payments.find_one({"order_id": order_id}, {"_id": 0})
    if not pay_rec:
        raise HTTPException(status_code=404, detail="Edupreneur payment order not found")
    lead = await db.edupreneur_leads.find_one({"id": pay_rec["lead_id"]}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    if pay_rec.get("status") == "paid":
        return {"paid": True, "kind": pay_rec["kind"], "lead_stage": lead["stage"], "already_verified": True}

    from .payments import CASHFREE_API_VERSION, get_cashfree_client
    order_resp = await asyncio.to_thread(get_cashfree_client().PGFetchOrder, CASHFREE_API_VERSION, order_id, None)
    order_data = getattr(order_resp, "data", None)
    cf_status = getattr(order_data, "order_status", "")
    if cf_status != "PAID":
        return {"paid": False, "order_status": cf_status or "PENDING"}

    txn_id = str(getattr(order_data, "cf_order_id", "") or order_id)
    amount = float(getattr(order_data, "order_amount", pay_rec["amount"]))
    await db.edupreneur_payments.update_one(
        {"order_id": order_id},
        {"$set": {"status": "paid", "transaction_id": txn_id, "paid_at": _now_iso()}},
    )
    if pay_rec["kind"] == "seminar":
        updated = await _mark_seminar_paid(lead, transaction_id=txn_id, amount=amount, order_id=order_id, actor="cashfree_verify")
    else:
        updated = await _mark_onboarding_paid(lead, transaction_id=txn_id, amount=amount, order_id=order_id, actor="cashfree_verify")
    return {"paid": True, "kind": pay_rec["kind"], "lead_stage": updated["stage"], "transaction_id": txn_id}


@router.post("/payments/webhook")
async def edupreneur_cashfree_webhook(request: Request):
    """HMAC-verified Cashfree webhook for ₹49 Webinar and ₹5,000 Onboarding payments."""
    cf_secret = os.getenv("CASHFREE_SECRET_KEY", "")
    if not cf_secret:
        raise HTTPException(status_code=503, detail="CASHFREE_SECRET_KEY not configured")
    body = await request.body()
    body_str = body.decode("utf-8")
    timestamp = request.headers.get("x-webhook-timestamp", "")
    received_sig = request.headers.get("x-webhook-signature", "")
    if not timestamp or not received_sig:
        raise HTTPException(status_code=401, detail="Missing webhook signature")

    computed_sig = b64encode(
        hmac.new(cf_secret.encode("utf-8"), f"{timestamp}.{body_str}".encode("utf-8"), hashlib.sha256).digest()
    ).decode("utf-8")
    if not hmac.compare_digest(computed_sig, received_sig):
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    data = json.loads(body_str)
    order_data = (data.get("data") or {}).get("order") or {}
    payment_data = (data.get("data") or {}).get("payment") or {}
    order_id = order_data.get("order_id", "")
    payment_status = payment_data.get("payment_status") or order_data.get("order_status")
    if not order_id or payment_status not in ("SUCCESS", "PAID"):
        return {"received": True, "processed": False}

    pay_rec = await db.edupreneur_payments.find_one({"order_id": order_id}, {"_id": 0})
    if not pay_rec:
        return {"received": True, "processed": False, "reason": "unknown_order"}
    if pay_rec.get("status") == "paid":
        return {"received": True, "already_processed": True}

    lead = await db.edupreneur_leads.find_one({"id": pay_rec["lead_id"]}, {"_id": 0})
    if not lead:
        return {"received": True, "processed": False, "reason": "lead_not_found"}

    txn_id = str(payment_data.get("cf_payment_id") or order_id)
    amount = float(order_data.get("order_amount") or pay_rec["amount"])
    await db.edupreneur_payments.update_one(
        {"order_id": order_id},
        {"$set": {"status": "paid", "transaction_id": txn_id, "paid_at": _now_iso()}},
    )
    if pay_rec["kind"] == "seminar":
        await _mark_seminar_paid(lead, transaction_id=txn_id, amount=amount, order_id=order_id, actor="cashfree_webhook")
    else:
        await _mark_onboarding_paid(lead, transaction_id=txn_id, amount=amount, order_id=order_id, actor="cashfree_webhook")
    return {"received": True, "processed": True, "order_id": order_id}


@router.post("/public/assessment/{token}")
async def submit_post_webinar_assessment(token: str, data: AssessmentSubmitRequest):
    """Public post-webinar assessment submission by candidate."""
    lead = await db.edupreneur_leads.find_one({"assessment_token": token}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Assessment link not found")
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {
            "assessment_submitted": True,
            "assessment_answers": data.answers,
            "assessment_score_post_webinar": data.score,
            "updated_at": _now_iso(),
        }},
    )
    await _append_activity(lead["id"], "assessment_submitted", "Post-webinar assessment submitted by candidate", actor="candidate")
    return {"submitted": True, "lead_id": lead["id"]}


@router.get("/webhooks/meta-leads")
async def verify_meta_lead_webhook(request: Request):
    """Meta Lead Ads webhook verification challenge (hub.challenge)."""
    params = request.query_params
    mode = params.get("hub.mode")
    token = params.get("hub.verify_token")
    challenge = params.get("hub.challenge")
    settings = await _get_settings()
    if mode == "subscribe" and token and hmac.compare_digest(token, str(settings.get("meta_verify_token", ""))):
        from fastapi.responses import PlainTextResponse
        return PlainTextResponse(content=str(challenge or ""))
    raise HTTPException(status_code=403, detail="Meta verify token mismatch")


@router.post("/webhooks/meta-leads")
async def receive_meta_lead_webhook(request: Request):
    """Automation 1: Capture Meta Lead Ads (Instagram / Facebook) via Graph payload or direct webhook JSON."""
    body = await request.json()
    settings = await _get_settings()
    ingested: List[dict] = []

    # Case A: Standard Meta Graph webhook payload (`entry[].changes[].value`)
    if isinstance(body, dict) and isinstance(body.get("entry"), list):
        meta_token = settings.get("meta_access_token") or os.getenv("META_PAGE_ACCESS_TOKEN", "")
        for entry in body.get("entry", []):
            for change in entry.get("changes", []):
                val = change.get("value") or {}
                leadgen_id = val.get("leadgen_id")
                lead_fields: Dict[str, Any] = {
                    "source": val.get("platform") or "meta_ads",
                    "campaign": val.get("campaign_name") or str(val.get("campaign_id") or ""),
                    "ad_set": val.get("adset_name") or str(val.get("adgroup_id") or ""),
                    "ad_name": val.get("ad_name") or str(val.get("ad_id") or ""),
                    "meta_leadgen_id": str(leadgen_id or ""),
                    "name": val.get("full_name") or val.get("name") or "",
                    "phone": val.get("phone_number") or val.get("phone") or "",
                    "email": val.get("email") or "",
                    "city": val.get("city") or "",
                    "profession": val.get("profession") or val.get("job_title") or "",
                }
                if meta_token and leadgen_id and not lead_fields["phone"]:
                    try:
                        async with httpx.AsyncClient(timeout=10.0) as client:
                            r = await client.get(
                                f"https://graph.facebook.com/v20.0/{leadgen_id}",
                                params={"access_token": meta_token, "fields": "field_data,ad_name,adset_name,campaign_name,platform"},
                            )
                            if r.status_code == 200:
                                gdata = r.json()
                                lead_fields["campaign"] = gdata.get("campaign_name") or lead_fields["campaign"]
                                lead_fields["ad_set"] = gdata.get("adset_name") or lead_fields["ad_set"]
                                lead_fields["ad_name"] = gdata.get("ad_name") or lead_fields["ad_name"]
                                for fd in gdata.get("field_data", []):
                                    k = (fd.get("name") or "").lower()
                                    v = (fd.get("values") or [""])[0]
                                    if k in ("full_name", "name"):
                                        lead_fields["name"] = v
                                    elif "phone" in k or "mobile" in k:
                                        lead_fields["phone"] = v
                                    elif "email" in k:
                                        lead_fields["email"] = v
                                    elif "city" in k:
                                        lead_fields["city"] = v
                                    elif k in ("profession", "job_title", "occupation"):
                                        lead_fields["profession"] = v
                    except Exception as exc:
                        logger.warning("Meta Graph API fetch failed for %s: %s", leadgen_id, exc)
                if _norm_phone(lead_fields["phone"]):
                    ingested.append(await _ingest_edupreneur_lead(lead_fields, actor="meta_webhook"))
        return {"received": True, "count": len(ingested), "results": [{"id": x["lead"]["id"], "duplicate": x["duplicate"]} for x in ingested]}

    # Case B: Direct lead JSON (Make / Zapier / custom webhook bridge)
    lead_fields = {
        "name": body.get("name") or body.get("full_name") or "",
        "phone": body.get("phone") or body.get("phone_number") or body.get("mobile") or "",
        "email": body.get("email") or "",
        "city": body.get("city") or "",
        "profession": body.get("profession") or body.get("occupation") or "",
        "source": body.get("source") or body.get("platform") or "meta_ads",
        "campaign": body.get("campaign") or body.get("campaign_name") or "",
        "ad_set": body.get("ad_set") or body.get("adset_name") or "",
        "ad_name": body.get("ad_name") or "",
        "consent_whatsapp": body.get("consent_whatsapp", True),
    }
    res = await _ingest_edupreneur_lead(lead_fields, actor="meta_webhook")
    return {"received": True, "lead_id": res["lead"]["id"], "duplicate": res["duplicate"]}


# ── Admin CRM Pipeline & Management Endpoints ────────────────────────────────

@router.get("/leads")
async def list_edupreneur_leads(
    stage: Optional[str] = None,
    search: Optional[str] = None,
    selection_status: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    _require_crm_access(user)
    query: Dict[str, Any] = {}
    if stage and stage != "all":
        query["stage"] = stage
    if selection_status and selection_status != "all":
        query["selection_status"] = selection_status
    if search and search.strip():
        q = re.escape(search.strip())
        query["$or"] = [
            {"name": {"$regex": q, "$options": "i"}},
            {"phone": {"$regex": q, "$options": "i"}},
            {"email": {"$regex": q, "$options": "i"}},
            {"city": {"$regex": q, "$options": "i"}},
            {"campaign": {"$regex": q, "$options": "i"}},
        ]
    leads = await db.edupreneur_leads.find(query, {"_id": 0}).sort("created_at", -1).to_list(1000)

    all_stages = await db.edupreneur_leads.aggregate([
        {"$group": {"_id": "$stage", "count": {"$sum": 1}}},
    ]).to_list(20)
    counts = {s["value"]: 0 for s in PIPELINE_STAGES}
    for row in all_stages:
        if row.get("_id") in counts:
            counts[row["_id"]] = row["count"]
    counts["all"] = sum(counts.values())
    return {"leads": leads, "counts": counts, "stages": PIPELINE_STAGES}


@router.post("/leads")
async def create_edupreneur_lead_admin(data: CreateLeadRequest, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    res = await _ingest_edupreneur_lead(data.model_dump(), actor=user.get("name") or user.get("email") or "admin")
    return res


@router.get("/leads/{lead_id}")
async def get_edupreneur_lead_detail(lead_id: str, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Edupreneur lead not found")
    wa_logs = await db.edupreneur_whatsapp_logs.find({"lead_id": lead_id}, {"_id": 0}).sort("sent_at", -1).to_list(50)
    return {"lead": lead, "whatsapp_logs": wa_logs, "academy_modules": ACADEMY_MODULES}


@router.patch("/leads/{lead_id}")
async def update_edupreneur_lead(lead_id: str, data: UpdateLeadRequest, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Edupreneur lead not found")

    updates: Dict[str, Any] = {"updated_at": _now_iso()}
    actor = user.get("name") or user.get("email") or "admin"

    if data.stage is not None:
        if data.stage not in VALID_STAGES:
            raise HTTPException(status_code=400, detail="Invalid pipeline stage")
        if data.stage == "active":
            # Strictly enforce Automation 5 rule: Payment alone cannot make someone Active
            if not (lead.get("lms_account_created") and lead.get("sales_training_completed") and lead.get("activation_approved")):
                raise HTTPException(
                    status_code=400,
                    detail="Cannot set stage to Active until LMS account, Sales Training completion, and Activation approval are completed. Use the Activate action.",
                )
        updates["stage"] = data.stage
        if data.stage == "seminar_paid":
            updates["lead_followups_stopped"] = True

    if data.assigned_to is not None:
        u = await db.team_users.find_one({"id": data.assigned_to}, {"_id": 0, "id": 1, "name": 1})
        updates["assigned_to"] = data.assigned_to
        updates["assigned_to_name"] = u.get("name", "") if u else ""

    for field in ("screening_category", "shortlisted", "notes", "lost_reason", "agreement_signed", "kit_dispatched", "whatsapp_opt_out", "city", "territory"):
        val = getattr(data, field)
        if val is not None:
            updates[field] = val

    await db.edupreneur_leads.update_one({"id": lead_id}, {"$set": updates})
    await _append_activity(lead_id, "lead_updated", f"Updated fields: {', '.join(k for k in updates if k != 'updated_at')}", actor=actor)
    updated = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    return {"lead": updated}


@router.post("/leads/{lead_id}/record-payment")
async def record_manual_payment(lead_id: str, data: ManualPaymentRecordRequest, user: dict = Depends(get_current_user)):
    """Record or verify a Webinar (₹49) or Onboarding (₹5,000) payment manually by Admin."""
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    settings = await _get_settings()
    actor = user.get("name") or user.get("email") or "admin"
    if data.kind == "seminar":
        amt = float(data.amount if data.amount is not None else settings.get("seminar_fee", 49))
        updated = await _mark_seminar_paid(lead, transaction_id=data.transaction_id, amount=amt, actor=actor)
    elif data.kind == "onboarding":
        if lead.get("selection_status") != "selected":
            raise HTTPException(status_code=400, detail="Candidate must be marked Selected before recording ₹5,000 onboarding payment")
        amt = float(data.amount if data.amount is not None else settings.get("onboarding_fee", 5000))
        updated = await _mark_onboarding_paid(lead, transaction_id=data.transaction_id, amount=amt, actor=actor)
    else:
        raise HTTPException(status_code=400, detail="kind must be 'seminar' or 'onboarding'")
    return {"lead": updated}


@router.post("/leads/{lead_id}/attendance")
async def update_seminar_attendance(lead_id: str, data: AttendanceUpdateRequest, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    if data.attendance_status not in ("attended", "no_show", "pending"):
        raise HTTPException(status_code=400, detail="Invalid attendance_status")

    settings = await _get_settings()
    updates: Dict[str, Any] = {
        "attendance_status": data.attendance_status,
        "attendance_duration_mins": int(data.attendance_duration_mins or 0),
        "updated_at": _now_iso(),
    }
    if data.attendance_status == "attended" and lead.get("stage") in ("new_lead", "seminar_paid"):
        updates["stage"] = "attended"

    await db.edupreneur_leads.update_one({"id": lead_id}, {"$set": updates})
    updated = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    actor = user.get("name") or user.get("email") or "admin"
    await _append_activity(
        lead_id,
        "attendance_updated",
        f"Seminar attendance marked '{data.attendance_status}' ({updates['attendance_duration_mins']} mins)",
        actor=actor,
    )
    if data.attendance_status == "attended":
        frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
        assess_link = f"{frontend_base}/edupreneur/assessment/{updated['assessment_token']}"
        await _dispatch_whatsapp(updated, "post_seminar_assessment", settings=settings, extra={"assessment_link": assess_link}, actor="automation_3")
    return {"lead": updated}


@router.post("/attendance/import")
async def bulk_import_seminar_attendance(file: UploadFile = File(...), user: dict = Depends(get_current_user)):
    """Import webinar attendance CSV/XLSX (`phone`/`email`, `status` or `attended`, `duration_mins`)."""
    _require_crm_access(user)
    raw = await file.read()
    fname = (file.filename or "").lower()
    rows: List[Dict[str, Any]] = []
    if fname.endswith(".xlsx") or fname.endswith(".xlsm"):
        wb = load_workbook(io.BytesIO(raw), data_only=True)
        ws = wb.active
        headers = [str(c or "").strip().lower() for c in next(ws.iter_rows(values_only=True))]
        for r in ws.iter_rows(min_row=2, values_only=True):
            rows.append({headers[i]: r[i] for i in range(min(len(headers), len(r)))})
    else:
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig", errors="ignore")))
        for r in reader:
            rows.append({(k or "").strip().lower(): v for k, v in r.items()})

    updated_count = 0
    unmatched = 0
    settings = await _get_settings()
    actor = user.get("name") or user.get("email") or "admin"

    for row in rows:
        phone = _norm_phone(str(row.get("phone") or row.get("mobile") or ""))
        email = str(row.get("email") or "").strip().lower()
        lead = None
        if len(phone) == 10:
            lead = await db.edupreneur_leads.find_one({"phone_normalized": phone}, {"_id": 0})
        if not lead and email:
            lead = await db.edupreneur_leads.find_one({"email": email}, {"_id": 0})
        if not lead:
            unmatched += 1
            continue

        dur_raw = row.get("duration") or row.get("duration_mins") or row.get("minutes") or 0
        try:
            dur = int(float(str(dur_raw).strip() or 0))
        except ValueError:
            dur = 0
        raw_status = str(row.get("status") or row.get("attendance") or row.get("attended") or "").strip().lower()
        att_status = "no_show" if raw_status in ("no", "no_show", "no show", "absent", "false", "0") else "attended"
        updates: Dict[str, Any] = {
            "attendance_status": att_status,
            "attendance_duration_mins": dur,
            "updated_at": _now_iso(),
        }
        if att_status == "attended" and lead.get("stage") in ("new_lead", "seminar_paid"):
            updates["stage"] = "attended"
        await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": updates})
        await _append_activity(lead["id"], "attendance_imported", f"Attendance synced via upload: {att_status} ({dur} mins)", actor=actor)
        if att_status == "attended":
            frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
            assess_link = f"{frontend_base}/edupreneur/assessment/{lead['assessment_token']}"
            await _dispatch_whatsapp(lead, "post_seminar_assessment", settings=settings, extra={"assessment_link": assess_link}, actor="attendance_import")
        updated_count += 1

    return {"updated": updated_count, "unmatched": unmatched}


@router.post("/leads/{lead_id}/select")
async def select_candidate_for_onboarding(lead_id: str, data: SelectionRequest, user: dict = Depends(get_current_user)):
    """Automation 4: Only selected candidates receive the ₹5,000 onboarding payment request & WhatsApp link."""
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    if data.selection_status not in ("selected", "not_selected", "pending"):
        raise HTTPException(status_code=400, detail="Invalid selection_status")

    settings = await _get_settings()
    now_iso = _now_iso()
    actor = user.get("name") or user.get("email") or "admin"
    amt = float(data.onboarding_amount if data.onboarding_amount is not None else lead.get("onboarding_amount") or settings.get("onboarding_fee", 5000))

    updates: Dict[str, Any] = {
        "selection_status": data.selection_status,
        "selection_notes": (data.selection_notes or "").strip(),
        "onboarding_amount": amt,
        "updated_at": now_iso,
    }
    if data.selection_status == "selected":
        updates["onboarding_payment_requested_at"] = now_iso
    elif data.selection_status == "not_selected":
        updates["stage"] = "lost"
        updates["lost_reason"] = updates["selection_notes"] or "Not selected after webinar/review"

    await db.edupreneur_leads.update_one({"id": lead_id}, {"$set": updates})
    updated = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    await _append_activity(lead_id, "selection_updated", f"Candidate marked '{data.selection_status}'", actor=actor)

    frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
    pay_link = f"{frontend_base}/edupreneur/pay/onboarding/{updated['onboarding_payment_token']}"
    if data.selection_status == "selected" and data.send_payment_link:
        await _dispatch_whatsapp(updated, "onboarding_selected", settings=settings, extra={"payment_link": pay_link, "amount": int(amt)}, actor="automation_4")
        if updated.get("email"):
            await _send_email(
                updated["email"],
                "Selected: Complete Your OLL Edupreneur Onboarding",
                f"<p>Congratulations {_first_name(updated['name'])}!</p>"
                "<p>You have been selected to proceed to OLL Edupreneur onboarding.</p>"
                f"<p><a href='{pay_link}'>Complete ₹{int(amt)} Onboarding Payment</a></p>",
            )
    return {"lead": updated, "payment_link": pay_link if data.selection_status == "selected" else None}


@router.post("/leads/{lead_id}/lms/provision")
async def provision_lms_account(lead_id: str, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    settings = await _get_settings()
    updated = await _provision_lms_internal(lead, settings, actor=user.get("name") or user.get("email") or "admin")
    return {"lead": updated}


@router.post("/leads/{lead_id}/lms/sync")
async def sync_lms_training_progress(lead_id: str, data: LmsSyncRequest, user: dict = Depends(get_current_user)):
    """Track all LMS fields: lms_account_created, login_credentials_sent, training_started, modules_completed, assessment_score, sales_training_completed."""
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    settings = await _get_settings()
    passing = float(settings.get("passing_score_pct", 80))
    updates: Dict[str, Any] = {"updated_at": _now_iso()}

    for k in ("lms_account_created", "login_credentials_sent", "training_started"):
        v = getattr(data, k)
        if v is not None:
            updates[k] = v
    if data.completed_modules is not None:
        clean_mods = sorted({int(m) for m in data.completed_modules if 1 <= int(m) <= 12})
        updates["completed_modules"] = clean_mods
        updates["modules_completed"] = len(clean_mods)
        if clean_mods:
            updates["training_started"] = True
    elif data.modules_completed is not None:
        cnt = max(0, min(12, int(data.modules_completed)))
        updates["modules_completed"] = cnt
        updates["completed_modules"] = list(range(1, cnt + 1))
        if cnt > 0:
            updates["training_started"] = True

    if data.assessment_score is not None:
        updates["assessment_score"] = float(data.assessment_score)

    if data.sales_training_completed is not None:
        updates["sales_training_completed"] = bool(data.sales_training_completed)
    else:
        mods_cnt = updates.get("modules_completed", lead.get("modules_completed", 0))
        score_val = updates.get("assessment_score", lead.get("assessment_score", 0))
        if mods_cnt >= 12 and score_val >= passing:
            updates["sales_training_completed"] = True

    await db.edupreneur_leads.update_one({"id": lead_id}, {"$set": updates})
    updated = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    actor = user.get("name") or user.get("email") or "admin"
    await _append_activity(
        lead_id,
        "lms_synced",
        f"LMS updated: {updated.get('modules_completed', 0)}/12 modules, score={updated.get('assessment_score', 0)}%, training_completed={updated.get('sales_training_completed')}",
        actor=actor,
    )
    return {"lead": updated}


@router.post("/leads/{lead_id}/activate")
async def activate_edupreneur(lead_id: str, user: dict = Depends(get_current_user)):
    """Strict Activation Gate (Automation 5 & 6):
    Requires onboarding paid + LMS account created + Sales Training completed before Admin approval moves stage to Active
    and automatically provisions restricted `edupreneur_partner` CRM login.
    """
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    if not lead.get("onboarding_paid_at"):
        raise HTTPException(status_code=400, detail="Payment alone is not enough, and onboarding payment has not been verified yet")
    if not lead.get("lms_account_created"):
        raise HTTPException(status_code=400, detail="LMS account must be created before activation")
    if not lead.get("sales_training_completed"):
        raise HTTPException(status_code=400, detail="Sales Training (12 modules + assessment) must be completed before activation")

    actor = user.get("email") or user.get("name") or "admin"
    creds = await _provision_partner_account(lead, actor_email=actor)
    now_iso = _now_iso()

    await db.edupreneur_leads.update_one(
        {"id": lead_id},
        {"$set": {
            "stage": "active",
            "activation_approved": True,
            "activation_approved_by": actor,
            "activation_approved_at": now_iso,
            "activated_at": now_iso,
            "partner_user_id": creds["partner_user_id"],
            "partner_email": creds["partner_email"],
            "updated_at": now_iso,
        }},
    )
    updated = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    await _append_activity(
        lead_id,
        "edupreneur_activated",
        f"Activated by {actor}. Restricted Edupreneur Partner login provisioned: {creds['partner_email']}",
        actor=actor,
    )

    settings = await _get_settings()
    portal_url = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/") + "/admin/login"
    await _dispatch_whatsapp(updated, "activated_welcome", settings=settings, extra={"portal_url": portal_url}, actor="automation_12")
    if creds["partner_email"]:
        await _send_email(
            creds["partner_email"],
            "Welcome! Your OLL Edupreneur Partner CRM Access is Active",
            f"<p>Congratulations {_first_name(updated['name'])}!</p>"
            "<p>Your Edupreneur status is now <strong>ACTIVE</strong>.</p>"
            f"<p><strong>Login URL:</strong> <a href='{portal_url}'>{portal_url}</a><br>"
            f"<strong>Email:</strong> {creds['partner_email']}<br>"
            f"<strong>Password:</strong> {creds['password_note']}</p>",
        )
    return {
        "lead": updated,
        "partner_credentials": {
            "email": creds["partner_email"],
            "temp_password": creds["temp_password"],
            "role": "edupreneur_partner",
        },
    }


@router.post("/leads/{lead_id}/send-whatsapp")
async def trigger_manual_whatsapp(lead_id: str, event_key: str = Query("welcome"), user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    settings = await _get_settings()
    frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
    extra = {
        "payment_link": f"{frontend_base}/edupreneur/pay/onboarding/{lead.get('onboarding_payment_token', '')}",
        "assessment_link": f"{frontend_base}/edupreneur/assessment/{lead.get('assessment_token', '')}",
        "join_link": settings.get("webinar_join_link") or lead.get("seminar_join_link"),
    }
    res = await _dispatch_whatsapp(lead, event_key, settings=settings, extra=extra, actor=user.get("name") or "admin")
    return res


# ── Analytics, Management Dashboard & Monthly Leaderboard ────────────────────

async def _compute_partner_metrics(lead: dict) -> Dict[str, Any]:
    """Compute the 10 individual Edupreneur performance metrics from their owned `school_inquiries` & orders."""
    pid = lead.get("partner_user_id") or ""
    p_email = lead.get("partner_email") or lead.get("email") or ""
    idents = [v for v in (pid, p_email, lead["id"]) if v]
    schools = []
    if idents:
        schools = await db.school_inquiries.find(
            {"$or": [{"assigned_to": {"$in": idents}}, {"added_by": {"$in": idents}}, {"edupreneur_id": lead["id"]}]},
            {"_id": 0},
        ).to_list(1000)

    total_leads = len(schools)
    contacted = sum(1 for s in schools if s.get("status") != "new" or s.get("followup_date") or s.get("meeting_date") or s.get("notes"))
    meetings_scheduled = sum(1 for s in schools if s.get("meeting_date"))
    meetings_completed = sum(1 for s in schools if s.get("status") in ("meeting_done", "converted", "active", "renewal_meeting", "renewed"))
    demos = sum(1 for s in schools if s.get("demo_completed") or s.get("status") in ("meeting_done", "converted", "active", "renewal_meeting", "renewed"))
    proposals = sum(1 for s in schools if s.get("proposal_submitted") or s.get("quoted_price") or s.get("proposal_data"))
    orders_confirmed = sum(1 for s in schools if s.get("status") in ("converted", "active", "renewal_meeting", "renewed"))
    students_enrolled = 0
    gross_business = 0.0
    collected_amount = 0.0
    for s in schools:
        if s.get("status") in ("converted", "active", "renewal_meeting", "renewed"):
            try:
                students_enrolled += int(float(str(s.get("students_enrolled") or s.get("student_count") or 0)))
            except ValueError:
                pass
            try:
                amt = float(s.get("conversion_amount") or s.get("quoted_price") or 0)
            except (TypeError, ValueError):
                amt = 0.0
            try:
                col = float(s.get("collected_amount") or 0)
            except (TypeError, ValueError):
                col = 0.0
            gross_business += amt
            collected_amount += col

    pending_collections = max(0.0, gross_business - collected_amount)
    return {
        "total_school_leads": total_leads,
        "schools_contacted": contacted,
        "meetings_scheduled": meetings_scheduled,
        "meetings_completed": meetings_completed,
        "product_demonstrations": demos,
        "proposals_submitted": proposals,
        "orders_confirmed": orders_confirmed,
        "students_enrolled": students_enrolled,
        "gross_business_generated": round(gross_business, 2),
        "collected_amount": round(collected_amount, 2),
        "pending_collections": round(pending_collections, 2),
    }


@router.get("/analytics")
async def get_edupreneur_analytics(user: dict = Depends(get_current_user)):
    """OLL Admin Management Dashboard (all 9 blueprint KPIs + per-Edupreneur breakdown + Monthly Leaderboard)."""
    _require_crm_access(user)
    leads = await db.edupreneur_leads.find({}, {"_id": 0}).to_list(2000)

    total_registered = len(leads)
    seminar_paid_leads = [l for l in leads if l.get("seminar_paid_at") or l.get("stage") in ("seminar_paid", "attended", "converted", "active")]
    seminar_collections = sum(float(l.get("seminar_amount") or 0) for l in seminar_paid_leads if l.get("seminar_paid_at"))
    attended_count = sum(1 for l in leads if l.get("attendance_status") == "attended")
    attendance_denom = max(1, len(seminar_paid_leads))
    attendance_pct = round((attended_count / attendance_denom) * 100, 1) if seminar_paid_leads else 0.0

    onboarding_paid_leads = [l for l in leads if l.get("onboarding_paid_at")]
    onboarding_collections = sum(float(l.get("onboarding_amount") or 0) for l in onboarding_paid_leads)
    converted_count = sum(1 for l in leads if l.get("stage") in ("converted", "active"))
    active_leads = [l for l in leads if l.get("stage") == "active"]
    active_count = len(active_leads)

    lms_started = [l for l in leads if l.get("lms_account_created")]
    training_done = sum(1 for l in lms_started if l.get("sales_training_completed"))
    training_pct = round((training_done / len(lms_started)) * 100, 1) if lms_started else 0.0

    per_edupreneur = []
    for l in active_leads + [x for x in leads if x.get("stage") == "converted"]:
        m = await _compute_partner_metrics(l)
        score = (
            m["orders_confirmed"] * 100
            + m["proposals_submitted"] * 20
            + m["product_demonstrations"] * 15
            + m["meetings_completed"] * 10
            + m["total_school_leads"] * 3
        )
        per_edupreneur.append({
            "lead_id": l["id"],
            "name": l["name"],
            "city": l.get("city", ""),
            "stage": l["stage"],
            "modules_completed": l.get("modules_completed", 0),
            "assessment_score": l.get("assessment_score", 0),
            **m,
            "leaderboard_score": score,
        })

    leaderboard = sorted(
        per_edupreneur,
        key=lambda r: (r["orders_confirmed"], r["gross_business_generated"], r["leaderboard_score"]),
        reverse=True,
    )

    return {
        "management_kpis": {
            "total_edupreneurs_registered": total_registered,
            "seminar_payments_collected": round(seminar_collections, 2),
            "seminar_paid_count": len(seminar_paid_leads),
            "seminar_attendance_pct": attendance_pct,
            "attended_count": attended_count,
            "onboarding_collections_5000": round(onboarding_collections, 2),
            "converted_edupreneurs": converted_count,
            "active_edupreneurs": active_count,
            "training_completion_pct": training_pct,
        },
        "edupreneur_performance": per_edupreneur,
        "leaderboard": leaderboard,
        "automation_map": AUTOMATION_MAP,
    }


# ── Settings & Automation Runner (All 14 Automations) ────────────────────────

@router.get("/settings")
async def get_edupreneur_settings(user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    return await _get_settings()


@router.put("/settings")
async def update_edupreneur_settings(data: SettingsUpdateRequest, user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    current = await _get_settings()
    updates = {k: v for k, v in data.model_dump().items() if v is not None}
    merged = _sync_webinar_schedule_fields({**current, **updates, "id": "default", "updated_at": _now_iso()})
    await db.edupreneur_settings.update_one({"id": "default"}, {"$set": merged}, upsert=True)

    # Keep open leads' join link & unpaid webinar fee synced with admin settings
    open_lead_set: Dict[str, Any] = {}
    if updates.get("webinar_join_link") is not None:
        open_lead_set["seminar_join_link"] = merged.get("webinar_join_link", "")
    if open_lead_set:
        await db.edupreneur_leads.update_many(
            {"stage": {"$in": ["new_lead", "seminar_paid"]}},
            {"$set": open_lead_set},
        )
    if updates.get("seminar_fee") is not None:
        await db.edupreneur_leads.update_many(
            {"stage": "new_lead", "seminar_paid_at": ""},
            {"$set": {"seminar_amount": float(merged.get("seminar_fee", 49))}},
        )
    return merged


async def run_edupreneur_automations() -> Dict[str, int]:
    """Scheduled automation engine covering:
    - Lead follow-ups (1d / 3d / 5d) — stops immediately once seminar_paid
    - Webinar reminders (24h / 1h / 10m before scheduled_at)
    - Onboarding payment reminders (6h / 24h) & 48h Personal Call Task creation
    - Active Edupreneur engagement nudges (7d no login, 7d no school leads, 15d no meeting -> personal call task)
    """
    settings = await _get_settings()
    now = _now_utc()
    counts = {"lead_followups": 0, "seminar_reminders": 0, "onboarding_followups": 0, "engagement_nudges": 0, "tasks_created": 0}

    # 1. Lead follow-ups (only new_lead & not paid & not stopped)
    new_leads = await db.edupreneur_leads.find(
        {"stage": "new_lead", "lead_followups_stopped": {"$ne": True}},
        {"_id": 0},
    ).to_list(1000)
    for lead in new_leads:
        try:
            created = datetime.fromisoformat(lead["created_at"])
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        age_hours = (now - created).total_seconds() / 3600.0
        if age_hours >= 120 and not lead.get("followup_5d_sent"):
            await _dispatch_whatsapp(lead, "followup_5d", settings=settings)
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"followup_5d_sent": True}})
            counts["lead_followups"] += 1
        elif age_hours >= 72 and not lead.get("followup_3d_sent"):
            await _dispatch_whatsapp(lead, "followup_3d", settings=settings)
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"followup_3d_sent": True}})
            counts["lead_followups"] += 1
        elif age_hours >= 24 and not lead.get("followup_1d_sent"):
            await _dispatch_whatsapp(lead, "followup_1d", settings=settings)
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"followup_1d_sent": True}})
            counts["lead_followups"] += 1

    # 2. Webinar reminders if webinar_scheduled_at configured
    sched_str = (settings.get("webinar_scheduled_at") or "").strip()
    if sched_str:
        try:
            sched_dt = datetime.fromisoformat(sched_str)
            if sched_dt.tzinfo is None:
                sched_dt = sched_dt.replace(tzinfo=timezone.utc)
            mins_left = (sched_dt - now).total_seconds() / 60.0
            paid_leads = await db.edupreneur_leads.find({"stage": "seminar_paid"}, {"_id": 0}).to_list(1000)
            for lead in paid_leads:
                if 0 < mins_left <= 15 and not lead.get("seminar_reminder_10m_sent"):
                    await _dispatch_whatsapp(lead, "seminar_reminder_10m", settings=settings)
                    await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"seminar_reminder_10m_sent": True}})
                    counts["seminar_reminders"] += 1
                elif 15 < mins_left <= 75 and not lead.get("seminar_reminder_1h_sent"):
                    await _dispatch_whatsapp(lead, "seminar_reminder_1h", settings=settings)
                    await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"seminar_reminder_1h_sent": True}})
                    counts["seminar_reminders"] += 1
                elif 75 < mins_left <= 1440 and not lead.get("seminar_reminder_24h_sent"):
                    await _dispatch_whatsapp(lead, "seminar_reminder_24h", settings=settings)
                    await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"seminar_reminder_24h_sent": True}})
                    counts["seminar_reminders"] += 1
        except Exception:
            pass

    # 3. Selected onboarding ₹5,000 reminders (6h / 24h / 48h personal call task)
    pending_selected = await db.edupreneur_leads.find(
        {"selection_status": "selected", "onboarding_paid_at": "", "stage": {"$nin": ["converted", "active", "lost"]}},
        {"_id": 0},
    ).to_list(500)
    frontend_base = os.getenv("FRONTEND_URL", "https://oll.co").rstrip("/")
    for lead in pending_selected:
        req_at_str = lead.get("onboarding_payment_requested_at")
        if not req_at_str:
            continue
        try:
            req_dt = datetime.fromisoformat(req_at_str)
            if req_dt.tzinfo is None:
                req_dt = req_dt.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        hrs = (now - req_dt).total_seconds() / 3600.0
        pay_link = f"{frontend_base}/edupreneur/pay/onboarding/{lead.get('onboarding_payment_token', '')}"
        if hrs >= 48 and not lead.get("onboarding_call_48h_created"):
            await db.tasks.insert_one({
                "id": str(uuid.uuid4()),
                "title": f"Personal Call: Follow up ₹5,000 onboarding — {lead['name']}",
                "description": f"Selected candidate {lead['name']} ({lead.get('phone')}) has not paid onboarding fee after 48h.",
                "assigned_to": lead.get("assigned_to") or "",
                "assigned_to_name": lead.get("assigned_to_name") or "OLL Team",
                "status": "pending",
                "priority": "high",
                "due_date": now.date().isoformat(),
                "source": "edupreneur_crm",
                "created_at": now.isoformat(),
            })
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"onboarding_call_48h_created": True}})
            await _append_activity(lead["id"], "task_48h_created", "48h personal follow-up call task created for unpaid onboarding", actor="automation_4")
            counts["tasks_created"] += 1
        elif hrs >= 24 and not lead.get("onboarding_reminder_24h_sent"):
            await _dispatch_whatsapp(lead, "onboarding_reminder", settings=settings, extra={"payment_link": pay_link, "amount": int(lead.get("onboarding_amount", 5000))})
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"onboarding_reminder_24h_sent": True}})
            counts["onboarding_followups"] += 1
        elif hrs >= 6 and not lead.get("onboarding_reminder_6h_sent"):
            await _dispatch_whatsapp(lead, "onboarding_reminder", settings=settings, extra={"payment_link": pay_link, "amount": int(lead.get("onboarding_amount", 5000))})
            await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"onboarding_reminder_6h_sent": True}})
            counts["onboarding_followups"] += 1

    # 4. Active Edupreneur Engagement (7d no login, 7d no school leads, 15d no meeting -> personal call task)
    active_partners = await db.edupreneur_leads.find({"stage": "active"}, {"_id": 0}).to_list(1000)
    for partner in active_partners:
        flags = partner.get("engagement_flags") or {}
        ref_str = partner.get("last_login_at") or partner.get("activated_at") or partner.get("created_at")
        try:
            ref_dt = datetime.fromisoformat(ref_str)
            if ref_dt.tzinfo is None:
                ref_dt = ref_dt.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        days_since_login = (now - ref_dt).days
        if days_since_login >= 7 and not flags.get("no_login_7d"):
            await _dispatch_whatsapp(
                partner,
                "engagement_nudge",
                settings=settings,
                extra={"custom_message": f"Hi {_first_name(partner['name'])}, we haven't seen you in OLL Partner Portal for 7 days. Log in to access new Future Skills brochures & your pipeline!"},
            )
            flags["no_login_7d"] = now.isoformat()
            counts["engagement_nudges"] += 1

        m = await _compute_partner_metrics(partner)
        try:
            act_dt = datetime.fromisoformat(partner.get("activated_at") or partner.get("created_at"))
            if act_dt.tzinfo is None:
                act_dt = act_dt.replace(tzinfo=timezone.utc)
        except Exception:
            act_dt = now
        days_active = (now - act_dt).days
        if days_active >= 7 and m["total_school_leads"] == 0 and not flags.get("no_leads_7d"):
            await _dispatch_whatsapp(
                partner,
                "engagement_nudge",
                settings=settings,
                extra={"custom_message": f"Hi {_first_name(partner['name'])}, add your first 5 target schools into your OLL Partner Dashboard today!"},
            )
            flags["no_leads_7d"] = now.isoformat()
            counts["engagement_nudges"] += 1
        if days_active >= 15 and m["meetings_completed"] == 0 and not flags.get("no_meeting_15d_task"):
            await db.tasks.insert_one({
                "id": str(uuid.uuid4()),
                "title": f"Support Call: Active Edupreneur {partner['name']} (0 school meetings in 15d)",
                "description": f"Partner {partner['name']} ({partner.get('phone')}) has 0 completed school meetings after 15 days.",
                "assigned_to": partner.get("assigned_to") or "",
                "assigned_to_name": partner.get("assigned_to_name") or "OLL Team",
                "status": "pending",
                "priority": "medium",
                "due_date": now.date().isoformat(),
                "source": "edupreneur_engagement",
                "created_at": now.isoformat(),
            })
            flags["no_meeting_15d_task"] = now.isoformat()
            counts["tasks_created"] += 1

        await db.edupreneur_leads.update_one({"id": partner["id"]}, {"$set": {"engagement_flags": flags}})

    return counts


@router.post("/automations/run")
async def trigger_edupreneur_automations_now(user: dict = Depends(get_current_user)):
    _require_crm_access(user)
    return await run_edupreneur_automations()


# ── Restricted Active Edupreneur Partner Portal Endpoints ────────────────────

async def _resolve_partner_lead(user: dict) -> dict:
    if not (_is_edupreneur_partner(user) or _is_admin_or_manager(user)):
        raise HTTPException(status_code=403, detail="Edupreneur Partner access required")
    lead_id = user.get("edupreneur_lead_id")
    if lead_id:
        lead = await db.edupreneur_leads.find_one({"id": lead_id}, {"_id": 0})
        if lead:
            return lead
    email = (user.get("email") or "").strip().lower()
    if email:
        lead = await db.edupreneur_leads.find_one({"$or": [{"partner_email": email}, {"email": email}]}, {"_id": 0})
        if lead:
            return lead
    if _is_admin_or_manager(user):
        # Allow admin preview using first active edupreneur if any, else synthetic preview
        first = await db.edupreneur_leads.find_one({"stage": "active"}, {"_id": 0})
        if first:
            return first
    raise HTTPException(status_code=404, detail="Edupreneur Partner profile not found")


@router.get("/partner/dashboard")
async def get_partner_dashboard(user: dict = Depends(get_current_user)):
    """Restricted Partner Portal payload: Future Skills products/brochures, own schools & metrics, academy & support."""
    lead = await _resolve_partner_lead(user)
    settings = await _get_settings()

    if _is_edupreneur_partner(user):
        await db.edupreneur_leads.update_one(
            {"id": lead["id"]},
            {"$set": {"last_login_at": _now_iso(), "engagement_flags.no_login_7d": ""}},
        )

    uid = user.get("id") or lead.get("partner_user_id") or ""
    idents = [v for v in (uid, lead.get("partner_email"), lead["id"]) if v]
    own_schools = await db.school_inquiries.find(
        {"$or": [{"assigned_to": {"$in": idents}}, {"added_by": {"$in": idents}}, {"edupreneur_id": lead["id"]}]},
        {"_id": 0, "activity_log": 0},
    ).sort("created_at", -1).to_list(500)

    metrics = await _compute_partner_metrics(lead)
    return {
        "partner": {
            "id": lead["id"],
            "name": lead["name"],
            "city": lead.get("city", ""),
            "territory": lead.get("territory", ""),
            "stage": lead["stage"],
            "lms_account_created": lead.get("lms_account_created", False),
            "modules_completed": lead.get("modules_completed", 0),
            "completed_modules": lead.get("completed_modules", []),
            "assessment_score": lead.get("assessment_score", 0),
            "sales_training_completed": lead.get("sales_training_completed", False),
            "activation_approved": lead.get("activation_approved", False),
        },
        "metrics": metrics,
        "schools": own_schools,
        "future_skills_products": FUTURE_SKILLS_CATALOG,
        "academy_modules": ACADEMY_MODULES,
        "resources": {
            "brochure_url": settings.get("future_skills_brochure_url"),
            "presentation_url": settings.get("future_skills_presentation_url"),
            "whatsapp_group_link": settings.get("edupreneur_whatsapp_group_link"),
            "support_contact_name": settings.get("support_contact_name"),
            "support_contact_phone": settings.get("support_contact_phone"),
            "support_contact_email": settings.get("support_contact_email"),
        },
    }


@router.post("/partner/schools")
async def partner_add_school_lead(data: PartnerSchoolLeadCreate, user: dict = Depends(get_current_user)):
    """Partner creates their own Future Skills school lead (strictly scoped to Future Skills & owned by partner)."""
    lead = await _resolve_partner_lead(user)
    if lead.get("stage") != "active" and _is_edupreneur_partner(user):
        raise HTTPException(status_code=403, detail="Only Active Edupreneurs can add school leads")

    prog_name = "Future Skills — Secondary (Grades 6–8)" if data.segment == "fs_secondary_6_8" else "Future Skills — Primary (Grades 1–5)"
    uid = user.get("id") or lead.get("partner_user_id") or lead["id"]
    now_iso = _now_iso()
    school_doc = {
        "id": str(uuid.uuid4()),
        "school_name": data.school_name.strip(),
        "contact_name": data.contact_name.strip(),
        "phone": data.phone.strip(),
        "email": (data.email or "").strip(),
        "location": data.location.strip(),
        "state": (data.state or "").strip(),
        "board": data.board or "CBSE",
        "student_count": data.student_count or "",
        "programs_interested": [prog_name],
        "division": "future_skills",
        "status": data.status if data.status in ("new", "meeting_done", "converted", "lost") else "new",
        "quoted_price": data.quoted_price,
        "meeting_date": data.meeting_date,
        "meeting_time": data.meeting_time,
        "notes": (data.notes or "").strip(),
        "source": "edupreneur_partner",
        "edupreneur_id": lead["id"],
        "added_by": uid,
        "assigned_to": uid,
        "assigned_to_name": lead["name"],
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    await db.school_inquiries.insert_one(school_doc)
    school_doc.pop("_id", None)
    await _append_activity(lead["id"], "partner_school_added", f"Added school lead: {school_doc['school_name']} ({prog_name})", actor=lead["name"])
    return {"school": school_doc}


@router.patch("/partner/schools/{school_id}")
async def partner_update_own_school(school_id: str, data: PartnerSchoolLeadUpdate, user: dict = Depends(get_current_user)):
    """Partner updates strictly their OWN Future Skills school lead; triggers milestone recognition."""
    lead = await _resolve_partner_lead(user)
    uid = user.get("id") or lead.get("partner_user_id") or lead["id"]
    idents = {v for v in (uid, lead.get("partner_email"), lead["id"]) if v}
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School lead not found")
    if school.get("edupreneur_id") != lead["id"] and school.get("assigned_to") not in idents and school.get("added_by") not in idents:
        raise HTTPException(status_code=403, detail="Access denied: not your school lead")

    updates = {k: v for k, v in data.model_dump().items() if v is not None}
    updates["updated_at"] = _now_iso()
    await db.school_inquiries.update_one({"id": school_id}, {"$set": updates})
    updated_school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})

    # Milestone recognitions (first school meeting, first school order)
    flags = lead.get("engagement_flags") or {}
    settings = await _get_settings()
    if updates.get("status") == "meeting_done" and not flags.get("first_meeting_congrats"):
        await _dispatch_whatsapp(
            lead,
            "engagement_nudge",
            settings=settings,
            extra={"custom_message": f"Great milestone {_first_name(lead['name'])}! Congratulations on completing your first school meeting ({updated_school['school_name']})!"},
            actor="milestone",
        )
        await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"engagement_flags.first_meeting_congrats": _now_iso()}})
    if updates.get("status") == "converted" and not flags.get("first_order_congrats"):
        await _dispatch_whatsapp(
            lead,
            "engagement_nudge",
            settings=settings,
            extra={"custom_message": f"Achievement unlocked {_first_name(lead['name'])}! Congratulations on confirming your first Future Skills school order with {updated_school['school_name']}!"},
            actor="milestone",
        )
        await db.edupreneur_leads.update_one({"id": lead["id"]}, {"$set": {"engagement_flags.first_order_congrats": _now_iso()}})

    return {"school": updated_school}


@router.post("/partner/academy/progress")
async def partner_update_academy_progress(module_id: int = Query(..., ge=1, le=12), assessment_score: Optional[float] = None, user: dict = Depends(get_current_user)):
    """Self-paced Edupreneur Academy module completion tracking for logged-in partner/converted candidate."""
    lead = await _resolve_partner_lead(user)
    mods = set(lead.get("completed_modules") or [])
    mods.add(module_id)
    sorted_mods = sorted(mods)
    score = float(assessment_score if assessment_score is not None else lead.get("assessment_score") or 0)
    settings = await _get_settings()
    passing = float(settings.get("passing_score_pct", 80))
    completed_all = len(sorted_mods) >= 12 and score >= passing
    await db.edupreneur_leads.update_one(
        {"id": lead["id"]},
        {"$set": {
            "training_started": True,
            "completed_modules": sorted_mods,
            "modules_completed": len(sorted_mods),
            "assessment_score": score,
            "sales_training_completed": completed_all,
            "updated_at": _now_iso(),
        }},
    )
    return {"completed_modules": sorted_mods, "modules_completed": len(sorted_mods), "sales_training_completed": completed_all}
