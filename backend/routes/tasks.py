"""
Tasks module for OLL Mission Control — Phase 1 (v1 MVP).

Scope for this phase:
- CRUD for tasks (title, description, status, priority, assigned_to/by, due_date,
  project_id, tags).
- Role-scoped listing: my / by_me / team / all.
- Today's tasks endpoint.
- Auto-incremented task code TSK-XXXX.

Deferred to Phase 2+: sub-tasks, comments, approval flow, attachments, voice,
recurring tasks, notifications/emails.
"""
from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime, timezone, timedelta
import uuid
import os
import re
import asyncio

from routes.shared import (
    db, get_current_user, can_manage_user, get_managed_user_ids, get_assignable_users
)
from routes.inapp_notifications import create_notification
from routes.notifications import send_whatsapp_notification, _clean_wa_param
try:
    from routes.scheduled_tasks import run_materializer
except Exception:
    run_materializer = None  # type: ignore


router = APIRouter(prefix="/tasks", tags=["tasks"])

_LIST_PROJECTION = {"_id": 0, "activity_log": 0, "status_history": 0}
_task_indexes_ensured = False
_materialize_last_run: dict = {}
_MATERIALIZE_COOLDOWN_SEC = 60.0
_OPEN_STATUSES = ["pending", "in_progress", "pending_approval", "rejected"]


async def ensure_task_indexes():
    """Ensure critical indexes exist on tasks/projects/comments/scheduled_tasks without failing startup."""
    global _task_indexes_ensured
    if _task_indexes_ensured:
        return
    _task_indexes_ensured = True

    async def _safe(coll, keys, **kwargs):
        try:
            await coll.create_index(keys, **kwargs)
        except Exception:
            pass

    await asyncio.gather(
        _safe(db.tasks, "id", sparse=True),
        _safe(db.tasks, "assigned_to"),
        _safe(db.tasks, "assigned_by"),
        _safe(db.tasks, "status"),
        _safe(db.tasks, "due_date"),
        _safe(db.tasks, "project_id"),
        _safe(db.tasks, [("created_at", -1)]),
        _safe(db.tasks, [("status", 1), ("created_at", -1)]),
        _safe(db.tasks, [("status", 1), ("completed_at", -1)]),
        _safe(db.tasks, [("assigned_to", 1), ("status", 1)]),
        _safe(db.tasks, [("assigned_to", 1), ("created_at", -1)]),
        _safe(db.tasks, [("assigned_by", 1), ("created_at", -1)]),
        _safe(db.tasks, [("project_id", 1), ("created_at", -1)]),
        _safe(db.tasks, "parent_task_id"),
        _safe(db.tasks, [("parent_task_id", 1), ("status", 1)]),
        _safe(db.tasks, [("scheduled_task_id", 1), ("status", 1), ("due_date", 1)]),
        _safe(db.task_comments, "task_id"),
        _safe(db.projects, "id", sparse=True),
        _safe(db.projects, [("created_at", -1)]),
        _safe(db.scheduled_tasks, [("assigned_to", 1), ("is_active", 1)]),
    )


# ── Models ────────────────────────────────────────────────────────────────────
VALID_STATUSES = ["pending", "in_progress", "pending_approval", "completed", "rejected"]
VALID_PRIORITIES = ["low", "medium", "high", "urgent"]


class TaskCreate(BaseModel):
    title: str
    description: str = ""
    status: str = "pending"
    priority: str = "medium"
    assigned_to: str = ""  # team_user.id OR admin.id — required
    due_date: Optional[str] = None
    project_id: Optional[str] = None
    parent_task_id: Optional[str] = None  # NEW — for sub-tasks
    tags: List[str] = []
    gdrive_link: Optional[str] = None
    attachments: List[dict] = []  # [{name, url, kind: 'file'|'link'}]
    requested_by: Optional[str] = None  # optional requester id/email honored only when caller is admin


class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[str] = None
    assigned_to: Optional[str] = None
    due_date: Optional[str] = None
    project_id: Optional[str] = None
    parent_task_id: Optional[str] = None
    tags: Optional[List[str]] = None
    gdrive_link: Optional[str] = None
    attachments: Optional[List[dict]] = None


class CommentCreate(BaseModel):
    message: str


class RejectPayload(BaseModel):
    reason: str = ""


# ── Helpers ───────────────────────────────────────────────────────────────────
def _current_user_id(user: dict) -> str:
    return user.get("id") or user.get("user_id") or ""


async def _user_id_aliases(user: dict) -> List[str]:
    """Return all user IDs belonging to `user` (team_users + legacy admins with same email)."""
    uid = _current_user_id(user)
    aliases = [uid] if uid else []
    email = (user.get("email") or "").strip()
    if email:
        rx = {"$regex": f"^{re.escape(email)}$", "$options": "i"}
        tu_docs, adm_docs = await asyncio.gather(
            db.team_users.find({"email": rx}, {"_id": 0, "id": 1}).to_list(20),
            db.admins.find({"email": rx}, {"_id": 0, "id": 1}).to_list(20),
        )
        for doc in tu_docs + adm_docs:
            did = doc.get("id")
            if did and did not in aliases:
                aliases.append(did)
    return aliases


async def _next_task_code(count: int = 1) -> str:
    """TSK-0001, TSK-0002, ..."""
    doc = await db.counters.find_one_and_update(
        {"_id": "tasks"},
        {"$inc": {"seq": count}},
        upsert=True,
        return_document=True,  # type: ignore
    )
    seq = (doc or {}).get("seq", count)
    return f"TSK-{seq:04d}"


async def _find_user_display(user_id: str) -> dict:
    """Look up a user by id in team_users OR admins collection and return {name, email, phone}."""
    if not user_id:
        return {"name": "", "email": "", "phone": ""}
    u, a = await asyncio.gather(
        db.team_users.find_one({"id": user_id}, {"_id": 0, "name": 1, "email": 1, "phone": 1}),
        db.admins.find_one({"id": user_id}, {"_id": 0, "name": 1, "email": 1, "phone": 1}),
    )
    doc = u or a
    if doc:
        return {"name": doc.get("name", ""), "email": doc.get("email", ""), "phone": doc.get("phone", "")}
    return {"name": "", "email": "", "phone": ""}


