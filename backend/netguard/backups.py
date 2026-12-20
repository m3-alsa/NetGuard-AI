"""Manager-owned PostgreSQL archives. Recovery always targets a new database."""

import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import time
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, g, request

from . import console, storage

routes = Blueprint("backups", __name__, url_prefix="/api/v1")
ROOTS = {"Local": Path("/vault"), "External": Path("/external")}
DEFAULT = {
    "destination": "Local",
    "frequency": "Off",
    "time": "02:00",
    "zone": "UTC",
    "weekday": 0,
    "keep": 5,
}
FAILURES = (OSError, ValueError, subprocess.SubprocessError)


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS backup_policy(
    singleton boolean PRIMARY KEY CHECK(singleton),settings jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1,due timestamptz)""")
    cur.execute(
        "INSERT INTO backup_policy(singleton,settings) VALUES(true,%s) ON CONFLICT DO NOTHING",
        (json.dumps(DEFAULT),),
    )
    cur.execute("""CREATE TABLE IF NOT EXISTS backup_run(
    id uuid PRIMARY KEY,created timestamptz DEFAULT clock_timestamp(),destination text NOT NULL,
    origin text NOT NULL,actor uuid REFERENCES account,status text NOT NULL,bytes bigint NOT NULL,
    digest text,preview text,expires timestamptz,reviewer uuid REFERENCES account,
    recovered text,checks jsonb)""")


def next_due(policy, now):
    """Choose the next wall-clock slot, accounting for the selected zone's offset."""
    if policy["frequency"] == "Off":
        return None
    local = now.astimezone(ZoneInfo(policy["zone"]))
    hour, minute = map(int, policy["time"].split(":"))
    candidate = local.replace(hour=hour, minute=minute, second=0, microsecond=0, fold=0)
    if candidate <= local:
        candidate += timedelta(days=1)
    if policy["frequency"] == "Weekly":
        candidate += timedelta(days=(policy["weekday"] - candidate.weekday()) % 7)
    return candidate.astimezone(UTC)


def valid(p):
    if not isinstance(p, dict) or set(p) != set(DEFAULT):
        return False
    if not (
        p["destination"] in tuple(ROOTS)
        and p["frequency"] in ("Off", "Daily", "Weekly")
        and type(p["keep"]) is int
        and 1 <= p["keep"] <= 30
        and type(p["weekday"]) is int
        and 0 <= p["weekday"] < 7
        and isinstance(p["time"], str)
        and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", p["time"])
        and isinstance(p["zone"], str)
        and re.fullmatch(r"[A-Za-z0-9_+/-]{1,64}", p["zone"])
    ):
        return False
    try:
        ZoneInfo(p["zone"])
        return True
    except (ValueError, ZoneInfoNotFoundError):
        return False


def client(binary, args, *, source=None, output=subprocess.DEVNULL, database=None):
    """Fixed arguments only. Credentials never enter command lines or logs."""
    env = {
        "LD_LIBRARY_PATH": "/opt/pg/lib",
        "PGHOST": os.environ["POSTGRES_HOST"],
        "PGPORT": os.getenv("POSTGRES_PORT", "5432"),
        "PGUSER": os.environ["POSTGRES_USER"],
        "PGPASSWORD": os.environ["POSTGRES_PASSWORD"],
        "PGCONNECT_TIMEOUT": "5",
        "PGDATABASE": database or os.environ["POSTGRES_DB"],
    }
    subprocess.run(
        ["/opt/pg/" + binary, "--no-password", *args],
        stdin=source or subprocess.DEVNULL,
        stdout=output,
        stderr=subprocess.DEVNULL,
        env=env,
        timeout=120,
        check=True,
    )


def dump(output):
    client(
        "pg_dump", ["--format=custom", "--no-owner", "--no-privileges"], output=output
    )


def validate_archive(f):
    """Read and decompress the archive without executing its SQL."""
    f.seek(0)
    client("pg_restore", ["--file=-", "--no-owner", "--no-privileges"], source=f)


