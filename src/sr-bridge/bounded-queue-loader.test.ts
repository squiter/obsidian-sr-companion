import { describe, expect, it, vi } from "vitest";
import { BoundedReviewQueueLoader } from "./bounded-queue-loader";
import {
  SR_REVIEW_MODE,
  SRCard,
  SRDeck,
  SRDeckStats,
  SRInternalReviewQueueLoader,
  SRPluginInstance,
  SRReviewSequencer,
  SRTopicPath,
} from "./types";

class FakeTopicPath implements SRTopicPath {
  constructor(public path: string[]) {}
  get hasPath(): boolean {
    return this.path.length > 0;
  }
  clone(): SRTopicPath {
    return new FakeTopicPath(this.path.slice());
  }
}

class FakeSRDeck implements SRDeck {
  newRepItems: SRCard[] = [];
  dueRepItems: SRCard[] = [];
  subdecks: FakeSRDeck[] = [];

  constructor(
    public deckName: string,
    public parent: FakeSRDeck | null = null
  ) {}

  addSubdeck(name: string): FakeSRDeck {
    const child = new FakeSRDeck(name, this);
    this.subdecks.push(child);
    return child;
  }

  getTopicPath(): SRTopicPath {
    const parts: string[] = [];
    const walk = (node: FakeSRDeck | null) => {
      if (!node || !node.parent) return;
      walk(node.parent);
      parts.push(node.deckName);
    };
    walk(this);
    return new FakeTopicPath(parts);
  }

  getDeck(topicPath: SRTopicPath): SRDeck | null {
    const find = (node: FakeSRDeck, idx: number): SRDeck | null => {
      if (idx >= topicPath.path.length) return node;
      const next = node.subdecks.find((d) => d.deckName === topicPath.path[idx]);
      return next ? find(next, idx + 1) : null;
    };
    return find(this, 0);
  }

  getDistinctRepItemCount(listType: number, includeSubdecks: boolean): number {
    const set = new Set<SRCard>();
    const visit = (d: FakeSRDeck) => {
      if (listType === 0 || listType === 2) d.newRepItems.forEach((c) => set.add(c));
      if (listType === 1 || listType === 2) d.dueRepItems.forEach((c) => set.add(c));
      if (includeSubdecks) d.subdecks.forEach(visit);
    };
    visit(this);
    return set.size;
  }

  copyWithRepItemFilter(
    predicate: (card: SRCard) => boolean,
    parent: SRDeck | null = null
  ): SRDeck {
    const copy = new FakeSRDeck(this.deckName, parent as FakeSRDeck | null);
    copy.newRepItems = this.newRepItems.filter(predicate);
    copy.dueRepItems = this.dueRepItems.filter(predicate);
    for (const sub of this.subdecks) {
      copy.subdecks.push(sub.copyWithRepItemFilter(predicate, copy) as FakeSRDeck);
    }
    return copy;
  }
}

function makeCard(id: string): SRCard {
  return {
    front: `Q:${id}`,
    back: `A:${id}`,
    question: {
      topicPathList: { list: [] },
      note: { filePath: `${id}.md` },
    },
  };
}

function createFakeSequencer(): SRReviewSequencer {
  let original!: SRDeck;
  let remaining!: SRDeck;

  const sequencer: SRReviewSequencer = {
    get originalDeckTree() {
      return original;
    },
    get remainingDeckTree() {
      return remaining;
    },
    set remainingDeckTree(v: SRDeck) {
      remaining = v;
    },
    hasCurrentCard: true,
    currentCard: null,
    currentDeck: null,
    cardSequencer: {
      iteratorOrder: { deckOrder: 0, repItemOrder: 2 },
      setBaseDeck: vi.fn(),
    },
    setDeckTree(orig: SRDeck, rem: SRDeck) {
      original = orig;
      remaining = rem;
    },
    setCurrentDeck: vi.fn(),
    getDeckStats(topicPath: SRTopicPath): SRDeckStats {
      const remDeck = remaining.getDeck(topicPath)!;
      const total = original.getDeck(topicPath)!.getDistinctRepItemCount(2, true);
      const due = remDeck.getDistinctRepItemCount(1, true);
      const nw = remDeck.getDistinctRepItemCount(0, true);
      const dueSelf = remDeck.getDistinctRepItemCount(1, false);
      const newSelf = remDeck.getDistinctRepItemCount(0, false);
      return {
        totalCount: total,
        dueCount: due,
        newCount: nw,
        cardsInQueueCount: due + nw,
        dueCardsInQueueOfThisDeckCount: dueSelf,
        newCardsInQueueOfThisDeckCount: newSelf,
        cardsInQueueOfThisDeckCount: dueSelf + newSelf,
        subDecksInQueueOfThisDeckCount: 2,
        decksInQueueOfThisDeckCount: 2,
      };
    },
    getSubDecksWithCardsInQueue(deck: SRDeck): SRDeck[] {
      const out: SRDeck[] = [];
      for (const sub of deck.subdecks) {
        out.push(...sequencer.getSubDecksWithCardsInQueue(sub));
        if (sub.getDistinctRepItemCount(2, false) > 0) out.push(sub);
      }
      return out;
    },
    processReview: vi.fn(async () => {}),
  };

  return sequencer;
}

