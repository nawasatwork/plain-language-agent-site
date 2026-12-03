// ui-patch.js: validates and applies "patches" (small page changes) to tagged regions.
// Rule #1: the AI never writes HTML. Everything it supplies is inserted as plain text.
// Rule #2: every patch is checked first, and every applied patch can be undone.

export const OPS = ["replace_text", "define_term", "set_step_view", "highlight_next", "undo", "undo_all", "redo"];
const FIELDS = ["op", "region", "text", "term", "definition", "mode", "label", "reason"];
const MAX = { text: 2000, term: 60, definition: 300, label: 80, reason: 200 };
const NEEDS = {
  replace_text: ["region", "text"],
  define_term: ["region", "term", "definition"],
  set_step_view: ["mode"],
  highlight_next: ["region", "label"],
  undo: [],
  undo_all: [],
  redo: [],
};
// Which data-adaptable permission each op needs on its region.
const PERMISSION = { replace_text: "text", define_term: "define", highlight_next: "highlight" };

const states = new WeakMap(); // one undo stack and one log per document
function stateOf(doc) {
  if (!states.has(doc)) states.set(doc, { stack: [], log: [], redo: [] });
  return states.get(doc);
}

// A region's body is everything except its heading and the notes and badges we add ourselves.
// replace_text changes only the body, so the page keeps its real heading and styling.
const isOurs = (n) => n.nodeType === 1 && (n.classList.contains("adapt-note") || n.classList.contains("adapt-badge"));
const isHeading = (n) => n.nodeType === 1 && /^H[1-6]$/.test(n.tagName);
const bodyNodes = (el) => {
  const kids = [...el.childNodes];
  const afterHeading = kids.slice(kids.findIndex(isHeading) + 1); // everything after the first heading
  return afterHeading.filter((n) => !isOurs(n) && !(n.nodeType === 3 && !n.textContent.trim()));
};
const bodyText = (el) => bodyNodes(el).map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim();

const regionEl = (doc, name) =>
  [...doc.querySelectorAll("[data-region]")].find((el) => el.dataset.region === name);


// Every digit-run (21, 90, 2, 1,200, 3.5) in a piece of text. A rewrite may change the
// words, but it must keep exactly the same numbers: no dropped deadline, no invented fee.
const numbersIn = (text) => new Set(text.match(/\d+(?:[.,]\d+)*/g) ?? []);
const without = (a, b) => [...a].filter((n) => !b.has(n));

// Words that quietly soften or strengthen a rule. A rewrite may not add one the original lacks:
// "non-refundable" must not become "usually non-refundable".
const QUALIFIERS = ["usually", "typically", "generally", "often", "sometimes", "normally", "probably", "mostly", "mainly", "roughly", "approximately", "always", "never", "definitely", "certainly"];
const qualifiersAdded = (original, replacement) =>
  QUALIFIERS.filter((w) => {
    const re = new RegExp(`\\b${w}\\b`, "i");
    return re.test(replacement) && !re.test(original);
  });
// The publisher lists phrases a rewrite must keep in the region's data-keep attribute, separated by |.
const keepPhrases = (el) => (el.dataset.keep || "").split("|").map((p) => p.trim()).filter(Boolean);

const OP_FOR_PERMISSION = { text: "replace_text", define: "define_term", highlight: "highlight_next" };
const allowedOps = (el) =>
  (el.dataset.adaptable || "").split(/\s+/).map((p) => OP_FOR_PERMISSION[p]).filter(Boolean);

/**
 * What the assistant may know about the page: region names, what each allows, and the
 * current text of text regions. It never includes anything the visitor typed in the form.
 */
