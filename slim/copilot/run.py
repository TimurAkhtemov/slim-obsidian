"""The copilot's editing run: one model call at a time against the open note's handles, code
holding the plan and every limit, each change handed to the plugin as it lands. `copilot/turn.py`
decides a turn edits and builds its messages; `edits.py` applies each call."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from pathlib import Path, PurePosixPath

from .. import llm
from . import blocks, edits as edits_mod, lookup as lookup_mod, skills as skills_mod
from .context import CopilotError

# THE EDITING RUN (`_turn`). Measured on the prototype (2026-10-12, 13 cases, 5 runs each):
# prompt instructions hold this model to no limit, so every limit is code.
MAX_STEPS = 8
MAX_CALLS = 30                   # tool calls in one run
MAX_REFUSALS = 3                 # refused calls in a row end the run
STEP_NUM_PREDICT = 2048          # a step's reply: room for one section's new text
# EFFORT (`skills.EFFORTS`): Pi's thinking levels and their budgets, which the Pi coding agent on
# the same model cycles through. THE LOOP thinks on every call but a step's within its level's
# budget (thinking counts against a call's cap); Off thinks on none. Medium is the default.
THINK_BUDGETS = {"off": 0, "low": 4096, "medium": 8192, "high": 16_384}
# A skill keeps its measured setup: it thinks only at High, with this (Deep's, before effort).
THINK_BUDGET = 8192
# At most this many calls of a turn think; the rest run with thinking off, as a step does. Each
# call that thinks adds its think budget to the run's output budget (`_turn`'s `ask`), and the
# reply that crosses that budget is used and the run stops, so the WORST CASE for one turn is
# RUN_OUTPUT_TOKENS + MAX_THINKING_CALLS * the think budget + one more call's cap (2,400 + budget):
#   Off:    12,000 +              2,400                  =  14,400 output tokens
#   Low:    12,000 + 8 *  4,096 +  6,496 (2,400 +  4,096) =  51,264
#   Medium: 12,000 + 8 *  8,192 + 10,592 (2,400 +  8,192) =  88,128
#   High:   12,000 + 8 * 16,384 + 18,784 (2,400 + 16,384) = 161,856
# A claimed edit's corrective call is one of these calls, made only inside the budget: the bound
# holds. (MAX_CALLS and MAX_REFUSALS usually end a turn far sooner.)
MAX_THINKING_CALLS = 8
RUN_OUTPUT_TOKENS = 12_000       # the reply that crosses it is used, then the run stops (one ran to 25k)
# A step, and an edit skill's first call, writes at 0.0: retyping at 0.7 drifted (a plural
# dropped, quotes straightened).
STEP_TEMPERATURE = 0.0
STEP_TOOLS = ("replace", "edit_text", "insert", "move")
FIRST_TEMPERATURE = llm.REPLY_TEMPERATURE
ONE_REPLY = "(done in one reply)"      # the one step of a run whose first reply made its change
# Lookups (`lookup.py`) before a turn's first answer, plan or edit. Past this they are refused, and
# a model that goes on asking is stopped after MAX_REFUSALS such replies.
MAX_LOOKUPS = 6
LOOKED_ENOUGH = "refused: answer or act now with what you have"
NO_ROOM = "refused: no room left in this conversation; answer with what you have"
NOTE_TOO_LONG = "this note is too long for one request; edit it in Obsidian"

# A CLAIMED EDIT (live, 2026-11-14): in 1 run of 5 of one edit request the model called no tool,
# wrote the new text in the chat and ended "I've replaced … with this condensed version." Nothing
# had changed. A prompt rule alone is not a fix, so code catches it: a tool-call-free reply that
# claims a change (`claims_edit`) when the note is editable and none landed gets ONE corrective
# message (`_turn`); a reply that still claims one keeps FLAGGED under it. The matcher is narrow
# on purpose: a miss costs what it cost before, a false match one more model call. The message
# makes the change only if the owner asked for it: told "make the change now", a false match (the
# owner's own "I moved the meeting…", unquoted) could become an edit nobody asked for.
CLAIMED_EDIT = ("Your reply says you changed the note, but no change was made in this turn. If the owner "
                "asked for this change, make it with the tools now; otherwise answer again without saying "
                "you changed the note.")
FLAGGED = "No change was made to the note."
_EDITED = ("replaced|updated|changed|added|rewrote|rewritten|edited|renamed|inserted|removed|deleted|"
           "moved|simplified|condensed|shortened")
# "add" is not among these: "Let me add some context now" is said of the reply as often as the note.
_EDIT = "replace|update|change|rewrite|edit|rename|insert|remove|delete|move|simplify|condense|shorten"
# A sentence that starts with the claim: "I've replaced …", "I have updated …", "I replaced …" (but
# not "I added nothing" or "I added up the numbers"), or "I'll / I will / Let me <verb> … now", the
# "now" right after "will" or ending the sentence. A list marker, bold, or "Sure," before it is
# still its start; a quote mark, a blockquote or a code block is not.
_CLAIM = re.compile(
    r"(?:(?:sure|ok|okay|alright|all right|great|done)\s*[,!:—–-]+\s*)?"
    rf"(?:I(?:['’]ve|\s+have)?\s+(?:now\s+|just\s+|also\s+|already\s+)?(?:{_EDITED})\b"
    r"(?!\s+(?:nothing|none|no|up)\b)"
    rf"|(?:I['’]ll|I\s+will|Let\s+me)\s+(?:now\s+(?:{_EDIT})\b|(?:{_EDIT})\b.*\bnow[.!:]?\s*$))", re.I)
# "I've added a short summary below:" points at the reply itself.
_IN_THE_REPLY = re.compile(r"\b(?:below|here)\s*[:.]?\s*$", re.I)
_DONE = re.compile(r"Done(?:\*\*|__)?(?:[.!:]|\s*$|\s+[—–-])", re.I)   # "Done: 2 changes", "**Done** — …"
_FENCE = re.compile(r"^(`{3,}|~{3,}).*?^\1[^\n]*$", re.M | re.S)
_SENTENCE_START = re.compile(r"^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?(?:\*\*|__|\*|_)?")


def claims_edit(reply: str) -> bool:
    """Whether a reply says, in the first person, that it changed the note (or is changing it now):
    `_CLAIM` at the start of one of its sentences, or the reply starting "Done". Code blocks and
    blockquoted lines are the note's or an example's words, never a claim."""
    text = _FENCE.sub("", reply or "")
    lines = [line for line in text.splitlines() if not line.lstrip().startswith(">")]
    first = _SENTENCE_START.sub("", next((line for line in lines if line.strip()), ""), count=1)
    if _DONE.match(first):
        return True
    for line in lines:
        for sentence in re.split(r"(?<=[.!?])\s+", line):
            sentence = _SENTENCE_START.sub("", sentence, count=1)
            if _CLAIM.match(sentence) and not _IN_THE_REPLY.search(sentence):
                return True
    return False


class _Stopped(Exception):
    """A model call failed twice, the run is out of budget, or the owner stopped it: it ends
    where it is, and what landed stays."""


@dataclass
class _Reply:
    content: str
    calls: list[dict]
    malformed: list[str]
    message: dict                       # the assistant message, appended to the conversation
    stats: dict


def _call(messages: list[dict], offered: list[str], *, think: bool, temperature: float,
          num_predict: int, on_part=None, should_stop=None, sampling: dict | None = None) -> _Reply:
    """One model call with the `offered` tools. It streams: `on_part` hears its tool calls as they
    decode (`llm_render._Reader`). A call's text is never JSON: `\\frac` and a real tab arrive as written.
    `sampling` is `llm.chat_tools`' top_p, top_k and presence_penalty, when given."""
    msg, stats = llm.chat_tools(messages, edits_mod.ollama_tools(offered), think=think,
                                temperature=temperature, num_predict=num_predict,
                                on_part=on_part, should_stop=should_stop, **(sampling or {}))
    calls = [{"name": c["name"], "arguments": c.get("arguments") or {}} for c in msg["tool_calls"]]
    # Ollama's own parser can leave a tool call in the text: unreadable, and never an answer.
    malformed = ["a tool call came back as text"] if "<tool_call>" in msg["content"] else []
    message = {"role": "assistant", "content": msg["content"]}
    if msg.get("raw_tool_calls"):
        message["tool_calls"] = msg["raw_tool_calls"]
    # Its thinking goes back with it, as Pi sends it: the template shows the model why it called
    # what it called, in this turn and in the turns after it (they replay the turn's messages).
    if msg.get("thinking"):
        message["thinking"] = msg["thinking"]
    return _Reply(msg["content"], calls, malformed, message, stats or {})


