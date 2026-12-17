import { describe, expect, it } from "vitest";
import {
  LogFileAdapter,
  parseEntryLine,
  parseLogFile,
  ReviewLogEntry,
  ReviewLogStore,
  serializeEntry,
} from "./review-log-store";

class InMemoryLogAdapter implements LogFileAdapter {
  files = new Map<string, string>();

  async read(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }

  async append(path: string, text: string): Promise<void> {
    this.files.set(path, (this.files.get(path) ?? "") + text);
  }

  async list(folder: string): Promise<string[]> {
    const prefix = `${folder}/`;
    return Array.from(this.files.keys()).filter((p) => p.startsWith(prefix));
  }
}

function makeEntry(overrides: Partial<ReviewLogEntry> = {}): ReviewLogEntry {
  return {
    t: new Date(2026, 11, 17, 10, 0, 0).getTime(),
    r: 3,
    k: 1,
    ivl: 4,
    li: 1,
    ms: 6500,
    dk: "flashcards/go",
    f: "3. Resources/flashcards/go.md",
    ...overrides,
  };
}

describe("serializeEntry & parseEntryLine", () => {
  it("round-trips a valid entry deterministically", () => {
    const entry = makeEntry({ n: 1 });
    const line = serializeEntry(entry);
    expect(parseEntryLine(line)).toEqual(entry);
  });

  it("ignores blank lines, corrupt JSON, and out-of-range ratings", () => {
    const valid = serializeEntry(makeEntry());
    const text = [
      "",
      "not json at all",
      '{"t":1,"r":99,"k":1,"ivl":1,"li":0,"ms":100,"dk":"a","f":"b.md"}',
      '{"t":1,"r":3,"k":9,"ivl":1,"li":0,"ms":100,"dk":"a","f":"b.md"}',
      valid,
      "   ",
    ].join("\n");

    const parsed = parseLogFile(text);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].r).toBe(3);
  });
});

describe("ReviewLogStore", () => {
  it("writes to per-device monthly files and merges entries chronologically across devices", async () => {
    const adapter = new InMemoryLogAdapter();
    const macStore = new ReviewLogStore(adapter, ".obsidian/plugins/sr-companion/review-logs", "mac-a1b2");
    const phoneStore = new ReviewLogStore(adapter, ".obsidian/plugins/sr-companion/review-logs", "iphone-9c8d");

    const t1 = new Date(2026, 10, 30, 20, 0, 0).getTime(); // Nov 2026
    const t2 = new Date(2026, 11, 17, 9, 0, 0).getTime();  // Dec 2026
    const t3 = new Date(2026, 11, 17, 14, 0, 0).getTime(); // Dec 2026

    await macStore.append(makeEntry({ t: t3, r: 4, dk: "flashcards/go" }));
    await phoneStore.append(makeEntry({ t: t2, r: 1, dk: "flashcards/rego" }));
    await macStore.append(makeEntry({ t: t1, r: 3, dk: "flashcards/go" }));

    // Each device wrote strictly to its own monthly file
    expect(Array.from(adapter.files.keys()).sort()).toEqual([
      ".obsidian/plugins/sr-companion/review-logs/2026-11 mac-a1b2.jsonl",
      ".obsidian/plugins/sr-companion/review-logs/2026-12 iphone-9c8d.jsonl",
      ".obsidian/plugins/sr-companion/review-logs/2026-12 mac-a1b2.jsonl",
    ]);

    const merged = await macStore.readAll();
    expect(merged.map((e) => e.t)).toEqual([t1, t2, t3]);
    expect(merged.map((e) => e.r)).toEqual([3, 1, 4]);
  });
});
