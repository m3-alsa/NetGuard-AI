"""Cumulative local KEV reference catalog and manager-owned offline report preferences."""

import csv
import hashlib
import hmac
import io
import json
import re
import secrets
from datetime import date

from flask import Blueprint, g, request

from . import console, storage

routes = Blueprint("catalog", __name__, url_prefix="/api/v1/catalog")
SIGNING_KEY = secrets.token_bytes(32)
FIELDS = [
    "cveID",
    "vendorProject",
    "product",
    "vulnerabilityName",
    "dateAdded",
    "shortDescription",
    "requiredAction",
    "dueDate",
    "knownRansomwareCampaignUse",
    "forensicTriage",
    "notes",
    "cwes",
]
REQUIRED = FIELDS[:9]
MAX_BYTES = 4 * 1024 * 1024


def initialize(cur):
    """Keep only changed records per revision. Never overwrite published history."""
    cur.execute("""CREATE TABLE IF NOT EXISTS catalog_import(
        revision integer PRIMARY KEY, actor uuid NOT NULL REFERENCES account, filename text NOT NULL,
        source text NOT NULL, digest text NOT NULL, counts jsonb NOT NULL,
        created timestamptz NOT NULL DEFAULT clock_timestamp())""")
    cur.execute("""CREATE TABLE IF NOT EXISTS catalog_change(
        cve text NOT NULL, revision integer NOT NULL REFERENCES catalog_import,
        data jsonb NOT NULL, PRIMARY KEY(cve,revision))""")
    for table in ("catalog_import", "catalog_change"):
        cur.execute(f"""CREATE OR REPLACE TRIGGER protect_catalog BEFORE DELETE OR UPDATE ON {table}
            FOR EACH ROW EXECUTE FUNCTION guard_draft()""")
    cur.execute("""CREATE TABLE IF NOT EXISTS report_preferences(
        singleton boolean PRIMARY KEY CHECK(singleton), revision integer NOT NULL DEFAULT 1,
        layout text NOT NULL DEFAULT 'Summary', grouping text NOT NULL DEFAULT 'Status',
        host_limit integer NOT NULL DEFAULT 100)""")
    cur.execute(
        "INSERT INTO report_preferences(singleton) VALUES(true) ON CONFLICT DO NOTHING"
    )

    cur.execute("""CREATE TABLE IF NOT EXISTS reader_profile(
        name text PRIMARY KEY, revision integer NOT NULL CHECK(revision > 0),
        layout text NOT NULL, grouping text NOT NULL, host_limit integer NOT NULL
        CHECK(host_limit BETWEEN 1 AND 1000))""")
    cur.execute("""CREATE TABLE IF NOT EXISTS reader_settings(
        singleton boolean PRIMARY KEY CHECK(singleton), revision integer NOT NULL DEFAULT 1,
        nmap boolean NOT NULL DEFAULT true, nuclei boolean NOT NULL DEFAULT true,
        file_mib integer NOT NULL DEFAULT 4 CHECK(file_mib BETWEEN 1 AND 4))""")
    cur.execute(
        "INSERT INTO reader_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING"
    )


def readers(cur, lock=False):
    """Get installation preferences for offline file readers only."""
    cur.execute(
        "SELECT revision,nmap,nuclei,file_mib FROM reader_settings WHERE singleton"
        + (" FOR UPDATE" if lock else "")
    )
    revision, nmap, nuclei, limit = cur.fetchone()
    return {"revision": revision, "nmap": nmap, "nuclei": nuclei, "limit": limit}


@routes.get("/readers")
def get_readers():
    with storage.transaction() as cur:
        return readers(cur)


