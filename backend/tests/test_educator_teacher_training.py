"""Unit tests for onboarding LMS Teacher Training provisioning and email dispatch."""
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import bcrypt  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from routes import educators, shared  # noqa: E402


class _FakeUsersCollection:
    def __init__(self, initial=None):
        self.docs = list(initial or [])

    def _matches(self, doc, query):
        for k, v in query.items():
            val = doc.get(k)
            if isinstance(v, dict) and "$regex" in v:
                import re
                flags = re.IGNORECASE if "i" in v.get("$options", "") else 0
                if not val or not re.match(v["$regex"], str(val), flags):
                    return False
            elif val != v:
                return False
        return True

    async def find_one(self, query, projection=None):
        for d in self.docs:
            if self._matches(d, query):
                return dict(d)
        return None

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, query, update):
        for d in self.docs:
            if self._matches(d, query):
                if "$set" in update:
                    d.update(update["$set"])


class _FakeLmsDb:
    def __init__(self, initial_users=None):
        self.users = _FakeUsersCollection(initial_users)


class TestTeacherTrainingProvisioning(unittest.IsolatedAsyncioTestCase):
    def test_teacher_training_email_template_exists(self):
        tpl = shared.EMAIL_TEMPLATES.get("teacher_training")
        self.assertIsNotNone(tpl)
        self.assertIn("{username}", tpl["template"])
        self.assertIn("{password}", tpl["template"])
        self.assertIn("{lms_url}", tpl["template"])

    def test_get_lms_db_requires_env(self):
        with patch.dict(os.environ, {"LMS_DATABASE_URL": "", "LMS_DB_NAME": ""}, clear=False):
            with self.assertRaises(HTTPException) as ctx:
                educators._get_lms_db()
            self.assertEqual(ctx.exception.status_code, 500)
            self.assertIn("LMS_DATABASE_URL", ctx.exception.detail)

    async def test_provision_creates_new_teacher_user_matching_lms_schema(self):
        lms_db = _FakeLmsDb([{"id": "u0", "username": "priya_nair", "email": "other@oll.co", "role": "teacher"}])
        res = await educators.provision_lms_teacher_user(lms_db, "Priya Nair", "priya.new@example.com")
        self.assertTrue(res["created_new_user"])
        self.assertEqual(res["username"], "priya_nair_2")
        self.assertGreaterEqual(len(res["password"]), 8)

        inserted = await lms_db.users.find_one({"id": res["id"]})
        self.assertIsNotNone(inserted)
        self.assertEqual(inserted["role"], "teacher")
        self.assertTrue(inserted["is_oll_teacher"])
        self.assertEqual(inserted["email"], "priya.new@example.com")
        self.assertEqual(inserted["plain_password"], res["password"])
        self.assertTrue(bcrypt.checkpw(res["password"].encode(), inserted["password_hash"].encode()))

    async def test_provision_reuses_existing_teacher_and_rejects_student(self):
        lms_db = _FakeLmsDb([
            {"id": "t1", "username": "asha_k", "email": "asha@example.com", "role": "teacher", "plain_password": "Oll@123456"},
            {"id": "s1", "username": "stu_1", "email": "stu@example.com", "role": "student"},
        ])
        reused = await educators.provision_lms_teacher_user(lms_db, "Asha K", "Asha@Example.com")
        self.assertFalse(reused["created_new_user"])
        self.assertEqual(reused["username"], "asha_k")
        self.assertEqual(reused["password"], "Oll@123456")

        with self.assertRaises(HTTPException) as ctx:
            await educators.provision_lms_teacher_user(lms_db, "Student", "stu@example.com")
        self.assertEqual(ctx.exception.status_code, 400)

    def test_educator_application_model_retains_lms_fields(self):
        app = educators.EducatorApplication(
            id="e1",
            name="Test Edu",
            email="test@example.com",
            lms_teacher_id="lms-u1",
            lms_teacher_username="test_edu",
            lms_training_requested=True,
            lms_training_email_sent=True,
        )
        self.assertEqual(app.lms_teacher_username, "test_edu")
        self.assertTrue(app.lms_training_email_sent)


if __name__ == "__main__":
    unittest.main()
