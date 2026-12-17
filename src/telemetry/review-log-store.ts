/**
 * Normalized Anki-compatible rating scale:
 *   0 = Reset / manual
 *   1 = Again
 *   2 = Hard
 *   3 = Good
 *   4 = Easy
 */
export type Rating = 0 | 1 | 2 | 3 | 4;

/**
 * Review kind:
 *   1 = Scheduled review (SM-2 / FSRS)
 *   3 = Cram (no rescheduling)
 *   4 = Reset
 */
export type ReviewKind = 1 | 3 | 4;

/**
 * Single card answer stored as one JSON line in `<folder>/<YYYY-MM> <device-id>.jsonl`.
 */
export interface ReviewLogEntry {
  /** Epoch timestamp in milliseconds when the answer was recorded. */
  t: number;
  /** Normalized rating (0=Reset, 1=Again, 2=Hard, 3=Good, 4=Easy). */
  r: Rating;
  /** Review kind (1=review, 3=cram, 4=reset). */
  k: ReviewKind;
  /** Present and equal to 1 when the card had no schedule prior to this answer. */
  n?: 1;
  /** New interval in days after answering. */
  ivl: number;
  /** Previous interval in days before answering (0 for new cards). */
  li: number;
  /** Time taken to answer in milliseconds (idle-capped). */
  ms: number;
  /** Deck topic path (e.g. "flashcards/go"). */
  dk: string;
  /** Vault-relative note path. */
  f: string;
}

export interface LogFileAdapter {
  read(path: string): Promise<string | null>;
  append(path: string, text: string): Promise<void>;
  list(folder: string): Promise<string[]>;
}

const KEY_ORDER: (keyof ReviewLogEntry)[] = [
  "t",
  "r",
  "k",
  "n",
  "ivl",
  "li",
  "ms",
  "dk",
  "f",
];

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isIntInRange(v: unknown, min: number, max: number): boolean {
  return isFiniteNumber(v) && Number.isInteger(v) && v >= min && v <= max;
}

/**
 * Serializes a review entry into a deterministic single-line JSON string.
 */
export function serializeEntry(entry: ReviewLogEntry): string {
  const ordered: Record<string, unknown> = {};
  for (const key of KEY_ORDER) {
    if (entry[key] !== undefined) {
      ordered[key] = entry[key];
    }
  }
  return JSON.stringify(ordered);
}

/**
 * Parses a single JSONL line into a `ReviewLogEntry`.
 * Returns `null` on malformed/partial lines so a broken line never corrupts the rest of the log.
 */
export function parseEntryLine(line: string): ReviewLogEntry | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const raw = parsed as Record<string, unknown>;
  if (
    !isFiniteNumber(raw.t) ||
    !isFiniteNumber(raw.ivl) ||
    !isFiniteNumber(raw.li) ||
    !isFiniteNumber(raw.ms) ||
    typeof raw.dk !== "string" ||
    typeof raw.f !== "string"
  ) {
    return null;
  }

  if (!isIntInRange(raw.r, 0, 4)) return null;
  if (raw.k !== 1 && raw.k !== 3 && raw.k !== 4) return null;
  if (raw.n !== undefined && raw.n !== 1) return null;

  const entry: ReviewLogEntry = {
    t: raw.t,
    r: raw.r as Rating,
    k: raw.k,
    ivl: raw.ivl,
    li: raw.li,
    ms: Math.max(0, raw.ms),
    dk: raw.dk,
    f: raw.f,
  };
  if (raw.n === 1) entry.n = 1;
  return entry;
}

/**
 * Parses every valid JSONL entry from a file's contents.
 */
export function parseLogFile(text: string): ReviewLogEntry[] {
  const entries: ReviewLogEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const entry = parseEntryLine(line);
    if (entry !== null) {
      entries.push(entry);
    }
  }
  return entries;
}

/** Formats local `YYYY-MM` key for monthly file partitioning. */
export function monthKeyFromEpoch(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Append-only, conflict-free review history store.
 *
 * Each device writes strictly to its own monthly file (`<folder>/<YYYY-MM> <device-id>.jsonl`),
 * so syncing across desktop and mobile never causes two devices to edit the same file.
 * Reads merge all device files in `<folder>` sorted chronologically.
 */
export class ReviewLogStore {
  private readonly folder: string;

  constructor(
    private readonly adapter: LogFileAdapter,
    folder: string,
    private readonly deviceId: string
  ) {
    this.folder = folder.replace(/\/+$/, "");
  }

  getFolder(): string {
    return this.folder;
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  filePathFor(epochMs: number): string {
    return `${this.folder}/${monthKeyFromEpoch(epochMs)} ${this.deviceId}.jsonl`;
  }

  async append(entry: ReviewLogEntry): Promise<void> {
    const path = this.filePathFor(entry.t);
    await this.adapter.append(path, `${serializeEntry(entry)}\n`);
  }

  async readAll(): Promise<ReviewLogEntry[]> {
    const files = await this.adapter.list(this.folder);
    const jsonlFiles = files.filter((p) => p.endsWith(".jsonl"));
    const all: ReviewLogEntry[] = [];
    for (const filePath of jsonlFiles) {
      const content = await this.adapter.read(filePath);
      if (content === null) continue;
      const parsed = parseLogFile(content);
      for (const item of parsed) {
        all.push(item);
      }
    }
    all.sort((a, b) => a.t - b.t);
    return all;
  }
}