@routes.put("/readers")
def update_readers():
    """Audit atomic settings changes. Do not accept executable paths or command arguments."""
    body = g.body
    if (
        set(body) != {"revision", "nmap", "nuclei", "limit"}
        or type(body["revision"]) is not int
        or type(body["limit"]) is not int
        or not 1 <= body["limit"] <= 4
        or type(body["nmap"]) is not bool
        or type(body["nuclei"]) is not bool
    ):
        return {"message": "Check the reader settings and file size limit."}, 400
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        before = readers(cur, True)
        if before["revision"] != body["revision"]:
            return {"message": "Reader settings changed. Reload and review."}, 409
        if before == body:
            return before
        cur.execute(
            """UPDATE reader_settings SET revision=revision+1,nmap=%s,nuclei=%s,file_mib=%s
                     WHERE singleton""",
            (body["nmap"], body["nuclei"], body["limit"]),
        )
        after = readers(cur)
        console.record(
            cur,
            "Report readers",
            category="System",
            detail={"before": before, "after": after},
        )
        return after


def latest(cur):
    """Resolve the last published delta for each ID, including unchanged earlier entries."""
    cur.execute(
        "SELECT DISTINCT ON (cve) cve,data,revision FROM catalog_change ORDER BY cve,revision DESC"
    )
    return {key: (data, revision) for key, data, revision in cur.fetchall()}


def preferences(cur):
    """Return the installation-wide report layout with its optimistic edit version."""
    cur.execute(
        "SELECT revision,layout,grouping,host_limit FROM report_preferences WHERE singleton"
    )
    revision, layout, grouping, limit = cur.fetchone()
    return {
        "revision": revision,
        "layout": layout,
        "grouping": grouping,
        "limit": limit,
    }


@routes.get("")
def listing():
    """Read catalog, provenance and database counters from one consistent snapshot."""
    with storage.transaction() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        items = [
            {**data, "revision": revision} for data, revision in latest(cur).values()
        ]
        cur.execute("""SELECT revision,filename,source,digest,counts,created,display_name
            FROM catalog_import JOIN account ON actor=id ORDER BY revision DESC""")
        history = [
            {
                "revision": n,
                "filename": f,
                "source": s,
                "digest": d,
                "counts": c,
                "created": t.isoformat(),
                "actor": a,
            }
            for n, f, s, d, c, t, a in cur.fetchall()
        ]
        cur.execute("""SELECT current_setting('server_version'),pg_database_size(current_database()),
            (SELECT count(*) FROM evidence),(SELECT count(*) FROM report WHERE approved IS NOT NULL),
            (SELECT count(*) FROM engagement),(SELECT count(*) FROM knowledge_version),
            (SELECT count(*) FROM draft_version),(SELECT count(*) FROM catalog_change)""")
        version, size, *counts = cur.fetchone()
        return {
            "items": items,
            "history": history,
            "profile": preferences(cur),
            "database": {
                "version": version,
                "size": size,
                "counts": dict(
                    zip(
                        [
                            "Evidence receipts",
                            "Approved reports",
                            "Engagements",
                            "Knowledge versions",
                            "Draft versions",
                            "CVE revisions",
                        ],
                        counts,
                        strict=True,
                    )
                ),
            },
        }


@routes.get("/integrity")
def integrity():
    """Read only aggregate verification results. Raw receipts never leave PostgreSQL."""
    with storage.transaction() as cur:
        cur.execute("""SELECT count(*),count(*) FILTER(WHERE verified IS NOT TRUE),clock_timestamp()
        FROM (SELECT encode(sha256(original),'hex')=sha256 AS verified FROM evidence
          UNION ALL SELECT encode(sha256(document),'hex')=digest FROM report WHERE approved IS NOT NULL) AS files""")
        total, invalid, stamp = cur.fetchone()
        return {"total": total, "invalid": invalid, "time": stamp.isoformat()}


@routes.get("/profile")
def read_profile():
    """Read report preferences without downloading the vulnerability catalog."""
    with storage.transaction() as cur:
        return preferences(cur)


def valid_layout(body):
    """Only aggregate presentation fields can be stored in either preference."""
    return (
        body.get("layout") in ("Summary", "Inventory", "Coverage")
        and body.get("grouping") in ("Status", "Address family", "Device type")
        and type(body.get("limit")) is int
        and 1 <= body["limit"] <= 1000
        and type(body.get("revision")) is int
        and 0 <= body["revision"] < 2147483647
    )


