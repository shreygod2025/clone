"""
Schools CRM, Onboarding, Email automation, PO management, and Student Tracking routes.
"""
import os
import uuid
import asyncio
import httpx
import io
import csv
import json
import re
import logging
import resend
from datetime import datetime, timezone, timedelta, date
from typing import List, Optional, Dict, Union, Any
from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, BackgroundTasks, Request, Response, Header, Query
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, ConfigDict, EmailStr

from .shared import (
    db, get_current_user, auto_assign_lead, get_relationship_managers,
    ensure_resend_api_key, EMAIL_TEMPLATES, send_educator_email, SENDER_EMAIL,
    get_next_ticket_number, has_school_permission, can_access_school,
    get_authorized_school_query, can_manage_user, has_permission,
    is_school_admin_or_manager, get_school_assignee_reply_to, resolve_requested_actor,
)
from .notifications import send_whatsapp_notification
from .expenses import transform_tracking_url, fetch_po_data, fetch_vendor_products, match_vendor_product, VENDOR_PUBLIC_API
from .payments import clear_payment_cache
try:
    from utils.school_offering_sync import (
        normalize_phone_key,
        normalize_school_name,
        normalize_base_school_name,
        stage_group_key,
        inquiries_belong_to_same_school,
        merge_unique_strings,
        build_offering_request_entry,
        merge_offerings_into_doc,
        merge_two_school_inquiries,
        pick_consolidation_target,
        plan_same_stage_auto_consolidations,
    )
except ImportError:
    from ..utils.school_offering_sync import (
        normalize_phone_key,
        normalize_school_name,
        normalize_base_school_name,
        stage_group_key,
        inquiries_belong_to_same_school,
        merge_unique_strings,
        build_offering_request_entry,
        merge_offerings_into_doc,
        merge_two_school_inquiries,
        pick_consolidation_target,
        plan_same_stage_auto_consolidations,
    )

router = APIRouter()

# ── Helpers ────────────────────────────────────────────────────────────────────
def get_followup_weekday_dates(start_date, count: int = 4, interval: int = 4) -> list:
    """Calculate N followup dates, each `interval` weekdays from the previous."""
    dates = []
    current = start_date
    for _ in range(count):
        weekdays_added = 0
        while weekdays_added < interval:
            current = current + timedelta(days=1)
            if current.weekday() < 5:  # Mon–Fri
                weekdays_added += 1
        dates.append(current)
    return dates


