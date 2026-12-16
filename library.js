// Shared state, filters, caches, and core orchestration for the notebook ES modules.

export const Core = globalThis.EnHighlighterCore;
export const Notebook = globalThis.EnHighlighterNotebook;
export const I18n = globalThis.EnHighlighterI18n;
export const T = (key, substitutions, fallback = "") => I18n?.T?.(key, substitutions, fallback) ?? fallback;
export const $ = id => document.getElementById(id);
export function el(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

Core.setTranslator((key, substitutions, fallback) => T(key, substitutions, fallback));

export const state = {
  data: { entries: [], favorites: [], removed: [], settings: Core.sanitizeSettings() },
  editing: null,
  favoriteEditing: null,
  tab: "entries",
  limit: 60,
  view: Notebook.sanitizeView(),
  tagTarget: null,
  tagBusy: false,
  tagCatalog: [],
  dataRevision: 0,
  dataRead: 0,
  bulkBusy: false,
  filteredIds: [],
  editingSnapshot: undefined,
  favoriteSnapshot: undefined,
  focusEntryId: null,
  focusRead: 0,
  bulkSelecting: false
};

export const selectedIds = new Set();
// The middle step of the global-off three-step cycle is per-card session state:
// hidden -> shown -> range switched -> hidden. It is not persisted.
export const contextPhases = new Map();

export const cache = {
  selection: null,
  siteTag: null,
  favoriteEntries: null,
  favoriteSource: null,
  allTags: null,
  lastRendered: null,
  lastBulkTags: null,
  highlightEntries: null,
  highlightIndex: null,
  wordDetails: new Map(),
  favoriteKeySource: null,
  favoriteKeySet: new Set()
};

// Populated by library-main.js so feature modules stay acyclic.
export const ui = {};

let appliedTheme = "", themeFrame = 0;
let preferenceQueue = Promise.resolve();
let resolveReady;
export const dataReady = new Promise(resolve => { resolveReady = resolve; });
export function markDataReady() { resolveReady(); }

const multiFilterKeys = [["filter-site", "site"], ["filter-tag", "tag"], ["filter-pos", "pos"], ["filter-generality", "generality"]];
const multiFilters = new Map();
const highlightStyle = document.createElement("style");
document.head.append(highlightStyle);

export async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || T("libOperationFailed", [], "操作を完了できませんでした。"));
  return response;
}

export function status(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}

function applyTheme(settings) {
  const theme = Core.themeOf(settings?.theme);
  if (theme.id === appliedTheme) return;
  appliedTheme = theme.id;
  const frame = ++themeFrame;
  document.documentElement.setAttribute("data-theme-switching", "");
  for (const [name, value] of Object.entries(Core.themeVariables(theme.id))) document.documentElement.style.setProperty(name, value);
  document.documentElement.style.colorScheme = theme.mode;
  document.documentElement.dataset.theme = theme.id;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (frame === themeFrame) document.documentElement.removeAttribute("data-theme-switching");
  }));
}

export function normalizeData(value, previous = state.data) {
  const source = value && typeof value === "object" ? value : {};
  const objects = list => Array.isArray(list) ? list.filter(item => item && typeof item === "object" && !Array.isArray(item)) : [];
  const withExamples = item => Object.prototype.hasOwnProperty.call(item, "examples")
    ? { ...item, examples: objects(item.examples) }
    : item;
  // Preserve unchanged item object references across reloads so WeakMap caches
  // (preparedEntries) stay warm for every untouched entry.
  const reuse = (list, prevList) => {
    const prevById = new Map((prevList || []).map(item => [item.id, item]));
    return objects(list).map(raw => {
      const item = withExamples(raw);
      const prev = item.id ? prevById.get(item.id) : undefined;
      if (prev && (prev === item || JSON.stringify(prev) === JSON.stringify(item))) return prev;
      return item;
    });
  };
  return {
    ...source,
    entries: reuse(source.entries, previous?.entries),
    favorites: reuse(source.favorites, previous?.favorites),
    removed: objects(source.removed),
    settings: Core.sanitizeSettings(source.settings)
  };
}

