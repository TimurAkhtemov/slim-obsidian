/* generated from src/ by npm run build; do not edit */
"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// src/chat/images.js
var require_images = __commonJS({
  "src/chat/images.js"(exports2, module2) {
    "use strict";
    var MAX_COPILOT_IMAGES = 3;
    var MAX_COPILOT_IMAGE_BYTES = 2e6;
    var MAX_COPILOT_IMAGE_INPUT_BYTES = 2e7;
    var MAX_COPILOT_IMAGE_EDGE = 1600;
    var COPILOT_IMAGE_TYPES = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/webp"]);
    function imageBytes(data) {
      return Buffer.byteLength(String(data || ""), "base64");
    }
    function imageName(name, mime) {
      const safe = String(name || "image").replace(/\\/g, "/").split("/").pop().slice(0, 120);
      const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
      return `${safe.replace(/\.[^.]+$/, "") || "image"}.${ext}`;
    }
    function loadBrowserImage(source) {
      return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("This image could not be decoded."));
        image.src = source;
      });
    }
    async function resizeCopilotImage(file) {
      const mime = String(file?.type || "").toLowerCase();
      if (!COPILOT_IMAGE_TYPES.has(mime)) throw new Error("Use a PNG, JPEG, or WebP image.");
      if (!Number.isFinite(file.size) || file.size <= 0) throw new Error("This image is empty.");
      if (file.size > MAX_COPILOT_IMAGE_INPUT_BYTES) throw new Error("Images must be 20 MB or smaller before resizing.");
      const buffer = Buffer.from(await file.arrayBuffer());
      const original = `data:${mime};base64,${buffer.toString("base64")}`;
      const image = await loadBrowserImage(original);
      if (Math.max(image.naturalWidth, image.naturalHeight) <= MAX_COPILOT_IMAGE_EDGE && buffer.length <= MAX_COPILOT_IMAGE_BYTES) {
        return {
          name: imageName(file.name, mime),
          mime,
          data: original.split(",")[1],
          preview: original,
          bytes: buffer.length
        };
      }
      let scale = Math.min(1, MAX_COPILOT_IMAGE_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const quality = Math.max(0.65, 0.9 - attempt * 0.07);
        const resized = canvas.toDataURL("image/jpeg", quality);
        const data = resized.split(",")[1];
        const bytes = imageBytes(data);
        if (bytes <= MAX_COPILOT_IMAGE_BYTES) {
          return {
            name: imageName(file.name, "image/jpeg"),
            mime: "image/jpeg",
            data,
            preview: resized,
            bytes
          };
        }
        scale *= 0.8;
      }
      throw new Error("The image is still over 2 MB after resizing. Crop it and try again.");
    }
    module2.exports = {
      MAX_COPILOT_IMAGES,
      MAX_COPILOT_IMAGE_BYTES,
      MAX_COPILOT_IMAGE_INPUT_BYTES,
      MAX_COPILOT_IMAGE_EDGE,
      COPILOT_IMAGE_TYPES,
      imageBytes,
      imageName,
      loadBrowserImage,
      resizeCopilotImage
    };
  }
});

// src/chat/text.js
var require_text = __commonJS({
  "src/chat/text.js"(exports2, module2) {
    "use strict";
    function threadRows(threads) {
      return [...threads || []].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    }
    function shortDate(value) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    function relativeDate(value, now = Date.now()) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "";
      const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const days = Math.round((day(new Date(now)) - day(date)) / 864e5);
      if (days === 0) return "Today";
      if (days === 1) return "Yesterday";
      if (days > 1 && days < 7) return `${days} days ago`;
      return shortDate(value);
    }
    function folderOf(path) {
      return String(path || "").split("/").slice(0, -1).join("/");
    }
    function pathStem(path) {
      const name = String(path || "").split("/").pop() || "";
      return name.replace(/\.md$/i, "");
    }
    function groupCitations(citations) {
      const groups = /* @__PURE__ */ new Map();
      for (const citation of citations || []) {
        const key = citation.source_id || citation.path;
        if (!groups.has(key)) {
          groups.set(key, {
            source_id: citation.source_id,
            path: citation.path,
            title: citation.title || pathStem(citation.path),
            ns: []
          });
        }
        groups.get(key).ns.push(citation.n);
      }
      return [...groups.values()];
    }
    function sha256Hex(text) {
      return require("crypto").createHash("sha256").update(String(text), "utf8").digest("hex");
    }
    function slashQuery(draft) {
      const match = /^\/([a-z0-9-]*)$/.exec(String(draft || ""));
      return match ? match[1] : null;
    }
    function mentionQuery(draft, caret) {
      const text = String(draft || "");
      const end = Number.isInteger(caret) ? caret : text.length;
      const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, end));
      return match ? { query: match[1], from: end - match[1].length - 1 } : null;
    }
    var MAX_MENTIONS = 20;
    function mentionMatches(query, files, folders) {
      const needle = String(query || "").toLowerCase();
      const rank = (kind) => (paths) => (paths || []).filter((p) => String(p).toLowerCase().includes(needle)).sort((a, b) => a.length - b.length || a.localeCompare(b)).map((path) => ({ kind, path }));
      return [...rank("folder")(folders), ...rank("note")(files)].slice(0, MAX_MENTIONS);
    }
    function matchSkills(skills, query) {
      if (query === null || query === void 0) return [];
      return (skills || []).filter((skill) => skill.name.startsWith(query)).slice(0, 8);
    }
    function inputsText(inputs) {
      if (!inputs) return "";
      const parts = [];
      const used = inputs.used?.length || 0;
      if (used) parts.push(`Read ${used} note${used === 1 ? "" : "s"}${inputs.selection ? " and your selection" : ""}`);
      else if (inputs.selection) parts.push("Read your selection");
      if (inputs.dropped?.length) parts.push(`${inputs.dropped.length} left out (too long together)`);
      if (inputs.cut?.length) parts.push(`${inputs.cut.length} cut to fit`);
      if (inputs.skipped?.length) parts.push(`${inputs.skipped.length} without that section`);
      for (const name of inputs.missing || []) parts.push(`[[${name}]] not found`);
      return parts.join(" \xB7 ");
    }
    function editorSelection(app, path) {
      const recent = app?.workspace?.getMostRecentLeaf?.();
      const leaves = app?.workspace?.getLeavesOfType?.("markdown") || [];
      for (const leaf of recent && leaves.includes(recent) ? [recent, ...leaves] : leaves) {
        const view = leaf.view;
        if (view?.file?.path !== path || view.getMode?.() === "preview") continue;
        if (typeof view.editor?.getSelection !== "function") continue;
        const text = view.editor.getSelection();
        if (!text) continue;
        const at = view.editor.getCursor?.("from");
        const from = at ? view.editor.posToOffset?.(at) : void 0;
        return { text: text.slice(0, MAX_SELECTION_CHARS), ...Number.isInteger(from) ? { from } : {} };
      }
      return { text: "" };
    }
    var MAX_SELECTION_CHARS = 2e4;
    var MAX_EDIT_CHARS = 4e5;
    function looksLikeMath(inner) {
      const text = inner.trim();
      return text.length > 0 && (/\\[A-Za-z]|[=^_+{}<>]|\d\s*[*/-]\s*\d/.test(text) || /^[A-Za-z]$/.test(text));
    }
    function normalizeMath(markdown) {
      const parts = String(markdown || "").split(/(```[\s\S]*?```|`[^`\n]*`)/);
      return parts.map((part, index) => index % 2 ? part : part.replace(/\\\[([\s\S]*?)\\\](?!\()/g, (match, inner) => looksLikeMath(inner) ? `$$${inner}$$` : match).replace(/\\\((.*?)\\\)(?!\()/g, (match, inner) => looksLikeMath(inner) ? `$${inner}$` : match)).join("");
    }
    var LIVE_RENDER_MS = 350;
    var EFFORTS = ["off", "low", "medium", "high"];
    function effortOf(value) {
      return EFFORTS.includes(value) ? value : "medium";
    }
    function effortLabel(effort) {
      return effortOf(effort)[0].toUpperCase() + effortOf(effort).slice(1);
    }
    var EFFORT_HINTS = { off: "fastest", low: "quick thinking", medium: "default", high: "most thorough" };
    var TOOL_ICONS = { search: "search", read_note: "file-text", list_folder: "folder", find_notes: "filter" };
    var TOOL_VERBS = { search: "Searched", read_note: "Read", list_folder: "Listed", find_notes: "Found" };
    function toolIcon(tool) {
      return tool?.refused ? "circle-slash" : TOOL_ICONS[tool?.name] || "dot";
    }
    function toolSummary(tools) {
      const counts = /* @__PURE__ */ new Map();
      let refused = 0;
      for (const tool of tools || []) {
        if (tool?.refused) {
          refused += 1;
          continue;
        }
        const verb = TOOL_VERBS[tool?.name] || "Used";
        counts.set(verb, (counts.get(verb) || 0) + 1);
      }
      const parts = [...counts].map(([verb, n]) => `${verb} ${n}`);
      if (refused) parts.push(`${refused} refused`);
      return parts.join(" \xB7 ");
    }
    function turnEffort(turn) {
      if (EFFORTS.includes(turn?.effort)) return turn.effort;
      return turn?.mode === "deep" ? "high" : "medium";
    }
    function metaText(turn) {
      const label = effortLabel(turnEffort(turn));
      const ms = Number(turn?.timing?.total_ms);
      return Number.isFinite(ms) && ms > 0 ? `${label} \xB7 ${Math.max(1, Math.round(ms / 1e3))} s` : label;
    }
    function stageLine(stage, since, now) {
      const seconds = since ? Math.floor((now - since) / 1e3) : 0;
      return `${stage || "Working"}\u2026${seconds >= 1 ? ` ${seconds} s` : ""}`;
    }
    function starters(noteOpen) {
      return [
        { label: "Summarize this note", text: "Summarize this note" },
        { label: "What's in my notes about \u2026", text: "What's in my notes about " },
        noteOpen ? { label: "Tidy this note", text: "Tidy this note" } : { label: "Find a note about \u2026", text: "Find a note about " }
      ];
    }
    function titleFromQuestion(question) {
      const title = question.trim().replace(/\s+/g, " ");
      return title.length > 60 ? `${title.slice(0, 57)}...` : title || "Conversation";
    }
    function threadId() {
      return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    }
    function cancelledError() {
      const error = new Error("Cancelled");
      error.name = "AbortError";
      return error;
    }
    function runCounts(run) {
      const landed = (run.changes || []).filter((change) => !change.part_of && !["skipped", "failed", "creating"].includes(change.state));
      const undone = run.restored ? landed.length : landed.filter((change) => change.state === "undone" || change.state === "trashed").length;
      return { landed, undone };
    }
    function historyText(turn) {
      if (turn?.role === "you") return turn.note ? `(on ${turn.note}) ${turn.text}` : turn.text;
      const run = turn?.turn?.edit_run;
      if (turn?.role !== "slim") return turn?.text;
      const line = turnLine(turn.turn);
      const said = run ? runText(run) : turn.text;
      return line ? `${said}
${line}` : said;
    }
    function runText(run) {
      const { landed, undone } = runCounts(run);
      const steps = run.plan?.steps || [];
      return `[Changed the note: ${run.plan?.intro || run.summary || "no plan"}${steps.length ? `; steps: ${steps.join("; ")}` : ""}; ${landed.length} change${landed.length === 1 ? "" : "s"}, ${undone} undone${run.stopped && steps.length ? `; stopped after ${run.steps_done || 0} of ${steps.length} steps` : ""}]`;
    }
    function turnLine(turn) {
      const parts = [];
      const looked = [...new Set((turn?.citations || []).map((cited) => cited?.path).filter(Boolean))];
      if (looked.length) parts.push(`looked at: ${looked.join(", ")}`);
      const run = turn?.edit_run;
      if (run) {
        const { landed } = runCounts(run);
        const edited = landed.filter((change) => change.op !== "create");
        const made = landed.filter((change) => change.op === "create" && change.path).map((change) => change.path);
        if (edited.length && run.path) parts.push(`edited: ${run.path} (${edited.length} change${edited.length === 1 ? "" : "s"})`);
        if (made.length) parts.push(`made: ${made.join(", ")}`);
      }
      return parts.join(" \xB7 ");
    }
    var STOPPED_BECAUSE = {
      refusals: "its changes kept being refused",
      "call limit": "it reached its limit of calls",
      "token budget": "it reached its output budget",
      "empty plan": "the plan had no steps"
    };
    function stepsLeft(run, steps) {
      const done = run.stopped ? Math.min(run.steps_done || 0, steps.length) : steps.length;
      const states = run.step_states || [];
      const left = steps.flatMap((step, i) => i >= done || states[i] === "skipped" ? [step] : states[i] === "partial" ? [`the rest of ${step}`] : []);
      return { done, left, list: left.length < 2 ? left.join("") : `${left.slice(0, -1).join(", ")} and ${left.at(-1)}` };
    }
    function editOutcome(run) {
      const steps = run.plan?.steps || [];
      const { landed } = runCounts(run);
      if (!run.stopped) {
        const { left: left2, list: list2 } = stepsLeft(run, steps);
        if (left2.length && landed.length) {
          const finished = (run.step_states || []).filter((state) => state === "done").length;
          return `Done ${finished} of ${steps.length} step${steps.length === 1 ? "" : "s"}. Not done: ${list2}.`;
        }
        const said = run.summary && run.summary !== run.plan?.intro ? run.summary : "";
        if (!said) return landed.length ? "Done." : "Done. Nothing needed changing.";
        return /^done\b/i.test(said) ? said : `Done: ${said}`;
      }
      const why = run.stopped === "stopped" ? "" : STOPPED_BECAUSE[run.stopped] || String(run.stopped).replace(/^error: /, "");
      if (!landed.length) return `Stopped before changing anything${why ? `: ${why}` : ""}.`;
      if (!steps.length) return `Stopped${why ? `: ${why}` : ""}.`;
      const { done, left, list } = stepsLeft(run, steps);
      return `Stopped after ${done} of ${steps.length} step${steps.length === 1 ? "" : "s"}${why ? `: ${why}` : ""}.${left.length ? ` Not done: ${list}.` : ""}`;
    }
    module2.exports = {
      threadRows,
      shortDate,
      relativeDate,
      folderOf,
      pathStem,
      groupCitations,
      sha256Hex,
      slashQuery,
      matchSkills,
      mentionQuery,
      mentionMatches,
      inputsText,
      editorSelection,
      MAX_SELECTION_CHARS,
      MAX_EDIT_CHARS,
      looksLikeMath,
      normalizeMath,
      LIVE_RENDER_MS,
      EFFORTS,
      EFFORT_HINTS,
      effortOf,
      effortLabel,
      turnEffort,
      metaText,
      stageLine,
      toolIcon,
      toolSummary,
      starters,
      titleFromQuestion,
      threadId,
      cancelledError,
      runCounts,
      historyText,
      STOPPED_BECAUSE,
      editOutcome
    };
  }
});

// src/chat/dom.js
var require_dom = __commonJS({
  "src/chat/dom.js"(exports2, module2) {
    "use strict";
    var { setIcon } = require("obsidian");
    function clear(element) {
      if (element.empty) element.empty();
      else while (element.firstChild) element.removeChild(element.firstChild);
    }
    function create(parent, tag, cls, text) {
      const options = {};
      if (cls) options.cls = cls;
      if (text !== void 0) options.text = text;
      if (parent.createEl) return parent.createEl(tag, options);
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== void 0) node.textContent = text;
      parent.appendChild(node);
      return node;
    }
    function icon(el, name) {
      if (typeof setIcon === "function") setIcon(el, name);
      return el;
    }
    function glyphIcon(el, name, glyph) {
      if (typeof setIcon === "function") setIcon(el, name);
      if (!el.querySelector?.("svg")) el.textContent = glyph;
      return el;
    }
    function iconButton(parent, icon2, label, cls = "clickable-icon") {
      const button = create(parent, "button", cls);
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
      if (typeof setIcon === "function") setIcon(button, icon2);
      else button.textContent = label;
      return button;
    }
    function autoGrow(input, max = 180) {
      if (!input || !input.style) return;
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight || 0, max)}px`;
    }
    function atBottom(element) {
      return element.scrollHeight - element.scrollTop - element.clientHeight <= 40;
    }
    function composing(event) {
      return Boolean(event?.isComposing || event?.keyCode === 229);
    }
    module2.exports = { clear, create, icon, glyphIcon, iconButton, autoGrow, atBottom, composing };
  }
});

// src/chat/render.js
var require_render = __commonJS({
  "src/chat/render.js"(exports2, module2) {
    "use strict";
    var { MarkdownRenderer, MarkdownRenderChild } = require("obsidian");
    var {
      threadRows,
      relativeDate,
      folderOf,
      pathStem,
      groupCitations,
      slashQuery,
      matchSkills,
      inputsText,
      normalizeMath,
      LIVE_RENDER_MS,
      EFFORTS,
      EFFORT_HINTS,
      effortLabel,
      metaText,
      stageLine,
      toolIcon,
      toolSummary,
      starters
    } = require_text();
    var { clear, create, icon, iconButton, autoGrow, atBottom, composing } = require_dom();
    var INPUT_MAX_PX = 240;
    module2.exports = {
      renderSlash() {
        const menu = this.el?.slash;
        if (!menu) return;
        clear(menu);
        this.el.slashSelected = null;
        const hits = this.slashDismissed ? [] : matchSkills(this.skills, slashQuery(this.draft));
        menu.hidden = !hits.length;
        if (!hits.length) {
          this.slashIndex = 0;
          return;
        }
        const idx = Math.min(Math.max(0, this.slashIndex || 0), hits.length - 1);
        this.slashIndex = idx;
        hits.forEach((skill, i) => {
          const cls = `slim-slash-item${skill.error ? " is-broken" : ""}${i === idx ? " is-selected" : ""}`;
          const item = create(menu, "button", cls);
          if (i === idx) this.el.slashSelected = item;
          create(item, "span", "slim-slash-name", `/${skill.name}`);
          create(item, "small", "slim-slash-about", skill.error ? `Broken: ${skill.error}` : skill.description || "");
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = () => {
            if (!skill.error) this.pickSkill(skill);
          };
        });
      },
      // The `@` picker: one line per note or folder, its title (a folder's name, with the folder icon)
      // on the left and its parent folder faint on the right, the chosen row highlighted.
      renderMention() {
        const menu = this.el?.mention;
        if (!menu) return;
        clear(menu);
        this.el.mentionSelected = null;
        const hits = this.mentionDismissed ? [] : this.mentionHits();
        menu.hidden = !hits.length;
        if (!hits.length) {
          this.mentionIndex = 0;
          return;
        }
        const idx = Math.min(Math.max(0, this.mentionIndex || 0), hits.length - 1);
        this.mentionIndex = idx;
        hits.forEach((hit, i) => {
          const item = create(menu, "button", `slim-mention-item${i === idx ? " is-selected" : ""}`);
          if (i === idx) this.el.mentionSelected = item;
          item.setAttribute("title", hit.path);
          const parts = hit.path.split("/");
          const name = create(item, "span", "slim-mention-label");
          if (hit.kind === "folder") icon(create(name, "span", "slim-mention-icon"), "folder");
          create(name, "span", "slim-mention-name", hit.kind === "folder" ? parts.at(-1) : pathStem(hit.path));
          if (parts.length > 1) create(item, "span", "slim-mention-path", parts.slice(0, -1).join("/"));
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = () => this.pin(hit);
        });
      },
      imageURL(threadId, imageId) {
        const port = this.plugin.settings?.port || 7546;
        return `http://127.0.0.1:${port}/api/copilot/image?thread=${encodeURIComponent(threadId)}&id=${encodeURIComponent(imageId)}`;
      },
      // The transcript sticks to its bottom while anything grows it (tokens, lookups, steps, Markdown
      // landing late), unless the owner scrolled up: only their scrolling unsticks it (`onscroll`),
      // and sending or opening a chat sticks it again. Scrolled up, the ↓ button offers the way back.
      // Deciding by "was it at the bottom before this growth" failed: one growth that skipped the
      // check (lookup rows) left it 166px up, and from then on nothing followed (2026-11-14).
      follow(transcript = this.el?.transcript) {
        if (!transcript) return;
        if (this.stuck) {
          transcript.scrollTop = transcript.scrollHeight;
          this.el.lastTop = transcript.scrollTop;
        }
        if (this.el?.jump) this.el.jump.hidden = this.stuck;
      },
      // Per-token updates touch two live nodes. A full render() per delta tore the whole view
      // down ~40 times a second: the transcript's scroll position reset to the top on every
      // token, the composer lost focus per keystroke, and a hand-expanded group snapped shut.
      renderDelta() {
        if (!this.el) {
          this.render();
          return;
        }
        if (!this.el.liveText) return;
        this.el.liveText.textContent = this.streamingText;
        this.follow();
        this.scheduleLiveRender();
      },
      // Markdown while it streams: plain text shows until the first rendered swap, then a detached
      // render replaces the visible node at most every LIVE_RENDER_MS. The version guard drops a
      // slow render that resolves after a newer one; the turn event's full render is the final word.
      scheduleLiveRender() {
        if (this.liveRenderTimer || !this.el?.liveText) return;
        const wait = Math.max(0, LIVE_RENDER_MS - (Date.now() - this.liveRenderedAt));
        this.liveRenderTimer = setTimeout(() => {
          this.liveRenderTimer = null;
          this.renderLive();
        }, wait);
      },
      stopLiveRender() {
        if (this.liveRenderTimer) clearTimeout(this.liveRenderTimer);
        this.liveRenderTimer = null;
        this.liveRenderVersion += 1;
        for (const host of this.liveHosts || []) this.removeChild?.(host);
        this.liveHosts = /* @__PURE__ */ new Set();
      },
      // Each live pass renders under its own child component, dropped with its buffer: a long
      // answer is ~170 passes, and post-processor children registered on the shared mdHost would
      // otherwise pile up until the turn's full render.
      liveHost(buffer) {
        if (!MarkdownRenderChild || typeof this.addChild !== "function") return void 0;
        const host = this.addChild(new MarkdownRenderChild(buffer));
        (this.liveHosts ||= /* @__PURE__ */ new Set()).add(host);
        return host;
      },
      dropLive(buffer, host) {
        buffer?.remove?.();
        if (host) {
          this.removeChild?.(host);
          this.liveHosts?.delete(host);
        }
      },
      renderLive() {
        const el = this.el;
        if (!el?.liveText || !this.sending) return;
        const version = ++this.liveRenderVersion;
        this.liveRenderedAt = Date.now();
        const buffer = create(el.live, "div", "slim-message-text slim-rendered-markdown");
        buffer.hidden = true;
        const host = this.liveHost(buffer);
        return this.renderMarkdown(buffer, this.streamingText, host).then(() => {
          if (version !== this.liveRenderVersion || this.el !== el || !el.liveText || !this.sending) {
            this.dropLive(buffer, host);
            return;
          }
          this.dropLive(el.liveRendered, el.liveHost);
          el.liveRendered = buffer;
          el.liveHost = host;
          buffer.hidden = false;
          el.liveText.hidden = true;
          this.follow(el.transcript);
        }).catch((e) => console.error("[slim] live render", e));
      },
      // The turn's lookups, a compact row each (an icon for what it did, its label, one line): drawn
      // live as each one ran (`liveTools`), and folded under one summary row once the turn is saved.
      fillTools(list, tools) {
        clear(list);
        list.hidden = !tools?.length;
        for (const tool of tools || []) {
          const label = String(tool.label || tool.name || "");
          const item = create(list, "li", `slim-step slim-tool${tool.refused ? " is-refused" : ""}`);
          item.setAttribute("title", label);
          icon(create(item, "span", "slim-step-icon"), toolIcon(tool));
          create(item, "span", "slim-step-text", label);
        }
        return list;
      },
      // A row that folds a list away under it, open or shut per turn across renders. The chevron
      // turns with aria-expanded.
      foldable(toggle, list, opened, key) {
        const show = (open) => {
          list.hidden = !open;
          toggle.setAttribute("aria-expanded", String(open));
        };
        show(opened.has(key));
        toggle.onclick = () => {
          if (opened.has(key)) opened.delete(key);
          else opened.add(key);
          show(opened.has(key));
        };
      },
      // A finished turn's lookups: one summary row ("Searched 2 · Read 1"), the rows under it.
      renderToolGroup(message, turn, tools) {
        const group = create(message, "div", "slim-tool-group");
        const toggle = create(group, "button", "slim-tool-summary");
        const kinds = new Set(tools.map((tool) => toolIcon(tool)));
        icon(create(toggle, "span", "slim-step-icon"), kinds.size === 1 ? [...kinds][0] : "list");
        create(toggle, "span", "slim-tool-summary-text", toolSummary(tools));
        icon(create(toggle, "span", "slim-chevron"), "chevron-right");
        const list = this.fillTools(create(group, "ul", "slim-steps slim-tools"), tools);
        this.foldable(toggle, list, this.toolsOpen, turn);
        return group;
      },
      // The notes an answer drew on: "N sources" with stacked file icons; open, a title per note,
      // its folder faint on the right, each opening the note.
      renderSources(message, turn, sources) {
        const box = create(message, "div", "slim-sources");
        const toggle = create(box, "button", "slim-sources-toggle");
        const stack = create(toggle, "span", "slim-sources-stack");
        for (let i = 0; i < Math.min(3, sources.length); i++) icon(create(stack, "span", "slim-sources-file"), "file-text");
        create(toggle, "span", "slim-sources-count", `${sources.length} source${sources.length === 1 ? "" : "s"}`);
        icon(create(toggle, "span", "slim-chevron"), "chevron-right");
        const list = create(box, "div", "slim-sources-list");
        for (const source of sources) {
          const row = create(list, "button", "slim-source");
          row.setAttribute("title", source.path);
          create(row, "span", "slim-source-title", source.title);
          const folder = folderOf(source.path);
          if (folder) create(row, "span", "slim-source-path", folder);
          row.onclick = () => this.openFile(source.path);
        }
        this.foldable(toggle, list, this.sourcesOpen, turn);
      },
      renderTools() {
        if (this.el?.liveEdit) this.renderEdit();
        else if (this.el?.liveTools) {
          this.fillTools(this.el.liveTools, this.liveTools);
          this.follow();
        } else if (!this.el || this.streamOnScreen()) this.renderSoon();
      },
      // The turn streaming now is the one on screen. Off screen, its events redraw nothing: a full
      // render per lookup took the focus from the history search and moved the composer's caret.
      streamOnScreen() {
        return this.sending && !this.showThreads && this.turns === this.streamingTurns;
      },
      renderStage() {
        if (!this.el) {
          this.render();
          return;
        }
        if (!this.el.stage) return;
        this.el.stage.textContent = stageLine(this.stage, this.stageSince, Date.now());
      },
      renderMarkdown(el, markdown, host = this.mdHost || this) {
        const text = normalizeMath(markdown);
        if (MarkdownRenderer && typeof MarkdownRenderer.render === "function") {
          return MarkdownRenderer.render(
            this.app,
            text,
            el,
            this.openNote?.path || "",
            host
          ).catch((e) => {
            console.error("[slim] render answer", e);
            el.setText?.(text);
          });
        }
        el.textContent = text;
        return Promise.resolve();
      },
      render() {
        const root = this.contentEl;
        if (!root || !root.createEl) return;
        const focused = this.composerFocused;
        const caretOf = (input, value) => input && input.value === value && Number.isInteger(input.selectionStart) ? [input.selectionStart, input.selectionEnd ?? input.selectionStart] : null;
        this.keptCaret = focused ? caretOf(this.el?.input, this.draft) : null;
        this.keptSearch = this.searchFocused ? caretOf(this.el?.search, this.threadQuery) || [this.threadQuery.length, this.threadQuery.length] : null;
        const kept = !this.stuck && this.el?.transcript ? this.el.transcript.scrollTop : null;
        clear(root);
        this.el = {};
        this.editMetas = [];
        if (this.mdHost) {
          this.removeChild(this.mdHost);
          this.mdHost = null;
        }
        if (MarkdownRenderChild && typeof this.addChild === "function") {
          this.mdHost = this.addChild(new MarkdownRenderChild(root));
        }
        root.addClass?.("slim-copilot");
        this.renderHeader(root);
        if (this.showThreads) this.renderThreadList(root);
        else this.renderTranscript(root, kept);
        this.renderComposer(root, focused);
        const search = this.keptSearch;
        if (search && this.el.search && typeof this.el.search.focus === "function") {
          this.el.search.focus();
          [this.el.search.selectionStart, this.el.search.selectionEnd] = search;
        }
      },
      // The open note shows in the composer's chips and the nearby notes (and in an empty chat's
      // starters): a note switch redraws those, not every answer of a long chat.
      renderNoteContext() {
        const holder = this.el?.context;
        if (!holder || !this.turns.length && !this.showThreads) {
          this.render();
          return;
        }
        if (this.editMetas?.some((m) => m.ref && Boolean(this.plugin.liveRunView?.(m.ref)) !== m.live)) {
          this.render();
          return;
        }
        clear(holder);
        this.el.nearby = this.el.nearbyChip = null;
        this.renderNearby(holder);
        this.renderChips(holder);
      },
      // One slim row: the chat's title, then history and new chat.
      renderHeader(root) {
        const header = create(root, "header", "slim-copilot-head");
        const name = this.showThreads ? "Chats" : this.activeThread?.title || "New chat";
        const title = create(header, "div", "slim-copilot-title", name);
        title.setAttribute("title", name);
        const tools = create(header, "div", "slim-copilot-tools");
        const history = iconButton(
          tools,
          "history",
          this.showThreads ? "Back to the chat" : "Chats",
          this.showThreads ? "clickable-icon slim-history is-active" : "clickable-icon slim-history"
        );
        history.onclick = () => {
          this.showThreads = !this.showThreads;
          this.render();
          if (this.showThreads) this.loadThreads();
        };
        const add = iconButton(tools, "square-pen", "New chat", "clickable-icon slim-new-chat");
        add.onclick = () => this.newThread();
      },
      // The notes near the open one, a popover over the conversation opened from the composer's
      // "N nearby" chip: context to reach for, not the reason the pane is open.
      renderNearby(composer) {
        const path = this.openNote?.path;
        const related = path && this.context?.source?.path === path ? this.context.related || [] : [];
        if (!related.length) return;
        const list = create(composer, "div", "slim-copilot-nearby");
        list.hidden = !this.nearbyOpen;
        this.el.nearby = list;
        create(list, "div", "slim-popover-label", "Nearby notes");
        for (const item of related) {
          const button = create(list, "button", "slim-related-note");
          button.setAttribute("title", item.path);
          create(button, "span", "", item.title || pathStem(item.path));
          create(button, "small", "", item.scope || "");
          button.onclick = () => this.openFile(item.path);
        }
      },
      // How hard the model thinks, as Pi's levels; the last one chosen is kept in the settings.
      // A menu as the <select> it replaced was: opening it puts focus on the level in use; the arrows
      // move, Enter or Space picks, Escape closes back to the button, Tab closes and moves on from it.
      renderEffortMenu(composer) {
        const menu = create(composer, "div", "slim-effort-menu");
        menu.setAttribute("role", "menu");
        menu.hidden = !this.effortOpen;
        this.el.effortMenu = menu;
        this.el.effortItems = EFFORTS.map((value, i) => {
          const item = create(menu, "button", `slim-effort-item${value === this.effort ? " is-selected" : ""}`);
          item.setAttribute("role", "menuitemradio");
          item.setAttribute("aria-checked", String(value === this.effort));
          item.setAttribute("tabindex", "-1");
          create(item, "span", "slim-effort-name", effortLabel(value));
          create(item, "small", "slim-effort-hint", EFFORT_HINTS[value]);
          item.onclick = () => this.pickEffort(value);
          item.onkeydown = (event) => this.effortKey(event, i);
          return item;
        });
      },
      effortKey(event, index) {
        const items = this.el?.effortItems || [];
        const move = (to) => {
          event.preventDefault();
          items[(to + items.length) % items.length]?.focus?.();
        };
        switch (event.key) {
          case "ArrowDown":
            return move(index + 1);
          case "ArrowUp":
            return move(index - 1);
          case "Home":
            return move(0);
          case "End":
            return move(items.length - 1);
          case "Enter":
          case " ":
            event.preventDefault();
            return this.pickEffort(EFFORTS[index]);
          case "Escape":
            event.preventDefault();
            event.stopPropagation?.();
            this.showEffortMenu(false);
            return this.el.effortButton?.focus?.();
          case "Tab":
            this.showEffortMenu(false);
            return this.el.effortButton?.focus?.();
          default:
            return void 0;
        }
      },
      pickEffort(value) {
        this.effortOpen = false;
        this.setEffort(value);
        this.render();
        this.el?.effortButton?.focus?.();
      },
      showEffortMenu(open) {
        this.effortOpen = open;
        if (this.el?.effortMenu) this.el.effortMenu.hidden = !open;
        this.el?.effortButton?.setAttribute("aria-expanded", String(open));
        if (open && this.nearbyOpen) this.showNearby(false);
        if (open) this.el?.effortItems?.[Math.max(0, EFFORTS.indexOf(this.effort))]?.focus?.();
      },
      showNearby(open) {
        this.nearbyOpen = open;
        if (this.el?.nearby) this.el.nearby.hidden = !open;
        this.el?.nearbyChip?.setAttribute("aria-expanded", String(open));
        if (open && this.effortOpen) this.showEffortMenu(false);
      },
      // The context the next question carries, as chips inside the composer: the open note (✕ leaves
      // it out of this chat), "N nearby", and the `@` pins. Small, one line each, wrapping.
      renderChips(composer) {
        const sourcePath = this.openNote?.path || "";
        const pins = this.activeThread?.pins || [];
        if (!sourcePath && !pins.length) return;
        const chips = create(composer, "div", "slim-composer-chips");
        if (sourcePath) {
          const nearby = this.context?.source?.path === sourcePath ? this.context : null;
          const off = Boolean(this.activeThread?.openNoteOff);
          const chip = create(chips, "span", `slim-ctx-chip slim-copilot-note-chip${off ? " is-off" : ""}`);
          icon(create(chip, "span", "slim-ctx-icon"), "file-text");
          const note = create(chip, "span", `slim-copilot-note${off ? " is-off" : ""}`, nearby?.source?.title || pathStem(sourcePath));
          note.setAttribute("title", sourcePath);
          const label = off ? "Include the open note again" : "Leave the open note out of this chat";
          const x = create(chip, "button", `slim-chip-x slim-copilot-note-off${off ? " is-off" : ""}`, off ? "\u21A9" : "\u2715");
          x.setAttribute("title", label);
          x.setAttribute("aria-label", label);
          x.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.toggleOpenNote();
          };
          const related = nearby?.related || [];
          if (related.length) {
            const more = create(chips, "button", "slim-ctx-chip slim-copilot-nearby-count", `${related.length} nearby`);
            more.setAttribute("aria-expanded", String(Boolean(this.nearbyOpen)));
            more.setAttribute("title", "Notes near the open one");
            this.el.nearbyChip = more;
            more.onclick = () => this.showNearby(!this.nearbyOpen);
          }
        }
        for (const pin of pins) {
          const chip = create(chips, "span", `slim-pin is-${pin.kind}`);
          chip.setAttribute("title", pin.path);
          icon(create(chip, "span", "slim-ctx-icon"), pin.kind === "folder" ? "folder" : "file-text");
          create(chip, "span", "slim-pin-name", pin.kind === "folder" ? `${pathStem(pin.path)}/` : pathStem(pin.path));
          const x = create(chip, "button", "slim-chip-x", "\u2715");
          x.setAttribute("aria-label", `Unpin ${pin.path}`);
          x.onclick = () => this.unpin(pin.path);
        }
      },
      renderComposer(root, focused) {
        const composer = create(root, "footer", "slim-copilot-composer");
        this.el.slash = create(composer, "div", "slim-slash-menu");
        this.el.mention = create(composer, "div", "slim-mention-menu");
        this.renderEffortMenu(composer);
        this.el.context = create(composer, "div", "slim-composer-context");
        this.renderNearby(this.el.context);
        this.renderChips(this.el.context);
        if (this.pendingImages.length) {
          const previews = create(composer, "div", "slim-copilot-image-previews");
          this.pendingImages.forEach((attachment, index) => {
            const item = create(previews, "div", "slim-copilot-image-preview");
            const image = create(item, "img", "");
            image.src = attachment.preview || (attachment.id && this.activeThread ? this.imageURL(this.activeThread.id, attachment.id) : "");
            image.alt = attachment.name;
            const remove = iconButton(item, "x", `Remove ${attachment.name}`);
            remove.onclick = () => {
              this.pendingImages.splice(index, 1);
              this.render();
            };
          });
        }
        const input = create(composer, "textarea", "slim-copilot-input");
        input.placeholder = "Ask anything \xB7 @ to add context";
        input.value = this.draft;
        input.rows = 1;
        autoGrow(input, INPUT_MAX_PX);
        const syncSend = () => this.el.send?.classList?.toggle("is-empty", this.sending ? this.turns !== this.streamingTurns : !String(input.value || "").trim() && !this.pendingImages.length);
        input.oninput = () => {
          this.draft = input.value;
          this.caret = input.selectionStart;
          this.slashDismissed = false;
          this.slashIndex = 0;
          this.mentionDismissed = false;
          this.mentionIndex = 0;
          autoGrow(input, INPUT_MAX_PX);
          syncSend();
          if (input.value === "/") this.loadSkills();
          else this.renderSlash();
          this.renderMention();
        };
        input.onclick = input.onkeyup = () => {
          if (input.selectionStart !== this.caret) {
            this.caret = input.selectionStart;
            this.renderMention();
          }
        };
        input.onfocus = () => {
          this.composerFocused = true;
        };
        input.onblur = () => {
          this.composerFocused = false;
        };
        this.el.input = input;
        input.onkeydown = (event) => {
          if (composing(event)) return;
          const picks = this.mentionDismissed ? [] : this.mentionHits();
          if (picks.length) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              this.mentionIndex = ((this.mentionIndex || 0) + (event.key === "ArrowDown" ? 1 : -1) + picks.length) % picks.length;
              this.renderMention();
              this.el.mentionSelected?.scrollIntoView?.({ block: "nearest" });
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              this.mentionDismissed = true;
              this.renderMention();
              return;
            }
            if (event.key === "Tab" || event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              this.pin(picks[Math.min(this.mentionIndex || 0, picks.length - 1)]);
              return;
            }
          }
          const hits = this.slashDismissed ? [] : matchSkills(this.skills, slashQuery(this.draft));
          if (hits.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            this.slashIndex = ((this.slashIndex || 0) + delta + hits.length) % hits.length;
            this.renderSlash();
            this.el.slashSelected?.scrollIntoView?.({ block: "nearest" });
            return;
          }
          if (hits.length && event.key === "Escape") {
            event.preventDefault();
            this.slashDismissed = true;
            this.renderSlash();
            return;
          }
          const chosen = hits[Math.min(this.slashIndex || 0, hits.length - 1)];
          const valid = chosen && !chosen.error ? chosen : hits.find((h) => !h.error);
          if (valid && (event.key === "Tab" || event.key === "Enter" && !event.shiftKey && `/${valid.name}` !== this.draft && (this.draft.length > 1 || this.slashIndex > 0))) {
            event.preventDefault();
            this.pickSkill(valid);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (String(this.draft || "").trim() !== "/") this.send();
          }
          if ((event.key === "Backspace" || event.key === "Delete") && !event.metaKey && !event.altKey && !event.ctrlKey) {
            let start = Number.isInteger(input.selectionStart) ? input.selectionStart : input.value.length;
            let end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
            if (start === end && event.key === "Backspace" && start > 0) start -= 1;
            if (start === end && event.key === "Delete" && end < input.value.length) end += 1;
            if (start !== end) {
              event.preventDefault();
              input.value = `${input.value.slice(0, start)}${input.value.slice(end)}`;
              input.selectionStart = input.selectionEnd = start;
              this.draft = input.value;
              this.slashDismissed = false;
              autoGrow(input, INPUT_MAX_PX);
              syncSend();
              this.renderSlash();
            }
          }
        };
        input.onpaste = (event) => {
          const files = [...event.clipboardData?.files || []];
          if (files.some((file) => String(file.type || "").startsWith("image/"))) {
            event.preventDefault();
            this.addImages(files);
            return;
          }
          const text = event.clipboardData?.getData?.("text/plain");
          if (typeof text !== "string") return;
          event.preventDefault();
          const start = Number.isInteger(input.selectionStart) ? input.selectionStart : input.value.length;
          const end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
          input.value = `${input.value.slice(0, start)}${text}${input.value.slice(end)}`;
          input.selectionStart = input.selectionEnd = start + text.length;
          this.draft = input.value;
          autoGrow(input, INPUT_MAX_PX);
          syncSend();
          this.renderSlash();
        };
        const bar = create(composer, "div", "slim-composer-bar");
        const left = create(bar, "div", "slim-composer-left");
        const at = iconButton(left, "at-sign", "Add a note or folder", "clickable-icon slim-at");
        at.onmousedown = (event) => event?.preventDefault?.();
        at.onclick = () => this.openMention();
        const picker = create(left, "input", "slim-copilot-image-picker");
        picker.type = "file";
        picker.accept = "image/png,image/jpeg,image/webp";
        picker.multiple = true;
        picker.onchange = () => {
          this.addImages(picker.files);
          picker.value = "";
        };
        const attach = iconButton(left, "image-plus", "Attach images", "clickable-icon slim-attach");
        attach.onclick = () => picker.click();
        const right = create(bar, "div", "slim-composer-right");
        const effort = create(right, "button", "slim-effort");
        effort.setAttribute("aria-label", `Effort: ${effortLabel(this.effort)}`);
        effort.setAttribute("title", "Effort: how much the model thinks before it answers");
        effort.setAttribute("aria-haspopup", "menu");
        effort.setAttribute("aria-expanded", String(Boolean(this.effortOpen)));
        icon(create(effort, "span", "slim-effort-icon"), "brain");
        create(effort, "span", "slim-effort-label", effortLabel(this.effort));
        effort.onclick = () => this.showEffortMenu(!this.effortOpen);
        effort.onkeydown = (event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          this.showEffortMenu(true);
        };
        this.el.effortButton = effort;
        const stopHere = this.sending && this.turns === this.streamingTurns;
        const waiting = this.sending && !stopHere;
        const empty = !stopHere && !String(this.draft || "").trim() && !this.pendingImages.length;
        if (waiting) create(composer, "div", "slim-composer-hint", "SLIM is answering in another chat");
        const send = iconButton(
          right,
          stopHere ? "square" : "arrow-up",
          stopHere ? "Stop response" : waiting ? "SLIM is answering in another chat" : "Send",
          `slim-send${stopHere ? " is-stop" : ""}${empty || waiting ? " is-empty" : ""}`
        );
        send.disabled = waiting;
        send.onclick = () => stopHere ? this.cancel() : waiting ? void 0 : this.send();
        this.el.send = send;
        composer.ondragover = (event) => {
          if ([...event.dataTransfer?.items || []].some((item) => item.kind === "file")) event.preventDefault();
        };
        composer.ondrop = (event) => {
          const files = [...event.dataTransfer?.files || []];
          if (files.some((file) => String(file.type || "").startsWith("image/"))) {
            event.preventDefault();
            this.addImages(files);
          }
        };
        this.renderSlash();
        this.renderMention();
        const caretAt = this.caretAt;
        this.caretAt = null;
        if (focused && typeof input.focus === "function") {
          input.focus();
          if (!Number.isInteger(caretAt) && this.keptCaret) {
            [input.selectionStart, input.selectionEnd] = this.keptCaret;
          } else {
            const at2 = Number.isInteger(caretAt) && caretAt <= input.value.length ? caretAt : input.value.length;
            input.selectionStart = input.selectionEnd = at2;
          }
        }
      },
      // The search box and the rows under it. Only the rows are redrawn when results land, so
      // typing never loses the box.
      renderThreadList(root) {
        const list = create(root, "nav", "slim-copilot-threads");
        const search = create(list, "input", "slim-thread-search");
        search.type = "search";
        search.placeholder = "Search chats";
        search.value = this.threadQuery;
        search.oninput = () => this.searchThreads(search.value);
        search.onfocus = () => {
          this.searchFocused = true;
        };
        search.onblur = () => {
          this.searchFocused = false;
        };
        this.el.search = search;
        this.el.threadRows = create(list, "div", "slim-thread-rows");
        this.drawThreadRows(this.el.threadRows);
      },
      renderThreadRows() {
        if (!this.showThreads || !this.el?.threadRows) return;
        clear(this.el.threadRows);
        this.drawThreadRows(this.el.threadRows);
      },
      // A quiet list: the title, and under it a faint date and the note it was started on; rename
      // and delete show on hover.
      drawThreadRows(list) {
        if (!this.threads.length) {
          create(list, "p", "slim-copilot-status", this.threadQuery.trim() ? "No chats match." : "No chats yet.");
          return;
        }
        for (const thread of threadRows(this.threads)) {
          const row = create(list, "div", `slim-chat-row${thread.id === this.activeThread?.id ? " is-active" : ""}`);
          const open = create(row, "button", "slim-chat-open");
          open.setAttribute("title", thread.title || "Conversation");
          open.onclick = () => this.openThread(thread.id);
          create(open, "span", "slim-chat-title", thread.title || "Conversation");
          const sub = create(open, "span", "slim-chat-sub");
          const date = relativeDate(thread.updated_at);
          if (date) create(sub, "small", "slim-chat-date", date);
          if (thread.source_path) {
            const label = create(sub, "small", "slim-chat-note", pathStem(thread.source_path));
            label.setAttribute("title", thread.source_path);
          }
          const rename = iconButton(row, "pencil", `Rename ${thread.title}`);
          rename.onclick = () => this.renameThread(thread.id);
          const armed = this.deleteArmed === thread.id;
          const remove = iconButton(
            row,
            armed ? "check" : "trash-2",
            armed ? `Confirm delete ${thread.title}` : `Delete ${thread.title}`,
            armed ? "clickable-icon is-armed" : "clickable-icon"
          );
          remove.onclick = () => this.deleteThread(thread.id);
        }
      },
      // A new chat: SLIM's name, one line, and three starters that fill the composer.
      renderEmpty(transcript) {
        const empty = create(transcript, "div", "slim-chat-empty");
        icon(create(empty, "div", "slim-chat-empty-icon"), "message-square-text");
        create(empty, "div", "slim-chat-empty-name", "SLIM");
        create(empty, "p", "slim-chat-empty-line", "Ask about your notes, or have SLIM edit the open one.");
        const list = create(empty, "div", "slim-suggestions");
        const noteOpen = Boolean(this.openNote?.path) && !this.activeThread?.openNoteOff;
        for (const starter of starters(noteOpen)) {
          const button = create(list, "button", "slim-suggest", starter.label);
          button.onclick = () => this.useStarter(starter.text);
        }
      },
      renderTranscript(root, kept = null) {
        const wrap = create(root, "div", "slim-transcript-wrap");
        const transcript = create(wrap, "section", "slim-copilot-transcript");
        this.el.transcript = transcript;
        const pending = [];
        let lastNote = null;
        for (const turn of this.turns) {
          const fresh = !this.seenTurns.has(turn);
          this.seenTurns.add(turn);
          if (turn.role === "you") {
            if (turn.note && turn.note !== lastNote) {
              const on = create(transcript, "div", "slim-message-context");
              on.setAttribute("title", turn.note);
              if (fresh) on.setAttribute("data-new", "");
              icon(create(on, "span", "slim-ctx-icon"), "file-text");
              create(on, "span", "slim-message-context-name", pathStem(turn.note));
            }
            lastNote = turn.note || null;
            const message2 = create(transcript, "article", "slim-message is-you");
            if (fresh) message2.setAttribute("data-new", "");
            if (turn.attachments?.length) this.renderAttachments(message2, turn.attachments);
            create(message2, "div", "slim-message-text", turn.text);
            continue;
          }
          const message = create(transcript, "article", `slim-message is-${turn.role}`);
          if (fresh) message.setAttribute("data-new", "");
          const run = turn.turn?.edit_run;
          if (turn.turn?.tools?.length) this.renderToolGroup(message, turn, turn.turn.tools);
          if (run) {
            this.renderEditRun(message, run, pending);
          } else {
            const body = create(message, "div", "slim-message-text slim-rendered-markdown");
            pending.push(this.renderMarkdown(body, turn.text).catch((e) => console.error("[slim] render answer", e)));
          }
          if (turn.attachments?.length) this.renderAttachments(message, turn.attachments);
          const sources = groupCitations(turn.turn?.citations);
          if (sources.length) this.renderSources(message, turn, sources);
          const read = inputsText(turn.turn?.inputs);
          if (read) create(message, "small", "slim-inputs", read);
          if (turn.turn?.verification?.truncated && !run) {
            create(message, "small", "slim-verification", "Cut off at the length limit \u2014 ask for the rest.");
          }
          if (run) this.renderEditMeta(message, run, turn);
          else if (turn.turn) this.renderActions(message, turn);
        }
        const streamingHere = this.sending && this.turns === this.streamingTurns;
        if (streamingHere) {
          const live = create(transcript, "article", "slim-message is-slim is-streaming");
          if (this.liveFresh) {
            live.setAttribute("data-new", "");
            this.liveFresh = false;
          }
          this.el.live = live;
          if (this.editRun) {
            this.el.liveEdit = live;
            this.drawLiveEdit(live);
          } else {
            this.el.liveTools = this.fillTools(create(live, "ul", "slim-steps slim-tools"), this.liveTools);
            this.el.liveText = create(live, "div", "slim-message-text", this.streamingText);
          }
          this.el.stage = create(transcript, "div", "slim-copilot-stage", stageLine(this.stage, this.stageSince, Date.now()));
        }
        if (this.error) {
          const error = create(transcript, "div", "slim-copilot-error", this.error);
          if (this.retryQuestion && this.retryFor === this.activeThread?.id) {
            const retry = iconButton(error, "rotate-ccw", "Retry response");
            retry.onclick = () => this.retry();
          }
        }
        if (!this.turns.length && !streamingHere && !this.error) this.renderEmpty(transcript);
        const jump = iconButton(wrap, "arrow-down", "Jump to the latest", "clickable-icon slim-jump");
        jump.onclick = () => {
          this.stuck = true;
          this.follow(transcript);
        };
        this.el.jump = jump;
        transcript.onscroll = () => {
          const top = transcript.scrollTop;
          if (atBottom(transcript)) this.stuck = true;
          else if (top < (this.el.lastTop ?? 0)) this.stuck = false;
          this.el.lastTop = top;
          jump.hidden = this.stuck;
        };
        if (kept === null) this.stuck = true;
        else transcript.scrollTop = this.el.lastTop = kept;
        this.follow(transcript);
        if (pending.length) {
          const anchor = transcript.scrollTop;
          Promise.all(pending).then(() => {
            if (this.el.transcript !== transcript) return;
            if (this.stuck) this.follow(transcript);
            else if (transcript.scrollTop === anchor) transcript.scrollTop = this.el.lastTop = kept;
          }).catch((e) => console.error("[slim] render turns", e));
        }
      },
      // A sent image stays a thumbnail: the server serves the stored bytes back. A pending image
      // has its own preview; a ref that fails to load falls back to the name chip.
      renderAttachments(message, attachments) {
        const gallery = create(message, "div", "slim-message-images");
        const threadId = this.activeThread?.id;
        for (const attachment of attachments) {
          const name = attachment.name || "Attached image";
          const src = attachment.preview || (attachment.id && threadId ? this.imageURL(threadId, attachment.id) : "");
          if (!src) {
            create(gallery, "span", "slim-image-chip", name);
            continue;
          }
          const image = create(gallery, "img", "slim-message-image");
          image.src = src;
          image.alt = name;
          image.onload = () => this.follow();
          image.onerror = () => {
            image.remove?.();
            create(gallery, "span", "slim-image-chip", name);
          };
        }
      },
      // Under an answer: copy, regenerate (last answer only, while idle), and how it was made.
      renderActions(message, turn) {
        const actions = create(message, "div", "slim-message-actions");
        const copy = iconButton(actions, "copy", "Copy answer");
        copy.onclick = () => {
          if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) navigator.clipboard.writeText(turn.text);
        };
        if (turn === this.turns.at(-1) && !this.sending) {
          const again = iconButton(actions, "refresh-cw", "Regenerate");
          again.onclick = () => this.regenerate();
        }
        create(actions, "small", "slim-message-meta", metaText(turn.turn));
      },
      renderSoon() {
        if (this.renderQueued) return;
        this.renderQueued = true;
        queueMicrotask(() => {
          this.renderQueued = false;
          this.render();
        });
      }
    };
  }
});

