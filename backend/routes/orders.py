"""
Orders (school payments, student payments) and Support Tracking Tickets.
"""
import os
import uuid
import asyncio
import httpx
import io
import csv
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, Query, BackgroundTasks
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ConfigDict

from .shared import db, get_current_user, ensure_resend_api_key, SENDER_EMAIL
from .notifications import send_whatsapp_notification

router = APIRouter()

# ── Routes ─────────────────────────────────────────────────────────────────────
@router.get("/support/tracking-tickets")
async def get_tracking_page_tickets(
    status: Optional[str] = None,
    limit: int = 100,
    user: dict = Depends(get_current_user)
):
    """Get support tickets created from tracking pages"""
    from .support import build_user_support_visibility_clause, has_full_support_access
    clauses: list = [{"source": "tracking_page"}]
    if not has_full_support_access(user):
        clauses.append(build_user_support_visibility_clause(user))
    if status:
        clauses.append({"status": status})
    query = clauses[0] if len(clauses) == 1 else {"$and": clauses}

    tickets = await db.support_tickets.find(query, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)
    return {"tickets": tickets, "total": len(tickets)}

# Update tracking page ticket (for admin)
@router.patch("/support/tracking-tickets/{ticket_id}")
async def update_tracking_ticket(ticket_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Update a tracking page support ticket"""
    ticket = await db.support_tickets.find_one({"id": ticket_id, "source": "tracking_page"})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    
    update_data = {"updated_at": datetime.now(timezone.utc).isoformat()}
    
    if "status" in data:
        update_data["status"] = data["status"]
        if data["status"] in ("resolved", "closed"):
            if not ticket.get("resolved_at"):
                update_data["resolved_at"] = datetime.now(timezone.utc).isoformat()
        elif data["status"] in ("new", "open", "in_progress"):
            update_data["resolved_at"] = None
    
    if "response" in data:
        responses = ticket.get("responses", [])
        responses.append({
            "text": data["response"],
            "by": user.get("name", user.get("email")),
            "date": datetime.now(timezone.utc).isoformat()
        })
        update_data["responses"] = responses
    
    if "assigned_to" in data:
        update_data["assigned_to"] = data["assigned_to"]
    
    await db.support_tickets.update_one({"id": ticket_id}, {"$set": update_data})
    
    updated_ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0})
    return {"success": True, "ticket": updated_ticket}

@router.post("/support/tracking-tickets/{ticket_id}/assign")
async def assign_tracking_ticket(ticket_id: str, data: dict, user: dict = Depends(get_current_user)):
    """Assign a tracking page support ticket to a user"""
    assigned_to = data.get("assigned_to")
    deadline = data.get("deadline")
    
    ticket = await db.support_tickets.find_one({"id": ticket_id, "source": "tracking_page"}, {"_id": 0})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    
    # Handle unassign case
    if not assigned_to or assigned_to == "":
        await db.support_tickets.update_one(
            {"id": ticket_id}, 
            {"$set": {"assigned_to": None, "deadline": None}}
        )
        return {"message": "Ticket unassigned"}
    
    # Get the user being assigned
    from .support import _resolve_assignee, send_assignment_notifications
    assignee = await _resolve_assignee(assigned_to)
    
    assignee_name = assignee.get("name", "Team Member") if assignee else "Unknown"
    
    # Update the ticket with assignment
    update_data = {
        "assigned_to": assigned_to,
        "assigned_to_name": assignee_name,
        "assigned_at": datetime.now(timezone.utc).isoformat(),
        "assigned_by": user.get("email", "admin"),
        "deadline": deadline,
        "status": "in_progress" if ticket.get("status") == "open" else ticket.get("status"),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.support_tickets.update_one({"id": ticket_id}, {"$set": update_data})

    # Fire WhatsApp + Email notifications to assignee
    notif_result = None
    try:
        notif_result = await send_assignment_notifications(
            ticket,
            assignee,
            assignee_name,
            ticket_id,
            deadline,
            assigned_by=user.get("name") or user.get("email"),
            include_inapp=True,
            assigned_by_id=str(user.get("id") or ""),
        )
    except Exception as e:
        print(f"[TrackingAssign] notification error: {e}")
    
    return {
        "message": "Ticket assigned successfully",
        "assigned_to": assignee_name,
        "notifications": notif_result or {},
    }

@router.delete("/support/tracking-tickets/{ticket_id}")
async def delete_tracking_ticket(ticket_id: str, user: dict = Depends(get_current_user)):
    """Delete a tracking page support ticket"""
    if user.get("role") not in ["admin", "super_admin"]:
        raise HTTPException(status_code=403, detail="Only admins can delete tickets")
    
    result = await db.support_tickets.delete_one({"id": ticket_id, "source": "tracking_page"})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Ticket not found")
    
    return {"message": "Ticket deleted successfully"}

# ========================
# ORDERS & PAYMENTS
# ========================

@router.get("/orders/school-payments")
async def get_school_payments(
    user: dict = Depends(get_current_user)
):
    """Get all school payments from converted/active schools with payment tranches"""
    payments = []
    
    # Get all schools with onboarding_data containing payment tranches.
    # Broadened to include renewal_meeting so extra-student tranches added
    # from the Renewal Convert modal are visible on the Orders page while
    # the renewal is still in progress (before the status flips to renewed).
    schools = await db.school_inquiries.find(
        {"status": {"$in": ["converted", "active", "renewed", "renewal_meeting"]}},
        {
            "_id": 0, "id": 1, "school_name": 1, "contact_name": 1,
            "accounts_reminders_enabled": 1, "created_at": 1,
            "onboarding_data.payment_tranches": 1,
            "onboarding_data.total_amount": 1,
            "onboarding_data.gst_type": 1,
            "payments": 1,
        }
    ).batch_size(500).to_list(length=None)
    
    for school in schools:
        onboarding_data = school.get("onboarding_data") or {}
        payment_tranches = onboarding_data.get("payment_tranches", [])
        school_payments = school.get("payments", [])
        
        # Create payment records from tranches
        for idx, tranche in enumerate(payment_tranches):
            # Check if there's already a payment record for this tranche
            existing_payment = next(
                (p for p in school_payments if p.get("tranche_index") == idx),
                None
            )
            
            amount = float(tranche.get("amount") or 0) if tranche.get("amount") else None
            if not amount and tranche.get("percentage"):
                total_amount = float(onboarding_data.get("total_amount") or 0)
                amount = total_amount * float(tranche.get("percentage") or 0) / 100
            
            school_gst_type = onboarding_data.get("gst_type", "")
            # Always fall back to school-level gst_type if the payment record has none
            gst_type = (existing_payment.get("gst_type") if existing_payment else None) or tranche.get("gst_type") or school_gst_type
            # Compute gst_amount from gst_type and tranche amount
            gst_amount = 0
            if gst_type in ("exclusive_18", "exclusive"):
                gst_amount = round(amount * 18 / 100, 2) if amount else 0  # add 18% on top of base amount
            elif gst_type in ("inclusive_18", "inclusive"):
                gst_amount = round(amount - amount / 1.18, 2) if amount else 0  # extract GST from inclusive total
            payment = {
                "id": existing_payment.get("id") if existing_payment else f"pay-{school.get('id')}-{idx}",
                "school_id": school.get("id"),
                "school_name": school.get("school_name", ""),
                "contact_name": school.get("contact_name", ""),
                "accounts_reminders_enabled": school.get("accounts_reminders_enabled", True),
                "tranche_index": idx,
                "tranche_info": f"Tranche {idx + 1}" + (f" ({tranche.get('percentage')}%)" if tranche.get("percentage") else ""),
                "amount": amount or 0,
                "due_date": tranche.get("date") or None,
                "status": existing_payment.get("status", tranche.get("status", "pending")) if existing_payment else tranche.get("status", "pending"),
                "gst_type": gst_type,
                "gst_amount": gst_amount,
                "payment_date": existing_payment.get("payment_date") if existing_payment else None,
                "transaction_id": existing_payment.get("transaction_id") if existing_payment else None,
                "invoice_url": existing_payment.get("invoice_url") if existing_payment else None,
                "receipt_url": existing_payment.get("receipt_url") if existing_payment else None,
                "notes": existing_payment.get("notes") if existing_payment else tranche.get("notes", ""),
                "admin_comment": (existing_payment.get("admin_comment") if existing_payment else "") or "",
                "admin_comment_updated_at": existing_payment.get("admin_comment_updated_at") if existing_payment else None,
                "admin_comment_updated_by": existing_payment.get("admin_comment_updated_by") if existing_payment else None,
                "paid_amount": existing_payment.get("paid_amount", 0) if existing_payment else 0,
                "created_at": existing_payment.get("created_at") if existing_payment else school.get("created_at"),
            }
            payments.append(payment)

    # Single batched invoice-status lookup to eliminate the N+1 frontend waterfall
    payment_ids = [p["id"] for p in payments if p.get("id")]
    if payment_ids:
        inv_docs = await db.invoices.find(
            {"payment_id": {"$in": payment_ids}},
            {"_id": 0, "payment_id": 1, "invoice_no": 1, "last_sent_at": 1},
        ).batch_size(500).to_list(len(payment_ids))
        inv_map = {inv["payment_id"]: inv for inv in inv_docs if inv.get("payment_id")}
        for p in payments:
            inv = inv_map.get(p["id"])
            if inv:
                p["invoice_saved"] = True
                p["invoice_no"] = inv.get("invoice_no")
                p["invoice_sent_at"] = inv.get("last_sent_at")
    
    return payments


@router.get("/orders/school-details/{school_id}")
async def get_school_details_for_orders(
    school_id: str,
    user: dict = Depends(get_current_user)
):
    """Get school details for the Orders page - no role-based filtering since user can see payments"""
    school = await db.school_inquiries.find_one({"id": school_id}, {"_id": 0})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    return school

@router.get("/orders/student-payments")
async def get_student_payments(
    user: dict = Depends(get_current_user)
):
    """Get all student payments (from converted students with payment details)"""
    payments = []
    
    # Parallel fetch with slim projections for instant response
    stu_proj = {
        "_id": 0, "id": 1, "name": 1, "parent_name": 1, "contact_name": 1, "phone": 1,
        "email": 1, "skill": 1, "age_group": 1, "onboarding_data": 1, "payments": 1,
        "conversion_amount": 1, "due_date": 1, "created_at": 1, "batch_name": 1,
        "learning_mode": 1, "selected_center": 1, "city": 1, "demo_date": 1,
        "converted_at": 1, "updated_at": 1
    }
    dp_proj = {
        "_id": 1, "id": 1, "student_id": 1, "student_name": 1, "student_phone": 1,
        "student_email": 1, "batch_name": 1, "amount": 1, "status": 1, "paid_at": 1,
        "created_at": 1, "transaction_id": 1, "cf_payment_id": 1, "cf_order_id": 1,
        "payment_method": 1, "payment_from": 1
    }
    students, direct_payments = await asyncio.gather(
        db.student_inquiries.find(
            {"status": {"$in": ["converted", "active", "enrolled"]}},
            stu_proj
        ).to_list(length=None),
        db.student_payments.find({}, dp_proj).to_list(length=None),
    )
    
    for student in students:
        onboarding_data = student.get("onboarding_data") or {}
        student_payments = student.get("payments", [])
        
        # Create payment record from student conversion data
        amount = onboarding_data.get("amount") or onboarding_data.get("total_amount") or student.get("conversion_amount") or 0
        if amount:
            try:
                amount = float(amount)
            except Exception:
                amount = 0
        
        existing_payment = student_payments[0] if student_payments else None
        
        payment = {
            "id": existing_payment.get("id") if existing_payment else f"stu-{student.get('id')}",
            "student_id": student.get("id"),
            "student_name": student.get("name", ""),
            "parent_name": student.get("parent_name", student.get("contact_name", "")),
            "phone": student.get("phone", ""),
            "email": student.get("email", ""),
            "description": f"{student.get('skill', '')} - {student.get('age_group', '')}".strip(' -'),
            "amount": amount,
            "due_date": onboarding_data.get("due_date") or student.get("due_date"),
            "status": existing_payment.get("status", "pending") if existing_payment else "pending",
            "payment_date": existing_payment.get("payment_date") if existing_payment else None,
            "transaction_id": existing_payment.get("transaction_id") if existing_payment else None,
            "invoice_url": (existing_payment.get("invoice_url") if existing_payment else None) or onboarding_data.get("invoice_url"),
            "receipt_url": (existing_payment.get("receipt_url") if existing_payment else None) or onboarding_data.get("receipt_url"),
            "payment_link": existing_payment.get("payment_link") if existing_payment else onboarding_data.get("payment_link"),
            "notes": existing_payment.get("notes") if existing_payment else "",
            "paid_amount": existing_payment.get("paid_amount", 0) if existing_payment else 0,
            "created_at": student.get("created_at"),
            # Payment source fields
            "payment_from": existing_payment.get("payment_from", "individual") if existing_payment else "individual",
            "payment_mode": existing_payment.get("payment_mode") if existing_payment else onboarding_data.get("payment_mode"),
            "gst_type": (existing_payment.get("gst_type") if existing_payment else None) or onboarding_data.get("gst_type"),
            "gst_amount": (existing_payment.get("gst_amount") if existing_payment else None) or onboarding_data.get("gst_amount"),
            "batch_name": student.get("batch_name", ""),
            # Additional conversion details
            "conversion_details": {
                "skill": student.get("skill", ""),
                "age_group": student.get("age_group", ""),
                "learning_mode": student.get("learning_mode", ""),
                "center": student.get("selected_center", ""),
                "city": student.get("city", ""),
                "demo_date": student.get("demo_date"),
                "converted_at": student.get("converted_at", student.get("updated_at")),
            }
        }
        payments.append(payment)
    
    # Process payments from dedicated student_payments collection (Cashfree payments)
    direct_payment_student_ids = set()
    
    for dp in direct_payments:
        dp_id = dp.get("id", str(dp.get("_id", "")))
        student_id = dp.get("student_id")
        direct_payment_student_ids.add(student_id)
        
        # Format for display
        formatted_payment = {
            "id": dp_id,
            "student_id": student_id,
            "student_name": dp.get("student_name", ""),
            "phone": dp.get("student_phone", ""),
            "email": dp.get("student_email", ""),
            "description": f"{dp.get('batch_name', 'Batch')} - Paid via Cashfree",
            "amount": dp.get("amount", 0),
            "status": "paid" if dp.get("status") == "PAID" else dp.get("status", "pending"),
            "payment_date": dp.get("paid_at") or dp.get("created_at"),
            "transaction_id": dp.get("transaction_id") or dp.get("cf_payment_id"),
            "payment_method": dp.get("payment_method", "Cashfree"),
            "order_id": dp_id,
            "cf_order_id": dp.get("cf_order_id"),
            "notes": f"Online payment via Cashfree" if dp.get("status") == "PAID" else "",
            "created_at": dp.get("created_at"),
            # Payment source fields
            "payment_from": dp.get("payment_from", "individual"),
            "payment_mode": "online",
            "batch_name": dp.get("batch_name", ""),
            "conversion_details": {
                "skill": dp.get("skill", ""),
                "batch_name": dp.get("batch_name", ""),
                "batch_id": dp.get("batch_id", ""),
            }
        }
        dp.pop("_id", None)
        payments.append(formatted_payment)
    
    # Filter out students that already have direct payments to avoid duplicates
    payments = [p for p in payments if p.get("student_id") not in direct_payment_student_ids or p.get("payment_method")]
    
    return payments

@router.patch("/orders/{payment_id}")
async def update_payment(
    payment_id: str,
    data: dict,
    user: dict = Depends(get_current_user)
):
    """Update a payment status, add invoice/receipt"""
    # Determine payment type from ID prefix or request data
    payment_type = data.get("type", "school")
    if payment_id.startswith("stu-"):
        payment_type = "student"
    
    if payment_type == "school":
        # Payment ID format: pay-{school_id}-{tranche_index}
        parts = payment_id.split("-")
        if len(parts) >= 3:
            school_id = "-".join(parts[1:-1])
            tranche_index = int(parts[-1])
        else:
            raise HTTPException(status_code=400, detail="Invalid payment ID format")
        
        school = await db.school_inquiries.find_one({"id": school_id})
        if not school:
            raise HTTPException(status_code=404, detail="School not found")
        
        # Update the payment record
        payments = school.get("payments", [])
        existing_idx = next(
            (i for i, p in enumerate(payments) if p.get("tranche_index") == tranche_index),
            None
        )
        
        # Preserve existing invoice/receipt URLs if incoming is empty (prevents accidental overwrites)
        existing_payment_rec = payments[existing_idx] if existing_idx is not None else {}
        incoming_invoice_url = data.get("invoice_url")
        incoming_receipt_url = data.get("receipt_url")
        # Only overwrite with empty if `clear_invoice`/`clear_receipt` flag is set by the frontend
        if not incoming_invoice_url and not data.get("clear_invoice") and existing_payment_rec.get("invoice_url"):
            incoming_invoice_url = existing_payment_rec.get("invoice_url")
        if not incoming_receipt_url and not data.get("clear_receipt") and existing_payment_rec.get("receipt_url"):
            incoming_receipt_url = existing_payment_rec.get("receipt_url")
        # Preserve existing gst_type if incoming is empty (fall back to onboarding_data as last resort)
        incoming_gst_type = data.get("gst_type")
        if not incoming_gst_type:
            incoming_gst_type = existing_payment_rec.get("gst_type") or school.get("onboarding_data", {}).get("gst_type", "")

        payment_record = {
            "id": payment_id,
            "tranche_index": tranche_index,
            "status": data.get("status", "pending"),
            "payment_date": data.get("payment_date"),
            "transaction_id": data.get("transaction_id"),
            "invoice_url": incoming_invoice_url,
            "receipt_url": incoming_receipt_url,
            "gst_type": incoming_gst_type,
            "payment_link": data.get("payment_link"),
            "notes": data.get("notes", ""),
            "paid_amount": data.get("paid_amount", 0),
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": user.get("name", user.get("email", "Admin")),
        }
        
        if existing_idx is not None:
            payment_record["created_at"] = payments[existing_idx].get("created_at", datetime.now(timezone.utc).isoformat())
            payments[existing_idx] = payment_record
        else:
            payment_record["created_at"] = datetime.now(timezone.utc).isoformat()
            payments.append(payment_record)
        
        # Send invoice email if new invoice is uploaded
        if data.get("invoice_url") and (existing_idx is None or not payments[existing_idx].get("invoice_url") if existing_idx is not None else True):
            # Get school contacts - specifically accounts team
            onboarding_data = school.get("onboarding_data") or {}
            school_contacts = onboarding_data.get("school_contacts", [])
            accounts_contacts = [c for c in school_contacts if c.get("role") == "accounts"]
            
            # If no accounts contact, use all contacts
            recipient_contacts = accounts_contacts if accounts_contacts else school_contacts
            
            # Also add main school email
            recipient_emails = []
            if school.get("email"):
                recipient_emails.append(school.get("email"))
            for c in recipient_contacts:
                if c.get("email") and c.get("email") not in recipient_emails:
                    recipient_emails.append(c.get("email"))
            
            if recipient_emails:
                try:
                    mou_url = onboarding_data.get("mou_url", "")
                    school_name = school.get("school_name", "")
                    total_amount = onboarding_data.get("total_amount", 0)
                    
                    # Get tranche info
                    payment_tranches = onboarding_data.get("payment_tranches", [])
                    tranche_info = payment_tranches[tranche_index] if tranche_index < len(payment_tranches) else {}
                    tranche_amount = tranche_info.get("amount", 0)
                    
                    invoice_email_html = f"""
                    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 650px; margin: 0 auto; background: #ffffff;">
                        <!-- Header with Logo -->
                        <div style="background: linear-gradient(135deg, #1E3A5F 0%, #2d5a8f 100%); padding: 30px; text-align: center;">
                            <img src="https://customer-assets.emergentagent.com/job_oll-skill-edu/artifacts/wzn0gh6k_OLL-horizontal-logo-white.png" alt="OLL Logo" style="height: 50px; margin-bottom: 15px;">
                            <h1 style="color: white; margin: 0; font-size: 24px; font-weight: 600;">Invoice for Payment</h1>
                        </div>
                        
                        <!-- Main Content -->
                        <div style="padding: 30px; background: #f8fafc;">
                            <p style="color: #374151; font-size: 16px; line-height: 1.6; margin-bottom: 20px;">
                                Dear {school.get('contact_name', 'Team')},
                            </p>
                            
                            <p style="color: #374151; font-size: 16px; line-height: 1.6; margin-bottom: 25px;">
                                Please find attached the invoice for <strong>{school_name}</strong>. We kindly request you to process the payment at your earliest convenience.
                            </p>
                            
                            <!-- Payment Details Box -->
                            <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; padding: 25px; margin-bottom: 25px;">
                                <h3 style="color: #1E3A5F; font-size: 18px; margin: 0 0 15px 0; border-bottom: 2px solid #1E3A5F; padding-bottom: 10px;">Payment Details</h3>
                                <table style="width: 100%; font-size: 14px;">
                                    <tr>
                                        <td style="padding: 8px 0; color: #6b7280;">School Name:</td>
                                        <td style="padding: 8px 0; color: #111827; font-weight: 600; text-align: right;">{school_name}</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 8px 0; color: #6b7280;">Payment For:</td>
                                        <td style="padding: 8px 0; color: #111827; font-weight: 600; text-align: right;">Tranche {tranche_index + 1}</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 8px 0; color: #6b7280;">Amount Due:</td>
                                        <td style="padding: 8px 0; color: #059669; font-weight: 700; font-size: 18px; text-align: right;">₹{float(tranche_amount):,.2f}</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 8px 0; color: #6b7280;">Total Contract Value:</td>
                                        <td style="padding: 8px 0; color: #111827; text-align: right;">₹{float(total_amount):,.2f}</td>
                                    </tr>
                                </table>
                            </div>
                            
                            <!-- Action Buttons -->
                            <div style="text-align: center; margin-bottom: 25px;">
                                <a href="{data.get('invoice_url')}" style="display: inline-block; background: linear-gradient(135deg, #059669 0%, #10b981 100%); color: white; padding: 14px 30px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px; margin: 5px;">
                                    📄 Download Invoice
                                </a>
                                {"<a href='" + mou_url + "' style='display: inline-block; background: linear-gradient(135deg, #1E3A5F 0%, #2d5a8f 100%); color: white; padding: 14px 30px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px; margin: 5px;'>📋 Download MOU</a>" if mou_url else ""}
                            </div>
                            
                            <!-- Bank Details Box -->
                            <div style="background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%); border: 1px solid #f59e0b; border-radius: 12px; padding: 25px; margin-bottom: 25px;">
                                <h3 style="color: #92400e; font-size: 16px; margin: 0 0 15px 0; display: flex; align-items: center;">
                                    🏦 Bank Transfer Details
                                </h3>
                                <table style="width: 100%; font-size: 14px;">
                                    <tr>
                                        <td style="padding: 6px 0; color: #78350f; width: 40%;">Account Name:</td>
                                        <td style="padding: 6px 0; color: #451a03; font-weight: 600;">Clonefutura Live Solutions Pvt Ltd</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 6px 0; color: #78350f;">Account No:</td>
                                        <td style="padding: 6px 0; color: #451a03; font-weight: 600;">50200063789133</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 6px 0; color: #78350f;">IFSC Code:</td>
                                        <td style="padding: 6px 0; color: #451a03; font-weight: 600;">HDFC0000240</td>
                                    </tr>
                                    <tr>
                                        <td style="padding: 6px 0; color: #78350f;">Bank:</td>
                                        <td style="padding: 6px 0; color: #451a03; font-weight: 600;">HDFC Bank - Sandoz House Worli</td>
                                    </tr>
                                </table>
                            </div>
                            
                            <!-- Company Details -->
                            <div style="background: white; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; margin-bottom: 25px;">
                                <h4 style="color: #374151; font-size: 14px; margin: 0 0 12px 0;">Company Details</h4>
                                <p style="color: #6b7280; font-size: 13px; margin: 0; line-height: 1.6;">
                                    <strong style="color: #1E3A5F;">Clonefutura Live Solutions Pvt Ltd.</strong><br>
                                    103 1st floor - Kshitij building, Veera Desai Rd,<br>
                                    Dattaguru Nagar, Azad Nagar, Andheri West,<br>
                                    Mumbai, Maharashtra 400053<br><br>
                                    <strong>GST No:</strong> 27AAKCC1113B1ZC<br>
                                    <strong>PAN:</strong> AAKCC1113B<br>
                                    <strong>Phone:</strong> +91 9699188188
                                </p>
                            </div>
                            
                            <p style="color: #6b7280; font-size: 14px; line-height: 1.6; margin-bottom: 0;">
                                If you have any questions regarding this invoice, please don't hesitate to contact us at <a href="mailto:accounts@oll.co" style="color: #1E3A5F;">accounts@oll.co</a> or call +91 9699188188.
                            </p>
                        </div>
                        
                        <!-- Footer -->
                        <div style="background: #1E3A5F; color: white; padding: 20px; text-align: center; font-size: 12px;">
                            <p style="margin: 0 0 5px 0;">OLL</p>
                            <p style="margin: 0; opacity: 0.7;">accounts@oll.co | +91 9920188188</p>
                        </div>
                    </div>
                    """
                    
                    for email in recipient_emails:
                        try:
                            email_params = {
                                "from": "OLL Accounts <accounts@oll.co>",
                                "to": [email],
                                "subject": f"Invoice for {school_name} - Tranche {tranche_index + 1}",
                                "html": invoice_email_html
                            }
                            await asyncio.to_thread(resend.Emails.send, email_params)  # noqa: F821
                            print(f"Invoice email sent to {email}")
                        except Exception as email_err:
                            print(f"Failed to send invoice email to {email}: {email_err}")
                except Exception as e:
                    print(f"Invoice email error: {e}")
        
        # Update onboarding workflow if payment is marked as paid
        update_fields = {"payments": payments, "updated_at": datetime.now(timezone.utc).isoformat()}
        
        if data.get("status") == "paid":
            # Check if all tranches are paid
            onboarding_data = school.get("onboarding_data") or {}
            payment_tranches = onboarding_data.get("payment_tranches", [])
            all_paid = all(
                any(p.get("tranche_index") == i and p.get("status") == "paid" for p in payments)
                for i in range(len(payment_tranches))
            ) if payment_tranches else True
            
            # Update onboarding workflow step
            workflow = school.get("onboarding_workflow", {})
            steps = workflow.get("steps", {})
            payment_step = steps.get("payment_collection", {})
            
            # Update payment step data
            payment_step["data"] = payment_step.get("data", {})
            payment_step["data"]["amount"] = data.get("amount") or payment_step["data"].get("amount")
            payment_step["data"]["payment_date"] = data.get("payment_date")
            payment_step["data"]["transaction_id"] = data.get("transaction_id")
            payment_step["data"]["receipt_url"] = data.get("receipt_url")
            payment_step["data"]["invoice_url"] = data.get("invoice_url")
            payment_step["data"]["payment_mode"] = "bank_transfer"  # Default
            
            # If all tranches paid, mark step as complete
            if all_paid and not payment_step.get("completed"):
                payment_step["completed"] = True
                payment_step["completed_date"] = datetime.now(timezone.utc).isoformat()
                
                # Update current step
                step_order = ["payment_collection", "kit_delivery", "distribution_checking", 
                              "technical_check", "teacher_training", "calendar_making", 
                              "timetable_finalization", "mou_signing", "school_confirmation"]
                for sk in step_order:
                    if not steps.get(sk, {}).get("completed", False):
                        workflow["current_step"] = sk
                        break
                
                # Add to timeline
                timeline = workflow.get("timeline", [])
                timeline.append({
                    "action": "Payment Collection - Completed",
                    "date": datetime.now(timezone.utc).isoformat(),
                    "by": user.get("name", user.get("email", "Admin")),
                    "step": "payment_collection"
                })
                workflow["timeline"] = timeline
            
            steps["payment_collection"] = payment_step
            workflow["steps"] = steps
            update_fields["onboarding_workflow"] = workflow
        
        await db.school_inquiries.update_one(
            {"id": school_id},
            {"$set": update_fields}
        )
        
        return {"success": True, "payment_id": payment_id, "status": data.get("status")}
    
    else:
        # Student payment - ID format: stu-{student_id}
        student_id = payment_id.replace("stu-", "")
        
        # Find the student
        student = await db.student_inquiries.find_one({"id": student_id})
        if not student:
            raise HTTPException(status_code=404, detail="Student not found")
        
        # Get or initialize payments array
        payments = student.get("payments", [])
        
        # Find existing payment or create new one
        existing_idx = next(
            (i for i, p in enumerate(payments) if p.get("id") == payment_id),
            None
        )
        
        # Preserve existing invoice/receipt URLs for student payments too
        existing_student_payment = payments[existing_idx] if existing_idx is not None else {}
        incoming_invoice_url = data.get("invoice_url")
        incoming_receipt_url = data.get("receipt_url")
        if not incoming_invoice_url and not data.get("clear_invoice") and existing_student_payment.get("invoice_url"):
            incoming_invoice_url = existing_student_payment.get("invoice_url")
        if not incoming_receipt_url and not data.get("clear_receipt") and existing_student_payment.get("receipt_url"):
            incoming_receipt_url = existing_student_payment.get("receipt_url")

        # Preserve gst_type if incoming is empty
        incoming_gst_type = data.get("gst_type")
        if not incoming_gst_type:
            incoming_gst_type = existing_student_payment.get("gst_type") or student.get("onboarding_data", {}).get("gst_type", "")

        payment_record = {
            "id": payment_id,
            "status": data.get("status", "pending"),
            "payment_date": data.get("payment_date"),
            "transaction_id": data.get("transaction_id"),
            "invoice_url": incoming_invoice_url,
            "receipt_url": incoming_receipt_url,
            "gst_type": incoming_gst_type,
            "payment_link": data.get("payment_link"),
            "notes": data.get("notes", ""),
            "paid_amount": data.get("paid_amount", 0),
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": user.get("name", user.get("email", "Admin")),
        }
        
        if existing_idx is not None:
            payment_record["created_at"] = payments[existing_idx].get("created_at", datetime.now(timezone.utc).isoformat())
            payments[existing_idx] = payment_record
        else:
            payment_record["created_at"] = datetime.now(timezone.utc).isoformat()
            payments.append(payment_record)
        
        # Update student record
        await db.student_inquiries.update_one(
            {"id": student_id},
            {"$set": {
                "payments": payments,
                "updated_at": datetime.now(timezone.utc).isoformat()
            }}
        )
        
        return {"success": True, "payment_id": payment_id, "status": data.get("status")}


@router.delete("/orders/student-payments/{payment_id}")
async def delete_student_payment(
    payment_id: str,
    user: dict = Depends(get_current_user)
):
    """Delete a student payment record"""
    # Check if it's a direct payment from student_payments collection (Cashfree)
    if not payment_id.startswith("stu-"):
        # This is a Cashfree payment - delete from student_payments collection
        result = await db.student_payments.delete_one({"id": payment_id})
        if result.deleted_count == 0:
            # Try with _id as string fallback
            result = await db.student_payments.delete_one({"order_id": payment_id})
        
        if result.deleted_count == 0:
            raise HTTPException(status_code=404, detail="Payment record not found")
        
        return {"success": True, "message": "Payment record deleted successfully"}
    
    # It's a student inquiry payment - ID format: stu-{student_id}
    student_id = payment_id.replace("stu-", "")
    
    # Find the student
    student = await db.student_inquiries.find_one({"id": student_id})
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")
    
    # Get payments array
    payments = student.get("payments", [])
    
    # Find and remove the payment
    payment_idx = next(
        (i for i, p in enumerate(payments) if p.get("id") == payment_id),
        None
    )
    
    if payment_idx is not None:
        payments.pop(payment_idx)
        
        # Update student record
        await db.student_inquiries.update_one(
            {"id": student_id},
            {"$set": {
                "payments": payments,
                "updated_at": datetime.now(timezone.utc).isoformat()
            }}
        )
    
    return {"success": True, "message": "Payment record deleted successfully"}


@router.patch("/orders/school-payments/{payment_id}/comment")
async def update_school_payment_comment(
    payment_id: str,
    data: dict,
    user: dict = Depends(get_current_user),
):
    """Add or update the admin comment for a school payment tranche.

    The "school payments" rows in AdminOrders are computed from the school
    `onboarding_data.payment_tranches[]` and an optional `payments[]` array on
    the school document (where the payment record gets created on first edit).
    This endpoint upserts the matching record in `school_inquiries.payments[]`
    and writes the admin's free-text comment to `admin_comment` so admins can
    leave notes like "follow up after Diwali" or "split payment agreed via
    email — see thread #1234".
    """
    comment = (data or {}).get("comment", "")
    if not isinstance(comment, str):
        raise HTTPException(status_code=400, detail="`comment` must be a string.")
    comment = comment.strip()[:2000]  # safety cap

    # Payment IDs are formatted "sch-{school_id}-t{tranche_index}" or
    # "pay-{school_id}-{tranche_index}" depending on where they were created.
    # Both encode school_id + tranche_index in the suffix.
    school_id = None
    tranche_index = None
    if "-t" in payment_id:
        school_id = payment_id.split("-t")[0].replace("sch-", "").replace("pay-", "")
        try:
            tranche_index = int(payment_id.split("-t")[-1])
        except ValueError:
            tranche_index = None
    if school_id is None or tranche_index is None:
        # Last-segment fallback: pay-<schoolid>-<idx>
        parts = payment_id.split("-")
        if len(parts) >= 3 and parts[-1].isdigit():
            tranche_index = int(parts[-1])
            school_id = "-".join(parts[1:-1])
    if not school_id or tranche_index is None:
        raise HTTPException(status_code=400, detail=f"Could not parse payment id '{payment_id}'.")

    school = await db.school_inquiries.find_one({"id": school_id})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    payments = school.get("payments", []) or []
    now_iso = datetime.now(timezone.utc).isoformat()
    actor = user.get("email") or user.get("name") or "admin"

    # Find existing payment record by id OR by tranche_index
    idx = next(
        (i for i, p in enumerate(payments)
         if (p.get("id") == payment_id) or (p.get("tranche_index") == tranche_index)),
        None,
    )
    if idx is None:
        payments.append({
            "id": payment_id,
            "tranche_index": tranche_index,
            "admin_comment": comment,
            "admin_comment_updated_at": now_iso,
            "admin_comment_updated_by": actor,
        })
    else:
        payments[idx]["admin_comment"] = comment
        payments[idx]["admin_comment_updated_at"] = now_iso
        payments[idx]["admin_comment_updated_by"] = actor

    await db.school_inquiries.update_one(
        {"id": school_id},
        {"$set": {"payments": payments, "updated_at": now_iso}},
    )
    return {
        "success": True,
        "payment_id": payment_id,
        "admin_comment": comment,
        "admin_comment_updated_at": now_iso,
        "admin_comment_updated_by": actor,
    }


@router.delete("/orders/school-payments/{payment_id}")
async def delete_school_payment(
    payment_id: str,
    user: dict = Depends(get_current_user)
):
    """Delete a school payment record (tranche payment)"""
    # Parse school_id and tranche_index from payment_id
    # Format: sch-{school_id}-t{tranche_index}
    parts = payment_id.split("-t")
    if len(parts) != 2:
        raise HTTPException(status_code=400, detail="Invalid payment ID format")
    
    school_id = parts[0].replace("sch-", "")
    try:
        tranche_index = int(parts[1])
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid tranche index")
    
    # Find the school
    school = await db.school_inquiries.find_one({"id": school_id})
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    
    # Get payments array
    payments = school.get("payments", [])
    
    # Find and remove the payment
    payment_idx = next(
        (i for i, p in enumerate(payments) if p.get("id") == payment_id),
        None
    )
    
    if payment_idx is not None:
        payments.pop(payment_idx)
        
        # Update school record
        await db.school_inquiries.update_one(
            {"id": school_id},
            {"$set": {
                "payments": payments,
                "updated_at": datetime.now(timezone.utc).isoformat()
            }}
        )
    
    return {"success": True, "message": "Payment record deleted successfully"}


# ========================
# DATA CENTER - UNIFIED DATABASE
# ========================


# ── Summer Camp + Future Skills payment sub-tabs ─────────────────────────────
@router.get("/orders/summer-camp-payments")
async def get_summer_camp_payments(user: dict = Depends(get_current_user)):
    """Payment rows for the Orders → Student Payments → Summer Camp sub-tab."""
    payments = []
    sc_proj = {
        "_id": 1, "id": 1, "student_name": 1, "parent_name": 1, "phone": 1, "email": 1,
        "program": 1, "batch_week": 1, "mode": 1, "center_label": 1, "amount": 1,
        "payment_status": 1, "paid_at": 1, "updated_at": 1, "created_at": 1
    }
    sc_docs = await db.summer_camp_bookings.find({}, sc_proj).sort("created_at", -1).batch_size(2000).to_list(5000)
    for b in sc_docs:
        payments.append({
            "id": b.get("id", str(b.get("_id"))),
            "student_id": b.get("id"),
            "student_name": b.get("student_name") or b.get("parent_name") or "",
            "parent_name": b.get("parent_name", ""),
            "phone": b.get("phone", ""),
            "email": b.get("email", ""),
            "description": f"{b.get('program','Summer Camp')} · {b.get('batch_week','')} · {b.get('mode','')}".strip(' ·'),
            "batch_name": b.get("center_label") or b.get("batch_week", ""),
            "amount": float(b.get("amount") or 0),
            "paid_amount": float(b.get("amount") or 0) if b.get("payment_status") == "paid" else 0,
            "status": b.get("payment_status") or "pending",
            "payment_status": b.get("payment_status") or "pending",
            "payment_date": b.get("paid_at") or b.get("updated_at"),
            "created_at": b.get("created_at"),
            "source": "summer_camp",
        })
    total = sum(p["paid_amount"] for p in payments)
    return {"payments": payments, "total_paid": total, "count": len(payments)}


@router.get("/orders/future-skills-payments")
async def get_future_skills_payments(
    limit: Optional[int] = Query(None, ge=1, le=5000),
    skip: int = Query(0, ge=0),
    search: Optional[str] = Query(None),
    user: dict = Depends(get_current_user),
):
    """Payment rows for the Orders → Student Payments → Future Skills sub-tab."""
    payments = []
    fs_proj = {
        "_id": 1, "id": 1, "student_name": 1, "parent_name": 1, "parent_phone": 1,
        "phone": 1, "parent_email": 1, "email": 1, "program_key": 1, "batch_label": 1,
        "preferred_center": 1, "amount": 1, "amount_paid": 1, "payment_status": 1,
        "paid_at": 1, "refunded_at": 1, "refund_reason": 1,
        "updated_at": 1, "created_at": 1
    }
    fs_docs = await db.future_skills_subscriptions.find({}, fs_proj).sort("created_at", -1).batch_size(1000).to_list(5000)
    q = (search or "").strip().lower()
    for s in fs_docs:
        pay_status = (s.get("payment_status") or "pending").strip().lower()
        raw_amount = float(s.get("amount") or 0)
        raw_paid = s.get("amount_paid")
        if pay_status == "refunded":
            paid_amount = 0.0
        elif pay_status == "paid":
            paid_amount = float(raw_paid) if raw_paid is not None else raw_amount
        else:
            paid_amount = float(raw_paid) if raw_paid is not None and float(raw_paid) > 0 else 0.0
        row = {
            "id": s.get("id", str(s.get("_id"))),
            "student_id": s.get("id"),
            "student_name": s.get("student_name") or s.get("parent_name") or "",
            "parent_name": s.get("parent_name", ""),
            "phone": s.get("parent_phone") or s.get("phone", ""),
            "email": s.get("parent_email") or s.get("email", ""),
            "description": f"{s.get('program_key','future_skills')} · {s.get('batch_label','')} · {s.get('preferred_center','')}".strip(' ·'),
            "batch_name": s.get("batch_label") or "",
            "amount": raw_amount,
            "paid_amount": paid_amount,
            "status": pay_status,
            "payment_status": pay_status,
            "payment_date": s.get("paid_at") or s.get("updated_at"),
            "refunded_at": s.get("refunded_at"),
            "refund_reason": s.get("refund_reason"),
            "created_at": s.get("created_at"),
            "source": "future_skills",
        }
        if q and not any(
            q in str(row.get(k) or "").lower()
            for k in ("id", "student_name", "parent_name", "phone", "email", "description", "status")
        ):
            continue
        payments.append(row)
    total = sum(p["paid_amount"] for p in payments if p["payment_status"] != "refunded")
    total_count = len(payments)
    if skip or limit is not None:
        payments = payments[skip : (skip + limit) if limit is not None else None]
    return {"payments": payments, "total_paid": total, "count": total_count}
