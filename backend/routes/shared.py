"""
Shared dependencies for all route modules.
This module provides common database connections, authentication, and utilities.
"""
from fastapi import HTTPException, Depends, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv
from pathlib import Path
import os
import re
import jwt
import asyncio
import resend
from datetime import datetime, timezone

# Resolved lazily inside send_notification_email() to avoid circular import
# with server.py (which imports from this module at startup).
GMAIL_APP_PASSWORD = os.environ.get("GMAIL_APP_PASSWORD", "")

async def send_email_gmail(*_args, **_kwargs):  # pragma: no cover
    """Placeholder shim — the real implementation lives in server.py and is
    resolved lazily at call sites (see routes/techfest.py::_dispatch_email)."""
    return {"success": False, "error": "Gmail helper not loaded"}

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / '.env')

# Canonical MongoDB connection — shared single instance from db
from database import client, db
from blocked_accounts import is_account_blocked
mongo_url = str(client.topology_description) if hasattr(client, 'topology_description') else ""

# JWT Configuration
SECRET_KEY = os.environ.get('JWT_SECRET', 'oll-secret-key-change-in-production')
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 72

# Security
security = HTTPBearer()

# Common paths
UPLOAD_DIR = ROOT_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

INACTIVE_USER_STATUSES = {
    "inactive", "disabled", "deactivated", "archived",
    "terminated", "voluntary_exit", "past", "left",
}


def is_team_user_deactivated(team_user: dict) -> bool:
    """Determine if a team_user account is deactivated/revoked.

    Explicit ``is_active=True`` (set when an admin re-activates a user from
    Users & Roles) takes precedence over stale ``deactivated_at`` /
    ``access_revoked`` / ``status`` fields left behind by earlier toggles.
    """
    if not team_user:
        return True
    is_active_flag = team_user.get("is_active")
    if is_active_flag is False:
        return True
    if is_active_flag is True:
        return False
    status_val = str(team_user.get("status") or "").strip().lower()
    return bool(
        team_user.get("deactivated_at")
        or team_user.get("access_revoked") is True
        or status_val in INACTIVE_USER_STATUSES
    )


async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)) -> dict:
    """Decode JWT and return current user"""
    try:
        payload = jwt.decode(credentials.credentials, SECRET_KEY, algorithms=[ALGORITHM])
        email = payload.get("sub")
        role = payload.get("role", "admin")
        educator_id = payload.get("educator_id")
        user_id = payload.get("user_id")
        center_id = payload.get("center_id")
        center_name = payload.get("center_name")
        
        if email is None:
            raise HTTPException(status_code=401, detail="Invalid token")

        if await is_account_blocked(email=email, user_id=user_id, username=payload.get("username")):
            raise HTTPException(status_code=401, detail="Account is blocked")
        
        # Check if this is an educator login
        if role == "educator" and educator_id:
            educator = await db.educator_applications.find_one({"id": educator_id}, {"_id": 0})
            if educator:
                educator["role"] = "educator"
                educator["educator_id"] = educator_id
                return educator

        # Future Skills centre-owner login (scoped to a single fs centre)
        if role == "fs_center_owner" and center_id:
            fs_center = await db.centers.find_one(
                {"id": center_id}, {"_id": 0, "owner_password_hash": 0}
            )
            if fs_center and fs_center.get("is_active", True):
                return {
                    "id": fs_center["id"],
                    "email": email,
                    "name": fs_center.get("owner_name") or fs_center.get("name", "Centre Owner"),
                    "role": "fs_center_owner",
                    "center_id": fs_center["id"],
                    "center_name": fs_center.get("name", ""),
                }
            raise HTTPException(status_code=401, detail="Centre not accessible")
        
        # 🔒 Login is restricted to `team_users`. The legacy `admins` collection
        # is no longer consulted (audit 2026-07-28).
        team_user = await db.team_users.find_one({"email": email}, {"_id": 0, "password_hash": 0})
        if team_user:
            if is_team_user_deactivated(team_user):
                raise HTTPException(status_code=401, detail="Account is deactivated and access has been revoked")
            # Resolve effective role.
            # 1. Any user whose stored role is `admin` or `super_admin` → treat
            #    as "admin" for the purposes of every downstream gate. This makes
            #    role-based access simple and consistent across the codebase.
            # 2. Otherwise, if a role_id points at a Role document that grants
            #    full access, also promote to "admin" (existing behaviour).
            # 3. Fallback to the stored role or "team_member".
            stored_role = team_user.get("role") or "team_member"
            if stored_role == "past_member":
                stored_role = "team_member"
            effective_role = stored_role
            role_perms: list = []
            role_name = ""
            full_access = bool(team_user.get("grants_full_access"))
            is_ro = bool(team_user.get("read_only") or team_user.get("is_read_only"))
            if stored_role in ("admin", "super_admin"):
                effective_role = "admin"
            if team_user.get("role_id"):
                role_doc = await db.roles.find_one(
                    {"id": team_user["role_id"]},
                    {"_id": 0, "name": 1, "grants_full_access": 1, "is_active": 1, "permissions": 1, "read_only": 1, "is_read_only": 1},
                )
                if role_doc and role_doc.get("is_active", True):
                    role_name = role_doc.get("name") or ""
                    if role_doc.get("read_only") or role_doc.get("is_read_only"):
                        is_ro = True
                    if role_doc.get("grants_full_access") or role_name.strip().lower() in ("admin", "super admin", "super_admin", "read-only admin"):
                        full_access = True
                    if stored_role not in ("admin", "super_admin") and full_access:
                        effective_role = "admin"
                    role_perms = list(role_doc.get("permissions") or [])
            elif full_access and stored_role not in ("admin", "super_admin"):
                effective_role = "admin"
            team_user["role"] = effective_role
            team_user["role_name"] = role_name
            team_user["grants_full_access"] = full_access
            team_user["read_only"] = is_ro
            team_user["is_read_only"] = is_ro
            # Merge role-level permissions onto the user so every route +
            # /auth/me sees the effective permission set on each request.
            # Without this the sidebar and ProtectedRoute both fail to reflect
            # role assignments made after the user first logged in.
            merged_perms = list(dict.fromkeys((team_user.get("permissions") or []) + role_perms))
            team_user["permissions"] = merged_perms
            team_user["is_accountant"] = is_accountant_user(team_user)
            return team_user
        
        # Check center_users collection
        center_user = await db.center_users.find_one({"email": email}, {"_id": 0, "hashed_password": 0})
        if center_user:
            center_user["role"] = "center_user"
            return center_user
        
        # Check educator_applications for educator logins
        educator = await db.educator_applications.find_one({"email": email, "status": "onboarded"}, {"_id": 0})
        if educator:
            educator["role"] = "educator"
            educator["educator_id"] = educator["id"]
            return educator
        
        raise HTTPException(status_code=401, detail="User not found")
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

