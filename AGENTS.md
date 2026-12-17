# Project Guidance — `obsidian-sr-companion`

## Purpose

A lightweight, open-source Obsidian companion plugin for [`obsidian-spaced-repetition`](https://github.com/st3v3nmw/obsidian-spaced-repetition) that adds:
1. **Bounded random review sessions** (e.g., start a session with *N* random cards across decks using SR's native review modal/tab and scheduling writes).
2. **Obsidian-native review telemetry** (plain Markdown + YAML frontmatter notes, designed to work out of the box with Obsidian **Bases** / Dataview — no bloated custom dashboard UI).

## Core Principles

- **Companion, never a fork or replacement:** Do not re-implement SR's card parser, SM-2/FSRS algorithms, or card review renderer. Reuse `obsidian-spaced-repetition` at runtime through a thin, defensive adapter layer.
- **Survives upstream SR updates:** Never patch `obsidian-spaced-repetition/main.js` on disk. Runtime integration must fail gracefully with clear user notices if an internal SR API changes in a future version.
- **Obsidian-native data first:** All logged statistics live as human-readable Markdown notes with flat, prefixed (`sr_*`), query-friendly YAML frontmatter (easy to slice in Obsidian Bases, Dataview, or scripts) — supporting both updating the user's existing Daily Notes via `processFrontMatter` and writing to a dedicated stats folder.
- **Minimal & focused:** Zero bloat. Ship clean TypeScript, strict typing, unit tests for all pure logic (sampling, stats aggregation, frontmatter serialization), and a real build/release pipeline for Obsidian Community Plugins.

## Architecture Boundaries

- `src/sr-bridge/` — **All** interaction with `app.plugins.plugins["obsidian-spaced-repetition"]` lives here behind narrow TypeScript interfaces (`SRBridge`). Keep runtime duck-typing/version guards isolated so upstream breakage is a single-file fix.
- `src/session/` — Pure logic for sampling *N* cards (due-first vs mixed, deck filtering, deterministic-seedable Fisher–Yates shuffle) and constructing a capped deck tree. **No Obsidian imports** → 100% unit-testable.
- `src/telemetry/` — Pure logic for aggregating review events into daily note frontmatter + Markdown session logs, plus vault I/O adapter for updating daily log notes via `app.fileManager.processFrontMatter`.
- `src/settings.ts` & `src/main.ts` — Obsidian plugin lifecycle, commands, ribbon/status integration, and Settings tab.

## Development Workflow

- Read `docs/PLAN.md` before starting a milestone.
- Pure logic changes require unit tests (`vitest`).
- Build output (`main.js`, `manifest.json`, `styles.css`) can be symlinked or copied into the local test vault (`/Users/brunno.santos/Documents/PKM/.obsidian/plugins/sr-companion/` — keep local vault paths out of committed files, use `.env.local` or an env var like `OBSIDIAN_VAULT_PLUGINS_DIR`).
- Verify live in Obsidian via `obsidian eval` / plugin reload after building.
- Follow standard Obsidian Community Plugin submission rules: no `innerHTML` with untrusted content, no Node-only APIs if `isDesktopOnly: false`, clean unload in `onunload()` (restore any wrapped hooks cleanly!).
