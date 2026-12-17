import { matchesDeckPrefix, normalizeDeckPath } from "../session/sampler";
import type { ReviewLogEntry } from "./review-log-store";

export type StatsRange = "7d" | "30d" | "90d" | "all";

export interface LiveDeckSnapshot {
  deckPath: string;
  due: number;
  fresh: number;
  seen: number;
  mastered: number;
  total: number;
}

export interface DailyActivityPoint {
  dateKey: string; // YYYY-MM-DD (local time)
  label: string;   // e.g. "Dec 17"
  reviews: number;
  newCards: number;
  studyMs: number;
  retentionPct: number | null;
}

export interface HeatmapCell {
  dateKey: string;
  reviews: number;
  /** 0 = none, 1..4 = relative intensity quartile */
  level: 0 | 1 | 2 | 3 | 4;
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  weekIndex: number;
}

export interface AnswerBreakdown {
  again: number;
  hard: number;
  good: number;
  easy: number;
  total: number;
  retentionPct: number | null;
}

export interface DeckProgressRow {
  deckPath: string;
  due: number;
  fresh: number;
  seen: number;
  mastered: number;
  total: number;
  masteredPct: number;
  reviews30d: number;
  retention30dPct: number | null;
  isWeak: boolean;
}

export interface StatsDashboardModel {
  range: StatsRange;
  deckFilter: string | null;
  todayKey: string;
  reviewsToday: number;
  newToday: number;
  studyMsToday: number;
  reviewsInRange: number;
  studyMsInRange: number;
  retention30dPct: number | null;
  retentionInRangePct: number | null;
  currentStreakDays: number;
  longestStreakDays: number;
  daysStudiedTotal: number;
  dailySeries: DailyActivityPoint[];
  heatmap: HeatmapCell[];
  heatmapWeeks: number;
  answers: AnswerBreakdown;
  deckRows: DeckProgressRow[];
  totalCardsInVault: number;
  seenCardsInVault: number;
  masteredCardsInVault: number;
}

const MS_PER_DAY = 86_400_000;
const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Returns local `YYYY-MM-DD` string for an epoch timestamp or Date. */
export function localDateKey(input: number | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parses `YYYY-MM-DD` into a local midnight Date. */
export function parseLocalDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Adds `deltaDays` calendar days to a local Date without DST drift. */
export function addLocalDays(base: Date, deltaDays: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
}

function shortDateLabel(d: Date): string {
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}

/**
 * Formats milliseconds into a compact human-readable duration (e.g. "0m", "45s", "12m", "1h 18m").
 */
export function formatStudyDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec === 0) return "0m";
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/**
 * Computes retention percentage `(hard + good + easy) / (again + hard + good + easy)`
 * rounded to 1 decimal place, ignoring resets (`r === 0`). Returns `null` when no rated answers.
 */
export function computeRetentionPct(entries: readonly ReviewLogEntry[]): number | null {
  let passed = 0;
  let total = 0;
  for (const e of entries) {
    if (e.r < 1 || e.r > 4) continue;
    total++;
    if (e.r >= 2) passed++;
  }
  if (total === 0) return null;
  return Math.round((passed / total) * 1000) / 10;
}

/**
 * Computes current streak (consecutive days ending today or yesterday with >=1 review)
 * and longest all-time consecutive study streak from a set of `YYYY-MM-DD` keys.
 */
