/* Offline morphology lookup. Ambiguous forms never merge unrelated paradigms. */
(function(root, factory) {
  const node = typeof module === "object" && module.exports;
  const core = node ? require("./lexicon-data.js") : root.EnHighlighterLexiconData;
  // Positions, generality sizes and display variants are only needed by the
  // notebook. Content scripts and the popup load the smaller core data only,
  // which also carries the dictionary-derived preposition list so on-page
  // matching agrees with the notebook preview.
  const details = node ? require("./lexicon-details-data.js") : root.EnHighlighterLexiconDetails;
  const api = factory(core, details);
  if (node) module.exports = api;
  else root.EnHighlighterLexicon = api;
})(globalThis, function(core, details) {
  "use strict";
  if (!core?.rows) throw new Error("同梱辞書を読み込めませんでした。");
  const data = details ? { ...core, ...details } : core;
  let bases, reverse, verbs, nouns, adjectives, adverbs, determiners, prepositions, extraBases, ranks;
  function init() {
    if (bases) return;
    bases = new Map(); reverse = new Map(); verbs = new Set(); nouns = new Set(); adjectives = new Set(); adverbs = new Set(); determiners = new Set(); extraBases = new Set(); ranks = new Map();
    prepositions = new Set((data.prepositions || "").split(" ").filter(Boolean));
    const addPartsOfSpeech = (base, pos) => {
      const codes = String(pos).split("_");
      if (codes.includes("v") || codes.includes("m")) verbs.add(base);
      if (codes.includes("n")) nouns.add(base);
      if (codes.includes("j") || codes.includes("aj")) adjectives.add(base);
      if (codes.includes("r") || codes.includes("av")) adverbs.add(base);
      if (codes.includes("d")) determiners.add(base);
    };
    for (const row of data.rows.split("\n")) {
      const [base, pos, words,, size] = row.split("|");
      ranks.set(base,Math.min(ranks.get(base) || Infinity,Number(size)));
      addPartsOfSpeech(base, pos);
      let forms = bases.get(base);
      if (!forms) bases.set(base, forms = new Set());
      for (const word of words.split(" ")) {
        forms.add(word);
        const previous = reverse.get(word);
        if (previous === undefined) reverse.set(word, base);
        else if (typeof previous === "string" && previous !== base) reverse.set(word, new Set([previous, base]));
        else if (previous instanceof Set) previous.add(base);
      }
    }
    if (data.extraRows) for (const row of data.extraRows.split("\n")) {
      const [base, pos] = row.split("|");
      if (!base) continue;
      extraBases.add(base);
      addPartsOfSpeech(base, pos);
    }
    if (data.posRows) for (const row of data.posRows.split("\n")) {
      const [codes, words] = row.split("|");
      if (!codes.split("_").includes("d") || !words) continue;
      for (const word of words.split(" ")) if (word) determiners.add(word);
    }
    for (const [base, words] of bases) bases.set(base, [...words]);
  }
  function lemma(word) {
    init();
    const candidates = reverse.get(word);
    if (typeof candidates === "string") return candidates;
    // -ing forms are often also listed as nouns (building, rustling). Prefer
    // the single verified verb paradigm, without merging alternative verbs.
    if (/(ing|ed)$/.test(word) && candidates) {
      const inflected = [...candidates].filter(base => base !== word && verbs.has(base));
      const preferred = commonParent(inflected);
      // Standard-range verbs retain their gerunds/participles. A large-list
      // verb such as ceil must not displace a more common noun such as ceiling.
      if (preferred && ((ranks.get(preferred) || Infinity) <= 60 || (ranks.get(preferred) || Infinity) <= (ranks.get(word) || Infinity))) return preferred;
    }
    const preferred = candidates && commonParent([...candidates]);
    if (preferred) return preferred;
    if (bases.has(word)) return word;
    // Keep ambiguous input literal rather than joining distinct base words.
    return candidates?.size === 1 ? candidates.values().next().value : candidates ? word : null;
  }
  function commonParent(candidates) {
    if (!candidates.length) return null;
    const size = Math.min(...candidates.map(base=>ranks.get(base) || Infinity));
    const preferred = candidates.filter(base=>(ranks.get(base) || Infinity) === size);
    return preferred.length === 1 ? preferred[0] : null;
  }
  function forms(base) {
    init();
    const known = bases.get(base);
    return known ? new Set(known) : reverse.has(base) ? new Set([base]) : null;
  }
  let spellings, positions;
  function spellingVariants(word) {
    if (!spellings) {
      spellings = new Map();
      for (const row of (data.spellingRows || "").split("\n")) {
        const words = row.split(" ").filter(Boolean);
        for (const word of words) {
          if (!spellings.has(word)) spellings.set(word, new Set());
          for (const other of words) spellings.get(word).add(other);
        }
      }
    }
    return new Set(spellings.get(word) || [word]);
  }
  function initPositions() {
    const codesInOrder = "nvjrpecdi";
    if (!positions) {
      positions = new Map();
      for (const row of (data.posRows || "").split("\n")) {
        const [codes, words, sizes] = row.split("|");
        let mask = 0;
        for (const code of codes) mask |= 1 << codesInOrder.indexOf(code);
        for (const [index, word] of (words || "").split(" ").entries()) if (word) {
          const size = data.sizes[Number(sizes?.[index])] || 0;
          // The extractor repeats the same minimum size across POS rows.
          // Lower 9 bits hold POS; upper bits hold size (0 means unknown).
          positions.set(word, (positions.get(word) || 0) | mask | size << 9);
        }
      }
    }
  }
  const POS_CODES = "nvjrpecdi";
  const POS_LABELS = { n:"名詞", v:"動詞", j:"形容詞", r:"副詞", p:"代名詞", e:"前置詞", c:"接続詞", d:"限定詞", i:"間投詞" };
  function posCodes(word) {
    initPositions();
    const mask = positions.get(word) || 0;
    return [...POS_CODES].filter((_, index) => mask & 1 << index);
  }
  function partsOfSpeech(word) {
    return posCodes(word).map(code => POS_LABELS[code]);
  }
  function generalitySize(word) { initPositions(); return (positions.get(word) || 0) >>> 9 || null; }
  let degrees, degreeReverse, regionalBases, regionalReverse;
  function initExtended() {
    if (degrees) return;
    degrees = new Map(); degreeReverse = new Map(); regionalBases = new Map(); regionalReverse = new Map();
    for (const row of (data.extraRows || "").split("\n")) {
      if (!row) continue;
      const [base,pos,text] = row.split("|"), words = text.split(" ");
      const adjectival = ["aj","av","aj_av","a"].includes(pos);
      const lookup = adjectival ? degrees : regionalBases, reverseLookup = adjectival ? degreeReverse : regionalReverse;
      if (!lookup.has(base)) lookup.set(base,new Set([base]));
      for (const word of words) {
        lookup.get(base).add(word);
        if (!reverseLookup.has(word)) reverseLookup.set(word,new Set());
        reverseLookup.get(word).add(base);
      }
    }
  }
  function degreeForms(word) {
    initExtended();
    const parents = degreeReverse.get(word);
    const base = degrees.has(word) ? word : parents?.size === 1 ? [...parents][0] : null;
    if (base) return new Set(degrees.get(base));
    if (!parents) return null;
    const candidates = [...parents].map(parent=>degrees.get(parent));
    return new Set([...candidates[0]].filter(form=>candidates.every(forms=>forms.has(form))));
  }
  function regionalForms(word, base) {
    initExtended();
    const parents = regionalReverse.get(word);
    const selected = regionalBases.has(base) ? base : parents?.size === 1 ? [...parents][0] : null;
    return selected ? new Set([selected,...(forms(selected) || []),...regionalBases.get(selected)]) : new Set();
  }
  function regionalLemma(word) {
    initExtended();
    if (regionalBases.has(word)) return word;
    const parents = regionalReverse.get(word);
    return parents?.size === 1 ? [...parents][0] : null;
  }
  const SLOT_LABELS = { b:"基本形",p:"複数形",s:"現在形・三単現等",d:"過去形",n:"過去分詞",g:"-ing形",c:"比較級",u:"最上級" };
  const PARADIGM_POS_LABELS = {n:"名詞",pl:"名詞",v:"動詞",m:"名詞・動詞",n_v:"名詞・動詞",aj:"形容詞",av:"副詞",a:"形容詞・副詞",aj_av:"形容詞・副詞"};
  function paradigms(word) {
    if (!word) return [];
    const sources = data.extraRows ? [data.rows, data.extraRows] : [data.rows];
    const selected = new Set();
    const wlen = word.length;
    for (const source of sources) {
      let pos = 0;
      while ((pos = source.indexOf(word, pos)) !== -1) {
        const before = pos === 0 ? "\n" : source[pos - 1];
        const after = pos + wlen === source.length ? "\n" : source[pos + wlen];
        if ((before === "\n" || before === "|" || before === " ") && (after === "|" || after === " " || after === "\n")) {
          const start = source.lastIndexOf("\n", pos - 1) + 1;
          let end = source.indexOf("\n", pos + wlen);
          if (end < 0) end = source.length;
          const line = source.slice(start, end);
          const p1 = line.indexOf("|"), p2 = line.indexOf("|", p1 + 1), p3 = line.indexOf("|", p2 + 1);
          if (p1 >= 0 && p2 > p1) {
            const base = line.slice(0, p1), posCode = line.slice(p1 + 1, p2);
            const text = line.slice(p2 + 1, p3 < 0 ? line.length : p3);
            if (base === word || text.split(" ").includes(word)) selected.add(base + "|" + posCode);
          }
          pos = end + 1;
        } else pos += 1;
      }
    }
    if (!selected.size) return [];
    const matchedRows = [];
    for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex++) {
      const source = sources[sourceIndex];
      for (const key of selected) {
        const prefix = key + "|";
        let at = source.startsWith(prefix) ? 0 : source.indexOf("\n" + prefix);
        while (at !== -1) {
          const start = source[at] === "\n" ? at + 1 : at;
          let end = source.indexOf("\n", start);
          if (end < 0) end = source.length;
          matchedRows.push({ sourceIndex, start, row: source.slice(start, end) });
          at = source.indexOf("\n" + prefix, end);
        }
      }
    }
    matchedRows.sort((a, b) => a.sourceIndex - b.sourceIndex || a.start - b.start);
    const groups = new Map();
    for (const { row } of matchedRows) {
      const [base,pos,text,codes] = row.split("|");
      const key = base+"|"+pos;
      if (!groups.has(key)) groups.set(key,{base,posCode:pos,pos:PARADIGM_POS_LABELS[pos] || pos,slots:new Map()});
      const slots = groups.get(key).slots, words = text.split(" "), labels = (codes || "").split(" ");
      for (let i=0;i<words.length;i++) for (const slot of labels[i] || "b") {
        if (!slots.has(slot)) slots.set(slot,new Set());
        slots.get(slot).add(words[i]);
      }
    }
    return [...groups.values()].map(group=>({base:group.base,posCode:group.posCode,pos:group.pos,forms:Object.entries(SLOT_LABELS).filter(([slot])=>group.slots.has(slot)).map(([slot,label])=>({slot,label,words:[...group.slots.get(slot)].sort()}))}));
  }
  const REGION_LABELS = {A:"米",B:"英（-ise）",Z:"英（Oxford）",C:"加",D:"豪",_:"地域共通"};
  const VARIANT_LABELS = ["標準","同等の標準表記","同等の表記","評価が分かれる表記","一般的な別表記","別表記（評価未詳）","許容される別表記"];
  function variants(word) {
    const variantRows = data.variantRows || "";
    if (!word || !variantRows) return [];
    const needle = word.replaceAll(" ", "~") + ":";
    const result = new Map();
    let pos = 0;
    while ((pos = variantRows.indexOf(needle, pos)) !== -1) {
      const before = pos === 0 ? "\n" : variantRows[pos - 1];
      if (before === "\n" || before === " ") {
        const start = variantRows.lastIndexOf("\n", pos - 1) + 1;
        let end = variantRows.indexOf("\n", pos + needle.length);
        if (end < 0) end = variantRows.length;
        const row = variantRows.slice(start, end);
        const entries = row.split(" ").map(item=>{ const [text,codes] = item.split(":"); return [text.replaceAll("~"," "),codes]; });
        if (entries.some(([text])=>text === word)) {
          for (const [text,codes] of entries) {
            if (!result.has(text)) result.set(text,new Map());
            for (const match of codes.matchAll(/([ABZCD_])(\d)/g)) {
              const region = match[1], level = Number(match[2]), previous = result.get(text).get(region);
              if (!previous || level < previous.level) result.get(text).set(region,{region,label:REGION_LABELS[region],level,status:VARIANT_LABELS[level]});
            }
          }
        }
        pos = end + 1;
      } else pos += 1;
    }
    return [...result].map(([word,regions])=>({word,regions:[...regions.values()]}));
  }
  return { lemma, forms, spellingVariants, posCodes, partsOfSpeech, generalitySize, degreeForms, regionalForms, regionalLemma, paradigms, variants, isVerbBase: word => { init(); return verbs.has(word); }, isNounBase: word => { init(); return nouns.has(word); }, isAdjectiveBase: word => { init(); return adjectives.has(word); }, isAdverbBase: word => { init(); return adverbs.has(word); }, isDeterminerBase: word => { init(); return determiners.has(word); }, isPrepositionBase: word => { init(); return prepositions.has(word); }, isKnown: word => { init(); return bases.has(word) || reverse.has(word) || extraBases.has(word); }, source: data.source };
});
