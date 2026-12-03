import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { applyPatch, validatePatch, listRegions, getLog, describePage } from "../council-portal/ui-patch.js";

const html = readFileSync(new URL("../council-portal/index.html", import.meta.url), "utf8");
const fresh = () => new JSDOM(html).window.document; // a clean page for every test

const good = { op: "replace_text", region: "intro", text: "Renew your permit at least 21 days before it ends. If you are late, your permit will lapse and you may not park in the Zone without a Visitor Authorisation.", reason: "Simpler wording" };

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

test("a rewrite must keep exactly the original numbers", () => {
  const doc = fresh();
  const dropped = validatePatch({ ...good, text: "Renew your permit before it ends." }, doc);
  assert.equal(dropped.ok, false);
  assert.ok(dropped.errors.join(" ").includes("must keep these numbers: 21"));
  const invented = validatePatch({ ...good, text: "Renew at least 21 days before it ends, or pay 50 pounds." }, doc);
  assert.equal(invented.ok, false);
  assert.ok(invented.errors.join(" ").includes("must not add these numbers: 50"));
  assert.equal(validatePatch({ op: "replace_text", region: "next-steps", text: "We check your form within 10 working days. Answer any question within 14 days or we may refuse it.", reason: "Plain wording" }, doc).ok, true);
});

test("a definition may not add numbers that are not in the region", () => {
  const doc = fresh();
  const result = validatePatch({ op: "define_term", region: "fees", term: "Schedule 2", definition: "the price list, usually 40 pounds", reason: "Explain" }, doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("must not add these numbers: 40"));
});

test("page description never contains what the visitor typed", () => {
  const doc = fresh();
  doc.getElementById("name").value = "SECRET-NAME";
  doc.getElementById("docref").setAttribute("value", "SECRET-REF");
  const text = JSON.stringify(describePage(doc));
  assert.ok(!text.includes("SECRET"));
  assert.ok(text.includes("form-applicant"));
  assert.ok(text.includes("replace_text"));
});

test("results report the page's real state, so nobody has to guess", () => {
  const doc = fresh();
  const applied = applyPatch(good, doc);
  assert.equal(applied.changes_applied, 1);
  assert.deepEqual(applied.modified_regions, ["intro"]);
  assert.equal(applied.page_shows_original_wording, false);
  const undone = applyPatch({ op: "undo", reason: "Back" }, doc);
  assert.equal(undone.changes_applied, 0);
  assert.deepEqual(undone.modified_regions, []);
  assert.equal(undone.page_shows_original_wording, true);
  const again = applyPatch({ op: "undo", reason: "Again" }, doc);
  assert.equal(again.ok, false);
  assert.ok(again.errors.join(" ").includes("nothing to undo"));
});

test("a visible bar lists the changes and its buttons undo them", () => {
  const doc = fresh();
  const bar = doc.getElementById("adapt-bar");
  assert.equal(bar.hidden, true);
  applyPatch(good, doc);
  applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc);
  assert.equal(bar.hidden, false);
  assert.deepEqual([...bar.querySelectorAll("li")].map((li) => li.textContent), ["Simpler wording", "Long form"]);
  const [undoLast, undoAll] = bar.querySelectorAll("button");
  undoLast.click();
  assert.equal(bar.querySelectorAll("li").length, 1);
  assert.equal(doc.querySelectorAll(".adapt-nav").length, 0);
  doc.getElementById("adapt-bar").querySelectorAll("button")[1].click(); // Undo all
  assert.equal(bar.querySelectorAll("li").length, 0);
  assert.match(bar.textContent, /original wording/);
  assert.deepEqual(getLog(doc).map((r) => r.op), ["replace_text", "set_step_view", "undo", "undo_all"]);
});

test("redo brings back the exact change that was undone", () => {
  const doc = fresh();
  const region = () => doc.querySelector('[data-region="intro"]').textContent;
  const original = region();
  applyPatch(good, doc);
  const changed = region();
  applyPatch({ op: "undo", reason: "Back" }, doc);
  assert.equal(region(), original);
  const back = applyPatch({ op: "redo", reason: "Forward" }, doc);
  assert.equal(back.ok, true);
  assert.equal(region(), changed);
  assert.equal(back.changes_applied, 1);
  assert.equal(back.can_redo, false);
  assert.equal(validatePatch({ op: "redo", reason: "r" }, doc).ok, false); // nothing left to redo
});