export async function refreshData() {
  const request = ++state.dataRead, revision = state.dataRevision;
  const stored = await chrome.storage.local.get("data");
  if (request === state.dataRead && revision === state.dataRevision && stored.data) state.data = normalizeData(stored.data);
  render();
}

export function initMultiFilters() {
  for (const [id] of multiFilterKeys) {
    const field = $(id);
    const caption = field.querySelector(".filter-caption");
    const button = field.querySelector(".multi-filter-button");
    const panel = field.querySelector(".multi-filter-panel");
    const name = caption.textContent.trim();
    panel.setAttribute("aria-label", T("libFilterMultipleAria", [name], name + "（複数選択）"));
    panel.addEventListener("beforetoggle", event => {
      button.setAttribute("aria-expanded", String(event.newState === "open"));
      if (event.newState !== "open") return;
      const rect = button.getBoundingClientRect(), width = Math.min(Math.max(rect.width, 250), innerWidth - 16);
      const below = innerHeight - rect.bottom - 8, above = rect.top - 8, upward = below < 180 && above > below;
      panel.style.width = width + "px"; panel.style.left = Math.max(8, Math.min(rect.left, innerWidth - width - 8)) + "px";
      panel.style.maxHeight = Math.max(80, Math.min(320, upward ? above : below)) + "px";
      panel.style.top = upward ? "auto" : rect.bottom + 4 + "px";
      panel.style.bottom = upward ? innerHeight - rect.top + 4 + "px" : "auto";
      requestAnimationFrame(() => { panel.scrollTop = 0; });
    });
    multiFilters.set(id, { button, panel, name, signature: "" });
  }
  const closePanels = event => {
    for (const { panel } of multiFilters.values()) if (panel.matches(":popover-open") && (event.type === "resize" || !panel.contains(event.target))) panel.hidePopover();
  };
  document.addEventListener("scroll", closePanels, { capture: true, passive: true });
  window.addEventListener("resize", closePanels);
}

function syncMultiFilter(id, key, options) {
  const widget = multiFilters.get(id);
  if (!widget) return;
  const signature = JSON.stringify(options);
  if (signature !== widget.signature) {
    widget.signature = signature;
    widget.panel.replaceChildren();
    for (const [value, text] of options) {
      const label = el("label", undefined, "check"), input = el("input");
      input.type = "checkbox"; input.value = value;
      input.addEventListener("change", () => {
        const values = new Set(state.view[key]);
        if (!value) values.clear();
        else if (input.checked) values.add(value);
        else values.delete(value);
        state.view = Notebook.sanitizeView({ ...state.view, [key]: [...values] });
        state.limit = 60;
        render();
        persistView();
      });
      label.append(input, el("span", text));
      widget.panel.append(label);
    }
  }
  for (const input of widget.panel.querySelectorAll("input")) {
    input.checked = input.value ? state.view[key].includes(input.value) : !state.view[key].length;
  }
  const labels = options.filter(([value]) => state.view[key].includes(value)).map(([, label]) => label);
  widget.button.textContent = labels.length ? labels.length === 1 ? labels[0] : T("libSelectedCount", [String(labels.length)], `${labels.length}件選択`) : options[0]?.[1] || T("libAll", [], "すべて");
  widget.button.title = labels.length ? labels.join(T("libListSeparator", [], "、")) : T("libAll", [], "すべて");
  widget.button.setAttribute("aria-label", T("libFilterAria", [widget.name, widget.button.textContent], `${widget.name}：${widget.button.textContent}`));
}

function posFilterOptions() {
  return [
    ["", T("libPosAll", [], "すべての品詞")],
    ...Notebook.POS_CODES.map(code => {
      const meta = Notebook.POS_META[code];
      const key = "lib" + meta.key[0].toUpperCase() + meta.key.slice(1);
      return [meta.label, T(key, [], meta.label)];
    }),
    ["unknown", T("libUnknown", [], "不明")],
    ["excluded", T("libExcluded", [], "対象外")]
  ];
}

