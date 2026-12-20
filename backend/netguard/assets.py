"""Engagement-scoped projections of applied observations and human decisions."""

import hashlib
import json
from collections import defaultdict

from flask import Blueprint, g, request

from . import asset_samples, console, dictionary, evidence, knowledge, storage
from .engagements import invalid
from .observations import valid_record

routes = Blueprint("assets", __name__)


def initialize(cur):
    """Keep append-only decision history separate from immutable evidence."""
    cur.execute("""CREATE TABLE IF NOT EXISTS asset_decision(
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        engagement_id uuid NOT NULL REFERENCES engagement,
        target text NOT NULL, mode text NOT NULL, value text NOT NULL,
        reason text NOT NULL, basis jsonb NOT NULL, actor uuid NOT NULL REFERENCES account,
        decided timestamptz DEFAULT clock_timestamp())""")
    cur.execute(
        "CREATE INDEX IF NOT EXISTS asset_history ON asset_decision(engagement_id,id)"
    )


def observations(cur, eid, lock):
    """Read one applied run per receipt. A re-read cannot multiply observations."""
    cur.execute(
        """SELECT id,state,original,sha256 FROM evidence
        WHERE engagement_id=%s ORDER BY serial"""
        + (" FOR SHARE" if lock else ""),
        (eid,),
    )
    for uid, state, raw, expected in cur.fetchall():
        # Only these structured receipt types are inventory inputs. Ordinary
        # notes may look like JSON but have no asset semantics.
        if state["source"] not in asset_samples.PROFILE_NAMES:
            continue
        if not state["applied"]:
            continue
        run = state["runs"][state["applied"] - 1]
        verified = evidence.check(evidence.load_original(raw), expected) == "Verified"
        yield from reading_rows(uid, state, run, verified)


def reading_rows(uid, state, run, verified):
    """Use the same identity checks for live values and draft observation history."""
    for line, text in run["values"].items():
        if not text.startswith("{"):
            continue
        try:
            row = json.loads(text)
        except json.JSONDecodeError:
            continue
        if not isinstance(row, dict) or not valid_record(row):
            continue
        yield (
            row,
            {
                "id": str(uid),
                "number": state["number"],
                "line": line,
                "verified": verified,
            },
        )


def collect(rows):
    """Group by stable domain keys, never by a displayed name or a reading ID."""
    assets, fields, cases, links = {}, {}, {}, defaultdict(list)
    for row, src in rows:
        if "link" in row:
            links[tuple(sorted(row["link"]))].append(src)
            continue
        aid = row["asset"]
        asset = assets.setdefault(
            aid,
            {
                "id": aid,
                "services": [],
                "incomplete": [],
                "sources": [],
                "names": [],
                "addresses": [],
            },
        )
        asset["sources"].append(src)
        for k in ("name", "alias", "address"):
            if k in row and src["verified"]:
                values = asset["addresses" if k == "address" else "names"]
                if row[k] not in values:
                    values.append(row[k])
        if "port" in row:
            if not row.get("protocol"):
                asset["incomplete"].append({"port": row["port"], "source": src})
                continue
            service = f"{aid}/{row['protocol']}/{row['port']}"
            if src["verified"] and service not in asset["services"]:
                asset["services"].append(service)
            for label in ("service", "version"):
                if label not in row:
                    continue
                field = fields.setdefault(service + "/" + label, {"options": {}})
                field["options"].setdefault(row[label], []).append(src)
        if "case" in row:
            # The local definitions describe asset-level cases. A later service
            # association must not produce a second instance of the same case.
            key = aid + "/" + row["case"]
            case = cases.setdefault(
                key,
                {
                    "asset": aid,
                    "definition": row["case"],
                    "sources": [],
                    "severitySources": [],
                    "severity": None,
                    "status": "Potential",
                    "service": "",
                    "missing": "",
                },
            )
            case["sources"].append(src)
            if not src["verified"]:
                continue
            if row.get("certainty") == "Confirmed":
                case["status"] = "Confirmed"
            if "severity" in row:
                case["severity"] = row["severity"]
                case["severitySources"].append(src)
            if "missing" in row:
                case["missing"] = row["missing"]
    edges = [
        {"ends": list(pair), "sources": sources}
        for pair, sources in links.items()
        if len(set(pair)) == 2
        and all(a in assets for a in pair)
        and any(s["verified"] for s in sources)
    ]
    linked = {node for edge in edges for node in edge["ends"]}
    return {
        "assets": assets,
        "fields": fields,
        "cases": cases,
        "links": edges,
        "unlinked": sorted(set(assets) - linked),
    }


