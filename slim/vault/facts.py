"""A recording's facts as they sit in the note: the line format and the quote check.

The recorder checks each fact at capture and ingest checks again from the note's text, so
both must agree on one format and one check. Stdlib only: `index` and `capture` both import
this, and neither may import the other.

A fact is one list line under a `### <Section>` heading inside the derived fence. The words
it rests on ride at the end of the line as `<!--q … -->`, where Markdown shows nothing.
"""

import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache

SECTIONS = ("People", "Numbers", "Asked", "I owe", "They owe", "Owed", "Decisions",
            "Open questions", "Outline", "Terms", "Other")

# The free section: never checked, never indexed.
UNCHECKED = "Other"

# A quote that is not found word for word still confirms when one place in the source holds
# this share of its words in order: the transcriber and the model both drop and swap words.
NEAR_RATIO = 0.8
# Under this many words a near match is an accident ("in january"), so only exact confirms.
NEAR_MIN_WORDS = 4

# What the model writes as the quote of a fact it read from an attached image.
SCREENSHOT = "screenshot"

HEADING = "## Facts"
_FENCE = re.compile(r"<!-- slim:summary[^\n]*\n(.*?)<!-- /slim:summary -->", re.S)
_QUOTE = re.compile(r"\s*<!--q(.*?)-->\s*$")
_MARKS = {"unconfirmed": " *(unconfirmed)*", "screenshot": " *(from screenshot)*"}
_TASK = re.compile(r"^\[[ xX]\]\s+")


@dataclass
class Fact:
    section: str
    text: str
    quote: str


def normalize(text: str) -> list[str]:
    """The words of `text` as the check compares them: case and punctuation gone."""
    return re.sub(r"[\W_]+", " ", text.casefold()).split()


@lru_cache(maxsize=16)
def _words(text: str) -> tuple[str, ...]:
    return tuple(normalize(text))


def _run(needle: tuple[str, ...], hay: tuple[str, ...]) -> bool:
    """`needle` as a contiguous run of `hay`."""
    return f" {' '.join(needle)} " in f" {' '.join(hay)} "


def _near(quote: tuple[str, ...], source: tuple[str, ...]) -> bool:
    """One window of the source holds NEAR_RATIO of the quote's words in order. Windows are
    three quotes long and step by one, so any place up to two quotes long sits whole in one."""
    n = len(quote)
    need = NEAR_RATIO * n
    wanted = set(quote)
    for start in range(0, max(len(source) - n, 0) + 1, n):
        window = source[start:start + 3 * n]
        # Cheap first: most windows share almost no word with the quote.
        if sum(w in wanted for w in window) < need:
            continue
        blocks = SequenceMatcher(None, quote, window, autojunk=False).get_matching_blocks()
        if sum(b.size for b in blocks) >= need:
            return True
    return False


def status(quote: str, sources: list[str]) -> str:
    """`confirmed`, `near`, `screenshot` or `unconfirmed`: whether the words a fact claims to
    rest on are in any source (the transcript, the owner's typed notes)."""
    words = tuple(normalize(quote))
    if not words:
        return "unconfirmed"
    if words == (SCREENSHOT,):
        return "screenshot"
    texts = [_words(s) for s in sources if s]
    if any(_run(words, t) for t in texts):
        return "confirmed"
    if len(words) >= NEAR_MIN_WORDS and any(_near(words, t) for t in texts):
        return "near"
    return "unconfirmed"


def _flat(text: str) -> str:
    return " ".join(str(text).split())


def line(text: str, quote: str, state: str) -> str:
    """One fact as a list line, without its leading `- `. Runs of `-` and `>` leave the quote,
    so a transcript that says `-->` cannot close the comment early; the check ignores
    punctuation, so the quote still confirms."""
    out = _flat(text).replace("<!--", "").replace("-->", "") + _MARKS.get(state, "")
    quote = SCREENSHOT if state == "screenshot" else _flat(re.sub(r"[->]+", " ", quote))
    return f"{out} <!--q {quote} -->" if quote else out


def parse(facts_md: str) -> list[Fact]:
    """The facts in a facts section. A line under a heading that is not ours is the owner's
    and is skipped; a line with no quote comment has an empty quote."""
    out, section_name = [], None
    for raw in facts_md.splitlines():
        stripped = raw.strip()
        if stripped.startswith("#"):
            name = stripped.lstrip("#").strip()
            section_name = name if stripped.startswith("### ") and name in SECTIONS else None
            continue
        if section_name is None or not stripped.startswith("- "):
            continue
        body, quote = stripped[2:], ""
        found = _QUOTE.search(body)
        if found:
            body, quote = body[:found.start()], _flat(found.group(1))
        for mark in _MARKS.values():
            body = body.replace(mark, "")
        body = _TASK.sub("", body.strip()).strip()
        if body:
            out.append(Fact(section_name, body, quote))
    return out


def section(note_text: str) -> str:
    """The markdown under `## Facts` in a note's derived fence; "" when the note has no fence
    or the fence holds a summary from before facts."""
    found = _FENCE.search(note_text)
    if not found:
        return ""
    body = found.group(1).strip()
    if body.split("\n", 1)[0].strip() != HEADING:
        return ""
    return body[len(HEADING):].strip()


def plain(facts_md: str) -> str:
    """A facts section as a reader sees it: the quote comments gone, the marks kept."""
    return "\n".join(_QUOTE.sub("", ln) if "<!--q" in ln else ln
                     for ln in facts_md.splitlines())


def indexable(note_text: str, sources: list[str]) -> str:
    """What the index may hold of a note's facts: the ones whose words code found in a source,
    and the ones read from a screenshot. One per line, `<Section>: <text>`."""
    return "\n".join(
        f"{f.section}: {f.text}" for f in parse(section(note_text))
        if f.section != UNCHECKED and status(f.quote, sources) != "unconfirmed")
