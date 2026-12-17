# Project Guidance — `obsidian-sr-companion`

## Purpose

A lightweight, open-source Obsidian companion plugin for [`obsidian-spaced-repetition`](https://github.com/st3v3nmw/obsidian-spaced-repetition) that adds:
1. **Bounded random review sessions** (e.g., start a session with *N* random cards across decks using SR's native review modal/tab and scheduling writes).
2. **Conflict-free review telemetry & native Statistics tab** (append-only per-device monthly JSONL logs hidden in plugin storage, paired with a lightweight, zero-dependency HTML/SVG Statistics dashboard inside Obsidian).

## Core Principles

- **Companion, never a fork or replacement:** Do not re-implement SR's card parser, SM-2/FSRS algorithms, or card review renderer. Reuse `obsidian-spaced-repetition` at runtime through a thin, defensive adapter layer.
- **Survives upstream SR updates:** Never patch `obsidian-spaced-repetition/main.js` on disk. Runtime integration must fail gracefully with clear user notices if an internal SR API changes in a future version.
- **Zero vault clutter, conflict-free sync:** Review history lives as append-only per-device monthly JSONL files inside `.obsidian/plugins/sr-companion/review-logs/` (hidden from the vault file explorer, with an optional vault-folder override in Settings). Multi-device sync never produces merge conflicts because each device only appends to its own file.
- **Minimal & focused:** Zero bloat. Ship clean TypeScript, strict typing, unit tests for all pure logic (sampling, stats aggregation, frontmatter serialization), and a real build/release pipeline for Obsidian Community Plugins.

## Architecture Boundaries

- `src/sr-bridge/` — **All** interaction with `app.plugins.plugins["obsidian-spaced-repetition"]` lives here behind narrow TypeScript interfaces (`SRBridge`). Keep runtime duck-typing/version guards isolated so upstream breakage is a single-file fix.
- `src/session/` — Pure logic for sampling *N* cards (due-first vs mixed, deck filtering, deterministic-seedable Fisher–Yates shuffle) and constructing a capped deck tree. **No Obsidian imports** → 100% unit-testable.
- `src/telemetry/` — Append-only per-device JSONL review log store, pure stats aggregation engine (KPIs, streaks, retention, daily activity, heatmap, answer breakdown, deck mastery), and `DataAdapter` storage backend.
- `src/ui/` — Lightweight Obsidian modals, dependency notices, and native `ItemView` Statistics dashboard (zero external chart dependencies).
- `src/settings.ts` & `src/main.ts` — Obsidian plugin lifecycle, commands, ribbon/status integration, and Settings tab.

## Development Workflow

- Read `docs/PLAN.md` before starting a milestone.
- Pure logic changes require unit tests (`vitest`).
- Build output (`main.js`, `manifest.json`, `styles.css`) can be symlinked or copied into the local test vault (`/Users/brunno.santos/Documents/PKM/.obsidian/plugins/sr-companion/` — keep local vault paths out of committed files, use `.env.local` or an env var like `OBSIDIAN_VAULT_PLUGINS_DIR`).
- Verify live in Obsidian via `obsidian eval` / plugin reload after building.
- Follow standard Obsidian Community Plugin submission rules: no `innerHTML` with untrusted content, no Node-only APIs if `isDesktopOnly: false`, clean unload in `onunload()` (restore any wrapped hooks cleanly!).
