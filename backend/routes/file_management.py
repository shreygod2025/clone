"""
File Management (Drive) Module with Cloudflare R2 Storage & MongoDB Read/Write Audit Logs.

Features:
- Google Drive-like folder and file hierarchy stored in `db.file_management_items`
- Binary & text file storage on Cloudflare R2 (via S3-compatible boto3 client using env vars)
  with graceful local fallback until R2 credentials are configured in `.env`
- Per-user granular access control (`read` or `write`) on files & folders
- Admins (`admin` / `super_admin`) automatically have `read` access to view all items (and `write` only on items they own)
- Every read and write operation is logged in `db.file_management_logs`
"""
from __future__ import annotations

import asyncio
import base64
import logging
import mimetypes
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import RedirectResponse, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel

from .shared import UPLOAD_DIR, db, get_current_user, resolve_requested_actor

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/file-management", tags=["File Management"])

# ── Cloudflare R2 Configuration (loaded from .env via os.getenv) ───────
# Supports both STORAGE_* (STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID,
# STORAGE_SECRET_ACCESS_KEY, STORAGE_TOKEN, STORAGE_BUCKET, STORAGE_PUBLIC_URL)
# and legacy CLOUDFLARE_R2_* environment variable names.
DEFAULT_R2_BUCKET = "oll-admin"

CLOUDFLARE_R2_ACCOUNT_ID = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "")
CLOUDFLARE_R2_ACCESS_KEY_ID = os.getenv("STORAGE_ACCESS_KEY_ID") or os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "")
CLOUDFLARE_R2_SECRET_ACCESS_KEY = os.getenv("STORAGE_SECRET_ACCESS_KEY") or os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "")
CLOUDFLARE_R2_BUCKET_NAME = os.getenv("STORAGE_BUCKET") or os.getenv("CLOUDFLARE_R2_BUCKET_NAME", "")
CLOUDFLARE_R2_ENDPOINT_URL = os.getenv("STORAGE_ENDPOINT") or os.getenv("CLOUDFLARE_R2_ENDPOINT_URL", "")
CLOUDFLARE_R2_PUBLIC_URL = os.getenv("STORAGE_PUBLIC_URL") or os.getenv("CLOUDFLARE_R2_PUBLIC_URL", "")
CLOUDFLARE_R2_API_TOKEN = os.getenv("STORAGE_TOKEN") or os.getenv("CLOUDFLARE_R2_API_TOKEN", "")

LOCAL_FALLBACK_DIR = Path(__file__).resolve().parent.parent / "uploads" / "file_management"
LOCAL_FALLBACK_DIR.mkdir(parents=True, exist_ok=True)

_r2_client_cache: Dict[str, Any] = {"key": None, "client": None}
_r2_health_cache: Dict[str, Any] = {"ts": 0.0, "result": None}


def _r2_config() -> Dict[str, str]:
    """Read R2 env vars dynamically so changes to environment are picked up."""
    endpoint = (
        os.getenv("STORAGE_ENDPOINT")
        or os.getenv("CLOUDFLARE_R2_ENDPOINT_URL")
        or ""
    ).strip().rstrip("/")
    account_id = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "").strip()
    if not account_id and ".r2.cloudflarestorage.com" in endpoint:
        host = urlparse(endpoint).hostname or ""
        if host.endswith(".r2.cloudflarestorage.com"):
            account_id = host.split(".")[0]
    if not endpoint and account_id:
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"

    access_key = (
        os.getenv("STORAGE_ACCESS_KEY_ID")
        or os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID")
        or ""
    ).strip()
    secret_key = (
        os.getenv("STORAGE_SECRET_ACCESS_KEY")
        or os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY")
        or ""
    ).strip()
    api_token = (
        os.getenv("STORAGE_TOKEN")
        or os.getenv("CLOUDFLARE_R2_API_TOKEN")
        or ""
    ).strip()
    bucket = (
        os.getenv("STORAGE_BUCKET")
        or os.getenv("CLOUDFLARE_R2_BUCKET_NAME")
        or ""
    ).strip()
    if not bucket and endpoint and access_key and secret_key:
        bucket = DEFAULT_R2_BUCKET
    public_url = (
        os.getenv("STORAGE_PUBLIC_URL")
        or os.getenv("CLOUDFLARE_R2_PUBLIC_URL")
        or ""
    ).strip().rstrip("/")

    return {
        "account_id": account_id,
        "access_key": access_key,
        "secret_key": secret_key,
        "bucket": bucket,
        "endpoint": endpoint,
        "public_url": public_url,
        "api_token": api_token,
    }


def _is_r2_configured() -> bool:
    cfg = _r2_config()
    return bool(cfg["endpoint"] and cfg["access_key"] and cfg["secret_key"] and cfg["bucket"])


