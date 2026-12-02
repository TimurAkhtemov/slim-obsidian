"""`transcribe()` used to keep `.text` and throw the token times away. They are what makes
"who said this" answerable."""

from types import SimpleNamespace

import pytest

from slim.capture import audio, speakers, transcribe


class _FakeASR:
    def transcribe(self, path, chunk_duration, overlap_duration):
        tokens = [SimpleNamespace(text=" so", start=0.0, end=0.5),
                  SimpleNamespace(text=" yes", start=2.0, end=2.5)]
        return SimpleNamespace(text=" so yes", tokens=tokens)


@pytest.fixture(autouse=True)
def _fake_model(monkeypatch):
    monkeypatch.setattr(audio, "ensure_ffmpeg_on_path", lambda: None)
    monkeypatch.setattr(audio, "audio_seconds", lambda p: 3.0)
    monkeypatch.setattr(transcribe, "_asr_model", lambda name, lane: _FakeASR())


def test_a_two_sided_recording_comes_back_labelled(tmp_path, monkeypatch):
    seen = {}

    def fake_label(path, tokens):
        seen["tokens"] = [t.text for t in tokens]
        return "**Me:** so\n\n**Them:** yes", ""

    monkeypatch.setattr(speakers, "label", fake_label)
    t = transcribe.transcribe(tmp_path / "a.webm")
    assert t.text == "**Me:** so\n\n**Them:** yes"
    assert t.speakers_by == "channels"
    assert seen["tokens"] == [" so", " yes"]


def test_nothing_to_tell_apart_comes_back_in_timed_paragraphs(tmp_path, monkeypatch):
    monkeypatch.setattr(speakers, "label", lambda path, tokens: (None, ""))
    t = transcribe.transcribe(tmp_path / "a.webm")
    assert t.text == "[0:00] so yes"
    assert t.speakers_by == "" and t.solo_speaker == ""


def test_one_side_speaking_stays_unlabelled_but_says_who(tmp_path, monkeypatch):
    monkeypatch.setattr(speakers, "label", lambda path, tokens: (None, "Them"))
    t = transcribe.transcribe(tmp_path / "a.webm")
    assert (t.text, t.speakers_by, t.solo_speaker) == ("[0:00] so yes", "", "Them")


def test_a_labelling_failure_never_costs_the_transcript(tmp_path, monkeypatch):
    """The transcript IS the note. Labels decorate it."""
    from slim import trace

    traced = []
    monkeypatch.setattr(trace, "record", lambda kind, facts: traced.append((kind, facts)))

    def boom(path, tokens):
        raise RuntimeError("ffmpeg could not decode a.webm")

    monkeypatch.setattr(speakers, "label", boom)
    t = transcribe.transcribe(tmp_path / "a.webm")
    assert t.text == "[0:00] so yes" and t.speakers_by == ""
    assert traced == [("record", {"stage": "speakers", "status": "failed",
                                  "error": "ffmpeg could not decode a.webm"})]


def test_the_token_times_come_back_as_text_start_end(tmp_path, monkeypatch):
    """`pii.spans` places a secret in the audio by these: an empty list would mute nothing."""
    monkeypatch.setattr(speakers, "label", lambda path, tokens: (None, ""))
    got = transcribe.transcribe(tmp_path / "a.webm")
    assert got.tokens == [(" so", 0.0, 0.5), (" yes", 2.0, 2.5)]


def test_no_token_times_leaves_the_transcriber_s_text(tmp_path, monkeypatch):
    class _NoTimes:
        def transcribe(self, path, chunk_duration, overlap_duration):
            return SimpleNamespace(text=" so yes", tokens=[])

    monkeypatch.setattr(transcribe, "_asr_model", lambda name, lane: _NoTimes())
    monkeypatch.setattr(speakers, "label", lambda path, tokens: (None, ""))
    assert transcribe.transcribe(tmp_path / "a.webm").text == "so yes"