function generalityFilterOptions() {
  return [
    ["", T("libGeneralityAll", [], "すべての一般度")],
    ["common", T("libGeneralityCommon", [], "小規模にも収録（35以下）")],
    ["medium", T("libGeneralityMedium", [], "中規模で収録（36〜50）")],
    ["standard", T("libGeneralityStandard", [], "標準規模で収録（51〜60）")],
    ["extended", T("libGeneralityExtended", [], "大規模で収録（61〜70）")],
    ["unknown", T("libUnknown", [], "不明")],
    ["excluded", T("libExcluded", [], "対象外")]
  ];
}

export function syncSearchOptionsUi() {
  $("search-scope").querySelector('[value="term"]').textContent = state.tab === "entries" ? T("libSearchTermOnly", [], "登録語のみ") : T("libSearchScopeTermFavorites", [], "文のみ");
  $("search-scope").value = state.view.searchScope;
  $("search-match").value = state.view.searchMatch;
  $("search-inflections").checked = state.view.searchInflections;
}

export function applyViewControls() {
  for (const [id, key] of [["sort", "sort"], ["filter-type", "type"], ["filter-status", "status"], ["date-from", "dateFrom"], ["date-to", "dateTo"], ["view-columns", "columns"], ["context-mode", "contextMode"]]) $(id).value = state.view[key];
  syncMultiFilter("filter-pos", "pos", posFilterOptions());
  syncMultiFilter("filter-generality", "generality", generalityFilterOptions());
  $("show-context").checked = state.view.showContext;
  syncSearchOptionsUi();
}

export function persistView() {
  const snapshot = { ...state.view };
  preferenceQueue = preferenceQueue.catch(() => {}).then(() => chrome.storage.local.set({ libraryView: snapshot })).catch(error => status(error.message, true));
}

// Context changes are view preferences (which part of each card is shown), not
// entry data, so the stored entries stay untouched.
function setContextCard(id, change) {
  const cards = { ...(state.view.contextCards || {}) };
  const next = { ...(cards[id] || {}), ...change };
  if (next.shown !== true) delete next.shown;
  if (next.mode !== "sentence" && next.mode !== "surrounding") delete next.mode;
  if (Object.keys(next).length) cards[id] = next; else delete cards[id];
  state.view = Notebook.sanitizeView({ ...state.view, contextCards: cards });
  render(); persistView();
}

export function cycleContextCard(id) {
  const context = Notebook.contextState(state.view, id);
  if (state.view.showContext) {
    // Global display is on: the card button changes only the range.
    setContextCard(id, { mode: context.mode === "sentence" ? "surrounding" : "sentence" });
    return;
  }
  const phase = contextPhases.get(id) || (context.shown ? 1 : 0);
  if (!context.shown) {
    contextPhases.set(id, 1);
    setContextCard(id, { shown: true });
  } else if (phase === 1) {
    contextPhases.set(id, 2);
    setContextCard(id, { mode: context.mode === "sentence" ? "surrounding" : "sentence" });
  } else {
    contextPhases.delete(id);
    setContextCard(id, { shown: false });
  }
}

function siteTags(active) {
  if (!cache.siteTag || cache.siteTag.active !== active) cache.siteTag = { active, sites: Notebook.sites(active), tags: Notebook.tags(active) };
  return cache.siteTag;
}

function populateSites(active) {
  const sites = siteTags(active).sites.slice();
  for (const site of state.view.site) if (!sites.includes(site)) sites.push(site);
  const options = [
    ["", T("libFilterSiteAll", [], "すべてのサイト")],
    ...sites.map(site => [site, site === "__manual__" ? T("siteManual", [], "出典なし") : site === "__file__" ? T("siteFile", [], "ローカルファイル") : Notebook.siteLabel(site)])
  ];
  syncMultiFilter("filter-site", "site", options);
}

