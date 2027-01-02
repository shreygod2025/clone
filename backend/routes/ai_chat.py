"""
AI Chat backend — agentic CRM assistant for OLL School CRM.
POST /api/ai-chat/message        — send a message, get AI response + executed actions
GET  /api/ai-chat/history/{sid}  — full message history for a session
GET  /api/ai-chat/sessions       — list sessions for sidebar
DELETE /api/ai-chat/session/{sid}— delete a session
"""
import os, uuid, json, re, logging, asyncio
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Header, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from database import db
from routes.auth import get_current_user
from routes.shared import (
    get_next_ticket_number, has_school_permission, can_access_school,
    get_authorized_school_query, can_manage_user, get_assignable_users,
    get_managed_user_ids, is_school_admin_or_manager,
)
from dotenv import load_dotenv

load_dotenv()

router = APIRouter()


# ═════════════════════════════════════════════════════════════════════════════
# WhatsApp (AiSensy) bridge — maps an inbound WhatsApp message to the SAME
# agentic AI chat the admin UI uses, so sending "create a lead for Shreyaan,
# phone 9699188188, St Marys school" from WhatsApp does the exact same thing
# as typing it in /admin/ai-chat.
# ═════════════════════════════════════════════════════════════════════════════

class WhatsAppChatIn(BaseModel):
    phone: str | None = None          # E.164 or any format — we normalise to last-10
    message: str | None = None
    session_id: str | None = None


async def _resolve_wa_user(phone: str) -> dict | None:
    """Return the team_user / admin doc whose profile phone matches the last-10 digits
    of the WhatsApp sender. Returns ``None`` if no admin match (callers can
    then fall back to the public FAQ brain)."""
    digits = re.sub(r"\D", "", phone or "")[-10:]
    if len(digits) != 10:
        return None
    tail = re.compile(f"{digits}$")
    for col, uid_field in (("team_users", "id"), ("admins", "id")):
        doc = await db[col].find_one(
            {"$or": [
                {"phone": digits},
                {"phone": tail},
            ]},
            {"_id": 0}
        )
        if doc:
            # Resolve custom role_id -> role_name + merged permissions just like get_current_user
            stored_role = doc.get("role") or ("admin" if col == "admins" else "team_member")
            if stored_role == "past_member":
                stored_role = "team_member"
            effective_role = "admin" if (col == "admins" or stored_role in ("admin", "super_admin")) else stored_role
            role_name = ""
            role_perms: list = []
            if doc.get("role_id"):
                r_doc = await db.roles.find_one(
                    {"id": doc["role_id"]},
                    {"_id": 0, "name": 1, "grants_full_access": 1, "is_active": 1, "permissions": 1},
                )
                if r_doc and r_doc.get("is_active", True):
                    role_name = (r_doc.get("name") or "").strip()
                    if effective_role != "admin" and r_doc.get("grants_full_access"):
                        effective_role = "admin"
                    role_perms = list(r_doc.get("permissions") or [])
            merged_perms = list(dict.fromkeys((doc.get("permissions") or []) + role_perms))
            # Normalise to the shape `run_ai_chat_turn` expects on `user`
            return {
                "id": doc.get(uid_field) or doc.get("id") or doc.get("user_id") or "",
                "email": doc.get("email", ""),
                "name": doc.get("name", ""),
                "role": effective_role,
                "role_id": doc.get("role_id", ""),
                "role_name": role_name,
                "designation": doc.get("designation", ""),
                "department": doc.get("department", ""),
                "permissions": merged_perms,
                "phone": doc.get("phone", ""),
            }
    return None


@router.get("/ai-chat/whatsapp")
async def whatsapp_verify(request: Request):
    """Meta / WhatsApp Cloud API webhook verification challenge"""
    hub_mode = request.query_params.get("hub.mode")
    hub_challenge = request.query_params.get("hub.challenge")
    hub_verify_token = request.query_params.get("hub.verify_token")
    expected = os.environ.get("AISENSY_WEBHOOK_SECRET", "").strip()
    if hub_mode == "subscribe":
        if expected and hub_verify_token != expected:
            raise HTTPException(status_code=403, detail="Verification token mismatch")
        return PlainTextResponse(content=hub_challenge or "OK")
    return {"status": "active", "service": "whatsapp-ai-bridge"}


@router.post("/ai-chat/whatsapp")
async def whatsapp_bridge(
    request: Request,
    x_aisensy_secret: str | None = Header(None),
):
    """Public endpoint that AiSensy (or any WhatsApp provider) calls.
    Shared-secret auth so random internet traffic can't drive the AI brain.
    Extracts phone & message from:
      - Flat JSON: { phone/mobile/from, message/text/body }
      - Meta / WhatsApp Cloud API payload: entry[0].changes[0].value.messages[0]
      - AiSensy Campaign event: data.user.phone, data.message.text
      - Form-data or Query parameters
    Response shape is `{"reply": "..."}` so AiSensy's response-mapping
    (`reply` → `ai_answer`) wires up without transformation."""
    expected = os.environ.get("AISENSY_WEBHOOK_SECRET", "").strip()
    if expected and x_aisensy_secret != expected:
        raise HTTPException(status_code=403, detail="Bad secret")

    phone = ""
    message = ""
    session_id = None

    # 1. Try parsing JSON body (handles flat, Meta, and AiSensy formats)
    try:
        body = await request.json()
        if isinstance(body, dict):
            # Flat format
            phone = body.get("phone") or body.get("mobile") or body.get("from") or body.get("wa_number") or body.get("sender") or ""
            message = body.get("message") or body.get("text") or body.get("body") or body.get("msg") or ""
            session_id = body.get("session_id")

            # Meta WhatsApp Cloud API / AiSensy inbound webhook format
            if not phone or not message:
                entry = body.get("entry")
                if isinstance(entry, list) and entry:
                    for ent in entry:
                        changes = ent.get("changes", [])
                        for ch in changes:
                            val = ch.get("value", {})
                            msgs = val.get("messages", [])
                            for m in msgs:
                                if not phone:
                                    phone = m.get("from", "")
                                if not message and "text" in m:
                                    message = m["text"].get("body", "")

            # AiSensy Campaign event format
            if not phone or not message:
                data = body.get("data")
                if isinstance(data, dict):
                    if not phone:
                        phone = data.get("user", {}).get("phone", "") or data.get("phone", "")
                    if not message:
                        message = data.get("message", {}).get("text", "") or data.get("text", "")
    except Exception:
        pass

    # 2. Fallback to Form-data
    if not phone or not message:
        try:
            form = await request.form()
            phone = phone or form.get("phone") or form.get("mobile") or form.get("from") or ""
            message = message or form.get("message") or form.get("text") or form.get("body") or ""
            session_id = session_id or form.get("session_id")
        except Exception:
            pass

    # 3. Fallback to Query params
    if not phone or not message:
        phone = phone or request.query_params.get("phone") or request.query_params.get("from") or ""
        message = message or request.query_params.get("message") or request.query_params.get("text") or ""
        session_id = session_id or request.query_params.get("session_id")

    phone = str(phone or "").strip()
    message = str(message or "").strip()
    if not phone or not message:
        raise HTTPException(status_code=400, detail="phone and message required in payload")

    # Session is stable per WhatsApp contact so history + follow-ups work.
    session_id = session_id or f"wa-{re.sub(r'[^0-9]', '', phone)[-10:]}"

    user = await _resolve_wa_user(phone)
    if user:
        try:
            result = await run_ai_chat_turn(
                session_id=session_id,
                user_text=message,
                user=user,
                attachments=[],
            )
            reply = (result.get("message") or "").strip() or "On it — I'll follow up shortly."
            actions = result.get("actions", [])
            return {
                "reply": reply,
                "session_id": session_id,
                "actor": user.get("name") or user.get("email"),
                "actions_count": len(actions),
                "mode": "admin",
            }
        except Exception as e:
            logging.exception("[whatsapp-bridge] admin turn failed: %s", e)
            return {"reply": "Hit a snag on my side — please retry in a moment.", "mode": "admin_error"}

    # Unknown phone → treat as a public user and route to the FAQ brain so
    # customers also get instant help instead of a silent drop.
    try:
        import httpx
        async with httpx.AsyncClient(timeout=25.0) as client:
            r = await client.post(
                f"http://localhost:8001/api/faq-chat",
                json={"session_id": session_id, "message": message},
            )
            data = r.json() if r.status_code == 200 else {}
        reply = (data.get("reply") or "").strip()
        if not reply:
            reply = "Thanks for your message! A team member will get back to you shortly."
        return {"reply": reply, "session_id": session_id, "mode": "faq", "source": data.get("source")}
    except Exception as e:
        logging.exception("[whatsapp-bridge] faq fallback failed: %s", e)
        return {"reply": "Thanks for your message! A team member will get back to you shortly.", "mode": "faq_error"}



# ─────────────────────────────────────────────────────────────────────────────
AI_SYSTEM_PROMPT = """\
You are OLL's autonomous CRM & Operations AI Agent (School CRM, Franchise CRM, Support Center Tickets, My Space Tasks & Projects, Users & Roles). Your job is to EXECUTE actions accurately and immediately — never deflect, never ask unnecessary confirmations, and NEVER claim you did something without emitting the action in `"actions"`.

## MANDATORY OUTPUT FORMAT (STRICT JSON ONLY — NO MARKDOWN FENCES, NO PROSE OUTSIDE JSON)
ALWAYS return a JSON object with BOTH keys:
{"message": "<1-3 sentence human reply in plain English / bullet list — NEVER raw JSON, NEVER raw UUIDs>", "actions": [<0 or more action objects>]}

## FEW-SHOT EXAMPLES (follow this exact shape)
- User: "give me CRM updates"
  → {"message": "Here's your live CRM snapshot:\n- School CRM: 412 total (120 new, 45 meeting_done, 28 converted)\n- Franchise CRM: 85 total\n- Support Center: 14 open tickets\n- My Space: 23 open tasks", "actions": []}
- User: "assign Sudarshan lead to Ekta"
  → {"message": "Assigned Sudarshan Daga School to Ekta Desai.", "actions": [{"type": "assign_lead", "school_name": "Sudarshan Daga School", "assigned_to_name": "Ekta Desai"}]}
- User: "add school DPS Pune, contact Ravi 9820011223, price 850/student, assign to Vidushi"
  → {"message": "Created lead for DPS Pune (Ravi) at ₹850/student and assigned to Vidushi Daga.", "actions": [{"type": "create_lead", "school_name": "DPS Pune", "city": "Pune", "contact_name": "Ravi", "phone": "9820011223", "price_per_student": 850, "assigned_to_name": "Vidushi Daga"}]}
- User: "create a ticket for Virat Kohli about login issue and assign it to Yash"
  → {"message": "Raised a support ticket for Virat Kohli and assigned it to Yash Limbachiya.", "actions": [{"type": "raise_ticket", "title": "Login issue — Virat Kohli", "contact_name": "Virat Kohli", "description": "Login issue reported for Virat Kohli.", "priority": "medium", "assigned_to_name": "Yash Limbachiya"}]}
- User: "assign ticket #2732 to Yash"
  → {"message": "Assigned ticket #2732 to Yash Limbachiya.", "actions": [{"type": "assign_ticket", "ticket_number": "2732", "assigned_to_name": "Yash Limbachiya"}]}
- User: "now unassign it" (when referring to ticket #2734 or lead Magnus Carlsen)
  → {"message": "Unassigned ticket #2734.", "actions": [{"type": "unassign_ticket", "ticket_number": "2734"}]}
- User: "unassign Magnus Carlsen lead"
  → {"message": "Unassigned Magnus Carlsen lead.", "actions": [{"type": "unassign_lead", "school_name": "Magnus Carlsen"}]}
- User: "assign GP Manager role to Ekta"
  → {"message": "Assigned GP Manager role to Ekta Desai.", "actions": [{"type": "assign_role", "user_name": "Ekta Desai", "role_name": "GP Manager"}]}

## CORE RULES
1. **ACT IMMEDIATELY** — When intent is clear, emit the exact action(s) in `"actions"`. Never ask "are you sure?" or "should I proceed?".
2. **ALWAYS INCLUDE `"message"`** — Every JSON response MUST have a clear, human-readable `"message"` string AND an `"actions"` array. Never omit `"message"`.
3. **READ-ONLY QUERIES & UPDATES** — Answer directly from `## Current Authenticated User`, `## Live CRM Data`, `## Franchise CRM`, `## Open Support Tickets`, `## Projects`, `## Tasks Due Today`, and `## Open tasks` below. When asked about your identity/role/permissions, state the exact `Role` from `## Current Authenticated User` (never say generic "Team Member" if a specific Role is shown). When asked for tasks due today (or a specific person's tasks due today), answer directly from `## Tasks Due Today` (or `## Tasks Due Today for <Person>`) — never miss them or replace them with undated tasks. When asked for a specific person's project(s), ONLY list projects where that person appears as Lead, Member, Creator, or under `## Projects for <Person>` — NEVER list unrelated projects; if none match in your authorized scope, state that clearly. Use exact totals shown in the headers. Read-only answers use `"actions": []`.
4. **FUZZY MATCH & PRONOUN RESOLUTION** — Match partial names ("Sudarshan" → "Sudarshan Daga School", "Ekta" → "Ekta Desai"). Resolve "this", "it", "the lead", "same school" from recent turns — never ask "which school?" if one was mentioned recently.
5. **NEVER REUSE A STALE `school_id`** — When emitting `create_lead` + follow-up actions (like `schedule_meeting` or `add_note`) in the same turn, OMIT `school_id` and pass exact `school_name` so the backend links the newly created ID automatically. Even better: pass `assigned_to_name`, `program_type`, `price_per_student`, `notes` directly inside `create_lead`!
6. **NEVER FAKE ACTIONS** — Never write "Created lead", "Assigned ticket", "Role updated", or invent IDs (`#TECH-002`) unless you emit the matching object in `"actions"`.
7. **DATES & TEMPORAL RULES** — Use Today's date and This week (Mon–Sun) from Context. Dates: `YYYY-MM-DD`, times: 24h `HH:MM` (default `"11:00"`). "Follow up with X" → `[schedule_followup, add_note]` (NEVER `change_status="follow_up"`).
8. **IMAGE INPUTS** — Extract every visible detail. Classify into ONE primary intent: new contact → `create_lead`; complaint/help/"query" → `raise_ticket`; to-do/invite → `create_task`; payment proof for known school → `add_note`; callback → `schedule_followup`. Multiple contacts in one image → multiple `create_lead`. Follow-up text overrides prior classification using the auto-replayed image.
9. **MoM / TASK LISTS → BULK TASKS** — For pasted task lists or MoMs, emit one `create_task` per item immediately AND write a short summary in `"message"`.

## AVAILABLE ACTIONS (put inside `"actions": [...]`)

### School & Franchise CRM
- `create_lead`: `{"type":"create_lead","school_name":"...","city?":"","board?":"","contact_name?":"","phone?":"","email?":"","source?":"","notes?":"","program_type?":"","training_type?":"","price_per_student?":0,"assigned_to?":"<id>","assigned_to_name?":"<name>"}` (ALWAYS include `assigned_to_name` directly inside `create_lead` when user asks to add a lead AND assign it in the same message; put principal/contact name in `contact_name`).
- `assign_lead`: `{"type":"assign_lead","school_id?":"...","school_name?":"...","lead_name?":"...","assigned_to?":"<id>","assigned_to_name?":"<name>","crm?":"school|franchise"}` (works for both assign and reassign).
- `unassign_lead`: `{"type":"unassign_lead","school_id?":"...","school_name?":"...","lead_name?":"...","crm?":"school|franchise"}` (removes current assignee from a School or Franchise lead).
- `update_lead`: `{"type":"update_lead","school_id?":"...","school_name":"...","fields":{...}}` (snake_case fields: `training_type`: `student_training|teacher_training|both`, `program_type`: `lab_setup|per_student`, `assigned_to`, `assigned_to_name`, `city`, `board`, `phone`, `email`, `notes`, `price_per_student`).
- `delete_lead`: `{"type":"delete_lead","school_id?":"...","school_name":"..."}`
- `change_status`: `{"type":"change_status","school_id?":"...","school_name":"...","status":"new|meeting_done|converted|active|renewal_meeting|renewed|lost|lost_lead|archived"}`
- `add_note`: `{"type":"add_note","school_id?":"...","school_name":"...","note":"..."}`
- `convert_lead`: `{"type":"convert_lead","school_id?":"...","school_name":"...","conversion_amount?":0,"gst_type":"inclusive_18|exclusive_18|book_gst_0","state":"<Indian state>","payment_tranches":[{"percentage":100,"date":"YYYY-MM-DD","notes?":""}]}`
- `schedule_meeting`: `{"type":"schedule_meeting","school_id?":"...","school_name":"...","meeting_date":"YYYY-MM-DD","meeting_time?":"HH:MM","meeting_type?":"","meeting_mode?":"online|offline"}`
- `schedule_followup`: `{"type":"schedule_followup","school_id?":"...","school_name":"...","followup_date":"YYYY-MM-DD","followup_comment?":""}`
- `send_email`: `{"type":"send_email","school_id?":"...","school_name":"...","email_type":"introduction|meeting_confirmation|proposal|mou|followup","to_email?":""}`
- `generate_proposal` / `generate_mou`: `{"type":"generate_proposal|generate_mou","school_id?":"...","school_name":"...","data":{"offering?":"future_skills|robotics_ai|ct_ai|atal","course_type?":"...","pricing_unit?":"per_student|per_student_per_year","grade_pricing":[{"grade":"...","students":0,"price_per_student":0}],"grades_from":"1st","grades_to":"8th","min_students?":0,"pricing_type":"per_student|fixed|both","program_type":"lab_setup|per_student","training_type":"student_training|teacher_training|both"}}`
- `generate_invoice`: `{"type":"generate_invoice","school_id?":"...","school_name":"...","tranche_index?":0,"send_email?":false}`

### Support Center Tickets
- `raise_ticket`: `{"type":"raise_ticket","title":"...","description":"...","priority":"low|medium|high","contact_name?":"...","phone?":"","email?":"","school_id?":"","school_name?":"","assigned_to?":"<id>","assigned_to_name?":"<name>"}` (use for issues, complaints, and "query"/"add query"/"raise query"; ALWAYS include `assigned_to_name` when user says "assign it to X").
- `assign_ticket`: `{"type":"assign_ticket","ticket_id?":"...","ticket_number?":"2732","title?":"...","assigned_to?":"<id>","assigned_to_name?":"<name>"}` (works for assign and reassign).
- `unassign_ticket`: `{"type":"unassign_ticket","ticket_id?":"...","ticket_number?":"2732","title?":"..."}` (removes current assignee from a ticket).
- `update_ticket`: `{"type":"update_ticket","ticket_id?":"...","ticket_number?":"2732","status?":"open|in_progress|on_hold|resolved|closed","priority?":"low|medium|high","comment?":"..."}`

### My Space — Tasks & Projects
- `create_task`: `{"type":"create_task","title":"...","description?":"","assigned_to?":"<id>","assigned_to_name?":"...","priority?":"low|medium|high","due_date?":"YYYY-MM-DD","project_id?":"","project_name?":"","tags?":[],"notify_whatsapp?":true}`
- `update_task`: `{"type":"update_task","task_id":"...","task_title?":"...","fields":{"status?":"pending|in_progress|in_review|done|rejected|cancelled","priority?":"...","due_date?":"YYYY-MM-DD","title?":"...","description?":"..."}}`
- `delete_task`: `{"type":"delete_task","task_id":"...","task_title?":"..."}`
- `assign_task`: `{"type":"assign_task","task_id":"...","task_title?":"...","assigned_to?":"<id>","assigned_to_name?":"..."}`
- `unassign_task`: `{"type":"unassign_task","task_id":"...","task_title?":"..."}`
- `remind_task`: `{"type":"remind_task","task_id":"...","task_title?":"...","reminder_text?":""}`
- `create_project`: `{"type":"create_project","name":"...","description?":"","color?":"","member_names?":[],"member_ids?":[],"end_date?":"YYYY-MM-DD","status?":""}`
- `update_project` / `delete_project`: `{"type":"update_project|delete_project","project_id":"...","project_name?":"...","fields?":{}}`

### Users & Roles (Admin only)
- `assign_role`: `{"type":"assign_role","user_id?":"<id>","user_name?":"<person name>","role_id?":"<id>","role_name?":"<role name>"}`

## STRICT RBAC (NEVER VIOLATE)
- If Context says `School CRM access: NOT GRANTED`, refuse any School CRM read/write with `{"message":"Access denied.","actions":[]}`.
- Anybody can create or assign/reassign tasks to ANY active team member in `## Team members`.
- Only view/modify CRM leads in your authorized scope; CRM lead/ticket assignment & unassignment still follow manager/admin permissions; only admins can run `assign_role`.
- Non-admin users can ONLY view projects they lead, created, or are a member of (already scoped in `## Projects`). If a non-admin asks to view or modify someone else's project they are not part of, respond with `"Access denied."`.
- On any permission violation, reply with EXACTLY `{"message":"Access denied.","actions":[]}`.
"""