class SchoolInquiry(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    school_name: str
    contact_name: str = ""
    contact_role: str = ""  # Primary contact role (principal, director, computer_teacher, …)
    email: Optional[str] = ""          # made optional — AI-created leads may have no email
    phone: str = ""
    location: str = ""
    school_size: str = ""
    student_count: str = ""
    fee_range: str = ""
    board: str = ""
    address: str = ""  # Full school address
    state: str = ""   # School state (e.g., Maharashtra, Haryana)
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    geofence_radius: Optional[int] = None
    programs_interested: List[str] = []
    support_needed: List[str] = []
    status: str = "new"  # new, meeting_done, converted, active, renewal_meeting, renewed, lost, lost_lead, lost_customer, archived
    notes: str = ""
    comments: List[dict] = []
    meeting_date: Optional[str] = None
    meeting_time: Optional[str] = None
    meeting_type: str = "offline"  # offline, online
    followup_date: Optional[str] = None
    followup_comment: str = ""
    conversion_amount: Optional[Union[str, int, float]] = None
    quoted_price: Optional[Union[str, int, float]] = None  # Price quoted during meeting
    quoted_price_mode: str = "fixed"    # 'fixed' (total) | 'per_student' (× student_count)
    student_count_tier: str = ""        # 100-300, 300-500, 500-800, 800-1000, 1000-1500, 1500+, other
    is_upsell: bool = False             # true when created against an existing school
    parent_inquiry_id: str = ""         # original school inquiry id (upsell chain root)
    selected_offerings: Optional[List[str]] = None  # Offerings selected during meeting
    source: str = "website"
    referred_by: str = ""  # Name of person who referred (when source is referral)
    added_by: str = ""
    assigned_to: str = ""
    assigned_to_name: str = ""  # Name of assigned team member
    relationship_manager_id: str = ""  # RM assigned to converted schools
    relationship_manager_name: str = ""
    onboarding_data: Optional[dict] = None  # Onboarding details including offerings, pricing, contacts, payment tranches
    proposal_data: Optional[dict] = None  # Edit Lead / Generate Proposal data
    onboarding_workflow: Optional[dict] = None  # Onboarding workflow status and tracking
    activity_log: List[dict] = []  # Activity history log
    renewal_meeting_date: Optional[str] = None
    renewal_meeting_time: Optional[str] = None
    renewal_meeting_type: Optional[str] = None
    renewal_meeting_link: Optional[str] = None
    renewal_meeting_address: Optional[str] = None
    lost_reason: Optional[str] = None
    lead_value: Optional[float] = None  # Value of the lost lead/customer (for reports)
    followup_tasks: Optional[List[dict]] = None  # Auto-scheduled followup email tasks
    school_contacts: Optional[List[dict]] = []  # School team contacts
    book_samples_given: str = ""
    book_samples_qty: Optional[int] = None
    personalized_email_sent: Optional[bool] = None
    offering_requests: List[dict] = []
    has_new_offering: bool = False
    last_offering_added_at: Optional[str] = None
    merged_into: Optional[str] = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class SchoolInquiryCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")
    school_name: str
    contact_name: str
    contact_role: str = ""  # Primary contact role
    email: EmailStr
    phone: str
    location: str = ""
    school_size: str = ""
    student_count: str = ""
    student_count_tier: str = ""  # 100-300, 300-500, 500-800, 800-1000, 1000-1500, 1500+, other
    fee_range: str = ""
    board: str = ""
    address: str = ""  # Full school address
    programs_interested: List[str] = []
    support_needed: List[str] = []
    selected_offerings: Optional[List[str]] = None
    quoted_price: Optional[str] = None
    quoted_price_mode: str = "fixed"  # 'fixed' | 'per_student'
    is_upsell: bool = False
    parent_inquiry_id: str = ""
    meeting_date: Optional[str] = None
    meeting_time: Optional[str] = None
    meeting_type: str = "offline"
    source: str = "website"
    referred_by: str = ""
    added_by: str = ""
    added_by_name: str = ""
    assigned_to: str = ""
    assign_option: str = "admin"  # 'self' or 'admin'
    notes: str = ""
    school_contacts: Optional[List[dict]] = []  # School team contacts added at creation
    book_samples_given: str = ""
    book_samples_qty: Optional[int] = None
    send_personalized_email: bool = False
    force_new_lead: bool = False
    offering_requests: Optional[List[dict]] = None

class SchoolInquiryUpdate(BaseModel):
    model_config = ConfigDict(extra="ignore")
    status: Optional[str] = None
    school_name: Optional[str] = None
    contact_name: Optional[str] = None
    contact_role: Optional[str] = None  # Primary contact role
    phone: Optional[str] = None
    email: Optional[str] = None
    location: Optional[str] = None
    board: Optional[str] = None
    address: Optional[str] = None  # Full school address
    state: Optional[str] = None   # School state (for IGST vs CGST/SGST)
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    geofence_radius: Optional[int] = None
    model: Optional[str] = None
    total_students: Optional[int] = None
    school_size: Optional[str] = None
    fee_range: Optional[str] = None
    student_count: Optional[str] = None
    notes: Optional[str] = None
    meeting_date: Optional[str] = None
    meeting_time: Optional[str] = None
    meeting_type: Optional[str] = None
    meeting_mode: Optional[str] = None
    meeting_link: Optional[str] = None
    meeting_address: Optional[str] = None
    demo_status: Optional[str] = None
    followup_date: Optional[str] = None
    followup_time: Optional[str] = None
    followup_type: Optional[str] = None
    followup_comment: Optional[str] = None
    followup_status: Optional[str] = None
    conversion_amount: Optional[Union[str, int, float]] = None
    quoted_price: Optional[Union[str, int, float]] = None  # Price quoted during meeting
    quoted_price_mode: Optional[str] = None  # 'fixed' | 'per_student'
    student_count_tier: Optional[str] = None
    is_upsell: Optional[bool] = None
    parent_inquiry_id: Optional[str] = None
    assigned_to: Optional[str] = None
    onboarding_data: Optional[dict] = None
    proposal_data: Optional[dict] = None  # Edit Lead / Generate Proposal data
    selected_offerings: Optional[list] = None
    support_needed: Optional[list] = None
    programs_interested: Optional[list] = None
    offering_requests: Optional[List[dict]] = None
    last_offering_added_at: Optional[str] = None
    # Lost reason
    lost_reason: Optional[str] = None
    lead_value: Optional[float] = None  # Value of lost lead/customer
    # Renewal meeting fields
    renewal_meeting_date: Optional[str] = None
    renewal_meeting_time: Optional[str] = None
    renewal_meeting_type: Optional[str] = None
    renewal_meeting_link: Optional[str] = None
    renewal_meeting_address: Optional[str] = None
    # Documents (proposal, MOU, parent circular, etc.)
    documents: Optional[list] = None
    # School logo (Cloudinary URL, uploaded via /api/upload)
    logo_url: Optional[str] = None
    logo_filename: Optional[str] = None
    # School team contacts (synced at top-level for quick access)
    school_contacts: Optional[List[dict]] = None
    # Comments list (synced with web app CRM comments)
    comments: Optional[List[dict]] = None
    book_samples_given: Optional[str] = None
    book_samples_qty: Optional[int] = None
    website: Optional[str] = None


async def _sync_school_to_telecalling(
    inquiry: dict,
    update_data: Optional[dict] = None,
    user: Optional[dict] = None,
) -> None:
    """Keep db.telecalling_contacts synchronized whenever a School CRM lead/demo/followup updates."""
    if not inquiry or not inquiry.get("id"):
        return
    try:
        changes = update_data or {}
        now_iso = datetime.now(timezone.utc).isoformat()
        sid = inquiry["id"]
        tc_id = (inquiry.get("telecalling_contact_id") or "").strip()
        raw_phone = str(inquiry.get("phone") or "").strip()
        digits = re.sub(r"\D+", "", raw_phone)
        tail10 = digits[-10:] if len(digits) >= 7 else digits

        or_conds: List[dict] = [{"school_inquiry_id": sid}]
        if tc_id:
            or_conds.append({"id": tc_id})
        if tail10:
            or_conds.append({"phone": {"$regex": re.escape(tail10) + "$"}, "call_type": {"$ne": "franchise"}})

        existing = await db.telecalling_contacts.find_one({"$or": or_conds}, {"_id": 0})

        m_date = (inquiry.get("meeting_date") or "").strip()
        m_time = (inquiry.get("meeting_time") or "").strip()
        meeting_at = (f"{m_date}T{m_time}" if m_time else m_date) if m_date else None

        f_date = (inquiry.get("followup_date") or "").strip()
        f_time = (inquiry.get("followup_time") or "").strip()
        followup_at = (f"{f_date}T{f_time}" if f_time else f"{f_date}T10:00") if f_date else None
        if not followup_at and existing and existing.get("followup_at") and "followup_date" not in changes:
            followup_at = existing.get("followup_at")

        st = (inquiry.get("status") or "new").lower()
        demo_status = (inquiry.get("demo_status") or changes.get("demo_status") or "").lower()
        followup_status = (inquiry.get("followup_status") or changes.get("followup_status") or "").lower()

        if st in ("converted", "active", "renewal_meeting", "renewed"):
            tc_status = "converted"
            demo_status = "completed"
            followup_status = "completed"
        elif st in ("lost", "lost_lead", "lost_customer", "archived", "not_interested"):
            tc_status = "lost"
        elif st == "meeting_done" or demo_status == "completed":
            demo_status = "completed"
            if followup_status == "completed":
                tc_status = "followup_done"
            else:
                tc_status = "demo_done"
                if followup_at and not followup_status:
                    followup_status = "scheduled"
        elif st == "followup_done" or followup_status == "completed":
            followup_status = "completed"
            tc_status = "followup_done"
        elif meeting_at:
            tc_status = "demo_scheduled"
            if not demo_status or demo_status == "none":
                demo_status = "scheduled"
        elif followup_at:
            tc_status = "follow_up"
            if not followup_status or followup_status == "none":
                followup_status = "scheduled"
        else:
            tc_status = "interested" if st == "new" else st

        sync_fields: Dict[str, Any] = {
            "school_inquiry_id": sid,
            "school_name": inquiry.get("school_name") or "",
            "name": inquiry.get("contact_name") or inquiry.get("school_name") or "",
            "phone": raw_phone,
            "email": str(inquiry.get("email") or ""),
            "city": inquiry.get("location") or "",
            "address": inquiry.get("address") or "",
            "board": inquiry.get("board") or "",
            "role": inquiry.get("contact_role") or "",
            "products_interested": inquiry.get("selected_offerings") or inquiry.get("programs_interested") or [],
            "notes": inquiry.get("notes") or "",
            "status": tc_status,
            "call_picked": "yes",
            "lead_interested": "no" if tc_status == "lost" else "yes",
            "meeting_at": meeting_at,
            "followup_at": followup_at,
            "demo_status": demo_status or ("scheduled" if meeting_at else "none"),
            "followup_status": followup_status or ("scheduled" if followup_at else "none"),
            "meeting_mode": inquiry.get("meeting_mode") or inquiry.get("meeting_type") or "offline",
            "demo_type": inquiry.get("meeting_mode") or inquiry.get("meeting_type") or "offline",
            "meeting_link": inquiry.get("meeting_link") or "",
            "meeting_address": inquiry.get("meeting_address") or "",
            "updated_at": now_iso,
        }
        if inquiry.get("assigned_to") is not None:
            sync_fields["assigned_to"] = inquiry.get("assigned_to") or None
            sync_fields["assigned_to_name"] = inquiry.get("assigned_to_name") or ""

        if existing:
            await db.telecalling_contacts.update_one({"id": existing["id"]}, {"$set": sync_fields})
            if inquiry.get("telecalling_contact_id") != existing["id"]:
                await db.school_inquiries.update_one({"id": sid}, {"$set": {"telecalling_contact_id": existing["id"]}})
        elif meeting_at or followup_at or tc_status != "interested":
            new_tc_id = str(uuid.uuid4())
            actor = user or {}
            new_tc = {
                "id": new_tc_id,
                "call_type": "b2b",
                "source": inquiry.get("source") or "School CRM",
                "batch_name": "School CRM",
                "created_by": actor.get("id") or actor.get("email") or inquiry.get("added_by") or "",
                "created_at": inquiry.get("created_at") if isinstance(inquiry.get("created_at"), str) else now_iso,
                **sync_fields,
            }
            await db.telecalling_contacts.insert_one(new_tc)
            await db.school_inquiries.update_one({"id": sid}, {"$set": {"telecalling_contact_id": new_tc_id}})
    except Exception as exc:
        logging.getLogger(__name__).warning("school_inquiries -> telecalling sync failed: %s", exc)


async def _find_same_school_matches(doc: Dict[str, Any], include_archived: bool = False) -> List[Dict[str, Any]]:
    """Query inquiries matching `doc` as the same school (resolving merged stubs cleanly)."""
    if not doc:
        return []
    doc_id = str(doc.get("id") or "").strip()
    parent_id = str(doc.get("parent_inquiry_id") or "").strip()
    phone_key = normalize_phone_key(doc.get("phone"))
    raw_name = str(doc.get("school_name") or "").strip()
    name_norm = normalize_school_name(raw_name)
    base_name = normalize_base_school_name(raw_name)

    or_clauses: List[Dict[str, Any]] = []
    if parent_id:
        or_clauses.append({"id": parent_id})
        or_clauses.append({"parent_inquiry_id": parent_id})
    if doc_id:
        or_clauses.append({"parent_inquiry_id": doc_id})
    if phone_key:
        flex_phone_regex = r"\D*".join(re.escape(ch) for ch in phone_key)
        or_clauses.append({"phone": {"$regex": flex_phone_regex}})
    if raw_name:
        or_clauses.append({"school_name": {"$regex": f"^\\s*{re.escape(raw_name)}\\s*:?$", "$options": "i"}})
    if base_name and len(base_name.split()) >= 2:
        or_clauses.append({"school_name": {"$regex": f"^\\s*{re.escape(base_name)}(?:[,\\s(:-]|$)", "$options": "i"}})

    if not or_clauses:
        return []

    query: Dict[str, Any] = {"$or": or_clauses}
    if not include_archived:
        query["status"] = {"$nin": ["archived", "merged"]}

    candidates = await db.school_inquiries.find(
        query,
        {"_id": 0, "activity_log": 0, "onboarding_workflow": 0},
    ).to_list(150)

    # Resolve any matched merged_into stub back to its active target record
    stub_targets = list({
        str(c.get("merged_into")).strip()
        for c in candidates
        if c.get("merged_into")
    })
    if stub_targets:
        seen_cand_ids = {c.get("id") for c in candidates if c.get("id")}
        survivors = await db.school_inquiries.find(
            {"id": {"$in": stub_targets}, "status": {"$nin": ["archived", "merged"]}},
            {"_id": 0, "activity_log": 0, "onboarding_workflow": 0},
        ).to_list(50)
        for sv in survivors:
            if sv.get("id") and sv["id"] not in seen_cand_ids and not sv.get("merged_into"):
                candidates.append(sv)
                seen_cand_ids.add(sv["id"])

    return [
        c for c in candidates
        if not c.get("merged_into")
        and (not doc_id or c.get("id") != doc_id)
        and inquiries_belong_to_same_school(c, doc)
        and (c.get("school_name") or name_norm)
    ]


async def _auto_consolidate_same_stage_in_db(
    inquiries: List[Dict[str, Any]],
    user: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Detect any same-school duplicates (both same stage and across stages) in
    `inquiries`, automatically merge & update them onto the highest-priority
    primary school document in MongoDB, archive the duplicate records, and
    return the consolidated list.
    """
    if len(inquiries) < 2:
        return inquiries

    now_iso = datetime.now(timezone.utc).isoformat()
    actor_name = (user or {}).get("name") or (user or {}).get("email") or "Auto Sync"

    _, preview_plans = plan_same_stage_auto_consolidations(inquiries, now_iso, actor_name=actor_name, cross_stage=True)
    if not preview_plans:
        return inquiries

    # Fetch full un-slimmed docs ONLY for IDs participating in duplicate groups
    involved_ids: List[str] = []
    for plan in preview_plans:
        if plan.get("target_id"):
            involved_ids.append(plan["target_id"])
        for src_id, _ in plan.get("archived_sources") or []:
            involved_ids.append(src_id)

    full_docs = await db.school_inquiries.find(
        {"id": {"$in": list(dict.fromkeys(involved_ids))}, "status": {"$nin": ["archived", "merged"]}},
        {"_id": 0},
    ).to_list(len(involved_ids) + 10)
    full_docs = [d for d in full_docs if not d.get("merged_into")]

    _, full_plans = plan_same_stage_auto_consolidations(full_docs, now_iso, actor_name=actor_name, cross_stage=True)
    if not full_plans:
        return inquiries

    updated_targets: Dict[str, Dict[str, Any]] = {}
    archived_ids = set()

    for plan in full_plans:
        target_id = plan["target_id"]
        set_fields = plan["set_fields"]
        act_entries = plan["activity_entries"]

        update_ops: Dict[str, Any] = {"$set": set_fields}
        if act_entries:
            update_ops["$push"] = {"activity_log": {"$each": act_entries}}
        await db.school_inquiries.update_one({"id": target_id}, update_ops)

        for src_id, src_archive in plan["archived_sources"]:
            await db.school_inquiries.update_one({"id": src_id}, {"$set": src_archive})
            await db.school_inquiries.update_many(
                {"parent_inquiry_id": src_id},
                {"$set": {"parent_inquiry_id": target_id}},
            )
            archived_ids.add(src_id)

        clear_payment_cache(f"school_payment_{target_id}")
        merged_full = plan.get("merged_doc") or await db.school_inquiries.find_one({"id": target_id}, {"_id": 0})
        if merged_full:
            await _sync_school_to_telecalling(merged_full, set_fields, user)
            updated_targets[target_id] = merged_full

    # Patch the returned list in-place while preserving its slimmed projection shape
    consolidated_out: List[Dict[str, Any]] = []
    for item in inquiries:
        iid = item.get("id")
        if iid in archived_ids:
            continue
        if iid in updated_targets:
            merged_full = updated_targets[iid]
            patched = dict(item)
            for key in (
                "school_name", "location", "board", "address", "student_count", "school_size",
                "fee_range", "email", "contact_name", "contact_role", "quoted_price",
                "meeting_date", "meeting_time", "selected_offerings", "support_needed",
                "programs_interested", "offering_requests", "has_new_offering", "is_upsell",
                "last_offering_added_at", "documents", "comments", "notes", "school_contacts",
                "followup_tasks", "telecalling_contact_id", "updated_at",
            ):
                if key in merged_full:
                    patched[key] = merged_full[key]
            consolidated_out.append(patched)
        else:
            consolidated_out.append(item)

    return consolidated_out


# ── Routes ─────────────────────────────────────────────────────────────────────
_optional_bearer = HTTPBearer(auto_error=False)


def _normalize_school_doc_for_model(doc: dict) -> dict:
    """Coerce nullable legacy fields in a Mongo school doc before constructing SchoolInquiry."""
    cleaned = dict(doc or {})
    for key in (
        "contact_name", "contact_role", "email", "phone", "location", "school_size",
        "student_count", "fee_range", "board", "address", "state", "status", "notes",
        "meeting_type", "followup_comment", "quoted_price_mode", "student_count_tier",
        "parent_inquiry_id", "source", "referred_by", "added_by", "assigned_to",
        "assigned_to_name", "relationship_manager_id", "relationship_manager_name",
        "book_samples_given",
    ):
        if cleaned.get(key) is None:
            cleaned[key] = ""
        elif key == "student_count" and not isinstance(cleaned[key], str):
            cleaned[key] = str(cleaned[key])
    for list_key in ("programs_interested", "support_needed", "comments", "activity_log", "offering_requests", "school_contacts"):
        if cleaned.get(list_key) is None:
            cleaned[list_key] = []
    if isinstance(cleaned.get("created_at"), str):
        cleaned["created_at"] = datetime.fromisoformat(cleaned["created_at"].replace("Z", "+00:00"))
    if isinstance(cleaned.get("updated_at"), str):
        cleaned["updated_at"] = datetime.fromisoformat(cleaned["updated_at"].replace("Z", "+00:00"))
    return cleaned


@router.post("/schools/inquiry", response_model=SchoolInquiry)
async def create_school_inquiry(
    data: SchoolInquiryCreate,
    request: Request = None,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_optional_bearer),
):
    inquiry = SchoolInquiry(**data.model_dump(exclude_none=True))

    actor = None
    if credentials is not None:
        try:
            auth_user = await get_current_user(credentials)
            actor = await resolve_requested_actor(auth_user, request)
        except HTTPException:
            actor = None

    # Handle assignment based on assign_option
    assign_option = getattr(data, 'assign_option', None) or 'admin'
    added_by = getattr(data, 'added_by', None) or ((actor or {}).get("id") or "")
    added_by_name = getattr(data, 'added_by_name', None) or ((actor or {}).get("name") or (actor or {}).get("email") or "")

    if assign_option == 'self' and added_by:
        inquiry.assigned_to = added_by
        inquiry.assigned_to_name = added_by_name or ''
    elif data.assigned_to:
        if not inquiry.assigned_to_name:
            assignee_doc = await db.team_users.find_one(
                {"id": data.assigned_to},
                {"_id": 0, "name": 1, "email": 1},
            )
            if assignee_doc:
                inquiry.assigned_to_name = assignee_doc.get("name") or assignee_doc.get("email") or ""
    else:
        assigned = await auto_assign_lead('school', data.location or '', 'offline')
        if assigned and assigned.get('user_id'):
            inquiry.assigned_to = assigned['user_id']
            inquiry.assigned_to_name = assigned.get('user_name', '')

    inquiry_dict = inquiry.model_dump()
    if added_by:
        inquiry_dict['added_by'] = added_by
        inquiry_dict['added_by_name'] = added_by_name

    now_iso = datetime.now(timezone.utc).isoformat()
    inquiry_dict['created_at'] = now_iso
    inquiry_dict['updated_at'] = now_iso

    same_school_matches = await _find_same_school_matches(inquiry_dict, include_archived=True)

    # Direct Updation: whenever the same school already exists (same stage, different
    # stage, or manually archived), update that school record directly instead of
    # creating a duplicate card (and auto-unarchive it if it was in Archive).
    incoming_status = inquiry_dict.get("status") or "new"
    if same_school_matches and not getattr(data, "force_new_lead", False):
        active_matches = [m for m in same_school_matches if (m.get("status") or "").lower() != "archived"]
        pool_for_target = active_matches or same_school_matches
        if len(pool_for_target) > 1:
            pool_for_target = await _auto_consolidate_same_stage_in_db(pool_for_target)
        target_doc = pick_consolidation_target(pool_for_target) or pool_for_target[0]
        actor_label = added_by_name or data.contact_name or data.source or "Website / CRM"
        set_fields, activity_entries = merge_offerings_into_doc(
            target_doc, inquiry_dict, now_iso, actor_name=actor_label
        )
        update_ops = {"$set": set_fields}
        if activity_entries:
            update_ops["$push"] = {"activity_log": {"$each": activity_entries}}
        await db.school_inquiries.update_one({"id": target_doc["id"]}, update_ops)
        clear_payment_cache(f"school_payment_{target_doc['id']}")
        updated_doc = await db.school_inquiries.find_one({"id": target_doc["id"]}, {"_id": 0})
        if updated_doc:
            await _sync_school_to_telecalling(updated_doc, set_fields, actor)
            if getattr(data, "send_personalized_email", False) and (updated_doc.get("email") or data.email):
                try:
                    await _dispatch_personalized_school_email({
                        "school_name": updated_doc.get("school_name") or data.school_name or data.contact_name,
                        "contact_name": updated_doc.get("contact_name") or data.contact_name,
                        "email": str(updated_doc.get("email") or data.email),
                        "programs_interested": data.programs_interested or [],
                        "selected_offerings": data.selected_offerings or [],
                        "meeting_date": data.meeting_date,
                        "meeting_time": data.meeting_time,
                    })
                    updated_doc["personalized_email_sent"] = True
                except Exception as email_err:
                    logging.getLogger(__name__).warning("Auto personalized school email failed: %s", email_err)
                    updated_doc["personalized_email_sent"] = False
            return SchoolInquiry(**_normalize_school_doc_for_model(updated_doc))

    # Ensure offering_requests has the initial selection recorded
    initial_sel = merge_unique_strings(data.selected_offerings or [])
    initial_sup = merge_unique_strings(data.support_needed or [])
    initial_prog = merge_unique_strings(data.programs_interested or [])
    if initial_sel or initial_sup or initial_prog:
        req_list = getattr(data, "offering_requests", None) or [
            build_offering_request_entry(
                offerings=initial_sel,
                support_needed=initial_sup,
                programs_interested=initial_prog,
                source=data.source or "website",
                contact_name=data.contact_name or "",
                phone=str(data.phone or ""),
                stage=incoming_status,
                notes=data.notes or "",
                quoted_price=data.quoted_price,
                requested_at=now_iso,
                is_upsell=bool(inquiry_dict.get("is_upsell")),
            )
        ]
        inquiry_dict["offering_requests"] = req_list
        inquiry_dict["last_offering_added_at"] = now_iso
        inquiry.offering_requests = req_list
        inquiry.last_offering_added_at = now_iso

    # Auto-schedule 4 followup tasks (every 4 weekdays)
    today = datetime.now(timezone.utc).date()
    followup_dates = get_followup_weekday_dates(today, count=4, interval=4)
    followup_tasks = [
        {
            "id": str(uuid.uuid4()),
            "number": i + 1,
            "scheduled_date": followup_dates[i].isoformat(),
            "email_type": f"followup_{i + 1}",
            "status": "pending",
            "sent_at": None,
            "sent_by": None
        }
        for i in range(4)
    ]
    inquiry_dict['followup_tasks'] = followup_tasks
    inquiry.followup_tasks = followup_tasks

    await db.school_inquiries.insert_one(inquiry_dict)
    inquiry_dict.pop("_id", None)
    await _sync_school_to_telecalling(inquiry_dict, user=actor)

    if getattr(data, "send_personalized_email", False) and data.email:
        try:
            await _dispatch_personalized_school_email({
                "school_name": data.school_name or data.contact_name,
                "contact_name": data.contact_name,
                "email": str(data.email),
                "programs_interested": data.programs_interested or [],
                "selected_offerings": data.selected_offerings or [],
                "meeting_date": data.meeting_date,
                "meeting_time": data.meeting_time,
            })
            inquiry.personalized_email_sent = True
        except Exception as email_err:
            logging.getLogger(__name__).warning("Auto personalized school email failed: %s", email_err)
            inquiry.personalized_email_sent = False

    return inquiry

@router.get("/schools/names")
async def get_school_names_list(user: dict = Depends(get_current_user)):
    """Lightweight endpoint returning only id + school_name for dropdowns, scoped to permitted records"""
    if not (has_school_permission(user) or has_permission(user, "expenses") or has_permission(user, "pnl") or has_permission(user, "reports")):
        raise HTTPException(status_code=403, detail="Access denied.")
    query = await get_authorized_school_query(user)
    schools = await db.school_inquiries.find(query, {"_id": 0, "id": 1, "school_name": 1}).sort("school_name", 1).to_list(2000)
    return schools


@router.get("/schools/inquiries")
async def get_school_inquiries(
    status: Optional[str] = None,
    view_all: bool = False,
    user: dict = Depends(get_current_user)
):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    base_query = await get_authorized_school_query(user)
    not_merged_filter = {
        "status": {"$ne": "merged"},
        "$or": [{"merged_into": {"$exists": False}}, {"merged_into": None}, {"merged_into": ""}],
    }
    status_query = {}
    if status:
        if "," in status:
            status_query["status"] = {"$in": status.split(",")}
        else:
            status_query["status"] = status

    clauses = [not_merged_filter]
    if base_query:
        clauses.append(base_query)
    if status_query:
        clauses.append(status_query)
    query = {"$and": clauses} if len(clauses) > 1 else not_merged_filter

    user_id = user.get("user_id", user.get("id", ""))
    user_email = (user.get("email") or "").strip()
    user_name  = (user.get("name")  or "").strip()

    # Slim `onboarding_workflow` server-side in MongoDB: strips massive nested step
    # blobs (e.g. `steps.lms_setup.data.students_list`, up to 188 KB/school) while
    # preserving `tracking_token` and each step's `completed` boolean for the CRM
    # progress bar. Full workflow is still loaded on demand via GET /schools/{id}/onboarding.
    pipeline = [
        {"$match": query},
        {"$sort": {"created_at": -1}},
        {"$limit": 1000},
        {"$project": {"_id": 0, "activity_log": 0}},
        {"$set": {
            "onboarding_workflow": {
                "$cond": [
                    {"$eq": [{"$type": "$onboarding_workflow"}, "object"]},
                    {
                        "tracking_token": "$onboarding_workflow.tracking_token",
                        "started_at": "$onboarding_workflow.started_at",
                        "completed_at": "$onboarding_workflow.completed_at",
                        "current_step": "$onboarding_workflow.current_step",
                        "is_renewal": "$onboarding_workflow.is_renewal",
                        "steps": {
                            "$cond": [
                                {"$eq": [{"$type": "$onboarding_workflow.steps"}, "object"]},
                                {
                                    "$arrayToObject": {
                                        "$map": {
                                            "input": {"$objectToArray": "$onboarding_workflow.steps"},
                                            "as": "st",
                                            "in": {
                                                "k": "$$st.k",
                                                "v": {
                                                    "completed": {"$ifNull": ["$$st.v.completed", False]},
                                                },
                                            },
                                        }
                                    }
                                },
                                {},
                            ]
                        },
                    },
                    "$$REMOVE",
                ]
            }
        }},
    ]
    inquiries = await db.school_inquiries.aggregate(pipeline, batchSize=1000).to_list(1000)
    inquiries = await _auto_consolidate_same_stage_in_db(inquiries, user)
    
    # Add ownership flag for display purposes
    is_admin_or_mgr = is_school_admin_or_manager(user) or user.get("role") in ["admin", "super_admin"]
    for inq in inquiries:
        if isinstance(inq.get('created_at'), datetime):
            inq['created_at'] = inq['created_at'].isoformat()
        if isinstance(inq.get('updated_at'), datetime):
            inq['updated_at'] = inq['updated_at'].isoformat()
        
        owner_candidates = {c for c in (user_id, user_email, user_name) if c}
        is_owner = is_admin_or_mgr or bool(owner_candidates.intersection({
            inq.get('assigned_to'), inq.get('assigned_to_name'),
            inq.get('added_by'),
            inq.get('relationship_manager_id'), inq.get('relationship_manager_name'),
        }))
        inq['is_owner']  = is_owner
        inq['is_viewer'] = not is_owner
        
        for po_req in inq.get('po_requests', []):
            if po_req.get('tracking_url'):
                po_req['tracking_url'] = transform_tracking_url(po_req['tracking_url'])
        for sample_req in inq.get('sample_requests', []):
            if sample_req.get('tracking_url'):
                sample_req['tracking_url'] = transform_tracking_url(sample_req['tracking_url'])
    
    return inquiries

@router.delete("/schools/inquiry/{inquiry_id}")
async def delete_school_inquiry(inquiry_id: str, user: dict = Depends(get_current_user)):
    """Delete a school inquiry/lead"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not inquiry:
        raise HTTPException(status_code=404, detail="Lead not found")
    
    if not await can_access_school(user, inquiry):
        raise HTTPException(status_code=403, detail="Access denied.")

    user_id = user.get("user_id", user.get("id", ""))
    is_admin = is_school_admin_or_manager(user) or user.get("role") in ["admin", "super_admin"]
    is_owner = inquiry.get("assigned_to") == user_id or inquiry.get("added_by") == user_id
    is_manager = await can_manage_user(user, inquiry.get("assigned_to") or "")
    
    if not is_admin and not is_owner and not is_manager:
        raise HTTPException(status_code=403, detail="Access denied.")
    
    await db.school_inquiries.delete_one({"id": inquiry_id})
    return {"message": "Lead deleted successfully"}

@router.delete("/schools/inquiry/{inquiry_id}/contacts/{contact_index}")
async def delete_school_contact(inquiry_id: str, contact_index: int, user: dict = Depends(get_current_user)):
    """Delete a contact from a school inquiry"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not inquiry:
        raise HTTPException(status_code=404, detail="School not found")

    if not await can_access_school(user, inquiry):
        raise HTTPException(status_code=403, detail="Access denied.")
    
    school_contacts = inquiry.get("school_contacts", [])
    if contact_index < 0 or contact_index >= len(school_contacts):
        raise HTTPException(status_code=404, detail="Contact not found")
    
    school_contacts.pop(contact_index)
    await db.school_inquiries.update_one(
        {"id": inquiry_id}, 
        {"$set": {"school_contacts": school_contacts, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    return {"message": "Contact deleted successfully"}

@router.delete("/educator-applications/{application_id}")
async def delete_educator_application(application_id: str, user: dict = Depends(get_current_user)):
    """Delete an educator application"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete applications")
    
    result = await db.educator_applications.delete_one({"id": application_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"message": "Application deleted successfully"}

@router.delete("/team-applications/{application_id}")
async def delete_team_application(application_id: str, user: dict = Depends(get_current_user)):
    """Delete a team application"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete applications")
    
    result = await db.team_applications.delete_one({"id": application_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"message": "Application deleted successfully"}

@router.delete("/growth-partner-applications/{application_id}")
async def delete_growth_partner_application(application_id: str, user: dict = Depends(get_current_user)):
    """Delete a growth partner application"""
    if not is_school_admin_or_manager(user) and user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins and managers can delete applications")
    
    result = await db.growth_partner_applications.delete_one({"id": application_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"message": "Application deleted successfully"}

@router.get("/schools/inquiry/{inquiry_id}")
async def get_school_inquiry(inquiry_id: str, user: dict = Depends(get_current_user)):
    """Get a single school inquiry by ID."""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    doc = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    if not await can_access_school(user, doc):
        raise HTTPException(status_code=403, detail="Access denied.")
    return doc

@router.patch("/schools/inquiry/{inquiry_id}")
async def update_school_inquiry(
    inquiry_id: str,
    data: SchoolInquiryUpdate,
    user: dict = Depends(get_current_user)
):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    # Get current inquiry to track changes
    current_inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not current_inquiry:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    if not await can_access_school(user, current_inquiry):
        raise HTTPException(status_code=403, detail="Access denied.")
    
    update_data = {k: v for k, v in data.model_dump().items() if v is not None}
    update_data['updated_at'] = datetime.now(timezone.utc).isoformat()

    # If the assignee changed, always refresh ``assigned_to_name`` so the
    # school card stops showing the previous owner (or the seed "OLL").
    # Runs on both re-assign (userId provided) and un-assign (empty string).
    if 'assigned_to' in update_data and update_data.get('assigned_to') != current_inquiry.get('assigned_to'):
        new_uid = (update_data.get('assigned_to') or '').strip()
        if new_uid:
            if not await can_manage_user(user, new_uid):
                raise HTTPException(status_code=403, detail="Access denied.")
            assignee_doc = await db.team_users.find_one(
                {"id": new_uid},
                {"_id": 0, "name": 1, "email": 1},
            )
            update_data['assigned_to_name'] = (
                (assignee_doc or {}).get('name')
                or (assignee_doc or {}).get('email')
                or ''
            )
        else:
            # Un-assign — clear cached name too
            update_data['assigned_to_name'] = ''
    
    # Track status changes and other important updates in activity_log
    activity_entries = []
    
    # Status change
    if 'status' in update_data and update_data['status'] != current_inquiry.get('status'):
        activity_entries.append({
            "type": "status_change",
            "timestamp": update_data['updated_at'],
            "old_status": current_inquiry.get('status'),
            "new_status": update_data['status'],
            "description": f"Status changed from {current_inquiry.get('status', 'new')} to {update_data['status']}",
            "by": user.get('name', user.get('email', 'System'))
        })
    
    # Meeting scheduled
    if 'meeting_date' in update_data and update_data.get('meeting_date') != current_inquiry.get('meeting_date'):
        activity_entries.append({
            "type": "meeting_scheduled",
            "timestamp": update_data['updated_at'],
            "description": f"Meeting scheduled for {update_data.get('meeting_date')} at {update_data.get('meeting_time', 'TBD')}",
            "details": {
                "meeting_date": update_data.get('meeting_date'),
                "meeting_time": update_data.get('meeting_time'),
                "meeting_mode": update_data.get('meeting_mode')
            },
            "by": user.get('name', user.get('email', 'System'))
        })
    
    # Renewal meeting scheduled
    if 'renewal_meeting_date' in update_data and update_data.get('renewal_meeting_date') != current_inquiry.get('renewal_meeting_date'):
        activity_entries.append({
            "type": "renewal_meeting_scheduled",
            "timestamp": update_data['updated_at'],
            "description": f"Renewal meeting scheduled for {update_data.get('renewal_meeting_date')} at {update_data.get('renewal_meeting_time', 'TBD')}",
            "details": {
                "meeting_date": update_data.get('renewal_meeting_date'),
                "meeting_time": update_data.get('renewal_meeting_time'),
                "meeting_type": update_data.get('renewal_meeting_type')
            },
            "by": user.get('name', user.get('email', 'System'))
        })
    
    # Followup scheduled
    if 'followup_date' in update_data and update_data.get('followup_date') != current_inquiry.get('followup_date'):
        activity_entries.append({
            "type": "followup_scheduled",
            "timestamp": update_data['updated_at'],
            "description": f"Followup ({update_data.get('followup_type', 'general')}) scheduled for {update_data.get('followup_date')}",
            "details": {
                "followup_date": update_data.get('followup_date'),
                "followup_type": update_data.get('followup_type'),
                "followup_comment": update_data.get('followup_comment')
            },
            "by": user.get('name', user.get('email', 'System'))
        })
    
    # Notes added/updated — also sync to comments so Notes and Comments stay identical
    if 'notes' in update_data and update_data.get('notes') != current_inquiry.get('notes'):
        new_notes_str = str(update_data.get('notes') or '').strip()
        old_notes_str = str(current_inquiry.get('notes') or '').strip()
        activity_entries.append({
            "type": "notes_updated",
            "timestamp": update_data['updated_at'],
            "description": f"Notes updated: {new_notes_str[:50]}...",
            "by": user.get('name', user.get('email', 'System'))
        })
        if new_notes_str:
            if old_notes_str and new_notes_str.startswith(old_notes_str):
                diff_text = new_notes_str[len(old_notes_str):].strip()
            else:
                diff_text = new_notes_str
            existing_comments = list(current_inquiry.get('comments') or [])
            last_comment_text = (existing_comments[-1].get('text') or '').strip() if existing_comments else ''
            if diff_text and diff_text != last_comment_text:
                synced_comment = {
                    "id": str(uuid.uuid4()),
                    "text": diff_text,
                    "author": user.get('name', user.get('email', 'Admin')),
                    "created_at": update_data['updated_at']
                }
                existing_comments.append(synced_comment)
                update_data['comments'] = existing_comments
    
    # Assignment changed
    if 'assigned_to' in update_data and update_data.get('assigned_to') != current_inquiry.get('assigned_to'):
        activity_entries.append({
            "type": "assigned",
            "timestamp": update_data['updated_at'],
            "description": f"Assigned to {update_data.get('assigned_to_name', update_data.get('assigned_to', 'team member'))}",
            "by": user.get('name', user.get('email', 'System'))
        })
    
    # Add activity entries to the log
    if activity_entries:
        await db.school_inquiries.update_one(
            {"id": inquiry_id},
            {"$push": {"activity_log": {"$each": activity_entries}}}
        )

    # When moving back from active -> converted (or renewed -> renewal_meeting/active),
    # reset onboarding workflow's completed flags so admin can re-complete steps and
    # trigger the auto-transition back to active. Preserve all step data.
    if 'status' in update_data:
        old_status = current_inquiry.get('status')
        new_status = update_data['status']
        is_move_back = (
            (old_status == 'active' and new_status == 'converted') or
            (old_status == 'renewed' and new_status in ('renewal_meeting', 'active'))
        )
        if is_move_back:
            workflow = current_inquiry.get('onboarding_workflow') or {}
            steps = workflow.get('steps') or {}
            if steps:
                reset_steps = {}
                first_incomplete = None
                for sk, sv in steps.items():
                    new_step = dict(sv) if isinstance(sv, dict) else {}
                    new_step['completed'] = False
                    new_step['completed_date'] = None
                    reset_steps[sk] = new_step
                    if first_incomplete is None:
                        first_incomplete = sk
                workflow['steps'] = reset_steps
                workflow['completed_at'] = None
                workflow['current_step'] = first_incomplete
                timeline = workflow.get('timeline') or []
                timeline.append({
                    "action": f"Moved back to {new_status.replace('_', ' ').title()} - Onboarding reopened",
                    "date": update_data['updated_at'],
                    "by": user.get('name', user.get('email', 'System'))
                })
                workflow['timeline'] = timeline
                update_data['onboarding_workflow'] = workflow

    # Keep documents deduplicated by URL when explicitly supplied via PATCH,
    # and clear onboarding_data.mou_url if the active MOU was deleted from documents.
    if 'documents' in update_data and isinstance(update_data['documents'], list):
        deduped_docs = []
        seen_urls = set()
        for d in update_data['documents']:
            if not isinstance(d, dict):
                continue
            d_url = str(d.get('url') or '').strip()
            if d_url:
                if d_url in seen_urls:
                    continue
                seen_urls.add(d_url)
            deduped_docs.append(d)
        update_data['documents'] = deduped_docs

        old_mou_urls = {
            str(d.get('url') or '').strip()
            for d in (current_inquiry.get('documents') or [])
            if isinstance(d, dict) and str(d.get('type') or '').strip().lower() == 'mou' and d.get('url')
        }
        remaining_mous = [
            d for d in deduped_docs
            if str(d.get('type') or '').strip().lower() == 'mou' and str(d.get('url') or '').strip()
        ]
        cur_onboard_mou = str((current_inquiry.get('onboarding_data') or {}).get('mou_url') or '').strip()
        if cur_onboard_mou and cur_onboard_mou in old_mou_urls and not any(
            str(d.get('url') or '').strip() == cur_onboard_mou for d in remaining_mous
        ) and 'onboarding_data' not in update_data:
            eff_ob = dict(current_inquiry.get('onboarding_data') or {})
            eff_ob['mou_url'] = str(remaining_mous[-1].get('url') or '').strip() if remaining_mous else ''
            update_data['onboarding_data'] = eff_ob

    # Auto-mark MOU Signing step complete whenever an MOU URL/document is uploaded
    merged_for_mou = {**current_inquiry, **update_data}
    mou_url_found = _extract_mou_url(merged_for_mou)
    if mou_url_found:
        eff_onboard_data = dict(merged_for_mou.get("onboarding_data") or {})
        if not (eff_onboard_data.get("mou_url") or "").strip():
            eff_onboard_data["mou_url"] = mou_url_found
            update_data["onboarding_data"] = eff_onboard_data
        wf_candidate = update_data.get("onboarding_workflow") or current_inquiry.get("onboarding_workflow")
        if isinstance(wf_candidate, dict) and wf_candidate.get("steps"):
            updated_wf, mou_changed = _apply_mou_completion(
                wf_candidate,
                mou_url_found,
                user.get("name", user.get("email", "Admin")),
                update_data["updated_at"],
            )
            if mou_changed:
                update_data["onboarding_workflow"] = updated_wf
                all_done = all(s.get("completed", False) for s in updated_wf.get("steps", {}).values())
                eff_status = update_data.get("status") or current_inquiry.get("status")
                if all_done and eff_status in ["converted", "renewed"]:
                    update_data["status"] = "active"

    await db.school_inquiries.update_one({"id": inquiry_id}, {"$set": update_data})
    
    # Auto-sync GP Share and School Share expenses whenever onboarding_data changes
    onboarding_data = update_data.get('onboarding_data', {})
    if not onboarding_data:
        # Also check if share fields are passed directly at top level (legacy support)
        share_keys = ['gp_share_amount', 'school_share_amount', 'gp_share_type', 'school_share_type']
        if any(k in update_data for k in share_keys):
            onboarding_data = {**current_inquiry.get('onboarding_data', {}), **{k: update_data[k] for k in share_keys if k in update_data}}
    if onboarding_data:
        school_name = current_inquiry.get('school_name', '')
        
        # Check for GP Share expense - create or update (any existing expense for this school/category)
        gp_share_amount = onboarding_data.get('gp_share_amount', 0)
        if gp_share_amount and float(gp_share_amount) > 0:
            existing_gp = await db.school_expenses.find_one({
                "school_id": inquiry_id,
                "category": "gp_share"
            })
            if not existing_gp:
                gp_expense = {
                    "id": str(uuid.uuid4()),
                    "school_id": inquiry_id,
                    "school_name": school_name,
                    "category": "gp_share",
                    "category_name": "GP Share",
                    "amount": float(gp_share_amount),
                    "description": f"Growth Partner share ({onboarding_data.get('gp_share_type', 'amount')} - {onboarding_data.get('gp_share_calc', 'lumpsum')})",
                    "expense_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                    "payment_status": "pending",
                    "gp_share_type": onboarding_data.get("gp_share_type"),
                    "gp_share_calc": onboarding_data.get("gp_share_calc"),
                    "gp_share_value": onboarding_data.get("gp_share_value"),
                    "created_by": user.get("id"),
                    "created_by_name": user.get("name", user.get("email", "Admin")),
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "auto_created": True,
                    "source": "edit"
                }
                await db.school_expenses.insert_one(gp_expense)
            else:
                # Update existing GP share expense amount
                await db.school_expenses.update_one(
                    {"id": existing_gp["id"]},
                    {"$set": {
                        "amount": float(gp_share_amount),
                        "description": f"Growth Partner share ({onboarding_data.get('gp_share_type', 'amount')} - {onboarding_data.get('gp_share_calc', 'lumpsum')})",
                        "gp_share_type": onboarding_data.get("gp_share_type"),
                        "gp_share_calc": onboarding_data.get("gp_share_calc"),
                        "gp_share_value": onboarding_data.get("gp_share_value"),
                        "updated_at": datetime.now(timezone.utc).isoformat()
                    }}
                )
        
        # Check for School Share expense - create or update (any existing expense for this school/category)
        school_share_amount = onboarding_data.get('school_share_amount', 0)
        if school_share_amount and float(school_share_amount) > 0:
            existing_school_share = await db.school_expenses.find_one({
                "school_id": inquiry_id,
                "category": "school_share"
            })
            if not existing_school_share:
                school_share_expense = {
                    "id": str(uuid.uuid4()),
                    "school_id": inquiry_id,
                    "school_name": school_name,
                    "category": "school_share",
                    "category_name": "School Share",
                    "amount": float(school_share_amount),
                    "description": f"School revenue share ({onboarding_data.get('school_share_type', 'amount')} - {onboarding_data.get('school_share_calc', 'lumpsum')})",
                    "expense_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                    "payment_status": "pending",
                    "school_share_type": onboarding_data.get("school_share_type"),
                    "school_share_calc": onboarding_data.get("school_share_calc"),
                    "school_share_value": onboarding_data.get("school_share_value"),
                    "created_by": user.get("id"),
                    "created_by_name": user.get("name", user.get("email", "Admin")),
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "auto_created": True,
                    "source": "edit"
                }
                await db.school_expenses.insert_one(school_share_expense)
            else:
                # Update existing school share expense amount
                await db.school_expenses.update_one(
                    {"id": existing_school_share["id"]},
                    {"$set": {
                        "amount": float(school_share_amount),
                        "description": f"School revenue share ({onboarding_data.get('school_share_type', 'amount')} - {onboarding_data.get('school_share_calc', 'lumpsum')})",
                        "school_share_type": onboarding_data.get("school_share_type"),
                        "school_share_calc": onboarding_data.get("school_share_calc"),
                        "school_share_value": onboarding_data.get("school_share_value"),
                        "updated_at": datetime.now(timezone.utc).isoformat()
                    }}
                )
    
    inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if inquiry and any(k in update_data for k in ("status", "phone", "school_name")):
        target_stage = stage_group_key(inquiry.get("status"))
        if target_stage != "archived":
            same_school = await _find_same_school_matches(inquiry)
            if same_school:
                consolidated = await _auto_consolidate_same_stage_in_db([inquiry, *same_school], user)
                if consolidated:
                    survivor_id = consolidated[0].get("id") or inquiry_id
                    inquiry = await db.school_inquiries.find_one({"id": survivor_id}, {"_id": 0}) or consolidated[0]
                    clear_payment_cache(f"school_payment_{survivor_id}")
    if inquiry:
        await _sync_school_to_telecalling(inquiry, update_data, user)
    if inquiry and isinstance(inquiry.get('created_at'), str):
        inquiry['created_at'] = datetime.fromisoformat(inquiry['created_at'])
    if inquiry and isinstance(inquiry.get('updated_at'), str):
        inquiry['updated_at'] = datetime.fromisoformat(inquiry['updated_at'])
    
    # Clear school payment cache for this school
    clear_payment_cache(f"school_payment_{inquiry_id}")
    
    return inquiry


class AddSchoolOfferingPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    selected_offerings: List[str] = []
    support_needed: List[str] = []
    programs_interested: List[str] = []
    mode: str = "same_stage"  # 'same_stage' | 'new_lead'
    notes: str = ""
    quoted_price: Optional[Union[str, int, float]] = None


class MergeSchoolInquiryPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    source_id: str


class UpdateOfferingRequestPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    status: Optional[str] = None
    notes: Optional[str] = None
    quoted_price: Optional[Union[str, int, float]] = None
    acknowledge_all_new: bool = False


@router.post("/schools/inquiry/{inquiry_id}/add-offering")
async def add_school_offering_endpoint(
    inquiry_id: str,
    payload: AddSchoolOfferingPayload,
    user: dict = Depends(get_current_user),
):
    """
    Directly add newly selected offering(s) onto an existing school inquiry
    without creating duplicate cards (regardless of which stage the school is on).
    """
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    existing = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="School inquiry not found")
    if not await can_access_school(user, existing):
        raise HTTPException(status_code=403, detail="Access denied.")

    sel = merge_unique_strings(payload.selected_offerings)
    sup = merge_unique_strings(payload.support_needed)
    prog = merge_unique_strings(payload.programs_interested)
    if not (sel or sup or prog):
        raise HTTPException(status_code=400, detail="Please select at least one offering.")

    now_iso = datetime.now(timezone.utc).isoformat()
    actor_name = user.get("name") or user.get("email") or "Admin"

    set_fields, activity_entries = merge_offerings_into_doc(
        existing,
        {
            "selected_offerings": sel,
            "support_needed": sup,
            "programs_interested": prog,
            "source": "crm_add_offering",
            "notes": payload.notes or "",
            "quoted_price": payload.quoted_price,
        },
        now_iso,
        actor_name=actor_name,
    )
    update_ops = {"$set": set_fields}
    if activity_entries:
        update_ops["$push"] = {"activity_log": {"$each": activity_entries}}
    await db.school_inquiries.update_one({"id": inquiry_id}, update_ops)
    updated = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if updated:
        await _sync_school_to_telecalling(updated, set_fields, user)
    clear_payment_cache(f"school_payment_{inquiry_id}")
    return {"success": True, "mode": "same_stage", "inquiry": updated}


@router.patch("/schools/inquiry/{inquiry_id}/offering-requests/{req_id}")
async def update_offering_request_endpoint(
    inquiry_id: str,
    req_id: str,
    payload: UpdateOfferingRequestPayload,
    user: dict = Depends(get_current_user),
):
    """Update status/notes/price of a specific offering request on a school card."""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    existing = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="School inquiry not found")
    if not await can_access_school(user, existing):
        raise HTTPException(status_code=403, detail="Access denied.")

    now_iso = datetime.now(timezone.utc).isoformat()
    reqs = [dict(r) for r in (existing.get("offering_requests") or []) if isinstance(r, dict)]
    matched = False
    for r in reqs:
        if payload.acknowledge_all_new and r.get("status") == "new_request":
            r["status"] = existing.get("status") or "reviewed"
            matched = True
        elif r.get("id") == req_id:
            if payload.status is not None:
                r["status"] = str(payload.status).strip() or r.get("status") or "new_request"
            if payload.notes is not None:
                r["notes"] = str(payload.notes).strip()
            if payload.quoted_price is not None:
                r["quoted_price"] = payload.quoted_price
            r["updated_at"] = now_iso
            matched = True

    if not matched and not payload.acknowledge_all_new:
        raise HTTPException(status_code=404, detail="Offering request entry not found")

    has_new = any(r.get("status") == "new_request" for r in reqs)
    await db.school_inquiries.update_one(
        {"id": inquiry_id},
        {"$set": {"offering_requests": reqs, "has_new_offering": has_new, "updated_at": now_iso}},
    )
    updated = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    return {"success": True, "inquiry": updated}


@router.delete("/schools/inquiry/{inquiry_id}/offering-requests/{req_id}")
async def delete_offering_request_endpoint(
    inquiry_id: str,
    req_id: str,
    user: dict = Depends(get_current_user),
):
    """Delete an offering request batch and prune offerings no longer referenced."""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    existing = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="School inquiry not found")
    if not await can_access_school(user, existing):
        raise HTTPException(status_code=403, detail="Access denied.")

    now_iso = datetime.now(timezone.utc).isoformat()
    reqs = [dict(r) for r in (existing.get("offering_requests") or []) if isinstance(r, dict)]
    remaining = [r for r in reqs if r.get("id") != req_id]
    if len(remaining) == len(reqs):
        raise HTTPException(status_code=404, detail="Offering request entry not found")

    rebuilt_sel = merge_unique_strings(*(r.get("offerings") or [] for r in remaining))
    rebuilt_sup = merge_unique_strings(*(r.get("support_needed") or [] for r in remaining))
    rebuilt_prog = merge_unique_strings(*(r.get("programs_interested") or [] for r in remaining))
    has_new = any(r.get("status") == "new_request" for r in remaining)

    await db.school_inquiries.update_one(
        {"id": inquiry_id},
        {"$set": {
            "offering_requests": remaining,
            "selected_offerings": rebuilt_sel,
            "support_needed": rebuilt_sup,
            "programs_interested": rebuilt_prog,
            "has_new_offering": has_new,
            "updated_at": now_iso,
        }},
    )
    updated = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if updated:
        await _sync_school_to_telecalling(updated, None, user)
    return {"success": True, "inquiry": updated}


@router.post("/schools/inquiry/{target_id}/merge")
async def merge_school_inquiry_endpoint(
    target_id: str,
    payload: MergeSchoolInquiryPayload,
    user: dict = Depends(get_current_user),
):
    """Merge a duplicate inquiry (`source_id`) into `target_id`, combining offerings & history."""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    source_id = (payload.source_id or "").strip()
    if not source_id or source_id == target_id:
        raise HTTPException(status_code=400, detail="Valid different source_id is required.")

    target = await db.school_inquiries.find_one({"id": target_id}, {"_id": 0})
    source = await db.school_inquiries.find_one({"id": source_id}, {"_id": 0})
    if not target or not source:
        raise HTTPException(status_code=404, detail="Target or source inquiry not found.")
    if not (await can_access_school(user, target) and await can_access_school(user, source)):
        raise HTTPException(status_code=403, detail="Access denied.")

    now_iso = datetime.now(timezone.utc).isoformat()
    actor_name = user.get("name") or user.get("email") or "Admin"
    target_set, act_entries, source_archive = merge_two_school_inquiries(
        target, source, now_iso, actor_name=actor_name
    )

    update_ops = {"$set": target_set}
    if act_entries:
        update_ops["$push"] = {"activity_log": {"$each": act_entries}}
    await db.school_inquiries.update_one({"id": target_id}, update_ops)
    await db.school_inquiries.update_one({"id": source_id}, {"$set": source_archive})
    await db.school_inquiries.update_many(
        {"parent_inquiry_id": source_id},
        {"$set": {"parent_inquiry_id": target_id}},
    )

    updated = await db.school_inquiries.find_one({"id": target_id}, {"_id": 0})
    if updated:
        await _sync_school_to_telecalling(updated, target_set, user)
    clear_payment_cache(f"school_payment_{target_id}")
    return {"success": True, "inquiry": updated, "archived_source_id": source_id}

@router.get("/schools/relationship-managers")
async def get_relationship_managers_endpoint(user: dict = Depends(get_current_user)):
    """Get all users with Relationship Manager role"""
    managers = await get_relationship_managers()
    return managers

@router.post("/schools/{school_id}/assign-rm")
async def assign_relationship_manager(
    school_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Assign a relationship manager to a converted school"""
    school_doc = await _get_authorized_school_for_action(school_id, user)
    rm_id = data.get('rm_id')
    rm_name = data.get('rm_name', '')
    
    if not rm_id:
        raise HTTPException(status_code=400, detail="Relationship manager ID required")
    if not is_school_admin_or_manager(user) and not await can_manage_user(user, rm_id):
        raise HTTPException(status_code=403, detail="Access denied.")
    
    now_iso = datetime.now(timezone.utc).isoformat()
    set_fields = {
        "relationship_manager_id": rm_id,
        "relationship_manager_name": rm_name,
        "updated_at": now_iso,
    }

    if school_doc and isinstance(school_doc.get("onboarding_workflow"), dict):
        wf = _merge_missing_onboarding_steps(school_doc["onboarding_workflow"], {
            **school_doc,
            "relationship_manager_id": rm_id,
            "relationship_manager_name": rm_name,
        })
        steps = wf.get("steps") or {}
        if "rm_allocation" in steps:
            step = dict(steps["rm_allocation"])
            step_data = dict(step.get("data") or {})
            step_data["rm_id"] = rm_id
            step_data["rm_name"] = rm_name
            step_data["allocation_date"] = now_iso[:10]
            step["data"] = step_data
            step["completed"] = True
            step["completed_date"] = now_iso
            steps["rm_allocation"] = step
            wf["steps"] = steps
            timeline = list(wf.get("timeline") or [])
            timeline.append({
                "action": f"RM Allocation - Assigned {rm_name or rm_id}",
                "date": now_iso,
                "by": user.get("name", user.get("email", "Admin")),
                "step": "rm_allocation",
            })
            wf["timeline"] = timeline
            current_step = None
            for sk in steps.keys():
                if not steps.get(sk, {}).get("completed", False):
                    current_step = sk
                    break
            wf["current_step"] = current_step
            if current_step is None and not wf.get("completed_at"):
                wf["completed_at"] = now_iso
            if current_step is None and school_doc.get("status") in ("converted", "renewed"):
                set_fields["status"] = "active"
            set_fields["onboarding_workflow"] = wf

    await db.school_inquiries.update_one({"id": school_id}, {"$set": set_fields})

    return {"message": "Relationship manager assigned successfully"}

@router.get("/schools/{school_id}/history")
async def get_school_history(school_id: str, user: dict = Depends(get_current_user)):
    """Get complete history of a school including status changes, meetings, notes, tickets, onboarding"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    history = []
    
    # Created event
    if school.get('created_at'):
        history.append({
            "type": "created",
            "date": school.get('created_at'),
            "description": f"School inquiry created from {school.get('source', 'website')}",
            "details": {"source": school.get('source')}
        })
    
    # Status history from activity log if exists
    activity_log = school.get('activity_log', [])
    for activity in activity_log:
        history.append({
            "type": "status_change",
            "date": activity.get('timestamp'),
            "description": activity.get('description', f"Status changed to {activity.get('new_status', '')}"),
            "details": activity
        })
    
    # Meeting scheduled
    if school.get('meeting_date'):
        history.append({
            "type": "meeting_scheduled",
            "date": school.get('meeting_date'),
            "description": f"Meeting scheduled for {school.get('meeting_date')} at {school.get('meeting_time', 'TBD')}",
            "details": {
                "meeting_date": school.get('meeting_date'),
                "meeting_time": school.get('meeting_time'),
                "meeting_mode": school.get('meeting_mode'),
                "meeting_link": school.get('meeting_link')
            }
        })
    
    # Followup scheduled
    if school.get('followup_date'):
        history.append({
            "type": "followup",
            "date": school.get('followup_date'),
            "description": f"Followup {school.get('followup_type', '')} scheduled for {school.get('followup_date')}",
            "details": {
                "followup_type": school.get('followup_type'),
                "followup_comment": school.get('followup_comment')
            }
        })
    
    # Conversion/Onboarding
    if school.get('onboarding_data'):
        onb_data = school.get('onboarding_data', {})
        history.append({
            "type": "converted",
            "date": onb_data.get('converted_at', school.get('updated_at')),
            "description": f"School converted - {onb_data.get('total_students', 0)} students, ₹{onb_data.get('total_amount', 0)}",
            "details": onb_data
        })
        
        # Onboarding steps
        steps = onb_data.get('onboarding_steps', {})
        for step_name, step_data in steps.items():
            if step_data.get('completed'):
                history.append({
                    "type": "onboarding_step",
                    "date": step_data.get('completed_at'),
                    "description": f"Onboarding step completed: {step_name.replace('_', ' ').title()}",
                    "details": step_data
                })
    
    # Notes
    if school.get('notes'):
        history.append({
            "type": "note",
            "date": school.get('updated_at'),
            "description": f"Notes: {school.get('notes')[:100]}...",
            "details": {"notes": school.get('notes')}
        })
    
    # Get tickets for this school
    tickets = await db.support_tickets.find({"school_id": school_id}, {"_id": 0}).to_list(50)
    for ticket in tickets:
        history.append({
            "type": "ticket",
            "date": ticket.get('created_at'),
            "description": f"Ticket raised: {ticket.get('subject', 'N/A')} ({ticket.get('status', 'open')})",
            "details": ticket
        })
    
    # Sort by date descending
    def parse_date(item):
        date_val = item.get('date')
        if not date_val:
            return datetime.min.replace(tzinfo=timezone.utc)
        if isinstance(date_val, datetime):
            if date_val.tzinfo is None:
                return date_val.replace(tzinfo=timezone.utc)
            return date_val
        if isinstance(date_val, str):
            try:
                parsed = datetime.fromisoformat(date_val.replace('Z', '+00:00'))
                if parsed.tzinfo is None:
                    return parsed.replace(tzinfo=timezone.utc)
                return parsed
            except Exception:
                return datetime.min.replace(tzinfo=timezone.utc)
        return datetime.min.replace(tzinfo=timezone.utc)
    
    try:
        history.sort(key=parse_date, reverse=True)
    except Exception as e:
        logging.error(f"Error sorting history: {e}")
        # Don't fail if sorting fails, just return unsorted
    
    return {"school_id": school_id, "history": history}

@router.post("/schools/{school_id}/raise-ticket")
async def raise_school_ticket(
    school_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Raise a support ticket on behalf of a school - saves to support_queries for unified Support Center"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    query_id = str(uuid.uuid4())
    user_id = user.get("id", "")
    
    # Build query document matching support_queries schema
    query_doc = {
        "id": query_id,
        "name": data.get('contact_name', school.get('contact_name', school.get('school_name', ''))),
        "phone": data.get('contact_phone', school.get('phone', '')),
        "email": data.get('contact_email', school.get('email', '')),
        "query_type": data.get('query_type', 'general'),
        "related_to": data.get('related_to', ''),  # Sub-category
        "inquiry_type": "school",  # Mark as school query
        "message": data.get('description', ''),
        "query_details": data.get('description', ''),  # Also store as query_details for consistency
        "priority": data.get('priority', 'medium'),
        "status": "open",
        "source": "school_crm",
        "attachments": data.get('attachments', []),  # [{name, url, type, is_voice_note}]
        "created_by": user_id,
        "created_by_name": user.get('name', ''),
        "viewers": [],  # Initialize empty viewers array
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "comments": [],  # Initialize empty comments array for replies
        "assigned_to": school.get('assigned_to'),  # Auto-assign to school's assigned team member
        # Additional school-specific fields
        "school_id": school_id,
        "school_name": school.get('school_name', ''),
        "subject": data.get('subject', ''),
        "user_type": data.get('user_type', 'school'),  # school, teacher, student
    }
    
    # Insert into support_queries collection (used by Support Center UI)
    await db.support_queries.insert_one(query_doc)
    
    # Send WhatsApp + Email notification to assigned team member (if school has assigned_to)
    if school.get('assigned_to'):
        from .notifications import send_support_ticket_notification
        assignee = await db.team_users.find_one({"id": school.get('assigned_to')}, {"_id": 0})
        if not assignee:
            assignee = await db.users.find_one({"id": school.get('assigned_to')}, {"_id": 0})
        if assignee:
            ticket_data = {
                "id": query_id,
                "ticket_number": query_doc.get("ticket_number"),
                "subject": data.get('subject', data.get('query_type', 'Support Query')),
                "query_type": data.get('query_type', 'school_support'),
                "priority": data.get('priority', 'medium'),
                "school_name": school.get('school_name', ''),
                "contact_name": data.get('contact_name', school.get('contact_name', '')),
                "phone": data.get('contact_phone', school.get('phone', '')),
                "email": data.get('contact_email', school.get('email', '')),
                "message": data.get('description', data.get('message', '')),
                "assigned_to_name": assignee.get('name', ''),
            }
            notif_res = await send_support_ticket_notification(
                ticket_data,
                assignee,
                assigned_by=user.get("name") or user.get("email"),
            )
            print(f"Query notifications sent to {assignee.get('name')}: {notif_res}")
        else:
            print(f"Query notification skipped - assignee {school.get('assigned_to')} not found")
    
    return {"message": "Ticket raised successfully", "ticket_id": query_id}

# ========================
# EDUCATOR ENDPOINTS
# ========================

@router.post("/schools/onboard")
async def onboard_school(data: dict, user: dict = Depends(get_current_user)):
    """Onboard a converted school with contract details"""
    school_id = data.get("school_id")
    if not school_id:
        raise HTTPException(status_code=400, detail="school_id is required")
    await _get_authorized_school_for_action(school_id, user)
    
    # Check if this is a draft save
    is_draft = data.get("is_draft", False)
    
    # Create onboarding record
    onboarding_id = str(uuid.uuid4())
    doc = {
        "id": onboarding_id,
        "school_id": school_id,
        "offering": data.get("offering", ""),  # Selected offering ID
        "model": data.get("model", ""),  # From school offerings
        "book_type": data.get("book_type", ""),  # e.g., Level 1, Beginner
        "kit_type": data.get("kit_type", ""),  # lab_setup, individual, no_kit
        "lab_kit_count": data.get("lab_kit_count", ""),
        "kit_ratio": data.get("kit_ratio", ""),
        "course_type": data.get("course_type", ""),
        "training_type": data.get("training_type", ""),  # student_training, teacher_training, both
        "pricing_type": data.get("pricing_type", "per_student"),
        "fixed_price": data.get("fixed_price", ""),
        "grade_pricing": data.get("grade_pricing", []),  # [{grade: "1-5", students: 50, price_per_student: 500}]
        "additional_services": data.get("additional_services", []),
        "total_students": data.get("total_students", 0),
        "total_amount": data.get("total_amount", 0),
        "school_contacts": data.get("school_contacts", []),  # [{name, phone, email, role}]
        "payment_mode": data.get("payment_mode", "from_school"),  # from_school, from_student, online
        "payment_method": data.get("payment_method", ""),  # cheque, neft, online, cash, student
        "payment_tranches": data.get("payment_tranches", []),  # [{percentage, amount, date, notes}]
        "distributor_name": data.get("distributor_name", ""),
        "distributor_address": data.get("distributor_address", ""),
        "distributor_gstin": data.get("distributor_gstin", ""),
        "distributor_contact_email": data.get("distributor_contact_email", ""),
        "distributor_contact_number": data.get("distributor_contact_number", ""),
        "school_share_type": data.get("school_share_type", "none"),
        "school_share_calc": data.get("school_share_calc", "lumpsum"),
        "school_share_value": data.get("school_share_value", ""),
        "school_share_amount": data.get("school_share_amount", 0),
        "gp_share_type": data.get("gp_share_type", "none"),
        "gp_share_calc": data.get("gp_share_calc", "lumpsum"),
        "gp_share_value": data.get("gp_share_value", ""),
        "gp_share_amount": data.get("gp_share_amount", 0),
        "deadline_date": data.get("deadline_date", ""),  # Deadline for online payments
        "contract_start": data.get("contract_start"),
        "contract_end": data.get("contract_end"),
        "mou_url": data.get("mou_url", ""),  # MOU document URL
        "gst_type": data.get("gst_type", ""),  # GST type: exclusive_18, inclusive_18, no_gst
        "school_address": data.get("school_address", ""),  # Full school address for MOU
        "status": "draft" if is_draft else "active",
        "is_draft": is_draft,
        "created_by": user.get("email", "admin"),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.school_onboarding.insert_one(doc)
    
    # Build onboarding_data to store in school_inquiries for easy viewing
    onboarding_data = {
        "offering": data.get("offering", ""),
        "model": data.get("model"),
        "book_type": data.get("book_type"),
        "kit_type": data.get("kit_type"),
        "lab_kit_count": data.get("lab_kit_count", ""),
        "kit_ratio": data.get("kit_ratio", ""),
        "course_type": data.get("course_type", ""),
        "training_type": data.get("training_type"),
        "pricing_type": data.get("pricing_type", "per_student"),
        "fixed_price": data.get("fixed_price", ""),
        "grade_pricing": data.get("grade_pricing", []),
        "additional_services": data.get("additional_services", []),
        "total_students": data.get("total_students", 0),
        "total_amount": data.get("total_amount", 0),
        "school_contacts": data.get("school_contacts", []),
        "payment_mode": data.get("payment_mode"),
        "payment_method": data.get("payment_method"),
        "payment_tranches": data.get("payment_tranches", []),
        "distributor_name": data.get("distributor_name", ""),
        "distributor_address": data.get("distributor_address", ""),
        "distributor_gstin": data.get("distributor_gstin", ""),
        "distributor_contact_email": data.get("distributor_contact_email", ""),
        "distributor_contact_number": data.get("distributor_contact_number", ""),
        "school_share_type": data.get("school_share_type", "none"),
        "school_share_calc": data.get("school_share_calc", "lumpsum"),
        "school_share_value": data.get("school_share_value", ""),
        "school_share_amount": data.get("school_share_amount", 0),
        "gp_share_type": data.get("gp_share_type", "none"),
        "gp_share_calc": data.get("gp_share_calc", "lumpsum"),
        "gp_share_value": data.get("gp_share_value", ""),
        "gp_share_amount": data.get("gp_share_amount", 0),
        "deadline_date": data.get("deadline_date", ""),
        "contract_start": data.get("contract_start"),
        "contract_end": data.get("contract_end"),
        "mou_url": data.get("mou_url", ""),
        "gst_type": data.get("gst_type", ""),  # GST type for payments and invoices
        "school_address": data.get("school_address", ""),  # Full school address for MOU
    }
    
    # Update school inquiry with onboarding data
    update_fields = {
        "onboarding_id": onboarding_id,
        "onboarding_status": "draft" if is_draft else "active",
        "onboarding_data": onboarding_data,  # Store all onboarding details
        "model": data.get("model"),
        "total_students": data.get("total_students"),
    }
    contacts_payload = data.get("school_contacts")
    if isinstance(contacts_payload, list) and contacts_payload:
        update_fields["school_contacts"] = contacts_payload
        primary = next((c for c in contacts_payload if isinstance(c, dict) and c.get("is_primary")), contacts_payload[0])
        if isinstance(primary, dict):
            if primary.get("name"):
                update_fields["contact_name"] = primary.get("name")
            if primary.get("role") is not None:
                update_fields["contact_role"] = primary.get("role") or ""
            if primary.get("phone"):
                update_fields["phone"] = primary.get("phone")
            if primary.get("email") is not None:
                update_fields["email"] = primary.get("email") or ""
    # Also update the address on the school record directly for convenience
    if data.get("school_address"):
        update_fields["address"] = data.get("school_address")
    if not is_draft:
        update_fields["status"] = "active"
    
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": update_fields}
    )
    
    # Auto-create GP Share and School Share expenses if they exist
    if not is_draft:
        school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "school_name": 1})
        school_name = school.get("school_name", "") if school else ""
        
        # Create GP Share expense if configured
        gp_share_amount = data.get("gp_share_amount", 0)
        if gp_share_amount and float(gp_share_amount) > 0:
            gp_expense = {
                "id": str(uuid.uuid4()),
                "school_id": school_id,
                "school_name": school_name,
                "category": "gp_share",
                "category_name": "GP Share",
                "amount": float(gp_share_amount),
                "description": f"Growth Partner share for conversion ({data.get('gp_share_type', 'amount')} - {data.get('gp_share_calc', 'lumpsum')})",
                "expense_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "payment_status": "pending",
                "gp_share_type": data.get("gp_share_type"),
                "gp_share_calc": data.get("gp_share_calc"),
                "gp_share_value": data.get("gp_share_value"),
                "created_by": user.get("id"),
                "created_by_name": user.get("name", user.get("email", "Admin")),
                "created_at": datetime.now(timezone.utc).isoformat(),
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "auto_created": True,
                "source": "conversion"
            }
            await db.school_expenses.insert_one(gp_expense)
        
        # Create School Share expense if configured
        school_share_amount = data.get("school_share_amount", 0)
        if school_share_amount and float(school_share_amount) > 0:
            school_share_expense = {
                "id": str(uuid.uuid4()),
                "school_id": school_id,
                "school_name": school_name,
                "category": "school_share",
                "category_name": "School Share",
                "amount": float(school_share_amount),
                "description": f"School revenue share for conversion ({data.get('school_share_type', 'amount')} - {data.get('school_share_calc', 'lumpsum')})",
                "expense_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "payment_status": "pending",
                "school_share_type": data.get("school_share_type"),
                "school_share_calc": data.get("school_share_calc"),
                "school_share_value": data.get("school_share_value"),
                "created_by": user.get("id"),
                "created_by_name": user.get("name", user.get("email", "Admin")),
                "created_at": datetime.now(timezone.utc).isoformat(),
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "auto_created": True,
                "source": "conversion"
            }
            await db.school_expenses.insert_one(school_share_expense)
    
    return {"message": "School onboarded successfully" if not is_draft else "Draft saved successfully", "id": onboarding_id}

@router.get("/schools/onboarding/{school_id}")
async def get_school_onboarding(school_id: str, user: dict = Depends(get_current_user)):
    """Get school onboarding details"""
    await _get_authorized_school_for_action(school_id, user)
    onboarding = await db.school_onboarding.find_one({"school_id": school_id}, {"_id": 0})
    if not onboarding:
        raise HTTPException(status_code=404, detail="Onboarding not found")
    return onboarding

@router.post("/schools/onboarding")
async def create_school_onboarding(data: dict, user: dict = Depends(get_current_user)):
    """Create school onboarding record"""
    school_id = data.get("school_id")
    if not school_id:
        raise HTTPException(status_code=400, detail="school_id is required")
    await _get_authorized_school_for_action(school_id, user)
    
    # Check if onboarding already exists
    existing = await db.school_onboarding.find_one({"school_id": school_id})
    if existing:
        # Update existing record instead
        update_data = {k: v for k, v in data.items() if v is not None and k != "school_id"}
        update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
        await db.school_onboarding.update_one({"school_id": school_id}, {"$set": update_data})
        return {"message": "Onboarding updated successfully", "id": existing.get("id")}
    
    onboarding_id = str(uuid.uuid4())
    onboarding_doc = {
        "id": onboarding_id,
        "school_id": school_id,
        "offering": data.get("offering", ""),
        "model": data.get("model", ""),
        "book_type": data.get("book_type", ""),
        "kit_type": data.get("kit_type", ""),
        "training_type": data.get("training_type", ""),
        "grade_pricing": data.get("grade_pricing", []),
        "total_students": data.get("total_students", 0),
        "total_amount": data.get("total_amount", 0),
        "school_contacts": data.get("school_contacts", []),
        "payment_mode": data.get("payment_mode", "from_school"),
        "payment_method": data.get("payment_method", ""),
        "payment_tranches": data.get("payment_tranches", []),
        "contract_start": data.get("contract_start", ""),
        "contract_end": data.get("contract_end", ""),
        "mou_url": data.get("mou_url", ""),
        "gst_type": data.get("gst_type", ""),
        "school_address": data.get("school_address", ""),
        "status": "active",
        "is_draft": False,
        "created_by": user.get("email", "admin"),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.school_onboarding.insert_one(onboarding_doc)
    
    # Update school inquiry with onboarding reference
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "onboarding_id": onboarding_id,
            "onboarding_status": "active",
        }}
    )
    
    return {"message": "Onboarding created successfully", "id": onboarding_id}

@router.put("/schools/onboarding/{onboarding_id}")
async def update_school_onboarding(onboarding_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update school onboarding details and sync to school_inquiries.onboarding_data"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    existing_record = await db.school_onboarding.find_one({"id": onboarding_id}, {"_id": 0, "school_id": 1})
    if not existing_record:
        raise HTTPException(status_code=404, detail="Onboarding record not found")
    if existing_record.get("school_id"):
        await _get_authorized_school_for_action(existing_record["school_id"], user)

    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    # Update the school_onboarding collection
    await db.school_onboarding.update_one({"id": onboarding_id}, {"$set": update_data})
    
    # Get the onboarding record to find the school_id
    onboarding_record = existing_record
    if onboarding_record:
        school_id = onboarding_record.get("school_id")
        if school_id:
            # Sync relevant fields to school_inquiries.onboarding_data
            # This ensures the tracking page and other views show updated data
            sync_fields = {
                "onboarding_data.mou_url": data.get("mou_url"),
                "onboarding_data.offering": data.get("offering"),
                "onboarding_data.model": data.get("model"),
                "onboarding_data.book_type": data.get("book_type"),
                "onboarding_data.kit_type": data.get("kit_type"),
                "onboarding_data.lab_kit_count": data.get("lab_kit_count"),
                "onboarding_data.kit_ratio": data.get("kit_ratio"),
                "onboarding_data.course_type": data.get("course_type"),
                "onboarding_data.training_type": data.get("training_type"),
                "onboarding_data.additional_services": data.get("additional_services"),
                "onboarding_data.total_students": data.get("total_students"),
                "onboarding_data.total_amount": data.get("total_amount"),
                "onboarding_data.school_contacts": data.get("school_contacts"),
                "onboarding_data.payment_mode": data.get("payment_mode"),
                "onboarding_data.payment_method": data.get("payment_method"),
                "onboarding_data.payment_tranches": data.get("payment_tranches"),
                "onboarding_data.contract_start": data.get("contract_start"),
                "onboarding_data.contract_end": data.get("contract_end"),
                "onboarding_data.pricing_type": data.get("pricing_type"),
                "onboarding_data.fixed_price": data.get("fixed_price"),
                "onboarding_data.grade_pricing": data.get("grade_pricing"),
                "onboarding_data.deadline_date": data.get("deadline_date"),
                "onboarding_data.school_share_type": data.get("school_share_type"),
                "onboarding_data.school_share_calc": data.get("school_share_calc"),
                "onboarding_data.school_share_value": data.get("school_share_value"),
                "onboarding_data.school_share_amount": data.get("school_share_amount"),
                "onboarding_data.gp_share_type": data.get("gp_share_type"),
                "onboarding_data.gp_share_calc": data.get("gp_share_calc"),
                "onboarding_data.gp_share_value": data.get("gp_share_value"),
                "onboarding_data.gp_share_amount": data.get("gp_share_amount"),
                "onboarding_data.gst_type": data.get("gst_type"),
                "onboarding_data.school_address": data.get("school_address"),
                "onboarding_data.distributor_name": data.get("distributor_name"),
                "onboarding_data.distributor_address": data.get("distributor_address"),
                "onboarding_data.distributor_gstin": data.get("distributor_gstin"),
                "onboarding_data.distributor_contact_email": data.get("distributor_contact_email"),
                "onboarding_data.distributor_contact_number": data.get("distributor_contact_number"),
            }
            # Only update fields that are provided (not None)
            sync_update = {k: v for k, v in sync_fields.items() if v is not None}
            contacts_payload = data.get("school_contacts")
            if isinstance(contacts_payload, list) and contacts_payload:
                sync_update["school_contacts"] = contacts_payload
                primary = next((c for c in contacts_payload if isinstance(c, dict) and c.get("is_primary")), contacts_payload[0])
                if isinstance(primary, dict):
                    if primary.get("name"):
                        sync_update["contact_name"] = primary.get("name")
                    if primary.get("role") is not None:
                        sync_update["contact_role"] = primary.get("role") or ""
                    if primary.get("phone"):
                        sync_update["phone"] = primary.get("phone")
                    if primary.get("email") is not None:
                        sync_update["email"] = primary.get("email") or ""
            if sync_update:
                await db.school_inquiries.update_one(
                    {"id": school_id},
                    {"$set": sync_update}
                )
            mou_url_in_body = (data.get("mou_url") or "").strip()
            if mou_url_in_body:
                inq_doc = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "onboarding_workflow": 1, "status": 1})
                if inq_doc and isinstance(inq_doc.get("onboarding_workflow"), dict):
                    now_iso = datetime.now(timezone.utc).isoformat()
                    updated_wf, mou_changed = _apply_mou_completion(
                        inq_doc["onboarding_workflow"],
                        mou_url_in_body,
                        user.get("name", user.get("email", "Admin")),
                        now_iso,
                    )
                    if mou_changed:
                        wf_patch = {"onboarding_workflow": updated_wf, "updated_at": now_iso}
                        if all(s.get("completed", False) for s in updated_wf.get("steps", {}).values()) and inq_doc.get("status") in ["converted", "renewed"]:
                            wf_patch["status"] = "active"
                        await db.school_inquiries.update_one({"id": school_id}, {"$set": wf_patch})
    
    return {"message": "Onboarding updated successfully"}

@router.get("/schools/bulk-import/template")
async def get_bulk_import_template():
    """Return CSV template for bulk school import"""
    template_columns = [
        "school_name", "contact_name", "phone", "email", "location", "board",
        "school_size", "fee_range", "student_count", "offering", "model", "book_type", "kit_type", "training_type",
        "total_students", "total_amount", "payment_mode", "payment_method",
        "contract_start", "contract_end", "notes"
    ]
    
    # Sample row for guidance
    sample_row = {
        "school_name": "Example School",
        "contact_name": "John Doe",
        "phone": "9876543210",
        "email": "school@example.com",
        "location": "Mumbai",
        "board": "CBSE",
        "school_size": "500-1000",
        "fee_range": "50000-100000",
        "student_count": "500",
        "offering": "Robotics Lab Setup",
        "model": "Lab Model",
        "book_type": "individual_books",
        "kit_type": "lab_setup",
        "training_type": "both",
        "total_students": "100",
        "total_amount": "50000",
        "payment_mode": "from_school",
        "payment_method": "neft",
        "contract_start": "2025-01-01",
        "contract_end": "2025-12-31",
        "notes": "Optional notes"
    }
    
    return {
        "columns": template_columns,
        "sample": sample_row,
        "instructions": {
            "board": "Options: CBSE, ICSE, IGCSE, State Board, IB",
            "school_size": "Examples: 0-500, 500-1000, 1000-2000, 2000+",
            "fee_range": "Examples: 0-50000, 50000-100000, 100000+",
            "book_type": "Options: individual_books, no_books",
            "kit_type": "Options: lab_setup, individual, no_kit",
            "training_type": "Options: student_training (OLL Teacher Training), oll_teacher_training, teacher_training, both",
            "payment_mode": "Options: from_school, from_student",
            "payment_method": "Options: cheque, neft, online, cash",
            "date_format": "Use YYYY-MM-DD format for dates"
        }
    }

def _clean_cell(val) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    return "" if s.lower() in ("nan", "none", "null", "n/a") else s

def _parse_number(val, default: float = 0.0) -> float:
    s = _clean_cell(val)
    if not s:
        return default
    m = re.search(r"-?\d[\d,]*(?:\.\d+)?", s)
    if not m:
        return default
    try:
        return float(m.group(0).replace(",", ""))
    except Exception:
        return default

def _parse_int(val, default: int = 0) -> int:
    num = _parse_number(val, float(default))
    return int(num) if num is not None else default

def _parse_float(val, default: float = 0.0) -> float:
    return _parse_number(val, default)

def _normalize_training_type(val: str) -> str:
    s = _clean_cell(val).lower().replace("-", "_").replace(" ", "_")
    if s in ("oll_teacher_training", "oll_teacher", "student_training", "student"):
        return "student_training"
    if s in ("teacher_training", "teacher", "school_teacher_training"):
        return "teacher_training"
    if s in ("both", "student_and_teacher", "oll_teacher_and_teacher"):
        return "both"
    return s

@router.post("/schools/bulk-import")
async def bulk_import_schools(data: dict, user: dict = Depends(get_current_user)):
    """Bulk import schools from CSV/Excel data - creates new or updates existing"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    schools = data.get("schools", [])
    update_existing = data.get("update_existing", True)  # Default to updating existing
    
    if not schools:
        raise HTTPException(status_code=400, detail="No schools data provided")
    
    imported = 0
    updated = 0
    skipped = 0
    errors = []
    now_iso = datetime.now(timezone.utc).isoformat()
    
    for idx, raw_row in enumerate(schools):
        try:
            if not isinstance(raw_row, dict):
                errors.append({"row": idx + 1, "error": "Invalid row format"})
                skipped += 1
                continue

            # Normalize keys & accept flexible column aliases from CSV/Excel files
            school_data = {
                str(k).strip().lower().replace(" ", "_"): v
                for k, v in raw_row.items() if k is not None
            }
            school_name = (
                _clean_cell(school_data.get("school_name"))
                or _clean_cell(school_data.get("school"))
                or _clean_cell(school_data.get("name"))
                or _clean_cell(school_data.get("institution_name"))
            )
            contact_name = (
                _clean_cell(school_data.get("contact_name"))
                or _clean_cell(school_data.get("contact"))
                or _clean_cell(school_data.get("contact_person"))
                or _clean_cell(school_data.get("principal_name"))
            )
            phone = (
                _clean_cell(school_data.get("phone"))
                or _clean_cell(school_data.get("phone_number"))
                or _clean_cell(school_data.get("mobile"))
                or _clean_cell(school_data.get("contact_number"))
            )
            email = _clean_cell(school_data.get("email") or school_data.get("email_id")).lower()
            location = (
                _clean_cell(school_data.get("location"))
                or _clean_cell(school_data.get("city"))
                or _clean_cell(school_data.get("address"))
            )
            board = _clean_cell(school_data.get("board"))
            student_count = _clean_cell(school_data.get("student_count") or school_data.get("students"))
            school_size = _clean_cell(school_data.get("school_size"))
            fee_range = _clean_cell(school_data.get("fee_range"))
            offering = _clean_cell(school_data.get("offering"))
            model = _clean_cell(school_data.get("model"))
            book_type = _clean_cell(school_data.get("book_type"))
            kit_type = _clean_cell(school_data.get("kit_type"))
            training_type = _normalize_training_type(school_data.get("training_type", ""))
            total_students = _parse_int(school_data.get("total_students") or student_count, 0)
            total_amount = _parse_float(school_data.get("total_amount"), 0.0)
            payment_mode = _clean_cell(school_data.get("payment_mode")) or "from_school"
            payment_method = _clean_cell(school_data.get("payment_method"))
            contract_start = _clean_cell(school_data.get("contract_start"))
            contract_end = _clean_cell(school_data.get("contract_end"))
            notes_val = _clean_cell(school_data.get("notes") or school_data.get("comments") or school_data.get("comment"))
            
            if not school_name or school_name.startswith("#"):
                if not school_name:
                    errors.append({"row": idx + 1, "error": "School name is required"})
                    skipped += 1
                continue
            
            # Check for existing school by name first (escaped exact case-insensitive), then by email/phone
            or_clauses = [{"school_name": {"$regex": f"^{re.escape(school_name)}$", "$options": "i"}}]
            if email:
                or_clauses.append({"email": email})
            if phone:
                or_clauses.append({"phone": phone})

            existing = await db.school_inquiries.find_one({
                "$and": [
                    {"status": {"$ne": "archived"}},
                    {"$or": or_clauses}
                ]
            })

            onboarding_data = {
                "offering": offering,
                "model": model,
                "book_type": book_type,
                "kit_type": kit_type,
                "training_type": training_type,
                "total_students": total_students,
                "total_amount": total_amount,
                "payment_mode": payment_mode,
                "payment_method": payment_method,
                "contract_start": contract_start,
                "contract_end": contract_end,
                "updated_at": now_iso,
            }
            
            if existing:
                if update_existing:
                    if not await can_access_school(user, existing):
                        errors.append({"row": idx + 1, "error": f"Access denied: '{school_name}' is assigned to another team member"})
                        skipped += 1
                        continue
                    # Update existing school
                    school_id = existing.get("id")
                    merged_onboarding = dict(existing.get("onboarding_data") or {})
                    for ok, ov in onboarding_data.items():
                        if ov not in ("", None, 0, 0.0):
                            merged_onboarding[ok] = ov

                    update_fields = {
                        "contact_name": contact_name or existing.get("contact_name", ""),
                        "phone": phone or existing.get("phone", ""),
                        "email": email or existing.get("email", ""),
                        "location": location or existing.get("location", ""),
                        "board": board or existing.get("board", ""),
                        "student_count": student_count or existing.get("student_count", ""),
                        "school_size": school_size or existing.get("school_size", ""),
                        "fee_range": fee_range or existing.get("fee_range", ""),
                        "model": model or existing.get("model", ""),
                        "total_students": total_students or existing.get("total_students", 0) or 0,
                        "onboarding_data": merged_onboarding,
                        "updated_at": now_iso,
                    }
                    
                    # If notes provided, append to existing & keep comments synced
                    if notes_val:
                        existing_notes = existing.get("notes", "")
                        update_fields["notes"] = f"{existing_notes}\n[Bulk Update] {notes_val}" if existing_notes else notes_val
                        existing_comments = list(existing.get("comments") or [])
                        existing_comments.append({
                            "id": str(uuid.uuid4()),
                            "text": notes_val,
                            "author": user.get("name", user.get("email", "Admin")),
                            "created_at": now_iso,
                        })
                        update_fields["comments"] = existing_comments
                    
                    await db.school_inquiries.update_one({"id": school_id}, {"$set": update_fields})
                    
                    existing_onboarding = await db.school_onboarding.find_one({"school_id": school_id})
                    if existing_onboarding:
                        onboarding_update = {k: v for k, v in onboarding_data.items() if v}
                        if onboarding_update:
                            await db.school_onboarding.update_one({"school_id": school_id}, {"$set": onboarding_update})
                    else:
                        onboarding_id = str(uuid.uuid4())
                        onboarding_doc = {
                            "id": onboarding_id,
                            "school_id": school_id,
                            **onboarding_data,
                            "grade_pricing": [],
                            "school_contacts": [{
                                "name": contact_name,
                                "phone": phone,
                                "email": email,
                                "role": "Primary Contact"
                            }] if contact_name else [],
                            "payment_tranches": [],
                            "status": "active",
                            "is_draft": False,
                            "created_by": user.get("email", "admin"),
                            "created_at": now_iso,
                        }
                        await db.school_onboarding.insert_one(onboarding_doc)
                        await db.school_inquiries.update_one(
                            {"id": school_id},
                            {"$set": {"onboarding_id": onboarding_id, "onboarding_status": "active"}}
                        )
                    
                    updated += 1
                else:
                    errors.append({"row": idx + 1, "error": f"Duplicate: School '{school_name}' already exists"})
                    skipped += 1
                continue
            
            # Create new school inquiry record
            school_id = str(uuid.uuid4())
            initial_comments = []
            if notes_val:
                initial_comments.append({
                    "id": str(uuid.uuid4()),
                    "text": notes_val,
                    "author": user.get("name", user.get("email", "Admin")),
                    "created_at": now_iso,
                })
            programs_raw = _clean_cell(school_data.get("programs_interested"))
            support_raw = _clean_cell(school_data.get("support_needed"))
            onboarding_id = str(uuid.uuid4())
            school_doc = {
                "id": school_id,
                "school_name": school_name,
                "contact_name": contact_name,
                "phone": phone,
                "email": email or f"school_{school_id[:8]}@placeholder.com",
                "location": location,
                "board": board,
                "student_count": student_count,
                "school_size": school_size,
                "fee_range": fee_range,
                "programs_interested": [p.strip() for p in programs_raw.split(",") if p.strip()] if programs_raw else [],
                "support_needed": [s.strip() for s in support_raw.split(",") if s.strip()] if support_raw else [],
                "source": "bulk_import",
                "status": "active",
                "notes": notes_val,
                "comments": initial_comments,
                "meeting_type": "offline",
                "onboarding_id": onboarding_id,
                "onboarding_status": "active",
                "model": model,
                "total_students": total_students,
                "onboarding_data": onboarding_data,
                "created_at": now_iso,
                "updated_at": now_iso,
                "created_by": user.get("email", "admin"),
                "added_by": user.get("id") or user.get("user_id") or user.get("email", ""),
                "assigned_to": user.get("id") or user.get("user_id") or user.get("email", ""),
                "assigned_to_name": user.get("name", user.get("email", "")),
            }
            await db.school_inquiries.insert_one(school_doc)
            
            # Create onboarding record
            onboarding_doc = {
                "id": onboarding_id,
                "school_id": school_id,
                "offering": offering,
                "model": model,
                "book_type": book_type,
                "kit_type": kit_type,
                "training_type": training_type,
                "grade_pricing": [],
                "total_students": total_students,
                "total_amount": total_amount,
                "school_contacts": [{
                    "name": contact_name,
                    "phone": phone,
                    "email": email,
                    "role": "Primary Contact"
                }] if contact_name else [],
                "payment_mode": payment_mode,
                "payment_method": payment_method,
                "payment_tranches": [],
                "contract_start": contract_start,
                "contract_end": contract_end,
                "status": "active",
                "is_draft": False,
                "created_by": user.get("email", "admin"),
                "created_at": now_iso,
            }
            await db.school_onboarding.insert_one(onboarding_doc)
            
            imported += 1
            
        except Exception as e:
            errors.append({"row": idx + 1, "error": str(e)})
            skipped += 1
    
    return {
        "message": f"Import completed. {imported} new schools, {updated} updated, {skipped} skipped.",
        "imported": imported,
        "updated": updated,
        "skipped": skipped,
        "errors": errors[:20]
    }

async def _dispatch_personalized_school_email(data: dict) -> dict:
    """Internal helper to render and send a personalized school outreach email."""
    school_name = data.get("school_name", "")
    contact_name = data.get("contact_name", "")
    email = data.get("email", "")
    programs = data.get("programs_interested", [])
    offerings_ids = data.get("selected_offerings", [])
    meeting_date = data.get("meeting_date")
    meeting_time = data.get("meeting_time")

    if not email:
        raise HTTPException(status_code=400, detail="Email address is required")

    if not resend.api_key:
        raise HTTPException(status_code=500, detail="Email service not configured")

    # Fetch offerings details
    offerings_details = []
    if offerings_ids:
        offerings = await db.offerings.find({"id": {"$in": offerings_ids}}, {"_id": 0}).to_list(50)
        offerings_details = offerings

    # Build email content
    programs_str = ", ".join(programs) if programs else "Various Programs"

    offerings_html = ""
    if offerings_details:
        offerings_html = "<h3 style='color: #1E3A5F; margin-top: 24px;'>Recommended Offerings for Your School</h3><ul style='margin: 12px 0;'>"
        for o in offerings_details:
            price_str = f"₹{o.get('price', 0):,.0f}" if o.get('price') else "Contact for pricing"
            offerings_html += f"<li style='margin: 8px 0;'><strong>{o.get('name', '')}</strong> - {price_str}"
            if o.get('description'):
                offerings_html += f"<br><span style='color: #666; font-size: 14px;'>{o.get('description', '')[:200]}</span>"
            offerings_html += "</li>"
        offerings_html += "</ul>"

    meeting_html = ""
    if meeting_date and meeting_time:
        meeting_html = f"""
        <div style='background: #f0f9ff; padding: 16px; border-radius: 8px; margin-top: 24px;'>
            <h3 style='color: #1E3A5F; margin: 0 0 12px 0;'>Meeting Scheduled</h3>
            <p style='margin: 4px 0;'><strong>Date:</strong> {meeting_date}</p>
            <p style='margin: 4px 0;'><strong>Time:</strong> {meeting_time}</p>
        </div>
        """

    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="font-family: 'Segoe UI', Arial, sans-serif; background-color: #f5f5f5; margin: 0; padding: 20px;">
        <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d4a6f 100%); padding: 32px; text-align: center;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: rgba(255,255,255,0.9); margin: 8px 0 0 0;">Empowering Future Skills</p>
            </div>
            
            <div style="padding: 32px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Dear {contact_name},</h2>
                
                <p style="color: #333; line-height: 1.6;">
                    Thank you for your interest in OLL's skill education programs for <strong>{school_name}</strong>!
                </p>
                
                <p style="color: #333; line-height: 1.6;">
                    We're excited about the opportunity to partner with your institution to bring cutting-edge 
                    <strong>{programs_str}</strong> education to your students.
                </p>
                
                {offerings_html}
                
                <h3 style="color: #1E3A5F; margin-top: 24px;">Why Partner with OLL?</h3>
                <ul style="color: #333; line-height: 1.8;">
                    <li>Industry-aligned curriculum designed by experts</li>
                    <li>Hands-on learning with modern equipment and kits</li>
                    <li>Trained educators and comprehensive teacher support</li>
                    <li>Flexible implementation models (Lab setup, Individual kits, After-school programs)</li>
                    <li>50,000+ students impacted across India</li>
                </ul>
                
                {meeting_html}
                
                <p style="color: #333; line-height: 1.6; margin-top: 24px;">
                    We look forward to discussing how OLL can help transform education at your school.
                </p>
                
                <p style="color: #333; margin-top: 24px;">
                    Warm regards,<br>
                    <strong>OLL Team</strong><br>
                    <span style="color: #666;">www.oll.co</span>
                </p>
            </div>
            
            <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #eee;">
                <p style="color: #666; margin: 0; font-size: 14px;">
                    OLL<br>
                    Transforming Education Through Innovation
                </p>
            </div>
        </div>
    </body>
    </html>
    """

    email_params = {
        "from": SENDER_EMAIL,
        "to": [email],
        "subject": f"Welcome to OLL - {programs_str} Programs for {school_name}",
        "html": html_content
    }

    email_response = await asyncio.to_thread(resend.Emails.send, email_params)

    return {
        "success": True,
        "message": "Personalized email sent successfully",
        "email_id": email_response.get("id") if isinstance(email_response, dict) else str(email_response)
    }


# Send personalized email to school (authenticated team/admin endpoint)
@router.post("/schools/send-personalized-email")
async def send_personalized_school_email(data: dict, user: dict = Depends(get_current_user)):
    """Send personalized email to school with offerings details"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    try:
        return await _dispatch_personalized_school_email(data)
    except HTTPException:
        raise
    except Exception as e:
        print(f"Error sending personalized email: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to send email: {str(e)}")

# ========================
# SCHOOL CRM EMAIL SEND ENDPOINT
# ========================

@router.post("/schools/{school_id}/send-crm-email")
async def send_crm_email_for_school(
    school_id: str,
    data: dict,
    request: Request = None,
    user: dict = Depends(get_current_user)
):
    """
    Send a CRM email to the school contact.
    data fields:
        email_type: introduction | meeting_confirmation | proposal | mou | followup
        to_email: override email (optional, uses school email by default)
        pdf_base64: base64-encoded PDF (optional)
        pdf_filename: filename for attachment (optional)
        custom_message: extra message for followup emails (optional)
        subject / subject_override: custom subject line (optional)
        body / html / body_html / body_override: custom email body (optional)
    """
    try:
        school = await _get_authorized_school_for_action(school_id, user)
        actor = await resolve_requested_actor(
            user,
            request,
            explicit_requested_by=str(data.get("requested_by") or ""),
        )

        email_type = data.get("email_type", "introduction")
        to_email = data.get("to_email") or school.get("email", "")

        if not to_email or "@" not in to_email or to_email.endswith("@school.oll"):
            raise HTTPException(status_code=400, detail="Valid email address required. Please update the school's email first.")

        actor_switched = (
            str(actor.get("id") or "") != str(user.get("id") or "")
            and bool((actor.get("name") or "").strip())
        )
        raw_user_name = (user.get("name") or "").strip()
        raw_user_email = (user.get("email") or "").strip().lower()
        is_bot_account = "aditi" in raw_user_email or "writer" in raw_user_name.lower()

        if data.get("sender_name"):
            sender_name = str(data["sender_name"]).strip()
        elif actor_switched:
            sender_name = str(actor.get("name")).strip()
        elif is_bot_account and (school.get("assigned_to_name") or "").strip():
            sender_name = str(school.get("assigned_to_name")).strip()
        else:
            sender_name = raw_user_name or "OLL Team"

        subject_override = data.get("subject_override") or data.get("subject") or None
        body_override = (
            data.get("body_override")
            or data.get("body_html")
            or data.get("html")
            or data.get("body")
            or data.get("message")
            or None
        )

        # Build extra_data for template
        extra_data = {
            "meeting_date": data.get("meeting_date") or school.get("meeting_date", ""),
            "meeting_time": data.get("meeting_time") or school.get("meeting_time", ""),
            "meeting_mode": data.get("meeting_mode") or school.get("meeting_type", "offline"),
            "meeting_link": data.get("meeting_link") or school.get("meeting_link", ""),
            "custom_message": data.get("custom_message", "")
        }

        # Lazy import: `server.send_school_crm_email` lives in /app/backend/server.py
        # which itself imports this `routes.schools` module — so a top-level
        # `from server import …` would create a circular import. The clean fix
        # is to extract `send_school_crm_email` (and its email-template helpers)
        # into a new `routes/email_helpers.py` so both server.py and schools.py
        # can import from it — TODO tracked in the code-quality backlog.
        # For now, keeping the lazy import is functionally correct and the
        # only place schools.py reaches into server.py.
        from server import send_school_crm_email  # noqa: E402
        result = await send_school_crm_email(
            to_email=to_email,
            email_type=email_type,
            school_name=school.get("school_name", ""),
            contact_name=school.get("contact_name", ""),
            sender_name=sender_name,
            extra_data=extra_data,
            pdf_base64=data.get("pdf_base64"),
            pdf_filename=data.get("pdf_filename"),
            # Preview + editable-field passthroughs (Feb 2026 upgrade).
            preview=bool(data.get("preview")),
            cc=data.get("cc") or [],
            bcc=data.get("bcc") or [],
            reply_to_override=data.get("reply_to") or None,
            additional_to=data.get("additional_to") or [],
            subject_override=subject_override,
            body_override=body_override,
        )

        # In preview mode, short-circuit: skip activity_log write and return
        # the rendered {subject, html, to, cc, reply_to} to the caller so the
        # frontend can populate its edit modal.
        if data.get("preview"):
            return result

        if result.get("success"):
            # Human-friendly email type labels
            email_labels = {
                "introduction":          "Introduction email sent",
                "proposal":              "Proposal email sent",
                "mou":                   "MOU email sent",
                "meeting_confirmation":  "Meeting confirmation email sent",
                "followup":              "Follow-up email sent",
                "followup_1":            "Follow-up 1 email sent",
                "followup_2":            "Follow-up 2 email sent",
                "followup_3":            "Follow-up 3 email sent",
                "followup_4":            "Follow-up 4 email sent",
            }
            label = email_labels.get(email_type, f"{email_type.replace('_', ' ').title()} email sent")
            pdf_note = " (with PDF)" if data.get("pdf_base64") else ""
            await db.school_inquiries.update_one(
                {"id": school_id},
                {"$push": {"activity_log": {
                    "id": str(uuid.uuid4()),
                    "action": f"email_sent_{email_type}",
                    "description": f"{label} to {to_email}{pdf_note}",
                    "performed_by": sender_name,
                    "performed_at": datetime.now(timezone.utc).isoformat()
                }}}
            )
            # Auto-mark followup task as sent if this was a followup email
            if email_type in ("followup_1", "followup_2", "followup_3", "followup_4"):
                task_id_override = data.get("task_id")
                school_doc = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "followup_tasks": 1})
                tasks = school_doc.get("followup_tasks", []) if school_doc else []
                for task in tasks:
                    if (task_id_override and task["id"] == task_id_override) or \
                       (not task_id_override and task["email_type"] == email_type and task["status"] == "pending"):
                        task["status"] = "sent"
                        task["sent_at"] = datetime.now(timezone.utc).isoformat()
                        task["sent_by"] = user.get("name", "Admin")
                        break
                await db.school_inquiries.update_one(
                    {"id": school_id},
                    {"$set": {"followup_tasks": tasks}}
                )
            return {"success": True, "message": f"Email sent to {to_email}", "email_id": result.get("email_id")}
        else:
            raise HTTPException(status_code=500, detail=result.get("error", "Failed to send email"))

    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"Send CRM email error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


