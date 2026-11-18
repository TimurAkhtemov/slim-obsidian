"""LOOKUP — four read-only tools that let the model look in the vault: `search` (the index),
`read_note` (a note or one section of it), `list_folder`, and `find_notes` (notes by type,
person, topic, folder or date, from the index's `sources`). They see only what the index sees
(`config.EXCLUDED_TOP` is closed to them), except the open note, which is read as the editor
holds it, with its block handles, and what the owner `@`-pinned, which read_note and list_folder
open wherever it is (search never sees an excluded folder). Nothing here writes. `Reader.call` never raises: bad input
comes back as "refused: <reason>" for the model to read."""
from __future__ import annotations

import json
import os
import re
import unicodedata
from datetime import date
from pathlib import Path, PurePosixPath

from . import blocks, edits
from ..config import EXCLUDED_DIRS, EXCLUDED_TOP
from ..index import search as search_mod

SEARCH_HITS = 8
PASSAGE_CHARS = 600
READ_MAX_CHARS = 40_000
LIST_MAX = 200
FIND_MAX = 50

_TOP_CF = {name.casefold() for name in EXCLUDED_TOP}
_DIRS_CF = {name.casefold() for name in EXCLUDED_DIRS}
_HANDLE = re.compile(r"[bs]\d+(?:\s*[-–]\s*[bs]\d+)?")     # a block, a section, or a range
_PAGE = re.compile(r"(b\d+)(?:#(\d+))?")                    # a locked block, or one page of it
_PAGED = re.compile(r"(.*?)#(\d+)", re.S)                  # a page of a closed note's section, or of it all
_WORD = re.compile(r"\w+")

TOOLS: dict[str, dict] = {
    "search": {
        "description": "Search the vault's notes for a topic. Returns the best matching passages "
                       "with their note paths; read_note one to see more.",
        "parameters": {"type": "object", "properties": {
            "query": {"type": "string", "description": "what to look for, in words"},
            "folder": {"type": "string",
                       "description": "optional: only notes under this folder, or only this one note; "
                                      "\"\" searches the whole vault"}},
            "required": ["query"]},
        "apply": None},
    "read_note": {
        "description": "Read a note from the vault, whole or one section of it.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "the note's vault path, ending in .md"},
            "section": {"type": "string",
                        "description": "optional: a heading's text, or for the open note a handle like s7"}},
            "required": ["path"]},
        "apply": None},
    "list_folder": {
        "description": "List a vault folder: its folders, then its notes. An empty path is the vault's root.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string", "description": "the folder's vault path, or \"\" for the root"}},
            "required": ["path"]},
        "apply": None},
    "find_notes": {
        "description": "List notes by what they are: type, a person in them, a topic, a folder, a "
                       "date range. Returns date, type, title and path, newest first.",
        "parameters": {"type": "object", "properties": {
            "type": {"type": "string", "description": "optional: the note's type, such as meeting-note or lecture"},
            "person": {"type": "string", "description": "optional: a name, or part of one, of someone in the note"},
            "topic": {"type": "string", "description": "optional: one of the note's topics, or part of one"},
            "folder": {"type": "string", "description": "optional: only notes under this folder"},
            "after": {"type": "string", "description": "optional: dated on or after this day, YYYY-MM-DD"},
            "before": {"type": "string", "description": "optional: dated on or before this day, YYYY-MM-DD"}}},
        "apply": None},
}
NAMES = ("search", "read_note", "list_folder", "find_notes")


class _Refused(Exception):
    pass


def searchable(path: str) -> bool:
    """Whether search can look under this folder: a pinned folder in an excluded one (`Skills/`)
    is never a search's default, or every default search would be refused."""
    return path.split("/")[0].casefold() not in _TOP_CF


def _clean(raw) -> str:
    if not isinstance(raw, str):
        raise _Refused("path must be text")
    path = edits._clean_path(raw)
    return path.rstrip("/") if path else ""


