"use strict";
// Localization shared by extension pages, content scripts and the service
// worker. Classic script: exposes EnHighlighterI18n on globalThis.
(function (root) {
  let uiLanguage = "en";
  try { uiLanguage = String(root.chrome?.i18n?.getUILanguage?.() || "en").toLowerCase(); }
  catch { /* chrome.i18n is unavailable in some test contexts. */ }
  // Only en and ja are bundled; unsupported UI languages fall back to English.
  const language = uiLanguage.startsWith("ja") ? "ja" : "en";

  function T(key, substitutions, fallback = "") {
    try { return root.chrome?.i18n?.getMessage?.(key, substitutions) || fallback; }
    catch { return fallback; }
  }

  function apply(scope = root.document) {
    if (!scope || typeof scope.querySelectorAll !== "function") return;
    for (const element of scope.querySelectorAll("[data-i18n]")) {
      const message = T(element.getAttribute("data-i18n"));
      if (message) element.textContent = message;
    }
    // Messages are trusted extension resources; this is only used for paragraphs
    // that contain <strong>/<code> markup.
    for (const element of scope.querySelectorAll("[data-i18n-html]")) {
      const message = T(element.getAttribute("data-i18n-html"));
      if (message) element.innerHTML = message;
    }
    for (const [attribute, dataAttribute] of [["title", "data-i18n-title"], ["aria-label", "data-i18n-aria-label"], ["placeholder", "data-i18n-placeholder"]]) {
      for (const element of scope.querySelectorAll(`[${dataAttribute}]`)) {
        const message = T(element.getAttribute(dataAttribute));
        if (message) element.setAttribute(attribute, message);
      }
    }
    if (scope === root.document && root.document?.documentElement) {
      const title = root.document.querySelector("title[data-i18n]");
      const message = title && T(title.getAttribute("data-i18n"));
      if (message) root.document.title = message;
      root.document.documentElement.lang = language;
    }
  }

  function formatDate(value, options = {}) {
    try { return new Intl.DateTimeFormat(language, options).format(value); }
    catch { return String(value); }
  }

  root.EnHighlighterI18n = Object.freeze({ T, apply, formatDate, language, uiLanguage, isJapanese: language === "ja" });

  // Extension pages can opt into the automatic pass by loading this script.
  // Content scripts run on http(s) pages, so they must call apply() on their
  // own shadow root instead of translating the host page.
  if (root.document && root.location?.protocol === "chrome-extension:") {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", () => apply(), { once: true });
    else apply();
  }
})(globalThis);
