"""Targeted tests for live MCP-reported fixes across File Management, Schools CRM, Templates, and Future Skills Orders."""
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes import file_management as fm
from routes import future_skills as fs
from routes import orders as ord_routes
from routes import schools as sch_routes
from routes import shared as shared_mod


def _make_auth_override(user: dict):
    async def _get_user():
        return dict(user)
    return _get_user


def test_file_management_admin_write_and_requested_by_ownership(tmp_path):
    """Admins can upload to another user's folder and X-Requested-By sets owner_id/owner_name to requester."""
    mock_db = AsyncMongoMockClient()["test_fm_ownership"]

    async def _seed():
        await mock_db.team_users.insert_one({
            "id": "usr-shreyaan",
            "name": "Shreyaan Doshi",
            "email": "shreyaan@oll.co",
            "role": "admin",
            "is_active": True,
        })
        await mock_db.file_management_items.insert_one({
            "id": "69a59977-99bd-4ab6-a122-8af2e039caaa",
            "name": "Legal Documents",
            "type": "folder",
            "parent_id": None,
            "owner_id": "aditi-writer-id",
            "owner_name": "Aditi Admin Writer",
            "owner_email": "aditi_admin@oll.co",
            "permissions": [],
        })

    import asyncio
    asyncio.run(_seed())

    aditi_writer = {
        "id": "aditi-writer-id",
        "name": "Aditi Admin Writer",
        "email": "aditi_admin@oll.co",
        "role": "admin",
        "grants_full_access": True,
    }
    shreyaan_admin = {
        "id": "usr-shreyaan",
        "name": "Shreyaan Doshi",
        "email": "shreyaan@oll.co",
        "role": "admin",
        "grants_full_access": True,
    }

    app = FastAPI()
    app.include_router(fm.router, prefix="/api")
    app.dependency_overrides[fm.get_current_user] = _make_auth_override(aditi_writer)

    with (
        patch.object(fm, "db", mock_db),
        patch.object(shared_mod, "db", mock_db),
        patch.object(fm, "LOCAL_FALLBACK_DIR", tmp_path),
        patch.object(fm, "_is_r2_configured", return_value=False),
        patch.object(fm, "_get_r2_client", return_value=None),
    ):
        client = TestClient(app)

        # Aditi creates a folder on behalf of Shreyaan via X-Requested-By
        folder_res = client.post(
            "/api/file-management/folders",
            json={"name": "Board Pack", "parent_id": None},
            headers={"X-Requested-By": "usr-shreyaan"},
        )
        assert folder_res.status_code == 200
        assert folder_res.json()["owner_id"] == "usr-shreyaan"
        assert folder_res.json()["owner_name"] == "Shreyaan Doshi"

        # Now Shreyaan (Admin, not owner) uploads directly into Legal Documents owned by aditi-writer-id
        app.dependency_overrides[fm.get_current_user] = _make_auth_override(shreyaan_admin)
        up_res = client.post(
            "/api/file-management/files/upload",
            data={"parent_id": "69a59977-99bd-4ab6-a122-8af2e039caaa"},
            files={"file": ("agreement.txt", b"Signed MOU copy", "text/plain")},
        )
        assert up_res.status_code == 200
        assert up_res.json()["parent_id"] == "69a59977-99bd-4ab6-a122-8af2e039caaa"
        assert up_res.json()["owner_id"] == "usr-shreyaan"


