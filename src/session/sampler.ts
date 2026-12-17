export type SamplingPolicy =
  | "due-first-random"
  | "mixed-random"
  | "due-only"
  | "new-only";

export interface DeckLike<TCard = unknown> {
  deckName: string;
  parent: DeckLike<TCard> | null;
  newRepItems: TCard[];
  dueRepItems: TCard[];
  subdecks: DeckLike<TCard>[];
  copyWithRepItemFilter(
    predicate: (card: TCard) => boolean,
    parent?: DeckLike<TCard> | null
  ): DeckLike<TCard>;
}

export interface SampleOptions {
  /** Maximum number of distinct cards to include in the session (clamped to >= 0). */
  limit: number;
  policy: SamplingPolicy;
  /** Optional list of deck path prefixes to include (e.g. ["flashcards/go"]). Empty = all decks. */
  includeDecks?: string[];
  /** Optional list of deck path prefixes to exclude (e.g. ["flashcards/archive"]). */
  excludeDecks?: string[];
  /** Injectable RNG returning [0, 1) for deterministic testing. Defaults to Math.random. */
  rng?: () => number;
}

export interface CollectedCard<TCard> {
  card: TCard;
  isDue: boolean;
  deckPaths: string[];
}

export interface SampleResult<TCard> {
  selectedCards: TCard[];
  selectedSet: Set<TCard>;
  dueSelectedCount: number;
  newSelectedCount: number;
  availableDueCount: number;
  availableNewCount: number;
  matchedDeckPaths: string[];
}

/**
 * Normalizes a deck path or tag string for prefix matching:
 * strips leading `#`, leading/trailing `/`, trims whitespace, and lowercases.
 */
export function normalizeDeckPath(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

/**
 * Parses a newline- or comma-separated settings string into normalized non-empty deck paths.
 */
export function parseDeckFilterList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map(normalizeDeckPath)
    .filter((entry) => entry.length > 0);
}

/**
 * Returns true if `deckPath` matches `filterPrefix` exactly or is a subdeck of it.
 * Example: "flashcards/go/concurrency" matches "flashcards/go", but NOT "flashcards/golang".
 */
export function matchesDeckPrefix(deckPath: string, filterPrefix: string): boolean {
  const normalizedDeck = normalizeDeckPath(deckPath);
  const normalizedFilter = normalizeDeckPath(filterPrefix);
  if (!normalizedFilter) return false;
  return (
    normalizedDeck === normalizedFilter ||
    normalizedDeck.startsWith(`${normalizedFilter}/`)
  );
}

/**
 * Checks whether a deck path passes optional include/exclude prefix filters.
 */
export function isDeckAllowed(
  deckPath: string,
  includeDecks: string[] = [],
  excludeDecks: string[] = []
): boolean {
  const normalizedIncludes = includeDecks.map(normalizeDeckPath).filter(Boolean);
  const normalizedExcludes = excludeDecks.map(normalizeDeckPath).filter(Boolean);

  if (
    normalizedIncludes.length > 0 &&
    !normalizedIncludes.some((prefix) => matchesDeckPrefix(deckPath, prefix))
  ) {
    return false;
  }

  if (
    normalizedExcludes.length > 0 &&
    normalizedExcludes.some((prefix) => matchesDeckPrefix(deckPath, prefix))
  ) {
    return false;
  }

  return true;
}

/**
 * Computes the `/`-joined topic path of a deck node relative to its root deck.
 * Root deck returns `""`.
 */
export function getDeckPath<TCard>(deck: DeckLike<TCard>): string {
  const parts: string[] = [];
  let cursor: DeckLike<TCard> | null = deck;
  while (cursor !== null && cursor.parent !== null) {
    parts.push(cursor.deckName);
    cursor = cursor.parent;
  }
  return parts.reverse().join("/");
}

/**
 * Lists all non-root deck paths in a tree that contain at least one due or new card
 * (directly or in a descendant), sorted alphabetically.
 */
export function listActiveDeckPaths<TCard>(rootDeck: DeckLike<TCard>): string[] {
  const paths: string[] = [];

  function walk(node: DeckLike<TCard>, parentPath: string): number {
    const currentPath =
      node.parent === null
        ? ""
        : parentPath
          ? `${parentPath}/${node.deckName}`
          : node.deckName;

    let count = node.dueRepItems.length + node.newRepItems.length;
    for (const sub of node.subdecks) {
      count += walk(sub, currentPath);
    }
    if (currentPath && count > 0) {
      paths.push(currentPath);
    }
    return count;
  }

  walk(rootDeck, "");
  return paths.sort((a, b) => a.localeCompare(b));
}

/**
 * Walks the deck tree and collects unique cards that appear in at least one allowed deck.
 * Cards appearing under multiple tags/decks are deduplicated by object identity; if a card
 * appears as due anywhere, `isDue` is true.
 */
