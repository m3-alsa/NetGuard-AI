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


def test_s1():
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
