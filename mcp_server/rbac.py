"""RBAC permission verification against OLL Admin Panel /team-users and /roles APIs."""
from __future__ import annotations

import asyncio
import re
from typing import Any

from crm_client import CRMClient
from security import redact_secrets

_INACTIVE_STATUSES = frozenset({"inactive", "disabled", "deactivated", "archived", "terminated", "past"})

# Tasks & Projects ("My Space") have no Role checkbox in AdminUsers.jsx;
# any active, non-read-only team user can access and create tasks.
UNIVERSAL_TEAM_DOMAINS = frozenset({"task", "tasks", "project", "projects"})

# Maps CRM / MCP domains and actions to backend permission keys (any match grants access).
DOMAIN_PERMISSION_MAP: dict[str, tuple[str, ...]] = {
    "school": ("schools",),
    "schools": ("schools",),
    "proposal": ("schools",),
    "proposals": ("schools",),
    "b2b": ("b2b_crm", "schools"),
    "b2b_crm": ("b2b_crm", "schools"),
    "student": ("students",),
    "students": ("students",),
    "future_skills": ("future_skills", "students"),
    "franchise": ("franchise_crm", "schools"),
    "franchise_crm": ("franchise_crm", "schools"),
    "edupreneur": ("edupreneur_crm", "growth_partners"),
    "edupreneur_crm": ("edupreneur_crm", "growth_partners"),
    "growth_partners": ("growth_partners",),
    "educator": ("educators",),
    "educators": ("educators",),
    "support": ("support",),
    "ticket": ("support",),
    "tickets": ("support",),
    "field": ("field_reports", "field_reports_admin"),
    "field_report": ("field_reports", "field_reports_admin"),
    "field_reports": ("field_reports", "field_reports_admin"),
    "field_visits": ("field_reports", "field_reports_admin"),
    "expense": ("expenses",),
    "expenses": ("expenses",),
    "order": ("orders", "payments", "expenses", "accounts"),
    "orders": ("orders", "payments", "expenses", "accounts"),
    "payment": ("orders", "payments", "expenses", "accounts"),
    "payments": ("orders", "payments", "expenses", "accounts"),
    "dashboard": ("dashboard",),
    "reports": ("reports",),
    "data_center": ("data_center",),
    "central_database": ("central_database",),
    "competitions": ("competitions",),
    "techfest": ("competitions",),
    "blogs": ("blogs",),
    "requirements": ("requirements",),
    "team_applications": ("team_applications",),
    "user": ("users",),
    "users": ("users",),
    "team": ("users",),
    "role": ("users",),
    "roles": ("users",),
    "telecalling": ("telecalling", "schools", "franchise_crm"),
    "setting": ("settings",),
    "settings": ("settings",),
    "center": ("centers",),
    "centers": ("centers",),
}