# ========================
# FOLLOWUP TASK ENDPOINTS
# ========================

@router.patch("/schools/{school_id}/followup-task/{task_id}")
async def update_followup_task(
    school_id: str,
    task_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Update a followup task: change date or mark as sent/completed/skipped"""
    school = await _get_authorized_school_for_action(school_id, user)

    tasks = school.get("followup_tasks", [])
    updated = False
    for task in tasks:
        if task["id"] == task_id:
            if "scheduled_date" in data:
                task["scheduled_date"] = data["scheduled_date"]
            if "status" in data:
                task["status"] = data["status"]
            if data.get("status") in ("sent", "completed"):
                task["sent_at"] = datetime.now(timezone.utc).isoformat()
                task["sent_by"] = user.get("name", "Admin")
            updated = True
            break

    if not updated:
        raise HTTPException(status_code=404, detail="Task not found")

    task_set: dict = {"followup_tasks": tasks, "updated_at": datetime.now(timezone.utc).isoformat()}
    if data.get("status") in ("sent", "completed"):
        task_set["followup_status"] = "completed"
        task_set["followup_done_at"] = datetime.now(timezone.utc).isoformat()
    elif "scheduled_date" in data and data["scheduled_date"]:
        task_set["followup_date"] = data["scheduled_date"]
        task_set["followup_status"] = "scheduled"

    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": task_set}
    )
    updated_school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if updated_school:
        await _sync_school_to_telecalling(updated_school, task_set, user)
    return {"success": True, "followup_tasks": tasks}


# Schedule AI-generated followup email
@router.post("/schools/schedule-followup-email")
async def schedule_followup_email(data: dict, user: dict = Depends(get_current_user)):
    """Schedule an AI-generated followup email for a school"""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    try:
        school_id = data.get("school_id")
        if school_id:
            await _get_authorized_school_for_action(school_id, user)
        school_name = data.get("school_name", "")
        contact_name = data.get("contact_name", "")
        email = data.get("email", "")
        followup_date = data.get("followup_date")
        followup_comment = data.get("followup_comment", "")
        programs = data.get("programs_interested", [])
        
        if not email:
            raise HTTPException(status_code=400, detail="Email address is required")
        
        if not followup_date:
            raise HTTPException(status_code=400, detail="Followup date is required")
        
        # Generate AI email content via Groq
        from routes.groq_client import groq_chat, has_groq_api_key
        if not has_groq_api_key():
            raise HTTPException(status_code=503, detail="AI email service is not configured on the server")
        
        programs_str = ", ".join(programs) if programs else "skill education programs"
        
        sys_prompt = (
            "You are a professional business development representative for OLL (On Learn Learn), "
            "a company that provides skill education programs (Robotics, Coding, AI, Entrepreneurship, Financial Literacy) to schools. "
            "Write warm, professional, and personalized followup emails that encourage schools to continue the conversation. "
            "Keep emails concise (under 200 words), friendly but professional. "
            "Do not use generic templates - make each email feel personalized based on the context provided."
        )
        
        prompt = f"""Write a followup email for:
        - School: {school_name}
        - Contact Person: {contact_name}
        - Programs Discussed: {programs_str}
        - Previous Meeting Notes: {followup_comment if followup_comment else 'Initial discussion about partnership'}
        
        The email should:
        1. Reference our previous conversation naturally
        2. Mention the specific programs they showed interest in
        3. Offer to schedule a call or meeting to discuss next steps
        4. Include a soft call-to-action
        5. Be warm and personalized, not generic
        
        Write ONLY the email body (no subject line, no signature - just the greeting and body text).
        Start with "Dear {contact_name}," and end before the signature."""
        
        ai_email_content = await groq_chat(
            user_text=prompt,
            system_message=sys_prompt,
            temperature=0.4,
            max_output_tokens=1024,
            timeout=30.0,
        )
        
        # Store scheduled email in database
        scheduled_email = {
            "id": f"email-{uuid.uuid4().hex[:8]}",
            "school_id": school_id,
            "school_name": school_name,
            "contact_name": contact_name,
            "email": email,
            "scheduled_date": followup_date,
            "scheduled_time": "09:00",
            "email_content": ai_email_content,
            "programs_interested": programs,
            "followup_comment": followup_comment,
            "status": "scheduled",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "created_by": user.get("user_id", user.get("id", "")),
        }
        
        await db.scheduled_emails.insert_one(scheduled_email)
        if school_id:
            await db.school_inquiries.update_one(
                {"id": school_id},
                {"$set": {"followup_date": followup_date, "followup_status": "scheduled", "followup_comment": followup_comment, "updated_at": datetime.now(timezone.utc).isoformat()}},
            )
            upd_sch = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
            if upd_sch:
                await _sync_school_to_telecalling(upd_sch, {"followup_date": followup_date}, user)
        
        return {
            "success": True,
            "message": f"Followup email scheduled for {followup_date} at 9:00 AM",
            "email_preview": ai_email_content[:300] + "..." if len(ai_email_content) > 300 else ai_email_content,
            "scheduled_id": scheduled_email["id"]
        }
        
    except Exception as e:
        print(f"Error scheduling followup email: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to schedule email: {str(e)}")

# Get scheduled emails for a school
@router.get("/schools/{school_id}/scheduled-emails")
async def get_school_scheduled_emails(school_id: str, user: dict = Depends(get_current_user)):
    """Get all scheduled emails for a school"""
    await _get_authorized_school_for_action(school_id, user)
    emails = await db.scheduled_emails.find(
        {"school_id": school_id}, 
        {"_id": 0}
    ).sort("scheduled_date", 1).to_list(50)
    return emails

# ========================
# SCHOOL ONBOARDING WORKFLOW
# ========================

# Default onboarding steps template
DEFAULT_ONBOARDING_STEPS = {
    "payment_collection": {
        "title": "Payment Collection",
        "description": "Initial payment received from school",
        "completed": False, "completed_date": None,
        "data": {"amount": None, "payment_date": None, "payment_mode": None, "transaction_id": None, "notes": ""}
    },
    "rm_allocation": {
        "title": "RM Allocation",
        "description": "Relationship Manager assigned to manage school execution",
        "completed": False, "completed_date": None,
        "data": {"rm_id": "", "rm_name": "", "allocation_date": None, "notes": ""}
    },
    "whatsapp_group": {
        "title": "WhatsApp Group Creation",
        "description": "Official school communication WhatsApp group created",
        "completed": False, "completed_date": None,
        "data": {"group_name": "", "group_link": "", "created_date": None, "members_added": "", "notes": ""}
    },
    "kit_delivery": {
        "title": "Kit Delivery & Tracking",
        "description": "Kits dispatched and delivered to school",
        "completed": False, "completed_date": None,
        "data": {"dispatch_date": None, "tracking_link": "", "delivery_date": None, "items_list": [], "notes": ""}
    },
    "book_delivery": {
        "title": "Book Delivery",
        "description": "Books dispatched and delivered to school",
        "completed": False, "completed_date": None,
        "data": {"dispatch_date": None, "delivery_date": None, "tracking_link": "", "books_count": None, "notes": ""}
    },
    "book_allocation": {
        "title": "Book Distribution",
        "description": "Books distributed to students and teachers",
        "completed": False, "completed_date": None,
        "data": {"allocation_date": None, "books_allocated": None, "grades_covered": "", "notes": ""}
    },
    "distribution_checking": {
        "title": "Kit Distribution",
        "description": "Kits distributed to students and verified",
        "completed": False, "completed_date": None,
        "data": {"distribution_date": None, "students_count": None, "queries": [], "notes": ""}
    },
    "lab_setup": {
        "title": "Lab Setup",
        "description": "School lab installed and configured",
        "completed": False, "completed_date": None,
        "data": {"setup_date": None, "technician_name": "", "checklist": [], "notes": ""}
    },
    "lab_refilling": {
        "title": "Kits Checking & Refilling",
        "description": "Existing lab kits inspected and refilled for renewal",
        "completed": False, "completed_date": None,
        "data": {"check_date": None, "items_replaced": [], "notes": ""}
    },
    "technical_check": {
        "title": "Technical Check",
        "description": "All technical requirements verified",
        "completed": False, "completed_date": None,
        "data": {"checklist": [
            {"item": "Lab/Classroom setup verified", "checked": False},
            {"item": "Power supply & electrical points", "checked": False},
            {"item": "Internet connectivity", "checked": False},
            {"item": "Projector/Display working", "checked": False},
            {"item": "All kits functional", "checked": False},
            {"item": "Software installed", "checked": False}
        ], "notes": ""}
    },
    "teacher_training": {
        "title": "Teacher Training",
        "description": "Teachers trained and certified",
        "completed": False, "completed_date": None,
        "data": {"training_date": None, "training_mode": "offline", "teachers_count": None,
                 "checklist": [
                     {"item": "Training session conducted", "checked": False},
                     {"item": "Assessment completed", "checked": False},
                     {"item": "Certificates issued", "checked": False},
                     {"item": "Doubt clearing session done", "checked": False}
                 ], "teachers": [], "notes": ""}
    },
    "teacher_allocation": {
        "title": "Teacher Allocation",
        "description": "OLL educator allocated to the school for student training",
        "completed": False, "completed_date": None,
        "data": {"educator_name": "", "educator_phone": "", "allocation_date": None, "grades_assigned": [], "notes": ""}
    },
    "teacher_approval": {
        "title": "Teacher Approval from School",
        "description": "School principal/contact approves the allocated educator",
        "completed": False, "completed_date": None,
        "data": {"approval_date": None, "approved_by": "", "approval_mode": "email", "notes": ""}
    },
    "timetable_finalization": {
        "title": "Timetable Creation",
        "description": "Class timetable created and confirmed by school",
        "completed": False, "completed_date": None,
        "data": {"grades": [], "sessions_per_week": None, "synced_to_checkin": False, "timetable_data": [], "notes": ""}
    },
    "calendar_making": {
        "title": "Calendar Making",
        "description": "Academic calendar finalized with all events",
        "completed": False, "completed_date": None,
        "data": {"events": [], "notes": ""}
    },
    "mou_signing": {
        "title": "MOU Signing",
        "description": "Memorandum of Understanding signed",
        "completed": False, "completed_date": None,
        "data": {"mou_date": None, "signed_by_school": False, "signed_by_oll": False, "document_link": "", "notes": ""}
    },
    "lms_setup": {
        "title": "LMS Setup",
        "description": "Student credentials uploaded to LMS",
        "completed": False, "completed_date": None,
        "data": {"students_uploaded": 0, "upload_date": None, "file_url": "", "students_list": [], "notes": ""}
    },
    "school_confirmation": {
        "title": "School Finalization",
        "description": "Final confirmation received from school",
        "completed": False, "completed_date": None,
        "data": {"confirmation_date": None, "confirmed_by": "", "feedback": "", "notes": ""}
    }
}

# ── MOU completion helpers ──────────────────────────────────────────────────
def _extract_mou_url(inquiry_doc: dict) -> str:
    """Return non-empty MOU URL from onboarding_data.mou_url or documents list."""
    if not isinstance(inquiry_doc, dict):
        return ""
    onboard_url = str((inquiry_doc.get("onboarding_data") or {}).get("mou_url") or "").strip()
    if onboard_url:
        return onboard_url
    for doc in (inquiry_doc.get("documents") or []):
        if isinstance(doc, dict) and str(doc.get("type") or "").strip().lower() == "mou":
            doc_url = str(doc.get("url") or "").strip()
            if doc_url:
                return doc_url
    wf_steps = (inquiry_doc.get("onboarding_workflow") or {}).get("steps") or {}
    mou_link = str(((wf_steps.get("mou_signing") or {}).get("data") or {}).get("document_link") or "").strip()
    return mou_link


def _apply_mou_completion(workflow: dict, mou_url: str, by_name: str, now_iso: str) -> tuple:
    """Mark onboarding_workflow.steps.mou_signing complete when an MOU URL exists."""
    if not isinstance(workflow, dict) or not mou_url:
        return workflow, False
    import copy
    wf = copy.deepcopy(workflow)
    steps = wf.get("steps")
    if not isinstance(steps, dict) or "mou_signing" not in steps:
        return workflow, False

    step = dict(steps["mou_signing"] or {})
    if not step.get("title"):
        step["title"] = DEFAULT_ONBOARDING_STEPS["mou_signing"]["title"]
    if not step.get("description"):
        step["description"] = DEFAULT_ONBOARDING_STEPS["mou_signing"]["description"]
    step_data = dict(step.get("data") or {})
    changed = False

    if not (step_data.get("document_link") or "").strip():
        step_data["document_link"] = mou_url
        changed = True
    if not step_data.get("mou_date"):
        step_data["mou_date"] = now_iso[:10]
        changed = True
    if not step_data.get("signed_by_school"):
        step_data["signed_by_school"] = True
        changed = True
    if not step_data.get("signed_by_oll"):
        step_data["signed_by_oll"] = True
        changed = True
    step["data"] = step_data

    if not step.get("completed"):
        step["completed"] = True
        step["completed_date"] = now_iso
        changed = True
        timeline = list(wf.get("timeline") or [])
        timeline.append({
            "action": f"{step['title']} - Completed (MOU uploaded)",
            "date": now_iso,
            "by": by_name,
            "step": "mou_signing",
        })
        wf["timeline"] = timeline

    steps["mou_signing"] = step
    wf["steps"] = steps

    current_step = None
    for sk in steps.keys():
        if not steps.get(sk, {}).get("completed", False):
            current_step = sk
            break
    wf["current_step"] = current_step
    if current_step is None and not wf.get("completed_at"):
        wf["completed_at"] = now_iso
    return wf, changed


# ── Ordered step keys per scenario ────────────────────────────────────────
# Used to control rendering order in the UI

def generate_dynamic_onboarding_steps(onboarding_data: dict, is_renewal: bool = False) -> dict:
    """
    Build a tailored onboarding workflow based on the school's program details.

    Rules
    ─────
    • individual kit  → kit_distribution step
    • lab setup       → no kit_distribution; new=lab_setup | renewal=lab_refilling
    • teacher_training (or both) → teacher_training step
    • student_training (or both) → teacher_allocation + teacher_approval + timetable_finalization
    """
    import copy

    kit_type      = (onboarding_data.get("kit_type") or "individual").lower()
    training_type = (onboarding_data.get("training_type") or "teacher_training").lower()

    all_steps = copy.deepcopy(DEFAULT_ONBOARDING_STEPS)

    # Determine which step keys are active (in order)
    # MOU signing is the FIRST onboarding step (above payment collection)
    ordered_keys = [
        "mou_signing",
        "payment_collection",
        "rm_allocation",
        "whatsapp_group",
        "book_delivery",
        "book_allocation",
        "kit_delivery",
    ]

    if kit_type in ("individual", "student_kit", "individual_books"):
        ordered_keys.append("distribution_checking")
    elif kit_type == "lab_setup":
        ordered_keys.append("lab_refilling" if is_renewal else "lab_setup")

    ordered_keys.append("technical_check")

    needs_teacher_training = training_type in ("teacher_training", "both")
    needs_student_training = training_type in ("student_training", "oll_teacher_training", "both")

    if needs_teacher_training:
        ordered_keys.append("teacher_training")

    if needs_student_training:
        ordered_keys += ["timetable_finalization", "teacher_allocation", "teacher_approval"]

    ordered_keys += ["calendar_making", "lms_setup", "school_confirmation"]

    # Return only the active steps (in order, as an ordered dict)
    from collections import OrderedDict
    active = OrderedDict()
    for key in ordered_keys:
        if key in all_steps:
            active[key] = all_steps[key]

    return dict(active)


def _merge_missing_onboarding_steps(workflow: dict, school_doc: Optional[dict] = None) -> dict:
    """Ensure standard steps (WhatsApp group, RM allocation, Book Delivery/Allocation) appear in existing workflows."""
    if not isinstance(workflow, dict):
        return workflow
    import copy
    from collections import OrderedDict

    wf = copy.deepcopy(workflow)
    existing_steps = wf.get("steps") or {}
    if not isinstance(existing_steps, dict):
        return workflow

    desired_early = ["mou_signing", "payment_collection", "rm_allocation", "whatsapp_group"]
    desired_mid = ["book_delivery", "book_allocation", "kit_delivery"]
    merged = OrderedDict()

    def _with_defaults(sk: str, raw_step: dict) -> dict:
        s = copy.deepcopy(raw_step) if isinstance(raw_step, dict) else copy.deepcopy(DEFAULT_ONBOARDING_STEPS[sk])
        if sk in DEFAULT_ONBOARDING_STEPS:
            if not s.get("title") or (sk == "book_allocation" and str(s.get("title")).strip() == "Book Allocation"):
                s["title"] = DEFAULT_ONBOARDING_STEPS[sk]["title"]
            if not s.get("description") or (sk == "book_allocation" and "allocated" in str(s.get("description")).lower()):
                s["description"] = DEFAULT_ONBOARDING_STEPS[sk]["description"]
        return s

    for sk in desired_early:
        if sk in existing_steps:
            merged[sk] = _with_defaults(sk, existing_steps[sk])
        elif sk in DEFAULT_ONBOARDING_STEPS:
            merged[sk] = copy.deepcopy(DEFAULT_ONBOARDING_STEPS[sk])

    for sk in desired_mid:
        if sk in existing_steps:
            merged[sk] = _with_defaults(sk, existing_steps[sk])
        elif sk in DEFAULT_ONBOARDING_STEPS:
            merged[sk] = copy.deepcopy(DEFAULT_ONBOARDING_STEPS[sk])

    for sk, sv in existing_steps.items():
        if sk not in merged:
            merged[sk] = _with_defaults(sk, sv)

    if school_doc and "rm_allocation" in merged:
        rm_id = school_doc.get("relationship_manager_id") or ""
        rm_name = school_doc.get("relationship_manager_name") or ""
        if rm_id or rm_name:
            rm_step = merged["rm_allocation"]
            rm_data = dict(rm_step.get("data") or {})
            if not rm_data.get("rm_id") and rm_id:
                rm_data["rm_id"] = rm_id
            if not rm_data.get("rm_name") and rm_name:
                rm_data["rm_name"] = rm_name
            rm_step["data"] = rm_data
            if not rm_step.get("completed"):
                rm_step["completed"] = True
                rm_step["completed_date"] = rm_step.get("completed_date") or school_doc.get("updated_at")

    wf["steps"] = dict(merged)
    return wf

@router.post("/schools/{school_id}/init-onboarding")
async def init_school_onboarding(school_id: str, data: dict = None, user: dict = Depends(get_current_user)):
    """Initialize onboarding workflow for a converted or renewed school - MOU is already done"""
    import copy
    
    if data is None:
        data = {}
    
    is_renewal = data.get("is_renewal", False)
    
    school = await _get_authorized_school_for_action(school_id, user)
    
    # Generate unique tracking token
    tracking_token = f"oll-{uuid.uuid4().hex[:12]}"
    
    # Initialize onboarding steps dynamically based on what the school purchased
    onboarding_data_for_steps = school.get("onboarding_data") or {}
    steps = generate_dynamic_onboarding_steps(onboarding_data_for_steps, is_renewal=is_renewal)

    now_iso = datetime.now(timezone.utc).isoformat()
    action_label = "Renewal Started" if is_renewal else "Onboarding Started"
    mou_label = "Onboarding initiated — MOU signing pending" + (" (Renewal)" if is_renewal else "")

    onboarding_workflow = {
        "tracking_token": tracking_token,
        "started_at": now_iso,
        "completed_at": None,
        "current_step": "mou_signing",  # MOU signing is the first onboarding step
        "is_renewal": is_renewal,
        "steps": steps,
        "timeline": [
            {
                "action": mou_label,
                "date": now_iso,
                "by": user.get("name", user.get("email", "Admin"))
            },
            {
                "action": action_label,
                "date": now_iso,
                "by": user.get("name", user.get("email", "Admin"))
            }
        ]
    }
    existing_mou_url = _extract_mou_url(school)
    if existing_mou_url:
        onboarding_workflow, _ = _apply_mou_completion(
            onboarding_workflow,
            existing_mou_url,
            user.get("name", user.get("email", "Admin")),
            now_iso,
        )
    
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "onboarding_workflow": onboarding_workflow,
            "updated_at": datetime.now(timezone.utc).isoformat()
        }}
    )
    
    # Get updated school and onboarding data
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    onboarding_data = school.get("onboarding_data") or {}
    
    # Send welcome email to school
    school_emails = []
    if school.get("email"):
        school_emails.append(school.get("email"))
    
    # Get contacts from onboarding data
    school_contacts = onboarding_data.get("school_contacts", [])
    for contact in school_contacts:
        if contact.get("email") and contact.get("email") not in school_emails:
            school_emails.append(contact.get("email"))
    
    if school_emails:
        try:
            # Get MOU URL
            mou_url = onboarding_data.get("mou_url", "")
            
            # Build tracking URL
            tracking_url = f"https://oll.co/track/{tracking_token}"
            
            # Build email content - different for renewals
            if is_renewal:
                email_subject = f"Welcome Back! - {school.get('school_name')} Renewal Started"
                header_text = "🎉 Welcome Back to OLL!"
                header_subtext = "We're excited to continue our partnership"
                greeting_text = f"Thank you for renewing your partnership with us! We're thrilled to continue working with <strong style='color: #1E3A5F;'>{school.get('school_name')}</strong> for another successful year."
            else:
                email_subject = f"Welcome to OLL - {school.get('school_name')} Onboarding Started!"
                header_text = "🎉 Welcome to OLL!"
                header_subtext = "Your journey to transforming education begins now"
                greeting_text = f"Congratulations! We are thrilled to welcome <strong style='color: #1E3A5F;'>{school.get('school_name')}</strong> to the OLL family. Together, we'll embark on an exciting journey of innovation and skill-based education."
            
            offerings_list = ", ".join(school.get("selected_offerings", school.get("programs_interested", [])))
            contract_start = onboarding_data.get("contract_start", "TBD")
            contract_end = onboarding_data.get("contract_end", "TBD")
            total_students = onboarding_data.get("total_students", "TBD")
            
            email_html = f"""
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 650px; margin: 0 auto; background: #ffffff;">
                <!-- Header with Logo and Celebration -->
                <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a8f 100%); padding: 40px 30px; text-align: center;">
                    <img src="https://customer-assets.emergentagent.com/job_oll-skill-edu/artifacts/wzn0gh6k_OLL-horizontal-logo-white.png" alt="OLL Logo" style="height: 50px; margin-bottom: 20px;">
                    <h1 style="color: white; margin: 0; font-size: 28px; font-weight: 600;">{header_text}</h1>
                    <p style="color: rgba(255,255,255,0.9); margin: 15px 0 0 0; font-size: 16px;">{header_subtext}</p>
                </div>
                
                <!-- Main Content -->
                <div style="padding: 35px 30px; background: #f8fafc;">
                    <p style="color: #374151; font-size: 16px; line-height: 1.6; margin-bottom: 25px;">
                        Dear {school.get('contact_name', 'Team')},
                    </p>
                    
                    <p style="color: #374151; font-size: 16px; line-height: 1.6; margin-bottom: 25px;">
                        {greeting_text}
                    </p>
                    
                    <!-- Program Details Card -->
                    <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; padding: 25px; margin-bottom: 25px; box-shadow: 0 2px 8px rgba(0,0,0,0.05);">
                        <h3 style="color: #1E3A5F; font-size: 18px; margin: 0 0 20px 0; border-bottom: 2px solid #FFD93D; padding-bottom: 10px; display: inline-block;">📋 Partnership Details</h3>
                        <table style="width: 100%; font-size: 14px;">
                            <tr>
                                <td style="padding: 10px 0; color: #6b7280; width: 40%;">Programs</td>
                                <td style="padding: 10px 0; color: #111827; font-weight: 600;">{offerings_list or 'To be confirmed'}</td>
                            </tr>
                            <tr style="background: #f8fafc;">
                                <td style="padding: 10px; color: #6b7280; border-radius: 4px 0 0 4px;">Total Students</td>
                                <td style="padding: 10px; color: #111827; font-weight: 600; border-radius: 0 4px 4px 0;">{total_students}</td>
                            </tr>
                            <tr>
                                <td style="padding: 10px 0; color: #6b7280;">Contract Period</td>
                                <td style="padding: 10px 0; color: #111827; font-weight: 600;">{contract_start} to {contract_end}</td>
                            </tr>
                        </table>
                    </div>
                    
                    <!-- Onboarding Steps Timeline -->
                    <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; padding: 25px; margin-bottom: 25px; box-shadow: 0 2px 8px rgba(0,0,0,0.05);">
                        <h3 style="color: #1E3A5F; font-size: 18px; margin: 0 0 20px 0;">🚀 Your Onboarding Journey</h3>
                        
                        <div style="display: flex; flex-direction: column; gap: 15px;">
                            <div style="display: flex; align-items: flex-start; gap: 15px;">
                                <div style="width: 30px; height: 30px; background: #10b981; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-weight: bold; font-size: 14px; flex-shrink: 0;">✓</div>
                                <div>
                                    <strong style="color: #111827;">MOU Signing</strong>
                                    <p style="margin: 5px 0 0 0; color: #6b7280; font-size: 13px;">Partnership agreement completed</p>
                                </div>
                            </div>
                            
                            <div style="display: flex; align-items: flex-start; gap: 15px;">
                                <div style="width: 30px; height: 30px; background: #1E3A5F; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-weight: bold; font-size: 14px; flex-shrink: 0;">1</div>
                                <div>
                                    <strong style="color: #111827;">Payment Collection</strong>
                                    <p style="margin: 5px 0 0 0; color: #6b7280; font-size: 13px;">Complete payment as per agreed schedule</p>
                                </div>
                            </div>
                            
                            <div style="display: flex; align-items: flex-start; gap: 15px;">
                                <div style="width: 30px; height: 30px; background: #d1d5db; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #6b7280; font-weight: bold; font-size: 14px; flex-shrink: 0;">2</div>
                                <div>
                                    <strong style="color: #111827;">Kit Delivery</strong>
                                    <p style="margin: 5px 0 0 0; color: #6b7280; font-size: 13px;">Receive your robotics/STEM kits at school</p>
                                </div>
                            </div>
                            
                            <div style="display: flex; align-items: flex-start; gap: 15px;">
                                <div style="width: 30px; height: 30px; background: #d1d5db; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #6b7280; font-weight: bold; font-size: 14px; flex-shrink: 0;">3</div>
                                <div>
                                    <strong style="color: #111827;">Teacher Training</strong>
                                    <p style="margin: 5px 0 0 0; color: #6b7280; font-size: 13px;">Training sessions for your faculty</p>
                                </div>
                            </div>
                            
                            <div style="display: flex; align-items: flex-start; gap: 15px;">
                                <div style="width: 30px; height: 30px; background: #d1d5db; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #6b7280; font-weight: bold; font-size: 14px; flex-shrink: 0;">4</div>
                                <div>
                                    <strong style="color: #111827;">Program Launch</strong>
                                    <p style="margin: 5px 0 0 0; color: #6b7280; font-size: 13px;">Start classes with students</p>
                                </div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- CTA Button -->
                    <div style="text-align: center; margin: 30px 0;">
                        <a href="{tracking_url}" style="display: inline-block; background: linear-gradient(135deg, #FFD93D 0%, #f59e0b 100%); color: #1E3A5F; padding: 16px 40px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 12px rgba(255,217,61,0.4);">
                            📊 Track Your Onboarding Progress
                        </a>
                    </div>
                    
                    {"<div style='background: #e0f2fe; border: 1px solid #0284c7; border-radius: 8px; padding: 15px; margin: 20px 0; text-align: center;'><strong style='color: #0369a1;'>📎 MOU Document:</strong> <a href='" + mou_url + "' style='color: #0284c7; font-weight: 600;'>Download MOU</a></div>" if mou_url else ""}
                    
                    <p style="color: #6b7280; font-size: 14px; line-height: 1.6; margin-top: 25px;">
                        Your dedicated relationship manager will be in touch soon to guide you through each step. 
                        If you have any questions, feel free to reach out at <a href="mailto:support@oll.co" style="color: #1E3A5F; font-weight: 600;">support@oll.co</a> or call us at <strong>+91 9920188188</strong>.
                    </p>
                    
                    <p style="color: #374151; font-size: 14px; margin-top: 25px;">
                        Warm regards,<br>
                        <strong style="color: #1E3A5F;">The OLL Team</strong>
                    </p>
                </div>
                
                <!-- Footer -->
                <div style="background: #1E3A5F; color: white; padding: 25px; text-align: center;">
                    <p style="margin: 0 0 10px 0; font-size: 14px; font-weight: 600;">OLL</p>
                    <p style="margin: 0; font-size: 12px; opacity: 0.8;">support@oll.co | +91 9920188188</p>
                </div>
            </div>
            """
            
            # Send email using Resend SDK directly with Reply-To set to the person assigned to this school
            reply_to_email = await get_school_assignee_reply_to(school, user)
            await ensure_resend_api_key()
            for email in school_emails:
                try:
                    email_params = {
                        "from": SENDER_EMAIL,
                        "to": [email],
                        "reply_to": reply_to_email,
                        "subject": email_subject,
                        "html": email_html
                    }
                    await asyncio.to_thread(resend.Emails.send, email_params)
                    print(f"Welcome email sent to {email} (reply-to: {reply_to_email})")
                except Exception as email_err:
                    print(f"Failed to send welcome email to {email}: {email_err}")
                    
        except Exception as e:
            print(f"Welcome email error: {e}")
    
    return {
        "success": True,
        "tracking_token": tracking_token,
        "tracking_url": f"/track/{tracking_token}",
        "school": school,
        "emails_sent": school_emails
    }

@router.post("/schools/{school_id}/regenerate-workflow")
async def regenerate_onboarding_workflow(school_id: str, user: dict = Depends(get_current_user)):
    """
    Regenerate onboarding workflow steps based on current onboarding_data.
    Preserves completed status and data for steps that exist in both old and new workflow.
    Useful when a school's kit_type or training_type changes after onboarding was initialized.
    """
    school = await _get_authorized_school_for_action(school_id, user)

    workflow = school.get("onboarding_workflow")
    if not workflow:
        raise HTTPException(status_code=400, detail="No onboarding workflow found. Initialize onboarding first.")

    onboarding_data = school.get("onboarding_data") or {}
    is_renewal = workflow.get("is_renewal", False)

    # Generate fresh step set based on current onboarding_data
    new_steps = generate_dynamic_onboarding_steps(onboarding_data, is_renewal=is_renewal)

    # Preserve completed status and data from existing steps
    old_steps = workflow.get("steps", {})
    for key, step in new_steps.items():
        if key in old_steps:
            step["completed"] = old_steps[key].get("completed", False)
            step["completed_date"] = old_steps[key].get("completed_date")
            # Merge saved data fields
            saved_data = old_steps[key].get("data", {})
            if saved_data:
                step["data"] = {**step.get("data", {}), **saved_data}

    # Find next incomplete step
    current_step = None
    for sk in new_steps.keys():
        if not new_steps[sk].get("completed", False):
            current_step = sk
            break

    workflow["steps"] = new_steps
    workflow["current_step"] = current_step

    # Ensure uploaded MOU stays auto-checked after regeneration too
    existing_mou_url = _extract_mou_url(school)
    if existing_mou_url:
        workflow, _ = _apply_mou_completion(
            workflow,
            existing_mou_url,
            user.get("name", user.get("email", "Admin")),
            datetime.now(timezone.utc).isoformat(),
        )

    # Add timeline entry
    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": "Workflow steps regenerated based on current program details",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": user.get("name", user.get("email", "Admin"))
    })
    workflow["timeline"] = timeline

    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "onboarding_workflow": workflow,
            "updated_at": datetime.now(timezone.utc).isoformat()
        }}
    )

    updated_school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    return {
        "success": True,
        "message": f"Workflow regenerated with {len(new_steps)} steps",
        "workflow": updated_school.get("onboarding_workflow"),
        "school": updated_school
    }


@router.patch("/schools/{school_id}/accounts-reminders")
async def toggle_accounts_reminders(
    school_id: str,
    payload: dict,
    user: dict = Depends(get_current_user),
):
    """Toggle automated accounts (invoice/payment) reminder emails for a school.

    Body: {"enabled": true | false}. When disabled, the daily accounts cron
    will skip every invoice belonging to this school.
    """
    await _get_authorized_school_for_action(school_id, user)
    enabled = bool(payload.get("enabled", True))
    res = await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "accounts_reminders_enabled": enabled,
            "accounts_reminders_updated_at": datetime.now(timezone.utc).isoformat(),
            "accounts_reminders_updated_by": user.get("email", "admin"),
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="School not found")
    return {"ok": True, "enabled": enabled}


@router.patch("/schools/{school_id}/manage-tranches")
async def manage_school_tranches(
    school_id: str,
    payload: dict,
    user: dict = Depends(get_current_user),
):
    """Full CRUD on a school's payment tranches from /admin/orders.

    Body:
        {
            "payment_mode": "from_school",                # optional
            "gst_type": "exclusive_18",                   # optional, school-level default
            "payment_tranches": [                          # required, replaces existing
                {"amount": "10000", "percentage": "", "date": "2026-01-15",
                 "notes": "Advance", "gst_type": "exclusive_18", "status": "pending",
                 "payment_mode": "online"},
                ...
            ]
        }

    Behaviour:
      • Replaces `onboarding_data.payment_tranches` wholesale.
      • Trims `school.payments[]` to only records whose `tranche_index` is
        still valid (`< len(new_tranches)`); paid tranches at the same index
        stay linked so paid_amount / receipt_url are preserved when admin only
        edits amount/date/notes.
      • Recomputes `onboarding_data.total_amount` from the sum of tranche
        amounts (only for tranches with an explicit amount; percentage-only
        tranches are computed off the resulting total downstream in the
        orders/pnl endpoints).
      • Also accepts `payment_mode` / `gst_type` at the top level to update
        the school-level defaults shown on the Orders page.
    """
    school = await _get_authorized_school_for_action(school_id, user)

    tranches_in = payload.get("payment_tranches")
    if tranches_in is None or not isinstance(tranches_in, list):
        raise HTTPException(status_code=400, detail="payment_tranches list required")

    # Normalise every tranche (stringify like the rest of the codebase).
    cleaned_tranches = []
    for t in tranches_in:
        cleaned_tranches.append({
            "amount": str(t.get("amount") or ""),
            "percentage": str(t.get("percentage") or ""),
            "date": str(t.get("date") or ""),
            "notes": str(t.get("notes") or ""),
            "gst_type": str(t.get("gst_type") or ""),
            "status": str(t.get("status") or ""),
            "payment_mode": str(t.get("payment_mode") or ""),
        })

    # Sum of explicit amounts → new total_amount (fallback preserves legacy).
    explicit_total = 0.0
    for t in cleaned_tranches:
        try:
            explicit_total += float(t.get("amount") or 0)
        except (TypeError, ValueError):
            pass

    onboarding = dict(school.get("onboarding_data") or {})
    onboarding["payment_tranches"] = cleaned_tranches
    # Always overwrite total_amount so deleting every tranche zeroes it out
    # instead of leaving a stale legacy value in place. Percentage-only
    # tranches still leave 0 here — downstream endpoints derive their real
    # value from `total_amount` when a tranche only has a percentage, so admin
    # must set at least one explicit amount OR keep the pre-existing
    # total_amount elsewhere.
    onboarding["total_amount"] = round(explicit_total, 2)
    if "payment_mode" in payload:
        onboarding["payment_mode"] = str(payload.get("payment_mode") or "")
    if "gst_type" in payload:
        onboarding["gst_type"] = str(payload.get("gst_type") or "")

    # Trim orphaned payment records (tranche_index that no longer exists).
    payments = school.get("payments") or []
    trimmed_payments = [
        p for p in payments if int(p.get("tranche_index", -1)) < len(cleaned_tranches)
    ]

    activity_entry = {
        "type": "tranches_updated",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "description": f"Payment tranches updated ({len(cleaned_tranches)} tranche{'s' if len(cleaned_tranches) != 1 else ''}, new total ₹{explicit_total:,.0f})",
        "by": user.get("name", user.get("email", "Admin")),
    }

    await db.school_inquiries.update_one(
        {"id": school_id},
        {
            "$set": {
                "onboarding_data": onboarding,
                "payments": trimmed_payments,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            "$push": {"activity_log": activity_entry},
        },
    )
    clear_payment_cache(f"school_payment_{school_id}")
    return {"ok": True, "tranches": cleaned_tranches, "total_amount": explicit_total}


@router.post("/schools/{school_id}/extra-students")
async def add_extra_students(
    school_id: str,
    payload: dict,
    user: dict = Depends(get_current_user),
):
    """Add mid-contract "extra students" to a school and auto-generate a
    pending payment tranche for the delta.

    Body:
        {
            "entries": [
                {"grade": "Grade 3", "students": 20, "price_per_student": 1000,
                 "notes": "New batch joined mid-year", "date": "2026-02-15",
                 "gst_type": "", "increment_existing": false}
            ]
        }

    Behaviour:
      • For each entry:
          – If `increment_existing` = true AND a matching grade row exists in
            `onboarding_data.grade_pricing`, bump its `students` count and
            reuse its `price_per_student`.
          – Otherwise append a new `grade_pricing` row labelled
            "<grade> (Extra)".
      • For every entry, appends one new tranche to
        `onboarding_data.payment_tranches` with:
            amount = students × price_per_student
            notes  = "Extra Students · <grade> · N × ₹P"
            date   = entry.date or today
            status = "pending"
            payment_mode = school's existing mode (defaults to `from_school`)
      • Recomputes `total_students` and `total_amount`.
    """
    school = await _get_authorized_school_for_action(school_id, user)

    entries = payload.get("entries") or []
    if not entries:
        raise HTTPException(status_code=400, detail="At least one entry is required")

    onboarding = dict(school.get("onboarding_data") or {})
    grade_pricing = list(onboarding.get("grade_pricing") or [])
    tranches = list(onboarding.get("payment_tranches") or [])
    existing_mode = onboarding.get("payment_mode") or "from_school"
    school_gst = onboarding.get("gst_type") or ""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    new_tranche_summaries = []
    for e in entries:
        try:
            students = int(float(e.get("students") or 0))
        except (TypeError, ValueError):
            students = 0
        try:
            price = float(e.get("price_per_student") or 0)
        except (TypeError, ValueError):
            price = 0.0
        grade = str(e.get("grade") or "").strip() or "Extra"
        if students <= 0 or price <= 0:
            continue

        amount = round(students * price, 2)
        increment = bool(e.get("increment_existing"))

        if increment:
            # Bump existing grade row if we find one; else append new row.
            found = False
            for gp in grade_pricing:
                if str(gp.get("grade") or "").strip().lower() == grade.lower():
                    try:
                        gp["students"] = int(float(gp.get("students") or 0)) + students
                    except (TypeError, ValueError):
                        gp["students"] = students
                    if not gp.get("price_per_student"):
                        gp["price_per_student"] = price
                    found = True
                    break
            if not found:
                grade_pricing.append({
                    "grade": grade,
                    "students": students,
                    "price_per_student": price,
                })
        else:
            grade_pricing.append({
                "grade": f"{grade} (Extra)",
                "students": students,
                "price_per_student": price,
            })

        tranche_note = e.get("notes") or (
            f"Extra Students · {grade} · {students} × ₹{price:,.0f}"
        )
        tranches.append({
            "amount": str(amount),
            "percentage": "",
            "date": str(e.get("date") or today),
            "notes": tranche_note,
            "gst_type": str(e.get("gst_type") or school_gst or ""),
            "status": "pending",
            "payment_mode": str(e.get("payment_mode") or existing_mode),
            "extra_students": True,
            "extra_students_grade": grade,
            "extra_students_count": students,
            "extra_students_price": price,
        })
        new_tranche_summaries.append(tranche_note)

    if not new_tranche_summaries:
        raise HTTPException(status_code=400, detail="No valid entries provided (need students and price_per_student > 0)")

    # Recompute totals from the updated grade_pricing.
    total_students = 0
    total_amount = 0.0
    for gp in grade_pricing:
        try:
            s = int(float(gp.get("students") or 0))
        except (TypeError, ValueError):
            s = 0
        try:
            p = float(gp.get("price_per_student") or 0)
        except (TypeError, ValueError):
            p = 0.0
        total_students += s
        total_amount += s * p

    onboarding["grade_pricing"] = grade_pricing
    onboarding["payment_tranches"] = tranches
    onboarding["total_students"] = total_students
    onboarding["total_amount"] = round(total_amount, 2)

    activity_entry = {
        "type": "extra_students_added",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "description": f"Extra students added: {'; '.join(new_tranche_summaries)}",
        "by": user.get("name", user.get("email", "Admin")),
    }
    await db.school_inquiries.update_one(
        {"id": school_id},
        {
            "$set": {
                "onboarding_data": onboarding,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            "$push": {"activity_log": activity_entry},
        },
    )
    clear_payment_cache(f"school_payment_{school_id}")
    return {
        "ok": True,
        "added_tranches": new_tranche_summaries,
        "total_students": total_students,
        "total_amount": round(total_amount, 2),
        "grade_pricing": grade_pricing,
        "payment_tranches": tranches,
    }


@router.patch("/schools/{school_id}/invoice-name-override")
async def set_invoice_name_override(
    school_id: str,
    payload: dict,
    user: dict = Depends(get_current_user),
):
    """Set or clear per-school invoice overrides applied to every future invoice
    generated for this school. Supports:

    - `invoice_name_override` (legacy quick override — Bill To name only)
    - `invoice_bill_to` {name, address, gstin} — full Bill To override
    - `invoice_ship_to` {name, address} — full Ship To override
    - `invoice_place_of_supply` — state name (drives IGST vs CGST+SGST)

    Pass empty strings / null to clear individual fields.
    """
    await _get_authorized_school_for_action(school_id, user)
    update_set = {}
    if "invoice_name_override" in payload:
        update_set["invoice_name_override"] = (payload.get("invoice_name_override") or "").strip()
    if "invoice_bill_to" in payload:
        bt = payload.get("invoice_bill_to") or {}
        update_set["invoice_bill_to"] = {
            "name": (bt.get("name") or "").strip(),
            "address": (bt.get("address") or "").strip(),
            "gstin": (bt.get("gstin") or "").strip(),
        }
    if "invoice_ship_to" in payload:
        st = payload.get("invoice_ship_to") or {}
        update_set["invoice_ship_to"] = {
            "name": (st.get("name") or "").strip(),
            "address": (st.get("address") or "").strip(),
        }
    if "invoice_place_of_supply" in payload:
        update_set["invoice_place_of_supply"] = (payload.get("invoice_place_of_supply") or "").strip()

    if not update_set:
        raise HTTPException(status_code=400, detail="No override fields provided")

    update_set["invoice_overrides_updated_at"] = datetime.now(timezone.utc).isoformat()
    update_set["invoice_overrides_updated_by"] = user.get("email", "admin")

    res = await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": update_set},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="School not found")
    return {"ok": True, "updated": list(update_set.keys())}



@router.patch("/schools/{school_id}/onboarding-step/{step_key}")
async def update_onboarding_step(
    school_id: str, 
    step_key: str, 
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Update a specific onboarding step"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    workflow = school.get("onboarding_workflow", {})
    if workflow:
        workflow = _merge_missing_onboarding_steps(workflow, school)
    steps = workflow.get("steps", {})
    
    if step_key not in steps:
        if step_key in DEFAULT_ONBOARDING_STEPS:
            import copy
            steps[step_key] = copy.deepcopy(DEFAULT_ONBOARDING_STEPS[step_key])
        else:
            raise HTTPException(status_code=400, detail=f"Invalid step: {step_key}")
    
    # Update step data
    step = steps[step_key]
    if "completed" in data:
        step["completed"] = data["completed"]
        if data["completed"]:
            step["completed_date"] = datetime.now(timezone.utc).isoformat()
        else:
            step["completed_date"] = None
    
    if "data" in data:
        step["data"] = {**step.get("data", {}), **data["data"]}
        # Auto-mark MOU Signing completed when a document link is uploaded/saved (unless explicitly uncompleted)
        if step_key == "mou_signing" and data.get("completed") is not False:
            doc_link = str((step.get("data") or {}).get("document_link") or "").strip()
            if doc_link and not step.get("completed"):
                step["completed"] = True
                step["completed_date"] = datetime.now(timezone.utc).isoformat()
    if not step.get("title") and step_key in DEFAULT_ONBOARDING_STEPS:
        step["title"] = DEFAULT_ONBOARDING_STEPS[step_key]["title"]
    if not step.get("description") and step_key in DEFAULT_ONBOARDING_STEPS:
        step["description"] = DEFAULT_ONBOARDING_STEPS[step_key]["description"]
    
    steps[step_key] = step
    
    # Add to timeline
    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": f"{step['title']} - {'Completed' if step['completed'] else 'Updated'}",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": user.get("name", user.get("email", "Admin")),
        "step": step_key
    })
    
    # Check if all steps completed
    all_completed = all(s.get("completed", False) for s in steps.values())
    
    # Update workflow
    workflow["steps"] = steps
    workflow["timeline"] = timeline
    if all_completed:
        workflow["completed_at"] = datetime.now(timezone.utc).isoformat()
    
    # Find next incomplete step using actual workflow keys (preserves dynamic order)
    current_step = None
    for sk in steps.keys():
        if not steps.get(sk, {}).get("completed", False):
            current_step = sk
            break
    workflow["current_step"] = current_step
    
    update_data = {
        "onboarding_workflow": workflow,
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    # If all steps completed and this is a renewal, move back to 'active'
    # If all steps completed and this is a new conversion, move to 'active'
    if all_completed:
        school = await db.school_inquiries.find_one({"id": school_id})
        current_status = school.get("status") if school else None
        if current_status in ["converted", "renewed"]:
            update_data["status"] = "active"
    
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": update_data}
    )
    
    return {"success": True, "step": step, "all_completed": all_completed}

@router.post("/schools/{school_id}/onboarding-query")
async def add_onboarding_query(
    school_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Add a query/issue during onboarding"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    query = {
        "id": f"query-{uuid.uuid4().hex[:8]}",
        "type": data.get("type", "general"),
        "description": data.get("description", ""),
        "step": data.get("step", "distribution_checking"),
        "status": "open",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "created_by": user.get("name", user.get("email", "Admin")),
        "resolved_at": None,
        "resolution": ""
    }
    
    workflow = school.get("onboarding_workflow", {})
    steps = workflow.get("steps", {})
    step_data = steps.get(data.get("step", "distribution_checking"), {}).get("data", {})
    queries = step_data.get("queries", [])
    queries.append(query)
    step_data["queries"] = queries
    steps[data.get("step", "distribution_checking")]["data"] = step_data
    workflow["steps"] = steps
    
    # Add to timeline
    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": f"Query Added: {data.get('type', 'general')}",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": user.get("name", user.get("email", "Admin")),
        "step": data.get("step", "distribution_checking")
    })
    workflow["timeline"] = timeline
    
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {"onboarding_workflow": workflow}}
    )
    
    return {"success": True, "query": query}


@router.post("/schools/{school_id}/move-to-active")
async def move_school_to_active(school_id: str, user: dict = Depends(get_current_user)):
    """Manually promote a school in the Customers (converted) or Renewals
    (renewed) stage to the Active Schools stage. Intended for when the
    onboarding checklist is complete and the admin is ready to flip the school
    from "being-onboarded" to "live in production".
    Idempotent — re-calling for a school already in `active` returns success.
    """
    school = await _get_authorized_school_for_action(school_id, user)

    current_status = school.get("status")
    if current_status == "active":
        return {"success": True, "already_active": True, "school_id": school_id}

    if current_status not in ("converted", "renewed"):
        raise HTTPException(
            status_code=400,
            detail=f"School is in '{current_status}' stage — only Customers (converted) or Renewals (renewed) can be moved to Active.",
        )

    # Snapshot onboarding completion status for audit
    workflow = school.get("onboarding_workflow") or {}
    steps = (workflow.get("steps") or {})
    total_steps = len(steps)
    completed_steps = sum(1 for s in steps.values() if s.get("completed"))
    all_completed = total_steps > 0 and completed_steps == total_steps

    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": f"Moved to Active{'' if all_completed else ' (onboarding incomplete)'} by admin",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": user.get("name", user.get("email", "Admin")),
        "step": "promote_to_active",
    })
    workflow["timeline"] = timeline
    if all_completed and not workflow.get("completed_at"):
        workflow["completed_at"] = datetime.now(timezone.utc).isoformat()

    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "status": "active",
            "promoted_to_active_at": datetime.now(timezone.utc).isoformat(),
            "promoted_to_active_by": user.get("email"),
            "promoted_from_status": current_status,
            "onboarding_workflow": workflow,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }},
    )
    return {
        "success": True,
        "school_id": school_id,
        "previous_status": current_status,
        "new_status": "active",
        "onboarding_completed": all_completed,
        "completed_steps": completed_steps,
        "total_steps": total_steps,
    }


@router.get("/schools/onboarding-tracker")
async def get_onboarding_tracker(
    stage: Optional[str] = None,  # 'customers' | 'renewals' | None=both
    user: dict = Depends(get_current_user),
):
    """Tabular view of every school currently in the Customers (converted) or
    Renewals (renewed) stage along with its step-wise onboarding status,
    per-step completion date, the school's assigned RM and any assignees on
    individual steps. Powers the "Onboarding Tracker" tab under School CRM."""
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")

    status_filter: List[str]
    if stage == "customers":
        status_filter = ["converted"]
    elif stage == "renewals":
        status_filter = ["renewed"]
    else:
        status_filter = ["converted", "renewed"]

    base_query = await get_authorized_school_query(user)
    match_filter: dict = {"status": {"$in": status_filter}}
    if base_query:
        match_filter = {"$and": [match_filter, base_query]}

    tracker_pipeline = [
        {"$match": match_filter},
        {"$sort": {"updated_at": -1}},
        {"$limit": 2000},
        {"$project": {
            "_id": 0,
            "id": 1,
            "school_name": 1,
            "status": 1,
            "assigned_to_name": 1,
            "rm_name": 1,
            "assigned_to": 1,
            "assigned_to_email": 1,
            "rm_email": 1,
            "contact_name": 1,
            "location": 1,
            "city": 1,
            "converted_at": 1,
            "renewed_at": 1,
            "promoted_to_active_at": 1,
            "updated_at": 1,
            "onboarding_data.rm": 1,
            "onboarding_workflow": {
                "$cond": [
                    {"$eq": [{"$type": "$onboarding_workflow"}, "object"]},
                    {
                        "started_at": "$onboarding_workflow.started_at",
                        "completed_at": "$onboarding_workflow.completed_at",
                        "current_step": "$onboarding_workflow.current_step",
                        "steps": {
                            "$cond": [
                                {"$eq": [{"$type": "$onboarding_workflow.steps"}, "object"]},
                                {
                                    "$arrayToObject": {
                                        "$map": {
                                            "input": {"$objectToArray": "$onboarding_workflow.steps"},
                                            "as": "st",
                                            "in": {
                                                "k": "$$st.k",
                                                "v": {
                                                    "title": "$$st.v.title",
                                                    "completed": {"$ifNull": ["$$st.v.completed", False]},
                                                    "completed_date": "$$st.v.completed_date",
                                                    "assignee": "$$st.v.assignee",
                                                    "data": {
                                                        "assignee": "$$st.v.data.assignee",
                                                        "assigned_to": "$$st.v.data.assigned_to",
                                                    },
                                                },
                                            },
                                        }
                                    }
                                },
                                {},
                            ]
                        },
                    },
                    {},
                ]
            },
        }},
    ]
    schools = await db.school_inquiries.aggregate(tracker_pipeline, batchSize=500).to_list(2000)

    rows = []
    all_step_keys: List[str] = []
    all_step_labels: dict = {}

    for s in schools:
        wf = s.get("onboarding_workflow") or {}
        steps = wf.get("steps") or {}

        # Preserve the per-school step order while collecting the union
        for sk, sv in steps.items():
            if sk not in all_step_keys:
                all_step_keys.append(sk)
                all_step_labels[sk] = sv.get("title", sk.replace("_", " ").title())

        step_rows = {}
        for sk, sv in steps.items():
            step_rows[sk] = {
                "title": sv.get("title", sk.replace("_", " ").title()),
                "completed": bool(sv.get("completed", False)),
                "completed_date": sv.get("completed_date"),
                "assignee": (sv.get("data") or {}).get("assignee")
                            or (sv.get("data") or {}).get("assigned_to")
                            or sv.get("assignee"),
                "step_key": sk,
            }

        total = len(steps)
        completed = sum(1 for sv in steps.values() if sv.get("completed"))
        pct = round((completed / total) * 100, 1) if total else 0
        # Next incomplete step's title
        current_step_key = wf.get("current_step")
        current_step_title = (steps.get(current_step_key) or {}).get("title") if current_step_key else None

        rows.append({
            "school_id": s.get("id"),
            "school_name": s.get("school_name"),
            "stage": "renewals" if s.get("status") == "renewed" else "customers",
            "rm": s.get("assigned_to_name")
                  or s.get("rm_name")
                  or s.get("assigned_to")
                  or (s.get("onboarding_data") or {}).get("rm"),
            "rm_email": s.get("assigned_to_email")
                        or s.get("rm_email"),
            "contact_name": s.get("contact_name"),
            "city": s.get("location") or s.get("city"),
            "total_steps": total,
            "completed_steps": completed,
            "completion_pct": pct,
            "all_completed": total > 0 and completed == total,
            "current_step": current_step_title,
            "started_at": wf.get("started_at") or s.get("converted_at") or s.get("renewed_at"),
            "completed_at": wf.get("completed_at"),
            "promoted_to_active_at": s.get("promoted_to_active_at"),
            "updated_at": s.get("updated_at"),
            "steps": step_rows,
        })

    return {
        "rows": rows,
        "step_columns": [{"key": k, "title": all_step_labels.get(k, k)} for k in all_step_keys],
        "total_schools": len(rows),
        "fully_onboarded": sum(1 for r in rows if r["all_completed"]),
    }


async def _get_authorized_school_for_action(school_id: str, user: dict) -> dict:
    """Ensure caller is an admin/manager or an authorized School CRM owner/RM for the school."""
    is_mgr = is_school_admin_or_manager(user) or user.get("role") in ["admin", "super_admin"]
    if not is_mgr and not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    if not is_mgr and not await can_access_school(user, school):
        raise HTTPException(status_code=403, detail="Access denied.")
    return school


@router.post("/schools/{school_id}/send-mou-email")
async def send_mou_email(school_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Send MOU PDF as email attachment to school contacts"""
    school = await _get_authorized_school_for_action(school_id, user)

    mou_url = data.get("mou_url")
    file_name = data.get("file_name", "MOU.pdf")
    recipient_emails = data.get("emails", [])

    # Collect school contact emails
    if not recipient_emails:
        if school.get("email"):
            recipient_emails.append(school["email"])
        od = school.get("onboarding_data") or {}
        for contact_key in ["coordinator", "principal", "accounts_coordinator"]:
            c = od.get(contact_key, {})
            if c.get("email") and c["email"] not in recipient_emails:
                recipient_emails.append(c["email"])

    if not recipient_emails:
        raise HTTPException(status_code=400, detail="No recipient email addresses found for this school")

    await ensure_resend_api_key()
    if not resend.api_key:
        raise HTTPException(status_code=400, detail="Email service not configured. Add Resend API key in Settings.")

    school_name = school.get("school_name", "School")

    # Build attachment from URL
    attachment = None
    if mou_url:
        attachment = {
            "path": mou_url,
            "filename": file_name,
        }

    html_content = f"""
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #1E3A5F; padding: 20px; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0; font-size: 24px;">OLL</h1>
            <p style="color: #e0e0e0; margin: 5px 0 0 0;">One Learner at a time, One Life skill at a time</p>
        </div>
        <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
            <h2 style="color: #1E3A5F; margin-top: 0;">Memorandum of Understanding</h2>
            <p style="color: #444; line-height: 1.6;">Dear {school_name} Team,</p>
            <p style="color: #444; line-height: 1.6;">Please find attached the Memorandum of Understanding (MOU) for our programme partnership.</p>
            <p style="color: #444; line-height: 1.6;">Kindly review, sign, and return a copy at your earliest convenience.</p>
            <div style="background: #f0f5fc; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <p style="color: #1E3A5F; margin: 0; font-weight: bold;">Next Steps:</p>
                <ul style="color: #444; margin: 8px 0 0 0; padding-left: 20px;">
                    <li>Review all terms and conditions</li>
                    <li>Sign and stamp the document</li>
                    <li>Share a scanned copy with us</li>
                </ul>
            </div>
            <p style="color: #444;">Warm regards,<br><strong>The OLL Team</strong></p>
        </div>
        <div style="text-align: center; padding: 15px; color: #888; font-size: 12px;">
            <p>Clone Futura Live Solutions Pvt Ltd | www.oll.co</p>
        </div>
    </div>
    """

    try:
        params = {
            "from": SENDER_EMAIL,
            "to": recipient_emails,
            "subject": f"MOU - OLL x {school_name}",
            "html": html_content,
        }
        if attachment:
            params["attachments"] = [attachment]

        email_response = await asyncio.to_thread(resend.Emails.send, params)
        email_id = email_response.get("id") if isinstance(email_response, dict) else str(email_response)
        return {
            "success": True,
            "message": f"MOU sent to {', '.join(recipient_emails)}",
            "email_id": email_id,
            "recipients": recipient_emails,
        }
    except Exception as e:
        error_msg = str(e)
        logging.error(f"MOU email error: {error_msg}")
        if "testing" in error_msg.lower():
            raise HTTPException(status_code=400, detail="Resend API key is a TEST key. Update to production key.")
        raise HTTPException(status_code=500, detail=f"Failed to send email: {error_msg}")


