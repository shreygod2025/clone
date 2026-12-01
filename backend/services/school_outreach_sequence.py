"""
Automated School New Lead Outreach Sequence (AWS SES + MongoDB).

Implements the 8-step outreach sequence for new school leads:
  Step 1 | Day 0     | Email 1     – Robotics without Timetable, Teacher & Fee Pressure (Pain-point hook)
  Step 2 | Day 3     | Follow-up 1 – Gentle Nudge (Reminder)
  Step 3 | Day 5     | Email 2     – Yesterday's ICT in the Age of AI (Challenge status quo)
  Step 4 | Day 9     | Follow-up 2 – What Makes It Different? (Value)
  Step 5 | Day 12    | Email 3     – Your ICT Textbook Can Teach AI & Robotics Too (Curiosity)
  Step 6 | Day 16    | Follow-up 3 – Direct Follow-up (Get a response)
  Step 7 | Day 19    | Email 4     – Replace Your Traditional ICT Textbook (Strong sales pitch)
  Step 8 | Day 23    | Follow-up 4 – Last Message (Close the loop)

Environment variables used when connecting to AWS SES:
  - AWS_REGION                 (default: ap-south-1)
  - AWS_ACCESS_KEY_ID          (optional inside AWS Lambda when using an IAM execution role)
  - AWS_SECRET_ACCESS_KEY      (optional inside AWS Lambda when using an IAM execution role)
  - AWS_SES_SENDER_EMAIL       (e.g. "Team OLL <outreach@oll.co>")
  - AWS_SES_REPLY_TO           (optional, e.g. "schools@oll.co")
  - AWS_SES_CONFIGURATION_SET  (optional, for SES bounce/open/click event tracking)
  - AWS_SES_DRY_RUN            ("true" to simulate sending without calling SES)
"""
from __future__ import annotations

import asyncio
import html
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

# ── AWS SES Configuration (from .env / Lambda Environment) ─────────────
AWS_REGION = os.getenv("AWS_REGION", "ap-south-1")
AWS_SES_SENDER_EMAIL = os.getenv("AWS_SES_SENDER_EMAIL", "Team OLL <outreach@oll.co>")
AWS_SES_REPLY_TO = os.getenv("AWS_SES_REPLY_TO", "")
AWS_SES_CONFIGURATION_SET = os.getenv("AWS_SES_CONFIGURATION_SET", "")

# Only leads in these statuses receive automated outreach
ELIGIBLE_LEAD_STATUSES = {"new", "contacted", "unassigned", ""}

