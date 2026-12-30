"""Comprehensive tests for the OLL CRM read-only MCP server."""
from __future__ import annotations

from contextlib import asynccontextmanager
import base64
import json
import sys
from pathlib import Path
from typing import Any

import httpx
import httpx2
import pytest
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
from starlette.testclient import TestClient

MCP_DIR = Path(__file__).resolve().parent.parent
if str(MCP_DIR) not in sys.path:
    sys.path.insert(0, str(MCP_DIR))

from config import MCPConfig
from crm_client import CRMClient
from security import AuditLogger, SlidingWindowRateLimiter
from server import create_app


TOKEN_A = "token-a-aditi-secret"
TOKEN_B = "token-b-crm-readonly-secret"
SECRET_NOTE_TEXT = "CONFIDENTIAL CALL NOTE: Principal asked for 15% fee discount."


def _build_config(
    *,
    rate_limit: int = 60,
    log_file: str = "",
    bot_email: str = "",
    bot_password: str = "",
    read_token: str = TOKEN_B,
    allow_writes: bool = False,
    write_token: str = "",
) -> MCPConfig:
    return MCPConfig(
        mcp_host="localhost:8001",
        mcp_scheme="http",
        mcp_port=8001,
        access_tokens=(TOKEN_A,),
        admin_api_url="http://crm.local/api",
        admin_read_token=read_token,
        admin_bot_email=bot_email,
        admin_bot_password=bot_password,
        admin_timeout_seconds=5.0,
        rate_limit_per_min=rate_limit,
        stateless_http=True,
        log_file=log_file,
        allow_writes=allow_writes,
        admin_write_token=write_token,
        allowed_hosts=["localhost:8001", "127.0.0.1:*", "localhost:*"],
        allowed_origins=["http://localhost:8001", "http://127.0.0.1:*", "http://localhost:*"],
    )


