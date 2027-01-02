"""Regression: AI Chat can now CRUD tasks + projects in My Space.

Covers:
- create_task with fuzzy assignee-name resolution → correct assigned_to
- update_task by title match (no id) → status change flows through
- assign_task by name → assigned_to updated + WhatsApp fired
- remind_task → notification + WhatsApp fired
- delete_task → row removed
- create_project + update_project + delete_project (with task detach)

All notifications are stubbed so the test doesn't need AiSensy access.
"""
import pytest


@pytest.mark.asyncio
async def test_ai_chat_tasks_projects_crud(monkeypatch):
    pytest.importorskip("mongomock_motor")
    from mongomock_motor import AsyncMongoMockClient
    client = AsyncMongoMockClient()
    fake_db = client["testdb"]

    from routes import ai_chat as chat_mod

    # Point the module at our in-memory DB
    monkeypatch.setattr(chat_mod, "db", fake_db)

    # Also stub the WhatsApp + inapp helpers so we don't hit external services
    calls = {"wa": [], "notif": []}

    async def _fake_wa(task, template_key, assigner_id):
        calls["wa"].append({"template": template_key, "assignee": task.get("assigned_to"),
                            "task_id": task.get("id")})

    async def _fake_notif(user_id, type_, title, message="", task_id=None, actor_id=None, cta_path=None):
        calls["notif"].append({"user": user_id, "type": type_, "title": title})

    import importlib, sys
    tasks_mod = importlib.import_module("routes.tasks")
    monkeypatch.setattr(tasks_mod, "_notify_task_whatsapp", _fake_wa)
    inapp_mod = importlib.import_module("routes.inapp_notifications")
    monkeypatch.setattr(inapp_mod, "create_notification", _fake_notif)

    # Seed team members: admin (uid), Priya, Rahul
    admin = {"id": "u-admin", "name": "Admin", "email": "admin@oll.co", "role": "super_admin"}
    priya = {"id": "u-priya", "name": "Priya Sharma", "email": "priya@oll.co",
             "phone": "9111111111", "role": "manager", "is_active": True}
    rahul = {"id": "u-rahul", "name": "Rahul Verma", "email": "rahul@oll.co",
             "phone": "9222222222", "role": "team_member", "is_active": True}
    await fake_db.admins.insert_one(admin)
    await fake_db.team_users.insert_many([priya, rahul])

    user = admin
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat()

    def log(desc):
        return {"description": desc}

    # ── 1) create_task with fuzzy assignee name ───────────────
    r = await chat_mod._execute_tasks_projects(
        {"type": "create_task", "title": "Ship the demo deck",
         "assigned_to_name": "Priya", "priority": "high",
         "due_date": "2026-03-01"},
        user, log, now,
    )
    assert r and r["status"] == "success"
    tid = r["task_id"]
    task = await fake_db.tasks.find_one({"id": tid}, {"_id": 0})
    assert task["assigned_to"] == "u-priya"
    assert task["priority"] == "high"
    assert task["code"].startswith("TASK-")
    # WhatsApp fired for assignment
    assert any(c["template"] == "task_assigned" and c["assignee"] == "u-priya" for c in calls["wa"])

    # ── 2) update_task by title (no id) → status = in_progress ─
    r = await chat_mod._execute_tasks_projects(
        {"type": "update_task", "task_title": "Ship the demo",
         "fields": {"status": "in_progress"}},
        user, log, now,
    )
    assert r and r["status"] == "success" and r["task_id"] == tid
    assert (await fake_db.tasks.find_one({"id": tid}))["status"] == "in_progress"

    # ── 3) assign_task by name → Rahul; WhatsApp reassigned ───
    r = await chat_mod._execute_tasks_projects(
        {"type": "assign_task", "task_id": tid, "assigned_to_name": "Rahul"},
        user, log, now,
    )
    assert r["status"] == "success"
    assert (await fake_db.tasks.find_one({"id": tid}))["assigned_to"] == "u-rahul"
    assert any(c["template"] == "task_reassigned" and c["assignee"] == "u-rahul"
               for c in calls["wa"])

    # ── 4) remind_task → WA + in-app notif ────────────────────
    r = await chat_mod._execute_tasks_projects(
        {"type": "remind_task", "task_id": tid, "reminder_text": "Due today"},
        user, log, now,
    )
    assert r["status"] == "success"
    assert any(c["title"].startswith("Reminder") for c in calls["notif"])

    # ── 5) delete_task ────────────────────────────────────────
    r = await chat_mod._execute_tasks_projects(
        {"type": "delete_task", "task_id": tid}, user, log, now
    )
    assert r["status"] == "success"
    assert await fake_db.tasks.count_documents({"id": tid}) == 0

    # ── 6) create_project + update_project (status) + delete_project ──
    r = await chat_mod._execute_tasks_projects(
        {"type": "create_project", "name": "Website Revamp",
         "member_names": ["Priya", "Rahul"]},
        user, log, now,
    )
    assert r["status"] == "success"
    pid = r["project_id"]
    proj = await fake_db.projects.find_one({"id": pid}, {"_id": 0})
    assert proj["name"] == "Website Revamp"
    assert set(proj["member_ids"]) == {"u-priya", "u-rahul"}

    r = await chat_mod._execute_tasks_projects(
        {"type": "update_project", "project_id": pid,
         "fields": {"status": "on_hold"}},
        user, log, now,
    )
    assert r["status"] == "success"
    assert (await fake_db.projects.find_one({"id": pid}))["status"] == "on_hold"

    # Non-admin cannot update or delete another person's project
    r_denied_upd = await chat_mod._execute_tasks_projects(
        {"type": "update_project", "project_id": pid, "fields": {"status": "active"}},
        rahul, log, now,
    )
    assert r_denied_upd["status"] == "error" and r_denied_upd["detail"] == "Access denied."
    r_denied_del = await chat_mod._execute_tasks_projects(
        {"type": "delete_project", "project_id": pid},
        rahul, log, now,
    )
    assert r_denied_del["status"] == "error" and r_denied_del["detail"] == "Access denied."

    # Attach a task manually then delete project → task should be detached
    await fake_db.tasks.insert_one({"id": "t-inside", "title": "Fix hero",
                                    "project_id": pid, "assigned_to": "u-priya",
                                    "status": "pending"})
    r = await chat_mod._execute_tasks_projects(
        {"type": "delete_project", "project_name": "Website Revamp"},
        user, log, now,
    )
    assert r["status"] == "success"
    assert await fake_db.projects.count_documents({"id": pid}) == 0
    # Task still exists but detached
    inside = await fake_db.tasks.find_one({"id": "t-inside"}, {"_id": 0})
    assert inside is not None
    assert inside["project_id"] is None


