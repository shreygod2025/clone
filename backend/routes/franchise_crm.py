"""Franchise CRM Module.

Allows Growth Partner (GP) Managers and Admins to manage Franchise inquiries & leads,
assign them to salespersons / telecallers (B2C, B2B, Business Development Executives),
schedule calls, demos, and follow-ups, and view performance track sheet reports.
"""
from __future__ import annotations

import asyncio
import csv
import io
import logging
import re
import time
import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Dict, Any, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, EmailStr
from openpyxl import Workbook, load_workbook

from .shared import db, get_current_user, get_next_ticket_number
from .notifications import send_support_ticket_notification
from .inapp_notifications import create_notification

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/franchise-crm", tags=["Franchise CRM"])

# GP Manager Role ID in database: 8741cb57-bbae-4cb1-9241-c90a9b54cd6d
GP_MANAGER_ROLE_ID = "8741cb57-bbae-4cb1-9241-c90a9b54cd6d"

FRANCHISE_XLSX_COLUMNS: List[Tuple[str, List[str]]] = [
    ("name",              [
        "name", "full_name", "full name", "fullname",
        "first_name", "first name", "fname",
        "contact_name", "contact name", "contactname",
        "partner_name", "partner name", "contact_person", "contact person",
        "lead_name", "lead name", "client_name", "client name",
        "applicant_name", "applicant name", "your_name", "your name",
        "customer_name", "customer name", "person_name", "person name",
        "owner_name", "owner name", "user_name", "username",
        "enter_your_name", "enter name",
    ]),
    ("phone",             [
        "phone", "mobile", "phone_number", "phone number",
        "contact_no", "contact no", "contact no.", "contactno", "contact_number", "contact number",
        "phone_no", "phone no", "phone no.", "phoneno",
        "mobile_no", "mobile no", "mobile no.", "mobileno", "mobile_number", "mobile number",
        "cell", "cell_no", "cell no", "tel", "telephone", "whatsapp", "whatsapp_no", "whatsapp number",
        "calling_number", "calling number", "primary phone", "primary contact",
        "number", "contact",
    ]),
    ("email",             ["email", "mail", "e_mail", "e-mail", "email_id", "email id", "email_address", "email address"]),
    ("city",              ["city", "location", "town", "district"]),
    ("state",             ["state", "province", "region"]),
    ("occupation",        ["occupation", "profession", "business", "current_role", "background"]),
    ("has_space",         ["has_space", "space", "commercial_space", "property", "space_available"]),
    ("investment_budget", ["investment_budget", "budget", "investment", "capital"]),
    ("source",            ["source", "lead_source", "campaign"]),
    ("notes",             ["notes", "remarks", "comment", "comments", "details", "reason"]),
]


# ── Role & Permission Helpers ──────────────────────────────────────────

def _is_admin(user: dict) -> bool:
    if not user:
        return False
    return (user.get("role") or "").lower() in ("admin", "super_admin")


def _is_dummy_account(user: dict) -> bool:
    if not user:
        return False
    return (user.get("email") or "").strip().lower() == "dummy@oll.co"


_ADDED_BY_SOURCE_RE = re.compile(r"\(Added by:\s*([^)]+)\)", re.IGNORECASE)
_WEBSITE_SOURCE_LABELS = {
    "franchise_landing": "Franchise Landing Form (Website)",
    "franchise_brochure": "Franchise Brochure Form (Website)",
    "growth_partner_page": "Become Partner Web Form",
    "website": "Public Website Form",
}
_GP_ONBOARDING_SOURCE_LABELS = {
    "direct_add": "GP Onboarding (Admin Direct Add)",
    "growth_partner_page": "GP Onboarding (Become Partner Form)",
    "social_media": "GP Onboarding (Social Media)",
    "referral": "GP Onboarding (Referral)",
    "website": "GP Onboarding (Website Form)",
}


def _phone_tail10(val: Any) -> str:
    digits = re.sub(r"\D", "", str(val or ""))
    return digits[-10:] if len(digits) >= 7 else digits


async def _enrich_added_by_for_dummy(leads: List[Dict[str, Any]]) -> None:
    """Populate `added_by_display` on franchise lead dicts (only called for dummy account)."""
    if not leads:
        return

    lead_ids = [str(ld.get("id") or "") for ld in leads if ld.get("id")]
    phone_tails = sorted({_phone_tail10(ld.get("phone")) for ld in leads if _phone_tail10(ld.get("phone"))})
    phone_regex = "|".join(re.escape(pt) for pt in phone_tails)

    id_or_phone_q: Dict[str, Any] = (
        {"$or": [{"id": {"$in": lead_ids}}, {"phone": {"$regex": phone_regex}}]}
        if phone_regex
        else {"id": {"$in": lead_ids}}
    )
    proj_gp = {
        "_id": 0, "id": 1, "phone": 1, "added_by": 1, "added_by_name": 1,
        "created_by": 1, "created_by_name": 1, "source": 1,
    }
    partner_docs, gp_docs, tc_docs = await asyncio.gather(
        db.partners.find(id_or_phone_q, proj_gp).to_list(max(len(lead_ids) * 4, 20)),
        db.growth_partners.find(id_or_phone_q, proj_gp).to_list(max(len(lead_ids) * 3, 20)),
        db.telecalling_contacts.find(
            {"id": {"$in": lead_ids}},
            {"_id": 0, "id": 1, "created_by": 1, "created_by_name": 1, "imported_by": 1, "imported_by_name": 1, "assigned_by": 1, "assigned_by_name": 1, "source": 1},
        ).to_list(len(lead_ids) or 1),
    )

    partner_by_id = {str(d.get("id") or ""): d for d in partner_docs if d.get("id")}
    gp_by_id = {str(d.get("id") or ""): d for d in gp_docs if d.get("id")}
    tc_by_id = {str(d.get("id") or ""): d for d in tc_docs if d.get("id")}

    siblings_by_phone: Dict[str, List[Dict[str, Any]]] = {}
    for d in (*gp_docs, *partner_docs):
        pt = _phone_tail10(d.get("phone"))
        if pt:
            siblings_by_phone.setdefault(pt, []).append(d)

    candidate_uids = set()
    for ld in leads:
        for k in ("added_by", "created_by", "franchise_manager_id"):
            val = str(ld.get(k) or "").strip()
            if val:
                candidate_uids.add(val)
    for d in (*partner_docs, *gp_docs, *tc_docs):
        for k in ("added_by", "created_by", "imported_by", "assigned_by"):
            val = str(d.get(k) or "").strip()
            if val:
                candidate_uids.add(val)

    user_name_map: Dict[str, str] = {}
    if candidate_uids:
        uid_list = list(candidate_uids)
        t_users, u_users = await asyncio.gather(
            db.team_users.find({"id": {"$in": uid_list}}, {"_id": 0, "id": 1, "name": 1, "email": 1}).to_list(len(uid_list)),
            db.users.find({"id": {"$in": uid_list}}, {"_id": 0, "id": 1, "name": 1, "email": 1}).to_list(len(uid_list)),
        )
        for u in (*u_users, *t_users):
            uid = str(u.get("id") or "").strip()
            nm = (u.get("name") or u.get("email") or "").strip()
            if uid and nm:
                user_name_map[uid] = nm

    def _first_user_name(doc: Optional[Dict[str, Any]], name_keys: Tuple[str, ...], id_keys: Tuple[str, ...]) -> str:
        if not doc:
            return ""
        for nk in name_keys:
            v = str(doc.get(nk) or "").strip()
            if v:
                return v
        for ik in id_keys:
            uid = str(doc.get(ik) or "").strip()
            if uid and uid in user_name_map:
                return user_name_map[uid]
        return ""

    for ld in leads:
        lid = str(ld.get("id") or "")
        pt = _phone_tail10(ld.get("phone"))
        src = str(ld.get("source") or "").strip()
        src_lower = src.lower()

        added_by = _first_user_name(
            ld,
            ("added_by_name", "created_by_name"),
            ("added_by", "created_by"),
        )

        if not added_by:
            added_by = _first_user_name(
                partner_by_id.get(lid),
                ("added_by_name", "created_by_name"),
                ("added_by", "created_by"),
            ) or _first_user_name(
                gp_by_id.get(lid),
                ("added_by_name", "created_by_name"),
                ("added_by", "created_by"),
            ) or _first_user_name(
                tc_by_id.get(lid),
                ("created_by_name", "imported_by_name", "added_by_name"),
                ("created_by", "imported_by"),
            )

        # Also check sibling partner / growth_partner records matched by phone number
        if not added_by and pt and pt in siblings_by_phone:
            for sib in siblings_by_phone[pt]:
                added_by = _first_user_name(
                    sib,
                    ("added_by_name", "created_by_name"),
                    ("added_by", "created_by"),
                )
                if not added_by:
                    sib_src = str(sib.get("source") or "").strip()
                    m_sib = _ADDED_BY_SOURCE_RE.search(sib_src)
                    if m_sib:
                        added_by = m_sib.group(1).strip()
                if added_by:
                    break

        if not added_by and src:
            m_src = _ADDED_BY_SOURCE_RE.search(src)
            if m_src:
                added_by = m_src.group(1).strip()

        if not added_by and src_lower in _WEBSITE_SOURCE_LABELS:
            added_by = _WEBSITE_SOURCE_LABELS[src_lower]

        if not added_by:
            fm_uid = str(ld.get("franchise_manager_id") or "").strip()
            if fm_uid and fm_uid in user_name_map:
                added_by = user_name_map[fm_uid]

        if not added_by:
            comments = ld.get("comments") or []
            if comments and isinstance(comments[0], dict):
                c0_user = str(comments[0].get("user_name") or "").strip()
                c0_text = str(comments[0].get("text") or "").strip().lower()
                if c0_user and c0_user.lower() != "system" and (
                    c0_text.startswith("lead created")
                    or c0_text.startswith("imported")
                    or not src_lower.startswith("franchise_")
                ):
                    added_by = c0_user

        if not added_by and src_lower not in _WEBSITE_SOURCE_LABELS:
            added_by = (
                str(ld.get("assigned_by_name") or "").strip()
                or _first_user_name(tc_by_id.get(lid), ("assigned_by_name",), ("assigned_by",))
            )

        if not added_by:
            if src_lower == "growth partner franchise":
                gp_label = ""
                if pt and pt in siblings_by_phone:
                    for sib in siblings_by_phone[pt]:
                        sib_src_l = str(sib.get("source") or "").strip().lower()
                        if sib_src_l in _GP_ONBOARDING_SOURCE_LABELS:
                            gp_label = _GP_ONBOARDING_SOURCE_LABELS[sib_src_l]
                            break
                        if sib_src_l and sib_src_l != "growth partner franchise":
                            gp_label = f"GP Onboarding ({sib.get('source')})"
                            break
                added_by = gp_label or "GP Onboarding (No Creator)"
            elif src:
                added_by = src
            else:
                added_by = "System"

        ld["added_by_display"] = added_by


def _has_full_franchise_access(user: dict) -> bool:
    """Admins or users explicitly granted `franchise_crm.full_access` see all
    Franchise CRM leads, stats, and tracksheet entries (not scoped to own leads)."""
    if _is_admin(user):
        return True
    perms = user.get("permissions") or []
    return "franchise_crm.full_access" in perms


def _is_gp_manager(user: dict) -> bool:
    if not user:
        return False
    role = (user.get("role") or "").lower()
    designation = (user.get("designation") or "").lower()
    role_id = str(user.get("role_id") or "")
    if role_id in (GP_MANAGER_ROLE_ID, "9891080a-1b08-4a84-a447-1fb34e58bf1b"):
        return True
    email = (user.get("email") or "").lower()
    if email in ("growth@oll.co", "parul.mittal1311@gmail.com", "info@skillba.org"):
        return True
    username = (user.get("username") or "").lower()
    if username == "komalmulay":
        return True
    name = (user.get("name") or "").lower()
    if "komal" in name and ("mulay" in name or "malay" in name):
        return True
    perms = user.get("permissions") or []
    if "franchise_crm" in perms:
        return True
    return (
        "growth_partner_manager" in role
        or "gp_manager" in role
        or "gp manager" in role
        or "growth partner manager" in role
        or "gp manager" in designation
        or "growth partner manager" in designation
        or any(k in role for k in ("franchise", "growth_partner", "center_partner", "partner"))
        or any(k in designation for k in ("franchise", "growth partner", "partner"))
        or (user.get("user_type") or "").lower() in ("franchise", "partner", "growth_partner")
    )


def _is_franchise_user(user: dict) -> bool:
    if not user:
        return False
    role = (user.get("role") or "").lower()
    designation = (user.get("designation") or "").lower()
    user_type = (user.get("user_type") or "").lower()
    perms = user.get("permissions") or []
    if "franchise_crm" in perms or "telecalling" in perms:
        return True
    if any(k in role for k in ("franchise", "growth_partner", "center_partner", "partner", "business_development_executive", "bde", "executive", "telecaller", "sales")):
        return True
    if any(k in designation for k in ("franchise", "growth partner", "partner", "business development", "bde", "executive", "telecaller")):
        return True
    if user_type in ("franchise", "partner", "growth_partner"):
        return True
    return False


