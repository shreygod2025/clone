"""
Telecalling / Cold-Calling module.

Data model
──────────
telecalling_contacts:
  id, name, phone, alt_phone, email, school_name, city, board, notes, source,
  assigned_to, assigned_to_name,
  call_picked        ('yes'|'no'|None)
  lead_interested    ('yes'|'no'|None)
  products_interested [str]
  meeting_at         (ISO datetime, optional)
  school_inquiry_id  (linked when Interested=Yes)
  imported_batch_id, imported_by, created_at, updated_at

telecalling_activity (per-outcome log — used for the reports view)
  id, contact_id, user_id, user_name, day (YYYY-MM-DD),
  event ('call_made'|'call_picked'|'lead_interested'|'meeting_booked'),
  created_at

Access rules
────────────
- Admins ('admin' role) → see & manage everything.
- Users with the 'telecalling' permission → see & edit ONLY rows assigned to them.
"""
import asyncio
import io
import csv
import json
import re
import time
import uuid
import logging
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Dict, Any, Tuple

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from openpyxl import load_workbook, Workbook

from .shared import (
    db, get_current_user, get_user_identifiers,
    has_permission, has_school_permission, is_relationship_manager,
)
from utils.india_states import resolve_indian_state

logger = logging.getLogger(__name__)
router = APIRouter(tags=["telecalling"])

_TC_INDEXES_ENSURED = False
_TC_INDEX_LOCK = asyncio.Lock()

# In-memory short-lived caches to eliminate redundant DB scans on every filter/page load
_CITY_STATE_MAP_CACHE: Tuple[float, Dict[str, str]] = (0.0, {})
_CITY_STATE_MAP_TTL = 1800.0  # 30 minutes (db.cities is quasi-static)
_SCOPE_FACETS_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_SCOPE_FACETS_TTL = 120.0  # 2 minutes; invalidated on telecalling contact/batch writes


def _invalidate_telecalling_caches() -> None:
    _SCOPE_FACETS_CACHE.clear()


async def ensure_telecalling_indexes() -> None:
    """Idempotently create MongoDB indexes required for fast paginated Telecalling queries."""
    global _TC_INDEXES_ENSURED
    if _TC_INDEXES_ENSURED:
        return
    async with _TC_INDEX_LOCK:
        if _TC_INDEXES_ENSURED:
            return
        try:
            tc = db.telecalling_contacts
            ta = db.telecalling_activity
            await asyncio.gather(
                tc.create_index("id"),
                tc.create_index([("created_at", -1)]),
                tc.create_index([("created_at", 1)]),
                tc.create_index([("batch_id", 1), ("created_at", -1)]),
                tc.create_index([("assigned_to", 1), ("created_at", -1)]),
                tc.create_index([("assigned_to", 1), ("status", 1)]),
                tc.create_index([("call_type", 1), ("created_at", -1)]),
                tc.create_index([("city", 1)]),
                tc.create_index([("meeting_at", 1)]),
                tc.create_index([("followup_at", 1)]),
                tc.create_index([("_source_collection", 1), ("created_at", -1)]),
                ta.create_index([("day", 1), ("user_id", 1)]),
                ta.create_index([("user_id", 1), ("created_at", -1)]),
            )
            _TC_INDEXES_ENSURED = True
        except Exception as exc:
            logger.warning("Could not create all telecalling indexes: %s", exc)

# Only the following headers are recognised on import. First non-empty
# column matching (case-insensitive) is used per row.
XLSX_COLUMNS = [
    ("name",        ["name", "contact_name", "contact name", "full_name", "full name", "contact_person", "contact person", "person_name", "lead_name", "candidate_name", "client_name"]),
    ("phone",       [
        "phone", "mobile", "phone_number", "phone number", "contact", "number",
        "contact_no", "contact no", "contact no.", "contactno", "contact_number", "contact number",
        "phone_no", "phone no", "phone no.", "phoneno",
        "mobile_no", "mobile no", "mobile no.", "mobileno", "mobile_number", "mobile number",
        "cell", "cell_no", "cell no", "tel", "telephone", "whatsapp", "whatsapp_no", "whatsapp number",
        "calling_number", "calling number", "primary phone", "primary contact"
    ]),
    ("alt_phone",   ["alt_phone", "alt phone", "alternate phone", "alternate_phone", "alt_mobile", "alt mobile", "secondary phone", "secondary_phone", "other_phone", "landline", "phone2", "mobile2", "alt no", "alt no."]),
    ("email",       ["email", "email_id", "email id", "email_address", "email address", "mail", "e_mail", "e-mail"]),
    ("school_name", ["school_name", "school name", "school", "institution", "institution_name", "organization", "organization_name", "company", "college"]),
    ("city",        ["city", "location", "town", "district"]),
    ("board",       ["board", "curriculum", "affiliation"]),
    ("notes",       ["notes", "remarks", "comments", "comment", "description"]),
    ("source",      ["source", "lead_source", "campaign"]),
    ("call_type",   ["call_type", "type", "lead_type", "category", "segment"]),
]

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _norm_phone(p: str) -> str:
    digits = re.sub(r"\D+", "", str(p or ""))
    return digits[-10:] if len(digits) > 10 else digits


def _is_super_admin(user: dict) -> bool:
    if not user:
        return False
    return (user.get("role") or "").lower() in {"admin", "super_admin", "superadmin"}


def _is_franchise_manager(user: dict) -> bool:
    if not user:
        return False
    if _is_super_admin(user):
        return False
    role = (user.get("role") or "").lower()
    role_name = (user.get("role_name") or "").lower()
    designation = (user.get("designation") or "").lower()
    email = (user.get("email") or "").lower()
    if email in {"growth@oll.co", "parul.mittal1311@gmail.com", "info@skillba.org"}:
        return True
    username = (user.get("username") or "").lower()
    if username == "komalmulay":
        return True
    name = (user.get("name") or "").lower()
    if "komal" in name and ("mulay" in name or "malay" in name):
        return True
    role_id = str(user.get("role_id") or "")
    if role_id in {"8741cb57-bbae-4cb1-9241-c90a9b54cd6d", "9891080a-1b08-4a84-a447-1fb34e58bf1b"}:
        return True
    mgr_fields = (role, role_name, designation)
    if (
        any("gp_manager" in f or "gp manager" in f or "growth partner manager" in f for f in mgr_fields)
        or any(k in f for f in (role, role_name) for k in ("franchise", "growth_partner", "center_partner", "partner"))
        or any(k in designation for k in ("franchise", "growth partner", "partner"))
        or (user.get("user_type") or "").lower() in ("franchise", "partner", "growth_partner")
    ):
        return True
    if has_permission(user, "franchise_crm"):
        return True
    return False


def _is_admin(user: dict) -> bool:
    """Super Admin or Franchise Manager (used for managerial operations & assignments)."""
    return _is_super_admin(user) or _is_franchise_manager(user)


def _has_telecalling_access(user: dict) -> bool:
    """Check if user has access to telecalling (Admins, Managers, Telecallers, BDEs, Sales, School RMs)."""
    if not user:
        return False
    if _is_admin(user):
        return True
    if has_permission(user, "telecalling") or has_school_permission(user) or is_relationship_manager(user):
        return True
    if user.get("is_telecaller"):
        return True
    role = (user.get("role") or "").lower()
    role_name = (user.get("role_name") or "").lower()
    designation = (user.get("designation") or "").lower()
    department = (user.get("department") or "").lower()
    role_id = str(user.get("role_id") or "")
    if role_id in {"f766100b-ab00-4562-9243-c2d1ede00605"}:  # Business Development Executive role_id
        return True
    role_keywords = (
        "business_development_executive", "business development", "bde",
        "executive", "telecaller", "telecalling", "sales",
    )
    return any(k in field for field in (role, role_name, designation, department) for k in role_keywords)


def _uid(user: dict) -> Optional[str]:
    return user.get("id") or user.get("user_id") or user.get("email")


def _matches_user_field(row: dict, fields: tuple, idents: set) -> bool:
    """Return True if any field on row matches any user identifier (id, user_id, email)."""
    if not row or not idents:
        return False
    for f in fields:
        val = str(row.get(f) or "").strip()
        if val and (val in idents or val.lower() in idents):
            return True
    return False


async def _log_activity(contact_id: str, user: dict, event: str) -> None:
    doc = {
        "id":         str(uuid.uuid4()),
        "contact_id": contact_id,
        "user_id":    _uid(user),
        "user_name":  user.get("name") or user.get("email"),
        "day":        _now()[:10],
        "event":      event,
        "created_at": _now(),
    }
    await db.telecalling_activity.insert_one(doc)


# ── Models ────────────────────────────────────────────────────────
class Contact(BaseModel):
    name:  str = ""
    phone: str = ""
    email: str = ""
    role:  str = ""


class ContactPatch(BaseModel):
    name:               Optional[str] = None
    phone:              Optional[str] = None
    alt_phone:          Optional[str] = None
    email:              Optional[str] = None
    role:               Optional[str] = None
    school_name:         Optional[str] = None
    city:                Optional[str] = None
    address:             Optional[str] = None
    board:               Optional[str] = None
    call_type:           Optional[str] = None   # 'b2b' | 'b2c' | 'franchise'
    source:              Optional[str] = None
    notes:               Optional[str] = None
    status:              Optional[str] = None   # 'new' | 'follow_up' | 'followup_done' | 'no_answer' | 'interested' | 'demo_scheduled' | 'demo_done' | 'meeting_done' | 'converted' | 'not_interested' | 'lost'
    call_picked:         Optional[str] = None   # 'yes' | 'no'
    lead_interested:     Optional[str] = None   # 'yes' | 'no'
    products_interested: Optional[List[str]] = None
    followup_at:         Optional[str] = None   # ISO datetime
    followup_status:     Optional[str] = None   # 'none' | 'scheduled' | 'completed'
    meeting_at:          Optional[str] = None   # ISO datetime
    demo_status:         Optional[str] = None   # 'none' | 'scheduled' | 'completed'
    meeting_mode:        Optional[str] = None   # 'online' | 'offline'
    demo_type:           Optional[str] = None   # 'online' | 'offline'
    meeting_link:        Optional[str] = None
    meeting_address:     Optional[str] = None
    contacts:            Optional[List[Contact]] = None  # additional contacts
    assigned_to:         Optional[str] = None
    extra_fields:        Optional[Dict[str, Any]] = None


class ContactCreate(BaseModel):
    name:                Optional[str] = ""
    phone:               str
    alt_phone:           Optional[str] = ""
    email:               Optional[str] = ""
    role:                Optional[str] = ""
    school_name:         Optional[str] = ""
    city:                Optional[str] = ""
    address:             Optional[str] = ""
    board:               Optional[str] = ""
    call_type:           Optional[str] = "b2b"  # 'b2b' | 'b2c' | 'franchise'
    notes:               Optional[str] = ""
    comments:            Optional[str] = ""
    source:              Optional[str] = "Manual Entry"
    status:              Optional[str] = "new"
    call_picked:         Optional[str] = None
    lead_interested:     Optional[str] = None
    products_interested: Optional[List[str]] = None
    assigned_to:         Optional[str] = None
    followup_at:         Optional[str] = None
    meeting_at:          Optional[str] = None
    date:                Optional[str] = None
    meeting_mode:        Optional[str] = "offline"
    demo_type:           Optional[str] = "offline"
    meeting_link:        Optional[str] = ""
    meeting_address:     Optional[str] = ""
    batch_name:          Optional[str] = None
    batch_id:            Optional[str] = None
    extra_fields:        Optional[Dict[str, Any]] = None


class ImportOptions(BaseModel):
    assign_mode:   str = "single"            # 'single' | 'auto'
    assigned_to:   Optional[str] = None
    auto_pool:     List[str] = []
    default_source: Optional[str] = None


# ── Sample template download ─────────────────────────────────────
@router.get("/telecalling/sample-template.xlsx")
async def download_sample_template(user: dict = Depends(get_current_user)):
    wb = Workbook()
    ws = wb.active
    ws.title = "Contacts"
    headers = [k for k, _ in XLSX_COLUMNS]
    ws.append(headers)
    ws.append(["Ravi Kumar", "9876543210", "9812345678", "ravi@school.edu",
               "Delhi Public School", "Mumbai", "CBSE", "Called last quarter — reintroduce", "Winter Campaign"])
    ws.append(["Anita Sharma", "9123456780", "", "", "St Anne's High School", "Pune", "ICSE", "", ""])
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="telecalling-template.xlsx"'},
    )


