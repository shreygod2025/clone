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
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import unquote, urljoin, urlparse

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
    "student", "strength", "enrollment", "enrolment", "grades", "established", "founded",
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


def _get_gemini_api_key() -> str:
    return (os.environ.get("GEMINI_API_KEY") or "").strip().strip('"').strip("'")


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


_NON_SCHOOL_HOSTS = (
    "google.", "bing.", "yahoo.", "duckduckgo.", "wikipedia.org",
    "justdial.", "sulekha.", "indiamart.", "shiksha.", "schools.org.in",
    "edustoke.", "icbse.", "schoolmykids.", "univariety.", "careerindia.",
    "targetstudy.", "uniformapp.", "facebook.", "instagram.", "linkedin.",
    "youtube.", "youtu.be", "twitter.", "x.com",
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


def _domain_candidates_from_inquiry(inquiry: dict) -> List[str]:
    """Derive likely school website URLs from explicit fields or non-free contact emails."""
    urls: List[str] = []
    for k in ("website", "school_website"):
        cu = _clean_url(inquiry.get(k) or "")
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


async def _fetch_wikipedia_snippets(client: httpx.AsyncClient, school_name: str, city: str) -> tuple[List[str], List[Dict[str, str]]]:
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    q = f"{school_name} {city}".strip()
    try:
        r = await client.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": q, "srlimit": 2, "format": "json"},
            headers={"User-Agent": _WIKI_UA},
        )
        if r.status_code != 200:
            return snippets, sources
        hits = ((r.json().get("query") or {}).get("search") or [])
        school_tokens, _ = _school_match_tokens(school_name, city)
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
                page_url = ((j.get("content_urls") or {}).get("desktop") or {}).get("page") or ""
                if ext:
                    snippets.append(f"[Wikipedia: {title}] {ext[:1200]}")
                if page_url:
                    sources.append({"title": f"Wikipedia — {title}", "url": page_url})
    except Exception as e:
        logger.debug(f"[school-insights] wiki lookup skipped: {e}")
    return snippets, sources


async def _fetch_news_rss(client: httpx.AsyncClient, school_name: str, city: str) -> tuple[List[str], List[Dict[str, str]]]:
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    q = f'"{school_name}" {city}'.strip()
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


async def _fetch_bing_rss(client: httpx.AsyncClient, school_name: str, city: str) -> tuple[List[str], List[Dict[str, str]], List[str]]:
    """Query public web search (Yahoo India) for school leadership, disclosures, and official website."""
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    scored_urls: List[tuple[int, str]] = []
    seen_links: set = set()
    school_tokens, city_words = _school_match_tokens(school_name, city)
    core_name = " ".join(school_tokens[:3] + city_words[:1]) or school_name
    queries = [
        f"{school_name} {city} principal trustee director".strip(),
        f"{core_name} official website board disclosure students".strip(),
    ]
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "en-IN,en;q=0.9",
    }
    for q in queries:
        try:
            r = await client.get("https://in.search.yahoo.com/search", params={"p": q}, headers=headers)
            if r.status_code != 200:
                continue
            soup = BeautifulSoup(r.text, "lxml")
            for algo in soup.select("div.algo, li div.dd.algo")[:6]:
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
                snip_el = algo.select_one(".compText, p")
                desc = (snip_el.get_text(" ", strip=True) if snip_el else "").strip()
                blob_lower = f"{title} {desc} {link}".lower()
                tok_hits = sum(1 for t in school_tokens if t in blob_lower)
                if school_tokens and tok_hits == 0:
                    continue  # skip off-topic search noise
                city_hit = 1 if (not city_words or any(c in blob_lower for c in city_words)) else 0
                if desc or title:
                    snippets.append(f"[Web: {title[:100]}] {desc[:300]}")
                if link and link.startswith("http") and link not in seen_links:
                    seen_links.add(link)
                    sources.append({"title": title[:80] or link, "url": link})
                    if _sanitize_official_website(link):
                        url_host_and_path = link.lower()
                        domain_hit = 1 if any(t in url_host_and_path for t in school_tokens) else 0
                        if domain_hit or (tok_hits >= 2 and city_hit):
                            score = tok_hits * 2 + domain_hit * 4 + city_hit * 3
                            scored_urls.append((score, link))
        except Exception as e:
            logger.debug(f"[school-insights] web search skipped: {e}")

    scored_urls.sort(key=lambda x: x[0], reverse=True)
    discovered_urls = [u for _, u in scored_urls[:4]]
    return snippets, sources, discovered_urls


