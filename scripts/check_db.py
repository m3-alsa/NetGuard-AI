"""Smoke-test a new disposable database on this machine only."""

import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import pg8000.dbapi as db

root = Path(__file__).resolve().parents[1]
name = "ng-check-" + secrets.token_hex(6)
password = secrets.token_urlsafe(28)
env = dict(
    os.environ,
    POSTGRES_PASSWORD=password,
    POSTGRES_DB="ng_test",
    POSTGRES_USER="ng_test",
    COMPOSE_PROJECT_NAME=name,
)


def compose(*args):
    return subprocess.check_output(
        [
            "docker",
            "compose",
            "-p",
            name,
            "-f",
            "compose.yaml",
            "-f",
            "compose.test.yaml",
            *args,
        ],
        cwd=root,
        env=env,
        text=True,
    ).strip()


def check():
    host, port = compose("port", "db", "5432").rsplit(":", 1)
    if host != "127.0.0.1":
        raise RuntimeError("Expected loopback only")
    for attempt in range(15):
        try:
            conn = db.connect(
                host=host,
                port=int(port),
                user="ng_test",
                database="ng_test",
                password=password,
                timeout=4,
            )
            break
        except db.InterfaceError:
            if attempt == 14:
                raise
            time.sleep(1)
    try:
        cur = conn.cursor()
        cur.execute("CREATE TEMP TABLE fixture (id int)")
        cur.execute("INSERT INTO fixture VALUES (25)")
        cur.execute("SELECT current_database(), id FROM fixture")
        if tuple(cur.fetchone()) != ("ng_test", 25):
            raise RuntimeError("Unexpected fixture")
        conn.rollback()
        print("PASS PostgreSQL isolated write/read")
    finally:
        conn.close()
    isolated = dict(env, POSTGRES_HOST=host, POSTGRES_PORT=port, NG_ENV="test")
    subprocess.run(
        [sys.executable, "-m", "pytest", "-q"],
        cwd=root / "backend",
        env=isolated,
        check=True,
    )


if __name__ == "__main__":
    if subprocess.check_output(
        ["docker", "context", "show"], text=True
    ).strip() not in ("desktop-linux", "default") or os.getenv("DOCKER_HOST"):
        raise SystemExit("Use a local Docker context")
    try:
        compose("up", "-d", "--wait", "--wait-timeout", "70", "db")
        check()
    finally:
        compose("down")