@routes.route("/reader-profiles", methods=["GET", "PUT"])
def reader_profiles():
    """Named reader templates stay separate from the active installation settings."""
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        if request.method == "GET":
            cur.execute(
                "SELECT name,revision,layout,grouping,host_limit FROM reader_profile ORDER BY name"
            )
            return {
                "items": [
                    dict(
                        zip(
                            ("name", "revision", "layout", "grouping", "limit"),
                            row,
                            strict=True,
                        )
                    )
                    for row in cur.fetchall()
                ]
            }
        body = g.body
        name = body.get("name")
        if (
            set(body) != {"name", "layout", "grouping", "limit", "revision"}
            or not valid_layout(body)
            or not isinstance(name, str)
            or not re.fullmatch(r"[\w .()-]{1,60}", name)
            or not name.strip()
        ):
            return {"message": "Check the name and reader settings."}, 400
        name = name.strip()
        values = (body["layout"], body["grouping"], body["limit"], name)
        if not body["revision"]:
            cur.execute(
                """INSERT INTO reader_profile(layout,grouping,host_limit,name,revision)
             VALUES(%s,%s,%s,%s,1) ON CONFLICT DO NOTHING RETURNING revision""",
                values,
            )
        else:
            cur.execute(
                """UPDATE reader_profile SET layout=%s,grouping=%s,host_limit=%s,revision=revision+1
              WHERE name=%s AND revision=%s RETURNING revision""",
                (*values, body["revision"]),
            )
        row = cur.fetchone()
        if not row:
            return {
                "message": "Name in use or profile changed. Reload before editing."
            }, 409
        console.record(
            cur,
            "Report reader profile saved",
            category="System",
            detail={"name": name, "revision": row[0]},
        )
        return {**body, "name": name, "revision": row[0]}, 201 if not body[
            "revision"
        ] else 200


@routes.put("/profile")
def save_profile():
    """Reject stale edits and persist only offline display preferences."""
    body = g.body
    if set(body) != {"layout", "grouping", "limit", "revision"} or not valid_layout(
        body
    ):
        return {"message": "Check report settings."}, 400
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        before = preferences(cur)
        cur.execute(
            """UPDATE report_preferences SET layout=%s,grouping=%s,host_limit=%s,revision=revision+1
            WHERE singleton AND revision=%s""",
            (body["layout"], body["grouping"], body["limit"], body["revision"]),
        )
        if not cur.rowcount:
            return {
                "message": "Profile changed. Refresh and review the current version."
            }, 409
        after = preferences(cur)
        console.record(
            cur,
            "Nmap report preferences",
            category="System",
            detail={"before": before, "after": after},
        )
        return after


def validate(row):
    """Validate KEV dates and identifiers without interpreting the supplied text."""
    if any(not row.get(k) for k in REQUIRED):
        return "Missing required field"
    if any(
        len(v) > 12000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", v)
        for v in row.values()
    ):
        return "Invalid characters or oversized field"
    if not re.fullmatch(r"CVE-[0-9]{4}-[0-9]{4,12}", row["cveID"]):
        return "Invalid CVE ID"
    if row["knownRansomwareCampaignUse"] not in ("Known", "Unknown"):
        return "Expected Known or Unknown"
    try:
        for k in ("dateAdded", "dueDate"):
            if date.fromisoformat(row[k]).isoformat() != row[k]:
                return "Expected YYYY-MM-DD"
    except ValueError:
        return "Invalid date"
    if row["dueDate"] < row["dateAdded"]:
        return "Due date precedes addition"
    return ""


def parse(raw):
    """Parse quoted multiline cells and track their physical starting lines."""
    reader = csv.reader(
        io.StringIO(raw.removeprefix("\ufeff"), newline=""), strict=True
    )
    header = [k.strip() for k in next(reader, [])]
    if (
        len(set(header)) != len(header)
        or not set(REQUIRED) <= set(header)
        or not set(header) <= set(FIELDS)
    ):
        raise ValueError("Expected KEV CSV headers")
    records = []
    first = {}
    conflicts = set()
    while True:
        line = reader.line_num + 1
        cells = next(reader, None)
        if cells is None:
            break
        if not cells:
            continue
        if len(records) >= 10000:
            raise ValueError("Too many records")
        row = dict.fromkeys(FIELDS, "")
        row.update(zip(header, (v.strip() for v in cells), strict=False))
        key = row["cveID"] = row["cveID"].upper()
        error = validate(row) if len(cells) == len(header) else "Wrong column count"
        if not error and first.setdefault(key, row) != row:
            conflicts.add(key)
        records.append((line, row, error))
    if not records:
        raise ValueError("Empty file")
    return records, conflicts, set(FIELDS) - set(header)