def project(cur, eid, lock, *, rows=None):
    """Replay a decision only against its own field's unchanged support.

    Compare source IDs, line positions, integrity and values. Reading numbers
    and timestamps do not participate in the comparison.
    """
    mapping = dictionary.pinned(cur, eid)
    source = observations(cur, eid, lock) if rows is None else rows
    data = collect((dictionary.normalize(mapping,row),src) for row,src in source)
    for field in data["fields"].values():
        field.update(history=[], choice=None, reopened=False)
    for case in data["cases"].values():
        case.update(history=[], blocked=not any(s["verified"] for s in case["sources"]))
    cur.execute(
        """SELECT d.id,target,mode,value,reason,basis,a.display_name,decided
        FROM asset_decision d JOIN account a ON d.actor=a.id WHERE engagement_id=%s ORDER BY d.id""",
        (eid,),
    )
    for serial, key, mode, value, reason, basis, actor, at in cur.fetchall():
        entry = {
            "id": serial,
            "actor": actor,
            "time": at.isoformat(),
            "mode": mode,
            "value": value,
            "reason": reason,
        }
        if mode == "importance" and key in data["assets"]:
            data["assets"][key]["importance"] = entry
            continue
        item = data["fields"].get(key) or data["cases"].get(key)
        if item is None:
            continue
        item["history"].append(entry)
        if "options" in item:
            item["reopened"] = basis != item["options"]
            item["choice"] = None if item["reopened"] else entry
        elif mode == "link":
            item["service"] = (
                value if value in data["assets"][item["asset"]]["services"] else ""
            )
        elif mode == "confirm" and basis == case_basis(item) and not item["blocked"]:
            item["status"] = "Confirmed"
    knowledge.enrich(cur, eid, data)
    # Optimistic concurrency token over the entire visible comparison.
    data["revision"] = hashlib.sha256(
        json.dumps(data, sort_keys=True).encode()
    ).hexdigest()
    return data


def case_basis(item):
    """Keep certainty independent from service links and field decisions."""
    return {k: item[k] for k in ("sources", "missing", "severity")}


def validate(data, body):
    """Reject unsupported values, cross-asset links and incomplete decisions."""
    target, mode, value, reason = (
        body.get(k, "") for k in ("target", "mode", "value", "reason")
    )
    if not all(
        isinstance(x, str) and "\x00" not in x for x in (target, mode, value, reason)
    ):
        return None
    if mode == "refresh" and not reason:
        reason = "Knowledge refresh"
    if not reason.strip() or len(reason) > 500:
        return None
    if (
        mode == "importance"
        and target in data["assets"]
        and value in ("High", "Normal", "Low")
    ):
        return {"asset": target}
    if (
        mode == "refresh"
        and target == ""
        and value == ""
        and data["knowledge"]["latest"] > data["knowledge"]["version"]
    ):
        return data["knowledge"]
    if target in data["fields"]:
        options = data["fields"][target]["options"]
        verified = [
            k for k, sources in options.items() if any(s["verified"] for s in sources)
        ]
        valid = (mode == "select" and value in verified) or (
            mode in ("separate", "ambiguous") and not value
        )
        if len(verified) >= 2 and valid:
            return options
    if target in data["cases"]:
        item = data["cases"][target]
        if item["blocked"]:
            return None
        if mode == "confirm" and not value and item["status"] == "Potential":
            return case_basis(item)
        if (
            mode == "link"
            and value != item["service"]
            and value in data["assets"][item["asset"]]["services"]
        ):
            return case_basis(item)
    return None


@routes.route("/api/v1/engagements/<uuid:eid>/assets", methods=["GET", "POST"])
def inventory(eid):
    """Authorize every read and serialize decisions against assignment changes."""
    writing = request.method == "POST"
    with storage.transaction() as cur:
        cur.execute(
            """SELECT id FROM engagement WHERE id=%s AND approved IS NOT NULL"""
            + (" AND closed_at IS NULL FOR UPDATE" if writing else " FOR SHARE"),
            (eid,),
        )
        if not cur.fetchone():
            return invalid("Engagement unavailable.", 404)
        if g.user["role"] != "manager":
            cur.execute(
                """SELECT 1 FROM assignment a JOIN account u ON a.user_id=u.id
              WHERE a.engagement_id=%s AND (a.end_at IS NULL OR a.final_name IS NOT NULL) AND u.id=%s AND a.role=%s
              AND u.role=a.role AND u.active AND u.session_digest=%s AND u.session_expiry>now()
              FOR SHARE OF a""",
                (eid, g.user["id"], g.user["role"], g.key),
            )
            if not cur.fetchone():
                return invalid("Engagement unavailable.", 404)
        data = project(cur, eid, writing)
        if not writing:
            return data
        body = g.body
        if data["revision"] != body.get("revision"):
            return invalid("Data changed. Reload and review before confirming.", 409)
        basis = validate(data, body)
        if basis and body.get("mode") == "refresh":
            knowledge.repin(cur, eid, basis["latest"])
        if not basis:
            return invalid("Check the decision, supporting sources and reason.")
        cur.execute(
            """INSERT INTO asset_decision(engagement_id,target,mode,value,reason,basis,actor)
           VALUES(%s,%s,%s,%s,%s,%s,%s)""",
            (
                eid,
                body.get("target", ""),
                body["mode"],
                body.get("value", ""),
                body.get("reason", "Knowledge refresh").strip(),
                json.dumps(basis),
                g.user["id"],
            ),
        )
        console.record(cur,"Asset decision",eid,detail={"mode":body["mode"]})
        return project(cur, eid, False)
