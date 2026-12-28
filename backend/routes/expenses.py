"""
School Expenses routes.
Endpoints: /school-expenses/*, /expenses/*
"""
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import StreamingResponse
from typing import Optional, List, Any, Dict, Tuple
from datetime import datetime, date, timezone, timedelta
import asyncio
import csv
import io
import uuid
import httpx
import os
import re
import time
import logging
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment

from .shared import db, get_current_user

logger = logging.getLogger(__name__)

EXPENSE_CATEGORIES = [
    {"id": "kit_cost", "name": "Kit Cost", "description": "Learning kits and materials for students"},
    {"id": "teacher_cost", "name": "Teacher Cost", "description": "Teacher salary and training costs"},
    {"id": "logistics_cost", "name": "Logistics Cost", "description": "Delivery and shipping expenses"},
    {"id": "books_cost", "name": "Books Cost", "description": "Textbooks and workbooks"},
    {"id": "gp_share", "name": "GP Share", "description": "Growth Partner commission share"},
    {"id": "school_share", "name": "School Share", "description": "School's revenue share"},
    {"id": "printing_certification", "name": "Printing / Certification Cost", "description": "Printing and certification expenses"},
    {"id": "renewal_commission_team", "name": "Renewal Commission (Team)", "description": "Team renewal commission"},
    {"id": "renewal_commission_teachers", "name": "Renewal Commission (Teachers)", "description": "Teacher renewal commission"},
    {"id": "marketing_cost", "name": "Marketing Cost", "description": "Marketing and promotional expenses"},
    {"id": "technology_cost", "name": "Technology Cost", "description": "Software and technology costs"},
    {"id": "software_subscription", "name": "Software Subscription", "description": "SaaS tools, AI/LLM subs, storage, communication and productivity subscriptions"},
    {"id": "office_expense", "name": "Office Expense", "description": "Office supplies, utilities and day-to-day office costs"},
    {"id": "rent", "name": "Rent", "description": "Office, warehouse or facility rent"},
    {"id": "employee_welfare", "name": "Employee Welfare", "description": "Employee benefits, meals, team activities and welfare"},
    {"id": "team_expense", "name": "Team Member Expense", "description": "Team member class-wise and travel expenses"},
    {"id": "salary", "name": "Team Salary", "description": "Team member salary + incentives (auto-created from Users → Import Salaries)"},
    {"id": "other", "name": "Other Expenses", "description": "Miscellaneous expenses"},
]

router = APIRouter()
_EXPENSE_INDEX_ENSURED = False
_CHECKIN_COSTS_CACHE: Optional[dict] = None
_CHECKIN_COSTS_CACHE_TS: float = 0.0
_CHECKIN_COSTS_TTL_SECONDS = 300.0


_EXPENSE_INDEX_LOCK = asyncio.Lock()
_CHECKIN_REFRESH_TASK: Optional[asyncio.Task] = None


async def _ensure_expense_indexes() -> None:
    global _EXPENSE_INDEX_ENSURED
    if _EXPENSE_INDEX_ENSURED:
        return
    async with _EXPENSE_INDEX_LOCK:
        if _EXPENSE_INDEX_ENSURED:
            return
        try:
            await asyncio.gather(
                db.school_expenses.create_index(
                    [("expense_date", -1), ("created_at", -1)],
                    background=True,
                ),
                db.school_expenses.create_index(
                    [("_source_collection", 1), ("expense_date", -1), ("created_at", -1)],
                    background=True,
                ),
                db.school_expenses.create_index(
                    [("_source_collection", 1), ("school_id", 1), ("expense_date", -1), ("created_at", -1)],
                    background=True,
                ),
                db.school_expenses.create_index(
                    [("_source_collection", 1), ("project_id", 1), ("expense_date", -1), ("created_at", -1)],
                    background=True,
                ),
                db.school_expenses.create_index(
                    [("_source_collection", 1), ("category", 1), ("expense_date", -1), ("created_at", -1)],
                    background=True,
                ),
            )
        except Exception:
            pass
        _EXPENSE_INDEX_ENSURED = True


@router.get("/school-expenses/categories")
async def get_school_expense_categories(user: dict = Depends(get_current_user)):
    """Get all available expense categories"""
    return EXPENSE_CATEGORIES


def _strip_huge_url_expr(field: str) -> dict:
    """Strip inline base64 `data:` URIs and >500-char URL blobs INSIDE MongoDB
    before sending over the wire (legacy expense docs had up to 2 MB base64 files)."""
    ref = f"${field}"
    return {
        "$cond": [
            {
                "$and": [
                    {"$eq": [{"$type": ref}, "string"]},
                    {
                        "$or": [
                            {"$gt": [{"$strLenCP": ref}, 500]},
                            {"$eq": [{"$substrCP": [ref, 0, 5]}, "data:"]},
                        ]
                    },
                ]
            },
            "",
            ref,
        ]
    }


def _clean_expense_list_stages() -> list:
    """MongoDB aggregation stages that sanitize multi-MB base64 fields server-side."""
    return [
        {"$project": {"_id": 0}},
        {"$set": {
            "invoice_file_url": _strip_huge_url_expr("invoice_file_url"),
            "logistics_bill_url": _strip_huge_url_expr("logistics_bill_url"),
            "delivery_proof_url": _strip_huge_url_expr("delivery_proof_url"),
            "po_pdf_url": _strip_huge_url_expr("po_pdf_url"),
            "attachments": {
                "$cond": [
                    {"$isArray": "$attachments"},
                    {
                        "$filter": {
                            "input": "$attachments",
                            "as": "att",
                            "cond": {
                                "$not": {
                                    "$and": [
                                        {"$eq": [{"$type": "$$att.url"}, "string"]},
                                        {
                                            "$or": [
                                                {"$gt": [{"$strLenCP": "$$att.url"}, 500]},
                                                {"$eq": [{"$substrCP": ["$$att.url", 0, 5]}, "data:"]},
                                            ]
                                        },
                                    ]
                                }
                            },
                        }
                    },
                    "$attachments",
                ]
            },
        }},
    ]


def _build_expense_filter_query(
    school_id: Optional[str] = None,
    project_id: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
) -> dict:
    """Shared MongoDB filter builder for /school-expenses and /school-expenses/summary."""
    query: dict = {}
    if school_id:
        query["school_id"] = school_id
    if project_id:
        query["project_id"] = project_id
    if category:
        query["category"] = category
    if start_date:
        query["expense_date"] = {"$gte": start_date}
    if end_date:
        if "expense_date" in query:
            query["expense_date"]["$lte"] = end_date
        else:
            query["expense_date"] = {"$lte": end_date}
    if search and search.strip():
        rx = {"$regex": re.escape(search.strip()), "$options": "i"}
        search_or = [
            {"school_name": rx},
            {"description": rx},
            {"vendor_name": rx},
            {"invoice_number": rx},
            {"po_number": rx},
            {"project_name": rx},
            {"category_name": rx},
        ]
        if query:
            query = {"$and": [query, {"$or": search_or}]}
        else:
            query = {"$or": search_or}
    return query


