"""S4 – derive inventory only from applied readings and scoped decisions."""

import json
from pathlib import Path

from netguard import worker


def test_s4(team, prepared, monkeypatch):
    manager, _, analyst, other_id, other, _, reviewer = team
    url, create = prepared
    create(["atlas", "ownership", "records"])
    for _ in range(6):
        worker.tick()
    fixture = json.loads(
        (Path(__file__).parents[2] / "tests/fixtures/demo.json").read_text()
    )
    path = url + "/assets"

    def read():
        response = analyst.get(path)
        assert response.status_code == 200
        return response.json

    data = read()
    assert len(data["cases"]) == fixture["expected"]["uniqueCases"]
    assert set(data["assets"]) == set(fixture["assets"])
    assert data["unlinked"] == fixture["expected"]["unlinked"]
    assert [link["ends"] for link in data["links"]] == fixture["links"]
    owner = data["cases"]["H1/owner-missing"]
    assert len(owner["sources"]) == 2
    assert len(analyst.get("/api/v1/evidence").json["items"]) == 3
    assert len(data["assets"]["H1"]["services"]) == 2
    assert other.get(path).status_code == 404
    assert reviewer.get(path).status_code == manager.get(path).status_code == 200
    key = "H1/tcp/443/version"
    field = data["fields"][key]
    assert len(field["options"]) == 2 and sum(map(len, field["options"].values())) == 3

    def decision(target, mode, value=""):
        return {
            "target": target,
            "mode": mode,
            "value": value,
            "reason": "Sample reviewed",
            "revision": read()["revision"],
        }

    body = decision(key, "select", "1.0")
    for user in (manager, reviewer, other):
        assert user.post(path, json=body).status_code in (403, 404)
    assert analyst.post(path, json={**body, "reason": " "}).status_code == 400
    assert analyst.post(path, json={**body, "value": "unknown"}).status_code == 400
    assert analyst.post(path, json=body).status_code == 200
    assert analyst.post(path, json=body).status_code == 409
    case = "H2/date-missing"
    assert (
        analyst.post(path, json=decision(case, "link", "H1/tcp/443")).status_code == 400
    )
    assert (
        analyst.post(path, json=decision(case, "link", "H2/tcp/443")).status_code == 200
    )
    assert read()["cases"][case]["status"] == "Potential"
    assert analyst.post(path, json=decision(case, "confirm")).status_code == 200
    assert read()["cases"][case]["status"] == "Confirmed"
    assert read()["fields"][key]["choice"]["value"] == "1.0"
    from netguard import evidence

    original = evidence.load_original
    with monkeypatch.context() as patch:
        patch.setattr(
            evidence,
            "load_original",
            lambda raw: None if b"Atlas" in raw else original(raw),
        )
        damaged = read()
        assert not damaged["links"]
        supported = damaged["cases"]["H1/owner-missing"]
        assert supported["status"] == "Confirmed" and supported["severity"] is None
        assert damaged["fields"][key]["reopened"]
    source = owner["sources"][0]["id"]
    ev = "/api/v1/evidence/" + source

    def process(action):
        assert (
            analyst.post(
                ev, json={"action": action, "version": analyst.get(ev).json["version"]}
            ).status_code
            == 200
        )

    process("read")
    worker.tick()
    process("apply")
    assert len(read()["cases"]["H1/owner-missing"]["sources"]) == 2
    assert read()["fields"][key]["choice"]
    from netguard import observations

    parse = observations.parse

    def changed(raw):
        values, issues = parse(raw)
        return {k: v.replace("1.0", "3.0") for k, v in values.items()}, issues

    monkeypatch.setattr(observations, "parse", changed)
    process("read")
    worker.tick()
    assert read()["fields"][key]["choice"]
    process("apply")
    refreshed = read()
    assert refreshed["fields"][key]["reopened"]
    assert refreshed["cases"][case]["status"] == "Confirmed"
    assert (
        manager.post(
            url + "/assign",
            json={
                "version": 2,
                "role": "analyst",
                "user": other_id,
                "reason": "Transfer",
            },
        ).status_code
        == 200
    )
    assert (
        analyst.get(path).status_code == 404
        and analyst.post(path, json=body).status_code == 404
    )
    assert other.get(path).json["fields"][key]["history"]


def test_malformed_asset_records():
    """Malformed structure must not create fabricated nodes or service keys."""
    from netguard.observations import parse

    bad = [
        {"asset": "H1/tcp/443"},
        {"asset": "H1", "port": True},
        {"link": ["H1", "H1"]},
        {"asset": "H2", "case": []},
    ]
    raw = "\n".join(json.dumps({"value": v}) for v in bad)
    values, issues = parse(raw)
    assert not values and len(issues) == len(bad)
