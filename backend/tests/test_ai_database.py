"""Run only against a disposable, migrated local database with synthetic users."""

import os
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest

DSN = os.getenv("AI_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="requires dedicated local Postgres")
TESTS = Path(__file__).resolve().parents[2] / "supabase" / "tests"


def connect():
    import psycopg
    from psycopg.conninfo import conninfo_to_dict

    assert conninfo_to_dict(DSN).get("host") in ("localhost", "127.0.0.1", "::1")
    return psycopg.connect(DSN, autocommit=True)


def transition(op, data):
    from psycopg.types.json import Jsonb

    with connect() as db:
        db.execute("set role service_role")
        return db.execute(
            "select public.ai_transition(%s,%s)", (op, Jsonb(data))
        ).fetchone()[0]


@pytest.mark.parametrize("path", sorted(TESTS.glob("ai_*.sql")), ids=lambda p: p.name)
def test_roles(path):
    with connect() as db:
        db.execute(path.read_text(encoding="utf-8-sig"))


@pytest.fixture
def request_data():
    actor = str(uuid4())
    with connect() as db:
        doc, revision = db.execute("""
            insert into public.documents(title, category, file_url, subject, status)
            values ('Admission', 'notes', 'https://example.invalid/test', 'Fixture', 'approved')
            returning id, ai_revision
        """).fetchone()
        try:
            yield {
                "actor_id": actor,
                "document_id": doc,
                "source_revision": str(revision),
                "feature": "rag_chat",
                "fingerprint": "synthetic",
                "tokens": 100,
                "client_request_id": str(uuid4()),
                "limits": {
                    "student": 1,
                    "index": 1,
                    "month": 100,
                    "rpm": 10,
                    "tpm": 100,
                    "rpd": 10,
                    "tpd": 100,
                    "sarvam_text_rate": 1,
                    "sarvam_embedding_rate": 4,
                    "sarvam_month_inr": 0.0001,
                    "sarvam_total_inr": 0.001,
                },
            }
        finally:
            db.execute("delete from public.ai_requests where document_id=%s", (doc,))
            db.execute("delete from public.documents where id=%s", (doc,))


def test_last_slot_and_once_only_settlement(request_data):
    other = dict(request_data, actor_id=str(uuid4()))
    with ProcessPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(transition, ["reserve"] * 2, [request_data, other]))
    assert sorted(r["state"] for r in results) == ["rate_limited", "reserved"]
    winner = next(i for i, r in enumerate(results) if r["state"] == "reserved")
    data = [request_data, other][winner]
    key = results[winner]["id"]
    assert transition("reserve", data)["repeat"]
    assert (
        transition("reserve", dict(data, fingerprint="different"))["error"]
        == "conflict"
    )
    params = {
        "id": key,
        "provider": "groq",
        "model": "test",
        "tokens": 100,
        "limits": data["limits"],
    }
    assert transition("dispatch", params)["attempt_number"] == 1
    assert transition("dispatch", params)["state"] == "rate_limited"
    transition("account", {"id": key, "attempt_number": 1, "tokens": 25})
    transition("account", {"id": key, "attempt_number": 1, "tokens": 0})
    assert transition("dispatch", dict(params, tokens=75))["attempt_number"] == 2
    transition("finish", {"id": key, "state": "cancelled"})
    assert transition("finish", {"id": key, "state": "success"})["state"] == "cancelled"
    with connect() as db:
        assert db.execute(
            "select charged_tokens,reserved_tokens from ai_requests where id=%s", (key,)
        ).fetchone() == (100, 0)
    retry = dict(
        data, client_request_id=str(uuid4()), limits={"student": 1, "month": 500}
    )
    assert transition("reserve", retry)["state"] == "rate_limited"


def test_refund_expiry_and_sarvam_ceiling(request_data):
    first = transition("reserve", request_data)
    transition("finish", {"id": first["id"], "state": "error"})
    second = transition("reserve", dict(request_data, client_request_id=str(uuid4())))
    with connect() as db:
        db.execute(
            "update ai_requests set expires_at=now() where id=%s", (second["id"],)
        )
    transition("reconcile", {})
    assert (
        transition("finish", {"id": second["id"], "state": "success"})["state"]
        == "interrupted"
    )
    third = transition("reserve", dict(request_data, client_request_id=str(uuid4())))
    params = {
        "id": third["id"],
        "provider": "sarvam",
        "model": "sarvam-105b",
        "tokens": 100,
        "limits": dict(request_data["limits"], month=500),
    }
    assert transition("dispatch", params)["attempt_number"] == 1
    assert transition("dispatch", params)["state"] == "rate_limited"
    with connect() as db:
        db.execute(
            "update ai_requests set expires_at=now() where id=%s", (third["id"],)
        )
    transition("reconcile", {})
    with connect() as db:
        assert db.execute(
            "select charged_tokens,state from ai_requests where id=%s", (third["id"],)
        ).fetchone() == (100, "interrupted")


