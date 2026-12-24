"""
Shared WhatsApp notification helpers - used by all route modules.
"""
import asyncio
import html as _html
import os
import httpx
import resend

WHATSAPP_TEMPLATES = {
    # Student templates
    "student_demo_confirmed_online": "Online Student Demo Confirmation",
    "student_demo_confirmed_offline": "Offline Student Demo Confirmation",
    "student_reminder_1hr": "Reminder 1 hour prior Student Demo Confirmation",
    "student_reminder_30min_offline": "Reminder 30 min before Offline class",
    "student_reminder_10min_online": "Reminder 10 min before Online class",
    "student_not_joined": "Class started still not joined",
    "student_session_complete": "Student Session completion",
    
    # Educator templates
    "educator_demo_confirmed_online": "Online Teacher Demo Confirmation",
    "educator_demo_confirmed_offline": "Offline Teacher Demo Confirmation",
    "educator_reminder_1hr": "Reminder 1 hour prior Teacher Demo Confirmation",
    "educator_reminder_30min_offline": "Reminder 30 min Teacher before Offline class",
    "educator_reminder_10min_online": "Reminder 10 min Teacher before Online class",
    "educator_not_joined": "Class started still not joined educator",
    "educator_session_complete": "Educator Session completion",
    
    # Support ticket templates
    "ticket_assigned": "support_ticket_added",
    "support_ticket_added": "support_ticket_added",
    "support_overdue_48hours": "support_overdue_48hours",
    "support_overdue_48hours_admin": "support_overdue_48hours_admin",
    
    # New lead notifications
    "student_newlead_admin": "student_newlead_admin",
    "gp_newlead_admin": "gp_newlead_admin",
    
    # School CRM meeting reminders
    "school_meeting_reminder_24hours": "school_meeting_reminder_24hours",
    "school_meeting_reminder_2hours": "school_meeting_reminder_2hours",

    # Summer Camp follow-up (phone captured but didn't complete)
    "summercamp_followup": "summercamp lead",
    # Summer Camp payment-pending follow-up (filled details but didn't pay)
    "summercamp_payment_pending": "summercamppaymentpending",
    # Summer Camp payment-pending 2nd follow-up at 20 hours
    "summercamp_payment_pending_2": "summercamp payment pending followup 1",
    # Summer Camp payment-pending 3rd follow-up at 48 hours (2 days)
    "summercamp_payment_pending_3": "summer camp payment pending followup 2",
    # Phone-captured 2nd follow-up at 24 hours
    "summercamp_phone_captured_24h": "summer camp phone captured followup 1",
    # Closing follow-up at 7 days (both phone_captured AND lead who never paid)
    "summercamp_closing_7days": "summer camp registraitons closing followup",
    # Enrollment confirmation (sent immediately on cash payment OR Cashfree webhook PAID)
    "summercamp_enrolled": "summercamp enrolled",

    # Social Media Internship Readiness Program
    "social_media_intern_confirmation": "social_media_intern_confirmation",
    "social_media_intern_seat_reserved": "social_media_intern_seat_reserved",
    "social_media_intern_lead_followup": "social_media_intern_lead_followup",

    # Educator applicant demo reminders (day of HR demo)
    "educator_applicant_demo_reminder": "educator_applicant_demo_reminder",
    "educator_applicant_demo_reminder_hr": "educator_applicant_demo_reminder_hr",

    # Tasks module — dedicated AiSensy campaign for all task events (never fall back to support_ticket_added)
    "task_assigned": "New Task",
    "task_reassigned": "New Task",
    "task_due_date_updated": "New Task",

    # Future Skills — parent-facing trial funnel campaigns
    "fs_trial_booked_confirmation": "free trial booking confirmation",
    "fs_booking_tried":             "booking tried",
    "fs_trial_24h_reminder":        "24 hour reminder before trial",
    # Legacy key kept for backwards compat with the existing register-trial call
    "future_skills_trial_booked":   "free trial booking confirmation",
}