def _is_manager(user: dict) -> bool:
    """Admin or GP Manager or any user with is_manager=True."""
    return _is_admin(user) or _is_gp_manager(user) or bool(user.get("is_manager"))


def _require_franchise_access(user: dict) -> None:
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    if not (_is_admin(user) or _is_gp_manager(user) or _is_franchise_user(user)):
        raise HTTPException(
            status_code=403,
            detail="Permission denied: access to Franchise CRM required"
        )
    return


def _require_manager(user: dict) -> None:
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    if not _is_manager(user):
        raise HTTPException(
            status_code=403,
            detail="Permission denied: only GP Managers and Admins can perform this action"
        )


async def _log_activity(
    lead_id: str,
    lead_name: str,
    lead_phone: str,
    user: dict,
    action: str,
    details: dict,
) -> None:
    now_dt = datetime.now(timezone.utc)
    activity_doc = {
        "id": str(uuid.uuid4()),
        "lead_id": lead_id,
        "lead_name": lead_name,
        "lead_phone": lead_phone,
        "user_id": str(user.get("id") or user.get("_id") or ""),
        "user_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "user_email": user.get("email") or "",
        "user_role": user.get("role") or "",
        "user_type": user.get("user_type") or "team_user",
        "action": action,
        "details": details,
        "day": now_dt.date().isoformat(),
        "timestamp": now_dt.isoformat(),
    }
    await db.franchise_crm_activities.insert_one(activity_doc)


async def _notify_support_center_queue(
    lead: dict,
    assignee_id: str,
    manager_user: dict,
    note: str = "",
    scheduled_call_at: Optional[str] = None,
    action_type: str = "call_assigned",
) -> Optional[dict]:
    """Notify the assigned person by adding a ticket into their Support Center queue (db.support_queries),
    creating an in-app notification, and sending a WhatsApp message.
    """
    if not assignee_id:
        return None

    try:
        # Lookup assignee details
        assignee = await db.team_users.find_one({"id": assignee_id}, {"_id": 0})
        if not assignee:
            assignee = await db.users.find_one({"id": assignee_id}, {"_id": 0})
        if not assignee:
            assignee = await db.admins.find_one({"id": assignee_id}, {"_id": 0})

        assignee_name = (
            (assignee.get("name") or assignee.get("email") or "Assigned Executive")
            if assignee
            else "Assigned Executive"
        )
        assignee_phone = assignee.get("phone", "") if assignee else ""
        assignee_email = assignee.get("email", "") if assignee else ""

        manager_name = manager_user.get("name") or manager_user.get("email", "GP Manager")
        manager_id = str(manager_user.get("id") or manager_user.get("_id") or "")

        lead_id = lead.get("id") or ""
        lead_name = lead.get("name") or lead.get("organization_name") or "Franchise Partner"
        lead_phone = lead.get("phone") or lead.get("contact_no") or ""
        lead_email = lead.get("email") or ""
        lead_city = lead.get("city") or lead.get("address") or ""
        offering = lead.get("offering_type") or lead.get("franchise_model") or "Franchise"

        ticket_number = await get_next_ticket_number()
        query_id = str(uuid.uuid4())
        now_iso = datetime.now(timezone.utc).isoformat()

        call_schedule_txt = f"\nScheduled Call: {scheduled_call_at}" if scheduled_call_at else ""
        note_txt = f"\nInstructions: {note}" if note else ""

        if action_type == "call_scheduled":
            subject = f"Franchise Call Scheduled: {lead_name}"
            msg_headline = f"Call scheduled for Franchise lead '{lead_name}'"
        else:
            subject = f"Franchise Call Assigned: {lead_name}"
            msg_headline = f"New Franchise call assigned to you for '{lead_name}'"

        message = (
            f"{msg_headline}\n"
            f"Contact Person: {lead_name}\n"
            f"Phone: {lead_phone}\n"
            f"Email: {lead_email or 'N/A'}\n"
            f"City: {lead_city or 'N/A'}\n"
            f"Offering / Model: {offering}\n"
            f"Assigned By: {manager_name}"
            f"{call_schedule_txt}"
            f"{note_txt}"
        ).strip()

        viewers = [assignee_id]
        if manager_id and manager_id != assignee_id:
            viewers.append(manager_id)

        doc = {
            "id": query_id,
            "ticket_number": ticket_number,
            "name": lead_name,
            "phone": lead_phone,
            "email": lead_email,
            "subject": subject,
            "query_type": "partnership",
            "category": "Franchise Call",
            "category_label": "Franchise Call Assignment",
            "subcategory_label": "Call Assignment",
            "related_to": "Franchise Call Assignment",
            "inquiry_type": "growth_partner",
            "message": message,
            "query_details": message,
            "details": message,
            "priority": "high",
            "status": "open",
            "source": "franchise_crm",
            "created_by": manager_id,
            "created_by_name": manager_name,
            "assigned_to": assignee_id,
            "assigned_to_name": assignee_name,
            "assigned_to_email": assignee_email,
            "viewers": viewers,
            "franchise_lead_id": lead_id,
            "created_at": now_iso,
            "updated_at": now_iso,
            "comments": [
                {
                    "id": str(uuid.uuid4()),
                    "user_name": manager_name,
                    "text": f"Franchise call assigned to {assignee_name} via Franchise CRM.{note_txt}",
                    "created_at": now_iso,
                }
            ],
        }

        await db.support_queries.insert_one(doc)
        logger.info(f"Created support center query {query_id} (ticket #{ticket_number}) for assignee {assignee_name}")

        # In-app notification for the bell icon
        try:
            await create_notification(
                user_id=assignee_id,
                type_="call_assigned",
                title="New Franchise Call Assigned",
                message=f"You have been assigned a call for Franchise lead: {lead_name}",
                actor_id=manager_id,
                cta_path="/admin/support",
            )
        except Exception as notif_err:
            logger.warning(f"Could not emit in-app notification: {notif_err}")

        # WhatsApp + Email notification to assignee
        if assignee and (assignee_phone or assignee.get("email")):
            try:
                ticket_data = {
                    "id": query_id,
                    "ticket_number": doc.get("ticket_number"),
                    "subject": subject,
                    "query_type": "franchise_call",
                    "priority": "HIGH",
                    "school_name": lead_name,
                    "contact_name": lead_name,
                    "phone": doc.get("phone", ""),
                    "email": doc.get("email", ""),
                    "message": doc.get("message", ""),
                }
                await send_support_ticket_notification(ticket_data, assignee)
            except Exception as notif_dispatch_err:
                logger.warning(f"Could not dispatch ticket WhatsApp/Email notification: {notif_dispatch_err}")

        return doc
    except Exception as e:
        logger.error(f"Failed to notify support center queue for franchise call: {e}")
        return None


def _norm_phone(p: str) -> str:
    return re.sub(r"\D", "", str(p or ""))[-10:]


async def _sync_to_telecalling(lead_doc: dict) -> None:
    """Sync a franchise lead to telecalling_contacts."""
    try:
        raw_phone = str(lead_doc.get("phone") or "").strip()
        norm = _norm_phone(raw_phone)
        if not norm or len(norm) < 7:
            return

        now_iso = datetime.now(timezone.utc).isoformat()
        update_fields: Dict[str, Any] = {
            "name":                 lead_doc.get("name") or "",
            "phone":                raw_phone,
            "email":                lead_doc.get("email") or "",
            "city":                 lead_doc.get("city") or "",
            "role":                 lead_doc.get("occupation") or "Franchise Lead",
            "assigned_to":          lead_doc.get("assigned_to") or None,
            "assigned_to_name":     lead_doc.get("assigned_to_name") or None,
            "assigned_by":          lead_doc.get("assigned_by") or "",
            "assigned_by_name":     lead_doc.get("assigned_by_name") or "",
            "franchise_manager_id": lead_doc.get("assigned_by") or lead_doc.get("franchise_manager_id") or "",
            "franchise_lead_id":    lead_doc.get("id") or "",
            "call_type":            "franchise",
            "notes":                lead_doc.get("notes") or lead_doc.get("details") or "",
            "updated_at":           now_iso,
        }

        # Map franchise status + demo/followup flags to telecalling status
        f_st = (lead_doc.get("status") or "").lower()
        d_st = (lead_doc.get("demo_status") or "").lower()
        fu_st = (lead_doc.get("followup_status") or "").lower()

        if f_st in ("won", "converted", "active"):
            update_fields["status"] = "converted"
            update_fields["lead_interested"] = "yes"
            update_fields["demo_status"] = "completed"
            update_fields["followup_status"] = "completed"
        elif f_st in ("lost", "lost_lead", "not_interested"):
            update_fields["status"] = "lost"
            update_fields["lead_interested"] = "no"
        elif f_st in ("demo_completed", "demo_done", "meeting_done"):
            update_fields["status"] = "demo_done"
            update_fields["lead_interested"] = "yes"
            update_fields["demo_status"] = "completed"
        elif f_st == "followup_done":
            update_fields["status"] = "followup_done"
            update_fields["lead_interested"] = "yes"
            update_fields["followup_status"] = "completed"
        elif f_st == "demo_scheduled":
            update_fields["status"] = "demo_scheduled"
            update_fields["lead_interested"] = "yes"
            update_fields["demo_status"] = "scheduled"
        elif f_st == "interested":
            update_fields["status"] = "interested"
            update_fields["lead_interested"] = "yes"
        elif f_st in ("follow_up", "followup"):
            update_fields["status"] = "followup_done" if fu_st == "completed" else ("demo_done" if d_st == "completed" and not lead_doc.get("next_followup_at") else "follow_up")
            update_fields["lead_interested"] = "yes"
        elif f_st == "no_answer":
            update_fields["status"] = "no_answer"

        demo_at_val = lead_doc.get("scheduled_demo_at") or lead_doc.get("scheduled_call_at") or (lead_doc.get("last_demo_at") if d_st == "completed" else None)
        if demo_at_val:
            update_fields["meeting_at"] = demo_at_val
            demo_t = lead_doc.get("demo_mode") or lead_doc.get("demo_type") or ""
            update_fields["meeting_mode"] = "online" if demo_t in ("online", "online_meet") else "offline"
            if lead_doc.get("demo_link"):
                update_fields["meeting_link"] = lead_doc.get("demo_link")
        else:
            update_fields["meeting_at"] = None
        if d_st:
            update_fields["demo_status"] = d_st

        fu_at_val = lead_doc.get("next_followup_at") or (lead_doc.get("last_followup_at") if fu_st == "completed" else None)
        update_fields["followup_at"] = fu_at_val or None
        if fu_st:
            update_fields["followup_status"] = fu_st
        if lead_doc.get("call_status") in ("completed", "done", "interested"):
            update_fields["call_picked"] = "yes"
        elif lead_doc.get("call_status") == "no_answer":
            update_fields["call_picked"] = "no"

        existing = await db.telecalling_contacts.find_one({
            "$or": [
                {"phone": {"$regex": norm + "$"}},
                {"id": lead_doc.get("id")},
            ]
        })

        if existing:
            if lead_doc.get("_sync_created_at") and lead_doc.get("created_at"):
                update_fields["created_at"] = lead_doc["created_at"]
            await db.telecalling_contacts.update_one(
                {"_id": existing["_id"]},
                {"$set": update_fields}
            )
        else:
            new_contact = {
                "id":                  lead_doc.get("id") or str(uuid.uuid4()),
                "source":              lead_doc.get("source") or "Franchise CRM",
                "status":              lead_doc.get("status") or "new",
                "call_picked":          None,
                "lead_interested":      None,
                "products_interested":  ["Franchise Center", "Growth Partner"],
                "batch_name":          "Franchise Leads",
                "created_at":          lead_doc.get("created_at") or now_iso,
                **update_fields,
            }
            await db.telecalling_contacts.insert_one(new_contact)
    except Exception as exc:
        logger.warning("Error syncing franchise lead to telecalling: %s", exc)


_LAST_FRANCHISE_SYNC_TS: float = 0.0
_FRANCHISE_SYNC_TTL_SECONDS: float = 300.0  # Sync at most once every 5 minutes unless forced
_FRANCHISE_SYNC_RUNNING: bool = False


