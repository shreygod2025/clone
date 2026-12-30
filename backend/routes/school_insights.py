"""
School CRM AI Insights — Public Web Discovery + Website/Disclosure Scraping +
Internal CRM/Field Notes + Vendor Battlecards + OLL Portfolio Recommendation.

Uses ONLY `GEMINI_API_KEY` (completely isolated from GROQ_API_KEY used by AI Chat,
FAQ Chat, Gmail Bot, and Email Drafting) with permanent MongoDB caching and
keyword-pruned Python scraping (~1.5k–2k input tokens per school) so free-tier
quotas are preserved.
"""
from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import re
import time
import uuid
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import unquote, urldefrag, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .misc import get_school_offerings
from .shared import can_access_school, db, get_current_user, has_school_permission

logger = logging.getLogger("school_insights")

router = APIRouter()

GEMINI_MODELS = ("gemini-2.5-flash", "gemini-3-flash-preview")
_FREE_EMAIL_DOMAINS = {
    "gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com",
    "live.com", "icloud.com", "rediffmail.com", "protonmail.com", "aol.com",
    "oll.co", "school.oll", "example.com",
}
_HIGH_VALUE_LINK_KEYWORDS = (
    "about", "management", "trust", "trustee", "chairman", "founder", "director",
    "principal", "faculty", "staff", "teacher", "coordinator", "team", "leadership",
    "disclosure", "mandatory", "cbse", "icse", "affiliation", "academics",
    "facility", "facilities", "lab", "robotics", "stem", "innovation", "ai",
    "contact", "history", "heritage", "profile",
)
_TEXT_PRIORITY_KEYWORDS = (
    "trust", "trustee", "chairman", "president", "secretary", "director", "founder",
    "principal", "vice principal", "coordinator", "headmistress", "computer", "ict",
    "teacher", "faculty", "cbse", "icse", "igcse", "ib", "state board", "affiliation",
    "udise", "saras", "managing", "society", "operational", "fee", "monthly", "grades",
    "student", "strength", "enrollment", "enrolment", "established", "founded",
    "address", "pincode", "pin code", "email", "phone", "mobile",
    "robotics", "tinkering", "atal", "coding", "artificial intelligence", "lab", "stem",
    "avishkaar", "stempedia", "tinkerly", "kips", "next education", "oxford", "pearson",
)

# If Google Search Grounding returns 429 on free tier, skip retrying it for 30 min
_SEARCH_GROUNDING_COOLDOWN_UNTIL: float = 0.0
_CACHE_COOLDOWN_SEC = 60  # guard rapid accidental double-clicks on Refresh


DEFAULT_VENDOR_BATTLECARDS: List[Dict[str, Any]] = [
    {
        "id": "vc-avishkaar",
        "vendor_name": "Avishkaar",
        "aliases": ["avishkaar", "avishkar"],
        "category": "Robotics & ATL Hardware",
        "weaknesses": [
            "Primarily hardware/kit-centric with limited grade-wise NEP textbook & workbook alignment",
            "Minimal ongoing classroom mentor handholding once lab hardware is delivered",
            "Higher upfront lab capex compared to modular curriculum + kit models",
        ],
        "oll_counter_pitch": (
            "OLL delivers structured grade-wise books, NEP-aligned Robotics + AI + Coding curriculum, "
            "dedicated teacher training/trainer deployment, and an annual IIT Bombay Techfest national competition pathway."
        ),
    },
    {
        "id": "vc-stempedia",
        "vendor_name": "STEMpedia / Quarky",
        "aliases": ["stempedia", "quarky", "pictoblox"],
        "category": "AI & Robotics Kits",
        "weaknesses": [
            "Heavy per-kit/hardware dependency increases per-student cost",
            "Lacks Financial Literacy, Entrepreneurship, and ICSE Group 3 board exam alignment",
            "Less localized on-ground RM and school event showcase support",
        ],
        "oll_counter_pitch": (
            "OLL combines Robotics & Agentic AI with ICSE Group 3 readiness, school exhibitions, "
            "and flexible lab-kit ratio models that keep parent/school fees affordable."
        ),
    },
    {
        "id": "vc-tinkerly",
        "vendor_name": "Tinkerly",
        "aliases": ["tinkerly", "elation"],
        "category": "STEM Kits & Online",
        "weaknesses": [
            "Online/recorded video dependency rather than in-school integration",
            "Limited custom school branding and offline exhibition/competition execution",
        ],
        "oll_counter_pitch": (
            "OLL integrates directly into the school timetable with physical books, kits, trained faculty, "
            "and parent-facing showcase events hosted inside the school."
        ),
    },
    {
        "id": "vc-atl-generic",
        "vendor_name": "Atal Tinkering Lab (ATL) / Generic Hardware Vendor",
        "aliases": ["atal tinkering", "atl lab", "niti aayog", "tinkering lab", "generic vendor"],
        "category": "ATL Lab Setup",
        "weaknesses": [
            "Many ATL labs go under-utilized after initial setup due to lack of weekly lesson plans",
            "No grade-wise student books or structured assessment/parent progress reporting",
            "Computer teachers often feel overburdened without dedicated curriculum support",
        ],
        "oll_counter_pitch": (
            "We activate your existing or new lab with a year-round NEP timetable, grade-wise student books, "
            "and teacher/trainer support so parents visibly see outcomes every term."
        ),
    },
    {
        "id": "vc-book-publishers",
        "vendor_name": "Traditional Computer Book Publishers (Kips / Next Education / Oxford / Orange / Pearson)",
        "aliases": ["kips", "next education", "oxford", "orange education", "pearson", "pm publishers", "cyber beans"],
        "category": "Computer / CS Textbooks",
        "weaknesses": [
            "Purely theoretical textbooks with zero hands-on robotics kits or hardware exposure",
            "Outdated AI/coding chapters without real Agentic AI or Vibe Coding project work",
            "Zero faculty training, parent exhibition, or national competition certification",
        ],
        "oll_counter_pitch": (
            "Upgrade textbook-only computer periods into practical Robotics, AI & Coding labs with "
            "take-home/lab kits, trained educators, and IIT Techfest / skill olympiad visibility."
        ),
    },
    {
        "id": "vc-local-robotics",
        "vendor_name": "Local / Freelance Robotics Vendors (RoboGyan / RoboChamps / Others)",
        "aliases": ["robogyan", "robochamps", "robo", "tinkering vendor", "robotics club"],
        "category": "Local Robotics Club",
        "weaknesses": [
            "Often run as optional after-school clubs reaching <10% of students instead of full curriculum",
            "Inconsistent trainer continuity and lack of standardized grade 1–10 books/LMS",
            "No national academic credibility like IIT Bombay Techfest partnerships",
        ],
        "oll_counter_pitch": (
            "OLL replaces ad-hoc club vendors with an institutional partner offering standardized books, "
            "LMS tracking, teacher continuity, and national-level Robotics & Entrepreneurship showcases."
        ),
    },
]


class InsightsGenerateBody(BaseModel):
    website: Optional[str] = Field(default="", max_length=300)
    existing_vendor_hint: Optional[str] = Field(default="", max_length=200)
    force_refresh: bool = False
    use_web_search: bool = True


class VendorBattlecardCreate(BaseModel):
    vendor_name: str = Field(..., min_length=1, max_length=120)
    aliases: List[str] = Field(default_factory=list)
    category: str = Field(default="STEM / Robotics Vendor", max_length=100)
    weaknesses: List[str] = Field(default_factory=list)
    oll_counter_pitch: str = Field(default="", max_length=800)


def _sanitize_key_val(raw: str, var_name: str) -> str:
    v = (raw or "").strip().strip('"').strip("'")
    for prefix in (f"{var_name}=", "SERPER_API_KEY=", "SUPER_API_KEY=", "Bearer "):
        if v.startswith(prefix):
            v = v[len(prefix):].strip().strip('"').strip("'")
    return v


def _read_env_key(var_name: str) -> str:
    val = _sanitize_key_val(os.environ.get(var_name) or "", var_name)
    if val:
        return val
    try:
        from dotenv import dotenv_values
        root_dir = Path(__file__).resolve().parent.parent
        for env_path in (root_dir / ".env", root_dir.parent / ".env", Path("/etc/secrets/.env")):
            if env_path.exists():
                val = _sanitize_key_val(dotenv_values(env_path).get(var_name) or "", var_name)
                if val:
                    os.environ[var_name] = val
                    return val
    except Exception:
        pass
    return ""


def _get_gemini_api_key() -> str:
    return _read_env_key("GEMINI_API_KEY")


_DETECTED_SEARCH_PROVIDER_CACHE: Dict[str, str] = {}


def _get_serper_api_key() -> str:
    for name in (
        "SERPER_API_KEY", "SEARCHAPI_API_KEY", "SERP_API_KEY", "SUPER_API_KEY",
        "serper_api_key", "searchapi_api_key", "serp_api_key", "super_api_key",
    ):
        val = _read_env_key(name)
        if val:
            return val
    return ""


def _detect_search_provider(key: str) -> str:
    """Detect whether the configured web-search key belongs to SearchAPI.io or Serper."""
    k = (key or "").strip()
    if not k:
        return "fallback"
    cached = _DETECTED_SEARCH_PROVIDER_CACHE.get(k[-12:])
    if cached:
        return cached
    if _read_env_key("SEARCHAPI_API_KEY") or _read_env_key("searchapi_api_key"):
        return "searchapi"
    if len(k) == 24 and k.isalnum():
        return "searchapi"
    if _read_env_key("SERPER_API_KEY") or _read_env_key("serper_api_key"):
        return "serper"
    if len(k) == 40 and re.fullmatch(r"[0-9a-fA-F]{40}", k):
        return "serper"
    # Default to searchapi when key came from SUPER_API_KEY / unknown format
    return "searchapi"


async def _ensure_default_battlecards() -> List[Dict[str, Any]]:
    """Load vendor battlecards from MongoDB, seeding defaults once if empty."""
    cards = await db.vendor_battlecards.find({}, {"_id": 0}).to_list(200)
    if not cards:
        now = datetime.now(timezone.utc).isoformat()
        seed_docs = [{**c, "created_at": now, "is_default": True} for c in DEFAULT_VENDOR_BATTLECARDS]
        try:
            await db.vendor_battlecards.insert_many([dict(d) for d in seed_docs])
        except Exception as e:
            logger.debug(f"[school-insights] battlecard seed skipped: {e}")
        return seed_docs
    return cards


INSIGHTS_PIPELINE_VERSION = 13

_SPAM_RESULT_HOSTS = (
    "google.com", "google.co.", "google.com.", "bing.com", "yahoo.com", "duckduckgo.com",
    "microsoft.com", "apple.com", "ftd.com", "1800flowers.com", "hy-vee.com", "boesen.com",
    "kingsofleon.com", "satta-king", "sattaking", "sattapedia",
    "rocketreach.", "justdial.", "edutribe.", "researchgate.",
)

