import asyncio
from fastapi import Request, HTTPException, Depends
from supabase import create_client, Client
import httpx
import os
import json
import base64
from jose import jwt

SUPABASE_URL = os.getenv("SUPABASE_URL") 
SUPABASE_KEY = os.getenv("SUPABASE_KEY")

from app.db import supabase

async def verify_token(request: Request):
    auth_header = request.headers.get("Authorization")
    if not auth_header or not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authentication token")
    
    token = auth_header.split(" ")[1]

    try:
        async with httpx.AsyncClient() as client:
            response = await client.get(
                f"{SUPABASE_URL}/auth/v1/user",
                headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {token}"}
            )
    except httpx.RequestError:
        raise HTTPException(503, "Authentication unavailable.") from None
    if response.status_code >= 500:
        raise HTTPException(503, "Authentication unavailable.")
    
    if response.status_code != 200:
        raise HTTPException(status_code=401, detail="Could not validate credentials")
    
    user_data = response.json()
    
    
    if user_data.get("email") and not user_data.get("email_confirmed_at"):
        raise HTTPException(
            status_code=403, 
            detail="Account restricted: Email verification required. Please check your inbox."
        )
    
    
    user_data["raw_jwt"] = token 
    
    return user_data


def assert_aal2(user: dict) -> None:
    """
    Decode the raw JWT and assert the session has AAL2 (MFA verified).
    Raises HTTPException 403 if it does not.
    """
    token = user.get("raw_jwt")
    if not token:
        # SECURE: Fail immediately if the token is missing. No bypass allowed.
        raise HTTPException(status_code=401, detail="Authentication token required for MFA validation.")
        
    try:
        # Decode the payload to check AAL claim (token validity already verified by Supabase API in verify_token)
        payload = jwt.get_unverified_claims(token)
        
        # SECURE: Strictly enforce AAL2
        if payload.get("aal") != "aal2":
            raise HTTPException(
                status_code=403, 
                detail="This action requires Authenticator MFA (AAL2). Please verify at /portal-admin."
            )
    except HTTPException:
        raise
    except Exception:
        # Token parser messages may include credentials.
        raise HTTPException(status_code=401, detail="Invalid or tampered token")


async def verify_admin(user: dict = Depends(verify_token)):
    
    user_id = user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid user token structure")

    # 1. Check if user belongs to the admins table
    try:
        db_response = await asyncio.to_thread(
            lambda: supabase.table("admins").select("id").eq("user_id", user_id).execute()
        )
        if not db_response.data:
            raise HTTPException(status_code=403, detail="Access Denied: Not authorized as an administrator.")
    except HTTPException:
        raise
    except Exception:
        # Avoid recording database exceptions with user identifiers.
        raise HTTPException(status_code=500, detail="Authorization check failed due to an internal error.")

    # 2. STRICT AAL2 (MFA) VERIFICATION
    assert_aal2(user)

    return user
