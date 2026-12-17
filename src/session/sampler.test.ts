import { describe, expect, it } from "vitest";
import {
  buildBoundedDeckTree,
  collectEligibleCards,
  DeckLike,
  fisherYatesShuffle,
  isDeckAllowed,
  listActiveDeckPaths,
  matchesDeckPrefix,
  normalizeDeckPath,
  parseDeckFilterList,
  sampleCardsFromDeckTree,
} from "./sampler";

interface FakeCard {
  id: string;
}

class FakeDeck implements DeckLike<FakeCard> {
  deckName: string;
  parent: FakeDeck | null;
  newRepItems: FakeCard[] = [];
  dueRepItems: FakeCard[] = [];
  subdecks: FakeDeck[] = [];

  constructor(deckName: string, parent: FakeDeck | null = null) {
    this.deckName = deckName;
    this.parent = parent;
  }

  addSubdeck(name: string): FakeDeck {
    const child = new FakeDeck(name, this);
    this.subdecks.push(child);
    return child;
  }

  copyWithRepItemFilter(
    predicate: (card: FakeCard) => boolean,
    parent: FakeDeck | null = null
  ): FakeDeck {
    const copy = new FakeDeck(this.deckName, parent);
    copy.newRepItems = this.newRepItems.filter(predicate);
    copy.dueRepItems = this.dueRepItems.filter(predicate);
    for (const sub of this.subdecks) {
      copy.subdecks.push(sub.copyWithRepItemFilter(predicate, copy));
    }
    return copy;
  }
}

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function buildSampleTree() {
  const root = new FakeDeck("Root", null);
  const flashcards = root.addSubdeck("flashcards");
  const go = flashcards.addSubdeck("go");
  const goConcurrency = go.addSubdeck("concurrency");
  const golang = flashcards.addSubdeck("golang");
  const rego = flashcards.addSubdeck("rego");
  const empty = flashcards.addSubdeck("empty");

  const d1: FakeCard = { id: "due-go-1" };
  const d2: FakeCard = { id: "due-go-2" };
  const d3: FakeCard = { id: "due-rego-1" };
  const dShared: FakeCard = { id: "due-shared" };
  const n1: FakeCard = { id: "new-go-1" };
  const n2: FakeCard = { id: "new-conc-1" };
  const n3: FakeCard = { id: "new-golang-1" };
  const n4: FakeCard = { id: "new-rego-1" };

  go.dueRepItems.push(d1, d2, dShared);
  go.newRepItems.push(n1);
  goConcurrency.newRepItems.push(n2);
  golang.newRepItems.push(n3);
  rego.dueRepItems.push(d3, dShared); // dShared belongs to both go & rego
  rego.newRepItems.push(n4);

  void empty;
  return { root, cards: { d1, d2, d3, dShared, n1, n2, n3, n4 } };
}

describe("deck path normalization and prefix matching", () => {
  it("normalizes leading hashes, slashes, whitespace, and case", () => {
    expect(normalizeDeckPath(" #Flashcards/Go/ ")).toBe("flashcards/go");
    expect(normalizeDeckPath("///flashcards/rego///")).toBe("flashcards/rego");
  });

  it("parses comma and newline separated deck filter lists", () => {
    expect(parseDeckFilterList("#flashcards/go, flashcards/rego\n  /flashcards/aws/ ")).toEqual([
      "flashcards/go",
      "flashcards/rego",
      "flashcards/aws",
    ]);
  });

  it("matches exact deck or subdeck without matching sibling prefix collisions", () => {
    expect(matchesDeckPrefix("flashcards/go", "flashcards/go")).toBe(true);
    expect(matchesDeckPrefix("flashcards/go/concurrency", "flashcards/go")).toBe(true);
    expect(matchesDeckPrefix("flashcards/golang", "flashcards/go")).toBe(false);
  });

  it("applies include and exclude filters with exclude winning over include", () => {
    expect(
      isDeckAllowed("flashcards/go/concurrency", ["flashcards/go"], ["flashcards/go/concurrency"])
    ).toBe(false);
    expect(isDeckAllowed("flashcards/go", ["flashcards/go"], ["flashcards/go/concurrency"])).toBe(
      true
    );
    expect(isDeckAllowed("flashcards/golang", ["flashcards/go"], [])).toBe(false);
  });
});

describe("collectEligibleCards & listActiveDeckPaths", () => {
  it("deduplicates cards present across multiple decks", () => {
    const { root } = buildSampleTree();
    const { cards } = collectEligibleCards(root);
    // 4 unique due (d1, d2, d3, dShared) + 4 unique new (n1, n2, n3, n4) = 8
    expect(cards).toHaveLength(8);
    const shared = cards.find((c) => c.card.id === "due-shared");
    expect(shared?.deckPaths).toEqual(["flashcards/go", "flashcards/rego"]);
  });

  it("lists only non-empty deck paths sorted alphabetically", () => {
    const { root } = buildSampleTree();
    expect(listActiveDeckPaths(root)).toEqual([
      "flashcards",
      "flashcards/go",
      "flashcards/go/concurrency",
      "flashcards/golang",
      "flashcards/rego",
    ]);
  });
});

