"""
Live Dashboard — single snapshot endpoint powering the office TV wall.

Returns aggregated real-time counters for:
  • Success stories, split by level (1-5)
  • Today's support queries (new / overdue / resolved)
  • Today's School CRM leads (new / meeting done / converted)
  • Today's Student + Future Skills CRM leads (new / demo done / converted)
  • Today's sessions (on-time / late) — best-effort from CheckIn API
  • Recent activity feed (last ~25 events across CRMs, tickets, stories)
  • Reuses central_database.by-city for geo pins on the map

Endpoint is admin/super_admin only. Cheap enough to poll every 30s.
"""
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional
import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException

from routes.shared import db, get_current_user

router = APIRouter(prefix="/live-dashboard", tags=["live-dashboard"])
logger = logging.getLogger(__name__)

# IST offset — we bucket "today" against India Standard Time to match the
# office wall-mounted TV.  All persisted timestamps are UTC ISO-8601, so we
# compare against the IST-midnight instant translated back to UTC.
IST_OFFSET = timedelta(hours=5, minutes=30)


def _ist_now() -> datetime:
    return datetime.now(timezone.utc) + IST_OFFSET


def _today_utc_bounds() -> tuple[datetime, datetime]:
    """Return (start, end) UTC datetimes for the current IST day."""
    ist_now = _ist_now()
    ist_start = ist_now.replace(hour=0, minute=0, second=0, microsecond=0)
    ist_end = ist_start + timedelta(days=1)
    return (ist_start - IST_OFFSET).replace(tzinfo=timezone.utc), (
        ist_end - IST_OFFSET
    ).replace(tzinfo=timezone.utc)


def _today_iso_date() -> str:
    return _ist_now().strftime("%Y-%m-%d")


async def _count_by_date_field(
    collection: str,
    date_field: str,
    extra_query: Optional[Dict[str, Any]] = None,
) -> int:
    """Count documents where the ISO date-field falls inside today's IST window.

    Handles three storage shapes seen in the codebase:
      1. Python `datetime` (native BSON date) — direct range compare
      2. ISO string with tz-suffix (…+00:00)
      3. ISO string that is tz-naïve (no suffix)
    We run all three queries and take the max because a document can only
    match one of the shapes at a time.
    """
    start_dt, end_dt = _today_utc_bounds()
    base = dict(extra_query or {})

    dt_q = {**base, date_field: {"$gte": start_dt, "$lt": end_dt}}
    # tz-suffixed ISO string
    str_q = {
        **base,
        date_field: {"$gte": start_dt.isoformat(), "$lt": end_dt.isoformat()},
    }
    # tz-naïve ISO string (e.g. datetime.utcnow().isoformat())
    naive_q = {
        **base,
        date_field: {
            "$gte": start_dt.replace(tzinfo=None).isoformat(),
            "$lt": end_dt.replace(tzinfo=None).isoformat(),
        },
    }
    try: c1 = await db[collection].count_documents(dt_q)
    except Exception: c1 = 0
    try: c2 = await db[collection].count_documents(str_q)
    except Exception: c2 = 0
    try: c3 = await db[collection].count_documents(naive_q)
    except Exception: c3 = 0
    return max(c1, c2, c3)


# ─── Success stories ────────────────────────────────────────────────────
LEVEL_LABELS = {
    1: "Creator",
    2: "Published",
    3: "Recognition",
    4: "Impact",
    5: "Transformation",
}


async def _success_stories_block() -> Dict[str, Any]:
    total = await db.success_stories.count_documents({})
    published = await db.success_stories.count_documents({"is_published": True})

    by_level: List[Dict[str, Any]] = []
    for lvl in range(1, 6):
        cnt = await db.success_stories.count_documents({"level": lvl})
        by_level.append({"level": lvl, "label": LEVEL_LABELS[lvl], "count": cnt})

    today_count = await _count_by_date_field("success_stories", "created_at")
    return {
        "total": total,
        "published": published,
        "today": today_count,
        "by_level": by_level,
    }


