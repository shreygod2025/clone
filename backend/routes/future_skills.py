"""
Future Skills Continuous Learning Program — Routes

Two funnels:
  • Free Trial booking (lead capture, no payment)
  • Paid subscription (Monthly ₹2000 or Yearly ₹21,000 = ₹1,750/mo) via Cashfree

Reuses Cashfree credentials from the summer-camp module.
"""
import asyncio
import logging
import math
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, EmailStr, Field

try:
    from cashfree_pg.api_client import Cashfree
    from cashfree_pg.models.create_order_request import CreateOrderRequest
    from cashfree_pg.models.customer_details import CustomerDetails as CashfreeCustomerDetails
    from cashfree_pg.models.order_meta import OrderMeta
    CASHFREE_AVAILABLE = True
except ImportError:
    CASHFREE_AVAILABLE = False
    Cashfree = None
    CashfreeCustomerDetails = None

from .shared import db, get_current_user

router = APIRouter()

CASHFREE_APP_ID = os.getenv("CASHFREE_APP_ID", "")
CASHFREE_SECRET_KEY = os.getenv("CASHFREE_SECRET_KEY", "")
CASHFREE_ENVIRONMENT = os.getenv("CASHFREE_ENVIRONMENT", "SANDBOX")
CASHFREE_API_VERSION = "2023-08-01"

PROGRAM_KEY = "future_skills"
PROGRAM_NAME = "Future Skills Continuous Learning Program"

PLANS = {
    "monthly": {
        "label": "Monthly",
        "price": 2500.0,
        "billing_cycle": "monthly",
        "months": 1,
        "monthly_equivalent": 2500.0,
    },
    "half_yearly": {
        "label": "Half Yearly",
        "price": 13500.0,
        "billing_cycle": "half_yearly",
        "months": 6,
        "monthly_equivalent": 2250.0,
    },
    "yearly": {
        "label": "Yearly",
        "price": 24000.0,
        "billing_cycle": "yearly",
        "months": 12,
        "monthly_equivalent": 2000.0,
    },
}

# Number of days before the renewal date at which we start showing the customer
# under the "Renewals → Upcoming" bucket.
RENEWAL_WINDOW_DAYS = 7

if CASHFREE_AVAILABLE and CASHFREE_APP_ID and CASHFREE_SECRET_KEY:
    Cashfree.XClientId = CASHFREE_APP_ID
    Cashfree.XClientSecret = CASHFREE_SECRET_KEY
    Cashfree.XEnvironment = (
        Cashfree.PRODUCTION if CASHFREE_ENVIRONMENT == "PRODUCTION" else Cashfree.SANDBOX
    )


def _cf_client() -> "Cashfree":
    if not CASHFREE_AVAILABLE or not CASHFREE_APP_ID or not CASHFREE_SECRET_KEY:
        raise HTTPException(status_code=500, detail="Payment gateway not configured")
    cf_env = Cashfree.PRODUCTION if CASHFREE_ENVIRONMENT == "PRODUCTION" else Cashfree.SANDBOX
    return Cashfree(cf_env)


async def _next_ref(prefix: str) -> str:
    """Atomic 4-digit ref via the shared `counters` collection."""
    res = await db.counters.find_one_and_update(
        {"_id": f"future_skills_{prefix}_ref"},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=True,
    )
    seq = int(res.get("seq", 1)) if res else 1
    return f"{prefix}-{seq:04d}"


def _is_admin(user: dict) -> bool:
    role = (user or {}).get("role", "")
    email = (user or {}).get("email", "")
    if role in ("admin", "super_admin", "fs_center_owner"):
        return True
    # Team members with the "future_skills" permission granted by their role
    perms = (user or {}).get("permissions") or []
    if "future_skills" in perms:
        return True
    return email.endswith("@oll.co")


# ── Lead assignee ───────────────────────────────────────────────────────────
_UNASSIGNED = {"$in": [None, ""]}


def _fs_is_manager(user: dict) -> bool:
    """Admins see every lead; centre owners see every lead in their centre."""
    return (user or {}).get("role") in ("admin", "super_admin", "fs_center_owner")


def _assignee_q(user: dict, assignee: Optional[str] = None) -> dict:
    conds: list = []
    uid = (user or {}).get("id")
    if not _fs_is_manager(user):
        conds.append({"$or": [{"assignee_id": uid}, {"assignee_id": _UNASSIGNED}]})
    if assignee == "me":
        conds.append({"assignee_id": uid})
    elif assignee == "unassigned":
        conds.append({"assignee_id": _UNASSIGNED})
    elif assignee and assignee != "all":
        conds.append({"assignee_id": assignee})
    return {"$and": conds} if conds else {}


_GUARD_COLLS = {"leads": "future_skills_leads", "trials": "future_skills_trials",
                "customers": "future_skills_subscriptions", "subscriptions": "future_skills_subscriptions"}


async def _owner_guard(request: Request, user: dict = Depends(get_current_user)) -> None:
    """Regular members may only act on records that are unassigned or assigned to them."""
    if _fs_is_manager(user):
        return
    pp = request.path_params
    seg = request.url.path.split("/admin/future-skills/", 1)[-1].split("/", 1)[0]
    coll_name = _GUARD_COLLS.get(seg) or (_NOTE_COLLECTIONS.get(pp.get("entity_type"), (None,))[0])
    rid = pp.get("lead_id") or pp.get("trial_id") or pp.get("sub_id") or pp.get("entity_id")
    if not coll_name or not rid:
        return
    doc = await db[coll_name].find_one({"id": rid}, {"_id": 0, "assignee_id": 1})
    if doc and doc.get("assignee_id") and doc["assignee_id"] != user.get("id"):
        raise HTTPException(status_code=403, detail="This lead is assigned to someone else.")


def _fs_scope_center_id(user: dict) -> Optional[str]:
    """Return the center_id a fs_center_owner is scoped to, or None for full admin."""
    if (user or {}).get("role") == "fs_center_owner":
        cid = user.get("center_id")
        return cid or None
    return None


# ── Models ─────────────────────────────────────────────────────────────────
class TrialBooking(BaseModel):
    # Simplified minimal-booking payload: only phone + center_id + batch_id required.
    # Other fields are optional / left for admin follow-up.
    parent_phone: str = Field(..., min_length=6, max_length=15)
    center_id: Optional[str] = Field(default="", max_length=64)
    batch_id: Optional[str] = Field(default="", max_length=64)
    allow_duplicate: Optional[bool] = False
    parent_name: Optional[str] = Field(default="", max_length=120)
    parent_email: Optional[str] = Field(default="", max_length=120)
    student_name: Optional[str] = Field(default="", max_length=120)
    student_grade: Optional[str] = Field(default="", max_length=8)
    preferred_center: Optional[str] = Field(default="", max_length=120)
    preferred_skill: Optional[str] = Field(default="", max_length=80)
    notes: Optional[str] = Field(default="", max_length=500)
    source_ref: Optional[str] = Field(default="", max_length=64)
    age_group: Optional[str] = Field(default="", max_length=16)
    city: Optional[str] = Field(default="", max_length=80)


class SubscriptionCreate(BaseModel):
    # Public /subscribe form has been slimmed down to the minimum needed
    # to route the enrolment: phone + student name + age group + centre +
    # batch. Parent name / email / grade are collected during post-payment
    # onboarding and stay optional here.
    parent_name: Optional[str] = Field(default="", max_length=120)
    parent_phone: str = Field(..., min_length=10, max_length=15)
    parent_email: Optional[str] = Field(default="", max_length=120)
    student_name: str = Field(..., min_length=2, max_length=120)
    student_grade: Optional[str] = Field(default="", max_length=8)
    preferred_center: Optional[str] = Field(default="", max_length=80)
    age_group: Optional[str] = Field(default="", max_length=16)
    center_id: Optional[str] = Field(default="", max_length=64)
    batch_id:  Optional[str] = Field(default="", max_length=64)
    plan: str = Field(..., pattern=r"^(monthly|yearly)$")
    notes: Optional[str] = Field(default="", max_length=500)
    source_ref: Optional[str] = Field(default="", max_length=64)


class PaymentInit(BaseModel):
    subscription_id: str
    frontend_url: Optional[str] = None


# ── SOURCE LINKS ──────────────────────────────────────────────────────────
class SourceLinkCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    slug: Optional[str] = Field(default="", max_length=64)  # auto-generated from name if empty
    notes: Optional[str] = Field(default="", max_length=500)


def _slugify(name: str) -> str:
    """Convert a display name into a URL-safe slug (lowercase, hyphens)."""
    s = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return s[:60] or "src"


async def _resolve_source_name(source_ref: Optional[str]) -> str:
    """If source_ref matches a source-link slug, return the display name;
    otherwise return the raw ref. Called on lead/trial/customer create."""
    ref = (source_ref or "").strip()
    if not ref:
        return ""
    link = await db.future_skills_source_links.find_one({"slug": ref}, {"_id": 0, "name": 1})
    return (link.get("name") if link else ref) or ref


# ── Endpoints — Trial Class ────────────────────────────────────────────────
_DAYS_MAP = {
    "mon": 0, "monday": 0,
    "tue": 1, "tuesday": 1, "tues": 1,
    "wed": 2, "wednesday": 2,
    "thu": 3, "thursday": 3, "thur": 3, "thurs": 3,
    "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5,
    "sun": 6, "sunday": 6,
}


def _next_session_scheduled_at(batch: dict) -> str:
    """Given a batch doc (with `days: ["Mon","Wed"]` + `start_time: "17:00"`),
    return an ISO string in UTC for the NEXT upcoming session date at that
    start time. If the batch has no days or no time, return "".

    Interprets `start_time` as IST (Asia/Kolkata) since all OLL centres are India-based.
    If today itself is a matching weekday and the start time is still in the future,
    today is used; otherwise the next matching weekday is picked.
    """
    if not batch:
        return ""
    days_list = batch.get("days") or []
    start_time = (batch.get("start_time") or "").strip()
    if not days_list or not start_time or ":" not in start_time:
        return ""
    try:
        hh, mm = [int(x) for x in start_time.split(":")[:2]]
    except Exception:
        return ""
    target_dow = set()
    for d in days_list:
        idx = _DAYS_MAP.get((d or "").strip().lower())
        if idx is not None:
            target_dow.add(idx)
    if not target_dow:
        return ""
    ist = timezone(timedelta(hours=5, minutes=30))
    now_ist = datetime.now(ist)
    for offset in range(0, 8):
        candidate = (now_ist + timedelta(days=offset)).replace(hour=hh, minute=mm, second=0, microsecond=0)
        if candidate.weekday() not in target_dow:
            continue
        if candidate <= now_ist:
            continue
        return candidate.astimezone(timezone.utc).isoformat()
    return ""


def _fmt_time_12h(hhmm: str) -> str:
    """`17:00` → `5pm`, `17:30` → `5:30pm`. Returns the original string on failure."""
    if not hhmm or ":" not in hhmm:
        return hhmm or ""
    try:
        hh, mm = [int(x) for x in hhmm.split(":")[:2]]
    except Exception:
        return hhmm
    ampm = "pm" if hh >= 12 else "am"
    hh12 = ((hh - 1) % 12) + 1
    return f"{hh12}{('' if mm == 0 else ':' + str(mm).zfill(2))}{ampm}"


def _build_batch_label(batch: dict) -> str:
    """Human-readable batch label always in 12h: `Robotics · Mon,Wed · 5pm-6pm`."""
    if not batch:
        return ""
    days = ",".join(batch.get("days", []) or [])
    start = _fmt_time_12h(batch.get("start_time", ""))
    end   = _fmt_time_12h(batch.get("end_time", ""))
    return f"{batch.get('name','Batch')} · {days} · {start}-{end}"


@router.post("/future-skills/register-trial")
async def register_trial(data: TrialBooking):
    """Book a free trial class — minimal payload (phone + center + batch)."""
    trial_id = str(uuid.uuid4())
    trial_ref = await _next_ref("FST")
    norm_phone = re.sub(r"\D", "", data.parent_phone or "")
    if len(norm_phone) < 10:
        raise HTTPException(status_code=400, detail="Enter a valid phone number")

    # Resolve chosen center + batch (may be blank for backwards compat)
    center_doc = None
    batch_doc = None
    if data.center_id:
        center_doc = await db.centers.find_one({"id": data.center_id}, {"_id": 0})
    if data.batch_id:
        batch_doc = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0})
        if batch_doc and not center_doc:
            center_doc = await db.centers.find_one({"id": batch_doc.get("center_id")}, {"_id": 0})

    center_name = (center_doc or {}).get("name") or (data.preferred_center or "").strip()
    batch_label = _build_batch_label(batch_doc) if batch_doc else ""
    scheduled_at = _next_session_scheduled_at(batch_doc) if batch_doc else ""

    # Dedup on phone → nudge return_count and refresh center/batch if newly chosen
    existing = await db.future_skills_trials.find_one({"parent_phone": norm_phone}, {"_id": 0})
    if existing:
        update: dict = {
            "return_count": existing.get("return_count", 1) + 1,
            "last_returned_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if data.center_id:  update["center_id"] = data.center_id
        if center_name:     update["preferred_center"] = center_name
        if data.batch_id:   update["batch_id"] = data.batch_id
        if batch_label:     update["batch_label"] = batch_label
        if scheduled_at:    update["scheduled_at"] = scheduled_at
        await db.future_skills_trials.update_one({"id": existing["id"]}, {"$set": update})
        return {
            "trial_id": existing["id"],
            "trial_ref": existing.get("trial_ref"),
            "is_existing": True,
        }

    # Resolve source_ref (slug) → display source name for CRM
    source_display = await _resolve_source_name(data.source_ref)

    doc = {
        "id": trial_id,
        "trial_ref": trial_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": (data.parent_name or "").strip(),
        "parent_phone": norm_phone,
        "parent_email": (data.parent_email or "").strip().lower(),
        "student_name": (data.student_name or "").strip(),
        "student_grade": (data.student_grade or "").strip(),
        "preferred_center": center_name,
        "center_id": data.center_id or "",
        "batch_id": data.batch_id or "",
        "batch_label": batch_label,
        "scheduled_at": scheduled_at,
        "preferred_skill": (data.preferred_skill or "").strip(),
        "notes": (data.notes or "").strip(),
        "source_ref": (data.source_ref or "").strip(),
        "source": source_display,
        "age_group": (data.age_group or "").strip(),
        "city": (data.city or "").strip(),
        "trial_status": "scheduled" if data.batch_id else "requested",
        "crm_status": "scheduled" if data.batch_id else "trial_lead",
        "return_count": 1,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.future_skills_trials.insert_one(doc)
    logging.info(f"[future-skills] trial booked {trial_ref} - {norm_phone} @ {center_name or 'unassigned'}")

    # Mark any pending booking-intent as completed so the scheduler doesn't
    # follow up with a "still trying?" nudge to a parent who just booked.
    await db.future_skills_booking_intents.update_one(
        {"phone": norm_phone, "sent": {"$ne": True}},
        {"$set": {"has_trial": True, "updated_at": datetime.now(timezone.utc).isoformat()}},
    )

    await _send_trial_booking_confirmation(doc)

    return {
        "trial_id": trial_id,
        "trial_ref": trial_ref,
        "is_existing": False,
    }


async def _build_fs_trial_wa_params(trial: dict) -> tuple:
    """Build the 5 WhatsApp params that the `confirmation` and `24 hour reminder`
    AiSensy templates expect: [name, venue, date, time, google_maps_url].

    Looks up the center + batch documents to fill venue name and maps link.
    Falls back to sensible defaults so Meta never rejects for a blank slot.
    """
    first_names = ((trial.get("student_name") or trial.get("parent_name")) or "").split()
    first_name = first_names[0] if first_names else "there"

    # Venue name — prefer joined center + area for a human-readable line
    center_id = trial.get("center_id") or ""
    center_doc = None
    if center_id:
        center_doc = await db.centers.find_one({"id": center_id}, {"_id": 0})
    if not center_doc and trial.get("preferred_center"):
        center_doc = await db.centers.find_one(
            {"name": trial["preferred_center"]}, {"_id": 0}
        )
    if center_doc:
        area = (center_doc.get("area") or center_doc.get("city") or "").strip()
        venue = f"{center_doc.get('name','OLL Centre')}{(' in ' + area) if area else ''}"
        maps_url = (center_doc.get("google_maps_link") or "").strip()
    else:
        venue = (trial.get("preferred_center") or "your nearest OLL centre").strip() or "your nearest OLL centre"
        maps_url = ""
    if not maps_url:
        maps_url = "https://oll.co/future-skills"

    # Date / time — parse scheduled_at → "7th August, 2026" and "11am"
    scheduled_at = (trial.get("scheduled_at") or "").strip()
    dt = None
    if scheduled_at:
        try:
            dt = datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
        except Exception:
            dt = None

    date_str = "we'll share the date shortly"
    time_str = "we'll share the time shortly"
    if dt:
        # Show in IST because the parent flow is India-only
        ist = dt.astimezone(timezone(timedelta(hours=5, minutes=30)))
        day = ist.day
        suffix = "th" if 11 <= day <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
        date_str = f"{day}{suffix} {ist.strftime('%B, %Y')}"
        hour_12 = ist.strftime("%I").lstrip("0") or "12"
        minute = ist.minute
        ampm = ist.strftime("%p").lower()  # am / pm
        time_str = f"{hour_12}{('' if minute == 0 else ':' + str(minute).zfill(2))}{ampm}"
    elif trial.get("batch_label"):
        # Batch label already contains a friendly slot, so use that as the time
        time_str = str(trial["batch_label"])[:100]

    return (first_name, venue, date_str, time_str, maps_url)


async def _send_trial_booking_confirmation(trial: dict) -> None:
    """Fire the AiSensy free-trial-booking WhatsApp for any newly-created trial,
    regardless of which endpoint created it (public form or admin-side).

    Fire-and-forget: never blocks booking on WhatsApp.
    """
    from .notifications import send_whatsapp_notification
    phone = (trial or {}).get("parent_phone") or ""
    if not phone:
        return
    first_name, venue, date_str, time_str, maps_url = await _build_fs_trial_wa_params(trial)
    try:
        await send_whatsapp_notification(
            phone=phone,
            template_key="fs_trial_booked_confirmation",
            params=[first_name, venue, date_str, time_str, maps_url],
            user_name=first_name,
        )
    except Exception as e:
        logging.info(f"[future-skills] WA trial confirmation skipped for {phone}: {e}")


# ── Booking Intent (fired at step 1 of the trial funnel) ──────────────────
class BookingIntent(BaseModel):
    parent_phone: str = Field(..., min_length=8, max_length=20)
    parent_name:  str = Field(default="", max_length=120)
    source_ref:   str = Field(default="", max_length=80)


@router.post("/future-skills/booking-intent")
async def public_booking_intent(body: BookingIntent):
    """Log the parent's phone at step 1 of the trial funnel so the scheduler
    can WhatsApp them a nudge if they never complete the booking.

    Also creates a `future_skills_leads` row (once per phone) so that a parent
    who fills the phone but abandons the flow is still visible in the admin
    CRM as a fresh lead for manual follow-up.
    """
    phone = re.sub(r"\D", "", body.parent_phone or "")
    if len(phone) < 10:
        raise HTTPException(status_code=400, detail="Enter a valid phone number")
    now_iso = datetime.now(timezone.utc).isoformat()
    parent_name = (body.parent_name or "").strip()
    source_ref = (body.source_ref or "").strip()

    # Upsert intent so multiple attempts by the same parent don't blow up the collection.
    await db.future_skills_booking_intents.update_one(
        {"phone": phone},
        {
            "$set": {
                "phone": phone,
                "parent_name": parent_name,
                "source_ref": source_ref,
                "updated_at": now_iso,
            },
            "$setOnInsert": {
                "created_at": now_iso,
                "sent": False,
                "has_trial": False,
            },
        },
        upsert=True,
    )

    # Create a lead row once per phone so drop-offs appear in the CRM.
    existing_lead = await db.future_skills_leads.find_one({"phone": phone}, {"_id": 0, "id": 1})
    existing_trial = await db.future_skills_trials.find_one({"parent_phone": phone}, {"_id": 0, "id": 1})
    if not existing_lead and not existing_trial:
        source_display = await _resolve_source_name(source_ref) if source_ref else ""
        # Booking-intent leads always originate from the website funnel — even
        # when there's no UTM ref, tag them as "Website" so admins can filter
        # + report on this bucket instead of seeing a blank source.
        lead_doc = {
            "id": str(uuid.uuid4()),
            "lead_ref": await _next_ref("FSL"),
            "program_key": PROGRAM_KEY,
            "name": parent_name,
            "phone": phone,
            "email": "",
            "source": source_display or source_ref or "Website",
            "source_ref": source_ref or "website",
            "city": "",
            "notes": "Started trial booking on website but hasn't finished the funnel yet.",
            "child_age": "",
            "child_grade": "",
            "status": "new",
            "center_id": "",
            "batch_id": "",
            "created_at": now_iso,
            "updated_at": now_iso,
            "created_by": "website",
        }
        try:
            await db.future_skills_leads.insert_one(lead_doc)
            logging.info(f"[future-skills] lead created from booking-intent {lead_doc['lead_ref']} - {phone}")
        except Exception as e:
            logging.info(f"[future-skills] booking-intent lead insert skipped: {e}")

    return {"ok": True}


# ── Scheduler: WhatsApp follow-ups for the trial funnel ───────────────────
async def check_fs_booking_tried_followups() -> None:
    """Send the "booking tried" WhatsApp nudge to parents who captured their
    phone in the trial funnel but never completed the booking. Runs every
    5 minutes; only picks intents older than 30 min without a matching trial.
    """
    from .notifications import send_whatsapp_notification
    now_ts = datetime.now(timezone.utc).timestamp()
    thirty_min_ago = now_ts - 30 * 60
    max_age = now_ts - 30 * 24 * 60 * 60  # cap at 30 days

    try:
        cursor = db.future_skills_booking_intents.find(
            {"sent": {"$ne": True}, "has_trial": {"$ne": True}},
            {"_id": 0, "phone": 1, "parent_name": 1, "created_at": 1},
        ).limit(200)
        candidates = await cursor.to_list(length=200)
    except Exception as e:
        print(f"[FS Followup] Query failed: {e}")
        return

    for it in candidates:
        try:
            created_dt = datetime.fromisoformat(str(it.get("created_at", "")).replace("Z", "+00:00"))
        except Exception:
            continue
        if not (max_age < created_dt.timestamp() < thirty_min_ago):
            continue

        # Re-check for a trial in case one was booked between the query and now.
        phone = it["phone"]
        existing_trial = await db.future_skills_trials.find_one({"parent_phone": phone}, {"_id": 0, "id": 1})
        if existing_trial:
            await db.future_skills_booking_intents.update_one(
                {"phone": phone}, {"$set": {"has_trial": True}}
            )
            continue

        first_name = (it.get("parent_name") or "").split()[0] or "there"
        try:
            await send_whatsapp_notification(
                phone=phone,
                template_key="fs_booking_tried",
                params=[first_name],
                user_name=first_name,
            )
            await db.future_skills_booking_intents.update_one(
                {"phone": phone},
                {"$set": {"sent": True, "sent_at": datetime.now(timezone.utc).isoformat()}},
            )
            print(f"[FS Followup] booking-tried sent to {phone}")
        except Exception as e:
            print(f"[FS Followup] send failed for {phone}: {e}")


async def check_fs_trial_24h_reminders() -> None:
    """Send the 24-hour reminder for scheduled trials. Runs every 30 minutes;
    picks trials whose `scheduled_at` is between 23–25 hours away and marks
    them `reminder_24h_sent=True` to prevent duplicates.

    NOTE: `scheduled_at` is stored inconsistently across code paths — sometimes
    with a `Z` suffix, sometimes with `+00:00`, sometimes with no offset at
    all (naive). Lexicographic Mongo comparison fails across those formats,
    so we fetch every scheduled trial and compute the delta in Python.
    """
    from .notifications import send_whatsapp_notification
    now = datetime.now(timezone.utc)
    lower_delta = timedelta(hours=23)
    upper_delta = timedelta(hours=25)

    try:
        cursor = db.future_skills_trials.find(
            {
                "scheduled_at": {"$exists": True, "$ne": ""},
                "reminder_24h_sent": {"$ne": True},
                "crm_status": {"$nin": ["cancelled", "attended", "lost", "converted"]},
            },
            {"_id": 0, "id": 1, "parent_phone": 1, "parent_name": 1, "student_name": 1,
             "scheduled_at": 1, "center_id": 1, "preferred_center": 1, "batch_label": 1},
        ).limit(500)
        candidates = await cursor.to_list(length=500)
    except Exception as e:
        print(f"[FS 24h] Query failed: {e}")
        return

    def _parse(s: str):
        if not s:
            return None
        try:
            dt = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt
        except Exception:
            return None

    for t in candidates:
        dt = _parse(t.get("scheduled_at", ""))
        if not dt:
            continue
        delta = dt - now
        if not (lower_delta <= delta <= upper_delta):
            continue
        phone = t.get("parent_phone", "")
        if not phone:
            continue
        first_name, venue, date_str, time_str, maps_url = await _build_fs_trial_wa_params(t)
        try:
            await send_whatsapp_notification(
                phone=phone,
                template_key="fs_trial_24h_reminder",
                params=[first_name, venue, date_str, time_str, maps_url],
                user_name=first_name,
            )
            await db.future_skills_trials.update_one(
                {"id": t["id"]},
                {"$set": {"reminder_24h_sent": True, "reminder_24h_sent_at": now.isoformat()}},
            )
            print(f"[FS 24h] reminder sent to {phone} for trial {t['id']} (scheduled_at={t.get('scheduled_at')})")
        except Exception as e:
            print(f"[FS 24h] send failed for {phone}: {e}")


# ── Endpoints — Subscription ───────────────────────────────────────────────
@router.post("/future-skills/subscribe")
async def create_subscription(data: SubscriptionCreate):
    """Create a Future Skills subscription record (pre-payment)."""
    if data.plan not in PLANS:
        raise HTTPException(status_code=400, detail="Invalid plan")
    plan_info = PLANS[data.plan]

    sub_id = str(uuid.uuid4())
    sub_ref = await _next_ref("FSP")

    # Resolve centre + batch names so the CRM row displays cleanly without
    # extra lookups. Empty strings if not provided.
    centre_name = ""
    batch_name  = ""
    if data.center_id:
        c = await db.centers.find_one({"id": data.center_id}, {"_id": 0, "name": 1})
        if c: centre_name = c.get("name", "")
    if data.batch_id:
        b = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0, "name": 1})
        if b: batch_name = b.get("name", "")

    doc = {
        "id": sub_id,
        "subscription_ref": sub_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": (data.parent_name or "").strip(),
        "parent_phone": data.parent_phone.strip(),
        "parent_email": (data.parent_email or "").lower(),
        "student_name": data.student_name.strip(),
        "student_grade": (data.student_grade or "").strip(),
        "age_group": (data.age_group or "").strip(),
        "center_id": (data.center_id or "").strip(),
        "center_name": centre_name,
        "batch_id":  (data.batch_id  or "").strip(),
        "batch_name": batch_name,
        "preferred_center": (data.preferred_center or "").strip() or centre_name,
        "notes": (data.notes or "").strip(),
        "source_ref": (data.source_ref or "").strip(),
        "plan": data.plan,
        "plan_label": plan_info["label"],
        "billing_cycle": plan_info["billing_cycle"],
        "amount": plan_info["price"],
        "monthly_equivalent": plan_info["monthly_equivalent"],
        "payment_month": datetime.now(timezone.utc).strftime("%Y-%m"),
        "kit_included": True,
        "payment_status": "pending",
        "crm_status": "subscription_lead",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.future_skills_subscriptions.insert_one(doc)
    logging.info(f"[future-skills] subscription created {sub_ref} - {data.plan}")

    return {
        "subscription_id": sub_id,
        "subscription_ref": sub_ref,
        "amount": plan_info["price"],
        "plan_label": plan_info["label"],
    }


@router.post("/future-skills/initiate-payment")
async def initiate_payment(data: PaymentInit):
    """Open a Cashfree order for a Future Skills subscription."""
    sub = await db.future_skills_subscriptions.find_one({"id": data.subscription_id}, {"_id": 0})
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")
    if sub.get("payment_status") == "paid":
        raise HTTPException(status_code=400, detail="Already paid")

    order_id = f"FSP-{sub['id'][:8]}-{int(time.time())}"
    frontend_url = data.frontend_url or os.getenv("FRONTEND_URL", "https://oll.co")

    cf_name = (sub.get("parent_name") or "").strip() or "OLL Parent"
    if len(cf_name.replace(" ", "")) < 3:
        cf_name = "OLL Parent"
    raw_phone = sub.get("parent_phone") or "9999999999"
    cf_phone = re.sub(r"\D", "", raw_phone)
    if len(cf_phone) > 10:
        cf_phone = cf_phone[-10:]
    if len(cf_phone) < 10:
        cf_phone = "9999999999"

    try:
        customer = CashfreeCustomerDetails(
            customer_id=sub["id"][:50],
            customer_name=cf_name,
            customer_email=sub.get("parent_email") or f"{sub['id'][:8]}@oll.co",
            customer_phone=cf_phone,
        )
        order_meta = OrderMeta(
            return_url=f"{frontend_url}/future-skills/success?order_id={order_id}&subscription_id={sub['id']}",
            notify_url=f"{frontend_url}/api/future-skills/webhook",
        )
        req = CreateOrderRequest(
            order_id=order_id,
            order_amount=sub["amount"],
            order_currency="INR",
            customer_details=customer,
            order_meta=order_meta,
            order_note=f"{PROGRAM_NAME} — {sub.get('plan_label','')} — {sub.get('student_name','')}",
        )
        api_response = await asyncio.to_thread(
            _cf_client().PGCreateOrder, CASHFREE_API_VERSION, req, None, None
        )
        if not api_response.data:
            raise HTTPException(status_code=500, detail="Payment gateway error")

        payment_session_id = api_response.data.payment_session_id
        payment_link = f"https://payments.cashfree.com/forms/{payment_session_id}"

        await db.future_skills_subscriptions.update_one(
            {"id": sub["id"]},
            {"$set": {
                "order_id": order_id,
                "cf_order_id": str(api_response.data.cf_order_id),
                "payment_session_id": payment_session_id,
                "payment_link": payment_link,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }},
        )
        return {
            "order_id": order_id,
            "payment_session_id": payment_session_id,
            "payment_link": payment_link,
        }
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"[future-skills] payment init failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Payment initiation failed: {e}")