// src/chat/edit-run.js
var require_edit_run = __commonJS({
  "src/chat/edit-run.js"(exports2, module2) {
    "use strict";
    var { Notice } = require("obsidian");
    var { sha256Hex, effortLabel, metaText, runCounts, editOutcome } = require_text();
    var { clear, create, glyphIcon } = require_dom();
    var STEP_ICONS = { done: ["check", "\u2713"], partial: ["circle-dashed", "\u25D0"], skipped: ["minus", "\u2013"] };
    module2.exports = {
      // ---- an editing run, as it lands ------------------------------------------------------------
      // A change to the note goes in through its editor; a new note is created at once. Either way
      // the chat keeps its id, label and what became of it, never its text.
      landChange(run, change) {
        const entry = {
          id: String(change.id),
          step: change.step,
          op: change.op,
          label: change.label || "",
          needs: change.needs || [],
          ...change.part_of != null ? { part_of: String(change.part_of) } : {}
        };
        run.changes.push(entry);
        if (change.op === "create") {
          entry.path = change.path;
          entry.state = "creating";
          run.pending.push(this.createNote(change).then((made) => {
            Object.assign(entry, made);
            this.renderEdit();
          }));
        } else if (this.inView(run)) {
          entry.state = "skipped";
          if (change.draft != null) this.plugin.live.endDraft?.(run.view, String(change.draft));
          entry.state = this.plugin.live.applyChange(run.view, run.ref, change);
        } else {
          entry.state = "skipped";
          this.cancel();
        }
        this.renderEdit();
      },
      // The note a saved run edited, or null. A run saved before runs named their note has no
      // `path`: it was the note its chat was opened on.
      runPath(run) {
        return "path" in run ? run.path : this.activeThread?.source_path ?? null;
      },
      // The note a run edited, or the sentence that says there is none to look at or restore.
      runNote(run) {
        const path = this.runPath(run);
        if (!path) throw new Error("This change edited no open note, so there is nothing to show or restore.");
        return path;
      },
      // The run's editor is still open and still shows its note.
      inView(run) {
        const live = this.plugin.live;
        if (!run.view || !live || this.plugin.liveViews && !this.plugin.liveViews.has(run.view)) return false;
        const shows = live.pathOf(run.view);
        return shows === null || shows === run.path;
      },
      // {state: "created"}, or {state: "failed", reason} in words the owner can act on.
      async createNote(change) {
        const vault = this.app.vault;
        try {
          if (vault.getAbstractFileByPath(change.path) || await vault.adapter?.exists?.(change.path)) {
            return { state: "failed", reason: "a note is already there" };
          }
          await vault.create(change.path, change.text);
        } catch (error) {
          console.error("[slim] create note", change.path, error);
          return { state: "failed", reason: String(error?.message || error).split("\n")[0].slice(0, 200) };
        }
        this.plugin.postJSON("/api/copilot/context", { path: change.path, related: false }).catch((e) => console.warn("[slim] index new note", change.path, e.message));
        return { state: "created" };
      },
      async trashCreated(turn, entry) {
        const file = this.app.vault.getAbstractFileByPath(entry.path);
        try {
          if (file) await this.app.vault.trash(file, false);
          entry.state = "trashed";
        } catch (error) {
          this.error = error.message || String(error);
        }
        const found = this.findRunTurn(turn.turn.edit_run.before_ref);
        if (found) this.saveRun(found.thread, found.turns);
        this.render();
      },
      // What the turn keeps of a run: the plan, how each step and change went, and the hashes and
      // copy that See before and Restore need. `hash_after` is the editor's own: a change skipped
      // because the owner typed there never reached the server's draft.
      async settleRun(run, server) {
        await Promise.all(run.pending);
        const live = run.view && this.plugin.live?.state(run.view, run.ref);
        const states = new Map((live?.changes || []).map((change) => [change.id, change.state]));
        const doc = run.view?.state?.doc?.toString();
        return {
          plan: run.plan || server.plan || { intro: "", steps: [] },
          steps_done: server.steps_done ?? run.steps.filter((state) => state && state !== "doing").length,
          step_states: run.steps.map((state) => state || null),
          changes: run.changes.map(({ id, step, op, label, needs, part_of, path, state, reason }) => ({
            id,
            step,
            op,
            label,
            needs,
            ...part_of ? { part_of } : {},
            ...path ? { path } : {},
            state: states.get(id) || state,
            ...reason ? { reason } : {}
          })),
          stopped: server.stopped ?? null,
          outline_met: server.outline_met ?? null,
          summary: server.summary || "",
          // The note the run edited; null when it only made new notes. An older run has none.
          path: "path" in server ? server.path : run.path,
          before_ref: run.ref,
          hash_before: run.hash_before,
          hash_after: doc === void 0 ? server.hash_after || null : sha256Hex(doc),
          typed: Boolean(live?.touched)
        };
      },
      async partialTurn(run, stopped) {
        const edit_run = await this.settleRun(run, { stopped });
        const text = run.plan?.intro || "";
        return { role: "slim", text, turn: {
          answer: text,
          effort: run.effort || this.effort,
          citations: [],
          tools: [...this.liveTools || []],
          timing: { total_ms: Date.now() - run.started },
          edit_run
        } };
      },
      // The run is over: ↺ appears in the note, and the note is saved and re-indexed once.
      finishRun(run) {
        clearInterval(this.editClock);
        this.editClock = null;
        if (this.editRun === run) this.editRun = null;
        if (run.view) this.plugin.live?.endRun(run.view, run.ref);
        this.runTurns.set(run.ref, { thread: run.thread, turns: run.turns });
        if (run.path && run.changes.some((change) => change.state === "applied")) {
          this.saveOpenCopies(run.path).then(() => this.plugin.postJSON("/api/copilot/context", { path: run.path, related: false })).catch((e) => console.warn("[slim] index after edit", run.path, e.message));
        }
      },
      startEditClock() {
        clearInterval(this.editClock);
        this.editClock = setInterval(() => {
          if (this.el?.liveEdit) this.renderEdit();
        }, 1e3);
        this.editClock.unref?.();
      },
      // ---- an edit turn in the chat: the intro, a line per step, what came of it ---------------
      // The run streaming now, redrawn in place on each event: the transcript is not rebuilt. Its
      // first event turns the streaming answer into the run, in place; off screen, nothing is drawn.
      renderEdit() {
        const el = this.el;
        if (!el) {
          this.renderSoon();
          return;
        }
        if (!el.liveEdit) {
          if (!el.live || !this.editRun) {
            if (this.streamOnScreen()) this.renderSoon();
            return;
          }
          this.stopLiveRender();
          clear(el.live);
          el.liveEdit = el.live;
          el.liveText = el.liveTools = el.liveRendered = el.liveHost = null;
        }
        clear(this.el.liveEdit);
        this.drawLiveEdit(this.el.liveEdit);
        this.follow();
      },
      drawLiveEdit(parent) {
        const run = this.editRun;
        if (!run) return;
        if (this.liveTools?.length) this.fillTools(create(parent, "ul", "slim-steps slim-tools"), this.liveTools);
        this.renderEditRun(parent, { plan: run.plan, step_states: run.steps, changes: run.changes }, null);
        const meta = create(parent, "div", "slim-edit-meta");
        create(meta, "span", "", `${effortLabel(run.effort || this.effort)} \xB7 ${Math.max(0, Math.round((Date.now() - run.started) / 1e3))} s`);
      },
      renderEditRun(message, run, pending) {
        const box = create(message, "div", "slim-edit");
        const intro = run.plan?.intro || "";
        if (intro) {
          const el = create(box, "div", "slim-edit-intro slim-rendered-markdown");
          if (pending) pending.push(this.renderMarkdown(el, intro).catch((e) => console.error("[slim] render intro", e)));
          else el.textContent = intro;
        }
        const steps = run.plan?.steps || [];
        const states = run.step_states || [];
        const shown = steps.map((text, i) => [text, states[i] || (i < (run.steps_done || 0) ? "done" : null)]).filter(([, state]) => state);
        if (shown.length) {
          const list = create(box, "ul", "slim-steps");
          for (const [text, state] of shown) {
            const item = create(list, "li", `slim-step is-${state}`);
            const [name, glyph] = STEP_ICONS[state] || [];
            const mark = create(item, "span", "slim-step-icon");
            if (name) glyphIcon(mark, name, glyph);
            create(item, "span", state === "doing" ? "slim-step-text slim-shimmer" : "slim-step-text", text);
          }
        }
        if (pending && "stopped" in run) create(box, "p", "slim-edit-outcome", editOutcome(run));
        for (const change of run.changes || []) {
          if (change.state === "skipped" && !change.part_of) {
            create(box, "small", "slim-edit-note", `Skipped \u201C${change.label || change.id}\u201D: you edited this here.`);
          }
          if (change.op !== "create") continue;
          const row = create(box, "div", "slim-edit-note slim-edit-created");
          const what = {
            creating: "Creating",
            created: "Created",
            trashed: "Moved to trash:",
            failed: `Not created (${change.reason || "it failed"}):`
          }[change.state] || "";
          create(row, "span", "", `${what} `);
          const name = create(row, "button", "slim-link", change.path);
          name.onclick = () => this.openFile(change.path);
          if (change.state === "created" && pending) {
            create(row, "span", "", " \xB7 ");
            const undo = create(row, "button", "slim-link", "Undo");
            const turn = this.turns.find((t) => t.turn?.edit_run === run);
            undo.onclick = () => turn && this.trashCreated(turn, change);
          }
        }
      },
      // N changes · Undo all · Redo · See before · Hide marks · Medium · T s, while the note's editor
      // holds the run; once it has closed, or after a reload: N changes · See before · Restore.
      renderEditMeta(message, run, turn) {
        const meta = create(message, "div", "slim-edit-meta");
        const ref = run.before_ref;
        const parts = [];
        const text = (value) => parts.push(["span", value]);
        const link = (label, act, disabled = false) => parts.push(["button", label, act, disabled]);
        const { landed, undone } = runCounts(run);
        const inNote = landed.some((change) => change.op !== "create");
        const view = ref && this.plugin.liveRunView?.(ref);
        const live = view && this.plugin.live?.state(view, ref);
        (this.editMetas ||= []).push({ ref, live: Boolean(live) });
        if (this.restoreRefused?.ref === ref) {
          create(meta, "div", "slim-edit-warning", this.restoreRefused.message).setAttribute("role", "alert");
        }
        if (this.restoreArmed === ref) {
          const warning = create(
            meta,
            "div",
            "slim-edit-warning",
            "You've edited this note since this change; restoring would discard those edits."
          );
          warning.setAttribute("role", "alert");
          link("Restore anyway", () => this.restore(turn, true));
          link("Cancel", () => {
            this.restoreArmed = null;
            this.render();
          });
        } else if (run.restored) {
          text("Restored the version from before this edit");
          if (this.restoredFrom.has(ref)) link("Undo", () => this.unrestore(turn));
        } else {
          if (landed.length) text(`${landed.length} change${landed.length === 1 ? "" : "s"}${undone ? `, ${undone} undone` : ""}`);
          const shownIn = view || this.plugin.liveViewFor?.(this.runPath(run));
          const showing = Boolean(ref && shownIn && this.plugin.live?.showing(shownIn) === ref);
          if (live) {
            link("Undo all", () => this.undoAllRun(ref), !live.changes.some((change) => change.state === "applied"));
            if (live.redoable) link("Redo", () => this.redoRun(ref));
            link(showing ? "Back to now" : "See before", () => this.toggleBefore(turn, !showing));
            link(live.marks ? "Hide marks" : "Show marks", () => this.plugin.live.setMarks(view, ref, !live.marks));
          } else if (inNote && ref) {
            link(showing ? "Back to now" : "See before", () => this.toggleBefore(turn, !showing));
            link("Restore", () => this.restore(turn));
          }
        }
        if (turn?.turn) text(metaText(turn.turn));
        parts.forEach(([tag, label, act, disabled], i) => {
          if (i) create(meta, "span", "slim-edit-sep", "\xB7");
          const el = create(meta, tag, tag === "button" ? "slim-link" : "", label);
          if (tag !== "button") return;
          el.disabled = Boolean(disabled);
          el.onclick = async () => {
            try {
              await act();
            } catch (error) {
              this.error = error.message || String(error);
            }
            this.render();
          };
        });
      },
      // The note's editor moved a run's changes (↺, Cmd-Z, Undo all): the turn follows and is saved,
      // with the hash Restore compares against.
      runChanged(view, runId) {
        const live = this.plugin.live?.state(view, runId);
        if (this.editRun?.ref === runId) {
          for (const change of this.editRun.changes) {
            const now = live?.changes.find((item) => item.id === change.id);
            if (now && change.op !== "create") change.state = now.state;
          }
          this.renderEdit();
          return;
        }
        const found = this.findRunTurn(runId);
        if (found && live) {
          const run = found.turn.turn.edit_run;
          for (const change of run.changes || []) {
            const now = live.changes.find((item) => item.id === change.id);
            if (now && change.op !== "create") change.state = now.state;
          }
          run.hash_after = sha256Hex(view.state.doc.toString());
          if (live.touched) run.typed = true;
          this.saveRun(found.thread, found.turns);
        }
        if (found && found.turns === this.turns && !this.showThreads) this.renderSoon();
      },
      // The turn a run belongs to, in the chat on screen or in the one it was asked in.
      findRunTurn(ref) {
        const at = (turns) => turns?.find((turn2) => turn2.role === "slim" && turn2.turn?.edit_run?.before_ref === ref);
        if (at(this.turns)) return { thread: this.activeThread, turns: this.turns, turn: at(this.turns) };
        const kept = this.runTurns.get(ref);
        const turn = at(kept?.turns);
        if (!turn) return null;
        if (this.activeThread?.id === kept.thread.id) return null;
        return { ...kept, turn };
      },
      // A question still waiting for its answer is not saved with it: the answer's save brings it.
      // Decided when the save runs, not when it is queued: the answer may have landed meanwhile.
      saveRun(thread, turns) {
        if (!thread || this.deletedThreads.has(thread.id)) return this.savingRuns;
        const settled = () => this.sending && turns === this.streamingTurns && turns.at(-1)?.role === "you" ? turns.slice(0, -1) : turns;
        this.savingRuns = (this.savingRuns || Promise.resolve()).then(() => this.saveRecord(thread, settled(), turns)).catch((error) => {
          this.error = error.message || String(error);
          this.render();
        });
        return this.savingRuns;
      },
      async beforeText(ref) {
        if (!this.beforeTexts.has(ref)) {
          const data = await this.plugin.getJSON(`/api/copilot/before?thread=${encodeURIComponent(this.activeThread.id)}&ref=${encodeURIComponent(ref)}`);
          this.beforeTexts.set(ref, String(data.text ?? ""));
        }
        return this.beforeTexts.get(ref);
      },
      async undoAllRun(ref) {
        const view = this.plugin.liveRunView?.(ref);
        if (!view) return;
        const { kept } = this.plugin.live.undoAll(view, ref);
        if (kept) new Notice(`SLIM: ${kept} change${kept === 1 ? "" : "s"} you've edited since stay as they are.`);
      },
      redoRun(ref) {
        const view = this.plugin.liveRunView?.(ref);
        if (view && this.plugin.live.redo(view, ref) === "refused") {
          new Notice("SLIM: you've edited that part of the note since, so it stays as it is.");
        }
      },
      // The note as it was before the run, over the note, read-only; the file is not touched.
      async toggleBefore(turn, on) {
        const run = turn.turn.edit_run;
        const path = this.runNote(run);
        const view = this.plugin.liveRunView?.(run.before_ref) || await this.plugin.noteView?.(path);
        if (!view) throw new Error("Open the note in an editor to see it as it was.");
        this.plugin.live.showBefore(view, run.before_ref, on ? await this.beforeText(run.before_ref) : "", on);
      },
      // The note as it was before the run, as one editor change (Cmd-Z takes it back). If the note
      // has been edited since, it says so first and waits for a second click. The server says what
      // may be put back: never a recording's frontmatter, block or transcript as they were, which a
      // Resume may have added to since; then it refuses, and the chat says why.
      async restore(turn, force = false) {
        const run = turn.turn.edit_run;
        const ref = run.before_ref;
        const path = this.runNote(run);
        const view = await this.plugin.noteView?.(path);
        if (!view || !this.plugin.live) throw new Error("Open the note in an editor to restore it.");
        const doc = view.state.doc.toString();
        this.restoreRefused = null;
        if (!force && (run.typed || sha256Hex(doc) !== run.hash_after)) {
          this.restoreArmed = ref;
          this.render();
          return;
        }
        this.restoreArmed = null;
        const answer = await this.plugin.postJSON("/api/copilot/restore", { thread_id: this.activeThread.id, ref, doc });
        if (answer?.refused || typeof answer?.text !== "string") {
          this.restoreRefused = { ref, message: answer?.refused || "SLIM could not restore this note." };
          this.render();
          return;
        }
        this.restoredFrom.set(ref, doc);
        this.plugin.live.restore(view, answer.text);
        Object.assign(run, { restored: true, typed: false, hash_after: sha256Hex(view.state.doc.toString()) });
        this.saveRun(this.activeThread, this.turns);
        this.reindex(path);
        this.render();
      },
      // Undo of a Restore, while the note is still exactly the restored copy.
      async unrestore(turn) {
        const run = turn.turn.edit_run;
        const was = this.restoredFrom.get(run.before_ref);
        const path = this.runPath(run);
        const view = path && this.plugin.liveViewFor?.(path);
        if (was === void 0 || !view) return;
        if (sha256Hex(view.state.doc.toString()) !== run.hash_after) {
          throw new Error("The note has changed since it was restored; use Cmd-Z in the note.");
        }
        this.plugin.live.restore(view, was);
        this.restoredFrom.delete(run.before_ref);
        Object.assign(run, { restored: false, hash_after: sha256Hex(view.state.doc.toString()) });
        this.saveRun(this.activeThread, this.turns);
        this.reindex(path);
      }
    };
  }
});

