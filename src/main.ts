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
import { SRReviewHook } from "./sr-bridge/review-hook";
import { getOrCreateDeviceId } from "./telemetry/device-id";
import { ObsidianDataAdapterLogBackend } from "./telemetry/obsidian-log-adapter";
import { ReviewLogStore } from "./telemetry/review-log-store";
import { CustomSessionModal } from "./ui/custom-session-modal";
import { showSRDependencyNotice } from "./ui/dependency-notice";
import {
  SR_COMPANION_STATS_VIEW,
  SRStatisticsView,
} from "./ui/statistics-view";

export default class SRCompanionPlugin extends Plugin {
  settings: SRCompanionSettings = { ...DEFAULT_SETTINGS };
  bridge!: SRBridgeAdapter;
  reviewLog!: ReviewLogStore;
  private reviewHook: SRReviewHook | null = null;
  private ribbonIconEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.bridge = new SRBridgeAdapter(this.app);
    this.rebuildReviewLogStore();

    this.reviewHook = new SRReviewHook({
      isEnabled: () => this.settings.enableTelemetry,
      getIdleCapMs: () => this.settings.idleCapSeconds * 1000,
      onEntry: async (entry) => {
        await this.reviewLog.append(entry);
        this.refreshOpenStatisticsViews();
      },
    });

    this.registerView(
      SR_COMPANION_STATS_VIEW,
      (leaf) => new SRStatisticsView(leaf, this)
    );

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

    this.addCommand({
      id: "open-statistics",
      name: "Open statistics",
      callback: () => {
        void this.openStatisticsView();
      },
    });

    this.addSettingTab(new SRCompanionSettingTab(this.app, this));
    this.refreshRibbonIcon();

    this.app.workspace.onLayoutReady(() => {
      const status = checkSRDependency(this.app);
      if (status.state === "ready") {
        this.reviewHook?.attach(status.plugin);
      } else if (status.state === "not-installed" || status.state === "disabled") {
        showSRDependencyNotice(this.app, status);
      }
    });
  }

  onunload(): void {
    this.reviewHook?.detach();
    this.reviewHook = null;
    this.removeRibbonIcon();
    this.app.workspace.detachLeavesOfType(SR_COMPANION_STATS_VIEW);
  }

  rebuildReviewLogStore(): void {
    const adapter = new ObsidianDataAdapterLogBackend(this.app.vault);
    const deviceId = getOrCreateDeviceId(this.app);
    const customFolder = this.settings.customReviewLogFolder.trim().replace(/^\/+|\/+$/g, "");
    const folder =
      customFolder.length > 0
        ? customFolder
        : `${this.app.vault.configDir}/plugins/${this.manifest.id}/review-logs`;
    this.reviewLog = new ReviewLogStore(adapter, folder, deviceId);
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

  async openStatisticsView(): Promise<void> {
    this.ensureReviewHookAttached();
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(SR_COMPANION_STATS_VIEW);
    let leaf = existing[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: SR_COMPANION_STATS_VIEW, active: true });
    } else if (leaf.view instanceof SRStatisticsView) {
      await leaf.view.refresh(false);
    }

    await workspace.revealLeaf(leaf);
  }

  async openCustomSessionPrompt(): Promise<void> {
    const status = checkSRDependency(this.app);
    if (status.state !== "ready") {
      showSRDependencyNotice(this.app, status);
      return;
    }

    this.reviewHook?.attach(status.plugin);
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

    this.reviewHook?.attach(status.plugin);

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
    new Notice(`Started ${result.selectedCount}-card session (${breakdown}).`);
  }

  private ensureReviewHookAttached(): void {
    const status = checkSRDependency(this.app);
    if (status.state === "ready") {
      this.reviewHook?.attach(status.plugin);
    }
  }

  private refreshOpenStatisticsViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(SR_COMPANION_STATS_VIEW)) {
      if (leaf.view instanceof SRStatisticsView) {
        void leaf.view.refresh(false);
      }
    }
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