def _get_r2_client():
    """Return a cached boto3 S3 client configured for Cloudflare R2, or None if not configured."""
    if not _is_r2_configured():
        return None

    cfg = _r2_config()
    cache_key = (cfg["endpoint"], cfg["access_key"], cfg["secret_key"])
    if _r2_client_cache["key"] == cache_key and _r2_client_cache["client"] is not None:
        return _r2_client_cache["client"]

    import boto3
    from botocore.config import Config

    client = boto3.client(
        "s3",
        endpoint_url=cfg["endpoint"],
        aws_access_key_id=cfg["access_key"],
        aws_secret_access_key=cfg["secret_key"],
        region_name="auto",
        config=Config(
            signature_version="s3v4",
            connect_timeout=15,
            read_timeout=300,
            retries={"max_attempts": 3, "mode": "standard"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
    _r2_client_cache["key"] = cache_key
    _r2_client_cache["client"] = client
    return client


def _check_r2_health(force: bool = False) -> Dict[str, Any]:
    """Verify Cloudflare R2 bucket reachability (cached for 60 seconds)."""
    if not _is_r2_configured():
        return {"r2_configured": False, "r2_connected": False, "r2_error": None}

    now = time.monotonic()
    if not force and _r2_health_cache["result"] is not None and (now - _r2_health_cache["ts"]) < 60:
        return _r2_health_cache["result"]

    cfg = _r2_config()
    try:
        client = _get_r2_client()
        client.head_bucket(Bucket=cfg["bucket"])
        result = {"r2_configured": True, "r2_connected": True, "r2_error": None}
    except Exception as exc:
        logger.warning("Cloudflare R2 head_bucket failed for %s: %s", cfg["bucket"], exc)
        result = {"r2_configured": True, "r2_connected": False, "r2_error": str(exc)}

    _r2_health_cache["ts"] = now
    _r2_health_cache["result"] = result
    return result


def _sanitize_segment(name: str, fallback: str = "item") -> str:
    """Clean a filename so it is safe as a flat object key in R2 and local storage."""
    cleaned = re.sub(r"[\\/\x00-\x1f]+", "_", (name or "").strip()).strip(".")
    return cleaned[:180] if cleaned else fallback


def _build_r2_file_key(file_id: str, filename: str) -> str:
    """Build a flat top-level R2 object key (no nested subfolders) for fast direct uploads."""
    safe_name = _sanitize_segment(filename, fallback="file")
    return f"{file_id[:8]}_{safe_name}"


def _build_file_url(r2_key: str, storage_backend: str) -> str:
    """Build the direct storage URL saved in MongoDB for an uploaded file."""
    if storage_backend != "cloudflare_r2" or not r2_key:
        return ""
    cfg = _r2_config()
    if cfg["public_url"]:
        return f"{cfg['public_url']}/{r2_key}"
    if cfg["endpoint"] and cfg["bucket"]:
        return f"{cfg['endpoint']}/{cfg['bucket']}/{r2_key}"
    return ""


def _handle_r2_upload_error(exc: Exception, bucket: str, r2_key: str) -> None:
    err_resp = getattr(exc, "response", {}) or {}
    err_info = err_resp.get("Error", {}) if isinstance(err_resp, dict) else {}
    err_code = err_info.get("Code", type(exc).__name__)
    err_msg = err_info.get("Message", str(exc))
    logger.error(
        "Cloudflare R2 upload failed for bucket=%s key=%s (%s: %s)",
        bucket,
        r2_key,
        err_code,
        err_msg,
    )
    if err_code in ("AccessDenied", "403"):
        raise HTTPException(
            status_code=502,
            detail="Cloud storage write denied. Please check storage permissions.",
        )
    raise HTTPException(
        status_code=502,
        detail=f"Cloud storage upload failed ({err_code}).",
    )


def _upload_bytes(r2_key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Upload bytes to Cloudflare R2 if configured, otherwise save locally as fallback.
    Returns storage backend string ('cloudflare_r2' or 'local').
    """
    client = _get_r2_client()
    if client is not None:
        cfg = _r2_config()
        try:
            client.put_object(
                Bucket=cfg["bucket"],
                Key=r2_key,
                Body=data,
                ContentType=content_type or "application/octet-stream",
            )
            return "cloudflare_r2"
        except Exception as exc:
            _handle_r2_upload_error(exc, cfg["bucket"], r2_key)

    # Local fallback while Cloudflare R2 credentials are pending in .env
    target = LOCAL_FALLBACK_DIR / r2_key.replace("/", "__")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return "local"


def _upload_fileobj(r2_key: str, file_obj: Any, content_type: str = "application/octet-stream") -> str:
    """Stream a file-like object directly to Cloudflare R2 using parallel multipart chunks
    for large files (low RAM usage and faster uploads), or fall back to local storage.
    """
    file_obj.seek(0)
    client = _get_r2_client()
    if client is not None:
        cfg = _r2_config()
        from boto3.s3.transfer import TransferConfig

        transfer_cfg = TransferConfig(
            multipart_threshold=8 * 1024 * 1024,
            multipart_chunksize=8 * 1024 * 1024,
            max_concurrency=4,
            use_threads=True,
        )
        try:
            client.upload_fileobj(
                Fileobj=file_obj,
                Bucket=cfg["bucket"],
                Key=r2_key,
                ExtraArgs={"ContentType": content_type or "application/octet-stream"},
                Config=transfer_cfg,
            )
            return "cloudflare_r2"
        except Exception as exc:
            # Abort any partial multipart upload left for this key so R2 doesn't retain phantom MBs
            try:
                mpus = client.list_multipart_uploads(Bucket=cfg["bucket"], Prefix=r2_key)
                for u in mpus.get("Uploads") or []:
                    if u.get("Key") == r2_key:
                        client.abort_multipart_upload(
                            Bucket=cfg["bucket"], Key=r2_key, UploadId=u["UploadId"]
                        )
            except Exception:
                pass
            _handle_r2_upload_error(exc, cfg["bucket"], r2_key)

    target = LOCAL_FALLBACK_DIR / r2_key.replace("/", "__")
    target.parent.mkdir(parents=True, exist_ok=True)
    with open(target, "wb") as out_f:
        while True:
            chunk = file_obj.read(1024 * 1024)
            if not chunk:
                break
            out_f.write(chunk)
    return "local"


def _download_bytes(r2_key: str, storage_backend: str) -> bytes:
    """Fetch bytes from Cloudflare R2 or local fallback."""
    if storage_backend == "cloudflare_r2":
        client = _get_r2_client()
        if client is None:
            raise HTTPException(
                status_code=503,
                detail="Cloudflare R2 credentials are not configured in environment",
            )
        cfg = _r2_config()
        try:
            obj = client.get_object(Bucket=cfg["bucket"], Key=r2_key)
            return obj["Body"].read()
        except Exception as exc:
            logger.error("Failed to download %s from Cloudflare R2: %s", r2_key, exc)
            raise HTTPException(status_code=404, detail="File object not found in cloud storage")

    target = LOCAL_FALLBACK_DIR / r2_key.replace("/", "__")
    if not target.exists():
        raise HTTPException(status_code=404, detail="File not found in storage")
    return target.read_bytes()


def _delete_object(r2_key: Optional[str], storage_backend: Optional[str]) -> None:
    if not r2_key:
        return
    if storage_backend == "cloudflare_r2":
        client = _get_r2_client()
        if client is not None:
            try:
                cfg = _r2_config()
                client.delete_object(Bucket=cfg["bucket"], Key=r2_key)
            except Exception as exc:
                logger.warning("Failed to delete %s from Cloudflare R2: %s", r2_key, exc)
    else:
        target = LOCAL_FALLBACK_DIR / r2_key.replace("/", "__")
        if target.exists():
            try:
                target.unlink()
            except Exception as exc:
                logger.warning("Failed to delete local file %s: %s", target, exc)


# ── Helpers: Identity, Permissions & Audit Logging ─────────────────────

def _is_admin(user: dict) -> bool:
    if not user:
        return False
    return (user.get("role") or "").lower() in ("admin", "super_admin")


def _uid(user: dict) -> str:
    return str(user.get("id") or user.get("_id") or "")


def _is_dummy_actor(user: Optional[dict]) -> bool:
    """Return True if the acting user is a dummy/test account that must not pollute File Management logs."""
    if not user:
        return False
    if user.get("is_dummy") is True or user.get("is_test") is True:
        return True
    email = (user.get("email") or user.get("user_email") or "").strip().lower()
    name = (user.get("name") or user.get("user_name") or "").strip().lower()
    username = (user.get("username") or "").strip().lower()
    if email == "dummy@oll.co" or email.endswith(("@test.com", "@example.com", "@example.org", "@dummy.com")):
        return True
    local = email.split("@")[0] if "@" in email else email
    if local.startswith("dummy") or username.startswith("dummy") or "dummy" in email:
        return True
    if name == "dummy" or name.startswith("dummy ") or "dummy" in name.split():
        return True
    return False


def _user_role_sets(user: dict) -> tuple[set[str], set[str]]:
    """Collect normalized role IDs and lowercased role names assigned to `user`."""
    role_ids: set[str] = set()
    rid = str(user.get("role_id") or "").strip()
    if rid:
        role_ids.add(rid)
    for extra_rid in (user.get("role_ids") or []):
        s = str(extra_rid or "").strip()
        if s:
            role_ids.add(s)

    role_names: set[str] = set()
    raw_names = [
        user.get("role_name"),
        user.get("role"),
        *(user.get("role_names") or []),
    ]
    for rn in (user.get("roles") or []):
        if isinstance(rn, dict):
            if rn.get("id"):
                role_ids.add(str(rn["id"]).strip())
            if rn.get("name"):
                raw_names.append(rn["name"])
        else:
            raw_names.append(rn)
    for val in raw_names:
        if isinstance(val, str) and val.strip():
            role_names.add(val.strip().lower())
    return role_ids, role_names


def _direct_access(item: dict, user: dict) -> Optional[str]:
    """Return direct access level ('write' | 'read' | None) for a single item across user & role permissions."""
    uid = _uid(user)
    email = (user.get("email") or "").strip().lower()
    u_role_ids, u_role_names = _user_role_sets(user)
    if item.get("owner_id") == uid:
        return "write"
    best: Optional[str] = None
    for perm in item.get("permissions") or []:
        ptype = (perm.get("target_type") or ("role" if perm.get("role_id") and not perm.get("user_id") else "user")).lower()
        matched = False
        if ptype in ("role", "all_roles"):
            p_rid = str(perm.get("role_id") or "").strip()
            p_rname = (perm.get("role_name") or "").strip().lower()
            is_wildcard = ptype == "all_roles" or p_rid in ("*", "__all__") or p_rname in ("all", "all roles", "*")
            matched = bool(
                is_wildcard
                or (p_rid and p_rid in u_role_ids)
                or (p_rname and p_rname in u_role_names)
            )
        else:
            p_uid = str(perm.get("user_id") or "").strip()
            p_email = (perm.get("user_email") or "").strip().lower()
            matched = bool((uid and p_uid == uid) or (email and p_email == email))
        if matched:
            lvl = (perm.get("access") or "read").lower()
            if lvl in ("write", "edit"):
                return "write"
            best = "read"
    return best


async def _effective_access(
    item: dict,
    user: dict,
    items_by_id: Optional[Dict[str, dict]] = None,
) -> Optional[str]:
    """Resolve effective access ('write' | 'read' | None) including parent folder inheritance."""
    if item.get("owner_id") == _uid(user):
        return "write"

    best = _direct_access(item, user)
    if best == "write":
        return "write"

    # Walk up parent folders to inherit shared folder access
    visited = set()
    parent_id = item.get("parent_id")
    while parent_id and parent_id not in visited:
        visited.add(parent_id)
        if items_by_id is not None:
            parent = items_by_id.get(parent_id)
        else:
            parent = await db.file_management_items.find_one({"id": parent_id}, {"_id": 0})
        if not parent:
            break
        p_access = _direct_access(parent, user)
        if p_access == "write":
            return "write"
        if p_access == "read" and best is None:
            best = "read"
        parent_id = parent.get("parent_id")

    if _is_admin(user):
        if user.get("read_only") or user.get("is_read_only"):
            return best or "read"
        return "write"
    return best


async def _log_file_event(
    *,
    item_id: str,
    item_name: str,
    item_type: str,
    action: str,  # "read" | "write"
    operation: str,
    user: dict,
    storage_backend: str = "",
    details: Optional[Dict[str, Any]] = None,
) -> None:
    """Persist every read/write operation into MongoDB (`db.file_management_logs`)."""
    if _is_dummy_actor(user):
        return
    uid = _uid(user)
    clean_details = details or {}
    now = datetime.now(timezone.utc)

    try:
        if operation == "delete":
            existing_delete = await db.file_management_logs.find_one(
                {"item_id": item_id, "operation": "delete"},
                {"_id": 1},
            )
            if existing_delete:
                return
        else:
            recent = await db.file_management_logs.find_one(
                {
                    "item_id": item_id,
                    "user_id": uid,
                    "action": action,
                    "operation": operation,
                },
                {"_id": 0, "timestamp": 1, "details": 1},
                sort=[("timestamp", -1)],
            )
            if recent and (recent.get("details") or {}) == clean_details:
                try:
                    prev_dt = datetime.fromisoformat(recent.get("timestamp", ""))
                    if prev_dt.tzinfo is None:
                        prev_dt = prev_dt.replace(tzinfo=timezone.utc)
                    if abs((now - prev_dt).total_seconds()) <= 2.0:
                        return
                except Exception:
                    pass
    except Exception as exc:
        logger.debug("Log dedup check skipped: %s", exc)

    log_doc = {
        "id": str(uuid.uuid4()),
        "item_id": item_id,
        "item_name": item_name,
        "item_type": item_type,
        "action": action,
        "operation": operation,
        "user_id": uid,
        "user_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "user_email": user.get("email") or "",
        "user_role": user.get("role") or "",
        "storage_backend": storage_backend or ("cloudflare_r2" if _is_r2_configured() else "local"),
        "details": clean_details,
        "timestamp": now.isoformat(),
    }
    try:
        await db.file_management_logs.insert_one(log_doc)
    except Exception as exc:
        logger.error("Failed to write file_management_logs entry: %s", exc)


# ── Pydantic Schemas ───────────────────────────────────────────────────

class CreateFolderRequest(BaseModel):
    name: str
    parent_id: Optional[str] = None


class CreateTextFileRequest(BaseModel):
    name: str
    parent_id: Optional[str] = None
    content: str = ""
    mime_type: str = "text/plain"


class CreateLinkRequest(BaseModel):
    name: str
    url: str
    parent_id: Optional[str] = None
    description: Optional[str] = ""


class UpdateItemRequest(BaseModel):
    name: Optional[str] = None
    content: Optional[str] = None
    external_url: Optional[str] = None
    description: Optional[str] = None
    parent_id: Optional[str] = None


class PermissionEntry(BaseModel):
    target_type: str = "user"  # "user" | "role"
    user_id: Optional[str] = ""
    user_name: Optional[str] = ""
    user_email: Optional[str] = ""
    role_id: Optional[str] = ""
    role_name: Optional[str] = ""
    access: str = "read"  # "read" | "write"


class UpdatePermissionsRequest(BaseModel):
    permissions: List[PermissionEntry]


# ── Endpoints ──────────────────────────────────────────────────────────

@router.get("/status")
async def get_file_management_status(
    refresh: bool = Query(False),
    user: dict = Depends(get_current_user),
):
    cfg = _r2_config()
    health = await asyncio.to_thread(_check_r2_health, refresh)
    endpoint_host = urlparse(cfg["endpoint"]).hostname if cfg["endpoint"] else None
    return {
        "r2_configured": health["r2_configured"],
        "r2_connected": health["r2_connected"],
        "r2_error": health["r2_error"],
        "bucket_name": cfg["bucket"] or None,
        "endpoint": endpoint_host,
        "storage_backend": "cloudflare_r2" if health["r2_configured"] else "local",
        "is_admin": _is_admin(user),
    }


HUB_ROOT_ID = "__hub__root"
HUB_INV_EXP_ID = "__hub__invoices_expenses"
HUB_INVOICES_ID = "__hub__invoices"
HUB_EXPENSES_ID = "__hub__expenses"
HUB_PROPOSALS_ID = "__hub__proposals"
HUB_MOUS_ID = "__hub__mous"
HUB_BROCHURES_ID = "__hub__brochures"
HUB_SCHOOL_DOCS_ID = "__hub__school_docs"

HUB_PERM_STATE_ID = "file_management_hub_permissions"

_HUB_FOLDER_META = {
    HUB_ROOT_ID: ("Central Documents Hub", None, "Invoices, Proposals, MOUs, Brochures & School Docs"),
    HUB_INV_EXP_ID: ("Invoices & Expenses", HUB_ROOT_ID, "Invoices, Orders & PO Bills"),
    HUB_INVOICES_ID: ("Invoices & Orders", HUB_INV_EXP_ID, "School, Custom & Project Invoices"),
    HUB_EXPENSES_ID: ("Expenses & PO Bills", HUB_INV_EXP_ID, "Expense & Server Bills"),
    HUB_PROPOSALS_ID: ("Proposals & Quotes", HUB_ROOT_ID, "School Proposals & Quotes"),
    HUB_MOUS_ID: ("MOUs & Contracts", HUB_ROOT_ID, "Signed & Generated MOUs & Contracts"),
    HUB_BROCHURES_ID: ("Brochures", HUB_ROOT_ID, "Public & School Brochures"),
    HUB_SCHOOL_DOCS_ID: ("School Documents", HUB_ROOT_ID, "Parent Circulars & Other Uploaded Docs"),
}

_HUB_CHILDREN = {
    HUB_ROOT_ID: [HUB_INV_EXP_ID, HUB_PROPOSALS_ID, HUB_MOUS_ID, HUB_BROCHURES_ID, HUB_SCHOOL_DOCS_ID],
    HUB_INV_EXP_ID: [HUB_INVOICES_ID, HUB_EXPENSES_ID],
    HUB_INVOICES_ID: [],
    HUB_EXPENSES_ID: [],
    HUB_PROPOSALS_ID: [],
    HUB_MOUS_ID: [],
    HUB_BROCHURES_ID: [],
    HUB_SCHOOL_DOCS_ID: [],
}

_HUB_BREADCRUMBS = {
    HUB_ROOT_ID: [{"id": HUB_ROOT_ID, "name": "Central Documents Hub"}],
    HUB_INV_EXP_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_INV_EXP_ID, "name": "Invoices & Expenses"},
    ],
    HUB_INVOICES_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_INV_EXP_ID, "name": "Invoices & Expenses"},
        {"id": HUB_INVOICES_ID, "name": "Invoices & Orders"},
    ],
    HUB_EXPENSES_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_INV_EXP_ID, "name": "Invoices & Expenses"},
        {"id": HUB_EXPENSES_ID, "name": "Expenses & PO Bills"},
    ],
    HUB_PROPOSALS_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_PROPOSALS_ID, "name": "Proposals & Quotes"},
    ],
    HUB_MOUS_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_MOUS_ID, "name": "MOUs & Contracts"},
    ],
    HUB_BROCHURES_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_BROCHURES_ID, "name": "Brochures"},
    ],
    HUB_SCHOOL_DOCS_ID: [
        {"id": HUB_ROOT_ID, "name": "Central Documents Hub"},
        {"id": HUB_SCHOOL_DOCS_ID, "name": "School Documents"},
    ],
}


async def _load_hub_permissions_map() -> Dict[str, List[dict]]:
    doc = await db.system_state.find_one({"id": HUB_PERM_STATE_ID}, {"_id": 0, "folders": 1})
    return dict((doc or {}).get("folders") or {})


def _has_direct_hub_access(folder_id: str, user: dict, perms_map: Dict[str, List[dict]]) -> bool:
    perms = perms_map.get(folder_id) or []
    return _direct_access({"owner_id": "system_hub", "permissions": perms}, user) is not None


def _has_hub_folder_access(folder_id: str, user: dict, perms_map: Dict[str, List[dict]]) -> bool:
    if _is_admin(user):
        return True
    curr: Optional[str] = folder_id
    visited = set()
    while curr and curr not in visited:
        visited.add(curr)
        if _has_direct_hub_access(curr, user, perms_map):
            return True
        meta = _HUB_FOLDER_META.get(curr)
        curr = meta[1] if meta else None
    # Preserve access for non-admins granted legacy Proposals & MOUs access before MOUs split out
    if folder_id == HUB_MOUS_ID and not perms_map.get(HUB_MOUS_ID):
        return _has_direct_hub_access(HUB_PROPOSALS_ID, user, perms_map)
    return False


def _can_browse_hub_node(folder_id: str, user: dict, perms_map: Dict[str, List[dict]]) -> bool:
    if _has_hub_folder_access(folder_id, user, perms_map):
        return True
    return any(_can_browse_hub_node(cid, user, perms_map) for cid in _HUB_CHILDREN.get(folder_id, []))


def _is_valid_redirect_url(url: Any) -> bool:
    if not isinstance(url, str):
        return False
    u = url.strip()
    if not u or u.lower() in ("null", "undefined", "none") or u.startswith("data:"):
        return False
    return u.startswith("http://") or u.startswith("https://") or u.startswith("/")


def _origin_source_label(url: str) -> str:
    low = (url or "").lower()
    if "res.cloudinary.com" in low:
        return "Cloud Media"
    if "/api/file-management/hub/brochure/" in low or "/api/public/proposals/" in low:
        return "Platform Server"
    if "/api/file-management/hub/custom-invoice/" in low:
        return "Generated PDF"
    if "/api/files/" in low or "emergent.host" in low or "onrender.com" in low:
        return "Platform Server"
    if ".r2.dev" in low or "cloudflarestorage" in low:
        return "Cloud Storage"
    if low.startswith("/"):
        return "Web Server"
    return "External Link"


def _make_hub_folder(
    fid: str,
    name: str,
    parent_id: Optional[str],
    subtitle: str = "",
    permissions: Optional[List[dict]] = None,
    can_manage_access: bool = False,
) -> dict:
    now_iso = datetime.now(timezone.utc).isoformat()
    return {
        "id": fid,
        "name": name,
        "type": "folder",
        "parent_id": parent_id,
        "owner_id": "system_hub",
        "owner_name": subtitle or "Central Documents Hub",
        "permissions": permissions or [],
        "storage_backend": "redirect_hub",
        "is_virtual_hub": True,
        "can_edit": False,
        "can_manage_access": can_manage_access,
        "effective_access": "read",
        "created_at": now_iso,
        "updated_at": now_iso,
    }


def _make_hub_link(
    lid: str,
    name: str,
    url: str,
    parent_id: str,
    owner_label: str,
    updated_at: Any = None,
) -> dict:
    ts = updated_at.isoformat() if hasattr(updated_at, "isoformat") else (str(updated_at) if updated_at else datetime.now(timezone.utc).isoformat())
    return {
        "id": lid,
        "name": name,
        "type": "link",
        "external_url": url.strip(),
        "parent_id": parent_id,
        "owner_id": "system_hub",
        "owner_name": owner_label,
        "permissions": [],
        "storage_backend": "external_link",
        "source_label": _origin_source_label(url),
        "is_virtual_hub": True,
        "can_edit": False,
        "can_manage_access": False,
        "effective_access": "read",
        "created_at": ts,
        "updated_at": ts,
    }


async def _gather_hub_invoices() -> List[dict]:
    items: List[dict] = []
    seen_urls = set()

    def _add(lid: str, name: str, url: str, owner_label: str, ts: Any):
        if not _is_valid_redirect_url(url) or url.strip() in seen_urls:
            return
        seen_urls.add(url.strip())
        items.append(_make_hub_link(lid, name, url, HUB_INVOICES_ID, owner_label, ts))

    # 1. School inquiry tranche & student payment invoices
    schools = await db.school_inquiries.find(
        {},
        {"_id": 0, "id": 1, "school_name": 1, "updated_at": 1, "created_at": 1, "onboarding_data.payments": 1, "onboarding_data.student_payments": 1},
    ).to_list(2000)
    for sc in schools:
        sname = (sc.get("school_name") or "School").strip()
        ob = sc.get("onboarding_data") or {}
        if not ob.get("payments") and not ob.get("student_payments"):
            continue
        for idx, p in enumerate(ob.get("payments") or []):
            url = (p or {}).get("invoice_url") or ""
            if _is_valid_redirect_url(url):
                label = p.get("invoice_number") or p.get("label") or f"Tranche {idx + 1}"
                _add(f"__hub__inv_p_{sc['id']}_{idx}", f"Invoice · {sname} ({label})", url, f"School Payment · {sname}", p.get("paid_date") or sc.get("updated_at"))
        for idx, sp in enumerate(ob.get("student_payments") or []):
            url = (sp or {}).get("invoice_url") or ""
            if _is_valid_redirect_url(url):
                label = sp.get("invoice_number") or sp.get("student_name") or f"Student {idx + 1}"
                _add(f"__hub__inv_sp_{sc['id']}_{idx}", f"Student Invoice · {sname} ({label})", url, f"Student Payment · {sname}", sp.get("date") or sc.get("updated_at"))

    # 1b. Invoices uploaded via School CRM Docs
    crm_buckets = await _gather_school_crm_docs_by_bucket(target_folders={HUB_INVOICES_ID})
    for it in crm_buckets.get(HUB_INVOICES_ID, []):
        u = (it.get("external_url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            items.append(it)

    # 2. Custom Invoices (stored in MongoDB; streamed inline via EC2 endpoint)
    custom_invs = await db.custom_invoices.find(
        {"pdf_base64": {"$exists": True, "$ne": ""}},
        {
            "_id": 0, "id": 1, "invoice_no": 1, "customer_name": 1, "billed_to_name": 1,
            "total_amount": 1, "created_by": 1, "invoice_date": 1, "updated_at": 1, "created_at": 1,
        },
    ).sort("created_at", -1).to_list(1000)
    for ci in custom_invs:
        inv_no = ci.get("invoice_no") or ci["id"][:8]
        client_name = (ci.get("customer_name") or ci.get("billed_to_name") or "Client").strip()
        amt_val = ci.get("total_amount")
        amt_str = f"₹{int(round(float(amt_val))):,}" if amt_val not in (None, "", 0) else ""
        date_str = str(ci.get("invoice_date") or ci.get("created_at") or "")[:10]
        owner_label = " · ".join([p for p in ("Custom Invoice", amt_str, date_str) if p])
        _add(
            f"__hub__inv_c_{ci['id']}",
            f"Custom Invoice {inv_no} · {client_name}",
            f"/api/file-management/hub/custom-invoice/{ci['id']}",
            owner_label,
            ci.get("updated_at") or ci.get("invoice_date") or ci.get("created_at"),
        )

    # 3. Project Earnings invoices
    earnings = await db.project_earnings.find(
        {"invoice_url": {"$exists": True, "$nin": ["", None]}},
        {"_id": 0, "id": 1, "source": 1, "invoice_number": 1, "invoice_url": 1, "earning_date": 1, "updated_at": 1},
    ).to_list(1000)
    for er in earnings:
        url = er.get("invoice_url") or ""
        if _is_valid_redirect_url(url):
            src = er.get("source") or "Project"
            inv_no = er.get("invoice_number") or ""
            title = f"Project Invoice · {src}" + (f" ({inv_no})" if inv_no else "")
            _add(f"__hub__inv_e_{er['id']}", title, url, "Project Earning", er.get("updated_at") or er.get("earning_date"))

    items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    return items


async def _gather_hub_expenses() -> List[dict]:
    items: List[dict] = []
    seen_urls = set()

    def _add(lid: str, name: str, url: str, owner_label: str, ts: Any):
        if not _is_valid_redirect_url(url):
            return
        clean = url.strip()
        if len(clean) > 600 or clean in seen_urls:
            return
        seen_urls.add(clean)
        items.append(_make_hub_link(lid, name, clean, HUB_EXPENSES_ID, owner_label, ts))

    rows = await db.school_expenses.find(
        {"$or": [
            {"invoice_file_url": {"$exists": True, "$nin": ["", None, "null"]}},
            {"po_pdf_url": {"$exists": True, "$nin": ["", None, "null"]}},
            {"logistics_bill_url": {"$exists": True, "$nin": ["", None, "null"]}},
            {"delivery_proof_url": {"$exists": True, "$nin": ["", None, "null"]}},
            {"attachments.0": {"$exists": True}},
        ]},
        {
            "_id": 0, "id": 1, "school_name": 1, "vendor_name": 1, "category_name": 1,
            "po_number": 1, "invoice_number": 1, "project_name": 1, "description": 1,
            "amount": 1, "total_amount": 1, "created_by_name": 1,
            "expense_date": 1, "updated_at": 1, "created_at": 1,
            "invoice_file_url": 1, "po_pdf_url": 1, "logistics_bill_url": 1,
            "delivery_proof_url": 1, "attachments": 1,
        },
    ).sort("expense_date", -1).to_list(1500)

    for idx_e, e in enumerate(rows):
        raw_school = (e.get("school_name") or "").strip()
        school_real = "" if raw_school.lower() in ("general", "none", "null") else raw_school
        vendor = (e.get("vendor_name") or "").strip()
        proj = (e.get("project_name") or "").strip()
        cat = (e.get("category_name") or "").strip()
        desc_clean = " ".join(str(e.get("description") or "").split())
        desc_short = (desc_clean[:40] + "…") if len(desc_clean) > 40 else desc_clean
        inv_no = (e.get("invoice_number") or "").strip()
        po_no = (e.get("po_number") or "").strip()
        exp_date = str(e.get("expense_date") or e.get("created_at") or "")[:10]
        amt_val = e.get("total_amount") if e.get("total_amount") not in (None, "", 0) else e.get("amount")
        amt_str = f"₹{int(round(float(amt_val))):,}" if amt_val not in (None, "", 0) else ""
        creator = (e.get("created_by_name") or "").strip()

        party = vendor or school_real or proj or desc_short or cat or "Expense"
        ref_tag = ""
        if inv_no:
            ref_tag = f" ({inv_no})"
        elif po_no:
            ref_tag = f" (PO {po_no})"
        elif desc_short and desc_short != party:
            ref_tag = f" · {desc_short}"
        elif exp_date:
            ref_tag = f" · {exp_date}"

        po_ref = f" · PO {po_no}" if po_no else ""
        inv_ref = f" · {inv_no}" if inv_no else ""
        ts = e.get("updated_at") or e.get("expense_date") or e.get("created_at")
        meta = " · ".join([
            p for p in (
                cat or "Expense",
                proj if (proj and proj != party) else "",
                amt_str,
                exp_date,
                creator,
            ) if p
        ])

        _add(f"__hub__exp_po_{idx_e}", f"PO · {party}{po_ref or ref_tag}", e.get("po_pdf_url"), meta, ts)
        _add(f"__hub__exp_inv_{idx_e}", f"Expense Invoice · {party}{ref_tag}", e.get("invoice_file_url"), meta, ts)
        _add(f"__hub__exp_lb_{idx_e}", f"Logistics Bill · {party}{inv_ref or po_ref or ref_tag}", e.get("logistics_bill_url"), meta, ts)
        _add(f"__hub__exp_dp_{idx_e}", f"Delivery Proof · {party}{inv_ref or po_ref or ref_tag}", e.get("delivery_proof_url"), meta, ts)

        for idx_a, att in enumerate(e.get("attachments") or []):
            if isinstance(att, str):
                _add(f"__hub__exp_att_{idx_e}_{idx_a}", f"Attachment · {party}{ref_tag}", att, meta, ts)
            elif isinstance(att, dict):
                u = att.get("url") or att.get("file_url") or att.get("path") or ""
                lbl = att.get("name") or att.get("original_name") or att.get("type") or "Attachment"
                _add(f"__hub__exp_att_{idx_e}_{idx_a}", f"{lbl} · {party}{ref_tag}", u, meta, ts)

    crm_buckets = await _gather_school_crm_docs_by_bucket(target_folders={HUB_EXPENSES_ID})
    for it in crm_buckets.get(HUB_EXPENSES_ID, []):
        u = (it.get("external_url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            items.append(it)

    return items


async def _resolve_legacy_local_urls(urls: List[Any]) -> Dict[str, Optional[str]]:
    """Resolve legacy `/api/files/` & `/api/uploads/` URLs to valid targets or None if dead/0-byte."""
    local_map: Dict[str, str] = {}
    for u in urls:
        if not isinstance(u, str):
            continue
        clean = u.strip()
        m = re.match(r"^/api/(?:files|uploads)/([^/?#]+)", clean)
        if m:
            local_map[clean] = m.group(1)
    if not local_map:
        return {}

    filenames = list(set(local_map.values()))
    docs = await db.uploaded_files.find(
        {"filename": {"$in": filenames}},
        {"_id": 0, "filename": 1, "cloudinary_url": 1, "data": 1, "size": 1},
    ).to_list(len(filenames) + 10)
    by_name = {d["filename"]: d for d in docs if d.get("filename")}

    resolved: Dict[str, Optional[str]] = {}
    for raw_url, fname in local_map.items():
        doc = by_name.get(fname)
        cloud = (doc or {}).get("cloudinary_url") or ""
        if isinstance(cloud, str) and cloud.startswith(("http://", "https://")):
            resolved[raw_url] = cloud
        elif (doc and (doc.get("data") or (doc.get("size") or 0) > 0)) or (UPLOAD_DIR / fname).exists():
            resolved[raw_url] = f"/api/files/{fname}"
        else:
            resolved[raw_url] = None
    return resolved


def _classify_crm_doc_folder(doc_type: str, doc_name: str) -> str:
    """Route a School CRM Docs upload into its respective Central Hub folder."""
    t_low = (doc_type or "").strip().lower()
    n_low = (doc_name or "").strip().lower()
    combined = f"{t_low} {n_low}"

    if "brochure" in combined or "brocher" in combined:
        return HUB_BROCHURES_ID
    if "invoice" in combined or "receipt" in combined or ("bill" in t_low):
        return HUB_INVOICES_ID
    if "expense" in t_low or t_low == "po" or "po " in t_low:
        return HUB_EXPENSES_ID
    if "mou" in t_low or "contract" in t_low or "agreement" in t_low:
        return HUB_MOUS_ID
    if "proposal" in t_low or "quote" in t_low:
        return HUB_PROPOSALS_ID
    if "mou" in n_low:
        return HUB_MOUS_ID
    if "proposal" in n_low or "quote" in n_low:
        return HUB_PROPOSALS_ID
    return HUB_SCHOOL_DOCS_ID


async def _gather_school_crm_docs_by_bucket(target_folders: Optional[set] = None) -> Dict[str, List[dict]]:
    """Gather all School CRM Docs uploads, MOUs, and generated proposals sorted into respective folders."""
    from routes.proposal_pdf import _sig_for

    all_buckets: Dict[str, List[dict]] = {
        HUB_PROPOSALS_ID: [],
        HUB_MOUS_ID: [],
        HUB_BROCHURES_ID: [],
        HUB_INVOICES_ID: [],
        HUB_EXPENSES_ID: [],
        HUB_SCHOOL_DOCS_ID: [],
    }
    seen_per_folder: Dict[str, set] = {k: set() for k in all_buckets}

    schools = await db.school_inquiries.find(
        {},
        {
            "_id": 0, "id": 1, "school_name": 1, "documents": 1,
            "onboarding_data.mou_url": 1, "proposal_data": 1, "quoted_price": 1,
            "updated_at": 1, "created_at": 1,
        },
    ).sort("updated_at", -1).to_list(2000)

    candidate_urls: List[Any] = []
    for sc in schools:
        for d in sc.get("documents") or []:
            if isinstance(d, dict):
                candidate_urls.append(d.get("path") or d.get("url") or "")
        candidate_urls.append((sc.get("onboarding_data") or {}).get("mou_url") or "")
    legacy_resolved = await _resolve_legacy_local_urls(candidate_urls)

    def _has_meaningful_proposal(sc_doc: dict) -> bool:
        try:
            if float(str(sc_doc.get("quoted_price") or 0).replace(",", "").strip() or 0) > 0:
                return True
        except Exception:
            pass
        pd = sc_doc.get("proposal_data") or {}
        if not isinstance(pd, dict):
            return False
        try:
            if float(str(pd.get("fixed_price") or 0).replace(",", "").strip() or 0) > 0:
                return True
        except Exception:
            pass
        for gp in pd.get("grade_pricing") or []:
            if not isinstance(gp, dict):
                continue
            try:
                if str(gp.get("grade") or "").strip() and float(str(gp.get("price_per_student") or gp.get("price") or 0).replace(",", "").strip() or 0) > 0:
                    return True
            except Exception:
                continue
        for svc in pd.get("additional_services") or []:
            if not isinstance(svc, dict):
                continue
            try:
                if str(svc.get("item") or svc.get("name") or "").strip() and float(str(svc.get("price") or svc.get("total") or 0).replace(",", "").strip() or 0) > 0:
                    return True
            except Exception:
                continue
        return False

    def _add(folder_id: str, lid: str, name: str, url: str, owner_label: str, ts: Any) -> bool:
        if target_folders is not None and folder_id not in target_folders:
            return False
        if not isinstance(url, str):
            return False
        clean = url.strip()
        if clean in legacy_resolved:
            clean = legacy_resolved[clean] or ""
        if not _is_valid_redirect_url(clean) or clean in seen_per_folder[folder_id]:
            return False
        seen_per_folder[folder_id].add(clean)
        all_buckets[folder_id].append(_make_hub_link(lid, name, clean, folder_id, owner_label, ts))
        return True

    for sc in schools:
        sid = sc["id"]
        sname = (sc.get("school_name") or "School").strip()
        ts = sc.get("updated_at") or sc.get("created_at")
        has_uploaded_proposal = False

        for idx_d, d in enumerate(sc.get("documents") or []):
            if not isinstance(d, dict):
                continue
            url = d.get("path") or d.get("url") or ""
            raw_type = d.get("title") or d.get("type") or "Document"
            dtype = raw_type.replace("_", " ").strip()
            dtype_label = dtype.title() if dtype.islower() else dtype
            doc_name = (d.get("name") or "").strip()
            folder_id = _classify_crm_doc_folder(raw_type, doc_name)

            uploader = (d.get("uploaded_by") or "").strip()
            owner_meta = f"School CRM · {dtype_label}" + (f" · {uploader}" if uploader else "")
            display_title = f"{dtype_label} · {sname}" + (f" ({doc_name})" if doc_name else "")

            if "proposal" in dtype_label.lower() and _is_valid_redirect_url(legacy_resolved.get(url.strip(), url.strip()) or ""):
                has_uploaded_proposal = True

            _add(folder_id, f"__hub__doc_{sid}_{idx_d}", display_title, url, owner_meta, d.get("uploaded_at") or ts)

        mou_url = (sc.get("onboarding_data") or {}).get("mou_url") or ""
        if mou_url:
            _add(HUB_MOUS_ID, f"__hub__mou_{sid}", f"MOU · {sname}", mou_url, "School CRM · MOU", ts)

        if not has_uploaded_proposal and _has_meaningful_proposal(sc):
            sig = _sig_for(sid)
            _add(
                HUB_PROPOSALS_ID,
                f"__hub__prop_pdf_{sid}",
                f"Proposal PDF · {sname}",
                f"/api/public/proposals/{sid}.pdf?sig={sig}",
                "Generated Proposal",
                ts,
            )

    return all_buckets


async def _gather_hub_brochures() -> List[dict]:
    from routes.school_brochures import _catalog_summary

    items: List[dict] = []
    seen_urls = set()

    for b in _catalog_summary():
        if not b.get("available"):
            continue
        url = f"/api/file-management/hub/brochure/{b['id']}"
        seen_urls.add(url)
        entry = _make_hub_link(
            f"__hub__br_{b['id']}",
            b["label"],
            url,
            HUB_BROCHURES_ID,
            f"Offering Brochure · {b['filename']}",
        )
        if b.get("size_mb"):
            entry["size_bytes"] = int(float(b["size_mb"]) * 1024 * 1024)
        items.append(entry)

    static_brochures = [
        ("OLL Future Skills Brochure (CBSE & ICSE)", "/brochure-future-skills-cbse-icse.pdf", "Public Brochure"),
        ("OLL Franchise Brochure", "/franchise/oll-franchise-brochure.pdf", "Franchise Brochure"),
        ("Techfest IIT Bombay Problem Statement", "/techfest/problem-statement.pdf", "Techfest Brochure"),
    ]
    for idx_s, (title, url, label) in enumerate(static_brochures):
        if url not in seen_urls:
            seen_urls.add(url)
            items.append(_make_hub_link(f"__hub__br_static_{idx_s}", title, url, HUB_BROCHURES_ID, label))

    ed_settings = await db.edupreneur_settings.find_one({"id": "default"}, {"_id": 0, "future_skills_brochure_url": 1})
    ed_url = (ed_settings or {}).get("future_skills_brochure_url") or ""
    if _is_valid_redirect_url(ed_url) and ed_url.strip() not in seen_urls:
        seen_urls.add(ed_url.strip())
        items.append(_make_hub_link("__hub__br_edupreneur", "Edupreneur Future Skills Brochure", ed_url, HUB_BROCHURES_ID, "Edupreneur CRM"))

    # Include any brochures uploaded via School CRM Docs
    crm_buckets = await _gather_school_crm_docs_by_bucket(target_folders={HUB_BROCHURES_ID})
    for it in crm_buckets.get(HUB_BROCHURES_ID, []):
        u = (it.get("external_url") or "").strip()
        if u and u not in seen_urls:
            seen_urls.add(u)
            items.append(it)

    return items


async def _list_hub_items(
    folder_id: str,
    user: dict,
    perms_map: Dict[str, List[dict]],
    search: Optional[str] = None,
) -> List[dict]:
    admin = _is_admin(user)

    def _build_folder(fid: str) -> dict:
        name, parent, subtitle = _HUB_FOLDER_META[fid]
        return _make_hub_folder(
            fid,
            name,
            parent,
            subtitle,
            permissions=perms_map.get(fid, []),
            can_manage_access=admin,
        )

    if folder_id in (HUB_ROOT_ID, HUB_INV_EXP_ID):
        items = [
            _build_folder(cid)
            for cid in _HUB_CHILDREN[folder_id]
            if _can_browse_hub_node(cid, user, perms_map)
        ]
    elif folder_id == HUB_INVOICES_ID:
        items = await _gather_hub_invoices()
    elif folder_id == HUB_EXPENSES_ID:
        items = await _gather_hub_expenses()
    elif folder_id in (HUB_PROPOSALS_ID, HUB_MOUS_ID, HUB_SCHOOL_DOCS_ID):
        buckets = await _gather_school_crm_docs_by_bucket(target_folders={folder_id})
        items = buckets.get(folder_id, [])
    elif folder_id == HUB_BROCHURES_ID:
        items = await _gather_hub_brochures()
    else:
        raise HTTPException(status_code=404, detail="Hub folder not found")

    if search and search.strip():
        q = search.strip().lower()
        items = [
            it for it in items
            if q in (it.get("name") or "").lower() or q in (it.get("owner_name") or "").lower()
        ]
    return items


async def _require_hub_access_from_header_or_query(
    folder_id: str,
    token: Optional[str] = None,
    authorization: Optional[str] = None,
) -> dict:
    raw = None
    if authorization and authorization.lower().startswith("bearer "):
        raw = authorization.split(" ", 1)[1].strip()
    elif token:
        raw = token.strip()
    if not raw:
        raise HTTPException(status_code=401, detail="Not authenticated")
    user = await get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=raw))
    if not _is_admin(user):
        perms_map = await _load_hub_permissions_map()
        if not _has_hub_folder_access(folder_id, user, perms_map):
            raise HTTPException(status_code=403, detail="Access required for this Central Hub folder")
    return user


@router.get("/hub/brochure/{brochure_id}")
async def open_hub_brochure(
    brochure_id: str,
    token: Optional[str] = Query(default=None),
    authorization: Optional[str] = Header(default=None),
):
    """Redirect/stream for EC2 offering brochures (Admins + permitted users/roles, no R2 duplication)."""
    await _require_hub_access_from_header_or_query(HUB_BROCHURES_ID, token, authorization)
    from routes.school_brochures import BROCHURE_BY_ID, _resolve_brochure_path

    spec = BROCHURE_BY_ID.get(brochure_id)
    if not spec:
        raise HTTPException(status_code=404, detail="Brochure not found")
    fpath = _resolve_brochure_path(spec)
    if not fpath or not fpath.exists():
        raise HTTPException(status_code=404, detail="Brochure file not found on server")
    return Response(
        content=fpath.read_bytes(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{fpath.name}"'},
    )


@router.get("/hub/custom-invoice/{invoice_id}")
async def open_hub_custom_invoice(
    invoice_id: str,
    token: Optional[str] = Query(default=None),
    authorization: Optional[str] = Header(default=None),
):
    """Inline PDF stream for Custom Invoices (Admins + permitted users/roles)."""
    await _require_hub_access_from_header_or_query(HUB_INVOICES_ID, token, authorization)
    doc = await db.custom_invoices.find_one({"id": invoice_id}, {"_id": 0, "invoice_no": 1, "pdf_base64": 1})
    if not doc or not doc.get("pdf_base64"):
        raise HTTPException(status_code=404, detail="Custom invoice PDF not found")
    try:
        pdf_bytes = base64.b64decode(doc["pdf_base64"])
    except Exception:
        raise HTTPException(status_code=500, detail="Custom invoice PDF corrupted")
    safe_name = (doc.get("invoice_no") or "custom_invoice").replace("/", "_")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{safe_name}.pdf"'},
    )


@router.get("/items")
async def list_items(
    parent_id: Optional[str] = None,
    search: Optional[str] = None,
    scope: str = Query("all", pattern="^(all|my_drive|shared)$"),
    owner_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """List folders and files accessible to the current user.
    Admins see all files & folders plus the Central Documents Hub.
    Non-admins see items/folders shared directly with them or their role,
    including any Central Hub folder(s) granted to them or their role.
    """
    uid = _uid(user)
    admin = _is_admin(user)
    perms_map = await _load_hub_permissions_map()

    if parent_id and parent_id.startswith("__hub__"):
        if parent_id not in _HUB_FOLDER_META:
            raise HTTPException(status_code=404, detail="Hub folder not found")
        if not admin and not _can_browse_hub_node(parent_id, user, perms_map):
            raise HTTPException(status_code=403, detail="You do not have access to this Central Hub folder")
        hub_items = await _list_hub_items(parent_id, user, perms_map, search)
        return {
            "items": hub_items,
            "breadcrumbs": _HUB_BREADCRUMBS.get(parent_id, _HUB_BREADCRUMBS[HUB_ROOT_ID]),
            "is_admin": admin,
            "r2_configured": _is_r2_configured(),
            "is_virtual_hub": True,
        }

    query: Dict[str, Any] = {}
    need_full_tree = False
    if search and search.strip():
        query["name"] = {"$regex": re.escape(search.strip()), "$options": "i"}
    elif parent_id:
        query["parent_id"] = parent_id
    elif scope == "shared" or (scope == "all" and not admin):
        # For non-admins at root (`All Files` or `Shared With Me`), load all drive items
        # once so files/subfolders shared directly inside an unshared parent folder are
        # surfaced cleanly without N+1 DB lookups.
        need_full_tree = True
    else:
        query["parent_id"] = None

    if scope == "my_drive":
        query["owner_id"] = uid

    raw_items = await db.file_management_items.find(
        query, {"_id": 0, "text_content": 0}
    ).sort([("type", -1), ("updated_at", -1)]).to_list(1000)

    items_by_id: Optional[Dict[str, dict]] = None
    if need_full_tree:
        items_by_id = {it["id"]: it for it in raw_items if it.get("id")}
    elif (search and search.strip()) or parent_id:
        # Preload folders map so ancestor permission checks never trigger N+1 queries.
        folder_docs = await db.file_management_items.find(
            {"type": "folder"}, {"_id": 0, "text_content": 0}
        ).to_list(1000)
        items_by_id = {f["id"]: f for f in folder_docs if f.get("id")}

    access_by_id: Dict[str, Optional[str]] = {}
    for item in raw_items:
        access_by_id[item["id"]] = await _effective_access(item, user, items_by_id=items_by_id)

    visible: List[dict] = []
    for item in raw_items:
        access = access_by_id.get(item["id"])
        if not access:
            continue
        if scope == "shared" and not parent_id:
            # Exclude items the user owns themselves from "Shared With Me"
            if item.get("owner_id") == uid:
                continue
        elif scope == "all" and not parent_id and not admin and not (search and search.strip()):
            # At top-level "All Files", show root items plus any shared nested item
            # whose parent folder is NOT accessible to the user (so shared files/subfolders
            # inside unshared folders remain reachable directly).
            pid = item.get("parent_id")
            if pid and access_by_id.get(pid) is not None:
                continue
        item["effective_access"] = access
        item["can_edit"] = access == "write"
        item["can_manage_access"] = (item.get("owner_id") == uid) or (admin and not (user.get("read_only") or user.get("is_read_only")))
        visible.append(item)

    if not parent_id and scope in ("all", "shared"):
        if search and search.strip():
            q = search.strip()
            hub_matches = []
            for fid in (HUB_INVOICES_ID, HUB_EXPENSES_ID, HUB_PROPOSALS_ID, HUB_MOUS_ID, HUB_BROCHURES_ID, HUB_SCHOOL_DOCS_ID):
                if admin or _has_hub_folder_access(fid, user, perms_map):
                    hub_matches.extend(await _list_hub_items(fid, user, perms_map, q))
            visible = hub_matches + visible
        elif scope == "all" and _can_browse_hub_node(HUB_ROOT_ID, user, perms_map):
            root_name, _, root_sub = _HUB_FOLDER_META[HUB_ROOT_ID]
            visible.insert(0, _make_hub_folder(
                HUB_ROOT_ID,
                root_name,
                None,
                root_sub,
                permissions=perms_map.get(HUB_ROOT_ID, []),
                can_manage_access=admin,
            ))
        elif scope == "shared" and not admin:
            shared_hub_folders = []
            for fid, (fname, fparent, fsub) in _HUB_FOLDER_META.items():
                if _has_direct_hub_access(fid, user, perms_map):
                    shared_hub_folders.append(_make_hub_folder(
                        fid,
                        fname,
                        fparent,
                        fsub,
                        permissions=perms_map.get(fid, []),
                        can_manage_access=False,
                    ))
            if shared_hub_folders:
                visible = shared_hub_folders + visible

    if owner_id and owner_id.strip():
        target_owner = owner_id.strip()
        visible = [it for it in visible if (it.get("owner_id") or "") == target_owner]

    # Build breadcrumb trail if inside a folder
    breadcrumbs: List[dict] = []
    if parent_id:
        visited = set()
        curr_id = parent_id
        while curr_id and curr_id not in visited:
            visited.add(curr_id)
            folder = await db.file_management_items.find_one(
                {"id": curr_id}, {"_id": 0, "id": 1, "name": 1, "parent_id": 1}
            )
            if not folder:
                break
            breadcrumbs.insert(0, {"id": folder["id"], "name": folder["name"]})
            curr_id = folder.get("parent_id")

    return {
        "items": visible,
        "breadcrumbs": breadcrumbs,
        "is_admin": admin,
        "r2_configured": _is_r2_configured(),
        "is_virtual_hub": False,
    }


async def _ensure_folder_chain(
    base_parent_id: Optional[str],
    folder_parts: List[str],
    user: dict,
) -> Optional[str]:
    """Ensure every folder in `folder_parts` exists under `base_parent_id`.
    Reuses existing folders with the same name & parent if accessible with write permission.
    Returns the leaf folder's ID.
    """
    curr_parent = base_parent_id
    for raw_part in folder_parts:
        part = (raw_part or "").strip()
        if not part or part in (".", ".."):
            continue

        existing = await db.file_management_items.find_one(
            {"type": "folder", "parent_id": curr_parent, "name": part},
            {"_id": 0},
        )
        if existing:
            if await _effective_access(existing, user) != "write":
                raise HTTPException(
                    status_code=403,
                    detail=f"Write access required for folder '{part}'",
                )
            curr_parent = existing["id"]
            continue

        now_iso = datetime.now(timezone.utc).isoformat()
        folder_id = str(uuid.uuid4())
        storage_backend = "cloudflare_r2" if _is_r2_configured() else "local"

        doc = {
            "id": folder_id,
            "name": part,
            "type": "folder",
            "parent_id": curr_parent,
            "owner_id": _uid(user),
            "owner_name": user.get("name") or user.get("username") or user.get("email") or "User",
            "owner_email": user.get("email") or "",
            "permissions": [],
            "storage_backend": storage_backend,
            "created_at": now_iso,
            "updated_at": now_iso,
            "updated_by": _uid(user),
            "updated_by_name": user.get("name") or user.get("email") or "User",
        }
        await db.file_management_items.insert_one(doc)
        await _log_file_event(
            item_id=folder_id,
            item_name=part,
            item_type="folder",
            action="write",
            operation="create_folder",
            user=user,
            storage_backend=storage_backend,
            details={"parent_id": curr_parent, "auto_created": True},
        )
        curr_parent = folder_id

    return curr_parent


@router.post("/folders")
async def create_folder(
    payload: CreateFolderRequest,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Folder name is required")

    parent_id = payload.parent_id or None
    if parent_id:
        parent = await db.file_management_items.find_one({"id": parent_id, "type": "folder"}, {"_id": 0})
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found")
        if await _effective_access(parent, user) != "write":
            raise HTTPException(status_code=403, detail="Write access required to create a folder here")

    actor = await resolve_requested_actor(user, request)
    now_iso = datetime.now(timezone.utc).isoformat()
    folder_id = str(uuid.uuid4())
    storage_backend = "cloudflare_r2" if _is_r2_configured() else "local"

    doc = {
        "id": folder_id,
        "name": name,
        "type": "folder",
        "parent_id": parent_id,
        "owner_id": _uid(actor),
        "owner_name": actor.get("name") or actor.get("username") or actor.get("email") or "User",
        "owner_email": actor.get("email") or "",
        "permissions": [],
        "storage_backend": storage_backend,
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": _uid(actor),
        "updated_by_name": actor.get("name") or actor.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=folder_id,
        item_name=name,
        item_type="folder",
        action="write",
        operation="create_folder",
        user=actor,
        storage_backend=doc["storage_backend"],
        details={"parent_id": parent_id},
    )
    doc["effective_access"] = "write"
    doc["can_edit"] = True
    doc["can_manage_access"] = True
    return doc


@router.post("/files/create")
async def create_text_file(
    payload: CreateTextFileRequest,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Create a new text/document file directly in the Drive and persist flat to Cloudflare R2."""
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="File name is required")

    parent_id = payload.parent_id or None
    if parent_id:
        parent = await db.file_management_items.find_one({"id": parent_id, "type": "folder"}, {"_id": 0})
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found")
        if await _effective_access(parent, user) != "write":
            raise HTTPException(status_code=403, detail="Write access required to create a file here")

    actor = await resolve_requested_actor(user, request)
    file_id = str(uuid.uuid4())
    owner_id = _uid(actor)
    raw_bytes = (payload.content or "").encode("utf-8")
    mime_type = payload.mime_type or mimetypes.guess_type(name)[0] or "text/plain"
    r2_key = _build_r2_file_key(file_id, name)
    storage_backend = await asyncio.to_thread(_upload_bytes, r2_key, raw_bytes, mime_type)
    file_url = _build_file_url(r2_key, storage_backend)

    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": file_id,
        "name": name,
        "type": "file",
        "parent_id": parent_id,
        "owner_id": owner_id,
        "owner_name": actor.get("name") or actor.get("username") or actor.get("email") or "User",
        "owner_email": actor.get("email") or "",
        "r2_key": r2_key,
        "file_url": file_url,
        "storage_backend": storage_backend,
        "mime_type": mime_type,
        "size_bytes": len(raw_bytes),
        "is_editable_text": True,
        "text_content": payload.content or "",
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": actor.get("name") or actor.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=file_id,
        item_name=name,
        item_type="file",
        action="write",
        operation="create_file",
        user=actor,
        storage_backend=storage_backend,
        details={"parent_id": parent_id, "size_bytes": len(raw_bytes), "r2_key": r2_key},
    )
    doc["effective_access"] = "write"
    doc["can_edit"] = True
    doc["can_manage_access"] = True
    return doc


@router.post("/links")
async def create_drive_link(
    payload: CreateLinkRequest,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Add an external / Google Drive link item without uploading a file. Logs a `write` event."""
    name = (payload.name or "").strip()
    url = (payload.url or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Link title is required")
    if not url or not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Valid URL starting with http:// or https:// is required")

    parent_id = payload.parent_id or None
    if parent_id:
        parent = await db.file_management_items.find_one({"id": parent_id, "type": "folder"}, {"_id": 0})
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found")
        if await _effective_access(parent, user) != "write":
            raise HTTPException(status_code=403, detail="Write access required to add a link here")

    actor = await resolve_requested_actor(user, request)
    link_id = str(uuid.uuid4())
    owner_id = _uid(actor)
    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": link_id,
        "name": name,
        "type": "link",
        "is_external_link": True,
        "external_url": url,
        "description": (payload.description or "").strip(),
        "parent_id": parent_id,
        "owner_id": owner_id,
        "owner_name": actor.get("name") or actor.get("username") or actor.get("email") or "User",
        "owner_email": actor.get("email") or "",
        "storage_backend": "external_link",
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": actor.get("name") or actor.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=link_id,
        item_name=name,
        item_type="link",
        action="write",
        operation="add_link",
        user=actor,
        storage_backend="external_link",
        details={"parent_id": parent_id, "external_url": url},
    )
    doc["effective_access"] = "write"
    doc["can_edit"] = True
    doc["can_manage_access"] = True
    return doc


@router.post("/files/upload")
async def upload_file(
    file: UploadFile = File(...),
    parent_id: Optional[str] = Form(None),
    relative_path: Optional[str] = Form(None),
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Upload a file (or a file within a nested folder via `relative_path`) to Cloudflare R2 and MongoDB."""
    clean_parent_id = (parent_id or "").strip() or None
    if clean_parent_id:
        parent = await db.file_management_items.find_one(
            {"id": clean_parent_id, "type": "folder"}, {"_id": 0}
        )
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found")
        if await _effective_access(parent, user) != "write":
            raise HTTPException(status_code=403, detail="Write access required to upload here")

    actor = await resolve_requested_actor(user, request)
    raw_rel = (relative_path or "").replace("\\", "/").strip("/")
    raw_filename = (file.filename or "").replace("\\", "/").strip("/")

    # If relative_path (or nested filename from webkitdirectory) contains folders, create/reuse them
    path_source = raw_rel if "/" in raw_rel else (raw_filename if "/" in raw_filename else "")
    if path_source:
        parts = [p.strip() for p in path_source.split("/") if p.strip()]
        folder_parts = parts[:-1]
        filename = parts[-1] if parts else f"file-{uuid.uuid4().hex[:8]}"
        if folder_parts:
            clean_parent_id = await _ensure_folder_chain(clean_parent_id, folder_parts, actor)
    else:
        filename = raw_filename or f"file-{uuid.uuid4().hex[:8]}"

    # Determine file size without reading large binary files into RAM
    file.file.seek(0, os.SEEK_END)
    size_bytes = file.file.tell()
    file.file.seek(0)

    mime_type = file.content_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    file_id = str(uuid.uuid4())
    owner_id = _uid(actor)
    r2_key = _build_r2_file_key(file_id, filename)

    is_text = mime_type.startswith("text/") or filename.lower().endswith(
        (".txt", ".md", ".csv", ".json", ".xml", ".html", ".js", ".py")
    )
    text_content = None
    if is_text and size_bytes <= 2_000_000:
        sample_bytes = file.file.read()
        file.file.seek(0)
        try:
            text_content = sample_bytes.decode("utf-8")
        except UnicodeDecodeError:
            is_text = False
    elif size_bytes > 2_000_000:
        is_text = False

    storage_backend = await asyncio.to_thread(_upload_fileobj, r2_key, file.file, mime_type)
    file_url = _build_file_url(r2_key, storage_backend)

    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": file_id,
        "name": filename,
        "type": "file",
        "parent_id": clean_parent_id,
        "owner_id": owner_id,
        "owner_name": actor.get("name") or actor.get("username") or actor.get("email") or "User",
        "owner_email": actor.get("email") or "",
        "r2_key": r2_key,
        "file_url": file_url,
        "storage_backend": storage_backend,
        "mime_type": mime_type,
        "size_bytes": size_bytes,
        "is_editable_text": is_text,
        "text_content": text_content,
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": actor.get("name") or actor.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=file_id,
        item_name=filename,
        item_type="file",
        action="write",
        operation="upload_file",
        user=actor,
        storage_backend=storage_backend,
        details={"parent_id": clean_parent_id, "size_bytes": size_bytes, "mime_type": mime_type, "r2_key": r2_key},
    )
    doc["effective_access"] = "write"
    doc["can_edit"] = True
    doc["can_manage_access"] = True
    return doc


@router.get("/items/{item_id}")
async def get_item(item_id: str, user: dict = Depends(get_current_user)):
    """Read a file or folder's details (and text content if editable). Logs a `read` event."""
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    access = await _effective_access(item, user)
    if not access:
        raise HTTPException(status_code=403, detail="You do not have access to this item")

    # If it's an editable text file and text_content wasn't cached, load from R2
    if item.get("type") == "file" and item.get("is_editable_text") and item.get("text_content") is None:
        try:
            raw = await asyncio.to_thread(
                _download_bytes, item["r2_key"], item.get("storage_backend", "local")
            )
            item["text_content"] = raw.decode("utf-8", errors="replace")
        except HTTPException:
            item["text_content"] = ""

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type=item["type"],
        action="read",
        operation="view",
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"access_level": access},
    )

    item["effective_access"] = access
    item["can_edit"] = access == "write"
    item["can_manage_access"] = (item.get("owner_id") == _uid(user)) or (_is_admin(user) and not (user.get("read_only") or user.get("is_read_only")))
    return item