export function computeStreaks(
  activeDateKeys: ReadonlySet<string>,
  now: Date
): { current: number; longest: number } {
  if (activeDateKeys.size === 0) {
    return { current: 0, longest: 0 };
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = localDateKey(today);
  const yesterday = addLocalDays(today, -1);
  const yesterdayKey = localDateKey(yesterday);

  // Current streak: alive if studied today, or studied yesterday (today still in progress).
  let current = 0;
  let cursor = activeDateKeys.has(todayKey)
    ? today
    : activeDateKeys.has(yesterdayKey)
      ? yesterday
      : null;

  while (cursor !== null && activeDateKeys.has(localDateKey(cursor))) {
    current++;
    cursor = addLocalDays(cursor, -1);
  }

  // Longest streak across all sorted unique study days.
  const sortedKeys = Array.from(activeDateKeys).sort();
  let longest = 0;
  let run = 0;
  let prevDate: Date | null = null;

  for (const key of sortedKeys) {
    const d = parseLocalDateKey(key);
    if (prevDate !== null) {
      const nextExpected = addLocalDays(prevDate, 1);
      if (localDateKey(nextExpected) === key) {
        run++;
      } else {
        run = 1;
      }
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
    prevDate = d;
  }

  return { current, longest };
}

function buildHeatmap(
  countsByDay: ReadonlyMap<string, number>,
  now: Date,
  weeks = 16
): { cells: HeatmapCell[]; weeks: number } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Align end of grid to Saturday of the current week so columns are clean Sun..Sat weeks.
  const endOfCurrentWeek = addLocalDays(today, 6 - today.getDay());
  const totalDays = weeks * 7;
  const startDate = addLocalDays(endOfCurrentWeek, -(totalDays - 1));

  let maxReviews = 0;
  const raw: { dateKey: string; reviews: number; dayOfWeek: number; weekIndex: number }[] = [];

  for (let i = 0; i < totalDays; i++) {
    const d = addLocalDays(startDate, i);
    const key = localDateKey(d);
    const isFuture = d.getTime() > today.getTime();
    const reviews = isFuture ? 0 : (countsByDay.get(key) ?? 0);
    if (reviews > maxReviews) maxReviews = reviews;
    raw.push({
      dateKey: key,
      reviews,
      dayOfWeek: d.getDay(),
      weekIndex: Math.floor(i / 7),
    });
  }

  const cells: HeatmapCell[] = raw.map((cell) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (cell.reviews > 0 && maxReviews > 0) {
      const ratio = cell.reviews / maxReviews;
      if (ratio <= 0.25) level = 1;
      else if (ratio <= 0.5) level = 2;
      else if (ratio <= 0.75) level = 3;
      else level = 4;
    }
    return { ...cell, level };
  });

  return { cells, weeks };
}

function computeAnswerBreakdown(entries: readonly ReviewLogEntry[]): AnswerBreakdown {
  let again = 0;
  let hard = 0;
  let good = 0;
  let easy = 0;
  for (const e of entries) {
    if (e.r === 1) again++;
    else if (e.r === 2) hard++;
    else if (e.r === 3) good++;
    else if (e.r === 4) easy++;
  }
  const total = again + hard + good + easy;
  const retentionPct =
    total > 0 ? Math.round(((hard + good + easy) / total) * 1000) / 10 : null;
  return { again, hard, good, easy, total, retentionPct };
}

/**
 * Pure dashboard model builder: combines raw review log entries and optional live SR deck
 * snapshots into everything the Statistics view needs to render.
 */
