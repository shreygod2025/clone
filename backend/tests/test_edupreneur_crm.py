"""Integration tests for OLL Edupreneur CRM 6-stage pipeline, automations, RBAC, and reporting."""
import sys
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes import edupreneur_crm as ecrm


def _make_app(current_user_holder):
    app = FastAPI()
    app.include_router(ecrm.router, prefix="/api")
    app.dependency_overrides[ecrm.get_current_user] = lambda: current_user_holder["user"]
    return app


def test_full_edupreneur_lifecycle_dedup_strict_activation_and_partner_isolation():
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_edupreneur_crm"]

    admin_user = {"id": "admin-1", "name": "Yash Admin", "email": "admin@oll.co", "role": "admin"}
    holder = {"user": admin_user}
    app = _build = _make_app(holder)

    with patch.object(ecrm, "db", mock_db):
        client = TestClient(app)

        # 1. Meta Lead Ads webhook captures lead + prevents duplicate mobile submissions
        m1 = client.post(
            "/api/edupreneur-crm/webhooks/meta-leads",
            json={
                "full_name": "Ramesh Verma",
                "phone": "+91 98765 43210",
                "email": "ramesh@schoolconnect.in",
                "city": "Pune",
                "profession": "Computer HOD",
                "campaign": "Edupreneur_Dec",
                "ad_set": "Teachers_West",
                "ad_name": "Hook_A",
            },
        )
        assert m1.status_code == 200
        lead_id = m1.json()["lead_id"]
        assert m1.json()["duplicate"] is False

        m2 = client.post(
            "/api/edupreneur-crm/public/apply",
            json={"name": "Ramesh V", "phone": "9876543210", "consent_terms": True},
        )
        assert m2.status_code == 200
        assert m2.json()["duplicate"] is True
        assert m2.json()["lead_id"] == lead_id

        # 2. Recording ₹49 seminar payment stops lead follow-ups & sets stage=seminar_paid
        pay_sem = client.post(
            f"/api/edupreneur-crm/leads/{lead_id}/record-payment",
            json={"kind": "seminar", "transaction_id": "TXN_SEM_001", "amount": 49},
        )
        assert pay_sem.status_code == 200
        assert pay_sem.json()["lead"]["stage"] == "seminar_paid"
        assert pay_sem.json()["lead"]["lead_followups_stopped"] is True

        # 3. Attendance -> attended -> candidate selected -> onboarding payment -> converted + LMS provisioned
        att = client.post(
            f"/api/edupreneur-crm/leads/{lead_id}/attendance",
            json={"attendance_status": "attended", "attendance_duration_mins": 58},
        )
        assert att.status_code == 200
        assert att.json()["lead"]["stage"] == "attended"

        sel = client.post(
            f"/api/edupreneur-crm/leads/{lead_id}/select",
            json={"selection_status": "selected", "onboarding_amount": 5000},
        )
        assert sel.status_code == 200
        assert sel.json()["payment_link"]

        onb_pay = client.post(
            f"/api/edupreneur-crm/leads/{lead_id}/record-payment",
            json={"kind": "onboarding", "transaction_id": "TXN_5000_001", "amount": 5000},
        )
        assert onb_pay.status_code == 200
        assert onb_pay.json()["lead"]["stage"] == "converted"
        assert onb_pay.json()["lead"]["lms_account_created"] is True

        # 4. Strict rule: cannot activate or move stage to active before Sales Training completion
        bad_patch = client.patch(f"/api/edupreneur-crm/leads/{lead_id}", json={"stage": "active"})
        assert bad_patch.status_code == 400
        bad_act = client.post(f"/api/edupreneur-crm/leads/{lead_id}/activate")
        assert bad_act.status_code == 400

        # Complete all 12 LMS modules + >=80% assessment
        sync = client.post(
            f"/api/edupreneur-crm/leads/{lead_id}/lms/sync",
            json={"modules_completed": 12, "assessment_score": 88},
        )
        assert sync.status_code == 200
        assert sync.json()["lead"]["sales_training_completed"] is True

        # 5. Admin activates -> creates restricted edupreneur_partner login
        act = client.post(f"/api/edupreneur-crm/leads/{lead_id}/activate")
        assert act.status_code == 200
        assert act.json()["lead"]["stage"] == "active"
        creds = act.json()["partner_credentials"]
        assert creds["role"] == "edupreneur_partner"
        assert creds["email"] == "ramesh@schoolconnect.in"

        # 6. Switch to restricted Edupreneur Partner user and verify data isolation
        partner_user = {
            "id": act.json()["lead"]["partner_user_id"],
            "name": "Ramesh Verma",
            "email": "ramesh@schoolconnect.in",
            "role": "edupreneur_partner",
            "user_type": "edupreneur_partner",
            "permissions": ["edupreneur_partner"],
            "edupreneur_lead_id": lead_id,
        }
        holder["user"] = partner_user

        # Partner is strictly blocked from Management CRM & Analytics
        assert client.get("/api/edupreneur-crm/leads").status_code == 403
        assert client.get("/api/edupreneur-crm/analytics").status_code == 403

        # Partner adds their own Future Skills school lead -> updates to converted order
        sch = client.post(
            "/api/edupreneur-crm/partner/schools",
            json={
                "school_name": "Sunrise Public School",
                "contact_name": "Principal Mehta",
                "phone": "9988776655",
                "location": "Pune",
                "segment": "fs_primary_1_5",
            },
        )
        assert sch.status_code == 200
        school_id = sch.json()["school"]["id"]

        upd = client.patch(
            f"/api/edupreneur-crm/partner/schools/{school_id}",
            json={"status": "converted", "demo_completed": True, "proposal_submitted": True, "conversion_amount": 276000, "students_enrolled": 400, "collected_amount": 100000},
        )
        assert upd.status_code == 200

        dash = client.get("/api/edupreneur-crm/partner/dashboard")
        assert dash.status_code == 200
        m = dash.json()["metrics"]
        assert m["total_school_leads"] == 1
        assert m["orders_confirmed"] == 1
        assert m["students_enrolled"] == 400
        assert m["gross_business_generated"] == 276000.0
        assert m["pending_collections"] == 176000.0

        # 7. Admin Analytics & Leaderboard sees full KPIs
        holder["user"] = admin_user
        rep = client.get("/api/edupreneur-crm/analytics")
        assert rep.status_code == 200
        kpis = rep.json()["management_kpis"]
        assert kpis["total_edupreneurs_registered"] == 1
        assert kpis["seminar_payments_collected"] == 49.0
        assert kpis["onboarding_collections_5000"] == 5000.0
        assert kpis["active_edupreneurs"] == 1
        assert len(rep.json()["leaderboard"]) == 1


