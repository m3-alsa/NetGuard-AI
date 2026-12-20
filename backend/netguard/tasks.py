"""Ordered local sample processing. No external inputs, commands or hosts."""

import json
import re
from datetime import UTC, datetime
from uuid import UUID

from flask import Blueprint, g, request
from simple_websocket import ConnectionClosed, Server

from . import asset_samples, console, evidence, notices, storage
from .engagements import clean, invalid, period

routes = Blueprint("tasks", __name__, url_prefix="/api/v1/tasks")
profiles = {
    **asset_samples.PROFILES,
    "inventory": ("Asset list", "Count records"),
    "labels": ("Asset list", "Count unique labels"),
    "summary": ("Review notes", "Count notes"),
    "missing": ("Review notes", "Recovery exercise"),
    "copy": ("Asset list", "Copy interruption"),
    "partial": ("Review notes", "Incomplete record"),
}
samples = {
    **asset_samples.SAMPLES,
    "Asset list": ["Desktop", "Printer", "Desktop"],
    "Review notes": ["Check owner", "Confirm location"],
}


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS analyst_task(
      id uuid PRIMARY KEY, engagement_id uuid REFERENCES engagement NOT NULL,
      number integer NOT NULL, creator uuid NOT NULL REFERENCES account,
      state jsonb NOT NULL, updated timestamptz NOT NULL DEFAULT now(),
      UNIQUE(engagement_id,number))""")


def now():
    return datetime.now(UTC).isoformat()


def record(t, message, actor="Worker", uid=None):
    t["version"] += 1
    t["updated"] = now()
    t["events"].append(
        {"actor": actor, "user": uid, "time": t["updated"], "message": message}
    )


def persist(cur, t):
    console.record(
        cur,
        "Task " + t["status"],
        t["engagement"],
        category="Background" if not t["events"][-1].get("user") else "Audit",
        detail={"task": t["number"]},
    )
    cur.execute(
        "UPDATE analyst_task SET state=%s, updated=clock_timestamp() WHERE id=%s",
        (json.dumps(t), t["id"]),
    )


@routes.get("")
def listing():
    with storage.transaction() as cur:
        cur.execute(
            """SELECT t.state FROM analyst_task t JOIN assignment a USING(engagement_id)
           WHERE a.role='analyst' AND a.user_id=%s AND a.end_at IS NULL
           ORDER BY CASE t.state->>'status' WHEN 'Needs decision' THEN 0 WHEN 'Running' THEN 1 ELSE 2 END, t.updated DESC""",
            (g.user["id"],),
        )
        return {
            "items": [row[0] for row in cur.fetchall()],
            "profiles": [
                {"id": k, "source": v[0], "name": v[1]} for k, v in profiles.items()
            ],
        }


def stream_revision(cur, tid, token):
    """Return a change cursor only for a current session and assignment."""
    cur.execute(
        """SELECT (t.state->>'version')::integer, a.id
           FROM analyst_task t JOIN assignment a USING(engagement_id)
           JOIN account u ON u.id=a.user_id
           WHERE t.id=%s AND u.session_digest=%s AND u.session_expiry>now()
           AND u.active AND NOT u.must_change AND u.role='analyst'
           AND a.role='analyst' AND a.end_at IS NULL""",
        (tid, token),
    )
    return cur.fetchone()


@routes.route("/<uuid:tid>/stream", websocket=True)
def task_stream(tid):
    """Send only revision changes. REST reauthorizes the ordered task history."""
    if not notices.trusted_origin():
        return "", 403
    with storage.transaction() as cur:
        initial = stream_revision(cur, tid, g.key)
    if not initial:
        return "", 404
    ws = Server.accept(request.environ, ping_interval=15, max_message_size=128)
    last = None
    try:
        while ws.connected:
            # Never keep a connection or a database lock while waiting for events.
            with storage.transaction() as cur:
                row = stream_revision(cur, tid, g.key)
            if not row or row[1] != initial[1]:
                # Invalidate visible data even if REST synchronization is delayed.
                ws.send("revoked")
                break
            if row[0] != last:
                last = row[0]
                ws.send(str(last))
            if ws.receive(timeout=1) is not None:
                break
    except (ConnectionClosed, OSError, storage.dbapi.Error):
        pass
    finally:
        notices.finish_socket(ws)
    return ""


def authorized(cur, eid):
    cur.execute(
        """SELECT e.data FROM engagement e JOIN assignment a ON a.engagement_id=e.id
     JOIN account u ON a.user_id=u.id WHERE e.id=%s AND a.role='analyst' AND a.end_at IS NULL
     AND u.id=%s AND u.active AND u.role='analyst' AND u.session_digest=%s AND u.session_expiry>now()
     AND e.approved IS NOT NULL FOR UPDATE OF e,a""",
        (eid, g.user["id"], g.key),
    )
    row = cur.fetchone()
    if not row:
        return invalid("Assignment unavailable.", 404)
    if period(row[0], datetime.now(UTC)) != "Valid":
        return invalid("Authorization is not current.", 403)


def operation_spec(entry):
    """Resolve one immutable local profile and its optional, display-only label.

    Old clients send a profile ID. Never accept client-supplied sources, worker
    status or attempts. Labels stay outside the input used by the worker.
    """
    if isinstance(entry, str):
        entry = {"profile": entry}
    if not isinstance(entry, dict) or set(entry) - {"profile", "label"}:
        raise ValueError
    profile = entry.get("profile")
    label = entry.get("label", "")
    if (
        not isinstance(profile, str)
        or profile not in profiles
        or not isinstance(label, str)
        or len(label) > 60
        or re.search(
            r"[\x00-\x1f\x7f-\x9f\ud800-\udfff\u2028-\u202e\u2066-\u2069]", label
        )
    ):
        raise ValueError
    return profile, label.strip()


@routes.post("")
def create():
    try:
        fields = clean(g.body, ["name", "description", "engagement", "id"])
        eid = UUID(fields["engagement"])
        tid = UUID(fields["id"])
    except ValueError:
        return invalid("Check engagement, task ID and text fields.")
    ops = g.body.get("operations")
    if (
        not fields["name"]
        or len(fields["name"]) > 90
        or not isinstance(ops, list)
        or not 1 <= len(ops) <= 20
    ):
        return invalid("Use a name and 1–20 available sample profiles.")
    try:
        sequence = [operation_spec(entry) for entry in ops]
    except ValueError:
        return invalid(
            "Choose available profiles and single-line labels up to 60 characters."
        )
    with storage.transaction() as cur:
        denied = authorized(cur, eid)
        if denied:
            return denied
        cur.execute(
            "SELECT coalesce(max(number),0)+1 FROM analyst_task WHERE engagement_id=%s",
            (eid,),
        )
        uid = g.user["id"]
        t = {
            **fields,
            "number": cur.fetchone()[0],
            "creator": uid,
            "createdBy": g.user["name"],
            "status": "Ready",
            "version": 0,
            "index": 0,
            "events": [],
            "operations": [
                {
                    "profile": p,
                    "label": label,
                    "source": profiles[p][0],
                    "name": profiles[p][1],
                    "status": "Waiting",
                    "attempts": [],
                }
                for p, label in sequence
            ],
        }
        record(t, "Task saved", g.user["name"], uid)
        cur.execute(
            """INSERT INTO analyst_task(id,engagement_id,number,creator,state)
         VALUES(%s,%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING RETURNING id""",
            (tid, eid, t["number"], uid, json.dumps(t)),
        )
        if cur.fetchone():
            console.record(cur, "Task saved", eid)
            return t, 201
        cur.execute(
            "SELECT state FROM analyst_task WHERE id=%s AND engagement_id=%s AND creator=%s",
            (tid, eid, uid),
        )
        row = cur.fetchone()
        if (
            row
            and all(row[0][k] == v for k, v in fields.items())
            and [(x["profile"], x.get("label", "")) for x in row[0]["operations"]]
            == sequence
        ):
            return row[0]
        return invalid("Task ID already used.", 409)


def advance(t):
    if t["index"] + 1 == len(t["operations"]):
        t["status"] = "Completed"
    else:
        t["index"] += 1
        t["status"] = "Running"


@routes.post("/<uuid:tid>")
def decide(tid):
    with storage.transaction() as cur:
        cur.execute("SELECT engagement_id FROM analyst_task WHERE id=%s", (tid,))
        row = cur.fetchone()
        if not row:
            return invalid("Assignment unavailable.", 404)
        denied = authorized(cur, row[0])
        if denied:
            return denied
        cur.execute("SELECT state FROM analyst_task WHERE id=%s FOR UPDATE", (tid,))
        t = cur.fetchone()[0]
        action = g.body.get("action")
        version = g.body.get("version")
        if (
            type(version) is not int
            or t["version"] != version
            or action
            not in {
                "Ready": ["start"],
                "Running": ["pause"],
                "Paused": ["resume"],
                "Needs decision": ["retry", "skip"],
            }.get(t["status"], [])
        ):
            return invalid("State changed. Refresh and review before continuing.", 409)
        op = t["operations"][t["index"]]
        if op["status"] == "Copy failed" and action == "retry":
            return invalid("Prepare the existing evidence copy instead.", 409)
        message = f"O{t['index'] + 1} · {action}"
        if action in ("skip", "retry"):
            try:
                fields = clean(g.body, ["reason", "note"])
            except ValueError:
                return invalid("Invalid reason.")
            reason = fields["reason"]
            preset = "Input restored" if action == "retry" else "Coverage accepted"
            if reason not in (preset, "Other") or (
                reason == "Other" and not fields["note"]
            ):
                return invalid("Choose a reason for this action and explain Other.")
            message += " · " + reason + " " + fields["note"]
            op["attempts"][-1]["decision"] = {
                **fields,
                "action": action,
                "user": g.user["id"],
                "actor": g.user["name"],
                "time": now(),
            }
            if action == "skip":
                op["status"] = "Skipped"
                advance(t)
            else:
                op["status"] = "Waiting"
                t["status"] = "Running"
        else:
            t["status"] = "Paused" if action == "pause" else "Running"
        record(t, message, g.user["name"], g.user["id"])
        persist(cur, t)
        return t


def tick(cur):
    # Lock the engagement before the task, matching the HTTP decision path.
    cur.execute("""SELECT e.id,e.data FROM engagement e JOIN analyst_task t ON e.id=t.engagement_id
     WHERE e.closed_at IS NULL AND t.state->>'status'='Running' ORDER BY t.updated LIMIT 1 FOR UPDATE OF e SKIP LOCKED""")
    row = cur.fetchone()
    if not row:
        return
    eid, data = row
    cur.execute(
        """SELECT state FROM analyst_task WHERE engagement_id=%s AND state->>'status'='Running'
      ORDER BY updated LIMIT 1 FOR UPDATE""",
        (eid,),
    )
    row = cur.fetchone()
    if not row:
        return
    t = row[0]
    cur.execute(
        "SELECT 1 FROM assignment WHERE engagement_id=%s AND role='analyst' AND end_at IS NULL FOR SHARE",
        (eid,),
    )
    op = t["operations"][t["index"]]
    attempts = op["attempts"]
    if not cur.fetchone() or period(data, datetime.now(UTC)) != "Valid":
        t["status"] = "Paused"
        record(t, "Authorization expired or analyst unassigned")
    elif op["status"] == "Waiting":
        attempts.append({"started": now()})
        op["status"] = "Processing"
        record(t, f"O{t['index'] + 1} · Attempt {len(attempts)} started")
    else:
        last = attempts[-1]
        last["ended"] = now()
        if op["profile"] == "missing" and len(attempts) == 1:
            last["fault"] = "Sample unavailable on first attempt"
            t["status"] = "Needs decision"
            op["status"] = "Blocked"
            record(t, f"O{t['index'] + 1} · " + last["fault"])
        else:
            rows = samples[op["source"]]
            if op["profile"] == "labels":
                rows = list(dict.fromkeys(rows))
            last["result"] = len(rows)
            if evidence.capture(cur, t, rows):
                op["status"] = "Completed"
                record(t, f"O{t['index'] + 1} · Completed")
                advance(t)
            else:
                op["status"] = "Copy failed"
                last["fault"] = "Working copy unavailable"
                t["status"] = "Needs decision"
                record(t, "Copy failed · " + last["receipt"])
    persist(cur, t)
