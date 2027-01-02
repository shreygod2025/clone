"""Regression tests for meeting link generation and legacy meet.jit.si normalization."""
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes.educators import EducatorApplication
from routes.shared import JITSI_BASE_URL, generate_jitsi_room_link, generate_meeting_link, normalize_meeting_link


def test_generate_and_normalize_meeting_links():
    generated = generate_meeting_link("app-1234567890")
    assert generated == f"{JITSI_BASE_URL}/OLLDemo1234567890"
    assert "meet.jit.si" not in generated

    room_url = generate_jitsi_room_link("oll-batch1-student2")
    assert room_url == f"{JITSI_BASE_URL}/oll-batch1-student2"

    assert normalize_meeting_link("https://meet.jit.si/OLLDemo9999#config.enableLobby=true") == (
        f"{JITSI_BASE_URL}/OLLDemo9999#config.enableLobby=true"
    )
    assert normalize_meeting_link("https://meet.google.com/xyz-abcd-efg") == "https://meet.google.com/xyz-abcd-efg"
    assert normalize_meeting_link("") == ""


def test_educator_application_model_rewrites_legacy_jitsi_link():
    app = EducatorApplication(
        id="edu-1",
        name="Test Educator",
        email="edu@example.com",
        phone="9876543210",
        skills=["Robotics"],
        meeting_link="https://meet.jit.si/OLLDemo1234567890",
    )
    assert app.meeting_link == f"{JITSI_BASE_URL}/OLLDemo1234567890"