export function describePage(doc = document) {
  const form = doc.querySelector("form[data-steps]");
  const steps = form ? [...form.querySelectorAll("[data-step]")] : [];
  return {
    regions: [...doc.querySelectorAll("[data-region]")].map((el) => ({
      region: el.dataset.region,
      heading: el.querySelector("h1, h2, h3, h4, h5, h6")?.textContent,
      allowed_ops: allowedOps(el),
      ...(allowedOps(el).includes("replace_text")
        ? { text: bodyText(el).replace(/\s+/g, " ").trim() }
        : {}),
      ...(keepPhrases(el).length ? { must_keep: keepPhrases(el) } : {}),
    })),
    step_view: { available: steps.length > 0, on: form?.dataset.view === "steps", steps: steps.length },
    ...summary(stateOf(doc)),
  };
}

/** The visible heading of a region, or its name when it has none. */
export function headingOf(doc, region) {
  return regionEl(doc, region)?.querySelector("h1, h2, h3, h4, h5, h6")?.textContent.trim() ?? region;
}

export function listRegions(doc = document) {
  return [...doc.querySelectorAll("[data-region]")].map((el) => el.dataset.region);
}
export const getLog = (doc = document) => [...stateOf(doc).log];

export function validatePatch(patch, doc = document) {
  const errors = [];
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return { ok: false, errors: ["patch must be an object"] };
  }
  for (const key of Object.keys(patch)) {
    if (!FIELDS.includes(key)) errors.push(`unknown field: ${key}`);
  }
  if (!OPS.includes(patch.op)) {
    errors.push(`unknown op: ${String(patch.op)}`);
    return { ok: false, errors };
  }
  if (typeof patch.reason !== "string" || !patch.reason.trim()) errors.push("reason is required");
  if (typeof patch.text === "string" && !patch.text.trim()) errors.push("text must not be empty");
  for (const key of NEEDS[patch.op]) {
    if (patch[key] === undefined || patch[key] === "") errors.push(`${patch.op} needs ${key}`);
  }
  for (const [key, max] of Object.entries(MAX)) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "string") errors.push(`${key} must be text`);
    else if (patch[key].length > max) errors.push(`${key} is longer than ${max} characters`);
    else if (/[<>]/.test(patch[key])) errors.push(`${key} must not contain < or >`);
  }
  if (errors.length) return { ok: false, errors };

  if (patch.op === "undo" || patch.op === "undo_all") {
    if (!stateOf(doc).stack.length) errors.push("nothing to undo");
  } else if (patch.op === "redo") {
    if (!stateOf(doc).redo.length) errors.push("nothing to redo");
  } else if (patch.op === "set_step_view") {
    if (patch.mode !== "one_at_a_time") errors.push("mode must be one_at_a_time");
    if (patch.region !== undefined) errors.push("set_step_view takes no region: it applies to the whole form");
    const form = doc.querySelector("form[data-steps]");
    if (!form || !form.querySelector("[data-step]")) errors.push("this page has no steps to show");
    else if (form.dataset.view === "steps") errors.push("step view is already on");
  } else {
    const el = regionEl(doc, patch.region);
    if (!el) errors.push(`unknown region: ${patch.region}`);
    else {
      const allowed = (el.dataset.adaptable || "").split(/\s+/);
      if (!allowed.includes(PERMISSION[patch.op])) {
        errors.push(`region ${patch.region} does not allow ${patch.op}`);
      } else if (patch.op === "replace_text") {
        const before = numbersIn(bodyText(el));
        const after = numbersIn(patch.text);
        const missing = without(before, after);
        const extra = without(after, before);
        if (missing.length) errors.push(`the new text must keep these numbers: ${missing.join(", ")}`);
        if (extra.length) errors.push(`the new text must not add these numbers: ${extra.join(", ")}`);
        const lower = patch.text.toLowerCase();
        const lost = keepPhrases(el).filter((phrase) => !lower.includes(phrase.toLowerCase()));
        if (lost.length) errors.push(`the new text must keep these phrases: ${lost.join(", ")}`);
        const hedges = qualifiersAdded(bodyText(el), patch.text);
        if (hedges.length) errors.push(`the new text must not add qualifiers that are not in the original: ${hedges.join(", ")}`);
      } else if (patch.op === "define_term") {
        if (!bodyText(el).toLowerCase().includes(patch.term.toLowerCase())) {
          errors.push(`term "${patch.term}" does not appear in region ${patch.region}`);
        }
        const extra = without(numbersIn(patch.definition), numbersIn(bodyText(el)));
        if (extra.length) errors.push(`the definition must not add these numbers: ${extra.join(", ")}`);
        const hedges = qualifiersAdded(bodyText(el), patch.definition);
        if (hedges.length) errors.push(`the definition must not add qualifiers that are not in the region: ${hedges.join(", ")}`);
      }
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, errors: [] };
}