@pytest.mark.parametrize("cap", ["sarvam_month_inr", "sarvam_total_inr"])
def test_sarvam_text_and_embeddings_contend_for_one_shared_cap(request_data, cap):
    limits = dict(request_data["limits"], month=2000, tpm=1000, tpd=1000)
    limits.update(sarvam_month_inr=0.001, sarvam_total_inr=0.001)
    limits[cap] = 0.0001
    with connect() as db:
        legacy_id = transition("reserve", dict(request_data, limits=limits))["id"]
        db.execute(
            """
            insert into public.ai_dispatches
                (request_id, attempt_number, provider, model, tokens, ceiling_rate)
            values (%s, 1, 'openai', 'legacy', 100, 1000000)
            """,
            (legacy_id,),
        )
        transition("finish", {"id": legacy_id, "state": "success"})

        candidates = []
        for feature, model, tokens in (
            ("rag_chat", "sarvam-105b-conversations", 100),
            ("embeddings", "embeddinggemma-2", 25),
        ):
            data = dict(
                request_data,
                actor_id=str(uuid4()),
                tokens=tokens,
                feature=feature,
                limits=limits,
            )
            key = transition("reserve", data)["id"]
            candidates.append(
                {
                    "id": key,
                    "provider": "sarvam",
                    "model": model,
                    "tokens": tokens,
                    "limits": limits,
                }
            )
        with ProcessPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(transition, ["dispatch"] * 2, candidates))
        winner = next(
            i for i, result in enumerate(results) if result == {"attempt_number": 1}
        )
        loser = candidates[1 - winner]
        denied = results[1 - winner]
        assert denied["state"] == "rate_limited"
        if cap == "sarvam_month_inr":
            assert datetime.fromisoformat(denied["reset_at"]).day == 1
        else:
            assert denied["reset_at"] is None

        assert transition("dispatch", dict(loser, provider="groq", model="test")) == {
            "attempt_number": 1
        }
        db.execute(
            """
            update public.ai_dispatches
            set created_at = (date_trunc('month', now() at time zone 'UTC')
                at time zone 'UTC') - interval '1 minute'
            where request_id = %s
            """,
            (candidates[winner]["id"],),
        )
        retry = transition("dispatch", loser)
        if cap == "sarvam_month_inr":
            assert retry == {"attempt_number": 2}
            assert db.execute(
                """
                select model, ceiling_rate from public.ai_dispatches
                where request_id in (%s, %s) and provider = 'sarvam' order by model
                """,
                (candidates[0]["id"], candidates[1]["id"]),
            ).fetchall() == [("embeddinggemma-2", 4), ("sarvam-105b-conversations", 1)]
        else:
            assert retry == {"state": "rate_limited", "reset_at": None}


def test_sarvam_dispatch_fails_closed(request_data):
    key = transition("reserve", request_data)["id"]
    params = {
        "id": key,
        "provider": "sarvam",
        "model": "sarvam-105b",
        "tokens": 100,
        "limits": request_data["limits"],
    }
    for provider in (None, "openai", "unknown"):
        assert transition("dispatch", dict(params, provider=provider)) == {
            "error": "invalid_provider"
        }
    for model in (None, "embeddinggemma-2", "unknown"):
        assert transition("dispatch", dict(params, model=model)) == {
            "error": "invalid_model"
        }
    for missing_key in ("sarvam_month_inr", "sarvam_total_inr", "sarvam_text_rate"):
        limits = dict(params["limits"])
        del limits[missing_key]
        assert (
            transition("dispatch", dict(params, limits=limits))["state"]
            == "rate_limited"
        )
    for invalid in (0, -1, "NaN", "Infinity"):
        limits = dict(params["limits"], sarvam_total_inr=invalid)
        assert (
            transition("dispatch", dict(params, limits=limits))["state"]
            == "rate_limited"
        )
    assert transition("dispatch", params) == {"attempt_number": 1}


