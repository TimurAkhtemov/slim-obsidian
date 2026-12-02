// The meeting note's parts, its inline block, and the staged-file id rule.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fakeContentEl, findClass, srcText } from "../fakes.mjs";
import "../recorder-harness.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const { embedLegacyMeetingBlock, renderPassiveMeetingBlock, splitMeetingNote,
        withoutQuoteComments } = require("../../src/recorder/meeting-note.js");

test("the meeting parser retains the complete existing frontmatter byte-for-byte", () => {
  // `index_terms` is RETIRED (deleted 2026-08-26) and stays in this fixture on purpose: the
  // notes already on disk carry it, and the parser must return their frontmatter untouched.
  const frontmatter = [
    "---", "title: \"Design sync\"", "date: 2026-08-24", "type: meeting-note",
    "tags: [meeting-note]", "topics: [ux, recorder]", "index_terms: [tabbed object]",
    "origin: recorded", "authority: evidence", "audio: Attachments/Recorder/x.webm",
    "recorded_at: 2026-08-24T14:00:00Z", "---",
  ].join("\n");
  const note = `${frontmatter}\n\n<!-- slim:summary model=x -->\n## Summary\nAI result.\n<!-- /slim:summary -->\n\n## Notes\n- exact note\n\n## Transcript\nExact transcript.`;
  const parts = splitMeetingNote(note);
  assert.equal(parts.frontmatter, frontmatter);
  assert.equal(parts.summary, "AI result.");
  assert.equal(parts.notes, "- exact note");
  assert.equal(parts.transcript, "Exact transcript.");
});

