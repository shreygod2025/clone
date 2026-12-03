"""
AWS Lambda Entry Point — Automated School Lead Email Outreach (EventBridge + SES).

How to connect in AWS:
1. Deploy this module along with `backend/services/school_outreach_sequence.py`
   (and dependencies: `motor`, `pymongo`, `boto3` — boto3 is pre-installed in Lambda).
2. Set Handler to: `lambda_handlers.school_outreach_lambda.lambda_handler`
3. Configure Lambda Environment Variables:
     MONGO_URL                 = mongodb+srv://...
     DB_NAME                   = test_database
     AWS_REGION                = ap-south-1
     AWS_SES_SENDER_EMAIL      = Team OLL <outreach@oll.co>
     AWS_SES_REPLY_TO          = schools@oll.co
     AWS_SES_CONFIGURATION_SET = (optional)
     AWS_SES_DRY_RUN           = false
4. Attach IAM permission `ses:SendEmail` / `ses:SendRawEmail` to the Lambda execution role.
5. Add an Amazon EventBridge Schedule rule, e.g. daily at 10:00 AM IST:
     cron(30 4 * * ? *)

Optional manual invoke payloads:
  {}                                        -> process all due new school leads (default limit=200)
  {"dry_run": true}                         -> simulate without sending SES emails or mutating DB
  {"lead_id": "<uuid>", "dry_run": false}   -> process a single school lead immediately (e.g. Day 0)
  {"action": "stop", "lead_id": "<uuid>", "reason": "replied"} -> stop sequence for a lead
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any, Dict

from motor.motor_asyncio import AsyncIOMotorClient

from services.school_outreach_sequence import (
    process_due_school_outreach_emails,
    stop_outreach_for_lead,
)

logger = logging.getLogger()
logger.setLevel(logging.INFO)


async def _run_event(event: Dict[str, Any]) -> Dict[str, Any]:
    mongo_url = os.environ.get("MONGO_URL")
    db_name = os.environ.get("DB_NAME", "test_database")
    if not mongo_url:
        raise RuntimeError("MONGO_URL environment variable is required")

    client = AsyncIOMotorClient(mongo_url, serverSelectionTimeoutMS=10000)
    try:
        db = client[db_name]
        action = (event.get("action") or "process_due").strip().lower()

        if action == "stop":
            lead_id = event.get("lead_id")
            if not lead_id:
                raise ValueError("'lead_id' is required when action='stop'")
            return await stop_outreach_for_lead(
                db,
                lead_id=lead_id,
                reason=event.get("reason") or "manual_stop",
            )

        return await process_due_school_outreach_emails(
            db,
            lead_id=event.get("lead_id"),
            dry_run=bool(event.get("dry_run", False)),
            limit=int(event.get("limit", 200)),
        )
    finally:
        client.close()


def lambda_handler(event: Dict[str, Any], context: Any = None) -> Dict[str, Any]:
    """Standard AWS Lambda handler."""
    event = event or {}
    logger.info("School outreach Lambda invoked with event: %s", json.dumps(event, default=str))
    try:
        result = asyncio.run(_run_event(event))
        return {
            "statusCode": 200,
            "body": json.dumps(result, default=str),
        }
    except Exception as exc:
        logger.exception("School outreach Lambda failed")
        return {
            "statusCode": 500,
            "body": json.dumps({"error": str(exc)}),
        }
