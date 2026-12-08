"""Unit tests for Franchise CRM Excel import column mapping, row order, and cleanup."""
import io
import os
import re
import sys
import unittest
from unittest.mock import patch

import openpyxl

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

# Ensure backend/.env doesn't require real Mongo connection during import test
from routes import franchise_crm  # noqa: E402


class _FakeUploadFile:
    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        self._data = data

    async def read(self) -> bytes:
        return self._data


class _FakeCursor:
    def __init__(self, docs):
        self._docs = docs

    def sort(self, key_or_list, direction=None):
        if isinstance(key_or_list, list):
            for k, d in reversed(key_or_list):
                self._docs.sort(key=lambda x: (x.get(k) is None, x.get(k)), reverse=(d == -1))
        else:
            self._docs.sort(key=lambda x: (x.get(key_or_list) is None, x.get(key_or_list)), reverse=(direction == -1))
        return self

    def skip(self, n):
        self._docs = self._docs[n:]
        return self

    def limit(self, n):
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length=None):
        return [dict(d) for d in (self._docs[:length] if length is not None else self._docs)]


class _FakeCollection:
    def __init__(self, initial=None):
        self.docs = list(initial or [])

    def _matches(self, doc, query):
        if not query:
            return True
        for k, v in query.items():
            if k == "$or":
                if not any(self._matches(doc, sub) for sub in v):
                    return False
            elif isinstance(v, dict) and "$regex" in v:
                flags = re.IGNORECASE if "i" in v.get("$options", "") else 0
                if not doc.get(k) or not re.search(v["$regex"], str(doc.get(k)), flags):
                    return False
            elif isinstance(v, dict) and "$in" in v:
                if doc.get(k) not in v["$in"]:
                    return False
            else:
                if doc.get(k) != v:
                    return False
        return True

    def find(self, query=None, projection=None):
        matched = [dict(d) for d in self.docs if self._matches(d, query or {})]
        return _FakeCursor(matched)

    async def find_one(self, query=None, projection=None):
        for d in self.docs:
            if self._matches(d, query or {}):
                return dict(d)
        return None

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def insert_many(self, docs, ordered=True):
        for d in docs:
            self.docs.append(dict(d))

    async def update_one(self, query, update):
        for d in self.docs:
            if self._matches(d, query):
                if "$set" in update:
                    d.update(update["$set"])
                return

    async def delete_one(self, query):
        for i, d in enumerate(self.docs):
            if self._matches(d, query):
                self.docs.pop(i)
                return type("Res", (), {"deleted_count": 1})()
        return type("Res", (), {"deleted_count": 0})()

    async def delete_many(self, query):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not self._matches(d, query)]
        return type("Res", (), {"deleted_count": before - len(self.docs)})()


class _FakeDb:
    def __init__(self):
        self.franchise_leads = _FakeCollection()
        self.telecalling_contacts = _FakeCollection()
        self.franchise_crm_activities = _FakeCollection()
        self.users = _FakeCollection()
        self.team_users = _FakeCollection()


def _make_xlsx(rows) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    for r in rows:
        ws.append(list(r))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