_DIRECTORY_INFO_HOSTS = (
    "udiseplus.gov.in", "saras.cbse.gov.in", "cbseaff.nic.in", "cbse.gov.in",
    "schools.org.in", "edustoke.com", "uniformapp.in", "uniapply.com", "icbse.com",
    "schoolmykids.com", "cbseschool.org", "careers360.com", "yellowslate.com",
    "schoolsuniverse.com", "schoolspedia.in", "cseel.org", "indiastudychannel.com",
    "targetstudy.com", "topschools.in", "skoodos.com", "eduvidya.com", "vidyavision.com",
    "dd.zone", "schoogleindia.com", "vidyapun.com", "edusaint.in", "acadsetu.com",
)
_NON_SCHOOL_HOSTS = (
    "google.", "bing.", "yahoo.", "duckduckgo.", "wikipedia.org",
    "justdial.", "sulekha.", "indiamart.", "shiksha.", "schools.org.in",
    "edustoke.", "icbse.", "schoolmykids.", "univariety.", "careerindia.",
    "targetstudy.", "uniformapp.", "uniapply.", "udiseplus.", "saras.cbse.",
    "cbseschool.", "careers360.", "yellowslate.", "schoolsuniverse.",
    "schoolspedia.", "cseel.", "indiastudychannel.", "topschools.", "skoodos.",
    "eduvidya.", "vidyavision.", "schooldekho.", "dd.zone", "schoogleindia.",
    "vidyapun.", "edusaint.", "acadsetu.", "rocketreach.", "workindia.",
    "facebook.", "instagram.", "linkedin.", "youtube.", "youtu.be", "twitter.", "x.com",
)


def _clean_url(raw: str) -> str:
    u = (raw or "").strip()
    if not u:
        return ""
    if not re.match(r"^https?://", u, re.IGNORECASE):
        u = "https://" + u
    parsed = urlparse(u)
    if not parsed.netloc or "." not in parsed.netloc:
        return ""
    return u


def _sanitize_official_website(raw: str) -> str:
    cu = _clean_url(raw)
    if not cu:
        return ""
    host = urlparse(cu).netloc.lower()
    if any(bad in host for bad in _NON_SCHOOL_HOSTS):
        return ""
    return cu


def _is_crawlable_school_or_registry(raw: str) -> bool:
    cu = _clean_url(raw)
    if not cu:
        return False
    if _sanitize_official_website(cu):
        return True
    host = urlparse(cu).netloc.lower()
    return any(d in host for d in _DIRECTORY_INFO_HOSTS)


def _domain_candidates_from_inquiry(inquiry: dict) -> List[str]:
    """Derive likely school website URLs from explicit fields or non-free contact emails."""
    urls: List[str] = []
    for k in ("website", "school_website"):
        cu = _sanitize_official_website(inquiry.get(k) or "")
        if cu:
            urls.append(cu)
    emails: List[str] = []
    if inquiry.get("email"):
        emails.append(str(inquiry["email"]))
    for c in (inquiry.get("school_contacts") or []):
        if isinstance(c, dict) and c.get("email"):
            emails.append(str(c["email"]))
    for em in emails:
        m = re.search(r"@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$", em.strip().lower())
        if m:
            dom = m.group(1)
            if dom not in _FREE_EMAIL_DOMAINS and not dom.endswith(".oll"):
                urls.append(f"https://{dom}")
    seen: set = set()
    out: List[str] = []
    for u in urls:
        key = u.rstrip("/").lower()
        if key not in seen:
            seen.add(key)
            out.append(u)
    return out


def _strip_www(host: str) -> str:
    return re.sub(r"^www\.", "", (host or "").strip().lower())


def _domain_from_url(raw: str) -> str:
    cu = _sanitize_official_website(raw or "")
    if not cu:
        return ""
    return _strip_www(urlparse(cu).netloc)


def _official_domain_from_inquiry(inquiry: dict) -> str:
    """Return the school's non-free email domain or explicit website host (e.g. 'universal.edu.in')."""
    if not isinstance(inquiry, dict):
        return ""
    emails: List[str] = []
    if inquiry.get("email"):
        emails.append(str(inquiry["email"]))
    for c in (inquiry.get("school_contacts") or []):
        if isinstance(c, dict) and c.get("email"):
            emails.append(str(c["email"]))
    for em in emails:
        m = re.search(r"@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$", em.strip().lower())
        if m:
            dom = _strip_www(m.group(1))
            if dom and dom not in _FREE_EMAIL_DOMAINS and not dom.endswith(".oll"):
                return dom
    for k in ("website", "school_website"):
        dom = _domain_from_url(inquiry.get(k) or "")
        if dom:
            return dom
    return ""


def _host_matches_domain(url_or_host: str, domain: str) -> bool:
    if not url_or_host or not domain:
        return False
    raw = url_or_host.strip().lower()
    host = _strip_www(urlparse(raw).netloc if "://" in raw else raw.split("/")[0])
    dom = _strip_www(domain)
    return bool(host and dom and (host == dom or host.endswith("." + dom)))


_CITY_ALIAS_TO_CANONICAL: Dict[str, str] = {
    "mumbai": "Mumbai", "bombay": "Mumbai", "navi mumbai": "Navi Mumbai",
    "delhi": "Delhi", "new delhi": "Delhi",
    "bengaluru": "Bengaluru", "bangalore": "Bengaluru",
    "pune": "Pune", "hyderabad": "Hyderabad", "chennai": "Chennai", "madras": "Chennai",
    "kolkata": "Kolkata", "calcutta": "Kolkata", "ahmedabad": "Ahmedabad",
    "surat": "Surat", "jaipur": "Jaipur", "lucknow": "Lucknow", "kanpur": "Kanpur",
    "nagpur": "Nagpur", "indore": "Indore", "thane": "Thane", "bhopal": "Bhopal",
    "visakhapatnam": "Visakhapatnam", "vizag": "Visakhapatnam", "patna": "Patna",
    "vadodara": "Vadodara", "baroda": "Vadodara", "ghaziabad": "Ghaziabad",
    "ludhiana": "Ludhiana", "agra": "Agra", "nashik": "Nashik",
    "faridabad": "Faridabad", "meerut": "Meerut", "rajkot": "Rajkot",
    "kalyan": "Kalyan", "vasai": "Vasai", "varanasi": "Varanasi",
    "srinagar": "Srinagar", "aurangabad": "Aurangabad", "dhanbad": "Dhanbad",
    "amritsar": "Amritsar", "allahabad": "Prayagraj", "prayagraj": "Prayagraj",
    "ranchi": "Ranchi", "howrah": "Howrah", "coimbatore": "Coimbatore",
    "jabalpur": "Jabalpur", "gwalior": "Gwalior", "vijayawada": "Vijayawada",
    "jodhpur": "Jodhpur", "madurai": "Madurai", "raipur": "Raipur",
    "kota": "Kota", "chandigarh": "Chandigarh", "guwahati": "Guwahati",
    "solapur": "Solapur", "hubballi": "Hubballi", "hubli": "Hubballi",
    "mysuru": "Mysuru", "mysore": "Mysuru", "tiruchirappalli": "Tiruchirappalli",
    "bareilly": "Bareilly", "aligarh": "Aligarh", "moradabad": "Moradabad",
    "jalandhar": "Jalandhar", "bhubaneswar": "Bhubaneswar", "salem": "Salem",
    "warangal": "Warangal", "guntur": "Guntur", "noida": "Noida",
    "greater noida": "Greater Noida", "gurugram": "Gurugram", "gurgaon": "Gurugram",
    "dehradun": "Dehradun", "kochi": "Kochi", "cochin": "Kochi",
    "thiruvananthapuram": "Thiruvananthapuram", "trivandrum": "Thiruvananthapuram",
    "udaipur": "Udaipur", "mangaluru": "Mangaluru", "mangalore": "Mangaluru",
    "hisar": "Hisar",
}
_INDIAN_CITY_RE = re.compile(
    r"\b(" + "|".join(re.escape(k) for k in sorted(_CITY_ALIAS_TO_CANONICAL.keys(), key=len, reverse=True)) + r")\b",
    re.IGNORECASE,
)


def _canonical_city(raw_city: str) -> str:
    c = re.sub(r"\s+", " ", (raw_city or "").strip())
    if not c:
        return ""
    return _CITY_ALIAS_TO_CANONICAL.get(c.lower(), c)


def _extract_cities_from_text(text: str) -> List[str]:
    if not text:
        return []
    found: List[str] = []
    for m in _INDIAN_CITY_RE.finditer(text):
        canon = _CITY_ALIAS_TO_CANONICAL.get(m.group(1).lower())
        if canon and canon not in found:
            found.append(canon)
    return found


def _mentions_different_city(text: str, known_city: str) -> bool:
    """Return True if text names Indian city/cities and none match known_city."""
    if not text or not known_city:
        return False
    known_low = known_city.strip().lower()
    if known_low in text.lower():
        return False
    known_cities = set(_extract_cities_from_text(known_city))
    if not known_cities:
        # known_city might be a suburb/smaller town; don't drop snippets blindly
        return False
    text_cities = set(_extract_cities_from_text(text))
    if not text_cities:
        return False
    return not bool(text_cities & known_cities)


def _infer_city_from_snippets(
    snippets: List[str],
    official_domain: str = "",
) -> str:
    """Infer the most likely Indian city from official-site/KG snippets first, then all snippets."""
    if not snippets:
        return ""
    high_trust: List[str] = []
    other: List[str] = []
    for s in snippets:
        low = s.lower()
        is_panel = s.startswith("[School Summary Panel]") or s.startswith("[Search Summary]")
        is_official = bool(official_domain and official_domain.lower() in low)
        if is_panel or is_official:
            high_trust.append(s)
        else:
            other.append(s)

    for bucket in (high_trust, other):
        counts: Counter = Counter()
        for s in bucket:
            for city_name in _extract_cities_from_text(s):
                counts[city_name] += 1
        if counts:
            return counts.most_common(1)[0][0]
    return ""


_WIKI_UA = "Mozilla/5.0 (compatible; OLLPlatform/1.0; +https://oll.co)"
_GENERIC_SCHOOL_WORDS = {
    "school", "public", "international", "high", "higher", "secondary", "senior",
    "academy", "convent", "english", "medium", "the", "and", "for", "of", "in",
}


def _school_match_tokens(school_name: str, city: str) -> tuple[List[str], List[str]]:
    raw_words = [w.lower() for w in re.findall(r"[A-Za-z]{3,}", school_name or "")]
    distinctive = [w for w in raw_words if w not in _GENERIC_SCHOOL_WORDS]
    city_words = [w.lower() for w in re.findall(r"[A-Za-z]{3,}", city or "")]
    distinctive = [w for w in distinctive if w not in city_words] or distinctive or raw_words
    return distinctive[:4], city_words[:2]


def _build_school_query_base(school_name: str, city: str) -> str:
    sn = re.sub(r"\s+", " ", (school_name or "").strip())
    ct = re.sub(r"\s+", " ", (city or "").strip())
    if ct and ct.lower() not in sn.lower():
        return f"{sn} {ct}".strip()
    return sn