def _extract_relevant_html_text(html_text: str, max_chars: int = 1600) -> str:
    soup = BeautifulSoup(html_text, "lxml")
    for tag in soup(["script", "style", "noscript", "svg", "iframe"]):
        tag.decompose()
    lines: List[str] = []
    for el in soup.find_all(["h1", "h2", "h3", "p", "li", "tr", "td"]):
        txt = el.get_text(" ", strip=True)
        if not txt or len(txt) < 12:
            continue
        lines.append(txt)
    # Deduplicate preserving order
    seen: set = set()
    uniq: List[str] = []
    for ln in lines:
        norm = ln[:120].lower()
        if norm in seen:
            continue
        seen.add(norm)
        uniq.append(ln)
    priority = [ln for ln in uniq if any(k in ln.lower() for k in _TEXT_PRIORITY_KEYWORDS)]
    chosen = priority[:30] if len(priority) >= 6 else (priority + [ln for ln in uniq if ln not in priority])[:35]
    joined = "\n".join(chosen)
    return joined[:max_chars]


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


async def _crawl_school_urls(client: httpx.AsyncClient, seed_urls: List[str]) -> tuple[List[str], List[Dict[str, str]], str]:
    """Crawl up to 2 seed domains + 5 high-value subpages (About/Trustees/Disclosure)."""
    snippets: List[str] = []
    sources: List[Dict[str, str]] = []
    detected_site = ""
    subpage_candidates: List[str] = []
    visited: set = set()

    for u in seed_urls[:3]:
        cu = _clean_url(u)
        if not cu or cu in visited:
            continue
        visited.add(cu)
        try:
            r = await client.get(cu, headers={"User-Agent": "Mozilla/5.0"})
            if r.status_code != 200:
                continue
            ctype = (r.headers.get("content-type") or "").lower()
            if "pdf" in ctype or cu.lower().endswith(".pdf"):
                ptxt = _extract_pdf_text(r.content[:1_500_000])
                if ptxt:
                    snippets.append(f"[PDF {cu}]\n{ptxt}")
                    sources.append({"title": f"Document ({urlparse(cu).netloc})", "url": cu})
                continue
            if "html" not in ctype:
                continue
            if not detected_site:
                cand_site = _sanitize_official_website(f"{urlparse(str(r.url)).scheme}://{urlparse(str(r.url)).netloc}")
                if cand_site:
                    detected_site = cand_site
            html_str = r.text[:300_000]
            soup = BeautifulSoup(html_str, "lxml")
            page_title = (soup.title.string or "").strip() if soup.title and soup.title.string else urlparse(cu).netloc
            txt = _extract_relevant_html_text(html_str, max_chars=1400)
            if txt:
                snippets.append(f"[Page: {page_title} ({cu})]\n{txt}")
                sources.append({"title": page_title[:80], "url": str(r.url)})
            base_host = urlparse(str(r.url)).netloc.lower()
            for a in soup.find_all("a", href=True):
                href = (a.get("href") or "").strip()
                label = (a.get_text(" ", strip=True) or "").lower()
                if not href or href.startswith(("mailto:", "tel:", "javascript:", "#")):
                    continue
                abs_url = urljoin(str(r.url), href)
                if urlparse(abs_url).netloc.lower() != base_host:
                    continue
                if any(k in abs_url.lower() or k in label for k in _HIGH_VALUE_LINK_KEYWORDS):
                    if abs_url not in visited and abs_url not in subpage_candidates:
                        subpage_candidates.append(abs_url)
        except Exception as e:
            logger.debug(f"[school-insights] crawl seed {cu} skipped: {e}")

    async def _fetch_sub(sub_u: str):
        if sub_u in visited:
            return
        visited.add(sub_u)
        try:
            r = await client.get(sub_u, headers={"User-Agent": "Mozilla/5.0"})
            if r.status_code != 200:
                return
            ctype = (r.headers.get("content-type") or "").lower()
            if "pdf" in ctype or sub_u.lower().endswith(".pdf"):
                ptxt = _extract_pdf_text(r.content[:1_500_000])
                if ptxt:
                    snippets.append(f"[Disclosure PDF ({sub_u})]\n{ptxt}")
                    sources.append({"title": f"PDF ({sub_u.split('/')[-1][:40]})", "url": sub_u})
            elif "html" in ctype:
                html_str = r.text[:250_000]
                txt = _extract_relevant_html_text(html_str, max_chars=1300)
                if txt:
                    snippets.append(f"[Subpage ({sub_u})]\n{txt}")
                    sources.append({"title": sub_u.split("/")[-1][:50] or sub_u, "url": sub_u})
        except Exception:
            pass

    if subpage_candidates:
        await asyncio.gather(*[_fetch_sub(u) for u in subpage_candidates[:5]])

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
                "maxOutputTokens": 2400,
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
    if not low:
        return None
    for card in cards:
        names = [card.get("vendor_name") or "", *(card.get("aliases") or [])]
        if any(a.strip().lower() in low for a in names if a and len(a.strip()) >= 3):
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

    if not raw_ai:
        # Zero-token deterministic fallback
        recs = _rule_based_recommendations(inquiry, crm_board, crm_students, matched_card, offerings)
        return {
            "status": "fallback",
            "mode_label": "Web + CRM Summary",
            "notice": err_msg or "Showing live CRM/field + scraped public clues and portfolio matching.",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "model_used": "internal",
            "school_profile": {
                "website": detected_site or "",
                "board": crm_board or "Not publicly confirmed",
                "affiliation_no": "",
                "student_count": str(crm_students) if crm_students else "Not publicly listed",
                "grades_offered": "",
                "established_year": "",
                "fees_note": inquiry.get("fee_range") or "",
                "summary_history": (snippets[0][:400] if snippets else "No public web summary captured yet. Paste the official school website above to extract deeper site details."),
            },
            "key_people": {
                "trustee_director": [],
                "principal": [],
                "coordinator": [],
                "computer_teacher": [],
            },
            "existing_vendor": {
                "vendor_name": (matched_card or {}).get("vendor_name") or vendor_hint or "Not detected yet",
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
            "sources": sources[:10],
        }

    sp = raw_ai.get("school_profile") or {}
    kp = raw_ai.get("key_people") or {}
    ev = raw_ai.get("existing_vendor") or {}

    def _norm_people(val) -> List[Dict[str, Any]]:
        if not isinstance(val, list):
            return []
        out = []
        for p in val[:6]:
            if isinstance(p, dict) and (p.get("name") or "").strip():
                out.append({
                    "name": str(p.get("name") or "").strip(),
                    "role": str(p.get("role") or "").strip(),
                    "background_history": str(p.get("background_history") or "").strip(),
                    "contact_if_public": str(p.get("contact_if_public") or "").strip(),
                    "source": str(p.get("source") or "Public web / CRM").strip(),
                })
        return out

    # Enrich detected vendor with Battlecard weaknesses if AI matched or left thin
    ev_name = str(ev.get("vendor_name") or "").strip()
    ev_card = _match_battlecard(ev_name, cards) or matched_card
    weaknesses = [str(w).strip() for w in (ev.get("weaknesses") or []) if str(w).strip()]
    if ev_card:
        for bw in (ev_card.get("weaknesses") or []):
            if bw not in weaknesses:
                weaknesses.append(bw)

    raw_recs = raw_ai.get("recommended_offerings") or []
    norm_recs: List[Dict[str, Any]] = []
    for r in raw_recs:
        if not isinstance(r, dict):
            continue
        oid = str(r.get("offering_id") or "").strip()
        if oid not in by_id:
            # Fuzzy title fallback
            ttl = str(r.get("title") or "").lower()
            match_o = next((o for o in offerings if o["title"].lower() in ttl or ttl in o["title"].lower()), None)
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
            "priority": str(r.get("priority") or "High"),
            "why_it_fits": str(r.get("why_it_fits") or "").strip(),
            "pitch_angle": str(r.get("pitch_angle") or "").strip(),
        })
    if not norm_recs:
        norm_recs = _rule_based_recommendations(
            inquiry,
            str(sp.get("board") or crm_board),
            str(sp.get("student_count") or crm_students),
            ev_card,
            offerings,
        )

    return {
        "status": "ok",
        "mode_label": "Web + CRM Intelligence",
        "notice": "",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_used": "ai",
        "school_profile": {
            "website": _sanitize_official_website(sp.get("website") or "") or _sanitize_official_website(detected_site) or "",
            "board": str(sp.get("board") or crm_board or "Unknown"),
            "affiliation_no": str(sp.get("affiliation_no") or ""),
            "student_count": str(sp.get("student_count") or crm_students or "Not publicly listed"),
            "grades_offered": str(sp.get("grades_offered") or ""),
            "established_year": str(sp.get("established_year") or ""),
            "fees_note": str(sp.get("fees_note") or inquiry.get("fee_range") or ""),
            "summary_history": str(sp.get("summary_history") or "").strip(),
        },
        "key_people": {
            "trustee_director": _norm_people(kp.get("trustee_director")),
            "principal": _norm_people(kp.get("principal")),
            "coordinator": _norm_people(kp.get("coordinator")),
            "computer_teacher": _norm_people(kp.get("computer_teacher")),
        },
        "existing_vendor": {
            "vendor_name": ev_name or (ev_card or {}).get("vendor_name") or "Not publicly detected",
            "category": str(ev.get("category") or (ev_card or {}).get("category") or ""),
            "confidence": str(ev.get("confidence") or ("high" if ev_card else "low")),
            "evidence": str(ev.get("evidence") or (vendor_hint if vendor_hint else "")),
            "weaknesses": weaknesses[:6],
            "counter_pitch": str(ev.get("counter_pitch") or (ev_card or {}).get("oll_counter_pitch") or ""),
        },
        "recommended_offerings": norm_recs[:5],
        "public_highlights": [str(h).strip() for h in (raw_ai.get("public_highlights") or []) if str(h).strip()][:6],
        "meeting_strategy": [str(m).strip() for m in (raw_ai.get("meeting_strategy") or []) if str(m).strip()][:5],
        "sources": sources[:12],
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
        {"name": c.get("name"), "role": c.get("role"), "email": c.get("email")}
        for c in (inquiry.get("school_contacts") or []) if isinstance(c, dict)
    ]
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
    web_blob = "\n\n".join(snippets)[:6500] or "(No web snippets crawled; rely on verified public knowledge of this school + internal CRM context.)"

    return (
        "ROLE: You are OLL's Senior B2B School Intelligence Analyst. OLL sells Robotics, AI, Coding and Financial Literacy "
        "programs (books, kits, trainers, competitions) to K-12 schools in India. Build a pre-meeting dossier that helps a "
        "sales rep walk into THIS school, speak to the RIGHT decision maker, and pitch the RIGHT offering.\n\n"
        "HOW TO READ THE INPUT (priority order of trust):\n"
        "  a) INTERNAL_CRM_CONTEXT + field_visits = first-hand facts from our own team. Trust these most.\n"
        "  b) The school's OWN website pages and PDFs (Mandatory Public Disclosure, SMC / Management Committee lists, About, Faculty).\n"
        "  c) Third-party snippets (LinkedIn, news, directories, Wikipedia). Use them, but treat them as weaker evidence.\n"
        "  If sources conflict, prefer the higher-priority source and the more recent one.\n\n"
        "STRICT ACCURACY RULES:\n"
        "1. NO HALLUCINATION: Never invent names, phone numbers, emails, affiliation numbers, student counts, fees or years. "
        "Every person and number you output must appear in the input text. If a role is not found, return [] for that role. "
        "If a field is unknown, return \"\" (or \"Not publicly listed\" for student_count).\n"
        "2. SAME-SCHOOL CHECK: Many Indian schools share names (e.g. a trust running a Public School, an International School and a "
        "College under one brand). Only use facts that clearly belong to THIS school name in THIS city. Facts that belong to a sister "
        "institution of the same trust may be used ONLY if you label them in background_history, e.g. \"(Principal of sister unit: "
        "Vidya Bhawan Public School)\". Drop people from a different city or an unrelated school.\n"
        "3. PEOPLE: De-duplicate people (same name = one entry). Put the person under the best-fitting bucket: trustee_director "
        "(Chairman, Trustee, President, Secretary of trust, Director, Founder, Correspondent, Managing Committee), principal "
        "(Principal, Vice Principal, Headmistress/Headmaster), coordinator (Academic / Wing / Activity / STEM / Exam Coordinator), "
        "computer_teacher (Computer / ICT / IT / Robotics / ATL in-charge / STEM teacher). In background_history write 1 short, "
        "sales-useful line (tenure, qualification, past school, awards, interests) using only the input. contact_if_public only if a "
        "phone/email for that exact person is in the input. source = short source label (e.g. \"School website - About\", "
        "\"SMC PDF\", \"LinkedIn\", \"CRM field visit\").\n"
        "4. BOARD & SIZE: board must be one of CBSE, ICSE, ISC, IB, IGCSE/Cambridge, State Board, or a combination, based on "
        "evidence (affiliation number, 'affiliated to', disclosure PDF). student_count: use a published number or a clear "
        "range from CRM; never guess from building size.\n"
        "5. EXISTING VENDOR: Look for vendor or lab clues (Atal Tinkering Lab, robotics/STEM lab names, kit brands, computer "
        "textbook publishers, edtech partners) in the website, field visits, notes and existing_vendor_hint. If a VENDOR_BATTLECARDS "
        "entry matches, reuse its weaknesses and counter_pitch, adapted to this school. confidence = high only with direct "
        "evidence, medium for indirect clues (e.g. ATL lab exists but vendor unnamed), low when nothing found. If nothing is found, "
        "vendor_name = \"Not publicly detected\" and weaknesses should be the 2-3 most likely gaps for a school of this board/size "
        "that the rep should verify in the meeting (phrase them as things to confirm).\n"
        "6. RECOMMENDATIONS: Recommend 3-5 offerings, ONLY using offering_id values that exist verbatim in OLL_PORTFOLIO. Rank by "
        "fit: board (CBSE/NEP schools -> AI & Coding curriculum; schools with an ATL -> lab activation), size and fee tier "
        "(premium schools -> labs/centers of excellence; budget schools -> per-student books and kits), stated interests in CRM "
        "notes / field visits, and the vendor gap. why_it_fits must cite a specific fact about THIS school. pitch_angle = one "
        "sentence the rep can say out loud to the principal or trustee.\n"
        "7. MEETING STRATEGY: 3-5 concrete, school-specific steps: who to target first and why (decision maker vs influencer), the "
        "opening hook (a recent achievement / event / news item from the input), 1-2 discovery questions to ask (vendor, "
        "student strength per wing, lab usage, budget cycle), likely objection + how to handle it, and the next step to propose "
        "(demo, proposal, lab visit, IIT Bombay Techfest participation). Do not write generic advice.\n"
        "8. PUBLIC HIGHLIGHTS: up to 6 short factual bullets (awards, rankings, labs, events, competitions, news) with year if "
        "available. No marketing fluff.\n"
        "9. summary_history: 2-4 factual sentences (founding year, trust/society, campus, academic focus, reputation). Write it "
        "for a sales rep, not a brochure.\n"
        "10. Keep each text field short and crisp. Return ONLY valid JSON matching the exact schema below - no markdown, no comments.\n\n"
        f"INTERNAL_CRM_CONTEXT:\n{json.dumps(internal_ctx, ensure_ascii=False)}\n\n"
        f"SCRAPED_WEB_AND_PUBLIC_SNIPPETS:\n{web_blob}\n\n"
        f"VENDOR_BATTLECARDS:\n{json.dumps(battlecard_compact, ensure_ascii=False)}\n\n"
        f"OLL_PORTFOLIO:\n{json.dumps(portfolio_compact, ensure_ascii=False)}\n\n"
        "OUTPUT JSON SCHEMA:\n"
        "{\n"
        '  "school_profile": {\n'
        '    "website": "official school website URL only, or empty string if unknown (never google/directory links)",\n'
        '    "board": "CBSE / ICSE / IB / State / etc.",\n'
        '    "affiliation_no": "string",\n'
        '    "student_count": "e.g. ~1,200 (or Not publicly listed)",\n'
        '    "grades_offered": "e.g. Nursery to Grade 12",\n'
        '    "established_year": "string",\n'
        '    "fees_note": "string",\n'
        '    "summary_history": "2-4 sentences on trust/school background, history, campus reputation, and academic focus"\n'
        "  },\n"
        '  "key_people": {\n'
        '    "trustee_director": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "principal": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "coordinator": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}],\n'
        '    "computer_teacher": [{"name": "", "role": "", "background_history": "", "contact_if_public": "", "source": ""}]\n'
        "  },\n"
        '  "public_highlights": ["short factual bullet with year, e.g. 2025: Won state robotics championship"],\n'
        '  "existing_vendor": {\n'
        '    "vendor_name": "Detected vendor or Not publicly detected",\n'
        '    "category": "Robotics kits / ATL lab / Computer textbooks / Edtech platform / etc.",\n'
        '    "confidence": "high | medium | low",\n'
        '    "evidence": "Exact clue and where it was found (website page, PDF, field visit, CRM note)",\n'
        '    "weaknesses": ["2-4 specific gaps vs OLL, or things to verify in meeting if vendor unknown"],\n'
        '    "counter_pitch": "1-2 sentences: how OLL replaces or upgrades them for THIS school"\n'
        "  },\n"
        '  "recommended_offerings": [\n'
        '    {"offering_id": "must-match-OLL_PORTFOLIO-id", "title": "", "priority": "High|Medium", "why_it_fits": "cite a fact about this school", "pitch_angle": "one line to say to the principal/trustee"}\n'
        "  ],\n"
        '  "meeting_strategy": ["3-5 school-specific steps: who to target, opening hook, discovery questions, objection handling, next step"]\n'
        "}"
    )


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
    return {
        "inquiry_id": inquiry_id,
        "school_name": inquiry.get("school_name") or "",
        "ai_insights": inquiry.get("ai_insights") or None,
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
    website_override = _clean_url(body.website or "")
    vendor_hint = (body.existing_vendor_hint or "").strip()

    # Return cache immediately unless force_refresh or user supplied new website/vendor hint
    if cached and not body.force_refresh and not website_override and not vendor_hint:
        return {"ai_insights": cached, "cached": True}

    if cached and body.force_refresh and not website_override and not vendor_hint:
        gen_ts = cached.get("generated_at") or ""
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(gen_ts.replace("Z", "+00:00"))).total_seconds()
            if 0 <= age < _CACHE_COOLDOWN_SEC and cached.get("status") == "ok":
                return {"ai_insights": cached, "cached": True}
        except Exception:
            pass

    school_name = (inquiry.get("school_name") or "").strip()
    city = (inquiry.get("location") or inquiry.get("address") or inquiry.get("state") or "").strip()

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

    async with httpx.AsyncClient(timeout=7.0, follow_redirects=True) as client:
        wiki_task = _fetch_wikipedia_snippets(client, school_name, city)
        news_task = _fetch_news_rss(client, school_name, city)
        bing_task = _fetch_bing_rss(client, school_name, city) if body.use_web_search else asyncio.sleep(0, result=([], [], []))
        (w_snip, w_src), (n_snip, n_src), (b_snip, b_src, b_urls) = await asyncio.gather(wiki_task, news_task, bing_task)
        all_snippets.extend(w_snip + n_snip + b_snip)
        all_sources.extend(w_src + n_src + b_src)
        discovered_urls.extend(b_urls)

        crawl_list = seed_urls + [u for u in discovered_urls if u not in seed_urls]
        c_snip, c_src, detected_site = await _crawl_school_urls(client, crawl_list)
        all_snippets.extend(c_snip)
        all_sources.extend(c_src)

    prompt = _build_insight_prompt(
        inquiry=inquiry,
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

    insights = _normalize_insights_payload(
        raw_ai=parsed_ai,
        inquiry=inquiry,
        offerings=offerings,
        cards=cards,
        snippets=all_snippets,
        sources=dedup_sources,
        field_visits=field_visits,
        detected_site=website_override or detected_site,
        vendor_hint=vendor_hint,
        model_used=model_used,
        err_msg=err_msg,
    )

    save_fields: Dict[str, Any] = {
        "ai_insights": insights,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if website_override:
        save_fields["website"] = website_override
    elif insights["school_profile"].get("website") and not inquiry.get("website"):
        save_fields["website"] = insights["school_profile"]["website"]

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
