"""Run the tutor practice RPC against a disposable, migrated local database."""

from uuid import uuid4

import pytest
from test_ai_database import DSN, connect

pytestmark = pytest.mark.skipif(not DSN, reason="requires dedicated local Postgres")

ITEMS = [
    {"prompt": "Explain inertia.", "rubric_points": ["Describe the role of force."]}
]
MISSING = {"error": "missing"}


@pytest.fixture
def practice_db():
    actor, other_actor = uuid4(), uuid4()
    with connect() as db, db.transaction(force_rollback=True):
        db.execute("insert into auth.users(id) values (%s), (%s)", (actor, other_actor))
        document, other_document = db.execute("""
            insert into public.documents(title, category, file_url, subject, status)
            values ('Inertia', 'notes', 'https://example.invalid/inertia', 'Fixture', 'approved'),
                   ('Force', 'notes', 'https://example.invalid/force', 'Fixture', 'approved')
            returning id, ai_revision
        """).fetchall()
        yield db, actor, other_actor, document, other_document


def practice(db, actor, document, practice_id, items=None):
    from psycopg.types.json import Jsonb

    args = (actor, *document, practice_id)
    if items is None:
        return db.execute(
            "select public.ai_tutor_practice(%s, %s, %s, %s)", args
        ).fetchone()[0]
    return db.execute(
        "select public.ai_tutor_practice(%s, %s, %s, %s, %s)", (*args, Jsonb(items))
    ).fetchone()[0]


@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_practice_is_service_role_only(practice_db, role):
    from psycopg import sql
    from psycopg.errors import InsufficientPrivilege

    db, actor, _, document, _ = practice_db
    practice_id = uuid4()
    db.execute("set local role service_role")
    assert practice(db, actor, document, practice_id, ITEMS) == {"ok": True}

    db.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
    with pytest.raises(InsufficientPrivilege), db.transaction():
        db.execute("select items from public.ai_tutor_practice_sets")
    with pytest.raises(InsufficientPrivilege), db.transaction():
        practice(db, actor, document, practice_id)
    with pytest.raises(InsufficientPrivilege), db.transaction():
        practice(db, actor, document, uuid4(), ITEMS)


def test_eight_written_questions(practice_db):
    db, actor, _, document, _ = practice_db
    db.execute("set local role service_role")
    practice_id = uuid4()
    assert practice(db, actor, document, practice_id, ITEMS * 8) == {"ok": True}
    assert practice(db, actor, document, practice_id) == {"items": ITEMS * 8}


def test_practice_checks_owner_document_approval_and_revision(practice_db):
    db, actor, other_actor, document, other_document = practice_db
    document_id, revision = document
    practice_id = uuid4()
    stale = document_id, uuid4()
    db.execute("set local role service_role")
    assert practice(db, actor, document, practice_id, ITEMS) == {"ok": True}
    assert practice(db, actor, document, practice_id) == {"items": ITEMS}
    assert practice(db, other_actor, document, practice_id) == MISSING
    assert practice(db, actor, other_document, practice_id) == MISSING
    assert practice(db, actor, (other_document[0], revision), practice_id) == MISSING
    assert practice(db, actor, stale, practice_id) == MISSING
    assert practice(db, actor, stale, uuid4(), ITEMS) == MISSING

    db.execute(
        "update public.documents set status = 'pending' where id = %s", (document_id,)
    )
    assert practice(db, actor, document, practice_id) == MISSING
    assert practice(db, actor, document, uuid4(), ITEMS) == MISSING
    new_revision = db.execute(
        """update public.documents set status = 'approved', content_text = 'Replacement'
           where id = %s returning ai_revision""",
        (document_id,),
    ).fetchone()[0]
    assert new_revision != revision
    assert practice(db, actor, document, practice_id) == MISSING
    assert practice(db, actor, (document_id, new_revision), practice_id) == MISSING


def test_practice_expires_and_next_write_purges_rows(practice_db):
    db, actor, _, document, _ = practice_db
    practice_id, next_id = uuid4(), uuid4()
    db.execute("set local role service_role")
    assert practice(db, actor, document, practice_id, ITEMS) == {"ok": True}
    assert db.execute(
        """select expires_at - clock_timestamp() between interval '29 minutes' and
           interval '30 minutes' from public.ai_tutor_practice_sets where id = %s""",
        (practice_id,),
    ).fetchone() == (True,)
    db.execute("reset role")
    db.execute(
        "update public.ai_tutor_practice_sets set expires_at = now() where id = %s",
        (practice_id,),
    )
    db.execute("set local role service_role")
    assert practice(db, actor, document, practice_id) == MISSING
    assert practice(db, actor, document, next_id, []) == {"ok": True}
    assert practice(db, actor, document, next_id) == {"items": []}
    assert (
        db.execute(
            "select id from public.ai_tutor_practice_sets where id = %s", (practice_id,)
        ).fetchone()
        is None
    )


@pytest.mark.parametrize(
    "items",
    [ITEMS * 9, [{**ITEMS[0], "learner_answer": "Synthetic answer"}]],
)
def test_practice_rejects_invalid_payload(practice_db, items):
    from psycopg.errors import InvalidParameterValue

    db, actor, _, document, _ = practice_db
    practice_id = uuid4()
    db.execute("set local role service_role")
    with pytest.raises(InvalidParameterValue), db.transaction():
        practice(db, actor, document, practice_id, items)
    assert practice(db, actor, document, practice_id) == MISSING
