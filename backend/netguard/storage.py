"""Local development checks. These tables hold no assessment data."""

import os
from contextlib import contextmanager

from pg8000 import dbapi


def is_test():
    return (
        os.getenv("NG_ENV") == "test"
        and os.getenv("POSTGRES_DB") == "ng_test"
        and os.getenv("POSTGRES_USER") == "ng_test"
        and os.getenv("POSTGRES_HOST") == "127.0.0.1"
        and os.getenv("COMPOSE_PROJECT_NAME", "").startswith("ng-check-")
    )


def connect(database=None):
    return dbapi.connect(
        host=os.environ["POSTGRES_HOST"],
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        database=database or os.environ["POSTGRES_DB"],
        user=os.environ["POSTGRES_USER"],
        password=os.environ["POSTGRES_PASSWORD"],
        timeout=3,
    )


@contextmanager
def transaction():
    connection = connect()
    try:
        yield connection.cursor()
        connection.commit()
    finally:
        # Closing also discards an uncommitted transaction on any failure.
        connection.close()


def initialize():
    with transaction() as cur:
        cur.execute("""
            CREATE TABLE IF NOT EXISTS demo_checks (
                id uuid PRIMARY KEY,
                created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
                completed_at timestamptz,
                result integer,
                CHECK ((completed_at IS NULL) = (result IS NULL))
            )
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS demo_worker (
                singleton boolean PRIMARY KEY CHECK (singleton),
                seen_at timestamptz NOT NULL
            )
        """)


def submit(check_id):
    with transaction() as cur:
        cur.execute(
            """
            INSERT INTO demo_checks (id) VALUES (%s)
            ON CONFLICT (id) DO NOTHING
        """,
            (check_id,),
        )
        cur.execute(
            "SELECT completed_at IS NULL FROM demo_checks WHERE id=%s", (check_id,)
        )
        return cur.fetchone()[0]


def snapshot():
    with transaction() as cur:
        cur.execute("""
            SELECT seen_at, seen_at >= clock_timestamp() - interval '10 seconds'
            FROM demo_worker
        """)
        worker = cur.fetchone()
        cur.execute("""
            SELECT id, created_at, completed_at, result FROM demo_checks
            ORDER BY created_at DESC, id LIMIT 10
        """)
        checks = [
            {
                "id": str(key),
                "created": created.isoformat(),
                "completed": finished.isoformat() if finished else None,
                "status": "completed" if finished else "queued",
                "result": result,
            }
            for key, created, finished, result in cur.fetchall()
        ]
    return {
        "database": "online",
        "worker": ("online" if worker[1] else "offline") if worker else "waiting",
        "seen": worker[0].isoformat() if worker else None,
        "checks": checks,
    }
