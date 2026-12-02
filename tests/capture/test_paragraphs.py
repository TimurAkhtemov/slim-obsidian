"""A transcript in timed paragraphs: code cuts them from the transcriber's word times."""

from types import SimpleNamespace

from slim.capture import paragraphs


def tok(text, start, end):
    return SimpleNamespace(text=text, start=start, end=end)


def test_a_short_recording_is_one_stamped_paragraph():
    assert paragraphs.lay_out([(None, [tok(" so", 0.0, 0.5), tok(" yes", 2.0, 2.5)])]) == "[0:00] so yes"


def test_a_paragraph_closes_at_the_first_sentence_end_after_its_time():
    toks = [tok(" One.", 0.0, 1.0), tok(" Two.", 20.0, 21.0), tok(" Three.", 31.0, 32.0),
            tok(" Four", 40.0, 41.0)]
    assert paragraphs.lay_out([(None, toks)]) == "[0:00] One. Two. Three.\n\n[0:40] Four"


def test_a_decimal_point_is_not_a_sentence_end():
    """A piece that does not start with a space continues the word: "3" "." "14" is one number."""
    toks = [tok(" pi", 0.0, 0.5), tok(" is", 1.0, 1.5), tok(" 3", 31.0, 31.2), tok(".", 31.2, 31.3),
            tok("14", 31.3, 31.6), tok(" roughly.", 32.0, 33.0), tok(" Next", 34.0, 35.0)]
    assert paragraphs.lay_out([(None, toks)]) == "[0:00] pi is 3.14 roughly.\n\n[0:34] Next"


def test_without_punctuation_nothing_is_cut():
    toks = [tok(f" w{i}", i * 10.0, i * 10.0 + 1) for i in range(20)]
    assert "\n\n" not in paragraphs.lay_out([(None, toks)])


def test_a_speaker_is_named_on_the_first_paragraph_of_their_turn_only():
    me = [tok(" Hi.", 0.0, 1.0)]
    them = [tok(" A.", 2.0, 3.0), tok(" B.", 40.0, 41.0), tok(" C.", 50.0, 51.0)]
    assert paragraphs.lay_out([("Me", me), ("Them", them)]) == (
        "[0:00] **Me:** Hi.\n\n[0:02] **Them:** A. B.\n\n[0:50] C.")


def test_times_past_an_hour_carry_the_hour():
    assert paragraphs.stamp(65.9) == "[1:05]"
    assert paragraphs.stamp(3725.0) == "[1:02:05]"


def test_shift_moves_every_stamp_and_nothing_else():
    text = "[0:00] a [0:10]\n\n[0:40] **Me:** b"
    assert paragraphs.shift(text, 3600.0) == "[1:00:00] a [0:10]\n\n[1:00:40] **Me:** b"
    assert paragraphs.shift("no stamps here", 60.0) == "no stamps here"


def test_name_puts_the_speaker_after_the_first_stamp():
    assert paragraphs.name("[0:00] a\n\n[0:40] b", "Me") == "[0:00] **Me:** a\n\n[0:40] b"
    assert paragraphs.name("a transcript from before stamps", "Me") == "**Me:** a transcript from before stamps"


def test_unstamp_and_restamp_round_trip():
    text = "[0:00] **Me:** a\n\nloose\n\n[1:02:05] b"
    stamps, bare = paragraphs.unstamp(text)
    assert bare == "**Me:** a\n\nloose\n\nb"
    assert paragraphs.restamp(bare, stamps) == text
