"""
Admin Analytics & Reports routes.
Endpoints: /admin/reports/*
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from typing import Optional
from datetime import datetime, timezone, timedelta
import asyncio

from .shared import db, get_current_user

# ── Utility helpers (used across report endpoints) ──────────────────────────

def get_date_range(start_date, end_date, period):
    """Get date range for filtering"""
    now = datetime.now(timezone.utc)
    if start_date and end_date:
        start = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        end = datetime.strptime(end_date, "%Y-%m-%d").replace(hour=23, minute=59, second=59, tzinfo=timezone.utc)
    elif period == "day":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        end = now
    elif period == "week":
        start = (now - timedelta(days=7)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = now
    elif period == "month":
        start = (now - timedelta(days=30)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = now
    elif period == "year":
        start = (now - timedelta(days=365)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = now
    else:
        start = datetime(2020, 1, 1, tzinfo=timezone.utc)
        end = now
    return start, end


def school_deal_amount(s: dict) -> float:
    """
    Resolve the deal amount for a school record.
    Priority: conversion_amount → onboarding_data.total_amount → amount_paid → quoted_price
    Handles None values and comma-formatted strings safely.
    """
    od = s.get("onboarding_data") or {}
    for raw in (
        s.get("conversion_amount"),
        od.get("total_amount"),
        s.get("amount_paid"),
        s.get("quoted_price"),
    ):
        if raw:
            try:
                return float(str(raw).replace(",", "").strip())
            except (ValueError, TypeError):
                continue
    return 0.0


def parse_date_field(date_val):
    """Parse date field from various formats and ensure timezone awareness"""
    if not date_val:
        return None
    if isinstance(date_val, datetime):
        if date_val.tzinfo is None:
            return date_val.replace(tzinfo=timezone.utc)
        return date_val
    try:
        if isinstance(date_val, str):
            if 'T' in date_val:
                dt = datetime.fromisoformat(date_val.replace('Z', '+00:00'))
            else:
                dt = datetime.strptime(date_val, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        pass
    return None

router = APIRouter()

@router.get("/admin/reports/overview")
async def get_reports_overview(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    assigned_to: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get overall metrics for the dashboard"""
    start, end = get_date_range(start_date, end_date, period)
    
    # Parallel fetch with slim projections for optimal throughput and memory efficiency
    all_student_inquiries, all_school_inquiries, all_educators, all_demos = await asyncio.gather(
        db.student_inquiries.find(
            {}, 
            {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1, "payment_status": 1, "conversion_amount": 1, "amount_paid": 1}
        ).to_list(10000),
        db.school_inquiries.find(
            {}, 
            {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1, "conversion_amount": 1, "onboarding_data": 1, "amount_paid": 1, "quoted_price": 1}
        ).to_list(10000),
        db.educator_applications.find(
            {}, 
            {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1}
        ).to_list(10000),
        db.demo_bookings.find(
            {}, 
            {"_id": 0, "created_at": 1, "status": 1}
        ).to_list(10000)
    )
    
    student_inquiries = []
    for inq in all_student_inquiries:
        created = parse_date_field(inq.get('created_at'))
        if created and start <= created <= end:
            if assigned_to and inq.get('assigned_to') != assigned_to:
                continue
            student_inquiries.append(inq)
    
    school_inquiries = []
    for inq in all_school_inquiries:
        created = parse_date_field(inq.get('created_at'))
        if created and start <= created <= end:
            if assigned_to and inq.get('assigned_to') != assigned_to:
                continue
            school_inquiries.append(inq)
    
    educators = []
    for edu in all_educators:
        created = parse_date_field(edu.get('created_at'))
        if created and start <= created <= end:
            if assigned_to and edu.get('assigned_to') != assigned_to:
                continue
            educators.append(edu)
    
    demos = []
    for demo in all_demos:
        created = parse_date_field(demo.get('created_at'))
        if created and start <= created <= end:
            demos.append(demo)
    
    # Calculate metrics
    total_students = len(student_inquiries)
    paid_students = len([s for s in student_inquiries if s.get('status') == 'converted' or s.get('payment_status') == 'paid'])
    
    total_schools = len(school_inquiries)
    converted_schools = len([s for s in school_inquiries if s.get('status') == 'converted'])
    
    total_educators = len(educators)
    active_educators = len([e for e in educators if e.get('status') == 'active'])
    
    total_demos = len(demos)
    completed_demos = len([d for d in demos if d.get('status') == 'completed'])
    
    # Revenue calculation - includes amount_paid AND conversion_amount from onboarding
    student_revenue = 0
    for s in student_inquiries:
        if s.get('payment_status') == 'paid' or s.get('status') == 'converted':
            # Check for conversion_amount first (from onboarding), then amount_paid
            amount = float(s.get('conversion_amount') or s.get('amount_paid') or 0)
            student_revenue += amount
    
    school_revenue = 0
    for s in school_inquiries:
        if s.get('status') in ['converted', 'active', 'renewed']:
            school_revenue += school_deal_amount(s)
    total_revenue = student_revenue + school_revenue
    
    return {
        "overview": {
            "total_revenue": total_revenue,
            "student_revenue": student_revenue,
            "school_revenue": school_revenue,
            "paid_students": paid_students,
            "converted_schools": converted_schools,
            "active_educators": active_educators,
        },
        "students": {
            "total": total_students,
            "new": len([s for s in student_inquiries if s.get('status') == 'new']),
            "demo_scheduled": len([s for s in student_inquiries if s.get('status') == 'demo_scheduled']),
            "demo_completed": len([s for s in student_inquiries if s.get('status') == 'demo_completed']),
            "converted": paid_students,
        },
        "schools": {
            "total": total_schools,
            "new": len([s for s in school_inquiries if s.get('status') == 'new']),
            "meeting_scheduled": len([s for s in school_inquiries if s.get('status') == 'meeting_scheduled']),
            "proposal_sent": len([s for s in school_inquiries if s.get('status') == 'proposal_sent']),
            "converted": converted_schools,
        },
        "educators": {
            "total": total_educators,
            "new": len([e for e in educators if e.get('status') == 'new']),
            "demo_scheduled": len([e for e in educators if e.get('status') == 'demo_scheduled']),
            "onboarding": len([e for e in educators if e.get('status') == 'onboarding']),
            "active": active_educators,
        },
        "demos": {
            "total": total_demos,
            "scheduled": len([d for d in demos if d.get('status') == 'scheduled']),
            "completed": completed_demos,
        },
        "period": {
            "start": start.isoformat(),
            "end": end.isoformat(),
        }
    }