async def _fetch_wikipedia_snippets(client: httpx.AsyncClient, school_name: str, city: str) -> tuple[List[str], List[Dict[str, str]]]:
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    q = f"{_build_school_query_base(school_name, city)} school India".strip()
    try:
        r = await client.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": q, "srlimit": 2, "format": "json"},
            headers={"User-Agent": _WIKI_UA},
        )
        if r.status_code != 200:
            return snippets, sources
        hits = ((r.json().get("query") or {}).get("search") or [])
        school_tokens, city_words = _school_match_tokens(school_name, city)
        for h in hits[:2]:
            title = h.get("title") or ""
            if school_tokens and not any(tok in title.lower() for tok in school_tokens[:2]):
                continue
            r_sum = await client.get(
                f"https://en.wikipedia.org/api/rest_v1/page/summary/{title.replace(' ', '_')}",
                headers={"User-Agent": _WIKI_UA},
            )
            if r_sum.status_code == 200:
                j = r_sum.json()
                ext = (j.get("extract") or "").strip()
                ext_low = ext.lower()
                is_edu = any(k in ext_low for k in ("school", "academy", "vidyalaya", "college", "cbse", "icse", "board"))
                is_indian_or_city = ("india" in ext_low) or any(c in ext_low for c in city_words)
                if not ext or not (is_edu and is_indian_or_city):
                    continue
                page_url = ((j.get("content_urls") or {}).get("desktop") or {}).get("page") or ""
                snippets.append(f"[Wikipedia: {title}] {ext[:1200]}")
                if page_url:
                    sources.append({"title": f"Wikipedia — {title}", "url": page_url})
    except Exception as e:
        logger.debug(f"[school-insights] wiki lookup skipped: {e}")
    return snippets, sources


async def _fetch_news_rss(client: httpx.AsyncClient, school_name: str, city: str) -> tuple[List[str], List[Dict[str, str]]]:
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    q_base = _build_school_query_base(school_name, city)
    q = f'"{q_base}"' if len(q_base.split()) <= 5 else q_base
    try:
        r = await client.get(
            "https://news.google.com/rss/search",
            params={"q": q, "hl": "en-IN", "gl": "IN", "ceid": "IN:en"},
            headers={"User-Agent": "Mozilla/5.0"},
        )
        if r.status_code == 200 and "<item>" in r.text:
            root = ET.fromstring(r.text)
            for item in root.findall(".//item")[:5]:
                title = (item.findtext("title") or "").strip()
                pub = (item.findtext("pubDate") or "").strip()[:16]
                link = (item.findtext("link") or "").strip()
                if title:
                    snippets.append(f"[News {pub}] {title}")
                if link:
                    sources.append({"title": title[:80] or "News article", "url": link})
    except Exception as e:
        logger.debug(f"[school-insights] news rss skipped: {e}")
    return snippets, sources


def _is_spam_host(url: str) -> bool:
    host = (urlparse(url or "").netloc or "").lower()
    return any(sp in host for sp in _SPAM_RESULT_HOSTS)


async def _fetch_bing_rss(
    client: httpx.AsyncClient,
    school_name: str,
    city: str,
    official_domain: str = "",
) -> tuple[List[str], List[Dict[str, str]], List[str], Dict[str, Any]]:
    """Query live web search (if configured) or public web fallback for leadership, directories, and website."""
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    scored_urls: List[tuple[int, str]] = []
    seen_links: set = set()
    school_tokens, city_words = _school_match_tokens(school_name, city)
    base_name = _build_school_query_base(school_name, city)
    queries = [
        f"{base_name} principal trustee director".strip(),
        f"{base_name} board students website contact".strip(),
    ]
    serper_key = _get_serper_api_key()
    search_meta: Dict[str, Any] = {
        "backend": "fallback",
        "provider": "fallback",
        "notice": "",
        "calls": 0,
        "http_4xx": [],
    }
    if serper_key:
        base_clean = re.sub(r"[,|]+", " ", base_name).strip()
        school_core = re.sub(r"\s+", " ", school_name.split(",")[0]).strip() or base_clean
        city_clean = re.sub(r"[,|]+", " ", city).strip()
        city_token = f"{city_clean} " if (city_clean and city_clean.lower() not in school_core.lower()) else ""
        q1_school = f'"{school_core}"' if len(school_core.split()) <= 6 else school_core
        q1_city = f"{city_clean} " if (city_clean and len(school_core.split()) <= 2 and city_clean.lower() not in school_core.lower()) else ""
        if official_domain:
            serp_queries = [
                f"site:{official_domain}",
                f"{q1_school} {official_domain}".strip(),
                f"{q1_school} {q1_city}(principal OR director OR trustee OR chairman OR site:linkedin.com)".strip(),
                f"{q1_school} {city_token}(schools.org.in OR edustoke OR uniapply OR udise OR saras OR topschools)".strip(),
            ]
        else:
            serp_queries = [
                f"{base_clean}".strip(),
                f"{q1_school} {q1_city}(principal OR director OR trustee OR chairman OR site:linkedin.com)".strip(),
                f"{q1_school} {city_token}(schools.org.in OR edustoke OR uniapply OR udise OR saras OR topschools)".strip(),
                f"{q1_school} {city_token}(students OR \"student strength\" OR trust OR society OR coordinator OR computer OR robotics)".strip(),
            ]
        serp_queries = serp_queries[:4]
        serp_err = ""
        snippet_records: List[Dict[str, Any]] = []

        def _extract_display_url(raw_dl: str) -> str:
            dl = (raw_dl or "").strip()
            m = re.match(r"^(https?://[^\s›]+)", dl)
            if m:
                return m.group(1)
            m2 = re.match(r"^([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})", dl)
            if m2:
                return f"https://{m2.group(1)}"
            return ""

        def _ingest_google_json(data: dict) -> None:
            ab = data.get("answerBox") or data.get("answer_box") or {}
            if ab.get("snippet") or ab.get("answer"):
                ab_txt = f"{ab.get('title') or ''} {ab.get('answer') or ab.get('snippet') or ''}"
                if not school_tokens or any(t in ab_txt.lower() for t in school_tokens):
                    txt = f"[Search Summary] {ab_txt}"[:400]
                    snippet_records.append({"text": txt, "url": "", "is_official": True, "is_kg": True, "blob": ab_txt})
            kg = data.get("knowledgeGraph") or data.get("knowledge_graph") or {}
            if kg.get("title"):
                kg_title_low = str(kg.get("title") or "").lower()
                if not school_tokens or any(t in kg_title_low for t in school_tokens):
                    kg_bits = [
                        f"{k}: {v}" for k, v in kg.items()
                        if k in ("title", "type", "website", "phoneNumber", "phone", "address", "description", "status", "operational_status", "is_entity_closed") and v is not None and v != ""
                    ]
                    attrs = kg.get("attributes") or {}
                    if isinstance(attrs, dict):
                        kg_bits.extend(f"{ak}: {av}" for ak, av in list(attrs.items())[:8] if av)
                    if kg_bits:
                        txt = "[School Summary Panel] " + " | ".join(str(x) for x in kg_bits)
                        snippet_records.append({"text": txt, "url": kg.get("website") or "", "is_official": True, "is_kg": True, "blob": txt})
                    if kg.get("website") and _is_crawlable_school_or_registry(kg["website"]):
                        kg_score = 22 if _host_matches_domain(kg["website"], official_domain) else 12
                        scored_urls.append((kg_score, kg["website"]))
            items = data.get("organic") or data.get("organic_results") or []
            for item in items[:8]:
                title = (item.get("title") or "").strip()
                link = (item.get("link") or "").strip()
                disp_link = (item.get("displayed_link") or "").strip()
                desc = (item.get("snippet") or "").strip()
                is_google_wrapper = "google.com/goto" in link.lower() or "google.co" in urlparse(link or "").netloc.lower()
                if link and not is_google_wrapper and _is_spam_host(link):
                    continue
                cite_url = _extract_display_url(disp_link) if is_google_wrapper else link
                if cite_url and _is_spam_host(cite_url):
                    continue
                item_blob = f"{title} {desc} {link} {disp_link}".lower()
                target_url = cite_url or link
                is_official = bool(official_domain and _host_matches_domain(target_url, official_domain))
                is_dir = any(d in (urlparse(target_url).netloc or "").lower() for d in _DIRECTORY_INFO_HOSTS)

                if school_tokens and not is_official and not any(t in item_blob for t in school_tokens):
                    continue  # drop neighboring/unrelated schools cleanly

                # Anchor relevance when official_domain exists and city is empty
                if official_domain and not city_words:
                    has_all_tokens = bool(school_tokens) and all(t in item_blob for t in school_tokens)
                    if not is_official and not is_dir and not has_all_tokens:
                        continue

                # Drop results naming a different Indian city when city is known
                if city and not is_official and _mentions_different_city(f"{title} {desc}", city):
                    continue

                url_note = f" ({(cite_url or disp_link)[:120]})" if (cite_url or disp_link) else ""
                if title or desc:
                    txt = f"[Web: {title[:100]}{url_note}] {desc[:360]}"
                    snippet_records.append({
                        "text": txt,
                        "url": cite_url or link,
                        "is_official": is_official,
                        "is_kg": False,
                        "blob": f"{title} {desc}",
                    })
                if cite_url and cite_url.startswith("http") and not _is_spam_host(cite_url) and cite_url not in seen_links:
                    seen_links.add(cite_url)
                    sources.append({"title": title[:80] or cite_url, "url": cite_url})
                    # Preserve full displayed URL/breadcrumbs (often contains 11-digit UDISE code) in snippet metadata
                    ud_m = re.search(r"(?<!\d)(\d{11})(?!\d)", disp_link or "")
                    if ud_m and not re.search(r"(?<!\d)\d{11}(?!\d)", url_note):
                        ud_txt = f"[Directory Record: {title[:80]}] UDISE / School Code: {ud_m.group(1)} ({disp_link[:120]})"
                        snippet_records.append({
                            "text": ud_txt,
                            "url": cite_url,
                            "is_official": is_official,
                            "is_kg": False,
                            "blob": f"{title} {desc}",
                        })
                    if not is_google_wrapper and _is_crawlable_school_or_registry(link):
                        title_url_low = f"{title} {link}".lower()
                        tok_in_title_or_url = sum(1 for t in school_tokens if t in title_url_low)
                        domain_hit = 1 if any(t in link.lower() for t in school_tokens) else 0
                        city_hit = 1 if (not city_words or any(c in item_blob for c in city_words)) else 0
                        if is_official:
                            scored_urls.append((10 + tok_in_title_or_url * 2 + domain_hit * 5 + city_hit * 3, link))
                        elif domain_hit or (is_dir and tok_in_title_or_url >= 1) or (not is_dir and school_tokens and tok_in_title_or_url == len(school_tokens)):
                            scored_urls.append((tok_in_title_or_url * 2 + domain_hit * 5 + city_hit * 3, link))

        async def _call_provider(sclient: httpx.AsyncClient, prov: str) -> tuple[bool, bool]:
            """Execute queries against prov ('searchapi'|'serper'). Returns (auth_failed, got_200)."""
            nonlocal serp_err
            auth_failed = False
            got_200 = False
            if prov == "serper":
                resps = await asyncio.gather(
                    *[
                        sclient.post(
                            "https://google.serper.dev/search",
                            headers={"X-API-KEY": serper_key, "Content-Type": "application/json"},
                            json={"q": q, "gl": "in", "num": 8},
                        )
                        for q in serp_queries
                    ],
                    return_exceptions=True,
                )
            else:
                resps = await asyncio.gather(
                    *[
                        sclient.get(
                            "https://www.searchapi.io/api/v1/search",
                            headers={"Authorization": f"Bearer {serper_key}"},
                            params={"engine": "google", "q": q, "gl": "in", "hl": "en", "num": 8},
                        )
                        for q in serp_queries
                    ],
                    return_exceptions=True,
                )
            search_meta["calls"] += len(serp_queries)
            for resp in resps:
                if isinstance(resp, Exception):
                    serp_err = "Live web search request timed out."
                    logger.warning(f"[school-insights] {prov} error: {resp}")
                    continue
                if 400 <= resp.status_code < 500:
                    search_meta["http_4xx"].append(f"{prov}:{resp.status_code}")
                if resp.status_code in (401, 403):
                    auth_failed = True
                    serp_err = f"Live web search returned HTTP {resp.status_code}."
                    logger.warning(f"[school-insights] {prov} HTTP {resp.status_code}")
                    continue
                if resp.status_code != 200:
                    serp_err = f"Live web search returned HTTP {resp.status_code} — verify search API key and quota."
                    logger.warning(f"[school-insights] {prov} HTTP {resp.status_code}: {resp.text[:160]}")
                    continue
                got_200 = True
                _ingest_google_json(resp.json())
            return auth_failed, got_200

        try:
            primary_provider = _detect_search_provider(serper_key)
            used_provider = primary_provider
            async with httpx.AsyncClient(timeout=25.0) as sclient:
                auth_failed, got_200 = await _call_provider(sclient, primary_provider)
                if got_200:
                    _DETECTED_SEARCH_PROVIDER_CACHE[serper_key[-12:]] = primary_provider
                elif auth_failed and not snippet_records:
                    other_provider = "serper" if primary_provider == "searchapi" else "searchapi"
                    used_provider = other_provider
                    _, got_200_fb = await _call_provider(sclient, other_provider)
                    if got_200_fb:
                        _DETECTED_SEARCH_PROVIDER_CACHE[serper_key[-12:]] = other_provider

            # If city was unknown, infer from official/KG snippets and filter out conflicting-city snippets
            inferred_search_city = ""
            if not city and snippet_records:
                trusted_texts = [r["text"] for r in snippet_records if r["is_official"] or r["is_kg"]]
                inferred_search_city = _infer_city_from_snippets(trusted_texts, official_domain=official_domain)

            active_city = city or inferred_search_city
            dropped_urls: set = set()
            for r in snippet_records:
                if active_city and not r["is_official"] and not r["is_kg"] and _mentions_different_city(r["blob"], active_city):
                    if r["url"]:
                        dropped_urls.add(r["url"])
                    continue
                snippets.append(r["text"])
            if dropped_urls:
                sources = [s for s in sources if s.get("url") not in dropped_urls]
                scored_urls = [(sc, u) for sc, u in scored_urls if u not in dropped_urls]

            if snippets:
                # Prioritize official_domain URLs first in scored_urls
                scored_urls.sort(
                    key=lambda x: (1 if _host_matches_domain(x[1], official_domain) else 0, x[0]),
                    reverse=True,
                )
                logger.info(
                    "[school-insights] %s returned %d snippets, %d crawl candidates",
                    used_provider,
                    len(snippets),
                    len(scored_urls),
                )
                return (
                    snippets,
                    sources,
                    [u for _, u in scored_urls[:5]],
                    {
                        "backend": "live_api",
                        "provider": used_provider,
                        "notice": "",
                        "calls": search_meta["calls"],
                        "http_4xx": search_meta["http_4xx"],
                    },
                )
            search_meta["notice"] = serp_err or "Live web search returned 0 results — showing fallback sources."
        except Exception as e:
            logger.warning(f"[school-insights] live search fallback triggered: {e}")
            search_meta["notice"] = "Live web search unavailable — showing fallback sources."
    else:
        search_meta["notice"] = "Live web search key is not active on this server — ensure the env var is saved & service restarted."

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
        "Accept-Language": "en-IN,en;q=0.9",
    }

    async def _run_yahoo_query(q: str):
        # Fresh stateless client avoids cookie-based empty throttling across sequential queries
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as yclient:
            for attempt in range(2):
                r = await yclient.get("https://in.search.yahoo.com/search", params={"p": q}, headers=headers)
                if r.status_code != 200:
                    return []
                soup = BeautifulSoup(r.text, "lxml")
                algos = soup.select("div.algo, li div.dd.algo")
                if algos:
                    return algos
                if attempt == 0:
                    await asyncio.sleep(0.8)
            return []

    edu_markers = ("school", "vidya", "academy", "convent", "principal", "trust", "director", "cbse", "icse", "education", "board", "student", "faculty")
    for idx, q in enumerate(queries):
        try:
            if idx > 0:
                await asyncio.sleep(0.6)
            algos = await _run_yahoo_query(q)
            for algo in algos[:7]:
                title_el = algo.select_one("h3, a")
                title = (title_el.get_text(" ", strip=True) if title_el else "").strip()
                link = ""
                for a in algo.find_all("a", href=True):
                    m = re.search(r"/RU=(https?%3a%2f%2f[^/]+)", a["href"], re.I)
                    if m:
                        link = unquote(m.group(1))
                        break
                    if a["href"].startswith("http") and "yahoo.com" not in a["href"]:
                        link = a["href"]
                        break
                if link and _is_spam_host(link):
                    continue
                snip_el = algo.select_one(".compText, p")
                desc = (snip_el.get_text(" ", strip=True) if snip_el else "").strip()
                blob_lower = f"{title} {desc} {link}".lower()
                tok_hits = sum(1 for t in school_tokens if t in blob_lower)
                if school_tokens and tok_hits == 0:
                    continue
                domain_hit = 1 if any(t in link.lower() for t in school_tokens) else 0
                is_known_profile = any(k in link.lower() for k in ("linkedin.com", "facebook.com", "instagram.com", *_DIRECTORY_INFO_HOSTS))
                has_edu_context = any(em in blob_lower for em in edu_markers) or any(c in blob_lower for c in city_words)
                if not domain_hit and not is_known_profile and not has_edu_context:
                    continue  # filter out unrelated search honeypots
                city_hit = 1 if (not city_words or any(c in blob_lower for c in city_words)) else 0
                if desc or title:
                    snippets.append(f"[Web: {title[:100]}] {desc[:340]}")
                if link and link.startswith("http") and link not in seen_links:
                    seen_links.add(link)
                    sources.append({"title": title[:80] or link, "url": link})
                    if _is_crawlable_school_or_registry(link):
                        is_dir = any(d in urlparse(link).netloc.lower() for d in _DIRECTORY_INFO_HOSTS)
                        if domain_hit or (tok_hits >= 2 and city_hit) or (is_dir and tok_hits >= 1 and city_hit):
                            score = tok_hits * 2 + domain_hit * 4 + city_hit * 3 + (1 if not is_dir else 0)
                            scored_urls.append((score, link))
        except Exception as e:
            logger.debug(f"[school-insights] web search skipped: {e}")

    scored_urls.sort(key=lambda x: x[0], reverse=True)
    discovered_urls = [u for _, u in scored_urls[:5]]
    return snippets, sources, discovered_urls, search_meta


