from slim.vault import facts

T = "Hi, this is Dana Reyes, I'm the recruiter. The base is one fifty to one seventy -- that's --> firm."


def test_exact_quote_is_confirmed_through_punctuation_and_case():
    assert facts.status("this is dana reyes i'm the recruiter", [T]) == "confirmed"


def test_quote_with_comment_closers_survives_the_line_and_confirms():
    ln = facts.line("Base is firm", "one seventy -- that's --> firm", "confirmed")
    assert ln.count("-->") == 1 and ln.endswith("-->")
    [f] = facts.parse("### Numbers\n- " + ln)
    assert f.text == "Base is firm" and facts.status(f.quote, [T]) == "confirmed"


def test_near_match_confirms_a_long_quote_with_one_wrong_word():
    assert facts.status("the base is one sixty to one seventy that's firm", [T]) == "near"


def test_short_quote_needs_an_exact_match():
    assert facts.status("one sixty", [T]) == "unconfirmed"
    assert facts.status("one fifty", [T]) == "confirmed"


def test_invented_quote_is_unconfirmed():
    assert facts.status("we will pay a signing bonus of forty thousand", [T]) == "unconfirmed"


def test_empty_quote_is_unconfirmed():
    assert facts.status("", [T]) == "unconfirmed"
    assert facts.status(" -- ", [T]) == "unconfirmed"


def test_the_quote_words_scattered_over_a_long_source_do_not_confirm():
    """Near means one place in the source, not the same common words spread across it."""
    quote = "the base is one sixty to one seventy that's firm"
    spread = " filler filler filler filler filler filler filler filler filler filler filler ".join(
        "the base is one fifty to one seventy that's firm".split())
    assert facts.status(quote, [spread]) == "unconfirmed"


def test_near_match_is_found_deep_in_a_long_source():
    long = ("word " * 5000) + T + (" word" * 5000)
    assert facts.status("the base is one sixty to one seventy that's firm", [long]) == "near"


def test_owner_notes_confirm_like_the_transcript():
    assert facts.status("onsite is in austin", [T, "Onsite is in Austin."]) == "confirmed"


def test_screenshot_quote_has_its_own_state():
    assert facts.status(facts.SCREENSHOT, [T]) == "screenshot"


def test_line_marks_the_states_and_drops_an_empty_quote():
    assert facts.line("A", "said a", "unconfirmed") == "A *(unconfirmed)* <!--q said a -->"
    assert facts.line("A", "said a", "near") == "A <!--q said a -->"
    assert facts.line("A", "anything", "screenshot") == "A *(from screenshot)* <!--q screenshot -->"
    assert facts.line("A\nB", "", "unconfirmed") == "A B *(unconfirmed)*"


NOTE = '''---
title: "x"
---

````slim-meeting
<!-- slim:summary prompt="facts-v1" -->
## Facts

### People
- Dana Reyes — recruiter <!--q this is dana reyes i'm the recruiter -->

### Numbers
- Signing bonus: 40k *(unconfirmed)* <!--q signing bonus of forty thousand -->

### Terms
- Margin: $2/||w||$ *(from screenshot)* <!--q screenshot -->

### I owe
- [ ] Send references <!--q -->
- a line the owner typed

### Other
- Tone was warm
<!-- /slim:summary -->

## Transcript

''' + T + "\n````\n"


def test_parse_reads_sections_text_and_quotes():
    got = facts.parse(facts.section(NOTE))
    assert [(f.section, f.text) for f in got][:2] == [
        ("People", "Dana Reyes — recruiter"), ("Numbers", "Signing bonus: 40k")]
    assert got[-1] == facts.Fact("Other", "Tone was warm", "")
    assert facts.Fact("I owe", "Send references", "") in got
    assert facts.Fact("I owe", "a line the owner typed", "") in got


def test_parse_skips_lines_outside_a_known_section():
    assert facts.parse("- stray\n\n### Mine\n- typed\n\n### Other\n- kept") == [
        facts.Fact("Other", "kept", "")]


def test_indexable_keeps_confirmed_and_screenshot_only():
    assert facts.indexable(NOTE, [T]) == (
        "People: Dana Reyes — recruiter\nTerms: Margin: $2/||w||$")


def test_old_summary_note_has_no_facts_section():
    assert facts.section(NOTE.replace("## Facts", "## Summary")) == ""
    assert facts.indexable("no fence here", [T]) == ""


def test_plain_drops_quote_comments_only():
    assert facts.plain("### People\n- A *(unconfirmed)* <!--q said a -->\n- B") == (
        "### People\n- A *(unconfirmed)*\n- B")