async def _sync_growth_partners_franchise_leads(force: bool = False) -> None:
    """Sync partners & telecalling franchise contacts into franchise_leads collection.
    Uses single-pass in-memory deduplication + bulk insert and a 5-minute TTL so
    GET /franchise-crm/leads never suffers from N+1 MongoDB round-trips.
    """
    global _LAST_FRANCHISE_SYNC_TS, _FRANCHISE_SYNC_RUNNING
    now_mono = time.monotonic()
    if _FRANCHISE_SYNC_RUNNING:
        return
    if not force and _LAST_FRANCHISE_SYNC_TS and (now_mono - _LAST_FRANCHISE_SYNC_TS) < _FRANCHISE_SYNC_TTL_SECONDS:
        return

    _FRANCHISE_SYNC_RUNNING = True
    try:
        # Fetch existing lead IDs/phones + candidate partners + telecalling franchise contacts in parallel
        existing_docs, partner_items, tc_franchise = await asyncio.gather(
            db.franchise_leads.find({}, {"_id": 0, "id": 1, "phone": 1}).to_list(5000),
            db.partners.find({}, {"_id": 0}).to_list(200),
            db.telecalling_contacts.find({"call_type": "franchise"}, {"_id": 0}).to_list(200),
        )

        existing_ids = {d.get("id") for d in existing_docs if d.get("id")}
        existing_phones = {
            _norm_phone(str(d.get("phone") or ""))
            for d in existing_docs
            if d.get("phone")
        }
        existing_phones.discard("")

        skip_phones = {"8645177177", "0987654321", "9876543214", "1234567890"}
        skip_names = ("tester", "qwerty", "dummy", "test lead")
        to_insert: List[dict] = []

        for p in partner_items:
            name_lower = (p.get("name") or "").strip().lower()
            if any(t in name_lower for t in skip_names):
                continue
            raw_phone = str(p.get("phone") or "")
            norm = _norm_phone(raw_phone)
            if not norm or len(norm) < 7 or norm in skip_phones:
                continue
            pid = p.get("id")
            if (pid and pid in existing_ids) or norm in existing_phones:
                continue

            now_iso = p.get("created_at") or datetime.now(timezone.utc).isoformat()
            lead_id = pid or str(uuid.uuid4())
            existing_ids.add(lead_id)
            existing_phones.add(norm)
            to_insert.append({
                "id": lead_id,
                "name": p.get("name") or "Franchise Lead",
                "phone": raw_phone,
                "email": p.get("email") or "",
                "city": p.get("city") or "",
                "state": p.get("state") or "",
                "occupation": p.get("occupation") or p.get("category") or "",
                "has_space": p.get("has_space") or "looking",
                "investment_budget": p.get("investment_budget") or "₹2,50,000",
                "source": p.get("source") or "Growth Partner Franchise",
                "details": p.get("details") or p.get("notes") or "",
                "notes": p.get("notes") or "",
                "status": "converted" if p.get("status") == "approved" else "new",
                "assigned_to": p.get("assigned_to") or "",
                "assigned_to_name": p.get("assigned_to_name") or "",
                "assigned_to_email": "",
                "assigned_to_role": "",
                "assigned_by": "",
                "assigned_by_name": "",
                "added_by": p.get("added_by") or p.get("created_by") or "",
                "added_by_name": p.get("added_by_name") or p.get("created_by_name") or "",
                "created_by": p.get("created_by") or p.get("added_by") or "",
                "created_by_name": p.get("created_by_name") or p.get("added_by_name") or "",
                "assigned_at": p.get("created_at") or now_iso,
                "call_status": "none",
                "scheduled_call_at": None,
                "call_notes": "",
                "calls_count": 0,
                "last_call_at": None,
                "demo_status": "none",
                "scheduled_demo_at": None,
                "demo_type": "online_meet",
                "demo_link": "",
                "demo_notes": "",
                "demos_count": 0,
                "last_demo_at": None,
                "followup_status": "none",
                "next_followup_at": None,
                "followup_notes": "",
                "followups_count": 0,
                "comments": [],
                "created_at": now_iso,
                "updated_at": now_iso,
            })

        for tc in tc_franchise:
            name_lower = (tc.get("name") or "").strip().lower()
            if any(t in name_lower for t in skip_names):
                continue
            raw_phone = str(tc.get("phone") or "")
            norm = _norm_phone(raw_phone)
            if not norm or len(norm) < 7 or norm in skip_phones:
                continue
            tc_id = tc.get("id")
            if (tc_id and tc_id in existing_ids) or norm in existing_phones:
                continue

            now_iso = tc.get("created_at") or datetime.now(timezone.utc).isoformat()
            lead_id = tc_id or str(uuid.uuid4())
            existing_ids.add(lead_id)
            existing_phones.add(norm)
            to_insert.append({
                "id": lead_id,
                "name": tc.get("name") or "Franchise Lead",
                "phone": raw_phone,
                "email": tc.get("email") or "",
                "city": tc.get("city") or "",
                "state": "",
                "occupation": tc.get("role") or "",
                "has_space": "looking",
                "investment_budget": "₹2,50,000",
                "source": tc.get("source") or "Franchise Leads",
                "details": tc.get("notes") or "",
                "notes": tc.get("notes") or "",
                "status": tc.get("status") or "new",
                "assigned_to": tc.get("assigned_to") or "",
                "assigned_to_name": tc.get("assigned_to_name") or "",
                "assigned_to_email": "",
                "assigned_to_role": "",
                "assigned_by": "",
                "assigned_by_name": "",
                "added_by": tc.get("created_by") or tc.get("imported_by") or tc.get("added_by") or "",
                "added_by_name": tc.get("created_by_name") or tc.get("imported_by_name") or tc.get("added_by_name") or "",
                "created_by": tc.get("created_by") or tc.get("imported_by") or tc.get("added_by") or "",
                "created_by_name": tc.get("created_by_name") or tc.get("imported_by_name") or tc.get("added_by_name") or "",
                "assigned_at": tc.get("created_at") or now_iso,
                "call_status": "completed" if tc.get("call_picked") == "yes" else "none",
                "scheduled_call_at": None,
                "call_notes": "",
                "calls_count": 1 if tc.get("call_picked") else 0,
                "last_call_at": None,
                "demo_status": "scheduled" if tc.get("meeting_at") else "none",
                "scheduled_demo_at": tc.get("meeting_at"),
                "demo_type": "online_meet",
                "demo_link": "",
                "demo_notes": "",
                "demos_count": 1 if tc.get("meeting_at") else 0,
                "last_demo_at": None,
                "followup_status": "scheduled" if tc.get("followup_at") else "none",
                "next_followup_at": tc.get("followup_at"),
                "followup_notes": "",
                "followups_count": 1 if tc.get("followup_at") else 0,
                "comments": [],
                "created_at": now_iso,
                "updated_at": now_iso,
            })

        if to_insert:
            await db.franchise_leads.insert_many(to_insert, ordered=False)

        _LAST_FRANCHISE_SYNC_TS = time.monotonic()
    except Exception as exc:
        logger.warning("Error syncing growth_partners/telecalling to franchise_leads: %s", exc)
    finally:
        _FRANCHISE_SYNC_RUNNING = False


# ── Pydantic Request Models ──────────────────────────────────────────

class FranchiseLeadCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: str = Field(..., min_length=5, max_length=35)
    email: Optional[str] = ""
    city: Optional[str] = ""
    state: Optional[str] = ""
    occupation: Optional[str] = ""
    has_space: Optional[str] = "looking"
    investment_budget: Optional[str] = "₹2.5 Lakhs"
    source: Optional[str] = "manual"
    details: Optional[str] = ""
    assigned_to: Optional[str] = ""
    proposal_amount: Optional[str] = None
    demo_session_scheduled: Optional[bool] = False
    scheduled_demo_at: Optional[str] = None
    demo_type: Optional[str] = "online_meet"
    demo_link: Optional[str] = ""
    demo_notes: Optional[str] = ""
    followup_scheduled: Optional[bool] = False
    next_followup_at: Optional[str] = None
    followup_notes: Optional[str] = ""


class FranchiseLeadUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    occupation: Optional[str] = None
    has_space: Optional[str] = None
    investment_budget: Optional[str] = None
    source: Optional[str] = None
    details: Optional[str] = None
    proposal_amount: Optional[str] = None
    notes: Optional[str] = None
    status: Optional[str] = None
    demo_session_scheduled: Optional[bool] = None
    scheduled_demo_at: Optional[str] = None
    demo_type: Optional[str] = None
    demo_link: Optional[str] = None
    demo_status: Optional[str] = None
    demo_notes: Optional[str] = None
    followup_scheduled: Optional[bool] = None
    next_followup_at: Optional[str] = None
    followup_notes: Optional[str] = None
    followup_status: Optional[str] = None
    call_picked: Optional[str] = None
    lead_interested: Optional[str] = None
    assigned_to: Optional[str] = None


class AssignLeadRequest(BaseModel):
    assigned_to: str
    assignment_note: Optional[str] = ""
    notes: Optional[str] = ""


class BulkAssignRequest(BaseModel):
    lead_ids: List[str]
    assigned_to: str
    assignment_note: Optional[str] = ""
    notes: Optional[str] = ""


class ScheduleCallRequest(BaseModel):
    scheduled_call_at: str
    call_purpose: Optional[str] = "Franchise Presentation & Discovery"
    notes: Optional[str] = ""
    assigned_to: Optional[str] = None


class LogCallRequest(BaseModel):
    call_status: str  # completed, no_answer, rescheduled, cancelled
    call_notes: str
    duration_minutes: Optional[int] = 5
    next_action: Optional[str] = None  # None, schedule_demo, schedule_followup
    scheduled_at: Optional[str] = None


class ScheduleDemoRequest(BaseModel):
    scheduled_demo_at: str
    demo_type: Optional[str] = "online_meet"  # online_meet, in_person_center, presentation
    demo_link: Optional[str] = ""
    demo_notes: Optional[str] = ""
    assigned_to: Optional[str] = None


class LogDemoRequest(BaseModel):
    demo_status: str  # completed, no_show, rescheduled, cancelled
    demo_notes: str
    interest_level: Optional[str] = "medium"  # high, medium, low


class ScheduleFollowupRequest(BaseModel):
    next_followup_at: str
    followup_notes: str


class CompleteFollowupRequest(BaseModel):
    notes: str
    status: Optional[str] = "completed"


class AddCommentRequest(BaseModel):
    text: str


class UpdateStatusRequest(BaseModel):
    status: str
    notes: Optional[str] = ""
    lost_reason: Optional[str] = None


class RaiseTicketRequest(BaseModel):
    subject: str
    description: str
    priority: Optional[str] = "medium"
    related_to: Optional[str] = "franchise_crm"


# ── Sample Excel Template ───────────────────────────────────────────────

@router.get("/sample-template.xlsx")
async def download_franchise_sample_template(user: dict = Depends(get_current_user)):
    _require_franchise_access(user)
    wb = Workbook()
    ws = wb.active
    ws.title = "Franchise Leads"
    headers = [k for k, _ in FRANCHISE_XLSX_COLUMNS]
    ws.append(headers)
    ws.append([
        "Anand Verma", "9876543210", "anand.verma@gmail.com", "Pune", "Maharashtra",
        "EdTech Entrepreneur", "looking", "₹2.5 Lakhs", "Direct Referral", "Interested in STEM Learning Center"
    ])
    ws.append([
        "Sunita Patel", "9123456780", "sunita.p@outlook.com", "Ahmedabad", "Gujarat",
        "School Director", "yes", "₹5 Lakhs", "Franchise Expo", "Has 1200 sq ft commercial space ready"
    ])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="franchise-leads-template.xlsx"'},
    )


# ── Bulk Import Excel ───────────────────────────────────────────────────