export function applyPatch(patch, doc = document) {
  const check = validatePatch(patch, doc);
  if (!check.ok) return check;
  const state = stateOf(doc);
  if (patch.op === "undo") {
    const last = state.stack.pop();
    last.revert();
    state.redo.push(last.patch); // keep the exact change so redo can bring it back
    return record(doc, state, { op: "undo", region: last.patch.region, reason: patch.reason });
  }
  if (patch.op === "undo_all") {
    while (state.stack.length) {
      const last = state.stack.pop();
      last.revert();
      state.redo.push(last.patch); // redo then brings the oldest change back first
    }
    return record(doc, state, { op: "undo_all", region: null, reason: patch.reason });
  }
  if (patch.op === "redo") {
    const again = state.redo.pop();
    const revert = APPLY[again.op](again, doc);
    state.stack.push({ patch: again, region: again.region ?? "form", reason: again.reason, revert });
    return record(doc, state, { op: "redo", region: again.region, reason: patch.reason });
  }
  const revert = APPLY[patch.op](patch, doc);
  state.redo.length = 0; // a new change ends the redo history
  state.stack.push({ patch, region: patch.region ?? "form", reason: patch.reason, revert });
  return record(doc, state, patch);
}

function record(doc, state, patch) {
  const receipt = {
    id: state.log.length + 1,
    op: patch.op,
    region: patch.region ?? null,
    reason: patch.reason,
    at: new Date().toISOString(),
  };
  state.log.push(receipt);
  const status = doc.getElementById("adapt-status"); // read aloud by screen readers
  if (status) status.textContent = `Page adapted: ${patch.reason}`;
  renderBar(doc, state);
  return { ok: true, errors: [], receipt, ...summary(state) };
}

// The page's current truth: how many changes are on it and which regions differ from the original.
const summary = (state) => ({
  changes_applied: state.stack.length,
  modified_regions: [...new Set(state.stack.map((entry) => entry.region))],
  page_shows_original_wording: state.stack.length === 0,
  page_summary: state.stack.length
    ? `The page currently shows the assistant's changes to: ${[...new Set(state.stack.map((e) => (e.region === "form" ? "the form (one step at a time)" : e.region)))].join(", ")}. Everything else shows the council's original wording.`
    : "The page shows the council's original wording everywhere.",
  can_redo: state.redo.length > 0,
});

// A visible list of the assistant's changes with Undo buttons: the page, not the chat, is the truth.
function renderBar(doc, state) {
  const bar = doc.getElementById("adapt-bar");
  if (!bar) return;
  bar.replaceChildren();
  const count = state.stack.length;
  const canRedo = state.redo.length > 0;
  bar.hidden = count === 0 && !canRedo;
  if (bar.hidden) return;
  const refocus = () => (bar.hidden ? doc.getElementById("main") : bar.querySelector("button"))?.focus();
  const button = (label, onClick) => {
    const el = make(doc, "button", "", label);
    el.type = "button";
    el.addEventListener("click", () => {
      onClick();
      refocus();
    });
    return el;
  };
  if (count) {
    bar.append(make(doc, "p", "", `The assistant has changed this page (${count} ${count === 1 ? "change" : "changes"}). The council's original wording is the official text.`));
    const list = make(doc, "ul");
    for (const entry of state.stack) list.append(make(doc, "li", "", entry.reason));
    bar.append(
      list,
      button("Undo last change", () => applyPatch({ op: "undo", reason: "You pressed Undo last change" }, doc)),
      " ",
      button("Undo all changes", () => {
        applyPatch({ op: "undo_all", reason: "You pressed Undo all changes" }, doc);
      }),
    );
  } else {
    bar.append(make(doc, "p", "", "The page shows the council's original wording."));
  }
  if (canRedo) {
    bar.append(" ", button("Bring back the last undone change", () => applyPatch({ op: "redo", reason: "You pressed Redo" }, doc)));
  }
}

