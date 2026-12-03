"""
Admin API Keys, Service Keys, and External Schools API routes.
Endpoints: /admin/api-keys/*, /admin/service-api-keys/*, /external/*
"""
from fastapi import APIRouter, Depends, HTTPException, Query, Header
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime, timezone, timedelta
import uuid
import resend
import os
import asyncio
import secrets

from .shared import db, get_current_user
from config import SENDER_EMAIL

# Inline resend helpers (same logic as server.py)
async def get_resend_api_key():
    """Get Resend API key from database or environment"""
    try:
        import logging
        resend_doc = await db.service_api_keys.find_one({"service": "resend"}, {"_id": 0})
        if resend_doc and resend_doc.get("api_key"):
            return resend_doc["api_key"]
    except Exception as e:
        import logging; logging.warning(f"Failed to get Resend key from DB: {e}")
    return os.environ.get("RESEND_API_KEY", "")

async def ensure_resend_api_key():
    """Ensure Resend API key is set from DB or env"""
    key = await get_resend_api_key()
    if key:
        resend.api_key = key
    return bool(key)


ALLOWED_EXTERNAL_PERMISSIONS = {
    "schools:read",
    "schools:write",
    "tickets:read",
    "tickets:write",
}

_EXTERNAL_SCHOOL_PROJECTION = {
    "_id": 0,
    "id": 1,
    "school_name": 1,
    "status": 1,
    "contact_name": 1,
    "phone": 1,
    "email": 1,
    "designation": 1,
    "location": 1,
    "state": 1,
    "address": 1,
    "city": 1,
    "latitude": 1,
    "longitude": 1,
    "geofence_radius": 1,
    "assigned_to": 1,
    "relationship_manager": 1,
    "relationship_manager_name": 1,
    "board": 1,
    "student_count": 1,
    "school_type": 1,
    "created_at": 1,
    "updated_at": 1,
    "converted_at": 1,
}

_EXTERNAL_ACTIVE_SCHOOL_PROJECTION = {
    "_id": 0,
    "school_name": 1,
    "address": 1,
    "location": 1,
    "city": 1,
    "state": 1,
    "latitude": 1,
    "longitude": 1,
    "contact_name": 1,
    "phone": 1,
    "email": 1,
    "board": 1,
    "status": 1,
}

_EXTERNAL_TICKET_PROJECTION = {
    "_id": 0,
    "id": 1,
    "subject": 1,
    "status": 1,
    "priority": 1,
    "query_type": 1,
    "related_to": 1,
    "query_details": 1,
    "message": 1,
    "school_id": 1,
    "school_name": 1,
    "name": 1,
    "email": 1,
    "phone": 1,
    "assigned_to_name": 1,
    "comments": 1,
    "created_at": 1,
    "updated_at": 1,
}


async def _record_external_key_usage(api_key: str):
    try:
        await db.external_api_keys.update_one(
            {"key": api_key},
            {"$set": {"last_used_at": datetime.now(timezone.utc).isoformat()}, "$inc": {"usage_count": 1}},
        )
    except Exception:
        pass


async def verify_external_api_key(api_key: str = Header(None, alias="X-API-Key")):
    """Verify external API key from header"""
    api_key = (api_key or "").strip()
    if not api_key:
        raise HTTPException(status_code=401, detail="API key required. Use X-API-Key header.")
    key_doc = await db.external_api_keys.find_one({"key": api_key, "is_active": True}, {"_id": 0})
    if not key_doc:
        raise HTTPException(status_code=401, detail="Invalid or inactive API key")
    asyncio.create_task(_record_external_key_usage(api_key))
    return key_doc


def require_permission(api_key_data: dict, required: str):
    """Enforce that the API key doc has the given permission scope."""
    perms = api_key_data.get("permissions") or []
    if required not in perms:
        raise HTTPException(
            status_code=403,
            detail=f"API key missing '{required}' permission. Contact your admin to add it."
        )

router = APIRouter()