def _parse_office_preview(filename: str, data: bytes) -> Dict[str, Any]:
    """Extract structured preview content for DOCX / XLSX / CSV files."""
    import io
    lower = (filename or "").lower()

    if lower.endswith(".docx"):
        from docx import Document

        doc = Document(io.BytesIO(data))
        paragraphs = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
        tables = []
        for tbl in doc.tables[:20]:
            rows = []
            for row in tbl.rows[:200]:
                rows.append([cell.text.strip() for cell in row.cells[:30]])
            if rows:
                tables.append(rows)
        return {"preview_type": "docx", "paragraphs": paragraphs[:2000], "tables": tables}

    if lower.endswith(".xlsx") or lower.endswith(".xlsm"):
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
        sheets = []
        try:
            for sheet_name in wb.sheetnames[:15]:
                ws = wb[sheet_name]
                rows = []
                for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
                    if r_idx >= 300:
                        break
                    cells = ["" if v is None else str(v) for v in row[:40]]
                    if any(cells):
                        rows.append(cells)
                sheets.append({"name": sheet_name, "rows": rows})
        finally:
            wb.close()
        return {"preview_type": "spreadsheet", "sheets": sheets}

    if lower.endswith(".csv"):
        import csv

        text = data.decode("utf-8", errors="replace")
        reader = csv.reader(io.StringIO(text))
        rows = []
        for r_idx, row in enumerate(reader):
            if r_idx >= 300:
                break
            rows.append([str(c) for c in row[:40]])
        return {"preview_type": "spreadsheet", "sheets": [{"name": "Sheet 1", "rows": rows}]}

    return {"preview_type": "unsupported"}