_BOILERPLATE_LINE_RE = re.compile(
    r"^(?:perks of managing|compare schools|discover nearby|be the first to upload|"
    r"suggest edit|edit academics|edit infrastructure|update coordinates|"
    r"update contact info|report issue|upload photo|disclaimer:|"
    r"explore other blocks|check age eligibility|not available|information not available|"
    r"(?:best\s+)?(?:cbse|icse|igcse|ib|state\s*board|boarding|day|girls|boys|pre)?\s*schools?\s+(?:in|near)\s+.+)$",
    re.IGNORECASE,
)


def _extract_relevant_html_text(html_text: str, max_chars: int = 2400) -> str:
    soup = BeautifulSoup(html_text, "lxml")
    for tag in soup(["script", "style", "noscript", "svg", "iframe", "nav"]):
        tag.decompose()
    raw_lines = [
        re.sub(r"\s+", " ", ln).strip()
        for ln in soup.get_text("\n", strip=True).splitlines()
    ]
    raw_lines = [ln for ln in raw_lines if ln and len(ln) >= 2 and not _BOILERPLATE_LINE_RE.match(ln)]

    # Pair short stat labels (e.g. "Total student strength" + "1300", "UDISE Code" + "27230400239")
    paired: List[str] = []
    i = 0
    while i < len(raw_lines):
        ln = raw_lines[i]
        low = ln.lower()
        is_label = len(ln) <= 60 and any(k in low for k in _TEXT_PRIORITY_KEYWORDS)
        if is_label and ":" not in ln and i + 1 < len(raw_lines):
            nxt = raw_lines[i + 1]
            nxt_low = nxt.lower()
            nxt_is_heading = len(nxt) <= 50 and any(
                k in nxt_low
                for k in (
                    "total ", "board", "address", "fee", "classes", "grades", "established",
                    "udise", "year of", "admission", "eligibility", "ratio", "faculty",
                    "overview", "gender", "poll", "review",
                )
            )
            if len(nxt) <= 75 and not nxt_is_heading and not nxt_low.startswith("http"):
                paired.append(f"{ln}: {nxt}")
                i += 2
                continue
        if len(ln) >= 12 or any(k in low for k in _TEXT_PRIORITY_KEYWORDS):
            paired.append(ln)
        i += 1

    # Deduplicate preserving order
    seen: set = set()
    uniq: List[str] = []
    for ln in paired:
        norm = ln[:120].lower()
        if norm in seen:
            continue
        seen.add(norm)
        uniq.append(ln)
    priority = [ln for ln in uniq if any(k in ln.lower() for k in _TEXT_PRIORITY_KEYWORDS)]
    chosen = priority[:45] if len(priority) >= 8 else (priority + [ln for ln in uniq if ln not in priority])[:45]
    return "\n".join(chosen)[:max_chars]


def _extract_pdf_text(pdf_bytes: bytes, max_chars: int = 2200) -> str:
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(pdf_bytes))
        chunks: List[str] = []
        for page in reader.pages[:4]:
            t = (page.extract_text() or "").strip()
            if t:
                chunks.append(t)
        return "\n".join(chunks)[:max_chars]
    except Exception:
        return ""


_BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-IN,en-GB;q=0.9,en-US;q=0.8,en;q=0.7",
}
_SUBPAGE_PRIORITY_KEYWORDS = (
    "about", "management", "trust", "trustee", "chairman", "founder", "director",
    "principal", "leadership", "disclosure", "mandatory", "smc", "committee", "contact", "team", "faculty",
)


def _seed_url_variants(cu: str) -> List[str]:
    """Generate fallback variants: https://domain -> https://www.domain -> http://domain."""
    parsed = urlparse(cu)
    host = parsed.netloc
    path_q = (parsed.path or "") + (f"?{parsed.query}" if parsed.query else "")
    variants = [cu]
    if host and not host.lower().startswith("www."):
        variants.append(f"https://www.{host}{path_q}")
        variants.append(f"http://{host}{path_q}")
    elif host and host.lower().startswith("www."):
        bare = host[4:]
        variants.append(f"https://{bare}{path_q}")
        variants.append(f"http://{host}{path_q}")
    out: List[str] = []
    seen_v: set = set()
    for v in variants:
        k = v.rstrip("/").lower()
        if k not in seen_v:
            seen_v.add(k)
            out.append(v)
    return out