# ─── Support queries (tickets) ──────────────────────────────────────────
async def _support_block() -> Dict[str, Any]:
    """Mirror AdminSupportUnified counts *exactly*.

    Support Center pulls from FOUR endpoints (see AdminSupportUnified.fetchAll):
      • /api/inquiry/queries              → inquiry_queries
      • /api/support/queries              → support_queries (user + educator)
      • /api/support/tickets              → support_tickets (legacy)
      • /api/support/tracking-tickets     → support_tickets where source=tracking_page

    Predicates (matching AdminSupportUnified tabs so numbers stay aligned):
      new (active non-overdue) = status ∈ (new, open, in_progress) AND !overdue
      overdue                  = status ∉ (resolved, closed, on_hold) AND (elapsed - paused) > 24h
      on_hold                  = status = on_hold
      open_total               = new + overdue == sum(priority.values())
      resolved_today           = (resolved | closed) AND resolved_at within today IST
    """
    RESOLVED = ("resolved", "closed")
    ON_HOLD = ("on_hold",)
    now_utc = datetime.now(timezone.utc)
    start_dt, end_dt = _today_utc_bounds()

    proj = {"_id": 0, "id": 1, "status": 1, "priority": 1, "created_at": 1,
            "assigned_at": 1, "resolved_at": 1, "paused_seconds": 1}

    # Note: db.support_queries, db.inquiry_queries, and db.support_tickets all
    # map to the canonical `support_tickets` collection (see database.py).
    # Querying db.support_tickets once avoids double-counting tickets across aliases.
    open_q = {"status": {"$nin": list(RESOLVED)}}
    resolved_q = {"status": {"$in": list(RESOLVED)}}
    resolved_today_q = {
        **resolved_q,
        "resolved_at": {"$gte": start_dt.isoformat(), "$lt": end_dt.isoformat()},
    }

    try:
        open_raw, resolved_recent, resolved_tod = await asyncio.gather(
            db.support_tickets.find(open_q, proj).sort("created_at", -1).to_list(2000),
            db.support_tickets.find(resolved_q, proj).sort("created_at", -1).to_list(1000),
            db.support_tickets.find(resolved_today_q, proj).to_list(500),
        )
    except Exception as e:
        logger.warning("[live-dashboard] load support_tickets failed: %s", e)
        open_raw, resolved_recent, resolved_tod = [], [], []

    def _dedup_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        seen = set()
        out: List[Dict[str, Any]] = []
        for doc in rows:
            did = doc.get("id") or (str(doc.get("created_at") or "") + "|" + str(doc.get("status") or ""))
            if did in seen:
                continue
            seen.add(did)
            out.append(doc)
        return out

    open_rows: List[Dict[str, Any]] = _dedup_rows(open_raw)
    resolved_rows: List[Dict[str, Any]] = _dedup_rows(resolved_recent + resolved_tod)

    def _to_dt(v) -> Optional[datetime]:
        if isinstance(v, datetime):
            return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
        if isinstance(v, str) and v:
            try:
                s = v[:-1] + "+00:00" if v.endswith("Z") else v
                dt = datetime.fromisoformat(s)
                return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
            except Exception:
                return None
        return None

    def _is_overdue(row: Dict[str, Any]) -> bool:
        if (row.get("status") or "").lower() in RESOLVED + ON_HOLD:
            return False
        dt = _to_dt(row.get("created_at"))
        if not dt:
            return False
        elapsed_hrs = (now_utc - dt).total_seconds() / 3600
        paused_hrs = float(row.get("paused_seconds") or 0) / 3600
        return (elapsed_hrs - paused_hrs) > 24

    new_active = created_today = overdue_count = on_hold_count = resolved_today = 0
    priority = {"urgent": 0, "high": 0, "normal": 0, "low": 0}
    resolution_durations_hours: List[float] = []

    for r in open_rows:
        st = (r.get("status") or "").lower()
        cdt = _to_dt(r.get("created_at"))
        if cdt and start_dt <= cdt < end_dt:
            created_today += 1
        if st in ON_HOLD:
            on_hold_count += 1
            continue
        if _is_overdue(r):
            overdue_count += 1
        else:
            new_active += 1
        key = (r.get("priority") or "normal").lower()
        if key in ("medium", "med", ""):
            key = "normal"
        if key == "critical":
            key = "urgent"
        if key in priority:
            priority[key] += 1
        else:
            priority["normal"] += 1

    for r in resolved_rows:
        cdt = _to_dt(r.get("created_at"))
        adt = _to_dt(r.get("assigned_at"))
        rdt = _to_dt(r.get("resolved_at"))
        if cdt and start_dt <= cdt < end_dt:
            created_today += 1
        start_for_avg = adt if (adt and rdt and adt <= rdt) else cdt
        if rdt and start_for_avg and rdt >= start_for_avg:
            dur = (rdt - start_for_avg).total_seconds() / 3600
            if dur >= 0:
                resolution_durations_hours.append(dur)
        if rdt and start_dt <= rdt < end_dt:
            resolved_today += 1

    avg_resolution_hours: Optional[float] = None
    if resolution_durations_hours:
        avg_resolution_hours = round(sum(resolution_durations_hours) / len(resolution_durations_hours), 2)

    def _fmt(h: Optional[float]) -> str:
        if h is None:
            return "—"
        if h < 1:
            m = max(int(round(h * 60)), 1)
            return f"{m}m"
        if h < 48:
            return f"{h:.1f}h"
        return f"{h / 24:.1f}d"

    return {
        "new_today":      new_active,
        "created_today":  created_today,
        "overdue":        overdue_count,
        "on_hold":        on_hold_count,
        "resolved_today": resolved_today,
        "open_total":     new_active + overdue_count,
        "priority":       priority,
        "avg_resolution_hours":  avg_resolution_hours,
        "avg_resolution_display": _fmt(avg_resolution_hours),
        "resolved_sample_size":  len(resolution_durations_hours),
    }