async def send_whatsapp_notification(
    phone: str,
    template_key: str,
    params: list = None,
    user_name: str = "User",
    media: dict = None,
) -> dict:
    """
    Send WhatsApp notification via AiSensy
    
    Args:
        phone: Phone number (10 digits, will add 91 prefix)
        template_key: Key from WHATSAPP_TEMPLATES dict
        params: List of template parameters
        user_name: User's name for the message
        media: Optional dict with {url, filename} for file attachments
    
    Returns:
        dict with success status and message
    """
    # Validate phone number first
    if not phone or str(phone).strip() in ['', 'None', 'null', 'undefined']:
        print(f"[WhatsApp] Skipped {template_key} - invalid phone: {phone}")
        return {"success": False, "message": "Invalid or missing phone number"}
    
    AISENSY_API_KEY = os.environ.get("AISENSY_API_KEY", "")
    
    if not AISENSY_API_KEY:
        print("[WhatsApp] Skipped - API key not configured")
        return {"success": False, "message": "API key not configured"}
    
    campaign_name = WHATSAPP_TEMPLATES.get(template_key)
    if not campaign_name:
        print(f"[WhatsApp] Unknown template key: {template_key}")
        return {"success": False, "message": f"Unknown template: {template_key}"}
    
    try:
        # Robust Indian phone normalization
        # Strip all non-digits, then ensure 91+10-digit format
        phone_number = ''.join(c for c in str(phone) if c.isdigit())
        if len(phone_number) == 10:
            phone_number = f"91{phone_number}"
        elif len(phone_number) == 11 and phone_number.startswith("0"):
            phone_number = f"91{phone_number[1:]}"
        elif len(phone_number) == 12 and phone_number.startswith("91"):
            pass  # already correct
        elif len(phone_number) == 13 and phone_number.startswith("091"):
            phone_number = phone_number[1:]  # drop leading 0
        else:
            # Fallback: prepend 91 if shorter than 12 digits
            if not phone_number.startswith("91"):
                phone_number = f"91{phone_number}"

        if len(phone_number) < 11:
            print(f"[WhatsApp] Skipped {template_key} - phone too short after normalisation: {phone}")
            return {"success": False, "message": "Phone number too short"}

        clean_params = [
            _clean_wa_param(p, fallback="-", max_len=500)
            for p in (params or [])
        ]

        payload = {
            "apiKey": AISENSY_API_KEY,
            "campaignName": campaign_name,
            "destination": phone_number,
            "userName": "Clone Futura Live Solutions Ltd",
            "templateParams": clean_params,
            "source": "OLL Platform",
            "media": media if media else {},
            "buttons": [],
            "carouselCards": [],
            "location": {},
            "attributes": {},
            "paramsFallbackValue": {
                "FirstName": user_name if user_name and user_name != "User" else "user"
            }
        }
        
        print(f"[WhatsApp] Sending {template_key} to {phone_number} - Campaign: {campaign_name}")

        async with httpx.AsyncClient() as http_client:
            response = await http_client.post(
                "https://backend.aisensy.com/campaign/t1/api/v2",
                json=payload,
                timeout=30.0
            )

            resp_body = {}
            try:
                resp_body = response.json()
            except Exception:
                resp_body = {"raw": response.text}

            # AiSensy returns HTTP 200 even for errors — must check body
            aisensy_success = (
                str(resp_body.get("success", "")).lower() == "true"
                or bool(resp_body.get("submitted_message_id"))
            )

            if aisensy_success:
                print(f"[WhatsApp] Queued [{template_key}] → {phone_number} | id={resp_body.get('submitted_message_id', '?')}")
                return {"success": True, "message": "Notification sent"}
            else:
                err = resp_body.get("message") or resp_body.get("error") or str(resp_body)
                print(f"[WhatsApp] AiSensy error [{template_key}] → {phone_number} | HTTP {response.status_code} | {err}")
                return {"success": False, "message": err}

    except Exception as e:
        print(f"[WhatsApp] Exception [{template_key}] → {str(e)}")
        return {"success": False, "message": str(e)}


async def send_demo_confirmation_notifications(inquiry: dict, educator: dict = None):
    """Send demo confirmation to student and assigned educator"""
    student_name = inquiry.get("name", "Student")
    student_phone = inquiry.get("phone")
    skill = inquiry.get("skill", "Demo").title()
    demo_date = inquiry.get("demo_date", "TBD")
    demo_time = inquiry.get("demo_time", "TBD")
    learning_mode = inquiry.get("learning_mode", "online")
    location = inquiry.get("selected_center_name") or inquiry.get("city") or "Online"
    
    is_online = learning_mode == "online"
    
    # Send to student
    if student_phone:
        template = "student_demo_confirmed_online" if is_online else "student_demo_confirmed_offline"
        await send_whatsapp_notification(
            phone=student_phone,
            template_key=template,
            params=[student_name, skill, demo_date, demo_time, location],
            user_name=student_name
        )
    
    # Send to educator
    if educator and educator.get("phone"):
        educator_name = educator.get("name", "Educator")
        template = "educator_demo_confirmed_online" if is_online else "educator_demo_confirmed_offline"
        await send_whatsapp_notification(
            phone=educator.get("phone"),
            template_key=template,
            params=[educator_name, student_name, skill, demo_date, demo_time],
            user_name=educator_name
        )