@router.get("/school-expenses")
async def get_all_school_expenses(
    school_id: Optional[str] = None,
    project_id: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    page: Optional[int] = None,
    paginated: bool = False,
    limit: int = 1000,
    skip: int = 0,
    user: dict = Depends(get_current_user)
):
    """Get school expenses with optional filters & server-side pagination.

    Strips multi-MB legacy base64 `data:` URIs INSIDE MongoDB before wire transfer
    (reduces 71+ MB collection scans to ~18 KB per 50-row page).
    When `paginated=true` (or `page` is passed), returns `{items, total, page, limit, total_pages}`.
    Otherwise returns the plain list for backwards compatibility.
    """
    await _ensure_expense_indexes()
    query = _build_expense_filter_query(school_id, project_id, category, start_date, end_date, search)

    use_pagination = paginated or page is not None
    safe_limit = max(1, min(int(limit), 1000))
    if use_pagination:
        safe_page = max(1, int(page or 1))
        safe_skip = (safe_page - 1) * safe_limit
    else:
        safe_page = 1
        safe_skip = max(0, int(skip))

    pipeline = [
        {"$match": query},
        {"$sort": {"expense_date": -1, "created_at": -1}},
        {"$skip": safe_skip},
        {"$limit": safe_limit},
        *_clean_expense_list_stages(),
    ]

    if use_pagination:
        docs, total = await asyncio.gather(
            db.school_expenses.aggregate(pipeline).to_list(safe_limit),
            db.school_expenses.count_documents(query),
        )
        total_pages = max(1, (total + safe_limit - 1) // safe_limit)
        return {
            "items": docs,
            "expenses": docs,
            "total": total,
            "page": safe_page,
            "limit": safe_limit,
            "total_pages": total_pages,
        }

    return await db.school_expenses.aggregate(pipeline).to_list(safe_limit)


@router.get("/school-expenses/summary")
async def get_school_expenses_summary(
    school_id: Optional[str] = None,
    project_id: Optional[str] = None,
    category: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get expense summary by school and category (computed server-side in MongoDB).

    Applies the exact same filter parameters as `/school-expenses` and computes
    `base_total` (excl. GST), `gst_total`, and `grand_total` (incl. GST).
    """
    query = _build_expense_filter_query(school_id, project_id, category, start_date, end_date, search)

    # Row total incl. GST = grand_total (when > 0) else total_amount (when > 0) else (amount + gst_amount)
    base_expr = {
        "$toDouble": {
            "$ifNull": [
                "$subtotal",
                {"$ifNull": ["$amount", 0]},
            ]
        }
    }
    gst_expr = {"$toDouble": {"$ifNull": ["$gst_amount", 0]}}
    tot_expr = {
        "$cond": [
            {"$gt": [{"$toDouble": {"$ifNull": ["$grand_total", 0]}}, 0]},
            {"$toDouble": "$grand_total"},
            {
                "$cond": [
                    {"$gt": [{"$toDouble": {"$ifNull": ["$total_amount", 0]}}, 0]},
                    {"$toDouble": "$total_amount"},
                    {"$add": [{"$toDouble": {"$ifNull": ["$amount", 0]}}, gst_expr]},
                ]
            },
        ]
    }

    pipeline = [
        {"$match": query},
        {
            "$group": {
                "_id": {
                    "school_id": {"$ifNull": ["$school_id", "unknown"]},
                    "category": {"$ifNull": ["$category", "other"]},
                },
                "school_name": {"$first": {"$ifNull": ["$school_name", "Unknown School"]}},
                "base_amount": {"$sum": base_expr},
                "gst_amount": {"$sum": gst_expr},
                "amount": {"$sum": tot_expr},
                "count": {"$sum": 1},
            }
        },
    ]
    rows = await db.school_expenses.aggregate(pipeline).to_list(5000)

    schools_summary = {}
    base_grand_total = 0.0
    gst_grand_total = 0.0
    for r in rows:
        sid = r["_id"]["school_id"] or "unknown"
        sname = r.get("school_name") or "Unknown School"
        cat = r["_id"]["category"] or "other"
        base_amt = float(r.get("base_amount") or 0.0)
        gst_amt = float(r.get("gst_amount") or 0.0)
        amt = float(r.get("amount") or 0.0)
        cnt = int(r.get("count") or 0)
        base_grand_total += base_amt
        gst_grand_total += gst_amt

        if sid not in schools_summary:
            schools_summary[sid] = {
                "school_id": sid,
                "school_name": sname,
                "total_expenses": 0.0,
                "base_expenses": 0.0,
                "gst_expenses": 0.0,
                "by_category": {},
            }
        schools_summary[sid]["by_category"][cat] = {
            "amount": round(amt, 2),
            "base_amount": round(base_amt, 2),
            "gst_amount": round(gst_amt, 2),
            "count": cnt,
        }
        schools_summary[sid]["total_expenses"] += amt
        schools_summary[sid]["base_expenses"] += base_amt
        schools_summary[sid]["gst_expenses"] += gst_amt

    sorted_schools = sorted(schools_summary.values(), key=lambda s: (s.get("school_name") or "").lower())
    for s in sorted_schools:
        s["total_expenses"] = round(s["total_expenses"], 2)
        s["base_expenses"] = round(s["base_expenses"], 2)
        s["gst_expenses"] = round(s["gst_expenses"], 2)

    grand_total = round(sum(s["total_expenses"] for s in sorted_schools), 2)

    return {
        "grand_total": grand_total,
        "base_total": round(base_grand_total, 2),
        "gst_total": round(gst_grand_total, 2),
        "schools": sorted_schools,
    }


@router.get("/school-expenses/school/{school_id}")
async def get_single_school_expenses(school_id: str, user: dict = Depends(get_current_user)):
    """Get all expenses for a specific school"""
    expenses = await db.school_expenses.find(
        {"school_id": school_id}, 
        {"_id": 0}
    ).sort("expense_date", -1).to_list(500)
    
    # Calculate totals by category
    totals = {}
    grand_total = 0
    for exp in expenses:
        cat = exp.get("category", "other")
        if cat not in totals:
            totals[cat] = 0
        totals[cat] += exp.get("amount", 0)
        grand_total += exp.get("amount", 0)
    
    return {
        "expenses": expenses,
        "totals_by_category": totals,
        "grand_total": grand_total
    }


async def _refresh_checkin_teacher_costs_cache() -> dict:
    """Fetch CheckIn timetables/earnings/educators and recompute school allocations."""
    global _CHECKIN_COSTS_CACHE, _CHECKIN_COSTS_CACHE_TS
    from routes.checkin_api import _fetch_all_pages  # local import to avoid circular
    import httpx as _httpx

    result: dict = {"by_school_id": {}, "unmatched": [], "total": 0.0, "educators": 0}
    try:
        async with _httpx.AsyncClient(timeout=3.5) as _client:
            timetables, earnings, educators = await asyncio.gather(
                _fetch_all_pages("/timetables", {}, per_page=500, hard_cap=2000, client=_client),
                _fetch_all_pages("/earnings", {}, per_page=500, hard_cap=2000, client=_client),
                _fetch_all_pages("/educators", {}, per_page=500, hard_cap=2000, client=_client),
            )
    except Exception as e:
        logger.warning("CheckIn teacher-cost sync failed: %s", e)
        _CHECKIN_COSTS_CACHE = _CHECKIN_COSTS_CACHE or result
        _CHECKIN_COSTS_CACHE_TS = time.monotonic() - (_CHECKIN_COSTS_TTL_SECONDS - 120.0)
        return _CHECKIN_COSTS_CACHE

    # Build educator id -> name for reporting
    edu_names = {e.get("id"): (e.get("full_name") or e.get("email") or "") for e in educators if e.get("id")}

    # Build school_name(lc) -> school_inquiry.id map (also honour timetable_ids)
    schools = await db.school_inquiries.find(
        {}, {"_id": 0, "id": 1, "school_name": 1, "checkin_timetable_ids": 1, "checkin_timetable_id": 1}
    ).to_list(5000)
    name_to_sid: dict = {}
    tid_to_sid: dict = {}
    for s in schools:
        sid = s.get("id")
        if not sid:
            continue
        nm = (s.get("school_name") or "").strip().lower()
        if nm and nm not in name_to_sid:
            name_to_sid[nm] = sid
        for tid in list(s.get("checkin_timetable_ids") or []):
            if tid:
                tid_to_sid[tid] = sid
        legacy = s.get("checkin_timetable_id")
        if legacy:
            tid_to_sid.setdefault(legacy, sid)

    def _fuzzy_match(name_lc: str) -> Optional[str]:
        if not name_lc:
            return None
        head = re.sub(r"[^a-z0-9 ]", "", name_lc).strip()
        for cut in (30, 24, 20, 16, 12):
            if len(head) < cut:
                continue
            prefix = head[:cut]
            for full_lc, sid in name_to_sid.items():
                other = re.sub(r"[^a-z0-9 ]", "", full_lc).strip()
                if other.startswith(prefix) or prefix.startswith(other[:cut]):
                    return sid
        return None

    edu_school_weight: dict = {}
    for t in timetables:
        eid   = t.get("educator_id")
        tid   = t.get("id")
        sname = (t.get("school_name") or "").strip()
        if not eid:
            continue
        if t.get("is_active") is False:
            continue

        sid = tid_to_sid.get(tid) if tid else None
        if not sid and sname:
            sid = name_to_sid.get(sname.lower())
        if not sid and sname:
            sid = _fuzzy_match(sname.lower())

        slot = edu_school_weight.setdefault(eid, {"__by_sid__": {}, "__unmatched__": {}})
        if sid:
            slot["__by_sid__"][sid] = slot["__by_sid__"].get(sid, 0) + 1
        elif sname:
            slot["__unmatched__"][sname] = slot["__unmatched__"].get(sname, 0) + 1

    ACCRUAL_STATUSES = {"paid", "approved", "issued", "final"}
    def _is_realised(row: dict) -> bool:
        st = (row.get("status") or "").lower()
        return st in ACCRUAL_STATUSES

    any_realised = any(_is_realised(e) for e in earnings)

    seen_educators: set = set()
    for e in earnings:
        pid = e.get("profile_id")
        if not pid:
            continue
        if any_realised and not _is_realised(e):
            continue
        try:
            amount = float(e.get("final_amount") or e.get("calculated_amount") or 0)
        except (TypeError, ValueError):
            amount = 0.0
        if amount <= 0:
            continue

        schools_wt = edu_school_weight.get(pid) or {}
        by_sid    = schools_wt.get("__by_sid__") or {}
        unmatched = schools_wt.get("__unmatched__") or {}
        total_weight = sum(by_sid.values()) + sum(unmatched.values())
        if total_weight <= 0:
            result["unmatched"].append({
                "educator_id": pid,
                "educator_name": edu_names.get(pid, ""),
                "school_name": "",
                "amount": round(amount, 2),
                "reason": "no_timetable",
            })
            continue

        seen_educators.add(pid)
        for sid, w in by_sid.items():
            share = round(amount * (w / total_weight), 2)
            result["by_school_id"][sid] = round(result["by_school_id"].get(sid, 0.0) + share, 2)
            result["total"] = round(result["total"] + share, 2)
        for sname, w in unmatched.items():
            share = round(amount * (w / total_weight), 2)
            result["unmatched"].append({
                "educator_id": pid,
                "educator_name": edu_names.get(pid, ""),
                "school_name": sname,
                "amount": share,
                "reason": "school_name_not_matched",
            })

    result["educators"] = len(seen_educators)
    _CHECKIN_COSTS_CACHE = result
    _CHECKIN_COSTS_CACHE_TS = time.monotonic()
    return result


async def _compute_checkin_teacher_costs() -> dict:
    """Sync educator monthly earnings from the external CheckIn API and split
    them across the schools each educator teaches at. Uses stale-while-revalidate
    when a warm cache entry exists so P&L loads never block on external network waits.
    """
    global _CHECKIN_REFRESH_TASK
    now_mono = time.monotonic()
    if _CHECKIN_COSTS_CACHE is not None:
        if (now_mono - _CHECKIN_COSTS_CACHE_TS) < _CHECKIN_COSTS_TTL_SECONDS:
            return _CHECKIN_COSTS_CACHE
        if _CHECKIN_REFRESH_TASK is None or _CHECKIN_REFRESH_TASK.done():
            _CHECKIN_REFRESH_TASK = asyncio.create_task(_refresh_checkin_teacher_costs_cache())
        return _CHECKIN_COSTS_CACHE
    return await _refresh_checkin_teacher_costs_cache()


@router.get("/school-expenses/checkin-teacher-costs")
async def get_checkin_teacher_costs(user: dict = Depends(get_current_user)):
    """Preview endpoint — returns the per-school teacher-cost breakdown that
    will be merged into the P&L (from CheckIn earnings), plus a list of
    earnings we could NOT match to a school (missing timetable or
    school_name mismatch). Useful for the admin to reconcile before trusting
    the auto-sync."""
    return await _compute_checkin_teacher_costs()


@router.get("/school-expenses/pnl-summary")
async def get_pnl_summary(user: dict = Depends(get_current_user)):
    """
    School-wise P&L Master Sheet.
    Revenue from school_inquiries (payment tranches + paid amounts).
    Costs from school_expenses aggregated by category.
    Educator payments are auto-synced from the external CheckIn API and
    merged into teacher_cost (MAX of manual entry vs CheckIn earnings, so
    admin overrides are never reduced).
    """
    PNL_COST_KEYS = [
        ("kit_cost",               "Kit Cost"),
        ("logistics_cost",         "Logistics Cost"),
        ("books_cost",             "Book Cost"),
        ("printing_certification", "Certificate Cost"),
        ("teacher_cost",           "Educator Cost"),
        ("school_share",           "School Share"),
        ("gp_share",               "GP Share"),
        ("payment_gateway",        "Payment Gateway"),
    ]
    PNL_COST_IDS = {k for k, _ in PNL_COST_KEYS}
    PAID_STATUSES = {"paid", "completed", "cleared", "success", "PAID", "SUCCESS", "COMPLETED"}
    PARTIAL_STATUSES = {"partial", "partially_paid", "PARTIAL", "PARTIALLY_PAID"}
    # Payment methods where the school pays via a student-facing online link
    # (Cashfree) — used to switch the revenue/received/gateway-cost logic to
    # rely on `school_student_payments` instead of the manual `payments` array.
    ONLINE_LINK_METHODS = {"student", "online_link", "online", "cashfree", "student_online"}
    ONLINE_GATEWAY_PCT = 2.0  # Cashfree gateway fee % of gross received

    # ── 0. Fetch CheckIn costs, active schools, online student payments & expenses in parallel ──
    ssp_pipeline = [
        {"$match": {"school_id": {"$exists": True, "$nin": ["", None]}}},
        {"$group": {
            "_id": "$school_id",
            "paid_amount": {"$sum": {
                "$cond": [
                    {"$in": [{"$toUpper": {"$ifNull": ["$status", ""]}}, ["PAID", "COMPLETED", "CLEARED", "SUCCESS"]]},
                    {"$convert": {"input": "$amount", "to": "double", "onError": 0, "onNull": 0}},
                    0,
                ]
            }},
            "paid_count": {"$sum": {
                "$cond": [
                    {"$in": [{"$toUpper": {"$ifNull": ["$status", ""]}}, ["PAID", "COMPLETED", "CLEARED", "SUCCESS"]]},
                    1,
                    0,
                ]
            }},
            "pending_count": {"$sum": {
                "$cond": [
                    {"$in": [{"$toUpper": {"$ifNull": ["$status", ""]}}, ["PAID", "COMPLETED", "CLEARED", "SUCCESS"]]},
                    0,
                    1,
                ]
            }},
            "total_count": {"$sum": 1},
        }},
    ]
    exp_agg_pipeline = [
        {"$match": {"school_id": {"$exists": True, "$nin": ["", None]}}},
        {"$group": {
            "_id": {
                "school_id": "$school_id",
                "category": {"$toLower": {"$ifNull": ["$category", ""]}},
            },
            "amount": {"$sum": {"$convert": {"input": "$amount", "to": "double", "onError": 0, "onNull": 0}}},
        }},
    ]
    await _ensure_expense_indexes()
    checkin_costs, schools, ssp_agg_rows, exp_agg_rows = await asyncio.gather(
        _compute_checkin_teacher_costs(),
        db.school_inquiries.find(
            {"status": {"$in": [
                "converted", "active", "renewed", "onboarding", "in_progress",
                "renewal_meeting", "meeting_done",
            ]}},
            {
                "_id": 0,
                "id": 1,
                "school_name": 1,
                "status": 1,
                "payments": 1,
                "onboarding_data.payment_tranches": 1,
                "onboarding_data.gst_type": 1,
                "onboarding_data.total_students": 1,
                "onboarding_data.payment_method": 1,
                "onboarding_data.payment_mode": 1,
                "onboarding_data.total_amount": 1,
            },
        ).to_list(1000),
        db.school_student_payments.aggregate(ssp_pipeline).to_list(5000),
        db.school_expenses.aggregate(exp_agg_pipeline).to_list(5000),
    )
    checkin_by_school: dict = checkin_costs.get("by_school_id") or {}

    school_rev: dict = {}
    for school in schools:
        sid = school.get("id")
        od = school.get("onboarding_data") or {}
        tranches = od.get("payment_tranches", [])
        school_gst_type = od.get("gst_type", "")
        total_students = int(od.get("total_students") or 0)
        payment_method = od.get("payment_method") or od.get("payment_mode") or ""
        existing_payments = school.get("payments", [])

        total_revenue = 0.0   # what school pays (net + gst)
        net_rev       = 0.0   # base excluding GST
        gst_total     = 0.0
        received      = 0.0
        online_collected = 0.0

        for idx, tranche in enumerate(tranches):
            amt = float(tranche.get("amount") or 0) or 0.0
            if not amt and tranche.get("percentage"):
                base = float(od.get("total_amount") or 0)
                amt = base * float(tranche.get("percentage") or 0) / 100

            gst_type = tranche.get("gst_type") or school_gst_type

            # ── GST logic ──
            if gst_type in ("exclusive_18", "exclusive"):
                gst_amt     = round(amt * 18 / 100, 2)
                net_rev_amt = amt               # base (excl. GST)
                tot_rev_amt = amt + gst_amt     # total billed
            elif gst_type in ("inclusive_18", "inclusive"):
                gst_amt     = round(amt - amt / 1.18, 2)
                net_rev_amt = round(amt / 1.18, 2)   # base after extracting GST
                tot_rev_amt = amt               # as-billed (incl. GST)
            else:
                # no GST / book-rate / zero
                gst_amt     = 0.0
                net_rev_amt = amt
                tot_rev_amt = amt

            ep   = next((p for p in existing_payments if p.get("tranche_index") == idx), None)
            # Match the Orders-page status resolution: payments[] takes priority,
            # but if that record is missing fall back to the status set directly
            # on the tranche. Before this fix the P&L silently ignored tranches
            # that were marked "paid" inline (via the tranche field) — causing
            # huge "Receivable" amounts on schools that had actually been paid.
            ep_status = (
                ep.get("status") if ep and ep.get("status")
                else tranche.get("status")
            )

            # Robustly coerce paid_amount (may be stored as str/int/float/None).
            # Source-of-truth priority: payments[].paid_amount > tranche.paid_amount > 0
            raw_paid = (
                ep.get("paid_amount") if ep and ep.get("paid_amount") not in (None, "")
                else tranche.get("paid_amount", 0)
            )
            try:
                paid = float(raw_paid or 0)
            except (TypeError, ValueError):
                paid = 0.0

            # If admin marked the tranche fully PAID without entering a
            # paid_amount, treat the full billed amount as received. Handles
            # legacy data + Cashfree-synced webhook statuses (uppercase "PAID",
            # "success", etc.).
            if paid <= 0 and ep_status in PAID_STATUSES:
                paid = tot_rev_amt

            # Partial payments: respect paid_amount when set; otherwise leave 0
            # (admin needs to enter the actual amount received).
            # No fallback for "partial" without paid_amount because we cannot
            # guess how much they actually received.

            # Clamp paid to never exceed the tranche total so partial overpays
            # in one tranche don't artificially shrink another's receivable.
            if paid > tot_rev_amt:
                paid = tot_rev_amt

            total_revenue += tot_rev_amt
            net_rev       += net_rev_amt
            gst_total     += gst_amt
            received      += paid

            # track online-collected separately (payments[] record OR tranche field)
            pmode = (
                (ep or {}).get("payment_mode")
                or tranche.get("payment_mode")
                or tranche.get("payment_method")
                or ""
            )
            if pmode in ("online", "razorpay", "cashfree", "upi"):
                online_collected += paid

        if net_rev == 0 and not tranches:
            net_rev       = float(od.get("total_amount") or 0)
            total_revenue = net_rev

        school_rev[sid] = {
            "school_name":       school.get("school_name", "Unknown"),
            "student_count":     total_students,
            "total_revenue":     round(total_revenue, 2),
            "net_revenue":       round(net_rev, 2),
            "gst":               round(gst_total, 2),
            "received":          round(received, 2),
            "online_collected":  round(online_collected, 2),
            "payment_method":    payment_method,
            "is_online_link":    False,
            "gateway_cost":      0.0,
        }

    # ── 1b. Overlay online-payment-link schools (payment_method='student') ──
    # For these schools revenue *is* whatever students actually paid through
    # the Cashfree link. We treat each PAID row as one student, sum the
    # amounts, and derive the 2 % gateway cost. This runs after the tranche
    # aggregation so it deterministically wins for online-link schools even
    # if there's a stale/empty `payments` array on the inquiry.
    online_by_school: dict = {
        row["_id"]: row
        for row in ssp_agg_rows
        if row.get("_id")
    }

    for sid, rev in school_rev.items():
        pmethod = (rev.get("payment_method") or "").lower()
        if pmethod not in ONLINE_LINK_METHODS:
            continue
        agg = online_by_school.get(sid)
        if not agg:
            # Marked as online-link but no payment link data yet — the tranche
            # revenue we computed above is misleading (real revenue is only
            # what students actually pay). Zero it out.
            rev["is_online_link"]  = True
            rev["online_students"] = 0
            rev["pending_students"] = 0
            rev["total_revenue"] = 0.0
            rev["net_revenue"]   = 0.0
            rev["gst"]           = 0.0
            rev["received"]      = 0.0
            rev["online_collected"] = 0.0
            rev["gateway_cost"]  = 0.0
            continue
        paid_amt   = float(agg.get("paid_amount") or 0)
        paid_count = int(agg.get("paid_count") or 0)
        rev.update({
            "is_online_link":    True,
            "student_count":     paid_count,             # unique paying students
            "online_students":   paid_count,
            "pending_students":  int(agg.get("pending_count") or 0),
            "total_revenue":     round(paid_amt, 2),
            "net_revenue":       round(paid_amt, 2),     # GST already inclusive on the link
            "gst":                0.0,
            "received":          round(paid_amt, 2),
            "online_collected":  round(paid_amt, 2),
            "gateway_cost":      round(paid_amt * ONLINE_GATEWAY_PCT / 100.0, 2),
        })

    # ── 1c. Backfill any school that has *paid* online-link payments but is
    # NOT already in school_rev (e.g. status='archived', 'lost', or the
    # inquiry got deleted). Without this, real revenue collected via the
    # student link would silently disappear from the P&L when the parent
    # inquiry moves outside our status whitelist.
    missing_online = [sid for sid, agg in online_by_school.items()
                      if sid and sid not in school_rev and int(agg.get("paid_count") or 0) > 0]
    if missing_online:
        extra = await db.school_inquiries.find(
            {"id": {"$in": missing_online}},
            {"_id": 0, "id": 1, "school_name": 1, "status": 1, "onboarding_data.payment_method": 1},
        ).to_list(1000)
        by_id = {s["id"]: s for s in extra}
        for sid in missing_online:
            agg = online_by_school[sid]
            s = by_id.get(sid) or {}
            paid_amt   = float(agg.get("paid_amount") or 0)
            paid_count = int(agg.get("paid_count") or 0)
            school_rev[sid] = {
                "school_name":       s.get("school_name") or f"Unknown ({sid[:8]})",
                "student_count":     paid_count,
                "online_students":   paid_count,
                "pending_students":  int(agg.get("pending_count") or 0),
                "total_revenue":     round(paid_amt, 2),
                "net_revenue":       round(paid_amt, 2),
                "gst":               0.0,
                "received":          round(paid_amt, 2),
                "online_collected":  round(paid_amt, 2),
                "payment_method":    (s.get("onboarding_data") or {}).get("payment_method") or "student",
                "is_online_link":    True,
                "gateway_cost":      round(paid_amt * ONLINE_GATEWAY_PCT / 100.0, 2),
            }

    # ── 1d. Backfill schools that have CheckIn educator earnings but are not
    # already in school_rev (e.g. status='pilot', 'lost', or no revenue yet).
    # Without this, real teacher costs would silently disappear from the P&L.
    missing_checkin = [sid for sid in checkin_by_school.keys() if sid and sid not in school_rev]
    if missing_checkin:
        extra_ck = await db.school_inquiries.find(
            {"id": {"$in": missing_checkin}},
            {"_id": 0, "id": 1, "school_name": 1, "status": 1, "onboarding_data.total_students": 1, "onboarding_data.payment_method": 1, "onboarding_data.payment_mode": 1},
        ).to_list(1000)
        for s in extra_ck:
            sid = s.get("id")
            od = s.get("onboarding_data") or {}
            school_rev.setdefault(sid, {
                "school_name":       s.get("school_name") or f"Unknown ({sid[:8]})",
                "student_count":     int(od.get("total_students") or 0),
                "total_revenue":     0.0,
                "net_revenue":       0.0,
                "gst":               0.0,
                "received":          0.0,
                "online_collected":  0.0,
                "payment_method":    od.get("payment_method") or od.get("payment_mode") or "",
                "is_online_link":    False,
                "gateway_cost":      0.0,
            })

    # ── 2. Map pre-aggregated expenses by school_id & category ─────────────────
    exp_map: dict = {}
    for row in exp_agg_rows:
        gid = row.get("_id") or {}
        sid = gid.get("school_id")
        if not sid:
            continue
        cat = (gid.get("category") or "").lower()
        amt = float(row.get("amount") or 0.0)
        school_cats = exp_map.setdefault(sid, {})
        school_cats[cat] = school_cats.get(cat, 0.0) + amt

    # Backfill: if an expense references a school not in the revenue set (e.g.
    # school still in `new`/`follow_up`/`lost`, or the id has drifted), we
    # still want it visible in the master P&L so bookkeeping additions never
    # silently disappear. Fetch those schools' names in one round-trip.
    missing_ids = [sid for sid in exp_map.keys() if sid and sid not in school_rev]
    if missing_ids:
        extra_schools = await db.school_inquiries.find(
            {"id": {"$in": missing_ids}},
            {"_id": 0, "id": 1, "school_name": 1, "onboarding_data.total_students": 1, "onboarding_data.payment_method": 1, "onboarding_data.payment_mode": 1},
        ).to_list(1000)
        for s in extra_schools:
            sid = s.get("id")
            od = s.get("onboarding_data") or {}
            school_rev[sid] = {
                "school_name":       s.get("school_name", "Unknown"),
                "student_count":     int(od.get("total_students") or 0),
                "total_revenue":     0.0,
                "net_revenue":       0.0,
                "gst":               0.0,
                "received":          0.0,
                "online_collected":  0.0,
                "payment_method":    od.get("payment_method") or od.get("payment_mode") or "",
                "is_online_link":    False,
                "gateway_cost":      0.0,
            }

    # ── 3. Build rows ─────────────────────────────────────────────────────────
    rows = []
    for sid, rev in school_rev.items():
        nr = rev["net_revenue"]
        tr = rev["total_revenue"]
        school_exp_preview = exp_map.get(sid, {})
        has_expenses = any(float(v or 0) for v in school_exp_preview.values())
        has_checkin_cost = float(checkin_by_school.get(sid) or 0) > 0
        # Only skip schools with NO revenue AND NO expenses AND NO checkin
        # educator cost. Previously we dropped any zero-revenue school even if
        # it had real expenses/costs, which caused manually-added costs
        # (School Share, marketing) or CheckIn teacher salaries to vanish
        # from the master P&L. Keeping the row lets admins see and reconcile.
        if tr == 0 and nr == 0 and not has_expenses and not has_checkin_cost:
            continue
        received   = rev["received"]
        # Compare received to total_revenue (gross incl. GST) — consistent since paid_amount is gross too
        receivable = max(tr - received, 0)

        if received <= 0:
            pay_status = "Pending"
        elif received >= tr * 0.99:   # 1% tolerance for rounding differences
            pay_status = "Paid"
        else:
            pay_status = "Partially Paid"

        school_exp = exp_map.get(sid, {})
        # For online-link schools the payment-gateway cost is 2 % of received
        # (Cashfree fee). Injected here so it flows through the normal cost
        # loop below AND rolls into total_costs / gross_profit / footer.
        # Manual overrides in school_expenses (category='payment_gateway')
        # take priority if they exceed the auto-calculated amount.
        if rev.get("gateway_cost"):
            existing_gw = float(school_exp.get("payment_gateway") or 0)
            school_exp = dict(school_exp)
            school_exp["payment_gateway"] = max(existing_gw, rev["gateway_cost"])

        # Merge CheckIn educator earnings into teacher_cost (MAX of manual
        # and auto-synced so admin overrides are never reduced).
        checkin_tc = float(checkin_by_school.get(sid) or 0)
        if checkin_tc > 0:
            existing_tc = float(school_exp.get("teacher_cost") or 0)
            if not isinstance(school_exp, dict) or school_exp is exp_map.get(sid):
                school_exp = dict(school_exp)
            school_exp["teacher_cost"] = max(existing_tc, checkin_tc)
        costs = {}
        total_costs = 0.0
        misc_cost   = 0.0

        for cat_id, cat_label in PNL_COST_KEYS:
            amt = float(school_exp.get(cat_id, 0))
            p   = round(amt / nr * 100, 1) if nr else 0
            costs[cat_id] = {"amount": round(amt, 2), "pct": p, "label": cat_label}
            total_costs  += amt

        # Misc = all expense categories NOT in PNL_COST_KEYS
        for cat_id, cat_amt in school_exp.items():
            if cat_id not in PNL_COST_IDS:
                misc_cost += float(cat_amt or 0)

        misc_cost   = round(misc_cost, 2)
        total_costs = round(total_costs + misc_cost, 2)
        misc_pct    = round(misc_cost / nr * 100, 1) if nr else 0

        gross_profit = round(nr - total_costs, 2)
        gp_pct       = round(gross_profit / nr * 100, 1) if nr else 0

        students = rev["student_count"]
        price_per_student = round(nr / students) if students else 0

        rows.append({
            "school_id":         sid,
            "school_name":       rev["school_name"],
            "student_count":     students,
            "price_per_student": price_per_student,
            "total_revenue":     tr,
            "gst":               rev["gst"],
            "net_revenue":       nr,
            "payment_status":    pay_status,
            "received":          received,
            "online_collected":  rev["online_collected"],
            "payment_method":    rev["payment_method"],
            "is_online_link":    rev.get("is_online_link", False),
            "online_students":   rev.get("online_students", 0) if rev.get("is_online_link") else 0,
            "pending_students":  rev.get("pending_students", 0) if rev.get("is_online_link") else 0,
            "receivable":        round(receivable, 2),
            "costs":             costs,
            "misc_cost":         misc_cost,
            "misc_pct":          misc_pct,
            "total_costs":       total_costs,
            "gross_profit":      gross_profit,
            "gp_pct":            gp_pct,
        })

    rows.sort(key=lambda r: r["school_name"])

    def _sum(f): return round(sum(r[f] for r in rows), 2)
    total_nr = _sum("net_revenue")
    totals = {
        "student_count":    sum(r["student_count"] for r in rows),
        "total_revenue":    _sum("total_revenue"),
        "gst":              _sum("gst"),
        "net_revenue":      total_nr,
        "received":         _sum("received"),
        "receivable":       _sum("receivable"),
        "misc_cost":        _sum("misc_cost"),
        "total_costs":      _sum("total_costs"),
        "gross_profit":     _sum("gross_profit"),
        "gp_pct":           round(_sum("gross_profit") / total_nr * 100, 1) if total_nr else 0,
        "misc_pct":         round(_sum("misc_cost") / total_nr * 100, 1) if total_nr else 0,
    }
    for cat_id, _ in PNL_COST_KEYS:
        totals[cat_id] = round(sum(r["costs"].get(cat_id, {}).get("amount", 0) for r in rows), 2)
        totals[f"{cat_id}_pct"] = round(totals[cat_id] / total_nr * 100, 1) if total_nr else 0

    return {"rows": rows, "totals": totals, "cost_keys": PNL_COST_KEYS,
            "checkin_sync": {
                "total_teacher_cost": checkin_costs.get("total", 0.0),
                "educators": checkin_costs.get("educators", 0),
                "matched_schools": len(checkin_by_school),
                "unmatched": checkin_costs.get("unmatched", []),
            }}


def _clean_header_key(raw: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(raw or "").lower())


def _parse_float_val(val: Any) -> float:
    if val is None or val == "":
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    s = re.sub(r"[₹$,\s%]", "", str(val).strip())
    s = re.sub(r"^(?:rs\.?|inr)\s*", "", s, flags=re.IGNORECASE)
    if not s:
        return 0.0
    try:
        return float(s)
    except Exception:
        return 0.0


def _parse_flexible_date(val: Any) -> str:
    if val is None or val == "":
        return ""
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, date):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, (int, float)) and 20000 <= float(val) <= 80000:
        dt = datetime(1899, 12, 30) + timedelta(days=float(val))
        return dt.strftime("%Y-%m-%d")
    s = str(val).strip()
    if not s:
        return ""
    # Already YYYY-MM-DD (optionally with timestamp)
    m_iso = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})", s)
    if m_iso:
        y, mo, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        try:
            return date(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            pass
    for fmt in (
        "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y",
        "%d-%m-%y", "%d/%m/%y",
        "%d %b %Y", "%d-%b-%Y", "%d %B %Y", "%d-%B-%Y",
        "%d %b %y", "%d-%b-%y",
        "%m/%d/%Y", "%m-%d-%Y",
        "%b %d, %Y", "%B %d, %Y",
    ):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def _parse_flexible_month(val: Any, fallback_date: str = "") -> str:
    if val is not None and val != "":
        if isinstance(val, (datetime, date)):
            return val.strftime("%Y-%m")
        s = str(val).strip()
        if re.match(r"^\d{4}[-/]\d{1,2}$", s):
            y, mo = re.split(r"[-/]", s)
            if 1 <= int(mo) <= 12:
                return f"{y}-{int(mo):02d}"
        for fmt in ("%b %Y", "%B %Y", "%b-%Y", "%B-%Y", "%m/%Y", "%m-%Y", "%Y-%m-%d"):
            try:
                return datetime.strptime(s, fmt).strftime("%Y-%m")
            except ValueError:
                continue
        parsed_d = _parse_flexible_date(val)
        if parsed_d:
            return parsed_d[:7]
    return fallback_date[:7] if fallback_date else ""


_CATEGORY_BY_NORM: Dict[str, Tuple[str, str]] = {}
for _cat in EXPENSE_CATEGORIES:
    _CATEGORY_BY_NORM[_clean_header_key(_cat["id"])] = (_cat["id"], _cat["name"])
    _CATEGORY_BY_NORM[_clean_header_key(_cat["name"])] = (_cat["id"], _cat["name"])

_CATEGORY_ALIASES: List[Tuple[Tuple[str, ...], str]] = [
    (("kit", "kits", "roboticskit"), "kit_cost"),
    (("educator", "teacher"), "teacher_cost"),
    (("logistics", "shipping", "delivery", "courier", "freight", "porter"), "logistics_cost"),
    (("book", "books", "workbook", "manual"), "books_cost"),
    (("gpshare", "growthpartner"), "gp_share"),
    (("schoolshare", "revshare", "revenueshare"), "school_share"),
    (("printing", "certification", "certificate"), "printing_certification"),
    (("renewalcommissionteam", "teamrenewal"), "renewal_commission_team"),
    (("renewalcommissionteacher", "teacherrenewal"), "renewal_commission_teachers"),
    (("marketing", "promo", "ads", "advertisement"), "marketing_cost"),
    (("software", "saas", "subscription", "license"), "software_subscription"),
    (("technology", "tech", "hosting", "server", "cloud"), "technology_cost"),
    (("office", "utility", "utilities", "stationery", "admin"), "office_expense"),
    (("rent", "lease", "facility"), "rent"),
    (("welfare", "meal", "meals", "food", "snack", "teamactivity"), "employee_welfare"),
    (("teamexpense", "teammember", "travel", "conveyance", "reimbursement"), "team_expense"),
    (("salary", "salaries", "payroll", "stipend", "incentive"), "salary"),
    (("other", "misc", "miscellaneous"), "other"),
]


def _resolve_expense_category(raw: Any) -> Tuple[str, str]:
    norm = _clean_header_key(raw)
    if norm in _CATEGORY_BY_NORM:
        return _CATEGORY_BY_NORM[norm]
    if norm:
        for keywords, cat_id in _CATEGORY_ALIASES:
            if any(kw in norm for kw in keywords):
                name = next((c["name"] for c in EXPENSE_CATEGORIES if c["id"] == cat_id), cat_id)
                return cat_id, name
    return "other", "Other Expenses"


def _build_expense_document(
    data: dict,
    user: dict,
    school: Optional[dict] = None,
    project_id: str = "",
    project_name: str = "",
    fallback_school_name: str = "General",
) -> dict:
    base_amt = _parse_float_val(data.get("subtotal") if data.get("subtotal") not in (None, "") else data.get("amount", 0))
    gst_mode = (data.get("gst_input_mode") or "").strip().lower()
    gst_rate = _parse_float_val(data.get("gst_rate"))
    gst_amt = _parse_float_val(data.get("gst_amount"))
    explicit_grand = _parse_float_val(data.get("grand_total") if data.get("grand_total") not in (None, "") else data.get("total_amount"))

    if base_amt <= 0 and explicit_grand > 0:
        if gst_amt > 0 and explicit_grand >= gst_amt:
            base_amt = round(explicit_grand - gst_amt, 2)
        elif gst_rate > 0:
            base_amt = round(explicit_grand / (1.0 + gst_rate / 100.0), 2)
            gst_amt = round(explicit_grand - base_amt, 2)
        else:
            base_amt = round(explicit_grand, 2)

    if gst_mode == "none":
        gst_rate = 0.0
        gst_amt = 0.0
    elif gst_mode == "percentage" or (gst_rate > 0 and gst_amt == 0):
        gst_amt = round(base_amt * gst_rate / 100.0, 2)
    elif gst_amt > 0 and gst_rate == 0 and base_amt > 0:
        gst_rate = round((gst_amt / base_amt) * 100.0, 2)
    elif gst_amt == 0 and gst_rate == 0 and explicit_grand > base_amt > 0:
        gst_amt = round(explicit_grand - base_amt, 2)
        gst_rate = round((gst_amt / base_amt) * 100.0, 2)

    grand_total = explicit_grand or round(base_amt + gst_amt, 2)
    gst_type = (data.get("gst_type") or "").strip() or ("GST" if gst_amt > 0 else "None")

    raw_cat = data.get("category") or data.get("category_name") or ""
    exact_cat = next((c for c in EXPENSE_CATEGORIES if c["id"] == raw_cat), None)
    if exact_cat:
        cat_id, cat_name = exact_cat["id"], exact_cat["name"]
    else:
        cat_id, cat_name = _resolve_expense_category(raw_cat)

    exp_date = _parse_flexible_date(data.get("expense_date")) or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    pay_date = _parse_flexible_date(data.get("payment_date"))
    exp_pay_date = _parse_flexible_date(data.get("expected_payment_date"))
    pay_month = _parse_flexible_month(data.get("payment_month"), pay_date or exp_date)

    raw_status = str(data.get("payment_status") or "pending").strip().lower()
    if raw_status not in ("pending", "partial", "paid"):
        raw_status = "paid" if "paid" in raw_status else ("partial" if "part" in raw_status else "pending")

    raw_mode = str(data.get("payment_mode") or "").strip().lower().replace(" ", "_")
    mode_aliases = {"bank": "bank_transfer", "neft": "bank_transfer", "rtgs": "bank_transfer", "imps": "bank_transfer", "online": "bank_transfer"}
    raw_mode = mode_aliases.get(raw_mode, raw_mode)

    alloc_type = str(data.get("allocation_type") or "").strip().lower()
    if not alloc_type:
        if school:
            alloc_type = "b2b"
        elif project_id:
            alloc_type = "project"

    now_iso = datetime.now(timezone.utc).isoformat()
    resolved_school_name = school.get("school_name", "Unknown School") if school else (fallback_school_name or "General")

    return {
        "id": str(uuid.uuid4()),
        "school_id": (school.get("id") if school else data.get("school_id", "")) or "",
        "school_name": resolved_school_name,
        "project_id": project_id,
        "project_name": project_name,
        "category": cat_id,
        "category_name": cat_name,
        "amount": round(_parse_float_val(data.get("amount", base_amt)) or base_amt, 2),
        "subtotal": round(base_amt, 2),
        "gst_amount": round(gst_amt, 2),
        "gst_rate": round(gst_rate, 2),
        "gst_type": gst_type,
        "gst_treatment": str(data.get("gst_treatment") or "exclusive").strip().lower(),
        "grand_total": round(grand_total, 2),
        "description": str(data.get("description") or "").strip(),
        "expense_date": exp_date,
        "invoice_number": str(data.get("invoice_number") or "").strip(),
        "vendor_name": str(data.get("vendor_name") or "").strip(),
        "po_number": str(data.get("po_number") or "").strip(),
        "educator_id": data.get("educator_id", ""),
        "educator_name": data.get("educator_name", ""),
        "payment_status": raw_status,
        "payment_mode": raw_mode,
        "notes": str(data.get("notes") or "").strip(),
        "attachments": data.get("attachments", []),
        "expense_breakup_type": data.get("expense_breakup_type", ""),
        "expense_breakup_value": _parse_float_val(data.get("expense_breakup_value")) if data.get("expense_breakup_value") else None,
        "expected_payment_date": exp_pay_date,
        "payment_date": pay_date,
        "payment_month": pay_month,
        "partial_amount_paid": _parse_float_val(data.get("partial_amount_paid")) if data.get("partial_amount_paid") else None,
        "partial_payment_date": _parse_flexible_date(data.get("partial_payment_date")),
        "invoice_file_url": str(data.get("invoice_file_url") or "").strip(),
        "allocation_type": alloc_type,
        "allocation_ref_id": data.get("allocation_ref_id", ""),
        "allocation_ref_label": data.get("allocation_ref_label", ""),
        "allocation_program": data.get("allocation_program", ""),
        "created_by": user.get("email"),
        "created_by_name": user.get("name"),
        "created_at": now_iso,
        "updated_at": now_iso,
    }


@router.get("/school-expenses/import-template")
async def download_expense_import_template(user: dict = Depends(get_current_user)):
    """Download a formatted Excel (.xlsx) template for bulk importing expenses."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Expenses"

    headers = [
        "Expense Date", "School Name", "Project Name", "Category",
        "Vendor Name", "Description", "Subtotal", "GST %", "GST Amount",
        "GST Type", "Total Amount", "Payment Status", "Payment Mode",
        "Payment Date", "Payment Month", "Expected Payment Date",
        "Invoice Number", "Allocation Type", "Notes",
    ]
    header_fill = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=10)
    for col_idx, h in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.column_dimensions[cell.column_letter].width = max(16, len(h) + 4)

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    month_str = today_str[:7]
    sample_rows = [
        [today_str, "General", "", "Office Expense", "Amazon Business", "Whiteboard markers & stationery", 2500, 18, 450, "GST", 2950, "paid", "upi", today_str, month_str, "", "INV-2026-001", "office", "Bought for Mumbai office"],
        [today_str, "", "", "Logistics Cost", "Porter Logistics", "Kit delivery to school", 1200, 0, 0, "None", 1200, "pending", "bank_transfer", "", month_str, today_str, "INV-2026-002", "b2b", ""],
    ]
    for r_idx, row_vals in enumerate(sample_rows, start=2):
        for c_idx, val in enumerate(row_vals, start=1):
            ws.cell(row=r_idx, column=c_idx, value=val)

    ws_ref = wb.create_sheet("Reference Values")
    ws_ref.append(["Category ID", "Category Name", "Description"])
    for cat in EXPENSE_CATEGORIES:
        ws_ref.append([cat["id"], cat["name"], cat["description"]])
    ws_ref.append([])
    ws_ref.append(["Field", "Allowed Values"])
    ws_ref.append(["Payment Status", "pending, partial, paid"])
    ws_ref.append(["Payment Mode", "cash, bank_transfer, upi, cheque, card"])
    ws_ref.append(["GST Type", "GST, IGST, CGST+SGST, None"])
    ws_ref.append(["Allocation Type", "b2b, b2c, project, office"])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="expenses_import_template.xlsx"'},
    )