// src/chat/view.js
var require_view = __commonJS({
  "src/chat/view.js"(exports2, module2) {
    "use strict";
    var { ItemView, Modal } = require("obsidian");
    var { MAX_COPILOT_IMAGES, resizeCopilotImage } = require_images();
    var {
      sha256Hex,
      editorSelection,
      MAX_EDIT_CHARS,
      effortOf,
      titleFromQuestion,
      threadId,
      cancelledError,
      historyText,
      threadRows,
      mentionQuery,
      mentionMatches
    } = require_text();
    var { clear, create, composing } = require_dom();
    var MAX_PINS = 12;
    var VIEW_TYPE_COPILOT = "slim-copilot";
    var RenameModal = class extends Modal {
      constructor(app, current, onSubmit) {
        super(app);
        this.current = current;
        this.onSubmit = onSubmit;
        this.done = false;
      }
      finish(value) {
        if (this.done) return;
        this.done = true;
        this.onSubmit(value);
      }
      onOpen() {
        const root = this.contentEl;
        create(root, "h3", "", "Rename chat");
        const input = create(root, "input", "slim-rename-input");
        input.type = "text";
        input.value = this.current;
        input.addEventListener("keydown", (event) => {
          if (composing(event)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        });
        const row = create(root, "div", "slim-row");
        const cancel = create(row, "button", "", "Cancel");
        cancel.onclick = () => this.close();
        const ok = create(row, "button", "mod-cta", "Rename");
        const submit = () => {
          const title = String(input.value || "").trim();
          if (title) this.finish(title);
          this.close();
        };
        ok.onclick = submit;
        if (typeof input.focus === "function") {
          input.focus();
          input.select?.();
        }
      }
      onClose() {
        clear(this.contentEl);
        this.finish(null);
      }
    };
    var CopilotView = class extends ItemView {
      constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.app = plugin.app;
        this.openNote = null;
        this.context = null;
        this.threads = [];
        this.threadQuery = "";
        this.threadSearch = null;
        this.threadVersion = 0;
        this.searchVersion = 0;
        this.noteVersion = 0;
        this.activeThread = null;
        this.turns = [];
        this.effort = effortOf(plugin.settings?.effort);
        this.stage = "";
        this.draft = "";
        this.error = "";
        this.sending = false;
        this.streamingText = "";
        this.liveTools = [];
        this.abort = null;
        this.deleteArmed = null;
        this.retryQuestion = "";
        this.retryImages = [];
        this.retryFor = null;
        this.retryError = "";
        this.pendingImages = [];
        this.loadingPath = null;
        this.streamingThread = null;
        this.streamingTurns = null;
        this.el = null;
        this.composerFocused = false;
        this.searchFocused = false;
        this.showThreads = false;
        this.stuck = true;
        this.nearbyOpen = false;
        this.effortOpen = false;
        this.caretAt = null;
        this.seenTurns = /* @__PURE__ */ new WeakSet();
        this.liveFresh = false;
        this.toolsOpen = /* @__PURE__ */ new WeakSet();
        this.sourcesOpen = /* @__PURE__ */ new WeakSet();
        this.liveRenderTimer = null;
        this.liveRenderVersion = 0;
        this.liveRenderedAt = 0;
        this.skills = [];
        this.deletedThreads = /* @__PURE__ */ new Set();
        this.editRun = null;
        this.editClock = null;
        this.stageSince = 0;
        this.stageClock = null;
        this.runTurns = /* @__PURE__ */ new Map();
        this.savingRuns = null;
        this.beforeTexts = /* @__PURE__ */ new Map();
        this.restoreArmed = null;
        this.restoreRefused = null;
        this.restoredFrom = /* @__PURE__ */ new Map();
      }
      // Re-read whenever they start a command: a skill saved in `Skills/` a moment ago is there.
      async loadSkills() {
        try {
          this.skills = (await this.plugin.getJSON("/api/copilot/skills")).skills || [];
        } catch (error) {
          console.error("[slim] skills", error);
        }
        this.renderSlash();
      }
      // The notes and folders `@` offers: Markdown files, and every folder but the root and the
      // app's own (.obsidian, .trash).
      mentionSources() {
        const vault = this.app?.vault;
        const files = (vault?.getMarkdownFiles?.() || []).map((file) => file.path).filter((path) => !path.split("/").some((part) => part.startsWith(".")));
        const folders = (vault?.getAllLoadedFiles?.() || []).filter((item) => item.children && item.path && item.path !== "/" && !item.path.split("/").some((part) => part.startsWith("."))).map((item) => item.path);
        return { files, folders };
      }
      mentionHits() {
        const found = mentionQuery(this.draft, this.caret);
        if (!found) return [];
        const { files, folders } = this.mentionSources();
        return mentionMatches(found.query, files, folders);
      }
      // Choosing an `@` match: the `@query` leaves the draft and a chip takes its place. Never a
      // duplicate, never a 13th (the server refuses more than MAX_PINS).
      pin(item) {
        const thread = this.activeThread || (this.activeThread = this.freshThread());
        const found = mentionQuery(this.draft, this.caret);
        if (found) {
          const end = found.from + 1 + found.query.length;
          this.draft = this.draft.slice(0, found.from) + this.draft.slice(end).replace(/^ /, "");
          this.caret = found.from;
        }
        thread.pins = thread.pins || [];
        this.error = "";
        if (thread.pins.some((pin) => pin.path === item.path)) {
          this.composerFocused = true;
          this.render();
          return;
        }
        if (thread.pins.length >= MAX_PINS) {
          this.error = `A chat holds at most ${MAX_PINS} pinned notes and folders.`;
        } else {
          thread.pins = [...thread.pins, { kind: item.kind, path: item.path }];
        }
        this.composerFocused = true;
        this.render();
        return this.savePins(thread);
      }
      unpin(path) {
        const thread = this.activeThread;
        if (!thread) return;
        thread.pins = (thread.pins || []).filter((pin) => pin.path !== path);
        this.render();
        return this.savePins(thread);
      }
      // Only a chat with turns is on disk; an empty one carries its pins until it has an answer. The
      // chat answering now is saved with its answer (or when it ends without one: `dirty`).
      async savePins(thread) {
        if (this.sending && thread === this.streamingThread) {
          thread.dirty = true;
          return;
        }
        if (thread !== this.activeThread || !this.turns.length) return;
        try {
          await this.saveRecord(thread, this.turns);
        } catch (error) {
          this.error = error.message || String(error);
        }
        this.render();
      }
      // ✕ on the open-note chip: this chat leaves the open note out, until clicked again. Not saved,
      // and an answer already streaming keeps the note it was asked on.
      toggleOpenNote() {
        if (!this.activeThread) this.activeThread = this.freshThread();
        this.activeThread.openNoteOff = !this.activeThread.openNoteOff;
        this.render();
      }
      pickSkill(skill) {
        this.draft = `/${skill.name} `;
        this.composerFocused = true;
        this.render();
      }
      // The toolbar's @: an `@` at the caret (after a space, where it would touch a word), which
      // opens the same picker as typing it.
      openMention() {
        const draft = String(this.draft || "");
        const at = Number.isInteger(this.caret) && this.caret <= draft.length ? this.caret : draft.length;
        const before = draft.slice(0, at);
        const lead = before && !/\s$/.test(before) ? " " : "";
        this.draft = `${before}${lead}@${draft.slice(at)}`;
        this.caret = this.caretAt = at + lead.length + 1;
        this.mentionDismissed = false;
        this.mentionIndex = 0;
        this.composerFocused = true;
        this.render();
      }
      // An empty chat's starter: its words in the composer, the caret after them, nothing sent.
      useStarter(text) {
        this.draft = text;
        this.caret = this.caretAt = text.length;
        this.composerFocused = true;
        this.render();
      }
      getViewType() {
        return VIEW_TYPE_COPILOT;
      }
      getDisplayText() {
        return "SLIM chat";
      }
      getIcon() {
        return "message-square-text";
      }
      async onOpen() {
        const root = this.contentEl;
        if (typeof this.registerDomEvent === "function") {
          this.registerDomEvent(root, "click", (event) => this.onRootClick(event));
        } else if (root && typeof root.addEventListener === "function") {
          root.addEventListener("click", (event) => this.onRootClick(event));
        }
        const file = this.app.workspace.getActiveFile ? this.app.workspace.getActiveFile() : null;
        this.loadSkills();
        await Promise.all([this.loadThreads(), this.setActiveFile(file)]);
        const latest = threadRows(this.threads)[0];
        if (latest && !this.activeThread && !this.sending) await this.openThread(latest.id);
      }
      async onClose() {
        this.cancel();
      }
      // A click anywhere else closes the composer's popovers (the effort menu, nearby notes).
      onRootClick(event) {
        const target = event?.target;
        const inside = (selector) => Boolean(target?.closest?.(selector));
        if (this.effortOpen && !inside(".slim-effort, .slim-effort-menu")) this.showEffortMenu(false);
        if (this.nearbyOpen && !inside(".slim-copilot-nearby, .slim-copilot-nearby-count")) this.showNearby(false);
        this.onLinkClick(event);
      }
      // MarkdownRenderer turns an answer's [[wikilink]] into <a class="internal-link">, but Obsidian
      // wires clicks on those only inside its own note views; in this sidebar they were dead.
      // ⚠ Resolve BEFORE opening: openLinkText creates a missing target (see openFile), and the
      // model can name a note that does not exist.
      onLinkClick(event) {
        const link = event?.target?.closest?.("a.internal-link");
        if (!link) return;
        event.preventDefault();
        const target = link.getAttribute("data-href") || link.getAttribute("href") || "";
        const source = this.openNote?.path || "";
        const linkpath = target.split("#")[0].split("|")[0].trim();
        const file = this.app.metadataCache?.getFirstLinkpathDest?.(linkpath, source);
        if (!file) {
          this.error = `Note not found: ${linkpath}`;
          this.render();
          return;
        }
        this.app.workspace.openLinkText(target, source, Boolean(event.metaKey || event.ctrlKey));
      }
      // The note open now. It only moves the chip and loads nearby notes: the chat, its answer
      // streaming and its error belong to the sidebar, not to a note.
      async setActiveFile(file) {
        const path = file && String(file.extension || "").toLowerCase() === "md" ? file.path : null;
        if (path && (this.openNote?.path === path || this.loadingPath === path)) return;
        const version = ++this.noteVersion;
        this.context = null;
        if (!path) {
          this.openNote = null;
          this.loadingPath = null;
          this.renderNoteContext();
          return;
        }
        this.openNote = { path, id: null };
        this.loadingPath = path;
        this.renderNoteContext();
        try {
          if (typeof this.plugin.saveActiveNote === "function") {
            await this.plugin.saveActiveNote(file);
          }
          if (version !== this.noteVersion) return;
          const context = await this.plugin.postJSON("/api/copilot/context", { path });
          if (version !== this.noteVersion) return;
          this.context = context;
          this.openNote = { path, id: context.source?.id ?? null };
        } catch (error) {
          if (version === this.noteVersion) console.warn("[slim] nearby notes", path, error.message || error);
        } finally {
          if (version === this.noteVersion) {
            this.loadingPath = null;
            this.renderNoteContext();
          }
        }
      }
      // The chat history: every thread, newest first, or those that match the search box.
      async loadThreads() {
        const version = ++this.searchVersion;
        const q = this.threadQuery.trim();
        try {
          const listing = await this.plugin.getJSON(
            `/api/copilot/threads${q ? `?q=${encodeURIComponent(q)}` : ""}`
          );
          if (version !== this.searchVersion) return;
          this.threads = listing.threads || [];
        } catch (error) {
          console.error("[slim] threads", error);
          return;
        }
        this.renderThreadRows();
      }
      searchThreads(value) {
        this.threadQuery = String(value || "");
        clearTimeout(this.threadSearch);
        this.threadSearch = setTimeout(() => this.loadThreads(), 200);
        this.threadSearch.unref?.();
      }
      // The note as it is NOW on disk: every pane showing it writes its buffer, so the server, which
      // syncs the open note before each question (guarded: the embedder down never costs the answer),
      // reads what they typed. Called by send(); the index call at open gave the note its id.
      async refreshNote() {
        if (!this.openNote) return;
        const path = this.openNote.path;
        const file = this.app.workspace.getActiveFile ? this.app.workspace.getActiveFile() : null;
        if (file && file.path === path && typeof this.plugin.saveActiveNote === "function") {
          await this.plugin.saveActiveNote(file);
        }
        await this.saveOpenCopies(path);
      }
      // A new chat's record, on no disk yet: it is saved with its first answer.
      freshThread() {
        return {
          id: threadId(),
          title: "New chat",
          pins: [],
          ...this.openNote ? { source_id: this.openNote.id, source_path: this.openNote.path } : {}
        };
      }
      newThread() {
        this.enterThread(this.freshThread(), []);
      }
      // The chat on screen from now on. What belonged to the one before goes with it: its error, an
      // armed delete or restore, images pasted for it. The chat a question failed in shows its error
      // and Retry again when it is opened again, and only there.
      enterThread(thread, turns) {
        this.activeThread = thread;
        this.turns = turns;
        this.error = this.retryFor === thread.id ? this.retryError : "";
        this.deleteArmed = null;
        this.restoreArmed = null;
        this.restoreRefused = null;
        this.beforeTexts.clear();
        this.pendingImages = [];
        this.showThreads = false;
        this.stuck = true;
        this.render();
      }
      // The effort every question runs at from now on (a skill may name its own), kept in the
      // plugin's settings: the selector shows the last one chosen, in every chat and after a restart.
      setEffort(value) {
        this.effort = effortOf(value);
        if (!this.plugin.settings) return;
        this.plugin.settings.effort = this.effort;
        Promise.resolve(this.plugin.saveSettings?.()).catch((error) => {
          this.error = error.message || String(error);
        });
      }
      // Any chat opens as it is: it never moves the note the owner has open.
      // The chat answering now is opened as it is in memory: the copy on disk has neither its
      // question nor its answer, and a question asked in that copy would save over both.
      async openThread(id) {
        const version = ++this.threadVersion;
        const streaming = () => this.sending && this.streamingThread?.id === id;
        if (streaming()) {
          this.enterThread(this.streamingThread, this.streamingTurns);
          return;
        }
        const data = await this.plugin.getJSON(`/api/copilot/thread?id=${encodeURIComponent(id)}`);
        if (version !== this.threadVersion) return;
        if (streaming()) {
          this.enterThread(this.streamingThread, this.streamingTurns);
          return;
        }
        const turns = data.turns || [];
        this.keepRuns(data, turns);
        this.enterThread(data, turns);
      }
      // The runs kept for ↺ and Cmd-Z (runTurns) follow their chat's newest copy: one saved from an
      // older copy would replace the chat on disk and lose every turn after it.
      keepRuns(thread, turns) {
        for (const [ref, kept] of this.runTurns) {
          if (kept.thread.id === thread.id && kept.turns !== turns) this.runTurns.set(ref, { thread, turns });
        }
      }
      // `live` is the chat's own array when `turns` is a part of it (saveRun leaves out a question
      // still waiting for its answer).
      async saveRecord(thread, turns, live = turns) {
        delete thread.dirty;
        const body = {
          id: thread.id,
          title: thread.title,
          // A question's images by the refs the server stored them under. One pasted for a question
          // that failed before a run began was never stored: it has no id, and is not saved.
          turns: turns.map(({ attachments, ...turn }) => {
            const refs = (attachments || []).filter((image) => image.id).map(({ id, name, mime, bytes }) => ({ id, name, mime, bytes }));
            return refs.length ? { ...turn, attachments: refs } : turn;
          }),
          ...thread.source_id ? { source_id: thread.source_id } : {},
          ...thread.source_path ? { source_path: thread.source_path } : {},
          ...thread.pins ? { pins: thread.pins } : {}
        };
        const saved = await this.plugin.postJSON("/api/copilot/thread/save", body);
        Object.assign(thread, saved);
        this.keepRuns(thread, live);
        const { turns: _turns, ...row } = thread;
        const index = this.threads.findIndex((item) => item.id === thread.id);
        if (index >= 0) this.threads[index] = row;
        else this.threads.unshift(row);
        return saved;
      }
      async addImages(files) {
        if (this.sending) return;
        const images = [...files || []].filter((file) => String(file?.type || "").startsWith("image/"));
        if (!images.length) return;
        if (this.pendingImages.length + images.length > MAX_COPILOT_IMAGES) {
          this.error = `Attach at most ${MAX_COPILOT_IMAGES} images to one message.`;
          this.render();
          return;
        }
        try {
          for (const file of images) this.pendingImages.push(await resizeCopilotImage(file));
          this.error = "";
        } catch (error) {
          this.error = error.message || String(error);
        }
        this.render();
      }
      async send(text = this.draft) {
        const outgoingImages = this.pendingImages;
        const question = String(text || "").trim() || (outgoingImages.length ? "Explain this image." : "");
        if (!question || this.sending) return;
        this.clearBefore();
        if (!this.activeThread) this.activeThread = this.freshThread();
        if (this.retryFor === this.activeThread.id) {
          const failed = this.turns.at(-1);
          if (this.retryQuestion && failed?.role === "you" && failed.text === this.retryQuestion) this.turns.pop();
          this.clearRetry();
        }
        const thread = this.activeThread;
        const turns = this.turns;
        const path = thread.openNoteOff ? null : this.openNote?.path ?? null;
        if (!turns.length) thread.title = titleFromQuestion(question);
        const asked = {
          role: "you",
          text: question,
          ...path ? { note: path } : {},
          ...outgoingImages.length ? { attachments: outgoingImages } : {}
        };
        turns.push(asked);
        this.draft = "";
        this.pendingImages = [];
        this.showThreads = false;
        this.sending = true;
        this.stage = "Starting";
        this.stageStarted();
        this.error = "";
        let streamed = "";
        this.streamingText = "";
        this.liveTools = [];
        this.streamingThread = thread;
        this.streamingTurns = turns;
        this.liveFresh = true;
        this.stuck = true;
        let completed = null;
        let run = null;
        let local = null, tracked = null;
        const started = Date.now();
        const effort = this.effort;
        const abort = new AbortController();
        this.abort = abort;
        const on = (handle) => (data) => {
          if (abort.signal.aborted) return;
          try {
            handle(data);
          } catch (error) {
            console.error("[slim] edit event", error);
          }
        };
        const drafting = () => run ? this.inView(run) ? [run.view, run.ref] : [] : local ? [tracked, local] : [];
        this.render();
        try {
          if (path) await this.refreshNote();
          if (abort.signal.aborted) throw cancelledError();
          const shown = path ? this.plugin.liveViewFor?.(path) || null : null;
          const text2 = shown ? shown.state.doc.toString() : null;
          const doc = text2 !== null && text2.length <= MAX_EDIT_CHARS ? text2 : null;
          const view = doc === null ? null : shown;
          if (view && this.plugin.live) {
            local = `send-${threadId()}`;
            tracked = view;
            this.plugin.live.startRun(view, { id: local, base: doc, pending: true });
          }
          const picked = question.startsWith("/") && path ? editorSelection(this.app, path) : { text: "" };
          await this.plugin.streamCopilot({
            thread_id: thread.id,
            path,
            pins: thread.pins ?? [],
            question,
            // Role, text, small image refs and each answer's transcript, every turn whole: the server
            // fits the conversation to the model's window (copilot.turn.fit_window). Evidence and
            // stats stay out. Image bytes stay server-side. A question with no answer after it (a chat
            // saved before a failed one came off) is not history.
            history: turns.slice(0, -1).filter((turn, i, all) => turn.role !== "you" || all[i + 1]?.role === "slim").map((turn) => ({ ...turn, text: historyText(turn), transcript: turn.turn?.transcript })).map(({ role, text: text3, attachments, transcript }) => ({
              role,
              text: text3,
              ...role === "slim" && Array.isArray(transcript) && transcript.length ? { transcript } : {},
              ...attachments?.length ? { attachments: attachments.map(
                ({ id, name, mime, bytes }) => ({ id, name, mime, bytes })
              ) } : {}
            })),
            // A regenerated question re-sends its stored refs; the server has the bytes.
            images: outgoingImages.map(({ id, name, mime, data, bytes }) => data ? { name, mime, data } : { id, name, mime, bytes }),
            effort,
            ...doc === null ? {} : { doc, doc_hash: sha256Hex(doc) },
            selection: picked.text,
            ...picked.from === void 0 ? {} : { selection_from: picked.from }
          }, {
            stage: (data) => this.setStage(data.stage),
            delta: (data) => {
              streamed += data.text || "";
              this.streamingText = streamed;
              this.renderDelta();
            },
            // A new model call in the turn: what streamed before it (a lookup's preamble, a step's
            // chatter, a raw handle) was that call's, never the answer.
            delta_reset: () => {
              streamed = "";
              this.streamingText = "";
              this.renderDelta();
            },
            // A lookup once it ran: a line above the answer, kept with the turn (`turn.tools`).
            tool: on((data) => {
              this.liveTools.push({
                name: String(data.name || ""),
                label: String(data.label || ""),
                refused: Boolean(data.refused)
              });
              this.renderTools();
            }),
            draft: on((data) => {
              const [view2, id] = drafting();
              if (view2) this.plugin.live?.startDraft?.(view2, id, data);
            }),
            draft_text: on((data) => {
              const [view2] = drafting();
              if (view2) this.plugin.live?.growDraft?.(view2, String(data.id), String(data.text || ""));
            }),
            draft_end: on((data) => {
              const [view2] = drafting();
              if (view2) this.plugin.live?.endDraft?.(view2, String(data.id));
            }),
            edit: on((data) => {
              if (Array.isArray(data.attachments) && data.attachments.length) asked.attachments = data.attachments;
              const ref = String(data.before_ref || "");
              const claimed = Boolean(local && this.plugin.live?.claimRun(tracked, local, ref));
              local = null;
              run = {
                ref,
                hash_before: data.hash_before,
                plan: null,
                steps: [],
                changes: [],
                pending: [],
                view: claimed ? tracked : null,
                path,
                started,
                effort,
                thread,
                turns
              };
              this.editRun = run;
              if (path) Promise.resolve(this.plugin.showEditing?.(path)).catch((e) => console.warn("[slim] editing view", e));
              this.startEditClock();
              this.renderEdit();
            }),
            plan: on((data) => {
              if (!run) return;
              run.plan = { intro: String(data.intro || ""), steps: (data.steps || []).map(String) };
              this.renderEdit();
            }),
            step: on((data) => {
              if (data.state === "doing") this.stageStarted();
              if (!run || !(data.index >= 1)) return;
              run.steps[data.index - 1] = data.state;
              this.renderEdit();
            }),
            change: on((data) => run && this.landChange(run, data)),
            turn: (data) => {
              completed = data;
            },
            error: (data) => {
              throw new Error(data.error || "Copilot failed");
            }
          }, abort.signal);
          if (!completed) throw new Error("The server ended without a completed turn.");
          asked.attachments = completed.attachments || [];
          delete completed.attachments;
          if (run) completed.edit_run = await this.settleRun(run, completed.edit_run || {});
          const answer = { role: "slim", text: completed.answer || streamed, turn: completed };
          this.seenTurns.add(answer);
          turns.push(answer);
          await this.saveRecord(thread, turns);
        } catch (error) {
          const stopped = error.name === "AbortError";
          const message = error.message || String(error);
          const here = () => this.activeThread === thread;
          if (run && turns.at(-1) === asked) {
            const partial = await this.partialTurn(run, stopped ? "stopped" : `error: ${message}`);
            this.seenTurns.add(partial);
            turns.push(partial);
            if (!stopped && here()) this.error = message;
            if (!this.deletedThreads.has(thread.id)) {
              await this.saveRecord(thread, turns).catch((e) => {
                if (here()) this.error = e.message || String(e);
              });
            }
          } else if (stopped) {
            if (turns.at(-1) === asked) {
              turns.pop();
              if (!this.deletedThreads.has(thread.id)) {
                this.draft = question;
                this.pendingImages = outgoingImages;
              }
            }
          } else if (turns.at(-1) === asked) {
            this.retryFor = thread.id;
            this.retryError = message;
            this.retryQuestion = question;
            this.retryImages = outgoingImages;
            if (here()) this.error = message;
          } else if (here()) {
            this.error = message;
          }
        } finally {
          if (local) this.plugin.live?.dropRun(tracked, local);
          if (run) this.finishRun(run);
          if (thread.dirty && !this.deletedThreads.has(thread.id)) {
            const settled = turns.at(-1) === asked ? turns.slice(0, -1) : turns;
            if (settled.length) {
              this.savingRuns = (this.savingRuns || Promise.resolve()).then(() => this.saveRecord(thread, settled, turns)).catch((e) => console.error("[slim] save chat", e));
            }
          }
          if (this.abort === abort) {
            clearInterval(this.stageClock);
            this.stageClock = null;
            this.abort = null;
            this.sending = false;
            this.stopLiveRender();
            this.streamingText = "";
            this.liveTools = [];
            this.streamingThread = null;
            this.streamingTurns = null;
            this.stage = "";
          }
          this.render();
        }
      }
      clearRetry() {
        this.retryFor = null;
        this.retryError = "";
        this.retryQuestion = "";
        this.retryImages = [];
      }
      // A call started: its seconds count from now, ticking on the second.
      stageStarted() {
        this.stageSince = Date.now();
        clearInterval(this.stageClock);
        this.stageClock = setInterval(() => {
          if (this.el?.stage) this.renderStage();
        }, 1e3);
        this.stageClock.unref?.();
      }
      // The server names a stage as each model call starts. The same one again is that call still
      // running (its heartbeat while it thinks); a new one, or a new step, starts the count again.
      setStage(name) {
        const stage = name || "Working";
        if (stage !== this.stage) {
          this.stage = stage;
          this.stageStarted();
        }
        this.renderStage();
      }
      clearBefore() {
        for (const view of this.plugin.liveViews || []) {
          const ref = this.plugin.live?.showing?.(view);
          if (ref) this.plugin.live.showBefore(view, ref, "", false);
        }
      }
      // Stop: the stream is aborted, and the turn ends in send()'s own `finally`, which alone puts
      // the composer back to Send. Ending it here let a second click send while the first turn was
      // still unwinding, and that turn's cleanup then wiped the new one's state.
      cancel() {
        this.clearBefore();
        if (this.abort) this.abort.abort();
        this.stopLiveRender();
        this.streamingText = "";
        this.stage = this.sending ? "Stopping" : "";
        if (this.sending) this.renderStage();
      }
      // Ask the last question again: the pair comes off the thread and the question goes back
      // through send() with the image refs it had, so the answer lands where the first one did.
      async regenerate() {
        if (this.sending || !this.activeThread) return;
        const answer = this.turns.at(-1);
        const asked = this.turns.at(-2);
        if (answer?.role !== "slim" || asked?.role !== "you") return;
        if (answer.turn?.edit_run) return;
        this.turns.splice(-2, 2);
        this.pendingImages = (asked.attachments || []).map((ref) => ({ ...ref }));
        await this.send(asked.text);
      }
      async retry() {
        const question = this.retryQuestion;
        if (!question || this.sending || this.retryFor !== this.activeThread?.id) return;
        const last = this.turns.at(-1);
        if (last?.role === "you" && last.text === question) this.turns.pop();
        this.pendingImages = this.retryImages;
        this.clearRetry();
        await this.send(question);
      }
      async deleteThread(id) {
        if (this.deleteArmed !== id) {
          this.deleteArmed = id;
          this.render();
          return;
        }
        this.deletedThreads.add(id);
        if (this.retryFor === id) this.clearRetry();
        if (this.sending && this.streamingThread?.id === id) this.cancel();
        await this.plugin.postJSON("/api/copilot/thread/delete", { id });
        this.threads = this.threads.filter((item) => item.id !== id);
        if (this.activeThread?.id === id) this.newThread();
        this.deleteArmed = null;
        this.render();
      }
      // The chat answering now takes the title in memory, and its answer's save carries it (or, if
      // there is no answer, the save when it ends): a copy saved now would have the question with no
      // answer, and the answer's save would put the old title back.
      async renameThread(id) {
        const fetch = () => this.plugin.getJSON(`/api/copilot/thread?id=${encodeURIComponent(id)}`);
        const known = [this.streamingThread, this.activeThread, ...this.threads].find((item) => item?.id === id) || await fetch();
        const title = await this.promptTitle(known.title);
        if (!title) return;
        const name = title.slice(0, 120);
        const row = this.threads.find((item) => item.id === id);
        if (row) row.title = name;
        if (this.sending && this.streamingThread?.id === id) {
          this.streamingThread.title = name;
          this.streamingThread.dirty = true;
        } else {
          let thread = this.activeThread?.id === id ? this.activeThread : null;
          let turns = thread ? this.turns : null;
          if (!thread) {
            thread = await fetch();
            turns = thread.turns || [];
          }
          thread.title = name;
          await this.saveRecord(thread, turns);
        }
        if (this.activeThread?.id === id) this.activeThread.title = name;
        this.render();
      }
      // Guarded like the recorder's "Open note" button: openLinkText CREATES a missing target,
      // and citation / thread paths are only as fresh as the last ingest — a note dragged since
      // then would become an empty phantom, which the next active-leaf-change indexes and embeds.
      promptTitle(current) {
        return new Promise((resolve) => new RenameModal(this.app, current, resolve).open());
      }
      async openFile(path) {
        const file = this.app.vault && typeof this.app.vault.getAbstractFileByPath === "function" ? this.app.vault.getAbstractFileByPath(path) : null;
        if (!file) {
          this.error = `Note not found: ${path} \u2014 it may have moved since the last index.`;
          this.render();
          return;
        }
        await this.app.workspace.getLeaf(false).openFile(file);
      }
      reindex(path) {
        this.saveOpenCopies(path).then(() => this.plugin.postJSON("/api/copilot/context", { path, related: false })).catch((e) => console.warn("[slim] index after restore", path, e.message));
      }
      // Every pane showing the note writes its buffer first, so what reads the file next (a sync,
      // an index) sees what the owner typed, not the copy from before Obsidian's autosave.
      async saveOpenCopies(path) {
        for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
          if (leaf.view?.file?.path === path && typeof leaf.view.save === "function") await leaf.view.save();
        }
      }
    };
    Object.assign(
      CopilotView.prototype,
      require_render(),
      require_edit_run()
    );
    module2.exports = { VIEW_TYPE_COPILOT, RenameModal, CopilotView };
  }
});

// src/live/diff.js
var require_diff = __commonJS({
  "src/live/diff.js"(exports2, module2) {
    "use strict";
    function wordTokens(text) {
      const s = String(text || "");
      const out = [];
      let i = 0;
      while (i < s.length) {
        let j = i;
        const nl = s.indexOf("\n", j);
        const lineEnd = nl < 0 ? s.length : nl;
        const closeAt = (delim, from) => {
          const k = s.indexOf(delim, from);
          return k > from && k < lineEnd ? k + delim.length : 0;
        };
        while (j < s.length && !/\s/.test(s[j])) {
          let close = 0;
          if (s[j] === "$" && s[j + 1] !== "$" && !/\s/.test(s[j + 1] || "")) {
            const k = closeAt("$", j + 1);
            if (k && !/\s/.test(s[k - 2]) && !/\d/.test(s[k] || "")) close = k;
          } else if (s.startsWith("**", j)) close = closeAt("**", j + 2);
          else if (s[j] === "`") close = closeAt("`", j + 1);
          else if (s.startsWith("[[", j)) close = closeAt("]]", j + 2);
          j = close > j + 1 ? close : j + 1;
        }
        while (j < s.length && /\s/.test(s[j])) j += 1;
        out.push(s.slice(i, j));
        i = j;
      }
      return out;
    }
    function wordOps(before, after) {
      const a = wordTokens(before), b = wordTokens(after);
      const n = a.length, m = b.length;
      const same = (i2, j2) => a[i2].trimEnd() === b[j2].trimEnd();
      const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i2 = n - 1; i2 >= 0; i2 -= 1) {
        for (let j2 = m - 1; j2 >= 0; j2 -= 1) {
          t[i2][j2] = same(i2, j2) ? t[i2 + 1][j2 + 1] + 1 : Math.max(t[i2 + 1][j2], t[i2][j2 + 1]);
        }
      }
      const ops = [];
      let i = 0, j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && same(i, j)) {
          ops.push(["=", a[i], b[j]]);
          i += 1;
          j += 1;
        } else if (j >= m || i < n && t[i + 1][j] >= t[i][j + 1]) {
          ops.push(["-", a[i]]);
          i += 1;
        } else {
          ops.push(["+", b[j]]);
          j += 1;
        }
      }
      return ops;
    }
    var MARKER = /^\s*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+|>\s?)?/;
    var UNMARKABLE = /^\s*(?:\$\$|```|~~~|\|)/;
    var MAX_WORD_CELLS = 25e4;
    function formatChange(before, after) {
      if (!before || !after) return "";
      const words = (text) => String(text).split(/\s+/).filter(Boolean).join(" ");
      const plain = (text) => words(String(text).replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|(?:[-*+]|\d+[.)])[ \t]+)/gm, "").replace(/\*\*|__|~~|==|`/g, ""));
      if (plain(before) !== plain(after)) return "";
      const lines = (text) => String(text).split("\n").filter((line) => line.trim());
      if (words(before) === words(after)) {
        const indents = (text) => lines(text).map((line) => /^\s*/.exec(line)[0].length).join();
        return indents(before) === indents(after) ? "Spacing only" : "Indentation changed";
      }
      const what = [];
      const level = (line) => (/^(#{1,6})\s/.exec(line) || ["", ""])[1].length;
      const b = lines(after);
      lines(before).forEach((line, k) => {
        const from = level(line), to = level(b[k] || "");
        if (from && to && from !== to) what.push(`Heading level ${from} \u2192 ${to}`);
      });
      const bold = (text) => (String(text).match(/\*\*|__/g) || []).length;
      if (bold(after) > bold(before)) what.push("Bold added");
      if (bold(after) < bold(before)) what.push("Bold removed");
      return [...new Set(what)].join(" \xB7 ") || "Formatting only";
    }
    function markable(before, after, half = true) {
      const lines = (text) => String(text || "").split("\n").filter((line) => line.trim());
      const a = lines(before), b = lines(after);
      if (!a.length || a.length !== b.length) return false;
      const kept = Boolean(formatChange(before, after));
      return a.every((line, k) => {
        const other = b[k];
        if (UNMARKABLE.test(line) || UNMARKABLE.test(other)) return false;
        const ma = MARKER.exec(line)[0], mb = MARKER.exec(other)[0];
        if (ma.trim() !== mb.trim()) return false;
        const x = line.slice(ma.length), y = other.slice(mb.length);
        const xs = wordTokens(x).length, ys = wordTokens(y).length;
        if (!(xs + ys) || xs * ys > MAX_WORD_CELLS) return false;
        return !half || kept || 2 * wordOps(x, y).filter((op) => op[0] === "=").length / (xs + ys) >= 0.5;
      });
    }
    function changeMarks(op, pieces) {
      return pieces.map(({ old, now }) => {
        const out = { rail: now ? [0, now.length] : null, ins: [], dels: [], formats: [], fold: null };
        if (!old) return out;
        if (!now) {
          out.fold = { text: old, moved: op === "move" };
          return out;
        }
        const lines = [];
        let pos = 0;
        for (const line of now.split("\n")) {
          if (line.trim()) lines.push([pos, line]);
          pos += line.length + 1;
        }
        const renamed = lines.length === 1 && /^\s*#{1,6}\s/.test(now);
        if (formatChange(old, now)) {
          for (const [start, line] of lines) out.formats.push([start, start + line.length]);
        } else if (markable(old, now, op !== "edit_text" && !renamed)) {
          const olds = old.split("\n").filter((line) => line.trim());
          lines.forEach(([start, line], k) => {
            const other = olds[k];
            const ma = MARKER.exec(other)[0], mb = MARKER.exec(line)[0];
            let at = start + mb.length, gone = "", goneAt = at, from = -1, to = -1;
            const flushGone = () => {
              if (gone.trim()) out.dels.push([goneAt, gone.trimEnd()]);
              gone = "";
            };
            const flushAdded = () => {
              if (from >= 0) out.ins.push([from, to]);
              from = -1;
            };
            for (const [kind, word, kept] of wordOps(other.slice(ma.length), line.slice(mb.length))) {
              if (kind === "-") {
                if (!gone) goneAt = at;
                gone += word;
                continue;
              }
              flushGone();
              if (kind === "+") {
                if (from < 0) from = at;
                to = at + word.trimEnd().length;
                at += word.length;
                continue;
              }
              flushAdded();
              at += kept.length;
            }
            flushGone();
            flushAdded();
          });
        } else {
          out.fold = { text: old, moved: false };
        }
        return out;
      });
    }
    function textDiff(before, after) {
      const a = String(before), b = String(after);
      const max = Math.min(a.length, b.length);
      let start = 0;
      while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start += 1;
      let end = 0;
      while (end < max - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end += 1;
      if (start === a.length && start === b.length) return [];
      return [{ from: start, to: a.length - end, insert: b.slice(start, b.length - end) }];
    }
    function excerpt(markdown) {
      const line = String(markdown || "").split("\n").find((text) => text.trim()) || "";
      return line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, "").replace(/\*\*|__|`/g, "").trim();
    }
    function noteBlocks(text) {
      const out = [];
      let lines = [], fence = null;
      for (const line of String(text || "").split("\n")) {
        const trimmed = line.trim();
        if (fence) {
          lines.push(line);
          if (trimmed.startsWith(fence) || fence === "$$" && trimmed.endsWith("$$")) fence = null;
          continue;
        }
        if (!trimmed) {
          if (lines.length) out.push(lines.join("\n"));
          lines = [];
          continue;
        }
        lines.push(line);
        const open = /^(`{3,}|~{3,}|\$\$)/.exec(trimmed);
        if (open && !(open[1] === "$$" && trimmed.length > 2 && trimmed.endsWith("$$"))) fence = open[1];
      }
      if (lines.length) out.push(lines.join("\n"));
      return out;
    }
    function struckWords(before, after) {
      const others = String(after).split("\n").filter((line) => line.trim());
      let k = 0;
      return String(before).split("\n").map((line) => {
        if (!line.trim()) return line;
        const other = others[k++] || "";
        const ma = MARKER.exec(line)[0], mb = MARKER.exec(other)[0];
        let out = ma, gone = "";
        const flush = () => {
          if (!gone) return;
          const word = gone.trimEnd();
          out += `~~${word}~~${gone.slice(word.length)}`;
          gone = "";
        };
        for (const [kind, word] of wordOps(line.slice(ma.length), other.slice(mb.length))) {
          if (kind === "-") gone += word;
          else if (kind === "=") {
            flush();
            out += word;
          }
        }
        flush();
        return out;
      }).join("\n");
    }
    function beforeBlocks(before, now) {
      const a = noteBlocks(before), b = noteBlocks(now);
      const key = (text) => text.trim();
      const n = a.length, m = b.length;
      const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i2 = n - 1; i2 >= 0; i2 -= 1) {
        for (let j2 = m - 1; j2 >= 0; j2 -= 1) {
          t[i2][j2] = key(a[i2]) === key(b[j2]) ? t[i2 + 1][j2 + 1] + 1 : Math.max(t[i2 + 1][j2], t[i2][j2 + 1]);
        }
      }
      const runs = [];
      let gone = [], added = [];
      const flush = () => {
        if (gone.length || added.length) runs.push({ gone, added });
        gone = [];
        added = [];
      };
      let i = 0, j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && key(a[i]) === key(b[j])) {
          flush();
          runs.push({ same: a[i] });
          i += 1;
          j += 1;
        } else if (j >= m || i < n && t[i + 1][j] >= t[i][j + 1]) gone.push(a[i++]);
        else added.push(b[j++]);
      }
      flush();
      const count = (field) => {
        const out2 = /* @__PURE__ */ new Map();
        for (const run of runs) for (const text of run[field] || []) out2.set(key(text), (out2.get(key(text)) || 0) + 1);
        return out2;
      };
      const goneCount = count("gone"), addedCount = count("added");
      const movesOut = /* @__PURE__ */ new Map(), movesIn = /* @__PURE__ */ new Map();
      for (const [k, n2] of goneCount) {
        const moves = Math.min(n2, addedCount.get(k) || 0);
        if (moves) {
          movesOut.set(k, moves);
          movesIn.set(k, moves);
        }
      }
      const take = (moves, text) => {
        const left = moves.get(key(text)) || 0;
        if (left) moves.set(key(text), left - 1);
        return left > 0;
      };
      const out = [];
      for (const run of runs) {
        if (run.same !== void 0) {
          out.push({ kind: "same", markdown: run.same });
          continue;
        }
        const fresh = run.added.filter((text) => !take(movesIn, text));
        let k = 0;
        for (const text of run.gone) {
          if (take(movesOut, text)) {
            out.push({ kind: "moved", markdown: text });
            continue;
          }
          const other = fresh[k];
          if (other !== void 0 && markable(text, other)) {
            out.push({ kind: "changed", markdown: struckWords(text, other) });
            k += 1;
          } else out.push({ kind: "removed", markdown: text });
        }
        const left = fresh.slice(k);
        if (left.length) out.push({ kind: "added", markdown: excerpt(left[0]), count: left.length });
      }
      return out;
    }
    module2.exports = {
      wordTokens,
      wordOps,
      MARKER,
      UNMARKABLE,
      MAX_WORD_CELLS,
      formatChange,
      markable,
      changeMarks,
      textDiff,
      excerpt,
      noteBlocks,
      struckWords,
      beforeBlocks
    };
  }
});

