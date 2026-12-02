"""`slim notes --backfill`: filed recordings given SLIM notes, one at a time. Invented words only."""
from pathlib import Path

import pytest

from slim import db, llm
from slim.capture import notes
from slim.index import ingest
from slim.index.chunk import SUMMARY_CLOSE, SUMMARY_OPEN
from slim.recorder import backfill, note as note_writer, state

NOTES = "- typed by the owner, with a trailing break  \n- Onsite is in Austin"
TRANSCRIPT = "**Them:** Hi, this is Dana Reyes, the recruiter.\n\n**Me:** I'll send the references."
WRITTEN = "A recruiter call about the onsite.\n\n## Next\n- References go out this week."
NEW_BLOCK = f'<!-- slim:summary prompt="notes-v1" -->\n## SLIM notes\n\n{WRITTEN}\n{SUMMARY_CLOSE}'
FACTS = "### People\n- Dana Reyes — recruiter <!--q this is dana reyes -->"
# Written by earlier versions and read by no code; the backfill drops them as it passes.
DEAD = ("asr_selected: false\n", "index_terms: [a, b]\n", "authority: evidence\n",
        "transcribed_at: 2026-03-02T10:00:00+00:00\n")


def writing(seen=None, markdown=WRITTEN):
    def write(transcript, **kw):
        if seen is not None:
            seen.append((transcript, kw))
        return notes.Notes(True, markdown)
    return write


def old(vault: Path, rel: str, *, date="2026-03-02", extra_fm="", summary="An old overview.",
        heading="## Summary", version="record-v2", block=True, between="",
        transcript=TRANSCRIPT) -> str:
    """A recording as filed before notes: a `## Summary` (or `heading`), the properties since
    dropped."""
    fence = (f'<!-- slim:summary prompt="{version}" -->\n{heading}\n\n{summary}\n'
             f"{SUMMARY_CLOSE}\n\n") if summary else ""
    managed = f"{fence}{between}## Notes\n\n{NOTES}\n\n## Transcript\n\n{transcript}\n"
    body = f"````slim-meeting\n{managed}````\n\nWritten after the block.\n" if block else managed
    text = (f'---\ntitle: "Recruiter call"\ndate: {date}\ntype: meeting-note\ntopics: [jobs]\n'
            f"origin: recorded\nsource: local-asr\nasr_model: parakeet\n{''.join(DEAD[:3])}"
            f"audio: Attachments/Recordings/a.webm\n{DEAD[3]}{extra_fm}---\n\n{body}")
    path = vault / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return text


def facts(vault: Path, rel: str, **kw) -> str:
    """A recording filed with facts."""
    return old(vault, rel, summary=FACTS, heading="## Facts", version="facts-v1", **kw)


def _block(text: str) -> str:
    return text[text.index(SUMMARY_OPEN):text.index(SUMMARY_CLOSE) + len(SUMMARY_CLOSE)]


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


def test_pending_lists_recordings_without_current_notes_oldest_first(tmp_path):
    old(tmp_path, "Notes/b/newer.md", date="2026-04-01")
    old(tmp_path, "Notes/a/older.md", date="2026-03-02")
    old(tmp_path, "Notes/a/no-summary.md", date="2026-03-05", summary="")
    facts(tmp_path, "Notes/a/facts.md", date="2026-03-03")
    old(tmp_path, "Notes/a/stale.md", date="2026-03-04", heading="## SLIM notes", version="notes-v0")
    old(tmp_path, "Notes/_unfiled/rec.slim-draft.md")              # still recording
    old(tmp_path, "Attachments/copy.md")                           # never indexed
    (tmp_path / "Notes/a/typed.md").write_text("---\ntitle: mine\n---\nwords\n")
    (tmp_path / "Notes/a/done.md").write_text(note_writer.render_note(
        title="Done", when=backfill.datetime(2026, 5, 1, tzinfo=backfill.timezone.utc),
        type_tag="meeting-note", transcript="words", notes_md="", summary_md="Some notes.",
        topics=[], audio_rel="Attachments/a.webm", filed_by_slim=True))
    assert backfill.pending(tmp_path) == [
        "Notes/a/older.md", "Notes/a/facts.md", "Notes/a/stale.md", "Notes/a/no-summary.md",
        "Notes/b/newer.md"]


