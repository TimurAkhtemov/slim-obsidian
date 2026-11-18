"""`slim facts --backfill`: filed recordings brought to facts, one at a time. Invented words only."""
from pathlib import Path

import pytest

from slim import db
from slim.capture import facts
from slim.index import ingest
from slim.recorder import backfill, note as note_writer, state
from slim.vault import facts as lines
from slim.vault.frontmatter import parse_frontmatter

NOTES = "- typed by the owner, with a trailing break  \n- Onsite is in Austin"
TRANSCRIPT = "**Them:** Hi, this is Dana Reyes, the recruiter.\n\n**Me:** I'll send the references."
FOUND = dict(people=[{"name": "Dana Reyes", "role": "recruiter", "quote": "this is dana reyes"},
                     {"name": "Sam Ito", "quote": "sam ito will join"}],
             numbers=[{"what": "Onsite", "value": "Austin", "quote": "onsite is in austin"}],
             commitments=[{"task": "Send references", "owner": "me", "quote": "I'll send the references"}],
             other=["Tone was warm"])


def extracting(seen=None, **fields):
    def extract(transcript, **kw):
        if seen is not None:
            seen.append((transcript, kw))
        return facts.Facts(**(fields or FOUND))
    return extract


def old(vault: Path, rel: str, *, date="2026-03-02", extra_fm="", summary="An old overview.",
        block=True, between="", transcript=TRANSCRIPT) -> str:
    """A recording as filed before facts: a `## Summary`, the properties since dropped."""
    fence = (f'<!-- slim:summary prompt="record-v2" -->\n## Summary\n\n{summary}\n'
             "<!-- /slim:summary -->\n\n") if summary else ""
    managed = f"{fence}{between}## Notes\n\n{NOTES}\n\n## Transcript\n\n{transcript}\n"
    body = f"````slim-meeting\n{managed}````\n\nWritten after the block.\n" if block else managed
    text = (f'---\ntitle: "Recruiter call"\ndate: {date}\ntype: meeting-note\ntopics: [jobs]\n'
            f"origin: recorded\nsource: local-asr\nasr_model: parakeet\nasr_selected: false\n"
            f"index_terms: [a, b]\nauthority: evidence\naudio: Attachments/Recordings/a.webm\n"
            f"transcribed_at: 2026-03-02T10:00:00+00:00\n{extra_fm}---\n\n{body}")
    path = vault / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return text


@pytest.fixture(autouse=True)
def _masking_off(monkeypatch):
    from slim import config
    monkeypatch.setattr(config, "PII_MASK", ())


@pytest.fixture
def indexed(monkeypatch):
    calls = []
    monkeypatch.setattr(state, "index_now",
                        lambda vault, rel, **kw: (calls.append((rel, kw)), {"note": rel})[1])
    return calls


def test_pending_lists_old_recordings_only_oldest_first(tmp_path):
    old(tmp_path, "Notes/b/newer.md", date="2026-04-01")
    old(tmp_path, "Notes/a/older.md", date="2026-03-02")
    old(tmp_path, "Notes/a/no-summary.md", date="2026-03-05", summary="")
    old(tmp_path, "Notes/_unfiled/rec.slim-draft.md")              # still recording
    old(tmp_path, "Attachments/copy.md")                           # never indexed
    (tmp_path / "Notes/a/typed.md").write_text("---\ntitle: mine\n---\nwords\n")
    (tmp_path / "Notes/a/done.md").write_text(note_writer.render_note(
        title="Done", when=backfill.datetime(2026, 5, 1, tzinfo=backfill.timezone.utc),
        type_tag="meeting-note", transcript="words", notes_md="", summary_md="### Other\n- x",
        topics=[], audio_rel="Attachments/a.webm", filed_by_slim=True))
    assert backfill.pending(tmp_path) == [
        "Notes/a/older.md", "Notes/a/no-summary.md", "Notes/b/newer.md"]


