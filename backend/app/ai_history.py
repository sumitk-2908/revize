"""Owner-bound storage dependency. Only server code may append assistant turns."""

from dataclasses import dataclass
from typing import Annotated
from uuid import UUID

from app.auth import verify_token
from app.db import supabase
from fastapi import Depends, HTTPException


@dataclass(frozen=True)
class History:
    actor_id: UUID
    document_id: int

    def _call(self, name, **params):
        try:
            return (
                supabase.rpc(
                    name,
                    {
                        "p_user_id": str(self.actor_id),
                        "p_document_id": self.document_id,
                        **params,
                    },
                )
                .execute()
                .data
            )
        except Exception:  # noqa: BLE001 - never expose database errors or content
            raise HTTPException(503, "AI history unavailable.") from None

    def sessions(self):
        return self._call("list_ai_chat_sessions")

    def messages(self, session_id: UUID):
        return self._call("list_ai_chat_messages", p_session_id=str(session_id))

    def create(self, revision: UUID, title: str):
        rows = self._call(
            "create_ai_chat_session", p_source_revision=str(revision), p_title=title
        )
        if not rows:
            raise HTTPException(404, "Document unavailable.")
        return rows[0]

    def append(
        self, session_id: UUID, revision: UUID, role: str, content: str, citations: list
    ):
        rows = self._call(
            "append_ai_chat_message",
            p_session_id=str(session_id),
            p_source_revision=str(revision),
            p_role=role,
            p_content=content,
            p_citations=citations,
        )
        if not rows:
            raise HTTPException(404, "Session unavailable.")
        return rows[0]

    def delete(self, session_id: UUID):
        return self._call("delete_ai_chat_session", p_session_id=str(session_id))


def verified_history(
    document_id: int, user: Annotated[dict, Depends(verify_token)]
) -> History:
    try:
        return History(UUID(user["id"]), document_id)
    except (KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(401, "Invalid account.") from None
