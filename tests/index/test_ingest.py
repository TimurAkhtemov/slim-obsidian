"""M1 acceptance tests: idempotent import, edit/rename identity, exclusions."""

import pytest

from slim import db
from slim.index.ingest import ingest, ingest_note


@pytest.fixture
def vault(tmp_path):
    v = tmp_path / "vault"
    (v / "Projects/Demo").mkdir(parents=True)
    (v / ".obsidian").mkdir(parents=True)
    (v / "Projects/Demo/note.md").write_text(
        "---\ntitle: \"Demo Note\"\ntype: meeting-note\ndate: 2026-07-01\n---\n\n"
        "# Demo Note\n\n## Decisions\n\n"
        "We decided to use SQLite with FTS5 for the index.\n")
    (v / ".obsidian/junk.md").write_text("# quarantined junk\n")
    return v


@pytest.fixture
def con(tmp_path):
    return db.connect(tmp_path / "test.db")


def counts(con):
    return {
        "sources": con.execute("SELECT COUNT(*) FROM sources WHERE deleted=0").fetchone()[0],
        "fragments": con.execute("SELECT COUNT(*) FROM fragments").fetchone()[0],
    }


def test_idempotent(con, vault):
    s1 = ingest(con, vault)
    assert s1["new"] == 1
    before = counts(con)
    s2 = ingest(con, vault)
    assert s2 == {"unchanged": 1, "new": 0, "edited": 0, "renamed": 0, "removed": 0}
    assert counts(con) == before


def test_an_excluded_dir_is_never_indexed(con, vault):
    ingest(con, vault)
    paths = [r[0] for r in con.execute("SELECT path FROM sources WHERE deleted=0")]
    assert paths == ["Projects/Demo/note.md"]
    hits = con.execute("SELECT COUNT(*) FROM fragments_fts WHERE fragments_fts MATCH '\"quarantined\"'").fetchone()[0]
    assert hits == 0


def test_edit_keeps_the_same_identity_and_rebuilds_fragments(con, vault):
    ingest(con, vault)
    sid = con.execute("SELECT id FROM sources WHERE path LIKE '%note.md'").fetchone()[0]
    f = vault / "Projects/Demo/note.md"
    f.write_text(f.read_text() + "\n## Update\n\nSwitched the reranker off.\n")
    s = ingest(con, vault)
    assert s["edited"] == 1
    assert con.execute("SELECT id FROM sources WHERE path LIKE '%note.md'").fetchone()[0] == sid
    hit = con.execute("SELECT COUNT(*) FROM fragments_fts WHERE fragments_fts MATCH '\"reranker\"'").fetchone()[0]
    assert hit >= 1


def test_rename_keeps_identity(con, vault):
    ingest(con, vault)
    sid = con.execute("SELECT id FROM sources WHERE path LIKE '%note.md'").fetchone()[0]
    (vault / "Projects/Demo/note.md").rename(vault / "Projects/Demo/renamed note.md")
    s = ingest(con, vault)
    assert s["renamed"] == 1 and s["new"] == 0 and s["removed"] == 0
    row = con.execute("SELECT id, path FROM sources WHERE deleted=0").fetchone()
    assert row["id"] == sid and row["path"] == "Projects/Demo/renamed note.md"


def test_delete_sweeps(con, vault):
    ingest(con, vault)
    (vault / "Projects/Demo/note.md").unlink()
    s = ingest(con, vault)
    assert s["removed"] == 1
    assert con.execute("SELECT COUNT(*) FROM fragments").fetchone()[0] == 0


def test_profile_namespace_is_never_ingested(con, vault):
    """Profile/ is injected context, not a source (decision-log 2026-07-17): indexing it
    would make the brain retrieve its own injected opinions as evidence."""
    (vault / "Profile").mkdir()
    (vault / "Profile/me.md").write_text("I prefer terse answers.\n")
    (vault / "Profile/other.md").write_text("Anything in the namespace is not a source.\n")
    ingest(con, vault)
    profile_rows = con.execute(
        "SELECT COUNT(*) FROM sources WHERE path LIKE 'Profile/%'").fetchone()[0]
    assert profile_rows == 0
    hits = con.execute(
        "SELECT COUNT(*) FROM fragments_fts WHERE fragments_fts MATCH '\"terse\"'"
    ).fetchone()[0]
    assert hits == 0


