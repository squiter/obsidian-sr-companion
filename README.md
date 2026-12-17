# 👴🧓 Obsidian SR Companion

> *"SR" stands for **Spaced Repetition**... and also **Senior / Senhor** in Portuguese!* 👴🧓  
> A lightweight companion plugin for [Obsidian Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition) that stays clean and unobtrusive in daily use.

## What It Adds

### 1. Bounded Random Review Sessions
Start a focused session of ***N* random cards** (default `10`) across your decks using Spaced Repetition's **native** review modal/tab, hotkeys, and `<!--SR:...-->` (FSRS / SM-2) scheduling writes — without mutating SR's global deck tree or patching `main.js`.

- Four sampling policies: **Due first, then new (random)** *(default)*, **Mixed due & new**, **Due only**, **New only**.
- Optional include/exclude deck prefix filters (`#flashcards/go`, `flashcards/archive`, …).
- Auto-starts directly on card `1 / N` across sampled decks.
- Commands:
  - `SR Companion: Start random review session`
  - `SR Companion: Start custom review session...` (presets: 5 / 10 / 15 / 20 / 30 or custom + deck scope)

![Custom review session modal](docs/screenshots/custom-session-modal.png)

### 2. Conflict-Free Review Log & Native Statistics Dashboard
Records every Spaced Repetition review (both bounded companion sessions and SR's native reviews) into append-only, per-device monthly JSONL files hidden inside `.obsidian/plugins/sr-companion/review-logs/` — **zero vault clutter** and **zero multi-device sync conflicts** (with an optional custom folder override in Settings).

- Command: `SR Companion: Open statistics`
- **KPIs:** Reviews today (+ new & study time), 30-day retention %, current & longest day streak, overall vault mastery %.
- **Reviews per day** bar chart (`7D` / `30D` / `90D` / `All`) + **Answer breakdown** (`Again`, `Hard`, `Good`, `Easy`).
- **26-week activity heatmap** styled with your Obsidian theme's accent color.
- **Deck mastery & 30-day retention table** highlighting weak decks (`Needs focus`) with one-click **Study** buttons.
- Zero third-party charting libraries — lightweight native HTML + SVG that adapts cleanly to light, dark, Default, and community themes.

![Study Statistics dashboard](docs/screenshots/statistics-dashboard.png)

## Installation

> **Prerequisite:** Install and enable [Obsidian Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition) first. SR Companion checks for it automatically and guides you if it is missing or disabled.

### Via BRAT (Recommended for Beta Testing)
1. Install the **BRAT** plugin from Obsidian Community Plugins.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Paste `https://github.com/squiter/obsidian-sr-companion` and click **Add Plugin**.
4. Enable **SR Companion** under **Settings → Community plugins**.

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/squiter/obsidian-sr-companion/releases).
2. Copy them into `<your-vault>/.obsidian/plugins/sr-companion/`.
3. Reload Obsidian and enable **SR Companion** under **Settings → Community plugins**.

## Data & Privacy

- **100% local:** SR Companion makes zero network requests and sends no analytics anywhere.
- **Conflict-free local logs:** Each device appends to its own monthly JSONL file inside `<configDir>/plugins/sr-companion/review-logs/` (for example, `2026-12 mac-a1b2.jsonl`), so syncing via Git, iCloud, Syncthing, or Obsidian Sync never creates merge conflicts.
- **Non-invasive:** SR Companion never modifies `obsidian-spaced-repetition/main.js` and leaves all `<!--SR:...-->` schedule writes to Spaced Repetition itself.

## Companion, Never a Fork

SR Companion does **not** re-implement flashcard parsing, SM-2/FSRS scheduling, or card rendering. It delegates to your installed `obsidian-spaced-repetition` plugin at runtime behind a narrow, defensive adapter (`src/sr-bridge/`), so your vault stays 100% compatible with upstream Spaced Repetition.

See [`docs/PLAN.md`](docs/PLAN.md) for the full architecture and roadmap.

## Development

```bash
npm install
npm run lint      # ESLint + eslint-plugin-obsidianmd (Community Plugin review rules)
npm run typecheck # Strict TypeScript check
npm test          # Vitest unit tests (session sampling, log store, stats engine, SR hooks)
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