# ─── School CRM ─────────────────────────────────────────────────────────
async def _school_crm_block() -> Dict[str, Any]:
    today = _today_iso_date()
    start_dt, end_dt = _today_utc_bounds()

    new_today = await _count_by_date_field("school_inquiries", "created_at")

    # Meeting done today: status is meeting_done AND (meeting_date == today OR updated/logged today)
    meeting_done_today = await _count_by_date_field(
        "school_inquiries", "updated_at", {"status": "meeting_done"}
    )
    meeting_by_date = await db.school_inquiries.count_documents({
        "status": "meeting_done",
        "meeting_date": today,
    })
    meeting_done_today = max(meeting_done_today, meeting_by_date)
    if meeting_done_today == 0:
        try:
            pipeline = [
                {"$unwind": "$activity_log"},
                {"$match": {
                    "activity_log.type": "status_change",
                    "activity_log.new_status": "meeting_done",
                    "activity_log.at": {
                        "$gte": start_dt.isoformat(),
                        "$lt": end_dt.isoformat(),
                    },
                }},
                {"$count": "n"},
            ]
            docs = await db.school_inquiries.aggregate(pipeline).to_list(1)
            meeting_done_today = docs[0]["n"] if docs else 0
        except Exception:
            pass

    # Converted today: status in converted/active/renewed AND updated_at in today's window,
    # falling back to activity_log entries.
    converted_today = await _count_by_date_field(
        "school_inquiries",
        "updated_at",
        {"status": {"$in": ["converted", "active", "renewed"]}},
    )
    if converted_today == 0:
        try:
            pipeline = [
                {"$unwind": "$activity_log"},
                {"$match": {
                    "activity_log.type": "status_change",
                    "activity_log.new_status": {"$in": ["converted", "active", "renewed"]},
                    "activity_log.at": {
                        "$gte": start_dt.isoformat(),
                        "$lt": end_dt.isoformat(),
                    },
                }},
                {"$count": "n"},
            ]
            cur = db.school_inquiries.aggregate(pipeline)
            docs = await cur.to_list(1)
            converted_today = docs[0]["n"] if docs else 0
        except Exception:
            pass

    total_converted = await db.school_inquiries.count_documents({
        "status": {"$in": ["converted", "active", "renewed"]}
    })

    return {
        "new_today": new_today,
        "meeting_done_today": meeting_done_today,
        "converted_today": converted_today,
        "total_converted": total_converted,
    }


# ─── Student CRM + Future Skills combined ───────────────────────────────
async def _student_fs_block() -> Dict[str, Any]:
    # Student inquiries
    student_new = await _count_by_date_field("student_inquiries", "created_at")
    student_demo = await _count_by_date_field(
        "student_inquiries", "updated_at", {"status": {"$in": ["demo_completed", "demo_done"]}}
    )
    student_converted = await _count_by_date_field(
        "student_inquiries", "updated_at", {"status": "converted"}
    )

    # Future Skills leads / trials
    fs_new = await _count_by_date_field("future_skills_leads", "created_at")

    fs_demo = await _count_by_date_field(
        "future_skills_trials", "updated_at", {"trial_status": "attended"}
    )
    if fs_demo == 0:
        fs_demo = await _count_by_date_field(
            "future_skills_trials", "attended_at", {"trial_status": "attended"}
        )

    fs_converted = await _count_by_date_field(
        "future_skills_leads", "converted_at", {"status": "converted"}
    )
    if fs_converted == 0:
        fs_converted = await _count_by_date_field(
            "future_skills_leads", "updated_at", {"status": "converted"}
        )

    return {
        "new_today": student_new + fs_new,
        "demo_done_today": student_demo + fs_demo,
        "converted_today": student_converted + fs_converted,
        "breakdown": {
            "student": {"new": student_new, "demo": student_demo, "converted": student_converted},
            "future_skills": {"new": fs_new, "demo": fs_demo, "converted": fs_converted},
        },
    }


# ─── Today's sessions (CheckIn API) ─────────────────────────────────────
_ONTIME_STATUSES = {"punctual_less_15", "punctual_more_15", "ontime", "on_time", "early"}
_LATE_STATUSES = {"late", "late_less_15", "late_more_15", "late_lt_15"}
_ABSENT_STATUSES = {"absent", "no_show"}


def _classify_admin_status(admin_status: Optional[str]) -> str:
    if not admin_status:
        return "unknown"
    a = admin_status.lower()
    if a in _ONTIME_STATUSES or a.startswith("punctual") or a.startswith("ontime") or a.startswith("early"):
        return "on_time"
    if a in _LATE_STATUSES or a.startswith("late"):
        return "late"
    if a in _ABSENT_STATUSES or a.startswith("absent") or a == "no_show":
        return "absent"
    return "unknown"


async def _sessions_block() -> Dict[str, Any]:
    """Aggregate today's CheckIn sessions across all schools.

    The upstream `/sessions` endpoint doesn't actually honour the
    ``session_date`` query filter, so we fetch the first N pages and
    filter locally.  Best-effort — errors are swallowed and reported as
    zero counters.
    """
    try:
        from routes.checkin_api import _checkin_get  # local import
    except Exception:
        return {"total": 0, "on_time": 0, "late": 0, "absent": 0, "upcoming": 0, "source": "unavailable"}

    today = _today_iso_date()
    all_sessions: List[Dict[str, Any]] = []
    # Upstream honours ``date=YYYY-MM-DD`` (NOT ``session_date``) — pass it and
    # walk pages until the batch is empty (typically 1-2 pages of 200/day).
    try:
        for page in range(1, 6):
            resp = await _checkin_get("/sessions", {"date": today, "per_page": 500, "page": page})
            batch = (resp.get("data") if isinstance(resp, dict) else None) or []
            all_sessions.extend(batch)
            if len(batch) < 500:
                break
    except Exception as e:
        logger.warning("[live-dashboard] CheckIn sessions fetch failed: %s", e)
        return {"total": 0, "on_time": 0, "late": 0, "absent": 0, "upcoming": 0, "source": "error"}

    # Defensive: the upstream sometimes returns unfiltered rows when the filter
    # is malformed, and marks holiday/cancelled sessions as session_date=today.
    todays = [
        s for s in all_sessions
        if s.get("session_date") == today
        and (s.get("status") or "").lower() not in ("holiday", "cancelled")
    ]

    now_ist = _ist_now().replace(tzinfo=None)
    on_time = late = absent = upcoming = 0

    # Checked-in sessions are split strictly into on-time vs late so that
    # on_time + late == checked_in (every punctual_* / late_* tag folds in).
    for s in todays:
        cls = _classify_admin_status(s.get("admin_status"))
        if s.get("check_in_time") or cls in ("on_time", "late"):
            if cls == "late":
                late += 1
            else:
                on_time += 1
            continue
        if cls == "absent":
            absent += 1
            continue
        try:
            st = (s.get("start_time") or "00:00:00").split(".")[0][:8]
            if len(st) == 5:
                st += ":00"
            sched = datetime.strptime(f"{s.get('session_date')} {st}", "%Y-%m-%d %H:%M:%S")
            if sched > now_ist:
                upcoming += 1
            else:
                absent += 1
        except Exception:
            upcoming += 1

    checked_in = on_time + late
    return {
        "total": len(todays),
        "checked_in": checked_in,
        "not_checked_in": len(todays) - checked_in,
        "on_time": on_time,
        "late": late,
        "absent": absent,
        "upcoming": upcoming,
        "source": "checkin",
    }


