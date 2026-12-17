import { getDeckPath } from "../session/sampler";
import type { Rating, ReviewKind, ReviewLogEntry } from "../telemetry/review-log-store";
import type { LiveDeckSnapshot } from "../telemetry/stats";
import {
  SR_REVIEW_MODE,
  type SRCard,
  type SRContentManager,
  type SRDeck,
  type SRPluginInstance,
  type SRReviewQueueLoader,
  type SRReviewSequencer,
  type SRTopicPath,
  type SRUIManager,
} from "./types";

/**
 * Maps SR's ReviewResponse enum (`0=Easy, 1=Good, 2=Hard, 3=Again, 4=Reset`)
 * into Anki-normalized ratings (`1=Again, 2=Hard, 3=Good, 4=Easy, 0=Reset`).
 */
export function mapSRResponseToRating(srResponse: number): Rating | null {
  switch (srResponse) {
    case 0:
      return 4; // Easy
    case 1:
      return 3; // Good
    case 2:
      return 2; // Hard
    case 3:
      return 1; // Again
    case 4:
      return 0; // Reset
    default:
      return null;
  }
}

export interface ReviewHookOptions {
  isEnabled: () => boolean;
  getIdleCapMs: () => number;
  onEntry: (entry: ReviewLogEntry) => Promise<void> | void;
}

/**
 * Reversible runtime hook attached to `sr.uiManager.setContentManager`.
 *
 * Why we hook `reviewQueueLoader.loadReviewQueue()` -> `reviewSequencer.processReview()`
 * instead of `contentManager._processReview`:
 * - SR's `ContentManager` constructor binds `this._processReview.bind(this)` into
 *   `CardContainer` BEFORE `uiManager.setContentManager(cm)` is ever called, so patching
 *   `cm._processReview` misses all mouse/touch button clicks!
 * - Every flashcard answer in SR — button clicks, mobile taps, keyboard shortcut commands,
 *   modal view, tab view, Cram mode, Review mode, native SR sessions, and SR Companion
 *   sessions — funnels through `this.reviewSequencer.processReview(response)`.
 * - Restores `uiManager.setContentManager` unconditionally on `detach()`.
 */
export class SRReviewHook {
  private hookedUIManager: SRUIManager | null = null;
  private origSetContentManagerDesc: PropertyDescriptor | undefined;
  private origSetContentManagerBound: ((cm: SRContentManager) => void) | null = null;
  private wrappedLoaders = new WeakSet<SRReviewQueueLoader>();
  private wrappedSequencers = new WeakSet<SRReviewSequencer>();

  constructor(private readonly options: ReviewHookOptions) {}

  attach(sr: SRPluginInstance): boolean {
    const uiManager = sr.uiManager;
    if (!uiManager || typeof uiManager.setContentManager !== "function") {
      return false;
    }

    if (this.hookedUIManager === uiManager) {
      if (uiManager.contentManager) {
        this.hookContentManager(uiManager.contentManager);
      }
      return true;
    }

    this.detach();

    const originalBound = uiManager.setContentManager.bind(uiManager);
    this.hookedUIManager = uiManager;
    this.origSetContentManagerDesc = Object.getOwnPropertyDescriptor(
      uiManager,
      "setContentManager"
    );
    this.origSetContentManagerBound = originalBound;

    uiManager.setContentManager = (contentManager: SRContentManager) => {
      originalBound(contentManager);
      if (contentManager) {
        this.hookContentManager(contentManager);
      }
    };

    if (uiManager.contentManager) {
      this.hookContentManager(uiManager.contentManager);
    }

    return true;
  }

  detach(): void {
    if (this.hookedUIManager) {
      if (this.origSetContentManagerDesc) {
        Object.defineProperty(
          this.hookedUIManager,
          "setContentManager",
          this.origSetContentManagerDesc
        );
      } else {
        delete this.hookedUIManager.setContentManager;
        if (
          typeof this.hookedUIManager.setContentManager !== "function" &&
          this.origSetContentManagerBound
        ) {
          this.hookedUIManager.setContentManager = this.origSetContentManagerBound;
        }
      }
    }
    this.hookedUIManager = null;
    this.origSetContentManagerDesc = undefined;
    this.origSetContentManagerBound = null;
  }

  private hookContentManager(cm: SRContentManager): void {
    if (cm.reviewQueueLoader) {
      this.wrapQueueLoader(cm.reviewQueueLoader, cm);
    }
    if (cm.reviewSequencer) {
      this.wrapSequencer(cm.reviewSequencer, cm);
    }
  }

  private wrapQueueLoader(loader: SRReviewQueueLoader, cm: SRContentManager): void {
    if (this.wrappedLoaders.has(loader)) return;
    if (typeof loader.loadReviewQueue !== "function") return;
    this.wrappedLoaders.add(loader);

    const origLoad = loader.loadReviewQueue.bind(loader);
    loader.loadReviewQueue = async () => {
      const sequencer = await origLoad();
      if (sequencer) {
        this.wrapSequencer(sequencer, cm);
      }
      return sequencer;
    };
  }

