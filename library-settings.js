// Appearance and site settings dialog.
import { Core, I18n, T, $, el, state, send, status } from "./library.js";

let selectedTheme = Core.DEFAULT_THEME;
const THEME_LABEL_KEYS = Object.freeze({ "light-forest": "themeLight", "dark-forest": "themeDark" });

function themeLabel(theme) {
  return T(THEME_LABEL_KEYS[theme.id] || "", [], theme.label);
}

function renderThemeOptions() {
  for (const theme of Core.THEMES) {
    const label = themeLabel(theme);
    const button = el("button", undefined, "theme-option");
    button.type = "button"; button.dataset.theme = theme.id;
    button.title = label;
    button.setAttribute("aria-pressed", "false");
    const swatch = el("span", undefined, "theme-option-swatch"); swatch.setAttribute("aria-hidden", "true");
    swatch.style.setProperty("--swatch-bg", theme.tokens.bg);
    swatch.style.setProperty("--swatch-surface", theme.tokens.surface);
    swatch.style.setProperty("--swatch-accent", theme.tokens.accent);
    swatch.style.setProperty("--swatch-border", theme.tokens.border);
    button.append(swatch, el("span", label, "theme-option-name"));
    button.addEventListener("click", () => { selectedTheme = theme.id; syncThemeOptions(); previewTheme(); });
    $("theme-options").append(button);
  }
}

function syncThemeOptions() {
  for (const button of document.querySelectorAll(".theme-option")) button.setAttribute("aria-pressed", String(button.dataset.theme === selectedTheme));
}

// Clone the preview only while settings is open. Keeping its .entry markup in
// the document would make notebook queries count it as a saved word.
function renderPreviewCard() {
  const template = $("theme-preview-template");
  $("theme-preview").replaceChildren(template.content.cloneNode(true));
  I18n.apply($("theme-preview"));
  const time = $("theme-preview").querySelector("time[datetime]");
  // Date-only strings parse as UTC; build the date locally so the preview
  // never shifts a day in western time zones.
  if (time) {
    const [year, month, day] = time.getAttribute("datetime").split("-").map(Number);
    time.textContent = new Date(year, month - 1, day).toLocaleDateString(I18n.language === "ja" ? "ja-JP" : "en-US");
  }
}

function previewTheme() {
  const theme = Core.themeOf(selectedTheme);
  $("theme-preview").dataset.theme = theme.id;
  for (const [name, value] of Object.entries(Core.themeVariables(theme.id))) $("theme-preview").style.setProperty(name, value);
  $("theme-preview").style.colorScheme = theme.mode;
}

function syncAutoWildcardSettings() {
  $("auto-wildcard-settings").hidden = $("setting-match-mode").value !== "pattern";
}

function appearanceValue() {
  return { theme: selectedTheme, color: $("setting-color").value, highlightStyle: $("setting-style").value, textColor: $("setting-text-color").value, customTextColor: $("setting-custom-text").checked };
}

function cardDisplayValue() {
  return { showCardBase: $("setting-card-base").checked, showCardPos: $("setting-card-pos").checked, showCardGenerality: $("setting-card-generality").checked, showCardInflections: $("setting-card-inflections").checked, showCardTags: $("setting-card-tags").checked };
}

function previewCardDisplay() {
  const preview = $("theme-preview");
  if (!preview) return;
  const show = cardDisplayValue();
  for (const [selector, visible] of [[".entry-base", show.showCardBase], [".dictionary-pos", show.showCardPos], [".generality-label", show.showCardGenerality], [".preview-word-details", show.showCardInflections], [".tag-list", show.showCardTags]]) {
    for (const node of preview.querySelectorAll(selector)) node.hidden = !visible;
  }
  const classification = preview.querySelector(".entry-classification");
  if (classification) classification.hidden = !show.showCardPos && !show.showCardGenerality;
}

