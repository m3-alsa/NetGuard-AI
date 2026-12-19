"""Constrained reviewer assistance. No report edits or access to raw evidence."""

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