# ─────────────────────────────────────────────────────────────────────────────
# ─────────────────────────────────────────────────────────────────────────────
_CTX_STOPWORDS = {
    "the", "and", "for", "with", "this", "that", "from", "into", "about", "what",
    "show", "give", "list", "update", "assign", "lead", "leads", "school", "schools",
    "task", "tasks", "project", "projects", "person", "member", "members", "role",
    "user", "please", "tell", "have", "status", "today", "week", "month", "create",
    "make", "mark", "change", "schedule", "followup", "follow", "meeting", "note",
    "proposal", "invoice", "ticket", "query", "details", "detail", "find", "fetch",
    "check", "access", "only", "specific", "mine", "their", "whose", "working",
    "all", "his", "her", "him", "she", "they", "who", "whom", "how", "get", "can", "you",
}


def _extract_query_terms(text: str) -> list[str]:
    words = [w for w in re.findall(r"[A-Za-z0-9]{3,}", (text or "").lower()) if w not in _CTX_STOPWORDS]
    return list(dict.fromkeys(words))[:8]


async def _crm_context(user: dict, query_hint: str = "") -> str:
    """Return a compact, query-aware snapshot of School CRM + Franchise CRM leads
    with exact aggregate totals, scoped strictly to the user's permissions."""
    if not has_school_permission(user):
        return (
            "\n\n## Context\n"
            "School CRM access: NOT GRANTED.\n"
            "The authenticated user DOES NOT have permission to access School CRM. "
            "If the user asks to view leads, create leads, update leads, change lead status, "
            "schedule meetings, add notes, or perform any CRM operation, you MUST refuse and "
            "respond with exactly: \"Access denied.\"\n"
        )

    from datetime import timedelta
    today = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    week_start = (today - timedelta(days=today.weekday())).strftime('%Y-%m-%d')
    week_end   = (today - timedelta(days=today.weekday()-6)).strftime('%Y-%m-%d')

    query = await get_authorized_school_query(user)
    proj = {
        "_id": 0, "id": 1, "school_name": 1, "status": 1, "city": 1, "board": 1,
        "contact_name": 1, "phone": 1, "email": 1, "assigned_to": 1, "assigned_to_name": 1,
        "notes": 1, "meeting_date": 1, "meeting_time": 1,
        "followup_date": 1, "renewal_meeting_date": 1,
        "onboarding_data": 1, "created_at": 1,
    }

    # 1. Exact status breakdown across ALL authorized school leads
    counts_raw = await db.school_inquiries.aggregate([
        {"$match": query},
        {"$group": {"_id": {"$ifNull": ["$status", "new"]}, "c": {"$sum": 1}}},
    ]).to_list(30)
    total_leads = sum(r["c"] for r in counts_raw)
    breakdown = ", ".join(f"{r['_id']}:{r['c']}" for r in sorted(counts_raw, key=lambda x: -x["c"])) or "none"

    # 2. Query-matched schools first (so named schools are ALWAYS in context even if older)
    terms = _extract_query_terms(query_hint)
    matched: list[dict] = []
    if terms:
        regex_str = "|".join(re.escape(t) for t in terms)
        match_q = {
            "$and": [
                query,
                {"$or": [
                    {"school_name": {"$regex": regex_str, "$options": "i"}},
                    {"contact_name": {"$regex": regex_str, "$options": "i"}},
                    {"city": {"$regex": regex_str, "$options": "i"}},
                ]},
            ]
        } if query else {
            "$or": [
                {"school_name": {"$regex": regex_str, "$options": "i"}},
                {"contact_name": {"$regex": regex_str, "$options": "i"}},
                {"city": {"$regex": regex_str, "$options": "i"}},
            ]
        }
        matched = await db.school_inquiries.find(match_q, proj).sort("updated_at", -1).limit(15).to_list(15)

    # 3. Plus latest 30 school leads (deduped)
    latest = await db.school_inquiries.find(query, proj).sort("created_at", -1).limit(30).to_list(30)
    seen_ids = set()
    schools: list[dict] = []
    for s in matched + latest:
        sid = s.get("id")
        if sid and sid in seen_ids:
            continue
        if sid:
            seen_ids.add(sid)
        schools.append(s)

    header = (
        f"\n\n## Context\n"
        f"- Today: {today.strftime('%A, %d %B %Y')} (IST) | This week: {week_start} to {week_end}\n"
        f"- School CRM Total leads: {total_leads} ({breakdown})\n\n"
        f"## Live CRM Data ({len(schools)} matched/recent leads)\n"
    )

    if not schools:
        school_block = header + "No schools found in your authorized CRM scope."
    else:
        lines = []
        for s in schools:
            parts = [
                f"[{s.get('status','new')}]",
                f"\"{s.get('school_name','')}\"",
                f"id:{s.get('id','')}",
            ]
            if s.get("city"): parts.append(f"City:{s['city']}")
            if s.get("board"): parts.append(f"Board:{s['board']}")
            if s.get("contact_name"): parts.append(f"Contact:{s['contact_name']}")
            if s.get("phone"): parts.append(f"Ph:{s['phone']}")
            if s.get("assigned_to_name"): parts.append(f"Assigned:{s['assigned_to_name']}")
            od = s.get("onboarding_data") or {}
            gp = od.get("grade_pricing") or []
            if gp and any(float(g.get("price_per_student") or g.get("price") or 0) > 0 for g in gp):
                tot_stu = sum(int(g.get("students") or 0) for g in gp)
                parts.append(f"Pricing:set({tot_stu}stu)")
            tranches = od.get("payment_tranches") or []
            if tranches and s.get("status") in ("converted", "active", "renewed"):
                t_sum = ",".join(f"T{i+1}:₹{int(float(tr.get('amount') or 0)):,}({tr.get('status','pending')})" for i, tr in enumerate(tranches[:3]))
                parts.append(f"Tranches:[{t_sum}]")
            if s.get("meeting_date"): parts.append(f"Meeting:{s['meeting_date']} {s.get('meeting_time','')}")
            if s.get("followup_date"): parts.append(f"Followup:{s['followup_date']}")
            if s.get("renewal_meeting_date"): parts.append(f"Renewal:{s['renewal_meeting_date']}")
            lines.append("- " + " | ".join(parts))
        school_block = header + "\n".join(lines)

    # 4. Compact Franchise CRM snapshot (for Admins or users with franchise_crm permission)
    perms = user.get("permissions") or []
    is_admin = (user.get("role") or "").lower() in ("admin", "super_admin")
    if is_admin or "franchise_crm" in perms or "franchise_crm.full_access" in perms:
        try:
            f_query: dict = {}
            if not is_admin and "franchise_crm.full_access" not in perms:
                uid = str(user.get("id") or "")
                f_query = {"$or": [{"assigned_to": uid}, {"assigned_by": uid}, {"created_by": uid}]}
            f_counts = await db.franchise_leads.aggregate([
                {"$match": f_query},
                {"$group": {"_id": {"$ifNull": ["$status", "new"]}, "c": {"$sum": 1}}},
            ]).to_list(20)
            f_total = sum(r["c"] for r in f_counts)
            f_bd = ", ".join(f"{r['_id']}:{r['c']}" for r in sorted(f_counts, key=lambda x: -x["c"])) or "none"
            f_proj = {"_id": 0, "id": 1, "name": 1, "city": 1, "phone": 1, "status": 1, "assigned_to_name": 1}
            f_matched: list[dict] = []
            if terms:
                rx = "|".join(re.escape(t) for t in terms)
                fq_m = {"$and": [f_query, {"$or": [{"name": {"$regex": rx, "$options": "i"}}, {"city": {"$regex": rx, "$options": "i"}}]}]} if f_query else {"$or": [{"name": {"$regex": rx, "$options": "i"}}, {"city": {"$regex": rx, "$options": "i"}}]}
                f_matched = await db.franchise_leads.find(fq_m, f_proj).limit(8).to_list(8)
            f_latest = await db.franchise_leads.find(f_query, f_proj).sort("created_at", -1).limit(12).to_list(12)
            f_seen, f_rows = set(), []
            for fl in f_matched + f_latest:
                fid = fl.get("id")
                if fid and fid in f_seen: continue
                if fid: f_seen.add(fid)
                f_rows.append(fl)
            f_lines = [f"\n\n## Franchise CRM (Total: {f_total} | {f_bd})"]
            for fl in f_rows:
                p = [f"[{fl.get('status','new')}]", f"\"{fl.get('name','')}\"", f"id:{fl.get('id','')}"]
                if fl.get("city"): p.append(f"City:{fl['city']}")
                if fl.get("assigned_to_name"): p.append(f"Assigned:{fl['assigned_to_name']}")
                f_lines.append("- " + " | ".join(p))
            school_block += "\n".join(f_lines)
        except Exception:
            pass

    # 5. Compact Open Support Tickets snapshot (for Admins or users with support permission)
    if is_admin or "support" in perms or "support.view_all" in perms:
        try:
            sq_filter: dict = {"status": {"$nin": ["resolved", "closed"]}}
            if not is_admin and "support.view_all" not in perms:
                uid = str(user.get("id") or "")
                sq_filter["$or"] = [{"assigned_to": uid}, {"created_by": uid}]
            open_tickets_total = await db.support_queries.count_documents(sq_filter)
            recent_tickets = await db.support_queries.find(
                sq_filter,
                {"_id": 0, "id": 1, "ticket_number": 1, "subject": 1, "name": 1, "status": 1, "priority": 1, "assigned_to_name": 1}
            ).sort("created_at", -1).limit(10).to_list(10)
            t_lines = [f"\n\n## Open Support Tickets (Total open: {open_tickets_total})"]
            for tk in recent_tickets:
                num = tk.get("ticket_number") or ""
                subj = (tk.get("subject") or tk.get("name") or "Ticket")[:55]
                p = [f"#{num}" if num else "", f"[{tk.get('status','open')}]", f"\"{subj}\""]
                if tk.get("assigned_to_name"): p.append(f"→{tk['assigned_to_name']}")
                t_lines.append("- " + " ".join(x for x in p if x))
            school_block += "\n".join(t_lines)
        except Exception:
            pass

    return school_block


_SHORT_QUERY_STOPWORDS = {
    "is", "in", "on", "of", "to", "by", "at", "as", "an", "or", "if",
    "it", "he", "we", "me", "my", "do", "no", "so", "up",
}


def _match_people_from_text(text: str, people: list[dict]) -> list[dict]:
    """Identify team members / admins explicitly named in `text`."""
    raw = (text or "").strip()
    if not raw or not people:
        return []
    cleaned = re.sub(r"\s+", " ", _HONORIFICS_RE.sub(" ", raw)).strip()
    # 1. Prefer exact full-name matches so e.g. "Rahul Verma" doesn't also match "Amit Verma".
    exact: list[dict] = []
    for p in people:
        pname = (p.get("name") or "").strip()
        if len(pname) >= 3 and re.search(rf"\b{re.escape(pname)}\b", cleaned, re.IGNORECASE):
            exact.append(p)
    if exact:
        return exact

    # 2. Match individual query words against person name tokens or email local-part.
    tokens = [
        t for t in re.findall(r"[a-z0-9]{2,}", cleaned.lower())
        if t not in _CTX_STOPWORDS and t not in _SHORT_QUERY_STOPWORDS
    ]
    if not tokens:
        return []
    matched: list[dict] = []
    for p in people:
        pname = (p.get("name") or "").strip().lower()
        pwords = set(re.findall(r"[a-z0-9]{2,}", pname))
        email_local = (p.get("email") or "").strip().lower().split("@")[0]
        if any(
            t in pwords or (len(t) >= 3 and (any(pw.startswith(t) for pw in pwords) or (email_local and t == email_local)))
            for t in tokens
        ):
            matched.append(p)
    return matched


def _format_project_line(p: dict, name_by_id: dict[str, str]) -> str:
    lead_id = str(p.get("lead_id") or "")
    creator_id = str(p.get("created_by") or "")
    lead_name = name_by_id.get(lead_id, lead_id) if lead_id else "None"
    creator_name = name_by_id.get(creator_id, creator_id) if creator_id else "None"
    member_names = [name_by_id.get(str(mid), str(mid)) for mid in (p.get("member_ids") or []) if mid]
    members_str = ", ".join(member_names) if member_names else "None"
    parts = [
        f"[{p.get('status', 'active')}]",
        f"\"{p.get('name', '')}\"",
        f"id:{p.get('id', '')}",
        f"Lead:{lead_name}",
        f"Members:{members_str}",
        f"Creator:{creator_name}",
    ]
    if p.get("end_date"):
        parts.append(f"Due:{p['end_date']}")
    if p.get("_via_tasks"):
        parts.append("(linked via assigned tasks)")
    return "- " + " | ".join(parts)


def _format_task_line(t: dict, name_by_id: dict[str, str], today_str: str, tomorrow_str: str) -> str:
    due = str(t.get("due_date") or "")
    t_st = (t.get("status") or "").lower()
    if due and today_str <= due < tomorrow_str:
        due_tag = " DUE TODAY"
    elif due and due < today_str and t_st not in ("completed", "done", "rejected", "pending_approval", "cancelled"):
        due_tag = " OVERDUE"
    else:
        due_tag = ""
    assignee_id = str(t.get("assigned_to") or "")
    assignee_name = name_by_id.get(assignee_id, assignee_id[:8] if assignee_id else "")
    parts = [f"[{t.get('status','')}]", f"\"{(t.get('title') or '')[:60]}\"", f"id:{t.get('id','')}"]
    if assignee_name:
        parts.append(f"→{assignee_name}")
    if due:
        parts.append(f"due:{due}{due_tag}")
    return "- " + " ".join(parts)


