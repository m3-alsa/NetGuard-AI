"""Evidence receipts for small, system-generated local sample outputs."""

import hashlib
import json
from datetime import UTC, datetime
from uuid import uuid4

from flask import Blueprint, g

from . import console, storage
from .engagements import invalid, period

routes = Blueprint("evidence", __name__, url_prefix="/api/v1/evidence")


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS evidence(
        id uuid PRIMARY KEY, engagement_id uuid NOT NULL REFERENCES engagement,
        serial int NOT NULL, task_id uuid NOT NULL REFERENCES analyst_task,
        operation int NOT NULL, attempt int NOT NULL, captured timestamptz NOT NULL DEFAULT clock_timestamp(),
        original bytea NOT NULL, sha256 text NOT NULL, working bytea, state jsonb NOT NULL,
        UNIQUE(engagement_id,serial), UNIQUE(task_id,operation,attempt))""")
    cur.execute("""CREATE OR REPLACE FUNCTION guard_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Evidence receipt is immutable'; END; $$""")
    cur.execute("""CREATE OR REPLACE TRIGGER protect_receipt BEFORE DELETE OR UPDATE OF
       id,engagement_id,serial,task_id,operation,attempt,captured,original,sha256 ON evidence
       FOR EACH ROW EXECUTE FUNCTION guard_receipt()""")


def stamp():
    return datetime.now(UTC).isoformat()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def load_original(raw):
    # Storage boundary for the local bytea backend.
    return bytes(raw)


def check(raw, expected):
    if raw is None:
        return "Unavailable"
    return "Verified" if digest(raw) == expected else "Mismatch"


def log(state, message, actor=None):
    state["version"] += 1
    state["events"].append(
        {
            "time": stamp(),
            "message": message,
            "actor": actor["name"] if actor else "Worker",
            "user": actor["id"] if actor else None,
        }
    )


def save(cur, state, working):
    cur.execute(
        "UPDATE evidence SET working=%s,state=%s WHERE id=%s",
        (working, json.dumps(state), state["id"]),
    )


def prepare(cur, state, raw, actor=None):
    # A failed copy must retain the receipt, without a phantom processing run.
    try:
        if state["exercise"] and not state["events"]:
            raise OSError("Sample copy interruption")
        working = memoryview(raw).tobytes()
        if digest(working) != state["sha256"]:
            raise OSError("Copy does not match")
    except OSError:
        state["copy"] = "Failed"
        log(state, "Copy failed · original retained", actor)
        save(cur, state, None)
        return False
    state.update(copy="Ready", reading="Reading")
    log(state, "Verified working copy", actor)
    state["runs"].append(
        {
            "number": len(state["runs"]) + 1,
            "started": stamp(),
            "status": "Reading",
            "values": {},
            "issues": [],
        }
    )
    save(cur, state, working)
    return True


def capture(cur, t, rows):
    operation = t["index"] + 1
    op = t["operations"][operation - 1]
    attempt = len(op["attempts"])
    # Preserve exact JSON Lines bytes, including incomplete sample records.
    raw = b"".join((json.dumps({"value": s}) + "\n").encode() for s in rows)
    if op["profile"] == "partial":
        raw += b'{"value":\n'
    cur.execute(
        """SELECT e.number,coalesce(max(v.serial),0)+1 FROM engagement e
       LEFT JOIN evidence v ON e.id=v.engagement_id WHERE e.id=%s GROUP BY e.number""",
        (t["engagement"],),
    )
    code, serial = cur.fetchone()
    state = {
        "id": str(uuid4()),
        "number": f"E{code:04}-EV-{serial:03}",
        "task": t["id"],
        "taskNumber": t["number"],
        "taskName": t["name"],
        "operation": operation,
        "attempt": attempt,
        "source": op["name"],
        "engagement": t["engagement"],
        "filename": "sample.jsonl",
        "size": len(raw),
        "sha256": digest(raw),
        "captured": stamp(),
        "version": 0,
        "copy": "Pending",
        "reading": "Not started",
        "applied": None,
        "runs": [],
        "events": [],
        "exercise": op["profile"] == "copy",
    }
    cur.execute(
        """INSERT INTO evidence(id,engagement_id,serial,task_id,operation,attempt,original,sha256,state)
       VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING original""",
        (
            state["id"],
            t["engagement"],
            serial,
            t["id"],
            operation,
            attempt,
            raw,
            state["sha256"],
            json.dumps(state),
        ),
    )
    stored = load_original(cur.fetchone()[0])
    op["attempts"][-1].update(evidence=state["id"], receipt=state["number"])
    if check(stored, state["sha256"]) != "Verified":
        state["copy"] = "Failed"
        log(state, "Original verification failed")
        save(cur, state, None)
        return False
    return prepare(cur, state, stored)


def tick(cur):
    cur.execute("""SELECT state,original,working,sha256 FROM evidence v JOIN engagement e ON e.id=v.engagement_id
       WHERE e.closed_at IS NULL AND state->>'reading'='Reading'
       ORDER BY captured FOR UPDATE OF e,v SKIP LOCKED LIMIT 1""")
    row = cur.fetchone()
    if not row:
        return
    state, original, working, expected = row
    run = state["runs"][-1]
    run["ended"] = stamp()
    if (
        check(load_original(original), expected) != "Verified"
        or check(working, expected) != "Verified"
    ):
        state.update(copy="Failed", reading="Blocked")
        run["status"] = "Blocked"
        log(state, "Could not verify original and working copy")
        save(cur, state, None)
        return
    from .observations import parse

    values, issues = parse(working)
    status = "Partial" if issues and values else "Unreadable" if issues else "Complete"
    run.update(values=values, issues=issues, status=status)
    state["reading"] = status
    if status == "Complete" and not state["applied"]:
        state["applied"] = run["number"]
        run["decision"] = "Applied"
    elif status != "Unreadable":
        run["decision"] = "Pending"
    log(state, "Read " + str(run["number"]) + " · " + status)
    if status == "Complete":
        working = None
        state["copy"] = "Cleaned"
        log(state, "Working copy cleaned")
    save(cur, state, working)