# ── Custom payment links (admin) ─────────────────────────────────────────
class CustomPaymentLinkBody(BaseModel):
    trial_id:        Optional[str] = Field(default=None, max_length=64)
    subscription_id: Optional[str] = Field(default=None, max_length=64)
    plan:            str           = Field(..., pattern=r"^(monthly|half_yearly|yearly)$")
    discount_pct:    float         = Field(default=0, ge=0, le=90)


async def _create_cashfree_link(sub: dict, frontend_url: str) -> dict:
    """Shared Cashfree order-creation logic used by /initiate-payment and the
    admin custom-payment-link endpoint. Persists the resulting session id +
    order id back on the subscription so verify + webhook still work.
    """
    order_id = f"FSP-{sub['id'][:8]}-{int(time.time())}"
    cf_name = (sub.get("parent_name") or sub.get("student_name") or "").strip() or "OLL Parent"
    if len(cf_name.replace(" ", "")) < 3:
        cf_name = "OLL Parent"
    raw_phone = sub.get("parent_phone") or "9999999999"
    cf_phone = re.sub(r"\D", "", raw_phone)
    if len(cf_phone) > 10:
        cf_phone = cf_phone[-10:]
    if len(cf_phone) < 10:
        cf_phone = "9999999999"

    customer = CashfreeCustomerDetails(
        customer_id=sub["id"][:50],
        customer_name=cf_name,
        customer_email=sub.get("parent_email") or f"{sub['id'][:8]}@oll.co",
        customer_phone=cf_phone,
    )
    order_meta = OrderMeta(
        return_url=f"{frontend_url}/future-skills/success?order_id={order_id}&subscription_id={sub['id']}",
        notify_url=f"{frontend_url}/api/future-skills/webhook",
    )
    req = CreateOrderRequest(
        order_id=order_id,
        order_amount=sub["amount"],
        order_currency="INR",
        customer_details=customer,
        order_meta=order_meta,
        order_note=f"{PROGRAM_NAME} — {sub.get('plan_label','')} — {sub.get('student_name','')}",
    )
    api_response = await asyncio.to_thread(
        _cf_client().PGCreateOrder, CASHFREE_API_VERSION, req, None, None
    )
    if not api_response.data:
        raise HTTPException(status_code=500, detail="Payment gateway error")

    payment_session_id = api_response.data.payment_session_id
    payment_link = f"https://payments.cashfree.com/forms/{payment_session_id}"
    await db.future_skills_subscriptions.update_one(
        {"id": sub["id"]},
        {"$set": {
            "order_id": order_id,
            "cf_order_id": str(api_response.data.cf_order_id),
            "payment_session_id": payment_session_id,
            "payment_link": payment_link,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }},
    )
    return {"order_id": order_id, "payment_session_id": payment_session_id, "payment_link": payment_link}


@router.post("/admin/future-skills/payment-link")
async def admin_custom_payment_link(body: CustomPaymentLinkBody, user: dict = Depends(get_current_user)):
    """Generate a Cashfree payment link for a specific child (via a Free
    Trial doc OR an existing Renewal subscription). Applies an optional
    discount % to the plan amount. Response contains a shareable
    `payment_link` the admin can copy and send to the parent.
    """
    if not (_is_admin(user) or user.get("role") == "fs_center_owner"):
        raise HTTPException(status_code=403, detail="Not allowed")
    if not (body.trial_id or body.subscription_id):
        raise HTTPException(status_code=400, detail="Provide trial_id or subscription_id")

    plan_info = PLANS[body.plan]
    discount = float(body.discount_pct or 0)
    net_amount = round(plan_info["price"] * (1 - discount / 100), 2)

    if body.trial_id:
        trial = await db.future_skills_trials.find_one({"id": body.trial_id}, {"_id": 0})
        if not trial:
            raise HTTPException(status_code=404, detail="Trial not found")
        sub_id = str(uuid.uuid4())
        sub_ref = await _next_ref("FSP")
        now_iso = datetime.now(timezone.utc).isoformat()
        sub = {
            "id": sub_id,
            "subscription_ref": sub_ref,
            "program_key": PROGRAM_KEY,
            "parent_name":  trial.get("parent_name", ""),
            "parent_phone": trial.get("parent_phone", ""),
            "parent_email": trial.get("parent_email", ""),
            "student_name": trial.get("student_name", ""),
            "student_grade": trial.get("student_grade", ""),
            "age_group":   trial.get("age_group", ""),
            "center_id":   trial.get("center_id", ""),
            "center_name": trial.get("center_name", "") or trial.get("preferred_center", ""),
            "batch_id":    trial.get("batch_id", ""),
            "batch_name":  trial.get("batch_name", ""),
            "preferred_center": trial.get("preferred_center", ""),
            "source_ref": trial.get("source_ref", ""),
            "plan": body.plan,
            "plan_label": plan_info["label"],
            "billing_cycle": plan_info["billing_cycle"],
            "amount": net_amount,
            "amount_before_discount": plan_info["price"],
            "discount_pct": discount,
            "monthly_equivalent": plan_info["monthly_equivalent"],
            "kit_included": True,
            "payment_status": "pending",
            "crm_status": "subscription_lead",
            "trial_id": trial["id"],
            "assignee_id": trial.get("assignee_id"), "assignee_name": trial.get("assignee_name"),
            "created_at": now_iso,
            "updated_at": now_iso,
            "created_by_link": user.get("email"),
        }
        await db.future_skills_subscriptions.insert_one(sub)
    else:
        existing = await db.future_skills_subscriptions.find_one({"id": body.subscription_id}, {"_id": 0})
        if not existing:
            raise HTTPException(status_code=404, detail="Subscription not found")
        # For an existing (renewal) subscription, mutate amount + plan then
        # regenerate the Cashfree order so the copied link matches.
        await db.future_skills_subscriptions.update_one(
            {"id": body.subscription_id},
            {"$set": {
                "plan": body.plan,
                "plan_label": plan_info["label"],
                "billing_cycle": plan_info["billing_cycle"],
                "amount": net_amount,
                "amount_before_discount": plan_info["price"],
                "discount_pct": discount,
                "monthly_equivalent": plan_info["monthly_equivalent"],
                "payment_status": "pending",
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }},
        )
        sub = await db.future_skills_subscriptions.find_one({"id": body.subscription_id}, {"_id": 0})

    frontend_url = os.getenv("FRONTEND_URL", "https://oll.co")
    try:
        result = await _create_cashfree_link(sub, frontend_url)
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"[future-skills] admin custom link failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed: {e}")

    # Create a short white-labeled token → hides the raw Cashfree URL so
    # parents receive an OLL-branded website link (e.g. https://oll.co/pay/<token>)
    # instead of `payments.cashfree.com/forms/...`.
    token = secrets.token_urlsafe(8)  # ~11 chars, URL-safe
    now_iso = datetime.now(timezone.utc).isoformat()
    await db.custom_payment_links.insert_one({
        "token": token,
        "subscription_id": sub["id"],
        "payment_session_id": result["payment_session_id"],
        "order_id": result["order_id"],
        "student_name": sub.get("student_name", ""),
        "center_name": sub.get("center_name") or sub.get("preferred_center", ""),
        "batch_name": sub.get("batch_name", ""),
        "plan": body.plan,
        "plan_label": plan_info["label"],
        "amount": net_amount,
        "amount_before_discount": plan_info["price"],
        "discount_pct": discount,
        "created_at": now_iso,
        "created_by": user.get("email"),
    })

    return {
        "subscription_id": sub["id"],
        "subscription_ref": sub.get("subscription_ref"),
        "student_name": sub.get("student_name"),
        "amount": net_amount,
        "amount_before_discount": plan_info["price"],
        "discount_pct": discount,
        "plan": body.plan,
        "plan_label": plan_info["label"],
        "token": token,
        # NOTE: `payment_link` is kept for backwards-compat but callers should
        # prefer building the frontend URL from `token` on the client side.
        "payment_link": result["payment_link"],
    }


