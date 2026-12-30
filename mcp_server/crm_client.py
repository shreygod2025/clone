"""HTTP client for the OLL CRM FastAPI backend (separate read and confirmed-write modes)."""
from __future__ import annotations

import asyncio
from typing import Any

import httpx

_ALLOWED_WRITE_METHODS = frozenset({"POST", "PATCH", "PUT", "DELETE"})


class CRMError(Exception):
    """Base error raised when calling the CRM backend."""


class CRMNotFoundError(CRMError):
    """Raised when the requested CRM entity does not exist (404)."""


class CRMAuthError(CRMError):
    """Raised when Token B is missing, expired, or rejected (401/403)."""


class CRMValidationError(CRMError):
    """Raised when the CRM rejects a write payload (400/422)."""


class CRMUnavailableError(CRMError):
    """Raised on network errors, timeouts, or 5xx responses from the CRM."""


class CRMClient:
    """Async client for the OLL CRM API.

    By default `allow_writes=False` so read instances can only issue `GET` requests
    (plus `/auth/login` for token renewal). Confirmed write instances set
    `allow_writes=True` and use a separate write-enabled service account.
    """

    def __init__(
        self,
        *,
        base_url: str,
        read_token: str = "",
        bot_email: str = "",
        bot_password: str = "",
        timeout_seconds: float = 10.0,
        allow_writes: bool = False,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._token = read_token.strip()
        self._bot_email = bot_email.strip()
        self._bot_password = bot_password
        self._allow_writes = allow_writes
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
            if resp.status_code == 429:
                raise CRMUnavailableError("CRM login temporarily rate-limited; retry shortly")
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

    async def _send_with_refresh(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        not_found_message: str = "Record not found",
        extra_headers: dict[str, str] | None = None,
    ) -> Any:
        token = await self._ensure_token()
        clean_params = {k: v for k, v in (params or {}).items() if v is not None and v != ""}
        headers = {k: str(v) for k, v in (extra_headers or {}).items() if v}
        headers["Authorization"] = f"Bearer {token}"

        try:
            resp = await self._client.request(method, path, params=clean_params, json=json_body, headers=headers)
        except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401 and self.can_auto_login:
            token = await self._login_with_bot(force=True)
            headers = {k: str(v) for k, v in (extra_headers or {}).items() if v}
            headers["Authorization"] = f"Bearer {token}"
            try:
                resp = await self._client.request(method, path, params=clean_params, json=json_body, headers=headers)
            except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
                raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401:
            raise CRMAuthError("CRM login expired")
        if resp.status_code == 403:
            raise CRMAuthError("CRM access denied")
        if resp.status_code == 404:
            raise CRMNotFoundError(not_found_message)
        if resp.status_code in (400, 422):
            detail = ""
            try:
                detail = str(resp.json().get("detail") or "")
            except ValueError:
                detail = ""
            raise CRMValidationError(detail or "CRM rejected the request")
        if resp.status_code >= 500:
            raise CRMUnavailableError("CRM is not answering")
        if resp.status_code >= 400:
            raise CRMUnavailableError("CRM is not answering")

        ct = (resp.headers.get("content-type") or "").lower()
        if ct.startswith("application/pdf") or resp.content[:4] == b"%PDF":
            import base64
            max_inline = 4 * 1024 * 1024
            within_cap = len(resp.content) <= max_inline
            return {
                "status": "ok",
                "content_type": ct or "application/pdf",
                "size_bytes": len(resp.content),
                "pdf_base64": base64.b64encode(resp.content).decode("ascii") if within_cap else "",
                "pdf_truncated": not within_cap,
            }

        try:
            return resp.json()
        except ValueError as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

    async def get_json(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        not_found_message: str = "Record not found",
    ) -> Any:
        """Perform a GET request against the CRM API and return parsed JSON."""
        return await self._send_with_refresh("GET", path, params=params, not_found_message=not_found_message)

    async def get_bytes(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        not_found_message: str = "File not found",
        send_auth: bool = False,
    ) -> tuple[bytes, dict[str, str]]:
        """Perform a GET request and return raw bytes plus response headers."""
        clean_params = {k: v for k, v in (params or {}).items() if v is not None and v != ""} or None
        headers: dict[str, str] = {}
        if send_auth:
            token = await self._ensure_token()
            headers["Authorization"] = f"Bearer {token}"

        try:
            resp = await self._client.request("GET", path, params=clean_params, headers=headers)
        except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

        if send_auth and resp.status_code == 401 and self.can_auto_login:
            token = await self._login_with_bot(force=True)
            headers["Authorization"] = f"Bearer {token}"
            try:
                resp = await self._client.request("GET", path, params=clean_params, headers=headers)
            except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
                raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401:
            raise CRMAuthError("CRM login expired")
        if resp.status_code == 403:
            raise CRMAuthError("CRM access denied")
        if resp.status_code == 404:
            raise CRMNotFoundError(not_found_message)
        if resp.status_code >= 400:
            raise CRMUnavailableError("CRM is not answering")

        return resp.content, {k.lower(): v for k, v in resp.headers.items()}

    async def upload_file(
        self,
        path: str,
        *,
        filename: str,
        file_bytes: bytes,
        content_type: str = "application/octet-stream",
        form_fields: dict[str, str] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> Any:
        """Upload a binary file via multipart/form-data on the write-enabled client."""
        if not self._allow_writes:
            raise CRMAuthError("Write access is disabled on this client")
        token = await self._ensure_token()
        headers = {k: str(v) for k, v in (extra_headers or {}).items() if v}
        headers["Authorization"] = f"Bearer {token}"
        files = {"file": (filename, file_bytes, content_type or "application/octet-stream")}
        data = {k: v for k, v in (form_fields or {}).items() if v is not None}

        try:
            resp = await self._client.post(path, files=files, data=data, headers=headers)
        except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401 and self.can_auto_login:
            token = await self._login_with_bot(force=True)
            headers = {k: str(v) for k, v in (extra_headers or {}).items() if v}
            headers["Authorization"] = f"Bearer {token}"
            files = {"file": (filename, file_bytes, content_type or "application/octet-stream")}
            try:
                resp = await self._client.post(path, files=files, data=data, headers=headers)
            except (httpx.TimeoutException, httpx.ConnectError, httpx.HTTPError) as exc:
                raise CRMUnavailableError("CRM is not answering") from exc

        if resp.status_code == 401:
            raise CRMAuthError("CRM login expired")
        if resp.status_code == 403:
            raise CRMAuthError("CRM access denied")
        if resp.status_code == 404:
            raise CRMNotFoundError("Upload endpoint not found")
        if resp.status_code in (400, 413, 422):
            detail = ""
            try:
                detail = str(resp.json().get("detail") or "")
            except ValueError:
                detail = ""
            raise CRMValidationError(detail or "CRM rejected the upload")
        if resp.status_code >= 400:
            raise CRMUnavailableError("CRM is not answering")

        ct = (resp.headers.get("content-type") or "").lower()
        if ct.startswith("application/pdf") or resp.content[:4] == b"%PDF":
            import base64
            max_inline = 4 * 1024 * 1024
            within_cap = len(resp.content) <= max_inline
            return {
                "status": "ok",
                "content_type": ct or "application/pdf",
                "size_bytes": len(resp.content),
                "pdf_base64": base64.b64encode(resp.content).decode("ascii") if within_cap else "",
                "pdf_truncated": not within_cap,
            }

        try:
            return resp.json()
        except ValueError as exc:
            raise CRMUnavailableError("CRM is not answering") from exc

    async def request_write(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        not_found_message: str = "Record not found",
        extra_headers: dict[str, str] | None = None,
    ) -> Any:
        """Execute an explicitly confirmed write (POST/PATCH/PUT/DELETE)."""
        m = (method or "").strip().upper()
        if not self._allow_writes:
            raise CRMAuthError("Write access is disabled on this client")
        if m not in _ALLOWED_WRITE_METHODS:
            raise CRMValidationError(f"Unsupported write method '{m}'")
        return await self._send_with_refresh(
            m,
            path,
            json_body=json_body,
            not_found_message=not_found_message,
            extra_headers=extra_headers,
        )
