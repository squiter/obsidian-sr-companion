import { App, Platform } from "obsidian";
import { listActiveDeckPaths, sampleCardsFromDeckTree } from "../session/sampler";
import { BoundedReviewQueueLoader } from "./bounded-queue-loader";
import {
  BoundedSessionRequest,
  BoundedSessionResult,
  SR_PLUGIN_ID,
  SR_REVIEW_MODE,
  SRInternalReviewQueueLoader,
  SRPluginInstance,
  SRReviewQueueLoader,
} from "./types";

interface ObsidianAppWithPlugins extends App {
  plugins?: {
    plugins?: Record<string, unknown>;
    enabledPlugins?: Set<string>;
  };
}

/**
 * Isolated runtime adapter for `obsidian-spaced-repetition`.
 * Every touchpoint with SR's private runtime internals is validated here so upstream
 * changes fail gracefully with a clear message instead of throwing unhandled errors.
 */
export class SRBridgeAdapter {
  private cachedTemplateLoader: SRInternalReviewQueueLoader | null = null;

  constructor(private readonly app: App) {}

  getSRPlugin(): SRPluginInstance | null {
    const appWithPlugins = this.app as ObsidianAppWithPlugins;
    const raw = appWithPlugins.plugins?.plugins?.[SR_PLUGIN_ID];
    if (!raw || typeof raw !== "object") {
      return null;
    }
    return raw as SRPluginInstance;
  }

  getSRVersion(): string | null {
    return this.getSRPlugin()?.manifest?.version ?? null;
  }

  /**
   * Lists non-empty deck paths currently in SR's remaining deck tree (after syncing if needed).
   * Used to populate the deck selector in the custom session modal.
   */
  async listAvailableDecks(): Promise<string[]> {
    const sr = this.getSRPlugin();
    if (!sr || !sr.isDataManagerLoaded() || !sr.dataManager.osrCore) {
      return [];
    }
    if (!sr.dataManager.syncLock) {
      await sr.dataManager.sync();
    }
    const remaining = sr.dataManager.osrCore.remainingDeckTree;
    if (!remaining) return [];
    return listActiveDeckPaths(remaining);
  }

  /**
   * Syncs SR, samples up to `request.limit` cards, and launches SR's native review modal
   * or tab view backed by a `BoundedReviewQueueLoader`.
   */
  async startBoundedSession(
    request: BoundedSessionRequest
  ): Promise<BoundedSessionResult> {
    const sr = this.getSRPlugin();
    if (!sr) {
      return {
        ok: false,
        reason: "sr-missing",
        message:
          "Spaced Repetition plugin not found. Install and enable obsidian-spaced-repetition first.",
      };
    }

    if (typeof sr.isDataManagerLoaded !== "function" || !sr.isDataManagerLoaded()) {
      return {
        ok: false,
        reason: "sr-not-ready",
        message:
          "Spaced Repetition is still initializing. Try again in a moment.",
      };
    }

    if (sr.dataManager.syncLock) {
      return {
        ok: false,
        reason: "sr-syncing",
        message:
          "Spaced Repetition is currently syncing your vault. Try again once sync finishes.",
      };
    }

    if (
      !sr.uiManager ||
      typeof sr.uiManager.openFlashcardModal !== "function" ||
      typeof sr.uiManager.openDeckContainer !== "function" ||
      !sr.uiManager.tabViewManager ||
      typeof sr.uiManager.tabViewManager.openSRTabView !== "function"
    ) {
      return {
        ok: false,
        reason: "sr-incompatible",
        message:
          "SR Companion could not connect to this version of Spaced Repetition's UI manager. Please check for a plugin update.",
      };
    }

    await sr.dataManager.sync();

    const remainingDeckTree = sr.dataManager.osrCore?.remainingDeckTree;
    if (
      !remainingDeckTree ||
      typeof remainingDeckTree.copyWithRepItemFilter !== "function"
    ) {
      return {
        ok: false,
        reason: "sr-incompatible",
        message:
          "Spaced Repetition's deck tree shape changed in this version — SR Companion cannot safely slice it.",
      };
    }

    const sample = sampleCardsFromDeckTree(remainingDeckTree, {
      limit: request.limit,
      policy: request.policy,
      includeDecks: request.includeDecks,
      excludeDecks: request.excludeDecks,
    });

    if (sample.selectedCards.length === 0) {
      return {
        ok: false,
        reason: "no-cards",
        message: buildNoCardsMessage(request, sample.availableDueCount, sample.availableNewCount),
        availableDueCount: sample.availableDueCount,
        availableNewCount: sample.availableNewCount,
      };
    }

    const templateLoader = await this.captureInternalReviewQueueLoader(sr);
    if (!templateLoader) {
      return {
        ok: false,
        reason: "sr-incompatible",
        message:
          "SR Companion could not access Spaced Repetition's queue loader. Upstream internals may have changed.",
      };
    }

    const sessionTitle =
      request.sessionTitle ??
      `Random session (${sample.selectedCards.length})`;

    const boundedLoader = new BoundedReviewQueueLoader(
      sr,
      templateLoader,
      { ...request, sessionTitle },
      sample
    );

    const openedInTab = this.shouldOpenInTab(sr, request.respectOpenInNewTab);
    if (openedInTab) {
      // Ensure any previously opened SR tab view doesn't hold onto an old full-vault loader.
      sr.uiManager.tabViewManager.closeAllTabViews();
      await sr.uiManager.tabViewManager.openSRTabView(boundedLoader);
    } else {
      sr.uiManager.openFlashcardModal(boundedLoader);
    }

    sr.uiManager.focusObsidianWindow?.();

    return {
      ok: true,
      selectedCount: sample.selectedCards.length,
      dueSelectedCount: sample.dueSelectedCount,
      newSelectedCount: sample.newSelectedCount,
      availableDueCount: sample.availableDueCount,
      availableNewCount: sample.availableNewCount,
      openedInTab,
      sample,
    };
  }

