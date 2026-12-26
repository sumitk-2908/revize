import json
from functools import lru_cache
from typing import Annotated, Any

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

class Settings(BaseSettings):
    APP_NAME: str = "Academic Portal API"
    APP_ENV: str = "development"
    DEBUG: bool = False
    DATABASE_URL: str
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    CORS_ORIGINS: Annotated[list[str], NoDecode] = [
        "http://localhost:3000",
        "https://revize-in.vercel.app",
        "https://academic-portal-git-beta-sumitk2408-s-projects.vercel.app",
    ]
    SENTRY_DSN: str | None = None

    # Primary OpenAI-compatible LLM provider (default: AgentRouter + DeepSeek V4.1 Flash).
    # Optional: with no LLM keys set, app.llm returns None and AI features ship dark.
    LLM_API_KEY: str | None = None
    LLM_BASE_URL: str = "https://agentrouter.com/v1"
    LLM_MODEL_FAST: str = "deepseek-v4.1-flash"
    LLM_MODEL_STRONG: str = "deepseek-v4.1-flash"
    # Higher input budget for long-context models (e.g. DeepSeek V4.1 Flash 1M ctx).
    # Groq requests are automatically clamped to 20,000 chars in app.llm for its 8K TPM tier.
    LLM_MAX_INPUT_CHARS: int = 80_000

    # Groq provider (kept fully supported as secondary or standalone provider).
    # Both defaults support Groq's strict structured outputs (constrained decoding).
    GROQ_API_KEY: str | None = None
    LLM_GROQ_MODEL_FAST: str = "openai/gpt-oss-20b"
    LLM_GROQ_MODEL_STRONG: str = "openai/gpt-oss-120b"

    # Optional third OpenAI-compatible fallback (Gemini, Cerebras, Mistral, OpenRouter).
    LLM_FALLBACK_API_KEY: str | None = None
    LLM_FALLBACK_BASE_URL: str | None = None
    LLM_FALLBACK_MODEL: str | None = None

    # Optional embeddings provider for hybrid semantic + FTS search (pgvector).
    # When unset, search and RAG gracefully use PostgreSQL FTS / BM25 ranking.
    EMBEDDINGS_API_KEY: str | None = None
    EMBEDDINGS_BASE_URL: str | None = None
    EMBEDDINGS_MODEL: str = "text-embedding-3-small"
    EMBEDDINGS_DIMENSIONS: int = 1536

    # Server-side daily request quota per signed-in user for live student AI calls.
    AI_DAILY_REQUEST_LIMIT_PER_USER: int = 40
    AI_MONTHLY_TOKEN_BUDGET: int = 5_000_000

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: Any) -> Any:
        """Accept a JSON array, a bare JSON string, or a comma-separated list.

        The env/dotenv source passes the raw value through untouched (NoDecode),
        since a plain comma-separated string would otherwise fail JSON decoding
        before this validator ever runs.
        """
        if isinstance(value, str):
            try:
                parsed = json.loads(value)
            except json.JSONDecodeError:
                parsed = [origin.strip() for origin in value.split(",") if origin.strip()]
            if isinstance(parsed, str):
                parsed = [parsed]
            return parsed
        return value

@lru_cache
def get_settings() -> Settings:
    return Settings()

settings = get_settings()