def test_convert_rewrites_the_summary_and_moves_no_other_byte(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md")
    seen = []
    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting(seen))
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert out == {"note": "Notes/a/call.md", "status": "converted", "error": "", "counts": {
        "facts": 4, "confirmed": 3, "near": 0, "screenshot": 0, "unconfirmed": 1}}
    assert '<!-- slim:summary prompt="facts-v1" -->\n## Facts\n\n### People\n' in after
    assert "An old overview." not in after and "record-v2" not in after
    # Checked against what was said AND what the owner typed; the model saw both.
    assert "- Dana Reyes — recruiter <!--q this is dana reyes -->" in after
    assert "- Sam Ito *(unconfirmed)*" in after and "- Onsite: Austin <!--q" in after
    assert "### I owe\n- [ ] Send references" in after
    [(transcript, kw)] = seen
    assert transcript == TRANSCRIPT and "Onsite is in Austin" in kw["notes"] and kw["think"] is True
    # Everything from `## Notes` to the end of the file is the bytes it was.
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]
    assert indexed == [("Notes/a/call.md", {"sweep": False})]


def test_convert_strips_dead_keys_and_sets_people(tmp_path, indexed):
    old(tmp_path, "Notes/a/call.md", extra_fm="filed_by: slim\n")
    backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting())
    head = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8").split("\n---\n")[0]
    assert head.splitlines()[1:] == [
        'title: "Recruiter call"', "date: 2026-03-02", "type: meeting-note", "topics: [jobs]",
        "people: [Dana Reyes]", "origin: recorded", "source: local-asr", "asr_model: parakeet",
        "audio: Attachments/Recordings/a.webm", "filed_by: slim"]


def test_convert_keeps_the_owner_s_text_around_the_summary(tmp_path, indexed):
    """The head is spliced, never rebuilt: rebuilding once deleted a line like this one."""
    before = old(tmp_path, "Notes/a/call.md", between="an owner line under the summary\n\n")
    assert backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert "<!-- /slim:summary -->\n\nan owner line under the summary\n\n## Notes\n" in after
    assert after[after.index("an owner line"):] == before[before.index("an owner line"):]


@pytest.mark.parametrize("block", [True, False])
def test_convert_gives_facts_to_a_note_that_had_no_summary(tmp_path, indexed, block):
    before = old(tmp_path, "Notes/a/call.md", summary="", block=block)
    assert backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert lines.section(after).startswith("### People")
    assert "<!-- /slim:summary -->\n\n## Notes\n" in after
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]
    assert note_writer.read_review_sections(after)["transcript"] == TRANSCRIPT


def test_convert_handles_a_note_with_no_meeting_block(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md", block=False)
    assert backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert "## Facts\n\n### People" in after and "slim-meeting" not in after
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]


def test_a_lecture_is_converted_without_asked_or_open_questions(tmp_path, indexed):
    text = old(tmp_path, "Notes/a/lec.md").replace("type: meeting-note", "type: lecture")
    (tmp_path / "Notes/a/lec.md").write_text(text, encoding="utf-8")
    backfill.convert(tmp_path, "Notes/a/lec.md", extract=extracting(
        asked=[{"question": "What is a kernel?", "quote": "this is dana reyes"}],
        terms=[{"term": "Kernel", "definition": "a similarity", "quote": "this is dana reyes"}]))
    after = (tmp_path / "Notes/a/lec.md").read_text(encoding="utf-8")
    assert "### Terms" in after and "### Asked" not in after


@pytest.mark.parametrize("result, status", [
    (facts.Facts(valid=False, error="ctx_saturated"), "failed"), (facts.Facts(), "empty")])
def test_a_failed_or_empty_extraction_leaves_the_file_untouched(tmp_path, indexed, result, status):
    before = old(tmp_path, "Notes/a/call.md")
    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=lambda *a, **k: result)
    assert out["status"] == status and (status == "empty" or "ctx_saturated" in out["error"])
    assert (tmp_path / "Notes/a/call.md").read_bytes() == before.encode() and indexed == []


