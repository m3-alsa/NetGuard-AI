"""Constrained reviewer assistance. No report edits or access to raw evidence."""

import http.client
import json
import os
from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True)
class Suggestion:
    """An unapproved draft, or a visible failure without substitute text."""

    status: str
    text: str | None = None


def suggest_owner(infer: Callable[[str], str]) -> Suggestion:
    """Only a fixed synthetic fact crosses the model boundary during rehearsal."""
    try:
        draft = infer(
            "An asset has no registered owner. Write exactly one imperative sentence of under 18 words. "
            "Start with Verify. Ask the responsible team to confirm ownership and update the register."
        ).strip()
    except (OSError, TimeoutError, ValueError):
        return Suggestion("Unavailable")
    # Reject truncated completions and interactive terminal output.
    if (
        not 12 <= len(draft) <= 182
        or not draft.isprintable()
        or "<|" in draft
        or not draft.endswith(".")
    ):
        return Suggestion("Invalid output")
    return Suggestion("Needs human review", draft)


def local_model(prompt: str) -> str:
    """Contact only the operator-configured LM Studio model. Never follow redirects."""
    token = os.environ.get("LM_API_TOKEN")
    model = os.environ.get("NG_LM_MODEL")
    if not token or not model:
        raise OSError("Local model is not configured")
    connection = http.client.HTTPConnection("host.docker.internal", 1234, timeout=40)
    try:
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0,
            "max_tokens": 72,
        }
        connection.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps(payload),
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
            },
        )
        response = connection.getresponse()
        if response.status != 200:
            raise OSError("Model unavailable")
        data = json.loads(response.read(32769))
        message = data["choices"][0]["message"]["content"]
        if not isinstance(message, str):
            raise TypeError
        return message
    except (
        KeyError,
        IndexError,
        TypeError,
        RecursionError,
        http.client.HTTPException,
    ) as exc:
        raise ValueError("Invalid local response") from exc
    finally:
        connection.close()
