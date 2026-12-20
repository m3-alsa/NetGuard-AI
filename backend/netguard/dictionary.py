"""Hybrid normalization vocabulary. Reference imports never change these editions."""

import hashlib
import json
import re
from collections import defaultdict

from flask import Blueprint, g, request

from . import asset_samples, console, storage

routes = Blueprint("dictionary", __name__, url_prefix="/api/v1")
FIELDS = {"Service": "service", "Finding": "case"}
BASE = {
    "Finding:" + key: {"key": key, "label": label, "category": "Finding", "aliases": []}
    for key, label in [
        ("owner-missing", "Missing owner"),
        ("date-missing", "Missing review date"),
    ]
}


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS dictionary_edition(
        version integer PRIMARY KEY, entries jsonb NOT NULL,actor uuid REFERENCES account,
        created timestamptz DEFAULT clock_timestamp())""")
    cur.execute("""CREATE TABLE IF NOT EXISTS dictionary_work(
        singleton boolean PRIMARY KEY CHECK(singleton), revision integer NOT NULL DEFAULT 1,
        entries jsonb NOT NULL, rejected jsonb NOT NULL DEFAULT '[]')""")
    cur.execute(
        "INSERT INTO dictionary_edition(version,entries) VALUES(1,%s) ON CONFLICT DO NOTHING",
        (json.dumps(BASE),),
    )
    cur.execute(
        "INSERT INTO dictionary_work(singleton,entries) VALUES(true,%s) ON CONFLICT DO NOTHING",
        (json.dumps(BASE),),
    )


def norm(v):
    return " ".join(v.casefold().split())


def index(entries):
    """A category and normalized spelling must resolve to exactly one stable key."""
    result = {}
    for item in entries.values():
        for value in [item["key"], item["label"], *item["aliases"]]:
            k = (item["category"], norm(value))
            if k in result and result[k]["key"] != item["key"]:
                raise ValueError("Already mapped to " + result[k]["key"])
            result[k] = item
    return result


def pinned(cur, eid):
    cur.execute(
        """SELECT entries FROM dictionary_edition d JOIN engagement e
       ON e.dictionary_version='local-v'||d.version WHERE e.id=%s""",
        (eid,),
    )
    row = cur.fetchone()
    return index(row[0] if row else BASE)


def normalize(mapping, row):
    """Project the pinned vocabulary without changing the immutable source row."""
    result = dict(row)
    for category, field in FIELDS.items():
        if field in row:
            item = mapping.get((category, norm(row[field])))
            if item:
                result[field] = item["key" if field == "case" else "label"]
    return result


def suggestions(cur, entries, rejected):
    """Count distinct verified receipts, never repeated lines or superseded readings."""
    from .assets import reading_rows

    known = index(entries)
    counts = defaultdict(set)
    original = {}
    cur.execute("""SELECT id,state FROM evidence WHERE state->>'applied' IS NOT NULL
    AND encode(sha256(original),'hex')=sha256 ORDER BY captured,id""")
    for uid, state in cur.fetchall():
        if state["source"] not in asset_samples.PROFILE_NAMES or not state["applied"]:
            continue
        run = state["runs"][state["applied"] - 1]
        for row, _ in reading_rows(uid, state, run, True):
            for category, field in FIELDS.items():
                value = row.get(field)
                if not value or (category, norm(value)) in known:
                    continue
                key = hashlib.sha256(
                    (category + ":" + norm(value)).encode()
                ).hexdigest()
                if key not in rejected:
                    counts[key].add(uid)
                    original[key] = (category, value)
    return [
        {
            "id": k,
            "category": original[k][0],
            "value": original[k][1],
            "count": len(ids),
        }
        for k, ids in counts.items()
    ]


def valid(entry):
    if not isinstance(entry, dict) or set(entry) != {
        "category",
        "key",
        "label",
        "aliases",
    }:
        return False
    aliases = entry["aliases"]
    return (
        entry["category"] in tuple(FIELDS)
        and isinstance(entry["key"], str)
        and bool(re.fullmatch("[a-z0-9][a-z0-9_-]{0,63}", entry["key"]))
        and isinstance(aliases, list)
        and len(aliases) <= 30
        and all(
            isinstance(v, str)
            and 0 < len(v) <= 120
            and v == v.strip()
            and v.isprintable()
            for v in [entry["label"], *aliases]
        )
        and len(set(map(norm, aliases))) == len(aliases)
    )


def snapshot(cur, revision, entries, rejected):
    cur.execute(
        """SELECT version,entries FROM dictionary_edition ORDER BY version DESC LIMIT 1"""
    )
    version, live = cur.fetchone()
    cur.execute("""SELECT d.version,d.created,a.display_name FROM dictionary_edition d
            LEFT JOIN account a ON a.id=d.actor ORDER BY d.version DESC LIMIT 20""")
    history = [
        {"version": v, "time": t.isoformat(), "actor": a or "System"}
        for v, t, a in cur.fetchall()
    ]
    return {
        "version": version,
        "revision": revision,
        "published": live,
        "entries": entries,
        "suggestions": suggestions(cur, entries, rejected),
        "history": history,
    }


@routes.route("/dictionary", methods=["GET", "POST"])
def dictionary():
    """Serialize editors against the shared draft. A stale tab cannot publish over changes."""
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        cur.execute(
            "SELECT revision,entries,rejected FROM dictionary_work"
            + (" FOR UPDATE" if request.method == "POST" else "")
        )
        revision, entries, rejected = cur.fetchone()
        current = snapshot(cur, revision, entries, rejected)
        if request.method == "GET":
            return current
        b = g.body
        action = b.get("action")
        if type(b.get("revision")) is not int or revision != b["revision"]:
            return {"message": "Dictionary changed. Reload before editing."}, 409
        detail = {"action": action, "revision": revision + 1}
        if action == "publish":
            if entries == current["published"]:
                return {"message": "No draft changes."}, 400
            if not all(valid(i) for i in entries.values()):
                return {"message": "Check draft definitions."}, 400
            index(entries)
            detail["version"] = current["version"] + 1
            cur.execute(
                "INSERT INTO dictionary_edition(version,entries,actor) VALUES(%s,%s,%s)",
                (detail["version"], json.dumps(entries), g.user["id"]),
            )
        elif action == "discard":
            entries = current["published"]
        elif action in ("save", "accept", "merge", "reject"):
            suggestion = None
            if action != "save":
                suggestion = next(
                    (
                        s
                        for s in current["suggestions"]
                        if s["id"] == b.get("suggestion")
                    ),
                    None,
                )
                if not suggestion:
                    return {"message": "Suggestion unavailable. Reload."}, 409
                detail["suggestion"] = suggestion["id"]
            if action == "reject":
                rejected.append(suggestion["id"])
            else:
                if action == "merge":
                    target = b.get("target")
                    if (
                        not isinstance(target, str)
                        or target not in entries
                        or entries[target]["category"] != suggestion["category"]
                    ):
                        return {"message": "Select a definition in this category."}, 400
                    entry = entries[target]
                    entry["aliases"].append(suggestion["value"])
                else:
                    entry = b.get("entry")
                if not valid(entry):
                    return {
                        "message": "Use a stable lowercase key, a name and up to 30 distinct aliases."
                    }, 400
                key = entry["category"] + ":" + entry["key"]
                if action != "merge" and (
                    (key in entries and b.get("editing") != key)
                    or (b.get("editing") and b["editing"] != key)
                ):
                    return {
                        "message": "Existing definition or changed key. Open the matching definition."
                    }, 409
                if action == "accept" and (
                    key in entries
                    or entry["category"] != suggestion["category"]
                    or norm(suggestion["value"])
                    not in map(norm, [entry["label"], entry["key"], *entry["aliases"]])
                ):
                    return {
                        "message": "Include the suggested spelling in the new definition."
                    }, 400
                entries[key] = entry
                try:
                    index(entries)
                except ValueError as exc:
                    return {"message": str(exc)}, 409
                detail["entry"] = key
        else:
            return {"message": "Unknown dictionary action."}, 400
        cur.execute(
            """UPDATE dictionary_work SET revision=revision+1,entries=%s,rejected=%s""",
            (json.dumps(entries), json.dumps(rejected)),
        )
        console.record(cur, "Dictionary " + action, category="System", detail=detail)
        return snapshot(cur, revision + 1, entries, rejected)
