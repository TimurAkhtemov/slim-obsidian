"""A transcript laid out in paragraphs that each open with the time they start at, so a long
recording reads in blocks and a moment in it can be found again. Code cuts the paragraphs from
the transcriber's word times; no model.

A paragraph is `[m:ss] text`, or `[m:ss] **Me:** text` where a speaker's turn begins; the
paragraphs after it in the same turn carry no name. Paragraphs are separated by a blank line."""

import re

# A paragraph closes at the first sentence end once it has run this long.
PARAGRAPH_SECONDS = 30.0
_SENTENCE_END = (".", "?", "!")
# A paragraph's opening time: `[1:05]`, or `[1:02:05]` past the hour.
STAMP = re.compile(r"^\[(?:(\d+):)?(\d{1,2}):(\d{2})\] ", re.M)


def stamp(seconds: float) -> str:
    h, rest = divmod(int(seconds), 3600)
    m, s = divmod(rest, 60)
    return f"[{h}:{m:02d}:{s:02d}]" if h else f"[{m}:{s:02d}]"


def _split(tokens) -> list[list]:
    """Tokens in paragraphs. A sentence ends at a piece ending in . ? or ! that the next piece
    does not continue: a piece without a leading space is the same word ("3" "." "14")."""
    paras: list[list] = [[]]
    for t, nxt in zip(tokens, tokens[1:]):
        paras[-1].append(t)
        if (t.text.rstrip().endswith(_SENTENCE_END) and nxt.text[:1].isspace()
                and t.end - paras[-1][0].start >= PARAGRAPH_SECONDS):
            paras.append([])
    paras[-1] += tokens[-1:]
    return [p for p in paras if p]


def lay_out(runs) -> str:
    """`[(speaker or None, tokens), ...]`, one entry per turn -> the transcript's Markdown."""
    out: list[str] = []
    for who, tokens in runs:
        named = False
        for para in _split(list(tokens)):
            text = "".join(t.text for t in para).strip()
            if not text:
                continue
            label = f"**{who}:** " if who and not named else ""
            named = named or bool(who)
            out.append(f"{stamp(para[0].start)} {label}{text}")
    return "\n\n".join(out)


def _seconds(m: re.Match) -> int:
    return int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))


def shift(text: str, seconds: float) -> str:
    """Every paragraph's time moved on by `seconds`: a later segment's clock starts at zero."""
    return STAMP.sub(lambda m: f"{stamp(_seconds(m) + seconds)} ", text)


def name(text: str, who: str) -> str:
    """The whole text as one turn of `who`: the name goes after the first paragraph's time."""
    m = STAMP.match(text)
    return f"{m.group(0)}**{who}:** {text[m.end():]}" if m else f"**{who}:** {text}"


def unstamp(text: str) -> tuple[list[str], str]:
    """Each paragraph's time ("" where it has none) and the text without them, for a reader that
    must not take a time for words: the masker binds a value to the question before it."""
    parts = text.split("\n\n")
    stamps = [(STAMP.match(p) or [""])[0] for p in parts]
    return stamps, "\n\n".join(p[len(s):] for p, s in zip(parts, stamps))


def restamp(text: str, stamps: list[str]) -> str:
    """`unstamp` undone. Text whose paragraphs no longer line up with the times keeps none."""
    parts = text.split("\n\n")
    if len(parts) != len(stamps):
        return text
    return "\n\n".join(s + p for s, p in zip(stamps, parts))
