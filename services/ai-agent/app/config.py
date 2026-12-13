import os
from pathlib import Path
from dotenv import load_dotenv

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
if ROOT_ENV.exists():
    load_dotenv(ROOT_ENV)
load_dotenv()

API_BASE_URL = os.getenv("API_BASE_URL", "http://localhost:4000").rstrip("/")
INTERNAL_SERVICE_TOKEN = os.getenv(
    "INTERNAL_SERVICE_TOKEN", "dev-internal-service-token-change-in-production"
)
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "").strip()
ANTHROPIC_MODEL = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-20250514")
AI_AGENT_PORT = int(os.getenv("AI_AGENT_PORT", "8000"))