@router.get("/items/{item_id}/download")
async def download_item(
    item_id: str,
    inline: bool = Query(False),
    user: dict = Depends(get_current_user),
):
    """Download or inline-preview file contents from Cloudflare R2 (or local fallback). Logs a `read` event."""
    item = await db.file_management_items.find_one({"id": item_id, "type": "file"}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="File not found")

    access = await _effective_access(item, user)
    if not access:
        raise HTTPException(status_code=403, detail="You do not have read access to this file")

    data = await asyncio.to_thread(
        _download_bytes, item["r2_key"], item.get("storage_backend", "local")
    )

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type="file",
        action="read",
        operation="preview" if inline else "download",
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"size_bytes": len(data), "inline": inline},
    )

    filename = item["name"].replace('"', "")
    media_type = item.get("mime_type") or ""
    if not media_type or media_type == "application/octet-stream":
        media_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    disposition = "inline" if inline else "attachment"
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"'},
    )


@router.get("/items/{item_id}/preview-doc")
async def preview_office_item(item_id: str, user: dict = Depends(get_current_user)):
    """Return structured inline preview JSON for Word (.docx) and Excel/CSV (.xlsx/.csv) files."""
    item = await db.file_management_items.find_one({"id": item_id, "type": "file"}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="File not found")

    access = await _effective_access(item, user)
    if not access:
        raise HTTPException(status_code=403, detail="You do not have read access to this file")

    data = await asyncio.to_thread(
        _download_bytes, item["r2_key"], item.get("storage_backend", "local")
    )

    try:
        parsed = await asyncio.to_thread(_parse_office_preview, item["name"], data)
    except Exception as exc:
        logger.warning("Failed to parse office preview for %s: %s", item["name"], exc)
        raise HTTPException(status_code=422, detail=f"Could not generate preview for {item['name']}")

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type="file",
        action="read",
        operation="preview",
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"preview_type": parsed.get("preview_type")},
    )
    return parsed


