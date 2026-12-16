/* A standalone reading copy: no scripts, extension URLs or access to live data. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./core.js"), require("./notebook.js"));
  else root.EnHighlighterExport = factory(root.EnHighlighterCore, root.EnHighlighterNotebook);
})(globalThis, function (Core, Notebook) {
  "use strict";
  const escape = text => String(text ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  function build(data, input, { kind = "entries", query = "", css = "", now = new Date(), i18n = null } = {}) {
    const T = (key, substitutions, fallback) => typeof i18n?.T === "function" ? i18n.T(key, substitutions, fallback) : fallback;
    const japanese = i18n ? i18n.language === "ja" : true;
    const locale = japanese ? "ja-JP" : "en-US";
    const listSeparator = japanese ? "・" : ", ";
    const positionLabel = position => {
      if (position.band === "excluded") return T("posExcluded", [], position.label);
      if (!position.candidates.length) return T("posUnknown", [], position.label);
      return (position.codes || []).map(code => {
        const meta = Notebook.POS_META[code];
        return meta ? T(meta.key, [], meta.label) : code;
      }).join(listSeparator);
    };
    const positionDescription = position => position.band === "excluded"
      ? T("posExcludedHelp", [], position.description)
      : T(position.candidates.length ? "posKnownHelp" : "posUnknownHelp", [], position.description);
    const generalityLabel = info => {
      const meta = Notebook.GENERALITY_META[info.band];
      return meta ? T(meta.key, [], info.label) : info.label;
    };
    const generalityTitle = info => info.band === "excluded"
      ? T("generalityExcludedHelp", [], "フレーズ・ハイフン語は一般度の判定対象外です。構成語からの推測は行いません。")
      : T("generalitySizeHelp", [String(info.size ?? ""), generalityLabel(info)], "ESDBの区分値。小さいほど一般的な語の目安で、出現回数・難易度ではありません。");
    const generalityText = info => info.size ?? (info.band === "excluded" ? T("generalityExcluded", [], "対象外") : T("generalityUnknown", [], "不明"));
    const view = Notebook.sanitizeView(input), favorite = kind === "favorites";
    const cardSettings = Core.sanitizeSettings(data.settings);
    const index = favorite ? null : Core.compileEntries(data.entries || []);
    const items = favorite ? (data.favorites || []).map(item => ({ ...item, examples: [{ ...item, sentence: item.text }] })) : data.entries || [];
    const entries = Notebook.selectEntries(items, favorite ? Notebook.favoriteView(view) : view, query);
    function text(value, highlight = true) {
      const original = String(value || "");
      if (!highlight) return escape(original);
      const ranges = Core.findMatches(original, index).flatMap(match => match.ranges).sort((a, b) => a.start - b.start);
      let result = "", end = 0;
      for (const range of ranges) {
        const start = Math.max(end, range.start);
        if (range.end <= start) continue;
        result += escape(original.slice(end, start)) + "<mark>" + escape(original.slice(start, range.end)) + "</mark>";
        end = range.end;
      }
      return result + escape(original.slice(end));
    }
    function source(example, entry) {
      const url = Core.safeUrl(example?.url);
      const dates = Notebook.sourceDates(example, entry).map(date => `<time datetime="${escape(date.value)}">${escape(japanese ? date.day.replaceAll("-", "/") : new Date(date.value).toLocaleDateString(locale))}</time>`).join("");
      return `<div class="source">${url ? `<a class="source-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(example.title || url)}</a>` : `<span class="source-link">${T("exportNoSource", [], "出典なし")}</span>`}<div class="source-actions"><span class="source-dates">${dates}</span></div></div>`;
    }
    function exampleView(example, entry, context) {
      return (context.shown ? `<blockquote class="quote">${text(Notebook.exampleText(example, context.mode))}</blockquote>` : "") +
        (example.note ? `<p class="example-note">${text(example.note)}</p>` : "") + source(example, entry);
    }
    const cards = entries.map(entry => {
      const context = Notebook.contextState(view, entry.id);
      const tags = cardSettings.showCardTags ? `<div class="tag-list">${(entry.tags || []).map(tag => `<span class="export-tag">${escape(tag)}</span>`).join("")}</div>` : "";
      const note = entry.note ? `<p class="entry-note">${text(entry.note, !favorite)}</p>` : "";
      if (favorite) return `<article class="entry"><blockquote class="quote favorite-sentence">${text(entry.text, false)}</blockquote>${note}${tags}${source(entry)}</article>`;
      const info = Notebook.generality(entry), position = Notebook.partOfSpeech(entry);
      const posHtml = cardSettings.showCardPos ? `<span title="${escape(positionDescription(position))}">${escape(positionLabel(position))}</span>` : "";
      const generalityHtml = cardSettings.showCardGenerality && view.showGenerality ? `<span title="${escape(generalityTitle(info))}">${escape(String(generalityText(info)))}</span>` : "";
      const classification = posHtml || generalityHtml ? `<div class="entry-classification">${posHtml}${generalityHtml}</div>` : "";
      const heading = Notebook.headword(entry), base = Notebook.baseLabel(entry);
      const baseText = T("exportBaseForm", [escape(base)], `基本形：${escape(base)}`);
      const baseNote = base && cardSettings.showCardBase ? `<span class="entry-base" title="${baseText}" aria-label="${baseText}">${escape(base)}</span>` : "";
      const storedNote = Core.normalize(heading) !== Core.normalize(entry.text) ? `<span class="entry-form">${T("exportStoredForm", [escape(entry.text)], `登録形 ${escape(entry.text)}`)}</span>` : "";
      const examples = [...(entry.examples || [])].reverse();
      if (view.site.length) examples.sort((a, b) => Number(view.site.includes(Notebook.sourceSite(b))) - Number(view.site.includes(Notebook.sourceSite(a))));
      return `<article class="entry"><h3>${escape(heading)}</h3>${baseNote}${storedNote}${entry.learned ? `<span class="learned-label">${T("cardLearned", [], "学習済み")}</span>` : ""}${tags}${classification}${note}${examples[0] ? exampleView(examples[0], entry, context) : source(undefined, entry)}${examples.length > 1 ? `<details><summary>${T("exportMoreExamples", [], "ほかの使用例")}</summary>${examples.slice(1).map(example => exampleView(example, entry, context)).join("")}</details>` : ""}</article>`;
    }).join("");
    const title = favorite ? T("exportTitleFavorites", [], "お気に入りの文") : T("exportTitleEntries", [], "英語のノート");
    const notice = T("exportNotice", [], "このHTMLは書き出した時点の閲覧用コピーです。編集・更新は元のノートで行ってください。<br>翻訳などの拡張機能を使う場合は、その拡張の設定で「ファイルのURLへのアクセスを許可する」を有効にしてください。対応状況は各拡張機能によります。");
    const countText = favorite ? T("exportCountFavorites", [String(entries.length)], `${entries.length}件`) : T("exportCount", [String(entries.length)], `${entries.length}件`);
    const queryText = query ? T("exportQuery", [escape(query)], `検索：${escape(query)} · `) : "";
    const viewNote = T("exportViewNote", [], "ノートの表示条件を反映");
    const emptyText = T("exportEmpty", [], "条件に一致する項目がありません。");
    const readingLabel = T("exportReadingCopy", [], "閲覧用HTML");
    const lang = japanese ? "ja" : "en";
    return `<!doctype html><html lang="${lang}" data-enhighlighter-reading-copy data-theme="${Core.themeOf(data.settings?.theme).id}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title} · EnHighlighter</title><style>${css.replace(/<\/style/gi, "<\\/style")}
      .export-notice{padding:16px;background:var(--surface-2);border-radius:12px;margin:20px 0;font-size:14px}.export-tag{padding:2px 9px;border-radius:20px;background:var(--accent-soft);font-size:12px;overflow-wrap:anywhere}.entry mark{${Core.highlightCss(data.settings)}}.example-note{margin:6px 0;padding:7px 10px 7px 15px;border-left:3px solid var(--border);font-size:13px}.source,.source-actions{flex-wrap:wrap}.entry-base,.entry-form{font-size:11px;color:var(--muted);background:var(--surface-2);border-radius:5px;padding:1px 6px;white-space:nowrap}html[data-theme="dark-forest"] .entry-base{color:color-mix(in srgb,var(--accent-text) 88%,#000);background:color-mix(in srgb,var(--accent-soft) 90%,#000)}@media print{.entry{break-inside:avoid}.export-notice{font-size:11px}}
      :root{${Core.themeCss(data.settings?.theme)}}
      </style></head><body><main class="shell"><header class="header"><span class="brand">EnHighlighter</span><span class="privacy">${readingLabel} · ${escape(now.toLocaleDateString(locale))}</span></header><h1>${title}</h1><p class="export-notice">${notice}</p><div class="list-heading"><h2>${countText}</h2><span class="muted">${queryText}${viewNote}</span></div><section class="entries" data-columns="${view.columns}">${cards || `<p class="empty">${emptyText}</p>`}</section></main></body></html>`;
  }
  return { build };
});