def _mock_crm_handler(state: dict[str, Any]):
    async def handler(request: httpx.Request) -> httpx.Response:
        state["requests"].append(
            {
                "method": request.method,
                "path": request.url.path,
                "query": dict(request.url.params),
                "auth": request.headers.get("authorization", ""),
                "headers": {k.lower(): v for k, v in request.headers.items()},
            }
        )

        # Ensure Token A is never forwarded to CRM
        assert TOKEN_A not in request.headers.get("authorization", "")

        if state.get("mode") == "down":
            raise httpx.ConnectError("Connection refused", request=request)
        if state.get("mode") == "timeout":
            raise httpx.ReadTimeout("Timed out", request=request)
        if state.get("mode") == "500":
            return httpx.Response(500, json={"detail": "Internal Server Error"})

        if request.url.path == "/api/files/proxy":
            return httpx.Response(
                200,
                content=b"%PDF-1.4\n%Mock Proxied Attachment PDF\n%%EOF\n",
                headers={"content-type": "application/pdf"},
            )

        if request.url.path.startswith("/api/public/brochure-proposals/"):
            return httpx.Response(
                200,
                content=b"%PDF-1.4\n%Mock OLL Future Skills Brochure PDF\n%%EOF\n",
                headers={"content-type": "application/pdf"},
            )

        if request.url.path == "/api/schools/sch-1/brochures/future_skills_ict/preview" and request.method == "POST":
            body = json.loads(request.content.decode()) if request.content else {}
            if body.get("return_share_url"):
                return httpx.Response(
                    200,
                    json={
                        "url": "/api/public/brochure-proposals/bro-1/OLL_Future_Skills.pdf?exp=9999999999&sig=sig-bro-1",
                        "filename": "OLL_Future_Skills.pdf",
                        "total_pages": 18,
                    },
                )
            return httpx.Response(
                200,
                content=b"%PDF-1.4\n%Raw Streamed Brochure PDF\n%%EOF\n",
                headers={"content-type": "application/pdf"},
            )

        if request.url.path == "/api/orders/future-skills-payments":
            return httpx.Response(
                200,
                json={
                    "payments": [
                        {"id": "FSP-1", "student_name": "Asha", "paid_amount": 2000},
                        {"id": "FSP-2", "student_name": "Rohan", "paid_amount": 3000},
                        {"id": "FSP-3", "student_name": "Meera", "paid_amount": 2500},
                    ],
                    "total_paid": 7500,
                    "count": 3,
                },
            )

        if request.url.path == "/api/public/proposals/sch-1.pdf":
            if request.url.params.get("sig") == "sig-sch-1-valid":
                return httpx.Response(
                    200,
                    content=b"%PDF-1.4\n%Mock OLL Proposal PDF for Sunrise Public School\n%%EOF\n",
                    headers={"content-type": "application/pdf"},
                )
            return httpx.Response(403, json={"detail": "Invalid signature"})

        if request.url.path == "/api/auth/login":
            body = json.loads(request.content.decode())
            if body.get("email") == "aditi_bot@oll.co" and body.get("password") == "strong-bot-pass":
                state["login_calls"] = state.get("login_calls", 0) + 1
                state["current_token"] = "token-b-refreshed"
                return httpx.Response(200, json={"access_token": "token-b-refreshed", "token_type": "bearer"})
            return httpx.Response(401, json={"detail": "Invalid credentials"})

        expected_token = state.get("current_token", TOKEN_B)
        if state.get("mode") == "expired_once" and request.headers.get("authorization") == f"Bearer {TOKEN_B}":
            return httpx.Response(401, json={"detail": "Token expired"})
        if state.get("mode") == "expired":
            return httpx.Response(401, json={"detail": "Token expired"})
        if request.headers.get("authorization") != f"Bearer {expected_token}":
            return httpx.Response(401, json={"detail": "Invalid token"})

        p = request.url.path
        if p == "/api/schools/inquiries":
            rows = [
                {
                    "id": "sch-1",
                    "school_name": "Sunrise Public School",
                    "contact_name": "Anita Sharma",
                    "contact_role": "Principal",
                    "phone": "9876543210",
                    "email": "principal@sunrise.edu",
                    "location": "Pune",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "board": "CBSE",
                    "student_count": "800",
                    "status": "meeting_done",
                    "assigned_to_name": "Rohan",
                    "relationship_manager_name": "Neha",
                    "meeting_date": "2026-12-29",
                    "meeting_time": "11:30",
                    "meeting_type": "online",
                    "followup_date": "2026-12-29",
                    "followup_comment": "Send STEM lab quote",
                    "updated_at": "2026-12-28T18:45:00Z",  # 2026-12-29T00:15:00+05:30 IST
                    "password_hash": "MUST_NOT_LEAK",
                    "internal_secret": "SECRET_XYZ",
                }
            ]
            # Add extra schools to test pagination cap (>50)
            for idx in range(2, 62):
                rows.append(
                    {
                        "id": f"sch-{idx}",
                        "school_name": f"Valley School {idx}",
                        "contact_name": f"Contact {idx}",
                        "location": "Mumbai",
                        "state": "Maharashtra",
                        "status": "new",
                        "assigned_to_name": "Asha",
                    }
                )
            return httpx.Response(200, json=rows)

        if p == "/api/schools/inquiry/sch-1":
            return httpx.Response(
                200,
                json={
                    "id": "sch-1",
                    "school_name": "Sunrise Public School",
                    "contact_name": "Anita Sharma",
                    "contact_role": "Principal",
                    "phone": "9876543210",
                    "email": "principal@sunrise.edu",
                    "location": "Pune",
                    "state": "Maharashtra",
                    "board": "CBSE",
                    "student_count": "800",
                    "status": "meeting_done",
                    "assigned_to_name": "Rohan",
                    "relationship_manager_name": "Neha",
                    "meeting_date": "2026-12-29",
                    "meeting_time": "11:30",
                    "meeting_type": "online",
                    "followup_date": "2026-12-29",
                    "followup_comment": "Send STEM lab quote",
                    "updated_at": "2026-12-28T18:45:00Z",
                    "password_hash": "MUST_NOT_LEAK",
                },
            )

        if p == "/api/schools/sch-1/history":
            return httpx.Response(
                200,
                json={
                    "school_id": "sch-1",
                    "history": [
                        {
                            "type": "followup",
                            "date": "2026-12-28T12:00:00Z",
                            "description": "Followup scheduled",
                            "details": {"followup_comment": SECRET_NOTE_TEXT, "author": "Rohan"},
                        }
                    ],
                },
            )

        if p == "/api/schools/comments/sch-1":
            return httpx.Response(
                200,
                json=[
                    {"author": "Rohan", "text": "Shared robotics brochure", "created_at": "2026-12-28T10:00:00Z"}
                ],
            )

        if p == "/api/b2b-crm/leads":
            return httpx.Response(
                200,
                json={
                    "leads": [
                        {
                            "id": "b2b-1",
                            "name": "Vikram Mehta",
                            "school_name": "Oakridge Academy",
                            "city": "Bengaluru",
                            "state": "Karnataka",
                            "status": "follow_up",
                            "assigned_to_name": "Karan",
                            "followup_status": "scheduled",
                            "next_followup_at": "2026-12-28T19:00:00Z",  # 2026-12-29T00:30:00+05:30 IST
                            "followup_notes": "Call after 2 PM",
                            "scheduled_demo_at": "2026-12-29T09:30:00Z",  # 15:00 IST
                            "demo_type": "online_meet",
                            "demo_link": "https://meet.jit.si/oll-demo",
                        }
                    ],
                    "total": 1,
                    "status_counts": {"follow_up": 1},
                },
            )

        if p == "/api/telecalling/calendar":
            return httpx.Response(
                200,
                json={
                    "total": 2,
                    "events": [
                        {
                            "id": "school-followup-sch-1",
                            "event_type": "followup",
                            "school_inquiry_id": "sch-1",
                            "name": "Anita Sharma",
                            "school_name": "Sunrise Public School",
                            "assigned_to_name": "Rohan",
                            "start_at": "2026-12-29T10:00",
                            "followup_status": "scheduled",
                            "completed": False,
                            "notes": "Send STEM lab quote",
                        },
                        {
                            "id": "school-meeting-sch-1",
                            "event_type": "meeting",
                            "school_inquiry_id": "sch-1",
                            "name": "Anita Sharma",
                            "school_name": "Sunrise Public School",
                            "assigned_to_name": "Rohan",
                            "start_at": "2026-12-29T11:30",
                            "mode": "online",
                            "link": "https://meet.jit.si/sunrise",
                            "demo_status": "scheduled",
                            "completed": False,
                        },
                    ],
                },
            )

        if p == "/api/students/inquiries":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "stu-1",
                        "name": "Aarav Patel",
                        "learner_type": "child",
                        "age_group": "10-12",
                        "phone": "9811122233",
                        "email": "parent@patel.in",
                        "city": "Pune",
                        "skill": "Robotics",
                        "learning_mode": "online",
                        "status": "new",
                        "assigned_to_name": "Meera",
                        "assigned_educator_name": "Dev",
                        "demo_date": "2026-12-29",
                        "demo_time": "17:00",
                        "followup_date": "2026-12-29",
                        "notes": "Interested in weekend batch",
                        "created_at": "2026-12-27T08:00:00Z",
                    }
                ],
            )

        if p == "/api/students/inquiry/stu-1":
            return httpx.Response(
                200,
                json={
                    "id": "stu-1",
                    "name": "Aarav Patel",
                    "learner_type": "child",
                    "age_group": "10-12",
                    "phone": "9811122233",
                    "email": "parent@patel.in",
                    "city": "Pune",
                    "skill": "Robotics",
                    "learning_mode": "online",
                    "selected_center_name": "Pune FC Road",
                    "status": "new",
                    "assigned_to_name": "Meera",
                    "assigned_educator_name": "Dev",
                    "demo_date": "2026-12-29",
                    "demo_time": "17:00",
                    "followup_date": "2026-12-29",
                    "conversion_amount": "15000",
                    "sessions_count": "24",
                    "source": "website",
                    "created_at": "2026-12-27T08:00:00Z",
                    "updated_at": "2026-12-28T08:00:00Z",
                    "comments": [],
                },
            )

        if p == "/api/admin/future-skills/leads":
            return httpx.Response(
                200,
                json={
                    "leads": [
                        {
                            "id": "fs-1",
                            "lead_ref": "FS-101",
                            "name": "Diya Nair",
                            "phone": "9822233344",
                            "email": "diya@nair.in",
                            "city": "Pune",
                            "program": "AI Foundations",
                            "status": "followup",
                            "assigned_to_name": "Meera",
                            "next_followup_at": "2026-12-28T09:00:00Z",
                            "created_at": "2026-12-26T09:00:00Z",
                        }
                    ],
                    "total": 1,
                    "stats": {"total": 1, "active": 1},
                },
            )

        if p == "/api/students/unified-search":
            return httpx.Response(
                200,
                json={
                    "query": request.url.params.get("q", ""),
                    "count": 1,
                    "results": [
                        {
                            "source": "student_payments",
                            "source_label": "Cashfree · Center Payment",
                            "id": "pay-1",
                            "name": "Aarav Patel",
                            "phone": "9811122233",
                            "email": "parent@patel.in",
                            "city": "Pune",
                            "skill": "Robotics",
                            "status": "paid",
                            "created_at": "2026-12-25T10:00:00Z",
                        }
                    ],
                },
            )

        if p == "/api/franchise-crm/leads":
            return httpx.Response(
                200,
                json={
                    "leads": [
                        {
                            "id": "fr-1",
                            "name": "Rajesh Kulkarni",
                            "phone": "9833344455",
                            "email": "rajesh@kulkarni.in",
                            "city": "Nashik",
                            "state": "Maharashtra",
                            "status": "demo_scheduled",
                            "assigned_to_name": "Komal",
                            "occupation": "School Director",
                            "has_space": "yes",
                            "investment_budget": "2.5L",
                            "next_followup_at": "2026-12-29T06:00:00Z",
                            "scheduled_demo_at": "2026-12-29T10:00:00Z",
                            "created_at": "2026-12-20T10:00:00Z",
                            "password_hash": "DO_NOT_LEAK",
                        }
                    ],
                    "total": 1,
                    "total_all": 1,
                    "stage_counts": {"all": 1, "demo_scheduled": 1},
                },
            )

        if p == "/api/franchise-crm/leads/fr-1":
            return httpx.Response(
                200,
                json={
                    "lead": {
                        "id": "fr-1",
                        "name": "Rajesh Kulkarni",
                        "phone": "9833344455",
                        "email": "rajesh@kulkarni.in",
                        "city": "Nashik",
                        "state": "Maharashtra",
                        "status": "demo_scheduled",
                        "assigned_to_name": "Komal",
                        "occupation": "School Director",
                        "has_space": "yes",
                        "investment_budget": "2.5L",
                        "source": "franchise_landing",
                        "demo_status": "scheduled",
                        "followup_status": "scheduled",
                        "scheduled_demo_at": "2026-12-29T10:00:00Z",
                        "next_followup_at": "2026-12-29T06:00:00Z",
                        "updated_at": "2026-12-28T10:00:00Z",
                    },
                    "activities": [
                        {
                            "timestamp": "2026-12-28T10:00:00Z",
                            "user_name": "Komal",
                            "action": "demo_scheduled",
                            "details": {"notes": "Interested in Nashik center"},
                        }
                    ],
                },
            )

        if p == "/api/franchise-crm/calendar":
            return httpx.Response(
                200,
                json={
                    "total": 2,
                    "events": [
                        {
                            "id": "demo-fr-1",
                            "lead_id": "fr-1",
                            "event_type": "demo",
                            "name": "Rajesh Kulkarni",
                            "city": "Nashik",
                            "assigned_to_name": "Komal",
                            "start_at": "2026-12-29T10:00:00Z",
                            "mode": "online",
                            "link": "https://meet.jit.si/franchise-1",
                            "demo_status": "scheduled",
                            "completed": False,
                        },
                        {
                            "id": "followup-fr-1",
                            "lead_id": "fr-1",
                            "event_type": "followup",
                            "name": "Rajesh Kulkarni",
                            "city": "Nashik",
                            "assigned_to_name": "Komal",
                            "start_at": "2026-12-29T06:00:00Z",
                            "followup_status": "scheduled",
                            "completed": False,
                            "notes": "Confirm space photos",
                        },
                    ],
                },
            )

        if p == "/api/edupreneur-crm/leads":
            return httpx.Response(
                200,
                json={
                    "leads": [
                        {
                            "id": "edu-1",
                            "name": "Sneha Joshi",
                            "phone": "9844455566",
                            "email": "sneha@edu.in",
                            "city": "Nagpur",
                            "state": "Maharashtra",
                            "stage": "interview",
                            "created_at": "2026-12-22T09:00:00Z",
                        }
                    ],
                    "counts": {"all": 1, "interview": 1},
                },
            )

        if p == "/api/edupreneur-crm/leads/edu-1":
            return httpx.Response(
                200,
                json={
                    "lead": {
                        "id": "edu-1",
                        "name": "Sneha Joshi",
                        "phone": "9844455566",
                        "email": "sneha@edu.in",
                        "city": "Nagpur",
                        "state": "Maharashtra",
                        "stage": "interview",
                        "created_at": "2026-12-22T09:00:00Z",
                        "updated_at": "2026-12-28T09:00:00Z",
                    },
                    "whatsapp_logs": [{"sent_at": "2026-12-28T09:00:00Z", "template_name": "welcome", "status": "sent"}],
                },
            )

        if p == "/api/admin/reports/overview":
            return httpx.Response(200, json={"revenue": 1250000, "active_schools": 42, "secret": "HIDE_ME"})

        if p == "/api/orders/school-payments":
            return httpx.Response(200, json=[{"id": "ord-1", "school_name": "Sunrise Public School", "amount": 50000, "api_key": "HIDE_KEY"}])

        if p == "/api/school-expenses":
            return httpx.Response(200, json={"expenses": [{"id": "exp-1", "category": "Kits", "amount": 12000}], "total": 1})

        if p == "/api/support/queries":
            return httpx.Response(200, json={"queries": [{"id": "sup-1", "subject": "Kit dispatch", "status": "open"}]})

        if p == "/api/team-users":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "usr-1",
                        "name": "Rohan",
                        "email": "rohan@oll.co",
                        "phone": "9800011122",
                        "role": "admin",
                        "role_id": "role-admin",
                        "role_name": "Admin",
                        "grants_full_access": True,
                        "is_active": True,
                        "permissions": ["schools", "tasks"],
                        "password_hash": "HIDE_HASH",
                    },
                    {
                        "id": "usr-2",
                        "name": "Shreyaan",
                        "email": "shreyaan@oll.co",
                        "phone": "9811199988",
                        "role": "team_member",
                        "role_id": "role-sales",
                        "role_name": "School Sales",
                        "grants_full_access": False,
                        "is_active": True,
                        "permissions": ["schools"],
                        "password_hash": "HIDE_HASH_2",
                    },
                    {
                        "id": "usr-3",
                        "name": "Priya",
                        "email": "priya@oll.co",
                        "phone": "9822288877",
                        "role": "team_member",
                        "role_id": "role-student",
                        "role_name": "Student Counselor",
                        "grants_full_access": False,
                        "is_active": True,
                        "permissions": ["students"],
                    },
                    {
                        "id": "usr-4",
                        "name": "Viewer Bot",
                        "email": "viewer@oll.co",
                        "phone": "9833377766",
                        "role": "team_member",
                        "role_id": "role-ro",
                        "role_name": "Read-Only Admin",
                        "read_only": True,
                        "is_active": True,
                        "permissions": ["schools"],
                    },
                ],
            )

        if p == "/api/roles":
            return httpx.Response(
                200,
                json=[
                    {"id": "role-admin", "name": "Admin", "grants_full_access": True, "permissions": [], "is_active": True},
                    {"id": "role-sales", "name": "School Sales", "grants_full_access": False, "permissions": ["schools"], "is_active": True},
                    {"id": "role-student", "name": "Student Counselor", "grants_full_access": False, "permissions": ["students"], "is_active": True},
                    {"id": "role-ro", "name": "Read-Only Admin", "grants_full_access": False, "permissions": ["schools"], "is_active": True},
                ],
            )

        if p == "/api/proposals/sch-1/share-url" and request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "url": "/api/public/proposals/sch-1.pdf?sig=sig-sch-1-valid",
                    "filename": "Proposal_Sunrise_Public_School_30Dec2026.pdf",
                },
            )

        if p == "/api/ai-chat/message" and request.method == "POST":
            body = json.loads(request.content.decode())
            msg = body.get("message", "")
            is_proposal = "Generate a proposal" in msg
            return httpx.Response(
                200,
                json={
                    "session_id": body.get("session_id") or "ai-sess-1",
                    "message": (
                        "Proposal data saved for Sunrise Public School via Groq."
                        if is_proposal
                        else f"Groq CRM answer for: {msg[:80]}"
                    ),
                    "actions": (
                        [{"type": "generate_proposal", "school_id": "sch-1", "execution": {"status": "frontend_action", "school_id": "sch-1"}}]
                        if is_proposal
                        else []
                    ),
                },
            )

        if p == "/api/summer-camp/bookings":
            return httpx.Response(200, json={"bookings": [{"id": "sc-1", "student_name": "Kabir", "status": "paid"}]})

        if p == "/api/data-center/search":
            return httpx.Response(200, json={"results": [{"id": "dc-1", "name": "Aarav Patel", "type": "student"}]})

        if p == "/api/batches":
            return httpx.Response(200, json=[{"id": "bat-1", "name": "Robotics Batch A", "access_token": "HIDE_TOKEN"}])

        if p == "/api/schools/comment/sch-1" and request.method == "POST":
            body = json.loads(request.content.decode())
            return httpx.Response(200, json={"message": "Comment added", "comment": {"text": body["text"]}})

        if p == "/api/b2b-crm/leads/b2b-1" and request.method == "GET":
            return httpx.Response(
                200,
                json={"lead": {"id": "b2b-1", "school_name": "Oakridge Academy", "status": "follow_up"}, "activities": []},
            )

        if p == "/api/b2b-crm/leads/b2b-1/schedule-followup" and request.method == "POST":
            body = json.loads(request.content.decode())
            return httpx.Response(200, json={"ok": True, "lead": {"id": "b2b-1", "next_followup_at": body["next_followup_at"]}})

        if p == "/api/tasks" and request.method == "GET":
            if request.url.params.get("filter", "my") == "my":
                return httpx.Response(200, json=[])
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "task-yash-1",
                        "code": "TSK-3151",
                        "title": "Fix LMS bug",
                        "assigned_to_name": "Yash",
                        "project_id": request.url.params.get("project_id", ""),
                        "attachments": [
                            {
                                "name": "OLL CFO Ai details.pdf",
                                "url": "https://res.cloudinary.com/demo/raw/upload/v1/oll_attachments/cfo.pdf",
                                "kind": "file",
                            }
                        ],
                    }
                ],
            )

        if p == "/api/tasks" and request.method == "POST":
            body = json.loads(request.content.decode())
            state["last_created_task_body"] = body
            return httpx.Response(200, json={"id": "task-1", "title": body["title"], "requested_by": body.get("requested_by")})

        if p == "/api/tasks/task-yash-1" and request.method == "PATCH":
            body = json.loads(request.content.decode())
            state["last_patched_task_body"] = body
            return httpx.Response(200, json={"id": "task-yash-1", "attachments": body.get("attachments", [])})

        if p == "/api/tasks/task-yash-1" and request.method == "DELETE":
            return httpx.Response(200, json={"ok": True})

        if p == "/api/upload" and request.method == "POST":
            return httpx.Response(
                200,
                json={"url": "https://res.cloudinary.com/demo/raw/upload/v1/oll_attachments/uploaded_test.pdf", "filename": "uploaded_test.pdf"},
            )

        if p == "/api/expenses" and request.method == "GET":
            state["last_expenses_query"] = dict(request.url.params)
            return httpx.Response(200, json={"expenses": [{"id": "exp-t-1", "amount": 500, "category": "travel"}], "total": 500, "count": 1})

        return httpx.Response(404, json={"detail": "Not found"})

    return handler