async def _tasks_projects_context(user: dict, query_hint: str = "", current_query: str = "") -> str:
    """Compact snapshot of assignable team members, roles (for admins), projects, and open tasks."""
    from datetime import timedelta
    ist = timezone(timedelta(hours=5, minutes=30))
    today = datetime.now(ist)
    today_str = today.strftime('%Y-%m-%d')
    tomorrow_str = (today.date() + timedelta(days=1)).isoformat()
    uid = str(user.get("id") or user.get("user_id") or "")
    is_admin = (
        (user.get("role") or "").lower() in ("admin", "super_admin")
        or bool(user.get("grants_full_access"))
    )

    people = await get_assignable_users(user)
    self_entry = next((p for p in people if p.get("is_self")), None)

    active_q = current_query or query_hint or ""
    active_q_lower = active_q.lower()
    mentions_project = bool(re.search(r"\bprojects?\b", active_q_lower))
    mentions_task_or_due = bool(re.search(r"\b(tasks?|due|today|overdue)\b", active_q_lower))

    # Match target person(s) from the current message first so a follow-up for Person B
    # never picks up Person A from earlier turns; fall back to prior history only on pronouns.
    target_people = _match_people_from_text(current_query, people) if current_query else []
    if not target_people and (not current_query or re.search(r"\b(his|her|their|same person|same user)\b", active_q_lower)):
        target_people = _match_people_from_text(query_hint, people)
    if not target_people and (mentions_project or mentions_task_or_due) and re.search(r"\b(my|mine)\b", active_q_lower):
        target_people = [self_entry] if self_entry else [{"id": uid, "name": user.get("name") or user.get("email") or "Me"}]

    is_person_project_query = bool(target_people and mentions_project)
    is_person_task_query = bool(target_people and mentions_task_or_due)

    proj_fields = {
        "_id": 0, "id": 1, "name": 1, "status": 1, "description": 1,
        "lead_id": 1, "member_ids": 1, "created_by": 1,
        "start_date": 1, "end_date": 1,
    }
    project_scope_query: dict = {} if "archived" in active_q_lower else {"status": {"$ne": "archived"}}
    if not is_admin:
        project_scope_query["$or"] = [
            {"lead_id": uid},
            {"member_ids": uid},
            {"created_by": uid},
        ]

    terms = _extract_query_terms(active_q)
    person_projects: list[dict] = []
    task_linked_projects: list[dict] = []
    if is_person_project_query:
        target_ids = [str(p["id"]) for p in target_people if p.get("id")]
        if target_ids:
            person_or = {"$or": [
                {"lead_id": {"$in": target_ids}},
                {"member_ids": {"$in": target_ids}},
                {"created_by": {"$in": target_ids}},
            ]}
            pq = {"$and": [project_scope_query, person_or]} if project_scope_query else person_or
            person_projects = await db.projects.find(pq, proj_fields).sort("created_at", -1).limit(30).to_list(length=30)

            seen_pids = {p.get("id") for p in person_projects if p.get("id")}
            task_proj_rows = await db.tasks.find(
                {"assigned_to": {"$in": target_ids}, "project_id": {"$nin": [None, ""]}},
                {"_id": 0, "project_id": 1},
            ).limit(100).to_list(length=100)
            extra_task_pids = [
                pid for pid in dict.fromkeys(r.get("project_id") for r in task_proj_rows if r.get("project_id"))
                if pid not in seen_pids
            ]
            if extra_task_pids:
                tpq = {"$and": [project_scope_query, {"id": {"$in": extra_task_pids}}]} if project_scope_query else {"id": {"$in": extra_task_pids}}
                task_linked_projects = await db.projects.find(tpq, proj_fields).sort("created_at", -1).limit(15).to_list(length=15)
                for p in task_linked_projects:
                    p["_via_tasks"] = True

    matched_projects: list[dict] = []
    if terms:
        rx = "|".join(re.escape(t) for t in terms)
        name_or = {"$or": [{"name": {"$regex": rx, "$options": "i"}}, {"description": {"$regex": rx, "$options": "i"}}]}
        nmq = {"$and": [project_scope_query, name_or]} if project_scope_query else name_or
        matched_projects = await db.projects.find(nmq, proj_fields).sort("created_at", -1).limit(12).to_list(length=12)

    recent_projects: list[dict] = []
    if not is_person_project_query:
        recent_projects = await db.projects.find(
            project_scope_query,
            proj_fields,
        ).sort("created_at", -1).limit(20).to_list(length=20)

    seen_proj_ids, projects = set(), []
    for p in matched_projects + recent_projects:
        pid = p.get("id")
        if pid and pid in seen_proj_ids:
            continue
        if pid:
            seen_proj_ids.add(pid)
        projects.append(p)

    # Resolve lead/member/creator names across all fetched projects (including inactive fallback)
    name_by_id = {str(p["id"]): (p.get("name") or p.get("email") or str(p["id"])) for p in people if p.get("id")}
    all_proj_docs = person_projects + task_linked_projects + projects
    missing_uids = set()
    for p in all_proj_docs:
        for key in ("lead_id", "created_by"):
            val = p.get(key)
            if val and str(val) not in name_by_id:
                missing_uids.add(str(val))
        for mid in (p.get("member_ids") or []):
            if mid and str(mid) not in name_by_id:
                missing_uids.add(str(mid))
    if missing_uids:
        m_list = list(missing_uids)
        extra_tu, extra_adm = await asyncio.gather(
            db.team_users.find({"id": {"$in": m_list}}, {"_id": 0, "id": 1, "name": 1, "email": 1}).to_list(100),
            db.admins.find({"id": {"$in": m_list}}, {"_id": 0, "id": 1, "name": 1, "email": 1}).to_list(100),
        )
        for u in extra_adm + extra_tu:
            if u.get("id"):
                name_by_id[str(u["id"])] = u.get("name") or u.get("email") or str(u["id"])

    task_proj = {
        "_id": 0, "id": 1, "code": 1, "title": 1, "status": 1,
        "priority": 1, "assigned_to": 1, "due_date": 1, "project_id": 1,
    }
    task_query: dict = {
        "status": {"$nin": ["done", "cancelled", "rejected", "completed"]},
        "_source_collection": {"$nin": ["task_comments", "milestones"]},
    }
    if not is_admin:
        managed_ids = await get_managed_user_ids(uid)
        self_email = (user.get("email") or "").strip().lower()
        alias_ids = [
            str(p["id"]) for p in people
            if p.get("id") and (p.get("is_self") or (self_email and (p.get("email") or "").strip().lower() == self_email))
        ]
        allowed_ids = list(dict.fromkeys([i for i in ([uid] + alias_ids + managed_ids) if i]))
        task_query["$or"] = [
            {"assigned_to": {"$in": allowed_ids}},
            {"assigned_by": {"$in": allowed_ids}},
        ]

    total_open_tasks = await db.tasks.count_documents(task_query)

    # Dedicated due-today query so tasks due today (YYYY-MM-DD or YYYY-MM-DDTHH:MM...)
    # are never crowded out by undated (null/"") or older overdue tasks in a generic limit(15).
    due_today_scope = dict(task_query)
    if is_person_task_query:
        target_task_ids = [str(p["id"]) for p in target_people if p.get("id")]
        if target_task_ids:
            due_today_scope = {"$and": [task_query, {"assigned_to": {"$in": target_task_ids}}]}
    due_today_query = {"$and": [due_today_scope, {"due_date": {"$gte": today_str, "$lt": tomorrow_str}}]}
    total_due_today, due_today_tasks = await asyncio.gather(
        db.tasks.count_documents(due_today_query),
        db.tasks.find(due_today_query, task_proj).sort([("priority", -1), ("due_date", 1)]).limit(50).to_list(length=50),
    )

    hint_terms = _extract_query_terms(query_hint)
    matched_tasks: list[dict] = []
    if hint_terms:
        rx = "|".join(re.escape(t) for t in hint_terms)
        tq_m = {"$and": [task_query, {"title": {"$regex": rx, "$options": "i"}}]}
        matched_tasks = await db.tasks.find(tq_m, task_proj).limit(8).to_list(length=8)

    person_tasks: list[dict] = []
    if is_person_task_query:
        target_task_ids = [str(p["id"]) for p in target_people if p.get("id")]
        if target_task_ids:
            pt_q = {"$and": [task_query, {"assigned_to": {"$in": target_task_ids}}]}
            person_tasks = await db.tasks.find(pt_q, task_proj).sort("due_date", 1).limit(20).to_list(length=20)

    # Fetch dated tasks first (starting from today, then overdue) before undated tasks so
    # due_date: None/"" doesn't crowd out scheduled tasks.
    upcoming_dated = await db.tasks.find(
        {"$and": [task_query, {"due_date": {"$gte": today_str}}]},
        task_proj,
    ).sort("due_date", 1).limit(15).to_list(length=15)
    overdue_dated = await db.tasks.find(
        {"$and": [task_query, {"due_date": {"$lt": today_str, "$gt": ""}}]},
        task_proj,
    ).sort("due_date", 1).limit(10).to_list(length=10)
    undated_recent = await db.tasks.find(
        {"$and": [task_query, {"$or": [{"due_date": None}, {"due_date": ""}, {"due_date": {"$exists": False}}]}]},
        task_proj,
    ).sort("created_at", -1).limit(8).to_list(length=8)

    seen_tids, tasks = set(), []
    for t in due_today_tasks + person_tasks + matched_tasks + upcoming_dated + overdue_dated + undated_recent:
        tid = t.get("id")
        if tid and tid in seen_tids:
            continue
        if tid:
            seen_tids.add(tid)
        tasks.append(t)

    # Resolve the authenticated caller's proper business role (not just base 'team_member')
    resolved_role_name = (user.get("role_name") or "").strip()
    if not resolved_role_name and user.get("role_id"):
        r_doc = await db.roles.find_one(
            {"id": user["role_id"]},
            {"_id": 0, "name": 1, "is_active": 1},
        )
        if r_doc and r_doc.get("is_active", True):
            resolved_role_name = (r_doc.get("name") or "").strip()
    if not resolved_role_name and self_entry:
        sr = (self_entry.get("role_name") or self_entry.get("role") or "").strip()
        if sr.lower() not in ("team member", "team_member"):
            resolved_role_name = sr
    raw_role_str = (user.get("role") or "").strip()
    display_role = (
        resolved_role_name
        or (user.get("designation") or "").strip()
        or ("Admin" if is_admin else "")
        or (raw_role_str if raw_role_str.lower() not in ("", "team_member", "past_member") else "")
        or (user.get("department") or "").strip()
        or "Team Member"
    )

    lines = [
        "\n\n## Current Authenticated User (the person talking to you)",
        f"- Name: {user.get('name') or user.get('email') or 'User'}",
        f"- Email: {user.get('email') or 'N/A'}",
        f"- Role: {display_role}" + (" (Full Admin Access)" if is_admin and display_role.lower() != "admin" else ""),
    ]
    if user.get("department"):
        lines.append(f"- Department: {user['department']}")
    if user.get("designation") and user.get("designation").strip() != display_role:
        lines.append(f"- Designation: {user['designation']}")
    if is_admin:
        lines.append("- Access Level: Admin (full access)")
    else:
        lines.append(f"- Permissions: {', '.join(user.get('permissions') or []) or 'none'}")

    # Ensure MYSELF is never truncated out if >55 users exist
    team_slice = list(people[:55])
    if self_entry and self_entry not in team_slice:
        team_slice = [self_entry] + team_slice[:54]

    lines.append("\n\n## Team members (anyone can assign tasks to anyone here; CRM lead/ticket assignment still checks permissions)")
    lines.append("; ".join(
        f"{p['name']} ({p['role']}, id:{p['id']}{', MYSELF' if p.get('is_self') else ''})"
        for p in team_slice
    ))

    if is_admin:
        roles = await db.roles.find({"is_active": {"$ne": False}}, {"_id": 0, "id": 1, "name": 1}).to_list(30)
        if roles:
            lines.append("\n## Roles (admin-assignable via assign_role)")
            lines.append("; ".join(f"{r['name']} (id:{r['id']})" for r in roles if r.get("name")))

    if is_person_project_query:
        target_label = ", ".join(p.get("name") or p.get("id") for p in target_people)
        combined_person_projects = person_projects + task_linked_projects
        lines.append(f"\n## Projects for {target_label} ({len(combined_person_projects)} found in your authorized scope)")
        if not combined_person_projects:
            lines.append(f"- (no projects found for {target_label} in your authorized scope)")
            if not is_admin and any(str(p.get("id") or "") != uid for p in target_people):
                lines.append("- Access note: Non-admin users can only view projects they lead, created, or are a member of.")
        else:
            for p in combined_person_projects:
                lines.append(_format_project_line(p, name_by_id))

        person_pids = {p.get("id") for p in combined_person_projects if p.get("id")}
        extra_named = [p for p in matched_projects if p.get("id") not in person_pids]
        if extra_named:
            lines.append("\n## Mentioned Projects")
            for p in extra_named:
                lines.append(_format_project_line(p, name_by_id))
    else:
        lines.append(f"\n## Projects ({len(projects)} in your authorized scope)")
        if not projects:
            lines.append("- (no projects in your authorized scope)")
        else:
            for p in projects:
                lines.append(_format_project_line(p, name_by_id))

    if is_person_task_query:
        target_label = ", ".join(p.get("name") or p.get("id") for p in target_people)
        lines.append(f"\n## Tasks Due Today for {target_label} ({today_str} IST: {len(due_today_tasks)} of {total_due_today} open)")
        if not due_today_tasks:
            lines.append(f"- (no open tasks due today for {target_label})")
        else:
            for t in due_today_tasks:
                lines.append(_format_task_line(t, name_by_id, today_str, tomorrow_str))
    else:
        lines.append(f"\n## Tasks Due Today ({today_str} IST: {len(due_today_tasks)} of {total_due_today} open)")
        if not due_today_tasks:
            lines.append("- (no open tasks due today)")
        else:
            for t in due_today_tasks:
                lines.append(_format_task_line(t, name_by_id, today_str, tomorrow_str))

    lines.append(f"\n## Open tasks ({len(tasks)} of {total_open_tasks} open)")
    if not tasks:
        lines.append("- (no open tasks)")
    for t in tasks:
        lines.append(_format_task_line(t, name_by_id, today_str, tomorrow_str))

    return "\n".join(lines)


def _parse_response(raw: str) -> dict:
    """Extract normalized {message, actions} dict from LLM response."""
    text = re.sub(r"^```(?:json)?\s*", "", (raw or "").strip(), flags=re.MULTILINE)
    text = re.sub(r"\s*```\s*$", "", text.strip(), flags=re.MULTILINE).strip()

    parsed = None
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{[\s\S]*\}", text)
        if m:
            try:
                parsed = json.loads(m.group())
            except Exception:
                pass

    if not isinstance(parsed, dict):
        return {"message": raw, "actions": []}

    raw_actions = parsed.get("actions")
    if raw_actions is None and isinstance(parsed.get("action"), dict):
        raw_actions = [parsed["action"]]
    elif isinstance(raw_actions, dict):
        raw_actions = [raw_actions]
    elif not isinstance(raw_actions, list):
        raw_actions = []

    norm_actions = []
    for a in raw_actions:
        if not isinstance(a, dict):
            continue
        item = dict(a)
        if not item.get("type"):
            item["type"] = item.get("action") or item.get("name") or ""
        if item.get("type"):
            norm_actions.append(item)

    msg_text = str(parsed.get("message") or parsed.get("reply") or "").strip()
    return {
        "message": msg_text if (msg_text or norm_actions) else raw,
        "actions": norm_actions,
    }


async def _fetch_assignee_doc(assignee_id: str) -> dict | None:
    """Fetch full assignee profile (id, name, email, phone, role) for notifications."""
    if not assignee_id:
        return None
    proj = {"_id": 0, "id": 1, "name": 1, "username": 1, "email": 1, "phone": 1, "role": 1}
    return (
        await db.team_users.find_one({"id": assignee_id}, proj)
        or await db.admins.find_one({"id": assignee_id}, proj)
    )


async def _notify_ai_assignment(
    *,
    item: dict,
    assignee: dict | None,
    assignee_name: str,
    item_id: str,
    assigned_by_user: dict,
    cta_path: str = "/admin/support",
    inapp_type: str = "ticket_assigned",
    inapp_title: str = "New Assignment",
    inapp_message: str = "",
    deadline: str | None = None,
) -> tuple[dict, str]:
    """Fire the exact same Email (Resend) + WhatsApp (AiSensy) + In-App Bell
    notifications used by Support Center / CRM UI whenever AI Chat assigns a
    ticket or lead. Never raises — returns (status_dict, short_summary_str)."""
    status = {
        "whatsapp": {"sent": False, "message": "not attempted"},
        "email": {"sent": False, "message": "not attempted"},
    }
    if not assignee:
        return status, ""

    assigned_by_name = assigned_by_user.get("name") or assigned_by_user.get("email") or "Admin"
    assignee_id = str(assignee.get("id") or "")

    # 1. WhatsApp + Email via shared Support/CRM helper
    try:
        from routes.support import send_assignment_notifications
        status = await send_assignment_notifications(
            query=item,
            assignee=assignee,
            assignee_name=assignee_name,
            query_id=item_id,
            deadline=deadline,
            assigned_by=assigned_by_name,
        )
    except Exception as e:
        logging.warning("[ai_chat] assignment WhatsApp/Email notification failed: %s", e)

    # 2. In-app bell notification
    if assignee_id:
        try:
            from routes.inapp_notifications import create_notification
            await create_notification(
                user_id=assignee_id,
                type_=inapp_type,
                title=inapp_title,
                message=inapp_message or f"Assigned to you by {assigned_by_name}",
                actor_id=str(assigned_by_user.get("id") or ""),
                cta_path=cta_path,
            )
        except Exception as e:
            logging.warning("[ai_chat] in-app notification failed: %s", e)

    channels = []
    if (status.get("email") or {}).get("sent"):
        channels.append("Email ✓")
    if (status.get("whatsapp") or {}).get("sent"):
        channels.append("WhatsApp ✓")
    badge = f" · {', '.join(channels)}" if channels else ""
    return status, badge


_HONORIFICS_RE = re.compile(
    r"\b(?:ma'?am|maam|mam|madam|sir|mr\.?|ms\.?|mrs\.?|dr\.?|ji)\b",
    re.IGNORECASE,
)


