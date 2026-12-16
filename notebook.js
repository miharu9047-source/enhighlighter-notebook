(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./core.js"));
  else root.EnHighlighterNotebook = factory(root.EnHighlighterCore);
})(globalThis, function (Core) {
  "use strict";
  const POS_CODES = Object.freeze(["n", "v", "j", "r", "p", "e", "c", "d", "i"]);
  const POS_META = Object.freeze({
    n: Object.freeze({ label: "名詞", key: "posNoun" }),
    v: Object.freeze({ label: "動詞", key: "posVerb" }),
    j: Object.freeze({ label: "形容詞", key: "posAdjective" }),
    r: Object.freeze({ label: "副詞", key: "posAdverb" }),
    p: Object.freeze({ label: "代名詞", key: "posPronoun" }),
    e: Object.freeze({ label: "前置詞", key: "posPreposition" }),
    c: Object.freeze({ label: "接続詞", key: "posConjunction" }),
    d: Object.freeze({ label: "限定詞", key: "posDeterminer" }),
    i: Object.freeze({ label: "間投詞", key: "posInterjection" })
  });
  const GENERALITY_META = Object.freeze({
    common: Object.freeze({ label: "小規模にも収録（35以下）", key: "generalityCommon" }),
    medium: Object.freeze({ label: "中規模で収録（36〜50）", key: "generalityMedium" }),
    standard: Object.freeze({ label: "標準規模で収録（51〜60）", key: "generalityStandard" }),
    extended: Object.freeze({ label: "大規模で収録（61〜70）", key: "generalityExtended" }),
    unknown: Object.freeze({ label: "不明", key: "generalityUnknown" }),
    excluded: Object.freeze({ label: "対象外", key: "generalityExcluded" })
  });
  const POSITIONS = Object.freeze(POS_CODES.map(code => POS_META[code].label));
  const GENERALITY = Object.freeze(Object.fromEntries(Object.entries(GENERALITY_META).map(([band, meta]) => [band, meta.label])));
  const DEFAULT_VIEW = Object.freeze({ searchScope: "term", searchMatch: "contains", searchInflections: false, pos: Object.freeze([]), generality: Object.freeze([]), showGenerality: true, sort: "created-desc", type: "all", status: "all", site: Object.freeze([]), tag: Object.freeze([]), dateFrom: "", dateTo: "", columns: 2, showContext: true, contextMode: "surrounding", contextCards: Object.freeze({}), randomSeed: 1 });
  function validDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
    const date = new Date(value + "T12:00:00Z");
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
  }
  function choices(value, clean) {
    const values = Array.isArray(value) ? value : [value];
    return [...new Set(values.filter(value => typeof value === "string").map(clean).filter(Boolean))];
  }
  // Per-card overrides are display preferences, never entry fields. Only the
  // exceptions are stored: "shown" (a card revealed while the global checkbox
  // is off) and "mode" (a range that differs from the top range default).
  function sanitizeContextCard(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const result = {};
    if (value.shown === true) result.shown = true;
    if (value.mode === "sentence" || value.mode === "surrounding") result.mode = value.mode;
    return Object.keys(result).length ? result : null;
  }
  function sanitizeContextCards(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const result = {};
    let count = 0;
    for (const [id, state] of Object.entries(value)) {
      if (typeof id !== "string" || !id || id.length > 100) continue;
      const clean = sanitizeContextCard(state);
      if (!clean) continue;
      result[id] = clean;
      if (++count >= 5000) break;
    }
    return result;
  }
  function contextState(view, id) {
    const card = view.contextCards?.[id];
    const mode = card?.mode === "sentence" || card?.mode === "surrounding" ? card.mode : view.contextMode;
    return {
      shown: view.showContext !== false || card?.shown === true,
      mode: mode === "sentence" ? "sentence" : "surrounding"
    };
  }
  function sanitizeView(input = {}) {
    input = input && typeof input === "object" ? input : {};
    const contextMode = input.contextMode === "sentence" ? "sentence" : "surrounding";
    const contextCards = sanitizeContextCards(input.contextCards);
    for (const [id, card] of Object.entries(contextCards)) {
      if (card.mode === contextMode) delete card.mode;
      if (!card.shown && !card.mode) delete contextCards[id];
    }
    return {
      searchScope: ["term", "all"].includes(input.searchScope) ? input.searchScope : DEFAULT_VIEW.searchScope,
      searchMatch: ["contains", "prefix", "suffix"].includes(input.searchMatch) ? input.searchMatch : DEFAULT_VIEW.searchMatch,
      searchInflections: input.searchInflections === true,
      sort: ["created-desc", "created-asc", "alpha-asc", "alpha-desc", "random", "generality-asc", "generality-desc"].includes(input.sort) ? input.sort : DEFAULT_VIEW.sort,
      pos: choices(input.pos, value => POSITIONS.includes(value) || ["unknown", "excluded"].includes(value) ? value : ""),
      generality: choices(input.generality, value => Object.hasOwn(GENERALITY, value) ? value : ""),
      showGenerality: input.showGenerality !== false,
      type: ["all", "word", "phrase"].includes(input.type) ? input.type : DEFAULT_VIEW.type,
      status: ["all", "learning", "learned"].includes(input.status) ? input.status : "all",
      site: choices(input.site, value => value.slice(0, 300)),
      tag: choices(input.tag, value => value === "untagged" ? value : value.length <= 3000 && value.startsWith("tag:") && Core.normalize(value.slice(4)) ? "tag:" + Core.normalize(value.slice(4)) : ""),
      dateFrom: validDay(input.dateFrom), dateTo: validDay(input.dateTo),
      columns: [1, 2, 3].includes(Number(input.columns)) ? Number(input.columns) : DEFAULT_VIEW.columns,
      showContext: input.showContext !== false,
      contextMode,
      contextCards,
      randomSeed: Number.isSafeInteger(input.randomSeed) ? input.randomSeed : 1
    };
  }
  function dateKey(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  function sourceSite(example) {
    const safe = Core.safeUrl(example?.url);
    if (!safe) return "__manual__";
    const url = new URL(safe);
    return url.protocol === "file:" ? "__file__" : url.host.toLowerCase();
  }
  function siteLabel(site) { return site === "__file__" ? "ローカルファイル" : site === "__manual__" ? "出典なし" : site; }
  function sites(entries) {
    const result = new Set();
    for (const entry of entries) {
      if (!entry.examples?.length) result.add("__manual__");
      for (const example of entry.examples || []) result.add(sourceSite(example));
    }
    return [...result].sort((a, b) => siteLabel(a).localeCompare(siteLabel(b), "en"));
  }
  const isPhrase = entry => Core.displayText(entry.text).split(" ").filter(word => /[a-z]/i.test(word)).length > 1;
  const classificationExcluded = entry => isPhrase(entry) || /[a-z][-‐‑][a-z]/i.test(Core.normalize(entry.text));
  function baseForm(entry) {
    const text = Core.displayText(entry.text);
    if ((entry.mode || "pattern") === "exact" || Core.tokenize(text).length !== 1) return "";
    const base = Core.lemma(text);
    return base && Core.isKnown(base) && Core.normalize(base) !== Core.normalize(text) ? base : "";
  }
  function headword(entry) {
    const text = Core.displayText(entry.text), base = baseForm(entry);
    if (!base) return text;
    // Keep the stored selection intact, but prefer a registered base form as the
    // visible heading. A form that was never saved is shown as a base-form note.
    const registered = [text, ...(entry.examples || []).map(example => Core.displayText(example.selected)).filter(Boolean)];
    return registered.find(value => Core.normalize(value) === Core.normalize(base)) || text;
  }
  function baseLabel(entry) {
    const base = baseForm(entry);
    return base && Core.normalize(base) !== Core.normalize(headword(entry)) ? base : "";
  }
  function termTexts(entry) {
    const values = new Set([Core.displayText(entry.text)]);
    const head = headword(entry), base = baseForm(entry);
    if (head) values.add(head);
    if (base) values.add(base);
    return [...values].filter(Boolean);
  }
  const WORD_CHAR = /[a-z0-9]/;
  function isWordStart(text, at) {
    if (at <= 0) return true;
    const prev = text[at - 1];
    if (WORD_CHAR.test(prev)) return false;
    if (prev === "'" && at >= 2 && WORD_CHAR.test(text[at - 2])) return false;
    return true;
  }
  function isWordEnd(text, end) {
    if (end >= text.length) return true;
    const next = text[end];
    if (WORD_CHAR.test(next)) return false;
    if (next === "'" && end + 1 < text.length && WORD_CHAR.test(text[end + 1])) return false;
    return true;
  }
  function matchesText(text, needle, matchMode) {
    if (!text || !needle) return false;
    if (matchMode !== "prefix" && matchMode !== "suffix") return text.includes(needle);
    let at = text.indexOf(needle);
    while (at !== -1) {
      if (matchMode === "prefix" ? isWordStart(text, at) : isWordEnd(text, at + needle.length)) return true;
      at = text.indexOf(needle, at + 1);
    }
    return false;
  }
  function partOfSpeech(entry) {
    const excluded = classificationExcluded(entry);
    if (excluded) return {codes:[], candidates:[], band:"excluded", label:"対象外", description:"フレーズ・ハイフン語は現在の品詞判定の対象外です。品詞がないという意味ではありません。"};
    const words = new Set([Core.displayText(entry.text)]);
    if ((entry.mode || "pattern") !== "exact") {
      const base = Core.lemma(entry.text);
      if (base) { words.add(base); for (const form of Core.forms(base) || []) words.add(form); }
    }
    const found = new Set([...words].flatMap(word => Core.posCodes(word)));
    const codes = POS_CODES.filter(code => found.has(code));
    const candidates = codes.map(code => POS_META[code].label);
    const band = candidates.length ? "known" : "unknown";
    const label = candidates.join("・") || "不明";
    const description = candidates.length ? "登録した形と基本形・活用形の辞書候補をまとめています。文中の品詞を判定したものではありません。" : "同梱辞書に品詞情報がありません。";
    return {codes, candidates, band, label, description};
  }
  function generality(entry) {
    const excluded = classificationExcluded(entry);
    const size = excluded ? null : Core.generalitySize(entry.text);
    const band = excluded ? "excluded" : size === null ? "unknown" : size <= 35 ? "common" : size <= 50 ? "medium" : size <= 60 ? "standard" : "extended";
    return { size, band, label: GENERALITY[band] };
  }
  function generalityStats(entries) {
    const counts = Object.fromEntries(Object.entries(GENERALITY).map(([band,label]) => [band,{band,label,count:0,learned:0}]));
    for (const entry of entries) { const item = counts[generality(entry).band]; item.count++; if (entry.learned === true) item.learned++; }
    return Object.values(counts);
  }
  function favoriteView(view) {
    return { ...view, type:"all", status:"all", pos:[], generality:[], sort:view.sort.startsWith("generality-") ? "created-desc" : view.sort };
  }
  function tags(entries) {
    const labels = new Map();
    for (const entry of entries) for (const tag of entry.tags || []) if (!labels.has(Core.normalize(tag))) labels.set(Core.normalize(tag), tag);
    return [...labels.values()].sort((a, b) => a.localeCompare(b, "ja", { sensitivity: "base", numeric: true }));
  }
  const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  // Entries are replaced wholesale on every write, so a WeakMap keeps derived
  // search/sort/classification data valid without retaining removed entries.
  const preparedEntries = new WeakMap();
  function preparedEntry(entry) {
    let record = preparedEntries.get(entry);
    if (record) return record;
    const examples = entry.examples || [];
    const terms = termTexts(entry);
    const fields = [...terms, entry.note, ...examples.flatMap(example => [example.context, example.sentence, example.selected, example.title, example.note])].filter(Boolean);
    record = {
      termNorm: terms.map(Core.normalize).filter(Boolean),
      termFields: terms,
      allNorm: fields.map(Core.normalize).filter(Boolean),
      fields,
      tags: (entry.tags || []).map(tag => Core.normalize(tag)),
      sites: examples.length ? [...new Set(examples.map(example => sourceSite(example)))] : ["__manual__"],
      created: Date.parse(entry.createdAt) || 0,
      day: dateKey(entry.createdAt),
      phrase: isPhrase(entry),
      headword: headword(entry),
      pos: partOfSpeech(entry),
      generality: generality(entry)
    };
    preparedEntries.set(entry, record);
    return record;
  }
  function selectEntries(entries, input, query = "") {
    const view = sanitizeView(input), needle = Core.normalize(query);
    let searchIndex;
    if (view.searchInflections && /^[a-z]+(?:'[a-z]+)*(?: [a-z]+(?:'[a-z]+)*)*$/.test(needle)) {
      try { searchIndex = Core.compileEntries([{ id:"search", text:needle, pattern:needle, mode:"inflect" }]); }
      catch { /* Long queries retain literal substring search. */ }
    }
    if (view.dateFrom && view.dateTo && view.dateFrom > view.dateTo) return [];
    const result = entries.filter(entry => {
      if (view.status === "learned" && entry.learned !== true || view.status === "learning" && entry.learned === true) return false;
      const prepared = preparedEntry(entry);
      if (view.pos.length && !view.pos.some(pos => prepared.pos.band === pos || prepared.pos.candidates.includes(pos))) return false;
      if (view.generality.length && !view.generality.includes(prepared.generality.band)) return false;
      if (view.tag.length && !view.tag.some(selected => selected === "untagged" ? !prepared.tags.length : prepared.tags.includes(selected.slice(4)))) return false;
      if (view.type === "phrase" && !prepared.phrase || view.type === "word" && prepared.phrase) return false;
      if (view.site.length && !prepared.sites.some(site => view.site.includes(site))) return false;
      if (view.dateFrom && (!prepared.day || prepared.day < view.dateFrom) || view.dateTo && (!prepared.day || prepared.day > view.dateTo)) return false;
      if (!needle) return true;
      const searchable = view.searchScope === "term" ? prepared.termNorm : prepared.allNorm;
      const fields = view.searchScope === "term" ? prepared.termFields : prepared.fields;
      return searchable.some(text => matchesText(text, needle, view.searchMatch)) || !!searchIndex && fields.some(text => text && Core.findMatches(text, searchIndex).length > 0);
    });
    // Precompute the timestamp and random rank once instead of inside the
    // O(n log n) comparator, and reuse one collator for every comparison.
    const randomRanks = view.sort === "random" ? new Map(result.map(entry => [entry, randomRank(entry.id, view.randomSeed)])) : null;
    result.sort((a, b) => {
      const pa = preparedEntry(a), pb = preparedEntry(b);
      let compared = 0;
      if (view.sort === "random") compared = randomRanks.get(a) - randomRanks.get(b);
      else if (view.sort === "alpha-asc") compared = collator.compare(pa.headword, pb.headword);
      else if (view.sort === "alpha-desc") compared = collator.compare(pb.headword, pa.headword);
      else if (view.sort.startsWith("generality-")) {
        const x = pa.generality.size, y = pb.generality.size;
        compared = x === null || y === null ? Number(x === null) - Number(y === null) : (x-y) * (view.sort.endsWith("desc") ? -1 : 1);
      }
      else compared = (pa.created - pb.created) * (view.sort.endsWith("desc") ? -1 : 1);
      if (compared) return compared;
      if (pa.headword !== pb.headword) return collator.compare(pa.headword, pb.headword);
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return result;
  }
  function randomRank(id, seed) {
    let n = 2166136261;
    for (const c of `${seed}:${id}`) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    n ^= n >>> 16; n = Math.imul(n, 0x7feb352d); n ^= n >>> 15;
    return n >>> 0;
  }
  function exampleText(example, mode = "surrounding") {
    if (mode !== "sentence") return example.context || example.sentence || example.selected || "";
    if (example.sentence) return example.sentence;
    const context = example.context || example.selected || "";
    const selected = example.selected || "";
    const start = context.toLowerCase().indexOf(selected.toLowerCase());
    return start >= 0 && selected ? Core.contextAround(context, start, start + selected.length).sentence : context;
  }
  function sourceDates(example, entry) {
    const item = entry || example, day = dateKey(item?.createdAt);
    return day ? [{ label: "登録", day, value: item.createdAt }] : [];
  }
  return { DEFAULT_VIEW, POS_CODES, POS_META, POSITIONS, GENERALITY_META, GENERALITY, sanitizeView, contextState, dateKey, sourceSite, siteLabel, sites, tags, isPhrase, baseForm, headword, baseLabel, partOfSpeech, generality, generalityStats, favoriteView, selectEntries, exampleText, sourceDates };
});
