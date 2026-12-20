"""A6.4.5 and A6.4.7 contracts, always inside check_db's disposable schema."""

from datetime import UTC, datetime

from netguard import backups, storage

D = "/api/v1/dictionary"
B = "/api/v1/backups"


def test_draft_publication_and_scope(team, prepared):
    m, _, a, _, _, _, r = team
    url, create = prepared
    for staff in (a, r):
        assert staff.get(D).status_code == 403
        assert staff.post(B, json={"action": "create"}).status_code == 403
        assert staff.get(B).status_code == 403
    create(["atlas"])
    from netguard import worker

    worker.tick()
    start = m.get(D).json
    item = {
        "category": "Service",
        "key": "registry",
        "label": "Service registry",
        "aliases": ["Records"],
    }
    body = {"action": "save", "entry": item, "revision": start["revision"]}
    saved = m.post(D, json=body).json
    assert saved["version"] == 1 and "Service:registry" not in saved["published"]
    assert m.post(D, json=body).status_code == 409
    body["revision"] = saved["revision"]
    assert (
        m.post(
            D, json={**body, "entry": {**item, "key": "other", "label": "records"}}
        ).status_code
        == 409
    )
    suggestion = next(x for x in saved["suggestions"] if x["value"] == "Catalog")
    assert suggestion["count"] == 1
    merged = m.post(
        D,
        json={
            "action": "merge",
            "suggestion": suggestion["id"],
            "target": "Service:registry",
            "revision": saved["revision"],
        },
    ).json
    assert merged["entries"]["Service:registry"]["aliases"] == ["Records", "Catalog"]
    published = m.post(
        D, json={"action": "publish", "revision": merged["revision"]}
    ).json
    assert published["version"] == 2 and published["published"] == published["entries"]
    assert m.get(url).json["dictionary"] == "local-v1"
    assert (
        m.post(
            D, json={"action": "publish", "revision": published["revision"]}
        ).status_code
        == 400
    )


def test_backup_integrity_and_retention(team, tmp_path, monkeypatch):
    m = team[0]
    monkeypatch.setattr(backups, "ROOTS", {"Local": tmp_path})

    def fake_dump(output):
        output.write(b"sample archive")

    monkeypatch.setattr(backups, "dump", fake_dump)
    monkeypatch.setattr(backups, "validate_archive", lambda f: None)
    panel = m.get(B).json
    policy = {**panel["policy"], "keep": 1, "frequency": "Daily"}
    body = {"action": "configure", "policy": policy, "revision": panel["revision"]}
    assert (
        m.post(
            B, json={**body, "policy": {**policy, "destination": "../x"}}
        ).status_code
        == 400
    )
    assert m.post(B, json=body).status_code == 200
    assert m.post(B, json=body).status_code == 409

    def create():
        return m.post(B, json={"action": "create", "revision": 2})

    assert create().status_code == 200
    run = m.get(B).json["history"][0]
    path = next(tmp_path.glob("*.dump"))
    preview = {"action": "preview", "id": run["id"]}
    token = m.post(B, json=preview).json["token"]
    path.write_bytes(b"changed")
    assert (
        m.post(B, json={**preview, "action": "restore", "token": token}).status_code
        == 409
    )
    assert m.post(B, json=preview).status_code == 409
    monkeypatch.setattr(backups, "dump", lambda out: (_ for _ in ()).throw(OSError()))
    assert create().status_code == 409 and path.exists()
    assert m.get(B).json["history"][0]["status"] == "Failed"
    monkeypatch.setattr(backups, "dump", fake_dump)
    assert create().status_code == 200
    assert len(list(tmp_path.glob("*.dump"))) == 1
    assert not list(tmp_path.glob("*.part"))
    with storage.transaction() as cur:
        cur.execute("UPDATE backup_policy SET due=now()-interval '1 hour'")
    backups.tick()
    backups.tick()
    assert [r["trigger"] for r in m.get(B).json["history"]].count("Scheduled") == 1


def test_schedule_uses_chosen_zone():
    policy = {
        "time": "09:10",
        "zone": "Asia/Riyadh",
        "weekday": 0,
        "frequency": "Weekly",
    }
    start = datetime(2026, 12, 20, 12, tzinfo=UTC)
    assert backups.next_due(policy, start) == datetime(2026, 12, 21, 6, 10, tzinfo=UTC)


def test_proposal_review_and_new_approval(team, prepared):
    from netguard import dictionary, worker

    m, aid, _, _, _, rid, _ = team
    url, create = prepared
    create(["records"])
    worker.tick()
    initial = m.get(D).json
    terms = {s["value"]: s["id"] for s in initial["suggestions"]}
    after = m.post(
        D,
        json={
            "action": "reject",
            "revision": initial["revision"],
            "suggestion": terms["Directory"],
        },
    ).json
    assert after["published"] == after["entries"] and all(
        s["value"] != "Directory" for s in after["suggestions"]
    )
    item = {
        "key": "register",
        "label": "Register service",
        "category": "Service",
        "aliases": ["Records"],
    }
    saved = m.post(
        D,
        json={
            "action": "accept",
            "revision": after["revision"],
            "entry": item,
            "suggestion": terms["Records"],
        },
    ).json
    assert saved["version"] == 1 and "Service:register" in saved["entries"]
    edited = m.post(
        D,
        json={
            "action": "save",
            "revision": saved["revision"],
            "entry": {**item, "label": "Register"},
            "editing": "Service:register",
        },
    ).json
    assert (
        m.post(
            D, json={"action": "publish", "revision": edited["revision"]}
        ).status_code
        == 200
    )
    base = "/api/v1/engagements"
    cid = m.get(url).json["client"]
    second = m.post(base, json={"client": cid}).json["id"]
    form = {
        "client": cid,
        "name": "Next",
        "scope": "192.0.2.0/24",
        "reference": "S4",
        "version": 1,
        "analyst": aid,
        "reviewer": rid,
        "start": "2020-01-01T00:00:00Z",
        "end": "2099-01-01T00:00:00Z",
    }
    assert m.post(base + "/" + second + "/approve", json=form).status_code == 200
    with storage.transaction() as cur:
        old = dictionary.pinned(cur, url.rsplit("/", 1)[1])
        new = dictionary.pinned(cur, second)
    row = {"service": "Records"}
    assert dictionary.normalize(old, row) == row
    assert dictionary.normalize(new, row) == {"service": "Register"}
    assert row["service"] == "Records"


def test_cleanup_only_removes_previewed_stale_parts(team, tmp_path, monkeypatch):
    import os

    m = team[0]
    monkeypatch.setattr(backups, "ROOTS", {"Local": tmp_path})
    partial = tmp_path / ("ng-" + "a" * 32 + ".part")
    keep = tmp_path / "evidence.part"
    for f in [partial, keep]:
        f.write_bytes(b"test")
        os.utime(f, (100, 100))
    before = m.get(B).json
    assert before["temporary"] == 4
    body = {
        "action": "cleanup",
        "revision": before["revision"],
        "files": before["files"],
    }
    os.utime(partial, None)
    assert m.post(B, json=body).status_code == 409
    os.utime(partial, (100, 100))
    assert m.post(B, json=body).json["removed"] == 1
    assert keep.exists() and not partial.exists()
