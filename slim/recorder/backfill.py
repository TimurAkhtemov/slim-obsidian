"""BACKFILL — recordings filed before facts, brought to facts (`slim facts --backfill`).

One note at a time: the facts call on the transcript the note already holds, the derived
section spliced to `## Facts`, `people:` set, the properties nothing reads removed, the note
re-indexed. The transcript and the owner's `## Notes` are never touched; a note that cannot be
converted is left exactly as it was and reported.

Which notes: `origin: recorded`, indexable, with a transcript and no facts section yet. That
is also what makes a run resumable: a converted note is no longer pending. An existing summary
is replaced, a hand-edited one included.
"""
import os
from datetime import datetime, timezone   # noqa: F401 - `timezone` for callers building dates
from pathlib import Path

from .. import config, llm, trace
from ..capture import facts, pii
from ..index.ingest import indexable
from ..vault import facts as lines
from ..vault.frontmatter import parse_frontmatter
from . import note as note_writer, pipeline, review, state

# Written by earlier versions and read by no code.
DEAD_KEYS = ("index_terms", "authority", "asr_selected", "transcribed_at")


def _read_raw(path: Path) -> str:
    """The note's exact characters: no newline translation, so a `\r` is seen, not hidden."""
    with open(path, encoding="utf-8", newline="") as f:
        return f.read()


def pending(vault: Path) -> list[str]:
    """Vault-relative paths of the recordings still to convert, oldest first. A symlinked note
    is left out: writing it would replace the link and leave its target as it was."""
    vault = Path(vault)
    found = []
    for root, _dirs, files in os.walk(vault):
        here = Path(root).relative_to(vault)
        for name in files:
            rel = here / name
            if rel.suffix.casefold() != ".md" or not indexable(rel) or (vault / rel).is_symlink():
                continue
            try:
                text = (vault / rel).read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            fm = parse_frontmatter(text)[0]
            if fm.get("origin") != "recorded" or lines.section(text):
                continue
            try:
                if not note_writer.read_review_sections(text)["transcript"]:
                    continue
            except ValueError:
                continue                    # an unterminated block: nothing here can place facts
            found.append((str(fm.get("recorded_at") or fm.get("date") or ""), rel.as_posix()))
    return [rel for _when, rel in sorted(found)]


def unmasked(text: str) -> bool:
    """A recording `slim mask` has not checked with the current masker, while masking is on.
    Its facts would carry a raw value into the note, the quotes and the index, in terse lines
    where a later `slim mask` may no longer recognise it."""
    return bool(config.PII_MASK) and parse_frontmatter(text)[0].get("pii_by") != pii.VERSION


def convert(vault: Path, rel: str, *, extract=facts.extract) -> dict:
    """One recording to facts. Returns {"note", "status", "error"}: `converted`, `empty` (the
    model found nothing, so the note keeps what it has) or `failed` (the reason in `error`:
    never a quote of the note). A converted note also carries `counts` (how the check came
    out) and, if it could not be re-indexed, `index_error`. Anything but `converted` leaves the file byte for byte as it was."""
    out = {"note": rel, "status": "failed", "error": ""}
    src = state.vault_path(vault, rel)
    text = _read_raw(src)
    if "\r" in text:
        # Recordings SLIM writes are LF; a second code path for CR would be a second way to
        # move bytes nobody asked to move.
        return {**out, "error": "CR line endings"}
    if unmasked(text):
        return {**out, "status": "unmasked"}
    try:
        parts = note_writer.read_review_sections(text)
        note_writer.set_facts(text, "- x")          # can it be placed? Asked before the model is.
    except ValueError as exc:
        return {**out, "error": str(exc)}
    if not parts["transcript"]:
        return {**out, "error": "no transcript"}

    clean_notes, images = pipeline._extract_note_images(parts["notes"], Path(vault), note_rel=rel)
    # Every knob matches the recording path: this is that call, made late.
    found = extract(parts["transcript"], model=llm.RECORD_MODEL, num_ctx=llm.RECORD_CTX,
                    think=True, notes=clean_notes, images=images or None)
    if not found.valid:
        return {**out, "error": found.error}
    sources = [parts["transcript"], parts["notes"]]
    fm = parse_frontmatter(text)[0]
    facts_md = facts.render(found, sources, lecture=str(fm.get("type") or "") in facts.LECTURE_TYPES)
    if not facts_md.strip():
        return {**out, "status": "empty"}

    try:
        new = note_writer.set_facts(text, facts_md)
        new = review.set_people(new, facts.people(found, sources))
        for key in DEAD_KEYS:
            new = note_writer._drop_frontmatter_key(new, key)
        untouched = (note_writer.read_transcript(new) == note_writer.read_transcript(text)
                     and note_writer.read_review_sections(new)["notes"] == parts["notes"])
    except ValueError as exc:
        return {**out, "error": str(exc)}
    if not untouched:
        return {**out, "error": "integrity: the transcript or the notes would have moved"}

    # The call takes minutes and this lock is per process: the write happens only if the note
    # is still the text the facts were extracted from. Otherwise it stays pending for a rerun.
    with state.note_lock(vault, rel):
        if not src.is_file() or _read_raw(src) != text:
            return {**out, "error": "changed while extracting"}
        note_writer.write_note_text(src, new)
    out = {**out, "status": "converted", "counts": facts.counts(found, sources)}
    indexed = state.index_now(vault, rel, sweep=False)
    if "error" in indexed:
        out["index_error"] = indexed["error"]
    return out


def _said(result: dict) -> str:
    rel = result["note"]
    if result["status"] == "converted":
        counts = result.get("counts") or {}
        line = f"{rel}  converted ({counts.get('facts', 0)} facts, {counts.get('unconfirmed', 0)} unconfirmed)"
        return line + (f"\n  ⚠ not re-indexed: {result['index_error']}" if result.get("index_error") else "")
    if result["status"] == "unmasked":
        return f"{rel}  not masked yet; run `slim mask` on it first"
    if result["status"] == "empty":
        return f"{rel}  nothing extracted; left as it was"
    return f"{rel}  failed: {result['error']}"


def run(vault: Path, *, limit: int | None, dry_run: bool, extract=facts.extract, out=print) -> dict:
    """Convert the pending recordings, oldest first, one line each. `limit` counts conversions:
    a note that fails is reported and passed over, so it cannot hold the rest back. A dry run
    lists what would be converted and calls no model."""
    todo = pending(vault)
    totals = {"pending": len(todo), "converted": 0, "failed": 0, "empty": 0, "unmasked": 0}
    if dry_run:
        for rel in todo:
            raw = unmasked((Path(vault) / rel).read_text(encoding="utf-8"))
            totals["unmasked"] += raw
            out(rel + ("  (not masked yet)" if raw else ""))
        ready = len(todo) - totals["unmasked"]
        out(f"dry run: {ready} recording{'' if ready == 1 else 's'} would be converted"
            + (f", {totals['unmasked']} not masked yet" if totals["unmasked"] else ""))
        return totals
    for rel in todo:
        if limit is not None and totals["converted"] >= limit:
            break
        try:
            result = convert(vault, rel, extract=extract)
        except Exception as exc:                # noqa: BLE001 - one bad note never stops the run
            # The class only: a message can quote the note it choked on.
            result = {"note": rel, "status": "failed", "error": type(exc).__name__}
        totals[result["status"]] += 1
        trace.record("facts_backfill", {"note": rel, "status": result["status"],
                                        "error": result.get("error", ""),
                                        "counts": result.get("counts"),
                                        "indexed": "index_error" not in result})
        out(_said(result))
    return totals
