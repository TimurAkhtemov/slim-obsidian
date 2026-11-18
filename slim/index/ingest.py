"""Vault ingestion: source identity, chunking, FTS indexing.

Identity rules:
  - content hash is identity; path is an attribute
  - rename  = a new path whose content hash matches a source whose old path is gone
  - edit    = same path, new hash -> fragments rebuilt
  - excluded dirs -> never ingested (and evicted if present)
Idempotent: re-running over an unchanged vault writes nothing.
"""

import hashlib
import json
import os
import sqlite3
import uuid
from pathlib import Path

from .chunk import chunk_markdown, source_text
from ..config import EXCLUDED_DIRS, EXCLUDED_TOP, VAULT
from ..vault import facts
from ..vault.frontmatter import body_after_frontmatter, parse_frontmatter


class IngestError(RuntimeError):
    """A note cannot be indexed."""


# Casefolded: on case-insensitive APFS, a folder created as `profile/` is the same folder as
# `Profile/`, so exclusion must match the way the filesystem does.
_EXCLUDED_DIRS_CF = frozenset(name.casefold() for name in EXCLUDED_DIRS)
_EXCLUDED_TOP_CF = frozenset(name.casefold() for name in EXCLUDED_TOP)


# The recorder's working copy: `<recording id>.slim-draft.md` directly under
# Notes/_unfiled/ (obsidian/src/recorder/meeting-note.js DRAFT_SUFFIX, DRAFT_FOLDER; a literal
# here because `index` does not import `capture`, where `voicetags` names the same folder).
# `recorder.note.write_recording` files it as a real note, so indexing the draft gives the
# finished note a same-content rival. A
# `.slim-draft.md` anywhere else is the user's own file and is indexed like any other.
DRAFT_SUFFIX = ".slim-draft.md"
_DRAFT_PARENT = ("notes", "_unfiled")


def _managed_draft(rel: Path) -> bool:
    parent = tuple(part.casefold() for part in rel.parts[:-1])
    return rel.name.endswith(DRAFT_SUFFIX) and parent == _DRAFT_PARENT


def indexable(rel: Path) -> bool:
    """One rule for the sweep and the single-note path: never index what the other skips."""
    if not rel.parts or rel.parts[0].casefold() in _EXCLUDED_TOP_CF:
        return False
    if any(part.casefold() in _EXCLUDED_DIRS_CF for part in rel.parts):
        return False
    return not _managed_draft(rel)


def eligible_files(vault: Path):
    for f in sorted(vault.rglob("*.md")):
        if indexable(f.relative_to(vault)):
            yield f


def _confirmed_gone(path: str, vault: Path) -> bool:
    """True only when a source's absence is positively confirmed by a direct stat.

    Fail closed in every ambiguous direction: an unresolvable namespace, a permission
    or I/O error, or an unexpected stat result all mean "cannot prove it is gone", and
    a source that cannot be proven gone is never swept.
    """
    try:
        target = source_file(path, vault=vault)
    except IngestError:
        return False
    try:
        os.stat(target)
    except (FileNotFoundError, NotADirectoryError):
        return True
    except OSError:
        return False
    return False


def source_file(path: str, *, vault: Path = VAULT) -> Path:
    """Resolve one indexed path back to its vault file."""
    rel = str(path).replace("\\", "/").strip("/")
    target = Path(vault) / rel
    try:
        target.resolve().relative_to(Path(vault).resolve())
    except (ValueError, OSError) as exc:
        raise IngestError(f"vault source resolves outside the vault: {path!r}") from exc
    return target


def _names(value) -> str | None:
    """A frontmatter list as the JSON the index stores; a scalar is a list of one."""
    items = value if isinstance(value, list) else [value]
    items = [str(v).strip() for v in items if v is not None and str(v).strip()]
    return json.dumps(items, ensure_ascii=False) if items else None


FIELDS = ("title", "type", "authored_at", "people", "topics")


def source_fields(fm: dict) -> dict:
    """The five frontmatter facts the index keeps, which are what the copilot can list notes
    by: the title, the `type:`, the date it was written (`date:`, else `created_time:`), and
    the `people:` and `topics:` it names. Everything else a note declares is for Obsidian."""
    return {
        "title": fm.get("title") or None,
        "type": fm.get("type") or None,
        "authored_at": fm.get("date") or fm.get("created_time") or None,
        "people": _names(fm.get("people")),
        "topics": _names(fm.get("topics")),
    }