# ─── Today's Tasks & active Projects ────────────────────────────────────
async def _tasks_projects_block() -> Dict[str, Any]:
    today = _today_iso_date()
    # db.tasks also holds task_comments and milestones (COLLECTION_MAPPING).
    task_scope = {
        "_source_collection": {"$nin": ["task_comments", "milestones"]},
        "parent_task_id": {"$in": [None, ""]},
    }

    # New tasks created today (UTC ISO or datetime)
    new_today = await _count_by_date_field("tasks", "created_at", task_scope)

    # Completed today — completed_at in today's IST window
    completed_today = await _count_by_date_field(
        "tasks", "completed_at", {**task_scope, "status": {"$in": ["completed", "done"]}}
    )

    # Overdue — real non-empty due_date strictly before today AND still active (excluding awaiting approval)
    overdue = await db.tasks.count_documents({
        **task_scope,
        "status": {"$nin": ["completed", "done", "rejected", "pending_approval", "cancelled", None]},
        "due_date": {"$lt": today, "$gt": ""},
    })

    # Active projects
    active_projects = await db.projects.count_documents({"status": "active"})

    # Tasks currently in-progress
    in_progress = await db.tasks.count_documents({**task_scope, "status": "in_progress"})

    return {
        "new_today": new_today,
        "completed_today": completed_today,
        "overdue": overdue,
        "active_projects": active_projects,
        "in_progress": in_progress,
    }


