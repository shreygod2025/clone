"""Field Reports — team members log a *field day*: a check-in with
geolocation + selfie, followed by any number of school visits (each with
its own location, contact list, board/students/fees, robotics status)
and their meeting notes.

Data model
──────────
The whole session lives inside one `field_reports` document — check-in
kicks it off, school visits & meeting reports get appended over the day.
This keeps the "one field day, many stops" story readable in a single
Mongo find, and mirrors how a paper day-book would work.

Endpoints
─────────
    POST  /api/field-reports/checkin        → open a session
    PATCH /api/field-reports/{id}/checkout  → close the session
    POST  /api/field-reports/{id}/school-visits    → add a visit
    PATCH /api/field-reports/{id}/school-visits/{visit_id}
    POST  /api/field-reports/{id}/school-visits/{visit_id}/meeting
    GET   /api/field-reports                → list (scoped by role)
    GET   /api/field-reports/export         → download CSV export (scoped by role)
    GET   /api/field-reports/{id}           → single detail

Scope
─────
Non-admin users see only their own reports. Admin or role-permission
`field_reports_admin` sees the entire team's reports.
"""
import csv
import io
import logging
import re
import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, List

from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, EmailStr

from .shared import db, get_current_user, has_field_visit_permission, has_full_admin_access, get_managed_user_ids

logger = logging.getLogger(__name__)
router = APIRouter(tags=["field-reports"])


# ── Models ──────────────────────────────────────────────────────────
class Contact(BaseModel):
    name: Optional[str] = Field("", max_length=120)
    phone: Optional[str] = Field(None, max_length=80)
    email: Optional[str] = Field(None, max_length=200)
    role: Optional[str] = Field(None, max_length=80)


def _normalize_contacts(raw_contacts: list) -> list:
    """Keep any contact that has at least one filled field (name/phone/email/role)."""
    cleaned = []
    for item in (raw_contacts or []):
        c = item.model_dump() if hasattr(item, "model_dump") else (dict(item) if isinstance(item, dict) else {})
        name = (c.get("name") or "").strip()
        phone = (c.get("phone") or "").strip() or None
        email = (c.get("email") or "").strip() or None
        role = (c.get("role") or "").strip()
        if any([name, phone, email, role]):
            cleaned.append({
                "name": name,
                "phone": phone,
                "email": email,
                "role": role,
            })
    return cleaned


