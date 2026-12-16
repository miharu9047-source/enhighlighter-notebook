(() => {
  "use strict";
  if (typeof globalThis.importScripts !== "function") {
    globalThis.importScripts = () => {};
  }

  const DB_NAME = "EnHighlighterWeb";
  const STORE_NAME = "kv";
  const DB_VERSION = 1;
  const memoryStore = new Map();
  const sessionStore = new Map();
  const storageListeners = new Set();
  const messageListeners = new Set();
  let writeQueue = Promise.resolve();
  let dbPromise = null;

  const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(resolve => {
      if (typeof indexedDB === "undefined") return resolve(null);
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGetAll() {
    const db = await openDatabase();
    if (!db) {
      const result = {};
      for (const [k, v] of memoryStore.entries()) result[k] = clone(v);
      return result;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const result = {};
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        result[cursor.key] = clone(cursor.value);
        cursor.continue();
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("IndexedDB read failed"));
    });
  }

  async function idbGetKeys(keys) {
    const db = await openDatabase();
    if (!db) {
      const result = {};
      for (const k of keys) {
        if (memoryStore.has(k)) result[k] = clone(memoryStore.get(k));
      }
      return result;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const result = {};
      for (const k of keys) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (req.result !== undefined) result[k] = clone(req.result);
        };
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("IndexedDB read failed"));
    });
  }

  async function idbApply(changes, isDelete) {
    const db = await openDatabase();
    if (!db) {
      if (isDelete) {
        for (const k of changes) memoryStore.delete(k);
      } else {
        for (const [k, v] of Object.entries(changes)) memoryStore.set(k, clone(v));
      }
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (isDelete) {
        for (const k of changes) store.delete(k);
      } else {
        for (const [k, v] of Object.entries(changes)) store.put(clone(v), k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed"));
    });
  }

  function emitStorageChanges(changes) {
    if (!Object.keys(changes).length) return;
    for (const listener of storageListeners) {
      try {
        listener(clone(changes), "local");
      } catch (error) {
        console.error(error);
      }
    }
  }

  function storageGet(keys) {
    if (keys === null || keys === undefined) return idbGetAll();
    if (typeof keys === "string") return idbGetKeys([keys]);
    if (Array.isArray(keys)) return idbGetKeys(keys.map(String));
    if (typeof keys === "object") {
      const defaults = keys;
      return idbGetKeys(Object.keys(defaults)).then(found => {
        const result = {};
        for (const [k, fallback] of Object.entries(defaults)) {
          result[k] = Object.prototype.hasOwnProperty.call(found, k) ? found[k] : clone(fallback);
        }
        return result;
      });
    }
    return Promise.resolve({});
  }

  function storageSet(items) {
    if (!items || typeof items !== "object") return Promise.resolve();
    const task = writeQueue.then(async () => {
      const keys = Object.keys(items);
      if (!keys.length) return;
      const before = await idbGetKeys(keys);
      const next = {};
      const diff = {};
      for (const k of keys) {
        const value = clone(items[k]);
        next[k] = value;
        diff[k] = { oldValue: before[k], newValue: clone(value) };
      }
      await idbApply(next, false);
      emitStorageChanges(diff);
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  function storageRemove(keys) {
    const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys.map(String) : [];
    const task = writeQueue.then(async () => {
      if (!list.length) return;
      const before = await idbGetKeys(list);
      const diff = {};
      for (const k of list) {
        if (Object.prototype.hasOwnProperty.call(before, k)) {
          diff[k] = { oldValue: before[k], newValue: undefined };
        }
      }
      await idbApply(list, true);
      emitStorageChanges(diff);
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  function normalizeSubstitutions(substitutions) {
    if (substitutions === undefined || substitutions === null) return [];
    if (Array.isArray(substitutions)) return substitutions.map(item => String(item ?? ""));
    return [String(substitutions)];
  }

  function getMessage(key, substitutions) {
    const table = globalThis.__ENHIGHLIGHTER_WEB_MESSAGES__ || {};
    const lang = String(navigator.language || "ja").toLowerCase().startsWith("ja") ? "ja" : "en";
    const entry = table[lang]?.[key] || table.en?.[key];
    if (!entry || typeof entry.message !== "string") return "";
    let text = entry.message;
    const subs = normalizeSubstitutions(substitutions);
    if (entry.placeholders && typeof entry.placeholders === "object") {
      for (const [name, info] of Object.entries(entry.placeholders)) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const replacement = String(info?.content ?? "");
        text = text.replace(new RegExp(`\\$${escaped}\\$`, "gi"), () => replacement);
      }
    }
    text = text.replace(/\$([1-9])/g, (_, index) => subs[Number(index) - 1] ?? "");
    text = text.replace(/\$\$/g, "$");
    return text;
  }

  const runtime = {
    id: "enhighlighter-web",
    lastError: null,
    getURL(relative) {
      return new URL(relative, document.baseURI).href;
    },
    onMessage: {
      addListener(fn) {
        if (typeof fn === "function") messageListeners.add(fn);
      },
      removeListener(fn) {
        messageListeners.delete(fn);
      }
    },
    sendMessage(message) {
      return new Promise(resolve => {
        let settled = false;
        let asyncPending = false;
        const finish = value => {
          if (settled) return;
          settled = true;
          resolve(clone(value));
        };
        for (const listener of [...messageListeners]) {
          try {
            const ret = listener(clone(message), { id: runtime.id }, finish);
            if (ret === true) asyncPending = true;
            if (settled) return;
          } catch (error) {
            if (!settled) {
              settled = true;
              resolve({ ok: false, error: error?.message || String(error) });
            }
            return;
          }
        }
        if (!asyncPending && !settled) {
          settled = true;
          resolve(undefined);
        }
      });
    },
    openOptionsPage() {
      return Promise.resolve();
    },
    onInstalled: {
      addListener() {}
    }
  };

  globalThis.chrome = {
    storage: {
      local: {
        get: storageGet,
        set: storageSet,
        remove: storageRemove
      },
      session: {
        async get(keys) {
          if (typeof keys === "string") return sessionStore.has(keys) ? { [keys]: clone(sessionStore.get(keys)) } : {};
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) if (sessionStore.has(k)) out[k] = clone(sessionStore.get(k));
            return out;
          }
          const out = {};
          for (const [k, v] of sessionStore.entries()) out[k] = clone(v);
          return out;
        },
        async set(items) {
          if (items && typeof items === "object") {
            for (const [k, v] of Object.entries(items)) sessionStore.set(k, clone(v));
          }
        },
        async remove(keys) {
          const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : [];
          for (const k of list) sessionStore.delete(k);
        }
      },
      onChanged: {
        addListener(fn) {
          if (typeof fn === "function") storageListeners.add(fn);
        },
        removeListener(fn) {
          storageListeners.delete(fn);
        }
      }
    },
    i18n: {
      getUILanguage() {
        return String(navigator.language || "ja");
      },
      getMessage
    },
    runtime,
    contextMenus: {
      create(_item, callback) {
        if (typeof callback === "function") callback();
      },
      remove(_id, callback) {
        if (typeof callback === "function") callback();
      },
      removeAll(callback) {
        if (typeof callback === "function") callback();
      },
      onClicked: {
        addListener() {}
      }
    },
    tabs: {
      async sendMessage() {
        return undefined;
      }
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    const i18n = globalThis.EnHighlighterI18n;
    const isNotebookIndex = !document.querySelector(".shell.policy");
    if (!isNotebookIndex && i18n?.apply) {
      i18n.apply();
    }

    const clearBtn = document.getElementById("web-clear-data");
    if (clearBtn) {
      if (i18n && !i18n.isJapanese) {
        clearBtn.textContent = "Delete all data on this device";
      }
      clearBtn.addEventListener("click", async () => {
        const message = i18n && !i18n.isJapanese
          ? "Delete all words, phrases, favorites, removal history, and settings stored on this device? This cannot be undone. Export a JSON backup first if needed."
          : "この端末に保存されている単語・フレーズ・お気に入り・削除履歴・設定をすべて消去します。この操作は取り消せません。必要に応じて先に「バックアップ」で保存してください。\n\n消去しますか？";
        if (!globalThis.confirm(message)) return;
        await storageRemove(["data", "libraryView", "libraryFocus", "libraryFocusConsumed"]);
        globalThis.location.reload();
      });
    }

    try {
      navigator.storage?.persist?.().catch(() => {});
    } catch { /* Optional API */ }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(error => {
        console.warn("Service worker registration skipped:", error);
      });
    }
  });
})();
