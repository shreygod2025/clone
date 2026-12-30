"""Unit tests for backend/routes/school_insights.py helpers."""
import os
from unittest.mock import patch

from routes.school_insights import (
    INSIGHTS_PIPELINE_VERSION,
    _detect_search_provider,
    _extract_city_fallback,
    _host_matches_domain,
    _is_fresh_insights,
    _is_spam_host,
    _mentions_different_city,
    _normalize_insights_payload,
    _official_domain_from_inquiry,
)


def test_detect_search_provider_formats():
    with patch.dict(os.environ, {}, clear=False):
        os.environ.pop("SEARCHAPI_API_KEY", None)
        os.environ.pop("searchapi_api_key", None)
        os.environ.pop("SERPER_API_KEY", None)
        os.environ.pop("serper_api_key", None)
        assert _detect_search_provider("AbCdEfGhIjKlMnOpQrStUvWx") == "searchapi"
        assert _detect_search_provider("0123456789abcdef0123456789abcdef01234567") == "serper"
        assert _detect_search_provider("custom-super-key") == "searchapi"


def test_official_domain_and_host_matching():
    inq = {
        "school_name": "Universal Education Group of Schools",
        "email": "usg.principal@universal.edu.in",
    }
    assert _official_domain_from_inquiry(inq) == "universal.edu.in"
    assert _official_domain_from_inquiry({"email": "test@gmail.com", "website": "https://www.dps.edu.in/about"}) == "dps.edu.in"
    assert _official_domain_from_inquiry({"email": "test@gmail.com"}) == ""
    assert _host_matches_domain("https://www.universal.edu.in/about-us", "universal.edu.in")
    assert not _host_matches_domain("https://universalinstitutions.org.in", "universal.edu.in")


def test_spam_hosts_and_city_filtering():
    assert _is_spam_host("https://rocketreach.co/universal-education")
    assert _is_spam_host("https://www.justdial.com/Bangalore/Universal")
    assert _is_spam_host("https://www.edutribe.in/school")
    assert _is_spam_host("https://www.researchgate.net/publication/123")
    assert not _is_spam_host("https://universal.edu.in/about-us")

    assert _mentions_different_city("Universal Education Academy in Bangalore", "Mumbai")
    assert not _mentions_different_city("Universal High School in Mumbai and Thane", "Mumbai")
    assert not _mentions_different_city("Bengaluru campus details", "Bangalore")

    city = _extract_city_fallback(
        {"school_name": "Universal Education Group of Schools"},
        snippets=[
            "[Web: Random Bangalore Institute] Bangalore campus",
            "[Page: Universal Education (https://universal.edu.in)] SVKM owns institutes in Mumbai.",
        ],
        official_domain="universal.edu.in",
    )
    assert city == "Mumbai"


def test_pipeline_version_and_data_quality():
    assert INSIGHTS_PIPELINE_VERSION >= 13
    assert not _is_fresh_insights({"pipeline_version": 12, "search_backend": "live_api"})
    payload = _normalize_insights_payload(
        raw_ai={"school_profile": {"board": "IGCSE"}},
        inquiry={"school_name": "Test School"},
        offerings=[],
        cards=[],
        snippets=["[Page: Test] hello"],
        sources=[],
        field_visits=[],
        detected_site="",
        vendor_hint="",
        model_used="gemini-2.5-flash",
        err_msg="",
        search_backend="live_api",
        search_notice="",
        search_provider="searchapi",
        pages_crawled=3,
        official_domain="universal.edu.in",
        missing_fields=["location", "website"],
        city_inferred=True,
    )
    assert payload["city_inferred"] is True
    assert payload["data_quality"] == {
        "missing_fields": ["location", "website"],
        "snippet_count": 1,
        "pages_crawled": 3,
        "search_provider": "searchapi",
        "official_domain": "universal.edu.in",
    }
    assert "Add city and official website" in payload["notice"]