# ── 8-Step Recommended Outreach Sequence ───────────────────────────────
OUTREACH_SEQUENCE: List[Dict[str, Any]] = [
    {
        "step": 1,
        "day_offset": 0,
        "key": "email_1",
        "purpose": "Pain-point hook",
        "subject": "Robotics without Timetable, Teacher & Fee Pressure",
        "body": """Dear Leader,

Want to introduce Robotics to your students, but don't want to add another period to the timetable, hire a new teacher or ask parents to pay extra?

What if your students could learn ICT, Coding, AI and Robotics through one integrated program instead of managing them as separate subjects?

OLL's Future Skills Program (Grades 1–8) brings all four together under one structured, grade-wise learning journey.

One program brings:
- Interactive hardcopy books
- Virtual labs for practical projects
- Free Robotic kits for the School
- LMS with learning resources and a structured curriculum

We help schools introduce future skills without the complexity of managing multiple programs.
We'd love to show you what this could look like at your school.

Can we send across a sample book set for your review?

Regards,
Team OLL

About OLL - Creating Next Gen Leaders
OLL has been featured on Shark Tank India and Kaun Banega Crorepati (KBC) and currently delivers skill-based learning to 1.55 lakh+ students across 400+ schools in India.""",
    },
    {
        "step": 2,
        "day_offset": 3,
        "key": "followup_1",
        "purpose": "Reminder",
        "subject": "Gentle reminder - Please reply on the earlier message",
        "body": """Dear [Principal Name],

Just following up on my previous email regarding OLL's Future Skills Program.

We help schools upgrade their existing Computer Education curriculum by integrating ICT, Coding, AI and Robotics into one structured program — without necessarily adding another period to the timetable.

Would it be alright if I sent across a sample book set for your review?

Regards,
Team OLL""",
    },
    {
        "step": 3,
        "day_offset": 5,
        "key": "email_2",
        "purpose": "Challenge status quo",
        "subject": "Are students still learning yesterday's MS Office in the age of Ai & Robotics ?",
        "body": """Dear Leader,

The world has moved to AI, Robotics and Coding. Has your school's ICT curriculum moved with it?

Computer Education today needs to go beyond traditional computer fundamentals and prepare students for the technologies shaping their future.

OLL's Future Skills Program for Grades 1–8 integrates:
- ICT & Digital Literacy
- Coding & Computational Thinking
- Artificial Intelligence
- Robotics

One program brings:
- Interactive hardcopy books
- Virtual labs for practical projects
- Free Robotic kits for the School
- LMS with learning resources and a structured curriculum

It's time to evolve Computer Education.
Can we send across a sample book set for your review?

Regards,
Team OLL

About OLL – Creating Next Gen Leaders
OLL has been featured on Shark Tank India and Kaun Banega Crorepati (KBC) and currently delivers skill-based learning to 1.55 lakh+ students across 400+ schools in India.""",
    },
    {
        "step": 4,
        "day_offset": 9,
        "key": "followup_2",
        "purpose": "Value",
        "subject": "Important, Followup on the earlier message",
        "body": """Dear [Principal Name],

I wanted to follow up and share what makes our Future Skills Program different from a traditional ICT curriculum.

Students go beyond computer fundamentals to explore Coding, AI and hands-on Robotics, through a structured, grade-wise learning journey.

The idea is simple: upgrade what students learn without complicating your school's timetable.

Happy to share a sample book set if this is something you're exploring for the upcoming academic year.

Can we send across a sample book set for your review?

Regards,
Team OLL""",
    },
    {
        "step": 5,
        "day_offset": 12,
        "key": "email_3",
        "purpose": "Curiosity",
        "subject": "Your ICT textbook can teach AI & Robotics too. No extra subject, teacher or fee",
        "body": """Dear Leader,

What if your existing Computer Education period could teach students ICT, Coding, AI and Robotics all through one program?

With OLL's Future Skills Program, schools can upgrade their existing ICT curriculum without necessarily adding another subject or period to the timetable and without extra teacher or fee pressure.

Students learn through:
- Interactive grade-wise books
- Coding activities and projects
- AI learning modules
- Hands-on Robotics Kits
- Virtual labs and digital resources

Upgrade the learning. Not the timetable.
Can we send across a sample book set for your review?

Regards,
Team OLL

About OLL – Creating Next Gen Leaders
OLL has been featured on Shark Tank India and Kaun Banega Crorepati (KBC) and currently delivers skill-based learning to 1.55 lakh+ students across 400+ schools in India.""",
    },
    {
        "step": 6,
        "day_offset": 16,
        "key": "followup_3",
        "purpose": "Get a response",
        "subject": "Tried reaching you a couple times, please Let us know",
        "body": """Dear [Principal Name],

I've reached out a couple of times regarding OLL's Future Skills Program, and I understand you may be occupied.

We're helping schools move beyond traditional ICT textbooks by bringing Coding, AI and Robotics into their existing Computer Education program.

Would this be relevant for your School for the upcoming academic year?
Can we send across a sample book set for your review?

Even a quick yes/no would help me know whether to follow up further.

Regards,
Team OLL""",
    },
    {
        "step": 7,
        "day_offset": 19,
        "key": "email_4",
        "purpose": "Strong sales pitch",
        "subject": "Replace your traditional ICT textbook with OLL's Future Skills Program - ICT, Coding, Ai & Robotics",
        "body": """Dear Leader,

It's time to rethink what students learn in Computer Education.

Replace your traditional ICT textbook with OLL's Future Skills Program — a structured learning journey combining:
- ICT, Coding, AI and Robotics all through one program

Designed for Grades 1–8, the program includes:
- Interactive hardcopy books
- Virtual labs for practical projects
- Free Robotic kits for the School
- LMS with learning resources and a structured curriculum

Students don't just learn how to use technology — they learn to create with it.
A simple upgrade to your school's existing Computer Education program.

Can we send across a sample book set for your review?

Regards,
Team OLL

About OLL – Creating Next Gen Leaders
OLL has been featured on Shark Tank India and Kaun Banega Crorepati (KBC) and currently delivers skill-based learning to 1.55 lakh+ students across 400+ schools in India.""",
    },
    {
        "step": 8,
        "day_offset": 23,
        "key": "followup_4",
        "purpose": "Close the loop",
        "subject": "I won't message again, Last message",
        "body": """Dear [Principal Name],

I've been trying to connect regarding upgrading [School Name]'s Computer Education program to OLL's Future Skills — integrating ICT, Coding, AI and Robotics.

As schools begin planning for the upcoming academic year, we're currently reaching out to schools interested in exploring this curriculum.

If this isn't a priority for your school, I'll close the loop for now. But if you'd like to explore it, I'd be happy to send across a sample book set.

Would love to hear from you.

Regards,
Team OLL""",
    },
]