const make = (doc, tag, className, text) => {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text; // textContent only, never innerHTML
  return el;
};

/**
 * Turn plain text into paragraphs and bullet lists. A blank line ends a paragraph, and a line
 * starting with "- " is a list item. Everything is inserted with textContent, never as HTML.
 */
function textToBlocks(doc, text) {
  const blocks = [];
  let lines = [];
  let list = null;
  const endParagraph = () => {
    if (lines.length) blocks.push(make(doc, "p", "", lines.join(" ")));
    lines = [];
  };
  const endList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const item = line.match(/^[-*\u2022]\s+(.*)$/);
    if (!line) {
      endParagraph();
      endList();
    } else if (item) {
      endParagraph();
      list ??= make(doc, "ul");
      list.append(make(doc, "li", "", item[1]));
    } else {
      endList();
      lines.push(line);
    }
  }
  endParagraph();
  endList();
  return blocks;
}

const APPLY = {
  replace_text(patch, doc) {
    const el = regionEl(doc, patch.region);
    const old = bodyNodes(el);
    const marker = doc.createComment("adapted"); // remembers where the body was, for undo
    el.insertBefore(marker, old[0] ?? null);
    const fresh = textToBlocks(doc, patch.text);
    for (const node of fresh) {
      node.dataset.adapted = ""; // styled as changed by the assistant; leaves with the node on undo
      el.insertBefore(node, marker);
    }
    old.forEach((node) => node.remove());
    return () => {
      fresh.forEach((node) => node.remove());
      for (const node of old) el.insertBefore(node, marker);
      marker.remove();
    };
  },

  define_term(patch, doc) {
    const el = regionEl(doc, patch.region);
    const note = make(doc, "p", "adapt-note");
    note.dataset.adapted = "";
    note.append(make(doc, "strong", "", patch.term), `: ${patch.definition}`);
    el.appendChild(note);
    return () => note.remove();
  },

  highlight_next(patch, doc) {
    const el = regionEl(doc, patch.region);
    const badge = make(doc, "span", "adapt-badge", patch.label);
    el.prepend(badge);
    el.dataset.next = "1";
    return () => {
      badge.remove();
      delete el.dataset.next;
    };
  },

  set_step_view(patch, doc) {
    const form = doc.querySelector("form[data-steps]");
    const steps = [...form.querySelectorAll("[data-step]")];
    let current = 0;
    const nav = make(doc, "div", "adapt-nav");
    const back = make(doc, "button", "", "Back");
    const next = make(doc, "button", "", "Next");
    back.type = next.type = "button";
    const label = make(doc, "span", "", "");
    const show = () => {
      steps.forEach((step, i) => (step.hidden = i !== current));
      back.disabled = current === 0;
      next.disabled = current === steps.length - 1;
      label.textContent = ` Step ${current + 1} of ${steps.length} `;
    };
    back.addEventListener("click", () => { current -= 1; show(); });
    next.addEventListener("click", () => { current += 1; show(); });
    nav.append(back, label, next);
    form.prepend(nav);
    form.dataset.view = "steps";
    show();
    return () => {
      nav.remove();
      steps.forEach((step) => (step.hidden = false));
      delete form.dataset.view;
    };
  },
};