@pytest.mark.parametrize("filed", [old, facts])
def test_convert_replaces_the_block_and_moves_no_other_byte(tmp_path, indexed, filed):
    before = filed(tmp_path, "Notes/a/call.md")
    seen = []
    out = backfill.convert(tmp_path, "Notes/a/call.md", write=writing(seen))
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert out == {"note": "Notes/a/call.md", "status": "converted", "error": "",
                   "chars": len(WRITTEN)}
    expected = before.replace(_block(before), NEW_BLOCK)
    for line in DEAD:
        expected = expected.replace(line, "")
    assert after == expected
    # The model saw the transcript and what the owner typed, as the recording path gives them.
    [(transcript, kw)] = seen
    assert transcript == TRANSCRIPT and "Onsite is in Austin" in kw["notes"]
    assert kw["type_tag"] == "meeting-note"
    assert (kw["model"], kw["num_ctx"]) == (llm.RECORD_MODEL, llm.RECORD_CTX)
    assert indexed == [("Notes/a/call.md", {"sweep": False})]


def test_convert_strips_dead_keys_and_leaves_people_alone(tmp_path, indexed):
    """Nothing writes `people:` any more; what a note has stays."""
    facts(tmp_path, "Notes/a/call.md", extra_fm="people: [Ann]\nfiled_by: slim\n")
    backfill.convert(tmp_path, "Notes/a/call.md", write=writing())
    head = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8").split("\n---\n")[0]
    assert head.splitlines()[1:] == [
        'title: "Recruiter call"', "date: 2026-03-02", "type: meeting-note", "topics: [jobs]",
        "origin: recorded", "source: local-asr", "asr_model: parakeet",
        "audio: Attachments/Recordings/a.webm", "people: [Ann]", "filed_by: slim"]


def test_convert_keeps_the_owner_s_text_around_the_summary(tmp_path, indexed):
    """The head is spliced, never rebuilt: rebuilding once deleted a line like this one."""
    before = old(tmp_path, "Notes/a/call.md", between="an owner line under the summary\n\n")
    assert backfill.convert(tmp_path, "Notes/a/call.md", write=writing())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert f"{SUMMARY_CLOSE}\n\nan owner line under the summary\n\n## Notes\n" in after
    assert after[after.index("an owner line"):] == before[before.index("an owner line"):]


@pytest.mark.parametrize("block", [True, False])
def test_convert_gives_notes_to_a_note_that_had_none(tmp_path, indexed, block):
    before = old(tmp_path, "Notes/a/call.md", summary="", block=block)
    assert backfill.convert(tmp_path, "Notes/a/call.md", write=writing())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert note_writer.read_review_sections(after)["summary"] == WRITTEN
    assert f"{NEW_BLOCK}\n\n## Notes\n" in after
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]
    assert note_writer.read_review_sections(after)["transcript"] == TRANSCRIPT


def test_convert_handles_a_note_with_no_meeting_block(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md", block=False)
    assert backfill.convert(tmp_path, "Notes/a/call.md", write=writing())["status"] == "converted"
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert NEW_BLOCK in after and "slim-meeting" not in after
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]


@pytest.mark.parametrize("error", ["ctx_saturated: the transcript was TRUNCATED",
                                   "the model returned no notes"])
def test_a_failed_call_leaves_the_file_untouched(tmp_path, indexed, error):
    before = old(tmp_path, "Notes/a/call.md")
    out = backfill.convert(tmp_path, "Notes/a/call.md",
                           write=lambda *a, **k: notes.Notes(False, error=error))
    assert out["status"] == "failed" and out["error"] == error
    assert (tmp_path / "Notes/a/call.md").read_bytes() == before.encode() and indexed == []