def _results(results: list[str], instruction: str) -> list[dict]:
    """What code says back after a reply: a tool message per call, the next instruction after
    the last; a user message when there were no calls."""
    if not results:
        return [{"role": "user", "content": instruction}]
    out = [{"role": "tool", "content": result} for result in results]
    out[-1]["content"] += "\n\n" + instruction
    return out


def _summary(call: dict) -> str:
    args = call.get("arguments")
    return str((args if isinstance(args, dict) else {}).get("summary") or "").strip()


def _unreadable(malformed: list[str]) -> str:
    return f"refused: your tool call could not be read ({'; '.join(malformed)}); write it again"


# What the measured outlines carried besides headings: a list sent as one quoted string with
# literal \n between the headings, notes like "(New Section)" after a heading, and the rider's
# placeholder.
_LITERAL_NEWLINE = re.compile(r"\\n(?=(?:\\n)*\s*#)")
_PLACEHOLDER = re.compile(r"#*\s*<.*>")


def _outline(args: dict) -> list[str] | None:
    raw = args.get("outline")
    if isinstance(raw, str):
        raw = [raw]
    found = []
    for item in raw if isinstance(raw, list) else []:
        for line in _LITERAL_NEWLINE.sub("\n", str(item)).split("\n"):
            heading = blocks.ANNOTATION.sub(
                "", blocks.strip_labels(line.strip().strip("\"'").strip()).strip())
            if heading.startswith("#") and not _PLACEHOLDER.fullmatch(heading):
                found.append(heading)
    return found or None


_MARKER = re.compile(r"^\s*(?:[-*]|\d+[.)])\s+")


def _steps(raw) -> list[str]:
    """A plan's steps as the model sent them: a list, or one string of lines (as an outline can
    come), each without its list marker; empty ones dropped."""
    items = raw if isinstance(raw, list) else str(raw).split("\n") if raw else []
    found = (_MARKER.sub("", str(item).strip(), count=1).strip() for item in items)
    return [step for step in found if step]


def _against(note: blocks.Note, outline: list[str]) -> tuple[list[str], list[str]]:
    """The note's headings and the outline, both without a recording's locked headings:
    no step can change those, so they are never asked for."""
    locked = {blocks.heading_key(h) for b in note.blocks if b.locked for h in blocks.headings(b.text)}
    now = [h for b in note.blocks if not b.locked for h in blocks.headings(b.text)]
    return now, [h for h in outline if blocks.heading_key(h) not in locked]


# An outline heading and a note heading this alike, by their sets of words, are the same heading.
SAME_HEADING_WORDS = 0.6


def _same(a: tuple[int, str], b: tuple[int, str]) -> bool:
    """Two headings (as `heading_key`s) are the same when their words are equal, one starts with
    the other's words ("## Historical Evolution" and "… & Drivers"), or the words overlap by
    SAME_HEADING_WORDS: the model shortens and reorders its own outline's headings, and writes
    them at its own levels. Level is never compared."""
    x, y = a[1].split(), b[1].split()
    if not x or not y:
        return False
    shorter, longer = sorted((x, y), key=len)
    return longer[:len(shorter)] == shorter or len(set(x) & set(y)) / len(set(x) | set(y)) >= SAME_HEADING_WORDS