async def _user_exists(user_id: str) -> bool:
    if not user_id:
        return False
    u, a = await asyncio.gather(
        db.team_users.find_one({"id": user_id}, {"_id": 0, "id": 1}),
        db.admins.find_one({"id": user_id}, {"_id": 0, "id": 1}),
    )
    return bool(u or a)


async def _notify_task_whatsapp(task: dict, template_key: str, assigner_id: str) -> None:
    """Send a WhatsApp message to the assignee using the dedicated `"New Task"` campaign.

    All task events (`task_assigned`, `task_reassigned`, `task_due_date_updated`) use the
    7-param `"New Task"` template shape (never `support_ticket_added`):
        {{1}} task title (prefixed for reassign / due-date update)
        {{2}} priority     {{3}} user type (role)
        {{4}} related-to   {{5}} details      {{6}} assigned by     {{7}} due date

    Silently no-ops for self-assignment or when the assignee has no phone.
    """
    try:
        assignee_id = task.get("assigned_to") or ""
        if not assignee_id or assignee_id == assigner_id:
            return

        pid = task.get("project_id")
        tu_role_coro = db.team_users.find_one(
            {"id": assignee_id},
            {"_id": 0, "role": 1, "role_name": 1, "department": 1, "name": 1, "phone": 1},
        )
        adm_role_coro = db.admins.find_one({"id": assignee_id}, {"_id": 0, "role": 1, "name": 1, "phone": 1})
        assigner_coro = _find_user_display(assigner_id) if assigner_id else asyncio.sleep(0, result={"name": "OLL Admin"})
        proj_coro = db.projects.find_one({"id": pid}, {"_id": 0, "name": 1}) if pid else asyncio.sleep(0, result=None)

        tu, adm, assigner, proj = await asyncio.gather(tu_role_coro, adm_role_coro, assigner_coro, proj_coro)
        assignee_doc = tu or adm or {}
        assignee_phone = (assignee_doc.get("phone") or "").strip()
        if not assignee_phone or assignee_phone.lower() in ("none", "null"):
            return

        base_url = os.environ.get("FRONTEND_URL", "https://oll.co").rstrip("/")
        task_link = f"{base_url}/admin/tasks?open={task.get('id')}"

        raw_title = (task.get("title") or "New Task").strip()
        if template_key == "task_reassigned":
            display_title = f"Reassigned: {raw_title}"
        elif template_key == "task_due_date_updated":
            display_title = f"Due date updated: {raw_title}"
        else:
            display_title = raw_title

        priority = _clean_wa_param((task.get("priority") or "medium").upper(), fallback="MEDIUM", max_len=30)
        raw_due = (task.get("due_date") or "").strip()
        if raw_due:
            try:
                due_dt = datetime.fromisoformat(raw_due.replace("Z", "+00:00"))
                due = due_dt.strftime("%d %b %Y").lstrip("0")
            except Exception:
                due = raw_due[:10] if len(raw_due) >= 10 else raw_due
        else:
            due = "no deadline"
        by = _clean_wa_param((assigner or {}).get("name") or "OLL Admin", fallback="OLL Admin", max_len=80)
        project_name = _clean_wa_param((proj or {}).get("name") or "General", fallback="General", max_len=80)

        assignee_role = (
            (tu.get("role_name") or tu.get("role") or tu.get("department"))
            if tu else ((adm or {}).get("role"))
        )
        user_type = _clean_wa_param(
            str(assignee_role).replace("_", " ").title() if assignee_role else "Team Member",
            fallback="Team Member",
            max_len=60,
        )

        # Collapse newlines/tabs/excess spaces so Meta WhatsApp API does not drop the template message
        raw_details = (task.get("description") or "").strip() or f"Open the task to see full details: {task_link}"
        details = _clean_wa_param(raw_details, fallback="Open task for details", max_len=250)
        clean_title = _clean_wa_param(display_title, fallback="New Task", max_len=120)

        # Matches the "New Task" campaign body (7 vars) across all task events
        params = [clean_title, priority, user_type, project_name, details, by, _clean_wa_param(due, fallback="no deadline", max_len=40)]

        result = await send_whatsapp_notification(
            phone=assignee_phone,
            template_key=template_key,   # resolved via WHATSAPP_TEMPLATES → "New Task"
            params=params,
            user_name=assignee_doc.get("name") or "Team",
        )
        if not result.get("success"):
            print(f"[TASKS-WA] {template_key} → {assignee_phone} failed: {result.get('message')}")
        else:
            print(f"[TASKS-WA] {template_key} → {assignee_phone} sent")
    except Exception as e:
        print(f"[TASKS-WA] {template_key} exception: {e}")


def _attach_lifecycle_dates(t: dict) -> None:
    """Ensure lifecycle timestamps are consistently present on enriched task payloads."""
    if not t.get("assigned_at") and t.get("assigned_to"):
        t["assigned_at"] = t.get("created_at")
    if not t.get("in_progress_at") and t.get("started_at"):
        t["in_progress_at"] = t.get("started_at")
    # Backfill in_progress_at from status_history if missing on top-level
    if not t.get("in_progress_at") and isinstance(t.get("status_history"), list):
        for entry in t["status_history"]:
            if isinstance(entry, dict) and entry.get("status") == "in_progress" and entry.get("at"):
                t["in_progress_at"] = entry["at"]
                break


async def _enrich_task(t: dict) -> dict:
    """Attach assignee, assigner, project & count metadata using the batched parallel path."""
    enriched = await _batch_enrich_tasks([t])
    return enriched[0]


