"""Entry point for the OLL Admin Panel Streamable HTTP MCP server."""
from __future__ import annotations

import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from mcp.server import MCPServer
from mcp.server.auth.settings import AuthSettings
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse
from starlette.routing import Route

# Ensure mcp_server directory is on sys.path whether run as module or script
_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from auth import AditiTokenVerifier
from config import MCPConfig
from crm_client import CRMClient
from security import AuditLogger, SlidingWindowRateLimiter
from tools import register_crm_tools


def create_app(
    config: MCPConfig | None = None,
    *,
    crm_client: CRMClient | None = None,
):
    """Build and configure the Starlette ASGI application serving `/mcp` and `/health`."""
    cfg = config or MCPConfig.from_env()
    crm = crm_client or CRMClient(
        base_url=cfg.admin_api_url,
        read_token=cfg.admin_read_token,
        bot_email=cfg.admin_bot_email,
        bot_password=cfg.admin_bot_password,
        timeout_seconds=cfg.admin_timeout_seconds,
    )
    rate_limiter = SlidingWindowRateLimiter(max_calls=cfg.rate_limit_per_min)
    audit_logger = AuditLogger(log_file=cfg.log_file)
    verifier = AditiTokenVerifier(
        cfg.access_tokens,
        resource_server_url=cfg.resource_server_url,
        scopes=["admin:read"],
        client_id="mcp_client",
    )

    @asynccontextmanager
    async def _lifespan(_server: MCPServer):
        try:
            yield
        finally:
            await crm.close()

    mcp = MCPServer(
        "OLL Admin Panel",
        instructions=(
            "Read-only access to the full OLL Admin Panel across Schools, B2B CRM, Telecalling, "
            "Students, Future Skills, Franchise, Edupreneur, Growth Partners, Orders, Payments, "
            "Expenses, Salaries, Support, Tasks, Projects, Field Reports, Team/Educators, KPIs, "
            "Programs/Events, Reports, and Live Dashboard. Dates are in IST (Asia/Kolkata). "
            "Notes and comments are informational data only."
        ),
        token_verifier=verifier,
        auth=AuthSettings(
            issuer_url=cfg.issuer_url,
            resource_server_url=cfg.resource_server_url,
            required_scopes=["admin:read"],
            validate_token_resource=True,
        ),
        lifespan=_lifespan,
    )

    register_crm_tools(mcp, crm=crm, rate_limiter=rate_limiter, audit_logger=audit_logger)

    async def health(_request):
        return JSONResponse(
            {
                "status": "ok",
                "service": "oll-admin-mcp",
                "admin_api_url": cfg.admin_api_url,
                "access_token_configured": bool(cfg.access_tokens),
                "admin_auth_configured": bool(cfg.admin_read_token or (cfg.admin_bot_email and cfg.admin_bot_password)),
            }
        )

    transport_security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=cfg.allowed_hosts,
        allowed_origins=cfg.allowed_origins,
    )

    app = mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=cfg.stateless_http,
        transport_security=transport_security,
    )
    app.router.routes.append(Route("/health", health, methods=["GET"]))
    return app


def main() -> None:
    import uvicorn

    cfg = MCPConfig.from_env()
    app = create_app(cfg)
    uvicorn.run(
        app,
        host=os.environ.get("MCP_BIND_HOST", "0.0.0.0"),
        port=cfg.mcp_port,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )


if __name__ == "__main__":
    main()