function populateTags(active) {
  const tags = siteTags(active).tags;
  const options = [
    ["", T("libFilterTagAll", [], "すべてのタグ")],
    ["untagged", T("libFilterTagUntagged", [], "タグなし")],
    ...tags.map(tag => ["tag:" + Core.normalize(tag), tag])
  ];
  for (const tag of state.view.tag) if (tag.startsWith("tag:") && !options.some(([value]) => value === tag)) options.push([tag, tag.slice(4)]);
  syncMultiFilter("filter-tag", "tag", options);
}

export function allTags() {
  const favorites = state.data.favorites || [];
  if (!cache.allTags || cache.allTags.entries !== state.data.entries || cache.allTags.favorites !== favorites) {
    cache.allTags = { entries: state.data.entries, favorites, tags: Notebook.tags([...state.data.entries, ...favorites]) };
  }
  return cache.allTags.tags;
}

function activeEntries() {
  if (state.tab === "entries") return state.data.entries;
  const source = state.data.favorites || [];
  if (cache.favoriteSource !== source) {
    cache.favoriteSource = source;
    cache.favoriteEntries = source.map(f => ({ ...f, examples: [{ ...f, sentence: f.text }] }));
  }
  return cache.favoriteEntries;
}

function selectedEntries(active, viewForTab, query) {
  const key = JSON.stringify(viewForTab);
  if (cache.selection && cache.selection.active === active && cache.selection.view === key && cache.selection.query === query) return cache.selection;
  const entries = Notebook.selectEntries(active, viewForTab, query);
  cache.selection = { active, view: key, query, entries, ids: entries.map(entry => entry.id), stats: state.tab === "entries" ? Notebook.generalityStats(entries) : null };
  return cache.selection;
}

export async function removeItem(id, favorite = false) {
  try { await send({ type: favorite ? "remove-favorite" : "remove", id }); status(""); }
  catch (e) { status(e.message, true); }
}

function restoreMessage(restored) {
  if (restored?.count) return T("libRestoredCount", [String(restored.count)], `${restored.count}件を元に戻しました。`);
  if (!restored?.text) return T("libUndoRemoval", [], "削除を取り消しました。");
  const characters = [...restored.text];
  const text = characters.length > 60 ? characters.slice(0, 60).join("") + "…" : restored.text;
  if (restored.collection === "favorites") return T("libRestoredFavorite", [text], `お気に入りの文「${text}」を復元しました。`);
  if (restored.collection === "example") return T("libRestoredExample", [text], `「${text}」の使用例を1件復元しました。`);
  if (restored.collection === "merge") return T("libRestoredMerge", [text], `「${text}」の統合を元に戻しました。`);
  return T("libRestoredEntry", [text], `「${text}」を復元しました。`);
}

function updateBulkControls() {
  $("selection-count").textContent = T("libSelectedCount", [String(selectedIds.size)], `${selectedIds.size}件選択`);
  if (selectedIds.size) $("bulk-panel").open = true;
  for (const id of ["bulk-tag-add", "bulk-tag-remove", "bulk-learned", "bulk-learning", "bulk-remove", "clear-selection"]) $(id).disabled = state.bulkBusy || !selectedIds.size;
  $("select-all").disabled = state.bulkBusy || !state.filteredIds.length;
  $("bulk-tag").disabled = state.bulkBusy;
  $("bulk-learned").hidden = $("bulk-learning").hidden = state.tab === "favorites";
}

function updateCardSelection(card, selected) {
  card.classList.toggle("is-selected", selected);
  const badge = card.querySelector(".selection-badge");
  if (badge) badge.hidden = !selected;
}

function toggleCardSelection(card, id) {
  if (!state.bulkSelecting || state.bulkBusy) return;
  const selected = !selectedIds.has(id);
  if (selected) selectedIds.add(id); else selectedIds.delete(id);
  updateCardSelection(card, selected);
  updateBulkControls();
}