// src/live/runs.js
var require_runs = __commonJS({
  "src/live/runs.js"(exports2, module2) {
    "use strict";
    var inside = (changes, from, to) => {
      let hit = false;
      changes.iterChangedRanges((a, b) => {
        if (!hit) hit = a === b ? from < a && a < to : a < to && b > from;
      });
      return hit;
    };
    var clashes = (owner, delta) => {
      let hit = false;
      delta.iterChangedRanges((from, to) => {
        if (!hit && from < to) hit = inside(owner, from, to);
      });
      return hit;
    };
    var starts = (splices, toDoc) => {
      const out = [];
      let shift = 0;
      for (const { from, to, insert } of splices) {
        const a = toDoc.mapPos(from, 1), b = from === to ? a : Math.max(a, toDoc.mapPos(to, -1));
        out.push(a + shift);
        shift += insert.length - (b - a);
      }
      return out;
    };
    var place = (rel, at) => {
      const out = { rails: [], ins: [], dels: [], formats: [], folds: [] };
      rel.forEach((piece, i) => {
        const s = at[i];
        if (piece.rail) out.rails.push([s + piece.rail[0], s + piece.rail[1]]);
        for (const [f, t] of piece.ins) out.ins.push([s + f, s + t]);
        for (const [p, text] of piece.dels) out.dels.push([s + p, text]);
        for (const [f, t] of piece.formats) out.formats.push([s + f, s + t]);
        if (piece.fold) out.folds.push([s, piece.fold.text, piece.fold.moved]);
      });
      return out;
    };
    var mapMarks = (at, changes) => {
      const range = ([f, t]) => {
        const a = changes.mapPos(f, 1);
        return [a, Math.max(a, changes.mapPos(t, -1))];
      };
      const point = ([p, ...rest]) => [changes.mapPos(p, -1), ...rest];
      return {
        rails: at.rails.map(range),
        ins: at.ins.map(range),
        dels: at.dels.map(point),
        formats: at.formats.map(range),
        folds: at.folds.map(point)
      };
    };
    function replay(ChangeSet, run, kept) {
      let agent = run.base, toDoc = ChangeSet.empty(run.base.length);
      const marks = /* @__PURE__ */ new Map();
      for (const step of run.steps) {
        if (kept.has(step.id)) {
          const onDoc = step.changes.map(toDoc);
          for (const [id, m] of marks) marks.set(id, mapMarks(m, onDoc));
          marks.set(step.id, place(step.rel, starts(step.splices, toDoc)));
          toDoc = toDoc.map(step.changes, true);
        } else {
          toDoc = step.changes.invert(agent).compose(toDoc);
        }
        agent = step.changes.apply(agent);
      }
      return { toDoc, marks };
    }
    function between(ChangeSet, run, toDoc) {
      const specs = [];
      const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) || [];
      run.toDoc.invert(run.agent).compose(toDoc).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        const a = lines(run.doc.sliceString(fromA, toA)), b = lines(inserted.toString());
        let i = 0, j = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
        while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1;
        if (i === a.length && i === b.length) return;
        const size = (list) => list.reduce((n, line) => n + line.length, 0);
        specs.push({
          from: fromA + size(a.slice(0, i)),
          to: toA - size(a.slice(a.length - j)),
          insert: b.slice(i, b.length - j).join("")
        });
      });
      return ChangeSet.of(specs, run.doc.length);
    }
    var dependents = (run, ids) => {
      const out = new Set(ids);
      for (let grew = true; grew; ) {
        grew = false;
        for (const step of run.steps) {
          if (!out.has(step.id) && step.needs.some((id) => out.has(id))) {
            out.add(step.id);
            grew = true;
          }
        }
      }
      return out;
    };
    var holdable = (run, ids) => {
      const byId = new Map(run.steps.map((step) => [step.id, step]));
      const blocked = new Set(run.steps.filter((step) => step.skipped).map((step) => step.id));
      for (let grew = true; grew; ) {
        grew = false;
        for (const step of run.steps) {
          if (!blocked.has(step.id) && step.needs.some((id) => blocked.has(id))) {
            blocked.add(step.id);
            grew = true;
          }
        }
      }
      const out = /* @__PURE__ */ new Set();
      const add = (id) => {
        if (out.has(id) || blocked.has(id) || !byId.has(id)) return;
        out.add(id);
        for (const need of byId.get(id).needs) add(need);
      };
      for (const id of ids) add(id);
      return out;
    };
    var same = (a, b) => a.size === b.size && [...a].every((id) => b.has(id));
    function moved(ChangeSet, run, kept, push) {
      const w = replay(ChangeSet, run, kept);
      const delta = between(ChangeSet, run, w.toDoc);
      if (clashes(run.owner, delta)) return null;
      const redo = (push ? [...run.redo, push] : run.redo).filter((group) => group.some((id) => !kept.has(id)));
      return {
        changes: delta.map(run.owner),
        run: {
          ...run,
          kept,
          doc: delta.apply(run.doc),
          toDoc: w.toDoc,
          owner: run.owner.map(delta, true),
          marks: w.marks,
          redo,
          latest: null,
          version: run.version + 1
        }
      };
    }
    function fromHistory(ChangeSet, run, tr) {
      const tries = [...run.redo].reverse().map((group) => ({ kept: holdable(run, [...run.kept, ...group]) }));
      for (const step of [...run.steps].reverse()) {
        if (step.skipped) continue;
        if (run.kept.has(step.id)) {
          const gone = dependents(run, [step.id]);
          tries.push({
            kept: new Set([...run.kept].filter((id) => !gone.has(id))),
            push: [...gone].filter((id) => run.kept.has(id))
          });
        } else {
          tries.push({ kept: holdable(run, [...run.kept, step.id]) });
        }
      }
      for (const { kept, push } of tries) {
        if (same(kept, run.kept)) continue;
        const next = moved(ChangeSet, run, kept, push);
        if (next && next.changes.apply(tr.startState.doc).eq(tr.newDoc)) return next.run;
      }
      return null;
    }
    var tipFor = (run, step) => {
      const parts = new Set(run.steps.filter((other) => other.partOf).map((other) => other.id));
      const inside2 = [...dependents(run, [step.id])].filter((id) => id !== step.id && run.kept.has(id) && !parts.has(id)).length;
      return `${step.label || step.id}${inside2 ? ` \xB7 also undoes ${inside2} inside it` : ""}`;
    };
    module2.exports = {
      inside,
      clashes,
      starts,
      place,
      mapMarks,
      replay,
      between,
      dependents,
      holdable,
      same,
      moved,
      fromHistory,
      tipFor
    };
  }
});

// src/live/widgets.js
var require_widgets = __commonJS({
  "src/live/widgets.js"(exports2, module2) {
    "use strict";
    var { excerpt, beforeBlocks } = require_diff();
    var DRAFT_RENDER_MS = 250;
    function makeWidgets(WidgetType, host, ui) {
      const renderManaged = (el, markdown, path, dom) => {
        const drawn = host.renderFor ? host.renderFor(el, markdown, path) : Promise.resolve(host.render(el, markdown, path)).then(() => null);
        return Promise.resolve(drawn).then((drop) => {
          if (!drop) return;
          if (dom.slimGone) drop();
          else (dom.slimDrops ||= []).push(drop);
        });
      };
      const destroyManaged = (dom) => {
        dom.slimGone = true;
        for (const drop of dom.slimDrops || []) drop();
        dom.slimDrops = null;
      };
      class Gone extends WidgetType {
        constructor(text, raw, path) {
          super();
          this.text = text;
          this.raw = raw;
          this.path = path;
        }
        eq(other) {
          return other.text === this.text && other.raw === this.raw;
        }
        toDOM() {
          const span = document.createElement("span");
          span.className = "slim-del";
          span.textContent = this.text;
          if (!this.raw) {
            const holder = document.createElement("div");
            renderManaged(holder, this.text, this.path, span).then(() => {
              if (span.slimGone) return;
              const p = holder.querySelector("p") || holder;
              if (p.childNodes.length) span.replaceChildren(...p.childNodes);
            }).catch(() => {
            });
          }
          return span;
        }
        destroy(dom) {
          destroyManaged(dom);
        }
      }
      const undoButton = (view, runId, id, tip) => {
        const button = document.createElement("button");
        button.className = "slim-undo";
        button.setAttribute("aria-label", `Undo: ${tip}`);
        if (host.icon) host.icon(button, "undo-2");
        if (!button.childNodes.length) button.textContent = "\u21BA";
        const label = button.appendChild(document.createElement("span"));
        label.className = "slim-undo-tip";
        label.textContent = `Undo \xB7 ${tip}`;
        button.onmousedown = (event) => event.preventDefault();
        button.onmouseenter = () => ui.showHover(view, runId, id);
        button.onmouseleave = () => ui.leaveHover(view);
        button.onclick = (event) => {
          event.preventDefault();
          const done = ui.undo(view, runId, [id]);
          if (done === "refused") host.refused?.(view, runId, id);
        };
        return button;
      };
      class Undo extends WidgetType {
        constructor(runId, id, tip, shown) {
          super();
          this.runId = runId;
          this.id = id;
          this.tip = tip;
          this.shown = shown;
        }
        eq(other) {
          return other.runId === this.runId && other.id === this.id && other.tip === this.tip && other.shown === this.shown;
        }
        toDOM(view) {
          const holder = document.createElement("span");
          holder.className = `slim-undo-holder${this.shown ? " is-shown" : ""}`;
          holder.dataset.key = `${this.runId}
${this.id}
${this.tip}`;
          holder.appendChild(undoButton(view, this.runId, this.id, this.tip));
          return holder;
        }
        // Hovering only shows or hides it: the button under the pointer stays the same element.
        updateDOM(dom) {
          if (dom.dataset.key !== `${this.runId}
${this.id}
${this.tip}`) return false;
          dom.classList.toggle("is-shown", this.shown);
          return true;
        }
        ignoreEvent() {
          return true;
        }
      }
      class Folded extends WidgetType {
        constructor(opts) {
          super();
          Object.assign(this, opts);
        }
        eq(other) {
          return other.key === this.key && other.hovered === this.hovered;
        }
        get key() {
          return JSON.stringify(["runId", "id", "text", "moved", "open", "undo", "path"].map((k) => this[k]));
        }
        toDOM(view) {
          const box = document.createElement("div");
          box.className = `slim-removed slim-change${this.hovered ? " is-hovered" : ""}`;
          box.dataset.slimRun = this.runId;
          box.dataset.slimChange = this.id;
          box.dataset.key = this.key;
          box.onmouseenter = () => ui.showHover(view, this.runId, this.id);
          box.onmouseleave = () => ui.leaveHover(view);
          const line = box.appendChild(document.createElement("button"));
          line.className = "slim-removed-line";
          line.setAttribute("aria-expanded", String(Boolean(this.open)));
          const struck = line.appendChild(document.createElement("s"));
          struck.textContent = excerpt(this.text) || "(blank lines)";
          if (this.moved) line.appendChild(document.createTextNode(" \xB7 moved"));
          line.title = this.moved ? "Show where it went" : this.open ? "Fold" : "Show what was removed";
          line.onmousedown = (event) => event.preventDefault();
          line.onclick = (event) => {
            event.preventDefault();
            if (this.moved) ui.reveal(view, this.runId, this.id);
            else ui.toggleOpen(view, this.runId, this.id);
          };
          if (this.open && !this.moved) {
            const full = box.appendChild(document.createElement("div"));
            full.className = "slim-removed-full";
            renderManaged(full, this.text, this.path, box).catch(() => {
              full.textContent = this.text;
            });
          }
          if (this.undo) {
            const holder = box.appendChild(document.createElement("span"));
            holder.className = `slim-undo-holder${this.hovered ? " is-shown" : ""}`;
            holder.appendChild(undoButton(view, this.runId, this.id, this.undo));
          }
          return box;
        }
        // Hovering only marks it: the box under the pointer stays the same element.
        updateDOM(dom) {
          if (dom.dataset.key !== this.key) return false;
          dom.classList.toggle("is-hovered", Boolean(this.hovered));
          dom.querySelector(".slim-undo-holder")?.classList.toggle("is-shown", Boolean(this.hovered));
          return true;
        }
        destroy(dom) {
          destroyManaged(dom);
        }
        ignoreEvent() {
          return true;
        }
      }
      class Before extends WidgetType {
        constructor(runId, text, path) {
          super();
          this.runId = runId;
          this.text = text;
          this.path = path;
        }
        eq(other) {
          return other.runId === this.runId && other.text === this.text;
        }
        toDOM(view) {
          const root = document.createElement("div");
          root.className = "slim-before";
          const bar = root.appendChild(document.createElement("div"));
          bar.className = "slim-before-bar";
          const title = bar.appendChild(document.createElement("b"));
          title.textContent = "Before SLIM's edits";
          const note = bar.appendChild(document.createElement("span"));
          note.textContent = "read-only";
          const back = bar.appendChild(document.createElement("button"));
          back.className = "slim-link";
          back.textContent = "Back to now";
          back.onmousedown = (event) => event.preventDefault();
          back.onclick = (event) => {
            event.preventDefault();
            ui.showBefore(view, this.runId, this.text, false);
          };
          for (const block of beforeBlocks(this.text, view.state.doc.toString())) {
            const el = root.appendChild(document.createElement("div"));
            if (block.kind === "added") {
              el.className = "slim-before-marker is-added";
              el.textContent = `+ added here: ${block.markdown}${block.count > 1 ? ` (and ${block.count - 1} more)` : ""}`;
              continue;
            }
            el.className = `slim-before-block${block.kind === "same" ? "" : ` slim-change is-${block.kind}`}`;
            renderManaged(el, block.markdown, this.path, root).catch(() => {
              el.textContent = block.markdown;
            });
            if (block.kind === "moved") {
              const marker = root.appendChild(document.createElement("div"));
              marker.className = "slim-before-marker is-moved";
              marker.textContent = "moved";
            }
          }
          return root;
        }
        destroy(dom) {
          destroyManaged(dom);
        }
        ignoreEvent() {
          return true;
        }
      }
      const paintDraft = (view, box, text, path) => {
        box.slimText = text;
        if (box.slimTimer) return;
        box.slimTimer = setTimeout(() => {
          box.slimTimer = null;
          box.slimAt = Date.now();
          const order = box.slimBegun = (box.slimBegun || 0) + 1;
          const shown = box.slimText, holder = document.createElement("div");
          const drawn = host.renderFor ? host.renderFor(holder, shown, path) : Promise.resolve(host.render(holder, shown, path)).then(() => null);
          Promise.resolve(drawn).then((drop) => {
            if (box.slimGone || order < (box.slimShown || 0)) {
              drop?.();
              return;
            }
            box.slimShown = order;
            box.slimDrop?.();
            box.slimDrop = drop;
            box.replaceChildren(...holder.childNodes);
            view.requestMeasure();
          }).catch(() => {
            if (!box.slimGone && order >= (box.slimShown || 0)) box.textContent = shown;
          });
        }, Math.max(0, DRAFT_RENDER_MS - (Date.now() - (box.slimAt || 0))));
      };
      class Draft extends WidgetType {
        constructor(id, text, path) {
          super();
          this.id = id;
          this.text = text;
          this.path = path;
        }
        eq(other) {
          return other.id === this.id && other.text === this.text;
        }
        toDOM(view) {
          const box = document.createElement("div");
          box.className = "slim-draft";
          box.dataset.draft = this.id;
          box.textContent = this.text;
          paintDraft(view, box, this.text, this.path);
          return box;
        }
        updateDOM(dom, view) {
          if (dom.dataset.draft !== this.id) return false;
          paintDraft(view, dom, this.text, this.path);
          return true;
        }
        destroy(dom) {
          dom.slimGone = true;
          clearTimeout(dom.slimTimer);
          dom.slimDrop?.();
        }
        ignoreEvent() {
          return true;
        }
      }
      return { Gone, Undo, Folded, Before, Draft };
    }
    module2.exports = { DRAFT_RENDER_MS, makeWidgets };
  }
});