async def get_optional_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    """Get current user if token is valid, otherwise return None"""
    try:
        return await get_current_user(credentials)
    except HTTPException:
        return None

def require_role(*roles):
    """Dependency to require specific roles"""
    async def role_checker(user: dict = Depends(get_current_user)):
        if user.get("role") not in roles:
            raise HTTPException(status_code=403, detail=f"Requires one of roles: {roles}")
        return user
    return role_checker

def require_admin():
    """Shortcut for admin/super_admin role requirement"""
    return require_role("admin", "super_admin")


async def require_admin_user(user: dict = Depends(get_current_user)) -> dict:
    """FastAPI dependency requiring full admin access (admin/super_admin or grants_full_access role)."""
    if not has_full_admin_access(user):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


# ── RBAC & Data Isolation Helpers ─────────────────────────────────────────────

def is_read_only_user(user: dict = None) -> bool:
    """Return True if the authenticated user is a read-only viewer/bot."""
    return bool(user and (user.get("read_only") is True or user.get("is_read_only") is True))


async def resolve_requested_actor(
    user: dict,
    request: Request = None,
    explicit_requested_by: str = "",
) -> dict:
    """Resolve the acting team user when an admin/service token acts on behalf of X-Requested-By."""
    if not user or not has_full_admin_access(user) or is_read_only_user(user):
        return user
    raw_ref = (explicit_requested_by or "").strip()
    if not raw_ref and request is not None:
        raw_ref = (request.headers.get("X-Requested-By") or request.headers.get("x-requested-by") or "").strip()
    if not raw_ref:
        return user
    cur_id = str(user.get("id") or user.get("_id") or "").strip()
    cur_email = (user.get("email") or "").strip().lower()
    if raw_ref == cur_id or raw_ref.lower() == cur_email:
        return user
    target = await db.team_users.find_one(
        {"$or": [{"id": raw_ref}, {"email": raw_ref.lower()}]},
        {"_id": 0, "password_hash": 0},
    )
    if not target or is_team_user_deactivated(target):
        return user
    return target


def has_full_admin_access(user: dict) -> bool:
    """Return True if user is an admin/super_admin, holds grants_full_access, or has an Admin role name."""
    if not user:
        return False
    role = (user.get("role") or "").strip().lower()
    role_name = (user.get("role_name") or "").strip().lower()
    if role in ("admin", "super_admin", "superadmin"):
        return True
    if user.get("grants_full_access") is True:
        return True
    if role_name in ("admin", "super admin", "super_admin"):
        return True
    return False


def has_permission(user: dict, perm: str) -> bool:
    """Check if user has a specific permission (or sub-permission) or is an admin."""
    if not user:
        return False
    if has_full_admin_access(user):
        return True
    perms = user.get("permissions") or []
    prefix = f"{perm}."
    return any(isinstance(p, str) and (p == perm or p.startswith(prefix)) for p in perms)


def _user_role_fields(user: dict) -> tuple:
    """Return lowercased (role, role_name, designation, department) for uniform RBAC checks."""
    return (
        (user.get("role") or "").strip().lower(),
        (user.get("role_name") or "").strip().lower(),
        (user.get("designation") or "").strip().lower(),
        (user.get("department") or "").strip().lower(),
    )


def is_relationship_manager(user: dict) -> bool:
    """Return True if user holds a Relationship Manager / School RM role or designation."""
    if not user:
        return False
    role, role_name, designation, _ = _user_role_fields(user)
    rm_keywords = ("relationship manager", "relationship_manager", "school rm", "school_rm")
    return any(k in field for field in (role, role_name, designation) for k in rm_keywords)


