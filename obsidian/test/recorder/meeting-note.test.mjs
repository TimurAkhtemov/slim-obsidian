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
const { embedLegacyMeetingBlock, renderPassiveMeetingBlock, splitMeetingNote, factQuotes, findQuote,
        markQuote, wireFactQuotes } = require("../../src/recorder/meeting-note.js");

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

test("the parser reads a facts section and an old summary the same way", () => {
  for (const heading of ["## Facts", "## Summary"]) {
    const parts = splitMeetingNote([
      "---", "title: T", "---", "", "````slim-meeting",
      "<!-- slim:summary prompt=\"facts-v1\" -->", heading, "", "### Other", "- x",
      "<!-- /slim:summary -->", "", "## Transcript", "Words.", "````", "",
    ].join("\n"));
    assert.equal(parts.summary, "### Other\n- x", heading);
    assert.equal(parts.transcript, "Words.");
  }
});

test("the first tab is Facts, and a fact's quote is never shown as text", () => {
  const block = fakeContentEl();
  const source = ["<!-- slim:summary prompt=x -->", "## Facts", "", FACTS, "<!-- /slim:summary -->", "",
                  "## Transcript", TRANSCRIPT].join("\n");
  renderPassiveMeetingBlock({}, {}, block, source, "Notes/call.md");
  const tabs = findClass(block, "slim-object-tabs");
  assert.deepEqual(tabs.children.map((tab) => tab.options.text), ["Facts", "My notes", "Transcript"]);
  assert.equal(findClass(block, "slim-object-section-label").options.text, "Facts from this recording");
  const shown = findClass(block, "slim-rendered-markdown").text;
  assert.ok(!shown.includes("<!--q"), shown);
  assert.match(shown, /- Dana Reyes — recruiter\n- Sam Ito \*\(unconfirmed\)\*\n/);
});

test("each list line gives up its quote, in order", () => {
  const { markdown, quotes } = factQuotes(FACTS);
  assert.deepEqual(quotes, ["this is dana reyes i'm the recruiter", "our director sam ito will join",
                            "", "", ""]);      // a screenshot, an empty quote and a typed line open nothing
  assert.ok(!markdown.includes("<!--"));
  assert.equal(markdown.split("\n").length, FACTS.split("\n").length);
});

test("a quote is found in the transcript through case and punctuation", () => {
  const hit = findQuote(TRANSCRIPT, "this is dana reyes i'm the recruiter");
  assert.equal(TRANSCRIPT.slice(hit.start, hit.end), "this is Dana Reyes, I'm the recruiter");
  assert.equal(findQuote(TRANSCRIPT, "our director sam ito will join"), null);
  assert.equal(findQuote(TRANSCRIPT, ""), null);
  assert.equal(findQuote(TRANSCRIPT, " -- "), null);
});

test("the found words are marked in the transcript, within one paragraph", () => {
  assert.equal(markQuote(TRANSCRIPT, "this is dana reyes"),
               "**Them:** Hi, <mark class=\"slim-quote-hit\">this is Dana Reyes</mark>, I'm the recruiter.\n\n**Me:** Nice to meet you.");
  // A quote that runs across speakers is marked up to the paragraph break, so the mark closes.
  const across = markQuote(TRANSCRIPT, "the recruiter nice to meet");
  assert.match(across, /<mark class="slim-quote-hit">the recruiter\.<\/mark>\n\n\*\*Me:\*\*/);
  assert.equal(markQuote(TRANSCRIPT, "never said"), TRANSCRIPT);
});

test("clicking a fact whose words are in the transcript opens them; any other does nothing", () => {
  const items = [0, 1, 2].map(() => ({ classes: new Set(), events: {},
    classList: { add(c) { items.find((i) => i.classList === this).classes.add(c); } },
    addEventListener(name, fn) { this.events[name] = fn; } }));
  const root = { querySelectorAll: (selector) => (selector === "li" ? items : []) };
  const opened = [];
  wireFactQuotes(root, ["this is dana reyes", "our director sam ito will join", ""], TRANSCRIPT,
                 (quote) => opened.push(quote));
  assert.ok(items[0].events.click && !items[1].events.click && !items[2].events.click);
  assert.ok(items[0].classes.has("slim-fact-quoted") && !items[1].classes.has("slim-fact-quoted"));
  items[0].events.click({ target: {} });
  assert.deepEqual(opened, ["this is dana reyes"]);
  // A list the renderer shaped differently is left alone, not wired to the wrong lines.
  const other = [{ addEventListener() { throw new Error("wired"); } }];
  wireFactQuotes({ querySelectorAll: () => other }, ["a", "b"], TRANSCRIPT, () => {});
});

test("a clicked fact shows its words marked on the Transcript tab until a tab is chosen", () => {
  const block = fakeContentEl();
  const source = ["<!-- slim:summary prompt=x -->", "## Facts", "", FACTS, "<!-- /slim:summary -->", "",
                  "## Transcript", TRANSCRIPT].join("\n");
  const control = renderPassiveMeetingBlock({}, {}, block, source, "Notes/call.md");
  control.openQuote("this is dana reyes");
  assert.match(findClass(block, "slim-rendered-markdown").text, /<mark class="slim-quote-hit">this is Dana Reyes<\/mark>/);
  const tabs = findClass(block, "slim-object-tabs");
  tabs.children.find((tab) => tab.options.text === "Transcript").events.click();
  assert.equal(findClass(block, "slim-rendered-markdown").text, TRANSCRIPT);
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

test("a quote is found across a speaker label and by the first piece of an elision", () => {
  const said = "**Me:** we did reduce\n\n**Them:** it from about 700\n\n**Me:** employees";
  const hit = findQuote(said, "reduce it from about 700 employees");
  assert.equal(said.slice(hit.start, hit.end), "reduce\n\n**Them:** it from about 700\n\n**Me:** employees");
  assert.equal(findQuote(said, "me we did reduce"), null);
  const piece = findQuote(TRANSCRIPT, "this is Dana Reyes... nice to meet you");
  assert.equal(TRANSCRIPT.slice(piece.start, piece.end), "this is Dana Reyes");
});
