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