def test_edupreneur_cashfree_webhook_opt_out_and_automations(monkeypatch):
    import asyncio
    import hashlib
    import hmac
    import json
    from base64 import b64encode
    from datetime import datetime, timedelta, timezone

    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_edupreneur_auto"]
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
    holder = {"user": admin_user}
    app = _make_app(holder)
    monkeypatch.setenv("CASHFREE_SECRET_KEY", "test_cf_secret")

    with patch.object(ecrm, "db", mock_db):
        client = TestClient(app)

        # Create lead aged 25h so 1d follow-up fires, plus another lead opted out
        r1 = client.post("/api/edupreneur-crm/public/apply", json={"name": "Asha Mehta", "phone": "9111122222", "email": "asha@test.com", "consent_terms": True})
        assert r1.status_code == 200
        lead1_id = r1.json()["lead_id"]

        r2 = client.post("/api/edupreneur-crm/public/apply", json={"name": "Opted Out", "phone": "9222233333", "consent_terms": True})
        assert r2.status_code == 200
        lead2_id = r2.json()["lead_id"]
        assert client.post("/api/edupreneur-crm/public/opt-out?phone=9222233333").status_code == 200

        async def _age_lead1():
            old_iso = (datetime.now(timezone.utc) - timedelta(hours=26)).isoformat()
            await mock_db.edupreneur_leads.update_one({"id": lead1_id}, {"$set": {"created_at": old_iso}})

        asyncio.run(_age_lead1())

        auto_res = client.post("/api/edupreneur-crm/automations/run")
        assert auto_res.status_code == 200
        assert auto_res.json()["lead_followups"] == 1  # Opted-out lead2 skipped

        # Verify Cashfree HMAC webhook rejects unsigned & processes valid signed seminar payment
        order_id = "OLL-EDU-TEST-1"
        async def _seed_payment():
            await mock_db.edupreneur_payments.insert_one({
                "id": "pay-1", "order_id": order_id, "lead_id": lead1_id, "kind": "seminar", "amount": 49, "status": "pending",
            })

        asyncio.run(_seed_payment())

        payload_str = json.dumps({
            "type": "PAYMENT_SUCCESS_WEBHOOK",
            "data": {"order": {"order_id": order_id, "order_amount": 49}, "payment": {"payment_status": "SUCCESS", "cf_payment_id": "CF999"}},
        })
        assert client.post("/api/edupreneur-crm/payments/webhook", content=payload_str).status_code == 401

        ts = "1734250000"
        sig = b64encode(hmac.new(b"test_cf_secret", f"{ts}.{payload_str}".encode(), hashlib.sha256).digest()).decode()
        ok_wh = client.post(
            "/api/edupreneur-crm/payments/webhook",
            content=payload_str,
            headers={"x-webhook-timestamp": ts, "x-webhook-signature": sig},
        )
        assert ok_wh.status_code == 200
        assert ok_wh.json()["processed"] is True

        detail = client.get(f"/api/edupreneur-crm/leads/{lead1_id}").json()["lead"]
        assert detail["stage"] == "seminar_paid"
        assert detail["lead_followups_stopped"] is True
        assert detail["seminar_transaction_id"] == "CF999"