def location(destination):
    root = ROOTS[destination]
    if not root.is_dir() or root.is_symlink() or not os.access(root, os.W_OK):
        raise OSError
    return root


def capacity(destination):
    try:
        disk = shutil.disk_usage(location(destination))
        return {"free": disk.free, "total": disk.total}
    except OSError:
        return None


def expired_parts(destination):
    """Only stale private writer remnants are eligible, never application evidence."""
    root = location(destination)
    for f in root.glob("ng-*.part"):
        if re.fullmatch(r"ng-[0-9a-f]{32}\.part", f.name):
            info = f.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_mtime < time.time() - 86400:
                yield f, info.st_size


def record_run(cur, policy, origin, actor=None):
    """Caller holds the policy lock, excluding overlapping manual and timed runs."""
    dest = policy["destination"]
    uid = uuid4()
    state, size, digest = "Failed", 0, None
    part = None
    try:
        root = location(dest)
        # Establish trust before writing to removable storage. Never restore bytes
        # authenticated only by a checksum supplied by that same destination.
        with tempfile.TemporaryFile() as staging:
            dump(staging)
            size = staging.seek(0, 2)
            if not size or shutil.disk_usage(root).free < size:
                raise ValueError
            validate_archive(staging)
            staging.seek(0)
            digest = hashlib.file_digest(staging, "sha256").hexdigest()
            staging.seek(0)
            candidate = root / ("ng-" + uid.hex + ".part")
            with candidate.open("x+b") as output:
                part = candidate
                os.chmod(part, 0o600)
                shutil.copyfileobj(staging, output)
                output.flush()
                os.fsync(output.fileno())
                output.seek(0)
                if hashlib.file_digest(output, "sha256").hexdigest() != digest:
                    raise ValueError
        part.replace(root / ("ng-" + uid.hex + ".dump"))
        state = "Verified"
    except FAILURES:
        size, digest = 0, None
    finally:
        if part:
            try:
                part.unlink(missing_ok=True)
            except OSError:
                pass
    cur.execute(
        """INSERT INTO backup_run(id,destination,origin,actor,status,bytes,digest)
      VALUES(%s,%s,%s,%s,%s,%s,%s)""",
        (uid, dest, origin, actor, state, size, digest),
    )
    console.record(
        cur,
        "Backup " + state,
        category="System",
        detail={"run": str(uid), "trigger": origin, "destination": dest},
    )
    return state == "Verified"


def retain(policy):
    """Start pruning only after the new verified run is durably recorded."""
    with storage.transaction() as cur:
        cur.execute("SELECT settings FROM backup_policy FOR UPDATE")
        if policy != cur.fetchone()[0]:
            return
        dest = policy["destination"]
        cur.execute(
            """SELECT id FROM backup_run WHERE destination=%s AND status='Verified'
           ORDER BY created DESC OFFSET %s""",
            (dest, policy["keep"]),
        )
        for (uid,) in cur.fetchall():
            try:
                (location(dest) / ("ng-" + uid.hex + ".dump")).unlink(missing_ok=True)
            except OSError:
                console.record(
                    cur,
                    "Retention deferred",
                    detail={"run": str(uid)},
                    category="Errors",
                )
                continue
            cur.execute(
                "UPDATE backup_run SET status='Expired',preview=NULL WHERE id=%s",
                (uid,),
            )


def tick():
    """Claim one due schedule. No catch-up loop or deletion when a backup fails."""
    with storage.transaction() as cur:
        cur.execute(
            "SELECT settings FROM backup_policy WHERE due<=now() FOR UPDATE SKIP LOCKED"
        )
        row = cur.fetchone()
        if not row:
            return
        policy = row[0]
        success = record_run(cur, policy, "Scheduled")
        cur.execute(
            "UPDATE backup_policy SET due=%s", (next_due(row[0], datetime.now(UTC)),)
        )
    if success:
        retain(policy)


