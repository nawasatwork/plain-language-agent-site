import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { applyPatch, validatePatch, listRegions, getLog } from "../council-portal/ui-patch.js";

const html = readFileSync(new URL("../council-portal/permit.html", import.meta.url), "utf8");
const fresh = () => new JSDOM(html).window.document; // a clean page for every test

const good = { op: "replace_text", region: "intro", text: "Renew your permit at least 21 days before it ends.", reason: "Simpler wording" };

test("page exposes the expected regions", () => {
  const regions = listRegions(fresh());
  for (const r of ["intro", "eligibility", "fees", "next-steps", "form-applicant", "form-declaration"]) {
    assert.ok(regions.includes(r), `missing region ${r}`);
  }
});

test("rejects bad patches with a clear error", () => {
  const doc = fresh();
  const bad = [
    [null, "patch must be an object"],
    [{ ...good, op: "delete_everything" }, "unknown op"],
    [{ ...good, extra: 1 }, "unknown field: extra"],
    [{ ...good, reason: "" }, "reason is required"],
    [{ ...good, text: "<script>alert(1)</script>" }, "must not contain < or >"],
    [{ ...good, text: "x".repeat(2001) }, "longer than 2000"],
    [{ ...good, region: "does-not-exist" }, "unknown region"],
    [{ ...good, region: "form-applicant" }, "does not allow replace_text"],
    [{ op: "define_term", region: "fees", term: "Quantum", definition: "x", reason: "r" }, "does not appear in region"],
    [{ op: "undo", reason: "r" }, "nothing to undo"],
    [{ op: "set_step_view", mode: "wizard", reason: "r" }, "mode must be one_at_a_time"],
  ];
  for (const [patch, expected] of bad) {
    const result = validatePatch(patch, doc);
    assert.equal(result.ok, false);
    assert.ok(result.errors.join(" ").includes(expected), `expected "${expected}", got ${result.errors}`);
  }
});

test("a rejected patch changes nothing", () => {
  const doc = fresh();
  const before = doc.body.innerHTML;
  applyPatch({ ...good, text: "<b>bold</b>" }, doc);
  assert.equal(doc.body.innerHTML, before);
  assert.equal(getLog(doc).length, 0);
});

test("replace_text applies as plain text and undo restores the original", () => {
  const doc = fresh();
  const original = doc.querySelector('[data-region="intro"]').innerHTML;
  const result = applyPatch(good, doc);
  assert.equal(result.ok, true);
  assert.match(doc.querySelector('[data-region="intro"]').textContent, /Renew your permit/);
  assert.equal(applyPatch({ op: "undo", reason: "Put it back" }, doc).ok, true);
  assert.equal(doc.querySelector('[data-region="intro"]').innerHTML, original);
});

test("define_term adds a note and undo removes it", () => {
  const doc = fresh();
  const patch = { op: "define_term", region: "fees", term: "Schedule 2", definition: "the price list that depends on your car's emissions", reason: "Explain jargon" };
  assert.equal(applyPatch(patch, doc).ok, true);
  assert.equal(doc.querySelectorAll(".adapt-note").length, 1);
  applyPatch({ op: "undo", reason: "r" }, doc);
  assert.equal(doc.querySelectorAll(".adapt-note").length, 0);
});

test("step view shows one step at a time and undo shows everything again", () => {
  const doc = fresh();
  assert.equal(applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc).ok, true);
  const hidden = () => [...doc.querySelectorAll("[data-step]")].filter((s) => s.hidden).length;
  assert.equal(hidden(), 3);
  doc.querySelector(".adapt-nav button:last-of-type").click(); // Next
  assert.equal(doc.querySelector('[data-region="form-vehicle"]').hidden, false);
  assert.equal(applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "again" }, doc).ok, false);
  applyPatch({ op: "undo", reason: "r" }, doc);
  assert.equal(hidden(), 0);
  assert.equal(doc.querySelectorAll(".adapt-nav").length, 0);
});

test("every applied patch is logged and announced", () => {
  const doc = fresh();
  applyPatch(good, doc);
  assert.equal(getLog(doc).length, 1);
  assert.equal(getLog(doc)[0].op, "replace_text");
  assert.match(doc.getElementById("adapt-status").textContent, /Simpler wording/);
});
