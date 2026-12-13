"""
LMS (OLL Learning app) proxy + CRM matcher.

External API base: env LMS_BASE_URL  (e.g. https://<lms>.preview.emergentagent.com/api)
Auth: X-API-Key header (env LMS_API_KEY)
Every LMS endpoint is prefixed with /external.

What lives here:
  • Thin proxy helpers to the LMS
  • `POST /api/lms/import-schools`  — pulls every LMS school and either
      creates a new school_inquiries row (status=`active`) or links an existing
      row (case-insensitive name match) via `lms_school_id`
  • `GET  /api/schools/{school_id}/lms-report` — enriched, month/class filterable
      classwise track-sheet + teacher list, for the School CRM detail page
"""
import csv
import io
import math
import os
import re
import logging
from typing import Optional, List
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from xml.sax.saxutils import escape as xml_escape

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from database import db
from routes.auth import get_current_user

logger = logging.getLogger(__name__)
router = APIRouter()

LMS_BASE_URL = os.environ.get("LMS_BASE_URL", "").rstrip("/")
LMS_API_KEY  = os.environ.get("LMS_API_KEY", "")


def _is_admin(user: Optional[dict]) -> bool:
    return (user or {}).get("role") in ("admin", "super_admin")


def _lms_base_url() -> str:
    return (LMS_BASE_URL or os.environ.get("LMS_BASE_URL", "")).rstrip("/")


def _lms_api_key() -> str:
    return LMS_API_KEY or os.environ.get("LMS_API_KEY", "")


def _headers():
    return {"X-API-Key": _lms_api_key(), "Content-Type": "application/json"}


async def _lms_get(path: str, params: dict | None = None, client: Optional[httpx.AsyncClient] = None):
    base_url = _lms_base_url()
    api_key = _lms_api_key()
    if not base_url or not api_key:
        raise HTTPException(status_code=500, detail="LMS is not configured on the server")
    url = f"{base_url}{path}"
    try:
        if client is not None:
            r = await client.get(url, headers=_headers(), params=params)
        else:
            async with httpx.AsyncClient(timeout=45) as c:
                r = await c.get(url, headers=_headers(), params=params)
    except httpx.TimeoutException:
        logger.warning("LMS %s timed out", path)
        raise HTTPException(status_code=504, detail="LMS server timed out — please try again")
    except httpx.RequestError as exc:
        logger.warning("LMS %s network error: %s", path, exc)
        raise HTTPException(status_code=502, detail="Could not reach the LMS server")
    if r.status_code >= 400:
        logger.warning("LMS %s → %s: %s", path, r.status_code, r.text[:400])
        if r.status_code == 401:
            raise HTTPException(status_code=502, detail="LMS rejected our API key")
        if r.status_code == 403:
            raise HTTPException(status_code=502, detail="LMS API key lacks permission for this call")
        if r.status_code == 404:
            raise HTTPException(status_code=404, detail="Resource not found in LMS")
        raise HTTPException(status_code=502, detail=f"LMS error ({r.status_code})")
    try:
        return r.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="LMS returned non-JSON payload")


def _norm(s: str | None) -> str:
    return (s or "").strip().lower()


# ── Sample school import ────────────────────────────────────────────────────
async def _run_lms_import() -> dict:
    """Core sync logic — pulls every LMS school and creates or links them
    in `school_inquiries`. Idempotent. Used by both the manual endpoint and
    the daily 6PM IST cron. Also stamps `last_lms_sync_at` on the linked
    schools so the CRM can show "last synced" timestamps."""
    track = await _lms_get("/external/track-sheet")
    rows = track if isinstance(track, list) else (track.get("data") or track.get("rows") or [])

    lms_schools: dict[str, str] = {}
    for r in rows:
        sid = r.get("school_id")
        name = r.get("school_name")
        if sid and name and sid not in lms_schools:
            lms_schools[sid] = name

    created = 0
    linked = 0
    skipped: list[dict] = []
    now = datetime.now(timezone.utc).isoformat()

    for lms_id, name in lms_schools.items():
        already = await db.school_inquiries.find_one({"lms_school_id": lms_id}, {"_id": 0, "id": 1})
        if already:
            # Refresh the sync timestamp on existing linked rows.
            await db.school_inquiries.update_one(
                {"id": already["id"]},
                {"$set": {"last_lms_sync_at": now}},
            )
            skipped.append({"lms_school_id": lms_id, "name": name, "reason": "already linked"})
            continue

        match = await db.school_inquiries.find_one(
            {"school_name": {"$regex": f"^{re.escape(name.strip())}$", "$options": "i"}},
            {"_id": 0, "id": 1},
        )
        if match:
            await db.school_inquiries.update_one(
                {"id": match["id"]},
                {"$set": {"lms_school_id": lms_id, "last_lms_sync_at": now, "updated_at": now}},
            )
            linked += 1
            continue

        import uuid
        doc = {
            "id": str(uuid.uuid4()),
            "school_name": name,
            "contact_name": "",
            "email": "",
            "phone": "",
            "location": "",
            "board": "",
            "school_size": "",
            "fee_range": "",
            "programs_interested": [],
            "support_needed": "",
            "notes": f"Imported from LMS on {now[:10]}",
            "status": "active",
            "model": "",
            "total_students": 0,
            "assigned_to": None,
            "assigned_to_name": "",
            "activity_log": [{"action": "created_from_lms", "at": now}],
            "lms_school_id": lms_id,
            "last_lms_sync_at": now,
            "created_at": now,
            "updated_at": now,
        }
        await db.school_inquiries.insert_one(doc)
        created += 1

    result = {
        "created": created,
        "linked": linked,
        "skipped": skipped,
        "total_lms_schools": len(lms_schools),
        "synced_at": now,
    }
    # Persist a global sync record for CRM header display + observability.
    await db.system_state.update_one(
        {"_id": "lms_sync"},
        {"$set": {
            "last_sync_at": now,
            "last_created": created,
            "last_linked": linked,
            "last_total": len(lms_schools),
        }},
        upsert=True,
    )
    return result


