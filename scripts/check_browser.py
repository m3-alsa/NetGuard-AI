"""Run local Edge acceptance against a fresh Compose project, never dev data."""

import os
import secrets
import subprocess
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
    finally:
        compose("down", "--timeout", "2")
