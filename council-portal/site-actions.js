// Registers the page's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// The model asks; the page decides. Every call goes through ui-patch.js, which checks the
// patch before it touches the page and keeps an undo stack. This module imports ui-patch.js
// by the same URL site.js uses, so both share one page state.
import { OPS, applyPatch, describePage, listRegions } from "./ui-patch.js";

class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.applyPatchAction());
  }

  /** Describe the read action that returns the page's regions and their current text. */
  static readStateAction() {
    return {
      name: "get_page_state",
      description: "Read the page's regions: each region's name, which changes it allows, and the current text of text regions. Call it before rewriting a region, and use its exact text. It never includes what the visitor typed in the form.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.readState,
    };
  }

  static readState() {
    return describePage(document);
  }

  /** Describe the write that applies one reversible change to the page. */
  static applyPatchAction() {
    return {
      name: "apply_patch",
      description: "Apply ONE reversible change to the page, or undo the last one. Call it only when the visitor asks for the page to be easier to follow. The page checks every change and refuses a bad one, returning the reason. replace_text and define_term need a region that allows them (see website_get_page_state).",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["op", "reason"],
        properties: {
          op: {
            type: "string",
            enum: OPS,
            description: "replace_text: rewrite a text region in plain words. define_term: add a short plain-language definition of a term that appears in the region. set_step_view: show the whole form one step at a time (call it once, with no region). highlight_next: label a region as the next thing to do. undo: undo the last change. undo_all: undo every change on the page. redo: bring back the change that was just undone.",
          },
          region: { type: "string", enum: listRegions(document), description: "Region name from website_get_page_state." },
          text: { type: "string", maxLength: 2000, description: "replace_text only. Plain text, no HTML. Keep every number exactly as in the original and every phrase in the region's must_keep list. Add no words like usually, often or typically. Do not repeat the section heading: the page keeps it. Separate paragraphs with a blank line. For a list, put each item on its own line starting with "- "." },
          term: { type: "string", maxLength: 60, description: "define_term only. A term that appears in the region's text." },
          definition: { type: "string", maxLength: 300, description: "define_term only. Plain words. Add no numbers that are not in the region." },
          mode: { type: "string", enum: ["one_at_a_time"], description: "set_step_view only." },
          label: { type: "string", maxLength: 80, description: "highlight_next only. For example: Do this next." },
          reason: { type: "string", maxLength: 200, description: "One short sentence the visitor reads: why this change helps them." },
        },
      },
      execute: SiteActions.applyPatch,
    };
  }

  /**
   * Apply the patch through the page's validator.
   *
   * :param args: The arguments the runtime already checked against the schema.
   * :return: {ok: true, receipt}, or {ok: false, reason} with nothing changed.
   */
  static applyPatch(args) {
    const result = applyPatch(args, document);
    return result.ok ? result : { ok: false, reason: result.errors.join("; ") };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
