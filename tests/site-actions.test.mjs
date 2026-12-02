// Checks our two actions against the runtime's own registry and schema validator,
// the same checks the browser runs before a model's call reaches our code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { ActionRegistry, validateData } from "../council-portal/runtime/actions.js";

const html = readFileSync(new URL("../council-portal/index.html", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../council-portal/agent-manifest.json", import.meta.url), "utf8"));

async function setup() {
  globalThis.document = new JSDOM(html).window.document;
  const { registerActions } = await import("../council-portal/site-actions.js");
  const registry = new ActionRegistry();
  const scope = { base: "http://127.0.0.1:8080/", network: "plain_page" };
  registerActions({ register: (definition) => registry.register(scope, definition) });
  const entries = Object.fromEntries([...registry.entries.values()].map((e) => [e.name, e]));
  // Run an action the way the runtime does: check the arguments, then execute.
  const call = (name, args = {}) => {
    validateData(entries[name].inputSchema, args);
    return entries[name].execute(args);
  };
  return { entries, call };
}

test("the manifest's agentTools are exactly the actions we register", async () => {
  const { entries } = await setup();
  assert.deepEqual(Object.keys(entries).sort(), [...manifest.actions.agentTools].sort());
});

test("registered with the right effects, and the schemas pass the runtime's own check", async () => {
  const { entries } = await setup(); // register() runs checkSchema and throws on a bad schema
  assert.equal(entries.get_page_state.effect, "read");
  assert.equal(entries.apply_patch.effect, "write");
});

test("the region list in the schema matches the page", async () => {
  const { entries } = await setup();
  const regions = entries.apply_patch.inputSchema.properties.region.enum;
  for (const r of ["intro", "fees", "form-applicant", "next-steps"]) assert.ok(regions.includes(r));
});

test("the runtime's validator rejects calls before our code sees them", async () => {
  const { call } = await setup();
  assert.throws(() => call("apply_patch", { op: "replace_text" }), /Missing arguments.reason/);
  assert.throws(() => call("apply_patch", { op: "rm_rf", reason: "x" }), /Invalid/);
  assert.throws(() => call("apply_patch", { op: "undo", reason: "x", html: "<b>" }), /Unexpected/);
});

test("a valid call applies, a refused call returns a reason, and undo works", async () => {
  const { call } = await setup();
  const ok = call("apply_patch", { op: "replace_text", region: "intro", text: "Renew your permit at least 21 days before it ends. If you are late, your permit will lapse and you may not park in the Zone without a Visitor Authorisation.", reason: "Simpler" });
  assert.equal(ok.ok, true);
  const refused = call("apply_patch", { op: "replace_text", region: "intro", text: "Renew soon.", reason: "Simpler" });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /must keep these numbers: 21/);
  assert.equal(call("apply_patch", { op: "undo", reason: "Back" }).ok, true);
  assert.equal(call("get_page_state").changes_applied, 0);
});
