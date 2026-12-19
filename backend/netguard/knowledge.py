"""Local, versioned reference data. Never edit observations or infer certainty."""

import hashlib
import json
import re

from flask import Blueprint, g, request

from . import console, storage
from .engagements import invalid

routes = Blueprint("knowledge", __name__)
LEVELS = ("Critical", "High", "Medium", "Low", "Informational")
BASE = {
    "owner-missing": {
        "source": "Demo register",
        "severity": "Medium",
        "guidance": "Verify ownership against the approved asset register.",
    },
    "date-missing": {
        "source": "Demo register",
        "severity": None,
        "guidance": "Ask the records team for a dated review entry.",
    },
}


def initialize(cur):
    """Seed once. The local mapping dictionary is independent of imported advice."""
    cur.execute("""CREATE TABLE IF NOT EXISTS knowledge_version(
    version integer PRIMARY KEY, items jsonb NOT NULL, metadata jsonb NOT NULL,
    actor uuid REFERENCES account, created timestamptz NOT NULL DEFAULT clock_timestamp())""")
    cur.execute(
        """INSERT INTO knowledge_version VALUES (1,%s,'{}',NULL,DEFAULT)
    ON CONFLICT DO NOTHING""",
        (json.dumps(BASE),),
    )
    cur.execute("""CREATE TABLE IF NOT EXISTS knowledge_pin(
    engagement_id uuid PRIMARY KEY REFERENCES engagement, version integer NOT NULL REFERENCES knowledge_version)""")


def latest(cur):
    cur.execute(
        "SELECT version,items FROM knowledge_version ORDER BY version DESC LIMIT 1"
    )
    return cur.fetchone()


def clean(value, limit):
    return (
        isinstance(value, str)
        and 0 < len(value) <= limit
        and value.strip() == value
        and value.isprintable()
    )


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError
    return dict(pairs)


def classify(raw, source, items):
    """First valid row per key wins. Reject conflicting repeats, retain other keys."""
    counts = {"new": 0, "updated": 0, "duplicate": 0, "rejected": 0}
    rows = []
    seen = set()
    for number, line in enumerate(raw.splitlines(), 1):
        status, reason = "rejected", "Expected key, severity and guidance"
        try:
            row = json.loads(line, object_pairs_hook=unique)
            if not isinstance(row, dict) or set(row) != {"key", "severity", "guidance"}:
                raise ValueError
            key = row.pop("key")
            if not isinstance(key, str) or not re.fullmatch(
                "[a-z0-9][a-z0-9-]{0,63}", key
            ):
                raise ValueError
            if row["severity"] not in (*LEVELS, None) or not clean(
                row["guidance"], 500
            ):
                raise ValueError
            row["source"] = source
            reason = key
            if items.get(key) == row:
                status = "duplicate"
            elif key in seen:
                reason = "Conflicting repeat of " + key
            else:
                status = "updated" if key in items else "new"
                items[key] = row
            seen.add(key)
        except (ValueError, RecursionError):
            pass
        counts[status] += 1
        rows.append({"line": number, "status": status, "reason": reason})
    return {"rows": rows, "counts": counts}


@routes.route("/api/v1/knowledge", methods=["GET", "POST"])
def library():
    """Serialize publication and bind confirmation to both content and base version."""
    with storage.transaction() as cur:
        if request.method == "GET":
            version, items = latest(cur)
            cur.execute("""SELECT version,metadata,display_name,created FROM knowledge_version
            JOIN account ON actor=account.id ORDER BY version DESC LIMIT 20""")
            return {
                "version": version,
                "items": items,
                "history": [
                    dict(version=v, **m, actor=a, time=t.isoformat())
                    for v, m, a, t in cur.fetchall()
                ],
            }
        raw, source, name = (g.body.get(k) for k in ("raw", "source", "filename"))
        if (
            not clean(source, 100)
            or not clean(name, 160)
            or not isinstance(raw, str)
            or not raw.strip()
            or len(raw.splitlines()) > 200
        ):
            return invalid("Provide a named source and 1–200 JSON lines.")
        try:
            content = raw.encode()
        except UnicodeError:
            return invalid("Expected UTF-8.")
        if len(content) > 65536:
            return invalid("File exceeds 64 KiB.")
        cur.execute("LOCK TABLE knowledge_version IN SHARE ROW EXCLUSIVE MODE")
        version, items = latest(cur)
        meta = {
            "filename": name,
            "source": source,
            "digest": hashlib.sha256(content).hexdigest(),
        }
        token = hashlib.sha256(
            json.dumps([version, meta, g.user["id"]], default=str).encode()
        ).hexdigest()
        result = classify(raw, source, items)
        if "token" not in g.body:
            return dict(**result, token=token, version=version)
        if token != g.body["token"]:
            return invalid("Preview expired. Preview again.", 409)
        counts = result["counts"]
        if not counts["new"] + counts["updated"]:
            return invalid("Nothing to import.")
        # Preserve existing analyses on their original edition, including pre-upgrade data.
        cur.execute(
            """INSERT INTO knowledge_pin SELECT DISTINCT engagement_id,%s::integer FROM evidence
        WHERE state->>'applied' IS NOT NULL ON CONFLICT DO NOTHING""",
            (version,),
        )
        cur.execute(
            "INSERT INTO knowledge_version(version,items,metadata,actor) VALUES (%s,%s,%s,%s)",
            (
                version + 1,
                json.dumps(items),
                json.dumps(dict(**meta, counts=counts)),
                g.user["id"],
            ),
        )
        console.record(cur,"Knowledge published",detail={"before":version,"after":version+1})
        return {"version": version + 1}


def enrich(cur, eid, data):
    """Expose only matched definitions and a comparison for this engagement."""
    newest, updated = latest(cur)
    cur.execute(
        """SELECT version,items FROM knowledge_pin JOIN knowledge_version USING(version)
    WHERE engagement_id=%s""",
        (eid,),
    )
    version, items = cur.fetchone() or (newest, updated)
    changes = {}
    for case in data["cases"].values():
        key = case["definition"]
        ref = items.get(key)
        if updated.get(key) != ref:
            changes[key] = {"before": ref, "after": updated[key]}
        observed = case["severity"]
        known = ref and ref["severity"]
        conflict = bool(observed and known and observed != known)
        priority = None
        if case["status"] == "Confirmed" and not case["blocked"] and not conflict:
            priority = observed or known
        case["analysis"] = {
            "reference": ref,
            "conflict": conflict,
            "priority": priority,
        }
    data["knowledge"] = {"version": version, "latest": newest, "changes": changes}


def repin(cur, eid, version):
    """Advance only after the analyst confirms the displayed comparison."""
    cur.execute(
        """INSERT INTO knowledge_pin VALUES (%s,%s) ON CONFLICT(engagement_id)
    DO UPDATE SET version=excluded.version""",
        (eid, version),
    )
