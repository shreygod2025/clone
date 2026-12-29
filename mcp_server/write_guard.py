"""Two-step human-confirmation store for gated CRM write operations."""
from __future__ import annotations

import hmac
import secrets
import time
import uuid
from dataclasses import dataclass
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

from security import IST


@dataclass
class PendingWrite:
    confirmation_id: str
    approval_code: str
    action: str
    crm_type: str
    record_id: str
    method: str
    endpoint: str
    payload: dict[str, Any]
    preview: dict[str, Any]
    created_at_mono: float
    expires_at_mono: float
    expires_at_ist: str
    attempts: int = 0


class WriteConfirmationStore:
    """In-memory single-use confirmation store with TTL and PIN verification."""

    def __init__(
        self,
        *,
        ttl_seconds: int = 300,
        approval_pin: str = "",
        max_pending: int = 200,
    ) -> None:
        self.ttl_seconds = max(30, int(ttl_seconds))
        self.approval_pin = (approval_pin or "").strip()
        self.max_pending = max(10, int(max_pending))
        self._pending: dict[str, PendingWrite] = {}

    @property
    def pin_required(self) -> bool:
        return bool(self.approval_pin)

    def _prune_expired(self, now: float) -> None:
        expired = [cid for cid, item in self._pending.items() if item.expires_at_mono <= now]
        for cid in expired:
            self._pending.pop(cid, None)

    def create(
        self,
        *,
        action: str,
        crm_type: str,
        record_id: str,
        method: str,
        endpoint: str,
        payload: dict[str, Any],
        preview: dict[str, Any],
    ) -> PendingWrite:
        now = time.monotonic()
        self._prune_expired(now)
        if len(self._pending) >= self.max_pending:
            oldest_key = min(self._pending, key=lambda k: self._pending[k].created_at_mono)
            self._pending.pop(oldest_key, None)

        cid = str(uuid.uuid4())
        # Short 6-char uppercase code for clear human verification
        code = secrets.token_hex(3).upper()
        from datetime import datetime, timedelta

        expires_ist = (datetime.now(IST) + timedelta(seconds=self.ttl_seconds)).isoformat(timespec="seconds")
        item = PendingWrite(
            confirmation_id=cid,
            approval_code=code,
            action=action,
            crm_type=crm_type,
            record_id=record_id,
            method=method,
            endpoint=endpoint,
            payload=payload,
            preview=preview,
            created_at_mono=now,
            expires_at_mono=now + self.ttl_seconds,
            expires_at_ist=expires_ist,
        )
        self._pending[cid] = item
        return item

    def verify_and_consume(
        self,
        *,
        confirmation_id: str,
        approval_code: str,
        approval_pin: str = "",
        user_confirmed: bool = False,
    ) -> PendingWrite:
        if not user_confirmed:
            raise ToolError("Write aborted: user_confirmed must be True after explicit human confirmation.")

        if self.pin_required:
            supplied_pin = (approval_pin or "").strip()
            if not supplied_pin or not hmac.compare_digest(
                supplied_pin.encode("utf-8"), self.approval_pin.encode("utf-8")
            ):
                raise ToolError("Write rejected: invalid or missing approval_pin.")

        now = time.monotonic()
        self._prune_expired(now)

        cid = (confirmation_id or "").strip()
        item = self._pending.get(cid)
        if not item:
            raise ToolError("Write proposal not found or expired. Call propose_crm_write again.")

        supplied_code = (approval_code or "").strip().upper()
        if not supplied_code or not hmac.compare_digest(
            supplied_code.encode("utf-8"), item.approval_code.encode("utf-8")
        ):
            item.attempts += 1
            if item.attempts >= 3:
                self._pending.pop(cid, None)
                raise ToolError("Write proposal invalidated after 3 wrong approval codes.")
            raise ToolError("Invalid approval_code.")

        # Single-use consumption before executing backend write
        return self._pending.pop(cid)
