// English and favorite editors.
import { Core, Notebook, T, $, el, state, send, status } from "./library.js";

function inputTags(id) { return Core.cleanTags($(id).value.split(/[,、，]/)); }

function automaticMatchingOptions() {
  const settings = Core.sanitizeSettings(state.data.settings);
  return { autoSeparablePhrasal: settings.autoSeparablePhrasal, autoGeneralObject: settings.autoGeneralObject };
}

function editValue() {
  const settings = Core.sanitizeSettings(state.data.settings);
  const value = { text: $("entry-text").value, mode: $("entry-mode").value, pattern: $("entry-pattern").value, maxGap: $("entry-gap").value, note: $("entry-note").value, tags: inputTags("entry-tags") };
  const current = state.editing ? state.data.entries.find(item => item.id === state.editing) : null;
  if (current?.genericGap === true && value.pattern.includes("*")) value.genericGap = true;
  else if (!state.editing && settings.autoGeneralObject && value.pattern.includes("*")) value.genericGap = true;
  return Core.validateEntry(value);
}

function refreshEditor() {
  $("pattern-field").hidden = $("entry-mode").value === "exact";
  $("gap-field").hidden = $("entry-mode").value !== "pattern";
  const result = $("try-result"); result.replaceChildren();
  const text = $("try-text").value;
  if (!text) return;
  try {
    const entry = { ...editValue(), learned: false, id: "preview" };
    const matches = Core.findMatches(text, [entry]);
    const ranges = matches.flatMap(m => m.ranges).sort((a, b) => a.start - b.start);
    let end = 0;
    for (const range of ranges) {
      const start = Math.max(end, range.start);
      if (range.end <= start) continue;
      result.append(document.createTextNode(text.slice(end, start)), el("mark", text.slice(start, range.end)));
      end = range.end;
    }
    result.append(document.createTextNode(text.slice(end)), el("div", T("editorMatchCount", [String(matches.length)], `${matches.length}か所一致`), "muted"));
  } catch (e) { result.textContent = e.message; }
}

let editingExamples = [];
let newExamples = [];
let favoriteBaseline = "";

function favoriteState() {
  return JSON.stringify({
    text: $("favorite-text").value,
    note: $("favorite-note").value,
    tags: $("favorite-tags").value,
    url: $("favorite-url").value
  });
}

function closeFavorite() {
  if (favoriteState() !== favoriteBaseline && !confirm(T("editorDiscardConfirm", [], "保存していない変更があります。破棄しますか？"))) return;
  $("favorite-editor").close();
}

function resetNewExampleForm() {
  $("new-example-text").value = "";
  $("new-example-note").value = "";
  $("new-example-url").value = "";
  $("new-example-title").value = "";
  $("new-example-error").textContent = "";
  $("new-example-form").hidden = true;
}

function renderNewExamples() {
  const list = $("new-example-list");
  list.replaceChildren();
  newExamples.forEach((example, index) => {
    const row = el("div", undefined, "editor-example new-example-pending");
    row.append(el("blockquote", example.sentence || example.context || example.selected || T("editorNoSentence", [], "（英文なし）"), "editor-example-text"));
    if (example.note) row.append(el("p", example.note, "example-note"));
    const actions = el("div", undefined, "editor-example-actions");
    const remove = el("button", T("editorCancelAdd", [], "追加を取り消す"), "example-action danger"); remove.type = "button";
    remove.addEventListener("click", () => { newExamples.splice(index, 1); renderNewExamples(); });
    actions.append(remove); row.append(actions); list.append(row);
  });
}

function addNewExample() {
  try {
    const sentence = $("new-example-text").value.trim();
    const url = $("new-example-url").value.trim();
    if (!sentence) throw new Error(T("editorExampleRequired", [], "使用例の英文を入力してください。"));
    if (url && !Core.safeUrl(url)) throw new Error(T("editorUrlInvalid", [], "http・https・file のURLを指定してください。"));
    const selected = $("entry-text").value.trim();
    newExamples.push(Core.cleanExample({ selected, sentence, context: sentence, url, title: $("new-example-title").value, note: $("new-example-note").value }));
    resetNewExampleForm(); renderNewExamples();
  } catch (error) { $("new-example-error").textContent = error.message; }
}

