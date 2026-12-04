"""
Regression tests for Support Center counts bug:
1. GET /api/support/counts returns exact totals across all sources without capping at list limit (250).
2. Closing an older ticket immediately increments closed_count, decrements new_count / overdue_count,
   and surfaces the newly-closed ticket at the top of the closed list.
3. PATCH /api/support/tracking-tickets/{id} sets/clears resolved_at on close/reopen.
"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import COLLECTION_MAPPING, ConsolidatedDatabase  # noqa: E402
from routes import orders, support  # noqa: E402


def _make_mock_db():
    client = AsyncMongoMockClient()
    return ConsolidatedDatabase(client["test_support_counts"], COLLECTION_MAPPING)


def test_support_counts_never_cap_at_250_and_update_on_close():
    mock_db = _make_mock_db()
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}

    app = FastAPI()
    app.include_router(support.router, prefix="/api")
    app.dependency_overrides[support.get_current_user] = lambda: admin_user

    now = datetime.now(timezone.utc)
    older_dt = (now - timedelta(days=40)).isoformat()
    recent_dt = (now - timedelta(days=1)).isoformat()

    import asyncio

    async def seed():
        # Seed 260 closed support_queries created recently (>250 list cap)
        closed_docs = [
            {
                "id": f"closed-sq-{i}",
                "status": "closed",
                "created_at": recent_dt,
                "resolved_at": recent_dt,
            }
            for i in range(260)
        ]
        await mock_db.support_queries.insert_many(closed_docs)

        # Seed 10 closed inquiry_queries + 1 active overdue inquiry_query created 40 days ago
        iq_docs = [
            {
                "id": f"closed-iq-{i}",
                "status": "resolved",
                "created_at": recent_dt,
                "resolved_at": recent_dt,
            }
            for i in range(10)
        ] + [
            {
                "id": "open-old-iq",
                "status": "in_progress",
                "created_at": older_dt,
            }
        ]
        await mock_db.inquiry_queries.insert_many(iq_docs)

        # Seed 1 fresh open support_query + 1 on_hold support_query
        await mock_db.support_queries.insert_many([
            {"id": "open-fresh-sq", "status": "open", "created_at": now.isoformat()},
            {"id": "hold-sq", "status": "on_hold", "created_at": older_dt},
        ])

    asyncio.run(seed())

    with patch.object(support, "db", mock_db):
        client = TestClient(app)

        before = client.get("/api/support/counts").json()
        assert before == {
            "new_count": 1,
            "overdue_count": 1,
            "on_hold_count": 1,
            "closed_count": 270,
        }

        # Close the older overdue ticket
        res = client.patch("/api/support/queries/open-old-iq", json={"status": "closed"})
        assert res.status_code == 200

        after = client.get("/api/support/counts").json()
        assert after == {
            "new_count": 1,
            "overdue_count": 0,
            "on_hold_count": 1,
            "closed_count": 271,
        }

        # Verify closed list pipeline uses resolved_at/updated_at/created_at descending sort
        seen_sort_specs = []
        orig_builder = support.build_support_list_pipeline

        def capture_pipeline(q, lim, sort_spec=None):
            seen_sort_specs.append((q, sort_spec))
            return [{"$match": q}, {"$sort": sort_spec or {"created_at": -1}}, {"$limit": lim}]

        with patch.object(support, "build_support_list_pipeline", side_effect=capture_pipeline):
            iq_list = asyncio.run(support.fetch_support_collection_for_list(mock_db.inquiry_queries, {}, None, 5))
        assert any(s == {"resolved_at": -1, "updated_at": -1, "created_at": -1} for _, s in seen_sort_specs)
        assert iq_list[0]["id"] == "open-old-iq"


def test_support_counts_scopes_non_admin_team_members():
    mock_db = _make_mock_db()
    team_user = {"id": "tm-1", "name": "Member", "email": "tm1@oll.co", "role": "team_member"}

    app = FastAPI()
    app.include_router(support.router, prefix="/api")
    app.dependency_overrides[support.get_current_user] = lambda: team_user

    now_iso = datetime.now(timezone.utc).isoformat()
    import asyncio
    asyncio.run(mock_db.support_queries.insert_many([
        {"id": "mine-open", "assigned_to": "tm-1", "status": "open", "created_at": now_iso},
        {"id": "mine-closed", "assigned_to": "tm-1", "status": "closed", "created_at": now_iso},
        {"id": "other-closed", "assigned_to": "tm-2", "status": "closed", "created_at": now_iso},
    ]))

    with patch.object(support, "db", mock_db):
        client = TestClient(app)
        res = client.get("/api/support/counts")
        assert res.status_code == 200
        assert res.json() == {
            "new_count": 1,
            "overdue_count": 0,
            "on_hold_count": 0,
            "closed_count": 1,
        }


def test_support_counts_filter_by_assignee_source_type_and_search():
    mock_db = _make_mock_db()
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}

    app = FastAPI()
    app.include_router(support.router, prefix="/api")
    app.dependency_overrides[support.get_current_user] = lambda: admin_user

    now_iso = datetime.now(timezone.utc).isoformat()
    old_iso = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()
    import asyncio

    asyncio.run(mock_db.support_queries.insert_many([
        {"id": "q-alice-open", "assigned_to": "alice", "status": "open", "category": "lms", "inquiry_type": "student", "name": "Rohan Verma", "created_at": now_iso},
        {"id": "q-alice-closed", "assigned_to": "alice", "status": "closed", "category": "lms", "inquiry_type": "student", "name": "Meera", "created_at": old_iso},
        {"id": "q-unassigned", "assigned_to": None, "status": "in_progress", "category": "kit_related", "inquiry_type": "school", "name": "Beacon School", "created_at": old_iso},
    ]))
    asyncio.run(mock_db.inquiry_queries.insert_many([
        {"id": "iq-bob-hold", "assigned_to": "bob", "status": "on_hold", "query_type": "course_info", "inquiry_type": "educator", "name": "Kiran", "created_at": now_iso},
    ]))

    with patch.object(support, "db", mock_db):
        client = TestClient(app)

        # Unfiltered
        assert client.get("/api/support/counts").json() == {
            "new_count": 1, "overdue_count": 1, "on_hold_count": 1, "closed_count": 1,
        }
        # Assigned to alice
        assert client.get("/api/support/counts", params={"assigned_to": "alice"}).json() == {
            "new_count": 1, "overdue_count": 0, "on_hold_count": 0, "closed_count": 1,
        }
        # Unassigned
        assert client.get("/api/support/counts", params={"assigned_to": "unassigned"}).json() == {
            "new_count": 0, "overdue_count": 1, "on_hold_count": 0, "closed_count": 0,
        }
        # Source = inquiry
        assert client.get("/api/support/counts", params={"source": "inquiry"}).json() == {
            "new_count": 0, "overdue_count": 0, "on_hold_count": 1, "closed_count": 0,
        }
        # User type = school
        assert client.get("/api/support/counts", params={"user_type": "school"}).json() == {
            "new_count": 0, "overdue_count": 1, "on_hold_count": 0, "closed_count": 0,
        }
        # Search = Rohan
        assert client.get("/api/support/counts", params={"search": "rohan"}).json() == {
            "new_count": 1, "overdue_count": 0, "on_hold_count": 0, "closed_count": 0,
        }

        # Reassign q-unassigned -> alice; unassigned drops to 0, alice overdue increments to 1
        asyncio.run(mock_db.support_queries.update_one({"id": "q-unassigned"}, {"$set": {"assigned_to": "alice"}}))
        assert client.get("/api/support/counts", params={"assigned_to": "unassigned"}).json() == {
            "new_count": 0, "overdue_count": 0, "on_hold_count": 0, "closed_count": 0,
        }
        assert client.get("/api/support/counts", params={"assigned_to": "alice"}).json() == {
            "new_count": 1, "overdue_count": 1, "on_hold_count": 0, "closed_count": 1,
        }


def test_tracking_ticket_sets_and_clears_resolved_at():
    mock_db = _make_mock_db()
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}

    app = FastAPI()
    app.include_router(orders.router, prefix="/api")
    app.dependency_overrides[orders.get_current_user] = lambda: admin_user

    import asyncio
    asyncio.run(mock_db.support_tickets.insert_one({
        "id": "trk-1",
        "source": "tracking_page",
        "status": "open",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }))

    with patch.object(orders, "db", mock_db):
        client = TestClient(app)
        res = client.patch("/api/support/tracking-tickets/trk-1", json={"status": "closed"})
        assert res.status_code == 200
        assert res.json()["ticket"]["resolved_at"] is not None

        res = client.patch("/api/support/tracking-tickets/trk-1", json={"status": "open"})
        assert res.status_code == 200
        assert res.json()["ticket"]["resolved_at"] is None
