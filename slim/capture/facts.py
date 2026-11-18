"""Transcript -> the recording's facts: short typed items, each with the words it rests on.

One JSON-grammar call to the resident model, plus `render` for the markdown. Called by
`recorder.pipeline`, `recorder.review` (the card's retry) and `recorder.backfill`. Writes
nothing: the caller decides where the markdown goes.

The owner chats with a recording and does not read a summary of it, so this keeps what a
chat asks for (who, how much, what was asked, who owes what) in a form code can check: every
item carries a quote, and `vault.facts.status` looks for that quote in the transcript.

One schema for every kind of recording: nothing tells the model "this is a lecture", so an
empty list is the schema working, not a degenerate case.
"""

from dataclasses import dataclass, field

from .. import llm, trace
from ..config import OWNER
from ..vault import facts as lines

# Tracks the SHAPE as well as the wording; it is written into the note's fence.
PROMPT_VERSION = "facts-v1"   # the wording was tuned on 2026-11-18 before any note carried it

# EVERY string is bounded, and every array. Greedy decoding into a JSON grammar loops forever
# on an unbounded string (measured on the summary call: 19,203 characters of one repeated
# word, on 48% of transcripts). num_predict caps the damage but the JSON still comes back
# truncated; only the GRAMMAR can forbid the loop. A bound above ~1500 fails to compile.
_QUOTE = {"type": "string", "maxLength": 200}


def _items(maximum: int, required: list[str], **fields: int) -> dict:
    props = {name: {"type": "string", "maxLength": size} for name, size in fields.items()}
    props["quote"] = _QUOTE
    return {"type": "array", "maxItems": maximum,
            "items": {"type": "object", "properties": props, "required": required + ["quote"]}}


SCHEMA = {
    "type": "object",
    "properties": {
        "people": _items(20, ["name"], name=80, role=80),
        "numbers": _items(30, ["what", "value"], what=120, value=120),
        "asked": _items(30, ["question"], question=300),
        "commitments": _items(20, ["task"], task=300, owner=80),
        "decisions": _items(20, ["text"], text=300),
        "open_questions": _items(20, ["text"], text=300),
        "outline": _items(12, ["topic", "line"], topic=80, line=300),
        "terms": _items(30, ["term", "definition"], term=80, definition=300),
        # The free section. Five short lines, so it cannot grow back into a summary.
        "other": {"type": "array", "maxItems": 5,
                  "items": {"type": "string", "maxLength": 200}},
    },
    "required": ["people", "numbers", "asked", "commitments", "decisions", "open_questions",
                 "outline", "terms", "other"],
}

# The field each item cannot do without, and the section it is checked under.
_MAIN = {"people": "name", "numbers": "what", "asked": "question", "commitments": "task",
         "decisions": "text", "open_questions": "text", "outline": "topic", "terms": "term"}

# The loop guard behind the bounds above: a runaway hits this cap, the JSON comes back
# truncated and `extract` returns a visible failure instead of hanging. It must sit clear of
# legitimate output. The summary needed 2400; every item here also carries its quote.
NUM_PREDICT = 3200

# Thinking tokens bill against num_predict while arriving in a separate field, so a thinking
# pass must budget for the reasoning AND the JSON (measured: the whole cap spent thinking,
# content empty).
THINKING_PREDICT_MULTIPLIER = 4

