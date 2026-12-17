import { describe, expect, it } from "vitest";
import { checkSRDependency, validateSRRuntimeHooks } from "./dependency-check";
import type { App } from "obsidian";

function makeApp(pluginsManager: unknown): App {
  return { plugins: pluginsManager } as unknown as App;
}

function makeReadySRPlugin() {
  return {
    isInitialized: true,
    isDataManagerLoaded: () => true,
    dataManager: {
      syncLock: false,
      osrCore: {
        reviewableDeckTree: {},
        remainingDeckTree: {},
      },
      sync: async () => {},
    },
    uiManager: {
      contentManager: null,
      tabViewManager: {
        reviewQueueLoader: null,
        openSRTabView: async () => {},
        closeAllTabViews: () => {},
      },
      openDeckContainer: async () => {},
      openFlashcardModal: () => {},
    },
  };
}

describe("checkSRDependency", () => {
  it("reports not-installed when SR manifest is missing", () => {
    const app = makeApp({
      manifests: {},
      enabledPlugins: new Set<string>(),
      plugins: {},
    });
    expect(checkSRDependency(app)).toEqual({ state: "not-installed" });
  });

  it("reports disabled when SR manifest exists but plugin is not enabled", () => {
    const app = makeApp({
      manifests: {
        "obsidian-spaced-repetition": { version: "1.15.4" },
      },
      enabledPlugins: new Set<string>(),
      plugins: {},
    });
    expect(checkSRDependency(app)).toEqual({
      state: "disabled",
      version: "1.15.4",
    });
  });

  it("reports initializing when SR is enabled but osrCore is not yet initialized", () => {
    const sr = makeReadySRPlugin();
    sr.dataManager.osrCore = null as unknown as typeof sr.dataManager.osrCore;
    const app = makeApp({
      manifests: {
        "obsidian-spaced-repetition": { version: "1.15.4" },
      },
      enabledPlugins: new Set(["obsidian-spaced-repetition"]),
      plugins: {
        "obsidian-spaced-repetition": sr,
      },
    });
    expect(checkSRDependency(app)).toEqual({
      state: "initializing",
      version: "1.15.4",
    });
  });

  it("reports incompatible when expected runtime hooks are missing", () => {
    const app = makeApp({
      manifests: {
        "obsidian-spaced-repetition": { version: "2.0.0" },
      },
      enabledPlugins: new Set(["obsidian-spaced-repetition"]),
      plugins: {
        "obsidian-spaced-repetition": {
          isDataManagerLoaded: () => true,
          dataManager: { sync: async () => {} },
          uiManager: {},
        },
      },
    });
    const status = checkSRDependency(app);
    expect(status.state).toBe("incompatible");
    if (status.state === "incompatible") {
      expect(status.version).toBe("2.0.0");
      expect(status.reason).toContain("openDeckContainer");
    }
  });

  it("reports ready when SR is enabled, initialized, and hooks pass validation", () => {
    const sr = makeReadySRPlugin();
    const app = makeApp({
      manifests: {
        "obsidian-spaced-repetition": { version: "1.15.4" },
      },
      enabledPlugins: new Set(["obsidian-spaced-repetition"]),
      plugins: {
        "obsidian-spaced-repetition": sr,
      },
    });
    const status = checkSRDependency(app);
    expect(status.state).toBe("ready");
    if (status.state === "ready") {
      expect(status.version).toBe("1.15.4");
      expect(status.plugin).toBe(sr);
    }
  });

  it("validateSRRuntimeHooks rejects null/non-objects cleanly", () => {
    expect(validateSRRuntimeHooks(null).ok).toBe(false);
    expect(validateSRRuntimeHooks("bad").ok).toBe(false);
  });
});
