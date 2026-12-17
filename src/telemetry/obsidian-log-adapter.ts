import { normalizePath, type Vault } from "obsidian";
import type { LogFileAdapter } from "./review-log-store";

/**
 * `LogFileAdapter` backed by Obsidian's `DataAdapter` (`vault.adapter`).
 * Works seamlessly for hidden paths inside `.obsidian/plugins/sr-companion/review-logs`
 * as well as optional custom vault folders, on both desktop and mobile.
 */
export class ObsidianDataAdapterLogBackend implements LogFileAdapter {
  constructor(private readonly vault: Vault) {}

  async read(path: string): Promise<string | null> {
    const normalized = normalizePath(path);
    const exists = await this.vault.adapter.exists(normalized);
    if (!exists) return null;
    return this.vault.adapter.read(normalized);
  }

  async append(path: string, text: string): Promise<void> {
    const normalized = normalizePath(path);
    const exists = await this.vault.adapter.exists(normalized);
    if (exists) {
      await this.vault.adapter.append(normalized, text);
      return;
    }
    const dir = normalized.slice(0, Math.max(0, normalized.lastIndexOf("/")));
    if (dir) {
      await this.ensureDir(dir);
    }
    await this.vault.adapter.write(normalized, text);
  }

  async list(folder: string): Promise<string[]> {
    const normalized = normalizePath(folder);
    const exists = await this.vault.adapter.exists(normalized);
    if (!exists) return [];
    const listed = await this.vault.adapter.list(normalized);
    return listed.files;
  }

  private async ensureDir(dir: string): Promise<void> {
    const parts = dir.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.vault.adapter.exists(current))) {
        await this.vault.adapter.mkdir(current);
      }
    }
  }
}
