// JSON backup/import and the standalone reading copy.
import { Core, I18n, T, $, el, state, send, status } from "./library.js";

export function initTransfer() {
  $("export").addEventListener("click", async () => {
    try {
      const { data: latest = { entries: [], settings: Core.sanitizeSettings() } } = await chrome.storage.local.get("data");
      const backup = { version: Core.VERSION, exportedAt: new Date().toISOString(), entries: latest.entries, favorites: latest.favorites || [], settings: latest.settings };
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
      const link = el("a"); link.href = url; link.download = `enhighlighter-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000); status(T("transferBackupSaved", [], "バックアップをダウンロードしました。"));
    } catch (e) { status(T("transferBackupFailed", [e.message], `バックアップできませんでした：${e.message}`), true); }
  });
  $("reading-copy").addEventListener("click", async () => {
    $("reading-copy").disabled = true;
    try {
      const [{ data: latest = { entries: [] } }, response] = await Promise.all([chrome.storage.local.get("data"), fetch(chrome.runtime.getURL("ui.css"))]);
      if (!response.ok) throw new Error(T("transferCssLoadFailed", [], "表示用のファイルを読み込めませんでした。"));
      const html = globalThis.EnHighlighterExport.build(latest, state.view, { kind: state.tab, query: $("search").value, css: await response.text(), i18n: I18n });
      const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
      const link = el("a"); link.href = url; link.download = `enhighlighter-${state.tab}-${new Date().toISOString().slice(0, 10)}.html`; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status(T("transferReadingCopySaved", [], "閲覧用HTMLを保存しました。保存したファイルをChromeで開いてください。翻訳等の拡張は「ファイルのURLへのアクセス」を許可してください。編集は元のノートで行えます。"));
    } catch (e) { status(T("transferReadingCopyFailed", [e.message], `HTMLを保存できませんでした：${e.message}`), true); }
    finally { $("reading-copy").disabled = false; }
  });
  $("import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async event => {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error(T("transferFileTooLarge", [], "10MB以下のJSONファイルを選んでください。"));
      const imported = JSON.parse(await file.text());
      const result = await send({ type: "import", data: imported }); status(T("transferImported", [String(result.count)], `${result.count}件を読み込みました。同じルールの登録は使用例をまとめています。設定は現在のものを保持します。`));
    } catch (e) { status(T("transferImportFailed", [e.message], `読み込めませんでした：${e.message}`), true); } finally { event.target.value = ""; }
  });
}