# ─── Outreach (Instagram + YouTube snapshots) ───────────────────────────
async def _outreach_block() -> Dict[str, Any]:
    """Compute today vs yesterday delta for followers + engagement across
    Instagram and YouTube.  Uses `social_media_snapshots` populated by
    the nightly scraper.  Returns zeros when there's no snapshot for
    today/yesterday.
    """
    result: Dict[str, Any] = {
        "instagram": {"followers": 0, "followers_gained": 0, "engagement": 0, "engagement_gained": 0},
        "youtube":   {"subscribers": 0, "subscribers_gained": 0, "engagement": 0, "engagement_gained": 0},
    }
    today = _ist_now().strftime("%Y-%m-%d")
    yesterday = (_ist_now() - timedelta(days=1)).strftime("%Y-%m-%d")

    async def _latest_pair(provider: str):
        # Fetch newest 2 snapshots — most recent + previous
        cur = db.social_media_snapshots.find(
            {"provider": provider}, {"_id": 0},
        ).sort("date", -1).limit(2)
        rows = await cur.to_list(2)
        newest = rows[0] if rows else None
        prev = rows[1] if len(rows) > 1 else None
        return newest, prev

    # Instagram
    try:
        ig_new, ig_prev = await _latest_pair("instagram")
        if ig_new:
            ig_fresh = ig_new.get("date") in (today, yesterday)
            followers = int(ig_new.get("followers") or 0)
            engagement = int((ig_new.get("latest_total_likes") or 0)
                             + (ig_new.get("latest_total_comments") or 0))
            prev_f = int((ig_prev or {}).get("followers") or 0)
            prev_e = int(((ig_prev or {}).get("latest_total_likes") or 0)
                         + ((ig_prev or {}).get("latest_total_comments") or 0))
            result["instagram"] = {
                "followers": followers,
                "followers_gained": max(0, followers - prev_f) if (ig_prev and ig_fresh) else 0,
                "engagement": engagement,
                "engagement_gained": max(0, engagement - prev_e) if (ig_prev and ig_fresh) else 0,
                "as_of": ig_new.get("date"),
            }
    except Exception as e:
        logger.warning("[live-dashboard] instagram outreach failed: %s", e)

    # YouTube
    try:
        yt_new, yt_prev = await _latest_pair("youtube")
        if yt_new:
            yt_fresh = yt_new.get("date") in (today, yesterday)
            subs = int(yt_new.get("followers") or 0)
            engagement = int((yt_new.get("latest_total_likes") or 0)
                             + (yt_new.get("latest_total_comments") or 0)
                             + (yt_new.get("latest_total_views") or 0))
            prev_s = int((yt_prev or {}).get("followers") or 0)
            prev_e = int(((yt_prev or {}).get("latest_total_likes") or 0)
                         + ((yt_prev or {}).get("latest_total_comments") or 0)
                         + ((yt_prev or {}).get("latest_total_views") or 0))
            result["youtube"] = {
                "subscribers": subs,
                "subscribers_gained": max(0, subs - prev_s) if (yt_prev and yt_fresh) else 0,
                "engagement": engagement,
                "engagement_gained": max(0, engagement - prev_e) if (yt_prev and yt_fresh) else 0,
                "as_of": yt_new.get("date"),
            }
    except Exception as e:
        logger.warning("[live-dashboard] youtube outreach failed: %s", e)

    # ── Calls Connected today (from telecalling_activity) ─────────────
    try:
        start_dt, end_dt = _today_utc_bounds()
        start_iso, end_iso = start_dt.isoformat(), end_dt.isoformat()
        start_naive, end_naive = start_dt.replace(tzinfo=None).isoformat(), end_dt.replace(tzinfo=None).isoformat()
        today_str = _ist_now().strftime("%Y-%m-%d")

        # Match telecalling.py's explicit `day` field first so `/admin/live` agrees
        # 100% with Telecalling Reports ("Today"); only fall back to created_at IST
        # bounds if a legacy log doc lacks `day`.
        today_or = [
            {"day": today_str},
            {
                "$and": [
                    {"$or": [{"day": None}, {"day": ""}, {"day": {"$exists": False}}]},
                    {
                        "$or": [
                            {"created_at": {"$gte": start_dt, "$lt": end_dt}},
                            {"created_at": {"$gte": start_iso, "$lt": end_iso}},
                            {"created_at": {"$gte": start_naive, "$lt": end_naive}},
                        ]
                    },
                ]
            },
        ]
        ev_rows = await db.telecalling_activity.aggregate([
            {"$match": {"$or": today_or}},
            {"$group": {
                "_id": "$event",
                "contacts": {"$addToSet": {"$ifNull": ["$contact_id", "$id"]}},
                "raw_count": {"$sum": 1},
            }},
        ]).to_list(20)

        ev_map = {r["_id"]: len(r.get("contacts") or []) for r in ev_rows if r.get("_id")}
        calls_connected = int(ev_map.get("call_picked", 0))
        calls_made = max(int(ev_map.get("call_made", 0)), calls_connected)
        interested = int(ev_map.get("lead_interested", 0))
        meetings_booked = int(ev_map.get("meeting_booked", 0))
        result["calls"] = {
            "connected": calls_connected,
            "made": calls_made,
            "interested": interested,
            "meetings": meetings_booked,
            "connect_rate": min(100, round((calls_connected / calls_made) * 100)) if calls_made else 0,
        }
    except Exception as e:
        logger.warning("[live-dashboard] telecalling outreach failed: %s", e)
        result["calls"] = {"connected": 0, "made": 0, "interested": 0, "meetings": 0, "connect_rate": 0}

    # ── School Field Visits today (from field_reports.school_visits) ───
    try:
        start_dt, end_dt = _today_utc_bounds()
        start_iso, end_iso = start_dt.isoformat(), end_dt.isoformat()
        start_naive, end_naive = start_dt.replace(tzinfo=None).isoformat(), end_dt.replace(tzinfo=None).isoformat()

        def _in_today_ist(val: Any) -> bool:
            if isinstance(val, datetime):
                d = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
                return start_dt <= d < end_dt
            if isinstance(val, str) and val:
                s = val[:-1] + "+00:00" if val.endswith("Z") else val
                try:
                    d = datetime.fromisoformat(s)
                    d = d if d.tzinfo else d.replace(tzinfo=timezone.utc)
                    return start_dt <= d < end_dt
                except Exception:
                    return val[:10] == today
            return False

        fr_docs = await db.field_reports.find(
            {"$or": [
                {"report_date": today},
                {"created_at": {"$gte": start_dt, "$lt": end_dt}},
                {"created_at": {"$gte": start_iso, "$lt": end_iso}},
                {"created_at": {"$gte": start_naive, "$lt": end_naive}},
                {"updated_at": {"$gte": start_iso, "$lt": end_iso}},
            ]},
            {"_id": 0, "user_id": 1, "report_date": 1, "created_at": 1, "school_visits": 1},
        ).to_list(200)

        fv_visits = fv_entries = fv_leads = 0
        fv_reps = set()
        for doc in fr_docs:
            doc_is_today = (doc.get("report_date") == today) or _in_today_ist(doc.get("created_at"))
            for v in (doc.get("school_visits") or []):
                if not isinstance(v, dict):
                    continue
                v_at = v.get("at") or v.get("created_at")
                v_today = _in_today_ist(v_at) if v_at else doc_is_today
                if not v_today:
                    continue
                if doc.get("user_id"):
                    fv_reps.add(doc["user_id"])
                fv_visits += 1
                if str(v.get("got_entry") or "").lower() == "yes":
                    fv_entries += 1
                if str(v.get("lead_interested") or "").lower() == "yes":
                    fv_leads += 1

        result["field_visits"] = {
            "visits":  fv_visits,
            "entries": fv_entries,
            "leads":   fv_leads,
            "reps":    len(fv_reps),
        }
    except Exception as e:
        logger.warning("[live-dashboard] field visits outreach failed: %s", e)
        result["field_visits"] = {"visits": 0, "entries": 0, "leads": 0, "reps": 0}

    return result