def _check(path: str, *, open_path: str | None = None, pinned: tuple[str, ...] = ()) -> PurePosixPath:
    """The same rules as `edits.note_path`, for a note or a folder: inside the vault, no hidden
    or excluded parts. The open note, and a path at or under a `pinned` one, may be in an
    excluded top folder: what the owner points at is fair game (the owner's ruling, 2026-11-13)."""
    if (any(ch in path for ch in "\\:\0") or any(ord(ch) < 32 for ch in path)
            or unicodedata.normalize("NFC", path) != path):
        raise _Refused(f"'{path}' is not a vault path")
    pure = PurePosixPath(path) if path else PurePosixPath(".")
    if pure.is_absolute() or ".." in pure.parts:
        raise _Refused(f"'{path}' is not a vault path; use a path relative to the vault")
    parts = [p.casefold() for p in pure.parts]
    if any(p.startswith(".") or p in _DIRS_CF for p in parts):
        raise _Refused(f"'{path}' is not in the vault's notes")
    if parts and parts[0] in _TOP_CF and path != open_path and not _under(path, pinned):
        raise _Refused(f"'{path}' is not in the vault's notes")
    return pure


def _under(path: str, pinned: tuple[str, ...]) -> bool:
    return any(path == pin or path.startswith(pin + "/") for pin in pinned if pin)