describe("fisherYatesShuffle", () => {
  it("does not mutate input and produces deterministic output for a fixed RNG", () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const run1 = fisherYatesShuffle(input, makeSeededRng(42));
    const run2 = fisherYatesShuffle(input, makeSeededRng(42));
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(run1).toEqual(run2);
    expect(run1.slice().sort((a, b) => a - b)).toEqual(input);
    expect(run1).not.toEqual(input);
  });
});

describe("sampleCardsFromDeckTree", () => {
  it("due-first-random takes due cards first and fills remaining slots from new cards", () => {
    const { root } = buildSampleTree();
    const res = sampleCardsFromDeckTree(root, {
      limit: 6,
      policy: "due-first-random",
      rng: makeSeededRng(7),
    });
    expect(res.selectedCards).toHaveLength(6);
    expect(res.dueSelectedCount).toBe(4);
    expect(res.newSelectedCount).toBe(2);
    expect(res.availableDueCount).toBe(4);
    expect(res.availableNewCount).toBe(4);
  });

  it("due-first-random caps at limit when due cards exceed limit", () => {
    const { root } = buildSampleTree();
    const res = sampleCardsFromDeckTree(root, {
      limit: 2,
      policy: "due-first-random",
      rng: makeSeededRng(99),
    });
    expect(res.selectedCards).toHaveLength(2);
    expect(res.dueSelectedCount).toBe(2);
    expect(res.newSelectedCount).toBe(0);
  });

  it("due-only and new-only restrict selection strictly to that bucket", () => {
    const { root } = buildSampleTree();
    const dueOnly = sampleCardsFromDeckTree(root, {
      limit: 10,
      policy: "due-only",
      rng: makeSeededRng(1),
    });
    expect(dueOnly.selectedCards).toHaveLength(4);
    expect(dueOnly.newSelectedCount).toBe(0);

    const newOnly = sampleCardsFromDeckTree(root, {
      limit: 10,
      policy: "new-only",
      rng: makeSeededRng(1),
    });
    expect(newOnly.selectedCards).toHaveLength(4);
    expect(newOnly.dueSelectedCount).toBe(0);
  });

  it("mixed-random draws uniformly across due and new cards", () => {
    const { root } = buildSampleTree();
    const res = sampleCardsFromDeckTree(root, {
      limit: 4,
      policy: "mixed-random",
      rng: makeSeededRng(12345),
    });
    expect(res.selectedCards).toHaveLength(4);
    expect(res.dueSelectedCount + res.newSelectedCount).toBe(4);
    expect(res.selectedSet.size).toBe(4);
  });

  it("respects includeDecks and excludeDecks without matching sibling prefixes", () => {
    const { root } = buildSampleTree();
    const res = sampleCardsFromDeckTree(root, {
      limit: 20,
      policy: "mixed-random",
      includeDecks: ["#flashcards/go"],
      excludeDecks: ["flashcards/go/concurrency"],
      rng: makeSeededRng(5),
    });
    const ids = res.selectedCards.map((c) => c.id).sort();
    expect(ids).toEqual(["due-go-1", "due-go-2", "due-shared", "new-go-1"]);
  });

  it("handles zero or negative limits cleanly", () => {
    const { root } = buildSampleTree();
    expect(
      sampleCardsFromDeckTree(root, { limit: 0, policy: "due-first-random" }).selectedCards
    ).toEqual([]);
    expect(
      sampleCardsFromDeckTree(root, { limit: -5, policy: "due-first-random" }).selectedCards
    ).toEqual([]);
  });
});

describe("buildBoundedDeckTree", () => {
  it("preserves exact live card references, prunes empty decks, and never mutates source tree", () => {
    const { root, cards } = buildSampleTree();
    const selected = new Set<FakeCard>([cards.d1, cards.n2]);

    const bounded = buildBoundedDeckTree(root, selected);

    // Original untouched
    expect(root.subdecks[0].subdecks).toHaveLength(4); // go, golang, rego, empty

    // Bounded only keeps flashcards -> go -> concurrency
    expect(bounded.subdecks).toHaveLength(1);
    const flashcards = bounded.subdecks[0];
    expect(flashcards.deckName).toBe("flashcards");
    expect(flashcards.subdecks).toHaveLength(1);
    const go = flashcards.subdecks[0];
    expect(go.deckName).toBe("go");
    expect(go.dueRepItems).toHaveLength(1);
    expect(go.dueRepItems[0]).toBe(cards.d1); // exact reference preserved!
    expect(go.newRepItems).toHaveLength(0);
    expect(go.subdecks).toHaveLength(1);
    expect(go.subdecks[0].deckName).toBe("concurrency");
    expect(go.subdecks[0].newRepItems[0]).toBe(cards.n2);
  });

  it("strips multi-deck cards from disallowed decks when deck filters are active", () => {
    const { root, cards } = buildSampleTree();
    const selected = new Set<FakeCard>([cards.dShared]);

    const bounded = buildBoundedDeckTree(root, selected, ["flashcards/go"], []);

    const subdeckNames = bounded.subdecks[0].subdecks.map((d) => d.deckName);
    expect(subdeckNames).toEqual(["go"]);
    expect(bounded.subdecks[0].subdecks[0].dueRepItems[0]).toBe(cards.dShared);
  });
});