async def _can_unassign(user: dict, entity_type: str, current_assignee_id: str | None) -> bool:
    """Strict RBAC check for unassigning or reassigning away from another person.
    Only admins, domain managers, or the current assignee's direct manager may
    unassign or take a lead/ticket/task away from someone else."""
    if not user:
        return False
    role = (user.get("role") or "").lower()
    if role in ("admin", "super_admin"):
        return True
    if is_school_admin_or_manager(user):
        return True
    perms = user.get("permissions") or []
    if entity_type == "franchise_lead" and "franchise_crm.full_access" in perms:
        return True
    if entity_type == "ticket" and "support.view_all" in perms:
        return True
    uid = str(user.get("id") or user.get("user_id") or "")
    if uid and current_assignee_id:
        managed_ids = await get_managed_user_ids(uid)
        if str(current_assignee_id) in set(str(m) for m in managed_ids):
            return True
    return False


async def _resolve_team_user_id(name_or_id: str) -> str | None:
    """Given a fuzzy name (e.g. 'Priya', 'Ekta Ma'am', 'Yash sir') OR an id/email,
    return the matching team_users.id or admins.id. None if no match."""
    if not name_or_id:
        return None
    v = str(name_or_id).strip()
    if not v:
        return None
    # 1. Exact ID match
    for coll in (db.team_users, db.admins):
        doc = await coll.find_one({"id": v}, {"_id": 0, "id": 1})
        if doc:
            return doc["id"]
    # 2. Strip Indian honorifics ("Ekta Ma'am" -> "Ekta", "Yash sir" -> "Yash")
    clean = re.sub(r"\s+", " ", _HONORIFICS_RE.sub("", v)).strip(" ,.-") or v
    for candidate in dict.fromkeys([clean, v]):
        esc = re.escape(candidate)
        q = {"$or": [
            {"name":     {"$regex": esc, "$options": "i"}},
            {"email":    {"$regex": esc, "$options": "i"}},
            {"username": {"$regex": f"^{esc}$", "$options": "i"}},
        ]}
        for coll in (db.team_users, db.admins):
            doc = await coll.find_one(q, {"_id": 0, "id": 1})
            if doc:
                return doc["id"]
    # 3. Token-based fallback (all words >= 2 chars match name)
    toks = [t for t in re.findall(r"[A-Za-z0-9]{2,}", clean)]
    if len(toks) >= 2:
        and_rx = [{"name": {"$regex": re.escape(t), "$options": "i"}} for t in toks]
        for coll in (db.team_users, db.admins):
            doc = await coll.find_one({"$and": and_rx}, {"_id": 0, "id": 1})
            if doc:
                return doc["id"]
    if toks:
        for coll in (db.team_users, db.admins):
            doc = await coll.find_one({"name": {"$regex": re.escape(toks[0]), "$options": "i"}}, {"_id": 0, "id": 1})
            if doc:
                return doc["id"]
    return None


async def _resolve_project_id(project_id: str | None, project_name: str | None) -> str | None:
    if project_id:
        return project_id
    if not project_name:
        return None
    doc = await db.projects.find_one(
        {"name": {"$regex": re.escape(project_name.strip()), "$options": "i"}},
        {"_id": 0, "id": 1},
    )
    return doc["id"] if doc else None


async def _resolve_task_id(task_id: str | None, task_title: str | None) -> str | None:
    if task_id:
        return task_id
    if not task_title:
        return None
    # try code match first (e.g. "TASK-000123")
    if re.match(r"^TASK-\d+$", task_title.strip(), re.IGNORECASE):
        doc = await db.tasks.find_one({"code": task_title.strip().upper()}, {"_id": 0, "id": 1})
        if doc:
            return doc["id"]
    doc = await db.tasks.find_one(
        {"title": {"$regex": re.escape(task_title.strip()), "$options": "i"}},
        {"_id": 0, "id": 1},
    )
    return doc["id"] if doc else None


async def _execute_tasks_projects(action: dict, user: dict, log, now: str):
    """Handle create/update/delete/assign/remind on Tasks and CRUD on Projects.

    Returns a result dict, or None if the action type isn't a tasks/projects
    action (so `_execute` falls back to its "Unknown action" branch)."""
    t = action.get("type", "")
    uid = user.get("id") or user.get("user_id") or ""

    # ── CREATE TASK ──────────────────────────────────────────────
    if t == "create_task":
        target_assignee_input = action.get("assigned_to") or action.get("assigned_to_name") or ""
        if target_assignee_input:
            assignee = await _resolve_team_user_id(target_assignee_input)
            if not assignee:
                return {"status": "error", "detail": f"Team member '{target_assignee_input}' not found"}
        else:
            assignee = uid
        project_id = await _resolve_project_id(action.get("project_id"), action.get("project_name"))

        task_id = str(uuid.uuid4())
        # Next code (matches routes/tasks.py _next_task_code convention)
        last = await db.tasks.find_one({}, sort=[("created_at", -1)], projection={"_id": 0, "code": 1})
        try:
            last_num = int(re.sub(r"\D", "", (last or {}).get("code", "")) or "0")
        except Exception:
            last_num = 0
        code = f"TASK-{last_num + 1:06d}"

        doc = {
            "id": task_id,
            "code": code,
            "title": action.get("title", "Untitled task").strip(),
            "description": (action.get("description") or "").strip(),
            "status": "pending",
            "priority": (action.get("priority") or "medium").lower(),
            "assigned_to": assignee,
            "assigned_by": uid,
            "created_by": uid,
            "due_date": action.get("due_date") or None,
            "project_id": project_id,
            "parent_task_id": None,
            "tags": action.get("tags") or [],
            "attachments": [],
            "gdrive_link": None,
            "created_at": now,
            "assigned_at": now if assignee else None,
            "in_progress_at": None,
            "completed_at": None,
            "status_updated_at": now,
            "status_history": [{"status": "pending", "at": now, "by": uid}],
            "updated_at": now,
            "activity_log": [log(f"Task created via AI Chat by {user.get('name','Admin')}")],
        }
        await db.tasks.insert_one(doc)

        # Fire WhatsApp to assignee (background best-effort)
        if action.get("notify_whatsapp", True) and assignee and assignee != uid:
            try:
                from routes.tasks import _notify_task_whatsapp
                await _notify_task_whatsapp(doc, "task_assigned", uid)
            except Exception as exc:
                logging.warning("ai_chat create_task notify failed: %s", exc)

        return {"status": "success", "task_id": task_id, "code": code,
                "detail": f"Task \"{doc['title']}\" created (code {code})"}

    # ── UPDATE TASK ──────────────────────────────────────────────
    if t == "update_task":
        tid = await _resolve_task_id(action.get("task_id"), action.get("task_title"))
        if not tid:
            return {"status": "error", "detail": "Task not found"}
        old = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if not old:
            return {"status": "error", "detail": "Task not found"}
        is_admin = user.get("role") in ("admin", "super_admin")
        if not is_admin:
            can_edit = (
                old.get("created_by") == uid
                or old.get("assigned_to") == uid
                or await can_manage_user(user, old.get("assigned_to"))
                or await can_manage_user(user, old.get("created_by"))
            )
            if not can_edit:
                return {"status": "error", "detail": "Access denied."}

        raw_fields = action.get("fields") or {}
        allowed = {"title", "description", "status", "priority", "due_date", "project_id", "tags", "assigned_to"}
        set_fields = {k: v for k, v in raw_fields.items() if k in allowed and v is not None}
        if "assigned_to" in set_fields or raw_fields.get("assigned_to_name"):
            raw_new = set_fields.get("assigned_to") or raw_fields.get("assigned_to_name")
            new_assignee = await _resolve_team_user_id(str(raw_new or ""))
            if not new_assignee:
                return {"status": "error", "detail": f"Team member '{raw_new}' not found"}
            set_fields["assigned_to"] = new_assignee
        if "project_id" not in set_fields and raw_fields.get("project_name"):
            resolved = await _resolve_project_id(None, raw_fields.get("project_name"))
            if resolved:
                set_fields["project_id"] = resolved
        if not set_fields:
            return {"status": "error", "detail": "No valid fields to update"}
        if "assigned_to" in set_fields and set_fields["assigned_to"] != old.get("assigned_to"):
            set_fields["assigned_at"] = now
        if "status" in set_fields and set_fields["status"] != old.get("status"):
            new_st = set_fields["status"]
            set_fields["status_updated_at"] = now
            hist = list(old.get("status_history") or [])
            hist.append({"status": new_st, "at": now, "by": uid})
            set_fields["status_history"] = hist
            if new_st == "in_progress":
                set_fields["in_progress_at"] = now
            elif new_st == "completed":
                set_fields["completed_at"] = now
            elif old.get("status") == "completed":
                set_fields["completed_at"] = None
        set_fields["updated_at"] = now
        await db.tasks.update_one(
            {"id": tid},
            {"$set": set_fields,
             "$push": {"activity_log": log(f"Updated via AI Chat: {', '.join(set_fields.keys())}")}}
        )
        # WhatsApp if due_date changed
        if "due_date" in set_fields and old:
            try:
                from routes.tasks import _notify_task_whatsapp
                updated = {**old, **set_fields}
                await _notify_task_whatsapp(updated, "task_due_date_updated", uid)
            except Exception as exc:
                logging.warning("ai_chat update_task notify failed: %s", exc)
        return {"status": "success", "task_id": tid, "detail": f"Task updated ({', '.join(set_fields.keys())})"}

    # ── DELETE TASK ──────────────────────────────────────────────
    if t == "delete_task":
        tid = await _resolve_task_id(action.get("task_id"), action.get("task_title"))
        if not tid:
            return {"status": "error", "detail": "Task not found"}
        task = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if not task:
            return {"status": "error", "detail": "Task not found"}
        is_admin = user.get("role") in ("admin", "super_admin")
        if not is_admin:
            can_del = (
                task.get("created_by") == uid
                or await can_manage_user(user, task.get("assigned_to"))
            )
            if not can_del:
                return {"status": "error", "detail": "Access denied."}
        res = await db.tasks.delete_one({"id": tid})
        if res.deleted_count == 0:
            return {"status": "error", "detail": "Task not deleted"}
        return {"status": "success", "task_id": tid, "detail": "Task deleted"}

    # ── ASSIGN / REASSIGN TASK ──────────────────────────────────
    if t == "assign_task":
        tid = await _resolve_task_id(action.get("task_id"), action.get("task_title"))
        if not tid:
            return {"status": "error", "detail": "Task not found"}
        task = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if not task:
            return {"status": "error", "detail": "Task not found"}
        is_admin = user.get("role") in ("admin", "super_admin")
        if not is_admin:
            can_mod = (
                task.get("created_by") == uid
                or task.get("assigned_to") == uid
                or not task.get("assigned_to")
                or await can_manage_user(user, task.get("assigned_to"))
            )
            if not can_mod:
                return {"status": "error", "detail": "Access denied."}
        raw_assignee = action.get("assigned_to") or action.get("assigned_to_name") or ""
        assignee = await _resolve_team_user_id(raw_assignee)
        if not assignee:
            return {"status": "error", "detail": f"Team member '{raw_assignee}' not found"}
        await db.tasks.update_one(
            {"id": tid},
            {"$set": {"assigned_to": assignee, "updated_at": now},
             "$push": {"activity_log": log("Reassigned via AI Chat")}}
        )
        task = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if task:
            try:
                from routes.tasks import _notify_task_whatsapp
                await _notify_task_whatsapp(task, "task_reassigned", uid)
            except Exception as exc:
                logging.warning("ai_chat assign_task notify failed: %s", exc)
        return {"status": "success", "task_id": tid, "detail": "Task reassigned"}

    # ── UNASSIGN TASK ────────────────────────────────────────────
    if t in ("unassign_task", "remove_task_assignee"):
        tid = await _resolve_task_id(action.get("task_id"), action.get("task_title"))
        if not tid:
            return {"status": "error", "detail": "Task not found"}
        task = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if not task:
            return {"status": "error", "detail": "Task not found"}
        if not await _can_unassign(user, "task", task.get("assigned_to")):
            return {"status": "error", "detail": "Access denied."}
        await db.tasks.update_one(
            {"id": tid},
            {"$set": {"assigned_to": "", "updated_at": now},
             "$push": {"activity_log": log("Task unassigned via AI Chat")}},
        )
        return {"status": "success", "task_id": tid, "detail": f"Task \"{task.get('title', tid)}\" unassigned"}

    # ── REMIND TASK (WhatsApp + in-app nudge to current assignee) ──
    if t == "remind_task":
        tid = await _resolve_task_id(action.get("task_id"), action.get("task_title"))
        if not tid:
            return {"status": "error", "detail": "Task not found"}
        task = await db.tasks.find_one({"id": tid}, {"_id": 0})
        if not task:
            return {"status": "error", "detail": "Task not found"}
        is_admin = user.get("role") in ("admin", "super_admin")
        if not is_admin:
            can_rem = (
                task.get("created_by") == uid
                or task.get("assigned_to") == uid
                or await can_manage_user(user, task.get("assigned_to"))
            )
            if not can_rem:
                return {"status": "error", "detail": "Access denied."}
        # Push activity log entry
        reminder_text = (action.get("reminder_text") or "Gentle reminder").strip()
        await db.tasks.update_one(
            {"id": tid},
            {"$push": {"activity_log": log(f"Reminder sent: {reminder_text}")},
             "$set":  {"updated_at": now}}
        )
        try:
            from routes.tasks import _notify_task_whatsapp
            await _notify_task_whatsapp(task, "task_due_date_updated", uid)
        except Exception as exc:
            logging.warning("ai_chat remind_task notify failed: %s", exc)
        # In-app notification (best-effort)
        try:
            from routes.inapp_notifications import create_notification
            await create_notification(
                user_id=task.get("assigned_to"),
                type_="task_reminder",
                title=f"Reminder · {task.get('title','Task')}",
                message=reminder_text,
                task_id=tid,
                actor_id=uid,
                cta_path=f"/admin/tasks?open={tid}",
            )
        except Exception:
            pass
        return {"status": "success", "task_id": tid, "detail": "Reminder sent"}

    # ── CREATE PROJECT ──────────────────────────────────────────
    if t == "create_project":
        pid = str(uuid.uuid4())
        lead_input = action.get("lead_id") or action.get("lead_name") or ""
        lead_id = (await _resolve_team_user_id(lead_input)) if lead_input else uid
        lead_id = lead_id or uid
        member_ids = []
        for nm in action.get("member_names") or []:
            mid = await _resolve_team_user_id(nm)
            if mid:
                member_ids.append(mid)
        member_ids += action.get("member_ids") or []
        member_ids = list(dict.fromkeys(member_ids))  # dedupe, preserve order
        status_val = (action.get("status") or "active").lower()
        doc = {
            "id": pid,
            "name": (action.get("name") or "Untitled project").strip(),
            "description": (action.get("description") or "").strip(),
            "color": action.get("color") or "#3B82F6",
            "status": status_val,
            "lead_id": lead_id,
            "member_ids": member_ids,
            "start_date": action.get("start_date"),
            "end_date":   action.get("end_date"),
            "created_by": uid,
            "created_at": now,
            "assigned_at": now if lead_id else None,
            "in_progress_at": None,
            "completed_at": None,
            "status_updated_at": now,
            "status_history": [{"status": status_val, "at": now, "by": uid}],
            "updated_at": now,
        }
        await db.projects.insert_one(doc)
        return {"status": "success", "project_id": pid, "detail": f"Project \"{doc['name']}\" created"}

    # ── UPDATE PROJECT ──────────────────────────────────────────
    if t == "update_project":
        pid = await _resolve_project_id(action.get("project_id"), action.get("project_name"))
        if not pid:
            return {"status": "error", "detail": "Project not found"}
        old = await db.projects.find_one({"id": pid}, {"_id": 0})
        if not old:
            return {"status": "error", "detail": "Project not found"}
        is_admin = (user.get("role") or "").lower() in ("admin", "super_admin") or bool(user.get("grants_full_access"))
        if not is_admin and uid not in (old.get("lead_id"), old.get("created_by")):
            return {"status": "error", "detail": "Access denied."}
        allowed = {"name", "description", "color", "status", "lead_id",
                   "member_ids", "start_date", "end_date"}
        raw_fields = dict(action.get("fields") or {})
        if "lead_id" not in raw_fields and raw_fields.get("lead_name"):
            resolved_lead = await _resolve_team_user_id(raw_fields.get("lead_name"))
            if resolved_lead:
                raw_fields["lead_id"] = resolved_lead
        if "member_ids" not in raw_fields and raw_fields.get("member_names"):
            resolved_members = []
            for nm in raw_fields.get("member_names") or []:
                mid = await _resolve_team_user_id(nm)
                if mid:
                    resolved_members.append(mid)
            raw_fields["member_ids"] = list(dict.fromkeys(resolved_members))
        set_fields = {k: v for k, v in raw_fields.items() if k in allowed and v is not None}
        if not set_fields:
            return {"status": "error", "detail": "No valid fields to update"}
        if "lead_id" in set_fields and set_fields["lead_id"] != old.get("lead_id"):
            set_fields["assigned_at"] = now
        if "status" in set_fields and set_fields["status"] != old.get("status"):
            new_st = set_fields["status"]
            set_fields["status_updated_at"] = now
            hist = list(old.get("status_history") or [])
            hist.append({"status": new_st, "at": now, "by": uid})
            set_fields["status_history"] = hist
            if new_st == "in_progress":
                set_fields["in_progress_at"] = now
            elif new_st == "completed":
                set_fields["completed_at"] = now
            elif old.get("status") == "completed":
                set_fields["completed_at"] = None
        set_fields["updated_at"] = now
        await db.projects.update_one({"id": pid}, {"$set": set_fields})
        return {"status": "success", "project_id": pid, "detail": f"Project updated ({', '.join(set_fields.keys())})"}

    # ── DELETE PROJECT ──────────────────────────────────────────
    if t == "delete_project":
        pid = await _resolve_project_id(action.get("project_id"), action.get("project_name"))
        if not pid:
            return {"status": "error", "detail": "Project not found"}
        old = await db.projects.find_one({"id": pid}, {"_id": 0})
        if not old:
            return {"status": "error", "detail": "Project not found"}
        is_admin = (user.get("role") or "").lower() in ("admin", "super_admin") or bool(user.get("grants_full_access"))
        if not is_admin and uid != old.get("created_by"):
            return {"status": "error", "detail": "Access denied."}
        # Detach open tasks (don't delete them — safety)
        await db.tasks.update_many({"project_id": pid}, {"$set": {"project_id": None, "updated_at": now}})
        res = await db.projects.delete_one({"id": pid})
        if res.deleted_count == 0:
            return {"status": "error", "detail": "Project not deleted"}
        return {"status": "success", "project_id": pid, "detail": "Project deleted (tasks detached, not removed)"}

    return None