class TestFranchiseExcelImport(unittest.IsolatedAsyncioTestCase):
    async def test_contact_phone_headers_preserve_names_and_exact_row_order(self):
        fake_db = _FakeDb()
        admin = {"id": "a1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
        rows = [
            ["Contact", "Phone", "Email", "City"],
            ["Urmi vyas", "p:+919892708460", "urmi@example.com", "Navi Mumbai"],
            ["sophia", "p:+919011901930", "sophia@example.com", "Bangalore"],
            ["Riyaz Ali Khan", "p:+919881258259", "riyaz@example.com", "Buldana"],
            ["Alpha Tech Computer", "p:+919878886668", "alpha@example.com", "Ludhiana"],
        ]
        upload = _FakeUploadFile("Test data.xlsx", _make_xlsx(rows))

        with patch.object(franchise_crm, "db", fake_db):
            res = await franchise_crm.import_franchise_excel(
                file=upload, assign_mode="unassigned", assigned_to=None, auto_pool="", batch_name=None, user=admin
            )

        self.assertEqual(res["inserted"], 4)
        self.assertEqual(res["detected_columns"]["name"], "Contact")
        self.assertEqual(res["detected_columns"]["phone"], "Phone")

        ordered = await fake_db.franchise_leads.find({}, {"_id": 0}).sort([("created_at", -1), ("import_row_index", 1)]).to_list(10)
        self.assertEqual([d["name"] for d in ordered], ["Urmi vyas", "sophia", "Riyaz Ali Khan", "Alpha Tech Computer"])
        self.assertEqual([d["import_row_index"] for d in ordered], [0, 1, 2, 3])
        self.assertFalse(any(d["name"].startswith("Partner ") for d in ordered))

        tc_ordered = await fake_db.telecalling_contacts.find({}, {"_id": 0}).sort("created_at", -1).to_list(10)
        self.assertEqual([d["name"] for d in tc_ordered], ["Urmi vyas", "sophia", "Riyaz Ali Khan", "Alpha Tech Computer"])

    async def test_contact_vs_whatsapp_and_digits_in_lab_names(self):
        fake_db = _FakeDb()
        admin = {"id": "a1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
        rows = [
            ["Contact", "WhatsApp", "Email", "City"],
            ["Test Lab 101", "9876543210", "lab1@example.com", "Pune"],
            ["STEM Lab 2026", "9876543211", "lab2@example.com", "Delhi"],
        ]
        upload = _FakeUploadFile("test_lab.xlsx", _make_xlsx(rows))

        with patch.object(franchise_crm, "db", fake_db):
            res = await franchise_crm.import_franchise_excel(
                file=upload, assign_mode="unassigned", assigned_to=None, auto_pool="", batch_name=None, user=admin
            )

        self.assertEqual(res["inserted"], 2)
        self.assertEqual(res["detected_columns"]["name"], "Contact")
        self.assertEqual(res["detected_columns"]["phone"], "WhatsApp")
        ordered = await fake_db.franchise_leads.find({}, {"_id": 0}).sort("created_at", -1).to_list(10)
        self.assertEqual([d["name"] for d in ordered], ["Test Lab 101", "STEM Lab 2026"])

    async def test_name_plus_contact_as_phone_column(self):
        fake_db = _FakeDb()
        admin = {"id": "a1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
        rows = [
            ["Name", "Contact", "Email"],
            ["Asha Patel", "9988776655", "asha@example.com"],
            ["Ravi Mehta", "9988776654", "ravi@example.com"],
        ]
        upload = _FakeUploadFile("leads.xlsx", _make_xlsx(rows))

        with patch.object(franchise_crm, "db", fake_db):
            res = await franchise_crm.import_franchise_excel(
                file=upload, assign_mode="unassigned", assigned_to=None, auto_pool="", batch_name=None, user=admin
            )

        self.assertEqual(res["detected_columns"]["name"], "Name")
        self.assertEqual(res["detected_columns"]["phone"], "Contact")
        ordered = await fake_db.franchise_leads.find({}, {"_id": 0}).sort("created_at", -1).to_list(10)
        self.assertEqual([d["name"] for d in ordered], ["Asha Patel", "Ravi Mehta"])

    async def test_delete_cleans_up_telecalling_contacts(self):
        fake_db = _FakeDb()
        fake_db.franchise_leads.docs.append({"id": "lead-1", "name": "Urmi vyas"})
        fake_db.telecalling_contacts.docs.append({"id": "lead-1", "franchise_lead_id": "lead-1", "name": "Urmi vyas"})
        admin = {"id": "a1", "name": "Admin", "email": "admin@oll.co", "role": "admin"}

        with patch.object(franchise_crm, "db", fake_db):
            res = await franchise_crm.delete_franchise_lead("lead-1", user=admin)
        self.assertTrue(res["ok"])
        self.assertEqual(len(fake_db.franchise_leads.docs), 0)
        self.assertEqual(len(fake_db.telecalling_contacts.docs), 0)


if __name__ == "__main__":
    unittest.main()
