# `obsidian-sr-companion` — Architecture & Implementation Plan

> Lightweight companion plugin for [`obsidian-spaced-repetition`](https://github.com/st3v3nmw/obsidian-spaced-repetition) adding bounded N-card random review sessions and Obsidian-native (Bases-ready) review telemetry.

---

## Why this plugin exists

`obsidian-spaced-repetition` (latest `1.15.4` as of Dec 2026) intentionally stays focused on in-note flashcards, and its upstream daily-limit requests (`#174`, `#505`, `#1561`) have no active PRs. Existing alternatives (like Flashcard Studio) are full standalone plugins with heavy UIs.

This plugin keeps `obsidian-spaced-repetition` as the single source of truth for parsing, scheduling (`<!--SR:...-->` / FSRS / SM-2), and rendering cards, while adding two focused capabilities:

1. **Milestone 1 — Bounded Random Sessions ("Start N-card random session")**
2. **Milestone 2 — Obsidian-Native Review Telemetry (Daily frontmatter notes ready for Obsidian Bases)**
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

## Milestone 2: Obsidian-Native Review Telemetry (Bases-Ready)

### Goal
Capture the high-signal metrics shown in Flashcard Studio's statistics screen — **without building a bespoke dashboard UI** — by writing clean, Obsidian-native Markdown notes with YAML frontmatter so the user can view, filter, group, and chart them with **Obsidian Bases** (or Dataview).

### Target metrics (derived from reference stats screenshot)

| Metric | Source | How it's computed |
|---|---|---|
| **Reviews today** | Review hook | Total card answers recorded on `YYYY-MM-DD` |
| **New cards today** | Review hook | Answers where `!card.hasSchedule` before answering |
| **Study time (seconds / minutes)** | Review hook | Sum of per-card answer duration (capped per card, e.g. max 120s idle cap so walking away doesn't inflate study time) |
| **Retention %** | Review hook | `(hard + good + easy) / (again + hard + good + easy)` (excluding `Reset` and `Skip`) — computable per day, 30-day rolling, and all-time |
| **Answer breakdown** | Review hook | Counts of `again`, `hard`, `good`, `easy` |
| **Day streak & longest streak / days studied** | Derived from daily notes | Consecutive `YYYY-MM-DD` notes with `reviews > 0` |
| **Deck progress snapshot** (`mastered`, `seen`, `not_started`, `total`) | SR `fullDeckTree` scan at session end | `mastered` = interval ≥ 21 days (configurable threshold), `seen` = `hasSchedule`, `not_started` = `!hasSchedule` |
| **Per-deck breakdown** | Review hook + snapshot | Optional deck counts / per-deck snapshot (TBD in design step before M2 coding) |

### Storage format (initial proposal — refine before M2 implementation)

Support **two storage modes** in settings (both using `app.fileManager.processFrontMatter` so existing user content and unrelated properties are never clobbered):

1. **Existing Daily Notes mode (great if the user already keeps Daily Notes):**
   - Resolves today's daily note using Obsidian's core **Daily Notes** plugin config (or Periodic Notes / user-configured folder + date format, e.g. `Journaling/Daily/YYYY-MM-DD.md`).
   - Merges **prefixed** properties (e.g. `sr_reviews`, `sr_new_cards`, `sr_retention_pct`, `sr_study_seconds`, `sr_mastered_cards`, …) into that daily note's YAML frontmatter so they never collide with the user's existing daily-note properties (`date`, `tags`, `mood`, `type`, etc.).
   - If today's daily note does not exist yet: optionally create it from the user's Daily Note template (or wait/create minimal note, configurable).
   - Works naturally with Obsidian **Bases** by filtering `file.inFolder("Journaling/Daily")` and `sr_reviews > 0`.
2. **Dedicated stats folder mode:**
   - One standalone note per study day (`YYYY-MM-DD.md`) in a configured folder (e.g. `Flashcard Stats/`), for users who don't use Daily Notes or want study telemetry kept separate from journaling.

Using a consistent `sr_` prefix (configurable, default `sr_`) makes both modes share the exact same `.base` queries and formulas:

```yaml
---
sr_reviews: 14
sr_new_cards: 3
sr_again: 2
sr_hard: 2
sr_good: 8
sr_easy: 2
sr_retention_pct: 85.7
sr_study_seconds: 184
sr_sessions: 2
sr_decks_studied:
  - flashcards/go
  - flashcards/decade/rego-policies
sr_total_cards: 70
sr_seen_cards: 60
sr_mastered_cards: 24
sr_mastered_pct: 34.3
---
```

Optionally, a starter `.base` file (`Flashcard Stats.base`) can be generated once on demand (via a command *"Generate Obsidian Base view"*) with pre-built views:
- **Daily Log** (table: date, `sr_reviews`, `sr_new_cards`, `sr_retention_pct`, study time, `sr_mastered_pct`)
- **Last 30 Days** (filtered + summary formulas for total reviews, avg retention, total study time)
- **Mastery Trend** (progress over time)

### Open design questions to settle when starting M2
1. **Default storage mode:** Daily Notes integration vs. dedicated folder — and how to resolve today's Daily Note when the core Daily Notes plugin vs. Periodic Notes is used (plus behavior if today's note doesn't exist yet).
2. **Property naming:** Flat prefixed keys (`sr_reviews`, `sr_retention_pct`, … — best for Obsidian Bases formulas/columns) vs. nested object (`sr: { reviews: 14 }` — cleaner YAML, harder to query in Bases). *Leaning strongly toward flat `sr_*` keys for Bases compatibility.*
3. **Should telemetry track ONLY companion sessions, or ALL `obsidian-spaced-repetition` reviews?**
   - *Recommendation:* Hook SR's `processReview` (via clean, reversible runtime wrapping with unload restoration) so **every** SR review is captured — whether started via our 10-card command or SR's own ribbon button.
4. **Per-deck stats granularity:**
   - Option A: Daily frontmatter + optional Markdown summary table of per-deck counts.
   - Option B: Also maintain a `Decks/` folder with one note per deck (`flashcards-go.md`) updated on sync so Obsidian Bases can render a per-deck progress table (`mastered / seen / total / %`) directly!
5. **Idle timer cap:** Default 60s or 120s per card? (Prevents inflated study time when leaving a card open.)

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