OUTREACH_BY_STEP: Dict[int, Dict[str, Any]] = {s["step"]: s for s in OUTREACH_SEQUENCE}

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# ── Personalization & Rendering ────────────────────────────────────────

def _resolve_principal_name(lead: dict) -> str:
    raw = (
        lead.get("principal_name")
        or lead.get("contact_name")
        or lead.get("contact_person")
        or ""
    ).strip()
    if not raw or raw.lower() in ("principal / administrator", "unknown", "n/a", "-"):
        return "Leader"
    return raw


def _resolve_school_name(lead: dict) -> str:
    raw = (lead.get("school_name") or lead.get("name") or "").strip()
    return raw or "your school"


def _resolve_lead_email(lead: dict) -> Optional[str]:
    email = (lead.get("email") or lead.get("contact_email") or "").strip()
    if not email or email.endswith("@pending.oll.co"):
        return None
    if not _EMAIL_REGEX.match(email):
        return None
    return email


def _plain_to_html(text: str) -> str:
    """Convert structured plain text with bullet lines into clean, responsive HTML."""
    paragraphs = text.strip().split("\n\n")
    html_blocks: List[str] = []

    for block in paragraphs:
        lines = [line.rstrip() for line in block.split("\n") if line.strip()]
        if not lines:
            continue
        if all(line.lstrip().startswith("- ") for line in lines):
            items = "".join(
                f'<li style="margin:4px 0;">{html.escape(line.lstrip()[2:])}</li>'
                for line in lines
            )
            html_blocks.append(f'<ul style="margin:8px 0 14px 20px;padding:0;">{items}</ul>')
        else:
            # Handle mixed header + bullet lines inside a single block
            out: List[str] = []
            bullet_buf: List[str] = []
            for line in lines:
                if line.lstrip().startswith("- "):
                    bullet_buf.append(line.lstrip()[2:])
                else:
                    if bullet_buf:
                        items = "".join(
                            f'<li style="margin:4px 0;">{html.escape(b)}</li>'
                            for b in bullet_buf
                        )
                        out.append(f'<ul style="margin:6px 0 10px 20px;padding:0;">{items}</ul>')
                        bullet_buf = []
                    out.append(f'<p style="margin:0 0 8px 0;">{html.escape(line)}</p>')
            if bullet_buf:
                items = "".join(
                    f'<li style="margin:4px 0;">{html.escape(b)}</li>'
                    for b in bullet_buf
                )
                out.append(f'<ul style="margin:6px 0 10px 20px;padding:0;">{items}</ul>')
            html_blocks.append("".join(out))

    body_inner = "\n".join(html_blocks)
    return (
        '<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;'
        'font-size:14px;line-height:1.6;color:#1e293b;max-width:640px;margin:0 auto;padding:16px;">'
        f"{body_inner}"
        "</body></html>"
    )