@router.post("/school-expenses/bulk-import")
async def bulk_import_school_expenses(
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    """Bulk import expenses directly from an uploaded Excel (.xlsx/.xlsm) or CSV file."""
    contents = await file.read()
    filename = (file.filename or "").lower()
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    # Legacy binary .xls magic bytes (D0 CF 11 E0)
    if contents.startswith(b"\xd0\xcf\x11\xe0"):
        raise HTTPException(
            status_code=400,
            detail="Legacy .xls binary format is not supported directly by the server. Please upload as .xlsx or .csv.",
        )

    rows: List[Tuple[Any, ...]] = []
    if contents.startswith(b"PK\x03\x04") or filename.endswith((".xlsx", ".xlsm")):
        try:
            wb = load_workbook(io.BytesIO(contents), read_only=True, data_only=True)
            ws = wb.worksheets[0]
            rows = [
                tuple(row) for row in ws.iter_rows(values_only=True)
                if row and any(c is not None and str(c).strip() != "" for c in row)
            ]
        except Exception as exc:
            logger.warning("Failed parsing xlsx during expense import: %s", exc)

    if not rows:
        for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
            try:
                text = contents.decode(enc)
                sample = text[:4096]
                delim = "\t" if sample.count("\t") > sample.count(",") else (";" if sample.count(";") > sample.count(",") else ",")
                reader = csv.reader(io.StringIO(text), delimiter=delim)
                rows = [tuple(r) for r in reader if r and any(str(c).strip() != "" for c in r)]
                if rows:
                    break
            except Exception:
                continue

    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="Spreadsheet must contain a header row and at least one expense row")

    header_keywords = {"date", "expensedate", "school", "schoolname", "project", "category", "amount", "subtotal", "total", "totalamount", "grandtotal", "vendor", "description", "status"}
    header_idx = 0
    best_score = -1
    for i in range(min(10, len(rows))):
        score = sum(1 for c in rows[i] if _clean_header_key(c) in header_keywords)
        if score > best_score:
            best_score = score
            header_idx = i

    raw_headers = [_clean_header_key(h) for h in rows[header_idx]]
    data_rows = rows[header_idx + 1:]

    col_aliases = {
        "expense_date": ("expensedate", "date", "billdate", "invoicedate", "txndate"),
        "school_name": ("schoolname", "school"),
        "school_id": ("schoolid",),
        "project_name": ("projectname", "project"),
        "project_id": ("projectid",),
        "category": ("category", "categoryname", "expensecategory", "head", "type"),
        "vendor_name": ("vendorname", "vendor", "supplier", "party", "payee"),
        "description": ("description", "details", "particulars", "narration", "item"),
        "amount": ("subtotal", "baseamount", "amount", "base", "price", "cost"),
        "gst_rate": ("gst", "gstrate", "gstpercentage", "gstpercent", "taxrate"),
        "gst_amount": ("gstamount", "gstamt", "taxamount", "tax"),
        "gst_type": ("gsttype", "taxtype"),
        "grand_total": ("totalamount", "grandtotal", "total", "netamount", "finalamount"),
        "payment_status": ("paymentstatus", "status"),
        "payment_mode": ("paymentmode", "mode", "paymode"),
        "payment_date": ("paymentdate", "dateofpayment", "paiddate"),
        "payment_month": ("paymentmonth", "whichmonth", "month"),
        "expected_payment_date": ("expectedpaymentdate", "duedate"),
        "invoice_number": ("invoicenumber", "invoiceno", "billno", "billnumber"),
        "po_number": ("ponumber", "pono"),
        "allocation_type": ("allocationtype", "allocation", "spentagainst"),
        "notes": ("notes", "remark", "remarks", "comment", "comments"),
    }

    col_idx_map: Dict[str, int] = {}
    for idx_h, hkey in enumerate(raw_headers):
        if not hkey:
            continue
        for field, aliases in col_aliases.items():
            if field not in col_idx_map and hkey in aliases:
                col_idx_map[field] = idx_h
                break
    # Disambiguate "gst" vs "gst_amount": if header was literally "gst" and no gst_amount column yet, map it to gst_amount (Export CSV exports "GST" as ₹ amount)
    for idx_h, hkey in enumerate(raw_headers):
        if hkey == "gst" and "gst_amount" not in col_idx_map:
            col_idx_map["gst_amount"] = idx_h
            if col_idx_map.get("gst_rate") == idx_h:
                del col_idx_map["gst_rate"]

    if "amount" not in col_idx_map and "grand_total" not in col_idx_map:
        raise HTTPException(
            status_code=400,
            detail="Could not find an Amount / Subtotal / Total column in the uploaded file",
        )

    all_schools = await db.school_inquiries.find({}, {"_id": 0, "id": 1, "school_name": 1}).to_list(5000)
    school_by_id = {s["id"]: s for s in all_schools if s.get("id")}
    school_by_name = {(s.get("school_name") or "").strip().lower(): s for s in all_schools if s.get("school_name")}

    all_projects = await db.projects.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(1000)
    proj_by_id = {p["id"]: p for p in all_projects if p.get("id")}
    proj_by_name = {(p.get("name") or "").strip().lower(): p for p in all_projects if p.get("name")}

    to_insert: List[dict] = []
    errors: List[dict] = []
    resync_pairs = set()

    for offset, row in enumerate(data_rows):
        row_num = header_idx + offset + 2
        row_dict: Dict[str, Any] = {}
        for field, c_i in col_idx_map.items():
            if c_i < len(row):
                row_dict[field] = row[c_i]

        # Skip summary "Total" footer rows
        first_txt = str(row_dict.get("expense_date") or row_dict.get("school_name") or row_dict.get("category") or "").strip().lower()
        if first_txt in ("total", "grand total", "subtotal"):
            continue

        base_v = _parse_float_val(row_dict.get("amount"))
        grand_v = _parse_float_val(row_dict.get("grand_total"))
        if base_v <= 0 and grand_v <= 0:
            errors.append({"row": row_num, "reason": "Missing or zero amount"})
            continue

        sid = str(row_dict.get("school_id") or "").strip()
        sname_raw = str(row_dict.get("school_name") or "").strip()
        school_doc = school_by_id.get(sid) if sid else None
        if not school_doc and sname_raw and sname_raw.lower() not in ("general", "na", "n/a", "-"):
            school_doc = school_by_name.get(sname_raw.lower())
            if not school_doc:
                matches = [s for k, s in school_by_name.items() if sname_raw.lower() in k]
                if len(matches) == 1:
                    school_doc = matches[0]

        pid = str(row_dict.get("project_id") or "").strip()
        pname_raw = str(row_dict.get("project_name") or "").strip()
        proj_doc = proj_by_id.get(pid) if pid else None
        if not proj_doc and pname_raw:
            proj_doc = proj_by_name.get(pname_raw.lower())

        fallback_sname = "General" if (not sname_raw or sname_raw.lower() in ("general", "na", "n/a", "-")) else sname_raw
        exp_doc = _build_expense_document(
            row_dict,
            user=user,
            school=school_doc,
            project_id=(proj_doc["id"] if proj_doc else pid),
            project_name=(proj_doc.get("name") or pname_raw) if proj_doc else pname_raw,
            fallback_school_name=fallback_sname,
        )
        to_insert.append(exp_doc)
        if exp_doc.get("school_id") and exp_doc.get("category") in ("school_share", "gp_share"):
            resync_pairs.add((exp_doc["school_id"], exp_doc["category"]))

    if to_insert:
        await db.school_expenses.insert_many([dict(d) for d in to_insert])
        for sid_r, cat_r in resync_pairs:
            await _resync_school_share_from_expenses(sid_r, cat_r)

    return {
        "message": f"Imported {len(to_insert)} expense(s)" + (f", skipped {len(errors)}" if errors else ""),
        "imported": len(to_insert),
        "skipped": len(errors),
        "errors": errors[:50],
    }


