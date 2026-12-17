import { describe, expect, it, vi } from "vitest";
import type { ReviewLogEntry } from "../telemetry/review-log-store";
import { mapSRResponseToRating, SRReviewHook } from "./review-hook";
import {
  SR_REVIEW_MODE,
  type SRCard,
  type SRContentManager,
  type SRDeck,
  type SRPluginInstance,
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
  it("captures reviewed cards through setContentManager and restores original method on detach", async () => {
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

    const cm: SRContentManager = {
      reviewQueueLoader: {} as SRContentManager["reviewQueueLoader"],
      reviewMode: SR_REVIEW_MODE.Review,
      reviewSequencer: {
        currentCard: card,
        currentDeck: goDeck,
      } as SRContentManager["reviewSequencer"],
      open: vi.fn(async () => {}),
      close: vi.fn(),
      _processReview: vi.fn(async () => {
        // Simulate SR writing the new schedule onto the live card
        card.hasSchedule = true;
        card.scheduleInfo = { interval: 4 };
      }),
    };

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
    expect(origSetCM).toHaveBeenCalledTimes(1);

    await cm._processReview!(1); // SR Good -> Anki 3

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
    expect(recorded[0].ms).toBeGreaterThanOrEqual(0);
    expect(recorded[0].ms).toBeLessThanOrEqual(120_000);

    // Detach restores exact original function reference
    hook.detach();
    expect(uiManager.setContentManager).toBe(origSetCM);
  });
});
