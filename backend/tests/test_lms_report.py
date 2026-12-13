"""Unit tests for LMS school reports, 6-month filtering, permission checks, and PDF/CSV exports."""
import os
import sys
import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi import HTTPException  # noqa: E402
from routes import lms_api  # noqa: E402


class TestLmsReportHelpers(unittest.TestCase):
    def test_last_n_months_crosses_year_boundary(self):
        ref = datetime(2026, 2, 15, tzinfo=timezone.utc)
        self.assertEqual(
            lms_api._last_n_months(6, ref_dt=ref),
            ["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"],
        )

    def test_resolve_period_filter_variants(self):
        ref = datetime(2026, 12, 6, tzinfo=timezone.utc)
        p_all = lms_api._resolve_period_filter("all", ref_dt=ref)
        self.assertIsNone(p_all["allowed_months"])
        self.assertEqual(p_all["period_key"], "all")

        p_6m = lms_api._resolve_period_filter("last_6_months", ref_dt=ref)
        self.assertEqual(p_6m["period_key"], "last_6_months")
        self.assertEqual(p_6m["months_count"], 6)
        self.assertEqual(
            p_6m["ordered_months"],
            ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"],
        )

        p_num = lms_api._resolve_period_filter(None, months=6, ref_dt=ref)
        self.assertEqual(p_num["ordered_months"], p_6m["ordered_months"])

        p_single = lms_api._resolve_period_filter("2026-10", ref_dt=ref)
        self.assertEqual(p_single["single_month"], "2026-10")
        self.assertEqual(p_single["allowed_months"], {"2026-10"})

        p_1m = lms_api._resolve_period_filter("last_1_month", ref_dt=ref)
        self.assertEqual(p_1m["single_month"], "2026-12")
        self.assertEqual(p_1m["period_key"], "last_1_month")
        self.assertEqual(p_1m["months_count"], 1)

        p_1m_num = lms_api._resolve_period_filter(None, months=1, ref_dt=ref)
        self.assertEqual(p_1m_num["single_month"], "2026-12")
        self.assertEqual(p_1m_num["ordered_months"], ["2026-12"])

        with self.assertRaises(HTTPException) as ctx:
            lms_api._resolve_period_filter("bad-month", ref_dt=ref)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_safe_pct_and_pdf_text_sanitization(self):
        self.assertEqual(lms_api._safe_pct(85), 85.0)
        self.assertEqual(lms_api._safe_pct(" 92.5% "), 92.5)
        self.assertIsNone(lms_api._safe_pct(""))
        self.assertIsNone(lms_api._safe_pct("N/A"))
        self.assertIsNone(lms_api._safe_pct(None))
        self.assertIsNone(lms_api._safe_pct(True))

        cleaned = lms_api._pdf_text("Hello\x00\x0b <World> &\nLine 2", preserve_newlines=True)
        self.assertNotIn("\x00", cleaned)
        self.assertNotIn("\x0b", cleaned)
        self.assertIn("&lt;World&gt; &amp;<br/>Line 2", cleaned)
        self.assertEqual(lms_api._pdf_text(12345), "12345")

    def test_is_admin_allows_admin_and_super_admin(self):
        self.assertTrue(lms_api._is_admin({"role": "admin"}))
        self.assertTrue(lms_api._is_admin({"role": "super_admin"}))
        self.assertFalse(lms_api._is_admin({"role": "team_member"}))
        self.assertFalse(lms_api._is_admin(None))