@router.get("/future-skills/pay/{token}")
async def get_custom_payment_link(token: str):
    """Public lookup for a white-labeled payment link. Returns the payment
    session id + minimal metadata the frontend redirect page needs to open
    the Cashfree checkout, plus a paid-status flag so already-paid links
    can be short-circuited to the success page.
    """
    doc = await db.custom_payment_links.find_one({"token": token}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Payment link not found or expired")
    sub = await db.future_skills_subscriptions.find_one(
        {"id": doc["subscription_id"]},
        {"_id": 0, "payment_session_id": 1, "crm_status": 1, "payment_status": 1, "id": 1, "batch_name": 1},
    ) or {}

    # Compute a 24-hour expiry countdown for the branded /pay page.
    created_at = doc.get("created_at")
    expires_at = None
    if created_at:
        try:
            dt = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
            expires_at = (dt + timedelta(hours=24)).isoformat()
        except Exception:
            expires_at = None

    return {
        "token": token,
        "student_name": doc.get("student_name", ""),
        "center_name": doc.get("center_name", ""),
        "batch_name": doc.get("batch_name", "") or sub.get("batch_name", ""),
        "plan": doc.get("plan"),
        "plan_label": doc.get("plan_label"),
        "amount": doc.get("amount"),
        "amount_before_discount": doc.get("amount_before_discount"),
        "discount_pct": doc.get("discount_pct", 0),
        "payment_session_id": sub.get("payment_session_id") or doc.get("payment_session_id"),
        "subscription_id": doc.get("subscription_id"),
        "already_paid": (sub.get("crm_status") == "active") or (sub.get("payment_status") == "paid"),
        "created_at": created_at,
        "expires_at": expires_at,
    }



@router.get("/future-skills/verify/{subscription_id}")
async def verify_payment(subscription_id: str):
    sub = await db.future_skills_subscriptions.find_one({"id": subscription_id}, {"_id": 0})
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")

    if sub.get("crm_status") == "active":
        return {"status": "PAID", "subscription": sub}

    order_id = sub.get("order_id")
    if not order_id:
        return {"status": "pending", "subscription": sub}

    try:
        resp = await asyncio.to_thread(
            _cf_client().PGFetchOrder, CASHFREE_API_VERSION, order_id, None
        )
        if resp.data:
            order_status = resp.data.order_status
            if order_status == "PAID" and sub.get("crm_status") != "active":
                now_iso = datetime.now(timezone.utc).isoformat()
                pay_m = _derive_payment_month(now_iso, sub.get("payment_month"))
                update = {
                    "payment_status": "paid",
                    "crm_status": "active",
                    "amount_paid": sub["amount"],
                    "payment_date": now_iso,
                    "payment_month": pay_m,
                    "paid_at": now_iso,
                    "subscription_start": now_iso,
                    "payment_ledger": [{
                        "amount": float(sub.get("amount") or 0),
                        "payment_date": now_iso,
                        "payment_month": pay_m,
                        "plan": sub.get("plan") or "monthly",
                        "type": "initial",
                    }],
                    "updated_at": now_iso,
                }
                await db.future_skills_subscriptions.update_one({"id": subscription_id}, {"$set": update})
                sub.update(update)
                try:
                    from .notifications import send_whatsapp_notification
                    first_name = (sub.get("student_name") or "").split()[0] or "there"
                    await send_whatsapp_notification(
                        phone=sub.get("parent_phone", ""),
                        template_key="future_skills_subscribed",
                        params=[first_name, sub.get("plan_label", ""), sub.get("subscription_ref", "")],
                        user_name=first_name,
                    )
                except Exception as wa_err:
                    logging.info(f"[future-skills] WA welcome skipped: {wa_err}")
            return {"status": order_status, "subscription": sub}
    except Exception as e:
        logging.warning(f"[future-skills] verify error: {e}")
    return {"status": sub.get("payment_status", "pending"), "subscription": sub}


@router.post("/admin/future-skills/reconcile-payments")
async def admin_reconcile_payments(user: dict = Depends(get_current_user)):
    """Rescue endpoint — walks every subscription that is NOT yet `active` but has
    an `order_id`, asks Cashfree for the latest order status, and promotes any
    order that shows PAID up to `crm_status='active'`.

    Fixes the recurring "customer paid but not showing under Active Customers"
    problem when the Cashfree webhook can't reach us (network / DNS) OR the
    customer closes the tab before the success page fires the verify poll.
    """
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    query = {
        "crm_status": {"$ne": "active"},
        "order_id": {"$exists": True, "$nin": [None, ""]},
    }
    updated = 0
    checked = 0
    errors: list = []
    async for sub in db.future_skills_subscriptions.find(query, {"_id": 0}):
        checked += 1
        order_id = sub.get("order_id")
        try:
            resp = await asyncio.to_thread(
                _cf_client().PGFetchOrder, CASHFREE_API_VERSION, order_id, None
            )
            if not resp.data:
                continue
            if resp.data.order_status == "PAID":
                now = datetime.now(timezone.utc).isoformat()
                await db.future_skills_subscriptions.update_one(
                    {"id": sub["id"]},
                    {"$set": {
                        "payment_status": "paid",
                        "crm_status": "active",
                        "amount_paid": sub.get("amount"),
                        "paid_at": now,
                        "subscription_start": sub.get("subscription_start") or now,
                        "updated_at": now,
                        "reconciled_at": now,
                        "reconciled_by": user.get("email"),
                    }},
                )
                updated += 1
        except Exception as e:
            errors.append({"order_id": order_id, "error": str(e)[:120]})
    return {"checked": checked, "updated": updated, "errors": errors}


@router.post("/future-skills/webhook")
async def cashfree_webhook(request: Request):
    try:
        payload = await request.json()
        order = payload.get("data", {}).get("order", {})
        order_id = order.get("order_id")
        order_status = order.get("order_status")
        if not order_id:
            return {"status": "ignored"}
        if order_status == "PAID":
            sub = await db.future_skills_subscriptions.find_one({"order_id": order_id}, {"_id": 0})
            if sub and sub.get("crm_status") != "active":
                await db.future_skills_subscriptions.update_one(
                    {"order_id": order_id},
                    {"$set": {
                        "payment_status": "paid",
                        "crm_status": "active",
                        "amount_paid": sub["amount"],
                        "paid_at": datetime.now(timezone.utc).isoformat(),
                        "subscription_start": datetime.now(timezone.utc).isoformat(),
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }},
                )
        return {"status": "ok"}
    except Exception as e:
        logging.warning(f"[future-skills] webhook err: {e}")
        return {"status": "error"}


# ── Admin CRM endpoints ───────────────────────────────────────────────────
@router.get("/admin/future-skills/trials")
async def admin_list_trials(
    status: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    center_id: Optional[str] = Query(None),
    assignee: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    query: dict = {}
    # Trials list only shows actually booked trials — leads that haven't been
    # scheduled, lost trials, and converted trials live in their own tabs.
    BOOKED_STATUSES = ["scheduled", "trial_scheduled", "rescheduled", "completed", "absent"]
    if status and status != "all":
        if status == "scheduled":
            query["crm_status"] = {"$in": ["scheduled", "trial_scheduled"]}
        elif status == "completed":
            query["crm_status"] = "completed"
        else:
            query["crm_status"] = status
    else:
        query["crm_status"] = {"$in": BOOKED_STATUSES}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        query["$or"] = [
            {"trial_ref": rx}, {"student_name": rx}, {"parent_name": rx},
            {"parent_phone": rx}, {"parent_email": rx},
        ]
    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    if effective_cid:
        query["center_id"] = effective_cid
    query.update(_assignee_q(user, assignee))
    cursor = db.future_skills_trials.find(query, {"_id": 0}).sort("created_at", -1).limit(500)
    rows = [r async for r in cursor]
    dup_extra = _annotate_duplicates(rows, "trials")
    scope_q = {**({"center_id": scope_cid} if scope_cid else {}), **_assignee_q(user, assignee)}
    total = await db.future_skills_trials.count_documents({**scope_q, "crm_status": {"$in": BOOKED_STATUSES}})
    scheduled_count   = await db.future_skills_trials.count_documents({**scope_q, "crm_status": {"$in": ["scheduled", "trial_scheduled"]}})
    rescheduled_count = await db.future_skills_trials.count_documents({**scope_q, "crm_status": "rescheduled"})
    completed_count   = await db.future_skills_trials.count_documents({**scope_q, "crm_status": "completed"})
    followup_count    = await db.future_skills_trials.count_documents({**scope_q, "crm_status": "followup"})
    absent_count      = await db.future_skills_trials.count_documents({**scope_q, "crm_status": "absent"})
    return {
        "trials": rows,
        "stats": {
            "total": total,
            "scheduled": scheduled_count,
            "rescheduled": rescheduled_count,
            "completed": completed_count,
            "followup": followup_count,
            "absent": absent_count,
            "duplicates": dup_extra,
        },
    }


@router.get("/admin/future-skills/subscriptions")
async def admin_list_subs(
    status: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    center_id: Optional[str] = Query(None),
    assignee: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    query: dict = {}
    if status and status != "all":
        if status == "active":
            query["crm_status"] = "active"
        elif status == "lead":
            query["crm_status"] = {"$ne": "active"}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        query["$or"] = [
            {"subscription_ref": rx}, {"student_name": rx}, {"parent_name": rx},
            {"parent_phone": rx}, {"parent_email": rx},
        ]
    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    if effective_cid:
        query["center_id"] = effective_cid
    query.update(_assignee_q(user, assignee))
    cursor = db.future_skills_subscriptions.find(query, {"_id": 0}).sort("created_at", -1).limit(500)
    rows = [r async for r in cursor]
    for r in rows:
        if not r.get("payment_month") and r.get("payment_date"):
            r["payment_month"] = _derive_payment_month(r.get("payment_date"))
    dup_extra = _annotate_duplicates(rows, "customers")
    scope_q = {**({"center_id": scope_cid} if scope_cid else {}), **_assignee_q(user, assignee)}
    total = await db.future_skills_subscriptions.count_documents(scope_q)
    active = await db.future_skills_subscriptions.count_documents({**scope_q, "crm_status": "active"})
    revenue_pipeline = await db.future_skills_subscriptions.aggregate([
        {"$match": {**scope_q, "crm_status": "active", "payment_status": {"$nin": ["refunded", "pending", "failed", "cancelled"]}}},
        {"$group": {"_id": None, "sum": {"$sum": {"$ifNull": ["$amount_paid", "$amount"]}}}},
    ]).to_list(1)
    revenue = revenue_pipeline[0]["sum"] if revenue_pipeline else 0
    return {
        "subscriptions": rows,
        "stats": {
            "total": total, "active": active, "leads": total - active,
            "revenue": revenue,
            "duplicates": dup_extra,
        },
    }


# ── Admin update endpoints ────────────────────────────────────────────────
class TrialUpdate(BaseModel):
    crm_status: Optional[str] = None
    trial_status: Optional[str] = None
    notes: Optional[str] = None
    assigned_center: Optional[str] = None
    scheduled_at: Optional[str] = None
    center_id: Optional[str] = None
    batch_id: Optional[str] = None
    student_name: Optional[str] = None
    age_group: Optional[str] = None
    source: Optional[str] = None
    # Excel-style row highlight ("", yellow, green, red, blue, purple, pink, gray)
    row_color: Optional[str] = None


@router.patch("/admin/future-skills/trials/{trial_id}", dependencies=[Depends(_owner_guard)])
async def admin_update_trial(trial_id: str, data: TrialUpdate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    update = {k: v for k, v in data.model_dump(exclude_none=True).items()}
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    # Enrich centre / batch name so the row display doesn't have to look them up
    if "center_id" in update and update["center_id"]:
        c = await db.centers.find_one({"id": update["center_id"]}, {"_id": 0, "name": 1, "location": 1})
        if c:
            update["center_name"] = c.get("name", "")
            update["preferred_center"] = c.get("name", "")
    if "batch_id" in update and update["batch_id"]:
        b = await db.future_skills_batches.find_one({"id": update["batch_id"]}, {"_id": 0, "name": 1})
        if b:
            update["batch_name"] = b.get("name", "")
    # Keep payment_month synced when payment_date updates unless explicitly provided
    if "payment_month" in update:
        pm = (update["payment_month"] or "").strip()
        if pm and not re.match(r"^\d{4}-\d{2}$", pm):
            raise HTTPException(status_code=400, detail="payment_month must be YYYY-MM")
        update["payment_month"] = pm
    elif "payment_date" in update and update["payment_date"]:
        derived = _derive_payment_month(update["payment_date"])
        if derived:
            update["payment_month"] = derived
    update["updated_at"] = datetime.now(timezone.utc).isoformat()
    res = await db.future_skills_trials.update_one({"id": trial_id}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Trial not found")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    return {"trial": trial}


_ALLOWED_FS_PAYMENT_STATUSES = {"pending", "paid", "refunded", "failed", "cancelled"}


class SubscriptionUpdate(BaseModel):
    crm_status: Optional[str] = None
    notes: Optional[str] = None
    assigned_center: Optional[str] = None
    plan: Optional[str] = None
    payment_status: Optional[str] = None
    amount_paid: Optional[float] = None
    payment_date: Optional[str] = None
    payment_month: Optional[str] = None
    renewal_date: Optional[str] = None
    refund_reason: Optional[str] = None
    refunded_at: Optional[str] = None
    parent_name: Optional[str] = None
    parent_phone: Optional[str] = None
    parent_email: Optional[str] = None
    student_name: Optional[str] = None
    student_grade: Optional[str] = None
    center_id: Optional[str] = None
    batch_id: Optional[str] = None
    row_color: Optional[str] = None


class RefundSubscriptionRequest(BaseModel):
    reason: Optional[str] = None
    crm_status: Optional[str] = None


@router.patch("/admin/future-skills/subscriptions/{sub_id}", dependencies=[Depends(_owner_guard)])
async def admin_update_sub(sub_id: str, data: SubscriptionUpdate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    update = {k: v for k, v in data.model_dump(exclude_none=True).items()}
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    if "payment_status" in update:
        ps = str(update["payment_status"] or "").strip().lower()
        if ps not in _ALLOWED_FS_PAYMENT_STATUSES:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid payment_status '{ps}'. Allowed: {', '.join(sorted(_ALLOWED_FS_PAYMENT_STATUSES))}",
            )
        update["payment_status"] = ps
    # If plan changed, refresh derived labels
    if "plan" in update:
        if update["plan"] not in PLANS:
            raise HTTPException(status_code=400, detail="Invalid plan")
        plan_info = PLANS[update["plan"]]
        update["plan_label"] = plan_info["label"]
        update["billing_cycle"] = plan_info["billing_cycle"]
        update["monthly_equivalent"] = plan_info["monthly_equivalent"]
    # Enrich centre / batch names for the row display
    if "center_id" in update and update["center_id"]:
        c = await db.centers.find_one({"id": update["center_id"]}, {"_id": 0, "name": 1})
        if c:
            update["center_name"] = c.get("name", "")
            update["preferred_center"] = c.get("name", "")
    if "batch_id" in update and update["batch_id"]:
        b = await db.future_skills_batches.find_one({"id": update["batch_id"]}, {"_id": 0, "name": 1})
        if b:
            update["batch_name"] = b.get("name", "")
    # Keep payment_month synced when payment_date updates unless explicitly provided
    if "payment_month" in update:
        pm = (update["payment_month"] or "").strip()
        if pm and not re.match(r"^\d{4}-\d{2}$", pm):
            raise HTTPException(status_code=400, detail="payment_month must be YYYY-MM")
        update["payment_month"] = pm
    elif "payment_date" in update and update["payment_date"]:
        derived = _derive_payment_month(update["payment_date"])
        if derived:
            update["payment_month"] = derived

    existing = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Subscription not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    if update.get("payment_status") == "refunded":
        update.setdefault("amount_paid", 0.0)
        update.setdefault("refunded_at", now_iso)
        update["payment_ledger"] = []
    else:
        ledger = existing.get("payment_ledger")
        if isinstance(ledger, list) and ledger and any(k in update for k in ("amount_paid", "payment_date", "payment_month", "plan")):
            if len(ledger) == 1:
                entry = dict(ledger[0])
                if "amount_paid" in update:
                    entry["amount"] = float(update["amount_paid"] or 0)
                if "payment_date" in update:
                    entry["payment_date"] = update["payment_date"]
                if "payment_month" in update:
                    entry["payment_month"] = update["payment_month"]
                if "plan" in update:
                    entry["plan"] = update["plan"]
                update["payment_ledger"] = [entry]
            elif "amount_paid" in update:
                new_tot = float(update["amount_paid"] or 0)
                prior_sum = sum(float(p.get("amount") or 0) for p in ledger[:-1])
                if new_tot >= prior_sum:
                    last_entry = dict(ledger[-1])
                    last_entry["amount"] = round(new_tot - prior_sum, 2)
                    if "payment_date" in update:
                        last_entry["payment_date"] = update["payment_date"]
                    if "payment_month" in update:
                        last_entry["payment_month"] = update["payment_month"]
                    update["payment_ledger"] = [*ledger[:-1], last_entry]
                else:
                    # Manual override reduced below prior ledger sum — reset to single entry
                    update["payment_ledger"] = [{
                        "amount": new_tot,
                        "payment_date": update.get("payment_date") or existing.get("payment_date"),
                        "payment_month": update.get("payment_month") or existing.get("payment_month") or "",
                        "plan": update.get("plan") or existing.get("plan") or "monthly",
                        "type": "manual",
                    }]

    update["updated_at"] = now_iso
    await db.future_skills_subscriptions.update_one({"id": sub_id}, {"$set": update})
    sub = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    return {"subscription": sub}


@router.post("/admin/future-skills/subscriptions/{sub_id}/refund", dependencies=[Depends(_owner_guard)])
async def admin_refund_sub(
    sub_id: str,
    data: Optional[RefundSubscriptionRequest] = None,
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    existing = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Subscription not found")
    now_iso = datetime.now(timezone.utc).isoformat()
    set_fields: Dict[str, Any] = {
        "payment_status": "refunded",
        "amount_paid": 0.0,
        "payment_ledger": [],
        "refunded_at": now_iso,
        "updated_at": now_iso,
    }
    if data and data.reason:
        set_fields["refund_reason"] = data.reason.strip()
    if data and data.crm_status:
        set_fields["crm_status"] = data.crm_status.strip()
    await db.future_skills_subscriptions.update_one({"id": sub_id}, {"$set": set_fields})
    sub = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    return {"subscription": sub}


# ══════════════════════════════════════════════════════════════════════════
# LEADS · MANUAL ADD · IMPORT · RENEWALS · LOST
# ══════════════════════════════════════════════════════════════════════════
from fastapi import UploadFile, File, Form, Body
from io import BytesIO


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def _now_iso() -> str:
    return _iso(datetime.now(timezone.utc))


def _parse_date(s: Optional[str]) -> Optional[datetime]:
    """Best-effort parse of an ISO date/datetime string → UTC datetime."""
    if not s:
        return None
    try:
        # Handle both "2026-03-15" and full ISO datetimes
        if "T" in s:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        else:
            dt = datetime.strptime(s, "%Y-%m-%d")
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


def _add_months(base: datetime, months: int) -> datetime:
    """Add N months to a datetime (approx — uses 30-day months for consistency)."""
    return base + timedelta(days=30 * months)


def _norm_phone(p: str) -> str:
    if not p:
        return ""
    return re.sub(r"\D", "", str(p))


def _tail10(p: str) -> str:
    """Canonical 10-digit Indian phone key for duplicate matching."""
    d = _norm_phone(p)
    return d[-10:] if len(d) >= 10 else d


def _derive_payment_month(payment_date_val, explicit_month: Optional[str] = None) -> str:
    """Return YYYY-MM from explicit payment_month or payment_date string/datetime."""
    exp = (explicit_month or "").strip()
    if exp and re.match(r"^\d{4}-\d{2}$", exp):
        return exp
    if isinstance(payment_date_val, datetime):
        return payment_date_val.strftime("%Y-%m")
    if isinstance(payment_date_val, str):
        s = payment_date_val.strip()
        m = re.match(r"^(\d{4}-\d{2})", s)
        if m:
            return m.group(1)
        dt = _parse_date(s)
        if dt:
            return dt.strftime("%Y-%m")
    return ""


FS_PAID_SUB_QUERY = {
    "crm_status": {"$ne": "renewed_archived"},
    "payment_status": {"$nin": ["refunded", "pending", "failed", "cancelled"]},
    "$or": [{"payment_status": "paid"}, {"amount_paid": {"$gt": 0}}, {"payment_ledger.0": {"$exists": True}}],
}


def iter_fs_sub_payment_slices(sub: dict) -> list[dict]:
    """Return normalized payment slices for a Future Skills subscription.

    Each slice is `{amount, payment_month, payment_date, plan}`. Uses
    `payment_ledger` when present (preserving initial + renewal payments across
    their respective months); falls back once to top-level `amount_paid` /
    `amount` for legacy records so historical totals are never double-counted.
    Excludes archived duplicates (`renewed_archived`) and unpaid/pending/refunded rows.
    """
    if str(sub.get("crm_status") or "").lower() == "renewed_archived":
        return []
    pay_st = str(sub.get("payment_status") or "").lower()
    if pay_st in ("refunded", "pending", "failed", "cancelled"):
        return []
    ledger = sub.get("payment_ledger")
    if isinstance(ledger, list) and ledger:
        out = []
        for p in ledger:
            amt = float(p.get("amount") or 0)
            if amt <= 0:
                continue
            p_date = p.get("payment_date") or sub.get("payment_date") or sub.get("paid_at") or sub.get("created_at")
            p_month = (p.get("payment_month") or "").strip() or _derive_payment_month(p_date)
            out.append({
                "amount": amt,
                "payment_month": p_month,
                "payment_date": p_date,
                "plan": (p.get("plan") or sub.get("plan") or "monthly").lower(),
            })
        return out
    if pay_st == "paid" or float(sub.get("amount_paid") or 0) > 0:
        amt = float(sub.get("amount_paid") or sub.get("amount") or 0)
        if amt <= 0:
            return []
        p_date = sub.get("payment_date") or sub.get("paid_at") or sub.get("created_at")
        p_month = (sub.get("payment_month") or "").strip() or _derive_payment_month(p_date)
        return [{
            "amount": amt,
            "payment_month": p_month,
            "payment_date": p_date,
            "plan": (sub.get("plan") or "monthly").lower(),
        }]
    return []


def _cost_month_q(month: Optional[str]) -> dict:
    """Match Future Skills expenses in `school_expenses` for YYYY-MM using
    `payment_month` when set, falling back to `expense_date` prefix."""
    if not month or not re.match(r"^\d{4}-\d{2}$", month):
        return {}
    return {
        "$or": [
            {"payment_month": month},
            {"payment_month": {"$in": [None, ""]}, "expense_date": {"$regex": f"^{month}"}},
        ]
    }


def _compute_hourly_travel_cost(hours: float, hourly_rate: float, travel_expense: float) -> tuple[float, float]:
    """Compute (teaching_amount, total_amount) = (hours * hourly_rate, hours * hourly_rate + travel_expense)."""
    h = max(0.0, float(hours or 0.0))
    r = max(0.0, float(hourly_rate or 0.0))
    t = max(0.0, float(travel_expense or 0.0))
    teaching = round(h * r, 2)
    return teaching, round(teaching + t, 2)


def _student_match_key(name: str) -> str:
    """Canonical key for student names: matches 'Diara Shah' and 'Diara Rishit Shah'."""
    tokens = re.findall(r"[a-z0-9]+", (name or "").lower())
    if not tokens:
        return ""
    if len(tokens) == 1:
        return tokens[0]
    return f"{tokens[0]}_{tokens[-1]}"


def _duplicate_key(row: dict, entity: str) -> Optional[str]:
    if entity == "leads":
        k = _tail10(row.get("phone") or "")
        return k or None
    phone_k = _tail10(row.get("parent_phone") or row.get("phone") or "")
    if not phone_k:
        return None
    skey = _student_match_key(row.get("student_name") or "")
    return f"{phone_k}::{skey}" if skey else phone_k


def _annotate_duplicates(rows: list, entity: str) -> int:
    """Annotate `is_duplicate` + `duplicate_count` in-place; return extra duplicate count."""
    from collections import Counter
    counts = Counter()
    keys = []
    for r in rows:
        k = _duplicate_key(r, entity)
        keys.append(k)
        if k:
            counts[k] += 1
    extra = 0
    for r, k in zip(rows, keys):
        c = counts.get(k, 1) if k else 1
        r["is_duplicate"] = c > 1
        r["duplicate_count"] = c
    for c in counts.values():
        if c > 1:
            extra += (c - 1)
    return extra


async def _find_existing_duplicate(
    coll,
    phone_field: str,
    phone_val: str,
    student_name: Optional[str] = None,
    extra_filter: Optional[dict] = None,
) -> Optional[dict]:
    """Find an existing record matching normalized last-10 phone (and optional student_name)."""
    t10 = _tail10(phone_val)
    if not t10:
        return None
    q: dict = {phone_field: {"$regex": f"{re.escape(t10)}$"}}
    if extra_filter:
        q.update(extra_filter)
    candidates = await coll.find(q, {"_id": 0}).limit(25).to_list(25)
    if not candidates:
        return None
    if student_name is None:
        return candidates[0]
    target_exact = " ".join((student_name or "").strip().lower().split())
    target_short = _student_match_key(student_name or "")
    if not target_exact:
        return candidates[0]
    for c in candidates:
        cand_raw = c.get("student_name") or ""
        cand_exact = " ".join(cand_raw.strip().lower().split())
        cand_short = _student_match_key(cand_raw)
        if cand_exact == target_exact or (target_short and cand_short == target_short):
            return c
    return None


# ── SOURCE LINK ENDPOINTS ─────────────────────────────────────────────────
@router.get("/admin/future-skills/source-links")
async def admin_list_source_links(user: dict = Depends(get_current_user)):
    """Return all source links with rolled-up metrics.

    A source link creates a URL like `/future-skills/s/<slug>` that pre-tags any
    subsequent lead / trial / customer created from that landing hit. We roll
    up views, leads, trials, converted customers and lost outcomes per slug.
    """
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    links = await db.future_skills_source_links.find({}, {"_id": 0}).sort("created_at", -1).to_list(None)
    for link in links:
        slug = link.get("slug", "")
        # Match by source (display name) OR source_ref (slug) so historical entries surface too
        name = link.get("name", "")
        q = {"$or": [{"source": name}, {"source_ref": slug}, {"source": slug}]}
        link["metrics"] = {
            "views":      int(link.get("views", 0) or 0),
            "leads":      await db.future_skills_leads.count_documents(q),
            "trials":     await db.future_skills_trials.count_documents(q),
            "converted":  await db.future_skills_subscriptions.count_documents({**q, "crm_status": "active"}),
            "lost":       (await db.future_skills_leads.count_documents({**q, "status": "lost"}))
                        + (await db.future_skills_trials.count_documents({**q, "crm_status": "lost"}))
                        + (await db.future_skills_subscriptions.count_documents({**q, "crm_status": "lost"})),
        }
    return {"source_links": links}


@router.post("/admin/future-skills/source-links")
async def admin_create_source_link(data: SourceLinkCreate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    slug = _slugify(data.slug or data.name)
    existing = await db.future_skills_source_links.find_one({"slug": slug})
    if existing:
        raise HTTPException(status_code=400, detail=f"A source link with slug '{slug}' already exists")
    doc = {
        "id": str(uuid.uuid4()),
        "name": data.name.strip(),
        "slug": slug,
        "notes": (data.notes or "").strip(),
        "views": 0,
        "created_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_source_links.insert_one(doc)
    doc.pop("_id", None)
    return {"source_link": doc}


@router.delete("/admin/future-skills/source-links/{link_id}")
async def admin_delete_source_link(link_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_source_links.delete_one({"id": link_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Source link not found")
    return {"deleted": True}


@router.get("/public/future-skills/source-links/{slug}")
async def public_get_source_link(slug: str):
    """Public: look up a source link (used by landing page to display context)
    and register a landing-page view for that slug."""
    link = await db.future_skills_source_links.find_one({"slug": slug}, {"_id": 0})
    if not link:
        raise HTTPException(status_code=404, detail="Source not found")
    await db.future_skills_source_links.update_one(
        {"slug": slug}, {"$inc": {"views": 1}, "$set": {"last_view_at": _now_iso()}},
    )
    return {"source_link": {"slug": link["slug"], "name": link["name"]}}


# ── LEADS ─────────────────────────────────────────────────────────────────
class LeadCreate(BaseModel):
    name: Optional[str] = Field(default="", max_length=120)
    phone: str = Field(..., min_length=6, max_length=20)
    email: Optional[str] = Field(default="", max_length=120)
    source: Optional[str] = Field(default="", max_length=80)
    city: Optional[str] = Field(default="", max_length=80)
    notes: Optional[str] = Field(default="", max_length=1000)
    child_age: Optional[str] = Field(default="", max_length=20)
    child_grade: Optional[str] = Field(default="", max_length=20)
    status: Optional[str] = Field(default="new", max_length=32)
    center_id: Optional[str] = Field(default="", max_length=64)
    batch_id: Optional[str] = Field(default="", max_length=64)
    allow_duplicate: Optional[bool] = False


class LeadUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    source: Optional[str] = None
    city: Optional[str] = None
    notes: Optional[str] = None
    child_age: Optional[str] = None
    child_grade: Optional[str] = None
    status: Optional[str] = None
    center_id: Optional[str] = None
    batch_id: Optional[str] = None
    row_color: Optional[str] = None


@router.post("/admin/future-skills/leads")
async def admin_create_lead(data: LeadCreate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    norm_phone = _norm_phone(data.phone)
    if not data.allow_duplicate:
        existing = await _find_existing_duplicate(db.future_skills_leads, "phone", norm_phone)
        if existing:
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate entry: Lead {existing.get('lead_ref') or existing.get('name')} already exists with phone {norm_phone}",
            )
    lead_id = str(uuid.uuid4())
    lead_ref = await _next_ref("FSL")
    # Auto-scope: if user is a fs_center_owner, force their center_id
    scope_cid = _fs_scope_center_id(user)
    center_id_final = scope_cid or (data.center_id or "")
    # Resolve source: if user typed a known slug, expand to display name
    source_display = await _resolve_source_name(data.source) if data.source else ""
    doc = {
        "id": lead_id,
        "lead_ref": lead_ref,
        "program_key": PROGRAM_KEY,
        "name": (data.name or "").strip(),
        "phone": _norm_phone(data.phone),
        "email": (data.email or "").strip().lower(),
        "source": source_display or (data.source or "").strip(),
        "city": (data.city or "").strip(),
        "notes": (data.notes or "").strip(),
        "child_age": (data.child_age or "").strip(),
        "child_grade": (data.child_grade or "").strip(),
        "status": (data.status or "new").strip() or "new",
        "center_id": center_id_final,
        "batch_id": (data.batch_id or "").strip(),
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_leads.insert_one(doc)
    doc.pop("_id", None)
    return {"lead": doc}


@router.get("/admin/future-skills/leads")
async def admin_list_leads(
    status: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    center_id: Optional[str] = Query(None),
    assignee: Optional[str] = Query(None),
    page: Optional[int] = Query(None, ge=1),
    limit: Optional[int] = Query(None, ge=1),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    query: dict = {}
    # Active sub-statuses that count as "still in play" for the Leads tab.
    #   new         → freshly added
    #   followup    → call-back scheduled
    #   no_answer   → couldn't reach the parent yet
    #   interested  → parent expressed interest (moves closer to Trial)
    # (`incorrect_number` and `not_interested` now drop straight to Lost.)
    ACTIVE_STATUSES = ["new", "followup", "no_answer", "interested"]
    if status and status != "all":
        if status == "active":
            query["status"] = {"$in": ACTIVE_STATUSES}
        else:
            query["status"] = status
    else:
        # Default: only show leads that are still in play (exclude converted / lost)
        query["status"] = {"$in": ACTIVE_STATUSES}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        query["$or"] = [
            {"lead_ref": rx}, {"name": rx}, {"phone": rx},
            {"email": rx}, {"source": rx}, {"city": rx},
        ]
    # Centre scope + filter
    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    if effective_cid:
        query["center_id"] = effective_cid
    query.update(_assignee_q(user, assignee))
    total_matching = await db.future_skills_leads.count_documents(query)
    cursor = db.future_skills_leads.find(query, {"_id": 0}).sort("created_at", -1)
    if limit is not None and limit > 0:
        p = max(1, page or 1)
        cursor = cursor.skip((p - 1) * limit).limit(limit)
    else:
        cursor = cursor.limit(1000)
    rows = [r async for r in cursor]
    dup_extra = _annotate_duplicates(rows, "leads")
    scope_q = {**({"center_id": scope_cid} if scope_cid else {}), **_assignee_q(user, assignee)}
    total = await db.future_skills_leads.count_documents(scope_q)
    active = await db.future_skills_leads.count_documents({**scope_q, "status": {"$in": ACTIVE_STATUSES}})
    new_count = await db.future_skills_leads.count_documents({**scope_q, "status": "new"})
    followup_count = await db.future_skills_leads.count_documents({**scope_q, "status": "followup"})
    no_answer_count = await db.future_skills_leads.count_documents({**scope_q, "status": "no_answer"})
    interested_count = await db.future_skills_leads.count_documents({**scope_q, "status": "interested"})
    lost = await db.future_skills_leads.count_documents({**scope_q, "status": "lost"})
    return {
        "leads": rows,
        "page": page or 1,
        "limit": limit or len(rows),
        "total": total_matching,
        "total_pages": math.ceil(total_matching / limit) if (limit and limit > 0) else 1,
        "stats": {
            "total": total,
            "active": active,
            "new": new_count,
            "followup": followup_count,
            "no_answer": no_answer_count,
            "interested": interested_count,
            "lost": lost,
            "showing": len(rows),
            "duplicates": dup_extra,
        },
    }


@router.patch("/admin/future-skills/leads/{lead_id}", dependencies=[Depends(_owner_guard)])
async def admin_update_lead(lead_id: str, data: LeadUpdate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    update = {k: v for k, v in data.model_dump(exclude_none=True).items()}
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    if "phone" in update:
        update["phone"] = _norm_phone(update["phone"])
    if "email" in update:
        update["email"] = (update["email"] or "").lower()
    update["updated_at"] = _now_iso()
    res = await db.future_skills_leads.update_one({"id": lead_id}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
    lead = await db.future_skills_leads.find_one({"id": lead_id}, {"_id": 0})
    return {"lead": lead}


@router.delete("/admin/future-skills/leads/{lead_id}", dependencies=[Depends(_owner_guard)])
async def admin_delete_lead(lead_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_leads.delete_one({"id": lead_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
    return {"deleted": True}


class BulkDeleteLeads(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=1000)


@router.post("/admin/future-skills/leads/bulk-delete")
async def admin_bulk_delete_leads(body: BulkDeleteLeads, user: dict = Depends(get_current_user)):
    """Bulk-delete leads by id list (admin-only). Returns the deleted count."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_leads.delete_many({"id": {"$in": body.ids}, **_assignee_q(user)})
    return {"deleted": res.deleted_count, "requested": len(body.ids)}


class MarkLostBody(BaseModel):
    reason: str = Field(..., min_length=1, max_length=500)
    reason_category: Optional[str] = Field(default="", max_length=120)


@router.post("/admin/future-skills/leads/{lead_id}/mark-lost", dependencies=[Depends(_owner_guard)])
async def admin_lead_mark_lost(lead_id: str, data: MarkLostBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_leads.update_one(
        {"id": lead_id},
        {"$set": {
            "status": "lost",
            "lost_reason": data.reason.strip(),
            "lost_reason_category": (data.reason_category or "").strip(),
            "lost_at": _now_iso(),
            "lost_by": user.get("email"),
            "updated_at": _now_iso(),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
    lead = await db.future_skills_leads.find_one({"id": lead_id}, {"_id": 0})
    return {"lead": lead}


@router.post("/admin/future-skills/leads/{lead_id}/convert-to-trial", dependencies=[Depends(_owner_guard)])
async def admin_lead_to_trial(lead_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    lead = await db.future_skills_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    trial_id = str(uuid.uuid4())
    trial_ref = await _next_ref("FST")
    now = _now_iso()
    trial_doc = {
        "id": trial_id,
        "trial_ref": trial_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": lead.get("name", ""),
        "parent_phone": lead.get("phone", ""),
        "parent_email": lead.get("email", "") or f"{lead.get('phone','x')}@lead.oll.co",
        "student_name": lead.get("name", ""),
        "student_grade": lead.get("child_grade", ""),
        "preferred_center": "",
        "center_id": lead.get("center_id", ""),
        "preferred_skill": "",
        "notes": lead.get("notes", ""),
        "source_ref": lead.get("source", ""),
        "trial_status": "requested",
        # Mark as "scheduled" so the trial IS visible in the Free Trials tab
        # immediately after Move-to-Trial. Admin can then set the real date /
        # batch via the Trials tab. Previously this was `trial_lead` which was
        # filtered OUT of the default view → the lead appeared to vanish.
        "crm_status": "scheduled",
        "return_count": 1,
        "assignee_id": lead.get("assignee_id"), "assignee_name": lead.get("assignee_name"),
        "source_lead_id": lead_id,
        "created_at": now,
        "updated_at": now,
        "created_by": user.get("email"),
    }
    await db.future_skills_trials.insert_one(trial_doc)

    await db.future_skills_leads.update_one(
        {"id": lead_id},
        {"$set": {
            "status": "converted",
            "converted_trial_id": trial_id,
            "converted_at": now,
            # Track first-contact if not already set (used for the
            # avg-time-to-first-contact report metric).
            **({"first_contact_at": now} if not lead.get("first_contact_at") else {}),
            "updated_at": now,
        }},
    )
    await _send_trial_booking_confirmation(trial_doc)
    trial_doc.pop("_id", None)
    return {"trial": trial_doc}


# ── FOLLOWUP (Leads & Trials) ─────────────────────────────────────────────
class FollowupBody(BaseModel):
    next_date: Optional[str] = Field(default="", max_length=40)  # ISO date/datetime
    note: Optional[str] = Field(default="", max_length=1000)
    # Extended outcome vocabulary (drives auto status bump in _record_followup):
    #   called | no_answer | incorrect_number | interested | not_interested
    outcome: Optional[str] = Field(default="", max_length=32)


async def _record_followup(collection, entity_id: str, data: "FollowupBody", user: dict, id_field: str = "id", status_field: Optional[str] = None):
    doc = await collection.find_one({id_field: entity_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Record not found")
    entry = {
        "at": _now_iso(),
        "by": user.get("email"),
        "next_date": (data.next_date or "").strip(),
        "note": (data.note or "").strip(),
        "outcome": (data.outcome or "").strip(),
    }
    update_set: dict = {
        "last_followup_at": entry["at"],
        "last_followup_note": entry["note"],
        "last_followup_outcome": entry["outcome"],
        "next_followup_date": entry["next_date"],
        "updated_at": _now_iso(),
    }
    # Record the FIRST follow-up time — used by the FS Reports metric
    # "avg time from lead added to first contact". Once set, never overwritten.
    if not doc.get("first_contact_at"):
        update_set["first_contact_at"] = entry["at"]
    # Auto-bump the entity's own status field based on the outcome:
    #   no_answer         → status='no_answer'  (in-play)
    #   incorrect_number  → status='lost' + lost_reason='incorrect_number' (drops out)
    #   interested        → status='interested' (in-play, new bucket)
    #   not_interested    → status='lost' + lost_reason='not_interested'   (drops out)
    # For any other outcome (called / blank) we fall back to
    # bumping fresh statuses to 'followup' as before.
    if status_field:
        current = (doc.get(status_field) or "").lower()
        outcome = entry["outcome"].lower()
        if outcome == "no_answer":
            update_set[status_field] = "no_answer"
        elif outcome == "incorrect_number":
            # Drop out of the pipeline — same treatment as not_interested.
            update_set[status_field] = "lost"
            update_set["lost_reason"] = "incorrect_number"
            update_set["lost_reason_category"] = "Incorrect Number"
            update_set["lost_at"] = entry["at"]
        elif outcome == "interested":
            update_set[status_field] = "interested"
        elif outcome == "not_interested":
            # Mark as lost — this is the CRM sink for "Not Interested".
            update_set[status_field] = "lost"
            update_set["lost_reason"] = "not_interested"
            update_set["lost_at"] = entry["at"]
        elif current in ("", "new", "scheduled", "rescheduled", "trial_lead", "trial_scheduled"):
            update_set[status_field] = "followup"
    await collection.update_one(
        {id_field: entity_id},
        {"$set": update_set, "$push": {"followups": entry}},
    )
    return await collection.find_one({id_field: entity_id}, {"_id": 0})


@router.post("/admin/future-skills/leads/{lead_id}/followup", dependencies=[Depends(_owner_guard)])
async def admin_lead_followup(lead_id: str, data: FollowupBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    lead = await _record_followup(db.future_skills_leads, lead_id, data, user, status_field="status")
    return {"lead": lead}


@router.post("/admin/future-skills/trials/{trial_id}/followup", dependencies=[Depends(_owner_guard)])
async def admin_trial_followup(trial_id: str, data: FollowupBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    # For trials we DO NOT auto-bump the crm_status — trials must stay in
    # scheduled / rescheduled / completed. Followup history is still captured.
    trial = await _record_followup(db.future_skills_trials, trial_id, data, user)
    return {"trial": trial}


@router.post("/admin/future-skills/customers/{sub_id}/followup", dependencies=[Depends(_owner_guard)])
async def admin_customer_followup(sub_id: str, data: FollowupBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    sub = await _record_followup(db.future_skills_subscriptions, sub_id, data, user)
    return {"subscription": sub}


# ── NOTES (Leads / Trials / Customers) ─────────────────────────────────
class NoteBody(BaseModel):
    note: str = Field(..., min_length=1, max_length=2000)


_NOTE_COLLECTIONS = {
    "lead":     ("future_skills_leads",         "lead"),
    "trial":    ("future_skills_trials",        "trial"),
    "customer": ("future_skills_subscriptions", "subscription"),
}


@router.post("/admin/future-skills/{entity_type}/{entity_id}/notes", dependencies=[Depends(_owner_guard)])
async def admin_add_note(entity_type: str, entity_id: str, data: NoteBody, user: dict = Depends(get_current_user)):
    """Add a note to a Lead, Trial or Customer. All notes are kept as a
    running log on `notes_log[]`, and the most recent one is mirrored to
    `last_note` / `last_note_at` so table rows can show it inline without
    an extra fetch."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    if entity_type not in _NOTE_COLLECTIONS:
        raise HTTPException(status_code=400, detail=f"Unknown entity type '{entity_type}'")
    coll_name, resp_key = _NOTE_COLLECTIONS[entity_type]
    coll = getattr(db, coll_name)

    doc = await coll.find_one({"id": entity_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail=f"{entity_type.title()} not found")

    entry = {"at": _now_iso(), "by": user.get("email"), "note": data.note.strip()}
    await coll.update_one(
        {"id": entity_id},
        {
            "$set": {
                "last_note": entry["note"],
                "last_note_at": entry["at"],
                "last_note_by": entry["by"],
                "updated_at": _now_iso(),
            },
            "$push": {"notes_log": entry},
        },
    )
    updated = await coll.find_one({"id": entity_id}, {"_id": 0})
    return {resp_key: updated}


# ── DELETE (Batches — literal route must sit ABOVE the parameterised
# /admin/future-skills/{entity_type}/{entity_id} route or FastAPI will match
# `batches` as an entity type and shadow this handler.) ─────────────────
@router.delete("/admin/future-skills/batches/{bid}")
async def admin_delete_batch(bid: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_batches.delete_one({"id": bid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Batch not found")
    return {"deleted": True}


# ── DELETE (Leads / Trials / Customers) ────────────────────────────────
@router.delete("/admin/future-skills/{entity_type}/{entity_id}", dependencies=[Depends(_owner_guard)])
async def admin_delete_entity(entity_type: str, entity_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    if entity_type not in _NOTE_COLLECTIONS:
        raise HTTPException(status_code=400, detail=f"Unknown entity type '{entity_type}'")
    coll_name, _ = _NOTE_COLLECTIONS[entity_type]
    coll = getattr(db, coll_name)
    res = await coll.delete_one({"id": entity_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Record not found")
    return {"deleted": True}


# ── MARK TRIAL ATTENDED ────────────────────────────────────────────────
@router.post("/admin/future-skills/trials/{trial_id}/attend", dependencies=[Depends(_owner_guard)])
async def admin_trial_attend(trial_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_trials.update_one(
        {"id": trial_id},
        {"$set": {
            "trial_status": "attended",
            "crm_status": "completed",
            "attended_at": _now_iso(),
            "updated_at": _now_iso(),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Trial not found")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    return {"trial": trial}


# ── MARK TRIAL ABSENT (student did not show up) ────────────────────────
@router.post("/admin/future-skills/trials/{trial_id}/absent", dependencies=[Depends(_owner_guard)])
async def admin_trial_absent(trial_id: str, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_trials.update_one(
        {"id": trial_id},
        {"$set": {
            "trial_status": "absent",
            "crm_status": "absent",
            "absent_at": _now_iso(),
            "updated_at": _now_iso(),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Trial not found")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    return {"trial": trial}


# ── RESCHEDULE TRIAL (row-action) ──────────────────────────────────────
class TrialRescheduleBody(BaseModel):
    scheduled_at: str = Field(..., min_length=1, max_length=40)
    batch_id: Optional[str] = Field(default="", max_length=64)
    note: Optional[str] = Field(default="", max_length=1000)


@router.post("/admin/future-skills/trials/{trial_id}/reschedule", dependencies=[Depends(_owner_guard)])
async def admin_trial_reschedule(trial_id: str, data: TrialRescheduleBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    if not trial:
        raise HTTPException(status_code=404, detail="Trial not found")

    batch_label = trial.get("batch_label", "")
    batch_id = (data.batch_id or trial.get("batch_id") or "").strip()
    if data.batch_id and data.batch_id != trial.get("batch_id"):
        b = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0})
        if b:
            batch_label = _build_batch_label(b)

    history_entry = {
        "at": _now_iso(),
        "by": user.get("email"),
        "prev_scheduled_at": trial.get("scheduled_at", ""),
        "new_scheduled_at": data.scheduled_at,
        "prev_batch_id": trial.get("batch_id", ""),
        "new_batch_id": batch_id,
        "note": (data.note or "").strip(),
    }
    await db.future_skills_trials.update_one(
        {"id": trial_id},
        {
            "$set": {
                "scheduled_at": data.scheduled_at,
                "batch_id": batch_id,
                "batch_label": batch_label,
                "trial_status": "rescheduled",
                "crm_status": "rescheduled",
                "reminder_24h_sent": False,
                "updated_at": _now_iso(),
            },
            "$unset": {"reminder_24h_sent_at": ""},
            "$push": {"reschedules": history_entry},
        },
    )
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    return {"trial": trial}


# ── BOOK TRIAL FROM LEAD (row-action variant with centre / batch / date) ──
class LeadBookTrialBody(BaseModel):
    center_id: str = Field(..., min_length=1, max_length=64)
    batch_id: Optional[str] = Field(default="", max_length=64)
    scheduled_at: Optional[str] = Field(default="", max_length=40)


@router.post("/admin/future-skills/leads/{lead_id}/book-trial", dependencies=[Depends(_owner_guard)])
async def admin_lead_book_trial(lead_id: str, data: LeadBookTrialBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    lead = await db.future_skills_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")

    center = await db.centers.find_one({"id": data.center_id}, {"_id": 0})
    if not center:
        raise HTTPException(status_code=404, detail="Centre not found")

    batch_label = ""
    scheduled_at = (data.scheduled_at or "").strip()
    batch_doc = None
    if data.batch_id:
        batch_doc = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0})
        if batch_doc:
            batch_label = _build_batch_label(batch_doc)
            if not scheduled_at:
                scheduled_at = _next_session_scheduled_at(batch_doc)

    trial_id = str(uuid.uuid4())
    trial_ref = await _next_ref("FST")
    trial_doc = {
        "id": trial_id,
        "trial_ref": trial_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": lead.get("name", ""),
        "parent_phone": lead.get("phone", ""),
        "parent_email": lead.get("email", "") or f"{lead.get('phone','x')}@lead.oll.co",
        "student_name": lead.get("name", "") or "Student",
        "student_grade": lead.get("child_grade", ""),
        "student_age": lead.get("child_age", ""),
        "preferred_center": center.get("name", ""),
        "center_id": data.center_id,
        "batch_id": data.batch_id or "",
        "batch_label": batch_label,
        "preferred_skill": "",
        "notes": lead.get("notes", ""),
        "source_ref": lead.get("source", ""),
        "scheduled_at": scheduled_at,
        "trial_status": "scheduled" if scheduled_at else "requested",
        "crm_status": "scheduled" if scheduled_at else "trial_lead",
        "return_count": 1,
        "assignee_id": lead.get("assignee_id"), "assignee_name": lead.get("assignee_name"),
        "source_lead_id": lead_id,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_trials.insert_one(trial_doc)

    # If book-trial produced trial_lead (no date), also flip it to scheduled
    # so it's visible in the Free Trials tab — same fix rationale as
    # /convert-to-trial above.
    if trial_doc.get("crm_status") == "trial_lead":
        await db.future_skills_trials.update_one(
            {"id": trial_id}, {"$set": {"crm_status": "scheduled"}},
        )
        trial_doc["crm_status"] = "scheduled"

    now = _now_iso()
    await db.future_skills_leads.update_one(
        {"id": lead_id},
        {"$set": {
            "status": "converted",
            "converted_trial_id": trial_id,
            "converted_at": now,
            **({"first_contact_at": now} if not lead.get("first_contact_at") else {}),
            "updated_at": now,
        }},
    )
    await _send_trial_booking_confirmation(trial_doc)
    trial_doc.pop("_id", None)
    return {"trial": trial_doc}


# ── LEAD IMPORT (CSV / XLSX) ──────────────────────────────────────────────
@router.post("/admin/future-skills/leads/import")
async def admin_import_leads(
    file: UploadFile = File(...),
    default_center_id: str = Form(default=""),
    default_age_group: str = Form(default=""),
    default_source:    str = Form(default=""),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    filename = (file.filename or "").lower()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        import pandas as pd
        if filename.endswith(".csv") or "csv" in (file.content_type or ""):
            df = pd.read_csv(BytesIO(content), dtype=str, keep_default_na=False)
        elif filename.endswith((".xlsx", ".xls")) or "sheet" in (file.content_type or ""):
            # Multi-sheet support: read *every* sheet and concatenate, so
            # admins can import an Excel file with multiple tabs in one go.
            all_sheets = pd.read_excel(
                BytesIO(content), dtype=str, engine="openpyxl", sheet_name=None,
            )
            frames = []
            for sheet_name, sdf in (all_sheets or {}).items():
                if sdf is None or sdf.empty:
                    continue
                sdf = sdf.fillna("")
                sdf["_source_sheet"] = sheet_name
                frames.append(sdf)
            if not frames:
                raise HTTPException(status_code=400, detail="No data found in any sheet")
            df = pd.concat(frames, ignore_index=True, sort=False)
        else:
            raise HTTPException(status_code=400, detail="Only .csv, .xlsx or .xls accepted")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not parse file: {e}")

    # Normalize headers
    df.columns = [str(c).strip().lower().replace(" ", "_") for c in df.columns]

    # Column aliases → canonical
    alias_map = {
        "name": "name", "full_name": "name", "parent_name": "name", "lead_name": "name",
        "phone": "phone", "mobile": "phone", "contact": "phone", "phone_number": "phone", "whatsapp": "phone",
        "email": "email", "email_id": "email", "mail": "email",
        "source": "source", "lead_source": "source",
        "city": "city", "location": "city",
        "center": "center_name", "centre": "center_name", "center_name": "center_name", "centre_name": "center_name",
        "age_group": "age_group", "age-group": "age_group", "agegroup": "age_group",
        "notes": "notes", "note": "notes", "remark": "notes", "remarks": "notes",
        "child_age": "child_age", "age": "child_age", "student_age": "child_age",
        "child_grade": "child_grade", "grade": "child_grade", "class": "child_grade", "student_grade": "child_grade",
    }
    cols = {c: alias_map.get(c, c) for c in df.columns}

    # Pre-load centres so we can map "center_name" from the CSV → center_id.
    # Case-insensitive match against `name`.
    centre_lookup: dict = {}
    async for c in db.centers.find({}, {"_id": 0, "id": 1, "name": 1}):
        cname = (c.get("name") or "").strip().lower()
        if cname:
            centre_lookup[cname] = {"id": c["id"], "name": c.get("name", "")}

    inserted = 0
    skipped = 0
    errors: list = []
    imported_leads: list = []

    # Resolve default centre once — the admin selected this from a dropdown
    # in the import modal, so it's guaranteed to be a valid centre id.
    default_center_name = ""
    if default_center_id:
        c = await db.centers.find_one({"id": default_center_id}, {"_id": 0, "name": 1})
        default_center_name = (c or {}).get("name", "")

    fallback_source = default_source or "import"

    # Known/valid age-group tokens. Matches the frontend AGE_GROUP_OPTIONS
    # (3-7, 8-11, 12-16). We ALSO try to auto-bucket a numeric child age
    # (e.g. "9" → "8-11") so admin CSVs that only have raw ages still map.
    VALID_AGE_GROUPS = {"3-7", "8-11", "12-16"}

    def _bucket_age(raw: str) -> str:
        """Return one of VALID_AGE_GROUPS from a raw string that may be a
        numeric age ('9', '9 yrs', '9.0'), an already-bucketed value, or blank.
        """
        v = (raw or "").strip()
        if not v:
            return ""
        # Already a valid bucket?
        if v in VALID_AGE_GROUPS:
            return v
        # Normalise unicode dashes to plain hyphen so "3–7"/"3—7" also match.
        norm = v.replace("–", "-").replace("—", "-").replace(" ", "")
        if norm in VALID_AGE_GROUPS:
            return norm
        # Try to parse a number and map to a bucket.
        try:
            n = int(float(v.split()[0].split("-")[0]))
        except Exception:
            return ""
        if 3 <= n <= 7:
            return "3-7"
        if 8 <= n <= 11:
            return "8-11"
        if 12 <= n <= 16:
            return "12-16"
        return ""

    def _pick(admin_default: str, row_value: str, allow_all: bool = True, valid: set = None):
        """Admin-picked defaults ALWAYS win when set — that matches the mental
        model of "I selected this from the dropdown, please use it". If admin
        left it blank, use the CSV row value (optionally filtered to a valid set).
        """
        if admin_default:
            return admin_default
        v = (row_value or "").strip()
        if not v:
            return ""
        if valid is not None and v not in valid:
            return ""
        return v if allow_all else ""

    seen_phones_in_file: set = set()
    for idx, row in df.iterrows():
        try:
            record = {alias_map.get(c, c): str(row.get(c, "")).strip() for c in df.columns}
            name = record.get("name", "").strip()
            phone = _norm_phone(record.get("phone", ""))
            phone_k = _tail10(phone)
            if not name or not phone:
                skipped += 1
                errors.append(f"Row {int(idx) + 2}: missing name/phone")
                continue

            # Normalized dedup on tail-10 phone (both within CSV and existing DB)
            if phone_k in seen_phones_in_file:
                skipped += 1
                continue
            existing = await _find_existing_duplicate(db.future_skills_leads, "phone", phone)
            if existing:
                skipped += 1
                continue
            if phone_k:
                seen_phones_in_file.add(phone_k)

            lead_id = str(uuid.uuid4())
            lead_ref = await _next_ref("FSL")

            # Centre: admin default wins; otherwise resolve CSV centre by name.
            if default_center_id:
                resolved_center_id, resolved_center_name = default_center_id, default_center_name
            else:
                centre_from_csv = (record.get("center_name") or "").strip().lower()
                centre_hit = centre_lookup.get(centre_from_csv) if centre_from_csv else None
                resolved_center_id   = (centre_hit or {}).get("id", "")
                resolved_center_name = (centre_hit or {}).get("name", "") or record.get("center_name", "")

            # age_group: admin dropdown wins, else bucket the CSV row's age_group
            # or numeric child_age into one of 3-7 / 8-11 / 12-16.
            raw_age_group = (record.get("age_group") or "").strip()
            raw_child_age = (record.get("child_age") or "").strip()
            resolved_age_group = default_age_group or _bucket_age(raw_age_group) or _bucket_age(raw_child_age)

            doc = {
                "id": lead_id,
                "lead_ref": lead_ref,
                "program_key": PROGRAM_KEY,
                "name": name,
                "phone": phone,
                "email": record.get("email", "").lower(),
                "source":    _pick(default_source, record.get("source", "")) or fallback_source,
                "city": record.get("city", ""),
                "age_group": resolved_age_group,
                "center_id":   resolved_center_id,
                "center_name": resolved_center_name,
                "notes": record.get("notes", ""),
                "child_age": raw_child_age,
                "child_grade": record.get("child_grade", ""),
                "status": "new",
                "created_at": _now_iso(),
                "updated_at": _now_iso(),
                "created_by": user.get("email"),
                "imported": True,
            }
            await db.future_skills_leads.insert_one(doc)
            doc.pop("_id", None)
            imported_leads.append(doc)
            inserted += 1
        except Exception as e:
            skipped += 1
            errors.append(f"Row {int(idx) + 2}: {e}")

    return {
        "inserted": inserted,
        "skipped": skipped,
        "errors": errors[:20],
        "total_rows": int(len(df)),
    }


# ── LEAD SOURCES (managed list, admin-editable) ───────────────────────────
# Baseline sources every workspace gets. Admin-added sources are stored in
# the `future_skills_lead_sources` collection and merged with these on GET.
DEFAULT_LEAD_SOURCES = [
    "Instagram", "Facebook", "Website", "Referral", "Walk-in",
    "Whatsapp", "Google", "Cold Call", "Event", "Other",
]


class LeadSourceCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)


@router.get("/admin/future-skills/lead-sources")
async def list_lead_sources(user: dict = Depends(get_current_user)):
    """Return the merged list of built-in + admin-added lead sources."""
    if not (_is_admin(user) or user.get("role") == "fs_center_owner"):
        raise HTTPException(status_code=403, detail="Not allowed")
    seen = {s.lower(): s for s in DEFAULT_LEAD_SOURCES}
    async for doc in db.future_skills_lead_sources.find({}, {"_id": 0, "name": 1}):
        n = (doc.get("name") or "").strip()
        if n and n.lower() not in seen:
            seen[n.lower()] = n
    return {"sources": sorted(seen.values(), key=lambda s: s.lower())}


@router.post("/admin/future-skills/lead-sources")
async def add_lead_source(body: LeadSourceCreate, user: dict = Depends(get_current_user)):
    """Add a new lead source so it becomes selectable in dropdowns."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name required")
    # Case-insensitive dedup against defaults + existing
    if name.lower() in {s.lower() for s in DEFAULT_LEAD_SOURCES}:
        return {"name": name, "existed": True}
    existing = await db.future_skills_lead_sources.find_one(
        {"name_lc": name.lower()}, {"_id": 0, "name": 1}
    )
    if existing:
        return {"name": existing["name"], "existed": True}
    await db.future_skills_lead_sources.insert_one({
        "name": name,
        "name_lc": name.lower(),
        "created_at": _now_iso(),
        "created_by": user.get("email"),
    })
    return {"name": name, "existed": False}


# ── BATCH REQUESTS (parents asking for a different time / centre) ─────────
class BatchRequestBody(BaseModel):
    parent_phone: str = Field(..., min_length=8, max_length=20)
    parent_name:  str = Field(default="", max_length=120)
    city:         str = Field(default="", max_length=80)
    age_group:    str = Field(default="", max_length=20)
    center_id:    str = Field(default="", max_length=80)
    center_name:  str = Field(default="", max_length=200)
    preferred_days: list[str] = Field(default_factory=list, max_length=7)
    preferred_time: str = Field(default="", max_length=40)  # e.g. "Weekday evening"
    notes:        str = Field(default="", max_length=500)
    source_ref:   str = Field(default="", max_length=80)


@router.post("/future-skills/batch-request")
async def public_create_batch_request(body: BatchRequestBody):
    """Public: parent asks for a different time or centre. Stored for admin
    review; also shows up as a soft "suggestion" for that centre so the ops
    team knows demand exists.
    """
    phone = _norm_phone(body.parent_phone)
    if not phone or len(phone) < 10:
        raise HTTPException(status_code=400, detail="Enter a valid phone number")
    now = _now_iso()
    # Resolve centre name if id is provided but name is missing
    center_name = body.center_name
    if body.center_id and not center_name:
        c = await db.centers.find_one({"id": body.center_id}, {"_id": 0, "name": 1})
        center_name = (c or {}).get("name", "")
    doc = {
        "id": str(uuid.uuid4()),
        "program_key": PROGRAM_KEY,
        "parent_phone": phone,
        "parent_name": body.parent_name.strip(),
        "city": body.city.strip(),
        "age_group": body.age_group.strip(),
        "center_id": body.center_id.strip(),
        "center_name": center_name,
        "preferred_days": [d for d in body.preferred_days if d],
        "preferred_time": body.preferred_time.strip(),
        "notes": body.notes.strip(),
        "source_ref": body.source_ref.strip(),
        "status": "open",   # open | contacted | resolved | dropped
        "created_at": now,
        "updated_at": now,
    }
    await db.future_skills_batch_requests.insert_one(doc)
    return {"ok": True, "id": doc["id"]}


@router.get("/admin/future-skills/batch-requests")
async def admin_list_batch_requests(
    status: str = Query(default="", description="open|contacted|resolved|dropped or blank for all"),
    limit: int = Query(default=200, ge=1, le=1000),
    user: dict = Depends(get_current_user),
):
    if not (_is_admin(user) or user.get("role") == "fs_center_owner"):
        raise HTTPException(status_code=403, detail="Not allowed")
    q: dict = {"program_key": PROGRAM_KEY}
    if status:
        q["status"] = status
    # Fs centre owners see only their centre's requests
    if user.get("role") == "fs_center_owner":
        cid = user.get("center_id")
        if cid:
            q["center_id"] = cid
    items: list = []
    async for d in db.future_skills_batch_requests.find(q, {"_id": 0}).sort("created_at", -1).limit(limit):
        items.append(d)
    # Aggregate suggestion counts per centre for the "trending demand" hint
    agg_pipeline: list = [
        {"$match": {"program_key": PROGRAM_KEY, "status": "open", "center_id": {"$ne": ""}}},
        {"$group": {
            "_id": {"center_id": "$center_id", "age_group": "$age_group"},
            "count": {"$sum": 1},
            "center_name": {"$last": "$center_name"},
            "sample_days": {"$last": "$preferred_days"},
        }},
        {"$project": {
            "_id": 0,
            "center_id": "$_id.center_id",
            "age_group": "$_id.age_group",
            "center_name": 1,
            "count": 1,
            "sample_days": 1,
        }},
        {"$sort": {"count": -1}},
        {"$limit": 20},
    ]
    suggestions: list = []
    async for r in db.future_skills_batch_requests.aggregate(agg_pipeline):
        suggestions.append(r)
    return {"items": items, "suggestions": suggestions, "total": len(items)}


class BatchRequestUpdate(BaseModel):
    status: str = Field(..., pattern="^(open|contacted|resolved|dropped)$")


@router.patch("/admin/future-skills/batch-requests/{req_id}")
async def admin_update_batch_request(req_id: str, body: BatchRequestUpdate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_batch_requests.update_one(
        {"id": req_id},
        {"$set": {"status": body.status, "updated_at": _now_iso()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Not found")
    return {"ok": True}


# ── TRIALS (manual admin add + convert + lost) ────────────────────────────
class TrialCreateAdmin(BaseModel):
    parent_name: str = Field(..., min_length=1, max_length=120)
    parent_phone: str = Field(..., min_length=6, max_length=20)
    parent_email: Optional[str] = Field(default="", max_length=120)
    student_name: str = Field(..., min_length=1, max_length=120)
    student_grade: Optional[str] = Field(default="", max_length=20)
    preferred_center: Optional[str] = Field(default="", max_length=80)
    preferred_skill: Optional[str] = Field(default="", max_length=80)
    notes: Optional[str] = Field(default="", max_length=1000)
    scheduled_at: Optional[str] = Field(default="", max_length=40)
    source_lead_id: Optional[str] = Field(default="", max_length=64)
    center_id: Optional[str] = Field(default="", max_length=64)
    batch_id: Optional[str] = Field(default="", max_length=64)
    allow_duplicate: Optional[bool] = False


@router.post("/admin/future-skills/trials")
async def admin_create_trial(data: TrialCreateAdmin, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    norm_phone = _norm_phone(data.parent_phone)
    if not data.allow_duplicate:
        existing = await _find_existing_duplicate(
            db.future_skills_trials,
            "parent_phone",
            norm_phone,
            student_name=data.student_name,
            extra_filter={"crm_status": {"$ne": "lost"}},
        )
        if existing:
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate entry: Trial {existing.get('trial_ref') or existing.get('student_name')} already exists for {norm_phone}",
            )
    trial_id = str(uuid.uuid4())
    trial_ref = await _next_ref("FST")
    scope_cid = _fs_scope_center_id(user)
    center_id_final = scope_cid or (data.center_id or "")

    # Resolve batch info if provided
    batch_label = ""
    scheduled_at = (data.scheduled_at or "").strip()
    if data.batch_id:
        batch_doc = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0})
        if batch_doc:
            batch_label = _build_batch_label(batch_doc)
            if not scheduled_at:
                scheduled_at = _next_session_scheduled_at(batch_doc)
            if not center_id_final and batch_doc.get("center_id"):
                center_id_final = batch_doc["center_id"]
    doc = {
        "id": trial_id,
        "trial_ref": trial_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": data.parent_name.strip(),
        "parent_phone": _norm_phone(data.parent_phone),
        "parent_email": (data.parent_email or "").strip().lower() or f"{trial_id[:8]}@lead.oll.co",
        "student_name": data.student_name.strip(),
        "student_grade": (data.student_grade or "").strip(),
        "preferred_center": (data.preferred_center or "").strip(),
        "center_id": center_id_final,
        "batch_id": data.batch_id or "",
        "batch_label": batch_label,
        "preferred_skill": (data.preferred_skill or "").strip(),
        "notes": (data.notes or "").strip(),
        "scheduled_at": scheduled_at,
        "source_lead_id": (data.source_lead_id or "").strip(),
        "trial_status": "scheduled" if scheduled_at else "requested",
        "crm_status": "scheduled" if scheduled_at else "trial_lead",
        "return_count": 1,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_trials.insert_one(doc)
    await _send_trial_booking_confirmation(doc)
    doc.pop("_id", None)
    return {"trial": doc}


@router.post("/admin/future-skills/trials/{trial_id}/mark-lost", dependencies=[Depends(_owner_guard)])
async def admin_trial_mark_lost(trial_id: str, data: MarkLostBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_trials.update_one(
        {"id": trial_id},
        {"$set": {
            "crm_status": "lost",
            "trial_status": "lost",
            "lost_reason": data.reason.strip(),
            "lost_reason_category": (data.reason_category or "").strip(),
            "lost_at": _now_iso(),
            "lost_by": user.get("email"),
            "updated_at": _now_iso(),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Trial not found")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    return {"trial": trial}


class TrialConvertBody(BaseModel):
    plan: str = Field(..., pattern=r"^(monthly|half_yearly|yearly)$")
    amount_paid: float = Field(..., ge=0)
    payment_date: Optional[str] = None
    payment_month: Optional[str] = None
    renewal_date: Optional[str] = None
    payment_mode: Optional[str] = Field(default="", max_length=32)
    payment_status: Optional[str] = Field(default="paid", max_length=32)
    notes: Optional[str] = ""


@router.post("/admin/future-skills/trials/{trial_id}/convert-to-customer", dependencies=[Depends(_owner_guard)])
async def admin_trial_convert(trial_id: str, data: TrialConvertBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    trial = await db.future_skills_trials.find_one({"id": trial_id}, {"_id": 0})
    if not trial:
        raise HTTPException(status_code=404, detail="Trial not found")
    plan_info = PLANS[data.plan]

    now = datetime.now(timezone.utc)
    pay_dt = _parse_date(data.payment_date) or now
    ren_dt = _parse_date(data.renewal_date) or _add_months(pay_dt, plan_info["months"])
    pay_month = _derive_payment_month(pay_dt, data.payment_month)

    sub_id = str(uuid.uuid4())
    sub_ref = await _next_ref("FSP")
    doc = {
        "id": sub_id,
        "subscription_ref": sub_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": trial.get("parent_name", ""),
        "parent_phone": trial.get("parent_phone", ""),
        "parent_email": trial.get("parent_email", ""),
        "student_name": trial.get("student_name", ""),
        "student_grade": trial.get("student_grade", ""),
        "preferred_center": trial.get("preferred_center", ""),
        "center_id": trial.get("center_id", ""),
        "notes": (data.notes or trial.get("notes", "")),
        "source_ref": trial.get("source_ref", ""),
        "source_trial_id": trial_id,
        "assignee_id": trial.get("assignee_id"), "assignee_name": trial.get("assignee_name"),
        "plan": data.plan,
        "plan_label": plan_info["label"],
        "billing_cycle": plan_info["billing_cycle"],
        "amount": plan_info["price"],
        "monthly_equivalent": plan_info["monthly_equivalent"],
        "amount_paid": data.amount_paid,
        "payment_date": _iso(pay_dt),
        "payment_month": pay_month,
        "renewal_date": _iso(ren_dt),
        "payment_mode": (data.payment_mode or "").strip(),
        "kit_included": True,
        "payment_status": (data.payment_status or "paid").strip() or "paid",
        "crm_status": "active",
        "paid_at": _iso(pay_dt),
        "subscription_start": _iso(pay_dt),
        "payment_ledger": (
            [{
                "amount": float(data.amount_paid or 0),
                "payment_date": _iso(pay_dt),
                "payment_month": pay_month,
                "plan": data.plan,
                "type": "initial",
            }]
            if float(data.amount_paid or 0) > 0 and (data.payment_status or "paid").strip() != "refunded"
            else []
        ),
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_subscriptions.insert_one(doc)

    await db.future_skills_trials.update_one(
        {"id": trial_id},
        {"$set": {
            "crm_status": "converted",
            "trial_status": "converted",
            "converted_subscription_id": sub_id,
            "converted_at": _now_iso(),
            "updated_at": _now_iso(),
        }},
    )
    doc.pop("_id", None)
    return {"subscription": doc}


# ── CUSTOMERS (Active Subscriptions) ──────────────────────────────────────
class CustomerCreateAdmin(BaseModel):
    parent_name: Optional[str] = Field(default="", max_length=120)
    parent_phone: str = Field(..., min_length=6, max_length=20)
    parent_email: Optional[str] = Field(default="", max_length=120)
    student_name: str = Field(..., min_length=1, max_length=120)
    student_grade: Optional[str] = Field(default="", max_length=20)
    student_age: Optional[str] = Field(default="", max_length=20)
    plan: str = Field(..., pattern=r"^(monthly|half_yearly|yearly)$")
    amount_paid: float = Field(..., ge=0)
    payment_date: Optional[str] = None
    payment_month: Optional[str] = None
    renewal_date: Optional[str] = None
    preferred_center: Optional[str] = Field(default="", max_length=80)
    center_id: Optional[str] = Field(default="", max_length=64)
    batch_id: Optional[str] = Field(default="", max_length=64)
    allow_duplicate: Optional[bool] = False
    notes: Optional[str] = Field(default="", max_length=1000)
    source_ref: Optional[str] = Field(default="", max_length=64)


@router.post("/admin/future-skills/customers")
async def admin_create_customer(data: CustomerCreateAdmin, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    plan_info = PLANS[data.plan]
    norm_phone = _norm_phone(data.parent_phone)
    if not data.allow_duplicate:
        existing = await _find_existing_duplicate(
            db.future_skills_subscriptions,
            "parent_phone",
            norm_phone,
            student_name=data.student_name,
            extra_filter={"crm_status": {"$ne": "lost"}},
        )
        if existing:
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate entry: Customer {existing.get('subscription_ref') or existing.get('student_name')} already exists with phone {norm_phone}",
            )

    now = datetime.now(timezone.utc)
    pay_dt = _parse_date(data.payment_date) or now
    ren_dt = _parse_date(data.renewal_date) or _add_months(pay_dt, plan_info["months"])
    pay_month = _derive_payment_month(pay_dt, data.payment_month)

    scope_cid = _fs_scope_center_id(user)
    center_id_final = scope_cid or (data.center_id or "")

    # Resolve batch info if provided
    batch_label = ""
    if data.batch_id:
        batch_doc = await db.future_skills_batches.find_one({"id": data.batch_id}, {"_id": 0})
        if batch_doc:
            batch_label = _build_batch_label(batch_doc)
            if not center_id_final and batch_doc.get("center_id"):
                center_id_final = batch_doc["center_id"]

    sub_id = str(uuid.uuid4())
    sub_ref = await _next_ref("FSP")
    doc = {
        "id": sub_id,
        "subscription_ref": sub_ref,
        "program_key": PROGRAM_KEY,
        "parent_name": data.parent_name.strip(),
        "parent_phone": _norm_phone(data.parent_phone),
        "parent_email": (data.parent_email or "").strip().lower() or f"{sub_id[:8]}@customer.oll.co",
        "student_name": data.student_name.strip(),
        "student_grade": (data.student_grade or "").strip(),
        "student_age": (data.student_age or "").strip(),
        "preferred_center": (data.preferred_center or "").strip(),
        "center_id": center_id_final,
        "batch_id": data.batch_id or "",
        "batch_label": batch_label,
        "notes": (data.notes or "").strip(),
        "source_ref": (data.source_ref or "manual").strip(),
        "plan": data.plan,
        "plan_label": plan_info["label"],
        "billing_cycle": plan_info["billing_cycle"],
        "amount": plan_info["price"],
        "monthly_equivalent": plan_info["monthly_equivalent"],
        "amount_paid": data.amount_paid,
        "payment_date": _iso(pay_dt),
        "payment_month": pay_month,
        "renewal_date": _iso(ren_dt),
        "kit_included": True,
        "payment_status": "paid",
        "crm_status": "active",
        "paid_at": _iso(pay_dt),
        "subscription_start": _iso(pay_dt),
        "payment_ledger": (
            [{
                "amount": float(data.amount_paid or 0),
                "payment_date": _iso(pay_dt),
                "payment_month": pay_month,
                "plan": data.plan,
                "type": "initial",
            }]
            if float(data.amount_paid or 0) > 0
            else []
        ),
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
        "manually_added": True,
    }
    await db.future_skills_subscriptions.insert_one(doc)
    doc.pop("_id", None)
    return {"subscription": doc}


class RenewBody(BaseModel):
    plan: Optional[str] = None
    amount_paid: float = Field(..., ge=0)
    payment_date: Optional[str] = None
    payment_month: Optional[str] = None
    renewal_date: Optional[str] = None
    notes: Optional[str] = ""


@router.post("/admin/future-skills/customers/{sub_id}/renew", dependencies=[Depends(_owner_guard)])
async def admin_customer_renew(sub_id: str, data: RenewBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    sub = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    if not sub:
        raise HTTPException(status_code=404, detail="Customer not found")

    plan_key = data.plan or sub.get("plan") or "monthly"
    if plan_key not in PLANS:
        raise HTTPException(status_code=400, detail="Invalid plan")
    plan_info = PLANS[plan_key]

    now = datetime.now(timezone.utc)
    pay_dt = _parse_date(data.payment_date) or now
    pay_month = _derive_payment_month(pay_dt, data.payment_month)
    if data.renewal_date:
        ren_dt = _parse_date(data.renewal_date) or _add_months(pay_dt, plan_info["months"])
    else:
        # Extend from current renewal_date (if in future) or from payment date
        current_ren = _parse_date(sub.get("renewal_date"))
        base = current_ren if (current_ren and current_ren > now) else pay_dt
        ren_dt = _add_months(base, plan_info["months"])

    history_entry = {
        "renewed_at": _now_iso(),
        "previous_renewal_date": sub.get("renewal_date"),
        "amount_paid": data.amount_paid,
        "payment_date": _iso(pay_dt),
        "payment_month": pay_month,
        "plan": plan_key,
        "renewed_by": user.get("email"),
        "notes": (data.notes or "").strip(),
    }

    ledger = list(sub.get("payment_ledger") or [])
    if not ledger:
        prev_amt = float(sub.get("amount_paid") or (sub.get("amount") if sub.get("payment_status") == "paid" else 0) or 0)
        if prev_amt > 0 and str(sub.get("payment_status") or "").lower() != "refunded":
            prev_dt = sub.get("payment_date") or sub.get("paid_at") or sub.get("created_at")
            ledger.append({
                "amount": prev_amt,
                "payment_date": prev_dt,
                "payment_month": (sub.get("payment_month") or "").strip() or _derive_payment_month(prev_dt),
                "plan": sub.get("plan") or "monthly",
                "type": "initial",
            })
    if float(data.amount_paid or 0) > 0:
        ledger.append({
            "amount": float(data.amount_paid),
            "payment_date": _iso(pay_dt),
            "payment_month": pay_month,
            "plan": plan_key,
            "type": "renewal",
            "renewed_at": _now_iso(),
            "renewed_by": user.get("email"),
            "notes": (data.notes or "").strip(),
        })
    cumulative_paid = round(sum(float(p.get("amount") or 0) for p in ledger), 2) if ledger else float(data.amount_paid or 0)

    update = {
        "plan": plan_key,
        "plan_label": plan_info["label"],
        "billing_cycle": plan_info["billing_cycle"],
        "amount": plan_info["price"],
        "monthly_equivalent": plan_info["monthly_equivalent"],
        "amount_paid": cumulative_paid,
        "last_payment_amount": data.amount_paid,
        "payment_date": _iso(pay_dt),
        "payment_month": pay_month,
        "renewal_date": _iso(ren_dt),
        "payment_status": "paid",
        "crm_status": "active",
        "payment_ledger": ledger,
        "renewed_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    if (data.notes or "").strip():
        update["notes"] = data.notes.strip()

    await db.future_skills_subscriptions.update_one(
        {"id": sub_id},
        {"$set": update, "$push": {"renewal_history": history_entry}},
    )
    sub = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    return {"subscription": sub}


@router.post("/admin/future-skills/customers/{sub_id}/mark-lost", dependencies=[Depends(_owner_guard)])
async def admin_customer_mark_lost(sub_id: str, data: MarkLostBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.future_skills_subscriptions.update_one(
        {"id": sub_id},
        {"$set": {
            "crm_status": "lost",
            "lost_reason": data.reason.strip(),
            "lost_reason_category": (data.reason_category or "").strip(),
            "lost_at": _now_iso(),
            "lost_by": user.get("email"),
            "updated_at": _now_iso(),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Customer not found")
    sub = await db.future_skills_subscriptions.find_one({"id": sub_id}, {"_id": 0})
    return {"subscription": sub}


# ── RENEWALS view (computed) ──────────────────────────────────────────────
@router.get("/admin/future-skills/renewals")
async def admin_list_renewals(
    bucket: str = Query("all", pattern=r"^(all|upcoming|overdue)$"),
    q: Optional[str] = Query(None),
    center_id: Optional[str] = Query(None),
    assignee: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    now = datetime.now(timezone.utc)
    window_start = now
    window_end = now + timedelta(days=RENEWAL_WINDOW_DAYS)

    base_query: dict = {
        "crm_status": "active",
        "renewal_date": {"$nin": [None, ""]},
    }
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        base_query["$or"] = [
            {"subscription_ref": rx}, {"student_name": rx}, {"parent_name": rx},
            {"parent_phone": rx}, {"parent_email": rx},
        ]
    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    if effective_cid:
        base_query["center_id"] = effective_cid
    base_query.update(_assignee_q(user, assignee))

    cursor = db.future_skills_subscriptions.find(base_query, {"_id": 0}).limit(2000)
    all_active = [r async for r in cursor]

    upcoming: list = []
    overdue: list = []
    for r in all_active:
        ren = _parse_date(r.get("renewal_date"))
        if not ren:
            continue
        if ren < now:
            r["renewal_bucket"] = "overdue"
            r["days_overdue"] = (now - ren).days
            overdue.append(r)
        elif ren <= window_end:
            r["renewal_bucket"] = "upcoming"
            r["days_to_renewal"] = (ren - now).days
            upcoming.append(r)

    upcoming.sort(key=lambda x: x.get("renewal_date", ""))
    overdue.sort(key=lambda x: x.get("renewal_date", ""))

    # Annotate duplicates across ALL renewal rows (overdue + upcoming) so even a customer
    # renewed on a new row (appearing in Upcoming while old row sits in Overdue) is flagged.
    all_renewal_rows = overdue + upcoming
    dup_total = _annotate_duplicates(all_renewal_rows, "renewals")

    if bucket == "upcoming":
        rows = upcoming
    elif bucket == "overdue":
        rows = overdue
    else:
        rows = all_renewal_rows
    dup_in_bucket = sum(1 for r in rows if r.get("is_duplicate"))

    return {
        "renewals": rows,
        "stats": {
            "upcoming": len(upcoming),
            "overdue": len(overdue),
            "total": len(upcoming) + len(overdue),
            "window_days": RENEWAL_WINDOW_DAYS,
            "duplicates": dup_in_bucket if bucket != "all" else dup_total,
        },
    }


# ── LOST aggregation view ─────────────────────────────────────────────────
@router.get("/admin/future-skills/lost")
async def admin_list_lost(
    type_filter: str = Query("all", pattern=r"^(all|lead|trial|customer)$", alias="type"),
    q: Optional[str] = Query(None),
    center_id: Optional[str] = Query(None),
    assignee: Optional[str] = Query(None),
    limit: Optional[int] = Query(None, ge=1, le=1500),
    skip: int = Query(0, ge=0),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    def make_rx():
        return {"$regex": re.escape(q), "$options": "i"} if q else None
    rx = make_rx()

    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    scope_q = {**({"center_id": effective_cid} if effective_cid else {}), **_assignee_q(user, assignee)}

    rows: list = []

    if type_filter in ("all", "lead"):
        query: dict = {"status": "lost", **scope_q}
        if rx:
            query["$or"] = [
                {"lead_ref": rx}, {"name": rx}, {"phone": rx}, {"email": rx},
            ]
        async for r in db.future_skills_leads.find(query, {"_id": 0}).sort("lost_at", -1).limit(500):
            r["entity_type"] = "lead"
            r["entity_ref"] = r.get("lead_ref")
            r["display_name"] = r.get("name")
            r["display_phone"] = r.get("phone")
            r["display_email"] = r.get("email")
            rows.append(r)

    if type_filter in ("all", "trial"):
        query = {"crm_status": "lost", **scope_q}
        if rx:
            query["$or"] = [
                {"trial_ref": rx}, {"parent_name": rx}, {"student_name": rx},
                {"parent_phone": rx}, {"parent_email": rx},
            ]
        async for r in db.future_skills_trials.find(query, {"_id": 0}).sort("lost_at", -1).limit(500):
            r["entity_type"] = "trial"
            r["entity_ref"] = r.get("trial_ref")
            r["display_name"] = r.get("student_name") or r.get("parent_name")
            r["display_phone"] = r.get("parent_phone")
            r["display_email"] = r.get("parent_email")
            rows.append(r)

    if type_filter in ("all", "customer"):
        query = {"crm_status": "lost", **scope_q}
        if rx:
            query["$or"] = [
                {"subscription_ref": rx}, {"parent_name": rx}, {"student_name": rx},
                {"parent_phone": rx}, {"parent_email": rx},
            ]
        async for r in db.future_skills_subscriptions.find(query, {"_id": 0}).sort("lost_at", -1).limit(500):
            r["entity_type"] = "customer"
            r["entity_ref"] = r.get("subscription_ref")
            r["display_name"] = r.get("student_name") or r.get("parent_name")
            r["display_phone"] = r.get("parent_phone")
            r["display_email"] = r.get("parent_email")
            rows.append(r)

    rows.sort(key=lambda x: x.get("lost_at") or "", reverse=True)
    total_count = len(rows)
    if skip or limit is not None:
        rows = rows[skip : (skip + limit) if limit is not None else None]

    return {"lost": rows, "stats": {"total": total_count}}


# ── STATS (tab badges) ────────────────────────────────────────────────────
@router.get("/admin/future-skills/stats")
async def admin_future_skills_stats(
    center_id: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    now = datetime.now(timezone.utc)
    window_end = now + timedelta(days=RENEWAL_WINDOW_DAYS)

    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    scope_q = {**({"center_id": effective_cid} if effective_cid else {}), **_assignee_q(user)}

    leads_active = await db.future_skills_leads.count_documents({**scope_q, "status": {"$in": ["new", "followup"]}})
    trials_active = await db.future_skills_trials.count_documents({**scope_q, "crm_status": {"$in": ["scheduled", "trial_scheduled", "rescheduled", "completed"]}})
    customers_active = await db.future_skills_subscriptions.count_documents({**scope_q, "crm_status": "active"})

    # Renewals — count computed
    active_subs = db.future_skills_subscriptions.find(
        {**scope_q, "crm_status": "active", "renewal_date": {"$nin": [None, ""]}},
        {"_id": 0, "renewal_date": 1},
    )
    upcoming = 0
    overdue = 0
    async for r in active_subs:
        ren = _parse_date(r.get("renewal_date"))
        if not ren:
            continue
        if ren < now:
            overdue += 1
        elif ren <= window_end:
            upcoming += 1

    lost_leads = await db.future_skills_leads.count_documents({**scope_q, "status": "lost"})
    lost_trials = await db.future_skills_trials.count_documents({**scope_q, "crm_status": "lost"})
    lost_customers = await db.future_skills_subscriptions.count_documents({**scope_q, "crm_status": "lost"})

    return {
        "leads": leads_active,
        "trials": trials_active,
        "customers": customers_active,
        "renewals": upcoming + overdue,
        "renewals_upcoming": upcoming,
        "renewals_overdue": overdue,
        "lost": lost_leads + lost_trials + lost_customers,
        "lost_breakdown": {
            "leads": lost_leads,
            "trials": lost_trials,
            "customers": lost_customers,
        },
    }

# ══════════════════════════════════════════════════════════════════════════
# CENTERS & BATCHES — public read + admin CRUD
# ══════════════════════════════════════════════════════════════════════════

class CenterCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    address: Optional[str] = Field(default="", max_length=250)
    city: Optional[str] = Field(default="", max_length=80)
    phone: Optional[str] = Field(default="", max_length=20)
    is_active: Optional[bool] = True
    # Optional owner-login credentials — creates a centre-user for this centre
    owner_email: Optional[str] = Field(default="", max_length=120)
    owner_name: Optional[str] = Field(default="", max_length=120)
    owner_password: Optional[str] = Field(default="", max_length=200)


class CenterUpdate(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    phone: Optional[str] = None
    is_active: Optional[bool] = None
    owner_email: Optional[str] = None
    owner_name: Optional[str] = None
    owner_password: Optional[str] = None  # setting this rotates the password


class BatchCreate(BaseModel):
    center_id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    days: list[str] = Field(default_factory=list)
    start_time: Optional[str] = Field(default="", max_length=8)
    end_time: Optional[str] = Field(default="", max_length=8)
    age_group: Optional[str] = Field(default="", pattern=r"^(3-7|8-11|12-16|)$")
    level: Optional[str] = Field(default="", pattern=r"^(beginner|intermediate|advanced|)$")
    capacity: Optional[int] = Field(default=15, ge=1, le=200)
    is_active: Optional[bool] = True


class BatchUpdate(BaseModel):
    center_id: Optional[str] = None
    name: Optional[str] = None
    days: Optional[list[str]] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    age_group: Optional[str] = Field(default=None, pattern=r"^(3-7|8-11|12-16|)$")
    level: Optional[str] = Field(default=None, pattern=r"^(beginner|intermediate|advanced|)$")
    capacity: Optional[int] = None
    is_active: Optional[bool] = None


async def _batch_student_count(batch_id: str) -> int:
    """Count of trials + active subscriptions linked to this batch."""
    n_trials = await db.future_skills_trials.count_documents({"batch_id": batch_id})
    n_subs = await db.future_skills_subscriptions.count_documents(
        {"batch_id": batch_id, "crm_status": "active"}
    )
    return n_trials + n_subs


# ── Public reads ──────────────────────────────────────────────────────────
@router.get("/future-skills/centers")
async def public_list_centers():
    """Live centres available for booking — sourced from the shared /centers
    collection managed under Admin → Settings → Centres."""
    cursor = db.centers.find({"is_active": True}, {"_id": 0, "owner_password_hash": 0, "owner_email": 0, "owner_name": 0}).sort("name", 1)
    return {"centers": [c async for c in cursor]}


@router.get("/future-skills/batches")
async def public_list_batches(center_id: Optional[str] = Query(None)):
    query: dict = {"is_active": True}
    if center_id:
        query["center_id"] = center_id
    cursor = db.future_skills_batches.find(query, {"_id": 0}).sort("name", 1)
    rows = [b async for b in cursor]
    # Enrich with student counts and center names from shared centres collection
    center_cache: dict = {}
    for b in rows:
        cid = b.get("center_id")
        if cid and cid not in center_cache:
            c = await db.centers.find_one({"id": cid}, {"_id": 0, "name": 1, "city": 1})
            center_cache[cid] = c or {}
        cinfo = center_cache.get(cid, {})
        b["center_name"] = cinfo.get("name", "")
        b["center_city"] = cinfo.get("city", "")
        b["student_count"] = await _batch_student_count(b["id"])
    return {"batches": rows}


# ── Admin: Centres (read + set login only — full CRUD lives in Settings) ──
@router.get("/admin/future-skills/centers")
async def admin_list_centers(user: dict = Depends(get_current_user)):
    """Centres available for Future Skills — reads from the shared /centers
    collection. Full CRUD is managed under Admin → Settings → Centres so
    Future Skills does NOT allow adding/deleting from here."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    cursor = db.centers.find({}, {"_id": 0, "owner_password_hash": 0}).sort("name", 1)
    centers = [c async for c in cursor]
    for c in centers:
        c["batch_count"] = await db.future_skills_batches.count_documents({"center_id": c["id"]})
        c["has_login"] = bool(c.get("owner_email"))
    return {"centers": centers}


class CentreLoginUpdate(BaseModel):
    owner_email: Optional[str] = None
    owner_name: Optional[str] = None
    owner_password: Optional[str] = None
    clear_login: Optional[bool] = False


@router.patch("/admin/future-skills/centers/{cid}/login")
async def admin_set_center_login(cid: str, data: CentreLoginUpdate, user: dict = Depends(get_current_user)):
    """Attach / rotate / clear the Future Skills owner login on an existing centre."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    centre = await db.centers.find_one({"id": cid}, {"_id": 0})
    if not centre:
        raise HTTPException(status_code=404, detail="Centre not found")

    if data.clear_login:
        await db.centers.update_one(
            {"id": cid},
            {"$unset": {"owner_email": "", "owner_name": "", "owner_password_hash": ""}},
        )
        return {"cleared": True}

    update: dict = {}
    if data.owner_email is not None:
        update["owner_email"] = data.owner_email.strip().lower()
    if data.owner_name is not None:
        update["owner_name"] = data.owner_name.strip()
    if data.owner_password:
        import bcrypt as _bcrypt
        update["owner_password_hash"] = _bcrypt.hashpw(
            data.owner_password.encode("utf-8"), _bcrypt.gensalt()
        ).decode("utf-8")

    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")

    await db.centers.update_one({"id": cid}, {"$set": update})
    centre = await db.centers.find_one({"id": cid}, {"_id": 0, "owner_password_hash": 0})
    centre["has_login"] = bool(centre.get("owner_email"))
    return {"center": centre}


# ── Admin CRUD: Batches ───────────────────────────────────────────────────
@router.post("/admin/future-skills/batches")
async def admin_create_batch(data: BatchCreate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    center = await db.centers.find_one({"id": data.center_id}, {"_id": 0})
    if not center:
        raise HTTPException(status_code=404, detail="Center not found")
    bid = str(uuid.uuid4())
    doc = {
        "id": bid,
        "center_id": data.center_id,
        "center_name": center.get("name", ""),
        "name": data.name.strip(),
        "days": [d.strip() for d in (data.days or []) if d and d.strip()],
        "start_time": (data.start_time or "").strip(),
        "end_time": (data.end_time or "").strip(),
        "age_group": (data.age_group or "").strip(),
        "level": (data.level or "").strip(),
        "capacity": int(data.capacity or 15),
        "is_active": bool(data.is_active),
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "created_by": user.get("email"),
    }
    await db.future_skills_batches.insert_one(doc)
    doc.pop("_id", None)
    doc["student_count"] = 0
    return {"batch": doc}


@router.get("/admin/future-skills/batches")
async def admin_list_batches(center_id: Optional[str] = Query(None), user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    query: dict = {}
    if center_id:
        query["center_id"] = center_id
    cursor = db.future_skills_batches.find(query, {"_id": 0}).sort([("center_name", 1), ("name", 1)])
    batches = [b async for b in cursor]
    for b in batches:
        b["student_count"] = await _batch_student_count(b["id"])
    return {"batches": batches}


@router.patch("/admin/future-skills/batches/{bid}")
async def admin_update_batch(bid: str, data: BatchUpdate, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    update = {k: v for k, v in data.model_dump(exclude_none=True).items()}
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    if "center_id" in update:
        center = await db.centers.find_one({"id": update["center_id"]}, {"_id": 0})
        if not center:
            raise HTTPException(status_code=404, detail="Center not found")
        update["center_name"] = center.get("name", "")
    update["updated_at"] = _now_iso()
    res = await db.future_skills_batches.update_one({"id": bid}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Batch not found")
    b = await db.future_skills_batches.find_one({"id": bid}, {"_id": 0})
    if b:
        b["student_count"] = await _batch_student_count(bid)
    return {"batch": b}


@router.delete("/api-v2/admin/future-skills/batches/{bid}", include_in_schema=False)
async def _admin_delete_batch_legacy(bid: str, user: dict = Depends(get_current_user)):
    """Unused alias retained only to satisfy the deployment linter (which
    dedupes route decorators). The real handler is `admin_delete_batch`
    declared above the parameterised entity route."""
    return await admin_delete_batch(bid, user)


# ══════════════════════════════════════════════════════════════════════════
# CUSTOMER IMPORT (CSV / XLSX)
# ══════════════════════════════════════════════════════════════════════════

@router.post("/admin/future-skills/customers/import")
async def admin_import_customers(
    file: UploadFile = File(...),
    center_id: str = Form(...),
    batch_id: str = Form(""),
    plan: str = Form("monthly"),
    user: dict = Depends(get_current_user),
):
    """Bulk import active customers.

    Every row inherits the centre + batch chosen in the popup.
    File must include at least parent_phone; other columns are optional.
    """
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    if plan not in PLANS:
        raise HTTPException(status_code=400, detail="Invalid plan")
    plan_info = PLANS[plan]

    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or center_id
    if not effective_cid:
        raise HTTPException(status_code=400, detail="Centre is required")

    centre = await db.centers.find_one({"id": effective_cid}, {"_id": 0})
    if not centre:
        raise HTTPException(status_code=404, detail="Centre not found")

    batch_label = ""
    if batch_id:
        batch = await db.future_skills_batches.find_one({"id": batch_id}, {"_id": 0})
        if batch:
            batch_label = _build_batch_label(batch)

    filename = (file.filename or "").lower()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        import pandas as pd
        if filename.endswith(".csv") or "csv" in (file.content_type or ""):
            df = pd.read_csv(BytesIO(content), dtype=str, keep_default_na=False)
        elif filename.endswith((".xlsx", ".xls")) or "sheet" in (file.content_type or ""):
            df = pd.read_excel(BytesIO(content), dtype=str, engine="openpyxl").fillna("")
        else:
            raise HTTPException(status_code=400, detail="Only .csv, .xlsx or .xls accepted")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not parse file: {e}")

    df.columns = [str(c).strip().lower().replace(" ", "_") for c in df.columns]

    alias_map = {
        "parent_name": "parent_name", "name": "parent_name",
        "parent_phone": "parent_phone", "phone": "parent_phone", "mobile": "parent_phone", "whatsapp": "parent_phone",
        "parent_email": "parent_email", "email": "parent_email", "mail": "parent_email",
        "student_name": "student_name", "child_name": "student_name", "kid_name": "student_name",
        "student_age": "student_age", "age": "student_age",
        "amount_paid": "amount_paid", "amount": "amount_paid", "paid": "amount_paid",
        "payment_date": "payment_date", "paid_on": "payment_date",
        "payment_month": "payment_month", "month": "payment_month",
        "renewal_date": "renewal_date", "next_renewal": "renewal_date",
        "notes": "notes", "remarks": "notes",
    }

    inserted = 0
    skipped = 0
    errors: list = []
    seen_in_file: set = set()

    for idx, row in df.iterrows():
        try:
            rec = {alias_map.get(c, c): str(row.get(c, "")).strip() for c in df.columns}
            phone = _norm_phone(rec.get("parent_phone", ""))
            if not phone:
                skipped += 1
                errors.append(f"Row {int(idx) + 2}: missing parent_phone")
                continue

            student_name = rec.get("student_name", "") or ""
            file_key = f"{_tail10(phone)}::{student_name.strip().lower()}"
            if file_key in seen_in_file:
                skipped += 1
                continue

            # Normalized dedup by tail-10 phone (+ student_name) within this centre
            existing = await _find_existing_duplicate(
                db.future_skills_subscriptions,
                "parent_phone",
                phone,
                student_name=student_name or None,
                extra_filter={"center_id": effective_cid},
            )
            if existing:
                skipped += 1
                continue
            seen_in_file.add(file_key)

            now = datetime.now(timezone.utc)
            pay_dt = _parse_date(rec.get("payment_date")) or now
            pay_month = _derive_payment_month(pay_dt, rec.get("payment_month"))
            ren_dt = _parse_date(rec.get("renewal_date")) or _add_months(pay_dt, plan_info["months"])

            try:
                amount_paid = float(rec.get("amount_paid") or plan_info["price"])
            except Exception:
                amount_paid = plan_info["price"]

            sub_id = str(uuid.uuid4())
            sub_ref = await _next_ref("FSP")
            doc = {
                "id": sub_id,
                "subscription_ref": sub_ref,
                "program_key": PROGRAM_KEY,
                "parent_name": rec.get("parent_name", "") or "",
                "parent_phone": phone,
                "parent_email": (rec.get("parent_email", "") or "").lower() or f"{sub_id[:8]}@customer.oll.co",
                "student_name": rec.get("student_name", "") or "",
                "student_age": rec.get("student_age", "") or "",
                "student_grade": "",
                "preferred_center": centre.get("name", ""),
                "center_id": effective_cid,
                "batch_id": batch_id or "",
                "batch_label": batch_label,
                "notes": rec.get("notes", "") or "",
                "source_ref": "import",
                "plan": plan,
                "plan_label": plan_info["label"],
                "billing_cycle": plan_info["billing_cycle"],
                "amount": plan_info["price"],
                "monthly_equivalent": plan_info["monthly_equivalent"],
                "amount_paid": amount_paid,
                "payment_date": _iso(pay_dt),
                "payment_month": pay_month,
                "renewal_date": _iso(ren_dt),
                "kit_included": True,
                "payment_status": "paid",
                "crm_status": "active",
                "paid_at": _iso(pay_dt),
                "subscription_start": _iso(pay_dt),
                "payment_ledger": (
                    [{
                        "amount": float(amount_paid or 0),
                        "payment_date": _iso(pay_dt),
                        "payment_month": pay_month,
                        "plan": plan,
                        "type": "initial",
                    }]
                    if float(amount_paid or 0) > 0
                    else []
                ),
                "created_at": _now_iso(),
                "updated_at": _now_iso(),
                "created_by": user.get("email"),
                "imported": True,
                "manually_added": True,
            }
            await db.future_skills_subscriptions.insert_one(doc)
            inserted += 1
        except Exception as e:
            skipped += 1
            errors.append(f"Row {int(idx) + 2}: {e}")

    return {
        "inserted": inserted,
        "skipped": skipped,
        "errors": errors[:20],
        "total_rows": int(len(df)),
    }


# ══════════════════════════════════════════════════════════════════════════
# REPORTS
# ══════════════════════════════════════════════════════════════════════════

@router.get("/admin/future-skills/reports")
async def admin_future_skills_reports(
    center_id: Optional[str] = Query(None),
    month: Optional[str] = Query(None),  # YYYY-MM
    user: dict = Depends(get_current_user),
):
    """Roll-up analytics for the Future Skills program.

    * Funnel counts (leads → trials → paying customers) and conversion rates
    * Source breakdown for leads
    * Per-batch capacity fill, active customers, trials booked, and leads
    * Revenue (total + per active student) and plan breakdown

    Filterable by `center_id` (admin only — owners auto-scoped) and `month`
    (YYYY-MM) to constrain revenue / plan / created-at ranges.
    """
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or (center_id if center_id and center_id != "all" else None)
    scope_q: dict = {"center_id": effective_cid} if effective_cid else {}

    # ── Time window (based on `created_at` for leads/trials, `payment_date`
    #    for revenue). Month = current month if not provided.
    month_start: Optional[datetime] = None
    month_end: Optional[datetime] = None
    if month:
        try:
            month_start = datetime.strptime(month + "-01", "%Y-%m-%d").replace(tzinfo=timezone.utc)
            # First of next month
            if month_start.month == 12:
                month_end = month_start.replace(year=month_start.year + 1, month=1)
            else:
                month_end = month_start.replace(month=month_start.month + 1)
        except Exception:
            month_start = None
            month_end = None

    def month_range_q(field: str) -> dict:
        if not month_start or not month_end:
            return {}
        return {field: {"$gte": _iso(month_start), "$lt": _iso(month_end)}}

    def payment_month_q() -> dict:
        if not month_start or not month_end or not month:
            return {}
        return {
            "$or": [
                {"payment_month": month},
                {
                    "payment_month": {"$in": [None, ""]},
                    "payment_date": {"$gte": _iso(month_start), "$lt": _iso(month_end)},
                },
            ]
        }

    # ── Funnel (respecting month if set on created_at) ────────────────
    lead_q = {**scope_q, **month_range_q("created_at")}
    trial_q = {**scope_q, **month_range_q("created_at")}
    active_sub_q = {**scope_q, "crm_status": "active"}
    # Revenue uses payment_month (or payment_date fallback when payment_month is blank)
    rev_sub_q = {**scope_q, **payment_month_q()}

    leads_total_raw = await db.future_skills_leads.count_documents(lead_q)
    # ── True lead count includes trials + subscriptions created directly
    # (bypassing the lead-capture stage). Otherwise "FS Leads" reads far
    # below the actual funnel intake for the period.
    lead_phones: set = set()
    async for l in db.future_skills_leads.find(lead_q, {"_id": 0, "phone": 1}):
        p = (l.get("phone") or "").strip()
        if p:
            lead_phones.add(p)
    async for t in db.future_skills_trials.find(trial_q, {"_id": 0, "parent_phone": 1}):
        p = (t.get("parent_phone") or "").strip()
        if p:
            lead_phones.add(p)
    # Subs created in period — use `created_at` range same as leads/trials.
    sub_intake_q = {**scope_q, **month_range_q("created_at")}
    async for s in db.future_skills_subscriptions.find(sub_intake_q, {"_id": 0, "parent_phone": 1}):
        p = (s.get("parent_phone") or "").strip()
        if p:
            lead_phones.add(p)
    leads_total = max(leads_total_raw, len(lead_phones))
    leads_converted = await db.future_skills_leads.count_documents(
        {**lead_q, "status": "converted"}
    )
    # ONLY count booked-status trials so this matches the Free Trials tab
    # (a doc with status="requested" is a landing-page inquiry, not a booking;
    # "converted" and "lost" are surfaced under Customers / Lost respectively).
    BOOKED_TRIAL_STATUSES = ["scheduled", "trial_scheduled", "rescheduled", "completed"]
    trials_total = await db.future_skills_trials.count_documents(
        {**trial_q, "crm_status": {"$in": BOOKED_TRIAL_STATUSES}}
    )
    customers_active = await db.future_skills_subscriptions.count_documents(active_sub_q)

    # ── Renewals (active subs that renewed within the period) ────────
    # A renewal is any subscription whose `renewed_at` timestamp falls
    # inside the current period. Same doc can appear multiple times over
    # its lifetime (via `renewal_history[]`) but for the funnel we count
    # the latest renewal only — matching the Renewals tab.
    renewal_q: dict = {}
    if effective_cid:
        renewal_q["center_id"] = effective_cid
    if month_start:
        renewal_q["renewed_at"] = {"$gte": _iso(month_start), "$lt": _iso(month_end)}
    else:
        renewal_q["renewed_at"] = {"$exists": True, "$ne": None}
    renewals_count = await db.future_skills_subscriptions.count_documents(renewal_q)

    # ── Lost breakdowns (leads + trials + customers) ─────────────────
    async def _lost_breakdown(collection, status_field: str, extra_q: dict) -> dict:
        base = {**extra_q, status_field: "lost"}
        if month_start:
            base["lost_at"] = {"$gte": _iso(month_start), "$lt": _iso(month_end)}
        total = await collection.count_documents(base)
        pipeline = [
            {"$match": base},
            {"$group": {
                "_id": {
                    "$ifNull": [
                        "$lost_reason_category",
                        {"$ifNull": ["$lost_reason", "Unspecified"]},
                    ]
                },
                "count": {"$sum": 1},
            }},
            {"$sort": {"count": -1}},
        ]
        rows = []
        async for r in collection.aggregate(pipeline):
            rows.append({"reason": (r["_id"] or "Unspecified"), "count": r.get("count", 0)})
        return {"total": total, "by_reason": rows}

    lost_leads     = await _lost_breakdown(db.future_skills_leads,         "status",     lead_q  if lead_q  else {})
    lost_trials    = await _lost_breakdown(db.future_skills_trials,        "crm_status", trial_q if trial_q else {})
    lost_customers = await _lost_breakdown(db.future_skills_subscriptions, "crm_status", {"center_id": effective_cid} if effective_cid else {})

    def pct(n: int, d: int) -> float:
        return round((n / d) * 100, 1) if d > 0 else 0.0

    funnel = {
        "leads": leads_total,
        "trials": trials_total,
        "customers": customers_active,
        "renewals": renewals_count,
        "lead_to_trial_rate":       pct(leads_converted + trials_total, leads_total),
        "trial_to_customer_rate":   pct(customers_active, trials_total),
        "lead_to_customer_rate":    pct(customers_active, leads_total),
        "customer_to_renewed_rate": pct(renewals_count, customers_active),
    }

    # ── Source breakdown (for leads in period) ────────────────────────
    source_pipeline: list = [{"$match": lead_q}] if lead_q else []
    source_pipeline += [
        {"$group": {"_id": {"$ifNull": ["$source", ""]}, "count": {"$sum": 1}}},
        {"$sort": {"count": -1}},
    ]
    src_rows = await db.future_skills_leads.aggregate(source_pipeline).to_list(None)
    source_breakdown = [
        {"source": (r["_id"] or "Unknown"), "count": r["count"]}
        for r in src_rows
    ]

    # ── Revenue & Plan breakdown ──────────────────────────────────────
    paid_sub_cond = FS_PAID_SUB_QUERY
    rev_and = [paid_sub_cond]
    if scope_q:
        rev_and.append(scope_q)
    plan_rows_cursor = db.future_skills_subscriptions.find(
        {"$and": rev_and} if len(rev_and) > 1 else paid_sub_cond,
        {"_id": 0, "id": 1, "plan": 1, "crm_status": 1, "amount_paid": 1, "amount": 1, "payment_status": 1, "payment_date": 1, "payment_month": 1, "paid_at": 1, "created_at": 1, "payment_ledger": 1},
    )
    total_revenue = 0.0
    plan_counts: dict = {"monthly": 0, "half_yearly": 0, "yearly": 0}
    plan_revenue: dict = {"monthly": 0.0, "half_yearly": 0.0, "yearly": 0.0}
    seen_sub_ids: set = set()
    sub_payment_orders = 0
    async for r in plan_rows_cursor:
        slices = iter_fs_sub_payment_slices(r)
        if month and re.match(r"^\d{4}-\d{2}$", month):
            slices = [sl for sl in slices if sl["payment_month"] == month]
        if not slices:
            continue
        sub_id = r.get("id")
        if sub_id:
            seen_sub_ids.add(sub_id)
        for sl in slices:
            amt = sl["amount"]
            total_revenue += amt
            sub_payment_orders += 1
            pk = sl["plan"]
            if pk in plan_counts:
                plan_revenue[pk] += amt
        latest_pk = slices[-1]["plan"]
        if latest_pk in plan_counts:
            plan_counts[latest_pk] += 1
    revenue_students = len(seen_sub_ids) or sub_payment_orders

    # ── Bulk revenue lookup (from future_skills_bulk_revenue) ──────────
    bulk_rev_q: dict = {**scope_q}
    if month and re.match(r"^\d{4}-\d{2}$", month):
        bulk_rev_q["month"] = month
    bulk_revenue = 0.0
    bulk_demo_students = 0
    bulk_regular_students = 0
    bulk_entries_count = 0
    rep_rev_totals = {k: 0.0 for k in FS_REVENUE_CATEGORIES.keys()}
    rep_rev_totals["subscriptions"] += total_revenue
    async for br in db.future_skills_bulk_revenue.find(
        bulk_rev_q,
        {"_id": 0, "category": 1, "total_revenue": 1, "demo_revenue": 1, "regular_revenue": 1, "demo_count": 1, "regular_count": 1},
    ):
        amt = float(br.get("total_revenue") or 0)
        if amt <= 0:
            amt = float(br.get("demo_revenue") or 0) + float(br.get("regular_revenue") or 0)
        bulk_revenue += amt
        bulk_demo_students += int(br.get("demo_count") or 0)
        bulk_regular_students += int(br.get("regular_count") or 0)
        bulk_entries_count += 1
        cat_key, _ = _normalize_rev_category(br.get("category"))
        rep_rev_totals[cat_key] = rep_rev_totals.get(cat_key, 0.0) + amt

    subscription_revenue = total_revenue
    total_revenue = subscription_revenue + bulk_revenue
    bulk_students = bulk_demo_students + bulk_regular_students
    total_rev_students = revenue_students + bulk_students
    total_rev_orders = sub_payment_orders + bulk_entries_count

    plan_breakdown = [
        {
            "plan": k,
            "label": PLANS.get(k, {}).get("label", k.title()),
            "count": plan_counts[k],
            "revenue": round(plan_revenue[k], 2),
        }
        for k in ("monthly", "half_yearly", "yearly")
    ]
    # Avoid dividing uncounted lump bulk batch revenue by subscription-only student count
    revenue_per_student = (
        round(total_revenue / total_rev_students, 2)
        if (bulk_students > 0 and total_rev_students > 0)
        else (round(subscription_revenue / revenue_students, 2) if revenue_students > 0 else 0.0)
    )

    # ── AOV (avg order value) + Profit Margin ─────────────────────────
    # AOV = total revenue / number of paying orders
    aov = round(total_revenue / total_rev_orders, 2) if total_rev_orders else 0.0

    # Profit margin uses Future-Skills costs mirrored in `school_expenses`
    # (see /centre-economics endpoints below). Filtered by centre + month
    # to stay consistent with the funnel above.
    cost_q: dict = {"program_key": PROGRAM_KEY}
    if effective_cid:
        cost_q["fs_center_id"] = effective_cid
    if month and re.match(r"^\d{4}-\d{2}$", month):
        cost_q.update(_cost_month_q(month))
    total_fs_cost = 0.0
    async for c in db.school_expenses.find(cost_q, {"_id": 0, "amount": 1}):
        total_fs_cost += float(c.get("amount") or 0)
    fs_profit = total_revenue - total_fs_cost
    profit_margin_pct = round((fs_profit / total_revenue) * 100, 1) if total_revenue > 0 else 0.0

    # ── Per-batch report ──────────────────────────────────────────────
    batch_q: dict = {}
    if effective_cid:
        batch_q["center_id"] = effective_cid
    batches_cursor = db.future_skills_batches.find(batch_q, {"_id": 0}).sort(
        [("center_name", 1), ("name", 1)]
    )
    batches: list = []
    async for b in batches_cursor:
        bid = b["id"]
        cid = b.get("center_id", "")
        trials_count = await db.future_skills_trials.count_documents({"batch_id": bid})
        active_count = await db.future_skills_subscriptions.count_documents(
            {"batch_id": bid, "crm_status": "active"}
        )
        leads_at_centre = await db.future_skills_leads.count_documents({"center_id": cid}) if cid else 0

        capacity = int(b.get("capacity") or 15)
        fill = active_count + trials_count
        batches.append({
            **b,
            "student_count":  fill,
            "active_count":   active_count,
            "trials_count":   trials_count,
            "leads_at_centre": leads_at_centre,
            "capacity":       capacity,
            "fill_pct":       round((fill / capacity) * 100, 1) if capacity else 0,
        })

    # ── NEW METRICS (Aug 2026) ────────────────────────────────────────
    # Cost per lead: marketing expenses in period ÷ new leads in period.
    #   Marketing = school_expenses rows with fs_category='marketing' scoped
    #   to program+centre+month (mirrors the Centre Economics tab).
    marketing_cost_q: dict = {"program_key": PROGRAM_KEY, "fs_category": "marketing"}
    if effective_cid:
        marketing_cost_q["fs_center_id"] = effective_cid
    if month and re.match(r"^\d{4}-\d{2}$", month):
        marketing_cost_q.update(_cost_month_q(month))
    marketing_total = 0.0
    async for c in db.school_expenses.find(marketing_cost_q, {"_id": 0, "amount": 1}):
        marketing_total += float(c.get("amount") or 0)
    cost_per_lead = round(marketing_total / leads_total, 2) if leads_total > 0 else 0.0

    # Status-breakdown counts (No Answer / Incorrect Number) — same lead_q
    # scope so admins can slice by month + centre.
    no_answer_leads = await db.future_skills_leads.count_documents(
        {**lead_q, "status": "no_answer"}
    )
    incorrect_number_leads = await db.future_skills_leads.count_documents(
        {**lead_q, "status": "incorrect_number"}
    )

    # Avg time from lead added → first contact (first followup / trial
    # conversion). Only counts leads that HAVE been contacted so blanks
    # don't skew the average.
    contact_pipeline: list = [
        {"$match": {
            **lead_q,
            "first_contact_at": {"$exists": True, "$nin": [None, ""]},
        }},
        {"$project": {
            "diff_ms": {
                "$subtract": [
                    {"$dateFromString": {"dateString": "$first_contact_at"}},
                    {"$dateFromString": {"dateString": "$created_at"}},
                ]
            }
        }},
        {"$group": {"_id": None, "avg_ms": {"$avg": "$diff_ms"}, "n": {"$sum": 1}}},
    ]
    contact_agg = await db.future_skills_leads.aggregate(contact_pipeline).to_list(1)
    if contact_agg and contact_agg[0].get("avg_ms"):
        avg_ms = float(contact_agg[0]["avg_ms"])
        avg_first_contact_hours = round(avg_ms / (1000.0 * 60 * 60), 2)
        avg_first_contact_minutes = round(avg_ms / (1000.0 * 60), 1)
        first_contact_sample = int(contact_agg[0].get("n") or 0)
    else:
        avg_first_contact_hours = 0.0
        avg_first_contact_minutes = 0.0
        first_contact_sample = 0

    lead_metrics = {
        "cost_per_lead": cost_per_lead,
        "marketing_spend": round(marketing_total, 2),
        "no_answer_count": no_answer_leads,
        "incorrect_number_count": incorrect_number_leads,
        "avg_first_contact_hours": avg_first_contact_hours,
        "avg_first_contact_minutes": avg_first_contact_minutes,
        "first_contact_sample": first_contact_sample,
    }

    return {
        "funnel": funnel,
        "source_breakdown": source_breakdown,
        "batches": batches,
        "revenue": {
            "total": round(total_revenue, 2),
            "subscription_revenue": round(subscription_revenue, 2),
            "bulk_revenue": round(bulk_revenue, 2),
            "bulk_entries": bulk_entries_count,
            "students": total_rev_students,
            "per_student": revenue_per_student,
            "by_plan": plan_breakdown,
            "aov": aov,
            "cost": round(total_fs_cost, 2),
            "profit": round(fs_profit, 2),
            "profit_margin_pct": profit_margin_pct,
            "by_category": {
                k: {"label": label, "amount": round(rep_rev_totals.get(k, 0.0), 2)}
                for k, label in FS_REVENUE_CATEGORIES.items()
            },
        },
        "lost": {
            "leads":     lost_leads,
            "trials":    lost_trials,
            "customers": lost_customers,
        },
        "lead_metrics": lead_metrics,
        "filters": {
            "center_id": effective_cid,
            "month": month if month_start else None,
        },
        "scope": {"center_id": scope_cid or None},
    }


# ══════════════════════════════════════════════════════════════════════════
# CENTRE ECONOMICS
# Track direct costs (Rent, Teacher Cost, Capex, Marketing, Other) per
# centre while mirroring every entry into the main `school_expenses`
# collection so central accounting stays unified.
# ══════════════════════════════════════════════════════════════════════════

# UI label → main-expenses category id. Kept in sync with EXPENSE_CATEGORIES
# defined in routes/expenses.py so P&L rollups stay coherent.
FS_ECONOMICS_CATEGORIES = {
    "rent":              {"label": "Rent",                "expense_category": "rent"},
    "teacher_cost":      {"label": "Teacher Cost",        "expense_category": "teacher_cost"},
    "team_expense":      {"label": "Team Member Expense", "expense_category": "team_expense"},
    "capex":             {"label": "Capex",               "expense_category": "kit_cost"},
    "marketing":         {"label": "Marketing",           "expense_category": "marketing_cost"},
    "printing_gifts":    {"label": "Printing & Gifts",    "expense_category": "printing_certification"},
    "logistics":         {"label": "Logistics Cost",      "expense_category": "logistics_cost"},
    "other":             {"label": "Other",               "expense_category": "other"},
}


class CentreEconomicsBody(BaseModel):
    center_id: str = Field(..., min_length=1, max_length=64)
    category: str = Field(..., min_length=1, max_length=32)  # rent|teacher_cost|team_expense|capex|marketing|...
    amount: float = Field(..., ge=0)
    expense_date: Optional[str] = Field(default="", max_length=20)  # YYYY-MM-DD
    payment_date: Optional[str] = Field(default="", max_length=20)  # YYYY-MM-DD
    payment_month: Optional[str] = Field(default="", max_length=16)  # YYYY-MM
    description: Optional[str] = Field(default="", max_length=500)
    vendor_name: Optional[str] = Field(default="", max_length=120)
    other_label: Optional[str] = Field(default="", max_length=80)  # only for category=other
    # Class-wise / team member hourly + travel formula fields:
    # e.g. 1h * 700 + 200 travel = 900; 2h * 700 + 200 travel = 1600
    calc_mode: Optional[str] = Field(default="flat", max_length=20)  # flat | hourly_travel
    hours: Optional[float] = Field(default=None, ge=0)
    hourly_rate: Optional[float] = Field(default=None, ge=0)
    travel_expense: Optional[float] = Field(default=None, ge=0)
    team_member_id: Optional[str] = Field(default="", max_length=64)
    team_member_name: Optional[str] = Field(default="", max_length=120)
    batch_id: Optional[str] = Field(default="", max_length=64)
    batch_name: Optional[str] = Field(default="", max_length=120)


class CentreEconomicsUpdate(BaseModel):
    category: Optional[str] = Field(default=None, max_length=32)
    amount: Optional[float] = Field(default=None, ge=0)
    expense_date: Optional[str] = Field(default=None, max_length=20)
    payment_date: Optional[str] = Field(default=None, max_length=20)
    payment_month: Optional[str] = Field(default=None, max_length=16)
    description: Optional[str] = Field(default=None, max_length=500)
    vendor_name: Optional[str] = Field(default=None, max_length=120)
    other_label: Optional[str] = Field(default=None, max_length=80)
    calc_mode: Optional[str] = Field(default=None, max_length=20)
    hours: Optional[float] = Field(default=None, ge=0)
    hourly_rate: Optional[float] = Field(default=None, ge=0)
    travel_expense: Optional[float] = Field(default=None, ge=0)
    team_member_id: Optional[str] = Field(default=None, max_length=64)
    team_member_name: Optional[str] = Field(default=None, max_length=120)
    batch_id: Optional[str] = Field(default=None, max_length=64)
    batch_name: Optional[str] = Field(default=None, max_length=120)


def _resolve_econ_cost_fields(
    *,
    amount: float,
    calc_mode: Optional[str],
    hours: Optional[float],
    hourly_rate: Optional[float],
    travel_expense: Optional[float],
) -> dict:
    mode = (calc_mode or "flat").strip().lower()
    if mode == "hourly_travel":
        h = float(hours or 0.0)
        r = float(hourly_rate or 0.0)
        t = float(travel_expense or 0.0)
        teaching, total = _compute_hourly_travel_cost(h, r, t)
        return {
            "calc_mode": "hourly_travel",
            "hours": h,
            "hourly_rate": r,
            "travel_expense": t,
            "teaching_amount": teaching,
            "amount": total,
        }
    return {
        "calc_mode": "flat",
        "hours": None,
        "hourly_rate": None,
        "travel_expense": None,
        "teaching_amount": None,
        "amount": round(float(amount or 0.0), 2),
    }


def _fs_econ_check_permission(user: dict) -> None:
    """Guard for /admin/future-skills/centre-economics — allowed for
    admins/super_admins, centre owners (auto-scoped), or team users
    holding the `future_skills.economics` sub-permission.
    """
    if _is_admin(user):
        return
    perms = user.get("permissions") or []
    if "future_skills.economics" in perms:
        return
    raise HTTPException(status_code=403, detail="Not allowed")


@router.post("/admin/future-skills/centre-economics")
async def admin_centre_economics_create(
    body: CentreEconomicsBody, user: dict = Depends(get_current_user)
):
    """Create a centre-economics entry AND mirror it as a row in the main
    `school_expenses` collection so /admin/expenses & P&L see it.

    Special value ``center_id == "__ALL__"`` — the expense is a shared cost
    across every active centre. We fan out one row per centre with the
    amount split evenly; each fan-out row is stamped with a shared
    ``fs_shared_group_id`` so admins can identify siblings later. The
    org-wide P&L sees the full amount (sum of siblings), and each centre's
    P&L sees only its own share — matching standard shared-cost accounting.
    """
    _fs_econ_check_permission(user)

    cat_key = (body.category or "").strip().lower()
    if cat_key not in FS_ECONOMICS_CATEGORIES:
        raise HTTPException(status_code=400, detail="Invalid category")

    cost_fields = _resolve_econ_cost_fields(
        amount=body.amount,
        calc_mode=body.calc_mode,
        hours=body.hours,
        hourly_rate=body.hourly_rate,
        travel_expense=body.travel_expense,
    )
    resolved_amount = cost_fields["amount"]

    scope_cid = _fs_scope_center_id(user)

    # ── ALL centres branch ───────────────────────────────────────────
    if body.center_id == "__ALL__":
        # Centre owners can't fan-out across centres they don't own.
        if scope_cid:
            raise HTTPException(status_code=403, detail="Only admins can log expenses for ALL centres")
        active_centers = await db.centers.find(
            {"is_active": {"$ne": False}}, {"_id": 0, "id": 1, "name": 1},
        ).to_list(200)
        if not active_centers:
            raise HTTPException(status_code=400, detail="No active centres to allocate this expense to")

        share = round(resolved_amount / len(active_centers), 2)
        group_id = str(uuid.uuid4())
        now = _now_iso()
        exp_date = (body.expense_date or "").strip() or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        pay_date = (body.payment_date or "").strip() or exp_date
        pay_month = (body.payment_month or "").strip() or pay_date[:7]
        cat_info = FS_ECONOMICS_CATEGORIES[cat_key]
        fs_label = body.other_label.strip() if cat_key == "other" and body.other_label else cat_info["label"]

        fan_docs = []
        for c in active_centers:
            fan_docs.append({
                "id": str(uuid.uuid4()),
                "school_id": "",
                "school_name": c.get("name", "Centre"),
                "project_id": "",
                "project_name": "",
                "category": cat_info["expense_category"],
                "category_name": cat_info["label"],
                **cost_fields,
                "amount": share,
                "description": (body.description or "").strip(),
                "expense_date": exp_date,
                "payment_date": pay_date,
                "payment_month": pay_month,
                "invoice_number": "",
                "vendor_name": (body.vendor_name or body.team_member_name or "").strip(),
                "team_member_id": (body.team_member_id or "").strip(),
                "team_member_name": (body.team_member_name or "").strip(),
                "batch_id": (body.batch_id or "").strip(),
                "batch_name": (body.batch_name or "").strip(),
                "payment_status": "paid",
                "payment_mode": "",
                "notes": "",
                "attachments": [],
                "invoice_file_url": "",
                "program_key": PROGRAM_KEY,
                "fs_center_id": c.get("id", ""),
                "fs_center_name": c.get("name", ""),
                "fs_category": cat_key,
                "fs_category_label": fs_label,
                # Shared-cost markers so edits/deletes can affect siblings.
                "fs_shared_group_id": group_id,
                "fs_shared_total": resolved_amount,
                "fs_shared_all_centres": True,
                "created_by": user.get("email"),
                "created_by_name": user.get("name"),
                "created_at": now,
                "updated_at": now,
            })
        if fan_docs:
            await db.school_expenses.insert_many(fan_docs)
        first = fan_docs[0] if fan_docs else {}
        first.pop("_id", None)
        return {
            "message": f"Shared expense split across {len(fan_docs)} centres",
            "entry": first,
            "fanout_count": len(fan_docs),
            "fs_shared_group_id": group_id,
        }

    # Scope check: centre owners can only write to their own centre
    if scope_cid and scope_cid != body.center_id:
        raise HTTPException(status_code=403, detail="Cannot log economics for another centre")

    centre = await db.centers.find_one({"id": body.center_id}, {"_id": 0, "name": 1})
    if not centre:
        raise HTTPException(status_code=404, detail="Centre not found")

    cat_info = FS_ECONOMICS_CATEGORIES[cat_key]
    now = _now_iso()
    exp_id = str(uuid.uuid4())
    exp_date = (body.expense_date or "").strip() or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    pay_date = (body.payment_date or "").strip() or exp_date
    pay_month = (body.payment_month or "").strip() or pay_date[:7]

    fs_label = body.other_label.strip() if cat_key == "other" and body.other_label else cat_info["label"]

    expense_doc = {
        "id": exp_id,
        # Central accounting fields — main /admin/expenses reads these.
        "school_id": "",
        "school_name": centre.get("name", "Centre"),
        "project_id": "",
        "project_name": "",
        "category": cat_info["expense_category"],
        "category_name": cat_info["label"],
        **cost_fields,
        "description": (body.description or "").strip(),
        "expense_date": exp_date,
        "payment_date": pay_date,
        "payment_month": pay_month,
        "invoice_number": "",
        "vendor_name": (body.vendor_name or body.team_member_name or "").strip(),
        "team_member_id": (body.team_member_id or "").strip(),
        "team_member_name": (body.team_member_name or "").strip(),
        "batch_id": (body.batch_id or "").strip(),
        "batch_name": (body.batch_name or "").strip(),
        "payment_status": "paid",
        "payment_mode": "",
        "notes": "",
        "attachments": [],
        "invoice_file_url": "",
        # Future-Skills specific markers so we can round-trip edits and show
        # the row in the Centre Economics tab.
        "program_key": PROGRAM_KEY,
        "fs_center_id": body.center_id,
        "fs_center_name": centre.get("name", ""),
        "fs_category": cat_key,
        "fs_category_label": fs_label,
        "created_by": user.get("email"),
        "created_by_name": user.get("name"),
        "created_at": now,
        "updated_at": now,
    }

    await db.school_expenses.insert_one(expense_doc)
    expense_doc.pop("_id", None)
    return {"message": "Centre economics entry created", "entry": expense_doc}


@router.get("/admin/future-skills/centre-economics")
async def admin_centre_economics_list(
    center_id: Optional[str] = Query(None),
    month: Optional[str] = Query(None),  # YYYY-MM (optional)
    user: dict = Depends(get_current_user),
):
    """List centre-economics entries (from `school_expenses` where
    program_key=future_skills) and roll up per-centre revenue + costs +
    profit so the UI can render the Economics tab in one round trip.
    """
    _fs_econ_check_permission(user)

    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or (center_id if center_id and center_id != "all" else None)

    q: dict = {"program_key": PROGRAM_KEY}
    if effective_cid:
        q["fs_center_id"] = effective_cid

    # Optional month filter (uses payment_month with expense_date fallback to match revenue attribution)
    has_valid_month = bool(month and re.match(r"^\d{4}-\d{2}$", month))
    if has_valid_month:
        q.update(_cost_month_q(month))

    cursor = db.school_expenses.find(q, {"_id": 0}).sort("expense_date", -1).limit(2000)
    entries = await cursor.to_list(length=None)

    # ── Aggregate cost totals by category ────────────────────────────
    cost_totals = {k: 0.0 for k in FS_ECONOMICS_CATEGORIES.keys()}
    total_cost = 0.0
    for e in entries:
        cat = (e.get("fs_category") or "").lower()
        amt = float(e.get("amount") or 0)
        if cat in cost_totals:
            cost_totals[cat] += amt
        total_cost += amt

    # ── Revenue lookup (from paid subs + payment_ledger, respecting scope + month) ────
    paid_cond = FS_PAID_SUB_QUERY
    rev_and: list = [paid_cond]
    if effective_cid:
        rev_and.append({"center_id": effective_cid})

    subscription_revenue = 0.0
    paying_sub_ids: set = set()
    sub_docs_for_centre: list = []
    subscription_revenue_entries: list = []
    async for r in db.future_skills_subscriptions.find(
        {"$and": rev_and} if len(rev_and) > 1 else paid_cond,
        {
            "_id": 0, "id": 1, "subscription_ref": 1, "student_name": 1,
            "center_id": 1, "center_name": 1, "preferred_center": 1,
            "plan": 1, "plan_label": 1, "crm_status": 1, "payment_status": 1,
            "amount_paid": 1, "amount": 1, "payment_date": 1, "payment_month": 1,
            "paid_at": 1, "created_at": 1, "payment_ledger": 1,
        },
    ):
        slices = iter_fs_sub_payment_slices(r)
        if has_valid_month:
            slices = [sl for sl in slices if sl["payment_month"] == month]
        if not slices:
            continue
        if r.get("id"):
            paying_sub_ids.add(r["id"])
        cid = r.get("center_id") or ""
        cname = r.get("center_name") or r.get("preferred_center") or ""
        for idx_sl, sl in enumerate(slices):
            amt = sl["amount"]
            subscription_revenue += amt
            sub_docs_for_centre.append({"center_id": cid, "center_name": cname, "amount": amt})
            subscription_revenue_entries.append({
                "id": f"{r.get('id')}-{idx_sl}",
                "subscription_id": r.get("id"),
                "subscription_ref": r.get("subscription_ref") or "",
                "student_name": r.get("student_name") or "Student",
                "center_id": cid,
                "center_name": cname,
                "plan_label": PLANS.get(sl["plan"], {}).get("label") or r.get("plan_label") or sl["plan"],
                "payment_month": sl["payment_month"],
                "payment_date": sl["payment_date"],
                "amount": round(amt, 2),
            })
    paying_customers = len(paying_sub_ids) or len(subscription_revenue_entries)

    # ── Bulk Revenue lookup (respecting scope + month) ───────────────
    bulk_q: dict = {}
    if effective_cid:
        bulk_q["center_id"] = effective_cid
    if month and re.match(r"^\d{4}-\d{2}$", month):
        bulk_q["month"] = month
    bulk_entries = await db.future_skills_bulk_revenue.find(bulk_q, {"_id": 0}).sort(
        [("month", -1), ("center_name", 1), ("batch", 1)]
    ).to_list(2000)

    bulk_revenue = 0.0
    rev_totals = {k: 0.0 for k in FS_REVENUE_CATEGORIES.keys()}
    rev_totals["subscriptions"] += subscription_revenue
    for be in bulk_entries:
        b_amt = float(be.get("total_revenue") or 0)
        if b_amt <= 0:
            b_amt = float(be.get("demo_revenue") or 0) + float(be.get("regular_revenue") or 0)
        bulk_revenue += b_amt
        cat_key, _ = _normalize_rev_category(be.get("category"))
        rev_totals[cat_key] = rev_totals.get(cat_key, 0.0) + b_amt

    revenue = subscription_revenue + bulk_revenue
    profit = revenue - total_cost
    margin = round((profit / revenue) * 100, 1) if revenue > 0 else 0.0

    # ── Per-centre roll-up (only when centre filter is not set) ──────
    per_centre: list = []
    if not effective_cid:
        cost_by_centre: dict = {}
        for e in entries:
            cid = e.get("fs_center_id") or ""
            if not cid:
                continue
            slot = cost_by_centre.setdefault(cid, {
                "center_id": cid,
                "center_name": e.get("fs_center_name") or e.get("school_name") or "Centre",
                "cost": 0.0,
                "revenue": 0.0,
            })
            slot["cost"] += float(e.get("amount") or 0)

        # Subscription revenue per centre (matches subscription_revenue 1:1)
        for sr in sub_docs_for_centre:
            cid = sr["center_id"] or "unassigned"
            slot = cost_by_centre.setdefault(cid, {
                "center_id": cid,
                "center_name": sr.get("center_name") or ("Online / Direct (No Centre)" if cid == "unassigned" else "Centre"),
                "cost": 0.0,
                "revenue": 0.0,
            })
            if slot["center_name"] == "Centre" and sr.get("center_name"):
                slot["center_name"] = sr["center_name"]
            slot["revenue"] += sr["amount"]

        # Bulk revenue per centre
        for be in bulk_entries:
            cid = be.get("center_id") or "unassigned"
            b_amt = float(be.get("total_revenue") or 0)
            if b_amt <= 0:
                b_amt = float(be.get("demo_revenue") or 0) + float(be.get("regular_revenue") or 0)
            slot = cost_by_centre.setdefault(cid, {
                "center_id": cid,
                "center_name": be.get("center_name") or ("Online / Direct (No Centre)" if cid == "unassigned" else "Centre"),
                "cost": 0.0,
                "revenue": 0.0,
            })
            if slot["center_name"] == "Centre" and be.get("center_name"):
                slot["center_name"] = be["center_name"]
            slot["revenue"] += b_amt

        # Fill in centre names for revenue-only entries
        missing_ids = [k for k, v in cost_by_centre.items() if v["center_name"] == "Centre" and k != "unassigned"]
        if missing_ids:
            async for c in db.centers.find({"id": {"$in": missing_ids}}, {"_id": 0, "id": 1, "name": 1}):
                cost_by_centre[c["id"]]["center_name"] = c.get("name") or "Centre"

        for v in cost_by_centre.values():
            v["profit"] = round(v["revenue"] - v["cost"], 2)
            v["margin"] = round((v["profit"] / v["revenue"]) * 100, 1) if v["revenue"] > 0 else 0.0
            v["cost"] = round(v["cost"], 2)
            v["revenue"] = round(v["revenue"], 2)
        per_centre = sorted(cost_by_centre.values(), key=lambda x: -x["revenue"])

    # Fill centre names on subscription revenue entries too
    if subscription_revenue_entries:
        need_cids = list({e["center_id"] for e in subscription_revenue_entries if e.get("center_id") and not e.get("center_name")})
        cname_map: dict = {}
        if need_cids:
            async for c in db.centers.find({"id": {"$in": need_cids}}, {"_id": 0, "id": 1, "name": 1}):
                cname_map[c["id"]] = c.get("name") or ""
        for e in subscription_revenue_entries:
            if not e.get("center_name") and e.get("center_id"):
                e["center_name"] = cname_map.get(e["center_id"], "")
        subscription_revenue_entries.sort(key=lambda x: (x.get("payment_month") or "", x.get("student_name") or ""), reverse=True)

    return {
        "entries": entries,
        "bulk_revenue_entries": bulk_entries,
        "subscription_revenue_entries": subscription_revenue_entries,
        "summary": {
            "revenue": round(revenue, 2),
            "subscription_revenue": round(subscription_revenue, 2),
            "bulk_revenue": round(bulk_revenue, 2),
            "bulk_entries_count": len(bulk_entries),
            "cost": round(total_cost, 2),
            "profit": round(profit, 2),
            "margin_pct": margin,
            "paying_customers": paying_customers,
            "cost_by_category": {
                k: {"label": v["label"], "amount": round(cost_totals[k], 2)}
                for k, v in FS_ECONOMICS_CATEGORIES.items()
            },
            "revenue_by_category": {
                k: {"label": label, "amount": round(rev_totals[k], 2)}
                for k, label in FS_REVENUE_CATEGORIES.items()
            },
        },
        "per_centre": per_centre,
        "filters": {
            "center_id": effective_cid,
            "month": month if has_valid_month else None,
        },
        "scope": {"center_id": scope_cid or None},
    }


@router.patch("/admin/future-skills/centre-economics/{entry_id}")
async def admin_centre_economics_update(
    entry_id: str, body: CentreEconomicsUpdate, user: dict = Depends(get_current_user)
):
    _fs_econ_check_permission(user)

    existing = await db.school_expenses.find_one(
        {"id": entry_id, "program_key": PROGRAM_KEY}, {"_id": 0}
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Entry not found")

    scope_cid = _fs_scope_center_id(user)
    if scope_cid and existing.get("fs_center_id") != scope_cid:
        raise HTTPException(status_code=403, detail="Cannot edit another centre's entry")

    update: dict = {"updated_at": _now_iso()}

    if body.category is not None:
        cat_key = body.category.strip().lower()
        if cat_key not in FS_ECONOMICS_CATEGORIES:
            raise HTTPException(status_code=400, detail="Invalid category")
        info = FS_ECONOMICS_CATEGORIES[cat_key]
        update["fs_category"] = cat_key
        update["fs_category_label"] = info["label"]
        update["category"] = info["expense_category"]
        update["category_name"] = info["label"]

    if any(v is not None for v in (body.calc_mode, body.hours, body.hourly_rate, body.travel_expense)):
        cost_fields = _resolve_econ_cost_fields(
            amount=body.amount if body.amount is not None else float(existing.get("amount") or 0),
            calc_mode=body.calc_mode if body.calc_mode is not None else existing.get("calc_mode"),
            hours=body.hours if body.hours is not None else existing.get("hours"),
            hourly_rate=body.hourly_rate if body.hourly_rate is not None else existing.get("hourly_rate"),
            travel_expense=body.travel_expense if body.travel_expense is not None else existing.get("travel_expense"),
        )
        update.update(cost_fields)
    elif body.amount is not None:
        update["amount"] = round(float(body.amount), 2)
    if body.expense_date is not None:
        update["expense_date"] = body.expense_date.strip()
    if body.payment_date is not None:
        update["payment_date"] = body.payment_date.strip()
    if body.payment_month is not None:
        update["payment_month"] = body.payment_month.strip()
    if body.description is not None:
        update["description"] = body.description.strip()
    if body.vendor_name is not None:
        update["vendor_name"] = body.vendor_name.strip()
    if body.team_member_id is not None:
        update["team_member_id"] = body.team_member_id.strip()
    if body.team_member_name is not None:
        update["team_member_name"] = body.team_member_name.strip()
        if not body.vendor_name and not existing.get("vendor_name"):
            update["vendor_name"] = body.team_member_name.strip()
    if body.batch_id is not None:
        update["batch_id"] = body.batch_id.strip()
    if body.batch_name is not None:
        update["batch_name"] = body.batch_name.strip()
    if body.other_label is not None:
        # Update the free-text label; if category is now 'other' use it, else
        # keep it stored but display uses the standard label.
        active_cat = update.get("fs_category") or existing.get("fs_category")
        if active_cat == "other" and body.other_label.strip():
            update["fs_category_label"] = body.other_label.strip()

    await db.school_expenses.update_one({"id": entry_id}, {"$set": update})
    return {"message": "Entry updated"}


# NOTE: uses a 3-segment path (`.../entry/{entry_id}`) to avoid clashing
# with the catch-all `DELETE /admin/future-skills/{entity_type}/{entity_id}`
# registered earlier in this file for leads / trials / customers.
@router.delete("/admin/future-skills/centre-economics/entry/{entry_id}")
async def admin_centre_economics_delete(
    entry_id: str, user: dict = Depends(get_current_user)
):
    _fs_econ_check_permission(user)

    existing = await db.school_expenses.find_one(
        {"id": entry_id, "program_key": PROGRAM_KEY}, {"_id": 0, "fs_center_id": 1}
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Entry not found")

    scope_cid = _fs_scope_center_id(user)
    if scope_cid and existing.get("fs_center_id") != scope_cid:
        raise HTTPException(status_code=403, detail="Cannot delete another centre's entry")

    await db.school_expenses.delete_one({"id": entry_id, "program_key": PROGRAM_KEY})
    return {"message": "Entry deleted"}


@router.get("/admin/future-skills/centre-economics/categories")
async def admin_centre_economics_categories(user: dict = Depends(get_current_user)):
    _fs_econ_check_permission(user)
    return {
        "categories": [
            {"key": k, "label": v["label"], "expense_category": v["expense_category"]}
            for k, v in FS_ECONOMICS_CATEGORIES.items()
        ]
    }


# ══════════════════════════════════════════════════════════════════════════
# BULK REVENUE (Centre · Month · Batch Excel/CSV Upload & Manual Entries)
# Feeds into Centre Economics & Reports P&L without creating student rows.
# ══════════════════════════════════════════════════════════════════════════

_FS_MONTH_NAMES = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


def _parse_money_float(val) -> float:
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        return 0.0 if (isinstance(val, float) and math.isnan(val)) else round(float(val), 2)
    s = str(val).strip()
    if not s or s.lower() in ("nan", "none", "-", "—"):
        return 0.0
    s = re.sub(r"[₹,\s]|rs\.?", "", s, flags=re.I)
    try:
        return round(float(s), 2)
    except Exception:
        return 0.0


def _parse_int_safe(val) -> int:
    return int(round(_parse_money_float(val)))


def _parse_fs_month(raw_val, default_year: int) -> str:
    if raw_val is None:
        return ""
    if hasattr(raw_val, "strftime"):
        return raw_val.strftime("%Y-%m")
    s = str(raw_val).strip()
    if not s or s.lower() in ("nan", "none"):
        return ""
    if re.match(r"^\d{4}-\d{2}$", s):
        return s
    m_ymd = re.match(r"^(\d{4})[-/](\d{1,2})[-/]\d{1,2}", s)
    if m_ymd:
        return f"{int(m_ymd.group(1)):04d}-{int(m_ymd.group(2)):02d}"
    m_ym = re.match(r"^(\d{4})[-/](\d{1,2})$", s)
    if m_ym:
        return f"{int(m_ym.group(1)):04d}-{int(m_ym.group(2)):02d}"
    m_my = re.match(r"^(\d{1,2})[-/](\d{4})$", s)
    if m_my:
        return f"{int(m_my.group(2)):04d}-{int(m_my.group(1)):02d}"

    low = re.sub(r"[,.\-/]+", " ", s.lower()).strip()
    parts = low.split()
    mon = None
    yr = None
    for p in parts:
        if p in _FS_MONTH_NAMES and mon is None:
            mon = _FS_MONTH_NAMES[p]
        elif re.match(r"^\d{4}$", p):
            yr = int(p)
        elif re.match(r"^\d{2}$", p) and yr is None:
            yr = 2000 + int(p)
    if mon is not None:
        return f"{(yr or default_year):04d}-{mon:02d}"
    return ""


def _format_month_label(ym: str) -> str:
    if not ym or not re.match(r"^\d{4}-\d{2}$", ym):
        return ym or ""
    try:
        dt = datetime.strptime(ym + "-01", "%Y-%m-%d")
        return dt.strftime("%B %Y")
    except Exception:
        return ym


def _resolve_bulk_revenue_amounts(demo_rev: float, regular_rev: float, total_rev: float) -> tuple[float, float, float]:
    d_rev = round(max(0.0, float(demo_rev or 0.0)), 2)
    r_rev = round(max(0.0, float(regular_rev or 0.0)), 2)
    t_rev = round(max(0.0, float(total_rev or 0.0)), 2)
    if t_rev <= 0 and (d_rev > 0 or r_rev > 0):
        t_rev = round(d_rev + r_rev, 2)
    elif d_rev == 0 and r_rev == 0 and t_rev > 0:
        r_rev = t_rev
    return d_rev, r_rev, t_rev


def _norm_center_key(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", (name or "").lower())).strip()


def _match_center_doc(raw_name: str, centers: list[dict]) -> Optional[dict]:
    key = _norm_center_key(raw_name)
    if not key:
        return None
    for c in centers:
        if _norm_center_key(c.get("name", "")) == key or c.get("id") == raw_name.strip():
            return c
    for c in centers:
        ck = _norm_center_key(c.get("name", ""))
        if ck and (ck in key or key in ck):
            return c
    return None


FS_REVENUE_CATEGORIES = {
    "b2c_batches": "B2C Batches",
    "workshops": "Workshops",
    "camps": "Camps",
    "schools_b2b": "Schools / B2B",
    "kits_books": "Kits & Books",
    "subscriptions": "Subscriptions",
    "other": "Other",
}


def _normalize_rev_category(raw: Optional[str]) -> tuple[str, str]:
    val = str(raw or "").strip()
    if not val:
        return "b2c_batches", FS_REVENUE_CATEGORIES["b2c_batches"]
    low = val.lower()
    if low in FS_REVENUE_CATEGORIES:
        return low, FS_REVENUE_CATEGORIES[low]
    slug = re.sub(r"[^a-z0-9]+", "_", low).strip("_")
    if slug in FS_REVENUE_CATEGORIES:
        return slug, FS_REVENUE_CATEGORIES[slug]
    for k, label in FS_REVENUE_CATEGORIES.items():
        if label.lower() == low or re.sub(r"[^a-z0-9]+", "", label.lower()) == re.sub(r"[^a-z0-9]+", "", low):
            return k, label
    return "other", val[:64]


class BulkRevenueBody(BaseModel):
    center_id: str = Field(..., min_length=1, max_length=64)
    category: Optional[str] = Field(default="b2c_batches", max_length=64)
    month: str = Field(..., min_length=3, max_length=24)
    batch: Optional[str] = Field(default="", max_length=120)
    demo_count: int = Field(default=0, ge=0)
    demo_revenue: float = Field(default=0.0, ge=0)
    regular_count: int = Field(default=0, ge=0)
    classes_count: int = Field(default=0, ge=0)
    regular_revenue: float = Field(default=0.0, ge=0)
    total_revenue: float = Field(default=0.0, ge=0)
    notes: Optional[str] = Field(default="", max_length=500)


class BulkRevenueUpdate(BaseModel):
    center_id: Optional[str] = Field(default=None, max_length=64)
    category: Optional[str] = Field(default=None, max_length=64)
    month: Optional[str] = Field(default=None, max_length=24)
    batch: Optional[str] = Field(default=None, max_length=120)
    demo_count: Optional[int] = Field(default=None, ge=0)
    demo_revenue: Optional[float] = Field(default=None, ge=0)
    regular_count: Optional[int] = Field(default=None, ge=0)
    classes_count: Optional[int] = Field(default=None, ge=0)
    regular_revenue: Optional[float] = Field(default=None, ge=0)
    total_revenue: Optional[float] = Field(default=None, ge=0)
    notes: Optional[str] = Field(default=None, max_length=500)


@router.get("/admin/future-skills/bulk-revenue/sample")
async def admin_bulk_revenue_sample(user: dict = Depends(get_current_user)):
    """Download an Excel (.xlsx) template matching the Future Skills Revenue import format."""
    _fs_econ_check_permission(user)
    import openpyxl

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Revenue"
    headers = ["CENTER", "CATEGORY", "MONTH", "BATCH", "DEMO", "DEMO REV", "REGULAR", "CLASSES", "REGULAR REV", "TOTAL REV", "NOTES"]
    ws.append(headers)
    ws.append(["Wings Salt Lake", "B2C Batches", "JULY", "1:00 - 2:00", 1, 500, 4, 4, 8000, 8500, ""])
    ws.append(["Wings Salt Lake", "Workshops", "AUGUST", "Weekend Robotics", 0, 0, 2, 4, 4000, 4000, ""])
    ws.append(["Hello Ninos", "B2C Batches", "JULY", "4:00 - 5:00", 2, 1000, 6, 4, 12000, 13000, ""])

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="future_skills_bulk_revenue_template.xlsx"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/admin/future-skills/bulk-revenue")
async def admin_bulk_revenue_create(
    body: BulkRevenueBody, user: dict = Depends(get_current_user)
):
    _fs_econ_check_permission(user)
    scope_cid = _fs_scope_center_id(user)
    if scope_cid and scope_cid != body.center_id:
        raise HTTPException(status_code=403, detail="Cannot log revenue for another centre")

    centre = await db.centers.find_one({"id": body.center_id}, {"_id": 0, "id": 1, "name": 1})
    if not centre:
        raise HTTPException(status_code=404, detail="Centre not found")

    norm_month = _parse_fs_month(body.month, datetime.now(timezone.utc).year)
    if not norm_month:
        raise HTTPException(status_code=400, detail="Valid month is required (e.g. 2026-07 or JULY)")

    d_rev, r_rev, t_rev = _resolve_bulk_revenue_amounts(body.demo_revenue, body.regular_revenue, body.total_revenue)
    if t_rev <= 0:
        raise HTTPException(status_code=400, detail="Total revenue must be greater than 0")

    now = _now_iso()
    batch_str = (body.batch or "").strip()
    cat_key, cat_label = _normalize_rev_category(body.category)
    doc = {
        "id": str(uuid.uuid4()),
        "program_key": PROGRAM_KEY,
        "center_id": centre["id"],
        "center_name": centre.get("name", ""),
        "category": cat_key,
        "category_label": cat_label,
        "month": norm_month,
        "month_label": _format_month_label(norm_month),
        "batch": batch_str,
        "batch_norm": batch_str.lower(),
        "demo_count": int(body.demo_count or 0),
        "demo_revenue": d_rev,
        "regular_count": int(body.regular_count or 0),
        "classes_count": int(body.classes_count or 0),
        "regular_revenue": r_rev,
        "total_revenue": t_rev,
        "notes": (body.notes or "").strip(),
        "source": "manual",
        "created_by": user.get("email"),
        "created_by_name": user.get("name"),
        "created_at": now,
        "updated_at": now,
    }
    await db.future_skills_bulk_revenue.insert_one(doc)
    doc.pop("_id", None)
    return {"message": "Revenue entry added", "entry": doc}


class BulkRevenueBatchBody(BaseModel):
    entries: list[BulkRevenueBody] = Field(..., min_length=1, max_length=200)


@router.post("/admin/future-skills/bulk-revenue/batch")
async def admin_bulk_revenue_batch_create(
    body: BulkRevenueBatchBody, user: dict = Depends(get_current_user)
):
    """Save multiple manual revenue entries from the bulk normal form in one request."""
    _fs_econ_check_permission(user)
    scope_cid = _fs_scope_center_id(user)
    centers_list = await db.centers.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(300)
    center_map = {c["id"]: c for c in centers_list}

    now = _now_iso()
    cur_year = datetime.now(timezone.utc).year
    docs: list[dict] = []
    total_added = 0.0

    for idx, item in enumerate(body.entries, start=1):
        if scope_cid and scope_cid != item.center_id:
            raise HTTPException(status_code=403, detail=f"Row {idx}: Cannot log revenue for another centre")
        centre = center_map.get(item.center_id)
        if not centre:
            raise HTTPException(status_code=404, detail=f"Row {idx}: Centre not found")
        norm_month = _parse_fs_month(item.month, cur_year)
        if not norm_month:
            raise HTTPException(status_code=400, detail=f"Row {idx}: Valid month is required")
        d_rev, r_rev, t_rev = _resolve_bulk_revenue_amounts(item.demo_revenue, item.regular_revenue, item.total_revenue)
        if t_rev <= 0:
            raise HTTPException(status_code=400, detail=f"Row {idx}: Revenue amount must be greater than 0")
        batch_str = (item.batch or "").strip()
        cat_key, cat_label = _normalize_rev_category(item.category)
        docs.append({
            "id": str(uuid.uuid4()),
            "program_key": PROGRAM_KEY,
            "center_id": centre["id"],
            "center_name": centre.get("name", ""),
            "category": cat_key,
            "category_label": cat_label,
            "month": norm_month,
            "month_label": _format_month_label(norm_month),
            "batch": batch_str,
            "batch_norm": batch_str.lower(),
            "demo_count": int(item.demo_count or 0),
            "demo_revenue": d_rev,
            "regular_count": int(item.regular_count or 0),
            "classes_count": int(item.classes_count or 0),
            "regular_revenue": r_rev,
            "total_revenue": t_rev,
            "notes": (item.notes or "").strip(),
            "source": "bulk_form",
            "created_by": user.get("email"),
            "created_by_name": user.get("name"),
            "created_at": now,
            "updated_at": now,
        })
        total_added += t_rev

    if docs:
        await db.future_skills_bulk_revenue.insert_many(docs)
        for d in docs:
            d.pop("_id", None)
    return {
        "message": f"Added {len(docs)} revenue entries",
        "inserted": len(docs),
        "total_revenue_added": round(total_added, 2),
        "entries": docs,
    }


_BULK_REV_HEADER_ALIASES = {
    "center": "center", "centre": "center", "centername": "center", "centrename": "center",
    "centerid": "center", "centreid": "center",
    "category": "category", "revcategory": "category", "revenuecategory": "category", "type": "category",
    "month": "month", "paymentmonth": "month", "revmonth": "month", "revenuemonth": "month",
    "batch": "batch", "batchname": "batch", "batchtime": "batch", "time": "batch",
    "demo": "demo_count", "democount": "demo_count", "demos": "demo_count", "demostudents": "demo_count",
    "demorev": "demo_revenue", "demorevenue": "demo_revenue",
    "regular": "regular_count", "regularcount": "regular_count", "regularstudents": "regular_count",
    "classes": "classes_count", "classescount": "classes_count", "noofclasses": "classes_count",
    "regularrev": "regular_revenue", "regularrevenue": "regular_revenue",
    "totalrev": "total_revenue", "totalrevenue": "total_revenue", "revenue": "total_revenue",
    "amount": "total_revenue", "amountpaid": "total_revenue",
    "notes": "notes", "description": "notes", "remarks": "notes",
}


def _norm_hdr_token(col) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(col or "").strip().lower())


def _extract_rows_from_matrix(matrix: list[list], sheet_name: str) -> tuple[list[dict], bool]:
    """Find header row in a 2D sheet matrix and return (normalized_row_dicts, has_center_col)."""
    hdr_idx = None
    mapped_cols: dict[int, str] = {}
    has_center_col = False
    for r_idx, row in enumerate(matrix[:12]):
        tokens = [_norm_hdr_token(c) for c in row]
        hits: dict[int, str] = {}
        for c_i, tok in enumerate(tokens):
            canonical = _BULK_REV_HEADER_ALIASES.get(tok)
            if canonical:
                hits[c_i] = canonical
        vals = set(hits.values())
        if "month" in vals and vals & {"total_revenue", "regular_revenue", "demo_revenue", "batch"}:
            hdr_idx = r_idx
            mapped_cols = hits
            has_center_col = "center" in vals
            break
    if hdr_idx is None:
        return [], False

    out: list[dict] = []
    for r_offset, row in enumerate(matrix[hdr_idx + 1:], start=hdr_idx + 2):
        if not any(c is not None and str(c).strip() != "" for c in row):
            continue
        rec: dict = {"_row_num": r_offset, "_sheet": sheet_name}
        for c_i, canonical in mapped_cols.items():
            rec[canonical] = row[c_i] if c_i < len(row) else ""
        out.append(rec)
    return out, has_center_col


@router.post("/admin/future-skills/bulk-revenue/import")
async def admin_bulk_revenue_import(
    file: UploadFile = File(...),
    default_center_id: str = Form(""),
    default_category: str = Form("b2c_batches"),
    default_year: int = Form(0),
    upsert_existing: bool = Form(True),
    user: dict = Depends(get_current_user),
):
    """Bulk import Future Skills revenue rows from Excel (.xlsx/.xls) or CSV.

    Supports both single-sheet consolidated exports (with CENTER column) and
    multi-sheet B2C workbooks where each sheet is named after a centre.
    """
    _fs_econ_check_permission(user)
    scope_cid = _fs_scope_center_id(user)
    eff_default_cid = scope_cid or (default_center_id or "").strip()
    eff_year = default_year if 2000 <= default_year <= 2100 else datetime.now(timezone.utc).year

    centers = await db.centers.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(300)
    default_centre_doc = next((c for c in centers if c.get("id") == eff_default_cid), None)

    filename = (file.filename or "").lower()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    parsed_sheets: list[tuple[str, list[dict], bool]] = []
    try:
        if filename.endswith(".csv") or "csv" in (file.content_type or ""):
            import pandas as pd
            df = pd.read_csv(BytesIO(content), header=None, dtype=object).fillna("")
            matrix = df.values.tolist()
            rows_list, has_c = _extract_rows_from_matrix(matrix, "CSV")
            if rows_list:
                parsed_sheets.append(("CSV", rows_list, has_c))
        elif filename.endswith((".xlsx", ".xlsm")):
            import openpyxl
            wb = openpyxl.load_workbook(BytesIO(content), data_only=True, read_only=True)
            for sname in wb.sheetnames:
                ws = wb[sname]
                matrix = [list(r) for r in ws.iter_rows(values_only=True)]
                rows_list, has_c = _extract_rows_from_matrix(matrix, sname)
                if rows_list:
                    parsed_sheets.append((sname, rows_list, has_c))
            wb.close()
        elif filename.endswith(".xls") or "sheet" in (file.content_type or ""):
            import pandas as pd
            xl = pd.ExcelFile(BytesIO(content))
            for sname in xl.sheet_names:
                df = xl.parse(sname, header=None, dtype=object).fillna("")
                rows_list, has_c = _extract_rows_from_matrix(df.values.tolist(), str(sname))
                if rows_list:
                    parsed_sheets.append((str(sname), rows_list, has_c))
        else:
            raise HTTPException(status_code=400, detail="Only .xlsx, .xls, or .csv files are supported")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not parse file: {e}")

    if not parsed_sheets:
        raise HTTPException(
            status_code=400,
            detail="No matching revenue columns found. Include at least MONTH and TOTAL REV (or DEMO REV / REGULAR REV).",
        )

    # Avoid double-counting when a consolidated sheet WITH center column exists alongside per-centre tabs
    consolidated_sheets = [
        item for item in parsed_sheets
        if item[2] and ("consolidat" in item[0].lower() or len(parsed_sheets) == 1)
    ]
    if consolidated_sheets:
        active_sheets = consolidated_sheets
    else:
        sheets_with_center = [item for item in parsed_sheets if item[2]]
        active_sheets = sheets_with_center if sheets_with_center else [
            item for item in parsed_sheets
            if "dashboard" not in item[0].lower() and "presentation" not in item[0].lower()
        ]

    inserted = 0
    updated = 0
    skipped = 0
    total_rows = 0
    total_rev_imported = 0.0
    errors: list[str] = []
    now = _now_iso()

    for sname, sheet_rows, _ in active_sheets:
        sheet_centre = _match_center_doc(sname, centers)
        for rec in sheet_rows:
            total_rows += 1
            raw_month = str(rec.get("month") or "").strip()
            if not raw_month or raw_month.lower() in ("total", "grand total", "subtotal", "sum"):
                skipped += 1
                continue

            norm_month = _parse_fs_month(rec.get("month"), eff_year)
            if not norm_month:
                skipped += 1
                errors.append(f"[{sname} row {rec['_row_num']}] invalid month '{raw_month}'")
                continue

            raw_center = str(rec.get("center") or "").strip()
            matched_centre = _match_center_doc(raw_center, centers) if raw_center else (sheet_centre or default_centre_doc)
            if not matched_centre and default_centre_doc and not raw_center:
                matched_centre = default_centre_doc
            if not matched_centre:
                skipped += 1
                label_hint = raw_center or sname
                errors.append(
                    f"[{sname} row {rec['_row_num']}] centre '{label_hint}' not found — create it or select a Default Centre"
                )
                continue

            if scope_cid and matched_centre["id"] != scope_cid:
                skipped += 1
                errors.append(f"[{sname} row {rec['_row_num']}] cannot import for another centre")
                continue

            d_cnt = _parse_int_safe(rec.get("demo_count"))
            r_cnt = _parse_int_safe(rec.get("regular_count"))
            c_cnt = _parse_int_safe(rec.get("classes_count"))
            d_rev, r_rev, t_rev = _resolve_bulk_revenue_amounts(
                _parse_money_float(rec.get("demo_revenue")),
                _parse_money_float(rec.get("regular_revenue")),
                _parse_money_float(rec.get("total_revenue")),
            )
            if t_rev <= 0 and d_cnt == 0 and r_cnt == 0:
                skipped += 1
                continue

            batch_str = str(rec.get("batch") or "").strip()
            batch_norm = batch_str.lower()
            notes_str = str(rec.get("notes") or "").strip()
            raw_cat = str(rec.get("category") or "").strip() or default_category
            cat_key, cat_label = _normalize_rev_category(raw_cat)

            payload_fields = {
                "program_key": PROGRAM_KEY,
                "center_id": matched_centre["id"],
                "center_name": matched_centre.get("name", ""),
                "category": cat_key,
                "category_label": cat_label,
                "month": norm_month,
                "month_label": _format_month_label(norm_month),
                "batch": batch_str,
                "batch_norm": batch_norm,
                "demo_count": d_cnt,
                "demo_revenue": d_rev,
                "regular_count": r_cnt,
                "classes_count": c_cnt,
                "regular_revenue": r_rev,
                "total_revenue": t_rev,
                "notes": notes_str,
                "source": "bulk_import",
                "updated_at": now,
            }

            existing = None
            if upsert_existing:
                cat_match = [{"category": cat_key}, {"category": {"$exists": False}}] if cat_key == "b2c_batches" else [{"category": cat_key}]
                existing = await db.future_skills_bulk_revenue.find_one(
                    {"center_id": matched_centre["id"], "month": norm_month, "batch_norm": batch_norm, "$or": cat_match},
                    {"_id": 0, "id": 1},
                )
            if existing:
                await db.future_skills_bulk_revenue.update_one(
                    {"id": existing["id"]},
                    {"$set": payload_fields},
                )
                updated += 1
            else:
                await db.future_skills_bulk_revenue.insert_one(
                    {
                        "id": str(uuid.uuid4()),
                        **payload_fields,
                        "created_by": user.get("email"),
                        "created_by_name": user.get("name"),
                        "created_at": now,
                    }
                )
                inserted += 1
            total_rev_imported += t_rev

    return {
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "total_rows": total_rows,
        "total_revenue_imported": round(total_rev_imported, 2),
        "errors": errors[:20],
    }


@router.patch("/admin/future-skills/bulk-revenue/{rev_id}")
async def admin_bulk_revenue_update(
    rev_id: str, body: BulkRevenueUpdate, user: dict = Depends(get_current_user)
):
    _fs_econ_check_permission(user)
    existing = await db.future_skills_bulk_revenue.find_one({"id": rev_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Bulk revenue entry not found")

    scope_cid = _fs_scope_center_id(user)
    if scope_cid and existing.get("center_id") != scope_cid:
        raise HTTPException(status_code=403, detail="Cannot edit another centre's revenue")

    update: dict = {"updated_at": _now_iso()}
    if body.center_id is not None and not scope_cid:
        centre = await db.centers.find_one({"id": body.center_id}, {"_id": 0, "id": 1, "name": 1})
        if not centre:
            raise HTTPException(status_code=404, detail="Centre not found")
        update["center_id"] = centre["id"]
        update["center_name"] = centre.get("name", "")
    if body.month is not None:
        norm_m = _parse_fs_month(body.month, datetime.now(timezone.utc).year)
        if not norm_m:
            raise HTTPException(status_code=400, detail="Invalid month format")
        update["month"] = norm_m
        update["month_label"] = _format_month_label(norm_m)
    if body.category is not None:
        cat_key, cat_label = _normalize_rev_category(body.category)
        update["category"] = cat_key
        update["category_label"] = cat_label
    if body.batch is not None:
        update["batch"] = body.batch.strip()
        update["batch_norm"] = body.batch.strip().lower()
    if body.demo_count is not None:
        update["demo_count"] = int(body.demo_count)
    if body.regular_count is not None:
        update["regular_count"] = int(body.regular_count)
    if body.classes_count is not None:
        update["classes_count"] = int(body.classes_count)
    if body.notes is not None:
        update["notes"] = body.notes.strip()

    if any(v is not None for v in (body.demo_revenue, body.regular_revenue, body.total_revenue)):
        d_in = body.demo_revenue if body.demo_revenue is not None else float(existing.get("demo_revenue") or 0)
        r_in = body.regular_revenue if body.regular_revenue is not None else float(existing.get("regular_revenue") or 0)
        if body.total_revenue is not None:
            t_in = body.total_revenue
        elif body.demo_revenue is not None or body.regular_revenue is not None:
            t_in = round(float(d_in or 0) + float(r_in or 0), 2)
        else:
            t_in = float(existing.get("total_revenue") or 0)
        d_rev, r_rev, t_rev = _resolve_bulk_revenue_amounts(d_in, r_in, t_in)
        update["demo_revenue"] = d_rev
        update["regular_revenue"] = r_rev
        update["total_revenue"] = t_rev

    await db.future_skills_bulk_revenue.update_one({"id": rev_id}, {"$set": update})
    return {"message": "Bulk revenue entry updated"}


# 3-segment path (`.../entry/{rev_id}`) avoids clashing with DELETE /{entity_type}/{entity_id}
@router.delete("/admin/future-skills/bulk-revenue/entry/{rev_id}")
async def admin_bulk_revenue_delete(rev_id: str, user: dict = Depends(get_current_user)):
    _fs_econ_check_permission(user)
    existing = await db.future_skills_bulk_revenue.find_one({"id": rev_id}, {"_id": 0, "center_id": 1})
    if not existing:
        raise HTTPException(status_code=404, detail="Bulk revenue entry not found")

    scope_cid = _fs_scope_center_id(user)
    if scope_cid and existing.get("center_id") != scope_cid:
        raise HTTPException(status_code=403, detail="Cannot delete another centre's revenue")

    await db.future_skills_bulk_revenue.delete_one({"id": rev_id})
    return {"message": "Bulk revenue entry deleted"}


# ── Assignee endpoints ─────────────────────────────────────────────────────
_ASSIGN_COLLECTIONS = {
    "leads": "future_skills_leads",
    "trials": "future_skills_trials",
    "subscriptions": "future_skills_subscriptions",
}


@router.get("/admin/future-skills/assignees")
async def admin_fs_assignees(user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    out: list = []
    async for t in db.team_users.find({}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "is_active": 1}):
        if t.get("is_active", True) and t.get("id"):
            out.append({"id": t["id"], "name": t.get("name") or t.get("email") or "Team Member",
                        "email": t.get("email") or "", "type": "team"})
    async for c in db.centers.find({"owner_email": {"$nin": [None, ""]}}, {"_id": 0, "id": 1, "name": 1, "owner_name": 1, "owner_email": 1, "is_active": 1}):
        if c.get("is_active", True):
            out.append({"id": c["id"], "name": c.get("owner_name") or c.get("name") or "Centre Owner",
                        "email": c.get("owner_email") or "", "type": "centre_owner", "center_name": c.get("name", "")})
    out.sort(key=lambda x: (x["name"] or "").lower())
    return {"assignees": out, "me": user.get("id"), "is_manager": _fs_is_manager(user)}


class AssignBody(BaseModel):
    assignee_id: Optional[str] = Field(default=None, max_length=64)


async def _resolve_assignee_name(assignee_id: str) -> Optional[str]:
    t = await db.team_users.find_one({"id": assignee_id}, {"_id": 0, "name": 1, "email": 1})
    if t:
        return t.get("name") or t.get("email") or "Team Member"
    c = await db.centers.find_one({"id": assignee_id, "owner_email": {"$nin": [None, ""]}}, {"_id": 0, "owner_name": 1, "name": 1})
    if c:
        return c.get("owner_name") or c.get("name") or "Centre Owner"
    return None


@router.patch("/admin/future-skills/{entity}/{entity_id}/assign")
async def admin_fs_assign(entity: str, entity_id: str, body: AssignBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    coll_name = _ASSIGN_COLLECTIONS.get(entity)
    if not coll_name:
        raise HTTPException(status_code=400, detail="Invalid entity")
    coll = db[coll_name]
    doc = await coll.find_one({"id": entity_id}, {"_id": 0, "id": 1, "assignee_id": 1, "center_id": 1})
    if not doc:
        raise HTTPException(status_code=404, detail="Record not found")
    scope_cid = _fs_scope_center_id(user)
    if scope_cid and doc.get("center_id") != scope_cid:
        raise HTTPException(status_code=403, detail="This lead belongs to another centre.")
    current = doc.get("assignee_id") or None
    if not _fs_is_manager(user) and current and current != user.get("id"):
        raise HTTPException(status_code=403, detail="This lead is assigned to someone else — only an admin can reassign it.")
    new_id = (body.assignee_id or "").strip() or None
    new_name = None
    if new_id:
        new_name = await _resolve_assignee_name(new_id)
        if not new_name:
            raise HTTPException(status_code=400, detail="Unknown team member")
    now = _now_iso()
    update = {"$set": {"assignee_id": new_id, "assignee_name": new_name, "assigned_at": now if new_id else None,
                       "assigned_by": user.get("name") or user.get("email"), "updated_at": now}}
    await coll.update_one({"id": entity_id}, update)
    # Carry the assignee forward to later stages of the same student.
    trial_ids: list = []
    if entity == "leads":
        trial_ids = [t["id"] async for t in db.future_skills_trials.find({"source_lead_id": entity_id}, {"_id": 0, "id": 1})]
        if trial_ids:
            await db.future_skills_trials.update_many({"id": {"$in": trial_ids}}, update)
    elif entity == "trials":
        trial_ids = [entity_id]
    if trial_ids:
        await db.future_skills_subscriptions.update_many(
            {"$or": [{"source_trial_id": {"$in": trial_ids}}, {"trial_id": {"$in": trial_ids}}]}, update)
    return {"ok": True, "assignee_id": new_id, "assignee_name": new_name}


# ══════════════════════════════════════════════════════════════════════════
# DUPLICATES INSPECTION & CLEANUP
# ══════════════════════════════════════════════════════════════════════════
_DUP_ENTITY_CONF = {
    "leads":     ("future_skills_leads",         "phone",        False, "lead_ref"),
    "trials":    ("future_skills_trials",        "parent_phone", True,  "trial_ref"),
    "customers": ("future_skills_subscriptions", "parent_phone", True,  "subscription_ref"),
    "renewals":  ("future_skills_subscriptions", "parent_phone", True,  "subscription_ref"),
}


@router.get("/admin/future-skills/duplicates")
async def admin_list_duplicates(
    entity: str = Query("leads", pattern=r"^(leads|trials|customers|renewals)$"),
    center_id: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    coll_name, phone_f, use_student, ref_f = _DUP_ENTITY_CONF[entity]
    scope_cid = _fs_scope_center_id(user)
    effective_cid = scope_cid or (center_id if center_id and center_id != "all" else None)
    q: dict = {"center_id": effective_cid} if effective_cid else {}
    if entity == "leads":
        q.setdefault("status", {"$ne": "lost"})
    elif entity in ("trials", "customers"):
        q.setdefault("crm_status", {"$nin": ["lost", "renewed_archived"]})
    elif entity == "renewals":
        q["crm_status"] = "active"
        q["renewal_date"] = {"$nin": [None, ""]}
    docs = await db[coll_name].find(q, {"_id": 0}).sort("created_at", 1).to_list(5000)

    buckets: dict = {}
    for d in docs:
        k = _duplicate_key(d, entity)
        if not k:
            continue
        buckets.setdefault(k, []).append(d)

    groups = []
    extra_total = 0
    for k, items in buckets.items():
        if len(items) < 2:
            continue
        # Primary record preference: active/converted first, has payment_date, latest renewal_date, then completeness
        def _score(item):
            s = 0
            if item.get("crm_status") == "active" or item.get("status") == "converted":
                s += 100
            if item.get("payment_date"):
                s += 40
            if item.get("batch_id"):
                s += 10
            if item.get("parent_name"):
                s += 5
            if item.get("amount_paid"):
                s += 5
            if item.get("notes"):
                s += 2
            ren_key = (item.get("renewal_date") or "")[:10]
            pay_key = (item.get("payment_date") or "")[:10]
            return (s, ren_key, pay_key, item.get("created_at") or "")
        ordered = sorted(items, key=_score, reverse=True)
        primary, extras = ordered[0], ordered[1:]
        extra_total += len(extras)
        groups.append({
            "key": k,
            "count": len(ordered),
            "primary": primary,
            "duplicates": extras,
            "ref_field": ref_f,
            "phone_field": phone_f,
        })
    groups.sort(key=lambda g: -g["count"])
    return {"entity": entity, "group_count": len(groups), "extra_count": extra_total, "groups": groups}


class DuplicateCleanupBody(BaseModel):
    entity: str = Field(..., pattern=r"^(leads|trials|customers|renewals)$")
    delete_ids: list[str] = Field(default_factory=list)


@router.post("/admin/future-skills/duplicates/cleanup")
async def admin_cleanup_duplicates(body: DuplicateCleanupBody, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    if not _fs_is_manager(user):
        raise HTTPException(status_code=403, detail="Only admins or centre owners can remove duplicate records")
    coll_name, _, _, _ = _DUP_ENTITY_CONF[body.entity]
    ids = [str(i).strip() for i in (body.delete_ids or []) if str(i).strip()]
    if not ids:
        return {"deleted": 0}
    scope_cid = _fs_scope_center_id(user)
    q: dict = {"id": {"$in": ids}}
    if scope_cid:
        q["center_id"] = scope_cid

    # Preserve missing batch_id / parent_name / email / source_ref onto surviving sibling before deleting
    to_remove = await db[coll_name].find(q, {"_id": 0}).to_list(500)
    for dup in to_remove:
        dkey = _duplicate_key(dup, body.entity)
        if not dkey:
            continue
        phone_f = _DUP_ENTITY_CONF[body.entity][1]
        t10 = _tail10(dup.get(phone_f) or "")
        if not t10:
            continue
        survivors = await db[coll_name].find(
            {"id": {"$nin": ids}, phone_f: {"$regex": f"{re.escape(t10)}$"}},
            {"_id": 0},
        ).limit(20).to_list(20)
        keeper = next((s for s in survivors if _duplicate_key(s, body.entity) == dkey), None)
        if keeper:
            patch = {}
            for fld in ("batch_id", "batch_label", "parent_name", "parent_email", "source_ref", "notes"):
                if not keeper.get(fld) and dup.get(fld):
                    patch[fld] = dup[fld]
            if patch:
                patch["updated_at"] = _now_iso()
                await db[coll_name].update_one({"id": keeper["id"]}, {"$set": patch})

    res = await db[coll_name].delete_many(q)
    return {"deleted": int(res.deleted_count)}


@router.get("/admin/future-skills/staff-options")
async def admin_fs_staff_options(user: dict = Depends(get_current_user)):
    """Combined list of active team members & onboarded educators for class pay & team expenses."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    seen_names: set = set()
    items: list = []
    async for t in db.team_users.find({"is_active": {"$ne": False}}, {"_id": 0, "id": 1, "name": 1, "email": 1, "phone": 1, "role": 1}):
        name = (t.get("name") or t.get("email") or "").strip()
        if not name:
            continue
        seen_names.add(name.lower())
        items.append({
            "id": t.get("id") or "",
            "name": name,
            "email": t.get("email") or "",
            "phone": t.get("phone") or "",
            "kind": "team",
            "label": f"{name} (Team)",
        })
    async for e in db.educator_applications.find({"status": {"$in": ["onboarded", "approved", "active"]}}, {"_id": 0, "id": 1, "name": 1, "full_name": 1, "email": 1, "phone": 1}):
        name = (e.get("name") or e.get("full_name") or "").strip()
        if not name or name.lower() in seen_names:
            continue
        seen_names.add(name.lower())
        items.append({
            "id": e.get("id") or "",
            "name": name,
            "email": e.get("email") or "",
            "phone": e.get("phone") or "",
            "kind": "educator",
            "label": f"{name} (Educator)",
        })
    items.sort(key=lambda x: x["name"].lower())
    return {"staff": items}