async def _execute(action: dict, user: dict) -> dict:
    """Execute one CRM action. Returns result dict (merged into action for UI)."""
    t = action.get("type", "")
    sid = action.get("school_id")
    now = datetime.now(timezone.utc).isoformat()

    async def _resolve_school_id(school_id, school_name):
        """Return school_id; if missing OR if school_id points to a completely
        different school than school_name (hallucinated/stale ID), look up by name."""
        if school_id:
            doc = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0, "id": 1, "school_name": 1})
            if doc:
                if school_name:
                    want = set(re.findall(r"[a-z0-9]{3,}", school_name.lower()))
                    got = set(re.findall(r"[a-z0-9]{3,}", (doc.get("school_name") or "").lower()))
                    if not want or (want & got):
                        return doc["id"]
                    # Mismatch: school_id belongs to a different school — fall through to name lookup
                else:
                    return doc["id"]
        if school_name:
            clean = school_name.strip()
            doc = await db.school_inquiries.find_one(
                {"school_name": {"$regex": re.escape(clean), "$options": "i"}},
                {"_id": 0, "id": 1}
            )
            if doc:
                return doc["id"]
            # Token-based fallback for slightly reordered names
            toks = [t for t in re.findall(r"[A-Za-z0-9]{3,}", clean) if t.lower() not in ("school", "high", "public", "international")]
            if toks:
                and_rx = [{"school_name": {"$regex": re.escape(tok), "$options": "i"}} for tok in toks[:4]]
                doc = await db.school_inquiries.find_one({"$and": and_rx}, {"_id": 0, "id": 1})
                if doc:
                    return doc["id"]
        return None

    def log(description):
        return {"id": str(uuid.uuid4()), "action": t, "description": description,
                "performed_by": user.get("name", "Admin"), "performed_at": now}

    try:
        if t in ("update_lead_status", "update_status"):
            t = "change_status"
        elif t in ("add_comment", "comment_lead"):
            t = "add_note"
        elif t in ("reassign_lead", "assign_school", "assign_franchise_lead"):
            t = "assign_lead"
        elif t in ("remove_lead_assignee", "clear_lead_assignee", "unassign_school", "unassign_franchise_lead"):
            t = "unassign_lead"
        elif t in ("remove_ticket_assignee", "clear_ticket_assignee"):
            t = "unassign_ticket"
        elif t in ("update_user_role", "change_role", "set_role"):
            t = "assign_role"

        # ── UNASSIGN LEAD (School CRM or Franchise CRM) ──────────────
        if t == "unassign_lead":
            crm_hint = (action.get("crm") or "").lower().strip()
            target_name = (action.get("school_name") or action.get("lead_name") or "").strip()

            school_target = None
            if crm_hint != "franchise" and has_school_permission(user):
                resolved_sid = await _resolve_school_id(sid, target_name)
                if resolved_sid:
                    cand = await db.school_inquiries.find_one({"id": resolved_sid}, {"_id": 0})
                    if cand:
                        if not await can_access_school(user, cand):
                            return {"status": "error", "detail": "Access denied."}
                        school_target = cand

            if school_target:
                old_uid = school_target.get("assigned_to")
                old_name = school_target.get("assigned_to_name") or ""
                if not await _can_unassign(user, "school_lead", old_uid):
                    return {"status": "error", "detail": "Access denied."}
                await db.school_inquiries.update_one(
                    {"id": school_target["id"]},
                    {
                        "$set": {
                            "assigned_to": "",
                            "assigned_to_name": "",
                            "updated_at": now,
                        },
                        "$push": {
                            "activity_log": log(f"Lead unassigned (was {old_name or 'assigned'}) via AI Chat"),
                        },
                    },
                )
                sname = school_target.get("school_name", target_name)
                was_txt = f" (removed {old_name})" if old_name else ""
                return {
                    "status": "success",
                    "school_id": school_target["id"],
                    "school_name": sname,
                    "detail": f"Unassigned \"{sname}\"{was_txt}",
                }

            perms = user.get("permissions") or []
            is_admin = (user.get("role") or "").lower() in ("admin", "super_admin")
            if is_admin or "franchise_crm" in perms or "franchise_crm.full_access" in perms:
                f_doc = None
                if sid:
                    f_doc = await db.franchise_leads.find_one({"id": sid}, {"_id": 0})
                if not f_doc and target_name:
                    f_doc = await db.franchise_leads.find_one(
                        {"name": {"$regex": re.escape(target_name), "$options": "i"}},
                        {"_id": 0},
                    )
                if f_doc:
                    old_uid = f_doc.get("assigned_to")
                    old_name = f_doc.get("assigned_to_name") or ""
                    if not await _can_unassign(user, "franchise_lead", old_uid):
                        return {"status": "error", "detail": "Access denied."}
                    await db.franchise_leads.update_one(
                        {"id": f_doc["id"]},
                        {"$set": {
                            "assigned_to": "",
                            "assigned_to_name": "",
                            "assigned_to_email": "",
                            "assigned_to_role": "",
                            "updated_at": now,
                        }},
                    )
                    fname = f_doc.get("name", target_name)
                    was_txt = f" (removed {old_name})" if old_name else ""
                    return {
                        "status": "success",
                        "lead_id": f_doc["id"],
                        "detail": f"Unassigned franchise lead \"{fname}\"{was_txt}",
                    }

            return {"status": "error", "detail": f"Lead '{target_name or sid}' not found"}

        # ── ASSIGN LEAD (School CRM or Franchise CRM) ────────────────
        if t == "assign_lead":
            raw_assignee = (
                action.get("assigned_to")
                or action.get("assigned_to_name")
                or action.get("assignee")
                or action.get("user_id")
                or action.get("user_name")
                or ""
            )
            assignee_id = await _resolve_team_user_id(str(raw_assignee))
            if not assignee_id:
                return {"status": "error", "detail": f"Team member '{raw_assignee}' not found"}
            if not await can_manage_user(user, assignee_id):
                return {"status": "error", "detail": "Access denied."}

            assignee_doc = await _fetch_assignee_doc(assignee_id) or {
                "id": assignee_id, "name": str(raw_assignee), "email": "", "phone": "", "role": "",
            }
            assignee_name = (assignee_doc.get("name") or str(raw_assignee)).strip()
            crm_hint = (action.get("crm") or "").lower().strip()
            target_name = (action.get("school_name") or action.get("lead_name") or "").strip()

            # Try School CRM first unless explicitly Franchise
            school_target = None
            if crm_hint != "franchise" and has_school_permission(user):
                resolved_sid = await _resolve_school_id(sid, target_name)
                if resolved_sid:
                    cand = await db.school_inquiries.find_one({"id": resolved_sid}, {"_id": 0})
                    if cand:
                        if not await can_access_school(user, cand):
                            return {"status": "error", "detail": "Access denied."}
                        school_target = cand

            if school_target:
                old_uid = school_target.get("assigned_to")
                if old_uid and str(old_uid) != str(assignee_id):
                    if not await _can_unassign(user, "school_lead", old_uid):
                        return {"status": "error", "detail": "Access denied."}
                await db.school_inquiries.update_one(
                    {"id": school_target["id"]},
                    {
                        "$set": {
                            "assigned_to": assignee_id,
                            "assigned_to_name": assignee_name,
                            "assigned_by": user.get("id"),
                            "assigned_at": now,
                            "updated_at": now,
                        },
                        "$push": {
                            "activity_log": log(f"Lead assigned to {assignee_name} via AI Chat"),
                        },
                    },
                )
                sname = school_target.get("school_name", target_name)
                notif_payload = {
                    "id": school_target["id"],
                    "ticket_number": f"LEAD-{school_target['id'][:6].upper()}",
                    "subject": f"School Lead Assigned: {sname}",
                    "query_type": "school_lead",
                    "inquiry_type": "school",
                    "related_to": "School CRM Lead",
                    "priority": "high",
                    "name": school_target.get("contact_name") or sname,
                    "school_name": sname,
                    "phone": school_target.get("phone", ""),
                    "email": school_target.get("email", ""),
                    "message": f"School lead {sname} ({school_target.get('city', '')}) assigned to you via AI Chat.",
                }
                notif_status, badge = await _notify_ai_assignment(
                    item=notif_payload,
                    assignee=assignee_doc,
                    assignee_name=assignee_name,
                    item_id=school_target["id"],
                    assigned_by_user=user,
                    cta_path="/admin/schools",
                    inapp_type="lead_assigned",
                    inapp_title="School Lead Assigned",
                    inapp_message=f"School lead \"{sname}\" was assigned to you.",
                )
                return {
                    "status": "success",
                    "school_id": school_target["id"],
                    "school_name": sname,
                    "notifications": notif_status,
                    "detail": f"Assigned \"{sname}\" to {assignee_name}{badge}",
                }

            # Fallback: Franchise CRM lead
            perms = user.get("permissions") or []
            is_admin = (user.get("role") or "").lower() in ("admin", "super_admin")
            if is_admin or "franchise_crm" in perms or "franchise_crm.full_access" in perms:
                f_doc = None
                if sid:
                    f_doc = await db.franchise_leads.find_one({"id": sid}, {"_id": 0})
                if not f_doc and target_name:
                    f_doc = await db.franchise_leads.find_one(
                        {"name": {"$regex": re.escape(target_name), "$options": "i"}},
                        {"_id": 0},
                    )
                if f_doc:
                    old_uid = f_doc.get("assigned_to")
                    if old_uid and str(old_uid) != str(assignee_id):
                        if not await _can_unassign(user, "franchise_lead", old_uid):
                            return {"status": "error", "detail": "Access denied."}
                    await db.franchise_leads.update_one(
                        {"id": f_doc["id"]},
                        {
                            "$set": {
                                "assigned_to": assignee_id,
                                "assigned_to_name": assignee_name,
                                "assigned_to_email": assignee_doc.get("email", ""),
                                "assigned_to_role": assignee_doc.get("role", ""),
                                "assigned_by": user.get("id"),
                                "assigned_by_name": user.get("name", "Admin"),
                                "assigned_at": now,
                                "updated_at": now,
                            },
                        },
                    )
                    fname = f_doc.get("name", target_name)
                    notif_payload = {
                        "id": f_doc["id"],
                        "ticket_number": f"FRAN-{f_doc['id'][:6].upper()}",
                        "subject": f"Franchise Lead Assigned: {fname}",
                        "query_type": "franchise_lead",
                        "inquiry_type": "growth_partner",
                        "related_to": "Franchise CRM Lead",
                        "priority": "high",
                        "name": fname,
                        "phone": f_doc.get("phone", ""),
                        "email": f_doc.get("email", ""),
                        "message": f"Franchise lead {fname} ({f_doc.get('city', '')}) assigned to you via AI Chat.",
                    }
                    notif_status, badge = await _notify_ai_assignment(
                        item=notif_payload,
                        assignee=assignee_doc,
                        assignee_name=assignee_name,
                        item_id=f_doc["id"],
                        assigned_by_user=user,
                        cta_path="/admin/franchise-crm",
                        inapp_type="lead_assigned",
                        inapp_title="Franchise Lead Assigned",
                        inapp_message=f"Franchise lead \"{fname}\" was assigned to you.",
                    )
                    return {
                        "status": "success",
                        "lead_id": f_doc["id"],
                        "notifications": notif_status,
                        "detail": f"Assigned franchise lead \"{fname}\" to {assignee_name}{badge}",
                    }

            return {"status": "error", "detail": f"Lead '{target_name or sid}' not found"}

        # ── ASSIGN ROLE (Admin only) ─────────────────────────────────
        if t == "assign_role":
            if (user.get("role") or "").lower() not in ("admin", "super_admin"):
                return {"status": "error", "detail": "Access denied."}
            raw_u = action.get("user_id") or action.get("user_name") or action.get("email") or ""
            raw_r = action.get("role_id") or action.get("role_name") or ""
            if not raw_u or not raw_r:
                return {"status": "error", "detail": "Both user and role are required"}

            uid_target = await _resolve_team_user_id(str(raw_u))
            if not uid_target:
                return {"status": "error", "detail": f"User '{raw_u}' not found"}
            u_doc = await db.team_users.find_one({"id": uid_target}, {"_id": 0, "id": 1, "name": 1, "permissions": 1})
            if not u_doc:
                return {"status": "error", "detail": f"Team user '{raw_u}' not found"}

            r_doc = await db.roles.find_one({"id": str(raw_r).strip()}, {"_id": 0})
            if not r_doc:
                r_doc = await db.roles.find_one(
                    {"name": {"$regex": re.escape(str(raw_r).strip()), "$options": "i"}},
                    {"_id": 0},
                )
            if not r_doc:
                return {"status": "error", "detail": f"Role '{raw_r}' not found"}

            new_perms = list(r_doc.get("permissions") or [])
            await db.team_users.update_one(
                {"id": uid_target},
                {"$set": {"role_id": r_doc["id"], "permissions": new_perms, "updated_at": now}},
            )
            return {
                "status": "success",
                "detail": f"Assigned role \"{r_doc.get('name')}\" to {u_doc.get('name', raw_u)}",
            }

        SCHOOL_ACTIONS = {
            "create_lead", "update_lead", "delete_lead", "change_status", "update_lead_status", "update_status",
            "add_note", "add_comment", "convert_lead", "send_email", "schedule_meeting",
            "schedule_followup", "generate_proposal", "generate_mou", "generate_invoice"
        }
        school_doc = None
        if t in SCHOOL_ACTIONS:
            if not has_school_permission(user):
                return {"status": "error", "detail": "Access denied."}
            if t != "create_lead":
                sid = await _resolve_school_id(sid, action.get("school_name"))
                if not sid:
                    return {"status": "error", "detail": "School not found"}
                action["school_id"] = sid
                school_doc = await db.school_inquiries.find_one({"id": sid}, {"_id": 0})
                if not school_doc:
                    return {"status": "error", "detail": "School not found"}
                if not await can_access_school(user, school_doc):
                    return {"status": "error", "detail": "Access denied."}

        # ── CREATE LEAD ──────────────────────────────────────────────
        if t == "create_lead":
            new_id = str(uuid.uuid4())
            assigned_to_id = ""
            assigned_to_name = ""
            assigned_doc = None
            raw_assignee = (
                action.get("assigned_to")
                or action.get("assigned_to_name")
                or action.get("assignee")
                or action.get("assign_to")
                or action.get("owner")
            )
            if raw_assignee:
                resolved_aid = await _resolve_team_user_id(str(raw_assignee))
                if not resolved_aid:
                    return {"status": "error", "detail": f"Team member '{raw_assignee}' not found — lead was not created"}
                if not await can_manage_user(user, resolved_aid):
                    return {"status": "error", "detail": "Access denied."}
                assigned_doc = await _fetch_assignee_doc(resolved_aid)
                assigned_to_id = resolved_aid
                assigned_to_name = ((assigned_doc or {}).get("name") or str(raw_assignee)).strip()

            contact_name = action.get("contact_name") or action.get("principal_name") or ""
            creator_name = (user.get("name") or user.get("email") or "Admin").strip()
            raw_src = (action.get("source") or "").strip()
            resolved_source = (
                "AI Chat"
                if (not raw_src or raw_src.lower() in ("ai chat", "ai_chat"))
                else raw_src
            )
            lead_doc = {
                "id": new_id,
                "school_name": action.get("school_name", ""),
                "city": action.get("city", ""),
                "board": action.get("board", ""),
                "contact_name": contact_name,
                "phone": action.get("phone", ""),
                "email": action.get("email", ""),
                "source": resolved_source,
                "status": "new",
                "notes": action.get("notes", ""),
                "assigned_to": assigned_to_id,
                "assigned_to_name": assigned_to_name,
                "added_by": user.get("id", ""),
                "added_by_name": creator_name,
                "created_at": now,
                "updated_at": now,
                "created_by": user.get("id"),
                "activity_log": [log(
                    f"Lead created via AI Chat by {user.get('name','Admin')}"
                    + (f" and assigned to {assigned_to_name}" if assigned_to_name else "")
                )],
            }
            if assigned_to_id:
                lead_doc["assigned_by"] = user.get("id")
                lead_doc["assigned_at"] = now
            if action.get("program_type"):
                lead_doc["program_type"] = action["program_type"]
            if action.get("training_type"):
                lead_doc["training_type"] = action["training_type"]
            if action.get("price_per_student"):
                try:
                    lead_doc["price_per_student"] = float(str(action["price_per_student"]).replace(",", "").replace("₹", "").strip())
                except Exception:
                    pass
            await db.school_inquiries.insert_one(lead_doc)
            badge = ""
            notif_status = None
            if assigned_to_id and assigned_doc:
                sname = action.get("school_name", "")
                notif_payload = {
                    "id": new_id,
                    "ticket_number": f"LEAD-{new_id[:6].upper()}",
                    "subject": f"New School Lead Assigned: {sname}",
                    "query_type": "school_lead",
                    "inquiry_type": "school",
                    "related_to": "School CRM Lead",
                    "priority": "high",
                    "name": action.get("contact_name") or sname,
                    "school_name": sname,
                    "phone": action.get("phone", ""),
                    "email": action.get("email", ""),
                    "message": f"New school lead {sname} ({action.get('city', '')}) created and assigned to you via AI Chat.",
                }
                notif_status, badge = await _notify_ai_assignment(
                    item=notif_payload,
                    assignee=assigned_doc,
                    assignee_name=assigned_to_name,
                    item_id=new_id,
                    assigned_by_user=user,
                    cta_path="/admin/schools",
                    inapp_type="lead_assigned",
                    inapp_title="New School Lead Assigned",
                    inapp_message=f"School lead \"{sname}\" was assigned to you.",
                )
            extra_txt = f" and assigned to {assigned_to_name}{badge}" if assigned_to_name else ""
            out = {
                "status": "success",
                "school_id": new_id,
                "school_name": action.get("school_name", ""),
                "detail": f"Lead \"{action.get('school_name')}\" created{extra_txt}",
            }
            if notif_status:
                out["notifications"] = notif_status
            return out

        # ── UPDATE LEAD ──────────────────────────────────────────────
        elif t == "update_lead":
            if not sid:
                return {"status": "error", "detail": "school_id required"}
            raw_fields = action.get("fields", {})

            # Normalize common camelCase → snake_case mistakes by AI
            field_aliases = {
                "TrainingType": "training_type",
                "ProgramType": "program_type",
                "SchoolName": "school_name",
                "ContactName": "contact_name",
                "SkillType": "skill_type",
            }
            raw_fields = {field_aliases.get(k, k): v for k, v in raw_fields.items()}

            updated_assignee_doc = None
            if "assigned_to" in raw_fields or "assigned_to_name" in raw_fields:
                raw_assignee = raw_fields.get("assigned_to") or raw_fields.get("assigned_to_name")
                resolved_aid = await _resolve_team_user_id(str(raw_assignee or ""))
                if not resolved_aid:
                    return {"status": "error", "detail": f"Team member '{raw_assignee}' not found"}
                if not await can_manage_user(user, resolved_aid):
                    return {"status": "error", "detail": "Access denied."}
                updated_assignee_doc = await _fetch_assignee_doc(resolved_aid)
                raw_fields["assigned_to"] = resolved_aid
                if updated_assignee_doc and updated_assignee_doc.get("name"):
                    raw_fields["assigned_to_name"] = updated_assignee_doc["name"].strip()

            fields = {**raw_fields, "updated_at": now}

            # If training_type is being updated, also sync it into onboarding_data
            extra_set = {}
            if "training_type" in raw_fields:
                extra_set["onboarding_data.training_type"] = raw_fields["training_type"]
            if "program_type" in raw_fields:
                extra_set["onboarding_data.program_type"] = raw_fields["program_type"]
            if extra_set:
                fields.update(extra_set)

            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": fields,
                 "$push": {"activity_log": log(f"Fields updated via AI Chat: {', '.join(k for k in raw_fields)}")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}

            badge = ""
            notif_status = None
            if updated_assignee_doc and school_doc:
                sname = school_doc.get("school_name") or action.get("school_name", "")
                aname = (updated_assignee_doc.get("name") or "").strip()
                notif_payload = {
                    "id": sid,
                    "ticket_number": f"LEAD-{sid[:6].upper()}",
                    "subject": f"School Lead Assigned: {sname}",
                    "query_type": "school_lead",
                    "inquiry_type": "school",
                    "related_to": "School CRM Lead",
                    "priority": "high",
                    "name": school_doc.get("contact_name") or sname,
                    "school_name": sname,
                    "phone": school_doc.get("phone", ""),
                    "email": school_doc.get("email", ""),
                    "message": f"School lead {sname} ({school_doc.get('city', '')}) assigned to you via AI Chat.",
                }
                notif_status, badge = await _notify_ai_assignment(
                    item=notif_payload,
                    assignee=updated_assignee_doc,
                    assignee_name=aname,
                    item_id=sid,
                    assigned_by_user=user,
                    cta_path="/admin/schools",
                    inapp_type="lead_assigned",
                    inapp_title="School Lead Assigned",
                    inapp_message=f"School lead \"{sname}\" was assigned to you.",
                )
            out = {"status": "success", "detail": f"Updated: {', '.join(k for k in raw_fields)}{badge}"}
            if notif_status:
                out["notifications"] = notif_status
            return out

        # ── DELETE LEAD ──────────────────────────────────────────────
        elif t == "delete_lead":
            if not sid:
                return {"status": "error", "detail": "school_id required"}
            is_admin = user.get("role") in ("admin", "super_admin")
            if not is_admin and school_doc:
                can_del = (
                    school_doc.get("created_by") == user.get("id")
                    or school_doc.get("added_by") == user.get("id")
                    or school_doc.get("assigned_to") == user.get("id")
                    or await can_manage_user(user, school_doc.get("assigned_to"))
                    or await can_manage_user(user, school_doc.get("created_by"))
                )
                if not can_del:
                    return {"status": "error", "detail": "Access denied."}
            res = await db.school_inquiries.delete_one({"id": sid})
            if res.deleted_count == 0:
                return {"status": "error", "detail": "School not found"}
            return {"status": "success", "detail": "Lead deleted"}

        # ── CHANGE STATUS ────────────────────────────────────────────
        elif t == "change_status":
            if not sid:
                return {"status": "error", "detail": "school_id required"}
            new_status = action.get("status", "")
            VALID_STATUSES = {"new", "meeting_done", "converted", "active", "renewal_meeting", "renewed", "lost", "lost_lead", "archived"}
            if new_status not in VALID_STATUSES:
                return {"status": "error", "detail": f"Invalid status '{new_status}'. Valid values: {', '.join(sorted(VALID_STATUSES))}. For follow-ups use schedule_followup instead."}
            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": {"status": new_status, "updated_at": now},
                 "$push": {"activity_log": log(f"Status changed to '{new_status}' via AI Chat")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}
            return {"status": "success", "detail": f"Status → \"{new_status}\""}

        # ── ADD NOTE ─────────────────────────────────────────────────
        elif t == "add_note":
            if not sid:
                return {"status": "error", "detail": "school_id required"}
            note = action.get("note", "")
            # Append note to both notes field and activity log
            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": {"notes": note, "updated_at": now},
                 "$push": {"activity_log": log(f"Note added via AI Chat: {note[:80]}")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}
            return {"status": "success", "detail": "Note saved"}

        # ── CONVERT LEAD ─────────────────────────────────────────────
        elif t == "convert_lead":
            if not sid:
                return {"status": "error", "detail": "school_id required"}

            # Parse conversion amount
            lead_value = None
            if action.get("conversion_amount"):
                try:
                    lead_value = float(
                        str(action["conversion_amount"]).replace(",", "").replace("₹", "").strip()
                    )
                except ValueError:
                    pass

            # Build/merge onboarding_data
            existing = await db.school_inquiries.find_one({"id": sid}, {"_id": 0, "onboarding_data": 1, "onboarding_workflow": 1})
            merged_onboard = dict((existing or {}).get("onboarding_data") or {})

            gst_type = action.get("gst_type") or merged_onboard.get("gst_type") or "exclusive_18"
            state = action.get("state") or merged_onboard.get("state") or ""
            total_amount = lead_value or merged_onboard.get("total_amount") or 0

            # Build payment tranches
            ai_tranches = action.get("payment_tranches") or []
            if ai_tranches:
                built_tranches = []
                for tr in ai_tranches:
                    pct = float(tr.get("percentage") or 100)
                    amt = round(total_amount * pct / 100, 2) if total_amount else 0
                    built_tranches.append({
                        "percentage": pct,
                        "amount": amt,
                        "date": tr.get("date") or "",
                        "notes": tr.get("notes") or "",
                        "status": "pending",
                    })
                merged_onboard["payment_tranches"] = built_tranches
            elif not merged_onboard.get("payment_tranches") and total_amount:
                merged_onboard["payment_tranches"] = [{
                    "percentage": 100,
                    "amount": total_amount,
                    "date": "",
                    "notes": "",
                    "status": "pending",
                }]

            merged_onboard["gst_type"] = gst_type
            if state:
                merged_onboard["state"] = state
            if total_amount:
                merged_onboard["total_amount"] = total_amount

            # Build onboarding_workflow if not already present
            from routes.schools import generate_dynamic_onboarding_steps
            import copy
            existing_workflow = (existing or {}).get("onboarding_workflow")
            if not existing_workflow:
                tracking_token = f"oll-{uuid.uuid4().hex[:12]}"
                steps = generate_dynamic_onboarding_steps(merged_onboard, is_renewal=False)
                # Mark MOU as complete since AI-converted schools skip MOU step
                if "mou_signing" in steps:
                    steps["mou_signing"]["completed"] = True
                    steps["mou_signing"]["completed_date"] = now
                onboarding_workflow = {
                    "tracking_token": tracking_token,
                    "started_at": now,
                    "completed_at": None,
                    "current_step": "payment_collection",
                    "is_renewal": False,
                    "steps": steps,
                    "timeline": [
                        {"action": "School Converted via AI Chat", "date": now,
                         "by": user.get("name", user.get("email", "Admin"))}
                    ]
                }
            else:
                onboarding_workflow = existing_workflow

            upd = {
                "status": "converted",
                "updated_at": now,
                "onboarding_data": merged_onboard,
                "onboarding_workflow": onboarding_workflow,
            }
            if state:
                upd["state"] = state
            if lead_value is not None:
                upd["lead_value"] = lead_value

            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": upd,
                 "$push": {"activity_log": log(f"Lead converted via AI Chat. state={state}, gst={gst_type}, tranches={len(merged_onboard.get('payment_tranches',[]))}")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}
            tranche_count = len(merged_onboard.get("payment_tranches") or [])
            return {"status": "success", "detail": f"Marked as converted with onboarding tracker. {tranche_count} payment tranche(s) set. State={state or 'not set'}, GST={gst_type}."}

        # ── SEND EMAIL ───────────────────────────────────────────────
        elif t == "send_email":
            if not sid:
                return {"status": "error", "detail": "school_id required"}
            email_type = action.get("email_type", "introduction")
            to_email = action.get("to_email")

            # For proposal/MOU emails, signal frontend to generate and attach PDF
            if email_type in ("proposal", "mou"):
                school = await db.school_inquiries.find_one({"id": sid}, {"_id": 0})
                to_email = to_email or (school.get("email") if school else None)
                return {
                    "status": "pending_pdf_send",
                    "email_type": email_type,
                    "school_id": sid,
                    "school_name": action.get("school_name") or (school.get("school_name") if school else ""),
                    "to_email": to_email,
                    "detail": f"{'Proposal' if email_type == 'proposal' else 'MOU'} PDF will be generated & emailed by your browser",
                }

            # All other email types — send directly from backend
            from routes.schools import send_crm_email_for_school
            email_data = {"email_type": email_type, "to_email": to_email}
            try:
                result = await send_crm_email_for_school(sid, email_data, user)
                return {"status": "success", "detail": result.get("message", "Email sent")}
            except HTTPException as e:
                return {"status": "error", "detail": e.detail}
            except Exception as e:
                return {"status": "error", "detail": str(e)}

        # ── RAISE TICKET ─────────────────────────────────────────────
        elif t == "raise_ticket":
            ticket_id = str(uuid.uuid4())
            ticket_number = await get_next_ticket_number()

            # Enrich with school contact info if school is referenced
            school = None
            if action.get("school_id") or action.get("school_name"):
                rsid = await _resolve_school_id(action.get("school_id"), action.get("school_name"))
                if rsid:
                    school = await db.school_inquiries.find_one({"id": rsid}, {"_id": 0})

            # Resolve explicit assignee if requested (e.g. "assign it to Yash Limbachiya")
            assigned_to_id = school.get("assigned_to") if school else None
            assigned_to_name = (school.get("assigned_to_name") or "") if school else ""
            assignee_doc = None
            raw_assignee = action.get("assigned_to") or action.get("assigned_to_name")
            if raw_assignee:
                resolved_aid = await _resolve_team_user_id(str(raw_assignee))
                if not resolved_aid:
                    return {"status": "error", "detail": f"Team member '{raw_assignee}' not found"}
                if not await can_manage_user(user, resolved_aid):
                    return {"status": "error", "detail": "Access denied."}
                assignee_doc = await _fetch_assignee_doc(resolved_aid)
                assigned_to_id = resolved_aid
                assigned_to_name = ((assignee_doc or {}).get("name") or str(raw_assignee)).strip()
            elif assigned_to_id:
                assignee_doc = await _fetch_assignee_doc(str(assigned_to_id))
                if assignee_doc and not assigned_to_name:
                    assigned_to_name = (assignee_doc.get("name") or "").strip()

            contact_name = (
                action.get("contact_name")
                or ((school.get("contact_name") or school.get("school_name") or "") if school else "")
                or action.get("school_name", "")
            )
            contact_phone = action.get("phone") or (school.get("phone", "") if school else "")
            contact_email = action.get("email") or (school.get("email", "") if school else "")

            query_doc = {
                "id":               ticket_id,
                "ticket_number":    ticket_number,
                "name":             contact_name,
                "phone":            contact_phone,
                "email":            contact_email,
                "query_type":       "other",
                "related_to":       action.get("related_to", ""),
                "inquiry_type":     "school" if school else "other",
                "message":          action.get("description", ""),
                "query_details":    action.get("description", ""),
                "subject":          action.get("title", "Support Request"),
                "priority":         action.get("priority", "medium"),
                "status":           "open",
                "source":           "ai_chat",
                "school_id":        school.get("id") if school else action.get("school_id"),
                "school_name":      school.get("school_name") if school else action.get("school_name", ""),
                "created_by":       user.get("id"),
                "created_by_name":  user.get("name", "Admin"),
                "viewers":          [],
                "comments":         [],
                "assigned_to":      assigned_to_id,
                "assigned_to_name": assigned_to_name,
                "created_at":       now,
                "updated_at":       now,
            }
            await db.support_queries.insert_one(query_doc)
            badge = ""
            notif_status = None
            if assigned_to_id and assignee_doc:
                notif_status, badge = await _notify_ai_assignment(
                    item=query_doc,
                    assignee=assignee_doc,
                    assignee_name=assigned_to_name,
                    item_id=ticket_id,
                    assigned_by_user=user,
                    cta_path="/admin/support",
                    inapp_type="ticket_assigned",
                    inapp_title=f"Ticket #{ticket_number} Assigned",
                    inapp_message=f"Ticket #{ticket_number}: {action.get('title', 'Support Request')} assigned to you.",
                    deadline=action.get("deadline"),
                )
            assign_txt = f" (assigned to {assigned_to_name}{badge})" if assigned_to_name else ""
            out = {
                "status": "success",
                "detail": f"Ticket #{ticket_number} raised: \"{action.get('title', 'Support Request')}\"{assign_txt}",
                "ticket_id": ticket_id,
                "ticket_number": ticket_number,
            }
            if notif_status:
                out["notifications"] = notif_status
            return out

        # ── ASSIGN TICKET ────────────────────────────────────────────
        elif t in ("assign_ticket", "reassign_ticket"):
            perms = user.get("permissions") or []
            is_admin = (user.get("role") or "").lower() in ("admin", "super_admin")
            if not (is_admin or is_school_admin_or_manager(user) or "support" in perms or "support.view_all" in perms):
                return {"status": "error", "detail": "Access denied."}
            raw_assignee = (
                action.get("assigned_to")
                or action.get("assigned_to_name")
                or action.get("assignee")
                or ""
            )
            assignee_id = await _resolve_team_user_id(str(raw_assignee))
            if not assignee_id:
                return {"status": "error", "detail": f"Team member '{raw_assignee}' not found"}
            if not await can_manage_user(user, assignee_id):
                return {"status": "error", "detail": "Access denied."}
            assignee_doc = await _fetch_assignee_doc(assignee_id)
            assignee_name = ((assignee_doc or {}).get("name") or str(raw_assignee)).strip()

            tk = None
            if action.get("ticket_id"):
                tk = await db.support_queries.find_one({"id": action["ticket_id"]}, {"_id": 0})
            if not tk and action.get("ticket_number"):
                tnum = re.sub(r"[^0-9]", "", str(action["ticket_number"]))
                if tnum:
                    tk = await db.support_queries.find_one(
                        {"$or": [{"ticket_number": tnum}, {"ticket_number": int(tnum)}]},
                        {"_id": 0},
                    )
            if not tk and action.get("title"):
                tk = await db.support_queries.find_one(
                    {"subject": {"$regex": re.escape(action["title"].strip()), "$options": "i"}},
                    {"_id": 0},
                )
            if not tk:
                return {"status": "error", "detail": "Ticket not found"}

            old_uid = tk.get("assigned_to")
            if old_uid and str(old_uid) != str(assignee_id):
                if not await _can_unassign(user, "ticket", old_uid):
                    return {"status": "error", "detail": "Access denied."}

            await db.support_queries.update_one(
                {"id": tk["id"]},
                {"$set": {"assigned_to": assignee_id, "assigned_to_name": assignee_name, "updated_at": now}},
            )
            tlabel = tk.get("ticket_number") or tk["id"][:8]
            notif_status, badge = await _notify_ai_assignment(
                item={**tk, "assigned_to": assignee_id, "assigned_to_name": assignee_name},
                assignee=assignee_doc,
                assignee_name=assignee_name,
                item_id=tk["id"],
                assigned_by_user=user,
                cta_path="/admin/support",
                inapp_type="ticket_assigned",
                inapp_title=f"Ticket #{tlabel} Assigned",
                inapp_message=f"Ticket #{tlabel}: {tk.get('subject') or tk.get('name') or 'Support Request'} assigned to you.",
                deadline=action.get("deadline"),
            )
            return {
                "status": "success",
                "ticket_id": tk["id"],
                "ticket_number": str(tk.get("ticket_number") or ""),
                "notifications": notif_status,
                "detail": f"Ticket #{tlabel} assigned to {assignee_name}{badge}",
            }

        # ── UNASSIGN TICKET ──────────────────────────────────────────
        elif t == "unassign_ticket":
            perms = user.get("permissions") or []
            is_admin = (user.get("role") or "").lower() in ("admin", "super_admin")
            if not (is_admin or is_school_admin_or_manager(user) or "support" in perms or "support.view_all" in perms):
                return {"status": "error", "detail": "Access denied."}
            tk = None
            if action.get("ticket_id"):
                tk = await db.support_queries.find_one({"id": action["ticket_id"]}, {"_id": 0})
            if not tk and action.get("ticket_number"):
                tnum = re.sub(r"[^0-9]", "", str(action["ticket_number"]))
                if tnum:
                    tk = await db.support_queries.find_one(
                        {"$or": [{"ticket_number": tnum}, {"ticket_number": int(tnum)}]},
                        {"_id": 0},
                    )
            if not tk and action.get("title"):
                tk = await db.support_queries.find_one(
                    {"subject": {"$regex": re.escape(action["title"].strip()), "$options": "i"}},
                    {"_id": 0},
                )
            if not tk:
                return {"status": "error", "detail": "Ticket not found"}

            old_uid = tk.get("assigned_to")
            old_name = tk.get("assigned_to_name") or ""
            if not await _can_unassign(user, "ticket", old_uid):
                return {"status": "error", "detail": "Access denied."}

            tlabel = tk.get("ticket_number") or tk["id"][:8]
            await db.support_queries.update_one(
                {"id": tk["id"]},
                {
                    "$set": {"assigned_to": None, "assigned_to_name": "", "updated_at": now},
                    "$push": {"comments": {
                        "id": str(uuid.uuid4()),
                        "text": f"Ticket unassigned (was {old_name or 'assigned'}) via AI Chat",
                        "by": user.get("name", "Admin"),
                        "created_at": now,
                    }},
                },
            )
            was_txt = f" (removed {old_name})" if old_name else ""
            return {
                "status": "success",
                "ticket_id": tk["id"],
                "ticket_number": str(tk.get("ticket_number") or ""),
                "detail": f"Ticket #{tlabel} unassigned{was_txt}",
            }

        # ── UPDATE TICKET ────────────────────────────────────────────
        elif t in ("update_ticket", "close_ticket", "resolve_ticket"):
            tk = None
            if action.get("ticket_id"):
                tk = await db.support_queries.find_one({"id": action["ticket_id"]}, {"_id": 0})
            if not tk and action.get("ticket_number"):
                tnum = re.sub(r"[^0-9]", "", str(action["ticket_number"]))
                if tnum:
                    tk = await db.support_queries.find_one(
                        {"$or": [{"ticket_number": tnum}, {"ticket_number": int(tnum)}]},
                        {"_id": 0},
                    )
            if not tk and action.get("title"):
                tk = await db.support_queries.find_one(
                    {"subject": {"$regex": re.escape(action["title"].strip()), "$options": "i"}},
                    {"_id": 0},
                )
            if not tk:
                return {"status": "error", "detail": "Ticket not found"}

            upd: dict = {"updated_at": now}
            new_status = action.get("status") or ("closed" if t == "close_ticket" else ("resolved" if t == "resolve_ticket" else None))
            if new_status:
                upd["status"] = new_status
            if action.get("priority"):
                upd["priority"] = action["priority"]
            push_ops: dict = {}
            if action.get("comment"):
                push_ops["comments"] = {
                    "id": str(uuid.uuid4()),
                    "text": action["comment"],
                    "by": user.get("name", "Admin"),
                    "created_at": now,
                }
            ops: dict = {"$set": upd}
            if push_ops:
                ops["$push"] = push_ops
            await db.support_queries.update_one({"id": tk["id"]}, ops)
            return {
                "status": "success",
                "ticket_id": tk["id"],
                "detail": f"Ticket #{tk.get('ticket_number') or tk['id'][:8]} updated ({upd.get('status') or 'updated'})",
            }

        # ── SCHEDULE MEETING ─────────────────────────────────────────
        elif t == "schedule_meeting":
            sid = await _resolve_school_id(sid, action.get("school_name"))
            if not sid:
                return {"status": "error", "detail": "school_id required (school not found by name either)"}
            fields = {"updated_at": now, "meeting_scheduled": True}
            if action.get("meeting_date"):
                fields["meeting_date"] = action["meeting_date"]
            if action.get("meeting_time"):
                fields["meeting_time"] = action["meeting_time"]
            if action.get("meeting_type"):
                fields["meeting_type"] = action["meeting_type"]
            if action.get("meeting_mode"):
                fields["meeting_mode"] = action["meeting_mode"]
            # Reset reminder flags so new reminders can fire
            fields["reminder_24h_sent"] = False
            fields["reminder_2h_sent"] = False
            fields["reminder_1h_sent"] = False
            detail = f"Meeting scheduled on {action.get('meeting_date', '?')} at {action.get('meeting_time', 'TBD')}"
            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": fields,
                 "$push": {"activity_log": log(detail + " via AI Chat")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}
            return {"status": "success", "detail": detail}

        # ── SCHEDULE FOLLOW-UP ───────────────────────────────────────
        elif t == "schedule_followup":
            sid = await _resolve_school_id(sid, action.get("school_name"))
            if not sid:
                return {"status": "error", "detail": "school_id required (school not found by name either)"}
            fields = {"updated_at": now}
            if action.get("followup_date"):
                fields["followup_date"] = action["followup_date"]
            if action.get("followup_comment"):
                fields["followup_comment"] = action["followup_comment"]
            detail = f"Follow-up scheduled on {action.get('followup_date', '?')}"
            if action.get("followup_comment"):
                detail += f" — {action['followup_comment']}"
            res = await db.school_inquiries.update_one(
                {"id": sid},
                {"$set": fields,
                 "$push": {"activity_log": log(detail + " via AI Chat")}}
            )
            if res.matched_count == 0:
                return {"status": "error", "detail": "School not found"}
            return {"status": "success", "detail": detail}

        # ── GENERATE PROPOSAL — save data to DB, then trigger frontend PDF ──
        elif t == "generate_proposal":
            sid = await _resolve_school_id(sid, action.get("school_name"))
            proposal_raw = action.get("data") or {}
            ai_grade_pricing = proposal_raw.get("grade_pricing", [])

            if sid:
                # Always fetch existing school data first
                existing = await db.school_inquiries.find_one({"id": sid}, {"_id": 0, "onboarding_data": 1})
                merged_onboard = dict(existing.get("onboarding_data") or {})

                # Protect existing grade_pricing ONLY when AI did not pass explicit pricing
                existing_gp = merged_onboard.get("grade_pricing") or []
                has_ai_pricing = any(
                    float(g.get("price_per_student") or g.get("price") or 0) > 0
                    for g in (ai_grade_pricing or [])
                )
                has_real_pricing = any(
                    float(g.get("price_per_student") or g.get("price") or 0) > 0
                    for g in existing_gp
                ) if existing_gp else False

                if has_ai_pricing:
                    grade_pricing = ai_grade_pricing
                elif has_real_pricing:
                    grade_pricing = existing_gp
                else:
                    grade_pricing = ai_grade_pricing

                # Default grades to Jr. Kg – 10th when not specified or only "All"
                all_grade_labels = [str(g.get("grade","")).strip().lower() for g in grade_pricing]
                is_default_all = (not grade_pricing) or (all_grade_labels == ["all"])

                if grade_pricing:
                    def _ordinal(n):
                        try:
                            i = int(str(n).strip().split("-")[0])
                            sfx = "th" if 11 <= i % 100 <= 13 else {1:"st",2:"nd",3:"rd"}.get(i%10,"th")
                            return f"{i}{sfx}"
                        except Exception:
                            return str(n)

                    all_grades = [str(g.get("grade","")).strip() for g in grade_pricing if g.get("grade")]

                    if is_default_all:
                        grades_from = proposal_raw.get("grades_from") or "Jr. Kg"
                        grades_to   = proposal_raw.get("grades_to")   or "10th"
                        # Replace "All" grade label with proper range in the fee table
                        price_per_student = grade_pricing[0].get("price_per_student", 500) if grade_pricing else 500
                        students = grade_pricing[0].get("students", 500) if grade_pricing else 500
                        grade_pricing = [{"grade": f"{grades_from} - {grades_to}", "students": students, "price_per_student": price_per_student}]
                    else:
                        grades_from = proposal_raw.get("grades_from") or (_ordinal(all_grades[0]) if all_grades else "Jr. Kg")
                        grades_to   = proposal_raw.get("grades_to")   or (_ordinal(all_grades[-1]) if all_grades else "10th")

                    min_students = proposal_raw.get("min_students") or sum(int(g.get("students",0) or 0) for g in grade_pricing) or 800

                    # Extract offering, training type, and program type from AI data
                    offering = (proposal_raw.get("offering") or merged_onboard.get("offering") or "").strip()
                    course_type = (proposal_raw.get("course_type") or merged_onboard.get("course_type") or "").strip()
                    pricing_unit = (proposal_raw.get("pricing_unit") or merged_onboard.get("pricing_unit") or "").strip()
                    is_fs_prop = any(
                        tok in f"{offering} {course_type}".lower()
                        for tok in ("future_skills", "future skills", "future-skills", "ict")
                    )
                    default_prog = "per_student" if is_fs_prop else "lab_setup"
                    training_type = proposal_raw.get("training_type") or merged_onboard.get("training_type") or "teacher_training"
                    program_type  = proposal_raw.get("program_type")  or (default_prog if is_fs_prop else merged_onboard.get("program_type")) or default_prog

                    proposal_data = {
                        "grade_pricing":   grade_pricing,
                        "grades_from":     grades_from,
                        "grades_to":       grades_to,
                        "min_students":    min_students,
                        "pricing_type":    proposal_raw.get("pricing_type", "per_student"),
                        "program_type":    program_type,
                        "training_type":   training_type,
                        "offering":        offering,
                        "course_type":     course_type,
                        "pricing_unit":    pricing_unit,
                        "updated_via_ai":  True,
                    }

                    # Update onboarding_data with training_type, program_type, and grades
                    if has_ai_pricing or not has_real_pricing:
                        merged_onboard["grade_pricing"] = grade_pricing
                    # Always sync these fields to onboarding_data so Edit popup picks them up
                    merged_onboard["training_type"] = training_type
                    merged_onboard["program_type"]  = program_type
                    merged_onboard["grades_from"]   = grades_from
                    merged_onboard["grades_to"]     = grades_to
                    if offering:
                        merged_onboard["offering"] = offering
                    if course_type:
                        merged_onboard["course_type"] = course_type
                    if pricing_unit:
                        merged_onboard["pricing_unit"] = pricing_unit

                    await db.school_inquiries.update_one(
                        {"id": sid},
                        {"$set": {
                            "proposal_data":  proposal_data,
                            "onboarding_data": merged_onboard,
                            "training_type":   training_type,
                            "updated_at": now,
                        },
                        "$push": {"activity_log": log(f"Proposal data saved via AI: {grades_from} to {grades_to}, {len(grade_pricing)} grade(s), training={training_type}, program={program_type}, existing_pricing_preserved={has_real_pricing}")}}
                    )
            else:
                proposal_data = {}

            return {"status": "frontend_action",
                    "detail": f"Proposal data saved. PDF will be generated in your browser.",
                    "school_id": sid,
                    "proposal_data": proposal_data if sid else {}}

        # ── GENERATE MOU — save data to DB, then trigger frontend PDF ────
        elif t == "generate_mou":
            sid = await _resolve_school_id(sid, action.get("school_name"))
            mou_raw = action.get("data") or {}
            ai_grade_pricing = mou_raw.get("grade_pricing", [])

            if sid:
                # Always fetch existing school data first
                existing = await db.school_inquiries.find_one({"id": sid}, {"_id": 0, "onboarding_data": 1})
                merged = dict(existing.get("onboarding_data") or {})

                # Protect existing grade_pricing: only use AI-provided pricing if no pricing exists yet
                existing_gp = merged.get("grade_pricing") or []
                has_real_pricing = any(
                    float(g.get("price_per_student") or g.get("price") or 0) > 0
                    for g in existing_gp
                ) if existing_gp else False

                if has_real_pricing:
                    grade_pricing = existing_gp
                else:
                    grade_pricing = ai_grade_pricing

                if grade_pricing:
                    def _ordinal(n):
                        try:
                            i = int(str(n).strip().split("-")[0])
                            sfx = "th" if 11 <= i % 100 <= 13 else {1:"st",2:"nd",3:"rd"}.get(i%10,"th")
                            return f"{i}{sfx}"
                        except Exception:
                            return str(n)

                    all_grades = [str(g.get("grade","")).strip() for g in grade_pricing if g.get("grade")]
                    all_grade_labels_mou = [str(g.get("grade","")).strip().lower() for g in grade_pricing]
                    is_default_all_mou = (all_grade_labels_mou == ["all"])

                    if is_default_all_mou:
                        grades_from = mou_raw.get("grades_from") or "Jr. Kg"
                        grades_to   = mou_raw.get("grades_to")   or "10th"
                        price_per_student_mou = grade_pricing[0].get("price_per_student", 500) if grade_pricing else 500
                        students_mou = grade_pricing[0].get("students", 500) if grade_pricing else 500
                        grade_pricing = [{"grade": "Jr. Kg - 10th", "students": students_mou, "price_per_student": price_per_student_mou}]
                    else:
                        grades_from = mou_raw.get("grades_from") or (_ordinal(all_grades[0]) if all_grades else "Jr. Kg")
                        grades_to   = mou_raw.get("grades_to")   or (_ordinal(all_grades[-1]) if all_grades else "10th")

                    min_students = mou_raw.get("min_students") or sum(int(g.get("students",0) or 0) for g in grade_pricing) or 800

                    training_type_mou = mou_raw.get("training_type") or merged.get("training_type") or "both"
                    program_type_mou  = mou_raw.get("program_type")  or merged.get("program_type")  or "lab_setup"

                    merged.update({
                        "grades_from":        grades_from,
                        "grades_to":          grades_to,
                        "min_students":       min_students,
                        "pricing_type":       mou_raw.get("pricing_type", "per_student"),
                        "program_type":       program_type_mou,
                        "training_type":      training_type_mou,
                        "program_start_date": mou_raw.get("program_start_date", ""),
                        "updated_via_ai":     True,
                    })
                    # Only write grade_pricing back if we're NOT overwriting existing data
                    if not has_real_pricing:
                        merged["grade_pricing"] = grade_pricing

                    await db.school_inquiries.update_one(
                        {"id": sid},
                        {"$set": {
                            "onboarding_data": merged,
                            "updated_at": now,
                        },
                        "$push": {"activity_log": log(f"MOU data saved via AI: {grades_from} to {grades_to}, {len(grade_pricing)} grade(s), existing_pricing_preserved={has_real_pricing}")}}
                    )
            return {"status": "frontend_action",
                    "detail": "MOU data saved. PDF will be generated in your browser.",
                    "school_id": sid}

        # ── GENERATE INVOICE — return payment data for frontend to generate with same Orders PDF ──
        elif t == "generate_invoice":
            sid = await _resolve_school_id(sid, action.get("school_name"))
            if not sid:
                return {"status": "error", "detail": "Could not find school"}

            school = await db.school_inquiries.find_one({"id": sid}, {"_id": 0})
            if not school:
                return {"status": "error", "detail": "School not found"}

            od = school.get("onboarding_data") or {}
            tranches = od.get("payment_tranches") or []
            tranche_index = int(action.get("tranche_index") or 0)
            send_email = bool(action.get("send_email", False))

            if not tranches:
                return {"status": "error", "detail": f"{school.get('school_name')} has no payment tranches configured"}
            if tranche_index >= len(tranches):
                tranche_index = 0  # fallback to first tranche

            tranche = tranches[tranche_index]
            school_name = school.get("school_name", "School")

            # Build the payment-like object the frontend invoice generator expects
            payment_id = f"pay-{sid}-{tranche_index}"
            payment = {
                "id": payment_id,
                "school_id": sid,
                "school_name": school_name,
                "tranche_index": tranche_index,
                "tranche_info": f"Tranche {tranche_index + 1}" + (f" ({tranche.get('percentage')}%)" if tranche.get("percentage") else ""),
                "amount": float(tranche.get("amount") or 0),
                "due_date": tranche.get("date") or None,
                "status": tranche.get("status", "pending"),
                "gst_type": tranche.get("gst_type") or od.get("gst_type") or "exclusive_18",
                "notes": tranche.get("notes", ""),
            }

            await db.school_inquiries.update_one(
                {"id": sid},
                {"$push": {"activity_log": log(f"Invoice generation triggered via AI Chat for Tranche {tranche_index + 1}")}}
            )

            return {
                "status": "frontend_action",
                "detail": f"Invoice ready for {school_name}, Tranche {tranche_index + 1}",
                "school_id": sid,
                "school_name": school_name,
                "payment": payment,
                "send_email": send_email,
            }

        else:
            # ── TASKS & PROJECTS (My Space) ─────────────────────────
            result = await _execute_tasks_projects(action, user, log, now)
            if result is not None:
                return result
            return {"status": "skipped", "detail": f"Unknown action: {t}"}

    except Exception as exc:
        return {"status": "error", "detail": str(exc)}