def test_school_inquiry_create_merge_and_custom_crm_email():
    """POST /schools/inquiry populates assignee & survives legacy nulls; send-crm-email honors subject/body & signature."""
    mock_db = AsyncMongoMockClient()["test_schools_crm"]
    import asyncio

    async def _seed():
        await mock_db.team_users.insert_one({
            "id": "usr-shreyaan",
            "name": "Shreyaan Doshi",
            "email": "shreyaan@oll.co",
            "role": "admin",
            "is_active": True,
        })
        await mock_db.school_inquiries.insert_one({
            "id": "sch-legacy-1",
            "school_name": "Oakridge Academy",
            "contact_name": "Principal Nair",
            "email": "principal@oakridge.edu",
            "phone": "9811122233",
            "status": "new",
            "student_count": 450,
            "location": None,
            "assigned_to": "usr-shreyaan",
            "assigned_to_name": "Shreyaan Doshi",
            "activity_log": [],
        })

    asyncio.run(_seed())

    aditi_writer = {
        "id": "aditi-writer-id",
        "name": "Aditi Admin Writer",
        "email": "aditi_admin@oll.co",
        "role": "admin",
        "grants_full_access": True,
    }

    app = FastAPI()
    app.include_router(sch_routes.router, prefix="/api")
    app.dependency_overrides[sch_routes.get_current_user] = _make_auth_override(aditi_writer)

    sent_payloads = []

    async def _fake_send_email(**kwargs):
        sent_payloads.append(kwargs)
        return {"success": True, "email_id": "email-test-1"}

    with (
        patch.object(sch_routes, "db", mock_db),
        patch.object(shared_mod, "db", mock_db),
        patch("server.send_school_crm_email", side_effect=_fake_send_email),
        patch.object(sch_routes, "_sync_school_to_telecalling", new=AsyncMock()),
        patch.object(sch_routes, "get_authorized_school_query", new=AsyncMock(return_value={})),
        patch.object(sch_routes, "can_access_school", return_value=True),
    ):
        client = TestClient(app)

        # 1. Existing legacy school with int student_count + None location merges cleanly without 500
        merge_res = client.post(
            "/api/schools/inquiry",
            json={
                "school_name": "Oakridge Academy",
                "contact_name": "Principal Nair",
                "email": "principal@oakridge.edu",
                "phone": "9811122233",
                "assigned_to": "usr-shreyaan",
            },
        )
        assert merge_res.status_code == 200
        assert merge_res.json()["id"] == "sch-legacy-1"

        # 2. Brand-new school inquiry populates assigned_to_name from db.team_users
        new_res = client.post(
            "/api/schools/inquiry",
            json={
                "school_name": "Horizon Public School",
                "contact_name": "Dr. Mehta",
                "email": "mehta@horizon.edu",
                "phone": "9899900011",
                "assigned_to": "usr-shreyaan",
            },
        )
        assert new_res.status_code == 200
        assert new_res.json()["assigned_to"] == "usr-shreyaan"
        assert new_res.json()["assigned_to_name"] == "Shreyaan Doshi"

        # 3. Custom subject + body passed directly + X-Requested-By signs as Shreyaan Doshi
        email_res = client.post(
            "/api/schools/sch-legacy-1/send-crm-email",
            json={
                "email_type": "introduction",
                "subject": "Custom Partnership Note for Oakridge",
                "body": "Hello Principal Nair,\n\nSharing the tailored STEM lab plan.",
            },
            headers={"X-Requested-By": "usr-shreyaan"},
        )
        assert email_res.status_code == 200
        assert len(sent_payloads) == 1
        assert sent_payloads[0]["subject_override"] == "Custom Partnership Note for Oakridge"
        assert "Sharing the tailored STEM lab plan." in sent_payloads[0]["body_override"]
        assert sent_payloads[0]["sender_name"] == "Shreyaan Doshi"


def test_send_school_crm_email_template_and_plain_body_rendering():
    """Intro email template uses 1,57,500+ students without UNESCO, and plain-text custom body gets HTML + signature."""
    import server as srv

    assert "1,57,500+ students" in srv.SCHOOL_INTRO_EMAIL_TEMPLATE
    assert "UNESCO" not in srv.SCHOOL_INTRO_EMAIL_TEMPLATE

    rendered = srv._render_custom_email_html(
        "Hello Principal,\n\nPlease review our attached proposal.",
        "Shreyaan Doshi",
    )
    assert "<p " in rendered
    assert "Please review our attached proposal." in rendered
    assert "Warm regards,<br/><strong>Shreyaan Doshi</strong>" in rendered


def test_future_skills_refund_status_and_orders_exclusion():
    """Marking a Future Skills subscription refunded persists payment_status='refunded' and excludes it from Orders total_paid."""
    mock_db = AsyncMongoMockClient()["test_fs_refunds"]
    import asyncio

    async def _seed():
        await mock_db.future_skills_subscriptions.insert_many([
            {
                "id": "FSP-0092",
                "student_name": "Riya Verma",
                "parent_name": "Suresh Verma",
                "amount": 2500.0,
                "amount_paid": 2500.0,
                "payment_status": "paid",
                "crm_status": "lost",
                "created_at": "2026-12-20T10:00:00Z",
            },
            {
                "id": "FSP-0093",
                "student_name": "Aarav Shah",
                "parent_name": "Neha Shah",
                "amount": 3500.0,
                "amount_paid": 3500.0,
                "payment_status": "paid",
                "crm_status": "active",
                "created_at": "2026-12-21T10:00:00Z",
            },
        ])

    asyncio.run(_seed())
    admin_user = {"id": "admin-1", "name": "Shreyaan Doshi", "email": "shreyaan@oll.co", "role": "admin"}

    app = FastAPI()
    app.include_router(fs.router, prefix="/api")
    app.include_router(ord_routes.router, prefix="/api")
    app.dependency_overrides[fs.get_current_user] = _make_auth_override(admin_user)
    app.dependency_overrides[ord_routes.get_current_user] = _make_auth_override(admin_user)

    with (
        patch.object(fs, "db", mock_db),
        patch.object(ord_routes, "db", mock_db),
        patch.object(fs, "_owner_guard", return_value=admin_user),
    ):
        client = TestClient(app)
        patch_res = client.patch(
            "/api/admin/future-skills/subscriptions/FSP-0092",
            json={"payment_status": "refunded", "amount_paid": 0},
        )
        assert patch_res.status_code == 200
        sub = patch_res.json()["subscription"]
        assert sub["payment_status"] == "refunded"
        assert sub["amount_paid"] == 0.0

        orders_res = client.get("/api/orders/future-skills-payments")
        assert orders_res.status_code == 200
        data = orders_res.json()
        by_id = {row["id"]: row for row in data["payments"]}
        assert by_id["FSP-0092"]["payment_status"] == "refunded"
        assert by_id["FSP-0092"]["paid_amount"] == 0.0
        assert by_id["FSP-0093"]["paid_amount"] == 3500.0
        assert data["total_paid"] == 3500.0


