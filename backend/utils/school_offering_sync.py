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
    "new": 2,
    "lost_customer": 1,
    "lost_lead": 1,
    "lost": 1,
}


def normalize_phone_key(phone: Any) -> str:
    """Return canonical last-10 digits (or >=7 digits) for phone matching."""
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) >= 10:
        return digits[-10:]
    return digits if len(digits) >= 7 else ""


def normalize_school_name(name: Any) -> str:
    """Lowercase, strip punctuation & collapse whitespace for school name comparison."""
    text = str(name or "").strip().lower()
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _locations_compatible(loc_a: Any, loc_b: Any) -> bool:
    a = normalize_school_name(loc_a)
    b = normalize_school_name(loc_b)
    if not a or not b:
        return True
    if a == b or a in b or b in a:
        return True
    city_aliases = ({"bangalore", "bengaluru"}, {"bombay", "mumbai"}, {"madras", "chennai"}, {"calcutta", "kolkata"}, {"poona", "pune"}, {"gurgaon", "gurugram"})
    for group in city_aliases:
        if any(g in a for g in group) and any(g in b for g in group):
            return True
    return False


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
    if pa and pb and pa == pb:
        return True

    na = normalize_school_name(a.get("school_name"))
    nb = normalize_school_name(b.get("school_name"))
    if na and nb and na == nb and _locations_compatible(a.get("location"), b.get("location")):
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
        "quoted_price": quoted_price,
        "notes": str(notes or "").strip(),
        "requested_at": requested_at,
        "is_upsell": bool(is_upsell),
    }


def _ensure_initial_offering_requests(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Return doc's offering_requests list, backfilling original offerings if empty."""
    existing = [dict(r) for r in (doc.get("offering_requests") or []) if isinstance(r, dict)]
    if existing:
        return existing
    orig_sel = merge_unique_strings(doc.get("selected_offerings") or [])
    orig_sup = merge_unique_strings(doc.get("support_needed") or [])
    orig_prog = merge_unique_strings(doc.get("programs_interested") or [])
    if orig_sel or orig_sup or orig_prog:
        created = doc.get("created_at")
        created_iso = created.isoformat() if hasattr(created, "isoformat") else str(created or "")
        return [
            build_offering_request_entry(
                offerings=orig_sel,
                support_needed=orig_sup,
                programs_interested=orig_prog,
                source=doc.get("source") or "website",
                contact_name=doc.get("contact_name") or "",
                phone=doc.get("phone") or "",
                stage=doc.get("status") or "new",
                notes=doc.get("notes") or "",
                quoted_price=doc.get("quoted_price"),
                requested_at=created_iso,
                is_upsell=bool(doc.get("is_upsell")),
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
    requests_log.append(
        build_offering_request_entry(
            offerings=inc_sel,
            support_needed=inc_sup,
            programs_interested=inc_prog,
            source=incoming.get("source") or existing.get("source") or "website",
            contact_name=incoming.get("contact_name") or existing.get("contact_name") or "",
            phone=incoming.get("phone") or existing.get("phone") or "",
            stage=existing.get("status") or "new",
            notes=incoming.get("notes") or "",
            quoted_price=incoming.get("quoted_price"),
            requested_at=now_iso,
            is_upsell=True,
        )
    )

    summary_text = ", ".join(summary_labels) if summary_labels else "Additional Inquiry"
    log_msg = f"New offering selected (combined on stage '{existing.get('status', 'new')}'): {summary_text}"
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
        "last_offering_added_at": now_iso,
        "updated_at": now_iso,
        "comments": existing_comments,
        "notes": combined_notes,
        "school_contacts": _merge_school_contacts(existing.get("school_contacts"), incoming),
    }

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
    for sr in source_reqs:
        if sr.get("id") and sr["id"] in existing_req_ids:
            continue
        target_reqs.append(sr)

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

    target_set: Dict[str, Any] = {
        "selected_offerings": merged_sel,
        "support_needed": merged_sup,
        "programs_interested": merged_prog,
        "offering_requests": target_reqs,
        "last_offering_added_at": now_iso,
        "documents": docs,
        "comments": comments,
        "notes": combined_notes,
        "school_contacts": _merge_school_contacts(target.get("school_contacts"), source),
        "updated_at": now_iso,
    }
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
        "status": "archived",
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
    """Choose the primary record to keep when auto-combining same-stage duplicates."""
    if not group:
        return None

    def _score(doc: Dict[str, Any]):
        updated = doc.get("updated_at")
        created = doc.get("created_at")
        updated_s = updated.isoformat() if hasattr(updated, "isoformat") else str(updated or "")
        created_s = created.isoformat() if hasattr(created, "isoformat") else str(created or "")
        return (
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
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Scan inquiry docs and automatically combine same-school duplicates on the SAME stage.
    Returns `(consolidated_docs, merge_plans)` where each entry in `merge_plans` contains:
      - `target_id`
      - `set_fields`
      - `activity_entries`
      - `archived_sources`: list of `(source_id, source_archive_dict)`
      - `merged_doc`: the combined document dict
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
        if st_i == "archived" or di.get("merged_into"):
            visited[i] = True
            continue

        # Connected component of same-school docs sharing the same stage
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
                if stage_group_key(dj.get("status")) != st_i:
                    continue
                if dj.get("merged_into"):
                    visited[j] = True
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