def test_a_note_that_changed_while_the_model_ran_is_not_written(tmp_path, indexed):
    old(tmp_path, "Notes/a/call.md")
    path = tmp_path / "Notes/a/call.md"

    def typed_meanwhile(transcript, **kw):
        path.write_text(path.read_text(encoding="utf-8") + "typed meanwhile\n", encoding="utf-8")
        return facts.Facts(**FOUND)

    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=typed_meanwhile)
    assert out["status"] == "failed" and "changed" in out["error"]
    assert path.read_text(encoding="utf-8").endswith("typed meanwhile\n") and "## Summary" in path.read_text()


@pytest.mark.parametrize("damage, why", [
    (lambda t: t.replace("\n", "\r\n"), "CR line endings"),
    (lambda t: t.replace("## Notes", '<!-- slim:summary prompt="x" -->\n## Summary\n\ntwo\n'
                                     "<!-- /slim:summary -->\n\n## Notes"), "summary block"),
])
def test_a_note_the_splice_cannot_place_is_refused_before_any_model_call(tmp_path, indexed, damage, why):
    path = tmp_path / "Notes/a/call.md"
    text = damage(old(tmp_path, "Notes/a/call.md"))
    path.write_bytes(text.encode())

    def never(*a, **k):
        raise AssertionError("the model was called")

    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=never)
    assert out["status"] == "failed" and why in out["error"]
    assert path.read_bytes() == text.encode()


def test_dry_run_calls_no_model_and_writes_nothing(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md")
    said = []

    def never(*a, **k):
        raise AssertionError("the model was called")

    totals = backfill.run(tmp_path, limit=None, dry_run=True, extract=never, out=said.append)
    assert totals == {"pending": 1, "converted": 0, "failed": 0, "empty": 0, "unmasked": 0}
    assert said == ["Notes/a/call.md", "dry run: 1 recording would be converted"]
    assert (tmp_path / "Notes/a/call.md").read_bytes() == before.encode()


def test_run_respects_limit_and_resumes(tmp_path, indexed):
    for i, day in enumerate(("2026-03-01", "2026-03-02", "2026-03-03")):
        old(tmp_path, f"Notes/a/call{i}.md", date=day)
    said = []
    first = backfill.run(tmp_path, limit=1, dry_run=False, extract=extracting(), out=said.append)
    assert first == {"pending": 3, "converted": 1, "failed": 0, "empty": 0, "unmasked": 0}
    assert backfill.pending(tmp_path) == ["Notes/a/call1.md", "Notes/a/call2.md"]
    second = backfill.run(tmp_path, limit=1, dry_run=False, extract=extracting(), out=said.append)
    assert second["converted"] == 1 and backfill.pending(tmp_path) == ["Notes/a/call2.md"]
    assert said[0] == "Notes/a/call0.md  converted (4 facts, 1 unconfirmed)"


def test_a_failing_note_does_not_use_up_the_limit_or_stop_the_run(tmp_path, indexed):
    old(tmp_path, "Notes/a/call0.md", date="2026-03-01", transcript="the bad one")
    old(tmp_path, "Notes/a/call1.md", date="2026-03-02")
    said = []

    def extract(transcript, **kw):
        if "bad" in transcript:
            raise RuntimeError("boom with a quote of the transcript")
        return facts.Facts(**FOUND)

    totals = backfill.run(tmp_path, limit=1, dry_run=False, extract=extract, out=said.append)
    assert totals == {"pending": 2, "converted": 1, "failed": 1, "empty": 0, "unmasked": 0}
    assert said[0] == "Notes/a/call0.md  failed: RuntimeError"       # the class, never the text
    assert backfill.pending(tmp_path) == ["Notes/a/call0.md"]


def test_converted_note_keeps_its_source_id_and_gains_a_facts_fragment(tmp_path, monkeypatch):
    vault = tmp_path / "vault"
    old(vault, "Notes/a/call.md")
    con = db.connect(tmp_path / "brain.db")
    ingest.ingest(con, vault)
    before = con.execute("SELECT id FROM sources").fetchone()["id"]
    monkeypatch.setattr(state, "index_now", lambda v, rel, **kw: ingest.ingest_note(con, v, rel))
    backfill.convert(vault, "Notes/a/call.md", extract=extracting())
    row = con.execute("SELECT id, people FROM sources WHERE deleted = 0").fetchone()
    assert row["id"] == before and row["people"] == '["Dana Reyes"]'
    held = con.execute("SELECT text FROM fragments WHERE heading_path = 'Facts'").fetchone()["text"]
    assert "People: Dana Reyes — recruiter" in held and "Sam Ito" not in held
    assert parse_frontmatter((vault / "Notes/a/call.md").read_text())[0]["people"] == ["Dana Reyes"]


def test_a_note_written_but_not_indexed_says_so(tmp_path, monkeypatch):
    old(tmp_path, "Notes/a/call.md")
    monkeypatch.setattr(state, "index_now", lambda v, rel, **kw: {"error": "embedder down"})
    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting())
    assert out["status"] == "converted" and out["index_error"] == "embedder down"