def view(state, raw, expected, detail=True):
    state["original"] = check(load_original(raw), expected)
    state["sha256"] = expected
    state["usable"] = bool(state["applied"] and state["original"] == "Verified")
    run = state["runs"][-1] if state["runs"] else {}
    state["attention"] = (
        "Original " + state["original"].lower()
        if state["original"] != "Verified"
        else "Prepare a new working copy"
        if state["copy"] == "Failed"
        else "Review incomplete records"
        if run.get("decision") == "Pending" and run["status"] == "Partial"
        else "Review new reading"
        if run.get("decision") == "Pending"
        else "No readable records"
        if state["reading"] == "Unreadable"
        else ""
    )
    if detail and state["original"]=="Verified":
        state["preview"]=raw.decode("utf-8")
    if not detail:
        state = {k: v for k, v in state.items() if k not in ("runs", "events")}
    return state


def authorized(cur, evid=None, lock=False):
    # Lock engagement and assignment before the evidence row when recording decisions.
    if lock:
        cur.execute(
            """SELECT e.data FROM evidence v JOIN engagement e ON e.id=v.engagement_id
          JOIN assignment a ON a.engagement_id=e.id JOIN account u ON a.user_id=u.id
          WHERE v.id=%s AND a.user_id=%s AND a.role='analyst' AND a.end_at IS NULL
          AND u.active AND u.role='analyst' AND u.session_digest=%s AND u.session_expiry>now()
          FOR UPDATE OF e,a""",
            (evid, g.user["id"], g.key),
        )
        row = cur.fetchone()
        if not row:
            return []
        g.authorization = row[0]
    cur.execute(
        """SELECT v.state,v.original,v.sha256 FROM evidence v
        WHERE (%s OR v.id=%s) AND (%s OR EXISTS(
        SELECT 1 FROM assignment a WHERE a.engagement_id=v.engagement_id
        AND a.user_id=%s AND a.role=%s AND (a.end_at IS NULL OR a.final_name IS NOT NULL)))
        ORDER BY v.captured DESC"""
        + (" FOR UPDATE OF v" if lock else ""),
        (evid is None, evid, g.user["role"] == "manager", g.user["id"], g.user["role"]),
    )
    return cur.fetchall()


@routes.get("")
def listing():
    with storage.transaction() as cur:
        return {"items": [view(*row, detail=False) for row in authorized(cur)]}


@routes.get("/<uuid:evid>")
def detail(evid):
    with storage.transaction() as cur:
        rows = authorized(cur, evid)
        return view(*rows[0]) if rows else invalid("Evidence unavailable.", 404)


def resume_copy(cur, state, raw):
    from . import tasks

    cur.execute(
        "SELECT state FROM analyst_task WHERE id=%s FOR UPDATE", (state["task"],)
    )
    t = cur.fetchone()[0]
    op = t["operations"][state["operation"] - 1]
    waiting = op["status"] == "Copy failed"
    if waiting and period(g.authorization, datetime.now(UTC)) != "Valid":
        return invalid("Authorization expired. Sequence remains stopped.", 403)
    if not prepare(cur, state, raw, g.user):
        return invalid("Could not prepare working copy.", 409)
    if waiting:
        op["status"] = "Completed"
        tasks.record(
            t, "Copy recovered · " + state["number"], g.user["name"], g.user["id"]
        )
        tasks.advance(t)
        tasks.persist(cur, t)


@routes.post("/<uuid:evid>")
def decide(evid):
    with storage.transaction() as cur:
        rows = authorized(cur, evid, True)
        if not rows:
            return invalid("Evidence unavailable.", 404)
        state, original, expected = rows[0]
        raw = load_original(original)
        if check(raw, expected) != "Verified":
            return invalid("Original cannot be verified. Decisions blocked.", 409)
        action = g.body.get("action")
        if state["reading"] == "Reading" and action in ("read", "prepare"):
            return view(state, original, expected)
        if state["version"] != g.body.get("version") or state["reading"] == "Reading":
            return invalid("Record changed. Refresh first.", 409)
        if action == "prepare" and state["copy"] == "Failed":
            error = resume_copy(cur, state, raw)
            if error:
                return error
        elif action == "read" and state["copy"] != "Failed":
            if state["runs"][-1].get("decision") == "Pending":
                state["runs"][-1]["decision"] = "Superseded"
            prepare(cur, state, raw, g.user)
        elif (
            action in ("apply", "discard")
            and state["runs"]
            and state["runs"][-1].get("decision") == "Pending"
        ):
            run = state["runs"][-1]
            reason = g.body.get("reason", "")
            if not isinstance(reason, str) or len(reason) > 500 or "\x00" in reason:
                return invalid("Invalid reason.")
            if action == "apply":
                if run["status"] == "Partial" and not reason.strip():
                    return invalid("Explain why incomplete records can be accepted.")
                state["applied"] = run["number"]
            run.update(
                decision="Applied" if action == "apply" else "Discarded",
                reason=reason.strip(),
                actor=g.user["name"],
                user=g.user["id"],
                decided=stamp(),
            )
            log(state, run["decision"] + " reading " + str(run["number"]), g.user)
            if state["copy"] != "Cleaned":
                state["copy"] = "Cleaned"
                log(state, "Working copy cleaned")
            save(cur, state, None)
        else:
            return invalid("Action unavailable.", 409)
        console.record(cur,"Evidence "+action,state["engagement"])
        return view(state, original, expected)