def get_user_identifiers(user: dict, include_name: bool = False) -> set:
    """Collect normalized identifier strings (id, user_id, email, optionally name) for ownership checks."""
    if not user:
        return set()
    raw_vals = [user.get("id"), user.get("user_id"), user.get("email")]
    if include_name:
        raw_vals.append(user.get("name"))
    idents = set()
    for v in raw_vals:
        s = str(v or "").strip()
        if s:
            idents.add(s)
            idents.add(s.lower())
    return idents


def is_accountant_user(user: dict) -> bool:
    """Return True if user is an Accountant / Accounts & Finance team member."""
    if not user:
        return False
    if user.get("is_accountant") is True:
        return True
    user_type = (user.get("user_type") or "").strip().lower()
    role = (user.get("role") or "").strip().lower()
    role_name = (user.get("role_name") or "").strip().lower()
    designation = (user.get("designation") or "").strip().lower()
    department = (user.get("department") or "").strip().lower()
    email = (user.get("email") or "").strip().lower()

    if user_type == "accountant" or role == "accountant":
        return True
    keywords = ("accountant", "accounts", "finance")
    for field in (role, role_name, designation, department):
        if any(k in field for k in keywords):
            return True
    if email.startswith("accounts@"):
        return True
    return False


def is_school_admin_or_manager(user: dict) -> bool:
    """Check if user has admin or manager level privileges for School CRM.
    This includes admins, super_admins, and managers like Komal Mulay (Growth Partner Manager).
    """
    if not user:
        return False
    if has_full_admin_access(user):
        return True
    if "schools.view_all" in (user.get("permissions") or []):
        return True
    role, role_name, designation, _ = _user_role_fields(user)
    if role in ("admin", "super_admin"):
        return True

    email = (user.get("email") or "").strip().lower()
    username = (user.get("username") or "").strip().lower()
    name = (user.get("name") or "").strip().lower()

    # Specific known manager emails/usernames
    if email in ("info@skillba.org", "komalmulay@gmail.com", "komal@skillba.org", "growth@oll.co", "parul.mittal1311@gmail.com"):
        return True
    if username == "komalmulay" or "komal" in name:
        return True

    role_id = str(user.get("role_id") or "").strip().lower()

    # Growth Partner Manager, GP Manager, Sales Head, Operations Head role IDs or names
    if role_id in (
        "8741cb57-bbae-4cb1-9241-c90a9b54cd6d",
        "9891080a-1b08-4a84-a447-1fb34e58bf1b",
        "294bf69d-a2f0-4eaa-a5c8-a3695978c4e4",
        "87d803dd-d6fd-4f24-8328-90e6e60b0ce9",
    ):
        return True

    manager_keywords = (
        "growth_partner_manager", "gp_manager", "gp manager", "growth partner manager",
        "sales_head", "sales head", "operations_head", "operations head",
        "sales_manager", "sales manager", "operations_manager", "operations manager",
        "general_manager", "general manager",
    )
    if any(k in field for field in (role, role_name, designation) for k in manager_keywords):
        return True

    if user.get("is_manager"):
        return True

    return False


def has_school_permission(user: dict) -> bool:
    if is_school_admin_or_manager(user) or is_relationship_manager(user):
        return True
    return has_permission(user, "schools")


def has_field_visit_permission(user: dict) -> bool:
    if has_full_admin_access(user):
        return True
    perms = user.get("permissions") or []
    return any(p in perms for p in ("field_reports", "field_visit", "field_reports_admin"))


async def get_managed_user_ids(manager_id: str) -> list:
    """Recursively return all team_user IDs who report directly or indirectly to manager_id."""
    if not manager_id:
        return []
    # Single projection query avoids N+1 round-trips down the reporting hierarchy
    rows = await db.team_users.find(
        {"is_active": {"$ne": False}},
        {"_id": 0, "id": 1, "reports_to": 1},
    ).to_list(2000)
    children_by_mgr: dict = {}
    for doc in rows:
        uid = doc.get("id")
        mgr = doc.get("reports_to")
        if uid and mgr:
            children_by_mgr.setdefault(mgr, []).append(uid)

    managed = set()
    to_visit = [manager_id]
    visited = set()
    while to_visit:
        curr = to_visit.pop(0)
        if curr in visited:
            continue
        visited.add(curr)
        for uid in children_by_mgr.get(curr, ()):
            if uid not in managed:
                managed.add(uid)
                to_visit.append(uid)
    return list(managed)


async def can_manage_user(manager: dict, target_user_id: str) -> bool:
    """Return True if manager is admin/manager, target is self, or target is in manager's reporting line."""
    if not manager or not target_user_id:
        return False
    if has_full_admin_access(manager) or is_school_admin_or_manager(manager):
        return True
    uid = manager.get("id") or manager.get("user_id")
    if target_user_id == uid:
        return True
    managed_ids = await get_managed_user_ids(uid)
    return target_user_id in managed_ids


