"""
Unit tests for OLL-branded School Outreach Sequence rendering and timeline gating.
"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.school_outreach_sequence import (  # noqa: E402
    OUTREACH_SEQUENCE,
    get_due_outreach_step,
    render_outreach_email,
)


def test_all_eight_steps_render_oll_branded_html_and_escape_names():
    lead = {
        "principal_name": "Dr. Asha <Mehta>",
        "school_name": "Sunrise & Co School",
        "email": "asha@sunrise.edu.in",
    }

    for cfg in OUTREACH_SEQUENCE:
        rendered = render_outreach_email(cfg["step"], lead)
        html_out = rendered["html_body"]
        text_out = rendered["text_body"]

        assert "Dr. Asha <Mehta>" in text_out
        assert "Dr. Asha &lt;Mehta&gt;" in html_out
        assert "<Mehta>" not in html_out
        assert "#1E3A5F" in html_out
        assert "#D63031" in html_out
        assert "oll.co/future-skills" in html_out
        assert "+91 9920188188" in html_out

        if cfg["key"].startswith("email_"):
            assert "SHARK TANK INDIA" in html_out
            assert "&#10003;" in html_out
        else:
            assert "Future Skills &middot; Grades 1&ndash;8" in html_out


def test_blank_lead_falls_back_to_leader_and_your_school():
    rendered = render_outreach_email(8, {"email": "office@school.org"})
    assert "Dear Leader," in rendered["text_body"]
    assert "upgrading your school's Computer Education" in rendered["text_body"]


def test_get_due_outreach_step_progresses_across_day_offsets():
    enrolled = datetime(2026, 12, 1, 4, 30, tzinfo=timezone.utc)
    lead = {
        "id": "lead-1",
        "status": "new",
        "email": "principal@school.in",
        "outreach_sequence": {
            "status": "active",
            "enrolled_at": enrolled.isoformat(),
            "sent_steps": [1],
        },
    }

    assert get_due_outreach_step(lead, now=enrolled + timedelta(days=2)) is None
    assert get_due_outreach_step(lead, now=enrolled + timedelta(days=3)) == 2

    lead["outreach_sequence"]["status"] = "replied"
    assert get_due_outreach_step(lead, now=enrolled + timedelta(days=10)) is None