def _match(now: list[str], want: list[str]) -> tuple[list[tuple[int, int]], list[int], list[int]]:
    """The outline is met when its headings appear among the note's in the same order (`_same`);
    others between them are fine. Returns the matched (outline, note) index pairs, then the
    outline's misses: those the note lacks, and those it has out of order (outside the longest
    run of outline headings the note has in order)."""
    a, b = [blocks.heading_key(h) for h in want], [blocks.heading_key(h) for h in now]
    longest = [[0] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(len(a) - 1, -1, -1):
        for j in range(len(b) - 1, -1, -1):
            longest[i][j] = (longest[i + 1][j + 1] + 1 if _same(a[i], b[j])
                             else max(longest[i + 1][j], longest[i][j + 1]))
    pairs, i, j = [], 0, 0
    while i < len(a) and j < len(b):
        if _same(a[i], b[j]):
            pairs.append((i, j))
            i, j = i + 1, j + 1
        elif longest[i + 1][j] >= longest[i][j + 1]:
            i += 1
        else:
            j += 1
    kept = {k for k, _ in pairs}
    missed = [k for k in range(len(a)) if k not in kept]
    lacks = [k for k in missed if not any(_same(a[k], key) for key in b)]
    return pairs, lacks, [k for k in missed if k not in lacks]


def _outline_details(now: list[str], want: list[str]) -> dict:
    """How the note's headings stand against the outline, for the trace: outline headings it
    lacks, has out of order, and has at another level."""
    pairs, missing, misplaced = _match(now, want)
    level = lambda h: blocks.heading_key(h)[0]
    return {"missing": len(missing), "out_of_order": len(misplaced),
            "other_level": sum(level(want[i]) != level(now[j]) for i, j in pairs)}


_ITEM = re.compile(r"^(?:[-*]|\d+[.)])\s+(.+)$")


def _listed_plan(content: str) -> tuple[str, list[str]] | None:
    """A plan the model wrote as prose instead of calling `plan`, beside its first change:
    (intro, steps), from the last run of two or more list items and the reply's first sentence
    that is not one. A line indented under an item belongs to it; a reply may list its idea and
    then its steps, and the steps come last. None when there is no such list."""
    runs, run, intro = [], [], ""
    for line in content.splitlines():
        item = _ITEM.match(line)
        if item:
            run.append(item.group(1).strip())
        elif line.strip() and not (run and line[:1] in " \t"):
            if run:
                runs, run = runs + [run], []
            intro = intro or line.strip()
    runs = [r for r in runs + [run] if len(r) >= 2]
    if not runs:
        return None
    first = re.match(r"(.+?[.!?])(?:\s|$)", intro)
    return (first.group(1) if first else intro), runs[-1][:MAX_STEPS]


# A handle, or a range of two as the tools read one ("b4-b6", "s7 to s3").
_TARGET = re.compile(rf"{blocks._HANDLE.pattern}(?:{blocks._RANGE_MARK.pattern}{blocks._HANDLE.pattern})?")


def _covered(note: blocks.Note, target: str) -> set[str]:
    """The blocks a handle or a range covers in the note as it is now; none when the note has no
    such place."""
    try:
        i, j = note.span(target)
    except blocks.ToolError:
        return set()
    return {b.handle for b in note.blocks[i:j] if b.kind != "blank"}


# A handle named as a landmark: "the heading after block b2" is about the block beside b2.
_BESIDE = re.compile(r"\b(?:(after|following|below)|(before|above|preceding))\s+(?:the\s+)?(?:block|section)?\s*\[?$",
                     re.I)


def _target(note: blocks.Note, step: str) -> set[str] | None:
    """What a plan step is about: the blocks its handles cover, read from the step as the model
    wrote it, and the block beside one it names as a landmark. None when it names none the note
    has: such a step is not judged. A range code cannot read as one ("move s7 to s3") is its
    handles one by one."""
    found = set()
    for m in _TARGET.finditer(step):
        covered = _covered(note, m.group()) or {h for part in blocks.handles_in(m.group())
                                                for h in _covered(note, part)}
        beside = _BESIDE.search(step[:m.start()])
        live = [b.handle for b in note.blocks if b.kind != "blank"]
        at = [n for n, h in enumerate(live) if h in covered]
        if beside and at:
            n = at[-1] + 1 if beside.group(1) else at[0] - 1
            covered |= {live[n]} if 0 <= n < len(live) else set()
        found |= covered
    return found or None


def _places(note: blocks.Note, args) -> set[str]:
    """The blocks a call points at (its target, after or before), before it lands."""
    if not isinstance(args, dict):
        return set()
    return {h for key in ("target", "after", "before") if args.get(key) for h in _covered(note, args[key])}


class _Drafts:
    """An insert's or replace's text in the note while the model writes it: a draft at the place
    the call names, from the moment that place is known, with what was written before it. Code
    only places it, in UTF-16 units of the run's draft as a change's splices are, where the tool
    will put the change (`edits.lands`, which the tool calls too); it is never the note's text. The
    change that lands names the draft it replaces; a call refused or never applied ends its draft,
    and one that turns into text ends it at once."""
    PLACES = {"insert": ("after", "before"), "replace": ("target",)}

    def __init__(self, note: blocks.Note, only: set[str] | None, on_edit):
        self.note, self.only, self.on_edit = note, only, on_edit
        self.reply, self.calls, self.open, self.failed = 0, {}, [], 0
        self.begun = 0                      # the reply's calls so far, dropped ones too: each draft id is its own

    def next_reply(self) -> None:
        self.end()
        self.reply, self.calls, self.begun = self.reply + 1, {}, 0

    def part(self, kind: str, index: int, name, value) -> None:
        """`on_part` for a model call (`llm_render._Reader`). A draft is only ever shown: one that fails is
        counted for the trace, and the call goes on."""
        try:
            self._part(kind, index, name, value)
        except Exception:                   # noqa: BLE001
            self.failed += 1

    def _part(self, kind: str, index: int, name, value) -> None:
        if kind == "reply":                 # text outside any call: the chat's, never a draft
            return
        if kind == "drop":                  # it turned into text: its draft goes, and the next call has its index
            dead = self.calls.pop(index, None)
            if dead and dead["id"] in self.open:
                self.open.remove(dead["id"])
                self.on_edit("draft_end", {"id": dead["id"]})
            return
        call = self.calls.setdefault(index, {"tool": None, "place": None, "text": [], "id": None, "at": None,
                                             "line": True, "n": self.begun})
        if kind == "call":
            call["tool"], self.begun = name, self.begun + 1
        elif call["tool"] not in self.PLACES:
            return
        elif kind == "value" and name in self.PLACES[call["tool"]]:
            call["place"] = (name, value)   # given again, the last one is the call's: the draft moves
            self._show(index, call)
        elif kind == "parameter" and name == "markdown" and call["text"]:
            call["text"], call["line"] = [], True   # given again, the last one is the call's: it starts over
            self._show(index, call)
        elif kind == "text" and name == "markdown":
            # A heading can move an insert past a section: the text decides the place, so it is
            # placed again as each line starts and ends.
            placed = call["line"] or "\n" in value
            call["text"].append(value)
            call["line"], call["whole"] = value.endswith("\n"), False
            if call["id"] and placed and self._where(call) != call["at"]:
                self._show(index, call)
            elif call["id"]:
                self.on_edit("draft_text", {"id": call["id"], "text": value})
        elif kind == "value" and name == "markdown":
            call["whole"] = True
            if call["id"] and self._where(call) != call["at"]:
                self._show(index, call)

    def _where(self, call: dict) -> tuple[int, int] | None:
        """Where the call's change will go: where its tool puts it with the text so far
        (`edits.lands`). A rename dims its heading alone only once its text is whole: one heading
        line still being written is as likely the start of a section's new text."""
        if call["place"] is None:
            return None
        name, value = call["place"]
        try:
            i, j, _name, _said, renames = edits_mod.lands(self.note, call["tool"], {name: value},
                                                          blocks.strip_labels("".join(call["text"])), self.only)
        except blocks.ToolError:
            return None                     # no such place: the call will say so when applied
        return self.note.offset(i), self.note.offset(i + 1 if renames and call.get("whole") else j)

    def _show(self, index: int, call: dict) -> None:
        at = self._where(call)
        if at is None:
            return
        if call["id"] is None:
            call["id"] = f"d{self.reply}.{call['n']}"
            self.open.append(call["id"])
        call["at"] = at
        text = self.note.text()
        self.on_edit("draft", {"id": call["id"], "from": edits_mod.u16(text[:at[0]]),
                               "to": edits_mod.u16(text[:at[1]]), "text": "".join(call["text"])})

    def of(self, index: int) -> str | None:
        return (self.calls.get(index) or {}).get("id")

    def landed(self, draft: str) -> None:
        if draft in self.open:
            self.open.remove(draft)

    def end(self) -> None:
        drafts, self.open = self.open, []
        for draft in drafts:
            try:
                self.on_edit("draft_end", {"id": draft})
            except Exception:               # noqa: BLE001
                self.failed += 1


def _looking(name: str, args) -> str:
    """The stage line while a lookup runs, so a turn of several does not sit on "Writing"."""
    path = str((args if isinstance(args, dict) else {}).get("path") or "").strip().strip("/")
    if name == "read_note":
        return f"Reading {PurePosixPath(path).stem or 'a note'}"
    if name == "list_folder":
        return f"Listing {path or 'the vault'}"
    if name == "find_notes":
        return "Finding notes"
    return "Searching"


# What the chat shows of a lookup once it ran, as Pi shows each tool call: never a handle.
QUERY_CHARS = 80
_PAGED = re.compile(r"(b\d+)#(\d+)")


def _tool_label(name: str, args, lookups: lookup_mod.Reader, plain) -> str:
    """`Searched <where> for "<query>"`, `Read <title>[ § <section>]` or `Listed <folder>/`. A
    section of the open note asked for by handle is named by its text (`plain`)."""
    args = args if isinstance(args, dict) else {}
    text = lambda key: str(args.get(key) or "").strip() if isinstance(args.get(key), (str, type(None))) else ""
    if name == "search":
        folder = args.get("folder")
        where = lookups.default_folder if folder is None else folder if isinstance(folder, str) else ""
        where = (where or "").strip().strip("/")
        if where.lower().endswith(".md"):
            where = PurePosixPath(where).stem
        query = " ".join(text("query").split())
        query = query if len(query) <= QUERY_CHARS else query[:QUERY_CHARS - 1] + "…"
        return f'Searched {where or "the vault"} for "{query}"'
    path = text("path").strip("/")
    if name == "list_folder":
        return f"Listed {path}/" if path else "Listed the vault"
    if name == "find_notes":
        said = [f"{key} {text(key)}" for key in ("type", "person", "topic", "folder", "after", "before")
                if text(key)]
        return "Found notes" + (": " + ", ".join(said) if said else "")
    section = text("section")
    if section and lookups.open_note is not None and path == lookups.open_note[0]:
        paged = _PAGED.fullmatch(section)
        section = (f"{plain(paged[1])}, page {paged[2]}" if paged else plain(section)) or section
    return f"Read {PurePosixPath(path).stem or 'a note'}" + (f" § {section}" if section else "")


def _turn(messages: list[dict], *, think: bool, tools: list[str], step_tools: tuple[str, ...],
          note: blocks.Note | None, before_text: str, only: set[str] | None = None, create=None,
          temperature: float = FIRST_TEMPERATURE, first_predict: int, on_edit,
          should_stop, on_stage=lambda _name: None, lookups: lookup_mod.Reader | None = None,
          on_reply=None, no_edit: str | None = None, looked_up: list | None = None,
          on_reset=None, fits=None, too_long: str = NOTE_TOO_LONG, think_budget: int = THINK_BUDGET,
          think_stage: str = "Thinking deeply", sampling: dict | None = None, on_tool=None,
          check_claims: bool = True) -> dict:
    """One editing turn. Every call offers the same `tools`, in the same order: they sit at the
    top of the prompt, and a different list re-reads the whole note. `step_tools` are those that
    change something. The first call answers in text, makes a small change at once, or plans a
    larger one, at `temperature` and within `first_predict` tokens. A plan is carried out one call
    per step; its outline is only measured against the note, for the trace. Code holds the plan, applies every call to the draft
    `note` (or makes a new note through `create`), enforces every limit, and hands each part to
    `on_edit` as it lands: "start", "plan", "step" and "change". `should_stop()` is asked before
    every call, and `on_stage` hears each call start, so the chat can count its seconds.

    With `lookups`, a reply whose calls look things up (and neither plan nor change anything) is
    answered with what they found, and the same call is made again: MAX_LOOKUPS of them before
    the first answer, plan or edit. Inside a run a lookup is answered too, and costs a call, never
    a refusal or a step. `on_reply` hears each reply's text as it decodes. `looked_up`, when given,
    is the list each lookup's record goes into as it runs, so a turn that fails still names them.
    `on_reset()` hears each model call start after the first: the text streamed so far was that
    call's (a lookup's preamble, a step's chatter), never the answer. `fits(messages, results)`
    says whether the conversation with these tool results still fits the window: a lookup whose
    result would not is answered NO_ROOM instead, and what it read is neither a source nor editable;
    a step whose prompt would not is never called, and the run stops with what landed.
    `too_long` is the refusal when the first answer's prompt lost its start (`ctx_saturated`).
    Every call that thinks adds `think_budget` to the run's output budget, and names its stage
    `think_stage`; after MAX_THINKING_CALLS of them, calls run with thinking off. Every call but a step's samples with `sampling` too. `on_tool` hears each lookup
    once it ran, as {name, label, refused} (`_tool_label`); the turn keeps them all in "tools".
    `check_claims` False skips the claimed-edit check (`claims_edit`) for this turn.

    With `no_edit` (THE LOOP with no note it may change) the plan and edit tools are still offered,
    so the prompt stays the same, but every call to them is refused with that reason, counted as
    a refusal; a reply of nothing else is answered like a lookup."""
    out = {"kind": "answer", "answer": "", "plan": None, "changes": [], "steps_done": 0, "calls": 0,
           "refusals": [], "malformed": [], "empty_steps": 0, "stopped": None, "summary": "",
           "finished_early": False, "replanned": False, "outline": None, "outline_met": None,
           "retries": 0, "first_call_edits": 0, "timing": [],
           "outline_details": None, "corrections": 0, "steps_missed": 0,
           "first_temperature": temperature, "looked_up": looked_up if looked_up is not None else [],
           "tools": [], "claimed_edit": None}
    spent, failed, started, thought = 0, [], [0], 0
    looks = lookup_mod.NAMES if lookups is not None else ()
    barred = {"plan", *STEP_TOOLS} if no_edit else set()
    acting = tuple(name for name in step_tools if name not in barred)
    planning = "plan" in tools and "plan" not in barred
    # Thinking has its own allowance, one per call that thinks: it would otherwise eat the steps'
    # budget, and in THE LOOP, where every lookup's call thinks, the answer's.
    budget = RUN_OUTPUT_TOKENS
    # The step(s) being worked; `target` the blocks the step names (None: not judged), `hit` whether
    # a change landed there.
    current = {"k": None, "count": 1, "landed": 0, "refused": False, "target": None, "hit": False}
    steps: list[str] = []
    ran = False                 # the steps have begun: `results` holds the last calls' results
    # What the owner reads names text, never a handle; the model keeps its own words.
    plain = note.plain if note is not None else (lambda words: words)
    drafts = _Drafts(note, only, on_edit) if note is not None else None

    def heard(kind, index, name, value):
        if kind == "reply":
            on_reply(value)
        elif drafts:
            drafts.part(kind, index, name, value)

    def tell(call: dict, refused: bool) -> None:
        label = _tool_label(call["name"], call.get("arguments"), lookups, plain)
        tool = {"name": call["name"], "label": label + (" — refused" if refused else ""), "refused": refused}
        out["tools"].append(tool)
        if on_tool:
            on_tool(tool)

    def look(call: dict, pending: list[str]) -> str:
        """One lookup, run; what it found goes back to the model, and what it was to the trace.
        `pending` are the results of this reply's calls before it, not yet in `messages`."""
        args = call.get("arguments")
        on_stage(_looking(call["name"], args))
        read, searched, seen, shown = len(lookups.read), len(lookups.searched), len(lookups.seen), set(lookups.shown)
        said = lookups.call(call["name"], args)
        if fits is not None and not said.startswith("refused:") and not fits(messages, [*pending, said]):
            said = NO_ROOM
            del lookups.read[read:], lookups.searched[searched:], lookups.seen[seen:]
            lookups.shown.intersection_update(shown)
        if note is not None and note.shown is not None:
            note.shown |= lookups.shown         # a section it read is a section it may change
        record = {"name": call["name"]}
        where = args.get("folder" if call["name"] == "search" else "path") if isinstance(args, dict) else None
        if isinstance(where, str) and where:
            record["path"] = where
        record["refused"] = said.startswith("refused:")
        if record["refused"]:
            record["said"] = said.splitlines()[0][:200]
        out["looked_up"].append(record)
        tell(call, record["refused"])
        return said

    def looking(reply: _Reply) -> bool:
        """Only lookups, calls refused for want of a note, or calls to a tool not offered (a misspelt
        lookup, `done` in the loop): answered, and the call made again."""
        names = [c["name"] for c in reply.calls]
        return (any(n in looks or n in barred or n not in tools for n in names)
                and not any(((n == "plan" and "plan" in tools) or n in step_tools) and n not in barred
                            for n in names))

    def bar(name: str, step: int) -> str:
        out["refusals"].append({"step": step, "tool": name, "code": "no_note"})
        return f"refused: {no_edit}"

    def attempt(offered, think, temperature, num_predict, sample):
        if not out["stopped"] and should_stop():
            out["stopped"] = "stopped"
        if out["stopped"]:
            raise _Stopped
        if started[0] and on_reset:
            on_reset()
        started[0] += 1
        on_stage(think_stage if think else "Writing")
        if drafts:
            drafts.next_reply()
        reply = _call(messages, offered, think=think, temperature=temperature, num_predict=num_predict,
                      on_part=heard if on_reply else drafts.part if drafts else None, should_stop=should_stop,
                      sampling=sample)
        for index, call in enumerate(reply.calls):
            if drafts and drafts.of(index):
                call["draft"] = drafts.of(index)
        return reply

    def ask(offered, think, temperature, num_predict, sample=sampling) -> _Reply:
        nonlocal spent, budget, thought
        think = think and thought < MAX_THINKING_CALLS
        thought += think
        budget += think_budget if think else 0
        try:
            try:
                reply = attempt(offered, think, temperature, num_predict, sample)
            except llm.LLMError:        # a failed call (once Ollama's parser, now the transport): once more
                out["retries"] += 1
                try:
                    reply = attempt(offered, think, temperature, num_predict, sample)
                except llm.LLMError as exc:
                    failed.append(exc)
                    out["stopped"] = f"error: {(str(exc) or type(exc).__name__).splitlines()[0][:200]}"
                    raise _Stopped from exc
        except llm.Stopped:             # Stop while the call streamed: it ends here, what landed stays
            out["stopped"] = "stopped"
            raise _Stopped from None
        spent += reply.stats.get("output_tokens") or 0
        if spent > budget:
            out["stopped"] = "token budget"
        out["timing"].append(reply.stats)
        if reply.stats.get("ctx_saturated"):
            # The prompt lost its start — the rules, the note, what was looked up — so this reply's
            # calls are guesses: none of them lands.
            if out["kind"] == "answer" and claimed is None:     # a correction's keeps the claim
                raise CopilotError(too_long)
            out["stopped"] = "error: the conversation no longer fits the model's window"
            raise _Stopped
        out["malformed"] += reply.malformed
        messages.append(reply.message)
        return reply

    def open_step(k: int, count: int = 1) -> None:
        target = _target(note, steps[k]) if note is not None and count == 1 else None
        current.update(k=k, count=count, landed=0, refused=False, target=target, hit=False)
        for n in range(k, k + count):
            if steps[n] != ONE_REPLY:
                on_edit("step", {"index": n + 1, "state": "doing"})

    def close_step() -> None:
        k = current["k"]
        if k is None:
            return
        current["k"] = None
        # A step that names its place and changed only elsewhere did not do what it said: what it
        # changed stays in the note, but the step is not done.
        missed = current["target"] is not None and not current["hit"]
        out["steps_missed"] += bool(missed and current["landed"])
        state = ("skipped" if not current["landed"] or missed
                 else "partial" if current["refused"] else "done")
        for n in range(k, k + current["count"]):
            if steps[n] != ONE_REPLY:
                on_edit("step", {"index": n + 1, "state": state})

    def finish() -> dict:
        close_step()
        # The last calls' results close the turn, which the turns after it replay
        # (`turn._conversation`): otherwise they go only with the next step's instruction.
        if ran and messages and messages[-1]["role"] == "assistant" and messages[-1].get("tool_calls"):
            messages.extend({"role": "tool", "content": result} for result in results)
        if drafts:
            drafts.end()
            out["draft_failures"] = drafts.failed
        if out["outline"]:
            out["outline_details"] = _outline_details(*_against(note, out["outline"]))
            out["outline_met"] = not out["outline_details"]["missing"] and not out["outline_details"]["out_of_order"]
        return out

    def split(reply: _Reply):
        """A first reply's plan, and its other calls if any of them changes something."""
        plans = [c for c in reply.calls if c["name"] == "plan" and "plan" in tools and "plan" not in barred]
        others = [c for c in reply.calls if c not in plans]
        acts = any(c["name"] in acting for c in others) or (plans and any(c["name"] in looks for c in others))
        return plans, others if acts else []

    # An answer that claims a change to the note when none landed (`claims_edit`): the claim, kept
    # in case the corrective call never answers.
    editable, claimed = note is not None and bool(acting) and check_claims, None

    def answered(answer: str) -> dict:
        if editable and claims_edit(answer) and (claimed is not None or out["stopped"]):
            out["claimed_edit"] = "flagged"     # corrected once, or no call left to correct it with
            answer = f"{answer}\n\n{FLAGGED}"
            if on_reply:
                on_reply(f"\n\n{FLAGGED}")
        out["answer"] = note.plain(answer, bare=False) if note is not None else answer
        if drafts:
            drafts.end()
        return out

    try:
        first = ask(tools, think, temperature, first_predict)
        looked, over = 0, 0
        while True:
            while looking(first) and not out["stopped"]:
                results = []
                for call in first.calls:
                    out["calls"] += 1
                    if call["name"] in barred:
                        results.append(bar(call["name"], 0))
                    elif call["name"] not in looks:
                        # Not offered at all: refused with the tools there are, never "make a plan"
                        # (that pushed a plain question into an unasked edit).
                        out["refusals"].append({"step": 0, "tool": call["name"], "code": "not_offered"})
                        results.append(f"refused: {call['name']} is not available now; the tools are "
                                       f"{', '.join(tools)}")
                    elif looked >= MAX_LOOKUPS:
                        results.append(LOOKED_ENOUGH)
                        out["looked_up"].append({"name": call["name"], "refused": True, "said": LOOKED_ENOUGH})
                        tell(call, True)
                    else:
                        looked += 1
                        results.append(look(call, results))
                refused = all(r.startswith("refused:") for r in results)
                # A reply all refused counts when it asked past the cap, or for a tool it may not use
                # (barred, or not offered at all): a model stuck on one ends after MAX_REFUSALS.
                over += refused and (looked >= MAX_LOOKUPS or any(c["name"] in barred or c["name"] not in looks
                                                                  for c in first.calls))
                if out["calls"] > MAX_CALLS:
                    out["stopped"] = "call limit"
                elif over >= MAX_REFUSALS:
                    out["stopped"] = "refusals" if out["refusals"] else "lookups"
                if out["stopped"]:
                    break
                messages.extend({"role": "tool", "content": result} for result in results)
                first = ask(tools, think, temperature, first_predict)
            if looking(first):
                # Stopped while still looking (the lookup cap, the call limit, the token budget): its
                # text was a lookup's preamble ("Let me search…"), never the answer.
                return answered(claimed or "")
            plans, edits = split(first)
            if first.malformed and not first.calls and not out["stopped"] and not out["replanned"]:
                # A call code could not read: asked for once more. A skill's run was asked for a
                # change, so it is pointed at its plan or its new note; the loop's may have been a
                # lookup, so it may answer instead.
                out["replanned"] = True
                messages.extend(_results([_unreadable(first.malformed)],
                                         "Or answer in text, if no tool is needed." if lookups is not None else
                                         "Make the plan first: one sentence for the owner, and the steps in "
                                         "order." if planning else "Make the new note with the create_note tool."))
                first = ask(tools, think, temperature, first_predict)
                continue
            if plans or edits:
                break
            answer = first.content.strip() or next((_summary(c) for c in first.calls if c["name"] == "done"), "")
            if not (editable and claimed is None and not out["stopped"] and claims_edit(answer)):
                return answered(answer or claimed or "")   # a correction that ended with no text: the claim
            # It says it changed the note and changed nothing: told so, once, as a refusal is, in
            # a call of its own (the text streamed so far is reset, as for any new call).
            claimed, out["claimed_edit"] = answer, "corrected"
            messages.extend(_results([], CLAIMED_EDIT))
            first = ask(tools, think, temperature, first_predict)
        args = plans[0]["arguments"] if plans and isinstance(plans[0]["arguments"], dict) else {}
        steps += _steps(args.get("steps"))[:MAX_STEPS]
        intro = str(args.get("intro") or "").strip() if plans else first.content.strip()
        # A plan written as prose beside the first changes: a list naming more than the reply did
        # (a list of as many is a recap). The first reply's edit calls are its first steps.
        made = [c for c in edits if c["name"] in step_tools]
        listed = _listed_plan(first.content) if edits and not plans and note is not None else None
        covered = 1
        if listed and len(listed[1]) > len(made):
            intro, written = listed
            steps += written
            covered = len(made)
        elif made and not steps:        # edits with no plan, or with an empty one: a one-step run
            steps.append(ONE_REPLY)
        intro, shown = plain(intro), [] if steps == [ONE_REPLY] else [plain(step) for step in steps]
        out.update(kind="edit", plan={"intro": intro, "steps": shown},
                   outline=_outline(args) if note is not None else None)
        on_edit("start", {"before_text": before_text})
        on_edit("plan", {"intro": intro, "steps": shown, "outline": out["outline"]})
        if not steps:
            out["stopped"] = "empty plan"
            return finish()

        results, in_row = ["ok: plan accepted"], 0
        ran = True

        def step(instruction: str, number: int):
            """One model call for one step, its tool calls applied in order, with the
            note's map as it is now."""
            sections = note.sections() if note is not None else ""
            now = f"\n\nSections now:\n{sections}" if sections else ""
            sent = _results(results, instruction + now)
            # Every earlier call's arguments and the map are in this prompt: checked before the
            # call, so the run stops with what landed rather than on the server's HTTP 400.
            if fits is not None and not fits([*messages, *sent], []):
                out["stopped"] = "error: the conversation no longer fits the model's window"
                raise _Stopped
            messages.extend(sent)
            try:
                reply = ask(tools, False, STEP_TEMPERATURE, STEP_NUM_PREDICT, None)    # as measured
            except _Stopped:
                # An instruction no call answered is never the turn's last word: the turns after
                # it would replay it just before the owner's next question. finish() closes the
                # turn with these results instead.
                del messages[-len(sent):]
                raise
            return reply, apply_calls(reply.calls, number)

        def land(name: str, args, number: int) -> tuple[dict, str]:
            change_id = f"c{len(out['changes']) + 1}"
            if name == "create_note":
                if not isinstance(args, dict):
                    raise blocks.ToolError("the arguments must be an object", "args")
                made = create(args.get("path"), args.get("markdown"))
                return ({"id": change_id, "step": number, "op": "create", "label": f"Created {made['path']}",
                         "needs": [], "path": made["path"], "text": made["text"]}, f"created {made['path']}")
            change, said = edits_mod.apply(note, name, args, change_id=change_id, step=number, only=only)
            return asdict(change), said

        def apply_calls(calls: list[dict], number) -> int:
            """`number`: the step each call belongs to — one for all, or one per call."""
            nonlocal results, in_row
            results, landed, refused = [], 0, False
            for index, call in enumerate(calls):
                out["calls"] += 1
                name = call["name"]
                at = number[index] if isinstance(number, list) else number
                # The work is finished: this step's calls stand, no more steps. Only where done is
                # offered (a new note); elsewhere it is refused like any tool not offered.
                if name == "done" and "done" in tools:
                    out.update(summary=plain(_summary(call)), finished_early=True)
                    break
                if name in barred:          # no note it may change: refused, and counted
                    results.append(bar(name, at))
                    refused, in_row = True, in_row + 1
                    if in_row >= MAX_REFUSALS:
                        out["stopped"] = out["stopped"] or "refusals"
                        break
                    continue
                if name == "plan":          # the plan restated: answered, and neither a refusal nor a change
                    results.append("ok: the plan is already set; make this step's changes")
                    continue
                if out["calls"] > MAX_CALLS:
                    out["stopped"] = out["stopped"] or "call limit"
                    refused = True
                    break
                if name in looks:           # answered; neither a refusal nor a change
                    results.append(look(call, results))
                    continue
                # Where the call points, read before it lands and moves the note's blocks.
                aimed = current["target"] and note is not None and bool(
                    _places(note, call.get("arguments")) & current["target"])
                try:
                    if name not in step_tools:
                        raise blocks.ToolError(f"{name} is not available now", "tool")
                    change, said = land(name, call.get("arguments") or {}, at)
                except blocks.ToolError as exc:
                    out["refusals"].append({"step": at, "tool": name, "code": exc.code})
                    results.append(f"refused: {exc}")
                    refused, in_row = True, in_row + 1
                    if in_row >= MAX_REFUSALS:
                        out["stopped"] = out["stopped"] or "refusals"
                        break
                    continue
                out["changes"].append(change)
                draft = call.get("draft")
                if draft:                   # the change takes its draft's place
                    drafts.landed(draft)
                on_edit("change", {**change, "draft": draft} if draft else change)
                results.append(f"ok: {said}")
                landed, in_row = landed + 1, 0
                current["hit"] = current["hit"] or aimed
            if drafts:                      # refused, or never reached
                drafts.end()
            if current["k"] is not None:
                current["landed"] += landed
                current["refused"] = refused
            return landed

        def instruction(k: int) -> str:
            if steps[k] == ONE_REPLY:   # only ever a retry: the first reply's change was refused
                return "Make your change again, fixing what was refused."
            if current["landed"] and current["target"] is not None and not current["hit"]:
                named = ", ".join(m.group() for m in _TARGET.finditer(steps[k]))
                return (f"Step {k + 1} of {len(steps)}: {steps[k]}\nYour changes were not in {named}, where "
                        "this step is. Make this step's change there now.")
            return f"Step {k + 1} of {len(steps)}: {steps[k]}\nMake this step's changes now."

        k, retried, pending, again = 0, False, first if edits else None, False
        # The first reply's edits land even when that reply crossed the token budget: they are
        # decoded and paid for. The run stops after them.
        while k < len(steps) and (not out["stopped"] or pending is not None):
            if not retried and not again:
                open_step(k, covered if pending else 1)
            again = False
            from_first = pending is not None
            if pending:                 # the first reply already holds the first steps' calls
                reply, pending = pending, None
                numbers, m = [], 0
                for call in edits:
                    numbers.append(min(m, covered - 1) + 1)
                    m += call["name"] in step_tools
                landed = out["first_call_edits"] = apply_calls(edits, numbers)
                if plans:               # where the plan was: the template pairs results with calls by order
                    at = first.calls.index(plans[0])
                    at = min(sum(c not in plans for c in first.calls[:at]), len(results))
                    results = results[:at] + ["ok: plan accepted"] + results[at:]
            else:
                reply, landed = step(instruction(k), k + 1)
            if out["stopped"]:
                break
            if out["finished_early"]:
                k = out["steps_done"] = k + current["count"]
                break
            acted = [c for c in reply.calls if c["name"] != "plan"]
            if acted and not landed and all(c["name"] in looks for c in acted):
                again = True                # it read first: the same step again, with what it found
                continue
            if reply.malformed and not acted:
                results = [_unreadable(reply.malformed)]
            elif not acted:
                out["empty_steps"] += 1
            if (acted or reply.malformed) and not landed and not retried:
                retried = True              # every call refused or unreadable: the same step once more, with why
                current["count"] = 1        # (the steps after it run as their own)
                continue
            if landed and current["target"] is not None and not current["hit"] and not retried and not from_first:
                retried = True              # changes, none where the step said: once more, named (`instruction`)
                out["corrections"] += 1
                continue
            span = current["count"]
            close_step()
            k = out["steps_done"] = k + span
            retried = False
        close_step()

        if not out["stopped"] and not out["finished_early"]:
            n = len(out["changes"])
            out["summary"] = intro or f"Done: {n} change{'' if n == 1 else 's'}"
    except _Stopped:
        if out["kind"] == "answer" and claimed is not None:
            if messages and messages[-1] == {"role": "user", "content": CLAIMED_EDIT}:
                messages.pop()          # never answered: not the last word of a turn replayed later
            return answered(claimed)    # the corrective call never answered: the claim stands, flagged
        if out["kind"] == "answer":     # no run started, and no answer either
            if failed:
                raise failed[-1]
            raise CopilotError("the turn was stopped before it was answered")
    return finish()


def _note_text(vault: Path, path: str) -> str:
    """The open note from disk, when the editor's text was not sent."""
    try:
        text = edits_mod._read(Path(vault) / path)
    except (OSError, UnicodeDecodeError) as exc:
        raise CopilotError("the open note could not be read; refresh the sidebar") from exc
    if "\r" in text or text.startswith("﻿"):
        raise CopilotError("this note uses Windows line endings or a byte-order mark; edit it in Obsidian")
    return text


def _index_of_u16(text: str, units: int) -> int | None:
    """The index into `text` of an offset in UTF-16 units (the editor's), or None when no
    character of `text` starts there."""
    encoded = text.encode("utf-16-le")
    if not 0 <= 2 * units <= len(encoded):
        return None
    try:
        return len(encoded[:2 * units].decode("utf-16-le"))
    except UnicodeDecodeError:          # inside a character outside the BMP
        return None


def _selected(note: blocks.Note, text: str, selection: str, skill: skills_mod.Skill,
              selection_from: int | None = None) -> set[str]:
    """The blocks a selection touches: the only ones a selection skill may change. It is where
    the editor says it starts (`selection_from`): the same words can be in a note twice. Without
    that, or when the words are not there, they are found, if the note has them once."""
    chosen = (selection or "").strip()
    if not chosen:
        raise CopilotError(f"/{skill.name} works on selected text: select some in the note first")
    start = _index_of_u16(text, selection_from) if selection_from is not None else None
    if start is not None and text.startswith(selection, start):
        start += len(selection) - len(selection.lstrip())
    elif (count := text.count(chosen)) > 1:
        raise CopilotError(f"the selected text appears {count} times in the note; select a little more around it")
    elif not count:
        raise CopilotError("the selected text is not in the note as it is now; select it again")
    else:
        start = text.find(chosen)
    end, pos, found = start + len(chosen), 0, set()
    for block in note.blocks:
        if pos < end and start < pos + len(block.text):
            found.add(block.handle)
        pos += len(block.text)
    return found


def _facts(out: dict, run: dict) -> dict:
    """An editing run as the trace keeps it: machine facts, never the note's words."""
    return {"steps_planned": len(run["plan"]["steps"]), "steps_done": run["steps_done"],
            "calls": out["calls"], "model_calls": len(out["timing"]),
            "refusals": [item["code"] for item in out["refusals"]], "malformed": len(out["malformed"]),
            "empty_steps": out["empty_steps"], "changes": len(out["changes"]),
            "first_call_edits": out["first_call_edits"], "replanned": out["replanned"],
            "retries": out["retries"], "stopped": out["stopped"], "finished_early": out["finished_early"],
            "outline_met": out["outline_met"], "outline_details": out["outline_details"],
            "corrections": out["corrections"], "steps_missed": out["steps_missed"],
            "draft_failures": out.get("draft_failures", 0),
            "first_temperature": out["first_temperature"], "timing": out["timing"]}