def write_fragments(con: sqlite3.Connection, source_id: str, content_hash: str, text: str):
    # A recorded note carries a DERIVED section above its transcript. Strip that fenced block
    # before chunking so SLIM never indexes its own opinion as evidence.
    note, text = text, source_text(text)
    con.execute("DELETE FROM fragments WHERE source_id = ?", (source_id,))
    seq = -1
    for frag in chunk_markdown(text):
        seq = frag.seq
        con.execute(
            "INSERT INTO fragments (source_id, content_hash, seq, heading_path, text) "
            "VALUES (?, ?, ?, ?, ?)",
            (source_id, content_hash, frag.seq, frag.heading_path, frag.text))
    # The one exception: a fact whose quote code finds in what was said or typed (or that was
    # read from a screenshot) is indexed, as one fragment. Checked here from the note's text
    # alone, never from a mark in it, so a re-ingest reproduces it and an unconfirmed fact or
    # the free section never becomes evidence. The frontmatter is SLIM's writing, not a source.
    checked = facts.indexable(note, [body_after_frontmatter(text)])
    if checked:
        con.execute(
            "INSERT INTO fragments (source_id, content_hash, seq, heading_path, text) "
            "VALUES (?, ?, ?, ?, ?)",
            (source_id, content_hash, seq + 1, facts.HEADING.lstrip("# "), checked))


def ingest_note(con: sqlite3.Connection, vault: Path, rel_path: str, *,
                moved_from: str | None = None) -> dict:
    """Synchronize one saved vault Markdown note without sweeping any other source.

    Same per-file body as the sweep (`_sync_file`), so the two make identical identity
    decisions; only the rename rule differs, because a single-note sync sees one file.

    `moved_from` is the note's previous vault path when the CALLER moved it. The hash rule
    cannot see a rename through an edit, and the recorder's card does both in one step;
    the mover holds the fact, so it says so and the row is retargeted instead of replaced.
    The hint claims a row only while its file is gone — a copy is not a move.
    """
    vault = Path(vault).resolve()
    rel = Path(rel_path)
    if rel.is_absolute() or ".." in rel.parts or rel.suffix.casefold() != ".md":
        raise IngestError("note path must be a vault-relative Markdown path")
    if not indexable(rel):
        raise IngestError("SLIM does not index this note (Attachments/, Profile/, Skills/, "
                          "and recording drafts are left out), so the copilot "
                          "cannot use it")
    target = (vault / rel).resolve()
    try:
        target.relative_to(vault)
    except ValueError as exc:
        raise IngestError("note path must be vault-relative") from exc
    if not target.is_file():
        raise IngestError(f"saved note does not exist: {rel.as_posix()}")

    if moved_from and moved_from != rel.as_posix() and not (vault / moved_from).exists():
        taken = con.execute("SELECT 1 FROM sources WHERE path = ?", (rel.as_posix(),)).fetchone()
        previous = con.execute(
            "SELECT id FROM sources WHERE path = ? AND deleted = 0", (moved_from,)).fetchone()
        if previous and not taken:
            con.execute("UPDATE sources SET path = ? WHERE id = ?",
                        (rel.as_posix(), previous["id"]))

    def claimable(candidate: str) -> bool:
        # The sweep's rule is "not on disk": a same-content source whose file is gone is
        # this note's previous path, so the rename keeps its id.
        return not (vault / candidate).exists()

    stats = dict.fromkeys(("unchanged", "new", "edited", "renamed"), 0)
    source_id = _sync_file(con, target, rel.as_posix(), stats, claimable=claimable)
    con.commit()
    return dict(con.execute("SELECT id, path, title, type, current_hash FROM sources WHERE id = ?", (source_id,)).fetchone())


