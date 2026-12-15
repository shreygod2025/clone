"""
Unit & integration tests for File Management Cloudflare R2 integration.
Uses mongomock_motor and a mocked S3 client so production MongoDB & R2 are untouched.
"""
import io
import os
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from botocore.exceptions import ClientError
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes import file_management as fm


class FakeR2Client:
    """In-memory S3/R2 stub supporting head_bucket, put_object, get_object, delete_object."""

    def __init__(self, deny_writes: bool = False):
        self.objects = {}
        self.deny_writes = deny_writes

    def head_bucket(self, Bucket):
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def put_object(self, Bucket, Key, Body, ContentType="application/octet-stream"):
        if self.deny_writes:
            raise ClientError(
                {"Error": {"Code": "AccessDenied", "Message": "Access Denied"}},
                "PutObject",
            )
        self.objects[(Bucket, Key)] = {"Body": Body, "ContentType": ContentType}
        return {"ETag": '"fake-etag"'}

    def upload_fileobj(self, Fileobj, Bucket, Key, ExtraArgs=None, Config=None):
        content_type = (ExtraArgs or {}).get("ContentType", "application/octet-stream")
        self.put_object(Bucket=Bucket, Key=Key, Body=Fileobj.read(), ContentType=content_type)

    def list_multipart_uploads(self, Bucket, Prefix=""):
        return {"Uploads": []}

    def get_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": "Not found"}},
                "GetObject",
            )
        return {"Body": io.BytesIO(self.objects[(Bucket, Key)]["Body"])}

    def delete_object(self, Bucket, Key):
        self.objects.pop((Bucket, Key), None)
        return {}


def _build_test_app(mock_db, fake_user):
    app = FastAPI()
    app.include_router(fm.router, prefix="/api")
    app.dependency_overrides[fm.get_current_user] = lambda: fake_user
    return app


def test_r2_config_reads_storage_env_vars_and_defaults_bucket(monkeypatch):
    for key in [
        "CLOUDFLARE_R2_ACCOUNT_ID",
        "CLOUDFLARE_R2_ACCESS_KEY_ID",
        "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
        "CLOUDFLARE_R2_BUCKET_NAME",
        "CLOUDFLARE_R2_ENDPOINT_URL",
        "CLOUDFLARE_R2_PUBLIC_URL",
        "CLOUDFLARE_R2_API_TOKEN",
        "STORAGE_BUCKET",
        "STORAGE_PUBLIC_URL",
    ]:
        monkeypatch.delenv(key, raising=False)

    monkeypatch.setenv("STORAGE_ENDPOINT", "https://71a75d5b0e4cb39ee3147f234ee42905.r2.cloudflarestorage.com/")
    monkeypatch.setenv("STORAGE_ACCESS_KEY_ID", "test_access_key")
    monkeypatch.setenv("STORAGE_SECRET_ACCESS_KEY", "test_secret_key")
    monkeypatch.setenv("STORAGE_TOKEN", "cfat_test_token")

    cfg = fm._r2_config()
    assert cfg["endpoint"] == "https://71a75d5b0e4cb39ee3147f234ee42905.r2.cloudflarestorage.com"
    assert cfg["account_id"] == "71a75d5b0e4cb39ee3147f234ee42905"
    assert cfg["access_key"] == "test_access_key"
    assert cfg["secret_key"] == "test_secret_key"
    assert cfg["api_token"] == "cfat_test_token"
    assert cfg["bucket"] == "oll-admin"
    assert fm._is_r2_configured() is True


def test_r2_config_falls_back_to_legacy_cloudflare_r2_vars(monkeypatch):
    for key in [
        "STORAGE_ENDPOINT",
        "STORAGE_ACCESS_KEY_ID",
        "STORAGE_SECRET_ACCESS_KEY",
        "STORAGE_TOKEN",
        "STORAGE_BUCKET",
        "STORAGE_PUBLIC_URL",
    ]:
        monkeypatch.delenv(key, raising=False)

    monkeypatch.setenv("CLOUDFLARE_R2_ACCOUNT_ID", "acct123")
    monkeypatch.setenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "legacy_ak")
    monkeypatch.setenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "legacy_sk")
    monkeypatch.setenv("CLOUDFLARE_R2_BUCKET_NAME", "custom-bucket")

    cfg = fm._r2_config()
    assert cfg["endpoint"] == "https://acct123.r2.cloudflarestorage.com"
    assert cfg["bucket"] == "custom-bucket"
    assert cfg["access_key"] == "legacy_ak"
    assert fm._is_r2_configured() is True