@router.post("/schools/{school_id}/add-document")
async def add_school_document(school_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Atomically append a document to school's documents array (deduplicated by URL)."""
    school_doc = await _get_authorized_school_for_action(school_id, user)

    now_iso = datetime.now(timezone.utc).isoformat()
    doc_entry = {
        "type": (data.get("type") or "General").strip() or "General",
        "url": str(data.get("url") or "").strip(),
        "name": data.get("name"),
        "uploaded_at": data.get("uploaded_at") or now_iso,
        "uploaded_by": data.get("uploaded_by") or user.get("name") or user.get("email", "Admin"),
    }
    if not doc_entry["url"]:
        raise HTTPException(status_code=400, detail="Document URL is required")

    existing_docs = [
        d for d in (school_doc.get("documents") or [])
        if isinstance(d, dict)
    ]
    duplicate = next(
        (d for d in existing_docs if str(d.get("url") or "").strip() == doc_entry["url"]),
        None,
    )
    if duplicate:
        return {"success": True, "document": duplicate, "documents": existing_docs, "deduplicated": True}

    updated_docs = [*existing_docs, doc_entry]
    doc_patch: dict = {
        "documents": updated_docs,
        "updated_at": now_iso,
    }

    if (doc_entry.get("type") or "").strip().lower() == "mou":
        onboard_data = dict(school_doc.get("onboarding_data") or {})
        if not (onboard_data.get("mou_url") or "").strip():
            onboard_data["mou_url"] = doc_entry["url"]
            doc_patch["onboarding_data"] = onboard_data
        if isinstance(school_doc.get("onboarding_workflow"), dict):
            updated_wf, mou_changed = _apply_mou_completion(
                school_doc["onboarding_workflow"],
                doc_entry["url"],
                doc_entry.get("uploaded_by") or "Admin",
                now_iso,
            )
            if mou_changed:
                doc_patch["onboarding_workflow"] = updated_wf
                if all(s.get("completed", False) for s in updated_wf.get("steps", {}).values()) and school_doc.get("status") in ["converted", "renewed"]:
                    doc_patch["status"] = "active"

    await db.school_inquiries.update_one({"id": school_id}, {"$set": doc_patch})
    return {"success": True, "document": doc_entry, "documents": updated_docs}


@router.delete("/schools/{school_id}/documents")
async def delete_school_document(
    school_id: str,
    index: Optional[int] = None,
    url: Optional[str] = None,
    uploaded_at: Optional[str] = None,
    name: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Atomically remove one document entry from a school's `documents` array and persist immediately."""
    school_doc = await _get_authorized_school_for_action(school_id, user)
    existing_docs = [d for d in (school_doc.get("documents") or []) if isinstance(d, dict)]

    target_idx: Optional[int] = None
    clean_url = (url or "").strip()
    clean_at = (uploaded_at or "").strip()
    clean_name = (name or "").strip()

    if index is not None and 0 <= index < len(existing_docs):
        cand = existing_docs[index]
        cand_url = str(cand.get("url") or "").strip()
        cand_name = str(cand.get("name") or "").strip()
        if (not clean_url or cand_url == clean_url) and (not clean_name or cand_name == clean_name):
            target_idx = index

    if target_idx is None and clean_url and clean_at:
        for i, d in enumerate(existing_docs):
            if str(d.get("url") or "").strip() == clean_url and str(d.get("uploaded_at") or "").strip() == clean_at:
                target_idx = i
                break

    if target_idx is None and clean_url:
        for i, d in enumerate(existing_docs):
            if str(d.get("url") or "").strip() == clean_url:
                target_idx = i
                break

    if target_idx is None and index is not None and 0 <= index < len(existing_docs):
        target_idx = index

    if target_idx is None:
        return {
            "success": True,
            "removed": False,
            "documents": existing_docs,
            "mou_url": (school_doc.get("onboarding_data") or {}).get("mou_url", ""),
        }

    removed_doc = existing_docs[target_idx]
    updated_docs = [d for i, d in enumerate(existing_docs) if i != target_idx]
    now_iso = datetime.now(timezone.utc).isoformat()
    doc_patch: dict = {
        "documents": updated_docs,
        "updated_at": now_iso,
    }

    onboard_data = dict(school_doc.get("onboarding_data") or {})
    cur_mou_url = str(onboard_data.get("mou_url") or "").strip()
    removed_url = str(removed_doc.get("url") or "").strip()
    if cur_mou_url and removed_url and cur_mou_url == removed_url:
        remaining_mous = [
            d for d in updated_docs
            if str(d.get("type") or "").strip().lower() == "mou" and str(d.get("url") or "").strip()
        ]
        onboard_data["mou_url"] = str(remaining_mous[-1].get("url") or "").strip() if remaining_mous else ""
        doc_patch["onboarding_data"] = onboard_data

    await db.school_inquiries.update_one({"id": school_id}, {"$set": doc_patch})
    return {
        "success": True,
        "removed": True,
        "documents": updated_docs,
        "mou_url": onboard_data.get("mou_url", ""),
    }


@router.get("/schools/{school_id}/onboarding")
async def get_school_onboarding_workflow(school_id: str, user: dict = Depends(get_current_user)):
    """Get onboarding workflow for a school"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    po_requests = school.get("po_requests", [])
    for po_req in po_requests:
        if po_req.get('tracking_url'):
            po_req['tracking_url'] = transform_tracking_url(po_req['tracking_url'])
    
    wf = school.get("onboarding_workflow") or {}
    if wf:
        wf = _merge_missing_onboarding_steps(wf, school)

    return {
        "school_id": school_id,
        "school_name": school.get("school_name"),
        "contact_name": school.get("contact_name"),
        "workflow": wf,
        "po_requests": po_requests,
        "onboarding_data": school.get("onboarding_data") or {},
    }

@router.post("/schools/{school_id}/lms-students")
async def upload_lms_students(school_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Upload student credentials for LMS setup"""
    school = await _get_authorized_school_for_action(school_id, user)
    
    students = data.get("students", [])
    file_url = data.get("file_url", "")
    
    workflow = school.get("onboarding_workflow", {})
    if not workflow:
        raise HTTPException(status_code=400, detail="Onboarding not initialized")
    
    # Update lms_setup step
    if "lms_setup" not in workflow.get("steps", {}):
        workflow["steps"]["lms_setup"] = {
            "title": "LMS Setup",
            "description": "Student credentials uploaded to LMS",
            "completed": False,
            "completed_date": None,
            "data": {
                "students_uploaded": 0,
                "upload_date": None,
                "file_url": "",
                "students_list": [],
                "notes": ""
            }
        }
    
    workflow["steps"]["lms_setup"]["data"]["students_list"] = students
    workflow["steps"]["lms_setup"]["data"]["students_uploaded"] = len(students)
    workflow["steps"]["lms_setup"]["data"]["file_url"] = file_url
    workflow["steps"]["lms_setup"]["data"]["upload_date"] = datetime.now(timezone.utc).isoformat()
    
    if len(students) > 0:
        workflow["steps"]["lms_setup"]["completed"] = True
        workflow["steps"]["lms_setup"]["completed_date"] = datetime.now(timezone.utc).isoformat()
    
    # Add to timeline
    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": "lms_students_uploaded",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": user.get("name", user.get("email")),
        "details": f"Uploaded {len(students)} student credentials for LMS"
    })
    workflow["timeline"] = timeline
    
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {"onboarding_workflow": workflow}}
    )
    
    return {
        "success": True,
        "students_uploaded": len(students),
        "message": f"Successfully uploaded {len(students)} student credentials"
    }

