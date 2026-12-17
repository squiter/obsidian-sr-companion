import { App } from "obsidian";
import {
  SR_COMMUNITY_URL,
  SR_PLUGIN_ID,
  type ObsidianPluginManager,
  type SRDependencyStatus,
  type SRPluginInstance,
} from "./types";

function getPluginManager(app: App): ObsidianPluginManager | null {
  if (!("plugins" in app)) {
    return null;
  }
  const candidate: unknown = app.plugins;
  if (!candidate || typeof candidate !== "object") {
    return null;
  }
  // Obsidian's public `App` typings omit the internal `app.plugins` manager.
  return candidate as ObsidianPluginManager;
}

/**
 * Validates that a loaded SR plugin instance exposes the runtime hooks
 * SR Companion relies on to launch bounded sessions cleanly.
 */
export function validateSRRuntimeHooks(
  raw: unknown
): { ok: true; plugin: SRPluginInstance } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, reason: "Plugin instance is missing." };
  }

  const sr = raw as Partial<SRPluginInstance>;

  if (typeof sr.isDataManagerLoaded !== "function") {
    return { ok: false, reason: "Missing isDataManagerLoaded()." };
  }

  if (!sr.dataManager || typeof sr.dataManager.sync !== "function") {
    return { ok: false, reason: "Missing dataManager.sync()." };
  }

  if (!sr.uiManager) {
    return { ok: false, reason: "Missing uiManager." };
  }

  if (typeof sr.uiManager.openDeckContainer !== "function") {
    return { ok: false, reason: "Missing uiManager.openDeckContainer()." };
  }

  if (typeof sr.uiManager.openFlashcardModal !== "function") {
    return { ok: false, reason: "Missing uiManager.openFlashcardModal()." };
  }

  if (
    !sr.uiManager.tabViewManager ||
    typeof sr.uiManager.tabViewManager.openSRTabView !== "function"
  ) {
    return { ok: false, reason: "Missing uiManager.tabViewManager.openSRTabView()." };
  }

  return { ok: true, plugin: sr as SRPluginInstance };
}

/**
 * Inspects Obsidian's community plugin manager to classify the dependency state
 * of `obsidian-spaced-repetition`. Pure — no runtime `obsidian` import.
 */
export function checkSRDependency(app: App): SRDependencyStatus {
  const pm = getPluginManager(app);
  if (!pm) {
    return {
      state: "incompatible",
      version: "unknown",
      reason: "Could not access Obsidian's community plugin manager.",
    };
  }

  const manifest = pm.manifests?.[SR_PLUGIN_ID];
  if (!manifest) {
    return { state: "not-installed" };
  }

  const version = manifest.version ?? "unknown";
  const isEnabled = pm.enabledPlugins?.has(SR_PLUGIN_ID) ?? false;
  if (!isEnabled) {
    return { state: "disabled", version };
  }

  const instance = pm.plugins?.[SR_PLUGIN_ID];
  if (!instance) {
    return { state: "initializing", version };
  }

  const validation = validateSRRuntimeHooks(instance);
  if (!validation.ok) {
    return { state: "incompatible", version, reason: validation.reason };
  }

  const sr = validation.plugin;
  if (
    sr.isInitialized === false ||
    !sr.isDataManagerLoaded() ||
    sr.dataManager.osrCore === null
  ) {
    return { state: "initializing", version };
  }

  return { state: "ready", version, plugin: sr };
}

/**
 * Attempts to enable an installed-but-disabled Spaced Repetition plugin via Obsidian's API.
 */
export async function enableSRPlugin(app: App): Promise<boolean> {
  const pm = getPluginManager(app);
  if (!pm?.enablePluginAndSave) {
    return false;
  }
  try {
    await pm.enablePluginAndSave(SR_PLUGIN_ID);
    return true;
  } catch (err) {
    console.error("[SR Companion] Failed to enable obsidian-spaced-repetition:", err);
    return false;
  }
}

/**
 * Opens the Spaced Repetition listing inside Obsidian's Community Plugins directory.
 */
export function openSRInCommunityPlugins(): void {
  window.open(SR_COMMUNITY_URL);
}