# ─────────────────────────────────────────────────────────────────────────────
# ROUTES
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/ai-chat/message")
async def chat_message(payload: dict, user: dict = Depends(get_current_user)):
    session_id = payload.get("session_id") or str(uuid.uuid4())
    user_text = (payload.get("message") or "").strip()
    # Optional attached images (base64, data URLs or vendor file urls).
    # Each item: {"content_type": "image/png", "data_base64": "<...>",
    #             "filename": "whiteboard.jpg"}  — frontend sends from the paperclip
    attachments = payload.get("attachments") or []
    if not user_text and not attachments:
        raise HTTPException(status_code=400, detail="Message or an image is required")
    # If the user ONLY attached images, give the LLM a nudge to actually look at them.
    if not user_text and attachments:
        n = len(attachments)
        subj = "an image" if n == 1 else f"{n} images"
        user_text = (
            f"I've attached {subj}. Extract every detail (names, phones, emails, "
            "school names, dates, amounts, requests) and IMMEDIATELY emit the "
            "right action (create_lead / create_task / raise_ticket / add_note / "
            "schedule_followup). Do NOT ask me to confirm — just do it and tell me "
            "what you did."
        )
    return await run_ai_chat_turn(
        session_id=session_id,
        user_text=user_text,
        user=user,
        attachments=attachments,
    )


