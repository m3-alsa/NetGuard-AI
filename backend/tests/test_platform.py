"""Integration contracts for the console and recipient-specific notifications."""

import json
from datetime import timedelta

from netguard import storage, worker
from netguard.web import create_app

BASE = "/api/v1/"


def test_console(team, prepared):
    manager, _, analyst, _, _, _, reviewer = team
    for path in ("settings", "audit", "openapi.json", "health"):
        for client in analyst, reviewer:
            assert client.get(BASE + path).status_code == 403
    doc = manager.get(BASE + "openapi.json").json
    assert doc["openapi"] == "3.1.0"
    assert "Example" not in json.dumps(doc)
    assert doc["paths"]["/reports"]["get"]["x-try"]
    for path in doc["paths"].values():
        for method, operation in path.items():
            assert operation["x-example"].startswith(method.upper() + " /api/v1/")
            assert method == "get" or not operation["x-try"]
    settings = BASE + "settings"
    original = manager.get(settings).json
    update = {"revision": 1, "value": 2}
    assert (
        manager.put(settings + "/sessions", json={**update, "value": True}).status_code
        == 400
    )
    assert manager.put(settings + "/sessions", json=update).status_code == 200
    assert manager.put(settings + "/sessions", json=update).status_code == 409
    current = manager.get(settings).json
    assert (
        current["sessions"]["value"] == 2 and original["storage"] == current["storage"]
    )
    events = manager.get(BASE + "audit").json["items"]
    assert any(
        e["event"] == "Session hours" and e["detail"] == {"before": 8, "after": 2}
        for e in events
    )
    assert manager.post(BASE + "audit/export", json={"ids": []}).status_code == 400
    exported = manager.post(BASE + "audit/export", json={"ids": [events[0]["id"]]})
    assert (
        exported.status_code == 200
        and len(exported.data.decode("utf-8-sig").splitlines()) == 2
    )
    assert manager.get(BASE + "audit").json["items"][0]["event"] == "Audit exported"
    assert manager.delete(BASE + "audit", json={}).status_code not in (200, 204)


def test_inbox(team, prepared):
    manager, _, analyst, bid, other, _, reviewer = team
    url, _ = prepared
    inbox = BASE + "notifications"

    def items(user):
        result = user.get(inbox).json
        assert result["unread"] == sum(not item["read"] for item in result["items"])
        return result["items"]

    row = items(analyst)[0]
    assert row["page"] == "Engagements" and not items(other)
    read = inbox + "/" + row["id"] + "/read"
    assert other.post(read, json={}).status_code == 404
    assert analyst.post(read, json={}).status_code == 200
    assert items(analyst)[0]["read"]
    assert not items(reviewer)[0]["read"]
    # Expiry is measured from reading and must never remove unread notices.
    analyst.application.extensions["inbox"].items[team[1]][0]["readAt"] -= timedelta(
        days=30
    )
    assert not items(analyst)
    assert items(reviewer)
    assert (
        manager.post(
            url + "/assign",
            json={"version": 2, "role": "analyst", "user": bid, "reason": "Transfer"},
        ).status_code
        == 200
    )
    assert not items(analyst) and items(other)
    assert (
        manager.post(
            url + "/assign",
            json={
                "version": 3,
                "role": "analyst",
                "user": team[1],
                "reason": "Transfer back",
            },
        ).status_code
        == 200
    )
    assert not items(other)
    assert len(items(analyst)) == 1 and items(analyst)[0]["id"] != row["id"]
    assert (
        manager.post(
            url + "/assign",
            json={
                "version": 4,
                "role": "analyst",
                "user": bid,
                "reason": "Final transfer",
            },
        ).status_code
        == 200
    )
    assert not items(analyst)
    assert analyst.post(read, json={}).status_code == 404
    assert analyst.get(url).status_code == 404
    worker.tick()
    with storage.transaction() as cur:
        cur.execute("UPDATE demo_worker SET seen_at=now()-interval '5 minutes'")
    alert = items(manager)[0]
    assert alert["critical"]
    assert manager.post(inbox + "/read-all", json={}).status_code == 200
    assert not items(manager)[0]["read"]
    assert (
        manager.post(inbox + "/" + alert["id"] + "/acknowledge", json={}).status_code
        == 200
    )
    assert next(i for i in items(manager) if i["id"] == alert["id"])["read"]
    assert manager.get(BASE + "health").json["worker"] == "offline"
    restarted = create_app().test_client()
    from netguard.access import COOKIE

    restarted.set_cookie(COOKIE, manager.get_cookie(COOKIE).value)
    assert items(restarted)[0]["critical"] and not items(restarted)[0]["read"]
    assert all(i["critical"] for i in items(restarted))
    assert any(
        x["event"] == "Alert acknowledged"
        for x in restarted.get(BASE + "audit").json["items"]
    )
    worker.tick()
    assert not any(i["critical"] for i in items(manager))