// src/live/editor.js
var require_editor = __commonJS({
  "src/live/editor.js"(exports2, module2) {
    "use strict";
    var { changeMarks, textDiff } = require_diff();
    var {
      inside,
      starts,
      place,
      mapMarks,
      dependents,
      holdable,
      same,
      moved,
      fromHistory,
      tipFor
    } = require_runs();
    var { makeWidgets } = require_widgets();
    function makeLiveEditor(cm, host) {
      const { StateField, StateEffect, ChangeSet, Text, EditorState } = cm.state;
      const { EditorView, Decoration, WidgetType, ViewPlugin } = cm.view;
      const isolate = cm.commands?.isolateHistory;
      const AGENT = "slim.agent", UNDO = "slim.undo", REDO = "slim.redo", RESTORE = "slim.restore";
      const setRun = StateEffect.define();
      const clearRuns = StateEffect.define();
      const showBefore = StateEffect.define();
      const setDraft = StateEffect.define();
      const focused = /* @__PURE__ */ new WeakMap();
      const leaving = /* @__PURE__ */ new WeakMap();
      const LEAVE_MS = 500;
      const pathOf = (state) => host.infoField && state.field(host.infoField, false)?.file?.path || null;
      const livePreview = (state) => !host.livePreviewField || state.field(host.livePreviewField, false) !== false;
      const own = (spec) => ({ ...spec, annotations: isolate ? isolate.of("full") : void 0 });
      const runsField = StateField.define({
        create: () => /* @__PURE__ */ new Map(),
        update(runs, tr) {
          const mine = /* @__PURE__ */ new Map();
          for (const effect of tr.effects) {
            if (effect.is(clearRuns)) return /* @__PURE__ */ new Map();
            if (effect.is(setRun)) mine.set(effect.value.id, effect.value.run);
          }
          if (!mine.size && !tr.docChanged) return runs;
          const path = pathOf(tr.state);
          const history = tr.isUserEvent("undo") || tr.isUserEvent("redo");
          const next = /* @__PURE__ */ new Map();
          for (const [id, run] of runs) {
            if (mine.has(id)) continue;
            if (!tr.docChanged) {
              next.set(id, run);
              continue;
            }
            if (run.path && path && run.path !== path) continue;
            next.set(id, history && fromHistory(ChangeSet, run, tr) || { ...run, owner: run.owner.compose(tr.changes) });
          }
          for (const [id, run] of mine) if (run) next.set(id, run);
          return next;
        }
      });
      const beforeField = StateField.define({
        create: () => null,
        update(value, tr) {
          const path = pathOf(tr.state);
          if (value && value.path && path && value.path !== path) value = null;
          for (const effect of tr.effects) if (effect.is(showBefore)) value = effect.value;
          return value;
        },
        // Read-only while it shows, and no say at all otherwise: these facets take the first value
        // given, so a value here would overrule whatever else makes the editor read-only.
        provide: (field) => [
          EditorView.editable.computeN([field], (state) => state.field(field) ? [false] : []),
          EditorState.readOnly.computeN([field], (state) => state.field(field) ? [true] : [])
        ]
      });
      const runOf = (state, runId) => state.field(runsField, false)?.get(runId) || null;
      const { Gone, Undo, Folded, Before, Draft } = makeWidgets(WidgetType, host, {
        showHover: (view, runId, id) => showHover(view, runId, id),
        leaveHover: (view) => leaveHover(view),
        undo: (view, runId, ids) => api.undo(view, runId, ids),
        reveal: (view, runId, id) => api.reveal(view, runId, id),
        toggleOpen: (view, runId, id) => api.toggleOpen(view, runId, id),
        showBefore: (view, runId, text, on) => api.showBefore(view, runId, text, on)
      });
      function draw(state) {
        const runs = state.field(runsField, false);
        if (!runs?.size) return Decoration.none;
        const { doc } = state;
        const raw = !livePreview(state);
        const path = pathOf(state) || "";
        const clamp = (pos) => Math.max(0, Math.min(doc.length, pos));
        const ranges = [];
        for (const run of runs.values()) {
          if (!run.marks || !run.display.marks || run.owner.newLength !== doc.length) continue;
          const settled = !run.active;
          const drawn = [], lines = /* @__PURE__ */ new Map();
          for (const step of run.steps) {
            const root = step.partOf || step.id;
            if (!run.kept.has(step.id) || !run.kept.has(root) || !run.marks.has(step.id)) continue;
            const at = mapMarks(run.marks.get(step.id), run.owner);
            drawn.push({ step, root, at });
            if (!lines.has(root)) lines.set(root, /* @__PURE__ */ new Set());
            for (const [f, t] of at.rails) {
              if (t <= f) continue;
              let end = t;
              while (end > f + 1 && doc.sliceString(end - 1, end) === "\n") end -= 1;
              for (let pos = clamp(f); pos <= clamp(end - 1) && pos < doc.length + 1; ) {
                const line = doc.lineAt(pos);
                lines.get(root).add(line.from);
                if (line.to >= doc.length) break;
                pos = line.to + 1;
              }
            }
          }
          const byId = new Map(run.steps.map((step) => [step.id, step]));
          for (const [root, starts2] of lines) {
            const hovered = run.display.hover === root;
            const cls = `slim-change${hovered ? " is-hovered" : ""}${run.latest === root ? " slim-arrive" : ""}`;
            const attributes = { "data-slim-run": run.id, "data-slim-change": root };
            for (const from of starts2) ranges.push(Decoration.line({ class: cls, attributes }).range(from));
            if (settled && starts2.size) {
              const widget = new Undo(run.id, root, tipFor(run, byId.get(root)), hovered);
              ranges.push(Decoration.widget({ widget, side: -1 }).range(Math.min(...starts2)));
            }
          }
          for (const { step, root, at } of drawn) {
            if (step.id !== root) continue;
            for (const [f, t] of at.ins) if (t > f) ranges.push(Decoration.mark({ class: "slim-ins" }).range(clamp(f), clamp(t)));
            for (const [f, t] of at.formats) if (t > f) ranges.push(Decoration.mark({ class: "slim-format" }).range(clamp(f), clamp(t)));
            for (const [p, text] of at.dels) {
              ranges.push(Decoration.widget({ widget: new Gone(text, raw, path), side: -1 }).range(clamp(p)));
            }
            at.folds.forEach(([p, text, isMove], k) => {
              const widget = new Folded({
                runId: run.id,
                id: root,
                text,
                moved: isMove,
                path,
                open: run.display.open.has(root),
                hovered: run.display.hover === root,
                undo: settled && !lines.get(root).size && k === 0 ? tipFor(run, step) : null
              });
              ranges.push(Decoration.widget({ widget, block: true, side: -1 }).range(doc.lineAt(clamp(p)).from));
            });
          }
        }
        return Decoration.set(ranges, true);
      }
      const marksField = StateField.define({
        create: draw,
        update(value, tr) {
          const was = tr.startState, now = tr.state;
          if (tr.docChanged || was.field(runsField, false) !== now.field(runsField, false) || livePreview(was) !== livePreview(now)) return draw(now);
          return value;
        },
        provide: (field) => EditorView.decorations.from(field)
      });
      const beforeMarks = StateField.define({
        create: () => Decoration.none,
        update(value, tr) {
          const shown = tr.state.field(beforeField, false);
          if (!shown) return Decoration.none;
          if (!tr.docChanged && shown === tr.startState.field(beforeField, false)) return value;
          const widget = new Before(shown.runId, shown.text, pathOf(tr.state) || "");
          return Decoration.set([Decoration.replace({ widget, block: true }).range(0, tr.state.doc.length)]);
        },
        provide: (field) => EditorView.decorations.from(field)
      });
      const draftsField = StateField.define({
        create: () => /* @__PURE__ */ new Map(),
        update(drafts, tr) {
          let next = drafts;
          const path = pathOf(tr.state);
          if (drafts.size && (tr.docChanged || path !== pathOf(tr.startState))) {
            next = new Map([...drafts].filter(([, d]) => !(d.path && path && d.path !== path)).map(([id, d]) => {
              if (!tr.docChanged) return [id, d];
              if (d.from === d.to) {
                const at = tr.changes.mapPos(d.from, -1);
                return [id, { ...d, from: at, to: at }];
              }
              const from = tr.changes.mapPos(d.from, 1);
              return [id, { ...d, from, to: Math.max(from, tr.changes.mapPos(d.to, -1)) }];
            }));
          }
          for (const effect of tr.effects) {
            if (!effect.is(setDraft)) continue;
            const { start, grow, end, endRun, rename } = effect.value;
            next = new Map(next);
            if (start) next.set(start.id, start);
            if (grow && next.has(grow.id)) next.set(grow.id, { ...next.get(grow.id), text: next.get(grow.id).text + grow.text });
            if (end != null) next.delete(end);
            for (const [id, d] of next) {
              if (endRun != null && d.runId === endRun) next.delete(id);
              if (rename && d.runId === rename.from) next.set(id, { ...d, runId: rename.to });
            }
          }
          return next;
        }
      });
      const draftsOf = (state, runId) => [...state.field(draftsField, false)?.values() || []].some((d) => d.runId === runId);
      const draftMarks = StateField.define({
        create: () => Decoration.none,
        update(value, tr) {
          const drafts = tr.state.field(draftsField, false);
          if (drafts === tr.startState.field(draftsField, false) && !tr.docChanged) return value;
          if (!drafts?.size) return Decoration.none;
          const { doc } = tr.state;
          const path = pathOf(tr.state) || "";
          const ranges = [];
          for (const d of drafts.values()) {
            const from = Math.min(d.from, doc.length), to = Math.min(Math.max(d.to, from), doc.length);
            for (let pos = from; pos < to; ) {
              const line2 = doc.lineAt(pos);
              ranges.push(Decoration.line({ class: "slim-drafting" }).range(line2.from));
              if (line2.to >= doc.length) break;
              pos = line2.to + 1;
            }
            const line = doc.lineAt(to), widget = new Draft(d.id, d.text, path);
            ranges.push(to === line.from ? Decoration.widget({ widget, block: true, side: -1 }).range(to) : Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
          }
          return Decoration.set(ranges, true);
        },
        provide: (field) => EditorView.decorations.from(field)
      });
      const tracker = ViewPlugin.fromClass(class {
        constructor(view) {
          this.view = view;
          host.views.add(view);
          focused.set(view, view.hasFocus ? Date.now() : 0);
        }
        update(update) {
          if (update.focusChanged && update.view.hasFocus) focused.set(update.view, Date.now());
          const was = update.startState.field(runsField, false), now = update.state.field(runsField, false);
          const told = /* @__PURE__ */ new Set();
          if (was !== now) {
            for (const [id, run] of was) if (!run.pending && now.get(id)?.version !== run.version) told.add(id);
            for (const [id, run] of now) if (!run.pending && !was.has(id)) told.add(id);
          }
          const before = update.startState.field(beforeField, false), after = update.state.field(beforeField, false);
          if (before !== after) {
            for (const shown of [before, after]) if (shown) told.add(shown.runId);
          }
          if (told.size) queueMicrotask(() => {
            for (const id of told) host.changed?.(update.view, id);
          });
        }
        destroy() {
          host.views.delete(this.view);
          clearTimeout(leaving.get(this.view));
          leaving.delete(this.view);
        }
      });
      const showHover = (view, runId, id) => {
        clearTimeout(leaving.get(view));
        leaving.delete(view);
        const runs = view.state.field(runsField, false);
        if (!runs) return;
        const effects = [];
        for (const run of runs.values()) {
          const want = run.id === runId ? id : null;
          if (run.display.hover !== want) {
            effects.push(setRun.of({ id: run.id, run: { ...run, display: { ...run.display, hover: want } } }));
          }
        }
        if (effects.length) view.dispatch({ effects });
      };
      const leaveHover = (view) => {
        const runs = view.state.field(runsField, false);
        if (leaving.has(view) || ![...runs?.values() || []].some((run) => run.display.hover)) return;
        leaving.set(view, setTimeout(() => {
          leaving.delete(view);
          showHover(view, null, null);
        }, LEAVE_MS));
      };
      const hover = (view, target) => {
        const el = target?.closest?.("[data-slim-change]");
        if (el) showHover(view, el.dataset.slimRun, el.dataset.slimChange);
        else leaveHover(view);
        return false;
      };
      const api = {
        extension: [
          runsField,
          marksField,
          beforeField,
          beforeMarks,
          draftsField,
          draftMarks,
          tracker,
          EditorView.domEventHandlers({
            mouseover: (event, view) => hover(view, event.target),
            mouseleave: (_event, view) => hover(view, null)
          })
        ],
        pathOf: (view) => pathOf(view.state),
        focusedAt: (view) => focused.get(view) || 0,
        // A run starts on the text that was sent, at Send: every keystroke from then on is the
        // owner's, mapped exactly (anything already typed counts as one replace). Until the server
        // names the run it is `pending`, under the chat's own name, and the chat is not told of it.
        startRun(view, { id, base, pending = false }) {
          const sent = Text.of(String(base).split("\n"));
          const now = view.state.doc.toString();
          const run = {
            id,
            path: pathOf(view.state),
            base: sent,
            agent: sent,
            doc: sent,
            steps: [],
            kept: /* @__PURE__ */ new Set(),
            toDoc: ChangeSet.empty(sent.length),
            owner: ChangeSet.of(textDiff(String(base), now), sent.length),
            marks: /* @__PURE__ */ new Map(),
            redo: [],
            active: true,
            latest: null,
            version: 1,
            pending,
            display: { marks: true, hover: null, open: /* @__PURE__ */ new Set() }
          };
          view.dispatch({ effects: setRun.of({ id, run }) });
        },
        // The server's name for a run started at Send; false when the editor no longer has it.
        claimRun(view, from, to) {
          const run = runOf(view.state, from);
          if (!run) return false;
          view.dispatch({ effects: [
            setRun.of({ id: from, run: null }),
            setDraft.of({ rename: { from, to } }),
            setRun.of({ id: to, run: { ...run, id: to, pending: false, version: run.version + 1 } })
          ] });
          return true;
        },
        // A question answered, or a request that never became a run: nothing to keep.
        dropRun(view, id) {
          const effects = draftsOf(view.state, id) ? [setDraft.of({ endRun: id })] : [];
          if (runOf(view.state, id)) effects.push(setRun.of({ id, run: null }));
          if (effects.length) view.dispatch({ effects });
        },
        // A change's text while the model writes it, at its place in the server's copy (UTF-16 units
        // of that copy, as splices are), shown where that place is now. False when the editor has no
        // such run or the place is not in its copy.
        startDraft(view, runId, { id, from, to, text = "" }) {
          const run = runOf(view.state, runId), path = pathOf(view.state);
          if (!run || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > run.agent.length) return false;
          if (run.path && path && run.path !== path) return false;
          const point = (pos, side) => run.owner.mapPos(run.toDoc.mapPos(pos, side), side);
          const a = point(from, from === to ? -1 : 1), b = from === to ? a : Math.max(a, point(to, -1));
          const effects = [setDraft.of({ start: { id: String(id), runId, path: run.path, from: a, to: b, text: String(text) } })];
          if (!view.hasFocus) effects.push(EditorView.scrollIntoView(b, { y: "nearest", yMargin: 80 }));
          view.dispatch({ effects });
          return true;
        },
        growDraft(view, id, text) {
          if (text && view.state.field(draftsField, false)?.has(id)) view.dispatch({ effects: setDraft.of({ grow: { id, text } }) });
        },
        endDraft(view, id) {
          if (view.state.field(draftsField, false)?.has(id)) view.dispatch({ effects: setDraft.of({ end: id }) });
        },
        // One change as the server made it: splices on its copy, in order. It lands where those
        // splices sit now, unless the owner has edited there (or undone what it changes), or a change
        // it needs is not in the note: then it is skipped, and later changes still land where they
        // belong.
        applyChange(view, runId, change) {
          const run = runOf(view.state, runId);
          if (!run || !run.active) return "skipped";
          const splices = (change.splices || []).map(({ from, to, insert }) => ({ from, to, insert: String(insert ?? "") }));
          let end = 0;
          for (const s of splices) {
            if (!Number.isInteger(s.from) || !Number.isInteger(s.to) || s.from < end || s.to < s.from || s.to > run.agent.length) {
              return "skipped";
            }
            end = s.to;
          }
          const changes = ChangeSet.of(splices, run.agent.length);
          const pieces = splices.map((s) => ({ old: run.agent.sliceString(s.from, s.to), now: s.insert }));
          const needs = new Set((change.needs || []).map(String));
          for (const earlier of run.steps) {
            const cut = earlier.regions.some(([a, b]) => splices.some(({ from, to }) => from < to ? from < b && to > a : a < from && from < b));
            if (cut) needs.add(earlier.id);
          }
          const named = change.part_of == null ? null : run.steps.find((earlier) => earlier.id === String(change.part_of));
          const partOf = named ? named.partOf || named.id : null;
          if (partOf) needs.add(partOf);
          let shift = 0;
          const regions = [];
          for (const { from, to, insert } of splices) {
            if (insert) regions.push([from + shift, from + shift + insert.length]);
            shift += insert.length - (to - from);
          }
          const remap = (step2) => ({ ...step2, regions: step2.regions.map(([a, b]) => {
            const f = changes.mapPos(a, 1);
            return [f, Math.max(f, changes.mapPos(b, -1))];
          }) });
          const step = {
            id: String(change.id),
            label: change.label || "",
            op: change.op || "",
            step: change.step,
            partOf,
            needs: [...needs],
            splices,
            changes,
            regions,
            rel: changeMarks(change.op, pieces)
          };
          const at = splices.map(({ from, to }) => {
            const a = run.toDoc.mapPos(from, 1);
            return [a, from === to ? a : Math.max(a, run.toDoc.mapPos(to, -1))];
          });
          const touched = run.steps.some((earlier) => needs.has(earlier.id) && !run.kept.has(earlier.id)) || splices.some(({ from, to }) => run.toDoc.touchesRange(from, to)) || at.some(([from, to]) => run.owner.touchesRange(from, to));
          const agent = changes.apply(run.agent);
          const steps = run.steps.map(remap);
          if (touched) {
            const next2 = {
              ...run,
              steps: [...steps, { ...step, skipped: true }],
              agent,
              toDoc: changes.invert(run.agent).compose(run.toDoc),
              version: run.version + 1
            };
            view.dispatch({ effects: setRun.of({ id: runId, run: next2 }) });
            return "skipped";
          }
          const onDoc = changes.map(run.toDoc);
          const marks = new Map([...run.marks].map(([id, m]) => [id, mapMarks(m, onDoc)]));
          marks.set(step.id, place(step.rel, starts(splices, run.toDoc)));
          const next = {
            ...run,
            steps: [...steps, step],
            agent,
            kept: /* @__PURE__ */ new Set([...run.kept, step.id]),
            doc: onDoc.apply(run.doc),
            toDoc: run.toDoc.map(changes, true),
            owner: run.owner.map(onDoc, true),
            marks,
            latest: partOf || step.id,
            version: run.version + 1
          };
          const landing = onDoc.map(run.owner);
          const effects = [setRun.of({ id: runId, run: next })];
          if (!view.hasFocus) {
            let first = null;
            landing.iterChangedRanges((_fromA, _toA, fromB) => {
              if (first === null) first = fromB;
            });
            if (first !== null) effects.push(EditorView.scrollIntoView(first, { y: "nearest", yMargin: 80 }));
          }
          view.dispatch(own({ changes: landing, effects, userEvent: AGENT }));
          return "applied";
        },
        // The run is over: no more changes come, and ↺ appears.
        endRun(view, runId) {
          const run = runOf(view.state, runId);
          const effects = draftsOf(view.state, runId) ? [setDraft.of({ endRun: runId })] : [];
          if (run?.active) effects.push(setRun.of({ id: runId, run: { ...run, active: false, latest: null, version: run.version + 1 } }));
          if (effects.length) view.dispatch({ effects });
        },
        // ↺: these changes and everything made inside them, as one step. Refused, not forced, when
        // the owner has edited that text since.
        undo(view, runId, ids) {
          const run = runOf(view.state, runId);
          if (!run) return "gone";
          const gone = dependents(run, ids);
          const kept = new Set([...run.kept].filter((id) => !gone.has(id)));
          if (same(kept, run.kept)) return "nothing";
          const next = moved(ChangeSet, run, kept, [...run.kept].filter((id) => gone.has(id)));
          if (!next) return "refused";
          view.dispatch(own({ changes: next.changes, effects: setRun.of({ id: runId, run: next.run }), userEvent: UNDO }));
          return "undone";
        },
        // Puts back what the last ↺ (or Undo all) took out.
        redo(view, runId) {
          const run = runOf(view.state, runId);
          const group = run?.redo.at(-1);
          if (!group) return "nothing";
          const kept = holdable(run, [...run.kept, ...group]);
          const next = moved(ChangeSet, run, kept, null);
          if (!next) return "refused";
          next.run.redo = run.redo.slice(0, -1).filter((g) => g.some((id) => !kept.has(id)));
          view.dispatch(own({ changes: next.changes, effects: setRun.of({ id: runId, run: next.run }), userEvent: REDO }));
          return "redone";
        },
        // Every change the owner has not edited since, and what those need, comes out as one step.
        // A change and those `part_of` it go or stay together, and are counted once.
        undoAll(view, runId) {
          const run = runOf(view.state, runId);
          if (!run || !run.kept.size) return { undone: 0, kept: 0 };
          const rootOf = new Map(run.steps.map((step) => [step.id, step.partOf || step.id]));
          const edited = new Set([...run.kept].filter((id) => (run.marks.get(id)?.rails || []).some(([f, t]) => inside(run.owner, f, t))).map((id) => rootOf.get(id)));
          let kept = new Set([...run.kept].filter((id) => edited.has(rootOf.get(id))));
          for (let size = -1; size !== kept.size; ) {
            size = kept.size;
            kept = holdable(run, kept);
            for (const id of run.kept) if (kept.has(rootOf.get(id))) kept.add(id);
          }
          const gone = [...run.kept].filter((id) => !kept.has(id));
          const roots = (ids) => [...ids].filter((id) => rootOf.get(id) === id).length;
          const next = gone.length ? moved(ChangeSet, run, kept, gone) : null;
          if (!next) return { undone: 0, kept: roots(run.kept) };
          view.dispatch(own({ changes: next.changes, effects: setRun.of({ id: runId, run: next.run }), userEvent: UNDO }));
          return { undone: roots(gone), kept: roots(kept) };
        },
        setMarks(view, runId, on) {
          const run = runOf(view.state, runId);
          if (run && run.display.marks !== on) {
            view.dispatch({ effects: setRun.of({ id: runId, run: { ...run, display: { ...run.display, marks: on }, version: run.version + 1 } }) });
          }
        },
        toggleOpen(view, runId, id) {
          const run = runOf(view.state, runId);
          if (!run) return;
          const open = new Set(run.display.open);
          if (open.has(id)) open.delete(id);
          else open.add(id);
          view.dispatch({ effects: setRun.of({ id: runId, run: { ...run, display: { ...run.display, open } } }) });
        },
        // A moved block: show where it went.
        reveal(view, runId, id) {
          const run = runOf(view.state, runId);
          const at = run?.marks.get(id) && mapMarks(run.marks.get(id), run.owner);
          const pos = at?.rails[0]?.[0] ?? at?.folds[0]?.[0];
          if (pos != null && pos <= view.state.doc.length) {
            view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
          }
        },
        // The note as it was before the run, drawn over the note: read-only, the file untouched.
        showBefore(view, runId, beforeText, on) {
          const shown = view.state.field(beforeField, false);
          if (!on && shown?.runId !== runId) return;
          view.dispatch({
            effects: showBefore.of(on ? { runId, text: String(beforeText), path: pathOf(view.state) } : null)
          });
        },
        showing: (view) => view.state.field(beforeField, false)?.runId || null,
        // The note as it was before the run, as one editor change: Cmd-Z takes it back. The runs'
        // marks go with it.
        restore(view, beforeText) {
          view.dispatch(own({
            changes: textDiff(view.state.doc.toString(), String(beforeText)),
            effects: [clearRuns.of(null), showBefore.of(null)],
            userEvent: RESTORE
          }));
        },
        state(view, runId) {
          const run = runOf(view.state, runId);
          if (!run) return null;
          const changes = run.steps.map((step) => ({
            id: step.id,
            label: step.label,
            state: step.skipped ? "skipped" : run.kept.has(step.id) ? "applied" : "undone"
          }));
          return {
            changes,
            undone: changes.filter((change) => change.state === "undone").length,
            redoable: run.redo.length > 0,
            active: run.active,
            marks: run.display.marks,
            before: api.showing(view) === runId,
            touched: !run.owner.empty
          };
        }
      };
      return api;
    }
    module2.exports = { makeLiveEditor };
  }
});

// src/recorder/clock.js
var require_clock = __commonJS({
  "src/recorder/clock.js"(exports2, module2) {
    "use strict";
    function pad(n) {
      return String(n).padStart(2, "0");
    }
    function clockSeconds(clock, now) {
      if (!clock) return 0;
      return Math.floor(clock.base + (clock.since == null ? 0 : (now - clock.since) / 1e3));
    }
    function hhmmss(totalSeconds) {
      const s = Math.floor(totalSeconds);
      return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}`;
    }
    module2.exports = { pad, clockSeconds, hhmmss };
  }
});

// src/recorder/meeting-note.js
var require_meeting_note = __commonJS({
  "src/recorder/meeting-note.js"(exports2, module2) {
    "use strict";
    var { MarkdownRenderer } = require("obsidian");
    var { randomUUID } = require("crypto");
    var nodePath = require("path");
    var { pad } = require_clock();
    var STAGING_DIR = "Attachments/_incoming";
    var RECORDER_ATTACHMENTS = "Attachments/Recorder";
    var ARCHIVE_DIR = "Attachments/Recordings";
    var DRAFT_SUFFIX = ".slim-draft.md";
    var DRAFT_FOLDER = "Notes/_unfiled";
    var EMPTY_MEETING_BLOCK = "````slim-meeting\n\n````\n\n";
    var TYPES = [
      ["meeting-note", "Meeting"],
      ["lecture", "Lecture"],
      ["idea", "Idea"],
      ["note", "Note"]
    ];
    function recordingIdFromStaged(filePath) {
      return nodePath.posix.basename(filePath, ".webm").replace(/-\d{3}$/, "");
    }
    function localDay(d = /* @__PURE__ */ new Date()) {
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    }
    function recordingId() {
      const d = /* @__PURE__ */ new Date();
      const date = localDay(d);
      const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      return `${date}T${time}-${randomUUID().slice(0, 8)}`;
    }
    function splitMeetingNote(text) {
      const source = String(text || "");
      let frontmatter = "";
      let body = source;
      if (source.startsWith("---\n")) {
        const end = source.indexOf("\n---", 4);
        if (end >= 0) {
          const after = end + 4;
          frontmatter = source.slice(0, after);
          body = source.slice(after).replace(/^\r?\n/, "");
        }
      }
      let managed = body;
      let tail = "";
      const blockOpen = body.match(/^(`{3,})slim-meeting[^\n]*\n/m);
      if (blockOpen) {
        const fence = blockOpen[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const afterOpen = body.slice(blockOpen.index + blockOpen[0].length);
        const close = afterOpen.match(new RegExp(`^${fence}[ \\t]*(?:\\r?\\n|$)`, "m"));
        if (close) {
          managed = afterOpen.slice(0, close.index);
          tail = afterOpen.slice(close.index + close[0].length);
        }
      }
      const summaryMatch = managed.match(/<!-- slim:summary[^\n]*-->\s*\n## (?:Facts|Summary)\s*\n([\s\S]*?)\n<!-- \/slim:summary -->/);
      const notesMatch = managed.match(/(?:^|\n)## Notes\s*\n([\s\S]*?)(?=\n## Transcript\s*(?:\n|$))/);
      const transcriptMatch = managed.match(/(?:^|\n)## Transcript\s*\n([\s\S]*)$/);
      return {
        frontmatter,
        summary: summaryMatch ? summaryMatch[1].trim() : "",
        notes: notesMatch ? notesMatch[1].replace(/^\r?\n/, "").replace(/\s+$/, "") : "",
        transcript: transcriptMatch ? transcriptMatch[1].trim() : "",
        tail
      };
    }
    function frontmatterScalar(text, key) {
      const frontmatter = splitMeetingNote(text).frontmatter;
      if (!frontmatter) return "";
      const escaped = String(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = frontmatter.match(new RegExp(`^${escaped}:\\s*(.*?)\\s*$`, "m"));
      if (!match) return "";
      return match[1].trim().replace(/^(["'])(.*)\1$/, "$2");
    }
    function hasMeetingBlock(text) {
      return /^`{3,}slim-meeting[^\n]*$/m.test(String(text || ""));
    }
    function embedLegacyMeetingBlock(text) {
      const source = String(text || "");
      if (hasMeetingBlock(source)) return source;
      let split = 0;
      if (source.startsWith("---\n")) {
        const end = source.indexOf("\n---", 4);
        if (end >= 0) split = end + 4;
      }
      const before = source.slice(0, split);
      const body = source.slice(split).replace(/^\r?\n+/, "").replace(/\s+$/, "");
      const longest = Math.max(0, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length));
      const fence = "`".repeat(Math.max(4, longest + 1));
      return `${before}${before ? "\n\n" : ""}${fence}slim-meeting
${body}
${fence}

`;
    }
    var FACT_QUOTE = /[ \t]*<!--q(.*?)-->[ \t]*$/;
    var LIST_LINE = /^\s*(?:[-*+]|\d+\.)\s/;
    function factQuotes(markdown) {
      const quotes = [];
      const lines = String(markdown || "").split("\n").map((line) => {
        const found = line.match(FACT_QUOTE);
        const quote = found ? found[1].trim().replace(/\s+/g, " ") : "";
        if (LIST_LINE.test(line)) quotes.push(quote === "screenshot" ? "" : quote);
        return found ? line.slice(0, found.index) : line;
      });
      return { markdown: lines.join("\n"), quotes };
    }
    function quoteWords(text) {
      const said = String(text || "").replace(/\*\*(?:Me|Them):\*\*/g, (label) => " ".repeat(label.length));
      return Array.from(
        said.matchAll(/[\p{L}\p{N}\p{M}]+/gu),
        (m) => ({ word: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length })
      );
    }
    function findQuote(transcript, quote) {
      const first = String(quote || "").split(/\.{3,}|…/).find((piece) => quoteWords(piece).length) || "";
      const wanted = quoteWords(first).map((w) => w.word);
      const words = quoteWords(transcript);
      if (!wanted.length) return null;
      for (let i = 0; i + wanted.length <= words.length; i += 1) {
        if (words[i].word !== wanted[0]) continue;
        let j = 1;
        while (j < wanted.length && words[i + j].word === wanted[j]) j += 1;
        if (j === wanted.length) return { start: words[i].start, end: words[i + j - 1].end };
      }
      return null;
    }
    function markQuote(transcript, quote) {
      const text = String(transcript || "");
      const hit = findQuote(text, quote);
      if (!hit) return text;
      const stop = text.slice(hit.start, hit.end).search(/\r?\n\s*\r?\n/);
      const end = stop >= 0 ? hit.start + stop : hit.end;
      return `${text.slice(0, hit.start)}<mark class="slim-quote-hit">${text.slice(hit.start, end)}</mark>${text.slice(end)}`;
    }
    function wireFactQuotes(root, quotes, transcript, onQuote) {
      if (!root || typeof root.querySelectorAll !== "function" || !onQuote) return;
      const items = Array.from(root.querySelectorAll("li"));
      if (items.length !== quotes.length) return;
      items.forEach((item, i) => {
        if (!quotes[i] || !findQuote(transcript, quotes[i])) return;
        if (item.classList && typeof item.classList.add === "function") item.classList.add("slim-fact-quoted");
        item.addEventListener("click", (e) => {
          if (e && e.target && typeof e.target.closest === "function" && e.target.closest("a, input")) return;
          onQuote(quotes[i]);
        });
      });
    }
    function renderMeetingTabs(app, el, parts, sourcePath, {
      editable = false,
      component = null,
      activeTab = "summary",
      onTab = null,
      summaryPane = null,
      notesPane = null,
      onQuote = null,
      quote = ""
    } = {}) {
      const renderMarkdown = (target, markdown) => {
        if (!markdown) {
          target.createEl("p", { cls: "slim-empty", text: "Nothing was captured here." });
          return void 0;
        }
        if (MarkdownRenderer && typeof MarkdownRenderer.render === "function") {
          return MarkdownRenderer.render(app, markdown, target, sourcePath || "", component).catch((e) => {
            console.error("[slim] render meeting", e);
            target.setText(markdown);
          });
        }
        target.setText(markdown);
        return void 0;
      };
      const after = (rendered, then) => {
        if (rendered && typeof rendered.then === "function") rendered.then(then);
        else then();
      };
      const tabs = el.createDiv({ cls: "slim-object-tabs", attr: { role: "tablist" } });
      [["summary", "Facts"], ["notes", "My notes"], ["transcript", "Transcript"]].forEach(([value, label]) => {
        const tab = tabs.createEl("button", {
          cls: `slim-object-tab${activeTab === value ? " is-active" : ""}`,
          text: label,
          attr: { role: "tab", "aria-selected": String(activeTab === value) }
        });
        tab.addEventListener("click", () => {
          if (onTab) onTab(value);
        });
      });
      const body = el.createDiv({ cls: `slim-object-body is-${activeTab}` });
      if (activeTab === "summary") {
        body.createDiv({ cls: "slim-object-section-label", text: "Facts from this recording" });
        if (editable && summaryPane) summaryPane(body);
        else {
          const facts = factQuotes(parts.summary);
          const target = body.createDiv({ cls: "slim-rendered-markdown" });
          after(
            renderMarkdown(target, facts.markdown),
            () => wireFactQuotes(target, facts.quotes, parts.transcript, onQuote)
          );
        }
      } else if (activeTab === "notes") {
        body.createDiv({ cls: "slim-object-section-label", text: "Your notes" });
        if (editable && notesPane) notesPane(body);
        else renderMarkdown(body.createDiv({ cls: "slim-rendered-markdown" }), parts.notes);
      } else {
        body.createDiv({ cls: "slim-object-section-label", text: "Raw transcript \u2014 read only" });
        const target = body.createDiv({ cls: "slim-rendered-markdown slim-transcript" });
        after(renderMarkdown(target, quote ? markQuote(parts.transcript, quote) : parts.transcript), () => {
          const hit = quote && typeof target.querySelector === "function" ? target.querySelector("mark.slim-quote-hit") : null;
          if (hit && typeof hit.scrollIntoView === "function") hit.scrollIntoView({ block: "center" });
        });
      }
      return body;
    }
    function renderPassiveMeetingBlock(app, plugin, el, source, sourcePath) {
      const body = String(source || "");
      const longestFence = Math.max(0, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length));
      const fence = "`".repeat(Math.max(4, longestFence + 1));
      const parts = splitMeetingNote(`${fence}slim-meeting
${body}
${fence}`);
      let activeTab = "summary";
      let quote = "";
      const openQuote = (value) => {
        quote = value;
        activeTab = "transcript";
        draw();
      };
      const draw = () => {
        el.empty();
        el.addClass("slim-meeting-object");
        el.addClass("slim-passive-meeting");
        const head = el.createDiv({ cls: "slim-object-head" });
        const copy = head.createDiv({ cls: "slim-object-head-copy" });
        copy.createDiv({ cls: "slim-object-eyebrow", text: "SLIM meeting note" });
        copy.createEl("h3", { text: "Meeting note" });
        const badge = head.createDiv({ cls: "slim-object-status" });
        badge.createSpan({ cls: "slim-object-status-dot" });
        badge.createSpan({ text: "Saved" });
        renderMeetingTabs(app, el, parts, sourcePath, {
          editable: false,
          component: plugin,
          activeTab,
          quote,
          onQuote: openQuote,
          onTab: (value) => {
            quote = "";
            activeTab = value;
            draw();
          }
        });
      };
      draw();
      return { openQuote };
    }
    module2.exports = {
      STAGING_DIR,
      RECORDER_ATTACHMENTS,
      ARCHIVE_DIR,
      DRAFT_SUFFIX,
      DRAFT_FOLDER,
      EMPTY_MEETING_BLOCK,
      TYPES,
      recordingIdFromStaged,
      localDay,
      recordingId,
      splitMeetingNote,
      frontmatterScalar,
      hasMeetingBlock,
      embedLegacyMeetingBlock,
      renderMeetingTabs,
      renderPassiveMeetingBlock,
      factQuotes,
      findQuote,
      markQuote,
      wireFactQuotes
    };
  }
});

// src/server.js
var require_server = __commonJS({
  "src/server.js"(exports2, module2) {
    "use strict";
    var { Notice, requestUrl } = require("obsidian");
    var { spawn } = require("child_process");
    var net = require("net");
    var nodePath = require("path");
    function serverArgv(settings, parentPid = process.pid) {
      return [
        "--directory",
        settings.repoPath,
        "run",
        "slim",
        "chat",
        "--port",
        String(settings.port),
        "--parent-pid",
        String(parentPid)
      ];
    }
    function serverEnv(vaultBase, env = process.env) {
      return Object.assign({}, env, { SLIM_VAULT: vaultBase });
    }
    function portOpen(port) {
      return new Promise((resolve) => {
        const sock = net.connect({ port, host: "127.0.0.1" }, () => {
          sock.end();
          resolve(true);
        });
        sock.on("error", () => resolve(false));
        sock.setTimeout(1e3, () => {
          sock.destroy();
          resolve(false);
        });
      });
    }
    async function waitForPort(port, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await portOpen(port)) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    }
    var serverMethods = {
      // ---- the server's lifecycle ------------------------------------------------------------
      /* Nothing else starts `slim chat`: there is no launchd agent, and the Electron shell that
       * used to do it was cut on 2026-08-27. Without this, recording with the server down fails
       * at the POST — the audio survives in the staging folder but recovery is by hand.
       *
       * Not a memory decision: measured 2026-08-06, the server is 31 MB and holds NO model. Ollama
       * loads weights on demand and evicts on its own keep_alive.
       */
      ensureServer() {
        if (!this._ensuring) {
          this._ensuring = this._ensureServer().finally(() => {
            this._ensuring = null;
          });
        }
        return this._ensuring;
      },
      async _ensureServer() {
        const port = this.settings.port;
        if (await waitForPort(port, 3e3)) {
          this.warnIfStale();
          return "reused";
        }
        try {
          const argv = serverArgv(this.settings);
          const base = this.vaultBasePath();
          this.server = spawn(
            this.settings.uvPath,
            argv,
            {
              stdio: "ignore",
              detached: true,
              env: base ? serverEnv(base) : process.env
            }
          );
        } catch (e) {
          this.server = null;
          new Notice(
            `SLIM: could not launch ${this.settings.uvPath} \u2014 ${e && e.message || e}`,
            2e4
          );
          return "failed";
        }
        const child = this.server;
        child.on("error", (e) => {
          if (this.server === child) this.server = null;
          console.error("[slim] server spawn", e);
          new Notice(`SLIM: the server did not start \u2014 check the repo and uv paths in settings. (${e && e.message || e})`, 2e4);
        });
        child.on("exit", () => {
          if (this.server === child) this.server = null;
        });
        if (await waitForPort(port, 3e4)) return "started";
        new Notice(`SLIM: the server did not come up on 127.0.0.1:${port} within 30s. Check that Ollama is running and that \`uv run slim chat\` works from the repo.`, 2e4);
        return "timeout";
      },
      /* ⚠ A REUSED SERVER CAN BE OLDER THAN THE CODE, and nothing about it looks wrong.
       *
       * Reuse is deliberate — it is what stops this plugin killing a terminal `slim chat --reload`.
       * But `uv run` reads Python from disk at spawn time and never hot-reloads, and "the plugin
       * owns the lifecycle" turned out not to hold: Obsidian does not reliably call `onunload` when
       * the whole APP quits, so a server started the previous afternoon survived a Cmd+Q and a
       * relaunch, was reused, and failed two recordings against a bug already fixed on disk
       * (2026-08-23). In July the same trap cost a full day of debugging.
       *
       * It WARNS rather than restarting: the server on the port might be their, with a reloader
       * attached, and killing that out from under them is its own surprise. ONCE PER SERVER: the
       * check runs on every request that reuses the server, and saying it each time stacked a
       * column of 30 s notices over the sidebar (2026-09-29).
       */
      /* This vault's own base path, or null on a mobile adapter that has none. `openDiskFile()`
       * already resolves audio against it; the server has to agree on the same directory. */
      vaultBasePath() {
        try {
          const adapter = this.app.vault.adapter;
          if (typeof adapter.getBasePath !== "function") return null;
          return nodePath.resolve(adapter.getBasePath());
        } catch (e) {
          console.error("[slim] no vault base path", e);
          return null;
        }
      },
      async warnIfStale() {
        const res = await requestUrl({
          url: `http://127.0.0.1:${this.settings.port}/api/health`,
          method: "GET",
          throw: false
        }).catch(() => null);
        if (!res || res.status === 404) {
          this.sayOnce(
            "predates-health",
            `SLIM: the running server predates /api/health, so it is serving OLD code. Restart it:

lsof -tiTCP:${this.settings.port} -sTCP:LISTEN | xargs kill`
          );
          return;
        }
        const health = res.json;
        if (!health) return;
        const base = this.vaultBasePath();
        const fs = require("fs");
        let resolvedBase = base;
        try {
          if (base) resolvedBase = fs.realpathSync(base);
        } catch {
        }
        const killCmd = `lsof -tiTCP:${this.settings.port} -sTCP:LISTEN | xargs kill`;
        if (resolvedBase && health.vault && health.vault !== resolvedBase) {
          this.sayOnce(
            `vault:${health.pid}:${health.started_at}`,
            `SLIM: the server on port ${this.settings.port} is using the vault ${health.vault}, but this vault is ${base}. Recordings would be filed in the wrong one. Restart it:

${killCmd}`
          );
          return;
        }
        if (!health.stale) return;
        this.sayOnce(
          `stale:${health.pid}:${health.started_at}`,
          `SLIM: the running server started ${health.started_at} but ${health.newest_file} changed ${health.newest_source}. It is serving OLD code. Restart it:

` + killCmd
        );
      },
      sayOnce(key, text) {
        if (this.staleSaid === key) return;
        this.staleSaid = key;
        new Notice(text, 3e4);
      },
      stopServer() {
        const child = this.server;
        this.server = null;
        if (!child || child.pid == null) return;
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch (e) {
          try {
            child.kill();
          } catch (e2) {
          }
        }
      }
    };
    module2.exports = { serverArgv, serverEnv, portOpen, waitForPort, serverMethods };
  }
});

// src/recorder/pii.js
var require_pii = __commonJS({
  "src/recorder/pii.js"(exports2, module2) {
    "use strict";
    var PII_LABELS = [
      ["ssn", "SSN", "SSN"],
      ["card", "card", "cards"],
      ["account", "account", "accounts"],
      ["password", "password", "passwords"],
      ["email", "email", "emails"],
      ["address", "address", "addresses"],
      ["phone", "phone", "phones"]
    ];
    var KNOWN = new Set(PII_LABELS.map(([cls]) => cls));
    var PARTIAL_LINES = [
      ["password", "The password check didn't run. Run slim mask on this note."],
      ["audio", "Some secrets could not be silenced in the audio."]
    ];
    var REASONS = new Set(PARTIAL_LINES.map(([reason]) => reason));
    function partialReasons(value) {
      if (Array.isArray(value)) return [...new Set(value.filter((r) => REASONS.has(r)))].sort();
      if (value === true || String(value).trim() === "true") return ["password"];
      return [];
    }
    function piiHint(pii) {
      if (!pii) return "";
      const counts = pii.masked || {};
      const parts = PII_LABELS.filter(([cls]) => counts[cls] > 0).map(([cls, one, many]) => `${counts[cls]} ${counts[cls] === 1 ? one : many}`);
      const lines = [];
      if (parts.length) lines.push(`Masked ${parts.join(", ")}.`);
      const unfinished = partialReasons(pii.partial);
      for (const [reason, line] of PARTIAL_LINES) if (unfinished.includes(reason)) lines.push(line);
      return lines.join(" ");
    }
    function piiFromFrontmatter(fm) {
      if (!fm || typeof fm !== "object") return null;
      const list = fm.pii_masked;
      const partial = partialReasons(fm.pii_partial);
      if (!Array.isArray(list) && !partial.length) return null;
      const masked = {};
      for (const item of Array.isArray(list) ? list : []) {
        const m = /^\s*([a-z]+)\s*:\s*(\d+)\s*$/.exec(String(item));
        if (!m || !KNOWN.has(m[1])) continue;
        masked[m[1]] = (masked[m[1]] || 0) + Number(m[2]);
      }
      return { masked, partial };
    }
    module2.exports = { piiHint, piiFromFrontmatter };
  }
});

// src/recorder/audio.js
var require_audio = __commonJS({
  "src/recorder/audio.js"(exports2, module2) {
    "use strict";
    var MIC_CHANNEL = 0;
    var SYSTEM_CHANNEL = 1;
    var LIVE_FLUSH_BYTES = 64e3;
    function pcm16k(input, inputRate) {
      const source = input || new Float32Array();
      const ratio = Math.max(1, Number(inputRate || 16e3) / 16e3);
      const length = Math.floor(source.length / ratio);
      const out = Buffer.alloc(length * 2);
      for (let i = 0; i < length; i++) {
        const start = Math.floor(i * ratio);
        const end = Math.min(source.length, Math.floor((i + 1) * ratio));
        let value = 0;
        for (let j = start; j < end; j++) value += source[j];
        value = Math.max(-1, Math.min(1, value / Math.max(1, end - start)));
        out.writeInt16LE(value < 0 ? value * 32768 : value * 32767, i * 2);
      }
      return out;
    }
    var SILENT_PEAK = 10 ** (-80 / 20);
    var SILENT_START_S = 5;
    var SILENT_LATER_S = 20;
    function captureSilence(watch, peaks, seconds = 1) {
      const prev = watch || { heard: false, silent: 0, warn: false };
      const sound = peaks.mic >= SILENT_PEAK || peaks.system >= SILENT_PEAK;
      const silent = sound ? 0 : prev.silent + seconds;
      const limit = prev.heard ? SILENT_LATER_S : SILENT_START_S;
      return { heard: prev.heard || sound, silent, warn: silent >= limit };
    }
    module2.exports = {
      MIC_CHANNEL,
      SYSTEM_CHANNEL,
      LIVE_FLUSH_BYTES,
      pcm16k,
      SILENT_PEAK,
      SILENT_START_S,
      SILENT_LATER_S,
      captureSilence
    };
  }
});

// src/recorder/capture.js
var require_capture = __commonJS({
  "src/recorder/capture.js"(exports2, module2) {
    "use strict";
    var { Notice } = require("obsidian");
    var nodePath = require("path");
    var { MIC_CHANNEL, SYSTEM_CHANNEL, captureSilence } = require_audio();
    var { clockSeconds, hhmmss } = require_clock();
    var { STAGING_DIR, recordingId } = require_meeting_note();
    module2.exports = {
      // ---- recording -----------------------------------------------------------------------
      /* ⚠ The two inputs want OPPOSITE treatment, and getting this backwards is worse than
       * leaving it off.
       *
       * The microphone is in a room: chair movement, keyboard, fans. Chromium ships real DSP for
       * exactly that, and unasked-for it is not reliably on. So the mic gets noise suppression,
       * echo cancellation and auto gain.
       *
       * The loopback input is NOT a room — it is a clean digital copy of what the machine is
       * playing. Noise suppression there chews on the far end's voices, and echo cancellation
       * would try to remove the speaker audio, which is the entire thing we are recording. So it
       * is captured raw.
       */
      async openMic() {
        return navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
      },
      /* What the machine is PLAYING, straight from macOS. No virtual device, no routing.
       *
       * Electron >= 39 defaults to Apple's Core Audio Tap API for desktop audio capture on
       * macOS >= 14.2, so `audio: "loopback"` returns a track labelled "System audio" carrying the
       * real mix. Measured 2026-08-22 against a YouTube lecture: peak 0.0 dBFS, RMS -18.7 dBFS —
       * within half a decibel of the same lecture captured through BlackHole.
       *
       * ⚠ `video` is REQUIRED and must be a WebFrameMain or a DesktopCapturerSource. We hand back
       * the requesting frame — Obsidian's own window — and stop the track immediately. That is not
       * a trick to save code: asking desktopCapturer for a SCREEN drags in screen-recording
       * permission for a feature that only ever wanted audio.
       *
       * ⚠ The handler lives on the SHARED default session, so it is installed for exactly one
       * request and always removed, including when the request throws. Leaving it installed would
       * silently hijack any other getDisplayMedia call in Obsidian.
       */
      async openSystemAudio() {
        const { session } = require("@electron/remote");
        session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
          callback({ video: request.frame, audio: "loopback" });
        });
        try {
          const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          stream.getVideoTracks().forEach((track) => track.stop());
          if (!stream.getAudioTracks().length) throw new Error("no audio track was returned");
          return stream;
        } finally {
          session.defaultSession.setDisplayMediaRequestHandler(null);
        }
      },
      /* Both sides of the conversation in ONE file, and kept APART inside it.
       *
       * A microphone records the room; on headphones that is only them, and the transcript ends up
       * a monologue with the other half missing. So the machine's own output is captured too —
       * directly, via `openSystemAudio`.
       *
       * ⚠ THIS USED TO COST THEM A DEVICE SETUP, and that was the whole complaint (2026-08-22):
       * `getUserMedia` sees only INPUT devices, so reaching system output meant installing
       * BlackHole to impersonate a microphone and building a Multi-Output Device — a NEW one per
       * pair of headphones — to fork the sound so they could still hear it. Notion is one click.
       * Nothing about that was necessary: the Electron Obsidian ships could already ask macOS.
       * The lesson is the pattern, not the fix — reach for what the HOST can do before reaching
       * for the universal workaround.
       *
       * The two are opened separately and joined here with Web Audio — one to each channel —
       * rather than depending on a pre-built Aggregate Device having the right channel layout.
       * It degrades honestly: system audio can fail and you still get the mic, with a Notice
       * saying so.
       *
       * ⚠ LEFT IS THE MICROPHONE, RIGHT IS THE MACHINE — `slim/capture/speakers.py` reads them
       * that way. They used to be summed, and once summed nobody can say who spoke. Apart, "me or
       * them" is a fact of the capture, decided on the server with no model. A missing source leaves its
       * channel silent; it never moves to the other side. The caption tap and the level meter
       * each ask for ONE channel, so Web Audio downmixes for them — leave them alone. The downmix
       * is half of each side, so the level bar reads ~6 dB lower than before for the same voice.
       */
      async buildStream() {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = new Ctx();
        const dest = this.audioCtx.createMediaStreamDestination();
        const sides = this.audioCtx.createChannelMerger(2);
        sides.connect(dest);
        this.streams = [];
        let sources = 0;
        if (this.recordVoice) {
          const mic = await this.openMic();
          this.streams.push(mic);
          this.audioCtx.createMediaStreamSource(mic).connect(sides, 0, MIC_CHANNEL);
          sources++;
        }
        try {
          const sys = await this.openSystemAudio();
          this.streams.push(sys);
          this.audioCtx.createMediaStreamSource(sys).connect(sides, 0, SYSTEM_CHANNEL);
          sources++;
        } catch (e) {
          console.error("[slim] system audio", e);
          new Notice(this.recordVoice ? "SLIM: could not capture system audio \u2014 recording your voice only." : "SLIM: could not capture system audio, and 'Record my voice' is off.");
        }
        if (!sources) throw new Error("no audio source available \u2014 nothing would be recorded");
        return dest.stream;
      },
      /* One recording, several audio files. A second MediaRecorder session writes its own
       * container header, so appending a resumed take to the first file risks a recording nothing
       * can play; a numbered segment beside it cannot. The server joins their transcripts. */
      nextSegmentPath() {
        const n = String((this.segments || []).length + 1).padStart(3, "0");
        return `${STAGING_DIR}/${this.recordingId}-${n}.webm`;
      },
      async start() {
        if (this.manager) this.manager.claimCapture(this);
        if (!this.recordingId) this.recordingId = recordingId();
        if (!this.appendTo) await this.ensureDraftLocation();
        const mixed = await this.buildStream();
        if (!this.segments) this.segments = [];
        this.audioRel = this.nextSegmentPath();
        this.segments.push(this.audioRel);
        try {
          let mime = "audio/webm;codecs=opus";
          if (typeof MediaRecorder.isTypeSupported === "function" && !MediaRecorder.isTypeSupported(mime)) {
            mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
          }
          this.recorder = mime ? new MediaRecorder(mixed, { mimeType: mime }) : new MediaRecorder(mixed);
          this.chunks = [];
          this.pending = [];
          this.writeQueue = Promise.resolve();
          this.warnedWrite = false;
          await this.ensureStagingDirs();
          this.openDiskFile();
          this.recorder.ondataavailable = (e) => {
            if (e.data && e.data.size) this.onChunk(e.data);
          };
          this.recorder.start(5e3);
        } catch (e) {
          try {
            await this.removeUntouchedDraft();
          } catch (cleanupError) {
            console.error("[slim] draft cleanup", cleanupError);
          }
          this.teardownStream();
          throw e;
        }
        this.setupMeter(mixed);
        this.setupSilenceWatch(mixed);
        this.elapsed = this.elapsedCarry || 0;
        this.clock = { base: this.elapsed, since: Date.now() };
        this.timer = window.setInterval(() => this.tick(), 1e3);
        if (typeof this.plugin.registerInterval === "function") this.plugin.registerInterval(this.timer);
        this.state = "recording";
        this.render();
        this.startLiveTranscript(mixed);
      },
      tick() {
        if (!this.recorder || this.recorder.state !== "recording") return;
        this.elapsed = clockSeconds(this.clock, Date.now());
        const el = this.contentEl && this.contentEl.querySelector(".slim-timer");
        if (el) el.setText(hhmmss(this.elapsed));
        this.checkSilence();
      },
      setupMeter(mixed) {
        try {
          const src = this.audioCtx.createMediaStreamSource(mixed);
          const analyser = this.audioCtx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!this.audioCtx || this.state !== "recording") return;
            analyser.getByteTimeDomainData(data);
            let peak = 0;
            for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128));
            const bar = this.contentEl && this.contentEl.querySelector(".slim-level-fill");
            if (bar) bar.style.width = `${Math.min(100, peak / 128 * 160)}%`;
            window.requestAnimationFrame(tick);
          };
          window.requestAnimationFrame(tick);
        } catch (e) {
          console.error("[slim] meter", e);
        }
      },
      /* Both channels of the stream MediaRecorder is writing — what the file gets, not what the
       * devices claim. Read once a second by the clock's timer, not per frame: rAF stops in a hidden
       * window, and a meeting is exactly when Obsidian is behind the call. The largest analyser
       * window (32768 samples, ~0.7 s) sees most of each second. 'Record my voice' off leaves the
       * left side empty on purpose, and system silence alone is never a warning — so there is
       * nothing to watch. */
      setupSilenceWatch(mixed) {
        this.silenceWatch = null;
        if (!this.recordVoice) return;
        try {
          const source = this.audioCtx.createMediaStreamSource(mixed);
          const split = this.audioCtx.createChannelSplitter(2);
          const mic = this.audioCtx.createAnalyser();
          const system = this.audioCtx.createAnalyser();
          mic.fftSize = 32768;
          system.fftSize = 32768;
          source.connect(split);
          split.connect(mic, MIC_CHANNEL);
          split.connect(system, SYSTEM_CHANNEL);
          this.silenceTap = { source, split, mic, system };
          this.silenceSamples = new Float32Array(mic.fftSize);
        } catch (e) {
          console.error("[slim] silence watch", e);
        }
      },
      checkSilence() {
        if (!this.silenceTap) return;
        const peak = (analyser) => {
          const data = this.silenceSamples;
          analyser.getFloatTimeDomainData(data);
          let max = 0;
          for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
          return max;
        };
        const was = this.silenceWatch ? this.silenceWatch.warn : false;
        this.silenceWatch = captureSilence(this.silenceWatch, {
          mic: peak(this.silenceTap.mic),
          system: peak(this.silenceTap.system)
        });
        if (this.silenceWatch.warn !== was) this.render();
      },
      togglePause() {
        if (!this.recorder) return;
        if (this.recorder.state === "recording") {
          this.recorder.pause();
          this.liveTranscriptPaused = true;
          if (this.clock) {
            this.clock = { base: clockSeconds(this.clock, Date.now()), since: null };
            this.elapsed = this.clock.base;
          }
        } else if (this.recorder.state === "paused") {
          this.recorder.resume();
          this.liveTranscriptPaused = false;
          if (this.clock) this.clock.since = Date.now();
        }
        this.render();
      },
      teardownStream() {
        if (this.timer) {
          window.clearInterval(this.timer);
          this.timer = null;
        }
        if (this.clock) {
          this.elapsed = clockSeconds(this.clock, Date.now());
          this.clock = null;
        }
        this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
        this.streams = [];
        if (this.liveTranscriptActive) {
          this.liveTranscriptActive = false;
          this.plugin.postLiveTranscript({ action: "stop", session_id: this.recordingId }).catch((e) => console.debug("[slim] live transcript cleanup", e));
        }
        if (this.liveProcessor) {
          for (const node of Object.values(this.liveProcessor)) {
            try {
              if (node) node.disconnect();
            } catch (e) {
            }
          }
          this.liveProcessor = null;
        }
        if (this.silenceTap) {
          for (const node of Object.values(this.silenceTap)) {
            try {
              node.disconnect();
            } catch (e) {
            }
          }
          this.silenceTap = null;
          this.silenceSamples = null;
        }
        if (this.audioCtx) {
          try {
            this.audioCtx.close();
          } catch (e) {
          }
        }
        this.audioCtx = null;
      },
      async ensureStagingDirs() {
        await this.ensureVaultDirs(STAGING_DIR);
      },
      /* Open the file the chunks will be appended to, and prove it is writable BEFORE recording —
       * discovering a permissions problem five seconds into a meeting is discovering it too late.
       *
       * Node's `fs`, not the Vault API, because Obsidian offers only create and overwrite: there is
       * no appendBinary. `isDesktopOnly: true` in the manifest is precisely the licence for this.
       * The path is still a vault-relative path resolved against the vault's own base, and the
       * containment check keeps it that way.
       */
      openDiskFile() {
        try {
          const fs = require("fs");
          const adapter = this.app.vault.adapter;
          if (typeof adapter.getBasePath !== "function") throw new Error("no base path");
          const base = nodePath.resolve(adapter.getBasePath());
          const abs = nodePath.resolve(base, this.audioRel);
          if (abs !== base && !abs.startsWith(base + nodePath.sep)) {
            throw new Error(`${this.audioRel} resolves outside the vault`);
          }
          fs.mkdirSync(nodePath.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, Buffer.alloc(0));
          this.fs = fs;
          this.audioAbs = abs;
          this.diskWrite = true;
        } catch (e) {
          console.error("[slim] disk flush unavailable", e);
          this.diskWrite = false;
          new Notice(
            `SLIM: cannot write audio to disk while recording \u2014 holding it in memory until you press Stop. A crash or a quit before then loses the whole recording. (${e && e.message || e})`,
            2e4
          );
        }
      },
      onChunk(blob) {
        if (!this.diskWrite) {
          this.chunks.push(blob);
          return;
        }
        this.writeQueue = this.writeQueue.then(() => this.appendChunk(blob)).catch((e) => {
          console.error("[slim] write queue", e);
        });
      },
      async appendChunk(blob) {
        try {
          this.pending.push(Buffer.from(await blob.arrayBuffer()));
        } catch (e) {
          console.error("[slim] chunk read", e);
          return;
        }
        this.flushPending();
      },
      /* Append everything the file is still owed. `pending` normally holds exactly one buffer and
       * empties immediately; it only grows when a write fails, and the next chunk then retries the
       * lot in order. That keeps a transient failure (a full disk, an iCloud stall) from tearing a
       * hole in the middle of the container. */
      flushPending() {
        if (!this.pending.length) return;
        try {
          this.fs.appendFileSync(this.audioAbs, this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending));
          this.pending = [];
        } catch (e) {
          console.error("[slim] append", e);
          if (!this.warnedWrite) {
            this.warnedWrite = true;
            new Notice("SLIM: a chunk of audio did not reach disk. Still recording, and the next chunk retries it \u2014 but check free space.", 15e3);
          }
        }
      },
      async writeAudio(blob) {
        await this.ensureStagingDirs();
        await this.app.vault.createBinary(this.audioRel, await blob.arrayBuffer());
        return this.audioRel;
      }
    };
  }
});

