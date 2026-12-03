// observer.js: notices when a visitor may be struggling and OFFERS help. It never changes the
// page by itself. The visitor must say yes, and then the assistant does the change.
//
// Privacy: only counters live in memory (seconds, re-visits, how many keys were corrections).
// It never reads what is typed, stores no text, and sends nothing anywhere. If the visitor says
// yes, the only thing sent is one fixed sentence such as "Rewrite the Fees section in plain words."
import { describePage, headingOf } from "./ui-patch.js";

export const DEFAULTS = {
  dwellMs: 25000, // time spent on one text section with no scrolling or typing
  rereads: 3, // times the visitor came back to the same section
  minKeys: 20, // keys typed in one form step before we look at corrections
  correctionRatio: 0.3, // share of those keys that were Backspace or Delete
  cooldownMs: 120000, // quiet period after "Not now"
};

/** Pure counting logic with an injectable clock, so it can be tested without a browser. */
export class StruggleTracker {
  constructor({ now = () => Date.now(), thresholds = {} } = {}) {
    this.t = { ...DEFAULTS, ...thresholds };
    this.now = now;
    this.regions = new Map();
    this.disabled = false;
  }

  #get(region, type) {
    if (!this.regions.has(region)) {
      this.regions.set(region, { type, dwell: 0, entries: 0, keys: 0, corrections: 0, state: "open", declinedAt: 0 });
    }
    const entry = this.regions.get(region);
    if (type) entry.type = type;
    return entry;
  }

  /** Start counting a region. type is "text" or "form". */
  track(region, type) {
    this.#get(region, type);
  }

  addDwell(region, ms) {
    this.#get(region).dwell += ms;
  }

  /** The visitor scrolled the region into view. Coming back to it counts as a re-read. */
  enter(region) {
    this.#get(region).entries += 1;
  }

  /** Count keys only: how many in total and how many were corrections. Never the keys themselves. */
  addKeys(region, total, corrections) {
    const entry = this.#get(region);
    entry.keys += total;
    entry.corrections += corrections;
  }

  decline(region, { forever = false } = {}) {
    if (forever) this.disabled = true;
    this.#get(region).declinedAt = this.now();
  }

  accept(region) {
    this.#get(region).state = "accepted"; // we never offer the same region twice after a yes
  }

  /**
   * The first region that is due an offer, or null.
   *
   * :param skip: Region names to leave alone (already changed, or steps already on).
   */
  due(skip = []) {
    if (this.disabled) return null;
    for (const [region, e] of this.regions) {
      if (e.state !== "open" || skip.includes(region)) continue;
      if (e.declinedAt && this.now() - e.declinedAt < this.t.cooldownMs) continue;
      if (e.type === "text" && e.dwell >= this.t.dwellMs) {
        return { region, kind: "dwell", evidence: { seconds: Math.round(e.dwell / 1000) } };
      }
      if (e.type === "text" && e.entries - 1 >= this.t.rereads) {
        return { region, kind: "reread", evidence: { visits: e.entries } };
      }
      if (e.type === "form" && e.keys >= this.t.minKeys && e.corrections / e.keys >= this.t.correctionRatio) {
        return { region, kind: "corrections", evidence: { keys: e.keys, corrections: e.corrections } };
      }
    }
    return null;
  }
}

/** The sentence the visitor reads, and the sentence sent to the assistant if they say yes. */
export function offerWords(doc, suggestion) {
  if (suggestion.kind === "corrections") {
    return {
      question: "This part of the form looks hard to fill in. Want me to show the form one step at a time?",
      request: "Show the form one step at a time.",
    };
  }
  const heading = headingOf(doc, suggestion.region);
  return {
    question: `You've spent a while on \u201c${heading}\u201d. Want me to put it in plain words?`,
    request: `Rewrite the ${heading} section in plain words.`,
  };
}

/** Send a message to the assistant as if the visitor typed it. Returns false if it cannot. */
export function askAssistant(doc, text) {
  const input = doc.querySelector("#ns-input");
  const send = doc.querySelector("#ns-send");
  if (!input || !send || send.disabled) return false;
  input.value = text;
  input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  send.click();
  return true;
}

const OFF_KEY = "adapt-offers-off";
const storage = (doc) => {
  try {
    return doc.defaultView.sessionStorage;
  } catch {
    return null;
  }
};

