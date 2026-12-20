"""One internal arithmetic operation, no user-controlled commands."""

import logging
import time

from . import backups, evidence, storage, tasks


def tick():
    with storage.transaction() as cur:
        cur.execute("""
            INSERT INTO demo_worker VALUES (true, clock_timestamp())
            ON CONFLICT (singleton) DO UPDATE SET seen_at = EXCLUDED.seen_at
        """)
        # Keep selection and the only effect in the same transaction.
        cur.execute("""
            UPDATE demo_checks SET result = 6 * 7, completed_at = clock_timestamp()
            WHERE id = (
                SELECT id FROM demo_checks WHERE completed_at IS NULL
                ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
            ) RETURNING id
        """)
        processed = cur.fetchone() is not None
        evidence.tick(cur)
        tasks.tick(cur)
        return processed


if __name__ == "__main__":
    while True:
        try:
            processed = tick()
            backups.tick()
        except (storage.dbapi.Error, OSError) as exc:
            logging.getLogger(__name__).warning(
                "Worker disconnected (%s)", type(exc).__name__
            )
            time.sleep(3)
        else:
            if not processed:
                time.sleep(2)
