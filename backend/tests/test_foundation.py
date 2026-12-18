from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from netguard import access, storage, worker
from netguard.web import create_app


@pytest.fixture
def client():
    return create_app().test_client()


def test_unavailable(client, monkeypatch):
    def broken():
        raise OSError("private failure")

    monkeypatch.setattr(storage, "connect", broken)
    client.set_cookie(access.COOKIE, "unknown")
    response = client.get("/api/v1/health")
    assert response.status_code == 503
    assert response.json["database"] == "offline"
    assert b"private" not in response.data


def test_invalid_request(client):
    assert client.post("/api/v1/checks", json={"id": "bad"}).status_code == 401
    assert client.post("/api/v1/checks", json=[]).status_code == 400
    assert (
        client.post(
            "/api/v1/checks",
            json={"id": str(uuid4())},
            headers={"Sec-Fetch-Site": "cross-site"},
        ).status_code
        == 403
    )


def test_worker_roundtrip(client):
    if not storage.is_test():
        pytest.skip("Run scripts/check_db.py to provision isolated PostgreSQL")
    storage.initialize()
    storage.initialize()
    access.initialize()
    password, _ = access.bootstrap()
    client.post("/api/v1/login", json={"username": "manager", "password": password})
    client.post("/api/v1/password", json={"current": password, "password": uuid4().hex})
    assert client.post("/api/v1/checks", json={"id": "bad"}).status_code == 400
    assert client.get("/api/v1/health").json["worker"] == "waiting"
    payload = {"id": str(uuid4())}
    for _ in range(2):
        assert client.post("/api/v1/checks", json=payload).status_code == 202
    initial = client.get("/api/v1/health").json
    assert len(initial["checks"]) == 1
    assert initial["checks"][0]["status"] == "queued"
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: worker.tick(), range(2))) == [False, True]
    done = client.get("/api/v1/health").json
    assert done["worker"] == "online"
    assert done["checks"][0]["status"] == "completed"
    assert done["checks"][0]["id"] == payload["id"]
    assert done["checks"][0]["result"] == 42
    assert client.post("/api/v1/checks", json=payload).status_code == 200
    assert not worker.tick()
    assert client.get("/api/v1/health").json["checks"] == done["checks"]
    with storage.transaction() as cursor:
        cursor.execute("UPDATE demo_worker SET seen_at=now()-interval '1 minute'")
    assert client.get("/api/v1/health").json["worker"] == "offline"
