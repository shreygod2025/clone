"""Read-only MCP tool definitions covering all OLL Admin Panel modules and CRMs."""
from __future__ import annotations

import asyncio
import base64
import json
import time
from pathlib import Path
from typing import Any, Awaitable, Callable, Literal

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations

from crm_client import CRMClient, CRMError, CRMNotFoundError
from rbac import verify_person_access
from security import (
    ALLOWED_ADMIN_PATH_PREFIXES,
    BLOCKED_ADMIN_PATH_PREFIXES,
    UNTRUSTED_NOTES_NOTICE,
    AuditLogger,
    SlidingWindowRateLimiter,
    clamp_pagination,
    count_results,
    paginate_items,
    parse_date_yyyy_mm_dd,
    pick_fields,
    redact_secrets,
    to_ist_date,
    to_ist_iso,
    to_ist_time,
    validate_admin_get_path,
)
from write_actions import build_write_plan
from write_guard import WriteConfirmationStore

READ_ONLY_ANNOTATIONS = ToolAnnotations(
    read_only_hint=True,
    destructive_hint=False,
    idempotent_hint=True,
    open_world_hint=False,
)

CONFIRMED_WRITE_ANNOTATIONS = ToolAnnotations(
    read_only_hint=False,
    destructive_hint=False,
    idempotent_hint=False,
    open_world_hint=False,
)

_CATALOG_FILE = Path(__file__).resolve().parent / "full_api_catalog.json"
_FULL_API_CATALOG: list[dict[str, Any]] = (
    json.loads(_CATALOG_FILE.read_text(encoding="utf-8"))
    if _CATALOG_FILE.exists()
    else []
)

_SCHOOL_SEARCH_FIELDS = (
    "id",
    "name",
    "area",
    "city",
    "state",
    "stage",
    "owner",
    "contact_person",
    "source_type",
)

_SCHOOL_DETAIL_FIELDS = (
    "id",
    "name",
    "contact_person",
    "contact_role",
    "phone",
    "email",
    "area",
    "city",
    "state",
    "board",
    "student_count",
    "stage",
    "owner",
    "relationship_manager",
    "last_contact",
    "next_step",
    "meeting_date",
    "meeting_time",
    "meeting_mode",
    "followup_date",
    "source_type",
)

_STUDENT_SEARCH_FIELDS = (
    "id",
    "name",
    "phone",
    "email",
    "city",
    "skill_or_program",
    "learning_mode",
    "stage",
    "owner",
    "demo_date",
    "followup_date",
    "source",
    "created_at_ist",
)

_STUDENT_DETAIL_FIELDS = (
    "id",
    "name",
    "learner_type",
    "age_group",
    "phone",
    "email",
    "city",
    "skill",
    "learning_mode",
    "center_name",
    "stage",
    "owner",
    "educator",
    "demo_date",
    "demo_time",
    "followup_date",
    "conversion_amount",
    "sessions_count",
    "last_contact",
    "source",
    "created_at_ist",
)

_FRANCHISE_SEARCH_FIELDS = (
    "id",
    "crm_type",
    "name",
    "phone",
    "email",
    "city",
    "state",
    "stage",
    "owner",
    "occupation",
    "has_space",
    "investment_budget",
    "next_followup_at_ist",
    "scheduled_demo_at_ist",
    "created_at_ist",
)

_FRANCHISE_DETAIL_FIELDS = (
    "id",
    "crm_type",
    "name",
    "phone",
    "email",
    "city",
    "state",
    "stage",
    "owner",
    "occupation",
    "has_space",
    "investment_budget",
    "source",
    "demo_status",
    "followup_status",
    "scheduled_demo_at_ist",
    "next_followup_at_ist",
    "last_contact",
    "activities_count",
    "recent_activities",
)

_REPORT_ENDPOINTS: dict[str, str] = {
    "overview": "/admin/reports/overview",
    "sales_funnel": "/admin/reports/sales-funnel",
    "lead_analytics": "/admin/reports/lead-analytics",
    "educator_metrics": "/admin/reports/educator-metrics",
    "support_metrics": "/admin/reports/support-metrics",
    "user_stages": "/admin/reports/user-stages",
    "b2c_insights": "/admin/reports/b2c-insights",
    "b2b_insights": "/admin/reports/b2b-insights",
    "cashflow": "/admin/reports/cashflow",
    "support_insights": "/admin/reports/support-insights",
    "b2c_consolidated": "/admin/reports/b2c-consolidated",
    "centers_batches": "/admin/reports/centers-batches",
    "revenue_split": "/admin/reports/revenue-split",
    "expenses_summary": "/admin/reports/expenses-summary",
    "departments": "/admin/reports/departments",
    "live_dashboard": "/live-dashboard/snapshot",
    "dashboard_stats": "/dashboard/stats",
    "daily_report_status": "/admin/daily-report/status",
    "data_center_stats": "/data-center/stats",
}

_ORDER_PAYMENT_ENDPOINTS: dict[str, tuple[str, str | None]] = {
    "school_payments": ("/orders/school-payments", None),
    "student_payments": ("/orders/student-payments", None),
    "school_student_payments": ("/orders/school-student-payments", None),
    "summer_camp_payments": ("/orders/summer-camp-payments", None),
    "future_skills_payments": ("/orders/future-skills-payments", None),
    "shop_orders": ("/admin/shop/orders", "orders"),
    "shop_order_stats": ("/admin/shop/orders/stats", None),
    "shop_purchase_orders": ("/admin/shop/purchase-orders", None),
    "shop_products": ("/admin/shop/products", "products"),
    "shop_coupons": ("/admin/shop/coupons", "coupons"),
    "custom_invoices": ("/admin/custom-invoices", "invoices"),
    "payment_status_report": ("/payments/status-report", None),
}

_EXPENSE_SALARY_ENDPOINTS: dict[str, tuple[str, str | None]] = {
    "school_expenses": ("/school-expenses", "expenses"),
    "school_expenses_summary": ("/school-expenses/summary", None),
    "pnl_summary": ("/school-expenses/pnl-summary", None),
    "educator_payments": ("/educator-payments", "payments"),
    "educator_payments_summary": ("/educator-payments/summary", None),
    "salaries": ("/salaries", "salaries"),
    "salaries_summary": ("/salaries/summary", None),
    "team_expenses": ("/expenses", "expenses"),
}

_SUPPORT_TASK_ENDPOINTS: dict[str, tuple[str, str | None]] = {
    "support_queries": ("/support/queries", "queries"),
    "support_counts": ("/support/counts", None),
    "support_tickets": ("/support/tickets", "tickets"),
    "school_queries": ("/support/school-queries", "queries"),
    "tasks": ("/tasks", "tasks"),
    "tasks_feed": ("/tasks/feed", "tasks"),
    "tasks_today": ("/tasks/today", "tasks"),
    "projects": ("/projects", "projects"),
    "field_reports": ("/field-reports", "reports"),
}

_TEAM_EDUCATOR_KPI_ENDPOINTS: dict[str, tuple[str, str | None]] = {
    "team_users": ("/team-users", None),
    "roles": ("/roles", None),
    "center_users": ("/center-users", None),
    "educator_applications": ("/educators/applications", None),
    "educator_onboarding": ("/admin/educators/onboarding-progress", None),
    "educator_interviews": ("/admin/educator-interviews", "sessions"),
    "growth_partners": ("/growth-partners", None),
    "gp_onboarding": ("/gp-onboarding", None),
    "simple_partners": ("/simple-partners", None),
    "kpis_catalog": ("/kpis/catalog", None),
    "team_my_team": ("/team/my-team", None),
}

_PROGRAM_EVENT_ENDPOINTS: dict[str, tuple[str, str | None]] = {
    "summer_camp_bookings": ("/summer-camp/bookings", "bookings"),
    "summer_camp_stats": ("/summer-camp/stats", None),
    "workshops_bookings": ("/workshops/admin/bookings", "bookings"),
    "ai_foundations_bookings": ("/admin/ai-foundations/bookings", "bookings"),
    "ai_foundations_batches": ("/admin/ai-foundations/batches", "batches"),
    "future_skills_trials": ("/admin/future-skills/trials", "trials"),
    "future_skills_subscriptions": ("/admin/future-skills/subscriptions", "subscriptions"),
    "future_skills_centers": ("/admin/future-skills/centers", "centers"),
    "future_skills_batches": ("/admin/future-skills/batches", "batches"),
    "future_skills_renewals": ("/admin/future-skills/renewals", "renewals"),
    "techfest_registrations": ("/admin/techfest/registrations", "registrations"),
    "techfest_submissions": ("/admin/techfest/submissions", "submissions"),
    "techfest_students": ("/admin/techfest/students", "students"),
    "social_media_intern_crm": ("/social-media-intern/crm", "leads"),
    "school_onboarding_tracker": ("/schools/onboarding-tracker", "schools"),
}

_ADMIN_ENDPOINT_CATALOG: dict[str, list[dict[str, str]]] = {
    "schools_b2b_telecalling": [
        {"path": "/schools/inquiries", "description": "List all school CRM inquiries"},
        {"path": "/schools/inquiry/{id}", "description": "Get single school inquiry details"},
        {"path": "/schools/{id}/history", "description": "School history, notes, meetings, and tickets"},
        {"path": "/schools/onboarding-tracker", "description": "School onboarding pipeline tracker"},
        {"path": "/schools/{id}/onboarding", "description": "Detailed onboarding workflow for a school"},
        {"path": "/b2b-crm/leads", "description": "List B2B CRM leads (supports search, status, page, limit)"},
        {"path": "/b2b-crm/tracksheet", "description": "B2B sales activity tracksheet"},
        {"path": "/telecalling/contacts", "description": "Telecalling contacts list"},
        {"path": "/telecalling/calendar", "description": "Telecalling + school meetings & followups calendar"},
        {"path": "/telecalling/reports", "description": "Telecalling performance reports"},
    ],
    "students_programs": [
        {"path": "/students/inquiries", "description": "Student CRM inquiries"},
        {"path": "/students/unified-search", "description": "Unified search across 11 student/payment collections (?q=...)"},
        {"path": "/admin/future-skills/leads", "description": "Future Skills leads"},
        {"path": "/admin/future-skills/trials", "description": "Future Skills booked trials"},
        {"path": "/admin/future-skills/subscriptions", "description": "Future Skills student subscriptions"},
        {"path": "/admin/future-skills/centers", "description": "Future Skills centers"},
        {"path": "/admin/future-skills/batches", "description": "Future Skills batches"},
        {"path": "/admin/future-skills/renewals", "description": "Future Skills renewals"},
        {"path": "/admin/future-skills/reports", "description": "Future Skills reports"},
        {"path": "/summer-camp/bookings", "description": "Summer Camp bookings"},
        {"path": "/workshops/admin/bookings", "description": "Workshop bookings"},
        {"path": "/admin/ai-foundations/bookings", "description": "AI Foundations bookings"},
        {"path": "/batches", "description": "Support/teaching batches"},
        {"path": "/sessions", "description": "Class sessions"},
    ],
    "franchise_partners": [
        {"path": "/franchise-crm/leads", "description": "Franchise CRM leads"},
        {"path": "/franchise-crm/calendar", "description": "Franchise demos, calls, and followups"},
        {"path": "/franchise-crm/reports", "description": "Franchise CRM KPIs & activity report"},
        {"path": "/edupreneur-crm/leads", "description": "Edupreneur CRM leads"},
        {"path": "/edupreneur-crm/analytics", "description": "Edupreneur funnel analytics"},
        {"path": "/growth-partners", "description": "Growth partners list"},
        {"path": "/gp-onboarding", "description": "Growth partner onboarding list"},
        {"path": "/simple-partners", "description": "Simple partners list"},
    ],
    "finance_orders_expenses": [
        {"path": "/orders/school-payments", "description": "School orders and payments"},
        {"path": "/orders/student-payments", "description": "Student payments"},
        {"path": "/orders/school-student-payments", "description": "School-student payments"},
        {"path": "/admin/custom-invoices", "description": "Custom invoices"},
        {"path": "/admin/shop/orders", "description": "OLL Shop orders"},
        {"path": "/admin/shop/products", "description": "OLL Shop products"},
        {"path": "/admin/shop/coupons", "description": "OLL Shop coupons"},
        {"path": "/payments/status-report", "description": "Cashfree payment sync status report"},
        {"path": "/school-expenses", "description": "School expenses"},
        {"path": "/school-expenses/pnl-summary", "description": "School P&L summary"},
        {"path": "/educator-payments", "description": "Educator payments"},
        {"path": "/salaries", "description": "Team/educator salaries"},
        {"path": "/expenses", "description": "Team expense claims"},
    ],
    "support_tasks_team_reports": [
        {"path": "/support/queries", "description": "Support queries/tickets"},
        {"path": "/support/counts", "description": "Support open/resolved counts"},
        {"path": "/tasks", "description": "Internal tasks (pass filter=all for all team tasks; supports project_id, assignee, status)"},
        {"path": "/tasks/feed", "description": "Task feed with counts (pass filter=all; supports project_id, assignee)"},
        {"path": "/tasks/today", "description": "Tasks due today for current user"},
        {"path": "/projects", "description": "Internal projects"},
        {"path": "/field-reports", "description": "Field visit reports"},
        {"path": "/team-users", "description": "Admin & team users"},
        {"path": "/roles", "description": "RBAC roles and permissions"},
        {"path": "/educators/applications", "description": "Educator applications"},
        {"path": "/admin/educators/onboarding-progress", "description": "Educator onboarding progress"},
        {"path": "/kpis/catalog", "description": "KPI catalog"},
        {"path": "/users/{user_id}/performance", "description": "Team member KPI performance"},
        {"path": "/admin/reports/overview", "description": "Admin overview report"},
        {"path": "/live-dashboard/snapshot", "description": "Live operations dashboard snapshot"},
        {"path": "/data-center/search", "description": "Central data center search (?q=...)"},
        {"path": "/admin/techfest/registrations", "description": "Techfest registrations"},
        {"path": "/admin/broadcasts", "description": "Broadcast campaigns"},
        {"path": "/file-management/items", "description": "File management items"},
    ],
    "ai_and_proposals": [
        {"path": "/ai-chat/sessions", "description": "List Groq AI Chat sessions"},
        {"path": "/ai-chat/history/{session_id}", "description": "Get Groq AI Chat conversation history"},
        {"path": "/proposals/{school_id}/share-url", "description": "Get signed public Proposal PDF download URL"},
    ],
}