def _sync_file(con: sqlite3.Connection, f: Path, rel: str, stats: dict, *,
               claimable, verbose: bool = False) -> str:
    """One file into sources/fragments. Returns its source id.

    `claimable(path)` decides whether an existing same-content source may be treated as
    this file's previous path (a rename) — the caller knows what it can see.
    """
    raw = f.read_bytes()
    text = raw.decode("utf-8", errors="replace")
    fm, _ = parse_frontmatter(text)
    content_hash = hashlib.sha256(raw).hexdigest()
    fields = source_fields(fm)

    row = con.execute("SELECT * FROM sources WHERE path = ?", (rel,)).fetchone()
    if row and row["current_hash"] == content_hash and not row["deleted"]:
        # The content is unchanged, but a column added since this row was written is empty
        # until someone fills it; the row is refreshed in place, its id and fragments kept.
        if any(row[k] != fields[k] for k in FIELDS):
            con.execute(
                "UPDATE sources SET title=:title, type=:type, authored_at=:authored_at, "
                "people=:people, topics=:topics WHERE id=:id", {**fields, "id": row["id"]})
        stats["unchanged"] += 1
        return row["id"]

    if row:  # same path, new content (or resurrected) -> edit
        source_id = row["id"]
        con.execute(
            "UPDATE sources SET title=:title, type=:type, authored_at=:authored_at, "
            "people=:people, topics=:topics, current_hash=:h, deleted=0 WHERE id=:id",
            {**fields, "h": content_hash, "id": source_id})
        stats["edited"] += 1
    else:
        # rename check: same content, old path no longer visible to the caller
        match = None
        for cand in con.execute(
                "SELECT * FROM sources WHERE current_hash = ? AND deleted = 0", (content_hash,)):
            if claimable(cand["path"]):
                match = cand
                break
        if match:
            source_id = match["id"]
            con.execute(
                "UPDATE sources SET path=:path, title=:title, type=:type, "
                "authored_at=:authored_at, people=:people, topics=:topics, deleted=0 "
                "WHERE id=:id",
                {**fields, "path": rel, "id": source_id})
            stats["renamed"] += 1
            if verbose:
                print(f"  renamed: {match['path']} -> {rel}")
            return source_id  # content unchanged: fragments still valid
        source_id = str(uuid.uuid4())
        con.execute(
            "INSERT INTO sources (id, path, title, type, authored_at, people, topics, "
            "current_hash) VALUES (:id, :path, :title, :type, :authored_at, :people, :topics, :h)",
            {**fields, "id": source_id, "path": rel, "h": content_hash})
        stats["new"] += 1

    write_fragments(con, source_id, content_hash, text)
    if verbose:
        print(f"  {'edited' if row else 'new'}: {rel}")
    return source_id


def ingest(con: sqlite3.Connection, vault: Path = None, verbose: bool = False) -> dict:
    vault = Path(vault or VAULT)
    stats = {"unchanged": 0, "new": 0, "edited": 0, "renamed": 0, "removed": 0}
    seen_paths = set()

    files = [(f, str(f.relative_to(vault))) for f in eligible_files(vault)]
    files.sort(key=lambda item: item[1].casefold())
    disk_paths = {rel for _f, rel in files}

    def claimable(path: str) -> bool:
        return path not in disk_paths

    for f, rel in files:
        _sync_file(con, f, rel, stats, claimable=claimable, verbose=verbose)
        seen_paths.add(rel)

    # Removal sweep: sources whose file is gone and not claimed by a rename, AND sources whose
    # file is still there but whose path is no longer `indexable()` — a note moved into
    # `.trash/` or an excluded folder is evicted the same way a deleted one is.
    #
    # `seen_paths` alone is NOT proof of absence: both walkers swallow per-directory errors
    # (os.walk's default onerror, rglob's suppressed scandir failures), so one transient
    # permission glitch on a subtree would silently drop every source under it. Deletion
    # requires POSITIVE confirmation from a direct stat — found-by-walk is evidence of
    # presence, but missed-by-walk is not evidence of absence (2026-07-16).
    for row in con.execute("SELECT id, path FROM sources WHERE deleted = 0"):
        if row["path"] in seen_paths:
            continue
        if not indexable(Path(row["path"])) or _confirmed_gone(row["path"], vault):
            con.execute("DELETE FROM fragments WHERE source_id = ?", (row["id"],))
            con.execute("UPDATE sources SET deleted = 1 WHERE id = ?", (row["id"],))
            stats["removed"] += 1

    con.commit()
    return stats
