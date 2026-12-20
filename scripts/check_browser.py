"""Run local Edge acceptance against a fresh Compose project, never dev data."""

import os
import secrets
import subprocess
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
project = "ng-e2e-" + secrets.token_hex(6)
env = dict(
    os.environ,
    POSTGRES_DB="ng_test",
    POSTGRES_USER="ng_test",
    POSTGRES_PASSWORD=secrets.token_urlsafe(32),
    COMPOSE_PROJECT_NAME=project,
)


def compose(*args, capture=False):
    return subprocess.run(
        [
            "docker",
            "compose",
            "-p",
            project,
            "-f",
            "compose.yaml",
            "-f",
            "compose.dev.yaml",
            "-f",
            "tests/e2e/compose.qa.yaml",
            *args,
        ],
        env=env,
        cwd=root,
        stdout=subprocess.PIPE if capture else None,
        check=True,
    ).stdout


def verify_recovery():
    """Rehearse S7 only inside the disposable QA database container."""
    if not project.startswith("ng-e2e-") or env["POSTGRES_DB"] != "ng_test":
        raise RuntimeError("Expected disposable QA project")

    def db(*command):
        return compose("exec", "-T", "db", *command, capture=True)

    def manifest(database):
        # Require real fixture coverage and check links as well as stored file bytes.
        query = """
          SELECT count(*) FROM account;
          SELECT count(*) FROM account_event;
          SELECT count(*) FROM activity_log;
          SELECT count(*) FROM client;
          SELECT count(*) FROM engagement;
          SELECT count(*) FROM assignment;
          SELECT count(*) FROM analyst_task;
          SELECT count(*) FROM draft_version;
          SELECT count(*) FROM delivery_event;
          SELECT count(*) FROM report_correction;
          SELECT revision,nmap,nuclei,file_mib FROM reader_settings;
          SELECT count(*) FROM catalog_import;
          SELECT count(*) FROM catalog_change;
          SELECT revision,layout,grouping,host_limit FROM report_preferences;
          SELECT section,value,revision FROM system_setting ORDER BY section;
          SELECT id,sha256 FROM evidence ORDER BY id;
          SELECT engagement_id,draft_id,digest FROM report ORDER BY engagement_id;
          SELECT count(*)>0 AND bool_and(encode(sha256(original),'hex')=sha256) FROM evidence;
          SELECT count(*)>0 AND bool_and(d.id IS NOT NULL AND p.document IS NOT NULL
            AND p.digest IS NOT NULL AND encode(sha256(p.document),'hex')=p.digest)
          FROM report p LEFT JOIN draft_version d ON d.id=p.draft_id AND d.engagement_id=p.engagement_id;
        """
        result = db(
            "psql",
            "-XAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "ng_test",
            "-d",
            database,
            "-c",
            query,
        )
        if result.splitlines()[-2:] != [b"t", b"t"]:
            raise RuntimeError("Missing or invalid evidence or linked reports")
        return result

    # The handoff scenario leaves a running task. A restart can legitimately
    # create more receipts until the worker has finished the sample sequence.
    idle = """
        SELECT NOT EXISTS (
            SELECT 1 FROM analyst_task t JOIN engagement e ON e.id=t.engagement_id
            WHERE e.closed_at IS NULL AND t.state->>'status'='Running'
        ) AND NOT EXISTS (
            SELECT 1 FROM evidence v JOIN engagement e ON e.id=v.engagement_id
            WHERE e.closed_at IS NULL AND v.state->>'reading'='Reading'
        )
    """
    deadline = time.monotonic() + 90
    while (
        db("psql", "-XAt", "-U", "ng_test", "-d", "ng_test", "-c", idle).strip() != b"t"
    ):
        if time.monotonic() >= deadline:
            raise RuntimeError("QA tasks or readings still active before S7 backup")
        time.sleep(1)

    compose("stop", "worker", "api")
    original = manifest("ng_test")
    # Keep the archive in the private QA container, never on the host or in Git.
    db("pg_dump", "-U", "ng_test", "-Fc", "-f", "/tmp/qa.dump", "ng_test")
    db("createdb", "-U", "ng_test", "ng_restore")
    db(
        "pg_restore",
        "-U",
        "ng_test",
        "--exit-on-error",
        "--single-transaction",
        "-d",
        "ng_restore",
        "/tmp/qa.dump",
    )
    if original != manifest("ng_restore"):
        raise RuntimeError("Restored manifest mismatch")
    compose("up", "-d", "--wait", "api", "worker")
    if original != manifest("ng_test"):
        raise RuntimeError("Restart changed persistent records")
    print(
        "PASS S7 API and worker restart, isolated pg_restore, counts, evidence and Word digests"
    )


if __name__ == "__main__":
    if os.getenv("DOCKER_HOST") or subprocess.check_output(
        ["docker", "context", "show"], text=True
    ).strip() not in ("default", "desktop-linux"):
        raise SystemExit("Use a local Docker context")
    try:
        compose("up", "--build", "--wait", "-d", "--wait-timeout", "100")
        credentials = compose(
            "exec", "-T", "api", "python", "-m", "netguard.access", "init", capture=True
        )
        subprocess.run(
            ["node", "tests/e2e/access.cjs"], input=credentials, cwd=root, check=True
        )
        verify_recovery()
    finally:
        # Only the randomly scoped QA project owns this temporary archive volume.
        if project.startswith("ng-e2e-") and env["POSTGRES_DB"] == "ng_test":
            compose("down", "--timeout", "2", "--volumes")
