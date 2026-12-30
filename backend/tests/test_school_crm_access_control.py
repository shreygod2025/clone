"""Unit tests for strict School CRM role-based access control (normal users see only assigned leads)."""
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routes import checkin_api as checkin_mod
from routes import school_brochures as brochures_mod
from routes import schools as schools_mod
from routes import shared as shared_mod


NORMAL_USER = {
    "id": "user-a",
    "email": "alice@oll.co",
    "name": "Alice Rep",
    "role": "team_member",
    "permissions": ["schools"],
}

ADMIN_USER = {
    "id": "admin-1",
    "email": "admin@oll.co",
    "name": "Admin User",
    "role": "admin",
    "permissions": ["schools"],
}

VIEW_ALL_USER = {
    "id": "user-view-all",
    "email": "lead@oll.co",
    "name": "Lead Viewer",
    "role": "team_member",
    "permissions": ["schools", "schools.view_all"],
}

NO_PERM_USER = {
    "id": "user-none",
    "email": "other@oll.co",
    "name": "Other User",
    "role": "team_member",
    "permissions": ["blogs"],
}

MY_SCHOOL = {
    "id": "sch-mine",
    "school_name": "Alpha Academy",
    "status": "converted",
    "assigned_to": "user-a",
    "assigned_to_name": "Alice Rep",
    "added_by": "admin-1",
    "onboarding_workflow": {"steps": {}, "timeline": []},
    "onboarding_data": {},
    "po_requests": [],
    "selected_offerings": [],
}

OTHER_SCHOOL = {
    "id": "sch-other",
    "school_name": "Beta Public School",
    "status": "converted",
    "assigned_to": "user-b",
    "assigned_to_name": "Bob Rep",
    "added_by": "user-a",  # Even if Alice originally added it, Bob is now assigned!
    "created_by": "alice@oll.co",
    "onboarding_workflow": {"steps": {}, "timeline": []},
    "onboarding_data": {},
    "po_requests": [],
    "selected_offerings": [],
}

UNASSIGNED_ADDED_BY_ME = {
    "id": "sch-unassigned-mine",
    "school_name": "Gamma High",
    "status": "new",
    "assigned_to": "",
    "added_by": "user-a",
    "onboarding_workflow": {"steps": {}, "timeline": []},
}


def _make_cursor(docs):
    cursor = MagicMock()
    cursor.sort.return_value = cursor
    cursor.to_list = AsyncMock(return_value=docs)
    return cursor


def _make_client(fake_user):
    app = FastAPI()
    app.include_router(schools_mod.router, prefix="/api")
    app.include_router(brochures_mod.router, prefix="/api")
    app.include_router(checkin_mod.router, prefix="/api")
    app.dependency_overrides[schools_mod.get_current_user] = lambda: fake_user
    app.dependency_overrides[brochures_mod.get_current_user] = lambda: fake_user
    app.dependency_overrides[checkin_mod.get_current_user] = lambda: fake_user
    return TestClient(app)


def _match_in_expr(doc_val, expr):
    if isinstance(expr, dict) and "$in" in expr:
        return doc_val in expr["$in"]
    if isinstance(expr, dict) and "$exists" in expr:
        return (doc_val is not None) if expr["$exists"] else (doc_val is None)
    return doc_val == expr


def _eval_mongo_query(doc, query):
    """Minimal Mongo query evaluator for unit-testing get_authorized_school_query."""
    if not query:
        return True
    if "$and" in query:
        return all(_eval_mongo_query(doc, sub) for sub in query["$and"])
    if "$or" in query:
        return any(_eval_mongo_query(doc, sub) for sub in query["$or"])
    for k, v in query.items():
        if k not in doc and isinstance(v, dict) and "$exists" in v and v["$exists"] is False:
            continue
        if not _match_in_expr(doc.get(k), v):
            return False
    return True


@pytest.mark.asyncio
async def test_can_access_school_and_query_restricts_reassigned_leads():
    with patch.object(shared_mod, "get_managed_user_ids", AsyncMock(return_value=[])):
        assert await shared_mod.can_access_school(NORMAL_USER, MY_SCHOOL) is True
        assert await shared_mod.can_access_school(NORMAL_USER, UNASSIGNED_ADDED_BY_ME) is True
        # Lead reassigned to Bob must NOT be accessible to Alice even if Alice added it
        assert await shared_mod.can_access_school(NORMAL_USER, OTHER_SCHOOL) is False

        query = await shared_mod.get_authorized_school_query(NORMAL_USER)
        assert _eval_mongo_query(MY_SCHOOL, query) is True
        assert _eval_mongo_query(UNASSIGNED_ADDED_BY_ME, query) is True
        assert _eval_mongo_query(OTHER_SCHOOL, query) is False

        # Admin & schools.view_all get unrestricted query
        assert await shared_mod.get_authorized_school_query(ADMIN_USER) == {}
        assert await shared_mod.get_authorized_school_query(VIEW_ALL_USER) == {}
        assert await shared_mod.can_access_school(VIEW_ALL_USER, OTHER_SCHOOL) is True


