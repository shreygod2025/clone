"""
KPI catalog & per-user performance metrics.

Endpoints:
  GET /api/kpis/catalog                     -> list of available KPIs (grouped)
  GET /api/users/{user_id}/performance      -> computed metrics for that user
                                               query: month (1-12), year (YYYY)
"""
from fastapi import APIRouter, HTTPException, Depends, Query
from datetime import datetime, timezone, timedelta
from calendar import monthrange
from typing import Optional
import asyncio
import uuid

from routes.shared import (
    db, get_current_user, has_full_admin_access, has_permission, get_managed_user_ids,
)

router = APIRouter(tags=["kpis"])


# ── KPI Catalog ───────────────────────────────────────────────────────────────
# Each KPI has: id, label, category, unit, description
# Only these are computable today (backed by real data in preview/prod).
KPI_CATALOG = [
    # Support Center — sourced from `support_queries` (assigned_to = team_user.id)
    # `tickets_assigned` is a *workload snapshot* (how many tickets were on
    # this user's plate during the bucket), so we use max() across buckets
    # instead of sum() to avoid double-counting a backlog ticket in every
    # week it stayed open.
    {"id": "support_tickets_assigned", "label": "No. of tickets assigned", "category": "Support Center", "unit": "count"},
    {"id": "support_tickets_resolved", "label": "No. of tickets resolved", "category": "Support Center", "unit": "count"},
    {"id": "support_avg_resolution_hours", "label": "Avg resolution time (hours)", "category": "Support Center", "unit": "hours"},
    {"id": "support_resolution_rate", "label": "Resolution rate (%)", "category": "Support Center", "unit": "%"},
    {"id": "support_overdue_queries", "label": "Overdue queries (open > 24h)", "category": "Support Center", "unit": "count", "aggregation": "snapshot"},

    # Sales B2B — sourced from `school_inquiries`
    {"id": "b2b_leads_assigned", "label": "No. of school leads assigned", "category": "Sales — B2B", "unit": "count"},
    {"id": "b2b_schools_onboarded", "label": "No. of schools onboarded", "category": "Sales — B2B", "unit": "count"},
    {"id": "b2b_conversion_rate", "label": "Conversion rate (%)", "category": "Sales — B2B", "unit": "%"},
    {"id": "b2b_revenue_generated", "label": "Revenue generated (₹)", "category": "Sales — B2B", "unit": "₹"},
    {"id": "b2b_avg_deal_size", "label": "Avg deal size (₹)", "category": "Sales — B2B", "unit": "₹"},
    {"id": "b2b_renewal_rate", "label": "Renewal rate (%)", "category": "Sales — B2B", "unit": "%"},
    {"id": "b2b_lost_schools", "label": "No. of lost schools", "category": "Sales — B2B", "unit": "count"},

    # HR & Educator Department — sourced from `team_requirements`, `open_requirements`,
    # `team_applications`, `team_users`, `educator_applications`, `support_queries`,
    # `hr_meeting_attendance`, and `tasks`
    {"id": "hr_team_openings", "label": "Team openings", "category": "HR", "unit": "count"},
    {"id": "hr_openings_filled", "label": "Openings filled", "category": "HR", "unit": "count"},
    {"id": "hr_openings_over_deadline", "label": "Openings over deadline", "category": "HR", "unit": "count", "aggregation": "snapshot"},
    {"id": "hr_requirement_fulfilment_rate", "label": "Hiring requirement fulfilment rate (%)", "category": "HR", "unit": "%"},
    {"id": "hr_deadline_compliance_rate", "label": "Hiring deadline compliance (%)", "category": "HR", "unit": "%"},
    {"id": "hr_hiring_turnaround_days", "label": "Hiring turnaround time (days)", "category": "HR", "unit": "days"},
    {"id": "hr_retention_rate", "label": "Employee & educator retention rate (%)", "category": "HR", "unit": "%"},
    {"id": "hr_voluntary_exits", "label": "Voluntary exits", "category": "HR", "unit": "count"},
    {"id": "hr_performance_terminations", "label": "Performance-related terminations", "category": "HR", "unit": "count"},
    {"id": "hr_query_resolution_rate", "label": "HR query resolution rate (%)", "category": "HR", "unit": "%"},
    {"id": "hr_query_turnaround_hours", "label": "HR query turnaround time (hours)", "category": "HR", "unit": "hours"},
    {"id": "hr_meeting_attendance_rate", "label": "Employee engagement & meeting attendance (%)", "category": "HR", "unit": "%"},
    {"id": "hr_employee_productivity_rate", "label": "Overall employee productivity & KPI achievement (%)", "category": "HR", "unit": "%"},
    {"id": "hr_hiring_quality_score", "label": "Quality of hiring (probation score %)", "category": "HR", "unit": "%"},

    # Educator HR — sourced from `open_requirements` + `educator_onboarding`
    {"id": "edu_requirements", "label": "Educator requirements", "category": "Educator HR", "unit": "count"},
    {"id": "edu_requirements_fulfilled", "label": "Requirements fulfilled", "category": "Educator HR", "unit": "count"},
    {"id": "edu_requirements_over_deadline", "label": "Requirements over deadline", "category": "Educator HR", "unit": "count", "aggregation": "snapshot"},

    # Growth Partners — sourced from `growth_partners`
    {"id": "gp_leads", "label": "Growth partner leads", "category": "Growth Partners", "unit": "count"},
    {"id": "gp_onboarded", "label": "New growth partners onboarded", "category": "Growth Partners", "unit": "count"},
    {"id": "gp_conversions", "label": "Conversions", "category": "Growth Partners", "unit": "count"},

    # Sales B2C — sourced from `student_inquiries`
    {"id": "b2c_leads_assigned", "label": "No. of student leads assigned", "category": "Sales — B2C", "unit": "count"},
    {"id": "b2c_bookings_closed", "label": "No. of bookings/orders closed", "category": "Sales — B2C", "unit": "count"},
    {"id": "b2c_conversion_rate", "label": "Conversion rate (%)", "category": "Sales — B2C", "unit": "%"},
    {"id": "b2c_revenue_generated", "label": "Revenue generated (₹)", "category": "Sales — B2C", "unit": "₹"},

    # Telecalling — sourced from `telecalling_activity`
    {"id": "tc_calls_made",       "label": "Calls made",       "category": "Telecalling", "unit": "count"},
    {"id": "tc_calls_picked",     "label": "Calls picked",     "category": "Telecalling", "unit": "count"},
    {"id": "tc_leads_interested", "label": "Leads interested", "category": "Telecalling", "unit": "count"},
    {"id": "tc_meetings_booked",  "label": "Meetings booked",  "category": "Telecalling", "unit": "count"},


    # Social Media — sourced from `social_media_snapshots`
    # These are channel-level metrics (shared org-wide) shown for any user whose role owns social media growth.
    {"id": "social_ig_follower_growth",   "label": "Instagram follower growth",    "category": "Social Media", "unit": "count", "aggregation": "delta"},
    {"id": "social_ig_engagement_growth", "label": "Instagram engagement growth (%)", "category": "Social Media", "unit": "%", "aggregation": "delta"},
    {"id": "social_yt_subscriber_growth", "label": "YouTube subscriber growth",    "category": "Social Media", "unit": "count", "aggregation": "delta"},
    {"id": "social_yt_engagement_growth", "label": "YouTube engagement growth (%)",   "category": "Social Media", "unit": "%", "aggregation": "delta"},

    # Future Skills — sourced from `future_skills_leads`, `future_skills_trials`, `future_skills_subscriptions`
    # These are program-wide funnel metrics, shown org-wide for any user whose role owns Future Skills growth.
    {"id": "fs_leads_generated",  "label": "FS leads generated",       "category": "Future Skills", "unit": "count"},
    {"id": "fs_lead_to_trial",    "label": "FS lead → trial rate (%)", "category": "Future Skills", "unit": "%"},
    {"id": "fs_trial_to_paid",    "label": "FS trial → paid rate (%)", "category": "Future Skills", "unit": "%"},
    {"id": "fs_revenue",          "label": "FS revenue (₹)",           "category": "Future Skills", "unit": "₹"},
    {"id": "fs_aov",              "label": "FS avg order value (₹)",   "category": "Future Skills", "unit": "₹"},
    {"id": "fs_profit_margin",    "label": "FS profit margin (%)",     "category": "Future Skills", "unit": "%"},

    # Task & Project Delivery — sourced from `tasks` and `projects`
    {"id": "tasks_assigned", "label": "Tasks assigned", "category": "Tasks & Responsibilities", "unit": "count"},
    {"id": "tasks_completed", "label": "Tasks completed", "category": "Tasks & Responsibilities", "unit": "count"},
    {"id": "tasks_overdue", "label": "Tasks overdue", "category": "Tasks & Responsibilities", "unit": "count", "aggregation": "snapshot"},
    {"id": "projects_member_of", "label": "Projects assigned to", "category": "Tasks & Responsibilities", "unit": "count", "aggregation": "max"},
    {"id": "projects_leading", "label": "Projects leading", "category": "Tasks & Responsibilities", "unit": "count", "aggregation": "max"},

    # Field Ops — sourced from `field_reports`
    {"id": "field_days_on_ground", "label": "Days on field", "category": "Field Ops", "unit": "count"},
    {"id": "field_schools_visited", "label": "Schools visited", "category": "Field Ops", "unit": "count"},
    {"id": "field_schools_interested", "label": "Schools interested", "category": "Field Ops", "unit": "count"},
    {"id": "field_entries_gained", "label": "Entries gained (met contact)", "category": "Field Ops", "unit": "count"},

]