@router.post("/import-excel")
@router.post("/import-excel/")
async def import_franchise_excel(
    file:          UploadFile = File(...),
    assign_mode:   str = Form("unassigned"),   # 'unassigned' | 'single' | 'auto'
    assigned_to:   Optional[str] = Form(None),
    auto_pool:     str = Form(""),             # comma-separated user_ids
    batch_name:    Optional[str] = Form(None),
    user: dict = Depends(get_current_user),
):
    _require_franchise_access(user)
    contents = await file.read()
    filename = file.filename or ""

    # 1. Parse spreadsheet rows (supports .xlsx, .csv, and multi-sheet workbooks)
    rows: List[Tuple[Any, ...]] = []
    if contents.startswith(b"PK\x03\x04") or filename.lower().endswith(".xlsx"):
        try:
            wb = load_workbook(io.BytesIO(contents), read_only=True, data_only=True)
            for ws in wb.worksheets:
                ws_rows = [row for row in ws.iter_rows(values_only=True) if row and any(c is not None and str(c).strip() for c in row)]
                if len(ws_rows) > len(rows):
                    rows = ws_rows
        except Exception as e:
            logger.warning("Could not parse as xlsx, will try csv: %s", e)

    if not rows:
        for enc in ("utf-8-sig", "utf-8", "latin-1", "cp1252"):
            try:
                text = contents.decode(enc)
                sample = text[:4096]
                delim = ","
                if "\t" in sample and sample.count("\t") > sample.count(","):
                    delim = "\t"
                elif ";" in sample and sample.count(";") > sample.count(","):
                    delim = ";"
                reader = csv.reader(io.StringIO(text), delimiter=delim)
                rows = [tuple(r) for r in reader if r and any(str(c).strip() for c in r)]
                if rows:
                    break
            except Exception:
                continue

    if not rows:
        raise HTTPException(status_code=400, detail="Empty spreadsheet or unreadable format")

    # 2. Dynamic header row detection (handles title rows, banners, empty rows at top)
    def _is_phone_like(val: Any) -> bool:
        if val is None:
            return False
        digits = re.sub(r"[^\d]", "", str(val))
        return 7 <= len(digits) <= 15

    def _clean_str(s: Any) -> str:
        return re.sub(r"[^a-z0-9]", "", str(s or "").lower())

    phone_kws = (
        "phone", "mobile", "contact", "number", "whatsapp", "cell", "calling",
        "phno", "mobno", "phoneno", "mobileno", "contactno", "contactnumber",
        "mobilenumber", "tele", "tel", "ph", "mob", "wa", "wano"
    )
    alt_kws = ("alt", "alternate", "secondary", "other", "landline", "phone2", "mobile2", "contact2", "emergency")

    best_header_idx = 0
    max_header_score = -1

    for r_i in range(min(15, len(rows))):
        r_cells = rows[r_i]
        if not r_cells:
            continue
        non_empty = [c for c in r_cells if c is not None and str(c).strip()]
        if len(non_empty) < 1:
            continue
        score = 0
        has_phone = False
        for cell in non_empty:
            cl = _clean_str(cell)
            if not cl:
                continue
            if any(ak in cl for ak in alt_kws):
                score += 1
                continue
            if cl in phone_kws or any(pk in cl for pk in ("phone", "mobile", "contact", "number", "whatsapp", "calling")):
                has_phone = True
                score += 10
            elif any(k in cl for k in ("name", "partner", "email", "city", "state", "occupation", "space", "budget", "source", "notes")):
                score += 3
        if has_phone:
            score += 15
        if score > max_header_score:
            max_header_score = score
            best_header_idx = r_i

    header_labels_raw = [str(h or "").strip() for h in rows[best_header_idx]]
    headers = [h.lower() for h in header_labels_raw]
    clean_headers = [_clean_str(h) for h in header_labels_raw]
    data_rows = rows[best_header_idx + 1:]

    # 3. Column matching (Aliases + Content-Aware Disambiguation + Fallbacks)
    def _col_phone_ratio(c_i: int) -> Tuple[float, int]:
        if c_i is None or not data_rows:
            return 0.0, 0
        hits = 0
        total = 0
        for dr in data_rows[:35]:
            if c_i >= len(dr):
                continue
            val = dr[c_i]
            if val is not None and str(val).strip():
                total += 1
                if _is_phone_like(val):
                    hits += 1
        return (hits / total if total else 0.0), total

    def _find_phone_col() -> Optional[int]:
        aliases = dict(FRANCHISE_XLSX_COLUMNS).get("phone", [])
        ambiguous = {"contact", "number"}
        candidates: List[int] = []
        for al in aliases:
            al_l = al.lower().strip()
            for i, h in enumerate(headers):
                if h == al_l and i not in candidates:
                    candidates.append(i)
        for al in aliases:
            al_clean = _clean_str(al)
            if not al_clean:
                continue
            for i, ch in enumerate(clean_headers):
                if ch == al_clean and i not in candidates:
                    candidates.append(i)
        for i, ch in enumerate(clean_headers):
            if not ch or i in candidates or any(ak in ch for ak in alt_kws):
                continue
            if ch in phone_kws or any(pk in ch for pk in ("phone", "mobile", "contact", "number", "whatsapp", "calling")) or ch.startswith("ph") or ch.startswith("mob"):
                candidates.append(i)

        # If data rows are available, prefer a candidate whose values actually look like phone numbers.
        if data_rows and candidates:
            for c_i in candidates:
                ratio, non_empty = _col_phone_ratio(c_i)
                if non_empty == 0 or ratio >= 0.35:
                    return c_i
        for c_i in candidates:
            ch = clean_headers[c_i] if c_i < len(clean_headers) else ""
            if ch not in ambiguous:
                return c_i
        return candidates[0] if candidates else None

    phone_col = _find_phone_col()

    def col_idx(canonical_key: str) -> Optional[int]:
        if canonical_key == "phone":
            return phone_col
        aliases = dict(FRANCHISE_XLSX_COLUMNS).get(canonical_key, [])
        # 1. Exact lower-case match
        for al in aliases:
            al_l = al.lower().strip()
            if al_l in headers:
                c_i = headers.index(al_l)
                if c_i != phone_col:
                    return c_i
        # 2. Normalized alphanumeric match (removes spaces, dots, hyphens, etc.)
        for al in aliases:
            al_clean = _clean_str(al)
            if al_clean and al_clean in clean_headers:
                c_i = clean_headers.index(al_clean)
                if c_i != phone_col:
                    return c_i
        # 3. Fallback for name: recognize Contact / Partner / Lead / Lab / Client headers when not phone-like
        if canonical_key == "name":
            excluded_name_kws = ("campaign", "adset", "adname", "ad_", "form", "page", "batch", "sheet", "platform", "company", "school", "org", "city", "state", "source", "file")
            for i, ch in enumerate(clean_headers):
                if not ch or i == phone_col:
                    continue
                raw_l = headers[i] if i < len(headers) else ch
                if any(ex in ch or ex in raw_l for ex in excluded_name_kws) or ch == "ad":
                    continue
                ratio, non_empty = _col_phone_ratio(i)
                if non_empty > 0 and ratio >= 0.35:
                    continue
                if "name" in ch or ch in ("contact", "applicant", "person", "partner", "lead", "client", "firstname", "lab", "center", "centre", "institute"):
                    return i
        return None

    idx = {k: col_idx(k) for k, _ in FRANCHISE_XLSX_COLUMNS}

    # Optional separate first_name / last_name columns (Meta Lead Ads / Forms)
    idx_first = None
    idx_last = None
    for i, ch in enumerate(clean_headers):
        if i == phone_col:
            continue
        if ch in ("firstname", "fname", "first") or ("first" in ch and "name" in ch):
            idx_first = i
        elif ch in ("lastname", "lname", "surname") or ("last" in ch and "name" in ch):
            idx_last = i

    # 4. Content Inspection Fallback for phone: if header wasn't matched, check cell data!
    if idx.get("phone") is None and data_rows:
        col_phone_scores: Dict[int, float] = {}
        for c_i in range(len(header_labels_raw)):
            ratio, non_empty = _col_phone_ratio(c_i)
            if non_empty > 0 and ratio >= 0.35:
                col_phone_scores[c_i] = ratio
        if col_phone_scores:
            idx["phone"] = max(col_phone_scores, key=col_phone_scores.get)
            phone_col = idx["phone"]

    if idx["phone"] is None:
        raise HTTPException(status_code=400, detail="Missing required 'phone' column in spreadsheet")

    # 4b. Content Inspection Fallback for name: if no header matched, infer the best human-name column
    if idx.get("name") is None and idx_first is None and data_rows:
        mapped_cols = {c for c in idx.values() if c is not None}
        best_name_col = None
        best_name_score = 0.0
        for c_i in range(len(header_labels_raw)):
            if c_i in mapped_cols:
                continue
            ch = clean_headers[c_i] if c_i < len(clean_headers) else ""
            if any(skip in ch for skip in ("id", "date", "time", "created", "campaign", "adset", "ad", "form", "platform", "status", "budget", "space", "source")):
                continue
            name_hits = 0
            non_empty = 0
            for dr in data_rows[:35]:
                if c_i >= len(dr):
                    continue
                v = str(dr[c_i] or "").strip()
                if not v:
                    continue
                non_empty += 1
                if (
                    "@" not in v
                    and "http" not in v.lower()
                    and not _is_phone_like(v)
                    and not re.match(r"^(?:l|ag|ad|f|p):|\d{4}-\d{2}-\d{2}", v, re.I)
                    and 2 <= len(v) <= 60
                    and re.search(r"[A-Za-z]{2,}", v)
                    and sum(c.isdigit() for c in v) <= 6
                ):
                    name_hits += 1
            if non_empty > 0:
                score = name_hits / non_empty
                if score >= 0.6 and score > best_name_score:
                    best_name_score = score
                    best_name_col = c_i
        if best_name_col is not None:
            idx["name"] = best_name_col

    # Build assignee pool
    pool_ids = [p.strip() for p in (auto_pool or "").split(",") if p.strip()]
    pool_users = []
    if assign_mode == "auto" and pool_ids:
        pool_users = await db.users.find(
            {"id": {"$in": pool_ids}}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1}
        ).to_list(200)
        if not pool_users:
            pool_users = await db.team_users.find(
                {"id": {"$in": pool_ids}}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1}
            ).to_list(200)

    single_user = None
    if assign_mode == "single" and assigned_to:
        single_user = await db.users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1})
        if not single_user:
            single_user = await db.team_users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1})

    default_batch_name = (batch_name or "").strip() or (file.filename or "").rsplit(".", 1)[0].strip() or "Franchise Excel Import"

    # Duplicate check on phone (and auto-repair placeholder names like "Partner 6668" on re-upload)
    existing_by_phone: Dict[str, dict] = {}
    existing_docs = await db.franchise_leads.find(
        {}, {"_id": 0, "id": 1, "name": 1, "phone": 1, "email": 1, "city": 1, "state": 1, "occupation": 1, "batch_name": 1}
    ).to_list(10000)
    for ed in existing_docs:
        norm = _norm_phone(ed.get("phone"))
        if norm and norm not in existing_by_phone:
            existing_by_phone[norm] = ed

    seen_now: set[str] = set()
    inserted = 0
    updated = 0
    duplicates = 0
    skipped = 0
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    leads_to_insert = []

    for row_idx, r in enumerate(data_rows):
        row_created_iso = (now_dt - timedelta(milliseconds=row_idx * 50)).strftime("%Y-%m-%dT%H:%M:%S.%f+00:00")
        if not r:
            skipped += 1
            continue
        raw_phone = str(r[idx["phone"]] or "").strip()
        # Strip Meta Lead Ads "p:" prefix (e.g. "p:+919878886668" -> "+919878886668")
        raw_phone = re.sub(r"^(?:p|ph|phone|mob|mobile)\s*:\s*", "", raw_phone, flags=re.I).strip()
        norm = _norm_phone(raw_phone)
        if not norm or len(norm) < 7:
            skipped += 1
            continue

        def _val(k: str) -> str:
            i = idx.get(k)
            if i is None or i >= len(r):
                return ""
            return str(r[i] or "").strip()

        def _extract_name() -> str:
            primary = _val("name")
            if primary:
                if idx_last is not None and idx_first == idx.get("name") and idx_last < len(r):
                    last_part = str(r[idx_last] or "").strip()
                    if last_part and last_part.lower() not in primary.lower():
                        return f"{primary} {last_part}".strip()
                return primary
            parts = []
            if idx_first is not None and idx_first < len(r) and str(r[idx_first] or "").strip():
                parts.append(str(r[idx_first]).strip())
            if idx_last is not None and idx_last < len(r) and str(r[idx_last] or "").strip():
                parts.append(str(r[idx_last]).strip())
            return " ".join(parts).strip()

        parsed_name = _extract_name()

        if norm in seen_now:
            duplicates += 1
            continue
        seen_now.add(norm)

        if norm in existing_by_phone:
            ex = existing_by_phone[norm]
            ex_name = str(ex.get("name") or "").strip()
            ex_phone = str(ex.get("phone") or "").strip()
            patch_fields: Dict[str, Any] = {}
            is_fallback_name = not ex_name or bool(re.match(r"^Partner \d{4}$", ex_name))
            if parsed_name and is_fallback_name:
                patch_fields["name"] = parsed_name
            if raw_phone and ex_phone.lower().startswith("p:"):
                patch_fields["phone"] = raw_phone
            for fld in ("email", "city", "state", "occupation"):
                if not ex.get(fld) and _val(fld):
                    patch_fields[fld] = _val(fld)
            if patch_fields:
                patch_fields["created_at"] = row_created_iso
                patch_fields["import_row_index"] = row_idx
                patch_fields["updated_at"] = now_iso
                await db.franchise_leads.update_one({"id": ex["id"]}, {"$set": patch_fields})
                refreshed = await db.franchise_leads.find_one({"id": ex["id"]}, {"_id": 0})
                if refreshed:
                    refreshed["_sync_created_at"] = True
                    await _sync_to_telecalling(refreshed)
                updated += 1
            elif ex.get("batch_name") == default_batch_name:
                # Re-uploading same batch also restores exact Excel row order
                await db.franchise_leads.update_one(
                    {"id": ex["id"]},
                    {"$set": {"created_at": row_created_iso, "import_row_index": row_idx, "updated_at": now_iso}},
                )
                refreshed = await db.franchise_leads.find_one({"id": ex["id"]}, {"_id": 0})
                if refreshed:
                    refreshed["_sync_created_at"] = True
                    await _sync_to_telecalling(refreshed)
                updated += 1
            else:
                duplicates += 1
            continue

        assignee = None
        if assign_mode == "single" and single_user:
            assignee = single_user
        elif assign_mode == "auto" and pool_users:
            assignee = pool_users[inserted % len(pool_users)]

        contact_name = parsed_name or f"Partner {norm[-4:]}"
        lead_id = str(uuid.uuid4())
        doc = {
            "id":                     lead_id,
            "name":                   contact_name,
            "phone":                  raw_phone,
            "email":                  _val("email"),
            "city":                   _val("city") or "India",
            "state":                  _val("state"),
            "occupation":             _val("occupation"),
            "has_space":              _val("has_space") or "looking",
            "investment_budget":      _val("investment_budget") or "₹2.5 Lakhs",
            "source":                 _val("source") or default_batch_name,
            "details":                _val("notes"),
            "notes":                  _val("notes"),
            "status":                 "new",
            "assigned_to":            assignee["id"] if assignee else "",
            "assigned_to_name":       assignee.get("name") or assignee.get("email") if assignee else "",
            "assigned_to_email":      assignee.get("email") or "" if assignee else "",
            "assigned_to_role":       assignee.get("role") or "" if assignee else "",
            "assigned_by":            str(user.get("id") or ""),
            "assigned_by_name":       user.get("name") or user.get("email") or "Admin",
            "added_by":               str(user.get("id") or ""),
            "added_by_name":          user.get("name") or user.get("email") or "Admin",
            "created_by":             str(user.get("id") or ""),
            "created_by_name":        user.get("name") or user.get("email") or "Admin",
            "assigned_at":            now_iso if assignee else None,
            "call_status":            "none",
            "scheduled_call_at":      None,
            "call_notes":             "",
            "calls_count":            0,
            "last_call_at":           None,
            "demo_status":            "none",
            "scheduled_demo_at":      None,
            "demo_type":              "online_meet",
            "demo_link":              "",
            "demo_notes":             "",
            "demos_count":            0,
            "last_demo_at":           None,
            "followup_status":        "none",
            "next_followup_at":       None,
            "followup_notes":         "",
            "followups_count":        0,
            "comments":               [],
            "batch_name":             default_batch_name,
            "import_row_index":       row_idx,
            "created_at":             row_created_iso,
            "updated_at":             now_iso,
        }
        leads_to_insert.append(doc)
        inserted += 1

    if leads_to_insert:
        await db.franchise_leads.insert_many(leads_to_insert, ordered=True)
        for ld in leads_to_insert:
            await _sync_to_telecalling(ld)
            if ld.get("assigned_to"):
                await _notify_support_center_queue(
                    lead=ld,
                    assignee_id=ld["assigned_to"],
                    manager_user=user,
                    note="Assigned via Franchise Excel Import",
                    action_type="call_assigned",
                )

    detected_columns = {
        k: (header_labels_raw[v] if v is not None and v < len(header_labels_raw) else None)
        for k, v in idx.items()
    }
    return {
        "ok":               True,
        "inserted":         inserted,
        "updated":          updated,
        "duplicates":       duplicates,
        "skipped":          skipped,
        "batch_name":       default_batch_name,
        "detected_columns": detected_columns,
    }