def test_file_and_folder_lifecycle_with_r2(monkeypatch):
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_new"]
    fake_r2 = FakeR2Client()
    admin_user = {
        "id": "admin-1",
        "name": "Test Admin",
        "email": "admin@oll.co",
        "role": "admin",
    }

    monkeypatch.setenv("STORAGE_ENDPOINT", "https://71a75d5b0e4cb39ee3147f234ee42905.r2.cloudflarestorage.com")
    monkeypatch.setenv("STORAGE_ACCESS_KEY_ID", "ak")
    monkeypatch.setenv("STORAGE_SECRET_ACCESS_KEY", "sk")
    monkeypatch.setenv("STORAGE_BUCKET", "oll-admin")
    fm._r2_health_cache["result"] = None

    app = _build_test_app(mock_db, admin_user)
    with patch.object(fm, "db", mock_db), patch.object(fm, "_get_r2_client", return_value=fake_r2):
        client = TestClient(app)

        # 1. Status endpoint reports connected R2
        st = client.get("/api/file-management/status?refresh=true")
        assert st.status_code == 200
        st_data = st.json()
        assert st_data["r2_configured"] is True
        assert st_data["r2_connected"] is True
        assert st_data["bucket_name"] == "oll-admin"

        # 2. Create a folder -> lightweight Mongo doc only (no subfolders/markers in R2)
        f_res = client.post("/api/file-management/folders", json={"name": "Proposals"})
        assert f_res.status_code == 200
        folder = f_res.json()
        assert folder["type"] == "folder"
        assert len(fake_r2.objects) == 0

        # 3. Create a text file inside the folder -> uploaded flat directly in bucket root + file_url saved
        txt_res = client.post(
            "/api/file-management/files/create",
            json={"name": "notes.txt", "parent_id": folder["id"], "content": "Hello OLL R2"},
        )
        assert txt_res.status_code == 200
        txt_doc = txt_res.json()
        assert txt_doc["storage_backend"] == "cloudflare_r2"
        assert "/" not in txt_doc["r2_key"]
        assert txt_doc["r2_key"].endswith("_notes.txt")
        assert txt_doc["file_url"].endswith(f"/oll-admin/{txt_doc['r2_key']}")
        assert fake_r2.objects[("oll-admin", txt_doc["r2_key"])]["Body"] == b"Hello OLL R2"

        # 4. Upload a nested folder via relative_path -> folders in Mongo, files flat in R2 bucket root
        up1 = client.post(
            "/api/file-management/files/upload",
            files={"file": ("syllabus.pdf", b"%PDF-1.4 content", "application/pdf")},
            data={"parent_id": folder["id"], "relative_path": "Curriculum/2026/syllabus.pdf"},
        )
        assert up1.status_code == 200
        up1_doc = up1.json()
        assert up1_doc["name"] == "syllabus.pdf"
        assert up1_doc["storage_backend"] == "cloudflare_r2"
        assert "/" not in up1_doc["r2_key"]
        assert up1_doc["file_url"].endswith(f"/oll-admin/{up1_doc['r2_key']}")

        up2 = client.post(
            "/api/file-management/files/upload",
            files={"file": ("readme.md", b"# Guide", "text/markdown")},
            data={"parent_id": folder["id"], "relative_path": "Curriculum/2026/readme.md"},
        )
        assert up2.status_code == 200
        # Both files must share the exact same parent_id (no duplicate folders)
        assert up2.json()["parent_id"] == up1_doc["parent_id"]

        # 5. Download uploaded binary file from R2
        dl = client.get(f"/api/file-management/items/{up1_doc['id']}/download")
        assert dl.status_code == 200
        assert dl.content == b"%PDF-1.4 content"

        # 6. Edit text file content -> updates R2
        ed = client.put(
            f"/api/file-management/items/{txt_doc['id']}",
            json={"content": "Updated R2 content"},
        )
        assert ed.status_code == 200
        assert fake_r2.objects[("oll-admin", txt_doc["r2_key"])]["Body"] == b"Updated R2 content"

        # 7. Audit logs recorded read & write events
        logs_res = client.get("/api/file-management/logs")
        assert logs_res.status_code == 200
        ops = {entry["operation"] for entry in logs_res.json()["logs"]}
        assert {"create_folder", "create_file", "upload_file", "download", "edit_file"}.issubset(ops)

        # 8. Recursive delete removes folder, subfolders, files & R2 objects
        del_res = client.delete(f"/api/file-management/items/{folder['id']}")
        assert del_res.status_code == 200
        assert del_res.json()["deleted_count"] == 6  # Proposals + notes + Curriculum + 2026 + syllabus + readme
        assert len(fake_r2.objects) == 0


