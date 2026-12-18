from datetime import UTC, datetime
from uuid import uuid4

import pytest
from netguard import engagements as eng
from netguard import storage
from netguard.web import create_app


def test_boundaries():
    data = {
        "start": "2026-01-01T12:00:00Z",
        "end": "2026-01-01T13:00:00Z",
        "scope": "192.0.2.0/24",
        "exclusions": "192.0.2.5",
    }
    for h, m, expected in [
        (11, 59, False),
        (12, 0, True),
        (12, 59, True),
        (13, 0, False),
    ]:
        at = datetime(2026, 1, 1, h, m, tzinfo=UTC)
        assert eng.allowed(data, "192.0.2.4", at) is expected
        assert not eng.allowed(data, "192.0.2.5", at)
        assert not eng.allowed(data, "198.51.100.1", at)


@pytest.fixture
def team():
    if not storage.is_test():
        pytest.skip("Use scripts/check_db.py")
    from netguard import access

    access.initialize()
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


def test_s1(team):
    manager, aid, a, bid, b, rid, r = team
    base = "/api/v1/engagements"
    clients = "/api/v1/clients"
    cid = manager.post(clients, json={"name": "Sample"}).json["id"]
    assert a.get(clients).status_code == 403
    form = {"client": cid}
    draft = manager.post(base, json=form).json
    url = base + "/" + draft["id"]
    assert a.get(url).status_code == 404
    form.update(
        name="One",
        reference="C1",
        start="2026-01-01T00:00:00Z",
        end="2027-01-01T00:00:00Z",
        analyst=aid,
        reviewer=rid,
        scope="192.0.2.0/24",
        exclusions="192.0.2.5",
        version=1,
    )
    for patch in [
        {"end": form["start"]},
        {"analyst": rid},
        {"scope": "bad"},
        {"exclusions": "192.0.2.0/24"},
        {"exclusions": "198.51.100.1"},
    ]:
        assert manager.post(url + "/approve", json={**form, **patch}).status_code == 400
    assert manager.post(url + "/approve", json=form).status_code == 200
    assert manager.post(url + "/approve", json=form).status_code == 409
    assert manager.post(url + "/draft", json=form).status_code == 409
    second = manager.post(base, json={"client": cid}).json["id"]
    assert (
        manager.post(
            base + "/" + second + "/approve", json={**form, "analyst": bid}
        ).status_code
        == 200
    )
    assert a.get(base + "/" + second).status_code == 404
    assert len(a.get(base).json["items"]) == 1
    assert r.get(url).status_code == 200
    assert a.post(url + "/assign", json={}).status_code == 403
    account = "/api/v1/accounts/" + aid
    assert manager.post(account + "/role", json={"role": "reviewer"}).status_code == 409
    change = {"role": "analyst", "user": bid, "reason": "Transfer", "version": 2}
    assert manager.post(url + "/assign", json=change).status_code == 200
    assert a.get(url).status_code == 404 and not a.get(base).json["items"]
    assert len(b.get(base).json["items"]) == 2
    assert (
        manager.post(
            url + "/assign", json={**change, "user": "", "version": 3}
        ).status_code
        == 200
    )
    assert b.get(url).status_code == 404
    assert (
        manager.post(
            "/api/v1/accounts/" + bid + "/disable", json={"substitute": bid}
        ).status_code
        == 409
    )
    assert b.get(base + "/" + second).status_code == 200
    assert (
        manager.post("/api/v1/accounts/" + bid + "/disable", json={}).status_code == 200
    )
    assert not manager.get(base + "/" + second).json["analyst"]
    assert r.get(base + "/" + second).status_code == 200
    document = (
        base
        + "/"
        + manager.post(base, json={"client": cid}).json["id"]
        + "/contract.pdf"
    )
    headers = {"If-Match": "1", "Content-Type": "application/pdf"}
    payload = b"%PDF-1.4\n%%EOF"
    assert manager.put(document, headers=headers, data=b"bad").status_code == 400
    assert manager.put(document, headers=headers, data=payload).status_code == 200
    assert manager.get(document).data == payload
    assert manager.put(document, headers=headers, data=payload).status_code == 409
    assert manager.get(url + "/contract.pdf").status_code == 404
    assert (
        manager.put(url + "/contract.pdf", headers=headers, data=payload).status_code
        == 409
    )
    assert r.get(document).status_code == 403
    assert manager.post(clients + "/" + cid + "/archive", json={}).status_code == 200
    assert manager.post(base, json={"client": cid}).status_code == 409
    assert manager.get(url).status_code == 200


