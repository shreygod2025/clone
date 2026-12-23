"""
Central configuration module — all environment variables and constants.
"""
import os
import secrets
import logging
from dotenv import load_dotenv
from pathlib import Path

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# ── MongoDB ─────────────────────────────────────────────────────────────
MONGO_URL: str = os.environ['MONGO_URL']
DB_NAME: str = os.environ['DB_NAME']

# ── JWT Auth ─────────────────────────────────────────────────────────────
JWT_SECRET: str = os.environ.get('JWT_SECRET', '')
if not JWT_SECRET:
    JWT_SECRET = secrets.token_hex(32)
    logging.warning("JWT_SECRET not set — using ephemeral key (sessions won't survive restarts)")

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

# ── Cashfree ─────────────────────────────────────────────────────────────
CASHFREE_APP_ID: str = os.getenv("CASHFREE_APP_ID", "")
CASHFREE_SECRET_KEY: str = os.getenv("CASHFREE_SECRET_KEY", "")
CASHFREE_ENVIRONMENT: str = os.getenv("CASHFREE_ENVIRONMENT", "SANDBOX")
CASHFREE_API_VERSION = "2023-08-01"

# ── Email ─────────────────────────────────────────────────────────────────
RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")
SENDER_EMAIL = "OLL Team <no-reply@oll.co>"
REPLY_TO_EMAIL = "info@oll.co"

# ── Cloudinary ────────────────────────────────────────────────────────────
CLOUDINARY_CLOUD_NAME: str = os.getenv("CLOUDINARY_CLOUD_NAME", "")
CLOUDINARY_API_KEY: str = os.getenv("CLOUDINARY_API_KEY", "")
CLOUDINARY_API_SECRET: str = os.getenv("CLOUDINARY_API_SECRET", "")

# ── Cloudflare R2 / Object Storage ────────────────────────────────────────
STORAGE_ENDPOINT: str = (
    os.getenv("STORAGE_ENDPOINT") or os.getenv("CLOUDFLARE_R2_ENDPOINT_URL") or ""
).strip()
STORAGE_ACCESS_KEY_ID: str = (
    os.getenv("STORAGE_ACCESS_KEY_ID") or os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID") or ""
).strip()
STORAGE_SECRET_ACCESS_KEY: str = (
    os.getenv("STORAGE_SECRET_ACCESS_KEY") or os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY") or ""
).strip()
STORAGE_TOKEN: str = (
    os.getenv("STORAGE_TOKEN") or os.getenv("CLOUDFLARE_R2_API_TOKEN") or ""
).strip()
STORAGE_BUCKET: str = (
    os.getenv("STORAGE_BUCKET")
    or os.getenv("CLOUDFLARE_R2_BUCKET_NAME")
    or ("oll-admin" if (STORAGE_ENDPOINT and STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY) else "")
).strip()
STORAGE_PUBLIC_URL: str = (
    os.getenv("STORAGE_PUBLIC_URL") or os.getenv("CLOUDFLARE_R2_PUBLIC_URL") or ""
).strip()
CLOUDFLARE_R2_ACCOUNT_ID: str = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "").strip()
if not CLOUDFLARE_R2_ACCOUNT_ID and ".r2.cloudflarestorage.com" in STORAGE_ENDPOINT:
    CLOUDFLARE_R2_ACCOUNT_ID = STORAGE_ENDPOINT.split("://")[-1].split(".")[0]

# ── Frontend URL ─────────────────────────────────────────────────────────
FRONTEND_URL: str = os.getenv("FRONTEND_URL", "https://camp-lead-capture.preview.emergentagent.com")

# ── Payment Sync ──────────────────────────────────────────────────────────
PAYMENT_SYNC_ENABLED: bool = os.getenv("PAYMENT_SYNC_ENABLED", "true").lower() == "true"
PAYMENT_SYNC_INTERVAL_MINUTES: int = int(os.getenv("PAYMENT_SYNC_INTERVAL_MINUTES", "60"))

# ── OTP Security ─────────────────────────────────────────────────────────
OTP_EXPIRE_MINUTES = 10
OTP_MAX_ATTEMPTS = 5          # block after N wrong guesses
OTP_LOCKOUT_MINUTES = 15      # lock phone for this long after max attempts
OTP_SEND_COOLDOWN_SECONDS = 30  # minimum gap between two OTP sends to same phone


# ── Settings Object ───────────────────────────────────────────────────────
class Settings:
    PROJECT_NAME: str = "OLL Learning Platform API"
    VERSION: str = "2.0.0"
    API_V1_STR: str = "/api"
    MONGO_URL: str = MONGO_URL
    DB_NAME: str = DB_NAME
    JWT_SECRET: str = JWT_SECRET
    ALGORITHM: str = ALGORITHM
    ACCESS_TOKEN_EXPIRE_HOURS: int = ACCESS_TOKEN_EXPIRE_HOURS
    CORS_ORIGINS: list = ["*"]
    RESEND_API_KEY: str = RESEND_API_KEY
    SENDER_EMAIL: str = SENDER_EMAIL
    CASHFREE_APP_ID: str = CASHFREE_APP_ID
    CASHFREE_SECRET_KEY: str = CASHFREE_SECRET_KEY
    CASHFREE_ENVIRONMENT: str = CASHFREE_ENVIRONMENT
    CLOUDINARY_CLOUD_NAME: str = CLOUDINARY_CLOUD_NAME
    CLOUDINARY_API_KEY: str = CLOUDINARY_API_KEY
    CLOUDINARY_API_SECRET: str = CLOUDINARY_API_SECRET
    STORAGE_ENDPOINT: str = STORAGE_ENDPOINT
    STORAGE_ACCESS_KEY_ID: str = STORAGE_ACCESS_KEY_ID
    STORAGE_SECRET_ACCESS_KEY: str = STORAGE_SECRET_ACCESS_KEY
    STORAGE_TOKEN: str = STORAGE_TOKEN
    STORAGE_BUCKET: str = STORAGE_BUCKET
    STORAGE_PUBLIC_URL: str = STORAGE_PUBLIC_URL
    CLOUDFLARE_R2_ACCOUNT_ID: str = CLOUDFLARE_R2_ACCOUNT_ID
    FRONTEND_URL: str = FRONTEND_URL


settings = Settings()

