"""Bearer token verification for callers (Token A -> MCP server only)."""
from __future__ import annotations

import hmac
from typing import Sequence

from mcp.server.auth.provider import AccessToken, TokenVerifier


class AditiTokenVerifier(TokenVerifier):
    """Validates caller Bearer tokens (Token A) without forwarding them to the CRM.

    Token A is verified solely against server-side configured tokens using
    constant-time comparison. An empty configured token set rejects all requests.
    """

    def __init__(
        self,
        expected_tokens: Sequence[str],
        *,
        resource_server_url: str,
        scopes: list[str] | None = None,
        client_id: str = "aditi",
    ) -> None:
        self._expected_tokens = tuple(t for t in expected_tokens if t)
        self._resource_server_url = resource_server_url
        self._scopes = scopes or ["crm:read"]
        self._client_id = client_id

    async def verify_token(self, token: str) -> AccessToken | None:
        if not token or not self._expected_tokens:
            return None

        for expected in self._expected_tokens:
            if hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
                return AccessToken(
                    token=token,
                    client_id=self._client_id,
                    scopes=list(self._scopes),
                    resource=self._resource_server_url,
                    subject=self._client_id,
                )
        return None
