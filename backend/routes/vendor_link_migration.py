"""Idempotent rewrite of retired vendor-panel hosts stored in Mongo.

Human-facing pages (tracking, login, panel) → new Vercel panel; file/API
paths (/api/...) → new vendor API host (Vercel serves only the SPA).
"""
import logging
import os
import re

from .shared import db

PANEL = os.environ.get("PO_TRACKING_URL", "https://vendor-panel-1rt3.vercel.app").rstrip("/")
_DEFAULT_API_HOST = "https://vendor-panel-5bd72.containers.snapdeploy.app"
_RETIRED = ("vendorplus-4.emergent.host", "oll-procure.preview.emergentagent.com", "vendor-panel-6kjc.onrender.com")
_RAW_VENDOR_PUBLIC = os.environ.get("VENDOR_PUBLIC_API", "").strip()
_RAW_PO_API = os.environ.get("PO_API_BASE_URL", "").strip()
_CANDIDATE_API = (
    _RAW_VENDOR_PUBLIC
    if _RAW_VENDOR_PUBLIC and not any(h in _RAW_VENDOR_PUBLIC for h in _RETIRED)
    else _RAW_PO_API if _RAW_PO_API and not any(h in _RAW_PO_API for h in _RETIRED)
    else _DEFAULT_API_HOST
)
API_HOST = re.sub(r"/api/.*$", "", _CANDIDATE_API)
OLD = r"(?:https?://)?(?:vendorplus-4\.emergent\.host|oll-procure\.preview\.emergentagent\.com|vendor-panel-6kjc\.onrender\.com)"
_API_RE = re.compile(OLD + r"(?=/api/)")
_PAGE_RE = re.compile(r"(?:https?://)?(?:vendorplus-4\.emergent\.host|oll-procure\.preview\.emergentagent\.com)")
COLLECTIONS = ["shop_orders", "shop_product_overrides", "support_queries", "school_expenses",
               "shop_purchase_orders", "school_inquiries", "schools", "email_templates", "settings"]


def rewrite(value):
    if isinstance(value, str):
        api_host = API_HOST.split("://", 1)[1] if "weserv.nl" in value else API_HOST
        if any(h in value for h in ("vendorplus-4", "oll-procure", "vendor-panel-6kjc.onrender.com")):
            return _PAGE_RE.sub(PANEL, _API_RE.sub(api_host, value))
        return value
    if isinstance(value, list):
        return [rewrite(v) for v in value]
    if isinstance(value, dict):
        return {k: rewrite(v) for k, v in value.items()}
    return value


async def migrate_vendor_links() -> int:
    changed = 0
    for name in COLLECTIONS:
        coll = db[name]
        async for doc in coll.find({}):
            new = {k: rewrite(v) for k, v in doc.items() if k != "_id"}
            diff = {k: v for k, v in new.items() if v != doc.get(k)}
            if diff:
                await coll.update_one({"_id": doc["_id"]}, {"$set": diff})
                changed += 1
    if changed:
        logging.info("[vendor-link-migration] rewrote %d docs", changed)
    return changed