@router.post("/school-expenses")
async def create_school_expense(data: dict, user: dict = Depends(get_current_user)):
    """Create a new expense entry.

    Optional `project_id` maps the expense to a project. When present, we
    look the project up once and store `project_name` alongside so listings
    don't need a second query. Empty/missing `project_id` = general
    expense — hidden from project-scoped views.
    """
    school = None
    if data.get("school_id"):
        school = await db.school_inquiries.find_one({"id": data.get("school_id")}, {"_id": 0})
        if not school:
            raise HTTPException(status_code=404, detail="School not found")
    elif data.get("school_name"):
        raw = str(data["school_name"]).strip()
        if raw:
            school = await db.school_inquiries.find_one(
                {"school_name": {"$regex": f"^{re.escape(raw)}$", "$options": "i"}},
                {"_id": 0},
            )
            if not school:
                candidates = await db.school_inquiries.find(
                    {"school_name": {"$regex": re.escape(raw), "$options": "i"}},
                    {"_id": 0, "id": 1, "school_name": 1},
                ).limit(3).to_list(3)
                if len(candidates) == 1:
                    school = await db.school_inquiries.find_one({"id": candidates[0]["id"]}, {"_id": 0})
            if school:
                data = dict(data)
                data["school_id"] = school["id"]

    project_id = (data.get("project_id") or "").strip()
    project_name = ""
    if project_id:
        project = await db.projects.find_one({"id": project_id}, {"_id": 0, "name": 1})
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        project_name = project.get("name") or ""

    expense = _build_expense_document(
        data,
        user=user,
        school=school,
        project_id=project_id,
        project_name=project_name,
        fallback_school_name="General",
    )

    await db.school_expenses.insert_one(expense)
    expense.pop('_id', None)  # Remove MongoDB ObjectId before returning

    # Reverse sync: when an admin adds a School Share / GP Share expense
    # directly from /admin/expenses, also refresh the linked school's
    # onboarding_data.{school_share_amount|gp_share_amount} so the amount
    # shown in the school edit modal + P&L cost column stays consistent.
    await _resync_school_share_from_expenses(expense.get("school_id"), expense.get("category"))

    return {"message": "Expense created successfully", "expense": expense}


