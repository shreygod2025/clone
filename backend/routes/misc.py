"""
Misc routes: Data Center, Public Autocomplete, Content, Cities, Centers, Inquiry, Admin, Upload, Health.
"""
import os
import re
import time
import uuid
import asyncio
import httpx
import io
from io import BytesIO
from pathlib import Path
import csv
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Dict, Any, Union
from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, Form, Query, BackgroundTasks, Request, Header, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ConfigDict, EmailStr

from .shared import (
    UPLOAD_DIR,
    db,
    get_current_user,
    get_next_ticket_number,
    has_full_admin_access,
    has_permission,
    is_school_admin_or_manager,
)
import jwt
from .notifications import send_whatsapp_notification

# Cloudinary lazy loader
_cloudinary_configured = False
def _get_cloudinary():
    """Lazy-load and configure cloudinary to avoid slow startup."""
    global _cloudinary_configured
    import cloudinary
    import cloudinary.uploader
    import cloudinary.utils
    if not _cloudinary_configured:
        cloudinary.config(
            cloud_name=os.getenv("CLOUDINARY_CLOUD_NAME"),
            api_key=os.getenv("CLOUDINARY_API_KEY"),
            api_secret=os.getenv("CLOUDINARY_API_SECRET"),
            secure=True
        )
        _cloudinary_configured = True
    return cloudinary

router = APIRouter()