async def _batch_enrich_tasks(tasks: List[dict]) -> List[dict]:
    """Enrich many tasks in ~5 parallel DB queries instead of sequential round-trips.

    Runs user lookups (team_users + admins), project lookup, subtask counts,
    and comment counts concurrently via `asyncio.gather`.
    """
    if not tasks:
        return []
    for t in tasks:
        t.pop("_id", None)
        _attach_lifecycle_dates(t)

    # ── Collect ids to look up ──
    user_ids: set = set()
    project_ids: set = set()
    parent_ids: set = set()          # top-level tasks that need subtask counts
    top_level_task_ids: set = set()  # for comment counts
    for t in tasks:
        for k in ("assigned_to", "assigned_by"):
            v = t.get(k)
            if v:
                user_ids.add(v)
        pid = t.get("project_id")
        if pid:
            project_ids.add(pid)
        tid = t.get("id")
        if tid:
            if not t.get("parent_task_id"):
                parent_ids.add(tid)
            top_level_task_ids.add(tid)

    uid_list = list(user_ids)
    pid_list = list(project_ids)
    parent_list = list(parent_ids)
    comment_task_list = list(top_level_task_ids)
    tu_coro = (
        db.team_users.find({"id": {"$in": uid_list}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(uid_list) + 20)
        if uid_list else asyncio.sleep(0, result=[])
    )
    adm_coro = (
        db.admins.find({"id": {"$in": uid_list}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(uid_list) + 20)
        if uid_list else asyncio.sleep(0, result=[])
    )
    proj_coro = (
        db.projects.find({"id": {"$in": pid_list}}, {"_id": 0, "id": 1, "name": 1, "color": 1}).to_list(len(pid_list) + 20)
        if pid_list else asyncio.sleep(0, result=[])
    )
    subtask_coro = (
        db.tasks.aggregate([
            {"$match": {"parent_task_id": {"$in": parent_list}}},
            {"$group": {
                "_id": "$parent_task_id",
                "total": {"$sum": 1},
                "done": {"$sum": {"$cond": [{"$eq": ["$status", "completed"]}, 1, 0]}},
            }},
        ]).to_list(len(parent_list) + 20)
        if parent_list else asyncio.sleep(0, result=[])
    )
    comment_coro = (
        db.task_comments.aggregate([
            {"$match": {"task_id": {"$in": comment_task_list}}},
            {"$group": {"_id": "$task_id", "count": {"$sum": 1}}},
        ]).to_list(len(comment_task_list) + 20)
        if comment_task_list else asyncio.sleep(0, result=[])
    )

    tu_docs, adm_docs, proj_docs, subtask_rows, comment_rows = await asyncio.gather(
        tu_coro, adm_coro, proj_coro, subtask_coro, comment_coro
    )

    # Prefer team_users name over legacy admins fallback if ID exists in both
    user_map: dict = {a["id"]: a.get("name", "") for a in adm_docs if a.get("id")}
    for u in tu_docs:
        if u.get("id"):
            user_map[u["id"]] = u.get("name", "")

    project_map: dict = {
        p["id"]: {"name": p.get("name"), "color": p.get("color")}
        for p in proj_docs if p.get("id")
    }
    subtask_totals: dict = {r["_id"]: r.get("total", 0) for r in subtask_rows if r.get("_id")}
    subtask_done: dict = {r["_id"]: r.get("done", 0) for r in subtask_rows if r.get("_id")}
    comment_map: dict = {r["_id"]: r.get("count", 0) for r in comment_rows if r.get("_id")}

    # ── Stitch everything back onto the task documents ──
    for t in tasks:
        t["assigned_to_name"] = user_map.get(t.get("assigned_to") or "", "")
        t["assigned_by_name"] = user_map.get(t.get("assigned_by") or "", "")
        tid = t.get("id")
        if tid and not t.get("parent_task_id"):
            t["subtask_total"] = subtask_totals.get(tid, 0)
            t["subtask_done"] = subtask_done.get(tid, 0)
        else:
            t["subtask_total"] = 0
            t["subtask_done"] = 0
        t["comment_count"] = comment_map.get(tid, 0) if tid else 0
        pid = t.get("project_id")
        if pid and pid in project_map:
            t["project_name"] = project_map[pid]["name"]
            t["project_color"] = project_map[pid]["color"]
        else:
            t["project_name"] = None
            t["project_color"] = None
    return tasks


async def _list_reports_of(manager_id: str) -> List[str]:
    """Return ids of team_users whose reports_to == manager_id (direct reports only for now)."""
    docs = await db.team_users.find({"reports_to": manager_id}, {"_id": 0, "id": 1}).to_list(2000)
    return [d["id"] for d in docs]


# ── Endpoints ─────────────────────────────────────────────────────────────────
@router.get("/assignable-users")
async def list_assignable_users(user: dict = Depends(get_current_user)):
    """Return list of all active users that anyone can assign tasks to."""
    return await get_assignable_users(user)


@router.post("")
async def create_task(data: TaskCreate, user: dict = Depends(get_current_user)):
    if not data.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")
    if not data.assigned_to:
        raise HTTPException(status_code=400, detail="assigned_to is required")
    if data.status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail=f"Invalid status: {data.status}")
    if data.priority not in VALID_PRIORITIES:
        raise HTTPException(status_code=400, detail=f"Invalid priority: {data.priority}")

    if not await _user_exists(data.assigned_to):
        raise HTTPException(status_code=404, detail="Assignee not found")

    if data.project_id:
        if not await db.projects.find_one({"id": data.project_id}, {"_id": 0, "id": 1}):
            raise HTTPException(status_code=404, detail="Project not found")

    if data.parent_task_id:
        parent = await db.tasks.find_one({"id": data.parent_task_id}, {"_id": 0, "id": 1})
        if not parent:
            raise HTTPException(status_code=404, detail="Parent task not found")

    now_iso = datetime.now(timezone.utc).isoformat()
    actor_id = _current_user_id(user)
    actor_name = (user.get("name") or user.get("email") or "").strip()
    if data.requested_by and (
        user.get("role") in ("admin", "super_admin") or user.get("grants_full_access") is True
    ):
        req_key = str(data.requested_by).strip()
        req_doc = await db.team_users.find_one(
            {"$or": [{"id": req_key}, {"email": {"$regex": f"^{re.escape(req_key)}$", "$options": "i"}}]},
            {"_id": 0, "id": 1, "name": 1, "email": 1},
        )
        if not req_doc:
            req_doc = await db.admins.find_one(
                {"$or": [{"id": req_key}, {"email": {"$regex": f"^{re.escape(req_key)}$", "$options": "i"}}]},
                {"_id": 0, "id": 1, "name": 1, "email": 1},
            )
        if req_doc and req_doc.get("id"):
            actor_id = req_doc["id"]
            actor_name = (req_doc.get("name") or req_doc.get("email") or actor_name).strip()

    task = {
        "id": str(uuid.uuid4()),
        "code": await _next_task_code(),
        "title": data.title.strip(),
        "description": data.description,
        "status": data.status,
        "priority": data.priority,
        "assigned_to": data.assigned_to,
        "assigned_by": actor_id,
        "created_by": actor_id,
        "account_id": user.get("account_id") or "default",
        "due_date": data.due_date,
        "project_id": data.project_id,
        "parent_task_id": data.parent_task_id,
        "tags": data.tags or [],
        "gdrive_link": data.gdrive_link,
        "attachments": data.attachments or [],
        "created_at": now_iso,
        "assigned_at": now_iso if data.assigned_to else None,
        "in_progress_at": now_iso if data.status == "in_progress" else None,
        "pending_approval_at": now_iso if data.status == "pending_approval" else None,
        "completed_at": now_iso if data.status == "completed" else None,
        "status_updated_at": now_iso,
        "status_history": [{"status": data.status, "at": now_iso, "by": actor_id}],
        "rejection_reason": None,
    }
    await db.tasks.insert_one(task)
    # In-app notify assignee (skipped if actor == assignee)
    await create_notification(
        user_id=data.assigned_to,
        type_="task_assigned",
        title=f"New task: {task['title']}",
        message=f"Assigned by {actor_name}",
        task_id=task["id"],
        actor_id=actor_id,
    )
    # WhatsApp notify assignee (task_assigned template)
    await _notify_task_whatsapp(task, "task_assigned", actor_id)
    return await _enrich_task(task)


class BulkTaskCreate(BaseModel):
    tasks: List[TaskCreate]


@router.post("/bulk")
async def create_tasks_bulk(payload: BulkTaskCreate, user: dict = Depends(get_current_user)):
    """Create many tasks in one call with batched user/project validation & enrichment.

    Returns a summary `{created: [<enriched task>], errors: [{index, detail}], count}`.
    Non-fatal validation errors on individual rows don't abort the batch.
    """
    if not payload.tasks:
        raise HTTPException(status_code=400, detail="At least one task is required")
    if len(payload.tasks) > 50:
        raise HTTPException(status_code=400, detail="Bulk create is limited to 50 tasks per request")

    errors: list[dict] = []
    actor_id = _current_user_id(user)
    actor_display = user.get("name") or user.get("email", "")

    # Pre-validate referenced users & projects in 3 parallel batch queries
    req_assignees = list({r.assigned_to for r in payload.tasks if r.assigned_to})
    req_projects = list({r.project_id for r in payload.tasks if r.project_id})
    tu_docs, adm_docs, proj_docs = await asyncio.gather(
        db.team_users.find({"id": {"$in": req_assignees}}, {"_id": 0, "id": 1}).to_list(len(req_assignees) + 10)
        if req_assignees else asyncio.sleep(0, result=[]),
        db.admins.find({"id": {"$in": req_assignees}}, {"_id": 0, "id": 1}).to_list(len(req_assignees) + 10)
        if req_assignees else asyncio.sleep(0, result=[]),
        db.projects.find({"id": {"$in": req_projects}}, {"_id": 0, "id": 1}).to_list(len(req_projects) + 10)
        if req_projects else asyncio.sleep(0, result=[]),
    )
    valid_users = {d["id"] for d in (tu_docs + adm_docs) if d.get("id")}
    valid_projects = {d["id"] for d in proj_docs if d.get("id")}

    valid_rows: list[TaskCreate] = []
    for idx, row in enumerate(payload.tasks):
        if not row.title.strip():
            errors.append({"index": idx, "detail": "Title is required"})
            continue
        if not row.assigned_to:
            errors.append({"index": idx, "detail": "assigned_to is required"})
            continue
        if row.status not in VALID_STATUSES:
            errors.append({"index": idx, "detail": f"Invalid status: {row.status}"})
            continue
        if row.priority not in VALID_PRIORITIES:
            errors.append({"index": idx, "detail": f"Invalid priority: {row.priority}"})
            continue
        if row.assigned_to not in valid_users:
            errors.append({"index": idx, "detail": "Assignee not found"})
            continue
        if row.project_id and row.project_id not in valid_projects:
            errors.append({"index": idx, "detail": "Project not found"})
            continue
        valid_rows.append(row)

    created_raw: list[dict] = []
    if valid_rows:
        counter = await db.counters.find_one_and_update(
            {"_id": "tasks"},
            {"$inc": {"seq": len(valid_rows)}},
            upsert=True,
            return_document=True,  # type: ignore
        )
        end_seq = (counter or {}).get("seq", len(valid_rows))
        start_seq = end_seq - len(valid_rows) + 1
        now_iso = datetime.now(timezone.utc).isoformat()

        for offset, row in enumerate(valid_rows):
            seq = start_seq + offset
            created_raw.append({
                "id": str(uuid.uuid4()),
                "code": f"TSK-{seq:04d}",
                "title": row.title.strip(),
                "description": row.description,
                "status": row.status,
                "priority": row.priority,
                "assigned_to": row.assigned_to,
                "assigned_by": actor_id,
                "created_by": actor_id,
                "account_id": user.get("account_id") or "default",
                "due_date": row.due_date,
                "project_id": row.project_id,
                "parent_task_id": row.parent_task_id,
                "tags": row.tags or [],
                "gdrive_link": row.gdrive_link,
                "attachments": row.attachments or [],
                "created_at": now_iso,
                "assigned_at": now_iso if row.assigned_to else None,
                "in_progress_at": now_iso if row.status == "in_progress" else None,
                "pending_approval_at": now_iso if row.status == "pending_approval" else None,
                "completed_at": now_iso if row.status == "completed" else None,
                "status_updated_at": now_iso,
                "status_history": [{"status": row.status, "at": now_iso, "by": actor_id}],
                "rejection_reason": None,
            })

        await db.tasks.insert_many(created_raw)

        # Fire-and-forget in-app + WhatsApp notifications concurrently
        async def _notify_one(t_doc: dict):
            await create_notification(
                user_id=t_doc["assigned_to"],
                type_="task_assigned",
                title=f"New task: {t_doc['title']}",
                message=f"Assigned by {actor_display}",
                task_id=t_doc["id"],
                actor_id=actor_id,
            )
            await _notify_task_whatsapp(t_doc, "task_assigned", actor_id)

        await asyncio.gather(*[_notify_one(t) for t in created_raw], return_exceptions=True)

    created = await _batch_enrich_tasks(created_raw)
    return {"created": created, "errors": errors, "count": len(created)}


async def _build_task_query(
    filter: str,
    status: Optional[str],
    project_id: Optional[str],
    assignee: Optional[str],
    user: dict,
) -> dict:
    """Resolve auth aliases & scoping rules and return the MongoDB filter dict."""
    uid = _current_user_id(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    needs_self = (not is_admin) or filter in ("my", "by_me")
    needs_managed = (not is_admin) and (filter in ("team", "all") or bool(assignee))

    import time as _time
    now_mono = _time.monotonic()
    should_materialize = bool(run_materializer) and uid and (
        now_mono - _materialize_last_run.get(uid, 0.0) >= _MATERIALIZE_COOLDOWN_SEC
    )

    async def _safe_materialize():
        if not should_materialize:
            return 0
        _materialize_last_run[uid] = now_mono
        try:
            return await run_materializer(uid)
        except Exception:
            return 0

    proj_coro = (
        db.projects.find_one({"id": project_id}, {"_id": 0, "lead_id": 1, "member_ids": 1, "created_by": 1})
        if (project_id and not is_admin) else asyncio.sleep(0, result=None)
    )
    self_coro = _user_id_aliases(user) if needs_self else asyncio.sleep(0, result=[uid] if uid else [])
    managed_coro = get_managed_user_ids(uid) if needs_managed else asyncio.sleep(0, result=[])

    # Run independent pre-flight lookups & one-time index guard in parallel
    _, self_ids, _, proj, managed_ids = await asyncio.gather(
        ensure_task_indexes(),
        self_coro,
        _safe_materialize(),
        proj_coro,
        managed_coro,
    )

    project_scope_unlocked = False
    if proj and (
        any(s in (proj.get("lead_id"), proj.get("created_by")) for s in self_ids)
        or any(s in (proj.get("member_ids") or []) for s in self_ids)
    ):
        project_scope_unlocked = True

    allowed_ids = list(set(self_ids + managed_ids))

    # Exclude virtual task_comments / milestones stored in the physical `tasks` collection
    query: dict = {"_source_collection": {"$nin": ["task_comments", "milestones"]}}
    if project_scope_unlocked:
        pass
    elif filter == "my":
        query["assigned_to"] = {"$in": self_ids}
    elif filter == "by_me":
        query["assigned_by"] = {"$in": self_ids}
    elif filter == "team":
        if not is_admin:
            query["assigned_to"] = {"$in": allowed_ids}
    elif filter == "all":
        if not is_admin:
            query["$or"] = [{"assigned_to": {"$in": allowed_ids}}, {"assigned_by": {"$in": allowed_ids}}]

    if assignee:
        if is_admin or assignee in self_ids or assignee in managed_ids:
            query["assigned_to"] = assignee
        else:
            raise HTTPException(status_code=403, detail="Access denied.")

    if status:
        query["status"] = status
    if project_id:
        query["project_id"] = project_id

    return query


_TOP_LEVEL_FILTER = {
    "$or": [{"parent_task_id": None}, {"parent_task_id": ""}, {"parent_task_id": {"$exists": False}}]
}


async def _cascade_complete_subtasks(task_id: str, now_iso: str, actor_id: str) -> None:
    """Cascade parent completion to any still-open child subtasks so they never stay pending/overdue."""
    await db.tasks.update_many(
        {"parent_task_id": task_id, "status": {"$in": _OPEN_STATUSES}},
        {
            "$set": {
                "status": "completed",
                "completed_at": now_iso,
                "status_updated_at": now_iso,
                "auto_completed_with_parent": True,
            },
            "$push": {
                "status_history": {
                    "status": "completed",
                    "at": now_iso,
                    "by": actor_id,
                    "note": "Auto-completed with parent task",
                }
            },
        },
    )


async def _filter_visible_top_or_orphan_subtasks(
    docs: List[dict], visible_parent_ids: set
) -> List[dict]:
    """Keep top-level tasks and only open subtasks whose parent is NOT already in
    `visible_parent_ids` AND NOT completed/rejected (prevents completed tasks'
    subtasks from leaking into Pending/In-Progress lists and skewing counts)."""
    if not docs:
        return []
    check_pids = list({
        d["parent_task_id"]
        for d in docs
        if d.get("parent_task_id") and d["parent_task_id"] not in visible_parent_ids
    })
    closed_pids: set = set()
    if check_pids:
        async for p in db.tasks.find(
            {"id": {"$in": check_pids}},
            {"_id": 0, "id": 1, "status": 1},
        ):
            if p.get("status") in ("completed", "done", "rejected"):
                closed_pids.add(p["id"])
    return [
        d for d in docs
        if not d.get("parent_task_id")
        or (d["parent_task_id"] not in visible_parent_ids and d["parent_task_id"] not in closed_pids)
    ]


@router.get("/feed")
async def get_task_feed(
    filter: str = Query("my", pattern="^(my|by_me|team|all)$"),
    project_id: Optional[str] = None,
    assignee: Optional[str] = None,
    completed_limit: int = Query(30, ge=0, le=2000),
    user: dict = Depends(get_current_user),
):
    """Fast task feed returning all open tasks + recent completed tasks + server-computed status counts."""
    base_query = await _build_task_query(filter, None, project_id, assignee, user)
    top_level_filter = _TOP_LEVEL_FILTER

    # 1. Server-side $group count for top-level tasks (~50ms vs transferring 3k docs)
    top_match = {"$and": [base_query, top_level_filter]}
    counts_coro = db.tasks.aggregate([
        {"$match": top_match},
        {"$group": {"_id": "$status", "count": {"$sum": 1}}},
    ]).to_list(20)

    # 2. All active/open tasks using positive $in status filter for index efficiency
    open_query = {**base_query, "status": {"$in": _OPEN_STATUSES}}
    open_coro = db.tasks.find(open_query, _LIST_PROJECTION).sort("created_at", -1).to_list(2000)

    # 3. Recent completed tasks (top-level first for fast preview)
    completed_query = {"$and": [base_query, {"status": "completed"}, top_level_filter]}
    completed_coro = (
        db.tasks.find(completed_query, _LIST_PROJECTION).sort([("completed_at", -1), ("created_at", -1)]).limit(completed_limit).to_list(completed_limit)
        if completed_limit > 0 else asyncio.sleep(0, result=[])
    )

    count_rows, open_docs, completed_docs = await asyncio.gather(counts_coro, open_coro, completed_coro)

    counts = {s: 0 for s in VALID_STATUSES}
    for row in count_rows:
        st = row.get("_id")
        if st in counts:
            counts[st] = int(row.get("count", 0))

    open_top_ids = {d.get("id") for d in open_docs if not d.get("parent_task_id")}
    # Keep top-level open tasks + orphan open subtasks whose parent is NOT open in view AND NOT completed/rejected
    open_visible = await _filter_visible_top_or_orphan_subtasks(open_docs, open_top_ids)

    # Keep counts synchronized with visible orphan subtasks so badge counts match the rendered list
    for d in open_visible:
        if d.get("parent_task_id"):
            st = d.get("status")
            if st in counts:
                counts[st] += 1
    counts["all"] = sum(counts.values())

    combined = open_visible + completed_docs
    enriched = await _batch_enrich_tasks(combined)
    return {
        "tasks": enriched,
        "counts": counts,
        "total_completed": counts.get("completed", 0),
        "has_more_completed": counts.get("completed", 0) > len(completed_docs),
    }


@router.get("")
async def list_tasks(
    filter: str = Query("my", pattern="^(my|by_me|team|all)$"),
    status: Optional[str] = None,
    exclude_status: Optional[str] = None,
    project_id: Optional[str] = None,
    assignee: Optional[str] = None,
    include_subtasks: bool = False,
    parent_task_id: Optional[str] = None,
    limit: int = Query(2000, ge=1, le=5000),
    user: dict = Depends(get_current_user),
):
    query = await _build_task_query(filter, status, project_id, assignee, user)
    if exclude_status and not status:
        query["status"] = {"$ne": exclude_status}

    if parent_task_id:
        query["parent_task_id"] = parent_task_id
        docs = await db.tasks.find(query, _LIST_PROJECTION).sort("created_at", -1).to_list(limit)
    elif include_subtasks:
        docs = await db.tasks.find(query, _LIST_PROJECTION).sort("created_at", -1).to_list(limit)
    elif status == "completed":
        completed_q = {"$and": [query, _TOP_LEVEL_FILTER]}
        docs = await db.tasks.find(completed_q, _LIST_PROJECTION).sort([("completed_at", -1), ("created_at", -1)]).to_list(limit)
    else:
        all_docs = await db.tasks.find(query, _LIST_PROJECTION).sort("created_at", -1).to_list(limit)
        top_ids = {d.get("id") for d in all_docs if not d.get("parent_task_id")}
        docs = await _filter_visible_top_or_orphan_subtasks(all_docs, top_ids)

    return await _batch_enrich_tasks(docs)


@router.get("/today")
async def list_todays_tasks(user: dict = Depends(get_current_user)):
    """Return the current user's tasks organised for the dashboard.

    Buckets returned:
      - today:      due within today's UTC range
      - this_week:  due after today but within this ISO week (Mon–Sun)
      - overdue:    due < today AND not completed
    """
    self_ids = await _user_id_aliases(user)
    ist = timezone(timedelta(hours=5, minutes=30))
    today = datetime.now(ist).date()
    today_str = today.isoformat()
    tomorrow = today + timedelta(days=1)
    tomorrow_str = tomorrow.isoformat()

    # This week — from tomorrow's start through Sunday's end in IST
    weekday = today.weekday()  # Mon=0
    days_left = 6 - weekday
    week_end = today + timedelta(days=days_left)
    end_week_str = week_end.isoformat() + "T23:59:59"

    base_filter = {
        "assigned_to": {"$in": self_ids},
        "_source_collection": {"$nin": ["task_comments", "milestones"]},
    }
    due_today, this_week, overdue = await asyncio.gather(
        db.tasks.find({
            **base_filter,
            "due_date": {"$gte": today_str, "$lt": tomorrow_str},
        }).sort("priority", -1).to_list(500),
        db.tasks.find({
            **base_filter,
            "status": {"$ne": "completed"},
            "due_date": {"$gte": tomorrow_str, "$lte": end_week_str},
        }).sort("due_date", 1).to_list(500),
        db.tasks.find({
            **base_filter,
            "due_date": {"$lt": today_str, "$gt": ""},
            "status": {"$nin": ["completed", "done", "rejected", "pending_approval", "cancelled"]},
        }).sort("due_date", 1).to_list(500),
    )

    due_today = [d for d in due_today if not (d.get("parent_task_id") and d.get("status") in ("completed", "done"))]
    top_ids = {d.get("id") for d in (due_today + this_week + overdue) if not d.get("parent_task_id")}
    due_today, this_week, overdue = await asyncio.gather(
        _filter_visible_top_or_orphan_subtasks(due_today, top_ids),
        _filter_visible_top_or_orphan_subtasks(this_week, top_ids),
        _filter_visible_top_or_orphan_subtasks(overdue, top_ids),
    )

    all_tasks = due_today + this_week + overdue
    enriched = await _batch_enrich_tasks(all_tasks)
    l_today = len(due_today)
    l_week = len(this_week)

    return {
        "today":     enriched[:l_today],
        "this_week": enriched[l_today:l_today + l_week],
        "overdue":   enriched[l_today + l_week:],
    }


@router.get("/{task_id}")
async def get_task(task_id: str, user: dict = Depends(get_current_user)):
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    uid = _current_user_id(user)
    self_ids = await _user_id_aliases(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    if not is_admin:
        managed = await get_managed_user_ids(uid)
        allowed = set(self_ids + managed)
        if t.get("assigned_to") not in allowed and t.get("assigned_by") not in allowed:
            raise HTTPException(status_code=403, detail="Access denied.")
    return await _enrich_task(t)


@router.patch("/{task_id}")
async def update_task(task_id: str, data: TaskUpdate, user: dict = Depends(get_current_user)):
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")

    uid = _current_user_id(user)
    self_ids = await _user_id_aliases(user)
    is_admin = user.get("role") in ("admin", "super_admin")

    # Authorize task edit: must be admin, task creator, assignee, or manager of assignee/creator
    if not is_admin:
        managed = await get_managed_user_ids(uid)
        allowed = set(self_ids + managed)
        if t.get("assigned_to") not in allowed and t.get("assigned_by") not in allowed:
            raise HTTPException(status_code=403, detail="Access denied.")

    # Any authorized task editor (creator/assignee/manager/admin) can reassign to anyone valid.
    updates: dict = {}
    for field in ("title", "description", "priority", "due_date", "project_id", "tags", "gdrive_link", "attachments", "assigned_to"):
        v = getattr(data, field)
        if v is not None:
            updates[field] = v

    now_iso = datetime.now(timezone.utc).isoformat()
    if data.status is not None:
        if data.status not in VALID_STATUSES:
            raise HTTPException(status_code=400, detail=f"Invalid status: {data.status}")
        updates["status"] = data.status
        if data.status != t.get("status"):
            updates["status_updated_at"] = now_iso
            history = list(t.get("status_history") or [])
            history.append({"status": data.status, "at": now_iso, "by": uid})
            updates["status_history"] = history
            if data.status == "in_progress":
                updates["in_progress_at"] = now_iso
            elif data.status == "pending_approval":
                updates["pending_approval_at"] = now_iso
            elif data.status == "rejected":
                updates["rejected_at"] = now_iso
        # stamp completed_at when moving to completed
        if data.status == "completed" and t.get("status") != "completed":
            updates["completed_at"] = now_iso
        elif data.status != "completed":
            updates["completed_at"] = None

    if data.priority is not None and data.priority not in VALID_PRIORITIES:
        raise HTTPException(status_code=400, detail=f"Invalid priority: {data.priority}")

    if data.assigned_to is not None:
        if data.assigned_to and not await _user_exists(data.assigned_to):
            raise HTTPException(status_code=404, detail="Assignee not found")
        updates["assigned_to"] = data.assigned_to
        if data.assigned_to and data.assigned_to != t.get("assigned_to"):
            updates["assigned_at"] = now_iso
        # Notify the new assignee
        if data.assigned_to and data.assigned_to != t.get("assigned_to"):
            await create_notification(
                user_id=data.assigned_to,
                type_="task_reassigned",
                title=f"Task reassigned: {t.get('title')}",
                message=f"Reassigned by {user.get('name') or user.get('email','')}",
                task_id=task_id,
                actor_id=uid,
            )

    # Track whether we need to fire WhatsApp for reassignment / due-date change
    old_assignee = t.get("assigned_to")
    old_due_date = t.get("due_date")

    if updates:
        await db.tasks.update_one({"id": task_id}, {"$set": updates})
        if data.status == "completed":
            await _cascade_complete_subtasks(task_id, now_iso, uid)
        t = await db.tasks.find_one({"id": task_id})

    # Fire WhatsApp on reassignment (new assignee)
    if data.assigned_to is not None and data.assigned_to and data.assigned_to != old_assignee:
        await _notify_task_whatsapp(t, "task_reassigned", uid)

    # Fire WhatsApp on due_date change (only if the task was NOT just reassigned —
    # otherwise the reassign notification already carries the new due_date)
    elif data.due_date is not None and data.due_date != old_due_date and t.get("assigned_to"):
        await _notify_task_whatsapp(t, "task_due_date_updated", uid)
        # In-app notification too
        await create_notification(
            user_id=t.get("assigned_to"),
            type_="task_due_date_updated",
            title=f"Task due date updated: {t.get('title')}",
            message=f"New due date: {data.due_date or 'no deadline'}",
            task_id=task_id,
            actor_id=uid,
        )

    return await _enrich_task(t)


@router.delete("/{task_id}")
async def delete_task(task_id: str, user: dict = Depends(get_current_user)):
    """Delete a task.

    Authorization: only the task **creator** (`assigned_by`), a manager of the assignee,
    or an admin may delete.
    """
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")

    uid = _current_user_id(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    is_creator = (uid == t.get("assigned_by"))
    is_assignee_mgr = await can_manage_user(user, t.get("assigned_to") or "")
    if not is_admin and not is_creator and not is_assignee_mgr:
        raise HTTPException(
            status_code=403,
            detail="Access denied.",
        )

    # Cascade delete sub-tasks & comments
    await db.tasks.delete_many({"parent_task_id": task_id})
    await db.task_comments.delete_many({"task_id": task_id})
    await db.tasks.delete_one({"id": task_id})
    return {"ok": True}


# ── Sub-tasks ─────────────────────────────────────────────────────────────────
@router.get("/{task_id}/subtasks")
async def list_subtasks(task_id: str, user: dict = Depends(get_current_user)):
    """List all direct sub-tasks of a parent task."""
    parent = await db.tasks.find_one({"id": task_id}, {"_id": 0, "id": 1})
    if not parent:
        raise HTTPException(status_code=404, detail="Task not found")
    docs = await db.tasks.find({"parent_task_id": task_id}, {"_id": 0}).sort("created_at", 1).to_list(500)
    return await _batch_enrich_tasks(docs)


# ── Approval flow ─────────────────────────────────────────────────────────────
@router.post("/{task_id}/submit")
async def submit_task(task_id: str, user: dict = Depends(get_current_user)):
    """Assignee submits a task for approval by the assigner. status -> pending_approval."""
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    self_ids = await _user_id_aliases(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    if t.get("assigned_to") not in self_ids and not is_admin:
        raise HTTPException(status_code=403, detail="Only the assignee can submit this task")
    now_iso = datetime.now(timezone.utc).isoformat()
    uid = _current_user_id(user)
    history = list(t.get("status_history") or [])
    history.append({"status": "pending_approval", "at": now_iso, "by": uid})
    await db.tasks.update_one(
        {"id": task_id},
        {"$set": {
            "status": "pending_approval",
            "pending_approval_at": now_iso,
            "status_updated_at": now_iso,
            "status_history": history,
        }},
    )
    t = await db.tasks.find_one({"id": task_id})
    # Notify the assigner that the task is ready for approval
    await create_notification(
        user_id=t.get("assigned_by") or "",
        type_="task_submitted",
        title=f"Ready for approval: {t.get('title')}",
        message="Please review and approve/reject.",
        task_id=task_id,
        actor_id=_current_user_id(user),
    )
    return await _enrich_task(t)


@router.post("/{task_id}/approve")
async def approve_task(task_id: str, user: dict = Depends(get_current_user)):
    """Assigner or admin approves — status -> completed with completed_at stamp."""
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    self_ids = await _user_id_aliases(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    if not is_admin and t.get("assigned_by") not in self_ids:
        raise HTTPException(status_code=403, detail="Only the assigner or an admin can approve")
    now_iso = datetime.now(timezone.utc).isoformat()
    uid = _current_user_id(user)
    history = list(t.get("status_history") or [])
    history.append({"status": "completed", "at": now_iso, "by": uid})
    await db.tasks.update_one(
        {"id": task_id},
        {"$set": {
            "status": "completed",
            "completed_at": now_iso,
            "status_updated_at": now_iso,
            "status_history": history,
            "rejection_reason": None,
        }},
    )
    await _cascade_complete_subtasks(task_id, now_iso, uid)
    t = await db.tasks.find_one({"id": task_id})
    await create_notification(
        user_id=t.get("assigned_to") or "",
        type_="task_approved",
        title=f"Approved: {t.get('title')}",
        task_id=task_id,
        actor_id=_current_user_id(user),
    )
    return await _enrich_task(t)


@router.post("/{task_id}/reject")
async def reject_task(task_id: str, payload: RejectPayload, user: dict = Depends(get_current_user)):
    """Assigner or admin rejects — status -> rejected with reason."""
    t = await db.tasks.find_one({"id": task_id})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    self_ids = await _user_id_aliases(user)
    is_admin = user.get("role") in ("admin", "super_admin")
    if not is_admin and t.get("assigned_by") not in self_ids:
        raise HTTPException(status_code=403, detail="Only the assigner or an admin can reject")
    now_iso = datetime.now(timezone.utc).isoformat()
    uid = _current_user_id(user)
    history = list(t.get("status_history") or [])
    history.append({"status": "rejected", "at": now_iso, "by": uid})
    await db.tasks.update_one(
        {"id": task_id},
        {"$set": {
            "status": "rejected",
            "rejected_at": now_iso,
            "status_updated_at": now_iso,
            "status_history": history,
            "rejection_reason": payload.reason or "",
            "completed_at": None,
        }},
    )
    t = await db.tasks.find_one({"id": task_id})
    await create_notification(
        user_id=t.get("assigned_to") or "",
        type_="task_rejected",
        title=f"Rejected: {t.get('title')}",
        message=payload.reason or "",
        task_id=task_id,
        actor_id=_current_user_id(user),
    )
    return await _enrich_task(t)


# ── Comments ──────────────────────────────────────────────────────────────────
@router.get("/{task_id}/comments")
async def list_comments(task_id: str, user: dict = Depends(get_current_user)):
    t = await db.tasks.find_one({"id": task_id}, {"_id": 0, "id": 1})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    docs = await db.task_comments.find({"task_id": task_id}).sort("created_at", 1).to_list(1000)
    for d in docs:
        d.pop("_id", None)
    return docs


@router.post("/{task_id}/comments")
async def add_comment(task_id: str, payload: CommentCreate, user: dict = Depends(get_current_user)):
    if not payload.message.strip():
        raise HTTPException(status_code=400, detail="Message is required")
    t = await db.tasks.find_one({"id": task_id}, {"_id": 0, "id": 1})
    if not t:
        raise HTTPException(status_code=404, detail="Task not found")
    uid = _current_user_id(user)
    display = await _find_user_display(uid)
    comment = {
        "id": str(uuid.uuid4()),
        "task_id": task_id,
        "user_id": uid,
        "user_name": display["name"] or user.get("email", ""),
        "message": payload.message.strip(),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.task_comments.insert_one(comment)
    comment.pop("_id", None)
    # Notify all participants (assignee + assigner) except the author
    t = await db.tasks.find_one({"id": task_id}, {"_id": 0, "assigned_to": 1, "assigned_by": 1, "title": 1})
    recipients = set(filter(None, [t.get("assigned_to"), t.get("assigned_by")]))
    recipients.discard(uid)
    for r in recipients:
        await create_notification(
            user_id=r,
            type_="task_comment",
            title=f"New comment on: {t.get('title')}",
            message=payload.message.strip()[:120],
            task_id=task_id,
            actor_id=uid,
        )
    return comment