/**
 * Watch the page and offer help. Nothing changes until the visitor presses the yes button.
 *
 * :param ask: Called with the sentence to send to the assistant when the visitor says yes.
 * :return: {tracker, simulate, stop}. simulate() lets a demo or a test trigger a signal.
 */
export function attachObserver(doc, { ask, tracker, tickMs = 1000 } = {}) {
  const win = doc.defaultView;
  tracker ??= new StruggleTracker();
  if (storage(doc)?.getItem(OFF_KEY) === "1") tracker.disabled = true;
  const box = doc.getElementById("adapt-offer");
  const visible = new Set();
  let lastActivity = Date.now();
  let showing = null;

  for (const el of doc.querySelectorAll("[data-region]")) {
    const adaptable = (el.dataset.adaptable || "").split(/\s+/);
    if (adaptable.includes("text")) tracker.track(el.dataset.region, "text");
    else if (el.matches("[data-step]")) tracker.track(el.dataset.region, "form");
  }

  const skipList = () => {
    const page = describePage(doc);
    return [...page.modified_regions, ...(page.step_view.on ? doc.querySelectorAll("[data-step][data-region]") : [])]
      .map((x) => (typeof x === "string" ? x : x.dataset.region));
  };

  const hide = () => {
    showing = null;
    if (box) {
      box.replaceChildren();
      box.hidden = true;
    }
  };

  const show = (suggestion) => {
    if (!box || showing) return;
    showing = suggestion;
    const words = offerWords(doc, suggestion);
    const button = (label, onClick) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", onClick);
      return b;
    };
    const question = doc.createElement("p");
    question.textContent = words.question;
    box.replaceChildren(
      question,
      button("Yes, help me", () => {
        tracker.accept(suggestion.region);
        hide();
        ask?.(words.request);
      }),
      " ",
      button("Not now", () => {
        tracker.decline(suggestion.region);
        hide();
      }),
      " ",
      button("Don\u2019t offer again", () => {
        tracker.decline(suggestion.region, { forever: true });
        try {
          storage(doc)?.setItem(OFF_KEY, "1");
        } catch {
          /* private mode: the choice lasts until the page closes */
        }
        hide();
      }),
    );
    box.hidden = false;
  };

  const check = () => {
    const suggestion = tracker.due(skipList());
    if (suggestion) show(suggestion);
  };

  const regionOf = (target) => target?.closest?.("[data-step][data-region]")?.dataset.region;
  const onActivity = () => {
    lastActivity = Date.now();
  };
  const onKey = (event) => {
    onActivity();
    const region = regionOf(event.target);
    if (region) tracker.addKeys(region, 1, event.key === "Backspace" || event.key === "Delete" ? 1 : 0);
  };
  const events = ["scroll", "wheel", "pointerdown"];
  events.forEach((name) => doc.addEventListener(name, onActivity, { passive: true, capture: true }));
  doc.addEventListener("keydown", onKey, true);

  let io = null;
  if (win.IntersectionObserver) {
    io = new win.IntersectionObserver((entries) => {
      for (const entry of entries) {
        const region = entry.target.dataset.region;
        if (entry.isIntersecting) {
          if (!visible.has(region)) tracker.enter(region);
          visible.add(region);
        } else visible.delete(region);
      }
    }, { threshold: 0.6 });
    doc.querySelectorAll('[data-region][data-adaptable~="text"]').forEach((el) => io.observe(el));
  }

  const timer = win.setInterval(() => {
    if (Date.now() - lastActivity >= 4000) for (const region of visible) tracker.addDwell(region, tickMs);
    check();
  }, tickMs);

  return {
    tracker,
    check,
    simulate(region, kind, amount) {
      if (kind === "dwell") tracker.addDwell(region, amount);
      else if (kind === "reread") for (let i = 0; i <= amount; i += 1) tracker.enter(region);
      else if (kind === "corrections") tracker.addKeys(region, amount, Math.ceil(amount * 0.5));
      check();
    },
    stop() {
      win.clearInterval(timer);
      io?.disconnect();
      events.forEach((name) => doc.removeEventListener(name, onActivity, { capture: true }));
      doc.removeEventListener("keydown", onKey, true);
    },
  };
}
