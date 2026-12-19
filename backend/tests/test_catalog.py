"""Manager-only KEV publication contracts. All fixtures are synthetic."""

from netguard import storage

BASE = "/api/v1/catalog"
HEADER = "cveID,vendorProject,product,vulnerabilityName,dateAdded,shortDescription,requiredAction,dueDate,knownRansomwareCampaignUse,forensicTriage,notes,cwes\r\n"
ROW = 'CVE-2099-1234,Example,"Sample, Suite",Test,2099-01-01,"One\nTwo",Review,2099-01-12,Unknown,No,,CWE-1\r\n'


def upload(client, raw, **extra):
    return client.post(
        BASE + "/import",
        json={"raw": raw, "source": "Fixture", "filename": "source.csv", **extra},
    )


def test_catalog(team):
    manager, _, analyst, _, _, _, reviewer = team
    for client in (analyst, reviewer):
        assert client.get(BASE).status_code == 403
        assert upload(client, HEADER + ROW).status_code == 403
        assert client.put(BASE + "/profile", json={}).status_code == 403
    raw = "\ufeff" + HEADER + ROW + ROW + ROW.replace("CVE-", "XX-")
    preview = upload(manager, raw)
    assert preview.status_code == 200
    assert preview.json["counts"] == {
        "new": 1,
        "updated": 0,
        "duplicate": 1,
        "rejected": 1,
    }
    assert not manager.get(BASE).json["items"]
    token = preview.json["token"]
    assert upload(manager, raw + "\n", token=token).status_code == 409
    assert upload(manager, raw, token=token).status_code == 201
    assert upload(manager, raw, token=token).status_code == 409
    assert upload(manager, HEADER + ROW).json["counts"]["duplicate"] == 1
    changed = HEADER + ROW.replace("Unknown", "Known")
    update = upload(manager, changed).json
    assert update["counts"]["updated"] == 1
    assert upload(manager, changed, token=update["token"]).status_code == 201
    data = manager.get(BASE).json
    assert len(data["history"]) == 2 and len(data["items"]) == 1
    item = data["items"][0]
    assert item["shortDescription"] == "One\nTwo" and item["product"] == "Sample, Suite"
    assert item["knownRansomwareCampaignUse"] == "Known"
    assert manager.get(BASE + "/integrity").json["invalid"] == 0
    with storage.transaction() as cur:
        cur.execute("SELECT count(*) FROM catalog_change")
        assert cur.fetchone()[0] == 2


def test_bad_catalog_and_profile(team):
    m = team[0]
    for raw in ("id,title\n1,2", HEADER, HEADER + '"broken'):
        assert upload(m, raw).status_code == 400
    assert (
        upload(m, HEADER + ROW.replace("2099-01-12", "2099-02-30")).json["counts"][
            "rejected"
        ]
        == 1
    )
    assert (
        upload(m, HEADER + ROW + ROW.replace("Unknown", "Known")).json["counts"][
            "rejected"
        ]
        == 2
    )
    profile = m.get(BASE).json["profile"]
    assert m.put(BASE + "/profile", json={**profile, "target": "x"}).status_code == 400
    assert m.put(BASE + "/profile", json={**profile, "limit": 500}).status_code == 200
    assert m.put(BASE + "/profile", json=profile).status_code == 409
    assert m.get(BASE).json["profile"]["limit"] == 500


def test_optional_columns_and_changes(team):
    """Omitting optional fields must not erase information provided by earlier batches."""
    m = team[0]
    token = upload(m, HEADER + ROW).json["token"]
    assert upload(m, HEADER + ROW, token=token).status_code == 201
    raw = HEADER.replace(",forensicTriage,notes,cwes", "") + ROW.replace(
        ",No,,CWE-1", ""
    )
    assert upload(m, raw).json["counts"]["duplicate"] == 1
    raw = raw.replace("Review", "Updated")
    preview = upload(m, raw).json
    assert preview["rows"][0]["changed"] == ["requiredAction"]
    assert upload(m, raw, token=preview["token"]).status_code == 201
    record = m.get(BASE).json["items"][0]
    assert record["cwes"] == "CWE-1"
    assert record["requiredAction"] == "Updated"