function previewExampleHighlights() {
  const css = Core.highlightCss(appearanceValue());
  for (const mark of document.querySelectorAll("#auto-wildcard-settings mark")) {
    mark.style.cssText = css;
    mark.style.borderRadius = "3px";
    mark.style.padding = "0 2px";
    mark.style.fontWeight = "600";
  }
}

function previewAppearance() {
  const textOnly = $("setting-style").value === "text";
  if (textOnly) $("setting-custom-text").checked = true;
  $("setting-custom-text").disabled = textOnly;
  $("setting-color").disabled = textOnly;
  $("setting-text-color").disabled = !textOnly && !$("setting-custom-text").checked;
  $("theme-preview-highlight").textContent = `.theme-preview mark{color:inherit;${Core.highlightCss(appearanceValue())}}`;
  previewExampleHighlights();
  previewCardDisplay();
}

export function initSettings() {
  renderThemeOptions();
  $("settings").addEventListener("click", () => {
    const settings = Core.sanitizeSettings(state.data.settings);
    selectedTheme = settings.theme;
    $("setting-enabled").checked = settings.enabled;
    $("setting-selection").checked = settings.selectionButton;
    $("setting-match-mode").value = settings.defaultMatchMode;
    syncAutoWildcardSettings();
    $("setting-auto-object").checked = settings.autoGeneralObject;
    $("setting-auto-phrasal").checked = settings.autoSeparablePhrasal;
    $("setting-auto-gap").value = settings.autoWildcardGap;
    $("setting-color").value = settings.color;
    $("setting-style").value = settings.highlightStyle;
    $("setting-text-color").value = settings.textColor;
    $("setting-custom-text").checked = settings.customTextColor;
    $("setting-card-base").checked = settings.showCardBase;
    $("setting-card-pos").checked = settings.showCardPos;
    $("setting-card-generality").checked = settings.showCardGenerality;
    $("setting-card-inflections").checked = settings.showCardInflections;
    $("setting-card-tags").checked = settings.showCardTags;
    $("setting-hosts").value = settings.disabledHosts.join("\n");
    renderPreviewCard(); syncThemeOptions(); previewTheme(); previewAppearance();
    $("settings-error").textContent = ""; $("settings-dialog").showModal();
  });
  $("settings-dialog").addEventListener("close", () => $("theme-preview").replaceChildren());
  $("close-settings").addEventListener("click", () => $("settings-dialog").close());
  $("setting-match-mode").addEventListener("change", syncAutoWildcardSettings);
  for (const id of ["setting-color", "setting-style", "setting-text-color", "setting-custom-text", "setting-card-base", "setting-card-pos", "setting-card-generality", "setting-card-inflections", "setting-card-tags"]) $(id).addEventListener("input", previewAppearance);
  $("settings-form").addEventListener("submit", async event => {
    event.preventDefault(); const button = event.submitter; if (button) button.disabled = true;
    try {
      const hosts = $("setting-hosts").value.split(/\s+/).filter(Boolean);
      const settings = { enabled: $("setting-enabled").checked, selectionButton: $("setting-selection").checked, defaultMatchMode: $("setting-match-mode").value, autoSeparablePhrasal: $("setting-auto-phrasal").checked, autoGeneralObject: $("setting-auto-object").checked, autoWildcardGap: $("setting-auto-gap").value, ...appearanceValue(), ...cardDisplayValue(), disabledHosts: hosts };
      if (Core.sanitizeSettings(settings).disabledHosts.length !== new Set(hosts.map(Core.normalize)).size) throw new Error(T("settingsHostInvalid", [], "サイトにはURL全体ではなくホスト名を指定してください（例：example.com）。日本語などの国際化ドメインは、xn-- で始まるpunycode表記で指定してください。"));
      await send({ type: "settings", settings }); $("settings-dialog").close(); status(T("settingsSaved", [], "設定を保存しました。"));
    } catch (e) { $("settings-error").textContent = e.message; } finally { if (button) button.disabled = false; }
  });
}