def render_outreach_email(step_number: int, lead: dict) -> Dict[str, Any]:
    """Render subject, plain-text body, and HTML body for a given sequence step (1–8)."""
    tpl = OUTREACH_BY_STEP.get(step_number)
    if not tpl:
        raise ValueError(f"Unknown outreach step_number: {step_number}")

    principal_name = _resolve_principal_name(lead)
    school_name = _resolve_school_name(lead)

    text_body = (
        tpl["body"]
        .replace("[Principal Name]", principal_name)
        .replace("[School Name]", school_name)
    )
    subject = (
        tpl["subject"]
        .replace("[Principal Name]", principal_name)
        .replace("[School Name]", school_name)
    )
    return {
        "step": tpl["step"],
        "day_offset": tpl["day_offset"],
        "key": tpl["key"],
        "purpose": tpl["purpose"],
        "subject": subject,
        "text_body": text_body,
        "html_body": _plain_to_html(text_body),
    }


# ── AWS SES Sender ─────────────────────────────────────────────────────

def _get_ses_client():
    """Create a boto3 AWS SES client using env vars (or Lambda IAM role if keys omitted)."""
    import boto3

    region = os.getenv("AWS_REGION", AWS_REGION).strip() or "ap-south-1"
    access_key = os.getenv("AWS_ACCESS_KEY_ID", "").strip()
    secret_key = os.getenv("AWS_SECRET_ACCESS_KEY", "").strip()

    kwargs: Dict[str, Any] = {"region_name": region}
    if access_key and secret_key:
        kwargs["aws_access_key_id"] = access_key
        kwargs["aws_secret_access_key"] = secret_key

    return boto3.client("ses", **kwargs)


