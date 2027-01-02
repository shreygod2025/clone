"""
Support Queries, Support Tickets, Batches, and Sessions routes.
"""
import uuid
import asyncio
import logging
import re
import resend
from datetime import datetime, timezone, timedelta
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Depends, BackgroundTasks, Query
from pydantic import BaseModel, Field, ConfigDict, EmailStr

from .shared import db, get_current_user, ensure_resend_api_key, SENDER_EMAIL, get_next_ticket_number, get_user_identifiers, has_full_admin_access, generate_jitsi_room_link, normalize_meeting_link
from auth_utils import get_portal_phone, assert_portal_owns_phone
from .notifications import (
    send_whatsapp_notification,
    send_support_ticket_assignment_email,
    send_ticket_overdue_notification,
    send_ticket_overdue_admin_notification,
)
from .expenses import transform_tracking_url, VENDOR_PUBLIC_API, fetch_vendor_products
import httpx

logger = logging.getLogger(__name__)
router = APIRouter()


# ── Models ─────────────────────────────────────────────────────────────────────
# (Models are defined inline in the route functions or pulled from server-level schema)

@router.get("/support/notification-settings")
async def get_notification_settings(user: dict = Depends(get_current_user)):
    """Get admin notification phone numbers for WhatsApp alerts"""
    doc = await db.settings.find_one({"key": "admin_notification_phones"}, {"_id": 0})
    phones = doc.get("value", []) if doc else []
    return {"phones": phones}


@router.post("/support/notification-settings")
async def save_notification_settings(data: dict, user: dict = Depends(get_current_user)):
    """Save admin notification phone numbers for WhatsApp alerts"""
    phones = data.get("phones", [])
    # Clean phone numbers
    cleaned = [str(p).strip() for p in phones if str(p).strip() and str(p).strip() not in ['', 'None']]
    await db.settings.update_one(
        {"key": "admin_notification_phones"},
        {"$set": {"key": "admin_notification_phones", "value": cleaned, "updated_at": datetime.now(timezone.utc).isoformat()}},
        upsert=True
    )
    return {"message": "Notification settings saved", "phones": cleaned}


@router.post("/support/reset-overdue-flags")
async def reset_overdue_flags(user: dict = Depends(get_current_user)):
    """Reset overdue_notified for all open tickets so they get re-sent on next scheduler run"""
    result = await db.support_queries.update_many(
        {"status": {"$nin": ["resolved", "closed"]}, "overdue_notified": True},
        {"$set": {"overdue_notified": False}}
    )
    return {"message": f"Reset {result.modified_count} tickets", "count": result.modified_count}


@router.post("/support/backfill-ticket-numbers")
async def backfill_ticket_numbers(user: dict = Depends(get_current_user)):
    """Assign sequential ticket_number to all tickets missing one across all collections."""
    updated = 0
    collection_stats = {}
    for collection_name in ["support_queries", "support_tickets", "inquiry_queries"]:
        try:
            # Fetch tickets with missing/empty/null ticket_number
            tickets = await db[collection_name].find(
                {"$or": [
                    {"ticket_number": {"$exists": False}},
                    {"ticket_number": None},
                    {"ticket_number": ""},
                ]},
                {"_id": 0, "id": 1, "created_at": 1}
            ).sort("created_at", 1).to_list(10000)

            count = 0
            for ticket in tickets:
                if not ticket.get("id"):
                    continue
                num = await get_next_ticket_number()
                await db[collection_name].update_one(
                    {"id": ticket["id"]},
                    {"$set": {"ticket_number": num}}
                )
                updated += 1
                count += 1
            collection_stats[collection_name] = count
        except Exception as e:
            logging.warning(f"[Backfill] Skipped collection '{collection_name}': {e}")
            collection_stats[collection_name] = 0

    counter = await db.counters.find_one({"key": "ticket_number"}, {"_id": 0})
    next_num = str((counter or {}).get("seq", 0) + 1).zfill(4)
    return {
        "message": f"Assigned ticket IDs to {updated} tickets",
        "updated": updated,
        "breakdown": collection_stats,
        "next_ticket_number": next_num
    }



async def create_school_support_query(data: dict):
    query = SchoolSupportQuery(**data)  # noqa: F821
    doc = query.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    await db.school_support_queries.insert_one(doc)
    return {"message": "Query submitted successfully", "id": query.id}

# General Support Query (demo, ongoing classes, school, other)
@router.post("/support/query")
async def create_support_query(data: dict):
    data['id'] = str(uuid.uuid4())
    data['ticket_number'] = await get_next_ticket_number()
    data['status'] = 'open'
    data['created_at'] = datetime.now(timezone.utc).isoformat()
    await db.support_queries.insert_one(data)
    return {"message": "Query submitted successfully", "id": data['id'], "ticket_number": data['ticket_number']}

# Lightweight projection for Support Center list endpoints: excludes heavy nested
# arrays (`activity_history`, `comments`, `replies`, `notes`) that are fetched
# on-demand via GET /support/queries/{id} and /history when opening a ticket modal.
_SUPPORT_LIST_PROJECTION = {
    "_id": 0,
    "activity_history": 0,
    "comments": 0,
    "replies": 0,
    "notes": 0,
    "gmail.raw_html": 0,
    "gmail.body_html": 0,
    "gmail.raw": 0,
}


def _trim_ticket_for_list(doc: dict) -> dict:
    """Keep Support Center list payloads compact so page loads finish in <2s."""
    for field in ("message", "query_details", "details", "description"):
        val = doc.get(field)
        if isinstance(val, str) and len(val) > 500:
            doc[field] = val[:500] + "…"
            doc["_truncated"] = True
    return doc


def has_full_support_access(user: dict) -> bool:
    """Admins, super_admins, and dedicated Support roles (e.g. Customer Support)
    see the entire Support Center queue (including unassigned & all team queries).
    Other team members (Growth Partners, RMs, Sales, etc.) remain scoped to their own tickets."""
    if has_full_admin_access(user):
        return True
    role = (user.get("role") or "").strip().lower()
    if role in ("admin", "super_admin"):
        return True
    role_name = (user.get("role_name") or "").strip().lower()
    if "support" in role_name:
        return True
    perms = user.get("permissions") or []
    if "support.view_all" in perms:
        return True
    return False


def _mongo_truncate_expr(field: str, max_len: int = 500) -> dict:
    """Truncate long string fields inside MongoDB BEFORE sending over the wire."""
    ref = f"${field}"
    return {
        "$cond": [
            {"$and": [{"$eq": [{"$type": ref}, "string"]}, {"$gt": [{"$strLenCP": ref}, max_len]}]},
            {"$concat": [{"$substrCP": [ref, 0, max_len]}, "…"]},
            ref,
        ]
    }


def build_support_list_pipeline(query: dict, limit: int, sort_spec: Optional[dict] = None) -> list:
    """Shared indexed aggregation pipeline for Support Center list endpoints.
    Uses `src_created_idx` ($match -> $sort -> $limit), excludes heavy nested arrays
    and full Gmail bodies (keeping only `gmail.gmail_url`), and truncates long text
    fields inside MongoDB before wire transfer."""
    return [
        {"$match": query},
        {"$sort": sort_spec or {"created_at": -1}},
        {"$limit": limit},
        {"$set": {
            "on_hold_at": {
                "$ifNull": [
                    "$hold_started_at",
                    {"$ifNull": [
                        "$last_on_hold_at",
                        {"$let": {
                            "vars": {
                                "holds": {
                                    "$filter": {
                                        "input": {"$ifNull": ["$activity_history", []]},
                                        "as": "ev",
                                        "cond": {"$eq": ["$$ev.new_status", "on_hold"]},
                                    }
                                }
                            },
                            "in": {"$arrayElemAt": [{"$reverseArray": "$$holds.date"}, 0]},
                        }},
                    ]},
                ]
            }
        }},
        {"$project": {
            "_id": 0,
            "activity_history": 0,
            "comments": 0,
            "replies": 0,
            "notes": 0,
            "transcript": 0,
            "gmail.raw_html": 0,
            "gmail.body_html": 0,
            "gmail.raw": 0,
            "gmail.body_text": 0,
            "gmail.text": 0,
            "gmail.headers": 0,
            "gmail.snippet": 0,
            "gmail.attachments": 0,
        }},
        {"$set": {
            "_truncated": {
                "$or": [
                    {"$and": [{"$eq": [{"$type": "$message"}, "string"]}, {"$gt": [{"$strLenCP": "$message"}, 400]}]},
                    {"$and": [{"$eq": [{"$type": "$query_details"}, "string"]}, {"$gt": [{"$strLenCP": "$query_details"}, 400]}]},
                    {"$and": [{"$eq": [{"$type": "$details"}, "string"]}, {"$gt": [{"$strLenCP": "$details"}, 400]}]},
                    {"$and": [{"$eq": [{"$type": "$description"}, "string"]}, {"$gt": [{"$strLenCP": "$description"}, 400]}]},
                ]
            },
            "message": _mongo_truncate_expr("message", 400),
            "query_details": _mongo_truncate_expr("query_details", 400),
            "details": _mongo_truncate_expr("details", 400),
            "description": _mongo_truncate_expr("description", 400),
            "gmail": {
                "$cond": [
                    {"$eq": [{"$type": "$gmail"}, "object"]},
                    {"gmail_url": "$gmail.gmail_url"},
                    "$$REMOVE",
                ]
            },
        }},
    ]


async def fetch_support_collection_for_list(collection, base_query: dict, status: Optional[str], limit: int) -> list:
    """Fetch Support Center list items without EVER dropping open/in_progress/on_hold/overdue tickets.
    When no explicit `status` filter is supplied, fetches ALL active tickets in parallel with
    the most recent `limit` closed/resolved tickets (so high recent closed volume can never
    push older active/on-hold tickets out of the response)."""
    if status:
        q = dict(base_query)
        q["status"] = status
        return await collection.aggregate(build_support_list_pipeline(q, limit)).to_list(limit)

    active_filter = {"status": {"$nin": ["resolved", "closed"]}}
    closed_filter = {"status": {"$in": ["resolved", "closed"]}}
    if base_query:
        active_q = {"$and": [base_query, active_filter]}
        closed_q = {"$and": [base_query, closed_filter]}
    else:
        active_q = active_filter
        closed_q = closed_filter

    closed_sort = {"resolved_at": -1, "updated_at": -1, "created_at": -1}
    active_docs, closed_docs = await asyncio.gather(
        collection.aggregate(build_support_list_pipeline(active_q, 500)).to_list(500),
        collection.aggregate(build_support_list_pipeline(closed_q, limit, sort_spec=closed_sort)).to_list(limit),
    )
    return active_docs + closed_docs