describe("BoundedReviewQueueLoader", () => {
  it("builds a bounded N-card sequencer with random order and one-shot root auto-start", async () => {
    const root = new FakeSRDeck("Root", null);
    const go = root.addSubdeck("go");
    const rego = root.addSubdeck("rego");
    const c1 = makeCard("go-1");
    const c2 = makeCard("rego-1");
    const c3 = makeCard("rego-2");
    go.dueRepItems.push(c1);
    rego.dueRepItems.push(c2, c3);

    const sync = vi.fn(async () => {});
    const fakeSeq = createFakeSequencer();

    const templateLoader = {
      getSingleNote: () => null,
      getReviewMode: () => SR_REVIEW_MODE.Review,
      setReviewMode: vi.fn(),
      loadReviewQueue: vi.fn(),
      getPreparedReviewSequencer: vi.fn((orig: SRDeck, rem: SRDeck) => {
        fakeSeq.setDeckTree(orig, rem);
        return { reviewSequencer: fakeSeq, mode: SR_REVIEW_MODE.Review };
      }),
    } as unknown as SRInternalReviewQueueLoader;

    const srPlugin = {
      isDataManagerLoaded: () => true,
      dataManager: {
        syncLock: false,
        osrCore: { reviewableDeckTree: root, remainingDeckTree: root },
        data: { settings: {} },
        sync,
      },
      uiManager: {},
    } as unknown as SRPluginInstance;

    const loader = new BoundedReviewQueueLoader(
      srPlugin,
      templateLoader,
      {
        limit: 2,
        policy: "due-first-random",
        includeDecks: [],
        excludeDecks: [],
        autoStartSession: true,
        respectOpenInNewTab: true,
        sessionTitle: "Random session (2)",
      },
      {
        selectedCards: [c1, c2],
        selectedSet: new Set([c1, c2]),
        dueSelectedCount: 2,
        newSelectedCount: 0,
        availableDueCount: 3,
        availableNewCount: 0,
        matchedDeckPaths: ["go", "rego"],
      }
    );

    const sequencer = await loader.loadReviewQueue();

    // First open uses initial sample without re-syncing
    expect(sync).not.toHaveBeenCalled();
    // Forces cross-deck random order (EveryCardRandomDeckAndCard = 4)
    expect(fakeSeq.cardSequencer.iteratorOrder.repItemOrder).toBe(4);
    expect(sequencer.originalDeckTree.deckName).toBe("Random session (2)");
    expect(sequencer.originalDeckTree.getDistinctRepItemCount(2, true)).toBe(2);
    // Original source tree untouched
    expect(root.getDistinctRepItemCount(2, true)).toBe(3);

    // Simulates SR ContentManager.open() auto-start check:
    const openSubdecks = sequencer.getSubDecksWithCardsInQueue(sequencer.originalDeckTree);
    expect(openSubdecks).toHaveLength(1);
    expect(openSubdecks[0]).toBe(sequencer.originalDeckTree);

    const openStats = sequencer.getDeckStats(openSubdecks[0].getTopicPath());
    expect(openStats.cardsInQueueOfThisDeckCount).toBe(2);

    // Subsequent calls behave normally (no longer intercepted)
    const normalSubdecks = sequencer.getSubDecksWithCardsInQueue(sequencer.originalDeckTree);
    expect(normalSubdecks.map((d) => d.deckName).sort()).toEqual(["go", "rego"]);

    // Subsequent loadReviewQueue (e.g. session finished) triggers a fresh sync
    await loader.loadReviewQueue();
    expect(sync).toHaveBeenCalledTimes(1);
  });
});