@router.get("/lms/all-schools")
async def list_all_lms_schools(
    q: Optional[str] = Query(None, description="Substring search on school name"),
    user: dict = Depends(get_current_user),
):
    """List every school we can discover from the LMS.

    The LMS API does not expose a canonical "list all schools" endpoint,
    so we union the two authoritative sources it *does* expose:

      • `/external/track-sheet` — every school that has at least one session
      • `/external/feedback`    — every school any user has left feedback for

    The union is a strict superset of either alone. If the LMS later adds a
    real "list all" endpoint, drop the merge and hit that instead.

    Used by the "Link LMS School" manual-link modal so admins can pick the
    right LMS school even when the name doesn't auto-match a CRM record and
    even when the school has no sessions yet (via the feedback source).
    """
    import asyncio

    async with httpx.AsyncClient(timeout=25) as client:
        track_task = _lms_get("/external/track-sheet", client=client)
        # Feedback is best-effort — never let it break the primary source.
        fb_task = _lms_get("/external/feedback", client=client)
        track_res, fb_res = await asyncio.gather(track_task, fb_task, return_exceptions=True)

    if isinstance(track_res, Exception):
        # If the primary source itself fails, surface that — same behaviour as before.
        raise track_res

    rows = track_res if isinstance(track_res, list) else (track_res.get("data") or track_res.get("rows") or [])
    seen: dict[str, str] = {}
    sources: dict[str, set] = {}  # per-school id -> which LMS sources it came from
    for r in rows:
        sid = r.get("school_id")
        name = r.get("school_name")
        if sid and name and sid not in seen:
            seen[sid] = name
            sources.setdefault(sid, set()).add("track-sheet")

    if isinstance(fb_res, Exception):
        logger.info("[lms/all-schools] feedback source unavailable (%s) — using track-sheet only", fb_res)
    else:
        fb_items = fb_res.get("items") if isinstance(fb_res, dict) else fb_res
        for r in (fb_items or []):
            sid = r.get("school_id")
            name = r.get("school_name")
            if not sid or not name:
                continue
            if sid not in seen:
                seen[sid] = name
            sources.setdefault(sid, set()).add("feedback")

    schools = [
        {
            "lms_school_id": sid,
            "school_name": name,
            "sources": sorted(sources.get(sid, set())),
        }
        for sid, name in seen.items()
    ]
    needle = (q or "").strip().lower()
    if needle:
        schools = [s for s in schools if needle in s["school_name"].lower()]
    schools.sort(key=lambda s: s["school_name"].lower())

    # Enrich each with whether some CRM school already links to it
    linked_docs = await db.school_inquiries.find(
        {"lms_school_id": {"$in": [s["lms_school_id"] for s in schools]}},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    ).to_list(length=2000)
    linked_map = {d["lms_school_id"]: {"crm_school_id": d["id"], "crm_school_name": d.get("school_name")} for d in linked_docs}
    for s in schools:
        s["linked_to"] = linked_map.get(s["lms_school_id"])
    return {"count": len(schools), "schools": schools}


@router.get("/lms/schools/{lms_school_id}/verify")
async def verify_lms_school_id(
    lms_school_id: str,
    user: dict = Depends(get_current_user),
):
    """Probe the LMS to confirm a school with this UUID exists.

    Used by the Link modal's "Paste LMS School ID" fallback so admins can
    link CRM schools to LMS schools that don't yet have sessions or
    feedback (e.g. freshly-onboarded schools) — the only way the LMS
    surfaces those is via per-school endpoints like /users and /reports.

    Returns 200 with `{lms_school_id, school_name, users_count, linked_to}`
    when valid; 404 when the LMS says "School not found".
    """
    lms_id = (lms_school_id or "").strip()
    if not lms_id:
        raise HTTPException(status_code=400, detail="lms_school_id is required")

    try:
        data = await _lms_get(f"/external/schools/{lms_id}/users")
    except HTTPException as e:
        # Bubble up as-is (404 → 404, 502 → 502, etc.)
        raise e

    users = data.get("users") or []
    # The LMS response doesn't include the school's display name at the
    # top level, but the user with role="school" carries it in `name`.
    school_name: Optional[str] = None
    for u in users:
        if (u.get("role") or "").lower() == "school":
            # LMS occasionally prefixes with a stray quote — trim non-word chars.
            raw = (u.get("name") or "").strip()
            school_name = raw.lstrip('"').lstrip("'").strip() or None
            break

    linked = await db.school_inquiries.find_one(
        {"lms_school_id": lms_id},
        {"_id": 0, "id": 1, "school_name": 1},
    )
    return {
        "lms_school_id": lms_id,
        "school_name": school_name,
        "users_count": len(users),
        "linked_to": (
            {"crm_school_id": linked["id"], "crm_school_name": linked.get("school_name")}
            if linked else None
        ),
    }


@router.patch("/schools/{school_id}/link-lms")
async def link_lms_school(
    school_id: str,
    payload: dict,
    user: dict = Depends(get_current_user),
):
    """Manually link a CRM school to a specific LMS school. If the given
    LMS id is currently linked to a different CRM school, that link is
    transferred (source of truth is this endpoint). Optionally deletes
    the previously auto-created duplicate CRM row when
    `delete_previous=true` is passed.

    The manual link is marked with `lms_link_manual=true` and is durable
    across future auto-syncs (the daily cron short-circuits on existing
    `lms_school_id` matches, so no duplicates will be created)."""
    if user.get("role") not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Admin access required")

    lms_id = (payload.get("lms_school_id") or "").strip()
    if not lms_id:
        raise HTTPException(status_code=400, detail="lms_school_id is required")
    delete_prev = bool(payload.get("delete_previous"))

    target = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "id": 1, "school_name": 1})
    if not target:
        raise HTTPException(status_code=404, detail="CRM school not found")

    now = datetime.now(timezone.utc).isoformat()
    transferred_from: Optional[dict] = None

    prior = await db.school_inquiries.find_one(
        {"lms_school_id": lms_id, "id": {"$ne": school_id}},
        {"_id": 0, "id": 1, "school_name": 1},
    )
    if prior:
        transferred_from = prior
        if delete_prev:
            await db.school_inquiries.delete_one({"id": prior["id"]})
        else:
            await db.school_inquiries.update_one(
                {"id": prior["id"]},
                {"$unset": {"lms_school_id": "", "last_lms_sync_at": ""},
                 "$set": {"updated_at": now}},
            )

    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {
            "lms_school_id": lms_id,
            "lms_link_manual": True,
            "lms_linked_at": now,
            "lms_linked_by": user.get("email") or user.get("user_id"),
            "last_lms_sync_at": now,
            "updated_at": now,
        }},
    )
    return {
        "ok": True,
        "school_id": school_id,
        "lms_school_id": lms_id,
        "transferred_from": transferred_from,
        "deleted_previous": bool(prior and delete_prev),
    }


