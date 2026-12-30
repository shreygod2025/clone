"""Verification script for School CRM AI Insights pipeline (read-only, does NOT write to MongoDB)."""
import asyncio
import json
import logging
import sys
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

load_dotenv(BACKEND_DIR / ".env")

from routes.school_insights import InsightsGenerateBody, _run_insights_pipeline  # noqa: E402
from routes.shared import db  # noqa: E402

INQUIRY_ID = "b1fcfeb3-49bd-4d2e-96a3-e62dc7680edc"


def _snippet_host(snippet: str) -> str:
    m = None
    import re
    m = re.search(r"https?://[^\s)\]>]+", snippet)
    if m:
        return urlparse(m.group(0)).netloc or "(unknown)"
    return "(summary/no-url)"


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    inquiry = await db.school_inquiries.find_one({"id": INQUIRY_ID}, {"_id": 0})
    if not inquiry:
        print(f"Inquiry {INQUIRY_ID} not found in MongoDB")
        return

    debug_out = {}
    insights, _ = await _run_insights_pipeline(
        inquiry,
        InsightsGenerateBody(force_refresh=True, use_web_search=True),
        debug_out=debug_out,
    )

    search_meta = debug_out.get("search_meta") or {}
    crawl_stats = debug_out.get("crawl_stats") or {}
    snippets = debug_out.get("snippets") or []

    print("\n=== VERIFICATION SUMMARY ===")
    print("Inquiry:", inquiry.get("school_name"), "| ID:", INQUIRY_ID)
    print("Official domain:", debug_out.get("official_domain"))
    print("Search provider used:", search_meta.get("provider"))
    print("Search calls made:", search_meta.get("calls"))
    print("Search HTTP 4xx:", search_meta.get("http_4xx"))
    print("Snippet count:", len(snippets))
    print("Snippet hosts:")
    for idx, s in enumerate(snippets, 1):
        print(f"  {idx:02d}. {_snippet_host(s)} | {s[:90].replace(chr(10), ' ')}")
    print("Pages crawled by domain:", crawl_stats.get("pages_by_domain"))
    print("Total pages crawled:", crawl_stats.get("pages_crawled"))
    print("Inferred city:", debug_out.get("inferred_city"), "| city_inferred:", insights.get("city_inferred"))
    print("Data quality:", json.dumps(insights.get("data_quality"), ensure_ascii=False))
    print("Notice:", insights.get("notice"))
    sp = insights.get("school_profile") or {}
    print(
        "School profile:",
        json.dumps(
            {
                "website": sp.get("website"),
                "board": sp.get("board"),
                "student_count": sp.get("student_count"),
                "address": sp.get("address"),
            },
            ensure_ascii=False,
        ),
    )
    kp = insights.get("key_people") or {}
    print("Key people counts:", {k: len(v or []) for k, v in kp.items()})


if __name__ == "__main__":
    asyncio.run(main())
