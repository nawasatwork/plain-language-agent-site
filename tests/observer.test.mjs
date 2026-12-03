import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { StruggleTracker, attachObserver, askAssistant, offerWords } from "../council-portal/observer.js";
import { applyPatch } from "../council-portal/ui-patch.js";

const html = readFileSync(new URL("../council-portal/index.html", import.meta.url), "utf8");
function page() {
  const dom = new JSDOM(html, { url: "http://localhost/" });
  return { dom, doc: dom.window.document };
}
const clock = (start = 1_000_000) => {
  const c = { t: start, now: () => c.t };
  return c;
};

test("dwell, re-reads and corrections each trigger only past their threshold", () => {
  const t = new StruggleTracker();
  t.track("fees", "text");
  t.track("form-vehicle", "form");
  t.addDwell("fees", 24000);
  assert.equal(t.due(), null);
  t.addDwell("fees", 2000);
  assert.deepEqual(t.due(), { region: "fees", kind: "dwell", evidence: { seconds: 26 } });

  const r = new StruggleTracker();
  r.track("intro", "text");
  for (let i = 0; i < 3; i += 1) r.enter("intro"); // first view + 2 returns
  assert.equal(r.due(), null);
  r.enter("intro"); // third return
  assert.equal(r.due().kind, "reread");

  const k = new StruggleTracker();
  k.track("form-vehicle", "form");
  k.addKeys("form-vehicle", 19, 19);
  assert.equal(k.due(), null); // too few keys to judge
  k.addKeys("form-vehicle", 1, 0);
  assert.equal(k.due().kind, "corrections");
  const calm = new StruggleTracker();
  calm.track("form-vehicle", "form");
  calm.addKeys("form-vehicle", 40, 3);
  assert.equal(calm.due(), null);
});

test("the tracker keeps only numbers, never text the visitor typed", () => {
  const t = new StruggleTracker();
  t.track("form-applicant", "form");
  t.addKeys("form-applicant", 5, 1);
  for (const entry of t.regions.values()) {
    for (const [key, value] of Object.entries(entry)) {
      assert.ok(["number", "string"].includes(typeof value), key);
      if (typeof value === "string") assert.ok(["text", "form", "open", "accepted"].includes(value));
    }
  }
});

test("Not now pauses an offer for the cooldown, a yes ends it, and never-again silences everything", () => {
  const c = clock();
  const t = new StruggleTracker({ now: c.now });
  t.track("fees", "text");
  t.track("intro", "text");
  t.addDwell("fees", 30000);
  t.addDwell("intro", 30000);
  t.decline("fees");
  assert.equal(t.due().region, "intro"); // fees is paused, intro is next
  c.t += 120001;
  assert.equal(t.due().region, "fees"); // cooldown over
  t.accept("fees");
  assert.equal(t.due().region, "intro"); // accepted regions are never offered again
  t.decline("intro", { forever: true });
  assert.equal(t.due(), null);
});

test("already changed regions and an active step view are left alone", () => {
  const t = new StruggleTracker();
  t.track("fees", "text");
  t.addDwell("fees", 30000);
  assert.equal(t.due(["fees"]), null);
});

test("an offer asks first: the page does not change until the visitor says yes", () => {
  const { dom, doc } = page();
  const asked = [];
  const before = doc.body.innerHTML;
  const observer = attachObserver(doc, { ask: (text) => asked.push(text), tickMs: 3_600_000 });
  observer.simulate("fees", "dwell", 30000);
  const box = doc.getElementById("adapt-offer");
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /spent a while on .Fees.. Want me to put it in plain words\?/);
  assert.deepEqual(asked, []);
  assert.equal(doc.querySelector('[data-region="fees"]').textContent, new JSDOM(html).window.document.querySelector('[data-region="fees"]').textContent);
  [...box.querySelectorAll("button")].find((b) => /Yes/.test(b.textContent)).click();
  assert.deepEqual(asked, ["Rewrite the Fees section in plain words."]);
  assert.equal(box.hidden, true);
  assert.ok(before.length > 0);
  observer.stop();
  dom.window.close();
});

test("Not now hides the offer, and Don't offer again silences it for the session", () => {
  const { dom, doc } = page();
  const observer = attachObserver(doc, { ask: () => {}, tickMs: 3_600_000 });
  const box = doc.getElementById("adapt-offer");
  observer.simulate("fees", "dwell", 30000);
  [...box.querySelectorAll("button")].find((b) => /Not now/.test(b.textContent)).click();
  assert.equal(box.hidden, true);
  observer.simulate("eligibility", "dwell", 30000);
  [...box.querySelectorAll("button")].find((b) => /offer again/.test(b.textContent)).click();
  assert.equal(box.hidden, true);
  assert.equal(dom.window.sessionStorage.getItem("adapt-offers-off"), "1");
  observer.simulate("intro", "dwell", 30000);
  assert.equal(box.hidden, true); // silenced
  observer.stop();
  dom.window.close();
});