def test_r2_write_access_denied_returns_actionable_502(monkeypatch):
    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_denied"]
    fake_r2 = FakeR2Client(deny_writes=True)
    admin_user = {"id": "admin-1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}

    monkeypatch.setenv("STORAGE_ENDPOINT", "https://71a75d5b0e4cb39ee3147f234ee42905.r2.cloudflarestorage.com")
    monkeypatch.setenv("STORAGE_ACCESS_KEY_ID", "ak")
    monkeypatch.setenv("STORAGE_SECRET_ACCESS_KEY", "sk")
    monkeypatch.setenv("STORAGE_BUCKET", "oll-admin")

    app = _build_test_app(mock_db, admin_user)
    with patch.object(fm, "db", mock_db), patch.object(fm, "_get_r2_client", return_value=fake_r2):
        client = TestClient(app)

        # Folder creation still succeeds gracefully (R2 marker is best-effort)
        f_res = client.post("/api/file-management/folders", json={"name": "ReadOnlyTest"})
        assert f_res.status_code == 200

        # File upload fails cleanly with HTTP 502 and actionable message
        up_res = client.post(
            "/api/file-management/files/upload",
            files={"file": ("doc.txt", b"hello", "text/plain")},
        )
        assert up_res.status_code == 502
        assert "Object Read & Write" in up_res.json()["detail"]


def test_duplicate_delete_logs_only_once_after_completion(monkeypatch):
    import asyncio
    from concurrent.futures import ThreadPoolExecutor

    mock_client = AsyncMongoMockClient()
    mock_db = mock_client["test_olladmin_dedup"]
    fake_r2 = FakeR2Client()
    admin_user = {"id": "admin-1", "name": "Yash Limbachiya", "email": "yash@oll.co", "role": "admin"}

    monkeypatch.setenv("STORAGE_ENDPOINT", "https://71a75d5b0e4cb39ee3147f234ee42905.r2.cloudflarestorage.com")
    monkeypatch.setenv("STORAGE_ACCESS_KEY_ID", "ak")
    monkeypatch.setenv("STORAGE_SECRET_ACCESS_KEY", "sk")
    monkeypatch.setenv("STORAGE_BUCKET", "oll-admin")

    app = _build_test_app(mock_db, admin_user)
    with patch.object(fm, "db", mock_db), patch.object(fm, "_get_r2_client", return_value=fake_r2):
        client = TestClient(app)

        up = client.post(
            "/api/file-management/files/upload",
            files={"file": ("Cat", b"cat-bytes", "image/jpeg")},
        )
        assert up.status_code == 200
        item_id = up.json()["id"]

        # Concurrent/duplicate deletes on the same item_id must only succeed once & log once
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(client.delete, f"/api/file-management/items/{item_id}")
            f2 = pool.submit(client.delete, f"/api/file-management/items/{item_id}")
            statuses = sorted([f1.result().status_code, f2.result().status_code])
        assert statuses == [200, 404]

        # Even if _log_file_event is invoked directly a second time for delete, it deduplicates
        asyncio.run(
            fm._log_file_event(
                item_id=item_id,
                item_name="Cat",
                item_type="file",
                action="write",
                operation="delete",
                user=admin_user,
                storage_backend="cloudflare_r2",
                details={"deleted_count": 1},
            )
        )

        logs = client.get("/api/file-management/logs").json()["logs"]
        delete_logs = [entry for entry in logs if entry["operation"] == "delete" and entry["item_id"] == item_id]
        assert len(delete_logs) == 1
        assert delete_logs[0]["user_name"] == "Yash Limbachiya"