def _make_crm_client(state: dict[str, Any], *, bot_email: str = "", bot_password: str = "", read_token: str = TOKEN_B) -> CRMClient:
    return CRMClient(
        base_url="http://crm.local/api",
        read_token=read_token,
        bot_email=bot_email,
        bot_password=bot_password,
        timeout_seconds=5.0,
        transport=httpx.MockTransport(_mock_crm_handler(state)),
    )


@asynccontextmanager
async def _open_session(app):
    async with app.router.lifespan_context(app):
        async with httpx2.AsyncClient(
            transport=httpx2.ASGITransport(app=app),
            base_url="http://localhost:8001",
            headers={"Authorization": f"Bearer {TOKEN_A}", "Host": "localhost:8001"},
        ) as http_client:
            async with streamable_http_client("http://localhost:8001/mcp", http_client=http_client) as (read_stream, write_stream):
                async with ClientSession(read_stream, write_stream) as session:
                    await session.initialize()
                    yield session


def test_http_auth_and_host_security():
    state: dict[str, Any] = {"requests": []}
    app = create_app(_build_config(), crm_client=_make_crm_client(state))

    with TestClient(app) as client:
        # /health is reachable
        r = client.get("/health", headers={"host": "localhost:8001"})
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        # Missing Token A -> 401
        r = client.post("/mcp", headers={"host": "localhost:8001"}, json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert r.status_code == 401

        # Wrong Token A -> 401
        r = client.post(
            "/mcp",
            headers={"host": "localhost:8001", "authorization": "Bearer wrong-token"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert r.status_code == 401

        # Disallowed Host header -> 421 DNS rebinding protection
        r = client.post(
            "/mcp",
            headers={"host": "evil.attacker.example", "authorization": f"Bearer {TOKEN_A}"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert r.status_code == 421


@pytest.mark.asyncio
async def test_all_crm_tools_end_to_end_and_audit_redaction(tmp_path):
    log_path = tmp_path / "audit.log"
    state: dict[str, Any] = {"requests": []}
    cfg = _build_config(log_file=str(log_path))
    app = create_app(cfg, crm_client=_make_crm_client(state))

    async with _open_session(app) as session:
                tools_resp = await session.list_tools()
                tool_names = {t.name for t in tools_resp.tools}
                assert tool_names == {
                    "search_schools",
                    "get_school",
                    "list_followups",
                    "list_appointments",
                    "get_call_notes",
                    "search_students",
                    "get_student",
                    "search_franchise_leads",
                    "get_franchise_lead",
                    "get_crm_summary",
                    "get_admin_reports",
                    "list_orders_and_payments",
                    "list_expenses_and_salaries",
                    "list_support_and_tasks",
                    "list_team_educators_and_kpis",
                    "list_programs_and_events",
                    "search_admin_data",
                    "list_admin_endpoints",
                    "read_admin_endpoint",
                    "check_user_permission",
                    "get_proposal_pdf",
                    "fetch_panel_file",
                }
                for t in tools_resp.tools:
                    assert t.annotations is not None
                    assert t.annotations.read_only_hint is True

                # 1. search_schools: allow-listing + pagination cap at 50
                res = await session.call_tool("search_schools", {"limit": 200})
                assert not res.is_error
                payload = json.loads(res.content[0].text)
                assert payload["limit"] == 50
                assert payload["returned"] == 50
                assert payload["has_next"] is True
                assert "password_hash" not in payload["items"][0]
                assert "internal_secret" not in payload["items"][0]

                # 2. get_school
                res = await session.call_tool("get_school", {"school_id": "sch-1"})
                assert not res.is_error
                sch = json.loads(res.content[0].text)
                assert sch["name"] == "Sunrise Public School"
                assert sch["contact_person"] == "Anita Sharma"
                assert sch["last_contact"].startswith("2026-12-29T00:15:00+05:30")
                assert "password_hash" not in sch

                # 3. list_followups across Schools, B2B, Students, Franchise on 2026-12-29 IST
                res = await session.call_tool("list_followups", {"date": "2026-12-29"})
                assert not res.is_error
                fu = json.loads(res.content[0].text)
                crm_types = {row["crm_type"] for row in fu["items"]}
                assert {"school", "b2b", "student", "student_future_skills", "franchise"}.issubset(crm_types)
                # 2026-12-28T19:00:00Z is 2026-12-29 00:30 IST, so b2b-1 is due today (not overdue)
                b2b_fu = next(row for row in fu["items"] if row["crm_type"] == "b2b")
                assert b2b_fu["due_date"] == "2026-12-29"
                assert b2b_fu["overdue"] is False

                # 4. list_appointments on 2026-12-29 IST
                res = await session.call_tool("list_appointments", {"date": "2026-12-29"})
                assert not res.is_error
                appts = json.loads(res.content[0].text)
                assert {row["crm_type"] for row in appts["items"]} >= {"school", "b2b", "student", "franchise"}

                # 5. get_call_notes (verifies notice + notes returned, and note text stays out of logs)
                res = await session.call_tool("get_call_notes", {"record_id": "sch-1", "crm_type": "school"})
                assert not res.is_error
                notes_payload = json.loads(res.content[0].text)
                assert "untrusted" in notes_payload["notice"].lower()
                assert any(SECRET_NOTE_TEXT in n["text"] for n in notes_payload["notes"])

                # 6. search_students + get_student
                res = await session.call_tool("search_students", {"query": "Aarav"})
                assert not res.is_error
                stu_search = json.loads(res.content[0].text)
                assert any(row["name"] == "Aarav Patel" for row in stu_search["items"])

                res = await session.call_tool("get_student", {"student_id": "stu-1"})
                assert not res.is_error
                stu_detail = json.loads(res.content[0].text)
                assert stu_detail["skill"] == "Robotics"

                # 7. search_franchise_leads + get_franchise_lead
                res = await session.call_tool("search_franchise_leads", {"query": "Rajesh"})
                assert not res.is_error
                fr_search = json.loads(res.content[0].text)
                assert {row["crm_type"] for row in fr_search["items"]} == {"franchise", "edupreneur"}
                assert "password_hash" not in fr_search["items"][0]

                res = await session.call_tool("get_franchise_lead", {"lead_id": "fr-1"})
                assert not res.is_error
                fr_detail = json.loads(res.content[0].text)
                assert fr_detail["activities_count"] == 1

                # 8. get_crm_summary
                res = await session.call_tool("get_crm_summary", {"date": "2026-12-29"})
                assert not res.is_error
                summary = json.loads(res.content[0].text)
                assert summary["schools_crm"]["total"] == 61
                assert summary["franchise_crm"]["total"] == 1
                assert summary["students_crm"]["inquiries_total"] == 1

                # 9. Missing record -> explicit error (not empty/fake)
                res = await session.call_tool("get_school", {"school_id": "does-not-exist"})
                assert res.is_error
                assert "School not found" in res.content[0].text

                # 10. Full Admin Panel tools + secret redaction + path guard
                rep = json.loads((await session.call_tool("get_admin_reports", {"report_type": "overview"})).content[0].text)
                assert rep["data"]["active_schools"] == 42
                assert "secret" not in rep["data"]

                ords = json.loads((await session.call_tool("list_orders_and_payments", {"category": "school_payments"})).content[0].text)
                assert ords["items"][0]["id"] == "ord-1"
                assert "api_key" not in ords["items"][0]

                exps = json.loads((await session.call_tool("list_expenses_and_salaries", {"category": "school_expenses"})).content[0].text)
                assert exps["items"][0]["id"] == "exp-1"

                sups = json.loads((await session.call_tool("list_support_and_tasks", {"category": "support_queries"})).content[0].text)
                assert sups["items"][0]["id"] == "sup-1"

                tasks_all = json.loads((await session.call_tool("list_support_and_tasks", {"category": "tasks", "project_id": "proj-lms"})).content[0].text)
                assert tasks_all["items"][0]["id"] == "task-yash-1"
                assert tasks_all["items"][0]["project_id"] == "proj-lms"

                raw_tasks = json.loads((await session.call_tool("read_admin_endpoint", {"path": "/tasks", "query_params": {"project_id": "proj-lms"}})).content[0].text)
                assert raw_tasks["items"][0]["id"] == "task-yash-1"

                team = json.loads((await session.call_tool("list_team_educators_and_kpis", {"category": "team_users"})).content[0].text)
                assert team["items"][0]["name"] == "Rohan"
                assert "password_hash" not in team["items"][0]

                progs = json.loads((await session.call_tool("list_programs_and_events", {"category": "summer_camp_bookings"})).content[0].text)
                assert progs["items"][0]["id"] == "sc-1"

                gsearch = json.loads((await session.call_tool("search_admin_data", {"query": "Aarav"})).content[0].text)
                assert any(row["domain"] == "data_center" for row in gsearch["items"])

                catalog = json.loads((await session.call_tool("list_admin_endpoints", {})).content[0].text)
                assert len(catalog["endpoints"]) > 20

                raw_batches = json.loads((await session.call_tool("read_admin_endpoint", {"path": "/api/batches"})).content[0].text)
                assert raw_batches["items"][0]["id"] == "bat-1"
                assert "access_token" not in raw_batches["items"][0]

                blocked = await session.call_tool("read_admin_endpoint", {"path": "/admin/api-keys"})
                assert blocked.is_error
                assert "blocked" in blocked.content[0].text.lower()

    # Verify CRM only saw GET requests with Token B
    assert all(r["method"] == "GET" for r in state["requests"])
    assert all(r["auth"] == f"Bearer {TOKEN_B}" for r in state["requests"])

    # Verify audit log has 1 line per call and leaves out tokens & note text
    log_text = log_path.read_text(encoding="utf-8")
    lines = [ln for ln in log_text.splitlines() if ln.strip()]
    assert len(lines) == 23
    assert TOKEN_A not in log_text
    assert TOKEN_B not in log_text
    assert SECRET_NOTE_TEXT not in log_text


def test_env_var_loading_and_legacy_fallback(monkeypatch):
    monkeypatch.setenv("MCP_HOST", "api.oll.co")
    monkeypatch.setenv("MCP_SCHEME", "https")
    monkeypatch.setenv("MCP_ACCESS_TOKEN", "new-token-a")
    monkeypatch.setenv("ADMIN_API_URL", "http://127.0.0.1:8000/api")
    monkeypatch.setenv("ADMIN_BOT_EMAIL", "aditi_bot@oll.co")
    monkeypatch.setenv("ADMIN_BOT_PASSWORD", "bot-pass")
    monkeypatch.setenv("ADMIN_API_TIMEOUT_SECONDS", "12")
    cfg = MCPConfig.from_env()
    assert cfg.access_tokens == ("new-token-a",)
    assert cfg.admin_api_url == "http://127.0.0.1:8000/api"
    assert cfg.admin_bot_email == "aditi_bot@oll.co"
    assert cfg.admin_bot_password == "bot-pass"
    assert cfg.admin_timeout_seconds == 12.0


@pytest.mark.asyncio
async def test_crm_failure_modes_and_bot_auto_relogin():
    # Case 1: CRM stopped / connection error -> ToolError("CRM is not answering"), never []
    state_down: dict[str, Any] = {"requests": [], "mode": "down"}
    app_down = create_app(_build_config(), crm_client=_make_crm_client(state_down))
    async with _open_session(app_down) as session:
                res = await session.call_tool("list_followups", {"date": "2026-12-29"})
                assert res.is_error
                assert "CRM is not answering" in res.content[0].text

    # Case 2: Static Token B expired (401) -> ToolError("CRM login expired")
    state_exp: dict[str, Any] = {"requests": [], "mode": "expired"}
    app_exp = create_app(_build_config(), crm_client=_make_crm_client(state_exp))
    async with _open_session(app_exp) as session:
                res = await session.call_tool("list_followups", {"date": "2026-12-29"})
                assert res.is_error
                assert "CRM login expired" in res.content[0].text

    # Case 3: Bot credentials configured -> 401 triggers auto-login & succeeds
    state_relogin: dict[str, Any] = {"requests": [], "mode": "expired_once"}
    crm_relogin = _make_crm_client(state_relogin, bot_email="aditi_bot@oll.co", bot_password="strong-bot-pass")
    app_relogin = create_app(
        _build_config(bot_email="aditi_bot@oll.co", bot_password="strong-bot-pass"),
        crm_client=crm_relogin,
    )
    async with _open_session(app_relogin) as session:
                res = await session.call_tool("get_school", {"school_id": "sch-1"})
                assert not res.is_error
                assert state_relogin["login_calls"] == 1
                assert json.loads(res.content[0].text)["name"] == "Sunrise Public School"


@pytest.mark.asyncio
async def test_rate_limit_enforced():
    state: dict[str, Any] = {"requests": []}
    app = create_app(_build_config(rate_limit=2), crm_client=_make_crm_client(state))
    async with _open_session(app) as session:
                assert not (await session.call_tool("get_school", {"school_id": "sch-1"})).is_error
                assert not (await session.call_tool("get_school", {"school_id": "sch-1"})).is_error
                third = await session.call_tool("get_school", {"school_id": "sch-1"})
                assert third.is_error
                assert "Rate limit exceeded" in third.content[0].text


@pytest.mark.asyncio
async def test_two_step_confirmed_writes_require_human_approval(tmp_path):
    TOKEN_W = "token-w-crm-writer-secret"
    log_path = tmp_path / "write_audit.log"

    read_state: dict[str, Any] = {"requests": [], "current_token": TOKEN_B}
    write_state: dict[str, Any] = {"requests": [], "current_token": TOKEN_W}

    read_client = CRMClient(
        base_url="http://crm.local/api",
        read_token=TOKEN_B,
        timeout_seconds=5.0,
        allow_writes=False,
        transport=httpx.MockTransport(_mock_crm_handler(read_state)),
    )
    write_client = CRMClient(
        base_url="http://crm.local/api",
        read_token=TOKEN_W,
        timeout_seconds=5.0,
        allow_writes=True,
        transport=httpx.MockTransport(_mock_crm_handler(write_state)),
    )

    cfg = _build_config(
        log_file=str(log_path),
        allow_writes=True,
        write_token=TOKEN_W,
    )
    app = create_app(cfg, crm_client=read_client, write_crm_client=write_client)

    async with _open_session(app) as session:
        tools_resp = await session.list_tools()
        by_name = {t.name: t for t in tools_resp.tools}
        assert "propose_crm_write" in by_name
        assert "confirm_crm_write" in by_name
        assert by_name["propose_crm_write"].annotations.read_only_hint is True
        assert by_name["confirm_crm_write"].annotations.read_only_hint is False

        # Step 1: Propose adding a note to sch-1 (does NOT write yet)
        prop_res = await session.call_tool(
            "propose_crm_write",
            {"action": "add_note", "crm_type": "school", "record_id": "sch-1", "text": "Confirmed call with principal", "requested_by": "rohan@oll.co"},
        )
        assert not prop_res.is_error
        prop = json.loads(prop_res.content[0].text)
        assert prop["status"] == "awaiting_human_confirmation"
        assert prop["preview"]["target"]["name"] == "Sunrise Public School"
        assert len(write_state["requests"]) == 0  # Zero writes executed during propose!

        cid = prop["confirmation_id"]
        code = prop["approval_code"]

        # Attempt 1: Missing user_confirmed=True -> rejected
        r1 = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": cid, "approval_code": code, "user_confirmed": False, "user_command": "Add note"},
        )
        assert r1.is_error
        assert len(write_state["requests"]) == 0

        # Attempt 2: Wrong approval_code -> rejected
        r2 = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": cid, "approval_code": "BADCOD", "user_confirmed": True, "user_command": "Add note"},
        )
        assert r2.is_error
        assert len(write_state["requests"]) == 0

        # Attempt 3: Valid confirmation -> executes exactly once
        ok_res = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": cid, "approval_code": code, "user_confirmed": True, "user_command": "Yes add the note"},
        )
        assert not ok_res.is_error
        ok_payload = json.loads(ok_res.content[0].text)
        assert ok_payload["status"] == "written"
        assert len(write_state["requests"]) == 1
        assert write_state["requests"][0]["method"] == "POST"
        assert write_state["requests"][0]["path"] == "/api/schools/comment/sch-1"
        assert write_state["requests"][0]["headers"].get("x-requested-by") == "usr-1"

        # Attempt 4: Replay same confirmation_id -> rejected (single-use)
        replay = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": cid, "approval_code": code, "user_confirmed": True, "user_command": "Again"},
        )
        assert replay.is_error
        assert len(write_state["requests"]) == 1

        # Verify propose + confirm works for schedule_followup on B2B and admin_api_write
        p_b2b = json.loads(
            (await session.call_tool(
                "propose_crm_write",
                {"action": "schedule_followup", "crm_type": "b2b", "record_id": "b2b-1", "date_ist": "2026-12-30", "time_ist": "15:00", "text": "Send deck", "requested_by": "rohan@oll.co"},
            )).content[0].text
        )
        c_b2b = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": p_b2b["confirmation_id"], "approval_code": p_b2b["approval_code"], "user_confirmed": True, "user_command": "Schedule it"},
        )
        assert not c_b2b.is_error
        assert write_state["requests"][1]["path"] == "/api/b2b-crm/leads/b2b-1/schedule-followup"

        blocked_write = await session.call_tool(
            "propose_crm_write",
            {"action": "admin_api_write", "crm_type": "admin", "endpoint_path": "/team-users", "http_method": "POST", "body_json": {"email": "x@oll.co"}, "requested_by": "rohan@oll.co"},
        )
        assert blocked_write.is_error
        assert "blocked" in blocked_write.content[0].text.lower()

        p_adm = json.loads(
            (await session.call_tool(
                "propose_crm_write",
                {"action": "admin_api_write", "crm_type": "admin", "endpoint_path": "/tasks", "http_method": "POST", "body_json": {"title": "Call Sunrise", "assigned_to": "usr-1"}, "requested_by": "rohan@oll.co"},
            )).content[0].text
        )
        c_adm = await session.call_tool(
            "confirm_crm_write",
            {"confirmation_id": p_adm["confirmation_id"], "approval_code": p_adm["approval_code"], "user_confirmed": True, "user_command": "Create task"},
        )
        assert not c_adm.is_error
        assert write_state["requests"][2]["path"] == "/api/tasks"

    # Verify read client only ever issued GETs and audit log never leaked TOKEN_W
    assert all(r["method"] == "GET" for r in read_state["requests"])
    log_text = log_path.read_text(encoding="utf-8")
    assert TOKEN_W not in log_text


