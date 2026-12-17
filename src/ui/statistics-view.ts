import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type SRCompanionPlugin from "../main";
import { scanLiveDeckSnapshots } from "../sr-bridge/review-hook";
import {
  buildStatsDashboardModel,
  formatStudyDuration,
  type DailyActivityPoint,
  type DeckProgressRow,
  type StatsDashboardModel,
  type StatsRange,
} from "../telemetry/stats";

export const SR_COMPANION_STATS_VIEW = "sr-companion-statistics-view";

const RANGE_OPTIONS: { value: StatsRange; label: string }[] = [
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "all", label: "All" },
];

const SVG_NS = "http://www.w3.org/2000/svg";

export class SRStatisticsView extends ItemView {
  private selectedRange: StatsRange = "30d";
  private selectedDeck = "";
  private isRendering = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: SRCompanionPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return SR_COMPANION_STATS_VIEW;
  }

  getDisplayText(): string {
    return "SR Statistics";
  }

  getIcon(): string {
    return "bar-chart-2";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("sr-stats-root");
    await this.render();
  }

  onClose(): Promise<void> {
    this.contentEl.empty();
    return Promise.resolve();
  }

  async refresh(syncSR = false): Promise<void> {
    if (syncSR) {
      const sr = this.plugin.bridge.getSRPlugin();
      if (sr && sr.isDataManagerLoaded() && !sr.dataManager.syncLock) {
        await sr.dataManager.sync();
      }
    }
    await this.render();
  }

  private async render(): Promise<void> {
    if (this.isRendering) return;
    this.isRendering = true;

    try {
      const sr = this.plugin.bridge.getSRPlugin();
      const entries = await this.plugin.reviewLog.readAll();
      const liveDecks = scanLiveDeckSnapshots(
        sr,
        this.plugin.settings.masteredIntervalDays
      );

      // Collect deck choices from both live SR decks and logged review history
      const deckChoicesSet = new Set<string>();
      for (const d of liveDecks) deckChoicesSet.add(d.deckPath);
      for (const e of entries) {
        if (e.dk) deckChoicesSet.add(e.dk);
      }
      const deckChoices = Array.from(deckChoicesSet).sort((a, b) =>
        a.localeCompare(b)
      );
      if (this.selectedDeck && !deckChoicesSet.has(this.selectedDeck)) {
        this.selectedDeck = "";
      }

      const model = buildStatsDashboardModel({
        entries,
        liveDecks,
        range: this.selectedRange,
        deckFilter: this.selectedDeck || null,
      });

      const root = this.contentEl;
      root.empty();

      const container = root.createDiv({ cls: "sr-stats-container" });
      this.renderHeader(container, deckChoices);
      this.renderKpiGrid(container, model);

      const chartsRow = container.createDiv({ cls: "sr-stats-charts-grid" });
      this.renderDailyBarChartCard(chartsRow, model);
      this.renderAnswerBreakdownCard(chartsRow, model);

      this.renderHeatmapCard(container, model);
      this.renderDeckMasteryCard(container, model);
    } finally {
      this.isRendering = false;
    }
  }

  private renderHeader(container: HTMLElement, deckChoices: string[]): void {
    const header = container.createDiv({ cls: "sr-stats-header" });

    const titleGroup = header.createDiv({ cls: "sr-stats-title-group" });
    titleGroup.createEl("h1", { cls: "sr-stats-title", text: "Study Statistics" });
    titleGroup.createDiv({
      cls: "sr-stats-subtitle",
      text: "Review activity, retention, and deck mastery across your vault",
    });

    const controls = header.createDiv({ cls: "sr-stats-controls" });

    // Deck selector
    const deckSelect = controls.createEl("select", { cls: "dropdown sr-stats-deck-select" });
    deckSelect.createEl("option", { value: "", text: "All decks" });
    for (const deck of deckChoices) {
      deckSelect.createEl("option", { value: deck, text: `#${deck}` });
    }
    deckSelect.value = this.selectedDeck;
    deckSelect.addEventListener("change", () => {
      this.selectedDeck = deckSelect.value;
      void this.render();
    });

    // Range segmented control
    const rangeGroup = controls.createDiv({ cls: "sr-stats-range-group" });
    for (const opt of RANGE_OPTIONS) {
      const btn = rangeGroup.createEl("button", {
        cls: "sr-stats-range-btn",
        text: opt.label,
        attr: { type: "button" },
      });
      btn.toggleClass("is-active", opt.value === this.selectedRange);
      btn.addEventListener("click", () => {
        if (this.selectedRange === opt.value) return;
        this.selectedRange = opt.value;
        void this.render();
      });
    }

    // Refresh button
    const refreshBtn = controls.createEl("button", {
      cls: "clickable-icon sr-stats-refresh-btn",
      attr: { type: "button", "aria-label": "Refresh statistics" },
    });
    setIcon(refreshBtn, "refresh-cw");
    refreshBtn.addEventListener("click", () => {
      void this.refresh(true);
    });
  }

  private renderKpiGrid(container: HTMLElement, model: StatsDashboardModel): void {
    const grid = container.createDiv({ cls: "sr-stats-kpi-grid" });

    // 1. Reviews today
    this.createKpiCard(
      grid,
      "Reviews today",
      String(model.reviewsToday),
      model.newToday > 0
        ? `${model.newToday} new · ${formatStudyDuration(model.studyMsToday)}`
        : `${formatStudyDuration(model.studyMsToday)} studied`
    );

    // 2. 30-day retention
    const retentionText =
      model.retention30dPct !== null ? `${model.retention30dPct.toFixed(1)}%` : "—";
    const retentionSub =
      model.retentionInRangePct !== null && model.range !== "30d"
        ? `${model.retentionInRangePct.toFixed(1)}% in selected range`
        : "Hard, Good & Easy pass rate";
    this.createKpiCard(grid, "30-day retention", retentionText, retentionSub);

    // 3. Streak
    this.createKpiCard(
      grid,
      "Day streak",
      `${model.currentStreakDays} ${model.currentStreakDays === 1 ? "day" : "days"}`,
      `Best ${model.longestStreakDays}d · ${model.daysStudiedTotal} total days`
    );

    // 4. Mastery / range time
    const masteredPct =
      model.totalCardsInVault > 0
        ? Math.round((model.masteredCardsInVault / model.totalCardsInVault) * 1000) / 10
        : 0;
    this.createKpiCard(
      grid,
      "Vault mastery",
      `${masteredPct.toFixed(0)}%`,
      `${model.masteredCardsInVault} / ${model.totalCardsInVault} mastered (${model.seenCardsInVault} seen)`
    );
  }

  private createKpiCard(
    parent: HTMLElement,
    label: string,
    value: string,
    sub: string
  ): void {
    const card = parent.createDiv({ cls: "sr-stats-card sr-stats-kpi" });
    card.createDiv({ cls: "sr-stats-kpi-label", text: label });
    card.createDiv({ cls: "sr-stats-kpi-value", text: value });
    card.createDiv({ cls: "sr-stats-kpi-sub", text: sub });
  }

  private renderDailyBarChartCard(
    parent: HTMLElement,
    model: StatsDashboardModel
  ): void {
    const card = parent.createDiv({ cls: "sr-stats-card sr-stats-bar-card" });
    const top = card.createDiv({ cls: "sr-stats-card-header" });
    top.createEl("h2", { text: "Reviews per day" });
    top.createDiv({
      cls: "sr-stats-card-meta",
      text: `${model.reviewsInRange} reviews · ${formatStudyDuration(model.studyMsInRange)}`,
    });

    if (model.reviewsInRange === 0) {
      card.createDiv({
        cls: "sr-stats-empty",
        text: "No reviews recorded in this period yet. Complete a card review to see your daily activity.",
      });
      return;
    }

    const svg = buildDailyBarSvg(model.dailySeries);
    const wrap = card.createDiv({ cls: "sr-stats-svg-wrap" });
    wrap.appendChild(svg);
  }

  private renderAnswerBreakdownCard(
    parent: HTMLElement,
    model: StatsDashboardModel
  ): void {
    const card = parent.createDiv({ cls: "sr-stats-card sr-stats-answers-card" });
    const top = card.createDiv({ cls: "sr-stats-card-header" });
    top.createEl("h2", { text: "Answer breakdown" });
    top.createDiv({
      cls: "sr-stats-card-meta",
      text: model.answers.total > 0 ? `${model.answers.total} rated` : "No ratings",
    });

    const { again, hard, good, easy, total } = model.answers;
    if (total === 0) {
      card.createDiv({
        cls: "sr-stats-empty",
        text: "Answer ratings (Again, Hard, Good, Easy) will appear here as you review.",
      });
      return;
    }

    const segments = [
      { key: "again", label: "Again", count: again, cls: "is-again" },
      { key: "hard", label: "Hard", count: hard, cls: "is-hard" },
      { key: "good", label: "Good", count: good, cls: "is-good" },
      { key: "easy", label: "Easy", count: easy, cls: "is-easy" },
    ];

    const bar = card.createDiv({ cls: "sr-stats-stacked-bar" });
    for (const seg of segments) {
      if (seg.count === 0) continue;
      const pct = (seg.count / total) * 100;
      const segEl = bar.createDiv({
        cls: `sr-stats-stacked-seg ${seg.cls}`,
        attr: { title: `${seg.label}: ${seg.count} (${pct.toFixed(1)}%)` },
      });
      segEl.style.width = `${pct}%`;
    }

    const legend = card.createDiv({ cls: "sr-stats-answer-legend" });
    for (const seg of segments) {
      const pct = Math.round((seg.count / total) * 1000) / 10;
      const row = legend.createDiv({ cls: "sr-stats-answer-row" });
      const left = row.createDiv({ cls: "sr-stats-answer-left" });
      left.createSpan({ cls: `sr-stats-dot ${seg.cls}` });
      left.createSpan({ cls: "sr-stats-answer-name", text: seg.label });
      row.createDiv({
        cls: "sr-stats-answer-val",
        text: `${seg.count} (${pct.toFixed(1)}%)`,
      });
    }
  }

  private renderHeatmapCard(
    container: HTMLElement,
    model: StatsDashboardModel
  ): void {
    const card = container.createDiv({ cls: "sr-stats-card sr-stats-heatmap-card" });
    const top = card.createDiv({ cls: "sr-stats-card-header" });
    top.createEl("h2", { text: `Activity (last ${model.heatmapWeeks} weeks)` });

    const legend = top.createDiv({ cls: "sr-stats-heatmap-legend" });
    legend.createSpan({ text: "Less" });
    for (const level of [0, 1, 2, 3, 4] as const) {
      legend.createSpan({ cls: `sr-stats-heat-swatch level-${level}` });
    }
    legend.createSpan({ text: "More" });

    const wrap = card.createDiv({ cls: "sr-stats-heatmap-wrap" });
    const grid = wrap.createDiv({ cls: "sr-stats-heatmap-grid" });
    grid.style.gridTemplateColumns = `repeat(${model.heatmapWeeks}, 14px)`;

    // Render row-major by dayOfWeek (Sun..Sat) x weekIndex so CSS grid lays out cleanly
    const byCoord = new Map<string, (typeof model.heatmap)[number]>();
    for (const cell of model.heatmap) {
      byCoord.set(`${cell.dayOfWeek}:${cell.weekIndex}`, cell);
    }

    for (let dow = 0; dow < 7; dow++) {
      for (let w = 0; w < model.heatmapWeeks; w++) {
        const cell = byCoord.get(`${dow}:${w}`);
        const el = grid.createDiv({
          cls: `sr-stats-heat-cell level-${cell?.level ?? 0}`,
        });
        if (cell) {
          el.setAttr(
            "aria-label",
            `${cell.dateKey}: ${cell.reviews} ${cell.reviews === 1 ? "review" : "reviews"}`
          );
          el.setAttr(
            "title",
            `${cell.dateKey}: ${cell.reviews} ${cell.reviews === 1 ? "review" : "reviews"}`
          );
        }
      }
    }
  }

  private renderDeckMasteryCard(
    container: HTMLElement,
    model: StatsDashboardModel
  ): void {
    const card = container.createDiv({ cls: "sr-stats-card sr-stats-decks-card" });
    const top = card.createDiv({ cls: "sr-stats-card-header" });
    top.createEl("h2", { text: "Deck mastery & 30-day retention" });
    top.createDiv({
      cls: "sr-stats-card-meta",
      text: `Mastered = interval ≥ ${this.plugin.settings.masteredIntervalDays}d`,
    });

    if (model.deckRows.length === 0) {
      card.createDiv({
        cls: "sr-stats-empty",
        text: "No decks found in Spaced Repetition yet.",
      });
      return;
    }

    const tableWrap = card.createDiv({ cls: "sr-stats-table-wrap" });
    const table = tableWrap.createEl("table", { cls: "sr-stats-table" });

    const thead = table.createEl("thead");
    const headRow = thead.createEl("tr");
    for (const col of [
      "Deck",
      "Due",
      "New",
      "Mastery",
      "30d Retention",
      "",
    ]) {
      headRow.createEl("th", { text: col });
    }

    const tbody = table.createEl("tbody");
    for (const row of model.deckRows) {
      this.renderDeckRow(tbody, row);
    }
  }

  private renderDeckRow(tbody: HTMLElement, row: DeckProgressRow): void {
    const tr = tbody.createEl("tr");
    if (row.isWeak) tr.addClass("is-weak");

    const nameTd = tr.createEl("td", { cls: "sr-stats-deck-name-cell" });
    nameTd.createSpan({ text: `#${row.deckPath}` });
    if (row.isWeak) {
      nameTd.createSpan({ cls: "sr-stats-weak-badge", text: "Needs focus" });
    }

    tr.createEl("td", { cls: "sr-stats-num", text: String(row.due) });
    tr.createEl("td", { cls: "sr-stats-num", text: String(row.fresh) });

    const masteryTd = tr.createEl("td", { cls: "sr-stats-mastery-cell" });
    const barWrap = masteryTd.createDiv({ cls: "sr-stats-mastery-bar" });
    const seenPct = row.total > 0 ? (row.seen / row.total) * 100 : 0;
    const masteredPct = row.total > 0 ? (row.mastered / row.total) * 100 : 0;
    const seenFill = barWrap.createDiv({ cls: "sr-stats-mastery-seen" });
    seenFill.style.width = `${seenPct}%`;
    const masteredFill = barWrap.createDiv({ cls: "sr-stats-mastery-done" });
    masteredFill.style.width = `${masteredPct}%`;
    masteryTd.createDiv({
      cls: "sr-stats-mastery-label",
      text: `${row.mastered}/${row.total} (${row.masteredPct.toFixed(0)}%)`,
    });

    const retTd = tr.createEl("td", { cls: "sr-stats-num" });
    if (row.retention30dPct !== null) {
      retTd.setText(`${row.retention30dPct.toFixed(0)}% (${row.reviews30d})`);
    } else {
      retTd.setText("—");
    }

    const actionTd = tr.createEl("td", { cls: "sr-stats-action-cell" });
    const studyBtn = actionTd.createEl("button", {
      cls: "sr-stats-study-btn",
      text: "Study",
      attr: { type: "button" },
    });
    const hasStudyable = row.due + row.fresh > 0;
    studyBtn.disabled = !hasStudyable;
    studyBtn.addEventListener("click", () => {
      void this.plugin.launchSession({
        includeDecks: [row.deckPath],
        excludeDecks: [],
        sessionTitle: `#${row.deckPath} (${this.plugin.settings.defaultSessionSize})`,
      });
    });
  }
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = activeDocument.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function buildDailyBarSvg(series: readonly DailyActivityPoint[]): SVGSVGElement {
  const width = 560;
  const height = 180;
  const padLeft = 32;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const svg = createSvgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "sr-stats-bar-svg",
    role: "img",
    "aria-label": "Daily reviews bar chart",
  });

  const maxCount = Math.max(1, ...series.map((p) => p.reviews));
  const yTicks = [0, Math.ceil(maxCount / 2), maxCount];

  // Horizontal guide lines + Y labels
  for (const tick of yTicks) {
    const y = padTop + plotH - (tick / maxCount) * plotH;
    svg.appendChild(
      createSvgEl("line", {
        x1: padLeft,
        y1: y,
        x2: width - padRight,
        y2: y,
        class: "sr-stats-grid-line",
      })
    );
    const lbl = createSvgEl("text", {
      x: padLeft - 6,
      y: y + 4,
      "text-anchor": "end",
      class: "sr-stats-axis-text",
    });
    lbl.textContent = String(tick);
    svg.appendChild(lbl);
  }

  const count = series.length;
  const slotW = plotW / Math.max(1, count);
  const barW = Math.max(2, Math.min(24, slotW * 0.68));

  for (let i = 0; i < count; i++) {
    const pt = series[i];
    const barH = pt.reviews > 0 ? Math.max(3, (pt.reviews / maxCount) * plotH) : 0;
    const x = padLeft + i * slotW + (slotW - barW) / 2;
    const y = padTop + plotH - barH;

    if (barH > 0) {
      const rect = createSvgEl("rect", {
        x,
        y,
        width: barW,
        height: barH,
        rx: Math.min(3, barW / 2),
        class: "sr-stats-bar",
      });
      const title = createSvgEl("title", {});
      title.textContent = `${pt.label} (${pt.dateKey}): ${pt.reviews} reviews${
        pt.newCards > 0 ? `, ${pt.newCards} new` : ""
      }`;
      rect.appendChild(title);
      svg.appendChild(rect);
    }
  }

  // Sparse X labels: first, middle, last
  const labelIndices =
    count <= 7
      ? series.map((_, i) => i)
      : Array.from(new Set([0, Math.floor((count - 1) / 2), count - 1]));

  for (const idx of labelIndices) {
    const pt = series[idx];
    const x = padLeft + idx * slotW + slotW / 2;
    const anchor = idx === 0 ? "start" : idx === count - 1 ? "end" : "middle";
    const lbl = createSvgEl("text", {
      x: idx === 0 ? padLeft : idx === count - 1 ? width - padRight : x,
      y: height - 6,
      "text-anchor": anchor,
      class: "sr-stats-axis-text",
    });
    lbl.textContent = pt.label;
    svg.appendChild(lbl);
  }

  return svg;
}