  private wrapSequencer(sequencer: SRReviewSequencer, cm: SRContentManager): void {
    if (this.wrappedSequencers.has(sequencer)) return;
    if (typeof sequencer.processReview !== "function") return;
    this.wrappedSequencers.add(sequencer);

    let cardShownAt = Date.now();

    if (typeof sequencer.setCurrentDeck === "function") {
      const origSetCurrentDeck = sequencer.setCurrentDeck.bind(sequencer);
      sequencer.setCurrentDeck = (topicPath: SRTopicPath) => {
        cardShownAt = Date.now();
        return origSetCurrentDeck(topicPath);
      };
    }

    if (typeof sequencer.skipCurrentCard === "function") {
      const origSkip = sequencer.skipCurrentCard.bind(sequencer);
      sequencer.skipCurrentCard = () => {
        cardShownAt = Date.now();
        return origSkip();
      };
    }

    if (typeof sequencer.deleteCurrentCard === "function") {
      const origDelete = sequencer.deleteCurrentCard.bind(sequencer);
      sequencer.deleteCurrentCard = () => {
        cardShownAt = Date.now();
        return origDelete();
      };
    }

    const origProcessReview = sequencer.processReview.bind(sequencer);
    sequencer.processReview = async (response: number) => {
      const card = sequencer.currentCard ?? cm.sessionData?.cardData?.currentCard ?? null;
      const deck = sequencer.currentDeck ?? cm.sessionData?.deckData?.currentDeck ?? null;
      const rating = mapSRResponseToRating(response);

      const shouldLog = this.options.isEnabled() && card !== null && rating !== null;
      const preWasNew = shouldLog ? !card.hasSchedule : false;
      const preInterval =
        shouldLog && typeof card.scheduleInfo?.interval === "number"
          ? card.scheduleInfo.interval
          : 0;
      const preDeckPath = deck ? getDeckPath(deck) : "";
      const preNotePath =
        card?.question?.note?.filePath ?? cm.sessionData?.currentNote?.filePath ?? "";
      const preMode =
        sequencer.reviewMode ?? cm.reviewMode ?? SR_REVIEW_MODE.Review;
      const now = Date.now();
      const idleCapMs = Math.max(1_000, this.options.getIdleCapMs());
      const elapsedMs = Math.min(Math.max(0, now - cardShownAt), idleCapMs);

      await origProcessReview(response);
      // Next card starts timing right after this review completes.
      cardShownAt = Date.now();

      if (!shouldLog || !card || rating === null) {
        return;
      }

      const newInterval =
        typeof card.scheduleInfo?.interval === "number"
          ? Math.round(card.scheduleInfo.interval * 100) / 100
          : preInterval;

      const kind: ReviewKind =
        rating === 0 ? 4 : preMode === SR_REVIEW_MODE.Cram ? 3 : 1;

      const entry: ReviewLogEntry = {
        t: now,
        r: rating,
        k: kind,
        ivl: newInterval,
        li: Math.round(preInterval * 100) / 100,
        ms: elapsedMs,
        dk: preDeckPath,
        f: preNotePath,
      };
      if (preWasNew) {
        entry.n = 1;
      }

      try {
        await this.options.onEntry(entry);
      } catch (err) {
        console.error("[SR Companion] Failed to record review telemetry:", err);
      }
    };
  }
}

/**
 * Scans SR's live `reviewableDeckTree` and `remainingDeckTree` to produce per-deck
 * counts (`due`, `fresh`, `seen`, `mastered`, `total`) deduplicated per deck subtree.
 */
export function scanLiveDeckSnapshots(
  sr: SRPluginInstance | null,
  masteredIntervalDays: number
): LiveDeckSnapshot[] {
  if (!sr || !sr.isDataManagerLoaded() || !sr.dataManager.osrCore) {
    return [];
  }

  const fullTree = sr.dataManager.osrCore.reviewableDeckTree;
  const remainingTree = sr.dataManager.osrCore.remainingDeckTree;
  if (!fullTree) return [];

  const snapshots: LiveDeckSnapshot[] = [];

  function collectDistinctCards(deck: SRDeck): Set<SRCard> {
    const out = new Set<SRCard>();
    const walk = (node: SRDeck) => {
      for (const c of node.dueRepItems) out.add(c);
      for (const c of node.newRepItems) out.add(c);
      for (const sub of node.subdecks) walk(sub);
    };
    walk(deck);
    return out;
  }

  function walkFull(node: SRDeck, parentPath: string): void {
    const currentPath =
      node.parent === null
        ? ""
        : parentPath
          ? `${parentPath}/${node.deckName}`
          : node.deckName;

    if (currentPath) {
      const distinct = collectDistinctCards(node);
      if (distinct.size > 0) {
        let seen = 0;
        let mastered = 0;
        for (const card of distinct) {
          if (card.hasSchedule) {
            seen++;
            const interval = card.scheduleInfo?.interval;
            if (typeof interval === "number" && interval >= masteredIntervalDays) {
              mastered++;
            }
          }
        }

        const remNode = remainingTree ? remainingTree.getDeck(node.getTopicPath()) : null;
        const due = remNode ? remNode.getDistinctRepItemCount(1, true) : 0;
        const fresh = remNode ? remNode.getDistinctRepItemCount(0, true) : 0;

        snapshots.push({
          deckPath: currentPath,
          due,
          fresh,
          seen,
          mastered,
          total: distinct.size,
        });
      }
    }

    for (const sub of node.subdecks) {
      walkFull(sub, currentPath);
    }
  }

  walkFull(fullTree, "");
  return snapshots;
}
