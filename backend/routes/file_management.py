"""
File Management (Drive) Module with Cloudflare R2 Storage & MongoDB Read/Write Audit Logs.

Features:
- Google Drive-like folder and file hierarchy stored in `db.file_management_items`
- Binary & text file storage on Cloudflare R2 (via S3-compatible boto3 client using env vars)
  with graceful local fallback until R2 credentials are configured in `.env`
- Per-user granular access control (`read` or `write`) on files & folders
- Admins (`admin` / `super_admin`) automatically have full `read` and `write` access to all items
- Every read and write operation is logged in `db.file_management_logs`
"""
from __future__ import annotations

import logging
import mimetypes
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from .shared import db, get_current_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/file-management", tags=["File Management"])

# ── Cloudflare R2 Configuration (loaded from .env via os.getenv) ───────
CLOUDFLARE_R2_ACCOUNT_ID = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "")
CLOUDFLARE_R2_ACCESS_KEY_ID = os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "")
CLOUDFLARE_R2_SECRET_ACCESS_KEY = os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "")
CLOUDFLARE_R2_BUCKET_NAME = os.getenv("CLOUDFLARE_R2_BUCKET_NAME", "")
CLOUDFLARE_R2_ENDPOINT_URL = os.getenv("CLOUDFLARE_R2_ENDPOINT_URL", "")
CLOUDFLARE_R2_PUBLIC_URL = os.getenv("CLOUDFLARE_R2_PUBLIC_URL", "")
CLOUDFLARE_R2_API_TOKEN = os.getenv("CLOUDFLARE_R2_API_TOKEN", "")

LOCAL_FALLBACK_DIR = Path(__file__).resolve().parent.parent / "uploads" / "file_management"
LOCAL_FALLBACK_DIR.mkdir(parents=True, exist_ok=True)


def _r2_config() -> Dict[str, str]:
    """Read R2 env vars dynamically so changes to environment are picked up."""
    account_id = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", CLOUDFLARE_R2_ACCOUNT_ID).strip()
    access_key = os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID", CLOUDFLARE_R2_ACCESS_KEY_ID).strip()
    secret_key = os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", CLOUDFLARE_R2_SECRET_ACCESS_KEY).strip()
    bucket = os.getenv("CLOUDFLARE_R2_BUCKET_NAME", CLOUDFLARE_R2_BUCKET_NAME).strip()
    endpoint = os.getenv("CLOUDFLARE_R2_ENDPOINT_URL", CLOUDFLARE_R2_ENDPOINT_URL).strip()
    if not endpoint and account_id:
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"
    public_url = os.getenv("CLOUDFLARE_R2_PUBLIC_URL", CLOUDFLARE_R2_PUBLIC_URL).strip()
    api_token = os.getenv("CLOUDFLARE_R2_API_TOKEN", CLOUDFLARE_R2_API_TOKEN).strip()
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
    """Return a boto3 S3 client configured for Cloudflare R2, or None if not configured."""
    if not _is_r2_configured():
        return None
    import boto3
    from botocore.config import Config

    cfg = _r2_config()
    return boto3.client(
        "s3",
        endpoint_url=cfg["endpoint"],
        aws_access_key_id=cfg["access_key"],
        aws_secret_access_key=cfg["secret_key"],
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )


def _upload_bytes(r2_key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Upload bytes to Cloudflare R2 if configured, otherwise save locally as fallback.
    Returns storage backend string ('cloudflare_r2' or 'local').
    """
    client = _get_r2_client()
    if client is not None:
        cfg = _r2_config()
        client.put_object(
            Bucket=cfg["bucket"],
            Key=r2_key,
            Body=data,
            ContentType=content_type or "application/octet-stream",
        )
        return "cloudflare_r2"

    # Local fallback while Cloudflare R2 credentials are pending in .env
    target = LOCAL_FALLBACK_DIR / r2_key.replace("/", "__")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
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
            raise HTTPException(status_code=404, detail="File object not found in Cloudflare R2")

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


def _direct_access(item: dict, user: dict) -> Optional[str]:
    """Return direct access level ('write' | 'read' | None) for a single item."""
    if _is_admin(user):
        return "write"
    uid = _uid(user)
    email = (user.get("email") or "").strip().lower()
    if item.get("owner_id") == uid:
        return "write"
    for perm in item.get("permissions") or []:
        p_uid = str(perm.get("user_id") or "")
        p_email = (perm.get("user_email") or "").strip().lower()
        if (uid and p_uid == uid) or (email and p_email == email):
            lvl = (perm.get("access") or "read").lower()
            return "write" if lvl in ("write", "edit") else "read"
    return None


async def _effective_access(item: dict, user: dict) -> Optional[str]:
    """Resolve effective access ('write' | 'read' | None) including parent folder inheritance."""
    if _is_admin(user):
        return "write"

    best = _direct_access(item, user)
    if best == "write":
        return "write"

    # Walk up parent folders to inherit shared folder access
    visited = set()
    parent_id = item.get("parent_id")
    while parent_id and parent_id not in visited:
        visited.add(parent_id)
        parent = await db.file_management_items.find_one({"id": parent_id}, {"_id": 0})
        if not parent:
            break
        p_access = _direct_access(parent, user)
        if p_access == "write":
            return "write"
        if p_access == "read" and best is None:
            best = "read"
        parent_id = parent.get("parent_id")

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
    log_doc = {
        "id": str(uuid.uuid4()),
        "item_id": item_id,
        "item_name": item_name,
        "item_type": item_type,
        "action": action,
        "operation": operation,
        "user_id": _uid(user),
        "user_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "user_email": user.get("email") or "",
        "user_role": user.get("role") or "",
        "storage_backend": storage_backend or ("cloudflare_r2" if _is_r2_configured() else "local"),
        "details": details or {},
        "timestamp": datetime.now(timezone.utc).isoformat(),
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


class PermissionEntry(BaseModel):
    user_id: str
    user_name: Optional[str] = ""
    user_email: Optional[str] = ""
    access: str = "read"  # "read" | "write"


class UpdatePermissionsRequest(BaseModel):
    permissions: List[PermissionEntry]


# ── Endpoints ──────────────────────────────────────────────────────────

@router.get("/status")
async def get_file_management_status(user: dict = Depends(get_current_user)):
    cfg = _r2_config()
    return {
        "r2_configured": _is_r2_configured(),
        "bucket_name": cfg["bucket"] or None,
        "storage_backend": "cloudflare_r2" if _is_r2_configured() else "local",
        "is_admin": _is_admin(user),
    }


@router.get("/items")
async def list_items(
    parent_id: Optional[str] = None,
    search: Optional[str] = None,
    scope: str = Query("all", pattern="^(all|my_drive|shared)$"),
    user: dict = Depends(get_current_user),
):
    """List folders and files accessible to the current user.
    Admins see all files & folders with full read/write access.
    """
    uid = _uid(user)
    admin = _is_admin(user)

    query: Dict[str, Any] = {}
    if search and search.strip():
        query["name"] = {"$regex": search.strip(), "$options": "i"}
    else:
        if scope == "shared" and not parent_id:
            # Show all items shared directly with this user at top-level of "Shared With Me"
            pass
        else:
            query["parent_id"] = parent_id if parent_id else None

    if scope == "my_drive":
        query["owner_id"] = uid

    raw_items = await db.file_management_items.find(
        query, {"_id": 0, "text_content": 0}
    ).sort([("type", -1), ("updated_at", -1)]).to_list(1000)

    visible: List[dict] = []
    for item in raw_items:
        access = "write" if admin else await _effective_access(item, user)
        if not access:
            continue
        if scope == "shared" and not parent_id:
            # Exclude items the user owns themselves from "Shared With Me"
            if item.get("owner_id") == uid:
                continue
        item["effective_access"] = access
        item["can_edit"] = access == "write"
        item["can_manage_access"] = admin or item.get("owner_id") == uid
        visible.append(item)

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
    }


@router.post("/folders")
async def create_folder(
    payload: CreateFolderRequest,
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

    now_iso = datetime.now(timezone.utc).isoformat()
    folder_id = str(uuid.uuid4())
    doc = {
        "id": folder_id,
        "name": name,
        "type": "folder",
        "parent_id": parent_id,
        "owner_id": _uid(user),
        "owner_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "owner_email": user.get("email") or "",
        "permissions": [],
        "storage_backend": "cloudflare_r2" if _is_r2_configured() else "local",
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": _uid(user),
        "updated_by_name": user.get("name") or user.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=folder_id,
        item_name=name,
        item_type="folder",
        action="write",
        operation="create_folder",
        user=user,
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
    user: dict = Depends(get_current_user),
):
    """Create a new text/document file directly in the Drive and persist to Cloudflare R2."""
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

    file_id = str(uuid.uuid4())
    owner_id = _uid(user)
    raw_bytes = (payload.content or "").encode("utf-8")
    mime_type = payload.mime_type or mimetypes.guess_type(name)[0] or "text/plain"
    r2_key = f"drive/{owner_id}/{file_id}/{name}"
    storage_backend = _upload_bytes(r2_key, raw_bytes, mime_type)

    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": file_id,
        "name": name,
        "type": "file",
        "parent_id": parent_id,
        "owner_id": owner_id,
        "owner_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "owner_email": user.get("email") or "",
        "r2_key": r2_key,
        "storage_backend": storage_backend,
        "mime_type": mime_type,
        "size_bytes": len(raw_bytes),
        "is_editable_text": True,
        "text_content": payload.content or "",
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": user.get("name") or user.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=file_id,
        item_name=name,
        item_type="file",
        action="write",
        operation="create_file",
        user=user,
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

    link_id = str(uuid.uuid4())
    owner_id = _uid(user)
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
        "owner_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "owner_email": user.get("email") or "",
        "storage_backend": "external_link",
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": user.get("name") or user.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=link_id,
        item_name=name,
        item_type="link",
        action="write",
        operation="add_link",
        user=user,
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
    user: dict = Depends(get_current_user),
):
    """Upload a file to Cloudflare R2 (or local fallback) and record it in MongoDB."""
    clean_parent_id = (parent_id or "").strip() or None
    if clean_parent_id:
        parent = await db.file_management_items.find_one(
            {"id": clean_parent_id, "type": "folder"}, {"_id": 0}
        )
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found")
        if await _effective_access(parent, user) != "write":
            raise HTTPException(status_code=403, detail="Write access required to upload here")

    raw_bytes = await file.read()
    filename = file.filename or f"file-{uuid.uuid4().hex[:8]}"
    mime_type = file.content_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    file_id = str(uuid.uuid4())
    owner_id = _uid(user)
    r2_key = f"drive/{owner_id}/{file_id}/{filename}"
    storage_backend = _upload_bytes(r2_key, raw_bytes, mime_type)

    is_text = mime_type.startswith("text/") or filename.lower().endswith(
        (".txt", ".md", ".csv", ".json", ".xml", ".html", ".js", ".py")
    )
    text_content = None
    if is_text and len(raw_bytes) <= 2_000_000:
        try:
            text_content = raw_bytes.decode("utf-8")
        except UnicodeDecodeError:
            is_text = False

    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": file_id,
        "name": filename,
        "type": "file",
        "parent_id": clean_parent_id,
        "owner_id": owner_id,
        "owner_name": user.get("name") or user.get("username") or user.get("email") or "User",
        "owner_email": user.get("email") or "",
        "r2_key": r2_key,
        "storage_backend": storage_backend,
        "mime_type": mime_type,
        "size_bytes": len(raw_bytes),
        "is_editable_text": is_text,
        "text_content": text_content,
        "permissions": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "updated_by": owner_id,
        "updated_by_name": user.get("name") or user.get("email") or "User",
    }
    await db.file_management_items.insert_one(doc)
    doc.pop("_id", None)

    await _log_file_event(
        item_id=file_id,
        item_name=filename,
        item_type="file",
        action="write",
        operation="upload_file",
        user=user,
        storage_backend=storage_backend,
        details={"parent_id": clean_parent_id, "size_bytes": len(raw_bytes), "mime_type": mime_type, "r2_key": r2_key},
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
            raw = _download_bytes(item["r2_key"], item.get("storage_backend", "local"))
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
    item["can_manage_access"] = _is_admin(user) or item.get("owner_id") == _uid(user)
    return item


@router.get("/items/{item_id}/download")
async def download_item(item_id: str, user: dict = Depends(get_current_user)):
    """Download file contents from Cloudflare R2 (or local fallback). Logs a `read` event."""
    item = await db.file_management_items.find_one({"id": item_id, "type": "file"}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="File not found")

    access = await _effective_access(item, user)
    if not access:
        raise HTTPException(status_code=403, detail="You do not have read access to this file")

    data = _download_bytes(item["r2_key"], item.get("storage_backend", "local"))

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type="file",
        action="read",
        operation="download",
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"size_bytes": len(data)},
    )

    filename = item["name"].replace('"', "")
    return Response(
        content=data,
        media_type=item.get("mime_type") or "application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.put("/items/{item_id}")
async def update_item(
    item_id: str,
    payload: UpdateItemRequest,
    user: dict = Depends(get_current_user),
):
    """Rename a file/folder or edit a text file's content (re-uploaded to R2). Logs a `write` event."""
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    access = await _effective_access(item, user)
    if access != "write":
        raise HTTPException(status_code=403, detail="Write access required to edit this item")

    updates: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": _uid(user),
        "updated_by_name": user.get("name") or user.get("email") or "User",
    }
    details: Dict[str, Any] = {}
    operation = "edit_file"

    if payload.name is not None and payload.name.strip() and payload.name.strip() != item["name"]:
        details["old_name"] = item["name"]
        details["new_name"] = payload.name.strip()
        updates["name"] = payload.name.strip()
        operation = "rename"

    if payload.content is not None and item.get("type") == "file":
        raw_bytes = payload.content.encode("utf-8")
        r2_key = item.get("r2_key") or f"drive/{item.get('owner_id')}/{item['id']}/{updates.get('name', item['name'])}"
        storage_backend = _upload_bytes(r2_key, raw_bytes, item.get("mime_type") or "text/plain")
        updates["text_content"] = payload.content
        updates["size_bytes"] = len(raw_bytes)
        updates["r2_key"] = r2_key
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
        user=user,
        storage_backend=updated.get("storage_backend", ""),
        details=details,
    )

    updated["effective_access"] = "write"
    updated["can_edit"] = True
    updated["can_manage_access"] = _is_admin(user) or updated.get("owner_id") == _uid(user)
    return updated