def test_future_skills_proposal_pdf_and_training_labels():
    """Future Skills proposals use Future Skills title/deliverables, proper training_type labels, and no automatic '/year'."""
    from routes import proposal_pdf as ppdf
    import io
    from pypdf import PdfReader

    pdf_bytes = ppdf.render_proposal_pdf(
        {"school_name": "Bright Horizon School", "city": "Pune"},
        {
            "offering": "future_skills",
            "grades_from": "1st",
            "grades_to": "8th",
            "min_students": 800,
            "training_type": "student_training",
            "pricing_type": "per_student",
            "grade_pricing": [{"grade": "1 to 8", "students": 800, "price_per_student": 690}],
        },
    )
    assert pdf_bytes.startswith(b"%PDF")
    txt = "\n".join((page.extract_text() or "") for page in PdfReader(io.BytesIO(pdf_bytes)).pages)
    assert "Future Skills" in txt
    assert "Direct Student Training" in txt
    assert "OLL Teacher Training" not in txt
    assert "Master Robotics" not in txt
    assert "690/student" in txt
    assert "690/student/year" not in txt
    assert "800 students" in txt
    assert "552,000" in txt
    assert "teacher-training program" not in txt


def test_brochure_preview_post_returns_signed_share_url_and_streams_pdf(tmp_path):
    """POST /schools/{id}/brochures/{bid}/preview with return_share_url=True returns signed URL serving valid PDF."""
    from routes import school_brochures as sb
    mock_db = AsyncMongoMockClient()["test_brochures"]
    import asyncio

    asyncio.run(mock_db.school_inquiries.insert_one({
        "id": "sch-bro-1",
        "school_name": "St. Xavier Academy",
        "status": "new",
    }))
    admin_user = {"id": "usr-shreyaan", "name": "Shreyaan Doshi", "email": "shreyaan@oll.co", "role": "admin"}

    app = FastAPI()
    app.include_router(sb.router, prefix="/api")
    app.dependency_overrides[sb.get_current_user] = _make_auth_override(admin_user)

    sample_pdf = b"%PDF-1.4\n%Sample Future Skills Brochure\n%%EOF\n"
    with (
        patch.object(sb, "db", mock_db),
        patch.object(sb, "GENERATED_PROPOSALS_DIR", tmp_path),
        patch.object(sb, "has_school_permission", return_value=True),
        patch.object(sb, "can_access_school", return_value=True),
        patch.object(
            sb,
            "generate_personalized_brochure_pdf_with_meta",
            return_value=(sample_pdf, "OLL_Future_Skills_ICT_Proposal_St_Xavier.pdf", 18),
        ),
    ):
        client = TestClient(app)
        res = client.post(
            "/api/schools/sch-bro-1/brochures/future_skills_ict/preview",
            json={"return_share_url": True, "preview_mode": "full"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["url"].startswith("/api/public/brochure-proposals/")
        assert body["total_pages"] == 18
        pdf_res = client.get(body["url"])
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF")


def test_orders_payments_and_fs_lost_respect_limit_and_search():
    """GET /orders/future-skills-payments and /admin/future-skills/lost honor limit/skip without breaking totals."""
    mock_db = AsyncMongoMockClient()["test_limits"]
    import asyncio

    async def _seed():
        await mock_db.future_skills_subscriptions.insert_many([
            {"id": "FSP-1", "student_name": "Asha", "amount": 2000, "amount_paid": 2000, "payment_status": "paid", "crm_status": "active", "created_at": "2026-12-20T10:00:00Z"},
            {"id": "FSP-2", "student_name": "Rohan", "amount": 3000, "amount_paid": 3000, "payment_status": "paid", "crm_status": "lost", "lost_at": "2026-12-22T10:00:00Z", "created_at": "2026-12-21T10:00:00Z"},
        ])
        await mock_db.future_skills_leads.insert_one({
            "id": "FSL-1", "name": "Kiran", "status": "lost", "lost_at": "2026-12-23T10:00:00Z",
        })

    asyncio.run(_seed())
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
    app = FastAPI()
    app.include_router(ord_routes.router, prefix="/api")
    app.include_router(fs.router, prefix="/api")
    app.dependency_overrides[ord_routes.get_current_user] = _make_auth_override(admin_user)
    app.dependency_overrides[fs.get_current_user] = _make_auth_override(admin_user)

    with patch.object(ord_routes, "db", mock_db), patch.object(fs, "db", mock_db):
        client = TestClient(app)
        pay_res = client.get("/api/orders/future-skills-payments?limit=1")
        assert pay_res.status_code == 200
        assert len(pay_res.json()["payments"]) == 1
        assert pay_res.json()["count"] == 2
        assert pay_res.json()["total_paid"] == 5000.0

        lost_res = client.get("/api/admin/future-skills/lost?limit=1")
        assert lost_res.status_code == 200
        assert len(lost_res.json()["lost"]) == 1
        assert lost_res.json()["stats"]["total"] == 2


def test_file_management_move_and_owner_delete_via_requested_by(tmp_path):
    """PUT /items/{id} with parent_id moves items (blocking folder loops) and DELETE allows item owner via X-Requested-By."""
    mock_db = AsyncMongoMockClient()["test_fm_move_delete"]
    import asyncio

    async def _seed():
        await mock_db.team_users.insert_one({
            "id": "usr-bhumi",
            "name": "Bhumi",
            "email": "bhumi@oll.co",
            "role": "team_member",
            "is_active": True,
        })
        await mock_db.file_management_items.insert_many([
            {
                "id": "folder-target",
                "name": "Target Folder",
                "type": "folder",
                "parent_id": None,
                "owner_id": "usr-bhumi",
                "owner_name": "Bhumi",
                "permissions": [],
            },
            {
                "id": "folder-sub",
                "name": "Sub Folder",
                "type": "folder",
                "parent_id": "folder-target",
                "owner_id": "usr-bhumi",
                "owner_name": "Bhumi",
                "permissions": [],
            },
            {
                "id": "d17f0c02-296e-43cc-8df6-1c4b520bc93b",
                "name": "Bhumi Link",
                "type": "link",
                "is_external_link": True,
                "external_url": "https://oll.co",
                "parent_id": None,
                "owner_id": "usr-bhumi",
                "owner_name": "Bhumi",
                "permissions": [],
            },
        ])

    asyncio.run(_seed())
    aditi_writer = {
        "id": "aditi-writer-id",
        "name": "Aditi Admin Writer",
        "email": "aditi_admin@oll.co",
        "role": "admin",
        "grants_full_access": True,
    }

    app = FastAPI()
    app.include_router(fm.router, prefix="/api")
    app.dependency_overrides[fm.get_current_user] = _make_auth_override(aditi_writer)

    with (
        patch.object(fm, "db", mock_db),
        patch.object(shared_mod, "db", mock_db),
        patch.object(fm, "LOCAL_FALLBACK_DIR", tmp_path),
    ):
        client = TestClient(app)

        # Move Bhumi's Drive link into folder-target
        mv = client.put(
            "/api/file-management/items/d17f0c02-296e-43cc-8df6-1c4b520bc93b",
            json={"parent_id": "folder-target"},
            headers={"X-Requested-By": "usr-bhumi"},
        )
        assert mv.status_code == 200
        assert mv.json()["parent_id"] == "folder-target"

        # Prevent circular folder move
        loop_mv = client.put(
            "/api/file-management/items/folder-target",
            json={"parent_id": "folder-sub"},
            headers={"X-Requested-By": "usr-bhumi"},
        )
        assert loop_mv.status_code == 400

        # Non-admin service token with X-Requested-By Bhumi can delete Bhumi's owned link
        del_res = client.delete(
            "/api/file-management/items/d17f0c02-296e-43cc-8df6-1c4b520bc93b",
            headers={"X-Requested-By": "usr-bhumi"},
        )
        assert del_res.status_code == 200
        assert del_res.json()["deleted"] is True