class CheckInIn(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    photo_url: Optional[str] = None
    location_label: Optional[str] = Field(None, max_length=200)
    notes: Optional[str] = Field(None, max_length=1000)


class CheckOutIn(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    end_notes: Optional[str] = Field(None, max_length=1000)


class SchoolVisitIn(BaseModel):
    school_name: str = Field(..., min_length=1, max_length=200)
    contacts: List[Contact] = []
    city: Optional[str] = Field(None, max_length=80)
    board: Optional[str] = Field(None, max_length=40)         # CBSE / ICSE / IB / State / Other
    student_count: Optional[str] = Field(None, max_length=40) # bucket eg "500-1000"
    fees_range: Optional[str] = Field(None, max_length=40)    # bucket
    has_robotics: Optional[str] = Field(None, max_length=8)   # 'yes' | 'no'
    robotics_provider: Optional[str] = Field(None, max_length=120)  # only when has_robotics == 'yes'
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_label: Optional[str] = Field(None, max_length=200)
    photo_url: Optional[str] = None       # mandatory selfie/photo of the visit
    got_entry: Optional[str] = Field(None, max_length=8)      # 'yes' | 'no' — did they meet anyone
    lead_interested: Optional[str] = Field(None, max_length=8)  # 'yes' | 'no'
    lead_under_discussion: Optional[str] = Field(None, max_length=8)  # 'yes' | 'no'
    met_with: Optional[str] = Field(None, max_length=200)    # who did you meet (free text name)
    followup_mode: Optional[str] = Field(None, max_length=16)  # 'online' | 'offline'
    products_interested: List[str] = []   # OLL product ids/names
    sample_given: Optional[str] = Field(None, max_length=8)     # 'yes' | 'no'
    sample_product: Optional[str] = Field(None, max_length=200) # which product sample was given
    book_samples_given: Optional[str] = Field(None, max_length=8)  # 'yes' | 'no'
    book_sample_name: Optional[str] = Field(None, max_length=200)  # which book sample was given
    book_samples_qty: Optional[int] = Field(None, ge=0, le=100000)
    notes: Optional[str] = Field(None, max_length=1000)


def _validate_visit_payload(payload: SchoolVisitIn) -> None:
    if (payload.got_entry or "").lower() not in ("yes", "no"):
        raise HTTPException(status_code=400, detail="Please specify whether you got entry (Yes/No).")
    if (payload.got_entry or "").lower() == "yes" and not (payload.met_with or "").strip():
        raise HTTPException(status_code=400, detail="Please specify who you met since entry was completed.")
    if (payload.has_robotics or "").lower() not in ("yes", "no"):
        raise HTTPException(status_code=400, detail="Please specify whether the school has Robotics (Yes/No).")
    if (payload.lead_interested or "").lower() not in ("yes", "no"):
        raise HTTPException(status_code=400, detail="Please specify whether the lead is interested (Yes/No).")
    if payload.lead_under_discussion:
        lud = payload.lead_under_discussion.lower()
        if lud not in ("yes", "no"):
            raise HTTPException(status_code=400, detail="Please specify whether the lead is under discussion (Yes/No).")
    if payload.sample_given:
        sg = payload.sample_given.lower()
        if sg not in ("yes", "no"):
            raise HTTPException(status_code=400, detail="Please specify whether a sample was given (Yes/No).")
        if sg == "yes" and not (payload.sample_product or "").strip():
            raise HTTPException(status_code=400, detail="Please specify which product sample was given.")
        if sg == "no":
            payload.sample_product = None
    if payload.book_samples_given:
        bsg = payload.book_samples_given.lower()
        if bsg not in ("yes", "no"):
            raise HTTPException(status_code=400, detail="Please specify whether book samples were given (Yes/No).")
        if bsg == "yes" and (payload.book_samples_qty is None or payload.book_samples_qty < 1):
            raise HTTPException(status_code=400, detail="Please specify how many book samples were given (at least 1).")
        if bsg == "no":
            payload.book_samples_qty = None
            payload.book_sample_name = None


class MeetingIn(BaseModel):
    report: str = Field(..., min_length=1, max_length=4000)
    product_problems: Optional[str] = Field(None, max_length=2000)
    next_step: Optional[str] = Field(None, max_length=500)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_admin(user: dict) -> bool:
    perms = user.get("permissions") or []
    return has_full_admin_access(user) or "field_reports_admin" in perms


# ── Endpoints ───────────────────────────────────────────────────────
@router.post("/field-reports/checkin")
async def create_checkin(payload: CheckInIn, user: dict = Depends(get_current_user)):
    """Open a new field-day session."""
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    uid = user.get("id") or user.get("user_id")
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": uid,
        "user_name": user.get("name") or user.get("email"),
        "user_email": user.get("email"),
        "check_in": {
            "at": _now_iso(),
            "latitude": payload.latitude,
            "longitude": payload.longitude,
            "photo_url": payload.photo_url,
            "location_label": payload.location_label,
            "notes": payload.notes,
        },
        "check_out": None,
        "school_visits": [],
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    await db.field_reports.insert_one(doc)
    doc.pop("_id", None)
    return doc


def _haversine_km(a_lat, a_lon, b_lat, b_lon) -> float:
    """Great-circle distance in km between two lat/lon points."""
    import math
    if None in (a_lat, a_lon, b_lat, b_lon):
        return 0.0
    R = 6371.0
    dLat = math.radians(b_lat - a_lat)
    dLon = math.radians(b_lon - a_lon)
    la1 = math.radians(a_lat); la2 = math.radians(b_lat)
    x = (math.sin(dLat/2) ** 2) + math.cos(la1) * math.cos(la2) * (math.sin(dLon/2) ** 2)
    return round(2 * R * math.asin(math.sqrt(x)), 2)


def _report_distance_km(report: dict) -> float:
    """Total distance travelled during the field day: check-in → visits in
    order → check-out. Missing coords contribute 0 for that leg."""
    pts = []
    ci = report.get("check_in") or {}
    if ci.get("latitude") is not None:
        pts.append((ci["latitude"], ci["longitude"]))
    for v in (report.get("school_visits") or []):
        if v.get("latitude") is not None:
            pts.append((v["latitude"], v["longitude"]))
    co = report.get("check_out") or {}
    if co.get("latitude") is not None:
        pts.append((co["latitude"], co["longitude"]))
    total = 0.0
    for i in range(1, len(pts)):
        total += _haversine_km(pts[i-1][0], pts[i-1][1], pts[i][0], pts[i][1])
    return round(total, 2)


@router.patch("/field-reports/{report_id}/checkout")
async def check_out(report_id: str, payload: CheckOutIn, user: dict = Depends(get_current_user)):
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    r = await db.field_reports.find_one({"id": report_id})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    if not _is_admin(user) and r.get("user_id") != (user.get("id") or user.get("user_id")):
        raise HTTPException(status_code=403, detail="Access denied.")

    check_out = {"at": _now_iso(), "notes": payload.end_notes}
    if payload.latitude is not None: check_out["latitude"] = payload.latitude
    if payload.longitude is not None: check_out["longitude"] = payload.longitude

    r_after = {**r, "check_out": check_out}
    distance = _report_distance_km(r_after)

    await db.field_reports.update_one(
        {"id": report_id},
        {"$set": {
            "check_out": check_out,
            "distance_km": distance,
            "updated_at": _now_iso(),
        }},
    )
    fresh = await db.field_reports.find_one({"id": report_id}, {"_id": 0})
    return fresh


def _build_school_inquiry_fields(visit: dict, report: dict, user: dict, report_id: str, visit_id: str) -> dict:
    contacts = _normalize_contacts(visit.get("contacts") or [])
    first_contact = contacts[0] if contacts else {}
    met_with = (visit.get("met_with") or "").strip()
    if not contacts and met_with:
        contacts = [{"name": met_with, "role": "", "phone": "", "email": ""}]

    offerings = [o for o in (visit.get("products_interested") or []) if o]
    city = (visit.get("city") or "").strip()
    loc_label = (visit.get("location_label") or "").strip()
    student_bucket = (visit.get("student_count") or "").strip()
    owner_id = report.get("user_id") or user.get("id") or user.get("user_id") or ""
    owner_name = report.get("user_name") or user.get("name") or user.get("email") or ""
    owner_email = report.get("user_email") or user.get("email") or owner_id

    return {
        "school_name": (visit.get("school_name") or "").strip(),
        "contact_name": (first_contact.get("name") or met_with or first_contact.get("role") or "School Contact").strip(),
        "contact_role": (first_contact.get("role") or "").strip(),
        "phone": (first_contact.get("phone") or "").strip(),
        "email": (first_contact.get("email") or "").strip(),
        "location": city or loc_label,
        "address": loc_label or city,
        "latitude": visit.get("latitude"),
        "longitude": visit.get("longitude"),
        "board": (visit.get("board") or "").strip(),
        "student_count": student_bucket,
        "school_size": student_bucket,
        "fee_range": (visit.get("fees_range") or "").strip(),
        "has_robotics": (visit.get("has_robotics") or "").strip(),
        "robotics_provider": (visit.get("robotics_provider") or "").strip(),
        "met_with": met_with,
        "meeting_type": visit.get("followup_mode") or "offline",
        "school_contacts": contacts,
        "selected_offerings": offerings,
        "programs_interested": offerings,
        "lead_under_discussion": (visit.get("lead_under_discussion") or "").strip(),
        "sample_given": (visit.get("sample_given") or "").strip(),
        "sample_product": (visit.get("sample_product") or "").strip(),
        "book_samples_given": (visit.get("book_samples_given") or "").strip(),
        "book_sample_name": (visit.get("book_sample_name") or "").strip(),
        "book_samples_qty": visit.get("book_samples_qty"),
        "notes": (visit.get("notes") or "").strip(),
        "field_report_id": report_id,
        "field_visit_id": visit_id,
        "owner_id": owner_id,
        "owner_name": owner_name,
        "owner_email": owner_email,
    }


async def _sync_visit_to_school_crm(
    visit: dict,
    report: dict,
    user: dict,
    report_id: str,
    visit_id: str,
    existing_inquiry_id: Optional[str] = None,
) -> Optional[str]:
    """Create or link a School CRM New Lead (`school_inquiries`) when a Field Visit marks Lead Interested = Yes."""
    if (visit.get("lead_interested") or "").lower() != "yes":
        return existing_inquiry_id

    now_iso = _now_iso()
    mapped = _build_school_inquiry_fields(visit, report, user, report_id, visit_id)
    owner_id = mapped.pop("owner_id")
    owner_name = mapped.pop("owner_name")
    owner_email = mapped.pop("owner_email")

    try:
        # 1. If already linked to a School CRM record, sync updated details while it's still a New Lead
        if existing_inquiry_id:
            linked_doc = await db.school_inquiries.find_one({"id": existing_inquiry_id}, {"_id": 0, "id": 1, "status": 1})
            if linked_doc:
                if linked_doc.get("status") == "new":
                    patch = {k: v for k, v in mapped.items() if v not in ("", None, [])}
                    patch["updated_at"] = now_iso
                    await db.school_inquiries.update_one({"id": existing_inquiry_id}, {"$set": patch})
                return existing_inquiry_id

        # 2. Check for an existing matching school inquiry by exact name (regex-escaped) + city/location
        school_name = mapped["school_name"]
        if school_name:
            name_rx = {"$regex": f"^{re.escape(school_name)}$", "$options": "i"}
            loc_candidates = [v for v in {(visit.get("city") or "").strip(), (visit.get("location_label") or "").strip()} if v]
            dup_query = {"school_name": name_rx}
            if loc_candidates:
                loc_rxs = [{"location": {"$regex": f"^{re.escape(loc)}$", "$options": "i"}} for loc in loc_candidates]
                addr_rxs = [{"address": {"$regex": f"^{re.escape(loc)}$", "$options": "i"}} for loc in loc_candidates]
                dup_query["$or"] = loc_rxs + addr_rxs
            else:
                dup_query["location"] = ""

            existing = await db.school_inquiries.find_one(dup_query, {"_id": 0, "id": 1})
            if existing:
                return existing["id"]

        # 3. Create brand-new lead in School CRM under "new" (New Leads)
        new_id = str(uuid.uuid4())
        new_inquiry = {
            "id": new_id,
            **mapped,
            "status": "new",
            "source": "field_visit",
            "assigned_to": owner_id,
            "assigned_to_name": owner_name,
            "added_by": owner_id,
            "added_by_name": owner_name,
            "created_by": owner_email,
            "activity_log": [{
                "action": "created",
                "source": "field_visit",
                "by": owner_name,
                "at": now_iso,
                "details": "Auto-added as New Lead from Field Visit (Lead Interested: Yes)",
            }],
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        await db.school_inquiries.insert_one(new_inquiry)
        return new_id
    except Exception as exc:
        logger.warning("[field-reports] Failed to sync interested visit '%s' to School CRM: %s", visit.get("school_name"), exc)
        return existing_inquiry_id


@router.post("/field-reports/{report_id}/school-visits")
async def add_school_visit(report_id: str, payload: SchoolVisitIn, user: dict = Depends(get_current_user)):
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    _validate_visit_payload(payload)
    r = await db.field_reports.find_one({"id": report_id})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    if not _is_admin(user) and r.get("user_id") != (user.get("id") or user.get("user_id")):
        raise HTTPException(status_code=403, detail="Access denied.")

    visit_data = payload.model_dump()
    visit_data["contacts"] = _normalize_contacts(visit_data.get("contacts") or [])
    visit = {
        "id": str(uuid.uuid4()),
        "at": _now_iso(),
        **visit_data,
        "meeting": None,
    }
    visit["school_inquiry_id"] = await _sync_visit_to_school_crm(
        visit, r, user, report_id, visit["id"], existing_inquiry_id=None
    )

    await db.field_reports.update_one(
        {"id": report_id},
        {"$push": {"school_visits": visit},
         "$set":  {"updated_at": _now_iso()}},
    )
    # Recompute total distance so KM traveled updates as visits happen.
    fresh = await db.field_reports.find_one({"id": report_id}, {"_id": 0})
    distance = _report_distance_km(fresh)
    await db.field_reports.update_one({"id": report_id}, {"$set": {"distance_km": distance}})
    return visit


@router.patch("/field-reports/{report_id}/school-visits/{visit_id}")
async def edit_visit(report_id: str, visit_id: str, payload: SchoolVisitIn, user: dict = Depends(get_current_user)):
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    _validate_visit_payload(payload)
    r = await db.field_reports.find_one({"id": report_id})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    if not _is_admin(user) and r.get("user_id") != (user.get("id") or user.get("user_id")):
        raise HTTPException(status_code=403, detail="Access denied.")

    visits = r.get("school_visits") or []
    idx = next((i for i, v in enumerate(visits) if v.get("id") == visit_id), -1)
    if idx < 0:
        raise HTTPException(status_code=404, detail="Visit not found")

    existing = visits[idx]
    updated_fields = payload.model_dump()
    updated_fields["contacts"] = _normalize_contacts(updated_fields.get("contacts") or [])
    # Preserve id, timestamps, and previously-linked inquiry id
    updated_fields["id"]                = existing.get("id")
    updated_fields["at"]                = existing.get("at")
    updated_fields["meeting"]           = existing.get("meeting")
    updated_fields["school_inquiry_id"] = await _sync_visit_to_school_crm(
        updated_fields,
        r,
        user,
        report_id,
        visit_id,
        existing_inquiry_id=existing.get("school_inquiry_id"),
    )

    visits[idx] = updated_fields
    await db.field_reports.update_one(
        {"id": report_id},
        {"$set": {"school_visits": visits, "updated_at": _now_iso()}},
    )
    return updated_fields


@router.post("/field-reports/{report_id}/school-visits/{visit_id}/meeting")
async def upsert_meeting(report_id: str, visit_id: str, payload: MeetingIn, user: dict = Depends(get_current_user)):
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    r = await db.field_reports.find_one({"id": report_id})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    if not _is_admin(user) and r.get("user_id") != (user.get("id") or user.get("user_id")):
        raise HTTPException(status_code=403, detail="Access denied.")
    meeting = {
        "at": _now_iso(),
        **payload.model_dump(),
    }
    result = await db.field_reports.update_one(
        {"id": report_id, "school_visits.id": visit_id},
        {"$set": {"school_visits.$.meeting": meeting, "updated_at": _now_iso()}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Visit not found")
    return {"ok": True, "meeting": meeting}


_IST = timezone(timedelta(hours=5, minutes=30))

_LEGACY_PRODUCT_LABELS = {
    "robotics_lab": "Robotics Lab Setup",
    "individual_kit": "Individual Robotics Kit",
    "stem_curriculum": "STEM Curriculum Integration",
    "after_school": "After School Program",
    "teacher_training": "Teacher Training",
    "future_skills": "Future Skills (AI/Coding)",
    "exhibition": "Robotics Exhibition",
    "competition": "Robotics Competition",
    "techfest_iit_bombay": "Techfest, IIT Bombay",
}


async def _build_field_reports_query(
    user: dict,
    user_id: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> dict:
    """Validate access and build the Mongo query for listing/exporting field reports."""
    uid = user.get("id") or user.get("user_id")
    managed_ids = [] if _is_admin(user) else await get_managed_user_ids(uid)
    if not has_field_visit_permission(user) and not managed_ids:
        raise HTTPException(status_code=403, detail="Access denied.")

    query: dict = {}
    if not _is_admin(user):
        allowed_uids = [uid] + managed_ids
        if user_id:
            if user_id in allowed_uids:
                query["user_id"] = user_id
            else:
                raise HTTPException(status_code=403, detail="Access denied.")
        else:
            query["user_id"] = {"$in": allowed_uids}
    elif user_id:
        query["user_id"] = user_id
    if start_date or end_date:
        dr: dict = {}
        if start_date: dr["$gte"] = start_date
        if end_date:   dr["$lte"] = end_date
        query["created_at"] = dr
    return query


def _ist_day_key(iso_str: Optional[str]) -> str:
    if not iso_str:
        return ""
    try:
        dt = datetime.fromisoformat(str(iso_str).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(_IST).strftime("%Y-%m-%d")
    except Exception:
        return str(iso_str)[:10]


def _fmt_ist_dt(iso_str: Optional[str]) -> str:
    if not iso_str:
        return ""
    try:
        dt = datetime.fromisoformat(str(iso_str).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(_IST).strftime("%d %b %Y, %I:%M %p")
    except Exception:
        return str(iso_str)


def _fmt_yes_no(val: Optional[str]) -> str:
    s = str(val or "").strip().lower()
    if s == "yes":
        return "Yes"
    if s == "no":
        return "No"
    return ""


@router.get("/field-reports")
async def list_field_reports(
    user_id: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    query = await _build_field_reports_query(user, user_id=user_id, start_date=start_date, end_date=end_date)
    rows = await db.field_reports.find(query, {"_id": 0}).sort("created_at", -1).to_list(2000)
    return rows


@router.get("/field-reports/export")
async def export_field_reports_csv(
    user_id: Optional[str] = None,
    month: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Download field visit reports as a UTF-8 CSV file (scoped by role and optional filters)."""
    query = await _build_field_reports_query(user, user_id=user_id, start_date=start_date, end_date=end_date)
    rows = await db.field_reports.find(query, {"_id": 0}).sort("created_at", -1).to_list(2000)

    if month:
        rows = [
            r for r in rows
            if _ist_day_key((r.get("check_in") or {}).get("at") or r.get("created_at")).startswith(month)
        ]

    headers = [
        "Date", "Team Member", "Email", "Session Status", "Check-In Time",
        "Check-In Location", "Check-Out Time", "Session Distance (km)", "Record Type",
        "Visit Time", "School Name", "City", "Location / Address", "Board", "Students",
        "Fees Range", "Got Entry", "Met With", "Lead Interested", "Under Discussion",
        "Follow-up Mode", "Has Robotics", "Robotics Provider", "Products Interested",
        "Sample Given", "Sample Product", "Book Samples Given", "Book Sample Name",
        "Book Samples Qty", "Primary Contact Name", "Primary Contact Role",
        "Primary Contact Phone", "Primary Contact Email", "All Contacts",
        "Visit Notes", "Meeting Logged At", "Meeting Report", "Product Problems",
        "Next Step", "Visit Latitude", "Visit Longitude", "Visit Photo URL", "CRM Inquiry ID",
    ]

    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(headers)

    for r in rows:
        ci = r.get("check_in") or {}
        co = r.get("check_out")
        date_str = _ist_day_key(ci.get("at") or r.get("created_at"))
        user_name = r.get("user_name") or r.get("user_email") or "Unknown"
        user_email = r.get("user_email") or ""
        status = "Closed" if co else "Live"
        ci_time = _fmt_ist_dt(ci.get("at") or r.get("created_at"))
        ci_loc = ci.get("location_label") or ""
        co_time = _fmt_ist_dt(co.get("at")) if co else "Live / Open"
        dist_km = round(float(r.get("distance_km") or 0), 2)
        visits = r.get("school_visits") or []

        if not visits:
            writer.writerow([
                date_str, user_name, user_email, status, ci_time, ci_loc, co_time, dist_km,
                "Check-In Only (No Visits)", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
                "", "", "", "", "", "", "", "", "", "", ci.get("notes") or "", "", "", "", "", "", "", "", "",
            ])
            continue

        for v in visits:
            contacts = v.get("contacts") or []
            c0 = contacts[0] if contacts else {}
            all_contacts = "; ".join(
                " - ".join(filter(None, [
                    " ".join(filter(None, [c.get("name"), f"({c.get('role')})" if c.get("role") else ""])),
                    " / ".join(filter(None, [c.get("phone"), c.get("email")])),
                ]))
                for c in contacts
            )
            products = ", ".join(
                _LEGACY_PRODUCT_LABELS.get(pid, pid) for pid in (v.get("products_interested") or []) if pid
            )
            meeting = v.get("meeting") or {}
            writer.writerow([
                date_str, user_name, user_email, status, ci_time, ci_loc, co_time, dist_km,
                "School Visit", _fmt_ist_dt(v.get("at")), v.get("school_name") or "",
                v.get("city") or "", v.get("location_label") or "", v.get("board") or "",
                v.get("student_count") or "", v.get("fees_range") or "",
                _fmt_yes_no(v.get("got_entry")), v.get("met_with") or "",
                _fmt_yes_no(v.get("lead_interested")), _fmt_yes_no(v.get("lead_under_discussion")),
                (v.get("followup_mode") or "").capitalize(), _fmt_yes_no(v.get("has_robotics")),
                v.get("robotics_provider") or "", products, _fmt_yes_no(v.get("sample_given")),
                v.get("sample_product") or "", _fmt_yes_no(v.get("book_samples_given")),
                v.get("book_sample_name") or "", v.get("book_samples_qty") if v.get("book_samples_qty") is not None else "",
                c0.get("name") or "", c0.get("role") or "", c0.get("phone") or "", c0.get("email") or "",
                all_contacts, v.get("notes") or "",
                _fmt_ist_dt(meeting.get("at")) if meeting else "",
                meeting.get("report") or "", meeting.get("product_problems") or "",
                meeting.get("next_step") or "",
                v.get("latitude") if v.get("latitude") is not None else "",
                v.get("longitude") if v.get("longitude") is not None else "",
                v.get("photo_url") or "", v.get("school_inquiry_id") or "",
            ])

    month_part = re.sub(r"[^0-9A-Za-z_-]+", "-", month or _ist_day_key(datetime.now(timezone.utc).isoformat())[:7])
    filename = f"field-visit-report_{month_part}.csv"
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/field-reports/previous-visits")
async def get_previous_school_visits(user: dict = Depends(get_current_user)):
    """Return deduplicated latest-per-school prior visits done by the current user for auto-fill."""
    uid = user.get("id") or user.get("user_id")
    managed_ids = [] if _is_admin(user) else await get_managed_user_ids(uid)
    if not has_field_visit_permission(user) and not managed_ids:
        raise HTTPException(status_code=403, detail="Access denied.")

    rows = await db.field_reports.find(
        {"user_id": uid, "school_visits.0": {"$exists": True}},
        {"_id": 0, "day": 1, "created_at": 1, "school_visits": 1},
    ).sort("created_at", -1).to_list(1000)

    by_school: dict = {}
    for rep in rows:
        day_str = rep.get("day") or (str(rep.get("created_at") or "")[:10])
        for v in reversed(rep.get("school_visits") or []):
            sname = (v.get("school_name") or "").strip()
            if not sname:
                continue
            norm = re.sub(r"\s+", " ", sname.lower())
            if norm not in by_school:
                by_school[norm] = {
                    "school_name": sname,
                    "norm_key": norm,
                    "last_visited_day": day_str,
                    "visit_count": 1,
                    "city": v.get("city") or "",
                    "location_label": v.get("location_label") or "",
                    "board": v.get("board") or "",
                    "student_count": v.get("student_count") or "",
                    "fees_range": v.get("fees_range") or "",
                    "has_robotics": v.get("has_robotics") or "",
                    "robotics_provider": v.get("robotics_provider") or "",
                    "contacts": v.get("contacts") or [],
                    "met_with": v.get("met_with") or "",
                    "products_interested": v.get("products_interested") or [],
                    "followup_mode": v.get("followup_mode") or "online",
                    "lead_interested": v.get("lead_interested") or "",
                    "lead_under_discussion": v.get("lead_under_discussion") or "",
                }
            else:
                by_school[norm]["visit_count"] += 1

    return list(by_school.values())[:300]


@router.get("/field-reports/{report_id}")
async def get_field_report(report_id: str, user: dict = Depends(get_current_user)):
    uid = user.get("id") or user.get("user_id")
    managed = [] if _is_admin(user) else await get_managed_user_ids(uid)
    if not has_field_visit_permission(user) and not managed:
        raise HTTPException(status_code=403, detail="Access denied.")
    r = await db.field_reports.find_one({"id": report_id}, {"_id": 0})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    if not _is_admin(user) and r.get("user_id") != uid and r.get("user_id") not in managed:
        raise HTTPException(status_code=403, detail="Access denied.")
    return r


# ── Delete endpoints (admin OR owner OR manager) ────────────────────
@router.delete("/field-reports/{report_id}")
async def delete_field_report(report_id: str, user: dict = Depends(get_current_user)):
    """Delete an entire field-day session (check-in + all school visits)."""
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    r = await db.field_reports.find_one({"id": report_id}, {"_id": 0})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    uid = user.get("id") or user.get("user_id")
    is_owner = (r.get("user_id") == uid)
    is_admin = _is_admin(user)
    managed = await get_managed_user_ids(uid)
    is_manager = r.get("user_id") in managed
    if not is_admin and not is_owner and not is_manager:
        raise HTTPException(status_code=403, detail="Access denied.")
    await db.field_reports.delete_one({"id": report_id})
    return {"ok": True, "deleted_id": report_id}


@router.delete("/field-reports/{report_id}/school-visits/{visit_id}")
async def delete_school_visit(report_id: str, visit_id: str, user: dict = Depends(get_current_user)):
    """Remove a single school visit from a field report."""
    if not has_field_visit_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    r = await db.field_reports.find_one({"id": report_id})
    if not r:
        raise HTTPException(status_code=404, detail="Report not found")
    uid = user.get("id") or user.get("user_id")
    is_owner = (r.get("user_id") == uid)
    is_admin = _is_admin(user)
    managed = await get_managed_user_ids(uid)
    is_manager = r.get("user_id") in managed
    if not is_admin and not is_owner and not is_manager:
        raise HTTPException(status_code=403, detail="Access denied.")
    visits = [v for v in (r.get("school_visits") or []) if v.get("id") != visit_id]
    if len(visits) == len(r.get("school_visits") or []):
        raise HTTPException(status_code=404, detail="Visit not found")
    await db.field_reports.update_one(
        {"id": report_id},
        {"$set": {"school_visits": visits, "updated_at": _now_iso()}},
    )
    return {"ok": True, "deleted_visit_id": visit_id, "remaining": len(visits)}


# ── Simple email sender (used by the field visit "Send Email" action) ──
class EmailIn(BaseModel):
    to: EmailStr
    subject: str = Field(..., min_length=1, max_length=500)
    body_html: Optional[str] = None
    body_text: Optional[str] = None


@router.post("/emails/send")
async def send_email(payload: EmailIn, user: dict = Depends(get_current_user)):
    """Best-effort send via Resend. Records an outbox row regardless."""
    import os, httpx as _httpx
    resend_key = os.environ.get("RESEND_API_KEY", "")
    sender = os.environ.get("SENDER_EMAIL", "OLL Team <no-reply@oll.co>")
    outbox = {
        "id": str(uuid.uuid4()),
        "to": payload.to,
        "subject": payload.subject,
        "body_html": payload.body_html or "",
        "body_text": payload.body_text or "",
        "sent_by": user.get("id") or user.get("user_id"),
        "sent_by_name": user.get("name") or user.get("email"),
        "created_at": _now_iso(),
        "status": "queued",
        "error": None,
    }
    if not resend_key:
        outbox["status"] = "failed"
        outbox["error"] = "RESEND_API_KEY not configured"
        await db.email_outbox.insert_one(outbox)
        raise HTTPException(status_code=400, detail="Email service not configured")
    try:
        async with _httpx.AsyncClient(timeout=15) as client:
            r = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                json={
                    "from": sender,
                    "to": [payload.to],
                    "subject": payload.subject,
                    "html": payload.body_html or (payload.body_text or "").replace("\n", "<br>"),
                    "text": payload.body_text or "",
                },
            )
        if r.status_code >= 400:
            outbox["status"] = "failed"
            outbox["error"] = r.text[:400]
            await db.email_outbox.insert_one(outbox)
            raise HTTPException(status_code=400, detail=f"Email provider rejected the request: {r.text[:200]}")
        outbox["status"] = "sent"
        outbox["provider_response"] = r.json() if r.headers.get("content-type", "").startswith("application/json") else None
        await db.email_outbox.insert_one(outbox)
        return {"ok": True, "id": outbox["id"]}
    except HTTPException:
        raise
    except Exception as e:
        outbox["status"] = "failed"
        outbox["error"] = str(e)[:400]
        await db.email_outbox.insert_one(outbox)
        raise HTTPException(status_code=400, detail=f"Could not send email: {e}")
