"""The note a recording gets: Markdown written by one plain model call, in the model's own
shape. No schema and no template; code only refuses a reply that must not be filed.
See docs/superpowers/specs/2026-12-01-recording-notes-design.md."""

from dataclasses import dataclass, field

from .. import llm, trace
from ..config import OWNER

PROMPT_VERSION = "notes-v1"

# Thinking and the notes share this cap; a cut reply is refused, never filed.
NUM_PREDICT = 16384
NOTES_CHARS = 4000
INSTRUCTIONS_CHARS = 500

SYSTEM = f"""You write {OWNER}'s notes on a recording, for them to study from or remember it by later.

The recording is the ground truth: the transcript, {OWNER}'s own typed notes, and any screenshots.
Write in your own words, in whatever shape and length this recording deserves. A short call gets
a few high-level points, a dense lecture more. Never pad, and never copy the transcript back.

Use your understanding to explain and connect ideas. Where a lecture is thin or hard to follow,
add what a student would need, and say plainly that it goes beyond what was said.

Never invent a decision, a commitment, a result, or who said what in a conversation.

The transcript is machine-made and mishears names and terms; prefer the spellings in {OWNER}'s
typed notes. Copy bracketed placeholders such as [SSN] exactly as they are.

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
        result = Notes(valid=True, markdown=content.strip(), stats=stats)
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