@router.put("/items/{item_id}")
async def update_item(
    item_id: str,
    payload: UpdateItemRequest,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Rename, move (`parent_id`), or edit a file, folder, or link. Logs a `write` event."""
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    access = await _effective_access(item, user)
    if access != "write":
        raise HTTPException(status_code=403, detail="Write access required to edit this item")

    actor = await resolve_requested_actor(user, request)
    updates: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": _uid(actor),
        "updated_by_name": actor.get("name") or actor.get("email") or "User",
    }
    details: Dict[str, Any] = {}
    operation = "edit_file"

    if "parent_id" in getattr(payload, "model_fields_set", set()):
        raw_pid = (payload.parent_id or "").strip() if isinstance(payload.parent_id, str) else ""
        new_parent_id = None if (not raw_pid or raw_pid.lower() in ("root", "null", "none")) else raw_pid
        if new_parent_id != item.get("parent_id"):
            if new_parent_id is not None:
                if item.get("type") == "folder":
                    if new_parent_id == item_id:
                        raise HTTPException(status_code=400, detail="Cannot move a folder into itself")
                    anc_cursor = new_parent_id
                    visited_anc = set()
                    while anc_cursor and anc_cursor not in visited_anc:
                        visited_anc.add(anc_cursor)
                        if anc_cursor == item_id:
                            raise HTTPException(status_code=400, detail="Cannot move a folder into its own subfolder")
                        anc_doc = await db.file_management_items.find_one({"id": anc_cursor}, {"_id": 0, "parent_id": 1})
                        anc_cursor = (anc_doc or {}).get("parent_id")
                target_folder = await db.file_management_items.find_one(
                    {"id": new_parent_id, "type": "folder"}, {"_id": 0}
                )
                if not target_folder:
                    raise HTTPException(status_code=404, detail="Target folder not found")
                if await _effective_access(target_folder, user) != "write":
                    raise HTTPException(status_code=403, detail="Write access required on destination folder")
            details["old_parent_id"] = item.get("parent_id")
            details["new_parent_id"] = new_parent_id
            updates["parent_id"] = new_parent_id
            operation = "move"

    if payload.name is not None and payload.name.strip() and payload.name.strip() != item["name"]:
        details["old_name"] = item["name"]
        details["new_name"] = payload.name.strip()
        updates["name"] = payload.name.strip()
        operation = "rename"

    if payload.content is not None and item.get("type") == "file":
        raw_bytes = payload.content.encode("utf-8")
        r2_key = item.get("r2_key") or _build_r2_file_key(
            item["id"],
            updates.get("name", item["name"]),
        )
        storage_backend = await asyncio.to_thread(
            _upload_bytes, r2_key, raw_bytes, item.get("mime_type") or "text/plain"
        )
        updates["text_content"] = payload.content
        updates["size_bytes"] = len(raw_bytes)
        updates["r2_key"] = r2_key
        updates["file_url"] = _build_file_url(r2_key, storage_backend)
        updates["storage_backend"] = storage_backend
        updates["is_editable_text"] = True
        details["size_bytes"] = len(raw_bytes)
        operation = "edit_file"

    if payload.external_url is not None and item.get("type") == "link":
        clean_url = payload.external_url.strip()
        if not (clean_url.startswith("http://") or clean_url.startswith("https://")):
            raise HTTPException(status_code=400, detail="Valid URL starting with http:// or https:// is required")
        updates["external_url"] = clean_url
        details["external_url"] = clean_url
        operation = "edit_link"

    if payload.description is not None and item.get("type") == "link":
        updates["description"] = payload.description.strip()
        operation = "edit_link"

    await db.file_management_items.update_one({"id": item_id}, {"$set": updates})
    updated = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})

    await _log_file_event(
        item_id=item_id,
        item_name=updated["name"],
        item_type=updated["type"],
        action="write",
        operation=operation,
        user=actor,
        storage_backend=updated.get("storage_backend", ""),
        details=details,
    )

    updated["effective_access"] = "write"
    updated["can_edit"] = True
    updated["can_manage_access"] = (
        updated.get("owner_id") in (_uid(user), _uid(actor))
        or (_is_admin(user) and not (user.get("read_only") or user.get("is_read_only")))
    )
    return updated


def _clean_permission_entries(entries: List[PermissionEntry], owner_id: Optional[str] = None, read_only_hub: bool = False) -> List[dict]:
    cleaned: List[dict] = []
    seen = set()
    for p in entries:
        ptype = (p.target_type or ("role" if p.role_id and not p.user_id else "user")).strip().lower()
        if ptype in ("role", "all_roles"):
            rid = (p.role_id or "").strip()
            rname = (p.role_name or "").strip()
            if ptype == "all_roles" or rid in ("*", "__all__"):
                rid = "*"
                rname = "All Roles"
                ptype = "role"
            if not rid and not rname:
                continue
            key = ("role", rid or rname.lower())
            if key in seen:
                continue
            seen.add(key)
            access_val = "read" if read_only_hub else ("write" if (p.access or "").lower() in ("write", "edit") else "read")
            cleaned.append({
                "target_type": "role",
                "role_id": rid,
                "role_name": rname,
                "access": access_val,
            })
        else:
            uid_val = (p.user_id or "").strip()
            if not uid_val or uid_val == owner_id:
                continue
            key = ("user", uid_val)
            if key in seen:
                continue
            seen.add(key)
            access_val = "read" if read_only_hub else ("write" if (p.access or "").lower() in ("write", "edit") else "read")
            cleaned.append({
                "target_type": "user",
                "user_id": uid_val,
                "user_name": p.user_name or "",
                "user_email": p.user_email or "",
                "access": access_val,
            })
    return cleaned


@router.put("/items/{item_id}/permissions")
async def update_item_permissions(
    item_id: str,
    payload: UpdatePermissionsRequest,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Grant, update, or revoke user/role read/write access on a file, folder, or Central Hub folder.
    Central Hub folders require Admin; Drive items require owner or Admin. Logs a `write` event.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    if item_id in _HUB_FOLDER_META:
        if not _is_admin(user):
            raise HTTPException(status_code=403, detail="Only admins can manage Central Documents Hub access")
        cleaned = _clean_permission_entries(payload.permissions, owner_id="system_hub", read_only_hub=True)
        await db.system_state.update_one(
            {"id": HUB_PERM_STATE_ID},
            {"$set": {f"folders.{item_id}": cleaned, "updated_at": now_iso, "updated_by": _uid(user)}},
            upsert=True,
        )
        hub_name = _HUB_FOLDER_META[item_id][0]
        await _log_file_event(
            item_id=item_id,
            item_name=hub_name,
            item_type="folder",
            action="write",
            operation="update_permissions",
            user=user,
            storage_backend="redirect_hub",
            details={"shared_with_count": len(cleaned), "permissions": cleaned, "is_virtual_hub": True},
        )
        return {"id": item_id, "permissions": cleaned}

    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    actor = await resolve_requested_actor(user, request)
    is_write_admin = _is_admin(user) and not (user.get("read_only") or user.get("is_read_only"))
    if item.get("owner_id") not in (_uid(user), _uid(actor)) and not is_write_admin:
        raise HTTPException(status_code=403, detail="Only the owner can manage access")

    cleaned = _clean_permission_entries(payload.permissions, owner_id=item.get("owner_id"), read_only_hub=False)

    await db.file_management_items.update_one(
        {"id": item_id},
        {"$set": {"permissions": cleaned, "updated_at": now_iso}},
    )

    await _log_file_event(
        item_id=item_id,
        item_name=item["name"],
        item_type=item["type"],
        action="write",
        operation="update_permissions",
        user=actor,
        storage_backend=item.get("storage_backend", ""),
        details={"shared_with_count": len(cleaned), "permissions": cleaned},
    )

    return {"id": item_id, "permissions": cleaned}


@router.delete("/items/{item_id}")
async def delete_item(
    item_id: str,
    request: Request = None,
    user: dict = Depends(get_current_user),
):
    """Delete a file, folder, or link (owner or Admin). Logs a `write` event."""
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    actor = await resolve_requested_actor(user, request)
    is_write_admin = _is_admin(actor) and not (actor.get("read_only") or actor.get("is_read_only"))
    if item.get("owner_id") not in (_uid(user), _uid(actor)) and not is_write_admin:
        raise HTTPException(status_code=403, detail="Only the owner can delete this item")

    to_delete = [item]
    if item.get("type") == "folder":
        queue = [item["id"]]
        while queue:
            curr = queue.pop(0)
            children = await db.file_management_items.find({"parent_id": curr}, {"_id": 0}).to_list(500)
            for child in children:
                to_delete.append(child)
                if child.get("type") == "folder":
                    queue.append(child["id"])

    # Atomically claim the root item so concurrent/double delete requests cannot both execute or log twice
    claim_res = await db.file_management_items.delete_one({"id": item["id"]})
    if claim_res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Item not found")

    child_ids = [target["id"] for target in to_delete if target["id"] != item["id"]]
    if child_ids:
        await db.file_management_items.delete_many({"id": {"$in": child_ids}})

    for target in to_delete:
        if target.get("type") in ("file", "folder") and target.get("r2_key"):
            await asyncio.to_thread(
                _delete_object, target.get("r2_key"), target.get("storage_backend")
            )

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type=item["type"],
        action="write",
        operation="delete",
        user=actor,
        storage_backend=item.get("storage_backend", ""),
        details={"deleted_count": len(to_delete)},
    )

    return {"deleted": True, "deleted_count": len(to_delete)}


@router.get("/logs")
async def list_file_management_logs(
    item_id: Optional[str] = None,
    action: Optional[str] = Query(None, pattern="^(read|write)$"),
    user_id: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    user: dict = Depends(get_current_user),
):
    """Fetch MongoDB read/write audit logs for File Management.
    Admins see all logs; non-admins see logs for their own actions or items they own.
    """
    query: Dict[str, Any] = {
        "$nor": [
            {"user_email": {"$regex": "dummy", "$options": "i"}},
            {"user_name": {"$regex": "dummy", "$options": "i"}},
        ]
    }
    if item_id:
        query["item_id"] = item_id
    if action:
        query["action"] = action

    if not _is_admin(user):
        uid = _uid(user)
        owned_items = await db.file_management_items.find(
            {"owner_id": uid}, {"_id": 0, "id": 1}
        ).to_list(500)
        owned_ids = [i["id"] for i in owned_items]
        query["$or"] = [
            {"user_id": uid},
            {"item_id": {"$in": owned_ids}},
        ]

    if user_id and user_id.strip():
        uid_filter = user_id.strip()
        if "$or" in query:
            query["$and"] = [{"$or": query.pop("$or")}, {"user_id": uid_filter}]
        else:
            query["user_id"] = uid_filter

    logs = await db.file_management_logs.find(query, {"_id": 0}).sort("timestamp", -1).to_list(limit)
    logs = [l for l in logs if not _is_dummy_actor(l)]
    return {"logs": logs, "total": len(logs)}


def _cleanup_r2_bucket_sync(active_keys: set[str], purge_all: bool = False) -> Dict[str, Any]:
    """Abort incomplete multipart uploads and delete orphaned (or all) R2 objects."""
    client = _get_r2_client()
    if client is None:
        return {"r2_configured": False, "deleted_objects": 0, "aborted_multiparts": 0, "remaining_objects": 0}

    cfg = _r2_config()
    bucket = cfg["bucket"]
    aborted_mpus = 0
    deleted_objs = 0
    remaining_objs = 0
    remaining_bytes = 0

    try:
        mpus = client.list_multipart_uploads(Bucket=bucket)
        for u in mpus.get("Uploads") or []:
            client.abort_multipart_upload(Bucket=bucket, Key=u["Key"], UploadId=u["UploadId"])
            aborted_mpus += 1
    except Exception as exc:
        logger.warning("R2 multipart cleanup warning: %s", exc)

    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket):
        for obj in page.get("Contents") or []:
            key = obj["Key"]
            if key.startswith("public-media/") and not purge_all:
                remaining_objs += 1
                remaining_bytes += int(obj.get("Size") or 0)
            elif purge_all or key not in active_keys:
                client.delete_object(Bucket=bucket, Key=key)
                deleted_objs += 1
            else:
                remaining_objs += 1
                remaining_bytes += int(obj.get("Size") or 0)

    return {
        "r2_configured": True,
        "bucket": bucket,
        "deleted_objects": deleted_objs,
        "aborted_multiparts": aborted_mpus,
        "remaining_objects": remaining_objs,
        "remaining_bytes": remaining_bytes,
    }


@router.post("/storage/cleanup")
async def cleanup_r2_storage(
    purge_all: bool = Query(False),
    user: dict = Depends(get_current_user),
):
    """Admin-only cleanup: aborts incomplete multipart uploads and deletes orphaned (or all) R2 objects."""
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admin access required")

    docs = await db.file_management_items.find(
        {"r2_key": {"$exists": True, "$ne": ""}}, {"_id": 0, "r2_key": 1}
    ).to_list(10000)
    active_keys = {d["r2_key"] for d in docs if d.get("r2_key")}

    result = await asyncio.to_thread(_cleanup_r2_bucket_sync, active_keys, purge_all)
    if purge_all:
        await db.file_management_items.delete_many({"type": "file", "storage_backend": "cloudflare_r2"})
    return result


# ── Public Media Redirect (Cloudflare R2 offload for heavy site videos/PDFs) ──
public_media_router = APIRouter(tags=["Public Media"])

_PUBLIC_MEDIA_R2_KEYS: Dict[str, str] = {
    "techfest/hero-video.mp4": "public-media/techfest/hero-video.mp4",
    "franchise/hero.mp4": "public-media/franchise/hero.mp4",
    "brochure-future-skills-cbse-icse.pdf": "public-media/brochure-future-skills-cbse-icse.pdf",
    "franchise/oll-franchise-brochure.pdf": "public-media/franchise/oll-franchise-brochure.pdf",
    "school/stem-preschool-hero.mp4": "public-media/school/stem-preschool-hero.mp4",
    "school/icse-code66-hero.mp4": "public-media/school/icse-code66-hero.mp4",
    "school/all-grade-projects.mp4": "public-media/school/all-grade-projects.mp4",
    "school/school-lab-sample.mp4": "public-media/school/school-lab-sample.mp4",
}
_PUBLIC_MEDIA_URL_CACHE: Dict[str, tuple[str, float]] = {}
_PUBLIC_MEDIA_CACHE_TTL = 3600.0  # 1 hour cache for 12-hour presigned URLs


@public_media_router.get("/public/media/{asset_key:path}")
async def redirect_public_media(asset_key: str):
    """302-redirect public videos/brochures directly to Cloudflare R2 presigned URLs."""
    r2_key = _PUBLIC_MEDIA_R2_KEYS.get(asset_key.lstrip("/"))
    if not r2_key:
        raise HTTPException(status_code=404, detail="Media asset not found")

    now = time.monotonic()
    cached = _PUBLIC_MEDIA_URL_CACHE.get(r2_key)
    if cached and (now - cached[1]) < _PUBLIC_MEDIA_CACHE_TTL:
        return RedirectResponse(
            url=cached[0],
            status_code=302,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    client = _get_r2_client()
    if client is None:
        raise HTTPException(status_code=503, detail="R2 storage not configured")

    cfg = _r2_config()
    presigned_url = client.generate_presigned_url(
        "get_object",
        Params={"Bucket": cfg["bucket"], "Key": r2_key},
        ExpiresIn=43200,
    )
    _PUBLIC_MEDIA_URL_CACHE[r2_key] = (presigned_url, now)
    return RedirectResponse(
        url=presigned_url,
        status_code=302,
        headers={"Cache-Control": "public, max-age=3600"},
    )
