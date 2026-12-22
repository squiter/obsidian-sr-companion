import {
  App,
  PluginSettingTab,
  Setting,
  type SettingDefinitionItem,
} from "obsidian";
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
  enableTelemetry: boolean;
  customReviewLogFolder: string;
  idleCapSeconds: number;
  masteredIntervalDays: number;
}

export const DEFAULT_SETTINGS: SRCompanionSettings = {
  defaultSessionSize: 10,
  samplingPolicy: "due-first-random",
  includeDecks: "",
  excludeDecks: "",
  autoStartSession: true,
  respectOpenInNewTab: true,
  showRibbonIcon: true,
  enableTelemetry: true,
  customReviewLogFolder: "",
  idleCapSeconds: 120,
  masteredIntervalDays: 21,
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

  /**
   * Declarative settings (Obsidian 1.13.0+): Obsidian renders the tab,
   * indexes it for settings search, and persists control changes through
   * setControlValue below. On older versions this method is never called
   * and display() renders the same settings imperatively — keep both in
   * sync when adding or changing a setting.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const defaultLogPath = `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}/review-logs`;
    return [
      {
        type: "group",
        heading: "Review sessions",
        items: [
          {
            name: "Spaced Repetition dependency",
            desc: "👴 Bounded random sessions for Spaced Repetition — respecting your memory and your attention span.",
            searchable: false,
            render: (setting) => {
              setting.settingEl.empty();
              this.renderDependencyBanner(setting.settingEl);
            },
          },
          {
            name: "Default session size (cards)",
            desc: "Number of random cards included in a quick review session (1–500).",
            control: {
              type: "number",
              key: "defaultSessionSize",
              placeholder: "10",
              min: 1,
              max: 500,
              step: 1,
              validate: (value) =>
                Number.isInteger(value) && value >= 1 && value <= 500
                  ? undefined
                  : "Enter a whole number between 1 and 500.",
            },
          },
          {
            name: "Sampling policy",
            desc: "How cards are selected when building a bounded review session.",
            control: {
              type: "dropdown",
              key: "samplingPolicy",
              options: SAMPLING_POLICY_LABELS,
            },
          },
          {
            name: "Include decks (optional)",
            desc: "Only sample from these deck paths (one per line or comma-separated, e.g. flashcards/go). Leave empty for all decks.",
            control: {
              type: "textarea",
              key: "includeDecks",
              placeholder: "flashcards/go\nflashcards/architecture",
              rows: 3,
            },
          },
          {
            name: "Exclude decks (optional)",
            desc: "Never sample from these deck paths (one per line or comma-separated, e.g. flashcards/archive). Exclude overrides include.",
            control: {
              type: "textarea",
              key: "excludeDecks",
              placeholder: "flashcards/archive",
              rows: 3,
            },
          },
          {
            name: "Auto-start card 1 of N",
            desc: "Skip SR's deck picker and jump straight onto the first sampled card. Turn off to inspect sampled subdecks first.",
            control: { type: "toggle", key: "autoStartSession" },
          },
          {
            name: "Respect SR's modal / tab preference",
            desc: "Follow Spaced Repetition's own 'Open in new tab' setting. Turn off to always open in a modal.",
            control: { type: "toggle", key: "respectOpenInNewTab" },
          },
          {
            name: "Show ribbon icon",
            desc: "Add a one-click random review button to the left ribbon.",
            control: { type: "toggle", key: "showRibbonIcon" },
          },
        ],
      },
      {
        type: "group",
        heading: "Statistics & review log",
        items: [
          {
            name: "Record review history",
            desc: "Log every Spaced Repetition review (native and companion) into conflict-free per-device JSONL files to power the Statistics dashboard.",
            control: { type: "toggle", key: "enableTelemetry" },
          },
          {
            name: "Per-card idle timer cap (seconds)",
            desc: "Maximum time credited to a single card so stepping away does not inflate study time (default 120s).",
            control: {
              type: "number",
              key: "idleCapSeconds",
              placeholder: "120",
              min: 10,
              max: 3600,
              step: 1,
              validate: (value) =>
                Number.isInteger(value) && value >= 10 && value <= 3600
                  ? undefined
                  : "Enter a whole number between 10 and 3600.",
            },
          },
          {
            name: "Mastered interval threshold (days)",
            desc: "Cards with an interval at or above this many days count as mastered in the Statistics dashboard (default 21).",
            control: {
              type: "number",
              key: "masteredIntervalDays",
              placeholder: "21",
              min: 1,
              max: 3650,
              step: 1,
              validate: (value) =>
                Number.isInteger(value) && value >= 1 && value <= 3650
                  ? undefined
                  : "Enter a whole number between 1 and 3650.",
            },
          },
          {
            name: "Custom review log folder (optional)",
            desc: `Leave empty to store logs privately inside plugin storage (${defaultLogPath}) with zero vault clutter.`,
            control: {
              type: "text",
              key: "customReviewLogFolder",
              placeholder: "Leave empty for hidden plugin storage",
            },
          },
          {
            name: "Statistics dashboard",
            desc: "Open your review activity, retention, streak, and deck mastery dashboard.",
            render: (setting) => {
              setting.addButton((btn) =>
                btn.setButtonText("Open statistics").onClick(() => {
                  void this.plugin.openStatisticsView();
                })
              );
            },
          },
        ],
      },
    ];
  }

  /**
   * Persists declarative control changes, applying the same sanitizing and
   * side effects as the imperative display() handlers.
   */
  async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings;
    switch (key) {
      case "defaultSessionSize":
        settings.defaultSessionSize = sanitizeSessionSize(value as number);
        break;
      case "idleCapSeconds":
        settings.idleCapSeconds = Math.min(
          3600,
          Math.max(10, Math.floor(value as number))
        );
        break;
      case "masteredIntervalDays":
        settings.masteredIntervalDays = Math.min(
          3650,
          Math.max(1, Math.floor(value as number))
        );
        break;
      case "customReviewLogFolder":
        settings.customReviewLogFolder = (value as string).trim();
        await this.plugin.saveSettings();
        this.plugin.rebuildReviewLogStore();
        return;
      default:
        (settings as unknown as Record<string, unknown>)[key] = value;
        break;
    }
    await this.plugin.saveSettings();
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Review sessions")
      .setDesc(
        "👴 Bounded random sessions for Spaced Repetition — respecting your memory and your attention span."
      )
      .setHeading();

    this.renderDependencyBanner(containerEl);

    new Setting(containerEl)
      .setName("Default session size (cards)")
      .setDesc("Number of random cards included in a quick review session (1–500).")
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
      .setDesc("How cards are selected when building a bounded review session.")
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
        "Skip SR's deck picker and jump straight onto the first sampled card. Turn off to inspect sampled subdecks first."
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
      .setDesc("Add a one-click random review button to the left ribbon.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRibbonIcon)
          .onChange(async (value) => {
            this.plugin.settings.showRibbonIcon = value;
            await this.plugin.saveSettings();
            this.plugin.refreshRibbonIcon();
          })
      );

    new Setting(containerEl)
      .setName("Statistics & review log")
      .setHeading();

    new Setting(containerEl)
      .setName("Record review history")
      .setDesc(
        "Log every Spaced Repetition review (native and companion) into conflict-free per-device JSONL files to power the Statistics dashboard."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableTelemetry)
          .onChange(async (value) => {
            this.plugin.settings.enableTelemetry = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Per-card idle timer cap (seconds)")
      .setDesc(
        "Maximum time credited to a single card so stepping away does not inflate study time (default 120s)."
      )
      .addText((text) =>
        text
          .setPlaceholder("120")
          .setValue(String(this.plugin.settings.idleCapSeconds))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (!Number.isFinite(parsed) || parsed < 10) return;
            this.plugin.settings.idleCapSeconds = Math.min(3600, Math.floor(parsed));
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Mastered interval threshold (days)")
      .setDesc(
        "Cards with an interval at or above this many days count as mastered in the Statistics dashboard (default 21)."
      )
      .addText((text) =>
        text
          .setPlaceholder("21")
          .setValue(String(this.plugin.settings.masteredIntervalDays))
          .onChange(async (value) => {
            const parsed = Number(value);
            if (!Number.isFinite(parsed) || parsed < 1) return;
            this.plugin.settings.masteredIntervalDays = Math.min(3650, Math.floor(parsed));
            await this.plugin.saveSettings();
          })
      );

    const defaultLogPath = `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}/review-logs`;
    new Setting(containerEl)
      .setName("Custom review log folder (optional)")
      .setDesc(
        `Leave empty to store logs privately inside plugin storage (${defaultLogPath}) with zero vault clutter.`
      )
      .addText((text) =>
        text
          .setPlaceholder("Leave empty for hidden plugin storage")
          .setValue(this.plugin.settings.customReviewLogFolder)
          .onChange(async (value) => {
            this.plugin.settings.customReviewLogFolder = value.trim();
            await this.plugin.saveSettings();
            this.plugin.rebuildReviewLogStore();
          })
      );

    new Setting(containerEl)
      .setName("Statistics dashboard")
      .setDesc("Open your review activity, retention, streak, and deck mastery dashboard.")
      .addButton((btn) =>
        btn.setButtonText("Open statistics").onClick(() => {
          void this.plugin.openStatisticsView();
        })
      );
  }

  private renderDependencyBanner(containerEl: HTMLElement): void {
    const status = checkSRDependency(this.app);
    const banner = containerEl.createDiv({
      cls: `sr-companion-dep-banner sr-companion-dep-${status.state}`,
    });
    const header = banner.createDiv({ cls: "sr-companion-dep-header" });
    const desc = banner.createDiv({ cls: "sr-companion-dep-desc" });

    switch (status.state) {
      case "ready": {
        header.setText(`Connected to Spaced Repetition v${status.version}`);
        desc.setText(
          "Uses Spaced Repetition's native cards, scheduler, and review modal without patching or modifying its files."
        );
        break;
      }
      case "not-installed": {
        header.setText("👴 Spaced Repetition is not installed");
        desc.setText(
          "Install and enable 'obsidian-spaced-repetition' from Community Plugins so SR Companion has decks to draw from."
        );
        const btn = banner.createEl("button", {
          cls: "sr-companion-dep-btn mod-cta",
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
          cls: "sr-companion-dep-btn mod-cta",
          text: "Enable Spaced Repetition",
        });
        btn.addEventListener("click", () => {
          void enableSRPlugin(this.app).then(() => this.display());
        });
        break;
      }
      case "initializing": {
        header.setText(`Spaced Repetition v${status.version} is initializing...`);
        desc.setText("Wait a moment for your vault's flashcards to finish syncing.");
        break;
      }
      case "incompatible": {
        header.setText(`Spaced Repetition v${status.version} API mismatch`);
        desc.setText(
          `Expected runtime hook unavailable (${status.reason}). Check for an SR Companion update.`
        );
        break;
      }
    }
  }
}