async def send_not_joined_notification(inquiry: dict, notify_type: str = "student"):
    """Send 'class started but not joined' notification"""
    student_name = inquiry.get("name", "Student")
    student_phone = inquiry.get("phone")
    skill = inquiry.get("skill", "Demo").title()
    
    if notify_type == "student" and student_phone:
        await send_whatsapp_notification(
            phone=student_phone,
            template_key="student_not_joined",
            params=[student_name, skill],
            user_name=student_name
        )
    elif notify_type == "educator":
        educator_id = inquiry.get("assigned_educator_id")
        if educator_id:
            educator = await db.educator_applications.find_one({"id": educator_id}, {"_id": 0})  # noqa: F821
            if educator and educator.get("phone"):
                await send_whatsapp_notification(
                    phone=educator.get("phone"),
                    template_key="educator_not_joined",
                    params=[educator.get("name", "Educator"), student_name, skill],
                    user_name=educator.get("name", "Educator")
                )


async def send_session_complete_notification(inquiry: dict, educator: dict = None):
    """Send session completion notifications with feedback form"""
    student_name = inquiry.get("name", "Student")
    student_phone = inquiry.get("phone")
    skill = inquiry.get("skill", "Demo").title()
    frontend_url = os.environ.get("FRONTEND_URL", os.environ.get("REACT_APP_BACKEND_URL", "https://oll.co").replace("/api", ""))
    feedback_url = f"{frontend_url}/feedback/{inquiry.get('id', '')}"
    
    # Send to student
    if student_phone:
        await send_whatsapp_notification(
            phone=student_phone,
            template_key="student_session_complete",
            params=[student_name, skill, feedback_url],
            user_name=student_name
        )
    
    # Send to educator
    if educator and educator.get("phone"):
        educator_name = educator.get("name", "Educator")
        await send_whatsapp_notification(
            phone=educator.get("phone"),
            template_key="educator_session_complete",
            params=[educator_name, student_name, skill],
            user_name=educator_name
        )


# ========================
# SUPPORT TICKET NOTIFICATIONS
# ========================