def recover(f):
    """Use a generated database name only. Never disconnect or overwrite the live database."""
    name = "ng_recovery_" + uuid4().hex
    with closing(storage.connect()) as admin:
        admin.autocommit = True
        admin.cursor().execute("CREATE DATABASE " + name + " TEMPLATE template0")
        try:
            f.seek(0)
            client(
                "pg_restore",
                ["--exit-on-error", "--no-owner", "--no-privileges", "--dbname", name],
                source=f,
                database=name,
            )
            with closing(storage.connect(name)) as copy:
                cur = copy.cursor()
                cur.execute("""SELECT (SELECT count(*) FROM engagement),(SELECT count(*) FROM evidence),
                (SELECT count(*) FROM report WHERE approved IS NOT NULL),
                EXISTS(SELECT FROM evidence WHERE encode(sha256(original),'hex') IS DISTINCT FROM sha256),
                EXISTS(SELECT FROM report p LEFT JOIN draft_version d ON d.id=p.draft_id AND d.engagement_id=p.engagement_id
                WHERE p.approved IS NOT NULL AND (d.id IS NULL OR p.document IS NULL OR
                encode(sha256(p.document),'hex') IS DISTINCT FROM p.digest))""")
                jobs, receipts, reports, bad_evidence, bad_report = cur.fetchone()
                if bad_evidence or bad_report:
                    raise ValueError
                cur.execute(
                    "UPDATE account SET session_digest=NULL,session_expiry=NULL"
                )
                cur.execute(
                    "UPDATE backup_policy SET due=NULL,settings=jsonb_set(settings,'{frequency}','\"Off\"')"
                )
                cur.execute("UPDATE backup_run SET preview=NULL,expires=NULL")
                copy.commit()
        except Exception:
            # Only the scratch database created above can be removed on failure.
            admin.cursor().execute("DROP DATABASE " + name)
            raise
    return name, {"engagements": jobs, "evidence": receipts, "reports": reports}


def review(cur, body):
    """Recheck the exact bytes before use, binding a short one-use confirmation to the reviewer."""
    confirm = body["action"] == "restore"
    if not isinstance(body.get("id"), str) or not re.fullmatch(
        "[a-f0-9-]{36}", body["id"]
    ):
        return {"message": "Choose a backup."}, 400
    cur.execute(
        """SELECT id,destination,digest,preview,expires>now() AND reviewer=%s,bytes,created
    FROM backup_run WHERE id::text=%s AND status='Verified' FOR UPDATE""",
        (g.user["id"], body["id"]),
    )
    row = cur.fetchone()
    if not row:
        return {"message": "Backup unavailable."}, 409
    uid, dest, digest, token, current, size, created = row
    if confirm and (not current or not token or body.get("token") != token):
        return {"message": "Confirmation expired. Preview again."}, 409
    cur.execute("UPDATE backup_run SET preview=NULL WHERE id=%s", (uid,))
    try:
        path = location(dest) / ("ng-" + uid.hex + ".dump")
        if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
            raise ValueError
        with tempfile.TemporaryFile() as f:
            with path.open("rb") as src:
                shutil.copyfileobj(src, f)
            f.seek(0)
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError
            validate_archive(f)
            if not confirm:
                proof = secrets.token_hex(24)
                cur.execute(
                    """UPDATE backup_run SET preview=%s,reviewer=%s,expires=now()+interval '5 minutes'
                WHERE id=%s""",
                    (proof, g.user["id"], uid),
                )
                return {
                    "token": proof,
                    "digest": digest,
                    "created": created.isoformat(),
                    "size": size,
                    "destination": dest,
                }
            name, checks = recover(f)
    except FAILURES + (storage.dbapi.Error,):
        console.record(
            cur,
            "Recovery verification failed",
            category="Errors",
            detail={"run": str(uid)},
        )
        return {
            "message": "Archive unavailable, damaged or recovery failed. Active database unchanged."
        }, 409
    cur.execute(
        "UPDATE backup_run SET recovered=%s,checks=%s WHERE id=%s",
        (name, json.dumps(checks), uid),
    )
    console.record(
        cur,
        "Isolated recovery",
        category="System",
        detail={"run": str(uid), "database": name},
    )
    return {"database": name, "checks": checks}