async def _crawl_school_urls(
    client: httpx.AsyncClient,
    seed_urls: List[str],
    official_domain: str = "",
    stats_out: Optional[Dict[str, Any]] = None,
) -> tuple[List[str], List[Dict[str, str]], str]:
    """Crawl seed domains (with https/www/http fallback) + high-value subpages (About/Trustees/Disclosure)."""
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    detected_site = ""
    subpage_candidates: List[str] = []
    visited: set = set()
    pages_by_domain: Counter = Counter()

    for u in seed_urls[:6]:
        cu = _clean_url(u)
        if not cu or cu in visited:
            continue
        is_official_seed = _host_matches_domain(cu, official_domain)
        req_timeout = 12.0 if is_official_seed else 7.0
        r: Optional[httpx.Response] = None
        used_url = cu
        for variant in _seed_url_variants(cu):
            if variant in visited:
                continue
            visited.add(variant)
            try:
                resp = await client.get(variant, headers=_BROWSER_HEADERS, timeout=req_timeout)
                if resp.status_code == 200:
                    r = resp
                    used_url = variant
                    break
                logger.info(f"[school-insights] crawl seed {variant} skipped: HTTP {resp.status_code}")
            except Exception as e:
                logger.info(f"[school-insights] crawl seed {variant} skipped: {type(e).__name__}: {e}")
        if r is None:
            continue

        try:
            visited.add(str(r.url))
            final_host = _strip_www(urlparse(str(r.url)).netloc)
            ctype = (r.headers.get("content-type") or "").lower()
            if "pdf" in ctype or used_url.lower().endswith(".pdf"):
                ptxt = _extract_pdf_text(r.content[:1_500_000])
                if ptxt:
                    snippets.append(f"[PDF {used_url}]\n{ptxt}")
                    sources.append({"title": f"Document ({urlparse(used_url).netloc})", "url": used_url})
                    pages_by_domain[final_host or urlparse(used_url).netloc] += 1
                continue
            if "html" not in ctype:
                logger.info(f"[school-insights] crawl seed {used_url} skipped: non-html content-type={ctype}")
                continue
            if not detected_site:
                cand_site = _sanitize_official_website(f"{urlparse(str(r.url)).scheme}://{urlparse(str(r.url)).netloc}")
                if cand_site:
                    detected_site = cand_site
            html_str = r.text[:1_200_000]
            soup = BeautifulSoup(html_str, "lxml")
            page_title = (soup.title.string or "").strip() if soup.title and soup.title.string else urlparse(used_url).netloc
            txt = _extract_relevant_html_text(html_str, max_chars=3200)
            if txt:
                snippets.append(f"[Page: {page_title} ({str(r.url)})]\n{txt}")
                sources.append({"title": page_title[:80], "url": str(r.url)})
                pages_by_domain[final_host] += 1
            base_host = urlparse(str(r.url)).netloc.lower()
            if any(d in base_host for d in _DIRECTORY_INFO_HOSTS):
                continue
            for a in soup.find_all("a", href=True):
                href = (a.get("href") or "").strip()
                label = (a.get_text(" ", strip=True) or "").lower()
                if not href or href.startswith(("mailto:", "tel:", "javascript:", "#")):
                    continue
                abs_url = urldefrag(urljoin(str(r.url), href))[0]
                if not abs_url or abs_url.rstrip("/") == str(r.url).rstrip("/"):
                    continue
                if urlparse(abs_url).netloc.lower() != base_host:
                    continue
                if any(k in abs_url.lower() or k in label for k in _HIGH_VALUE_LINK_KEYWORDS):
                    if abs_url not in visited and abs_url not in subpage_candidates:
                        subpage_candidates.append(abs_url)
        except Exception as e:
            logger.info(f"[school-insights] crawl seed {used_url} parse skipped: {type(e).__name__}: {e}")

    async def _fetch_sub(sub_u: str):
        if sub_u in visited:
            return
        visited.add(sub_u)
        sub_timeout = 12.0 if _host_matches_domain(sub_u, official_domain) else 7.0
        try:
            r = await client.get(sub_u, headers=_BROWSER_HEADERS, timeout=sub_timeout)
            if r.status_code != 200:
                return
            final_host = _strip_www(urlparse(str(r.url)).netloc)
            ctype = (r.headers.get("content-type") or "").lower()
            if "pdf" in ctype or sub_u.lower().endswith(".pdf"):
                ptxt = _extract_pdf_text(r.content[:1_500_000])
                if ptxt:
                    snippets.append(f"[Disclosure PDF ({sub_u})]\n{ptxt}")
                    sources.append({"title": f"PDF ({sub_u.split('/')[-1][:40]})", "url": sub_u})
                    pages_by_domain[final_host] += 1
            elif "html" in ctype:
                html_str = r.text[:600_000]
                txt = _extract_relevant_html_text(html_str, max_chars=1800)
                if txt:
                    snippets.append(f"[Subpage ({sub_u})]\n{txt}")
                    sources.append({"title": sub_u.split("/")[-1][:50] or sub_u, "url": sub_u})
                    pages_by_domain[final_host] += 1
        except Exception:
            pass

    if subpage_candidates:
        subpage_candidates.sort(
            key=lambda u: sum(1 for kw in _SUBPAGE_PRIORITY_KEYWORDS if kw in u.lower()),
            reverse=True,
        )
        await asyncio.gather(*[_fetch_sub(u) for u in subpage_candidates[:6]])

    total_pages = sum(pages_by_domain.values())
    logger.info(
        "[school-insights] crawled pages by domain: %s (total=%d)",
        dict(pages_by_domain),
        total_pages,
    )
    if stats_out is not None:
        stats_out["pages_crawled"] = total_pages
        stats_out["pages_by_domain"] = dict(pages_by_domain)

    return snippets, sources, detected_site


async def _collect_field_visits(inquiry: dict) -> List[Dict[str, Any]]:
    school_id = inquiry.get("id") or ""
    school_name = (inquiry.get("school_name") or "").strip()
    clauses: List[dict] = []
    if school_id:
        clauses.append({"school_visits.school_id": school_id})
    if school_name:
        clauses.append({"school_visits.school_name": {"$regex": re.escape(school_name[:40]), "$options": "i"}})
    if not clauses:
        return []
    matched: List[Dict[str, Any]] = []
    async for rep in db.field_reports.find({"$or": clauses}, {"_id": 0, "day": 1, "user_name": 1, "school_visits": 1}).sort("day", -1).limit(10):
        for v in (rep.get("school_visits") or []):
            v_id = v.get("school_id") or ""
            v_name = (v.get("school_name") or "").strip().lower()
            if (school_id and v_id == school_id) or (school_name and school_name.lower() in v_name):
                matched.append({
                    "day": rep.get("day"),
                    "rep": rep.get("user_name") or "",
                    "visit_type": v.get("visit_type") or "",
                    "existing_vendor": v.get("existing_vendor") or v.get("vendor") or "",
                    "under_discussion": v.get("under_discussion") or "",
                    "book_samples_given": v.get("book_samples_given") or "",
                    "sample_product": v.get("sample_product") or "",
                    "notes": v.get("notes") or v.get("meeting_notes") or "",
                    "contacts": v.get("contacts") or [],
                })
    return matched[:10]


async def _gemini_generate_json(prompt: str, use_google_search: bool = False) -> tuple[Optional[dict], str, str, List[Dict[str, str]]]:
    """Call Gemini REST API (`GEMINI_API_KEY` only). Returns (parsed_json, model_used, err, search_sources)."""
    global _SEARCH_GROUNDING_COOLDOWN_UNTIL
    api_key = _get_gemini_api_key()
    if not api_key:
        return None, "", "AI insights service is temporarily unavailable", []

    now_ts = time.time()
    allow_search = use_google_search and (now_ts >= _SEARCH_GROUNDING_COOLDOWN_UNTIL)

    async def _post(model: str, with_search: bool) -> httpx.Response:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        payload: Dict[str, Any] = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.15,
                "maxOutputTokens": 4096,
                **({"thinkingConfig": {"thinkingBudget": 0}} if "2.5" in model else {}),
                **({} if with_search else {"responseMimeType": "application/json"}),
            },
        }
        if with_search:
            payload["tools"] = [{"google_search": {}}]
        async with httpx.AsyncClient(timeout=35.0) as client:
            return await client.post(url, json=payload)

    last_err = ""
    if allow_search:
        r = await _post(GEMINI_MODELS[0], True)
        if r.status_code == 200:
            data = r.json()
            cand = (data.get("candidates") or [{}])[0]
            txt = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []))
            gm = cand.get("groundingMetadata") or {}
            src = [
                {"title": (c.get("web") or {}).get("title") or "Web result", "url": (c.get("web") or {}).get("uri") or ""}
                for c in (gm.get("groundingChunks") or []) if (c.get("web") or {}).get("uri")
            ]
            parsed = _parse_json_block(txt)
            if parsed:
                return parsed, f"{GEMINI_MODELS[0]}+google_search", "", src
        elif r.status_code == 429:
            _SEARCH_GROUNDING_COOLDOWN_UNTIL = time.time() + 1800
            logger.info("[school-insights] Search grounding quota 429 — cooling down 30m, using standard synthesis")

    for model in GEMINI_MODELS:
        try:
            r = await _post(model, False)
            if r.status_code == 200:
                data = r.json()
                cand = (data.get("candidates") or [{}])[0]
                txt = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []))
                parsed = _parse_json_block(txt)
                if parsed:
                    return parsed, model, "", []
                logger.warning("[school-insights] %s returned unparseable JSON", model)
                last_err = "AI synthesis returned an incomplete response — showing Web + CRM summary."
            elif r.status_code == 429:
                msg = (r.json().get("error") or {}).get("message") or "Rate limit reached"
                logger.warning("[school-insights] %s 429: %s", model, msg[:120])
                last_err = "AI rate limit reached — showing Web + CRM summary."
                break
            else:
                logger.warning("[school-insights] %s HTTP %s", model, r.status_code)
                last_err = "AI service temporarily busy — showing Web + CRM summary."
        except Exception as e:
            logger.warning("[school-insights] %s exception: %s", model, e)
            last_err = "AI service temporarily unavailable — showing Web + CRM summary."

    return None, "", last_err, []


def _parse_json_block(raw: str) -> Optional[dict]:
    txt = (raw or "").strip()
    if not txt:
        return None
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", txt, flags=re.DOTALL).strip()
    try:
        obj = json.loads(txt)
        return obj if isinstance(obj, dict) else None
    except Exception:
        m = re.search(r"\{.*\}", txt, flags=re.DOTALL)
        if m:
            try:
                obj = json.loads(m.group(0))
                return obj if isinstance(obj, dict) else None
            except Exception:
                return None
    return None


