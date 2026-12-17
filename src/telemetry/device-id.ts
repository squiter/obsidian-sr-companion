import { App, Platform } from "obsidian";

const DEVICE_ID_STORAGE_KEY = "sr-companion-device-id";
const DEVICE_ID_REGEX = /^[a-z]+-[0-9a-z]{4,8}$/;

function getPlatformPrefix(): string {
  if (Platform.isIosApp) return Platform.isTablet ? "ipad" : "iphone";
  if (Platform.isAndroidApp) return "android";
  if (Platform.isMacOS) return "mac";
  if (Platform.isWin) return "win";
  return "linux";
}

function randomShortToken(): string {
  const chars = "0123456789abcdefghijklmnopqrstuvwxyz";
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/**
 * Returns a stable per-device identifier (e.g. `mac-a4f1`, `iphone-9b2e`) stored in
 * Obsidian's non-synced per-vault localStorage so each device appends to its own log files.
 */
export function getOrCreateDeviceId(app: App): string {
  const existing: unknown = app.loadLocalStorage(DEVICE_ID_STORAGE_KEY);
  if (typeof existing === "string" && DEVICE_ID_REGEX.test(existing)) {
    return existing;
  }
  const id = `${getPlatformPrefix()}-${randomShortToken()}`;
  app.saveLocalStorage(DEVICE_ID_STORAGE_KEY, id);
  return id;
}
