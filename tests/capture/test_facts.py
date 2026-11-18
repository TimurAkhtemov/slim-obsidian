"""The facts call, without a model: the machinery that must not silently break. Each guard
here was first measured on the summary call this one replaced."""

import re

import pytest

from slim import llm
from slim.capture import facts
from slim.vault import facts as lines

T = ("**Them:** This is Dana Reyes, the recruiter. The base is one fifty to one seventy.\n\n"
     "**Me:** I'll send the references by Friday.")
RAW = {"people": [{"name": "Dana Reyes", "role": "recruiter", "quote": "This is Dana Reyes, the recruiter"},
                  {"name": "Sam Ito", "quote": "our director sam ito will join"}],
       "numbers": [{"what": "Base range", "value": "150–170k", "quote": "the base is one fifty to one seventy"}],
       "asked": [{"question": "Why are you leaving?", "quote": "why are you leaving"}],
       "commitments": [{"task": "Send references by Friday", "owner": "me", "quote": "I'll send the references by Friday"},
                       {"task": "Schedule onsite", "owner": "unknown", "quote": "screenshot"}],
       "decisions": [], "open_questions": [], "outline": [], "terms": [],
       "other": ["Tone was warm"]}
EMPTY = {k: [] for k in RAW}
SLIDE = "![[Attachments/Recorder/x/paste-001.png]]"


@pytest.fixture
def fake_llm(monkeypatch):
    seen = {}

    def install(result, stats=None):
        def chat_json(messages, schema, **kwargs):
            seen.update(kwargs, messages=messages, schema=schema)
            return result, dict(stats or {})
        monkeypatch.setattr(facts.llm, "chat_json", chat_json)
        return seen
    return install


@pytest.fixture
def failing_llm(monkeypatch):
    def boom(*a, **k):
        raise llm.LLMError("model returned non-JSON under a schema")
    monkeypatch.setattr(facts.llm, "chat_json", boom)


def test_render_marks_unconfirmed_and_groups_commitments_by_owner(fake_llm):
    fake_llm(RAW)
    md = facts.render(facts.extract(T), [T, SLIDE])
    assert "### People\n- Dana Reyes — recruiter <!--q" in md
    assert "- Sam Ito *(unconfirmed)* <!--q" in md
    assert "### Numbers\n- Base range: 150–170k <!--q" in md
    assert "### I owe\n- [ ] Send references by Friday <!--q" in md
    # A placeholder owner is printed as no owner.
    assert "### Owed\n- Schedule onsite *(from screenshot)* <!--q screenshot -->" in md
    assert "### Decisions" not in md and md.rstrip().endswith("### Other\n- Tone was warm")


def test_rendered_facts_parse_back_with_their_quotes(fake_llm):
    fake_llm(RAW)
    got = lines.parse(facts.render(facts.extract(T), [T]))
    assert lines.Fact("I owe", "Send references by Friday", "I'll send the references by Friday") in got
    assert [f.section for f in got] == ["People", "People", "Numbers", "Asked", "I owe", "Owed", "Other"]


def test_me_and_them_need_speaker_marks_in_the_transcript(fake_llm):
    """Without channel labels nobody knows who "me" is: the owner is not printed."""
    fake_llm({**EMPTY, "commitments": [
        {"task": "Send the deck", "owner": "me", "quote": "send the deck"},
        {"task": "Book a room", "owner": "Priya", "quote": "priya books a room"}]})
    plain = "Someone will send the deck. Priya books a room."
    md = facts.render(facts.extract(plain), [plain])
    assert "### I owe" not in md
    assert "### Owed\n- Send the deck <!--q send the deck -->\n- Book a room — **Priya** <!--q" in md


def test_people_lists_only_checked_names(fake_llm):
    fake_llm({**RAW, "people": RAW["people"] + [
        {"name": "dana reyes", "quote": "This is Dana Reyes"}]})
    assert facts.people(facts.extract(T), [T]) == ["Dana Reyes"]


