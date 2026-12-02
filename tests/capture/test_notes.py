"""The note writer, without a model: what it sends and how it refuses a reply that must not be filed."""

import pytest

from slim import llm, trace
from slim.capture import notes

T = "**Them:** Retrieval augmented generation fetches passages first, then the model writes."
OK = {"output_truncated": False, "ctx_saturated": False, "model": "m"}


@pytest.fixture
def fake(monkeypatch):
    seen = {"calls": []}

    def install(content="## RAG\n\nRetrieves, then generates.", stats=OK, error=None, hear=()):
        def chat_stream(messages, **kw):
            seen["calls"].append((messages, kw))
            if error:
                raise llm.LLMError(error)
            for kind, chunk in hear:
                kw["on_thinking" if kind == "thinking" else "on_delta"](chunk)
            return content, dict(stats)
        monkeypatch.setattr(llm, "chat_stream", chat_stream)
        return seen
    return install


def test_writes_markdown_from_one_plain_thinking_call(fake):
    seen = fake("  ## RAG\n\nRetrieves, then generates.\n")
    result = notes.write(T)
    assert result.valid and result.markdown == "## RAG\n\nRetrieves, then generates."
    (messages, kw), = seen["calls"]
    assert kw["think"] is True and "schema" not in kw
    assert T in messages[-1]["content"]


def test_notes_and_instructions_ride_after_the_transcript(fake):
    seen = fake()
    notes.write(T, notes="my typed aside", instructions="focus on cost", images=["img"], type_tag="lecture")
    (messages, _), = seen["calls"]
    user = messages[-1]
    text = user["content"]
    assert text.index(T) < text.index("my typed aside") < text.index("focus on cost")
    assert "lecture" in text
    assert user["images"] == ["img"]


@pytest.mark.parametrize("content, stats, error", [
    ("  \n", OK, None),
    ("half a note", {**OK, "output_truncated": True}, None),
    ("a note", {**OK, "ctx_saturated": True, "num_ctx": 10}, None),
    ("", OK, "server down"),
])
def test_a_reply_that_must_not_be_filed_is_invalid(fake, content, stats, error):
    fake(content, stats, error)
    result = notes.write(T)
    assert result.valid is False and result.error and result.markdown == ""


def test_activity_hears_thinking_and_draft(fake):
    fake(hear=[("thinking", "a"), ("draft", "b")])
    heard = []
    notes.write(T, on_activity=lambda kind, chunk: heard.append((kind, chunk)))
    assert heard == [("thinking", "a"), ("draft", "b")]


def test_trace_records_counts_never_text(fake, monkeypatch):
    fake("SECRET-NOTE-TEXT")
    records = []
    monkeypatch.setattr(trace, "record", lambda kind, data: records.append((kind, data)))
    notes.write(T, images=["i"])
    (kind, data), = records
    assert kind == "notes"
    assert data["prompt_version"] == notes.PROMPT_VERSION and data["transcript_words"] == len(T.split())
    assert data["n_images"] == 1 and data["valid"] is True and data["chars"] == len("SECRET-NOTE-TEXT")
    assert "SECRET-NOTE-TEXT" not in repr(data)


def test_samples_as_qwen_recommends_for_thinking(fake):
    seen = fake()
    notes.write(T)
    kw = seen["calls"][0][1]
    assert (kw["temperature"], kw["top_p"], kw["top_k"], kw["presence_penalty"]) == (1.0, 0.95, 20, 1.5)


def test_marked_transcript_says_who_spoke_is_marked(fake):
    seen = fake()
    notes.write("**Me:** hello\n\n**Them:** hi")
    (messages, _), = seen["calls"]
    text = messages[-1]["content"]
    assert "Who spoke is marked" in text and "NOT marked" not in text
    assert text.index("Who spoke is marked") < text.index("**Me:** hello")


def test_a_stamped_transcript_is_still_marked(fake):
    seen = fake()
    notes.write("[0:00] **Me:** hello\n\n[0:03] **Them:** hi\n\n[0:40] and more")
    (messages, _), = seen["calls"]
    text = messages[-1]["content"]
    assert "Who spoke is marked" in text and "NOT marked" not in text


def test_unmarked_transcript_says_nothing_tells_who_said_what(fake):
    seen = fake()
    notes.write("We will email the deck tomorrow.", type_tag="meeting")
    (messages, _), = seen["calls"]
    text = messages[-1]["content"]
    assert "NOT marked" in text and "Who spoke is marked" not in text
    assert text.index("NOT marked") < text.index("filed it as") < text.index("We will email")


def test_system_prompt_is_the_evaluated_one_with_the_owner_filled(fake):
    seen = fake()
    notes.write(T)
    (messages, _), = seen["calls"]
    system = messages[0]["content"]
    assert "{OWNER}" not in system and notes.OWNER in system and "*Added:*" in system
    # Headings sit under the note's own `## SLIM notes`.
    assert "### headings" in system


def test_a_reply_of_only_fence_markers_is_invalid(fake):
    fake("<!-- slim:summary model=x -->\n<!-- /slim:summary -->\n")
    result = notes.write(T)
    assert result.valid is False and result.markdown == ""


def test_fence_markers_around_notes_are_stripped(fake):
    fake("<!-- slim:summary model=x -->\nThe notes.\n<!-- /slim:summary -->")
    assert notes.write(T).markdown == "The notes."


def test_a_long_lecture_s_typed_notes_reach_the_model_whole(fake):
    seen = fake()
    typed = "".join(f"line {i:05d} of what they typed\n" for i in range(400))[:10_000].strip() + " END"
    assert len(typed) >= 10_000
    notes.write(T, notes=typed)
    (messages, _), = seen["calls"]
    assert typed in messages[-1]["content"]