function editorExampleRow(example, index) {
  const row = el("div", undefined, "editor-example");
  row.dataset.exampleIndex = String(index);
  row.dataset.exampleKey = Core.exampleKey(example);
  const head = el("div", undefined, "editor-example-head");
  head.append(el("blockquote", Notebook.exampleText(example, "sentence") || example.selected || T("editorNoText", [], "（文なし）"), "editor-example-text"));
  const url = Core.safeUrl(example.url);
  if (url) {
    const link = el("a", example.title || url, "editor-example-source"); link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
    head.append(link);
  } else head.append(el("span", example.title || T("editorManualExample", [], "手動で追加した使用例"), "editor-example-source muted"));
  const label = el("label", undefined, "editor-example-note");
  const textarea = el("textarea"); textarea.rows = 3; textarea.maxLength = Core.EXAMPLE_NOTE_LIMIT; textarea.value = example.note || "";
  textarea.placeholder = T("libNewExampleNotePlaceholder", [], "この文脈での意味や使い方");
  label.append(el("span", T("editorExampleNoteLabel", [], "この文脈でのメモ")), textarea);
  const actions = el("div", undefined, "editor-example-actions");
  const remove = el("button", T("editorDeleteExample", [], "この使用例を削除"), "example-action danger"); remove.type = "button";
  const pendingState = el("span", T("editorExamplePendingDelete", [], "保存するとこの使用例を削除します。"), "editor-example-state"); pendingState.hidden = true;
  remove.addEventListener("click", () => {
    const removed = row.dataset.removed !== "true";
    row.dataset.removed = String(removed);
    row.classList.toggle("is-removed", removed);
    textarea.disabled = removed;
    pendingState.hidden = !removed;
    remove.textContent = removed ? T("editorUndoDeleteExample", [], "削除を取り消す") : T("editorDeleteExample", [], "この使用例を削除");
  });
  actions.append(remove, pendingState);
  row.append(head, label, actions);
  return row;
}

function renderEditorExamples(entry) {
  editingExamples = Array.isArray(entry?.examples) ? entry.examples.map(example => ({ ...example })) : [];
  const section = $("entry-examples"), list = $("entry-example-list");
  list.replaceChildren();
  section.hidden = false;
  for (let index = editingExamples.length - 1; index >= 0; index--) list.append(editorExampleRow(editingExamples[index], index));
  renderNewExamples();
}

function editorExampleEdits() {
  const edits = [];
  for (const row of $("entry-example-list").children) {
    const index = Number(row.dataset.exampleIndex), example = editingExamples[index];
    if (!example) continue;
    if (row.dataset.removed === "true") edits.push({ index, key: row.dataset.exampleKey, remove: true });
    else {
      const note = row.querySelector("textarea").value;
      if (note !== (example.note || "")) edits.push({ index, key: row.dataset.exampleKey, note });
    }
  }
  return edits;
}

let editorBaseline = "";
function editorState() {
  return JSON.stringify({
    text: $("entry-text").value,
    tags: $("entry-tags").value,
    note: $("entry-note").value,
    mode: $("entry-mode").value,
    pattern: $("entry-pattern").value,
    gap: $("entry-gap").value,
    examples: [...$("entry-example-list").children].map(row => [row.dataset.removed === "true", row.querySelector("textarea")?.value || ""]),
    newExamples,
    newExample: { text: $("new-example-text").value, note: $("new-example-note").value, url: $("new-example-url").value, title: $("new-example-title").value }
  });
}

function closeEditor() {
  if (editorState() !== editorBaseline && !confirm(T("editorDiscardConfirm", [], "保存していない変更があります。破棄しますか？"))) return;
  $("editor").close();
}

export function openEditor(entry) {
  state.editing = entry?.id || null;
  state.editingSnapshot = entry ? JSON.stringify(entry) : undefined;
  $("editor-title").textContent = state.editing ? T("editorEditTitle", [], "英語を編集") : T("libEditorAddTitle", [], "英語を追加");
  $("entry-text").value = entry?.text || "";
  $("entry-mode").value = entry?.mode || Core.sanitizeSettings(state.data.settings).defaultMatchMode;
  $("entry-pattern").value = entry?.pattern || "";
  $("entry-gap").value = entry?.maxGap || 6;
  $("entry-note").value = entry?.note || "";
  $("entry-tags").value = (entry?.tags || []).join(", ");
  $("try-text").value = entry?.examples?.at(-1)?.sentence || "";
  newExamples = []; resetNewExampleForm();
  renderEditorExamples(entry);
  editorBaseline = editorState();
  $("edit-error").textContent = ""; refreshEditor(); $("editor").showModal();
}

