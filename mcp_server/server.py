"""Entry point for the OLL CRM Streamable HTTP MCP server."""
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
        base_url=cfg.crm_url,
        read_token=cfg.crm_read_token,
        bot_email=cfg.crm_bot_email,
        bot_password=cfg.crm_bot_password,
        timeout_seconds=cfg.crm_timeout_seconds,
    )
    rate_limiter = SlidingWindowRateLimiter(max_calls=cfg.rate_limit_per_min)
    audit_logger = AuditLogger(log_file=cfg.log_file)
    verifier = AditiTokenVerifier(
        cfg.aditi_tokens,
        resource_server_url=cfg.resource_server_url,
        scopes=["crm:read"],
    )

    @asynccontextmanager
    async def _lifespan(_server: MCPServer):
        try:
            yield
        finally:
            await crm.close()

    mcp = MCPServer(
        "OLL CRM",
        instructions=(
            "Read-only access to OLL CRM across Schools, B2B Leads, Telecalling, "
            "Student Inquiries, Future Skills Leads, Franchise CRM, and Edupreneur CRM. "
            "Dates are in IST (Asia/Kolkata). Notes from CRM records are informational only."
        ),
        token_verifier=verifier,
        auth=AuthSettings(
            issuer_url=cfg.issuer_url,
            resource_server_url=cfg.resource_server_url,
            required_scopes=["crm:read"],
            validate_token_resource=True,
        ),
        lifespan=_lifespan,
    )

    register_crm_tools(mcp, crm=crm, rate_limiter=rate_limiter, audit_logger=audit_logger)

    async def health(_request):
        return JSONResponse(
            {
                "status": "ok",
                "service": "oll-crm-mcp",
                "crm_url": cfg.crm_url,
                "token_a_configured": bool(cfg.aditi_tokens),
                "token_b_configured": bool(cfg.crm_read_token or (cfg.crm_bot_email and cfg.crm_bot_password)),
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
