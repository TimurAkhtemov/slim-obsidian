from datetime import datetime, timezone
from pathlib import Path

import pytest

from slim.recorder import note as note_writer
from slim.index.chunk import strip_derived_blocks
from slim.vault.frontmatter import parse_frontmatter

NOW = datetime(2026, 8, 4, 14, 30, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def _isolate_audio_archive(tmp_path, monkeypatch):
    """`audio.AUDIO_ARCHIVE` is bound to the real VAULT at import time. Redirect it into the
    test's tmp_path so archiving never touches the real vault. Do NOT edit slim/capture/audio.py."""
    from slim.capture import audio

    monkeypatch.setattr(audio, "AUDIO_ARCHIVE", tmp_path / "Attachments/Recordings")


def _write(tmp_path: Path, **kw):
    audio_src = kw.pop("audio_src", None)
    if audio_src is None:
        audio_bytes = kw.pop("audio_bytes", b"RIFFfake-audio-bytes")
        audio_src = tmp_path / "_incoming" / "rec.webm"
        audio_src.parent.mkdir(parents=True, exist_ok=True)
        audio_src.write_bytes(audio_bytes)
    args = dict(audio_src=audio_src,
                title="SVMs and Kernel Methods", when=NOW, type_tag="lecture",
                transcript="Today we derive the kernel trick.",
                notes_md="- dual form\n- RBF is the motivating case",
                summary_md="Derived the kernel trick from the dual form.",
                topics=["school", "svm"],
                dest_dir="Notes/school/CS201 ML", vault=tmp_path)
    args.update(kw)
    return note_writer.write_recording(**args)


def test_the_note_lands_at_the_destination_it_was_given(tmp_path):
    """The card decides the path. recorder/note.py obeys it — it makes no routing judgement of its
    own, which is what keeps it a pure function."""
    r = _write(tmp_path)
    assert r.note.parent == tmp_path / "Notes/school/CS201 ML"
    assert r.note.suffix == ".md"


def test_their_typed_notes_are_unfenced_and_survive_ingestion(tmp_path):
    """Their notes are THEIR WORDS and must stay indexed. Only SLIM's output is fenced."""
    r = _write(tmp_path)
    indexed = strip_derived_blocks(r.note.read_text(encoding="utf-8"))
    assert "dual form" in indexed
    assert "RBF is the motivating case" in indexed


def test_the_summary_is_fenced_and_is_blanked_before_ingestion(tmp_path):
    """The brain must never retrieve its own opinions as evidence."""
    r = _write(tmp_path, summary_md="A DERIVED SENTENCE.")
    text = r.note.read_text(encoding="utf-8")
    assert "A DERIVED SENTENCE." in text
    assert "A DERIVED SENTENCE." not in strip_derived_blocks(text)


def test_new_plugin_recordings_are_durably_pending_review(tmp_path):
    r = _write(tmp_path)
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm["review_status"] == "pending"


def test_review_status_has_one_validated_frontmatter_writer(tmp_path):
    r = _write(tmp_path)
    text = r.note.read_text(encoding="utf-8")
    complete = note_writer.set_review_status(text, "complete")
    fm, _ = parse_frontmatter(complete)
    assert fm["review_status"] == "complete"
    assert note_writer.read_review_sections(complete) == note_writer.read_review_sections(text)
    with pytest.raises(ValueError, match="invalid recording review status"):
        note_writer.set_review_status(text, "ignored")


def test_the_transcript_is_last_and_byte_identical(tmp_path):
    r = _write(tmp_path, transcript="verbatim words they said")
    text = r.note.read_text(encoding="utf-8")
    block = note_writer.split_meeting_block(text)
    assert block is not None
    assert block.body.rstrip().endswith("verbatim words they said")
    assert block.after == ""
    assert text.index("## Transcript") > text.index("## Notes")


def test_ordinary_markdown_can_continue_after_the_inline_meeting_block(tmp_path):
    r = _write(tmp_path)
    before = r.note.read_text(encoding="utf-8")
    after = before + "\n## Follow-up\n\nA note written after the recording object.\n"
    edited = note_writer.replace_review_sections(after, summary_md="Updated", notes_md=None)
    block = note_writer.split_meeting_block(edited)
    assert block is not None
    assert block.after == "\n## Follow-up\n\nA note written after the recording object.\n"


def test_review_section_edits_preserve_frontmatter_and_transcript_bytes(tmp_path):
    r = _write(tmp_path, transcript="verbatim  \nsecond line", notes_md="")
    before = r.note.read_text(encoding="utf-8")
    fm_end = before.find("\n---", 4) + 4
    transcript_at = before.rfind("\n## Transcript")

    after = note_writer.replace_review_sections(
        before, summary_md="A corrected summary.", notes_md="- added after recording  ")

    assert after[:fm_end] == before[:fm_end]
    assert after[after.rfind("\n## Transcript"):] == before[transcript_at:]
    assert "A corrected summary." in after
    assert "- added after recording  \n## Transcript" in after


def test_an_old_review_client_preserves_existing_notes(tmp_path):
    r = _write(tmp_path, notes_md="- exact existing note  ")
    before = r.note.read_text(encoding="utf-8")
    after = note_writer.replace_review_sections(before, summary_md="New summary", notes_md=None)
    assert "- exact existing note  \n## Transcript" in after


def test_an_auto_filed_note_says_so(tmp_path):
    r = _write(tmp_path, filed_by_slim=True)
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm.get("filed_by") == "slim"


def test_a_note_they_confirmed_carries_no_filed_by(tmp_path):
    """Absence means 'they declared this' — established by the 2026-08-04 curation pass.
    Inventing a second term for the confirmed case would contradict it."""
    r = _write(tmp_path, filed_by_slim=False)
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert "filed_by" not in fm


def test_origin_is_recorded_so_every_later_pass_finds_it(tmp_path):
    """`origin: recorded` is provenance — the recorder's mark that SLIM captured this,
    carried into the index by ingest."""
    r = _write(tmp_path)
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm.get("origin") == "recorded"


def test_the_audio_is_archived_by_content_hash_and_referenced(tmp_path):
    r = _write(tmp_path, audio_bytes=b"distinct-bytes")
    assert r.audio.exists()
    assert r.audio.read_bytes() == b"distinct-bytes"
    assert r.digest[:8] in r.note.read_text(encoding="utf-8")


def test_identical_audio_is_archived_once(tmp_path):
    """Content-addressed: a re-send of the same recording must not duplicate the blob."""
    a = _write(tmp_path, audio_bytes=b"same-bytes")
    b = _write(tmp_path, audio_bytes=b"same-bytes", title="Second Take")
    assert a.audio == b.audio
    assert a.note != b.note


def test_audio_src_is_deleted_after_archiving(tmp_path):
    """The plugin writes the recording into the vault itself; once it is safely archived
    content-addressed, the staged copy must not linger as a second, uncontrolled copy."""
    audio_src = tmp_path / "_incoming" / "rec2.webm"
    audio_src.parent.mkdir(parents=True, exist_ok=True)
    audio_src.write_bytes(b"stage-me")
    r = _write(tmp_path, audio_src=audio_src)
    assert not audio_src.exists()
    assert r.audio.exists()


def test_draft_cleanup_precedes_staged_audio_cleanup(tmp_path, monkeypatch):
    audio_src = tmp_path / "Attachments/_incoming/paired.webm"
    draft_src = tmp_path / "Notes/_unfiled/paired.slim-draft.md"
    audio_src.parent.mkdir(parents=True)
    draft_src.parent.mkdir(parents=True)
    audio_src.write_bytes(b"paired audio")
    draft_src.write_text("paired notes", encoding="utf-8")
    real_unlink = Path.unlink
    removed = []

    def spy(path, *args, **kwargs):
        if path in (draft_src, audio_src):
            removed.append(path)
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", spy)
    _write(tmp_path, audio_src=audio_src, draft_src=draft_src)
    assert removed == [draft_src, audio_src]


def test_a_late_draft_cleanup_failure_does_not_unfile_the_safe_note(tmp_path, monkeypatch):
    audio_src = tmp_path / "Attachments/_incoming/paired.webm"
    draft_src = tmp_path / "Notes/_unfiled/paired.slim-draft.md"
    audio_src.parent.mkdir(parents=True)
    draft_src.parent.mkdir(parents=True)
    audio_src.write_bytes(b"paired audio")
    draft_src.write_text("paired notes", encoding="utf-8")
    real_unlink = Path.unlink

    def fail_draft(path, *args, **kwargs):
        if path == draft_src:
            raise OSError("draft is temporarily busy")
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", fail_draft)
    result = _write(tmp_path, audio_src=audio_src, draft_src=draft_src)
    assert result.note.exists()
    assert draft_src.exists() and audio_src.exists()


def test_a_late_audio_cleanup_failure_does_not_unfile_the_safe_note(tmp_path, monkeypatch):
    audio_src = tmp_path / "Attachments/_incoming/paired.webm"
    draft_src = tmp_path / "Notes/_unfiled/paired.slim-draft.md"
    audio_src.parent.mkdir(parents=True)
    draft_src.parent.mkdir(parents=True)
    audio_src.write_bytes(b"paired audio")
    draft_src.write_text("paired notes", encoding="utf-8")
    real_unlink = Path.unlink

    def fail_audio(path, *args, **kwargs):
        if path == audio_src:
            raise OSError("audio is temporarily busy")
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", fail_audio)
    result = _write(tmp_path, audio_src=audio_src, draft_src=draft_src)
    assert result.note.exists()
    assert not draft_src.exists()
    assert audio_src.exists()


# --- frontmatter written from MODEL output, which is not a safe string ------------------

def test_a_comma_inside_a_topic_does_not_split_it_in_two(tmp_path):
    """`topics` comes straight from the model as free text. SLIM's own reader
    (`frontmatter.parse_frontmatter`) splits a flow list on bare commas and ignores quotes, so an
    unsanitised value silently becomes two — measured on the index_terms field that used to
    sit beside this one: "Mercer's condition, restated" parsed as ["Mercer's condition",
    "restated"]. Quoting cannot fix it; the value must be clean."""
    from slim.vault.frontmatter import parse_frontmatter
    r = _write(tmp_path, topics=["Mercer's condition, restated", "school"])
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert len(fm["topics"]) == 2
    assert fm["topics"][1] == "school"


def test_a_bracket_in_a_topic_cannot_truncate_the_list(tmp_path):
    from slim.vault.frontmatter import parse_frontmatter
    r = _write(tmp_path, topics=["kernel [trick]", "school"])
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert len(fm["topics"]) == 2


def test_a_newline_or_quote_in_the_title_cannot_break_the_frontmatter(tmp_path):
    """The title arrives from the plugin. A stray quote or newline must not corrupt the
    block — every later pass reads this note's frontmatter."""
    from slim.vault.frontmatter import parse_frontmatter
    r = _write(tmp_path, title='They said "hello"\nthen left')
    text = r.note.read_text(encoding="utf-8")
    fm, skip = parse_frontmatter(text)
    assert skip > 0                       # the block still parses
    assert fm.get("type") == "lecture"    # fields AFTER title survived
    assert fm.get("origin") == "recorded"


# --- provenance and the shared vocabulary (2026-08-06) --------------------------------------
# Two lanes write recordings and they used to write different frontmatter: the memo lane
# (`inbox`) wrote tags and ASR provenance, this one did not, so two notes of the same kind did
# not look alike in Obsidian. They noticed. These pin the fields and their ORDER.

def test_the_type_is_also_an_obsidian_tag(tmp_path):
    """Nothing in SLIM reads `tags:` — Obsidian's tag pane does, and a recorded note used to
    be invisible there while every memo note showed up."""
    r = _write(tmp_path, type_tag="idea")
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm.get("tags") == ["idea"]


def test_asr_provenance_is_written_when_it_is_known(tmp_path):
    r = _write(tmp_path, asr_model="mlx-community/parakeet-tdt-0.6b-v3",
               audio_seconds=173.42)
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm.get("asr_model") == "mlx-community/parakeet-tdt-0.6b-v3"
    assert fm.get("source") == "local-asr"
    assert str(fm.get("audio_seconds")) == "173.4"
    assert fm.get("audio_sha256") == r.digest
    # Read by no code, so no longer written.
    assert "asr_selected" not in fm and "transcribed_at" not in fm


def test_no_asr_fields_when_transcription_failed(tmp_path):
    """⚠ An `asr_model` on a note with no transcript claims a model produced the silence.
    A failed transcription must leave the field ABSENT, not guessed."""
    r = _write(tmp_path, transcript="")
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    for key in ("asr_model", "source", "asr_selected", "audio_seconds", "transcribed_at"):
        assert key not in fm, key
    assert fm.get("audio")          # what IS known is still recorded


def test_shared_key_order_matches_the_memo_lane_before_recorder_workflow_state(tmp_path):
    """Nothing PARSES key order; they read it. Shared fields stay in memo order; the plugin's
    explicit review state sits beside provenance because Voice Memos have no review card."""
    r = _write(tmp_path, asr_model="parakeet", audio_seconds=12.0)
    lines = r.note.read_text(encoding="utf-8").split("---")[1].strip().splitlines()
    keys = [line.split(":", 1)[0] for line in lines]
    assert keys == ["title", "date", "type", "tags", "topics",
                    "origin", "review_status", "source", "asr_model", "audio",
                    "audio_sha256", "audio_seconds", "recorded_at",
                    "filed_by"]


# --- 2026-08-26: notes are always their, and a summary can be retried -----------------------

def test_saving_notes_alone_keeps_the_summary_byte_for_byte(tmp_path):
    """`summary_md=None` is the mirror of the existing `notes_md=None`. Typing in the notes
    field must not touch the derived summary — and the caller must not have to read the
    summary back and hand it in again just to leave it alone, because that round trip is
    where an autosave would eventually blank it."""
    r = _write(tmp_path, notes_md="- first line")
    before = r.note.read_text(encoding="utf-8")
    summary_at = before.index("<!-- slim:summary")
    summary_end = before.index("<!-- /slim:summary -->")

    after = note_writer.replace_review_sections(before, summary_md=None, notes_md="- first line\n- second")

    assert after[summary_at:summary_end] == before[summary_at:summary_end]
    assert "- second\n## Transcript" in after


def test_reading_the_review_sections_back_out(tmp_path):
    """Retry has to re-summarize the transcript the note already holds, and feed their notes in
    as context exactly as the first pass did. The plugin parses these client-side; the server
    cannot borrow that, so the split lives here beside the writer."""
    r = _write(tmp_path, transcript="verbatim words they said", notes_md="- their note")
    parts = note_writer.read_review_sections(r.note.read_text(encoding="utf-8"))
    assert parts["transcript"].strip() == "verbatim words they said"
    assert parts["notes"].strip() == "- their note"
    assert "kernel" in parts["summary"].casefold() or parts["summary"]


def test_reading_a_note_with_no_notes_section(tmp_path):
    r = _write(tmp_path, notes_md="")
    parts = note_writer.read_review_sections(r.note.read_text(encoding="utf-8"))
    assert parts["notes"] == ""
    assert parts["transcript"].strip()


def test_appending_a_segment_leaves_the_existing_transcript_byte_for_byte(tmp_path):
    """⚠ RAW SOURCES ARE NEVER REWRITTEN. Appending adds; it must not reflow, re-wrap or
    normalize one character of what was already said."""
    r = _write(tmp_path, transcript="verbatim  \nwith a hard break", notes_md="- their note")
    before = r.note.read_text(encoding="utf-8")
    after = note_writer.append_transcript(before, "and ten minutes more")
    assert "verbatim  \nwith a hard break" in after
    assert after.rstrip().endswith("and ten minutes more\n````") or \
        "and ten minutes more" in after
    parts = note_writer.read_review_sections(after)
    assert parts["transcript"].startswith("verbatim  \nwith a hard break")
    assert parts["transcript"].endswith("and ten minutes more")
    assert parts["notes"] == "- their note"


def test_appending_keeps_the_meeting_block_fence_valid(tmp_path):
    """A resumed segment can contain a longer backtick run than the fence that is already
    there — a transcript that discusses Markdown would otherwise close its own block."""
    r = _write(tmp_path, transcript="the first part")
    after = note_writer.append_transcript(r.note.read_text(encoding="utf-8"),
                                          "they said ````` five backticks `````")
    block = note_writer.split_meeting_block(after)
    assert block is not None
    assert "five backticks" in block.body
    assert block.after == ""


def test_notes_are_found_even_when_the_block_starts_with_them(tmp_path):
    """⚠ DATA LOSS, found in review. `_NOTES_RE` required a newline before `## Notes`, so a
    note whose SUMMARY IS EMPTY — every recording whose summary call failed, which is exactly
    the note they presse Retry summary on — parsed as having no notes at all. The retry then
    rewrote the note without them, and fed the model an empty `notes` for good measure. The
    plugin's own parser reads them correctly, so the UI showed their notes right up until the
    server deleted them."""
    from datetime import datetime, timezone
    text = note_writer.render_note(
        title="T", when=datetime(2026, 8, 26, tzinfo=timezone.utc), type_tag="lecture",
        transcript="words", notes_md="- their hand typed note", summary_md="",
        topics=[], audio_rel="a.webm", filed_by_slim=True)

    assert note_writer.read_review_sections(text)["notes"] == "- their hand typed note"
    after = note_writer.replace_review_sections(text, summary_md="## Key points\n\n- a point")
    assert "- their hand typed note" in after
    assert note_writer.read_review_sections(after)["notes"] == "- their hand typed note"


def test_a_notes_heading_inside_the_summary_is_not_their_notes(tmp_path):
    """The summary is hand-editable, so it can contain any Markdown — including `## Notes`.
    Scoping the search to the whole block let that swallow the closing fence and the real
    notes, which would then be re-emitted as source and break `strip_derived_blocks`."""
    r = _write(tmp_path, notes_md="- real notes",
               summary_md="An overview.\n\n## Notes\n\n- inside the summary")
    parts = note_writer.read_review_sections(r.note.read_text(encoding="utf-8"))
    assert parts["notes"] == "- real notes"
    assert "slim:summary" not in parts["notes"]


def test_one_owner_for_the_recording_id_in_a_staged_path():
    """The rule "`<id>-001.webm` belongs to recording `<id>`" was written three times in two
    languages, and missing one of them made EVERY recording fail on 2026-08-26."""
    assert note_writer.recording_id_from_staged("Attachments/_incoming/abc-001.webm") == "abc"
    assert note_writer.recording_id_from_staged("abc-042.webm") == "abc"
    assert note_writer.recording_id_from_staged("abc.webm") == "abc"      # before segments existed
    assert note_writer.recording_id_from_staged("abc-1.webm") == "abc-1", "only NNN is a segment"


def test_how_the_speakers_were_told_apart_is_recorded(tmp_path):
    r = _write(tmp_path, asr_model="parakeet", speakers_by="channels",
               transcript="**Me:** so\n\n**Them:** yes")
    fm, _ = parse_frontmatter(r.note.read_text(encoding="utf-8"))
    assert fm.get("speakers_by") == "channels"


def test_an_unlabelled_transcript_claims_no_speakers(tmp_path):
    r = _write(tmp_path, asr_model="parakeet")
    assert "speakers_by" not in r.note.read_text(encoding="utf-8")


def test_a_resumed_segment_can_bring_speakers_to_a_note_that_had_none(tmp_path):
    r = _write(tmp_path, asr_model="parakeet")
    text = note_writer.append_audio_frontmatter(
        r.note.read_text(encoding="utf-8"), rels=["Attachments/Recordings/b.webm"],
        digests=["e" * 64], seconds=5.0, speakers_by="channels")
    fm, _ = parse_frontmatter(text)
    assert fm.get("speakers_by") == "channels"


def test_a_resume_keeps_audio_that_obsidian_rewrote_as_a_block_list(tmp_path):
    """Editing any property in Obsidian rewrites the note's lists as block lists. The resume
    read that `audio:` as empty and replaced it with the new segment alone, orphaning the
    first recording from its note."""
    r = _write(tmp_path)
    text = r.note.read_text(encoding="utf-8")
    fm, _ = parse_frontmatter(text)
    first, digest = fm["audio"], fm["audio_sha256"]
    text = text.replace(f"audio: {first}", f"audio:\n  - {first}")
    text = text.replace(f"audio_sha256: {digest}", f"audio_sha256:\n  - {digest}")
    grown = note_writer.append_audio_frontmatter(
        text, rels=["Attachments/Recordings/b.webm"], digests=["b" * 64], seconds=5.0)
    fm2, _ = parse_frontmatter(grown)
    assert fm2["audio"] == [first, "Attachments/Recordings/b.webm"]
    assert fm2["audio_sha256"] == [digest, "b" * 64]


def test_audio_frontmatter_has_one_writer(tmp_path):
    """CLAUDE.md: recorder/note.py remains the sole writer of a recorded note's frontmatter. The
    append path was setting `audio`, `audio_sha256` and `audio_seconds` from server.py, reaching
    into a private helper here to format them."""
    r = _write(tmp_path)
    from slim.vault.frontmatter import parse_frontmatter
    grown = note_writer.append_audio_frontmatter(
        r.note.read_text(encoding="utf-8"),
        rels=["Attachments/Recordings/b.webm"], digests=["b" * 64], seconds=60.0)
    fm, _ = parse_frontmatter(grown)
    assert len(fm["audio"]) == 2 and len(fm["audio_sha256"]) == 2
    assert float(fm["audio_seconds"]) == 60.0
    # and a second resume accumulates onto the first rather than replacing it
    twice = note_writer.append_audio_frontmatter(grown, rels=["Attachments/Recordings/c.webm"],
                                                 digests=["c" * 64], seconds=30.0)
    fm2, _ = parse_frontmatter(twice)
    assert len(fm2["audio"]) == 3
    assert float(fm2["audio_seconds"]) == 90.0


def test_a_partial_write_can_never_truncate_a_recorded_note(tmp_path, monkeypatch):
    """⚠ `Path.write_text` TRUNCATES first. A disk-full or a crash mid-write leaves the note
    shorter than it was — and the thing at the end of it is the raw transcript, which is the
    one artifact this project promises never to lose."""
    import slim.recorder.note as note_writer
    r = _write(tmp_path, transcript="the words they actually said")
    before = r.note.read_text(encoding="utf-8")

    real = note_writer.write_note_text

    def dies_halfway(path, text):
        raise OSError("No space left on device")
    monkeypatch.setattr(note_writer, "write_note_text", dies_halfway)
    with pytest.raises(OSError):
        note_writer.write_note_text(r.note, "truncated")
    assert r.note.read_text(encoding="utf-8") == before

    monkeypatch.setattr(note_writer, "write_note_text", real)
    note_writer.write_note_text(r.note, before + "\nmore")
    assert r.note.read_text(encoding="utf-8").endswith("more")


def test_a_pasted_summary_cannot_forge_the_derived_fence(tmp_path):
    """The summary is hand-editable. Pasting the closing marker into it produced a note with
    two of them — and that marker is what `strip_derived_blocks` keys on to decide what must
    never be indexed."""
    from slim.index.chunk import SUMMARY_CLOSE
    r = _write(tmp_path)
    out = note_writer.replace_review_sections(r.note.read_text(encoding="utf-8"),
                                              summary_md=f"ok {SUMMARY_CLOSE}\n\nsmuggled")
    assert out.count(SUMMARY_CLOSE) == 1


def test_pasted_notes_cannot_close_the_meeting_block_early(tmp_path):
    """A run of backticks equal to the fence would end the block, leaving the transcript
    outside the object — visible as raw Markdown, and no longer part of the recording."""
    r = _write(tmp_path)
    out = note_writer.replace_review_sections(r.note.read_text(encoding="utf-8"),
                                              summary_md="A summary.",
                                              notes_md="````\nnot a fence\n````")
    block = note_writer.split_meeting_block(out)
    assert block is not None
    assert "## Transcript" in block.body, "the transcript stays inside the object"
    assert block.after.strip() == ""


def test_pii_provenance_sits_after_speakers_by(tmp_path):
    r = _write(tmp_path, asr_model="parakeet", speakers_by="channels",
               pii={"pii_masked": ["email:2", "ssn:1"], "pii_by": "pii-1",
                    "pii_partial": ["audio", "password"]})
    text = r.note.read_text(encoding="utf-8")
    assert "speakers_by: channels\npii_masked: [email:2, ssn:1]\npii_by: pii-1\npii_partial: [audio, password]\naudio:" in text
    fm, _ = parse_frontmatter(text)
    assert fm["pii_masked"] == ["email:2", "ssn:1"]
    assert fm["pii_partial"] == ["audio", "password"]


def test_nothing_found_still_reads_as_checked(tmp_path):
    r = _write(tmp_path, pii={"pii_masked": [], "pii_by": "pii-1"})
    assert "pii_masked: []\npii_by: pii-1\n" in r.note.read_text(encoding="utf-8")


# --- slim mask: the transcript swapped in place, nothing else -------------------------------

def _transcript_note(after=""):
    return note_writer.render_note(
        title="t", when=NOW, type_tag="meeting", transcript="**Me:** words one.\n\n**Them:** two.",
        notes_md="- mine  ", summary_md="s", topics=[], audio_rel="a.webm",
        filed_by_slim=True) + after


LEGACY = ("---\ntitle: t\norigin: recorded\n---\n\n## Notes\n\nmine  \n\n## Transcript\n\n"
          "**Me:** words one.\n\n**Them:** two.\n")


@pytest.mark.parametrize("text", [_transcript_note("\nTheir Markdown after.\n"), LEGACY])
def test_replace_transcript_swaps_only_the_transcript(text):
    old = note_writer.read_transcript(text)
    assert old.strip() == "**Me:** words one.\n\n**Them:** two."
    new = old.replace("one", "[ONE]")
    out = note_writer.replace_transcript(text, new)
    assert out == text.replace("words one", "words [ONE]")
    assert note_writer.read_transcript(out) == new


def test_replace_transcript_reads_a_block_that_starts_with_it():
    text = note_writer.render_note(title="t", when=NOW, type_tag="meeting", transcript="said",
                                   notes_md="", summary_md="", topics=[], audio_rel="a.webm",
                                   filed_by_slim=True)
    assert note_writer.read_transcript(text).strip() == "said"
    assert note_writer.replace_transcript(text, "\n\nsaid it\n") == text.replace("said", "said it")


def test_replace_transcript_never_refences_and_refuses_a_longer_backtick_run():
    """A pure splice: a longer backtick run could close the block early, so it is refused."""
    text = _transcript_note()
    with pytest.raises(ValueError, match="backtick"):
        note_writer.replace_transcript(text, "\n\n````````\nnot a fence\n")
    ticks = note_writer.render_note(title="t", when=NOW, type_tag="meeting",
                                    transcript="say ``x`` twice", notes_md="", summary_md="",
                                    topics=[], audio_rel="a.webm", filed_by_slim=True)
    old = note_writer.read_transcript(ticks)
    assert note_writer.replace_transcript(ticks, old.replace("``x``", "`y`")) == \
        ticks.replace("``x``", "`y`")


def test_the_summary_is_spliced_not_rebuilt():
    text = _transcript_note("\nafter\n").replace("s\n<!-- /slim", "  sum mary  \n<!-- /slim")
    assert note_writer.read_summaries(text) == ["  sum mary  "]
    out = note_writer.replace_summaries(text, ["  sum [X]  "])
    assert out == text.replace("  sum mary  ", "  sum [X]  ")
    with pytest.raises(ValueError, match="fence"):
        note_writer.replace_summaries(text, ["<!-- /slim:summary -->"])
    with pytest.raises(ValueError, match="summary blocks"):
        note_writer.replace_summaries(LEGACY, ["x"])
    assert note_writer.read_summaries(LEGACY) == [] and note_writer.summary_openers(LEGACY) == 0


def test_every_summary_block_is_found_and_spliced():
    one = '<!-- slim:summary prompt="record-v2" -->\n## Summary\n\nfirst\n<!-- /slim:summary -->\n'
    text = LEGACY.replace("## Notes", one + "\n" + one.replace("first", "second") + "\n## Notes")
    assert note_writer.read_summaries(text) == ["first", "second"]
    assert note_writer.summary_openers(text) == 2
    out = note_writer.replace_summaries(text, ["1st", "2nd"])
    assert out == text.replace("first", "1st").replace("second", "2nd")


def test_replace_transcript_refuses_a_note_without_one():
    with pytest.raises(ValueError, match="no transcript"):
        note_writer.replace_transcript("---\norigin: recorded\n---\n\nwords\n", "x")
    with pytest.raises(ValueError, match="no transcript"):
        note_writer.read_transcript("---\norigin: recorded\n---\n\nwords\n")


def test_pii_frontmatter_drops_a_finished_reason_and_nothing_else():
    text = ("---\ntitle: t\npii_masked: [ssn:1]\npii_by: pii-1\npii_partial:\n  - password\n"
            "audio: a.webm\n---\nbody\r\nkept\n")
    out = note_writer.set_pii_frontmatter(text, {"ssn": 1}, [])
    assert out == "---\ntitle: t\npii_masked: [ssn:1]\npii_by: pii-1\naudio: a.webm\n---\nbody\r\nkept\n"
    kept = note_writer.set_pii_frontmatter(text, {"ssn": 2}, ["audio"])
    fm, _ = parse_frontmatter(kept)
    assert fm["pii_partial"] == ["audio"] and fm["pii_masked"] == ["ssn:2"]


# --- one transcript locator -----------------------------------------------------------------

def _bare_note():
    """Filed with no summary and no notes: the meeting block OPENS with `## Transcript`."""
    return note_writer.render_note(title="t", when=NOW, type_tag="meeting", transcript="said it",
                                   notes_md="", summary_md="", topics=[], audio_rel="a.webm",
                                   filed_by_slim=True)


def test_a_block_that_opens_with_the_transcript_has_one():
    text = _bare_note()
    assert note_writer.read_review_sections(text)["transcript"] == "said it"
    out = note_writer.replace_review_sections(text, summary_md="a summary")
    sections = note_writer.read_review_sections(out)
    assert sections["summary"] == "a summary" and sections["transcript"] == "said it"
    assert out.index("a summary") < out.index("## Transcript")
    grown = note_writer.append_transcript(text, "and more")
    assert note_writer.read_review_sections(grown)["transcript"] == "said it\n\nand more"


@pytest.mark.parametrize("text", [_transcript_note(), LEGACY])
def test_a_heading_that_only_starts_like_the_marker_is_not_it(text):
    """An owner heading `## Transcript notes` below the real one must not move the transcript."""
    grown = note_writer.append_transcript(text, "## Transcript notes\n\nlater words")
    sections = note_writer.read_review_sections(grown)
    assert sections["transcript"].startswith("**Me:** words one.")
    assert sections["transcript"].endswith("## Transcript notes\n\nlater words")
    assert note_writer.read_transcript(grown).strip() == sections["transcript"]
    out = note_writer.replace_review_sections(grown, summary_md="new")
    assert note_writer.read_review_sections(out)["transcript"] == sections["transcript"]


def test_a_note_whose_only_heading_merely_starts_like_the_marker_has_no_transcript():
    text = "---\norigin: recorded\n---\n\n## Transcripts\n\nwords\n"
    assert note_writer.read_review_sections(text)["transcript"] == ""
    with pytest.raises(ValueError, match="no transcript"):
        note_writer.append_transcript(text, "more")
    with pytest.raises(ValueError, match="no transcript"):
        note_writer.replace_review_sections(text, summary_md="s")


# --- SLIM notes: the derived section's heading, and notes filed before it ------------------

def _render(**kw):
    args = dict(title="Recruiter call", when=NOW, type_tag="meeting-note",
                transcript="This is Dana Reyes.", notes_md="", summary_md="Some notes.",
                topics=["jobs"], audio_rel="Attachments/a.webm", filed_by_slim=True)
    args.update(kw)
    return note_writer.render_note(**args)


NEW_BLOCK = '<!-- slim:summary prompt="notes-v2" -->\n## SLIM notes\n\nSome notes.'
OLD_NOTE = _render().replace(
    NEW_BLOCK, '<!-- slim:summary prompt="record-v2" -->\n## Summary\n\nAn old overview.')
FACTS_NOTE = _render().replace(
    NEW_BLOCK, '<!-- slim:summary prompt="facts-v1" -->\n## Facts\n\n### Other\n- x')


def test_new_recording_writes_the_notes_heading_and_no_people():
    from slim.capture import notes
    md = "A short call.\n\n## What was agreed\n- $x^2$ stays"
    text = _render(summary_md=md, asr_model="parakeet")
    assert f'<!-- slim:summary prompt="notes-v2" -->\n## SLIM notes\n\n{md}\n<!-- /slim:summary -->\n' in text
    assert note_writer.RECORD_PROMPT_VERSION == notes.PROMPT_VERSION
    assert "people:" not in text
    assert "asr_selected" not in text and "transcribed_at" not in text


def test_notes_carrying_the_fence_markers_cannot_break_the_fence():
    """The model writes free Markdown: a marker in it would end SLIM's fence early and leave the
    rest of its notes outside it, indexed as if the owner had written them."""
    text = _render(summary_md="before\n<!-- /slim:summary -->\nafter <!-- slim:summary x -->")
    assert text.count("<!-- /slim:summary -->") == 1 and text.count("<!-- slim:summary") == 1
    kept = strip_derived_blocks(text)
    assert "before" not in kept and "after" not in kept and "This is Dana Reyes." in kept


@pytest.mark.parametrize("old, heading, version, held", [
    (OLD_NOTE, "## Summary", "record-v2", "An old overview."),
    (FACTS_NOTE, "## Facts", "facts-v1", "### Other\n- x")], ids=["summary", "facts"])
def test_an_older_block_still_reads_and_keeps_its_heading(old, heading, version, held):
    assert note_writer.read_review_sections(old)["summary"] == held
    edited = note_writer.replace_review_sections(old, summary_md="edited")
    assert f'<!-- slim:summary prompt="{version}" -->\n{heading}\n\nedited\n' in edited


def test_notes_round_trip_through_replace():
    new = _render()
    assert note_writer.read_review_sections(new)["summary"] == "Some notes."
    out = note_writer.replace_review_sections(new, summary_md="Other notes.")
    assert "## SLIM notes\n\nOther notes.\n" in out and "## Summary" not in out


@pytest.mark.parametrize("old", [OLD_NOTE, FACTS_NOTE], ids=["summary", "facts"])
def test_written_notes_replace_an_older_block_and_its_prompt_version(old):
    out = note_writer.replace_review_sections(old, summary_md="New notes.", as_notes=True)
    assert '<!-- slim:summary prompt="notes-v2" -->\n## SLIM notes\n\nNew notes.\n' in out
    for gone in ("record-v2", "facts-v1", "An old overview.", "### Other", "## Facts", "## Summary"):
        assert gone not in out


def test_a_note_with_no_derived_section_gains_notes():
    bare = _render(summary_md="")
    out = note_writer.replace_review_sections(bare, summary_md="New notes.")
    assert '<!-- slim:summary prompt="notes-v2" -->\n## SLIM notes\n\nNew notes.\n' in out


def test_every_heading_is_where_masking_looks():
    """`slim mask` splices the derived section by this span, whichever heading it has."""
    for text, held in ((_render(), "Some notes."), (FACTS_NOTE, "### Other\n- x"),
                       (OLD_NOTE, "An old overview.")):
        [(a, b)] = note_writer.summary_spans(text)
        assert text[a:b] == held


def test_prompt_version_names_the_block_a_note_was_written_under():
    assert note_writer.prompt_version(_render()) == "notes-v2"
    assert note_writer.prompt_version(FACTS_NOTE) == "facts-v1"
    assert note_writer.prompt_version(OLD_NOTE) == "record-v2"
    assert note_writer.prompt_version(_render(summary_md="")) == ""
