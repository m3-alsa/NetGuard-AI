"""Manager settings and append-only operational history. Only curated fields enter the log."""

import csv
import io
import json
import os
from importlib.metadata import version as package_version

import psutil
from flask import Blueprint, Response, g, has_request_context, request

from . import storage

routes = Blueprint("console", __name__, url_prefix="/api/v1")
# Display label, default, minimum, maximum. Session changes apply on the next rotation.
GROUPS = {
    "sessions": ("Session hours", 8, 1, 8),
    "storage": ("Free space warning (%)", 10, 1, 90),
}


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS system_setting(
        section text PRIMARY KEY, value integer NOT NULL, revision integer NOT NULL DEFAULT 1)""")
    for section, (_, default, _, _) in GROUPS.items():
        cur.execute(
            "INSERT INTO system_setting(section,value) VALUES (%s,%s) ON CONFLICT DO NOTHING",
            (section, default),
        )
    cur.execute("""CREATE TABLE IF NOT EXISTS activity_log(
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, occurred timestamptz NOT NULL DEFAULT clock_timestamp(),
        actor uuid REFERENCES account, engagement_id uuid REFERENCES engagement, category text NOT NULL,
        event text NOT NULL, detail jsonb NOT NULL, sensitive boolean NOT NULL)""")
    for table in ("activity_log", "account_event", "engagement_event"):
        cur.execute(f"""CREATE OR REPLACE TRIGGER protect_history BEFORE UPDATE OR DELETE ON {table}
          FOR EACH ROW EXECUTE FUNCTION guard_draft()""")


def record(cur, event, eid=None, *, detail=None, category="Audit", sensitive=False):
    """Join the caller's transaction so failed writes never generate success events."""
    actor = g.user["id"] if has_request_context() and hasattr(g, "user") else None
    cur.execute(
        """INSERT INTO activity_log(actor,engagement_id,category,event,detail,sensitive)
        VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
        (actor, eid, category, event, json.dumps(detail or {}), sensitive),
    )
    return cur.fetchone()[0]


def settings(cur):
    cur.execute("SELECT section,value,revision FROM system_setting")
    return {
        key: {
            "label": GROUPS[key][0],
            "default": GROUPS[key][1],
            "min": GROUPS[key][2],
            "max": GROUPS[key][3],
            "value": value,
            "revision": revision,
        }
        for key, value, revision in cur.fetchall()
        if key in GROUPS
    }


def manager_active(cur):
    """Serialize privileged changes with role, session and account revocation."""
    cur.execute(
        """SELECT 1 FROM account WHERE id=%s AND active AND role='manager'
                AND session_digest=%s AND session_expiry>now() AND NOT must_change FOR SHARE""",
        (g.user["id"], g.key),
    )
    return bool(cur.fetchone())


@routes.get("/settings")
@routes.put("/settings/<section>")
def configure(section=None):
    with storage.transaction() as cur:
        if request.method == "GET":
            return settings(cur)
        if not manager_active(cur):
            return {"message": "Session expired."}, 401
        value = g.body.get("value")
        if (
            section not in GROUPS
            or set(g.body) != {"value", "revision"}
            or type(value) is not int
            or type(g.body["revision"]) is not int
        ):
            return {"message": "Invalid setting."}, 400
        name, _, low, high = GROUPS[section]
        if not low <= value <= high:
            return {"message": "Value outside allowed range."}, 400
        cur.execute(
            "SELECT value,revision FROM system_setting WHERE section=%s FOR UPDATE",
            (section,),
        )
        previous, revision = cur.fetchone()
        if revision != g.body["revision"]:
            return {"message": "Settings changed. Reload before saving."}, 409
        if previous != value:
            cur.execute(
                "UPDATE system_setting SET value=%s,revision=revision+1 WHERE section=%s",
                (value, section),
            )
            g.invalidate = True
            record(
                cur,
                name,
                detail={"before": previous, "after": value},
                category="System",
                sensitive=True,
            )
        return settings(cur)


def history(cur):
    """Combine existing records without duplicating credentials, evidence or free-form notes."""
    cur.execute("""WITH events AS (
        SELECT 'a'||id AS key,occurred,actor,NULL::uuid AS job,event,
          CASE WHEN event IN ('denied','login_failed') THEN 'Errors' ELSE 'Audit' END AS category,
          jsonb_build_object('subject',subject) AS detail,true AS sensitive FROM account_event
        UNION ALL SELECT 'e'||id,occurred,actor,engagement_id,
          CASE WHEN message LIKE 'Report v%' THEN message ELSE split_part(message,' · ',1) END,
          'Audit','{}',message LIKE 'Report v%' FROM engagement_event
        UNION ALL SELECT 'p'||id,occurred,actor,engagement_id,event,category,detail,sensitive FROM activity_log)
        SELECT key,occurred,a.display_name,job,e.number,event,category,detail,sensitive
        FROM events h LEFT JOIN account a ON a.id=h.actor LEFT JOIN engagement e ON e.id=h.job
        ORDER BY occurred DESC,key DESC""")
    return [
        {
            "id": k,
            "time": t.isoformat(),
            "actor": actor or "System",
            "automated": actor is None,
            "engagement": str(job) if job else None,
            "code": f"E{number:04}" if number else "",
            "event": event,
            "category": category,
            "detail": detail,
            "sensitive": sensitive,
            "status": "Failed" if category == "Errors" else "Recorded",
        }
        for k, t, actor, job, number, event, category, detail, sensitive in cur.fetchall()
    ]


@routes.get("/audit")
def audit():
    with storage.transaction() as cur:
        return {"items": history(cur)}


def csv_value(value):
    """Treat cells beginning with formula characters as literal spreadsheet text."""
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


@routes.post("/audit/export")
def export():
    ids = g.body.get("ids")
    if not isinstance(ids, list) or not ids or not all(isinstance(k, str) for k in ids):
        return {"message": "Select records first."}, 400
    with storage.transaction() as cur:
        if not manager_active(cur):
            return {"message": "Session expired."}, 401
        selected = set(ids)
        rows = [r for r in history(cur) if r["id"] in selected]
        if len(rows) != len(ids):
            return {"message": "Refresh the activity list."}, 409
        output = io.StringIO(newline="")
        writer = csv.writer(output)
        fields = (
            "id",
            "time",
            "actor",
            "code",
            "category",
            "event",
            "status",
            "sensitive",
            "detail",
        )
        writer.writerow(fields)
        for row in rows:
            writer.writerow([csv_value(row[key]) for key in fields])
        record(cur, "Audit exported", sensitive=True, detail={"rows": len(rows)})
    return Response(
        output.getvalue().encode("utf-8-sig"),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=activity.csv"},
    )


def health():
    """Report measurements for the API environment and its mounted filesystem."""
    snapshot = storage.snapshot()
    with storage.transaction() as cur:
        cur.execute(
            "SELECT current_setting('server_version'),clock_timestamp(),pg_database_size(current_database())"
        )
        version, stamp, size = cur.fetchone()
        warning = settings(cur)["storage"]["value"]

    def measure(read):
        try:
            return read()
        except (OSError, NotImplementedError):
            return None

    disk = measure(lambda: psutil.disk_usage("/"))
    cpu = measure(lambda: psutil.cpu_percent(interval=0.1))
    memory = measure(lambda: psutil.virtual_memory().percent)
    configured = bool(os.getenv("LM_API_TOKEN") and os.getenv("NG_LM_MODEL"))
    return {
        **snapshot,
        "checked": stamp.isoformat(),
        "cpu": cpu,
        "memory": memory,
        "dbBytes": size,
        "disk": {"free": disk.free, "total": disk.total, "warning": warning}
        if disk
        else None,
        "components": [
            {
                "name": "API",
                "version": package_version("flask"),
                "status": "Available",
                "optional": False,
                "reason": "Flask",
            },
            {
                "name": "PostgreSQL",
                "version": version,
                "status": "Available",
                "optional": False,
                "reason": "Database query succeeded",
            },
            {
                "name": "Worker",
                "version": "Unknown",
                "status": {
                    "online": "Available",
                    "waiting": "Unavailable",
                    "offline": "Degraded",
                }[snapshot["worker"]],
                "optional": False,
                "reason": snapshot["seen"] or "No heartbeat",
            },
            {
                "name": "Local model",
                "version": "Unknown",
                "status": "Degraded" if configured else "Unavailable",
                "optional": True,
                "reason": "Configured · availability checked on request"
                if configured
                else "Local model not configured",
            },
        ],
    }