async def _resync_school_share_from_expenses(school_id: str, category: str):
    """Aggregate all school_share / gp_share expenses for a school and write
    the sum back into `school_inquiries.onboarding_data.{school|gp}_share_amount`.

    Called after any insert / update / delete of a share-type expense so the
    School CRM edit modal + P&L pick up expense-side edits made from the
    Expenses page. No-op for non-share categories or when school_id missing.
    """
    if not school_id or category not in ("school_share", "gp_share"):
        return
    field = "school_share_amount" if category == "school_share" else "gp_share_amount"
    type_field = "school_share_type" if category == "school_share" else "gp_share_type"
    docs = await db.school_expenses.find(
        {"school_id": school_id, "category": category},
        {"_id": 0, "amount": 1}
    ).to_list(2000)
    total = float(sum(float(d.get("amount") or 0.0) for d in docs))
    existing = await db.school_inquiries.find_one(
        {"id": school_id},
        {"_id": 0, "onboarding_data": 1},
    )
    if not existing:
        return
    onboarding = dict(existing.get("onboarding_data") or {})
    onboarding[field] = total
    value_field = "school_share_value" if category == "school_share" else "gp_share_value"
    if total > 0:
        # Backfill type + value when the admin has never configured them (or
        # explicitly cleared them to 'none') in the school modal so the modal
        # reflects the expense-driven amount instead of showing 0.
        if not onboarding.get(type_field) or onboarding.get(type_field) == "none":
            onboarding[type_field] = "amount"
        # When we're in the auto-managed 'amount' mode, keep the displayed
        # `_value` string in sync with the aggregate. If admin set the type to
        # 'percentage' manually, leave their percentage value alone.
        if onboarding.get(type_field) == "amount":
            onboarding[value_field] = str(total)
    else:
        # Aggregate went to zero (all share expenses deleted) — reset the
        # cached value so the school modal doesn't show a stale value
        # alongside amount ₹0. Preserve type if admin set it manually to
        # 'percentage' — only clear when we're in auto-managed 'amount' mode.
        if onboarding.get(type_field) == "amount":
            onboarding[value_field] = ""
    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {"onboarding_data": onboarding}},
    )