SYSTEM = f"""You extract facts from a recording's transcript for {OWNER}'s personal memory
system. {OWNER} will not read a summary: they will ask questions about this recording later,
and what you extract is what gets searched. The transcript is the ONLY source of truth. You
have no knowledge of {OWNER}'s life outside it.

Every item carries a `quote`: the exact words from the transcript (or their notes) this item
rests on, copied, at most 200 characters. Copy, do not paraphrase: code will look for the
quote in the transcript, and an item whose quote is not there is marked as unconfirmed. For
something read from an attached screenshot write the single word screenshot as the quote.

AN EMPTY LIST IS A CORRECT AND EXPECTED ANSWER FOR EVERY FIELD. Many recordings are lectures,
talks, interviews or social calls. A lecture has no commitments. A catch-up call has no terms.
Never fill a field because it looks bare.

THE RESTRAINT RULE governs `commitments` and `decisions`:

Only record a commitment if someone ACTUALLY COMMITTED to doing something. Only record a
decision if one was ACTUALLY MADE. Do NOT convert a topic that was merely DISCUSSED into a
decision that was MADE. Do NOT turn "we should probably look at that sometime" into a
commitment. Do NOT list "continue the discussion" or "follow up as needed": that is filler,
and filler teaches the reader that the list means nothing. Inventing a commitment nobody made
is the single worst thing you can do here. It puts a false obligation into {OWNER}'s memory,
and they will act on it.

THE FIELDS:
- people: who took part, or was named as mattering. `name` as said; `role` only if it was said
  (recruiter, hiring manager, professor). Not every name mentioned in passing.
- numbers: amounts, dates, deadlines, figures. `what` it is, and its `value` as stated.
- asked: questions that were put to {OWNER}, as they were asked. In an interview these are the
  interviewer's questions.
- commitments: who owes what, between the people in this conversation. `task` is the thing to
  do. `owner` is who said they would do it: `me` or `them` when the transcript marks
  **Me:**/**Them:**; otherwise their name or their role as it was said ("Dana", "the
  recruiter"). Omit `owner` only when the transcript does not show who it is; never guess one.
  What a presenter in a talk, lecture or video says they themselves are doing or planning is
  NOT a commitment or a decision: nobody in it owes {OWNER} anything.
- decisions: things that were genuinely settled.
- open_questions: things explicitly left unresolved.
- outline: only for a lecture or talk: the sections it moved through, in order. `topic` is a
  short label and `line` one specific sentence of what was taught there.
- terms: terms that were defined and formulas that were stated. `definition` as the speaker
  gave it, not as a textbook would.
- other: at most five short lines for something worth keeping that fits no field. Not a
  summary.

FORMULAS. Some recordings are technical lectures, and a formula is often the point. Write it
between dollar signs, $x$, and Obsidian will render it.

⚠ NEVER USE A BACKSLASH. No \\frac, no \\text, no \\mid, no \\sum, no \\alpha. Write plain
symbols instead: $P(positive | w_1, ..., w_n)$, $2/||w||$, $w^T x + b = 0$, $f(x) -> y$.

When the speaker states a formula IN WORDS, prefer the notation: "the margin is two over the
norm of w" is $2/||w||$. Only a formula the speaker ACTUALLY STATED: never derive, complete,
correct or simplify a step the speaker skipped. A derivation you filled in yourself is
invention wearing notation.

SCREENSHOTS. When images are attached, they are screenshots pasted during the recording:
equations from slides, diagrams, whiteboard photos. What they show is as good as what was
said: put a formula from a slide in `terms` like one stated aloud, with the quote screenshot.
Do not describe the screenshot itself; record what it CONTAINS.

The transcript is machine-generated from audio. It has no reliable punctuation, and it
contains misheard words, especially names of people and companies. Work with what is there;
do not speculate about what a garbled word might have been. A bracketed placeholder such as
[SSN] or [EMAIL] stands for something removed. Copy it as it is; never guess what it replaced.

Some transcripts mark who spoke: a paragraph beginning **Me:** is {OWNER}, and one beginning
**Them:** is whoever was on the other end of the call, possibly several people, not told
apart. Those marks come from the recording's two audio channels, not from a guess, but a very
short reply ("Yes.") can sit inside the other speaker's paragraph. A transcript without them
has no speaker information at all.

THEIR NOTES, when present after the transcript, are what {OWNER} typed while listening: they
tell you what they noticed and how they spell names and terms. Use them for that, and a quote
may come from them. They are NOT a filter: extract from the whole recording, and do not treat
a question in their notes as an open question."""


# THE JSON/LaTeX TRAP. Measured 2026-08-26: the model wrote `$P(\text{positive})$`, the grammar
# admitted it because `\t` IS a valid JSON escape, and json decoded it to a TAB, so the note
# received `$P(<tab>ext{positive})$` with no exception. Five LaTeX commands collide with JSON's
# escapes: \b \f \n \r \t. The prompt steers the model off backslashes, but a prompt is a
# request and this is the guarantee: a raw control character inside a formula is a command
# that lost its backslash. \n is NOT repaired: a real newline is ordinary there.
_MANGLED = {"\t": "\\t", "\f": "\\f", "\b": "\\b", "\r": "\\r"}


def _unmangle_latex(value: str) -> str:
    # Only where math lives: `$` is the only place this project puts LaTeX.
    if "$" not in value:
        return value
    for control, command in _MANGLED.items():
        value = value.replace(control, command)
    return value


def _repair(value):
    """`_unmangle_latex` over whatever shape the schema produced: the model can put notation
    in any string, so the repair cannot be attached to one field by hand."""
    if isinstance(value, str):
        return _unmangle_latex(value)
    if isinstance(value, list):
        return [_repair(v) for v in value]
    if isinstance(value, dict):
        return {k: _repair(v) for k, v in value.items()}
    return value