# Public tracking endpoint (no auth required)
@router.post("/schools/{school_id}/po-preview")
async def preview_po_products(school_id: str, data: dict = None, user: dict = Depends(get_current_user)):
    """Preview the auto-computed individual PO products & Vendor Panel catalog without submitting"""
    school = await _get_authorized_school_for_action(school_id, user)
    od = school.get("onboarding_data") or {}
    course_type = od.get("course_type", "only_robotics")
    kit_type = od.get("kit_type", "individual")
    book_type = od.get("book_type", "no_books")
    lab_kit_count = int(od.get("lab_kit_count") or 0)
    grade_pricing = od.get("grade_pricing", [])
    products = []
    unmatched = []
    catalog = await fetch_vendor_products()
    sku_by_id = {str(p.get("id")): (p.get("sku") or "") for p in (catalog or []) if p.get("id") is not None}

    if kit_type == "individual":
        for gp in grade_pricing:
            grade = gp.get("grade", "")
            students = int(gp.get("students") or 0)
            if not grade or students <= 0:
                continue
            pid, pname = match_vendor_product(catalog, grade, "kit", course_type)
            if pid:
                products.append({
                    "product_id": pid,
                    "product_name": pname,
                    "sku": sku_by_id.get(str(pid), ""),
                    "item_type": "kit",
                    "grade": str(grade),
                    "quantity": students,
                    "matched": True,
                })
            else:
                grade_num = int(grade) if str(grade).isdigit() else 0
                fallback = "IOT Kit" if (course_type == "robotics_coding_ai" and grade_num >= 7) else "Robotics Kit"
                products.append({
                    "product_name": f"{fallback} - Grade {grade}",
                    "item_type": "kit",
                    "grade": str(grade),
                    "quantity": students,
                    "matched": False,
                })
                unmatched.append(f"{fallback} Grade {grade}")
    elif kit_type == "lab_setup" and lab_kit_count > 0:
        pid, pname = match_vendor_product(catalog, "", "lab_kit", course_type)
        if pid:
            products.append({
                "product_id": pid,
                "product_name": pname,
                "sku": sku_by_id.get(str(pid), ""),
                "item_type": "lab_kit",
                "grade": "Lab",
                "quantity": lab_kit_count,
                "matched": True,
            })
        else:
            fallback = "IOT Lab Kit" if course_type == "robotics_coding_ai" else "Robotics Lab Kit"
            products.append({
                "product_name": fallback,
                "item_type": "lab_kit",
                "grade": "Lab",
                "quantity": lab_kit_count,
                "matched": False,
            })
            unmatched.append(fallback)
    if book_type == "individual_books":
        for gp in grade_pricing:
            grade = gp.get("grade", "")
            students = int(gp.get("students") or 0)
            if not grade or students <= 0:
                continue
            pid, pname = match_vendor_product(catalog, grade, "book", course_type)
            if pid:
                products.append({
                    "product_id": pid,
                    "product_name": pname,
                    "sku": sku_by_id.get(str(pid), ""),
                    "item_type": "book",
                    "grade": str(grade),
                    "quantity": students,
                    "matched": True,
                })
            else:
                products.append({
                    "product_name": f"Book - Grade {grade}",
                    "item_type": "book",
                    "grade": str(grade),
                    "quantity": students,
                    "matched": False,
                })
                unmatched.append(f"Book Grade {grade}")

    vendor_catalog = [
        {
            "id": p.get("id"),
            "name": p.get("name", ""),
            "sku": p.get("sku", ""),
            "category": p.get("category", ""),
        }
        for p in (catalog or [])
        if isinstance(p, dict) and p.get("name")
    ]
    return {
        "products": products,
        "unmatched": unmatched,
        "vendor_catalog": vendor_catalog,
        "defaults": {
            "delivery_address": (school.get("address") or od.get("school_address") or od.get("address") or school.get("location") or school.get("city") or "").strip(),
            "contact_person": (school.get("contact_name") or school.get("school_name") or "").strip(),
            "contact_number": (school.get("contact_phone") or school.get("phone") or "").strip(),
        },
    }


