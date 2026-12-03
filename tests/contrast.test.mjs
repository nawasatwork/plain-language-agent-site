// Design tokens must keep readable contrast (WCAG AA: 4.5:1 for text, 3:1 for borders and outlines).
// Lighthouse found low contrast in the chat widget on a dark page; this keeps it from coming back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../council-portal/${name}`, import.meta.url), "utf8");

const luminance = (hex) => {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const tokens = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));

test("the page's colors pass in light and dark mode", () => {
  const css = read("permit.css");
  const light = tokens(css.match(/:root\s*\{([^}]*)\}/)[1]);
  const dark = tokens(css.match(/prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/)[1]);
  for (const [name, t] of [["light", light], ["dark", dark]]) {
    assert.ok(ratio(t.text, t.bg) >= 4.5, `${name} text on background`);
    assert.ok(ratio(t.accent, t.bg) >= 4.5, `${name} accent on background`);
    assert.ok(ratio(t.line, t.bg) >= 3, `${name} borders on background`);
    for (const ground of ["surface", "tint"]) assert.ok(ratio(t.text, t[ground]) >= 4.5, `${name} text on ${ground}`);
    for (const ground of ["bg", "surface"]) assert.ok(ratio(t.muted, t[ground]) >= 4.5, `${name} muted text on ${ground}`);
    assert.ok(ratio(t.accent, t.surface) >= 4.5, `${name} accent on surface`);
    assert.ok(ratio(t["on-accent"], t.accent) >= 4.5, `${name} text on accent buttons`);
    assert.ok(ratio(t.line, t.surface) >= 3, `${name} input borders on surface`);
    assert.ok(ratio(t["on-brand"], t.brand) >= 4.5, `${name} masthead text`);
    assert.ok(ratio(t["on-signal"], t.signal) >= 4.5, `${name} text on yellow`);
    assert.ok(ratio(t.signal, t.focus) >= 3, `${name} focus ring parts differ`);
  }
});

test("the assistant widget's colors pass, including white text on its buttons", () => {
  const css = read("assistant.css");
  const t = tokens(css.match(/#agent-app\s*\{([^}]*--ns-bg[^}]*)\}/)[1]);
  assert.ok(ratio(t["ns-fg"], t["ns-bg"]) >= 4.5, "text on the widget surface");
  assert.ok(ratio(t["ns-muted"], t["ns-bg"]) >= 4.5, "muted text on the widget surface");
  assert.ok(ratio(t["ns-fg"], t["ns-msgbg"]) >= 4.5, "text on a reply bubble");
  assert.ok(ratio(t["ns-muted"], t["ns-msgbg"]) >= 4.5, "muted text on a reply bubble");
  assert.ok(ratio("#ffffff", t["ns-primary"]) >= 4.5, "white text on primary buttons");
  assert.ok(ratio("#ffffff", t["ns-accent"]) >= 4.5, "white text on the accent button");
  assert.ok(ratio(t["ns-border"], t["ns-bg"]) >= 1.2, "border is visible at all");
});

test("the widget has its own surface, so it never sits on the page's dark background", () => {
  const css = read("assistant.css");
  const blocks = [...css.matchAll(/(^|\n)#agent-app\s*\{([^}]*)\}/g)].map((m) => m[2]);
  assert.ok(blocks.some((b) => /background:\s*var\(--ns-bg\)/.test(b)), "#agent-app needs a background");
  assert.ok(blocks.some((b) => /color:\s*var\(--ns-fg\)/.test(b)), "#agent-app needs a text color");
});
