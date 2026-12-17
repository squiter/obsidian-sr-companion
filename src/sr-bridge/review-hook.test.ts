import { describe, expect, it, vi } from "vitest";
import type { ReviewLogEntry } from "../telemetry/review-log-store";
import { mapSRResponseToRating, SRReviewHook } from "./review-hook";
import {
  SR_REVIEW_MODE,
  type SRCard,
  type SRContentManager,
  type SRDeck,
  type SRPluginInstance,
  type SRReviewQueueLoader,
  type SRReviewSequencer,
  type SRUIManager,
} from "./types";

describe("mapSRResponseToRating", () => {
  it("normalizes SR ReviewResponse enum to Anki rating scale", () => {
    expect(mapSRResponseToRating(0)).toBe(4); // Easy
    expect(mapSRResponseToRating(1)).toBe(3); // Good
    expect(mapSRResponseToRating(2)).toBe(2); // Hard
    expect(mapSRResponseToRating(3)).toBe(1); // Again
    expect(mapSRResponseToRating(4)).toBe(0); // Reset
    expect(mapSRResponseToRating(99)).toBeNull();
  });
});

describe("SRReviewHook", () => {
  it("captures button-click reviews even when ContentManager binds _processReview in its constructor", async () => {
    const recorded: ReviewLogEntry[] = [];

    const rootDeck = { deckName: "Root", parent: null } as unknown as SRDeck;
    const goDeck = { deckName: "go", parent: rootDeck } as unknown as SRDeck;

    const card: SRCard = {
      front: "Q",
      back: "A",
      hasSchedule: false,
      scheduleInfo: null,
      question: {
        topicPathList: { list: [] },
        note: { filePath: "3. Resources/flashcards/go.md" },
      },
    };

    const sequencer: SRReviewSequencer = {
      originalDeckTree: rootDeck,
      remainingDeckTree: rootDeck,
      reviewMode: SR_REVIEW_MODE.Review,
      hasCurrentCard: true,
      currentCard: card,
      currentDeck: goDeck,
      cardSequencer: {
        iteratorOrder: { deckOrder: 0, repItemOrder: 4 },
        setBaseDeck: vi.fn(),
      },
      setDeckTree: vi.fn(),
      setCurrentDeck: vi.fn(),
      getDeckStats: vi.fn(),
      getSubDecksWithCardsInQueue: vi.fn(() => []),
      processReview: vi.fn(async () => {
        card.hasSchedule = true;
        card.scheduleInfo = { interval: 4 };
      }),
    };

    // Wrap in a Proxy just like BoundedReviewQueueLoader's auto-start proxy!
    const proxiedSequencer = new Proxy(sequencer, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });

    const loader: SRReviewQueueLoader = {
      getSingleNote: () => null,
      getReviewMode: () => SR_REVIEW_MODE.Review,
      setReviewMode: vi.fn(),
      loadReviewQueue: vi.fn(async () => proxiedSequencer),
    };

    // Simulate real SR ContentManager: binds _processReview BEFORE setContentManager is called!
    const cm: SRContentManager = {
      reviewQueueLoader: loader,
      reviewMode: SR_REVIEW_MODE.Review,
      reviewSequencer: null,
      async open() {
        this.reviewSequencer = await this.reviewQueueLoader.loadReviewQueue();
      },
      close: vi.fn(),
      async _processReview(response: number) {
        await this.reviewSequencer!.processReview(response);
      },
    };
    const boundButtonClickHandler = cm._processReview!.bind(cm);

    const origSetCM = vi.fn((m: SRContentManager) => {
      uiManager.contentManager = m;
    });

    const uiManager = {
      contentManager: null,
      setContentManager: origSetCM,
    } as unknown as SRUIManager;

    const sr = { uiManager } as unknown as SRPluginInstance;

    const hook = new SRReviewHook({
      isEnabled: () => true,
      getIdleCapMs: () => 120_000,
      onEntry: (entry) => {
        recorded.push(entry);
      },
    });

    expect(hook.attach(sr)).toBe(true);
    uiManager.setContentManager!(cm);
    await cm.open();

    // Trigger via the pre-bound button click callback (the exact flow that used to miss!)
    await boundButtonClickHandler(1); // SR Good -> Anki 3

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      r: 3,
      k: 1,
      n: 1,
      ivl: 4,
      li: 0,
      dk: "go",
      f: "3. Resources/flashcards/go.md",
    });

    // Detach restores exact original property descriptor on uiManager
    hook.detach();
    expect(Object.getOwnPropertyDescriptor(uiManager, "setContentManager")?.value).toBe(
      origSetCM
    );
  });
});