export function bindCardSelection(card, id) {
  card.tabIndex = state.bulkSelecting ? 0 : -1;
  updateCardSelection(card, state.bulkSelecting && selectedIds.has(id));
  card.addEventListener("click", event => {
    if (!state.bulkSelecting || state.bulkBusy) return;
    if (event.target.closest("button,a,input,select,textarea,summary,label,details")) return;
    event.preventDefault();
    toggleCardSelection(card, id);
  });
  card.addEventListener("keydown", event => {
    if (!state.bulkSelecting || state.bulkBusy || event.target !== card || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    toggleCardSelection(card, id);
  });
}

function syncSelectionMode() {
  state.bulkSelecting = $("bulk-panel").open;
  $("entries").classList.toggle("selection-mode", state.bulkSelecting);
  for (const root of [$("entries"), $("focused-entry-body")]) {
    for (const card of root.querySelectorAll(".entry")) {
      card.tabIndex = state.bulkSelecting ? 0 : -1;
      updateCardSelection(card, state.bulkSelecting && selectedIds.has(card.dataset.id));
    }
  }
}

async function bulkAction(operation, extra = {}) {
  if (state.bulkBusy || !selectedIds.size) return;
  state.bulkBusy = true; updateBulkControls();
  try {
    let response = await send({ type: "bulk", collection: state.tab, ids: [...selectedIds], operation, ...extra });
    if (operation === "remove" && response?.requiresConfirmation) {
      const size = (response.undoBytes / (1024 * 1024)).toFixed(1);
      if (!confirm(T("libBulkRemoveNoUndoConfirm", [String(response.count), size], `選択した${response.count}件は削除履歴が大きすぎるため（約${size}MB）、元に戻せません。このまま削除しますか？`))) return;
      response = await send({ type: "bulk", collection: state.tab, ids: [...selectedIds], operation, allowNoUndo: true, ...extra });
      status(T("libBulkRemovedNoUndo", [], "元に戻せない一括削除を実行しました。"));
    }
    if (operation === "remove") selectedIds.clear();
    await refreshData(); if (!response?.noUndo) status("");
  } catch (e) { status(e.message, true); }
  finally { state.bulkBusy = false; render(); }
}

async function applyFocus(target) {
  await dataReady;
  if (!target || typeof target.id !== "string" || !target.id) return;
  let entry = state.data.entries.find(item => item.id === target.id);
  if (!entry) {
    await refreshData();
    entry = state.data.entries.find(item => item.id === target.id);
  }
  if (!entry) {
    state.focusEntryId = null; render();
    status(T("libFocusMissing", [], "移動先の表現が見つかりません。削除された可能性があります。"), true);
    return;
  }
  state.tab = "entries"; selectedIds.clear(); state.focusEntryId = entry.id;
  let focusExample = null;
  if (typeof target.exampleId === "string") focusExample = (entry.examples || []).find(item => item.id === target.exampleId) || null;
  if (!focusExample && target.url) {
    const url = Core.safeUrl(target.url);
    focusExample = url ? [...(entry.examples || [])].reverse().find(item => Core.safeUrl(item.url) === url) || null : null;
  }
  const focusExampleKey = focusExample ? Core.exampleKey(focusExample) : null;
  render();
  status(focusExampleKey ? T("libFocusExampleShown", [entry.text], `「${entry.text}」の使用例を表示しました。`) : T("libFocusEntryShown", [entry.text], `「${entry.text}」を表示しました。`));
  const section = $("focused-entry");
  let targetElement = section;
  if (focusExampleKey) {
    let exampleElement = [...section.querySelectorAll("[data-example-key]")].find(node => node.dataset.exampleKey === focusExampleKey);
    if (!exampleElement) {
      // Collapsed example lists build lazily; build them before searching.
      for (const details of section.querySelectorAll("details")) if (typeof details.buildExamples === "function") details.buildExamples();
      exampleElement = [...section.querySelectorAll("[data-example-key]")].find(node => node.dataset.exampleKey === focusExampleKey);
    }
    if (exampleElement) {
      const details = exampleElement.closest("details");
      if (details) details.open = true;
      targetElement = exampleElement;
    }
  }
  targetElement.scrollIntoView({ block: "start", behavior: "smooth" });
  const card = targetElement === section ? section.querySelector(".entry") : targetElement;
  if (card) {
    card.tabIndex = -1; card.focus({ preventScroll: true });
    card.classList.add("focus-pulse");
    setTimeout(() => card.classList.remove("focus-pulse"), 2200);
  }
}

export async function readAndApplyFocus() {
  await dataReady;
  const request = ++state.focusRead;
  const { libraryFocus, libraryFocusConsumed } = await chrome.storage.local.get(["libraryFocus", "libraryFocusConsumed"]);
  if (request !== state.focusRead || !libraryFocus || (libraryFocus.token && libraryFocus.token === libraryFocusConsumed)) return;
  await chrome.storage.local.set({ libraryFocusConsumed: libraryFocus.token || libraryFocus.requestedAt });
  if (request !== state.focusRead) return;
  await applyFocus(libraryFocus);
}

export function render() {
  const active = activeEntries();
  $("undo").disabled = !(state.data.removed || []).length;
  $("clear-removed").disabled = !(state.data.removed || []).length;
  const lastRemoved = state.data.removed?.length ? state.data.removed.at(-1) : null;
  $("undo").title = lastRemoved
    ? (Array.isArray(lastRemoved.items)
      ? T("libUndoTitleCount", [String(lastRemoved.items.length)], `${lastRemoved.items.length}件を戻す（直近100件まで）`)
      : lastRemoved.collection === "example"
        ? T("libUndoTitleExample", [lastRemoved.item.text], `「${lastRemoved.item.text}」の使用例を戻す（直近100件まで）`)
        : T("libUndoTitleEntry", [lastRemoved.item.text], `「${lastRemoved.item.text}」を戻す（直近100件まで）`))
    : T("libUndoTitleEmpty", [], "取り消せる削除はありません");
  $("shuffle").hidden = state.view.sort !== "random";
  $("show-context").disabled = state.tab === "favorites";
  $("context-mode").disabled = state.tab === "favorites";
  $("filter-type").disabled = state.tab === "favorites";
  $("filter-status").disabled = state.tab === "favorites";
  for (const id of ["filter-pos", "filter-generality"]) multiFilters.get(id).button.disabled = state.tab === "favorites";
  syncMultiFilter("filter-pos", "pos", posFilterOptions());
  syncMultiFilter("filter-generality", "generality", generalityFilterOptions());
  $("generality-stats").hidden = state.tab === "favorites";
  for (const option of $("sort").options) if (option.value.startsWith("generality-")) option.disabled = state.tab === "favorites";
  $("sort").value = state.tab === "favorites" ? Notebook.favoriteView(state.view).sort : state.view.sort;
  $("tab-entries").setAttribute("aria-pressed", String(state.tab === "entries"));
  $("tab-favorites").setAttribute("aria-pressed", String(state.tab === "favorites"));
  $("add").textContent = state.tab === "entries" ? T("libAddEnglish", [], "＋ 英語を追加") : T("libAddFavorite", [], "＋ 文を追加");
  $("entries").setAttribute("aria-label", state.tab === "entries" ? T("libEntriesRegion", [], "登録した英語") : T("libListTitleFavorites", [], "お気に入りの文"));
  const index = state.tab === "entries" ? ui.entryHighlightIndex() : null;
  applyTheme(state.data.settings);
  highlightStyle.textContent = `.entry mark,#try-result mark{color:inherit;${Core.highlightCss(state.data.settings)}}`;
  const query = Core.normalize($("search").value);
  const selection = selectedEntries(active, state.tab === "favorites" ? Notebook.favoriteView(state.view) : state.view, query);
  const entries = selection.entries;
  state.filteredIds = selection.ids;
  if (state.tab === "entries") ui.renderGeneralityStats(selection.stats);
  const available = new Set(state.filteredIds);
  for (const id of selectedIds) if (!available.has(id)) selectedIds.delete(id);
  const bulkTags = allTags();
  if (cache.lastBulkTags !== bulkTags) {
    $("bulk-tag-options").replaceChildren(...bulkTags.map(tag => { const option = el("option"); option.value = tag; return option; }));
    cache.lastBulkTags = bulkTags;
  }
  updateBulkControls();
  populateSites(active); populateTags(active);
  syncSearchOptionsUi();
  $("search").placeholder = state.tab === "favorites" ? (state.view.searchScope === "term" ? T("libSearchFavoritesPlaceholder", [], "お気に入りの文を検索…") : T("libSearchFavoritesContextPlaceholder", [], "文・メモ・ページタイトルを検索…")) : state.view.searchScope === "term" ? T("libSearchEntriesPlaceholder", [], "登録した英語を検索…") : T("libSearchPlaceholder", [], "英語・メモ・文脈を検索…");
  $("entries").dataset.columns = state.view.columns;
  $("filter-error").textContent = state.view.dateFrom && state.view.dateTo && state.view.dateFrom > state.view.dateTo ? T("libDateRangeError", [], "開始日は終了日以前の日付にしてください。") : "";
  $("count").textContent = T("libCountAll", [String(active.length)], `全${active.length}件`);
  $("count").title = T("libCountTitle", [], "登録中の項目数です。削除履歴は含みません。");
  $("results").textContent = T("libResultCount", [String(entries.length)], `条件一致 ${entries.length}件`) + (entries.length > state.limit ? " · " + T("libResultLimit", [String(state.limit)], `${state.limit}件表示`) : "");
  const focused = state.tab === "entries" ? state.data.entries.find(entry => entry.id === state.focusEntryId) : null;
  if (state.tab === "entries" && state.focusEntryId && !focused) state.focusEntryId = null;
  $("focused-entry").hidden = !focused;
  $("focused-entry-body").replaceChildren();
  if (focused) {
    $("focused-entry").setAttribute("aria-label", Notebook.headword(focused));
    $("focused-entry-body").append(ui.wordCard(focused, index, { onClose: closeFocused }));
  } else {
    $("focused-entry").removeAttribute("aria-label");
  }
  const canAppend = cache.lastRendered && cache.lastRendered.selection === selection && cache.lastRendered.tab === state.tab &&
    cache.lastRendered.focus === state.focusEntryId && cache.lastRendered.limit < state.limit;
  if (canAppend) ui.appendCards(entries, cache.lastRendered.limit, state.limit, index, focused);
  else {
    $("entries").replaceChildren();
    if (!entries.length && !focused) {
      const empty = el("div", undefined, "empty");
      empty.append(el("h3", active.length ? T("libEmptyNoMatchTitle", [], "条件に一致する項目がありません") : state.tab === "favorites" ? T("libEmptyFavoritesTitle", [], "好きな文を、ここに。") : T("libEmptyEntriesTitle", [], "最初の表現を、読書の中から。")));
      const p = el("p", active.length ? T("libEmptyNoMatchHelp", [], "検索や絞り込みの条件を変えてみてください。") : state.tab === "favorites" ? T("libEmptyFavoritesHelp", [], "ページで文を選択し、右クリックからお気に入りに保存できます。") : T("libEmptyEntriesHelp", [], "Webページで英語を選択し、登録アイコンを押してください。\n単語も、take care of のようなフレーズも保存できます。"));
      empty.append(p); $("entries").append(empty);
    }
    ui.appendCards(entries, 0, state.limit, index, focused);
  }
  cache.lastRendered = { selection, tab: state.tab, focus: state.focusEntryId, limit: state.limit };
  syncSelectionMode();
  $("more").hidden = entries.length <= state.limit;
  if ($("tag-picker").open) ui.renderTagPicker();
}

function closeFocused() {
  const id = state.focusEntryId;
  state.focusEntryId = null; render();
  $("entries").scrollIntoView({ block: "start", behavior: "smooth" });
  const card = id ? $("entries").querySelector(`[data-id="${CSS.escape(id)}"]`) : null;
  const target = card || $("entries");
  if (!card) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export function initLibraryEvents() {
  $("bulk-panel").addEventListener("toggle", () => {
    if (!$("bulk-panel").open && selectedIds.size) selectedIds.clear();
    syncSelectionMode();
    updateBulkControls();
  });
  $("select-all").addEventListener("click", () => { for (const id of state.filteredIds) selectedIds.add(id); render(); });
  $("clear-selection").addEventListener("click", () => { selectedIds.clear(); render(); });
  $("bulk-tag-add").addEventListener("click", () => bulkAction("tag-add", { tag: $("bulk-tag").value }));
  $("bulk-tag-remove").addEventListener("click", () => bulkAction("tag-remove", { tag: $("bulk-tag").value }));
  $("bulk-learned").addEventListener("click", () => bulkAction("learned", { learned: true }));
  $("bulk-learning").addEventListener("click", () => bulkAction("learned", { learned: false }));
  $("bulk-remove").addEventListener("click", () => bulkAction("remove"));

  $("search").addEventListener("input", () => { state.limit = 60; render(); });
  for (const [id, key] of [["search-scope", "searchScope"], ["search-match", "searchMatch"], ["search-inflections", "searchInflections"], ["sort", "sort"], ["filter-type", "type"], ["filter-status", "status"], ["date-from", "dateFrom"], ["date-to", "dateTo"], ["view-columns", "columns"], ["show-context", "showContext"], ["context-mode", "contextMode"]]) {
    $(id).addEventListener("change", () => {
      state.view = Notebook.sanitizeView({ ...state.view, [key]: $(id).type === "checkbox" ? $(id).checked : $(id).value });
      if (key === "showContext") contextPhases.clear();
      // The top range is the initial value, so changing it resets every per-card range.
      if (key === "contextMode") {
        contextPhases.clear();
        const cards = {};
        for (const [cardId, card] of Object.entries(state.view.contextCards || {})) if (card.shown) cards[cardId] = { shown: true };
        state.view = Notebook.sanitizeView({ ...state.view, contextCards: cards });
      }
      state.limit = 60; render(); persistView();
    });
  }
  $("reset-filters").addEventListener("click", () => {
    $("search").value = "";
    state.view = { ...state.view, site: [], tag: [], type: "all", status: "all", pos: [], generality: [], dateFrom: "", dateTo: "" };
    applyViewControls(); state.limit = 60; render(); persistView();
  });
  $("more").addEventListener("click", () => { state.limit += 60; render(); });
  $("clear-removed").addEventListener("click", async () => {
    $("clear-removed").disabled = true;
    try { await send({ type: "clear-removed" }); status(T("libRemovalHistoryCleared", [], "削除履歴を完全に削除しました。")); }
    catch (e) { $("clear-removed").disabled = !(state.data.removed || []).length; status(e.message, true); }
  });
  $("undo").addEventListener("click", async () => {
    $("undo").disabled = true;
    try { const result = await send({ type: "restore" }); status(restoreMessage(result.restored)); } catch (e) { status(e.message, true); render(); }
  });
  $("shuffle").addEventListener("click", () => {
    state.view.randomSeed = crypto.getRandomValues(new Uint32Array(1))[0]; state.limit = 60; render(); persistView();
  });
  for (const name of ["entries", "favorites"]) $("tab-" + name).addEventListener("click", () => { selectedIds.clear(); state.tab = name; state.limit = 60; render(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.data) { state.dataRevision++; state.data = normalizeData(changes.data.newValue); render(); }
    if (changes.libraryFocus?.newValue) readAndApplyFocus();
  });
}