@router.post("/admin/api-keys/generate")
async def generate_external_api_key(data: dict, user: dict = Depends(get_current_user)):
    """Generate a new external API key for accessing school data"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    # Generate a secure API key
    api_key = f"oll_sk_{secrets.token_urlsafe(32)}"
    
    key_doc = {
        "id": str(uuid.uuid4()),
        "key": api_key,
        "name": data.get("name", "External API Key"),
        "description": data.get("description", ""),
        "permissions": data.get("permissions", ["schools:read"]),  # schools:read, schools:write
        "created_by": user.get("email"),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "last_used_at": None,
        "usage_count": 0,
        "is_active": True,
        "rate_limit": data.get("rate_limit", 1000),  # requests per day
        "allowed_ips": data.get("allowed_ips", []),  # empty = all IPs allowed
    }
    
    await db.external_api_keys.insert_one(key_doc)
    
    return {
        "message": "API key generated successfully",
        "api_key": api_key,
        "name": key_doc["name"],
        "id": key_doc["id"],
        "note": "Save this key securely. It won't be shown again."
    }


@router.get("/admin/api-keys")
async def list_external_api_keys(user: dict = Depends(get_current_user)):
    """List all external API keys (keys are masked)"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    keys = await db.external_api_keys.find({}, {"_id": 0}).to_list(100)
    
    # Mask the actual keys
    for key in keys:
        if key.get("key"):
            key["key"] = key["key"][:12] + "..." + key["key"][-4:]
    
    return keys


@router.patch("/admin/api-keys/{key_id}")
async def update_external_api_key(key_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update an external API key (activate/deactivate, permissions, name, etc.)"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    update_data = {}
    if "is_active" in data:
        update_data["is_active"] = bool(data["is_active"])
    if "name" in data:
        update_data["name"] = data["name"]
    if "description" in data:
        update_data["description"] = data["description"]
    if "rate_limit" in data:
        update_data["rate_limit"] = data["rate_limit"]
    if "permissions" in data:
        raw_perms = data["permissions"]
        if not isinstance(raw_perms, list) or len(raw_perms) == 0:
            raise HTTPException(status_code=400, detail="permissions must be a non-empty list")
        valid_perms = [p for p in raw_perms if p in ALLOWED_EXTERNAL_PERMISSIONS]
        if not valid_perms:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid permissions. Allowed: {sorted(ALLOWED_EXTERNAL_PERMISSIONS)}",
            )
        # Preserve order while deduplicating
        update_data["permissions"] = list(dict.fromkeys(valid_perms))
    
    if update_data:
        await db.external_api_keys.update_one({"id": key_id}, {"$set": update_data})
    
    return {"message": "API key updated successfully", "updated": update_data}


@router.get("/admin/api-keys/{key_id}/test")
async def test_external_api_key(key_id: str, user: dict = Depends(get_current_user)):
    """Test an external API key by fetching sample school data with it"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    key_doc = await db.external_api_keys.find_one({"id": key_id}, {"_id": 0})
    if not key_doc:
        raise HTTPException(status_code=404, detail="API key not found")
    if not key_doc.get("is_active"):
        return {"success": False, "error": "API key is inactive"}
    
    # Fetch sample active schools using the key
    schools = await db.school_inquiries.find(
        {"status": {"$in": ["active", "converted", "renewed"]}},
        {"_id": 0, "school_name": 1, "address": 1, "location": 1, "latitude": 1, "longitude": 1, "contact_name": 1, "phone": 1}
    ).limit(3).to_list(3)

    sample = [{
        "school_name": s.get("school_name") or "",
        "address": s.get("address") or "",
        "city": s.get("location") or "",
        "latitude": s.get("latitude"),
        "longitude": s.get("longitude"),
        "contact_person": s.get("contact_name") or "",
        "contact_phone": s.get("phone") or "",
    } for s in schools]

    return {
        "success": True,
        "key_name": key_doc.get("name"),
        "count_active_schools": await db.school_inquiries.count_documents({"status": {"$in": ["active", "converted", "renewed"]}}),
        "sample": sample
    }


@router.get("/admin/api-keys/{key_id}/reveal")
async def reveal_external_api_key(key_id: str, user: dict = Depends(get_current_user)):
    """Return the full unmasked API key so the admin can re-copy it."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    key_doc = await db.external_api_keys.find_one({"id": key_id}, {"_id": 0, "key": 1, "name": 1})
    if not key_doc:
        raise HTTPException(status_code=404, detail="API key not found")
    return {"key": key_doc["key"], "name": key_doc.get("name", "")}


@router.delete("/admin/api-keys/{key_id}")
async def delete_external_api_key(key_id: str, user: dict = Depends(get_current_user)):
    """Delete an external API key"""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    await db.external_api_keys.delete_one({"id": key_id})
    return {"message": "API key deleted successfully"}


# ========================
# SERVICE API KEYS (Resend, etc.)
# ========================