class Reader:
    def __init__(self, con, vault: Path, *, default_folder: str | None = None,
                 open_note: tuple[str, blocks.Note] | None = None, pinned: tuple[str, ...] = ()):
        self.con, self.vault = con, Path(vault)
        self.default_folder = default_folder
        self.open_note = open_note
        self.pinned = tuple(pinned)        # the chat's `@` pins: read_note and list_folder open them
        self.read: list[str] = []
        self.searched: list[str] = []
        self.seen: list[str] = []          # every note read or found, in the order it was looked at
        self.shown: set[str] = set()

    def call(self, name: str, args: dict) -> str:
        try:
            if name not in NAMES:
                raise _Refused(f"there is no tool '{name}'")
            if not isinstance(args, dict):
                raise _Refused("arguments must be an object")
            return getattr(self, "_" + name)(args)
        except _Refused as exc:
            return f"refused: {exc}"
        except (OSError, UnicodeDecodeError) as exc:
            return f"refused: could not read that ({type(exc).__name__})"
        except Exception as exc:       # the embedder, sqlite: nothing escapes into the agent loop
            return f"refused: {name} failed ({type(exc).__name__})"

    # --- search ---------------------------------------------------------------------------

    def _folder(self, raw) -> PurePosixPath:
        """Where a search looks: a folder, or one note (a note's path is its own prefix)."""
        path = _clean(raw)
        pure = _check(path, open_path=self.open_note[0] if self.open_note else None)
        target = self.vault / pure
        found = target.is_dir() or (pure.suffix.lower() == ".md" and target.is_file())
        if path and not (edits._exact(self.vault, pure.as_posix()) and found):
            raise _Refused(f"there is no folder or note '{path}'; list_folder shows what exists")
        return pure

    def _search(self, args: dict) -> str:
        if self.con is None:
            raise _Refused("search is not available")
        query = args.get("query")
        if not isinstance(query, str) or not query.strip():
            raise _Refused("query must be words to look for")
        # No folder is the default one (a pinned folder); "" or "/" is the whole vault, said outright.
        folder = args.get("folder")
        if folder is None:
            folder = self.default_folder
        elif isinstance(folder, str) and folder.strip() in ("", "/"):
            folder = None
        prefix = self._folder(folder).as_posix() if folder else ""
        prefixes = (prefix,) if prefix not in ("", ".") else None
        hits = search_mod.hybrid(self.con, query, k=SEARCH_HITS, prefixes=prefixes)
        out = []
        for hit in hits:
            if edits.note_path(hit.path) is None or hit.path.split("/")[0].casefold() in _TOP_CF:
                continue
            head = f"{hit.path} · {hit.title or PurePosixPath(hit.path).stem}"
            if hit.heading_path:
                head += f" § {hit.heading_path}"
            passage = _passage(hit.text, query, f"{hit.path} {hit.title or ''}")
            out.append(f"{head}\n{passage}")
            if hit.path not in self.searched:
                self.searched.append(hit.path)
            self.seen.append(hit.path)
        return "\n\n".join(out) if out else "no notes matched"

    # --- read_note ------------------------------------------------------------------------

    def _is_open(self, path: str) -> bool:
        return self.open_note is not None and self.open_note[0] == path

    def _read_note(self, args: dict) -> str:
        raw = _clean(args.get("path"))
        pure = _check(raw, open_path=self.open_note[0] if self.open_note else None, pinned=self.pinned)
        path = pure.as_posix()
        if pure.suffix.lower() != ".md":
            raise _Refused(f"'{raw}' is not a note path; give a path ending in .md")
        if not (edits._exact(self.vault, path) and (self.vault / path).is_file()):
            path = self._resolve(path, raw)
        section = args.get("section")
        if section is not None and not isinstance(section, str):
            raise _Refused("section must be text")
        section = (section or "").strip()
        if self._is_open(path):
            body = self._open(section)
        else:
            text = edits._read(self.vault / path)
            # "<section>#2", or "#2" for the whole note: one page of what is too long to read whole.
            paged = _PAGED.fullmatch(section)
            part, page = (paged[1].strip(), int(paged[2])) if paged else (section, 0)
            if part:
                from . import context          # lazy: context imports edits, which lists these tools
                found = context.section_of(text, part)
                if found is None:
                    heads = "\n".join(blocks.headings(text)) or "(none)"
                    raise _Refused(f"'{path}' has no section '{part}'; its headings:\n{heads}")
                text = found
            body = (self._page(path, part, text, page) if page else
                    self._cap(path, part, text, blocks.headings(text) if not part else []))
        if path not in self.read:
            self.read.append(path)
        self.seen.append(path)
        return f"=== {path} ===\n{body}"

    def _resolve(self, path: str, raw: str) -> str:
        """The one note whose path ends with what the model wrote: it drops a top folder
        (`school/…` for `Notes/school/…`, seen live 2026-11-14) or gives a bare file name.
        Several matches are named back; none is the plain refusal."""
        tail = "/" + path.casefold()
        pool = list(self.seen) + ([self.open_note[0]] if self.open_note else [])
        if self.con is not None:
            # LIKE is case-blind for ASCII already; `_like` keeps a `_` in the path literal.
            pool += [row[0] for row in self.con.execute(
                "SELECT path FROM sources WHERE deleted=0 AND path LIKE ? ESCAPE '\\'",
                ("%" + search_mod._like(path),))]
        found = [p for p in dict.fromkeys(pool)
                 if ("/" + p.casefold()).endswith(tail) and (searchable(p) or self._is_open(p) or _under(p, self.pinned))
                 and edits._exact(self.vault, p) and (self.vault / p).is_file()]
        if len(found) == 1:
            return found[0]
        if found:
            raise _Refused(f"several notes end with '{raw}': " + ", ".join(found[:8]) + "; give the full path")
        raise _Refused(f"there is no note '{raw}'; search or list_folder to find it")

    @staticmethod
    def _cap(path: str, part: str, text: str, heads: list[str]) -> str:
        """A note that is not open, or one section of it: whole when it fits, else its headings and
        its first page, with the call for the next. Cut at 40k with only "one section" offered, the
        end of a long section or a heading-less note could never be read."""
        if len(text) <= READ_MAX_CHARS:
            return text
        outline = "\n".join(heads)
        return (f"{outline}\n\n" if outline else "") + Reader._page(path, part, text, 1)

    @staticmethod
    def _page(path: str, part: str, text: str, n: int) -> str:
        pages = _split_pages(text)
        if not 1 <= n <= len(pages):
            raise _Refused(f"that has {len(pages)} page{'s' if len(pages) > 1 else ''}")
        said = f"[page {n} of {len(pages)}]\n{pages[n - 1].rstrip()}" if len(pages) > 1 else pages[0]
        if n < len(pages):
            said += f'\n[Next page: read_note("{path}", "{part}#{n + 1}")'
            said += "; or one section by its heading]" if not part else "]"
        return said

    def _open(self, section: str) -> str:
        """The open note as the editor holds it, with handles; what it renders is `.shown`."""
        path, note = self.open_note
        page = _PAGE.fullmatch(section)
        if page:
            block = next((b for b in note.blocks if b.handle == page[1]), None)
            # A recording's part, or a block too long to read whole (one pasted 60k paragraph):
            # a page at a time, read-only.
            if block is not None and (block.locked or len(block.text) > READ_MAX_CHARS):
                if not block.locked:
                    note.paged.add(block.handle)
                return self._pages(path, block, int(page[2] or 1))
            if page[2]:
                if block is None:
                    raise _Refused(f"the open note has no block {page[1]}")
                raise _Refused(f"{page[1]} is short enough to read whole; read it without a page")
        if section:
            target = section
            if not _HANDLE.fullmatch(section):
                want = blocks.heading_key(section)[1] if section.startswith("#") else \
                    " ".join(section.casefold().split())
                head = next((b for b in note.blocks if b.level and not b.locked
                             and blocks.heading_key(b.text.strip().splitlines()[0])[1] == want), None)
                if head is None:
                    raise _Refused(f"the open note has no section '{section}'; its sections:\n{note.sections()}")
                target = "s" + head.handle[1:]
            try:
                i, j = note.span(target)
            except blocks.ToolError as exc:
                raise _Refused(str(exc)) from exc
            chosen = note.blocks[i:j]
        else:
            chosen = list(note.blocks)
        text = note.render(chosen)
        total = len(chosen)
        if len(text) > READ_MAX_CHARS:
            # Whole blocks only, so what it shows and what it may then change (`.shown`) agree.
            picked = chosen
            text, chosen, reached = note.head(picked, READ_MAX_CHARS, path)
            sections = "" if section else note.sections()
            text = (f"Sections:\n{sections}\n\n" if sections else "") + text
            if reached < total:
                # With no sections map (a section or range asked for, or a note with no headings),
                # "one section" points nowhere: the blocks not shown are named, as a range.
                rest = [b for b in picked[reached:] if b.kind != "blank" and not b.locked]
                if sections or not rest:
                    text += "[… the rest: read_note(path, section) for one section]"
                else:
                    span = f"{rest[0].handle}-{rest[-1].handle}" if len(rest) > 1 else rest[0].handle
                    text += f'[… the rest: read_note("{path}", "{span}")]'
        self.shown |= {b.handle for b in chosen if b.kind != "blank" and not b.locked}
        return text

    @staticmethod
    def _pages(path: str, block: blocks.Block, n: int) -> str:
        """A recording's locked block (a long transcript), or a block too long to read whole,
        read-only, a page of READ_MAX_CHARS at a time, each cut at a line where one is near. It never
        joins `.shown`: no tool may change it."""
        pages = _split_pages(block.text)
        h = block.handle
        if not 1 <= n <= len(pages):
            raise _Refused(f"{h} has {len(pages)} page{'s' if len(pages) > 1 else ''}")
        what = "part of the recording" if block.locked else "too long to show whole"
        said = f"[{'locked ' if block.locked else ''}{h}, page {n} of {len(pages)}: {what}, read-only]\n{pages[n - 1].rstrip()}"
        if n < len(pages):
            said += f'\n[Next page: read_note("{path}", "{h}#{n + 1}")]'
        return said

    # --- list_folder ----------------------------------------------------------------------

    def _list_folder(self, args: dict) -> str:
        raw = _clean(args.get("path"))
        pure = _check(raw, pinned=self.pinned)
        path = "" if pure.as_posix() == "." else pure.as_posix()
        if path and not (edits._exact(self.vault, path) and (self.vault / path).is_dir()):
            raise _Refused(f"there is no folder '{raw}'")
        return listing(self.vault / path, root=not path)


    # --- find_notes -----------------------------------------------------------------------

    def _find_notes(self, args: dict) -> str:
        """Notes by what their frontmatter says, from `sources`: the question a search cannot
        answer ("my meetings with Dana since March"). Dates are inclusive."""
        if self.con is None:
            raise _Refused("find_notes is not available")
        want = {}
        for key in ("type", "person", "topic", "folder", "after", "before"):
            value = args.get(key)
            if value is not None and not isinstance(value, str):
                raise _Refused(f"{key} must be text")
            want[key] = (value or "").strip()
        for key in ("after", "before"):
            if want[key]:
                try:
                    if len(want[key]) != 10:
                        raise ValueError
                    date.fromisoformat(want[key])
                except ValueError:
                    raise _Refused(f"{key} must be a date like 2026-03-02") from None
        prefix = ""
        if want["folder"].strip("/"):
            pure = _check(_clean(want["folder"]))
            prefix = pure.as_posix()
            if not (edits._exact(self.vault, prefix) and (self.vault / prefix).is_dir()):
                raise _Refused(f"there is no folder '{want['folder']}'; list_folder shows what exists")
            prefix += "/"

        def holds(stored: str | None, part: str) -> bool:
            part = part.casefold()
            return any(part in str(item).casefold() for item in json.loads(stored or "[]"))

        found, types = [], set()
        for row in self.con.execute(
                "SELECT path, title, type, authored_at, people, topics FROM sources WHERE deleted = 0"):
            path = row["path"]
            if not searchable(path) or edits.note_path(path) is None or not path.startswith(prefix):
                continue
            kind, day = (row["type"] or "").strip(), str(row["authored_at"] or "")[:10]
            if kind:
                types.add(kind)
            if want["type"] and kind.casefold() != want["type"].casefold():
                continue
            if want["person"] and not holds(row["people"], want["person"]):
                continue
            if want["topic"] and not holds(row["topics"], want["topic"]):
                continue
            if (want["after"] and not day >= want["after"]) or (want["before"] and not "" < day <= want["before"]):
                continue
            title = row["title"] or PurePosixPath(path).stem
            found.append((day, path, f"{day or 'undated'} · {kind or 'untyped'} · {title} — {path}"))
        if not found:
            known = {t.casefold() for t in types}
            if want["type"] and want["type"].casefold() not in known and types:
                return "no notes match; the types notes have: " + ", ".join(sorted(types))
            return "no notes match"
        # Newest first, undated last; the path settles a tie so the list is the same every time.
        found.sort(key=lambda item: item[1])
        found.sort(key=lambda item: item[0], reverse=True)
        shown = found[:FIND_MAX]
        self.seen.extend(path for _, path, _ in shown)
        more = len(found) - len(shown)
        return "\n".join([line for _, _, line in shown] + ([f"({more} more; narrow it)"] if more else []))


