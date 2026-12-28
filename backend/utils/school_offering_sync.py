"""
Shared helpers for matching, merging, and tracking school inquiries when
the same school selects new offerings — both on the SAME stage (deduplicated
& merged cleanly) and across DIFFERENT stages (linked + tracked per offering).
"""

import re
import uuid
from typing import Any, Dict, List, Optional, Tuple

STAGE_PRIORITY: Dict[str, int] = {
    "active": 7,
    "renewed": 6,
    "renewal_meeting": 5,
    "converted": 4,
    "meeting_done": 3,
    "followup": 3,
    "new": 2,
    "lost_customer": 1,
    "lost_lead": 1,
    "lost": 1,
    "archived": 0,
}

_DUMMY_PHONES = {"987654321", "1234567890", "0123456789", "9999999999", "0000000000"}
_GENERIC_SCHOOL_WORDS = {
    "school", "schools", "public", "international", "high", "higher", "secondary",
    "senior", "academy", "convent", "english", "medium", "the", "and", "for", "of",
    "in", "hr", "sec", "jr", "college", "vidyalaya", "mandir", "niketan", "institution",
}
_CITY_ALIAS_GROUPS = (
    {"bangalore", "bengaluru", "blr"},
    {"bombay", "mumbai"},
    {"madras", "chennai"},
    {"calcutta", "kolkata"},
    {"poona", "pune"},
    {"gurgaon", "gurugram"},
    {"ahmedabad", "amdmedad", "ahmadabad"},
    {"hisar", "hissar", "हिसार"},
)
_MAJOR_CITIES = {
    "mumbai", "delhi", "new delhi", "bengaluru", "bangalore", "hyderabad",
    "chennai", "kolkata", "pune", "jaipur", "ahmedabad", "amdmedad", "surat",
    "vadodara", "rajkot", "nagpur", "nashik", "thane", "navi mumbai", "indore",
    "bhopal", "lucknow", "kanpur", "patna", "chandigarh", "ludhiana", "patiala",
    "jalandhar", "amritsar", "gurugram", "gurgaon", "noida", "faridabad",
    "ghaziabad", "kochi", "coimbatore", "madurai", "visakhapatnam", "guwahati",
    "bhubaneswar", "ranchi", "raipur", "dehradun", "udaipur", "jodhpur", "kota",
    "hisar", "gandhinagar", "shimoga", "mysore", "mysuru", "mangalore",
}


def normalize_phone_key(phone: Any) -> str:
    """Return canonical last-10 digits (or >=7 digits), ignoring placeholder/dummy numbers."""
    digits = re.sub(r"\D", "", str(phone or ""))
    key = digits[-10:] if len(digits) >= 10 else (digits if len(digits) >= 7 else "")
    if not key or key in _DUMMY_PHONES or len(set(key)) <= 2:
        return ""
    return key


def normalize_school_name(name: Any) -> str:
    """Lowercase, strip punctuation & collapse whitespace for school name comparison."""
    text = str(name or "").strip().lower()
    text = re.sub(r"\([^)]*\)", " ", text)
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_base_school_name(name: Any) -> str:
    """Strip trailing branch/locality qualifiers after comma for base-name matching."""
    raw = str(name or "").strip()
    if "," in raw:
        prefix = raw.split(",", 1)[0].strip()
        if len(normalize_school_name(prefix).split()) >= 2:
            raw = prefix
    return normalize_school_name(raw)


def _extract_branch_suffix(name: Any) -> str:
    raw = str(name or "").strip()
    if "," not in raw:
        return ""
    prefix, suffix = raw.split(",", 1)
    if len(normalize_school_name(prefix).split()) < 2:
        return ""
    return normalize_school_name(suffix)


def _distinctive_school_tokens(name: Any) -> set:
    words = normalize_base_school_name(name).split()
    return {w for w in words if len(w) >= 2 and w not in _GENERIC_SCHOOL_WORDS}


