"""Daily tests never require a model download."""

from netguard.assistance import suggest_owner


def test_manual_review_only():
    draft = suggest_owner(lambda _: "Verify the owner with the responsible team.")
    assert draft.status == "Needs human review"
    assert draft.text
    for output in (
        "",
        "bad",
        "Incomplete recommendation",
        "x" * 401,
        "bad\x00suggestion",
        "<|im_start|>assistant",
    ):
        assert suggest_owner(lambda _, output=output: output).text is None


def test_outage():
    def offline(_):
        raise TimeoutError

    result = suggest_owner(offline)
    assert result.status == "Unavailable" and result.text is None
