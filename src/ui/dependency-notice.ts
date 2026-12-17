import { Notice, type App } from "obsidian";
import { enableSRPlugin, openSRInCommunityPlugins } from "../sr-bridge/dependency-check";
import type { SRDependencyStatus } from "../sr-bridge/types";

/**
 * Displays an actionable Obsidian Notice when `obsidian-spaced-repetition` is
 * missing, disabled, still starting up, or incompatible.
 */
export function showSRDependencyNotice(
  app: App,
  status: Exclude<SRDependencyStatus, { state: "ready" }>,
  durationMs = 10000
): void {
  const fragment = document.createDocumentFragment();
  const wrapper = document.createElement("div");
  wrapper.className = "senhor-sr-notice";

  const title = document.createElement("div");
  title.className = "senhor-sr-notice-title";

  const body = document.createElement("div");
  body.className = "senhor-sr-notice-body";

  wrapper.appendChild(title);
  wrapper.appendChild(body);

  switch (status.state) {
    case "not-installed": {
      title.textContent = "👴 Senhor SR needs Spaced Repetition!";
      body.textContent =
        "The required companion plugin 'obsidian-spaced-repetition' is not installed in this vault.";

      const actionBtn = document.createElement("button");
      actionBtn.className = "senhor-sr-notice-btn mod-cta";
      actionBtn.textContent = "Open in Community Plugins";
      actionBtn.addEventListener("click", () => {
        openSRInCommunityPlugins();
      });
      wrapper.appendChild(actionBtn);
      break;
    }
    case "disabled": {
      title.textContent = "🧓 Senhor SR: Spaced Repetition is disabled";
      body.textContent = `Spaced Repetition v${status.version} is installed, but currently turned off.`;

      const actionBtn = document.createElement("button");
      actionBtn.className = "senhor-sr-notice-btn mod-cta";
      actionBtn.textContent = "Enable Spaced Repetition";
      actionBtn.addEventListener("click", () => {
        void enableSRPlugin(app).then((ok) => {
          if (ok) {
            new Notice("👴 Spaced Repetition enabled! Senhor SR is ready.");
          } else {
            openSRInCommunityPlugins();
          }
        });
      });
      wrapper.appendChild(actionBtn);
      break;
    }
    case "initializing": {
      title.textContent = "👴 Hold on, young padawan...";
      body.textContent = `Spaced Repetition v${status.version} is still syncing your flashcards. Try again in a moment.`;
      break;
    }
    case "incompatible": {
      title.textContent = "🧓 Senhor SR: Upstream SR API changed";
      body.textContent = `Detected Spaced Repetition v${status.version}, but an expected runtime hook is unavailable (${status.reason}). Check for a Senhor SR update.`;
      break;
    }
  }

  fragment.appendChild(wrapper);
  new Notice(fragment, durationMs);
}
