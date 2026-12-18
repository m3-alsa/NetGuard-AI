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