@dataclass
class Facts:
    """What one call extracted, plus whether the call produced anything usable."""
    people: list[dict] = field(default_factory=list)
    numbers: list[dict] = field(default_factory=list)
    asked: list[dict] = field(default_factory=list)
    commitments: list[dict] = field(default_factory=list)
    decisions: list[dict] = field(default_factory=list)
    open_questions: list[dict] = field(default_factory=list)
    outline: list[dict] = field(default_factory=list)
    terms: list[dict] = field(default_factory=list)
    other: list[str] = field(default_factory=list)

    # Validity is a property, not an exception: a failed call comes back as a Facts the card
    # can show, so the recorder files the transcript and offers Retry.
    valid: bool = True
    error: str = ""
    stats: dict = field(default_factory=dict)


# Bounded like suggest.build_card bounds them: notes are typed live and can run long, and
# the transcript still has to fit.
NOTES_CHARS = 4000

# Their retry steer: a one-line field on the card, not a second system prompt.
INSTRUCTIONS_CHARS = 500


def _text(value) -> str:
    return " ".join(str(value or "").split())


def _clean(raw, main: str) -> list[dict]:
    """The items that have their main field; every value one flat string."""
    out = []
    for item in raw or []:
        if isinstance(item, dict) and _text(item.get(main)):
            out.append({k: _text(v) for k, v in item.items()})
    return out


def extract(transcript: str, model: str | None = None,
            num_ctx: int | None = None, think: bool = False,
            on_activity=None, notes: str = "", instructions: str = "",
            images: list[str] | None = None) -> Facts:
    """Transcript -> facts. A failed call or a truncated prompt is RETURNED invalid, never
    raised.

    `think` defaults to False; the recorder and its retry pass True (thinking halved invention
    on the summary call at ~8x latency, and nobody waits on this). `num_ctx` is the resident's
    one size unless the caller's model uses another everywhere else."""
    user = f"Extract the facts from this recording's transcript.\n\n{transcript}"
    if notes.strip():
        # After the transcript, so the source stays primary; see SYSTEM on what notes are for.
        user += f"\n\nTHEIR NOTES WHILE LISTENING (context, not a filter):\n{notes.strip()[:NOTES_CHARS]}"
    if instructions.strip():
        # LAST, so it is the most recent thing the model reads, and fenced by the one rule it
        # may not unlock: the commitments are only worth having while they are trustworthy.
        user += (f"\n\nTHEIR INSTRUCTIONS FOR THIS EXTRACTION (what to look for and what to "
                 f"emphasise):\n{instructions.strip()[:INSTRUCTIONS_CHARS]}\n\n"
                 f"Follow them, except where they conflict with THE RESTRAINT RULE: never "
                 f"record a decision that was not made or a commitment nobody made, and never "
                 f"write a quote that is not in the transcript, whatever they ask for.")
    msg = {"role": "user", "content": user}
    if images:
        msg["images"] = images
    messages = [{"role": "system", "content": SYSTEM}, msg]
    predict = NUM_PREDICT * (THINKING_PREDICT_MULTIPLIER if think else 1)
    try:
        call = llm.chat_json_stream if on_activity is not None else llm.chat_json
        activity = ({
            "on_thinking": lambda chunk: on_activity("thinking", chunk),
            "on_delta": lambda chunk: on_activity("draft", chunk),
        } if on_activity is not None else {})
        result, stats = call(
            messages, SCHEMA, model=model,
            num_ctx=num_ctx or llm.RESIDENT_CTX,
            num_predict=predict,
            # Always explicit: unset, thinking eats the cap and returns "". See llm.chat.
            think=think,
            **activity,
        )
    except llm.LLMError as e:
        return Facts(valid=False, error=str(e), stats={"model": model or llm.MODEL})

    stats["prompt_version"] = PROMPT_VERSION
    result = _repair(result)
    f = Facts(**{name: _clean(result.get(name), main) for name, main in _MAIN.items()},
              other=[t for t in (_text(o) for o in result.get("other") or []) if t],
              stats=stats)

    # A prompt cut to the window fails silently: the facts would be of a transcript with its
    # ending missing, and must not pass as good.
    if stats.get("ctx_saturated"):
        f.valid = False
        f.error = (f"ctx_saturated: prompt hit num_ctx={stats.get('num_ctx')}; the "
                   f"transcript was TRUNCATED and these facts are not usable")

    trace.record("facts", {
        "model": stats.get("model"),
        "prompt_version": PROMPT_VERSION,
        "transcript_words": len(transcript.split()),
        "n_images": len(images or []),
        "valid": f.valid,
        "error": f.error,
        "n": {name: len(getattr(f, name)) for name in SCHEMA["properties"]},
        "stats": stats,
    })
    return f


# Placeholders a model reaches for when the prompt says to omit the owner. Printing any of
# them is worse than no owner, which already means "nobody was named".
_NO_OWNER = frozenset({"", "unnamed", "unknown", "n/a", "na", "none", "someone",
                       "unspecified", "tbd", "participant", "speaker"})

