import type { TFile } from "obsidian";
import {
  buildBoundedDeckTree,
  SampleResult,
  sampleCardsFromDeckTree,
} from "../session/sampler";
import {
  BoundedSessionRequest,
  SR_REVIEW_MODE,
  SRCard,
  SRDeck,
  SRDeckStats,
  SRInternalReviewQueueLoader,
  SRPluginInstance,
  SRReviewMode,
  SRReviewQueueLoader,
  SRReviewSequencer,
  SRTopicPath,
} from "./types";

/** SR's RepItemOrder.EveryCardRandomDeckAndCard enum value (verified in SR v1.15.4). */
const EVERY_CARD_RANDOM_DECK_AND_CARD = 4;

/**
 * Custom ReviewQueueLoader passed directly to SR's native SRModalView / SRTabView.
 *
 * Design invariants:
 * - Never mutates SR's global `reviewableDeckTree` or `remainingDeckTree`.
 * - Preserves live SR `Card` -> `Question` -> `Note` object references so SR's own
 *   `DataStore.getInstance().writeSchedule(question)` writes real schedules to disk.
 * - Reuses SR's own `FlashcardReviewSequencer` created through a captured reference to
 *   SR's internal `ReviewQueueLoader.prototype.getPreparedReviewSequencer`, avoiding
 *   any re-implementation of SR's FSRS/SM-2 algorithms or internal classes.
 */
export class BoundedReviewQueueLoader implements SRReviewQueueLoader {
  private reviewMode: SRReviewMode = SR_REVIEW_MODE.Review;
  private hasServedInitialSession = false;

  constructor(
    private readonly srPlugin: SRPluginInstance,
    private readonly templateLoader: SRInternalReviewQueueLoader,
    private readonly request: BoundedSessionRequest,
    private initialSample: SampleResult<SRCard> | null
  ) {}

  getSingleNote(): TFile | null {
    return null;
  }

  getReviewMode(): SRReviewMode {
    return this.reviewMode;
  }

  setReviewMode(reviewMode: SRReviewMode): void {
    this.reviewMode = reviewMode;
  }

  async loadReviewQueue(): Promise<SRReviewSequencer> {
    const osrCore = this.srPlugin.dataManager.osrCore;
    if (!osrCore) {
      throw new Error("Spaced Repetition core is not initialized.");
    }

    // Re-sync only on subsequent reloads (e.g. after finishing the session or toggling Cram mode),
    // because the adapter already synced before constructing the initial sample.
    if (this.hasServedInitialSession && !this.srPlugin.dataManager.syncLock) {
      await this.srPlugin.dataManager.sync();
    }

    const sourceRemaining =
      this.reviewMode === SR_REVIEW_MODE.Cram
        ? osrCore.reviewableDeckTree
        : osrCore.remainingDeckTree;

    if (!sourceRemaining) {
      throw new Error("Spaced Repetition deck tree is unavailable.");
    }

    let sample: SampleResult<SRCard>;
    if (!this.hasServedInitialSession && this.initialSample !== null) {
      sample = this.initialSample;
    } else {
      sample = sampleCardsFromDeckTree(sourceRemaining, {
        limit: this.request.limit,
        policy: this.request.policy,
        includeDecks: this.request.includeDecks,
        excludeDecks: this.request.excludeDecks,
      });
    }

    const isFirstOpen = !this.hasServedInitialSession;
    this.hasServedInitialSession = true;
    this.initialSample = null;

    const boundedRemaining = buildBoundedDeckTree(
      sourceRemaining,
      sample.selectedSet,
      this.request.includeDecks,
      this.request.excludeDecks
    );

    // Clone a separate untouched snapshot for `originalDeckTree` so SR's deck stats
    // (`totalCount` / progress bar) reflect the exact N-card bounded session rather than
    // the entire vault, while `remainingDeckTree` shrinks card-by-card during review.
    const boundedOriginal = boundedRemaining.copyWithRepItemFilter(() => true);

    if (this.request.sessionTitle) {
      boundedOriginal.deckName = this.request.sessionTitle;
      boundedRemaining.deckName = this.request.sessionTitle;
    }

    const { reviewSequencer } = this.templateLoader.getPreparedReviewSequencer(
      boundedOriginal,
      boundedRemaining,
      this.reviewMode
    );

    // Enforce cross-deck random card order inside the bounded session so cards from
    // multiple decks are genuinely interleaved regardless of the user's normal sequential setting.
    if (
      reviewSequencer.cardSequencer &&
      reviewSequencer.cardSequencer.iteratorOrder
    ) {
      reviewSequencer.cardSequencer.iteratorOrder.repItemOrder =
        EVERY_CARD_RANDOM_DECK_AND_CARD;
    }
    reviewSequencer.setDeckTree(boundedOriginal, boundedRemaining);

    if (this.request.autoStartSession && isFirstOpen && sample.selectedCards.length > 0) {
      return createAutoStartSequencerView(reviewSequencer, boundedOriginal);
    }

    return reviewSequencer;
  }
}

/**
 * Wraps `reviewSequencer` cleanly on the initial `ContentManager.open()` call so SR jumps
 * straight into card 1 of N across all sampled decks instead of stopping on the deck picker.
 *
 * How SR's `ContentManager.open()` works (verified in v1.15.4):
 *   const subdecks = sequencer.getSubDecksWithCardsInQueue(sequencer.originalDeckTree);
 *   // If exactly one deck in that list has cardsInQueueOfThisDeckCount > 0 (or Cram mode),
 *   // ContentManager immediately calls `_reviewDeck(thatDeck)`!
 *
 * By returning `[boundedRoot]` once during `open()` and ensuring `getDeckStats(root)` reports
 * `cardsInQueueOfThisDeckCount >= 1` for that single auto-start check, ContentManager launches
 * `_reviewDeck(boundedRoot)` natively — keeping SR's own progress counter (`1 / N`), hotkeys,
 * FSRS/SM-2 scheduling writes, and `Again` requeues 100% intact.
 */
function createAutoStartSequencerView(
  sequencer: SRReviewSequencer,
  boundedRoot: SRDeck
): SRReviewSequencer {
  let pendingAutoStartSubdeckProbe = true;
  let pendingAutoStartStatsProbe = false;

  return new Proxy(sequencer, {
    get(target, prop) {
      if (prop === "getSubDecksWithCardsInQueue") {
        return (deck: SRDeck): SRDeck[] => {
          if (pendingAutoStartSubdeckProbe && deck === boundedRoot) {
            pendingAutoStartSubdeckProbe = false;
            pendingAutoStartStatsProbe = true;
            return [boundedRoot];
          }
          return target.getSubDecksWithCardsInQueue(deck);
        };
      }

      if (prop === "getDeckStats") {
        return (topicPath: SRTopicPath): SRDeckStats => {
          const stats = target.getDeckStats(topicPath);
          if (pendingAutoStartStatsProbe && !topicPath.hasPath) {
            pendingAutoStartStatsProbe = false;
            // ContentManager checks `subdeckStats.cardsInQueueOfThisDeckCount` to decide
            // whether to auto-enter `_reviewDeck(deck)`. For the root deck, cards live in
            // subdecks so `cardsInQueueOfThisDeckCount` is 0 while `cardsInQueueCount` is N.
            return {
              ...stats,
              cardsInQueueOfThisDeckCount: stats.cardsInQueueCount,
            };
          }
          return stats;
        };
      }

      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value === "function") {
        return (value as (...args: unknown[]) => unknown).bind(target);
      }
      return value;
    },
  });
}