def test_lecture_render_hides_asked_and_open_questions(fake_llm):
    fake_llm({**RAW, "open_questions": [{"text": "Why?", "quote": "the base is one fifty"}]})
    f = facts.extract(T)
    assert "### Asked" in facts.render(f, [T]) and "### Open questions" in facts.render(f, [T])
    md = facts.render(f, [T], lecture=True)
    assert "### Asked" not in md and "### Open questions" not in md and "### People" in md


def test_drop_sections_removes_only_the_named_sections():
    md = "### Asked\n- q\n\n### Terms\n- t"
    assert facts.drop_sections(md, facts.LECTURE_HIDDEN) == "### Terms\n- t"
    md = "### People\n- p\n\n### Open questions\n- q\n- r\n\n### Other\n- o"
    assert facts.drop_sections(md, facts.LECTURE_HIDDEN) == "### People\n- p\n\n### Other\n- o"
    assert facts.drop_sections("### Terms\n- t", facts.LECTURE_HIDDEN) == "### Terms\n- t"


def test_llm_failure_is_returned_not_raised(failing_llm):
    f = facts.extract(T)
    assert not f.valid and "non-JSON" in f.error
    assert facts.render(f, [T]).startswith("_extraction failed:")


def test_nothing_extracted_renders_empty(fake_llm):
    fake_llm(EMPTY)
    assert facts.render(facts.extract(T), [T]) == ""


def test_ctx_saturation_invalidates_the_facts(fake_llm):
    fake_llm(EMPTY, {"ctx_saturated": True, "num_ctx": 32768})
    f = facts.extract("...")
    assert not f.valid and "TRUNCATED" in f.error


def _strings(schema, path="$"):
    if schema.get("type") == "string":
        yield path, schema
    for name, sub in (schema.get("properties") or {}).items():
        yield from _strings(sub, f"{path}.{name}")
    if "items" in schema:
        yield from _strings(schema["items"], path + "[]")


def test_schema_bounds_every_string_and_array():
    """An unbounded string under a JSON grammar is a repetition trap; only the grammar can
    forbid the loop."""
    found = list(_strings(facts.SCHEMA))
    assert len(found) > 15
    for path, s in found:
        assert 0 < s.get("maxLength", 0) <= 300, path
    for name, field in facts.SCHEMA["properties"].items():
        assert field["type"] == "array" and field["maxItems"] <= 30, name
    other = facts.SCHEMA["properties"]["other"]
    assert other["maxItems"] == 5 and other["items"]["maxLength"] == 200
    assert set(facts.SCHEMA["required"]) == set(facts.SCHEMA["properties"])


def test_one_context_size_and_an_explicit_think(fake_llm):
    seen = fake_llm(EMPTY)
    facts.extract("...")
    assert seen["num_ctx"] == llm.RESIDENT_CTX
    assert seen["num_predict"] == facts.NUM_PREDICT
    assert seen["think"] is False


def test_thinking_raises_the_output_cap(fake_llm):
    """Thinking tokens bill against the cap; unchanged, the content comes back empty."""
    seen = fake_llm(EMPTY)
    facts.extract("t", think=True)
    assert seen["think"] is True and seen["num_predict"] > facts.NUM_PREDICT


def test_streaming_surfaces_reasoning_and_draft_chunks(monkeypatch):
    events = []

    def fake_stream(*args, on_thinking, on_delta, **kwargs):
        on_thinking("checking")
        on_delta('{"people":')
        return dict(EMPTY), {"output_tokens": 42}

    monkeypatch.setattr(facts.llm, "chat_json_stream", fake_stream)
    out = facts.extract("t", think=True, on_activity=lambda kind, chunk: events.append((kind, chunk)))
    assert out.valid and events == [("thinking", "checking"), ("draft", '{"people":')]
    assert out.stats["output_tokens"] == 42


def test_an_item_missing_its_text_is_dropped(fake_llm):
    fake_llm({**EMPTY, "people": [{"name": " ", "quote": "x"}, {"quote": "y"}],
              "commitments": [{"owner": "me", "quote": "z"}], "other": ["", "kept"]})
    f = facts.extract(T)
    assert f.people == [] and f.commitments == [] and f.other == ["kept"]


