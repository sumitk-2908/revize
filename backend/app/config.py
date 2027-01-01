import json
from functools import lru_cache
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field, field_validator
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

    # Both defaults support Groq's strict structured outputs (constrained decoding).
    GROQ_API_KEY: str | None = None
    LLM_GROQ_MODEL_FAST: str = "openai/gpt-oss-20b"
    LLM_GROQ_MODEL_STRONG: str = "openai/gpt-oss-120b"

    # Only explicitly selected workloads may send inputs to Sarvam.
    SARVAM_ENABLED: bool = False
    SARVAM_API_KEY: str | None = None
    SARVAM_TASKS: frozenset[Literal[
        "summary", "flashcards", "quiz", "triage", "rag_chat",
        "tutor_explain", "tutor_practice", "tutor_grade",
    ]] = frozenset()
    SARVAM_FALLBACK_ENABLED: bool = False
    SARVAM_MONTHLY_BUDGET_INR: float = Field(0, ge=0, allow_inf_nan=False)
    SARVAM_TOTAL_BUDGET_INR: float = Field(0, ge=0, allow_inf_nan=False)
    SARVAM_TEXT_MAX_INR_PER_MILLION: float = Field(25, ge=25, allow_inf_nan=False)
    SARVAM_EMBEDDING_MAX_INR_PER_MILLION: float = Field(2, ge=2, allow_inf_nan=False)
    EMBEDDINGS_ENABLED: bool = False
    EMBEDDINGS_MODEL_VERSION: str = Field("v1", pattern=r"^[a-zA-Z0-9._-]{1,64}$")

    AI_TRIAGE_ENABLED: bool = False
    # Server-side daily request quota per signed-in user for live student AI calls.
    AI_CHAT_ENABLED: bool = False
    AI_TUTOR_ENABLED: bool = False
    AI_GRADING_ENABLED: bool = False
    AI_HYBRID_SEARCH_ENABLED: bool = False
    AI_SEARCH_PILOT_USER_IDS: frozenset[UUID] = frozenset()
    AI_DAILY_REQUEST_LIMIT_PER_USER: int = 5
    AI_SEARCH_DAILY_LIMIT_PER_USER: int = 30
    AI_SEARCH_RPM_PER_USER: int = 10
    AI_ADMIN_DAILY_LIMIT: int = 20
    AI_INDEX_DAILY_LIMIT: int = 20
    AI_GROQ_RPM: int = 10
    AI_GROQ_RPD: int = 100
    AI_GROQ_TPM: int = 8_000
    AI_GROQ_TPD: int = 200_000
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