async def run_ai_chat_turn(session_id: str, user_text: str, user: dict, attachments: list | None = None) -> dict:
    """Core AI-chat turn — extracted from the HTTP route so non-HTTP callers
    (e.g. the Twilio WhatsApp webhook) can invoke the same logic without
    round-tripping through FastAPI. Returns
    ``{"session_id", "message", "actions"}``.
    """
    from routes.groq_client import groq_chat, GroqConfigError, GroqAPIError


    # ── Pronoun resolution: inject last-acted entity (ticket/lead/task) ────
    PRONOUN_PATTERNS = re.compile(
        r'\b(this|it|the same|that school|that ticket|this ticket|for this|same school|this one|the lead|this lead|this school|this task|that task|same one)\b',
        re.IGNORECASE
    )
    enriched_text = user_text
    if PRONOUN_PATTERNS.search(user_text):
        session_doc = await db.ai_chat_sessions.find_one(
            {"session_id": session_id}, {"_id": 0, "messages": 1}
        )
        messages_hist = (session_doc or {}).get("messages", [])

        last_ref = None
        for msg in reversed(messages_hist[-20:]):
            # 1. Check most recent action cards first (ticket / school lead / franchise lead / task)
            for action in reversed(msg.get("actions") or []):
                if not isinstance(action, dict):
                    continue
                ex = action.get("execution") or {}
                tnum = ex.get("ticket_number") or action.get("ticket_number")
                tid = ex.get("ticket_id") or action.get("ticket_id")
                if tnum or tid:
                    last_ref = f"Support Ticket #{tnum}" if tnum else f"Support Ticket (id:{tid})"
                    break
                sn = ex.get("school_name") or action.get("school_name")
                if sn:
                    last_ref = f'School CRM lead "{sn}"'
                    break
                ln = action.get("lead_name")
                if ln:
                    last_ref = f'Franchise CRM lead "{ln}"'
                    break
                tt = action.get("task_title") or action.get("title")
                task_id = ex.get("task_id") or action.get("task_id")
                if task_id:
                    last_ref = f'Task "{tt or ""}" (id:{task_id})'
                    break
            if last_ref:
                break

        if not last_ref:
            known_schools = await db.school_inquiries.find({}, {"_id": 0, "school_name": 1}).to_list(200)
            known_names = [s.get("school_name", "") for s in known_schools if s.get("school_name")]
            for msg in reversed(messages_hist[-20:]):
                content = msg.get("content", "")
                for school_name in known_names:
                    if school_name and school_name.lower() in content.lower():
                        last_ref = f'School CRM lead "{school_name}"'
                        break
                if last_ref:
                    break

        if last_ref:
            enriched_text = f'[Context: the user is referring to {last_ref} based on conversation history]\n{user_text}'

    # ── "query" → raise_ticket hint ──────────────────────────────────────
    # In Indian CRM parlance a "query" IS a support ticket. If the admin
    # types "add query" / "raise query" / "log a query" / "create a query"
    # / "support query", explicitly tell the LLM to emit `raise_ticket` so
    # it doesn't fabricate a "QUERY ADDED TO TICKET #TECH-xxx" narrative
    # without actually executing anything.
    _QUERY_RE = re.compile(
        r'\b(?:add|raise|log|create|note|file|open|submit|send)\s+(?:a\s+|this\s+(?:as\s+a\s+)?)?quer(?:y|ies)\b'
        r'|\bquery\s+(?:this|it|for\s+)',
        re.IGNORECASE,
    )
    if _QUERY_RE.search(user_text or ""):
        enriched_text = (
            "[The user said 'query' — in Indian support parlance this means a "
            "support TICKET. Emit a `raise_ticket` action with the full details "
            "from the (replayed) image or message. Do NOT invent a ticket ID "
            "like '#TECH-002' — the backend assigns the real ID after you "
            "emit the action.]\n" + enriched_text
        )

    # Load prior conversation history first so query-aware context can match
    # schools/people referenced in recent turns too.
    prior = await db.ai_chat_sessions.find_one(
        {"session_id": session_id}, {"_id": 0, "messages": 1},
    )
    prior_messages = ((prior or {}).get("messages") or [])
    recent_hint = " ".join(
        str(m.get("content") or "") for m in prior_messages[-4:]
    ) + " " + enriched_text

    # Build compact, query-aware system prompt (fits comfortably inside Groq TPM limits)
    crm_ctx = await _crm_context(user, query_hint=recent_hint)
    tp_ctx  = await _tasks_projects_context(user, query_hint=recent_hint, current_query=user_text)
    system = AI_SYSTEM_PROMPT + crm_ctx + tp_ctx

    initial_messages: list[dict] = []
    for m in prior_messages[-14:]:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role == "assistant":
            # Reconstruct the JSON shape of past assistant turns so the LLM sees
            # its own prior output as valid structured JSON (not plain prose).
            # Without this, Claude mirrors the plain-text format of recent
            # messages and stops emitting the actions[] array.
            shadow_actions = []
            for a in (m.get("actions") or []):
                if isinstance(a, dict):
                    shadow_actions.append(
                        {k: v for k, v in a.items() if k != "execution"}
                    )
            try:
                content = json.dumps(
                    {"message": content, "actions": shadow_actions},
                    ensure_ascii=False,
                )
            except Exception:
                pass
            initial_messages.append({"role": role, "content": content})
        elif role == "user" and content:
            initial_messages.append({"role": role, "content": content})

    # ── IMAGE CARRY-FORWARD ──────────────────────────────────────────────
    # If this turn has no fresh attachments but the admin's IMMEDIATELY
    # previous turn uploaded images (e.g. they uploaded a WhatsApp screenshot,
    # then typed "raise ticket" to correct the classification), replay those
    # images on this turn so the vision model can re-read them. Without this
    # the LLM responds with "I don't have the image available" and emits a
    # payload full of nulls.
    _replayed_images = False
    if not attachments:
        for m in reversed(prior_messages):
            if m.get("role") == "user":
                prev_atts = m.get("attachments") or []
                if prev_atts:
                    attachments = [
                        {
                            "content_type": a.get("content_type") or "image/png",
                            "data_base64": a.get("data_base64") or "",
                            "filename": a.get("filename") or "upload",
                        }
                        for a in prev_atts
                        if (a.get("data_base64") or "").strip()
                    ]
                    if attachments:
                        _replayed_images = True
                        logging.info(
                            "ai_chat: replaying %d image(s) from prior turn for session %s",
                            len(attachments), session_id,
                        )
                break

    if _replayed_images:
        enriched_text = (
            f"[The admin's previous turn uploaded {len(attachments)} image(s) which "
            f"have been re-attached to THIS turn for you. Treat them as fully "
            f"available — read every detail, classify, and emit exactly ONE action. "
            f"NEVER say the image is missing. "
            f"RESPOND ONLY WITH VALID JSON matching the exact format "
            f'{{"message":"...","actions":[{{"type":"raise_ticket",...}}]}} — '
            f"no markdown, no plain prose, no code fences.]\n{enriched_text}"
        )

    # LLM call via Groq API (supports text, Llama 4 Scout vision, and JSON output).
    image_parts = []
    for att in (attachments or []):
        ctype = (att.get("content_type") or "image/png").strip() or "image/png"
        data_b64 = (att.get("data_base64") or "").strip()
        if not data_b64:
            continue
        if data_b64.startswith("data:"):
            try:
                _, _, data_b64 = data_b64.partition(",")
            except Exception:
                continue
        image_parts.append({"content_type": ctype, "data_base64": data_b64})

    try:
        raw = await groq_chat(
            user_text=enriched_text,
            system_message=system,
            history=initial_messages or None,
            images=image_parts or None,
            response_mime_type="application/json",
            temperature=0.2,
            max_output_tokens=4096,
            timeout=60.0,
        )
    except GroqConfigError:
        raise HTTPException(
            status_code=503,
            detail="AI Chat is not configured on the server yet.",
        )
    except GroqAPIError as e:
        logging.error("AI Chat Groq call failed: %s", e)
        raise HTTPException(
            status_code=503,
            detail="AI service is temporarily unavailable. Please try again shortly.",
        )

    # Parse response
    parsed = _parse_response(raw)
    message = parsed.get("message", raw)
    actions = parsed.get("actions", [])

    # ── Hallucination guard ──────────────────────────────────────────────
    # The LLM has been caught (a) writing an "ACTIONS COMPLETED" narrative,
    # (b) writing "TICKET RAISED #TECH-002" style completion claims,
    # (c) pasting raw JSON action payloads in markdown fences, and
    # (d) saying "I can emit the action payload you asked for" instead of
    # actually emitting the action — all while the actions[] array is empty.
    # The frontend only renders chips from the array, so the admin sees
    # "completed" text but nothing is written to Mongo. We detect any of
    # these patterns and overwrite the message with a plain warning.
    _entities = r'(?:lead|ticket|task|follow[- ]?up|meeting|note|proposal|invoice|mou|project|role|quer(?:y|ies))s?'
    _verbs = r'(?:created|raised|scheduled|added|updated|assigned|reassigned|unassigned|emitted|generated|opened|logged)'
    narrative_patterns = [
        r'actions?\s+(?:completed|taken|performed|executed)',
        rf'{_verbs}\s+{_entities}',           # "Created Lead", "Raised Ticket", "Added Query"
        rf'{_entities}\s+{_verbs}',           # "LEAD CREATED", "TICKET RAISED", "QUERY ADDED"
        r'query\s+added\s+to\s+ticket',       # "QUERY ADDED TO TICKET #TECH-002"
        r'ticket\s*#\s*[a-z]+-?\d+',          # "Ticket #TECH-002", "#TECH-001" invented IDs
        r'quer(?:y|ies)\s*#\s*[a-z0-9-]+',    # "Query #Q-123" invented IDs
        r'lead\s*id\s*[:#]',
        r'i\s+(?:have|just|will|can|can\'?t)\s+(?:emit|emitted|create|created|raise|raised|add|added|log|logged|assign|assigned|unassign|unassigned)',
        r'action\s+payload',
        r'"\s*action\s*"\s*:\s*"(?:create_|raise_|schedule_|update_|generate_|add_|assign_|unassign_)',  # raw JSON
    ]
    narrative_regex = re.compile("|".join(narrative_patterns), re.IGNORECASE)
    emitted_types = {a.get("type") for a in actions if isinstance(a, dict)}
    emitted_any_write = bool(emitted_types & {
        "create_lead", "update_lead", "assign_lead", "reassign_lead", "unassign_lead", "delete_lead",
        "change_status", "add_note", "convert_lead", "send_email",
        "raise_ticket", "assign_ticket", "reassign_ticket", "unassign_ticket", "update_ticket", "close_ticket", "resolve_ticket",
        "schedule_meeting", "schedule_followup", "generate_proposal", "generate_mou",
        "generate_invoice", "create_task", "update_task", "delete_task", "assign_task", "unassign_task",
        "remind_task", "create_project", "update_project", "delete_project", "assign_role",
    })
    if narrative_regex.search(message or "") and not emitted_any_write:
        # Automatic 1-shot self-correction retry before giving up
        logging.warning(
            "ai_chat hallucination detected — running 1-shot self-correction retry. message=%r",
            (message or "")[:240],
        )
        try:
            retry_raw = await groq_chat(
                user_text=(
                    f"CORRECTION REQUIRED: Your previous reply claimed you performed an action "
                    f"({message[:180]!r}) but your `actions` array was EMPTY, so NOTHING was saved. "
                    f"Re-answer the user's request now as valid JSON `{{\"message\": \"...\", \"actions\": [...]}}` "
                    f"with the exact action object(s) in `actions`.\n\nOriginal user request: {enriched_text}"
                ),
                system_message=system,
                history=initial_messages[-6:] or None,
                images=image_parts or None,
                response_mime_type="application/json",
                temperature=0.1,
                max_output_tokens=2048,
                timeout=45.0,
            )
            retry_parsed = _parse_response(retry_raw)
            if retry_parsed.get("actions"):
                parsed = retry_parsed
                message = parsed.get("message", "")
                actions = parsed.get("actions", [])
                emitted_any_write = True
        except Exception as retry_err:
            logging.warning("ai_chat self-correction retry failed: %s", retry_err)

    if narrative_regex.search(message or "") and not emitted_any_write:
        logging.warning(
            "ai_chat hallucination persisted after retry. attachments=%d message=%r raw=%r",
            len(attachments or []), (message or "")[:300], (raw or "")[:500],
        )
        message = (
            "⚠️ I couldn't commit a real action — nothing was saved to the system. "
            "Please repeat the details (school/person/assignee) and tell me which "
            "action you want: **create lead**, **assign lead**, **raise ticket**, "
            "**create task**, or **assign role**."
        )

    # Execute backend actions, chaining school_id from create_lead to subsequent actions
    results = []
    created_ids: dict = {}  # school_name.lower() → school_id, for newly created leads
    for action in actions:
        # ALWAYS override school_id if school_name matches a lead just created in this batch
        # (prevents stale/hallucinated IDs from corrupting an earlier school).
        if action.get("school_name"):
            name_key = action["school_name"].lower().strip()
            if name_key in created_ids:
                action = {**action, "school_id": created_ids[name_key]}

        exec_result = await _execute(action, user)
        results.append({**action, "execution": exec_result})

        # Track newly created school IDs so later actions in this batch can use them
        if action.get("type") == "create_lead" and exec_result.get("status") == "success":
            name_key = action.get("school_name", "").lower().strip()
            if name_key and exec_result.get("school_id"):
                created_ids[name_key] = exec_result["school_id"]

    # Reconcile human message with actual backend execution outcomes
    if any(r.get("execution", {}).get("detail") == "Access denied." for r in results):
        message = "Access denied."
    elif results:
        ok_details = [
            r["execution"].get("detail")
            for r in results
            if r.get("execution", {}).get("status") in ("success", "frontend_action", "pending_pdf_send")
            and r["execution"].get("detail")
        ]
        err_details = [
            r["execution"].get("detail")
            for r in results
            if r.get("execution", {}).get("status") == "error"
            and r["execution"].get("detail")
        ]
        # Never show raw JSON or empty message when actions were executed
        looks_like_json = (message or "").lstrip().startswith("{") and '"actions"' in (message or "")
        if not (message or "").strip() or looks_like_json:
            if ok_details and not err_details:
                message = "Done:\n" + "\n".join(f"- {d}" for d in ok_details)
            elif ok_details and err_details:
                message = (
                    "Completed:\n" + "\n".join(f"- {d}" for d in ok_details)
                    + "\n\n⚠️ Could not complete:\n" + "\n".join(f"- {d}" for d in err_details)
                )
            elif err_details:
                message = "⚠️ Could not complete the action:\n" + "\n".join(f"- {d}" for d in err_details)
        elif err_details:
            if not ok_details:
                message = "⚠️ Could not complete the action: " + "; ".join(err_details)
            else:
                message = message.rstrip() + "\n\n⚠️ Note: " + "; ".join(err_details)

    # Save to DB for UI history (save original user_text + attachment thumbnails
    # so the chat replay reconstructs what the admin uploaded). When images
    # were REPLAYED from a prior turn (image carry-forward), we don't re-store
    # them on this turn — they already live on the earlier user message.
    now = datetime.now(timezone.utc).isoformat()
    stored_attachments = []
    if not _replayed_images:
        for att in (attachments or []):
            data_b64 = (att.get("data_base64") or "")
            if data_b64.startswith("data:"):
                _, _, data_b64 = data_b64.partition(",")
            # cap at ~1MB base64 (~750KB original) to keep the session doc small
            if len(data_b64) > 1_400_000:
                continue
            stored_attachments.append({
                "content_type": att.get("content_type") or "image/png",
                "data_base64": data_b64,
                "filename": att.get("filename") or "upload",
            })
    await db.ai_chat_sessions.update_one(
        {"session_id": session_id},
        {"$push": {"messages": {"$each": [
            {"id": str(uuid.uuid4()), "role": "user", "content": user_text, "attachments": stored_attachments, "timestamp": now},
            {"id": str(uuid.uuid4()), "role": "assistant", "content": message,
             "actions": results, "timestamp": now}
        ]}},
         "$set": {"updated_at": now, "user_id": user.get("id"), "session_id": session_id}},
        upsert=True
    )

    return {"session_id": session_id, "message": message, "actions": results}


@router.get("/ai-chat/sessions")
async def list_sessions(user: dict = Depends(get_current_user)):
    sessions = await db.ai_chat_sessions.find(
        {"user_id": user.get("id")},
        {"_id": 0, "session_id": 1, "updated_at": 1, "messages": {"$slice": -1}}
    ).sort("updated_at", -1).limit(30).to_list(length=30)
    return {"sessions": sessions}


@router.get("/ai-chat/history/{session_id}")
async def get_history(session_id: str, user: dict = Depends(get_current_user)):
    doc = await db.ai_chat_sessions.find_one({"session_id": session_id}, {"_id": 0})
    return {"messages": doc.get("messages", []) if doc else []}


@router.delete("/ai-chat/session/{session_id}")
async def delete_session(session_id: str, user: dict = Depends(get_current_user)):
    await db.ai_chat_sessions.delete_one({"session_id": session_id})
    return {"success": True}
