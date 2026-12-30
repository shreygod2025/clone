"""Unit tests verifying that tasks in `pending_approval` status are never
classified, counted, or labelled as `overdue` across KPIs, performance reports,
team reports, live dashboard, today's tasks, and reminder cards.
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test_db_unused")
os.environ.setdefault("JWT_SECRET", "test-secret")

from routes import kpis, live_dashboard, reports, task_reminders, tasks, team_reports  # noqa: E402


# ── Minimal async in-memory Mongo stub supporting the query operators used ──
def _match_cond(val, cond):
    if isinstance(cond, dict):
        for op, expected in cond.items():
            if op == "$in":
                if val not in expected:
                    return False
            elif op == "$nin":
                if val in expected:
                    return False
            elif op == "$ne":
                if val == expected:
                    return False
            elif op == "$lt":
                if val is None or not (str(val) < str(expected)):
                    return False
            elif op == "$lte":
                if val is None or not (str(val) <= str(expected)):
                    return False
            elif op == "$gt":
                if val is None or not (str(val) > str(expected)):
                    return False
            elif op == "$gte":
                if val is None or not (str(val) >= str(expected)):
                    return False
            elif op == "$exists":
                if bool(expected) and val is None:
                    return False
                if not expected and val is not None:
                    return False
        return True
    return val == cond


def _matches(doc: dict, filt: dict) -> bool:
    if not filt:
        return True
    for k, v in filt.items():
        if k == "$and":
            if not all(_matches(doc, sub) for sub in v):
                return False
        elif k == "$or":
            if not any(_matches(doc, sub) for sub in v):
                return False
        else:
            if not _match_cond(doc.get(k), v):
                return False
    return True


class _FakeCursor:
    def __init__(self, docs):
        self._docs = list(docs)

    def sort(self, *args, **kwargs):
        return self

    def limit(self, n: int):
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length=None):
        return self._docs[:length] if length is not None else list(self._docs)

    def __aiter__(self):
        self._idx = 0
        return self

    async def __anext__(self):
        if self._idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._idx]
        self._idx += 1
        return item


class _FakeCollection:
    def __init__(self, docs=None):
        self.docs = list(docs or [])

    def find(self, filt=None, projection=None):
        return _FakeCursor([dict(d) for d in self.docs if _matches(d, filt or {})])

    async def find_one(self, filt=None, projection=None):
        for d in self.docs:
            if _matches(d, filt or {}):
                return dict(d)
        return None

    async def count_documents(self, filt=None):
        return sum(1 for d in self.docs if _matches(d, filt or {}))


class _FakeDB:
    def __init__(self, collections=None):
        self._collections = collections or {}

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        return self._collections.setdefault(name, _FakeCollection())


def _sample_tasks(user_id: str = "u1"):
    ist = timezone(timedelta(hours=5, minutes=30))
    now_ist = datetime.now(ist)
    past_due = (now_ist.date() - timedelta(days=5)).isoformat()
    created_at = (now_ist - timedelta(days=7)).astimezone(timezone.utc).isoformat()
    submitted_at = (now_ist - timedelta(days=1)).astimezone(timezone.utc).isoformat()
    return [
        {
            "id": "t_pa",
            "title": "Submitted task awaiting approval",
            "status": "pending_approval",
            "assigned_to": user_id,
            "due_date": past_due,
            "created_at": created_at,
            "pending_approval_at": submitted_at,
            "priority": "high",
        },
        {
            "id": "t_od",
            "title": "Actually overdue open task",
            "status": "in_progress",
            "assigned_to": user_id,
            "due_date": past_due,
            "created_at": created_at,
            "priority": "medium",
        },
        {
            "id": "t_done",
            "title": "Completed task",
            "status": "completed",
            "assigned_to": user_id,
            "due_date": past_due,
            "created_at": created_at,
            "completed_at": submitted_at,
            "priority": "low",
        },
    ]


@pytest.mark.asyncio
async def test_kpis_compute_task_metrics_excludes_pending_approval_from_overdue(monkeypatch):
    user_id = "u1"
    fake_db = _FakeDB({"tasks": _FakeCollection(_sample_tasks(user_id))})
    monkeypatch.setattr(kpis, "db", fake_db)

    now_utc = datetime.now(timezone.utc)
    start_iso = (now_utc - timedelta(days=14)).isoformat()
    end_iso = (now_utc + timedelta(days=1)).isoformat()

    metrics = await kpis._compute_task_metrics(user_id, start_iso, end_iso)
    assert metrics["tasks_pending_approval"] == 1
    assert metrics["tasks_in_progress"] == 1
    assert metrics["tasks_overdue"] == 1


@pytest.mark.asyncio
async def test_kpis_category_summary_does_not_tag_pending_approval_as_overdue(monkeypatch):
    user_id = "u1"
    fake_db = _FakeDB({"tasks": _FakeCollection(_sample_tasks(user_id))})
    monkeypatch.setattr(kpis, "db", fake_db)

    now_utc = datetime.now(timezone.utc)
    b_start = (now_utc - timedelta(days=14)).isoformat()
    b_end = (now_utc + timedelta(days=1)).isoformat()
    buckets = [{"label": "This Week", "sub": "Current", "start_iso": b_start, "end_iso": b_end}]
    bucket_metrics = [await kpis._compute_task_metrics(user_id, b_start, b_end)]
    kpi_series = [
        {"id": "tasks_assigned", "label": "Tasks assigned", "category": "Tasks & Responsibilities", "unit": "count", "total": 3, "display_value": 3},
        {"id": "tasks_completed", "label": "Tasks completed", "category": "Tasks & Responsibilities", "unit": "count", "total": 1, "display_value": 1},
        {"id": "tasks_in_progress", "label": "Tasks in progress", "category": "Tasks & Responsibilities", "unit": "count", "total": 1, "display_value": 1},
        {"id": "tasks_pending", "label": "Tasks pending", "category": "Tasks & Responsibilities", "unit": "count", "total": 0, "display_value": 0},
        {"id": "tasks_pending_approval", "label": "Tasks pending approval", "category": "Tasks & Responsibilities", "unit": "count", "total": 1, "display_value": 1},
        {"id": "tasks_overdue", "label": "Tasks overdue", "category": "Tasks & Responsibilities", "unit": "count", "total": 1, "display_value": 1},
    ]

    summaries = await kpis._build_category_summaries(
        uid=user_id,
        target={"id": user_id},
        role_kpi_ids=[k["id"] for k in kpi_series],
        buckets=buckets,
        bucket_metrics=bucket_metrics,
        kpi_series=kpi_series,
        support_summary=None,
        all_user_tickets=None,
    )
    details = summaries["Tasks & Responsibilities"]["series"][0]["details"]
    pa_item = next(d for d in details if "Submitted task awaiting approval" in d["title"])
    od_item = next(d for d in details if "Actually overdue open task" in d["title"])

    assert pa_item["tag"] == "Pending Approval"
    assert "pending_approval" in pa_item["metrics"]
    assert "overdue" not in pa_item["metrics"]
    assert "overdue" in od_item["metrics"]
    assert summaries["Tasks & Responsibilities"]["tasks_summary"]["overdue"] == 1
    assert summaries["Tasks & Responsibilities"]["tasks_summary"]["pending_approval"] == 1


@pytest.mark.asyncio
async def test_department_report_excludes_pending_approval_from_overdue(monkeypatch):
    user_id = "u1"
    fake_db = _FakeDB({
        "team_users": _FakeCollection([{"id": user_id, "name": "Alice", "role_id": "r1", "is_active": True}]),
        "roles": _FakeCollection([{"id": "r1", "name": "Operations Manager"}]),
        "tasks": _FakeCollection(_sample_tasks(user_id)),
    })
    monkeypatch.setattr(reports, "db", fake_db)

    res = await reports.get_department_wise_report(period="this_month", user={"id": "admin1", "role": "admin"})
    assert res["summary"]["tasks_pending_approval"] == 1
    assert res["summary"]["tasks_overdue"] == 1


@pytest.mark.asyncio
async def test_team_member_report_excludes_pending_approval_from_overdue(monkeypatch):
    user_id = "u1"
    fake_db = _FakeDB({
        "team_users": _FakeCollection([{"id": user_id, "name": "Alice", "email": "alice@example.com", "role_id": "r1"}]),
        "roles": _FakeCollection([{"id": "r1", "name": "Operations"}]),
        "tasks": _FakeCollection(_sample_tasks(user_id)),
    })
    monkeypatch.setattr(team_reports, "db", fake_db)

    res = await team_reports.team_member_report(user_id=user_id, period="monthly", ref=None, user={"id": "admin1", "role": "admin"})
    overdue_ids = {t["id"] for t in res["tasks"]["overdue"]}
    pending_map = {t["id"]: t for t in res["tasks"]["pending"]}

    assert "t_pa" not in overdue_ids
    assert "t_od" in overdue_ids
    assert res["totals"]["tasks_overdue"] == 1
    assert pending_map["t_pa"]["is_overdue"] is False


@pytest.mark.asyncio
async def test_live_dashboard_and_todays_tasks_exclude_pending_approval_from_overdue(monkeypatch):
    user_id = "u1"
    fake_db = _FakeDB({
        "tasks": _FakeCollection(_sample_tasks(user_id)),
    })
    monkeypatch.setattr(live_dashboard, "db", fake_db)
    monkeypatch.setattr(tasks, "db", fake_db)

    async def _noop_filter(docs, _top_ids):
        return docs

    async def _noop_enrich(docs):
        return docs

    async def _fake_aliases(_user):
        return [user_id]

    monkeypatch.setattr(tasks, "_filter_visible_top_or_orphan_subtasks", _noop_filter)
    monkeypatch.setattr(tasks, "_batch_enrich_tasks", _noop_enrich)
    monkeypatch.setattr(tasks, "_user_id_aliases", _fake_aliases)

    dash_block = await live_dashboard._tasks_projects_block()
    today_res = await tasks.list_todays_tasks(user={"id": user_id, "role": "team_user"})

    assert dash_block["overdue"] == 1
    today_overdue_ids = {t["id"] for t in today_res["overdue"]}
    assert "t_pa" not in today_overdue_ids
    assert "t_od" in today_overdue_ids


def test_task_reminder_card_does_not_mark_pending_approval_overdue():
    pa_task = _sample_tasks("u1")[0]
    html = task_reminders._single_task_card(pa_task, "Manager")
    assert "overdue" not in html.lower()