async def get_assignable_users(user: dict) -> list:
    """Returns all active team users + admins with their resolved custom role name."""
    import asyncio as _asyncio
    uid = user.get("id") or user.get("user_id")
    team_users, admins, roles_docs = await _asyncio.gather(
        db.team_users.find(
            {"is_active": {"$ne": False}},
            {
                "_id": 0, "id": 1, "name": 1, "email": 1,
                "role": 1, "role_id": 1, "designation": 1, "department": 1,
            }
        ).sort("name", 1).to_list(1000),
        db.admins.find(
            {},
            {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1}
        ).sort("name", 1).to_list(100),
        db.roles.find(
            {"is_active": {"$ne": False}},
            {"_id": 0, "id": 1, "name": 1, "grants_full_access": 1},
        ).to_list(200),
    )
    role_map = {r["id"]: r for r in roles_docs if r.get("id")}

    seen = set()
    seen_emails = set()
    result = []
    for u in team_users:
        uid_val = u.get("id")
        em = (u.get("email") or "").strip().lower()
        if uid_val and uid_val not in seen:
            seen.add(uid_val)
            if em:
                seen_emails.add(em)
            role_doc = role_map.get(u.get("role_id") or "")
            role_name = (role_doc.get("name") or "").strip() if role_doc else ""
            raw_role = (u.get("role") or "").strip()
            if raw_role in ("admin", "super_admin"):
                base_role = "admin"
            elif role_doc and role_doc.get("grants_full_access"):
                base_role = "admin"
            elif raw_role == "past_member":
                base_role = "team_member"
            else:
                base_role = raw_role or "team_member"
            display_role = (
                role_name
                or (u.get("designation") or "").strip()
                or ("Admin" if base_role == "admin" else "")
                or (raw_role if raw_role not in ("", "team_member", "past_member") else "")
                or (u.get("department") or "").strip()
                or "Team Member"
            )
            result.append({
                "id": uid_val,
                "name": u.get("name") or u.get("email"),
                "email": u.get("email", ""),
                "role": display_role,
                "role_name": role_name or display_role,
                "base_role": base_role,
                "is_self": uid_val == uid,
            })
    for a in admins:
        aid_val = a.get("id")
        em = (a.get("email") or "").strip().lower()
        if aid_val and aid_val not in seen and (not em or em not in seen_emails):
            seen.add(aid_val)
            if em:
                seen_emails.add(em)
            raw_admin_role = (a.get("role") or "").strip()
            display_admin_role = "Admin" if raw_admin_role.lower() in ("", "admin") else raw_admin_role
            result.append({
                "id": aid_val,
                "name": a.get("name") or a.get("email"),
                "email": a.get("email", ""),
                "role": display_admin_role,
                "role_name": display_admin_role,
                "base_role": raw_admin_role or "admin",
                "is_self": aid_val == uid,
            })
    if uid and uid not in seen:
        self_role_name = (user.get("role_name") or "").strip()
        self_raw_role = (user.get("role") or "").strip()
        self_display_role = (
            self_role_name
            or (user.get("designation") or "").strip()
            or ("Admin" if self_raw_role.lower() in ("admin", "super_admin") else "")
            or (self_raw_role if self_raw_role not in ("", "team_member", "past_member") else "")
            or (user.get("department") or "").strip()
            or "Team Member"
        )
        result.insert(0, {
            "id": uid,
            "name": user.get("name") or user.get("email") or "Myself",
            "email": user.get("email", ""),
            "role": self_display_role,
            "role_name": self_role_name or self_display_role,
            "base_role": self_raw_role or "team_member",
            "is_self": True,
        })
    return result


async def can_access_school(user: dict, school: dict) -> bool:
    """Check if user is authorized to view/modify the given school lead."""
    if not user or not school:
        return False
    if is_school_admin_or_manager(user):
        return True
    if not has_school_permission(user):
        return False
    if user.get("role") in ("admin", "super_admin"):
        return True

    uid = user.get("id") or user.get("user_id")
    idents = get_user_identifiers(user, include_name=False)
    uname = (user.get("name") or "").strip().lower()
    managed_ids = await get_managed_user_ids(uid)
    managed_lower = {str(m).strip().lower() for m in managed_ids if m}
    allowed_lower = idents | managed_lower

    assigned_to_val = str(school.get("assigned_to") or "").strip()
    rm_id_val = str(school.get("relationship_manager_id") or "").strip()
    rm_legacy_val = str(school.get("relationship_manager") or "").strip()

    # 1. Direct assignee or RM match (by ID/email or managed team member ID)
    for val in (assigned_to_val, rm_id_val, rm_legacy_val):
        if val and val.lower() in allowed_lower:
            return True

    # 2. Name fallback only when the corresponding ID field is unset or matches the user
    school_assigned_name = str(school.get("assigned_to_name") or "").strip().lower()
    if uname and school_assigned_name == uname and (not assigned_to_val or assigned_to_val.lower() in allowed_lower):
        return True
    school_rm_name = str(school.get("relationship_manager_name") or "").strip().lower()
    if uname and school_rm_name == uname and (not rm_id_val or rm_id_val.lower() in allowed_lower):
        return True

    # 3. Creator/adder fallback ONLY when the lead has not been assigned to another team member
    if not assigned_to_val:
        for val in (school.get("added_by"), school.get("created_by")):
            s = str(val or "").strip()
            if s and (s.lower() in allowed_lower or (uname and s.lower() == uname)):
                return True

    return False