# ── Models ─────────────────────────────────────────────────────────────────────
class AboutContent(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = "about-page"
    mission: str
    vision: str
    what_we_do: str
    media_features: List[dict] = []
    team_members: List[dict] = []
    gallery_images: List[str] = []
    updates: List[dict] = []

class AboutContentUpdate(BaseModel):
    mission: Optional[str] = None
    vision: Optional[str] = None
    what_we_do: Optional[str] = None
    media_features: Optional[List[dict]] = None
    team_members: Optional[List[dict]] = None
    gallery_images: Optional[List[str]] = None
    updates: Optional[List[dict]] = None

# Demo Slot Models
class DemoSlot(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    date: str
    time: str
    is_available: bool = True
    booked_by: Optional[str] = None

# City Models
class City(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    state: str = ""
    is_active: bool = True
    has_center: bool = False
    order: int = 0
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class CityCreate(BaseModel):
    name: str
    state: str = ""
    is_active: bool = True
    has_center: bool = False
    order: int = 0

class CityUpdate(BaseModel):
    name: Optional[str] = None
    state: Optional[str] = None
    is_active: Optional[bool] = None
    has_center: Optional[bool] = None
    order: Optional[int] = None

# Center Models
class Center(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    city: str
    area: str
    address: str
    contact_phone: str
    contact_email: str = ""
    google_maps_link: str = ""
    is_active: bool = True
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class CenterCreate(BaseModel):
    name: str
    city: str
    area: str
    address: str
    contact_phone: str
    contact_email: str = ""
    google_maps_link: str = ""
    is_active: bool = True

class CenterUpdate(BaseModel):
    name: Optional[str] = None
    city: Optional[str] = None
    area: Optional[str] = None
    address: Optional[str] = None


# ── Routes ─────────────────────────────────────────────────────────────────────
@router.get("/data-center/search")
async def search_data_center(
    q: Optional[str] = None,
    data_type: Optional[str] = None,  # students, schools, educators, team, growth_partners, all
    status: Optional[str] = None,
    city: Optional[str] = None,
    age_group: Optional[str] = None,
    board: Optional[str] = None,
    skill: Optional[str] = None,
    limit: int = 100,
    user: dict = Depends(get_current_user)
):
    """Search across all data types including team and growth partners"""
    results = {"students": [], "schools": [], "educators": [], "team": [], "growth_partners": [], "total": 0}
    
    # Build search regex
    search_regex = {"$regex": q, "$options": "i"} if q else None
    
    # Search students
    if data_type in [None, "all", "students"]:
        student_query = {}
        if search_regex:
            student_query["$or"] = [
                {"name": search_regex},
                {"phone": search_regex},
                {"email": search_regex},
                {"city": search_regex},
            ]
        if status:
            student_query["status"] = status
        if city:
            student_query["city"] = {"$regex": city, "$options": "i"}
        if age_group:
            student_query["age_group"] = age_group
        if skill:
            student_query["skill"] = skill
        
        students = await db.student_inquiries.find(student_query, {"_id": 0}).limit(limit).to_list(limit)
        results["students"] = students
    
    # Search schools
    if data_type in [None, "all", "schools"]:
        school_query = {}
        if search_regex:
            school_query["$or"] = [
                {"school_name": search_regex},
                {"contact_name": search_regex},
                {"phone": search_regex},
                {"email": search_regex},
                {"location": search_regex},
            ]
        if status:
            school_query["status"] = status
        if city:
            school_query["location"] = {"$regex": city, "$options": "i"}
        if board:
            school_query["board"] = board
        
        schools = await db.school_inquiries.find(school_query, {"_id": 0}).limit(limit).to_list(limit)
        results["schools"] = schools
    
    # Search educators
    if data_type in [None, "all", "educators"]:
        educator_query = {}
        if search_regex:
            educator_query["$or"] = [
                {"name": search_regex},
                {"phone": search_regex},
                {"email": search_regex},
                {"city": search_regex},
            ]
        if status:
            educator_query["status"] = status
        if city:
            educator_query["city"] = {"$regex": city, "$options": "i"}
        if skill:
            educator_query["skills"] = {"$regex": skill, "$options": "i"}
        
        educators = await db.educator_applications.find(educator_query, {"_id": 0}).limit(limit).to_list(limit)
        results["educators"] = educators
    
    # Search team members
    if data_type in [None, "all", "team"]:
        team_query = {}
        if search_regex:
            team_query["$or"] = [
                {"name": search_regex},
                {"phone": search_regex},
                {"email": search_regex},
                {"username": search_regex},
            ]
        if status:
            team_query["is_active"] = status == "active"
        
        team_members = await db.team_users.find(team_query, {"_id": 0, "password_hash": 0}).limit(limit).to_list(limit)
        # Add status field for consistency
        for t in team_members:
            t["status"] = "active" if t.get("is_active", True) else "inactive"
        results["team"] = team_members
    
    # Search growth partners
    if data_type in [None, "all", "growth_partners"]:
        gp_query = {}
        if search_regex:
            gp_query["$or"] = [
                {"name": search_regex},
                {"phone": search_regex},
                {"email": search_regex},
                {"company": search_regex},
            ]
        if status:
            gp_query["status"] = status
        if city:
            gp_query["city"] = {"$regex": city, "$options": "i"}
        
        growth_partners = await db.growth_partners.find(gp_query, {"_id": 0}).limit(limit).to_list(limit)
        results["growth_partners"] = growth_partners
    
    results["total"] = len(results["students"]) + len(results["schools"]) + len(results["educators"]) + len(results["team"]) + len(results["growth_partners"])
    return results

@router.get("/data-center/stats")
async def get_data_center_stats(user: dict = Depends(get_current_user)):
    """Get statistics for data center including team and growth partners"""
    student_count = await db.student_inquiries.count_documents({})
    school_count = await db.school_inquiries.count_documents({})
    educator_count = await db.educator_applications.count_documents({})
    team_count = await db.team_users.count_documents({})
    gp_count = await db.growth_partners.count_documents({})
    
    # Get status breakdowns
    student_statuses = {}
    async for doc in db.student_inquiries.find({}, {"_id": 0, "status": 1}):
        st = doc.get("status") or "unknown"
        student_statuses[st] = student_statuses.get(st, 0) + 1
    
    school_statuses = {}
    async for doc in db.school_inquiries.find({}, {"_id": 0, "status": 1}):
        st = doc.get("status") or "unknown"
        school_statuses[st] = school_statuses.get(st, 0) + 1
    
    educator_statuses = {}
    async for doc in db.educator_applications.find({}, {"_id": 0, "status": 1}):
        st = doc.get("status") or "unknown"
        educator_statuses[st] = educator_statuses.get(st, 0) + 1
    
    # Team status breakdown (active/inactive)
    team_active = await db.team_users.count_documents({"is_active": True})
    team_inactive = await db.team_users.count_documents({"is_active": False})
    team_statuses = {"active": team_active, "inactive": team_inactive}
    
    # Growth partners status breakdown
    gp_statuses = {}
    async for doc in db.growth_partners.find({}, {"_id": 0, "status": 1}):
        st = doc.get("status") or "unknown"
        gp_statuses[st] = gp_statuses.get(st, 0) + 1
    
    return {
        "totals": {
            "students": student_count,
            "schools": school_count,
            "educators": educator_count,
            "team": team_count,
            "growth_partners": gp_count,
        },
        "by_status": {
            "students": student_statuses,
            "schools": school_statuses,
            "educators": educator_statuses,
            "team": team_statuses,
            "growth_partners": gp_statuses,
        }
    }

@router.get("/data-center/autocomplete")
async def autocomplete_search(
    q: str,
    data_type: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Autocomplete search for forms - search by name, phone, or email.

    For data_type='students' (or default), this searches across ALL student-bearing
    collections — student_inquiries, students, demo_bookings, plus every Cashfree
    booking collection (workshop, summer camp, AI Foundations, etc.) and Cashfree
    payment records — so admins can find a student even if they only paid online
    and never appeared in the legacy CRM.
    """
    if len(q) < 2:
        return []

    import re as _re
    search_regex = {"$regex": q, "$options": "i"}
    digits = _re.sub(r"\D", "", q)
    phone_regex = None
    if digits and len(digits) >= 4:
        last_n = digits[-10:] if len(digits) > 10 else digits
        phone_regex = {"$regex": last_n + "$"}
    results = []
    seen_keys = set()  # dedupe by (phone, email)

    def _add(rec: dict, src_type: str, src_label: str):
        name = rec.get("name") or rec.get("student_name") or rec.get("parent_name") or rec.get("contact_name") or rec.get("school_name") or ""
        phone = rec.get("phone") or rec.get("parent_phone") or rec.get("student_phone") or rec.get("contact_phone") or rec.get("mobile") or ""
        email = rec.get("email") or rec.get("parent_email") or rec.get("student_email") or rec.get("contact_email") or ""
        key = f"{phone}|{email}|{name.lower().strip()}"
        if not name and not phone and not email:
            return
        if key in seen_keys:
            return
        seen_keys.add(key)
        results.append({
            "type": src_type,
            "source_label": src_label,
            "id": rec.get("id") or rec.get("booking_id") or "",
            "name": name,
            "phone": phone,
            "email": email,
            "city": rec.get("city") or rec.get("location") or "",
            "age_group": rec.get("age_group") or rec.get("grade") or "",
            "skill": rec.get("skill") or rec.get("track") or rec.get("course") or rec.get("workshop_key") or "",
            "learning_mode": rec.get("learning_mode") or rec.get("mode") or "",
            "learning_goal": rec.get("learning_goal") or "",
            "address": rec.get("address") or "",
            "paid_amount": rec.get("amount") or rec.get("paid_amount") or rec.get("total_amount") or rec.get("price"),
            "payment_status": rec.get("payment_status") or rec.get("status"),
        })

    # ── Students: scan every collection that holds a student name + phone/email ─
    if data_type in (None, "students"):
        STUDENT_COLLECTIONS = [
            ("student_inquiries",                 "student", "Student Inquiry"),
            ("students",                          "student", "Student CRM"),
            ("demo_bookings",                     "student", "Demo Booking"),
            ("ai_foundations_bookings",           "student", "Cashfree · AI Foundations"),
            ("summer_camp_bookings",              "student", "Cashfree · Summer Camp"),
            ("workshop_bookings",                 "student", "Cashfree · Workshop"),
            ("student_payments",                  "student", "Cashfree · Center Payment"),
            ("inquiry_leads",                     "student", "Inquiry Lead"),
            ("future_skills_subscriptions",       "student", "Future Skills Subscription"),
            ("future_skills_trials",              "student", "Future Skills Trial"),
            ("social_media_intern_registrations", "student", "SM Intern Registration"),
        ]
        # Build $or with the text + phone + email field aliases each collection might use
        NAME_FIELDS  = ["name", "student_name", "parent_name", "child_name", "full_name", "contact_name"]
        PHONE_FIELDS = ["phone", "parent_phone", "student_phone", "contact_phone", "mobile", "whatsapp"]
        EMAIL_FIELDS = ["email", "parent_email", "student_email", "contact_email"]
        or_clauses = []
        for f in NAME_FIELDS + EMAIL_FIELDS:
            or_clauses.append({f: search_regex})
        if phone_regex:
            for f in PHONE_FIELDS:
                or_clauses.append({f: phone_regex})
        for coll_name, src_type, src_label in STUDENT_COLLECTIONS:
            try:
                coll = getattr(db, coll_name)
                docs = await coll.find({"$or": or_clauses}, {"_id": 0}).limit(5).to_list(5)
            except Exception:
                continue
            for d in docs:
                _add(d, src_type, src_label)
            if len(results) >= 20:
                break

    # Search schools
    if data_type in [None, "schools"]:
        schools = await db.school_inquiries.find(
            {"$or": [{"school_name": search_regex}, {"contact_name": search_regex}, {"phone": search_regex}, {"email": search_regex}]},
            {"_id": 0, "id": 1, "school_name": 1, "contact_name": 1, "phone": 1, "email": 1, "location": 1, "board": 1, "student_count": 1, "meeting_type": 1}
        ).limit(5).to_list(5)
        for s in schools:
            s["type"] = "school"
            s["source_label"] = "School Inquiry"
            s["name"] = s.get("school_name") or s.get("contact_name")
            results.append(s)
    
    # Search educators
    if data_type in [None, "educators"]:
        educators = await db.educator_applications.find(
            {"$or": [{"name": search_regex}, {"phone": search_regex}, {"email": search_regex}]},
            {"_id": 0, "id": 1, "name": 1, "phone": 1, "email": 1, "city": 1, "skills": 1}
        ).limit(5).to_list(5)
        for e in educators:
            e["type"] = "educator"
            e["source_label"] = "Educator Application"
            results.append(e)
    
    return results[:20]

@router.put("/data-center/{data_type}/{record_id}")
async def update_data_center_record(
    data_type: str,
    record_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Update a record in the data center"""
    collection_map = {
        "students": "student_inquiries",
        "schools": "school_inquiries",
        "educators": "educator_applications",
        "team": "team_applications",
        "growth_partners": "growth_partner_applications"
    }
    
    if data_type not in collection_map:
        raise HTTPException(status_code=400, detail="Invalid data type")
    
    collection_name = collection_map[data_type]
    collection = db[collection_name]
    
    # Remove fields that shouldn't be updated
    update_data = {k: v for k, v in data.items() if k not in ["id", "_id", "created_at"]}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    result = await collection.update_one({"id": record_id}, {"$set": update_data})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Record not found")
    
    return {"message": "Record updated successfully"}

@router.delete("/data-center/{data_type}/{record_id}")
async def delete_data_center_record(
    data_type: str,
    record_id: str,
    user: dict = Depends(get_current_user)
):
    """Delete a record from the data center"""
    # Only admin can delete
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete records")
    
    collection_map = {
        "students": "student_inquiries",
        "schools": "school_inquiries",
        "educators": "educator_applications",
        "team": "team_applications",
        "growth_partners": "growth_partner_applications"
    }
    
    if data_type not in collection_map:
        raise HTTPException(status_code=400, detail="Invalid data type")
    
    collection_name = collection_map[data_type]
    collection = db[collection_name]
    
    result = await collection.delete_one({"id": record_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Record not found")
    
    return {"message": "Record deleted successfully"}

# Public autocomplete endpoint (no auth required) for /add page
@router.get("/public/autocomplete")
async def public_autocomplete_search(
    q: str,
    data_type: Optional[str] = None
):
    """Public autocomplete for /add page - search by name, phone, or email"""
    if len(q) < 3:
        return []
    
    search_regex = {"$regex": q, "$options": "i"}
    results = []
    
    # Search students
    if data_type in [None, "students"]:
        students = await db.student_inquiries.find(
            {"$or": [{"name": search_regex}, {"phone": search_regex}, {"email": search_regex}]},
            {"_id": 0, "name": 1, "phone": 1, "email": 1, "city": 1, "age_group": 1, "skill": 1, "learning_mode": 1}
        ).limit(5).to_list(5)
        for s in students:
            s["type"] = "student"
            results.append(s)
    
    # Search schools
    if data_type in [None, "schools"]:
        schools = await db.school_inquiries.find(
            {"$or": [{"school_name": search_regex}, {"contact_name": search_regex}, {"phone": search_regex}, {"email": search_regex}]},
            {"_id": 0, "school_name": 1, "contact_name": 1, "phone": 1, "email": 1, "location": 1, "board": 1, "student_count": 1}
        ).limit(5).to_list(5)
        for s in schools:
            s["type"] = "school"
            s["name"] = s.get("school_name") or s.get("contact_name")
            results.append(s)
    
    # Search educators
    if data_type in [None, "educators"]:
        educators = await db.educator_applications.find(
            {"$or": [{"name": search_regex}, {"phone": search_regex}, {"email": search_regex}]},
            {"_id": 0, "name": 1, "phone": 1, "email": 1, "city": 1, "skills": 1}
        ).limit(5).to_list(5)
        for e in educators:
            e["type"] = "educator"
            results.append(e)
    
    return results[:10]

# School Offerings endpoint
@router.get("/school-offerings")
async def get_school_offerings():
    """Get all school offerings for selection"""
    offerings = await db.school_offerings.find({}, {"_id": 0}).to_list(100)
    if not offerings:
        # Return comprehensive offerings matching the website
        return [
            # Robotics Programs (12)
            {"id": "robotics-curriculum-kits", "title": "Robotics Curriculum with Take-home Kits & Books", "category": "Robotics", "type": "curriculum"},
            {"id": "robotics-lab-setup", "title": "Robotics Curriculum with Lab Setup & Books", "category": "Robotics", "type": "lab"},
            {"id": "robotics-exhibition-prep", "title": "Robotics Exhibition Preparation", "category": "Robotics", "type": "event"},
            {"id": "host-robotics-exhibition", "title": "Host a Robotics Exhibition in Your School", "category": "Robotics", "type": "event"},
            {"id": "iit-bombay-competitions", "title": "Participate in Robotics Competitions at IIT Bombay", "category": "Robotics", "type": "competition"},
            {"id": "robotics-competition-prep", "title": "Preparation for Robotics Competitions", "category": "Robotics", "type": "competition"},
            {"id": "icse-group3-kits", "title": "Grade 9 & 10 ICSE Group 3 Subject Kits", "category": "Robotics", "type": "curriculum"},
            {"id": "afterschool-robotics", "title": "Afterschool Robotics Classes", "category": "Robotics", "type": "afterschool"},
            {"id": "robotics-summer-camp", "title": "Robotics Summer Camp", "category": "Robotics", "type": "camp"},
            {"id": "robotics-ai-seminar", "title": "Robotics & AI Seminar for Students", "category": "Robotics", "type": "seminar"},
            {"id": "robotics-books", "title": "Robotics Books", "category": "Robotics", "type": "materials"},
            {"id": "robotics-kits", "title": "Robotics Kits", "category": "Robotics", "type": "materials"},
            
            # Financial Literacy & Entrepreneurship Programs (5)
            {"id": "entrepreneurship-workshop", "title": "Entrepreneurship 3 Day Workshop", "category": "Financial Literacy", "type": "workshop"},
            {"id": "skill-titans-olympiad", "title": "Skill Titans TV Show & Entrepreneurship Olympiad", "category": "Financial Literacy", "type": "competition"},
            {"id": "fl-curriculum", "title": "Financial Literacy & Entrepreneurship Program as Part of Curriculum", "category": "Financial Literacy", "type": "curriculum"},
            {"id": "ecell-opening", "title": "E-Cell Opening in School", "category": "Financial Literacy", "type": "program"},
            {"id": "fl-summer-camp", "title": "Financial Literacy & Entrepreneurship Summer Camp", "category": "Financial Literacy", "type": "camp"},
            
            # AI & Machine Learning Programs (5)
            {"id": "ai-center-excellence", "title": "Launch an AI Center for Excellence", "category": "AI & ML", "type": "lab"},
            {"id": "agentic-ai-workshop", "title": "Agentic AI Workshop for Students", "category": "AI & ML", "type": "workshop"},
            {"id": "ai-seminar", "title": "AI Seminar", "category": "AI & ML", "type": "seminar"},
            {"id": "agentic-ai-summer-camp", "title": "Agentic AI Summer Camp", "category": "AI & ML", "type": "camp"},
            {"id": "ai-services-agency-course", "title": "Start AI Services Agency Course for College Students", "category": "AI & ML", "type": "course"},
            
            # Coding & Programming Programs (3)
            {"id": "vibe-coding-seminar", "title": "Vibe Coding Seminar", "category": "Coding", "type": "seminar"},
            {"id": "coding-afterschool", "title": "Coding & Logic Building After School Classes", "category": "Coding", "type": "afterschool"},
            {"id": "coding-summer-camp", "title": "Coding Summer Camp", "category": "Coding", "type": "camp"},
        ]
    return offerings

@router.get("/partner-schools")
async def get_partner_schools():
    """Get list of partner schools for display"""
    schools = await db.partner_schools.find({"is_active": True}, {"_id": 0}).to_list(100)
    if not schools:
        # Return default partner schools if none in DB
        return [
            "Greenlawns High School", "G.D. Somani Memorial School", "N.L. Dalmia High School",
            "Hiranandani Foundation School", "JBCN International School", "Seven Square Academy",
            "Goregaon Education Society English Medium School", "Sanjeevani World School",
            "Fravashi International Academy", "Maneckji Cooper Education Trust", "Excelsior School",
            "J.N. Petit School", "Seth Anandram Jaipuria School", "St. Kabir School",
            "St. Gregorios High School", "St. Anne's High School Fort", "St. Wilfred's School",
            "Manav Mandir High School", "Jankidevi Public School", "Guardian School",
            "Parle Tilak Vidyalaya", "JB Vachha High School", "Vedas International School",
            "C.N.M. & N.D. Parekh ICSE School", "Ram Ratna International School", "Navodaya Central School"
        ]
    return [s.get("name", s) for s in schools]

# ========================
# ABOUT PAGE ENDPOINTS
# ========================

@router.get("/about", response_model=AboutContent)
async def get_about_content():
    content = await db.about_content.find_one({"id": "about-page"}, {"_id": 0})
    if not content:
        # Return default content
        return AboutContent(
            mission="To democratize skill education and empower every student with future-ready skills.",
            vision="A world where every child has access to quality skill education.",
            what_we_do="We provide comprehensive skill education programs in Robotics, Coding, AI, Entrepreneurship, and Financial Literacy.",
            media_features=[
                {"name": "Shark Tank India", "description": "Featured on Shark Tank India Season 2"},
                {"name": "KBC", "description": "Recognized by Kaun Banega Crorepati"}
            ],
            team_members=[],
            gallery_images=[],
            updates=[]
        )
    return content

@router.patch("/about", response_model=AboutContent)
async def update_about_content(data: AboutContentUpdate, user: dict = Depends(get_current_user)):
    update_data = {k: v for k, v in data.model_dump().items() if v is not None}
    await db.about_content.update_one(
        {"id": "about-page"}, 
        {"$set": update_data}, 
        upsert=True
    )
    content = await db.about_content.find_one({"id": "about-page"}, {"_id": 0})
    return content

# ========================
# DEMO SLOTS ENDPOINTS
# ========================

@router.get("/demo-slots")
async def get_available_demo_slots(date: Optional[str] = None):
    # Generate available slots for next 14 days
    slots = []
    base_date = datetime.now(timezone.utc).date()
    times = ["10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00"]
    
    for i in range(14):
        current_date = base_date + timedelta(days=i)
        if current_date.weekday() < 6:  # Monday to Saturday
            date_str = current_date.isoformat()
            for time in times:
                # Check if slot is booked
                booked = await db.demo_bookings.find_one({
                    "date": date_str,
                    "time": time
                })
                slots.append({
                    "date": date_str,
                    "time": time,
                    "is_available": booked is None
                })
    
    if date:
        slots = [s for s in slots if s["date"] == date]
    
    return slots

# ========================
# DASHBOARD STATS ENDPOINTS
# ========================

@router.get("/dashboard/stats")
async def get_dashboard_stats(user: dict = Depends(get_current_user)):
    # Check if user is a team member (not admin or manager)
    is_team_member = not (is_school_admin_or_manager(user) or user.get("role") in ("admin", "super_admin"))
    user_id = user.get("id")
    
    from datetime import timedelta
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")
    
    # Calculate overdue date (demos/meetings in the past that are still "new" status)
    async def get_overdue_items(user_filter=None):
        """Get items where demo/meeting date has passed but status is still 'new'"""
        base_filter = {"status": "new"}
        if user_filter:
            base_filter["assigned_to"] = user_filter
        
        overdue_filter = {"status": {"$in": ["new", "demo_scheduled"]}}
        if user_filter:
            overdue_filter["assigned_to"] = user_filter
        
        overdue_students, overdue_schools, overdue_educators = await asyncio.gather(
            db.student_inquiries.find(
                {**base_filter, "demo_date": {"$lt": today, "$ne": None, "$exists": True}},
                {"_id": 0, "id": 1, "name": 1, "phone": 1, "demo_date": 1, "demo_time": 1, "skill": 1}
            ).to_list(20),
            db.school_inquiries.find(
                {**base_filter, "meeting_date": {"$lt": today, "$ne": None, "$exists": True}},
                {"_id": 0, "id": 1, "school_name": 1, "contact_name": 1, "phone": 1, "meeting_date": 1, "meeting_time": 1}
            ).to_list(20),
            db.educator_applications.find(
                {**overdue_filter, "demo_date": {"$lt": today, "$ne": None, "$exists": True}},
                {"_id": 0, "id": 1, "name": 1, "phone": 1, "demo_date": 1, "demo_time": 1, "skills": 1}
            ).to_list(20)
        )
        
        return {
            "overdue_students": overdue_students,
            "overdue_schools": overdue_schools,
            "overdue_educators": overdue_educators,
            "total_overdue": len(overdue_students) + len(overdue_schools) + len(overdue_educators)
        }

    today_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d")

    async def get_upcoming_crm_schedules(user_filter=None):
        """Get upcoming (today & future) demos, meetings, and follow-ups from Franchise CRM and Telecalling."""
        fr_q: dict = {
            "status": {"$nin": ["lost", "lost_lead", "archived", "converted", "won", "active"]},
            "$or": [
                {"scheduled_demo_at": {"$gte": today_ist}},
                {"next_followup_at": {"$gte": today_ist}},
                {"scheduled_call_at": {"$gte": today_ist}},
            ],
        }
        tc_q: dict = {
            "status": {"$nin": ["lost", "archived", "converted"]},
            "$or": [
                {"meeting_at": {"$gte": today_ist}},
                {"followup_at": {"$gte": today_ist}},
            ],
        }
        if user_filter:
            fr_q["$and"] = [{"$or": [{"assigned_to": user_filter}, {"created_by": user_filter}]}]
            tc_q["$and"] = [{"$or": [{"assigned_to": user_filter}, {"imported_by": user_filter}, {"created_by": user_filter}]}]

        fr_docs, tc_docs = await asyncio.gather(
            db.franchise_leads.find(fr_q, {
                "_id": 0, "id": 1, "name": 1, "phone": 1, "city": 1, "status": 1,
                "scheduled_demo_at": 1, "demo_status": 1, "demo_type": 1,
                "next_followup_at": 1, "followup_status": 1,
                "scheduled_call_at": 1, "call_status": 1, "assigned_to_name": 1,
            }).limit(100).to_list(100),
            db.telecalling_contacts.find(tc_q, {
                "_id": 0, "id": 1, "name": 1, "school_name": 1, "phone": 1, "city": 1,
                "status": 1, "call_type": 1, "meeting_at": 1, "meeting_mode": 1,
                "followup_at": 1, "assigned_to_name": 1,
            }).limit(100).to_list(100),
        )

        upcoming_franchise = []
        for ld in fr_docs:
            base = {
                "id": ld.get("id"),
                "name": ld.get("name") or "Franchise Lead",
                "phone": ld.get("phone") or "",
                "city": ld.get("city") or "",
                "assigned_to_name": ld.get("assigned_to_name") or "",
            }
            for field, kind, status_key, mode_val in (
                ("scheduled_demo_at", "Demo", "demo_status", ld.get("demo_type") or ""),
                ("next_followup_at", "Follow-up", "followup_status", ""),
                ("scheduled_call_at", "Call", "call_status", ""),
            ):
                raw_dt = str(ld.get(field) or "").strip()
                if not raw_dt or ld.get(status_key) == "completed" or raw_dt[:10] < today_ist:
                    continue
                if field == "scheduled_call_at" and raw_dt == str(ld.get("scheduled_demo_at") or "").strip():
                    continue
                upcoming_franchise.append({
                    **base,
                    "kind": kind,
                    "scheduled_at": raw_dt,
                    "date": raw_dt[:10],
                    "time": raw_dt[11:16] if len(raw_dt) >= 16 and "T" in raw_dt else "",
                    "mode": mode_val,
                    "is_today": raw_dt[:10] == today_ist,
                })

        upcoming_telecalling = []
        for c in tc_docs:
            display = c.get("name") or c.get("school_name") or c.get("phone") or "Telecalling Lead"
            base = {
                "id": c.get("id"),
                "name": display,
                "school_name": c.get("school_name") or "",
                "phone": c.get("phone") or "",
                "city": c.get("city") or "",
                "call_type": c.get("call_type") or "b2b",
                "assigned_to_name": c.get("assigned_to_name") or "",
            }
            for field, kind, mode_val in (
                ("meeting_at", "Meeting", c.get("meeting_mode") or ""),
                ("followup_at", "Follow-up", ""),
            ):
                raw_dt = str(c.get(field) or "").strip()
                if not raw_dt or raw_dt[:10] < today_ist:
                    continue
                upcoming_telecalling.append({
                    **base,
                    "kind": kind,
                    "scheduled_at": raw_dt,
                    "date": raw_dt[:10],
                    "time": raw_dt[11:16] if len(raw_dt) >= 16 and "T" in raw_dt else "",
                    "mode": mode_val,
                    "is_today": raw_dt[:10] == today_ist,
                })

        upcoming_franchise.sort(key=lambda x: x.get("scheduled_at") or "")
        upcoming_telecalling.sort(key=lambda x: x.get("scheduled_at") or "")
        upcoming_franchise = upcoming_franchise[:25]
        upcoming_telecalling = upcoming_telecalling[:25]
        return {
            "upcoming_franchise": upcoming_franchise,
            "upcoming_telecalling": upcoming_telecalling,
            "total_upcoming": len(upcoming_franchise) + len(upcoming_telecalling),
        }
    
    # If team member, filter by assigned_to
    if is_team_member and user_id:
        (
            student_count,
            school_count,
            educator_count,
            ticket_count,
            student_new,
            student_converted,
            school_new,
            educator_new,
            followups_today,
            student_leads_added,
            school_leads_added,
            edu_leads_added,
            todays_student_demos,
            todays_school_meetings,
            todays_educator_demos,
            overdue_data,
            upcoming_crm,
            success_count
        ) = await asyncio.gather(
            db.student_inquiries.count_documents({"assigned_to": user_id}),
            db.school_inquiries.count_documents({"assigned_to": user_id}),
            db.educator_applications.count_documents({"assigned_to": user_id}),
            db.support_tickets.count_documents({"assigned_to": user_id, "status": {"$in": ["new", "open", "in_progress"]}}),
            db.student_inquiries.count_documents({"assigned_to": user_id, "status": "new"}),
            db.student_inquiries.count_documents({"assigned_to": user_id, "status": "converted"}),
            db.school_inquiries.count_documents({"assigned_to": user_id, "status": "new"}),
            db.educator_applications.count_documents({"assigned_to": user_id, "status": "new"}),
            db.school_inquiries.count_documents({
                "assigned_to": user_id,
                "followup_date": {"$in": [today, tomorrow]}
            }),
            db.student_inquiries.count_documents({"added_by": user_id}),
            db.school_inquiries.count_documents({"added_by": user_id}),
            db.educator_applications.count_documents({"added_by": user_id}),
            db.student_inquiries.find(
                {"assigned_to": user_id, "demo_date": today, "status": "new"},
                {"_id": 0, "name": 1, "phone": 1, "demo_time": 1, "skill": 1}
            ).to_list(20),
            db.school_inquiries.find(
                {"assigned_to": user_id, "meeting_date": today, "status": "new"},
                {"_id": 0, "school_name": 1, "contact_name": 1, "phone": 1, "meeting_time": 1}
            ).to_list(20),
            db.educator_applications.find(
                {"assigned_to": user_id, "demo_date": today, "status": {"$in": ["new", "demo_scheduled"]}},
                {"_id": 0, "name": 1, "phone": 1, "demo_time": 1, "skills": 1}
            ).to_list(20),
            get_overdue_items(user_id),
            get_upcoming_crm_schedules(user_id),
            db.success_stories.count_documents({"is_published": True})
        )
        
        leads_added = student_leads_added + school_leads_added + edu_leads_added
        
        return {
            "total_students": student_count,
            "total_schools": school_count,
            "total_educators": educator_count,
            "open_tickets": ticket_count,
            "new_student_leads": student_new,
            "converted_students": student_converted,
            "new_school_leads": school_new,
            "new_educator_applications": educator_new,
            "followups_due": followups_today,
            "leads_added_by_me": leads_added,
            "todays_student_demos": todays_student_demos,
            "todays_school_meetings": todays_school_meetings,
            "todays_educator_demos": todays_educator_demos,
            "overdue_students": overdue_data["overdue_students"],
            "overdue_schools": overdue_data["overdue_schools"],
            "overdue_educators": overdue_data["overdue_educators"],
            "total_overdue": overdue_data["total_overdue"],
            "upcoming_franchise": upcoming_crm["upcoming_franchise"],
            "upcoming_telecalling": upcoming_crm["upcoming_telecalling"],
            "total_upcoming": upcoming_crm["total_upcoming"],
            "success_stories_count": success_count,
            "is_team_member": True
        }
    
    # Admin gets all stats in parallel
    (
        student_count,
        school_count,
        educator_count,
        ticket_count,
        student_new,
        student_converted,
        school_new,
        educator_new,
        todays_student_demos,
        todays_school_meetings,
        todays_educator_demos,
        overdue_data,
        upcoming_crm,
        success_count
    ) = await asyncio.gather(
        db.student_inquiries.count_documents({}),
        db.school_inquiries.count_documents({}),
        db.educator_applications.count_documents({}),
        db.support_tickets.count_documents({"status": {"$in": ["new", "open", "in_progress"]}}),
        db.student_inquiries.count_documents({"status": "new"}),
        db.student_inquiries.count_documents({"status": "converted"}),
        db.school_inquiries.count_documents({"status": "new"}),
        db.educator_applications.count_documents({"status": "new"}),
        db.student_inquiries.find(
            {"demo_date": today, "status": "new"},
            {"_id": 0, "name": 1, "phone": 1, "demo_time": 1, "skill": 1, "assigned_to": 1}
        ).to_list(50),
        db.school_inquiries.find(
            {"meeting_date": today, "status": "new"},
            {"_id": 0, "school_name": 1, "contact_name": 1, "phone": 1, "meeting_time": 1, "assigned_to": 1}
        ).to_list(50),
        db.educator_applications.find(
            {"demo_date": today, "status": {"$in": ["new", "demo_scheduled"]}},
            {"_id": 0, "name": 1, "phone": 1, "demo_time": 1, "skills": 1, "assigned_to": 1}
        ).to_list(50),
        get_overdue_items(None),
        get_upcoming_crm_schedules(None),
        db.success_stories.count_documents({"is_published": True})
    )
    
    return {
        "total_students": student_count,
        "total_schools": school_count,
        "total_educators": educator_count,
        "open_tickets": ticket_count,
        "new_student_leads": student_new,
        "converted_students": student_converted,
        "new_school_leads": school_new,
        "new_educator_applications": educator_new,
        "todays_student_demos": todays_student_demos,
        "todays_school_meetings": todays_school_meetings,
        "todays_educator_demos": todays_educator_demos,
        "overdue_students": overdue_data["overdue_students"],
        "overdue_schools": overdue_data["overdue_schools"],
        "overdue_educators": overdue_data["overdue_educators"],
        "total_overdue": overdue_data["total_overdue"],
        "upcoming_franchise": upcoming_crm["upcoming_franchise"],
        "upcoming_telecalling": upcoming_crm["upcoming_telecalling"],
        "total_upcoming": upcoming_crm["total_upcoming"],
        "success_stories_count": success_count,
        "is_team_member": False
    }

# ========================
# CITY ENDPOINTS
# ========================

@router.get("/cities", response_model=List[City])
async def get_cities(search: Optional[str] = None, active_only: bool = False):
    query = {}
    if active_only:
        query["is_active"] = True
    cities = await db.cities.find(query, {"_id": 0}).sort([("state", 1), ("name", 1)]).to_list(2000)
    if search:
        s = search.lower()
        cities = [c for c in cities if s in c.get("name", "").lower() or s in c.get("state", "").lower()]
    return cities


def _require_cities_centers_admin(user: dict = Depends(get_current_user)) -> dict:
    if not (
        has_full_admin_access(user)
        or has_permission(user, "settings")
        or has_permission(user, "centers")
    ):
        raise HTTPException(status_code=403, detail="Admin or Settings access required")
    return user


@router.post("/cities/seed-india")
async def seed_india_cities(user: dict = Depends(_require_cities_centers_admin)):
    """Seed the DB with all India cities and states. Skips cities already present (by name)."""
    INDIA_CITIES = [
        # Andhra Pradesh
        ("Visakhapatnam", "Andhra Pradesh"), ("Vijayawada", "Andhra Pradesh"), ("Guntur", "Andhra Pradesh"),
        ("Nellore", "Andhra Pradesh"), ("Kurnool", "Andhra Pradesh"), ("Rajahmundry", "Andhra Pradesh"),
        ("Tirupati", "Andhra Pradesh"), ("Kakinada", "Andhra Pradesh"), ("Kadapa", "Andhra Pradesh"),
        ("Anantapur", "Andhra Pradesh"), ("Vizianagaram", "Andhra Pradesh"), ("Eluru", "Andhra Pradesh"),
        ("Ongole", "Andhra Pradesh"), ("Nandyal", "Andhra Pradesh"), ("Chittoor", "Andhra Pradesh"),
        # Arunachal Pradesh
        ("Itanagar", "Arunachal Pradesh"), ("Naharlagun", "Arunachal Pradesh"),
        # Assam
        ("Guwahati", "Assam"), ("Silchar", "Assam"), ("Dibrugarh", "Assam"), ("Jorhat", "Assam"),
        ("Nagaon", "Assam"), ("Tinsukia", "Assam"), ("Tezpur", "Assam"), ("Bongaigaon", "Assam"),
        # Bihar
        ("Patna", "Bihar"), ("Gaya", "Bihar"), ("Bhagalpur", "Bihar"), ("Muzaffarpur", "Bihar"),
        ("Darbhanga", "Bihar"), ("Purnia", "Bihar"), ("Arrah", "Bihar"), ("Begusarai", "Bihar"),
        ("Katihar", "Bihar"), ("Munger", "Bihar"), ("Chapra", "Bihar"), ("Saharsa", "Bihar"),
        ("Sitamarhi", "Bihar"), ("Hajipur", "Bihar"), ("Bihar Sharif", "Bihar"),
        # Chhattisgarh
        ("Raipur", "Chhattisgarh"), ("Bhilai", "Chhattisgarh"), ("Bilaspur", "Chhattisgarh"),
        ("Korba", "Chhattisgarh"), ("Durg", "Chhattisgarh"), ("Raigarh", "Chhattisgarh"),
        ("Rajnandgaon", "Chhattisgarh"), ("Jagdalpur", "Chhattisgarh"), ("Ambikapur", "Chhattisgarh"),
        # Goa
        ("Panaji", "Goa"), ("Vasco da Gama", "Goa"), ("Margao", "Goa"), ("Mapusa", "Goa"),
        # Gujarat
        ("Ahmedabad", "Gujarat"), ("Surat", "Gujarat"), ("Vadodara", "Gujarat"), ("Rajkot", "Gujarat"),
        ("Bhavnagar", "Gujarat"), ("Jamnagar", "Gujarat"), ("Junagadh", "Gujarat"), ("Gandhinagar", "Gujarat"),
        ("Gandhidham", "Gujarat"), ("Anand", "Gujarat"), ("Navsari", "Gujarat"), ("Morbi", "Gujarat"),
        ("Nadiad", "Gujarat"), ("Surendranagar", "Gujarat"), ("Bharuch", "Gujarat"), ("Mehsana", "Gujarat"),
        ("Bhuj", "Gujarat"), ("Porbandar", "Gujarat"), ("Palanpur", "Gujarat"), ("Valsad", "Gujarat"),
        # Haryana
        ("Faridabad", "Haryana"), ("Gurugram", "Haryana"), ("Panipat", "Haryana"), ("Ambala", "Haryana"),
        ("Yamunanagar", "Haryana"), ("Rohtak", "Haryana"), ("Hisar", "Haryana"), ("Karnal", "Haryana"),
        ("Sonipat", "Haryana"), ("Panchkula", "Haryana"), ("Bhiwani", "Haryana"), ("Sirsa", "Haryana"),
        ("Bahadurgarh", "Haryana"), ("Rewari", "Haryana"), ("Kurukshetra", "Haryana"),
        # Himachal Pradesh
        ("Shimla", "Himachal Pradesh"), ("Dharamshala", "Himachal Pradesh"), ("Solan", "Himachal Pradesh"),
        ("Mandi", "Himachal Pradesh"), ("Baddi", "Himachal Pradesh"), ("Kullu", "Himachal Pradesh"),
        # Jharkhand
        ("Ranchi", "Jharkhand"), ("Jamshedpur", "Jharkhand"), ("Dhanbad", "Jharkhand"),
        ("Bokaro", "Jharkhand"), ("Hazaribagh", "Jharkhand"), ("Deoghar", "Jharkhand"),
        ("Giridih", "Jharkhand"), ("Ramgarh", "Jharkhand"),
        # Karnataka
        ("Bangalore", "Karnataka"), ("Mysore", "Karnataka"), ("Hubli", "Karnataka"),
        ("Mangalore", "Karnataka"), ("Belgaum", "Karnataka"), ("Gulbarga", "Karnataka"),
        ("Davangere", "Karnataka"), ("Bellary", "Karnataka"), ("Shimoga", "Karnataka"),
        ("Tumkur", "Karnataka"), ("Udupi", "Karnataka"), ("Bijapur", "Karnataka"),
        ("Hassan", "Karnataka"), ("Bidar", "Karnataka"), ("Raichur", "Karnataka"),
        ("Dharwad", "Karnataka"), ("Bagalkot", "Karnataka"), ("Chitradurga", "Karnataka"),
        ("Hospet", "Karnataka"), ("Gadag", "Karnataka"),
        # Kerala
        ("Thiruvananthapuram", "Kerala"), ("Kochi", "Kerala"), ("Kozhikode", "Kerala"),
        ("Thrissur", "Kerala"), ("Kollam", "Kerala"), ("Alappuzha", "Kerala"),
        ("Kannur", "Kerala"), ("Palakkad", "Kerala"), ("Kottayam", "Kerala"),
        ("Malappuram", "Kerala"), ("Irinjalakuda", "Kerala"), ("Kasaragod", "Kerala"),
        # Madhya Pradesh
        ("Indore", "Madhya Pradesh"), ("Bhopal", "Madhya Pradesh"), ("Jabalpur", "Madhya Pradesh"),
        ("Gwalior", "Madhya Pradesh"), ("Ujjain", "Madhya Pradesh"), ("Sagar", "Madhya Pradesh"),
        ("Dewas", "Madhya Pradesh"), ("Satna", "Madhya Pradesh"), ("Ratlam", "Madhya Pradesh"),
        ("Rewa", "Madhya Pradesh"), ("Murwara", "Madhya Pradesh"), ("Singrauli", "Madhya Pradesh"),
        ("Burhanpur", "Madhya Pradesh"), ("Khandwa", "Madhya Pradesh"), ("Bhind", "Madhya Pradesh"),
        ("Chhindwara", "Madhya Pradesh"), ("Guna", "Madhya Pradesh"), ("Shivpuri", "Madhya Pradesh"),
        ("Vidisha", "Madhya Pradesh"), ("Damoh", "Madhya Pradesh"), ("Mandsaur", "Madhya Pradesh"),
        ("Neemuch", "Madhya Pradesh"), ("Itarsi", "Madhya Pradesh"),
        # Maharashtra
        ("Mumbai", "Maharashtra"), ("Pune", "Maharashtra"), ("Nagpur", "Maharashtra"),
        ("Thane", "Maharashtra"), ("Nashik", "Maharashtra"), ("Aurangabad", "Maharashtra"),
        ("Solapur", "Maharashtra"), ("Kolhapur", "Maharashtra"), ("Navi Mumbai", "Maharashtra"),
        ("Amravati", "Maharashtra"), ("Sangli", "Maharashtra"), ("Pimpri-Chinchwad", "Maharashtra"),
        ("Akola", "Maharashtra"), ("Latur", "Maharashtra"), ("Dhule", "Maharashtra"),
        ("Ahmednagar", "Maharashtra"), ("Chandrapur", "Maharashtra"), ("Parbhani", "Maharashtra"),
        ("Jalgaon", "Maharashtra"), ("Bhiwandi", "Maharashtra"), ("Jalna", "Maharashtra"),
        ("Nanded", "Maharashtra"), ("Osmanabad", "Maharashtra"), ("Ratnagiri", "Maharashtra"),
        ("Satara", "Maharashtra"), ("Beed", "Maharashtra"), ("Wardha", "Maharashtra"),
        ("Yavatmal", "Maharashtra"), ("Buldhana", "Maharashtra"), ("Vasai-Virar", "Maharashtra"),
        ("Mira-Bhayandar", "Maharashtra"), ("Kalyan", "Maharashtra"), ("Ulhasnagar", "Maharashtra"),
        # Manipur
        ("Imphal", "Manipur"),
        # Meghalaya
        ("Shillong", "Meghalaya"),
        # Mizoram
        ("Aizawl", "Mizoram"),
        # Nagaland
        ("Kohima", "Nagaland"), ("Dimapur", "Nagaland"),
        # Odisha
        ("Bhubaneswar", "Odisha"), ("Cuttack", "Odisha"), ("Rourkela", "Odisha"),
        ("Brahmapur", "Odisha"), ("Sambalpur", "Odisha"), ("Puri", "Odisha"),
        ("Balasore", "Odisha"), ("Bhadrak", "Odisha"), ("Baripada", "Odisha"),
        ("Jharsuguda", "Odisha"), ("Bargarh", "Odisha"),
        # Punjab
        ("Ludhiana", "Punjab"), ("Amritsar", "Punjab"), ("Jalandhar", "Punjab"),
        ("Patiala", "Punjab"), ("Bathinda", "Punjab"), ("Pathankot", "Punjab"),
        ("Hoshiarpur", "Punjab"), ("Batala", "Punjab"), ("Moga", "Punjab"),
        ("Mohali", "Punjab"), ("Abohar", "Punjab"), ("Phagwara", "Punjab"),
        # Rajasthan
        ("Jaipur", "Rajasthan"), ("Jodhpur", "Rajasthan"), ("Kota", "Rajasthan"),
        ("Bikaner", "Rajasthan"), ("Ajmer", "Rajasthan"), ("Udaipur", "Rajasthan"),
        ("Bhilwara", "Rajasthan"), ("Alwar", "Rajasthan"), ("Bharatpur", "Rajasthan"),
        ("Sikar", "Rajasthan"), ("Sri Ganganagar", "Rajasthan"), ("Pali", "Rajasthan"),
        ("Beawar", "Rajasthan"), ("Hanumangarh", "Rajasthan"), ("Gangapur City", "Rajasthan"),
        ("Churu", "Rajasthan"), ("Jhunjhunu", "Rajasthan"), ("Sawai Madhopur", "Rajasthan"),
        ("Tonk", "Rajasthan"), ("Barmer", "Rajasthan"), ("Jaisalmer", "Rajasthan"),
        # Sikkim
        ("Gangtok", "Sikkim"),
        # Tamil Nadu
        ("Chennai", "Tamil Nadu"), ("Coimbatore", "Tamil Nadu"), ("Madurai", "Tamil Nadu"),
        ("Tiruchirappalli", "Tamil Nadu"), ("Salem", "Tamil Nadu"), ("Tirunelveli", "Tamil Nadu"),
        ("Tiruppur", "Tamil Nadu"), ("Vellore", "Tamil Nadu"), ("Erode", "Tamil Nadu"),
        ("Thoothukudi", "Tamil Nadu"), ("Dindigul", "Tamil Nadu"), ("Thanjavur", "Tamil Nadu"),
        ("Ranipet", "Tamil Nadu"), ("Sivakasi", "Tamil Nadu"), ("Karur", "Tamil Nadu"),
        ("Udhagamandalam", "Tamil Nadu"), ("Hosur", "Tamil Nadu"), ("Nagercoil", "Tamil Nadu"),
        ("Kancheepuram", "Tamil Nadu"), ("Kumarapalayam", "Tamil Nadu"),
        # Telangana
        ("Hyderabad", "Telangana"), ("Warangal", "Telangana"), ("Nizamabad", "Telangana"),
        ("Karimnagar", "Telangana"), ("Khammam", "Telangana"), ("Ramagundam", "Telangana"),
        ("Secunderabad", "Telangana"), ("Mahbubnagar", "Telangana"), ("Nalgonda", "Telangana"),
        ("Adilabad", "Telangana"), ("Suryapet", "Telangana"), ("Mancherial", "Telangana"),
        # Tripura
        ("Agartala", "Tripura"),
        # Uttar Pradesh
        ("Lucknow", "Uttar Pradesh"), ("Kanpur", "Uttar Pradesh"), ("Ghaziabad", "Uttar Pradesh"),
        ("Agra", "Uttar Pradesh"), ("Varanasi", "Uttar Pradesh"), ("Meerut", "Uttar Pradesh"),
        ("Prayagraj", "Uttar Pradesh"), ("Noida", "Uttar Pradesh"), ("Bareilly", "Uttar Pradesh"),
        ("Aligarh", "Uttar Pradesh"), ("Moradabad", "Uttar Pradesh"), ("Saharanpur", "Uttar Pradesh"),
        ("Gorakhpur", "Uttar Pradesh"), ("Firozabad", "Uttar Pradesh"), ("Jhansi", "Uttar Pradesh"),
        ("Muzaffarnagar", "Uttar Pradesh"), ("Mathura", "Uttar Pradesh"), ("Rampur", "Uttar Pradesh"),
        ("Shahjahanpur", "Uttar Pradesh"), ("Farrukhabad", "Uttar Pradesh"), ("Hapur", "Uttar Pradesh"),
        ("Etawah", "Uttar Pradesh"), ("Mirzapur", "Uttar Pradesh"), ("Bulandshahr", "Uttar Pradesh"),
        ("Sambhal", "Uttar Pradesh"), ("Amroha", "Uttar Pradesh"), ("Hardoi", "Uttar Pradesh"),
        ("Fatehpur", "Uttar Pradesh"), ("Raebareli", "Uttar Pradesh"), ("Orai", "Uttar Pradesh"),
        ("Sitapur", "Uttar Pradesh"), ("Bahraich", "Uttar Pradesh"), ("Modinagar", "Uttar Pradesh"),
        ("Unnao", "Uttar Pradesh"), ("Jaunpur", "Uttar Pradesh"), ("Lakhimpur", "Uttar Pradesh"),
        ("Hathras", "Uttar Pradesh"), ("Banda", "Uttar Pradesh"), ("Pilibhit", "Uttar Pradesh"),
        ("Barabanki", "Uttar Pradesh"), ("Khurja", "Uttar Pradesh"), ("Gonda", "Uttar Pradesh"),
        ("Greater Noida", "Uttar Pradesh"), ("Ayodhya", "Uttar Pradesh"), ("Vrindavan", "Uttar Pradesh"),
        # Uttarakhand
        ("Dehradun", "Uttarakhand"), ("Haridwar", "Uttarakhand"), ("Roorkee", "Uttarakhand"),
        ("Haldwani", "Uttarakhand"), ("Rudrapur", "Uttarakhand"), ("Kashipur", "Uttarakhand"),
        ("Rishikesh", "Uttarakhand"), ("Kotdwar", "Uttarakhand"),
        # West Bengal
        ("Kolkata", "West Bengal"), ("Asansol", "West Bengal"), ("Siliguri", "West Bengal"),
        ("Durgapur", "West Bengal"), ("Bardhaman", "West Bengal"), ("Malda", "West Bengal"),
        ("Baharampur", "West Bengal"), ("Habra", "West Bengal"), ("Kharagpur", "West Bengal"),
        ("Shantipur", "West Bengal"), ("Raiganj", "West Bengal"), ("Darjeeling", "West Bengal"),
        ("Jalpaiguri", "West Bengal"), ("Bankura", "West Bengal"),
        # Union Territories
        ("New Delhi", "Delhi"), ("Delhi", "Delhi"), ("Dwarka", "Delhi"), ("Rohini", "Delhi"),
        ("Chandigarh", "Chandigarh"), ("Panchkula", "Chandigarh"),
        ("Puducherry", "Puducherry"),
        ("Srinagar", "Jammu & Kashmir"), ("Jammu", "Jammu & Kashmir"), ("Leh", "Ladakh"),
        ("Port Blair", "Andaman & Nicobar Islands"),
        ("Silvassa", "Dadra & Nagar Haveli"), ("Daman", "Daman & Diu"),
        ("Kavaratti", "Lakshadweep"),
    ]

    # Get existing city names (case-insensitive)
    existing = await db.cities.find({}, {"_id": 0, "name": 1}).to_list(5000)
    existing_names = {c["name"].lower() for c in existing}

    # Also update existing cities with missing states
    existing_full = await db.cities.find({}, {"_id": 0}).to_list(5000)
    city_state_map = {name.lower(): state for name, state in INDIA_CITIES}
    for city in existing_full:
        if not city.get("state") and city.get("name", "").lower() in city_state_map:
            await db.cities.update_one(
                {"id": city["id"]},
                {"$set": {"state": city_state_map[city["name"].lower()]}}
            )

    # Insert new cities
    inserted = 0
    order_start = await db.cities.count_documents({})
    for i, (name, state) in enumerate(INDIA_CITIES):
        if name.lower() not in existing_names:
            city_data = {
                "id": str(uuid.uuid4()),
                "name": name,
                "state": state,
                "is_active": True,
                "has_center": False,
                "order": order_start + i + 1,
                "created_at": datetime.now(timezone.utc).isoformat()
            }
            await db.cities.insert_one(city_data)
            existing_names.add(name.lower())
            inserted += 1

    total = await db.cities.count_documents({})
    return {"message": f"Seeded {inserted} new cities. Total: {total} cities in DB."}


@router.post("/cities", response_model=City)
async def create_city(city: CityCreate, user: dict = Depends(_require_cities_centers_admin)):
    city_data = City(**city.model_dump())
    await db.cities.insert_one(city_data.model_dump())
    return city_data

@router.patch("/cities/{city_id}", response_model=City)
async def update_city(city_id: str, city_update: CityUpdate, user: dict = Depends(_require_cities_centers_admin)):
    update_data = {k: v for k, v in city_update.model_dump().items() if v is not None}
    if update_data:
        await db.cities.update_one({"id": city_id}, {"$set": update_data})
    city = await db.cities.find_one({"id": city_id}, {"_id": 0})
    if not city:
        raise HTTPException(status_code=404, detail="City not found")
    return city

@router.delete("/cities/{city_id}")
async def delete_city(city_id: str, user: dict = Depends(_require_cities_centers_admin)):
    result = await db.cities.delete_one({"id": city_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="City not found")
    return {"message": "City deleted"}

@router.post("/cities/reorder")
async def reorder_cities(city_orders: List[dict], user: dict = Depends(_require_cities_centers_admin)):
    for item in city_orders:
        await db.cities.update_one({"id": item["id"]}, {"$set": {"order": item["order"]}})
    return {"message": "Cities reordered"}

# ========================
# CENTER ENDPOINTS
# ========================

@router.get("/centers", response_model=List[Center])
async def get_centers():
    centers = await db.centers.find({}, {"_id": 0}).to_list(100)
    return centers

@router.get("/centers/by-city/{city}")
async def get_centers_by_city(city: str):
    centers = await db.centers.find({"city": city, "is_active": True}, {"_id": 0}).to_list(100)
    return centers

@router.post("/centers", response_model=Center)
async def create_center(center: CenterCreate, user: dict = Depends(_require_cities_centers_admin)):
    center_data = Center(**center.model_dump())
    await db.centers.insert_one(center_data.model_dump())
    # Update city to mark it has a center
    await db.cities.update_one({"name": center.city}, {"$set": {"has_center": True}})
    return center_data

@router.patch("/centers/{center_id}", response_model=Center)
async def update_center(center_id: str, center_update: CenterUpdate, user: dict = Depends(_require_cities_centers_admin)):
    update_data = {k: v for k, v in center_update.model_dump().items() if v is not None}
    if update_data:
        await db.centers.update_one({"id": center_id}, {"$set": update_data})
    center = await db.centers.find_one({"id": center_id}, {"_id": 0})
    if not center:
        raise HTTPException(status_code=404, detail="Center not found")
    return center

@router.delete("/centers/{center_id}")
async def delete_center(center_id: str, user: dict = Depends(_require_cities_centers_admin)):
    center = await db.centers.find_one({"id": center_id}, {"_id": 0})
    if not center:
        raise HTTPException(status_code=404, detail="Center not found")
    await db.centers.delete_one({"id": center_id})
    # Check if city still has centers
    remaining = await db.centers.count_documents({"city": center["city"]})
    if remaining == 0:
        await db.cities.update_one({"name": center["city"]}, {"$set": {"has_center": False}})
    return {"message": "Center deleted"}

# ========================
# INQUIRY SYSTEM ENDPOINTS (Team Lead/Query Management)
# ========================

class InquiryLead(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    inquiry_type: str  # student, school, growth_partner, teacher, team
    action_type: str = "lead"
    name: str
    phone: str
    email: str
    offering: str
    city: str = ""
    details: str = ""
    source: str = "team_inquiry_form"
    status: str = "new"  # new, contacted, converted, archived
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class InquiryQuery(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    ticket_number: str = ""
    inquiry_type: str  # student, school, growth_partner, teacher, team
    action_type: str = "query"
    name: str = ""
    phone: str = ""
    email: str = ""
    query_type: str  # demo_related, payment, course_info, technical, partnership, feedback, other
    related_to: str = ""  # sub-category within query_type
    query_details: str = ""
    priority: str = "normal"  # low, normal, high, urgent
    source: str = "team_inquiry_form"
    page_context: str = ""  # which page the query was submitted from
    status: str = "open"  # open, in_progress, resolved, closed
    attachments: List[dict] = []  # [{name, url, type, is_voice_note}]
    added_by: str = ""
    added_by_name: str = ""
    viewers: List[str] = []  # Array of user IDs who can view this query
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

@router.post("/inquiry/lead")
async def create_inquiry_lead(data: dict):
    lead = InquiryLead(**data)
    doc = lead.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    
    # Get source from data or default to team_inquiry_form
    source = data.get('source', 'team_inquiry_form')
    added_by = data.get('added_by', '')  # user_id of who added this
    
    # Also add to appropriate CRM based on inquiry type
    inquiry_type = data.get('inquiry_type', 'student')
    
    if inquiry_type == 'student':
        # Add to student inquiries
        student_doc = {
            "id": doc['id'],
            "learner_type": "self",
            "age_group": "",
            "skill": doc.get('offering', ''),
            "learning_mode": "online",
            "city": doc.get('city', ''),
            "learning_goal": "",
            "name": doc['name'],
            "email": doc['email'],
            "phone": doc['phone'],
            "status": "new",
            "notes": f"Details: {doc.get('details', '')}",
            "comments": [],
            "source": source,
            "added_by": added_by,
            "assigned_to": "",
            "created_at": doc['created_at'],
            "updated_at": doc['created_at']
        }
        await db.student_inquiries.insert_one(student_doc)
    elif inquiry_type == 'school':
        # Add to school inquiries
        school_doc = {
            "id": doc['id'],
            "school_name": doc['name'],
            "contact_name": doc['name'],
            "email": doc['email'],
            "phone": doc['phone'],
            "location": doc.get('city', ''),
            "school_size": "",
            "fee_range": "",
            "board": "",
            "programs_interested": [doc.get('offering', '')] if doc.get('offering') else [],
            "support_needed": [],
            "status": "new",
            "notes": f"Details: {doc.get('details', '')}",
            "comments": [],
            "source": source,
            "added_by": added_by,
            "assigned_to": "",
            "created_at": doc['created_at'],
            "updated_at": doc['created_at']
        }
        await db.school_inquiries.insert_one(school_doc)
    elif inquiry_type == 'teacher':
        # Add to educator applications
        educator_doc = {
            "id": doc['id'],
            "name": doc['name'],
            "email": doc['email'],
            "phone": doc['phone'],
            "skills": [doc.get('offering', '')] if doc.get('offering') else [],
            "experience": "",
            "grades_comfortable": [],
            "city": doc.get('city', ''),
            "availability": "",
            "demo_ready": False,
            "status": "new",
            "notes": f"Details: {doc.get('details', '')}",
            "comments": [],
            "source": source,
            "added_by": added_by,
            "assigned_to": "",
            "created_at": doc['created_at'],
            "updated_at": doc['created_at']
        }
        await db.educator_applications.insert_one(educator_doc)
    elif inquiry_type in ['growth_partner', 'team']:
        # Add to growth partners collection
        partner_doc = {
            "id": doc['id'],
            "name": doc['name'],
            "email": doc['email'],
            "phone": doc['phone'],
            "city": doc.get('city', ''),
            "interest_type": doc.get('offering', ''),
            "details": doc.get('details', ''),
            "status": "new",
            "notes": "",
            "comments": [],
            "source": source,
            "added_by": added_by,
            "assigned_to": "",
            "created_at": doc['created_at'],
            "updated_at": doc['created_at']
        }
        await db.growth_partners.insert_one(partner_doc)
    
    return {"message": "Lead added successfully", "id": doc['id']}

@router.post("/inquiry/query")
async def create_inquiry_query(data: dict):
    query = InquiryQuery(**data)
    doc = query.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    doc['ticket_number'] = await get_next_ticket_number()

    # Get added_by user info and add as viewer
    added_by = data.get('added_by', '')
    if added_by:
        # Initialize viewers with the creator
        doc['viewers'] = [added_by]
        # Fetch user name for display
        user = await db.team_users.find_one({"id": added_by}, {"_id": 0})
        if not user:
            user = await db.admins.find_one({"id": added_by}, {"_id": 0})
        if user:
            doc['added_by_name'] = user.get('name', '')
    else:
        doc['viewers'] = []

    # Store in inquiry_queries collection (ticketing system)
    await db.inquiry_queries.insert_one(doc)

    return {"message": "Query submitted successfully", "id": doc['id'], "ticket_number": doc['ticket_number']}

@router.get("/inquiry/leads")
async def get_inquiry_leads(
    inquiry_type: Optional[str] = None,
    status: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    query = {}
    if inquiry_type:
        query["inquiry_type"] = inquiry_type
    if status:
        query["status"] = status
    leads = await db.inquiry_leads.find(query, {"_id": 0}).sort("created_at", -1).to_list(500)
    return leads

@router.get("/inquiry/queries")
async def get_inquiry_queries(
    inquiry_type: Optional[str] = None,
    status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    source: Optional[str] = None,
    query_type: Optional[str] = None,
    user_type: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = Query(250, ge=1, le=500),
    user: dict = Depends(get_current_user)
):
    from .support import (
        _assigned_to_clause, _source_extra_filter, _query_type_clause,
        _user_type_clause, _search_clause,
        build_user_support_visibility_clause, has_full_support_access, fetch_support_collection_for_list,
    )

    include_src, src_extra = _source_extra_filter("inquiry", source)
    if not include_src:
        return []

    clauses = []
    if src_extra:
        clauses.append(src_extra)
    if inquiry_type:
        clauses.append({"inquiry_type": inquiry_type})

    # Non-admin / non-support users can only see queries assigned to them, where they are viewers, or created by them
    if not has_full_support_access(user):
        clauses.append(build_user_support_visibility_clause(user))
    assignee_clause = _assigned_to_clause(assigned_to)
    if assignee_clause:
        clauses.append(assignee_clause)
    qt_clause = _query_type_clause("inquiry", query_type)
    if qt_clause:
        clauses.append(qt_clause)
    ut_clause = _user_type_clause("inquiry", user_type)
    if ut_clause:
        clauses.append(ut_clause)
    sc = _search_clause(search)
    if sc:
        clauses.append(sc)

    query = clauses[0] if len(clauses) == 1 else ({"$and": clauses} if clauses else {})
    return await fetch_support_collection_for_list(db.inquiry_queries, query, status, limit)

@router.patch("/inquiry/leads/{lead_id}")
async def update_inquiry_lead(lead_id: str, data: dict, user: dict = Depends(get_current_user)):
    update_data = {k: v for k, v in data.items() if v is not None}
    await db.inquiry_leads.update_one({"id": lead_id}, {"$set": update_data})
    return {"message": "Lead updated successfully"}

@router.patch("/inquiry/queries/{query_id}")
async def update_inquiry_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    update_data = {k: v for k, v in data.items() if v is not None}
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    update_data["updated_by"] = user.get("email", "admin")

    # Query across unified support_tickets so tickets from any source update cleanly
    existing = await db.support_tickets.find_one({"id": query_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Query not found")

    # Hold lifecycle: pause resolution timer
    new_status = data.get("status")
    if new_status is not None:
        prev_status = existing.get("status")
        now_iso = datetime.now(timezone.utc).isoformat()
        if new_status == "on_hold" and prev_status != "on_hold":
            update_data["hold_started_at"] = now_iso
            update_data["hold_reason"] = data.get("hold_reason") or existing.get("hold_reason") or "Other"
        elif prev_status == "on_hold" and new_status != "on_hold":
            try:
                if existing.get("hold_started_at"):
                    held = (datetime.now(timezone.utc) - datetime.fromisoformat(existing["hold_started_at"].replace("Z", "+00:00"))).total_seconds()
                    update_data["paused_seconds"] = int(existing.get("paused_seconds", 0) + max(0, held))
            except Exception:
                pass
            update_data["hold_started_at"] = None

    # Auto-set resolved_at when status → resolved/closed (if not already set)
    if data.get("status") in ("resolved", "closed"):
        if not existing.get("resolved_at"):
            update_data["resolved_at"] = datetime.now(timezone.utc).isoformat()
    elif data.get("status") in ("new", "open", "in_progress"):
        update_data["resolved_at"] = None

    if "status" in data:
        activity = {
            "type": "status_change",
            "new_status": data["status"],
            "by": user.get("name", user.get("email", "admin")),
            "date": datetime.now(timezone.utc).isoformat(),
        }
        await db.support_tickets.update_one(
            {"id": query_id},
            {"$set": update_data, "$push": {"activity_history": activity}},
        )
    else:
        await db.support_tickets.update_one({"id": query_id}, {"$set": update_data})
    return {"message": "Query updated successfully"}

@router.post("/inquiry/queries/{query_id}/assign")
async def assign_inquiry_query(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Assign an inquiry query to a user with optional deadline"""
    assigned_to = data.get("assigned_to")
    deadline = data.get("deadline")
    
    # Get the query
    query = await db.inquiry_queries.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    # Handle unassign case
    if not assigned_to or assigned_to == "":
        await db.inquiry_queries.update_one(
            {"id": query_id}, 
            {"$set": {"assigned_to": None, "deadline": None}}
        )
        return {"message": "Query unassigned"}
    
    # Get the user being assigned (supports team_users, center_users, admins, and fs_center_owner)
    from .support import _resolve_assignee, send_assignment_notifications
    assignee = await _resolve_assignee(assigned_to)
    
    assignee_name = assignee.get("name", "Team Member") if assignee else "Unknown"
    
    # Update the query with assignment
    update_data = {
        "assigned_to": assigned_to,
        "assigned_to_name": assignee_name,
        "assigned_at": datetime.now(timezone.utc).isoformat(),
        "assigned_by": user.get("email", "admin"),
        "deadline": deadline,
        "status": "in_progress" if query.get("status") == "open" else query.get("status")
    }
    
    activity = {
        "type": "assigned",
        "assigned_to": assigned_to,
        "assigned_to_name": assignee_name,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    await db.inquiry_queries.update_one(
        {"id": query_id}, 
        {"$set": update_data, "$push": {"activity_history": activity}}
    )

    # Fire WhatsApp + Email notifications (shared with /support/queries)
    notif_result = None
    try:
        notif_result = await send_assignment_notifications(
            query,
            assignee,
            assignee_name,
            query_id,
            deadline,
            assigned_by=user.get("name") or user.get("email"),
            include_inapp=True,
            assigned_by_id=str(user.get("id") or ""),
        )
    except Exception as e:
        print(f"[InquiryAssign] notification error: {e}")

    return {
        "message": "Query assigned successfully",
        "assigned_to": assignee_name,
        "notifications": notif_result or {},
    }

@router.delete("/inquiry/queries/{query_id}")
async def delete_inquiry_query(query_id: str, user: dict = Depends(get_current_user)):
    """Delete an inquiry query"""
    # Only admin can delete
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete queries")
    
    result = await db.inquiry_queries.delete_one({"id": query_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Query not found")
    
    return {"message": "Query deleted successfully"}

@router.post("/inquiry/queries/{query_id}/viewers")
async def manage_inquiry_query_viewers(query_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Add or remove viewers from an inquiry query"""
    action = data.get("action", "add")
    viewer_id = data.get("viewer_id")
    
    if not viewer_id:
        raise HTTPException(status_code=400, detail="viewer_id is required")
    
    query = await db.inquiry_queries.find_one({"id": query_id}, {"_id": 0})
    if not query:
        raise HTTPException(status_code=404, detail="Query not found")
    
    viewer = await db.team_users.find_one({"id": viewer_id}, {"_id": 0})
    if not viewer:
        viewer = await db.admins.find_one({"id": viewer_id}, {"_id": 0})
    viewer_name = viewer.get("name", "Unknown") if viewer else "Unknown"
    
    activity = {
        "type": "viewer_added" if action == "add" else "viewer_removed",
        "viewer_id": viewer_id,
        "viewer_name": viewer_name,
        "by": user.get("name", user.get("email", "admin")),
        "date": datetime.now(timezone.utc).isoformat()
    }
    
    if action == "add":
        await db.inquiry_queries.update_one(
            {"id": query_id},
            {"$addToSet": {"viewers": viewer_id}, "$push": {"activity_history": activity}}
        )
        return {"message": f"Viewer {viewer_name} added successfully"}
    else:
        await db.inquiry_queries.update_one(
            {"id": query_id},
            {"$pull": {"viewers": viewer_id}, "$push": {"activity_history": activity}}
        )
        return {"message": f"Viewer {viewer_name} removed successfully"}

# ========================
# HEALTH CHECK
# ========================

@router.get("/health")
async def health_check():
    return {"status": "healthy", "timestamp": datetime.now(timezone.utc).isoformat()}

@router.post("/admin/optimize-db")
async def optimize_database(user: dict = Depends(get_current_user)):
    """Manually trigger database index creation for better performance"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can optimize database")
    
    indexes_created = []
    try:
        # School Inquiries indexes
        await db.school_inquiries.create_index("id", unique=True)
        await db.school_inquiries.create_index("status")
        await db.school_inquiries.create_index("assigned_to")
        await db.school_inquiries.create_index("created_at")
        await db.school_inquiries.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("school_inquiries")
        
        # Student Inquiries indexes
        await db.student_inquiries.create_index("id", unique=True)
        await db.student_inquiries.create_index("status")
        await db.student_inquiries.create_index("assigned_to")
        await db.student_inquiries.create_index("demo_date")
        await db.student_inquiries.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("student_inquiries")
        
        # Educator Applications indexes
        await db.educator_applications.create_index("id", unique=True)
        await db.educator_applications.create_index("status")
        await db.educator_applications.create_index("assigned_to")
        await db.educator_applications.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("educator_applications")
        
        # Support Queries indexes
        await db.support_queries.create_index("id", unique=True)
        await db.support_queries.create_index("status")
        await db.support_queries.create_index("assigned_to")
        await db.support_queries.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("support_queries")
        
        # Inquiry Queries indexes
        await db.inquiry_queries.create_index("id", unique=True)
        await db.inquiry_queries.create_index("status")
        await db.inquiry_queries.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("inquiry_queries")
        
        # Support Tickets indexes
        await db.support_tickets.create_index("id", unique=True)
        await db.support_tickets.create_index("status")
        await db.support_tickets.create_index("source")
        await db.support_tickets.create_index([("status", 1), ("created_at", -1)])
        indexes_created.append("support_tickets")
        
        # Team Users indexes
        await db.team_users.create_index("id", unique=True)
        await db.team_users.create_index("email")
        indexes_created.append("team_users")
        
        # School Expenses indexes
        await db.school_expenses.create_index("id", unique=True)
        await db.school_expenses.create_index("school_id")
        await db.school_expenses.create_index([("school_id", 1), ("created_at", -1)])
        indexes_created.append("school_expenses")
        
        # External API Keys indexes
        await db.external_api_keys.create_index("id", unique=True)
        await db.external_api_keys.create_index("key", unique=True)
        indexes_created.append("external_api_keys")
        
        # GP Applications indexes
        await db.gp_applications.create_index("id", unique=True)
        await db.gp_applications.create_index("status")
        indexes_created.append("gp_applications")
        
        # Growth Partners indexes
        await db.growth_partners.create_index("id", unique=True)
        await db.growth_partners.create_index("status")
        indexes_created.append("growth_partners")
        
        # ═══ PAYMENT & HIGH-TRAFFIC INDEXES ═══════════════════════════════
        # Student Payments - Critical for payment lookups
        await db.student_payments.create_index("id", unique=True)
        await db.student_payments.create_index("school_id")
        await db.student_payments.create_index("student_id")
        await db.student_payments.create_index("order_id")
        await db.student_payments.create_index("payment_status")
        await db.student_payments.create_index([("school_id", 1), ("payment_status", 1)])
        await db.student_payments.create_index([("school_id", 1), ("created_at", -1)])
        indexes_created.append("student_payments")
        
        # School Payments - For school-level payment tracking
        await db.school_payments.create_index("id", unique=True)
        await db.school_payments.create_index("school_id")
        await db.school_payments.create_index("order_id")
        await db.school_payments.create_index([("school_id", 1), ("created_at", -1)])
        indexes_created.append("school_payments")
        
        # Students - For student lookups during payments
        await db.students.create_index("id", unique=True)
        await db.students.create_index("school_id")
        await db.students.create_index("phone")
        await db.students.create_index("email")
        await db.students.create_index([("school_id", 1), ("status", 1)])
        indexes_created.append("students")
        
        # Blogs - For public-facing blog queries
        await db.blogs.create_index("id", unique=True)
        await db.blogs.create_index("slug", unique=True)
        await db.blogs.create_index("status")
        await db.blogs.create_index([("status", 1), ("published_at", -1)])
        indexes_created.append("blogs")
        
        # Sessions - For auth lookups
        await db.sessions.create_index("token", unique=True)
        await db.sessions.create_index("user_id")
        await db.sessions.create_index("expires_at")
        indexes_created.append("sessions")
        
        return {
            "message": "Database optimization complete",
            "indexes_created": indexes_created,
            "collections_optimized": len(indexes_created)
        }
    except Exception as e:
        return {
            "message": f"Partial optimization - some indexes may already exist: {str(e)}",
            "indexes_created": indexes_created
        }

@router.get("/admin/mongodb-info")
async def get_mongodb_info(request: Request, user: dict = Depends(get_current_user)):
    """Get MongoDB connection info for data export/migration"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can access MongoDB info")
    
    try:
        # Get database stats
        db_name = os.environ.get("DB_NAME", "test_database")
        mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
        
        # Get user's IP address
        client_ip = request.client.host if request.client else None
        forwarded_for = request.headers.get("X-Forwarded-For")
        if forwarded_for:
            client_ip = forwarded_for.split(",")[0].strip()
        
        # Build a sanitized connection string (mask password if present)
        connection_display = mongo_url
        if "@" in mongo_url:
            # Has credentials - mask the password
            parts = mongo_url.split("@")
            prefix = parts[0]
            suffix = parts[1]
            if ":" in prefix:
                user_pass = prefix.split("//")[1] if "//" in prefix else prefix
                if ":" in user_pass:
                    username = user_pass.split(":")[0]
                    connection_display = f"mongodb+srv://{username}:****@{suffix}"
        
        # Get collection stats
        collections_info = []
        collection_names = await db.list_collection_names()
        for col_name in sorted(collection_names):
            try:
                count = await db[col_name].count_documents({})
                collections_info.append({"name": col_name, "count": count})
            except Exception:
                collections_info.append({"name": col_name, "count": "N/A"})
        
        # For export, provide the actual connection string (admin only)
        export_connection = f"{mongo_url}/{db_name}"
        if not mongo_url.endswith("/"):
            export_connection = f"{mongo_url}/{db_name}"
        
        # Get whitelisted IPs from database
        whitelisted_ips = []
        try:
            whitelist_docs = await db.mongodb_whitelist.find({}, {"_id": 0}).to_list(100)
            whitelisted_ips = whitelist_docs
        except Exception:
            pass
        
        return {
            "db_name": db_name,
            "connection_string": export_connection,
            "collections": collections_info,
            "total_collections": len(collection_names),
            "export_command": f'mongodump --uri="{export_connection}" --archive=backup.gz --gzip',
            "your_ip": client_ip,
            "whitelisted_ips": whitelisted_ips
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to get MongoDB info: {str(e)}")

@router.post("/admin/mongodb-whitelist-ip")
async def whitelist_ip(data: dict, user: dict = Depends(get_current_user)):
    """Add an IP address to the whitelist"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can manage IP whitelist")
    
    ip_address = data.get("ip_address", "").strip()
    description = data.get("description", "")
    
    if not ip_address:
        raise HTTPException(status_code=400, detail="IP address is required")
    
    # Basic IP validation
    import re
    ip_pattern = r'^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$|^0\.0\.0\.0\/0$'
    if not re.match(ip_pattern, ip_address):
        raise HTTPException(status_code=400, detail="Invalid IP address format")
    
    # Check if already exists
    existing = await db.mongodb_whitelist.find_one({"ip": ip_address})
    if existing:
        raise HTTPException(status_code=400, detail="IP already whitelisted")
    
    # Add to whitelist
    await db.mongodb_whitelist.insert_one({
        "ip": ip_address,
        "description": description,
        "added_by": user.get("email"),
        "added_at": datetime.now(timezone.utc).isoformat()
    })
    
    return {"message": f"IP {ip_address} added to whitelist", "success": True}

@router.delete("/admin/mongodb-whitelist-ip/{ip_address}")
async def remove_whitelisted_ip(ip_address: str, user: dict = Depends(get_current_user)):
    """Remove an IP address from the whitelist"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can manage IP whitelist")
    
    from urllib.parse import unquote
    ip_address = unquote(ip_address)
    
    result = await db.mongodb_whitelist.delete_one({"ip": ip_address})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="IP not found in whitelist")
    
    return {"message": f"IP {ip_address} removed from whitelist", "success": True}

# Cloudinary signature endpoint for frontend uploads
@router.get("/cloudinary/signature")
async def get_cloudinary_signature(
    resource_type: str = Query("raw", enum=["image", "video", "raw"]),
    folder: str = Query("oll_uploads"),
    user: dict = Depends(get_current_user),
):
    """Generate signed upload parameters for Cloudinary.

    SEC-003: authenticated callers only — anonymous access would let anyone
    mint signed upload tokens against our Cloudinary account (bandwidth /
    storage abuse and content-hosting on our domain).
    """
    ALLOWED_FOLDERS = ("oll_uploads", "oll_documents", "oll_images", "oll_mou", "oll_invoices")
    if not any(folder.startswith(f) for f in ALLOWED_FOLDERS):
        folder = "oll_uploads"
    
    timestamp = int(time.time())
    params = {
        "timestamp": timestamp,
        "folder": folder,
    }
    
    signature = _get_cloudinary().utils.api_sign_request(
        params,
        os.getenv("CLOUDINARY_API_SECRET")
    )
    
    return {
        "signature": signature,
        "timestamp": timestamp,
        "cloud_name": os.getenv("CLOUDINARY_CLOUD_NAME"),
        "api_key": os.getenv("CLOUDINARY_API_KEY"),
        "folder": folder,
        "resource_type": resource_type
    }

# File Upload Endpoint - Uses Cloudinary for cloud storage (with retry, no MongoDB base64 fallback)
MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_CLOUDINARY_RETRIES = 3

@router.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    type: str = Form("general"),
    user: dict = Depends(get_current_user),
):
    """Upload a file to Cloudinary cloud storage with retry logic.

    SEC-003: authenticated callers only — anonymous access would let
    anyone burn Cloudinary storage/bandwidth and host content on our
    domain.
    """
    logger = logging.getLogger("upload")

    # SEC-003 hardening: only allowlisted `type` values so a caller can't
    # scatter uploads across arbitrary Cloudinary folders.
    ALLOWED_TYPES = {"general", "documents", "images", "mou", "invoices", "profile", "attachments"}
    if type not in ALLOWED_TYPES:
        type = "general"

    allowed_extensions = {'.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.heic', '.heif', '.xlsx', '.xls', '.csv', '.ppt', '.pptx'}
    raw_filename = (file.filename or "").strip()
    file_ext = Path(raw_filename).suffix.lower() if raw_filename else ""

    # Fallback extension inference from MIME type (e.g. mobile camera blobs)
    if not file_ext and file.content_type:
        mime_to_ext = {
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/png": ".png",
            "image/webp": ".webp",
            "image/gif": ".gif",
            "image/heic": ".heic",
            "image/heif": ".heif",
            "application/pdf": ".pdf",
        }
        file_ext = mime_to_ext.get(file.content_type.lower(), "")

    if file_ext not in allowed_extensions:
        await file.close()
        raise HTTPException(status_code=400, detail="File type not allowed")

    try:
        # Read & enforce strict 10 MB file size limit
        content = await file.read()
        if len(content) > MAX_UPLOAD_SIZE_BYTES:
            size_mb = len(content) / (1024 * 1024)
            raise HTTPException(
                status_code=413,
                detail=f"File is too large ({size_mb:.2f} MB). Maximum allowed file size is 10 MB.",
            )

        # Determine resource type for Cloudinary
        image_extensions = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.heif'}
        resource_type = "image" if file_ext in image_extensions else "raw"

        # For images, omit extension from public_id so Cloudinary doesn't create double extensions (.jpg.jpg)
        base_id = f"{type}_{uuid.uuid4().hex}"
        public_id = base_id if resource_type == "image" else f"{base_id}{file_ext}"
        unique_filename = f"{base_id}{file_ext}"
        folder = f"oll_{type}"

        last_error = None
        result = None

        for attempt in range(1, MAX_CLOUDINARY_RETRIES + 1):
            buf = None
            try:
                buf = BytesIO(content)
                result = await asyncio.to_thread(
                    _get_cloudinary().uploader.upload,
                    buf,
                    public_id=public_id,
                    folder=folder,
                    resource_type=resource_type,
                    overwrite=True,
                )
                if result and result.get("secure_url"):
                    break
                raise RuntimeError("Cloudinary returned empty secure_url")
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "Cloudinary upload attempt %d/%d failed for %s: %s",
                    attempt,
                    MAX_CLOUDINARY_RETRIES,
                    raw_filename or unique_filename,
                    exc,
                )
                if attempt < MAX_CLOUDINARY_RETRIES:
                    await asyncio.sleep(0.5 * attempt)
            finally:
                if buf is not None:
                    buf.close()

        if not result or not result.get("secure_url"):
            logger.error(
                "Cloudinary upload failed after %d attempts for %s: %s",
                MAX_CLOUDINARY_RETRIES,
                raw_filename or unique_filename,
                last_error,
            )
            raise HTTPException(
                status_code=502,
                detail=f"Cloudinary upload failed after {MAX_CLOUDINARY_RETRIES} attempts. Please try again.",
            )

        file_url = result.get("secure_url")

        # Store metadata reference in MongoDB (URL only — no base64 file storage)
        file_doc = {
            "filename": unique_filename,
            "original_name": raw_filename or unique_filename,
            "cloudinary_public_id": result.get("public_id"),
            "cloudinary_url": file_url,
            "resource_type": resource_type,
            "size": len(content),
            "type": type,
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
        }
        await db.uploaded_files.insert_one(file_doc)

        return {"url": file_url, "filename": unique_filename, "public_id": result.get("public_id")}
    finally:
        await file.close()


# Alias used by the admin blog form + RichTextEditor — same payload shape so
# both the ImageUploadField and TipTap inline uploader "just work".
@router.post("/upload/image")
async def upload_image(
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    """Thin wrapper over `/upload` that pins `type=images` so blog uploads
    land in the images folder and the client gets a stable public URL
    back. Previously the admin blog editor hit this path, got a 404 and
    silently fell back to inlining the photo as base64 — which broke
    `POST /api/blogs` because the content payload bloated past Mongo's
    16 MB document limit."""
    return await upload_file(file=file, type="images", user=user)

# Proxy endpoint - fetches a Cloudinary/uploaded URL via the backend and re-serves it
# with the correct Content-Type and filename. Fixes the case where Cloudinary stripped
# the extension from public_id (raw uploads) and serves files as application/octet-stream
# with no filename extension, breaking previews and downloads on user machines.
# NOTE: must be declared BEFORE /files/{filename} so FastAPI matches /files/proxy first.
@router.get("/files/proxy")
async def proxy_uploaded_file(
    url: str = Query(..., description="Stored file URL (Cloudinary or /api/files/...)"),
    download: int = Query(0, description="1 to force download (attachment), 0 to view inline"),
    name: Optional[str] = Query(None, description="Optional explicit filename"),
):
    """Stream a file from its stored URL through the backend with proper Content-Type."""
    from fastapi.responses import Response

    # Look up the uploaded file record to get the original filename & content-type
    file_doc = await db.uploaded_files.find_one({"cloudinary_url": url})
    if not file_doc and url and "/api/files/" in url:
        fn = url.rsplit("/", 1)[-1]
        file_doc = await db.uploaded_files.find_one({"filename": fn})

    # Caller-supplied `name` (set by the frontend `Download` button as
    # `MOU_<SchoolName>.pdf` or similar) wins over the original-upload name —
    # admins want files saved with the user-friendly school name, NOT the
    # internal Cloudinary public_id (e.g. "general_1fda44b674964d5cbf40519...").
    original_name = name or (file_doc or {}).get("original_name") or "download"
    safe_name = "".join(c if c.isalnum() or c in "._- " else "_" for c in original_name)
    if "." not in safe_name:
        # If the source URL has a known extension, use it; otherwise default to .pdf
        url_lower = (url or "").lower().split("?")[0]
        ext_guess = ".pdf"
        for e in (".pdf", ".png", ".jpg", ".jpeg", ".docx", ".xlsx", ".csv", ".webp"):
            if url_lower.endswith(e):
                ext_guess = e
                break
        safe_name = safe_name + ext_guess

    ext = Path(safe_name).suffix.lower()
    content_types = {
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.xls': 'application/vnd.ms-excel',
        '.csv': 'text/csv',
    }
    content_type = (
        (file_doc or {}).get("content_type")
        or content_types.get(ext, 'application/octet-stream')
    )

    content: Optional[bytes] = None
    if file_doc and file_doc.get("data"):
        import base64
        try:
            content = base64.b64decode(file_doc["data"])
            # A sentinel-sized "data" field (a few bytes) indicates a migration
            # placeholder, not the real file. Fall through to fetch from
            # Cloudinary so the user actually gets the document.
            if content is None or len(content) < 32:
                content = None
        except Exception:
            content = None

    # ── FAST PATH: 302-redirect to Cloudinary when the URL is publicly
    # accessible. This skips backend buffering entirely (no memory pressure,
    # no Cloudflare 100s timeout on large MOU PDFs) and lets the browser
    # download directly from Cloudinary's edge.
    #
    # We only redirect when the user is NOT forcing a downloaded filename
    # (because the Content-Disposition header has to come from the backend),
    # AND when a quick HEAD check confirms the URL responds without auth.
    if content is None and not download:
        from fastapi.responses import RedirectResponse
        fetch_url = (file_doc or {}).get("cloudinary_url") or url
        if fetch_url.startswith(("http://", "https://")) and "cloudinary.com" in fetch_url:
            try:
                async with httpx.AsyncClient(timeout=4.0, follow_redirects=True) as client:
                    head = await client.head(fetch_url)
                if 200 <= head.status_code < 300:
                    return RedirectResponse(url=fetch_url, status_code=302)
            except httpx.HTTPError:
                pass  # fall through to full proxy
    if content is None:
        fetch_url = (file_doc or {}).get("cloudinary_url") or url
        if not fetch_url.startswith(("http://", "https://")):
            raise HTTPException(status_code=400, detail="Invalid URL")

        # Strategy: try multiple candidate URLs in order until one succeeds.
        # Order matters — direct unsigned URL is the most reliable for legacy
        # MOUs that were uploaded WITHOUT a file extension in the public_id
        # (signing those URLs sometimes appends ".pdf" and Cloudinary returns
        # 404 because the stored public_id has no extension).
        import re as _re_local
        candidate_urls: List[str] = [fetch_url]

        if "cloudinary.com" in fetch_url:
            try:
                cl = _get_cloudinary()
                m = _re_local.search(
                    r'/(image|raw|video)/upload/(?:v\d+/)?(.+?)(\?|$)', fetch_url
                )
                if m:
                    resource_type = m.group(1)
                    public_id_raw = m.group(2)
                    public_id = _re_local.sub(r'^[a-z_]+:[^/]+/', '', public_id_raw)
                    # PRIVATE DOWNLOAD URL (highest priority)
                    # The OLL Cloudinary account has "Restricted media types"
                    # enabled for `raw` resources, so the public delivery URL
                    # (even with sign_url=True) returns 401. The Admin API's
                    # private_download_url helper bakes the api_key + a HMAC
                    # signature into a download URL that works regardless of
                    # delivery restrictions — this is the ONLY reliable path
                    # for fetching MOU PDFs and similar restricted assets.
                    try:
                        priv_url = cl.utils.private_download_url(
                            public_id, format="",  # public_id already carries the extension
                            resource_type=resource_type, type="upload",
                        )
                        if priv_url and priv_url not in candidate_urls:
                            candidate_urls.insert(0, priv_url)  # try FIRST
                    except Exception as e:
                        logging.warning(f"[FileProxy] private_download_url failed: {e}")
                    # Add the signed URL as a secondary candidate (works for
                    # account-level signed-delivery enforcement)
                    signed_url, _ = cl.utils.cloudinary_url(
                        public_id, resource_type=resource_type,
                        sign_url=True, secure=True, type="upload",
                    )
                    if signed_url and signed_url not in candidate_urls:
                        candidate_urls.append(signed_url)
                    # Also try the OTHER resource type — many older PDFs were
                    # accidentally stored under "image" instead of "raw" or
                    # vice-versa.
                    alt_type = "image" if resource_type == "raw" else "raw"
                    alt_url = fetch_url.replace(
                        f"/{resource_type}/upload/", f"/{alt_type}/upload/"
                    )
                    if alt_url not in candidate_urls:
                        candidate_urls.append(alt_url)
            except Exception as e:
                logging.warning(f"[FileProxy] Cloudinary sign failed ({e}); using direct URL")

        last_status = None
        last_error = None
        for cand in candidate_urls:
            try:
                # 8 s per candidate × ≤4 candidates = ≤32 s total — well below
                # Cloudflare's 100 s origin timeout. Previously 30 s × 4 could
                # take 120 s and trigger a Cloudflare 502 "Host Error".
                async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                    resp = await client.get(cand)
                if resp.status_code < 400 and len(resp.content) > 0:
                    content = resp.content
                    break
                last_status = resp.status_code
            except httpx.HTTPError as e:
                last_error = str(e)
                continue
        if content is None:
            detail = f"Failed to fetch file (last status {last_status})" if last_status else f"Failed to fetch file: {last_error}"
            raise HTTPException(status_code=502, detail=detail)

    disposition = "attachment" if download else "inline"
    headers = {
        "Content-Disposition": f'{disposition}; filename="{safe_name}"',
        "Cache-Control": "private, max-age=3600",
    }
    return Response(content=content, media_type=content_type, headers=headers)

# Serve uploaded files - checks Cloudinary first, then MongoDB, then local
@router.get("/files/{filename}")
async def serve_file(filename: str):
    """Serve uploaded files - redirects to Cloudinary URL if available"""
    import base64
    from fastapi.responses import Response, RedirectResponse
    
    # Try to find file in MongoDB
    file_doc = await db.uploaded_files.find_one({"filename": filename})
    
    if file_doc:
        # If file is on Cloudinary, redirect to Cloudinary URL
        if file_doc.get("cloudinary_url"):
            return RedirectResponse(url=file_doc["cloudinary_url"], status_code=302)
        
        # Otherwise serve from MongoDB base64 data
        if file_doc.get("data"):
            content = base64.b64decode(file_doc["data"])
            return Response(
                content=content,
                media_type=file_doc.get("content_type", "application/octet-stream"),
                headers={
                    "Content-Disposition": f'inline; filename="{file_doc.get("original_name", filename)}"'
                }
            )
    
    # Fallback to local file (for backward compatibility)
    file_path = UPLOAD_DIR / filename  # noqa: F821
    if file_path.exists():
        content_types = {
            '.pdf': 'application/pdf',
            '.doc': 'application/msword',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg'
        }
        ext = Path(filename).suffix.lower()
        content_type = content_types.get(ext, 'application/octet-stream')
        
        with open(file_path, "rb") as f:
            content = f.read()
        
        return Response(
            content=content,
            media_type=content_type,
            headers={"Content-Disposition": f'inline; filename="{filename}"'}
        )
    
    raise HTTPException(status_code=404, detail="File not found")

# Backward compatibility: redirect old /api/uploads/ URLs to new /api/files/ endpoint
@router.get("/uploads/{filename}")
async def serve_uploaded_file_legacy(filename: str):
    """Backward compatibility endpoint - redirects to new /api/files/ endpoint"""
    from fastapi.responses import RedirectResponse
    return RedirectResponse(url=f"/api/files/{filename}", status_code=307)

# Admin endpoint to migrate files to Cloudinary
@router.post("/admin/migrate-files-to-cloudinary")
async def migrate_files_to_cloudinary(user: dict = Depends(get_current_user)):
    """Migrate all MongoDB-stored files to Cloudinary for better performance"""
    import base64
    
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    migrated = 0
    skipped = 0
    errors = []
    
    # Find all files stored in MongoDB (with base64 data)
    cursor = db.uploaded_files.find({"data": {"$exists": True}, "cloudinary_url": {"$exists": False}})
    
    async for file_doc in cursor:
        try:
            filename = file_doc.get("filename", "")
            content = base64.b64decode(file_doc["data"])
            
            # Determine resource type
            ext = Path(filename).suffix.lower()
            image_extensions = {'.png', '.jpg', '.jpeg', '.gif', '.webp'}
            resource_type = "image" if ext in image_extensions else "raw"
            
            # Determine folder from type
            file_type = file_doc.get("type", "general")
            folder = f"oll_{file_type}"
            
            # Upload to Cloudinary
            result = _get_cloudinary().uploader.upload(
                BytesIO(content),
                public_id=Path(filename).stem,
                folder=folder,
                resource_type=resource_type,
                overwrite=True
            )
            await db.uploaded_files.update_one(
                {"_id": file_doc["_id"]},
                {
                    "$set": {
                        "cloudinary_url": result.get("secure_url"),
                        "cloudinary_public_id": result.get("public_id"),
                        "migrated_to_cloudinary": True,
                        "migrated_at": datetime.now(timezone.utc).isoformat()
                    },
                    "$unset": {"data": ""}  # Remove base64 data to save space
                }
            )
            
            migrated += 1
        except Exception as e:
            errors.append({"filename": file_doc.get("filename", "unknown"), "error": str(e)})
    
    return {
        "success": True,
        "migrated": migrated,
        "skipped": skipped,
        "errors": errors,
        "message": f"Migrated {migrated} files to Cloudinary"
    }

# Legacy migration endpoint (kept for backward compatibility)
@router.post("/admin/migrate-files")
async def migrate_local_files_to_mongodb(user: dict = Depends(get_current_user)):
    """Migrate all local uploaded files to Cloudinary (updated to use Cloudinary)"""
    
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    
    migrated = 0
    skipped = 0
    errors = []
    
    if UPLOAD_DIR.exists():  # noqa: F821
        for file_path in UPLOAD_DIR.iterdir():  # noqa: F821
            if file_path.is_file():
                filename = file_path.name
                
                # Check if already migrated
                existing = await db.uploaded_files.find_one({
                    "filename": filename,
                    "cloudinary_url": {"$exists": True}
                })
                if existing:
                    skipped += 1
                    continue
                
                try:
                    with open(file_path, "rb") as f:
                        content = f.read()
                    
                    ext = Path(filename).suffix.lower()
                    
                    # Determine type from filename prefix
                    file_type = "general"
                    for prefix in ["mou_", "invoice_", "receipt_", "resume_", "document_"]:
                        if filename.startswith(prefix):
                            file_type = prefix.rstrip("_")
                            break
                    
                    # Determine resource type
                    image_extensions = {'.png', '.jpg', '.jpeg', '.gif', '.webp'}
                    resource_type = "image" if ext in image_extensions else "raw"
                    folder = f"oll_{file_type}"
                    
                    # Upload to Cloudinary
                    result = _get_cloudinary().uploader.upload(
                        BytesIO(content),
                        public_id=Path(filename).stem,
                        folder=folder,
                        resource_type=resource_type,
                        overwrite=True
                    )
                    
                    # Store reference in MongoDB
                    file_doc = {
                        "filename": filename,
                        "original_name": filename,
                        "cloudinary_public_id": result.get("public_id"),
                        "cloudinary_url": result.get("secure_url"),
                        "resource_type": resource_type,
                        "size": len(content),
                        "type": file_type,
                        "uploaded_at": datetime.now(timezone.utc).isoformat(),
                        "migrated": True
                    }
                    
                    # Upsert to avoid duplicates
                    await db.uploaded_files.update_one(
                        {"filename": filename},
                        {"$set": file_doc},
                        upsert=True
                    )
                    
                    migrated += 1
                except Exception as e:
                    errors.append({"filename": filename, "error": str(e)})
    
    return {
        "success": True,
        "migrated": migrated,
        "skipped": skipped,
        "errors": errors,
        "message": f"Migrated {migrated} files to Cloudinary"
    }

# ========================
# BACKGROUND JOB ENDPOINTS - For Cron/Scheduler
# ========================

@router.post("/admin/trigger/overdue-check")
async def trigger_overdue_check(user: dict = Depends(get_current_user)):
    """Manually trigger overdue ticket check"""
    await check_overdue_tickets()  # noqa: F821
    return {"message": "Overdue ticket check triggered"}

@router.post("/admin/trigger/meeting-reminders")
async def trigger_meeting_reminders(user: dict = Depends(get_current_user)):
    """Manually trigger school meeting reminders check"""
    await check_school_meeting_reminders()  # noqa: F821
    return {"message": "Meeting reminders check triggered"}

@router.post("/admin/trigger/daily-digest")
async def trigger_daily_digest(user: dict = Depends(get_current_user)):
    """Manually trigger School CRM daily digest email"""
    await send_school_crm_daily_digest()  # noqa: F821
    return {"message": "Daily digest triggered"}

@router.post("/admin/test/whatsapp")
async def test_whatsapp_notification(
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Test WhatsApp notification - send any template"""


# ── File Proxy ──────────────────────────────────────────────────────────────
# Proxies authenticated file downloads so the browser never needs to handle
# auth headers directly.  Trusted sources:
#   • res.cloudinary.com   → uses Cloudinary signed URL to bypass 401
#   • *.emergent.host      → adds X-API-Key (VENDORPLUS_API_KEY)

import re as _re

_TRUSTED = [
    r'res\.cloudinary\.com',
    r'[^.]+\.emergent\.host',
    r'[^.]+\.containers\.snapdeploy\.app',
    r'vendor-panel-6kjc\.onrender\.com',
]


def _is_trusted(url: str) -> bool:
    return any(_re.search(p, url) for p in _TRUSTED)


@router.get("/proxy/file")
async def proxy_file(
    url: str,
    filename: Optional[str] = None,
    token: Optional[str] = None,
    authorization: Optional[str] = Header(default=None),
):
    """Proxy a remote file through the backend with appropriate auth headers.

    Supported sources:
    - Cloudinary raw resources (generates signed URL to bypass 401)
    - VendorPlus / emergent.host files (adds X-API-Key header)

    Authentication: requires a valid JWT, accepted via EITHER the
    `Authorization: Bearer <token>` header (used by axios) OR a `?token=`
    query parameter (used when admin opens the file URL directly in a new
    browser tab — browsers don't propagate the Authorization header for
    plain `<a href>` / `window.open` navigations).
    """
    # ── Authenticate via header OR query token ────────────────────────────────
    raw_token = None
    if authorization and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    elif token:
        raw_token = token.strip()
    if not raw_token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        from .shared import SECRET_KEY, ALGORITHM
        jwt.decode(raw_token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    if not url or not _is_trusted(url):
        raise HTTPException(status_code=400, detail="URL is not from a trusted source")

    fetch_url = url
    fetch_candidates: list = []
    fetch_headers: dict = {}
    cloudinary_priv_url = None  # set below for Cloudinary; used as primary fetch URL
    signed_url = None

    # ── Cloudinary: generate signed URL so raw resources are accessible ──────
    if "cloudinary.com" in url:
        try:
            cl = _get_cloudinary()
            # Extract resource type and public_id from URL
            # e.g. /raw/upload/v123/oll_invoice/invoice_abc.pdf
            m = _re.search(r'/(image|raw|video)/upload/(?:v\d+/)?(.+?)(\?|$)', url)
            if m:
                resource_type = m.group(1)
                public_id_raw = m.group(2)
                # Strip any Cloudinary transformation prefix (e.g. fl_attachment:...)
                public_id = _re.sub(r'^[a-z_]+:[^/]+/', '', public_id_raw)
                # PRIMARY for raw files: private_download_url bypasses Cloudinary's
                # Restricted Media Types 401 on `raw` uploads.
                if resource_type == "raw":
                    try:
                        cloudinary_priv_url = cl.utils.private_download_url(
                            public_id, format="",  # public_id already carries the extension
                            resource_type=resource_type, type="upload",
                        )
                    except Exception as e:
                        logging.warning(f"[Proxy] private_download_url failed ({e}); will try signed URL")
                # Signed delivery URL (also works for `image` resources where private_download_url 404s)
                signed_url, _ = cl.utils.cloudinary_url(
                    public_id,
                    resource_type=resource_type,
                    sign_url=True,
                    secure=True,
                    type="upload",
                )
        except Exception as e:
            logging.warning(f"[Proxy] Cloudinary sign failed ({e}), trying direct fetch")
            # Fall through with original URL

    # ── VendorPlus / emergent.host / Snapdeploy: add API key ───────────────────
    elif "emergent.host" in url or "containers.snapdeploy.app" in url or "vendor-panel-6kjc.onrender.com" in url:
        vp_key = (
            os.environ.get("PROCUREWAY_API_KEY", "")
            if ("onrender.com" in url or "containers.snapdeploy.app" in url)
            else os.environ.get("VENDORPLUS_API_KEY", "")
        )
        if vp_key:
            fetch_headers["X-API-Key"] = vp_key

    for candidate in (cloudinary_priv_url, signed_url, url):
        if candidate and candidate not in fetch_candidates:
            fetch_candidates.append(candidate)

    # ── Fetch and stream ──────────────────────────────────────────────────────
    try:
        resp = None
        async with httpx.AsyncClient(timeout=30, follow_redirects=True) as client:
            for candidate in fetch_candidates:
                resp = await client.get(candidate, headers=fetch_headers)
                if resp.status_code in (200, 206):
                    break

        if resp is None or resp.status_code not in (200, 206):
            code = resp.status_code if resp is not None else 502
            raise HTTPException(
                status_code=code,
                detail=f"Remote file returned HTTP {code}",
            )

        content_type = (resp.headers.get("content-type") or "application/octet-stream").split(";")[0].strip().lower()
        # Normalise: Cloudinary often returns application/octet-stream for raw
        # uploads. Check exact URL extension first, then magic bytes, and only
        # infer PDF from "invoice" in path if neither matched (never override
        # .jpg/.png invoice images as application/pdf!).
        url_path = url.lower().split("?")[0]
        ext_map = {
            ".pdf": "application/pdf",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
            ".gif": "image/gif",
            ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }
        matched_ext_ct = None
        for ext, ct in ext_map.items():
            if url_path.endswith(ext):
                matched_ext_ct = ct
                break
        if matched_ext_ct:
            content_type = matched_ext_ct

        if content_type in ("application/octet-stream", "binary/octet-stream", "application/x-download", ""):
            head = resp.content[:16]
            if head.startswith(b"%PDF"):
                content_type = "application/pdf"
            elif head.startswith(b"\xff\xd8\xff"):
                content_type = "image/jpeg"
            elif head.startswith(b"\x89PNG"):
                content_type = "image/png"
            elif head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                content_type = "image/webp"
            elif head[:4] == b"GIF8":
                content_type = "image/gif"
            elif "invoice" in url_path:
                content_type = "application/pdf"

        disp_name = (
            filename
            or url.rstrip("/").split("/")[-1].split("?")[0]
            or "file"
        )
        if content_type == "application/pdf" and not disp_name.lower().endswith(".pdf"):
            disp_name += ".pdf"

        # Force `attachment` (browser downloads) when the caller passed a
        # `filename` query param. That's how AdminOrders → "Download MOU"
        # button signals intent. Without this, Content-Disposition: inline
        # would open the file in a new tab instead of saving to disk.
        disposition = "attachment" if filename else "inline"

        return StreamingResponse(
            iter([resp.content]),
            media_type=content_type,
            headers={
                "Content-Disposition": f'{disposition}; filename="{disp_name}"',
                "Cache-Control": "private, max-age=3600",
            },
        )
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch remote file: {exc}")


# ── Site Maintenance / Warning Banner ─────────────────────────────────────────
def _parse_banner_time(value: str) -> Optional[datetime]:
    if not value:
        return None
    normalized = value[:-1] + "+00:00" if value.endswith("Z") else value
    parsed = datetime.fromisoformat(normalized)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone(timedelta(hours=5, minutes=30)))


def _format_hhmm_12h(hhmm: str) -> str:
    m = re.match(r"^(\d{2}):(\d{2})$", (hhmm or "").strip())
    if not m:
        return ""
    h, mins = int(m.group(1)), m.group(2)
    if h > 23 or int(mins) > 59:
        return ""
    period = "PM" if h >= 12 else "AM"
    h12 = h % 12 or 12
    return f"{h12}:{mins} {period}"


def _parse_12h_to_24h(label: str) -> str:
    m = re.match(r"^(\d{1,2}):(\d{2})\s*(AM|PM)$", (label or "").strip(), re.IGNORECASE)
    if not m:
        return ""
    h, mins, period = int(m.group(1)), m.group(2), m.group(3).upper()
    if period == "PM" and h < 12:
        h += 12
    if period == "AM" and h == 12:
        h = 0
    return f"{h:02d}:{mins}"


def _extract_window_times_from_message(msg: str) -> tuple[str, str]:
    text = msg or ""
    m = re.search(
        r"(?:from\s+|\()(\d{1,2}:\d{2}\s*[AP]M)\s*(?:to|[–-])\s*(\d{1,2}:\d{2}\s*[AP]M)\s*IST",
        text,
        re.IGNORECASE,
    )
    if m:
        return _parse_12h_to_24h(m.group(1)), _parse_12h_to_24h(m.group(2))
    m_start = re.search(r"from\s+(\d{1,2}:\d{2}\s*[AP]M)\s*IST", text, re.IGNORECASE)
    if m_start:
        return _parse_12h_to_24h(m_start.group(1)), ""
    m_end = re.search(r"until\s+(\d{1,2}:\d{2}\s*[AP]M)\s*IST", text, re.IGNORECASE)
    if m_end:
        return "", _parse_12h_to_24h(m_end.group(1))
    return "", ""


def _build_common_banner_message(m_start: str, m_end: str) -> str:
    s = _format_hhmm_12h(m_start)
    e = _format_hhmm_12h(m_end)
    if s and e:
        return (
            f"Scheduled website maintenance: Do not use the website from {s} to {e} IST. "
            "Please save your work and avoid modifying any data during this time."
        )
    if s:
        return (
            f"Scheduled website maintenance: Do not use the website from {s} IST onwards. "
            "Please save your work and avoid modifying any data during this time."
        )
    if e:
        return (
            f"Scheduled website maintenance: Do not use the website until {e} IST. "
            "Please save your work and avoid modifying any data during this time."
        )
    return (
        "Scheduled website maintenance: Do not use the website at this time. "
        "Please avoid modifying any data until maintenance is complete."
    )


def _compute_banner_active(doc: dict) -> bool:
    if not doc.get("enabled"):
        return False
    try:
        start = _parse_banner_time((doc.get("start_time") or "").strip())
        end = _parse_banner_time((doc.get("end_time") or "").strip())
    except ValueError:
        return False
    now = datetime.now(timezone.utc)
    return (start is None or start <= now) and (end is None or now < end)


@router.get("/site-banner")
async def get_site_banner(response: Response):
    """Public endpoint polled by the frontend to show/hide the maintenance warning banner live."""
    response.headers["Cache-Control"] = "no-store"
    doc = await db.system_state.find_one({"_id": "maintenance_banner"}, {"_id": 0}) or {}
    m_start = (doc.get("maintenance_start") or "").strip()
    m_end = (doc.get("maintenance_end") or "").strip()
    msg = (doc.get("message") or "").strip()
    if not m_start and not m_end and msg:
        m_start, m_end = _extract_window_times_from_message(msg)
    normalized_msg = _build_common_banner_message(m_start, m_end) if (m_start or m_end or doc.get("enabled")) else msg

    # Backfill existing MongoDB banner document so legacy docs carry clean single message & window times
    if doc and (
        (m_start and m_start != (doc.get("maintenance_start") or ""))
        or (m_end and m_end != (doc.get("maintenance_end") or ""))
        or (normalized_msg and normalized_msg != msg)
    ):
        await db.system_state.update_one(
            {"_id": "maintenance_banner"},
            {"$set": {
                "maintenance_start": m_start,
                "maintenance_end": m_end,
                "message": normalized_msg,
            }},
        )

    return {
        "enabled": bool(doc.get("enabled")),
        "is_active": _compute_banner_active(doc),
        "message": normalized_msg,
        "start_time": doc.get("start_time") or "",
        "end_time": doc.get("end_time") or "",
        "maintenance_start": m_start,
        "maintenance_end": m_end,
        "updated_at": doc.get("updated_at"),
    }


class SiteBannerUpdate(BaseModel):
    enabled: bool = False
    message: str = ""
    start_time: Optional[str] = ""
    end_time: Optional[str] = ""
    maintenance_start: Optional[str] = ""
    maintenance_end: Optional[str] = ""


@router.put("/admin/site-banner")
async def update_site_banner(
    payload: SiteBannerUpdate,
    user: dict = Depends(get_current_user),
):
    """Restricted endpoint to enable, schedule, or clear the live maintenance warning banner."""
    if (user.get("email") or "").strip().lower() != "yashlimbachiya900@gmail.com":
        raise HTTPException(status_code=403, detail="Not authorized to update the maintenance banner")

    now_iso = datetime.now(timezone.utc).isoformat()
    m_start = (payload.maintenance_start or "").strip()[:16]
    m_end = (payload.maintenance_end or "").strip()[:16]
    if not m_start and not m_end and payload.message:
        m_start, m_end = _extract_window_times_from_message(payload.message)

    doc = {
        "enabled": bool(payload.enabled),
        "message": _build_common_banner_message(m_start, m_end)[:500],
        "start_time": (payload.start_time or "").strip()[:64],
        "end_time": (payload.end_time or "").strip()[:64],
        "maintenance_start": m_start,
        "maintenance_end": m_end,
        "updated_at": now_iso,
        "updated_by": user.get("email") or user.get("name") or "admin",
    }
    if payload.enabled:
        existing_banner = await db.system_state.find_one({"_id": "maintenance_banner"}, {"_id": 0}) or {}
        try:
            start = _parse_banner_time(doc["start_time"])
            end = _parse_banner_time(doc["end_time"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Choose a valid start and end date and time.") from exc
        now_dt = datetime.now(timezone.utc)
        if start is not None and doc["start_time"] != (existing_banner.get("start_time") or "") and start < now_dt - timedelta(minutes=2):
            raise HTTPException(status_code=422, detail="Start date and time cannot be in the past.")
        if end is not None and end <= now_dt:
            raise HTTPException(status_code=422, detail="End date and time must be in the future.")
        if start is not None and end is not None and end <= start:
            raise HTTPException(status_code=422, detail="End date and time must be after the start.")
    await db.system_state.update_one(
        {"_id": "maintenance_banner"},
        {"$set": doc},
        upsert=True,
    )
    return {**doc, "is_active": _compute_banner_active(doc)}