@router.put("/items/{item_id}/permissions")
async def update_item_permissions(
    item_id: str,
    payload: UpdatePermissionsRequest,
    user: dict = Depends(get_current_user),
):
    """Grant, update, or revoke user read/write access on a file or folder.
    Only the item owner or an Admin can modify permissions. Logs a `write` event.
    """
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    if not _is_admin(user) and item.get("owner_id") != _uid(user):
        raise HTTPException(status_code=403, detail="Only the owner or an admin can manage access")

    cleaned: List[dict] = []
    seen = set()
    for p in payload.permissions:
        if not p.user_id or p.user_id in seen or p.user_id == item.get("owner_id"):
            continue
        seen.add(p.user_id)
        access_val = "write" if (p.access or "").lower() in ("write", "edit") else "read"
        cleaned.append({
            "user_id": p.user_id,
            "user_name": p.user_name or "",
            "user_email": p.user_email or "",
            "access": access_val,
        })

    now_iso = datetime.now(timezone.utc).isoformat()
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
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"shared_with_count": len(cleaned), "permissions": cleaned},
    )

    return {"id": item_id, "permissions": cleaned}


@router.delete("/items/{item_id}")
async def delete_item(item_id: str, user: dict = Depends(get_current_user)):
    """Delete a file or folder (recursively deleting children and R2 objects). Logs a `write` event."""
    item = await db.file_management_items.find_one({"id": item_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    if not _is_admin(user) and item.get("owner_id") != _uid(user):
        raise HTTPException(status_code=403, detail="Only the owner or an admin can delete this item")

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

    for target in to_delete:
        if target.get("type") == "file":
            _delete_object(target.get("r2_key"), target.get("storage_backend"))
        await db.file_management_items.delete_one({"id": target["id"]})

    await _log_file_event(
        item_id=item["id"],
        item_name=item["name"],
        item_type=item["type"],
        action="write",
        operation="delete",
        user=user,
        storage_backend=item.get("storage_backend", ""),
        details={"deleted_count": len(to_delete)},
    )

    return {"deleted": True, "deleted_count": len(to_delete)}


@router.get("/logs")
async def list_file_management_logs(
    item_id: Optional[str] = None,
    action: Optional[str] = Query(None, pattern="^(read|write)$"),
    limit: int = Query(100, ge=1, le=500),
    user: dict = Depends(get_current_user),
):
    """Fetch MongoDB read/write audit logs for File Management.
    Admins see all logs; non-admins see logs for their own actions or items they own.
    """
    query: Dict[str, Any] = {}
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

    logs = await db.file_management_logs.find(query, {"_id": 0}).sort("timestamp", -1).to_list(limit)
    return {"logs": logs, "total": len(logs)}
