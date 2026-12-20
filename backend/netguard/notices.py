"""Single-process inbox. Socket messages invalidate the view; REST authorizes every item."""

import os
import socket
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from threading import Condition
from uuid import uuid4

import psutil
from flask import Blueprint, current_app, g, request
from simple_websocket import ConnectionClosed, Server

from . import console, storage

routes = Blueprint("notices", __name__, url_prefix="/api/v1/notifications")


class Inbox:
    """The application owns the lifetime of ordinary messages and acknowledgements."""

    def __init__(self):
        self.changed = Condition()
        self.version = 0
        self.access_version = {}
        self.items = {}
        self.ack = set()

    def publish(self):
        with self.changed:
            for uid, item in g.get("outbox", []):
                self.items.setdefault(uid, []).append(item)
            self.version += 1
            # Coalesce rapid handoffs without sending identities or report data.
            for uid in g.get("assignment_changes", ()):
                self.access_version[uid] = self.version
            self.changed.notify_all()


def notify(cur, eid, role, event, page):
    """Bind the event to one assignment period. Publish only after a successful response."""
    if role == "manager":
        cur.execute("SELECT id,NULL::uuid FROM account WHERE role='manager' AND active")
    else:
        cur.execute(
            """SELECT user_id,id FROM assignment WHERE engagement_id=%s AND role=%s
                     AND (end_at IS NULL OR final_name IS NOT NULL)""",
            (eid, role),
        )
    for uid, assignment in cur.fetchall():
        g.setdefault("outbox", []).append(
            (
                str(uid),
                {
                    "id": str(uuid4()),
                    "event": event,
                    "page": page,
                    "role": role,
                    "engagement": str(eid),
                    "assignment": str(assignment),
                    "time": datetime.now(UTC).isoformat(),
                    "readAt": None,
                    "critical": False,
                },
            )
        )


def init(app):
    box = Inbox()
    app.extensions["inbox"] = box

    @app.after_request
    def broadcast(response):
        if response.status_code < 300 and (g.get("outbox") or g.get("invalidate")):
            box.publish()
        return response


def critical(cur):
    """Re-evaluate persistent causes on refresh, including after a process restart."""
    cur.execute(
        """SELECT seen_at FROM demo_worker WHERE seen_at < clock_timestamp()-interval '10 seconds'"""
    )
    row = cur.fetchone()
    alerts = []
    if row:
        alerts.append(
            (
                "worker-" + str(int(row[0].timestamp() * 1000000)),
                "Worker heartbeat overdue",
                row[0].isoformat(),
            )
        )
    cur.execute("SELECT value FROM system_setting WHERE section='storage'")
    threshold = cur.fetchone()[0]
    try:
        disk = psutil.disk_usage("/")
        if disk.free * 100 <= threshold * disk.total:
            alerts.append(
                (
                    "space",
                    "Low space on application volume",
                    datetime.now(UTC).isoformat(),
                )
            )
    except OSError:
        pass
    return alerts


def permitted(cur):
    """Resolve current and archived access again, including the exact period and role."""
    cur.execute(
        """SELECT id FROM account WHERE id=%s AND session_digest=%s AND session_expiry>now()
        AND active AND role=%s AND NOT must_change FOR SHARE""",
        (g.user["id"], g.key, g.user["role"]),
    )
    if not cur.fetchone():
        return None
    if g.user["role"] == "manager":
        cur.execute("SELECT id,number,NULL::uuid FROM engagement")
    else:
        cur.execute(
            """SELECT e.id,e.number,a.id FROM assignment a JOIN engagement e ON a.engagement_id=e.id
          WHERE a.user_id=%s AND a.role=%s AND (a.end_at IS NULL OR a.final_name IS NOT NULL) FOR SHARE OF a""",
            (g.user["id"], g.user["role"]),
        )
    return {
        (str(eid), str(period)): f"E{num:04}" for eid, num, period in cur.fetchall()
    }