# ── Endpoints ────────────────────────────────────────────────────────

@router.get("/leads")
@router.get("/leads/")
@router.get("")
@router.get("/")
async def list_franchise_leads(
    status: Optional[str] = None,
    stage: Optional[str] = None,
    assigned_to: Optional[str] = None,
    assignee: Optional[str] = None,
    city: Optional[str] = None,
    offering: Optional[str] = None,
    search: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    page: int = 1,
    limit: int = 50,
    force_sync: bool = False,
    user: dict = Depends(get_current_user),
):
    """List franchise CRM leads with status, assignee, city, offering, and date range filters.
    Managers/Admins see all leads. Non-managers only see leads assigned to them.
    """
    _require_franchise_access(user)
    if force_sync:
        await _sync_growth_partners_franchise_leads(force=True)
    else:
        # Run TTL-throttled sync in the background so GET /leads responds immediately
        if not _FRANCHISE_SYNC_RUNNING and (
            not _LAST_FRANCHISE_SYNC_TS
            or (time.monotonic() - _LAST_FRANCHISE_SYNC_TS) >= _FRANCHISE_SYNC_TTL_SECONDS
        ):
            asyncio.create_task(_sync_growth_partners_franchise_leads(force=False))

    is_mgr = _is_manager(user)
    effective_status = status or stage
    effective_assigned_to = assigned_to or assignee

    base_clauses: List[Dict[str, Any]] = []
    curr_uid = str(user.get("id") or user.get("_id") or "")

    # Super admins / full-access users see all leads.
    # Franchise / GP Managers without full_access see only their leads and leads assigned by them.
    fm_scope = {
        "$or": [
            {"assigned_to": curr_uid},
            {"assigned_by": curr_uid},
            {"created_by": curr_uid},
            {"franchise_manager_id": curr_uid},
            {"assigned_to_email": user.get("email")},
        ]
    }
    if not _has_full_franchise_access(user):
        base_clauses.append(fm_scope)

    if effective_assigned_to and effective_assigned_to != "all":
        if effective_assigned_to == "unassigned":
            base_clauses.append({"$or": [{"assigned_to": ""}, {"assigned_to": None}, {"assigned_to": {"$exists": False}}]})
        else:
            base_clauses.append({"assigned_to": effective_assigned_to})

    if city and city != "all":
        base_clauses.append({"city": {"$regex": f"^{re.escape(city.strip())}$", "$options": "i"}})

    if offering and offering != "all":
        off = offering.strip()
        base_clauses.append({
            "$or": [
                {"investment_budget": {"$regex": re.escape(off), "$options": "i"}},
                {"has_space": off},
            ]
        })

    if search:
        s = re.escape(search.strip())
        base_clauses.append({
            "$or": [
                {"name": {"$regex": s, "$options": "i"}},
                {"phone": {"$regex": s, "$options": "i"}},
                {"email": {"$regex": s, "$options": "i"}},
                {"city": {"$regex": s, "$options": "i"}},
                {"notes": {"$regex": s, "$options": "i"}},
            ]
        })

    if date_from or date_to:
        date_q: Dict[str, Any] = {}
        if date_from:
            date_q["$gte"] = date_from
        if date_to:
            date_q["$lte"] = f"{date_to}\uffff"
        base_clauses.append({"created_at": date_q})

    def _combine(clauses: List[Dict[str, Any]]) -> Dict[str, Any]:
        if not clauses:
            return {}
        if len(clauses) == 1:
            return dict(clauses[0])
        return {"$and": clauses}

    stats_match = _combine(base_clauses)

    stage_clauses = list(base_clauses)
    if effective_status and effective_status != "all":
        if effective_status == "new":
            stage_clauses.append({"$or": [{"status": {"$in": ["new", "interested", "no_answer", "", None]}}, {"status": {"$exists": False}}]})
        elif effective_status in ("demo_scheduled", "call_scheduled"):
            stage_clauses.append({"$or": [{"status": {"$in": ["demo_scheduled", "call_scheduled"]}}, {"scheduled_demo_at": {"$nin": [None, ""]}}]})
        elif effective_status == "follow_up":
            stage_clauses.append({"status": {"$in": ["follow_up", "followup", "demo_completed", "meeting_done"]}})
        elif effective_status == "converted":
            stage_clauses.append({"status": {"$in": ["converted", "won", "active"]}})
        elif effective_status == "lost":
            stage_clauses.append({"status": {"$in": ["lost", "lost_lead", "not_interested"]}})
        else:
            stage_clauses.append({"status": effective_status})

    query = _combine(stage_clauses)

    skip = (page - 1) * limit
    stats_pipeline = [
        {"$match": stats_match},
        {"$group": {
            "_id": {
                "status": {"$ifNull": ["$status", "new"]},
                "has_demo": {"$gt": [{"$strLenCP": {"$ifNull": ["$scheduled_demo_at", ""]}}, 0]},
            },
            "count": {"$sum": 1},
        }},
    ]

    # Run count, leads fetch, and status stats concurrently in 1 round-trip window
    total_count, leads, status_counts_raw = await asyncio.gather(
        db.franchise_leads.count_documents(query),
        db.franchise_leads.find(query, {"_id": 0}).sort([("created_at", -1), ("import_row_index", 1)]).skip(skip).limit(limit).batch_size(500).to_list(limit),
        db.franchise_leads.aggregate(stats_pipeline).to_list(50),
    )

    status_counts: Dict[str, int] = {}
    total_all = 0
    demo_scheduled_count = 0
    for item in status_counts_raw:
        gid = item.get("_id") or {}
        st = (gid.get("status") or "new") if isinstance(gid, dict) else (gid or "new")
        has_demo = bool(gid.get("has_demo")) if isinstance(gid, dict) else False
        cnt = int(item.get("count") or 0)
        total_all += cnt
        status_counts[st] = status_counts.get(st, 0) + cnt
        if st in ("demo_scheduled", "call_scheduled") or has_demo:
            demo_scheduled_count += cnt

    stage_counts = {
        "all": total_all,
        "new": status_counts.get("new", 0) + status_counts.get("interested", 0) + status_counts.get("no_answer", 0) + status_counts.get("", 0),
        "demo_scheduled": demo_scheduled_count,
        "follow_up": status_counts.get("follow_up", 0) + status_counts.get("followup", 0) + status_counts.get("demo_completed", 0) + status_counts.get("meeting_done", 0),
        "converted": status_counts.get("converted", 0) + status_counts.get("won", 0) + status_counts.get("active", 0),
        "lost": status_counts.get("lost", 0) + status_counts.get("lost_lead", 0) + status_counts.get("not_interested", 0),
        "archived": status_counts.get("archived", 0),
    }

    if _is_dummy_account(user):
        await _enrich_added_by_for_dummy(leads)
    else:
        for ld in leads:
            ld.pop("added_by_display", None)

    return {
        "leads": leads,
        "total": total_count,
        "total_all": total_all,
        "page": page,
        "limit": limit,
        "is_manager": is_mgr,
        "status_counts": status_counts,
        "stage_counts": stage_counts,
    }


@router.post("/leads")
@router.post("/leads/")
@router.post("")
@router.post("/")
async def create_franchise_lead(
    payload: FranchiseLeadCreate,
    user: dict = Depends(get_current_user),
):
    """Add a new franchise lead manually."""
    _require_franchise_access(user)
    now_iso = datetime.now(timezone.utc).isoformat()
    lead_id = str(uuid.uuid4())

    # If assignee was chosen
    assigned_name = ""
    assigned_email = ""
    assigned_role = ""
    if payload.assigned_to:
        assignee = await db.users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
        if not assignee:
            assignee = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
        if assignee:
            assigned_name = assignee.get("name", "")
            assigned_email = assignee.get("email", "")
            assigned_role = assignee.get("role", "")

    demo_is_scheduled = bool(payload.demo_session_scheduled or payload.scheduled_demo_at)
    initial_status = "demo_scheduled" if demo_is_scheduled else "new"
    demo_status = "scheduled" if demo_is_scheduled else "none"
    scheduled_demo_at = payload.scheduled_demo_at if demo_is_scheduled else None
    demo_type = payload.demo_type or "online_meet"
    demo_link = payload.demo_link or ""
    demo_notes = payload.demo_notes or ""

    followup_is_scheduled = bool(payload.followup_scheduled or payload.next_followup_at)
    next_followup_at = payload.next_followup_at if followup_is_scheduled else None
    followup_notes = (payload.followup_notes or "").strip()
    followup_status = "scheduled" if followup_is_scheduled else "none"
    if initial_status == "new" and followup_is_scheduled:
        initial_status = "follow_up"

    curr_uid = str(user.get("id") or user.get("_id") or "")
    doc = {
        "id": lead_id,
        "name": payload.name.strip(),
        "phone": payload.phone.strip(),
        "email": (payload.email or "").strip().lower(),
        "city": (payload.city or "").strip(),
        "state": (payload.state or "").strip(),
        "occupation": (payload.occupation or "").strip(),
        "has_space": payload.has_space or "looking",
        "investment_budget": payload.investment_budget or "₹2.5 Lakhs",
        "source": payload.source or "manual",
        "details": (payload.details or "").strip(),
        "proposal_amount": payload.proposal_amount or "",
        "notes": "",
        "status": initial_status,
        "assigned_to": payload.assigned_to or "",
        "assigned_to_name": assigned_name,
        "assigned_to_email": assigned_email,
        "assigned_to_role": assigned_role,
        "assigned_by": curr_uid,
        "assigned_by_name": user.get("name") or user.get("email", "Admin"),
        "added_by": curr_uid,
        "added_by_name": user.get("name") or user.get("email", "Admin"),
        "created_by": curr_uid,
        "created_by_name": user.get("name") or user.get("email", "Admin"),
        "assigned_at": now_iso if payload.assigned_to else None,
        "franchise_manager_id": curr_uid,
        "call_status": "none",
        "scheduled_call_at": None,
        "call_notes": "",
        "calls_count": 0,
        "last_call_at": None,
        "demo_status": demo_status,
        "scheduled_demo_at": scheduled_demo_at,
        "demo_type": demo_type,
        "demo_link": demo_link,
        "demo_notes": demo_notes,
        "demos_count": 0,
        "last_demo_at": None,
        "followup_status": followup_status,
        "next_followup_at": next_followup_at,
        "followup_notes": followup_notes,
        "followups_count": 0,
        "comments": [{
            "id": str(uuid.uuid4()),
            "user_name": user.get("name") or user.get("email"),
            "text": f"Lead created via {payload.source or 'manual entry'}" + (f" (Demo scheduled on {scheduled_demo_at})" if demo_is_scheduled else "") + (f" (Follow-up scheduled on {next_followup_at})" if followup_is_scheduled else ""),
            "created_at": now_iso,
        }],
        "created_at": now_iso,
        "updated_at": now_iso,
    }

    await db.franchise_leads.insert_one(doc)
    await _sync_to_telecalling(doc)
    if doc.get("assigned_to"):
        await _notify_support_center_queue(
            lead=doc,
            assignee_id=doc["assigned_to"],
            manager_user=user,
            note=payload.details or "New franchise lead assigned",
            scheduled_call_at=doc.get("scheduled_demo_at"),
            action_type="call_scheduled" if doc.get("scheduled_demo_at") else "call_assigned",
        )
    await _log_activity(
        lead_id=lead_id,
        lead_name=doc["name"],
        lead_phone=doc["phone"],
        user=user,
        action="lead_created",
        details={
            "source": doc["source"],
            "assigned_to": assigned_name,
            "demo_scheduled": demo_is_scheduled,
            "followup_scheduled": followup_is_scheduled,
        },
    )

    if demo_is_scheduled and scheduled_demo_at:
        await _log_activity(
            lead_id=lead_id,
            lead_name=doc["name"],
            lead_phone=doc["phone"],
            user=user,
            action="demo_scheduled",
            details={
                "scheduled_demo_at": scheduled_demo_at,
                "demo_type": demo_type,
                "notes": "Demo scheduled at lead creation",
            },
        )

    if followup_is_scheduled and next_followup_at:
        await _log_activity(
            lead_id=lead_id,
            lead_name=doc["name"],
            lead_phone=doc["phone"],
            user=user,
            action="followup_scheduled",
            details={
                "next_followup_at": next_followup_at,
                "notes": followup_notes or "Follow-up scheduled at lead creation",
            },
        )

    return {"ok": True, "lead": {k: v for k, v in doc.items() if k != "_id"}}