def test_webinar_schedule_link_and_fee_49_reflection():
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_edupreneur_schedule"]
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
    holder = {"user": admin_user}
    app = _make_app(holder)

    with patch.object(ecrm, "db", mock_db):
        client = TestClient(app)

        # Default public config uses ₹49 fee
        cfg0 = client.get("/api/edupreneur-crm/public/config")
        assert cfg0.status_code == 200
        assert cfg0.json()["seminar_fee"] == 49

        # Admin saves webinar date, time & join link
        upd = client.put(
            "/api/edupreneur-crm/settings",
            json={
                "webinar_title": "OLL Edupreneur Live Session",
                "webinar_date": "2027-01-10",
                "webinar_time": "17:30",
                "webinar_join_link": "https://meet.google.com/new-admin-link",
                "seminar_fee": 49,
            },
        )
        assert upd.status_code == 200
        assert upd.json()["webinar_scheduled_at"] == "2027-01-10T17:30:00+05:30"

        # Public config immediately reflects date, time & ₹49 (and keeps join link gated until payment)
        cfg1 = client.get("/api/edupreneur-crm/public/config").json()
        assert cfg1["webinar_date"] == "2027-01-10"
        assert cfg1["webinar_time"] == "17:30"
        assert cfg1["webinar_scheduled_at"] == "2027-01-10T17:30:00+05:30"
        assert cfg1["webinar_link_configured"] is True
        assert "webinar_join_link" not in cfg1

        # Registered lead (unpaid) sees date/time & ₹49, link hidden until payment
        app_res = client.post(
            "/api/edupreneur-crm/public/apply",
            json={"name": "Meera Nair", "phone": "9811122233", "consent_terms": True},
        ).json()
        assert app_res["seminar_fee"] == 49
        assert app_res["seminar_paid"] is False
        assert app_res["webinar_join_link"] == ""
        tok = app_res["seminar_payment_token"]

        pay_info_unpaid = client.get(f"/api/edupreneur-crm/public/payment-info/seminar/{tok}").json()
        assert pay_info_unpaid["amount"] == 49.0
        assert pay_info_unpaid["webinar_date"] == "2027-01-10"
        assert pay_info_unpaid["webinar_time"] == "17:30"
        assert pay_info_unpaid["webinar_join_link"] == ""

        # After payment done, join link is visible & reflects subsequent admin link updates too
        client.post(
            f"/api/edupreneur-crm/leads/{app_res['lead_id']}/record-payment",
            json={"kind": "seminar", "transaction_id": "TXN_49", "amount": 49},
        )
        pay_info_paid = client.get(f"/api/edupreneur-crm/public/payment-info/seminar/{tok}").json()
        assert pay_info_paid["already_paid"] is True
        assert pay_info_paid["webinar_join_link"] == "https://meet.google.com/new-admin-link"

        client.put(
            "/api/edupreneur-crm/settings",
            json={"webinar_join_link": "https://zoom.us/j/updated999"},
        )
        pay_info_updated = client.get(f"/api/edupreneur-crm/public/payment-info/seminar/{tok}").json()
        assert pay_info_updated["webinar_join_link"] == "https://zoom.us/j/updated999"