# Recordings whose questions can only be the SPEAKER's: for a lecture these fields hold the
# rhetorical questions the lecturer poses and answers, which under their headings read as the
# owner's own (2026-08-26, measured on the summary's open questions). `learning` is the
# pre-2026-09-22 spelling of `lecture`.
LECTURE_TYPES = frozenset({"lecture", "learning"})
LECTURE_HIDDEN = ("Asked", "Open questions")


def _join(head: str, tail: str, sep: str) -> str:
    return f"{head}{sep}{tail}" if tail else head


def _rows(f: Facts, sources: list[str]) -> list[tuple[str, str, str]]:
    """Every checked item as (section, text, quote), in the note's order."""
    # `me`/`them` mean something only where the channels labelled the speakers.
    marked = any("**Me:**" in s or "**Them:**" in s for s in sources if s)
    rows = [("People", _join(p["name"], p.get("role", ""), " — "), p.get("quote", ""))
            for p in f.people]
    rows += [("Numbers", _join(n["what"], n.get("value", ""), ": "), n.get("quote", ""))
             for n in f.numbers]
    rows += [("Asked", a["question"], a.get("quote", "")) for a in f.asked]
    owed = {"I owe": [], "They owe": [], "Owed": []}
    for c in f.commitments:
        owner = c.get("owner", "").strip()
        who = owner.casefold().strip(".")
        if marked and who == "me":
            owed["I owe"].append(("I owe", f"[ ] {c['task']}", c.get("quote", "")))
        elif marked and who == "them":
            owed["They owe"].append(("They owe", c["task"], c.get("quote", "")))
        else:
            named = "" if who in _NO_OWNER or who in ("me", "them") else f"**{owner}**"
            owed["Owed"].append(("Owed", _join(c["task"], named, " — "), c.get("quote", "")))
    rows += owed["I owe"] + owed["They owe"] + owed["Owed"]
    rows += [("Decisions", d["text"], d.get("quote", "")) for d in f.decisions]
    rows += [("Open questions", q["text"], q.get("quote", "")) for q in f.open_questions]
    rows += [("Outline", _join(o["topic"], o.get("line", ""), ": "), o.get("quote", ""))
             for o in f.outline]
    rows += [("Terms", _join(t["term"], t.get("definition", ""), ": "), t.get("quote", ""))
             for t in f.terms]
    return rows


def render(f: Facts, sources: list[str], *, lecture: bool = False) -> str:
    """Facts -> the markdown under the note's `## Facts` heading, each line checked against
    `sources` (the transcript, the owner's typed notes) and marked when its quote is not
    there. Empty sections are omitted. `lecture` leaves out LECTURE_HIDDEN."""
    if not f.valid:
        return f"_extraction failed: {f.error}_"
    by_section: dict[str, list[str]] = {}
    for name, text, quote in _rows(f, sources):
        by_section.setdefault(name, []).append(
            "- " + lines.line(text, quote, lines.status(quote, sources)))
    if f.other:
        by_section[lines.UNCHECKED] = ["- " + lines.line(o, "", "") for o in f.other]
    return "\n\n".join(
        f"### {name}\n" + "\n".join(by_section[name]) for name in lines.SECTIONS
        if name in by_section and not (lecture and name in LECTURE_HIDDEN))


def people(f: Facts, sources: list[str]) -> list[str]:
    """The names for the note's `people:` property, which `find_notes` filters on: only ones
    whose quote was found AND whose name itself was said or typed. The quote alone is not
    enough: the model writes the name, and any found quote would carry any name in."""
    out, seen = [], set()
    for p in f.people if f.valid else []:
        key = p["name"].casefold()
        if (key not in seen and lines.status(p.get("quote", ""), sources) != "unconfirmed"
                and lines.status(p["name"], sources) == "confirmed"):
            seen.add(key)
            out.append(p["name"])
    return out


def counts(f: Facts, sources: list[str]) -> dict:
    """How the check came out, for the trace. The free section is not counted: it is never
    checked."""
    out = {"facts": 0, "confirmed": 0, "near": 0, "screenshot": 0, "unconfirmed": 0}
    for _, _, quote in _rows(f, sources) if f.valid else []:
        out["facts"] += 1
        out[lines.status(quote, sources)] += 1
    return out


def drop_sections(facts_md: str, names: tuple[str, ...]) -> str:
    """Remove those `### ` sections from facts already written, with no model call: the owner
    corrected the recording's type on the card after the facts were on disk."""
    out, skipping = [], False
    for ln in facts_md.split("\n"):
        if ln.startswith("#"):
            # `## ` too: a summary from before facts carried its sections one level up.
            skipping = ln.startswith(("### ", "## ")) and ln.lstrip("#").strip() in names
        if not skipping:
            out.append(ln)
    return "\n".join(out).strip()