@router.get("/leads/{lead_id}")
async def get_franchise_lead(
    lead_id: str,
    user: dict = Depends(get_current_user),
):
    """Retrieve full details of a franchise lead along with its activity history."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    is_mgr = _is_manager(user)
    curr_uid = str(user.get("id") or user.get("_id") or "")
    if not is_mgr and lead.get("assigned_to") != curr_uid:
        raise HTTPException(status_code=403, detail="Access denied to this lead")

    # Fetch recent activities for this lead
    activities = await db.franchise_crm_activities.find(
        {"lead_id": lead_id},
        {"_id": 0}
    ).sort("timestamp", -1).to_list(100)

    return {"lead": lead, "activities": activities}


@router.put("/leads/{lead_id}")
async def update_franchise_lead(
    lead_id: str,
    payload: FranchiseLeadUpdate,
    user: dict = Depends(get_current_user),
):
    """Update general lead details."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    is_mgr = _is_manager(user)
    curr_uid = str(user.get("id") or user.get("_id") or "")
    if not is_mgr and lead.get("assigned_to") != curr_uid:
        raise HTTPException(status_code=403, detail="Access denied to this lead")

    updates = {k: v for k, v in payload.model_dump().items() if v is not None}

    new_stage_statuses = ("new", "interested", "no_answer", "contacted", "", None)

    # Handle demo scheduling updates
    if "demo_session_scheduled" in updates:
        if updates["demo_session_scheduled"]:
            updates["demo_status"] = "scheduled"
            if not updates.get("status") and lead.get("status") in new_stage_statuses:
                updates["status"] = "demo_scheduled"
        else:
            updates["demo_status"] = "none"
            updates["scheduled_demo_at"] = None
    elif updates.get("scheduled_demo_at"):
        updates["demo_status"] = "scheduled"
        if not updates.get("status") and lead.get("status") in new_stage_statuses:
            updates["status"] = "demo_scheduled"

    # Handle follow-up updates
    if "followup_scheduled" in updates:
        if updates["followup_scheduled"]:
            updates["followup_status"] = "scheduled"
            if not updates.get("status") and lead.get("status") in new_stage_statuses:
                updates["status"] = "follow_up"
        else:
            updates["followup_status"] = "none"
            updates["next_followup_at"] = None
    elif updates.get("next_followup_at"):
        updates["followup_status"] = "scheduled"
        if not updates.get("status") and lead.get("status") in new_stage_statuses:
            updates["status"] = "follow_up"

    # When explicitly transitioning out of demo_scheduled (and not scheduling a demo in the same call),
    # clear stale scheduled_demo_at so the lead no longer remains counted in Demo Scheduled.
    if updates.get("status") and updates["status"] not in ("demo_scheduled", "call_scheduled") and not updates.get("scheduled_demo_at"):
        updates["scheduled_demo_at"] = None
        updates["demo_status"] = "none"

    # When scheduling a demo or transitioning out of follow_up without scheduling a follow-up,
    # clear stale next_followup_at / followup_status so Calendar & Telecalling don't show phantom follow-ups.
    if not updates.get("next_followup_at") and not updates.get("followup_scheduled"):
        if updates.get("scheduled_demo_at") or (
            updates.get("status") and updates["status"] not in ("follow_up", "followup", "demo_completed", "meeting_done")
        ):
            updates["next_followup_at"] = None
            updates["followup_status"] = "none"
            updates["followup_scheduled"] = False

    prev_assigned = lead.get("assigned_to")
    new_assigned = updates.get("assigned_to")
    if new_assigned and new_assigned != prev_assigned:
        assignee = await db.team_users.find_one({"id": new_assigned}, {"_id": 0, "name": 1, "email": 1, "role": 1})
        if assignee:
            updates["assigned_to_name"] = assignee.get("name") or assignee.get("email")
            updates["assigned_to_email"] = assignee.get("email", "")
            updates["assigned_to_role"] = assignee.get("role", "")
            updates["assigned_by"] = str(user.get("id") or user.get("_id") or "")
            updates["assigned_by_name"] = user.get("name") or user.get("email", "Admin")
            updates["assigned_at"] = datetime.now(timezone.utc).isoformat()

    updates["updated_at"] = datetime.now(timezone.utc).isoformat()

    await db.franchise_leads.update_one({"id": lead_id}, {"$set": updates})
    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)
        if new_assigned and new_assigned != prev_assigned:
            await _notify_support_center_queue(
                lead=updated,
                assignee_id=new_assigned,
                manager_user=user,
                note="Franchise lead reassigned",
                action_type="call_assigned",
            )
    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="lead_updated",
        details=updates,
    )
    return {"ok": True}


@router.post("/leads/{lead_id}/assign")
async def assign_franchise_lead(
    lead_id: str,
    payload: AssignLeadRequest,
    user: dict = Depends(get_current_user),
):
    """Manager/Admin assigns a franchise lead to a salesperson or telecaller."""
    _require_manager(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    assignee = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
    if not assignee:
        raise HTTPException(status_code=400, detail="Assignee user not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    assignee_name = assignee.get("name") or assignee.get("email")
    assignee_email = assignee.get("email", "")
    assignee_role = assignee.get("role", "")
    manager_name = user.get("name") or user.get("email", "Manager")

    note_val = (payload.assignment_note or payload.notes or "").strip()
    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": manager_name,
        "text": f"Assigned to {assignee_name} ({assignee_role}). {note_val}".strip(),
        "created_at": now_iso,
    }

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": {
                "assigned_to": payload.assigned_to,
                "assigned_to_name": assignee_name,
                "assigned_to_email": assignee_email,
                "assigned_to_role": assignee_role,
                "assigned_by": str(user.get("id") or user.get("_id") or ""),
                "assigned_by_name": manager_name,
                "assigned_at": now_iso,
                "updated_at": now_iso,
            },
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    # Notify assigned person into their Support Center queue
    await _notify_support_center_queue(
        lead=updated or lead,
        assignee_id=payload.assigned_to,
        manager_user=user,
        note=note_val,
        action_type="call_assigned",
    )

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="lead_assigned",
        details={
            "assigned_to": assignee_name,
            "assigned_to_id": payload.assigned_to,
            "note": note_val,
        },
    )

    return {"ok": True, "assigned_to_name": assignee_name}


@router.post("/leads/bulk-assign")
async def bulk_assign_franchise_leads(
    payload: BulkAssignRequest,
    user: dict = Depends(get_current_user),
):
    """Manager/Admin bulk-assigns multiple leads to a salesperson or telecaller."""
    _require_manager(user)
    if not payload.lead_ids:
        raise HTTPException(status_code=400, detail="No lead IDs provided")

    assignee = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
    if not assignee:
        raise HTTPException(status_code=400, detail="Assignee user not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    assignee_name = assignee.get("name") or assignee.get("email")
    assignee_email = assignee.get("email", "")
    assignee_role = assignee.get("role", "")
    manager_name = user.get("name") or user.get("email", "Manager")
    note_val = (payload.assignment_note or payload.notes or "").strip()

    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": manager_name,
        "text": f"Bulk-assigned to {assignee_name} ({assignee_role}). {note_val}".strip(),
        "created_at": now_iso,
    }

    res = await db.franchise_leads.update_many(
        {"id": {"$in": payload.lead_ids}},
        {
            "$set": {
                "assigned_to": payload.assigned_to,
                "assigned_to_name": assignee_name,
                "assigned_to_email": assignee_email,
                "assigned_to_role": assignee_role,
                "assigned_by": str(user.get("id") or user.get("_id") or ""),
                "assigned_by_name": manager_name,
                "assigned_at": now_iso,
                "updated_at": now_iso,
            },
            "$push": {"comments": comment_entry},
        }
    )

    updated_leads = await db.franchise_leads.find({"id": {"$in": payload.lead_ids}}, {"_id": 0}).to_list(len(payload.lead_ids))
    for ld in updated_leads:
        await _sync_to_telecalling(ld)
        await _notify_support_center_queue(
            lead=ld,
            assignee_id=payload.assigned_to,
            manager_user=user,
            note=note_val,
            action_type="call_assigned",
        )

    for lid in payload.lead_ids:
        await _log_activity(
            lead_id=lid,
            lead_name="Bulk assigned lead",
            lead_phone="",
            user=user,
            action="lead_assigned",
            details={
                "assigned_to": assignee_name,
                "assigned_to_id": payload.assigned_to,
                "note": note_val,
            },
        )

    return {"ok": True, "count": res.modified_count, "assigned_to_name": assignee_name}


@router.post("/leads/{lead_id}/schedule-call")
async def schedule_franchise_call(
    lead_id: str,
    payload: ScheduleCallRequest,
    user: dict = Depends(get_current_user),
):
    """Schedule a phone call with the franchise lead."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    new_status = lead.get("status")
    if new_status in ("new", "contacted"):
        new_status = "call_scheduled"

    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Call scheduled for {payload.scheduled_call_at}. Purpose: {payload.call_purpose}. {payload.notes or ''}".strip(),
        "created_at": now_iso,
    }

    set_ops = {
        "call_status": "scheduled",
        "scheduled_call_at": payload.scheduled_call_at,
        "call_notes": payload.notes or payload.call_purpose,
        "status": new_status,
        "updated_at": now_iso,
    }

    if payload.assigned_to:
        assignee = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
        if assignee:
            set_ops["assigned_to"] = payload.assigned_to
            set_ops["assigned_to_name"] = assignee.get("name") or assignee.get("email")
            set_ops["assigned_to_email"] = assignee.get("email", "")
            set_ops["assigned_to_role"] = assignee.get("role", "")
            set_ops["assigned_by"] = str(user.get("id") or user.get("_id") or "")
            set_ops["assigned_by_name"] = user.get("name") or user.get("email", "Admin")
            set_ops["assigned_at"] = now_iso

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": set_ops,
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    target_assignee = getattr(payload, "assigned_to", None) or lead.get("assigned_to")
    if target_assignee:
        await _notify_support_center_queue(
            lead=updated or lead,
            assignee_id=target_assignee,
            manager_user=user,
            note=payload.notes or payload.call_purpose or "",
            scheduled_call_at=payload.scheduled_call_at,
            action_type="call_scheduled",
        )

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="call_scheduled",
        details={
            "scheduled_call_at": payload.scheduled_call_at,
            "purpose": payload.call_purpose,
            "notes": payload.notes,
        },
    )

    return {"ok": True, "scheduled_call_at": payload.scheduled_call_at, "status": new_status}


@router.post("/leads/{lead_id}/log-call")
async def log_franchise_call(
    lead_id: str,
    payload: LogCallRequest,
    user: dict = Depends(get_current_user),
):
    """Log the outcome of a phone call."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    status_update = lead.get("status")
    if payload.call_status == "completed":
        if status_update in ("new", "call_scheduled"):
            status_update = "contacted"
    elif payload.call_status == "no_answer":
        # Keep current or set to contacted
        pass

    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Call outcome: {payload.call_status.upper()} ({payload.duration_minutes}m). Notes: {payload.call_notes}",
        "created_at": now_iso,
    }

    updates: Dict[str, Any] = {
        "call_status": payload.call_status,
        "call_notes": payload.call_notes,
        "last_call_at": now_iso,
        "status": status_update,
        "updated_at": now_iso,
    }
    inc_ops: Dict[str, int] = {"calls_count": 1}

    # Handle automatic chaining (e.g. follow-up or demo scheduled after call)
    if payload.next_action == "schedule_demo" and payload.scheduled_at:
        updates["demo_status"] = "scheduled"
        updates["scheduled_demo_at"] = payload.scheduled_at
        updates["status"] = "demo_scheduled"
    elif payload.next_action == "schedule_followup" and payload.scheduled_at:
        updates["followup_status"] = "scheduled"
        updates["next_followup_at"] = payload.scheduled_at
        updates["status"] = "follow_up"

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": updates,
            "$inc": inc_ops,
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    action_name = "call_completed" if payload.call_status == "completed" else "call_no_answer"
    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action=action_name,
        details={
            "call_status": payload.call_status,
            "call_notes": payload.call_notes,
            "duration_minutes": payload.duration_minutes,
            "next_action": payload.next_action,
        },
    )

    return {"ok": True, "status": status_update}


