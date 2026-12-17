import { App, Modal, Setting } from "obsidian";
import type { SamplingPolicy } from "../session/sampler";
import { SAMPLING_POLICY_LABELS, sanitizeSessionSize } from "../settings";

export interface CustomSessionSelection {
  limit: number;
  policy: SamplingPolicy;
  deckFilter: string | null;
}

const PRESET_SIZES = [5, 10, 15, 20, 30] as const;

export class CustomSessionModal extends Modal {
  private selectedSize: number;
  private selectedPolicy: SamplingPolicy;
  private selectedDeck: string;
  private readonly decks: string[];
  private readonly onSubmit: (selection: CustomSessionSelection) => void;

  constructor(
    app: App,
    defaults: {
      limit: number;
      policy: SamplingPolicy;
      decks: string[];
    },
    onSubmit: (selection: CustomSessionSelection) => void
  ) {
    super(app);
    this.selectedSize = sanitizeSessionSize(defaults.limit);
    this.selectedPolicy = defaults.policy;
    this.selectedDeck = "";
    this.decks = defaults.decks;
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("sr-companion-custom-modal");

    this.setTitle("Custom review session");
    contentEl.createEl("p", {
      cls: "setting-item-description sr-companion-modal-subtitle",
      text: "Choose how many random cards to review and optionally focus on a single deck.",
    });

    const presetRow = contentEl.createDiv({ cls: "sr-companion-presets" });
    let sizeInputEl: HTMLInputElement | null = null;
    const presetButtons: HTMLButtonElement[] = [];

    const updateActivePreset = () => {
      for (const btn of presetButtons) {
        const val = Number(btn.dataset.size);
        btn.toggleClass("is-active", val === this.selectedSize);
      }
    };

    for (const size of PRESET_SIZES) {
      const btn = presetRow.createEl("button", {
        text: `${size} cards`,
        cls: "sr-companion-preset-btn",
        attr: { type: "button" },
      });
      btn.dataset.size = String(size);
      btn.addEventListener("click", () => {
        this.selectedSize = size;
        if (sizeInputEl) {
          sizeInputEl.value = String(size);
        }
        updateActivePreset();
      });
      presetButtons.push(btn);
    }

    new Setting(contentEl)
      .setName("Number of cards")
      .setDesc("Session cap between 1 and 500 cards.")
      .addText((text) => {
        sizeInputEl = text.inputEl;
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.max = "500";
        text.setValue(String(this.selectedSize)).onChange((value) => {
          const parsed = Number.parseInt(value.trim(), 10);
          if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 500) {
            this.selectedSize = parsed;
            updateActivePreset();
          }
        });
        text.inputEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter") {
            evt.preventDefault();
            this.submit();
          }
        });
      });

    updateActivePreset();

    new Setting(contentEl)
      .setName("Deck scope")
      .setDesc("Review across all eligible decks or limit to a specific deck subtree.")
      .addDropdown((dropdown) => {
        dropdown.addOption("", "All eligible decks");
        for (const deckPath of this.decks) {
          dropdown.addOption(deckPath, `#${deckPath}`);
        }
        dropdown.setValue(this.selectedDeck).onChange((value) => {
          this.selectedDeck = value;
        });
      });

    new Setting(contentEl)
      .setName("Sampling policy")
      .addDropdown((dropdown) => {
        for (const [policy, label] of Object.entries(SAMPLING_POLICY_LABELS)) {
          dropdown.addOption(policy, label);
        }
        dropdown.setValue(this.selectedPolicy).onChange((value) => {
          if (
            value === "due-first-random" ||
            value === "mixed-random" ||
            value === "due-only" ||
            value === "new-only"
          ) {
            this.selectedPolicy = value;
          }
        });
      });

    const footer = contentEl.createDiv({ cls: "sr-companion-modal-actions" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const startBtn = footer.createEl("button", {
      text: "Start session",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    startBtn.addEventListener("click", () => this.submit());

    if (sizeInputEl) {
      (sizeInputEl as HTMLInputElement).focus();
      (sizeInputEl as HTMLInputElement).select();
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private submit(): void {
    const limit = sanitizeSessionSize(this.selectedSize);
    this.close();
    this.onSubmit({
      limit,
      policy: this.selectedPolicy,
      deckFilter: this.selectedDeck.length > 0 ? this.selectedDeck : null,
    });
  }
}
