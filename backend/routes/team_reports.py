"""Team member performance reports.

  GET /api/team/member-report/{user_id}?period=weekly&ref=YYYY-MM-DD
    → returns tasks, queries, CRM KPIs + time-bucketed breakdown for the member
    → also includes ROLE-BASED KPIs so each person's PDF shows the metrics
      that are actually assigned to their role (not a hardcoded set).

Used by:
  • AdminMyTeam.jsx  "Download PDF" button
  • UserPerformance.jsx  "Download PDF" button
  • Weekly cron that emails managers at 3PM Monday

The `period` argument controls both the window and the bucketing:
  weekly    → 7 days, day-wise breakdown
  monthly   → calendar month, week-wise breakdown
  quarterly → 3 months, month-wise breakdown
"""
from __future__ import annotations
import asyncio
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any, List
from calendar import monthrange

from fastapi import APIRouter, Depends, HTTPException, Query

from routes.shared import (
    db, get_current_user, has_full_admin_access, has_permission, get_managed_user_ids,
)

# Reuse the KPI machinery so role-specific metrics are always in sync
# with the /users/{id}/performance page.
try:
    from routes.kpis import (
        _compute_selected_metrics, KPI_BY_ID, _buckets_for_scope,
        _resolve_user_kpis, _target_effective_access, _perms_allow_category,
    )
except Exception:  # pragma: no cover — keeps module importable during boot
    _compute_selected_metrics = None
    KPI_BY_ID = {}
    _buckets_for_scope = None
    _resolve_user_kpis = None
    _target_effective_access = None
    _perms_allow_category = None

router = APIRouter(prefix="/team", tags=["team-reports"])

IST = timezone(timedelta(hours=5, minutes=30))


# ─────────────────────── Period helpers ────────────────────────────────
def _ist_today() -> datetime:
    return datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)


def _parse_ref(ref: Optional[str]) -> datetime:
    if ref:
        try:
            d = datetime.strptime(ref, "%Y-%m-%d").replace(tzinfo=IST)
            return d
        except ValueError:
            pass
    return _ist_today()