@router.post("/leads/{lead_id}/schedule-demo")
async def schedule_franchise_demo(
    lead_id: str,
    payload: ScheduleDemoRequest,
    user: dict = Depends(get_current_user),
):
    """Schedule a franchise presentation / demo."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Demo scheduled for {payload.scheduled_demo_at} ({payload.demo_type}). Link/Location: {payload.demo_link or 'N/A'}. {payload.demo_notes or ''}".strip(),
        "created_at": now_iso,
    }

    set_ops = {
        "demo_status": "scheduled",
        "scheduled_demo_at": payload.scheduled_demo_at,
        "demo_type": payload.demo_type,
        "demo_link": payload.demo_link or "",
        "demo_notes": payload.demo_notes or "",
        "status": "demo_scheduled",
        "followup_status": "none",
        "next_followup_at": None,
        "followup_scheduled": False,
        "updated_at": now_iso,
    }

    if payload.assigned_to:
        assignee = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "name": 1, "email": 1, "role": 1})
        if assignee:
            set_ops["assigned_to"] = payload.assigned_to
            set_ops["assigned_to_name"] = assignee.get("name") or assignee.get("email")
            set_ops["assigned_to_email"] = assignee.get("email", "")
            set_ops["assigned_to_role"] = assignee.get("role", "")
            set_ops["assigned_by"] = str(user.get("id") or user.get("_id") or "")
            set_ops["assigned_by_name"] = user.get("name") or user.get("email", "Admin")
            set_ops["assigned_at"] = now_iso

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": set_ops,
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    target_assignee = getattr(payload, "assigned_to", None) or lead.get("assigned_to")
    if target_assignee:
        await _notify_support_center_queue(
            lead=updated or lead,
            assignee_id=target_assignee,
            manager_user=user,
            note=payload.demo_notes or f"Demo ({payload.demo_type})",
            scheduled_call_at=payload.scheduled_demo_at,
            action_type="call_scheduled",
        )

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="demo_scheduled",
        details={
            "scheduled_demo_at": payload.scheduled_demo_at,
            "demo_type": payload.demo_type,
            "demo_link": payload.demo_link,
            "notes": payload.demo_notes,
        },
    )

    return {"ok": True, "status": "demo_scheduled"}


@router.post("/leads/{lead_id}/log-demo")
async def log_franchise_demo(
    lead_id: str,
    payload: LogDemoRequest,
    user: dict = Depends(get_current_user),
):
    """Log the outcome and feedback of a franchise demo."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    status_update = "follow_up" if payload.demo_status == "completed" else lead.get("status", "contacted")

    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Demo outcome: {payload.demo_status.upper()} (Interest: {payload.interest_level}). Notes: {payload.demo_notes}",
        "created_at": now_iso,
    }

    set_fields = {
        "demo_status": payload.demo_status,
        "demo_notes": payload.demo_notes,
        "last_demo_at": now_iso,
        "status": status_update,
        "updated_at": now_iso,
    }
    if payload.demo_status == "completed":
        # Preserve last_demo_at and move lead into Follow Up
        set_fields["last_demo_at"] = lead.get("scheduled_demo_at") or now_iso
        set_fields["scheduled_demo_at"] = None
        if not lead.get("followup_status") or lead.get("followup_status") == "none":
            set_fields["followup_status"] = "pending"

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": set_fields,
            "$inc": {"demos_count": 1},
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    action_name = "demo_completed" if payload.demo_status == "completed" else "demo_no_show"
    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action=action_name,
        details={
            "demo_status": payload.demo_status,
            "demo_notes": payload.demo_notes,
            "interest_level": payload.interest_level,
        },
    )

    return {"ok": True, "status": status_update}


@router.post("/leads/{lead_id}/schedule-followup")
async def schedule_franchise_followup(
    lead_id: str,
    payload: ScheduleFollowupRequest,
    user: dict = Depends(get_current_user),
):
    """Schedule next follow-up with the lead."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Follow-up scheduled for {payload.next_followup_at}. Note: {payload.followup_notes}",
        "created_at": now_iso,
    }

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": {
                "followup_status": "scheduled",
                "next_followup_at": payload.next_followup_at,
                "followup_notes": payload.followup_notes,
                "scheduled_demo_at": None,
                "status": "follow_up",
                "updated_at": now_iso,
            },
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="followup_scheduled",
        details={
            "next_followup_at": payload.next_followup_at,
            "notes": payload.followup_notes,
        },
    )

    return {"ok": True, "status": "follow_up"}


@router.post("/leads/{lead_id}/complete-followup")
async def complete_franchise_followup(
    lead_id: str,
    payload: CompleteFollowupRequest,
    user: dict = Depends(get_current_user),
):
    """Mark a pending follow-up as completed."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": f"Follow-up completed: {payload.notes}",
        "created_at": now_iso,
    }

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": {
                "followup_status": "completed",
                "last_followup_at": lead.get("next_followup_at") or now_iso,
                "next_followup_at": None,
                "updated_at": now_iso,
            },
            "$inc": {"followups_count": 1},
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="followup_completed",
        details={"notes": payload.notes},
    )

    return {"ok": True}


@router.patch("/leads/{lead_id}/status")
async def update_franchise_lead_status(
    lead_id: str,
    payload: UpdateStatusRequest,
    user: dict = Depends(get_current_user),
):
    """Update overall lead status (e.g. converted, lost, contacted)."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    comment_text = f"Status updated to '{payload.status}'."
    if payload.lost_reason:
        comment_text += f" Reason: {payload.lost_reason}."
    if payload.notes:
        comment_text += f" Notes: {payload.notes}"

    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": comment_text.strip(),
        "created_at": now_iso,
    }

    update_fields = {
        "status": payload.status,
        "updated_at": now_iso,
    }
    if payload.status in ("demo_done", "demo_completed"):
        update_fields["demo_status"] = "completed"
        update_fields["last_demo_at"] = lead.get("scheduled_demo_at") or now_iso
        update_fields["scheduled_demo_at"] = None
        update_fields["status"] = "follow_up"
    elif payload.status == "followup_done":
        update_fields["followup_status"] = "completed"
        update_fields["last_followup_at"] = lead.get("next_followup_at") or now_iso
        update_fields["next_followup_at"] = None
        update_fields["status"] = "follow_up"
    elif payload.status in ("converted", "won", "active"):
        update_fields["demo_status"] = "completed"
        update_fields["followup_status"] = "completed"
    elif payload.status not in ("demo_scheduled", "call_scheduled"):
        update_fields["scheduled_demo_at"] = None
    if payload.lost_reason:
        update_fields["lost_reason"] = payload.lost_reason

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$set": update_fields,
            "$push": {"comments": comment_entry},
        }
    )

    updated = await db.franchise_leads.find_one({"id": lead_id}, {"_id": 0})
    if updated:
        await _sync_to_telecalling(updated)

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="status_changed",
        details={"old_status": lead.get("status"), "new_status": payload.status, "notes": payload.notes},
    )

    return {"ok": True, "status": payload.status}


@router.post("/leads/{lead_id}/comments")
async def add_franchise_lead_comment(
    lead_id: str,
    payload: AddCommentRequest,
    user: dict = Depends(get_current_user),
):
    """Add a note or comment to a lead."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    comment_entry = {
        "id": str(uuid.uuid4()),
        "user_name": user.get("name") or user.get("email"),
        "text": payload.text.strip(),
        "created_at": now_iso,
    }

    await db.franchise_leads.update_one(
        {"id": lead_id},
        {
            "$push": {"comments": comment_entry},
            "$set": {"updated_at": now_iso},
        }
    )

    await _log_activity(
        lead_id=lead_id,
        lead_name=lead.get("name", ""),
        lead_phone=lead.get("phone", ""),
        user=user,
        action="note_added",
        details={"comment": payload.text},
    )

    return {"ok": True, "comment": comment_entry}