test("a new change ends the redo history", () => {
  const doc = fresh();
  applyPatch(good, doc);
  applyPatch({ op: "undo", reason: "Back" }, doc);
  applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc);
  const result = validatePatch({ op: "redo", reason: "Forward" }, doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("nothing to redo"));
});

test("the bar offers a redo button after an undo, and it restores the change", () => {
  const doc = fresh();
  const bar = doc.getElementById("adapt-bar");
  applyPatch(good, doc);
  applyPatch({ op: "undo", reason: "Back" }, doc);
  assert.equal(bar.hidden, false);
  const redo = [...bar.querySelectorAll("button")].find((b) => /Bring back/.test(b.textContent));
  assert.ok(redo);
  redo.click();
  assert.match(doc.querySelector('[data-region="intro"]').textContent, /Renew your permit/);
  assert.equal(bar.querySelectorAll("li").length, 1);
});

test("a rewrite must keep the phrases the publisher marked as must-keep", () => {
  const doc = fresh();
  const result = validatePatch({ ...good, text: "Renew your permit at least 21 days before it ends. Late renewals are not allowed." }, doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("must keep these phrases: lapse, Visitor Authorisation"));
  assert.ok(describePage(doc).regions.find((r) => r.region === "fees").must_keep.includes("non-refundable"));
});

test("a rewrite may not soften a rule with a qualifier the original lacks", () => {
  const doc = fresh();
  const fees = (word) => ({ op: "replace_text", region: "fees", reason: "Plain wording", text: `Pay the full fee when you apply. It is ${word}non-refundable unless the Council decides otherwise. The amount depends on your vehicle's emissions band in Schedule 2. Some people may get a lower fee.` });
  const soft = validatePatch(fees("usually "), doc);
  assert.equal(soft.ok, false);
  assert.ok(soft.errors.join(" ").includes("must not add qualifiers that are not in the original: usually"));
  assert.equal(validatePatch(fees(""), doc).ok, true);
});

test("set_step_view covers the whole form and takes no region", () => {
  const doc = fresh();
  const result = validatePatch({ op: "set_step_view", mode: "one_at_a_time", region: "form-applicant", reason: "Long form" }, doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("takes no region"));
});

test("replace_text keeps the real heading and its markup, and undo restores everything", () => {
  const doc = fresh();
  const region = doc.querySelector('[data-region="fees"]');
  const original = region.innerHTML;
  const text = "Pay the full fee when you apply. It is non-refundable unless the Council decides otherwise.\nThe amount depends on your vehicle's emissions band. See Schedule 2.";
  assert.equal(applyPatch({ op: "replace_text", region: "fees", text, reason: "Plain wording" }, doc).ok, true);
  const heading = region.querySelector("h2");
  assert.ok(heading, "the h2 heading is still there");
  assert.equal(heading.textContent, "Fees");
  assert.equal(region.firstElementChild, heading);
  assert.equal(region.querySelectorAll("p").length, 1); // the two lines are one paragraph, not run on after the heading
  assert.ok(!region.textContent.includes("FeesPay"));
  applyPatch({ op: "undo", reason: "Back" }, doc);
  assert.equal(region.innerHTML, original);
});

test("lines starting with a dash become a real list", () => {
  const doc = fresh();
  const text = "You can apply if:\n- you are the registered keeper of the vehicle\n- the vehicle is registered at an address inside the Zone\n- you give Proof of Residency dated within the last 90 days, in a form the Council accepts at its sole discretion";
  const result = applyPatch({ op: "replace_text", region: "eligibility", text, reason: "Short list" }, doc);
  assert.equal(result.ok, true, result.errors?.join(" "));
  const region = doc.querySelector('[data-region="eligibility"]');
  assert.equal(region.querySelectorAll("ul > li").length, 3);
  assert.equal(region.querySelectorAll("p").length, 1);
  assert.ok(region.querySelector("h2"));
  assert.ok(!region.textContent.includes("- "));
});