def compare(parsed, existing):
    """Classify once per record. Reject all conflicting variants to avoid file-order wins."""
    records, conflicts, omitted = parsed
    changes = {}
    rows = []
    counts = dict.fromkeys(("new", "updated", "duplicate", "rejected"), 0)
    for line, row, error in records:
        key = row["cveID"]
        # Omitted optional columns differ from explicitly blank cells.
        previous = existing.get(key)
        if previous:
            for field in omitted:
                row[field] = previous[0][field]
        if key in conflicts:
            error = "Conflicting rows for this CVE"
        if error:
            status = "rejected"
        elif key in changes or (key in existing and existing[key][0] == row):
            status = "duplicate"
        else:
            status = "updated" if key in existing else "new"
            changes[key] = row
        rows.append(
            {
                "line": line,
                "id": key[:32],
                "status": status,
                "reason": error,
                "changed": [f for f in FIELDS if previous[0][f] != row[f]]
                if status == "updated"
                else [],
                "title": row["vulnerabilityName"][:180],
            }
        )
        counts[status] += 1
    return changes, rows, counts


@routes.post("/import")
def upload():
    """Bind confirmation to the actor, file bytes, source and current revision."""
    body = g.body
    if not all(isinstance(body.get(k), str) for k in ("raw", "source", "filename")):
        return {"message": "Choose a CSV and enter its source."}, 400
    name = body["filename"].strip()
    source = body["source"].strip()
    raw = body["raw"]
    if not (
        name.lower().endswith(".csv") and len(name) <= 200 and 0 < len(source) <= 120
    ) or re.search(r"[\x00-\x1f\ud800-\udfff]", source + name):
        return {"message": "Check filename and source."}, 400
    try:
        data = raw.encode()
        if len(data) > MAX_BYTES:
            return {"message": "Maximum file size is 4 MiB."}, 413
        parsed = parse(raw)
    except (ValueError, csv.Error):
        return {
            "message": "Use a UTF-8 KEV CSV with valid headers, quoting and 1–10,000 records."
        }, 400
    digest = hashlib.sha256(data).hexdigest()
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        cur.execute("LOCK TABLE catalog_import IN SHARE ROW EXCLUSIVE MODE")
        cur.execute("SELECT coalesce(max(revision),0) FROM catalog_import")
        revision = cur.fetchone()[0]
        identity = json.dumps([revision, g.user["id"], digest, name, source]).encode()
        token = hmac.new(SIGNING_KEY, identity, "sha256").hexdigest()
        if "token" in body and (
            not isinstance(body["token"], str)
            or not body["token"].isascii()
            or not hmac.compare_digest(token, body["token"])
        ):
            return {
                "message": "The preview expired. Preview the current file again."
            }, 409
        changes, rows, counts = compare(parsed, latest(cur))
        if "token" not in body:
            return {
                "token": token,
                "digest": digest,
                "counts": counts,
                "rows": rows,
                "revision": revision,
            }
        if not changes:
            return {"message": "No new or updated records."}, 409
        revision += 1
        cur.execute(
            """INSERT INTO catalog_import(revision,actor,filename,source,digest,counts)
            VALUES(%s,%s,%s,%s,%s,%s)""",
            (revision, g.user["id"], name, source, digest, json.dumps(counts)),
        )
        cur.execute(
            """INSERT INTO catalog_change(cve,revision,data)
            SELECT key,%s,value FROM jsonb_each(%s::jsonb)""",
            (revision, json.dumps(changes)),
        )
        console.record(
            cur,
            "KEV catalog imported",
            detail={"revision": revision, **counts},
            sensitive=True,
        )
        return {"revision": revision, "counts": counts}, 201