@router.post("/leads/{lead_id}/ticket")
async def raise_franchise_lead_ticket(
    lead_id: str,
    payload: RaiseTicketRequest,
    user: dict = Depends(get_current_user),
):
    """Raise a support/internal ticket for a lead."""
    _require_franchise_access(user)
    lead = await db.franchise_leads.find_one({"id": lead_id})
    if not lead:
        raise HTTPException(status_code=404, detail="Franchise lead not found")

    ticket_id = f"TICK-{int(datetime.now(timezone.utc).timestamp())}"
    ticket_doc = {
        "id": ticket_id,
        "ticket_id": ticket_id,
        "subject": payload.subject,
        "description": payload.description,
        "priority": payload.priority or "medium",
        "related_to": payload.related_to or "franchise_crm",
        "lead_id": lead_id,
        "lead_name": lead.get("name", ""),
        "lead_phone": lead.get("phone", ""),
        "lead_email": lead.get("email", ""),
        "status": "open",
        "created_by": user.get("email", ""),
        "created_by_name": user.get("name", ""),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.support_tickets.insert_one(ticket_doc)
    return {"ok": True, "ticket_id": ticket_id}


@router.get("/assignees")
async def list_franchise_assignees(
    user: dict = Depends(get_current_user),
):
    """Returns list of eligible team users for lead assignment:
    Includes B2C Sales, B2B Sales, Business Development Executives,
    Telecallers, Relationship Managers, and Sales Managers.
    """
    _require_franchise_access(user)

    pipeline = [
        {"$match": {"assigned_to": {"$exists": True, "$ne": ""}}},
        {"$group": {"_id": "$assigned_to", "count": {"$sum": 1}}},
    ]
    roles_list, team_users, counts_raw = await asyncio.gather(
        db.roles.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(100),
        db.team_users.find(
            {"is_active": {"$ne": False}},
            {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "role_id": 1, "user_type": 1}
        ).sort("name", 1).to_list(150),
        db.franchise_leads.aggregate(pipeline).to_list(200),
    )
    role_map = {r["id"]: r.get("name") for r in roles_list if r.get("id")}
    assigned_counts = {item["_id"]: item["count"] for item in counts_raw if item.get("_id")}

    formatted = []
    for u in team_users:
        uid = u.get("id")
        role_title = role_map.get(u.get("role_id") or "") or u.get("role") or "Team Member"
        # Determine category badge
        category = "Other"
        role_lower = role_title.lower()
        if "b2c" in role_lower:
            category = "B2C Sales"
        elif "business development" in role_lower or "bde" in role_lower:
            category = "BDE"
        elif "relationship" in role_lower:
            category = "Relationship Manager"
        elif "telecall" in role_lower:
            category = "Telecaller"
        elif "growth partner" in role_lower:
            category = "Growth Partner"
        elif "sales" in role_lower:
            category = "Sales"
        elif "manager" in role_lower or u.get("role") in ("admin", "super_admin"):
            category = "Management"

        formatted.append({
            "id": uid,
            "name": u.get("name") or u.get("email"),
            "email": u.get("email"),
            "role": role_title,
            "category": category,
            "assigned_leads_count": assigned_counts.get(uid, 0),
        })

    # Sort so B2C, BDE, Telecaller, Sales appear first
    priority_order = {"B2C Sales": 0, "BDE": 1, "Telecaller": 2, "Sales": 3, "Relationship Manager": 4, "Growth Partner": 5, "Management": 6, "Other": 7}
    formatted.sort(key=lambda x: (priority_order.get(x["category"], 9), x["name"]))

    return {"assignees": formatted}


@router.get("/reports")
@router.get("/tracksheet")
async def get_franchise_tracksheet(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    all_time: bool = False,
    user_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Admin & GP Manager Franchise Reports (and legacy /tracksheet alias).
    Returns summary KPIs, stage/city/source breakdowns, per-person activity metrics,
    and detailed activity stream for Franchise CRM.
    """
    _require_manager(user)

    now = datetime.now(timezone.utc)
    eff_from = date_from or from_date
    eff_to = date_to or to_date
    if not all_time:
        if not eff_from:
            eff_from = now.date().replace(day=1).isoformat()
        if not eff_to:
            eff_to = now.date().isoformat()

    # Activity query by day / date range
    activity_query: Dict[str, Any] = {}
    if eff_from or eff_to:
        day_q: Dict[str, Any] = {}
        if eff_from:
            day_q["$gte"] = eff_from
        if eff_to:
            day_q["$lte"] = eff_to
        activity_query["day"] = day_q
    if user_id and user_id != "all":
        activity_query["user_id"] = user_id

    # Lead metrics query
    lead_clauses: List[Dict[str, Any]] = []
    curr_uid = str(user.get("id") or user.get("_id") or "")
    if not _has_full_franchise_access(user):
        lead_clauses.append({
            "$or": [
                {"assigned_to": curr_uid},
                {"assigned_by": curr_uid},
                {"created_by": curr_uid},
            ]
        })
    if user_id and user_id != "all":
        lead_clauses.append({"assigned_to": user_id})
    if eff_from or eff_to:
        created_q: Dict[str, Any] = {}
        if eff_from:
            created_q["$gte"] = eff_from
        if eff_to:
            created_q["$lte"] = f"{eff_to}\uffff"
        lead_clauses.append({"created_at": created_q})

    leads_query: Dict[str, Any] = {}
    if len(lead_clauses) == 1:
        leads_query = lead_clauses[0]
    elif len(lead_clauses) > 1:
        leads_query = {"$and": lead_clauses}

    activities, leads, team_users, roles_list = await asyncio.gather(
        db.franchise_crm_activities.find(
            activity_query,
            {"_id": 0, "user_id": 1, "user_name": 1, "user_email": 1, "action": 1, "details": 1, "timestamp": 1, "day": 1, "lead_id": 1, "lead_name": 1}
        ).sort("timestamp", -1).batch_size(2000).to_list(2000),
        db.franchise_leads.find(
            leads_query,
            {"_id": 0, "id": 1, "status": 1, "city": 1, "source": 1, "assigned_to": 1, "assigned_to_name": 1, "assigned_to_email": 1}
        ).batch_size(2000).to_list(10000),
        db.team_users.find({}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "role_id": 1}).to_list(200),
        db.roles.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(100),
    )
    role_map = {r["id"]: r.get("name") for r in roles_list if r.get("id")}
    user_meta = {}
    for u in team_users:
        uid = u.get("id")
        user_meta[uid] = {
            "name": u.get("name") or u.get("email"),
            "email": u.get("email"),
            "role": role_map.get(u.get("role_id") or "") or u.get("role") or "Executive",
        }

    # Stage / city / source breakdown across matching leads
    stage_breakdown: Dict[str, int] = {
        "new": 0, "demo_scheduled": 0, "follow_up": 0, "converted": 0, "lost": 0, "archived": 0,
    }
    city_counts: Dict[str, int] = {}
    source_counts: Dict[str, int] = {}
    for l in leads:
        st = (l.get("status") or "new").lower()
        if st in ("new", "interested", "no_answer", ""):
            stage_breakdown["new"] += 1
        elif st in ("demo_scheduled", "call_scheduled"):
            stage_breakdown["demo_scheduled"] += 1
        elif st in ("follow_up", "followup", "demo_completed", "meeting_done"):
            stage_breakdown["follow_up"] += 1
        elif st in ("converted", "won", "active"):
            stage_breakdown["converted"] += 1
        elif st in ("lost", "lost_lead", "not_interested"):
            stage_breakdown["lost"] += 1
        elif st == "archived":
            stage_breakdown["archived"] += 1

        c_name = (l.get("city") or "").strip() or "Unspecified"
        city_counts[c_name] = city_counts.get(c_name, 0) + 1
        src_name = (l.get("source") or "").strip() or "direct"
        source_counts[src_name] = source_counts.get(src_name, 0) + 1

    city_breakdown = [
        {"city": k, "count": v}
        for k, v in sorted(city_counts.items(), key=lambda kv: kv[1], reverse=True)[:12]
    ]
    source_breakdown = [
        {"source": k, "count": v}
        for k, v in sorted(source_counts.items(), key=lambda kv: kv[1], reverse=True)
    ]

    # Aggregate performance by user
    person_metrics: Dict[str, Dict[str, Any]] = {}

    def _ensure_person(uid: str, fallback_name: str = "Unknown", fallback_email: str = ""):
        if uid not in person_metrics:
            meta = user_meta.get(uid, {})
            person_metrics[uid] = {
                "user_id": uid,
                "name": meta.get("name") or fallback_name,
                "email": meta.get("email") or fallback_email,
                "role": meta.get("role") or "Salesperson",
                "assigned_leads": 0,
                "calls_scheduled": 0,
                "calls_completed": 0,
                "calls_no_answer": 0,
                "demos_scheduled": 0,
                "demos_completed": 0,
                "followups_done": 0,
                "conversions": 0,
                "total_activities": 0,
            }

    # 1. Count assigned leads and conversions from leads collection
    for l in leads:
        aid = l.get("assigned_to")
        if aid:
            _ensure_person(aid, l.get("assigned_to_name", "Unknown"), l.get("assigned_to_email", ""))
            person_metrics[aid]["assigned_leads"] += 1
            if l.get("status") in ("converted", "won", "active"):
                person_metrics[aid]["conversions"] += 1

    # 2. Count actions from activity logs
    for act in activities:
        uid = act.get("user_id")
        if not uid:
            continue
        _ensure_person(uid, act.get("user_name", "Unknown"), act.get("user_email", ""))
        p = person_metrics[uid]
        p["total_activities"] += 1
        action = act.get("action")
        if action == "call_scheduled":
            p["calls_scheduled"] += 1
        elif action == "call_completed":
            p["calls_completed"] += 1
        elif action == "call_no_answer":
            p["calls_no_answer"] += 1
        elif action == "demo_scheduled":
            p["demos_scheduled"] += 1
        elif action == "demo_completed":
            p["demos_completed"] += 1
        elif action in ("followup_completed", "followup_scheduled"):
            p["followups_done"] += 1
        elif action == "status_changed" and act.get("details", {}).get("new_status") == "converted":
            p["conversions"] += 1

    # Calculate conversion rate and sort by total activities / assigned leads
    track_rows = list(person_metrics.values())
    for r in track_rows:
        if r["assigned_leads"] > 0:
            r["conversion_rate"] = round((r["conversions"] / r["assigned_leads"]) * 100, 1)
        else:
            r["conversion_rate"] = 0.0

    track_rows.sort(key=lambda x: (x["conversions"], x["demos_completed"], x["calls_completed"], x["assigned_leads"]), reverse=True)

    # Overall Summary
    total_calls_completed = sum(r["calls_completed"] for r in track_rows)
    total_demos_completed = sum(r["demos_completed"] for r in track_rows)
    total_followups = sum(r["followups_done"] for r in track_rows)
    total_conversions = stage_breakdown["converted"]
    total_leads_assigned = sum(r["assigned_leads"] for r in track_rows)
    total_leads_count = len(leads)

    summary = {
        "date_from": eff_from or "",
        "date_to": eff_to or "",
        "all_time": all_time,
        "total_leads": total_leads_count,
        "unassigned_leads": total_leads_count - total_leads_assigned,
        "total_team_members": len(track_rows),
        "total_leads_assigned": total_leads_assigned,
        "total_calls_completed": total_calls_completed,
        "total_demos_completed": total_demos_completed,
        "total_followups": total_followups,
        "total_conversions": total_conversions,
        "overall_conversion_rate": round((total_conversions / total_leads_count * 100), 1) if total_leads_count > 0 else 0.0,
    }

    return {
        "summary": summary,
        "stage_breakdown": stage_breakdown,
        "city_breakdown": city_breakdown,
        "source_breakdown": source_breakdown,
        "executives": track_rows,
        "recent_activities": activities[:100],
    }


@router.get("/calendar")
async def get_franchise_calendar(
    assigned_to: Optional[str] = None,
    include_closed: bool = False,
    user: dict = Depends(get_current_user),
):
    """Return scheduled demos, follow-ups, and calls as calendar events."""
    _require_franchise_access(user)
    curr_uid = str(user.get("id") or user.get("_id") or "")

    clauses: List[Dict[str, Any]] = [
        {
            "$or": [
                {"scheduled_demo_at": {"$nin": [None, ""]}},
                {"next_followup_at": {"$nin": [None, ""]}},
                {"scheduled_call_at": {"$nin": [None, ""]}},
                {"last_demo_at": {"$nin": [None, ""]}},
                {"last_followup_at": {"$nin": [None, ""]}},
            ]
        }
    ]

    if not _has_full_franchise_access(user):
        clauses.append({
            "$or": [
                {"assigned_to": curr_uid},
                {"assigned_by": curr_uid},
                {"created_by": curr_uid},
                {"franchise_manager_id": curr_uid},
                {"assigned_to_email": user.get("email")},
            ]
        })

    if assigned_to and assigned_to != "all":
        if assigned_to == "unassigned":
            clauses.append({"$or": [{"assigned_to": ""}, {"assigned_to": None}, {"assigned_to": {"$exists": False}}]})
        else:
            clauses.append({"assigned_to": assigned_to})

    if not include_closed:
        clauses.append({"status": {"$nin": ["lost", "lost_lead", "not_interested", "archived"]}})

    query = {"$and": clauses} if len(clauses) > 1 else clauses[0]
    cal_proj = {
        "_id": 0, "id": 1, "name": 1, "phone": 1, "email": 1, "city": 1, "state": 1,
        "status": 1, "occupation": 1, "has_space": 1, "investment_budget": 1, "source": 1,
        "notes": 1, "details": 1, "assigned_to": 1, "assigned_to_name": 1,
        "scheduled_demo_at": 1, "last_demo_at": 1, "demo_status": 1, "demo_type": 1,
        "demo_link": 1, "demo_notes": 1, "next_followup_at": 1, "last_followup_at": 1,
        "followup_status": 1, "followup_notes": 1, "scheduled_call_at": 1, "call_status": 1,
        "call_notes": 1, "created_at": 1,
    }
    leads = await db.franchise_leads.find(query, cal_proj).batch_size(500).limit(2000).to_list(2000)

    events: List[Dict[str, Any]] = []
    for lead in leads:
        base_meta = {
            "lead_id": lead.get("id"),
            "name": lead.get("name") or "Franchise Lead",
            "phone": lead.get("phone") or "",
            "email": lead.get("email") or "",
            "city": lead.get("city") or "",
            "status": lead.get("status") or "new",
            "assigned_to": lead.get("assigned_to") or "",
            "assigned_to_name": lead.get("assigned_to_name") or "",
            "raw": lead,
        }
        demo_at = (lead.get("scheduled_demo_at") or (lead.get("last_demo_at") if lead.get("demo_status") == "completed" else "") or "").strip()
        followup_at = (lead.get("next_followup_at") or (lead.get("last_followup_at") if lead.get("followup_status") == "completed" else "") or "").strip()
        call_at = (lead.get("scheduled_call_at") or "").strip()

        if demo_at:
            events.append({
                **base_meta,
                "id": f"demo-{lead.get('id')}",
                "event_type": "demo",
                "event_label": "Demo Done" if lead.get("demo_status") == "completed" else "Demo Scheduled",
                "title": f"Demo: {base_meta['name']}",
                "start_at": demo_at,
                "mode": lead.get("demo_type") or "offline",
                "link": lead.get("demo_link") or "",
                "notes": lead.get("demo_notes") or lead.get("notes") or "",
                "demo_status": lead.get("demo_status") or "scheduled",
                "followup_status": lead.get("followup_status") or "none",
                "completed": lead.get("demo_status") == "completed" or base_meta["status"] in ("converted", "won", "active"),
            })

        if followup_at and (lead.get("followup_status") != "none" or lead.get("followup_status") == "completed"):
            fu_done = lead.get("followup_status") == "completed" or base_meta["status"] in ("converted", "won", "active")
            events.append({
                **base_meta,
                "id": f"followup-{lead.get('id')}",
                "event_type": "followup",
                "event_label": "Follow-up Done" if fu_done else "Follow-up",
                "title": f"Follow-up: {base_meta['name']}",
                "start_at": followup_at,
                "mode": "",
                "link": "",
                "notes": lead.get("followup_notes") or lead.get("notes") or "",
                "demo_status": lead.get("demo_status") or "none",
                "followup_status": lead.get("followup_status") or "scheduled",
                "completed": fu_done,
            })

        if call_at and call_at != demo_at and call_at != followup_at:
            events.append({
                **base_meta,
                "id": f"call-{lead.get('id')}",
                "event_type": "followup",
                "event_label": "Scheduled Call",
                "title": f"Call: {base_meta['name']}",
                "start_at": call_at,
                "mode": "",
                "link": "",
                "notes": lead.get("call_notes") or lead.get("notes") or "",
                "completed": lead.get("call_status") == "completed",
            })

    events.sort(key=lambda e: e.get("start_at") or "")
    return {"total": len(events), "events": events}


@router.delete("/leads/{lead_id}")
async def delete_franchise_lead(
    lead_id: str,
    user: dict = Depends(get_current_user),
):
    """Admin and GP Managers can delete a franchise lead."""
    if not _is_manager(user):
        raise HTTPException(status_code=403, detail="Manager access required to delete lead")

    res = await db.franchise_leads.delete_one({"id": lead_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
    await db.franchise_crm_activities.delete_many({"lead_id": lead_id})
    await db.telecalling_contacts.delete_many({"$or": [{"franchise_lead_id": lead_id}, {"id": lead_id}]})
    return {"ok": True}