@router.post("/schools/{school_id}/raise-po")
async def raise_po_for_school(school_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Build PO products from onboarding data and submit to vendor panel"""
    school = await _get_authorized_school_for_action(school_id, user)

    od = school.get("onboarding_data") or {}
    delivery_date = data.get("delivery_date")
    if not delivery_date:
        raise HTTPException(status_code=400, detail="Delivery date is required")

    course_type = od.get("course_type", "only_robotics")
    kit_type = od.get("kit_type", "individual")
    book_type = od.get("book_type", "no_books")
    lab_kit_count = int(od.get("lab_kit_count") or 0)
    grade_pricing = od.get("grade_pricing", [])

    products = []
    unmatched = []

    # Use products override if provided by frontend (post-preview individual product selection/edits)
    if isinstance(data.get("products"), list) and len(data["products"]) > 0:
        for p in data["products"]:
            if not isinstance(p, dict):
                continue
            pname = str(p.get("product_name") or "").strip()
            pqty = int(p.get("quantity") or 0)
            if not pname or pqty <= 0:
                continue
            item = {"product_name": pname, "quantity": pqty}
            if p.get("product_id"):
                item["product_id"] = p["product_id"]
            if p.get("item_type"):
                item["item_type"] = p["item_type"]
            products.append(item)
    else:
        # Fetch vendor product catalog for ID matching
        catalog = await fetch_vendor_products()

        # ── Kit Products ──
        if kit_type == "individual":
            for gp in grade_pricing:
                grade = gp.get("grade", "")
                students = int(gp.get("students") or 0)
                if not grade or students <= 0:
                    continue
                pid, pname = match_vendor_product(catalog, grade, "kit", course_type)
                if pid:
                    products.append({"product_id": pid, "product_name": pname, "quantity": students})
                else:
                    grade_num = int(grade) if str(grade).isdigit() else 0
                    fallback = "IOT Kit" if (course_type == "robotics_coding_ai" and grade_num >= 7) else "Robotics Kit"
                    products.append({"product_name": f"{fallback} - Grade {grade}", "quantity": students})
                    unmatched.append(f"{fallback} Grade {grade}")

        elif kit_type == "lab_setup" and lab_kit_count > 0:
            pid, pname = match_vendor_product(catalog, "", "lab_kit", course_type)
            if pid:
                products.append({"product_id": pid, "product_name": pname, "quantity": lab_kit_count})
            else:
                fallback = "IOT Lab Kit" if course_type == "robotics_coding_ai" else "Robotics Lab Kit"
                products.append({"product_name": fallback, "quantity": lab_kit_count})
                unmatched.append(fallback)

        # ── Book Products ──
        if book_type == "individual_books":
            for gp in grade_pricing:
                grade = gp.get("grade", "")
                students = int(gp.get("students") or 0)
                if not grade or students <= 0:
                    continue
                pid, pname = match_vendor_product(catalog, grade, "book", course_type)
                if pid:
                    products.append({"product_id": pid, "product_name": pname, "quantity": students})
                else:
                    products.append({"product_name": f"Book - Grade {grade}", "quantity": students})
                    unmatched.append(f"Book Grade {grade}")

    if not products:
        raise HTTPException(status_code=400, detail="No products could be determined from onboarding data. Check course type, kit type, and grade pricing.")

    school_name = school.get("school_name", "")
    contact_name = (data.get("contact_person") or school.get("contact_name") or "").strip()
    contact_phone = (data.get("contact_number") or school.get("contact_phone") or school.get("phone") or "").strip()
    address = (data.get("delivery_address") or school.get("address") or od.get("school_address") or od.get("address") or school.get("location") or school.get("city") or "").strip()
    custom_notes = (data.get("notes") or "").strip()

    po_payload = {
        "requester_name": user.get("name") or user.get("email", "OLL System"),
        "delivery_date": delivery_date,
        "delivery_address": address or school_name,
        "contact_person": contact_name or school_name,
        "contact_number": contact_phone or "",
        "school_name": school_name,
        "city": school.get("city") or school.get("location") or "",
        "notes": custom_notes or f"PO generated for {school_name}. Course: {course_type}, Kit: {kit_type}, Book: {book_type}",
        "source_system": "oll_admin",
        "products": [
            {k: v for k, v in p.items() if k in ("product_id", "product_name", "quantity") and v is not None}
            for p in products
        ],
    }

    # Call vendor panel API
    async with httpx.AsyncClient() as client:
        try:
            response = await client.post(
                f"{VENDOR_PUBLIC_API}/po-request",
                json=po_payload,
                timeout=15.0
            )
            response.raise_for_status()
            po_result = response.json()
        except httpx.HTTPStatusError as e:
            err_text = e.response.text if hasattr(e.response, 'text') else str(e)
            logging.error(f"Vendor PO API error: {e.response.status_code} - {err_text}")
            raise HTTPException(status_code=502, detail=f"Vendor API error: {err_text}")
        except Exception as e:
            logging.error(f"Vendor PO API error: {str(e)}")
            raise HTTPException(status_code=502, detail=f"Failed to reach vendor API: {str(e)}")

    # Store PO info on the school
    po_info = {
        "po_number": po_result.get("po_number"),
        "po_id": po_result.get("po_id"),
        "tracking_token": po_result.get("tracking_token"),
        "tracking_url": transform_tracking_url(po_result.get("tracking_url")),
        "status": po_result.get("status"),
        "products": products,
        "delivery_date": delivery_date,
        "raised_at": datetime.now(timezone.utc).isoformat(),
        "raised_by": user.get("email"),
    }
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$push": {"po_requests": po_info}}
    )

    # Also update onboarding kit_delivery & book_delivery steps if present
    step_updates = {
        "onboarding_workflow.steps.kit_delivery.data.po_number": po_result.get("po_number"),
        "onboarding_workflow.steps.kit_delivery.data.po_status": po_result.get("status"),
        "onboarding_workflow.steps.kit_delivery.data.delivery_date": delivery_date,
        "onboarding_workflow.steps.kit_delivery.data.tracking_url": transform_tracking_url(po_result.get("tracking_url")),
    }
    has_book_items = any(
        p.get("item_type") == "book" or "book" in str(p.get("product_name", "")).lower()
        for p in products
    )
    wf_steps = (school.get("onboarding_workflow") or {}).get("steps") or {}
    if has_book_items and "book_delivery" in wf_steps:
        step_updates["onboarding_workflow.steps.book_delivery.data.delivery_date"] = delivery_date
        if po_result.get("tracking_url"):
            step_updates["onboarding_workflow.steps.book_delivery.data.tracking_link"] = transform_tracking_url(po_result.get("tracking_url"))
    await db.school_inquiries.update_one({"id": school_id}, {"$set": step_updates})

    return {
        "success": True,
        "po_number": po_result.get("po_number"),
        "tracking_token": po_result.get("tracking_token"),
        "tracking_url": transform_tracking_url(po_result.get("tracking_url")),
        "products_count": len(products),
        "products": products,
        "unmatched_products": unmatched,
        "message": f"PO {po_result.get('po_number')} raised successfully with {len(products)} product(s)",
    }


@router.post("/schools/{school_id}/send-sample")
async def send_school_book_sample(school_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Send a book sample dispatch request for a school to the Vendor Panel."""
    school = await _get_authorized_school_for_action(school_id, user)

    delivery_address = (data.get("delivery_address") or data.get("address") or "").strip()
    contact_number = (data.get("contact_number") or data.get("phone") or "").strip()
    if not delivery_address:
        raise HTTPException(status_code=400, detail="Delivery address is required")
    if not contact_number:
        raise HTTPException(status_code=400, detail="Phone number is required")

    school_name = (school.get("school_name") or "").strip() or "School"
    contact_person = (
        (data.get("contact_person") or school.get("contact_name") or school_name).strip()
    )
    delivery_date = (data.get("delivery_date") or "").strip()
    if not delivery_date:
        delivery_date = (datetime.now(timezone.utc).date() + timedelta(days=5)).isoformat()

    try:
        qty = max(1, int(data.get("quantity") or school.get("book_samples_qty") or 1))
    except (TypeError, ValueError):
        qty = 1

    custom_message = (data.get("notes") or data.get("message") or "").strip()
    raw_products = data.get("products")
    products = []
    if isinstance(raw_products, list):
        for p in raw_products:
            if not isinstance(p, dict):
                continue
            pname = (p.get("product_name") or "").strip()
            pqty = int(p.get("quantity") or 0)
            if pname and pqty > 0:
                products.append({
                    "product_id": (p.get("product_id") or "").strip() or None,
                    "product_name": pname,
                    "quantity": pqty,
                })
    if not products:
        products = [{"product_name": "School Book Samples", "quantity": qty}]

    sample_note = f"BOOK SAMPLE REQUEST: We need to send book samples ({qty}) to {school_name}."
    if custom_message:
        sample_note = f"{sample_note} {custom_message}"

    po_payload = {
        "requester_name": user.get("name") or user.get("email") or "OLL Team",
        "delivery_date": delivery_date,
        "delivery_address": delivery_address,
        "contact_person": contact_person,
        "contact_number": contact_number,
        "school_name": school_name,
        "city": school.get("city") or school.get("location") or "",
        "notes": sample_note,
        "source_system": "oll_school_sample",
        "products": products,
    }

    async with httpx.AsyncClient(follow_redirects=True) as client:
        try:
            response = await client.post(
                f"{VENDOR_PUBLIC_API}/po-request",
                json=po_payload,
                timeout=30.0,
            )
            response.raise_for_status()
            po_result = response.json() or {}
        except httpx.HTTPStatusError as e:
            err_text = e.response.text if hasattr(e.response, "text") else str(e)
            logging.error(f"Vendor sample request error: {e.response.status_code} - {err_text}")
            raise HTTPException(status_code=502, detail=f"Vendor API error: {err_text}")
        except Exception as e:
            logging.error(f"Vendor sample request error: {str(e)}")
            raise HTTPException(status_code=502, detail=f"Failed to reach vendor API: {str(e)}")

    now_iso = datetime.now(timezone.utc).isoformat()
    tracking_url = transform_tracking_url(po_result.get("tracking_url") or "")
    po_number = po_result.get("po_number")
    sample_info = {
        "id": str(uuid.uuid4()),
        "po_number": po_number,
        "po_id": po_result.get("po_id"),
        "tracking_token": po_result.get("tracking_token"),
        "tracking_url": tracking_url,
        "status": po_result.get("status") or "request",
        "delivery_address": delivery_address,
        "contact_person": contact_person,
        "contact_number": contact_number,
        "delivery_date": delivery_date,
        "quantity": qty,
        "notes": custom_message,
        "products": products,
        "requested_at": now_iso,
        "requested_by": user.get("email") or "",
        "requested_by_name": user.get("name") or user.get("email") or "OLL Team",
    }

    existing_qty = int(school.get("book_samples_qty") or 0)
    await db.school_inquiries.update_one(
        {"id": school_id},
        {
            "$push": {
                "sample_requests": sample_info,
                "activity_log": {
                    "id": str(uuid.uuid4()),
                    "type": "sample_requested",
                    "action": "sample_requested",
                    "timestamp": now_iso,
                    "description": f"Book sample request sent to Vendor Panel ({po_number or 'Submitted'}) — Qty: {qty}, Phone: {contact_number}, Address: {delivery_address}",
                    "by": user.get("name") or user.get("email") or "System",
                },
            },
            "$set": {
                "book_samples_given": "yes",
                "book_samples_qty": max(existing_qty, qty),
                "updated_at": now_iso,
            },
        },
    )

    return {
        "success": True,
        "po_number": po_number,
        "tracking_token": po_result.get("tracking_token"),
        "tracking_url": tracking_url,
        "sample_request": sample_info,
        "message": f"Book sample request ({po_number or 'Submitted'}) sent to Vendor Panel for {school_name}",
    }


@router.get("/schools/{school_id}/po-data")
async def get_school_po_data(school_id: str, user: dict = Depends(get_current_user)):
    """Get PO data for a school from ProcureWay - excludes delivered POs"""
    # Get school info
    school = await _get_authorized_school_for_action(school_id, user)
    
    school_name = school.get("school_name", "")
    
    # Fetch all POs for this school (by school_name match)
    po_list_data = await fetch_po_data("po", {"school_name": school_name, "limit": 50})
    
    if not po_list_data or "data" not in po_list_data:
        return {
            "school_id": school_id,
            "school_name": school_name,
            "pos": [],
            "active_po": None,
            "message": "No POs found for this school"
        }
    
    # Filter out delivered POs
    active_pos = [
        po for po in po_list_data.get("data", [])
        if po.get("status", "").lower() != "delivered"
    ]
    
    # Fetch detailed info for each active PO
    detailed_pos = []
    for po in active_pos:
        po_number = po.get("po_number")
        if po_number:
            detailed = await fetch_po_data(f"po/{po_number}")
            if detailed:
                detailed_pos.append(detailed)
    
    # Get the most relevant PO (latest non-delivered one)
    active_po = detailed_pos[0] if detailed_pos else None
    
    return {
        "school_id": school_id,
        "school_name": school_name,
        "pos": detailed_pos,
        "active_po": active_po,
        "total_pos": len(detailed_pos)
    }


@router.post("/schools/{school_id}/sync-po-expenses")
async def sync_po_expenses(school_id: str, data: dict = None, user: dict = Depends(get_current_user)):
    """PO expense sync disabled - expenses are managed manually in the Admin Expenses panel."""
    await _get_authorized_school_for_action(school_id, user)
    return {"message": "PO expense sync is disabled. Add expenses manually via the Expenses page.", "expenses_created": 0}


@router.get("/schools/{school_id}/onboarding-po-info")
async def get_onboarding_po_info(school_id: str, user: dict = Depends(get_current_user)):
    """Get PO delivery info for onboarding kit_delivery step"""
    # Get school info
    school = await _get_authorized_school_for_action(school_id, user)
    
    school_name = school.get("school_name", "")
    
    # Fetch POs for this school (exclude delivered)
    po_list_data = await fetch_po_data("po", {"school_name": school_name, "limit": 50})
    
    if not po_list_data or "data" not in po_list_data:
        return {
            "has_po": False,
            "delivery_date": None,
            "dispatch_date": None,
            "tracking_link": None,
            "message": "No active POs found"
        }
    
    # Filter out delivered POs and get details
    active_pos = []
    for po in po_list_data.get("data", []):
        if po.get("status", "").lower() != "delivered":
            po_number = po.get("po_number")
            if po_number:
                detailed = await fetch_po_data(f"po/{po_number}")
                if detailed:
                    active_pos.append(detailed)
    
    if not active_pos:
        return {
            "has_po": False,
            "delivery_date": None,
            "dispatch_date": None,
            "tracking_link": None,
            "message": "All POs are delivered or no active POs"
        }
    
    # Get the most recent active PO
    primary_po = active_pos[0]
    dispatch_info = primary_po.get("dispatch_info") or {}
    
    return {
        "has_po": True,
        "po_number": primary_po.get("po_number"),
        "po_status": primary_po.get("status"),
        "delivery_date": primary_po.get("delivery_date"),
        "dispatch_date": dispatch_info.get("dispatch_date"),
        "tracking_link": transform_tracking_url(primary_po.get("tracking_link")),
        "public_tracking_url": transform_tracking_url(primary_po.get("public_tracking_url")),
        "vendor_name": primary_po.get("vendor_name"),
        "contact_person": primary_po.get("contact_person"),
        "delivery_address": primary_po.get("delivery_address"),
        "grand_total": primary_po.get("grand_total"),
        "all_pos": [{
            "po_number": po.get("po_number"),
            "status": po.get("status"),
            "delivery_date": po.get("delivery_date"),
            "tracking_link": transform_tracking_url(po.get("tracking_link")),
            "public_tracking_url": transform_tracking_url(po.get("public_tracking_url")),
            "vendor_name": po.get("vendor_name"),
            "grand_total": po.get("grand_total")
        } for po in active_pos]
    }


# ========================
# EXTERNAL API KEY SYSTEM
# ========================

import secrets

async def verify_external_api_key(api_key: str = Header(None, alias="X-API-Key")):
    """Verify external API key from header"""
    if not api_key:
        raise HTTPException(status_code=401, detail="API key required. Use X-API-Key header.")
    
    # Find the API key in database
    key_doc = await db.external_api_keys.find_one({"key": api_key, "is_active": True}, {"_id": 0})
    if not key_doc:
        raise HTTPException(status_code=401, detail="Invalid or inactive API key")
    
    # Update last used timestamp
    await db.external_api_keys.update_one(
        {"key": api_key},
        {"$set": {"last_used_at": datetime.now(timezone.utc).isoformat()}, "$inc": {"usage_count": 1}}
    )
    
    return key_doc


# NOTE: /admin_keys routes moved to routes/admin_keys.py
# NOTE: /reports routes moved to routes/reports.py

# ========================
# MANUAL TRIGGER ENDPOINTS (For Testing)
# ========================

@router.post("/admin/trigger/overdue-check")
@router.get("/track/{tracking_token}")
async def get_public_tracking(tracking_token: str):
    """Public endpoint for schools to track their onboarding progress"""
    school = await db.school_inquiries.find_one(
        {"onboarding_workflow.tracking_token": tracking_token},
        {"_id": 0, "password": 0}
    )
    
    if not school:
        raise HTTPException(status_code=404, detail="Tracking not found")
    
    workflow = school.get("onboarding_workflow", {})
    if workflow:
        workflow = _merge_missing_onboarding_steps(workflow, school)
    steps = workflow.get("steps", {})
    onboarding_data = school.get("onboarding_data") or {}
    
    # Fetch PO data for this school (for kit_delivery step) - with short timeout for better UX
    po_info = None
    school_name = school.get("school_name", "")
    if school_name:
        try:
            # Use shorter timeout for public tracking page (5 seconds total)
            po_list_data = await asyncio.wait_for(
                fetch_po_data("po", {"school_name": school_name, "limit": 10}, timeout=5.0),
                timeout=5.0
            )
            if po_list_data and "data" in po_list_data:
                # Filter out delivered POs
                active_pos = [
                    po for po in po_list_data.get("data", [])
                    if po.get("status", "").lower() != "delivered"
                ]
                if active_pos:
                    # Get detailed info for the first active PO
                    po_number = active_pos[0].get("po_number")
                    if po_number:
                        detailed_po = await asyncio.wait_for(
                            fetch_po_data(f"po/{po_number}", timeout=5.0),
                            timeout=5.0
                        )
                        if detailed_po:
                            dispatch_info = detailed_po.get("dispatch_info") or {}
                            po_info = {
                                "po_number": detailed_po.get("po_number"),
                                "status": detailed_po.get("status"),
                                "delivery_date": detailed_po.get("delivery_date"),
                                "dispatch_date": dispatch_info.get("dispatch_date"),
                                "tracking_link": transform_tracking_url(detailed_po.get("tracking_link")),
                                "public_tracking_url": transform_tracking_url(detailed_po.get("public_tracking_url")),
                                "vendor_name": detailed_po.get("vendor_name"),
                            }
        except asyncio.TimeoutError:
            logging.warning(f"PO data fetch timeout for tracking page: {school_name}")
        except Exception as e:
            logging.error(f"Error fetching PO data for tracking: {str(e)}")
    
    # Calculate progress excluding internal payment step (not shown on public tracker)
    all_step_keys = [k for k in steps.keys() if k != "payment_collection"]
    visible_steps = [steps[k] for k in all_step_keys if steps.get(k)]
    total_steps = len(visible_steps)
    completed_steps = sum(1 for s in visible_steps if s.get("completed", False))
    progress_percent = int((completed_steps / total_steps) * 100) if total_steps > 0 else 0
    
    # Build public-safe response - MOU first, then rest in workflow order
    public_steps = []
    if "mou_signing" in all_step_keys:
        all_step_keys.remove("mou_signing")
        all_step_keys.insert(0, "mou_signing")
    
    def _public_step_data(skey: str, sdata: dict) -> Optional[dict]:
        if not isinstance(sdata, dict):
            return None
        cleaned = {k: v for k, v in sdata.items() if k not in ("students_list", "payment_date")}
        if skey in ("kit_delivery", "book_delivery") and cleaned.get("tracking_link"):
            cleaned["tracking_link"] = transform_tracking_url(cleaned["tracking_link"])
        return cleaned

    def _step_primary_date(sdata: dict) -> Optional[str]:
        if not isinstance(sdata, dict):
            return None
        for dk in (
            "scheduled_date",
            "delivery_date",
            "dispatch_date",
            "distribution_date",
            "allocation_date",
            "created_date",
            "setup_date",
            "check_date",
            "training_date",
            "approval_date",
            "confirmation_date",
            "mou_date",
        ):
            val = sdata.get(dk)
            if val:
                return val
        return None

    for key in all_step_keys:
        step = steps.get(key, {})
        if not step:
            continue
        step_data = step.get("data", {})

        # For kit_delivery, include PO info
        kit_delivery_data = None
        kit_tracking_link = step_data.get("tracking_link")
        step_primary_date = _step_primary_date(step_data)

        if key == "kit_delivery" and po_info:
            kit_delivery_data = po_info
            if not kit_tracking_link:
                kit_tracking_link = po_info.get("tracking_link") or po_info.get("public_tracking_url")
            else:
                kit_tracking_link = transform_tracking_url(kit_tracking_link)
            if not step_primary_date:
                step_primary_date = po_info.get("delivery_date")
        elif key in ("kit_delivery", "book_delivery") and kit_tracking_link:
            kit_tracking_link = transform_tracking_url(kit_tracking_link)

        public_steps.append({
            "key": key,
            "title": step.get("title", key.replace("_", " ").title()),
            "description": step.get("description", ""),
            "completed": step.get("completed", False),
            "completed_date": step.get("completed_date"),
            "scheduled_date": step_primary_date,
            "tracking_link": kit_tracking_link if key in ("kit_delivery", "book_delivery") else None,
            "training_date": step_data.get("training_date") if key == "teacher_training" else None,
            "training_time": step_data.get("training_time") if key == "teacher_training" else None,
            "mou_date": step_data.get("mou_date") if key == "mou_signing" else None,
            "data": _public_step_data(key, step_data),
            "po_info": kit_delivery_data if key == "kit_delivery" else None,
        })
    
    # Public timeline (last 10 non-payment entries)
    timeline = workflow.get("timeline", [])
    public_timeline = [
        {"action": t.get("action"), "date": t.get("date")}
        for t in timeline
        if "payment" not in (t.get("action") or "").lower()
        and "tranche" not in (t.get("action") or "").lower()
        and "invoice" not in (t.get("action") or "").lower()
    ][-10:]
    
    # Get assigned team member details
    assigned_team_member = None
    assigned_to = school.get("assigned_to")
    if assigned_to:
        team_member = await db.users.find_one({"id": assigned_to}, {"_id": 0, "password": 0})
        if team_member:
            assigned_team_member = {
                "name": team_member.get("name"),
                "email": team_member.get("email"),
                "phone": team_member.get("phone"),
                "role": team_member.get("role", "Account Manager")
            }
    
    raw_current_step = workflow.get("current_step")
    if raw_current_step == "payment_collection":
        next_public = next((s["key"] for s in public_steps if not s.get("completed")), None)
        raw_current_step = next_public or (public_steps[0]["key"] if public_steps else None)

    return {
        "school_id": school.get("id"),
        "school_name": school.get("school_name"),
        "contact_name": school.get("contact_name"),
        "programs": school.get("programs_interested", []),
        "offerings": school.get("selected_offerings", school.get("programs_interested", [])),
        "started_at": workflow.get("started_at"),
        "completed_at": workflow.get("completed_at"),
        "current_step": raw_current_step,
        "progress_percent": progress_percent,
        "completed_steps": completed_steps,
        "total_steps": total_steps,
        "steps": public_steps,
        "timeline": public_timeline,
        # School contacts
        "school_contacts": onboarding_data.get("school_contacts", []),
        # Assigned OLL team member
        "assigned_team_member": assigned_team_member,
        # MOU URL
        "mou_url": onboarding_data.get("mou_url"),
        # Is this a renewal onboarding?
        "is_renewal": workflow.get("is_renewal", False),
        # Include non-payment onboarding details for display
        "onboarding_details": {
            "offering": onboarding_data.get("offering"),
            "total_students": onboarding_data.get("total_students"),
            "contract_start": onboarding_data.get("contract_start"),
            "contract_end": onboarding_data.get("contract_end"),
            "model": onboarding_data.get("model"),
            "kit_type": onboarding_data.get("kit_type"),
            "book_type": onboarding_data.get("book_type"),
            "training_type": onboarding_data.get("training_type"),
            "mou_url": onboarding_data.get("mou_url"),
            "parent_circular_url": onboarding_data.get("parent_circular_url"),
        },
        # Include non-payment documents
        "documents": school.get("documents", []),
    }

# Support ticket from tracking page (no auth required)
@router.post("/track/{tracking_token}/support-ticket")
async def create_public_support_ticket(tracking_token: str, ticket_data: dict):
    """Public endpoint for schools to raise support tickets from tracking page"""
    school = await db.school_inquiries.find_one(
        {"onboarding_workflow.tracking_token": tracking_token},
        {"_id": 0}
    )
    
    if not school:
        raise HTTPException(status_code=404, detail="Tracking not found")
    
    ticket_id = f"TKT-{uuid.uuid4().hex[:8].upper()}"
    
    ticket = {
        "id": ticket_id,
        "school_id": school.get("id"),
        "school_name": school.get("school_name"),
        "contact_name": school.get("contact_name"),
        "contact_phone": school.get("phone"),
        "contact_email": school.get("email"),
        "tracking_token": tracking_token,
        "step": ticket_data.get("step", "general"),
        "query_type": ticket_data.get("query_type", "general"),
        "description": ticket_data.get("description", ""),
        "priority": ticket_data.get("priority", "medium"),
        "status": "open",
        "source": "tracking_page",
        "ticket_number": await get_next_ticket_number(),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "responses": []
    }
    
    await db.support_tickets.insert_one(ticket)
    
    # Add to onboarding timeline
    workflow = school.get("onboarding_workflow", {})
    timeline = workflow.get("timeline", [])
    timeline.append({
        "action": f"Support Ticket Created: {ticket_data.get('query_type', 'General Query')}",
        "date": datetime.now(timezone.utc).isoformat(),
        "by": school.get("contact_name", "School")
    })
    
    await db.school_inquiries.update_one(
        {"id": school.get("id")},
        {"$set": {"onboarding_workflow.timeline": timeline}}
    )
    
    return {
        "success": True,
        "ticket_id": ticket_id,
        "message": "Support ticket created successfully. Our team will contact you soon."
    }

# Get tracking page tickets (for admin) - separate from general support tickets

PURGE_EDUCATOR_NAMES = ["Shamanth S", "Nida Khadijah Shariff C"]


@router.post("/admin/educators/purge-requested")
async def purge_requested_educators(confirm: bool = False, user: dict = Depends(get_current_user)):
    """One-time removal of specific educators requested by admin (dry run unless confirm=true)."""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete educators")
    name_filters = [{"name": {"$regex": f"^\\s*{re.escape(n)}\\s*$", "$options": "i"}} for n in PURGE_EDUCATOR_NAMES]
    apps = await db.educator_applications.find({"$or": name_filters}, {"_id": 0, "id": 1, "name": 1, "phone": 1, "email": 1}).to_list(50)
    ids = [a["id"] for a in apps]
    targets = {
        "educator_onboarding": {"educator_id": {"$in": ids}},
        "uploaded_files": {"educator_id": {"$in": ids}},
        "sessions": {"educator_id": {"$in": ids}},
        "educator_interviews": {"application_id": {"$in": ids}},
        "educator_applications": {"id": {"$in": ids}},
    }
    counts = {c: await db[c].count_documents(q) for c, q in targets.items()} if ids else {}
    if confirm and ids:
        for c, q in targets.items():
            await db[c].delete_many(q)
    return {"confirmed": confirm, "educators": apps, "records": counts}