class TestLmsSixMonthReportAndExports(unittest.IsolatedAsyncioTestCase):
    async def test_six_month_filter_and_exports(self):
        ref_now = lms_api._last_n_months(6)
        oldest_in_window = ref_now[0]
        latest_in_window = ref_now[-1]
        # Build an out-of-window YYYY-MM strictly before oldest_in_window
        y, m = map(int, oldest_in_window.split("-"))
        out_of_window = f"{y - 1:04d}-{m:02d}"

        sample_report = {
            "summary": {"total_classes": 3, "total_students": 90, "total_teachers": 3, "total_xp": 5000},
            "classes": [
                {"id": "c1", "name": "Grade 6A", "student_count": 30, "total_xp": 2000},
                {"id": "c2", "name": "Grade 7B", "student_count": 30, "total_xp": 1500},
                {"id": "c3", "name": "Empty Old Class", "student_count": 30, "total_xp": 1500},
            ],
            "teachers": [
                {"id": "t1", "name": "Asha"},
                {"id": "t2", "name": "Ravi"},
                {"id": "t3", "name": "Inactive Teacher"},
            ],
        }
        sample_track = [
            {
                "id": "s1",
                "school_id": "lms-1",
                "class_id": "c1",
                "class_name": "Grade 6A",
                "date": f"{latest_in_window}-10T10:00:00Z",
                "topic_name": "Sensors & Loops <Intro>",
                "project_name": "Smart Lamp & Relay",
                "session_type": "lab",
                "percentage": 100,
                "notes": "Great work & high energy",
                "student_engagement": "high",
                "educator_id": "t1",
                "educator_name": "Asha",
                "is_oll_teacher": True,
            },
            {
                "id": "s2",
                "school_id": "lms-1",
                "class_id": "c2",
                "class_name": "Grade 7B",
                "date": f"{oldest_in_window}-05T10:00:00Z",
                "topic_name": "CAD Modeling",
                "percentage": 80,
                "educator_id": "t2",
                "educator_name": "Ravi",
                "is_oll_teacher": False,
            },
            {
                "id": "s_old",
                "school_id": "lms-1",
                "class_id": "c3",
                "class_name": "Empty Old Class",
                "date": f"{out_of_window}-12T10:00:00Z",
                "topic_name": "Old Session",
                "percentage": 50,
                "educator_id": "t3",
                "educator_name": "Inactive Teacher",
            },
        ]

        async def fake_lms_get(path, params=None, client=None):
            if path.endswith("/reports"):
                return sample_report
            if path == "/external/track-sheet":
                return sample_track
            raise AssertionError(f"Unexpected path {path}")

        school = {"id": "crm-1", "school_name": "St. Xavier's & Co.", "lms_school_id": "lms-1"}
        with patch.object(lms_api, "_lms_get", new=AsyncMock(side_effect=fake_lms_get)):
            built = await lms_api._build_school_lms_report(school, month=None, class_id=None, months=6)

        self.assertTrue(built["linked"])
        self.assertEqual(built["filters"]["selected_period"], "last_6_months")
        self.assertEqual(built["meta"]["total_sessions"], 2)
        self.assertEqual(built["summary"]["total_classes"], 2)
        self.assertEqual(built["summary"]["total_teachers"], 2)
        self.assertEqual(built["summary"]["avg_completion"], 90.0)
        self.assertEqual(len(built["monthly_breakdown"]), 6)

        csv_text = lms_api._build_lms_report_csv(built)
        self.assertIn("Sensors & Loops <Intro>", csv_text)
        self.assertNotIn("Old Session", csv_text)
        self.assertIn("Month-by-Month Breakdown", csv_text)

        pdf_bytes = lms_api._build_lms_report_pdf(built)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertGreater(len(pdf_bytes), 1000)

    async def test_fallback_payload_formats_and_school_name_match(self):
        sample_report = {
            "summary": {"total_classes": 1, "total_students": 25, "total_teachers": 1, "total_sessions": 1},
            "classes": [{"id": "c1", "name": "Grade 8", "student_count": 25, "total_xp": 400}],
            "teachers": [{"id": "t1", "name": "Meera"}],
        }

        async def fake_lms_get(path, params=None, client=None):
            if path.endswith("/reports"):
                return sample_report
            if path == "/external/track-sheet":
                if params and params.get("school_id"):
                    return {"items": []}
                return {
                    "items": [
                        {
                            "id": "s-vv-1",
                            "school_id": "other-id",
                            "school_name": "Vasant Vihar High School",
                            "class_id": "c1",
                            "class_name": "Grade 8",
                            "session_date": "14-11-2026",
                            "topic": "Robotics Intro",
                            "percentage": 95,
                            "educator_id": "t1",
                            "educator_name": "Meera",
                        }
                    ]
                }
            raise AssertionError(f"Unexpected path {path}")

        school = {"id": "crm-vv", "school_name": "Vasant Vihar High School", "lms_school_id": "lms-vv"}
        with patch.object(lms_api, "_lms_get", new=AsyncMock(side_effect=fake_lms_get)):
            built = await lms_api._build_school_lms_report(school, month=None, class_id=None)

        self.assertEqual(built["meta"]["total_sessions"], 1)
        self.assertEqual(built["summary"]["total_sessions"], 1)
        self.assertEqual(built["filters"]["available_months"], ["2026-11"])
        self.assertEqual(built["classes"][0]["session_count"], 1)
        self.assertEqual(built["classes"][0]["sessions"][0]["topic"], "Robotics Intro")

    async def test_one_month_and_six_month_dirty_data_resilience(self):
        current_ym = lms_api._last_n_months(1)[0]
        y, m = map(int, current_ym.split("-"))

        async def fake_lms_get(path, params=None, client=None):
            if path.endswith("/reports"):
                raise HTTPException(status_code=404, detail="Not found")
            if path == "/external/track-sheet":
                # Simulate upstream month regex returning empty for DD-MM-YYYY dates
                if params and params.get("month"):
                    return []
                return [
                    {
                        "id": "s-dirty-1",
                        "school_id": "lms-dirty",
                        "class_id": "c1",
                        "class_name": "Grade 5",
                        "date": f"05-{m:02d}-{y:04d}",
                        "topic_name": 404,  # non-string topic
                        "percentage": "",   # blank string from LMS CSV/track-sheet
                        "notes": "Feedback\x00with control\x07chars & https://example.com/" + ("a" * 80),
                        "educator_name": "Kiran",
                    },
                    {
                        "id": "s-dirty-2",
                        "school_id": "lms-dirty",
                        "class_id": "c1",
                        "class_name": "Grade 5",
                        "date": f"{current_ym}-08T10:00:00Z",
                        "topic_name": "Motors & Gears",
                        "percentage": "80%",
                        "educator_name": "Kiran",
                    },
                    {
                        "id": "s-dirty-3",
                        "school_id": "lms-dirty",
                        "class_id": "c1",
                        "class_name": "Grade 5",
                        "date": f"{current_ym}-09",
                        "topic_name": "Draft",
                        "percentage": "N/A",
                        "educator_name": "Kiran",
                    },
                ]
            raise AssertionError(f"Unexpected path {path}")

        school = {"id": "crm-dirty", "school_name": "Oakridge & Co.", "lms_school_id": "lms-dirty"}
        with patch.object(lms_api, "_lms_get", new=AsyncMock(side_effect=fake_lms_get)):
            built_1m = await lms_api._build_school_lms_report(school, month=None, class_id=None, months=1)
            built_6m = await lms_api._build_school_lms_report(school, month="last_6_months", class_id=None)

        self.assertEqual(built_1m["meta"]["total_sessions"], 3)
        self.assertEqual(built_1m["summary"]["avg_completion"], 80.0)
        self.assertEqual(built_6m["meta"]["total_sessions"], 3)
        self.assertEqual(built_6m["summary"]["avg_completion"], 80.0)

        csv_1m = lms_api._build_lms_report_csv(built_1m)
        self.assertIn("Motors & Gears", csv_1m)

        csv_6m = lms_api._build_lms_report_csv(built_6m)
        self.assertIn("Month-by-Month Breakdown", csv_6m)

    async def test_one_month_tolerates_unfiltered_fallback_failure(self):
        current_ym = lms_api._last_n_months(1)[0]

        async def fake_lms_get(path, params=None, client=None):
            if path.endswith("/reports"):
                return {"summary": {"total_classes": 1, "total_students": 20, "total_teachers": 1}, "classes": [], "teachers": []}
            if path == "/external/track-sheet":
                if params and params.get("month"):
                    return [{"id": "s1", "school_id": "lms-2", "class_id": "c1", "class_name": "G6", "date": f"{current_ym}-04", "topic_name": "AI", "percentage": "100%"}]
                raise HTTPException(status_code=504, detail="LMS server timed out")
            raise AssertionError(f"Unexpected path {path}")

        school = {"id": "crm-2", "school_name": "Beta School", "lms_school_id": "lms-2"}
        with patch.object(lms_api, "_lms_get", new=AsyncMock(side_effect=fake_lms_get)):
            built = await lms_api._build_school_lms_report(school, month="last_1_month", class_id=None)

        self.assertEqual(built["meta"]["total_sessions"], 1)
        self.assertEqual(built["summary"]["avg_completion"], 100.0)


if __name__ == "__main__":
    unittest.main()