export function openFavorite(favorite) {
  state.favoriteEditing = favorite?.id || null;
  // Cards add an examples field for filtering; compare the original saved item.
  state.favoriteSnapshot = favorite ? JSON.stringify((state.data.favorites || []).find(item => item.id === favorite.id)) : undefined;
  $("favorite-text").value = favorite?.text || "";
  $("favorite-note").value = favorite?.note || "";
  $("favorite-tags").value = (favorite?.tags || []).join(", ");
  $("favorite-url").value = favorite?.url || "";
  favoriteBaseline = favoriteState();
  $("favorite-error").textContent = ""; $("favorite-editor").showModal();
}

export function initEditor() {
  $("add").addEventListener("click", () => state.tab === "entries" ? openEditor() : openFavorite());
  $("show-new-example").addEventListener("click", () => {
    $("new-example-form").hidden = false;
    $("new-example-error").textContent = "";
    $("new-example-text").focus();
  });
  $("cancel-new-example").addEventListener("click", resetNewExampleForm);
  $("add-new-example").addEventListener("click", addNewExample);
  $("entry-text").addEventListener("change", () => {
    if (!state.editing) {
      const suggestion = Core.registrationSuggestion($("entry-text").value, $("entry-mode").value, automaticMatchingOptions());
      $("entry-mode").value = suggestion.mode;
      $("entry-pattern").value = suggestion.pattern;
      if (suggestion.pattern.includes("*")) $("entry-gap").value = Core.sanitizeSettings(state.data.settings).autoWildcardGap;
    }
    refreshEditor();
  });
  $("entry-mode").addEventListener("change", () => {
    if (!state.editing) $("entry-pattern").value = Core.registrationSuggestion($("entry-text").value, $("entry-mode").value, automaticMatchingOptions()).pattern;
    refreshEditor();
  });
  for (const id of ["entry-text", "entry-mode", "entry-pattern", "entry-gap", "try-text"]) $(id).addEventListener("input", refreshEditor);
  for (const id of ["close-editor", "cancel-editor"]) $(id).addEventListener("click", closeEditor);
  $("editor").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
  $("edit-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.submitter; if (button) button.disabled = true;
    try {
      if (!$("new-example-form").hidden && ["new-example-text", "new-example-note", "new-example-url", "new-example-title"].some(id => $(id).value.trim())) throw new Error(T("editorPendingExampleError", [], "入力中の使用例は「追加する」を押すか、キャンセルしてください。"));
      const entry = editValue();
      const addExamples = newExamples.map(example => ({ ...example }));
      let result;
      if (state.editing) result = await send({ type: "update", id: state.editing, entry, expected: state.editingSnapshot, examples: editorExampleEdits(), addExamples });
      else result = await send({ type: "create", entry, addExamples });
      $("editor").close();
      // Falling outside the newest-100 example window is expected behavior, not
      // an error; keep the notice in the normal status styling.
      status(result?.dropped ? T("editorSavedDropped", [String(result.dropped)], `保存しました。使用例は最新100件まで保持するため、${result.dropped}件は保存されていません。`) : T("editorSaved", [], "保存しました。"));
    } catch (e) { $("edit-error").textContent = e.message; } finally { if (button) button.disabled = false; }
  });

  $("close-favorite").addEventListener("click", closeFavorite);
  $("favorite-editor").addEventListener("cancel", event => { event.preventDefault(); closeFavorite(); });
  $("favorite-form").addEventListener("submit", async event => {
    event.preventDefault(); const button = event.submitter; if (button) button.disabled = true;
    try {
      const favorite = { text: $("favorite-text").value, note: $("favorite-note").value, tags: inputTags("favorite-tags"), url: $("favorite-url").value };
      if (favorite.url && !Core.safeUrl(favorite.url)) throw new Error(T("editorUrlInvalid", [], "http・https・file のURLを指定してください。"));
      await send({ type: state.favoriteEditing ? "update-favorite" : "save-favorite", id: state.favoriteEditing, favorite, expected: state.favoriteSnapshot });
      $("favorite-editor").close();
    } catch (e) { $("favorite-error").textContent = e.message; } finally { if (button) button.disabled = false; }
  });
}
