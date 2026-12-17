import { describe, expect, it } from "vitest";
import type { ReviewLogEntry } from "./review-log-store";
import {
  buildStatsDashboardModel,
  computeRetentionPct,
  computeStreaks,
  formatStudyDuration,
  LiveDeckSnapshot,
} from "./stats";

function entryOn(
  year: number,
  month: number,
  day: number,
  overrides: Partial<ReviewLogEntry> = {}
): ReviewLogEntry {
  return {
    t: new Date(year, month - 1, day, 12, 0, 0).getTime(),
    r: 3,
    k: 1,
    ivl: 4,
    li: 1,
    ms: 10_000,
    dk: "flashcards/go",
    f: "go.md",
    ...overrides,
  };
}

describe("formatStudyDuration", () => {
  it("formats zero, seconds, minutes, and hours cleanly", () => {
    expect(formatStudyDuration(0)).toBe("0m");
    expect(formatStudyDuration(42_000)).toBe("42s");
    expect(formatStudyDuration(12 * 60_000)).toBe("12m");
    expect(formatStudyDuration(78 * 60_000)).toBe("1h 18m");
    expect(formatStudyDuration(120 * 60_000)).toBe("2h");
  });
});

describe("computeRetentionPct", () => {
  it("counts Hard/Good/Easy as passed, Again as failed, and excludes Resets", () => {
    const entries = [
      entryOn(2026, 12, 17, { r: 1 }), // Again
      entryOn(2026, 12, 17, { r: 2 }), // Hard
      entryOn(2026, 12, 17, { r: 3 }), // Good
      entryOn(2026, 12, 17, { r: 4 }), // Easy
      entryOn(2026, 12, 17, { r: 0, k: 4 }), // Reset -> excluded
    ];
    expect(computeRetentionPct(entries)).toBe(75);
    expect(computeRetentionPct([])).toBeNull();
  });
});

describe("computeStreaks", () => {
  const now = new Date(2026, 11, 17, 15, 0, 0);

  it("computes current streak ending today and longest historical streak", () => {
    const days = new Set([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05", // 5-day streak
      "2026-12-15",
      "2026-12-16",
      "2026-12-17", // 3-day current streak
    ]);
    expect(computeStreaks(days, now)).toEqual({ current: 3, longest: 5 });
  });

  it("keeps current streak alive when studied yesterday but not yet today", () => {
    const days = new Set(["2026-12-15", "2026-12-16"]);
    expect(computeStreaks(days, now)).toEqual({ current: 2, longest: 2 });
  });

  it("resets current streak to 0 when last review was 2+ days ago", () => {
    const days = new Set(["2026-12-14", "2026-12-15"]);
    expect(computeStreaks(days, now)).toEqual({ current: 0, longest: 2 });
  });
});

describe("buildStatsDashboardModel", () => {
  const now = new Date(2026, 11, 17, 14, 0, 0);

  const liveDecks: LiveDeckSnapshot[] = [
    { deckPath: "flashcards", due: 5, fresh: 10, seen: 20, mastered: 8, total: 30 },
    { deckPath: "flashcards/go", due: 3, fresh: 6, seen: 12, mastered: 6, total: 18 },
    { deckPath: "flashcards/rego", due: 2, fresh: 4, seen: 8, mastered: 2, total: 12 },
  ];

  it("aggregates today KPIs, range series, answers, and weak decks without double-counting parent/child decks", () => {
    const entries: ReviewLogEntry[] = [
      entryOn(2026, 12, 16, { r: 3, dk: "flashcards/go", ms: 8_000 }),
      entryOn(2026, 12, 17, { r: 4, n: 1, dk: "flashcards/go", ms: 5_000 }),
      entryOn(2026, 12, 17, { r: 1, dk: "flashcards/rego", ms: 12_000 }),
      entryOn(2026, 12, 17, { r: 1, dk: "flashcards/rego", ms: 10_000 }),
      entryOn(2026, 12, 17, { r: 1, dk: "flashcards/rego", ms: 9_000 }),
      entryOn(2026, 12, 17, { r: 3, dk: "flashcards/rego", ms: 7_000 }),
      entryOn(2026, 12, 17, { r: 2, dk: "flashcards/rego", ms: 6_000 }),
    ];

    const model = buildStatsDashboardModel({
      entries,
      liveDecks,
      range: "7d",
      now,
    });

    expect(model.reviewsToday).toBe(6);
    expect(model.newToday).toBe(1);
    expect(model.studyMsToday).toBe(49_000);
    expect(model.currentStreakDays).toBe(2);
    expect(model.dailySeries).toHaveLength(7);
    expect(model.dailySeries[6].dateKey).toBe("2026-12-17");
    expect(model.dailySeries[6].reviews).toBe(6);
    expect(model.answers).toEqual({
      again: 3,
      hard: 1,
      good: 2,
      easy: 1,
      total: 7,
      retentionPct: 57.1,
    });

    // Top-level vault totals should not double-count flashcards/go + flashcards/rego under flashcards
    expect(model.totalCardsInVault).toBe(30);
    expect(model.seenCardsInVault).toBe(20);
    expect(model.masteredCardsInVault).toBe(8);

    // flashcards/rego has 5 reviews with 40% retention -> flagged as weak & sorted first
    const regoRow = model.deckRows.find((r) => r.deckPath === "flashcards/rego");
    expect(regoRow?.isWeak).toBe(true);
    expect(regoRow?.retention30dPct).toBe(40);
    expect(model.deckRows[0].isWeak).toBe(true);
  });

  it("filters KPIs and series cleanly by deck prefix", () => {
    const entries: ReviewLogEntry[] = [
      entryOn(2026, 12, 17, { r: 4, dk: "flashcards/go" }),
      entryOn(2026, 12, 17, { r: 1, dk: "flashcards/rego" }),
    ];

    const model = buildStatsDashboardModel({
      entries,
      liveDecks,
      range: "30d",
      deckFilter: "flashcards/go",
      now,
    });

    expect(model.reviewsToday).toBe(1);
    expect(model.retention30dPct).toBe(100);
    expect(model.deckRows.map((d) => d.deckPath)).toEqual(["flashcards/go"]);
  });
});
