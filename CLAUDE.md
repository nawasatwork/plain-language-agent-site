# plain-language-agent-site

Hackathon entry for the Open Agentic Web Challenge (Devpost, deadline 2027-01-11 16:00 UTC; I plan to submit by Jan 9). Solo builder: Nawas.
Spec: Minimum Viable Specification Profile 0.3 (cognizant-ai-labs/agentic-web). Judged on: technical implementation, design, potential impact, quality of the idea.

## The idea
A fictional council permit-renewal page (council-portal/) with an in-browser agent that reduces cognitive load: rewrites jargon into plain words, defines terms, shows the form one step at a time. It never touches ARIA or markup semantics (that is what accessibility "overlays" do wrong). Every change is validated by code, reversible and visible.

## Layout
- council-portal/index.html, permit.css, assistant.css: the page and styling
- council-portal/ui-patch.js: patch validator + engine (ops: replace_text, define_term, set_step_view, highlight_next, undo, undo_all, redo), changes bar, page_summary
- council-portal/site-actions.js: registers get_page_state (read) and apply_patch (write) with the runtime
- council-portal/observer.js: counts struggle signals (dwell, re-reads, corrections) and OFFERS help in a fixed toast; never changes the page without a yes
- council-portal/plain_page.hocon -> plain_page.network.json (build: `cd council-portal && node ../tools/build_network.mjs plain_page.hocon --manifest agent-manifest.json`)
- council-portal/runtime/: copied Apache-2.0 reference runtime, do not edit
- tools/: serve_site.mjs, build_network.mjs (from agentic-web). templates/ is needed by build_network.
- tests/: node --test. Run `npm test` (Node >= 22.22.2). Keep it green.

## Commands
- `npm test`, `npm run serve` (http://127.0.0.1:8080/)

## Hard rules
- The model proposes, code decides: all page changes go through validatePatch. Text is inserted with textContent only, never innerHTML.
- Numbers in a rewrite must match the original; data-keep phrases must survive; no added qualifiers (usually, often...). Tests cover this.
- Action schemas must stay in the runtime's JSON-Schema subset: no anyOf/oneOf, additionalProperties false, avoid minLength.
- Model: alibaba/qwen-3.5-35b-a3b via Otari (qwen3.8-flash gives 502 "All upstream providers failed"). Model IDs use vendor/model.
- NEVER commit API keys. Keys live only in the browser's AI settings.
- Contrast: WCAG AA in light AND dark (tests/contrast.test.mjs). Lighthouse a11y was 96 before the widget got its own surface.
- Be economical with usage: small diffs, no whole-file dumps, run only the relevant tests while iterating.

## Status (2026-12-03)
Done: patch engine, undo/redo/undo_all, changes bar, observer toast, contrast fix, tests (48 passing).
Next, in order:
1. Visual redesign (plan below). The sandbox copy was lost, so redo it in this repo.
2. Deploy to GitHub Pages and check CORS headers on agent-manifest.json and the network JSON.
3. Split into two agents (spec check 1): front agent + plain_writer that has no tools.
4. Readability metrics (grade level, words per sentence, fields per screen) computed in code.
5. Second origin hosting a peer network, loaded after consent; spec section 6 checks as tests.
6. Replay mode (no key) for judges and the video. Feature freeze Jan 4.
Also needed for submission: Otari friction note (the 502 with no provider reason), video under 2 min with me speaking, screenshots.

## Design plan (not yet built)
- Fonts, self-hosted woff2 in council-portal/fonts (SIL OFL, ship licence files): Bitter (headings), Atkinson Hyperlegible (body). Get them from npm: @fontsource-variable/bitter, @fontsource/atkinson-hyperlegible.
- Light: text #13272b, bg #f4f6f3, surface #fff, muted #46585c, accent/brand #0d5a47, line #627376, signal yellow #ffd23f (dark text on it), tint #fff3c4.
- Dark: text #e8f0ee, bg #0e1a1d, surface #15272b, muted #a9bcbf, accent #6dd3b1, line #8aa0a4, tint #3b3411. All pairs were checked to pass AA.
- Layout: green council masthead, hero with the H1 and a CSS-drawn parking permit (yellow, "P" sign), sections as open text with a left rule (no card grid), the form as one white sheet with a green top bar. Yellow is used only for the permit and for anything the assistant changed ([data-adapted] tint + short flash, respect prefers-reduced-motion).
- Visible keyboard focus: dark outline plus yellow halo. 18px base, lines under 66ch.
- Keep assistant.css variables in sync (--ns-primary #0d5a47, etc.) and the widget on its own light surface.