test("typing in the form is counted as keys and corrections, never recorded", () => {
  const { dom, doc } = page();
  const observer = attachObserver(doc, { ask: () => {}, tickMs: 3_600_000 });
  const field = doc.getElementById("reg");
  for (const key of ["a", "b", "Backspace", "Backspace", "c"]) {
    field.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true }));
  }
  const entry = observer.tracker.regions.get("form-vehicle");
  assert.equal(entry.keys, 5);
  assert.equal(entry.corrections, 2);
  assert.ok(!JSON.stringify([...observer.tracker.regions]).includes('"a"'));
  observer.stop();
  dom.window.close();
});

test("form struggle offers the step view, and not when it is already on", () => {
  const { dom, doc } = page();
  const asked = [];
  const observer = attachObserver(doc, { ask: (t) => asked.push(t), tickMs: 3_600_000 });
  observer.simulate("form-vehicle", "corrections", 30);
  const box = doc.getElementById("adapt-offer");
  assert.match(box.textContent, /one step at a time/);
  [...box.querySelectorAll("button")].find((b) => /Yes/.test(b.textContent)).click();
  assert.deepEqual(asked, ["Show the form one step at a time."]);
  applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc);
  observer.simulate("form-proof", "corrections", 30);
  assert.equal(box.hidden, true);
  observer.stop();
  dom.window.close();
});

test("askAssistant types into the chat box and presses send", () => {
  const { dom, doc } = page();
  doc.body.insertAdjacentHTML("beforeend", '<input id="ns-input"><button id="ns-send">Send</button>');
  let sent = null;
  doc.getElementById("ns-send").addEventListener("click", () => { sent = doc.getElementById("ns-input").value; });
  assert.equal(askAssistant(doc, "Show the form one step at a time."), true);
  assert.equal(sent, "Show the form one step at a time.");
  doc.getElementById("ns-send").disabled = true;
  assert.equal(askAssistant(doc, "x"), false);
  dom.window.close();
});

test("offer wording uses the page's real heading", () => {
  const { dom, doc } = page();
  assert.equal(offerWords(doc, { region: "next-steps", kind: "dwell" }).request, "Rewrite the What happens next section in plain words.");
  dom.window.close();
});

test("debug() shows what the observer sees, with counts only", () => {
  const { dom, doc } = page();
  const observer = attachObserver(doc, { ask: () => {}, tickMs: 3_600_000 });
  observer.tracker.addDwell("fees", 12000);
  const info = observer.debug();
  assert.equal(info.offers_disabled, false);
  assert.equal(info.regions.fees.dwell_seconds, 12);
  assert.equal(info.regions.fees.type, "text");
  assert.equal(info.regions["form-vehicle"].type, "form");
  assert.deepEqual(info.changed_regions, []);
  observer.stop();
  dom.window.close();
});

test("Escape dismisses the offer like Not now", () => {
  const { dom, doc } = page();
  const observer = attachObserver(doc, { ask: () => {}, tickMs: 3_600_000 });
  const box = doc.getElementById("adapt-offer");
  observer.simulate("fees", "dwell", 30000);
  assert.equal(box.hidden, false);
  doc.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(box.hidden, true);
  observer.simulate("fees", "dwell", 1); // paused by the cooldown
  assert.equal(box.hidden, true);
  observer.stop();
  dom.window.close();
});

test("an offer about a section the visitor scrolled away from is withdrawn", () => {
  const { dom, doc } = page();
  const observer = attachObserver(doc, { ask: () => {}, tickMs: 3_600_000 });
  const box = doc.getElementById("adapt-offer");
  observer.setVisible("fees", true);
  observer.simulate("fees", "dwell", 30000);
  assert.equal(box.hidden, false);
  observer.tick();
  observer.tick();
  observer.tick();
  assert.equal(box.hidden, false); // still reading it: the offer stays
  observer.setVisible("fees", false);
  observer.tick();
  observer.tick();
  assert.equal(box.hidden, false); // two ticks away is not enough
  observer.tick();
  assert.equal(box.hidden, true); // three ticks away withdraws it
  observer.stop();
  dom.window.close();
});

test("the offer is fixed to the screen and comes after the page content in the DOM", () => {
  const css = readFileSync(new URL("../council-portal/permit.css", import.meta.url), "utf8");
  assert.match(css, /\.adapt-offer\s*\{[^}]*position:\s*fixed/);
  const { dom, doc } = page();
  const box = doc.getElementById("adapt-offer");
  assert.ok(doc.querySelector("main").compareDocumentPosition(box) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  dom.window.close();
});