def _parse_dt_utc(val) -> Optional[datetime]:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str) and val:
        try:
            s = val[:-1] + "+00:00" if val.endswith("Z") else val
            dt = datetime.fromisoformat(s)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            return None
    return None


def _unassigned_clause() -> dict:
    return {"$or": [{"assigned_to": None}, {"assigned_to": ""}, {"assigned_to": {"$exists": False}}]}


def _assigned_to_clause(assigned_to: Optional[str]) -> Optional[dict]:
    val = (assigned_to or "").strip()
    if not val or val == "all":
        return None
    if val == "unassigned":
        return _unassigned_clause()
    return {"assigned_to": val}


def build_user_support_visibility_clause(user: dict) -> dict:
    """Build visibility filter across all user identifiers for non-full-access users."""
    idents = list(get_user_identifiers(user))
    if not idents:
        return {"_id": None}
    return {
        "$or": [
            {"assigned_to": {"$in": idents}},
            {"viewers": {"$in": idents}},
            {"created_by": {"$in": idents}},
            {"added_by": {"$in": idents}},
            {"team_user_id": {"$in": idents}},
        ]
    }


@router.get("/support/queries")
async def get_support_queries(
    status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    source: Optional[str] = None,
    query_type: Optional[str] = None,
    user_type: Optional[str] = None,
    search: Optional[str] = None,
    my_tickets: bool = False,
    limit: int = Query(250, ge=1, le=500),
    user: dict = Depends(get_current_user)
):
    """Get support queries - filters by assigned_to, viewers, creator, or team_user_id for non-admin/non-support users"""
    include_src, src_extra = _source_extra_filter("support_queries", source)
    if not include_src:
        return []

    clauses = []
    if src_extra:
        clauses.append(src_extra)

    if my_tickets or not has_full_support_access(user):
        clauses.append(build_user_support_visibility_clause(user))

    assignee_clause = _assigned_to_clause(assigned_to)
    if assignee_clause:
        clauses.append(assignee_clause)
    qt_clause = _query_type_clause("support_queries", query_type)
    if qt_clause:
        clauses.append(qt_clause)
    ut_clause = _user_type_clause("support_queries", user_type)
    if ut_clause:
        clauses.append(ut_clause)
    sc = _search_clause(search)
    if sc:
        clauses.append(sc)

    query = clauses[0] if len(clauses) == 1 else ({"$and": clauses} if clauses else {})
    return await fetch_support_collection_for_list(db.support_queries, query, status, limit)


def _source_extra_filter(source: str, src_filter: Optional[str]) -> tuple[bool, Optional[dict]]:
    """Return (include_this_source, extra_match_dict) for a Support Center source filter."""
    sf = (src_filter or "").strip()
    if not sf or sf == "all":
        return True, None
    mapping = {
        "inquiry": ("inquiry", None),
        "user_support": ("support_queries", {"type": {"$ne": "educator_query"}}),
        "educator": ("support_queries", {"type": "educator_query"}),
        "tracking_page": ("tracking_page", None),
        "legacy": ("legacy", None),
    }
    target, extra = mapping.get(sf, (None, None))
    if not target:
        return True, None
    return (source == target), extra


def _user_type_clause(source: str, user_type: Optional[str]) -> Optional[dict]:
    ut = (user_type or "").strip()
    if not ut or ut == "all":
        return None
    if source == "tracking_page":
        return None if ut == "school" else {"_id": None}
    if source == "legacy":
        if ut == "student":
            return {"$or": [{"user_type": "student"}, {"user_type": None}, {"user_type": ""}, {"user_type": {"$exists": False}}]}
        return {"user_type": ut}
    if source == "support_queries":
        if ut == "educator":
            return {"$or": [{"inquiry_type": "educator"}, {"type": "educator_query"}]}
        if ut == "student":
            return {
                "$and": [
                    {"type": {"$ne": "educator_query"}},
                    {"$or": [{"inquiry_type": "student"}, {"inquiry_type": None}, {"inquiry_type": ""}, {"inquiry_type": {"$exists": False}}]},
                ]
            }
        return {"inquiry_type": ut}
    # inquiry_queries
    return {"inquiry_type": ut}


def _query_type_clause(source: str, query_type: Optional[str]) -> Optional[dict]:
    qt = (query_type or "").strip()
    if not qt:
        return None
    if source == "legacy":
        return {"type": qt} if qt != "other" else {"$or": [{"type": "other"}, {"type": None}, {"type": ""}, {"type": {"$exists": False}}]}
    if source == "tracking_page":
        return {"query_type": qt} if qt != "other" else {"$or": [{"query_type": "other"}, {"query_type": None}, {"query_type": ""}, {"query_type": {"$exists": False}}]}
    if source == "support_queries":
        return {"$or": [{"category": qt}, {"main_category": qt}, {"query_type": qt}]}
    return {"query_type": qt}


def _search_clause(search: Optional[str]) -> Optional[dict]:
    q = (search or "").strip()
    if not q:
        return None
    esc = re.escape(q)
    rx = {"$regex": esc, "$options": "i"}
    fields = [
        "name", "educator_name", "contact_name", "school_name",
        "phone", "educator_phone", "contact_phone",
        "email", "educator_email", "contact_email",
        "query_details", "message", "details", "description", "query",
        "ticket_number",
    ]
    ors = [{f: rx} for f in fields]
    if q.lstrip("#").isdigit():
        ors.append({"ticket_number": int(q.lstrip("#"))})
    return {"$or": ors}


