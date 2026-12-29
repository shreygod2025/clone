# OLL Admin Panel Read-Only MCP Server

Standalone Python MCP (Model Context Protocol v2) server providing read-only AI access across **all OLL Admin Panel data & CRMs**:

- **Schools & B2B CRM:** `search_schools`, `get_school`, `list_followups`, `list_appointments`, `get_call_notes`
- **Student & Future Skills CRM:** `search_students`, `get_student`
- **Franchise & Edupreneur CRM:** `search_franchise_leads`, `get_franchise_lead`
- **Cross-CRM & Global Search:** `get_crm_summary`, `search_admin_data`
- **Admin Finance, Ops, HR & Analytics:** `get_admin_reports`, `list_orders_and_payments`, `list_expenses_and_salaries`, `list_support_and_tasks`, `list_team_educators_and_kpis`, `list_programs_and_events`
- **Full Admin Panel GET Catalog:** `list_admin_endpoints`, `read_admin_endpoint`
- **Gated Human-Confirmed Writes (optional, `MCP_ALLOW_WRITES=true`):** `propose_crm_write`, `confirm_crm_write` (two-step preview + single-use approval code + optional `MCP_WRITE_APPROVAL_PIN` known only to the human)

## Environment Variables

* `MCP_HOST` — Public hostname (e.g. `api.oll.co` or `localhost:8001`)
* `MCP_SCHEME` — `https` or `http`
* `MCP_PORT` — Port to listen on (default `8001`)
* `MCP_ACCESS_TOKEN` — Token A sent by the AI agent as `Authorization: Bearer <token>`
* `ADMIN_API_URL` — FastAPI backend API URL including `/api` (e.g. `http://127.0.0.1:8000/api`)
* `ADMIN_BOT_EMAIL` & `ADMIN_BOT_PASSWORD` — Read-only `aditi_bot@oll.co` credentials (auto-renews 72h JWT)
* `ADMIN_READ_TOKEN` — Optional static read-only JWT instead of bot credentials
* `ADMIN_API_TIMEOUT_SECONDS` — Timeout per backend request (default `10`)
* `MCP_RATE_LIMIT_PER_MIN` — Max tool calls per minute (default `60`)

## Security Model

1. **Two separate tokens:** `MCP_ACCESS_TOKEN` authenticates AI clients at `/mcp` (`admin:read` scope) and is never forwarded to the backend; `ADMIN_BOT_EMAIL`/`ADMIN_BOT_PASSWORD` (or `ADMIN_READ_TOKEN`) authenticates to the FastAPI backend as `aditi_bot` (`ReadOnlyGuardMiddleware` rejects all writes with `403`).
2. **Secret redaction & blocked paths:** Credential/export endpoints (`/admin/api-keys`, `/admin/db-backup`, `/admin/data-export`, `/gmail`, `/oauth`, etc.) are blocked and password/token/secret fields are stripped recursively.
3. **Rate limit & audit log:** `60` calls/min, `10s` timeout, and one JSON audit line per call omitting tokens and note bodies.

## Local Run & Tests

```powershell
cd mcp_server
Copy-Item .env.example .env
.\.venv\Scripts\python.exe server.py
```

```powershell
.\mcp_server\.venv\Scripts\python.exe -m pytest mcp_server/tests -v
```
