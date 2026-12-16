(() => {
"use strict";
importScripts("i18n.js", "lexicon-data.js", "lexicon.js", "morphology-rules.js", "morphology.js", "core.js");
const Core = EnHighlighterCore;
const T = (key, substitutions, fallback) => globalThis.EnHighlighterI18n?.T(key, substitutions, fallback) ?? fallback;
Core.setTranslator((key, substitutions, fallback) => T(key, substitutions, fallback));
let queue = Promise.resolve();
const empty = () => ({ version: Core.VERSION, entries: [], favorites: [], removed: [], settings: { ...Core.DEFAULT_SETTINGS } });
async function read() {
  const { data } = await chrome.storage.local.get("data");
  const normalized = { ...empty(), ...(data && typeof data === "object" ? data : {}) };
  for (const key of ["entries", "favorites", "removed"]) {
    if (!Array.isArray(normalized[key])) normalized[key] = [];
    else normalized[key] = normalized[key].filter(item => item && typeof item === "object" && !Array.isArray(item));
  }
  normalized.settings = Core.sanitizeSettings(normalized.settings);
  return normalized;
}
const key = Core.entryKey;
const favoriteKey = f => `${Core.normalize(f.text)}\n${Core.safeUrl(f.url)}`;
function appendExamples(entry, examples = []) {
  entry.examples = Array.isArray(entry.examples) ? entry.examples : [];
  // Iterate the sanitized copy; corrupted saved data must not fail restores
  // or save each character as a separate example.
  const incoming = Array.isArray(examples) ? examples : [];
  const index = new Map(entry.examples.map(example => [Core.exampleKey(example), example]));
  let added = 0, updated = 0;
  for (const example of incoming) {
    const k = Core.exampleKey(example), existing = index.get(k);
    if (existing) {
      const merged = Core.combineExample(existing, example);
      // Re-registering the same example only refreshes its order date; report
      // metadata completion separately from a plain duplicate.
      if (JSON.stringify({ ...merged, createdAt: "" }) !== JSON.stringify({ ...existing, createdAt: "" })) updated++;
      Object.assign(existing, merged);
    } else {
      entry.examples.push(example); index.set(k, example); added++;
    }
  }
  const before = entry.examples.length;
  entry.examples = Core.newestExamples(entry.examples);
  return { added, updated, dropped: Math.max(0, before - entry.examples.length) };
}
function cleanAddedExamples(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 500) throw new Error(T("bgExamplesToAddInvalid", [], "追加する使用例が正しくありません。"));
  return input.map(example => Core.cleanExample(example));
}
function mergeMetadata(existing, incoming) {
  // Preserve edits already made on this device, but recover missing annotations.
  if (!existing.note) existing.note = incoming.note || "";
  if (!existing.title && incoming.title) existing.title = incoming.title;
  existing.tags = Core.cleanTags([...(existing.tags || []), ...(incoming.tags || [])]);
}
function selectedItems(data, message, collection) {
  if (!["entries", "favorites"].includes(collection) || !Array.isArray(message.ids) || !message.ids.length || message.ids.length > 20000 || message.ids.some(id => typeof id !== "string") || new Set(message.ids).size !== message.ids.length) throw new Error(T("bgSelectionInvalid", [], "選択した項目が正しくありません。"));
  const index = new Map(data[collection].map(item => [item.id, item]));
  const items = message.ids.map(id => index.get(id));
  if (items.some(item => !item)) throw new Error(T("bgSelectionChanged", [], "選択した項目が変更されています。選び直してください。"));
  return items;
}
function rememberRemoval(data, collection, item) {
  const token = crypto.randomUUID();
  data.removed.push({ token, collection, item: JSON.parse(JSON.stringify(item)) }); data.removed = data.removed.slice(-100);
  trimRemovalHistory(data);
  return token;
}
function rememberBulkRemoval(data, collection, items) {
  const token = crypto.randomUUID();
  data.removed.push({ token, collection, items: JSON.parse(JSON.stringify(items)) }); data.removed = data.removed.slice(-100);
  trimRemovalHistory(data);
  return token;
}
// Besides the 100-entry bound, a byte bound keeps extreme items from
// exhausting the storage quota; the oldest history drops first.
function trimRemovalHistory(data) {
  while (data.removed.length > 1 && byteLength(data.removed) > MAX_BULK_UNDO_BYTES) data.removed.shift();
}
const MAX_BULK_UNDO_BYTES = 4 * 1024 * 1024;
function byteLength(value) {
  try {
    const text = JSON.stringify(value);
    return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
  } catch { return Infinity; }
}
async function mutate(message) {
  const data = await read();
  let result, write = true;
  if (message.type === "bulk") {
    const items = selectedItems(data, message, message.collection);
    const now = new Date().toISOString();
    if (message.operation === "remove") {
      const undoBytes = byteLength(items);
      if (undoBytes > MAX_BULK_UNDO_BYTES && message.allowNoUndo !== true) {
        write = false;
        result = { requiresConfirmation: true, count: items.length, undoBytes };
      } else {
        // Keep a bulk removal as one history entry so Undo restores every item.
        const token = message.allowNoUndo === true ? null : rememberBulkRemoval(data, message.collection, items);
        const ids = new Set(message.ids); data[message.collection] = data[message.collection].filter(item => !ids.has(item.id));
        result = { count: items.length, token, noUndo: message.allowNoUndo === true };
      }
    } else if (["tag-add", "tag-remove"].includes(message.operation)) {
      const [tag] = Core.cleanTags([message.tag]); if (!tag) throw new Error(T("bgTagRequired", [], "タグを指定してください。"));
      for (const item of items) {
        item.tags = message.operation === "tag-add" ? Core.cleanTags([...(item.tags || []), tag]) : (item.tags || []).filter(value => Core.normalize(value) !== Core.normalize(tag));
        item.updatedAt = now;
      }
    } else if (message.operation === "learned" && message.collection === "entries" && typeof message.learned === "boolean") {
      for (const item of items) { item.learned = message.learned; item.updatedAt = now; }
    } else throw new Error(T("bgBulkOperationInvalid", [], "一括操作が正しくありません。"));
    if (message.operation !== "remove") result = { count: items.length };
  } else if (message.type === "patch-entry") {
    const entry = data.entries.find(entry => entry.id === message.id);
    if (!entry) throw new Error(T("bgEntryNotFound", [], "登録が見つかりません。"));
    if (message.expected !== JSON.stringify([entry.note || "", entry.tags || []])) throw new Error(T("bgNoteTagsChanged", [], "別の操作でメモ・タグが変更されました。一度閉じて開き直してください。"));
    if (typeof message.note !== "string" || message.note.length > Core.ENTRY_NOTE_LIMIT) throw new Error(T("bgNoteTooLong", [Core.ENTRY_NOTE_LIMIT.toLocaleString("ja-JP")], `メモは${Core.ENTRY_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`));
    entry.tags = Core.cleanTags(message.tags); entry.note = message.note; entry.updatedAt = new Date().toISOString();
  } else if (message.type === "merge-entries") {
    const items = selectedItems(data, message, "entries");
    if (!Array.isArray(message.snapshots) || message.snapshots.length !== items.length || items.some((item, i) => JSON.stringify(item) !== message.snapshots[i])) throw new Error(T("bgMergeCandidatesChanged", [], "候補が変更されています。統合内容を確認し直してください。"));
    const merged = Core.mergeEntries(items, message.targetId);
    rememberRemoval(data, "merge", { text: merged.text, entries: items, after: merged });
    const ids = new Set(message.ids); data.entries = data.entries.filter(entry => !ids.has(entry.id)); data.entries.push(merged);
    result = { id: merged.id };
  } else if (message.type === "save") {
    if (typeof message.text !== "string" || !message.text.trim()) throw new Error(T("bgSelectEnglish", [], "登録する英語を選択してください。"));
    const example = Core.cleanExample(message.example);
    const suggestion = Core.registrationSuggestion(message.text, data.settings.defaultMatchMode, { autoSeparablePhrasal: data.settings.autoSeparablePhrasal, autoGeneralObject: data.settings.autoGeneralObject });
    const clean = Core.validateEntry({ ...suggestion, text: message.text, ...(data.settings.autoGeneralObject && suggestion.pattern.includes("*") ? { genericGap: true } : {}) });
    if (clean.pattern.includes("*")) clean.maxGap = data.settings.autoWildcardGap;
    const existing = Core.registrationEntry(data.entries, message.text, data.settings);
    let id;
    if (existing) {
      const reactivated = existing.learned === true, now = new Date().toISOString();
      if (reactivated) existing.learned = false;
      const { added, updated, dropped } = appendExamples(existing, [example]);
      existing.createdAt = now; existing.updatedAt = now;
      id = existing.id;
      result = { id, existing: true, reactivated, added, updated, duplicate: added === 0 && updated === 0, dropped };
    }
    else {
      const now = new Date().toISOString();
      const entry = { ...clean, patternSource: "auto", id: crypto.randomUUID(), createdAt: now, updatedAt: now, examples: [example] };
      data.entries.push(entry); id = entry.id;
      result = { id, existing: false, reactivated: false, added: 1, updated: 0, duplicate: false, dropped: 0 };
    }
    // The duplicate-cluster hint matters when a new registration lands in an
    // existing cluster; adding examples to an existing entry cannot change
    // the clusters, so repeated saves skip the whole-library scan.
    if (!result.existing) result.similar = Core.similarGroups(data.entries).some(group => group.length > 1 && group.some(entry => entry.id === id));
  } else if (message.type === "patch-example" || message.type === "remove-example") {
    const entry = data.entries.find(entry => entry.id === message.entryId);
    if (!entry) throw new Error(T("bgEntryMissingRefresh", [], "登録が見つかりません。画面を更新してください。"));
    if (!Array.isArray(entry.examples)) entry.examples = [];
    if (typeof message.exampleId !== "string" && typeof message.exampleKey !== "string") throw new Error(T("bgExampleNotSpecified", [], "使用例が指定されていません。"));
    const at = entry.examples.findIndex(item => typeof message.exampleId === "string" ? item.id === message.exampleId : Core.exampleKey(item) === message.exampleKey);
    if (at < 0) throw new Error(T("bgExampleMissingRefresh", [], "使用例が見つかりません。画面を更新してください。"));
    const example = entry.examples[at];
    if (message.expected !== undefined && message.expected !== JSON.stringify(example)) throw new Error(T("bgExampleChanged", [], "別の操作で使用例が変更されました。一度閉じて開き直してください。"));
    if (message.type === "patch-example") {
      if (typeof message.note !== "string") throw new Error(T("bgExampleNoteInvalid", [], "使用例のメモが正しくありません。"));
      if (message.note.length > Core.EXAMPLE_NOTE_LIMIT) throw new Error(T("bgExampleNoteTooLong", [Core.EXAMPLE_NOTE_LIMIT.toLocaleString(globalThis.EnHighlighterI18n?.language === "ja" ? "ja-JP" : "en-US")], `使用例のメモは${Core.EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`));
      example.note = message.note;
    } else {
      entry.examples.splice(at, 1);
      const token = rememberRemoval(data, "example", { entryId: entry.id, text: entry.text, example });
      result = { token, entryId: entry.id, remaining: entry.examples.length };
    }
    entry.updatedAt = new Date().toISOString();
  } else if (message.type === "remove" || message.type === "remove-favorite") {
    const collection = message.type === "remove" ? "entries" : "favorites";
    const item = data[collection].find(e => e.id === message.id);
    if (item) {
      const token = rememberRemoval(data, collection, item);
      data[collection] = data[collection].filter(e => e.id !== message.id);
      result = { token };
    }
  } else if (message.type === "clear-removed") {
    data.removed = [];
  } else if (message.type === "restore") {
    const at = message.token ? data.removed.findIndex(e => e.token === message.token) : data.removed.length - 1;
    if (at < 0) throw new Error(T("bgNothingToUndo", [], "取り消せる削除がありません。"));
    const record = data.removed[at], { collection } = record, item = record.item;
    if (collection === "merge") {
      const current = data.entries.find(entry => entry.id === item.after.id);
      if (JSON.stringify(current) !== JSON.stringify(item.after) || item.entries.some(old => old.id !== item.after.id && data.entries.some(entry => entry.id === old.id))) throw new Error(T("bgMergeEntryChanged", [], "統合後に登録が変更されたため、そのまま復元できません。"));
      data.entries = data.entries.filter(entry => entry.id !== item.after.id).concat(item.entries);
    } else if (collection === "example") {
      const entry = data.entries.find(entry => entry.id === item.entryId);
      if (!entry) throw new Error(T("bgExampleEntryMissing", [], "使用例の登録先が見つかりません。削除された可能性があります。"));
      if (!Array.isArray(entry.examples)) entry.examples = [];
      const k = Core.exampleKey(item.example), current = entry.examples.find(example => Core.exampleKey(example) === k);
      if (current) Object.assign(current, Core.combineExample(current, item.example));
      else entry.examples = Core.newestExamples([...entry.examples, item.example]);
      entry.updatedAt = new Date().toISOString();
    } else if (Array.isArray(record.items)) {
      let count = 0;
      const itemKey = collection === "entries" ? key : favoriteKey;
      const existingByKey = new Map();
      for (const item of data[collection]) {
        const k = itemKey(item);
        if (!existingByKey.has(k)) existingByKey.set(k, item);
      }
      for (const source of record.items) {
        const k = itemKey(source);
        const existing = existingByKey.get(k);
        if (!existing) { data[collection].push(source); existingByKey.set(k, source); count++; }
        else { if (collection === "entries") appendExamples(existing, source.examples); mergeMetadata(existing, source); }
      }
      result = { restored: { collection, count, text: "" } };
    } else {
      const existing = data[collection].find(e => collection === "entries" ? key(e) === key(item) : favoriteKey(e) === favoriteKey(item));
      if (!existing) data[collection].push(item);
      else { if (collection === "entries") appendExamples(existing, item.examples); mergeMetadata(existing, item); }
    }
    data.removed.splice(at, 1);
    // The notebook names what came back next to the undo controls.
    const text = collection === "merge" ? item?.after?.text : item?.text;
    if (!result) result = { restored: { collection, text: [...Core.displayText(text)].slice(0, 200).join("") } };
  } else if (message.type === "save-favorite") {
    const clean = Core.cleanFavorite(message.favorite);
    const existing = data.favorites.find(f => favoriteKey(f) === favoriteKey(clean));
    if (!existing) data.favorites.push({ ...clean, id: crypto.randomUUID() });
    else mergeMetadata(existing, clean);
    result = { existing: !!existing };
  } else if (message.type === "update-favorite") {
    const favorite = data.favorites.find(f => f.id === message.id);
    if (!favorite) throw new Error(T("bgFavoriteNotFound", [], "文が見つかりません。"));
    if (message.expected !== undefined && message.expected !== JSON.stringify(favorite)) throw new Error(T("bgChangedByOtherAction", [], "別の操作で変更されました。一度閉じて開き直してください。"));
    const clean = Core.cleanFavorite({ ...favorite, ...message.favorite, createdAt: favorite.createdAt });
    if (clean.url !== favorite.url) clean.title = "";
    if (data.favorites.some(f => f.id !== favorite.id && favoriteKey(f) === favoriteKey(clean))) throw new Error(T("bgFavoriteDuplicate", [], "同じ文が保存されています。"));
    Object.assign(favorite, clean);
  } else if (message.type === "create") {
    const clean = Core.validateEntry(message.entry);
    if (data.entries.some(e => key(e) === key(clean))) throw new Error(T("bgEntryDuplicateEdit", [], "同じ照合ルールの登録が既にあります。一覧から編集してください。"));
    const addExamples = cleanAddedExamples(message.addExamples);
    const now = new Date().toISOString();
    const entry = { ...clean, patternSource: "manual", id: crypto.randomUUID(), createdAt: now, updatedAt: now, examples: [] };
    data.entries.push(entry);
    const dropped = addExamples.length ? appendExamples(entry, addExamples).dropped : 0;
    result = { dropped };
  } else if (message.type === "update") {
    const entry = data.entries.find(e => e.id === message.id);
    if (!entry) throw new Error(T("bgEntryMissingRefresh", [], "登録が見つかりません。画面を更新してください。"));
    if (message.expected !== undefined && message.expected !== JSON.stringify(entry)) throw new Error(T("bgChangedByOtherAction", [], "別の操作で変更されました。一度閉じて開き直してください。"));
    if (!Array.isArray(entry.examples)) entry.examples = [];
    const clean = Core.validateEntry(message.entry);
    clean.learned = typeof message.entry.learned === "boolean" ? message.entry.learned : entry.learned === true;
    if (data.entries.some(e => e.id !== entry.id && key(e) === key(clean))) throw new Error(T("bgEntryDuplicate", [], "同じ照合ルールの登録が既にあります。"));
    const addExamples = cleanAddedExamples(message.addExamples);
    if (message.examples !== undefined) {
      if (!Array.isArray(message.examples) || message.examples.length > 500) throw new Error(T("bgExampleEditsInvalid", [], "使用例の変更が正しくありません。"));
      const positions = new Set(), edits = message.examples.map(edit => {
        if (!edit || typeof edit !== "object" || Array.isArray(edit) || typeof edit.key !== "string") throw new Error(T("bgExampleEditsInvalid", [], "使用例の変更が正しくありません。"));
        if (edit.remove !== undefined && typeof edit.remove !== "boolean") throw new Error(T("bgExampleEditsInvalid", [], "使用例の変更が正しくありません。"));
        const byIndex = edit.index !== undefined;
        if (byIndex && (!Number.isInteger(edit.index) || edit.index < 0 || edit.index >= entry.examples.length)) throw new Error(T("bgExampleMissingRefresh", [], "使用例が見つかりません。画面を更新してください。"));
        const at = byIndex ? edit.index : entry.examples.findIndex(example => Core.exampleKey(example) === edit.key);
        if (at < 0 || (byIndex && Core.exampleKey(entry.examples[at]) !== edit.key)) throw new Error(T("bgExampleMissingRefresh", [], "使用例が見つかりません。画面を更新してください。"));
        if (positions.has(at)) throw new Error(T("bgExampleDuplicate", [], "同じ使用例が重複して指定されています。"));
        positions.add(at);
        if (edit.remove !== true) {
          if (typeof edit.note !== "string") throw new Error(T("bgExampleNoteInvalid", [], "使用例のメモが正しくありません。"));
          if (edit.note.length > Core.EXAMPLE_NOTE_LIMIT) throw new Error(T("bgExampleNoteTooLong", [Core.EXAMPLE_NOTE_LIMIT.toLocaleString(globalThis.EnHighlighterI18n?.language === "ja" ? "ja-JP" : "en-US")], `使用例のメモは${Core.EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`));
        }
        return { ...edit, at };
      });
      // Validate the whole batch first, then remove from the end so earlier
      // indexes stay valid while each removed example joins the undo history.
      for (const edit of edits) if (edit.remove !== true) entry.examples[edit.at].note = edit.note;
      for (const edit of edits.filter(item => item.remove === true).sort((a, b) => b.at - a.at)) {
        const [example] = entry.examples.splice(edit.at, 1);
        rememberRemoval(data, "example", { entryId: entry.id, text: entry.text, example });
      }
    }
    Object.assign(entry, clean, { patternSource: "manual", updatedAt: new Date().toISOString() });
    if (!clean.genericGap) delete entry.genericGap;
    const dropped = addExamples.length ? appendExamples(entry, addExamples).dropped : 0;
    result = { ...(result || {}), dropped };
  } else if (message.type === "set-tag") {
    if (!["entries", "favorites"].includes(message.collection) || typeof message.selected !== "boolean") throw new Error(T("bgTagOperationInvalid", [], "タグの操作が正しくありません。"));
    const item = data[message.collection].find(item => item.id === message.id);
    if (!item) throw new Error(T("bgItemMissingRefresh", [], "項目が見つかりません。画面を更新してください。"));
    const rawTags = message.tags !== undefined ? message.tags : [message.tag];
    const nextTags = Core.cleanTags(rawTags);
    if (!nextTags.length) throw new Error(T("bgTagInputRequired", [], "タグを入力してください。"));
    const tags = item.tags || [];
    const removedKeys = message.selected ? null : new Set(nextTags.map(Core.normalize));
    item.tags = message.selected ? Core.cleanTags([...tags, ...nextTags]) : tags.filter(value => !removedKeys.has(Core.normalize(value)));
    if (JSON.stringify(tags) !== JSON.stringify(item.tags)) item.updatedAt = new Date().toISOString();
  } else if (message.type === "settings") {
    data.settings = Core.sanitizeSettings({ ...data.settings, ...message.settings });
  } else if (message.type === "import") {
    const imported = Core.importData(message.data);
    // One key lookup per item instead of one scan per imported item; the
    // maps keep the first match, exactly like the previous find() over each
    // array, and items pushed below stay visible to the rest of the batch.
    const entriesByKey = new Map(), favoritesByKey = new Map();
    for (const entry of data.entries) {
      const byKey = key(entry);
      if (!entriesByKey.has(byKey)) entriesByKey.set(byKey, entry);
    }
    for (const favorite of data.favorites) {
      const byKey = favoriteKey(favorite);
      if (!favoritesByKey.has(byKey)) favoritesByKey.set(byKey, favorite);
    }
    for (const entry of imported.entries) {
      const byKey = key(entry);
      const existing = entriesByKey.get(byKey);
      if (existing) { appendExamples(existing, entry.examples); mergeMetadata(existing, entry); }
      else { data.entries.push(entry); entriesByKey.set(byKey, entry); }
    }
    for (const favorite of imported.favorites) {
      const byKey = favoriteKey(favorite);
      const existing = favoritesByKey.get(byKey);
      if (existing) mergeMetadata(existing, favorite);
      else { data.favorites.push(favorite); favoritesByKey.set(byKey, favorite); }
    }
    // Import is a merge; current site/privacy settings are intentionally retained.
    result = { count: imported.entries.length + imported.favorites.length };
  } else throw new Error(T("bgUnsupportedOperation", [], "未対応の操作です。"));
  if (write) {
    try { await chrome.storage.local.set({ data }); }
    // Localized guidance for the most common storage failure; anything else
    // propagates unchanged.
    catch (error) {
      if (/quota/i.test(String(error?.message))) throw new Error(T("bgQuotaExceeded", [], "保存容量の上限を超えました。削除履歴の完全削除や、大きい登録の見直しをご検討ください。"));
      throw error;
    }
  }
  return result || {};
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return;
  const allowed = new Set(["save", "create", "remove", "update", "settings", "import", "restore", "clear-removed", "save-favorite", "remove-favorite", "update-favorite", "set-tag", "bulk", "patch-entry", "patch-example", "remove-example", "merge-entries"]);
  if (message.type === "popup-state") {
    const url = Core.safeUrl(message.url);
    read().then(data => {
      const theme = Core.themeOf(data.settings.theme);
      respond({ ok: true, settings: data.settings, theme: { id: theme.id, mode: theme.mode }, variables: Core.themeVariables(theme.id), count: data.entries.length, url });
    }, error => respond({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "open-library") {
    // Hand the target entry to the notebook through storage. openOptionsPage()
    // cannot carry a fragment, and an already-open notebook must receive it too.
    const id = typeof message.id === "string" && message.id.length <= 100 ? message.id : "";
    const text = typeof message.text === "string" ? message.text.slice(0, 200) : "";
    const exampleId = typeof message.exampleId === "string" && message.exampleId.length <= 100 ? message.exampleId : "";
    const url = typeof message.url === "string" ? message.url.slice(0, 2000) : "";
    const focus = id ? { id, text, ...(exampleId ? { exampleId } : {}), ...(url ? { url } : {}), token: crypto.randomUUID(), requestedAt: new Date().toISOString() } : null;
    // Keep the last token instead of removing the request. Removing it can race
    // with a newer request from another tab; the notebook ignores consumed tokens.
    (focus ? chrome.storage.local.set({ libraryFocus: focus }) : chrome.storage.local.remove(["libraryFocus", "libraryFocusConsumed"]))
      .then(() => chrome.runtime.openOptionsPage())
      .then(() => respond({ ok: true }), e => respond({ ok: false, error: e.message }));
    return true;
  }
  if (!allowed.has(message.type)) return;
  // Serialize writes from all tabs to prevent lost updates.
  const task = queue.then(() => mutate(message));
  queue = task.catch(() => {});
  task.then(result => respond({ ok: true, ...result }), error => respond({ ok: false, error: error.message }));
  return true;
});
function addContextMenu(item) {
  chrome.contextMenus.create(item, () => {
    if (!chrome.runtime.lastError) return;
    chrome.contextMenus.remove(item.id, () => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(item, () => { void chrome.runtime.lastError; });
    });
  });
}
function rememberMenuLanguage() {
  try { void chrome.storage?.session?.set({ menuLanguage: chrome.i18n?.getUILanguage?.() }); } catch { /* Optional in test hosts. */ }
}
function installContextMenus() {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    addContextMenu({ id: "enhighlighter-save", title: T("contentMenuSave", [], "EnHighlighterに「%s」を登録"), contexts: ["selection"], documentUrlPatterns: ["http://*/*", "https://*/*", "file:///*"] });
    addContextMenu({ id: "enhighlighter-favorite", title: T("contentMenuFavorite", [], "選択した文をお気に入りに保存"), contexts: ["selection"], documentUrlPatterns: ["http://*/*", "https://*/*", "file:///*"] });
    rememberMenuLanguage();
  });
}
chrome.runtime.onInstalled.addListener(installContextMenus);
// Menus persist across service-worker restarts, so a Chrome UI-language
// change would otherwise leave stale titles until the next update.
try {
  if (chrome.storage?.session?.get) chrome.storage.session.get("menuLanguage").then(state => {
    if (state?.menuLanguage !== chrome.i18n?.getUILanguage?.()) installContextMenus();
  }).catch(() => {});
} catch { /* Session storage is optional in test hosts. */ }
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!["enhighlighter-save", "enhighlighter-favorite"].includes(info.menuItemId) || !tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: info.menuItemId === "enhighlighter-favorite" ? "save-favorite-selection" : "save-selection", text: info.selectionText }, { frameId: info.frameId || 0 });
  } catch { /* Protected pages do not receive content scripts. */ }
});
})();