@router.get("/support/counts")
async def get_support_counts(
    assigned_to: Optional[str] = None,
    source: Optional[str] = None,
    query_type: Optional[str] = None,
    user_type: Optional[str] = None,
    search: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Return exact live Support Center tab counts across all 4 ticket sources,
    honoring active filters (assignee, source, query_type, user_type, search)."""
    full_access = has_full_support_access(user)
    visibility_clause = None if full_access else build_user_support_visibility_clause(user)

    assignee_clause = _assigned_to_clause(assigned_to)
    search_clause = _search_clause(search)

    def _build_source_query(source_key: str, base_extra: Optional[dict] = None) -> Optional[dict]:
        include, src_extra = _source_extra_filter(source_key, source)
        if not include:
            return None
        clauses = []
        if base_extra:
            clauses.append(base_extra)
        if src_extra:
            clauses.append(src_extra)
        if visibility_clause is not None:
            clauses.append(visibility_clause)
        if assignee_clause:
            clauses.append(assignee_clause)
        qt_clause = _query_type_clause(source_key, query_type)
        if qt_clause:
            clauses.append(qt_clause)
        ut_clause = _user_type_clause(source_key, user_type)
        if ut_clause:
            clauses.append(ut_clause)
        if search_clause:
            clauses.append(search_clause)
        if not clauses:
            return {}
        return clauses[0] if len(clauses) == 1 else {"$and": clauses}

    def _with_status(base: dict, status_expr: dict) -> dict:
        return {"$and": [base, status_expr]} if base else dict(status_expr)

    source_specs = [
        ("support_queries", db.support_queries, None),
        ("inquiry", db.inquiry_queries, None),
        ("legacy", db.support_tickets, {
            "source": {"$ne": "tracking_page"},
            "_source_collection": {"$nin": ["support_queries", "inquiry_queries"]},
        }),
        ("tracking_page", db.support_tickets, {
            "source": "tracking_page",
            "_source_collection": {"$nin": ["support_queries", "inquiry_queries"]},
        }),
    ]

    active_proj = {"_id": 0, "id": 1, "status": 1, "created_at": 1, "paused_seconds": 1}
    active_expr = {"status": {"$in": ["new", "open", "in_progress"]}}
    hold_expr = {"status": "on_hold"}
    closed_expr = {"status": {"$in": ["resolved", "closed"]}}

    active_tasks = []
    hold_tasks = []
    closed_tasks = []
    for src_key, coll, extra in source_specs:
        q = _build_source_query(src_key, extra)
        if q is None:
            continue
        active_tasks.append(coll.find(_with_status(q, active_expr), active_proj).to_list(1000))
        hold_tasks.append(coll.count_documents(_with_status(q, hold_expr)))
        closed_tasks.append(coll.count_documents(_with_status(q, closed_expr)))

    n = len(active_tasks)
    if n == 0:
        return {"new_count": 0, "overdue_count": 0, "on_hold_count": 0, "closed_count": 0}

    results = await asyncio.gather(*(active_tasks + hold_tasks + closed_tasks))
    active_lists = results[:n]
    hold_counts = results[n : 2 * n]
    closed_counts = results[2 * n : 3 * n]

    seen_ids = set()
    now_utc = datetime.now(timezone.utc)
    new_count = 0
    overdue_count = 0
    for doc_list in active_lists:
        for doc in doc_list:
            doc_id = doc.get("id")
            if doc_id and doc_id in seen_ids:
                continue
            if doc_id:
                seen_ids.add(doc_id)
            created_dt = _parse_dt_utc(doc.get("created_at"))
            is_overdue = False
            if created_dt:
                paused_sec = float(doc.get("paused_seconds") or 0)
                elapsed_sec = (now_utc - created_dt).total_seconds() - paused_sec
                is_overdue = elapsed_sec > 86400
            if is_overdue:
                overdue_count += 1
            else:
                new_count += 1

    return {
        "new_count": new_count,
        "overdue_count": overdue_count,
        "on_hold_count": sum(hold_counts),
        "closed_count": sum(closed_counts),
    }

@router.patch("/support/queries/{query_id}")
async def update_support_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update a support query status (works across support_queries, inquiry_queries, and legacy support_tickets)."""
    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    update_data["updated_by"] = user.get("email", "admin")

    # Pre-fetch the doc once across the unified support_tickets collection so
    # tickets from any source (support_queries / inquiry_queries / legacy) always update.
    new_status = data.get("status")
    existing = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Query not found")
    prev_status = existing.get("status")

    # ── Hold lifecycle: pause resolution timer ─────────────────────────────
    # When status → on_hold: stamp hold_started_at + hold_reason.
    # When status → away from on_hold: accumulate (now - hold_started_at) into paused_seconds.
    if new_status is not None:
        now_iso = datetime.now(timezone.utc).isoformat()

        if new_status == "on_hold" and prev_status != "on_hold":
            update_data["hold_started_at"] = now_iso
            update_data["last_on_hold_at"] = now_iso
            update_data["hold_reason"] = data.get("hold_reason") or existing.get("hold_reason") or "Other"
        elif prev_status == "on_hold" and new_status != "on_hold":
            try:
                if existing.get("hold_started_at"):
                    held = (datetime.now(timezone.utc) - datetime.fromisoformat(existing["hold_started_at"].replace("Z", "+00:00"))).total_seconds()
                    update_data["paused_seconds"] = int(existing.get("paused_seconds", 0) + max(0, held))
            except Exception:
                pass
            update_data["hold_started_at"] = None  # clear

    # Auto-set resolved_at when status → resolved/closed (if not already set)
    if data.get("status") in ("resolved", "closed"):
        if not existing.get("resolved_at"):
            update_data["resolved_at"] = datetime.now(timezone.utc).isoformat()
    elif data.get("status") in ("new", "open", "in_progress"):
        # Re-opened — clear resolved_at so resolution-time recalculates on next close
        update_data["resolved_at"] = None

    # Track status change in activity history
    if "status" in data:
        activity = {
            "type": "status_change",
            "new_status": data["status"],
            "by": user.get("name", user.get("email", "admin")),
            "date": datetime.now(timezone.utc).isoformat()
        }
        if data.get("status") == "on_hold" and data.get("hold_reason"):
            activity["hold_reason"] = data["hold_reason"]
        await db.support_tickets.update_one(
            {"id": query_id},
            {"$set": update_data, "$push": {"activity_history": activity}}
        )
    else:
        await db.support_tickets.update_one({"id": query_id}, {"$set": update_data})

    # ── Customer status-change email ────────────────────────────────────────
    # Fires ONLY on actual transitions (prev != new) into one of:
    # in_progress · on_hold · resolved · closed. Replied & sent only if a
    # customer email is on file. Failures are logged but don't break the
    # status update — the admin's primary action still succeeds.
    if (
        new_status
        and existing
        and prev_status != new_status
        and new_status in ("in_progress", "on_hold", "resolved", "closed")
    ):
        ticket_for_mail = {**existing, **update_data}
        hold_reason = data.get("hold_reason") or existing.get("hold_reason")
        # Run in the background so the admin's PATCH returns instantly
        asyncio.create_task(_send_customer_status_email(
            ticket=ticket_for_mail,
            new_status=new_status,
            hold_reason=hold_reason,
            admin_name=user.get("name") or user.get("email") or "OLL Support",
        ))

    # ── Live Two-Way Sync to Franchise CRM & Telecalling ────────────
    franchise_lead_id = (existing or {}).get("franchise_lead_id") or update_data.get("franchise_lead_id")
    if franchise_lead_id and new_status:
        try:
            status_map = {
                "in_progress": "contacted",
                "on_hold": "follow_up",
                "resolved": "demo_done",
                "closed": "won",
                "open": "new",
            }
            lead_new_status = status_map.get(new_status)
            if lead_new_status:
                now_iso = datetime.now(timezone.utc).isoformat()
                comment_text = f"Support Center ticket status updated to '{new_status}' by {user.get('name') or user.get('email', 'Assignee')}."
                await db.franchise_leads.update_one(
                    {"id": franchise_lead_id},
                    {
                        "$set": {"status": lead_new_status, "updated_at": now_iso},
                        "$push": {
                            "comments": {
                                "id": str(uuid.uuid4()),
                                "user_name": user.get("name") or user.get("email"),
                                "text": comment_text,
                                "created_at": now_iso,
                            }
                        }
                    }
                )
                tc_status_map = {
                    "in_progress": "contacted",
                    "on_hold": "follow_up",
                    "resolved": "meeting_done",
                    "closed": "converted",
                    "open": "new",
                }
                tc_st = tc_status_map.get(new_status, "contacted")
                await db.telecalling_contacts.update_one(
                    {"$or": [{"franchise_lead_id": franchise_lead_id}, {"id": franchise_lead_id}]},
                    {"$set": {"status": tc_st, "call_picked": "yes", "updated_at": now_iso}}
                )
        except Exception as sync_err:
            logger.warning(f"Error syncing support ticket status to franchise lead: {sync_err}")

    return {"message": "Query updated successfully"}


async def _send_customer_status_email(ticket: dict, new_status: str, hold_reason: Optional[str], admin_name: str):
    """Send a status-change notification to the customer via Resend.

    Templates per status:
      - in_progress: "We're working on it"
      - on_hold:     "Paused — here's why" (uses hold_reason)
      - resolved:    "Resolved — please confirm"
      - closed:      same as resolved but final
    Silent no-op if no customer email is on file.
    """
    customer_email = (ticket.get("email") or "").strip()
    if not customer_email or "@" not in customer_email:
        return
    try:
        if not await ensure_resend_api_key():
            return
        first_name = (ticket.get("name") or "there").split()[0]
        ticket_no = ticket.get("ticket_number") or (ticket.get("id") or "")[:8].upper()
        query_type_label = (ticket.get("query_type") or "support").replace("_", " ").title()

        copy = {
            "in_progress": {
                "subject": f"Update on your query — Ticket #{ticket_no} | In Progress",
                "headline": "We're now working on this",
                "body_html": f"<p>Good news — our team has picked up your query and we are actively working on it.</p>"
                             f"<p>We'll come back to you with a resolution as soon as possible. If you'd like to add any extra context, "
                             f"just reply to this email.</p>",
                "body_text": "Good news — our team has picked up your query and we are actively working on it. "
                             "We'll come back to you with a resolution as soon as possible. If you'd like to add any extra context, "
                             "just reply to this email.",
                "accent": "#2563eb",
            },
            "on_hold": {
                "subject": f"Your query is on hold — Ticket #{ticket_no}",
                "headline": "We've placed this on hold",
                "body_html": f"<p>We're temporarily pausing work on this ticket while we wait on some information from your side.</p>"
                             + (f"<p><strong>Reason:</strong> {hold_reason}</p>" if hold_reason else "")
                             + "<p>Please reply to this email with the details — we'll resume the moment we hear from you.</p>",
                "body_text": "We're temporarily pausing work on this ticket while we wait on some information from your side.\n"
                             + (f"Reason: {hold_reason}\n" if hold_reason else "")
                             + "Please reply to this email with the details — we'll resume the moment we hear from you.",
                "accent": "#d97706",
            },
            "resolved": {
                "subject": f"Resolved — Ticket #{ticket_no} | OLL Support",
                "headline": "Your query has been resolved",
                "body_html": "<p>Your query has been marked <strong>resolved</strong>. If everything looks good on your side, no further "
                             "action is needed — this thread will close automatically.</p>"
                             "<p>If anything is still pending, simply reply to this email and we'll re-open the ticket.</p>",
                "body_text": "Your query has been marked resolved. If everything looks good on your side, no further action is needed — "
                             "this thread will close automatically. If anything is still pending, simply reply to this email and we'll "
                             "re-open the ticket.",
                "accent": "#15803d",
            },
            "closed": {
                "subject": f"Closed — Ticket #{ticket_no} | OLL Support",
                "headline": "This ticket is now closed",
                "body_html": "<p>This ticket has been closed. Thank you for reaching out to OLL.</p>"
                             "<p>Need help with something new? Just reply to this email or write to "
                             "<a href='mailto:info@oll.co'>info@oll.co</a> and we'll open a fresh ticket.</p>",
                "body_text": "This ticket has been closed. Thank you for reaching out to OLL.\n"
                             "Need help with something new? Just reply to this email or write to info@oll.co and we'll open a fresh ticket.",
                "accent": "#475569",
            },
        }[new_status]

        html_body = f"""
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1a202c;">
            <h2 style="color: {copy['accent']}; margin-bottom: 8px;">{copy['headline']} — Ticket #{ticket_no}</h2>
            <p>Hi {first_name},</p>
            {copy['body_html']}
            <div style="background: #f6f8fa; padding: 14px 18px; border-radius: 10px; margin: 18px 0; border-left: 4px solid {copy['accent']};">
                <p style="margin: 4px 0;"><strong>Ticket #</strong> {ticket_no}</p>
                <p style="margin: 4px 0;"><strong>Category:</strong> {query_type_label}</p>
                <p style="margin: 4px 0;"><strong>Updated by:</strong> {admin_name}</p>
            </div>
            <p style="margin-top: 28px;">Warm regards,<br><strong>OLL Support Team</strong><br><a href="https://oll.co" style="color: #1E3A5F;">oll.co</a></p>
        </div>
        """
        plain_body = (
            f"Hi {first_name},\n\n"
            f"{copy['body_text']}\n\n"
            f"Ticket #: {ticket_no}\n"
            f"Category: {query_type_label}\n"
            f"Updated by: {admin_name}\n\n"
            f"Warm regards,\nOLL Support Team\nhttps://oll.co"
        )
        await asyncio.to_thread(resend.Emails.send, {
            "from": SENDER_EMAIL,
            "to": [customer_email],
            "subject": copy["subject"],
            "html": html_body,
            "text": plain_body,
            "reply_to": ["info@oll.co"],
            "headers": {"List-Unsubscribe": "<mailto:unsubscribe@oll.co>"},
        })
        # Persist the last status-update notification on the ticket for audit
        await db.support_queries.update_one(
            {"id": ticket["id"]},
            {"$set": {
                "last_status_email_at": datetime.now(timezone.utc).isoformat(),
                "last_status_email_to": customer_email,
                "last_status_email_status": new_status,
            }},
        )
        print(f"[support/status-email] sent '{new_status}' email to {customer_email} for ticket #{ticket_no}")
    except Exception as e:
        print(f"[support/status-email] failed for {customer_email}: {e}")
        try:
            await db.support_queries.update_one(
                {"id": ticket["id"]},
                {"$set": {"last_status_email_error": str(e)[:200]}},
            )
        except Exception:
            pass

@router.post("/support/queries/{query_id}/assign")
async def assign_support_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Assign a support query to a user with optional deadline and send notifications"""
    assigned_to = data.get("assigned_to")
    deadline = data.get("deadline")  # ISO format datetime string
    
    # Get the query (across support_queries, inquiry_queries, or legacy support_tickets)
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    # Handle unassign case
    if not assigned_to or assigned_to == "":
        await db.support_tickets.update_one(
            {"id": query_id}, 
            {"$set": {"assigned_to": None, "deadline": None}}
        )
        return {"message": "Query unassigned"}
    
    assignee = await _resolve_assignee(assigned_to)
    assignee_name = assignee.get("name", "Team Member") if assignee else "Unknown"

    update_data = {
        "assigned_to": assigned_to,
        "assigned_to_name": assignee_name,
        "assigned_at": datetime.now(timezone.utc).isoformat(),
        "assigned_by": user.get("email", "admin"),
        "deadline": deadline,
        "status": "in_progress" if query.get("status") == "open" else query.get("status")
    }
    activity = {
        "type": "assigned",
        "assigned_to": assigned_to,
        "assigned_to_name": assignee_name,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    await db.support_tickets.update_one(
        {"id": query_id}, 
        {"$set": update_data, "$push": {"activity_history": activity}}
    )

    notif_result = await send_assignment_notifications(
        query, assignee, assignee_name, query_id, deadline,
        assigned_by=user.get("name") or user.get("email"),
        include_inapp=True,
        assigned_by_id=str(user.get("id") or ""),
    )
    return {
        "message": "Query assigned successfully",
        "assigned_to": assigned_to,
        "notifications": notif_result,
    }


async def _resolve_assignee(user_id: str):
    assignee = await db.team_users.find_one({"id": user_id}, {"_id": 0})
    if not assignee:
        assignee = await db.center_users.find_one({"id": user_id}, {"_id": 0})
    if not assignee:
        assignee = await db.admins.find_one({"id": user_id}, {"_id": 0})
    # Future-Skills centre owners live in a separate collection — their
    # `id` is the centre's id and login credentials sit on the same doc.
    if not assignee:
        fs = await db.future_skills_centers.find_one({"id": user_id}, {"_id": 0})
        if fs:
            assignee = {
                "id":    fs.get("id"),
                "name":  fs.get("owner_name") or fs.get("name") or "Centre Owner",
                "email": fs.get("owner_email") or "",
                "phone": fs.get("owner_phone") or fs.get("phone") or "",
                "role":  "fs_center_owner",
                "center_id":   fs.get("id"),
                "center_name": fs.get("name"),
                "is_active":   fs.get("is_active", True),
            }
    return assignee


@router.get("/support/assignees")
async def get_support_assignees(user: dict = Depends(get_current_user)):
    """Unified assignee list for the Support module: team users + admins +
    Future-Skills centre owners. Used by the assignee dropdown so a
    support query can be routed to a centre-owner login directly.
    """
    out: list[dict] = []
    async for t in db.team_users.find({}, {"_id": 0, "password_hash": 0}):
        if not t.get("is_active", True):
            continue
        out.append({
            "id":    t.get("id"),
            "name":  t.get("name") or t.get("username") or t.get("email") or "Team Member",
            "email": t.get("email"),
            "phone": t.get("phone"),
            "role":  t.get("role") or "team_member",
            "type":  "team_user",
            "center_id":   t.get("center_id"),
            "center_name": t.get("center_name"),
        })
    async for fs in db.future_skills_centers.find(
        {"owner_email": {"$exists": True, "$ne": ""}},
        {"_id": 0, "id": 1, "name": 1, "owner_name": 1, "owner_email": 1, "owner_phone": 1, "is_active": 1},
    ):
        if not fs.get("is_active", True):
            continue
        if not fs.get("owner_email"):
            continue
        out.append({
            "id":    fs.get("id"),
            "name":  fs.get("owner_name") or fs.get("name") or "Centre Owner",
            "email": fs.get("owner_email"),
            "phone": fs.get("owner_phone", ""),
            "role":  "fs_center_owner",
            "type":  "fs_center",
            "center_id":   fs.get("id"),
            "center_name": fs.get("name"),
        })
    return out


async def send_assignment_notifications(
    query: dict,
    assignee: dict,
    assignee_name: str,
    query_id: str,
    deadline,
    assigned_by: str = None,
    include_inapp: bool = False,
    assigned_by_id: str = "",
):
    """Shared helper — fires WhatsApp + Email when a query is assigned.

    Used by /support/queries/{id}/assign, /inquiry/queries/{id}/assign,
    /support/tracking-tickets/{id}/assign, /support/tickets/{id}, and
    /support/queries/create so every assignment path notifies via both
    WhatsApp and Email.

    Returns a status dict so callers can surface delivery problems to the admin
    UI (e.g. AiSensy credit exhausted, missing phone, Resend failure):
        { "whatsapp": {"sent": bool, "message": str},
          "email":    {"sent": bool, "message": str} }
    """
    result = {
        "whatsapp": {"sent": False, "message": "not attempted"},
        "email": {"sent": False, "message": "not attempted"},
    }
    if not assignee:
        result["whatsapp"]["message"] = "assignee not found"
        result["email"]["message"] = "assignee not found"
        return result

    assignee_phone = assignee.get("phone", "")
    assignee_email = assignee.get("email", "")

    print(f"[ASSIGN] Notify {assignee_name} (phone={assignee_phone}, email={assignee_email})")

    # WhatsApp notification (template: ticket_assigned → AiSensy `support_ticket_added`)
    # Template order: [{{1}} ID, {{2}} Priority, {{3}} User_type, {{4}} Ticket related to, {{5}} Details]
    from .notifications import build_support_ticket_whatsapp_params
    wa_params = build_support_ticket_whatsapp_params(query, fallback_id=query_id)

    if assignee_phone and str(assignee_phone).strip() not in ['None', '', 'null']:
        try:
            wa_result = await send_whatsapp_notification(
                assignee_phone, "ticket_assigned",
                params=wa_params,
                user_name=assignee_name or "Clone Futura Live Solutions Ltd"
            )
            result["whatsapp"] = {
                "sent": bool(wa_result.get("success")),
                "message": wa_result.get("message", ""),
            }
            print(f"[ASSIGN] WhatsApp → {assignee_phone}: {wa_result}")
        except Exception as e:
            result["whatsapp"] = {"sent": False, "message": f"exception: {e}"}
            print(f"[ASSIGN] WhatsApp failed: {e}")
    else:
        result["whatsapp"]["message"] = "assignee has no phone number on file"
        # Fallback: notify admin phones
        try:
            admin_phones_doc = await db.settings.find_one({"key": "admin_notification_phones"})
            admin_phones = admin_phones_doc.get("value", []) if admin_phones_doc else []
            for phone in admin_phones:
                await send_whatsapp_notification(
                    phone, "ticket_assigned",
                    params=wa_params,
                    user_name=assignee_name or "Clone Futura Live Solutions Ltd"
                )
        except Exception as e:
            print(f"[ASSIGN] Admin fallback WhatsApp failed: {e}")

    # Email notification via Resend (shared rich template)
    ticket_for_email = dict(query)
    if not ticket_for_email.get("id"):
        ticket_for_email["id"] = query_id
    assignee_for_email = dict(assignee)
    if not assignee_for_email.get("name"):
        assignee_for_email["name"] = assignee_name
    result["email"] = await send_support_ticket_assignment_email(
        ticket=ticket_for_email,
        assignee=assignee_for_email,
        deadline=deadline,
        assigned_by=assigned_by,
    )

    if include_inapp and assignee.get("id"):
        try:
            from .inapp_notifications import create_notification
            tlabel = query.get("ticket_number") or query_id[:8]
            subject_label = (
                query.get("subject")
                or query.get("name")
                or query.get("query_type")
                or "Support Query"
            )
            await create_notification(
                user_id=str(assignee["id"]),
                type_="ticket_assigned",
                title=f"Ticket #{tlabel} Assigned",
                message=f"Ticket #{tlabel}: {subject_label} assigned to you" + (f" by {assigned_by}" if assigned_by else ""),
                actor_id=str(assigned_by_id or ""),
                cta_path="/admin/support",
            )
        except Exception as e:
            print(f"[ASSIGN] In-app notification failed: {e}")

    return result

@router.post("/support/queries/{query_id}/notes")
async def add_query_note(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Add a note to a support query"""
    note = {
        "id": str(uuid.uuid4()),
        "text": data.get("text", ""),
        "by": user.get("name", user.get("email", "admin")),
        "by_id": user.get("id", user.get("email")),
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    
    # Add note and activity history entry
    activity = {
        "type": "note_added",
        "note_id": note["id"],
        "note_preview": note["text"][:100] if note["text"] else "",
        "by": note["by"],
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    result = await db.support_tickets.update_one(
        {"id": query_id},
        {
            "$push": {"notes": note, "activity_history": activity},
            "$set": {"updated_at": datetime.now(timezone.utc).isoformat(), "latest_note": note["text"]}
        }
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Query not found")
    return {"message": "Note added successfully", "note": note}

@router.delete("/support/queries/{query_id}/notes/{note_id}")
async def delete_query_note(query_id: str, note_id: str, user: dict = Depends(get_current_user)):
    """Delete a note from a support query"""
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    # Add activity history entry
    activity = {
        "type": "note_deleted",
        "note_id": note_id,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    await db.support_tickets.update_one(
        {"id": query_id},
        {
            "$pull": {"notes": {"id": note_id}},
            "$push": {"activity_history": activity},
            "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}
        }
    )
    return {"message": "Note deleted successfully"}

@router.get("/support/queries/{query_id}")
async def get_query_by_id(query_id: str, user: dict = Depends(get_current_user)):
    """Get a single support query with all its data including replies (works across all ticket collections)."""
    for col in (db.support_tickets, db.support_queries, db.inquiry_queries):
        query = await col.find_one({"id": query_id}, {"_id": 0})
        if query:
            return query
    raise HTTPException(status_code=404, detail="Query not found")


@router.post("/support/queries/{query_id}/replies")
async def add_query_reply(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Add a reply to a support query (chat-style)"""
    reply = {
        "id": str(uuid.uuid4()),
        "text": data.get("text", ""),
        "by": user.get("name", user.get("email", "admin")),
        "by_id": user.get("id", user.get("email")),
        "role": user.get("role", "admin"),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "attachment": data.get("attachment")  # {url, filename, original_name, type}
    }
    
    # Add reply and activity history entry
    activity = {
        "type": "reply_added",
        "reply_id": reply["id"],
        "reply_preview": reply["text"][:100] if reply["text"] else "",
        "by": reply["by"],
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    # Update query - also set status to in_progress if currently new
    update = {
        "$push": {"replies": reply, "activity_history": activity},
        "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}
    }
    
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    if query.get("status") in ("new", "open"):
        update["$set"]["status"] = "in_progress"
    
    await db.support_tickets.update_one({"id": query_id}, update)
    
    # Send email notifications to assignee and viewers (fire-and-forget)
    if query:
        try:
            task = asyncio.create_task(_send_reply_notifications(query, reply, user))
            task.add_done_callback(lambda t: print(f"[REPLY_NOTIFY] Task done: {t.exception() if t.exception() else 'OK'}") if t.done() else None)
        except Exception as e:
            print(f"[REPLY_NOTIFY] Failed to create notification task: {e}")
    
    return {"message": "Reply added successfully", "reply": reply}


async def _send_reply_notifications(query: dict, reply: dict, replier: dict):
    """Send email notifications to assignee and viewers about a new reply"""
    try:
        await ensure_resend_api_key()
        if not resend.api_key:
            print("[REPLY_NOTIFY] Resend API key not configured, skipping email")
            return
        
        # Collect recipient emails (exclude the person who wrote the reply)
        replier_id = replier.get("id", replier.get("email"))
        recipients = []
        
        # Re-fetch query to get latest assigned_to (may have been updated just before reply)
        fresh_query = await db.support_queries.find_one({"id": query.get("id")}, {"_id": 0})
        if fresh_query:
            query = fresh_query
        
        # 1. Get assignee email
        assigned_to = query.get("assigned_to")
        if assigned_to and assigned_to != replier_id:
            assignee = await db.team_users.find_one({"id": assigned_to}, {"_id": 0})
            if not assignee:
                assignee = await db.admins.find_one({"id": assigned_to}, {"_id": 0})
            if assignee and assignee.get("email"):
                recipients.append({"email": assignee["email"], "name": assignee.get("name", "Team Member"), "role": "Assignee"})
        
        # 2. Get viewer emails
        viewer_ids = query.get("viewers", [])
        for vid in viewer_ids:
            if vid == replier_id:
                continue
            # Skip if already added as assignee
            if vid == assigned_to:
                continue
            viewer = await db.team_users.find_one({"id": vid}, {"_id": 0})
            if not viewer:
                viewer = await db.admins.find_one({"id": vid}, {"_id": 0})
            if viewer and viewer.get("email"):
                recipients.append({"email": viewer["email"], "name": viewer.get("name", "Team Member"), "role": "Viewer"})
        
        if not recipients:
            print(f"[REPLY_NOTIFY] No recipients for query {query.get('id', '')[:8]}")
            return
        
        # Build email
        query_type = query.get("query_type", "Support Request").replace("_", " ").title()
        customer_name = query.get("name", "Customer")
        ticket_id = query.get("id", "")[:8].upper()
        reply_text = reply.get("text", "No text")
        reply_by = reply.get("by", "Team")
        reply_time = reply.get("created_at", "")[:16].replace("T", " ")
        subject_line = query.get("subject", query_type)
        attachment_info = ""
        if reply.get("attachment"):
            att = reply["attachment"]
            attachment_info = f"""
            <div style="background: #e8f4fd; padding: 10px; border-radius: 6px; margin-top: 10px;">
                <p style="margin: 0; font-size: 13px; color: #1E3A5F;">
                    <strong>Attachment:</strong> {att.get('original_name', att.get('filename', 'File'))}
                </p>
            </div>
            """
        
        to_emails = [r["email"] for r in recipients]
        
        html_content = f"""
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 20px 30px; border-radius: 10px 10px 0 0;">
                <h2 style="color: white; margin: 0; font-size: 20px;">New Reply on Ticket #{ticket_id}</h2>
                <p style="color: #b0c4de; margin: 5px 0 0; font-size: 13px;">{subject_line}</p>
            </div>
            <div style="background: #ffffff; padding: 25px 30px; border: 1px solid #e5e7eb; border-top: none;">
                <div style="background: #f8f9fa; padding: 15px; border-radius: 8px; border-left: 4px solid #1E3A5F; margin-bottom: 20px;">
                    <p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">
                        <strong style="color: #1E3A5F;">{reply_by}</strong> replied on {reply_time}
                    </p>
                    <p style="margin: 0; font-size: 14px; color: #374151; line-height: 1.6; white-space: pre-wrap;">{reply_text}</p>
                    {attachment_info}
                </div>
                <div style="background: #f0f0f0; padding: 12px 15px; border-radius: 8px; margin-bottom: 15px;">
                    <p style="margin: 0; font-size: 12px; color: #6b7280;">
                        <strong>Customer:</strong> {customer_name} &nbsp;|&nbsp;
                        <strong>Type:</strong> {query_type} &nbsp;|&nbsp;
                        <strong>Priority:</strong> {query.get('priority', 'normal').upper()}
                    </p>
                </div>
                <p style="margin: 0; font-size: 13px; color: #6b7280;">
                    Log in to the <a href="https://oll.co/admin/support" style="color: #1E3A5F; text-decoration: underline;">Support Center</a> to view the full conversation and respond.
                </p>
            </div>
            <div style="background: #f8f9fa; padding: 15px 30px; border-radius: 0 0 10px 10px; border: 1px solid #e5e7eb; border-top: none;">
                <p style="margin: 0; font-size: 11px; color: #9ca3af; text-align: center;">OLL Team &mdash; Support Notification</p>
            </div>
        </div>
        """
        
        email_params = {
            "from": SENDER_EMAIL,
            "to": to_emails,
            "subject": f"New Reply: Ticket #{ticket_id} - {subject_line}",
            "html": html_content,
            "reply_to": "info@oll.co"
        }
        
        result = await asyncio.to_thread(resend.Emails.send, email_params)
        print(f"[REPLY_NOTIFY] Email sent to {to_emails} for query {ticket_id}: {result}")
        
    except Exception as e:
        print(f"[REPLY_NOTIFY] Failed to send notification: {e}")

@router.get("/support/queries/{query_id}/history")
async def get_query_history(query_id: str, user: dict = Depends(get_current_user)):
    """Get activity history for a support query (works across all ticket sources)."""
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    history = []
    
    # Add creation event
    history.append({
        "type": "created",
        "description": f"Query created by {query.get('created_by', 'User')}",
        "date": query.get("created_at", ""),
        "by": query.get("created_by", "User")
    })
    
    # Add activity history from database
    activity_history = query.get("activity_history", [])
    for activity in activity_history:
        if activity.get("type") == "status_change":
            history.append({
                "type": "status_change",
                "description": f"Status changed to {activity.get('new_status', 'unknown')}",
                "date": activity.get("date", ""),
                "by": activity.get("by", "Admin")
            })
        elif activity.get("type") == "note_added":
            history.append({
                "type": "note_added",
                "description": f"Note added: {activity.get('note_preview', '')}...",
                "date": activity.get("date", ""),
                "by": activity.get("by", "Admin")
            })
        elif activity.get("type") == "assigned":
            history.append({
                "type": "assigned",
                "description": f"Assigned to {activity.get('assigned_to_name', activity.get('assigned_to', 'unknown'))}",
                "date": activity.get("date", ""),
                "by": activity.get("by", "Admin")
            })
    
    # Add notes as history items (in case they're not in activity_history)
    notes = query.get("notes", [])
    for note in notes:
        # Check if not already in history
        note_exists = any(h.get("type") == "note_added" and h.get("date") == note.get("created_at") for h in history)
        if not note_exists:
            history.append({
                "type": "note_added",
                "description": f"Note: {note.get('text', '')[:100]}...",
                "date": note.get("created_at", ""),
                "by": note.get("by", "Unknown")
            })
    
    # Sort by date descending
    history.sort(key=lambda x: x.get("date", ""), reverse=True)
    
    return {"query_id": query_id, "history": history, "notes": notes}

@router.put("/support/queries/{query_id}")
async def edit_support_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Edit/update a support query (works across support_queries, inquiry_queries, and legacy tickets)."""
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    # Track what changed
    changes = []
    update_data = {}
    
    editable_fields = [
        "name", "phone", "email", "query_type", "related_to", "inquiry_type",
        "message", "query_details", "priority", "source", "status",
        "subject_summary", "deadline",
    ]
    for field in editable_fields:
        if field in data and data[field] is not None and data[field] != query.get(field):
            changes.append(f"{field}: '{query.get(field, '')}' -> '{data[field]}'")
            update_data[field] = data[field]

    # Keep message and query_details in sync so both inquiry_queries and support_queries reflect edits
    if "message" in update_data and "query_details" not in update_data:
        update_data["query_details"] = update_data["message"]
    elif "query_details" in update_data and "message" not in update_data:
        update_data["message"] = update_data["query_details"]

    # Handle resolution timestamp when status is updated from the Edit modal
    if "status" in update_data:
        if update_data["status"] in ("resolved", "closed") and not query.get("resolved_at"):
            update_data["resolved_at"] = datetime.now(timezone.utc).isoformat()
        elif update_data["status"] in ("new", "open", "in_progress"):
            update_data["resolved_at"] = None
    
    if not update_data:
        return {"message": "No changes detected"}
    
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    update_data["updated_by"] = user.get("email", "admin")
    
    # Add activity history
    activity = {
        "type": "edited",
        "changes": changes,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    await db.support_tickets.update_one(
        {"id": query_id},
        {"$set": update_data, "$push": {"activity_history": activity}}
    )
    
    return {"message": "Query updated successfully", "changes": changes}

@router.delete("/support/queries/{query_id}")
async def delete_support_query(query_id: str, user: dict = Depends(get_current_user)):
    """Delete a support query"""
    # Allow admins and full-support-access users (e.g. Operations Head / Customer Support / support.view_all)
    if not has_full_support_access(user):
        raise HTTPException(status_code=403, detail="Only admins or support managers can delete queries")
    
    result = await db.support_tickets.delete_one({"id": query_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Query not found")
    
    return {"message": "Query deleted successfully"}

@router.post("/support/queries/{query_id}/viewers")
async def manage_query_viewers(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Add or remove viewers from a support query"""
    action = data.get("action", "add")  # "add" or "remove"
    viewer_id = data.get("viewer_id")
    
    if not viewer_id:
        raise HTTPException(status_code=400, detail="viewer_id is required")
    
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    # Get viewer name for activity log
    viewer = await db.team_users.find_one({"id": viewer_id}, {"_id": 0})
    if not viewer:
        viewer = await db.admins.find_one({"id": viewer_id}, {"_id": 0})
    viewer_name = viewer.get("name", "Unknown") if viewer else "Unknown"
    
    activity = {
        "type": "viewer_added" if action == "add" else "viewer_removed",
        "viewer_id": viewer_id,
        "viewer_name": viewer_name,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    if action == "add":
        await db.support_tickets.update_one(
            {"id": query_id},
            {
                "$addToSet": {"viewers": viewer_id},
                "$push": {"activity_history": activity},
                "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}
            }
        )
        return {"message": f"Viewer {viewer_name} added successfully"}
    else:
        await db.support_tickets.update_one(
            {"id": query_id},
            {
                "$pull": {"viewers": viewer_id},
                "$push": {"activity_history": activity},
                "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}
            }
        )
        return {"message": f"Viewer {viewer_name} removed successfully"}

@router.get("/support/queries/{query_id}/viewers")
async def get_query_viewers(query_id: str, user: dict = Depends(get_current_user)):
    """Get list of viewers for a support query with their details"""
    query = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    viewer_ids = query.get("viewers", [])
    viewers = []
    
    for vid in viewer_ids:
        viewer = await db.team_users.find_one({"id": vid}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if not viewer:
            viewer = await db.admins.find_one({"id": vid}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if viewer:
            viewers.append(viewer)
    
    return {
        "query_id": query_id,
        "viewers": viewers,
        "created_by": query.get("created_by"),
        "created_by_name": query.get("created_by_name")
    }

@router.get("/support/school-queries")
async def get_school_support_queries(user: dict = Depends(get_current_user)):
    queries = await db.school_support_queries.find({}, _SUPPORT_LIST_PROJECTION).sort("created_at", -1).batch_size(250).to_list(250)
    return [_trim_ticket_for_list(q) for q in queries]

@router.get("/support/tickets")
async def get_support_tickets(status: Optional[str] = None, user: dict = Depends(get_current_user)):
    """Return ONLY legacy support_tickets (excluding docs already served by /support/queries and /inquiry/queries)."""
    clauses: list = [{
        "source": {"$ne": "tracking_page"},
        "_source_collection": {"$nin": ["support_queries", "inquiry_queries"]},
    }]
    if not has_full_support_access(user):
        clauses.append(build_user_support_visibility_clause(user))
    if status:
        clauses.append({"status": status})
    query = clauses[0] if len(clauses) == 1 else {"$and": clauses}
    tickets = await db.support_tickets.find(query, _SUPPORT_LIST_PROJECTION).sort("created_at", -1).batch_size(100).to_list(100)
    for ticket in tickets:
        if isinstance(ticket.get('created_at'), str):
            try:
                ticket['created_at'] = datetime.fromisoformat(ticket['created_at'].replace('Z', '+00:00'))
            except Exception:
                pass
        # Normalize fields for school_crm tickets
        if ticket.get('source') == 'school_crm':
            ticket['name'] = ticket.get('contact_name', ticket.get('school_name', ''))
            ticket['email'] = ticket.get('contact_email', '')
            ticket['phone'] = ticket.get('contact_phone', '')
            ticket['message'] = ticket.get('description', '')
            ticket['user_type'] = 'school'
            ticket['query_type'] = ticket.get('query_type', 'general')
    return tickets

@router.patch("/support/tickets/{ticket_id}")
async def update_support_ticket(ticket_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update a support ticket"""
    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    update_data["updated_by"] = user.get("email", "admin")

    # Auto-set resolved_at when status → resolved/closed (if not already set)
    if data.get("status") in ("resolved", "closed"):
        existing = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0, "resolved_at": 1})
        if not (existing or {}).get("resolved_at"):
            update_data["resolved_at"] = datetime.now(timezone.utc).isoformat()
    elif data.get("status") in ("new", "open", "in_progress"):
        update_data["resolved_at"] = None

    # Track activity if status changed
    if "status" in data:
        activity = {
            "type": "status_change",
            "old_status": "",  # Will be filled if we want to track old status
            "new_status": data["status"],
            "by": user.get("name", user.get("email", "admin")),
            "date": datetime.now(timezone.utc).isoformat()
        }
        await db.support_tickets.update_one(
            {"id": ticket_id}, 
            {"$push": {"activity_history": activity}, "$set": update_data}
        )
    else:
        await db.support_tickets.update_one({"id": ticket_id}, {"$set": update_data})
    
    # Send WhatsApp + Email notification if ticket is being assigned to someone
    notif_result = None
    if "assigned_to" in data and data.get("assigned_to"):
        ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0})
        assignee = await _resolve_assignee(data["assigned_to"])
        if not assignee:
            assignee = await db.users.find_one({"id": data["assigned_to"]}, {"_id": 0})
        if assignee and ticket:
            assignee_name = assignee.get("name") or assignee.get("username") or "Team Member"
            notif_result = await send_assignment_notifications(
                ticket,
                assignee,
                assignee_name,
                ticket_id,
                data.get("deadline") or ticket.get("deadline"),
                assigned_by=user.get("name") or user.get("email"),
                include_inapp=True,
                assigned_by_id=str(user.get("id") or ""),
            )
            print(f"Ticket assignment notifications sent to {assignee_name}: {notif_result}")
    
    resp = {"message": "Updated successfully"}
    if notif_result is not None:
        resp["notifications"] = notif_result
    return resp

# ========================
# ADMIN CREATE SUPPORT TICKET
# ========================

@router.post("/support/queries/create")
async def create_admin_support_query(data: dict, user: dict = Depends(get_current_user)):
    """Create a new support query from admin.

    Includes a 10-second dedup window: if an admin double-clicks (or two near-
    simultaneous POSTs land due to network retries), we return the already-
    created ticket instead of inserting a duplicate. The dedup key is the
    tuple (created_by, phone, email, message) — admins explicitly creating
    two near-identical tickets within 10s is virtually never intentional.
    """
    user_id = user.get("id") or user.get("email")
    phone = (data.get("phone") or "").strip()
    email = (data.get("email") or "").strip().lower()
    message = (data.get("message") or "").strip()

    # ── Dedup safety net ──────────────────────────────────────────────────
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
    if phone or email or message:
        existing = await db.support_queries.find_one(
            {
                "created_by": user_id,
                "phone": phone,
                "email": email,
                "message": message,
                "created_at": {"$gte": cutoff},
            },
            {"_id": 0, "id": 1, "ticket_number": 1},
        )
        if existing:
            return {
                "id": existing.get("id"),
                "ticket_number": existing.get("ticket_number"),
                "deduped": True,
                "message": "Same ticket was just created — returning existing one.",
            }

    query_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    team_user_id = (data.get("team_user_id") or "").strip()
    raw_assigned_to = (data.get("assigned_to") or "").strip()
    if not raw_assigned_to and not data.get("skip_auto_assign") and data.get("inquiry_type") == "team" and team_user_id:
        raw_assigned_to = team_user_id

    assignee = None
    resolved_assigned_to = None
    assignee_name = ""
    if raw_assigned_to:
        assignee = await _resolve_assignee(raw_assigned_to)
        if not assignee:
            assignee = await db.users.find_one({"id": raw_assigned_to}, {"_id": 0})
        resolved_assigned_to = (assignee or {}).get("id") or raw_assigned_to
        assignee_name = (assignee or {}).get("name") or (assignee or {}).get("username") or "Team Member"

    # Initialize viewers with the creator (and team_user / assignee if present)
    viewers = []
    for vid in (user_id, team_user_id, resolved_assigned_to):
        if vid and vid not in viewers:
            viewers.append(vid)

    doc = {
        "id": query_id,
        "name": data.get("name", ""),
        "phone": phone,
        "email": email,
        "query_type": data.get("query_type", "other"),
        "related_to": data.get("related_to", ""),  # Sub-category
        "inquiry_type": data.get("inquiry_type", "student"),
        "team_user_id": team_user_id,
        "message": message,
        "query_details": message,  # Also store as query_details for consistency
        "priority": data.get("priority", "normal"),
        "status": "open",
        "source": data.get("source", "admin_created"),
        "attachments": data.get("attachments", []),  # [{name, url, type, is_voice_note}]
        "created_by": user_id,
        "created_by_name": user.get("name", "Admin"),
        "viewers": viewers,  # Array of user IDs who can view this query
        "created_at": now_iso,
        "updated_at": now_iso,
        "comments": [],
        "assigned_to": resolved_assigned_to,
        "assigned_to_name": assignee_name or None,
        "assigned_by": (user.get("email") or user_id) if resolved_assigned_to else None,
        "assigned_at": now_iso if resolved_assigned_to else None,
        "deadline": data.get("deadline"),
        "ticket_number": await get_next_ticket_number(),
    }
    await db.support_queries.insert_one(doc)

    # ── Customer acknowledgment email ───────────────────────────────────────
    # Sent via Resend. We also send for admin-created tickets so the customer
    # gets the same "ticket #XXXX received, replying within 48h" promise that
    # Gmail-bot auto-tickets get. Skip for internal Team queries or when the
    # email belongs to the assigned team member (they get an assignment email).
    customer_email = (data.get("email") or "").strip()
    assignee_email_norm = ((assignee or {}).get("email") or "").strip().lower()
    skip_customer_ack = (
        data.get("inquiry_type") == "team"
        or (assignee_email_norm and customer_email.lower() == assignee_email_norm)
    )
    if customer_email and "@" in customer_email and not skip_customer_ack:
        try:
            resend_ready = await ensure_resend_api_key()
            if resend_ready:
                first_name = (data.get("name") or "there").split()[0]
                ticket_no = doc["ticket_number"]
                query_type_label = (data.get("query_type") or "support").replace("_", " ").title()
                preview = (data.get("message") or "")[:400]

                # If the admin tagged this ticket as a receipt/invoice request,
                # add a self-serve link to oll.co/receipt so the parent can
                # download their receipt immediately (provided they paid via
                # the school online payment link). Matches the Gmail bot
                # auto-ack behaviour for consistency.
                related = (data.get("related_to") or "").lower()
                qtype_norm = (data.get("query_type") or "").lower()
                msg_lower = (data.get("message") or "").lower()
                looks_like_receipt = (
                    related == "invoice_request"
                    or (
                        qtype_norm == "payment"
                        and any(k in msg_lower for k in ("receipt", "invoice", "payment proof", "bill copy", "tax invoice", "gst invoice"))
                    )
                )
                receipt_block_html = """
                <div style="background:#f0f9ff;border-left:4px solid #1E3A5F;border-radius:8px;padding:14px 18px;margin:18px 0;">
                    <p style="margin:0 0 8px;color:#1E3A5F;font-size:14px;font-weight:600;">Need your receipt right now?</p>
                    <p style="margin:0;color:#334155;font-size:13.5px;line-height:1.6;">
                        If you paid online via the school payment link, you can self-download your receipt at
                        <a href="https://oll.co/receipt" style="color:#1E3A5F;font-weight:600;">oll.co/receipt</a> —
                        enter the phone number used at payment and verify with a WhatsApp OTP. For any further clarification, our team will reach out within 48 hours.
                    </p>
                </div>
                """ if looks_like_receipt else ""
                receipt_block_text = (
                    "\nIf you're looking for the receipt of an online school payment, you can "
                    "self-download it now at https://oll.co/receipt — enter the phone number "
                    "you used at payment and verify with a WhatsApp OTP. For any further "
                    "clarification, our team will reach out within 48 hours.\n\n"
                ) if looks_like_receipt else ""

                html_body = f"""
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1a202c;">
                    <h2 style="color: #1E3A5F; margin-bottom: 8px;">We've received your query — Ticket #{ticket_no}</h2>
                    <p>Hi {first_name},</p>
                    <p>Thank you for reaching out to OLL. We've logged your query and our team will get back to you within <strong>48 hours</strong>.</p>
                    <div style="background: #f6f8fa; padding: 16px 20px; border-radius: 10px; margin: 18px 0; border-left: 4px solid #1E3A5F;">
                        <p style="margin: 4px 0;"><strong>Ticket #</strong> {ticket_no}</p>
                        <p style="margin: 4px 0;"><strong>Category:</strong> {query_type_label}</p>
                        {f'<p style="margin: 4px 0;"><strong>Details:</strong> {preview}{"…" if len(data.get("message") or "")>400 else ""}</p>' if preview else ""}
                    </div>
                    {receipt_block_html}
                    <p>If your matter is urgent or you'd like to add more context, simply reply to this email and we'll prioritise it.</p>
                    <p style="margin-top: 28px;">Warm regards,<br><strong>OLL Support Team</strong><br><a href="https://oll.co" style="color: #1E3A5F;">oll.co</a></p>
                </div>
                """
                plain_body = (
                    f"Hi {first_name},\n\n"
                    f"Thank you for reaching out to OLL. We've logged your query and our team will get back to you within 48 hours.\n\n"
                    f"Ticket #: {ticket_no}\n"
                    f"Category: {query_type_label}\n"
                    + (f"Details: {preview}\n\n" if preview else "\n")
                    + receipt_block_text
                    + "If your matter is urgent or you'd like to add more context, simply reply to this email and we'll prioritise it.\n\n"
                    f"Warm regards,\nOLL Support Team\nhttps://oll.co"
                )
                email_params = {
                    "from": SENDER_EMAIL,
                    "to": [customer_email],
                    "subject": f"We've received your query — Ticket #{ticket_no} | OLL Support",
                    "html": html_body,
                    "text": plain_body,
                    "reply_to": ["info@oll.co"],
                    "headers": {"List-Unsubscribe": "<mailto:unsubscribe@oll.co>"},
                }
                await asyncio.to_thread(resend.Emails.send, email_params)
                # Persist the ack flag so the support panel can show "ack sent ✓"
                await db.support_queries.update_one(
                    {"id": query_id},
                    {"$set": {
                        "ack_sent": True,
                        "ack_sent_at": datetime.now(timezone.utc).isoformat(),
                        "ack_channel": "resend_email",
                    }},
                )
                print(f"[support/create] ack email sent to {customer_email} for ticket #{ticket_no}")
        except Exception as e:
            print(f"[support/create] ack email failed for {customer_email}: {e}")
            await db.support_queries.update_one(
                {"id": query_id},
                {"$set": {"ack_error": str(e)[:200]}},
            )

    # Send WhatsApp + Email + In-App notification if assigned to someone on creation
    notif_result = None
    if resolved_assigned_to and assignee:
        notif_result = await send_assignment_notifications(
            doc,
            assignee,
            assignee_name or "Team Member",
            query_id,
            data.get("deadline"),
            assigned_by=user.get("name") or user.get("email"),
            include_inapp=True,
            assigned_by_id=str(user.get("id") or ""),
        )
        print(f"Query creation assignment notifications sent to {assignee_name}: {notif_result}")

    resp = {
        "message": "Query created successfully",
        "id": query_id,
        "ticket_number": doc["ticket_number"],
        "assigned_to": resolved_assigned_to,
        "assigned_to_name": assignee_name or None,
    }
    if notif_result is not None:
        resp["notifications"] = notif_result
    return resp

# ========================
# BATCH MANAGEMENT
# ========================

@router.post("/batches")
async def create_batch(data: dict, user: dict = Depends(get_current_user)):
    """Create a new batch for student sessions"""
    batch_id = str(uuid.uuid4())
    doc = {
        "id": batch_id,
        "name": data.get("name", f"Batch-{batch_id[:8]}"),
        "skill": data.get("skill", ""),
        "start_date": data.get("start_date"),
        "days": data.get("days", []),  # ['monday', 'wednesday', 'friday']
        "time_slot": data.get("time_slot", ""),
        "num_sessions": data.get("num_sessions", 12),
        "educator_id": data.get("educator_id"),
        "educator_name": data.get("educator_name", ""),
        "mode": data.get("mode", "online"),  # online, offline, hybrid
        "status": "active",
        "students": [],  # List of student IDs
        "created_by": user.get("email", "admin"),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.batches.insert_one(doc)
    return {"message": "Batch created successfully", "id": batch_id, "batch": {k: v for k, v in doc.items() if k != '_id'}}

@router.get("/batches")
async def get_batches(status: Optional[str] = None, user: dict = Depends(get_current_user)):
    """Get all batches"""
    query = {}
    if status:
        query["status"] = status
    batches = await db.batches.find(query, {"_id": 0}).sort("created_at", -1).to_list(500)
    return batches

@router.get("/batches/{batch_id}")
async def get_batch(batch_id: str, user: dict = Depends(get_current_user)):
    """Get batch by ID"""
    batch = await db.batches.find_one({"id": batch_id}, {"_id": 0})
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")
    return batch

@router.put("/batches/{batch_id}")
async def update_batch(batch_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update batch"""
    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    await db.batches.update_one({"id": batch_id}, {"$set": update_data})
    return {"message": "Batch updated successfully"}

@router.post("/batches/{batch_id}/add-student")
async def add_student_to_batch(batch_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Add a student to a batch and generate sessions"""
    student_id = data.get("student_id")
    if not student_id:
        raise HTTPException(status_code=400, detail="student_id is required")
    
    batch = await db.batches.find_one({"id": batch_id}, {"_id": 0})
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")
    
    # Add student to batch
    if student_id not in batch.get("students", []):
        await db.batches.update_one(
            {"id": batch_id},
            {"$push": {"students": student_id}}
        )
    
    # Generate sessions for this student
    sessions = await generate_student_sessions(batch, student_id)
    
    # Update student inquiry with batch info
    await db.student_inquiries.update_one(
        {"id": student_id},
        {"$set": {
            "batch_id": batch_id,
            "batch_name": batch.get("name"),
            "onboarding_status": "active",
            "sessions_total": len(sessions),
            "sessions_completed": 0,
        }}
    )
    
    return {"message": "Student added to batch", "sessions_created": len(sessions)}

async def generate_student_sessions(batch: dict, student_id: str):
    """Generate session records for a student based on batch config"""
    from datetime import datetime, timedelta
    
    sessions = []
    start_date = datetime.strptime(batch["start_date"], "%Y-%m-%d") if isinstance(batch["start_date"], str) else batch["start_date"]
    days_map = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6}
    batch_days = [days_map.get(d.lower(), 0) for d in batch.get("days", [])]
    
    num_sessions = batch.get("num_sessions", 12)
    current_date = start_date
    session_count = 0
    
    # Generate Jitsi room name for online sessions
    jitsi_room = f"oll-{batch['id'][:8]}-{student_id[:8]}" if batch.get("mode") == "online" else None
    
    while session_count < num_sessions:
        if current_date.weekday() in batch_days:
            session_id = str(uuid.uuid4())
            session = {
                "id": session_id,
                "batch_id": batch["id"],
                "student_id": student_id,
                "educator_id": batch.get("educator_id"),
                "educator_name": batch.get("educator_name"),
                "session_number": session_count + 1,
                "date": current_date.strftime("%Y-%m-%d"),
                "time": batch.get("time_slot", ""),
                "skill": batch.get("skill", ""),
                "mode": batch.get("mode", "online"),
                "status": "scheduled",  # scheduled, completed, cancelled, rescheduled
                "jitsi_room": jitsi_room,
                "jitsi_link": generate_jitsi_room_link(jitsi_room) if jitsi_room else None,
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            await db.sessions.insert_one(session)
            sessions.append(session)
            session_count += 1
        current_date += timedelta(days=1)
    
    return sessions

@router.get("/sessions")
async def get_sessions(
    student_id: Optional[str] = None,
    educator_id: Optional[str] = None,
    batch_id: Optional[str] = None,
    status: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get sessions with filters"""
    query = {}
    if student_id:
        query["student_id"] = student_id
    if educator_id:
        query["educator_id"] = educator_id
    if batch_id:
        query["batch_id"] = batch_id
    if status:
        query["status"] = status
    
    sessions = await db.sessions.find(query, {"_id": 0}).sort("date", 1).to_list(500)
    for session in sessions:
        if session.get("jitsi_link"):
            session["jitsi_link"] = normalize_meeting_link(session["jitsi_link"])
    return sessions

@router.put("/sessions/{session_id}")
async def update_session(session_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update a session status"""
    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    await db.sessions.update_one({"id": session_id}, {"$set": update_data})
    
    # If marking as completed, update student's completed count
    if data.get("status") == "completed":
        session = await db.sessions.find_one({"id": session_id}, {"_id": 0})
        if session:
            await db.student_inquiries.update_one(
                {"id": session["student_id"]},
                {"$inc": {"sessions_completed": 1}}
            )
    
    return {"message": "Session updated successfully"}

@router.get("/user/my-sessions/{phone}")
async def get_user_sessions(phone: str, token_phone: str = Depends(get_portal_phone)):
    """Get sessions for a student by phone number (requires phone-scoped portal token)"""
    assert_portal_owns_phone(token_phone, phone)
    # First find the student inquiry by phone
    student = await db.student_inquiries.find_one({"phone": phone, "status": "converted"}, {"_id": 0})
    
    if not student:
        return {"sessions": [], "student": None}
    
    # Get sessions for this student
    sessions = await db.sessions.find({"student_id": student["id"]}, {"_id": 0}).sort("date", 1).to_list(100)
    
    # Enrich sessions with batch info
    for session in sessions:
        if session.get("jitsi_link"):
            session["jitsi_link"] = normalize_meeting_link(session["jitsi_link"])
        if session.get("batch_id"):
            batch = await db.batches.find_one({"id": session["batch_id"]}, {"_id": 0, "name": 1, "skill": 1})
            if batch:
                session["batch_name"] = batch.get("name")
                session["skill"] = batch.get("skill") or session.get("skill")
    
    return {
        "sessions": sessions,
        "student": {
            "id": student.get("id"),
            "name": student.get("name"),
            "skill": student.get("skill"),
            "batch_id": student.get("batch_id"),
            "batch_name": student.get("batch_name"),
            "sessions_total": student.get("sessions_total", 0),
            "sessions_completed": student.get("sessions_completed", 0)
        }
    }

@router.get("/educator/my-sessions")
async def get_educator_sessions(user: dict = Depends(get_current_user)):
    """Get all sessions assigned to the logged-in educator"""
    educator_id = user.get("educator_id") or user.get("id")
    
    if not educator_id:
        # Try to find educator by email
        educator = await db.educator_applications.find_one({"email": user.get("email")}, {"_id": 0})
        if educator:
            educator_id = educator["id"]
    
    if not educator_id:
        raise HTTPException(status_code=403, detail="Educator not found")
    
    # Get all sessions for this educator
    sessions = await db.sessions.find({"educator_id": educator_id}, {"_id": 0}).sort("date", 1).to_list(500)
    
    # Enrich with student and batch info
    for session in sessions:
        if session.get("jitsi_link"):
            session["jitsi_link"] = normalize_meeting_link(session["jitsi_link"])
        # Get student info
        if session.get("student_id"):
            student = await db.student_inquiries.find_one({"id": session["student_id"]}, {"_id": 0, "name": 1, "phone": 1, "email": 1})
            if student:
                session["student_name"] = student.get("name")
                session["student_phone"] = student.get("phone")
                session["student_email"] = student.get("email")
        
        # Get batch info
        if session.get("batch_id"):
            batch = await db.batches.find_one({"id": session["batch_id"]}, {"_id": 0, "name": 1, "skill": 1})
            if batch:
                session["batch_name"] = batch.get("name")
    
    return sessions

# ========================
# SCHOOL ONBOARDING


# ============================================================================
# Raise PO for a Support Query (typically kit_related issues)
# ============================================================================
@router.post("/support/queries/{query_id}/raise-po")
async def raise_po_for_support_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """
    Raise a PO to the vendor panel for a kit-related support query.
    Used when a kit component is missing / damaged / delayed and needs replacement.
    Looks up the query across support_queries / support_tickets / inquiry_queries.
    """
    if not has_full_support_access(user):
        raise HTTPException(status_code=403, detail="Admin or support access required")

    delivery_date = data.get("delivery_date")
    products = data.get("products") or []
    delivery_address = (data.get("delivery_address") or "").strip()
    contact_person = (data.get("contact_person") or "").strip()
    contact_number = (data.get("contact_number") or "").strip()
    notes = data.get("notes") or ""

    if not delivery_date:
        raise HTTPException(status_code=400, detail="Delivery date is required")
    if not delivery_address:
        raise HTTPException(status_code=400, detail="Delivery address is required")
    if not contact_person or not contact_number:
        raise HTTPException(status_code=400, detail="Contact person and number are required")
    cleaned = [
        {
            "product_name": (p.get("product_name") or "").strip(),
            "product_id": (p.get("product_id") or "").strip() or None,
            "quantity": int(p.get("quantity") or 0),
        }
        for p in products if (p.get("product_name") or "").strip() and int(p.get("quantity") or 0) > 0
    ]
    if not cleaned:
        raise HTTPException(status_code=400, detail="At least one product with quantity is required")

    # Locate the query across the three collections
    query, collection_name = None, None
    for coll in ("support_queries", "support_tickets", "inquiry_queries"):
        doc = await db[coll].find_one({"id": query_id}, {"_id": 0})
        if doc:
            query, collection_name = doc, coll
            break
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")

    # Build PO payload for vendor panel (same shape as school onboarding raise-po)
    po_payload = {
        "requester_name": user.get("name") or user.get("email", "OLL Support"),
        "delivery_date": delivery_date,
        "delivery_address": delivery_address,
        "contact_person": contact_person,
        "contact_number": contact_number,
        "school_name": query.get("school_name") or query.get("user_name") or contact_person,
        "city": query.get("city") or "",
        "notes": notes or f"Replacement PO raised from support ticket #{query_id[-8:]}",
        "source_system": "oll_support",
        "products": cleaned,
    }

    async with httpx.AsyncClient() as client:
        try:
            response = await client.post(
                f"{VENDOR_PUBLIC_API}/po-request",
                json=po_payload,
                timeout=15.0,
            )
            response.raise_for_status()
            po_result = response.json()
        except httpx.HTTPStatusError as e:
            err_text = e.response.text if hasattr(e.response, 'text') else str(e)
            logging.error(f"Vendor PO API error from support: {e.response.status_code} - {err_text}")
            raise HTTPException(status_code=502, detail=f"Vendor API error: {err_text}")
        except Exception as e:
            logging.error(f"Vendor PO API error from support: {str(e)}")
            raise HTTPException(status_code=502, detail=f"Failed to reach vendor API: {str(e)}")

    po_info = {
        "po_number": po_result.get("po_number"),
        "po_id": po_result.get("po_id"),
        "tracking_token": po_result.get("tracking_token"),
        "tracking_url": transform_tracking_url(po_result.get("tracking_url")),
        "status": po_result.get("status"),
        "products": cleaned,
        "delivery_date": delivery_date,
        "delivery_address": delivery_address,
        "contact_person": contact_person,
        "contact_number": contact_number,
        "raised_at": datetime.now(timezone.utc).isoformat(),
        "raised_by": user.get("email"),
    }

    await db[collection_name].update_one(
        {"id": query_id},
        {
            "$set": {
                "po_info": po_info,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            "$push": {
                "activity_history": {
                    "id": str(uuid.uuid4()),
                    "action": "raise_po",
                    "details": f"PO {po_result.get('po_number')} raised for {len(cleaned)} product(s)",
                    "by": user.get("email"),
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            },
        },
    )

    return {
        "success": True,
        "po_number": po_result.get("po_number"),
        "tracking_url": transform_tracking_url(po_result.get("tracking_url")),
        "products_count": len(cleaned),
        "po_info": po_info,
        "message": f"PO {po_result.get('po_number')} raised successfully with {len(cleaned)} product(s)",
    }



# Cached vendor catalog (60s)
_vendor_catalog_cache = {"data": [], "at": 0}


@router.get("/support/vendor-products")
async def list_vendor_products(_user: dict = Depends(get_current_user)):
    """
    Fetch vendor product catalog for the Raise-PO dropdown in Support Center.
    Lightweight 60s cache to avoid hitting vendor API on every keystroke.
    """
    import time as _time
    now = _time.time()
    if _vendor_catalog_cache["data"] and (now - _vendor_catalog_cache["at"]) < 60:
        return {"products": _vendor_catalog_cache["data"]}

    catalog = await fetch_vendor_products()
    # Normalise to the minimum shape the frontend needs
    simplified = [
        {
            "id": p.get("id") or p.get("_id") or p.get("product_id"),
            "name": p.get("name") or p.get("product_name") or "",
            "sku": p.get("sku") or "",
            "price": p.get("price") or p.get("unit_price"),
            "category": p.get("category") or p.get("type") or "",
        }
        for p in (catalog or [])
        if (p.get("name") or p.get("product_name"))
    ]
    simplified.sort(key=lambda p: p["name"].lower())
    _vendor_catalog_cache["data"] = simplified
    _vendor_catalog_cache["at"] = now
    return {"products": simplified}

# ========================