KPI_BY_ID = {k["id"]: k for k in KPI_CATALOG}


@router.get("/kpis/catalog")
async def get_kpi_catalog(user: dict = Depends(get_current_user)):
    """Return all KPIs available for role assignment, grouped by category."""
    groups = {}
    for kpi in KPI_CATALOG:
        groups.setdefault(kpi["category"], []).append(kpi)
    return {"catalog": KPI_CATALOG, "grouped": groups}


# ── Access control helper ─────────────────────────────────────────────────────
async def _is_admin_or_manager_of(requester: dict, target_user_id: str) -> bool:
    """Admins, full-access / Users-permitted roles, self, or direct/transitive managers can view performance."""
    if not requester or not target_user_id:
        return False
    if has_full_admin_access(requester) or has_permission(requester, "users"):
        return True
    requester_id = requester.get("id") or requester.get("user_id")
    if not requester_id:
        return False
    if requester_id == target_user_id:
        return True
    managed_ids = await get_managed_user_ids(requester_id)
    if target_user_id in managed_ids:
        return True
    # Also walk target's reports_to chain upward in case target is marked inactive
    seen = set()
    current_id = target_user_id
    while current_id and current_id not in seen:
        seen.add(current_id)
        doc = await db.team_users.find_one({"id": current_id}, {"_id": 0, "reports_to": 1})
        if not doc:
            return False
        manager_id = (doc.get("reports_to") or "").strip()
        if not manager_id:
            return False
        if manager_id == requester_id:
            return True
        current_id = manager_id
    return False


# ── Metric computation ────────────────────────────────────────────────────────
def _month_bounds_iso(month: int, year: int) -> tuple[str, str]:
    """Return ISO strings for start and end (inclusive) of the given month."""
    if not (1 <= month <= 12):
        raise HTTPException(status_code=400, detail="month must be 1-12")
    start = datetime(year, month, 1, tzinfo=timezone.utc)
    last_day = monthrange(year, month)[1]
    end = datetime(year, month, last_day, 23, 59, 59, 999999, tzinfo=timezone.utc)
    return start.isoformat(), end.isoformat()


