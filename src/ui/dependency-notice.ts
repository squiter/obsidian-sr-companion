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
  const fragment = createFragment();
  const wrapper = fragment.createDiv({ cls: "sr-companion-notice" });
  const title = wrapper.createDiv({ cls: "sr-companion-notice-title" });
  const body = wrapper.createDiv({ cls: "sr-companion-notice-body" });

  switch (status.state) {
    case "not-installed": {
      title.setText("👴 SR Companion requires Spaced Repetition");
      body.setText(
        "The 'obsidian-spaced-repetition' plugin is not installed in this vault."
      );

      const actionBtn = wrapper.createEl("button", {
        cls: "sr-companion-notice-btn mod-cta",
        text: "Open in Community Plugins",
      });
      actionBtn.addEventListener("click", () => {
        openSRInCommunityPlugins();
      });
      break;
    }
    case "disabled": {
      title.setText("🧓 Spaced Repetition is disabled");
      body.setText(
        `Spaced Repetition v${status.version} is installed, but currently turned off.`
      );

      const actionBtn = wrapper.createEl("button", {
        cls: "sr-companion-notice-btn mod-cta",
        text: "Enable Spaced Repetition",
      });
      actionBtn.addEventListener("click", () => {
        void enableSRPlugin(app).then((ok) => {
          if (ok) {
            new Notice("Spaced Repetition enabled. SR Companion is ready.");
          } else {
            openSRInCommunityPlugins();
          }
        });
      });
      break;
    }
    case "initializing": {
      title.setText("Spaced Repetition is still syncing");
      body.setText(
        `Spaced Repetition v${status.version} is still initializing your flashcards. Try again in a moment.`
      );
      break;
    }
    case "incompatible": {
      title.setText("SR Companion: Upstream SR API changed");
      body.setText(
        `Detected Spaced Repetition v${status.version}, but an expected runtime hook is unavailable (${status.reason}). Check for an update.`
      );
      break;
    }
  }

  new Notice(fragment, durationMs);
}
