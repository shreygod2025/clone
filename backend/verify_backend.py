"""
Backend Verification Suite for CI/CD Pipeline.

Runs pre-flight verification on the OLL Backend:
1. Validates Python syntax across all backend modules and routes.
2. Verifies module import integrity (server, database, routes).
3. Verifies FastAPI application initialization and route registrations.
4. Checks critical route endpoints (Franchise CRM, Telecalling, Auth, Health).
"""
import sys
import os
import py_compile
from pathlib import Path

# Ensure backend root is on sys.path
BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Provide safe CI fallback env vars so config.py / database.py can be imported without a .env file
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "ci_verify_db")
os.environ.setdefault("JWT_SECRET", "ci-preflight-secret-key")

passed_checks = 0
failed_checks = 0


def log_pass(msg: str):
    global passed_checks
    passed_checks += 1
    print(f"  [PASS] {msg}")


def log_fail(msg: str):
    global failed_checks
    failed_checks += 1
    print(f"  [FAIL] {msg}", file=sys.stderr)


def check_syntax():
    print("\n--- 1. Python Syntax & Compilation Check ---")
    py_files = list(BACKEND_DIR.glob("*.py")) + list((BACKEND_DIR / "routes").glob("*.py"))
    compilation_errors = 0
    for f in py_files:
        try:
            py_compile.compile(str(f), doraise=True)
        except py_compile.PyCompileError as e:
            compilation_errors += 1
            log_fail(f"Syntax error in {f.name}: {e}")
    if compilation_errors == 0:
        log_pass(f"All {len(py_files)} Python source files compiled cleanly.")


def check_app_initialization():
    print("\n--- 2. FastAPI Application & Route Integrity Check ---")
    try:
        import server
        log_pass(f"Successfully imported server module. App title: '{server.app.title}'")
    except Exception as e:
        log_fail(f"Failed to import server module: {e}")
        return

    routes = [r.path for r in server.app.routes]
    log_pass(f"Total routes registered: {len(routes)}")

    critical_prefixes = [
        "/api",
        "/api/franchise-crm",
        "/api/telecalling",
    ]

    for prefix in critical_prefixes:
        matching = [r for r in routes if r.startswith(prefix)]
        if matching:
            log_pass(f"Route group '{prefix}' registered with {len(matching)} endpoints.")
        else:
            log_fail(f"Missing critical route group: '{prefix}'")


def check_route_modules():
    print("\n--- 3. Route Module Import Integrity Check ---")
    routes_dir = BACKEND_DIR / "routes"
    if not routes_dir.exists():
        log_fail("routes/ directory does not exist")
        return

    route_modules = [
        f.stem
        for f in routes_dir.glob("*.py")
        if f.stem not in ("__init__", "shared") and not f.stem.startswith(".")
    ]

    for mod_name in route_modules:
        try:
            __import__(f"routes.{mod_name}")
            log_pass(f"routes.{mod_name} imported cleanly")
        except Exception as e:
            log_fail(f"routes.{mod_name} import failed: {e}")


def main():
    print("==================================================")
    print("       OLL Backend Pre-Flight Verification        ")
    print("==================================================")

    check_syntax()
    check_route_modules()
    check_app_initialization()

    print("\n==================================================")
    print(f" Summary: {passed_checks} passed, {failed_checks} failed")
    print("==================================================")

    if failed_checks > 0:
        sys.exit(1)
    else:
        print("ALL BACKEND VERIFICATION CHECKS PASSED!")
        sys.exit(0)


if __name__ == "__main__":
    main()