# ─── Hiring pipeline (Educators / Growth Partners / Team) ───────────────
async def _hiring_block() -> Dict[str, Any]:
    """Roll up live applicant + active pipeline counts matching Admin Educators,
    Admin Growth Partners, and Admin Team Applications / Users panels."""

    async def _educator_counts() -> Dict[str, int]:
        rows, today_cnt = await asyncio.gather(
            db.educator_applications.aggregate([
                {"$group": {"_id": {"$ifNull": ["$status", "new"]}, "n": {"$sum": 1}}},
            ]).to_list(50),
            _count_by_date_field("educator_applications", "created_at"),
        )
        by_st = {str(r["_id"] or "new").lower(): int(r.get("n") or 0) for r in rows}
        new_cnt = by_st.get("new", 0) + by_st.get("", 0)
        # Active interview/demo pool (note: `onboarding` belongs with Onboarded/Onboarding, matching AdminEducators)
        interview_cnt = sum(by_st.get(s, 0) for s in ("demo_scheduled", "hr_done", "tech_scheduled", "interview_scheduled", "interview_passed"))
        onboarded_cnt = sum(by_st.get(s, 0) for s in ("onboarded", "onboarding", "active"))
        inactive_cnt = sum(by_st.get(s, 0) for s in ("archived", "interview_failed", "auto_failed_anti_cheat", "rejected", "inactive"))
        return {
            "new": new_cnt,
            "interview": interview_cnt,
            "onboarded": onboarded_cnt,
            "inactive": inactive_cnt,
            "total": sum(by_st.values()),
            "today": today_cnt,
        }

    async def _team_counts() -> Dict[str, int]:
        app_rows, team_users_docs, today_cnt = await asyncio.gather(
            db.team_applications.aggregate([
                {"$group": {"_id": {"$ifNull": ["$status", "new"]}, "n": {"$sum": 1}}},
            ]).to_list(50),
            db.team_users.find({}, {"_id": 0, "email": 1, "is_active": 1}).to_list(500),
            _count_by_date_field("team_applications", "created_at"),
        )
        by_st = {str(r["_id"] or "new").lower(): int(r.get("n") or 0) for r in app_rows}
        new_cnt = by_st.get("new", 0) + by_st.get("applicant", 0) + by_st.get("", 0)
        interview_cnt = sum(by_st.get(s, 0) for s in ("contacted", "candidate", "interviewed", "interview_scheduled", "shortlisted"))
        # Active Team Members live primarily in `team_users` (plus any hired/onboarding applicants)
        active_users = sum(1 for u in team_users_docs if u.get("is_active", True) is not False)
        inactive_users = sum(1 for u in team_users_docs if u.get("is_active") is False)
        app_onb = sum(by_st.get(s, 0) for s in ("hired", "onboarding", "active"))
        onboarded_cnt = max(active_users, app_onb)
        inactive_cnt = sum(by_st.get(s, 0) for s in ("archived", "rejected", "inactive", "past_member")) + inactive_users
        return {
            "new": new_cnt,
            "interview": interview_cnt,
            "onboarded": onboarded_cnt,
            "inactive": inactive_cnt,
            "total": new_cnt + interview_cnt + onboarded_cnt + inactive_cnt,
            "today": today_cnt,
        }

    async def _gp_counts() -> Dict[str, int]:
        gp_roles = await db.roles.find(
            {"name": {"$regex": r"^growth\s*partners?$", "$options": "i"}},
            {"_id": 0, "id": 1},
        ).to_list(20)
        gp_rids = [r["id"] for r in gp_roles if r.get("id")]

        gp_rows, onb_rows, gp_users, today_cnt = await asyncio.gather(
            db.growth_partners.aggregate([
                {"$group": {"_id": {"$ifNull": ["$status", "new"]}, "n": {"$sum": 1}}},
            ]).to_list(50),
            db.gp_onboarding.aggregate([
                {"$group": {"_id": "$status", "n": {"$sum": 1}}},
            ]).to_list(20),
            db.team_users.find(
                {"role_id": {"$in": gp_rids}} if gp_rids else {"id": "__none__"},
                {"_id": 0, "is_active": 1},
            ).to_list(200),
            _count_by_date_field("growth_partners", "created_at"),
        )
        by_st = {str(r["_id"] or "new").lower(): int(r.get("n") or 0) for r in gp_rows}
        onb_st = {str(r["_id"] or "").lower(): int(r.get("n") or 0) for r in onb_rows}

        # Align with AdminGrowthPartners.jsx tabs: New / In Discussion / Onboarding / Active Partners / Inactive
        new_cnt = by_st.get("new", 0) + by_st.get("", 0)
        interview_cnt = by_st.get("in_discussion", 0) + by_st.get("interview", 0)
        gp_onboarding_cnt = onb_st.get("onboarding", 0) or by_st.get("onboarding", 0)
        active_gp_users = sum(1 for u in gp_users if u.get("is_active", True) is not False)
        active_gp_fallback = max(active_gp_users, onb_st.get("active", 0), by_st.get("active", 0) + by_st.get("converted", 0))
        onboarded_cnt = active_gp_fallback + gp_onboarding_cnt
        inactive_gp_users = sum(1 for u in gp_users if u.get("is_active") is False)
        inactive_cnt = (
            inactive_gp_users
            + onb_st.get("discontinued", 0)
            + sum(by_st.get(s, 0) for s in ("archived", "rejected", "inactive"))
        )
        return {
            "new": new_cnt,
            "interview": interview_cnt,
            "onboarded": onboarded_cnt,
            "inactive": inactive_cnt,
            "total": new_cnt + interview_cnt + onboarded_cnt + inactive_cnt,
            "today": today_cnt,
        }

    educators, team, growth = await asyncio.gather(
        _educator_counts(),
        _team_counts(),
        _gp_counts(),
    )

    return {
        "educators": educators,
        "team": team,
        "growth_partners": growth,
    }