def test_lowercase_profile_folder_is_excluded_too(tmp_path):
    """Exclusion casefolds: on case-insensitive APFS a `profile/` folder IS `Profile/`."""
    from slim import db as db_mod
    v = tmp_path / "vault2"
    (v / "profile").mkdir(parents=True)
    (v / "profile/me.md").write_text("casefolded exclusion\n")
    con2 = db_mod.connect(tmp_path / "t2.db")
    ingest(con2, v)
    assert con2.execute("SELECT COUNT(*) FROM sources").fetchone()[0] == 0


def test_managed_recorder_drafts_are_not_ingested(tmp_path):
    """A live draft changes on every keystroke and has no transcript yet, and the note it is
    filed as would find it as a same-content rival."""
    from slim.index import ingest as ingest_mod

    vault = tmp_path / "draft-vault"
    capture = vault / "Notes" / "_unfiled" / "2026-08-23--recording--def.slim-draft.md"
    capture.parent.mkdir(parents=True)
    capture.write_text("meeting notes still being typed\n")

    assert list(ingest_mod.eligible_files(vault)) == []


def test_draft_exclusion_is_narrow_to_the_managed_location(tmp_path):
    """The suffix is lifecycle state only where the recorder owns it. A similarly named
    human note elsewhere must not become an undocumented opt-out of indexing."""
    from slim.index import ingest as ingest_mod

    vault = tmp_path / "draft-vault"
    ordinary = vault / "Notes" / "work" / "idea.slim-draft.md"
    completed = vault / "Notes" / "_unfiled" / "completed.md"
    journal = vault / "Journal" / "2026-08-23--recording--abc.slim-draft.md"
    for path in (ordinary, completed, journal):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(path.name + "\n")

    got = [p.relative_to(vault).as_posix() for p in ingest_mod.eligible_files(vault)]
    assert got == [
        "Journal/2026-08-23--recording--abc.slim-draft.md",
        "Notes/_unfiled/completed.md",
        "Notes/work/idea.slim-draft.md",
    ]


# --- the index keeps three frontmatter facts and invents none ---------------------------------

def test_source_fields_keeps_only_the_five_facts():
    """Title, type, date, people and topics: what the copilot filters notes by. Anything else a
    note declares is Obsidian's business, so it must not silently reappear as a source column."""
    from slim.index import ingest as ingest_mod
    out = ingest_mod.source_fields({
        "title": "A", "type": "journal", "date": "2026-07-22",
        "topics": ["work"], "people": "Dana Reyes", "tags": ["idea"], "origin": "recorded"})
    assert out == {"title": "A", "type": "journal", "authored_at": "2026-07-22",
                   "people": '["Dana Reyes"]', "topics": '["work"]'}
    bare = ingest_mod.source_fields({"title": "A", "topics": [], "people": ""})
    assert bare["people"] is None and bare["topics"] is None


def test_authored_at_falls_back_to_created_time():
    """Imported notes carry `created_time` where recorded ones carry `date`; one column holds
    either, so the fallback lives here."""
    from slim.index import ingest as ingest_mod
    assert ingest_mod.source_fields({"created_time": "2026-07-01"})["authored_at"] == "2026-07-01"
    assert ingest_mod.source_fields({})["authored_at"] is None


# --- the single-note path (`ingest_note`, used by the copilot) must make the SAME
# identity decisions as the sweep, or a note opened in Obsidian can rewrite the archive.

def test_a_leftover_roots_source_is_swept_on_the_next_ingest(tmp_path):
    """`ingest_roots` was deleted on 2026-09-01 with 85 `Roots/` rows still in the live
    brain. A path that maps to no file under the vault is confirmed gone and swept."""
    vault = tmp_path / "vault"
    (vault / "Notes").mkdir(parents=True)
    (vault / "Notes/kept.md").write_text("---\ntitle: kept\n---\n\nbody\n")
    con = db.connect(tmp_path / "t.db")
    con.execute(
        "INSERT INTO sources (id, path, current_hash) "
        "VALUES ('root-1', 'Roots/slim-repo/README.md', 'h')")
    con.commit()
    stats = ingest(con, vault)
    assert stats["removed"] == 1
    assert con.execute("SELECT deleted FROM sources WHERE id='root-1'").fetchone()[0] == 1


