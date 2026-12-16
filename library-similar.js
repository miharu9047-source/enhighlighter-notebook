// Similar-entry review and merge dialog.
import { Core, T, $, el, state, send, status, refreshData } from "./library.js";

function renderSimilar() {
  $("similar-groups").replaceChildren(); $("similar-error").textContent = "";
  const groups = Core.similarGroups(state.data.entries);
  if (!groups.length) $("similar-groups").append(el("p", T("similarNoCandidates", [], "類似する登録の候補はありません。"), "help"));
  groups.forEach((all, at) => {
    const group = all.slice(0, 100), box = el("fieldset", undefined, "merge-group");
    box.append(el("legend", all.length > 100 ? T("similarGroupCandidatesLimited", [String(group.length)], `${group.length}件の候補（先頭100件）`) : T("similarGroupCandidates", [String(group.length)], `${group.length}件の候補`)));
    let targetId = group[0].id;
    const preview = el("pre", undefined, "merge-preview"), commit = el("button", T("similarMergeGroup", [], "この組を統合")); commit.type = "button";
    function refreshPreview() {
      try {
        const merged = Core.mergeEntries(group, targetId);
        const noted = merged.examples.filter(example => example.note).length;
        const tags = merged.tags.join(", ") || T("similarNone", [], "なし");
        const learnedStatus = merged.learned ? T("similarLearned", [], "学習済み") : T("similarLearning", [], "学習中");
        const examples = noted ? T("similarPreviewExamplesNoted", [String(merged.examples.length), String(noted)], `使用例：${merged.examples.length}件（メモ付き${noted}件）`) : T("similarPreviewExamples", [String(merged.examples.length)], `使用例：${merged.examples.length}件`);
        preview.textContent = [
          T("similarPreviewText", [merged.text], `統合後：${merged.text}`),
          T("similarPreviewMatching", [merged.mode, merged.pattern], `照合：${merged.mode} / ${merged.pattern}`),
          T("similarPreviewTags", [tags], `タグ：${tags}`),
          T("similarPreviewStatus", [learnedStatus], `状態：${learnedStatus}`),
          T("similarPreviewNote", [merged.note || T("similarNone", [], "なし")], `メモ：${merged.note || "なし"}`),
          examples
        ].join("\n");
        commit.disabled = false;
      } catch (e) { preview.textContent = e.message; commit.disabled = true; }
    }
    for (const item of group) {
      const label = el("label", undefined, "check"), input = el("input"); input.type = "radio"; input.name = `merge-${at}`; input.checked = item.id === targetId;
      input.addEventListener("change", () => { targetId = item.id; refreshPreview(); });
      label.append(input, el("span", `${item.text} · ${item.mode} / ${item.pattern}`)); box.append(label);
    }
    refreshPreview(); box.append(preview, commit);
    commit.addEventListener("click", async () => {
      box.disabled = true; $("similar-error").textContent = "";
      try {
        await send({ type: "merge-entries", ids: group.map(item => item.id), targetId, snapshots: group.map(item => JSON.stringify(item)) });
        await refreshData(); renderSimilar(); status(T("similarMerged", [], "登録を統合しました。"));
      } catch (e) { $("similar-error").textContent = e.message; box.disabled = false; }
    });
    $("similar-groups").append(box);
  });
}

export function initSimilar() {
  $("similar").addEventListener("click", () => { renderSimilar(); $("similar-dialog").showModal(); });
  $("close-similar").addEventListener("click", () => $("similar-dialog").close());
}