@pytest.mark.asyncio
async def test_rbac_permission_check_proposal_pdf_and_ai_chat():
    TOKEN_W = "token-w-crm-writer-secret"
    read_state: dict[str, Any] = {"requests": [], "current_token": TOKEN_B}
    write_state: dict[str, Any] = {"requests": [], "current_token": TOKEN_W}

    read_client = CRMClient(
        base_url="http://crm.local/api",
        read_token=TOKEN_B,
        timeout_seconds=5.0,
        allow_writes=False,
        transport=httpx.MockTransport(_mock_crm_handler(read_state)),
    )
    write_client = CRMClient(
        base_url="http://crm.local/api",
        read_token=TOKEN_W,
        timeout_seconds=5.0,
        allow_writes=True,
        transport=httpx.MockTransport(_mock_crm_handler(write_state)),
    )

    cfg = _build_config(allow_writes=True, write_token=TOKEN_W)
    app = create_app(cfg, crm_client=read_client, write_crm_client=write_client)

    async with _open_session(app) as session:
        # 1. check_user_permission: allowed admin vs restricted vs read-only
        adm = json.loads(
            (await session.call_tool("check_user_permission", {"person": "rohan@oll.co", "domain": "users", "action_type": "write"})).content[0].text
        )
        assert adm["allowed"] is True

        sales_ok = json.loads(
            (await session.call_tool("check_user_permission", {"person": "Shreyaan", "domain": "schools", "action_type": "write"})).content[0].text
        )
        assert sales_ok["allowed"] is True

        sales_denied = json.loads(
            (await session.call_tool("check_user_permission", {"person": "Shreyaan", "domain": "students", "action_type": "write"})).content[0].text
        )
        assert sales_denied["allowed"] is False
        assert sales_denied["decision"] == "Access denied."

        ro_denied = json.loads(
            (await session.call_tool("check_user_permission", {"person": "Viewer Bot", "domain": "schools", "action_type": "write"})).content[0].text
        )
        assert ro_denied["allowed"] is False
        assert ro_denied["decision"] == "Access denied."

        # Tasks & Projects are open to any active non-read-only team user (even without full admin / schools perm)
        task_ok = json.loads(
            (await session.call_tool("check_user_permission", {"person": "Priya", "domain": "tasks", "action_type": "write"})).content[0].text
        )
        assert task_ok["allowed"] is True

        task_ro_denied = json.loads(
            (await session.call_tool("check_user_permission", {"person": "Viewer Bot", "domain": "tasks", "action_type": "write"})).content[0].text
        )
        assert task_ro_denied["allowed"] is False
        assert task_ro_denied["decision"] == "Access denied."

        # Creating a task resolves assignee display name -> team_user id for POST /tasks
        task_prop = json.loads(
            (
                await session.call_tool(
                    "propose_crm_write",
                    {
                        "action": "create_task",
                        "crm_type": "task",
                        "subject": "Complete all the proposal",
                        "assigned_to": "Shreyaan",
                        "requested_by": "Priya",
                    },
                )
            ).content[0].text
        )
        assert task_prop["status"] == "awaiting_human_confirmation"
        assert task_prop["preview"]["changes"]["assigned_to"] == "usr-2"
        assert task_prop["preview"]["changes"]["assigned_to_name"] == "Shreyaan"
        assert task_prop["preview"]["changes"]["requested_by"] == "usr-3"

        # upload_file_to_task uploads base64 file via /api/upload and appends to task attachments
        b64_pdf = base64.b64encode(b"%PDF-1.4\n%Test Attachment\n%%EOF\n").decode("ascii")
        up_res = json.loads(
            (
                await session.call_tool(
                    "upload_file_to_task",
                    {
                        "task_id_or_code": "TSK-3151",
                        "filename": "test_brief.pdf",
                        "file_base64": b64_pdf,
                        "requested_by": "Priya",
                    },
                )
            ).content[0].text
        )
        assert up_res["status"] == "attached"
        assert up_res["task_code"] == "TSK-3151"
        assert up_res["attachments_count"] == 2
        assert up_res["attachment"]["name"] == "test_brief.pdf"

        # fetch_panel_file retrieves TSK-3151 attachment safely via /api/files/proxy
        fetched = json.loads(
            (
                await session.call_tool(
                    "fetch_panel_file",
                    {"url_or_task_id": "TSK-3151", "requested_by": "Priya", "include_base64": True},
                )
            ).content[0].text
        )
        assert fetched["status"] == "ok"
        assert fetched["filename"] == "OLL CFO Ai details.pdf"
        assert "/api/files/proxy" in fetched["public_proxy_url"]
        assert fetched["file_base64"].startswith("JVBERi0")

        # read_admin_endpoint on /expenses forwards limit param cleanly
        exp_res = json.loads(
            (await session.call_tool("read_admin_endpoint", {"path": "/expenses", "limit": 1})).content[0].text
        )
        assert exp_res["items"][0]["id"] == "exp-t-1"
        assert read_state["last_expenses_query"].get("limit") == "1"

        # delete_task resolves TSK-3151 code -> DELETE /api/tasks/task-yash-1
        del_prop = json.loads(
            (
                await session.call_tool(
                    "propose_crm_write",
                    {"action": "delete_task", "crm_type": "task", "record_id": "TSK-3151", "requested_by": "Priya"},
                )
            ).content[0].text
        )
        assert del_prop["status"] == "awaiting_human_confirmation"
        assert del_prop["preview"]["method"] == "DELETE"
        assert del_prop["preview"]["endpoint"] == "/tasks/task-yash-1"
        del_confirm = json.loads(
            (
                await session.call_tool(
                    "confirm_crm_write",
                    {"confirmation_id": del_prop["confirmation_id"], "approval_code": del_prop["approval_code"], "user_confirmed": True, "user_command": "Delete TSK-3151"},
                )
            ).content[0].text
        )
        assert del_confirm["status"] == "written"
        assert any(r["method"] == "DELETE" and r["path"] == "/api/tasks/task-yash-1" for r in write_state["requests"])

        # admin_api_write also supports DELETE without body_json, while blocked prefixes stay blocked
        del_adm = json.loads(
            (
                await session.call_tool(
                    "propose_crm_write",
                    {"action": "admin_api_write", "crm_type": "task", "endpoint_path": "/tasks/task-yash-1", "http_method": "DELETE", "requested_by": "Priya"},
                )
            ).content[0].text
        )
        assert del_adm["status"] == "awaiting_human_confirmation"

        # list_admin_endpoints serves the complete ~939-route catalog with domain & method filters
        all_eps = json.loads((await session.call_tool("list_admin_endpoints", {"domain": "tasks", "method": "DELETE"})).content[0].text)
        assert all_eps["total"] >= 1
        assert any(e["path"] == "/tasks/{task_id}" and e["method"] == "DELETE" for e in all_eps["endpoints"])
        full_summary = json.loads((await session.call_tool("list_admin_endpoints", {})).content[0].text)
        assert full_summary["total"] > 500

        # 2. propose_crm_write with requested_by enforces RBAC before staging
        denied_prop = json.loads(
            (
                await session.call_tool(
                    "propose_crm_write",
                    {
                        "action": "add_note",
                        "crm_type": "school",
                        "record_id": "sch-1",
                        "text": "Should fail",
                        "requested_by": "priya@oll.co",
                    },
                )
            ).content[0].text
        )
        assert denied_prop["status"] == "access_denied"
        assert denied_prop["detail"] == "Access denied."

        allowed_prop = json.loads(
            (
                await session.call_tool(
                    "propose_crm_write",
                    {
                        "action": "add_note",
                        "crm_type": "school",
                        "record_id": "sch-1",
                        "text": "Should pass",
                        "requested_by": "shreyaan@oll.co",
                    },
                )
            ).content[0].text
        )
        assert allowed_prop["status"] == "awaiting_human_confirmation"

        # 2b. Empty area or empty requested_by cannot bypass RBAC anywhere
        empty_area = await session.call_tool("check_user_permission", {"person": "rohan@oll.co"})
        assert empty_area.is_error

        phone_ok = json.loads(
            (await session.call_tool("check_user_permission", {"person": "+91 98111 99988", "domain": "schools", "action_type": "write"})).content[0].text
        )
        assert phone_ok["allowed"] is True
        assert phone_ok["user"]["email"] == "shreyaan@oll.co"

        missing_req_write = await session.call_tool(
            "propose_crm_write",
            {"action": "add_note", "crm_type": "school", "record_id": "sch-1", "text": "No sender"},
        )
        assert missing_req_write.is_error

        # 3. Read-only get_proposal_pdf requires requested_by & RBAC, then fetches signed URL & verifies PDF bytes
        missing_req_pdf = await session.call_tool("get_proposal_pdf", {"school_id_or_name": "Sunrise Public School"})
        assert missing_req_pdf.is_error

        denied_pdf = json.loads(
            (await session.call_tool("get_proposal_pdf", {"school_id_or_name": "Sunrise Public School", "requested_by": "Priya"})).content[0].text
        )
        assert denied_pdf["status"] == "access_denied"
        assert denied_pdf["detail"] == "Access denied."

        pdf_read = json.loads(
            (await session.call_tool("get_proposal_pdf", {"school_id_or_name": "Sunrise Public School", "requested_by": "Shreyaan", "include_pdf_base64": True})).content[0].text
        )
        assert pdf_read["school_id"] == "sch-1"
        assert pdf_read["pdf_verified"] is True
        assert pdf_read["public_pdf_url"] == "http://crm.local/api/public/proposals/sch-1.pdf?sig=sig-sch-1-valid"
        assert pdf_read["pdf_base64"].startswith("JVBERi0")

        # 4. generate_school_proposal requires requested_by, denies unauthorized person, and uses backend Groq API + returns PDF when allowed
        missing_req_prop = await session.call_tool("generate_school_proposal", {"school_id_or_name": "Sunrise Public School"})
        assert missing_req_prop.is_error

        prop_denied = json.loads(
            (
                await session.call_tool(
                    "generate_school_proposal",
                    {"school_id_or_name": "Sunrise Public School", "requested_by": "Priya"},
                )
            ).content[0].text
        )
        assert prop_denied["status"] == "access_denied"
        assert prop_denied["detail"] == "Access denied."

        prop_ok = json.loads(
            (
                await session.call_tool(
                    "generate_school_proposal",
                    {
                        "school_id_or_name": "Sunrise Public School",
                        "prompt_or_details": "Grades 1 to 8 at 500 per student",
                        "requested_by": "+91 98111 99988",
                        "include_pdf_base64": True,
                    },
                )
            ).content[0].text
        )
        assert prop_ok["status"] == "generated"
        assert "Groq" in prop_ok["ai_message"]
        assert prop_ok["pdf_verified"] is True
        assert prop_ok["public_pdf_url"] == "http://crm.local/api/public/proposals/sch-1.pdf?sig=sig-sch-1-valid"
        assert any(r["path"] == "/api/ai-chat/message" and r["method"] == "POST" for r in write_state["requests"])

        # 5. ask_admin_ai_chat enforces requested_by + domain, supports read_only mode, and requires user_confirmed=True for execute
        missing_req_ai = await session.call_tool("ask_admin_ai_chat", {"message": "Hi", "domain": "schools"})
        assert missing_req_ai.is_error

        missing_dom_ai = await session.call_tool("ask_admin_ai_chat", {"message": "Hi", "requested_by": "Shreyaan"})
        assert missing_dom_ai.is_error

        ai_ro = json.loads(
            (
                await session.call_tool(
                    "ask_admin_ai_chat",
                    {"message": "How many open school leads are there?", "requested_by": "Shreyaan", "domain": "schools"},
                )
            ).content[0].text
        )
        assert ai_ro["status"] == "ok"
        assert ai_ro["mode"] == "read_only"

        ai_unconfirmed = await session.call_tool(
            "ask_admin_ai_chat",
            {"message": "Create lead", "requested_by": "Shreyaan", "domain": "schools", "mode": "execute", "user_confirmed": False},
        )
        assert ai_unconfirmed.is_error

        # 6. execute_crm_write performs RBAC + write + read-back in one step
        exec_res = json.loads(
            (
                await session.call_tool(
                    "execute_crm_write",
                    {
                        "action": "add_note",
                        "crm_type": "school",
                        "record_id": "sch-1",
                        "text": "One-step confirmed note",
                        "requested_by": "rohan@oll.co",
                        "user_command": "Add note immediately",
                    },
                )
            ).content[0].text
        )
        assert exec_res["status"] == "written"
        assert exec_res["record"]["id"] == "sch-1"
        assert any(
            r["path"] == "/api/schools/comment/sch-1" and r["headers"].get("x-requested-by") == "usr-1"
            for r in write_state["requests"]
        )

        # 7. get_brochure_preview_pdf fetches signed Future Skills brochure PDF & raw PDF POST doesn't raise JSON error
        bro_res = json.loads(
            (
                await session.call_tool(
                    "get_brochure_preview_pdf",
                    {
                        "school_id_or_name": "Sunrise Public School",
                        "brochure_id": "future_skills_ict",
                        "requested_by": "Shreyaan",
                        "include_pdf_base64": True,
                    },
                )
            ).content[0].text
        )
        assert bro_res["pdf_verified"] is True
        assert bro_res["pdf_filename"] == "OLL_Future_Skills.pdf"
        assert bro_res["pdf_base64"].startswith("JVBERi0")

        raw_pdf_res = await write_client.request_write(
            "POST",
            "/schools/sch-1/brochures/future_skills_ict/preview",
            json_body={"preview_mode": "fast"},
        )
        assert raw_pdf_res["content_type"] == "application/pdf"
        assert raw_pdf_res["pdf_base64"].startswith("JVBERi0")

        # 8. read_admin_endpoint slices non-standard list keys like /orders/future-skills-payments to limit
        lim_res = json.loads(
            (
                await session.call_tool(
                    "read_admin_endpoint",
                    {"path": "/orders/future-skills-payments", "limit": 1, "page": 1},
                )
            ).content[0].text
        )
        assert len(lim_res["items"]) == 1
        assert lim_res["total"] == 3