@router.patch("/school-expenses/{expense_id}")
async def update_school_expense(expense_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update an expense entry.

    `project_id` can be assigned, changed, or removed (empty string). When
    changed, the cached `project_name` is refreshed automatically.
    """
    update_data = {"updated_at": datetime.now(timezone.utc).isoformat()}

    allowed_fields = ["amount", "subtotal", "gst_amount", "gst_rate", "gst_type", "gst_treatment", "grand_total",
                      "description", "expense_date", "invoice_number",
                      "vendor_name", "payment_status", "payment_mode", "notes", "attachments", "category",
                      "expense_breakup_type", "expense_breakup_value", "expected_payment_date",
                      "payment_date", "payment_month",
                      "partial_amount_paid", "partial_payment_date", "invoice_file_url"]

    numeric_fields = {"amount", "subtotal", "gst_amount", "gst_rate", "grand_total"}
    for field in allowed_fields:
        if field in data:
            if field in numeric_fields:
                update_data[field] = float(data[field] or 0)
            else:
                update_data[field] = data[field]
            if field == "category":
                update_data["category_name"] = next((c["name"] for c in EXPENSE_CATEGORIES if c["id"] == data[field]), data[field])

    # project_id — accept explicit unset (empty string) as well as reassignment.
    if "project_id" in data:
        new_pid = (data.get("project_id") or "").strip()
        update_data["project_id"] = new_pid
        if new_pid:
            project = await db.projects.find_one({"id": new_pid}, {"_id": 0, "name": 1})
            if not project:
                raise HTTPException(status_code=404, detail="Project not found")
            update_data["project_name"] = project.get("name") or ""
        else:
            update_data["project_name"] = ""

    await db.school_expenses.update_one({"id": expense_id}, {"$set": update_data})

    # If this update touched a share-type expense (amount changed, or category
    # was flipped to/from school_share/gp_share), resync the linked school's
    # onboarding_data so the school edit modal reflects the latest total.
    updated_exp = await db.school_expenses.find_one({"id": expense_id}, {"_id": 0, "school_id": 1, "category": 1})
    if updated_exp:
        await _resync_school_share_from_expenses(updated_exp.get("school_id"), updated_exp.get("category"))

    return {"message": "Expense updated successfully"}


@router.get("/school-expenses/project/{project_id}")
async def get_project_expenses(project_id: str, user: dict = Depends(get_current_user)):
    """List all expenses linked to a project + summary totals (amount, gst, total).

    Used by the Project Details → Expenses tab.
    """
    # Verify project exists (returns 404 for typos rather than empty list).
    project = await db.projects.find_one({"id": project_id}, {"_id": 0, "name": 1})
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    expenses = (
        await db.school_expenses
        .aggregate([
            {"$match": {"project_id": project_id}},
            {"$sort": {"expense_date": -1}},
            *_clean_expense_list_stages(),
        ])
        .to_list(length=None)
    )
    total = round(sum(float(e.get("amount") or 0) for e in expenses), 2)
    base_total = 0.0
    gst_total = 0.0
    grand_total = 0.0
    for e in expenses:
        raw_amt = float(e.get("amount") or 0)
        sub = float(e.get("subtotal") or 0)
        gst = float(e.get("gst_amount") or 0)
        grand = float(e.get("grand_total") or e.get("total_amount") or 0)
        base = sub if sub else (max(0.0, grand - gst) if (grand > 0 and gst > 0 and grand >= gst) else raw_amt)
        row_total = grand if grand > 0 else (base + gst)
        base_total += base
        gst_total += gst
        grand_total += row_total
    return {
        "project_id": project_id,
        "project_name": project.get("name") or "",
        "count": len(expenses),
        "total": total,
        "base_total": round(base_total, 2),
        "gst_total": round(gst_total, 2),
        "grand_total": round(grand_total, 2),
        "expenses": expenses,
    }


@router.delete("/school-expenses/{expense_id}")
async def delete_school_expense(expense_id: str, user: dict = Depends(get_current_user)):
    """Delete an expense entry"""
    # Capture share-type context before deleting so we can resync afterwards.
    exp = await db.school_expenses.find_one({"id": expense_id}, {"_id": 0, "school_id": 1, "category": 1})
    await db.school_expenses.delete_one({"id": expense_id})
    if exp:
        await _resync_school_share_from_expenses(exp.get("school_id"), exp.get("category"))
    return {"message": "Expense deleted successfully"}


@router.post("/school-expenses/bulk-delete")
async def bulk_delete_expenses(data: dict, user: dict = Depends(get_current_user)):
    """Delete multiple expense entries by IDs"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin access required")
    ids = data.get("ids", [])
    if not ids:
        raise HTTPException(status_code=400, detail="No IDs provided")
    result = await db.school_expenses.delete_many({"id": {"$in": ids}})
    return {"deleted": result.deleted_count, "message": f"Deleted {result.deleted_count} expense(s)"}


