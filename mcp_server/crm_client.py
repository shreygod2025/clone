"""Read-only HTTP client for the OLL CRM FastAPI backend (Token B)."""
from __future__ import annotations

import asyncio
from typing import Any

import httpx


class CRMError(Exception):
    """Base error raised when calling the CRM backend."""


class CRMNotFoundError(CRMError):
    """Raised when the requested CRM entity does not exist (404)."""


class CRMAuthError(CRMError):
    """Raised when Token B is missing, expired, or rejected (401/403)."""


class CRMUnavailableError(CRMError):
    """Raised on network errors, timeouts, or 5xx responses from the CRM."""


class CRMClient:
    """Async GET-only client for the OLL CRM API.

    Token B stays inside this client and is never exposed to MCP callers.
    Supports either a static `CRM_READ_TOKEN` or `CRM_BOT_EMAIL` + `CRM_BOT_PASSWORD`
    with single-flight automatic re-login on 401.
    """

    def __init__(
        self,
        *,
        base_url: str,
        read_token: str = "",
        bot_email: str = "",
        bot_password: str = "",
        timeout_seconds: float = 10.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._token = read_token.strip()
        self._bot_email = bot_email.strip()
        self._bot_password = bot_password
        self._login_lock = asyncio.Lock()
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            timeout=timeout_seconds,
            transport=transport,
        )

    @property
    def can_auto_login(self) -> bool:
        return bool(self._bot_email and self._bot_password)

    async def close(self) -> None:
        await self._client.aclose()

    async def _login_with_bot(self, *, force: bool = False) -> str:
        async with self._login_lock:
            if self._token and not force:
                return self._token
            if not self.can_auto_login:
                raise CRMAuthError("CRM login expired")
            try:
                resp = await self._client.post(
                    "/auth/login",
                    json={"email": self._bot_email, "password": self._bot_password},
                )
            except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
                raise CRMUnavailableError("CRM is not answering") from exc

            if resp.status_code in (401, 403):
                raise CRMAuthError("CRM login expired")
            if resp.status_code >= 500:
                raise CRMUnavailableError("CRM is not answering")
            if resp.status_code >= 400:
                raise CRMAuthError("CRM login expired")

            data = resp.json()
            token = (data.get("access_token") or "").strip()
            if not token:
                raise CRMAuthError("CRM login expired")
            self._token = token
            return token

    async def _ensure_token(self) -> str:
        if self._token:
            return self._token
        return await self._login_with_bot(force=False)

    async def get_json(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        not_found_message: str = "Record not found",
    ) -> Any:
        """Perform a GET request against the CRM API and return parsed JSON."""
        token = await self._ensure_token()
        clean_params = {k: v for k, v in (params or {}).items() if v is not None and v != ""}
        headers = {"Authorization": f"Bearer {token}"}

        try:
            resp = await self._client.get(path, params=clean_params, headers=headers)
        except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401 and self.can_auto_login:
            token = await self._login_with_bot(force=True)
            headers = {"Authorization": f"Bearer {token}"}
            try:
                resp = await self._client.get(path, params=clean_params, headers=headers)
            except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
                raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401:
            raise CRMAuthError("CRM login expired")
        if resp.status_code == 403:
            raise CRMAuthError("CRM access denied")
        if resp.status_code == 404:
            raise CRMNotFoundError(not_found_message)
        if resp.status_code >= 500:
            raise CRMUnavailableError("CRM is not answering")
        if resp.status_code >= 400:
            raise CRMUnavailableError("CRM is not answering")

        try:
            return resp.json()
        except ValueError as exc:
            raise CRMUnavailableError("CRM is not answering") from exc
