import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

# --- SlowAPI Imports ---
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

# Import the optimized documents router
from app import ai_admission, llm
from app.routers import (
    admin_analytics,
    ai_assistant,
    ai_content,
    ai_search,
    ai_tutor,
    documents,
    users,
)
from app.config import settings
import sentry_sdk
from app.db import supabase

def _safe_event(event, hint):
    # Exception messages, frame locals, HTTP breadcrumbs and URLs can all contain source text.
    safe = {key: event[key] for key in ("event_id", "timestamp", "level", "environment",
                                        "release", "platform") if key in event}
    exc = hint.get("exc_info")
    safe["message"] = exc[0].__name__ if exc and exc[0] else "Backend error"
    return safe


if settings.SENTRY_DSN:
    sentry_sdk.init(
        dsn=settings.SENTRY_DSN,
        send_default_pii=False,
        max_request_body_size="never",
        include_local_variables=False,
        traces_sample_rate=0.0,
        before_send=_safe_event,
    )

# Force Python to read your .env file locally (Render will use its own environment variables)
load_dotenv()

if not os.getenv("SUPABASE_URL") or not os.getenv("SUPABASE_KEY"):
    raise RuntimeError("SUPABASE_URL and SUPABASE_KEY are required environment variables")

def get_real_ip(request: Request) -> str:
    # Only the ASGI server may resolve headers from trusted proxy peers.
    return request.client.host if request.client else "unknown"

limiter = Limiter(key_func=get_real_ip)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        await llm.close_client()


app = FastAPI(
    lifespan=lifespan,
    title="Academic Portal API",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limit_response(request: Request, exc: RateLimitExceeded):
    if hasattr(request.state, "ai_actor"):
        from fastapi.responses import JSONResponse
        error = ai_admission.throttled()
        return JSONResponse({"detail": error.detail}, status_code=429, headers=error.headers)
    return _rate_limit_exceeded_handler(request, exc)

# CORS Configuration: Allow frontend to communicate with backend
origins=settings.CORS_ORIGINS

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    # PUT is here for the AI-content draft endpoint; every other write is POST or PATCH.
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
    expose_headers=["Retry-After", "X-RateLimit-Reset"],
)

# Mount the routers
app.include_router(documents.router, prefix="/api/v1/documents", tags=["Documents"])
# Shares the documents prefix but stays a separate module to keep documents.py
# from growing further. Included *after* it so FastAPI still resolves the
# existing /bulk-status and /{document_id}/status routes first.
app.include_router(ai_content.router, prefix="/api/v1/documents", tags=["AI Content"])
app.include_router(ai_tutor.router, prefix="/api/v1/ai", tags=["Tutor Lab"])
app.include_router(ai_search.router, prefix="/api/v1/ai", tags=["AI Search"])
app.include_router(ai_assistant.router, prefix="/api/v1/ai", tags=["AI Assistant"])
app.include_router(admin_analytics.router, prefix="/api/v1/admin", tags=["Admin"])
app.include_router(users.router, prefix="/api/v1/users", tags=["Users"])

@app.get("/ping", tags=["Health"])
@app.get("/api/v1/ping", tags=["Health"])
@limiter.limit("120/minute")
async def ping(request: Request):
    """Ultra-fast keep-alive and pre-warm probe without database roundtrip."""
    return {"status": "awake", "version": "1.0.0"}


@app.get("/health", tags=["Health"])
@limiter.limit("20/minute")
async def health_check(request: Request):
    try:
        supabase.table("subjects").select("id", count="exact").limit(1).execute()
        db_status = "ok"
    except Exception:
        db_status = "error"

    return {
        "status": "healthy" if db_status == "ok" else "unhealthy", 
        "version": "1.0.0", 
        "database": db_status
    }
