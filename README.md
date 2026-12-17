# 👴🧓 Senhor SR — Obsidian Spaced Repetition Companion

> *"SR" stands for **Spaced Repetition**... and also **Senior / Senhor** in Portuguese!* 👴🧓☕  
> A wise, lightweight companion plugin for [Obsidian Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition) that respects both your memory **and** your attention span.

## What Senhor SR Adds

1. **Bounded Random Review Sessions (Milestone 1 — live now!)**
   - Deal yourself a focused session of ***N* random cards** (default `10`) across your decks using Spaced Repetition's **native** review modal/tab, hotkeys, and `<!--SR:...-->` (FSRS / SM-2) scheduling writes.
   - Four sampling policies:
     - **Due first, then new (random)** *(default)*
     - **Mixed due & new (uniform random)**
     - **Due cards only (random)**
     - **New cards only (random)**
   - Optional include/exclude deck prefix filters (`#flashcards/go`, `flashcards/archive`, …).
   - Auto-starts directly on card `1 / N` across sampled decks — no extra clicks, and never mutates Spaced Repetition's global deck tree or patches `main.js`.
   - Commands:
     - `👴 Start random session (default size)`
     - `🧓 Start custom random session...` (quick preset picker: 5 / 10 / 15 / 20 / 30 or custom + deck scope)
   - Distinguished glasses-and-mustache ribbon icon 👴 for one-click reviews.

2. **Obsidian-Native Review Telemetry *(Milestone 2 — planned)***
   - Record daily review metrics (`sr_reviews`, `sr_new_cards`, `sr_retention_pct`, `sr_study_seconds`, deck mastery) as plain Markdown + flat YAML frontmatter notes built for **Obsidian Bases**.

See [`docs/PLAN.md`](docs/PLAN.md) for the full architecture and roadmap.

## Companion, Never a Fork

Senhor SR does **not** re-implement flashcard parsing, SM-2/FSRS scheduling, or card rendering. It delegates to your installed `obsidian-spaced-repetition` plugin at runtime behind a narrow, defensive adapter (`src/sr-bridge/`), so your vault stays 100% compatible with upstream Spaced Repetition.

## Development

```bash
npm install
npm test          # Vitest unit tests (pure session sampling & bounded queue loader)
npm run typecheck # Strict TypeScript check
npm run build     # Production esbuild bundle -> main.js
```

### Local Vault Deploy

Set `OBSIDIAN_VAULT_PLUGINS_DIR` in `.env.local` (gitignored):

```bash
OBSIDIAN_VAULT_PLUGINS_DIR="/path/to/YourVault/.obsidian/plugins"
```

Then run:

```bash
npm run build && npm run deploy:local
```

## License

[MIT](LICENSE)