async def get_authorized_school_query(user: dict) -> dict:
    """Build a MongoDB filter dict that strictly limits schools to those the user may access."""
    if is_school_admin_or_manager(user) or user.get("role") in ("admin", "super_admin"):
        return {}

    uid = user.get("id") or user.get("user_id")
    managed_ids = await get_managed_user_ids(uid)
    candidates_set = get_user_identifiers(user, include_name=True)
    for m in managed_ids:
        if m:
            candidates_set.add(str(m).strip())
            candidates_set.add(str(m).strip().lower())
    candidates = [c for c in candidates_set if c]
    unassigned_cond = {"$or": [{"assigned_to": {"$exists": False}}, {"assigned_to": None}, {"assigned_to": ""}]}

    return {
        "$or": [
            {"assigned_to": {"$in": candidates}},
            {"$and": [unassigned_cond, {"assigned_to_name": {"$in": candidates}}]},
            {"relationship_manager_id": {"$in": candidates}},
            {"relationship_manager": {"$in": candidates}},
            {"$and": [
                {"$or": [{"relationship_manager_id": {"$exists": False}}, {"relationship_manager_id": None}, {"relationship_manager_id": ""}]},
                {"relationship_manager_name": {"$in": candidates}},
            ]},
            {"$and": [unassigned_cond, {"added_by": {"$in": candidates}}]},
            {"$and": [unassigned_cond, {"created_by": {"$in": candidates}}]},
        ]
    }

def serialize_doc(doc: dict) -> dict:
    """Remove MongoDB _id and convert datetime to ISO string"""
    if doc is None:
        return None
    doc.pop('_id', None)
    for key, value in doc.items():
        if isinstance(value, datetime):
            doc[key] = value.isoformat()
    return doc


# ── JWT / Password helpers ─────────────────────────────────────────────────────
import bcrypt
import jwt as _jwt
from datetime import timedelta

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')

def verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode('utf-8'), hashed.encode('utf-8'))

def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(hours=int(os.environ.get("ACCESS_TOKEN_EXPIRE_HOURS", str(ACCESS_TOKEN_EXPIRE_HOURS))))
    to_encode.update({"exp": expire})
    return _jwt.encode(to_encode, os.environ.get("JWT_SECRET", ""), algorithm="HS256")

# ── Auto-assign helpers ────────────────────────────────────────────────────────
async def auto_assign_educator(skill: str, city: str = "", learning_mode: str = "online") -> dict:
    """
    Auto-assign an onboarded educator based on skill match.
    Returns educator dict with id and name, or empty dict if none found.
    Uses round-robin based on number of current assignments.
    Only assigns to educators who are available (is_available != False).
    """
    # Normalize skill name for matching
    skill_lower = skill.lower() if skill else ""
    
    # Find all onboarded AND available educators who teach this skill
    educators = await db.educator_applications.find({
        "status": "onboarded",
        "is_available": {"$ne": False},  # Include educators with is_available: True or undefined
        "skills": {"$elemMatch": {"$regex": skill_lower, "$options": "i"}}
    }, {"_id": 0}).to_list(100)
    
    if not educators:
        # Try partial match
        educators = await db.educator_applications.find({
            "status": "onboarded",
            "is_available": {"$ne": False}
        }, {"_id": 0}).to_list(100)
        # Filter by skill manually
        educators = [e for e in educators if any(skill_lower in s.lower() for s in e.get('skills', []))]
    
    if not educators:
        return {}
    
    # If city specified and offline mode, prefer educators in same city
    if city and learning_mode != "online":
        city_educators = [e for e in educators if e.get('city', '').lower() == city.lower()]
        if city_educators:
            educators = city_educators
    
    # Get assignment counts for round-robin
    educator_ids = [e['id'] for e in educators]
    assignment_counts = {}
    
    for eid in educator_ids:
        count = await db.student_inquiries.count_documents({
            "assigned_educator_id": eid,
            "status": {"$in": ["new", "confirmed", "rescheduled"]}
        })
        assignment_counts[eid] = count
    
    # Select educator with least assignments
    selected = min(educators, key=lambda e: assignment_counts.get(e['id'], 0))
    
    return {
        "id": selected['id'],
        "name": selected['name'],
        "phone": selected.get('phone', ''),
        "email": selected.get('email', '')
    }


