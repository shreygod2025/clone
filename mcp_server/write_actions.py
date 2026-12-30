"""Validated CRM write action planners for two-step human-confirmed writes."""
from __future__ import annotations

from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

from crm_client import CRMClient
from security import parse_date_yyyy_mm_dd, redact_secrets, validate_admin_get_path

SUPPORTED_WRITE_ACTIONS = (
    "add_note",
    "schedule_followup",
    "schedule_meeting",
    "update_stage",
    "complete_followup",
    "log_call",
    "raise_ticket",
    "create_task",
    "delete_task",
    "admin_api_write",
)

_BLOCKED_ADMIN_WRITE_PREFIXES = (
    "/admin/api-keys",
    "/admin/service-api-keys",
    "/admin/db-backup",
    "/admin/data-export",
    "/admin/external-mongo",
    "/auth",
    "/users",
    "/team-users",
    "/roles",
    "/center-users",
    "/gmail",
    "/oauth",
)


def _require_non_empty(value: str | None, field_name: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned:
        raise ToolError(f"{field_name} is required for this write action.")
    return cleaned


def _format_ist_timestamp(date_ist: str, time_ist: str, default_time: str = "10:00") -> str:
    t = (time_ist or "").strip() or default_time
    if len(t) == 5:
        return f"{date_ist}T{t}:00+05:30"
    return f"{date_ist}T{t}+05:30"


async def _fetch_target_summary(crm: CRMClient, crm_type: str, record_id: str) -> dict[str, Any]:
    rid = _require_non_empty(record_id, "record_id")
    if crm_type == "school":
        doc = await crm.get_json(f"/schools/inquiry/{rid}", not_found_message="School not found")
        return {
            "id": doc.get("id") or rid,
            "name": doc.get("school_name") or doc.get("contact_name") or "",
            "current_stage": doc.get("status") or "",
            "current_followup": doc.get("followup_date") or "",
            "current_meeting": f"{doc.get('meeting_date') or ''} {doc.get('meeting_time') or ''}".strip(),
        }
    if crm_type == "b2b":
        resp = await crm.get_json(f"/b2b-crm/leads/{rid}", not_found_message="B2B lead not found")
        lead = (resp or {}).get("lead") or {}
        return {
            "id": lead.get("id") or rid,
            "name": lead.get("school_name") or lead.get("name") or "",
            "current_stage": lead.get("status") or "",
            "current_followup": lead.get("next_followup_at") or "",
            "current_meeting": lead.get("scheduled_demo_at") or "",
        }
    if crm_type == "student":
        doc = await crm.get_json(f"/students/inquiry/{rid}", not_found_message="Student not found")
        return {
            "id": doc.get("id") or rid,
            "name": doc.get("name") or "",
            "current_stage": doc.get("status") or "",
            "current_followup": doc.get("followup_date") or "",
            "current_meeting": f"{doc.get('demo_date') or ''} {doc.get('demo_time') or ''}".strip(),
        }
    if crm_type == "franchise":
        resp = await crm.get_json(f"/franchise-crm/leads/{rid}", not_found_message="Franchise lead not found")
        lead = (resp or {}).get("lead") or {}
        return {
            "id": lead.get("id") or rid,
            "name": lead.get("name") or "",
            "current_stage": lead.get("status") or "",
            "current_followup": lead.get("next_followup_at") or "",
            "current_meeting": lead.get("scheduled_demo_at") or "",
        }
    raise ToolError(f"Unsupported crm_type '{crm_type}' for action.")


async def build_write_plan(
    *,
    crm: CRMClient,
    action: str,
    crm_type: str,
    record_id: str,
    text: str = "",
    date_ist: str = "",
    time_ist: str = "",
    mode: str = "online",
    link_or_address: str = "",
    status: str = "",
    lost_reason: str = "",
    call_status: str = "",
    subject: str = "",
    priority: str = "medium",
    assigned_to: str = "",
    endpoint_path: str = "",
    http_method: str = "",
    body_json: dict[str, Any] | None = None,
    requested_by_user_id: str = "",
) -> tuple[str, str, dict[str, Any] | None, dict[str, Any]]:
    """Validate inputs, fetch existing record preview, and build (method, endpoint, body, preview)."""
    act = (action or "").strip()
    ctype = (crm_type or "").strip().lower()
    if act not in SUPPORTED_WRITE_ACTIONS:
        raise ToolError(f"Unsupported action '{act}'. Allowed: {', '.join(SUPPORTED_WRITE_ACTIONS)}")

    if act == "admin_api_write":
        clean_path = validate_admin_get_path(endpoint_path)
        if any(clean_path == p or clean_path.startswith(f"{p}/") for p in _BLOCKED_ADMIN_WRITE_PREFIXES):
            raise ToolError(f"Write access to '{clean_path}' is blocked for security.")
        method_up = (http_method or "POST").strip().upper()
        if method_up not in ("POST", "PATCH", "PUT", "DELETE"):
            raise ToolError("http_method for admin_api_write must be POST, PATCH, PUT, or DELETE.")
        if method_up != "DELETE" and not isinstance(body_json, dict):
            raise ToolError("body_json (JSON object) is required for POST/PATCH/PUT in admin_api_write.")
        body = dict(body_json) if isinstance(body_json, dict) else None
        preview = {
            "action": act,
            "crm_type": ctype or "admin",
            "method": method_up,
            "endpoint": clean_path,
            "changes": redact_secrets(body) if body is not None else {},
        }
        return method_up, clean_path, body, preview

    if act == "delete_task":
        raw_id = _require_non_empty(record_id, "record_id")
        target_task: dict[str, Any] | None = None
        if raw_id.upper().startswith("TSK-"):
            all_tasks = await crm.get_json("/tasks", params={"filter": "all"})
            rows = all_tasks if isinstance(all_tasks, list) else (all_tasks or {}).get("tasks", [])
            want_code = raw_id.strip().upper()
            for t in rows:
                if isinstance(t, dict) and str(t.get("code") or "").strip().upper() == want_code:
                    target_task = t
                    break
        else:
            target_task = await crm.get_json(f"/tasks/{raw_id}", not_found_message="Task not found")
        if not target_task or not target_task.get("id"):
            raise ToolError(f"Task '{raw_id}' not found.")
        tid = str(target_task["id"]).strip()
        endpoint = f"/tasks/{tid}"
        preview = {
            "action": act,
            "crm_type": "task",
            "method": "DELETE",
            "endpoint": endpoint,
            "target": {
                "id": tid,
                "code": target_task.get("code") or "",
                "title": target_task.get("title") or "",
                "assigned_to_name": target_task.get("assigned_to_name") or "",
                "status": target_task.get("status") or "",
            },
        }
        return "DELETE", endpoint, None, preview

    if act == "create_task":
        from rbac import _match_team_user

        title = _require_non_empty(subject or text, "subject")
        assignee_query = _require_non_empty(assigned_to, "assigned_to")
        users_raw = await crm.get_json("/team-users")
        users_list = users_raw if isinstance(users_raw, list) else (users_raw or {}).get("users", [])
        matched_user, match_err = _match_team_user(assignee_query, users_list)
        if not matched_user or not matched_user.get("id"):
            raise ToolError(match_err or f"Assignee '{assignee_query}' not found in /team-users.")
        assignee_id = str(matched_user["id"]).strip()
        assignee_name = str(matched_user.get("name") or matched_user.get("email") or assignee_id).strip()
        due = parse_date_yyyy_mm_dd(date_ist) if date_ist else None
        body: dict[str, Any] = {
            "title": title,
            "description": (text or "").strip(),
            "assigned_to": assignee_id,
            "priority": (priority or "medium").strip().lower(),
            "status": "pending",
        }
        if (record_id or "").strip():
            body["project_id"] = record_id.strip()
        if due:
            body["due_date"] = due
        if (requested_by_user_id or "").strip():
            body["requested_by"] = requested_by_user_id.strip()
        preview = {
            "action": act,
            "crm_type": "task",
            "method": "POST",
            "endpoint": "/tasks",
            "changes": {**body, "assigned_to_name": assignee_name},
        }
        return "POST", "/tasks", body, preview

    summary = await _fetch_target_summary(crm, ctype, record_id)
    rid = summary["id"]

    if act == "add_note":
        note_text = _require_non_empty(text, "text")
        endpoints = {
            "school": ("POST", f"/schools/comment/{rid}", {"text": note_text}),
            "b2b": ("POST", f"/b2b-crm/leads/{rid}/comments", {"text": note_text}),
            "student": ("POST", f"/students/comment/{rid}", {"text": note_text}),
            "franchise": ("POST", f"/franchise-crm/leads/{rid}/comments", {"text": note_text}),
        }
        method, endpoint, body = endpoints[ctype]

    elif act == "schedule_followup":
        d_ist = parse_date_yyyy_mm_dd(_require_non_empty(date_ist, "date_ist"))
        fu_notes = (text or "").strip() or f"Follow-up scheduled for {d_ist}"
        if ctype == "school":
            method, endpoint = "PATCH", f"/schools/inquiry/{rid}"
            body = {
                "followup_date": d_ist,
                "followup_time": (time_ist or "").strip() or None,
                "followup_comment": fu_notes,
                "followup_status": "scheduled",
            }
            body = {k: v for k, v in body.items() if v is not None}
        elif ctype == "student":
            method, endpoint = "PATCH", f"/students/inquiry/{rid}"
            body = {"followup_date": d_ist, "notes": fu_notes}
        elif ctype in ("b2b", "franchise"):
            prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
            method, endpoint = "POST", f"{prefix}/leads/{rid}/schedule-followup"
            body = {
                "next_followup_at": _format_ist_timestamp(d_ist, time_ist, "10:00"),
                "followup_notes": fu_notes,
            }
        else:
            raise ToolError(f"Unsupported crm_type '{ctype}' for schedule_followup.")

    elif act == "schedule_meeting":
        d_ist = parse_date_yyyy_mm_dd(_require_non_empty(date_ist, "date_ist"))
        t_ist = (time_ist or "").strip() or "11:00"
        m_norm = "online" if (mode or "").strip().lower() in ("online", "online_meet", "virtual") else "offline"
        if ctype == "school":
            method, endpoint = "PATCH", f"/schools/inquiry/{rid}"
            body = {
                "meeting_date": d_ist,
                "meeting_time": t_ist,
                "meeting_type": m_norm,
                "meeting_mode": m_norm,
                "demo_status": "scheduled",
            }
            if m_norm == "online" and link_or_address:
                body["meeting_link"] = link_or_address.strip()
            elif m_norm == "offline" and link_or_address:
                body["meeting_address"] = link_or_address.strip()
            if text:
                body["notes"] = text.strip()
        elif ctype == "student":
            method, endpoint = "PATCH", f"/students/inquiry/{rid}"
            body = {"demo_date": d_ist, "demo_time": t_ist}
            if text:
                body["notes"] = text.strip()
        elif ctype in ("b2b", "franchise"):
            prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
            offline_type = "in_person_school" if ctype == "b2b" else "in_person_center"
            method, endpoint = "POST", f"{prefix}/leads/{rid}/schedule-demo"
            body = {
                "scheduled_demo_at": _format_ist_timestamp(d_ist, t_ist, "11:00"),
                "demo_type": "online_meet" if m_norm == "online" else offline_type,
                "demo_link": (link_or_address or "").strip(),
                "demo_notes": (text or "").strip(),
            }
        else:
            raise ToolError(f"Unsupported crm_type '{ctype}' for schedule_meeting.")

    elif act == "update_stage":
        new_status = _require_non_empty(status, "status")
        if ctype == "school":
            method, endpoint = "PATCH", f"/schools/inquiry/{rid}"
            body = {"status": new_status}
            if text:
                body["notes"] = text.strip()
            if lost_reason:
                body["lost_reason"] = lost_reason.strip()
        elif ctype == "student":
            method, endpoint = "PATCH", f"/students/inquiry/{rid}"
            body = {"status": new_status}
            if text:
                body["notes"] = text.strip()
        elif ctype in ("b2b", "franchise"):
            prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
            method, endpoint = "PATCH", f"{prefix}/leads/{rid}/status"
            body = {"status": new_status, "notes": (text or "").strip()}
            if lost_reason:
                body["lost_reason"] = lost_reason.strip()
        else:
            raise ToolError(f"Unsupported crm_type '{ctype}' for update_stage.")

    elif act == "complete_followup":
        note_text = _require_non_empty(text, "text")
        if ctype == "school":
            method, endpoint = "PATCH", f"/schools/inquiry/{rid}"
            body = {"followup_status": "completed", "followup_comment": note_text}
        elif ctype in ("b2b", "franchise"):
            prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
            method, endpoint = "POST", f"{prefix}/leads/{rid}/complete-followup"
            body = {"notes": note_text, "status": "completed"}
        else:
            raise ToolError(f"Unsupported crm_type '{ctype}' for complete_followup.")

    elif act == "log_call":
        c_status = _require_non_empty(call_status, "call_status")
        c_notes = _require_non_empty(text, "text")
        if ctype not in ("b2b", "franchise"):
            raise ToolError("log_call supports crm_type 'b2b' or 'franchise' (use add_note for schools/students).")
        prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
        method, endpoint = "POST", f"{prefix}/leads/{rid}/log-call"
        body = {"call_status": c_status, "call_notes": c_notes}

    elif act == "raise_ticket":
        subj = _require_non_empty(subject, "subject")
        desc = _require_non_empty(text, "text")
        prio = (priority or "medium").strip().lower()
        if ctype == "school":
            method, endpoint = "POST", f"/schools/{rid}/raise-ticket"
            body = {"subject": subj, "description": desc, "priority": prio}
        elif ctype in ("b2b", "franchise"):
            prefix = "/b2b-crm" if ctype == "b2b" else "/franchise-crm"
            method, endpoint = "POST", f"{prefix}/leads/{rid}/ticket"
            body = {"subject": subj, "description": desc, "priority": prio}
        else:
            raise ToolError("raise_ticket supports crm_type 'school', 'b2b', or 'franchise'.")

    else:
        raise ToolError(f"Unsupported action '{act}'.")

    preview = {
        "action": act,
        "crm_type": ctype,
        "target": summary,
        "method": method,
        "endpoint": endpoint,
        "changes": body,
    }
    return method, endpoint, body, preview