# --- review fixes -----------------------------------------------------------------------------

def test_a_note_with_nobody_confirmed_keeps_every_other_byte(tmp_path, indexed):
    """Removing `people:` once rewrote the whole note line by line."""
    before = old(tmp_path, "Notes/a/call.md", extra_fm="people:\n  - Ann\n  - Bob\n").replace(
        "Written after the block.", "Written\x0cafter the block.")
    (tmp_path / "Notes/a/call.md").write_text(before, encoding="utf-8")
    out = backfill.convert(tmp_path, "Notes/a/call.md", extract=extracting(other=["Tone was warm"]))
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert out["status"] == "converted"
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]
    head = after.split("\n---\n")[0]
    assert "people" not in head and "Ann" not in head and "topics: [jobs]" in head


def test_set_people_with_no_names_drops_a_block_list_whole():
    from slim.recorder import review
    text = "---\ntitle: t\npeople:\n  - Ann\n  - Bob\ntopics:\n  - jobs\n---\nbody\x0cpeople: x\n"
    assert review.set_people(text, []) == "---\ntitle: t\ntopics:\n  - jobs\n---\nbody\x0cpeople: x\n"


def test_an_unmasked_recording_is_passed_over_while_masking_is_on(tmp_path, indexed, monkeypatch):
    """Facts from a raw transcript would put the value in the note, its quotes and the index."""
    from slim import config
    from slim.capture import pii
    monkeypatch.setattr(config, "PII_MASK", config.PII_DEFAULT)
    before = old(tmp_path, "Notes/a/raw.md", date="2026-03-01")
    old(tmp_path, "Notes/a/masked.md", date="2026-03-02", extra_fm=f"pii_by: {pii.VERSION}\n")

    def extract(transcript, **kw):
        return facts.Facts(**FOUND)

    said = []
    totals = backfill.run(tmp_path, limit=None, dry_run=False, extract=extract, out=said.append)
    assert totals == {"pending": 2, "converted": 1, "failed": 0, "empty": 0, "unmasked": 1}
    assert said[0] == "Notes/a/raw.md  not masked yet; run `slim mask` on it first"
    assert (tmp_path / "Notes/a/raw.md").read_bytes() == before.encode()
    said.clear()
    backfill.run(tmp_path, limit=None, dry_run=True, extract=extract, out=said.append)
    assert said == ["Notes/a/raw.md  (not masked yet)",
                    "dry run: 0 recordings would be converted, 1 not masked yet"]