def _names_plausibly_same_school(name_a: Any, name_b: Any) -> bool:
    ba = normalize_base_school_name(name_a)
    bb = normalize_base_school_name(name_b)
    if not ba or not bb:
        return True
    if ba == bb or ba in bb or bb in ba:
        return True
    ta = _distinctive_school_tokens(name_a)
    tb = _distinctive_school_tokens(name_b)
    if not ta or not tb:
        return ba == bb
    overlap = ta & tb
    # Require meaningful overlap so unrelated schools sharing a BDE/partner phone never merge
    return len(overlap) >= 2 or (len(overlap) == 1 and min(len(ta), len(tb)) == 1)


def _canonical_city(loc: Any) -> str:
    raw = str(loc or "").strip().lower()
    if not raw:
        return ""
    for grp in _CITY_ALIAS_GROUPS:
        for alias in grp:
            if alias in raw:
                return sorted(grp)[0]
    norm = normalize_school_name(raw)
    for c in _MAJOR_CITIES:
        if c in norm:
            for grp in _CITY_ALIAS_GROUPS:
                if c in grp:
                    return sorted(grp)[0]
            return c
    return ""


def _locations_compatible(loc_a: Any, loc_b: Any) -> bool:
    a = normalize_school_name(loc_a)
    b = normalize_school_name(loc_b)
    if not a or not b:
        return True
    if a == b or a in b or b in a:
        return True
    for group in _CITY_ALIAS_GROUPS:
        a_hit = any(g in a or g in str(loc_a or "").lower() for g in group)
        b_hit = any(g in b or g in str(loc_b or "").lower() for g in group)
        if a_hit and b_hit:
            return True
    ca = _canonical_city(loc_a)
    cb = _canonical_city(loc_b)
    if ca and cb and ca != cb:
        return False
    # If one is a suburb/locality without a conflicting major city (e.g. Haibowal Kalan vs Ludhiana), treat as compatible
    return not (ca and cb)


def inquiries_belong_to_same_school(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    """Return True if two school inquiry docs represent the same school."""
    if not a or not b:
        return False
    a_id = str(a.get("id") or "")
    b_id = str(b.get("id") or "")
    a_parent = str(a.get("parent_inquiry_id") or "")
    b_parent = str(b.get("parent_inquiry_id") or "")

    if a_id and (a_id == b_parent or b_id == a_parent):
        return True
    if a_parent and b_parent and a_parent == b_parent:
        return True

    pa = normalize_phone_key(a.get("phone"))
    pb = normalize_phone_key(b.get("phone"))
    branch_a = _extract_branch_suffix(a.get("school_name"))
    branch_b = _extract_branch_suffix(b.get("school_name"))

    # Two distinct named branches (e.g. "Pawar Public School, Bhandup" vs "..., Dombivali")
    # must never be collapsed together unless explicitly linked above or sharing the exact same phone.
    distinct_branches = bool(branch_a and branch_b and branch_a != branch_b and branch_a not in branch_b and branch_b not in branch_a)
    if distinct_branches and not (pa and pb and pa == pb):
        return False

    if pa and pb and pa == pb and _names_plausibly_same_school(a.get("school_name"), b.get("school_name")):
        return True

    na = normalize_school_name(a.get("school_name"))
    nb = normalize_school_name(b.get("school_name"))
    ba = normalize_base_school_name(a.get("school_name"))
    bb = normalize_base_school_name(b.get("school_name"))
    loc_a = a.get("location") or a.get("school_name")
    loc_b = b.get("location") or b.get("school_name")

    if na and nb and na == nb and _locations_compatible(loc_a, loc_b):
        return True

    # Base-name match with one having an extra ", Branch" qualifier (e.g. Birla Open Minds vs Birla Open Minds, KR Puram):
    # only merge without phone match if their phones don't conflict and at least one location explicitly contains the branch/city.
    if ba and bb and ba == bb and len(ba.split()) >= 2 and not distinct_branches:
        if pa and pb and pa != pb:
            return False
        la_norm = normalize_school_name(a.get("location"))
        lb_norm = normalize_school_name(b.get("location"))
        if _locations_compatible(loc_a, loc_b) and (
            (not branch_a and not branch_b)
            or (branch_a and (not lb_norm or branch_a in lb_norm))
            or (branch_b and (not la_norm or branch_b in la_norm))
        ):
            return True

    return False


def merge_unique_strings(*lists: Any) -> List[str]:
    """Merge strings/lists while preserving order and avoiding case-insensitive duplicates."""
    seen = set()
    out: List[str] = []
    for src in lists:
        if isinstance(src, str):
            items = [x.strip() for x in src.split(",")]
        elif isinstance(src, (list, tuple, set)):
            items = [str(x or "").strip() for x in src]
        else:
            continue
        for item in items:
            if not item:
                continue
            key = item.lower()
            if key not in seen:
                seen.add(key)
                out.append(item)
    return out


def build_offering_request_entry(
    offerings: Optional[List[str]] = None,
    support_needed: Optional[List[str]] = None,
    programs_interested: Optional[List[str]] = None,
    source: str = "website",
    contact_name: str = "",
    phone: str = "",
    stage: str = "new",
    notes: str = "",
    quoted_price: Any = None,
    requested_at: str = "",
    is_upsell: bool = False,
    request_status: str = "new_request",
) -> Dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "offerings": merge_unique_strings(offerings or []),
        "support_needed": merge_unique_strings(support_needed or []),
        "programs_interested": merge_unique_strings(programs_interested or []),
        "source": source or "website",
        "contact_name": contact_name or "",
        "phone": str(phone or ""),
        "stage": stage or "new",
        "status": request_status or "new_request",
        "quoted_price": quoted_price,
        "notes": str(notes or "").strip(),
        "requested_at": requested_at,
        "is_upsell": bool(is_upsell),
    }