def test_normal_user_blocked_from_other_school_detail_and_action_endpoints():
    mock_db = MagicMock()

    async def fake_find_one(filt, proj=None):
        sid = filt.get("id") or filt.get("school_id")
        if sid == "sch-other":
            return dict(OTHER_SCHOOL)
        if sid == "sch-mine":
            return dict(MY_SCHOOL)
        return None

    mock_db.school_inquiries.find_one = AsyncMock(side_effect=fake_find_one)
    mock_db.school_onboarding.find_one = AsyncMock(return_value={"id": "onb-1", "school_id": "sch-other"})
    mock_db.scheduled_emails.find.return_value = _make_cursor([])
    mock_db.support_tickets.find.return_value = _make_cursor([])

    with patch.object(schools_mod, "db", mock_db), \
         patch.object(brochures_mod, "db", mock_db), \
         patch.object(checkin_mod, "db", mock_db), \
         patch.object(shared_mod, "get_managed_user_ids", AsyncMock(return_value=[])):
        client = _make_client(NORMAL_USER)

        # Other user's school -> all 403
        assert client.get("/api/schools/inquiry/sch-other").status_code == 403
        assert client.get("/api/schools/sch-other/history").status_code == 403
        assert client.get("/api/schools/sch-other/onboarding").status_code == 403
        assert client.get("/api/schools/onboarding/sch-other").status_code == 403
        assert client.get("/api/schools/sch-other/scheduled-emails").status_code == 403
        assert client.get("/api/schools/sch-other/po-data").status_code == 403
        assert client.get("/api/schools/sch-other/onboarding-po-info").status_code == 403
        assert client.post("/api/schools/sch-other/assign-rm", json={"rm_id": "user-a"}).status_code == 403
        assert client.post("/api/schools/sch-other/raise-ticket", json={"subject": "Hi"}).status_code == 403
        assert client.post("/api/schools/sch-other/send-crm-email", json={"email_type": "introduction"}).status_code == 403
        assert client.patch("/api/schools/sch-other/onboarding-step/kit_delivery", json={"completed": True}).status_code == 403
        assert client.post("/api/schools/sch-other/move-to-active").status_code == 403
        assert client.put("/api/schools/onboarding/onb-1", json={"mou_url": "https://x"}).status_code == 403
        assert client.get("/api/schools/sch-other/brochures/resolve").status_code == 403
        assert client.post("/api/schools/sch-other/send-brochure-email", json={}).status_code == 403
        assert client.get("/api/schools/sch-other/timetable").status_code == 403
        assert client.get("/api/schools/sch-other/reports").status_code == 403

        # Own assigned school -> 200
        assert client.get("/api/schools/inquiry/sch-mine").status_code == 200
        assert client.get("/api/schools/sch-mine/history").status_code == 200
        assert client.get("/api/schools/sch-mine/onboarding").status_code == 200
        assert client.get("/api/schools/sch-mine/scheduled-emails").status_code == 200
        assert client.get("/api/schools/sch-mine/brochures/resolve").status_code == 200


def test_onboarding_tracker_scoped_to_authorized_schools():
    captured_pipelines = []

    def fake_aggregate(pipeline, batchSize=500):
        captured_pipelines.append(pipeline)
        cursor = MagicMock()
        cursor.to_list = AsyncMock(return_value=[MY_SCHOOL])
        return cursor

    mock_db = MagicMock()
    mock_db.school_inquiries.aggregate.side_effect = fake_aggregate

    with patch.object(schools_mod, "db", mock_db), \
         patch.object(shared_mod, "get_managed_user_ids", AsyncMock(return_value=[])):
        # No schools permission -> 403
        no_perm_client = _make_client(NO_PERM_USER)
        assert no_perm_client.get("/api/schools/onboarding-tracker").status_code == 403

        # Normal user -> $match includes ownership $and filter
        user_client = _make_client(NORMAL_USER)
        resp = user_client.get("/api/schools/onboarding-tracker")
        assert resp.status_code == 200
        match_stage = captured_pipelines[0][0]["$match"]
        assert "$and" in match_stage
        assert _eval_mongo_query(MY_SCHOOL, match_stage) is True
        assert _eval_mongo_query(OTHER_SCHOOL, match_stage) is False

        # Admin -> $match has only status filter
        admin_client = _make_client(ADMIN_USER)
        resp_admin = admin_client.get("/api/schools/onboarding-tracker")
        assert resp_admin.status_code == 200
        admin_match = captured_pipelines[1][0]["$match"]
        assert admin_match == {"status": {"$in": ["converted", "renewed"]}}


def test_bulk_import_cannot_overwrite_other_users_school():
    mock_db = MagicMock()
    mock_db.school_inquiries.find_one = AsyncMock(return_value=dict(OTHER_SCHOOL))
    mock_db.school_inquiries.update_one = AsyncMock()

    with patch.object(schools_mod, "db", mock_db), \
         patch.object(shared_mod, "get_managed_user_ids", AsyncMock(return_value=[])):
        client = _make_client(NORMAL_USER)
        resp = client.post(
            "/api/schools/bulk-import",
            json={
                "update_existing": True,
                "schools": [{"school_name": "Beta Public School", "city": "Delhi"}],
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["updated"] == 0
        assert data["skipped"] == 1
        assert "Access denied" in data["errors"][0]["error"]
        mock_db.school_inquiries.update_one.assert_not_called()
