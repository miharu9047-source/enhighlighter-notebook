// Cards and dictionary details rendered inside the notebook list.
import {
  Core, Notebook, I18n, T, $, el, state, cache, contextPhases,
  send, status, refreshData, removeItem, bindCardSelection, cycleContextCard, ui
} from "./library.js";

const SLOT_KEYS = Object.freeze({
  b: "cardFormBase",
  p: "cardFormPlural",
  s: "cardFormPresent",
  d: "cardFormPast",
  n: "cardFormPastParticiple",
  g: "cardFormIng",
  c: "cardFormComparative",
  u: "cardFormSuperlative"
});
const PARADIGM_POS_CODES = Object.freeze({
  n: ["n"], pl: ["n"], v: ["v"], m: ["n", "v"], n_v: ["n", "v"],
  aj: ["j"], av: ["r"], a: ["j", "r"], aj_av: ["j", "r"]
});
const REGION_KEYS = Object.freeze({
  A: "cardRegionUs", B: "cardRegionUkIse", Z: "cardRegionUkOxford",
  C: "cardRegionCanada", D: "cardRegionAustralia", _: "cardRegionCommon"
});
const VARIANT_LEVEL_KEYS = Object.freeze([
  "cardVariantStandard",
  "cardVariantEqualStandard",
  "cardVariantEqual",
  "cardVariantMixed",
  "cardVariantCommon",
  "cardVariantUnknown",
  "cardVariantAccepted"
]);

function cardListSeparator() {
  return I18n?.isJapanese === false ? ", " : "・";
}

function posCodesLabel(codes, fallback = "") {
  if (!codes?.length) return fallback;
  return codes.map(code => {
    const meta = Notebook.POS_META[code];
    return meta ? T(meta.key, [], meta.label) : code;
  }).join(cardListSeparator());
}

function cardPosLabel(position) {
  if (position.band === "excluded") return T("posExcluded", [], position.label);
  if (!position.candidates.length) return T("posUnknown", [], position.label);
  return posCodesLabel(position.codes, position.label);
}

function cardPosDescription(position) {
  if (position.band === "excluded") return T("posExcludedHelp", [], position.description);
  return T(position.candidates.length ? "posKnownHelp" : "posUnknownHelp", [], position.description);
}

function cardGeneralityLabel(band, fallback) {
  const meta = Notebook.GENERALITY_META[band];
  return meta ? T(meta.key, [], fallback || meta.label) : fallback;
}

function cardGeneralityAria(info) {
  if (info.size !== null) return T("generalityAriaSize", [String(info.size)], "一般度の目安：" + info.size);
  if (info.band === "excluded") return T("generalityAriaExcluded", [], "一般度：対象外");
  return T("generalityAriaUnknown", [], "一般度：不明");
}

function cardGeneralityTitle(info) {
  if (info.band === "excluded") return T("generalityExcludedHelp", [], "フレーズ・ハイフン語は一般度の判定対象外です。構成語からの推測は行いません。");
  if (info.size === null) return T("generalityUnknownHelp", [], "不明。ESDBの区分値で、小さいほど一般的な語の目安です。出現回数や難易度ではありません。");
  const label = cardGeneralityLabel(info.band, info.label);
  return T("generalitySizeHelp", [String(info.size), label], "一般度の目安：" + info.size + "（" + info.label + "）。ESDBの区分値で、小さいほど一般的な語の目安です。出現回数や難易度ではありません。");
}

function cardDateTitle(date) {
  const stamp = new Date(date.value).toLocaleString(I18n?.language === "ja" ? "ja-JP" : "en-US");
  const label = date.label === "登録" ? T("cardDateSaved", [], date.label) : date.label;
  return T("cardLabelValue", [label, stamp], `${date.label}：${stamp}`);
}

