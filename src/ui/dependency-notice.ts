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
  wrapper.className = "sr-companion-notice";

  const title = document.createElement("div");
  title.className = "sr-companion-notice-title";

  const body = document.createElement("div");
  body.className = "sr-companion-notice-body";

  wrapper.appendChild(title);
  wrapper.appendChild(body);

  switch (status.state) {
    case "not-installed": {
      title.textContent = "👴 SR Companion requires Spaced Repetition";
      body.textContent =
        "The 'obsidian-spaced-repetition' plugin is not installed in this vault.";

      const actionBtn = document.createElement("button");
      actionBtn.className = "sr-companion-notice-btn mod-cta";
      actionBtn.textContent = "Open in Community Plugins";
      actionBtn.addEventListener("click", () => {
        openSRInCommunityPlugins();
      });
      wrapper.appendChild(actionBtn);
      break;
    }
    case "disabled": {
      title.textContent = "🧓 Spaced Repetition is disabled";
      body.textContent = `Spaced Repetition v${status.version} is installed, but currently turned off.`;

      const actionBtn = document.createElement("button");
      actionBtn.className = "sr-companion-notice-btn mod-cta";
      actionBtn.textContent = "Enable Spaced Repetition";
      actionBtn.addEventListener("click", () => {
        void enableSRPlugin(app).then((ok) => {
          if (ok) {
            new Notice("Spaced Repetition enabled. SR Companion is ready.");
          } else {
            openSRInCommunityPlugins();
          }
        });
      });
      wrapper.appendChild(actionBtn);
      break;
    }
    case "initializing": {
      title.textContent = "Spaced Repetition is still syncing";
      body.textContent = `Spaced Repetition v${status.version} is still initializing your flashcards. Try again in a moment.`;
      break;
    }
    case "incompatible": {
      title.textContent = "SR Companion: Upstream SR API changed";
      body.textContent = `Detected Spaced Repetition v${status.version}, but an expected runtime hook is unavailable (${status.reason}). Check for an update.`;
      break;
    }
  }

  fragment.appendChild(wrapper);
  new Notice(fragment, durationMs);
}