@router.get("/admin/service-api-keys")
async def get_service_api_keys(user: dict = Depends(get_current_user)):
    """Get service API keys (masked for security)"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin only")
    
    result = {}
    
    # Get Resend API key from database (or fall back to env)
    resend_doc = await db.service_api_keys.find_one({"service": "resend"}, {"_id": 0})
    if resend_doc and resend_doc.get("api_key"):
        key = resend_doc["api_key"]
        result["resend_api_key"] = True
        result["resend_api_key_masked"] = f"{key[:8]}...{key[-4:]}" if len(key) > 12 else "****"
    else:
        # Fall back to environment variable
        env_key = os.environ.get("RESEND_API_KEY", "")
        if env_key:
            result["resend_api_key"] = True
            result["resend_api_key_masked"] = f"{env_key[:8]}...{env_key[-4:]}" if len(env_key) > 12 else "****"
        else:
            result["resend_api_key"] = False
            result["resend_api_key_masked"] = None
    
    return result

@router.post("/admin/service-api-keys/resend")
async def save_resend_api_key(data: dict, user: dict = Depends(get_current_user)):
    """Save Resend API key"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin only")
    
    api_key = data.get("api_key", "").strip()
    if not api_key:
        raise HTTPException(status_code=400, detail="API key is required")
    
    if not api_key.startswith("re_"):
        raise HTTPException(status_code=400, detail="Invalid Resend API key format")
    
    # Test the API key by initializing Resend
    try:
        resend.api_key = api_key
        # We can't easily test without sending an email, so just validate format
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid API key: {str(e)}")
    
    # Save to database
    await db.service_api_keys.update_one(
        {"service": "resend"},
        {
            "$set": {
                "service": "resend",
                "api_key": api_key,
                "updated_by": user.get("email"),
                "updated_at": datetime.now(timezone.utc).isoformat()
            }
        },
        upsert=True
    )
    
    # Also update the runtime resend instance
    resend.api_key = api_key
    
    return {"message": "Resend API key saved successfully", "success": True}


