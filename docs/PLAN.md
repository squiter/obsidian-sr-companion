# `obsidian-sr-companion` — Architecture & Implementation Plan

> Lightweight companion plugin for [`obsidian-spaced-repetition`](https://github.com/st3v3nmw/obsidian-spaced-repetition) adding bounded N-card random review sessions and Obsidian-native (Bases-ready) review telemetry.

---

## Why this plugin exists

`obsidian-spaced-repetition` (latest `1.15.4` as of Dec 2026) intentionally stays focused on in-note flashcards, and its upstream daily-limit requests (`#174`, `#505`, `#1561`) have no active PRs. Existing alternatives (like Flashcard Studio) are full standalone plugins with heavy UIs.

This plugin keeps `obsidian-spaced-repetition` as the single source of truth for parsing, scheduling (`<!--SR:...-->` / FSRS / SM-2), and rendering cards, while adding two focused capabilities:

1. **Milestone 1 — Bounded Random Sessions ("Start N-card random session")** *(shipped)*
2. **Milestone 2 — Conflict-Free Review Log & Native Statistics Dashboard** *(in progress)*
3. **Milestone 3 — Open-Source Polish & Community Plugin Release**

---

## Upstream Integration Surface (Verified against SR `v1.15.4`)

Inspected `.obsidian/plugins/obsidian-spaced-repetition/main.js` (`v1.15.4`):

- Live instance: `app.plugins.plugins["obsidian-spaced-repetition"]`
- Sync & deck trees:
  - `await sr.dataManager.sync()` (check `!sr.dataManager.syncLock`)
  - `sr.dataManager.osrCore.reviewableDeckTree` (full deck tree)
  - `sr.dataManager.osrCore.remainingDeckTree` (currently due + new cards)
  - `sr.dataManager.osrCore.questionPostponementList`
  - `sr.dataManager.osrCore.dueDateFlashcardHistogram`
- Review launch path (`sr.uiManager.openDeckContainer(mode, singleNote)`):
  - Instantiates a `ReviewQueueLoader` whose `loadReviewQueue()` returns a `FlashcardReviewSequencer`.
  - Passes that loader to `sr.uiManager.openFlashcardModal(reviewQueueLoader)` (or `sr.uiManager.tabViewManager.openSRTabView(reviewQueueLoader)` when `openViewInNewTab` is enabled).
  - **Key insight:** Both `SRModalView` and `SRTabView` only depend on the duck-typed `reviewQueueLoader` contract (`loadReviewQueue()`, `getReviewMode()`, `setReviewMode()`, `getSingleNote()`).
  - That means our companion can pass a **custom `BoundedReviewQueueLoader`** directly into `openFlashcardModal` / `openSRTabView` **without mutating SR's global deck tree or patching `main.js` on disk**.
  - Inside `BoundedReviewQueueLoader.loadReviewQueue()`:
    1. Sync SR (`await sr.dataManager.sync()`).
    2. Clone `remainingDeckTree` (or build a fresh sub-tree containing only the *N* sampled `Card` references — preserving the exact live `Question` and `Note` references so `DataStore.getInstance().writeSchedule(question)` writes real scheduling updates back to the user's Markdown notes!).
    3. Return a `FlashcardReviewSequencer` configured with `EveryCardRandomDeckAndCard` (or user's chosen order) backed by that N-card deck tree.
    4. Bonus: if the user clicks into the session, auto-start the root deck immediately so they land directly on card 1 of *N* (with SR's own `"1 / 10"` progress info bar working natively!).

> **Important design verification for M1:** Verify during M1 spike that `Deck.clone()` / pruning keeps the original `Card` → `Question` → `Note` object references intact so scheduling writes persist to disk, and verify behavior when a card is answered `Again` (requeued within the same 10-card session) or `Hard`/`Good`/`Easy`.

---

## Milestone 1: Bounded Random Review Sessions (MVP)

### User-facing features
- **Command:** `SR Companion: Start random session (N cards)` — immediately opens SR's native review modal/tab with *N* randomly sampled cards.
- **Command:** `SR Companion: Start custom session...` — quick prompt modal to pick session size (e.g., 5 / 10 / 20 / custom) and optional deck filter (All decks or a specific `#flashcards/...` subtree) + sampling policy.
- **Optional ribbon icon:** one-click launch of the default N-card random session (toggleable in settings).
- **Settings:**
  - `defaultSessionSize`: number (default `10`)
  - `samplingPolicy`:
    - `due-first-random` (default): pick randomly from due cards first, fill remaining slots randomly from new cards
    - `mixed-random`: pick uniformly at random from all due + new cards
    - `new-only` / `due-only`
  - `includeDecks` / `excludeDecks` (optional deck filters)
  - `autoStartSession`: skip the deck-picker screen and jump straight to card 1 of *N* (default `true`)
  - `respectOpenInNewTab`: follow SR's own modal vs tab setting (default `true`)

### Technical tasks
- [ ] Scaffold TypeScript + `esbuild` + `vitest` + `eslint` Obsidian plugin repo (`manifest.json`, `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `versions.json`).
- [ ] Implement `src/sr-bridge/`:
  - Detect installed/enabled `obsidian-spaced-repetition` plugin and validate required runtime hooks.
  - Extract `Deck` / `Card` references and launch SR's modal or tab view with a `BoundedReviewQueueLoader`.
- [ ] Implement `src/session/sampler.ts` (pure TS + unit tests):
  - Collect unique cards across decks (deduplicating cards that belong to multiple tags/decks).
  - Apply deck include/exclude filters.
  - Sample up to *N* cards via Fisher–Yates under the configured `samplingPolicy`.
  - Prune a cloned `Deck` tree to retain only the sampled cards.
- [ ] Implement `src/main.ts` & `src/settings.ts` (commands, custom-size modal, settings tab).
- [ ] Verify end-to-end in local Obsidian vault:
  - Session displays `N` cards total.
  - Answering `Good`/`Easy`/`Hard` writes `<!--SR:...-->` schedule to the source note and decrements remaining count.
  - Answering `Again` requeues inside the session without exceeding *N* unique cards.
  - Closing mid-session or finishing cleanly restores normal SR behavior (`Review Flashcards` still shows full queue).

---

## Milestone 2: Conflict-Free Review Log & Native Statistics Dashboard

### Goal
Capture every `obsidian-spaced-repetition` review cleanly (both bounded companion sessions and SR's native reviews) into a conflict-free, hidden append-only event log, and render a crisp, zero-dependency Obsidian **Statistics** tab using native HTML + inline SVG.

### Architecture

1. **Storage (`src/telemetry/review-log-store.ts`, `src/telemetry/device-id.ts`):**
   - Inspired by Flashcard Studio's per-device monthly append-only log design.
   - Default directory: `.obsidian/plugins/sr-companion/review-logs/` (hidden from Obsidian's File Explorer, Quick Switcher, Search, and Graph — zero vault clutter; optional custom vault folder override in Settings).
   - File naming: `<YYYY-MM> <device-id>.jsonl` (e.g. `2026-12 mac-a4f1.jsonl`). Each device stores its random `device-id` in per-vault `localStorage` and only appends to its own files → **zero multi-device sync conflicts**.
   - Schema per line (Anki-normalized rating `1=Again, 2=Hard, 3=Good, 4=Easy`, `0=Reset`):
     `{"t":1766000000000,"r":3,"k":1,"n":1,"ivl":4,"li":0,"ms":8400,"dk":"flashcards/go","f":"path/to/note.md"}`
2. **Universal Review Hook (`src/sr-bridge/review-hook.ts`):**
   - Reversible runtime wrapper on `sr.uiManager.setContentManager(contentManager)` (restored unconditionally in `onunload()`).
   - Measures per-card study time (capped at configurable `idleCapSeconds`, default `120s`), captures pre-answer state (`wasNew`, `prevInterval`, deck & note path), awaits SR's `_processReview`, reads `newInterval`, and appends one event line.
3. **Pure Stats Engine (`src/telemetry/stats.ts` + unit tests):**
   - KPI summary: reviews today (+ new today), 30-day retention %, current & longest day streak, study time.
   - Daily review bar series (`7d` / `30d` / `90d` / `all`), 16-week activity heatmap, answer rating breakdown, and per-deck mastery + 30-day retention table (combining SR's live `reviewableDeckTree` with log history).
4. **Native Statistics Tab (`src/ui/statistics-view.ts`):**
   - Standard Obsidian `ItemView` opened via `SR Companion: Open statistics`.
   - Zero third-party chart libraries; pure HTML + SVG styled with Obsidian's CSS variables so it works cleanly in Default, Primary, light, dark, desktop, and mobile.
   - Deck filter + time range switcher + 1-click "Study" button on every deck row.

---

## Milestone 3: Open-Source Release & Community Plugin Readiness

- [ ] Clean README with GIF/screenshots, installation instructions (BRAT + Community Plugins), and Bases setup guide.
- [ ] GitHub Actions CI: `typecheck` + `lint` + `vitest` + `build` on every PR; automated release workflow attaching `main.js`, `manifest.json`, `styles.css` on git tag.
- [ ] `LICENSE` (MIT) and `CONTRIBUTING.md`.
- [ ] Verify desktop + mobile compatibility (`isDesktopOnly: false`) and Obsidian Plugin Guidelines compliance.
- [ ] Submit PR to `obsidianmd/obsidian-releases` (optional, once happy with daily use).

---

## Suggested Repository Layout

```text
obsidian-sr-companion/
├── AGENTS.md
├── README.md
├── LICENSE
├── docs/
│   └── PLAN.md
├── src/
│   ├── main.ts
│   ├── settings.ts
│   ├── sr-bridge/
│   │   ├── types.ts
│   │   ├── adapter.ts
│   │   └── bounded-queue-loader.ts
│   ├── session/
│   │   ├── sampler.ts
│   │   └── sampler.test.ts
│   └── telemetry/
│       ├── aggregator.ts
│       ├── aggregator.test.ts
│       └── daily-log-writer.ts
├── manifest.json
├── versions.json
├── package.json
├── tsconfig.json
├── esbuild.config.mjs
└── vitest.config.ts
```