def test_a_source_under_an_excluded_dir_is_evicted_even_though_the_file_exists(vault, con):
    # Obsidian's .trash/ was not excluded until v12; rows from that era must be swept on the
    # next ingest although the files are still on disk.
    trash = vault / ".trash"
    trash.mkdir()
    (trash / "old.md").write_text("---\ntitle: old\n---\n\nsuperseded text\n")
    con.execute(
        "INSERT INTO sources (id, path, title, current_hash) "
        "VALUES ('t1', '.trash/old.md', 'old', 'deadbeef')")
    con.execute(
        "INSERT INTO fragments (source_id, content_hash, seq, heading_path, text) "
        "VALUES ('t1', 'deadbeef', 0, '', 'superseded text')")
    con.commit()
    stats = ingest(con, vault)
    assert stats["removed"] == 1
    assert con.execute("SELECT deleted FROM sources WHERE id='t1'").fetchone()[0] == 1
    assert con.execute("SELECT count(*) FROM fragments WHERE source_id='t1'").fetchone()[0] == 0


def test_ingest_note_claims_a_moved_vault_note_like_the_sweep(tmp_path):
    from slim.index.ingest import ingest_note
    vault = tmp_path / "vault"
    (vault / "Notes/a").mkdir(parents=True)
    (vault / "Notes/b").mkdir(parents=True)
    con = db.connect(tmp_path / "t.db")
    note = vault / "Notes/a/moved.md"
    note.write_text("---\ntitle: moved\n---\n\nsame bytes\n")
    first = ingest_note(con, vault, "Notes/a/moved.md")
    note.rename(vault / "Notes/b/moved.md")
    second = ingest_note(con, vault, "Notes/b/moved.md")
    assert second["id"] == first["id"]
    assert con.execute("SELECT COUNT(*) FROM sources WHERE deleted=0").fetchone()[0] == 1


def test_sweep_skips_managed_recorder_drafts_like_the_single_note_path(tmp_path):
    from slim.index.ingest import ingest_note, IngestError
    vault = tmp_path / "vault"
    for rel in ["Journal/2026-08-25.slim-draft.md", "Notes/_unfiled/x.slim-draft.md",
                "Capture/_unfiled/old.slim-draft.md", "Notes/own.slim-draft.md", "Notes/kept.md"]:
        target = vault / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f"# {rel}\n\nbody\n")
    con = db.connect(tmp_path / "t.db")
    ingest(con, vault)
    indexed = {row[0] for row in con.execute("SELECT path FROM sources WHERE deleted=0")}
    # The recorder's working copy under Notes/_unfiled/ becomes a real note when filed;
    # indexing the draft gives that note a same-content rival. A `.slim-draft.md` anywhere
    # else is the user's own file.
    assert indexed == {"Journal/2026-08-25.slim-draft.md", "Capture/_unfiled/old.slim-draft.md",
                       "Notes/own.slim-draft.md", "Notes/kept.md"}
    with pytest.raises(IngestError, match="does not index this note"):
        ingest_note(con, vault, "Notes/_unfiled/x.slim-draft.md")


def test_a_note_edited_and_moved_in_one_step_keeps_identity_when_told_where_it_came_from(con, vault):
    """Filing a recording rewrites the note AND moves it before one ingest. The hash rule
    cannot see a rename through an edit, so the mover names the old path and the row is
    retargeted instead of replaced — a copilot chat opened on the draft survives filing."""
    ingest(con, vault)
    sid = con.execute("SELECT id FROM sources WHERE path LIKE '%note.md'").fetchone()[0]
    old = vault / "Projects/Demo/note.md"
    new = vault / "Projects/Filed/note.md"
    new.parent.mkdir()
    new.write_text(old.read_text() + "\n## Filed\n\nEdited on the way.\n")
    old.unlink()
    got = ingest_note(con, vault, "Projects/Filed/note.md", moved_from="Projects/Demo/note.md")
    assert got["id"] == sid
    rows = con.execute("SELECT id, path FROM sources WHERE deleted=0").fetchall()
    assert [(r["id"], r["path"]) for r in rows] == [(sid, "Projects/Filed/note.md")]
    hit = con.execute("SELECT COUNT(*) FROM fragments_fts WHERE fragments_fts MATCH '\"Edited\"'").fetchone()[0]
    assert hit >= 1


