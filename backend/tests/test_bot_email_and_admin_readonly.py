"""
Regression tests for:
1. Admin read-only access on other users' files/folders in File Management
   (admins can view/open/download, cannot edit/write/rename/delete/share).
2. Bot ticket acknowledgement emails sent strictly via SENDER_EMAIL (OLL Team <welcome@oll.co>).
"""
import asyncio
import base64
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes import faq_chat
from routes import file_management as fm
from routes import gmail_bot
from routes.shared import SENDER_EMAIL


def _build_fm_app(user_holder):
    app = FastAPI()
    app.include_router(fm.router, prefix="/api")
    app.dependency_overrides[fm.get_current_user] = lambda: user_holder["current"]
    return app


def test_admin_can_view_others_files_but_cannot_edit_rename_write_delete_or_share():
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_readonly"]

    owner_user = {
        "id": "team-1",
        "name": "Team Member",
        "email": "member@oll.co",
        "role": "team",
    }
    admin_user = {
        "id": "admin-1",
        "name": "Admin User",
        "email": "admin@oll.co",
        "role": "admin",
    }
    user_holder = {"current": owner_user}
    app = _build_fm_app(user_holder)

    with patch.object(fm, "db", mock_db):
        client = TestClient(app)

        # 1. Owner creates a folder and an editable file inside it
        res = client.post("/api/file-management/folders", json={"name": "Owner Docs"})
        assert res.status_code == 200
        folder = res.json()

        res = client.post(
            "/api/file-management/files/create",
            json={"name": "notes.txt", "parent_id": folder["id"], "content": "initial text"},
        )
        assert res.status_code == 200
        owner_file = res.json()

        # 2. Switch to Admin -> can list and view, with can_edit=False & can_manage_access=False
        user_holder["current"] = admin_user

        res = client.get("/api/file-management/items", params={"scope": "all"})
        assert res.status_code == 200
        listed_folder = next(i for i in res.json()["items"] if i["id"] == folder["id"])
        assert listed_folder["can_edit"] is False
        assert listed_folder["can_manage_access"] is False

        res = client.get(f"/api/file-management/items/{owner_file['id']}")
        assert res.status_code == 200
        viewed_file = res.json()
        assert viewed_file["text_content"] == "initial text"
        assert viewed_file["can_edit"] is False
        assert viewed_file["can_manage_access"] is False

        # 3. Admin CANNOT rename, edit content, create inside folder, manage permissions, or delete
        res = client.put(
            f"/api/file-management/items/{owner_file['id']}",
            json={"name": "renamed.txt", "content": "overwritten"},
        )
        assert res.status_code == 403

        res = client.put(
            f"/api/file-management/items/{folder['id']}",
            json={"name": "Renamed Folder"},
        )
        assert res.status_code == 403

        res = client.post(
            "/api/file-management/files/create",
            json={"name": "intruder.txt", "parent_id": folder["id"], "content": "nope"},
        )
        assert res.status_code == 403

        res = client.post(
            "/api/file-management/folders",
            json={"name": "Subfolder", "parent_id": folder["id"]},
        )
        assert res.status_code == 403

        res = client.put(
            f"/api/file-management/items/{owner_file['id']}/permissions",
            json={"permissions": [{"user_id": "admin-1", "access": "write"}]},
        )
        assert res.status_code == 403

        res = client.delete(f"/api/file-management/items/{owner_file['id']}")
        assert res.status_code == 403

        # 4. Admin retains full R/W access on items they own
        res = client.post(
            "/api/file-management/files/create",
            json={"name": "admin-own.txt", "content": "admin content"},
        )
        assert res.status_code == 200
        own_file = res.json()
        assert own_file["can_edit"] is True
        assert own_file["can_manage_access"] is True

        res = client.put(
            f"/api/file-management/items/{own_file['id']}",
            json={"name": "admin-renamed.txt", "content": "updated"},
        )
        assert res.status_code == 200
        assert res.json()["name"] == "admin-renamed.txt"

        res = client.delete(f"/api/file-management/items/{own_file['id']}")
        assert res.status_code == 200


