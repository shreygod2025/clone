"""Configuration loading for the OLL Admin Panel MCP server."""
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


def _env_first(*names: str, default: str = "") -> str:
    for name in names:
        val = os.environ.get(name)
        if val is not None and val.strip() != "":
            return val.strip()
    return default


@dataclass(frozen=True)
class MCPConfig:
    mcp_host: str
    mcp_scheme: str
    mcp_port: int
    access_tokens: tuple[str, ...]
    admin_api_url: str
    admin_read_token: str
    admin_bot_email: str
    admin_bot_password: str
    admin_timeout_seconds: float
    rate_limit_per_min: int
    stateless_http: bool
    log_file: str
    allow_writes: bool = False
    admin_write_token: str = ""
    admin_write_bot_email: str = ""
    admin_write_bot_password: str = ""
    write_confirm_ttl_seconds: int = 300
    public_api_origin: str = ""
    allowed_hosts: list[str] = field(default_factory=list)
    allowed_origins: list[str] = field(default_factory=list)

    @property
    def issuer_url(self) -> str:
        return f"{self.mcp_scheme}://{self.mcp_host}"

    @property
    def resource_server_url(self) -> str:
        return f"{self.mcp_scheme}://{self.mcp_host}/mcp"

    @property
    def resolved_public_origin(self) -> str:
        if self.public_api_origin:
            return self.public_api_origin.rstrip("/")
        if self.mcp_host and not self.mcp_host.startswith(("127.", "localhost")):
            return f"{self.mcp_scheme}://{self.mcp_host}".rstrip("/")
        if self.admin_api_url.startswith(("http://", "https://")):
            from urllib.parse import urlparse

            parsed = urlparse(self.admin_api_url)
            if parsed.netloc and not parsed.netloc.startswith(("127.", "localhost")):
                return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        return self.issuer_url.rstrip("/")

    @property
    def write_auth_configured(self) -> bool:
        return bool(self.admin_write_token or (self.admin_write_bot_email and self.admin_write_bot_password))

    @classmethod
    def from_env(cls) -> "MCPConfig":
        mcp_host = os.environ.get("MCP_HOST", "127.0.0.1:8001").strip()
        mcp_scheme = os.environ.get(
            "MCP_SCHEME",
            "https" if "." in mcp_host and not mcp_host.startswith("127.") and not mcp_host.startswith("localhost") else "http",
        ).strip().lower()
        mcp_port = int(os.environ.get("MCP_PORT", "8001"))

        raw_tokens = _env_first("MCP_ACCESS_TOKEN", "MCP_ADITI_TOKEN")
        access_tokens = tuple(_parse_csv(raw_tokens))

        raw_hosts = _parse_csv(os.environ.get("MCP_ALLOWED_HOSTS", ""))
        allowed_hosts = raw_hosts or list(dict.fromkeys([mcp_host, "127.0.0.1:*", "localhost:*"]))

        raw_origins = _parse_csv(os.environ.get("MCP_ALLOWED_ORIGINS", ""))
        allowed_origins = raw_origins or list(
            dict.fromkeys([f"{mcp_scheme}://{mcp_host}", "http://127.0.0.1:*", "http://localhost:*"])
        )

        admin_api_url = _env_first("ADMIN_API_URL", "CRM_URL", default="http://127.0.0.1:8000/api").rstrip("/")
        if not admin_api_url.endswith("/api"):
            admin_api_url = f"{admin_api_url}/api"

        return cls(
            mcp_host=mcp_host,
            mcp_scheme=mcp_scheme,
            mcp_port=mcp_port,
            access_tokens=access_tokens,
            admin_api_url=admin_api_url,
            admin_read_token=_env_first("ADMIN_READ_TOKEN", "CRM_READ_TOKEN"),
            admin_bot_email=_env_first("ADMIN_BOT_EMAIL", "CRM_BOT_EMAIL"),
            admin_bot_password=_env_first("ADMIN_BOT_PASSWORD", "CRM_BOT_PASSWORD"),
            admin_timeout_seconds=float(_env_first("ADMIN_API_TIMEOUT_SECONDS", "CRM_TIMEOUT_SECONDS", default="10")),
            rate_limit_per_min=int(os.environ.get("MCP_RATE_LIMIT_PER_MIN", "60")),
            stateless_http=os.environ.get("MCP_STATELESS_HTTP", "false").strip().lower() == "true",
            log_file=os.environ.get("MCP_LOG_FILE", "").strip(),
            allow_writes=os.environ.get("MCP_ALLOW_WRITES", "false").strip().lower() == "true",
            admin_write_token=_env_first("ADMIN_WRITE_TOKEN"),
            admin_write_bot_email=_env_first("ADMIN_WRITE_BOT_EMAIL"),
            admin_write_bot_password=_env_first("ADMIN_WRITE_BOT_PASSWORD"),
            write_confirm_ttl_seconds=max(30, int(os.environ.get("MCP_WRITE_CONFIRM_TTL_SECONDS", "300"))),
            public_api_origin=_env_first("ADMIN_PUBLIC_ORIGIN", "PUBLIC_API_ORIGIN"),
            allowed_hosts=allowed_hosts,
            allowed_origins=allowed_origins,
        )
