import { Notice, Plugin } from "obsidian";
import { parseDeckFilterList, SamplingPolicy } from "./session/sampler";
import {
  DEFAULT_SETTINGS,
  sanitizeSessionSize,
  SRCompanionSettings,
  SRCompanionSettingTab,
} from "./settings";
import { SRBridgeAdapter } from "./sr-bridge/adapter";
import { checkSRDependency } from "./sr-bridge/dependency-check";
import { CustomSessionModal } from "./ui/custom-session-modal";
import { showSRDependencyNotice } from "./ui/dependency-notice";

export default class SRCompanionPlugin extends Plugin {
  settings: SRCompanionSettings = { ...DEFAULT_SETTINGS };
  bridge!: SRBridgeAdapter;
  private ribbonIconEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.bridge = new SRBridgeAdapter(this.app);

    this.addCommand({
      id: "start-random-session",
      name: "Start random review session",
      callback: () => {
        void this.launchSession();
      },
    });

    this.addCommand({
      id: "start-custom-session",
      name: "Start custom review session...",
      callback: () => {
        void this.openCustomSessionPrompt();
      },
    });

    this.addSettingTab(new SRCompanionSettingTab(this.app, this));
    this.refreshRibbonIcon();

    this.app.workspace.onLayoutReady(() => {
      const status = checkSRDependency(this.app);
      if (status.state === "not-installed" || status.state === "disabled") {
        showSRDependencyNotice(this.app, status);
      }
    });
  }

  onunload(): void {
    this.removeRibbonIcon();
  }

  refreshRibbonIcon(): void {
    this.removeRibbonIcon();
    if (!this.settings.showRibbonIcon) return;

    const size = sanitizeSessionSize(this.settings.defaultSessionSize);
    this.ribbonIconEl = this.addRibbonIcon(
      "shuffle",
      `Start ${size}-card random review`,
      () => {
        void this.launchSession();
      }
    );
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<SRCompanionSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    this.settings.defaultSessionSize = sanitizeSessionSize(
      this.settings.defaultSessionSize
    );
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.refreshRibbonIcon();
  }

  async openCustomSessionPrompt(): Promise<void> {
    const status = checkSRDependency(this.app);
    if (status.state !== "ready") {
      showSRDependencyNotice(this.app, status);
      return;
    }

    const availableDecks = await this.bridge.listAvailableDecks();

    new CustomSessionModal(
      this.app,
      {
        limit: this.settings.defaultSessionSize,
        policy: this.settings.samplingPolicy,
        decks: availableDecks,
      },
      (selection) => {
        void this.launchSession({
          limit: selection.limit,
          policy: selection.policy,
          includeDecks: selection.deckFilter
            ? [selection.deckFilter]
            : parseDeckFilterList(this.settings.includeDecks),
          excludeDecks: selection.deckFilter
            ? []
            : parseDeckFilterList(this.settings.excludeDecks),
          sessionTitle: selection.deckFilter
            ? `#${selection.deckFilter} (${selection.limit})`
            : undefined,
        });
      }
    ).open();
  }

  async launchSession(overrides?: {
    limit?: number;
    policy?: SamplingPolicy;
    includeDecks?: string[];
    excludeDecks?: string[];
    sessionTitle?: string;
  }): Promise<void> {
    const status = checkSRDependency(this.app);
    if (status.state !== "ready") {
      showSRDependencyNotice(this.app, status);
      return;
    }

    const limit = sanitizeSessionSize(
      overrides?.limit ?? this.settings.defaultSessionSize
    );
    const policy = overrides?.policy ?? this.settings.samplingPolicy;
    const includeDecks =
      overrides?.includeDecks ?? parseDeckFilterList(this.settings.includeDecks);
    const excludeDecks =
      overrides?.excludeDecks ?? parseDeckFilterList(this.settings.excludeDecks);

    const result = await this.bridge.startBoundedSession({
      limit,
      policy,
      includeDecks,
      excludeDecks,
      autoStartSession: this.settings.autoStartSession,
      respectOpenInNewTab: this.settings.respectOpenInNewTab,
      sessionTitle: overrides?.sessionTitle,
    });

    if (!result.ok) {
      new Notice(result.message);
      return;
    }

    const breakdown = formatSessionBreakdown(
      result.dueSelectedCount,
      result.newSelectedCount
    );
    new Notice(
      `Started ${result.selectedCount}-card session (${breakdown}).`
    );
  }

  private removeRibbonIcon(): void {
    if (this.ribbonIconEl) {
      this.ribbonIconEl.remove();
      this.ribbonIconEl = null;
    }
  }
}

function formatSessionBreakdown(due: number, fresh: number): string {
  const parts: string[] = [];
  if (due > 0) parts.push(`${due} due`);
  if (fresh > 0) parts.push(`${fresh} new`);
  return parts.join(", ") || "0 cards";
}