def test_faq_bot_raise_ticket_sends_email_only_via_welcome_sender():
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_faq"]
    sent_payloads = []

    app = FastAPI()
    app.include_router(faq_chat.router, prefix="/api")

    with (
        patch.object(faq_chat, "db", mock_db),
        patch.object(faq_chat, "ensure_resend_api_key", new=AsyncMock(return_value=True)),
        patch.object(faq_chat, "get_next_ticket_number", new=AsyncMock(return_value=404)),
        patch.object(faq_chat.resend.Emails, "send", side_effect=lambda p: sent_payloads.append(p) or {"id": "email-1"}),
    ):
        client = TestClient(app)
        res = client.post(
            "/api/faq-chat/raise-ticket",
            json={
                "name": "Priya",
                "email": "priya@example.com",
                "phone": "9876543210",
                "school_name": "Sunrise Academy",
                "category": "Shop",
                "subcategory": "Orders",
                "message": "Need help with kit delivery",
                "session_id": "sess-1",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["ticket_number"] == 404

    assert len(sent_payloads) == 1
    assert sent_payloads[0]["from"] == SENDER_EMAIL == "OLL Team <welcome@oll.co>"
    assert sent_payloads[0]["to"] == ["priya@example.com"]
    assert sent_payloads[0]["reply_to"] == ["welcome@oll.co"]


def test_gmail_bot_auto_ack_sends_only_via_welcome_sender(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_gmail"]
    sent_payloads = []

    fake_gmail = MagicMock()
    fake_messages = fake_gmail.users.return_value.messages.return_value
    fake_messages.list.return_value.execute.return_value = {"messages": [{"id": "m1"}]}
    fake_messages.get.return_value.execute.return_value = {
        "threadId": "t1",
        "payload": {
            "headers": [
                {"name": "Subject", "value": "Course fee inquiry"},
                {"name": "From", "value": "Aarav <aarav@example.com>"},
                {"name": "Message-ID", "value": "<msg-1@example.com>"},
            ],
            "mimeType": "text/plain",
            "body": {"data": base64.urlsafe_b64encode(b"Hi, please share course fees.").decode()},
        },
    }

    gmail_reply_spy = AsyncMock()

    with (
        patch.object(gmail_bot, "db", mock_db),
        patch.object(gmail_bot, "_creds_from_doc", return_value=MagicMock()),
        patch.object(gmail_bot, "_persist_refreshed_token", new=AsyncMock()),
        patch.object(gmail_bot, "build", return_value=fake_gmail),
        patch.object(
            gmail_bot,
            "_classify_email",
            new=AsyncMock(return_value={
                "is_query": True,
                "query_type": "other",
                "category": "general",
                "priority": "normal",
                "subject_summary": "Course fee inquiry",
            }),
        ),
        patch.object(gmail_bot, "_find_customer_by_email_or_phone", new=AsyncMock(return_value=None)),
        patch.object(gmail_bot, "get_next_ticket_number", new=AsyncMock(return_value=505)),
        patch.object(gmail_bot, "_ai_generate_ack", new=AsyncMock(return_value="")),
        patch.object(gmail_bot, "_send_gmail_reply", gmail_reply_spy),
        patch.object(gmail_bot, "_mark_processed", new=AsyncMock()),
        patch.object(gmail_bot, "ensure_resend_api_key", new=AsyncMock(return_value=True)),
        patch.object(gmail_bot.resend.Emails, "send", side_effect=lambda p: sent_payloads.append(p) or {"id": "resend-1"}),
    ):
        summary = asyncio.run(gmail_bot._sync_account({"email": "info@oll.co"}))

    assert summary["created"] == 1
    assert gmail_reply_spy.await_count == 0
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["from"] == SENDER_EMAIL == "OLL Team <welcome@oll.co>"
    assert sent_payloads[0]["to"] == ["aarav@example.com"]
    assert sent_payloads[0]["reply_to"] == ["welcome@oll.co"]
    assert sent_payloads[0]["headers"]["In-Reply-To"] == "<msg-1@example.com>"

