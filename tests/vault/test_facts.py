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
    assert facts.status("hi this is dana reyes i'm a recruiter", [T]) == "near"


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
    quote = "the base is one fifty to one seventy that's solid"
    spread = " filler filler filler filler filler filler filler filler filler filler filler ".join(
        "the base is one fifty to one seventy that's firm".split())
    assert facts.status(quote, [spread]) == "unconfirmed"


def test_near_match_is_found_deep_in_a_long_source():
    long = ("word " * 5000) + T + (" word" * 5000)
    assert facts.status("hi this is dana reyes i'm a recruiter", [long]) == "near"


def test_owner_notes_confirm_like_the_transcript():
    assert facts.status("onsite is in austin", [T, "Onsite is in Austin."]) == "confirmed"


def test_screenshot_quote_has_its_own_state():
    assert facts.status(facts.SCREENSHOT, [T, "![[slide.png]]"]) == "screenshot"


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
    assert facts.indexable(NOTE, [T, "![[slide.png]]"]) == (
        "People: Dana Reyes — recruiter\nTerms: Margin: $2/||w||$")


def test_old_summary_note_has_no_facts_section():
    assert facts.section(NOTE.replace("## Facts", "## Summary")) == ""
    assert facts.indexable("no fence here", [T]) == ""


def test_plain_drops_quote_comments_only():
    assert facts.plain("### People\n- A *(unconfirmed)* <!--q said a -->\n- B") == (
        "### People\n- A *(unconfirmed)*\n- B")


# --- review fixes: what a near match and a screenshot may not confirm -------------------------

SAID = ("So the base salary is 120 thousand dollars a year, and we decided to ship it on friday. "
        "I think you will maybe then send over all of the stuff report.")


def test_a_short_quote_with_its_words_in_order_but_not_together_is_unconfirmed():
    assert facts.status("base to seventy", [T]) == "unconfirmed"


def test_a_near_match_never_confirms_a_different_number_or_date():
    assert facts.status("the base salary is 150 thousand dollars a year", [SAID]) == "unconfirmed"
    assert facts.status("the base salary is one fifty thousand dollars a year", [SAID]) == "unconfirmed"
    assert facts.status("and we decided to ship it on monday", [SAID]) == "unconfirmed"
    # A wrong ordinary word still near-matches.
    assert facts.status("so the base pay is 120 thousand dollars a year", [SAID]) == "near"


def test_a_near_match_never_confirms_across_a_negation():
    assert facts.status("and we decided not to ship it on friday", [SAID]) == "unconfirmed"
    said = "the plan is that we will not ship the new build this friday"
    assert facts.status("the plan is that we will ship the new build this friday", [said]) == "unconfirmed"


def test_a_near_match_is_one_place_not_words_picked_out_of_a_long_stretch():
    assert facts.status("I will send the report", [SAID]) == "unconfirmed"


def test_a_screenshot_fact_needs_an_image_in_the_notes():
    assert facts.status(facts.SCREENSHOT, [T]) == "unconfirmed"
    assert facts.status(facts.SCREENSHOT, [T, "![[Attachments/Recorder/x/paste-001.png]]"]) == "screenshot"
    assert facts.indexable(NOTE, [T]) == "People: Dana Reyes — recruiter"


def test_a_fact_that_starts_like_a_list_marker_stays_one_list_item():
    """`- 1. Intro` renders as a nested list, and the card's editor then loses every quote."""
    assert facts.line("1. Intro: what a kernel is", "q", "confirmed").startswith("1\\. Intro")
    assert facts.line("- dash", "", "") == "dash" and facts.line("# 5 things", "", "") == "5 things"
    [f] = facts.parse("### Outline\n- " + facts.line("1. Intro", "said it", "confirmed"))
    assert f.quote == "said it"


# --- measured on real recordings, 2026-11-18 --------------------------------------------------

LABELLED = ("**Me:** we did reduce\n\n**Them:** mhm\n\n**Me:** it from about 700 employees "
            "to roughly 200\n\n**Them:** how many dashboards do you oversee")


def test_speaker_labels_are_not_words_of_the_transcript():
    """The channel labels land mid-sentence when the other side says "mhm"; counted as words
    they broke every quote that ran across one."""
    assert facts.status("we did reduce it from about 700 employees to roughly 200", [LABELLED]) == "near"
    assert facts.status("it from about 700 employees to roughly 200 how many dashboards", [LABELLED]) == "confirmed"
    assert facts.status("**Me:** it from about 700 employees", [LABELLED]) == "confirmed"
    assert facts.status("me it from", [LABELLED]) == "unconfirmed"


def test_a_quote_with_an_elision_is_checked_piece_by_piece():
    """The model stitches a quote with "..." where the speaker went on; each piece was said."""
    assert facts.status("this is Dana Reyes... The base is one fifty", [T]) == "confirmed"
    assert facts.status("this is Dana Reyes … one seventy", [T]) == "confirmed"
    assert facts.status("hi this is dana reyes i'm a recruiter... one fifty", [T]) == "near"
    assert facts.status("this is Dana Reyes... the bonus is forty", [T]) == "unconfirmed"
    assert facts.status("...", [T]) == "unconfirmed"