def send_email_via_ses_sync(
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
    reply_to: Optional[str] = None,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Synchronous AWS SES send helper (ideal for AWS Lambda or asyncio.to_thread)."""
    env_dry_run = os.getenv("AWS_SES_DRY_RUN", "").strip().lower() in ("1", "true", "yes")
    if dry_run or env_dry_run:
        logger.info("[SES DRY-RUN] Would send '%s' to %s", subject, to_email)
        return {"status": "dry_run", "message_id": f"dry-run-{uuid.uuid4().hex[:10]}"}

    sender = os.getenv("AWS_SES_SENDER_EMAIL", AWS_SES_SENDER_EMAIL).strip()
    reply_to_addr = (reply_to or os.getenv("AWS_SES_REPLY_TO", AWS_SES_REPLY_TO)).strip()
    config_set = os.getenv("AWS_SES_CONFIGURATION_SET", AWS_SES_CONFIGURATION_SET).strip()

    params: Dict[str, Any] = {
        "Source": sender,
        "Destination": {"ToAddresses": [to_email]},
        "Message": {
            "Subject": {"Data": subject, "Charset": "UTF-8"},
            "Body": {
                "Text": {"Data": text_body, "Charset": "UTF-8"},
                "Html": {"Data": html_body, "Charset": "UTF-8"},
            },
        },
    }
    if reply_to_addr:
        params["ReplyToAddresses"] = [reply_to_addr]
    if config_set:
        params["ConfigurationSetName"] = config_set

    client = _get_ses_client()
    response = client.send_email(**params)
    return {
        "status": "sent",
        "message_id": response.get("MessageId"),
    }


async def send_email_via_ses(
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
    reply_to: Optional[str] = None,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Async wrapper around AWS SES send_email."""
    return await asyncio.to_thread(
        send_email_via_ses_sync,
        to_email=to_email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        reply_to=reply_to,
        dry_run=dry_run,
    )


# ── Timeline Evaluation & MongoDB Orchestration ────────────────────────

def _parse_iso_dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not value or not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def get_due_outreach_step(lead: dict, now: Optional[datetime] = None) -> Optional[int]:
    """Return the next due step number (1–8) for a school lead, or None if not due / stopped."""
    now = now or datetime.now(timezone.utc)

    # Only run outreach on active new leads
    lead_status = (lead.get("status") or "new").strip().lower()
    if lead_status not in ELIGIBLE_LEAD_STATUSES:
        return None

    if not _resolve_lead_email(lead):
        return None

    seq = lead.get("outreach_sequence") or {}
    if seq.get("status") in ("paused", "stopped", "completed", "unsubscribed", "replied"):
        return None

    sent_steps = set(seq.get("sent_steps") or [])
    enrolled_at = _parse_iso_dt(seq.get("enrolled_at")) or _parse_iso_dt(lead.get("created_at"))
    if not enrolled_at:
        return None

    elapsed_days = (now - enrolled_at).total_seconds() / 86400.0

    # Find the earliest unsent step whose day_offset has been reached
    for step_cfg in OUTREACH_SEQUENCE:
        step_num = step_cfg["step"]
        if step_num in sent_steps:
            continue
        if elapsed_days >= step_cfg["day_offset"]:
            return step_num
        # Steps are ordered by day_offset — if this one isn't due yet, later ones aren't either
        return None

    return None


def _compute_next_due_at(enrolled_at: datetime, sent_steps: List[int]) -> Optional[str]:
    sent_set = set(sent_steps)
    for step_cfg in OUTREACH_SEQUENCE:
        if step_cfg["step"] not in sent_set:
            return (enrolled_at + timedelta(days=step_cfg["day_offset"])).isoformat()
    return None


async def enroll_school_lead_in_outreach(
    db,
    lead: dict,
    *,
    send_day0_immediately: bool = False,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Initialize outreach sequence tracking on a newly created school lead."""
    lead_id = lead.get("id")
    if not lead_id:
        raise ValueError("Lead must have an 'id' field")

    now = datetime.now(timezone.utc)
    enrolled_iso = now.isoformat()
    outreach_state = {
        "status": "active",
        "enrolled_at": enrolled_iso,
        "sent_steps": [],
        "last_sent_at": None,
        "next_step_due_at": enrolled_iso,
        "stopped_reason": None,
    }

    await db.school_inquiries.update_one(
        {"id": lead_id, "outreach_sequence": {"$exists": False}},
        {"$set": {"outreach_sequence": outreach_state}},
    )

    if send_day0_immediately:
        return await process_due_school_outreach_emails(db, lead_id=lead_id, dry_run=dry_run, limit=1)

    return {"enrolled": True, "lead_id": lead_id, "outreach_sequence": outreach_state}


async def stop_outreach_for_lead(db, lead_id: str, reason: str = "replied") -> Dict[str, Any]:
    """Stop automated outreach for a school lead (e.g., when they reply, book a demo, or unsubscribe)."""
    now_iso = datetime.now(timezone.utc).isoformat()
    result = await db.school_inquiries.update_one(
        {"id": lead_id},
        {
            "$set": {
                "outreach_sequence.status": "stopped",
                "outreach_sequence.stopped_reason": reason,
                "outreach_sequence.stopped_at": now_iso,
                "outreach_sequence.next_step_due_at": None,
            }
        },
    )
    return {"lead_id": lead_id, "stopped": result.modified_count > 0, "reason": reason}


async def process_due_school_outreach_emails(
    db,
    *,
    lead_id: Optional[str] = None,
    dry_run: bool = False,
    limit: int = 200,
) -> Dict[str, Any]:
    """Scan `db.school_inquiries` for new school leads with a due outreach step,
    send the email via AWS SES, update `outreach_sequence`, and log in `db.school_outreach_logs`.
    """
    now = datetime.now(timezone.utc)
    query: Dict[str, Any] = {
        "status": {"$in": list(ELIGIBLE_LEAD_STATUSES)},
        "outreach_sequence.status": {"$nin": ["paused", "stopped", "completed", "unsubscribed", "replied"]},
    }
    if lead_id:
        query = {"id": lead_id}

    leads = await db.school_inquiries.find(query, {"_id": 0}).sort("created_at", -1).to_list(limit)

    summary = {
        "processed": 0,
        "sent": 0,
        "skipped": 0,
        "failed": 0,
        "dry_run": dry_run,
        "results": [],
        "timestamp": now.isoformat(),
    }

    for lead in leads:
        summary["processed"] += 1
        due_step = get_due_outreach_step(lead, now=now)
        if due_step is None:
            summary["skipped"] += 1
            continue

        to_email = _resolve_lead_email(lead)
        if not to_email:
            summary["skipped"] += 1
            continue

        rendered = render_outreach_email(due_step, lead)
        seq = lead.get("outreach_sequence") or {}
        enrolled_at = _parse_iso_dt(seq.get("enrolled_at")) or _parse_iso_dt(lead.get("created_at")) or now
        sent_steps = list(seq.get("sent_steps") or [])

        try:
            ses_res = await send_email_via_ses(
                to_email=to_email,
                subject=rendered["subject"],
                text_body=rendered["text_body"],
                html_body=rendered["html_body"],
                dry_run=dry_run,
            )

            if not dry_run:
                updated_sent_steps = sorted(set(sent_steps + [due_step]))
                is_completed = len(updated_sent_steps) >= len(OUTREACH_SEQUENCE)
                next_due_at = None if is_completed else _compute_next_due_at(enrolled_at, updated_sent_steps)

                await db.school_inquiries.update_one(
                    {"id": lead["id"]},
                    {
                        "$set": {
                            "outreach_sequence.status": "completed" if is_completed else "active",
                            "outreach_sequence.enrolled_at": enrolled_at.isoformat(),
                            "outreach_sequence.sent_steps": updated_sent_steps,
                            "outreach_sequence.last_sent_step": due_step,
                            "outreach_sequence.last_sent_at": now.isoformat(),
                            "outreach_sequence.next_step_due_at": next_due_at,
                        }
                    },
                )

            log_doc = {
                "id": str(uuid.uuid4()),
                "lead_id": lead["id"],
                "school_name": _resolve_school_name(lead),
                "to_email": to_email,
                "step": due_step,
                "key": rendered["key"],
                "day_offset": rendered["day_offset"],
                "purpose": rendered["purpose"],
                "subject": rendered["subject"],
                "ses_message_id": ses_res.get("message_id"),
                "status": ses_res.get("status", "sent"),
                "error": None,
                "timestamp": now.isoformat(),
            }
            if not dry_run:
                await db.school_outreach_logs.insert_one(log_doc)
                log_doc.pop("_id", None)

            summary["sent"] += 1
            summary["results"].append({
                "lead_id": lead["id"],
                "to_email": to_email,
                "step": due_step,
                "subject": rendered["subject"],
                "status": ses_res.get("status"),
                "message_id": ses_res.get("message_id"),
            })

        except Exception as exc:
            logger.exception("Failed sending step %s to %s (lead=%s)", due_step, to_email, lead.get("id"))
            summary["failed"] += 1
            err_log = {
                "id": str(uuid.uuid4()),
                "lead_id": lead.get("id"),
                "school_name": _resolve_school_name(lead),
                "to_email": to_email,
                "step": due_step,
                "key": rendered["key"],
                "subject": rendered["subject"],
                "ses_message_id": None,
                "status": "failed",
                "error": str(exc),
                "timestamp": now.isoformat(),
            }
            if not dry_run:
                try:
                    await db.school_outreach_logs.insert_one(err_log)
                except Exception:
                    pass
            summary["results"].append({
                "lead_id": lead.get("id"),
                "to_email": to_email,
                "step": due_step,
                "status": "failed",
                "error": str(exc),
            })

    return summary