// src/recorder/live.js
var require_live = __commonJS({
  "src/recorder/live.js"(exports2, module2) {
    "use strict";
    var { LIVE_FLUSH_BYTES, pcm16k } = require_audio();
    module2.exports = {
      /* One recording's captions and clock, across every segment of it. */
      shownTranscript() {
        return [this.liveCarry, this.liveTranscript].filter(Boolean).join("\n\n");
      },
      /* Fold what is on screen into the carry. Used by a segment boundary AND by a mid-segment
       * session restart — the restart must NOT touch the clock, which is still running. */
      carryTranscript() {
        this.liveCarry = [this.liveCarry, this.liveTranscript].filter(Boolean).join("\n\n");
        this.liveTranscript = "";
      },
      carryTranscriptAndClock() {
        this.carryTranscript();
        this.elapsedCarry = this.elapsed || 0;
      },
      /* What the caption pane says. Three states, and they must be distinguishable: PAUSED (they did
       * that and nothing is wrong), running, and off. "Live transcript · draft" sitting frozen
       * because captions had quietly died is what sent them looking for a bug in the wrong place. */
      liveStatusText() {
        if (!this.liveTranscriptActive) return "Live transcript off \u2014 recording continues";
        if (this.recorder && this.recorder.state === "paused") return "Paused \u2014 not listening";
        return this.liveTranscriptStatus || "Live transcript \xB7 draft";
      },
      /* Fold one caption result into what is on screen.
       *
       * ⚠ THE STREAM IS CUMULATIVE, AND IT REVISES ITS OWN PREFIX. That second half is what this
       * used to get wrong. The rule was "growth replaces, anything else appends", written to guard
       * against a rolling-window ASR — but parakeet does not roll, it REWRITES: as more audio
       * arrives, `"...produces stable."` becomes `"...produces stable text we can compare..."` and
       * `"sixteen kilohertz"` becomes `"16 kHz"`. Every rewrite fails `startsWith`, so the append
       * branch appended the WHOLE cumulative text to what was already there, and compounded on the
       * next chunk. Measured 2026-08-27 over 99 s of speech: 19 of 49 chunks revised their prefix,
       * and the pane showed 37,785 chars of a 1,477-char transcript — 25.6x, which is what the owner
       * saw as captions spamming repeated words.
       *
       * So: REPLACE, always. Server contract, not an assumption — `/api/record/live` returns
       * `stream.result.text`, the full text for that session, and 0 of those 49 chunks shrank.
       * A session that RESTARTS does start empty, which is the case the old append branch was
       * really protecting; that is now handled where it belongs, by folding the words on screen
       * into `liveCarry` before asking for a new session, so nothing vanishes.
       */
      applyLiveTranscript(text) {
        const next = String(text || "").trim();
        if (!next) return;
        this.liveTranscript = next;
      },
      updateLiveTranscriptUI() {
        if (!this.contentEl) return;
        const status = this.contentEl.querySelector(".slim-live-transcript-status");
        if (status) status.setText(this.liveStatusText());
        const text = this.contentEl.querySelector(".slim-live-transcript-text");
        if (text) {
          text.setText(this.shownTranscript() || "Listening for speech\u2026");
          if (typeof text.scrollTo === "function") text.scrollTo({ top: text.scrollHeight });
          else text.scrollTop = text.scrollHeight;
        }
      },
      startLiveTranscript(mixed) {
        this.liveTranscript = "";
        this.liveTranscriptStatus = "Starting local captions\u2026";
        this.livePcm = [];
        this.livePcmBytes = 0;
        this.liveTranscriptActive = true;
        this.liveTranscriptPaused = false;
        this.updateLiveTranscriptUI();
        this.liveTranscriptQueue = this.plugin.postLiveTranscript({
          action: "start",
          session_id: this.recordingId
        }).then(() => {
          this.liveTranscriptStatus = "Live transcript \xB7 draft";
          this.updateLiveTranscriptUI();
        }).catch((e) => {
          console.error("[slim] live transcript start", e);
          this.liveTranscriptActive = false;
          this.liveTranscriptStatus = "Live transcript unavailable \u2014 recording continues";
          this.updateLiveTranscriptUI();
        });
        try {
          if (!this.audioCtx || typeof this.audioCtx.createScriptProcessor !== "function") return;
          const source = this.audioCtx.createMediaStreamSource(mixed);
          const processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
          const silent = this.audioCtx.createGain();
          silent.gain.value = 0;
          processor.onaudioprocess = (event) => {
            if (!this.liveTranscriptActive || this.liveTranscriptPaused) return;
            const channel = event.inputBuffer.getChannelData(0);
            const pcm = pcm16k(channel, this.audioCtx && this.audioCtx.sampleRate);
            if (!pcm.length) return;
            this.livePcm.push(pcm);
            this.livePcmBytes += pcm.length;
            if (this.livePcmBytes >= LIVE_FLUSH_BYTES) this.flushLiveTranscript();
          };
          source.connect(processor);
          processor.connect(silent);
          silent.connect(this.audioCtx.destination);
          this.liveProcessor = { source, processor, silent };
        } catch (e) {
          console.error("[slim] live transcript tap", e);
        }
      },
      /* One caption round trip at a time, and the audio waits in the buffer rather than in a
       * queue of requests.
       *
       * ⚠ THIS IS WHY CAPTIONS FELL BEHIND AND NEVER CAUGHT UP. A flush fired every 2 s of audio
       * and chained onto an unbounded promise queue; one round trip slower than 2 s and every
       * later flush waited behind it, so the lag compounded for the length of the recording.
       * Coalescing bounds the lag to a single round trip: a slow machine sends fewer, larger
       * chunks and the captions jump forward instead of drifting away.
       */
      flushLiveTranscript() {
        if (!this.liveTranscriptActive || !this.livePcmBytes) return this.liveTranscriptQueue;
        if (this.liveInFlight) return this.liveTranscriptQueue;
        const pcm = Buffer.concat(this.livePcm, this.livePcmBytes);
        this.livePcm = [];
        this.livePcmBytes = 0;
        this.liveInFlight = true;
        this.liveTranscriptQueue = this.liveTranscriptQueue.then(async () => {
          if (!this.liveTranscriptActive) return;
          const result = await this.plugin.postLiveTranscript({
            action: "chunk",
            session_id: this.recordingId,
            pcm16: pcm.toString("base64")
          });
          if (result && typeof result.transcript === "string") {
            this.applyLiveTranscript(result.transcript);
            this.liveTranscriptStatus = "Live transcript \xB7 draft";
            this.updateLiveTranscriptUI();
          }
        }).catch(async (e) => {
          console.error("[slim] live transcript chunk", e);
          if (!this.liveTranscriptActive || this.liveRestarting) return;
          this.liveRestarting = true;
          this.carryTranscript();
          try {
            await this.plugin.postLiveTranscript({ action: "start", session_id: this.recordingId });
            this.liveTranscriptStatus = "Live transcript \xB7 draft";
          } catch (restartError) {
            console.error("[slim] live transcript restart", restartError);
            this.liveTranscriptActive = false;
          } finally {
            this.liveRestarting = false;
            this.updateLiveTranscriptUI();
          }
        });
        this.liveTranscriptQueue = this.liveTranscriptQueue.finally(() => {
          this.liveInFlight = false;
          if (this.liveTranscriptActive && this.livePcmBytes >= LIVE_FLUSH_BYTES) {
            this.flushLiveTranscript();
          }
        });
        return this.liveTranscriptQueue;
      },
      async stopLiveTranscript() {
        if (!this.liveTranscriptActive) return;
        await this.flushLiveTranscript();
        this.liveTranscriptActive = false;
        try {
          const result = await this.plugin.postLiveTranscript({
            action: "stop",
            session_id: this.recordingId
          });
          if (result && result.transcript) this.liveTranscript = result.transcript;
        } catch (e) {
          console.error("[slim] live transcript stop", e);
        }
      }
    };
  }
});

// src/recorder/filing.js
var require_filing = __commonJS({
  "src/recorder/filing.js"(exports2, module2) {
    "use strict";
    var { MarkdownView, Notice } = require("obsidian");
    var nodePath = require("path");
    var { recordingId } = require_meeting_note();
    module2.exports = {
      async stop() {
        if (!this.recorder) return;
        const blob = await new Promise((resolve) => {
          this.recorder.onstop = () => resolve(new Blob(this.chunks, { type: "audio/webm" }));
          this.recorder.stop();
        });
        await this.stopLiveTranscript();
        this.teardownStream();
        if (this.manager) this.manager.releaseCapture(this);
        this.carryTranscriptAndClock();
        try {
          let rel;
          if (this.diskWrite) {
            await this.writeQueue;
            this.flushPending();
            rel = this.audioRel;
            if (this.pending.length) {
              new Notice("SLIM: the tail of this recording could not be written \u2014 the file is playable but may be missing its last seconds.", 2e4);
            }
          } else {
            rel = await this.writeAudio(blob);
          }
          await this.saveDraft();
          this.freezeEditor(true);
          this.state = "processing";
          this.processingProgress = {
            stage: "queued",
            label: "Starting the local pipeline",
            detail: "Your recording and notes are already safe",
            steps: [],
            metrics: {}
          };
          this.render();
          await this.submitRecording(this.segments.length ? this.segments : [rel]);
        } catch (e) {
          console.error("[slim] stop", e);
          this.errorText = String(e && e.message || e);
          this.state = "error";
          this.freezeEditor(false);
        }
        this.render();
      },
      /* Post one staged recording and move to its card.
       *
       * Separated from stop() so RETRY runs exactly the same request. ⚠ The server now REFUSES a
       * recording it could not transcribe rather than filing an empty note and returning 200
       * (2026-08-23), which makes a retry meaningful: the audio is still in `_incoming`, and the
       * usual causes — Ollama not up, the model still loading — are fixed in the time it takes to
       * read the error. Before that change there was nothing to retry, because the server had
       * already reported success.
       */
      async submitRecording(rel) {
        const rels = Array.isArray(rel) ? rel : [rel];
        if (this.appendTo) return this.submitAppend(rels);
        const body = {
          audio: rels.length > 1 ? rels : rels[0],
          type: this.type,
          title: this.title.trim()
        };
        if (this.draftRel) {
          await this.saveDraft();
          body.draft = this.draftRel;
        } else {
          body.notes_md = "";
        }
        const base = this.recordingId || nodePath.posix.basename(rels[0], nodePath.posix.extname(rels[0]));
        this.attempt = (this.attempt || 0) + 1;
        const jobId = `${base}-${this.attempt}`;
        this.jobId = jobId;
        if (typeof this.plugin.watchRecording === "function") {
          body.job_id = jobId;
          this.stopProgressWatch = this.plugin.watchRecording(jobId, (progress) => {
            this.processingProgress = progress;
            if (this.state === "processing") this.render();
          });
        }
        try {
          this.result = await this.plugin.postRecording(body);
        } catch (e) {
          if (this.deleteWhenDone) return this.deleteWhenStopped();
          if (e && (e.cancelled || e.silent)) {
            if (e.silent) new Notice(`SLIM: ${e.message}`);
            this.freezeEditor(false);
            this.state = "paused";
            this.pausedTranscript = null;
            this.errorText = "";
            this.processingProgress = null;
            this.render();
            return;
          }
          throw e;
        } finally {
          if (this.stopProgressWatch) this.stopProgressWatch();
          this.stopProgressWatch = null;
        }
        this.cardTitle = this.result.title || "";
        const fromDraft = Boolean(this.draftRel);
        this.draftRel = "";
        this.filedNotePath = this.result.note;
        if (this.manager) this.manager.indexSession(this);
        if (this.deleteWhenDone) return this.deleteWhenStopped();
        if (fromDraft) await this.loadEditorFile(this.filedNotePath);
        await this.loadNoteParts();
        this.result.notes_md = this.noteParts.notes;
        this.freezeEditor(false);
        this.activeTab = "summary";
        this.state = "card";
      },
      /* Record more into a note that is already filed — from the review card, or from any
       * finished meeting note. The summary is deliberately NOT re-run (their call): it keeps
       * describing what it described until they presse Retry summary. */
      async startAppendRecording() {
        const back = this.state;
        this.appendTo = this.filedNotePath;
        this.resumeReturnState = this.state === "card" ? "card" : "finished";
        this.recordingId = recordingId();
        this.segments = [];
        this.liveCarry = this.noteParts && this.noteParts.transcript || "";
        this.elapsedCarry = 0;
        this.state = "recording";
        this.render();
        try {
          if (this.manager) this.manager.claimCapture(this);
          await this.start();
        } catch (e) {
          console.error("[slim] resume recording", e);
          new Notice(`SLIM: could not start recording \u2014 ${e.message || e}`);
          this.appendTo = "";
          this.resumeReturnState = "";
          this.segments = [];
          this.liveCarry = "";
          this.state = back;
          if (this.manager) this.manager.releaseCapture(this);
          this.render();
        }
      },
      async submitAppend(rels) {
        const note = this.appendTo;
        this.attempt = (this.attempt || 0) + 1;
        const jobId = `${this.recordingId}-append-${this.attempt}`;
        this.jobId = jobId;
        let stop = null;
        if (typeof this.plugin.watchRecording === "function") {
          stop = this.plugin.watchRecording(jobId, (progress) => {
            this.processingProgress = progress;
            if (this.state === "processing") this.render();
          });
        }
        let appended = null;
        try {
          appended = await this.plugin.appendRecording({ note, audio: rels, job_id: jobId });
        } catch (e) {
          if (e && (e.cancelled || e.silent)) {
            if (e.silent) {
              new Notice(`SLIM: ${e.message}`);
              for (const seg of this.segments || []) {
                await this.removeStagedSegment(seg).catch(() => {
                });
              }
              this.segments = [];
              this.appendTo = "";
            }
            this.freezeEditor(false);
            this.state = e.silent ? this.resumeReturnState || "finished" : "paused";
            this.pausedTranscript = null;
            this.errorText = "";
            this.render();
            return;
          }
          throw e;
        } finally {
          if (stop) stop();
        }
        this.appendTo = "";
        this.segments = [];
        this.filedNotePath = note;
        try {
          await this.loadEditorFile(note);
          await this.loadNoteParts();
        } catch (e) {
          console.error("[slim] reopen after append", e);
          new Notice(`SLIM: the recording was added to ${note}, but the note could not be opened \u2014 ${e.message || e}`);
        }
        if (this.result) this.result.notes_md = this.noteParts.notes;
        if (this.result && appended && appended.pii) this.result.pii = appended.pii;
        this.freezeEditor(false);
        this.activeTab = "transcript";
        this.state = this.resumeReturnState || "finished";
        this.resumeReturnState = "";
        this.render();
      },
      async applyCard() {
        const c = this.result.card;
        this.filingFrom = this.filedNotePath;
        let moved;
        try {
          moved = await this.plugin.applyCard({
            note: this.filedNotePath,
            dest_dir: c.dest_dir,
            type_tag: c.type_tag,
            topics: c.topics || [],
            summary_md: this.result.summary || "",
            notes_md: this.result.notes_md == null ? this.noteParts.notes : this.result.notes_md,
            title: this.cardTitle || ""
          });
        } finally {
          this.filingFrom = "";
        }
        if (moved && moved.note) {
          this.filedNotePath = moved.note;
          this.result.note = moved.note;
          if (this.manager) this.manager.indexSession(this);
          const view = this.editorLeaf && this.editorLeaf.view;
          const shown = view instanceof MarkdownView && view.file && view.file.path === moved.note;
          if (!shown) {
            try {
              await this.loadEditorFile(this.filedNotePath);
            } catch (e) {
              console.error("[slim] refresh after filing", e);
            }
          }
        }
        this.result.title = this.cardTitle || this.result.title;
      },
      /* Their notes, written back on their own. NOT `applyCard`: apply rewrites frontmatter, drops
       * `filed_by` and can MOVE the note. Typing is not a filing decision. */
      async saveNotes(baseline) {
        const value = this.result && this.result.notes_md || "";
        if (!this.filedNotePath || value === baseline.text) return;
        if (value === baseline.saving) return;
        baseline.saving = value;
        try {
          await this.plugin.saveNotes({ note: this.filedNotePath, notes_md: value });
          baseline.text = value;
          this.noteParts.notes = value;
        } catch (e) {
          console.error("[slim] save notes", e);
          new Notice(`SLIM: could not save your notes \u2014 ${e.message || e}`);
        } finally {
          if (baseline.saving === value) baseline.saving = null;
        }
      },
      /* Blur never fires when the field is torn down with the caret still in it — the note
       * closed, the block re-rendered, Obsidian quit. Those paths call this instead. */
      flushNotes() {
        return this.notesBaseline ? this.saveNotes(this.notesBaseline) : Promise.resolve();
      },
      updateRetryStatusUI() {
        if (!this.contentEl || typeof this.contentEl.querySelector !== "function") return;
        const el = this.contentEl.querySelector(".slim-retry-status");
        if (el && typeof el.setText === "function") el.setText(this.retryStatus || "");
      },
      async retrySummary() {
        if (this.retrying || !this.filedNotePath) return;
        this.retrying = true;
        this.retryStartedAt = Date.now();
        this.retryStatus = "Re-reading the transcript\u2026 0s";
        this.render();
        const jobId = `retry-${this.recordingId || "note"}-${this.retryCount = (this.retryCount || 0) + 1}`;
        let stop = null;
        if (typeof this.plugin.watchRecording === "function") {
          stop = this.plugin.watchRecording(jobId, (progress) => {
            const elapsed = Math.round((Date.now() - this.retryStartedAt) / 1e3);
            const label = progress.label || "Extracting the facts";
            this.retryStatus = `${label}\u2026 ${elapsed}s`;
            this.updateRetryStatusUI();
          });
        }
        try {
          const target = this.filedNotePath;
          const out = await this.plugin.retrySummary({
            note: target,
            instructions: (this.retryInstructions || "").trim(),
            job_id: jobId
          });
          if (this.filedNotePath !== target) return;
          this.result.summary = out.summary;
          this.noteParts.summary = out.summary;
          this.activeTab = "summary";
        } catch (e) {
          console.error("[slim] retry summary", e);
          new Notice(`SLIM: the facts were not rewritten \u2014 ${e.message || e}`);
        } finally {
          if (stop) stop();
          this.retrying = false;
          this.retryStatus = "";
          this.render();
        }
      },
      async cancelProcessing() {
        const jobId = this.jobId || this.recordingId;
        if (!jobId || typeof this.plugin.cancelRecording !== "function") return;
        try {
          const out = await this.plugin.cancelRecording({ job_id: jobId });
          if (out && out.cancelling === false) {
            new Notice("SLIM: could not stop it \u2014 the job had not started yet. Try Cancel again in a moment.");
            return;
          }
          new Notice("SLIM: stopping after the current step. Nothing is written or deleted.");
        } catch (e) {
          console.error("[slim] cancel", e);
          new Notice(`SLIM: could not cancel \u2014 ${e.message || e}`);
        }
      },
      async resumeRecording() {
        try {
          if (this.manager) this.manager.claimCapture(this);
          this.state = "recording";
          this.render();
          await this.start();
        } catch (e) {
          if (this.manager) this.manager.releaseCapture(this);
          console.error("[slim] resume", e);
          this.errorText = String(e && e.message || e);
          this.state = "error";
          this.render();
        }
      }
    };
  }
});

// src/recorder/render.js
var require_render2 = __commonJS({
  "src/recorder/render.js"(exports2, module2) {
    "use strict";
    var { Notice } = require("obsidian");
    var { hhmmss } = require_clock();
    var { STAGING_DIR, TYPES } = require_meeting_note();
    module2.exports = {
      renderSavedLocation(root) {
        if (!this.filedNotePath) return;
        const row = root.createDiv({ cls: "slim-saved-location" });
        const copy = row.createDiv({ cls: "slim-saved-location-copy" });
        copy.createSpan({ cls: "slim-saved-location-label", text: "Saved in the vault" });
        copy.createSpan({ cls: "slim-saved-location-path", text: this.filedNotePath });
        const reveal = row.createEl("button", { text: "Reveal" });
        reveal.addEventListener("click", () => {
          if (typeof this.plugin.revealMeetingPath !== "function") return;
          this.plugin.revealMeetingPath(this.filedNotePath).catch((e) => new Notice(`SLIM: could not reveal the note \u2014 ${e.message || e}`));
        });
      },
      /* Retry the summary against the transcript the note already holds — Notion's button, and
       * the reason they asked for it: iterate on the summarizer without re-recording a lecture.
       * The instructions field is the SLIM-safe half of Notion's: nothing tells the model what
       * KIND of recording this is, they do, in their own words, for this one retry. */
      renderRetryRow(root) {
        const row = root.createDiv({ cls: "slim-retry" });
        const field = row.createDiv({ cls: "slim-field slim-retry-field" });
        field.createEl("label", { text: "Instructions (optional)" });
        const input = field.createEl("input", { type: "text", cls: "slim-retry-instructions" });
        input.value = this.retryInstructions || "";
        input.setAttr("placeholder", "organise by concept, keep the formulas\u2026");
        input.addEventListener("input", (e) => {
          this.retryInstructions = e.target.value;
        });
        const button = row.createEl("button", { text: "Retry facts" });
        button.disabled = !!this.retrying;
        button.addEventListener("click", () => this.retrySummary());
        row.createSpan({ cls: "slim-retry-status", text: this.retryStatus || "" });
        return row;
      },
      renderPaused(root) {
        const n = (this.segments || []).length;
        this.renderObjectHeader(
          root,
          "SLIM meeting note",
          this.title.trim() || "Recording paused",
          "Paused"
        );
        const body = root.createDiv({ cls: "slim-object-body slim-paused" });
        body.createEl("p", {
          cls: "slim-hint",
          text: `${n} segment${n === 1 ? "" : "s"} saved, and your notes with them. Carry on recording into this same note, or finish it now.`
        });
        const pane = body.createDiv({ cls: "slim-live-transcript" });
        const head = pane.createDiv({ cls: "slim-live-transcript-head" });
        head.createSpan({ cls: "slim-object-section-label", text: "Transcript so far" });
        const status = head.createSpan({ cls: "slim-live-transcript-status", text: "Reading\u2026" });
        const text = pane.createEl("p", {
          cls: "slim-live-transcript-text",
          text: this.pausedTranscript || "Reading the transcript\u2026"
        });
        if (this.pausedTranscript == null && typeof this.plugin.recordTranscript === "function") {
          this.plugin.recordTranscript({ audio: this.segments || [] }).then((out) => {
            this.pausedTranscript = out.text || "";
            status.setText(out.pending ? `${out.words} words \xB7 ${out.pending} segment${out.pending === 1 ? "" : "s"} not transcribed yet` : `${out.words} words`);
            text.setText(this.pausedTranscript || "Nothing was transcribed before you cancelled.");
          }).catch((e) => {
            console.error("[slim] paused transcript", e);
            status.setText("could not read it");
            text.setText("The audio is safe; the transcript is not available yet.");
          });
        } else {
          status.setText("");
          text.setText(this.pausedTranscript || "Nothing was transcribed before you cancelled.");
        }
        const row = body.createDiv({ cls: "slim-row" });
        const resume = row.createEl("button", { cls: "mod-cta", text: "Resume recording" });
        resume.addEventListener("click", () => this.resumeRecording());
        const finish = row.createEl("button", { text: "Finish" });
        finish.addEventListener("click", async () => {
          this.freezeEditor(true);
          this.state = "processing";
          this.processingProgress = {
            stage: "queued",
            label: "Starting the local pipeline",
            detail: "Your recording and notes are already safe",
            steps: [],
            metrics: {}
          };
          this.render();
          try {
            await this.submitRecording(this.segments);
          } catch (e) {
            console.error("[slim] finish", e);
            this.errorText = String(e && e.message || e);
            this.state = "error";
            this.freezeEditor(false);
          }
          this.render();
        });
        this.renderDeleteButton(row);
      },
      renderObjectHeader(root, eyebrow, title, status) {
        const head = root.createDiv({ cls: "slim-object-head" });
        const copy = head.createDiv({ cls: "slim-object-head-copy" });
        copy.createDiv({ cls: "slim-object-eyebrow", text: eyebrow });
        copy.createEl("h3", { text: title });
        const badge = head.createDiv({ cls: "slim-object-status" });
        badge.createSpan({ cls: "slim-object-status-dot" });
        badge.createSpan({ text: status });
        return head;
      },
      renderProperties(root) {
        const c = this.result && this.result.card;
        if (!c) return;
        const props = root.createDiv({ cls: "slim-object-properties" });
        const property = (label, value) => {
          const p = props.createDiv({ cls: "slim-object-property" });
          p.createSpan({ cls: "slim-object-property-label", text: label });
          p.createSpan({ cls: "slim-object-property-value", text: value || "\u2014" });
        };
        property("Location", c.dest_dir);
        property("Type", TYPES.find(([value]) => value === c.type_tag)?.[1] || c.type_tag);
        property("Topics", (c.topics || []).join(", "));
      },
      renderIdle(root) {
        this.renderObjectHeader(root, "SLIM meeting note", "Set up this recording", "Saved locally");
        const setup = root.createDiv({ cls: "slim-object-setup" });
        const t = setup.createDiv({ cls: "slim-field" });
        t.createEl("label", { text: "Title" });
        const titleInput = t.createEl("input", { type: "text", placeholder: "What is this?" });
        titleInput.value = this.title;
        titleInput.addEventListener("input", (e) => {
          this.title = e.target.value;
        });
        const ty = setup.createDiv({ cls: "slim-field" });
        ty.createEl("label", { text: "Type" });
        const sel = ty.createEl("select");
        TYPES.forEach(([value, label]) => {
          const o = sel.createEl("option", { text: label });
          o.value = value;
          if (value === this.type) o.selected = true;
        });
        sel.addEventListener("change", (e) => {
          this.type = e.target.value;
          this.plugin.settings.lastType = this.type;
          this.plugin.saveSettings();
        });
        ty.createEl("p", {
          cls: "slim-hint",
          text: "Chosen before you speak, so nothing has to guess it later."
        });
        const v = setup.createDiv({ cls: "slim-field slim-toggle" });
        const box = v.createEl("input", { type: "checkbox" });
        box.checked = this.recordVoice;
        v.createEl("label", { text: "Record my voice" });
        box.addEventListener("change", (e) => {
          this.recordVoice = e.target.checked;
          this.plugin.settings.recordVoice = this.recordVoice;
          this.plugin.saveSettings();
        });
        v.createEl("p", {
          cls: "slim-hint",
          text: "What the computer is playing is always captured \u2014 no device setup, whatever your output is set to. Turn this off for a lecture you are only watching."
        });
        const btn = setup.createEl("button", { cls: "mod-cta slim-big", text: "Start recording" });
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await this.start();
          } catch (e) {
            console.error("[slim] start", e);
            new Notice(`SLIM: could not start recording \u2014 ${e.message || e}`);
            btn.disabled = false;
          }
        });
        this.renderDeleteButton(setup.createDiv({ cls: "slim-row slim-setup-actions" }));
      },
      renderRecording(root) {
        const paused = this.recorder && this.recorder.state === "paused";
        this.renderObjectHeader(
          root,
          "SLIM meeting note",
          this.title.trim() || "Untitled recording",
          paused ? "Paused" : "Recording"
        );
        const console2 = root.createDiv({ cls: "slim-recording-console" });
        const toolbar = console2.createDiv({ cls: "slim-recording-toolbar" });
        const head = toolbar.createDiv({ cls: "slim-rec-head" });
        head.createSpan({ cls: `slim-dot ${paused ? "is-paused" : ""}` });
        head.createSpan({ cls: "slim-timer", text: hhmmss(this.elapsed) });
        head.createSpan({ cls: "slim-state", text: paused ? "Paused" : "Live" });
        const row = toolbar.createDiv({ cls: "slim-row slim-recording-actions" });
        const p = row.createEl("button", { text: paused ? "Resume" : "Pause" });
        p.addEventListener("click", () => this.togglePause());
        const s = row.createEl("button", { cls: "mod-cta", text: "Stop" });
        s.addEventListener("click", async () => {
          s.disabled = true;
          p.disabled = true;
          await this.stop();
        });
        this.renderDeleteButton(row);
        if (this.silenceWatch && this.silenceWatch.warn) {
          console2.createDiv({
            cls: "slim-silence-warning",
            attr: { role: "alert" },
            text: "Nothing is being recorded \u2014 the microphone and system audio are both silent. Check the input device (System Settings \u203A Sound) and Obsidian's microphone permission (Privacy & Security \u203A Microphone). Recording continues."
          });
        }
        const level = console2.createDiv({ cls: "slim-level" });
        level.createDiv({ cls: "slim-level-fill" });
        const transcript = console2.createDiv({ cls: "slim-live-transcript" });
        const transcriptHead = transcript.createDiv({ cls: "slim-live-transcript-head" });
        transcriptHead.createSpan({ cls: "slim-object-section-label", text: "Live transcript" });
        transcriptHead.createSpan({
          cls: "slim-live-transcript-status",
          text: this.liveStatusText()
        });
        transcript.createEl("p", {
          cls: "slim-live-transcript-text",
          text: this.shownTranscript() || "Listening for speech\u2026"
        });
        const bridge = console2.createDiv({ cls: "slim-editor-bridge" });
        bridge.createDiv({ cls: "slim-object-section-label", text: "Your notes" });
        bridge.createEl("p", {
          text: "Keep writing in the native Markdown editor below. Every keystroke is already saved to this recording."
        });
      },
      renderProcessing(root) {
        this.renderObjectHeader(
          root,
          "SLIM meeting note",
          this.title.trim() || "Untitled recording",
          "Processing locally"
        );
        const progress = this.processingProgress || {};
        const w = root.createDiv({ cls: "slim-processing" });
        const current = w.createDiv({ cls: "slim-processing-current" });
        current.createDiv({ cls: "slim-spinner" });
        const copy = current.createDiv();
        copy.createEl("h3", { text: progress.label || "Working on your note\u2026" });
        copy.createEl("p", {
          cls: "slim-hint",
          text: progress.detail || "Your recording and notes are safe while SLIM finishes locally."
        });
        const actions = current.createDiv({ cls: "slim-row slim-processing-actions" });
        const cancel = actions.createEl("button", { cls: "slim-cancel", text: "Cancel" });
        cancel.disabled = Boolean(this.deleteWhenDone);
        cancel.addEventListener("click", () => this.cancelProcessing());
        if (!this.appendTo) this.renderDeleteButton(actions);
        const metrics = progress.metrics || {};
        const facts = [];
        if (metrics.transcript_words != null) facts.push(`${metrics.transcript_words} words`);
        if (metrics.transcription_seconds != null) facts.push(`transcribed in ${Number(metrics.transcription_seconds).toFixed(1)}s`);
        if (metrics.summary_output_tokens != null) facts.push(`${metrics.summary_output_tokens} summary tokens`);
        if (metrics.summary_decode_tok_s != null) facts.push(`${metrics.summary_decode_tok_s} tok/s`);
        const activity = w.createEl("details", { cls: "slim-thinking" });
        const activitySummary = activity.createEl("summary");
        activitySummary.createSpan({ cls: "slim-thinking-spark" });
        activitySummary.createSpan({ text: metrics.model_activity_events ? "Thinking locally" : "What SLIM is doing" });
        activitySummary.createSpan({ cls: "slim-thinking-stage", text: progress.label || "Starting" });
        activity.createEl("p", {
          cls: "slim-hint",
          text: metrics.model_activity_events ? "The local model is working. Its private reasoning is not shown." : "Stage and performance updates appear here as the local pipeline runs."
        });
        if (facts.length) activity.createDiv({ cls: "slim-thinking-meta", text: facts.join(" \xB7 ") });
      },
      renderError(root) {
        this.renderObjectHeader(
          root,
          "SLIM meeting note",
          this.title.trim() || this.recordingId || "Untitled recording",
          "Processing stopped \xB7 sources preserved"
        );
        root.createEl("h3", { text: "That did not work" });
        root.createEl("p", { text: this.errorText || "Unknown error." });
        root.createEl("p", {
          cls: "slim-hint",
          text: "The audio is at " + ((this.segments || []).join(", ") || this.audioRel || STAGING_DIR) + (this.draftRel ? " and your notes are at " + this.draftRel : "") + ". Nothing is lost. If the server is the problem, check the plugin's repo and uv settings \u2014 it is started from here, on port " + this.plugin.settings.port + "."
        });
        const row = root.createDiv({ cls: "slim-row slim-error-actions" });
        const again = row.createEl("button", { cls: "mod-cta", text: "Try again" });
        again.addEventListener("click", async () => {
          const all = (this.segments || []).length ? this.segments : this.audioRel ? [this.audioRel] : [];
          if (!all.length) return;
          try {
            await this.saveDraft();
            this.freezeEditor(true);
            this.state = "processing";
            this.processingProgress = {
              stage: "queued",
              label: "Retrying the local pipeline",
              detail: "Using the same saved audio and notes",
              steps: [],
              metrics: {}
            };
            this.render();
            await this.submitRecording(all);
          } catch (e) {
            console.error("[slim] retry", e);
            this.errorText = String(e && e.message || e);
            this.state = "error";
            this.freezeEditor(false);
          }
          this.render();
        });
        const discard = row.createEl("button", { cls: "mod-warning", text: "Delete & start over" });
        discard.addEventListener("click", async () => {
          again.disabled = true;
          discard.disabled = true;
          try {
            await this.discardSession(true);
          } catch (e) {
            console.error("[slim] discard", e);
            new Notice(`SLIM: could not discard the recording \u2014 ${e.message || e}`);
            again.disabled = false;
            discard.disabled = false;
          }
        });
        const close = row.createEl("button", { text: "Keep files & close" });
        close.addEventListener("click", () => this.closeSession());
        this.renderDeleteButton(row);
      },
      renderFinished(root) {
        const title = this.result && this.result.title || this.cardTitle || "Meeting note";
        this.renderObjectHeader(root, "SLIM meeting note", title, "Finished");
        this.renderSavedLocation(root);
        this.renderProperties(root);
        this.renderSource(root, false);
        this.renderRetryRow(root);
        const row = root.createDiv({ cls: "slim-row slim-finished-actions" });
        const more = row.createEl("button", { text: "Resume recording" });
        more.addEventListener("click", () => this.startAppendRecording());
        if (this.result && this.result.card) {
          const edit = row.createEl("button", { text: "Edit review details" });
          edit.addEventListener("click", async () => {
            try {
              await this.saveDraft();
              await this.loadNoteParts();
              this.result.summary = this.noteParts.summary;
              this.result.notes_md = this.noteParts.notes;
              this.summaryEditing = false;
              this.reviewDetailsOpen = true;
              this.state = "card";
              this.render();
            } catch (e) {
              console.error("[slim] reopen review", e);
              new Notice(`SLIM: could not reopen the review \u2014 ${e.message || e}`);
            }
          });
        }
        this.renderDeleteButton(row);
        root.createEl("p", {
          cls: "slim-native-editor-hint",
          text: "This block is part of the note. Keep writing normally before or after it."
        });
      }
    };
  }
});

