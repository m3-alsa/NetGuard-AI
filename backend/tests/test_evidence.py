from hashlib import sha256
from uuid import uuid4

import pytest
from netguard import storage, worker

ROOT = "/api/v1/evidence"
TASKS = "/api/v1/tasks"


@pytest.fixture
def prepared(team):
    m, aid, a, _, _, rid, _ = team
    storage.initialize()
    cid = m.post("/api/v1/clients", json={"name": "Example"}).json["id"]
    base = "/api/v1/engagements"
    eid = m.post(base, json={"client": cid}).json["id"]
    url = base + "/" + eid
    form = {
        "client": cid,
        "name": "Evidence",
        "reference": "S3",
        "scope": "192.0.2.0/24",
        "version": 1,
        "analyst": aid,
        "reviewer": rid,
        "start": "2020-01-01T00:00:00Z",
        "end": "2099-01-01T00:00:00Z",
    }
    assert m.post(url + "/approve", json=form).status_code == 200

    def create(ops):
        res = a.post(
            TASKS,
            json={
                "id": str(uuid4()),
                "name": "Demo",
                "engagement": eid,
                "operations": ops,
            },
        )
        assert res.status_code == 201
        task = res.json
        assert (
            a.post(
                TASKS + "/" + task["id"],
                json={"action": "start", "version": task["version"]},
            ).status_code
            == 200
        )
        worker.tick()
        worker.tick()
        return task["id"]

    return url, create


def test_copy_recovery(team, prepared):
    m, _, a, bid, b, _, r = team
    url, create = prepared
    tid = create(["copy", "inventory"])
    (ev,) = a.get(ROOT).json["items"]
    path = ROOT + "/" + ev["id"]
    assert ev["original"] == "Verified" and ev["copy"] == "Failed"
    assert ev["reading"] == "Not started" and ev["number"].endswith("-EV-001")
    assert a.get(path).json["runs"] == []
    t = a.get(TASKS).json["items"][0]
    assert t["status"] == "Needs decision" and t["id"] == tid
    assert (
        a.post(
            TASKS + "/" + tid,
            json={
                "action": "retry",
                "reason": "Input restored",
                "version": t["version"],
            },
        ).status_code
        == 409
    )
    assert b.get(path).status_code == 404
    assert r.get(path).status_code == m.get(path).status_code == 200
    for client in (m, r):
        assert client.post(path, json={"action": "prepare"}).status_code == 403
    assert (
        m.post(
            url + "/assign",
            json={"version": 2, "role": "analyst", "user": bid, "reason": "Transfer"},
        ).status_code
        == 200
    )
    assert a.get(path).status_code == 404 and not a.get(ROOT).json["items"]
    assert a.post(path, json={"action": "prepare"}).status_code == 404
    assert (
        b.post(path, json={"action": "prepare", "version": ev["version"]}).status_code
        == 200
    )
    queued = b.get(path).json
    assert queued["reading"] == "Reading"
    assert (
        b.post(path, json={"action": "read", "version": queued["version"]}).json["runs"]
        == queued["runs"]
    )
    assert len(queued["runs"]) == 1
    with storage.transaction() as cur:
        cur.execute("SELECT original,working FROM evidence WHERE id=%s", (ev["id"],))
        original, working = cur.fetchone()
        assert original == working and sha256(original).hexdigest() == ev["sha256"]
    for _ in range(4):
        worker.tick()
    result = b.get(path).json
    assert result["number"] == ev["number"] and result["sha256"] == ev["sha256"]
    assert result["copy"] == "Cleaned" and result["applied"] == 1
    t = b.get(TASKS).json["items"][0]
    assert t["status"] == "Completed" and len(t["operations"][0]["attempts"]) == 1
    assert len(b.get(ROOT).json["items"]) == 2
    with pytest.raises(storage.dbapi.Error), storage.transaction() as cur:
        cur.execute("UPDATE evidence SET original='x' WHERE id=%s", (ev["id"],))


def test_partial_and_integrity(team, prepared, monkeypatch):
    from netguard import evidence

    _, _, a, _, _, _, _ = team
    _, create = prepared
    create(["partial"])
    worker.tick()
    (ev,) = a.get(ROOT).json["items"]
    path = ROOT + "/" + ev["id"]

    def act(action, reason=""):
        return a.post(
            path,
            json={
                "action": action,
                "reason": reason,
                "version": a.get(path).json["version"],
            },
        )

    assert ev["reading"] == "Partial"
    assert act("apply").status_code == 400
    assert act("apply", "One missing record").json["applied"] == 1
    assert act("read").status_code == 200
    worker.tick()
    assert a.get(path).json["applied"] == 1
    assert act("discard").json["applied"] == 1
    assert act("read").status_code == 200
    worker.tick()
    with monkeypatch.context() as patch:
        patch.setattr(evidence, "load_original", lambda raw: None)
        assert act("apply", "Reviewed").status_code == 409
        assert a.get(path).json["original"] == "Unavailable"
    with monkeypatch.context() as patch:
        patch.setattr(evidence, "load_original", lambda raw: raw[:-1] + b"!")
        assert act("apply", "Reviewed").status_code == 409
        assert a.get(path).json["original"] == "Mismatch"
        assert act("read").status_code == 409
        assert not a.get(path).json["usable"]
    result = a.get(path).json
    assert result["applied"] == 1 and result["original"] == "Verified"
    assert len(result["runs"]) == 3


def test_corrupt_copy_and_new_reading(team, prepared, monkeypatch):
    from netguard import observations

    _, _, a, _, _, _, _ = team
    _, create = prepared
    create(["inventory"])
    (ev,) = a.get(ROOT).json["items"]
    path = ROOT + "/" + ev["id"]

    def act(action):
        return a.post(
            path, json={"action": action, "version": a.get(path).json["version"]}
        )

    with storage.transaction() as cur:
        cur.execute(
            "UPDATE evidence SET working=set_byte(working,0,33) WHERE id=%s",
            (ev["id"],),
        )
    worker.tick()
    blocked = a.get(path).json
    assert blocked["reading"] == "Blocked" and blocked["original"] == "Verified"
    assert blocked["runs"][0]["values"] == {} and not blocked["usable"]
    assert act("apply").status_code == 409
    assert act("prepare").status_code == 200
    worker.tick()
    before = a.get(path).json
    assert before["applied"] == 2
    assert act("read").status_code == 200
    monkeypatch.setattr(
        observations, "parse", lambda raw: ({"1": "Changed", "2": "Printer"}, [])
    )
    worker.tick()
    after = a.get(path).json
    assert after["applied"] == 2 and after["runs"][1] == before["runs"][1]
    assert after["runs"][2]["decision"] == "Pending"
    assert act("apply").json["applied"] == 3
    assert act("apply").status_code == 409
    assert a.get(path).json["sha256"] == before["sha256"]
    assert len(a.get(TASKS).json["items"][0]["operations"][0]["attempts"]) == 1