async def send_support_ticket_assignment_email(
    ticket: dict,
    assignee: dict,
    deadline: str = None,
    assigned_by: str = None,
) -> dict:
    """Send an assignment notification email via Resend when a query/ticket is assigned."""
    if not assignee:
        return {"sent": False, "message": "assignee not found"}

    assignee_email = (assignee.get("email") or "").strip()
    if not assignee_email or "@" not in assignee_email:
        return {"sent": False, "message": "assignee has no email on file"}

    from .shared import ensure_resend_api_key, SENDER_EMAIL

    resend_ready = await ensure_resend_api_key()
    if not resend_ready:
        return {"sent": False, "message": "Resend API key not configured"}

    assignee_name = assignee.get("name") or assignee.get("username") or "Team Member"
    raw_id = str(ticket.get("id") or "")
    ticket_no = str(ticket.get("ticket_number") or (raw_id[:8] if raw_id else "N/A")).upper()
    query_type = (
        ticket.get("query_type")
        or ticket.get("subject")
        or ticket.get("type")
        or "Support Request"
    )
    query_type_label = str(query_type).replace("_", " ").title()
    priority = str(ticket.get("priority") or "normal").upper()
    customer_name = (
        ticket.get("name")
        or ticket.get("contact_name")
        or ticket.get("school_name")
        or ticket.get("educator_name")
        or "Customer"
    )
    customer_phone = ticket.get("phone") or ticket.get("contact_phone") or ticket.get("educator_phone") or "N/A"
    customer_email = ticket.get("email") or ticket.get("contact_email") or ticket.get("educator_email") or ""
    details_raw = (
        ticket.get("message")
        or ticket.get("query_details")
        or ticket.get("query")
        or ticket.get("description")
        or ticket.get("details")
        or ""
    ).strip()
    details_preview = (details_raw[:600] + ("…" if len(details_raw) > 600 else "")) if details_raw else "No additional details provided."
    deadline_str = deadline or ticket.get("deadline") or "As soon as possible"
    assigned_by_str = assigned_by or ticket.get("assigned_by") or ""

    priority_colors = {
        "URGENT": ("#fee2e2", "#b91c1c"),
        "HIGH": ("#ffedd5", "#c2410c"),
        "MEDIUM": ("#fef3c7", "#a16207"),
        "NORMAL": ("#e0f2fe", "#0369a1"),
        "LOW": ("#f1f5f9", "#475569"),
    }
    p_bg, p_fg = priority_colors.get(priority, ("#e0f2fe", "#0369a1"))

    esc = _html.escape
    customer_contact_line = esc(str(customer_phone))
    if customer_email:
        customer_contact_line += f" · {esc(str(customer_email))}"

    assigned_by_row = (
        f'<p style="margin:6px 0;font-size:14px;color:#334155;"><strong>Assigned By:</strong> {esc(str(assigned_by_str))}</p>'
        if assigned_by_str
        else ""
    )

    subject = f"New Query Assigned — #{ticket_no} ({query_type_label}) [{priority}]"
    html_body = f"""<!DOCTYPE html>
<html><body style="font-family:'Segoe UI',Arial,sans-serif;background:#f4f6f9;margin:0;padding:0;">
  <div style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(15,23,42,0.08);">
    <div style="background:linear-gradient(135deg,#1E3A5F,#2d5a8e);padding:22px 28px;color:#ffffff;">
      <p style="margin:0 0 4px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#93c5fd;font-weight:700;">OLL Support Center</p>
      <h2 style="margin:0;font-size:20px;">New Query Assigned to You — #{esc(ticket_no)}</h2>
    </div>
    <div style="padding:24px 28px;">
      <p style="margin:0 0 12px;color:#1e293b;font-size:15px;">Hi <strong>{esc(assignee_name)}</strong>,</p>
      <p style="margin:0 0 16px;color:#475569;font-size:14px;line-height:1.6;">
        A support query has been assigned to you. Please review the details below and take action before the deadline.
      </p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #1E3A5F;border-radius:8px;padding:16px 18px;margin:16px 0;">
        <p style="margin:6px 0;font-size:14px;color:#334155;">
          <strong>Ticket #:</strong> {esc(ticket_no)}
          &nbsp;&nbsp;<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:{p_bg};color:{p_fg};">{esc(priority)}</span>
        </p>
        <p style="margin:6px 0;font-size:14px;color:#334155;"><strong>Category:</strong> {esc(query_type_label)}</p>
        <p style="margin:6px 0;font-size:14px;color:#334155;"><strong>Customer:</strong> {esc(str(customer_name))} ({customer_contact_line})</p>
        <p style="margin:6px 0;font-size:14px;color:#334155;"><strong>Deadline:</strong> {esc(str(deadline_str))}</p>
        {assigned_by_row}
        <div style="margin-top:10px;padding-top:10px;border-top:1px solid #e2e8f0;">
          <p style="margin:0 0 4px;font-size:12px;font-weight:700;color:#64748b;text-transform:uppercase;">Query Details</p>
          <p style="margin:0;font-size:14px;color:#1e293b;line-height:1.6;white-space:pre-line;">{esc(details_preview)}</p>
        </div>
      </div>
      <div style="text-align:center;margin:22px 0 8px;">
        <a href="https://oll.co/admin/support"
           style="display:inline-block;background:#1E3A5F;color:#ffffff;text-decoration:none;padding:11px 24px;border-radius:8px;font-size:14px;font-weight:600;">
          Open Support Center
        </a>
      </div>
      <p style="margin:20px 0 0;color:#64748b;font-size:13px;">Best regards,<br><strong style="color:#1e293b;">OLL Team</strong></p>
    </div>
  </div>
</body></html>"""

    plain_body = (
        f"Hi {assignee_name},\n\n"
        f"A support query has been assigned to you:\n\n"
        f"Ticket #: {ticket_no}\n"
        f"Priority: {priority}\n"
        f"Category: {query_type_label}\n"
        f"Customer: {customer_name} ({customer_phone}{', ' + customer_email if customer_email else ''})\n"
        f"Deadline: {deadline_str}\n"
        + (f"Assigned By: {assigned_by_str}\n" if assigned_by_str else "")
        + f"\nDetails:\n{details_preview}\n\n"
        f"Open Support Center: https://oll.co/admin/support\n\n"
        f"Best regards,\nOLL Team"
    )

    try:
        email_params = {
            "from": SENDER_EMAIL,
            "to": [assignee_email],
            "subject": subject,
            "html": html_body,
            "text": plain_body,
        }
        await asyncio.to_thread(resend.Emails.send, email_params)
        print(f"[ASSIGN] Email sent to {assignee_email} for ticket #{ticket_no}")
        return {"sent": True, "message": "delivered"}
    except Exception as e:
        print(f"[ASSIGN] Email failed for {assignee_email}: {e}")
        return {"sent": False, "message": f"exception: {e}"}