def _norm_lower(value: Any) -> str:
    return str(value or "").strip().lower()


def _matches_text(needle: str, *haystacks: Any) -> bool:
    if not needle:
        return True
    q = needle.strip().lower()
    return any(q in str(h or "").lower() for h in haystacks)


def _row_matches_search(row: Any, search: str) -> bool:
    if not search:
        return True
    q = search.strip().lower()
    if isinstance(row, dict):
        return any(_row_matches_search(v, q) for v in row.values())
    if isinstance(row, list):
        return any(_row_matches_search(v, q) for v in row)
    return q in str(row or "").lower()


def _extract_items_list(payload: Any, preferred_key: str | None = None) -> list[Any] | None:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if preferred_key and isinstance(payload.get(preferred_key), list):
            return payload[preferred_key]
        for key in (
            "items", "leads", "results", "orders", "payments", "lost", "lost_leads",
            "bookings", "queries", "tickets", "tasks", "projects", "reports",
            "expenses", "salaries", "invoices", "registrations", "submissions",
            "students", "trials", "subscriptions", "centers", "batches", "renewals",
            "schools", "users", "events", "logs", "permissions", "history", "comments",
            "templates", "brochures",
        ):
            if isinstance(payload.get(key), list):
                return payload[key]
        for val in payload.values():
            if isinstance(val, list):
                return val
    return None