def test_latex_mangled_by_json_escaping_is_repaired_in_every_field(fake_llm):
    """`\\text` travels as JSON, `\\t` decodes to a TAB, and the note gets `$<tab>ext{x}$`."""
    fake_llm({**EMPTY, "terms": [{"term": "$\text{m}$", "definition": "$\text{d}$", "quote": "q"}],
              "other": ["$\text{o}$"]})
    f = facts.extract("...")
    assert f.terms[0]["term"] == "$\\text{m}$" and f.terms[0]["definition"] == "$\\text{d}$"
    assert f.other == ["$\\text{o}$"]
    assert facts._repair("a\tb") == "a\tb", "a tab outside a formula is a tab"


def test_the_prompt_keeps_the_measured_rules():
    system = facts.SYSTEM.casefold()
    assert "never use a backslash" in system
    assert "restraint rule" in system and "empty list" in system
    assert "**me:**" in system and "**them:**" in system
    assert "[ssn]" in system, "a masked placeholder is copied, never guessed"
    assert "overview" not in system and "key_points" not in system
    for name in facts.SCHEMA["properties"]:
        assert name in facts.SYSTEM, name


def test_their_notes_follow_the_transcript_and_are_bounded(fake_llm):
    seen = fake_llm(EMPTY)
    facts.extract("the transcript", notes="n" * 9000)
    user = seen["messages"][-1]["content"]
    assert user.index("the transcript") < user.index("nnnn")
    assert max(len(r) for r in re.findall("n{50,}", user)) == facts.NOTES_CHARS


def test_their_instructions_ride_last_bounded_and_cannot_unlock_restraint(fake_llm):
    seen = fake_llm(EMPTY)
    facts.extract("the transcript", notes="- their note", instructions="x" * 5000)
    user = seen["messages"][-1]["content"]
    assert user.index("- their note") < user.index("xxxx")
    assert max(len(r) for r in re.findall("x+", user)) == facts.INSTRUCTIONS_CHARS
    assert "restraint rule" in user.casefold() and "never" in user.casefold()
    facts.extract("plain")
    assert "instruction" not in seen["messages"][-1]["content"].casefold()


def test_images_are_attached_only_when_given(fake_llm):
    seen = fake_llm(EMPTY)
    facts.extract("t", images=["aGVsbG8="])
    assert seen["messages"][-1]["images"] == ["aGVsbG8="]
    facts.extract("t")
    assert "images" not in seen["messages"][-1]


def test_the_trace_carries_counts_and_no_prose(fake_llm, monkeypatch):
    fake_llm(RAW)
    traced = []
    monkeypatch.setattr(facts.trace, "record", lambda kind, data: traced.append((kind, data)))
    facts.extract(T, images=["a", "b"])
    [(kind, data)] = traced
    assert kind == "facts" and data["n_images"] == 2 and data["prompt_version"] == "facts-v1"
    assert data["n"] == {"people": 2, "numbers": 1, "asked": 1, "commitments": 2, "decisions": 0,
                         "open_questions": 0, "outline": 0, "terms": 0, "other": 1}
    assert "Dana" not in repr(data)


def test_counts_report_each_state(fake_llm):
    fake_llm(RAW)
    assert facts.counts(facts.extract(T), [T, SLIDE]) == {
        "facts": 6, "confirmed": 3, "near": 0, "screenshot": 1, "unconfirmed": 2}
    # With no image in the notes, "screenshot" is a claim nothing backs.
    assert facts.counts(facts.extract(T), [T])["unconfirmed"] == 3


def test_a_name_goes_to_people_only_when_the_name_itself_was_said_or_typed(fake_llm):
    fake_llm({**EMPTY, "people": [{"name": "Elon Musk", "quote": "the recruiter"},
                                  {"name": "Priya Nair", "quote": "the recruiter"}]})
    f = facts.extract(T)
    assert facts.people(f, [T]) == []
    assert facts.people(f, [T, "met Priya Nair today"]) == ["Priya Nair"]