// src/recorder/editable-markdown.js
var require_editable_markdown = __commonJS({
  "src/recorder/editable-markdown.js"(exports2, module2) {
    "use strict";
    function markdownBlockShortcut(text) {
      const heading = String(text || "").match(/^(#{1,6})\s$/);
      if (heading) return { tag: `h${heading[1].length}`, kind: "block" };
      if (/^[-*+]\s$/.test(text || "")) return { tag: "ul", kind: "list" };
      if (/^\d+\.\s$/.test(text || "")) return { tag: "ol", kind: "list" };
      if (/^>\s$/.test(text || "")) return { tag: "blockquote", kind: "block" };
      return null;
    }
    var SOURCE_ATOM = /(!?\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]*\)|\$\$[^$]+\$\$|\$[^$\n]+\$)/g;
    function stampSourceAtoms(root, markdown) {
      if (!root || typeof root.querySelectorAll !== "function") return;
      const atoms = String(markdown || "").match(SOURCE_ATOM) || [];
      if (!atoms.length) return;
      const matched = Array.from(
        root.querySelectorAll("img, .internal-embed, a.internal-link, mjx-container, .math")
      );
      const inside = new Set(matched);
      const nodes = matched.filter((node) => {
        for (let up = node.parentElement; up; up = up.parentElement) if (inside.has(up)) return false;
        return true;
      });
      for (let i = 0; i < nodes.length && i < atoms.length; i += 1) {
        if (typeof nodes[i].setAttribute === "function") {
          nodes[i].setAttribute("data-slim-src", atoms[i]);
        }
      }
    }
    var QUOTE_COMMENT = /[ \t]*(<!--q.*?-->)[ \t]*$/;
    function stampFactQuotes(root, markdown) {
      if (!root || typeof root.querySelectorAll !== "function") return;
      const lines = String(markdown || "").split("\n").filter((line) => /^\s*(?:[-*+]|\d+\.)\s/.test(line));
      if (!lines.some((line) => QUOTE_COMMENT.test(line))) return;
      const items = Array.from(root.querySelectorAll("li"));
      if (items.length !== lines.length) return;
      items.forEach((item, i) => {
        const found = lines[i].match(QUOTE_COMMENT);
        if (found && typeof item.setAttribute === "function") item.setAttribute("data-slim-quote", found[1]);
      });
    }
    function inlineMarkdown(node) {
      if (!node) return "";
      if (node.nodeType === 3) return node.nodeValue || "";
      const stamped = typeof node.getAttribute === "function" ? node.getAttribute("data-slim-src") : null;
      if (stamped) return stamped;
      const tag = String(node.tagName || "").toLowerCase();
      if (tag === "br") return "\n";
      const inner = Array.from(node.childNodes || [], inlineMarkdown).join("");
      if (tag === "strong" || tag === "b") return `**${inner}**`;
      if (tag === "em" || tag === "i") return `*${inner}*`;
      if (tag === "code") return `\`${inner}\``;
      if (tag === "a") return `[${inner}](${node.getAttribute("href") || ""})`;
      return inner;
    }
    function markdownFromEditable(root) {
      const list = (node, depth) => {
        const ordered = String(node.tagName || "").toLowerCase() === "ol";
        return Array.from(node.children || []).map((li, i) => {
          const own = [], inner = [];
          for (const child of li.childNodes || []) {
            const tag = String(child.tagName || "").toLowerCase();
            if (tag === "ul" || tag === "ol") inner.push(list(child, depth + 1));
            else own.push(inlineMarkdown(child));
          }
          const attr = (name) => typeof li.getAttribute === "function" ? li.getAttribute(name) : null;
          const task = attr("data-task");
          const box = task != null ? `[${String(task).trim() || " "}] ` : "";
          const quote = attr("data-slim-quote");
          const marker = ordered ? `${i + 1}.` : "-";
          const line = `${"	".repeat(depth)}${marker} ${box}${own.join("").trim()}${quote ? ` ${quote}` : ""}`;
          return [line, ...inner].join("\n");
        }).join("\n");
      };
      const block = (node) => {
        const tag = String(node.tagName || "").toLowerCase();
        if (/^h[1-6]$/.test(tag)) return `${"#".repeat(Number(tag[1]))} ${inlineMarkdown(node).trim()}`;
        if (tag === "ul" || tag === "ol") return list(node, 0);
        if (tag === "blockquote") {
          return inlineMarkdown(node).split("\n").map((line) => `> ${line}`).join("\n").trim();
        }
        if (tag === "pre") return `\`\`\`
${node.textContent || ""}
\`\`\``;
        if (tag === "hr") return "---";
        return inlineMarkdown(node).trimEnd();
      };
      return Array.from(root && root.children || []).map(block).filter((part) => part.trim()).join("\n\n").trim();
    }
    module2.exports = {
      markdownBlockShortcut,
      SOURCE_ATOM,
      stampSourceAtoms,
      stampFactQuotes,
      inlineMarkdown,
      markdownFromEditable
    };
  }
});

// src/recorder/review.js
var require_review = __commonJS({
  "src/recorder/review.js"(exports2, module2) {
    "use strict";
    var { MarkdownRenderer, Notice } = require("obsidian");
    var {
      markdownBlockShortcut,
      stampSourceAtoms,
      stampFactQuotes,
      markdownFromEditable
    } = require_editable_markdown();
    var { TYPES, renderMeetingTabs, factQuotes, wireFactQuotes } = require_meeting_note();
    var { piiHint } = require_pii();
    module2.exports = {
      /* Returns the render promise when there is one, so a caller can act when the DOM is
       * actually there; a synchronous fallback returns undefined. */
      renderMarkdown(el, markdown) {
        if (!markdown) {
          el.createEl("p", { cls: "slim-empty", text: "Nothing was captured here." });
          return void 0;
        }
        if (MarkdownRenderer && typeof MarkdownRenderer.render === "function") {
          return MarkdownRenderer.render(
            this.app,
            markdown,
            el,
            this.filedNotePath || this.draftRel || "",
            this.plugin
          ).catch((e) => {
            console.error("[slim] render markdown", e);
            el.setText(markdown);
          });
        }
        el.setText(markdown);
        return void 0;
      },
      renderLiveMarkdownEditor(parent, markdown, onChange, cls = "") {
        const editor = parent.createDiv({
          cls: `slim-live-markdown-editor ${cls}`.trim(),
          attr: {
            contenteditable: "true",
            spellcheck: "true",
            role: "textbox",
            "aria-multiline": "true",
            "data-placeholder": "Write Markdown\u2026"
          }
        });
        if (markdown) {
          const rendered = this.renderMarkdown(editor, markdown);
          const stamp = () => {
            stampSourceAtoms(editor, markdown);
            stampFactQuotes(editor, markdown);
          };
          stamp();
          if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
            window.setTimeout(stamp, 0);
          }
          if (rendered && typeof rendered.then === "function") rendered.then(stamp);
        } else {
          const p = editor.createEl("p");
          p.createEl("br");
        }
        const save = (event) => onChange(event && event.target && typeof event.target.value === "string" ? event.target.value : markdownFromEditable(editor));
        editor.addEventListener("input", save);
        editor.addEventListener("keyup", (event) => {
          if (event.key !== " ") return;
          const selection = typeof window !== "undefined" && window.getSelection ? window.getSelection() : null;
          let current = selection && selection.anchorNode;
          if (current && current.nodeType === 3) current = current.parentElement;
          while (current && current.parentElement !== editor) current = current.parentElement;
          if (!current) return;
          const shortcut = markdownBlockShortcut(current.textContent || "");
          if (!shortcut || typeof document === "undefined") return;
          let target;
          if (shortcut.kind === "list") {
            target = document.createElement(shortcut.tag);
            const item = document.createElement("li");
            item.appendChild(document.createElement("br"));
            target.appendChild(item);
            current.replaceWith(target);
            target = item;
          } else {
            target = document.createElement(shortcut.tag);
            target.appendChild(document.createElement("br"));
            current.replaceWith(target);
          }
          const range = document.createRange();
          range.selectNodeContents(target);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          save();
        });
        return editor;
      },
      /* The three tabs, drawn by the shared `renderMeetingTabs` reader. What the recorder adds
       * over a passively rendered block is the editing: a summary they can click into, and a notes
       * editor. `editableSummary` gates only the DERIVED half — their notes are editable in every
       * state, because the meeting block hides them from Obsidian's own editor, so read-only here
       * meant not editable anywhere and reaching them meant reopening the review.
       */
      renderSource(root, editableSummary) {
        const parts = {
          summary: this.result ? this.result.summary || "" : this.noteParts.summary || "",
          notes: this.result && this.result.notes_md != null ? this.result.notes_md : this.noteParts.notes,
          transcript: this.noteParts.transcript
        };
        return renderMeetingTabs(
          this.app,
          root,
          parts,
          this.filedNotePath || this.draftRel || "",
          {
            editable: true,
            component: this.plugin,
            activeTab: this.activeTab,
            quote: this.shownQuote || "",
            onTab: (value) => {
              this.summaryEditing = false;
              this.shownQuote = "";
              this.activeTab = value;
              this.render();
            },
            summaryPane: (body) => this.renderSummaryPane(
              body,
              parts.summary,
              editableSummary,
              parts.transcript
            ),
            notesPane: (body) => this.renderNotesPane(body, parts.notes)
          }
        );
      },
      renderSummaryPane(generated, summary, editableSummary, transcript = "") {
        if (editableSummary && this.summaryEditing) {
          const edit = generated.createDiv({ cls: "slim-summary-editing" });
          const toolbar = edit.createDiv({ cls: "slim-summary-editing-head" });
          toolbar.createSpan({ text: "Live Markdown" });
          const done = toolbar.createEl("button", { text: "Done" });
          const live = this.renderLiveMarkdownEditor(edit, summary, (value) => {
            this.result.summary = value;
            this.edited = true;
          }, "slim-summary slim-summary-editor");
          const finish = () => {
            if (!this.summaryEditing) return;
            this.summaryEditing = false;
            this.render();
          };
          done.addEventListener("click", finish);
          live.addEventListener("keydown", (e) => {
            if (e.key === "Escape") finish();
          });
          live.addEventListener("blur", () => {
            if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
              window.setTimeout(finish, 0);
            } else finish();
          });
          if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
            window.setTimeout(() => {
              if (typeof live.focus === "function") live.focus();
            }, 0);
          }
          return;
        }
        const preview = generated.createDiv({
          cls: `slim-summary-preview${editableSummary ? " is-editable" : ""}`,
          attr: editableSummary ? { role: "button", tabindex: "0", "aria-label": "Edit facts" } : {}
        });
        const facts = factQuotes(summary);
        const shown = preview.createDiv({ cls: "slim-rendered-markdown" });
        const rendered = this.renderMarkdown(shown, facts.markdown);
        if (!editableSummary) {
          const wire = () => wireFactQuotes(shown, facts.quotes, transcript, (quote) => {
            this.shownQuote = quote;
            this.activeTab = "transcript";
            this.render();
          });
          if (rendered && typeof rendered.then === "function") rendered.then(wire);
          else wire();
        }
        if (editableSummary) {
          preview.createSpan({ cls: "slim-summary-edit-cue", text: "Edit" });
          const begin = (e) => {
            if (e && e.target && typeof e.target.closest === "function" && e.target.closest("a")) return;
            this.summaryEditing = true;
            this.render();
          };
          preview.addEventListener("click", begin);
          preview.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              begin(e);
            }
          });
        }
      },
      // ⚠ SAVED ON BLUR, NOT ON EVERY KEYSTROKE, and that is a constraint rather than a
      // preference: their notes live INSIDE the meeting block, so writing them re-renders the very
      // object they are typing into. On blur the caret has already left, so nothing is lost.
      renderNotesPane(parent, notes) {
        const baseline = { text: notes || "" };
        const editor = this.renderLiveMarkdownEditor(parent, baseline.text, (value) => {
          this.result.notes_md = value;
          this.edited = true;
        }, "slim-notes-editor is-full");
        editor.setAttr("data-placeholder", "Add the notes you want to keep with this recording\u2026");
        if (this.filedNotePath) {
          this.notesBaseline = baseline;
          editor.addEventListener("blur", () => this.saveNotes(baseline));
        }
        return editor;
      },
      renderCard(root) {
        const c = this.result.card;
        this.renderObjectHeader(
          root,
          "AI review",
          this.result.title || "Review this meeting note",
          "Ready for approval"
        );
        const masked = piiHint(this.result.pii);
        if (masked) root.createEl("p", { cls: "slim-hint", text: masked });
        this.renderSavedLocation(root);
        this.renderProperties(root);
        this.renderSource(root, true);
        this.renderRetryRow(root);
        const moreRow = root.createDiv({ cls: "slim-row slim-resume-row" });
        const moreBtn = moreRow.createEl("button", { text: "Resume recording" });
        moreBtn.addEventListener("click", () => this.startAppendRecording());
        this.renderDeleteButton(moreRow);
        const details = root.createEl("details", { cls: "slim-review-details" });
        details.open = Boolean(this.reviewDetailsOpen);
        const detailsSummary = details.createEl("summary", { text: "Review filing details" });
        detailsSummary.addEventListener("click", () => {
          this.reviewDetailsOpen = !details.open;
        });
        root = details.createDiv({ cls: "slim-review-controls" });
        root.createEl("p", {
          cls: "slim-hint",
          text: "The note is already saved. Adjust any suggestion, then approve the final result."
        });
        if (this.cardTitle == null) this.cardTitle = this.result.title || "";
        const ti = root.createDiv({ cls: "slim-field" });
        ti.createEl("label", { text: "Title" });
        const tin = ti.createEl("input", { type: "text" });
        tin.value = this.cardTitle;
        tin.addEventListener("input", (e) => {
          this.cardTitle = e.target.value;
          this.edited = true;
        });
        const dest = root.createDiv({ cls: "slim-field" });
        dest.createEl("label", { text: "Filing to" });
        const pathRow = dest.createDiv({ cls: "slim-path" });
        const renderPath = () => {
          pathRow.empty();
          const segs = c.dest_dir.split("/");
          segs.forEach((seg, i) => {
            if (i) pathRow.createSpan({ cls: "slim-sep", text: "/" });
            const cls = i >= (c.confident_depth || 0) ? "slim-seg slim-seg-open" : "slim-seg";
            const prefix = segs.slice(0, i + 1).join("/");
            const span = pathRow.createSpan({ cls, text: seg });
            span.addEventListener("click", () => select(prefix, false));
          });
        };
        renderPath();
        const det = dest.createEl("details", { cls: "slim-tree-wrap" });
        det.createEl("summary", { text: "browse the vault" });
        const tree = det.createDiv({ cls: "slim-tree" });
        const roots = [];
        const byPath = /* @__PURE__ */ new Map();
        (c.folders || []).slice().sort((a, b) => a.path.localeCompare(b.path)).forEach((f) => {
          const node = { path: f.path, count: f.count, name: f.path.split("/").pop(), children: [] };
          byPath.set(f.path, node);
          const parentPath = f.path.split("/").slice(0, -1).join("/");
          const parent = parentPath && byPath.get(parentPath);
          (parent ? parent.children : roots).push(node);
        });
        const expanded = /* @__PURE__ */ new Set();
        (c.dest_dir || "").split("/").reduce((acc, seg) => {
          const p = acc ? `${acc}/${seg}` : seg;
          expanded.add(p);
          return p;
        }, "");
        const select = (path, isNew) => {
          if (path !== c.dest_dir || isNew) this.edited = true;
          c.dest_dir = path;
          renderPath();
          drawTree();
          if (mi) mi.value = path;
          if (isNew) new Notice(`SLIM: will create ${path}`);
        };
        const drawNode = (node, depth, parentEl) => {
          const row2 = parentEl.createDiv({
            cls: "slim-tree-row" + (node.path === c.dest_dir ? " is-sel" : "")
          });
          row2.style.paddingLeft = `${6 + depth * 14}px`;
          const hasKids = node.children.length > 0;
          const tw = row2.createSpan({ cls: "slim-tw" + (hasKids ? "" : " is-leaf") });
          tw.setText(hasKids ? expanded.has(node.path) ? "\u25BE" : "\u25B8" : "\xB7");
          if (hasKids) {
            tw.addEventListener("click", (e) => {
              e.stopPropagation();
              if (expanded.has(node.path)) expanded.delete(node.path);
              else expanded.add(node.path);
              drawTree();
            });
          }
          row2.createSpan({ cls: "slim-tree-name", text: node.name });
          if (node.isNew) row2.createSpan({ cls: "slim-tree-new", text: "new" });
          else row2.createSpan({ cls: "slim-tree-count", text: String(node.count) });
          const plus = row2.createSpan({ cls: "slim-tree-plus", text: "+" });
          plus.setAttr("aria-label", `New folder in ${node.path}`);
          plus.addEventListener("click", (e) => {
            e.stopPropagation();
            newFolderUnder(node);
          });
          row2.addEventListener("click", () => select(node.path, !!node.isNew));
          if (hasKids && expanded.has(node.path)) {
            node.children.forEach((k) => drawNode(k, depth + 1, parentEl));
          }
        };
        const newFolderUnder = (node) => {
          const row2 = tree.createDiv({ cls: "slim-tree-row is-newrow" });
          row2.createSpan({ cls: "slim-tw is-leaf", text: "+" });
          const input = row2.createEl("input", {
            type: "text",
            cls: "slim-newfolder",
            placeholder: `new folder in ${node.path}`
          });
          if (typeof input.focus === "function") input.focus();
          let done = false;
          const commit = () => {
            if (done) return;
            done = true;
            const name = input.value.trim().replace(/^\/+|\/+$/g, "");
            if (!name) {
              drawTree();
              return;
            }
            const path = `${node.path}/${name}`;
            const isNew = !byPath.has(path) || !!byPath.get(path).isNew;
            if (!byPath.has(path)) {
              const fresh = { path, count: 0, name, children: [], isNew: true };
              node.children.push(fresh);
              byPath.set(path, fresh);
            }
            expanded.add(node.path);
            select(path, isNew);
          };
          input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault?.();
              commit();
            }
            if (e.key === "Escape") {
              e.preventDefault?.();
              done = true;
              drawTree();
            }
          });
          input.addEventListener("blur", commit);
        };
        const drawTree = () => {
          tree.empty();
          roots.forEach((r) => drawNode(r, 0, tree));
        };
        drawTree();
        const manual = det.createDiv({ cls: "slim-field" });
        manual.createEl("label", { text: "or type a path" });
        const mi = manual.createEl("input", { type: "text" });
        mi.value = c.dest_dir;
        mi.addEventListener("change", (e) => {
          c.dest_dir = e.target.value.replace(/^\/+|\/+$/g, "");
          this.edited = true;
          renderPath();
          drawTree();
        });
        manual.createEl("p", {
          cls: "slim-hint",
          text: "A folder that does not exist yet is created when the note is filed."
        });
        const ty = root.createDiv({ cls: "slim-field" });
        ty.createEl("label", { text: "Type" });
        const tsel = ty.createEl("select");
        TYPES.forEach(([value, label]) => {
          const o = tsel.createEl("option", { text: label });
          o.value = value;
          if (value === c.type_tag) o.selected = true;
        });
        tsel.addEventListener("change", (e) => {
          c.type_tag = e.target.value;
          this.edited = true;
        });
        const tg = root.createDiv({ cls: "slim-field" });
        tg.createEl("label", { text: "Topics" });
        const chips = tg.createDiv({ cls: "slim-chips" });
        const counts = c.tag_counts || {};
        const drawChips = () => {
          chips.empty();
          (c.topics || []).forEach((t, i) => {
            const n = counts[String(t).toLowerCase()] || 0;
            const chip = chips.createSpan({ cls: "slim-chip" + (n ? "" : " is-new") });
            chip.createSpan({ text: String(t) });
            chip.createSpan({ cls: "slim-chip-count", text: n ? String(n) : "new" });
            const x = chip.createSpan({ cls: "slim-chip-x", text: "\xD7" });
            x.addEventListener("click", () => {
              c.topics.splice(i, 1);
              this.edited = true;
              drawChips();
            });
          });
          const add = chips.createEl("input", {
            type: "text",
            cls: "slim-chip-add",
            placeholder: "+ add tag"
          });
          add.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return;
            const v = add.value.trim().replace(/^#/, "");
            if (!v) return;
            c.topics = c.topics || [];
            c.topics.push(v);
            this.edited = true;
            drawChips();
          });
        };
        drawChips();
        const row = root.createDiv({ cls: "slim-row" });
        const file = row.createEl("button", { cls: "mod-cta", text: "Approve & finish" });
        file.addEventListener("click", async () => {
          file.disabled = true;
          this.filing = true;
          try {
            if (this.edited) await this.applyCard();
            else await this.plugin.completeReview({ note: this.filedNotePath });
            await this.loadNoteParts();
            new Notice("SLIM: meeting note finished.");
            this.state = "finished";
            this.activeTab = "summary";
            this.edited = false;
            this.freezeEditor(false);
            this.render();
          } catch (e) {
            console.error("[slim] file", e);
            new Notice(`SLIM: ${e.message || e}`);
            file.disabled = false;
          } finally {
            this.filing = false;
          }
        });
      }
    };
  }
});

// src/recorder/delete.js
var require_delete = __commonJS({
  "src/recorder/delete.js"(exports2, module2) {
    "use strict";
    var { Notice } = require("obsidian");
    var { ARCHIVE_DIR, RECORDER_ATTACHMENTS } = require_meeting_note();
    module2.exports = {
      /* Delete this recording outright, from any state: they asked for it on the object itself,
       * and the alternative was waiting for it to file and then deleting by hand in the file
       * explorer (2026-09-30). Everything goes to Obsidian's trash, so it stays recoverable.
       * A filed note takes its archived audio and pasted images with it, and the index is told. */
      async deleteRecording() {
        if (this.filing || this.retrying) {
          new Notice("SLIM: wait for the current step to finish, then delete.");
          return;
        }
        if (this.state === "processing") return this.deleteAfterProcessing();
        this.deleting = true;
        try {
          await this.abandonCapture();
          if (this.appendTo) return await this.discardTake();
          const note = this.filedNotePath;
          const filed = note ? await this.filedSources(note) : [];
          await this.trashStagedSources();
          for (const path of filed) await this.trashManagedPath(path);
          if (note) {
            await this.trashManagedPath(note);
            if (typeof this.plugin.forgetRecording === "function") {
              await this.plugin.forgetRecording({ note }).catch((e) => console.error("[slim] forget", e));
            }
          }
          this.resetSession();
          if (this.manager) this.manager.removeSession(this);
          new Notice("SLIM: deleted the recording.");
        } finally {
          this.deleting = false;
        }
      },
      /* Deletion is cooperative like Cancel: the job stops after its current step, or files if it
       * was nearly done — and whichever way it ends, `submitRecording` deletes what it left. */
      async deleteAfterProcessing() {
        this.deleteWhenDone = true;
        this.render();
        new Notice("SLIM: deleting after the current step.");
        const jobId = this.jobId || this.recordingId;
        if (!jobId || typeof this.plugin.cancelRecording !== "function") return;
        await this.plugin.cancelRecording({ job_id: jobId }).catch((e) => console.error("[slim] cancel for delete", e));
      },
      async deleteWhenStopped() {
        this.deleteWhenDone = false;
        this.freezeEditor(false);
        this.state = this.filedNotePath ? "card" : "paused";
        this.processingProgress = null;
        await this.deleteRecording();
      },
      /* The archived audio and pasted images a filed note names. Read before the note goes, and
       * only from the two folders the recorder writes. Its audio comes from the note's own text:
       * a note filed a moment ago may not be in Obsidian's metadata cache yet. The archive is
       * content-addressed, so a file another note also names stays: deleting this note must not
       * take that one's source. */
      async filedSources(note) {
        const file = this.app.vault.getAbstractFileByPath(note);
        if (!file) return [];
        const text = await this.app.vault.read(file);
        const head = text.startsWith("---\n") ? text.slice(0, text.indexOf("\n---", 3) + 1) : "";
        const archived = new RegExp(`${ARCHIVE_DIR}/[^\\s"',\\]]+`, "g");
        const elsewhere = /* @__PURE__ */ new Set();
        if (typeof this.app.vault.getMarkdownFiles === "function" && this.app.metadataCache) {
          for (const other of this.app.vault.getMarkdownFiles()) {
            if (other.path === note) continue;
            const cache = this.app.metadataCache.getFileCache(other);
            const audio = cache && cache.frontmatter && cache.frontmatter.audio;
            (Array.isArray(audio) ? audio : [audio]).forEach((p) => elsewhere.add(String(p || "")));
          }
        }
        const paths = [...head.matchAll(archived)].map((m) => m[0]).filter((p) => !elsewhere.has(p));
        const pasted = new RegExp(`${RECORDER_ATTACHMENTS}/([A-Za-z0-9_-]+)/`, "g");
        for (const m of text.matchAll(pasted)) paths.push(`${RECORDER_ATTACHMENTS}/${m[1]}`);
        return [...new Set(paths)];
      },
      /* Stop capturing without filing anything: the recorder's own stop, minus the submit. */
      async abandonCapture() {
        if (!this.recorder || this.recorder.state === "inactive") return;
        await new Promise((resolve) => {
          this.recorder.onstop = resolve;
          this.recorder.stop();
        });
        this.recorder = null;
        if (this.writeQueue) await this.writeQueue.catch(() => {
        });
        this.teardownStream();
        if (this.manager) this.manager.releaseCapture(this);
      },
      /* A resumed segment deleted before it was added: the note keeps what it had. */
      async discardTake() {
        for (const seg of this.segments || []) await this.removeStagedSegment(seg).catch(() => {
        });
        this.segments = [];
        this.appendTo = "";
        this.liveTranscript = "";
        this.liveCarry = "";
        this.freezeEditor(false);
        this.state = this.resumeReturnState || "finished";
        this.resumeReturnState = "";
        this.render();
        new Notice("SLIM: discarded that take. The note is as it was.");
      },
      /* One Delete for every state. Armed, not confirmed in a modal: the first click turns it into
       * "Click again to delete" for four seconds, so a stray click costs nothing and a meant one
       * costs one more. The arming lives on the session so a re-render mid-count keeps it. */
      renderDeleteButton(row) {
        const label = this.appendTo ? "Discard take" : "Delete";
        const armed = Date.now() < (this.deleteArmedUntil || 0);
        const button = row.createEl("button", {
          cls: "mod-warning slim-delete",
          text: this.deleteWhenDone ? "Deleting\u2026" : armed ? "Click again to delete" : label
        });
        button.disabled = Boolean(this.deleteWhenDone);
        button.addEventListener("click", async () => {
          if (Date.now() >= (this.deleteArmedUntil || 0)) {
            this.deleteArmedUntil = Date.now() + 4e3;
            button.setText("Click again to delete");
            window.setTimeout(() => {
              if (Date.now() >= (this.deleteArmedUntil || 0)) button.setText(label);
            }, 4e3);
            return;
          }
          this.deleteArmedUntil = 0;
          button.disabled = true;
          try {
            await this.deleteRecording();
          } catch (e) {
            console.error("[slim] delete", e);
            new Notice(`SLIM: could not delete the recording \u2014 ${e.message || e}`);
            button.disabled = false;
            button.setText(label);
          }
        });
        return button;
      }
    };
  }
});

// src/recorder/view.js
var require_view2 = __commonJS({
  "src/recorder/view.js"(exports2, module2) {
    "use strict";
    var { MarkdownView, Notice } = require("obsidian");
    var nodePath = require("path");
    var {
      STAGING_DIR,
      RECORDER_ATTACHMENTS,
      DRAFT_SUFFIX,
      DRAFT_FOLDER,
      EMPTY_MEETING_BLOCK,
      TYPES,
      recordingIdFromStaged,
      recordingId,
      splitMeetingNote,
      frontmatterScalar,
      hasMeetingBlock,
      embedLegacyMeetingBlock
    } = require_meeting_note();
    var { piiFromFrontmatter } = require_pii();
    var RecorderView = class {
      constructor(leaf, plugin) {
        this.leaf = leaf || null;
        this.plugin = plugin;
        this.app = leaf && leaf.app || plugin.app;
        this.contentEl = null;
        this.editorView = null;
        this.activeTab = "notes";
        this.noteParts = { summary: "", notes: "", transcript: "" };
        this.summaryEditing = false;
        this.processingProgress = null;
        this.stopProgressWatch = null;
        this.liveTranscript = "";
        this.liveCarry = "";
        this.elapsedCarry = 0;
        this.liveTranscriptStatus = "Listening\u2026";
        this.liveTranscriptQueue = Promise.resolve();
        this.livePcm = [];
        this.livePcmBytes = 0;
        this.liveProcessor = null;
        this.silenceTap = null;
        this.silenceSamples = null;
        this.silenceWatch = null;
        this.liveTranscriptActive = false;
        this.liveTranscriptPaused = false;
        this.state = "idle";
        this.chunks = [];
        this.pending = [];
        this.writeQueue = Promise.resolve();
        this.diskWrite = false;
        this.audioRel = "";
        this.audioAbs = "";
        this.recorder = null;
        this.streams = [];
        this.audioCtx = null;
        this.elapsed = 0;
        this.timer = null;
        this.clock = null;
        this.recordingId = "";
        this.draftRel = "";
        this.editorFrozen = false;
        this.editorLeaf = null;
        this.title = "";
        const last = plugin.settings.lastType;
        this.type = TYPES.some(([value]) => value === last) ? last : "meeting-note";
        this.recordVoice = plugin.settings.recordVoice !== false;
        this.result = null;
        this.edited = false;
        this.filedNotePath = "";
        this.filingFrom = "";
        this.filing = false;
        this.deleting = false;
        this.deleteWhenDone = false;
        this.deleteArmedUntil = 0;
        this.cardTitle = null;
        this.reviewDetailsOpen = false;
        this.reviewCloseNotified = false;
      }
      async onOpen() {
        this.attachEditorObject();
        this.render();
      }
      async onClose() {
        this.teardownStream();
        if (this.stopProgressWatch) this.stopProgressWatch();
        this.detachEditorObject();
      }
      ownsEditor(info) {
        return info === (this.editorLeaf && this.editorLeaf.view) && !this.editorFrozen && !!this.draftRel && !!info.file && info.file.path === this.draftRel;
      }
      async open() {
        if (this.state === "idle" && !this.draftRel) {
          this.recordingId = recordingId();
          await this.createDraft();
        } else if (this.filedNotePath) {
          await this.loadEditorFile(this.filedNotePath);
        } else if (this.draftRel) {
          await this.loadEditorFile(this.draftRel);
        }
        this.attachEditorObject();
        this.render();
      }
      attachEditorObject() {
        const view = this.editorLeaf && this.editorLeaf.view;
        if (!(view instanceof MarkdownView) || !view.file) return false;
        const object = typeof this.plugin.meetingBlockFor === "function" ? this.plugin.meetingBlockFor(view.file.path) : null;
        if (!object) return false;
        if (this.editorView === view && this.contentEl && this.contentEl.isConnected !== false) {
          return true;
        }
        this.detachEditorObject();
        this.editorView = view;
        object.empty();
        object.addClass("slim-meeting-object");
        object.addClass("slim-recorder");
        this.contentEl = object;
        return true;
      }
      detachEditorObject() {
        if (this.editorView && this.editorView.contentEl) {
          this.editorView.contentEl.removeClass("slim-recorder-draft-frozen");
        }
        if (this.contentEl && typeof this.contentEl.empty === "function") this.contentEl.empty();
        this.contentEl = null;
        this.editorView = null;
      }
      async ensureVaultDirs(path) {
        const parts = path.split("/").filter(Boolean);
        let current = "";
        for (const part of parts) {
          current = current ? `${current}/${part}` : part;
          if (!await this.app.vault.adapter.exists(current)) {
            try {
              await this.app.vault.createFolder(current);
            } catch (e) {
            }
          }
        }
      }
      async loadEditorFile(path) {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) throw new Error(`no note at ${path}`);
        if (!this.isOpenMarkdownLeaf(this.editorLeaf) && !this.isEmptiedLeaf(this.editorLeaf)) {
          this.detachEditorObject();
          const lost = Boolean(this.editorLeaf);
          const prior = this.plugin.editorLeaf;
          const priorOwner = this.manager && typeof this.manager.sessionForLeaf === "function" ? this.manager.sessionForLeaf(prior) : null;
          this.editorLeaf = this.isOpenMarkdownLeaf(prior) && (!priorOwner || priorOwner === this) ? prior : this.app.workspace.getLeaf(lost ? "tab" : "split");
        }
        await this.editorLeaf.openFile(file, { active: true, state: { mode: "source", source: false } });
        this.plugin.editorLeaf = this.editorLeaf;
        if (path === this.draftRel && this.state === "idle") {
          const editor = this.editorLeaf.view && this.editorLeaf.view.editor;
          if (editor && typeof editor.lastLine === "function" && typeof editor.setCursor === "function") {
            const moveBelowObject = () => {
              editor.setCursor({ line: editor.lastLine(), ch: 0 });
              if (typeof editor.focus === "function") editor.focus();
            };
            moveBelowObject();
            if (typeof requestAnimationFrame === "function") {
              await new Promise((resolve) => requestAnimationFrame(() => {
                moveBelowObject();
                resolve();
              }));
            }
          }
        }
        this.attachEditorObject();
      }
      isOpenMarkdownLeaf(leaf) {
        if (!leaf || !(leaf.view instanceof MarkdownView)) return false;
        const workspace = this.app && this.app.workspace;
        if (!workspace || typeof workspace.getLeavesOfType !== "function") return true;
        return workspace.getLeavesOfType("markdown").includes(leaf);
      }
      /* Still in the workspace and showing nothing: the tab Obsidian emptied is ours to reuse. A
       * tab they have since pointed at something else is theirs. */
      isEmptiedLeaf(leaf) {
        const workspace = this.app && this.app.workspace;
        if (!leaf || !workspace || typeof workspace.iterateAllLeaves !== "function") return false;
        const view = leaf.view;
        if (view && (typeof view.getViewType !== "function" || view.getViewType() !== "empty")) {
          return false;
        }
        let found = false;
        workspace.iterateAllLeaves((candidate) => {
          if (candidate === leaf) found = true;
        });
        return found;
      }
      async loadNoteParts() {
        if (!this.filedNotePath || !this.app || !this.app.vault) return this.noteParts;
        const file = this.app.vault.getAbstractFileByPath(this.filedNotePath);
        if (!file) return this.noteParts;
        const text = await this.app.vault.read(file);
        this.noteParts = splitMeetingNote(text);
        return this.noteParts;
      }
      /* A cancelled recording parks its segments, their caches and the draft on DISK, but the
       * session lives only in this view. After an Obsidian restart the draft rendered as a passive
       * block: no Resume, no Finish, and no way back to the audio except by hand.
       * Adopting it turns the draft back into the paused object it was. */
      async adoptPausedDraft(draftPath) {
        const name = nodePath.posix.basename(draftPath);
        if (!name.endsWith(DRAFT_SUFFIX) || !name.includes("--recording--")) return false;
        const id = name.slice(0, -DRAFT_SUFFIX.length).split("--recording--").pop();
        if (!id) return false;
        const adapter = this.app && this.app.vault && this.app.vault.adapter;
        if (!adapter || typeof adapter.list !== "function") return false;
        let listing;
        try {
          listing = await adapter.list(STAGING_DIR);
        } catch (e) {
          return false;
        }
        const segments = (listing.files || []).filter((f) => f.toLowerCase().endsWith(".webm") && recordingIdFromStaged(f) === id).sort();
        if (!segments.length) return false;
        this.resetSession();
        this.recordingId = id;
        this.draftRel = draftPath;
        this.segments = segments;
        this.audioRel = segments[segments.length - 1];
        this.pausedTranscript = null;
        this.state = "paused";
        return true;
      }
      async openExisting(file, leaf) {
        if (!file || !leaf || !(leaf.view instanceof MarkdownView)) return false;
        const cache = this.app.metadataCache && this.app.metadataCache.getFileCache(file);
        const fm = cache && cache.frontmatter;
        if (!fm || fm.origin !== "recorded") return false;
        let text = await this.app.vault.read(file);
        if (!hasMeetingBlock(text)) {
          text = embedLegacyMeetingBlock(text);
          await this.app.vault.modify(file, text);
        }
        const parts = splitMeetingNote(text);
        if (!parts.transcript) return false;
        this.resetSession();
        this.editorLeaf = leaf;
        this.filedNotePath = file.path;
        this.noteParts = parts;
        const parent = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
        const topics = Array.isArray(fm.topics) ? fm.topics.slice() : [];
        const type = String(fm.type || "meeting-note");
        this.result = {
          note: file.path,
          title: String(fm.title || file.basename || "Meeting note"),
          summary: parts.summary,
          notes_md: parts.notes,
          card: { dest_dir: parent, type_tag: type, topics, folders: [] }
        };
        const pii = piiFromFrontmatter(fm);
        if (pii) this.result.pii = pii;
        this.cardTitle = this.result.title;
        this.state = frontmatterScalar(text, "review_status") === "pending" ? "card" : "finished";
        this.activeTab = "summary";
        this.attachEditorObject();
        this.render();
        const card = this.result.card;
        this.cardListsLoad = Promise.resolve().then(() => this.plugin.getJSON("/api/record/folders")).then((lists) => {
          if (!this.result || this.result.card !== card) return;
          card.folders = lists.folders || [];
          card.tag_counts = lists.tag_counts || {};
          this.render();
        }).catch((e) => console.error("[slim] card folders", e));
        return true;
      }
      async saveDraft() {
        const view = this.editorLeaf && this.editorLeaf.view;
        if (view instanceof MarkdownView && typeof view.save === "function") await view.save();
      }
      resetSession() {
        if (this.manager) this.manager.releaseCapture(this);
        this.teardownStream();
        this.detachEditorObject();
        this.state = "idle";
        this.activeTab = "notes";
        this.noteParts = { summary: "", notes: "", transcript: "" };
        this.summaryEditing = false;
        this.processingProgress = null;
        if (this.stopProgressWatch) this.stopProgressWatch();
        this.stopProgressWatch = null;
        this.liveTranscript = "";
        this.liveCarry = "";
        this.elapsedCarry = 0;
        this.liveTranscriptStatus = "Listening\u2026";
        this.livePcm = [];
        this.livePcmBytes = 0;
        this.liveTranscriptActive = false;
        this.liveTranscriptPaused = false;
        this.recordingId = "";
        this.draftRel = "";
        this.audioRel = "";
        this.segments = [];
        this.appendTo = "";
        this.resumeReturnState = "";
        this.retrying = false;
        this.retryStatus = "";
        this.retryInstructions = "";
        this.pausedTranscript = null;
        this.jobId = "";
        this.attempt = 0;
        this.audioAbs = "";
        this.title = "";
        this.result = null;
        this.edited = false;
        this.filedNotePath = "";
        this.filingFrom = "";
        this.filing = false;
        this.deleteWhenDone = false;
        this.deleteArmedUntil = 0;
        this.cardTitle = null;
        this.reviewDetailsOpen = false;
        this.reviewCloseNotified = false;
        this.errorText = "";
        this.freezeEditor(false);
      }
      async reconcileMissingSessionFiles() {
        const missingDraft = this.draftRel && !this.app.vault.getAbstractFileByPath(this.draftRel);
        const missingNote = this.filedNotePath && !this.app.vault.getAbstractFileByPath(this.filedNotePath);
        if (!missingDraft && !missingNote) return false;
        const audio = this.audioRel;
        this.resetSession();
        if (audio) {
          new Notice(`SLIM: the deleted note was released. Its staged audio remains at ${audio}.`);
        }
        return true;
      }
      /* A deletion the server made on this session's behalf is not their instruction to let go:
       * filing removes the draft before its response arrives, and `apply` unlinks the old path
       * while it moves the note — Obsidian reports that unlink as a delete, usually mid-request.
       * Read as their deletion it reset the session under the Approve button: "the deleted note was
       * released", then "Cannot set properties of null (setting 'note')" (2026-09-04). */
      expectsDeletion(path) {
        return this.deleting || this.state === "processing" || this.state === "recording" || path === this.filingFrom;
      }
      handleVaultDelete(file) {
        if (!file || file.path !== this.draftRel && file.path !== this.filedNotePath) return;
        if (this.expectsDeletion(file.path)) return;
        this.reconcileMissingSessionFiles().catch((e) => console.error("[slim] delete reconcile", e));
      }
      async trashManagedPath(path) {
        if (!path) return;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) return;
        if (this.app.fileManager && typeof this.app.fileManager.trashFile === "function") {
          await this.app.fileManager.trashFile(file);
        } else if (typeof this.app.vault.trash === "function") {
          await this.app.vault.trash(file, true);
        } else {
          await this.app.vault.delete(file);
        }
      }
      /* A staged segment and the `<segment>.transcript.json` the server cached beside it go
       * together. ⚠ NOT THROUGH THE INDEX: the server writes the cache outside the Vault API, often
       * a moment before the response that leads here, so Obsidian may not hold it yet and
       * `trashManagedPath` skipped it without a word — eleven orphans by 2026-09-28. */
      async removeStagedSegment(seg) {
        await this.trashManagedPath(seg);
        const cache = `${seg}.transcript.json`;
        const adapter = this.app.vault.adapter;
        if (await adapter.exists(cache)) await adapter.remove(cache);
      }
      async discardSession(restart) {
        await this.trashStagedSources();
        this.resetSession();
        new Notice("SLIM: discarded the failed recording and its draft.");
        if (restart) {
          if (this.manager) this.manager.claimCapture(this);
          await this.open();
          if (this.manager) this.manager.indexSession(this);
        }
      }
      /* What an unfiled recording owns: the draft, every staged segment with its transcript cache,
       * and the pasted images. Nothing outside those three places. */
      async trashStagedSources() {
        const id = this.recordingId;
        const draft = this.draftRel;
        const audios = [...new Set([...this.segments || [], this.audioRel].filter(Boolean))];
        const attachmentFolder = id ? `${RECORDER_ATTACHMENTS}/${id}` : "";
        const draftIsManaged = draft && draft.endsWith(DRAFT_SUFFIX) && draft.startsWith(`${DRAFT_FOLDER}/`);
        const managed = (audio) => Boolean(audio) && Boolean(id) && audio.startsWith(`${STAGING_DIR}/`) && recordingIdFromStaged(audio) === id;
        if (draftIsManaged) await this.trashManagedPath(draft);
        for (const audio of audios) {
          if (!managed(audio)) continue;
          await this.removeStagedSegment(audio);
        }
        if (attachmentFolder) await this.trashManagedPath(attachmentFolder);
      }
      closeSession() {
        this.resetSession();
        if (this.manager) this.manager.removeSession(this);
        new Notice("SLIM: closed the recorder. Saved draft and audio were kept.");
      }
      async createDraft() {
        if (!this.recordingId) this.recordingId = recordingId();
        const digits = this.recordingId.slice(0, 8);
        const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
        await this.ensureVaultDirs(DRAFT_FOLDER);
        this.draftRel = `${DRAFT_FOLDER}/${date}--recording--${this.recordingId}${DRAFT_SUFFIX}`;
        await this.app.vault.create(this.draftRel, EMPTY_MEETING_BLOCK);
        if (this.manager) this.manager.indexSession(this);
        await this.loadEditorFile(this.draftRel);
        return this.draftRel;
      }
      async ensureDraftLocation() {
        if (!this.draftRel) return this.createDraft();
        const folder = DRAFT_FOLDER;
        if (this.draftRel.startsWith(`${folder}/`)) return this.draftRel;
        const file = this.app.vault.getAbstractFileByPath(this.draftRel);
        if (!file) {
          this.draftRel = "";
          return this.createDraft();
        }
        await this.ensureVaultDirs(folder);
        const next = `${folder}/${nodePath.posix.basename(this.draftRel)}`;
        if (this.app.fileManager && typeof this.app.fileManager.renameFile === "function") {
          await this.app.fileManager.renameFile(file, next);
        } else if (typeof this.app.vault.rename === "function") {
          await this.app.vault.rename(file, next);
        } else {
          throw new Error("Obsidian cannot move the setup draft into the drafts folder");
        }
        this.draftRel = next;
        if (this.manager) this.manager.indexSession(this);
        await this.loadEditorFile(next);
        return next;
      }
      async removeUntouchedDraft() {
        if (!this.draftRel) return false;
        const draft = this.app.vault.getAbstractFileByPath(this.draftRel);
        if (!draft) {
          this.draftRel = "";
          return false;
        }
        const contents = await this.app.vault.read(draft);
        if (contents !== "" && contents !== EMPTY_MEETING_BLOCK) return false;
        await this.app.vault.delete(draft);
        this.draftRel = "";
        return true;
      }
      freezeEditor(frozen) {
        this.editorFrozen = !!frozen;
        const view = this.editorLeaf && this.editorLeaf.view;
        if (view && view.contentEl && typeof view.contentEl.toggleClass === "function") {
          view.contentEl.toggleClass("slim-recorder-draft-frozen", this.editorFrozen);
        }
        if (frozen && typeof document !== "undefined" && document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
      }
      async handleEditorPaste(event, editor) {
        const files = Array.from(event.clipboardData && event.clipboardData.files || []);
        if (!files.length || files.some((f) => !String(f.type || "").startsWith("image/"))) {
          return false;
        }
        const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
        if (files.some((f) => !extensions[f.type])) return false;
        event.preventDefault();
        const folder = `${RECORDER_ATTACHMENTS}/${this.recordingId}`;
        await this.ensureVaultDirs(folder);
        const embeds = [];
        for (const file of files) {
          let n = 1;
          let path;
          do {
            path = `${folder}/paste-${String(n).padStart(3, "0")}.${extensions[file.type]}`;
            n += 1;
          } while (await this.app.vault.adapter.exists(path));
          await this.app.vault.createBinary(path, await file.arrayBuffer());
          embeds.push(`![[${path}]]`);
        }
        editor.replaceSelection(embeds.join("\n"));
        return true;
      }
      // ---- rendering -----------------------------------------------------------------------
      render() {
        const root = this.contentEl;
        if (!root) return;
        root.empty();
        root.addClass("slim-recorder");
        if (typeof root.setAttr === "function") root.setAttr("data-state", this.state);
        if (this.state === "idle") this.renderIdle(root);
        else if (this.state === "recording") this.renderRecording(root);
        else if (this.state === "processing") this.renderProcessing(root);
        else if (this.state === "paused") this.renderPaused(root);
        else if (this.state === "card") this.renderCard(root);
        else if (this.state === "finished") this.renderFinished(root);
        else this.renderError(root);
      }
    };
    Object.assign(
      RecorderView.prototype,
      require_capture(),
      require_live(),
      require_filing(),
      require_render2(),
      require_review(),
      require_delete()
    );
    module2.exports = { RecorderView };
  }
});