# ────────────────────────────────────────────────────────────────────
# Educator payments — thin lens over school_expenses where category
# == "teacher_cost". Values here flow directly into the School P&L
# sheet's "Educator Cost" column since it aggregates the same records.
# ────────────────────────────────────────────────────────────────────
@router.get("/educator-payments")
async def list_educator_payments(
    educator_id: Optional[str] = None,
    school_id: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Flat list of every teacher_cost expense record with school + educator context.
    Filterable by educator, school and date range. Non-admins are scoped to
    the records the general expenses endpoint would already show them."""
    query: dict = {"category": "teacher_cost"}
    if educator_id:
        query["educator_id"] = educator_id
    if school_id:
        query["school_id"] = school_id
    if start_date or end_date:
        dr: dict = {}
        if start_date:
            dr["$gte"] = start_date
        if end_date:
            dr["$lte"] = end_date
        query["expense_date"] = dr

    rows = await db.school_expenses.find(
        query,
        {
            "_id": 0, "id": 1, "school_id": 1, "school_name": 1,
            "educator_id": 1, "educator_name": 1, "amount": 1,
            "expense_date": 1, "description": 1, "payment_status": 1,
            "payment_mode": 1, "invoice_number": 1, "attachments": 1,
            "created_at": 1, "created_by": 1, "created_by_name": 1,
        },
    ).sort("expense_date", -1).to_list(5000)
    return rows


@router.get("/educator-payments/summary")
async def educator_payments_summary(user: dict = Depends(get_current_user)):
    """Group teacher_cost records by educator with per-school breakdown so the
    Admin Educators → Payments tab can render a roll-up table + drill-down.
    Records missing educator_id are grouped under a synthetic "unassigned"
    bucket so no payment silently disappears from the tab."""

    await _ensure_expense_indexes()
    pipeline = [
        {"$match": {"category": "teacher_cost"}},
        {"$group": {
            "_id": {
                "educator_id": {"$ifNull": ["$educator_id", ""]},
                "school_id": {"$ifNull": ["$school_id", ""]},
            },
            "educator_name": {"$max": {"$ifNull": ["$educator_name", ""]}},
            "school_name": {"$max": {"$ifNull": ["$school_name", ""]}},
            "count": {"$sum": 1},
            "total_amount": {"$sum": {"$convert": {"input": "$amount", "to": "double", "onError": 0, "onNull": 0}}},
            "paid_amount": {"$sum": {
                "$cond": [
                    {"$eq": [{"$toLower": {"$ifNull": ["$payment_status", ""]}}, "paid"]},
                    {"$convert": {"input": "$amount", "to": "double", "onError": 0, "onNull": 0}},
                    0,
                ]
            }},
            "last_date": {"$max": {"$ifNull": ["$expense_date", ""]}},
        }},
    ]
    grouped = await db.school_expenses.aggregate(pipeline).to_list(2000)

    # Roll into per-educator rows with a nested schools[] array.
    by_educator: dict = {}
    for g in grouped:
        eid = g["_id"].get("educator_id") or "__unassigned__"
        sid = g["_id"].get("school_id") or ""
        slot = by_educator.setdefault(eid, {
            "educator_id": eid if eid != "__unassigned__" else "",
            "educator_name": g.get("educator_name") or ("Unassigned" if eid == "__unassigned__" else ""),
            "total_amount": 0.0,
            "paid_amount": 0.0,
            "records": 0,
            "schools": [],
            "last_date": "",
        })
        slot["total_amount"] += float(g.get("total_amount") or 0)
        slot["paid_amount"]  += float(g.get("paid_amount") or 0)
        slot["records"]      += int(g.get("count") or 0)
        slot["last_date"]     = max(slot["last_date"], g.get("last_date") or "")
        slot["schools"].append({
            "school_id":   sid,
            "school_name": g.get("school_name") or "General",
            "total_amount": round(float(g.get("total_amount") or 0), 2),
            "paid_amount":  round(float(g.get("paid_amount")  or 0), 2),
            "records":      int(g.get("count") or 0),
            "last_date":    g.get("last_date") or "",
        })
        if not slot["educator_name"]:
            slot["educator_name"] = g.get("educator_name") or "Educator"

    # Backfill educator_name from applications collection if we only have the id.
    missing_ids = [eid for eid, r in by_educator.items() if eid and eid != "__unassigned__" and not r["educator_name"]]
    if missing_ids:
        async for e in db.educator_applications.find({"id": {"$in": missing_ids}}, {"_id": 0, "id": 1, "name": 1}):
            if e["id"] in by_educator:
                by_educator[e["id"]]["educator_name"] = e.get("name") or by_educator[e["id"]]["educator_name"]

    out = []
    for r in by_educator.values():
        r["total_amount"] = round(r["total_amount"], 2)
        r["paid_amount"]  = round(r["paid_amount"], 2)
        r["schools"].sort(key=lambda s: -s["total_amount"])
        out.append(r)
    out.sort(key=lambda r: -r["total_amount"])

    totals = {
        "total_amount": round(sum(r["total_amount"] for r in out), 2),
        "paid_amount":  round(sum(r["paid_amount"]  for r in out), 2),
        "records":      sum(r["records"] for r in out),
        "educators":    len([r for r in out if r["educator_id"]]),
        "schools":      len({s["school_id"] for r in out for s in r["schools"] if s["school_id"]}),
    }
    return {"educators": out, "totals": totals}



@router.post("/expenses/cleanup-duplicates")
async def cleanup_duplicate_expenses(user: dict = Depends(get_current_user)):
    """Remove duplicate expenses - keeps only the first expense per school/PO/category combination"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin access required")
    
    # Find all auto-synced expenses with PO numbers
    expenses = await db.school_expenses.find(
        {"po_number": {"$exists": True, "$ne": None}},
        {"_id": 0}
    ).to_list(10000)
    
    # Group by school_id + po_number + category
    seen = {}
    duplicates_to_delete = []
    
    for exp in expenses:
        key = f"{exp.get('school_id')}_{exp.get('po_number')}_{exp.get('category')}"
        if key in seen:
            # This is a duplicate
            duplicates_to_delete.append(exp.get('id'))
        else:
            seen[key] = exp.get('id')
    
    # Delete duplicates
    if duplicates_to_delete:
        await db.school_expenses.delete_many({"id": {"$in": duplicates_to_delete}})
    
    return {
        "message": f"Cleanup complete. Removed {len(duplicates_to_delete)} duplicate expenses.",
        "duplicates_removed": len(duplicates_to_delete)
    }


