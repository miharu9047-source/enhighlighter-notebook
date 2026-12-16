// Boot sequence for the notebook ES modules.
import {
  Notebook, I18n, state, ui, status, normalizeData,
  initMultiFilters, applyViewControls, render, initLibraryEvents,
  markDataReady, readAndApplyFocus
} from "./library.js";
import { wordCard, favoriteCard, appendCards, entryHighlightIndex, renderGeneralityStats } from "./library-cards.js";
import { openEditor, openFavorite, initEditor } from "./library-editor.js";
import { tagList, renderTagPicker, initTags } from "./library-tags.js";
import { initSimilar } from "./library-similar.js";
import { initSettings } from "./library-settings.js";
import { initTransfer } from "./library-transfer.js";

Object.assign(ui, {
  wordCard,
  favoriteCard,
  appendCards,
  entryHighlightIndex,
  renderGeneralityStats,
  openEditor,
  openFavorite,
  tagList,
  renderTagPicker
});

// Expose a narrow hook for the headless notebook scale benchmark.
globalThis.EnHighlighterBench = {
  get data() { return state.data; },
  set data(value) { state.data = value; },
  get view() { return state.view; },
  set view(value) { state.view = value; },
  get limit() { return state.limit; },
  set limit(value) { state.limit = value; },
  render,
  appendCards,
  entryHighlightIndex,
  Notebook
};

const initialDataRevision = state.dataRevision;
// Localize the static markup early so labels read from the DOM (multi-filter
// captions) are already in the UI language. i18n.js re-applies on DOMContentLoaded.
I18n.apply();
initMultiFilters();
initLibraryEvents();
initEditor();
initTags();
initSimilar();
initSettings();
initTransfer();

chrome.storage.local.get(["data", "libraryView"]).then(result => {
  if (state.dataRevision === initialDataRevision && result.data) state.data = normalizeData(result.data);
  state.view = Notebook.sanitizeView({ ...result.libraryView, showGenerality: true });
  applyViewControls();
  render();
}).catch(e => status(e.message, true)).finally(() => {
  markDataReady();
  readAndApplyFocus();
});