// src/recorder/sessions.js
var require_sessions = __commonJS({
  "src/recorder/sessions.js"(exports2, module2) {
    "use strict";
    var { DRAFT_SUFFIX, localDay, recordingId } = require_meeting_note();
    var { RecorderView } = require_view2();
    var MeetingSessionManager = class {
      constructor(plugin, sessionFactory = null) {
        this.plugin = plugin;
        this.sessionFactory = sessionFactory || ((leaf) => new RecorderView(leaf, plugin));
        this.sessions = /* @__PURE__ */ new Map();
        this.paths = /* @__PURE__ */ new Map();
        this.activeCaptureId = null;
      }
      createSession(leaf = null) {
        const session = this.sessionFactory(leaf);
        session.sessionId = session.sessionId || recordingId();
        if (!session.recordingId) session.recordingId = session.sessionId;
        session.manager = this;
        this.sessions.set(session.sessionId, session);
        this.indexSession(session);
        return session;
      }
      indexSession(session) {
        if (!session) return null;
        for (const [path, owner] of this.paths) {
          if (owner === session && path !== session.draftRel && path !== session.filedNotePath) {
            this.paths.delete(path);
          }
        }
        for (const path of [session.draftRel, session.filedNotePath]) {
          if (path) this.paths.set(path, session);
        }
        return session;
      }
      sessionForPath(path) {
        return path && this.paths.get(path) || null;
      }
      sessionForLeaf(leaf) {
        if (!leaf) return null;
        for (const session of this.sessions.values()) {
          if (session.editorLeaf === leaf) return session;
        }
        return null;
      }
      claimCapture(session) {
        if (!session || !session.sessionId) throw new Error("meeting session has no identity");
        const holder = this.activeCapture();
        if (holder && holder !== session && holder.state === "recording") {
          throw new Error("another meeting capture is already active");
        }
        this.activeCaptureId = session.sessionId;
        return session;
      }
      /* A setup draft that was never started keeps the lease for as long as Obsidian stays open, so
       * a click days later reopened it under the name of the day it was made (2026-09-17). An
       * untouched one from an earlier day is deleted and replaced; one with their input is kept. */
      async releaseStaleSetupDraft(session) {
        if (session.state !== "idle" || session.segments && session.segments.length) return false;
        if (String(session.recordingId || "").slice(0, 8) === localDay()) return false;
        if (typeof session.removeUntouchedDraft !== "function") return false;
        if (!await session.removeUntouchedDraft()) return false;
        this.removeSession(session);
        return true;
      }
      releaseCapture(session) {
        if (session && this.activeCaptureId === session.sessionId) this.activeCaptureId = null;
      }
      activeCapture() {
        const session = this.activeCaptureId && this.sessions.get(this.activeCaptureId);
        if (!session && this.activeCaptureId) this.activeCaptureId = null;
        return session || null;
      }
      async activate(leaf = null) {
        let session = this.activeCapture();
        if (session && await this.releaseStaleSetupDraft(session)) session = null;
        if (!session) {
          const availableLeaf = this.sessionForLeaf(leaf) ? null : leaf;
          session = this.createSession(availableLeaf);
          this.claimCapture(session);
        }
        await session.open();
        this.indexSession(session);
        return session;
      }
      async openPath(path, leaf = null) {
        const session = this.sessionForPath(path);
        if (!session) return null;
        if (leaf) session.editorLeaf = leaf;
        await session.open();
        this.indexSession(session);
        return session;
      }
      async adoptFile(file, leaf = null) {
        if (!file || !file.path) return null;
        const existing = this.sessionForPath(file.path);
        if (existing) {
          if (leaf) existing.editorLeaf = leaf;
          return existing;
        }
        const session = this.createSession(leaf);
        let adopted = false;
        if (file.path.endsWith(DRAFT_SUFFIX) && typeof session.adoptPausedDraft === "function") {
          adopted = await session.adoptPausedDraft(file.path);
          if (adopted) session.editorLeaf = leaf;
        } else if (typeof session.openExisting === "function") {
          adopted = await session.openExisting(file, leaf);
        }
        if (!adopted) {
          this.removeSession(session);
          return null;
        }
        this.indexSession(session);
        if (typeof session.attachEditorObject === "function") session.attachEditorObject();
        if (typeof session.render === "function") session.render();
        return session;
      }
      removeSession(session) {
        if (!session) return;
        this.releaseCapture(session);
        for (const [path, owner] of this.paths) {
          if (owner === session) this.paths.delete(path);
        }
        this.sessions.delete(session.sessionId);
      }
      ownsEditor(info) {
        for (const session of this.sessions.values()) {
          if (typeof session.ownsEditor === "function" && session.ownsEditor(info)) return session;
        }
        return null;
      }
      handleVaultDelete(file) {
        const session = file && this.sessionForPath(file.path);
        if (!session) return;
        if (session.expectsDeletion(file.path)) return;
        if (typeof session.handleVaultDelete === "function") session.handleVaultDelete(file);
        this.removeSession(session);
      }
      handleVaultRename(file, oldPath) {
        const session = this.sessionForPath(oldPath);
        if (!session || !file || !file.path) return;
        if (session.draftRel === oldPath) session.draftRel = file.path;
        if (session.filedNotePath === oldPath) {
          session.filedNotePath = file.path;
          if (session.result) session.result.note = file.path;
        }
        this.indexSession(session);
      }
      flushNotes() {
        return Promise.all([...this.sessions.values()].map((session) => typeof session.flushNotes === "function" ? session.flushNotes() : null));
      }
      onClose() {
        for (const session of this.sessions.values()) {
          if (typeof session.onClose === "function") session.onClose();
        }
        this.sessions.clear();
        this.paths.clear();
        this.activeCaptureId = null;
      }
    };
    module2.exports = { MeetingSessionManager };
  }
});

// src/settings-tab.js
var require_settings_tab = __commonJS({
  "src/settings-tab.js"(exports2, module2) {
    "use strict";
    var { PluginSettingTab, Setting } = require("obsidian");
    var os = require("os");
    var DEFAULTS = {
      port: 7546,
      repoPath: `${os.homedir()}/Programming/Personal/slim-public`,
      uvPath: `${os.homedir()}/.local/bin/uv`,
      recordVoice: true,
      lastType: "meeting-note",
      effort: "medium"
      // the copilot's effort, as last chosen in the sidebar
    };
    var SlimSettingTab = class extends PluginSettingTab {
      constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
      }
      display() {
        const { containerEl } = this;
        containerEl.empty();
        new Setting(containerEl).setName("Server port").setDesc("Where `slim chat` listens on 127.0.0.1. A server already on this port is reused, never duplicated.").addText((t) => t.setValue(String(this.plugin.settings.port)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!isNaN(n)) {
            this.plugin.settings.port = n;
            await this.plugin.saveSettings();
          }
        }));
        new Setting(containerEl).setName("SLIM repo").setDesc("The checkout `uv run slim chat` is started from.").addText((t) => t.setValue(this.plugin.settings.repoPath).onChange(async (v) => {
          this.plugin.settings.repoPath = v.trim();
          await this.plugin.saveSettings();
        }));
        new Setting(containerEl).setName("uv binary").setDesc("Full path \u2014 Obsidian launches with a bare PATH, so a bare `uv` will not resolve.").addText((t) => t.setValue(this.plugin.settings.uvPath).onChange(async (v) => {
          this.plugin.settings.uvPath = v.trim();
          await this.plugin.saveSettings();
        }));
        containerEl.createEl("p", {
          cls: "slim-hint",
          text: "Changes take effect the next time the server is started \u2014 disable and re-enable the plugin to restart it now."
        });
      }
    };
    module2.exports = { DEFAULTS, SlimSettingTab };
  }
});

// src/sse.js
var require_sse = __commonJS({
  "src/sse.js"(exports2, module2) {
    "use strict";
    var http = require("http");
    var SSEParser = class {
      constructor() {
        this.buffer = "";
      }
      push(chunk) {
        this.buffer += chunk;
        const events = [];
        while (true) {
          const boundary = this.buffer.indexOf("\n\n");
          if (boundary < 0) break;
          const block = this.buffer.slice(0, boundary);
          this.buffer = this.buffer.slice(boundary + 2);
          let event = "message";
          const data = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
          }
          if (!data.length) continue;
          try {
            events.push({ event, data: JSON.parse(data.join("\n")) });
          } catch (_error) {
            events.push({ event: "error", data: { error: "Malformed server event" } });
          }
        }
        return events;
      }
    };
    function streamRequest(port, path, body, handlers, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
          return;
        }
        const encoded = Buffer.from(JSON.stringify(body));
        const request = http.request({
          hostname: "127.0.0.1",
          port,
          path,
          method: "POST",
          headers: { "Content-Type": "application/json", "Content-Length": encoded.length }
        }, (response) => {
          if (response.statusCode !== 200) {
            const parts = [];
            response.on("data", (chunk) => parts.push(chunk));
            response.on("end", () => reject(new Error(
              `${path} returned ${response.statusCode}: ${Buffer.concat(parts).toString("utf8")}`
            )));
            return;
          }
          const parser = new SSEParser();
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            try {
              for (const item of parser.push(chunk)) {
                const handler = handlers[item.event];
                if (handler) handler(item.data);
              }
            } catch (error) {
              response.destroy();
              request.destroy();
              reject(error);
            }
          });
          response.on("end", resolve);
          response.on("error", reject);
        });
        request.on("error", reject);
        if (signal) signal.addEventListener("abort", () => {
          const error = new Error("Cancelled");
          error.name = "AbortError";
          request.destroy(error);
        }, { once: true });
        request.end(encoded);
      });
    }
    module2.exports = { SSEParser, streamRequest };
  }
});

// src/plugin.js
var require_plugin = __commonJS({
  "src/plugin.js"(exports2, module2) {
    "use strict";
    var {
      Plugin,
      MarkdownView,
      MarkdownRenderer,
      MarkdownRenderChild,
      Notice,
      requestUrl,
      setIcon,
      editorInfoField,
      editorLivePreviewField
    } = require("obsidian");
    var nodePath = require("path");
    var { VIEW_TYPE_COPILOT, CopilotView } = require_view();
    var { makeLiveEditor } = require_editor();
    var {
      STAGING_DIR,
      DRAFT_SUFFIX,
      DRAFT_FOLDER,
      recordingIdFromStaged,
      renderPassiveMeetingBlock
    } = require_meeting_note();
    var { serverMethods } = require_server();
    var { MeetingSessionManager } = require_sessions();
    var { DEFAULTS, SlimSettingTab } = require_settings_tab();
    var { streamRequest } = require_sse();
    var SlimRecorderPlugin = class extends Plugin {
      async onload() {
        this.settings = Object.assign({}, DEFAULTS, await this.loadData());
        this.server = null;
        this._ensuring = null;
        this.meetingBlocks = /* @__PURE__ */ new Map();
        this.meetings = new MeetingSessionManager(this);
        this.setupLive();
        this.registerMarkdownCodeBlockProcessor("slim-meeting", (_source, el, ctx) => {
          const path = ctx.sourcePath;
          el.addClass("slim-meeting-block");
          this.meetingBlocks.set(path, el);
          if (ctx && typeof ctx.addChild === "function" && MarkdownRenderChild) {
            const child = new MarkdownRenderChild(el);
            child.onunload = () => {
              if (this.meetingBlocks.get(path) === el) this.meetingBlocks.delete(path);
              const session2 = this.meetings.sessionForPath(path);
              if (session2 && session2.contentEl === el) {
                if (typeof session2.flushNotes === "function") session2.flushNotes();
                session2.contentEl = null;
                session2.editorView = null;
              }
            };
            ctx.addChild(child);
          }
          const session = this.meetings.sessionForPath(path);
          if (session) {
            session.attachEditorObject();
            session.render();
          } else {
            renderPassiveMeetingBlock(this.app, this, el, _source, path);
          }
        });
        const activate = () => this.activate().catch((e) => {
          console.error("[slim] activate", e);
          new Notice(`SLIM: could not open the recorder \u2014 ${e.message || e}`);
        });
        this.addRibbonIcon("mic", "SLIM: record", activate);
        this.addCommand({
          id: "start-recording",
          name: "Start recording",
          callback: activate
        });
        this.registerView(VIEW_TYPE_COPILOT, (leaf) => new CopilotView(leaf, this));
        this.addRibbonIcon(
          "message-square-text",
          "SLIM: chat",
          () => this.activateCopilot()
        );
        this.addCommand({
          id: "open-note-copilot",
          name: "Open chat",
          callback: () => this.activateCopilot()
        });
        if (this.app.workspace && typeof this.app.workspace.on === "function") {
          this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
            const file = this.app.workspace.getActiveFile();
            for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_COPILOT)) {
              if (leaf.view && typeof leaf.view.setActiveFile === "function") {
                leaf.view.setActiveFile(file);
              }
            }
            queueMicrotask(() => this.noticeClosedPendingReviews());
          }));
          this.registerEvent(this.app.workspace.on("layout-change", () => this.noticeClosedPendingReviews()));
          this.registerEvent(this.app.workspace.on("quit", (tasks) => {
            tasks.add(() => this.meetings.flushNotes());
          }));
        }
        this.addSettingTab(new SlimSettingTab(this.app, this));
        if (this.app.workspace && typeof this.app.workspace.on === "function" && typeof this.registerEvent === "function") {
          this.registerEvent(this.app.workspace.on("editor-paste", (event, editor, info) => {
            const session = this.meetings.ownsEditor(info);
            if (!session) return;
            session.handleEditorPaste(event, editor).catch((e) => {
              console.error("[slim] image paste", e);
              new Notice(`SLIM: ${e.message || e}`);
            });
          }));
          this.registerEvent(this.app.workspace.on("file-open", (file) => {
            const leaf = this.app.workspace.getMostRecentLeaf && this.app.workspace.getMostRecentLeaf();
            if (!file || !leaf || !(leaf.view instanceof MarkdownView)) return;
            for (const session of this.meetings.sessions.values()) {
              if (session.editorLeaf === leaf && file.path !== session.draftRel && file.path !== session.filedNotePath) session.detachEditorObject();
            }
            const tracked = this.meetings.sessionForPath(file.path);
            if (tracked) {
              tracked.editorLeaf = leaf;
              tracked.attachEditorObject();
              tracked.render();
              return;
            }
            this.meetings.adoptFile(file, leaf).catch((e) => console.error("[slim] open note", e));
          }));
          if (this.app.vault && typeof this.app.vault.on === "function") {
            this.registerEvent(this.app.vault.on("delete", (file) => this.meetings.handleVaultDelete(file)));
            this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.meetings.handleVaultRename(file, oldPath)));
          }
        }
        this.ensureServer().catch((e) => console.error("[slim] ensureServer", e));
        if (this.app.workspace && typeof this.app.workspace.onLayoutReady === "function") {
          this.app.workspace.onLayoutReady(() => {
            this.warnAboutStrandedAudio();
            const leaves = this.app.workspace.getLeavesOfType("markdown") || [];
            for (const leaf of leaves) {
              const file = leaf && leaf.view instanceof MarkdownView && leaf.view.file;
              if (file) this.meetings.adoptFile(file, leaf).catch((e) => console.error("[slim] open visible note", e));
            }
          });
        }
      }
      onunload() {
        if (this.meetings) this.meetings.onClose();
        this.stopServer();
      }
      async saveSettings() {
        await this.saveData(this.settings);
      }
      meetingBlockFor(path) {
        const el = this.meetingBlocks && this.meetingBlocks.get(path);
        return el || null;
      }
      async openMeetingPath(path) {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) throw new Error(`no note at ${path}`);
        const workspace = this.app.workspace;
        const markdownLeaves = typeof workspace.getLeavesOfType === "function" ? workspace.getLeavesOfType("markdown") : [];
        let leaf = markdownLeaves.find((candidate) => candidate.view && candidate.view.file && candidate.view.file.path === path);
        if (!leaf) {
          leaf = workspace.getLeaf(true);
          await leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
        }
        let session = this.meetings.sessionForPath(path);
        if (session) {
          session.editorLeaf = leaf;
          await session.open();
        } else {
          session = await this.meetings.adoptFile(file, leaf);
        }
        if (typeof workspace.revealLeaf === "function") workspace.revealLeaf(leaf);
        return { leaf, session };
      }
      async revealMeetingPath(path) {
        await this.openMeetingPath(path);
        if (this.app.commands && typeof this.app.commands.executeCommandById === "function") {
          this.app.commands.executeCommandById("file-explorer:reveal-active-file");
        }
      }
      showPendingReviewNotice(session) {
        const path = session && session.filedNotePath;
        if (!path) return;
        const notice = new Notice(
          `SLIM: recording saved at ${path}. Review is still pending.`,
          2e4
        );
        const el = notice.noticeEl;
        if (!el || typeof el.empty !== "function") return;
        el.empty();
        el.createDiv({ text: "SLIM: recording saved. Review is still pending." });
        el.createDiv({ cls: "slim-notice-path", text: path });
        const actions = el.createDiv({ cls: "slim-notice-actions" });
        const reopen = actions.createEl("button", { cls: "mod-cta", text: "Reopen" });
        reopen.addEventListener("click", () => {
          this.openMeetingPath(path).then(() => {
            if (typeof notice.hide === "function") notice.hide();
          }).catch((e) => new Notice(`SLIM: could not reopen the note \u2014 ${e.message || e}`));
        });
        const reveal = actions.createEl("button", { text: "Reveal" });
        reveal.addEventListener("click", () => {
          this.revealMeetingPath(path).then(() => {
            if (typeof notice.hide === "function") notice.hide();
          }).catch((e) => new Notice(`SLIM: could not reveal the note \u2014 ${e.message || e}`));
        });
      }
      noticeClosedPendingReviews() {
        if (!this.meetings || !this.app.workspace || typeof this.app.workspace.getLeavesOfType !== "function") return;
        const live = new Set(this.app.workspace.getLeavesOfType("markdown"));
        for (const session of this.meetings.sessions.values()) {
          const shown = session.editorLeaf && session.editorLeaf.view && session.editorLeaf.view.file;
          const stillShowingMeeting = shown && (shown.path === session.filedNotePath || shown.path === session.draftRel);
          if (live.has(session.editorLeaf) && stillShowingMeeting) {
            session.reviewCloseNotified = false;
          } else if (session.state === "card" && !session.filing && session.editorLeaf && !session.reviewCloseNotified) {
            session.reviewCloseNotified = true;
            this.showPendingReviewNotice(session);
          }
        }
      }
      // ---- SLIM's changes in the note --------------------------------------------------------------
      // One extension in every Markdown editor: an editing run's changes land in the editor showing
      // the note, drawn where they are. Without CodeMirror (node tests) there is no live editor.
      setupLive() {
        this.liveViews = /* @__PURE__ */ new Set();
        let cm;
        try {
          cm = { state: require("@codemirror/state"), view: require("@codemirror/view") };
        } catch (e) {
          return;
        }
        try {
          cm.commands = require("@codemirror/commands");
        } catch (e) {
        }
        this.live = makeLiveEditor(cm, {
          views: this.liveViews,
          infoField: editorInfoField,
          livePreviewField: editorLivePreviewField,
          render: (el, markdown, sourcePath) => MarkdownRenderer.render(this.app, markdown, el, sourcePath, this),
          // A drawing soon replaced (a draft's) is drawn under a component of its own, removed with it.
          renderFor: (el, markdown, sourcePath) => {
            if (!MarkdownRenderChild) return MarkdownRenderer.render(this.app, markdown, el, sourcePath, this).then(() => null);
            const child = this.addChild(new MarkdownRenderChild(el));
            return MarkdownRenderer.render(this.app, markdown, el, sourcePath, child).then(() => () => this.removeChild(child), (error) => {
              this.removeChild(child);
              throw error;
            });
          },
          icon: (el, name) => setIcon?.(el, name),
          changed: (view, runId) => this.liveChanged(view, runId),
          refused: () => new Notice("SLIM: you've edited this change since, so it stays as it is.")
        });
        this.registerEditorExtension(this.live.extension);
      }
      // The editor showing a note: the one focused last.
      liveViewFor(path) {
        const live = this.live;
        let best = null;
        for (const view of live ? this.liveViews : []) {
          if (live.pathOf(view) === path && (!best || live.focusedAt(view) > live.focusedAt(best))) best = view;
        }
        return best;
      }
      // The editor holding a run, while one does: its marks, ↺ and Redo live there.
      liveRunView(runId) {
        for (const view of this.live ? this.liveViews : []) if (this.live.state(view, runId)) return view;
        return null;
      }
      // Changes land in Live Preview or source; reading view would hide them as they land.
      async showEditing(path) {
        for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
          if (leaf.view?.file?.path !== path || leaf.view?.getMode?.() !== "preview") continue;
          const state = leaf.getViewState();
          await leaf.setViewState({ ...state, state: { ...state.state, mode: "source" } });
        }
      }
      // The note's editor, opening the note if no editor shows it (See before and Restore after the
      // note was closed).
      async noteView(path) {
        await this.showEditing(path);
        if (this.liveViewFor(path) || !this.live) return this.liveViewFor(path);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) return null;
        await this.app.workspace.getLeaf(false).openFile(file);
        return this.liveViewFor(path);
      }
      liveChanged(view, runId) {
        for (const leaf of this.app.workspace?.getLeavesOfType?.(VIEW_TYPE_COPILOT) || []) leaf.view?.runChanged?.(view, runId);
      }
      /* Writing chunks to disk is only half a guarantee if the survivor is never mentioned again.
       * `recorder.note.write_recording` unlinks the staged file once the audio is archived, so anything
       * non-empty still sitting here is a recording that never finished being filed. */
      async warnAboutStrandedAudio() {
        try {
          const adapter = this.app.vault.adapter;
          if (!await adapter.exists(STAGING_DIR)) return;
          const listing = await adapter.list(STAGING_DIR);
          const webm = (listing.files || []).filter((f) => f.toLowerCase().endsWith(".webm"));
          const stranded = [];
          for (const f of webm) {
            try {
              const st = await adapter.stat(f);
              if (!st || st.size > 0) stranded.push(f);
            } catch (e) {
              stranded.push(f);
            }
          }
          if (!stranded.length) return;
          const draftsById = /* @__PURE__ */ new Map();
          const drafts = await adapter.exists(DRAFT_FOLDER) ? await adapter.list(DRAFT_FOLDER) : {};
          for (const path of drafts.files || []) {
            const name = nodePath.posix.basename(path);
            if (!name.endsWith(DRAFT_SUFFIX) || !name.includes("--recording--")) continue;
            const id = name.slice(0, -DRAFT_SUFFIX.length).split("--recording--").pop();
            if (id) draftsById.set(id, path);
          }
          const paired = [...new Set(stranded.map(recordingIdFromStaged))].filter((id) => draftsById.has(id));
          if (paired.length) {
            new Notice(
              `SLIM: ${paired.length} recoverable recording${paired.length > 1 ? "s" : ""} have both a saved Markdown draft and audio (${paired.join(", ")}). Open the draft to review it; SLIM will not delete either source automatically.`,
              3e4
            );
          }
          const unpaired = stranded.filter((path) => !draftsById.has(recordingIdFromStaged(path)));
          if (!unpaired.length) return;
          new Notice(
            `SLIM: ${unpaired.length} recording${unpaired.length > 1 ? "s" : ""} in ${STAGING_DIR} never finished filing. The audio is intact and playable \u2014 file it by hand.`,
            3e4
          );
        } catch (e) {
          console.error("[slim] stranded audio check", e);
        }
      }
      async activate() {
        const { workspace } = this.app;
        const recent = typeof workspace.getMostRecentLeaf === "function" ? workspace.getMostRecentLeaf() : null;
        const leaf = recent && recent.view instanceof MarkdownView ? recent : null;
        const session = await this.meetings.activate(leaf);
        if (session.editorLeaf && typeof workspace.revealLeaf === "function") {
          workspace.revealLeaf(session.editorLeaf);
        }
      }
      /* The recording POST stays synchronous so its durable-source guarantees remain simple.
       * This lightweight companion request exposes only progress for that POST. A first 404 is
       * normal: the poll can win the race with the request handler creating its job record. */
      watchRecording(jobId, onProgress) {
        let stopped = false;
        let timer = null;
        const tick = async () => {
          if (stopped) return;
          try {
            const res = await requestUrl({
              url: `http://127.0.0.1:${this.settings.port}/api/record/progress?job_id=${encodeURIComponent(jobId)}`,
              method: "GET",
              throw: false
            });
            if (res.status === 200 && res.json) {
              onProgress(res.json);
              if (res.json.done) {
                stopped = true;
                return;
              }
            }
          } catch (e) {
            console.debug("[slim] progress poll", e);
          }
          if (!stopped) timer = window.setTimeout(tick, 600);
        };
        tick();
        return () => {
          stopped = true;
          if (timer != null) window.clearTimeout(timer);
        };
      }
      async activateCopilot() {
        const { workspace } = this.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_COPILOT);
        const leaf = existing.length ? existing[0] : workspace.getRightLeaf(false);
        await leaf.setViewState({ type: VIEW_TYPE_COPILOT, active: true });
        workspace.revealLeaf(leaf);
        if (leaf.view && typeof leaf.view.setActiveFile === "function") {
          await leaf.view.setActiveFile(workspace.getActiveFile());
        }
      }
      async saveActiveNote(file) {
        const view = this.app.workspace.getActiveViewOfType ? this.app.workspace.getActiveViewOfType(MarkdownView) : null;
        if (view && view.file?.path === file?.path && typeof view.save === "function") {
          await view.save();
        }
      }
      // `requestUrl` rather than fetch: it bypasses CORS, which a plugin origin otherwise trips on.
      async post(path, body) {
        await this.ensureServer();
        const res = await requestUrl({
          url: `http://127.0.0.1:${this.settings.port}${path}`,
          method: "POST",
          contentType: "application/json",
          body: JSON.stringify(body),
          throw: false
        });
        if (res.status !== 200) {
          let detail = res.text;
          let cancelled = false;
          let silent = false;
          try {
            detail = res.json && res.json.error || detail;
            cancelled = !!(res.json && res.json.cancelled);
            silent = !!(res.json && res.json.silent);
          } catch (e) {
          }
          const err = new Error(cancelled || silent ? detail : `${path} returned ${res.status}: ${detail}`);
          err.status = res.status;
          err.detail = detail;
          err.cancelled = cancelled;
          err.silent = silent;
          throw err;
        }
        return res.json;
      }
      postJSON(path, body) {
        return this.post(path, body);
      }
      async getJSON(path) {
        await this.ensureServer();
        const res = await requestUrl({
          url: `http://127.0.0.1:${this.settings.port}${path}`,
          method: "GET",
          throw: false
        });
        if (res.status !== 200) {
          const detail = res.json && res.json.error || res.text;
          throw new Error(`${path} returned ${res.status}: ${detail}`);
        }
        return res.json;
      }
      async streamCopilot(body, handlers, signal) {
        await this.ensureServer();
        return streamRequest(this.settings.port, "/api/copilot/stream", body, handlers, signal);
      }
      postRecording(body) {
        return this.post("/api/record", body);
      }
      postLiveTranscript(body) {
        return this.post("/api/record/live", body);
      }
      applyCard(body) {
        return this.post("/api/record/apply", body);
      }
      completeReview(body) {
        return this.post("/api/record/review", body);
      }
      saveNotes(body) {
        return this.post("/api/record/notes", body);
      }
      retrySummary(body) {
        return this.post("/api/record/summary", body);
      }
      cancelRecording(body) {
        return this.post("/api/record/cancel", body);
      }
      forgetRecording(body) {
        return this.post("/api/record/forget", body);
      }
      recordTranscript(body) {
        return this.post("/api/record/transcript", body);
      }
      appendRecording(body) {
        return this.post("/api/record/append", body);
      }
    };
    Object.assign(SlimRecorderPlugin.prototype, serverMethods);
    module2.exports = SlimRecorderPlugin;
  }
});

// src/main.js
module.exports = require_plugin();