def _match_battlecard(text_blob: str, cards: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    low = (text_blob or "").lower()
    if not low or "not publicly detected" in low or "not detected" in low:
        return None
    for card in cards:
        names = [card.get("vendor_name") or "", *(card.get("aliases") or [])]
        for alias in names:
            a = (alias or "").strip().lower()
            if len(a) >= 4 and re.search(rf"(?<![a-z0-9]){re.escape(a)}(?![a-z0-9])", low):
                return card
    return None


def _rule_based_recommendations(inquiry: dict, board_str: str, student_str: str, vendor_card: Optional[dict], offerings: List[dict]) -> List[Dict[str, Any]]:
    by_id = {o["id"]: o for o in offerings if o.get("id")}
    recs: List[Dict[str, Any]] = []

    def _add(oid: str, priority: str, why: str, pitch: str):
        off = by_id.get(oid)
        if off and not any(r["offering_id"] == oid for r in recs):
            recs.append({
                "offering_id": oid,
                "title": off["title"],
                "category": off.get("category") or "",
                "priority": priority,
                "why_it_fits": why,
                "pitch_angle": pitch,
            })

    b_low = (board_str or "").lower()
    if "icse" in b_low:
        _add(
            "icse-group3-kits",
            "High",
            "ICSE school — aligns directly with Grade 9 & 10 Group III Robotics & AI syllabus.",
            "Turnkey syllabus kits + teacher handbook covering CISCE Group III practicals.",
        )

    strength_num = 0
    m = re.search(r"\d+", str(student_str or "").replace(",", ""))
    if m:
        strength_num = int(m.group(0))

    if strength_num >= 600 or not strength_num:
        _add(
            "robotics-lab-setup",
            "High",
            "Lab setup + curriculum maximizes margin for mid/large schools with shared class kits.",
            "Reusable classroom robotics lab + NEP grade-wise student books with low per-student cost.",
        )
    else:
        _add(
            "robotics-curriculum-kits",
            "High",
            "Take-home kits & books fit smaller/medium batches cleanly without heavy upfront lab capex.",
            "Every child builds & takes home projects with zero heavy lab investment from school.",
        )

    _add(
        "ai-center-excellence",
        "Medium",
        "Positions the school ahead of nearby competitors with NEP/CBSE AI readiness.",
        "Future-ready AI lab & projects showcasing real Agentic AI applications.",
    )
    _add(
        "fl-curriculum",
        "Medium",
        "Strong differentiator if school already covers basic computer science/robotics.",
        "NEP 2020 Financial Literacy & Entrepreneurship program + Skill Titans Olympiad visibility.",
    )
    if vendor_card:
        _add(
            "iit-bombay-competitions",
            "High",
            f"Strong national proof point vs existing vendor ({vendor_card.get('vendor_name')}).",
            "Give students IIT Bombay Techfest national competition exposure & certificates.",
        )
    return recs[:5]


def _normalize_insights_payload(
    raw_ai: Optional[dict],
    inquiry: dict,
    offerings: List[dict],
    cards: List[Dict[str, Any]],
    snippets: List[str],
    sources: List[Dict[str, str]],
    field_visits: List[Dict[str, Any]],
    detected_site: str,
    vendor_hint: str,
    model_used: str,
    err_msg: str,
    search_backend: str = "fallback",
    search_notice: str = "",
    search_provider: str = "fallback",
    pages_crawled: int = 0,
    official_domain: str = "",
    missing_fields: Optional[List[str]] = None,
    city_inferred: bool = False,
) -> Dict[str, Any]:
    by_id = {o["id"]: o for o in offerings if o.get("id")}
    crm_board = inquiry.get("board") or ""
    crm_students = inquiry.get("student_count") or inquiry.get("school_size") or ""
    combined_text = "\n".join([
        vendor_hint,
        inquiry.get("notes") or "",
        inquiry.get("followup_comment") or "",
        " ".join(v.get("existing_vendor") or "" for v in field_visits),
        " ".join(v.get("notes") or "" for v in field_visits),
        "\n".join(snippets),
    ])
    matched_card = _match_battlecard(combined_text, cards)
    missing_list = list(missing_fields or [])
    dq_tip = "Add city and official website to this school for more accurate insights." if missing_list else ""
    data_quality = {
        "missing_fields": missing_list,
        "snippet_count": len(snippets),
        "pages_crawled": pages_crawled,
        "search_provider": search_provider,
        "official_domain": official_domain,
    }

    def _s(v: Any) -> str:
        if v is None:
            return ""
        txt = str(v).strip()
        return "" if txt.lower() in ("none", "null", "n/a") else txt

    if not raw_ai:
        # Zero-token deterministic fallback
        recs = _rule_based_recommendations(inquiry, crm_board, crm_students, matched_card, offerings)
        fb_base_notice = " · ".join(x for x in (err_msg, search_notice) if x) or "Showing live CRM/field + scraped public clues and portfolio matching."
        fb_notice = f"{fb_base_notice} · {dq_tip}" if dq_tip else fb_base_notice
        return {
            "status": "fallback",
            "pipeline_version": INSIGHTS_PIPELINE_VERSION,
            "search_backend": search_backend,
            "mode_label": "Web + CRM Summary",
            "notice": fb_notice,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "model_used": "internal",
            "city_inferred": bool(city_inferred),
            "data_quality": data_quality,
            "school_profile": {
                "website": _sanitize_official_website(detected_site) or "",
                "udise_code": "",
                "board": crm_board or "Not publicly confirmed",
                "affiliation_no": "",
                "student_count": str(crm_students) if crm_students else "Not publicly listed",
                "grades_offered": "",
                "established_year": "",
                "managing_trust_or_society": "",
                "operational_status": "Unverified",
                "fees_note": inquiry.get("fee_range") or "",
                "address": inquiry.get("address") or "",
                "phone_numbers": [inquiry["phone"]] if inquiry.get("phone") else [],
                "email": "" if (inquiry.get("email") or "").lower().endswith(".oll") else (inquiry.get("email") or ""),
                "summary_history": (snippets[0][:400] if snippets else "No public web summary captured yet. Paste the official school website above to extract deeper site details."),
            },
            "key_people": {
                "trustee_director": [],
                "principal": [],
                "coordinator": [],
                "computer_teacher": [],
            },
            "existing_vendor": {
                "vendor_name": (matched_card or {}).get("vendor_name") or vendor_hint or "Not publicly detected",
                "category": (matched_card or {}).get("category") or "",
                "confidence": "medium" if (matched_card or vendor_hint) else "low",
                "evidence": vendor_hint or ("Matched in CRM/field notes or website text" if matched_card else "No vendor detected publicly — confirm during meeting."),
                "weaknesses": (matched_card or {}).get("weaknesses") or ["Verify current computer textbook/lab vendor & trainer satisfaction during call/visit."],
                "counter_pitch": (matched_card or {}).get("oll_counter_pitch") or "Pitch OLL's turnkey books, kits, trainer support, and IIT Bombay Techfest pathway.",
            },
            "recommended_offerings": recs,
            "public_highlights": [s[:220] for s in snippets[:4]],
            "meeting_strategy": [
                "Confirm exact student strength by grade wing (1–5, 6–8, 9–10) before quoting.",
                "Ask which computer books / robotics vendor they currently use and whether lab periods run consistently.",
                "Highlight parent-visible showcases (School Exhibition + IIT Bombay Techfest National Championship).",
            ],
            "sources": [],
        }

    sp = raw_ai.get("school_profile") or {}
    kp = raw_ai.get("key_people") or {}
    ev = raw_ai.get("existing_vendor") or {}
    ct = raw_ai.get("contact") or {}
    ld = raw_ai.get("leadership") or {}

    def _norm_people(val, fallback_str: Any = None) -> List[Dict[str, Any]]:
        out = []
        if isinstance(val, list):
            for p in val[:6]:
                if isinstance(p, dict) and _s(p.get("name")):
                    out.append({
                        "name": _s(p.get("name")),
                        "role": _s(p.get("role")),
                        "background_history": _s(p.get("background_history")),
                        "contact_if_public": _s(p.get("contact_if_public")),
                        "source": _s(p.get("source")) or "Public web / CRM",
                    })
        if not out and _s(fallback_str):
            out.append({
                "name": _s(fallback_str),
                "role": "",
                "background_history": "",
                "contact_if_public": "",
                "source": "Public web",
            })
        return out

    # Enrich detected vendor with Battlecard weaknesses only when a real vendor matched
    ev_name = _s(ev.get("vendor_name"))
    is_undetected = not ev_name or "not publicly detected" in ev_name.lower() or "not detected" in ev_name.lower()
    ev_card = None if is_undetected else (_match_battlecard(ev_name, cards) or matched_card)
    if not ev_card and matched_card and is_undetected:
        ev_card = matched_card
    weaknesses = [w for w in (_s(x) for x in (ev.get("weaknesses") or [])) if w]
    if ev_card:
        for bw in (ev_card.get("weaknesses") or []):
            if bw not in weaknesses:
                weaknesses.append(bw)

    raw_recs = raw_ai.get("recommended_offerings") or []
    norm_recs: List[Dict[str, Any]] = []
    for r in raw_recs:
        if not isinstance(r, dict):
            continue
        oid = _s(r.get("offering_id"))
        if oid not in by_id:
            ttl = _s(r.get("title")).lower()
            match_o = next((o for o in offerings if o["title"].lower() in ttl or (ttl and ttl in o["title"].lower())), None)
            if not match_o:
                continue
            oid = match_o["id"]
        off = by_id[oid]
        if any(x["offering_id"] == oid for x in norm_recs):
            continue
        norm_recs.append({
            "offering_id": oid,
            "title": off["title"],
            "category": off.get("category") or "",
            "priority": _s(r.get("priority")) or "High",
            "why_it_fits": _s(r.get("why_it_fits")),
            "pitch_angle": _s(r.get("pitch_angle")),
        })
    if not norm_recs:
        norm_recs = _rule_based_recommendations(
            inquiry,
            _s(sp.get("board") or raw_ai.get("board") or crm_board),
            _s(sp.get("student_count") or raw_ai.get("student_count") or crm_students),
            ev_card,
            offerings,
        )

    raw_phones = sp.get("phone_numbers") or ct.get("phone_numbers") or []
    phone_numbers = [p for p in (_s(x) for x in (raw_phones if isinstance(raw_phones, list) else [raw_phones])) if p]
    merged_sources = [s for s in sources if s.get("url") and not _is_spam_host(s["url"])]
    seen_urls = {s.get("url") for s in merged_sources if s.get("url")}
    for su in (raw_ai.get("sources_used") or []):
        u = _clean_url(_s(su))
        if u and not _is_spam_host(u) and u not in seen_urls:
            seen_urls.add(u)
            merged_sources.append({"title": urlparse(u).netloc or u, "url": u})

    est_year = sp.get("established_year") if sp.get("established_year") is not None else raw_ai.get("established_year")
    fee_val = (
        _s(sp.get("estimated_monthly_fee_inr"))
        or _s(raw_ai.get("estimated_monthly_fee_inr"))
        or _s(sp.get("fees_note"))
        or _s(inquiry.get("fee_range"))
    )

    udise_val = _s(sp.get("udise_code") or raw_ai.get("udise_code"))
    if not udise_val:
        for ms in merged_sources:
            mu = ms.get("url") or ""
            if any(h in mu.lower() for h in ("cseel.org", "schools.org.in", "udise")):
                um = re.search(r"(?<!\d)(\d{11})(?!\d)", mu)
                if um:
                    udise_val = um.group(1)
                    break

    base_ok_notice = search_notice if search_backend != "live_api" else ""
    ok_notice = f"{base_ok_notice} · {dq_tip}" if (base_ok_notice and dq_tip) else (base_ok_notice or dq_tip)

    return {
        "status": "ok",
        "pipeline_version": INSIGHTS_PIPELINE_VERSION,
        "search_backend": search_backend,
        "mode_label": "Web + CRM Intelligence" if search_backend == "live_api" else "Web + CRM Intelligence (Limited Search)",
        "notice": ok_notice,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_used": "ai",
        "city_inferred": bool(city_inferred),
        "data_quality": data_quality,
        "school_profile": {
            "website": (
                _sanitize_official_website(_s(sp.get("official_website") or sp.get("website") or ct.get("official_website")))
                or _sanitize_official_website(detected_site)
                or ""
            ),
            "udise_code": udise_val,
            "board": _s(sp.get("board") or raw_ai.get("board")) or crm_board or "Unknown",
            "affiliation_no": _s(sp.get("affiliation_no")),
            "student_count": _s(sp.get("student_count")) or str(crm_students or "Not publicly listed"),
            "grades_offered": _s(sp.get("grades_offered") or raw_ai.get("grades_offered")),
            "established_year": _s(est_year),
            "managing_trust_or_society": _s(sp.get("managing_trust_or_society") or raw_ai.get("managing_trust_or_society")),
            "operational_status": _s(sp.get("operational_status") or raw_ai.get("operational_status")) or "Unverified",
            "fees_note": fee_val,
            "address": _s(sp.get("address") or ct.get("address")) or _s(inquiry.get("address")),
            "phone_numbers": phone_numbers[:5],
            "email": _s(sp.get("email") or ct.get("email")),
            "summary_history": _s(sp.get("summary_history")),
        },
        "key_people": {
            "trustee_director": _norm_people(kp.get("trustee_director"), ld.get("director_or_trustee")),
            "principal": _norm_people(kp.get("principal"), ld.get("principal")),
            "coordinator": _norm_people(kp.get("coordinator"), ld.get("coordinator")),
            "computer_teacher": _norm_people(kp.get("computer_teacher")),
        },
        "existing_vendor": {
            "vendor_name": (ev_name if not is_undetected else "") or (ev_card or {}).get("vendor_name") or "Not publicly detected",
            "category": _s(ev.get("category")) or (ev_card or {}).get("category") or "",
            "confidence": _s(ev.get("confidence")) or ("high" if ev_card else "low"),
            "evidence": _s(ev.get("evidence")) or (vendor_hint if vendor_hint else ""),
            "weaknesses": weaknesses[:5],
            "counter_pitch": _s(ev.get("counter_pitch")) or (ev_card or {}).get("oll_counter_pitch") or "",
        },
        "recommended_offerings": norm_recs[:5],
        "public_highlights": [_s(h) for h in (raw_ai.get("public_highlights") or []) if _s(h)][:6],
        "meeting_strategy": [_s(m) for m in (raw_ai.get("meeting_strategy") or []) if _s(m)][:5],
        "sources": [],
    }


def _build_insight_prompt(
    inquiry: dict,
    field_visits: List[Dict[str, Any]],
    snippets: List[str],
    offerings: List[dict],
    cards: List[Dict[str, Any]],
    website_hint: str,
    vendor_hint: str,
) -> str:
    crm_contacts = [
        {"name": c.get("name"), "role": c.get("role"), "phone": c.get("phone_number") or "", "email": c.get("email")}
        for c in (inquiry.get("school_contacts") or []) if isinstance(c, dict) and (c.get("name") or "").strip()
    ]
    top_name = (inquiry.get("contact_name") or "").strip()
    top_email = (inquiry.get("email") or "").strip()
    if top_email.lower().endswith(".oll"):
        top_email = ""
    if top_name and not any((c.get("name") or "").strip().lower() == top_name.lower() for c in crm_contacts):
        crm_contacts.insert(0, {
            "name": top_name,
            "role": (inquiry.get("contact_role") or "Primary Contact").strip(),
            "phone": (inquiry.get("phone") or "").strip(),
            "email": top_email,
        })
    internal_ctx = {
        "school_name": inquiry.get("school_name"),
        "city_or_location": inquiry.get("location") or inquiry.get("city") or "",
        "address": inquiry.get("address") or "",
        "state": inquiry.get("state") or "",
        "board": inquiry.get("board") or "",
        "student_count": inquiry.get("student_count") or inquiry.get("school_size") or "",
        "fee_range": inquiry.get("fee_range") or "",
        "website_hint": website_hint,
        "existing_vendor_hint": vendor_hint,
        "notes": (inquiry.get("notes") or "")[:600],
        "followup_comment": (inquiry.get("followup_comment") or "")[:400],
        "known_contacts": crm_contacts[:8],
        "field_visits": field_visits[:4],
    }
    portfolio_compact = [
        {"id": o["id"], "title": o["title"], "category": o["category"], "type": o.get("type", "")}
        for o in offerings
    ]
    battlecard_compact = [
        {"vendor_name": c["vendor_name"], "weaknesses": c.get("weaknesses", []), "counter_pitch": c.get("oll_counter_pitch", "")}
        for c in cards[:12]
    ]
    web_blob = "\n\n".join(snippets)[:11000] or "(No web snippets crawled; rely on verified public knowledge of this school + internal CRM context.)"

    school_label = str(inquiry.get("school_name") or "").strip()
    city_label = str(inquiry.get("location") or inquiry.get("city") or inquiry.get("state") or "India").strip()

    return (
        f'Research the Indian school "{school_label}" located in "{city_label}".\n'
        "You are OLL's Senior B2B School Intelligence Analyst. OLL sells Robotics, AI, Coding, and Financial Literacy "
        "programs (books, kits, trainers, competitions) to K-12 schools in India. Synthesize verified public records and internal CRM context "
        "into an actionable pre-meeting sales dossier.\n\n"
        "SOURCES TO CROSS-VERIFY (priority order of trust):\n"
        "  a) INTERNAL_CRM_CONTEXT + field_visits = first-hand notes/facts from OLL's team (highest trust).\n"
        "  b) Official government registries (such as UDISE+ / udiseplus.gov.in, Saras CBSE, or state education portals) "
        "and the school's own official website / PDFs (Mandatory Public Disclosure, SMC / Management Committee lists, About, Faculty).\n"
        "  c) School directories (such as schools.org.in, edustoke.com, uniformapp.in), public LinkedIn profiles, and verified news.\n\n"
        "STRICT ACCURACY RULES:\n"
        "1. NO GUESSING OR HALLUCINATION: Extract and return ONLY facts supported by SCRAPED_WEB_AND_PUBLIC_SNIPPETS or INTERNAL_CRM_CONTEXT. "
        "NEVER recall or guess udise_code or affiliation_no from memory — set udise_code/affiliation_no to null unless that exact code literally appears in the snippets/CRM. "
        "If any other field cannot be verified from the snippets or CRM context, set its value to null (or [] for arrays).\n"
        "2. SAME-SCHOOL & PARENT-TRUST CHECK: Many Indian schools operate under a parent trust or use slightly different unit names "
        f'(e.g. Senior Secondary / Public / International under the same society in "{city_label}"). Always include verified leadership of '
        f'"{school_label}" AND its parent trust/society or same-city campus unit (e.g. SMC list, Principal, Director, Coordinator in {city_label}), '
        'clearly noting the specific unit/society in role or background_history. Only drop people from a completely different city or unrelated school.\n'
        "3. PEOPLE & DECISION MAKERS: De-duplicate people by name and bucket cleanly into trustee_director "
        "(Chairman, Trustee, President, Secretary, Director, Founder, Managing Committee), principal (Principal, Vice Principal, Headmistress), "
        "coordinator (Academic/Wing/Activity/STEM Coordinator), and computer_teacher (Computer/ICT/IT/Robotics/ATL in-charge). "
        "Include contact_if_public only if directly verified in the text, plus a concise source label (e.g., \"SMC PDF\", \"UDISE+ / schools.org.in\", \"LinkedIn\", \"School website\").\n"
        "4. EXISTING VENDOR & BATTLECARDS: Check website text, field visits, notes, and existing_vendor_hint for ATL labs, kit brands, "
        "computer textbook publishers, or edtech partners. Match VENDOR_BATTLECARDS only on real brand evidence. If none is found, set "
        'vendor_name to "Not publicly detected", confidence to "low", and write 2-3 specific discovery checks tailored to this school\'s board/size.\n'
        "5. RECOMMENDATIONS: Pick 3-5 offerings using ONLY exact offering_id values from OLL_PORTFOLIO, ranked by board, grades, size/fee tier, "
        "stated CRM interests, and vendor gaps. why_it_fits must reference a concrete fact about this school; pitch_angle must be one crisp spoken sentence.\n"
        "6. MEETING STRATEGY & HIGHLIGHTS: Give 3-5 school-specific tactical steps (target contact, opening hook, discovery questions, likely objection + counter, next step) "
        "and up to 6 concise factual highlights with year where known.\n"
        "7. Return ONLY a valid JSON object matching the exact schema below — no markdown, no code fences, no extra prose.\n\n"
        f"INTERNAL_CRM_CONTEXT:\n{json.dumps(internal_ctx, ensure_ascii=False)}\n\n"
        f"SCRAPED_WEB_AND_PUBLIC_SNIPPETS:\n{web_blob}\n\n"
        f"VENDOR_BATTLECARDS:\n{json.dumps(battlecard_compact, ensure_ascii=False)}\n\n"
        f"OLL_PORTFOLIO:\n{json.dumps(portfolio_compact, ensure_ascii=False)}\n\n"
        "OUTPUT JSON SCHEMA:\n"
        "{\n"
        '  "school_profile": {\n'
        '    "school_name": "string",\n'
        '    "udise_code": "string or null",\n'
        '    "official_website": "official school website URL only, or null (never directory/search links)",\n'
        '    "board": "string or null (e.g., CBSE, ICSE, IB, Maharashtra State Board)",\n'
        '    "affiliation_no": "string or null",\n'
        '    "student_count": "string or null (prefer full-school strength e.g. ~1,300; if UDISE wing differs e.g. 650, note ~1,300 (650 Sec.))",\n'
        '    "grades_offered": "string or null (e.g., Nursery to Grade 12)",\n'
        '    "established_year": "integer or null",\n'
        '    "managing_trust_or_society": "string or null",\n'
        '    "operational_status": "string (Active | Temporarily Closed | Unverified)",\n'
        '    "estimated_monthly_fee_inr": "string or null",\n'
        '    "address": "string or null",\n'
        '    "phone_numbers": ["string"],\n'
        '    "email": "string or null",\n'
        '    "summary_history": "2-4 factual sentences on trust/school background, history, campus reputation, and academic focus"\n'
        "  },\n"
        '  "key_people": {\n'
        '    "trustee_director": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "principal": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "coordinator": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "computer_teacher": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}]\n'
        "  },\n"
        '  "public_highlights": ["short factual bullet with year when available"],\n'
        '  "existing_vendor": {\n'
        '    "vendor_name": "Detected vendor or Not publicly detected",\n'
        '    "category": "Robotics kits / ATL lab / Computer textbooks / Edtech platform / etc.",\n'
        '    "confidence": "high | medium | low",\n'
        '    "evidence": "Exact clue and source where found",\n'
        '    "weaknesses": ["2-4 specific gaps vs OLL, or verification checks if vendor unknown"],\n'
        '    "counter_pitch": "1-2 sentences on how OLL replaces or upgrades them for THIS school"\n'
        "  },\n"
        '  "recommended_offerings": [\n'
        '    {"offering_id": "must-match-OLL_PORTFOLIO-id", "title": "", "priority": "High|Medium", "why_it_fits": "cite a verified fact about this school", "pitch_angle": "one spoken sentence for principal/trustee"}\n'
        "  ],\n"
        '  "meeting_strategy": ["3-5 school-specific steps: target contact, opening hook, discovery questions, objection handling, next step"]\n'
        "}"
    )


def _is_fresh_insights(doc_insights: Optional[dict]) -> bool:
    if not doc_insights or doc_insights.get("pipeline_version", 1) < INSIGHTS_PIPELINE_VERSION:
        return False
    # If any live search key is configured now, upgrade previously cached non-live results automatically once
    search_key = _get_serper_api_key()
    if search_key and doc_insights.get("search_backend") != "live_api":
        return False
    return True


def _extract_city_fallback(
    inquiry: dict,
    snippets: Optional[List[str]] = None,
    official_domain: str = "",
) -> str:
    direct = (inquiry.get("location") or inquiry.get("city") or inquiry.get("address") or inquiry.get("state") or "").strip()
    if direct:
        return direct
    notes = (inquiry.get("notes") or "") + " " + (inquiry.get("followup_comment") or "")
    m = re.search(r"\b(?:in|at|from)\s+([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)", notes)
    if m:
        return m.group(1).strip()
    notes_cities = _extract_cities_from_text(notes)
    if notes_cities:
        return notes_cities[0]
    if snippets:
        return _infer_city_from_snippets(snippets, official_domain=official_domain)
    return ""


async def _run_insights_pipeline(
    inquiry: dict,
    body: InsightsGenerateBody,
    debug_out: Optional[Dict[str, Any]] = None,
) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Run web discovery, site crawling, city inference, and Gemini synthesis without writing to DB."""
    website_override = _clean_url(body.website or "")
    vendor_hint = (body.existing_vendor_hint or "").strip()
    official_domain = _domain_from_url(website_override) or _official_domain_from_inquiry(inquiry)

    missing_fields: List[str] = []
    if not (inquiry.get("location") or inquiry.get("city") or "").strip():
        missing_fields.append("location")
    if not (inquiry.get("website") or inquiry.get("school_website") or website_override or "").strip():
        missing_fields.append("website")

    school_name = (inquiry.get("school_name") or "").strip()
    city = _extract_city_fallback(inquiry)
    city_inferred = False

    seed_urls: List[str] = []
    if website_override:
        seed_urls.append(website_override)
    seed_urls.extend(_domain_candidates_from_inquiry(inquiry))

    cards, offerings, field_visits = await asyncio.gather(
        _ensure_default_battlecards(),
        get_school_offerings(),
        _collect_field_visits(inquiry),
    )

    all_snippets: List[str] = []
    all_sources: List[Dict[str, str]] = []
    discovered_urls: List[str] = []
    crawl_stats: Dict[str, Any] = {"pages_crawled": 0, "pages_by_domain": {}}

    async with httpx.AsyncClient(timeout=7.0, follow_redirects=True) as client:
        wiki_task = _fetch_wikipedia_snippets(client, school_name, city)
        news_task = _fetch_news_rss(client, school_name, city)
        bing_task = (
            _fetch_bing_rss(client, school_name, city, official_domain=official_domain)
            if body.use_web_search
            else asyncio.sleep(0, result=([], [], [], {"backend": "off", "provider": "off", "notice": "", "calls": 0, "http_4xx": []}))
        )
        (w_snip, w_src), (n_snip, n_src), (b_snip, b_src, b_urls, search_meta) = await asyncio.gather(wiki_task, news_task, bing_task)
        all_snippets.extend(w_snip + n_snip + b_snip)
        all_sources.extend(w_src + n_src + b_src)
        discovered_urls.extend(b_urls)

        crawl_list = seed_urls + [u for u in discovered_urls if u not in seed_urls]
        c_snip, c_src, detected_site = await _crawl_school_urls(
            client,
            crawl_list,
            official_domain=official_domain,
            stats_out=crawl_stats,
        )
        all_snippets.extend(c_snip)
        all_sources.extend(c_src)

    # Infer city after search + crawl if still empty (prioritizing official site & summary panel)
    if not city:
        priority_snips = [
            s for s in all_snippets
            if s.startswith("[School Summary Panel]")
            or s.startswith("[Search Summary]")
            or (official_domain and official_domain.lower() in s.lower())
        ]
        inferred = _extract_city_fallback(inquiry, snippets=priority_snips or all_snippets, official_domain=official_domain)
        if inferred:
            city = inferred
            city_inferred = True

    # Filter out conflicting-city snippets/sources that are not from the official site or summary panel
    if city:
        filtered_snippets: List[str] = []
        for s in all_snippets:
            is_official_snip = bool(official_domain and official_domain.lower() in s.lower())
            is_panel_snip = s.startswith("[School Summary Panel]") or s.startswith("[Search Summary]")
            if not is_official_snip and not is_panel_snip and _mentions_different_city(s, city):
                continue
            filtered_snippets.append(s)
        all_snippets = filtered_snippets
        all_sources = [
            src for src in all_sources
            if _host_matches_domain(src.get("url") or "", official_domain)
            or not _mentions_different_city(f"{src.get('title') or ''} {src.get('url') or ''}", city)
        ]

    inquiry_for_prompt = dict(inquiry)
    if city and not (inquiry_for_prompt.get("location") or "").strip():
        inquiry_for_prompt["location"] = city

    prompt = _build_insight_prompt(
        inquiry=inquiry_for_prompt,
        field_visits=field_visits,
        snippets=all_snippets,
        offerings=offerings,
        cards=cards,
        website_hint=website_override or detected_site,
        vendor_hint=vendor_hint,
    )

    parsed_ai, model_used, err_msg, g_sources = await _gemini_generate_json(
        prompt,
        use_google_search=bool(body.use_web_search and len(all_snippets) < 3),
    )
    all_sources.extend(g_sources)

    # Deduplicate sources by URL
    seen_u: set = set()
    dedup_sources: List[Dict[str, str]] = []
    for s in all_sources:
        u = (s.get("url") or "").strip()
        if u and u not in seen_u:
            seen_u.add(u)
            dedup_sources.append({"title": s.get("title") or u, "url": u})

    search_backend = (search_meta or {}).get("backend", "fallback")
    search_provider = (search_meta or {}).get("provider") or ("fallback" if search_backend == "fallback" else search_backend)
    insights = _normalize_insights_payload(
        raw_ai=parsed_ai,
        inquiry=inquiry_for_prompt,
        offerings=offerings,
        cards=cards,
        snippets=all_snippets,
        sources=dedup_sources,
        field_visits=field_visits,
        detected_site=website_override or detected_site,
        vendor_hint=vendor_hint,
        model_used=model_used,
        err_msg=err_msg,
        search_backend=search_backend,
        search_notice=(search_meta or {}).get("notice", ""),
        search_provider=search_provider,
        pages_crawled=int(crawl_stats.get("pages_crawled") or 0),
        official_domain=official_domain,
        missing_fields=missing_fields,
        city_inferred=city_inferred,
    )

    save_fields: Dict[str, Any] = {
        "ai_insights": insights,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if website_override:
        save_fields["website"] = website_override
    elif insights["school_profile"].get("website") and not inquiry.get("website"):
        save_fields["website"] = insights["school_profile"]["website"]
    if city_inferred and city and not (inquiry.get("location") or "").strip():
        save_fields["location"] = city

    if debug_out is not None:
        debug_out.update({
            "search_meta": search_meta,
            "crawl_stats": crawl_stats,
            "snippets": all_snippets,
            "sources": dedup_sources,
            "inferred_city": city,
            "city_inferred": city_inferred,
            "official_domain": official_domain,
            "save_fields": save_fields,
        })

    return insights, save_fields


@router.get("/schools/inquiry/{inquiry_id}/ai-insights")
async def get_school_ai_insights(inquiry_id: str, user: dict = Depends(get_current_user)):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not inquiry:
        raise HTTPException(status_code=404, detail="School inquiry not found")
    if not await can_access_school(user, inquiry):
        raise HTTPException(status_code=403, detail="Access denied.")
    cards = await _ensure_default_battlecards()
    field_visits = await _collect_field_visits(inquiry)
    cached = inquiry.get("ai_insights")
    return {
        "inquiry_id": inquiry_id,
        "school_name": inquiry.get("school_name") or "",
        "ai_insights": cached if _is_fresh_insights(cached) else None,
        "field_visits_count": len(field_visits),
        "vendor_battlecards": cards,
    }


@router.post("/schools/inquiry/{inquiry_id}/ai-insights")
async def generate_school_ai_insights(
    inquiry_id: str,
    body: InsightsGenerateBody = InsightsGenerateBody(),
    user: dict = Depends(get_current_user),
):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    inquiry = await db.school_inquiries.find_one({"id": inquiry_id}, {"_id": 0})
    if not inquiry:
        raise HTTPException(status_code=404, detail="School inquiry not found")
    if not await can_access_school(user, inquiry):
        raise HTTPException(status_code=403, detail="Access denied.")

    cached = inquiry.get("ai_insights")
    fresh_cached = _is_fresh_insights(cached)
    website_override = _clean_url(body.website or "")
    vendor_hint = (body.existing_vendor_hint or "").strip()

    # Return cache immediately unless stale pipeline version, force_refresh, or user supplied new hints
    if fresh_cached and not body.force_refresh and not website_override and not vendor_hint:
        return {"ai_insights": cached, "cached": True}

    if fresh_cached and body.force_refresh and not website_override and not vendor_hint:
        gen_ts = cached.get("generated_at") or ""
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(gen_ts.replace("Z", "+00:00"))).total_seconds()
            if 0 <= age < _CACHE_COOLDOWN_SEC and cached.get("status") == "ok":
                return {"ai_insights": cached, "cached": True}
        except Exception:
            pass

    insights, save_fields = await _run_insights_pipeline(inquiry, body)
    await db.school_inquiries.update_one({"id": inquiry_id}, {"$set": save_fields})
    return {"ai_insights": insights, "cached": False}


@router.get("/schools/vendor-battlecards")
async def list_vendor_battlecards(user: dict = Depends(get_current_user)):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    return {"battlecards": await _ensure_default_battlecards()}


@router.post("/schools/vendor-battlecards")
async def add_vendor_battlecard(body: VendorBattlecardCreate, user: dict = Depends(get_current_user)):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    await _ensure_default_battlecards()
    doc = {
        "id": f"vc-{uuid.uuid4().hex[:8]}",
        "vendor_name": body.vendor_name.strip(),
        "aliases": [a.strip().lower() for a in (body.aliases or [body.vendor_name]) if a.strip()],
        "category": body.category.strip() or "STEM / Robotics Vendor",
        "weaknesses": [w.strip() for w in (body.weaknesses or []) if w.strip()],
        "oll_counter_pitch": body.oll_counter_pitch.strip(),
        "is_default": False,
        "created_by": user.get("email") or "",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.vendor_battlecards.insert_one(dict(doc))
    return {"battlecard": doc}


@router.delete("/schools/vendor-battlecards/{card_id}")
async def delete_vendor_battlecard(card_id: str, user: dict = Depends(get_current_user)):
    if not has_school_permission(user):
        raise HTTPException(status_code=403, detail="Access denied.")
    res = await db.vendor_battlecards.delete_one({"id": card_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Battlecard not found")
    return {"deleted": True}