@router.get("/admin/reports/sales-funnel")
async def get_sales_funnel_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user_type: str = "students",  # students, schools
    assigned_to: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get sales funnel metrics with conversion rates"""
    start, end = get_date_range(start_date, end_date, period)
    
    if user_type == "students":
        collection = db.student_inquiries
    else:
        collection = db.school_inquiries
    
    funnel_proj = {
        "_id": 0, "created_at": 1, "assigned_to": 1, "status": 1,
        "conversion_amount": 1, "amount_paid": 1, "payment_status": 1
    }
    all_items = await collection.find({}, funnel_proj).to_list(10000)
    items = []
    for item in all_items:
        created = parse_date_field(item.get('created_at'))
        if created and start <= created <= end:
            if assigned_to and item.get('assigned_to') != assigned_to:
                continue
            items.append(item)
    
    total = len(items)
    if total == 0:
        return {
            "funnel": [],
            "conversion_rates": {},
            "revenue": 0,
            "period": {"start": start.isoformat(), "end": end.isoformat()}
        }
    
    # Define stages based on user type
    if user_type == "students":
        stages = [
            {"name": "New Leads", "status": "new"},
            {"name": "Demo Scheduled", "status": "demo_scheduled"},
            {"name": "Demo Completed", "status": "demo_completed"},
            {"name": "Converted", "status": "converted"},
        ]
    else:
        stages = [
            {"name": "New Leads", "status": "new"},
            {"name": "Meeting Scheduled", "status": "meeting_scheduled"},
            {"name": "Proposal Sent", "status": "proposal_sent"},
            {"name": "Negotiation", "status": "negotiation"},
            {"name": "Converted", "status": "converted"},
        ]
    
    funnel = []
    for i, stage in enumerate(stages):
        count = len([item for item in items if item.get('status') == stage['status']])
        # Include all later stages in the count (funnel logic)
        for later_stage in stages[i+1:]:
            count += len([item for item in items if item.get('status') == later_stage['status']])
        funnel.append({
            "stage": stage['name'],
            "count": count,
            "percentage": round(count / total * 100, 1) if total > 0 else 0
        })
    
    # Calculate conversion rates
    converted = len([item for item in items if item.get('status') == 'converted'])
    demo_scheduled = len([item for item in items if item.get('status') in ['demo_scheduled', 'demo_completed', 'converted', 'meeting_scheduled', 'proposal_sent', 'negotiation']])
    
    conversion_rates = {
        "lead_to_demo": round(demo_scheduled / total * 100, 1) if total > 0 else 0,
        "demo_to_conversion": round(converted / demo_scheduled * 100, 1) if demo_scheduled > 0 else 0,
        "overall_conversion": round(converted / total * 100, 1) if total > 0 else 0,
    }
    
    # Revenue - includes conversion_amount from onboarding
    revenue = 0
    for item in items:
        if item.get('status') == 'converted' or item.get('payment_status') == 'paid':
            amount = float(item.get('conversion_amount') or item.get('amount_paid') or 0)
            revenue += amount
    
    return {
        "funnel": funnel,
        "conversion_rates": conversion_rates,
        "revenue": revenue,
        "total_leads": total,
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/lead-analytics")
async def get_lead_analytics(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get lead analytics - source, age group, course interest breakdown"""
    start, end = get_date_range(start_date, end_date, period)
    
    la_proj = {
        "_id": 0, "created_at": 1, "source": 1, "child_age": 1,
        "age_group": 1, "course_interest": 1, "skill": 1, "status": 1
    }
    all_items = await db.student_inquiries.find({}, la_proj).to_list(10000)
    items = []
    for item in all_items:
        created = parse_date_field(item.get('created_at'))
        if created and start <= created <= end:
            items.append(item)
    
    # Source breakdown
    sources = {}
    for item in items:
        source = item.get('source', 'website') or 'website'
        sources[source] = sources.get(source, 0) + 1
    
    # Age group breakdown
    age_groups = {}
    for item in items:
        age = item.get('child_age') or item.get('age_group', 'Unknown')
        if isinstance(age, (int, float)):
            if age < 6:
                age_group = "Under 6"
            elif age < 10:
                age_group = "6-9"
            elif age < 14:
                age_group = "10-13"
            else:
                age_group = "14+"
        else:
            age_group = str(age) if age else "Unknown"
        age_groups[age_group] = age_groups.get(age_group, 0) + 1
    
    # Course interest breakdown
    courses = {}
    for item in items:
        course = item.get('course_interest') or item.get('skill', 'Not Specified')
        if isinstance(course, list):
            for c in course:
                courses[c] = courses.get(c, 0) + 1
        else:
            courses[course] = courses.get(course, 0) + 1
    
    # Stage breakdown
    stages = {}
    for item in items:
        stage = item.get('status', 'new')
        stages[stage] = stages.get(stage, 0) + 1
    
    return {
        "by_source": [{"name": k, "count": v} for k, v in sorted(sources.items(), key=lambda x: -x[1])],
        "by_age_group": [{"name": k, "count": v} for k, v in sorted(age_groups.items(), key=lambda x: -x[1])],
        "by_course": [{"name": k, "count": v} for k, v in sorted(courses.items(), key=lambda x: -x[1])],
        "by_stage": [{"name": k, "count": v} for k, v in sorted(stages.items(), key=lambda x: -x[1])],
        "total": len(items),
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/educator-metrics")
async def get_educator_metrics(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get educator/teacher quality metrics"""
    start, end = get_date_range(start_date, end_date, period)
    
    # Parallel fetch with slim projections
    all_educators, all_demos = await asyncio.gather(
        db.educator_applications.find(
            {}, {"_id": 0, "id": 1, "name": 1, "status": 1, "created_at": 1}
        ).to_list(10000),
        db.demo_bookings.find(
            {}, {"_id": 0, "educator_id": 1, "created_at": 1}
        ).to_list(10000),
    )
    
    # Filter by date range for new educators
    new_educators = []
    all_active = []
    for edu in all_educators:
        created = parse_date_field(edu.get('created_at'))
        if created and start <= created <= end:
            new_educators.append(edu)
        if edu.get('status') == 'active':
            all_active.append(edu)
    
    demos_in_period = []
    for demo in all_demos:
        created = parse_date_field(demo.get('created_at'))
        if created and start <= created <= end:
            demos_in_period.append(demo)
    
    # Calculate demos per active educator
    educator_demo_count = {}
    for demo in demos_in_period:
        edu_id = demo.get('educator_id')
        if edu_id:
            educator_demo_count[edu_id] = educator_demo_count.get(edu_id, 0) + 1
    
    total_demos = sum(educator_demo_count.values())
    active_count = len(all_active)
    avg_demos_per_educator = round(total_demos / active_count, 1) if active_count > 0 else 0
    
    # Calculate earnings per educator (simplified)
    # Assuming each completed demo has a fixed earning or from demo_bookings
    demo_earning = 500  # Default earning per demo
    total_earnings = total_demos * demo_earning
    avg_earnings = round(total_earnings / active_count, 0) if active_count > 0 else 0
    
    # Status breakdown
    status_breakdown = {}
    for edu in new_educators:
        status = edu.get('status', 'new')
        status_breakdown[status] = status_breakdown.get(status, 0) + 1
    
    # Top performers (by demo count)
    top_educators = []
    for edu in all_active[:10]:
        demo_count = educator_demo_count.get(edu.get('id'), 0)
        if demo_count > 0:
            top_educators.append({
                "name": edu.get('name'),
                "demos": demo_count,
                "earnings": demo_count * demo_earning
            })
    top_educators.sort(key=lambda x: -x['demos'])
    
    return {
        "summary": {
            "new_educators": len(new_educators),
            "total_active": active_count,
            "avg_demos_per_educator": avg_demos_per_educator,
            "avg_earnings_per_educator": avg_earnings,
            "total_demos_conducted": total_demos,
        },
        "by_status": [{"name": k, "count": v} for k, v in sorted(status_breakdown.items(), key=lambda x: -x[1])],
        "top_performers": top_educators[:5],
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/support-metrics")
async def get_support_metrics(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get support query metrics"""
    start, end = get_date_range(start_date, end_date, period)
    
    # Get support queries with date filter in query (optimized)
    query_filter = {}
    if start and end:
        query_filter["created_at"] = {"$gte": start.isoformat(), "$lte": end.isoformat()}
    
    supp_proj = {
        "_id": 0, "created_at": 1, "status": 1, "query_type": 1,
        "category": 1, "resolved_at": 1, "updated_at": 1, "priority": 1
    }
    all_queries = await db.support_queries.find(query_filter, supp_proj).to_list(5000)
    queries = []
    for q in all_queries:
        created = parse_date_field(q.get('created_at'))
        if created and start <= created <= end:
            queries.append(q)
    
    total = len(queries)
    
    # Status breakdown
    new_queries = len([q for q in queries if q.get('status') == 'new'])
    open_queries = len([q for q in queries if q.get('status') in ['new', 'open', 'in_progress']])
    resolved_queries = len([q for q in queries if q.get('status') in ['resolved', 'closed']])
    
    # Query type breakdown
    query_types = {}
    for q in queries:
        qtype = q.get('query_type') or q.get('category', 'General')
        query_types[qtype] = query_types.get(qtype, 0) + 1
    
    # Calculate average resolution time (for resolved queries)
    resolution_times = []
    for q in queries:
        if q.get('status') in ['resolved', 'closed']:
            created = parse_date_field(q.get('created_at'))
            resolved = parse_date_field(q.get('resolved_at') or q.get('updated_at'))
            if created and resolved:
                diff = (resolved - created).total_seconds() / 3600  # hours
                resolution_times.append(diff)
    
    avg_resolution_time = round(sum(resolution_times) / len(resolution_times), 1) if resolution_times else 0
    
    # Priority breakdown
    priority_breakdown = {}
    for q in queries:
        priority = q.get('priority', 'normal')
        priority_breakdown[priority] = priority_breakdown.get(priority, 0) + 1
    
    return {
        "summary": {
            "total": total,
            "new": new_queries,
            "open": open_queries,
            "resolved": resolved_queries,
            "avg_resolution_time_hours": avg_resolution_time,
        },
        "by_type": [{"name": k, "count": v} for k, v in sorted(query_types.items(), key=lambda x: -x[1])],
        "by_priority": [{"name": k, "count": v} for k, v in sorted(priority_breakdown.items(), key=lambda x: -x[1])],
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/user-stages")
async def get_user_stages_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get all user types and their stages"""
    start, end = get_date_range(start_date, end_date, period)
    
    def is_in_range(item):
        created = parse_date_field(item.get('created_at'))
        if created is None:
            return True  # Include items without dates
        return start <= created <= end
    
    # Parallel fetch across all collections with slim projections
    all_students, all_schools, all_educators, all_team, all_gps = await asyncio.gather(
        db.student_inquiries.find({}, {"_id": 0, "status": 1, "created_at": 1}).to_list(10000),
        db.school_inquiries.find({}, {
            "_id": 0, "status": 1, "created_at": 1, "lost_reason": 1, 
            "lead_value": 1, "conversion_amount": 1, "onboarding_data": 1,
            "quoted_price": 1, "expected_value": 1
        }).to_list(10000),
        db.educator_applications.find({}, {"_id": 0, "status": 1, "created_at": 1}).to_list(10000),
        db.team_applications.find({}, {"_id": 0, "status": 1, "created_at": 1}).to_list(10000),
        db.growth_partners.find({}, {"_id": 0, "status": 1, "created_at": 1}).to_list(10000)
    )

    students = [s for s in all_students if is_in_range(s)]
    student_stages = {}
    for s in students:
        stage = s.get('status', 'new')
        student_stages[stage] = student_stages.get(stage, 0) + 1
    
    schools = [s for s in all_schools if is_in_range(s)]
    school_stages = {}
    for s in schools:
        stage = s.get('status', 'new')
        school_stages[stage] = school_stages.get(stage, 0) + 1
    
    # Lost lead/customer breakdown with reasons
    lost_leads = [s for s in all_schools if s.get('status') == 'lost_lead']
    lost_customers = [s for s in all_schools if s.get('status') == 'lost_customer']
    legacy_lost = [s for s in all_schools if s.get('status') == 'lost']
    
    lost_lead_count = len(lost_leads)
    lost_customer_count = len(lost_customers) + len(legacy_lost)
    
    # Lost lead reasons breakdown
    lost_lead_reasons = {}
    lost_lead_value = 0
    for s in lost_leads:
        reason = s.get('lost_reason', 'Unknown')
        if reason.startswith('custom:'):
            reason = 'Other'
        lost_lead_reasons[reason] = lost_lead_reasons.get(reason, 0) + 1
        # Use explicit lead_value if set, else fall back to quoted_price / expected_value
        lost_lead_value += float(s.get('lead_value') or s.get('quoted_price') or s.get('expected_value') or 0)
    
    # Lost customer reasons breakdown
    lost_customer_reasons = {}
    lost_customer_value = 0
    for s in (lost_customers + legacy_lost):
        reason = s.get('lost_reason', 'Unknown')
        if reason.startswith('custom:'):
            reason = 'Other'
        lost_customer_reasons[reason] = lost_customer_reasons.get(reason, 0) + 1
        # Use explicit lead_value if set, else fall back to conversion_amount / onboarding total
        lost_customer_value += float(s.get('lead_value') or s.get('conversion_amount') or (s.get('onboarding_data') or {}).get('total_amount') or 0)
    
    total_lost_value = lost_lead_value + lost_customer_value
    
    # Additional school metrics
    meeting_done_count = len([s for s in all_schools if s.get('status') == 'meeting_done'])
    renewal_meeting_count = len([s for s in all_schools if s.get('status') == 'renewal_meeting'])
    
    educators = [e for e in all_educators if is_in_range(e)]
    educator_stages = {}
    for e in educators:
        stage = e.get('status', 'new')
        educator_stages[stage] = educator_stages.get(stage, 0) + 1
    
    team = [t for t in all_team if is_in_range(t)]
    team_stages = {}
    for t in team:
        stage = t.get('status', 'new')
        team_stages[stage] = team_stages.get(stage, 0) + 1
    
    gps = [g for g in all_gps if is_in_range(g)]
    gp_stages = {}
    for g in gps:
        stage = g.get('status', 'new')
        gp_stages[stage] = gp_stages.get(stage, 0) + 1
    
    return {
        "students": {
            "total": len(students),
            "stages": [{"name": k, "count": v} for k, v in sorted(student_stages.items(), key=lambda x: -x[1])]
        },
        "schools": {
            "total": len(schools),
            "stages": [{"name": k, "count": v} for k, v in sorted(school_stages.items(), key=lambda x: -x[1])],
            "meeting_done": meeting_done_count,
            "renewal_meeting": renewal_meeting_count,
            "lost_leads": lost_lead_count,
            "lost_customers": lost_customer_count,
            "lost_lead_reasons": [{"name": k, "count": v} for k, v in sorted(lost_lead_reasons.items(), key=lambda x: -x[1])],
            "lost_customer_reasons": [{"name": k, "count": v} for k, v in sorted(lost_customer_reasons.items(), key=lambda x: -x[1])],
            "lost_lead_value": lost_lead_value,
            "lost_customer_value": lost_customer_value,
            "total_lost_value": total_lost_value,
        },
        "educators": {
            "total": len(educators),
            "stages": [{"name": k, "count": v} for k, v in sorted(educator_stages.items(), key=lambda x: -x[1])]
        },
        "team": {
            "total": len(team),
            "stages": [{"name": k, "count": v} for k, v in sorted(team_stages.items(), key=lambda x: -x[1])]
        },
        "growth_partners": {
            "total": len(gps),
            "stages": [{"name": k, "count": v} for k, v in sorted(gp_stages.items(), key=lambda x: -x[1])]
        },
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/team-member/{user_id}")
async def get_team_member_report(
    user_id: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get performance report for a specific team member"""
    start, end = get_date_range(start_date, end_date, period)
    
    # Get the team member info
    team_member = await db.team_users.find_one({"id": user_id}, {"_id": 0})
    if not team_member:
        raise HTTPException(status_code=404, detail="Team member not found")
    
    # Get their role
    role = await db.roles.find_one({"id": team_member.get('role_id')}, {"_id": 0})
    role_name = role.get('name', 'Unknown') if role else 'Unknown'
    
    def is_in_range(item):
        created = parse_date_field(item.get('created_at'))
        if created is None:
            return True
        return start <= created <= end
    
    # Parallel fetch with slim projections for all 6 metric collections
    (
        all_student_leads,
        all_school_leads,
        all_rm_schools,
        all_educator_leads,
        all_tickets,
        all_demos,
    ) = await asyncio.gather(
        db.student_inquiries.find({"assigned_to": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.school_inquiries.find({"assigned_to": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.school_inquiries.find({"relationship_manager": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.educator_applications.find({"assigned_to": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.support_queries.find({"assigned_to": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.demo_bookings.find({"assigned_to": user_id}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
    )
    student_leads = [s for s in all_student_leads if is_in_range(s)]
    student_converted = len([s for s in student_leads if s.get('status') == 'converted'])
    
    school_leads = [s for s in all_school_leads if is_in_range(s)]
    school_converted = len([s for s in school_leads if s.get('status') in ['converted', 'active', 'renewed']])
    
    rm_schools = [s for s in all_rm_schools if is_in_range(s)]
    
    educator_leads = [e for e in all_educator_leads if is_in_range(e)]
    educator_active = len([e for e in educator_leads if e.get('status') == 'active'])
    
    tickets = [t for t in all_tickets if is_in_range(t)]
    tickets_resolved = len([t for t in tickets if t.get('status') == 'resolved'])
    
    demos = [d for d in all_demos if is_in_range(d)]
    demos_completed = len([d for d in demos if d.get('status') == 'completed'])
    
    # Calculate conversion rates
    student_conversion_rate = round((student_converted / len(student_leads) * 100) if student_leads else 0, 1)
    school_conversion_rate = round((school_converted / len(school_leads) * 100) if school_leads else 0, 1)
    ticket_resolution_rate = round((tickets_resolved / len(tickets) * 100) if tickets else 0, 1)
    
    return {
        "member": {
            "id": user_id,
            "name": team_member.get('name'),
            "email": team_member.get('email'),
            "role": role_name,
            "city": team_member.get('city', ''),
            "is_active": team_member.get('is_active', True),
            "joined_at": team_member.get('created_at')
        },
        "metrics": {
            "students": {
                "assigned": len(student_leads),
                "converted": student_converted,
                "conversion_rate": student_conversion_rate
            },
            "schools": {
                "assigned": len(school_leads),
                "converted": school_converted,
                "conversion_rate": school_conversion_rate,
                "as_rm": len(rm_schools)
            },
            "educators": {
                "assigned": len(educator_leads),
                "active": educator_active
            },
            "support": {
                "total_tickets": len(tickets),
                "resolved": tickets_resolved,
                "resolution_rate": ticket_resolution_rate
            },
            "demos": {
                "total": len(demos),
                "completed": demos_completed
            }
        },
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/b2c-insights")
async def get_b2c_insights(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get B2C (Student) insights - courses, age groups, cities, modes, preferred times"""
    start, end = get_date_range(start_date, end_date, period)
    
    # Parallel fetch with slim projections
    stu_proj = {
        "_id": 0, "created_at": 1, "course": 1, "skill": 1, "interest": 1,
        "age": 1, "student_age": 1, "learning_goal": 1, "goal": 1,
        "city": 1, "preferred_mode": 1, "mode": 1, "status": 1, "payment_amount": 1
    }
    demo_proj = {
        "_id": 0, "scheduled_date": 1, "date": 1, "scheduled_time": 1, "time": 1
    }
    all_students, all_demos = await asyncio.gather(
        db.student_inquiries.find({}, stu_proj).to_list(10000),
        db.demo_bookings.find({}, demo_proj).to_list(10000),
    )
    students = []
    for s in all_students:
        created = parse_date_field(s.get('created_at'))
        if created and start <= created <= end:
            students.append(s)
    
    # Course/Skill breakdown
    courses = {}
    for s in students:
        course = s.get('course') or s.get('skill') or s.get('interest') or 'Unknown'
        courses[course] = courses.get(course, 0) + 1
    
    # Age group breakdown
    age_groups = {'Under 6': 0, '6-10': 0, '11-15': 0, '16-18': 0, 'Adult': 0, 'Unknown': 0}
    for s in students:
        age = s.get('age') or s.get('student_age')
        if age:
            try:
                age = int(age)
                if age < 6: age_groups['Under 6'] += 1
                elif age <= 10: age_groups['6-10'] += 1
                elif age <= 15: age_groups['11-15'] += 1
                elif age <= 18: age_groups['16-18'] += 1
                else: age_groups['Adult'] += 1
            except Exception: age_groups['Unknown'] += 1
        else:
            age_groups['Unknown'] += 1
    
    # Learning goal breakdown
    goals = {}
    for s in students:
        goal = s.get('learning_goal') or s.get('goal') or 'Not specified'
        goals[goal] = goals.get(goal, 0) + 1
    
    # City breakdown
    cities = {}
    for s in students:
        city = s.get('city') or 'Unknown'
        cities[city] = cities.get(city, 0) + 1
    
    # Mode breakdown (online/offline)
    modes = {'online': 0, 'offline': 0, 'hybrid': 0, 'unknown': 0}
    for s in students:
        mode = (s.get('preferred_mode') or s.get('mode') or 'unknown').lower()
        if mode in modes:
            modes[mode] += 1
        else:
            modes['unknown'] += 1
    
    # Preferred days (from demo bookings)
    day_counts = {'Monday': 0, 'Tuesday': 0, 'Wednesday': 0, 'Thursday': 0, 'Friday': 0, 'Saturday': 0, 'Sunday': 0}
    time_slots = {'Morning (9-12)': 0, 'Afternoon (12-4)': 0, 'Evening (4-8)': 0, 'Night (8+)': 0}
    
    for demo in all_demos:
        demo_date = demo.get('scheduled_date') or demo.get('date')
        demo_time = demo.get('scheduled_time') or demo.get('time')
        if demo_date:
            try:
                d = parse_date_field(demo_date)
                if d:
                    day_name = d.strftime('%A')
                    if day_name in day_counts:
                        day_counts[day_name] += 1
            except Exception: pass
        if demo_time:
            try:
                hour = int(demo_time.split(':')[0])
                if 9 <= hour < 12: time_slots['Morning (9-12)'] += 1
                elif 12 <= hour < 16: time_slots['Afternoon (12-4)'] += 1
                elif 16 <= hour < 20: time_slots['Evening (4-8)'] += 1
                else: time_slots['Night (8+)'] += 1
            except Exception: pass
    
    # Calculate revenue
    student_revenue = sum(float(s.get('payment_amount', 0) or 0) for s in students if s.get('status') == 'converted')
    
    return {
        "total_students": len(students),
        "revenue": student_revenue,
        "courses": [{"name": k, "count": v} for k, v in sorted(courses.items(), key=lambda x: -x[1])[:10]],
        "age_groups": [{"name": k, "count": v} for k, v in age_groups.items()],
        "learning_goals": [{"name": k, "count": v} for k, v in sorted(goals.items(), key=lambda x: -x[1])[:8]],
        "cities": [{"name": k, "count": v} for k, v in sorted(cities.items(), key=lambda x: -x[1])[:10]],
        "modes": [{"name": k, "count": v} for k, v in modes.items()],
        "preferred_days": [{"name": k, "count": v} for k, v in day_counts.items()],
        "demo_times": [{"name": k, "count": v} for k, v in time_slots.items()],
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/b2b-insights")
async def get_b2b_insights(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get B2B (School) insights - offerings, cities, boards, active schools"""
    start, end = get_date_range(start_date, end_date, period)
    
    b2b_proj = {
        "_id": 0, "created_at": 1, "status": 1, "selected_offerings": 1,
        "onboarding_data": 1, "city": 1, "board": 1, "school_type": 1, "type": 1,
        "conversion_amount": 1, "amount_paid": 1, "quoted_price": 1
    }
    all_schools = await db.school_inquiries.find({}, b2b_proj).to_list(10000)
    schools = []
    for s in all_schools:
        created = parse_date_field(s.get('created_at'))
        if created and start <= created <= end:
            schools.append(s)
    
    # Status breakdown including active, renewal_meeting, renewed, lost
    status_counts = {}
    for s in all_schools:  # Use all schools for status breakdown
        status = s.get('status', 'unknown')
        status_counts[status] = status_counts.get(status, 0) + 1
    
    active_count = status_counts.get('active', 0)
    renewal_meeting_count = status_counts.get('renewal_meeting', 0)
    renewed_count = status_counts.get('renewed', 0)
    lost_count = status_counts.get('lost', 0)
    converted_count = status_counts.get('converted', 0)
    
    # Offering breakdown
    offerings = {}
    for s in schools:
        selected = s.get('selected_offerings') or []
        if isinstance(selected, list):
            for off in selected:
                offerings[off] = offerings.get(off, 0) + 1
        offering = (s.get('onboarding_data') or {}).get('offering')
        if offering:
            offerings[offering] = offerings.get(offering, 0) + 1
    
    # City breakdown
    cities = {}
    for s in schools:
        city = s.get('city') or 'Unknown'
        cities[city] = cities.get(city, 0) + 1
    
    # Board breakdown
    boards = {}
    for s in schools:
        board = s.get('board') or 'Unknown'
        boards[board] = boards.get(board, 0) + 1
    
    # School type breakdown
    types = {}
    for s in schools:
        school_type = s.get('school_type') or s.get('type') or 'Unknown'
        types[school_type] = types.get(school_type, 0) + 1
    
    # Calculate revenue — NEW logic: Total = Converted-only + Renewed-only
    converted_only_schools = [s for s in all_schools if s.get('status') == 'converted']
    renewed_only_schools = [s for s in all_schools if s.get('status') == 'renewed']
    new_revenue = sum(school_deal_amount(s) for s in converted_only_schools)
    renewed_revenue = sum(school_deal_amount(s) for s in renewed_only_schools)
    school_revenue = new_revenue + renewed_revenue
    revenue_schools = converted_only_schools + renewed_only_schools
    avg_deal_size = round(school_revenue / len(revenue_schools), 2) if revenue_schools else 0

    # NEW Renewal Ratio = renewed / (renewal_meeting + active) — as of right now
    actual_active = active_count
    actual_renewed = renewed_count
    renewal_base = renewal_meeting_count + actual_active
    renewal_ratio = round((actual_renewed / renewal_base * 100) if renewal_base > 0 else 0, 1)

    # School Conversion Rate = converted / (new + meeting_done)  — user-requested funnel metric
    new_leads_count = status_counts.get('new', 0)
    meeting_done_count = status_counts.get('meeting_done', 0)
    conv_funnel_denom = new_leads_count + meeting_done_count
    school_conversion_rate = round((converted_count / conv_funnel_denom * 100) if conv_funnel_denom > 0 else 0, 1)

    # Legacy conversion ratio (kept for backwards compat) = converted / total non-archived
    total_leads = len([s for s in all_schools if s.get('status') not in ['archived']])
    total_converted = len([s for s in all_schools if s.get('status') in ['converted', 'active', 'renewed']])
    conversion_ratio = round((total_converted / total_leads * 100) if total_leads > 0 else 0, 1)

    # Pipeline value — schools in active pursuit stages with quoted amounts
    pipeline_statuses = ['new', 'meeting_done', 'followup', 'renewal_meeting', 'contacted',
                         'meeting_scheduled', 'proposal_sent', 'negotiation', 'demo_done']
    pipeline_schools = [s for s in all_schools if s.get('status') in pipeline_statuses]
    pipeline_value = sum(school_deal_amount(s) for s in pipeline_schools)

    # Lost value — use explicit lead_value if set, else fall back to deal amount
    lost_schools = [s for s in all_schools if s.get('status') in ['lost_lead', 'lost_customer', 'lost']]
    total_lost_value = sum(
        float(str(s.get('lead_value') or 0).replace(',', '') or 0) or school_deal_amount(s)
        for s in lost_schools
    )

    # Lead source breakdown — ONLY new leads + meeting done + converted schools
    source_counts = {}
    lead_source_statuses = {'new', 'meeting_done', 'converted'}
    for s in all_schools:
        if s.get('status') not in lead_source_statuses:
            continue
        src = s.get('source') or 'Direct'
        # Clean up source labels
        src_clean = src.replace('_', ' ').title()
        source_counts[src_clean] = source_counts.get(src_clean, 0) + 1
    
    # New Schools vs Renewal Schools (all-time)
    new_schools_count = len([s for s in all_schools if s.get('status') in ['converted', 'active'] and not (s.get('onboarding_data') or {}).get('renewal_date')])
    renewal_schools_count = actual_renewed + len([s for s in all_schools if s.get('status') in ['converted', 'active'] and (s.get('onboarding_data') or {}).get('renewal_date')])
    
    # Customer city division (active + converted + renewed schools)
    customer_cities = {}
    for s in all_schools:
        if s.get('status') in ['converted', 'active', 'renewed']:
            city = s.get('location') or s.get('city') or s.get('address', '').split(',')[-1].strip() or 'Unknown'
            if city:
                city = city.strip().title()
            customer_cities[city] = customer_cities.get(city, 0) + 1
    
    return {
        "total_schools": len(schools),
        "revenue": school_revenue,
        "new_revenue": new_revenue,
        "renewed_revenue": renewed_revenue,
        "new_schools_count": converted_count,
        "new_leads_count": new_leads_count,
        "meeting_done_count": meeting_done_count,
        "school_conversion_rate": school_conversion_rate,
        "school_conversion_numerator": converted_count,
        "school_conversion_denominator": conv_funnel_denom,
        "avg_deal_size": avg_deal_size,
        "total_converted": len([s for s in all_schools if s.get('status') in ['converted', 'active', 'renewed']]),
        "active_schools": actual_active,
        "renewal_meeting": renewal_meeting_count,
        "renewed": actual_renewed,
        "lost": lost_count,
        "converted": converted_count,
        "renewal_ratio": renewal_ratio,
        "renewal_base": renewal_base,
        "conversion_ratio": conversion_ratio,
        "pipeline_value": pipeline_value,
        "total_lost_value": total_lost_value,
        "lead_source_breakdown": [{"name": k, "count": v} for k, v in sorted(source_counts.items(), key=lambda x: -x[1])],
        "status_breakdown": [{"name": k, "count": v} for k, v in sorted(status_counts.items(), key=lambda x: -x[1])],
        "offerings": [{"name": k, "count": v} for k, v in sorted(offerings.items(), key=lambda x: -x[1])[:10]],
        "cities": [{"name": k, "count": v} for k, v in sorted(cities.items(), key=lambda x: -x[1])[:10]],
        "boards": [{"name": k, "count": v} for k, v in sorted(boards.items(), key=lambda x: -x[1])],
        "school_types": [{"name": k, "count": v} for k, v in sorted(types.items(), key=lambda x: -x[1])],
        "new_vs_renewal": {"new": new_schools_count, "renewal": renewal_schools_count},
        "customer_cities": [{"name": k, "count": v} for k, v in sorted(customer_cities.items(), key=lambda x: -x[1])[:15]],
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }

@router.get("/admin/reports/cashflow")
async def get_cashflow(
    user: dict = Depends(get_current_user)
):
    """Cashflow snapshot: receivables (owed to OLL) and payables (owed by OLL)."""
    # Receivables & Payables fetched concurrently with slim projections
    schools, payable_expenses = await asyncio.gather(
        db.school_inquiries.find(
            {"status": "converted", "conversion_amount": {"$exists": True, "$ne": None}},
            {"_id": 0, "school_name": 1, "conversion_amount": 1}
        ).to_list(10000),
        db.expenses.find(
            {"status": {"$nin": ["paid", "cleared"]}},
            {"_id": 0, "amount": 1, "category": 1}
        ).to_list(10000),
    )
    receivable_schools = [s for s in schools if s.get('conversion_amount')]
    total_receivables = sum(float(s.get('conversion_amount', 0)) for s in receivable_schools)
    receivable_items = sorted(
        [{'name': s.get('school_name', 'Unknown'), 'amount': float(s.get('conversion_amount', 0))} for s in receivable_schools],
        key=lambda x: -x['amount']
    )
    total_payables = sum(float(e.get('amount', 0)) for e in payable_expenses)
    payable_by_cat = {}
    for e in payable_expenses:
        cat = (e.get('category') or 'Other').replace('_', ' ').title()
        payable_by_cat[cat] = payable_by_cat.get(cat, 0) + float(e.get('amount', 0))

    return {
        "receivables": {
            "total": total_receivables,
            "count": len(receivable_items),
            "items": receivable_items[:20],
        },
        "payables": {
            "total": total_payables,
            "count": len(payable_expenses),
            "breakdown": [{"category": k, "amount": v} for k, v in sorted(payable_by_cat.items(), key=lambda x: -x[1])],
        },
        "net_cashflow": total_receivables - total_payables,
    }


@router.get("/admin/reports/support-insights")
async def get_support_insights(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Get Support insights - resolution time, query types, team member performance.
    Aggregates across support_queries + support_tickets + inquiry_queries so NO ticket is missed.
    """
    start, end = get_date_range(start_date, end_date, period)

    # ── Fetch & NORMALIZE tickets across all 3 collections concurrently with slim projections ──
    supp_proj = {
        "_id": 0, "id": 1, "status": 1, "query_type": 1, "type": 1, "category": 1,
        "main_category": 1, "inquiry_type": 1, "source": 1, "user_type": 1,
        "priority": 1, "assigned_to": 1, "created_at": 1, "resolved_at": 1, "updated_at": 1
    }
    raw_queries, raw_tickets, raw_inquiries, team_users = await asyncio.gather(
        db.support_queries.find({}, supp_proj).to_list(10000),
        db.support_tickets.find({}, supp_proj).to_list(10000),
        db.inquiry_queries.find({}, supp_proj).to_list(10000),
        db.team_users.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(1000),
    )
    user_names = {u['id']: u.get('name', 'Unknown') for u in team_users}

    def _norm(doc: dict, kind: str) -> dict:
        """Flatten a ticket/query into a unified shape."""
        status = (doc.get('status') or 'open').lower()
        if status == 'new':
            status = 'open'
        # type / category
        qtype = (
            doc.get('query_type') or doc.get('type') or doc.get('category')
            or doc.get('main_category') or doc.get('inquiry_type') or 'General'
        )
        # source
        source = (
            doc.get('source') or doc.get('user_type') or doc.get('inquiry_type')
            or kind  # fallback to collection name
        )
        return {
            'id': doc.get('id'),
            'source': source,
            'status': status,
            'query_type': qtype,
            'category': doc.get('category') or doc.get('query_type') or doc.get('main_category') or 'general',
            'priority': (doc.get('priority') or 'medium').lower(),
            'assigned_to': doc.get('assigned_to'),
            'created_at': doc.get('created_at'),
            'resolved_at': doc.get('resolved_at') or doc.get('updated_at'),
            'updated_at': doc.get('updated_at'),
            'origin_collection': kind,
        }

    all_items = (
        [_norm(d, 'support_queries') for d in raw_queries]
        + [_norm(d, 'support_tickets') for d in raw_tickets]
        + [_norm(d, 'inquiry_queries') for d in raw_inquiries]
    )

    queries = []
    for q in all_items:
        created = parse_date_field(q.get('created_at'))
        if created and start <= created <= end:
            queries.append(q)

    # Query type breakdown
    query_types = {}
    for q in queries:
        qtype = q.get('query_type') or 'General'
        query_types[qtype] = query_types.get(qtype, 0) + 1

    # Status breakdown
    status_counts = {'open': 0, 'in_progress': 0, 'resolved': 0, 'closed': 0}
    for q in queries:
        status = q.get('status', 'open').lower()
        if status in status_counts:
            status_counts[status] += 1
        else:
            status_counts['open'] += 1

    # Resolution time — from created_at → resolved_at (fallback to updated_at only if resolved_at absent)
    resolution_times = []
    for q in queries:
        if q.get('status') in ['resolved', 'closed']:
            created = parse_date_field(q.get('created_at'))
            resolved = parse_date_field(q.get('resolved_at'))
            if created and resolved and resolved > created:
                delta = (resolved - created).total_seconds() / 3600  # Hours
                resolution_times.append(delta)

    avg_resolution_time = round(sum(resolution_times) / len(resolution_times), 1) if resolution_times else 0

    # Overdue: open/in_progress queries older than 48 hours
    now = datetime.now(timezone.utc)
    overdue_count = 0
    for q in queries:
        if q.get('status') in ['new', 'open', 'in_progress']:
            created = parse_date_field(q.get('created_at'))
            if created and (now - created).total_seconds() > 48 * 3600:
                overdue_count += 1

    # Team member performance
    team_performance = {}

    for q in queries:
        assigned = q.get('assigned_to')
        if assigned:
            if assigned not in team_performance:
                team_performance[assigned] = {'name': user_names.get(assigned, 'Unknown'), 'total': 0, 'resolved': 0}
            team_performance[assigned]['total'] += 1
            if q.get('status') in ['resolved', 'closed']:
                team_performance[assigned]['resolved'] += 1

    # Calculate resolution rates for each team member
    team_stats = []
    for uid, data in team_performance.items():
        resolution_rate = round((data['resolved'] / data['total'] * 100) if data['total'] > 0 else 0, 1)
        team_stats.append({
            'user_id': uid,
            'name': data['name'],
            'total': data['total'],
            'resolved': data['resolved'],
            'resolution_rate': resolution_rate
        })
    team_stats.sort(key=lambda x: -x['resolved'])

    # Priority breakdown
    priority_counts = {'high': 0, 'medium': 0, 'low': 0}
    for q in queries:
        priority = (q.get('priority') or 'medium').lower()
        if priority in priority_counts:
            priority_counts[priority] += 1
        else:
            priority_counts['medium'] += 1

    # Source breakdown
    source_counts = {}
    for q in queries:
        source = q.get('source') or q.get('user_type') or 'Unknown'
        source_counts[source] = source_counts.get(source, 0) + 1

    # Sub-category breakdown (category → query_type → main_category)
    def get_subcat(q):
        return (q.get('category') or q.get('query_type') or q.get('main_category') or 'general').strip().lower()

    subcat_counts = {}
    for q in queries:
        sc = get_subcat(q)
        if sc:
            subcat_counts[sc] = subcat_counts.get(sc, 0) + 1

    return {
        "total_queries": len(queries),
        "resolved": status_counts['resolved'] + status_counts['closed'],
        "pending": status_counts['open'] + status_counts['in_progress'],
        "overdue": overdue_count,
        "avg_resolution_time_hours": avg_resolution_time,
        "query_types": [{"name": k, "count": v} for k, v in sorted(query_types.items(), key=lambda x: -x[1])],
        "status_breakdown": [{"name": k, "count": v} for k, v in status_counts.items()],
        "priority_breakdown": [{"name": k, "count": v} for k, v in priority_counts.items()],
        "source_breakdown": [{"name": k, "count": v} for k, v in sorted(source_counts.items(), key=lambda x: -x[1])],
        "subcategory_breakdown": [{"name": k, "count": v} for k, v in sorted(subcat_counts.items(), key=lambda x: -x[1])],
        "team_performance": team_stats[:10],
        "period": {"start": start.isoformat(), "end": end.isoformat()}
    }




@router.get("/admin/reports/support-timeline")
async def get_support_timeline(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Time-series of support queries: count by status + avg resolution per bucket.
    Granularity auto-detected: <=14 days → day, <=62 days → week, else → month.
    """
    start, end = get_date_range(start_date, end_date, period)
    delta_days = (end - start).days

    if delta_days <= 14:
        granularity = 'day'
    elif delta_days <= 62:
        granularity = 'week'
    else:
        granularity = 'month'

    buckets = []
    current = start.replace(hour=0, minute=0, second=0, microsecond=0)
    cap = end.replace(hour=23, minute=59, second=59, microsecond=0)

    if granularity == 'day':
        while current <= cap:
            nxt = current + timedelta(days=1)
            buckets.append({'start': current, 'end': nxt, 'label': current.strftime('%a %-d')})
            current = nxt
    elif granularity == 'week':
        w = 1
        while current <= cap:
            nxt = min(current + timedelta(weeks=1), cap + timedelta(seconds=1))
            buckets.append({'start': current, 'end': nxt, 'label': f'Week {w}'})
            current = nxt
            w += 1
    else:
        while current <= cap:
            nxt = current.replace(month=current.month % 12 + 1, day=1) if current.month < 12 \
                  else current.replace(year=current.year + 1, month=1, day=1)
            buckets.append({'start': current, 'end': nxt, 'label': current.strftime('%b %Y')})
            current = nxt

    tl_proj = {"_id": 0, "created_at": 1, "status": 1, "resolved_at": 1, "updated_at": 1}
    all_queries = await db.support_queries.find({}, tl_proj).to_list(10000)

    result = []
    for bucket in buckets:
        b_start, b_end = bucket['start'], bucket['end']
        bq = [q for q in all_queries
              if q.get('created_at') and b_start <= parse_date_field(q['created_at']) < b_end]

        sc = {'open': 0, 'in_progress': 0, 'resolved': 0, 'closed': 0}
        rt = []
        for q in bq:
            status = q.get('status', 'open').lower()
            if status == 'new':
                status = 'open'
            sc[status] = sc.get(status, 0) + 1
            if status in ['resolved', 'closed']:
                created = parse_date_field(q.get('created_at'))
                resolved = parse_date_field(q.get('resolved_at') or q.get('updated_at'))
                if created and resolved and resolved > created:
                    rt.append((resolved - created).total_seconds() / 3600)

        result.append({
            'label': bucket['label'],
            'total': len(bq),
            'open': sc['open'],
            'in_progress': sc['in_progress'],
            'resolved': sc['resolved'],
            'closed': sc['closed'],
            'avg_resolution_hours': round(sum(rt) / len(rt), 1) if rt else 0,
        })

    return {'timeline': result, 'granularity': granularity}


@router.get("/admin/reports/support-subcategory-tickets")
async def get_support_subcategory_tickets(
    subcategory: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user)
):
    """Return full ticket details for a specific sub-category within the date range."""
    start, end = get_date_range(start_date, end_date, period)

    def get_subcat(q):
        return (q.get('category') or q.get('query_type') or q.get('main_category') or 'general').strip().lower()

    all_queries = await db.support_queries.find({}, {"_id": 0}).to_list(10000)
    tickets = []
    for q in all_queries:
        created = parse_date_field(q.get('created_at'))
        if created and start <= created <= end:
            if get_subcat(q) == subcategory.strip().lower():
                tickets.append(q)

    tickets.sort(key=lambda x: x.get('created_at', ''), reverse=True)
    return {"subcategory": subcategory, "tickets": tickets, "total": len(tickets)}



# ─────────────────────────────────────────────────────────────────────────────
# PUBLIC REPORT LINK MANAGEMENT
# ─────────────────────────────────────────────────────────────────────────────

from pydantic import BaseModel
import bcrypt
import uuid

class PublicReportLinkCreate(BaseModel):
    password: str

class PublicReportPasswordVerify(BaseModel):
    password: str

class PublicReportPasswordUpdate(BaseModel):
    new_password: str


@router.post("/admin/reports/public-link")
async def create_or_update_public_link(
    data: PublicReportLinkCreate,
    user: dict = Depends(get_current_user)
):
    """Create or update the public report link with password"""
    if not data.password or len(data.password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters")
    
    # Hash the password
    password_hash = bcrypt.hashpw(data.password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    
    # Check if a public link already exists
    existing = await db.public_report_links.find_one({})
    
    if existing:
        # Update existing link
        await db.public_report_links.update_one(
            {"id": existing["id"]},
            {"$set": {
                "password_hash": password_hash,
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "updated_by": user.get("email")
            }}
        )
        token = existing["token"]
    else:
        # Create new link
        token = str(uuid.uuid4())[:8]  # Short token for URL
        new_link = {
            "id": str(uuid.uuid4()),
            "token": token,
            "password_hash": password_hash,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "created_by": user.get("email"),
            "is_active": True
        }
        await db.public_report_links.insert_one(new_link)
    
    return {
        "success": True,
        "token": token,
        "message": "Public report link created/updated successfully"
    }


@router.get("/admin/reports/public-link")
async def get_public_link_info(
    user: dict = Depends(get_current_user)
):
    """Get current public report link info (without password)"""
    link = await db.public_report_links.find_one({}, {"_id": 0, "password_hash": 0})
    
    if not link:
        return {"exists": False}
    
    return {
        "exists": True,
        "token": link.get("token"),
        "is_active": link.get("is_active", True),
        "created_at": link.get("created_at"),
        "updated_at": link.get("updated_at"),
        "created_by": link.get("created_by")
    }


@router.patch("/admin/reports/public-link/password")
async def update_public_link_password(
    data: PublicReportPasswordUpdate,
    user: dict = Depends(get_current_user)
):
    """Update the password for public report link"""
    if not data.new_password or len(data.new_password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters")
    
    link = await db.public_report_links.find_one({})
    if not link:
        raise HTTPException(status_code=404, detail="No public link exists. Create one first.")
    
    password_hash = bcrypt.hashpw(data.new_password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
    
    await db.public_report_links.update_one(
        {"id": link["id"]},
        {"$set": {
            "password_hash": password_hash,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": user.get("email")
        }}
    )
    
    return {"success": True, "message": "Password updated successfully"}


@router.delete("/admin/reports/public-link")
async def delete_public_link(
    user: dict = Depends(get_current_user)
):
    """Delete the public report link"""
    result = await db.public_report_links.delete_many({})
    return {"success": True, "deleted": result.deleted_count}


# ─────────────────────────────────────────────────────────────────────────────
# PUBLIC REPORT ACCESS (No Admin Auth Required)
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/public/reports/{token}/verify")
async def verify_public_report_access(
    token: str,
    data: PublicReportPasswordVerify
):
    """Verify password for public report access"""
    link = await db.public_report_links.find_one({"token": token})
    
    if not link:
        raise HTTPException(status_code=404, detail="Invalid report link")
    
    if not link.get("is_active", True):
        raise HTTPException(status_code=403, detail="This report link has been disabled")
    
    # Verify password
    if not bcrypt.checkpw(data.password.encode('utf-8'), link["password_hash"].encode('utf-8')):
        raise HTTPException(status_code=401, detail="Invalid password")
    
    # Generate a short-lived access token (valid for 24 hours)
    import jwt
    import os
    
    secret = os.environ.get("JWT_SECRET", "your-secret-key")
    access_token = jwt.encode(
        {
            "type": "public_report",
            "token": token,
            "exp": datetime.now(timezone.utc) + timedelta(hours=24)
        },
        secret,
        algorithm="HS256"
    )
    
    return {
        "success": True,
        "access_token": access_token,
        "expires_in": 86400  # 24 hours in seconds
    }


async def verify_public_report_token(authorization: str = None):
    """Verify the public report access token"""
    import jwt
    import os
    
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization header")
    
    token = authorization.replace("Bearer ", "")
    secret = os.environ.get("JWT_SECRET", "your-secret-key")
    
    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"])
        if payload.get("type") != "public_report":
            raise HTTPException(status_code=401, detail="Invalid token type")
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")


@router.get("/public/reports/{token}/data")
async def get_public_report_data(
    token: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    authorization: str = Query(None, alias="auth")
):
    """Get public report data (with sensitive info masked)"""
    # Verify access
    await verify_public_report_token(f"Bearer {authorization}")
    
    # Verify link exists and is active
    link = await db.public_report_links.find_one({"token": token})
    if not link or not link.get("is_active", True):
        raise HTTPException(status_code=403, detail="Report link is invalid or disabled")
    
    start, end = get_date_range(start_date, end_date, period)
    
    # ── Fetch all data concurrently with slim projections ──
    (
        all_students,
        all_schools,
        all_educators,
        all_team,
        all_gps,
        all_support,
        all_expenses,
    ) = await asyncio.gather(
        db.student_inquiries.find({}, {"_id": 0, "created_at": 1, "status": 1, "payment_status": 1, "conversion_amount": 1, "amount_paid": 1}).to_list(10000),
        db.school_inquiries.find({}, {"_id": 0, "created_at": 1, "status": 1, "conversion_amount": 1, "onboarding_data": 1, "is_renewal": 1, "city": 1, "location": 1, "lost_reason": 1, "lead_value": 1, "quoted_price": 1, "expected_value": 1}).to_list(10000),
        db.educator_applications.find({}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.team_applications.find({}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.growth_partners.find({}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.support_queries.find({}, {"_id": 0, "created_at": 1, "status": 1, "query_type": 1, "type": 1, "category": 1, "priority": 1, "resolved_at": 1, "updated_at": 1}).to_list(10000),
        db.expenses.find({}, {"_id": 0, "date": 1, "amount": 1, "category": 1}).to_list(10000),
    )
    
    students = []
    for s in all_students:
        created = parse_date_field(s.get('created_at'))
        if created and start <= created <= end:
            students.append(s)
    
    schools = []
    for s in all_schools:
        created = parse_date_field(s.get('created_at'))
        if created and start <= created <= end:
            schools.append(s)
    
    educators = []
    for e in all_educators:
        created = parse_date_field(e.get('created_at'))
        if created and start <= created <= end:
            educators.append(e)
    
    team = [t for t in all_team if parse_date_field(t.get('created_at')) and start <= parse_date_field(t.get('created_at')) <= end]
    gps = [g for g in all_gps if parse_date_field(g.get('created_at')) and start <= parse_date_field(g.get('created_at')) <= end]
    
    support = []
    for q in all_support:
        created = parse_date_field(q.get('created_at'))
        if created and start <= created <= end:
            support.append(q)
    
    expenses = []
    for e in all_expenses:
        exp_date = e.get('date')
        if exp_date:
            try:
                if isinstance(exp_date, str):
                    exp_dt = datetime.strptime(exp_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                else:
                    exp_dt = exp_date
                if start <= exp_dt <= end:
                    expenses.append(e)
            except Exception:
                pass
    
    # ── Calculate Overview Metrics ──
    
    # Student metrics
    total_students = len(students)
    paid_students = len([s for s in students if s.get('status') == 'converted' or s.get('payment_status') == 'paid'])
    student_revenue = sum(float(s.get('conversion_amount') or s.get('amount_paid') or 0) for s in students if s.get('status') == 'converted' or s.get('payment_status') == 'paid')
    
    # School metrics
    total_schools = len(schools)
    converted_schools = len([s for s in schools if s.get('status') == 'converted'])
    active_schools = len([s for s in all_schools if s.get('status') == 'active'])
    renewed_schools = len([s for s in all_schools if s.get('status') == 'renewed'])
    renewal_meeting = len([s for s in all_schools if s.get('status') == 'renewal_meeting'])
    
    # Lost metrics with detailed breakdown
    lost_leads = [s for s in all_schools if s.get('status') == 'lost_lead']
    lost_customers = [s for s in all_schools if s.get('status') == 'lost_customer']
    legacy_lost = [s for s in all_schools if s.get('status') == 'lost']
    
    lost_lead_count = len(lost_leads)
    lost_customer_count = len(lost_customers) + len(legacy_lost)
    lost_schools = lost_lead_count + lost_customer_count
    
    # Lost lead reasons breakdown
    lost_lead_reasons = {}
    lost_lead_value = 0
    for s in lost_leads:
        reason = s.get('lost_reason', 'Unknown')
        if reason.startswith('custom:'):
            reason = 'Other'
        lost_lead_reasons[reason] = lost_lead_reasons.get(reason, 0) + 1
        # Use explicit lead_value if set, else fall back to quoted_price / expected_value
        lost_lead_value += float(s.get('lead_value') or s.get('quoted_price') or s.get('expected_value') or 0)
    
    # Lost customer reasons breakdown
    lost_customer_reasons = {}
    lost_customer_value = 0
    for s in (lost_customers + legacy_lost):
        reason = s.get('lost_reason', 'Unknown')
        if reason.startswith('custom:'):
            reason = 'Other'
        lost_customer_reasons[reason] = lost_customer_reasons.get(reason, 0) + 1
        # Use explicit lead_value if set, else fall back to conversion_amount / onboarding total
        lost_customer_value += float(s.get('lead_value') or s.get('conversion_amount') or (s.get('onboarding_data') or {}).get('total_amount') or 0)
    
    total_lost_value = lost_lead_value + lost_customer_value
    
    school_revenue = sum(float(s.get('conversion_amount') or (s.get('onboarding_data') or {}).get('total_amount') or 0) for s in all_schools if s.get('status') in ['converted', 'active', 'renewed'])
    
    # NEW: New vs Renewal breakdown
    new_schools = len([s for s in schools if s.get('status') == 'converted' and not s.get('is_renewal')])
    renewal_schools = len([s for s in schools if s.get('status') == 'renewed' or s.get('is_renewal')])
    
    # NEW: City Division of Customers (for converted/active/renewed schools)
    customer_cities = {}
    for s in all_schools:
        if s.get('status') in ['converted', 'active', 'renewed']:
            city = s.get('city') or s.get('location') or 'Unknown'
            customer_cities[city] = customer_cities.get(city, 0) + 1
    
    # Educator metrics
    total_educators = len(educators)
    active_educators = len([e for e in educators if e.get('status') == 'active'])
    
    # Team metrics
    team_total = len(team)
    team_hired = len([t for t in team if t.get('status') == 'hired'])
    
    # GP metrics
    gp_total = len(gps)
    gp_converted = len([g for g in gps if g.get('status') == 'converted'])
    
    # Support metrics with detailed breakdown
    support_total = len(support)
    support_resolved = len([q for q in support if q.get('status') in ['resolved', 'closed']])
    support_open = len([q for q in support if q.get('status') in ['open', 'new']])
    support_in_progress = len([q for q in support if q.get('status') == 'in_progress'])
    
    # Support query type breakdown
    support_query_types = {}
    for q in support:
        qtype = q.get('query_type') or q.get('type') or q.get('category') or 'General'
        support_query_types[qtype] = support_query_types.get(qtype, 0) + 1
    
    # Support priority breakdown
    support_priority = {'high': 0, 'medium': 0, 'low': 0}
    for q in support:
        priority = (q.get('priority') or 'medium').lower()
        if priority in support_priority:
            support_priority[priority] += 1
        else:
            support_priority['medium'] += 1
    
    # Calculate resolution time (use resolved_at, fallback to updated_at)
    resolution_times = []
    for q in support:
        if q.get('status') in ['resolved', 'closed']:
            created = parse_date_field(q.get('created_at'))
            resolved = parse_date_field(q.get('resolved_at') or q.get('updated_at'))
            if created and resolved and resolved > created:
                delta = (resolved - created).total_seconds() / 3600
                resolution_times.append(delta)

    avg_resolution_time = round(sum(resolution_times) / len(resolution_times), 1) if resolution_times else 0

    # Overdue: open/in_progress older than 48 hours
    now_utc = datetime.now(timezone.utc)
    support_overdue = sum(
        1 for q in support
        if q.get('status') in ['new', 'open', 'in_progress']
        and parse_date_field(q.get('created_at'))
        and (now_utc - parse_date_field(q.get('created_at'))).total_seconds() > 48 * 3600
    )
    
    # Expense metrics
    total_expenses = sum(float(e.get('amount') or 0) for e in expenses)
    expenses_by_category = {}
    for e in expenses:
        cat = e.get('category') or 'Other'
        expenses_by_category[cat] = expenses_by_category.get(cat, 0) + float(e.get('amount') or 0)
    
    # Total revenue and profit
    total_revenue = student_revenue + school_revenue
    net_profit = total_revenue - total_expenses
    
    # ── Stage Breakdowns ──
    
    def get_stage_breakdown(items, default_status='new'):
        stages = {}
        for item in items:
            stage = item.get('status', default_status)
            stages[stage] = stages.get(stage, 0) + 1
        return [{"name": k, "count": v} for k, v in sorted(stages.items(), key=lambda x: -x[1])]
    
    # ── Build Response (No sensitive data) ──
    
    return {
        "overview": {
            "total_revenue": total_revenue,
            "student_revenue": student_revenue,
            "school_revenue": school_revenue,
            "total_expenses": total_expenses,
            "net_profit": net_profit,
            "paid_students": paid_students,
            "converted_schools": converted_schools,
            "active_educators": active_educators,
        },
        "students": {
            "total": total_students,
            "stages": get_stage_breakdown(students),
            "new": len([s for s in students if s.get('status') == 'new']),
            "demo_scheduled": len([s for s in students if s.get('status') == 'demo_scheduled']),
            "demo_completed": len([s for s in students if s.get('status') == 'demo_completed']),
            "converted": paid_students,
        },
        "schools": {
            "total": total_schools,
            "stages": get_stage_breakdown(schools),
            "new": len([s for s in schools if s.get('status') == 'new']),
            "meeting_done": len([s for s in schools if s.get('status') == 'meeting_done']),
            "converted": converted_schools,
            "active": active_schools,
            "renewal_meeting": renewal_meeting,
            "renewed": renewed_schools,
            "lost": lost_schools,
            "lost_leads": lost_lead_count,
            "lost_customers": lost_customer_count,
            "lost_lead_reasons": [{"name": k, "count": v} for k, v in sorted(lost_lead_reasons.items(), key=lambda x: -x[1])],
            "lost_customer_reasons": [{"name": k, "count": v} for k, v in sorted(lost_customer_reasons.items(), key=lambda x: -x[1])],
            "lost_lead_value": lost_lead_value,
            "lost_customer_value": lost_customer_value,
            "total_lost_value": total_lost_value,
            "revenue": school_revenue,
            # NEW: New vs Renewal breakdown
            "new_vs_renewal": {
                "new": new_schools,
                "renewal": renewal_schools
            },
            # NEW: City Division of Customers
            "customer_cities": [{"name": k, "count": v} for k, v in sorted(customer_cities.items(), key=lambda x: -x[1])[:15]],
        },
        "educators": {
            "total": total_educators,
            "stages": get_stage_breakdown(educators),
            "new": len([e for e in educators if e.get('status') == 'new']),
            "demo_scheduled": len([e for e in educators if e.get('status') == 'demo_scheduled']),
            "onboarding": len([e for e in educators if e.get('status') == 'onboarding']),
            "active": active_educators,
        },
        "team": {
            "total": team_total,
            "stages": get_stage_breakdown(team),
            "hired": team_hired,
        },
        "growth_partners": {
            "total": gp_total,
            "stages": get_stage_breakdown(gps),
            "converted": gp_converted,
        },
        "support": {
            "total": support_total,
            "stages": get_stage_breakdown(support, 'open'),
            "resolved": support_resolved,
            "pending": support_total - support_resolved,
            "open": support_open,
            "in_progress": support_in_progress,
            "overdue": support_overdue,
            "query_types": [{"name": k, "count": v} for k, v in sorted(support_query_types.items(), key=lambda x: -x[1])],
            "priority_breakdown": [{"name": k, "count": v} for k, v in support_priority.items()],
            "avg_resolution_time_hours": avg_resolution_time,
        },
        "expenses": {
            "total": total_expenses,
            "by_category": [{"name": k, "amount": v} for k, v in sorted(expenses_by_category.items(), key=lambda x: -x[1])],
        },
        "period": {
            "start": start.isoformat(),
            "end": end.isoformat(),
        }
    }


# ─────────────────────────────────────────────────────────────────────────
# CONSOLIDATED B2C REPORTS — pulls from Student CRM + Future Skills + Summer Camp
# ─────────────────────────────────────────────────────────────────────────

def _dt_between(doc_field, start, end) -> bool:
    d = parse_date_field(doc_field)
    return bool(d and start <= d <= end)


async def _b2c_summer_camp_stats(start, end) -> dict:
    """Summer camp: bookings=leads, paid bookings=customers, sum(amount) where paid=revenue."""
    total_leads = 0
    total_bookings = 0
    paying = 0
    revenue = 0.0
    async for s in db.summer_camp_bookings.find({}, {"_id": 0, "created_at": 1, "crm_status": 1, "payment_status": 1, "amount": 1}):
        if not _dt_between(s.get("created_at"), start, end):
            continue
        total_leads += 1
        # Anyone who made it past the phone-capture step is a "demo" / booking attempt
        if s.get("crm_status") not in ("lead", "phone_captured"):
            total_bookings += 1
        if s.get("payment_status") == "paid":
            paying += 1
            revenue += float(s.get("amount") or 0)
    return {"leads": total_leads, "demos": total_bookings, "customers": paying, "revenue": revenue}


async def _b2c_future_skills_stats(start, end) -> dict:
    """Future Skills: leads + trials + paid subs + manual/bulk centre revenue."""
    from .future_skills import iter_fs_sub_payment_slices

    lead_phones: set = set()
    async for l in db.future_skills_leads.find({}, {"_id": 0, "phone": 1, "created_at": 1}):
        if _dt_between(l.get("created_at"), start, end):
            p = (l.get("phone") or "").strip()
            if p:
                lead_phones.add(p)
    trials = 0
    async for t in db.future_skills_trials.find({}, {"_id": 0, "parent_phone": 1, "created_at": 1}):
        if _dt_between(t.get("created_at"), start, end):
            trials += 1
            p = (t.get("parent_phone") or "").strip()
            if p:
                lead_phones.add(p)
    paying = 0
    revenue = 0.0
    start_m, end_m = start.strftime("%Y-%m"), end.strftime("%Y-%m")
    async for s in db.future_skills_subscriptions.find(
        {},
        {"_id": 0, "created_at": 1, "parent_phone": 1, "crm_status": 1, "payment_status": 1, "amount": 1, "amount_paid": 1, "payment_date": 1, "payment_month": 1, "paid_at": 1, "payment_ledger": 1},
    ):
        if _dt_between(s.get("created_at"), start, end):
            p = (s.get("parent_phone") or "").strip()
            if p:
                lead_phones.add(p)
        sub_matched = False
        for sl in iter_fs_sub_payment_slices(s):
            pm = sl["payment_month"]
            in_win = (start_m <= pm <= end_m) if len(pm) == 7 else _dt_between(sl["payment_date"], start, end)
            if in_win:
                revenue += sl["amount"]
                sub_matched = True
        if sub_matched:
            paying += 1
    async for br in db.future_skills_bulk_revenue.find({}, {"_id": 0, "month": 1, "created_at": 1, "total_revenue": 1, "demo_revenue": 1, "regular_revenue": 1}):
        ym = (br.get("month") or "").strip()[:7]
        in_win = (start_m <= ym <= end_m) if len(ym) == 7 else _dt_between(br.get("created_at"), start, end)
        if in_win:
            b_amt = float(br.get("total_revenue") or 0)
            if b_amt <= 0:
                b_amt = float(br.get("demo_revenue") or 0) + float(br.get("regular_revenue") or 0)
            revenue += b_amt
    return {"leads": len(lead_phones), "demos": trials, "customers": paying, "revenue": round(revenue, 2)}


async def _b2c_student_crm_stats(start, end) -> dict:
    """Student CRM: inquiries=leads, demos=demos, converted=customers.
    Revenue is sourced from `orders` (single source of truth — every converted
    inquiry mirrors an order row via `_mirror_inquiry_to_order`)."""
    leads = 0
    demos = 0
    customers = 0
    async for s in db.student_inquiries.find({}, {"_id": 0, "created_at": 1, "demo_date": 1, "status": 1}):
        if not _dt_between(s.get("created_at"), start, end):
            continue
        leads += 1
        if s.get("demo_date") or (s.get("status") or "").startswith("demo"):
            demos += 1
        if s.get("status") == "converted":
            customers += 1
    # Demo bookings collection is also part of Student CRM funnel
    async for d in db.demo_bookings.find({}, {"_id": 0, "created_at": 1}):
        if _dt_between(d.get("created_at"), start, end):
            demos += 1
    # Revenue solely from Orders (student_crm source)
    revenue = 0.0
    async for o in db.orders.find({"user_type": "student", "payment_status": "paid"}, {"_id": 0, "created_at": 1, "amount": 1, "final_amount": 1, "total": 1}):
        if not _dt_between(o.get("created_at"), start, end):
            continue
        for k in ("amount", "final_amount", "total"):
            v = o.get(k)
            if v:
                try:
                    revenue += float(v)
                    break
                except (TypeError, ValueError):
                    pass
    return {"leads": leads, "demos": demos, "customers": customers, "revenue": revenue}


@router.get("/admin/reports/b2c-consolidated")
async def b2c_consolidated_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Unified B2C metric across Student CRM, Future Skills and Summer Camp."""
    start, end = get_date_range(start_date, end_date, period)
    sc, fs, cr = await asyncio.gather(
        _b2c_summer_camp_stats(start, end),
        _b2c_future_skills_stats(start, end),
        _b2c_student_crm_stats(start, end),
    )
    total_leads     = sc["leads"] + fs["leads"] + cr["leads"]
    total_demos     = sc["demos"] + fs["demos"] + cr["demos"]
    total_customers = sc["customers"] + fs["customers"] + cr["customers"]
    total_revenue   = sc["revenue"] + fs["revenue"] + cr["revenue"]
    return {
        "totals": {
            "leads": total_leads,
            "demos": total_demos,
            "customers": total_customers,
            "revenue": round(total_revenue, 2),
        },
        "breakdown": {
            "summer_camp":   sc,
            "future_skills": fs,
            "student_crm":   cr,
        },
        "period": {"start": start.isoformat(), "end": end.isoformat()},
    }


# ─────────────────────────────────────────────────────────────────────────
# CENTERS · BATCHES · BATCH FILLING
# ─────────────────────────────────────────────────────────────────────────

@router.get("/admin/reports/centers-batches")
async def centers_batches_report(user: dict = Depends(get_current_user)):
    """Snapshot of Future Skills centres + batches + how full each batch is."""
    centers, batches = await asyncio.gather(
        db.centers.find({}, {"_id": 0, "id": 1, "name": 1, "city": 1, "area": 1, "is_active": 1}).to_list(1000),
        db.future_skills_batches.find({}, {"_id": 0, "id": 1, "name": 1, "center_name": 1, "days": 1, "start_time": 1, "end_time": 1, "capacity": 1, "is_active": 1}).to_list(2000),
    )

    active_centers = [c for c in centers if c.get("is_active", True)]
    active_batches = [b for b in batches if b.get("is_active", True)]

    # Precompute enrolled counts per batch — every future_skills_subscription
    # with a batch_id (paid or not) reserves a seat.
    enrolled_by_batch: dict = {}
    async for s in db.future_skills_subscriptions.find(
        {"batch_id": {"$exists": True, "$ne": ""}}, {"_id": 0, "batch_id": 1},
    ):
        bid = s.get("batch_id")
        if bid:
            enrolled_by_batch[bid] = enrolled_by_batch.get(bid, 0) + 1

    batch_rows = []
    for b in batches:
        cap = int(b.get("capacity") or 0)
        enrolled = enrolled_by_batch.get(b.get("id"), 0)
        pct = round((enrolled / cap) * 100.0, 1) if cap > 0 else 0.0
        batch_rows.append({
            "id": b.get("id"),
            "name": b.get("name"),
            "center_name": b.get("center_name"),
            "days": b.get("days", []),
            "start_time": b.get("start_time"),
            "end_time": b.get("end_time"),
            "capacity": cap,
            "enrolled": enrolled,
            "fill_percent": pct,
            "is_active": bool(b.get("is_active", True)),
        })
    # Sort most-empty to most-full so ops sees the ones needing marketing push first
    batch_rows.sort(key=lambda r: r["fill_percent"])

    total_capacity = sum(r["capacity"] for r in batch_rows)
    total_enrolled = sum(r["enrolled"] for r in batch_rows)
    overall_fill = round((total_enrolled / total_capacity) * 100.0, 1) if total_capacity > 0 else 0.0

    return {
        "centers": {
            "total": len(centers),
            "active": len(active_centers),
            "list": [{"id": c.get("id"), "name": c.get("name"), "city": c.get("city"),
                      "area": c.get("area"), "is_active": bool(c.get("is_active", True))} for c in centers],
        },
        "batches": {
            "total": len(batches),
            "active": len(active_batches),
            "total_capacity": total_capacity,
            "total_enrolled": total_enrolled,
            "overall_fill_percent": overall_fill,
            "rows": batch_rows,
        },
    }


# ─────────────────────────────────────────────────────────────────────────
# REVENUE SPLIT — Summer Camp · Home Classes · Center Classes
# ─────────────────────────────────────────────────────────────────────────

@router.get("/admin/reports/revenue-split")
async def revenue_split_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Split revenue three ways: Summer Camp · Home Classes (Student CRM, online mode)
    · Center Classes (Future Skills subscriptions). Cash figures only — sums where
    payment_status == 'paid'."""
    start, end = get_date_range(start_date, end_date, period)

    async def _get_sc_rev():
        rev = 0.0
        async for s in db.summer_camp_bookings.find({"payment_status": "paid"}, {"_id": 0, "created_at": 1, "amount": 1}):
            if _dt_between(s.get("created_at"), start, end):
                rev += float(s.get("amount") or 0)
        return rev

    async def _get_cc_rev():
        from .future_skills import FS_PAID_SUB_QUERY, iter_fs_sub_payment_slices

        rev = 0.0
        start_m, end_m = start.strftime("%Y-%m"), end.strftime("%Y-%m")
        async for s in db.future_skills_subscriptions.find(
            FS_PAID_SUB_QUERY,
            {"_id": 0, "created_at": 1, "amount": 1, "amount_paid": 1, "crm_status": 1, "payment_status": 1, "payment_date": 1, "payment_month": 1, "paid_at": 1, "payment_ledger": 1},
        ):
            for sl in iter_fs_sub_payment_slices(s):
                pm = sl["payment_month"]
                if (start_m <= pm <= end_m) if len(pm) == 7 else _dt_between(sl["payment_date"], start, end):
                    rev += sl["amount"]
        async for br in db.future_skills_bulk_revenue.find(
            {}, {"_id": 0, "month": 1, "created_at": 1, "total_revenue": 1, "demo_revenue": 1, "regular_revenue": 1}
        ):
            ym = (br.get("month") or "").strip()[:7]
            if (start_m <= ym <= end_m) if len(ym) == 7 else _dt_between(br.get("created_at"), start, end):
                b_amt = float(br.get("total_revenue") or 0)
                if b_amt <= 0:
                    b_amt = float(br.get("demo_revenue") or 0) + float(br.get("regular_revenue") or 0)
                rev += b_amt
        return rev

    async def _get_hc_rev():
        rev = 0.0
        async for o in db.orders.find({"user_type": "student", "payment_status": "paid"}, {"_id": 0, "created_at": 1, "amount": 1, "final_amount": 1, "total": 1}):
            if not _dt_between(o.get("created_at"), start, end):
                continue
            for k in ("amount", "final_amount", "total"):
                v = o.get(k)
                if v:
                    try:
                        rev += float(v)
                        break
                    except (TypeError, ValueError):
                        pass
        return rev

    sc_rev, cc_rev, hc_rev = await asyncio.gather(_get_sc_rev(), _get_cc_rev(), _get_hc_rev())
    total = sc_rev + hc_rev + cc_rev
    def _pct(x):
        return round((x / total) * 100.0, 1) if total > 0 else 0.0
    return {
        "total": round(total, 2),
        "buckets": [
            {"key": "summer_camp",    "label": "Summer Camp",    "revenue": round(sc_rev, 2), "percent": _pct(sc_rev)},
            {"key": "home_classes",   "label": "Home Classes",   "revenue": round(hc_rev, 2), "percent": _pct(hc_rev)},
            {"key": "center_classes", "label": "Center Classes", "revenue": round(cc_rev, 2), "percent": _pct(cc_rev)},
        ],
        "period": {"start": start.isoformat(), "end": end.isoformat()},
    }


# ─────────────────────────────────────────────────────────────────────────
# EXPENSES SUMMARY — pull from /expenses ledger + FS centre economics
# ─────────────────────────────────────────────────────────────────────────

@router.get("/admin/reports/expenses-summary")
async def expenses_summary_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Combined expense summary — main expenses ledger + Future Skills centre
    economics rows (Rent, Teacher salary, Capex, Marketing). Returns total,
    breakdown by category, and month-over-month trend."""
    start, end = get_date_range(start_date, end_date, period)
    start_day = start.strftime("%Y-%m-%d")
    end_day   = end.strftime("%Y-%m-%d")

    async def _fetch_expenses():
        exp = []
        async for e in db.expenses.find({}, {"_id": 0, "date": 1, "created_at": 1, "title": 1, "amount": 1, "category": 1, "subcategory": 1}):
            d = parse_date_field(e.get("date") or e.get("created_at"))
            if not d or not (start <= d <= end):
                continue
            exp.append({
                "date": e.get("date") or d.strftime("%Y-%m-%d"),
                "title": e.get("title") or "",
                "amount": float(e.get("amount") or 0),
                "category": (e.get("category") or "uncategorized").lower(),
                "subcategory": e.get("subcategory") or "",
                "source": "expenses",
            })
        return exp

    async def _fetch_fs_expenses():
        fse = []
        async for e in db.future_skills_expenses.find({"date": {"$gte": start_day, "$lte": end_day}}, {"_id": 0, "date": 1, "note": 1, "category": 1, "amount": 1, "subcategory": 1}):
            fse.append({
                "date": e.get("date"),
                "title": e.get("note") or e.get("category") or "FS centre expense",
                "amount": float(e.get("amount") or 0),
                "category": (e.get("category") or "fs_centre").lower(),
                "subcategory": e.get("subcategory") or "",
                "source": "future_skills",
            })
        return fse

    async def _fetch_school_expenses():
        se = []
        async for e in db.school_expenses.find({}, {"_id": 0, "expense_date": 1, "created_at": 1, "description": 1, "category_name": 1, "amount": 1, "category": 1}):
            d = parse_date_field(e.get("expense_date") or e.get("created_at"))
            if not d or not (start <= d <= end):
                continue
            se.append({
                "date": e.get("expense_date") or (d.strftime("%Y-%m-%d") if d else ""),
                "title": e.get("description") or e.get("category_name") or "School expense",
                "amount": float(e.get("amount") or 0),
                "category": (e.get("category") or "school").lower(),
                "subcategory": e.get("category_name") or "",
                "source": "school_expenses",
            })
        return se

    exp_list, fs_list, school_list = await asyncio.gather(
        _fetch_expenses(), _fetch_fs_expenses(), _fetch_school_expenses()
    )
    rows = exp_list + fs_list + school_list

    total = sum(r["amount"] for r in rows)
    by_category: dict = {}
    for r in rows:
        by_category[r["category"]] = by_category.get(r["category"], 0.0) + r["amount"]
    breakdown = [
        {"name": k.replace("_", " ").title(), "amount": round(v, 2),
         "percent": round((v / total) * 100.0, 1) if total > 0 else 0.0}
        for k, v in sorted(by_category.items(), key=lambda x: -x[1])
    ]

    # Month-over-month trend inside the window
    trend_map: dict = {}
    for r in rows:
        d = parse_date_field(r.get("date"))
        if not d:
            continue
        key = d.strftime("%Y-%m")
        trend_map[key] = trend_map.get(key, 0.0) + r["amount"]
    trend = [{"month": k, "amount": round(v, 2)} for k, v in sorted(trend_map.items())]

    # All-time total (ignores the date filter) — used by the P&L card so admins
    # see the same grand total that the /expenses page shows regardless of filter.
    all_time_rows: list = []
    async for e in db.expenses.find({}, {"_id": 0, "amount": 1, "category": 1}):
        all_time_rows.append(e)
    async for e in db.future_skills_expenses.find({}, {"_id": 0, "amount": 1, "category": 1}):
        all_time_rows.append(e)
    async for e in db.school_expenses.find({}, {"_id": 0, "amount": 1, "category": 1}):
        all_time_rows.append(e)
    all_time_total = round(sum(float(r.get("amount") or 0) for r in all_time_rows), 2)
    all_time_by_category: dict = {}
    for r in all_time_rows:
        c = (r.get("category") or "uncategorized").lower()
        all_time_by_category[c] = all_time_by_category.get(c, 0.0) + float(r.get("amount") or 0)
    all_time_breakdown = [
        {"name": k.replace("_", " ").title(), "amount": round(v, 2),
         "percent": round((v / all_time_total) * 100.0, 1) if all_time_total > 0 else 0.0}
        for k, v in sorted(all_time_by_category.items(), key=lambda x: -x[1])
    ]

    return {
        "total": round(total, 2),
        "count": len(rows),
        "by_category": breakdown,
        "trend": trend,
        "rows": sorted(rows, key=lambda r: r["date"], reverse=True)[:100],
        "period": {"start": start.isoformat(), "end": end.isoformat()},
        "all_time_total": all_time_total,
        "all_time_count": len(all_time_rows),
        "all_time_by_category": all_time_breakdown,
    }


def _map_role_to_department(user_doc: dict) -> str:
    """Group team member role_name / department into clear functional departments."""
    raw = (
        (user_doc.get("department") or "").strip()
        or (user_doc.get("role_name") or "").strip()
        or (user_doc.get("role") or "").strip()
    )
    low = raw.lower()
    if any(k in low for k in ("b2c", "student", "sales head", "sales manager", "business development", "center partner")):
        return "B2C & Sales"
    if any(k in low for k in ("relationship", "city manager", "school", "b2b")):
        return "B2B — Schools"
    if any(k in low for k in ("growth partner", "gp", "franchise")):
        return "Growth Partners & Franchise"
    if "educator" in low or "trainer" in low:
        return "Educator HR"
    if "hr" in low:
        return "HR — Team"
    if "support" in low or "quality" in low:
        return "Support Center"
    if any(k in low for k in ("marketing", "content", "creative", "social")):
        return "Marketing, Social & Content"
    if any(k in low for k in ("account", "finance", "vendor")):
        return "Finance & Procurement"
    if any(k in low for k in ("tech", "operations", "office", "admin", "chairperson", "event")):
        return "Operations, Tech & Admin"
    return raw or "General"


def _norm_ts_in_range(val, start: datetime, end: datetime) -> bool:
    dt = parse_date_field(val)
    return bool(dt and start <= dt <= end)


@router.get("/admin/reports/departments")
async def get_department_wise_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    period: Optional[str] = None,
    assigned_to: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    """Comprehensive overall department-wise report across all OLL departments & team roles."""
    start, end = get_date_range(start_date, end_date, period)
    ist_tz = timezone(timedelta(hours=5, minutes=30))
    today_ist = datetime.now(ist_tz).date().isoformat()
    end_day_ist = end.astimezone(ist_tz).date().isoformat()
    overdue_cutoff = today_ist if end_day_ist >= today_ist else (
        datetime.strptime(end_day_ist, "%Y-%m-%d").date() + timedelta(days=1)
    ).isoformat()

    (
        team_users,
        all_tasks,
        all_projects,
        all_students,
        all_fs_leads,
        all_fs_trials,
        all_fs_subs,
        all_fs_bulk_rev,
        all_schools,
        all_telecalling,
        all_field_reports,
        all_educators,
        all_team_apps,
        all_team_reqs,
        all_gps,
        all_franchise,
        all_tickets,
        all_expenses,
        all_fs_expenses,
        all_school_expenses,
        social_docs,
    ) = await asyncio.gather(
        db.team_users.find({}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "role_name": 1, "department": 1, "is_active": 1}).to_list(1000),
        db.tasks.find(
            {
                "_source_collection": {"$nin": ["task_comments", "milestones"]},
                "parent_task_id": {"$in": [None, ""]},
            },
            {"_id": 0, "id": 1, "assigned_to": 1, "status": 1, "due_date": 1, "created_at": 1, "completed_at": 1, "pending_approval_at": 1, "submitted_for_approval_at": 1, "status_updated_at": 1},
        ).to_list(15000),
        db.projects.find({}, {"_id": 0, "id": 1, "status": 1, "lead_id": 1, "member_ids": 1}).to_list(1000),
        db.student_inquiries.find({}, {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1, "payment_status": 1, "conversion_amount": 1, "amount_paid": 1}).to_list(10000),
        db.future_skills_leads.find({}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.future_skills_trials.find({}, {"_id": 0, "created_at": 1, "status": 1}).to_list(10000),
        db.future_skills_subscriptions.find({}, {"_id": 0, "created_at": 1, "crm_status": 1, "payment_status": 1, "amount": 1, "amount_paid": 1, "payment_date": 1, "payment_month": 1, "paid_at": 1, "payment_ledger": 1}).to_list(10000),
        db.future_skills_bulk_revenue.find({}, {"_id": 0, "month": 1, "created_at": 1, "total_revenue": 1, "demo_revenue": 1, "regular_revenue": 1}).to_list(5000),
        db.school_inquiries.find({}, {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1, "conversion_amount": 1, "onboarding_data": 1, "amount_paid": 1, "quoted_price": 1}).to_list(10000),
        db.telecalling_activity.find({}, {"_id": 0, "day": 1, "timestamp": 1, "event_type": 1, "category": 1, "user_id": 1}).to_list(20000),
        db.field_reports.find({}, {"_id": 0, "date": 1, "created_at": 1, "user_id": 1, "school_visits": 1}).to_list(5000),
        db.educator_applications.find({}, {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1}).to_list(10000),
        db.team_applications.find({}, {"_id": 0, "created_at": 1, "status": 1, "department": 1}).to_list(10000),
        db.team_requirements.find({}, {"_id": 0, "created_at": 1, "department": 1, "status": 1, "positions": 1}).to_list(1000),
        db.growth_partners.find({}, {"_id": 0, "created_at": 1, "assigned_to": 1, "status": 1}).to_list(10000),
        db.franchise_leads.find({}, {"_id": 0, "created_at": 1, "assigned_to": 1, "stage": 1, "status": 1}).to_list(10000),
        db.support_tickets.find({}, {"_id": 0, "created_at": 1, "resolved_at": 1, "updated_at": 1, "assigned_to": 1, "status": 1, "priority": 1}).to_list(10000),
        db.expenses.find({}, {"_id": 0, "amount": 1, "category": 1, "date": 1}).to_list(10000),
        db.future_skills_expenses.find({}, {"_id": 0, "amount": 1, "category": 1, "date": 1}).to_list(10000),
        db.school_expenses.find({}, {"_id": 0, "amount": 1, "category": 1, "date": 1, "expense_date": 1, "program_key": 1}).to_list(10000),
        db.social_media_snapshots.find({}, {"_id": 0}).sort("captured_at", -1).limit(50).to_list(50),
    )

    # Index team users by id and department
    user_dept_map: dict = {}
    role_groups: dict = {}
    active_members_total = 0
    for u in team_users:
        uid = u.get("id")
        dept_label = _map_role_to_department(u)
        if uid:
            user_dept_map[uid] = dept_label
        is_act = u.get("is_active", True) is not False
        if is_act:
            active_members_total += 1
        grp = role_groups.setdefault(dept_label, {
            "department": dept_label,
            "members": 0,
            "active_members": 0,
            "user_ids": set(),
            "tasks_assigned": 0,
            "tasks_completed": 0,
            "tasks_carry_over_completed": 0,
            "tasks_pending": 0,
            "tasks_in_progress": 0,
            "tasks_pending_approval": 0,
            "tasks_overdue": 0,
            "active_projects": 0,
        })
        grp["members"] += 1
        if is_act:
            grp["active_members"] += 1
        if uid:
            grp["user_ids"].add(uid)

    # Task stats across org and per role-department
    org_t = {
        "assigned": 0,
        "completed": 0,
        "carry_over_completed": 0,
        "pending": 0,
        "in_progress": 0,
        "pending_approval": 0,
        "overdue": 0,
    }
    for t in all_tasks:
        uid = t.get("assigned_to")
        if assigned_to and uid != assigned_to:
            continue
        st = str(t.get("status") or "pending").lower()
        created_in = _norm_ts_in_range(t.get("created_at"), start, end)
        is_done = st in ("completed", "done")
        completed_in = is_done and _norm_ts_in_range(t.get("completed_at") or t.get("updated_at"), start, end)
        due_str = str(t.get("due_date") or "")[:10]
        created_dt = parse_date_field(t.get("created_at"))
        created_before_end = (created_dt is None) or (created_dt <= end)
        is_overdue = bool(
            created_before_end
            and not is_done
            and st not in ("rejected", "pending_approval", "cancelled")
            and due_str
            and due_str < overdue_cutoff
        )

        target_grp = role_groups.get(user_dept_map.get(uid, "General")) if uid else None

        if created_in:
            org_t["assigned"] += 1
            if target_grp:
                target_grp["tasks_assigned"] += 1
        if completed_in:
            org_t["completed"] += 1
            if target_grp:
                target_grp["tasks_completed"] += 1
            if created_dt and created_dt < start:
                org_t["carry_over_completed"] += 1
                if target_grp:
                    target_grp["tasks_carry_over_completed"] += 1
        if st in ("pending", "todo") and created_before_end:
            org_t["pending"] += 1
            if target_grp:
                target_grp["tasks_pending"] += 1
        elif st == "in_progress" and created_before_end:
            org_t["in_progress"] += 1
            if target_grp:
                target_grp["tasks_in_progress"] += 1
        elif st == "pending_approval" and created_before_end:
            pa_raw = t.get("pending_approval_at") or t.get("submitted_for_approval_at") or t.get("status_updated_at")
            pa_dt = parse_date_field(pa_raw) if pa_raw else None
            if pa_dt is None or pa_dt <= end:
                org_t["pending_approval"] += 1
                if target_grp:
                    target_grp["tasks_pending_approval"] += 1
        if is_overdue:
            org_t["overdue"] += 1
            if target_grp:
                target_grp["tasks_overdue"] += 1

    active_projects_count = 0
    for p in all_projects:
        if (p.get("status") or "").lower() != "active":
            continue
        active_projects_count += 1
        pids = set(p.get("member_ids") or [])
        if p.get("lead_id"):
            pids.add(p["lead_id"])
        for grp in role_groups.values():
            if pids & grp["user_ids"]:
                grp["active_projects"] += 1

    def _safe_rate(comp: int, assigned: int, carry_over: int) -> float:
        denom = assigned + carry_over
        if denom <= 0:
            return 0.0
        return round(min(100.0, (comp / denom) * 100.0), 1)

    team_role_breakdown = []
    for grp in sorted(role_groups.values(), key=lambda g: (-g["active_members"], -g["tasks_assigned"], g["department"])):
        pending_total = grp["tasks_pending"] + grp["tasks_in_progress"]
        team_role_breakdown.append({
            "department": grp["department"],
            "members": grp["members"],
            "active_members": grp["active_members"],
            "tasks_assigned": grp["tasks_assigned"],
            "tasks_completed": grp["tasks_completed"],
            "tasks_pending": pending_total,
            "tasks_in_progress": grp["tasks_in_progress"],
            "tasks_pending_approval": grp["tasks_pending_approval"],
            "tasks_overdue": grp["tasks_overdue"],
            "active_projects": grp["active_projects"],
            "completion_rate": _safe_rate(grp["tasks_completed"], grp["tasks_assigned"], grp["tasks_carry_over_completed"]),
        })

    # 1. B2C — Student Sales
    students = [
        s for s in all_students
        if _norm_ts_in_range(s.get("created_at"), start, end)
        and (not assigned_to or s.get("assigned_to") == assigned_to)
    ]
    stu_paid = [s for s in students if s.get("status") == "converted" or s.get("payment_status") == "paid"]
    stu_demo_sched = len([s for s in students if s.get("status") == "demo_scheduled"])
    stu_demo_done = len([s for s in students if s.get("status") == "demo_completed"])
    stu_rev = round(sum(float(s.get("conversion_amount") or s.get("amount_paid") or 0) for s in stu_paid), 2)
    stu_conv_rate = round((len(stu_paid) / len(students)) * 100, 1) if students else 0.0

    # 2. Future Skills
    from .future_skills import iter_fs_sub_payment_slices

    fs_leads = [l for l in all_fs_leads if _norm_ts_in_range(l.get("created_at"), start, end)]
    fs_trials = [t for t in all_fs_trials if _norm_ts_in_range(t.get("created_at"), start, end)]
    start_ym, end_ym = start.strftime("%Y-%m"), end.strftime("%Y-%m")
    fs_subs = []
    fs_sub_rev = 0.0
    for s in all_fs_subs:
        matched_amt = 0.0
        for sl in iter_fs_sub_payment_slices(s):
            pm = sl["payment_month"]
            in_win = (start_ym <= pm <= end_ym) if len(pm) == 7 else _norm_ts_in_range(sl["payment_date"], start, end)
            if in_win:
                matched_amt += sl["amount"]
        if matched_amt > 0:
            fs_subs.append(s)
            fs_sub_rev += matched_amt
    fs_bulk_rows = [
        r for r in all_fs_bulk_rev
        if (
            (r.get("month") and start_ym <= str(r.get("month")) <= end_ym)
            or (not r.get("month") and _norm_ts_in_range(r.get("created_at"), start, end))
        )
    ]
    fs_bulk_rev = sum(
        float(r.get("total_revenue") or (float(r.get("demo_revenue") or 0) + float(r.get("regular_revenue") or 0)) or 0)
        for r in fs_bulk_rows
    )
    fs_rev = round(fs_sub_rev + fs_bulk_rev, 2)
    fs_exp_direct = sum(
        float(e.get("amount") or 0) for e in all_fs_expenses
        if _norm_ts_in_range(e.get("date") or e.get("expense_date"), start, end)
    )
    fs_exp_program = sum(
        float(e.get("amount") or 0) for e in all_school_expenses
        if e.get("program_key") == "future_skills"
        and _norm_ts_in_range(e.get("date") or e.get("expense_date"), start, end)
    )
    fs_exp = round(fs_exp_direct + fs_exp_program, 2)

    # 3. B2B — Schools + Telecalling + Field Ops
    schools = [
        s for s in all_schools
        if _norm_ts_in_range(s.get("created_at"), start, end)
        and (not assigned_to or s.get("assigned_to") == assigned_to)
    ]
    sch_converted = [s for s in schools if s.get("status") in ("converted", "active", "renewed")]
    sch_all_active = len([s for s in all_schools if s.get("status") in ("converted", "active", "renewed")])
    sch_rev = round(sum(school_deal_amount(s) for s in sch_converted), 2)
    sch_exp = round(sum(
        float(e.get("amount") or 0) for e in all_school_expenses
        if e.get("program_key") != "future_skills"
        and _norm_ts_in_range(e.get("date") or e.get("expense_date"), start, end)
    ), 2)
    tc_period = [
        ev for ev in all_telecalling
        if (_norm_ts_in_range(ev.get("day") or ev.get("timestamp"), start, end))
        and (not assigned_to or ev.get("user_id") == assigned_to)
    ]
    tc_calls = len([ev for ev in tc_period if (ev.get("event_type") or "").lower() in ("call_made", "call", "dialed")])
    tc_picked = len([ev for ev in tc_period if (ev.get("event_type") or "").lower() in ("call_picked", "connected", "answered")])
    fr_period = [
        r for r in all_field_reports
        if _norm_ts_in_range(r.get("date") or r.get("created_at"), start, end)
        and (not assigned_to or r.get("user_id") == assigned_to)
    ]
    field_visits = sum(len(r.get("school_visits") or []) for r in fr_period)
    field_interested = sum(
        len([v for v in (r.get("school_visits") or []) if v.get("lead_interested") == "yes"])
        for r in fr_period
    )

    # 4. Growth Partners & Franchise CRM
    gps = [
        g for g in all_gps
        if _norm_ts_in_range(g.get("created_at"), start, end)
        and (not assigned_to or g.get("assigned_to") == assigned_to)
    ]
    gp_conv = len([g for g in gps if g.get("status") in ("converted", "active", "onboarded")])
    fr_leads = [
        f for f in all_franchise
        if _norm_ts_in_range(f.get("created_at"), start, end)
        and (not assigned_to or f.get("assigned_to") == assigned_to)
    ]
    fr_conv = len([f for f in fr_leads if (f.get("stage") or f.get("status") or "").lower() in ("converted", "active", "onboarded", "signed")])

    # 5. HR — Team Hiring
    team_apps = [a for a in all_team_apps if _norm_ts_in_range(a.get("created_at"), start, end)]
    team_hired = len([a for a in team_apps if (a.get("status") or "").lower() == "hired"])
    open_reqs = [r for r in all_team_reqs if (r.get("status") or "open").lower() in ("open", "active", "in_progress")]
    open_positions = sum(int(r.get("positions") or 1) for r in open_reqs)

    # 6. Educator HR
    educators = [
        e for e in all_educators
        if _norm_ts_in_range(e.get("created_at"), start, end)
        and (not assigned_to or e.get("assigned_to") == assigned_to)
    ]
    edu_active = len([e for e in all_educators if (e.get("status") or "").lower() == "active"])
    edu_onboarding = len([e for e in all_educators if (e.get("status") or "").lower() == "onboarding"])

    # 7. Support Center
    tickets = [
        t for t in all_tickets
        if _norm_ts_in_range(t.get("created_at"), start, end)
        and (not assigned_to or t.get("assigned_to") == assigned_to)
    ]
    t_resolved = len([t for t in tickets if (t.get("status") or "").lower() in ("resolved", "closed")])
    t_hold = len([t for t in tickets if (t.get("status") or "").lower() == "on_hold"])
    t_open = len([t for t in tickets if (t.get("status") or "").lower() not in ("resolved", "closed", "on_hold")])
    t_res_rate = round((t_resolved / len(tickets)) * 100, 1) if tickets else 0.0

    # 8. Social Media
    ig_latest = next((s for s in social_docs if (s.get("provider") or "").lower() == "instagram"), {})
    yt_latest = next((s for s in social_docs if (s.get("provider") or "").lower() == "youtube"), {})
    ig_followers = int(ig_latest.get("followers") or 0)
    yt_subs = int(yt_latest.get("subscribers") or 0)

    # 9. Finance / Expenses
    gen_exp = round(sum(float(e.get("amount") or 0) for e in all_expenses if _norm_ts_in_range(e.get("date"), start, end)), 2)
    total_exp = round(gen_exp + fs_exp + sch_exp, 2)
    total_rev = round(stu_rev + fs_rev + sch_rev, 2)
    net_profit = round(total_rev - total_exp, 2)

    dept_rows = [
        {
            "id": "b2c",
            "name": "B2C — Student Sales",
            "tab_id": "b2c",
            "headcount": role_groups.get("B2C & Sales", {}).get("active_members", 0),
            "total_volume": len(students),
            "primary_metric_label": "Converted",
            "primary_value": len(stu_paid),
            "pending_count": len([s for s in students if s.get("status") in ("new", "demo_scheduled", "demo_completed")]),
            "attention_count": stu_demo_sched,
            "attention_label": "Demos Scheduled",
            "conversion_rate": stu_conv_rate,
            "revenue": stu_rev,
            "expenses": 0,
            "status": "healthy" if stu_conv_rate >= 15 else ("watch" if students else "healthy"),
            "highlights": [
                {"label": "Total Leads", "value": len(students)},
                {"label": "Demo Scheduled", "value": stu_demo_sched},
                {"label": "Demo Done", "value": stu_demo_done},
                {"label": "Paid / Converted", "value": len(stu_paid)},
            ],
        },
        {
            "id": "future_skills",
            "name": "Future Skills",
            "tab_id": "b2c",
            "headcount": 0,
            "total_volume": len(fs_leads),
            "primary_metric_label": "Paid Subs",
            "primary_value": len(fs_subs),
            "pending_count": len(fs_trials),
            "attention_count": len(fs_trials),
            "attention_label": "Trials Active",
            "conversion_rate": round((len(fs_subs) / len(fs_leads)) * 100, 1) if fs_leads else 0.0,
            "revenue": fs_rev,
            "expenses": fs_exp,
            "status": "healthy" if fs_rev >= fs_exp else "watch",
            "highlights": [
                {"label": "FS Leads", "value": len(fs_leads)},
                {"label": "Trials Booked", "value": len(fs_trials)},
                {"label": "Paid Subscriptions", "value": len(fs_subs)},
                {"label": "Program Expenses", "value": f"₹{int(round(fs_exp)):,}"},
            ],
        },
        {
            "id": "b2b",
            "name": "B2B — Schools, Telecalling & Field",
            "tab_id": "b2b",
            "headcount": role_groups.get("B2B — Schools", {}).get("active_members", 0),
            "total_volume": len(schools),
            "primary_metric_label": "Converted (Period)",
            "primary_value": len(sch_converted),
            "pending_count": len([s for s in schools if s.get("status") not in ("converted", "active", "renewed", "lost", "lost_lead", "lost_customer")]),
            "attention_count": field_visits,
            "attention_label": "Field Visits",
            "conversion_rate": round((len(sch_converted) / len(schools)) * 100, 1) if schools else 0.0,
            "revenue": sch_rev,
            "expenses": sch_exp,
            "status": "healthy" if len(sch_converted) > 0 or sch_all_active > 0 else "watch",
            "highlights": [
                {"label": "School Leads (Period)", "value": len(schools)},
                {"label": "Active Schools (All-Time)", "value": sch_all_active},
                {"label": "Telecalling Calls / Picked", "value": f"{tc_calls} / {tc_picked}"},
                {"label": "Field Visits / Interested", "value": f"{field_visits} / {field_interested}"},
            ],
        },
        {
            "id": "growth_partners",
            "name": "Growth Partners & Franchise CRM",
            "tab_id": "growth_partners",
            "headcount": role_groups.get("Growth Partners & Franchise", {}).get("active_members", 0),
            "total_volume": len(gps) + len(fr_leads),
            "primary_metric_label": "Onboarded",
            "primary_value": gp_conv + fr_conv,
            "pending_count": (len(gps) - gp_conv) + (len(fr_leads) - fr_conv),
            "attention_count": len(fr_leads),
            "attention_label": "Franchise Leads",
            "conversion_rate": round(((gp_conv + fr_conv) / (len(gps) + len(fr_leads))) * 100, 1) if (gps or fr_leads) else 0.0,
            "revenue": 0,
            "expenses": 0,
            "status": "healthy" if (gp_conv + fr_conv) > 0 else "watch",
            "highlights": [
                {"label": "GP Inquiries (Period)", "value": len(gps)},
                {"label": "GP Converted", "value": gp_conv},
                {"label": "Franchise Leads (Period)", "value": len(fr_leads)},
                {"label": "Franchise Converted", "value": fr_conv},
            ],
        },
        {
            "id": "operations",
            "name": "Team Operations — Tasks & Projects",
            "tab_id": "overview",
            "headcount": active_members_total,
            "total_volume": org_t["assigned"],
            "primary_metric_label": "Completed",
            "primary_value": org_t["completed"],
            "pending_count": org_t["pending"] + org_t["in_progress"] + org_t["pending_approval"],
            "attention_count": org_t["overdue"],
            "attention_label": "Overdue Tasks",
            "conversion_rate": _safe_rate(org_t["completed"], org_t["assigned"], org_t["carry_over_completed"]),
            "revenue": 0,
            "expenses": 0,
            "status": "attention" if org_t["overdue"] > 15 else ("watch" if org_t["pending_approval"] > 10 else "healthy"),
            "highlights": [
                {"label": "Pending / In Progress", "value": f"{org_t['pending']} / {org_t['in_progress']}"},
                {"label": "Pending Approval", "value": org_t["pending_approval"]},
                {"label": "Overdue Tasks", "value": org_t["overdue"]},
                {"label": "Active Projects", "value": active_projects_count},
            ],
        },
        {
            "id": "hr_team",
            "name": "HR — Team Hiring",
            "tab_id": "hr_team",
            "headcount": role_groups.get("HR — Team", {}).get("active_members", 0),
            "total_volume": len(team_apps),
            "primary_metric_label": "Hired",
            "primary_value": team_hired,
            "pending_count": len([a for a in team_apps if (a.get("status") or "").lower() not in ("hired", "rejected", "archived")]),
            "attention_count": open_positions,
            "attention_label": "Open Positions",
            "conversion_rate": round((team_hired / len(team_apps)) * 100, 1) if team_apps else 0.0,
            "revenue": 0,
            "expenses": 0,
            "status": "watch" if open_positions > 0 else "healthy",
            "highlights": [
                {"label": "Open Reqs", "value": len(open_reqs)},
                {"label": "Open Positions", "value": open_positions},
                {"label": "Applications (Period)", "value": len(team_apps)},
                {"label": "Hired (Period)", "value": team_hired},
            ],
        },
        {
            "id": "educator_hr",
            "name": "Educator HR",
            "tab_id": "educator_hr",
            "headcount": role_groups.get("Educator HR", {}).get("active_members", 0),
            "total_volume": len(educators),
            "primary_metric_label": "Active (Total)",
            "primary_value": edu_active,
            "pending_count": edu_onboarding,
            "attention_count": edu_onboarding,
            "attention_label": "In Onboarding",
            "conversion_rate": round((edu_active / len(all_educators)) * 100, 1) if all_educators else 0.0,
            "revenue": 0,
            "expenses": 0,
            "status": "healthy" if edu_active > 0 else "watch",
            "highlights": [
                {"label": "New Applicants (Period)", "value": len(educators)},
                {"label": "In Onboarding", "value": edu_onboarding},
                {"label": "Active Educators", "value": edu_active},
                {"label": "Total Pipeline", "value": len(all_educators)},
            ],
        },
        {
            "id": "support",
            "name": "Support Center",
            "tab_id": "support",
            "headcount": role_groups.get("Support Center", {}).get("active_members", 0),
            "total_volume": len(tickets),
            "primary_metric_label": "Resolved",
            "primary_value": t_resolved,
            "pending_count": t_open + t_hold,
            "attention_count": t_hold,
            "attention_label": "On Hold",
            "conversion_rate": t_res_rate,
            "revenue": 0,
            "expenses": 0,
            "status": "attention" if (tickets and t_res_rate < 60) else "healthy",
            "highlights": [
                {"label": "Tickets (Period)", "value": len(tickets)},
                {"label": "Open / In Progress", "value": t_open},
                {"label": "On Hold", "value": t_hold},
                {"label": "Resolved", "value": t_resolved},
            ],
        },
        {
            "id": "social",
            "name": "Marketing & Social Media",
            "tab_id": "social",
            "headcount": role_groups.get("Marketing, Social & Content", {}).get("active_members", 0),
            "total_volume": ig_followers + yt_subs,
            "primary_metric_label": "Total Reach",
            "primary_value": ig_followers + yt_subs,
            "pending_count": 0,
            "attention_count": yt_subs,
            "attention_label": "YouTube Subs",
            "conversion_rate": 0.0,
            "revenue": 0,
            "expenses": 0,
            "status": "healthy",
            "highlights": [
                {"label": "Instagram Followers", "value": ig_followers},
                {"label": "YouTube Subscribers", "value": yt_subs},
                {"label": "Combined Audience", "value": ig_followers + yt_subs},
            ],
        },
        {
            "id": "pnl",
            "name": "Accounts, Finance & P&L",
            "tab_id": "pnl",
            "headcount": role_groups.get("Finance & Procurement", {}).get("active_members", 0),
            "total_volume": round(total_rev + total_exp, 2),
            "primary_metric_label": "Net Profit",
            "primary_value": net_profit,
            "pending_count": 0,
            "attention_count": total_exp,
            "attention_label": "Total Expenses",
            "conversion_rate": round((net_profit / total_rev) * 100, 1) if total_rev > 0 else 0.0,
            "revenue": total_rev,
            "expenses": total_exp,
            "status": "healthy" if net_profit >= 0 else "attention",
            "highlights": [
                {"label": "Total Revenue", "value": f"₹{int(round(total_rev)):,}"},
                {"label": "General Expenses", "value": f"₹{int(round(gen_exp)):,}"},
                {"label": "FS + School Expenses", "value": f"₹{int(round(fs_exp + sch_exp)):,}"},
                {"label": "Net Profit", "value": f"₹{int(round(net_profit)):,}"},
            ],
        },
    ]

    return {
        "period": {"start": start.isoformat(), "end": end.isoformat()},
        "summary": {
            "total_departments": len(dept_rows),
            "active_team_members": active_members_total,
            "total_revenue": total_rev,
            "total_expenses": total_exp,
            "net_profit": net_profit,
            "tasks_assigned": org_t["assigned"],
            "tasks_completed": org_t["completed"],
            "tasks_pending": org_t["pending"] + org_t["in_progress"],
            "tasks_pending_approval": org_t["pending_approval"],
            "tasks_overdue": org_t["overdue"],
            "overall_task_completion_rate": _safe_rate(
                org_t["completed"], org_t["assigned"], org_t["carry_over_completed"]
            ),
        },
        "departments": dept_rows,
        "team_role_breakdown": team_role_breakdown,
    }