# ── Bulk import ──────────────────────────────────────────────────
@router.post("/telecalling/import")
async def import_contacts(
    file:          UploadFile = File(...),
    assign_mode:   str = Form("single"),
    assigned_to:   Optional[str] = Form(None),
    auto_pool:     str = Form(""),           # comma-separated user_ids
    default_source: Optional[str] = Form(None),
    default_call_type: str = Form("b2b"),
    batch_name:    Optional[str] = Form(None),
    user: dict = Depends(get_current_user),
):
    if not _has_telecalling_access(user):
        raise HTTPException(status_code=403, detail="Telecalling access required to import")

    is_admin = _is_admin(user)
    curr_uid = str(_uid(user) or "")
    curr_uname = user.get("name") or user.get("email")

    if not is_admin:
        # Business Development Executives & callers import calls directly into their own queue
        assign_mode = "single"
        assigned_to = curr_uid

    contents = await file.read()
    filename = file.filename or ""

    # 1. Parse spreadsheet rows (supports .xlsx, .csv, and multi-sheet workbooks)
    rows: List[Tuple[Any, ...]] = []
    if contents.startswith(b"PK\x03\x04") or filename.lower().endswith(".xlsx"):
        try:
            wb = load_workbook(io.BytesIO(contents), read_only=True, data_only=True)
            for ws in wb.worksheets:
                ws_rows = [row for row in ws.iter_rows(values_only=True) if row and any(c is not None and str(c).strip() for c in row)]
                if len(ws_rows) > len(rows):
                    rows = ws_rows
        except Exception as e:
            logger.warning("Could not parse as xlsx, will try csv: %s", e)

    if not rows:
        for enc in ("utf-8-sig", "utf-8", "latin-1", "cp1252"):
            try:
                text = contents.decode(enc)
                sample = text[:4096]
                delim = ","
                if "\t" in sample and sample.count("\t") > sample.count(","):
                    delim = "\t"
                elif ";" in sample and sample.count(";") > sample.count(","):
                    delim = ";"
                reader = csv.reader(io.StringIO(text), delimiter=delim)
                rows = [tuple(r) for r in reader if r and any(str(c).strip() for c in r)]
                if rows:
                    break
            except Exception:
                continue

    if not rows:
        raise HTTPException(status_code=400, detail="Empty spreadsheet or unreadable format")

    # 2. Dynamic header row detection (handles title rows, banners, empty rows at top)
    def _is_phone_like(val: Any) -> bool:
        if val is None:
            return False
        digits = re.sub(r"[^\d]", "", str(val))
        return 7 <= len(digits) <= 15

    def _clean_str(s: Any) -> str:
        return re.sub(r"[^a-z0-9]", "", str(s or "").lower())

    phone_kws = (
        "phone", "mobile", "contact", "number", "whatsapp", "cell", "calling",
        "phno", "mobno", "phoneno", "mobileno", "contactno", "contactnumber",
        "mobilenumber", "tele", "tel", "ph", "mob", "wa", "wano"
    )
    alt_kws = ("alt", "alternate", "secondary", "other", "landline", "phone2", "mobile2", "contact2", "emergency")

    best_header_idx = 0
    max_header_score = -1

    for r_i in range(min(15, len(rows))):
        r_cells = rows[r_i]
        if not r_cells:
            continue
        non_empty = [c for c in r_cells if c is not None and str(c).strip()]
        if len(non_empty) < 1:
            continue
        score = 0
        has_phone = False
        for cell in non_empty:
            cl = _clean_str(cell)
            if not cl:
                continue
            if any(ak in cl for ak in alt_kws):
                score += 1
                continue
            if cl in phone_kws or any(pk in cl for pk in ("phone", "mobile", "contact", "number", "whatsapp", "calling")):
                has_phone = True
                score += 10
            elif any(k in cl for k in ("name", "school", "email", "city", "board", "state", "role", "address", "source", "notes", "type")):
                score += 3
        if has_phone:
            score += 15
        if score > max_header_score:
            max_header_score = score
            best_header_idx = r_i

    header_labels_raw = [str(h or "").strip() for h in rows[best_header_idx]]
    headers = [h.lower() for h in header_labels_raw]
    clean_headers = [_clean_str(h) for h in header_labels_raw]
    data_rows = rows[best_header_idx + 1:]

    # 3. Column matching (Aliases + Prefix/Substring + Fallback Data-Driven Inspection)
    def col_index(canonical_key: str) -> Optional[int]:
        aliases = dict(XLSX_COLUMNS).get(canonical_key, [])
        # Exact lower match
        for al in aliases:
            al_l = al.lower().strip()
            if al_l in headers:
                return headers.index(al_l)
        # Normalized alphanumeric match
        for al in aliases:
            al_clean = _clean_str(al)
            if al_clean and al_clean in clean_headers:
                return clean_headers.index(al_clean)
        # Substring/prefix match for phone
        if canonical_key == "phone":
            for i, ch in enumerate(clean_headers):
                if not ch:
                    continue
                if any(ak in ch for ak in alt_kws):
                    continue
                if ch in phone_kws or any(pk in ch for pk in ("phone", "mobile", "contact", "number", "whatsapp", "calling")) or ch.startswith("ph") or ch.startswith("mob"):
                    return i
        return None

    idx = {k: col_index(k) for k, _ in XLSX_COLUMNS}

    # 4. Content Inspection Fallback for phone: if header wasn't matched, check cell data!
    if idx.get("phone") is None and data_rows:
        col_phone_scores: Dict[int, float] = {}
        for c_i in range(len(header_labels_raw)):
            phone_count = 0
            non_empty_count = 0
            for dr in data_rows[:35]:
                if c_i < len(dr):
                    val = dr[c_i]
                    if val is not None and str(val).strip():
                        non_empty_count += 1
                        if _is_phone_like(val):
                            phone_count += 1
            if non_empty_count > 0 and (phone_count / non_empty_count) >= 0.35:
                col_phone_scores[c_i] = phone_count / non_empty_count
        if col_phone_scores:
            idx["phone"] = max(col_phone_scores, key=col_phone_scores.get)

    if idx["phone"] is None:
        raise HTTPException(status_code=400, detail="Missing required 'phone' column in spreadsheet")

    # Any column that isn't mapped to a known canonical key is preserved as
    # an "extra field" so the UI can display everything the spreadsheet
    # originally contained.
    known_indices = {i for i in idx.values() if i is not None}
    extra_columns: List[Tuple[int, str]] = [
        (i, header_labels_raw[i] or headers[i])
        for i in range(len(headers))
        if i not in known_indices and (header_labels_raw[i] or headers[i])
    ]

    # Build assignee pool
    pool = [p.strip() for p in (auto_pool or "").split(",") if p.strip()]
    pool_users = []
    if assign_mode == "auto" and pool:
        pool_users = await db.users.find(
            {"id": {"$in": pool}}, {"_id": 0, "id": 1, "name": 1, "email": 1}
        ).to_list(500)
        if not pool_users:
            pool_users = await db.team_users.find(
                {"id": {"$in": pool}}, {"_id": 0, "id": 1, "name": 1, "email": 1}
            ).to_list(500)

    single_user = None
    if assign_mode == "single" and assigned_to:
        single_user = await db.users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if not single_user:
            single_user = await db.team_users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if not single_user:
            if not is_admin and assigned_to == curr_uid:
                single_user = {"id": curr_uid, "name": curr_uname, "email": user.get("email")}
            else:
                single_user = {"id": assigned_to, "name": "Assigned User", "email": ""}

    # ── Batch metadata ─────────────────────────────────────────────
    batch_id = str(uuid.uuid4())
    default_batch_name = (
        (batch_name or "").strip()
        or (file.filename or "").rsplit(".", 1)[0].strip()
        or f"Import {_now()[:10]}"
    )

    # ── Duplicate detection (phone number, globally) ───────────────
    def _norm_phone(p: str) -> str:
        return re.sub(r"\D", "", str(p or ""))[-10:]  # last 10 digits — India phones

    existing_raw_phones = await db.telecalling_contacts.distinct("phone")
    existing_phones = {_norm_phone(p) for p in existing_raw_phones}
    existing_phones.discard("")

    seen_in_this_import: set[str] = set()
    inserted = 0
    skipped = 0
    duplicates = 0
    docs = []
    for r in data_rows:
        if not r:
            skipped += 1
            continue
        raw_phone = str((r[idx["phone"]] or "")).strip()
        if not raw_phone:
            skipped += 1
            continue

        norm = _norm_phone(raw_phone)
        if not norm or len(norm) < 7:
            skipped += 1
            continue
        if norm in existing_phones or norm in seen_in_this_import:
            duplicates += 1
            continue
        seen_in_this_import.add(norm)

        def _cell(k: str) -> str:
            i = idx.get(k)
            if i is None:
                return ""
            v = r[i] if i < len(r) else ""
            return str(v or "").strip()

        assignee = None
        if assign_mode == "single" and single_user:
            assignee = single_user
        elif assign_mode == "auto" and pool_users:
            assignee = pool_users[inserted % len(pool_users)]

        # Capture unknown columns
        extra_fields: Dict[str, str] = {}
        for ei, label in extra_columns:
            v = r[ei] if ei < len(r) else ""
            s = str(v or "").strip()
            if s:
                extra_fields[label] = s

        row_call_type = _cell("call_type").strip().lower()
        if row_call_type not in {"b2b", "b2c", "franchise"}:
            row_call_type = (default_call_type or "b2b").strip().lower()
        if row_call_type not in {"b2b", "b2c", "franchise"}:
            row_call_type = "b2b"

        docs.append({
            "id":               str(uuid.uuid4()),
            "name":             _cell("name"),
            "phone":            raw_phone,
            "alt_phone":        _cell("alt_phone"),
            "email":            _cell("email"),
            "school_name":      _cell("school_name"),
            "city":             _cell("city"),
            "board":            _cell("board"),
            "call_type":         row_call_type,
            "notes":            _cell("notes"),
            "source":           _cell("source") or (default_source or ""),
            "status":           "new",
            "assigned_to":      assignee.get("id") if assignee else None,
            "assigned_to_name": (assignee.get("name") or assignee.get("email")) if assignee else None,
            "call_picked":       None,
            "lead_interested":   None,
            "products_interested": [],
            "meeting_at":        None,
            "school_inquiry_id": None,
            "imported_batch_id": batch_id,
            "batch_id":          batch_id,       # duplicate for filter simplicity
            "batch_name":        default_batch_name,
            "extra_fields":      extra_fields,
            "imported_by":       _uid(user),
            "imported_by_name":  user.get("name") or user.get("email"),
            "created_by":        _uid(user),
            "created_by_name":   user.get("name") or user.get("email"),
            "assigned_by":       _uid(user) if assignee else None,
            "created_at":        _now(),
            "updated_at":        _now(),
        })
        inserted += 1

    if docs:
        await db.telecalling_contacts.insert_many(docs)
        _invalidate_telecalling_caches()

    # Persist the batch itself (only if at least one row landed)
    if inserted > 0:
        await db.telecalling_batches.insert_one({
            "id":              batch_id,
            "name":            default_batch_name,
            "file_name":       file.filename,
            "row_count":       inserted,
            "extra_columns":   [label for _, label in extra_columns],
            "created_by":      _uid(user),
            "imported_by":     _uid(user),
            "created_by_name": user.get("name") or user.get("email"),
            "created_at":      _now(),
            "updated_at":      _now(),
        })

    return {
        "ok":         True,
        "batch_id":   batch_id,
        "batch_name": default_batch_name,
        "inserted":   inserted,
        "skipped":    skipped,
        "duplicates": duplicates,
    }


# ── Batch (imported sheet / tab) management ──────────────────────
@router.get("/telecalling/batches")
async def list_batches(user: dict = Depends(get_current_user)):
    """List every import batch — the UI renders one tab per batch."""
    await ensure_telecalling_indexes()
    idents = list(get_user_identifiers(user))
    is_adm = _is_admin(user)
    if not is_adm:
        # Non-admins see batches that contain rows assigned to them or created/imported by them.
        owner_q = {"$or": [{"assigned_to": {"$in": idents}}, {"imported_by": {"$in": idents}}, {"created_by": {"$in": idents}}]}
        my_batches = await db.telecalling_contacts.distinct("batch_id", owner_q)
        batch_cursor = db.telecalling_batches.find(
            {"$or": [{"id": {"$in": my_batches}}, {"created_by": {"$in": idents}}, {"imported_by": {"$in": idents}}]},
            {"_id": 0}
        ).sort("created_at", -1)
        count_match: Dict[str, Any] = {
            "batch_id": {"$in": my_batches} if my_batches else "__none__",
            "$or": [{"assigned_to": {"$in": idents}}, {"imported_by": {"$in": idents}}, {"created_by": {"$in": idents}}],
        }
    else:
        batch_cursor = db.telecalling_batches.find({}, {"_id": 0}).sort("created_at", -1)
        count_match = {"batch_id": {"$nin": [None, ""]}}

    batch_docs, count_rows = await asyncio.gather(
        batch_cursor.to_list(500),
        db.telecalling_contacts.aggregate([
            {"$match": count_match},
            {"$group": {"_id": "$batch_id", "count": {"$sum": 1}}},
        ]).to_list(1000),
    )
    count_map = {r["_id"]: int(r.get("count") or 0) for r in count_rows if r.get("_id")}
    items: List[Dict[str, Any]] = []
    for b in batch_docs:
        b["contact_count"] = count_map.get(b.get("id"), 0)
        items.append(b)
    return {"items": items, "count": len(items)}