def _split_pages(text: str) -> list[str]:
    """Pages of READ_MAX_CHARS, each cut at a line where one is near."""
    pages, rest = [], text
    while len(rest) > READ_MAX_CHARS:
        cut = rest.rfind("\n", 0, READ_MAX_CHARS) + 1
        if cut <= READ_MAX_CHARS // 2:
            cut = READ_MAX_CHARS
        pages.append(rest[:cut])
        rest = rest[cut:]
    pages.append(rest)
    return pages


def _passage(text: str, query: str, named: str) -> str:
    """What a search shows of a hit: the PASSAGE_CHARS of it where the query's words are, as grep
    shows the matching line, not the section's head (live 2026-11-14 the figures asked about sat
    1,300 characters in). Words the hit's path or title already name don't steer the window."""
    flat = " ".join(text.split())
    if len(flat) <= PASSAGE_CHARS:
        return flat
    skip = {w.casefold() for w in _WORD.findall(named)}
    terms = {w.casefold() for w in _WORD.findall(query) if len(w) >= 3} - skip

    def matches(word: str) -> set[str]:
        word = word.casefold()
        return {t for t in terms if word.startswith(t) or (len(word) >= 4 and t.startswith(word))}

    hits = [(m.start(), matches(m.group())) for m in _WORD.finditer(flat)]
    hits = [(at, found) for at, found in hits if found]
    start, best = 0, 0
    for at, _ in hits:
        begin = max(0, at - PASSAGE_CHARS // 5)
        covered = set().union(*(f for a, f in hits if begin <= a < begin + PASSAGE_CHARS))
        if len(covered) > best:
            start, best = begin, len(covered)
    if start:
        start = min(flat.find(" ", start) + 1 or start, start + 40)   # begin on a word
    start = min(start, len(flat) - PASSAGE_CHARS)
    window = flat[start:start + PASSAGE_CHARS]
    return ("… " if start else "") + window + (" …" if start + PASSAGE_CHARS < len(flat) else "")


def listing(folder: Path, *, root: bool) -> str:
    """A folder one level deep: its folders, then its notes, without hidden ones, and at the
    vault's `root` without the excluded ones. A pinned folder is listed here too, whatever it is."""
    folders, notes = [], []
    for entry in os.scandir(folder):
        low = entry.name.casefold()
        if entry.name.startswith(".") or low in _DIRS_CF or (root and low in _TOP_CF):
            continue
        if entry.is_dir():
            folders.append(entry.name + "/")
        elif entry.name.lower().endswith(".md"):
            notes.append(entry.name)
    lines = sorted(folders) + sorted(notes)
    if not lines:
        return "(empty)"
    more = len(lines) - LIST_MAX
    out = lines[:LIST_MAX]
    if more > 0:
        out.append(f"[… {more} more]")
    return "\n".join(out)
