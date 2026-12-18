"""Isolate each database test in its own disposable schema."""

from uuid import uuid4

import pytest
from netguard import storage


@pytest.fixture(autouse=True)
def isolated_schema(monkeypatch):
    if not storage.is_test():
        return
    schema = "case_" + uuid4().hex
    original = storage.connect
    with storage.transaction() as cur:
        cur.execute("SELECT current_database(),current_user")
        if tuple(cur.fetchone()) != ("ng_test", "ng_test"):
            pytest.fail("Unexpected database identity")
        cur.execute("CREATE SCHEMA " + schema)

    def connect():
        conn = original()
        conn.cursor().execute("SET search_path TO " + schema)
        return conn

    monkeypatch.setattr(storage, "connect", connect)
    # The runner discards the entire temporary instance after pytest.


@pytest.fixture
def team():
    if not storage.is_test():
        pytest.skip("Use scripts/check_db.py")
    from netguard import access

    access.initialize()
    from netguard.web import create_app

    app = create_app()

    def actor(role):
        uid = str(uuid4())
        token = uuid4().hex
        with storage.transaction() as cur:
            cur.execute(
                """INSERT INTO account(id,login,employee,display_name,role,password_hash,must_change,session_digest,session_expiry)
              VALUES(%s,%s,%s,%s,%s,'!',false,%s,now()+interval '1 hour')""",
                (uid, uid, uid, role, role, access.digest(token)),
            )
        client = app.test_client()
        client.set_cookie(access.COOKIE, token)
        return uid, client

    _, manager = actor("manager")
    aid, a = actor("analyst")
    bid, b = actor("analyst")
    rid, r = actor("reviewer")
    return manager, aid, a, bid, b, rid, r