def _digits_tail(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    return digits[-10:] if len(digits) >= 10 else digits


def _is_active_user(user_doc: dict[str, Any]) -> bool:
    if user_doc.get("is_active") is False:
        return False
    status = str(user_doc.get("status") or "").strip().lower()
    if status in _INACTIVE_STATUSES:
        return False
    if str(user_doc.get("leaving_date") or "").strip():
        return False
    return True


def _resolve_role_doc(user_doc: dict[str, Any], roles: list[dict[str, Any]]) -> dict[str, Any] | None:
    role_id = str(user_doc.get("role_id") or "").strip()
    if role_id:
        for role in roles:
            if str(role.get("id") or "").strip() == role_id:
                return role
    role_name = str(user_doc.get("role_name") or user_doc.get("role") or "").strip().lower()
    if role_name:
        for role in roles:
            if str(role.get("name") or "").strip().lower() == role_name:
                return role
    return None


def _has_permission(effective_perms: list[str], grants_full_access: bool, perm: str) -> bool:
    if grants_full_access:
        return True
    target = (perm or "").strip()
    if not target:
        return True
    prefix = f"{target}."
    return any(isinstance(p, str) and (p == target or p.startswith(prefix)) for p in effective_perms)


def _match_team_user(person: str, users: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, str]:
    query = (person or "").strip()
    if not query:
        return None, "No requesting person identifier provided."

    q_lower = query.lower()
    q_phone = _digits_tail(query)

    # 1. Exact id, email, username, or 10-digit phone match
    for u in users:
        uid = str(u.get("id") or "").strip()
        email = str(u.get("email") or "").strip().lower()
        uname = str(u.get("username") or "").strip().lower()
        uphone = _digits_tail(str(u.get("phone") or ""))
        if uid and query == uid:
            return u, ""
        if email and q_lower == email:
            return u, ""
        if uname and q_lower == uname:
            return u, ""
        if q_phone and len(q_phone) == 10 and uphone == q_phone:
            return u, ""

    # 2. Exact name match
    exact_name_matches = [
        u for u in users
        if str(u.get("name") or u.get("full_name") or "").strip().lower() == q_lower
    ]
    if len(exact_name_matches) == 1:
        return exact_name_matches[0], ""
    if len(exact_name_matches) > 1:
        return None, f"Multiple team users match name '{query}'. Ask for their email or phone."

    # 3. Unique substring match on name/email
    partial = [
        u for u in users
        if q_lower in str(u.get("name") or u.get("full_name") or "").strip().lower()
        or q_lower in str(u.get("email") or "").strip().lower()
    ]
    if len(partial) == 1:
        return partial[0], ""
    if len(partial) > 1:
        names = ", ".join(str(u.get("name") or u.get("email") or "") for u in partial[:5])
        return None, f"Ambiguous user '{query}' (matched: {names}). Ask for exact email or phone."

    return None, f"No team user found matching '{query}'."


async def verify_person_access(
    crm: CRMClient,
    person: str,
    *,
    domain: str = "",
    action_type: str = "write",
    required_permission: str = "",
) -> dict[str, Any]:
    """Fetch /team-users and /roles live and check whether `person` may perform the requested operation."""
    users_raw, roles_raw = await asyncio.gather(
        crm.get_json("/team-users"),
        crm.get_json("/roles"),
    )
    users = users_raw if isinstance(users_raw, list) else (users_raw or {}).get("users", [])
    roles = roles_raw if isinstance(roles_raw, list) else (roles_raw or {}).get("roles", [])

    user_doc, match_err = _match_team_user(person, users)
    if not user_doc:
        return {
            "allowed": False,
            "decision": "Access denied.",
            "reason": match_err,
            "person": person,
            "domain": domain,
            "action_type": action_type,
        }

    role_doc = _resolve_role_doc(user_doc, roles)
    merged_perms: list[str] = []
    for p in list(user_doc.get("permissions") or []) + list((role_doc or {}).get("permissions") or []):
        if isinstance(p, str) and p not in merged_perms:
            merged_perms.append(p)

    role_val = str(user_doc.get("role") or "").strip().lower()
    role_name_val = str((role_doc or {}).get("name") or user_doc.get("role_name") or "").strip().lower()
    grants_full_access = bool(
        user_doc.get("grants_full_access")
        or (role_doc or {}).get("grants_full_access")
        or role_val in ("admin", "super_admin", "superadmin")
        or role_name_val in ("admin", "super admin", "super_admin")
    )
    read_only = bool(user_doc.get("read_only") or user_doc.get("is_read_only") or role_name_val == "read-only admin")
    active = _is_active_user(user_doc)

    # Require an explicit domain or permission target so empty checks never grant blanket access.
    req_perms: tuple[str, ...] = ()
    is_universal_team_domain = False
    if (required_permission or "").strip():
        req_perms = (required_permission.strip(),)
    elif (domain or "").strip():
        dom_key = domain.strip().lower()
        if dom_key in UNIVERSAL_TEAM_DOMAINS:
            is_universal_team_domain = True
        else:
            req_perms = DOMAIN_PERMISSION_MAP.get(dom_key, (dom_key,))
    else:
        return {
            "allowed": False,
            "decision": "Access denied.",
            "reason": "domain or required_permission is required; empty area is denied.",
            "domain": domain,
            "action_type": action_type,
        }

    user_summary = redact_secrets(
        {
            "id": user_doc.get("id") or "",
            "name": user_doc.get("name") or user_doc.get("full_name") or "",
            "email": user_doc.get("email") or "",
            "phone": user_doc.get("phone") or "",
            "role": user_doc.get("role") or "",
            "role_name": (role_doc or {}).get("name") or user_doc.get("role_name") or "",
            "is_active": active,
            "read_only": read_only,
            "grants_full_access": grants_full_access,
            "permissions": merged_perms,
        }
    )

    if not active:
        return {
            "allowed": False,
            "decision": "Access denied.",
            "reason": "User account is inactive or deactivated.",
            "domain": domain,
            "action_type": action_type,
            "required_permissions": list(req_perms),
            "user": user_summary,
        }

    act = (action_type or "write").strip().lower()
    if act == "write" and read_only:
        return {
            "allowed": False,
            "decision": "Access denied.",
            "reason": "User account is read-only and cannot modify CRM records.",
            "domain": domain,
            "action_type": act,
            "required_permissions": list(req_perms),
            "user": user_summary,
        }

    # Sensitive admin-level modules require explicit users/settings permission or full admin access
    if dom_key := (domain or "").strip().lower():
        if dom_key in ("admin", "roles", "role", "users", "user") and not (
            grants_full_access or _has_permission(merged_perms, grants_full_access, "users")
        ):
            return {
                "allowed": False,
                "decision": "Access denied.",
                "reason": f"User lacks full admin or 'users' permission for '{dom_key}'.",
                "domain": domain,
                "action_type": act,
                "required_permissions": list(req_perms or ("users",)),
                "user": user_summary,
            }

    if req_perms and not any(_has_permission(merged_perms, grants_full_access, perm) for perm in req_perms):
        return {
            "allowed": False,
            "decision": "Access denied.",
            "reason": f"User does not hold required permission ({' or '.join(req_perms)}).",
            "domain": domain,
            "action_type": act,
            "required_permissions": list(req_perms),
            "user": user_summary,
        }

    return {
        "allowed": True,
        "decision": "allowed",
        "reason": "User has required role/permissions.",
        "domain": domain,
        "action_type": act,
        "required_permissions": list(req_perms),
        "user": user_summary,
    }