class BatchPatch(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.patch("/telecalling/batches/{batch_id}")
async def rename_batch(batch_id: str, patch: BatchPatch, user: dict = Depends(get_current_user)):
    idents = get_user_identifiers(user)
    if not _is_admin(user):
        batch = await db.telecalling_batches.find_one({"id": batch_id}, {"_id": 0, "id": 1, "created_by": 1, "imported_by": 1})
        if not batch or not _matches_user_field(batch, ("created_by", "imported_by"), idents):
            raise HTTPException(status_code=403, detail="Only admins or batch owners can rename batches")
    new_name = patch.name.strip()
    await db.telecalling_batches.update_one(
        {"id": batch_id},
        {"$set": {"name": new_name, "updated_at": _now()}},
    )
    # Cascade to contacts so tab labels stay in sync everywhere
    await db.telecalling_contacts.update_many(
        {"batch_id": batch_id}, {"$set": {"batch_name": new_name, "updated_at": _now()}}
    )
    return {"ok": True, "batch_id": batch_id, "name": new_name}


@router.delete("/telecalling/batches/{batch_id}")
async def delete_batch(batch_id: str, user: dict = Depends(get_current_user)):
    """Deletes the batch AND every contact that came in through it."""
    idents = get_user_identifiers(user)
    ident_list = list(idents)
    if _is_admin(user):
        contacts_res = await db.telecalling_contacts.delete_many({"batch_id": batch_id})
        await db.telecalling_batches.delete_one({"id": batch_id})
        _invalidate_telecalling_caches()
        return {"ok": True, "deleted_contacts": contacts_res.deleted_count}

    batch = await db.telecalling_batches.find_one({"id": batch_id}, {"_id": 0, "id": 1, "created_by": 1, "imported_by": 1})
    if not batch or not _matches_user_field(batch, ("created_by", "imported_by"), idents):
        raise HTTPException(status_code=403, detail="You can only delete your own imported batches")

    contacts_res = await db.telecalling_contacts.delete_many({
        "batch_id": batch_id,
        "$or": [{"assigned_to": {"$in": ident_list}}, {"imported_by": {"$in": ident_list}}, {"created_by": {"$in": ident_list}}]
    })
    await db.telecalling_batches.delete_one({"id": batch_id})
    _invalidate_telecalling_caches()
    return {"ok": True, "deleted_contacts": contacts_res.deleted_count}


# ── Bulk ops on contacts ────────────────────────────────────────
class BulkIds(BaseModel):
    ids: List[str]


class BulkAssign(BaseModel):
    ids: List[str]
    assigned_to: Optional[str] = None  # None = unassign


@router.post("/telecalling/contacts/bulk-delete")
async def bulk_delete_contacts(payload: BulkIds, user: dict = Depends(get_current_user)):
    if not payload.ids:
        return {"ok": True, "deleted": 0}

    ident_list = list(get_user_identifiers(user))
    if _is_admin(user):
        res = await db.telecalling_contacts.delete_many({"id": {"$in": payload.ids}})
    else:
        # Non-admins can only delete their own assigned or imported contacts
        res = await db.telecalling_contacts.delete_many({
            "id": {"$in": payload.ids},
            "$or": [
                {"assigned_to": {"$in": ident_list}},
                {"imported_by": {"$in": ident_list}},
                {"created_by": {"$in": ident_list}},
            ]
        })
    _invalidate_telecalling_caches()
    return {"ok": True, "deleted": res.deleted_count}


@router.post("/telecalling/contacts/bulk-assign")
async def bulk_assign_contacts(payload: BulkAssign, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Only admins can bulk assign")
    if not payload.ids:
        return {"ok": True, "updated": 0}

    if payload.assigned_to:
        target = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if not target:
            raise HTTPException(status_code=404, detail="Assignee user not found")
        update = {"$set": {
            "assigned_to": target["id"],
            "assigned_to_name": target.get("name") or target.get("email"),
            "updated_at": _now(),
        }}
    else:
        update = {"$set": {
            "assigned_to": None,
            "assigned_to_name": None,
            "updated_at": _now(),
        }}

    res = await db.telecalling_contacts.update_many({"id": {"$in": payload.ids}}, update)

    # Sync assignments across School CRM, Franchise CRM, B2B Leads, and Student CRM
    try:
        affected = await db.telecalling_contacts.find(
            {"id": {"$in": payload.ids}},
            {"_id": 0, "id": 1, "phone": 1, "call_type": 1, "school_inquiry_id": 1, "franchise_lead_id": 1, "student_inquiry_id": 1},
        ).to_list(len(payload.ids))
        assigned_id = update["$set"]["assigned_to"]
        assigned_name = update["$set"]["assigned_to_name"]
        await _sync_assignee_across_crms(affected, assigned_id, assigned_name)
    except Exception as e:
        logger.warning("telecalling bulk-assign sync failed: %s", e)

    return {"ok": True, "updated": res.modified_count}


# ── Create Single Contact (Direct Table Entry) ───────────────────
@router.post("/telecalling/contacts")
async def create_contact(payload: ContactCreate, user: dict = Depends(get_current_user)):
    """Create a single B2B calling contact / client row directly (no spreadsheet upload needed)."""
    if not _has_telecalling_access(user):
        raise HTTPException(status_code=403, detail="Telecalling access required")

    clean_phone = re.sub(r"[^\d+]", "", payload.phone or "").strip()
    if not clean_phone:
        raise HTTPException(status_code=400, detail="Valid phone number is required")

    curr_uid = _uid(user)
    curr_uname = user.get("name") or user.get("email")
    assigned_to = payload.assigned_to
    assigned_to_name = None

    if not _is_admin(user):
        assigned_to = curr_uid
        assigned_to_name = curr_uname
    elif assigned_to:
        target = await db.users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if not target:
            target = await db.team_users.find_one({"id": assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if target:
            assigned_to_name = target.get("name") or target.get("email")

    batch_id = payload.batch_id
    batch_name = (payload.batch_name or "").strip()
    if not batch_id and batch_name:
        existing_batch = await db.telecalling_batches.find_one({"name": batch_name})
        if existing_batch:
            batch_id = existing_batch.get("id")
        else:
            batch_id = str(uuid.uuid4())
            await db.telecalling_batches.insert_one({
                "id": batch_id,
                "name": batch_name,
                "created_at": _now(),
                "created_by": curr_uid,
                "imported_by": curr_uid,
            })

    call_type = (payload.call_type or "b2b").strip().lower()
    if call_type not in {"b2b", "b2c", "franchise"}:
        call_type = "b2b"

    meeting_at_val = payload.meeting_at or payload.date or None
    meeting_mode_val = (payload.meeting_mode or payload.demo_type or "offline").strip().lower()
    address_val = (payload.address or payload.city or "").strip()
    notes_val = (payload.comments or payload.notes or "").strip()

    doc = {
        "id": str(uuid.uuid4()),
        "name": (payload.name or "").strip(),
        "phone": clean_phone,
        "alt_phone": (payload.alt_phone or "").strip(),
        "email": (payload.email or "").strip().lower(),
        "role": (payload.role or "").strip(),
        "school_name": (payload.school_name or "").strip(),
        "city": (payload.city or address_val).strip(),
        "address": address_val,
        "board": (payload.board or "").strip(),
        "call_type": call_type,
        "notes": notes_val,
        "source": (payload.source or "Manual Entry").strip(),
        "status": payload.status or ("demo_scheduled" if meeting_at_val else "new"),
        "call_picked": payload.call_picked,
        "lead_interested": payload.lead_interested or ("yes" if payload.status in ("interested", "demo_scheduled", "demo_completed", "converted") else None),
        "products_interested": payload.products_interested or [],
        "followup_at": payload.followup_at,
        "meeting_at": meeting_at_val,
        "meeting_mode": meeting_mode_val,
        "demo_type": meeting_mode_val,
        "meeting_link": payload.meeting_link or "",
        "meeting_address": payload.meeting_address or address_val,
        "school_inquiry_id": None,
        "batch_id": batch_id,
        "batch_name": batch_name,
        "assigned_to": assigned_to,
        "assigned_to_name": assigned_to_name,
        "assigned_by": curr_uid if assigned_to else None,
        "created_by": curr_uid,
        "created_by_name": curr_uname,
        "imported_by": curr_uid,
        "franchise_manager_id": curr_uid if (_is_franchise_manager(user) or call_type == "franchise") else None,
        "extra_fields": payload.extra_fields or {},
        "created_at": _now(),
        "updated_at": _now(),
    }
    await db.telecalling_contacts.insert_one(doc)
    _invalidate_telecalling_caches()

    if call_type == "b2b":
        b2b_doc = {
            "id": doc["id"],
            "school_name": doc["school_name"] or doc["name"],
            "organization_name": doc["school_name"] or doc["name"],
            "name": doc["name"],
            "phone": doc["phone"],
            "email": doc["email"],
            "city": doc["city"],
            "address": doc["address"],
            "role": doc["role"],
            "board": doc["board"],
            "deal_size": "",
            "proposal_amount": "",
            "source": doc["source"],
            "notes": doc["notes"],
            "status": "demo_scheduled" if doc.get("meeting_at") else (doc.get("status") or "new"),
            "assigned_to": assigned_to or "",
            "assigned_to_name": assigned_to_name or "",
            "call_status": "none",
            "demo_status": "scheduled" if doc.get("meeting_at") else "none",
            "scheduled_demo_at": doc.get("meeting_at"),
            "demo_type": doc.get("meeting_mode", "offline"),
            "demo_link": doc.get("meeting_link", ""),
            "demo_notes": doc.get("notes", ""),
            "lead_interested": doc.get("lead_interested"),
            "created_at": doc["created_at"],
            "updated_at": doc["updated_at"],
        }
        await db.b2b_leads.update_one({"id": doc["id"]}, {"$set": b2b_doc}, upsert=True)
    elif call_type == "franchise":
        franchise_doc = {
            "id": doc["id"],
            "name": doc["name"],
            "phone": doc["phone"],
            "email": doc["email"],
            "city": doc["city"],
            "state": "",
            "occupation": doc["role"] or "Franchise Lead",
            "has_space": "looking",
            "investment_budget": "₹2.5 Lakhs",
            "source": doc["source"] or "Manual Telecalling Entry",
            "details": doc["notes"],
            "notes": doc["notes"],
            "status": "demo_scheduled" if doc.get("meeting_at") else (doc.get("status") or "new"),
            "assigned_to": assigned_to or "",
            "assigned_to_name": assigned_to_name or "",
            "assigned_by": _uid(user) or "",
            "assigned_by_name": user.get("name") or user.get("email", "Franchise Manager"),
            "added_by": curr_uid or "",
            "added_by_name": curr_uname or "",
            "created_by": curr_uid or "",
            "created_by_name": curr_uname or "",
            "franchise_manager_id": _uid(user) or "",
            "call_status": "none",
            "demo_status": "scheduled" if doc.get("meeting_at") else "none",
            "scheduled_demo_at": doc.get("meeting_at"),
            "demo_type": doc.get("meeting_mode", "offline"),
            "demo_link": doc.get("meeting_link", ""),
            "demo_notes": doc.get("notes", ""),
            "lead_interested": doc.get("lead_interested"),
            "created_at": doc["created_at"],
            "updated_at": doc["updated_at"],
        }
        await db.franchise_leads.update_one({"id": doc["id"]}, {"$set": franchise_doc}, upsert=True)

    doc.pop("_id", None)
    return {"ok": True, "contact": doc}


# ── Callers Summary (Caller-by-Caller Sheets) ─────────────────────
@router.get("/telecalling/callers")
async def list_telecallers_summary(user: dict = Depends(get_current_user)):
    """Return summary of callers with their assigned contact counts for quick sheet tabs."""
    await ensure_telecalling_indexes()
    curr_uid = str(_uid(user) or "")
    match_q: Dict[str, Any] = {"assigned_to": {"$ne": None}}

    if not _is_super_admin(user):
        if _is_franchise_manager(user):
            # Franchise Manager: scoped to their own contacts and those assigned by them
            fm_scope = {
                "$or": [
                    {"assigned_to": curr_uid},
                    {"assigned_by": curr_uid},
                    {"imported_by": curr_uid},
                    {"franchise_manager_id": curr_uid},
                ]
            }
            match_q = {"$and": [match_q, fm_scope]}
        else:
            match_q = {"assigned_to": curr_uid}

    pipeline = [
        {"$match": match_q},
        {"$group": {
            "_id": "$assigned_to",
            "name": {"$first": "$assigned_to_name"},
            "total_contacts": {"$sum": 1},
            "unworked": {"$sum": {"$cond": [{"$eq": ["$call_picked", None]}, 1, 0]}},
            "interested": {"$sum": {"$cond": [{"$eq": ["$lead_interested", "yes"]}, 1, 0]}},
        }},
        {"$sort": {"total_contacts": -1}}
    ]
    tasks = [
        db.telecalling_contacts.aggregate(pipeline).to_list(200),
        db.team_users.find(
            {"status": {"$ne": "inactive"}},
            {"_id": 0, "id": 1, "name": 1, "email": 1, "permissions": 1, "role": 1}
        ).to_list(500),
    ]
    if _is_super_admin(user):
        tasks.append(db.telecalling_contacts.count_documents({"assigned_to": None}))
    elif _is_franchise_manager(user):
        tasks.append(db.telecalling_contacts.count_documents({
            "$and": [
                {"assigned_to": None},
                {"$or": [
                    {"assigned_by": curr_uid},
                    {"imported_by": curr_uid},
                    {"franchise_manager_id": curr_uid},
                    {"call_type": "franchise"},
                ]}
            ]
        }))

    results = await asyncio.gather(*tasks)
    caller_counts = results[0]
    all_users = results[1]
    extra_unassigned = int(results[2]) if len(results) > 2 else 0

    user_map = {u["id"]: u for u in all_users}
    items = []
    seen_ids = set()
    for c in caller_counts:
        uid = c["_id"]
        seen_ids.add(uid)
        u_info = user_map.get(uid, {})
        items.append({
            "id": uid,
            "name": c.get("name") or u_info.get("name") or u_info.get("email") or "Caller",
            "email": u_info.get("email") or "",
            "total_contacts": c.get("total_contacts", 0),
            "unworked": c.get("unworked", 0),
            "interested": c.get("interested", 0),
        })

    if _is_super_admin(user):
        for u in all_users:
            uid = u["id"]
            if uid not in seen_ids and ("telecalling" in (u.get("permissions") or []) or u.get("role") in ["admin", "super_admin"]):
                items.append({
                    "id": uid,
                    "name": u.get("name") or u.get("email") or "Caller",
                    "email": u.get("email") or "",
                    "total_contacts": 0,
                    "unworked": 0,
                    "interested": 0,
                })
        unassigned_count = extra_unassigned
        total_count = sum(c["total_contacts"] for c in items) + unassigned_count
    elif _is_franchise_manager(user):
        if curr_uid not in seen_ids:
            items.insert(0, {
                "id": curr_uid,
                "name": user.get("name") or user.get("email") or "Manager",
                "email": user.get("email") or "",
                "total_contacts": 0,
                "unworked": 0,
                "interested": 0,
            })
        unassigned_count = extra_unassigned
        total_count = sum(c["total_contacts"] for c in items) + unassigned_count
    else:
        unassigned_count = 0
        total_count = sum(c["total_contacts"] for c in items)

    return {
        "callers": items,
        "unassigned_count": unassigned_count,
        "total_contacts": total_count,
    }


# ── List / Filter ────────────────────────────────────────────────
def _build_telecalling_base_scope(
    user: dict,
    assigned_to: Optional[str] = None,
    batch_id: Optional[str] = None,
) -> List[dict]:
    """Build role-scoped Mongo filter clauses shared by contact list and calendar queries."""
    base_scope: List[dict] = []
    ident_list = list(get_user_identifiers(user))

    if _is_super_admin(user):
        if assigned_to and assigned_to != "all":
            base_scope.append({"assigned_to": assigned_to if assigned_to != "unassigned" else None})
    elif _is_franchise_manager(user):
        fm_filter = {
            "$or": [
                {"assigned_to": {"$in": ident_list}},
                {"assigned_by": {"$in": ident_list}},
                {"imported_by": {"$in": ident_list}},
                {"created_by": {"$in": ident_list}},
                {"franchise_manager_id": {"$in": ident_list}},
            ]
        }
        if assigned_to and assigned_to != "all":
            base_scope.append({
                "$and": [
                    fm_filter,
                    {"assigned_to": assigned_to if assigned_to != "unassigned" else None},
                ]
            })
        else:
            base_scope.append(fm_filter)
    else:
        base_scope.append({
            "$or": [
                {"assigned_to": {"$in": ident_list}},
                {"imported_by": {"$in": ident_list}},
                {"created_by": {"$in": ident_list}},
            ]
        })

    if batch_id and batch_id != "all":
        base_scope.append({"batch_id": batch_id})

    return base_scope


async def _get_city_state_map() -> Dict[str, str]:
    """Load city -> state mapping from db.cities with 30-min in-memory cache."""
    global _CITY_STATE_MAP_CACHE
    now_ts = time.monotonic()
    cached_ts, cached_map = _CITY_STATE_MAP_CACHE
    if cached_map and (now_ts - cached_ts) < _CITY_STATE_MAP_TTL:
        return cached_map
    try:
        docs = await db.cities.find({}, {"_id": 0, "name": 1, "state": 1}).to_list(3000)
        mapping = {
            str(d["name"]).strip().lower(): str(d["state"]).strip()
            for d in docs
            if d.get("name") and d.get("state")
        }
        _CITY_STATE_MAP_CACHE = (now_ts, mapping)
        return mapping
    except Exception:
        return cached_map or {}


async def _get_scope_city_state_meta(scope_q: dict, base_scope: List[dict]) -> Dict[str, Any]:
    """Return cached cities, states, city_states, state_to_raw_cities, and type_counts for a scope."""
    cache_key = json.dumps(scope_q, sort_keys=True, default=str) if scope_q else "__all__"
    now_ts = time.monotonic()
    entry = _SCOPE_FACETS_CACHE.get(cache_key)
    if entry and (now_ts - entry[0]) < _SCOPE_FACETS_TTL:
        return entry[1]

    type_pipeline = []
    if scope_q:
        type_pipeline.append({"$match": scope_q})
    type_pipeline.append({"$group": {"_id": "$call_type", "count": {"$sum": 1}}})

    raw_cities, city_state_extra, type_rows = await asyncio.gather(
        db.telecalling_contacts.distinct("city", scope_q),
        _get_city_state_map(),
        db.telecalling_contacts.aggregate(type_pipeline).to_list(20),
    )

    seen_city_lc = set()
    cities: List[str] = []
    city_states: Dict[str, str] = {}
    state_to_raw_cities: Dict[str, List[str]] = {}
    has_unmapped_city = False

    for c_val in raw_cities:
        c_str = str(c_val or "").strip()
        if not c_str:
            continue
        inferred = resolve_indian_state(c_str, city_state_extra)
        if inferred:
            state_to_raw_cities.setdefault(inferred, []).append(str(c_val))
        else:
            has_unmapped_city = True
            state_to_raw_cities.setdefault("Other", []).append(str(c_val))
        if c_str.lower() not in seen_city_lc:
            seen_city_lc.add(c_str.lower())
            cities.append(c_str)
            if inferred:
                city_states[c_str] = inferred

    cities.sort(key=lambda x: x.lower())
    states = sorted(k for k in state_to_raw_cities.keys() if k != "Other")
    if has_unmapped_city:
        states.append("Other")

    total_count = sum(int(r.get("count") or 0) for r in type_rows)
    b2c_count = sum(int(r.get("count") or 0) for r in type_rows if r.get("_id") == "b2c")
    franchise_count = sum(int(r.get("count") or 0) for r in type_rows if r.get("_id") == "franchise")
    b2b_count = max(0, total_count - b2c_count - franchise_count)

    meta = {
        "cities": cities,
        "states": states,
        "city_states": city_states,
        "state_to_raw_cities": state_to_raw_cities,
        "type_counts": {
            "all": total_count,
            "b2b": b2b_count,
            "b2c": b2c_count,
            "franchise": franchise_count,
        },
    }
    if len(_SCOPE_FACETS_CACHE) > 64:
        _SCOPE_FACETS_CACHE.clear()
    _SCOPE_FACETS_CACHE[cache_key] = (now_ts, meta)
    return meta


@router.get("/telecalling/contacts")
async def list_contacts(
    assigned_to: Optional[str] = None,
    status:      Optional[str] = None,   # 'unworked' | 'picked' | 'interested' | 'not_interested'
    search:      Optional[str] = None,
    batch_id:    Optional[str] = None,
    call_type:   Optional[str] = None,   # 'all' | 'b2b' | 'b2c' | 'franchise'
    city:        Optional[str] = None,
    state:       Optional[str] = None,
    page:        int = 1,
    limit:       int = 50,
    sort_dir:    str = "desc",
    user: dict = Depends(get_current_user),
):
    await ensure_telecalling_indexes()
    safe_page = max(1, page)
    safe_limit = min(max(1, limit), 2000)
    skip = (safe_page - 1) * safe_limit
    sort_order = 1 if (sort_dir or "").lower() == "asc" else -1

    base_scope = _build_telecalling_base_scope(user, assigned_to=assigned_to, batch_id=batch_id)
    conditions: List[dict] = list(base_scope)

    if status in {"new", "follow_up", "no_answer", "interested", "followup_done", "demo_scheduled", "demo_done", "meeting_done", "converted", "lost"}:
        conditions.append({"status": status})
    elif status == "unworked":
        conditions.append({"call_picked": None})
    elif status == "picked":
        conditions.append({"call_picked": "yes"})
    elif status == "not_picked":
        conditions.append({"call_picked": "no"})
    elif status == "not_interested":
        conditions.append({"$or": [{"lead_interested": "no"}, {"status": "not_interested"}]})

    if search:
        s = re.escape(search.strip())
        conditions.append({
            "$or": [
                {"name":        {"$regex": s, "$options": "i"}},
                {"phone":       {"$regex": s, "$options": "i"}},
                {"school_name": {"$regex": s, "$options": "i"}},
                {"city":        {"$regex": s, "$options": "i"}},
            ]
        })

    if call_type and call_type != "all":
        ct = call_type.strip().lower()
        if ct == "b2b":
            conditions.append({
                "$or": [
                    {"call_type": "b2b"},
                    {"call_type": None},
                    {"call_type": {"$exists": False}},
                    {"call_type": ""},
                ]
            })
        else:
            conditions.append({"call_type": ct})

    if city and city.strip() and city.strip().lower() != "all":
        conditions.append({"city": {"$regex": f"^{re.escape(city.strip())}$", "$options": "i"}})

    scope_q = {"$and": base_scope} if base_scope else {}

    def _build_kpi_pipeline(match_q: dict) -> list:
        pipe = []
        if match_q:
            pipe.append({"$match": match_q})
        pipe.append({
            "$group": {
                "_id": None,
                "total": {"$sum": 1},
                "made": {"$sum": {"$cond": [{"$in": ["$call_picked", ["yes", "no"]]}, 1, 0]}},
                "picked": {"$sum": {"$cond": [{"$eq": ["$call_picked", "yes"]}, 1, 0]}},
                "interested": {"$sum": {"$cond": [{"$eq": ["$lead_interested", "yes"]}, 1, 0]}},
                "meetings": {"$sum": {"$cond": [{"$and": [{"$ne": ["$meeting_at", None]}, {"$ne": ["$meeting_at", ""]}]}, 1, 0]}},
            }
        })
        return pipe

    has_state_filter = bool(state and state.strip() and state.strip().lower() != "all")
    if has_state_filter:
        scope_meta = await _get_scope_city_state_meta(scope_q, base_scope)
        state_to_raw_cities = scope_meta["state_to_raw_cities"]
        target_state = state.strip()
        matched_cities = state_to_raw_cities.get(target_state)
        if matched_cities is None:
            for st_name, c_list in state_to_raw_cities.items():
                if st_name.lower() == target_state.lower():
                    matched_cities = c_list
                    break
        if matched_cities:
            conditions.append({"city": {"$in": matched_cities}})
        else:
            conditions.append({"city": "__no_matching_state__"})
        q = {"$and": conditions} if conditions else {}
        kpi_pipeline = _build_kpi_pipeline(q)
        rows, kpi_rows = await asyncio.gather(
            db.telecalling_contacts.find(q, {"_id": 0})
            .sort("created_at", sort_order)
            .skip(skip)
            .limit(safe_limit)
            .batch_size(500)
            .to_list(safe_limit),
            db.telecalling_contacts.aggregate(kpi_pipeline).to_list(1),
        )
    else:
        q = {"$and": conditions} if conditions else {}
        kpi_pipeline = _build_kpi_pipeline(q)
        scope_meta, rows, kpi_rows = await asyncio.gather(
            _get_scope_city_state_meta(scope_q, base_scope),
            db.telecalling_contacts.find(q, {"_id": 0})
            .sort("created_at", sort_order)
            .skip(skip)
            .limit(safe_limit)
            .batch_size(500)
            .to_list(safe_limit),
            db.telecalling_contacts.aggregate(kpi_pipeline).to_list(1),
        )

    stat = kpi_rows[0] if kpi_rows else {}
    filtered_total = int(stat.get("total") or 0)
    kpis = {
        "made": int(stat.get("made") or 0),
        "picked": int(stat.get("picked") or 0),
        "interested": int(stat.get("interested") or 0),
        "meetings": int(stat.get("meetings") or 0),
    }

    return {
        "contacts": rows,
        "total": filtered_total,
        "page": safe_page,
        "limit": safe_limit,
        "kpis": kpis,
        "cities": scope_meta["cities"],
        "states": scope_meta["states"],
        "city_states": scope_meta["city_states"],
        "type_counts": scope_meta["type_counts"],
    }


async def _sync_assignee_across_crms(
    contacts: List[dict],
    assigned_to: Optional[str],
    assigned_to_name: Optional[str],
) -> None:
    """Propagate assignment/unassignment of telecalling contacts to linked CRMs."""
    now_iso = _now()
    for c in contacts:
        cid = c.get("id")
        phone_norm = _norm_phone(c.get("phone", ""))
        sid = c.get("school_inquiry_id")
        sq_ors = []
        if sid:
            sq_ors.append({"id": sid})
        if cid:
            sq_ors.append({"telecalling_contact_id": cid})
        if sq_ors:
            await db.school_inquiries.update_many(
                {"$or": sq_ors},
                {"$set": {"assigned_to": assigned_to, "assigned_to_name": assigned_to_name or "", "updated_at": now_iso}},
            )

        fr_ors = []
        if c.get("franchise_lead_id"):
            fr_ors.append({"id": c["franchise_lead_id"]})
        if cid:
            fr_ors.append({"id": cid})
        if phone_norm and len(phone_norm) >= 7:
            fr_ors.append({"phone": {"$regex": phone_norm + "$"}})
        if fr_ors:
            await db.franchise_leads.update_many(
                {"$or": fr_ors},
                {"$set": {"assigned_to": assigned_to or "", "assigned_to_name": assigned_to_name or "", "updated_at": now_iso}},
            )

        if c.get("call_type") != "franchise":
            b2b_ors = []
            if cid:
                b2b_ors.append({"id": cid})
            if phone_norm and len(phone_norm) >= 7:
                b2b_ors.append({"phone": {"$regex": phone_norm + "$"}})
            if b2b_ors:
                await db.b2b_leads.update_many(
                    {"$or": b2b_ors},
                    {"$set": {"assigned_to": assigned_to or "", "assigned_to_name": assigned_to_name or "", "updated_at": now_iso}},
                )


def _phone_or_id_filters(contact_id: str, extra_ids: List[str], phones: List[str]) -> List[dict]:
    conds: List[dict] = []
    seen_ids = set()
    for eid in [contact_id, *extra_ids]:
        if eid and eid not in seen_ids:
            seen_ids.add(eid)
            conds.append({"id": eid})
    seen_phones = set()
    for raw_p in phones:
        raw_str = str(raw_p or "").strip()
        pnorm = _norm_phone(raw_str)
        if raw_str and raw_str not in seen_phones:
            seen_phones.add(raw_str)
            conds.append({"phone": raw_str})
        if pnorm and len(pnorm) >= 7 and pnorm not in seen_phones:
            seen_phones.add(pnorm)
            conds.append({"phone": {"$regex": pnorm + "$"}})
    return conds


async def _sync_telecalling_edits_to_crms(
    prev: dict,
    updated: dict,
    changes: dict,
    user: dict,
) -> None:
    """Propagate any telecalling contact edit to School CRM, Franchise CRM, B2B Leads, and Student CRM."""
    contact_id = updated["id"]
    curr_uid = str(_uid(user) or "")
    now_iso = _now()
    prev_phone = str(prev.get("phone") or "").strip()
    new_phone = str(updated.get("phone") or "").strip()

    # 1. School CRM (db.school_inquiries)
    school_ors: List[dict] = []
    for sid in (updated.get("school_inquiry_id"), prev.get("school_inquiry_id")):
        if sid and {"id": sid} not in school_ors:
            school_ors.append({"id": sid})
    school_ors.append({"telecalling_contact_id": contact_id})

    school_up: Dict[str, Any] = {"updated_at": now_iso}
    if "school_name" in changes:
        school_up["school_name"] = changes["school_name"] or updated.get("name") or ""
    if "name" in changes:
        school_up["contact_name"] = changes["name"] or ""
    if "phone" in changes:
        school_up["phone"] = changes["phone"] or ""
    if "email" in changes:
        school_up["email"] = changes["email"] or ""
    if "city" in changes or "address" in changes:
        loc_val = changes.get("city") if "city" in changes else changes.get("address")
        school_up["location"] = loc_val or ""
        if "address" in changes:
            school_up["address"] = changes["address"] or ""
    if "board" in changes:
        school_up["board"] = changes["board"] or ""
    if "role" in changes:
        school_up["contact_role"] = changes["role"] or ""
    if "source" in changes:
        school_up["telecalling_source"] = changes["source"] or ""
    if "products_interested" in changes:
        prods = changes["products_interested"] or []
        school_up["selected_offerings"] = prods
        school_up["programs_interested"] = prods
    if "notes" in changes:
        school_up["notes"] = changes["notes"] or ""
    if "followup_at" in changes:
        school_up["followup_date"] = str(changes["followup_at"])[:10] if changes["followup_at"] else None
    if "meeting_at" in changes:
        if changes["meeting_at"]:
            m_str = str(changes["meeting_at"])
            school_up["meeting_date"] = m_str[:10]
            if "T" in m_str:
                school_up["meeting_time"] = m_str.split("T", 1)[1][:5]
            if "followup_at" not in changes and not updated.get("followup_at"):
                school_up["followup_date"] = m_str[:10]
        else:
            school_up["meeting_date"] = None
            school_up["meeting_time"] = None
    if "meeting_mode" in changes or "demo_type" in changes:
        mm = changes.get("meeting_mode") if "meeting_mode" in changes else changes.get("demo_type")
        school_up["meeting_mode"] = mm
        school_up["meeting_type"] = mm
    if "meeting_link" in changes:
        school_up["meeting_link"] = changes["meeting_link"]
    if "meeting_address" in changes:
        school_up["meeting_address"] = changes["meeting_address"]
    if "contacts" in changes:
        school_up["school_contacts"] = [
            {**c, "role": c.get("role") or ""}
            for c in (changes["contacts"] or [])
            if c.get("name") or c.get("phone")
        ]
    if "assigned_to" in changes:
        school_up["assigned_to"] = changes["assigned_to"]
        school_up["assigned_to_name"] = changes.get("assigned_to_name") or ""

    # Sync Telecalling status / demo_status / followup_status -> School CRM
    tc_st = (changes.get("status") or "").lower()
    if "demo_status" in changes:
        school_up["demo_status"] = changes["demo_status"]
        if changes["demo_status"] == "completed":
            school_up["demo_done_at"] = now_iso
    if "followup_status" in changes:
        school_up["followup_status"] = changes["followup_status"]
        if changes["followup_status"] == "completed":
            school_up["followup_done_at"] = now_iso
    if tc_st in ("demo_done", "meeting_done"):
        school_up["status"] = "meeting_done"
        school_up["demo_status"] = "completed"
        school_up["demo_done_at"] = now_iso
    elif tc_st == "followup_done":
        school_up["followup_status"] = "completed"
        school_up["followup_done_at"] = now_iso
    elif tc_st == "converted":
        school_up["status"] = "converted"
        school_up["demo_status"] = "completed"
        school_up["followup_status"] = "completed"
    elif tc_st in ("lost", "not_interested"):
        school_up["status"] = "lost"
        school_up["lost_reason"] = changes.get("notes") or "Marked lost / not interested in Telecalling"
    elif tc_st in ("new", "demo_scheduled", "follow_up", "interested", "no_answer"):
        if tc_st == "demo_scheduled":
            school_up["demo_status"] = "scheduled"
        if tc_st == "follow_up":
            school_up["followup_status"] = "scheduled"
        if tc_st == "new":
            school_up["status"] = "new"
    elif changes.get("lead_interested") == "no":
        school_up["status"] = "lost"

    if len(school_up) > 1:
        await db.school_inquiries.update_many({"$or": school_ors}, {"$set": school_up})
        # Also mark pending School CRM followup task done & append activity log when completed
        if school_up.get("followup_status") == "completed" or school_up.get("status") in ("meeting_done", "converted", "lost"):
            log_desc = None
            if school_up.get("status") == "meeting_done" and ("status" in changes or "demo_status" in changes):
                log_desc = "Demo / Meeting marked done via Telecalling / Calendar"
            elif school_up.get("followup_status") == "completed" and ("status" in changes or "followup_status" in changes):
                log_desc = "Follow-up marked done via Telecalling / Calendar"
            elif school_up.get("status") in ("converted", "lost") and "status" in changes:
                log_desc = f"Status changed to {school_up['status']} via Telecalling / Calendar"
            if log_desc:
                await db.school_inquiries.update_many(
                    {"$or": school_ors},
                    {
                        "$push": {
                            "activity_log": {
                                "type": "status_change",
                                "timestamp": now_iso,
                                "new_status": school_up.get("status") or "",
                                "description": log_desc,
                                "by": user.get("name") or user.get("email") or "Telecaller",
                            }
                        }
                    },
                )
            if school_up.get("followup_status") == "completed":
                linked_schools = await db.school_inquiries.find({"$or": school_ors}, {"_id": 0, "id": 1, "followup_tasks": 1}).to_list(20)
                for ls in linked_schools:
                    tasks = ls.get("followup_tasks") or []
                    changed_task = False
                    for t in tasks:
                        if t.get("status") == "pending":
                            t["status"] = "completed"
                            t["sent_at"] = now_iso
                            t["sent_by"] = user.get("name") or user.get("email") or "Telecaller"
                            changed_task = True
                            break
                    if changed_task:
                        await db.school_inquiries.update_one({"id": ls["id"]}, {"$set": {"followup_tasks": tasks}})

    # 2. Franchise CRM (db.franchise_leads)
    fr_conds = _phone_or_id_filters(
        contact_id,
        [updated.get("franchise_lead_id") or "", prev.get("franchise_lead_id") or ""],
        [prev_phone, new_phone],
    )
    if fr_conds:
        franchise_lead = await db.franchise_leads.find_one({"$or": fr_conds})
        if franchise_lead:
            lead_up: Dict[str, Any] = {"updated_at": now_iso}
            if changes.get("call_picked") == "yes":
                lead_up["call_status"] = "completed"
                lead_up["last_call_at"] = now_iso
            elif changes.get("call_picked") == "no":
                lead_up["call_status"] = "no_answer"
                lead_up["last_call_at"] = now_iso

            if changes.get("lead_interested") == "yes":
                lead_up["call_status"] = "interested"
                if changes.get("meeting_at") or updated.get("meeting_at"):
                    lead_up["status"] = "demo_scheduled"
                    lead_up["demo_status"] = "scheduled"
                elif franchise_lead.get("status") in ("new", "none", None):
                    lead_up["status"] = "contacted"
            elif changes.get("lead_interested") == "no":
                lead_up["call_status"] = "not_interested"
                lead_up["status"] = "lost"

            if changes.get("status"):
                tc_st = str(changes["status"]).lower()
                if tc_st == "converted":
                    lead_up["status"] = "converted"
                    lead_up["demo_status"] = "completed"
                    lead_up["followup_status"] = "completed"
                elif tc_st in ("lost", "not_interested"):
                    lead_up["status"] = "lost"
                    if tc_st == "not_interested":
                        lead_up["call_status"] = "not_interested"
                elif tc_st in ("demo_done", "meeting_done"):
                    lead_up["demo_status"] = "completed"
                    lead_up["last_demo_at"] = now_iso
                    lead_up["status"] = "follow_up"
                elif tc_st == "followup_done":
                    lead_up["followup_status"] = "completed"
                    lead_up["last_followup_at"] = franchise_lead.get("next_followup_at") or now_iso
                    lead_up["status"] = "follow_up"
                elif tc_st == "demo_scheduled":
                    lead_up["status"] = "demo_scheduled"
                    lead_up["demo_status"] = "scheduled"
                elif tc_st == "interested":
                    lead_up["status"] = "demo_scheduled" if (changes.get("meeting_at") or updated.get("meeting_at")) else "interested"
                elif tc_st == "follow_up":
                    lead_up["status"] = "follow_up"
                    lead_up["followup_status"] = "scheduled" if updated.get("followup_at") else "pending"
                elif tc_st == "no_answer":
                    lead_up["status"] = "no_answer"
                    lead_up["call_status"] = "no_answer"
                elif tc_st == "new":
                    lead_up["status"] = "new"

            if "demo_status" in changes and "demo_status" not in lead_up:
                lead_up["demo_status"] = changes["demo_status"]
                if changes["demo_status"] == "completed":
                    lead_up["last_demo_at"] = now_iso
            if "followup_status" in changes and "followup_status" not in lead_up:
                lead_up["followup_status"] = changes["followup_status"]
                if changes["followup_status"] == "completed":
                    lead_up["last_followup_at"] = franchise_lead.get("next_followup_at") or now_iso

            if "meeting_at" in changes:
                if changes["meeting_at"]:
                    lead_up["scheduled_demo_at"] = changes["meeting_at"]
                    lead_up["scheduled_call_at"] = changes["meeting_at"]
                    lead_up["demo_status"] = "scheduled"
                    lead_up["status"] = "demo_scheduled"
                else:
                    lead_up["scheduled_demo_at"] = None
                    lead_up["demo_status"] = "none"
            if "meeting_mode" in changes or "demo_type" in changes:
                mm = changes.get("meeting_mode") if "meeting_mode" in changes else changes.get("demo_type")
                if mm:
                    lead_up["demo_mode"] = mm
                    lead_up["demo_type"] = "online_meet" if mm == "online" else "offline"
            if "meeting_link" in changes:
                lead_up["demo_link"] = changes["meeting_link"]
            if "meeting_address" in changes:
                lead_up["meeting_address"] = changes["meeting_address"]
            if "followup_at" in changes:
                lead_up["next_followup_at"] = changes["followup_at"]
                lead_up["followup_status"] = "scheduled" if changes["followup_at"] else "none"
            if "notes" in changes:
                caller_note = str(changes["notes"] or "").strip()
                lead_up["call_notes"] = caller_note
                lead_up["notes"] = caller_note
                if caller_note:
                    caller_name = user.get("name") or user.get("email") or "Caller"
                    comment_entry = {
                        "id": str(uuid.uuid4()),
                        "user_id": curr_uid,
                        "user_name": caller_name,
                        "text": f"[Telecalling Update by {caller_name}] {caller_note}",
                        "timestamp": now_iso,
                    }
                    await db.franchise_leads.update_one(
                        {"_id": franchise_lead["_id"]},
                        {"$push": {"comments": comment_entry}},
                    )
            if "assigned_to" in changes:
                lead_up["assigned_to"] = changes["assigned_to"] or ""
                lead_up["assigned_to_name"] = changes.get("assigned_to_name") or ""
            for fld in ("name", "phone", "email", "city", "source"):
                if fld in changes:
                    lead_up[fld] = changes[fld] or ""
            if "role" in changes:
                lead_up["occupation"] = changes["role"] or ""
            if "products_interested" in changes:
                lead_up["products_interested"] = changes["products_interested"] or []

            await db.franchise_leads.update_one({"_id": franchise_lead["_id"]}, {"$set": lead_up})
            await db.franchise_crm_activities.insert_one({
                "id": str(uuid.uuid4()),
                "lead_id": franchise_lead["id"],
                "lead_name": lead_up.get("name") or franchise_lead.get("name") or updated.get("name", "Lead"),
                "lead_phone": updated.get("phone", ""),
                "user_id": curr_uid,
                "user_name": user.get("name") or user.get("email") or "Caller",
                "action": "telecalling_sync_update",
                "details": {
                    "call_picked": changes.get("call_picked"),
                    "lead_interested": changes.get("lead_interested"),
                    "status": lead_up.get("status"),
                    "notes": changes.get("notes"),
                    "meeting_at": changes.get("meeting_at"),
                },
                "day": now_iso[:10],
                "timestamp": now_iso,
            })

    # 3. B2B Leads (db.b2b_leads)
    if updated.get("call_type") != "franchise":
        b2b_conds = _phone_or_id_filters(contact_id, [], [prev_phone, new_phone])
        if b2b_conds:
            b2b_up: Dict[str, Any] = {"updated_at": now_iso}
            for fld in ("name", "phone", "email", "city", "address", "board", "role", "source", "notes"):
                if fld in changes:
                    b2b_up[fld] = changes[fld] or ""
            if "school_name" in changes:
                b2b_up["school_name"] = changes["school_name"] or updated.get("name") or ""
                b2b_up["organization_name"] = b2b_up["school_name"]
            if "products_interested" in changes:
                b2b_up["products_interested"] = changes["products_interested"] or []
            if "assigned_to" in changes:
                b2b_up["assigned_to"] = changes.get("assigned_to") or ""
                b2b_up["assigned_to_name"] = changes.get("assigned_to_name") or ""
            if "followup_at" in changes:
                b2b_up["next_followup_at"] = changes["followup_at"]
            if "meeting_at" in changes:
                b2b_up["scheduled_demo_at"] = changes["meeting_at"]
            if "meeting_mode" in changes or "demo_type" in changes:
                b2b_up["demo_type"] = changes.get("meeting_mode") if "meeting_mode" in changes else changes.get("demo_type")
            if "meeting_link" in changes:
                b2b_up["demo_link"] = changes["meeting_link"] or ""
            if changes.get("call_picked") == "yes":
                b2b_up["call_status"] = "completed"
            elif changes.get("call_picked") == "no":
                b2b_up["call_status"] = "no_answer"
            if "lead_interested" in changes:
                b2b_up["lead_interested"] = changes["lead_interested"]
            if changes.get("status") in {"converted", "lost", "interested"}:
                b2b_up["status"] = "converted" if changes["status"] == "converted" else ("lost" if changes["status"] == "lost" else "contacted")
            if len(b2b_up) > 1:
                await db.b2b_leads.update_many({"$or": b2b_conds}, {"$set": b2b_up})

    # 4. Student CRM (db.student_inquiries) for B2C / linked student inquiries
    if updated.get("call_type") == "b2c" or updated.get("student_inquiry_id") or prev.get("student_inquiry_id"):
        stu_conds: List[dict] = [{"telecalling_contact_id": contact_id}]
        for stid in (updated.get("student_inquiry_id"), prev.get("student_inquiry_id")):
            if stid:
                stu_conds.append({"id": stid})
        for rp in (prev_phone, new_phone):
            pn = _norm_phone(rp)
            if pn and len(pn) >= 7:
                stu_conds.append({"phone": {"$regex": pn + "$"}})
        stu_up: Dict[str, Any] = {"updated_at": now_iso}
        for fld in ("name", "phone", "email", "city", "notes", "source"):
            if fld in changes:
                stu_up[fld] = changes[fld] or ""
        if "assigned_to" in changes:
            stu_up["assigned_to"] = changes["assigned_to"] or ""
        if "followup_at" in changes:
            stu_up["followup_date"] = str(changes["followup_at"])[:10] if changes["followup_at"] else None
        if "meeting_at" in changes:
            if changes["meeting_at"]:
                m_str = str(changes["meeting_at"])
                stu_up["demo_date"] = m_str[:10]
                if "T" in m_str:
                    stu_up["demo_time"] = m_str.split("T", 1)[1][:5]
            else:
                stu_up["demo_date"] = None
                stu_up["demo_time"] = None
        if "meeting_link" in changes:
            stu_up["meeting_link"] = changes["meeting_link"] or ""
        if len(stu_up) > 1:
            await db.student_inquiries.update_many({"$or": stu_conds}, {"$set": stu_up})


# ── Update ───────────────────────────────────────────────────────
@router.patch("/telecalling/contacts/{contact_id}")
async def update_contact(contact_id: str, patch: ContactPatch, user: dict = Depends(get_current_user)):
    row = await db.telecalling_contacts.find_one({"id": contact_id}, {"_id": 0})
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found")

    curr_uid = str(_uid(user) or "")
    idents = get_user_identifiers(user)
    if not _is_super_admin(user):
        if not _has_telecalling_access(user):
            raise HTTPException(status_code=403, detail="Telecalling access required")
        is_owner = _matches_user_field(row, ("assigned_to", "created_by", "imported_by", "assigned_by"), idents)
        is_lead_manager = _is_franchise_manager(user) and (
            _matches_user_field(row, ("assigned_by", "imported_by", "created_by", "franchise_manager_id"), idents)
            or row.get("call_type") == "franchise"
            or not row.get("assigned_to")
        )
        if not (is_owner or is_lead_manager):
            raise HTTPException(status_code=403, detail="Not authorized to edit this contact")

    nullable_fields = {
        "call_picked", "lead_interested", "notes", "assigned_to",
        "followup_at", "followup_status", "meeting_at", "demo_status",
        "meeting_mode", "demo_type",
        "name", "email", "school_name", "city", "address", "board",
        "role", "source", "call_type", "products_interested",
    }
    changes = {
        k: v for k, v in patch.model_dump(exclude_unset=True).items()
        if v is not None or k in nullable_fields
    }
    if "phone" in changes:
        cleaned_phone = str(changes["phone"] or "").strip()
        if not cleaned_phone:
            changes.pop("phone", None)
        else:
            changes["phone"] = cleaned_phone
    if not changes:
        return row

    # Merge partial extra_fields dict instead of erasing sibling keys
    if isinstance(changes.get("extra_fields"), dict):
        merged_extra = dict(row.get("extra_fields") or {})
        merged_extra.update(changes["extra_fields"])
        changes["extra_fields"] = merged_extra

    # Clear assignee name when unassigning
    if "assigned_to" in changes and not changes["assigned_to"]:
        changes["assigned_to"] = None
        changes["assigned_to_name"] = ""

    # Normalise contacts (Contact -> dict)
    if isinstance(changes.get("contacts"), list):
        changes["contacts"] = [c if isinstance(c, dict) else c.model_dump() for c in changes["contacts"]]

    # Activity logging on call outcomes
    prev = row
    logged_call_made = False
    logged_call_picked = False

    if changes.get("call_picked") in {"yes", "no"}:
        if prev.get("call_picked") != changes["call_picked"]:
            await _log_activity(contact_id, user, "call_made")
            logged_call_made = True
        if changes["call_picked"] == "yes" and prev.get("call_picked") != "yes":
            await _log_activity(contact_id, user, "call_picked")
            logged_call_picked = True

    if changes.get("lead_interested") == "yes":
        if prev.get("lead_interested") != "yes":
            await _log_activity(contact_id, user, "lead_interested")
        # An interested lead implies the call was made and connected — only backfill if not already logged on this contact
        if not logged_call_made and prev.get("call_picked") not in {"yes", "no"}:
            await _log_activity(contact_id, user, "call_made")
        if not logged_call_picked and prev.get("call_picked") != "yes":
            await _log_activity(contact_id, user, "call_picked")
        if "call_picked" not in changes and prev.get("call_picked") != "yes":
            changes["call_picked"] = "yes"

    if changes.get("meeting_at") and prev.get("meeting_at") != changes["meeting_at"]:
        await _log_activity(contact_id, user, "meeting_booked")
        if "demo_status" not in changes:
            changes["demo_status"] = "scheduled"

    if changes.get("followup_at") and prev.get("followup_at") != changes["followup_at"]:
        if "followup_status" not in changes:
            changes["followup_status"] = "scheduled"

    # Keep demo_status / followup_status aligned when status is updated directly
    st_in = (changes.get("status") or "").lower()
    if st_in in ("demo_done", "meeting_done") and "demo_status" not in changes:
        changes["demo_status"] = "completed"
    elif st_in == "followup_done" and "followup_status" not in changes:
        changes["followup_status"] = "completed"
    elif st_in == "demo_scheduled" and "demo_status" not in changes:
        changes["demo_status"] = "scheduled"
    elif st_in == "converted":
        changes.setdefault("demo_status", "completed")
        changes.setdefault("followup_status", "completed")

    # Auto-derive status when caller hasn't set it explicitly
    if "status" not in changes:
        merged = {**prev, **changes}
        if merged.get("demo_status") == "completed" and (prev.get("status") or "") not in ("converted", "lost", "not_interested"):
            changes["status"] = "demo_done"
        elif merged.get("followup_status") == "completed" and (prev.get("status") or "") not in ("converted", "lost", "not_interested", "demo_done", "meeting_done"):
            changes["status"] = "followup_done"
        elif (merged.get("lead_interested") or "").lower() == "yes":
            changes["status"] = "interested"
        elif (merged.get("call_picked") or "").lower() == "no":
            changes["status"] = "no_answer"
        elif merged.get("followup_at"):
            changes["status"] = "follow_up"
        elif prev.get("status") in {None, ""}:
            changes["status"] = "new"

    # Reflect assignee name if reassigning
    if "assigned_to" in changes and changes["assigned_to"]:
        assignee = await db.team_users.find_one({"id": changes["assigned_to"]}, {"_id": 0, "id": 1, "name": 1, "email": 1})
        if assignee:
            changes["assigned_to_name"] = assignee.get("name") or assignee.get("email")

    # Promote to School CRM if interested (and no linked inquiry exists yet)
    if changes.get("lead_interested") == "yes" and not row.get("school_inquiry_id"):
        try:
            existing_inq = await db.school_inquiries.find_one(
                {"telecalling_contact_id": contact_id}, {"_id": 0, "id": 1}
            )
            if existing_inq:
                changes["school_inquiry_id"] = existing_inq["id"]
            else:
                merged_products = list(dict.fromkeys(
                    (row.get("products_interested") or []) + (changes.get("products_interested") or [])
                ))
                meeting_val = changes.get("meeting_at") or row.get("meeting_at")
                followup_val = changes.get("followup_at") or row.get("followup_at")
                new_inquiry = {
                    "id":            str(uuid.uuid4()),
                    "school_name":   changes.get("school_name") or row.get("school_name") or (changes.get("name") or row.get("name") or "Unnamed Lead"),
                    "contact_name":  changes.get("name") or row.get("name") or "",
                    "contact_role":  changes.get("role") or row.get("role") or "",
                    "phone":         changes.get("phone") or row.get("phone") or "",
                    "email":         changes.get("email") or row.get("email") or "",
                    "location":      changes.get("city") or row.get("city") or "",
                    "board":         changes.get("board") or row.get("board") or "",
                    "status":        "new",
                    "selected_offerings": merged_products,
                    "programs_interested": merged_products,
                    "notes":         changes.get("notes") if "notes" in changes else (row.get("notes") or ""),
                    "school_contacts": [
                        {**c, "role": c.get("role") or ""}
                        for c in (changes.get("contacts") or row.get("contacts") or []) if c.get("name")
                    ],
                    "source":        "telecalling",
                    "telecalling_contact_id": contact_id,
                    "meeting_mode":  changes.get("meeting_mode") or row.get("meeting_mode"),
                    "meeting_link":  changes.get("meeting_link") or row.get("meeting_link"),
                    "meeting_address": changes.get("meeting_address") or row.get("meeting_address"),
                    "assigned_to":   changes.get("assigned_to") if "assigned_to" in changes else (row.get("assigned_to") or _uid(user)),
                    "assigned_to_name": changes.get("assigned_to_name") if "assigned_to_name" in changes else (row.get("assigned_to_name") or user.get("name") or user.get("email")),
                    "added_by":      _uid(user),
                    "created_by":    user.get("email") or _uid(user),
                    "created_at":    _now(),
                    "updated_at":    _now(),
                }
                if meeting_val:
                    m_str = str(meeting_val)
                    new_inquiry["meeting_date"] = m_str[:10]
                    if "T" in m_str:
                        new_inquiry["meeting_time"] = m_str.split("T", 1)[1][:5]
                    new_inquiry["followup_date"] = str(followup_val)[:10] if followup_val else m_str[:10]
                elif followup_val:
                    new_inquiry["followup_date"] = str(followup_val)[:10]
                await db.school_inquiries.insert_one(new_inquiry)
                changes["school_inquiry_id"] = new_inquiry["id"]
        except Exception as e:
            logger.warning("telecalling → school_inquiry promotion failed: %s", e)

    changes["updated_at"] = _now()
    await db.telecalling_contacts.update_one({"id": contact_id}, {"$set": changes})
    if any(k in changes for k in ("city", "call_type", "assigned_to", "batch_id")):
        _invalidate_telecalling_caches()
    updated = await db.telecalling_contacts.find_one({"id": contact_id}, {"_id": 0})

    # ── Live Propagation to School CRM, Franchise CRM, B2B Leads & Student CRM ──
    try:
        await _sync_telecalling_edits_to_crms(prev, updated, changes, user)
    except Exception as e:
        logger.warning("telecalling sync failed: %s", e)

    return updated


# ── Reassign ─────────────────────────────────────────────────────
class ReassignIn(BaseModel):
    contact_ids: List[str]
    assign_mode: str = "single"        # 'single' | 'auto'
    assigned_to: Optional[str] = None
    auto_pool:   List[str] = []


@router.post("/telecalling/reassign")
async def reassign(payload: ReassignIn, user: dict = Depends(get_current_user)):
    if not _is_admin(user):
        raise HTTPException(status_code=403, detail="Admins only")
    if not payload.contact_ids:
        return {"ok": True, "updated": 0}

    pool_users = []
    if payload.assign_mode == "auto" and payload.auto_pool:
        pool_users = await db.team_users.find(
            {"id": {"$in": payload.auto_pool}}, {"_id": 0, "id": 1, "name": 1, "email": 1}
        ).to_list(500)

    single_user = None
    if payload.assign_mode == "single" and payload.assigned_to:
        single_user = await db.team_users.find_one({"id": payload.assigned_to}, {"_id": 0, "id": 1, "name": 1, "email": 1})

    updated = 0
    for i, cid in enumerate(payload.contact_ids):
        assignee = None
        if payload.assign_mode == "single" and single_user:
            assignee = single_user
        elif payload.assign_mode == "auto" and pool_users:
            assignee = pool_users[i % len(pool_users)]

        await db.telecalling_contacts.update_one(
            {"id": cid},
            {"$set": {
                "assigned_to":      assignee.get("id") if assignee else None,
                "assigned_to_name": (assignee.get("name") or assignee.get("email")) if assignee else None,
                "updated_at":       _now(),
            }},
        )
        c_doc = await db.telecalling_contacts.find_one(
            {"id": cid},
            {"_id": 0, "id": 1, "phone": 1, "call_type": 1, "school_inquiry_id": 1, "franchise_lead_id": 1, "student_inquiry_id": 1},
        )
        if c_doc:
            await _sync_assignee_across_crms(
                [c_doc],
                assignee.get("id") if assignee else None,
                (assignee.get("name") or assignee.get("email")) if assignee else None,
            )
        updated += 1
    return {"ok": True, "updated": updated}


# ── Delete ───────────────────────────────────────────────────────
@router.delete("/telecalling/contacts/{contact_id}")
async def delete_contact(contact_id: str, user: dict = Depends(get_current_user)):
    row = await db.telecalling_contacts.find_one(
        {"id": contact_id},
        {"_id": 0, "id": 1, "assigned_to": 1, "imported_by": 1, "created_by": 1}
    )
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found")

    idents = get_user_identifiers(user)
    is_admin = _is_admin(user)
    is_owner = _matches_user_field(row, ("assigned_to", "imported_by", "created_by"), idents)

    if not (is_admin or is_owner):
        raise HTTPException(status_code=403, detail="You can only delete your own contacts")

    await db.telecalling_contacts.delete_one({"id": contact_id})
    _invalidate_telecalling_caches()
    return {"ok": True}


# ── Reports (Comprehensive B2B Calling & Caller Comparison) ──────
@router.get("/telecalling/reports")
async def telecalling_reports(
    month:     Optional[str] = None,
    period:    Optional[str] = None,   # 'today', 'yesterday', 'this_week', 'this_month', 'all_time'
    date_from: Optional[str] = None,   # YYYY-MM-DD
    date_to:   Optional[str] = None,   # YYYY-MM-DD
    user: dict = Depends(get_current_user),
):
    """
    Comprehensive reporting for B2B telecalling & sales calls:
      - Period-based breakdown (Today, Yesterday, This Week, Month, Custom)
      - Per-caller performance table:
          Assigned contacts, Calls made, Calls picked, Connection %, Interested, Interest %, Meetings
      - Overall executive summary totals
      - Daily activity drilldown per user
    """
    now = datetime.now(timezone.utc)
    today_str = now.strftime("%Y-%m-%d")

    # Determine date_from and date_to
    if period == "today":
        start_day = today_str
        end_day = today_str
    elif period == "yesterday":
        yest = (now - timedelta(days=1)).strftime("%Y-%m-%d")
        start_day = yest
        end_day = yest
    elif period == "this_week":
        mon = (now - timedelta(days=now.weekday())).strftime("%Y-%m-%d")
        start_day = mon
        end_day = today_str
    elif period == "all_time":
        start_day = "2020-01-01"
        end_day = "2099-12-31"
    elif date_from and date_to:
        start_day = date_from
        end_day = date_to
    else:
        m_str = month or f"{now.year:04d}-{now.month:02d}"
        y, m = [int(x) for x in m_str.split("-")]
        start_day = f"{y:04d}-{m:02d}-01"
        if m == 12:
            end_day = f"{y:04d}-12-31"
        else:
            from calendar import monthrange
            _, last_d = monthrange(y, m)
            end_day = f"{y:04d}-{m:02d}-{last_d:02d}"

    q_act: dict = {"day": {"$gte": start_day, "$lte": end_day}}
    if not _is_admin(user):
        q_act["user_id"] = _uid(user)

    act_agg_pipeline = [
        {"$match": q_act},
        {"$group": {
            "_id": {"user_id": "$user_id", "day": "$day", "event": "$event"},
            "user_name": {"$first": "$user_name"},
            "count": {"$sum": 1},
        }},
    ]

    q_contacts: dict = {}
    if not _is_admin(user):
        q_contacts["assigned_to"] = _uid(user)

    contact_agg_pipeline = [
        {"$match": q_contacts},
        {"$group": {
            "_id": "$assigned_to",
            "name": {"$first": "$assigned_to_name"},
            "total_assigned": {"$sum": 1},
            "unworked": {"$sum": {"$cond": [{"$eq": ["$call_picked", None]}, 1, 0]}},
            "picked": {"$sum": {"$cond": [{"$eq": ["$call_picked", "yes"]}, 1, 0]}},
            "interested": {"$sum": {"$cond": [{"$eq": ["$lead_interested", "yes"]}, 1, 0]}},
            "followups_pending": {"$sum": {"$cond": [{"$ne": ["$followup_at", None]}, 1, 0]}},
            "converted_inquiries": {"$sum": {"$cond": [{"$ne": ["$school_inquiry_id", None]}, 1, 0]}},
        }}
    ]

    act_rows, contact_stats = await asyncio.gather(
        db.telecalling_activity.aggregate(act_agg_pipeline).to_list(10000),
        db.telecalling_contacts.aggregate(contact_agg_pipeline).to_list(500),
    )

    # 1. Build per-user totals & day map from server-aggregated activity counts
    per_user: dict = {}
    for row in act_rows:
        gid = row.get("_id") or {}
        uid = gid.get("user_id")
        day = gid.get("day")
        e = gid.get("event")
        cnt = int(row.get("count") or 0)
        uname = row.get("user_name") or uid or "—"
        u = per_user.setdefault(uid, {
            "user_id": uid,
            "user_name": uname,
            "totals": {"call_made": 0, "call_picked": 0, "lead_interested": 0, "meeting_booked": 0},
            "days": {},
        })
        if e:
            u["totals"][e] = u["totals"].get(e, 0) + cnt
        if day and e:
            d = u["days"].setdefault(day, {"call_made": 0, "call_picked": 0, "lead_interested": 0, "meeting_booked": 0})
            d[e] = d.get(e, 0) + cnt

    contact_stats_map = {c["_id"]: c for c in contact_stats if c["_id"]}

    for uid, c_info in contact_stats_map.items():
        if uid not in per_user:
            per_user[uid] = {
                "user_id": uid,
                "user_name": c_info.get("name") or "Caller",
                "totals": {"call_made": 0, "call_picked": 0, "lead_interested": 0, "meeting_booked": 0},
                "days": {},
            }

    rows = []
    for uid, u in per_user.items():
        totals = u["totals"]
        made = totals.get("call_made", 0)
        picked = totals.get("call_picked", 0)
        interested = totals.get("lead_interested", 0)
        booked = totals.get("meeting_booked", 0)

        c_stat = contact_stats_map.get(uid, {})
        assigned = c_stat.get("total_assigned", 0)
        unworked = c_stat.get("unworked", 0)
        followups = c_stat.get("followups_pending", 0)
        converted = c_stat.get("converted_inquiries", 0)

        conn_rate = round((picked / made * 100), 1) if made > 0 else 0.0
        interest_rate = round((interested / picked * 100), 1) if picked > 0 else 0.0
        meeting_rate = round((booked / interested * 100), 1) if interested > 0 else 0.0

        days_list = [{"day": k, **v} for k, v in sorted(u["days"].items(), reverse=True)]

        rows.append({
            "user_id": uid,
            "user_name": u["user_name"],
            "totals": totals,
            "rates": {
                "connection_rate": conn_rate,
                "interest_rate": interest_rate,
                "meeting_rate": meeting_rate,
            },
            "contacts": {
                "total_assigned": assigned,
                "unworked": unworked,
                "followups_pending": followups,
                "converted_inquiries": converted,
            },
            "days": days_list,
        })

    rows.sort(key=lambda x: (x["totals"]["call_made"], x["contacts"]["total_assigned"]), reverse=True)

    sum_made = sum(r["totals"]["call_made"] for r in rows)
    sum_picked = sum(r["totals"]["call_picked"] for r in rows)
    sum_interested = sum(r["totals"]["lead_interested"] for r in rows)
    sum_booked = sum(r["totals"]["meeting_booked"] for r in rows)
    sum_assigned = sum(r["contacts"]["total_assigned"] for r in rows)
    sum_unworked = sum(r["contacts"]["unworked"] for r in rows)
    sum_followups = sum(r["contacts"]["followups_pending"] for r in rows)

    overall_conn_rate = round((sum_picked / sum_made * 100), 1) if sum_made > 0 else 0.0
    overall_interest_rate = round((sum_interested / sum_picked * 100), 1) if sum_picked > 0 else 0.0

    summary = {
        "active_callers": len(rows),
        "total_calls_made": sum_made,
        "total_calls_picked": sum_picked,
        "total_leads_interested": sum_interested,
        "total_meetings_booked": sum_booked,
        "overall_connection_rate": overall_conn_rate,
        "overall_interest_rate": overall_interest_rate,
        "total_assigned_contacts": sum_assigned,
        "total_unworked_contacts": sum_unworked,
        "total_followups_pending": sum_followups,
    }

    return {
        "period": period or "month",
        "date_from": start_day,
        "date_to": end_day,
        "month": month or f"{now.year:04d}-{now.month:02d}",
        "summary": summary,
        "rows": rows,
    }


@router.get("/telecalling/calendar")
async def get_telecalling_calendar(
    assigned_to: Optional[str] = None,
    batch_id: Optional[str] = None,
    include_closed: bool = False,
    user: dict = Depends(get_current_user),
):
    """Return scheduled telecalling meetings and follow-ups as calendar events."""
    if not _has_telecalling_access(user):
        raise HTTPException(status_code=403, detail="Telecalling access required")

    clauses: List[dict] = _build_telecalling_base_scope(user, assigned_to=assigned_to, batch_id=batch_id)
    clauses.append({
        "$or": [
            {"meeting_at": {"$nin": [None, ""]}},
            {"followup_at": {"$nin": [None, ""]}},
        ]
    })
    if not include_closed:
        clauses.append({"status": {"$nin": ["lost", "archived"]}})

    q = {"$and": clauses} if len(clauses) > 1 else clauses[0]
    tc_cal_proj = {
        "_id": 0, "id": 1, "name": 1, "school_name": 1, "phone": 1, "alt_phone": 1,
        "email": 1, "city": 1, "address": 1, "board": 1, "role": 1, "call_type": 1,
        "notes": 1, "status": 1, "call_picked": 1, "lead_interested": 1,
        "products_interested": 1, "followup_at": 1, "meeting_at": 1,
        "meeting_mode": 1, "demo_type": 1, "meeting_link": 1, "meeting_address": 1,
        "school_inquiry_id": 1, "franchise_lead_id": 1, "demo_status": 1,
        "followup_status": 1, "assigned_to": 1, "assigned_to_name": 1,
    }

    sch_task = None
    if not batch_id:
        sch_clauses: List[dict] = [{
            "$or": [
                {"meeting_date": {"$nin": [None, ""]}},
                {"followup_date": {"$nin": [None, ""]}},
                {"renewal_meeting_date": {"$nin": [None, ""]}},
            ]
        }]
        if not include_closed:
            sch_clauses.append({"status": {"$nin": ["lost", "lost_lead", "lost_customer", "archived"]}})
        if not _is_super_admin(user):
            idents = list(get_user_identifiers(user))
            sch_clauses.append({"assigned_to": {"$in": idents}})
        elif assigned_to and assigned_to != "all":
            if assigned_to == "unassigned":
                sch_clauses.append({"$or": [{"assigned_to": ""}, {"assigned_to": None}]})
            else:
                sch_clauses.append({"assigned_to": assigned_to})

        sch_q = {"$and": sch_clauses} if len(sch_clauses) > 1 else sch_clauses[0]
        sch_cal_proj = {
            "_id": 0, "id": 1, "telecalling_contact_id": 1, "school_name": 1,
            "contact_name": 1, "phone": 1, "email": 1, "location": 1, "status": 1,
            "demo_status": 1, "followup_status": 1, "assigned_to": 1, "assigned_to_name": 1,
            "meeting_date": 1, "meeting_time": 1, "meeting_mode": 1, "meeting_type": 1,
            "meeting_link": 1, "meeting_address": 1, "notes": 1,
            "followup_date": 1, "followup_time": 1, "followup_comment": 1,
        }
        sch_task = db.school_inquiries.find(sch_q, sch_cal_proj).limit(1000).to_list(1000)

    if sch_task is not None:
        contacts, school_inqs = await asyncio.gather(
            db.telecalling_contacts.find(q, tc_cal_proj).limit(2000).to_list(2000),
            sch_task,
        )
    else:
        contacts = await db.telecalling_contacts.find(q, tc_cal_proj).limit(2000).to_list(2000)
        school_inqs = []

    events: List[Dict[str, Any]] = []
    covered_school_ids: set = set()
    covered_contact_ids: set = set()
    for c in contacts:
        if c.get("id"):
            covered_contact_ids.add(c["id"])
        if c.get("school_inquiry_id"):
            covered_school_ids.add(c["school_inquiry_id"])
        display_name = c.get("name") or c.get("school_name") or c.get("phone") or "Telecalling Lead"
        st_val = (c.get("status") or "new").lower()
        meeting_done = (c.get("demo_status") == "completed") or (st_val in ("demo_done", "meeting_done", "converted", "active", "renewed"))
        followup_done = (c.get("followup_status") == "completed") or (st_val in ("followup_done", "converted", "active", "renewed"))
        base_meta = {
            "contact_id": c.get("id"),
            "school_inquiry_id": c.get("school_inquiry_id") or None,
            "franchise_lead_id": c.get("franchise_lead_id") or None,
            "name": display_name,
            "school_name": c.get("school_name") or "",
            "phone": c.get("phone") or "",
            "email": c.get("email") or "",
            "city": c.get("city") or "",
            "status": c.get("status") or "new",
            "demo_status": c.get("demo_status") or ("completed" if meeting_done else ("scheduled" if c.get("meeting_at") else "none")),
            "followup_status": c.get("followup_status") or ("completed" if followup_done else ("scheduled" if c.get("followup_at") else "none")),
            "call_type": c.get("call_type") or "b2b",
            "assigned_to": c.get("assigned_to") or "",
            "assigned_to_name": c.get("assigned_to_name") or "",
            "raw": c,
        }
        meeting_at = (c.get("meeting_at") or "").strip()
        followup_at = (c.get("followup_at") or "").strip()

        if meeting_at:
            events.append({
                **base_meta,
                "id": f"tc-meeting-{c.get('id')}",
                "event_type": "meeting",
                "event_label": "Demo / Meeting",
                "title": f"Demo: {c.get('school_name') or display_name}",
                "start_at": meeting_at,
                "mode": c.get("meeting_mode") or c.get("demo_type") or "offline",
                "link": c.get("meeting_link") or c.get("meeting_address") or "",
                "notes": c.get("notes") or "",
                "completed": meeting_done,
            })

        if followup_at:
            events.append({
                **base_meta,
                "id": f"tc-followup-{c.get('id')}",
                "event_type": "followup",
                "event_label": "Follow-up",
                "title": f"Follow-up: {c.get('school_name') or display_name}",
                "start_at": followup_at,
                "mode": "",
                "link": "",
                "notes": c.get("notes") or "",
                "completed": followup_done,
            })

    # Merge any unlinked School CRM inquiries with scheduled meetings / follow-ups (unless filtering to a non-b2b batch)
    if school_inqs:
        for s in school_inqs:
            sid = s.get("id")
            if sid in covered_school_ids or (s.get("telecalling_contact_id") and s["telecalling_contact_id"] in covered_contact_ids):
                continue
            s_status = (s.get("status") or "new").lower()
            s_school = s.get("school_name") or s.get("contact_name") or "School Lead"
            s_demo_done = (s.get("demo_status") == "completed") or (s_status in ("meeting_done", "converted", "active", "renewed"))
            s_fu_done = (s.get("followup_status") == "completed") or (s_status in ("followup_done", "converted", "active", "renewed"))
            m_date = (s.get("meeting_date") or "").strip()
            m_time = (s.get("meeting_time") or "").strip()
            f_date = (s.get("followup_date") or "").strip()
            f_time = (s.get("followup_time") or "").strip()
            compact_raw = {
                "id": s.get("telecalling_contact_id") or None,
                "school_inquiry_id": sid,
                "name": s.get("contact_name") or s_school,
                "school_name": s_school,
                "phone": s.get("phone") or "",
                "email": s.get("email") or "",
                "city": s.get("location") or "",
                "status": "demo_done" if s_status == "meeting_done" else ("converted" if s_status in ("converted", "active", "renewed") else s_status),
                "followup_at": f"{f_date}T{f_time}" if (f_date and f_time) else f_date,
                "meeting_at": f"{m_date}T{m_time}" if (m_date and m_time) else m_date,
                "notes": s.get("followup_comment") or s.get("notes") or "",
            }
            s_meta = {
                "contact_id": s.get("telecalling_contact_id") or None,
                "school_inquiry_id": sid,
                "franchise_lead_id": None,
                "name": s.get("contact_name") or s_school,
                "school_name": s_school,
                "phone": s.get("phone") or "",
                "email": s.get("email") or "",
                "city": s.get("location") or "",
                "status": "demo_done" if s_status == "meeting_done" else ("converted" if s_status in ("converted", "active", "renewed") else s_status),
                "demo_status": "completed" if s_demo_done else ("scheduled" if m_date else "none"),
                "followup_status": "completed" if s_fu_done else ("scheduled" if f_date else "none"),
                "call_type": "b2b",
                "assigned_to": s.get("assigned_to") or "",
                "assigned_to_name": s.get("assigned_to_name") or "",
                "raw": compact_raw,
            }
            if m_date:
                events.append({
                    **s_meta,
                    "id": f"school-meeting-{sid}",
                    "event_type": "meeting",
                    "event_label": "School Demo / Meeting",
                    "title": f"Demo: {s_school}",
                    "start_at": f"{m_date}T{m_time}" if m_time else m_date,
                    "mode": s.get("meeting_mode") or s.get("meeting_type") or "offline",
                    "link": s.get("meeting_link") or s.get("meeting_address") or "",
                    "notes": s.get("notes") or "",
                    "completed": s_demo_done,
                })
            if f_date and f_date != m_date:
                events.append({
                    **s_meta,
                    "id": f"school-followup-{sid}",
                    "event_type": "followup",
                    "event_label": "School Follow-up",
                    "title": f"Follow-up: {s_school}",
                    "start_at": f"{f_date}T{f_time}" if f_time else f"{f_date}T10:00",
                    "mode": "",
                    "link": "",
                    "notes": s.get("followup_comment") or s.get("notes") or "",
                    "completed": s_fu_done,
                })

    events.sort(key=lambda e: e.get("start_at") or "")
    return {"total": len(events), "events": events}