@routes.get("")
@routes.post("/read-all")
@routes.post("/<item_id>/<action>")
def listing(item_id=None, action=None):
    box = current_app.extensions["inbox"]
    uid = g.user["id"]
    now = datetime.now(UTC)
    with storage.transaction() as cur:
        allowed = permitted(cur)
        if allowed is None:
            return {"message": "Session expired."}, 401
        alerts = critical(cur) if g.user["role"] == "manager" else []
        with box.changed:
            current = {key for key, _, _ in alerts}
            box.ack = {x for x in box.ack if x[0] != uid or x[1] in current}
            ordinary = [
                item
                for item in box.items.get(uid, [])
                if item["role"] == g.user["role"]
                and (item["engagement"], item["assignment"]) in allowed
                and (not item["readAt"] or now - item["readAt"] < timedelta(days=30))
            ]
            box.items[uid] = ordinary
            if request.method == "POST":
                if item_id is None:
                    for item in ordinary:
                        item["readAt"] = item["readAt"] or now
                elif action == "acknowledge" and item_id in current:
                    if (uid, item_id) not in box.ack:
                        console.record(
                            cur,
                            "Alert acknowledged",
                            detail={"alert": item_id},
                            sensitive=True,
                        )
                        box.ack.add((uid, item_id))
                elif action == "read" and (
                    item := next((i for i in ordinary if i["id"] == item_id), None)
                ):
                    item["readAt"] = item["readAt"] or now
                else:
                    return {"message": "Notification unavailable."}, 404
                g.invalidate = True
            items = [
                {
                    "id": key,
                    "event": title,
                    "time": stamp,
                    "critical": True,
                    "read": (uid, key) in box.ack,
                    "page": "Service health",
                    "engagement": None,
                    "code": "",
                }
                for key, title, stamp in alerts
            ]
            for row in ordinary:
                code = allowed[(row["engagement"], row["assignment"])]
                items.append(
                    {
                        **{
                            k: row[k]
                            for k in (
                                "id",
                                "event",
                                "time",
                                "critical",
                                "page",
                                "engagement",
                            )
                        },
                        "read": bool(row["readAt"]),
                        "code": code,
                    }
                )
            items.sort(
                key=lambda i: (i["critical"] and not i["read"], i["time"]), reverse=True
            )
            return {
                "items": items,
                "unread": sum(not i["read"] for i in items),
                "pending": sum(i["critical"] and not i["read"] for i in items),
            }


def trusted_origin():
    """Both read-only streams share the same browser origin policy."""
    return bool(request.origin) and request.origin in (
        request.host_url.rstrip("/"),
        os.environ.get("NG_UI_ORIGIN"),
    )


def finish_socket(ws):
    # Werkzeug still owns a response writer for this upgraded socket. Close the
    # write side after the final frame so no HTTP bytes reach the WebSocket.
    with suppress(ConnectionClosed, OSError):
        if ws.connected:
            ws.close()
    with suppress(OSError):
        request.environ["werkzeug.socket"].shutdown(socket.SHUT_WR)


@routes.route("/stream", websocket=True)
def stream():
    """Never push resource data. Validate the cookie and origin at upgrade and expire dead sessions."""
    if not trusted_origin():
        return "", 403
    box = current_app.extensions["inbox"]
    ws = Server.accept(request.environ, ping_interval=15, max_message_size=256)
    try:
        version = -1
        while ws.connected:
            with box.changed:
                box.changed.wait_for(
                    lambda last=version: last != box.version, timeout=10
                )
                changed = (
                    version >= 0 and box.access_version.get(g.user["id"], 0) > version
                )
                version = box.version
            with storage.transaction() as cur:
                cur.execute(
                    "SELECT 1 FROM account WHERE session_digest=%s AND active AND session_expiry>now() AND NOT must_change",
                    (g.key,),
                )
                if not cur.fetchone():
                    break
            ws.send("access" if changed else "refresh")
            if ws.receive(timeout=0) is not None:
                break
    except (ConnectionClosed, OSError, storage.dbapi.Error):
        pass
    finally:
        finish_socket(ws)
    return ""