def _format_admin_response(
    payload: Any,
    *,
    preferred_key: str | None = None,
    search: str = "",
    page: int = 1,
    limit: int = 20,
    extra_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cleaned = redact_secrets(payload)
    rows = _extract_items_list(cleaned, preferred_key=preferred_key)
    if rows is not None:
        if search:
            rows = [r for r in rows if _row_matches_search(r, search)]
        res = paginate_items(rows, page=page, limit=limit)
        if isinstance(cleaned, dict):
            summary_meta = {
                k: v
                for k, v in cleaned.items()
                if not isinstance(v, list) and k not in ("page", "limit", "total")
            }
            if summary_meta:
                res["meta"] = summary_meta
        if extra_meta:
            res.update(extra_meta)
        return res
    out = {"data": cleaned}
    if extra_meta:
        out.update(extra_meta)
    return out


def _normalize_school_row(doc: dict[str, Any]) -> dict[str, Any]:
    area = doc.get("location") or doc.get("city") or doc.get("address") or ""
    owner = doc.get("assigned_to_name") or doc.get("relationship_manager_name") or doc.get("assigned_to") or ""
    return pick_fields(
        {
            "id": doc.get("id") or "",
            "name": doc.get("school_name") or doc.get("contact_name") or "",
            "area": area,
            "city": doc.get("city") or doc.get("location") or "",
            "state": doc.get("state") or "",
            "stage": doc.get("status") or "new",
            "owner": owner,
            "contact_person": doc.get("contact_name") or "",
            "source_type": "school_inquiry",
        },
        _SCHOOL_SEARCH_FIELDS,
    )


def _normalize_b2b_school_row(doc: dict[str, Any]) -> dict[str, Any]:
    city = doc.get("city") or ""
    state = doc.get("state") or ""
    area = ", ".join(p for p in (city, state) if p)
    return pick_fields(
        {
            "id": doc.get("id") or "",
            "name": doc.get("school_name") or doc.get("organization_name") or doc.get("name") or "",
            "area": area,
            "city": city,
            "state": state,
            "stage": doc.get("status") or "new",
            "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
            "contact_person": doc.get("name") or "",
            "source_type": "b2b_lead",
        },
        _SCHOOL_SEARCH_FIELDS,
    )


def _normalize_student_inquiry(doc: dict[str, Any]) -> dict[str, Any]:
    return pick_fields(
        {
            "id": doc.get("id") or "",
            "name": doc.get("name") or "",
            "phone": doc.get("phone") or "",
            "email": doc.get("email") or "",
            "city": doc.get("city") or "",
            "skill_or_program": doc.get("skill") or doc.get("learning_goal") or "",
            "learning_mode": doc.get("learning_mode") or "",
            "stage": doc.get("status") or "new",
            "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or doc.get("assigned_educator_name") or "",
            "demo_date": doc.get("demo_date") or "",
            "followup_date": doc.get("followup_date") or "",
            "source": doc.get("source") or "student_inquiry",
            "created_at_ist": to_ist_iso(doc.get("created_at")),
        },
        _STUDENT_SEARCH_FIELDS,
    )


def _normalize_fs_lead(doc: dict[str, Any]) -> dict[str, Any]:
    return pick_fields(
        {
            "id": doc.get("id") or doc.get("lead_ref") or "",
            "name": doc.get("name") or doc.get("student_name") or doc.get("parent_name") or "",
            "phone": doc.get("phone") or doc.get("parent_phone") or "",
            "email": doc.get("email") or doc.get("parent_email") or "",
            "city": doc.get("city") or "",
            "skill_or_program": doc.get("program") or doc.get("course") or doc.get("track") or "Future Skills",
            "learning_mode": doc.get("learning_mode") or "center",
            "stage": doc.get("status") or "new",
            "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
            "demo_date": doc.get("trial_date") or "",
            "followup_date": to_ist_date(doc.get("next_followup_at") or doc.get("followup_date")),
            "source": doc.get("source") or "future_skills_lead",
            "created_at_ist": to_ist_iso(doc.get("created_at")),
        },
        _STUDENT_SEARCH_FIELDS,
    )


def _normalize_franchise_lead(doc: dict[str, Any]) -> dict[str, Any]:
    return pick_fields(
        {
            "id": doc.get("id") or "",
            "crm_type": "franchise",
            "name": doc.get("name") or doc.get("organization_name") or "",
            "phone": doc.get("phone") or "",
            "email": doc.get("email") or "",
            "city": doc.get("city") or "",
            "state": doc.get("state") or "",
            "stage": doc.get("status") or "new",
            "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
            "occupation": doc.get("occupation") or "",
            "has_space": doc.get("has_space") or "",
            "investment_budget": doc.get("investment_budget") or "",
            "next_followup_at_ist": to_ist_iso(doc.get("next_followup_at")),
            "scheduled_demo_at_ist": to_ist_iso(doc.get("scheduled_demo_at")),
            "created_at_ist": to_ist_iso(doc.get("created_at")),
        },
        _FRANCHISE_SEARCH_FIELDS,
    )


def _normalize_edupreneur_lead(doc: dict[str, Any]) -> dict[str, Any]:
    return pick_fields(
        {
            "id": doc.get("id") or "",
            "crm_type": "edupreneur",
            "name": doc.get("name") or "",
            "phone": doc.get("phone") or "",
            "email": doc.get("email") or "",
            "city": doc.get("city") or "",
            "state": doc.get("state") or "",
            "stage": doc.get("stage") or doc.get("selection_status") or "new",
            "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
            "occupation": doc.get("occupation") or doc.get("background") or "",
            "has_space": "",
            "investment_budget": "",
            "next_followup_at_ist": to_ist_iso(doc.get("next_followup_at")),
            "scheduled_demo_at_ist": "",
            "created_at_ist": to_ist_iso(doc.get("created_at")),
        },
        _FRANCHISE_SEARCH_FIELDS,
    )


def _build_followup_item(
    *,
    item_id: str,
    crm_type: str,
    record_id: str,
    name: str,
    school_or_org: str,
    owner: str,
    due_raw: Any,
    status: str,
    target_date: str,
    next_step: str = "",
) -> dict[str, Any] | None:
    due_date = to_ist_date(due_raw)
    if not due_date:
        return None
    return {
        "id": item_id,
        "crm_type": crm_type,
        "record_id": record_id,
        "name": name,
        "school_or_org": school_or_org,
        "owner": owner,
        "due_date": due_date,
        "due_at_ist": to_ist_iso(due_raw),
        "status": status or "scheduled",
        "overdue": due_date < target_date,
        "next_step": (next_step or "")[:180],
    }


async def _resolve_school_record(crm: CRMClient, school_id_or_name: str) -> dict[str, Any]:
    """Resolve a school inquiry record by exact ID or case-insensitive school name."""
    raw = (school_id_or_name or "").strip()
    if not raw:
        raise ToolError("school_id_or_name is required.")
    try:
        doc = await crm.get_json(f"/schools/inquiry/{raw}", not_found_message="School not found")
        if isinstance(doc, dict) and doc.get("id"):
            return doc
    except CRMNotFoundError:
        pass

    rows = await crm.get_json("/schools/inquiries")
    if not isinstance(rows, list):
        raise ToolError("School not found.")
    q = raw.lower()
    exact = [
        r for r in rows
        if isinstance(r, dict)
        and (str(r.get("id") or "").strip().lower() == q or str(r.get("school_name") or "").strip().lower() == q)
    ]
    if len(exact) == 1:
        return exact[0]
    partial = [
        r for r in rows
        if isinstance(r, dict) and q in str(r.get("school_name") or "").strip().lower()
    ]
    if len(partial) == 1:
        return partial[0]
    if len(partial) > 1:
        names = ", ".join(str(r.get("school_name") or "") for r in partial[:5])
        raise ToolError(f"Multiple schools match '{raw}': {names}. Specify exact school name or ID.")
    raise ToolError(f"School '{raw}' not found.")


async def _fetch_signed_proposal_pdf(
    crm: CRMClient,
    *,
    school_doc: dict[str, Any],
    public_origin: str,
    include_pdf_base64: bool = False,
) -> dict[str, Any]:
    """Fetch signed proposal PDF share URL and verify/download PDF bytes from the backend."""
    sid = str(school_doc.get("id") or "").strip()
    sname = str(school_doc.get("school_name") or school_doc.get("contact_name") or "School").strip()
    share = await crm.get_json(f"/proposals/{sid}/share-url", not_found_message="School not found")
    rel_url = str((share or {}).get("url") or "").strip()
    if not rel_url:
        raise ToolError("Backend did not return a proposal share URL.")
    filename = str((share or {}).get("filename") or f"Proposal_{sid}.pdf").strip()

    fetch_path = rel_url[4:] if rel_url.startswith("/api/") else rel_url
    pdf_bytes, resp_headers = await crm.get_bytes(fetch_path, send_auth=False, not_found_message="Proposal PDF not found")
    if not pdf_bytes.startswith(b"%PDF"):
        raise ToolError("Downloaded proposal response is not a valid PDF document.")

    origin = (public_origin or "").rstrip("/")
    full_url = f"{origin}{rel_url}" if origin else rel_url

    out: dict[str, Any] = {
        "school_id": sid,
        "school_name": sname,
        "pdf_filename": filename,
        "public_pdf_url": full_url,
        "relative_pdf_url": rel_url,
        "content_type": resp_headers.get("content-type", "application/pdf"),
        "pdf_size_bytes": len(pdf_bytes),
        "pdf_verified": True,
        "whatsapp_delivery_hint": (
            f"Download/fetch {full_url} and send '{filename}' as a WhatsApp document attachment."
        ),
    }
    if include_pdf_base64:
        if len(pdf_bytes) <= 2_000_000:
            out["pdf_base64"] = base64.b64encode(pdf_bytes).decode("ascii")
        else:
            out["pdf_base64_omitted"] = "PDF exceeds 2 MB inline cap; download directly from public_pdf_url."
    return out


async def _resolve_task_record(crm: CRMClient, task_id_or_code: str) -> dict[str, Any]:
    """Resolve a task by UUID id or TSK-XXXX code."""
    raw = (task_id_or_code or "").strip()
    if not raw:
        raise ToolError("task_id_or_code is required.")
    if raw.upper().startswith("TSK-"):
        all_tasks = await crm.get_json("/tasks", params={"filter": "all"})
        rows = all_tasks if isinstance(all_tasks, list) else (all_tasks or {}).get("tasks", [])
        want_code = raw.upper()
        for t in rows:
            if isinstance(t, dict) and str(t.get("code") or "").strip().upper() == want_code:
                return t
        raise ToolError(f"Task '{raw}' not found.")
    task = await crm.get_json(f"/tasks/{raw}", not_found_message="Task not found")
    if not isinstance(task, dict) or not task.get("id"):
        raise ToolError(f"Task '{raw}' not found.")
    return task


def register_crm_tools(
    mcp: MCPServer,
    *,
    crm: CRMClient,
    rate_limiter: SlidingWindowRateLimiter,
    audit_logger: AuditLogger,
    write_crm: CRMClient | None = None,
    write_store: WriteConfirmationStore | None = None,
    public_origin: str = "",
) -> None:
    """Register all read-only OLL Admin Panel & CRM tools on the given MCPServer."""

    async def _run_guarded(
        tool_name: str,
        params: dict[str, Any],
        fn: Callable[[], Awaitable[dict[str, Any]]],
    ) -> dict[str, Any]:
        started = time.perf_counter()
        try:
            rate_limiter.check("mcp_client")
            result = await fn()
            audit_logger.log_call(
                tool=tool_name,
                params=params,
                result_count=count_results(result),
                ok=True,
                duration_ms=(time.perf_counter() - started) * 1000.0,
            )
            return result
        except ToolError as exc:
            audit_logger.log_call(
                tool=tool_name,
                params=params,
                result_count=0,
                ok=False,
                duration_ms=(time.perf_counter() - started) * 1000.0,
                error=str(exc),
            )
            raise
        except CRMError as exc:
            audit_logger.log_call(
                tool=tool_name,
                params=params,
                result_count=0,
                ok=False,
                duration_ms=(time.perf_counter() - started) * 1000.0,
                error=str(exc),
            )
            raise ToolError(str(exc)) from exc

    async def _fetch_mapped_collection(
        *,
        tool_name: str,
        category: str,
        mapping: dict[str, tuple[str, str | None]],
        api_params: dict[str, Any] | None = None,
        search: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        if category not in mapping:
            raise ToolError(f"Unknown category '{category}'. Valid options: {', '.join(sorted(mapping))}")
        path, preferred_key = mapping[category]
        params_for_log = {"category": category, "search": search, "page": page, "limit": limit}

        async def _impl() -> dict[str, Any]:
            payload = await crm.get_json(path, params=api_params)
            return _format_admin_response(
                payload,
                preferred_key=preferred_key,
                search=search,
                page=page,
                limit=limit,
                extra_meta={"category": category, "endpoint": path},
            )

        return await _run_guarded(tool_name, params_for_log, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def search_schools(
        name: str = "",
        area: str = "",
        stage: str = "",
        salesperson: str = "",
        source: Literal["all", "schools", "b2b"] = "all",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Search schools and B2B institutional leads by name, area, stage, or salesperson."""
        params = {
            "name": name,
            "area": area,
            "stage": stage,
            "salesperson": salesperson,
            "source": source,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            tasks = []
            include_schools = source in ("all", "schools")
            include_b2b = source in ("all", "b2b")

            if include_schools:
                school_params = {"status": stage} if stage else None
                tasks.append(crm.get_json("/schools/inquiries", params=school_params))
            if include_b2b:
                b2b_params: dict[str, Any] = {"limit": 200}
                if name:
                    b2b_params["search"] = name
                if stage:
                    b2b_params["status"] = stage
                tasks.append(crm.get_json("/b2b-crm/leads", params=b2b_params))

            responses = await asyncio.gather(*tasks)
            idx = 0
            combined: list[dict[str, Any]] = []

            if include_schools:
                school_rows = responses[idx] if isinstance(responses[idx], list) else []
                idx += 1
                for doc in school_rows:
                    item = _normalize_school_row(doc)
                    if not _matches_text(name, item.get("name"), item.get("contact_person")):
                        continue
                    if not _matches_text(area, item.get("area"), item.get("city"), item.get("state")):
                        continue
                    if stage and _norm_lower(item.get("stage")) != _norm_lower(stage):
                        continue
                    if not _matches_text(salesperson, item.get("owner"), doc.get("assigned_to"), doc.get("relationship_manager_name")):
                        continue
                    combined.append(item)

            if include_b2b:
                b2b_payload = responses[idx] if isinstance(responses[idx], dict) else {}
                for doc in b2b_payload.get("leads", []) or []:
                    item = _normalize_b2b_school_row(doc)
                    if not _matches_text(name, item.get("name"), item.get("contact_person")):
                        continue
                    if not _matches_text(area, item.get("area"), item.get("city"), item.get("state")):
                        continue
                    if stage and _norm_lower(item.get("stage")) != _norm_lower(stage):
                        continue
                    if not _matches_text(salesperson, item.get("owner"), doc.get("assigned_to")):
                        continue
                    combined.append(item)

            return paginate_items(combined, page=page, limit=limit)

        return await _run_guarded("search_schools", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_school(school_id: str) -> dict[str, Any]:
        """Get full CRM summary for one school or B2B institutional lead by ID."""
        sid = (school_id or "").strip()
        if not sid:
            raise ToolError("school_id is required")

        async def _impl() -> dict[str, Any]:
            try:
                doc = await crm.get_json(f"/schools/inquiry/{sid}", not_found_message="School not found")
                next_step = doc.get("followup_comment") or ""
                if not next_step and doc.get("followup_date"):
                    next_step = f"Follow-up on {doc.get('followup_date')}"
                elif not next_step and doc.get("meeting_date"):
                    next_step = f"Meeting on {doc.get('meeting_date')} {doc.get('meeting_time') or ''}".strip()
                return pick_fields(
                    {
                        "id": doc.get("id") or sid,
                        "name": doc.get("school_name") or doc.get("contact_name") or "",
                        "contact_person": doc.get("contact_name") or "",
                        "contact_role": doc.get("contact_role") or "",
                        "phone": doc.get("phone") or "",
                        "email": doc.get("email") or "",
                        "area": doc.get("location") or doc.get("city") or "",
                        "city": doc.get("city") or doc.get("location") or "",
                        "state": doc.get("state") or "",
                        "board": doc.get("board") or "",
                        "student_count": doc.get("student_count") or "",
                        "stage": doc.get("status") or "new",
                        "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
                        "relationship_manager": doc.get("relationship_manager_name") or "",
                        "last_contact": to_ist_iso(doc.get("updated_at") or doc.get("created_at")),
                        "next_step": next_step,
                        "meeting_date": doc.get("meeting_date") or "",
                        "meeting_time": doc.get("meeting_time") or "",
                        "meeting_mode": doc.get("meeting_type") or doc.get("meeting_mode") or "",
                        "followup_date": doc.get("followup_date") or "",
                        "source_type": "school_inquiry",
                    },
                    _SCHOOL_DETAIL_FIELDS,
                )
            except CRMNotFoundError:
                b2b_resp = await crm.get_json(f"/b2b-crm/leads/{sid}", not_found_message="School not found")
                lead = b2b_resp.get("lead") if isinstance(b2b_resp, dict) else None
                if not lead:
                    raise CRMNotFoundError("School not found")
                next_step = lead.get("followup_notes") or lead.get("demo_notes") or ""
                if not next_step and lead.get("next_followup_at"):
                    next_step = f"Follow-up at {to_ist_iso(lead.get('next_followup_at'))}"
                elif not next_step and lead.get("scheduled_demo_at"):
                    next_step = f"Demo at {to_ist_iso(lead.get('scheduled_demo_at'))}"
                return pick_fields(
                    {
                        "id": lead.get("id") or sid,
                        "name": lead.get("school_name") or lead.get("organization_name") or lead.get("name") or "",
                        "contact_person": lead.get("name") or "",
                        "contact_role": lead.get("role") or "",
                        "phone": lead.get("phone") or "",
                        "email": lead.get("email") or "",
                        "area": lead.get("city") or "",
                        "city": lead.get("city") or "",
                        "state": lead.get("state") or "",
                        "board": lead.get("board") or "",
                        "student_count": lead.get("deal_size") or "",
                        "stage": lead.get("status") or "new",
                        "owner": lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                        "relationship_manager": "",
                        "last_contact": to_ist_iso(lead.get("last_call_at") or lead.get("updated_at")),
                        "next_step": next_step,
                        "meeting_date": to_ist_date(lead.get("scheduled_demo_at")),
                        "meeting_time": to_ist_time(lead.get("scheduled_demo_at")),
                        "meeting_mode": lead.get("demo_type") or "",
                        "followup_date": to_ist_date(lead.get("next_followup_at")),
                        "source_type": "b2b_lead",
                    },
                    _SCHOOL_DETAIL_FIELDS,
                )

        return await _run_guarded("get_school", {"school_id": sid}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_followups(
        date: str = "",
        salesperson: str = "",
        crm_scope: Literal["all", "schools", "b2b", "students", "franchise"] = "all",
        include_overdue: bool = True,
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """List follow-ups due on or before an IST date (YYYY-MM-DD, defaults to today IST)."""
        target_date = parse_date_yyyy_mm_dd(date, default_today=True)
        params = {
            "date": target_date,
            "salesperson": salesperson,
            "crm_scope": crm_scope,
            "include_overdue": include_overdue,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            fetch_jobs: dict[str, Awaitable[Any]] = {}
            if crm_scope in ("all", "schools"):
                fetch_jobs["telecalling_calendar"] = crm.get_json("/telecalling/calendar")
            if crm_scope in ("all", "b2b"):
                fetch_jobs["b2b_leads"] = crm.get_json("/b2b-crm/leads", params={"limit": 200})
            if crm_scope in ("all", "students"):
                fetch_jobs["student_inquiries"] = crm.get_json("/students/inquiries")
                fetch_jobs["future_skills_leads"] = crm.get_json("/admin/future-skills/leads", params={"limit": 200})
            if crm_scope in ("all", "franchise"):
                fetch_jobs["franchise_calendar"] = crm.get_json("/franchise-crm/calendar")

            keys = list(fetch_jobs.keys())
            results = await asyncio.gather(*fetch_jobs.values())
            by_key = dict(zip(keys, results))

            items: list[dict[str, Any]] = []
            seen_ids: set[str] = set()

            def _add_item(item: dict[str, Any] | None) -> None:
                if not item:
                    return
                if not include_overdue and item["due_date"] != target_date:
                    return
                if include_overdue and item["due_date"] > target_date:
                    return
                if not _matches_text(salesperson, item.get("owner")):
                    return
                if item["id"] in seen_ids:
                    return
                seen_ids.add(item["id"])
                items.append(item)

            if "telecalling_calendar" in by_key:
                for ev in (by_key["telecalling_calendar"] or {}).get("events", []):
                    if ev.get("event_type") != "followup" or ev.get("completed"):
                        continue
                    _add_item(
                        _build_followup_item(
                            item_id=str(ev.get("id") or f"tc-{ev.get('school_inquiry_id') or ev.get('contact_id')}"),
                            crm_type="school" if ev.get("school_inquiry_id") else "telecalling",
                            record_id=str(ev.get("school_inquiry_id") or ev.get("contact_id") or ""),
                            name=ev.get("name") or "",
                            school_or_org=ev.get("school_name") or ev.get("name") or "",
                            owner=ev.get("assigned_to_name") or ev.get("assigned_to") or "",
                            due_raw=ev.get("start_at"),
                            status=ev.get("followup_status") or ev.get("status") or "scheduled",
                            target_date=target_date,
                            next_step=ev.get("notes") or "",
                        )
                    )

            if "b2b_leads" in by_key:
                for lead in (by_key["b2b_leads"] or {}).get("leads", []):
                    if (lead.get("followup_status") or "").lower() == "completed":
                        continue
                    if (lead.get("status") or "").lower() in ("converted", "lost", "archived"):
                        continue
                    _add_item(
                        _build_followup_item(
                            item_id=f"b2b-fu-{lead.get('id')}",
                            crm_type="b2b",
                            record_id=str(lead.get("id") or ""),
                            name=lead.get("name") or "",
                            school_or_org=lead.get("school_name") or lead.get("organization_name") or lead.get("name") or "",
                            owner=lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                            due_raw=lead.get("next_followup_at"),
                            status=lead.get("followup_status") or lead.get("status") or "scheduled",
                            target_date=target_date,
                            next_step=lead.get("followup_notes") or "",
                        )
                    )

            if "student_inquiries" in by_key:
                student_rows = by_key["student_inquiries"] if isinstance(by_key["student_inquiries"], list) else []
                for stu in student_rows:
                    if (stu.get("status") or "").lower() in ("converted", "archived", "lost"):
                        continue
                    _add_item(
                        _build_followup_item(
                            item_id=f"stu-fu-{stu.get('id')}",
                            crm_type="student",
                            record_id=str(stu.get("id") or ""),
                            name=stu.get("name") or "",
                            school_or_org=stu.get("selected_center_name") or stu.get("skill") or "Student Inquiry",
                            owner=stu.get("assigned_to_name") or stu.get("assigned_to") or stu.get("assigned_educator_name") or "",
                            due_raw=stu.get("followup_date"),
                            status=stu.get("status") or "scheduled",
                            target_date=target_date,
                            next_step=stu.get("notes") or "",
                        )
                    )

            if "future_skills_leads" in by_key:
                for fs in (by_key["future_skills_leads"] or {}).get("leads", []):
                    if (fs.get("status") or "").lower() in ("converted", "lost", "archived"):
                        continue
                    _add_item(
                        _build_followup_item(
                            item_id=f"fs-fu-{fs.get('id') or fs.get('lead_ref')}",
                            crm_type="student_future_skills",
                            record_id=str(fs.get("id") or fs.get("lead_ref") or ""),
                            name=fs.get("name") or fs.get("student_name") or fs.get("parent_name") or "",
                            school_or_org=fs.get("center_name") or "Future Skills",
                            owner=fs.get("assigned_to_name") or fs.get("assigned_to") or "",
                            due_raw=fs.get("next_followup_at") or fs.get("followup_date"),
                            status=fs.get("status") or "followup",
                            target_date=target_date,
                            next_step=fs.get("notes") or "",
                        )
                    )

            if "franchise_calendar" in by_key:
                for ev in (by_key["franchise_calendar"] or {}).get("events", []):
                    if ev.get("event_type") != "followup" or ev.get("completed"):
                        continue
                    _add_item(
                        _build_followup_item(
                            item_id=str(ev.get("id") or f"fr-fu-{ev.get('lead_id')}"),
                            crm_type="franchise",
                            record_id=str(ev.get("lead_id") or ""),
                            name=ev.get("name") or "",
                            school_or_org=ev.get("city") or "Franchise Lead",
                            owner=ev.get("assigned_to_name") or ev.get("assigned_to") or "",
                            due_raw=ev.get("start_at"),
                            status=ev.get("followup_status") or ev.get("status") or "scheduled",
                            target_date=target_date,
                            next_step=ev.get("notes") or "",
                        )
                    )

            items.sort(key=lambda r: (r["due_date"], r["due_at_ist"], r["crm_type"]))
            page_payload = paginate_items(items, page=page, limit=limit)
            page_payload["date_ist"] = target_date
            return page_payload

        return await _run_guarded("list_followups", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_appointments(
        date: str = "",
        salesperson: str = "",
        crm_scope: Literal["all", "schools", "b2b", "students", "franchise"] = "all",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """List scheduled demos, meetings, and appointments for an IST date (YYYY-MM-DD, defaults to today IST)."""
        target_date = parse_date_yyyy_mm_dd(date, default_today=True)
        params = {
            "date": target_date,
            "salesperson": salesperson,
            "crm_scope": crm_scope,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            fetch_jobs: dict[str, Awaitable[Any]] = {}
            if crm_scope in ("all", "schools"):
                fetch_jobs["telecalling_calendar"] = crm.get_json("/telecalling/calendar")
            if crm_scope in ("all", "b2b"):
                fetch_jobs["b2b_leads"] = crm.get_json("/b2b-crm/leads", params={"limit": 200})
            if crm_scope in ("all", "students"):
                fetch_jobs["student_inquiries"] = crm.get_json("/students/inquiries")
            if crm_scope in ("all", "franchise"):
                fetch_jobs["franchise_calendar"] = crm.get_json("/franchise-crm/calendar")

            keys = list(fetch_jobs.keys())
            results = await asyncio.gather(*fetch_jobs.values())
            by_key = dict(zip(keys, results))

            items: list[dict[str, Any]] = []
            seen_ids: set[str] = set()

            def _add_appt(appt: dict[str, Any]) -> None:
                if appt["date_ist"] != target_date:
                    return
                if not _matches_text(salesperson, appt.get("who_is_going")):
                    return
                if appt["id"] in seen_ids:
                    return
                seen_ids.add(appt["id"])
                items.append(appt)

            if "telecalling_calendar" in by_key:
                for ev in (by_key["telecalling_calendar"] or {}).get("events", []):
                    if ev.get("event_type") not in ("meeting", "demo"):
                        continue
                    mode_raw = _norm_lower(ev.get("mode"))
                    mode = "online" if "online" in mode_raw or "meet" in mode_raw else "visit"
                    _add_appt(
                        {
                            "id": str(ev.get("id") or f"tc-mtg-{ev.get('school_inquiry_id') or ev.get('contact_id')}"),
                            "crm_type": "school" if ev.get("school_inquiry_id") else "telecalling",
                            "record_id": str(ev.get("school_inquiry_id") or ev.get("contact_id") or ""),
                            "date_ist": to_ist_date(ev.get("start_at")),
                            "time_ist": to_ist_time(ev.get("start_at")),
                            "start_at_ist": to_ist_iso(ev.get("start_at")),
                            "school_or_lead": ev.get("school_name") or ev.get("name") or "",
                            "mode": mode,
                            "who_is_going": ev.get("assigned_to_name") or ev.get("assigned_to") or "",
                            "status": "completed" if ev.get("completed") else (ev.get("demo_status") or "scheduled"),
                            "location_or_link": ev.get("link") or ev.get("city") or "",
                        }
                    )

            if "b2b_leads" in by_key:
                for lead in (by_key["b2b_leads"] or {}).get("leads", []):
                    demo_at = lead.get("scheduled_demo_at")
                    if not demo_at:
                        continue
                    mode_raw = _norm_lower(lead.get("demo_type"))
                    mode = "online" if "online" in mode_raw or "meet" in mode_raw else "visit"
                    _add_appt(
                        {
                            "id": f"b2b-demo-{lead.get('id')}",
                            "crm_type": "b2b",
                            "record_id": str(lead.get("id") or ""),
                            "date_ist": to_ist_date(demo_at),
                            "time_ist": to_ist_time(demo_at),
                            "start_at_ist": to_ist_iso(demo_at),
                            "school_or_lead": lead.get("school_name") or lead.get("organization_name") or lead.get("name") or "",
                            "mode": mode,
                            "who_is_going": lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                            "status": lead.get("demo_status") or "scheduled",
                            "location_or_link": lead.get("demo_link") or lead.get("city") or "",
                        }
                    )

            if "student_inquiries" in by_key:
                student_rows = by_key["student_inquiries"] if isinstance(by_key["student_inquiries"], list) else []
                for stu in student_rows:
                    d_date = (stu.get("demo_date") or "").strip()
                    if not d_date:
                        continue
                    d_time = (stu.get("demo_time") or "").strip()
                    combined_dt = f"{d_date}T{d_time}" if d_time else d_date
                    mode = "online" if _norm_lower(stu.get("learning_mode")) == "online" else "visit"
                    _add_appt(
                        {
                            "id": f"stu-demo-{stu.get('id')}",
                            "crm_type": "student",
                            "record_id": str(stu.get("id") or ""),
                            "date_ist": to_ist_date(combined_dt),
                            "time_ist": d_time or to_ist_time(combined_dt),
                            "start_at_ist": to_ist_iso(combined_dt),
                            "school_or_lead": stu.get("name") or "",
                            "mode": mode,
                            "who_is_going": stu.get("assigned_educator_name") or stu.get("assigned_to_name") or stu.get("assigned_to") or "",
                            "status": stu.get("status") or "scheduled",
                            "location_or_link": stu.get("meeting_link") or stu.get("selected_center_name") or stu.get("city") or "",
                        }
                    )

            if "franchise_calendar" in by_key:
                for ev in (by_key["franchise_calendar"] or {}).get("events", []):
                    if ev.get("event_type") not in ("demo", "meeting", "call"):
                        continue
                    mode_raw = _norm_lower(ev.get("mode"))
                    mode = "online" if "online" in mode_raw or "meet" in mode_raw else "visit"
                    _add_appt(
                        {
                            "id": str(ev.get("id") or f"fr-ev-{ev.get('lead_id')}"),
                            "crm_type": "franchise",
                            "record_id": str(ev.get("lead_id") or ""),
                            "date_ist": to_ist_date(ev.get("start_at")),
                            "time_ist": to_ist_time(ev.get("start_at")),
                            "start_at_ist": to_ist_iso(ev.get("start_at")),
                            "school_or_lead": ev.get("name") or "",
                            "mode": mode,
                            "who_is_going": ev.get("assigned_to_name") or ev.get("assigned_to") or "",
                            "status": "completed" if ev.get("completed") else (ev.get("demo_status") or "scheduled"),
                            "location_or_link": ev.get("link") or ev.get("city") or "",
                        }
                    )

            items.sort(key=lambda r: (r["start_at_ist"], r["crm_type"]))
            page_payload = paginate_items(items, page=page, limit=limit)
            page_payload["date_ist"] = target_date
            return page_payload

        return await _run_guarded("list_appointments", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_call_notes(
        record_id: str,
        crm_type: Literal["auto", "school", "b2b", "student", "franchise", "edupreneur"] = "auto",
        limit: int = 20,
    ) -> dict[str, Any]:
        """Get latest call notes, comments, and activity entries for a school, student, or franchise record."""
        rid = (record_id or "").strip()
        if not rid:
            raise ToolError("record_id is required")
        _, safe_limit = clamp_pagination(1, limit)

        async def _load_school_notes() -> dict[str, Any]:
            doc = await crm.get_json(f"/schools/inquiry/{rid}", not_found_message="School not found")
            hist_resp, comments_resp = await asyncio.gather(
                crm.get_json(f"/schools/{rid}/history"),
                crm.get_json(f"/schools/comments/{rid}"),
            )
            notes: list[dict[str, Any]] = []
            for c in (comments_resp if isinstance(comments_resp, list) else []):
                notes.append(
                    {
                        "date_ist": to_ist_iso(c.get("created_at") or c.get("timestamp")),
                        "author": c.get("author") or c.get("user_name") or "",
                        "type": "comment",
                        "text": c.get("text") or c.get("comment") or "",
                    }
                )
            for h in (hist_resp or {}).get("history", []):
                details = h.get("details") or {}
                text = details.get("notes") or details.get("followup_comment") or h.get("description") or ""
                if text:
                    notes.append(
                        {
                            "date_ist": to_ist_iso(h.get("date")),
                            "author": details.get("author") or details.get("user_name") or doc.get("assigned_to_name") or "",
                            "type": h.get("type") or "activity",
                            "text": str(text),
                        }
                    )
            if not notes and doc.get("notes"):
                notes.append(
                    {
                        "date_ist": to_ist_iso(doc.get("updated_at") or doc.get("created_at")),
                        "author": doc.get("assigned_to_name") or "",
                        "type": "note",
                        "text": str(doc.get("notes")),
                    }
                )
            notes.sort(key=lambda n: n["date_ist"], reverse=True)
            return {
                "record_id": rid,
                "crm_type": "school",
                "name": doc.get("school_name") or doc.get("contact_name") or "",
                "notice": UNTRUSTED_NOTES_NOTICE,
                "notes": notes[:safe_limit],
            }

        async def _load_b2b_notes() -> dict[str, Any]:
            resp = await crm.get_json(f"/b2b-crm/leads/{rid}", not_found_message="Lead not found")
            lead = (resp or {}).get("lead") or {}
            if not lead:
                raise CRMNotFoundError("Lead not found")
            notes: list[dict[str, Any]] = []
            for act in (resp or {}).get("activities", []):
                details = act.get("details") or {}
                text = details.get("notes") or details.get("comment") or act.get("action") or ""
                notes.append(
                    {
                        "date_ist": to_ist_iso(act.get("timestamp")),
                        "author": act.get("user_name") or "",
                        "type": act.get("action") or "activity",
                        "text": str(text),
                    }
                )
            for field, label in (("call_notes", "call_note"), ("followup_notes", "followup_note"), ("demo_notes", "demo_note"), ("notes", "note")):
                val = (lead.get(field) or "").strip()
                if val:
                    notes.append(
                        {
                            "date_ist": to_ist_iso(lead.get("updated_at")),
                            "author": lead.get("assigned_to_name") or "",
                            "type": label,
                            "text": val,
                        }
                    )
            notes.sort(key=lambda n: n["date_ist"], reverse=True)
            return {
                "record_id": rid,
                "crm_type": "b2b",
                "name": lead.get("school_name") or lead.get("name") or "",
                "notice": UNTRUSTED_NOTES_NOTICE,
                "notes": notes[:safe_limit],
            }

        async def _load_student_notes() -> dict[str, Any]:
            doc = await crm.get_json(f"/students/inquiry/{rid}", not_found_message="Student not found")
            notes: list[dict[str, Any]] = []
            for c in doc.get("comments") or []:
                notes.append(
                    {
                        "date_ist": to_ist_iso(c.get("created_at")),
                        "author": c.get("author") or "",
                        "type": "comment",
                        "text": c.get("text") or "",
                    }
                )
            if doc.get("notes"):
                notes.append(
                    {
                        "date_ist": to_ist_iso(doc.get("updated_at") or doc.get("created_at")),
                        "author": doc.get("assigned_educator_name") or "",
                        "type": "note",
                        "text": str(doc.get("notes")),
                    }
                )
            notes.sort(key=lambda n: n["date_ist"], reverse=True)
            return {
                "record_id": rid,
                "crm_type": "student",
                "name": doc.get("name") or "",
                "notice": UNTRUSTED_NOTES_NOTICE,
                "notes": notes[:safe_limit],
            }

        async def _load_franchise_notes() -> dict[str, Any]:
            resp = await crm.get_json(f"/franchise-crm/leads/{rid}", not_found_message="Franchise lead not found")
            lead = (resp or {}).get("lead") or {}
            if not lead:
                raise CRMNotFoundError("Franchise lead not found")
            notes: list[dict[str, Any]] = []
            for act in (resp or {}).get("activities", []):
                details = act.get("details") or {}
                text = details.get("notes") or details.get("comment") or act.get("action") or ""
                notes.append(
                    {
                        "date_ist": to_ist_iso(act.get("timestamp")),
                        "author": act.get("user_name") or "",
                        "type": act.get("action") or "activity",
                        "text": str(text),
                    }
                )
            for field, label in (("call_notes", "call_note"), ("followup_notes", "followup_note"), ("demo_notes", "demo_note"), ("notes", "note")):
                val = (lead.get(field) or "").strip()
                if val:
                    notes.append(
                        {
                            "date_ist": to_ist_iso(lead.get("updated_at") or lead.get("created_at")),
                            "author": lead.get("assigned_to_name") or "",
                            "type": label,
                            "text": val,
                        }
                    )
            notes.sort(key=lambda n: n["date_ist"], reverse=True)
            return {
                "record_id": rid,
                "crm_type": "franchise",
                "name": lead.get("name") or "",
                "notice": UNTRUSTED_NOTES_NOTICE,
                "notes": notes[:safe_limit],
            }

        async def _load_edupreneur_notes() -> dict[str, Any]:
            resp = await crm.get_json(f"/edupreneur-crm/leads/{rid}", not_found_message="Edupreneur lead not found")
            lead = (resp or {}).get("lead") or {}
            if not lead:
                raise CRMNotFoundError("Edupreneur lead not found")
            notes: list[dict[str, Any]] = []
            for c in lead.get("notes_history") or lead.get("comments") or []:
                if isinstance(c, dict):
                    notes.append(
                        {
                            "date_ist": to_ist_iso(c.get("created_at") or c.get("timestamp")),
                            "author": c.get("author") or c.get("by") or "",
                            "type": "note",
                            "text": c.get("text") or c.get("note") or "",
                        }
                    )
            if lead.get("notes"):
                notes.append(
                    {
                        "date_ist": to_ist_iso(lead.get("updated_at") or lead.get("created_at")),
                        "author": "",
                        "type": "note",
                        "text": str(lead.get("notes")),
                    }
                )
            notes.sort(key=lambda n: n["date_ist"], reverse=True)
            return {
                "record_id": rid,
                "crm_type": "edupreneur",
                "name": lead.get("name") or "",
                "notice": UNTRUSTED_NOTES_NOTICE,
                "notes": notes[:safe_limit],
            }

        loaders: dict[str, Callable[[], Awaitable[dict[str, Any]]]] = {
            "school": _load_school_notes,
            "b2b": _load_b2b_notes,
            "student": _load_student_notes,
            "franchise": _load_franchise_notes,
            "edupreneur": _load_edupreneur_notes,
        }

        async def _impl() -> dict[str, Any]:
            if crm_type != "auto":
                return await loaders[crm_type]()
            for key in ("school", "b2b", "franchise", "student", "edupreneur"):
                try:
                    return await loaders[key]()
                except CRMNotFoundError:
                    continue
            raise CRMNotFoundError("Record not found")

        return await _run_guarded("get_call_notes", {"record_id": rid, "crm_type": crm_type, "limit": safe_limit}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def search_students(
        query: str = "",
        status: str = "",
        city: str = "",
        source: Literal["all", "inquiries", "future_skills", "unified"] = "all",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Search student CRM inquiries, Future Skills leads, and unified student/payment records."""
        params = {
            "query": query,
            "status": status,
            "city": city,
            "source": source,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            fetch_jobs: dict[str, Awaitable[Any]] = {}
            if source in ("all", "inquiries"):
                inq_params = {"status": status} if status else None
                fetch_jobs["inquiries"] = crm.get_json("/students/inquiries", params=inq_params)
            if source in ("all", "future_skills"):
                fs_params: dict[str, Any] = {"limit": 200}
                if status:
                    fs_params["status"] = status
                if query:
                    fs_params["q"] = query
                fetch_jobs["future_skills"] = crm.get_json("/admin/future-skills/leads", params=fs_params)
            if source in ("all", "unified") and len(query.strip()) >= 2:
                fetch_jobs["unified"] = crm.get_json("/students/unified-search", params={"q": query.strip(), "limit": 50})

            keys = list(fetch_jobs.keys())
            results = await asyncio.gather(*fetch_jobs.values())
            by_key = dict(zip(keys, results))

            combined: list[dict[str, Any]] = []
            seen_keys: set[tuple[str, str]] = set()

            def _append_student(item: dict[str, Any]) -> None:
                if not _matches_text(query, item.get("name"), item.get("phone"), item.get("email"), item.get("skill_or_program")):
                    return
                if not _matches_text(city, item.get("city")):
                    return
                if status and _norm_lower(item.get("stage")) != _norm_lower(status):
                    return
                dedup = (str(item.get("source") or ""), str(item.get("id") or ""))
                if dedup in seen_keys and dedup[1]:
                    return
                seen_keys.add(dedup)
                combined.append(item)

            if "inquiries" in by_key:
                rows = by_key["inquiries"] if isinstance(by_key["inquiries"], list) else []
                for doc in rows:
                    _append_student(_normalize_student_inquiry(doc))

            if "future_skills" in by_key:
                for doc in (by_key["future_skills"] or {}).get("leads", []):
                    _append_student(_normalize_fs_lead(doc))

            if "unified" in by_key:
                for doc in (by_key["unified"] or {}).get("results", []):
                    _append_student(
                        pick_fields(
                            {
                                "id": str(doc.get("id") or ""),
                                "name": doc.get("name") or "",
                                "phone": doc.get("phone") or "",
                                "email": doc.get("email") or "",
                                "city": doc.get("city") or "",
                                "skill_or_program": doc.get("skill") or "",
                                "learning_mode": "",
                                "stage": doc.get("status") or doc.get("payment_status") or "",
                                "owner": "",
                                "demo_date": "",
                                "followup_date": "",
                                "source": doc.get("source_label") or doc.get("source") or "unified",
                                "created_at_ist": to_ist_iso(doc.get("created_at")),
                            },
                            _STUDENT_SEARCH_FIELDS,
                        )
                    )

            return paginate_items(combined, page=page, limit=limit)

        return await _run_guarded("search_students", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_student(student_id: str) -> dict[str, Any]:
        """Get full CRM details for one student inquiry or Future Skills student lead by ID."""
        sid = (student_id or "").strip()
        if not sid:
            raise ToolError("student_id is required")

        async def _impl() -> dict[str, Any]:
            try:
                doc = await crm.get_json(f"/students/inquiry/{sid}", not_found_message="Student not found")
                return pick_fields(
                    {
                        "id": doc.get("id") or sid,
                        "name": doc.get("name") or "",
                        "learner_type": doc.get("learner_type") or "",
                        "age_group": doc.get("age_group") or "",
                        "phone": doc.get("phone") or "",
                        "email": doc.get("email") or "",
                        "city": doc.get("city") or "",
                        "skill": doc.get("skill") or doc.get("learning_goal") or "",
                        "learning_mode": doc.get("learning_mode") or "",
                        "center_name": doc.get("selected_center_name") or "",
                        "stage": doc.get("status") or "new",
                        "owner": doc.get("assigned_to_name") or doc.get("assigned_to") or "",
                        "educator": doc.get("assigned_educator_name") or "",
                        "demo_date": doc.get("demo_date") or "",
                        "demo_time": doc.get("demo_time") or "",
                        "followup_date": doc.get("followup_date") or "",
                        "conversion_amount": doc.get("conversion_amount") or "",
                        "sessions_count": doc.get("sessions_count") or "",
                        "last_contact": to_ist_iso(doc.get("updated_at") or doc.get("created_at")),
                        "source": doc.get("source") or "student_inquiry",
                        "created_at_ist": to_ist_iso(doc.get("created_at")),
                    },
                    _STUDENT_DETAIL_FIELDS,
                )
            except CRMNotFoundError:
                fs_resp = await crm.get_json("/admin/future-skills/leads", params={"q": sid, "status": "all", "limit": 20})
                for lead in (fs_resp or {}).get("leads", []):
                    if sid in (str(lead.get("id") or ""), str(lead.get("lead_ref") or "")):
                        return pick_fields(
                            {
                                "id": lead.get("id") or lead.get("lead_ref") or sid,
                                "name": lead.get("name") or lead.get("student_name") or lead.get("parent_name") or "",
                                "learner_type": "student",
                                "age_group": lead.get("age_group") or "",
                                "phone": lead.get("phone") or lead.get("parent_phone") or "",
                                "email": lead.get("email") or lead.get("parent_email") or "",
                                "city": lead.get("city") or "",
                                "skill": lead.get("program") or lead.get("course") or "Future Skills",
                                "learning_mode": lead.get("learning_mode") or "center",
                                "center_name": lead.get("center_name") or "",
                                "stage": lead.get("status") or "new",
                                "owner": lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                                "educator": "",
                                "demo_date": lead.get("trial_date") or "",
                                "demo_time": "",
                                "followup_date": to_ist_date(lead.get("next_followup_at") or lead.get("followup_date")),
                                "conversion_amount": "",
                                "sessions_count": "",
                                "last_contact": to_ist_iso(lead.get("updated_at") or lead.get("created_at")),
                                "source": lead.get("source") or "future_skills_lead",
                                "created_at_ist": to_ist_iso(lead.get("created_at")),
                            },
                            _STUDENT_DETAIL_FIELDS,
                        )
                raise CRMNotFoundError("Student not found")

        return await _run_guarded("get_student", {"student_id": sid}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def search_franchise_leads(
        query: str = "",
        stage: str = "",
        city: str = "",
        salesperson: str = "",
        crm_type: Literal["all", "franchise", "edupreneur"] = "all",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Search Franchise CRM and Edupreneur CRM leads by name/phone/city/stage/salesperson."""
        params = {
            "query": query,
            "stage": stage,
            "city": city,
            "salesperson": salesperson,
            "crm_type": crm_type,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            fetch_jobs: dict[str, Awaitable[Any]] = {}
            if crm_type in ("all", "franchise"):
                fr_params: dict[str, Any] = {"limit": 200}
                if stage:
                    fr_params["stage"] = stage
                if city:
                    fr_params["city"] = city
                if query:
                    fr_params["search"] = query
                fetch_jobs["franchise"] = crm.get_json("/franchise-crm/leads", params=fr_params)
            if crm_type in ("all", "edupreneur"):
                ed_params: dict[str, Any] = {}
                if stage:
                    ed_params["stage"] = stage
                if query:
                    ed_params["search"] = query
                fetch_jobs["edupreneur"] = crm.get_json("/edupreneur-crm/leads", params=ed_params)

            keys = list(fetch_jobs.keys())
            results = await asyncio.gather(*fetch_jobs.values())
            by_key = dict(zip(keys, results))

            combined: list[dict[str, Any]] = []
            if "franchise" in by_key:
                for doc in (by_key["franchise"] or {}).get("leads", []):
                    item = _normalize_franchise_lead(doc)
                    if not _matches_text(salesperson, item.get("owner"), doc.get("assigned_to")):
                        continue
                    combined.append(item)
            if "edupreneur" in by_key:
                for doc in (by_key["edupreneur"] or {}).get("leads", []):
                    item = _normalize_edupreneur_lead(doc)
                    if not _matches_text(city, item.get("city"), item.get("state")):
                        continue
                    if not _matches_text(salesperson, item.get("owner"), doc.get("assigned_to")):
                        continue
                    combined.append(item)

            return paginate_items(combined, page=page, limit=limit)

        return await _run_guarded("search_franchise_leads", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_franchise_lead(
        lead_id: str,
        crm_type: Literal["auto", "franchise", "edupreneur"] = "auto",
    ) -> dict[str, Any]:
        """Get full details and recent activities for a Franchise or Edupreneur CRM lead by ID."""
        lid = (lead_id or "").strip()
        if not lid:
            raise ToolError("lead_id is required")

        async def _load_franchise() -> dict[str, Any]:
            resp = await crm.get_json(f"/franchise-crm/leads/{lid}", not_found_message="Franchise lead not found")
            lead = (resp or {}).get("lead") or {}
            if not lead:
                raise CRMNotFoundError("Franchise lead not found")
            activities = (resp or {}).get("activities") or []
            recent = [
                {
                    "date_ist": to_ist_iso(a.get("timestamp")),
                    "user": a.get("user_name") or "",
                    "action": a.get("action") or "",
                }
                for a in activities[:10]
            ]
            return pick_fields(
                {
                    "id": lead.get("id") or lid,
                    "crm_type": "franchise",
                    "name": lead.get("name") or lead.get("organization_name") or "",
                    "phone": lead.get("phone") or "",
                    "email": lead.get("email") or "",
                    "city": lead.get("city") or "",
                    "state": lead.get("state") or "",
                    "stage": lead.get("status") or "new",
                    "owner": lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                    "occupation": lead.get("occupation") or "",
                    "has_space": lead.get("has_space") or "",
                    "investment_budget": lead.get("investment_budget") or "",
                    "source": lead.get("source") or "",
                    "demo_status": lead.get("demo_status") or "",
                    "followup_status": lead.get("followup_status") or "",
                    "scheduled_demo_at_ist": to_ist_iso(lead.get("scheduled_demo_at")),
                    "next_followup_at_ist": to_ist_iso(lead.get("next_followup_at")),
                    "last_contact": to_ist_iso(lead.get("updated_at") or lead.get("created_at")),
                    "activities_count": len(activities),
                    "recent_activities": recent,
                },
                _FRANCHISE_DETAIL_FIELDS,
            )

        async def _load_edupreneur() -> dict[str, Any]:
            resp = await crm.get_json(f"/edupreneur-crm/leads/{lid}", not_found_message="Franchise lead not found")
            lead = (resp or {}).get("lead") or {}
            if not lead:
                raise CRMNotFoundError("Franchise lead not found")
            wa_logs = (resp or {}).get("whatsapp_logs") or []
            recent = [
                {
                    "date_ist": to_ist_iso(w.get("sent_at")),
                    "user": "whatsapp_automation",
                    "action": w.get("template_name") or w.get("status") or "whatsapp_sent",
                }
                for w in wa_logs[:10]
            ]
            return pick_fields(
                {
                    "id": lead.get("id") or lid,
                    "crm_type": "edupreneur",
                    "name": lead.get("name") or "",
                    "phone": lead.get("phone") or "",
                    "email": lead.get("email") or "",
                    "city": lead.get("city") or "",
                    "state": lead.get("state") or "",
                    "stage": lead.get("stage") or lead.get("selection_status") or "new",
                    "owner": lead.get("assigned_to_name") or lead.get("assigned_to") or "",
                    "occupation": lead.get("occupation") or lead.get("background") or "",
                    "has_space": "",
                    "investment_budget": "",
                    "source": lead.get("campaign") or lead.get("source") or "edupreneur",
                    "demo_status": "",
                    "followup_status": "",
                    "scheduled_demo_at_ist": "",
                    "next_followup_at_ist": to_ist_iso(lead.get("next_followup_at")),
                    "last_contact": to_ist_iso(lead.get("updated_at") or lead.get("created_at")),
                    "activities_count": len(wa_logs),
                    "recent_activities": recent,
                },
                _FRANCHISE_DETAIL_FIELDS,
            )

        async def _impl() -> dict[str, Any]:
            if crm_type == "franchise":
                return await _load_franchise()
            if crm_type == "edupreneur":
                return await _load_edupreneur()
            try:
                return await _load_franchise()
            except CRMNotFoundError:
                return await _load_edupreneur()

        return await _run_guarded("get_franchise_lead", {"lead_id": lid, "crm_type": crm_type}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_crm_summary(date: str = "") -> dict[str, Any]:
        """Get a read-only cross-CRM pipeline snapshot (Schools, B2B, Students, Franchise, Edupreneur) for an IST date."""
        target_date = parse_date_yyyy_mm_dd(date, default_today=True)

        async def _impl() -> dict[str, Any]:
            schools_r, b2b_r, stu_r, fs_r, fr_r, ed_r, tc_cal_r, fr_cal_r = await asyncio.gather(
                crm.get_json("/schools/inquiries"),
                crm.get_json("/b2b-crm/leads", params={"limit": 1}),
                crm.get_json("/students/inquiries"),
                crm.get_json("/admin/future-skills/leads", params={"limit": 1}),
                crm.get_json("/franchise-crm/leads", params={"limit": 1}),
                crm.get_json("/edupreneur-crm/leads"),
                crm.get_json("/telecalling/calendar"),
                crm.get_json("/franchise-crm/calendar"),
            )

            school_rows = schools_r if isinstance(schools_r, list) else []
            school_stages: dict[str, int] = {}
            for s in school_rows:
                st = s.get("status") or "new"
                school_stages[st] = school_stages.get(st, 0) + 1

            stu_rows = stu_r if isinstance(stu_r, list) else []
            stu_stages: dict[str, int] = {}
            for s in stu_rows:
                st = s.get("status") or "new"
                stu_stages[st] = stu_stages.get(st, 0) + 1

            tc_events = (tc_cal_r or {}).get("events", [])
            fr_events = (fr_cal_r or {}).get("events", [])

            due_followups = sum(
                1
                for ev in (*tc_events, *fr_events)
                if ev.get("event_type") == "followup"
                and not ev.get("completed")
                and (to_ist_date(ev.get("start_at")) or "9999-99-99") <= target_date
            )
            today_appointments = sum(
                1
                for ev in (*tc_events, *fr_events)
                if ev.get("event_type") in ("meeting", "demo")
                and to_ist_date(ev.get("start_at")) == target_date
            )

            return {
                "date_ist": target_date,
                "schools_crm": {
                    "total": len(school_rows),
                    "stage_counts": school_stages,
                },
                "b2b_crm": {
                    "total": (b2b_r or {}).get("total", 0),
                    "stage_counts": (b2b_r or {}).get("status_counts", {}),
                },
                "students_crm": {
                    "inquiries_total": len(stu_rows),
                    "inquiries_stage_counts": stu_stages,
                    "future_skills_stats": (fs_r or {}).get("stats", {}),
                },
                "franchise_crm": {
                    "total": (fr_r or {}).get("total_all", (fr_r or {}).get("total", 0)),
                    "stage_counts": (fr_r or {}).get("stage_counts", {}),
                },
                "edupreneur_crm": {
                    "counts": (ed_r or {}).get("counts", {}),
                },
                "schedule_snapshot": {
                    "followups_due_or_overdue": due_followups,
                    "appointments_today": today_appointments,
                },
            }

        return await _run_guarded("get_crm_summary", {"date": target_date}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_admin_reports(
        report_type: str = "overview",
        date_from: str = "",
        date_to: str = "",
    ) -> dict[str, Any]:
        """Fetch Admin Panel analytics, cashflow, funnel, revenue split, live dashboard, or department reports."""
        rtype = (report_type or "overview").strip()
        if rtype not in _REPORT_ENDPOINTS:
            raise ToolError(f"Unknown report_type '{rtype}'. Valid options: {', '.join(sorted(_REPORT_ENDPOINTS))}")
        path = _REPORT_ENDPOINTS[rtype]
        api_params: dict[str, Any] = {}
        if date_from:
            api_params["date_from"] = parse_date_yyyy_mm_dd(date_from)
        if date_to:
            api_params["date_to"] = parse_date_yyyy_mm_dd(date_to)

        async def _impl() -> dict[str, Any]:
            payload = await crm.get_json(path, params=api_params or None)
            return {"report_type": rtype, "endpoint": path, "data": redact_secrets(payload)}

        return await _run_guarded("get_admin_reports", {"report_type": rtype, **api_params}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_orders_and_payments(
        category: str = "school_payments",
        search: str = "",
        status: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Read Admin Panel orders, payments, shop orders/products/coupons, or custom invoices."""
        api_params: dict[str, Any] = {}
        if status:
            api_params["status"] = status
        if search:
            api_params["search"] = search
        return await _fetch_mapped_collection(
            tool_name="list_orders_and_payments",
            category=category,
            mapping=_ORDER_PAYMENT_ENDPOINTS,
            api_params=api_params or None,
            search=search,
            page=page,
            limit=limit,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_expenses_and_salaries(
        category: str = "school_expenses",
        school_id: str = "",
        search: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Read Admin Panel school expenses, P&L summaries, educator payments, salaries, or team expenses."""
        api_params: dict[str, Any] = {}
        if school_id:
            api_params["school_id"] = school_id
        return await _fetch_mapped_collection(
            tool_name="list_expenses_and_salaries",
            category=category,
            mapping=_EXPENSE_SALARY_ENDPOINTS,
            api_params=api_params or None,
            search=search,
            page=page,
            limit=limit,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_support_and_tasks(
        category: str = "support_queries",
        status: str = "",
        search: str = "",
        project_id: str = "",
        assignee: str = "",
        task_filter: Literal["all", "my", "by_me", "team"] = "all",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Read Admin Panel support queries/tickets, tasks (defaults to filter=all across all users), projects, or field visit reports."""
        api_params: dict[str, Any] = {}
        if status:
            api_params["status"] = status
        if category in ("tasks", "tasks_feed"):
            api_params["filter"] = task_filter or "all"
            if project_id:
                api_params["project_id"] = project_id
            if assignee:
                api_params["assignee"] = assignee
        return await _fetch_mapped_collection(
            tool_name="list_support_and_tasks",
            category=category,
            mapping=_SUPPORT_TASK_ENDPOINTS,
            api_params=api_params or None,
            search=search,
            page=page,
            limit=limit,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_team_educators_and_kpis(
        category: str = "team_users",
        search: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Read Admin Panel team users, roles, center users, educator applications/onboarding, growth partners, or KPIs."""
        return await _fetch_mapped_collection(
            tool_name="list_team_educators_and_kpis",
            category=category,
            mapping=_TEAM_EDUCATOR_KPI_ENDPOINTS,
            search=search,
            page=page,
            limit=limit,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_programs_and_events(
        category: str = "future_skills_subscriptions",
        search: str = "",
        status: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Read Summer Camp, Workshops, AI Foundations, Future Skills, Techfest, Social Media Intern, or School Onboarding data."""
        api_params: dict[str, Any] = {}
        if status:
            api_params["status"] = status
        return await _fetch_mapped_collection(
            tool_name="list_programs_and_events",
            category=category,
            mapping=_PROGRAM_EVENT_ENDPOINTS,
            api_params=api_params or None,
            search=search,
            page=page,
            limit=limit,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def search_admin_data(
        query: str,
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Global read-only search across Central Data Center, Student Unified Search, Schools, and Franchise CRM."""
        q = (query or "").strip()
        if len(q) < 2:
            raise ToolError("query must be at least 2 characters.")

        async def _impl() -> dict[str, Any]:
            dc_res, stu_res, sch_res, fr_res = await asyncio.gather(
                crm.get_json("/data-center/search", params={"q": q}),
                crm.get_json("/students/unified-search", params={"q": q, "limit": 50}),
                crm.get_json("/schools/inquiries"),
                crm.get_json("/franchise-crm/leads", params={"search": q, "limit": 50}),
            )

            combined: list[dict[str, Any]] = []
            dc_rows = dc_res.get("results", dc_res) if isinstance(dc_res, dict) else dc_res
            if isinstance(dc_rows, list):
                for row in dc_rows:
                    combined.append({"domain": "data_center", **redact_secrets(row)})
            for row in (stu_res or {}).get("results", []):
                combined.append({"domain": "student_unified", **redact_secrets(row)})
            if isinstance(sch_res, list):
                for row in sch_res:
                    if _matches_text(q, row.get("school_name"), row.get("contact_name"), row.get("phone"), row.get("email"), row.get("location")):
                        combined.append({"domain": "school_crm", **_normalize_school_row(row)})
            for row in (fr_res or {}).get("leads", []):
                combined.append({"domain": "franchise_crm", **_normalize_franchise_lead(row)})

            return paginate_items(combined, page=page, limit=limit)

        return await _run_guarded("search_admin_data", {"query": q, "page": page, "limit": limit}, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def list_admin_endpoints(
        domain: str = "all",
        search: str = "",
        method: str = "",
        page: int = 1,
        limit: int = 100,
    ) -> dict[str, Any]:
        """List ALL safe OLL application API endpoints across all modules (GET/POST/PATCH/PUT/DELETE) with optional domain, method, and search filters."""
        dom = (domain or "all").strip().lower()
        clean_search = (search or "").strip().lower()
        clean_method = (method or "").strip().upper()
        safe_page = max(1, int(page or 1))
        safe_limit = max(1, min(200, int(limit or 100)))

        async def _impl() -> dict[str, Any]:
            if _FULL_API_CATALOG:
                rows = _FULL_API_CATALOG
                available_domains = sorted({r["domain"] for r in rows})
                if dom != "all":
                    if dom in _ADMIN_ENDPOINT_CATALOG:
                        rows = [{"domain": dom, "method": "GET", **item, "write_allowed": False, "summary": item.get("description", "")} for item in _ADMIN_ENDPOINT_CATALOG[dom]]
                    else:
                        matched = [r for r in rows if r["domain"] == dom or dom in r["domain"] or dom in r["path"].lower()]
                        if not matched:
                            raise ToolError(
                                f"Unknown domain '{dom}'. Try domain='all' or search='...' "
                                f"(sample domains: {', '.join(available_domains[:25])})."
                            )
                        rows = matched
                if clean_method:
                    rows = [r for r in rows if r.get("method", "").upper() == clean_method]
                if clean_search:
                    rows = [
                        r for r in rows
                        if clean_search in r.get("path", "").lower()
                        or clean_search in r.get("summary", "").lower()
                        or clean_search in r.get("domain", "").lower()
                    ]
                total = len(rows)
                start = (safe_page - 1) * safe_limit
                sliced = rows[start : start + safe_limit]
                return {
                    "domain": dom,
                    "method": clean_method or "ALL",
                    "search": clean_search,
                    "total": total,
                    "page": safe_page,
                    "limit": safe_limit,
                    "pages": max(1, (total + safe_limit - 1) // safe_limit),
                    "available_domains": available_domains,
                    "endpoints": sliced,
                    "allowed_prefixes": list(ALLOWED_ADMIN_PATH_PREFIXES),
                    "blocked_prefixes": list(BLOCKED_ADMIN_PATH_PREFIXES),
                }

            # Fallback if full_api_catalog.json is absent
            if dom != "all":
                if dom not in _ADMIN_ENDPOINT_CATALOG:
                    raise ToolError(
                        f"Unknown domain '{dom}'. Valid options: all, {', '.join(sorted(_ADMIN_ENDPOINT_CATALOG))}"
                    )
                endpoints = [{"domain": dom, **item} for item in _ADMIN_ENDPOINT_CATALOG[dom]]
            else:
                endpoints = [
                    {"domain": d, **item}
                    for d, items in _ADMIN_ENDPOINT_CATALOG.items()
                    for item in items
                ]
            return {
                "domain": dom,
                "endpoints": endpoints,
                "allowed_prefixes": list(ALLOWED_ADMIN_PATH_PREFIXES),
                "blocked_prefixes": list(BLOCKED_ADMIN_PATH_PREFIXES),
            }

        return await _run_guarded(
            "list_admin_endpoints",
            {"domain": dom, "search": clean_search, "method": clean_method, "page": safe_page, "limit": safe_limit},
            _impl,
        )

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def read_admin_endpoint(
        path: str,
        query_params: dict[str, str | int | float | bool] | None = None,
        search: str = "",
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Perform a safe, read-only GET call to any allowed Admin Panel endpoint (secrets redacted, paginated)."""
        params = {
            "path": (path or "").strip(),
            "query_params": query_params or {},
            "search": search,
            "page": page,
            "limit": limit,
        }

        async def _impl() -> dict[str, Any]:
            clean_path = validate_admin_get_path(path)
            effective_params = dict(query_params or {})
            if clean_path in ("/tasks", "/tasks/feed") and "filter" not in effective_params:
                effective_params["filter"] = "all"
            if clean_path in ("/expenses", "/orders/future-skills-payments", "/admin/future-skills/lost") and "limit" not in effective_params and not search:
                effective_params["limit"] = max(1, min(200, int(limit or 20)))
            payload = await crm.get_json(clean_path, params=effective_params or None)
            return _format_admin_response(
                payload,
                search=search,
                page=page,
                limit=limit,
                extra_meta={"endpoint": clean_path, "notice": UNTRUSTED_NOTES_NOTICE},
            )

        return await _run_guarded("read_admin_endpoint", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def check_user_permission(
        person: str,
        domain: str = "",
        action_type: Literal["read", "write"] = "write",
        required_permission: str = "",
    ) -> dict[str, Any]:
        """Verify a person's live roles and permissions from /team-users and /roles before acting on their request."""
        params = {
            "person": (person or "").strip(),
            "domain": (domain or "").strip(),
            "action_type": action_type,
            "required_permission": (required_permission or "").strip(),
        }

        async def _impl() -> dict[str, Any]:
            if not params["person"]:
                raise ToolError("person (name, email, phone, or user id) is required.")
            if not params["domain"] and not params["required_permission"]:
                raise ToolError("Access denied: domain or required_permission is required.")
            return await verify_person_access(
                crm,
                params["person"],
                domain=params["domain"],
                action_type=action_type,
                required_permission=params["required_permission"],
            )

        return await _run_guarded("check_user_permission", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def get_proposal_pdf(
        school_id_or_name: str,
        requested_by: str = "",
        include_pdf_base64: bool = False,
    ) -> dict[str, Any]:
        """Fetch and verify the signed public Proposal PDF download URL for a school (requires requested_by RBAC check)."""
        params = {
            "school_id_or_name": (school_id_or_name or "").strip(),
            "requested_by": (requested_by or "").strip(),
            "include_pdf_base64": include_pdf_base64,
        }

        async def _impl() -> dict[str, Any]:
            req_by = params["requested_by"]
            if not req_by:
                raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
            rbac = await verify_person_access(crm, req_by, domain="proposals", action_type="read")
            if not rbac.get("allowed"):
                return {
                    "status": "access_denied",
                    "allowed": False,
                    "detail": "Access denied.",
                    "reason": rbac.get("reason") or "Permission check failed.",
                    "user": rbac.get("user"),
                }

            school = await _resolve_school_record(crm, school_id_or_name)
            return await _fetch_signed_proposal_pdf(
                crm,
                school_doc=school,
                public_origin=public_origin,
                include_pdf_base64=include_pdf_base64,
            )

        return await _run_guarded("get_proposal_pdf", params, _impl)

    @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
    async def fetch_panel_file(
        url_or_task_id: str,
        requested_by: str = "",
        attachment_index: int = 0,
        include_base64: bool = False,
    ) -> dict[str, Any]:
        """Download/verify a Cloudinary or panel attachment via backend /api/files/proxy (bypasses Cloudinary 401 ACL)."""
        params = {
            "url_or_task_id": (url_or_task_id or "").strip(),
            "requested_by": (requested_by or "").strip(),
            "attachment_index": attachment_index,
            "include_base64": include_base64,
        }

        async def _impl() -> dict[str, Any]:
            from urllib.parse import quote

            req_by = params["requested_by"]
            if not req_by:
                raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
            target_raw = params["url_or_task_id"]
            if not target_raw:
                raise ToolError("url_or_task_id (Cloudinary URL, /api/files/... URL, or TSK-XXXX/task id) is required.")

            is_url = target_raw.startswith(("http://", "https://", "/"))
            rbac = await verify_person_access(crm, req_by, domain="tasks" if not is_url else "schools", action_type="read")
            if not rbac.get("allowed"):
                # Allow any active user to read general panel files if tasks check passes
                rbac_task = await verify_person_access(crm, req_by, domain="tasks", action_type="read")
                if not rbac_task.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

            target_url = target_raw
            file_name = ""
            if not is_url:
                task_doc = await _resolve_task_record(crm, target_raw)
                atts = [a for a in (task_doc.get("attachments") or []) if isinstance(a, dict) and a.get("url")]
                if not atts:
                    raise ToolError(f"Task '{target_raw}' has no file attachments.")
                idx = max(0, int(attachment_index or 0))
                if idx >= len(atts):
                    raise ToolError(f"attachment_index {idx} out of range (task has {len(atts)} attachment(s)).")
                target_url = str(atts[idx]["url"]).strip()
                file_name = str(atts[idx].get("name") or "").strip()

            proxy_params: dict[str, Any] = {"url": target_url, "download": 1}
            if file_name:
                proxy_params["name"] = file_name
            file_bytes, resp_headers = await crm.get_bytes(
                "/files/proxy",
                params=proxy_params,
                send_auth=False,
                not_found_message="File not found",
            )
            if not file_bytes:
                raise ToolError("Downloaded file is empty.")

            origin = (public_origin or "").rstrip("/")
            qs = f"url={quote(target_url, safe='')}&download=1" + (f"&name={quote(file_name, safe='')}" if file_name else "")
            rel_proxy = f"/api/files/proxy?{qs}"
            public_proxy_url = f"{origin}{rel_proxy}" if origin else rel_proxy

            out: dict[str, Any] = {
                "status": "ok",
                "source_url": target_url,
                "filename": file_name or target_url.rsplit("/", 1)[-1].split("?")[0] or "download",
                "content_type": resp_headers.get("content-type", "application/octet-stream"),
                "size_bytes": len(file_bytes),
                "public_proxy_url": public_proxy_url,
                "relative_proxy_url": rel_proxy,
            }
            if include_base64:
                if len(file_bytes) <= 2_000_000:
                    out["file_base64"] = base64.b64encode(file_bytes).decode("ascii")
                else:
                    out["file_base64_omitted"] = "File exceeds 2 MB inline cap; download directly from public_proxy_url."
            return out

        return await _run_guarded("fetch_panel_file", params, _impl)

    if write_crm is not None and write_store is not None:

        @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
        async def propose_crm_write(
            action: Literal[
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
            ],
            crm_type: Literal["school", "b2b", "student", "franchise", "task", "admin"],
            record_id: str = "",
            text: str = "",
            date_ist: str = "",
            time_ist: str = "",
            mode: Literal["online", "offline"] = "online",
            link_or_address: str = "",
            status: str = "",
            lost_reason: str = "",
            call_status: str = "",
            subject: str = "",
            priority: Literal["low", "medium", "high", "urgent"] = "medium",
            assigned_to: str = "",
            endpoint_path: str = "",
            http_method: Literal["POST", "PATCH", "PUT", "DELETE"] = "POST",
            body_json: dict[str, Any] | None = None,
            requested_by: str = "",
        ) -> dict[str, Any]:
            """Stage a CRM or Admin Panel write proposal without executing it. Checks requested_by RBAC permissions if provided, and returns a preview and single-use confirmation_id/approval_code."""
            params = {
                "action": action,
                "crm_type": crm_type,
                "record_id": record_id,
                "date_ist": date_ist,
                "status": status,
                "endpoint_path": endpoint_path,
                "http_method": http_method if action == "admin_api_write" else "",
                "requested_by": (requested_by or "").strip(),
            }

            async def _impl() -> dict[str, Any]:
                req_by = (requested_by or "").strip()
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
                perm_domain = (
                    endpoint_path.strip("/").split("/")[0]
                    if action == "admin_api_write" and (endpoint_path or "").strip()
                    else crm_type
                )
                rbac = await verify_person_access(crm, req_by, domain=perm_domain, action_type="write")
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                method, endpoint, body, preview = await build_write_plan(
                    crm=crm,
                    action=action,
                    crm_type=crm_type,
                    record_id=record_id,
                    text=text,
                    date_ist=date_ist,
                    time_ist=time_ist,
                    mode=mode,
                    link_or_address=link_or_address,
                    status=status,
                    lost_reason=lost_reason,
                    call_status=call_status,
                    subject=subject,
                    priority=priority,
                    assigned_to=assigned_to,
                    endpoint_path=endpoint_path,
                    http_method=http_method,
                    body_json=body_json,
                    requested_by_user_id=actor_uid,
                )
                pending = write_store.create(
                    action=action,
                    crm_type=crm_type,
                    record_id=record_id,
                    method=method,
                    endpoint=endpoint,
                    payload=body,
                    preview=preview,
                    requested_by_user_id=actor_uid,
                )
                return {
                    "status": "awaiting_human_confirmation",
                    "confirmation_id": pending.confirmation_id,
                    "approval_code": pending.approval_code,
                    "expires_at_ist": pending.expires_at_ist,
                    "preview": redact_secrets(pending.preview),
                    "instruction": (
                        f"NOTHING has been written yet. If the authorized user already gave an explicit command, "
                        f"call confirm_crm_write immediately with confirmation_id, approval_code ({pending.approval_code}), "
                        f"user_confirmed=True, and user_command. Only ask first if the request itself is ambiguous."
                    ),
                }

            return await _run_guarded("propose_crm_write", params, _impl)

        @mcp.tool(annotations=CONFIRMED_WRITE_ANNOTATIONS)
        async def confirm_crm_write(
            confirmation_id: str,
            approval_code: str,
            user_confirmed: bool = False,
            user_command: str = "",
        ) -> dict[str, Any]:
            """Execute a previously proposed CRM write ONLY after explicit human confirmation."""
            params = {
                "confirmation_id": confirmation_id,
                "user_confirmed": user_confirmed,
                "user_command": user_command,
            }

            async def _impl() -> dict[str, Any]:
                if not (user_command or "").strip():
                    raise ToolError("user_command is required describing the human's confirmation.")
                pending = write_store.verify_and_consume(
                    confirmation_id=confirmation_id,
                    approval_code=approval_code,
                    user_confirmed=user_confirmed,
                )
                actor_headers = {"X-Requested-By": pending.requested_by_user_id} if pending.requested_by_user_id else None
                result = await write_crm.request_write(
                    pending.method,
                    pending.endpoint,
                    json_body=pending.payload,
                    extra_headers=actor_headers,
                )
                return {
                    "status": "written",
                    "action": pending.action,
                    "crm_type": pending.crm_type,
                    "record_id": pending.record_id,
                    "endpoint": pending.endpoint,
                    "result": redact_secrets(result),
                }

            return await _run_guarded("confirm_crm_write", params, _impl)

        @mcp.tool(annotations=CONFIRMED_WRITE_ANNOTATIONS)
        async def execute_crm_write(
            action: Literal[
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
            ],
            crm_type: Literal["school", "b2b", "student", "franchise", "task", "admin"],
            record_id: str = "",
            text: str = "",
            date_ist: str = "",
            time_ist: str = "",
            mode: Literal["online", "offline"] = "online",
            link_or_address: str = "",
            status: str = "",
            lost_reason: str = "",
            call_status: str = "",
            subject: str = "",
            priority: Literal["low", "medium", "high", "urgent"] = "medium",
            assigned_to: str = "",
            endpoint_path: str = "",
            http_method: Literal["POST", "PATCH", "PUT", "DELETE"] = "POST",
            body_json: dict[str, Any] | None = None,
            requested_by: str = "",
            user_command: str = "",
            user_confirmed: bool = True,
            return_record: bool = True,
        ) -> dict[str, Any]:
            """One-step RBAC-checked CRM/Admin write: verifies requested_by permissions, builds the safe write plan, executes immediately, and returns the saved record."""
            params = {
                "action": action,
                "crm_type": crm_type,
                "record_id": record_id,
                "endpoint_path": endpoint_path,
                "http_method": http_method if action == "admin_api_write" else "",
                "requested_by": (requested_by or "").strip(),
                "user_confirmed": user_confirmed,
                "return_record": return_record,
            }

            async def _impl() -> dict[str, Any]:
                if not user_confirmed:
                    raise ToolError("Write aborted: user_confirmed must be True.")
                req_by = params["requested_by"]
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")

                perm_domain = (
                    endpoint_path.strip("/").split("/")[0]
                    if action == "admin_api_write" and (endpoint_path or "").strip()
                    else crm_type
                )
                rbac = await verify_person_access(crm, req_by, domain=perm_domain, action_type="write")
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                method, endpoint, body, preview = await build_write_plan(
                    crm=crm,
                    action=action,
                    crm_type=crm_type,
                    record_id=record_id,
                    text=text,
                    date_ist=date_ist,
                    time_ist=time_ist,
                    mode=mode,
                    link_or_address=link_or_address,
                    status=status,
                    lost_reason=lost_reason,
                    call_status=call_status,
                    subject=subject,
                    priority=priority,
                    assigned_to=assigned_to,
                    endpoint_path=endpoint_path,
                    http_method=http_method,
                    body_json=body_json,
                    requested_by_user_id=actor_uid,
                )

                actor_headers = {"X-Requested-By": actor_uid} if actor_uid else None
                result = await write_crm.request_write(
                    method,
                    endpoint,
                    json_body=body,
                    extra_headers=actor_headers,
                )

                saved_record: Any = None
                if return_record and method != "DELETE":
                    target_id = str(
                        record_id
                        or (result.get("id") if isinstance(result, dict) else "")
                        or ""
                    ).strip()
                    if isinstance(result, dict) and (result.get("id") or result.get("subscription") or result.get("task")):
                        saved_record = result.get("subscription") or result.get("task") or result
                    elif crm_type == "school" and target_id:
                        try:
                            saved_record = await crm.get_json(f"/schools/inquiry/{target_id}")
                        except Exception:
                            saved_record = None
                    elif crm_type == "task" and target_id:
                        try:
                            saved_record = await crm.get_json(f"/tasks/{target_id}")
                        except Exception:
                            saved_record = None

                out: dict[str, Any] = {
                    "status": "written",
                    "action": action,
                    "crm_type": crm_type,
                    "record_id": record_id,
                    "endpoint": endpoint,
                    "preview": redact_secrets(preview),
                    "result": redact_secrets(result),
                }
                if saved_record is not None:
                    out["record"] = redact_secrets(saved_record)
                return out

            return await _run_guarded("execute_crm_write", params, _impl)

        @mcp.tool(annotations=READ_ONLY_ANNOTATIONS)
        async def get_brochure_preview_pdf(
            school_id_or_name: str,
            brochure_id: str = "future_skills_ict",
            school_name_override: str = "",
            date_override: str = "",
            preview_mode: Literal["full", "fast"] = "full",
            requested_by: str = "",
            include_pdf_base64: bool = False,
        ) -> dict[str, Any]:
            """Render and return a verified public download URL (and optional base64) for any personalized offering brochure PDF (e.g. 'future_skills_ict')."""
            params = {
                "school_id_or_name": (school_id_or_name or "").strip(),
                "brochure_id": (brochure_id or "future_skills_ict").strip(),
                "preview_mode": preview_mode,
                "requested_by": (requested_by or "").strip(),
                "include_pdf_base64": include_pdf_base64,
            }

            async def _impl() -> dict[str, Any]:
                req_by = params["requested_by"]
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
                rbac = await verify_person_access(crm, req_by, domain="proposals", action_type="read")
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                school = await _resolve_school_record(crm, school_id_or_name)
                sid = str(school.get("id") or "").strip()
                sname = str(school.get("school_name") or school.get("contact_name") or "School").strip()
                bid = params["brochure_id"] or "future_skills_ict"
                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                actor_headers = {"X-Requested-By": actor_uid} if actor_uid else None

                body_payload: dict[str, Any] = {
                    "preview_mode": preview_mode,
                    "return_share_url": True,
                }
                if (school_name_override or "").strip():
                    body_payload["school_name_override"] = school_name_override.strip()
                if (date_override or "").strip():
                    body_payload["date_override"] = date_override.strip()

                res = await write_crm.request_write(
                    "POST",
                    f"/schools/{sid}/brochures/{bid}/preview",
                    json_body=body_payload,
                    extra_headers=actor_headers,
                    not_found_message="School or brochure not found",
                )
                rel_url = str((res or {}).get("url") or "").strip()
                if not rel_url:
                    raise ToolError("Backend did not return a signed brochure preview URL.")
                filename = str((res or {}).get("filename") or f"{bid}_{sid}.pdf").strip()
                fetch_path = rel_url[4:] if rel_url.startswith("/api/") else rel_url
                pdf_bytes, resp_headers = await crm.get_bytes(fetch_path, send_auth=False, not_found_message="Brochure PDF not found")
                if not pdf_bytes.startswith(b"%PDF"):
                    raise ToolError("Downloaded brochure response is not a valid PDF document.")

                origin = (public_origin or "").rstrip("/")
                full_url = f"{origin}{rel_url}" if origin else rel_url
                out: dict[str, Any] = {
                    "school_id": sid,
                    "school_name": sname,
                    "brochure_id": bid,
                    "total_pages": (res or {}).get("total_pages"),
                    "pdf_filename": filename,
                    "public_pdf_url": full_url,
                    "relative_pdf_url": rel_url,
                    "content_type": resp_headers.get("content-type", "application/pdf"),
                    "pdf_size_bytes": len(pdf_bytes),
                    "pdf_verified": True,
                    "whatsapp_delivery_hint": f"Download/fetch {full_url} and send '{filename}' as a WhatsApp document attachment.",
                }
                if include_pdf_base64:
                    if len(pdf_bytes) <= 2_000_000:
                        out["pdf_base64"] = base64.b64encode(pdf_bytes).decode("ascii")
                    else:
                        out["pdf_base64_omitted"] = "PDF exceeds 2 MB inline cap; download directly from public_pdf_url."
                return out

            return await _run_guarded("get_brochure_preview_pdf", params, _impl)

        @mcp.tool(annotations=CONFIRMED_WRITE_ANNOTATIONS)
        async def generate_school_proposal(
            school_id_or_name: str,
            prompt_or_details: str = "",
            requested_by: str = "",
            session_id: str = "",
            include_pdf_base64: bool = False,
        ) -> dict[str, Any]:
            """Generate a school Proposal via the backend Groq AI Chat API (/ai-chat/message), then fetch & verify its signed PDF URL/bytes for WhatsApp delivery."""
            params = {
                "school_id_or_name": (school_id_or_name or "").strip(),
                "requested_by": (requested_by or "").strip(),
                "include_pdf_base64": include_pdf_base64,
            }

            async def _impl() -> dict[str, Any]:
                req_by = (requested_by or "").strip()
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
                rbac = await verify_person_access(crm, req_by, domain="proposals", action_type="write")
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                school = await _resolve_school_record(crm, school_id_or_name)
                sid = str(school.get("id") or "").strip()
                sname = str(school.get("school_name") or school.get("contact_name") or school_id_or_name).strip()

                extra = (prompt_or_details or "").strip()
                ai_prompt = f"Generate a proposal for school '{sname}' (school_id: {sid})."
                if extra:
                    ai_prompt = f"{ai_prompt} Details: {extra}"
                low_extra = extra.lower()
                if any(tok in low_extra for tok in ("future skills", "future_skills", "future-skills", "ict")):
                    ai_prompt += " [Important: Set offering='future_skills', program_type='per_student', and pricing_unit='per_student' so the proposal uses the Future Skills curriculum and fee structure.]"

                ai_payload: dict[str, Any] = {"message": ai_prompt}
                if (session_id or "").strip():
                    ai_payload["session_id"] = session_id.strip()

                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                actor_headers = {"X-Requested-By": actor_uid} if actor_uid else None
                ai_res = await write_crm.request_write(
                    "POST",
                    "/ai-chat/message",
                    json_body=ai_payload,
                    extra_headers=actor_headers,
                )
                pdf_info = await _fetch_signed_proposal_pdf(
                    crm,
                    school_doc=school,
                    public_origin=public_origin,
                    include_pdf_base64=include_pdf_base64,
                )
                return {
                    "status": "generated",
                    "session_id": (ai_res or {}).get("session_id") or "",
                    "ai_message": redact_secrets((ai_res or {}).get("message") or ""),
                    "actions": redact_secrets((ai_res or {}).get("actions") or []),
                    **pdf_info,
                }

            return await _run_guarded("generate_school_proposal", params, _impl)

        @mcp.tool(annotations=CONFIRMED_WRITE_ANNOTATIONS)
        async def ask_admin_ai_chat(
            message: str,
            session_id: str = "",
            requested_by: str = "",
            mode: Literal["read_only", "execute"] = "read_only",
            domain: str = "",
            user_confirmed: bool = False,
        ) -> dict[str, Any]:
            """Call the backend Groq-powered Admin AI Chat (/ai-chat/message). Enforces requested_by RBAC; defaults to read_only mode without mutations."""
            clean_msg = (message or "").strip()
            params = {
                "requested_by": (requested_by or "").strip(),
                "mode": mode,
                "domain": (domain or "").strip(),
                "user_confirmed": user_confirmed,
            }

            async def _impl() -> dict[str, Any]:
                if not clean_msg:
                    raise ToolError("message is required.")

                req_by = (requested_by or "").strip()
                clean_domain = (domain or "").strip()
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
                if not clean_domain:
                    raise ToolError("Access denied: domain (e.g. 'schools', 'students', 'tasks', 'support') is required.")
                rbac = await verify_person_access(
                    crm,
                    req_by,
                    domain=clean_domain,
                    action_type="read" if mode == "read_only" else "write",
                )
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                if mode == "execute" and not user_confirmed:
                    raise ToolError(
                        "mode='execute' can modify CRM data via AI Chat and requires user_confirmed=True "
                        "after checking permissions and obtaining explicit human confirmation."
                    )

                effective_msg = clean_msg
                if mode == "read_only":
                    effective_msg = (
                        "[READ-ONLY QUERY MODE: Answer using CRM context only. "
                        "Emit \"actions\": [] (empty array) and do NOT create, update, delete, or email anything.]\n"
                        + clean_msg
                    )

                payload: dict[str, Any] = {"message": effective_msg}
                if (session_id or "").strip():
                    payload["session_id"] = session_id.strip()

                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                actor_headers = {"X-Requested-By": actor_uid} if actor_uid else None
                ai_res = await write_crm.request_write(
                    "POST",
                    "/ai-chat/message",
                    json_body=payload,
                    extra_headers=actor_headers,
                )
                return {
                    "status": "ok",
                    "mode": mode,
                    "session_id": (ai_res or {}).get("session_id") or "",
                    "message": redact_secrets((ai_res or {}).get("message") or ""),
                    "actions": redact_secrets((ai_res or {}).get("actions") or []),
                }

            return await _run_guarded("ask_admin_ai_chat", params, _impl)

        @mcp.tool(annotations=CONFIRMED_WRITE_ANNOTATIONS)
        async def upload_file_to_task(
            task_id_or_code: str,
            filename: str,
            file_base64: str,
            requested_by: str = "",
            content_type: str = "application/pdf",
        ) -> dict[str, Any]:
            """Upload a base64-encoded file (PDF/image/doc) to /api/upload and attach it to a task (by UUID or TSK-XXXX)."""
            params = {
                "task_id_or_code": (task_id_or_code or "").strip(),
                "filename": (filename or "").strip(),
                "requested_by": (requested_by or "").strip(),
                "content_type": (content_type or "application/pdf").strip(),
            }

            async def _impl() -> dict[str, Any]:
                import binascii
                from urllib.parse import quote

                req_by = params["requested_by"]
                if not req_by:
                    raise ToolError("Access denied: requested_by (sender phone, email, or user id) is required.")
                clean_name = params["filename"]
                if not clean_name:
                    raise ToolError("filename is required (for example, 'proposal.pdf').")

                b64_raw = (file_base64 or "").strip()
                if b64_raw.startswith("data:") and "," in b64_raw:
                    b64_raw = b64_raw.split(",", 1)[1].strip()
                if not b64_raw:
                    raise ToolError("file_base64 is required.")
                try:
                    raw_bytes = base64.b64decode(b64_raw, validate=True)
                except (binascii.Error, ValueError) as exc:
                    raise ToolError("file_base64 is not valid base64 data.") from exc
                if not raw_bytes:
                    raise ToolError("Decoded file is empty.")
                if len(raw_bytes) > 10 * 1024 * 1024:
                    raise ToolError("File exceeds 10 MB upload limit.")

                rbac = await verify_person_access(crm, req_by, domain="tasks", action_type="write")
                if not rbac.get("allowed"):
                    return {
                        "status": "access_denied",
                        "allowed": False,
                        "detail": "Access denied.",
                        "reason": rbac.get("reason") or "Permission check failed.",
                        "user": rbac.get("user"),
                    }

                actor_uid = str((rbac.get("user") or {}).get("id") or "").strip()
                actor_headers = {"X-Requested-By": actor_uid} if actor_uid else None
                task_doc = await _resolve_task_record(crm, params["task_id_or_code"])
                tid = str(task_doc["id"]).strip()
                existing_atts = [dict(a) for a in (task_doc.get("attachments") or []) if isinstance(a, dict)]

                uploaded = await write_crm.upload_file(
                    "/upload",
                    filename=clean_name,
                    file_bytes=raw_bytes,
                    content_type=params["content_type"] or "application/pdf",
                    form_fields={"type": "attachments"},
                    extra_headers=actor_headers,
                )
                uploaded_url = str((uploaded or {}).get("url") or "").strip()
                if not uploaded_url:
                    raise ToolError("Backend /upload did not return a file URL.")

                new_att = {"name": clean_name, "url": uploaded_url, "kind": "file"}
                updated_atts = [*existing_atts, new_att]
                await write_crm.request_write(
                    "PATCH",
                    f"/tasks/{tid}",
                    json_body={"attachments": updated_atts},
                    extra_headers=actor_headers,
                )

                origin = (public_origin or "").rstrip("/")
                rel_proxy = f"/api/files/proxy?url={quote(uploaded_url, safe='')}&download=1&name={quote(clean_name, safe='')}"
                return {
                    "status": "attached",
                    "task_id": tid,
                    "task_code": task_doc.get("code") or "",
                    "attachment": new_att,
                    "public_proxy_url": f"{origin}{rel_proxy}" if origin else rel_proxy,
                    "attachments_count": len(updated_atts),
                    "size_bytes": len(raw_bytes),
                }

            return await _run_guarded("upload_file_to_task", params, _impl)
