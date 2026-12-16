// Tag chips and the tag picker dialog.
import { Core, Notebook, T, $, el, state, send, refreshData, allTags, render, persistView } from "./library.js";

export function tagList(item) {
  const list = el("div", undefined, "tag-list");
  for (const tag of item.tags || []) {
    const button = el("button", tag, "tag-chip"); button.type = "button"; button.title = T("tagFilter", [tag], `「${tag}」で絞り込む`);
    button.addEventListener("click", () => { state.view.tag = ["tag:" + Core.normalize(tag)]; state.limit = 60; render(); persistView(); });
    list.append(button);
  }
  const add = el("button", T("tagAdd", [], "＋ タグ"), "tag-add"); add.type = "button"; add.setAttribute("aria-label", T("tagAddAria", [item.text], `「${item.text}」のタグを選択`));
  add.addEventListener("click", () => {
    state.tagTarget = { collection: state.tab, id: item.id };
    state.tagCatalog = allTags();
    $("tag-choices").replaceChildren();
    $("tag-search").value = ""; $("quick-tag-name").value = ""; $("tag-error").textContent = "";
    renderTagPicker(); $("tag-picker").showModal();
  });
  list.append(add);
  return list;
}

export function renderTagPicker() {
  if (!state.tagTarget) return;
  const item = (state.data[state.tagTarget.collection] || []).find(item => item.id === state.tagTarget.id);
  if (!item) { $("tag-picker").close(); state.tagTarget = null; return; }
  $("tag-target").textContent = item.text;
  const selected = new Set((item.tags || []).map(Core.normalize));
  // Keep checkbox nodes stable while saving, and retain tags for this session
  // even when the last use is unchecked. This preserves focus and click state.
  state.tagCatalog = Notebook.tags([{ tags: state.tagCatalog }, ...state.data.entries, ...(state.data.favorites || [])]);
  let visible = 0;
  const existingInputs = new Map([...$("tag-choices").querySelectorAll("input")].map(input => [input.dataset.tag, input]));
  for (const tag of state.tagCatalog) {
    const normalized = Core.normalize(tag);
    let input = existingInputs.get(normalized);
    if (!input) {
      const label = el("label", undefined, "tag-choice"); input = el("input"); input.type = "checkbox"; input.dataset.tag = normalized;
      const checkbox = input;
      input.addEventListener("change", () => setQuickTag([tag], checkbox.checked, false));
      label.append(input, el("span", tag)); $("tag-choices").append(label);
      existingInputs.set(normalized, input);
    }
    input.checked = selected.has(normalized); input.disabled = state.tagBusy;
    input.parentElement.hidden = !normalized.includes(Core.normalize($("tag-search").value));
    if (!input.parentElement.hidden) visible++;
  }
  $("tag-choices").querySelector(".tag-empty")?.remove();
  if (!visible) $("tag-choices").append(el("p", T("tagEmpty", [], "該当するタグがありません。下の入力欄から追加できます。"), "help tag-empty"));
  $("quick-tag-submit").disabled = state.tagBusy;
}

async function setQuickTag(tags, selected, clearInput = false) {
  if (state.tagBusy || !state.tagTarget) return;
  state.tagBusy = true; $("tag-error").textContent = "";
  for (const input of $("tag-choices").querySelectorAll("input")) input.disabled = true;
  $("quick-tag-submit").disabled = true;
  try {
    const rev = state.dataRevision;
    await send({ type: "set-tag", ...state.tagTarget, tags: Array.isArray(tags) ? tags : [tags], selected });
    if (clearInput) $("quick-tag-name").value = "";
    if (state.dataRevision === rev) await refreshData();
  } catch (e) { $("tag-error").textContent = e.message; }
  finally { state.tagBusy = false; renderTagPicker(); }
}

export function initTags() {
  $("tag-search").addEventListener("input", renderTagPicker);
  $("close-tag-picker").addEventListener("click", () => $("tag-picker").close());
  $("quick-tag-form").addEventListener("submit", event => {
    event.preventDefault();
    setQuickTag($("quick-tag-name").value.split(/[,、，]/), true, true);
  });
}
