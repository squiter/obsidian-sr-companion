import type { PluginManifest, TFile } from "obsidian";
import type { DeckLike, SampleResult, SamplingPolicy } from "../session/sampler";

export const SR_PLUGIN_ID = "obsidian-spaced-repetition";
export const SR_COMMUNITY_URL = `obsidian://show-plugin?id=${SR_PLUGIN_ID}`;

/** Narrow structural view of Obsidian's internal community plugin manager (`app.plugins`). */
export interface ObsidianPluginManager {
  manifests?: Record<string, PluginManifest | undefined>;
  enabledPlugins?: Set<string>;
  plugins?: Record<string, unknown>;
  enablePluginAndSave?: (id: string) => Promise<void>;
}

/** Matches SR's FlashcardReviewMode enum (0 = Cram, 1 = Review). */
export const SR_REVIEW_MODE = {
  Cram: 0,
  Review: 1,
} as const;

export type SRReviewMode = (typeof SR_REVIEW_MODE)[keyof typeof SR_REVIEW_MODE];

/** Minimal duck-typed contract for SR's TopicPath. */
export interface SRTopicPath {
  hasPath: boolean;
  path: string[];
  clone(): SRTopicPath;
}

/** Minimal duck-typed contract for SR's CardScheduleInfo. */
export interface SRCardScheduleInfo {
  interval?: number;
  ease?: number;
  dueDateAsUnix?: number;
}

/** Minimal duck-typed contract for SR's Card / RepetitionItem. */
export interface SRCard {
  front: string;
  back: string;
  hasSchedule?: boolean;
  scheduleInfo?: SRCardScheduleInfo | null;
  question: {
    topicPathList: { list: SRTopicPath[] };
    note: { filePath: string; file?: TFile };
  };
}

/** Minimal duck-typed contract for SR's Deck node. */
export interface SRDeck extends DeckLike<SRCard> {
  deckName: string;
  parent: SRDeck | null;
  newRepItems: SRCard[];
  dueRepItems: SRCard[];
  subdecks: SRDeck[];
  getTopicPath(): SRTopicPath;
  getDeck(topicPath: SRTopicPath): SRDeck | null;
  getDistinctRepItemCount(repItemListType: number, includeSubdeckCounts: boolean): number;
  copyWithRepItemFilter(
    predicate: (card: SRCard) => boolean,
    parent?: SRDeck | null
  ): SRDeck;
}

/** Minimal duck-typed contract for SR's DeckStats. */
export interface SRDeckStats {
  totalCount: number;
  dueCount: number;
  newCount: number;
  cardsInQueueCount: number;
  dueCardsInQueueOfThisDeckCount: number;
  newCardsInQueueOfThisDeckCount: number;
  cardsInQueueOfThisDeckCount: number;
  subDecksInQueueOfThisDeckCount: number;
  decksInQueueOfThisDeckCount: number;
}

/** Minimal duck-typed contract for SR's FlashcardReviewSequencer. */
export interface SRReviewSequencer {
  readonly originalDeckTree: SRDeck;
  remainingDeckTree: SRDeck;
  readonly reviewMode?: SRReviewMode;
  readonly hasCurrentCard: boolean;
  readonly currentCard: SRCard | null;
  readonly currentDeck: SRDeck | null;
  cardSequencer: {
    iteratorOrder: {
      deckOrder: number;
      repItemOrder: number;
    };
    setBaseDeck(baseDeck: SRDeck): void;
  };
  setDeckTree(originalDeckTree: SRDeck, remainingDeckTree: SRDeck): void;
  setCurrentDeck(topicPath: SRTopicPath): void;
  skipCurrentCard?(): void;
  deleteCurrentCard?(): void;
  getDeckStats(topicPath: SRTopicPath): SRDeckStats;
  getSubDecksWithCardsInQueue(deck: SRDeck): SRDeck[];
  processReview(response: number): Promise<void>;
}