@router.post("/admin/service-api-keys/resend/test")
async def test_resend_email(data: dict, user: dict = Depends(get_current_user)):
    """Send a test email to verify Resend API key works (detects test vs production key)"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Admin only")

    test_to = data.get("to_email", user.get("email", ""))
    if not test_to:
        raise HTTPException(status_code=400, detail="Recipient email required")

    await ensure_resend_api_key()
    if not resend.api_key:
        return {"success": False, "error": "No Resend API key configured. Go to Settings > API Keys to add one."}

    key_masked = f"{resend.api_key[:8]}...{resend.api_key[-4:]}" if len(resend.api_key) > 12 else "****"
    try:
        email_response = await asyncio.to_thread(resend.Emails.send, {
            "from": SENDER_EMAIL,
            "to": [test_to],
            "subject": "OLL - Test Email",
            "html": "<h2>Test Email from OLL</h2><p>If you received this, your Resend email integration is working correctly.</p>"
        })
        email_id = email_response.get("id") if isinstance(email_response, dict) else str(email_response)
        return {
            "success": True,
            "message": f"Test email sent to {test_to}",
            "email_id": email_id,
            "key_used": key_masked,
            "key_type": "production"
        }
    except Exception as e:
        error_msg = str(e)
        is_test_key = "testing" in error_msg.lower() or "test" in error_msg.lower()
        return {
            "success": False,
            "error": error_msg,
            "key_used": key_masked,
            "key_type": "test (restricted)" if is_test_key else "unknown",
            "fix_instructions": (
                "Your Resend API key is a TEST key. Test keys can only send emails to the account owner's email. "
                "To fix: 1) Go to https://resend.com/api-keys  2) Create a new API key with 'Sending access' permission  "
                "3) Make sure your sending domain (oll.co) is verified at https://resend.com/domains  "
                "4) Update the key in OLL Admin > Settings > API Keys"
            ) if is_test_key else f"Email send failed: {error_msg}"
        }


# ========================
# EXTERNAL API ENDPOINTS (Protected by API Key)
# ========================

@router.get("/external/schools")
async def external_get_schools(
    status: Optional[str] = None,
    city: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
    api_key_data: dict = Depends(verify_external_api_key)
):
    """
    External API to get school data.
    
    Headers required:
        X-API-Key: your_api_key
    
    Query params:
        status: Filter by status (new, contacted, meeting_scheduled, meeting_done, converted, active, renewal_meeting, renewed, lost)
        city: Filter by city
        limit: Number of records (default 100, max 500)
        offset: Pagination offset
    
    Returns:
        List of schools with contact details, relationship manager, and stage info
    """
    # Build query
    query = {}
    if status:
        query["status"] = status
    if city:
        # Search in 'location' field (which contains city name)
        query["location"] = {"$regex": city, "$options": "i"}
    
    # Limit max results
    limit = min(limit, 500)
    
    # Fetch only lightweight school fields (excludes massive onboarding_workflow blobs)
    # and run count in parallel to keep latency well under 1s.
    schools, total = await asyncio.gather(
        db.school_inquiries.find(query, _EXTERNAL_SCHOOL_PROJECTION).skip(offset).limit(limit).to_list(limit),
        db.school_inquiries.count_documents(query),
    )
    
    # Get relationship managers info
    rm_ids = list(set([s.get("assigned_to") or s.get("relationship_manager") for s in schools if s.get("assigned_to") or s.get("relationship_manager")]))
    rm_map = {}
    if rm_ids:
        rms = await db.team_users.find({"id": {"$in": rm_ids}}, {"_id": 0, "id": 1, "name": 1, "email": 1, "phone": 1}).to_list(100)
        rm_map = {rm["id"]: rm for rm in rms}
    
    # Format response
    result = []
    for school in schools:
        rm_id = school.get("assigned_to") or school.get("relationship_manager")
        rm_info = rm_map.get(rm_id, {})
        
        result.append({
            "id": school.get("id"),
            "school_name": school.get("school_name"),
            "status": school.get("status"),
            "stage": school.get("status"),  # alias for status
            
            # Contact details
            "contact": {
                "name": school.get("contact_name"),
                "phone": school.get("phone"),
                "email": school.get("email"),
                "designation": school.get("designation"),
            },
            
            # Location
            "location": {
                "city": school.get("location"),  # 'location' field contains city
                "state": school.get("state"),
                "address": school.get("address"),
                "area": school.get("city"),  # some schools may have 'city' as area
                "latitude": school.get("latitude"),
                "longitude": school.get("longitude"),
                "geofence_radius": school.get("geofence_radius", 500),
            },
            
            # Relationship Manager
            "relationship_manager": {
                "id": rm_id,
                "name": rm_info.get("name") or school.get("relationship_manager_name"),
                "email": rm_info.get("email"),
                "phone": rm_info.get("phone"),
            } if rm_id else None,
            
            # School details
            "school_details": {
                "board": school.get("board"),
                "student_count": school.get("student_count"),
                "type": school.get("school_type"),
            },
            
            # Dates
            "created_at": school.get("created_at"),
            "updated_at": school.get("updated_at"),
            "converted_at": school.get("converted_at"),
        })
    
    return {
        "data": result,
        "pagination": {
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": offset + limit < total
        }
    }


@router.get("/external/schools/stats/summary")
async def external_get_schools_stats(
    api_key_data: dict = Depends(verify_external_api_key)
):
    """Get summary statistics of schools"""
    pipeline = [
        {"$group": {"_id": "$status", "count": {"$sum": 1}}},
        {"$sort": {"count": -1}}
    ]
    
    status_counts = await db.school_inquiries.aggregate(pipeline).to_list(20)
    
    total = sum([s["count"] for s in status_counts])
    
    return {
        "total_schools": total,
        "by_status": {s["_id"]: s["count"] for s in status_counts if s["_id"]},
        "generated_at": datetime.now(timezone.utc).isoformat()
    }


@router.get("/external/schools/active")
async def external_get_active_schools_flat(
    city: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 500,
    api_key_data: dict = Depends(verify_external_api_key)
):
    """
    Simplified flat-format endpoint returning OLL partner schools across all CRM stages.

    Headers required:
        X-API-Key: your_api_key

    Query params:
        city: optional case-insensitive city filter
        status: optional CRM stage filter (comma-separated). Defaults to all non-archived,
                non-lost schools across new, meeting_done, converted, active,
                renewal_meeting, renewed.
        limit: max records (default 500, hard cap 1000)

    Returns a flat list with:
        school_name, address, latitude, longitude,
        contact_person, contact_phone, city, status
    """
    # Default: return all schools across active funnel stages (everything except
    # archived/lost variants). Keeps the endpoint useful as the canonical "all
    # OLL schools" feed for external consumers.
    default_statuses = [
        "new", "meeting_done", "converted", "active",
        "renewal_meeting", "renewed",
    ]
    if status:
        statuses = [s.strip() for s in status.split(",") if s.strip()]
    else:
        statuses = default_statuses
    query: dict = {"status": {"$in": statuses}}
    if city:
        query["location"] = {"$regex": city, "$options": "i"}

    limit = min(limit, 1000)
    schools = await db.school_inquiries.find(query, _EXTERNAL_ACTIVE_SCHOOL_PROJECTION).limit(limit).to_list(limit)

    result = []
    for s in schools:
        result.append({
            "school_name": s.get("school_name") or "",
            "address": s.get("address") or "",
            "city": s.get("location") or s.get("city") or "",
            "state": s.get("state") or "",
            "latitude": s.get("latitude"),
            "longitude": s.get("longitude"),
            "contact_person": s.get("contact_name") or "",
            "contact_phone": s.get("phone") or "",
            "contact_email": s.get("email") or "",
            "board": s.get("board") or "",
            "status": s.get("status") or "",
        })

    return {
        "count": len(result),
        "schools": result,
        "generated_at": datetime.now(timezone.utc).isoformat()
    }


@router.get("/external/schools/{school_id}")
async def external_get_school_by_id(
    school_id: str,
    api_key_data: dict = Depends(verify_external_api_key)
):
    """Get a single school by ID"""
    school_proj = {**_EXTERNAL_SCHOOL_PROJECTION, "school_contacts": 1}
    school = await db.school_inquiries.find_one({"id": school_id}, school_proj)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    
    # Get RM info
    rm_id = school.get("assigned_to") or school.get("relationship_manager")
    rm_info = {}
    if rm_id:
        rm = await db.team_users.find_one({"id": rm_id}, {"_id": 0, "id": 1, "name": 1, "email": 1, "phone": 1})
        if rm:
            rm_info = rm
    
    return {
        "id": school.get("id"),
        "school_name": school.get("school_name"),
        "status": school.get("status"),
        "stage": school.get("status"),
        
        "contact": {
            "name": school.get("contact_name"),
            "phone": school.get("phone"),
            "email": school.get("email"),
            "designation": school.get("designation"),
        },
        
        "location": {
            "city": school.get("location"),
            "state": school.get("state"),
            "address": school.get("address"),
            "area": school.get("city"),
            "latitude": school.get("latitude"),
            "longitude": school.get("longitude"),
        },
        
        "relationship_manager": {
            "id": rm_id,
            "name": rm_info.get("name") or school.get("relationship_manager_name"),
            "email": rm_info.get("email"),
            "phone": rm_info.get("phone"),
        } if rm_id else None,
        
        "school_details": {
            "board": school.get("board"),
            "student_count": school.get("student_count"),
            "type": school.get("school_type"),
        },
        
        "additional_contacts": school.get("school_contacts", []),
        
        "created_at": school.get("created_at"),
        "updated_at": school.get("updated_at"),
        "converted_at": school.get("converted_at"),
    }


# ═══════════════════════════════════════════════════════════════════════
# EXTERNAL TICKET ENDPOINTS — for partners/integrations (X-API-Key auth)
# ═══════════════════════════════════════════════════════════════════════
# Permissions required (settable per key from Admin → Settings → API):
#   • tickets:write — POST /external/tickets
#   • tickets:read  — GET  /external/tickets, GET /external/tickets/{id}
# Tickets land in the same `support_queries` collection the Support Center reads,
# so partner-raised tickets are indistinguishable from admin-raised tickets in the UI.

def _ticket_public_view(t: dict) -> dict:
    """Sanitize a support_queries doc for external clients — hides internal fields."""
    if not t:
        return {}
    comments = t.get("comments") or []
    return {
        "ticket_id": t.get("id"),
        "subject": t.get("subject") or t.get("query_type"),
        "status": t.get("status", "open"),
        "priority": t.get("priority", "medium"),
        "query_type": t.get("query_type"),
        "related_to": t.get("related_to"),
        "description": t.get("query_details") or t.get("message"),
        "school": {
            "id": t.get("school_id"),
            "name": t.get("school_name"),
        } if t.get("school_id") else None,
        "raised_by": {
            "name": t.get("name"),
            "email": t.get("email"),
            "phone": t.get("phone"),
        },
        "assigned_to_name": t.get("assigned_to_name"),
        "response_count": len([c for c in comments if not c.get("is_internal")]),
        "last_reply_at": (comments[-1].get("created_at") if comments else None),
        "created_at": t.get("created_at"),
        "updated_at": t.get("updated_at"),
    }


@router.post("/external/tickets")
async def external_raise_ticket(
    data: dict,
    api_key_data: dict = Depends(verify_external_api_key)
):
    """
    Raise a new support ticket via API key.
    Requires `tickets:write` permission on the API key.

    Body (JSON):
      subject         (required) — short title
      description     (required) — full message body
      contact_name    (required) — who is raising it
      contact_email   (required)
      contact_phone   (optional)
      priority        (optional) — low | medium | high | urgent   (default: medium)
      query_type      (optional) — general | billing | technical | onboarding | support   (default: general)
      related_to      (optional) — free-text sub-category
      school_id       (optional) — attach to an existing school if known
      attachments     (optional) — list of {name, url, type}
    """
    require_permission(api_key_data, "tickets:write")

    # Validate required fields
    subject = (data.get("subject") or "").strip()
    description = (data.get("description") or data.get("message") or "").strip()
    contact_name = (data.get("contact_name") or "").strip()
    contact_email = (data.get("contact_email") or "").strip()
    if not subject or not description or not contact_name or not contact_email:
        raise HTTPException(
            status_code=400,
            detail="Missing required fields: subject, description, contact_name, contact_email"
        )

    query_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()

    # Attach to school if a valid school_id is provided
    school_doc = None
    school_id = data.get("school_id")
    if school_id:
        school_doc = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})

    query_doc = {
        "id": query_id,
        "name": contact_name,
        "email": contact_email,
        "phone": (data.get("contact_phone") or "").strip(),
        "subject": subject,
        "query_type": data.get("query_type", "general"),
        "related_to": data.get("related_to", ""),
        "inquiry_type": "school" if school_doc else "external",
        "message": description,
        "query_details": description,
        "priority": data.get("priority", "medium"),
        "status": "open",
        "source": f"external_api:{api_key_data.get('name', 'unknown')}",
        "attachments": data.get("attachments", []),
        "created_by": f"api_key:{api_key_data.get('id')}",
        "created_by_name": f"API · {api_key_data.get('name', 'External Client')}",
        "viewers": [],
        "created_at": now_iso,
        "updated_at": now_iso,
        "comments": [],
        "assigned_to": (school_doc or {}).get("assigned_to"),
        "assigned_to_name": (school_doc or {}).get("relationship_manager_name"),
        "school_id": school_id if school_doc else None,
        "school_name": (school_doc or {}).get("school_name"),
        "user_type": data.get("user_type", "external"),
    }
    await db.support_queries.insert_one(query_doc)

    return {
        "message": "Ticket raised successfully",
        "ticket_id": query_id,
        "status": "open",
        "created_at": now_iso,
    }


@router.get("/external/tickets/{ticket_id}")
async def external_get_ticket(
    ticket_id: str,
    api_key_data: dict = Depends(verify_external_api_key)
):
    """Get status + details of a ticket by its ID. Requires `tickets:read` permission."""
    require_permission(api_key_data, "tickets:read")
    ticket = await db.support_queries.find_one({"id": ticket_id}, {"_id": 0})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return _ticket_public_view(ticket)


@router.get("/external/tickets")
async def external_list_tickets(
    api_key_data: dict = Depends(verify_external_api_key),
    status: Optional[str] = Query(None, description="Filter by status (open | in_progress | resolved | closed)"),
    priority: Optional[str] = Query(None, description="Filter by priority (low | medium | high | urgent)"),
    school_id: Optional[str] = Query(None, description="Filter by school ID"),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
):
    """
    View previous tickets — returns every ticket in the system, filterable by
    status, priority and school. Any key with `tickets:read` gets full visibility.

    Query params: status, priority, school_id, page, per_page (max 200).
    """
    require_permission(api_key_data, "tickets:read")
    q: dict = {}
    if status:
        q["status"] = status
    if priority:
        q["priority"] = priority
    if school_id:
        q["school_id"] = school_id

    skip = (page - 1) * per_page
    total, docs = await asyncio.gather(
        db.support_queries.count_documents(q),
        db.support_queries.find(q, _EXTERNAL_TICKET_PROJECTION).sort("created_at", -1).skip(skip).limit(per_page).to_list(per_page),
    )
    return {
        "page": page,
        "per_page": per_page,
        "total": total,
        "tickets": [_ticket_public_view(t) for t in docs],
    }