# ─── Franchise CRM report metrics ───────────────────────────────────────
async def _franchise_crm_block() -> Dict[str, Any]:
    """Mirror AdminFranchiseCRM Reports metrics: all-time & this-month stage
    breakdowns, conversion rate, today's leads, and activity summary."""
    ist_now = _ist_now()
    month_start_iso = ist_now.date().replace(day=1).isoformat()
    today_cnt_task = _count_by_date_field("franchise_leads", "created_at")

    stage_group_stage = {
        "$group": {
            "_id": {"$toLower": {"$ifNull": ["$status", "new"]}},
            "count": {"$sum": 1},
            "assigned": {"$sum": {"$cond": [
                {"$and": [
                    {"$ne": ["$assigned_to", None]},
                    {"$ne": ["$assigned_to", ""]},
                ]},
                1,
                0,
            ]}},
        }
    }

    def _bucket_stages(rows: List[Dict[str, Any]]) -> tuple[Dict[str, int], int, int]:
        stages = {"new": 0, "demo_scheduled": 0, "follow_up": 0, "converted": 0, "lost": 0, "archived": 0}
        total = 0
        assigned = 0
        for r in rows:
            st = (r.get("_id") or "new").lower()
            cnt = int(r.get("count") or 0)
            total += cnt
            assigned += int(r.get("assigned") or 0)
            if st in ("new", "interested", "no_answer", ""):
                stages["new"] += cnt
            elif st in ("demo_scheduled", "call_scheduled"):
                stages["demo_scheduled"] += cnt
            elif st in ("follow_up", "followup", "demo_completed", "meeting_done"):
                stages["follow_up"] += cnt
            elif st in ("converted", "won", "active"):
                stages["converted"] += cnt
            elif st in ("lost", "lost_lead", "not_interested"):
                stages["lost"] += cnt
            elif st == "archived":
                stages["archived"] += cnt
        return stages, total, assigned

    all_rows, month_rows, act_rows, today_leads = await asyncio.gather(
        db.franchise_leads.aggregate([stage_group_stage]).to_list(50),
        db.franchise_leads.aggregate([
            {"$match": {"created_at": {"$gte": month_start_iso}}},
            stage_group_stage,
        ]).to_list(50),
        db.franchise_crm_activities.aggregate([
            {"$match": {"day": {"$gte": month_start_iso}}},
            {"$group": {"_id": "$action", "count": {"$sum": 1}}},
        ]).to_list(50),
        today_cnt_task,
    )

    all_stages, total_leads, assigned_leads = _bucket_stages(all_rows)
    month_stages, month_total, _ = _bucket_stages(month_rows)
    act_map = {str(a.get("_id") or ""): int(a.get("count") or 0) for a in act_rows}
    conv_rate = round((all_stages["converted"] / total_leads) * 100, 1) if total_leads > 0 else 0.0

    return {
        "total_leads": total_leads,
        "assigned_leads": assigned_leads,
        "unassigned_leads": max(0, total_leads - assigned_leads),
        "new_today": today_leads,
        "this_month_total": month_total,
        "conversion_rate": conv_rate,
        "stages": all_stages,
        "this_month_stages": month_stages,
        "month_calls_completed": act_map.get("call_completed", 0),
        "month_demos_completed": act_map.get("demo_completed", 0),
        "month_followups_done": act_map.get("followup_completed", 0) + act_map.get("followup_scheduled", 0),
    }


# ─── Central Database (map) ─────────────────────────────────────────────
async def _map_block() -> Dict[str, Any]:
    """Reuse the same city aggregation the Central Database page uses."""
    try:
        from routes.central_database import (
            central_database_by_city as _cdb_impl,
            CITY_COORDS,
        )
    except Exception:
        return {"cities": [], "totals": {}, "grand_total": 0}

    # The upstream function needs a user dict; pass a synthetic admin.
    try:
        data = await _cdb_impl(user={"role": "admin", "permissions": []})
    except Exception as e:
        logger.warning("[live-dashboard] central_database failed: %s", e)
        return {"cities": [], "totals": {}, "grand_total": 0}

    # Strip the heavy "entities" arrays — TV only needs counts + coords, plus
    # a small sample of names per role so tapping a pin can show a short list.
    slim: List[Dict[str, Any]] = []
    for c in data.get("cities", []) or []:
        if c.get("lat") is None:
            continue
        # Keep only first 5 names per role — enough for a compact popup.
        entities = c.get("entities") or {}
        slim_entities: Dict[str, List[Dict[str, Any]]] = {}
        for role, arr in entities.items():
            picks = []
            for e in (arr or [])[:5]:
                picks.append({
                    "name": e.get("name"),
                    "meta": e.get("meta"),
                    "stage": e.get("stage"),
                })
            slim_entities[role] = picks
        slim.append({
            "city": c.get("city"),
            "city_key": c.get("city_key"),
            "lat": c.get("lat"),
            "lng": c.get("lng"),
            "total": c.get("total", 0),
            "counts": c.get("counts", {}),
            "entities": slim_entities,
        })
    return {
        "cities": slim,
        "totals": data.get("totals", {}),
        "grand_total": data.get("grand_total", 0),
    }


