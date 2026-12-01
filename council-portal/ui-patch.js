// ui-patch.js: validates and applies "patches" (small page changes) to tagged regions.
// Rule #1: the AI never writes HTML. Everything it supplies is inserted as plain text.
// Rule #2: every patch is checked first, and every applied patch can be undone.

export const OPS = ["replace_text", "define_term", "set_step_view", "highlight_next", "undo"];
const FIELDS = ["op", "region", "text", "term", "definition", "mode", "label", "reason"];
const MAX = { text: 2000, term: 60, definition: 300, label: 80, reason: 200 };
const NEEDS = {
  replace_text: ["region", "text"],
  define_term: ["region", "term", "definition"],
  set_step_view: ["mode"],
  highlight_next: ["region", "label"],
  undo: [],
};
// Which data-adaptable permission each op needs on its region.
const PERMISSION = { replace_text: "text", define_term: "define", highlight_next: "highlight" };

const states = new WeakMap(); // one undo stack and one log per document
function stateOf(doc) {
  if (!states.has(doc)) states.set(doc, { stack: [], log: [] });
  return states.get(doc);
}

const regionEl = (doc, name) =>
  [...doc.querySelectorAll("[data-region]")].find((el) => el.dataset.region === name);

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

  if (patch.op === "undo") {
    if (!stateOf(doc).stack.length) errors.push("nothing to undo");
  } else if (patch.op === "set_step_view") {
    if (patch.mode !== "one_at_a_time") errors.push("mode must be one_at_a_time");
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
      } else if (
        patch.op === "define_term" &&
        !el.textContent.toLowerCase().includes(patch.term.toLowerCase())
      ) {
        errors.push(`term "${patch.term}" does not appear in region ${patch.region}`);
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
    return record(doc, state, { op: "undo", region: last.region, reason: patch.reason });
  }
  const revert = APPLY[patch.op](patch, doc);
  state.stack.push({ region: patch.region, revert });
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
  return { ok: true, errors: [], receipt };
}

const make = (doc, tag, className, text) => {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text; // textContent only, never innerHTML
  return el;
};

const APPLY = {
  replace_text(patch, doc) {
    const el = regionEl(doc, patch.region);
    const saved = doc.createDocumentFragment();
    while (el.firstChild) saved.appendChild(el.firstChild); // keep the originals for undo
    for (const para of patch.text.split(/\n\s*\n/)) {
      if (para.trim()) el.appendChild(make(doc, "p", "", para.trim()));
    }
    return () => {
      el.replaceChildren(saved);
    };
  },

  define_term(patch, doc) {
    const el = regionEl(doc, patch.region);
    const note = make(doc, "p", "adapt-note");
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