def test_s2(team):
    from netguard import worker

    manager, aid, a, bid, b, rid, r = team
    storage.initialize()
    base = "/api/v1/engagements"
    path = "/api/v1/tasks"
    cid = manager.post("/api/v1/clients", json={"name": "Demo"}).json["id"]
    eid = manager.post(base, json={"client": cid}).json["id"]
    url = base + "/" + eid
    form = {
        "client": cid,
        "name": "Demo",
        "reference": "S2",
        "scope": "192.0.2.0/24",
        "exclusions": "192.0.2.5",
        "version": 1,
        "analyst": aid,
        "reviewer": rid,
        "start": "2020-01-01T00:00:00Z",
        "end": "2099-01-01T00:00:00Z",
    }
    assert manager.post(url + "/approve", json=form).status_code == 200
    payload = {
        "id": str(uuid4()),
        "engagement": eid,
        "name": "Checks",
        "operations": ["inventory", "labels", "missing"],
    }
    assert r.get(path).status_code == 403
    assert b.post(path, json=payload).status_code == 404
    assert a.post(path, json={**payload, "operations": ["unknown"]}).status_code == 400
    assert a.post(path, json=payload).status_code == 201
    assert a.post(path, json=payload).status_code == 200

    def read(client):
        return client.get(path).json["items"]

    def act(client, t, action, **reason):
        return client.post(
            path + "/" + t["id"],
            json={"action": action, "version": t["version"], **reason},
        )

    (t,) = read(a)
    assert t["number"] == 1 and t["status"] == "Ready"
    assert act(a, t, "start").status_code == 200
    assert act(a, t, "start").status_code == 409
    worker.tick()
    running = read(a)[0]
    assert act(a, running, "pause").status_code == 200
    paused = read(a)[0]
    worker.tick()
    assert read(a) == [paused] and paused["status"] == "Paused"
    assert act(a, paused, "resume").status_code == 200
    for _ in range(8):
        worker.tick()
    (t,) = read(a)
    assert t["status"] == "Needs decision" and t == read(a)[0]
    assert [op["profile"] for op in t["operations"]] == payload["operations"]
    assert act(a, t, "skip", reason="Other").status_code == 400
    change = {"role": "analyst", "user": bid, "reason": "Transfer", "version": 2}
    assert manager.post(url + "/assign", json=change).status_code == 200
    assert read(a) == [] and read(b) == [t]
    assert act(a, t, "retry", reason="Input restored").status_code == 404
    assert act(b, t, "retry", reason="Input restored").status_code == 200
    for _ in range(3):
        worker.tick()
    (t,) = read(b)
    assert t["status"] == "Completed" and len(t["operations"][2]["attempts"]) == 2
    assert t["creator"] == aid
    assert (
        b.post(
            path,
            json={
                **payload,
                "id": str(uuid4()),
                "operations": ["missing", "inventory"],
            },
        ).status_code
        == 201
    )
    t = next(t for t in read(b) if t["number"] == 2)
    assert act(b, t, "start").status_code == 200
    for _ in range(3):
        worker.tick()
    t = read(b)[0]
    assert (
        act(b, t, "skip", reason="Other", note="Unavailable sample").status_code == 200
    )
    for _ in range(4):
        worker.tick()
    t = next(t for t in read(b) if t["number"] == 2)
    assert t["status"] == "Completed" and t["operations"][0]["status"] == "Skipped"
    assert t["operations"][0]["attempts"][0]["fault"]
    assert t["events"][-1]["actor"] == "Worker"
    third = b.post(path, json={**payload, "id": str(uuid4())}).json
    assert act(b, third, "start").status_code == 200
    worker.tick()
    with storage.transaction() as cur:
        cur.execute(
            "UPDATE engagement SET data=jsonb_set(data,'{end}',to_jsonb(%s::text)) WHERE id=%s",
            ("2021-01-01T00:00:00Z", eid),
        )
    worker.tick()
    expired = read(b)[0]
    assert expired["number"] == 3 and expired["status"] == "Paused"
    assert "result" not in expired["operations"][0]["attempts"][0]
    assert act(b, expired, "resume").status_code == 403
    assert expired == read(b)[0]