def _scope_bounds_iso(scope: str, ref_iso: Optional[str] = None) -> tuple[str, str]:
    """Return ISO (start, end) for scope in {'today','week','month','year'} anchored to ref date.

    ref_iso is a YYYY-MM-DD string. Defaults to today (UTC).
    """
    if ref_iso:
        try:
            ref = datetime.strptime(ref_iso[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid ref date; use YYYY-MM-DD")
    else:
        ref = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)

    scope = (scope or "today").lower()
    if scope == "today":
        start = ref.replace(hour=0, minute=0, second=0, microsecond=0)
        end = ref.replace(hour=23, minute=59, second=59, microsecond=999999)
    elif scope == "week":
        weekday = ref.weekday()  # Mon=0
        start = (ref - timedelta(days=weekday)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = (start + timedelta(days=6)).replace(hour=23, minute=59, second=59, microsecond=999999)
    elif scope == "month":
        start = ref.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        last_day = monthrange(ref.year, ref.month)[1]
        end = ref.replace(day=last_day, hour=23, minute=59, second=59, microsecond=999999)
    elif scope == "year":
        start = ref.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        end = ref.replace(month=12, day=31, hour=23, minute=59, second=59, microsecond=999999)
    else:
        raise HTTPException(status_code=400, detail="scope must be one of: today, week, month, year")
    return start.isoformat(), end.isoformat()


async def _compute_support_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Metrics across all Support Center ticket collections (`support_queries`,
    `inquiry_queries`, and `support_tickets` via `db.support_tickets`) where
    `assigned_to` matches the user's id or email.

    - `assigned`  — tickets on the user's plate in [start_iso, end_iso]
                    (`created_at`, `assigned_at`, `updated_at`, or `resolved_at` in window).
    - `resolved`  — tickets assigned to this user whose status is resolved/closed
                    AND whose resolution timestamp (`resolved_at` fallback `updated_at`
                    fallback `created_at`) falls inside [start_iso, end_iso].
    - `resolution_rate` — resolved / assigned * 100 (or 100% if resolved > 0 and assigned == 0).
    - `avg_resolution`  — among resolved tickets in window, average (resolved_at - created_at) hrs.
    - `overdue_queries` — of assigned tickets in window, still open and created > 24h ago.
    """
    coll = db.support_tickets

    # Resolve both the user's id and email (original + lowercased) so we match
    # any shape of `assigned_to` across support_queries / inquiry_queries / support_tickets.
    user_doc = await db.team_users.find_one({"id": user_id}, {"_id": 0, "id": 1, "email": 1})
    assignee_values: list = [user_id]
    if user_doc and user_doc.get("email"):
        em = str(user_doc["email"]).strip()
        for v in (em, em.lower()):
            if v and v not in assignee_values:
                assignee_values.append(v)

    # Count each ticket ONLY once on its effective assignment timestamp
    # (`assigned_at` when present, falling back to `created_at`) so tickets are
    # never double-counted across weeks or bumped by unrelated `updated_at` touches.
    assigned_query = {
        "assigned_to": {"$in": assignee_values},
        "$or": [
            {"assigned_at": {"$gte": start_iso, "$lte": end_iso}},
            {"$and": [
                {"$or": [{"assigned_at": None}, {"assigned_at": {"$exists": False}}, {"assigned_at": ""}]},
                {"created_at": {"$gte": start_iso, "$lte": end_iso}},
            ]},
        ],
    }
    proj_fields = {
        "_id": 0,
        "id": 1,
        "created_at": 1,
        "assigned_at": 1,
        "resolved_at": 1,
        "updated_at": 1,
        "status": 1,
        "paused_seconds": 1,
        "hold_started_at": 1,
        "activity_history": 1,
    }
    all_user_docs = await coll.find(
        {"assigned_to": {"$in": assignee_values}},
        proj_fields,
    ).to_list(5000)

    def _in_win(ts) -> bool:
        if not ts:
            return False
        s = ts.isoformat() if isinstance(ts, datetime) else str(ts)
        return start_iso <= s <= end_iso

    assigned_docs = [
        d for d in all_user_docs
        if _in_win(d.get("assigned_at") or d.get("created_at"))
    ]
    assigned = len(assigned_docs)

    def _parse_dt_utc(ts):
        if not ts:
            return None
        try:
            dt = ts if isinstance(ts, datetime) else datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            return None

    def _held_secs_in_window(doc: dict, win_start: datetime, win_end: datetime) -> float:
        """Sum on_hold duration overlapping [win_start, win_end] from activity_history."""
        hist = doc.get("activity_history")
        if isinstance(hist, list) and hist:
            held = 0.0
            hold_from = None
            for ev in hist:
                if not isinstance(ev, dict):
                    continue
                ev_dt = _parse_dt_utc(ev.get("date"))
                if not ev_dt:
                    continue
                if ev.get("type") == "status_change":
                    ns = (ev.get("new_status") or "").lower()
                    if ns == "on_hold" and hold_from is None:
                        hold_from = ev_dt
                    elif ns != "on_hold" and hold_from is not None:
                        ov_s = max(hold_from, win_start)
                        ov_e = min(ev_dt, win_end)
                        if ov_e > ov_s:
                            held += (ov_e - ov_s).total_seconds()
                        hold_from = None
            if hold_from is not None:
                ov_s = max(hold_from, win_start)
                ov_e = min(win_end, win_end)
                if ov_e > ov_s:
                    held += (ov_e - ov_s).total_seconds()
            return held
        # Fallback if no activity_history and never reassigned (assigned_at == created_at or absent)
        if not doc.get("assigned_at") or doc.get("assigned_at") == doc.get("created_at"):
            return float(doc.get("paused_seconds") or 0)
        return 0.0

    # Resolved subset — tickets resolved/closed within [start_iso, end_iso]
    resolved_docs = [
        d for d in all_user_docs
        if (d.get("status") or "").lower() in ("resolved", "closed")
        and _in_win(d.get("resolved_at") or d.get("updated_at") or d.get("created_at"))
    ]
    resolved = len(resolved_docs)

    # Avg resolution time (hours) — measure from assigned_at (fallback created_at)
    # to resolved_at (fallback updated_at), excluding time spent on_hold during assignment.
    total_hrs = 0.0
    counted = 0
    for d in resolved_docs:
        end_dt = _parse_dt_utc(d.get("resolved_at") or d.get("updated_at"))
        assigned_dt = _parse_dt_utc(d.get("assigned_at"))
        created_dt = _parse_dt_utc(d.get("created_at"))
        start_dt = assigned_dt if (assigned_dt and end_dt and assigned_dt <= end_dt) else created_dt
        if not start_dt or not end_dt or end_dt < start_dt:
            continue
        elapsed_secs = (end_dt - start_dt).total_seconds()
        held_secs = _held_secs_in_window(d, start_dt, end_dt)
        active_secs = max(0.0, elapsed_secs - held_secs)
        total_hrs += active_secs / 3600.0
        counted += 1
    avg_resolution_hours = round(total_hrs / counted, 2) if counted else 0

    if assigned:
        resolution_rate = round((resolved / assigned * 100.0), 1)
    else:
        resolution_rate = 100.0 if resolved else 0.0

    # Overdue — active tickets (excluding resolved/closed/on_hold) open > 24h since assignment.
    now_utc = datetime.now(timezone.utc)
    overdue = 0
    on_hold = 0
    for d in assigned_docs:
        status = (d.get("status") or "").lower()
        if status == "on_hold":
            on_hold += 1
            continue
        if status in ("resolved", "closed"):
            continue
        start_dt = _parse_dt_utc(d.get("assigned_at")) or _parse_dt_utc(d.get("created_at"))
        if not start_dt:
            continue
        active_open_secs = max(0.0, (now_utc - start_dt).total_seconds() - _held_secs_in_window(d, start_dt, now_utc))
        if active_open_secs > 24 * 3600:
            overdue += 1

    return {
        "support_tickets_assigned": assigned,
        "support_tickets_resolved": resolved,
        "support_avg_resolution_hours": avg_resolution_hours,
        "support_resolution_rate": resolution_rate,
        "support_overdue_queries": overdue,
        "support_tickets_on_hold": on_hold,
    }


async def _compute_b2b_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Metrics from `school_inquiries`."""
    coll = db.school_inquiries
    base = {"assigned_to": user_id, "created_at": {"$gte": start_iso, "$lte": end_iso}}

    assigned = await coll.count_documents(base)
    onboarded_docs = await coll.find(
        {**base, "status": {"$in": ["converted", "onboarded", "ONBOARDED", "renewed", "active"]}},
        {"_id": 0, "conversion_amount": 1, "onboarding_data": 1}
    ).to_list(2000)
    onboarded = len(onboarded_docs)

    revenue = 0.0
    for d in onboarded_docs:
        amt = d.get("conversion_amount")
        if amt in (None, ""):
            amt = (d.get("onboarding_data") or {}).get("total_amount") or 0
        try:
            revenue += float(amt)
        except Exception:
            continue

    conversion_rate = round((onboarded / assigned * 100.0), 1) if assigned else 0.0
    avg_deal = round(revenue / onboarded, 0) if onboarded else 0

    # Renewal / Retention (%) — of schools ever assigned to this user, how many
    # are still active (not archived/lost) among those that were customers at least once
    total_customers = await coll.count_documents({
        "assigned_to": user_id,
        "status": {"$in": ["converted", "onboarded", "ONBOARDED", "renewed", "active", "archived"]},
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })
    lost = await coll.count_documents({
        "assigned_to": user_id,
        "status": {"$in": ["archived", "lost", "churned"]},
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })
    renewal_rate = round(((total_customers - lost) / total_customers * 100.0), 1) if total_customers else 0.0

    return {
        "b2b_leads_assigned": assigned,
        "b2b_schools_onboarded": onboarded,
        "b2b_conversion_rate": conversion_rate,
        "b2b_revenue_generated": round(revenue, 2),
        "b2b_avg_deal_size": avg_deal,
        "b2b_renewal_rate": renewal_rate,
        "b2b_lost_schools": lost,
    }


async def _compute_hr_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """HR & Educator Department KPIs computed from requirements, hires, exits,
    support HR queries, manual meeting attendance, org productivity, and probation reviews.
    """
    period_start_date = start_iso[:10]
    period_end_date = end_iso[:10]
    now_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    team_reqs = await db.team_requirements.find(
        {"created_at": {"$gte": start_iso, "$lte": end_iso}},
        {"_id": 0},
    ).to_list(1000)
    edu_reqs = await db.open_requirements.find(
        {"created_at": {"$gte": start_iso, "$lte": end_iso}},
        {"_id": 0},
    ).to_list(1000)

    openings = len(team_reqs)
    all_reqs = team_reqs + edu_reqs

    # Hired/completed candidates (only active / hired — onboarding-completed)
    filled = await db.team_applications.count_documents({
        "status": {"$in": ["hired", "active"]},
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })

    # Over-deadline snapshot: open requirements whose explicit deadline < today (fallback > 30 days old)
    thirty_ago = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    over_deadline = await db.team_requirements.count_documents({
        "is_active": True,
        "status": {"$ne": "fulfilled"},
        "$or": [
            {"deadline": {"$lt": now_date, "$ne": ""}},
            {"deadline": {"$in": [None, ""]}, "created_at": {"$lt": thirty_ago}},
        ],
    })

    # 1. Hiring requirement fulfilment rate (%) + 2. Deadline compliance & turnaround time
    total_req_positions = sum(max(1, int(r.get("positions") or 1)) for r in all_reqs)
    fulfilled_reqs = [r for r in all_reqs if (r.get("status") or "").lower() == "fulfilled"]
    fulfilled_positions = sum(
        max(1, int(r.get("fulfilled_count") or r.get("positions") or 1))
        for r in fulfilled_reqs
    )
    fulfilment_rate = round(min(100.0, (fulfilled_positions / total_req_positions) * 100.0), 1) if total_req_positions else 0.0

    # Deadline compliance & turnaround days across fulfilled requirements (and active apps if any)
    compliant_count = 0
    evaluated_deadlines = 0
    tat_days_list = []
    for r in all_reqs:
        dl = (r.get("deadline") or "")[:10]
        is_ful = (r.get("status") or "").lower() == "fulfilled"
        ful_date = (r.get("fulfilled_at") or r.get("updated_at") or "")[:10]
        if is_ful:
            if dl:
                evaluated_deadlines += 1
                if ful_date and ful_date <= dl:
                    compliant_count += 1
            c_ts = r.get("created_at")
            f_ts = r.get("fulfilled_at") or r.get("updated_at")
            if c_ts and f_ts:
                try:
                    c_dt = datetime.fromisoformat(str(c_ts).replace("Z", "+00:00"))
                    f_dt = datetime.fromisoformat(str(f_ts).replace("Z", "+00:00"))
                    days_diff = (f_dt - c_dt).total_seconds() / 86400.0
                    if days_diff >= 0:
                        tat_days_list.append(days_diff)
                except Exception:
                    pass
        elif dl and dl < now_date:
            evaluated_deadlines += 1  # Missed deadline still open

    deadline_compliance_rate = round((compliant_count / evaluated_deadlines) * 100.0, 1) if evaluated_deadlines else 0.0
    hiring_tat_days = round(sum(tat_days_list) / len(tat_days_list), 1) if tat_days_list else 0.0

    # 3. Employee & educator retention rate + separate Voluntary Exits vs Performance Terminations
    all_employees = await db.team_users.find(
        {},
        {"_id": 0, "is_active": 1, "exit_type": 1, "leaving_date": 1, "deactivated_at": 1},
    ).to_list(2000)
    all_educators = await db.educator_applications.find(
        {"status": {"$in": ["active", "inactive", "terminated", "discontinued", "past"]}},
        {"_id": 0, "status": 1, "exit_type": 1, "leaving_date": 1, "updated_at": 1},
    ).to_list(2000)

    voluntary_exits = 0
    perf_terminations = 0
    total_exits_period = 0
    for u in all_employees:
        if u.get("is_active") is False or u.get("leaving_date") or u.get("exit_type"):
            leave_d = (u.get("leaving_date") or u.get("deactivated_at") or "")[:10]
            if not leave_d or (period_start_date <= leave_d <= period_end_date):
                total_exits_period += 1
                if u.get("exit_type") == "performance_termination":
                    perf_terminations += 1
                else:
                    voluntary_exits += 1
    for e in all_educators:
        st = (e.get("status") or "").lower()
        if st in ("inactive", "terminated", "discontinued", "past"):
            leave_d = (e.get("leaving_date") or e.get("updated_at") or "")[:10]
            if not leave_d or (period_start_date <= leave_d <= period_end_date):
                total_exits_period += 1
                if e.get("exit_type") == "performance_termination" or st == "terminated":
                    perf_terminations += 1
                else:
                    voluntary_exits += 1

    active_headcount = sum(1 for u in all_employees if u.get("is_active", True)) + sum(
        1 for e in all_educators if (e.get("status") or "").lower() == "active"
    )
    retention_denom = active_headcount + total_exits_period
    retention_rate = round(((active_headcount / retention_denom) * 100.0), 1) if retention_denom else 100.0

    # 4. HR Query resolution rate & turnaround time (Support Center HR / Team queries)
    hr_query_docs = await db.support_queries.find(
        {
            "created_at": {"$gte": start_iso, "$lte": end_iso},
            "$or": [
                {"inquiry_type": "team"},
                {"query_type": {"$regex": "^hr_"}},
                {"category": {"$regex": "^hr_"}},
            ],
        },
        {"_id": 0, "status": 1, "created_at": 1, "assigned_at": 1, "resolved_at": 1, "updated_at": 1},
    ).to_list(3000)
    hr_q_total = len(hr_query_docs)
    hr_q_resolved_docs = [q for q in hr_query_docs if (q.get("status") or "").lower() in ("resolved", "closed")]
    hr_query_res_rate = round((len(hr_q_resolved_docs) / hr_q_total) * 100.0, 1) if hr_q_total else 0.0
    hr_q_hrs = []
    for q in hr_q_resolved_docs:
        try:
            u_ts = q.get("resolved_at") or q.get("updated_at")
            if not u_ts:
                continue
            u = datetime.fromisoformat(str(u_ts).replace("Z", "+00:00"))
            start_ts = q.get("assigned_at") or q.get("created_at")
            c = datetime.fromisoformat(str(start_ts).replace("Z", "+00:00"))
            if c > u and q.get("created_at"):
                c = datetime.fromisoformat(str(q.get("created_at")).replace("Z", "+00:00"))
            diff = (u - c).total_seconds() / 3600.0
            if diff >= 0:
                hr_q_hrs.append(diff)
        except Exception:
            continue
    hr_query_tat_hours = round(sum(hr_q_hrs) / len(hr_q_hrs), 2) if hr_q_hrs else 0.0

    # 5. Employee engagement & manual meeting attendance (%)
    meeting_docs = await db.hr_meeting_attendance.find(
        {"meeting_date": {"$gte": period_start_date, "$lte": period_end_date}},
        {"_id": 0, "attended_count": 1, "expected_count": 1, "attendance_pct": 1},
    ).to_list(500)
    if meeting_docs:
        tot_att = sum(int(m.get("attended_count") or 0) for m in meeting_docs)
        tot_exp = sum(int(m.get("expected_count") or 0) for m in meeting_docs)
        meeting_attendance_rate = round((tot_att / tot_exp) * 100.0, 1) if tot_exp else round(
            sum(float(m.get("attendance_pct") or 0) for m in meeting_docs) / len(meeting_docs), 1
        )
    else:
        meeting_attendance_rate = 0.0

    # 6. Overall employee productivity & KPI achievement (task completion across employees in period)
    org_tasks_assigned = await db.tasks.count_documents({"created_at": {"$gte": start_iso, "$lte": end_iso}})
    org_tasks_completed = await db.tasks.count_documents({
        "status": "completed",
        "completed_at": {"$gte": start_iso, "$lte": end_iso},
    })
    productivity_rate = round(min(100.0, (org_tasks_completed / org_tasks_assigned) * 100.0), 1) if org_tasks_assigned else 0.0

    # 7. Quality of hiring through monthly probation assessments (%)
    probation_apps = await db.team_applications.find(
        {"probation_assessments.0": {"$exists": True}},
        {"_id": 0, "probation_assessments": 1},
    ).to_list(1000)
    target_month_prefix = period_start_date[:7]
    probation_scores = []
    for app in probation_apps:
        for pa in (app.get("probation_assessments") or []):
            pa_month = (pa.get("month") or "")
            pa_created = (pa.get("created_at") or "")[:10]
            if (pa_month and pa_month == target_month_prefix) or (pa_created and period_start_date <= pa_created <= period_end_date):
                score = pa.get("score_pct")
                if score is None and pa.get("rating") is not None:
                    score = float(pa["rating"]) / 5.0 * 100.0
                if score is not None:
                    probation_scores.append(float(score))
    hiring_quality_score = round(sum(probation_scores) / len(probation_scores), 1) if probation_scores else 0.0

    return {
        "hr_team_openings": openings,
        "hr_openings_filled": filled,
        "hr_openings_over_deadline": over_deadline,
        "hr_requirement_fulfilment_rate": fulfilment_rate,
        "hr_deadline_compliance_rate": deadline_compliance_rate,
        "hr_hiring_turnaround_days": hiring_tat_days,
        "hr_retention_rate": retention_rate,
        "hr_voluntary_exits": voluntary_exits,
        "hr_performance_terminations": perf_terminations,
        "hr_query_resolution_rate": hr_query_res_rate,
        "hr_query_turnaround_hours": hr_query_tat_hours,
        "hr_meeting_attendance_rate": meeting_attendance_rate,
        "hr_employee_productivity_rate": productivity_rate,
        "hr_hiring_quality_score": hiring_quality_score,
    }


async def _compute_educator_hr_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Educator HR — open_requirements + educator_onboarding + educator_applications."""
    reqs = await db.open_requirements.count_documents({
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })
    fulfilled = await db.educator_onboarding.count_documents({
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })
    thirty_ago = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    over_deadline = await db.open_requirements.count_documents({
        "is_active": True,
        "created_at": {"$lt": thirty_ago},
    })
    return {
        "edu_requirements": reqs,
        "edu_requirements_fulfilled": fulfilled,
        "edu_requirements_over_deadline": over_deadline,
    }


async def _compute_growth_partner_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Growth Partners — sourced from `growth_partners`."""
    coll = db.growth_partners
    base = {"created_at": {"$gte": start_iso, "$lte": end_iso}}
    # If growth_partners has assigned_to, scope to it; else org-wide
    sample = await coll.find_one({}, {"_id": 0, "assigned_to": 1})
    if sample and "assigned_to" in sample:
        base["assigned_to"] = user_id

    leads = await coll.count_documents(base)
    onboarded = await coll.count_documents({
        **base,
        "status": {"$in": ["onboarding", "active", "converted"]},
    })
    conversions = await coll.count_documents({
        **base,
        "status": {"$in": ["converted", "active"]},
    })
    return {
        "gp_leads": leads,
        "gp_onboarded": onboarded,
        "gp_conversions": conversions,
    }


async def _compute_b2c_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Metrics from `student_inquiries` (with fallback to legacy `inquiry_leads`)."""
    coll = db.student_inquiries
    base = {
        "assigned_to": user_id,
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    }
    assigned = await coll.count_documents(base)
    closed_docs = await coll.find(
        {**base, "status": {"$in": ["converted", "closed_won", "booked", "paid", "enrolled"]}},
        {"_id": 0, "conversion_amount": 1, "converted_amount": 1}
    ).to_list(5000)
    closed = len(closed_docs)

    revenue = 0.0
    for d in closed_docs:
        amt = d.get("conversion_amount") or d.get("converted_amount") or 0
        try:
            revenue += float(amt)
        except Exception:
            continue

    # Fallback to legacy inquiry_leads if none in student_inquiries
    if assigned == 0:
        leg_coll = db.inquiry_leads
        leg_base = {
            "assigned_to": user_id,
            "inquiry_type": "student",
            "created_at": {"$gte": start_iso, "$lte": end_iso},
        }
        leg_assigned = await leg_coll.count_documents(leg_base)
        if leg_assigned > 0:
            assigned = leg_assigned
            leg_closed_docs = await leg_coll.find(
                {**leg_base, "status": {"$in": ["converted", "closed_won", "booked", "paid", "enrolled"]}},
                {"_id": 0, "conversion_amount": 1, "converted_amount": 1}
            ).to_list(2000)
            closed = len(leg_closed_docs)
            for d in leg_closed_docs:
                amt = d.get("conversion_amount") or d.get("converted_amount") or 0
                try:
                    revenue += float(amt)
                except Exception:
                    continue

    conversion_rate = round((closed / assigned * 100.0), 1) if assigned else 0.0

    return {
        "b2c_leads_assigned": assigned,
        "b2c_bookings_closed": closed,
        "b2c_conversion_rate": conversion_rate,
        "b2c_revenue_generated": round(revenue, 2),
    }


async def _compute_task_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Task & Project Delivery metrics.

    - tasks_assigned:   tasks with assigned_to=user AND created_at in period
    - tasks_completed:  tasks with assigned_to=user AND completed_at in period
    - tasks_overdue:    tasks with assigned_to=user AND due_date < now AND status != completed
                        (real-time snapshot — not period-scoped so the live count is shown)
    - projects_member_of / projects_leading: count of projects the user is member/lead of
      AND whose active window (start_date .. end_date) intersects the bucket period.
      A project overlaps a bucket when start_date <= period_end AND
      (end_date is null OR end_date >= period_start).
    """
    tasks_assigned = await db.tasks.count_documents({
        "assigned_to": user_id,
        "created_at": {"$gte": start_iso, "$lte": end_iso},
    })
    tasks_completed = await db.tasks.count_documents({
        "assigned_to": user_id,
        "status": "completed",
        "completed_at": {"$gte": start_iso, "$lte": end_iso},
    })
    today_ist = datetime.now(timezone(timedelta(hours=5, minutes=30))).date().isoformat()
    tasks_overdue = await db.tasks.count_documents({
        "assigned_to": user_id,
        "due_date": {"$lt": today_ist, "$gt": ""},
        "status": {"$ne": "completed"},
    })

    # Project overlap — dates in `projects` are stored as ISO date strings (YYYY-MM-DD)
    period_start_date = start_iso[:10]
    period_end_date = end_iso[:10]
    overlap_conds = [
        # start_date <= period_end (either not set or set and ≤ end)
        {"$or": [{"start_date": None}, {"start_date": {"$exists": False}},
                 {"start_date": {"$lte": period_end_date}}]},
        # end_date >= period_start (or not set)
        {"$or": [{"end_date": None}, {"end_date": {"$exists": False}},
                 {"end_date": {"$gte": period_start_date}}]},
    ]
    projects_member_of = await db.projects.count_documents({
        "$and": [
            {"$or": [{"member_ids": user_id}, {"lead_id": user_id}]},
            *overlap_conds,
        ]
    })
    projects_leading = await db.projects.count_documents({
        "$and": [
            {"lead_id": user_id},
            *overlap_conds,
        ]
    })

    return {
        "tasks_assigned": tasks_assigned,
        "tasks_completed": tasks_completed,
        "tasks_overdue": tasks_overdue,
        "projects_member_of": projects_member_of,
        "projects_leading": projects_leading,
    }


async def _resolve_user_kpis(target_user: dict, role_doc: Optional[dict]) -> list:
    """Resolve role KPIs and automatically include KPIs for active/permitted workstreams
    (Telecalling, Tasks & Projects, Field Ops, B2B Sales, HR) so adding e.g. Support Center
    KPIs to a role never hides the user's tasks, telecalling, or field work."""
    role_kpis = list((role_doc or {}).get("kpis", []) or [])
    uid = target_user.get("id") or target_user.get("user_id") or ""
    user_perms = list(target_user.get("permissions") or []) + list((role_doc or {}).get("permissions") or [])

    has_tc_perm = "telecalling" in user_perms
    has_field_perm = "field_reports" in user_perms

    has_tc = has_tc_perm
    has_field = has_field_perm
    has_tasks = False
    has_b2b = False

    if uid:
        tc_doc, fr_doc, task_doc, proj_doc, b2b_doc = await asyncio.gather(
            db.telecalling_activity.find_one({"user_id": uid}, {"_id": 1}) if not has_tc else asyncio.sleep(0, result=True),
            db.field_reports.find_one({"user_id": uid}, {"_id": 1}) if not has_field else asyncio.sleep(0, result=True),
            db.tasks.find_one({"assigned_to": uid}, {"_id": 1}),
            db.projects.find_one({"$or": [{"lead_id": uid}, {"member_ids": uid}]}, {"_id": 1}),
            db.school_inquiries.find_one({"assigned_to": uid}, {"_id": 1}),
        )
        has_tc = bool(tc_doc)
        has_field = bool(fr_doc)
        has_tasks = bool(task_doc or proj_doc)
        has_b2b = bool(b2b_doc)

    if has_tasks:
        for tk_kpi in ("tasks_assigned", "tasks_completed", "tasks_overdue", "projects_member_of", "projects_leading"):
            if tk_kpi not in role_kpis:
                role_kpis.append(tk_kpi)

    if has_tc:
        for tc_kpi in ("tc_calls_made", "tc_calls_picked", "tc_leads_interested", "tc_meetings_booked"):
            if tc_kpi not in role_kpis:
                role_kpis.append(tc_kpi)

    if has_field:
        for f_kpi in ("field_days_on_ground", "field_schools_visited", "field_schools_interested", "field_entries_gained"):
            if f_kpi not in role_kpis:
                role_kpis.append(f_kpi)

    if has_b2b:
        for b_kpi in ("b2b_leads_assigned", "b2b_schools_onboarded", "b2b_conversion_rate", "b2b_revenue_generated"):
            if b_kpi not in role_kpis:
                role_kpis.append(b_kpi)

    role_name_l = ((role_doc or {}).get("name") or target_user.get("role_name") or "").lower()
    if "hr" in role_name_l or "human resource" in role_name_l:
        for hr_kpi in (
            "hr_requirement_fulfilment_rate",
            "hr_deadline_compliance_rate",
            "hr_hiring_turnaround_days",
            "hr_retention_rate",
            "hr_voluntary_exits",
            "hr_performance_terminations",
            "hr_query_resolution_rate",
            "hr_query_turnaround_hours",
            "hr_meeting_attendance_rate",
            "hr_employee_productivity_rate",
            "hr_hiring_quality_score",
        ):
            if hr_kpi not in role_kpis:
                role_kpis.append(hr_kpi)
    return role_kpis


@router.get("/users/{user_id}/performance")
async def get_user_performance(
    user_id: str,
    month: int = Query(..., ge=1, le=12),
    year: int = Query(..., ge=2020, le=2100),
    user: dict = Depends(get_current_user),
):
    """Return the user's performance metrics for the selected month/year."""
    target = await db.team_users.find_one({"id": user_id}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    if not await _is_admin_or_manager_of(user, user_id):
        raise HTTPException(status_code=403, detail="You are not allowed to view this user's performance")

    role_id = target.get("role_id") or ""
    role_doc = await db.roles.find_one({"id": role_id}, {"_id": 0}) if role_id else None
    role_kpi_ids = await _resolve_user_kpis(target, role_doc)

    if not role_kpi_ids:
        return {
            "user": {"id": target.get("id"), "name": target.get("name"),
                     "email": target.get("email"), "role_id": role_id,
                     "role_name": (role_doc or {}).get("name", "")},
            "month": month, "year": year,
            "kpis": [], "metrics": {},
            "message": "No KPIs configured for this user's role. Assign KPIs to the role first."
        }

    start_iso, end_iso = _month_bounds_iso(month, year)
    metrics = await _compute_selected_metrics(user_id, role_kpi_ids, start_iso, end_iso)
    kpis_out = _shape_kpis_out(role_kpi_ids, metrics)

    return {
        "user": {
            "id": target.get("id"),
            "name": target.get("name"),
            "email": target.get("email"),
            "role_id": role_id,
            "role_name": (role_doc or {}).get("name", ""),
        },
        "month": month,
        "year": year,
        "kpis": kpis_out,
        "metrics": metrics,
    }


@router.get("/me/performance")
async def get_my_performance(
    scope: str = Query("today", pattern="^(today|week|month|year)$"),
    ref: Optional[str] = Query(None, description="Anchor date YYYY-MM-DD; defaults to today"),
    user: dict = Depends(get_current_user),
):
    """Return the current user's performance for a scoped time range.

    Used by the Admin Dashboard KPI strip.
    """
    uid = user.get("id") or user.get("user_id") or ""
    if not uid:
        raise HTTPException(status_code=400, detail="Missing user id in token")

    tu = await db.team_users.find_one({"id": uid}, {"_id": 0, "role_id": 1, "permissions": 1})
    role_id = (tu or {}).get("role_id") or ""
    role_doc = await db.roles.find_one({"id": role_id}, {"_id": 0}) if role_id else None
    role_kpi_ids = await _resolve_user_kpis(tu or {"id": uid}, role_doc)

    if not role_kpi_ids:
        role_kpi_ids = [
            "tasks_assigned", "tasks_completed", "tasks_overdue",
            "projects_leading", "projects_member_of",
        ]

    start_iso, end_iso = _scope_bounds_iso(scope, ref)
    metrics = await _compute_selected_metrics(uid, role_kpi_ids, start_iso, end_iso)
    kpis_out = _shape_kpis_out(role_kpi_ids, metrics)
    return {
        "user_id": uid,
        "scope": scope,
        "ref": ref,
        "start": start_iso,
        "end": end_iso,
        "kpis": kpis_out,
        "metrics": metrics,
    }


# ── Time-series buckets ───────────────────────────────────────────────────────
def _buckets_for_scope(scope: str, ref_iso: Optional[str]) -> list:
    """Return list of {label, start_iso, end_iso} for the requested scope.

    - week    → 7 daily buckets (Mon..Sun) for the ISO week containing ref
    - month   → weekly buckets covering the calendar month of ref
    - quarter → 3 monthly buckets of the quarter containing ref
    - year    → 4 quarterly buckets (Q1..Q4) of the year containing ref
    """
    if ref_iso:
        try:
            ref = datetime.strptime(ref_iso[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid ref date; use YYYY-MM-DD")
    else:
        ref = datetime.now(timezone.utc)

    buckets = []
    if scope == "week":
        # Monday → Sunday, day-wise breakdown
        day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        wk_mon = ref - timedelta(days=ref.weekday())
        wk_mon = wk_mon.replace(hour=0, minute=0, second=0, microsecond=0)
        for i in range(7):
            d_start = wk_mon + timedelta(days=i)
            d_end = d_start.replace(hour=23, minute=59, second=59, microsecond=999999)
            buckets.append({
                "label": day_names[i],
                "sub":   d_start.strftime('%d %b'),
                "start_iso": d_start.isoformat(),
                "end_iso":   d_end.isoformat(),
            })
    elif scope == "month":
        y, m = ref.year, ref.month
        last_day = monthrange(y, m)[1]
        # Week buckets aligned to calendar (Mon-Sun); may partially spill outside month
        # We keep buckets inside the calendar month (start/end clipped to month bounds).
        month_start = datetime(y, m, 1, tzinfo=timezone.utc)
        month_end = datetime(y, m, last_day, 23, 59, 59, 999999, tzinfo=timezone.utc)
        # First week: month_start → next Sunday (weekday 6)
        wk_start = month_start
        wk_idx = 1
        while wk_start <= month_end:
            days_to_sunday = 6 - wk_start.weekday()
            wk_end = (wk_start + timedelta(days=days_to_sunday)).replace(hour=23, minute=59, second=59, microsecond=999999)
            if wk_end > month_end:
                wk_end = month_end
            buckets.append({
                "label": f"Wk {wk_idx}",
                "sub":   f"{wk_start.strftime('%d %b')} – {wk_end.strftime('%d %b')}",
                "start_iso": wk_start.isoformat(),
                "end_iso":   wk_end.isoformat(),
            })
            wk_start = (wk_end + timedelta(microseconds=1)).replace(hour=0, minute=0, second=0, microsecond=0)
            wk_idx += 1
    elif scope == "quarter":
        y = ref.year
        q = (ref.month - 1) // 3  # 0..3
        first_month = q * 3 + 1
        months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        for i in range(3):
            m = first_month + i
            last_day = monthrange(y, m)[1]
            buckets.append({
                "label": months[m - 1],
                "sub":   f"{months[m - 1]} {y}",
                "start_iso": datetime(y, m, 1, tzinfo=timezone.utc).isoformat(),
                "end_iso":   datetime(y, m, last_day, 23, 59, 59, 999999, tzinfo=timezone.utc).isoformat(),
            })
    elif scope == "year":
        y = ref.year
        for q_idx in range(4):
            start_m = q_idx * 3 + 1
            end_m = start_m + 2
            last_day = monthrange(y, end_m)[1]
            buckets.append({
                "label": f"Q{q_idx + 1}",
                "sub":   f"Q{q_idx + 1} {y}",
                "start_iso": datetime(y, start_m, 1, tzinfo=timezone.utc).isoformat(),
                "end_iso":   datetime(y, end_m, last_day, 23, 59, 59, 999999, tzinfo=timezone.utc).isoformat(),
            })
    else:
        raise HTTPException(status_code=400, detail="scope must be week | month | quarter | year")
    return buckets


async def _timeseries_payload(uid: str, scope: str, ref_iso: Optional[str]) -> dict:
    """Compute the KPI catalog + time-series buckets payload for a user."""
    target = await db.team_users.find_one({"id": uid}, {"_id": 0})
    role_id = (target or {}).get("role_id") or ""
    role_doc = await db.roles.find_one({"id": role_id}, {"_id": 0}) if role_id else None
    role_kpi_ids = await _resolve_user_kpis(target or {"id": uid}, role_doc)

    if not role_kpi_ids:
        role_kpi_ids = [
            "tasks_assigned", "tasks_completed", "tasks_overdue",
            "projects_leading", "projects_member_of",
        ]

    buckets = _buckets_for_scope(scope, ref_iso)

    # Compute metrics for each bucket concurrently
    has_support_kpi = any(k.startswith("support_") for k in role_kpi_ids)
    eval_kpi_ids = list(role_kpi_ids)
    if has_support_kpi:
        for extra_sk in (
            "support_tickets_assigned",
            "support_tickets_resolved",
            "support_overdue_queries",
            "support_tickets_on_hold",
        ):
            if extra_sk not in eval_kpi_ids:
                eval_kpi_ids.append(extra_sk)
    bucket_metrics = await asyncio.gather(
        *[_compute_selected_metrics(uid, eval_kpi_ids, b["start_iso"], b["end_iso"]) for b in buckets]
    )
    totals: dict = {kid: 0 for kid in role_kpi_ids}
    for m in bucket_metrics:
        for kid in role_kpi_ids:
            v = m.get(kid, 0) or 0
            try:
                totals[kid] += float(v)
            except (TypeError, ValueError):
                pass

    # Shape per-KPI series
    kpi_series = []
    for kid in role_kpi_ids:
        meta = KPI_BY_ID.get(kid)
        if not meta:
            continue
        series = []
        for i, b in enumerate(buckets):
            series.append({
                "label": b["label"],
                "sub":   b["sub"],
                "value": bucket_metrics[i].get(kid, 0),
            })
        # Trend: last vs previous bucket
        trend = 0
        if len(series) >= 2:
            last = series[-1]["value"] or 0
            prev = series[-2]["value"] or 0
            try:
                trend = float(last) - float(prev)
            except (TypeError, ValueError):
                trend = 0
        # Average across non-null buckets (for rate/hour KPIs — sum doesn't make sense)
        avg = 0
        nonzero = [s["value"] for s in series if s["value"] not in (None, 0)]
        if nonzero:
            try:
                avg = round(sum(float(v) for v in nonzero) / len(nonzero), 2)
            except (TypeError, ValueError):
                avg = 0

        total_val = totals.get(kid, 0)
        aggregation = meta.get("aggregation", "sum")
        # For snapshot KPIs (currently overdue etc.) — display current count only
        if aggregation == "snapshot":
            display = series[-1]["value"] if series else 0
        elif aggregation == "max":
            # Peak concurrent (used for project counts) — display the highest observed
            values = [s["value"] for s in series if s["value"] is not None]
            display = max(values) if values else 0
        elif meta.get("unit") in ("%", "hours", "days"):
            # Rate/hour/day KPIs → average across non-zero buckets
            display = avg
        else:
            display = total_val

        kpi_series.append({
            **meta,
            "series": series,
            "trend": trend,
            "total": total_val,
            "avg": avg,
            "display_value": display,
        })

    support_summary = None
    if has_support_kpi:
        sup_series = [
            {
                "label": b["label"],
                "sub": b["sub"],
                "assigned": int(bucket_metrics[i].get("support_tickets_assigned", 0) or 0),
                "resolved": int(bucket_metrics[i].get("support_tickets_resolved", 0) or 0),
                "overdue": int(bucket_metrics[i].get("support_overdue_queries", 0) or 0),
                "on_hold": int(bucket_metrics[i].get("support_tickets_on_hold", 0) or 0),
            }
            for i, b in enumerate(buckets)
        ]
        tot_assigned = sum(pt["assigned"] for pt in sup_series)
        tot_resolved = sum(pt["resolved"] for pt in sup_series)
        cur_overdue = sup_series[-1]["overdue"] if sup_series else 0
        sup_rate = round((tot_resolved / tot_assigned * 100.0), 1) if tot_assigned else (100.0 if tot_resolved else 0.0)

        # Fetch lifetime totals + currently open + on_hold tickets assigned to this user
        assignee_values: list = [uid]
        if target and target.get("email"):
            em = str(target["email"]).strip()
            for v in (em, em.lower()):
                if v and v not in assignee_values:
                    assignee_values.append(v)
        all_user_tickets = await db.support_tickets.find(
            {"assigned_to": {"$in": assignee_values}},
            {"_id": 0, "id": 1, "status": 1},
        ).to_list(5000)
        all_time_assigned = len(all_user_tickets)
        all_time_resolved = sum(
            1 for t in all_user_tickets
            if (t.get("status") or "").lower() in ("resolved", "closed")
        )
        live_open_count = sum(
            1 for t in all_user_tickets
            if (t.get("status") or "").lower() not in ("resolved", "closed", "on_hold")
        )
        on_hold_raw = await db.support_tickets.find(
            {
                "assigned_to": {"$in": assignee_values},
                "status": {"$in": ["on_hold", "On Hold"]},
            },
            {
                "_id": 0,
                "id": 1,
                "ticket_number": 1,
                "name": 1,
                "email": 1,
                "query_type": 1,
                "priority": 1,
                "hold_reason": 1,
                "hold_started_at": 1,
                "assigned_at": 1,
                "created_at": 1,
                "updated_at": 1,
                "subject": 1,
                "query_details": 1,
                "message": 1,
                "query": 1,
            },
        ).sort("updated_at", -1).to_list(100)
        on_hold_tickets = [
            {
                "id": t.get("id") or "",
                "ticket_number": str(t.get("ticket_number") or ""),
                "name": t.get("name") or "",
                "email": t.get("email") or "",
                "query_type": t.get("query_type") or "general",
                "priority": t.get("priority") or "normal",
                "hold_reason": t.get("hold_reason") or "On Hold",
                "hold_started_at": t.get("hold_started_at") or t.get("updated_at") or t.get("assigned_at") or "",
                "assigned_at": t.get("assigned_at") or t.get("created_at") or "",
                "summary": (t.get("subject") or t.get("query_details") or t.get("message") or t.get("query") or "")[:160],
            }
            for t in on_hold_raw
        ]

        support_summary = {
            "total_assigned": tot_assigned,
            "total_resolved": tot_resolved,
            "all_time_assigned": all_time_assigned,
            "all_time_resolved": all_time_resolved,
            "total_open": live_open_count,
            "overdue": cur_overdue,
            "on_hold_count": len(on_hold_tickets),
            "on_hold_tickets": on_hold_tickets,
            "resolution_rate": sup_rate,
            "series": sup_series,
        }

    return {
        "user": {
            "id": (target or {}).get("id", uid),
            "name": (target or {}).get("name", ""),
            "email": (target or {}).get("email", ""),
            "role_id": role_id,
            "role_name": (role_doc or {}).get("name", ""),
        },
        "scope": scope,
        "ref": ref_iso,
        "buckets": [{"label": b["label"], "sub": b["sub"]} for b in buckets],
        "kpis": kpi_series,
        "support_summary": support_summary,
    }


@router.get("/me/performance/timeseries")
async def get_my_performance_timeseries(
    scope: str = Query("month", pattern="^(week|month|quarter|year)$"),
    ref: Optional[str] = Query(None, description="Anchor date YYYY-MM-DD; defaults to today"),
    user: dict = Depends(get_current_user),
):
    """Time-series performance for the current user across weeks/months/quarters."""
    uid = user.get("id") or user.get("user_id") or ""
    if not uid:
        raise HTTPException(status_code=400, detail="Missing user id in token")
    return await _timeseries_payload(uid, scope, ref)


@router.get("/users/{user_id}/performance/timeseries")
async def get_user_performance_timeseries(
    user_id: str,
    scope: str = Query("month", pattern="^(week|month|quarter|year)$"),
    ref: Optional[str] = Query(None, description="Anchor date YYYY-MM-DD; defaults to today"),
    user: dict = Depends(get_current_user),
):
    """Time-series performance for a specific user (admin/manager only)."""
    target = await db.team_users.find_one({"id": user_id}, {"_id": 0, "id": 1})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if not await _is_admin_or_manager_of(user, user_id):
        raise HTTPException(status_code=403, detail="Not allowed to view this user's performance")
    return await _timeseries_payload(user_id, scope, ref)


# ── Shared metric routing ─────────────────────────────────────────────────────
async def _compute_social_media_metrics(start_iso: str, end_iso: str) -> dict:
    """Channel-level social media growth over [start, end].

    Follower/subscriber growth prorates each consecutive snapshot interval
    (prev_date, cur_date] over the requested [start_day, end_day] window so a
    multi-day snapshot gap (e.g. Nov 12 -> Dec 8 = +616 over 26 days) does not
    collapse onto a single day in Week view while preserving monthly/quarterly totals.

    Engagement growth (%) compares latest snapshot <= end against latest snapshot
    strictly before start (or earliest in-range).
    """
    start_day = start_iso[:10]
    end_day = end_iso[:10]
    start_dt = datetime.strptime(start_day, "%Y-%m-%d").date()
    end_dt = datetime.strptime(end_day, "%Y-%m-%d").date()

    async def _delta_for(provider: str, engagement_keys: list) -> tuple:
        snaps = await db.social_media_snapshots.find(
            {"provider": provider},
            {"_id": 0},
        ).sort("date", 1).to_list(2000)
        if not snaps:
            return 0, 0.0

        # Prorate consecutive snapshot deltas across [start_dt, end_dt]
        followers_acc = 0.0
        for i in range(1, len(snaps)):
            prev_s, cur_s = snaps[i - 1], snaps[i]
            try:
                d_prev = datetime.strptime((prev_s.get("date") or "")[:10], "%Y-%m-%d").date()
                d_cur = datetime.strptime((cur_s.get("date") or "")[:10], "%Y-%m-%d").date()
            except ValueError:
                continue
            gap_days = (d_cur - d_prev).days
            if gap_days <= 0:
                continue
            ov_start = max(d_prev + timedelta(days=1), start_dt)
            ov_end = min(d_cur, end_dt)
            ov_days = (ov_end - ov_start).days + 1
            if ov_days > 0:
                step_delta = float((cur_s.get("followers") or 0) - (prev_s.get("followers") or 0))
                followers_acc += step_delta * (ov_days / gap_days)

        followers_delta = int(round(followers_acc))

        in_or_before = [s for s in snaps if (s.get("date") or "")[:10] <= end_day]
        if not in_or_before:
            return followers_delta, 0.0
        current = in_or_before[-1]
        baseline = next((s for s in reversed(in_or_before) if (s.get("date") or "")[:10] < start_day), None)
        if not baseline:
            baseline = next(
                (s for s in in_or_before if start_day <= (s.get("date") or "")[:10] <= end_day),
                None,
            )
        if not baseline:
            return followers_delta, 0.0

        def _engagement(doc):
            return sum(int(doc.get(k) or 0) for k in engagement_keys)

        cur_eng = _engagement(current)
        base_eng = _engagement(baseline)
        eng_pct = 0.0
        if base_eng > 0 and (current.get("date") or "")[:10] >= start_day:
            eng_pct = round((cur_eng - base_eng) / base_eng * 100.0, 2)
        return followers_delta, eng_pct

    ig_followers, ig_eng = await _delta_for("instagram", ["latest_total_likes", "latest_total_comments", "latest_total_views"])
    yt_subs, yt_eng = await _delta_for("youtube",   ["latest_total_likes", "latest_total_comments", "latest_total_views"])
    return {
        "social_ig_follower_growth":   ig_followers,
        "social_ig_engagement_growth": ig_eng,
        "social_yt_subscriber_growth": yt_subs,
        "social_yt_engagement_growth": yt_eng,
    }


async def _compute_future_skills_metrics(start_iso: str, end_iso: str) -> dict:
    """Program-wide Future Skills funnel metrics over [start, end]."""
    q_leads   = {"created_at":     {"$gte": start_iso, "$lte": end_iso}}
    q_trials  = {"created_at":     {"$gte": start_iso, "$lte": end_iso}}
    q_paid    = {"created_at":     {"$gte": start_iso, "$lte": end_iso}, "payment_status": "paid"}

    leads_total_raw, trials_total, customers_paid = await asyncio.gather(
        db.future_skills_leads.count_documents(q_leads),
        db.future_skills_trials.count_documents(q_trials),
        db.future_skills_subscriptions.count_documents(q_paid),
    )

    # True lead count = unique parent phones across leads + trials + subs
    # created in this window (a trial/sub created directly is still funnel intake).
    lead_phones: set = set()
    async for l in db.future_skills_leads.find(q_leads, {"_id": 0, "phone": 1}):
        p = (l.get("phone") or "").strip()
        if p:
            lead_phones.add(p)
    async for t in db.future_skills_trials.find(q_trials, {"_id": 0, "parent_phone": 1}):
        p = (t.get("parent_phone") or "").strip()
        if p:
            lead_phones.add(p)
    async for s in db.future_skills_subscriptions.find(
        {"created_at": {"$gte": start_iso, "$lte": end_iso}}, {"_id": 0, "parent_phone": 1},
    ):
        p = (s.get("parent_phone") or "").strip()
        if p:
            lead_phones.add(p)
    leads_total = max(leads_total_raw, len(lead_phones))

    revenue = 0.0
    paying_orders = 0
    async for r in db.future_skills_subscriptions.find(q_paid, {"_id": 0, "amount": 1}):
        revenue += float(r.get("amount") or 0)
        paying_orders += 1

    # Program-wide costs (from centre economics) for margin — same shape as the FS report.
    cost_cursor = db.future_skills_expenses.find(
        {"date": {"$gte": start_iso[:10], "$lte": end_iso[:10]}},
        {"_id": 0, "amount": 1},
    )
    total_cost = 0.0
    async for c in cost_cursor:
        total_cost += float(c.get("amount") or 0)

    def _pct(n, d): return round((n / d) * 100.0, 1) if d > 0 else 0.0
    return {
        "fs_leads_generated": leads_total,
        "fs_lead_to_trial":   _pct(trials_total, leads_total),
        "fs_trial_to_paid":   _pct(customers_paid, trials_total),
        "fs_revenue":         int(round(revenue)),
        "fs_aov":             int(round(revenue / paying_orders)) if paying_orders > 0 else 0,
        "fs_profit_margin":   round((revenue - total_cost) / revenue * 100.0, 1) if revenue > 0 else 0.0,
    }


async def _compute_field_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Metrics from `field_reports` for the given user in the date range.

    - field_days_on_ground: unique check-in dates in period
    - field_schools_visited: total school_visits across all reports in period
    - field_schools_interested: visits where lead_interested == 'yes'
    - field_entries_gained: visits where got_entry == 'yes'
    """
    reports = await db.field_reports.find(
        {"user_id": user_id, "created_at": {"$gte": start_iso, "$lte": end_iso}},
        {"_id": 0, "check_in": 1, "school_visits": 1, "created_at": 1},
    ).to_list(2000)

    days = set()
    schools_visited = 0
    interested = 0
    entries = 0
    for r in reports:
        ci = r.get("check_in") or {}
        ts = ci.get("at") or r.get("created_at")
        if ts:
            days.add(str(ts)[:10])
        for v in (r.get("school_visits") or []):
            schools_visited += 1
            if (v.get("lead_interested") or "").lower() == "yes":
                interested += 1
            if (v.get("got_entry") or "").lower() == "yes":
                entries += 1

    return {
        "field_days_on_ground":       len(days),
        "field_schools_visited":      schools_visited,
        "field_schools_interested":   interested,
        "field_entries_gained":       entries,
    }


async def _compute_telecalling_metrics(user_id: str, start_iso: str, end_iso: str) -> dict:
    """Metrics from `telecalling_activity` for the user in [start,end]."""
    events = await db.telecalling_activity.find(
        {"user_id": user_id, "created_at": {"$gte": start_iso, "$lte": end_iso}},
        {"_id": 0, "event": 1},
    ).to_list(20000)
    counts = {"call_made": 0, "call_picked": 0, "lead_interested": 0, "meeting_booked": 0}
    for e in events:
        k = e.get("event")
        if k in counts:
            counts[k] += 1
    return {
        "tc_calls_made":       counts["call_made"],
        "tc_calls_picked":     counts["call_picked"],
        "tc_leads_interested": counts["lead_interested"],
        "tc_meetings_booked":  counts["meeting_booked"],
    }


async def _compute_selected_metrics(
    user_id: str, role_kpi_ids: list, start_iso: str, end_iso: str
) -> dict:
    metrics: dict = {}
    needs_support = any(k.startswith("support_") for k in role_kpi_ids)
    needs_b2b = any(k.startswith("b2b_") for k in role_kpi_ids)
    needs_b2c = any(k.startswith("b2c_") for k in role_kpi_ids)
    needs_tasks = any(k.startswith("tasks_") or k.startswith("projects_") for k in role_kpi_ids)
    needs_hr = any(k.startswith("hr_") for k in role_kpi_ids)
    needs_edu = any(k.startswith("edu_") for k in role_kpi_ids)
    needs_gp = any(k.startswith("gp_") for k in role_kpi_ids)
    needs_social = any(k.startswith("social_") for k in role_kpi_ids)
    needs_fs = any(k.startswith("fs_") for k in role_kpi_ids)
    needs_field = any(k.startswith("field_") for k in role_kpi_ids)
    needs_tc    = any(k.startswith("tc_") for k in role_kpi_ids)
    tasks = []
    if needs_support:
        tasks.append(_compute_support_metrics(user_id, start_iso, end_iso))
    if needs_b2b:
        tasks.append(_compute_b2b_metrics(user_id, start_iso, end_iso))
    if needs_b2c:
        tasks.append(_compute_b2c_metrics(user_id, start_iso, end_iso))
    if needs_tasks:
        tasks.append(_compute_task_metrics(user_id, start_iso, end_iso))
    if needs_hr:
        tasks.append(_compute_hr_metrics(user_id, start_iso, end_iso))
    if needs_edu:
        tasks.append(_compute_educator_hr_metrics(user_id, start_iso, end_iso))
    if needs_gp:
        tasks.append(_compute_growth_partner_metrics(user_id, start_iso, end_iso))
    if needs_social:
        tasks.append(_compute_social_media_metrics(start_iso, end_iso))
    if needs_fs:
        tasks.append(_compute_future_skills_metrics(start_iso, end_iso))
    if needs_field:
        tasks.append(_compute_field_metrics(user_id, start_iso, end_iso))
    if needs_tc:
        tasks.append(_compute_telecalling_metrics(user_id, start_iso, end_iso))

    if tasks:
        results = await asyncio.gather(*tasks)
        for res in results:
            metrics.update(res)
    return metrics


def _shape_kpis_out(role_kpi_ids: list, metrics: dict) -> list:
    out = []
    for kid in role_kpi_ids:
        meta = KPI_BY_ID.get(kid)
        if not meta:
            continue
        out.append({**meta, "value": metrics.get(kid, 0)})
    return out


# ── Manual Meeting Attendance Tracking (2–3 week HR tracking) ──────────────────

@router.get("/hr/meetings")
async def list_hr_meetings(user: dict = Depends(get_current_user)):
    """List manually logged employee meetings & attendance."""
    docs = await db.hr_meeting_attendance.find({}, {"_id": 0}).sort("meeting_date", -1).to_list(300)
    return docs


@router.post("/hr/meetings")
async def create_hr_meeting(data: dict, user: dict = Depends(get_current_user)):
    """Log manual meeting attendance (interim 2–3 week tracker before native meeting sync)."""
    title = (data.get("title") or "").strip()
    meeting_date = (data.get("meeting_date") or "").strip()
    if not title or not meeting_date:
        raise HTTPException(status_code=400, detail="Meeting title and date are required")

    attendee_ids = list(data.get("attendee_ids") or [])
    expected_count = int(data.get("expected_count") or len(attendee_ids) or 0)
    attended_count = int(data.get("attended_count") if data.get("attended_count") is not None else len(attendee_ids))
    if expected_count < attended_count:
        expected_count = attended_count
    attendance_pct = round((attended_count / expected_count) * 100.0, 1) if expected_count > 0 else 0.0

    doc = {
        "id": str(uuid.uuid4()),
        "title": title,
        "meeting_date": meeting_date,
        "category": (data.get("category") or "Team Sync").strip(),
        "attendee_ids": attendee_ids,
        "attendee_names": list(data.get("attendee_names") or []),
        "attended_count": attended_count,
        "expected_count": expected_count,
        "attendance_pct": attendance_pct,
        "notes": (data.get("notes") or "").strip(),
        "logged_by": user.get("id", ""),
        "logged_by_name": user.get("name", user.get("email", "Admin")),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.hr_meeting_attendance.insert_one(doc)
    doc.pop("_id", None)
    return doc


@router.delete("/hr/meetings/{meeting_id}")
async def delete_hr_meeting(meeting_id: str, user: dict = Depends(get_current_user)):
    res = await db.hr_meeting_attendance.delete_one({"id": meeting_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Meeting record not found")
    return {"message": "Meeting attendance deleted"}