def test_the_moved_from_hint_is_ignored_while_the_old_file_still_exists(con, vault):
    """A copy is not a move: the hint only claims a row whose file is gone."""
    ingest(con, vault)
    sid = con.execute("SELECT id FROM sources WHERE path LIKE '%note.md'").fetchone()[0]
    old = vault / "Projects/Demo/note.md"
    new = vault / "Projects/Demo/copy.md"
    new.write_text(old.read_text() + "\nchanged\n")
    got = ingest_note(con, vault, "Projects/Demo/copy.md", moved_from="Projects/Demo/note.md")
    assert got["id"] != sid
    assert con.execute("SELECT COUNT(*) FROM sources WHERE deleted=0").fetchone()[0] == 2


def test_notes_in_a_journal_folder_are_ordinary_notes(tmp_path):
    """The journal route is gone; a vault's `Journal/` and its `type: journal` notes are the
    owner's files, indexed and searchable like any other folder, at any depth."""
    vault = tmp_path / "vault"
    for rel in ["Journal/2026-08-01.md", "Journal/2026/older.md"]:
        target = vault / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f"---\ntitle: {target.stem}\ntype: journal\ndate: 2026-08-01\n---\n\n"
                          "A walk by the harbour.\n")
    con = db.connect(tmp_path / "t.db")
    ingest(con, vault)
    assert {row[0] for row in con.execute("SELECT path FROM sources WHERE deleted=0")} == {
        "Journal/2026-08-01.md", "Journal/2026/older.md"}
    assert {tuple(row) for row in con.execute("SELECT type, authored_at FROM sources")} == {
        ("journal", "2026-08-01")}
    hits = con.execute("SELECT count(*) FROM fragments_fts WHERE fragments_fts MATCH 'harbour'")
    assert hits.fetchone()[0] == 2


# --- people, topics and the managed block ------------------------------------------------------

import json

T = "Hi, this is Dana Reyes, I'm the recruiter. The base is one fifty to one seventy."
FACTS_NOTE = '''---
title: "Recruiter call"
type: meeting-note
date: 2026-03-02
topics: [pay, onsite]
people: [Dana Reyes]
origin: recorded
---

````slim-meeting
<!-- slim:summary prompt="facts-v1" -->
## Facts

### People
- Dana Reyes — recruiter <!--q this is dana reyes i'm the recruiter -->

### Numbers
- Signing bonus: 40k *(unconfirmed)* <!--q signing bonus of forty thousand -->
- Onsite: Austin <!--q onsite is in austin -->

### Terms
- Margin: $2/||w||$ *(from screenshot)* <!--q screenshot -->

### I owe
- a line the owner typed

### Other
- Tone was warm
<!-- /slim:summary -->

## Notes

Onsite is in Austin.

![[Attachments/Recorder/x/paste-001.png]]

## Transcript

''' + T + "\n````\n"


def _put(vault, rel, text):
    f = vault / rel
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text, encoding="utf-8")
    return f


def test_ingest_stores_people_and_topics(con, vault):
    _put(vault, "Notes/a/x.md",
         "---\ntitle: x\ntopics: [pay, onsite]\npeople: [Dana Reyes]\n---\nbody\n")
    ingest(con, vault)
    row = con.execute("SELECT people, topics FROM sources WHERE path = 'Notes/a/x.md'").fetchone()
    assert json.loads(row["people"]) == ["Dana Reyes"]
    assert json.loads(row["topics"]) == ["pay", "onsite"]
    plain = con.execute("SELECT people, topics FROM sources WHERE path LIKE '%note.md'").fetchone()
    assert plain["people"] is None and plain["topics"] is None


def test_unchanged_note_backfills_new_fields_without_a_new_id(con, vault):
    """The migration adds empty columns and ingest skips an unchanged file, so the fields of a
    note that has not changed are filled where the skip happens, keeping its id."""
    _put(vault, "Notes/a/x.md", "---\ntitle: x\ntopics: [pay]\n---\nbody\n")
    ingest(con, vault)
    before = con.execute("SELECT id FROM sources WHERE path = 'Notes/a/x.md'").fetchone()["id"]
    frags = con.execute("SELECT id FROM fragments ORDER BY id").fetchall()
    con.execute("UPDATE sources SET topics = NULL")
    con.commit()
    stats = ingest(con, vault)
    row = con.execute("SELECT id, topics FROM sources WHERE path = 'Notes/a/x.md'").fetchone()
    assert json.loads(row["topics"]) == ["pay"] and row["id"] == before
    assert stats["unchanged"] == 2 and stats["edited"] == 0
    assert con.execute("SELECT id FROM fragments ORDER BY id").fetchall() == frags