async def auto_assign_lead(lead_type: str, city: str = "", learning_mode: str = "online", center_id: str = "") -> dict:
    """
    Auto-assign a lead to the appropriate team user based on role.
    Uses round-robin assignment when multiple users have the same role.
    
    lead_type: 'student', 'school', 'educator', 'growth_partner', 'team_application'
    Returns: dict with user_id and name, or empty dict if none found
    """
    # Map lead types to role names
    role_mapping = {
        'student': 'B2C Sales',
        'school': 'B2B Sales',
        'educator': 'Educator HR',
        'growth_partner': 'Growth Partner Manager',
        'team_application': 'Team HR'
    }
    
    target_role_name = role_mapping.get(lead_type)
    if not target_role_name:
        return {}
    
    # Find the role by name
    role = await db.roles.find_one({"name": target_role_name, "is_active": True}, {"_id": 0})
    if not role:
        return {}
    
    role_id = role.get('id')
    
    # Get all active users with this role
    users = await db.team_users.find({
        "role_id": role_id,
        "is_active": True
    }, {"_id": 0, "password_hash": 0}).to_list(100)
    
    if not users:
        return {}
    
    # For offline at center - assign to center user if available
    if lead_type == 'student' and learning_mode == 'offline' and center_id:
        center_user = await db.center_users.find_one({
            "center_id": center_id,
            "is_active": True
        }, {"_id": 0, "hashed_password": 0})
        if center_user:
            return {
                "user_id": center_user['id'],
                "name": center_user['name'],
                "email": center_user.get('email', ''),
                "type": "center_user"
            }
    
    # For schools - prefer users in the same city
    if lead_type == 'school' and city:
        city_users = [u for u in users if u.get('city', '').lower() == city.lower()]
        if city_users:
            users = city_users
    
    # Get assignment counts for round-robin
    user_ids = [u['id'] for u in users]
    assignment_counts = {}
    
    # Count based on lead type
    collection_map = {
        'student': 'student_inquiries',
        'school': 'school_inquiries',
        'educator': 'educator_applications',
        'growth_partner': 'growth_partner_applications',
        'team_application': 'team_applications'
    }
    
    collection_name = collection_map.get(lead_type, 'student_inquiries')
    
    for uid in user_ids:
        count = await db[collection_name].count_documents({
            "assigned_to": uid,
            "status": {"$nin": ["archived", "rejected", "cancelled", "closed"]}
        })
        assignment_counts[uid] = count
    
    # Select user with least assignments (round-robin)
    selected = min(users, key=lambda u: assignment_counts.get(u['id'], 0))
    
    return {
        "user_id": selected['id'],
        "name": selected['name'],
        "email": selected.get('email', ''),
        "type": "team_user"
    }


async def get_relationship_managers() -> list:
    """Get all active users with Relationship Manager role."""
    rm_roles = await db.roles.find(
        {"name": {"$regex": r"relationship\s*manager|school\s*rm", "$options": "i"}, "is_active": {"$ne": False}},
        {"_id": 0, "id": 1}
    ).to_list(20)
    role_ids = [r["id"] for r in rm_roles if r.get("id")]

    or_filters = [
        {"role": {"$regex": r"relationship[\s_]*manager|school[\s_]*rm", "$options": "i"}},
        {"designation": {"$regex": r"relationship[\s_]*manager|school[\s_]*rm", "$options": "i"}},
    ]
    if role_ids:
        or_filters.insert(0, {"role_id": {"$in": role_ids}})

    users = await db.team_users.find(
        {"is_active": {"$ne": False}, "$or": or_filters},
        {"_id": 0, "password_hash": 0}
    ).to_list(100)
    return users


JITSI_BASE_URL = (os.environ.get("JITSI_BASE_URL") or "https://meet.ffmuc.net").strip().rstrip("/")
_LEGACY_JITSI_HOST_RE = re.compile(r"^https?://meet\.jit\.si(?=/|$)", re.IGNORECASE)


def generate_jitsi_room_link(room_name: str) -> str:
    """Build a meeting URL for a Jitsi room on the configured host."""
    clean_room = str(room_name or "").lstrip("/")
    return f"{JITSI_BASE_URL}/{clean_room}" if clean_room else JITSI_BASE_URL


def normalize_meeting_link(link: str | None) -> str:
    """Rewrite legacy meet.jit.si links to the active JITSI_BASE_URL."""
    raw = str(link or "").strip()
    if not raw:
        return ""
    return _LEGACY_JITSI_HOST_RE.sub(JITSI_BASE_URL, raw)


def generate_meeting_link(inquiry_id: str) -> str:
    """Generate a unique Jitsi meeting link for a booking"""
    meet_code = inquiry_id[-10:] if inquiry_id else 'demo-meet'
    return generate_jitsi_room_link(f"OLLDemo{meet_code}")



# ── Resend email helpers ────────────────────────────────────────────────────────
import resend as _resend

async def get_resend_api_key() -> str:
    """Get Resend API key from database or environment"""
    import os
    try:
        resend_doc = await db.service_api_keys.find_one({"service": "resend"}, {"_id": 0})
        if resend_doc and resend_doc.get("api_key"):
            return resend_doc["api_key"]
    except Exception:
        pass
    return os.environ.get("RESEND_API_KEY", "")

async def ensure_resend_api_key() -> bool:
    """Ensure Resend API key is set; returns True if configured."""
    key = await get_resend_api_key()
    if key:
        _resend.api_key = key
    return bool(key)


# ── Email Templates & Sending ────────────────────────────────────────────────
import resend as _resend_mod

SENDER_EMAIL = "OLL Team <no-reply@oll.co>"


async def get_school_assignee_reply_to(school: dict, fallback_user: dict = None) -> str:
    """Resolve Reply-To email to the person assigned to the school (assigned_to -> RM -> initiator -> info@oll.co)."""
    if isinstance(school, dict):
        for id_field in ("assigned_to", "relationship_manager_id"):
            uid = (school.get(id_field) or "").strip()
            if uid:
                assignee = await db.team_users.find_one({"id": uid}, {"_id": 0, "email": 1})
                email = ((assignee or {}).get("email") or "").strip()
                if email and "@" in email and email.lower() not in ("welcome@oll.co", "no-reply@oll.co"):
                    return email
    if isinstance(fallback_user, dict):
        fb_email = (fallback_user.get("email") or "").strip()
        if fb_email and "@" in fb_email and fb_email.lower() not in ("welcome@oll.co", "no-reply@oll.co"):
            return fb_email
    return "info@oll.co"