@router.delete("/schools/{school_id}/link-lms")
async def unlink_lms_school(
    school_id: str,
    user: dict = Depends(get_current_user),
):
    """Remove the LMS link from a CRM school. Also clears the manual flag."""
    if user.get("role") not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Admin access required")
    res = await db.school_inquiries.update_one(
        {"id": school_id},
        {"$unset": {
            "lms_school_id": "",
            "lms_link_manual": "",
            "lms_linked_at": "",
            "lms_linked_by": "",
            "last_lms_sync_at": "",
        }, "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="CRM school not found")
    return {"ok": True}


async def run_lms_sync_scheduled():
    """Cron entrypoint — daily 6:00 PM IST. Wraps `_run_lms_import` with
    logging so scheduler failures don't crash the loop."""
    try:
        result = await _run_lms_import()
        logger.info(
            "[LMS-SYNC] daily import complete · created=%s linked=%s total=%s",
            result["created"], result["linked"], result["total_lms_schools"],
        )
    except Exception as e:
        logger.exception("[LMS-SYNC] daily import failed: %s", e)


@router.post("/lms/import-schools")
async def import_lms_schools(user: dict = Depends(get_current_user)):
    """Manual trigger — same logic as the 6PM IST daily cron. Admin only."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    return await _run_lms_import()


@router.get("/lms/sync-status")
async def lms_sync_status(user: dict = Depends(get_current_user)):
    """Latest sync metadata for the CRM header ("Last synced …" pill)."""
    doc = await db.system_state.find_one({"_id": "lms_sync"}, {"_id": 0})
    return doc or {"last_sync_at": None}


# ── Per-school report ────────────────────────────────────────────────────────
IST = timezone(timedelta(hours=5, minutes=30))
_MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_MONTH_LONG = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


def _fmt_month_label(ym: str, long: bool = False) -> str:
    try:
        y, m = ym.split("-")
        idx = int(m) - 1
        if 0 <= idx < 12:
            name = _MONTH_LONG[idx] if long else _MONTH_SHORT[idx]
            return f"{name} {y}"
    except Exception:
        pass
    return ym


def _last_n_months(n: int, ref_dt: Optional[datetime] = None) -> list[str]:
    """Return `n` consecutive YYYY-MM strings ending with `ref_dt`'s month (IST)."""
    now = ref_dt or datetime.now(IST)
    y, m = now.year, now.month
    out: list[str] = []
    for i in range(n - 1, -1, -1):
        total = y * 12 + (m - 1) - i
        yy, mm = divmod(total, 12)
        out.append(f"{yy:04d}-{mm + 1:02d}")
    return out


def _resolve_period_filter(
    month: Optional[str],
    months: Optional[int] = None,
    ref_dt: Optional[datetime] = None,
) -> dict:
    """Resolve `month` ('all', 'last_6_months'/'6m', 'YYYY-MM') or `months` (int)
    into normalized filter metadata."""
    raw = (month or "").strip()
    low = raw.lower()

    if months is not None and months >= 1:
        ordered = _last_n_months(months, ref_dt=ref_dt)
        label = (
            f"Last {months} Months ({_fmt_month_label(ordered[0])} – {_fmt_month_label(ordered[-1])})"
            if months > 1 else _fmt_month_label(ordered[0], long=True)
        )
        return {
            "single_month": ordered[0] if months == 1 else None,
            "allowed_months": set(ordered),
            "ordered_months": ordered,
            "period_key": f"last_{months}_months" if months > 1 else ordered[0],
            "period_label": label,
            "months_count": months,
        }

    if low in ("last_1_month", "1m", "last1month", "last-1-month", "current_month"):
        ordered = _last_n_months(1, ref_dt=ref_dt)
        return {
            "single_month": ordered[0],
            "allowed_months": set(ordered),
            "ordered_months": ordered,
            "period_key": "last_1_month",
            "period_label": f"Last 1 Month ({_fmt_month_label(ordered[0], long=True)})",
            "months_count": 1,
        }

    if low in ("last_6_months", "6m", "last6months", "last-6-months"):
        ordered = _last_n_months(6, ref_dt=ref_dt)
        return {
            "single_month": None,
            "allowed_months": set(ordered),
            "ordered_months": ordered,
            "period_key": "last_6_months",
            "period_label": f"Last 6 Months ({_fmt_month_label(ordered[0])} – {_fmt_month_label(ordered[-1])})",
            "months_count": 6,
        }

    if low in ("", "all"):
        return {
            "single_month": None,
            "allowed_months": None,
            "ordered_months": [],
            "period_key": "all",
            "period_label": "All Months",
            "months_count": None,
        }

    if not re.fullmatch(r"\d{4}-\d{2}", raw):
        raise HTTPException(status_code=400, detail="Invalid month filter; expected YYYY-MM, 'all', 'last_1_month', or 'last_6_months'")

    return {
        "single_month": raw,
        "allowed_months": {raw},
        "ordered_months": [raw],
        "period_key": raw,
        "period_label": _fmt_month_label(raw, long=True),
        "months_count": 1,
    }


def _safe_slug(text: str, fallback: str = "school") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip()).strip("-").lower()
    return cleaned[:60] or fallback


_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _safe_pct(val) -> Optional[float]:
    """Parse numeric percentage values like 85, '85', or '85%'; return None for blanks/invalid values."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    s = str(val).strip().rstrip("%").strip()
    if not s:
        return None
    try:
        f = float(s)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _pdf_text(val, fallback: str = "", max_len: Optional[int] = None, preserve_newlines: bool = False) -> str:
    """Coerce value to XML-safe text for ReportLab Paragraph without crashing on non-strings or control chars."""
    s = "" if val is None else str(val)
    s = _XML_CTRL_RE.sub(" ", s).strip()
    if not s:
        s = fallback
    if max_len and len(s) > max_len:
        s = s[: max_len - 1].rstrip() + "…"
    escaped = xml_escape(s)
    if preserve_newlines:
        escaped = escaped.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br/>")
    return escaped


def _extract_track_rows(payload) -> list[dict]:
    if isinstance(payload, list):
        return [r for r in payload if isinstance(r, dict)]
    if isinstance(payload, dict):
        for key in ("data", "rows", "items", "sessions", "track_sheet", "records", "results"):
            val = payload.get(key)
            if isinstance(val, list):
                return [r for r in val if isinstance(r, dict)]
    return []


def _row_date_str(row: dict) -> str:
    for key in ("date", "session_date", "conducted_at", "created_at"):
        val = row.get(key)
        if val:
            return str(val).strip()
    return ""


def _extract_ym(date_val: Optional[str]) -> str:
    s = (date_val or "").strip()
    if not s:
        return ""
    m = re.match(r"^(\d{4})[-/](\d{1,2})", s)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}"
    m = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{4})", s)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}"
    return ""


def _extract_report_fallback_rows(report: dict, lms_id: str) -> list[dict]:
    """Extract session rows from `/external/schools/{id}/reports` if it embeds
    them directly (`sessions` / `track_sheet` / `classes[i].sessions`)."""
    out: list[dict] = []
    for key in ("sessions", "track_sheet", "recent_sessions"):
        arr = report.get(key)
        if isinstance(arr, list) and arr:
            for item in arr:
                if isinstance(item, dict):
                    out.append({"school_id": lms_id, **item})
            if out:
                return out
    for c in (report.get("classes") or []):
        if not isinstance(c, dict):
            continue
        cid = c.get("id") or c.get("class_id")
        cname = c.get("name") or c.get("class_name")
        for key in ("sessions", "track_sheet"):
            arr = c.get(key)
            if isinstance(arr, list):
                for item in arr:
                    if isinstance(item, dict):
                        out.append({
                            "school_id": lms_id,
                            "class_id": item.get("class_id") or cid,
                            "class_name": item.get("class_name") or cname,
                            **item,
                        })
    return out


async def _build_school_lms_report(
    school: dict,
    month: Optional[str],
    class_id: Optional[str],
    months: Optional[int] = None,
):
    """Shared builder used by the admin (auth), public (share-token), and
    download (PDF/CSV) endpoints. `school` must contain `id`, `school_name`, `lms_school_id`.
    """
    school_id = school.get("id")
    lms_id = school.get("lms_school_id")
    if not lms_id:
        return {
            "school_id": school_id,
            "school_name": school.get("school_name"),
            "linked": False,
            "note": "This school is not linked to the LMS. Run 'Import LMS Schools' or set lms_school_id manually.",
        }

    period = _resolve_period_filter(month, months=months)
    single_month = period["single_month"]
    allowed_months = period["allowed_months"]
    ordered_months = period["ordered_months"]

    async with httpx.AsyncClient(timeout=45, limits=httpx.Limits(max_connections=10, max_keepalive_connections=5)) as client:
        # Parallel fetch: school report + track sheet.
        # /reports may 404 for schools that only exist in the track-sheet — we tolerate that.
        import asyncio
        params = {"school_id": lms_id, "limit": 1000}
        if single_month:
            params["month"] = single_month
        report_task = _lms_get(f"/external/schools/{lms_id}/reports", client=client)
        track_task = _lms_get("/external/track-sheet", params=params, client=client)
        report_raw, track = await asyncio.gather(report_task, track_task, return_exceptions=True)

    # Graceful fallback for report — synthesize a minimal summary from the track sheet.
    if isinstance(report_raw, Exception):
        logger.info("LMS /reports 404/err for %s → falling back to track-sheet only: %s", lms_id, report_raw)
        report = {"summary": {}, "classes": [], "teachers": [], "students": []}
    else:
        report = report_raw
    if isinstance(track, Exception):
        raise track

    school_nm_norm = _norm(school.get("school_name"))

    def _filter_school_rows(candidate_rows: list[dict]) -> list[dict]:
        if candidate_rows and any(r.get("school_id") or r.get("school_name") for r in candidate_rows):
            return [
                r for r in candidate_rows
                if r.get("school_id") == lms_id
                or (school_nm_norm and _norm(r.get("school_name")) == school_nm_norm)
            ]
        return candidate_rows

    raw_rows = _filter_school_rows(_extract_track_rows(track))

    # If filtered track-sheet returned empty but /reports embeds sessions or
    # reports non-zero sessions, try embedded sessions or unfiltered track-sheet.
    if not raw_rows:
        embedded = _extract_report_fallback_rows(report, lms_id)
        if embedded:
            raw_rows = embedded

    # Available months (for the frontend dropdown) — derived from an
    # UNFILTERED track fetch when a filter narrowed upstream results.
    if single_month:
        try:
            async with httpx.AsyncClient(timeout=45) as client:
                all_track = await _lms_get("/external/track-sheet", params={"school_id": lms_id, "limit": 1000}, client=client)
            all_rows = _filter_school_rows(_extract_track_rows(all_track)) or raw_rows
        except Exception as exc:  # noqa: BLE001
            logger.info("LMS unfiltered track-sheet fallback failed for %s: %s", lms_id, exc)
            all_rows = raw_rows
        if not raw_rows and all_rows:
            # Handle date formats like DD-MM-YYYY where upstream month regex didn't match
            raw_rows = all_rows
    else:
        all_rows = raw_rows

    # If track-sheet with school_id returned empty even though /reports says
    # this school has sessions (or to match by school_name), fetch unfiltered
    # track-sheet once and match by school_id or normalized school_name.
    raw_summary = report.get("summary") or {}
    if not all_rows and ((raw_summary.get("total_sessions") or 0) > 0 or (report.get("classes") or [])):
        try:
            async with httpx.AsyncClient(timeout=45) as client:
                broad_track = await _lms_get("/external/track-sheet", params={"limit": 2000}, client=client)
            broad_rows = _extract_track_rows(broad_track)
            matched_broad = [
                r for r in broad_rows
                if r.get("school_id") == lms_id
                or (school_nm_norm and _norm(r.get("school_name")) == school_nm_norm)
            ]
            if matched_broad:
                all_rows = matched_broad
                if not raw_rows:
                    raw_rows = matched_broad
        except Exception as exc:  # noqa: BLE001
            logger.info("LMS broad track-sheet fallback failed for %s: %s", lms_id, exc)

    rows = raw_rows
    if allowed_months is not None:
        rows = [r for r in rows if _extract_ym(_row_date_str(r)) in allowed_months]
    if class_id:
        rows = [r for r in rows if r.get("class_id") == class_id]

    months_set: set[str] = set()
    for r in all_rows:
        ym = _extract_ym(_row_date_str(r))
        if len(ym) == 7:
            months_set.add(ym)
    available_months = sorted(months_set, reverse=True)

    # Group filtered rows by class.
    # Also build class_name lookup from UNFILTERED rows so classes keep readable names.
    classes_meta = {c["id"]: c for c in (report.get("classes") or []) if c.get("id")}
    class_name_from_rows: dict[str, str] = {}
    for r in all_rows:
        cid = r.get("class_id")
        cname = r.get("class_name") or r.get("class") or r.get("classroom_name")
        if cid and cname and cid not in class_name_from_rows:
            class_name_from_rows[cid] = cname

    grouped: dict[str, list] = defaultdict(list)
    for r in rows:
        cid = r.get("class_id") or "_none"
        grouped[cid].append({
            "id": r.get("id"),
            "date": _row_date_str(r) or r.get("date"),
            "topic": r.get("topic_name") or r.get("activity_label") or r.get("topic"),
            "activity_label": r.get("activity_label"),
            "session_type": r.get("session_type"),
            "percentage": r.get("percentage"),
            "notes": r.get("notes"),
            "session_pace": r.get("session_pace"),
            "student_engagement": r.get("student_engagement"),
            "project_difficulty": r.get("project_difficulty"),
            "kit_issues": r.get("kit_issues"),
            "educator_name": r.get("educator_name"),
            "educator_id": r.get("educator_id"),
            "is_oll_teacher": r.get("is_oll_teacher"),
            "project_name": r.get("project_name"),
            "class_name": r.get("class_name") or r.get("class") or r.get("classroom_name"),
        })

    # Newest first per class
    for cid in grouped:
        grouped[cid].sort(key=lambda x: x.get("date") or "", reverse=True)

    classes_out: list = []
    for cid, sessions in grouped.items():
        meta = classes_meta.get(cid, {})
        pcts = [p for p in (_safe_pct(s.get("percentage")) for s in sessions) if p is not None]
        avg_pct = round(sum(pcts) / len(pcts), 1) if pcts else 0.0
        classes_out.append({
            "class_id": cid,
            "class_name": (
                meta.get("name")
                or class_name_from_rows.get(cid)
                or (sessions[0].get("class_name") if sessions else None)
                or cid
            ),
            "student_count": meta.get("student_count"),
            "total_xp": meta.get("total_xp"),
            "avg_xp": meta.get("avg_xp"),
            "completed_projects": meta.get("completed_projects"),
            "session_count": len(sessions),
            "avg_completion": avg_pct,
            "sessions": sessions,
        })

    # Include empty classes only when viewing unfiltered school report (or when specifically requested by class_id)
    seen_ids = {c["class_id"] for c in classes_out}
    if allowed_months is None:
        for c in (report.get("classes") or []):
            cid = c.get("id")
            if not cid or cid in seen_ids:
                continue
            if class_id and cid != class_id:
                continue
            classes_out.append({
                "class_id": cid,
                "class_name": c.get("name"),
                "student_count": c.get("student_count"),
                "total_xp": c.get("total_xp"),
                "avg_xp": c.get("avg_xp"),
                "completed_projects": c.get("completed_projects"),
                "session_count": 0,
                "avg_completion": 0.0,
                "sessions": [],
            })
    classes_out.sort(key=lambda c: (c["class_name"] or "").lower())

    # Teachers: reflect active educators in filtered rows when period/class filtered,
    # enriching from report.get("teachers") metadata where available.
    report_teachers = report.get("teachers") or []
    report_teachers_by_id = {t.get("id"): t for t in report_teachers if t.get("id")}
    is_filtered = (allowed_months is not None) or bool(class_id)

    if is_filtered:
        seen_ed: dict[str, dict] = {}
        for r in rows:
            eid = r.get("educator_id") or r.get("educator_name")
            if not eid or eid in seen_ed:
                continue
            meta_t = report_teachers_by_id.get(r.get("educator_id"), {})
            seen_ed[eid] = {
                **meta_t,
                "id": r.get("educator_id") or eid,
                "name": r.get("educator_name") or meta_t.get("name"),
                "is_oll_teacher": r.get("is_oll_teacher") if r.get("is_oll_teacher") is not None else meta_t.get("is_oll_teacher"),
            }
        teachers = list(seen_ed.values())
    else:
        teachers = report_teachers
        if not teachers:
            seen_ed = {}
            for r in all_rows:
                eid = r.get("educator_id") or r.get("educator_name")
                if eid and eid not in seen_ed:
                    seen_ed[eid] = {
                        "id": r.get("educator_id") or eid,
                        "name": r.get("educator_name"),
                        "is_oll_teacher": r.get("is_oll_teacher"),
                    }
            teachers = list(seen_ed.values())

    all_pcts = [p for p in (_safe_pct(r.get("percentage")) for r in rows) if p is not None]
    avg_completion = round(sum(all_pcts) / len(all_pcts), 1) if all_pcts else 0.0

    raw_summary = report.get("summary") or {}
    if is_filtered:
        summary = {
            "total_classes": len(classes_out),
            "total_students": (
                sum((c.get("student_count") or 0) for c in classes_out)
                if class_id else (raw_summary.get("total_students") or 0)
            ),
            "total_teachers": len(teachers),
            "total_xp": (
                sum((c.get("total_xp") or 0) for c in classes_out)
                if class_id else (raw_summary.get("total_xp") or 0)
            ),
            "total_sessions": len(rows),
            "avg_completion": avg_completion,
        }
    else:
        if raw_summary:
            summary = {
                **raw_summary,
                "total_sessions": len(rows) if rows else (raw_summary.get("total_sessions") or 0),
                "avg_completion": avg_completion if rows else (raw_summary.get("avg_completion") or 0.0),
            }
        else:
            class_ids = {r.get("class_id") for r in all_rows if r.get("class_id")}
            summary = {
                "total_classes": len(class_ids),
                "total_students": 0,
                "total_teachers": len(teachers),
                "total_xp": 0,
                "total_sessions": len(rows),
                "avg_completion": avg_completion,
            }

    # Month-by-month breakdown (especially informative for 6-month & All-month exports)
    by_month_rows: dict[str, list] = defaultdict(list)
    for r in rows:
        ym = _extract_ym(_row_date_str(r))
        if len(ym) == 7:
            by_month_rows[ym].append(r)

    month_keys = ordered_months if ordered_months else sorted(by_month_rows.keys())
    monthly_breakdown = []
    for ym in month_keys:
        m_rows = by_month_rows.get(ym, [])
        m_pcts = [p for p in (_safe_pct(x.get("percentage")) for x in m_rows) if p is not None]
        monthly_breakdown.append({
            "month": ym,
            "label": _fmt_month_label(ym),
            "sessions": len(m_rows),
            "classes_count": len({x.get("class_id") for x in m_rows if x.get("class_id")}),
            "educators_count": len({(x.get("educator_id") or x.get("educator_name")) for x in m_rows if (x.get("educator_id") or x.get("educator_name"))}),
            "avg_completion": round(sum(m_pcts) / len(m_pcts), 1) if m_pcts else 0.0,
        })

    return {
        "school_id": school_id,
        "school_name": school.get("school_name"),
        "linked": True,
        "lms_school_id": lms_id,
        "summary": summary,
        "teachers": teachers,
        "students": report.get("students") or [],
        "classes": classes_out,
        "monthly_breakdown": monthly_breakdown,
        "filters": {
            "available_months": available_months,
            "selected_month": single_month,
            "selected_period": period["period_key"],
            "selected_months": ordered_months,
            "months_count": period["months_count"],
            "period_label": period["period_label"],
            "selected_class_id": class_id,
        },
        "meta": {
            "total_sessions": len(rows) if rows else summary.get("total_sessions", 0),
        },
    }


def _build_lms_report_csv(report: dict) -> str:
    """Render an LMS report payload as a UTF-8 CSV document with BOM."""
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf)

    filters = report.get("filters") or {}
    summary = report.get("summary") or {}
    w.writerow(["OLL School LMS Report"])
    w.writerow(["School", report.get("school_name") or ""])
    w.writerow(["Period", filters.get("period_label") or "All Months"])
    w.writerow(["Generated At (UTC)", datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")])
    w.writerow([])

    w.writerow(["Summary"])
    w.writerow(["Total Sessions", "Active Classes", "Students", "Teachers", "Avg Completion (%)", "Total XP"])
    w.writerow([
        summary.get("total_sessions", 0),
        summary.get("total_classes", 0),
        summary.get("total_students", 0),
        summary.get("total_teachers", 0),
        summary.get("avg_completion", 0),
        summary.get("total_xp", 0),
    ])
    w.writerow([])

    monthly = report.get("monthly_breakdown") or []
    if monthly:
        w.writerow(["Month-by-Month Breakdown"])
        w.writerow(["Month", "Label", "Sessions", "Active Classes", "Educators", "Avg Completion (%)"])
        for m in monthly:
            w.writerow([
                m.get("month", ""),
                m.get("label", ""),
                m.get("sessions", 0),
                m.get("classes_count", 0),
                m.get("educators_count", 0),
                m.get("avg_completion", 0),
            ])
        w.writerow([])

    w.writerow(["Class-wise Sessions"])
    w.writerow([
        "Month", "Date", "Class", "Topic / Activity", "Project", "Session Type",
        "Educator", "OLL Teacher", "% Complete", "Engagement", "Pace",
        "Difficulty", "Kit Issues", "Teacher Feedback",
    ])
    for cls in (report.get("classes") or []):
        cname = cls.get("class_name") or cls.get("class_id") or ""
        for s in (cls.get("sessions") or []):
            d_str = str(s.get("date") or "")
            w.writerow([
                d_str[:7],
                d_str[:10] if len(d_str) >= 10 else d_str,
                cname,
                s.get("topic") or "",
                s.get("project_name") or "",
                s.get("session_type") or "",
                s.get("educator_name") or "",
                "Yes" if s.get("is_oll_teacher") else "No",
                s.get("percentage") if s.get("percentage") is not None else "",
                s.get("student_engagement") or "",
                s.get("session_pace") or "",
                s.get("project_difficulty") or "",
                s.get("kit_issues") or "",
                s.get("notes") or "",
            ])
    return buf.getvalue()


def _build_lms_report_pdf(report: dict) -> bytes:
    """Render an LMS school report dict into a branded A4 PDF using ReportLab."""
    from reportlab.lib.pagesizes import A4
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle

    OLL_NAVY = colors.HexColor("#0A1F44")
    INDIGO = colors.HexColor("#4F46E5")
    MUTED = colors.HexColor("#64748B")
    LIGHT_BG = colors.HexColor("#F1F5F9")
    BORDER = colors.HexColor("#E2E8F0")

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4,
        leftMargin=14 * mm, rightMargin=14 * mm,
        topMargin=14 * mm, bottomMargin=14 * mm,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "LmsTitle", parent=styles["Heading1"],
        textColor=OLL_NAVY, fontSize=18, leading=22, spaceAfter=3, fontName="Helvetica-Bold",
    )
    sub_style = ParagraphStyle(
        "LmsSub", parent=styles["Normal"],
        textColor=MUTED, fontSize=9.5, leading=13, spaceAfter=10,
    )
    h2_style = ParagraphStyle(
        "LmsH2", parent=styles["Heading2"],
        textColor=OLL_NAVY, fontSize=12, leading=15, spaceBefore=12, spaceAfter=6, fontName="Helvetica-Bold",
    )
    h3_style = ParagraphStyle(
        "LmsH3", parent=styles["Heading3"],
        textColor=INDIGO, fontSize=10.5, leading=14, spaceBefore=10, spaceAfter=4, fontName="Helvetica-Bold",
    )
    body = ParagraphStyle("LmsBody", parent=styles["Normal"], fontSize=9, leading=12, splitLongWords=1)
    cell_style = ParagraphStyle(
        "LmsCell", parent=styles["Normal"], fontSize=8, leading=10.5,
        textColor=colors.HexColor("#1E293B"), splitLongWords=1,
    )
    cell_muted = ParagraphStyle(
        "LmsCellMuted", parent=styles["Normal"], fontSize=7.5, leading=10,
        textColor=MUTED, splitLongWords=1,
    )

    filters = report.get("filters") or {}
    summary = report.get("summary") or {}
    school_name = _pdf_text(report.get("school_name"), fallback="School")
    period_label = _pdf_text(filters.get("period_label"), fallback="All Months")
    generated_at = datetime.now(IST).strftime("%d %b %Y, %I:%M %p IST")

    story: list = []
    story.append(Paragraph("OLL School LMS Progress Report", title_style))
    story.append(Paragraph(
        f"<b>{school_name}</b> &nbsp;·&nbsp; <b>Period:</b> {period_label} &nbsp;·&nbsp; Generated: {_pdf_text(generated_at)}",
        sub_style,
    ))

    # Summary KPIs table
    raw_xp = summary.get("total_xp")
    xp_display = (
        f"{raw_xp:,}"
        if isinstance(raw_xp, (int, float)) and not isinstance(raw_xp, bool)
        else str(raw_xp or 0)
    )
    sum_rows = [
        ["Sessions", "Classes", "Students", "Teachers", "Avg Completion", "Total XP"],
        [
            str(summary.get("total_sessions", 0)),
            str(summary.get("total_classes", 0)),
            str(summary.get("total_students", 0)),
            str(summary.get("total_teachers", 0)),
            f"{summary.get('avg_completion', 0)}%",
            xp_display,
        ],
    ]
    sum_tbl = Table(sum_rows, colWidths=[28 * mm, 28 * mm, 28 * mm, 28 * mm, 36 * mm, 34 * mm])
    sum_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), OLL_NAVY),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 8.5),
        ("FONTNAME", (0, 1), (-1, 1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, 1), 11),
        ("TEXTCOLOR", (0, 1), (-1, 1), OLL_NAVY),
        ("BACKGROUND", (0, 1), (-1, 1), LIGHT_BG),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("GRID", (0, 0), (-1, -1), 0.4, BORDER),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(sum_tbl)

    # Monthly breakdown
    monthly = report.get("monthly_breakdown") or []
    if monthly:
        story.append(Paragraph("Month-by-Month Summary", h2_style))
        m_data = [["Month", "Sessions", "Active Classes", "Educators", "Avg Completion"]] + [
            [
                str(m.get("label") or m.get("month") or ""),
                str(m.get("sessions", 0)),
                str(m.get("classes_count", 0)),
                str(m.get("educators_count", 0)),
                f"{m.get('avg_completion', 0)}%",
            ]
            for m in monthly
        ]
        m_tbl = Table(m_data, colWidths=[46 * mm, 32 * mm, 34 * mm, 32 * mm, 38 * mm], repeatRows=1)
        m_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), INDIGO),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
            ("GRID", (0, 0), (-1, -1), 0.3, BORDER),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.append(m_tbl)

    # Teachers
    teachers = report.get("teachers") or []
    if teachers:
        story.append(Paragraph(f"Educators ({len(teachers)})", h2_style))
        names = ", ".join(_pdf_text(t.get("name") or t.get("username"), fallback="Educator") for t in teachers)
        story.append(Paragraph(names, body))

    # Class-wise track sheet
    classes = report.get("classes") or []
    story.append(Paragraph("Class-wise Track Sheet", h2_style))
    if not classes or all((c.get("session_count") or 0) == 0 for c in classes):
        story.append(Paragraph("<i><font color='#64748b'>No LMS sessions recorded for the selected period.</font></i>", body))
    else:
        for cls in classes:
            sessions = cls.get("sessions") or []
            if not sessions:
                continue
            cname = _pdf_text(cls.get("class_name") or cls.get("class_id"), fallback="Class")
            meta_parts = [f"{len(sessions)} sessions"]
            if cls.get("student_count") is not None:
                meta_parts.append(f"{cls['student_count']} students")
            if cls.get("avg_completion") is not None:
                meta_parts.append(f"Avg {cls['avg_completion']}%")
            story.append(Paragraph(f"{cname} &nbsp;<font color='#64748B' size='8.5'>({' · '.join(meta_parts)})</font>", h3_style))

            rows_tbl = [["Date", "Topic / Project", "Educator", "%", "Feedback / Observations"]]
            for s in sessions:
                d_raw = str(s.get("date") or "")[:10]
                topic = _pdf_text(s.get("topic"), fallback="—", max_len=400)
                proj = _pdf_text(s.get("project_name"), fallback="", max_len=300)
                topic_html = f"<b>{topic}</b>" + (f"<br/><font color='#64748B' size='7'>{proj}</font>" if proj else "")
                ed = _pdf_text(s.get("educator_name"), fallback="—", max_len=150)
                pct_val = _safe_pct(s.get("percentage"))
                pct = f"{pct_val:.0f}%" if pct_val is not None else "—"

                fb_bits = []
                if s.get("notes"):
                    fb_bits.append(_pdf_text(s["notes"], max_len=2500, preserve_newlines=True))
                tags = []
                if s.get("student_engagement"):
                    tags.append(f"Engagement: {_pdf_text(s['student_engagement'], max_len=120)}")
                if s.get("session_pace"):
                    tags.append(f"Pace: {_pdf_text(s['session_pace'], max_len=120)}")
                if s.get("kit_issues") and str(s.get("kit_issues")).lower() != "none":
                    tags.append(f"Kit: {_pdf_text(s['kit_issues'], max_len=200)}")
                if tags:
                    fb_bits.append(f"<font color='#64748B' size='7'>{' · '.join(tags)}</font>")
                fb_html = "<br/>".join(fb_bits) if fb_bits else "—"

                rows_tbl.append([
                    Paragraph(_pdf_text(d_raw, fallback="—"), cell_style),
                    Paragraph(topic_html, cell_style),
                    Paragraph(ed, cell_style),
                    Paragraph(pct, cell_style),
                    Paragraph(fb_html, cell_muted if not s.get("notes") else cell_style),
                ])

            c_tbl = Table(rows_tbl, colWidths=[22 * mm, 52 * mm, 30 * mm, 14 * mm, 64 * mm], repeatRows=1)
            c_tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), OLL_NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 8),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ALIGN", (3, 0), (3, -1), "CENTER"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("GRID", (0, 0), (-1, -1), 0.25, BORDER),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]))
            story.append(c_tbl)

    story.append(Spacer(1, 14))
    story.append(Paragraph(
        f"<font color='#94A3B8' size='8'>Powered by OLL — Skills for All · {xml_escape(generated_at)}</font>",
        body,
    ))
    doc.build(story)
    return buf.getvalue()


@router.get("/schools/{school_id}/lms-report")
async def get_school_lms_report(
    school_id: str,
    month: Optional[str] = Query(None, description="YYYY-MM, 'last_1_month', 'last_6_months', or omit/'all' for full history"),
    months: Optional[int] = Query(None, ge=1, le=24, description="Rolling N months ending current month (e.g. 6)"),
    class_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Authenticated per-school LMS report (admin / team). See
    `_build_school_lms_report` for shape."""
    school = await db.school_inquiries.find_one(
        {"id": school_id},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    return await _build_school_lms_report(school, month, class_id, months=months)


@router.get("/schools/{school_id}/lms-report/download")
async def download_school_lms_report(
    school_id: str,
    format: str = Query("pdf", pattern="^(pdf|csv)$"),
    month: Optional[str] = Query(None, description="YYYY-MM, 'last_1_month', 'last_6_months', or 'all'"),
    months: Optional[int] = Query(None, ge=1, le=24, description="Rolling N months (e.g. 6)"),
    class_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Download a school's LMS report (monthly, 6-month, or full history) as PDF or CSV."""
    school = await db.school_inquiries.find_one(
        {"id": school_id},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    report = await _build_school_lms_report(school, month, class_id, months=months)
    if not report.get("linked"):
        raise HTTPException(status_code=400, detail="School is not linked to the LMS")

    slug = _safe_slug(report.get("school_name") or school_id)
    period_slug = _safe_slug((report.get("filters") or {}).get("selected_period") or "all", "all")
    ext = format.lower()
    filename = f"{slug}-lms-report-{period_slug}.{ext}"

    if ext == "csv":
        return Response(
            content=_build_lms_report_csv(report).encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    return Response(
        content=_build_lms_report_pdf(report),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ── Public shareable LMS report ─────────────────────────────────────────────
import secrets


@router.post("/schools/{school_id}/lms-report/share")
async def create_lms_report_share_link(
    school_id: str,
    user: dict = Depends(get_current_user),
):
    """Create (or return the existing) share token for this school's LMS
    report. Anyone with the token can view the report via
    `/api/public/lms-report/{token}` (no auth). Admin only."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")

    school = await db.school_inquiries.find_one(
        {"id": school_id},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1, "lms_report_share_token": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    if not school.get("lms_school_id"):
        raise HTTPException(status_code=400, detail="School is not linked to the LMS")

    token = school.get("lms_report_share_token")
    if not token:
        token = secrets.token_urlsafe(24)
        await db.school_inquiries.update_one(
            {"id": school_id},
            {"$set": {
                "lms_report_share_token": token,
                "lms_report_share_created_at": datetime.now(timezone.utc).isoformat(),
                "lms_report_share_created_by": user.get("user_id") or user.get("id"),
            }},
        )
    return {"token": token, "school_name": school.get("school_name")}


@router.delete("/schools/{school_id}/lms-report/share")
async def revoke_lms_report_share_link(
    school_id: str,
    user: dict = Depends(get_current_user),
):
    """Revoke the share token so the public link stops working. Admin only."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    res = await db.school_inquiries.update_one(
        {"id": school_id},
        {"$unset": {
            "lms_report_share_token": "",
            "lms_report_share_created_at": "",
            "lms_report_share_created_by": "",
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="School not found")
    return {"revoked": True}


@router.get("/public/lms-report/{token}")
async def public_lms_report(
    token: str,
    month: Optional[str] = Query(None),
    months: Optional[int] = Query(None, ge=1, le=24),
    class_id: Optional[str] = None,
):
    """PUBLIC (no auth) — Anyone with a valid share token can view this
    school's LMS report. Same payload shape as the authed endpoint."""
    if not token or len(token) < 20:
        raise HTTPException(status_code=404, detail="Invalid share link")
    school = await db.school_inquiries.find_one(
        {"lms_report_share_token": token},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="Share link not found or revoked")
    return await _build_school_lms_report(school, month, class_id, months=months)


@router.get("/public/lms-report/{token}/download")
async def download_public_lms_report(
    token: str,
    format: str = Query("pdf", pattern="^(pdf|csv)$"),
    month: Optional[str] = Query(None),
    months: Optional[int] = Query(None, ge=1, le=24),
    class_id: Optional[str] = None,
):
    """PUBLIC (no auth) — Download PDF/CSV for a shared LMS report."""
    if not token or len(token) < 20:
        raise HTTPException(status_code=404, detail="Invalid share link")
    school = await db.school_inquiries.find_one(
        {"lms_report_share_token": token},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="Share link not found or revoked")
    report = await _build_school_lms_report(school, month, class_id, months=months)
    if not report.get("linked"):
        raise HTTPException(status_code=400, detail="School is not linked to the LMS")

    slug = _safe_slug(report.get("school_name") or school.get("id"))
    period_slug = _safe_slug((report.get("filters") or {}).get("selected_period") or "all", "all")
    ext = format.lower()
    filename = f"{slug}-lms-report-{period_slug}.{ext}"

    if ext == "csv":
        return Response(
            content=_build_lms_report_csv(report).encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    return Response(
        content=_build_lms_report_pdf(report),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )



# ── LMS user lookup (credentials) ────────────────────────────────────────────
@router.get("/lms/schools-with-users")
async def list_lms_linked_schools(user: dict = Depends(get_current_user)):
    """Return every CRM school that's linked to an LMS school. Feeds the
    credential-lookup school picker in Admin Support Center."""
    rows = await db.school_inquiries.find(
        {"lms_school_id": {"$exists": True, "$nin": [None, ""]}},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    ).sort("school_name", 1).to_list(length=1000)
    return {"count": len(rows), "schools": rows}


@router.get("/lms/schools/{school_id}/users")
async def get_lms_school_users(
    school_id: str,
    q: Optional[str] = Query(None, description="Case-insensitive filter on username / name"),
    role: Optional[str] = Query(None, description="Filter by role: school | student | teacher"),
    user: dict = Depends(get_current_user),
):
    """Proxy to the LMS `/external/schools/{lms_id}/users` endpoint, which
    returns every LMS user (school admin, students, teachers) — including
    the plain-text password. Used by the "View LMS Credentials" action in
    support tickets so the admin can quickly read back a user's login for
    forgot-password / forgot-username tickets.

    Password *changes* are not exposed by the LMS API; admins must reset via
    the LMS admin console. The frontend surfaces a link accordingly.

    ADMIN ONLY — plaintext credentials must not be readable by lower-privilege
    staff roles (security review SEC-002).
    """
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    logger.info(
        "[LMS-CRED-LOOKUP] user=%s school=%s role_filter=%s q=%s",
        user.get("email") or user.get("user_id"), school_id, role, q,
    )
    school = await db.school_inquiries.find_one(
        {"id": school_id},
        {"_id": 0, "id": 1, "school_name": 1, "lms_school_id": 1},
    )
    if not school:
        raise HTTPException(status_code=404, detail="School not found in CRM")
    lms_id = school.get("lms_school_id")
    if not lms_id:
        raise HTTPException(status_code=400, detail="This school is not linked to the LMS")

    data = await _lms_get(f"/external/schools/{lms_id}/users")
    users = data.get("users") or []
    if role:
        users = [u for u in users if (u.get("role") or "").lower() == role.lower()]
    if q:
        needle = q.strip().lower()
        users = [
            u for u in users
            if needle in (u.get("username") or "").lower()
            or needle in (u.get("name") or "").lower()
        ]
    return {
        "school_id": school_id,
        "school_name": school.get("school_name"),
        "lms_school_id": lms_id,
        "count": len(users),
        "users": users,
    }


# ── LMS feedback → Support tickets sync ─────────────────────────────────────
def _feedback_to_related(fb_type: str) -> str:
    """Map LMS feedback_type → OLL support sub-category slug."""
    t = (fb_type or "").strip().lower()
    if t in ("bug", "issue", "error"):
        return "lms_bug"
    if t in ("change_password", "password", "credentials"):
        return "forgot_password"
    return "other"


async def _sync_lms_feedback() -> dict:
    """Fetch the latest LMS feedback items and mirror any new ones into
    `support_queries` as tickets under category `lms`. Dedupes on
    `lms_feedback_id`. Runs from both the manual button and the daily cron."""
    import uuid
    from routes.support import get_next_ticket_number

    data = await _lms_get("/external/feedback")
    items = data.get("items") or []
    now = datetime.now(timezone.utc).isoformat()
    created = 0
    skipped = 0

    for fb in items:
        fid = fb.get("id")
        if not fid:
            continue
        exists = await db.support_queries.find_one({"lms_feedback_id": fid}, {"_id": 0, "id": 1})
        if exists:
            skipped += 1
            continue

        related_to = _feedback_to_related(fb.get("feedback_type"))
        priority = "high" if related_to == "lms_bug" else "normal"
        subject_bits = [fb.get("feedback_type") or "feedback", fb.get("username") or fb.get("user_name") or ""]
        subject_summary = " · ".join([s for s in subject_bits if s]).strip(" ·")

        doc = {
            "id": str(uuid.uuid4()),
            "name": fb.get("user_name") or fb.get("username") or "LMS User",
            "phone": fb.get("contact_phone") or "",
            "email": fb.get("contact_email") or "",
            "query_type": "lms",
            "related_to": related_to,
            "inquiry_type": (fb.get("user_role") or "student").lower(),
            "message": fb.get("message") or "",
            "query_details": fb.get("message") or "",
            "priority": priority,
            "status": "open",
            "source": "lms_feedback",
            "subject": subject_summary or None,
            "attachments": (
                [{"name": "LMS screenshot", "url": fb.get("screenshot_url"), "type": "image/*"}]
                if fb.get("screenshot_url") else []
            ),
            # LMS-specific metadata (used for later re-sync / UI enrichment)
            "lms_feedback_id": fid,
            "lms_school_id": fb.get("school_id"),
            "lms_school_name": fb.get("school_name"),
            "lms_username": fb.get("username"),
            "lms_user_role": fb.get("user_role"),
            "lms_feedback_type": fb.get("feedback_type"),
            "created_by": "system",
            "created_by_name": "LMS Feedback Sync",
            "viewers": [],
            "created_at": fb.get("created_at") or now,
            "updated_at": now,
            "comments": [],
            "assigned_to": None,
            "ticket_number": await get_next_ticket_number(),
        }
        await db.support_queries.insert_one(doc)
        created += 1

    await db.system_state.update_one(
        {"_id": "lms_feedback_sync"},
        {"$set": {"last_sync_at": now, "last_created": created, "last_total": len(items)}},
        upsert=True,
    )
    return {"created": created, "skipped": skipped, "total": len(items), "synced_at": now}


async def run_lms_feedback_sync_scheduled():
    try:
        result = await _sync_lms_feedback()
        logger.info("[LMS-FEEDBACK-SYNC] created=%s skipped=%s total=%s",
                    result["created"], result["skipped"], result["total"])
    except Exception as e:
        logger.exception("[LMS-FEEDBACK-SYNC] failed: %s", e)


@router.post("/lms/sync-feedback")
async def sync_lms_feedback(user: dict = Depends(get_current_user)):
    """Manual trigger — same logic as the daily 6 PM IST cron. Admin only."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin only")
    return await _sync_lms_feedback()


@router.get("/lms/feedback-sync-status")
async def lms_feedback_sync_status(user: dict = Depends(get_current_user)):
    doc = await db.system_state.find_one({"_id": "lms_feedback_sync"}, {"_id": 0})
    return doc or {"last_sync_at": None}