def _clean_wa_param(value: str, fallback: str = "N/A", max_len: int = 220) -> str:
    """Sanitize a WhatsApp/AiSensy template parameter (no newlines, non-empty, bounded length)."""
    text = " ".join(str(value or "").split()).strip()
    if not text:
        return fallback
    if len(text) > max_len:
        return text[: max_len - 3].rstrip() + "..."
    return text


def _format_label(value: str) -> str:
    text = " ".join(str(value or "").split()).strip()
    if not text:
        return ""
    if "_" in text or text.islower():
        return text.replace("_", " ").title()
    return text


def build_support_ticket_whatsapp_params(ticket: dict, fallback_id: str = "") -> list:
    """
    Build the exact 5 template parameters for AiSensy's `support_ticket_added` template:
      {{1}} ID                 → ticket number / short ID
      {{2}} Priority           → HIGH / NORMAL / URGENT / LOW
      {{3}} User_type          → Student / Teacher / School / Customer
      {{4}} Ticket related to  → Query category / sub-category / subject
      {{5}} Details            → Query details + customer info
    """
    raw_id = str(ticket.get("id") or fallback_id or "")
    ticket_id = _clean_wa_param(
        str(ticket.get("ticket_number") or (raw_id[:8] if raw_id else "N/A")).upper(),
        fallback="N/A",
        max_len=40,
    )
    priority = _clean_wa_param(
        str(ticket.get("priority") or "normal").upper(),
        fallback="NORMAL",
        max_len=30,
    )

    raw_user_type = (
        ticket.get("inquiry_type")
        or ticket.get("user_type")
        or ("school" if ticket.get("school_name") else "customer")
    )
    user_type = _clean_wa_param(_format_label(raw_user_type), fallback="Customer", max_len=50)

    primary_topic = _format_label(
        ticket.get("query_type") or ticket.get("subject") or ticket.get("type") or ""
    )
    sub_topic = _format_label(ticket.get("related_to") or "")
    if primary_topic and sub_topic and sub_topic.lower() != primary_topic.lower():
        related_to = f"{primary_topic} - {sub_topic}"
    else:
        related_to = primary_topic or sub_topic or "Support Request"
    related_to = _clean_wa_param(related_to, fallback="Support Request", max_len=100)

    customer_name = (ticket.get("name") or ticket.get("contact_name") or "").strip()
    school_name = (ticket.get("school_name") or "").strip()
    customer_phone = (ticket.get("phone") or ticket.get("contact_phone") or "").strip()
    message_text = " ".join(
        str(ticket.get("message") or ticket.get("description") or ticket.get("query") or "").split()
    ).strip()

    who_parts = []
    if school_name and school_name.lower() != customer_name.lower():
        who_parts.append(school_name)
    if customer_name:
        who_parts.append(customer_name)
    who = " - ".join(who_parts) if who_parts else "Customer"
    if customer_phone:
        who = f"{who} ({customer_phone})"

    if message_text:
        details_raw = f"{message_text} | {who}"
    else:
        details_raw = who
    details = _clean_wa_param(details_raw, fallback="Support query assigned", max_len=220)

    return [ticket_id, priority, user_type, related_to, details]


