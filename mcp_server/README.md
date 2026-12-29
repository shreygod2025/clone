# OLL CRM Read-Only MCP Server

Standalone Python MCP (Model Context Protocol v2) server providing read-only AI access across **all OLL CRM modules**:

- **Schools & B2B CRM:** `search_schools`, `get_school`, `list_followups`, `list_appointments`, `get_call_notes`
- **Student & Future Skills CRM:** `search_students`, `get_student`
- **Franchise & Edupreneur CRM:** `search_franchise_leads`, `get_franchise_lead`
- **Cross-CRM Snapshot:** `get_crm_summary`

## Security Model

1. **Two separate tokens:**
   - **Token A (`MCP_ADITI_TOKEN`):** Authenticates AI clients (e.g. Aditi) at `/mcp` (`crm:read` scope). Never forwarded to the CRM.
   - **Token B (`CRM_READ_TOKEN` or `CRM_BOT_EMAIL` + `CRM_BOT_PASSWORD`):** Authenticates the MCP server to the FastAPI CRM using the `aditi_bot` read-only account (`ReadOnlyGuardMiddleware` rejects all `POST`/`PUT`/`PATCH`/`DELETE` requests with HTTP `403`).
2. **Allow-listed fields only:** Every tool projects an explicit allow-list of fields.
3. **Rate limit & timeout:** `60` calls/min (configurable) and `10s` CRM timeout.
4. **Audit log:** One JSON line per call (`ts_ist`, `tool`, `input`, `result_count`, `ok`, `duration_ms`, `error`), omitting tokens and note bodies.
5. **Fail-loud errors:** Never returns `[]` when the CRM fails or expires (`"CRM login expired"`, `"CRM is not answering"`, `"School not found"`).

## Local Run

```powershell
cd mcp_server
Copy-Item .env.example .env
# Edit .env and set MCP_ADITI_TOKEN and CRM_BOT_PASSWORD (or CRM_READ_TOKEN)
.\.venv\Scripts\python.exe server.py
```

Endpoints:
- `POST/GET /mcp` — Streamable HTTP MCP endpoint (requires `Authorization: Bearer <MCP_ADITI_TOKEN>`)
- `GET /health` — Health check

## Tests

```powershell
.\mcp_server\.venv\Scripts\python.exe -m pytest mcp_server/tests -v
```
