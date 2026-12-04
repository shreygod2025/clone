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
        "headline": "Robotics, AI & Coding — Zero Extra Timetable Pressure",
        "cta_label": "Request a Free Sample Book Set",
        "subject": "Robotics without Timetable, Teacher & Fee Pressure",
        "body": """Dear [Principal Name],

Want to introduce Robotics to your students, but don't want to add another period to the timetable, hire a new teacher or ask parents to pay extra?

What if your students could learn ICT, Coding, AI and Robotics through one integrated program instead of managing them as separate subjects?

OLL's Future Skills Program (Grades 1–8) brings all four together under one structured, grade-wise learning journey.

One program brings:
- Interactive hardcopy books
- Virtual labs for practical projects
- Free Robotic kits for the School
- LMS with learning resources and a structured curriculum

We help schools introduce future skills without the complexity of managing multiple programs.
We'd love to show you what this could look like at [School Name].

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
        "headline": "Quick Follow-Up · Future Skills Program",
        "cta_label": "Yes, Send a Sample Book Set",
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
        "headline": "Upgrade Computer Education Beyond Traditional ICT",
        "cta_label": "Explore Curriculum & Request Sample",
        "subject": "Are students still learning yesterday's MS Office in the age of AI & Robotics?",
        "body": """Dear [Principal Name],

The world has moved to AI, Robotics and Coding. Has [School Name]'s ICT curriculum moved with it?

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
        "headline": "What Makes OLL Future Skills Different",
        "cta_label": "Request a Sample Book Set",
        "subject": "Important: Follow-up on our earlier message",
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
        "headline": "Upgrade the Learning. Not the Timetable.",
        "cta_label": "Request Your Sample Book Set",
        "subject": "Your ICT textbook can teach AI & Robotics too. No extra subject, teacher or fee",
        "body": """Dear [Principal Name],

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
        "headline": "Quick Check-In for the Upcoming Academic Year",
        "cta_label": "Explore Future Skills",
        "subject": "Tried reaching you a couple times, please let us know",
        "body": """Dear [Principal Name],

I've reached out a couple of times regarding OLL's Future Skills Program, and I understand you may be occupied.

We're helping schools move beyond traditional ICT textbooks by bringing Coding, AI and Robotics into their existing Computer Education program.