test("the meeting block is inline and leaves ordinary Markdown after it alone", () => {
  const legacy = [
    "---", "title: Test", "origin: recorded", "---", "",
    "<!-- slim:summary prompt=x -->", "## Summary", "Summary.",
    "<!-- /slim:summary -->", "", "## Transcript", "Words.",
  ].join("\n");
  const embedded = embedLegacyMeetingBlock(legacy) + "## Follow-up\n\nEditable after the block.\n";
  const parts = splitMeetingNote(embedded);
  assert.match(embedded, /^`{4,}slim-meeting$/m);
  assert.equal(parts.frontmatter, "---\ntitle: Test\norigin: recorded\n---");
  assert.equal(parts.transcript, "Words.");
  assert.equal(parts.tail, "\n## Follow-up\n\nEditable after the block.\n");
});

test("a second recorded note remains readable while another meeting is under review", () => {
  const block = fakeContentEl();
  const source = [
    "<!-- slim:summary model=x -->", "## Summary", "Saved summary.",
    "<!-- /slim:summary -->", "", "## Notes", "- saved note", "",
    "## Transcript", "Saved transcript.",
  ].join("\n");

  renderPassiveMeetingBlock({}, {}, block, source, "Notes/other.md");

  assert.ok(findClass(block, "slim-passive-meeting"));
  assert.equal(findClass(block, "slim-rendered-markdown").text, "Saved summary.");

  const tabs = findClass(block, "slim-object-tabs");
  const notesTab = tabs.children.find((child) => child.options.text === "My notes");
  notesTab.events.click();
  assert.equal(findClass(block, "slim-rendered-markdown").text, "- saved note");
});

test("one helper decides which recording a staged file belongs to", () => {
  const source = srcText();
  const spellings = source.match(/-\\d\{3\}\$/g) || [];
  assert.ok(spellings.length <= 1,
            `the segment-suffix rule is written ${spellings.length} times in src/`);
});


/* --- facts: the derived section, each line carrying the transcript words it rests on -------- */

const FACTS = [
  "### People",
  "- Dana Reyes — recruiter <!--q this is dana reyes i'm the recruiter -->",
  "- Sam Ito *(unconfirmed)* <!--q our director sam ito will join -->",
  "",
  "### Terms",
  "- Margin: $2/||w||$ *(from screenshot)* <!--q screenshot -->",
  "",
  "### I owe",
  "- [ ] Send references <!--q -->",
  "- a line the owner typed",
].join("\n");
const TRANSCRIPT = "**Them:** Hi, this is Dana Reyes, I'm the recruiter.\n\n**Me:** Nice to meet you.";

test("the parser reads SLIM notes, an older facts section and an old summary the same way", () => {
  for (const heading of ["## SLIM notes", "## Facts", "## Summary"]) {
    const parts = splitMeetingNote([
      "---", "title: T", "---", "", "````slim-meeting",
      "<!-- slim:summary prompt=\"notes-v1\" -->", heading, "", "### Other", "- x",
      "<!-- /slim:summary -->", "", "## Transcript", "Words.", "````", "",
    ].join("\n"));
    assert.equal(parts.summary, "### Other\n- x", heading);
    assert.equal(parts.transcript, "Words.");
  }
});

test("the first tab is SLIM notes and renders the block's Markdown", () => {
  const block = fakeContentEl();
  const notes = "### Plan\n\n- Dana Reyes is the recruiter\n- send references by Friday";
  const source = ["<!-- slim:summary prompt=\"notes-v1\" -->", "## SLIM notes", "", notes,
                  "<!-- /slim:summary -->", "", "## Transcript", TRANSCRIPT].join("\n");
  renderPassiveMeetingBlock({}, {}, block, source, "Notes/call.md");
  const tabs = findClass(block, "slim-object-tabs");
  assert.deepEqual(tabs.children.map((tab) => tab.options.text), ["SLIM notes", "My notes", "Transcript"]);
  assert.equal(findClass(block, "slim-object-section-label").options.text, "SLIM's notes");
  assert.equal(findClass(block, "slim-rendered-markdown").text, notes);
});

test("an older fact's quote comment is never rendered, and nothing is clickable as a quote", () => {
  const block = fakeContentEl();
  const source = ["<!-- slim:summary prompt=x -->", "## Facts", "", FACTS, "<!-- /slim:summary -->", "",
                  "## Transcript", TRANSCRIPT].join("\n");
  const control = renderPassiveMeetingBlock({}, {}, block, source, "Notes/call.md");
  assert.equal(control, undefined, "no openQuote");
  const shown = findClass(block, "slim-rendered-markdown").text;
  assert.ok(!shown.includes("<!--"), shown);
  assert.match(shown, /- Dana Reyes — recruiter\n- Sam Ito \*\(unconfirmed\)\*\n/);
  assert.equal(shown.split("\n").length, FACTS.split("\n").length);
  assert.ok(!JSON.stringify(block, (k, v) => (typeof v === "function" ? undefined : v)).includes("slim-fact-quoted"));
  // The Transcript tab shows the words as filed, with no mark in them.
  findClass(block, "slim-object-tabs").children.find((tab) => tab.options.text === "Transcript").events.click();
  assert.equal(findClass(block, "slim-rendered-markdown").text, TRANSCRIPT);
});

test("withoutQuoteComments takes the comment off each line and nothing else", () => {
  assert.equal(withoutQuoteComments("- a <!--q said a -->\n- b\n- [ ] c <!--q -->"), "- a\n- b\n- [ ] c");
  assert.equal(withoutQuoteComments(""), "");
});

test("provenance properties are hidden from the Properties view; tags stay", () => {
  const css = readFileSync(path.join(HERE, "..", "..", "styles.css"), "utf8");
  const rule = css.match(/([^{}]*data-property-key="origin"[^{}]*)\{([^}]*)\}/);
  assert.ok(rule && /display:\s*none/.test(rule[2]));
  for (const key of ["origin", "source", "asr_model", "tagged_by", "subject_by", "filed_by",
                     "speakers_by", "audio_sha256"]) {
    assert.ok(rule[1].includes(`.metadata-property[data-property-key="${key}"]`), key);
  }
  assert.ok(!rule[1].includes('"tags"') && !rule[1].includes('"people"'));
});

test("a `## Notes` or `## Transcript` line inside SLIM's notes is SLIM's, never the owner's", () => {
  // The server reads the owner's section only past the closing marker (note._after_summary);
  // a card save writes back what this parser called "My notes".
  const parts = splitMeetingNote([
    "---", "title: T", "---", "", "````slim-meeting",
    "<!-- slim:summary prompt=\"notes-v1\" -->", "## SLIM notes", "",
    "### Plan", "- ship it", "## Notes", "- the model's own heading", "## Transcript", "- and another",
    "<!-- /slim:summary -->", "", "## Notes", "", "- what the owner typed", "",
    "## Transcript", "Words.", "````", "",
  ].join("\n"));
  assert.equal(parts.notes, "- what the owner typed");
  assert.equal(parts.transcript, "Words.");
  assert.match(parts.summary, /- the model's own heading/);
});
