"""The note a recording gets: Markdown written by one plain model call, in the model's own
shape. No schema and no template; code only refuses a reply that must not be filed.
See docs/superpowers/specs/2026-12-01-recording-notes-design.md."""

import re
from dataclasses import dataclass, field

from .. import llm, trace
from ..config import OWNER

PROMPT_VERSION = "notes-v2"

# Thinking and the notes share this cap; a cut reply is refused, never filed.
NUM_PREDICT = 16384
# A bound on runaway input, not a budget: an overlong prompt is refused as ctx_saturated.
NOTES_CHARS = 40000
INSTRUCTIONS_CHARS = 500

# Code knows whether the transcript marks who spoke; a prompt rule alone did not stop the model
# attributing statements on an unmarked one.
_MARKED = re.compile(r"^(?:\[[\d:]+\] )?\*\*(Me|Them):\*\*", re.M)
# Mirrors index/chunk.py SUMMARY_OPEN / SUMMARY_CLOSE: capture may not import index.
_FENCE = re.compile(r"^<!-- /?slim:summary[^\n]*-->[ \t]*$", re.M)

SYSTEM = f"""You write {OWNER}'s notes on a recording, for them to study from or remember it by later.

The recording is the ground truth: the transcript, {OWNER}'s own typed notes, and any screenshots.
Write in your own words, in whatever shape and length this recording deserves: a few lines for a
short call, more for a dense lecture or a long interview. Never pad, and never copy the transcript
back.

Use your understanding to explain and connect the ideas: notes on a lecture should leave {OWNER}
understanding the material, even where the lecture read off its slides or skipped a step. Where
you go beyond what was said, set it apart on its own line beginning *Added:*. Whatever you add is
about something in the recording: no general commentary, background or advice.

In a conversation, keep what {OWNER} will want later: what they learned, what they were asked and
how they answered, any feedback, and what happens next. A next step goes in only if someone said
they would do it: say who when the transcript shows it, and keep a "might" a "might". Never invent
a decision, a commitment, a result, or who said what.

Keep clear what {OWNER} said and what the others said, as far as the transcript shows it; the
line before the transcript says whether it marks who spoke. Where the notes mention {OWNER}, call
them "you". Notes on a lecture or talk are about its ideas, not about {OWNER} hearing them.

The transcript is machine-made and mishears names and terms. Prefer the spellings in {OWNER}'s
typed notes. Correct a misheard name, term or acronym only when you are sure what was meant, and
never guess what an acronym stands for. Copy bracketed placeholders such as [SSN] exactly as they
are.

Format the notes so they read at a glance. When they run long enough to need it, split them
into parts under short ### headings that say what each part holds. A part that draws the
recording together, such as "Key takeaways", is welcome where it adds something the parts above
don't; what to avoid is a fixed set of sections that every note gets. Use bullets or numbered
steps for lists, sequences and comparisons, **bold** a key term where it is first explained, and
use a table where several things are compared on the same points. Notes of a few lines, as on a
short call, are plain lines: no heading and no bold label in front of each line.

Reply with Markdown only, using $...$ and $$...$$ for math. Do not open with a title or a heading
that repeats the recording's name."""


@dataclass
class Notes:
    valid: bool
    markdown: str = ""
    error: str = ""
    stats: dict = field(default_factory=dict)


def write(transcript: str, *, notes: str = "", images: list[str] | None = None,
          instructions: str = "", type_tag: str | None = None, model: str | None = None,
          num_ctx: int | None = None, on_activity=None) -> Notes:
    """Transcript -> notes. A failed call, a cut reply or a cut prompt is RETURNED invalid,
    never raised."""
    user = "Write the notes for this recording's transcript."
    if _MARKED.search(transcript):
        user += (f"\n\nWho spoke is marked: **Me:** opens what {OWNER} said and **Them:** what whoever "
                 f"was on the other end said, possibly several people; a paragraph with neither "
                 f"continues the one before it.")
    else:
        user += ("\n\nWho spoke is NOT marked in this transcript, so nothing in it tells you who said "
                 "what. Write what was said, asked and proposed without saying who: never \"you\" and "
                 "no speaker, except a person who names themselves. Keep each next step exactly as "
                 "tentative as it was said.")
    if type_tag:
        user += f"\n\n{OWNER} filed it as: {type_tag} (context, not a template)."
    user += f"\n\n{transcript}"
    if notes.strip():
        user += f"\n\nTHEIR NOTES WHILE LISTENING (context, not a filter):\n{notes.strip()[:NOTES_CHARS]}"
    if instructions.strip():
        # Last, the most recent thing the model reads.
        user += f"\n\nTHEIR INSTRUCTIONS FOR THESE NOTES:\n{instructions.strip()[:INSTRUCTIONS_CHARS]}"
    msg = {"role": "user", "content": user}
    if images:
        msg["images"] = images
    messages = [{"role": "system", "content": SYSTEM}, msg]
    activity = ({"on_thinking": lambda chunk: on_activity("thinking", chunk),
                 "on_delta": lambda chunk: on_activity("draft", chunk)}
                if on_activity is not None else {})
    try:
        content, stats = llm.chat_stream(
            messages, model=model, num_ctx=num_ctx or llm.RESIDENT_CTX, num_predict=NUM_PREDICT,
            think=True, temperature=1.0, top_p=0.95, top_k=20, presence_penalty=1.5, **activity)
        result = Notes(valid=True, markdown=_FENCE.sub("", content).strip(), stats=stats)
        stats["prompt_version"] = PROMPT_VERSION
        if stats.get("ctx_saturated"):
            result = Notes(False, error=f"ctx_saturated: prompt hit num_ctx={stats.get('num_ctx')}; "
                                        f"the transcript was TRUNCATED and these notes are not usable",
                           stats=stats)
        elif stats.get("output_truncated"):
            result = Notes(False, error="output_truncated: the reply hit its cap before it ended",
                           stats=stats)
        elif not result.markdown:
            result = Notes(False, error="the model returned no notes", stats=stats)
    except llm.LLMError as e:
        result = Notes(False, error=str(e), stats={"model": model or llm.MODEL})

    trace.record("notes", {
        "model": result.stats.get("model"),
        "prompt_version": PROMPT_VERSION,
        "transcript_words": len(transcript.split()),
        "n_images": len(images or []),
        "valid": result.valid,
        "error": result.error,
        "chars": len(result.markdown),
        "stats": result.stats,
    })
    return result
