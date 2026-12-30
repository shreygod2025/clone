"""Unit tests for Growth Partner notes & comments persistence."""
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from routes import students as students_mod


ADMIN_USER = {
    "id": "admin-1",
    "email": "admin@oll.co",
    "name": "Admin User",
    "role": "admin",
    "permissions": ["growth_partners"],
}


def _make_client():
    app = FastAPI()
    app.include_router(students_mod.router, prefix="/api")
    app.dependency_overrides[students_mod.get_current_user] = lambda: ADMIN_USER
    return TestClient(app)


def test_create_growth_partner_preserves_notes():
    mock_db = MagicMock()
    mock_db.growth_partners.insert_one = AsyncMock()
    mock_db.users.find.return_value.to_list = AsyncMock(return_value=[])

    with patch.object(students_mod, "db", mock_db), \
         patch.object(students_mod, "auto_assign_lead", AsyncMock(return_value={})):
        client = _make_client()
        resp = client.post(
            "/api/growth-partners",
            json={
                "name": "Partner One",
                "email": "p1@example.com",
                "phone": "9876543210",
                "city": "Pune",
                "interest_type": "center",
                "notes": "Follow up next Tuesday",
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["notes"] == "Follow up next Tuesday"
    inserted = mock_db.growth_partners.insert_one.call_args[0][0]
    assert inserted["notes"] == "Follow up next Tuesday"


def test_add_and_get_growth_partner_comment_and_onboarding_fallback():
    mock_db = MagicMock()
    mock_db.__getitem__.side_effect = lambda name: getattr(mock_db, name)
    gp_update_result = MagicMock(matched_count=1)
    onb_miss_result = MagicMock(matched_count=0)

    async def fake_update_one(filt, ops):
        if filt.get("id") == "gp-1":
            return gp_update_result
        return onb_miss_result

    mock_db.growth_partners.update_one = AsyncMock(side_effect=fake_update_one)
    mock_db.gp_onboarding.find_one = AsyncMock(return_value={"id": "onb-1", "growth_partner_id": "gp-1"})
    mock_db.growth_partners.find_one = AsyncMock(
        side_effect=lambda filt, proj=None: {"id": "gp-1", "comments": [{"id": "c1", "text": "Called", "author": "Admin User"}]}
        if filt.get("id") == "gp-1"
        else None
    )

    with patch.object(students_mod, "db", mock_db):
        client = _make_client()

        # Empty text rejected
        empty_resp = client.post("/api/growth_partners/comment/gp-1", json={"text": "   "})
        assert empty_resp.status_code == 400

        # Direct growth_partner id succeeds
        ok_resp = client.post("/api/growth_partners/comment/gp-1", json={"text": "Interested in Mumbai"})
        assert ok_resp.status_code == 200
        assert ok_resp.json()["comment"]["text"] == "Interested in Mumbai"
        assert ok_resp.json()["comment"]["author"] == "Admin User"

        # Onboarding id falls back to linked growth_partner_id
        onb_resp = client.post("/api/growth_partners/comment/onb-1", json={"text": "Onboarding note"})
        assert onb_resp.status_code == 200
        assert mock_db.growth_partners.update_one.call_args_list[-1][0][0] == {"id": "gp-1"}

        # Get comments also resolves onboarding id -> growth_partner_id
        get_resp = client.get("/api/growth_partners/comments/onb-1")
        assert get_resp.status_code == 200
        assert get_resp.json()[0]["text"] == "Called"