export function collectEligibleCards<TCard>(
  rootDeck: DeckLike<TCard>,
  includeDecks: string[] = [],
  excludeDecks: string[] = []
): { cards: CollectedCard<TCard>[]; matchedDeckPaths: string[] } {
  const cardMap = new Map<TCard, CollectedCard<TCard>>();
  const matchedDecks = new Set<string>();

  function record(card: TCard, isDue: boolean, deckPath: string): void {
    const existing = cardMap.get(card);
    if (existing) {
      if (isDue) existing.isDue = true;
      if (deckPath && !existing.deckPaths.includes(deckPath)) {
        existing.deckPaths.push(deckPath);
      }
      return;
    }
    cardMap.set(card, {
      card,
      isDue,
      deckPaths: deckPath ? [deckPath] : [],
    });
  }

  function walk(node: DeckLike<TCard>, parentPath: string): void {
    const currentPath =
      node.parent === null
        ? ""
        : parentPath
          ? `${parentPath}/${node.deckName}`
          : node.deckName;

    const hasItems = node.dueRepItems.length > 0 || node.newRepItems.length > 0;
    if (hasItems && isDeckAllowed(currentPath, includeDecks, excludeDecks)) {
      if (currentPath) matchedDecks.add(currentPath);
      for (const card of node.dueRepItems) {
        record(card, true, currentPath);
      }
      for (const card of node.newRepItems) {
        record(card, false, currentPath);
      }
    }

    for (const sub of node.subdecks) {
      walk(sub, currentPath);
    }
  }

  walk(rootDeck, "");

  return {
    cards: Array.from(cardMap.values()),
    matchedDeckPaths: Array.from(matchedDecks).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Returns a new Fisher–Yates shuffled copy of `items` without mutating the input array.
 */
export function fisherYatesShuffle<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;
    const j = Math.floor(clamped * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Samples up to `options.limit` distinct cards from `rootDeck` according to `options.policy`
 * and optional include/exclude deck filters.
 */
export function sampleCardsFromDeckTree<TCard>(
  rootDeck: DeckLike<TCard>,
  options: SampleOptions
): SampleResult<TCard> {
  const limit = Math.max(0, Math.floor(options.limit));
  const rng = options.rng ?? Math.random;

  const { cards, matchedDeckPaths } = collectEligibleCards(
    rootDeck,
    options.includeDecks,
    options.excludeDecks
  );

  const duePool = cards.filter((c) => c.isDue);
  const newPool = cards.filter((c) => !c.isDue);

  let chosen: CollectedCard<TCard>[] = [];

  if (limit > 0) {
    switch (options.policy) {
      case "due-first-random": {
        const shuffledDue = fisherYatesShuffle(duePool, rng);
        const takeDue = shuffledDue.slice(0, limit);
        const remainingSlots = limit - takeDue.length;
        const takeNew =
          remainingSlots > 0
            ? fisherYatesShuffle(newPool, rng).slice(0, remainingSlots)
            : [];
        chosen = takeDue.concat(takeNew);
        break;
      }
      case "mixed-random": {
        chosen = fisherYatesShuffle(cards, rng).slice(0, limit);
        break;
      }
      case "due-only": {
        chosen = fisherYatesShuffle(duePool, rng).slice(0, limit);
        break;
      }
      case "new-only": {
        chosen = fisherYatesShuffle(newPool, rng).slice(0, limit);
        break;
      }
    }
  }

  const selectedCards = chosen.map((c) => c.card);
  const selectedSet = new Set<TCard>(selectedCards);
  let dueSelectedCount = 0;
  let newSelectedCount = 0;
  for (const item of chosen) {
    if (item.isDue) dueSelectedCount++;
    else newSelectedCount++;
  }

  return {
    selectedCards,
    selectedSet,
    dueSelectedCount,
    newSelectedCount,
    availableDueCount: duePool.length,
    availableNewCount: newPool.length,
    matchedDeckPaths,
  };
}

/**
 * Removes subdecks that contain zero cards directly or in any descendant.
 * Mutates `deck.subdecks` in place on an already-cloned deck tree.
 */
export function pruneEmptySubdecks<TCard>(deck: DeckLike<TCard>): boolean {
  const nonEmptyChildren: DeckLike<TCard>[] = [];
  for (const sub of deck.subdecks) {
    if (pruneEmptySubdecks(sub)) {
      nonEmptyChildren.push(sub);
    }
  }
  deck.subdecks = nonEmptyChildren;
  return (
    deck.dueRepItems.length > 0 ||
    deck.newRepItems.length > 0 ||
    deck.subdecks.length > 0
  );
}

/**
 * Clones `sourceDeck` via its own `copyWithRepItemFilter` (preserving the exact concrete SR Deck
 * prototype and live Card object references), retaining only cards in `selectedSet`, and prunes
 * empty subdecks.
 *
 * When deck filters are provided, cards that also exist in a non-allowed deck are only kept in
 * allowed decks so deck stats and counts stay accurate.
 */
export function buildBoundedDeckTree<TCard, TDeck extends DeckLike<TCard>>(
  sourceDeck: TDeck,
  selectedSet: ReadonlySet<TCard>,
  includeDecks: string[] = [],
  excludeDecks: string[] = []
): TDeck {
  const cloned = sourceDeck.copyWithRepItemFilter((card) =>
    selectedSet.has(card)
  ) as TDeck;

  const hasFilters =
    includeDecks.some((d) => normalizeDeckPath(d).length > 0) ||
    excludeDecks.some((d) => normalizeDeckPath(d).length > 0);

  if (hasFilters) {
    const stripDisallowed = (node: DeckLike<TCard>, parentPath: string): void => {
      const currentPath =
        node.parent === null
          ? ""
          : parentPath
            ? `${parentPath}/${node.deckName}`
            : node.deckName;

      if (!isDeckAllowed(currentPath, includeDecks, excludeDecks)) {
        node.dueRepItems = [];
        node.newRepItems = [];
      }

      for (const sub of node.subdecks) {
        stripDisallowed(sub, currentPath);
      }
    };
    stripDisallowed(cloned, "");
  }

  pruneEmptySubdecks(cloned);
  return cloned;
}