/** Duck-typed contract consumed by SRModalView, SRTabView, and ContentManager. */
export interface SRReviewQueueLoader {
  getSingleNote(): TFile | null;
  getReviewMode(): SRReviewMode;
  setReviewMode(reviewMode: SRReviewMode): void;
  loadReviewQueue(): Promise<SRReviewSequencer>;
}

/** Minimal duck-typed contract for SR's internal ReviewQueueLoader prototype. */
export interface SRInternalReviewQueueLoader extends SRReviewQueueLoader {
  getPreparedReviewSequencer(
    fullDeckTree: SRDeck,
    remainingDeckTree: SRDeck,
    reviewMode: SRReviewMode
  ): { reviewSequencer: SRReviewSequencer; mode: SRReviewMode };
}

export interface SRSettings {
  openViewInNewTab?: boolean;
  openViewInNewTabMobile?: boolean;
  flashcardCardOrder?: string;
  flashcardDeckOrder?: string;
}

export interface SROsrCore {
  reviewableDeckTree: SRDeck | null;
  remainingDeckTree: SRDeck | null;
}

export interface SRDataManager {
  syncLock: boolean;
  osrCore: SROsrCore | null;
  data: { settings: SRSettings };
  sync(): Promise<void>;
}

export interface SRTabViewManager {
  reviewQueueLoader: SRReviewQueueLoader | null;
  openSRTabView(reviewQueueLoader: SRReviewQueueLoader): Promise<void>;
  closeAllTabViews(): void;
}

export interface SRContentManager {
  reviewQueueLoader: SRReviewQueueLoader;
  reviewMode?: SRReviewMode;
  reviewSequencer?: SRReviewSequencer | null;
  sessionData?: {
    cardData?: { currentCard?: SRCard | null };
    deckData?: { currentDeck?: SRDeck | null };
    currentNote?: { filePath?: string };
  } | null;
  open(): Promise<void>;
  close(): void;
  _reviewDeck?(deck: SRDeck): Promise<void>;
  _showNextCard?(): Promise<void>;
  _processReview?(response: number): Promise<void>;
}

export interface SRUIManager {
  contentManager: SRContentManager | null;
  tabViewManager: SRTabViewManager;
  settingsManager: { settings: SRSettings };
  setContentManager?(contentManager: SRContentManager): void;
  openDeckContainer(mode: SRReviewMode, singleNote?: TFile): Promise<void>;
  openFlashcardModal(reviewQueueLoader: SRReviewQueueLoader): void;
  focusObsidianWindow?(): void;
}

export interface SRPluginInstance {
  isInitialized?: boolean;
  manifest?: { version?: string; name?: string };
  isDataManagerLoaded(): boolean;
  isUiManagerLoaded?(): boolean;
  dataManager: SRDataManager;
  uiManager: SRUIManager;
}

export type SRDependencyStatus =
  | { state: "ready"; version: string; plugin: SRPluginInstance }
  | { state: "not-installed" }
  | { state: "disabled"; version: string }
  | { state: "initializing"; version: string }
  | { state: "incompatible"; version: string; reason: string };

export interface BoundedSessionRequest {
  limit: number;
  policy: SamplingPolicy;
  includeDecks: string[];
  excludeDecks: string[];
  autoStartSession: boolean;
  respectOpenInNewTab: boolean;
  /** Optional custom deck label shown in SR's chosen-deck chip when auto-starting from root. */
  sessionTitle?: string;
}

export interface BoundedSessionLaunchOutcome {
  ok: true;
  selectedCount: number;
  dueSelectedCount: number;
  newSelectedCount: number;
  availableDueCount: number;
  availableNewCount: number;
  openedInTab: boolean;
  sample: SampleResult<SRCard>;
}

export interface BoundedSessionLaunchFailure {
  ok: false;
  reason: "sr-missing" | "sr-not-ready" | "sr-syncing" | "sr-incompatible" | "no-cards";
  message: string;
  availableDueCount?: number;
  availableNewCount?: number;
}

export type BoundedSessionResult =
  | BoundedSessionLaunchOutcome
  | BoundedSessionLaunchFailure;