@pytest.mark.asyncio
async def test_ai_chat_specific_person_projects_and_rbac(monkeypatch):
    pytest.importorskip("mongomock_motor")
    from mongomock_motor import AsyncMongoMockClient
    client = AsyncMongoMockClient()
    fake_db = client["testdb_projects_ctx"]

    from routes import ai_chat as chat_mod
    from routes import shared as shared_mod

    monkeypatch.setattr(chat_mod, "db", fake_db)
    monkeypatch.setattr(shared_mod, "db", fake_db)

    admin = {"id": "u-admin", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
    priya = {"id": "u-priya", "name": "Priya Sharma", "email": "priya@oll.co",
             "role": "manager", "is_active": True}
    rahul = {"id": "u-rahul", "name": "Rahul Verma", "email": "rahul@oll.co",
             "role": "team_member", "is_active": True}
    await fake_db.admins.insert_one(admin)
    await fake_db.team_users.insert_many([priya, rahul])

    # Create Priya's older projects (older than 20 other projects so naive limit misses them)
    await fake_db.projects.insert_many([
        {
            "id": "p-priya-lead",
            "name": "Priya Curriculum Rollout",
            "status": "active",
            "lead_id": "u-priya",
            "member_ids": [],
            "created_by": "u-admin",
            "created_at": "2026-01-01T00:00:00+00:00",
        },
        {
            "id": "p-shared",
            "name": "Shared Robotics Drive",
            "status": "active",
            "lead_id": "u-priya",
            "member_ids": ["u-rahul"],
            "created_by": "u-admin",
            "created_at": "2026-01-02T00:00:00+00:00",
        },
        {
            "id": "p-rahul-only",
            "name": "Rahul Field Tracker",
            "status": "active",
            "lead_id": "u-rahul",
            "member_ids": [],
            "created_by": "u-rahul",
            "created_at": "2026-01-03T00:00:00+00:00",
        },
    ])
    # Add 22 unrelated admin projects with newer timestamps
    await fake_db.projects.insert_many([
        {
            "id": f"p-other-{i}",
            "name": f"Unrelated Initiative {i}",
            "status": "active",
            "lead_id": "u-admin",
            "member_ids": [],
            "created_by": "u-admin",
            "created_at": f"2026-02-{i + 1:02d}T00:00:00+00:00",
        }
        for i in range(22)
    ])

    # 1) Admin asks for Priya's projects even after a previous turn about Rahul:
    #    should show ONLY Priya's projects with Lead/Members metadata, NOT Rahul's or Unrelated Initiative 0..21
    ctx = await chat_mod._tasks_projects_context(
        admin,
        query_hint="Show me Rahul's project Show me Priya's projects",
        current_query="Show me Priya's projects",
    )
    assert "## Projects for Priya Sharma (2 found in your authorized scope)" in ctx
    assert "Priya Curriculum Rollout" in ctx
    assert "Shared Robotics Drive" in ctx
    assert "Lead:Priya Sharma" in ctx
    assert "Members:Rahul Verma" in ctx
    assert "Rahul Field Tracker" not in ctx
    assert "Unrelated Initiative" not in ctx

    # 2) Non-admin (Rahul) asks for "all projects": sees only projects he is on
    ctx_rahul_all = await chat_mod._tasks_projects_context(
        rahul,
        query_hint="Show me all projects",
        current_query="Show me all projects",
    )
    assert "Shared Robotics Drive" in ctx_rahul_all
    assert "Rahul Field Tracker" in ctx_rahul_all
    assert "Priya Curriculum Rollout" not in ctx_rahul_all
    assert "Unrelated Initiative" not in ctx_rahul_all

    # 3) Non-admin (Rahul) asks for Priya's projects: only gets the shared one, never Priya's private project
    ctx_rahul_priya = await chat_mod._tasks_projects_context(
        rahul,
        query_hint="Show me Priya's projects",
        current_query="Show me Priya's projects",
    )
    assert "## Projects for Priya Sharma (1 found in your authorized scope)" in ctx_rahul_priya
    assert "Shared Robotics Drive" in ctx_rahul_priya
    assert "Priya Curriculum Rollout" not in ctx_rahul_priya

    # 4) Non-admin with zero shared projects gets 0 found + access note
    neha = {"id": "u-neha", "name": "Neha Kapoor", "email": "neha@oll.co",
            "role": "team_member", "is_active": True}
    await fake_db.team_users.insert_one(neha)
    ctx_neha = await chat_mod._tasks_projects_context(
        neha,
        query_hint="Show me Priya's projects",
        current_query="Show me Priya's projects",
    )
    assert "## Projects for Priya Sharma (0 found in your authorized scope)" in ctx_neha
    assert "Access note:" in ctx_neha
    assert "Priya Curriculum Rollout" not in ctx_neha


@pytest.mark.asyncio
async def test_ai_chat_tasks_due_today_not_crowded_out(monkeypatch):
    pytest.importorskip("mongomock_motor")
    from datetime import datetime, timedelta, timezone
    from mongomock_motor import AsyncMongoMockClient

    client = AsyncMongoMockClient()
    fake_db = client["testdb_due_today"]

    from routes import ai_chat as chat_mod
    from routes import shared as shared_mod

    monkeypatch.setattr(chat_mod, "db", fake_db)
    monkeypatch.setattr(shared_mod, "db", fake_db)

    ist = timezone(timedelta(hours=5, minutes=30))
    today_str = datetime.now(ist).strftime("%Y-%m-%d")
    yesterday_str = (datetime.now(ist).date() - timedelta(days=1)).isoformat()

    admin = {"id": "u-admin", "name": "Admin", "email": "admin@oll.co", "role": "admin"}
    priya = {"id": "u-priya", "name": "Priya Sharma", "email": "priya@oll.co",
             "role": "manager", "is_active": True}
    rahul = {"id": "u-rahul", "name": "Rahul Verma", "email": "rahul@oll.co",
             "role": "team_member", "is_active": True}
    await fake_db.admins.insert_one(admin)
    await fake_db.team_users.insert_many([priya, rahul])

    # Seed 20 undated/overdue tasks that previously filled sort("due_date", 1).limit(15)
    noise_tasks = [
        {"id": f"t-null-{i}", "title": f"Undated backlog {i}", "status": "pending",
         "assigned_to": "u-rahul", "due_date": None, "created_at": f"2026-01-{i+1:02d}T00:00:00Z"}
        for i in range(10)
    ] + [
        {"id": f"t-old-{i}", "title": f"Old overdue {i}", "status": "in_progress",
         "assigned_to": "u-priya", "due_date": yesterday_str, "created_at": "2026-01-11T00:00:00Z"}
        for i in range(10)
    ]
    due_today_tasks = [
        {"id": "t-today-admin", "title": "Review quarterly budget", "status": "pending",
         "priority": "high", "assigned_to": "u-admin", "due_date": today_str},
        {"id": "t-today-priya", "title": "Call DPS Principal", "status": "in_progress",
         "priority": "medium", "assigned_to": "u-priya", "due_date": f"{today_str}T16:00:00+05:30"},
        {"id": "t-today-done", "title": "Already finished today", "status": "completed",
         "priority": "low", "assigned_to": "u-admin", "due_date": today_str},
        {"id": "t-comment-doc", "title": "Milestone/comment noise", "status": "pending",
         "assigned_to": "u-admin", "due_date": today_str, "_source_collection": "task_comments"},
    ]
    await fake_db.tasks.insert_many(noise_tasks + due_today_tasks)

    # 1) General query: "What tasks are due today?" finds ALL open tasks due today (excluding completed & task_comments)
    ctx_all = await chat_mod._tasks_projects_context(
        admin,
        query_hint="What tasks are due today?",
        current_query="What tasks are due today?",
    )
    assert f"## Tasks Due Today ({today_str} IST: 2 of 2 open)" in ctx_all
    assert "Review quarterly budget" in ctx_all
    assert "Call DPS Principal" in ctx_all
    assert "DUE TODAY" in ctx_all
    assert "Already finished today" not in ctx_all
    assert "Milestone/comment noise" not in ctx_all

    # 2) Admin asks for own tasks due today: "What are my tasks due today?"
    ctx_my = await chat_mod._tasks_projects_context(
        admin,
        query_hint="What are my tasks due today?",
        current_query="What are my tasks due today?",
    )
    assert f"## Tasks Due Today for Admin ({today_str} IST: 1 of 1 open)" in ctx_my
    assert "Review quarterly budget" in ctx_my
    # Only Admin's due-today task appears in the Tasks Due Today section
    due_section = ctx_my.split("## Tasks Due Today for Admin")[1].split("## Open tasks")[0]
    assert "Call DPS Principal" not in due_section

    # 3) Admin asks for Priya's tasks due today
    ctx_priya = await chat_mod._tasks_projects_context(
        admin,
        query_hint="Show Priya's tasks due today",
        current_query="Show Priya's tasks due today",
    )
    assert f"## Tasks Due Today for Priya Sharma ({today_str} IST: 1 of 1 open)" in ctx_priya
    assert "Call DPS Principal" in ctx_priya