function entryAction(label, path, danger = false) {
  const button = el("button", undefined, "entry-action" + (danger ? " danger" : ""));
  button.type = "button"; button.title = label; button.setAttribute("aria-label", label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [name, value] of Object.entries({ d: path, fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" })) line.setAttribute(name, value);
  svg.append(line); button.append(svg); return button;
}

function favoriteKeys() {
  const favorites = state.data.favorites || [];
  if (cache.favoriteKeySource !== favorites) {
    cache.favoriteKeySource = favorites;
    cache.favoriteKeySet = new Set(favorites.map(f => `${Core.normalize(f.text)}\n${Core.safeUrl(f.url)}`));
  }
  return cache.favoriteKeySet;
}

function cardDateText(date) {
  if (I18n?.language === "ja") return date.day.replaceAll("-", "/");
  const [year, month, day] = date.day.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US");
}

function source(example, entry) {
  const div = el("div", undefined, "source");
  const url = Core.safeUrl(example?.url);
  if (url) { const link = el("a", example.title || url, "source-link"); link.href = url; link.title = example.title || url; link.target = "_blank"; link.rel = "noopener noreferrer"; div.append(link); }
  else div.append(el("span", example ? T("cardManualExample", [], "手動で追加した使用例") : T("cardNoSource", [], "出典なし"), "source-link"));
  const actions = el("div", undefined, "source-actions");
  const dates = el("span", undefined, "source-dates");
  for (const date of Notebook.sourceDates(example, entry)) {
    const time = el("time", cardDateText(date)); time.dateTime = date.value; time.title = cardDateTitle(date); dates.append(time);
  }
  actions.append(dates); div.append(actions);
  return div;
}

export function entryHighlightIndex() {
  // Background writes replace the entries array. Display-only changes can reuse the rules.
  if (cache.highlightEntries !== state.data.entries) {
    cache.highlightIndex = Core.compileEntries(state.data.entries);
    cache.highlightEntries = state.data.entries;
  }
  return cache.highlightIndex;
}

function dictionaryDetails(word) {
  const key = Core.normalize(word);
  if (!cache.wordDetails.has(key)) {
    cache.wordDetails.set(key, Core.wordDetails(key));
    // Keep repeated panel opens cheap without retaining a dictionary-wide index.
    if (cache.wordDetails.size > 32) cache.wordDetails.delete(cache.wordDetails.keys().next().value);
  }
  return cache.wordDetails.get(key);
}

function highlightedText(tag, text, index, cls) {
  const element = el(tag, undefined, cls);
  const ranges = Core.findMatches(text, index).flatMap(match => match.ranges).sort((a, b) => a.start - b.start);
  let end = 0;
  for (const range of ranges) {
    const start = Math.max(end, range.start);
    if (range.end <= start) continue;
    element.append(document.createTextNode(text.slice(end, start)), el("mark", text.slice(start, range.end)));
    end = range.end;
  }
  element.append(document.createTextNode(text.slice(end)));
  return element;
}

function contextIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  const bubble = document.createElementNS(svg.namespaceURI, "path");
  for (const [name, value] of Object.entries({ d: "M20.1 3.8H3.9A1.9 1.9 0 0 0 2 5.7v8.9a1.9 1.9 0 0 0 1.9 1.9h.7v3.6l4.6-3.6h10.9a1.9 1.9 0 0 0 1.9-1.9V5.7a1.9 1.9 0 0 0-1.9-1.9Z", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linejoin": "round" })) bubble.setAttribute(name, value);
  const quotes = document.createElementNS(svg.namespaceURI, "path");
  for (const [name, value] of Object.entries({ d: "M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z", fill: "currentColor", transform: "translate(6 4.8) scale(0.55)" })) quotes.setAttribute(name, value);
  svg.append(bubble, quotes); return svg;
}

function contextActionLabel(entry, context) {
  const mode = context.mode === "sentence" ? T("cardContextSentence", [], "該当文のみ") : T("cardContextSurrounding", [], "前後の文");
  if (state.view.showContext) return T("cardContextToggle", [mode], `文脈の範囲を切り替え（現在：${mode}）`);
  if (!context.shown) return T("cardContextShow", [], "このカードの文脈を表示");
  const phase = contextPhases.get(entry.id) || 1;
  return phase === 1 ? T("cardContextToggle", [mode], `文脈の範囲を切り替え（現在：${mode}）`) : T("cardContextHide", [], "このカードの文脈を非表示");
}

// A plain cycling button, hidden until the card is hovered or focused. With the
// global checkbox on it toggles the range; with it off it cycles
// show -> switch range -> hide for that card.
function contextButton(entry, context) {
  const button = el("button", undefined, "context-button");
  button.type = "button";
  button.append(contextIcon());
  const label = contextActionLabel(entry, context);
  button.title = label; button.setAttribute("aria-label", label);
  button.addEventListener("click", event => { event.stopPropagation(); cycleContextCard(entry.id); });
  return button;
}

function exampleView(example, index, entry, context, controls = false) {
  const div = el("div", undefined, "example");
  div.dataset.exampleKey = Core.exampleKey(example);
  if (context.shown) div.append(highlightedText("blockquote", Notebook.exampleText(example, context.mode), index, "quote"));
  if (example.note) div.append(highlightedText("p", example.note, index, "example-note"));
  const footer = source(example, entry); div.append(footer);
  if (controls) { footer.classList.add("has-context"); footer.prepend(contextButton(entry, context)); }
  const actions = footer.querySelector(".source-actions");
  const text = Notebook.exampleText(example, "sentence");
  if (text) {
    const saved = favoriteKeys().has(`${Core.normalize(text)}\n${Core.safeUrl(example.url)}`);
    const favorite = el("button", saved ? T("cardFavoriteSaved", [], "保存済み") : T("cardFavoriteSave", [], "文をお気に入りに保存"), "favorite-example");
    favorite.disabled = saved;
    favorite.addEventListener("click", async () => {
      favorite.disabled = true;
      try { await send({ type: "save-favorite", favorite: { text, url: example.url, title: example.title } }); }
      catch (e) { favorite.disabled = false; status(e.message, true); }
    });
    actions.append(favorite);
  }
  return div;
}

function cardDisplaySettings() { return Core.sanitizeSettings(state.data.settings); }

function classification(entry, settings = cardDisplaySettings()) {
  const row = el("div", undefined, "entry-classification");
  if (settings.showCardPos) {
    const position = Notebook.partOfSpeech(entry);
    const pos = el("span", cardPosLabel(position), "dictionary-pos");
    pos.title = cardPosDescription(position);
    row.append(pos);
  }
  if (settings.showCardGenerality && state.view.showGenerality) {
    const info = Notebook.generality(entry);
    const badge = el("span", undefined, "generality-label");
    if (info.band !== "excluded") {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("width", "16"); svg.setAttribute("height", "16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
      if (info.size === null) {
        const circle = document.createElementNS(svg.namespaceURI, "circle"), mark = document.createElementNS(svg.namespaceURI, "path");
        for (const [key, value] of Object.entries({ cx: "8", cy: "8", r: "6", fill: "none", stroke: "currentColor", "stroke-width": "1.4" })) circle.setAttribute(key, value);
        for (const [key, value] of Object.entries({ d: "M6.3 6a1.8 1.8 0 0 1 3.5.5C9.8 7.8 8 7.8 8 9.2M8 11.3h.01", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round" })) mark.setAttribute(key, value);
        svg.append(circle, mark);
      } else {
        const active = { common: 3, medium: 2, standard: 1, extended: 0 }[info.band];
        [[1, 10, 4], [6, 6, 8], [11, 2, 12]].forEach(([x, y, height], i) => {
          const bar = document.createElementNS(svg.namespaceURI, "rect");
          for (const [key, value] of Object.entries({ x, y, width: 3, height, rx: .8 })) bar.setAttribute(key, String(value));
          bar.setAttribute("class", "generality-bar" + (i < active ? " is-on" : ""));
          svg.append(bar);
        });
      }
      badge.append(svg);
    }
    if (info.band === "excluded") badge.append(el("span", cardGeneralityLabel(info.band, info.label)));
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", cardGeneralityAria(info));
    badge.title = cardGeneralityTitle(info);
    row.append(badge);
  }
  if (settings.showCardInflections) row.append(wordDetailsView(entry));
  return row.childElementCount ? row : null;
}

function wordDetailsView(entry) {
  const details = el("details", undefined, "word-details");
  details.append(el("summary", T("cardInflections", [], "活用形・綴り")));
  let loaded = false, detailBody;
  details.addEventListener("toggle", () => {
    if (detailBody) detailBody.hidden = !details.open;
    if (!details.open || loaded || !details.isConnected) return;
    loaded = true;
    const body = el("div", undefined, "word-details-body"), result = el("div");
    const words = [...new Set(Core.tokenize(entry.text).map(token => token.word))];
    const appendVariants = (target, info) => {
      if (info.variants.length) {
        target.append(el("h4", T("cardRegionsHeading", [], "地域別の綴り・表記揺れ候補")));
        const list = el("dl", undefined, "variant-list");
        const regionText = region => {
          const regionLabel = REGION_KEYS[region.region] ? T(REGION_KEYS[region.region], [], region.label) : region.label;
          const statusKey = VARIANT_LEVEL_KEYS[region.level];
          const statusLabel = statusKey ? T(statusKey, [], region.status) : region.status;
          return T("cardLabelValue", [regionLabel, statusLabel], `${region.label}：${region.status}`);
        };
        for (const variant of info.variants) list.append(el("dt", variant.word), el("dd", variant.regions.map(regionText).join(" / ")));
        target.append(list, el("p", T("cardVariantsHelp", [], "標準以外の候補や空白・ハイフンの違いは表示のみです。候補を自動で登録・統合しません。"), "help"));
      } else target.append(el("p", T("cardNoVariants", [], "同梱辞書に地域別の綴り・表記揺れの候補はありません。"), "help"));
    };
    const show = word => {
      result.replaceChildren();
      const info = dictionaryDetails(word);
      for (const paradigm of info.paradigms) {
        const posLabel = posCodesLabel(PARADIGM_POS_CODES[paradigm.posCode], paradigm.pos);
        result.append(el("h4", T("cardParadigmTitle", [paradigm.base, posLabel], `${paradigm.base}（${paradigm.pos}）`)));
        const list = el("dl", undefined, "inflection-list");
        for (const form of paradigm.forms) {
          const formLabel = SLOT_KEYS[form.slot] ? T(SLOT_KEYS[form.slot], [], form.label) : form.label;
          list.append(el("dt", formLabel), el("dd", form.words.join(" / ")));
        }
        result.append(list);
      }
      if (!info.paradigms.length) result.append(el("p", T("cardNoInflections", [], "この表現の活用形情報はありません。")));
      appendVariants(result, info);
    };
    body.append(el("p", entry.mode === "exact" ? T("cardExactHelp", [], "この登録は完全一致です。以下は辞書上の参考情報です。") : T("cardDictionaryHelp", [], "辞書上の候補です。文中の品詞・意味を判定するものではありません。"), "help"));
    if (words.length > 1) {
      const expression = dictionaryDetails(entry.text);
      if (expression.variants.length) appendVariants(body, expression);
      const label = el("label", T("cardSelectWord", [], "単語を選択")), select = el("select"); select.setAttribute("aria-label", T("cardSelectWordAria", [], "活用形を確認する単語"));
      for (const word of words) { const option = el("option", word); option.value = word; select.append(option); }
      select.addEventListener("change", () => show(select.value)); label.append(select); body.append(label);
    }
    body.append(result); detailBody = body;
    body.id = "word-details-" + entry.id; details.querySelector("summary").setAttribute("aria-controls", body.id);
    details.closest(".entry-top").append(body); show(words[0] || "");
  });
  return details;
}

export function renderGeneralityStats(stats) {
  const table = el("table");
  const head = el("tr"); for (const text of [T("cardStatsBand", [], "一般度の区分"), T("cardStatsSaved", [], "登録数"), T("cardStatsLearned", [], "学習済み数")]) head.append(el("th", text));
  table.append(head);
  for (const item of stats) {
    const row = el("tr"); row.append(el("td", item.band === "excluded" ? T("cardStatsExcluded", [], "対象外（フレーズ、ハイフン語）") : cardGeneralityLabel(item.band, item.label)), el("td", String(item.count)), el("td", String(item.learned))); table.append(row);
  }
  $("generality-counts").replaceChildren(table);
}

function favoriteMeta(entry) {
  const meta = el("div", undefined, "favorite-meta");
  const url = Core.safeUrl(entry.url);
  if (url) {
    const link = el("a", entry.title || url, "source-link");
    link.href = url; link.title = entry.title || url; link.target = "_blank"; link.rel = "noopener noreferrer";
    meta.append(link);
  }
  const dates = el("span", undefined, "source-dates");
  for (const date of Notebook.sourceDates(entry)) {
    const time = el("time", cardDateText(date));
    time.dateTime = date.value; time.title = cardDateTitle(date);
    dates.append(time);
  }
  meta.append(dates);
  return meta;
}

export function favoriteCard(entry) {
  const card = el("article", undefined, "entry favorite-entry"); card.dataset.id = entry.id;
  card.append(el("h3", T("cardFavoriteHeading", [], "お気に入りの文"), "sr-only"));
  const settings = cardDisplaySettings();
  const top = el("div", undefined, "entry-top"), heading = el("div", undefined, "entry-heading");
  const selectionBadge = el("span", T("cardSelected", [], "選択中"), "selection-badge"); selectionBadge.hidden = true;
  heading.append(selectionBadge);
  if (settings.showCardTags) heading.append(ui.tagList(entry));
  const actions = el("div", undefined, "entry-actions");
  const edit = entryAction(T("cardEdit", [], "編集"), "m4 16 12-12 4 4-12 12-5 1zM13 7l4 4"); edit.addEventListener("click", () => ui.openFavorite(entry));
  const remove = entryAction(T("cardRemove", [], "削除"), "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7", true); remove.addEventListener("click", () => removeItem(entry.id, true));
  actions.append(edit, remove);
  top.append(favoriteMeta(entry), heading, actions); card.append(top, el("blockquote", entry.text, "quote favorite-sentence"));
  if (entry.note) card.append(el("p", entry.note, "entry-note"));
  bindCardSelection(card, entry.id);
  return card;
}

export function wordCard(entry, index, options = {}) {
  const card = el("article", undefined, "entry"); card.dataset.id = entry.id; card.classList.add("word-entry");
  const settings = cardDisplaySettings();
  const top = el("div", undefined, "entry-top"), heading = el("div", undefined, "entry-heading"), title = el("div", undefined, "entry-word");
  const headingText = Notebook.headword(entry), base = Notebook.baseLabel(entry);
  title.append(el("h3", headingText)); title.title = entry.text;
  if (base && settings.showCardBase) {
    const baseNote = el("span", base, "entry-base");
    baseNote.title = T("cardBaseTitle", [base], `基本形：${base}`);
    baseNote.setAttribute("aria-label", T("cardBaseAria", [base], `基本形 ${base}`));
    title.append(baseNote);
  }
  if (Core.normalize(headingText) !== Core.normalize(entry.text)) title.append(el("span", T("cardSavedForm", [entry.text], `登録形 ${entry.text}`), "entry-form"));
  if (entry.learned) title.append(el("span", T("cardLearned", [], "学習済み"), "learned-label"));
  const selectionBadge = el("span", T("cardSelected", [], "選択中"), "selection-badge"); selectionBadge.hidden = true;
  title.append(selectionBadge);
  const buttons = el("div", undefined, "entry-actions");
  const edit = entryAction(T("cardEdit", [], "編集"), "m4 16 12-12 4 4-12 12-5 1zM13 7l4 4"); edit.addEventListener("click", () => ui.openEditor(entry));
  const remove = entryAction(T("cardRemove", [], "削除"), "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7", true); remove.addEventListener("click", () => removeItem(entry.id));
  const learned = entryAction(entry.learned ? T("cardMarkLearning", [], "学習中に戻す") : T("cardMarkLearned", [], "学習済みにする"), "m4 12 5 5L20 6"); learned.setAttribute("aria-pressed", String(!!entry.learned));
  learned.addEventListener("click", async () => { learned.disabled = true; try { await send({ type: "bulk", collection: "entries", ids: [entry.id], operation: "learned", learned: !entry.learned }); await refreshData(); } catch (e) { learned.disabled = false; status(e.message, true); } });
  const identity = el("div", undefined, "entry-identity");
  identity.append(title);
  const info = classification(entry, settings);
  heading.append(identity);
  if (settings.showCardTags) heading.append(ui.tagList(entry));
  if (info) heading.append(info);
  buttons.append(edit, learned, remove);
  if (typeof options.onClose === "function") {
    const close = el("button", T("libClose", [], "閉じる"), "entry-close");
    close.id = "close-focused";
    close.type = "button";
    close.addEventListener("click", options.onClose);
    buttons.append(close);
  }
  top.append(heading, buttons); card.append(top);
  if (entry.note) card.append(highlightedText("p", entry.note, index, "entry-note"));
  const examples = [...(entry.examples || [])].reverse();
  if (state.view.site.length) examples.sort((a, b) => Number(state.view.site.includes(Notebook.sourceSite(b))) - Number(state.view.site.includes(Notebook.sourceSite(a))));
  const context = Notebook.contextState(state.view, entry.id);
  if (examples.length) {
    card.append(exampleView(examples[0], index, entry, context, true));
    // Collapsed examples build on first open; search re-renders often and must
    // not pay for every collapsed example.
    if (examples.length > 1) { const details = el("details"); details.append(el("summary", T("cardMoreExamples", [], "ほかの使用例"))); details.buildExamples = () => { if (details.dataset.built) return; details.dataset.built = "1"; for (const example of examples.slice(1)) details.append(exampleView(example, index, entry, context)); }; details.addEventListener("toggle", () => { if (details.open) details.buildExamples(); }); card.append(details); }
  } else card.append(el("p", T("cardNoExamplesHelp", [], "Webページから同じ表現を登録すると、文脈と出典が追加されます。"), "help"), source(undefined, entry));
  bindCardSelection(card, entry.id);
  return card;
}

export function appendCards(entries, from, to, index, focused) {
  const list = $("entries");
  for (const entry of entries.slice(from, to)) {
    if (focused && entry.id === focused.id) continue;
    list.append(state.tab === "favorites" ? favoriteCard(entry) : wordCard(entry, index));
  }
}
