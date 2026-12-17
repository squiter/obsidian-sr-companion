import { App, PluginSettingTab, Setting } from "obsidian";
import type SRCompanionPlugin from "./main";
import type { SamplingPolicy } from "./session/sampler";
import {
  checkSRDependency,
  enableSRPlugin,
  openSRInCommunityPlugins,
} from "./sr-bridge/dependency-check";

export interface SRCompanionSettings {
  defaultSessionSize: number;
  samplingPolicy: SamplingPolicy;
  includeDecks: string;
  excludeDecks: string;
  autoStartSession: boolean;
  respectOpenInNewTab: boolean;
  showRibbonIcon: boolean;
}

export const DEFAULT_SETTINGS: SRCompanionSettings = {
  defaultSessionSize: 10,
  samplingPolicy: "due-first-random",
  includeDecks: "",
  excludeDecks: "",
  autoStartSession: true,
  respectOpenInNewTab: true,
  showRibbonIcon: true,
};

export const SAMPLING_POLICY_LABELS: Record<SamplingPolicy, string> = {
  "due-first-random": "Due first, then new (random)",
  "mixed-random": "Mixed due & new (uniform random)",
  "due-only": "Due cards only (random)",
  "new-only": "New cards only (random)",
};

export function sanitizeSessionSize(
  raw: number,
  fallback = DEFAULT_SETTINGS.defaultSessionSize
): number {
  if (!Number.isFinite(raw)) return fallback;
  const rounded = Math.floor(raw);
  if (rounded < 1) return 1;
  if (rounded > 500) return 500;
  return rounded;
}

export class SRCompanionSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: SRCompanionPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "👴🧓 Senhor SR — Spaced Repetition Companion" });
    containerEl.createEl("p", {
      cls: "setting-item-description senhor-sr-subtitle",
      text: "Respect your elders and your focus: bounded random sessions on top of Obsidian Spaced Repetition.",
    });

    this.renderDependencyBanner(containerEl);

    new Setting(containerEl)
      .setName("Default session size (cards)")
      .setDesc("How many random cards Senhor SR deals per quick session (1–500).")
      .addText((text) =>
        text
          .setPlaceholder("10")
          .setValue(String(this.plugin.settings.defaultSessionSize))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (!Number.isFinite(parsed) || parsed < 1) return;
            this.plugin.settings.defaultSessionSize = sanitizeSessionSize(parsed);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Sampling policy")
      .setDesc("How Senhor SR chooses cards when building a bounded session.")
      .addDropdown((dropdown) => {
        for (const [key, label] of Object.entries(SAMPLING_POLICY_LABELS)) {
          dropdown.addOption(key, label);
        }
        dropdown
          .setValue(this.plugin.settings.samplingPolicy)
          .onChange(async (value) => {
            this.plugin.settings.samplingPolicy = value as SamplingPolicy;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Include decks (optional)")
      .setDesc(
        "Only sample from these deck paths (one per line or comma-separated, e.g. flashcards/go). Leave empty for all decks."
      )
      .addTextArea((area) => {
        area
          .setPlaceholder("flashcards/go\nflashcards/architecture")
          .setValue(this.plugin.settings.includeDecks)
          .onChange(async (value) => {
            this.plugin.settings.includeDecks = value;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 3;
      });

    new Setting(containerEl)
      .setName("Exclude decks (optional)")
      .setDesc(
        "Never sample from these deck paths (one per line or comma-separated, e.g. flashcards/archive). Exclude overrides include."
      )
      .addTextArea((area) => {
        area
          .setPlaceholder("flashcards/archive")
          .setValue(this.plugin.settings.excludeDecks)
          .onChange(async (value) => {
            this.plugin.settings.excludeDecks = value;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 3;
      });

    new Setting(containerEl)
      .setName("Auto-start card 1 of N")
      .setDesc(
        "Skip SR's deck picker and jump straight onto the first sampled card. Turn off if you want to inspect the sampled subdecks first."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoStartSession)
          .onChange(async (value) => {
            this.plugin.settings.autoStartSession = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Respect SR's modal / tab preference")
      .setDesc(
        "Follow Spaced Repetition's own 'Open in new tab' setting. Turn off to always open in a modal."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.respectOpenInNewTab)
          .onChange(async (value) => {
            this.plugin.settings.respectOpenInNewTab = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show ribbon icon")
      .setDesc("Add a one-click Senhor SR quick-session button to the left ribbon.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRibbonIcon)
          .onChange(async (value) => {
            this.plugin.settings.showRibbonIcon = value;
            await this.plugin.saveSettings();
            this.plugin.refreshRibbonIcon();
          })
      );
  }

  private renderDependencyBanner(containerEl: HTMLElement): void {
    const status = checkSRDependency(this.app);
    const banner = containerEl.createDiv({
      cls: `senhor-sr-dep-banner senhor-sr-dep-${status.state}`,
    });
    const header = banner.createDiv({ cls: "senhor-sr-dep-header" });
    const desc = banner.createDiv({ cls: "senhor-sr-dep-desc" });

    switch (status.state) {
      case "ready": {
        header.setText(`👴 Connected to Spaced Repetition v${status.version}`);
        desc.setText(
          "Senhor SR borrows SR's native cards, scheduler, and modal — no patching, no forks, just wise bounded sessions."
        );
        break;
      }
      case "not-installed": {
        header.setText("👴 Spaced Repetition is not installed");
        desc.setText(
          "Install and enable 'obsidian-spaced-repetition' from Community Plugins so Senhor SR has decks to draw from."
        );
        const btn = banner.createEl("button", {
          cls: "senhor-sr-dep-btn mod-cta",
          text: "Open in Community Plugins",
        });
        btn.addEventListener("click", () => openSRInCommunityPlugins());
        break;
      }
      case "disabled": {
        header.setText(`🧓 Spaced Repetition v${status.version} is disabled`);
        desc.setText(
          "Enable Spaced Repetition to launch bounded random review sessions."
        );
        const btn = banner.createEl("button", {
          cls: "senhor-sr-dep-btn mod-cta",
          text: "Enable Spaced Repetition",
        });
        btn.addEventListener("click", () => {
          void enableSRPlugin(this.app).then(() => this.display());
        });
        break;
      }
      case "initializing": {
        header.setText(`👴 Spaced Repetition v${status.version} is still initializing...`);
        desc.setText("Wait a moment for your vault's flashcards to finish syncing.");
        break;
      }
      case "incompatible": {
        header.setText(`🧓 Spaced Repetition v${status.version} API mismatch`);
        desc.setText(
          `Expected runtime hook unavailable (${status.reason}). Check for a Senhor SR update.`
        );
        break;
      }
    }
  }
}