def test_a_note_that_changed_while_the_model_ran_is_not_written(tmp_path, indexed):
    old(tmp_path, "Notes/a/call.md")
    path = tmp_path / "Notes/a/call.md"

    def typed_meanwhile(transcript, **kw):
        path.write_text(path.read_text(encoding="utf-8") + "typed meanwhile\n", encoding="utf-8")
        return notes.Notes(True, WRITTEN)

    out = backfill.convert(tmp_path, "Notes/a/call.md", write=typed_meanwhile)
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

    out = backfill.convert(tmp_path, "Notes/a/call.md", write=never)
    assert out["status"] == "failed" and why in out["error"]
    assert path.read_bytes() == text.encode()


def test_notes_that_would_close_the_meeting_block_are_refused(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md")
    out = backfill.convert(tmp_path, "Notes/a/call.md", write=writing(markdown="````\ncode\n````"))
    assert out["status"] == "failed" and "backtick" in out["error"]
    assert (tmp_path / "Notes/a/call.md").read_bytes() == before.encode()


def test_dry_run_calls_no_model_and_writes_nothing(tmp_path, indexed):
    before = old(tmp_path, "Notes/a/call.md")
    said = []

    def never(*a, **k):
        raise AssertionError("the model was called")

    totals = backfill.run(tmp_path, limit=None, dry_run=True, write=never, out=said.append)
    assert totals == {"pending": 1, "converted": 0, "failed": 0, "unmasked": 0}
    assert said == ["Notes/a/call.md", "dry run: 1 recording would be converted"]
    assert (tmp_path / "Notes/a/call.md").read_bytes() == before.encode()


def test_run_respects_limit_and_resumes(tmp_path, indexed):
    for i, day in enumerate(("2026-03-01", "2026-03-02", "2026-03-03")):
        old(tmp_path, f"Notes/a/call{i}.md", date=day)
    said = []
    first = backfill.run(tmp_path, limit=1, dry_run=False, write=writing(), out=said.append)
    assert first == {"pending": 3, "converted": 1, "failed": 0, "unmasked": 0}
    assert backfill.pending(tmp_path) == ["Notes/a/call1.md", "Notes/a/call2.md"]
    second = backfill.run(tmp_path, limit=1, dry_run=False, write=writing(), out=said.append)
    assert second["converted"] == 1 and backfill.pending(tmp_path) == ["Notes/a/call2.md"]
    assert said[0] == f"Notes/a/call0.md  converted ({len(WRITTEN)} characters)"


def test_a_failing_note_does_not_use_up_the_limit_or_stop_the_run(tmp_path, indexed):
    old(tmp_path, "Notes/a/call0.md", date="2026-03-01", transcript="the bad one")
    old(tmp_path, "Notes/a/call1.md", date="2026-03-02")
    said = []

    def write(transcript, **kw):
        if "bad" in transcript:
            raise RuntimeError("boom with a quote of the transcript")
        return notes.Notes(True, WRITTEN)

    totals = backfill.run(tmp_path, limit=1, dry_run=False, write=write, out=said.append)
    assert totals == {"pending": 2, "converted": 1, "failed": 1, "unmasked": 0}
    assert said[0] == "Notes/a/call0.md  failed: RuntimeError"       # the class, never the text
    assert backfill.pending(tmp_path) == ["Notes/a/call0.md"]


def test_run_traces_counts_never_text(tmp_path, indexed, monkeypatch):
    old(tmp_path, "Notes/a/call.md")
    traced = []
    monkeypatch.setattr(backfill.trace, "record", lambda kind, data: traced.append((kind, data)))
    backfill.run(tmp_path, limit=None, dry_run=False, write=writing(), out=lambda line: None)
    assert traced == [("notes_backfill", {"note": "Notes/a/call.md", "status": "converted",
                                          "error": "", "chars": len(WRITTEN), "indexed": True})]


def test_converted_note_keeps_its_source_id_and_its_notes_stay_out_of_the_index(tmp_path, monkeypatch):
    vault = tmp_path / "vault"
    facts(vault, "Notes/a/call.md")
    con = db.connect(tmp_path / "brain.db")
    ingest.ingest(con, vault)
    before = con.execute("SELECT id FROM sources").fetchone()["id"]
    monkeypatch.setattr(state, "index_now", lambda v, rel, **kw: ingest.ingest_note(con, v, rel))
    backfill.convert(vault, "Notes/a/call.md", write=writing())
    row = con.execute("SELECT id FROM sources WHERE deleted = 0").fetchone()
    assert row["id"] == before
    held = " ".join(r["text"] for r in con.execute("SELECT text FROM fragments"))
    assert "Dana Reyes" in held                          # the transcript is evidence
    assert "References go out" not in held               # SLIM's notes are not


def test_a_note_written_but_not_indexed_says_so(tmp_path, monkeypatch):
    old(tmp_path, "Notes/a/call.md")
    monkeypatch.setattr(state, "index_now", lambda v, rel, **kw: {"error": "embedder down"})
    out = backfill.convert(tmp_path, "Notes/a/call.md", write=writing())
    assert out["status"] == "converted" and out["index_error"] == "embedder down"


# --- review fixes -----------------------------------------------------------------------------

def test_a_block_list_and_odd_bytes_keep_every_other_byte(tmp_path, indexed):
    """Removing a frontmatter key once rewrote the whole note line by line."""
    before = old(tmp_path, "Notes/a/call.md", extra_fm="people:\n  - Ann\n  - Bob\n").replace(
        "Written after the block.", "Written\x0cafter the block.")
    (tmp_path / "Notes/a/call.md").write_text(before, encoding="utf-8")
    out = backfill.convert(tmp_path, "Notes/a/call.md", write=writing())
    after = (tmp_path / "Notes/a/call.md").read_text(encoding="utf-8")
    assert out["status"] == "converted"
    assert after[after.index("## Notes"):] == before[before.index("## Notes"):]
    head = after.split("\n---\n")[0]
    assert head.endswith("audio: Attachments/Recordings/a.webm\npeople:\n  - Ann\n  - Bob")


def test_dropping_a_key_drops_a_block_list_whole():
    text = "---\ntitle: t\npeople:\n  - Ann\n  - Bob\ntopics:\n  - jobs\n---\nbody\x0cpeople: x\n"
    assert note_writer._drop_frontmatter_key(text, "people") == \
        "---\ntitle: t\ntopics:\n  - jobs\n---\nbody\x0cpeople: x\n"


def test_an_unmasked_recording_is_passed_over_while_masking_is_on(tmp_path, indexed, monkeypatch):
    """Notes from a raw transcript would put the value in the note and, through the copilot,
    in chats."""
    from slim import config
    from slim.capture import pii
    monkeypatch.setattr(config, "PII_MASK", config.PII_DEFAULT)
    before = old(tmp_path, "Notes/a/raw.md", date="2026-03-01")
    old(tmp_path, "Notes/a/masked.md", date="2026-03-02", extra_fm=f"pii_by: {pii.VERSION}\n")

    said = []
    totals = backfill.run(tmp_path, limit=None, dry_run=False, write=writing(), out=said.append)
    assert totals == {"pending": 2, "converted": 1, "failed": 0, "unmasked": 1}
    assert said[0] == "Notes/a/raw.md  not masked yet; run `slim mask` on it first"
    assert (tmp_path / "Notes/a/raw.md").read_bytes() == before.encode()
    said.clear()
    backfill.run(tmp_path, limit=None, dry_run=True, write=writing(), out=said.append)
    assert said == ["Notes/a/raw.md  (not masked yet)",
                    "dry run: 0 recordings would be converted, 1 not masked yet"]
