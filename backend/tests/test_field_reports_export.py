"""Unit tests for GET /api/field-reports/export CSV download endpoint."""
import csv
import io
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routes import field_reports as fr_mod


def _make_cursor(docs):
    cursor = MagicMock()
    cursor.sort.return_value = cursor
    cursor.to_list = AsyncMock(return_value=docs)
    return cursor


def _build_app(fake_user):
    app = FastAPI()
    app.include_router(fr_mod.router, prefix="/api")
    app.dependency_overrides[fr_mod.get_current_user] = lambda: fake_user
    return app


def test_export_field_reports_csv_admin_and_month_filter():
    admin_user = {
        "id": "admin-1",
        "email": "admin@oll.co",
        "role": "admin",
        "permissions": ["field_reports_admin"],
    }
    sample_docs = [
        {
            "id": "rep-1",
            "user_id": "u1",
            "user_name": "Bhumi Sanghvi",
            "user_email": "bhumi@oll.co",
            "created_at": "2026-12-15T04:30:00+00:00",
            "check_in": {
                "at": "2026-12-15T04:30:00+00:00",
                "location_label": "Andheri West, Mumbai",
                "notes": "Morning start",
            },
            "check_out": {"at": "2026-12-15T12:00:00+00:00"},
            "distance_km": 14.5,
            "school_visits": [
                {
                    "id": "v1",
                    "at": "2026-12-15T06:00:00+00:00",
                    "school_name": 'St. Xavier\'s, "Main" Campus',
                    "city": "Mumbai",
                    "location_label": "Andheri",
                    "board": "CBSE",
                    "student_count": "1000-2000",
                    "fees_range": "₹50k-1L",
                    "got_entry": "yes",
                    "met_with": "Principal Sharma",
                    "lead_interested": "yes",
                    "lead_under_discussion": "yes",
                    "followup_mode": "offline",
                    "has_robotics": "no",
                    "products_interested": ["robotics_lab", "Composite"],
                    "sample_given": "yes",
                    "sample_product": "Starter Kit",
                    "book_samples_given": "yes",
                    "book_sample_name": "AI Grade 6",
                    "book_samples_qty": 2,
                    "contacts": [
                        {
                            "name": "Dr. Sharma",
                            "role": "Principal",
                            "phone": "+919876543210",
                            "email": "principal@xaviers.edu",
                        }
                    ],
                    "notes": "Very keen on lab setup",
                    "meeting": {
                        "at": "2026-12-15T06:30:00+00:00",
                        "report": "Discussed 30-kit lab",
                        "product_problems": "None",
                        "next_step": "Send proposal",
                    },
                    "school_inquiry_id": "inq-123",
                }
            ],
        },
        {
            "id": "rep-2",
            "user_id": "u2",
            "user_name": "Rohan Patel",
            "user_email": "rohan@oll.co",
            "created_at": "2026-11-20T05:00:00+00:00",
            "check_in": {"at": "2026-11-20T05:00:00+00:00"},
            "check_out": None,
            "distance_km": 0,
            "school_visits": [],
        },
    ]

    mock_db = MagicMock()
    mock_db.field_reports.find.return_value = _make_cursor(sample_docs)

    with patch.object(fr_mod, "db", mock_db):
        client = TestClient(_build_app(admin_user))
        resp = client.get("/api/field-reports/export?month=2026-12")

    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/csv")
    assert 'attachment; filename="field-visit-report_2026-12.csv"' in resp.headers["content-disposition"]

    raw_bytes = resp.content
    assert raw_bytes.startswith(b"\xef\xbb\xbf")
    text = raw_bytes.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(text)))

    assert len(rows) == 1
    row = rows[0]
    assert row["Date"] == "2026-12-15"
    assert row["Team Member"] == "Bhumi Sanghvi"
    assert row["School Name"] == 'St. Xavier\'s, "Main" Campus'
    assert row["Products Interested"] == "Robotics Lab Setup, Composite"
    assert row["Primary Contact Phone"] == "+919876543210"
    assert row["Next Step"] == "Send proposal"
    assert row["Session Status"] == "Closed"


def test_export_field_reports_forbidden_without_permission():
    regular_user = {
        "id": "u99",
        "email": "user@oll.co",
        "role": "member",
        "permissions": [],
    }
    mock_db = MagicMock()
    with patch.object(fr_mod, "db", mock_db), \
         patch.object(fr_mod, "get_managed_user_ids", AsyncMock(return_value=[])):
        client = TestClient(_build_app(regular_user))
        resp = client.get("/api/field-reports/export")

    assert resp.status_code == 403


def test_export_field_reports_includes_zero_visit_session():
    admin_user = {
        "id": "admin-1",
        "email": "admin@oll.co",
        "role": "admin",
        "permissions": ["field_reports_admin"],
    }
    sample_docs = [
        {
            "id": "rep-empty",
            "user_id": "u1",
            "user_name": "Bhumi Sanghvi",
            "user_email": "bhumi@oll.co",
            "created_at": "2026-12-28T05:00:00+00:00",
            "check_in": {"at": "2026-12-28T05:00:00+00:00", "notes": "Travel day"},
            "check_out": None,
            "distance_km": 3.2,
            "school_visits": [],
        }
    ]
    mock_db = MagicMock()
    mock_db.field_reports.find.return_value = _make_cursor(sample_docs)

    with patch.object(fr_mod, "db", mock_db):
        client = TestClient(_build_app(admin_user))
        resp = client.get("/api/field-reports/export?month=2026-12")

    assert resp.status_code == 200
    rows = list(csv.DictReader(io.StringIO(resp.content.decode("utf-8-sig"))))
    assert len(rows) == 1
    assert rows[0]["Record Type"] == "Check-In Only (No Visits)"
    assert rows[0]["Session Status"] == "Live"
    assert rows[0]["Visit Notes"] == "Travel day"
