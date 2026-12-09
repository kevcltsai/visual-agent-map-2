/**
 * Obsidian `SuggestModal` bindings for the MAP-01 picker and MAP-06 search sessions.
 * Thin: every decision lives in `map-picker.ts`; these classes only render and forward.
 * Integration passes e.g. `present: s => new MapPickerModal(app, s).open()`.
 */
import { SuggestModal, type App } from "obsidian";
import type { DiscoveredMap } from "../../application/map-discovery";
import type { SearchHit } from "./map-search";
import type { MapPickerSession, MapSearchSession } from "./map-picker";
import { t } from "./i18n";

export class MapPickerModal extends SuggestModal<DiscoveredMap> {
  constructor(app: App, private readonly session: MapPickerSession) {
    super(app);
    this.setPlaceholder(t("canvas.picker.placeholder"));
    this.emptyStateText = t("canvas.picker.empty");
  }
  getSuggestions(query: string): DiscoveredMap[] { return this.session.suggest(query); }
  renderSuggestion(map: DiscoveredMap, el: HTMLElement): void {
    el.createDiv({ text: map.title });
    el.createEl("small", { text: map.path });
  }
  onChooseSuggestion(map: DiscoveredMap): void { void this.session.choose(map); }
}

export class MapSearchModal extends SuggestModal<SearchHit> {
  constructor(app: App, private readonly session: MapSearchSession) {
    super(app);
    this.setPlaceholder(t("canvas.search.placeholder"));
    this.emptyStateText = t("canvas.search.none");
  }
  getSuggestions(query: string): SearchHit[] { return this.session.search(query); }
  renderSuggestion(hit: SearchHit, el: HTMLElement): void { el.createDiv({ text: hit.label }); }
  onChooseSuggestion(hit: SearchHit): void { this.session.choose(hit); }
}