def test_the_managed_block_is_never_indexed(con, vault):
    """Confirmed quotes included: SLIM's notes are read by the copilot, never retrieved as evidence."""
    for heading in ("## Facts", "## Summary", "## SLIM notes"):
        _put(vault, "Notes/a/rec.md", FACTS_NOTE.replace("## Facts", heading))
        ingest(con, vault)
        assert con.execute("SELECT count(*) FROM fragments WHERE heading_path = 'Facts'"
                           ).fetchone()[0] == 0
        for derived_only in ("Dana Reyes — recruiter", "Signing bonus", "Tone was warm",
                             "<!--q", "Margin"):
            assert con.execute("SELECT count(*) FROM fragments WHERE text LIKE ?",
                               (f"%{derived_only}%",)).fetchone()[0] == 0, (heading, derived_only)
    # The transcript and the owner's typed notes are still indexed.
    for kept in ("Onsite is in Austin.", "the base is one fifty"):
        assert con.execute("SELECT count(*) FROM fragments WHERE text LIKE ?",
                           (f"%{kept}%",)).fetchone()[0] >= 1, kept


def test_a_facts_fragment_left_by_the_facts_era_goes_at_the_next_ingest(tmp_path, vault):
    """Indexed while it had facts, a recording kept its `Facts` fragment: its file is unchanged,
    and ingest skips an unchanged file. The migration makes the next ingest re-chunk it, under
    the same source id; a note with no such fragment is left as it was."""
    path = tmp_path / "brain.db"
    con = db.connect(path)
    _put(vault, "Notes/a/rec.md", FACTS_NOTE)
    ingest(con, vault)
    rec = con.execute("SELECT id, current_hash FROM sources WHERE path = 'Notes/a/rec.md'").fetchone()
    # What the facts-era ingest added after the note's own fragments, with its embedding.
    con.execute("INSERT INTO fragments (source_id, content_hash, seq, heading_path, text) "
                "VALUES (?, ?, 99, 'Facts', '- Signing bonus is zqxfactonly')",
                (rec["id"], rec["current_hash"]))
    con.execute("INSERT INTO embeddings (fragment_id, content_hash, vector) "
                "SELECT id, content_hash, x'00' FROM fragments")
    other = con.execute("SELECT f.id FROM fragments f JOIN sources s ON s.id = f.source_id "
                        "WHERE s.path LIKE '%note.md' ORDER BY f.id").fetchall()
    con.execute("PRAGMA user_version = 13")
    con.commit()
    con.close()

    con = db.connect(path)
    ingest(con, vault)
    assert con.execute("SELECT count(*) FROM fragments WHERE heading_path = 'Facts'").fetchone()[0] == 0
    assert con.execute("SELECT count(*) FROM fragments_fts WHERE fragments_fts MATCH '\"zqxfactonly\"'"
                       ).fetchone()[0] == 0
    assert con.execute("SELECT count(*) FROM embeddings e LEFT JOIN fragments f "
                       "ON f.id = e.fragment_id WHERE f.id IS NULL").fetchone()[0] == 0
    after = con.execute("SELECT id, current_hash FROM sources WHERE path = 'Notes/a/rec.md'").fetchone()
    assert tuple(after) == tuple(rec)
    assert con.execute("SELECT count(*) FROM fragments WHERE source_id = ?", (rec["id"],)).fetchone()[0] >= 1
    # The note that never had facts keeps its fragments and their embeddings.
    assert con.execute("SELECT f.id FROM fragments f JOIN sources s ON s.id = f.source_id "
                       "WHERE s.path LIKE '%note.md' ORDER BY f.id").fetchall() == other
    assert con.execute("SELECT count(*) FROM embeddings WHERE fragment_id IN (%s)"
                       % ",".join(str(r[0]) for r in other)).fetchone()[0] == len(other)
    con.close()