def _period_bounds(period: str, ref: datetime) -> tuple[datetime, datetime, str, List[tuple[str, datetime, datetime]]]:
    """Return (start, end, label, buckets).

    `buckets` = list of (bucket_key, bucket_start, bucket_end) tuples for the
    time-bucketed breakdown (day/week/month depending on period).
    """
    if period == "weekly":
        # Monday → Sunday IST
        start = ref - timedelta(days=ref.weekday())
        end = start + timedelta(days=7)
        label = f"Week of {start.strftime('%d %b %Y')}"
        buckets = []
        for i in range(7):
            d = start + timedelta(days=i)
            buckets.append((d.strftime("%Y-%m-%d"), d, d + timedelta(days=1)))
        return start, end, label, buckets

    if period == "monthly":
        start = ref.replace(day=1)
        last_day = monthrange(start.year, start.month)[1]
        end = start.replace(day=last_day) + timedelta(days=1)
        label = start.strftime("%B %Y")
        # Week-wise buckets: ISO week numbers within the month
        buckets: List[tuple[str, datetime, datetime]] = []
        cursor = start
        wk = 1
        while cursor < end:
            wk_end = cursor + timedelta(days=7 - cursor.weekday())
            if wk_end > end:
                wk_end = end
            buckets.append((f"W{wk} · {cursor.strftime('%d %b')}", cursor, wk_end))
            cursor = wk_end
            wk += 1
        return start, end, label, buckets

    if period == "quarterly":
        # 3-month window ending at ref's month
        q_start_month = ((ref.month - 1) // 3) * 3 + 1
        start = ref.replace(month=q_start_month, day=1)
        # 3 months forward
        y = start.year
        m = start.month + 3
        if m > 12:
            y += 1
            m -= 12
        end = start.replace(year=y, month=m, day=1)
        label = f"Q{((q_start_month - 1) // 3) + 1} {start.year}"
        # Month-wise buckets
        buckets = []
        for i in range(3):
            ym = start.month + i
            yy = start.year + (ym - 1) // 12
            mm = ((ym - 1) % 12) + 1
            b_start = start.replace(year=yy, month=mm, day=1)
            last_day = monthrange(yy, mm)[1]
            b_end = b_start.replace(day=last_day) + timedelta(days=1)
            buckets.append((b_start.strftime("%b %Y"), b_start, b_end))
        return start, end, label, buckets

    if period == "yearly":
        start = ref.replace(month=1, day=1)
        end = start.replace(year=start.year + 1)
        label = f"FY {start.year}"
        buckets = []
        for i in range(12):
            yy = start.year + (i // 12)
            mm = (i % 12) + 1
            b_start = start.replace(year=yy, month=mm, day=1)
            last_day = monthrange(yy, mm)[1]
            b_end = b_start.replace(day=last_day) + timedelta(days=1)
            buckets.append((b_start.strftime("%b"), b_start, b_end))
        return start, end, label, buckets

    if period == "daily":
        start = ref
        end = start + timedelta(days=1)
        label = start.strftime("%d %b %Y")
        buckets = [("Today", start, end)]
        return start, end, label, buckets

    raise HTTPException(status_code=400, detail=f"Unknown period '{period}'")


# ─────────────────────── Metric helpers ────────────────────────────────
async def _count_in_window(collection: str, uid_field: str, uid: str,
                            date_field: str, start: datetime, end: datetime,
                            extra: Optional[Dict[str, Any]] = None) -> int:
    """Count docs where uid matches AND date_field ∈ [start, end).

    Handles both datetime and ISO-string dates (tz-suffixed & naïve).
    """
    base = {uid_field: uid}
    if extra:
        base.update(extra)
    start_utc = start.astimezone(timezone.utc)
    end_utc = end.astimezone(timezone.utc)
    dt_q = {**base, date_field: {"$gte": start_utc, "$lt": end_utc}}
    str_q = {**base, date_field: {"$gte": start_utc.isoformat(), "$lt": end_utc.isoformat()}}
    naive_q = {**base, date_field: {
        "$gte": start_utc.replace(tzinfo=None).isoformat(),
        "$lt": end_utc.replace(tzinfo=None).isoformat(),
    }}
    counts = []
    for q in (dt_q, str_q, naive_q):
        try:
            counts.append(await db[collection].count_documents(q))
        except Exception:
            counts.append(0)
    return max(counts)


async def _fetch_in_window(collection: str, uid_field: str, uid: str,
                            date_field: str, start: datetime, end: datetime,
                            projection: Optional[Dict[str, int]] = None,
                            extra: Optional[Dict[str, Any]] = None,
                            limit: int = 500) -> List[Dict[str, Any]]:
    """Fetch matching docs — combines datetime + ISO-string shapes via $or."""
    start_utc = start.astimezone(timezone.utc)
    end_utc = end.astimezone(timezone.utc)
    q: Dict[str, Any] = {
        uid_field: uid,
        "$or": [
            {date_field: {"$gte": start_utc, "$lt": end_utc}},
            {date_field: {"$gte": start_utc.isoformat(), "$lt": end_utc.isoformat()}},
            {date_field: {
                "$gte": start_utc.replace(tzinfo=None).isoformat(),
                "$lt": end_utc.replace(tzinfo=None).isoformat(),
            }},
        ],
    }
    if extra:
        # Merge safely — don't clobber the $or clause
        for k, v in extra.items():
            if k == "$or":
                q.setdefault("$and", []).append({"$or": v})
            else:
                q[k] = v
    try:
        cur = db[collection].find(q, projection or {"_id": 0}).sort(date_field, -1).limit(limit)
        return await cur.to_list(limit)
    except Exception:
        return []


async def _get_member(user_id: str) -> Dict[str, Any]:
    m = await db.team_users.find_one({"id": user_id}, {"_id": 0})
    if not m:
        raise HTTPException(status_code=404, detail="Team member not found")
    role = None
    if m.get("role_id"):
        role = await db.roles.find_one({"id": m["role_id"]}, {"_id": 0, "name": 1})
    return {
        "id": m.get("id"),
        "name": m.get("name") or m.get("email") or "Team member",
        "email": m.get("email") or "",
        "phone": m.get("phone") or "",
        "role_name": (role or {}).get("name") or m.get("role_name") or "",
        "manager_name": m.get("manager_name") or "",
    }


async def _is_admin_or_manager(user: dict, target_id: str) -> bool:
    if has_full_admin_access(user) or has_permission(user, "users"):
        return True
    uid = user.get("id") or user.get("user_id") or ""
    if uid == target_id or (user.get("email") and user.get("email") == target_id):
        return True
    # Direct & transitive reports_to chain
    if uid and target_id in await get_managed_user_ids(uid):
        return True
    return False


async def _role_kpi_series(uid: str, start: datetime, end: datetime,
                            buckets: List[tuple[str, datetime, datetime]]) -> List[Dict[str, Any]]:
    """Compute the target user's permission-gated role KPIs, bucket-by-bucket.

    Mirrors `/users/{id}/performance/timeseries` so the PDF never leaks metrics
    for sections the user does not have access to.
    """
    if not _compute_selected_metrics:
        return []
    target = await db.team_users.find_one({"id": uid}, {"_id": 0})
    role_id = (target or {}).get("role_id")
    role_doc = await db.roles.find_one({"id": role_id}, {"_id": 0}) if role_id else None

    if _resolve_user_kpis:
        role_kpi_ids = await _resolve_user_kpis(target or {"id": uid}, role_doc)
    else:
        role_kpi_ids = list((role_doc or {}).get("kpis", []) or [])

    if not role_kpi_ids:
        role_kpi_ids = [
            "tasks_assigned", "tasks_completed", "tasks_overdue",
            "projects_leading", "projects_member_of",
        ]

    totals = await _compute_selected_metrics(
        uid, role_kpi_ids, start.astimezone(timezone.utc).isoformat(),
        end.astimezone(timezone.utc).isoformat(),
    )

    series_by_kpi: Dict[str, List[Dict[str, Any]]] = {kid: [] for kid in role_kpi_ids}
    for key, b_start, b_end in buckets:
        b_metrics = await _compute_selected_metrics(
            uid, role_kpi_ids, b_start.astimezone(timezone.utc).isoformat(),
            b_end.astimezone(timezone.utc).isoformat(),
        )
        for kid in role_kpi_ids:
            series_by_kpi[kid].append({"label": key, "value": b_metrics.get(kid, 0)})

    out = []
    for kid in role_kpi_ids:
        meta = KPI_BY_ID.get(kid)
        if not meta:
            continue
        out.append({
            "id":       kid,
            "name":     meta.get("label") or meta.get("name") or kid,
            "unit":     meta.get("unit", ""),
            "category": meta.get("category", ""),
            "target":   meta.get("target"),
            "total":    totals.get(kid, 0),
            "series":   series_by_kpi[kid],
        })
    return out


async def _bucket_counts(uid: str, buckets: List[tuple[str, datetime, datetime]]) -> List[Dict[str, Any]]:
    """For each bucket, roll up per-bucket metrics (including full telecalling outcomes)."""
    out = []
    _top_task_extra = {"_source_collection": {"$nin": ["task_comments", "milestones"]}, "parent_task_id": {"$in": [None, ""]}}
    for key, b_start, b_end in buckets:
        tasks_assigned = await _count_in_window(
            "tasks", "assigned_to", uid, "created_at", b_start, b_end,
            extra=_top_task_extra,
        )
        tasks_completed = await _count_in_window(
            "tasks", "assigned_to", uid, "completed_at", b_start, b_end,
            extra={**_top_task_extra, "status": {"$in": ["completed", "done"]}},
        )
        queries_assigned = await _count_in_window(
            "support_queries", "assigned_to", uid, "created_at", b_start, b_end,
        )
        queries_resolved = await _count_in_window(
            "support_queries", "assigned_to", uid, "resolved_at", b_start, b_end,
            extra={"status": {"$in": ["resolved", "closed"]}},
        )
        try:
            fv_pipe = [
                {"$match": {
                    "user_id": uid,
                    "$or": [
                        {"created_at": {"$gte": b_start.astimezone(timezone.utc), "$lt": b_end.astimezone(timezone.utc)}},
                        {"created_at": {"$gte": b_start.astimezone(timezone.utc).isoformat(), "$lt": b_end.astimezone(timezone.utc).isoformat()}},
                    ],
                }},
                {"$project": {"n": {"$size": {"$ifNull": ["$school_visits", []]}}}},
                {"$group": {"_id": None, "n": {"$sum": "$n"}}},
            ]
            agg = await db.field_reports.aggregate(fv_pipe).to_list(1)
            field_visits = int((agg[0] or {}).get("n") or 0) if agg else 0
        except Exception:
            field_visits = 0
        calls_made, calls_connected, leads_interested, meetings_booked = await asyncio.gather(
            _count_in_window("telecalling_activity", "user_id", uid, "created_at", b_start, b_end, extra={"event": "call_made"}),
            _count_in_window("telecalling_activity", "user_id", uid, "created_at", b_start, b_end, extra={"event": "call_picked"}),
            _count_in_window("telecalling_activity", "user_id", uid, "created_at", b_start, b_end, extra={"event": "lead_interested"}),
            _count_in_window("telecalling_activity", "user_id", uid, "created_at", b_start, b_end, extra={"event": "meeting_booked"}),
        )
        out.append({
            "key": key,
            "day": b_start.strftime("%A"),
            "start": b_start.strftime("%Y-%m-%d"),
            "end": (b_end - timedelta(seconds=1)).strftime("%Y-%m-%d"),
            "tasks_assigned":   tasks_assigned,
            "tasks_completed":  tasks_completed,
            "queries_assigned": queries_assigned,
            "queries_resolved": queries_resolved,
            "field_visits":     field_visits,
            "calls_made":       calls_made,
            "calls_connected":  calls_connected,
            "leads_interested": leads_interested,
            "meetings_booked":  meetings_booked,
        })
    return out


def _to_ist_day(val) -> str:
    if not val:
        return ""
    try:
        dt = val if isinstance(val, datetime) else datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        if not dt.tzinfo:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).strftime("%Y-%m-%d")
    except Exception:
        s = str(val)[:10]
        return s if len(s) == 10 else ""


def _build_daily_breakdown(
    period: str,
    start: datetime,
    end: datetime,
    tasks_assigned: List[Dict[str, Any]],
    tasks_completed: List[Dict[str, Any]],
    queries_assigned: List[Dict[str, Any]],
    queries_resolved: List[Dict[str, Any]],
    field_reports_docs: List[Dict[str, Any]],
    tc_events: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Build day-wise breakdown rows across [start, end) in IST using single-pass bucketing."""
    by_day: Dict[str, Dict[str, Any]] = {}

    def _slot(day_str: str) -> Optional[Dict[str, Any]]:
        if not day_str:
            return None
        if day_str not in by_day:
            try:
                dt_obj = datetime.strptime(day_str, "%Y-%m-%d")
                lbl = dt_obj.strftime("%d %b")
                day_name = dt_obj.strftime("%A")
            except Exception:
                lbl = day_str
                day_name = ""
            by_day[day_str] = {
                "date": day_str,
                "label": lbl,
                "day": day_name,
                "tasks_assigned": 0,
                "tasks_completed": 0,
                "queries_assigned": 0,
                "queries_resolved": 0,
                "field_visits": 0,
                "calls_made": 0,
                "calls_connected": 0,
                "leads_interested": 0,
                "meetings_booked": 0,
            }
        return by_day[day_str]

    if period in ("daily", "weekly", "monthly"):
        cur = start
        while cur < end:
            _slot(cur.strftime("%Y-%m-%d"))
            cur += timedelta(days=1)

    for t in tasks_assigned:
        s = _slot(_to_ist_day(t.get("assigned_at") or t.get("created_at")))
        if s:
            s["tasks_assigned"] += 1
    for t in tasks_completed:
        s = _slot(_to_ist_day(t.get("completed_at")))
        if s:
            s["tasks_completed"] += 1
    for q in queries_assigned:
        s = _slot(_to_ist_day(q.get("created_at")))
        if s:
            s["queries_assigned"] += 1
    for q in queries_resolved:
        s = _slot(_to_ist_day(q.get("resolved_at")))
        if s:
            s["queries_resolved"] += 1
    for fr in field_reports_docs:
        day_s = _to_ist_day((fr.get("check_in") or {}).get("at") or fr.get("created_at"))
        s = _slot(day_s)
        if s:
            s["field_visits"] += len(fr.get("school_visits") or [])
    for ev in tc_events:
        s = _slot(ev.get("day") or _to_ist_day(ev.get("created_at")))
        if s:
            ek = ev.get("event")
            if ek == "call_made":
                s["calls_made"] += 1
            elif ek == "call_picked":
                s["calls_connected"] += 1
            elif ek == "lead_interested":
                s["leads_interested"] += 1
            elif ek == "meeting_booked":
                s["meetings_booked"] += 1

    rows = [by_day[k] for k in sorted(by_day.keys())]
    if period in ("quarterly", "yearly"):
        rows = [
            r for r in rows
            if any(r[k] > 0 for k in (
                "tasks_assigned", "tasks_completed", "queries_assigned",
                "queries_resolved", "field_visits", "calls_made",
                "calls_connected", "leads_interested", "meetings_booked",
            ))
        ]
    return rows


# ─────────────────────── Endpoint ──────────────────────────────────────
@router.get("/member-report/{user_id}")
async def team_member_report(
    user_id: str,
    period: str = Query("weekly", pattern="^(daily|weekly|monthly|quarterly|yearly)$"),
    ref: Optional[str] = Query(None, description="Anchor date YYYY-MM-DD; defaults to today"),
    user: dict = Depends(get_current_user),
):
    if not await _is_admin_or_manager(user, user_id):
        raise HTTPException(status_code=403, detail="You are not allowed to view this report")

    member = await _get_member(user_id)
    ref_dt = _parse_ref(ref)
    start, end, period_label, buckets = _period_bounds(period, ref_dt)

    # ── Roll-up totals ────────────────────────────────────────────
    task_proj = {
        "_id": 0, "id": 1, "code": 1, "title": 1, "status": 1, "priority": 1,
        "created_at": 1, "assigned_at": 1, "completed_at": 1, "due_date": 1,
        "assigned_by": 1, "assigned_by_name": 1, "project_name": 1,
    }
    _top_task_extra = {"_source_collection": {"$nin": ["task_comments", "milestones"]}, "parent_task_id": {"$in": [None, ""]}}
    tasks_assigned = await _fetch_in_window(
        "tasks", "assigned_to", user_id, "created_at", start, end,
        projection=task_proj, extra=_top_task_extra,
    )
    tasks_completed = await _fetch_in_window(
        "tasks", "assigned_to", user_id, "completed_at", start, end,
        projection=task_proj, extra={**_top_task_extra, "status": {"$in": ["completed", "done"]}},
    )
    today_ist = datetime.now(IST).date().isoformat()
    open_tasks_all = await db.tasks.find(
        {
            "assigned_to": user_id,
            **_top_task_extra,
            "status": {"$ne": "completed"},
        },
        task_proj,
    ).sort("due_date", 1).to_list(300)

    # Batch-resolve missing `assigned_by_name` across all task lists
    assigner_ids = {
        t.get("assigned_by")
        for t in (tasks_assigned + tasks_completed + open_tasks_all)
        if t.get("assigned_by") and not t.get("assigned_by_name")
    }
    assigner_map: Dict[str, str] = {}
    if assigner_ids:
        async for u_doc in db.team_users.find({"id": {"$in": list(assigner_ids)}}, {"_id": 0, "id": 1, "name": 1}):
            assigner_map[u_doc["id"]] = u_doc.get("name", "")
        missing_a = [aid for aid in assigner_ids if aid not in assigner_map]
        if missing_a:
            async for a_doc in db.admins.find({"id": {"$in": missing_a}}, {"_id": 0, "id": 1, "name": 1}):
                assigner_map[a_doc["id"]] = a_doc.get("name", "")

    for t in (tasks_assigned + tasks_completed + open_tasks_all):
        if not t.get("assigned_by_name") and t.get("assigned_by"):
            t["assigned_by_name"] = assigner_map.get(t["assigned_by"], "")
        if not t.get("assigned_at"):
            t["assigned_at"] = t.get("created_at")

    tasks_overdue = [
        {**t, "is_overdue": True}
        for t in open_tasks_all
        if (t.get("status") or "").lower() not in ("completed", "done", "rejected", "pending_approval", "cancelled")
        and t.get("due_date") and str(t["due_date"])[:10] < today_ist
    ]
    overdue_ids = {t.get("id") for t in tasks_overdue}
    tasks_pending = [
        {**t, "is_overdue": False}
        for t in open_tasks_all
        if t.get("id") not in overdue_ids
    ]

    queries_assigned = await _fetch_in_window(
        "support_queries", "assigned_to", user_id, "created_at", start, end,
        projection={"_id": 0, "id": 1, "ticket_number": 1, "main_category": 1,
                    "category": 1, "sub_category": 1, "status": 1, "priority": 1,
                    "created_at": 1, "assigned_at": 1, "resolved_at": 1, "name": 1, "email": 1},
    )
    queries_resolved_list = await _fetch_in_window(
        "support_queries", "assigned_to", user_id, "resolved_at", start, end,
        projection={"_id": 0, "id": 1, "ticket_number": 1, "status": 1, "priority": 1,
                    "created_at": 1, "assigned_at": 1, "resolved_at": 1, "name": 1},
        extra={"status": {"$in": ["resolved", "closed"]}},
    )

    # ── CRM totals for this user ──────────────────────────────────
    leads_added = await _count_in_window(
        "school_inquiries", "assigned_to", user_id, "created_at", start, end,
    )
    schools_onboarded = await _count_in_window(
        "school_inquiries", "assigned_to", user_id, "onboarded_at", start, end,
        extra={"status": {"$in": ["onboarded", "active"]}},
    )
    student_leads = await _count_in_window(
        "student_inquiries", "assigned_to", user_id, "created_at", start, end,
    )

    # ── Field & telecalling totals + detailed lists ───────────────
    tc_events = await _fetch_in_window(
        "telecalling_activity", "user_id", user_id, "created_at", start, end,
        projection={"_id": 0, "contact_id": 1, "event": 1, "day": 1, "created_at": 1},
        limit=5000,
    )
    calls_made = sum(1 for e in tc_events if e.get("event") == "call_made")
    calls_connected_total = sum(1 for e in tc_events if e.get("event") == "call_picked")
    leads_interested_total = sum(1 for e in tc_events if e.get("event") == "lead_interested")
    meetings_booked_total = sum(1 for e in tc_events if e.get("event") == "meeting_booked")
    tc_pickup_rate = round((calls_connected_total / calls_made) * 100.0, 1) if calls_made else 0.0

    # Batch-resolve contact info for telecalling detail table (latest outcome per contact)
    tc_cids = list({e.get("contact_id") for e in tc_events if e.get("contact_id")})
    tc_contact_map: Dict[str, Dict[str, Any]] = {}
    if tc_cids:
        async for c in db.telecalling_contacts.find(
            {"id": {"$in": tc_cids}},
            {"_id": 0, "id": 1, "school_name": 1, "name": 1, "contact_person": 1, "phone": 1, "city": 1, "status": 1},
        ):
            tc_contact_map[c["id"]] = c
    event_rank = {"meeting_booked": 4, "lead_interested": 3, "call_picked": 2, "call_made": 1}
    tc_by_contact: Dict[str, Dict[str, Any]] = {}
    for ev in tc_events:
        cid = ev.get("contact_id") or ev.get("created_at")
        ek = ev.get("event") or "call_made"
        prev = tc_by_contact.get(cid)
        if not prev or event_rank.get(ek, 0) > event_rank.get(prev["event"], 0):
            tc_by_contact[cid] = {
                "cid": ev.get("contact_id"),
                "event": ek,
                "date": ev.get("day") or ev.get("created_at"),
            }
    recent_calls = []
    for item in list(tc_by_contact.values())[:60]:
        c = tc_contact_map.get(item.get("cid") or "", {})
        recent_calls.append({
            "date": item.get("date"),
            "name": c.get("school_name") or c.get("name") or c.get("contact_person") or "—",
            "phone": c.get("phone") or "—",
            "city": c.get("city") or "—",
            "outcome": item.get("event", "").replace("_", " ").title(),
            "status": (c.get("status") or "").replace("_", " ").title() or "—",
        })

    # Field reports in window (for totals, list, and daily breakdown)
    field_reports_docs = await _fetch_in_window(
        "field_reports", "user_id", user_id, "created_at", start, end,
        projection={"_id": 0, "id": 1, "check_in": 1, "school_visits": 1, "distance_km": 1, "created_at": 1},
        limit=500,
    )
    field_visits_list: List[Dict[str, Any]] = []
    fv_entries = 0
    fv_leads = 0
    fv_km = 0.0
    for fr in field_reports_docs:
        fv_km += float(fr.get("distance_km") or 0)
        rep_date = (fr.get("check_in") or {}).get("at") or fr.get("created_at")
        for v in (fr.get("school_visits") or []):
            got_entry = (v.get("got_entry") or "no").lower() == "yes"
            interested = (v.get("lead_interested") or "no").lower() == "yes"
            if got_entry:
                fv_entries += 1
            if interested:
                fv_leads += 1
            field_visits_list.append({
                "date": v.get("at") or rep_date,
                "school_name": v.get("school_name") or "School Visit",
                "city": v.get("city") or v.get("location_label") or "—",
                "board": v.get("board") or "—",
                "met_with": v.get("met_with") or "—",
                "got_entry": "Yes" if got_entry else "No",
                "lead_interested": "Yes" if interested else "No",
                "book_samples": f"Yes ({v.get('book_samples_qty') or 1})" if (v.get("book_samples_given") or "").lower() == "yes" else "No",
                "notes": (v.get("notes") or "")[:80],
            })

    field_totals = {
        "days":    len(field_reports_docs),
        "visits":  len(field_visits_list),
        "entries": fv_entries,
        "leads":   fv_leads,
        "km":      round(fv_km, 2),
    }

    # Check target user permissions for optional sections
    target_doc = await db.team_users.find_one({"id": user_id}, {"_id": 0})
    t_role_doc = await db.roles.find_one({"id": (target_doc or {}).get("role_id")}, {"_id": 0}) if (target_doc or {}).get("role_id") else None
    if _target_effective_access and _perms_allow_category:
        t_full, t_perms = _target_effective_access(target_doc or {"id": user_id}, t_role_doc)
        has_field_access = _perms_allow_category(t_full, t_perms, "Field Ops")
        has_tc_access = _perms_allow_category(t_full, t_perms, "Telecalling")
        has_support_access = _perms_allow_category(t_full, t_perms, "Support Center")
    else:
        has_field_access = True
        has_tc_access = True
        has_support_access = True

    # ── Bucket-wise breakdown + Day-wise breakdown ────────────────
    bucket_data = await _bucket_counts(user_id, buckets)
    daily_breakdown = _build_daily_breakdown(
        period=period,
        start=start,
        end=end,
        tasks_assigned=tasks_assigned,
        tasks_completed=tasks_completed,
        queries_assigned=queries_assigned,
        queries_resolved=queries_resolved_list,
        field_reports_docs=field_reports_docs if has_field_access else [],
        tc_events=tc_events if has_tc_access else [],
    )

    # ── ROLE-BASED KPIs (matches /users/{id}/performance/timeseries) ──
    role_kpis = await _role_kpi_series(user_id, start, end, buckets)

    # ── Projects the user leads / participates in (period-active) ─────
    async def _projects_for(role_key: str) -> List[Dict[str, Any]]:
        # Any project where user is a lead / member and touched during the period
        q: Dict[str, Any] = {}
        if role_key == "lead":
            q = {"$or": [{"lead_id": user_id}, {"leader_id": user_id}, {"project_lead_id": user_id}]}
        else:
            q = {"$or": [{"member_ids": user_id}, {"members": user_id}]}
        try:
            docs = await db.projects.find(
                q,
                {"_id": 0, "id": 1, "name": 1, "title": 1, "status": 1,
                 "progress": 1, "priority": 1, "due_date": 1, "start_date": 1,
                 "created_at": 1, "updated_at": 1, "lead_id": 1, "leader_id": 1,
                 "project_lead_id": 1, "lead_name": 1, "member_ids": 1, "members": 1},
            ).sort("updated_at", -1).limit(80).to_list(80)
        except Exception:
            return []
        # Normalize a few fields
        for d in docs:
            d["name"] = d.get("name") or d.get("title") or "—"
            d["lead"] = d.get("lead_name") or ""
        return docs

    projects_leading, projects_member = await asyncio.gather(
        _projects_for("lead"),
        _projects_for("member"),
    )
    # De-dupe: if a user is both lead and member, keep in "leading" only
    lead_ids = {p.get("id") for p in projects_leading if p.get("id")}
    projects_member = [p for p in projects_member if p.get("id") not in lead_ids]

    # ── Breakdown unit label for the frontend ─────────────────────
    unit_label = {
        "daily": "hour",
        "weekly": "day",
        "monthly": "week",
        "quarterly": "month",
        "yearly": "month",
    }.get(period, "day")

    return {
        "user": member,
        "period": {
            "type": period,
            "start": start.strftime("%Y-%m-%d"),
            "end": (end - timedelta(seconds=1)).strftime("%Y-%m-%d"),
            "label": period_label,
        },
        "breakdown_unit": unit_label,
        "buckets": bucket_data,
        "daily_breakdown": daily_breakdown,
        "permissions": {
            "field_reports": has_field_access,
            "telecalling": has_tc_access,
            "support": has_support_access,
        },
        "totals": {
            "tasks_assigned":   len(tasks_assigned),
            "tasks_completed":  len(tasks_completed),
            "tasks_pending":    len(tasks_pending),
            "tasks_overdue":    len(tasks_overdue),
            "queries_assigned": len(queries_assigned),
            "queries_resolved": len(queries_resolved_list),
            "leads_added":      leads_added,
            "schools_onboarded": schools_onboarded,
            "student_leads":    student_leads,
            "calls_made":       calls_made,
            "calls_connected":  calls_connected_total,
            "leads_interested": leads_interested_total,
            "meetings_booked":  meetings_booked_total,
            "pickup_rate":      tc_pickup_rate,
            "field_visits":     field_totals["visits"],
            "field_entries":    field_totals["entries"],
            "field_leads":      field_totals["leads"],
            "field_days":       field_totals["days"],
            "field_km":         field_totals["km"],
        },
        "tasks": {
            "assigned":  tasks_assigned,
            "completed": tasks_completed,
            "pending":   tasks_pending,
            "overdue":   tasks_overdue,
        },
        "field_visits_list": field_visits_list if has_field_access else [],
        "telecalling": {
            "calls_made":       calls_made,
            "calls_picked":     calls_connected_total,
            "leads_interested": leads_interested_total,
            "meetings_booked":  meetings_booked_total,
            "pickup_rate":      tc_pickup_rate,
            "recent_calls":     recent_calls if has_tc_access else [],
        },
        "queries": {
            "assigned": queries_assigned,
            "resolved": queries_resolved_list,
        },
        "crm": {
            "leads_added":       leads_added,
            "schools_onboarded": schools_onboarded,
            "student_leads":     student_leads,
        },
        "role_kpis": role_kpis,
        "projects": {
            "leading":  projects_leading,
            "member":   projects_member,
        },
    }
