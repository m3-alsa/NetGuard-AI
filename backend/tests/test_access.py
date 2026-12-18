from uuid import uuid4

import pytest
from netguard import access, storage
from netguard.web import create_app

API = "/api/v1/"


def login(client, username, password):
    return client.post(API + "login", json={"username": username, "password": password})


@pytest.fixture
def setup():
    if not storage.is_test():
        pytest.skip("Use scripts/check_db.py")
    storage.initialize()
    access.initialize()
    app = create_app()
    manager = app.test_client()
    password, recovery = access.bootstrap()
    result = login(manager, "manager", password)
    assert result.json["mustChange"]
    assert "HttpOnly" in result.headers["Set-Cookie"]
    assert "Secure" in result.headers["Set-Cookie"]
    assert "SameSite=Strict" in result.headers["Set-Cookie"]
    assert manager.get(API + "accounts").status_code == 403
    assert (
        manager.post(
            API + "password", json={"current": password, "password": "short"}
        ).status_code
        == 400
    )
    new = uuid4().hex
    assert (
        manager.post(
            API + "password", json={"current": password, "password": new}
        ).status_code
        == 200
    )
    return app, manager, new, recovery


def test_session_rotation(setup):
    app, manager, password, _ = setup
    other = app.test_client()
    assert login(other, "manager", "invalid").status_code == 401
    assert (
        manager.post(
            API + "logout", json={}, headers={"Origin": "https://example.invalid"}
        ).status_code
        == 403
    )
    assert manager.get(API + "session").status_code == 200
    assert login(other, "manager", password).status_code == 200
    assert manager.get(API + "session").status_code == 401
    assert (
        other.post(
            API + "logout", json={}, headers={"Sec-Fetch-Site": "cross-site"}
        ).status_code
        == 403
    )
    assert other.post(API + "logout", json={}).status_code == 204
    assert other.get(API + "session").status_code == 401


@pytest.mark.parametrize("role", ["analyst", "reviewer"])
def test_role_lifecycle(setup, role):
    app, manager, _, _ = setup
    user = app.test_client()
    form = {
        "username": "tester",
        "name": "Test Person",
        "employee": "E-01",
        "role": role,
    }
    res = manager.post(API + "accounts", json=form)
    assert res.status_code == 201
    url = API + "accounts/" + res.json["id"]
    secret = res.json["temporary"]
    assert manager.post(API + "accounts", json=form).status_code == 409
    assert login(user, "TESTER", secret).json["role"] == role
    assert user.get(API + "dashboard/" + role).status_code == 403
    password = uuid4().hex
    assert (
        user.post(
            API + "password", json={"current": secret, "password": password}
        ).status_code
        == 200
    )
    assert user.get(API + "dashboard/" + role).status_code == 200
    for route in (
        "accounts",
        "dashboard/manager",
        "health",
        "dashboard/" + ("analyst" if role == "reviewer" else "reviewer"),
    ):
        assert user.get(API + route).status_code == 403
    assert user.post(API + "accounts", json=form).status_code == 403
    assert user.post(API + "checks", json={"id": str(uuid4())}).status_code == 403
    assert manager.post(url + "/terminate", json={}).status_code == 200
    assert user.get(API + "session").status_code == 401
    assert login(user, "tester", password).status_code == 200
    reset = manager.post(url + "/reset", json={}).json["temporary"]
    assert user.get(API + "session").status_code == 401
    assert login(user, "tester", password).status_code == 401
    assert login(user, "tester", reset).json["mustChange"]
    assert manager.post(url + "/disable", json={}).status_code == 200
    assert user.get(API + "session").status_code == 401
    assert login(user, "tester", reset).status_code == 401
    assert manager.post(url + "/enable", json={}).status_code == 200
    with storage.transaction() as cur:
        cur.execute("SELECT password_hash FROM account WHERE login='tester'")
        assert cur.fetchone()[0] != reset
        cur.execute("SELECT * FROM account_event")
        events = str(cur.fetchall())
        assert reset not in events and password not in events


def test_expiry_and_recovery(setup):
    _app, manager, _, recovery = setup
    with storage.transaction() as cur:
        cur.execute("UPDATE account SET session_expiry=now()-interval '1 second'")
    assert manager.get(API + "session").status_code == 401
    new, rotated = access.recover(recovery)
    assert rotated != recovery
    with pytest.raises(ValueError):
        access.recover(recovery)
    assert login(manager, "manager", new).json["mustChange"]


def test_anonymous_and_limits(setup):
    app, manager, _, _ = setup
    other = app.test_client()
    for route in ("health", "accounts", "dashboard/reviewer"):
        assert other.get(API + route).status_code == 401
    assert other.post(API + "accounts", json={}).status_code == 401
    for _ in range(5):
        assert login(other, "missing", "bad").status_code == 401
    assert login(other, "missing", "bad").status_code == 429
    assert (
        manager.post(
            API + "logout", json={}, headers={"Origin": "https://example.invalid"}
        ).status_code
        == 403
    )
    assert manager.get(API + "session").status_code == 200


def test_manager_guard_and_preferences(setup):
    app, manager, _, old_code = setup
    uid = manager.get(API + "session").json["id"]
    assert (
        manager.post(API + "accounts/" + uid + "/disable", json={}).status_code == 403
    )
    form = {
        "username": "backup",
        "name": "Backup",
        "employee": "E-02",
        "role": "manager",
    }
    res = manager.post(API + "accounts", json=form)
    url = API + "accounts/" + res.json["id"]
    backup = app.test_client()
    secret = res.json["temporary"]
    login(backup, "backup", secret)
    backup.post(API + "password", json={"current": secret, "password": uuid4().hex})
    prefs = {"cards": [1, 0], "light": True, "collapsed": False}
    for invalid in ([True], [1, 1], [8], [[]]):
        response = manager.post(API + "preferences", json={**prefs, "cards": invalid})
        assert response.status_code == 400
    assert manager.post(API + "preferences", json=prefs).status_code == 200
    assert manager.get(API + "session").json["preferences"] == prefs
    assert backup.get(API + "session").json["preferences"] == {}
    assert manager.post(url + "/role", json={"role": "unknown"}).status_code == 400
    assert backup.get(API + "session").status_code == 200
    res = manager.post(url + "/role", json={"role": "reviewer"})
    assert res.status_code == 200
    assert backup.get(API + "session").status_code == 401
    with pytest.raises(ValueError):
        access.recover(old_code)
    access.recover(res.json["recovery"])