def test_atomic_draft_and_revision_guard(request_data):
    actor = request_data["actor_id"]
    data = dict(
        request_data, feature="summary", limits=dict(request_data["limits"], admin=5)
    )
    with connect() as db:
        db.execute("insert into auth.users(id) values (%s)", (actor,))
        try:
            key = transition("reserve", data)["id"]
            dispatch = {
                "id": key,
                "provider": "groq",
                "model": "test",
                "tokens": 40,
                "limits": data["limits"],
            }
            transition("dispatch", dispatch)
            result = transition(
                "save", {"id": key, "model": "test", "draft": {"summary": "Fixture"}}
            )
            assert result["draft"]["source"] == "generated"
            assert result["draft"]["status"] == "draft"
            assert transition("reserve", data)["draft_id"] == result["draft"]["id"]
            assert (
                transition("finish", {"id": key, "state": "error"})["state"]
                == "success"
            )
            next_data = dict(data, client_request_id=str(uuid4()), tokens=60)
            second = transition("reserve", next_data)["id"]
            transition("dispatch", dict(dispatch, id=second))
            db.execute(
                "update documents set content_text='Replacement' where id=%s",
                (data["document_id"],),
            )
            assert (
                transition("dispatch", dict(dispatch, id=second))["error"] == "conflict"
            )
            assert (
                transition("save", {"id": second, "draft": {}})["error"] == "conflict"
            )
        finally:
            db.execute("delete from auth.users where id=%s", (actor,))


def test_history_dependency_over_real_roles(request_data, monkeypatch):
    from types import SimpleNamespace

    from app import ai_history
    from app.auth import verify_token
    from fastapi import Depends, FastAPI
    from fastapi.testclient import TestClient
    from psycopg import sql
    from psycopg.types.json import Jsonb

    # Test-only routes exercise FastAPI ownership without enabling chat.
    api = FastAPI()

    owner = Depends(ai_history.verified_history)

    @api.get("/{document_id}")
    def sessions(history=owner):
        return history.sessions()

    @api.delete("/{document_id}/{sid}")
    def delete(sid: str, history=owner):
        return history.delete(sid)

    def rpc(name, args):
        def execute():
            with connect() as db:
                db.execute("set role service_role")
                params = sql.SQL(",").join(
                    sql.SQL("{} => %s").format(sql.Identifier(k)) for k in args
                )
                query = sql.SQL("select to_jsonb(x) from public.{}({}) x").format(
                    sql.Identifier(name), params
                )
                result = db.execute(
                    query,
                    [Jsonb(v) if isinstance(v, list) else v for v in args.values()],
                ).fetchall()
                return SimpleNamespace(
                    data=result[0][0]
                    if name.startswith("delete")
                    else [row[0] for row in result]
                )

        return SimpleNamespace(execute=execute)

    monkeypatch.setattr(ai_history.supabase, "rpc", rpc)
    actor, doc = request_data["actor_id"], request_data["document_id"]
    revision = request_data["source_revision"]
    with connect() as db, TestClient(api) as client:
        db.execute("insert into auth.users(id) values (%s)", (actor,))
        try:
            assert client.get(f"/{doc}").status_code == 401
            history = ai_history.verified_history(doc, {"id": actor})
            sid = history.create(revision, "Fixture")["id"]
            history.append(sid, revision, "user", "Synthetic", [])
            assert len(history.messages(sid)) == 1
            api.dependency_overrides[verify_token] = lambda: {"id": str(uuid4())}
            assert client.get(f"/{doc}?user_id={actor}").json() == []
            assert not client.delete(f"/{doc}/{sid}").json()
            api.dependency_overrides[verify_token] = lambda: {"id": actor}
            assert len(client.get(f"/{doc}").json()) == 1
            db.execute("update documents set status='pending' where id=%s", (doc,))
            assert client.get(f"/{doc}").json() == []
            assert client.delete(f"/{doc}/{sid}").json()
        finally:
            db.execute("delete from auth.users where id=%s", (actor,))


def test_utc_reset_and_shared_student_burst(request_data):
    data = dict(request_data, tokens=10)
    limits = data["limits"]
    for i in range(5):
        key = transition("reserve", dict(data, client_request_id=str(uuid4())))["id"]
        transition(
            "dispatch",
            {
                "id": key,
                "provider": "groq",
                "model": "fixture",
                "tokens": 10,
                "limits": limits,
            },
        )
        transition("finish", {"id": key, "state": "success"})
        if i == 0:
            denied = transition("reserve", dict(data, client_request_id=str(uuid4())))
            tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
            assert datetime.fromisoformat(denied["reset_at"]) == datetime.combine(
                tomorrow, datetime.min.time(), timezone.utc
            )
            limits["student"] = 10
    denied = transition("reserve", dict(data, client_request_id=str(uuid4())))
    assert denied["state"] == "rate_limited"
    assert datetime.fromisoformat(denied["reset_at"]) <= datetime.now(
        timezone.utc
    ) + timedelta(minutes=1)