Would this be relevant for [School Name] for the upcoming academic year?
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
        "headline": "Students Learn to Create with Technology, Not Just Use It",
        "cta_label": "Get a Free Sample Book Set",
        "subject": "Replace your traditional ICT textbook with OLL's Future Skills Program - ICT, Coding, AI & Robotics",
        "body": """Dear [Principal Name],

It's time to rethink what students learn in Computer Education.

Replace your traditional ICT textbook with OLL's Future Skills Program — a structured learning journey combining:
- ICT, Coding, AI and Robotics all through one program

Designed for Grades 1–8, the program includes:
- Interactive hardcopy books
- Virtual labs for practical projects
- Free Robotic kits for the School
- LMS with learning resources and a structured curriculum

Students don't just learn how to use technology — they learn to create with it.
A simple upgrade to [School Name]'s existing Computer Education program.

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
        "headline": "Closing the Loop · Future Skills Program",
        "cta_label": "View Program Details",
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


OLL_FUTURE_SKILLS_URL = os.getenv("OLL_FUTURE_SKILLS_URL", "https://oll.co/future-skills")
OLL_REPLY_MAILTO = os.getenv("AWS_SES_REPLY_TO", "schools@oll.co").strip() or "schools@oll.co"


def _render_feature_card(heading: Optional[str], bullets: List[str]) -> str:
    rows = "".join(
        f"""
        <tr>
          <td style="width:24px;vertical-align:top;padding:5px 8px 5px 0;color:#D63031;font-weight:800;font-size:15px;">&#10003;</td>
          <td style="vertical-align:top;padding:5px 0;color:#1e293b;font-size:14px;line-height:1.55;font-weight:500;">{html.escape(item)}</td>
        </tr>
        """
        for item in bullets
    )
    heading_html = (
        f'<p style="margin:0 0 10px 0;color:#1E3A5F;font-size:14px;font-weight:700;letter-spacing:0.2px;">{html.escape(heading)}</p>'
        if heading
        else ""
    )
    return f"""
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #D63031;border-radius:0 12px 12px 0;padding:18px 20px;margin:20px 0;">
      {heading_html}
      <table role="presentation" style="width:100%;border-collapse:collapse;">
        {rows}
      </table>
    </div>
    """


def _render_oll_about_and_badges() -> str:
    return """
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #1E3A5F;border-radius:0 12px 12px 0;padding:18px 20px;margin:24px 0 18px 0;">
      <p style="margin:0 0 8px 0;color:#1E3A5F;font-size:14px;font-weight:700;">About OLL &mdash; Creating Next Gen Leaders</p>
      <p style="margin:0;color:#475569;font-size:13px;line-height:1.65;">
        OLL is India's leading skill-education partner, working with <strong>400+ schools across 35+ cities</strong> and delivering hands-on Robotics, AI &amp; Coding to <strong>1.55 lakh+ students</strong>.
      </p>
    </div>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:14px 0 6px 0;">
      <tr>
        <td style="width:50%;padding:0 6px 0 0;vertical-align:top;">
          <div style="background:#fff3e0;border:1px solid #ffcc80;border-radius:10px;padding:11px 12px;text-align:center;">
            <p style="margin:0;font-size:12px;font-weight:800;color:#e65100;letter-spacing:0.4px;">SHARK TANK INDIA</p>
            <p style="margin:3px 0 0 0;font-size:11px;color:#bf360c;">As Seen On National TV</p>
          </div>
        </td>
        <td style="width:50%;padding:0 0 0 6px;vertical-align:top;">
          <a href="https://youtu.be/8M3A_InpVKw?si=Q9G3s9gWPFMLuHI6&amp;t=872" style="text-decoration:none;display:block;">
            <div style="background:#fce4ec;border:1px solid #f48fb1;border-radius:10px;padding:11px 12px;text-align:center;">
              <p style="margin:0;font-size:12px;font-weight:800;color:#880e4f;letter-spacing:0.4px;">KBC &mdash; WATCH CLIP</p>
              <p style="margin:3px 0 0 0;font-size:11px;color:#ad1457;">&#9654; Featured on KBC</p>
            </div>
          </a>
        </td>
      </tr>
    </table>
    """


def _render_branded_html(tpl: Dict[str, Any], text_body: str, subject: str) -> str:
    """Render an OLL-branded responsive HTML email matching Web-Admin CSS palette."""
    is_followup = str(tpl.get("key") or "").startswith("followup_")
    headline = tpl.get("headline") or subject
    cta_label = tpl.get("cta_label") or "Explore Future Skills"

    # Strip trailing signature + About OLL section from main prose so they render as dedicated cards
    main_text = re.split(r"\n\s*Regards,\s*\n", text_body.strip(), maxsplit=1)[0].strip()
    paragraphs = [p for p in main_text.split("\n\n") if p.strip()]

    body_sections: List[str] = []
    preheader = ""

    for idx, block in enumerate(paragraphs):
        lines = [line.rstrip() for line in block.split("\n") if line.strip()]
        if not lines:
            continue

        # Greeting line
        if idx == 0 and lines[0].lower().startswith("dear "):
            body_sections.append(
                f'<h2 style="margin:0 0 16px 0;color:#1E3A5F;font-size:19px;font-weight:700;line-height:1.35;">{html.escape(lines[0])}</h2>'
            )
            continue

        if not preheader:
            preheader = " ".join(l.lstrip("- ") for l in lines)[:140]

        has_bullets = any(line.lstrip().startswith("- ") for line in lines)
        if has_bullets:
            intro_lines = []
            bullets = []
            trailing_lines = []
            seen_bullet = False
            for line in lines:
                if line.lstrip().startswith("- "):
                    seen_bullet = True
                    bullets.append(line.lstrip()[2:])
                elif not seen_bullet:
                    intro_lines.append(line)
                else:
                    trailing_lines.append(line)
            heading = " ".join(intro_lines) if intro_lines else None
            body_sections.append(_render_feature_card(heading, bullets))
            for tl in trailing_lines:
                body_sections.append(
                    f'<p style="margin:0 0 14px 0;color:#334155;font-size:15px;line-height:1.7;">{html.escape(tl)}</p>'
                )
        else:
            joined = "<br/>".join(html.escape(l) for l in lines)
            is_sample_cta_line = "sample book set" in block.lower() and block.strip().endswith("?")
            if is_sample_cta_line:
                body_sections.append(
                    f"""
                    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:16px 20px;margin:20px 0 8px 0;">
                      <p style="margin:0;color:#1E3A5F;font-size:15px;font-weight:600;line-height:1.55;">{joined}</p>
                    </div>
                    """
                )
            else:
                body_sections.append(
                    f'<p style="margin:0 0 15px 0;color:#334155;font-size:15px;line-height:1.72;">{joined}</p>'
                )

    cta_url = OLL_FUTURE_SKILLS_URL
    cta_block = f"""
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:22px 0 24px 0;">
      <tr>
        <td style="text-align:center;">
          <a href="{html.escape(cta_url)}"
             style="display:inline-block;background:#D63031;color:#ffffff;text-decoration:none;padding:13px 28px;border-radius:10px;font-size:14px;font-weight:700;letter-spacing:0.3px;">
            {html.escape(cta_label)} &rarr;
          </a>
          <p style="margin:10px 0 0 0;font-size:12px;color:#64748b;">
            Or simply reply to this email &middot; <a href="mailto:{html.escape(OLL_REPLY_MAILTO)}" style="color:#1E3A5F;text-decoration:underline;">{html.escape(OLL_REPLY_MAILTO)}</a>
          </p>
        </td>
      </tr>
    </table>
    """

    signature_block = """
    <p style="margin:22px 0 0 0;color:#475569;font-size:14px;line-height:1.65;">
      Warm regards,<br/>
      <strong style="color:#1E3A5F;font-size:15px;">Team OLL</strong><br/>
      <span style="color:#64748b;font-size:12px;">School Partnerships &middot; Future Skills Program</span>
    </p>
    """

    if is_followup:
        header_html = f"""
        <div style="background:linear-gradient(135deg,#1E3A5F 0%,#2C5282 100%);padding:18px 32px;">
          <table role="presentation" style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="vertical-align:middle;">
                <span style="display:inline-block;background:rgba(255,255,255,0.16);color:#ffffff;font-size:16px;font-weight:900;letter-spacing:1.5px;padding:5px 12px;border-radius:8px;">OLL</span>
              </td>
              <td style="text-align:right;vertical-align:middle;">
                <span style="display:inline-block;background:rgba(255,255,255,0.14);color:#e2e8f0;font-size:11px;font-weight:600;padding:4px 10px;border-radius:999px;letter-spacing:0.4px;">
                  Future Skills &middot; Grades 1&ndash;8
                </span>
              </td>
            </tr>
          </table>
        </div>
        """
        about_block = """
        <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.6;">
          <strong style="color:#1E3A5F;">OLL</strong> &middot; Featured on Shark Tank India &amp; KBC &middot; Empowering <strong>1.55L+ students</strong> across <strong>400+ partner schools</strong>.
        </div>
        """
    else:
        header_html = f"""
        <div style="background:linear-gradient(135deg,#1E3A5F 0%,#2C5282 100%);padding:30px 32px 26px 32px;text-align:center;">
          <div style="display:inline-block;background:rgba(255,255,255,0.15);border:1px solid rgba(255,255,255,0.22);border-radius:12px;padding:7px 18px;margin-bottom:12px;">
            <span style="color:#ffffff;font-size:24px;font-weight:900;letter-spacing:2px;">OLL</span>
          </div>
          <div style="margin-bottom:10px;">
            <span style="display:inline-block;background:#D63031;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.7px;text-transform:uppercase;padding:4px 12px;border-radius:999px;">
              Future Skills Program &middot; Grades 1&ndash;8
            </span>
          </div>
          <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;line-height:1.35;">{html.escape(headline)}</h1>
        </div>
        """
        about_block = _render_oll_about_and_badges()

    footer_html = """
    <div style="background:#1E3A5F;padding:20px 32px;text-align:center;">
      <p style="color:#ffffff;margin:0 0 6px 0;font-size:13px;font-weight:700;letter-spacing:1px;">OLL &middot; One Life Learning</p>
      <p style="color:rgba(255,255,255,0.78);margin:0;font-size:12px;line-height:1.6;">
        <a href="tel:+919920188188" style="color:rgba(255,255,255,0.9);text-decoration:none;">+91 9920188188</a>
        &nbsp;&bull;&nbsp;
        <a href="mailto:info@oll.co" style="color:rgba(255,255,255,0.9);text-decoration:none;">info@oll.co</a>
        &nbsp;&bull;&nbsp;
        <a href="https://oll.co" style="color:rgba(255,255,255,0.9);text-decoration:none;">www.oll.co</a>
      </p>
    </div>
    """

    return f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f0f4f8;font-family:'Segoe UI',Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{html.escape(preheader)}</div>
  <table role="presentation" style="width:100%;border-collapse:collapse;background-color:#f0f4f8;">
    <tr>
      <td style="padding:24px 12px;">
        <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 6px 24px rgba(30,58,95,0.09);">
          <div style="height:4px;background:#D63031;line-height:4px;font-size:4px;">&nbsp;</div>
          {header_html}
          <div style="padding:32px 32px 28px 32px;">
            {''.join(body_sections)}
            {cta_block}
            {signature_block}
            {about_block}
          </div>
          {footer_html}
        </div>
      </td>
    </tr>
  </table>
</body>
</html>"""


def render_outreach_email(step_number: int, lead: dict) -> Dict[str, Any]:
    """Render subject, plain-text body, and branded HTML body for a given sequence step (1–8)."""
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
        "html_body": _render_branded_html(tpl, text_body, subject),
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