@router.post("/expenses/clear-auto-synced")
async def clear_auto_synced_expenses(user: dict = Depends(get_current_user)):
    """Clear all auto-synced expenses to allow fresh sync. Manual expenses are preserved."""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin access required")
    
    result = await db.school_expenses.delete_many({"auto_synced": True})
    
    return {
        "message": f"Cleared {result.deleted_count} auto-synced expenses. Manual expenses preserved.",
        "deleted_count": result.deleted_count
    }


# ========================
# PO API INTEGRATION (PROCUREWAY)
# ========================

_DEFAULT_VENDOR_HOST = "https://vendor-panel-5bd72.containers.snapdeploy.app"
_RETIRED_VENDOR_HOSTS = (
    "vendorplus-4.emergent.host",
    "oll-procure.preview.emergentagent.com",
    "vendor-panel-6kjc.onrender.com",
)


def _is_retired_vendor_url(url: str) -> bool:
    return any(h in (url or "") for h in _RETIRED_VENDOR_HOSTS)


_RAW_PO_API = os.environ.get("PO_API_BASE_URL", "").strip()
PO_API_BASE_URL = (
    f"{_DEFAULT_VENDOR_HOST}/api/external"
    if not _RAW_PO_API or _is_retired_vendor_url(_RAW_PO_API)
    else _RAW_PO_API.rstrip("/")
)
# SEC-004: no fallback API key. If the env var is unset, `fetch_po_data`
# fails closed with a clear 503 so we never expose a baked-in key.
PO_API_KEY = os.environ.get("PROCUREWAY_API_KEY", "")
# Production tracking URL domain (replace preview URLs with production)
PO_TRACKING_PROD_URL = os.environ.get("PO_TRACKING_URL", "https://vendor-panel-1rt3.vercel.app")

def transform_tracking_url(url: str) -> str:
    """Transform preview tracking URLs to production URLs.
    Never return base64 data URIs to avoid database document bloating.
    """
    if not url:
        return ""
    if isinstance(url, str) and url.startswith("data:"):
        return ""
    # Replace any *.preview.emergentagent.com or *.stage-preview.emergentagent.com with production domain
    url = re.sub(r'https?://[^/]*\.preview\.emergentagent\.com', PO_TRACKING_PROD_URL, url)
    url = re.sub(r'https?://[^/]*\.stage-preview\.emergentagent\.com', PO_TRACKING_PROD_URL, url)
    # Old vendor host retired for tracking pages — new panel serves /track/*.
    url = re.sub(r'https?://vendorplus-4\.emergent\.host(?=/track/)', PO_TRACKING_PROD_URL, url)
    return url

async def fetch_po_data(endpoint: str, params: dict = None, timeout: float = 60.0):
    """Helper function to fetch data from PO API"""
    if not PO_API_KEY:
        # SEC-004: fail closed when the env var isn't set instead of
        # falling back to a hardcoded key.
        raise HTTPException(
            status_code=503,
            detail="Procurement service is not configured. Contact an administrator.",
        )
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(
                f"{PO_API_BASE_URL}/{endpoint}",
                headers={"X-API-Key": PO_API_KEY},
                params=params,
                timeout=timeout,  # default 60s: vendor host cold-starts
            )
            response.raise_for_status()
            return response.json()
        except httpx.HTTPStatusError as e:
            logging.error(f"PO API HTTP error: {e.response.status_code} - {e.response.text}")
            return None
        except Exception as e:
            logging.error(f"PO API error: {str(e)}")
            return None


def _derive_public_vendor_api(po_url: str) -> str:
    """Derive `/api/public` base from `PO_API_BASE_URL` when `VENDOR_PUBLIC_API` is unset."""
    if not po_url:
        return f"{_DEFAULT_VENDOR_HOST}/api/public"
    base = re.sub(r"/api/(?:external|public)/?$", "", po_url.rstrip("/"))
    return f"{base}/api/public"


_RAW_VENDOR_PUBLIC_API = os.environ.get("VENDOR_PUBLIC_API", "").strip()
if _RAW_VENDOR_PUBLIC_API and not _is_retired_vendor_url(_RAW_VENDOR_PUBLIC_API):
    VENDOR_PUBLIC_API = _RAW_VENDOR_PUBLIC_API.rstrip("/")
else:
    VENDOR_PUBLIC_API = _derive_public_vendor_api(PO_API_BASE_URL)


async def fetch_vendor_products():
    """Fetch product catalog from vendor panel"""
    async with httpx.AsyncClient(follow_redirects=True) as client:
        try:
            response = await client.get(
                f"{VENDOR_PUBLIC_API}/products",
                timeout=60.0
            )
            response.raise_for_status()
            return response.json()
        except Exception as e:
            logging.error(f"Failed to fetch vendor products: {e}")
            return []


def match_vendor_product(products_catalog, grade, product_type, course_type):
    """Match a grade+type to the best vendor product_id.
    product_type: 'kit', 'book', 'lab_kit'
    """
    grade_str = str(grade).strip()
    grade_num = int(grade_str) if grade_str.isdigit() else 0

    if product_type == 'lab_kit':
        # Lab kits
        if course_type == 'robotics_coding_ai':
            candidates = ['lab kit-iot', 'lab kit iot', 'labkit-iot']
        else:
            candidates = ['lab kit rob', 'lab kit-rob', 'labkit rob']
        for p in products_catalog:
            name_lower = p.get('name', '').strip().lower()
            sku_lower = p.get('sku', '').strip().lower()
            for c in candidates:
                if c in name_lower or c.replace(' ', '') in sku_lower.replace('-', '').replace(' ', ''):
                    return p['id'], p['name']
        return None, None

    if product_type == 'kit':
        # Determine kit variant
        is_iot = (course_type == 'robotics_coding_ai' and grade_num >= 7)
        for p in products_catalog:
            name_lower = p.get('name', '').strip().lower()
            sku_lower = p.get('sku', '').strip().lower()
            # Match grade number in name
            if f'grade {grade_str}' in name_lower or f'g-{grade_str.zfill(2)}' in sku_lower or f'g-{grade_str}' in sku_lower:
                if is_iot and ('iot' in name_lower or 'iot' in sku_lower):
                    return p['id'], p['name']
                elif not is_iot and ('robotics' in name_lower or 'rob' in sku_lower) and 'iot' not in name_lower and 'iot' not in sku_lower:
                    return p['id'], p['name']
        # Fallback: just grade match
        for p in products_catalog:
            name_lower = p.get('name', '').strip().lower()
            if f'grade {grade_str}' in name_lower and 'book' not in name_lower:
                if is_iot and 'iot' in name_lower:
                    return p['id'], p['name']
                elif not is_iot and 'iot' not in name_lower:
                    return p['id'], p['name']
        return None, None

    if product_type == 'book':
        is_iot = (course_type == 'robotics_coding_ai' and grade_num >= 7)
        for p in products_catalog:
            name_lower = p.get('name', '').strip().lower()
            sku_lower = p.get('sku', '').strip().lower()
            if 'book' not in name_lower and 'book' not in sku_lower:
                continue
            # Match grade
            if f'g-{grade_str}' in name_lower or f'g-{grade_str}' in sku_lower or f'grade {grade_str}' in name_lower:
                if grade_num >= 7:
                    if is_iot and ('iot' in name_lower or 'iot' in sku_lower):
                        return p['id'], p['name']
                    elif not is_iot and ('rob' in name_lower or 'rob' in sku_lower):
                        return p['id'], p['name']
                else:
                    # Grade 1-6 books don't have IOT/ROB variants
                    if 'iot' not in name_lower and 'rob' not in name_lower and 'iot' not in sku_lower and 'rob' not in sku_lower:
                        return p['id'], p['name']
        return None, None

    return None, None