EMAIL_TEMPLATES = {
    "application_received": {
        "subject": "Application Received - Welcome to OLL!",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Hello {name}! 👋</h2>
                <p style="color: #444; line-height: 1.6;">Thank you for applying to become an OLL Educator! We're excited to have received your application.</p>
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #1E3A5F; margin-top: 0;">Application Details:</h3>
                    <p style="margin: 5px 0;"><strong>Skills:</strong> {skills}</p>
                    <p style="margin: 5px 0;"><strong>Experience:</strong> {experience}</p>
                    <p style="margin: 5px 0;"><strong>City:</strong> {city}</p>
                </div>
                <p style="color: #444; line-height: 1.6;">Our team will review your application and get back to you within 2-3 business days. In the meantime, feel free to explore our website to learn more about OLL.</p>
                <p style="color: #444; line-height: 1.6;">Best regards,<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "demo_scheduled": {
        "subject": "Demo Scheduled - OLL Educator Selection",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Great News, {name}! 🎉</h2>
                <p style="color: #444; line-height: 1.6;">Your demo session has been scheduled. We're looking forward to seeing you teach!</p>
                <div style="background: #e8f5e9; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #4CAF50;">
                    <h3 style="color: #2e7d32; margin-top: 0;">📅 Demo Details:</h3>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Date:</strong> {demo_date}</p>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Time:</strong> {demo_time}</p>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Meeting Link:</strong> <a href="{meeting_link}" style="color: #1E3A5F;">{meeting_link}</a></p>
                </div>
                <div style="background: #fff3e0; padding: 15px; border-radius: 8px; margin: 20px 0;">
                    <h4 style="color: #e65100; margin-top: 0;">📝 Tips for your demo:</h4>
                    <ul style="color: #444; padding-left: 20px;">
                        <li>Join 5 minutes early to test your connection</li>
                        <li>Prepare a 15-20 minute teaching segment</li>
                        <li>Have your materials ready</li>
                        <li>Ensure good lighting and a quiet environment</li>
                    </ul>
                </div>
                <p style="color: #444; line-height: 1.6;">If you need to reschedule, please contact us as soon as possible.</p>
                <p style="color: #444; line-height: 1.6;">Best of luck!<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "demo_reminder": {
        "subject": "Reminder: Your OLL Demo is Tomorrow!",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Reminder: Demo Tomorrow! ⏰</h2>
                <p style="color: #444; line-height: 1.6;">Hi {name}, this is a friendly reminder about your upcoming demo session.</p>
                <div style="background: #e3f2fd; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #2196F3;">
                    <h3 style="color: #1565c0; margin-top: 0;">📅 Demo Details:</h3>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Date:</strong> {demo_date}</p>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Time:</strong> {demo_time}</p>
                    <p style="margin: 8px 0; font-size: 16px;"><strong>Meeting Link:</strong> <a href="{meeting_link}" style="color: #1E3A5F;">{meeting_link}</a></p>
                </div>
                <p style="color: #444; line-height: 1.6;">We're excited to see your teaching skills in action!</p>
                <p style="color: #444; line-height: 1.6;">Best regards,<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "demo_completed": {
        "subject": "Demo Completed - Thank You!",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Thank You, {name}! 🙏</h2>
                <p style="color: #444; line-height: 1.6;">Thank you for completing your demo session with us. We truly appreciate your time and effort.</p>
                <div style="background: #f3e5f5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #9c27b0;">
                    <h3 style="color: #7b1fa2; margin-top: 0;">What's Next?</h3>
                    <p style="color: #444; margin: 0;">Our team will review your demo performance and get back to you within 3-5 business days with our decision.</p>
                </div>
                <p style="color: #444; line-height: 1.6;">We'll notify you via email and WhatsApp about the next steps.</p>
                <p style="color: #444; line-height: 1.6;">Best regards,<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "onboarded": {
        "subject": "🎉 Congratulations! Welcome to the OLL Family!",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">🎉 OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Congratulations, {name}! 🎊</h2>
                <p style="color: #444; line-height: 1.6; font-size: 16px;">We are thrilled to welcome you to the <strong>OLL Educator Family!</strong></p>
                <div style="background: #e8f5e9; padding: 25px; border-radius: 8px; margin: 20px 0; text-align: center;">
                    <p style="font-size: 24px; margin: 0; color: #2e7d32;">✅ You've been selected!</p>
                </div>
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #1E3A5F; margin-top: 0;">📋 Onboarding Details:</h3>
                    <p style="margin: 8px 0;"><strong>Onboarding Date:</strong> {onboarding_date}</p>
                    <p style="margin: 8px 0;"><strong>Your Skills:</strong> {skills}</p>
                </div>
                <div style="background: #e3f2fd; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #1565c0; margin-top: 0;">🚀 Next Steps:</h3>
                    <ol style="color: #444; padding-left: 20px;">
                        <li>You'll receive access to the Educator Dashboard</li>
                        <li>Complete your profile setup</li>
                        <li>Review the educator guidelines</li>
                        <li>Start receiving demo assignments!</li>
                    </ol>
                </div>
                <p style="color: #444; line-height: 1.6;">We're excited to have you on board and can't wait to see the impact you'll make on our students' lives!</p>
                <p style="color: #444; line-height: 1.6;">Welcome to OLL! 🌟<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "rejected": {
        "subject": "Update on Your OLL Application",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a87 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 28px;">OLL</h1>
                <p style="color: #e0e0e0; margin: 10px 0 0 0;">OLL</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Dear {name},</h2>
                <p style="color: #444; line-height: 1.6;">Thank you for your interest in becoming an OLL Educator and for taking the time to go through our selection process.</p>
                <p style="color: #444; line-height: 1.6;">After careful consideration, we regret to inform you that we are unable to move forward with your application at this time.</p>
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <p style="color: #444; margin: 0;">This decision was not easy, and it does not diminish your skills or experience. We encourage you to continue your teaching journey and consider reapplying in the future.</p>
                </div>
                <p style="color: #444; line-height: 1.6;">We wish you all the best in your future endeavors.</p>
                <p style="color: #444; line-height: 1.6;">Warm regards,<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    },
    "teacher_training": {
        "subject": "Teacher Training Request - Your OLL LMS Login Details",
        "template": """
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #1E3A5F 0%, #4F46E5 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
                <h1 style="color: white; margin: 0; font-size: 26px;">OLL Teacher Training</h1>
                <p style="color: #e0e7ff; margin: 8px 0 0 0;">Onboarding Step: LMS Teacher Training</p>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
                <h2 style="color: #1E3A5F; margin-top: 0;">Hello {name},</h2>
                <p style="color: #444; line-height: 1.6;">
                    As part of your OLL Educator onboarding, you are requested to take the <strong>Teacher Training</strong> modules on our LMS app.
                </p>
                <div style="background: #eef2ff; border: 1px solid #c7d2fe; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #1E3A5F; margin-top: 0; margin-bottom: 12px;">Your LMS Teacher Login Credentials</h3>
                    <p style="margin: 6px 0;"><strong>LMS Portal:</strong> <a href="{lms_url}" style="color: #4F46E5;">{lms_url}</a></p>
                    <p style="margin: 6px 0;"><strong>Role:</strong> Educator / Teacher</p>
                    <p style="margin: 6px 0;"><strong>Username:</strong> <code style="background:#fff;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1;">{username}</code></p>
                    <p style="margin: 6px 0;"><strong>Email:</strong> {email}</p>
                    <p style="margin: 6px 0;"><strong>Password:</strong> <code style="background:#fff;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1;">{password}</code></p>
                </div>
                <p style="color: #444; line-height: 1.6;">
                    Please log in using the <strong>Teacher / Educator</strong> portal on <a href="{lms_url}" style="color: #4F46E5;">{lms_url}</a> and complete your Teacher Training modules.
                </p>
                <div style="text-align: center; margin: 24px 0;">
                    <a href="{lms_url}" style="display: inline-block; background: #4F46E5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold;">
                        Open LMS &amp; Start Teacher Training
                    </a>
                </div>
                <p style="color: #444; line-height: 1.6;">Best regards,<br><strong>The OLL Team</strong></p>
            </div>
            <div style="text-align: center; padding: 20px; color: #888; font-size: 12px;">
                <p>© 2026 OLL. All rights reserved.</p>
            </div>
        </div>
        """
    }
}

async def send_educator_email(
    recipient_email: str,
    template_key: str,
    template_data: dict
) -> dict:
    """
    Send email notification to educator using Resend
    
    Args:
        recipient_email: Educator's email address
        template_key: Key from EMAIL_TEMPLATES dict
        template_data: Dict with values to fill template placeholders
    
    Returns:
        dict with success status and message
    """
    template_info = EMAIL_TEMPLATES.get(template_key)
    if not template_info:
        print(f"Unknown email template: {template_key}")
        return {"success": False, "message": f"Unknown template: {template_key}"}
    
    try:
        # Fill template with data
        html_content = template_info["template"]
        for key, value in template_data.items():
            html_content = html_content.replace("{" + key + "}", str(value))
        
        subject = template_info["subject"]
        
        # Try Gmail SMTP first (preferred)
        if GMAIL_APP_PASSWORD:
            result = await send_email_gmail(recipient_email, subject, html_content)
            if result.get("success"):
                print(f"Email [{template_key}] sent via Gmail to {recipient_email}")
                return result
        
        # Fallback to Resend if Gmail not configured
        if resend.api_key:
            params = {
                "from": SENDER_EMAIL,
                "to": [recipient_email],
                "subject": subject,
                "html": html_content
            }
            email_response = await asyncio.to_thread(resend.Emails.send, params)
            print(f"Email [{template_key}] sent via Resend to {recipient_email}")
            return {"success": True, "message": "Email sent", "email_id": email_response.get("id")}
        
        print("Email notification skipped - No email provider configured")
        return {"success": False, "message": "No email provider configured"}
        
    except Exception as e:
        error_msg = str(e)
        print(f"Email notification error [{template_key}]: {error_msg}")
        if "testing" in error_msg.lower():
            return {"success": False, "message": "Resend API key is a TEST key. Update to production key in Admin > Settings > API Keys."}
        return {"success": False, "message": error_msg}



# ── Ticket Number Counter ───────────────────────────────────────────────────────
async def get_next_ticket_number() -> str:
    """Atomically increment and return next ticket number as zero-padded string."""
    result = await db.counters.find_one_and_update(
        {"key": "ticket_number"},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=True,
    )
    num = result["seq"]
    return str(num).zfill(4)