async def send_support_ticket_notification(
    ticket: dict,
    assignee: dict,
    deadline: str = None,
    assigned_by: str = None,
) -> dict:
    """Send BOTH WhatsApp and Email notifications when a support ticket/query is assigned."""
    result = {
        "whatsapp": {"sent": False, "message": "not attempted"},
        "email": {"sent": False, "message": "not attempted"},
    }
    if not assignee:
        result["whatsapp"]["message"] = "assignee not found"
        result["email"]["message"] = "assignee not found"
        return result

    assignee_name = assignee.get("name", "Team Member")
    assignee_phone = assignee.get("phone")
    wa_params = build_support_ticket_whatsapp_params(ticket)

    # 1. WhatsApp notification (if phone on file)
    if assignee_phone and str(assignee_phone).strip() not in ("None", "", "null"):
        try:
            wa_res = await send_whatsapp_notification(
                phone=assignee_phone,
                template_key="support_ticket_added",
                params=wa_params,
                user_name=assignee_name,
            )
            result["whatsapp"] = {
                "sent": bool((wa_res or {}).get("success")),
                "message": (wa_res or {}).get("message", ""),
            }
        except Exception as e:
            result["whatsapp"] = {"sent": False, "message": f"exception: {e}"}
            print(f"[ASSIGN] Support ticket WhatsApp failed: {e}")
    else:
        result["whatsapp"]["message"] = "assignee has no phone number on file"
        print("Support ticket WhatsApp skipped - no assignee phone")

    # 2. Email notification via Resend (always attempted if email on file)
    result["email"] = await send_support_ticket_assignment_email(
        ticket=ticket,
        assignee=assignee,
        deadline=deadline,
        assigned_by=assigned_by,
    )
    return result


async def send_ticket_overdue_notification(ticket: dict, assignee: dict):
    """Send 48-hour overdue warning to the assigned team member"""
    if not assignee or not assignee.get("phone"):
        print("Overdue notification skipped - no assignee phone")
        return
    
    assignee_name = assignee.get("name", "Team Member")
    ticket_id = ticket.get("id", "N/A")[:8].upper()
    subject = ticket.get("subject", ticket.get("query_type", "Support Request"))
    
    # Template expects 3 params: [Name, TicketID, Subject]
    await send_whatsapp_notification(
        phone=assignee.get("phone"),
        template_key="support_overdue_48hours",
        params=[assignee_name, ticket_id, subject],
        user_name=assignee_name
    )


async def send_ticket_overdue_admin_notification(ticket: dict, admin_phones: list):
    """Send 48-hour overdue warning to admin team - 4 params"""
    ticket_id = ticket.get("id", "N/A")[:8].upper()
    subject = ticket.get("subject", ticket.get("query_type", "Support Request"))
    customer_name = ticket.get("school_name", ticket.get("contact_name", ticket.get("name", "Customer")))
    assigned_to = ticket.get("assigned_to_name", "Unassigned")
    
    # Template expects 4 params: [TicketID, Subject, CustomerName, AssignedTo]
    for phone in admin_phones:
        if phone:
            await send_whatsapp_notification(
                phone=phone,
                template_key="support_overdue_48hours_admin",
                params=[ticket_id, subject, customer_name, assigned_to],
                user_name="Admin"
            )


# ========================
# NEW LEAD NOTIFICATIONS
# ========================

async def send_student_newlead_notification(inquiry: dict, sales_team_phones: list):
    """Send notification to B2C sales team when a new student lead is created - 7 params"""
    student_name = inquiry.get("name", "Student")
    phone = inquiry.get("phone", "N/A")
    skill = inquiry.get("skill", "Not specified")
    city = inquiry.get("city", "Not specified")
    source = inquiry.get("source", "website")
    learning_mode = inquiry.get("learning_mode", "online")
    created_at = inquiry.get("created_at", "")[:10] if inquiry.get("created_at") else "Today"
    
    # Template expects 7 params: [Name, Phone, Skill, City, Source, LearningMode, Date]
    for sales_phone in sales_team_phones:
        if sales_phone:
            await send_whatsapp_notification(
                phone=sales_phone,
                template_key="student_newlead_admin",
                params=[student_name, phone, skill, city, source, learning_mode, created_at],
                user_name="Sales Team"
            )


async def send_gp_newlead_notification(gp_data: dict, gp_manager_phones: list):
    """Send notification to GP manager when a new growth partner applies"""
    gp_name = gp_data.get("name", "Growth Partner")
    phone = gp_data.get("phone", "N/A")
    city = gp_data.get("city", "Not specified")
    partnership_type = gp_data.get("partnership_type", "Not specified")
    
    for manager_phone in gp_manager_phones:
        if manager_phone:
            await send_whatsapp_notification(
                phone=manager_phone,
                template_key="gp_newlead_admin",
                params=[gp_name, phone, city, partnership_type],
                user_name="GP Manager"
            )

