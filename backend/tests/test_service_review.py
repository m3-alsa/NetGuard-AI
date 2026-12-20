"""Health, authorization transfer and stale decisions in a disposable schema."""

from netguard import console, storage, worker


def test_resource_status_is_scoped_and_unknown_on_read_error(
    team, monkeypatch, tmp_path
):
    from netguard import backups

    m, _, a, _, _, _, r = team
    storage.initialize()
    monkeypatch.setattr(backups, "ROOTS", {"Local": tmp_path})
    monkeypatch.setenv("LM_API_TOKEN", "secret-never-visible")
    monkeypatch.setenv("NG_LM_MODEL", "model-identity-private")

    def missing(*args, **kwargs):
        raise OSError("private diagnostic")

    for field in ("cpu_percent", "virtual_memory", "disk_usage"):
        monkeypatch.setattr(console.psutil, field, missing)
    with storage.transaction() as cur:
        cur.execute("UPDATE reader_settings SET nmap=false")
        console.record(
            cur,
            "Backup Failed",
            category="System",
            detail={"secret": "private diagnostic"},
        )
        console.record(cur, "Task Needs decision", category="Background")
        cur.execute("INSERT INTO account_event(event) VALUES('login_failed')")
    response = m.get("/api/v1/health")
    assert response.status_code == 200
    data = response.json
    assert data["cpu"] is data["memory"] is data["disk"] is None
    assert data["checked"] and data["day"]["errors"] == 2
    assert data["day"]["decisions"] == 1
    by_name = {c["name"]: c for c in data["components"]}
    assert by_name["Nmap reader"]["status"] == "Stopped"
    assert by_name["Nuclei reader"]["status"] == "Available"
    assert by_name["Local model"]["optional"]
    assert by_name["Backups"]["lastIssue"]["event"] == "Backup Failed"
    assert all(
        x not in response.text
        for x in (
            "private diagnostic",
            "secret-never-visible",
            "model-identity-private",
        )
    )
    for user in (a, r):
        assert user.get("/api/v1/health").status_code == 403


def test_running_assignment_changes_owner_and_rejects_old_actions(team, prepared):
    m, aid, a, bid, b, _, _ = team
    url, create = prepared
    tid = create(["atlas", "records", "ownership"])

    def tasks(client):
        return client.get("/api/v1/tasks").json["items"]

    previous = tasks(a)[0]
    assert previous["status"] == "Running"
    assert (
        m.post(
            url + "/assign",
            json={
                "version": 2,
                "role": "analyst",
                "user": bid,
                "reason": "Shift change",
            },
        ).status_code
        == 200
    )
    assert not tasks(a)
    action = {"action": "pause", "version": previous["version"]}
    assert a.post("/api/v1/tasks/" + tid, json=action).status_code == 404
    assert tasks(b)[0] == previous
    assert b.post("/api/v1/tasks/" + tid, json=action).status_code == 200
    worker.tick()
    paused = tasks(b)[0]
    assert paused["status"] == "Paused" and paused["creator"] == aid
    assert paused["events"][-1]["user"] == bid
    assert paused["events"][:-1] == previous["events"]
    assert paused["operations"] == previous["operations"]
    assert a.get("/api/v1/evidence").json["items"] == []