export function buildStatsDashboardModel(params: {
  entries: readonly ReviewLogEntry[];
  liveDecks: readonly LiveDeckSnapshot[];
  range: StatsRange;
  deckFilter?: string | null;
  now?: Date;
  heatmapWeeks?: number;
  weakRetentionThresholdPct?: number;
}): StatsDashboardModel {
  const now = params.now ?? new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = localDateKey(today);
  const normalizedFilter = params.deckFilter ? normalizeDeckPath(params.deckFilter) : null;
  const weakThreshold = params.weakRetentionThresholdPct ?? 80;

  // Exclude reset-only entries (r === 0) from review counts, keeping scheduled + cram reviews.
  const deckEntries = params.entries.filter((e) => {
    if (e.r === 0) return false;
    if (normalizedFilter && !matchesDeckPrefix(e.dk, normalizedFilter)) {
      return false;
    }
    return true;
  });

  // Group all deck-filtered entries by local day for streaks, heatmap, and today KPIs.
  const byDay = new Map<string, ReviewLogEntry[]>();
  const countByDay = new Map<string, number>();
  for (const entry of deckEntries) {
    const key = localDateKey(entry.t);
    const list = byDay.get(key);
    if (list) list.push(entry);
    else byDay.set(key, [entry]);
    countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
  }

  const todayEntries = byDay.get(todayKey) ?? [];
  const reviewsToday = todayEntries.length;
  let newToday = 0;
  let studyMsToday = 0;
  for (const e of todayEntries) {
    if (e.n === 1) newToday++;
    studyMsToday += e.ms;
  }

  // Rolling 30-day window (inclusive of today: today - 29 days .. today)
  const cutoff30d = addLocalDays(today, -29).getTime();
  const entries30d = deckEntries.filter((e) => e.t >= cutoff30d);
  const retention30dPct = computeRetentionPct(entries30d);

  // Range window
  let rangeStart: Date;
  let seriesDays: number;
  if (params.range === "7d") {
    seriesDays = 7;
    rangeStart = addLocalDays(today, -(seriesDays - 1));
  } else if (params.range === "30d") {
    seriesDays = 30;
    rangeStart = addLocalDays(today, -(seriesDays - 1));
  } else if (params.range === "90d") {
    seriesDays = 90;
    rangeStart = addLocalDays(today, -(seriesDays - 1));
  } else {
    // "all": from earliest entry (clamped to at least 14 days, max 365 days in bar series)
    if (deckEntries.length > 0) {
      const earliest = parseLocalDateKey(localDateKey(deckEntries[0].t));
      const diffDays = Math.floor((today.getTime() - earliest.getTime()) / MS_PER_DAY) + 1;
      seriesDays = Math.min(365, Math.max(14, diffDays));
      rangeStart = addLocalDays(today, -(seriesDays - 1));
    } else {
      seriesDays = 30;
      rangeStart = addLocalDays(today, -29);
    }
  }

  const rangeStartMs = rangeStart.getTime();
  const rangeEntries =
    params.range === "all"
      ? deckEntries
      : deckEntries.filter((e) => e.t >= rangeStartMs);

  let studyMsInRange = 0;
  for (const e of rangeEntries) {
    studyMsInRange += e.ms;
  }

  const dailySeries: DailyActivityPoint[] = [];
  for (let i = 0; i < seriesDays; i++) {
    const d = addLocalDays(rangeStart, i);
    const key = localDateKey(d);
    const list = byDay.get(key) ?? [];
    let newCards = 0;
    let studyMs = 0;
    for (const e of list) {
      if (e.n === 1) newCards++;
      studyMs += e.ms;
    }
    dailySeries.push({
      dateKey: key,
      label: shortDateLabel(d),
      reviews: list.length,
      newCards,
      studyMs,
      retentionPct: computeRetentionPct(list),
    });
  }

  const activeDays = new Set<string>(countByDay.keys());
  const streaks = computeStreaks(activeDays, today);
  const { cells: heatmap, weeks: heatmapWeeks } = buildHeatmap(
    countByDay,
    today,
    params.heatmapWeeks ?? 26
  );
  const answers = computeAnswerBreakdown(rangeEntries);

  // Per-deck 30d retention from all non-reset entries (matched by deck prefix)
  const allEntries30d = params.entries.filter((e) => e.r !== 0 && e.t >= cutoff30d);

  const filteredLiveDecks = normalizedFilter
    ? params.liveDecks.filter((d) => matchesDeckPrefix(d.deckPath, normalizedFilter))
    : params.liveDecks;

  const deckRows: DeckProgressRow[] = filteredLiveDecks.map((snap) => {
    const matching30d = allEntries30d.filter((e) =>
      matchesDeckPrefix(e.dk, snap.deckPath)
    );
    const retention30d = computeRetentionPct(matching30d);
    const masteredPct =
      snap.total > 0 ? Math.round((snap.mastered / snap.total) * 1000) / 10 : 0;
    const isWeak =
      matching30d.length >= 5 &&
      retention30d !== null &&
      retention30d < weakThreshold;

    return {
      deckPath: snap.deckPath,
      due: snap.due,
      fresh: snap.fresh,
      seen: snap.seen,
      mastered: snap.mastered,
      total: snap.total,
      masteredPct,
      reviews30d: matching30d.length,
      retention30dPct: retention30d,
      isWeak,
    };
  });

  // Sort: weak decks first, then by due count descending, then alphabetically.
  deckRows.sort((a, b) => {
    if (a.isWeak !== b.isWeak) return a.isWeak ? -1 : 1;
    if (a.due !== b.due) return b.due - a.due;
    return a.deckPath.localeCompare(b.deckPath);
  });

  // Vault totals: use top-level snapshots if available, or sum leaf decks cleanly.
  // Because `liveDecks` contains direct+subtree counts per deck, the caller can also pass
  // non-overlapping leaf snapshots or we compute vault totals from the root. To avoid
  // double counting nested subdecks, we sum only rows whose parent deck is not also in the list.
  const deckSet = new Set(filteredLiveDecks.map((d) => normalizeDeckPath(d.deckPath)));
  let totalCardsInVault = 0;
  let seenCardsInVault = 0;
  let masteredCardsInVault = 0;
  for (const snap of filteredLiveDecks) {
    const norm = normalizeDeckPath(snap.deckPath);
    const hasAncestorInList = Array.from(deckSet).some(
      (other) => other !== norm && norm.startsWith(`${other}/`)
    );
    if (!hasAncestorInList) {
      totalCardsInVault += snap.total;
      seenCardsInVault += snap.seen;
      masteredCardsInVault += snap.mastered;
    }
  }

  return {
    range: params.range,
    deckFilter: normalizedFilter,
    todayKey,
    reviewsToday,
    newToday,
    studyMsToday,
    reviewsInRange: rangeEntries.length,
    studyMsInRange,
    retention30dPct,
    retentionInRangePct: answers.retentionPct,
    currentStreakDays: streaks.current,
    longestStreakDays: streaks.longest,
    daysStudiedTotal: activeDays.size,
    dailySeries,
    heatmap,
    heatmapWeeks,
    answers,
    deckRows,
    totalCardsInVault,
    seenCardsInVault,
    masteredCardsInVault,
  };
}
