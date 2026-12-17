import { addIcon, Notice, Plugin } from "obsidian";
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

const SENHOR_SR_ICON_ID = "senhor-sr-mustache";

/**
 * Minimal Lucide-style SVG icon: glasses + distinguished mustache
 * for Senhor SR (👴🧓). Uses currentColor so it matches any Obsidian theme.
 */
const SENHOR_SR_ICON_SVG = `
<svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
  <circle cx="30" cy="40" r="16" />
  <circle cx="70" cy="40" r="16" />
  <path d="M46 40 C48 37, 52 37, 54 40" />
  <path d="M14 38 L8 34" />
  <path d="M86 38 L92 34" />
  <path d="M50 64 C44 56, 30 58, 22 68 C29 73, 41 72, 50 66 C59 72, 71 73, 78 68 C70 58, 56 56, 50 64 Z" fill="currentColor" stroke="none" />
  <path d="M22 22 C36 12, 64 12, 78 22" />
</svg>
`;

export default class SRCompanionPlugin extends Plugin {
  settings: SRCompanionSettings = { ...DEFAULT_SETTINGS };
  bridge!: SRBridgeAdapter;
  private ribbonIconEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.bridge = new SRBridgeAdapter(this.app);

    addIcon(SENHOR_SR_ICON_ID, SENHOR_SR_ICON_SVG);

    this.addCommand({
      id: "start-random-session",
      name: "👴 Start random session (default size)",
      callback: () => {
        void this.launchSession();
      },
    });

    this.addCommand({
      id: "start-custom-session",
      name: "🧓 Start custom random session...",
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
      SENHOR_SR_ICON_ID,
      `👴 Senhor SR: Start ${size}-card random session`,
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
            ? `👴 #${selection.deckFilter} (${selection.limit})`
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
    const elders = result.selectedCount >= 15 ? "👴🧓" : "👴";
    new Notice(
      `${elders} Senhor SR dealt ${result.selectedCount} random ${result.selectedCount === 1 ? "card" : "cards"} (${breakdown}).`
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