# ─── Activity ticker ────────────────────────────────────────────────────
async def _activity_feed(limit: int = 25) -> List[Dict[str, Any]]:
    """Merge the newest rows from CRMs, tickets and stories into one ticker."""
    events: List[Dict[str, Any]] = []

    async def _grab(coll: str, projection: dict, mapper) -> None:
        try:
            cur = db[coll].find({}, projection).sort("created_at", -1).limit(15)
            docs = await cur.to_list(15)
            for d in docs:
                item = mapper(d)
                if item:
                    events.append(item)
        except Exception:
            pass

    await _grab(
        "school_inquiries",
        {"_id": 0, "school_name": 1, "city": 1, "created_at": 1, "status": 1},
        lambda d: {
            "type": "school_lead",
            "text": f"New school lead — {d.get('school_name', 'Unknown school')}"
            + (f" · {d.get('city')}" if d.get('city') else ""),
            "at": d.get("created_at"),
        },
    )
    await _grab(
        "student_inquiries",
        {"_id": 0, "name": 1, "student_name": 1, "parent_name": 1, "city": 1, "created_at": 1},
        lambda d: {
            "type": "student_lead",
            "text": f"New student inquiry — {d.get('name') or d.get('student_name') or d.get('parent_name') or 'Unknown student'}"
            + (f" · {d.get('city')}" if d.get('city') else ""),
            "at": d.get("created_at"),
        },
    )
    await _grab(
        "future_skills_leads",
        {"_id": 0, "parent_name": 1, "child_name": 1, "name": 1, "city": 1, "created_at": 1},
        lambda d: {
            "type": "fs_lead",
            "text": f"Future Skills lead — {d.get('child_name') or d.get('name') or d.get('parent_name') or 'Unknown'}"
            + (f" · {d.get('city')}" if d.get('city') else ""),
            "at": d.get("created_at"),
        },
    )
    await _grab(
        "support_tickets",
        {"_id": 0, "subject": 1, "subject_summary": 1, "query_type": 1, "name": 1, "school_name": 1, "created_at": 1, "ticket_number": 1},
        lambda d: {
            "type": "ticket",
            "text": f"Ticket #{d.get('ticket_number') or '—'} — {d.get('subject_summary') or d.get('subject') or (str(d.get('query_type') or '').replace('_', ' ').title() if d.get('query_type') else 'New support query')}"
            + (f" · {d.get('school_name') or d.get('name')}" if (d.get('school_name') or d.get('name')) else ""),
            "at": d.get("created_at"),
        },
    )
    await _grab(
        "franchise_leads",
        {"_id": 0, "name": 1, "city": 1, "created_at": 1, "status": 1},
        lambda d: {
            "type": "franchise_lead",
            "text": f"Franchise lead — {d.get('name', 'Unknown lead')}"
            + (f" · {d.get('city')}" if d.get('city') else ""),
            "at": d.get("created_at"),
        },
    )
    await _grab(
        "success_stories",
        {"_id": 0, "title": 1, "level_name": 1, "created_at": 1},
        lambda d: {
            "type": "success_story",
            "text": f"Success story — {d.get('title', 'Untitled')}"
            + (f" · {d.get('level_name')}" if d.get('level_name') else ""),
            "at": d.get("created_at"),
        },
    )

    def _key(evt: Dict[str, Any]) -> str:
        at = evt.get("at")
        if isinstance(at, datetime):
            return at.isoformat()
        return str(at or "")

    events.sort(key=_key, reverse=True)
    # Normalise datetime → iso string for JSON serialisation.
    for e in events:
        at = e.get("at")
        if isinstance(at, datetime):
            e["at"] = at.isoformat()
    return events[:limit]


# ─── Public endpoint ────────────────────────────────────────────────────
@router.get("/snapshot")
async def live_snapshot(include_map: bool = False):
    """One-shot payload for the office TV / public live dashboard.

    PUBLIC — no auth required. The dashboard is intentionally public so it
    can be shown on a lobby TV or shared externally. All metrics returned
    here are aggregate counts and vanity numbers (never PII).
    """
    async def _empty_map() -> Dict[str, Any]:
        return {"cities": [], "totals": {}, "grand_total": 0}

    stories, support, school_crm, student_fs, sessions, map_data, ticker, tasks_projects, outreach, hiring, franchise_crm = await asyncio.gather(
        _success_stories_block(),
        _support_block(),
        _school_crm_block(),
        _student_fs_block(),
        _sessions_block(),
        _map_block() if include_map else _empty_map(),
        _activity_feed(),
        _tasks_projects_block(),
        _outreach_block(),
        _hiring_block(),
        _franchise_crm_block(),
    )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "today_ist": _today_iso_date(),
        "success_stories": stories,
        "support": support,
        "school_crm": school_crm,
        "student_fs_crm": student_fs,
        "franchise_crm": franchise_crm,
        "sessions": sessions,
        "map": map_data,
        "activity": ticker,
        "tasks_projects": tasks_projects,
        "outreach": outreach,
        "hiring": hiring,
    }