  /**
   * Captures an instance of SR's private `ReviewQueueLoader` once without opening any UI.
   *
   * Because SR bundles `ReviewQueueLoader` in an unexported module closure, we temporarily
   * intercept `uiManager.openFlashcardModal` and `tabViewManager.openSRTabView` for the
   * duration of a single `openDeckContainer` call, capture the constructed loader, and
   * unconditionally restore all methods in `finally` — including `sync` (no-op for that call
   * since we already synced milliseconds earlier).
   */
  private async captureInternalReviewQueueLoader(
    sr: SRPluginInstance
  ): Promise<SRInternalReviewQueueLoader | null> {
    if (this.cachedTemplateLoader) {
      return this.cachedTemplateLoader;
    }

    const uiManager = sr.uiManager;
    const tabViewManager = uiManager.tabViewManager;
    const dataManager = sr.dataManager;

    const origOpenModal = uiManager.openFlashcardModal.bind(uiManager);
    const origOpenTab = tabViewManager.openSRTabView.bind(tabViewManager);
    const origSync = dataManager.sync.bind(dataManager);
    const origFocus = uiManager.focusObsidianWindow?.bind(uiManager);

    const restoreOpenModal = Object.getOwnPropertyDescriptor(uiManager, "openFlashcardModal");
    const restoreOpenTab = Object.getOwnPropertyDescriptor(tabViewManager, "openSRTabView");
    const restoreSync = Object.getOwnPropertyDescriptor(dataManager, "sync");
    const restoreFocus = Object.getOwnPropertyDescriptor(uiManager, "focusObsidianWindow");

    let captured: SRReviewQueueLoader | null = null;

    uiManager.openFlashcardModal = (loader: SRReviewQueueLoader) => {
      captured = loader;
    };
    tabViewManager.openSRTabView = (loader: SRReviewQueueLoader) => {
      captured = loader;
      return Promise.resolve();
    };
    dataManager.sync = () => Promise.resolve();
    if (origFocus) {
      uiManager.focusObsidianWindow = () => {};
    }

    try {
      await uiManager.openDeckContainer(SR_REVIEW_MODE.Review);
    } catch {
      return null;
    } finally {
      restoreOrAssign(uiManager, "openFlashcardModal", restoreOpenModal, origOpenModal);
      restoreOrAssign(tabViewManager, "openSRTabView", restoreOpenTab, origOpenTab);
      restoreOrAssign(dataManager, "sync", restoreSync, origSync);
      if (origFocus) {
        restoreOrAssign(uiManager, "focusObsidianWindow", restoreFocus, origFocus);
      }
    }

    if (
      captured &&
      typeof (captured as Partial<SRInternalReviewQueueLoader>).getPreparedReviewSequencer ===
        "function"
    ) {
      this.cachedTemplateLoader = captured;
      return this.cachedTemplateLoader;
    }

    return null;
  }

  private shouldOpenInTab(sr: SRPluginInstance, respectSetting: boolean): boolean {
    if (!respectSetting) return false;
    const srSettings = sr.uiManager.settingsManager?.settings ?? sr.dataManager.data?.settings;
    if (!srSettings) return false;
    return Platform.isMobile
      ? Boolean(srSettings.openViewInNewTabMobile)
      : Boolean(srSettings.openViewInNewTab);
  }
}

function restoreOrAssign<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  descriptor: PropertyDescriptor | undefined,
  fallback: T[K]
): void {
  if (descriptor) {
    Object.defineProperty(obj, key, descriptor);
  } else {
    delete obj[key];
    if (typeof obj[key] !== "function") {
      obj[key] = fallback;
    }
  }
}

function buildNoCardsMessage(
  request: BoundedSessionRequest,
  availableDue: number,
  availableNew: number
): string {
  if (request.policy === "due-only" && availableNew > 0) {
    return `No due cards left (${availableNew} new available). Switch to "Due first" or "Mixed" to study new cards.`;
  }
  if (request.policy === "new-only" && availableDue > 0) {
    return `No new cards left (${availableDue} due available). Switch to "Due first" to review them.`;
  }
  if (request.includeDecks.length > 0 || request.excludeDecks.length > 0) {
    return "No due or new cards match your current deck filters.";
  }
  return "No due or new cards remaining.";
}
