"""Configuration loading for the OLL CRM MCP server."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv

_ROOT = Path(__file__).resolve().parent
load_dotenv(_ROOT / ".env")

DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 50


def _parse_csv(raw: str) -> list[str]:
    return [item.strip() for item in (raw or "").split(",") if item.strip()]


@dataclass(frozen=True)
class MCPConfig:
    mcp_host: str
    mcp_scheme: str
    mcp_port: int
    aditi_tokens: tuple[str, ...]
    crm_url: str
    crm_read_token: str
    crm_bot_email: str
    crm_bot_password: str
    crm_timeout_seconds: float
    rate_limit_per_min: int
    stateless_http: bool
    log_file: str
    allowed_hosts: list[str] = field(default_factory=list)
    allowed_origins: list[str] = field(default_factory=list)

    @property
    def issuer_url(self) -> str:
        return f"{self.mcp_scheme}://{self.mcp_host}"

    @property
    def resource_server_url(self) -> str:
        return f"{self.mcp_scheme}://{self.mcp_host}/mcp"

    @classmethod
    def from_env(cls) -> "MCPConfig":
        mcp_host = os.environ.get("MCP_HOST", "127.0.0.1:8001").strip()
        mcp_scheme = os.environ.get("MCP_SCHEME", "https" if "." in mcp_host and not mcp_host.startswith("127.") and not mcp_host.startswith("localhost") else "http").strip().lower()
        mcp_port = int(os.environ.get("MCP_PORT", "8001"))

        raw_tokens = os.environ.get("MCP_ADITI_TOKEN", "")
        aditi_tokens = tuple(_parse_csv(raw_tokens))

        raw_hosts = _parse_csv(os.environ.get("MCP_ALLOWED_HOSTS", ""))
        allowed_hosts = raw_hosts or list(dict.fromkeys([mcp_host, "127.0.0.1:*", "localhost:*"]))

        raw_origins = _parse_csv(os.environ.get("MCP_ALLOWED_ORIGINS", ""))
        allowed_origins = raw_origins or list(
            dict.fromkeys([f"{mcp_scheme}://{mcp_host}", "http://127.0.0.1:*", "http://localhost:*"])
        )

        crm_url = os.environ.get("CRM_URL", "http://localhost:8000/api").strip().rstrip("/")
        if not crm_url.endswith("/api"):
            crm_url = f"{crm_url}/api"

        return cls(
            mcp_host=mcp_host,
            mcp_scheme=mcp_scheme,
            mcp_port=mcp_port,
            aditi_tokens=aditi_tokens,
            crm_url=crm_url,
            crm_read_token=os.environ.get("CRM_READ_TOKEN", "").strip(),
            crm_bot_email=os.environ.get("CRM_BOT_EMAIL", "").strip(),
            crm_bot_password=os.environ.get("CRM_BOT_PASSWORD", "").strip(),
            crm_timeout_seconds=float(os.environ.get("CRM_TIMEOUT_SECONDS", "10")),
            rate_limit_per_min=int(os.environ.get("MCP_RATE_LIMIT_PER_MIN", "60")),
            stateless_http=os.environ.get("MCP_STATELESS_HTTP", "false").strip().lower() == "true",
            log_file=os.environ.get("MCP_LOG_FILE", "").strip(),
            allowed_hosts=allowed_hosts,
            allowed_origins=allowed_origins,
        )
