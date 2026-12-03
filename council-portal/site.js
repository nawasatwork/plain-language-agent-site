// Mounts the assistant inside the page. index.html loads this file with
//   <script type="module" src="site.js"></script>
// Our actions are reversible, so the visitor never needs a confirmation dialog: every
// change can be undone, and every change is announced to screen readers (ui-patch.js).
import { ChatFollow } from "./chat-follow.js";
import { applyPatch, validatePatch, listRegions, getLog } from "./ui-patch.js";
import { attachObserver, askAssistant } from "./observer.js";

export class AssistantMount {
  static GREETING = "I can make this page easier to follow. Tell me what is confusing. For example: \"Rewrite the fees in plain words\" or \"Show the form one step at a time.\" Every change can be undone, and the original wording is the official text.";

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      ChatFollow.start(document.querySelector("#agent-app"));
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
        // Offers help when the visitor seems stuck. It never changes the page without a yes.
        window.uiObserver = attachObserver(document, { ask: (text) => askAssistant(document, text) });
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /** Replace the runtime's general first chat message with GREETING. */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.GREETING;
  }
}

// For testing from the browser console while we build.
window.uiPatch = { apply: (p) => applyPatch(p), validate: (p) => validatePatch(p), regions: () => listRegions(), log: () => getLog() };

// Boot only in a browser. Node tests may import this file.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
