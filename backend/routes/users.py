"""
User management routes: Auth, Team Users, Roles, Center Users, OTP, User Bookings, School-Student profile.
"""
import os
import uuid
import asyncio
import bcrypt
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Depends, Query, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, EmailStr, ConfigDict

from .shared import (
    db, get_current_user, hash_password, verify_password,
    create_access_token, is_accountant_user, is_team_user_deactivated,
    has_full_admin_access, has_permission,
)
from auth_utils import (
    create_portal_token,
    get_portal_phone,
    assert_portal_owns_phone,
    _normalize_phone,
)
from database import otp_store_new, otp_verify, otp_send_allowed

router = APIRouter()

# ── Models ─────────────────────────────────────────────────────────────────────
class AdminUser(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    email: EmailStr
    name: str
    role: str = "admin"  # admin, team_member, fs_center_owner
    role_name: str = ""
    user_type: str = ""
    is_accountant: bool = False
    grants_full_access: bool = False
    read_only: bool = False
    is_read_only: bool = False
    username: str = ""  # unique username for /add/{username} routes
    is_active: bool = True
    permissions: List[str] = []  # ['students', 'schools', 'educators', 'support', 'growth_partners', 'team_applications']
    center_id: str = ""       # fs_center_owner scope
    center_name: str = ""     # fs_center_owner scope
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class AdminCreate(BaseModel):
    email: EmailStr
    password: str
    name: str
    role: str = "admin"
    username: str = ""
    permissions: List[str] = []
    center_id: str = ""
    center_name: str = ""

class TeamUser(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    email: EmailStr
    name: str
    phone: str = ""  # Phone number for WhatsApp notifications
    username: str  # unique, used for /add/{username}
    password_hash: str = ""
    role: str = "team_member"
    role_id: str = ""  # Reference to roles collection
    city: str = ""  # City for location-based assignment
    reports_to: str = ""  # id of another team_user this user reports to (manager)
    is_active: bool = True
    user_type: Optional[str] = "team_user"
    permissions: List[str] = []  # ['students', 'schools', 'educators', 'growth_partners']
    # HR / people data
    date_of_birth: Optional[str] = None       # ISO date "YYYY-MM-DD"
    marital_status: Optional[str] = None      # single | married | other
    anniversary_date: Optional[str] = None    # ISO date, shown only when married
    joining_date: Optional[str] = None        # ISO date
    leaving_date: Optional[str] = None        # ISO date when employee left
    exit_type: Optional[str] = None           # voluntary | performance_termination
    exit_reason: Optional[str] = None
    notice_period_served: Optional[bool] = None
    exit_checklist: Optional[dict] = None
    access_revoked: bool = False
    work_mode: Optional[str] = None           # in_office | wfh | hybrid
    # Transfer / off-boarding trail — populated by the transfer-deactivate flow
    deactivated_at: Optional[str] = None
    deactivated_by: Optional[str] = None
    transferred_to: Optional[str] = None      # target team_user id
    transfer_snapshot: Optional[dict] = None  # { schools:[ids], support_queries:[ids], done_at }
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class TeamUserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str
    phone: str = ""  # Phone number for WhatsApp notifications
    username: str
    role_id: str = ""
    city: str = ""
    reports_to: str = ""  # id of manager (another team_user)
    user_type: Optional[str] = "team_user"
    permissions: List[str] = []
    date_of_birth: Optional[str] = None
    marital_status: Optional[str] = None
    anniversary_date: Optional[str] = None
    joining_date: Optional[str] = None
    leaving_date: Optional[str] = None
    exit_type: Optional[str] = None
    exit_reason: Optional[str] = None
    notice_period_served: Optional[bool] = None
    exit_checklist: Optional[dict] = None
    work_mode: Optional[str] = None

class TeamUserUpdate(BaseModel):
    name: Optional[str] = None
    email: Optional[EmailStr] = None
    phone: Optional[str] = None  # Phone number for WhatsApp notifications
    password: Optional[str] = None  # Plain text password - will be hashed before storing
    is_active: Optional[bool] = None
    role_id: Optional[str] = None
    city: Optional[str] = None
    reports_to: Optional[str] = None  # id of manager (another team_user); pass "" to clear
    user_type: Optional[str] = None
    permissions: Optional[List[str]] = None
    date_of_birth: Optional[str] = None
    marital_status: Optional[str] = None
    anniversary_date: Optional[str] = None
    joining_date: Optional[str] = None
    leaving_date: Optional[str] = None
    exit_type: Optional[str] = None
    exit_reason: Optional[str] = None
    notice_period_served: Optional[bool] = None
    exit_checklist: Optional[dict] = None
    work_mode: Optional[str] = None

# Center User Models
class CenterUser(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    center_id: str  # ID of the center this user manages
    center_name: str
    email: str
    name: str
    hashed_password: str = ""
    is_active: bool = True
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class CenterUserCreate(BaseModel):
    center_id: str
    center_name: str
    email: str
    password: str
    name: str

class AdminLogin(BaseModel):
    email: str  # Accepts email address or username (e.g. aditi_bot)
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AdminUser
class OTPRequest(BaseModel):
    phone: str
    user_type: str = "student"  # student, educator, school
    email: Optional[str] = None  # optional fallback when WhatsApp WCC is exhausted

class OTPVerify(BaseModel):
    phone: str
    otp: str
    user_type: str = "student"

class Role(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    description: str = ""
    permissions: List[str] = []
    kpis: List[str] = []  # KPI ids from KPI_CATALOG (see routes/kpis.py)
    is_system: bool = False
    is_active: bool = True
    grants_full_access: bool = False  # Users with this role get admin-level access
    read_only: bool = False           # When True, grants read access with all writes blocked
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


# ── Routes ─────────────────────────────────────────────────────────────────────
@router.post("/auth/register", response_model=TokenResponse)
async def register_admin(data: AdminCreate):
    # 🔒 Public admin self-registration is permanently DISABLED.
    # New admins must be provisioned by an existing admin via `/api/team-users`
    # or seeded server-side. This endpoint is kept for backwards compat but
    # returns 403 to prevent unauthenticated privilege escalation.
    raise HTTPException(
        status_code=403,
        detail="Admin self-registration is disabled. Please contact your administrator.",
    )

from routes.auth import (
    _client_ip,
    _check_rate_limit,
    _record_rate_limit_hit,
    _clear_rate_limit,
    LOGIN_RATE_WINDOW_SEC,
    LOGIN_MAX_ATTEMPTS_PER_ACCOUNT,
    LOGIN_MAX_ATTEMPTS_PER_IP,
)


async def _find_team_user_by_login(identifier: str) -> Optional[dict]:
    """Resolve a team_user by email or username (exact or lowercased)."""
    ident = (identifier or "").strip()
    if not ident:
        return None
    ident_low = ident.lower()
    return await db.team_users.find_one({
        "$or": [
            {"email": ident_low},
            {"email": ident},
            {"username": ident},
            {"username": ident_low},
        ]
    })


def _resolve_team_user_role_fields(team_user: dict, role_doc: Optional[dict]) -> tuple[str, str, list, bool, bool]:
    """Compute (effective_role, role_name, merged_perms, full_access, is_read_only)."""
    stored_role = team_user.get("role") or "team_member"
    if stored_role == "past_member":
        stored_role = "team_member"
    effective_role = "admin" if stored_role in ("admin", "super_admin") else stored_role
    role_name = ""
    merged_perms = list(team_user.get("permissions") or [])
    full_access = bool(team_user.get("grants_full_access"))
    is_ro = bool(team_user.get("read_only") or team_user.get("is_read_only"))
    if role_doc and role_doc.get("is_active", True):
        role_name = role_doc.get("name") or ""
        if role_doc.get("read_only") or role_doc.get("is_read_only"):
            is_ro = True
        if role_doc.get("grants_full_access") or role_name.strip().lower() in ("admin", "super admin", "super_admin", "read-only admin"):
            full_access = True
        if stored_role not in ("admin", "super_admin") and full_access:
            effective_role = "admin"
        for p in (role_doc.get("permissions") or []):
            if p not in merged_perms:
                merged_perms.append(p)
    elif full_access and stored_role not in ("admin", "super_admin"):
        effective_role = "admin"
    return effective_role, role_name, merged_perms, full_access, is_ro


@router.post("/auth/login", response_model=TokenResponse)
async def login_admin(data: AdminLogin, request: Request):
    # 🔒 Restricted to team_users + center_users (audit 2026-07-28). The legacy
    # `admins` collection is no longer consulted — only accounts provisioned
    # via the Users & Roles UI can log in.
    ip = _client_ip(request)
    ident_raw = (data.email or "").strip()
    email_norm = ident_raw.lower()
    acct_key = f"login:acct:{ip}:{email_norm}"
    ip_key = f"login:ip:{ip}"
    await _check_rate_limit(acct_key, LOGIN_MAX_ATTEMPTS_PER_ACCOUNT, LOGIN_RATE_WINDOW_SEC)
    await _check_rate_limit(ip_key, LOGIN_MAX_ATTEMPTS_PER_IP, LOGIN_RATE_WINDOW_SEC)

    # team_users collection (canonical source of admin/team login accounts)
    team_user = await _find_team_user_by_login(ident_raw)
    if team_user:
        if is_team_user_deactivated(team_user):
            await _record_rate_limit_hit(acct_key, LOGIN_RATE_WINDOW_SEC)
            await _record_rate_limit_hit(ip_key, LOGIN_RATE_WINDOW_SEC)
            raise HTTPException(status_code=401, detail="User account is disabled")

        if bcrypt.checkpw(data.password.encode('utf-8'), team_user.get("password_hash", "").encode('utf-8')):
            await _clear_rate_limit(acct_key)
            role_doc = (
                await db.roles.find_one({"id": team_user["role_id"]}, {"_id": 0})
                if team_user.get("role_id")
                else None
            )
            effective_role, role_name, merged_perms, full_access, is_ro = _resolve_team_user_role_fields(team_user, role_doc)
            acct_flag = is_accountant_user({**team_user, "role": effective_role, "role_name": role_name})
            canonical_email = team_user["email"]
            token = create_access_token({
                "sub": canonical_email,
                "role": effective_role,
                "user_id": team_user["id"],
                "read_only": is_ro,
            })
            user = AdminUser(
                id=team_user["id"],
                email=canonical_email,
                name=team_user["name"],
                role=effective_role,
                role_name=role_name,
                user_type=team_user.get("user_type", "team_user"),
                is_accountant=acct_flag,
                grants_full_access=full_access,
                read_only=is_ro,
                is_read_only=is_ro,
                username=team_user.get("username", ""),
                permissions=merged_perms,
            )
            return TokenResponse(access_token=token, user=user)
    
    # Check center_users collection
    center_user = await db.center_users.find_one({"email": email_norm}) or await db.center_users.find_one({"email": ident_raw})
    if center_user:
        if not center_user.get("is_active", True):
            await _record_rate_limit_hit(acct_key, LOGIN_RATE_WINDOW_SEC)
            await _record_rate_limit_hit(ip_key, LOGIN_RATE_WINDOW_SEC)
            raise HTTPException(status_code=401, detail="User account is disabled")
        
        if bcrypt.checkpw(data.password.encode('utf-8'), center_user.get("hashed_password", "").encode('utf-8')):
            await _clear_rate_limit(acct_key)
            token = create_access_token({
                "sub": center_user["email"], 
                "role": "center_user", 
                "user_id": center_user["id"],
                "center_id": center_user["center_id"],
                "center_name": center_user["center_name"]
            })
            user = AdminUser(
                id=center_user["id"], 
                email=center_user["email"], 
                name=center_user["name"], 
                role="center_user",
                center_id=center_user["center_id"],
                center_name=center_user["center_name"]
            )
            return TokenResponse(access_token=token, user=user)

    # Check Future Skills centre owners (login scoped to a single FS centre)
    fs_center = await db.centers.find_one({"owner_email": email_norm})
    if fs_center and fs_center.get("owner_password_hash"):
        if not fs_center.get("is_active", True):
            await _record_rate_limit_hit(acct_key, LOGIN_RATE_WINDOW_SEC)
            await _record_rate_limit_hit(ip_key, LOGIN_RATE_WINDOW_SEC)
            raise HTTPException(status_code=401, detail="Centre is disabled")
        if bcrypt.checkpw(data.password.encode('utf-8'), fs_center["owner_password_hash"].encode('utf-8')):
            await _clear_rate_limit(acct_key)
            token = create_access_token({
                "sub": fs_center.get("owner_email") or email_norm,
                "role": "fs_center_owner",
                "user_id": fs_center["id"],
                "center_id": fs_center["id"],
                "center_name": fs_center.get("name", ""),
            })
            user = AdminUser(
                id=fs_center["id"],
                email=fs_center.get("owner_email") or email_norm,
                name=fs_center.get("owner_name") or fs_center.get("name", "Centre Owner"),
                role="fs_center_owner",
                center_id=fs_center["id"],
                center_name=fs_center.get("name", ""),
            )
            return TokenResponse(access_token=token, user=user)

    await _record_rate_limit_hit(acct_key, LOGIN_RATE_WINDOW_SEC)
    await _record_rate_limit_hit(ip_key, LOGIN_RATE_WINDOW_SEC)
    raise HTTPException(status_code=401, detail="Invalid credentials")

@router.get("/auth/me")
async def get_me(user: dict = Depends(get_current_user)):
    # Attach is_manager flag so the frontend can hide "My Team" for non-managers.
    # Admins are always managers; team members only if someone has them as reports_to.
    uid = user.get("id") or ""
    if has_full_admin_access(user):
        is_manager = True
    else:
        reports_count = await db.team_users.count_documents({"reports_to": uid, "is_active": {"$ne": False}})
        is_manager = reports_count > 0
    return {**user, "is_manager": is_manager}

@router.post("/team-users")
async def create_team_user(data: TeamUserCreate, user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can create team users")
    if not (data.joining_date or "").strip():
        raise HTTPException(status_code=400, detail="Joining date is compulsory when adding an employee")
    
    # Check if username already exists
    existing = await db.team_users.find_one({"username": data.username})
    if existing:
        raise HTTPException(status_code=400, detail="Username already exists")
    
    # Check if email already exists
    existing_email = await db.team_users.find_one({"email": data.email})
    if existing_email:
        raise HTTPException(status_code=400, detail="Email already exists")
    
    team_user = TeamUser(
        email=data.email,
        name=data.name,
        phone=data.phone,
        username=data.username,
        password_hash=bcrypt.hashpw(data.password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8'),
        role_id=data.role_id,
        city=data.city,
        reports_to=data.reports_to,
        permissions=data.permissions,
        date_of_birth=data.date_of_birth,
        marital_status=data.marital_status,
        anniversary_date=data.anniversary_date,
        joining_date=data.joining_date,
        work_mode=data.work_mode,
    )
    doc = team_user.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    await db.team_users.insert_one(doc)
    
    return {"message": "Team user created", "id": doc['id'], "username": doc['username']}

@router.get("/team-users")
async def get_team_users(user: dict = Depends(get_current_user)):
    users = await db.team_users.find({}, {"_id": 0, "password_hash": 0}).sort("created_at", -1).to_list(1000)
    return users


_INACTIVE_USER_STATUSES = {"inactive", "disabled", "deactivated", "archived", "terminated", "past"}


def _is_user_active(doc: dict) -> bool:
    return bool(doc) and not is_team_user_deactivated(doc)


def _normalize_user_doc(doc: dict) -> dict:
    item = dict(doc)
    raw_oid = item.pop("_id", None)
    item.pop("password_hash", None)
    item.pop("password", None)
    item.pop("hashed_password", None)
    if not item.get("id") and raw_oid is not None:
        item["id"] = str(raw_oid)
    if not item.get("name"):
        item["name"] = item.get("full_name") or item.get("username") or item.get("email") or ""
    if not item.get("reports_to"):
        item["reports_to"] = item.get("manager_id") or item.get("reporting_manager_id") or None
    item["is_active"] = _is_user_active(item)
    return item


_DUMMY_EMAIL_DOMAINS = (
    "@test.com", "@example.com", "@example.org", "@dummy.com",
    "@fake.com", "@mailinator.com", "@temp.com",
)
_DUMMY_PREFIXES = (
    "test_", "testuser", "testonboard", "shreytest",
    "dummy", "fake_", "sample_", "demo_user", "demo_",
)


def _is_dummy_user(doc: dict) -> bool:
    if not doc:
        return True
    if doc.get("is_dummy") is True or doc.get("is_test") is True:
        return True
    email = (doc.get("email") or "").strip().lower()
    username = (doc.get("username") or "").strip().lower()
    name = (doc.get("name") or doc.get("full_name") or "").strip().lower()

    if any(email.endswith(dom) for dom in _DUMMY_EMAIL_DOMAINS):
        return True
    local = email.split("@")[0] if "@" in email else email
    if any(local.startswith(p) or username.startswith(p) for p in _DUMMY_PREFIXES):
        return True
    if any(k in email for k in ("test_gp", "test_hire", "test_workflow", "test_onboard", "testuser", "dummy")):
        return True
    if name in ("test", "test user", "dummy", "dummy user", "sample user", "fake user") or name.startswith(("test ", "dummy ", "fake ", "sample ")):
        return True
    return False


@router.get("/users")
async def get_users_collection(
    active_only: bool = False,
    exclude_dummy: bool = False,
    user: dict = Depends(get_current_user),
):
    """List users from the new `users` collection (falling back/merging any non-duplicate
    records from `team_users` if present). Supports `active_only=true` and `exclude_dummy=true`.
    """
    raw_users = await db.users.find({}).sort("created_at", -1).to_list(1000)
    normalized: List[dict] = []
    seen_ids = set()
    seen_emails = set()

    for doc in raw_users:
        u = _normalize_user_doc(doc)
        if active_only and not u["is_active"]:
            continue
        if exclude_dummy and _is_dummy_user(u):
            continue
        uid = u.get("id")
        email_key = (u.get("email") or "").strip().lower()
        if uid:
            seen_ids.add(uid)
        if email_key:
            seen_emails.add(email_key)
        normalized.append(u)

    # Include any non-duplicate legacy team_users so nothing is lost during migration
    raw_team_users = await db.team_users.find({}).sort("created_at", -1).to_list(1000)
    for doc in raw_team_users:
        u = _normalize_user_doc(doc)
        uid = u.get("id")
        email_key = (u.get("email") or "").strip().lower()
        if (uid and uid in seen_ids) or (email_key and email_key in seen_emails):
            continue
        if active_only and not u["is_active"]:
            continue
        if exclude_dummy and _is_dummy_user(u):
            continue
        if uid:
            seen_ids.add(uid)
        if email_key:
            seen_emails.add(email_key)
        normalized.append(u)

    return normalized


@router.post("/users")
async def create_user_in_users_collection(
    data: TeamUserCreate,
    user: dict = Depends(get_current_user),
):
    """Create a new active user in the `users` collection so they appear in the org chart."""
    if user.get("role") not in ("admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Only admins can create users")

    existing_username = await db.users.find_one({"username": data.username})
    if existing_username:
        raise HTTPException(status_code=400, detail="Username already exists")

    existing_email = await db.users.find_one({"email": data.email})
    if existing_email:
        raise HTTPException(status_code=400, detail="Email already exists")

    team_user = TeamUser(
        email=data.email,
        name=data.name,
        phone=data.phone,
        username=data.username,
        password_hash=bcrypt.hashpw(data.password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8'),
        role_id=data.role_id,
        city=data.city,
        reports_to=data.reports_to,
        permissions=data.permissions,
        date_of_birth=data.date_of_birth,
        marital_status=data.marital_status,
        anniversary_date=data.anniversary_date,
        joining_date=data.joining_date,
        work_mode=data.work_mode,
        is_active=True,
    )
    doc = team_user.model_dump()
    doc["full_name"] = data.name
    doc["status"] = "active"
    doc["created_at"] = doc["created_at"].isoformat()
    await db.users.insert_one(doc)

    return _normalize_user_doc(doc)

@router.get("/team-users/{user_id}")
async def get_team_user(user_id: str, user: dict = Depends(get_current_user)):
    team_user = await db.team_users.find_one({"id": user_id}, {"_id": 0, "password_hash": 0})
    if not team_user:
        raise HTTPException(status_code=404, detail="User not found")
    return team_user

@router.get("/team-users/by-username/{username}")
async def get_team_user_by_username(username: str):
    team_user = await db.team_users.find_one({"username": username, "is_active": True}, {"_id": 0, "password_hash": 0})
    if not team_user:
        raise HTTPException(status_code=404, detail="User not found")
    return team_user

@router.patch("/team-users/{user_id}")
async def update_team_user(user_id: str, data: TeamUserUpdate, user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can update team users")
    
    update_data = {k: v for k, v in data.model_dump().items() if v is not None}
    
    # Hash password if provided
    if "password" in update_data and update_data["password"]:
        update_data["password_hash"] = hash_password(update_data["password"])
        del update_data["password"]  # Remove plain text password

    unset_data = {}
    if update_data.get("is_active") is True:
        # Reactivating a previously deactivated/exited user must also clear revocation markers.
        update_data["status"] = "active"
        update_data["access_revoked"] = False
        existing_user = await db.team_users.find_one(
            {"id": user_id}, {"_id": 0, "role": 1, "transfer_snapshot": 1}
        )
        if existing_user and existing_user.get("role") == "past_member":
            restored_role = ((existing_user.get("transfer_snapshot") or {}).get("previous_role")) or "team_member"
            update_data["role"] = restored_role
        unset_data = {
            "deactivated_at": "",
            "deactivated_by": "",
            "access_revoked_at": "",
            "leaving_date": "",
            "exit_type": "",
            "exit_reason": "",
            "notice_period_served": "",
            "exit_checklist": "",
        }
    elif update_data.get("is_active") is False:
        update_data.setdefault("status", "inactive")
        update_data.setdefault("deactivated_at", datetime.now(timezone.utc).isoformat())

    update_ops = {}
    if update_data:
        update_ops["$set"] = update_data
    if unset_data:
        update_ops["$unset"] = unset_data

    if update_ops:
        await db.team_users.update_one({"id": user_id}, update_ops)
    return {"message": "User updated"}

@router.delete("/team-users/{user_id}")
async def delete_team_user(user_id: str, user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can delete team users")
    
    await db.team_users.delete_one({"id": user_id})
    return {"message": "User deleted"}


# ── Transfer & Deactivate ─────────────────────────────────────────────
# Off-boards a team user by reassigning all their live work to a target
# team user, then blocking their login. The move is reversible for
# `UNDO_WINDOW_DAYS` via `/team-users/{id}/undo-transfer`.
UNDO_WINDOW_DAYS = 30


class TransferDeactivateRequest(BaseModel):
    target_user_id: str
    reason: Optional[str] = None


@router.post("/team-users/{user_id}/transfer-deactivate")
async def transfer_and_deactivate_user(
    user_id: str,
    payload: TransferDeactivateRequest,
    user: dict = Depends(get_current_user),
):
    """Reassign a team user's live schools + open support queries to a
    target team user, then block the source user's login. All moved doc
    ids are snapshotted so the operation can be undone."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can transfer users")
    if user_id == payload.target_user_id:
        raise HTTPException(status_code=400, detail="Cannot transfer a user to themselves")

    source = await db.team_users.find_one({"id": user_id})
    if not source:
        raise HTTPException(status_code=404, detail="Source user not found")
    target = await db.team_users.find_one({"id": payload.target_user_id})
    if not target:
        raise HTTPException(status_code=404, detail="Target user not found")
    if target.get("is_active") is False:
        raise HTTPException(status_code=400, detail="Target user is inactive")

    now = datetime.now(timezone.utc).isoformat()
    target_id = payload.target_user_id
    target_name = target.get("name") or target.get("email")

    # 1. Reassign school_inquiries (assigned_to)
    school_ids = [
        s["id"] async for s in db.school_inquiries.find(
            {"assigned_to": user_id}, {"id": 1, "_id": 0},
        )
    ]
    if school_ids:
        await db.school_inquiries.update_many(
            {"id": {"$in": school_ids}},
            {"$set": {"assigned_to": target_id, "assigned_to_name": target_name}},
        )

    # 2. Reassign OPEN support queries (leave resolved/closed ones on the
    # original owner so history is preserved)
    open_query_ids = [
        q["id"] async for q in db.support_queries.find(
            {"assigned_to": user_id, "status": {"$nin": ["resolved", "closed"]}},
            {"id": 1, "_id": 0},
        )
    ]
    if open_query_ids:
        await db.support_queries.update_many(
            {"id": {"$in": open_query_ids}},
            {"$set": {"assigned_to": target_id, "assigned_to_name": target_name}},
        )

    # 3. Deactivate & stamp
    snapshot = {
        "target_user_id": target_id,
        "school_ids": school_ids,
        "support_query_ids": open_query_ids,
        "moved_at": now,
    }
    await db.team_users.update_one(
        {"id": user_id},
        {"$set": {
            "is_active": False,
            "deactivated_at": now,
            "deactivated_by": user.get("id"),
            "transferred_to": target_id,
            "transfer_reason": payload.reason or "",
            "transfer_snapshot": snapshot,
        }},
    )

    return {
        "message": f"Transferred {len(school_ids)} school(s) and {len(open_query_ids)} open queries to {target_name}",
        "schools_transferred": len(school_ids),
        "queries_transferred": len(open_query_ids),
        "target_name": target_name,
        "undo_deadline_days": UNDO_WINDOW_DAYS,
    }


@router.post("/team-users/{user_id}/undo-transfer")
async def undo_transfer(user_id: str, user: dict = Depends(get_current_user)):
    """Reverse a previous transfer if still within the undo window."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can undo transfers")

    source = await db.team_users.find_one({"id": user_id})
    if not source:
        raise HTTPException(status_code=404, detail="User not found")
    snapshot = source.get("transfer_snapshot") or None
    if not snapshot:
        raise HTTPException(status_code=400, detail="No transfer to undo for this user")

    moved_at = snapshot.get("moved_at")
    try:
        moved_dt = datetime.fromisoformat(moved_at.replace("Z", "+00:00")) if moved_at else None
    except Exception:
        moved_dt = None
    if not moved_dt:
        raise HTTPException(status_code=400, detail="Snapshot is missing a valid timestamp")
    age_days = (datetime.now(timezone.utc) - moved_dt).days
    if age_days > UNDO_WINDOW_DAYS:
        raise HTTPException(status_code=400, detail=f"Undo window expired ({age_days} days > {UNDO_WINDOW_DAYS})")

    source_name = source.get("name") or source.get("email")
    school_ids = snapshot.get("school_ids") or []
    query_ids = snapshot.get("support_query_ids") or []

    if school_ids:
        await db.school_inquiries.update_many(
            {"id": {"$in": school_ids}},
            {"$set": {"assigned_to": user_id, "assigned_to_name": source_name}},
        )
    if query_ids:
        await db.support_queries.update_many(
            {"id": {"$in": query_ids}},
            {"$set": {"assigned_to": user_id, "assigned_to_name": source_name}},
        )

    restore_fields = {"is_active": True, "status": "active", "access_revoked": False}
    if snapshot.get("previous_role_id"):
        restore_fields["role_id"] = snapshot["previous_role_id"]
    if snapshot.get("previous_role"):
        restore_fields["role"] = snapshot["previous_role"]
    if snapshot.get("previous_permissions"):
        restore_fields["permissions"] = snapshot["previous_permissions"]

    await db.team_users.update_one(
        {"id": user_id},
        {"$set": restore_fields,
         "$unset": {
             "deactivated_at": "",
             "deactivated_by": "",
             "transferred_to": "",
             "transfer_reason": "",
             "transfer_snapshot": "",
             "leaving_date": "",
             "exit_type": "",
             "exit_reason": "",
             "notice_period_served": "",
             "exit_checklist": "",
             "access_revoked_at": "",
         }},
    )

    return {
        "message": f"Undid transfer — {len(school_ids)} school(s) and {len(query_ids)} queries restored to {source_name}",
        "schools_restored": len(school_ids),
        "queries_restored": len(query_ids),
    }


class EmployeeExitRequest(BaseModel):
    leaving_date: str
    exit_type: str  # "voluntary" | "performance_termination"
    exit_reason: str
    notice_period_served: bool = False
    exit_checklist: dict = Field(default_factory=dict)
    target_user_id: Optional[str] = None


@router.post("/team-users/{user_id}/exit")
async def record_employee_exit(
    user_id: str,
    payload: EmployeeExitRequest,
    user: dict = Depends(get_current_user),
):
    """Record employee leaving/termination with exit checklist and immediately revoke ALL portal access."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can process employee exit")
    if not (payload.leaving_date or "").strip():
        raise HTTPException(status_code=400, detail="Leaving date is required")
    if payload.exit_type not in ("voluntary", "performance_termination"):
        raise HTTPException(status_code=400, detail="exit_type must be 'voluntary' or 'performance_termination'")
    if not (payload.exit_reason or "").strip():
        raise HTTPException(status_code=400, detail="Exit reason is required")

    source = await db.team_users.find_one({"id": user_id})
    if not source:
        raise HTTPException(status_code=404, detail="User not found")

    now = datetime.now(timezone.utc).isoformat()
    school_ids: List[str] = []
    open_query_ids: List[str] = []
    target_id = (payload.target_user_id or "").strip() or None
    target_name = None

    if target_id:
        if target_id == user_id:
            raise HTTPException(status_code=400, detail="Cannot transfer work to the exiting employee")
        target = await db.team_users.find_one({"id": target_id})
        if not target or target.get("is_active") is False:
            raise HTTPException(status_code=400, detail="Target transfer user is invalid or inactive")
        target_name = target.get("name") or target.get("email")

        school_ids = [s["id"] async for s in db.school_inquiries.find({"assigned_to": user_id}, {"id": 1, "_id": 0})]
        if school_ids:
            await db.school_inquiries.update_many(
                {"id": {"$in": school_ids}},
                {"$set": {"assigned_to": target_id, "assigned_to_name": target_name}},
            )
        open_query_ids = [
            q["id"] async for q in db.support_queries.find(
                {"assigned_to": user_id, "status": {"$nin": ["resolved", "closed"]}},
                {"id": 1, "_id": 0},
            )
        ]
        if open_query_ids:
            await db.support_queries.update_many(
                {"id": {"$in": open_query_ids}},
                {"$set": {"assigned_to": target_id, "assigned_to_name": target_name}},
            )

    checklist = dict(payload.exit_checklist or {})
    checklist["access_revoked"] = True
    exit_status = "voluntary_exit" if payload.exit_type == "voluntary" else "terminated"
    snapshot = {
        "target_user_id": target_id,
        "school_ids": school_ids,
        "support_query_ids": open_query_ids,
        "previous_role_id": source.get("role_id", ""),
        "previous_role": source.get("role", "team_member"),
        "previous_permissions": list(source.get("permissions") or []),
        "moved_at": now,
    }

    revocation_fields = {
        "is_active": False,
        "status": exit_status,
        "role": "past_member",
        "role_id": "",
        "permissions": [],
        "access_revoked": True,
        "access_revoked_at": now,
        "leaving_date": payload.leaving_date.strip(),
        "exit_type": payload.exit_type,
        "exit_reason": payload.exit_reason.strip(),
        "notice_period_served": bool(payload.notice_period_served),
        "exit_checklist": checklist,
        "deactivated_at": now,
        "deactivated_by": user.get("id"),
        "transferred_to": target_id,
        "transfer_reason": payload.exit_reason.strip(),
        "transfer_snapshot": snapshot,
    }
    await db.team_users.update_one({"id": user_id}, {"$set": revocation_fields})

    # Mirror revocation onto users collection if mirrored there
    await db.users.update_many(
        {"$or": [{"id": user_id}, {"email": source.get("email")}]},
        {"$set": {
            "is_active": False,
            "status": exit_status,
            "role_id": "",
            "permissions": [],
            "access_revoked": True,
            "leaving_date": payload.leaving_date.strip(),
            "exit_type": payload.exit_type,
            "exit_reason": payload.exit_reason.strip(),
            "notice_period_served": bool(payload.notice_period_served),
            "exit_checklist": checklist,
            "deactivated_at": now,
        }},
    )

    return {
        "message": f"Employee exit processed ({'Voluntary Exit' if payload.exit_type == 'voluntary' else 'Performance Termination'}) and all portal access revoked.",
        "exit_type": payload.exit_type,
        "leaving_date": payload.leaving_date.strip(),
        "access_revoked": True,
        "schools_transferred": len(school_ids),
        "queries_transferred": len(open_query_ids),
    }


@router.get("/team-users/past/list")
async def list_past_team_users(user: dict = Depends(get_current_user)):
    """Deactivated team users, most recently off-boarded first, with the
    target user's display name resolved for the UI."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")

    docs = await db.team_users.find(
        {"is_active": False, "deactivated_at": {"$exists": True}},
        {"_id": 0, "password_hash": 0},
    ).sort("deactivated_at", -1).to_list(500)

    # Resolve transferred_to → name in one round-trip
    target_ids = list({d.get("transferred_to") for d in docs if d.get("transferred_to")})
    lookup = {}
    if target_ids:
        async for t in db.team_users.find({"id": {"$in": target_ids}}, {"_id": 0, "id": 1, "name": 1}):
            lookup[t["id"]] = t.get("name")
    for d in docs:
        d["transferred_to_name"] = lookup.get(d.get("transferred_to"))
        moved = (d.get("transfer_snapshot") or {}).get("moved_at") or d.get("deactivated_at")
        d["can_undo"] = False
        if moved:
            try:
                moved_dt = datetime.fromisoformat(moved.replace("Z", "+00:00"))
                d["can_undo"] = (datetime.now(timezone.utc) - moved_dt).days <= UNDO_WINDOW_DAYS
            except Exception:
                pass
    return docs


@router.post("/team-users/login")
async def team_user_login(data: AdminLogin):
    team_user = await _find_team_user_by_login(data.email)
    if not team_user:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    if not bcrypt.checkpw(data.password.encode('utf-8'), team_user.get("password_hash", "").encode('utf-8')):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    if is_team_user_deactivated(team_user):
        raise HTTPException(status_code=401, detail="User account is disabled")

    role_doc = (
        await db.roles.find_one({"id": team_user["role_id"]}, {"_id": 0})
        if team_user.get("role_id")
        else None
    )
    effective_role, role_name, merged_perms, full_access, is_ro = _resolve_team_user_role_fields(team_user, role_doc)

    acct_flag = is_accountant_user({**team_user, "role": effective_role, "role_name": role_name})
    access_token = create_access_token(data={
        "sub": team_user["email"],
        "role": effective_role,
        "user_id": team_user["id"],
        "read_only": is_ro,
    })
    
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": team_user["id"],
            "email": team_user["email"],
            "name": team_user["name"],
            "username": team_user["username"],
            "role": effective_role,
            "role_name": role_name,
            "user_type": team_user.get("user_type", "team_user"),
            "is_accountant": acct_flag,
            "grants_full_access": full_access,
            "read_only": is_ro,
            "is_read_only": is_ro,
            "permissions": merged_perms,
        }
    }

@router.get("/roles")
async def get_roles(user: dict = Depends(get_current_user)):
    """Get all roles"""
    roles = await db.roles.find({}, {"_id": 0}).sort("created_at", 1).to_list(100)
    return roles

@router.post("/roles")
async def create_role(data: dict, user: dict = Depends(get_current_user)):
    """Create a new role"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can create roles")
    
    # Check if role name already exists
    existing = await db.roles.find_one({"name": data.get("name")})
    if existing:
        raise HTTPException(status_code=400, detail="Role with this name already exists")
    
    role = Role(
        name=data.get("name", ""),
        description=data.get("description", ""),
        permissions=data.get("permissions", []),
        kpis=data.get("kpis", []),
        is_system=data.get("is_system", False),
        is_active=data.get("is_active", True),
        grants_full_access=data.get("grants_full_access", False),
    )
    
    doc = role.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    await db.roles.insert_one(doc)
    
    return role

@router.patch("/roles/{role_id}")
async def update_role(role_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update a role (including system roles - only permissions can be updated for system roles)"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can update roles")
    
    role = await db.roles.find_one({"id": role_id}, {"_id": 0})
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    
    # For system roles, only allow updating permissions, description, and kpis
    if role.get("is_system"):
        allowed_fields = ["permissions", "description", "kpis"]
        update_data = {k: v for k, v in data.items() if k in allowed_fields and v is not None}
    else:
        update_data = {k: v for k, v in data.items() if v is not None and k not in ["id", "created_at"]}
    
    if update_data:
        update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
        await db.roles.update_one({"id": role_id}, {"$set": update_data})
    
    role = await db.roles.find_one({"id": role_id}, {"_id": 0})
    return role

@router.delete("/roles/{role_id}")
async def delete_role(role_id: str, user: dict = Depends(get_current_user)):
    """Delete a role (non-system roles only)"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can delete roles")
    
    # Check if it's a system role
    role = await db.roles.find_one({"id": role_id})
    if role and role.get("is_system"):
        raise HTTPException(status_code=400, detail="Cannot delete system roles")
    
    # Check if any users are assigned to this role
    users_with_role = await db.team_users.count_documents({"role_id": role_id})
    if users_with_role > 0:
        raise HTTPException(status_code=400, detail=f"Cannot delete role. {users_with_role} users are assigned to it.")
    
    await db.roles.delete_one({"id": role_id})
    return {"message": "Role deleted"}

@router.post("/center-users")
async def create_center_user(data: CenterUserCreate, user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can create center users")
    
    # Check if email already exists
    existing = await db.center_users.find_one({"email": data.email})
    if existing:
        raise HTTPException(status_code=400, detail="Email already exists")
    
    # Hash password
    hashed_password = bcrypt.hashpw(data.password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    
    center_user = CenterUser(
        center_id=data.center_id,
        center_name=data.center_name,
        email=data.email,
        name=data.name,
        hashed_password=hashed_password
    )
    
    await db.center_users.insert_one(center_user.model_dump())
    return {"message": "Center user created", "id": center_user.id}

@router.get("/center-users")
async def list_center_users(user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can view center users")
    
    users = await db.center_users.find({}, {"_id": 0, "hashed_password": 0}).to_list(100)
    return users

@router.delete("/center-users/{user_id}")
async def delete_center_user(user_id: str, user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only admins can delete center users")
    
    await db.center_users.delete_one({"id": user_id})
    return {"message": "Center user deleted"}
def _is_usable_email(email: Optional[str]) -> bool:
    e = (email or "").strip().lower()
    if not e or "@" not in e or "." not in e.split("@", 1)[1]:
        return False
    if e.endswith("@student.oll") or e.endswith("@oll.local") or e.endswith("@example.com"):
        return False
    if e.startswith("discover+") and e.endswith("@oll.co"):
        return False
    if e.startswith(("noreply@", "no-reply@", "placeholder@")):
        return False
    return True


def _mask_email(email: str) -> str:
    e = (email or "").strip()
    if "@" not in e:
        return e
    local, dom = e.split("@", 1)
    if len(local) <= 2:
        return f"{local[0]}***@{dom}" if local else f"***@{dom}"
    return f"{local[:2]}***@{dom}"


async def _lookup_email_for_phone(phone: str, user_type: str = "") -> str:
    """Find a real (non-placeholder) email associated with `phone` in MongoDB."""
    p10 = _normalize_phone(phone)
    variants = [phone]
    if len(p10) == 10 and p10.isdigit():
        cond_phone = lambda f: {"$or": [{f: phone}, {f: {"$regex": f"{p10}$"}}]}
    else:
        cond_phone = lambda f: {f: phone}

    if user_type == "educator":
        sources = [
            ("educators", "phone", "email"),
            ("educator_applications", "phone", "email"),
            ("users", "phone", "email"),
        ]
    elif user_type == "school":
        sources = [
            ("school_inquiries", "phone", "email"),
            ("users", "phone", "email"),
        ]
    elif user_type == "school_student":
        sources = [
            ("school_student_payments", "phone", "email"),
            ("student_inquiries", "phone", "email"),
            ("users", "phone", "email"),
        ]
    elif user_type == "summer_camp":
        sources = [
            ("summer_camp_bookings", "parent_phone", "parent_email"),
            ("summer_camp_bookings", "phone", "email"),
            ("users", "phone", "email"),
        ]
    else:
        sources = [
            ("student_inquiries", "phone", "email"),
            ("shop_orders", "customer_phone", "customer_email"),
            ("shop_orders", "phone", "email"),
            ("summer_camp_bookings", "parent_phone", "parent_email"),
            ("school_student_payments", "phone", "email"),
            ("users", "phone", "email"),
        ]

    for col, pfield, efield in sources:
        try:
            docs = await db[col].find(cond_phone(pfield), {"_id": 0, efield: 1}).sort("created_at", -1).limit(5).to_list(5)
            for doc in docs:
                cand = (doc.get(efield) or "").strip().lower()
                if _is_usable_email(cand):
                    return cand
        except Exception:
            continue
    return ""


@router.post("/auth/send-otp")
async def send_otp(data: OTPRequest):
    import random
    import httpx

    # Rate limiting — enforce cooldown between sends
    allowed, reason = await otp_send_allowed(data.phone)
    if not allowed:
        raise HTTPException(status_code=429, detail=reason)

    # Summer Camp parent login — validate phone against confirmed bookings
    if data.user_type == "summer_camp":
        phone_clean = data.phone.replace("+91", "").replace(" ", "").strip()
        booking = await db.summer_camp_bookings.find_one(
            {
                "parent_phone": {"$regex": f"{phone_clean}$"},
                "crm_status": {"$in": ["converted", "payment_offline"]},
            },
            {"_id": 0},
        )
        if not booking:
            raise HTTPException(
                status_code=400,
                detail="No confirmed Summer Camp booking found for this phone number. Please ensure you have completed your booking.",
            )

    # Generate cryptographically random 4-digit OTP (only persisted once a channel succeeds)
    otp = str(random.SystemRandom().randint(1000, 9999))

    # Resolve real email (caller-supplied first, otherwise DB lookup by phone)
    target_email = (data.email or "").strip().lower()
    if not _is_usable_email(target_email):
        target_email = await _lookup_email_for_phone(data.phone, data.user_type)

    # AiSensy WhatsApp API Integration
    AISENSY_API_KEY = os.environ.get("AISENSY_API_KEY", "")

    if not AISENSY_API_KEY:
        if _is_usable_email(target_email) and await _send_otp_via_email(target_email, otp):
            await otp_store_new(data.phone, otp)
            masked = _mask_email(target_email)
            return {"message": f"OTP sent to your email ({masked})", "sent": True, "channel": "email", "masked_email": masked}
        raise HTTPException(status_code=422, detail="WhatsApp OTP is unavailable. Please enter your email address to receive the OTP.")

    try:
        # Format phone number for AiSensy (country code without '+', default 91 for 10-digit Indian numbers)
        raw_phone = str(data.phone or "").strip()
        digits = "".join(c for c in raw_phone if c.isdigit())
        if raw_phone.startswith("+"):
            phone_number = digits
        elif len(digits) == 10:
            phone_number = f"91{digits}"
        elif len(digits) == 11 and digits.startswith("0"):
            phone_number = f"91{digits[1:]}"
        else:
            phone_number = digits

        aisensy_url = "https://backend.aisensy.com/campaign/t1/api/v2"

        payload = {
            "apiKey": AISENSY_API_KEY,
            "campaignName": "otp",
            "destination": phone_number,
            "userName": "Clone Futura Live Solutions Ltd",
            "templateParams": [otp],
            "source": "OLL Platform",
            "media": {},
            "buttons": [
                {
                    "type": "button",
                    "sub_type": "url",
                    "index": 0,
                    "parameters": [
                        {
                            "type": "text",
                            "text": otp
                        }
                    ]
                }
            ],
            "carouselCards": [],
            "location": {},
            "attributes": {},
            "paramsFallbackValue": {
                "FirstName": otp
            }
        }

        has_email = _is_usable_email(target_email)
        # Dispatch email in parallel only when user explicitly passed an email;
        # otherwise use looked-up email as fallback if AiSensy fails.
        explicit_email = _is_usable_email(data.email)
        email_task = asyncio.create_task(_send_otp_via_email(target_email, otp)) if explicit_email else None

        async with httpx.AsyncClient() as client:
            response = await client.post(aisensy_url, json=payload, timeout=20.0)
            resp_body = {}
            try:
                resp_body = response.json()
            except Exception:
                resp_body = {}
            # AiSensy can return HTTP 200 even for errors — must check body too.
            wa_ok = response.status_code == 200 and (
                str(resp_body.get("success", "")).lower() == "true"
                or bool(resp_body.get("submitted_message_id"))
            )
            email_ok = False
            if email_task is not None:
                try:
                    email_ok = await email_task
                except Exception:
                    email_ok = False

            if wa_ok and email_ok:
                await otp_store_new(data.phone, otp)
                masked = _mask_email(target_email)
                print(f"AiSensy + email OTP sent to {phone_number} / {target_email}")
                return {"message": f"OTP sent to your WhatsApp and email ({masked})", "sent": True, "channel": "whatsapp+email", "masked_email": masked}
            if wa_ok:
                await otp_store_new(data.phone, otp)
                print(f"AiSensy OTP sent successfully to {phone_number}")
                return {"message": "OTP sent via WhatsApp", "sent": True, "channel": "whatsapp"}

            # WhatsApp failed — check email result or send via looked-up email fallback
            print(f"AiSensy API error: {response.status_code} - {response.text}")
            if email_ok:
                await otp_store_new(data.phone, otp)
                masked = _mask_email(target_email)
                return {"message": f"WhatsApp OTP unavailable — OTP sent to your email ({masked})", "sent": True, "channel": "email", "masked_email": masked}

            if not explicit_email and has_email:
                sent_via_email = await _send_otp_via_email(target_email, otp)
                if sent_via_email:
                    await otp_store_new(data.phone, otp)
                    masked = _mask_email(target_email)
                    return {"message": f"WhatsApp OTP unavailable — OTP sent to your email ({masked})", "sent": True, "channel": "email", "masked_email": masked}

            # Do NOT return 502/503 here — frontend BackendFailover treats 502/503 as a dead server.
            if "WhatsApp Conversation Credits" in str(resp_body) or resp_body.get("errorCode") == 402:
                raise HTTPException(
                    status_code=422,
                    detail="WhatsApp OTP is temporarily unavailable. Please enter your email address below to receive your OTP.",
                )
            err_msg = resp_body.get("message") or resp_body.get("errorMessage") or resp_body.get("error")
            raise HTTPException(
                status_code=422,
                detail=f"Failed to send WhatsApp OTP ({err_msg}). Please enter your email address to receive your OTP." if err_msg else "Failed to send OTP. Please enter your email address or try again.",
            )

    except HTTPException:
        raise
    except Exception as e:
        print(f"AiSensy error: {str(e)}")
        if _is_usable_email(target_email):
            sent_via_email = await _send_otp_via_email(target_email, otp)
            if sent_via_email:
                await otp_store_new(data.phone, otp)
                masked = _mask_email(target_email)
                return {"message": f"OTP sent to your email ({masked})", "sent": True, "channel": "email", "masked_email": masked}
        raise HTTPException(status_code=422, detail="Failed to send WhatsApp OTP. Please enter your email address to receive your OTP.")


async def _send_otp_via_email(email: Optional[str], otp: str) -> bool:
    """Email fallback for OTP. Returns True on success, False otherwise.
    Does not raise — caller decides what to do on failure."""
    if not email or "@" not in email:
        return False
    try:
        from .shared import ensure_resend_api_key
        import resend
        configured = await ensure_resend_api_key()
        if not configured:
            return False
        html = f"""
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
          <div style="background: linear-gradient(135deg, #1E3A5F 0%, #D63031 100%); padding: 22px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0; font-size: 24px; font-weight: 800;">OLL</h1>
            <p style="color: #f0f0f0; margin: 4px 0 0 0; font-size: 13px;">Your verification code</p>
          </div>
          <div style="background: #ffffff; padding: 26px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px; text-align: center;">
            <p style="color: #444; margin: 0 0 14px 0;">Enter this 4-digit code to verify your phone number:</p>
            <div style="font-size: 42px; font-weight: 800; color: #1E3A5F; letter-spacing: 14px; padding: 14px 0; background: #f5f7fa; border-radius: 10px; font-family: 'Courier New', monospace;">{otp}</div>
            <p style="color: #888; font-size: 12px; margin-top: 16px;">This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
          </div>
        </div>
        """
        params = {
            "from": "OLL Team <no-reply@oll.co>",
            "to": [email.strip().lower()],
            "subject": f"Your OLL verification code: {otp}",
            "html": html,
            "reply_to": "info@oll.co",
        }
        await asyncio.to_thread(resend.Emails.send, params)
        print(f"[OTP] Sent fallback email OTP to {email}")
        return True
    except Exception as e:
        print(f"[OTP] Email fallback failed: {e}")
        return False

@router.post("/auth/verify-otp")
async def verify_otp(data: OTPVerify):
    success, error_msg = await otp_verify(data.phone, data.otp)
    if not success:
        raise HTTPException(status_code=400, detail=error_msg)

    # Issue a phone-scoped portal token so downstream `/user/*` and
    # `/school-student/*` calls can prove ownership (SEC-001 fix).
    portal_token = create_portal_token(data.phone)
    # Summer Camp parent — return booking data directly
    if data.user_type == "summer_camp":
        phone_clean = data.phone.replace("+91", "").replace(" ", "").strip()
        booking = await db.summer_camp_bookings.find_one(
            {
                "parent_phone": {"$regex": f"{phone_clean}$"},
                "crm_status": {"$in": ["converted", "payment_offline"]},
            },
            {"_id": 0},
        )
        return {
            "verified": True,
            "phone": data.phone,
            "user_type": "summer_camp",
            "user": booking,
            "is_registered": booking is not None,
            "portal_token": portal_token,
        }
    
    # Find or create user based on phone and type
    collection_map = {
        "student": "student_inquiries",
        "educator": "educator_applications", 
        "school": "school_inquiries",
        "school_student": "school_student_payments"
    }
    collection = collection_map.get(data.user_type, "student_inquiries")
    
    # Find user's bookings/applications (match exact phone or last-10-digit variant)
    p10 = _normalize_phone(data.phone)
    phone_filter = (
        {"$or": [{"phone": data.phone}, {"phone": {"$regex": f"{p10}$"}}]}
        if len(p10) == 10 and p10.isdigit()
        else {"phone": data.phone}
    )
    user_data = await db[collection].find_one(phone_filter, {"_id": 0})
    
    # Get all bookings for this phone
    bookings = await db[collection].find(phone_filter, {"_id": 0}).sort("created_at", -1).to_list(10)
    
    # For school_student, include payment details
    if data.user_type == "school_student":
        return {
            "verified": True,
            "phone": data.phone,
            "user_type": data.user_type,
            "name": user_data.get("student_name") if user_data else None,
            "email": user_data.get("email") if user_data else None,
            "grade": user_data.get("grade") if user_data else None,
            "division": user_data.get("division") if user_data else None,
            "school_name": user_data.get("school_name") if user_data else None,
            "payments": bookings,
            "is_registered": user_data is not None,
            "portal_token": portal_token,
        }
    
    return {
        "verified": True,
        "phone": data.phone,
        "user_type": data.user_type,
        "name": user_data.get("name") or user_data.get("contact_name") if user_data else None,
        "email": user_data.get("email") if user_data else None,
        "bookings": bookings,
        "is_registered": user_data is not None,
        "portal_token": portal_token,
    }

# ── Forgot & Reset Password ───────────────────────────────────────────────────
from routes.auth import (
    forgot_password as handle_forgot_password,
    verify_reset_otp as handle_verify_reset_otp,
    reset_password as handle_reset_password,
    ForgotPasswordRequest,
    VerifyResetOTPRequest,
    ResetPasswordRequest,
)

@router.post("/auth/forgot-password")
async def users_forgot_password(data: ForgotPasswordRequest, request: Request):
    return await handle_forgot_password(data, request)

@router.post("/auth/verify-reset-otp")
async def users_verify_reset_otp(data: VerifyResetOTPRequest):
    return await handle_verify_reset_otp(data)

@router.post("/auth/reset-password")
async def users_reset_password(data: ResetPasswordRequest):
    return await handle_reset_password(data)


@router.get("/user/bookings/{phone}")
async def get_user_bookings(
    phone: str,
    user_type: str = "student",
    token_phone: str = Depends(get_portal_phone),
):
    assert_portal_owns_phone(token_phone, phone)
    collection_map = {
        "student": "student_inquiries",
        "educator": "educator_applications",
        "school": "school_inquiries"
    }
    collection = collection_map.get(user_type, "student_inquiries")
    bookings = await db[collection].find({"phone": phone}, {"_id": 0}).sort("created_at", -1).to_list(20)
    return bookings

@router.post("/user/reschedule")
async def reschedule_booking(data: dict, token_phone: str = Depends(get_portal_phone)):
    collection_map = {
        "student": "student_inquiries",
        "educator": "educator_applications",
        "school": "school_inquiries"
    }
    collection = collection_map.get(data.get("user_type", "student"), "student_inquiries")

    booking_id = data.get("booking_id")
    new_date = data.get("new_date")
    new_time = data.get("new_time")

    if not booking_id or not new_date or not new_time:
        raise HTTPException(status_code=400, detail="Missing required fields")

    # Ownership check — the token phone must match the booking's phone
    booking = await db[collection].find_one({"id": booking_id}, {"_id": 0, "phone": 1})
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    assert_portal_owns_phone(token_phone, booking.get("phone", ""))

    update_data = {
        "demo_date" if data.get("user_type") == "student" else "meeting_date": new_date,
        "demo_time" if data.get("user_type") == "student" else "meeting_time": new_time,
        "status": "rescheduled",
        "updated_at": datetime.now(timezone.utc).isoformat()
    }

    await db[collection].update_one({"id": booking_id}, {"$set": update_data})
    return {"message": "Booking rescheduled successfully"}

@router.post("/user/cancel-booking")
async def cancel_booking(data: dict, token_phone: str = Depends(get_portal_phone)):
    """Cancel a booking with reason"""
    collection_map = {
        "student": "student_inquiries",
        "educator": "educator_applications",
        "school": "school_inquiries"
    }
    collection = collection_map.get(data.get("user_type", "student"), "student_inquiries")

    booking_id = data.get("booking_id")
    reason = data.get("reason", "not specified")

    if not booking_id:
        raise HTTPException(status_code=400, detail="Missing booking_id")

    # Ownership check — the token phone must match the booking's phone
    booking = await db[collection].find_one({"id": booking_id}, {"_id": 0, "phone": 1})
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    assert_portal_owns_phone(token_phone, booking.get("phone", ""))
    
    update_data = {
        "status": "cancelled",
        "cancellation_reason": reason,
        "cancelled_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db[collection].update_one({"id": booking_id}, {"$set": update_data})
    return {"message": "Booking cancelled successfully"}

@router.get("/school-student/profile/{phone}")
async def get_school_student_profile(phone: str, token_phone: str = Depends(get_portal_phone)):
    """Get school student profile and payment history"""
    assert_portal_owns_phone(token_phone, phone)
    # Find all payments for this phone
    payments = await db.school_student_payments.find(
        {"phone": phone}, 
        {"_id": 0}
    ).sort("created_at", -1).to_list(50)
    
    if not payments:
        raise HTTPException(status_code=404, detail="No records found for this phone number")
    
    # Get the most recent record for profile info
    latest = payments[0]
    
    return {
        "phone": phone,
        "student_name": latest.get("student_name", ""),
        "email": latest.get("email", ""),
        "grade": latest.get("grade", ""),
        "division": latest.get("division", ""),
        "school_name": latest.get("school_name", ""),
        "school_id": latest.get("school_id", ""),
        "payments": payments
    }

@router.patch("/school-student/profile/{phone}")
async def update_school_student_profile(phone: str, data: dict, token_phone: str = Depends(get_portal_phone)):
    """Update school student profile details"""
    assert_portal_owns_phone(token_phone, phone)
    allowed_fields = ["student_name", "email", "grade", "division"]
    update_data = {k: v for k, v in data.items() if k in allowed_fields and v is not None}
    
    if not update_data:
        raise HTTPException(status_code=400, detail="No valid fields to update")
    
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    # Update all payment records for this phone
    result = await db.school_student_payments.update_many(
        {"phone": phone},
        {"$set": update_data}
    )
    
    if result.modified_count == 0:
        raise HTTPException(status_code=404, detail="No records found for this phone number")
    
    return {"message": "Profile updated successfully", "modified_count": result.modified_count}

@router.get("/school-student/receipt/{payment_id}")
async def get_school_student_receipt(payment_id: str, token_phone: str = Depends(get_portal_phone)):
    """Get a specific payment receipt"""
    payment = await db.school_student_payments.find_one(
        {"id": payment_id},
        {"_id": 0}
    )

    if not payment:
        raise HTTPException(status_code=404, detail="Payment not found")

    # Ownership check — the token phone must match the payment's phone
    assert_portal_owns_phone(token_phone, payment.get("phone", ""))

    # Only return paid payments as receipts
    if payment.get("status") != "PAID":
        raise HTTPException(status_code=400, detail="Receipt only available for completed payments")
    
    return {
        "receipt_id": payment.get("id"),
        "student_name": payment.get("student_name"),
        "phone": payment.get("phone"),
        "email": payment.get("email"),
        "school_name": payment.get("school_name"),
        "grade": payment.get("grade"),
        "division": payment.get("division"),
        "skill": payment.get("skill"),
        "amount": payment.get("amount"),
        "status": payment.get("status"),
        "cf_order_id": payment.get("cf_order_id"),
        "payment_time": payment.get("payment_time") or payment.get("synced_at"),
        "created_at": payment.get("created_at")
    }



# ── My Team (manager & admin view) ────────────────────────────────────────────
@router.get("/team/my-team")
async def get_my_team(user: dict = Depends(get_current_user)):
    """Return the team the current user manages.

    - **admin** (from `admins` collection): sees every team_user
    - **manager** (any team_user is `reports_to = current user`): sees those direct reports
    - **regular member**: empty list

    Each row includes real-time stats:
      - `tasks_assigned_open` (not completed & not pending_approval)
      - `tasks_pending_approval`
      - `tasks_completed`
      - `projects_leading`
      - `projects_member_of`
    """
    uid = user.get("id") or ""
    # A user is "team-admin" if they exist in the admins collection OR their
    # role is admin / super_admin (a team_user promoted via Users & Roles).
    # Without this second check, promoting a team_user to admin would still
    # limit them to their direct reports.
    is_admin_user = (
        bool(await db.admins.find_one({"id": uid}, {"_id": 0, "id": 1}))
        or has_full_admin_access(user)
        or has_permission(user, "users")
    )

    if is_admin_user:
        # Admin sees everyone
        members = await db.team_users.find({"is_active": {"$ne": False}}, {"_id": 0, "password_hash": 0, "password": 0}).to_list(1000)
        scope = "admin"
    else:
        members = await db.team_users.find({"reports_to": uid, "is_active": {"$ne": False}}, {"_id": 0, "password_hash": 0, "password": 0}).to_list(1000)
        scope = "manager" if members else "none"

    # Batch-enrich all members in 4 parallel queries instead of N*8 sequential lookups
    member_ids = [m.get("id") for m in members if m.get("id")]
    role_ids = list({m.get("role_id") for m in members if m.get("role_id")})
    mgr_ids = list({m.get("reports_to") for m in members if m.get("reports_to")})

    roles_task = (
        db.roles.find({"id": {"$in": role_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(role_ids) + 10)
        if role_ids else asyncio.sleep(0, result=[])
    )
    mgr_tu_task = (
        db.team_users.find({"id": {"$in": mgr_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(mgr_ids) + 10)
        if mgr_ids else asyncio.sleep(0, result=[])
    )
    mgr_adm_task = (
        db.admins.find({"id": {"$in": mgr_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(mgr_ids) + 10)
        if mgr_ids else asyncio.sleep(0, result=[])
    )
    tasks_agg_task = (
        db.tasks.aggregate([
            {"$match": {
                "assigned_to": {"$in": member_ids},
                "_source_collection": {"$nin": ["task_comments", "milestones"]},
                "parent_task_id": {"$in": [None, ""]},
            }},
            {"$group": {
                "_id": "$assigned_to",
                "open": {"$sum": {"$cond": [{"$in": ["$status", ["pending", "in_progress", "rejected"]]}, 1, 0]}},
                "pending_approval": {"$sum": {"$cond": [{"$eq": ["$status", "pending_approval"]}, 1, 0]}},
                "completed": {"$sum": {"$cond": [{"$eq": ["$status", "completed"]}, 1, 0]}},
            }},
        ]).to_list(len(member_ids) + 10)
        if member_ids else asyncio.sleep(0, result=[])
    )
    projects_task = (
        db.projects.find(
            {"$or": [{"lead_id": {"$in": member_ids}}, {"member_ids": {"$in": member_ids}}]},
            {"_id": 0, "lead_id": 1, "member_ids": 1},
        ).to_list(1000)
        if member_ids else asyncio.sleep(0, result=[])
    )

    roles_docs, mgr_tu_docs, mgr_adm_docs, tasks_stats, project_docs = await asyncio.gather(
        roles_task, mgr_tu_task, mgr_adm_task, tasks_agg_task, projects_task
    )

    role_map = {r["id"]: r.get("name", "") for r in roles_docs if r.get("id")}
    mgr_map = {a["id"]: a.get("name", "") for a in mgr_adm_docs if a.get("id")}
    for u in mgr_tu_docs:
        if u.get("id"):
            mgr_map[u["id"]] = u.get("name", "")
    task_map = {row["_id"]: row for row in tasks_stats if row.get("_id")}

    lead_counts: dict = {}
    member_proj_counts: dict = {}
    member_id_set = set(member_ids)
    for p in project_docs:
        lid = p.get("lead_id")
        if lid and lid in member_id_set:
            lead_counts[lid] = lead_counts.get(lid, 0) + 1
        seen_in_proj = set()
        if lid and lid in member_id_set:
            seen_in_proj.add(lid)
        for pid_uid in (p.get("member_ids") or []):
            if pid_uid in member_id_set:
                seen_in_proj.add(pid_uid)
        for pid_uid in seen_in_proj:
            member_proj_counts[pid_uid] = member_proj_counts.get(pid_uid, 0) + 1

    enriched = []
    for m in members:
        mid = m.get("id")
        ts = task_map.get(mid, {})
        enriched.append({
            "id": mid,
            "name": m.get("name", ""),
            "email": m.get("email", ""),
            "phone": m.get("phone", ""),
            "role_name": role_map.get(m.get("role_id") or "") or m.get("role") or "team_member",
            "manager_name": mgr_map.get(m.get("reports_to") or "", ""),
            "reports_to": m.get("reports_to", ""),
            "is_active": m.get("is_active", True),
            "tasks_assigned_open": int(ts.get("open", 0)),
            "tasks_pending_approval": int(ts.get("pending_approval", 0)),
            "tasks_completed": int(ts.get("completed", 0)),
            "projects_leading": lead_counts.get(mid, 0),
            "projects_member_of": member_proj_counts.get(mid, 0),
        })
    # Sort: managers first, then by name
    def sort_key(row):
        # A user is a manager if any others report to them (approximate via projects_leading > 0 as proxy)
        return (0 if row["projects_leading"] > 0 else 1, row["name"].lower())
    enriched.sort(key=sort_key)
    return {
        "scope": scope,
        "current_user_id": uid,
        "is_admin": is_admin_user,
        "count": len(enriched),
        "members": enriched,
    }