test("the model is shown the body text and the heading separately", () => {
  const fees = describePage(fresh()).regions.find((r) => r.region === "fees");
  assert.equal(fees.heading, "Fees");
  assert.ok(fees.text.startsWith("The prescribed Renewal Fee"));
  assert.ok(!fees.text.startsWith("Fees"));
});

test("a rewrite that is only whitespace is refused", () => {
  const result = validatePatch({ ...good, text: "   \n  " }, fresh());
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("text must not be empty"));
});

test("a define note does not count as body text and survives a rewrite", () => {
  const doc = fresh();
  applyPatch({ op: "define_term", region: "fees", term: "Schedule 2", definition: "the price list", reason: "Explain" }, doc);
  const before = describePage(doc).regions.find((r) => r.region === "fees").text;
  assert.ok(!before.includes("price list"));
  applyPatch({ op: "replace_text", region: "fees", text: "Pay the full fee when you apply. It is non-refundable unless the Council decides otherwise. See Schedule 2.", reason: "Plain" }, doc);
  assert.equal(doc.querySelectorAll('[data-region="fees"] .adapt-note').length, 1);
});

test("the eligibility rewrite may not drop the council's sole discretion", () => {
  const doc = fresh();
  const text = "You can apply if you are the registered keeper of the vehicle, and you give Proof of Residency from the last 90 days. The Council must accept the proof.";
  const result = validatePatch({ op: "replace_text", region: "eligibility", text, reason: "Plain" }, doc);
  assert.equal(result.ok, false);
  assert.ok(result.errors.join(" ").includes("must keep these phrases: sole discretion"));
});

test("undo_all undoes everything in one call, and redo brings the oldest change back first", () => {
  const doc = fresh();
  const fees = "Pay the full fee when you apply. It is non-refundable unless the Council decides otherwise. See Schedule 2.";
  applyPatch(good, doc);
  applyPatch({ op: "replace_text", region: "fees", text: fees, reason: "Plain" }, doc);
  applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc);
  const result = applyPatch({ op: "undo_all", reason: "Start over" }, doc);
  assert.equal(result.ok, true);
  assert.equal(result.changes_applied, 0);
  assert.equal(result.page_summary, "The page shows the council's original wording everywhere.");
  assert.equal(doc.querySelectorAll(".adapt-nav").length, 0);
  assert.match(doc.querySelector('[data-region="fees"]').textContent, /prescribed Renewal Fee/);
  assert.equal(validatePatch({ op: "undo_all", reason: "again" }, doc).ok, false); // nothing left
  assert.equal(applyPatch({ op: "redo", reason: "Back" }, doc).ok, true);
  assert.match(doc.querySelector('[data-region="intro"]').textContent, /Renew your permit/); // the first change returns first
});

test("page_summary says exactly which regions are changed", () => {
  const doc = fresh();
  applyPatch({ op: "replace_text", region: "fees", text: "Pay the full fee when you apply. It is non-refundable unless the Council decides otherwise. See Schedule 2.", reason: "Plain" }, doc);
  applyPatch({ op: "set_step_view", mode: "one_at_a_time", reason: "Long form" }, doc);
  const summary = describePage(doc).page_summary;
  assert.ok(summary.includes("fees"));
  assert.ok(summary.includes("the form (one step at a time)"));
  assert.ok(!summary.includes("eligibility"));
});

test("what the assistant inserts is marked data-adapted, and undo takes the mark away", () => {
  const doc = fresh();
  applyPatch(good, doc);
  applyPatch({ op: "define_term", region: "fees", term: "Schedule 2", definition: "the price list", reason: "Explain" }, doc);
  assert.ok(doc.querySelector('[data-region="intro"] p[data-adapted]'), "rewritten text is marked");
  assert.ok(doc.querySelector('[data-region="fees"] .adapt-note[data-adapted]'), "definition is marked");
  applyPatch({ op: "undo_all", reason: "Back to the original" }, doc);
  assert.equal(doc.querySelectorAll("[data-adapted]").length, 0);
});
