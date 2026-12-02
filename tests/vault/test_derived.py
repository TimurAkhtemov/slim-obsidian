from slim.vault import derived


def _note(heading, body):
    return (f'---\ntitle: x\n---\n\n````slim-meeting\n<!-- slim:summary prompt="p" -->\n{heading}\n\n'
            f"{body}\n<!-- /slim:summary -->\n\n## Transcript\n\nWords.\n````\n")


def test_a_slim_notes_block_returns_its_markdown():
    body = "### Plan\n- Ship Friday\n\nA **bold** line."
    assert derived.block(_note("## SLIM notes", body)) == body


def test_a_facts_block_loses_its_quote_comments_only():
    body = "### People\n- Dana — recruiter <!--q this is dana -->\n- B *(unconfirmed)* <!--q b -->"
    assert derived.block(_note("## Facts", body)) == (
        "### People\n- Dana — recruiter\n- B *(unconfirmed)*")


def test_a_summary_block_returns_its_text():
    assert derived.block(_note("## Summary", "A short summary.")) == "A short summary."


def test_a_note_without_a_fence_has_none():
    assert derived.block("# A\n\n## Facts\n\nmine\n") == ""
    assert derived.block("") == ""
