"""Verify ReadOnlyGuardMiddleware blocks all CRM writes for aditi_bot / read-only tokens."""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from server import ALGORITHM, ReadOnlyGuardMiddleware, SECRET_KEY


def _make_token(*, read_only: bool, sub: str = "aditi_bot@oll.co") -> str:
    payload = {
        "sub": sub,
        "role": "admin",
        "user_id": "aditi-bot-test",
        "read_only": read_only,
        "exp": datetime.now(timezone.utc) + timedelta(hours=1),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def _build_guard_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(ReadOnlyGuardMiddleware)

    @app.get("/api/schools/inquiries")
    async def read_schools():
        return [{"id": "sch-1"}]

    @app.post("/api/schools/inquiry")
    async def create_school():
        return {"ok": True}

    @app.patch("/api/schools/inquiry/sch-1")
    async def patch_school():
        return {"ok": True}

    @app.put("/api/b2b-crm/leads/1")
    async def put_b2b():
        return {"ok": True}

    @app.delete("/api/franchise-crm/leads/1")
    async def delete_franchise():
        return {"ok": True}

    return app


def test_read_only_bot_token_allows_get_and_blocks_all_writes():
    client = TestClient(_build_guard_app())
    ro_headers = {"Authorization": f"Bearer {_make_token(read_only=True)}"}

    assert client.get("/api/schools/inquiries", headers=ro_headers).status_code == 200

    for method, path in (
        ("POST", "/api/schools/inquiry"),
        ("PATCH", "/api/schools/inquiry/sch-1"),
        ("PUT", "/api/b2b-crm/leads/1"),
        ("DELETE", "/api/franchise-crm/leads/1"),
    ):
        resp = client.request(method, path, headers=ro_headers, json={"x": 1})
        assert resp.status_code == 403
        assert "Read-only account" in resp.json()["detail"]

    rw_headers = {"Authorization": f"Bearer {_make_token(read_only=False, sub='regular_admin_test@oll.co')}"}
    assert client.post("/api/schools/inquiry", headers=rw_headers, json={"x": 1}).status_code == 200