def overview(cur, policy, revision, due):
    cur.execute("""SELECT r.id,r.created,r.destination,r.origin,a.display_name,r.status,r.bytes,r.digest,r.recovered,r.checks
      FROM backup_run r LEFT JOIN account a ON a.id=r.actor ORDER BY r.created DESC LIMIT 100""")
    history = [
        {
            "id": str(i),
            "time": t.isoformat(),
            "destination": d,
            "trigger": o,
            "actor": a or "System",
            "status": s,
            "size": b,
            "digest": h,
            "recovered": r,
            "checks": c,
        }
        for i, t, d, o, a, s, b, h, r, c in cur.fetchall()
    ]
    cur.execute("""SELECT pg_database_size(current_database()),(SELECT coalesce(sum(octet_length(original)+coalesce(octet_length(working),0)),0) FROM evidence),
    (SELECT coalesce(sum(octet_length(document)),0) FROM report),
    (SELECT coalesce(sum(bytes),0) FROM backup_run WHERE status='Verified'),
    (SELECT value FROM system_setting WHERE section='storage')""")
    total, ev, reports, archives, warning = cur.fetchone()
    dest = policy["destination"]
    try:
        parts = list(expired_parts(dest))
    except OSError:
        parts = []
    disk = shutil.disk_usage("/")
    return {
        "policy": policy,
        "revision": revision,
        "due": due.isoformat() if due else None,
        "system": {"total": disk.total, "free": disk.free},
        "destinations": {d: capacity(d) for d in ROOTS},
        "database": total,
        "evidence": ev,
        "reports": reports,
        "archives": archives,
        "warning": warning,
        "parts": len(parts),
        "temporary": sum(n for _, n in parts),
        "files": sorted(f.name for f, _ in parts),
        "history": history,
    }


@routes.route("/backups", methods=["GET", "POST"])
def backups():
    with storage.transaction() as cur:
        if not console.manager_active(cur):
            return {"message": "Session expired."}, 401
        cur.execute(
            "SELECT settings,revision,due FROM backup_policy"
            + (" FOR UPDATE" if request.method == "POST" else "")
        )
        policy, revision, due = cur.fetchone()
        if request.method == "GET":
            return overview(cur, policy, revision, due)
        body = g.body
        action = body.get("action")
        if action in ("preview", "restore"):
            return review(cur, body)
        if type(body.get("revision")) is not int or body["revision"] != revision:
            return {"message": "Policy changed. Reload first."}, 409
        if action == "configure":
            p = body.get("policy")
            if not valid(p) or not capacity(p["destination"]):
                return {"message": "Check the schedule and mounted destination."}, 400
            cur.execute(
                "UPDATE backup_policy SET settings=%s,revision=revision+1,due=%s",
                (json.dumps(p), next_due(p, datetime.now(UTC))),
            )
            console.record(cur, "Backup policy saved", category="System", detail=p)
            return {"saved": True}
        if action == "cleanup":
            try:
                parts = list(expired_parts(policy["destination"]))
                if sorted(f.name for f, _ in parts) != body.get("files"):
                    return {"message": "Temporary files changed. Preview again."}, 409
                for f, _ in parts:
                    f.unlink()
            except OSError:
                return {"message": "Cleanup incomplete. Reload."}, 409
            console.record(
                cur,
                "Stale backup parts cleaned",
                category="System",
                detail={"count": len(parts)},
            )
            return {"removed": len(parts)}
        if action != "create":
            return {"message": "Unknown action."}, 400
        success = record_run(cur, policy, "Manual", g.user["id"])
    if success:
        retain(policy)
        return {"verified": True}
    return {
        "message": "Backup failed. Check space and destination. Earlier backups retained."
    }, 409