def _ensure_initial_offering_requests(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Return doc's offering_requests list, backfilling original offerings if empty."""
    existing = [dict(r) for r in (doc.get("offering_requests") or []) if isinstance(r, dict)]
    if existing:
        for r in existing:
            if not r.get("status"):
                r["status"] = "new_request" if r.get("is_upsell") else (doc.get("status") or "new")
        return existing
    orig_sel = merge_unique_strings(doc.get("selected_offerings") or [])
    orig_sup = merge_unique_strings(doc.get("support_needed") or [])
    orig_prog = merge_unique_strings(doc.get("programs_interested") or [])
    if orig_sel or orig_sup or orig_prog:
        created = doc.get("created_at")
        created_iso = created.isoformat() if hasattr(created, "isoformat") else str(created or "")
        st = doc.get("status") or "new"
        return [
            build_offering_request_entry(
                offerings=orig_sel,
                support_needed=orig_sup,
                programs_interested=orig_prog,
                source=doc.get("source") or "website",
                contact_name=doc.get("contact_name") or "",
                phone=doc.get("phone") or "",
                stage=st,
                notes=doc.get("notes") or "",
                quoted_price=doc.get("quoted_price"),
                requested_at=created_iso,
                is_upsell=bool(doc.get("is_upsell")),
                request_status=st,
            )
        ]
    return []


def stage_group_key(status: Any) -> str:
    """Normalize CRM stage key so lost variants share one logical stage."""
    st = str(status or "new").strip().lower() or "new"
    if st in ("lost", "lost_lead", "lost_customer"):
        return "lost"
    return st


def _pick_richer_text(existing_val: Any, incoming_val: Any, allow_prefix_upgrade: bool = False) -> str:
    """
    Prefer existing non-empty text, but upgrade to incoming text when existing is blank
    or incoming is a strictly more detailed version (e.g. 'Bangalore' -> 'KR Puram, Bengaluru, Karnataka').
    """
    ex = str(existing_val or "").strip()
    inc = str(incoming_val or "").strip()
    if not ex:
        return inc
    if not inc or ex.lower() == inc.lower():
        return ex
    if allow_prefix_upgrade:
        ex_norm = normalize_school_name(ex)
        inc_norm = normalize_school_name(inc)
        if ex_norm and inc_norm and (ex_norm in inc_norm or _locations_compatible(ex, inc)) and len(inc) > len(ex):
            return inc
    return ex


def _merge_school_contacts(existing_contacts: Any, incoming: Dict[str, Any]) -> List[Dict[str, Any]]:
    contacts = [dict(c) for c in (existing_contacts or []) if isinstance(c, dict)]
    seen_phones = {normalize_phone_key(c.get("phone_number") or c.get("phone")) for c in contacts if normalize_phone_key(c.get("phone_number") or c.get("phone"))}
    seen_names = {normalize_school_name(c.get("name")) for c in contacts if normalize_school_name(c.get("name"))}

    candidates = list(incoming.get("school_contacts") or [])
    if incoming.get("contact_name") or incoming.get("phone"):
        candidates.insert(0, {
            "name": incoming.get("contact_name") or "",
            "role": incoming.get("contact_role") or "",
            "phone_number": str(incoming.get("phone") or ""),
            "email": str(incoming.get("email") or ""),
            "is_primary": False,
        })

    for cand in candidates:
        if not isinstance(cand, dict):
            continue
        c_phone = normalize_phone_key(cand.get("phone_number") or cand.get("phone"))
        c_name = normalize_school_name(cand.get("name"))
        if not c_name and not c_phone:
            continue
        if (c_phone and c_phone in seen_phones) or (not c_phone and c_name in seen_names):
            continue
        contacts.append(dict(cand))
        if c_phone:
            seen_phones.add(c_phone)
        if c_name:
            seen_names.add(c_name)
    return contacts


def merge_offerings_into_doc(
    existing: Dict[str, Any],
    incoming: Dict[str, Any],
    now_iso: str,
    actor_name: str = "Website / CRM",
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """
    Merge newly selected offerings onto an existing school inquiry (same-stage
    auto-combination with metadata updation).
    Returns `(set_fields, new_activity_entries)`.
    """
    merged_sel = merge_unique_strings(existing.get("selected_offerings") or [], incoming.get("selected_offerings") or [])
    merged_sup = merge_unique_strings(existing.get("support_needed") or [], incoming.get("support_needed") or [])
    merged_prog = merge_unique_strings(existing.get("programs_interested") or [], incoming.get("programs_interested") or [])

    requests_log = _ensure_initial_offering_requests(existing)
    inc_sel = merge_unique_strings(incoming.get("selected_offerings") or [])
    inc_sup = merge_unique_strings(incoming.get("support_needed") or [])
    inc_prog = merge_unique_strings(incoming.get("programs_interested") or [])

    summary_labels = merge_unique_strings(inc_sel, inc_sup, inc_prog)
    existing_stage = str(existing.get("status") or "new").strip().lower() or "new"
    req_stage = str(incoming.get("status") or existing_stage).strip().lower() or existing_stage
    requests_log.append(
        build_offering_request_entry(
            offerings=inc_sel,
            support_needed=inc_sup,
            programs_interested=inc_prog,
            source=incoming.get("source") or existing.get("source") or "website",
            contact_name=incoming.get("contact_name") or existing.get("contact_name") or "",
            phone=incoming.get("phone") or existing.get("phone") or "",
            stage=req_stage,
            notes=incoming.get("notes") or "",
            quoted_price=incoming.get("quoted_price"),
            requested_at=now_iso,
            is_upsell=True,
            request_status="new_request",
        )
    )

    summary_text = ", ".join(summary_labels) if summary_labels else "Additional Inquiry"
    if existing_stage == "archived":
        log_msg = f"Unarchived & updated with new offering(s): {summary_text}"
    else:
        log_msg = f"New offering selected (updated on '{existing_stage}'): {summary_text}"
    if incoming.get("notes"):
        log_msg = f"{log_msg} | Note: {str(incoming['notes']).strip()}"

    existing_comments = [dict(c) for c in (existing.get("comments") or []) if isinstance(c, dict)]
    existing_comments.append({
        "id": str(uuid.uuid4()),
        "text": log_msg,
        "author": actor_name,
        "created_at": now_iso,
    })

    prev_notes = str(existing.get("notes") or "").strip()
    inc_note_line = f"[New Offering {now_iso[:10]}] {summary_text}" + (
        f" — {str(incoming['notes']).strip()}" if incoming.get("notes") else ""
    )
    combined_notes = f"{prev_notes}\n{inc_note_line}".strip() if prev_notes else inc_note_line

    set_fields: Dict[str, Any] = {
        "selected_offerings": merged_sel,
        "support_needed": merged_sup,
        "programs_interested": merged_prog,
        "offering_requests": requests_log,
        "has_new_offering": True,
        "last_offering_added_at": now_iso,
        "updated_at": now_iso,
        "comments": existing_comments,
        "notes": combined_notes,
        "school_contacts": _merge_school_contacts(existing.get("school_contacts"), incoming),
    }
    if existing_stage in ("lost", "lost_lead", "lost_customer", "archived"):
        set_fields["status"] = "new"
        if existing_stage == "archived":
            set_fields["unarchived_at"] = now_iso
    elif existing_stage != "new":
        set_fields["is_upsell"] = True

    richer_name = _pick_richer_text(existing.get("school_name"), incoming.get("school_name"), allow_prefix_upgrade=True)
    if richer_name and richer_name != str(existing.get("school_name") or "").strip():
        set_fields["school_name"] = richer_name

    richer_loc = _pick_richer_text(existing.get("location"), incoming.get("location"), allow_prefix_upgrade=True)
    if richer_loc and richer_loc != str(existing.get("location") or "").strip():
        set_fields["location"] = richer_loc

    # Backfill blank metadata without overwriting existing values
    for field in ("board", "address", "student_count", "school_size", "fee_range", "email", "contact_name", "contact_role"):
        if not str(existing.get(field) or "").strip() and str(incoming.get(field) or "").strip():
            set_fields[field] = str(incoming[field]).strip()
    if not existing.get("meeting_date") and incoming.get("meeting_date"):
        set_fields["meeting_date"] = incoming["meeting_date"]
        if incoming.get("meeting_time"):
            set_fields["meeting_time"] = incoming["meeting_time"]
    if not existing.get("quoted_price") and incoming.get("quoted_price"):
        set_fields["quoted_price"] = incoming["quoted_price"]

    activity_entries = [{
        "type": "offering_added",
        "timestamp": now_iso,
        "description": log_msg,
        "by": actor_name,
    }]

    return set_fields, activity_entries


def merge_two_school_inquiries(
    target: Dict[str, Any],
    source: Dict[str, Any],
    now_iso: str,
    actor_name: str = "Admin",
) -> Tuple[Dict[str, Any], List[Dict[str, Any]], Dict[str, Any]]:
    """
    Consolidate an entire duplicate `source` inquiry into `target`.
    Returns `(target_set_fields, target_activity_entries, source_archive_fields)`.
    """
    target_reqs = _ensure_initial_offering_requests(target)
    source_reqs = _ensure_initial_offering_requests(source)
    existing_req_ids = {r.get("id") for r in target_reqs if r.get("id")}
    target_stage_prio = STAGE_PRIORITY.get(str(target.get("status") or "").lower(), 0)
    src_stage_prio = STAGE_PRIORITY.get(str(source.get("status") or "").lower(), 0)
    is_cross_stage_merge = stage_group_key(target.get("status")) != stage_group_key(source.get("status"))
    for sr in source_reqs:
        if sr.get("id") and sr["id"] in existing_req_ids:
            continue
        sr_copy = dict(sr)
        if is_cross_stage_merge and target_stage_prio > src_stage_prio:
            sr_copy["is_upsell"] = True
            if not sr_copy.get("status") or sr_copy.get("status") in ("new", "new_request"):
                sr_copy["status"] = "new_request"
        target_reqs.append(sr_copy)

    merged_sel = merge_unique_strings(target.get("selected_offerings") or [], source.get("selected_offerings") or [])
    merged_sup = merge_unique_strings(target.get("support_needed") or [], source.get("support_needed") or [])
    merged_prog = merge_unique_strings(target.get("programs_interested") or [], source.get("programs_interested") or [])

    # Deduplicate documents by URL
    docs = [dict(d) for d in (target.get("documents") or []) if isinstance(d, dict)]
    seen_doc_urls = {str(d.get("url") or "").strip() for d in docs if d.get("url")}
    for sd in (source.get("documents") or []):
        if not isinstance(sd, dict):
            continue
        u = str(sd.get("url") or "").strip()
        if u and u in seen_doc_urls:
            continue
        if u:
            seen_doc_urls.add(u)
        docs.append(dict(sd))

    # Merge comments chronologically
    comments = [dict(c) for c in (target.get("comments") or []) if isinstance(c, dict)]
    seen_comment_keys = {(str(c.get("created_at") or ""), str(c.get("text") or "").strip()) for c in comments}
    for sc in (source.get("comments") or []):
        if not isinstance(sc, dict):
            continue
        key = (str(sc.get("created_at") or ""), str(sc.get("text") or "").strip())
        if key not in seen_comment_keys:
            seen_comment_keys.add(key)
            comments.append(dict(sc))

    added_labels = merge_unique_strings(
        source.get("selected_offerings") or [],
        source.get("support_needed") or [],
        source.get("programs_interested") or [],
    )
    merge_note = f"Merged inquiry ({source.get('school_name') or source.get('id')[:8]}) · Offerings: {', '.join(added_labels) or 'None'}"
    comments.append({
        "id": str(uuid.uuid4()),
        "text": merge_note,
        "author": actor_name,
        "created_at": now_iso,
    })

    prev_notes = str(target.get("notes") or "").strip()
    src_notes = str(source.get("notes") or "").strip()
    note_parts = [p for p in (prev_notes, src_notes, f"[Merged {now_iso[:10]}] {merge_note}") if p]
    combined_notes = "\n".join(dict.fromkeys(note_parts))

    has_new_req = bool(target.get("has_new_offering")) or any(
        r.get("status") == "new_request" for r in target_reqs if isinstance(r, dict)
    )
    target_set: Dict[str, Any] = {
        "selected_offerings": merged_sel,
        "support_needed": merged_sup,
        "programs_interested": merged_prog,
        "offering_requests": target_reqs,
        "has_new_offering": has_new_req,
        "last_offering_added_at": now_iso,
        "documents": docs,
        "comments": comments,
        "notes": combined_notes,
        "school_contacts": _merge_school_contacts(target.get("school_contacts"), source),
        "updated_at": now_iso,
    }
    if is_cross_stage_merge and target_stage_prio >= 3:
        target_set["is_upsell"] = True
    richer_name = _pick_richer_text(target.get("school_name"), source.get("school_name"), allow_prefix_upgrade=True)
    if richer_name and richer_name != str(target.get("school_name") or "").strip():
        target_set["school_name"] = richer_name

    richer_loc = _pick_richer_text(target.get("location"), source.get("location"), allow_prefix_upgrade=True)
    if richer_loc and richer_loc != str(target.get("location") or "").strip():
        target_set["location"] = richer_loc

    for field in ("board", "address", "student_count", "school_size", "fee_range", "email", "contact_name", "contact_role"):
        if not str(target.get(field) or "").strip() and str(source.get(field) or "").strip():
            target_set[field] = str(source[field]).strip()
    if not target.get("quoted_price") and source.get("quoted_price"):
        target_set["quoted_price"] = source["quoted_price"]
    if not target.get("meeting_date") and source.get("meeting_date"):
        target_set["meeting_date"] = source["meeting_date"]
        if source.get("meeting_time"):
            target_set["meeting_time"] = source["meeting_time"]
    if not target.get("followup_tasks") and source.get("followup_tasks"):
        target_set["followup_tasks"] = source["followup_tasks"]
    if not target.get("telecalling_contact_id") and source.get("telecalling_contact_id"):
        target_set["telecalling_contact_id"] = source["telecalling_contact_id"]

    activity_entries = [{
        "type": "inquiries_merged",
        "timestamp": now_iso,
        "description": merge_note,
        "by": actor_name,
    }]
    source_archive = {
        "status": "merged",
        "merged_into": target.get("id"),
        "merged_at": now_iso,
        "updated_at": now_iso,
    }
    return target_set, activity_entries, source_archive


def pick_primary_cross_stage_parent(matches: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Pick the highest-stage existing record for linking cross-stage offerings."""
    if not matches:
        return None
    return max(
        matches,
        key=lambda d: (
            STAGE_PRIORITY.get(str(d.get("status") or "").lower(), 0),
            str(d.get("updated_at") or d.get("created_at") or ""),
        ),
    )


def pick_consolidation_target(group: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Choose the primary record to keep when auto-combining same-school duplicates (highest stage wins)."""
    if not group:
        return None

    def _score(doc: Dict[str, Any]):
        updated = doc.get("updated_at")
        created = doc.get("created_at")
        updated_s = updated.isoformat() if hasattr(updated, "isoformat") else str(updated or "")
        created_s = created.isoformat() if hasattr(created, "isoformat") else str(created or "")
        return (
            STAGE_PRIORITY.get(str(doc.get("status") or "").lower(), 0),
            1 if doc.get("onboarding_workflow") else 0,
            1 if doc.get("onboarding_data") else 0,
            1 if doc.get("conversion_amount") else 0,
            len(doc.get("documents") or []),
            1 if doc.get("meeting_date") else 0,
            1 if doc.get("quoted_price") else 0,
            1 if doc.get("telecalling_contact_id") else 0,
            len(doc.get("offering_requests") or []),
            updated_s or created_s,
        )

    return max(group, key=_score)


def plan_same_stage_auto_consolidations(
    docs: List[Dict[str, Any]],
    now_iso: str,
    actor_name: str = "Auto Sync",
    cross_stage: bool = True,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Scan inquiry docs and automatically combine same-school duplicates across
    both same stage and different stages (preserving highest-stage record &
    tracking every new offering request).
    """
    if not docs:
        return [], []

    n = len(docs)
    visited = [False] * n
    consolidated_by_id: Dict[str, Dict[str, Any]] = {}
    archived_ids = set()
    merge_plans: List[Dict[str, Any]] = []

    for i in range(n):
        if visited[i]:
            continue
        di = docs[i]
        st_i = stage_group_key(di.get("status"))
        if st_i in ("archived", "merged") or di.get("merged_into"):
            visited[i] = True
            continue

        # Connected component of same-school docs (same stage, or any non-archived stage if cross_stage=True)
        queue = [i]
        visited[i] = True
        comp_indices = []
        while queue:
            cur = queue.pop(0)
            comp_indices.append(cur)
            d_cur = docs[cur]
            for j in range(n):
                if visited[j]:
                    continue
                dj = docs[j]
                st_j = stage_group_key(dj.get("status"))
                if st_j in ("archived", "merged") or dj.get("merged_into"):
                    visited[j] = True
                    continue
                if not cross_stage and st_j != st_i:
                    continue
                if inquiries_belong_to_same_school(d_cur, dj):
                    visited[j] = True
                    queue.append(j)

        if len(comp_indices) < 2:
            continue

        comp_docs = [dict(docs[idx]) for idx in comp_indices]
        target = pick_consolidation_target(comp_docs)
        if not target or not target.get("id"):
            continue

        # Merge remaining duplicates in chronological order so offering timeline reads cleanly
        others = [d for d in comp_docs if d.get("id") != target.get("id")]
        others.sort(
            key=lambda d: d.get("created_at").isoformat()
            if hasattr(d.get("created_at"), "isoformat")
            else str(d.get("created_at") or "")
        )

        working_target = dict(target)
        combined_set: Dict[str, Any] = {}
        combined_activities: List[Dict[str, Any]] = []
        archived_sources: List[Tuple[str, Dict[str, Any]]] = []

        for src in others:
            t_set, act_entries, src_archive = merge_two_school_inquiries(
                working_target, src, now_iso, actor_name=actor_name
            )
            working_target.update(t_set)
            combined_set.update(t_set)
            combined_activities.extend(act_entries)
            if src.get("id"):
                archived_sources.append((src["id"], src_archive))
                archived_ids.add(src["id"])

        consolidated_by_id[working_target["id"]] = working_target
        merge_plans.append({
            "target_id": working_target["id"],
            "set_fields": combined_set,
            "activity_entries": combined_activities,
            "archived_sources": archived_sources,
            "merged_doc": working_target,
        })

    out_docs: List[Dict[str, Any]] = []
    for d in docs:
        did = d.get("id")
        if did and did in archived_ids:
            continue
        if did and did in consolidated_by_id:
            out_docs.append(consolidated_by_id[did])
        else:
            out_docs.append(d)

    return out_docs, merge_plans
