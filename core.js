/* Shared, offline matching and data validation. No page or extension APIs. */
(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./morphology.js") : root.EnHighlighterMorphology);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EnHighlighterCore = api;
})(globalThis, function (Morphology) {
  "use strict";
  // Host pages install a translator when one is available. Without a translator
  // every tr() call returns the Japanese fallback, which keeps Node tests stable.
  let translator = null;
  function setTranslator(fn) { translator = typeof fn === "function" ? fn : null; }
  function tr(key, fallback, substitutions) { try { return translator ? (translator(key, substitutions, fallback) || fallback) : fallback; } catch { return fallback; } }
  const VERSION = 1;
  const DEFAULT_THEME = "light-forest";
  const DEFAULT_SETTINGS = Object.freeze({ enabled: true, selectionButton: true, defaultMatchMode: "pattern", autoSeparablePhrasal: false, autoGeneralObject: false, autoWildcardGap: 2, color: "#ffe59a", highlightStyle: "background", textColor: "#245b49", customTextColor: false, theme: DEFAULT_THEME, disabledHosts: [], showCardBase: true, showCardPos: true, showCardGenerality: true, showCardInflections: true, showCardTags: true });
  // Each preset owns its surfaces as well as its accent, so light and dark
  // themes replace the whole notebook instead of tinting a light layout.
  // Dark cards deliberately share the page background; the card border defines the edge.
  const THEMES = Object.freeze([
    { id: "light-forest", label: "ライト", mode: "light", tokens: { bg: "#fafafa", surface: "#ffffff", surface2: "#eeeeee", surface3: "#e7e7e7", text: "#202020", muted: "#666666", border: "#d9d9d9", accent: "#245b49", accentHover: "#1b4a3a", accentSoft: "#e8efe9", accentSoftStrong: "#d8e5db", accentContrast: "#ffffff", accentText: "#1b4a3a", cardSurface: "#ffffff", cardBorder: "#d9d9d9", filterSurface: "#f5f5f5", generalityOn: "#202020", toggle: "#202020", tagAdd: "#1b4a3a", linkText: "#202020", favoriteText: "#202020", externalLink: "#0000ee", danger: "#a3422b", dangerSoft: "#fff4ed", dangerBorder: "#efd3c4", shadow: "#00000016", backdrop: "#17171766" } },
    { id: "dark-forest", label: "ダーク", mode: "dark", tokens: { bg: "#0f1512", surface: "#161f1a", surface2: "#1c2721", surface3: "#26352d", text: "#e6efe9", muted: "#a7bbaf", border: "#35473d", accent: "#5fbf92", accentHover: "#4aa87c", accentSoft: "#223a2f", accentSoftStrong: "#2e4d3d", accentContrast: "#0b1510", accentText: "#7fd3aa", cardSurface: "#0f1512", cardBorder: "#1e2b24", filterSurface: "#1c2721", generalityOn: "#d3ddd7", toggle: "#d3ddd7", tagAdd: "#d3ddd7", linkText: "#d3ddd7", favoriteText: "#d3ddd7", externalLink: "#8ab4f8", danger: "#f28b82", dangerSoft: "#3a1d1a", dangerBorder: "#5c2a25", shadow: "#00000066", backdrop: "#000000b3" } },
  ].map(theme => Object.freeze({ ...theme, tokens: Object.freeze(theme.tokens) })));
  const THEME_IDS = new Set(THEMES.map(theme => theme.id));
  const THEME_ALIASES = Object.freeze({ "light-ocean": "light-forest", "light-sand": "light-forest", "light-mono": "light-forest", "dark-ocean": "dark-forest", "dark-plum": "dark-forest", "dark-mono": "dark-forest" });
  function normalizeTheme(value) { return THEME_IDS.has(value) ? value : THEME_ALIASES[value] || DEFAULT_THEME; }
  function themeOf(value) { return THEMES.find(theme => theme.id === normalizeTheme(value)) || THEMES[0]; }
  function themeVariables(value) {
    const theme = themeOf(value);
    const variables = {};
    const aliases = { surface2: "surface-2", surface3: "surface-3" };
    for (const [name, color] of Object.entries(theme.tokens)) {
      const variable = aliases[name] || name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
      variables[`--${variable}`] = color;
    }
    return variables;
  }
  function themeCss(value) {
    const theme = themeOf(value);
    return `${Object.entries(themeVariables(theme.id)).map(([name, color]) => `${name}:${color}`).join(";")};color-scheme:${theme.mode}`;
  }
  const CLOSED = new Set(Morphology.closedWords);
  const POSSESSIVES = new Set(["my", "your", "his", "her", "its", "our", "their", "one's"]);
  const VARIABLE_DETERMINERS = new Set("a an the some any several many much few little each every no".split(" "));
  const OBJECT_PRONOUNS = new Set("me you him her it us them one myself yourself himself herself itself ourselves yourselves themselves oneself someone somebody anyone anybody everyone everybody nobody".split(" "));
  // Person objects substitute each other within a phrase: "threw him to the
  // lions" also matches "threw her/them/someone to the lions", but never a
  // noun ("the meat") or a thing ("it"). Reflexives stay a family of their
  // own because "help him" and "help himself" are different idioms, and the
  // numeral-like "one" and the two-word negated "no one" stay fixed.
  const PERSON_OBJECTS = new Set("me you him her us them someone somebody anyone anybody everyone everybody nobody".split(" "));
  const PERSON_REFLEXIVES = new Set("myself yourself himself herself ourselves yourselves themselves oneself".split(" "));
  const PERSON_ANY = new Set([...PERSON_OBJECTS, ...PERSON_REFLEXIVES]);
  function pronounEnd(words, at) {
    if (OBJECT_PRONOUNS.has(words[at])) return at + 1;
    if (words[at] === "no" && words[at + 1] === "one") return at + 2;
    return -1;
  }
  function tokenPronounEnd(tokens, at) {
    if (OBJECT_PRONOUNS.has(tokens[at]?.word)) return at + 1;
    if (tokens[at]?.word === "no" && tokens[at + 1]?.word === "one") return at + 2;
    return -1;
  }
  function isPronounWords(words) {
    return pronounEnd(words, 0) === words.length;
  }
  const DETERMINERS = new Set("a an the some any several many much few little each every this that these those such same another all both either neither no what which whose".split(" "));
  const MODIFIERS = new Set(["further", "existing", "detailed", "more", "most", "less", "least", "few"]);
  const AUXILIARIES = new Set("be am is are was were been being have has had do does did will would can could may might must shall should ought".split(" "));
  const BE_FORMS = new Set("be am is are was were been being".split(" "));
  const S_CONTRACTIONS = new Set("he's she's it's that's there's here's what's who's where's when's why's how's".split(" "));
  const S_AUX_ONLY_HAS = new Set(["it's", "that's", "there's", "here's"]);
  const S_FORCE_HAS = new Set(["been", "got", "gotten", "had"]);
  const NEG_CONTRACTIONS = new Map([
    ["isn't", "is"], ["aren't", "are"], ["wasn't", "was"], ["weren't", "were"],
    ["haven't", "have"], ["hasn't", "has"], ["hadn't", "had"]
  ]);
  const isAuxiliary = word => AUXILIARIES.has(word);
  const NOT_ADVERBS = new Set("family reply apply supply fly july friendly lovely lonely lively silly ugly elderly costly likely unlikely daily weekly monthly yearly".split(" "));
  const ADVERB_WORDS = new Set("very quite rather almost always never often sometimes still just already also even ever".split(" "));
  const isAdverb = word => /ly$/.test(word) && !NOT_ADVERBS.has(word) || ADVERB_WORDS.has(word);
  const isDictionaryModifier = word => {
    const base = Morphology.lemma(word);
    return Morphology.isAdjectiveBase(base) || Morphology.isAdverbBase(base) || Morphology.isDeterminerBase(base);
  };
  const isModifier = word => {
    const known = Morphology.isKnown(word);
    if (known) return POSSESSIVES.has(word) || DETERMINERS.has(word) || MODIFIERS.has(word) || ADVERB_WORDS.has(word) || isDictionaryModifier(word);
    if (isAdverb(word) || MODIFIERS.has(word) || DETERMINERS.has(word) || POSSESSIVES.has(word)) return true;
    // Unknown words retain the suffix fallback.
    return /(?:ful|less|ous|ive|able|ible|al|ic|ary|ory|ant|ent)$/.test(word);
  };
  const normalize = s => String(s || "").normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  const displayText = s => String(s || "").replace(/\s+/g, " ").trim();
  const gapLimit = value => {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) ? Math.min(12, Math.max(1, number)) : 6;
  };
  function tokenize(text) {
    const source = String(text || ""), tokens = [], re = /(?<![A-Za-z0-9_])[A-Za-z]+(?:['’][A-Za-z]+)*(?![A-Za-z0-9_])/g;
    for (let match; (match = re.exec(source)) !== null;) {
      const raw = match[0];
      const word = raw.includes("’") ? raw.replace(/’/g, "'").toLowerCase() : raw.toLowerCase();
      tokens.push({ word, start: match.index, end: match.index + raw.length });
    }
    return tokens;
  }
  const lemma = Morphology.lemma, forms = Morphology.forms, posCodes = Morphology.posCodes, partsOfSpeech = Morphology.partsOfSpeech, generalitySize = Morphology.generalitySize, wordDetails = Morphology.wordDetails, isKnown = Morphology.isKnown;
  // Content scripts load the compact core data, so prepositions and adverbial
  // particles are judged from the compact core dictionary instead of detail rows.
  function isPreposition(word) { return Morphology.isPrepositionBase(word); }
  function isParticleCandidate(word) { return Morphology.isAdverbBase(word); }
  function isLinkWord(word) { return isPreposition(word) || isParticleCandidate(word); }
  function suggest(text, options = {}) {
    if (!/^[a-z\s'’]+$/i.test(text)) return { mode: "exact", pattern: normalize(text) };
    const words = tokenize(text).map(t => t.word);
    const canonical = words.map((w, i) => i === 0 ? Morphology.matchingLemma(w) : w);
    if (!words.length) return { mode: "pattern", pattern: "" };
    const first = canonical[0];
    // Optional automatic expansions are opt-in; the default remains fixed.
    if (options.autoSeparablePhrasal && words.length >= 2 && Morphology.isVerbBase(lemma(words[0]))) {
      const candidates = words.map((word, at) => at > 0 && isParticleCandidate(word) ? at : -1).filter(at => at > 0);
      const markerAt = words.findIndex((word, at) => at > 0 && (DETERMINERS.has(word) || POSSESSIVES.has(word) || OBJECT_PRONOUNS.has(word)));
      const at = markerAt > 0
        ? (candidates.find(index => index < markerAt) ?? candidates.filter(index => index > markerAt).at(-1) ?? -1)
        : (candidates.length === 1 ? candidates[0] : -1);
      if (at > 0) {
        const before = words.slice(1, at), after = words.slice(at + 1);
        const markedBefore = before.length > 0 && (DETERMINERS.has(before[0]) || POSSESSIVES.has(before[0]) || OBJECT_PRONOUNS.has(before[0]));
        const atLast = at === words.length - 1;
        if (atLast && !markedBefore && !after.some(word => isPreposition(word))) {
          return { mode: "pattern", pattern: `${Morphology.matchingLemma(words[0])} * ${words[at]}` };
        }
      }
    }
    if (options.autoGeneralObject && !BE_FORMS.has(words[0])) {
      const link = words.at(-1), objectWords = words.slice(1, -1);
      const markedObject = objectWords.length > 0 && (DETERMINERS.has(objectWords[0]) || POSSESSIVES.has(objectWords[0]) || OBJECT_PRONOUNS.has(objectWords[0]));
      if (words.length >= 3 && isLinkWord(link) && markedObject && Morphology.isVerbBase(lemma(words[0]))) {
        return { mode: "pattern", pattern: `${Morphology.matchingLemma(words[0])} * ${link}` };
      }
    }
    // Only high-confidence voice/pronoun frames are expanded automatically.
    const voiceAt = BE_FORMS.has(words[0]) || BE_FORMS.has(canonical[0]) ? 1 : 0;
    const head = canonical[voiceAt], tail = canonical.slice(voiceAt);
    const objectWords = tail.slice(1, -1);
    const pronounObject = isPronounWords(objectWords);
    const participleTo = objectWords.length === 0 && tail.at(-1) === "to" && words[voiceAt + 1] !== undefined &&
      Morphology.lemma(words[voiceAt]) !== words[voiceAt] && !/(?:ing)$/.test(words[voiceAt] || "");
    if ((pronounObject || voiceAt === 1 || participleTo) && tail.length >= 2 && isPreposition(tail.at(-1)) && typeof head === "string" && Morphology.isVerbBase(lemma(head))) {
      return { mode: "pattern", pattern: `${Morphology.matchingLemma(head)} * ${tail.at(-1)}` };
    }
    return { mode: "pattern", pattern: normalize(text) };
  }
  function registrationSuggestion(text, mode = DEFAULT_SETTINGS.defaultMatchMode, options = {}) {
    if (!["exact", "inflect", "pattern"].includes(mode)) mode = DEFAULT_SETTINGS.defaultMatchMode;
    if (mode === "pattern") return suggest(text, options);
    // Narrower modes keep the selected words, without introducing phrase slots.
    // Expressions with punctuation retain the existing exact-match fallback.
    return { mode: /^[a-z\s'’]+$/i.test(text) ? mode : "exact", pattern: normalize(text) };
  }
  function validatePattern(pattern) {
    const p = normalize(pattern);
    const pieces = p.split(" ");
    if (!p || p.length > 200 || pieces.length > 24) throw new Error(tr("corePatternTooLong", "照合パターンは200文字・24語以内にしてください。", [String(200), String(24)]));
    if (pieces[0] === "*" || pieces.at(-1) === "*") throw new Error(tr("coreWildcardPosition", "* は固定した英語の間に置いてください。", []));
    if (pieces.filter(p => p === "*").length > 3 || pieces.some((p, i) => p === "*" && pieces[i - 1] === "*")) throw new Error(tr("coreWildcardLimit", "* は連続させず、3か所以内にしてください。", [String(3)]));
    if (pieces.some(p => p !== "*" && !/^[a-z]+(?:'[a-z]+)*$/.test(p))) throw new Error(tr("corePatternCharacters", "パターンには英字・アポストロフィ・空白・* を使えます。", []));
    return pieces;
  }
  function flexibleParts(parts) {
    const result = [];
    let slots = parts.filter(part => part === "*").length;
    for (let at = 0; at < parts.length; at++) {
      const word = parts[at], next = parts[at + 1];
      const hasHead = next && next !== "*" && !CLOSED.has(next);
      if (slots < 3 && hasHead && ((at > 0 && VARIABLE_DETERMINERS.has(word)) || POSSESSIVES.has(word))) {
        // Articles and quantities are variable; a selected possessive can be
        // replaced but is never omitted.
        if (POSSESSIVES.has(word)) result.push(word);
        if (result.at(-1) !== "*" && result.at(-1)?.kind !== "modifiers" && slots < 3) { result.push({ kind: "modifiers" }); slots++; }
      } else result.push(word);
    }
    return result;
  }
  function compile(entry) {
    const mode = entry.mode || "pattern";
    let parts = mode === "exact" ? tokenize(entry.text).map(t => t.word) : validatePattern(entry.pattern || entry.text);
    if (mode === "pattern") parts = flexibleParts(parts);
    let items = parts.map((word, at) => {
      if (typeof word === "object") return word;
      if (word === "*") return null;
      if (mode === "exact") return new Set([word]);
      // Generalize possessives when a noun head follows. Object personal
      // pronouns substitute their own families below, so the final "her" in
      // "look at her" matches "him" but never a noun.
      const following = parts.slice(at + 1).find(part => typeof part === "string" && part !== "*");
      if (mode === "pattern" && POSSESSIVES.has(word) && following && !CLOSED.has(following)) return new Set(POSSESSIVES);
      // The pronoun must sit after another word: leading or standalone
      // registrations like "him" or "you bet" stay exactly as selected.
      if (mode === "pattern" && at > 0 && PERSON_OBJECTS.has(word)) return PERSON_OBJECTS;
      if (mode === "pattern" && at > 0 && PERSON_REFLEXIVES.has(word)) return PERSON_REFLEXIVES;
      return Morphology.matchingForms(word);
    });
    if (mode === "pattern") {
      const expanded = [];
      for (let at = 0; at < items.length; at++) {
        expanded.push(items[at]);
        if (!(items[at] instanceof Set) || !(items[at + 1] instanceof Set)) continue;
        const previous = parts[at], next = parts[at + 1];
        const previousVerb = typeof previous === "string" && !CLOSED.has(previous) && Morphology.isVerbBase(lemma(previous));
        const nextNoun = typeof next === "string" && Morphology.isNounBase(lemma(next));
        // A lexical verb may take modifiers before a noun object. Auxiliary
        // and passive chains may also take modifiers before their complement.
        if (previousVerb && nextNoun) expanded.push({ kind: "modifiers" });
        else if (isAuxiliary(previous)) expanded.push({ kind: "modifiers" });
        else if ((at === 0 || isPreposition(next)) && previousVerb) expanded.push({ kind: "adverbs" });
      }
      items = expanded;
    }
    const sourceTokens = mode === "exact" ? tokenize(entry.text) : [];
    const separators = sourceTokens.slice(1).map((t, i) => normalize(entry.text.slice(sourceTokens[i].end, t.start)));
    const prefix = mode === "exact" ? entry.text.slice(0, sourceTokens[0]?.start || 0) : "";
    const suffix = mode === "exact" ? entry.text.slice(sourceTokens.at(-1)?.end ?? entry.text.length) : "";
    const optionalBe = mode === "pattern" && typeof parts[0] === "string" && !CLOSED.has(parts[0]) &&
      parts.includes("*") && parts.some((part, at) => at > 0 && isPreposition(part) && parts.slice(0, at).includes("*"));
    const hasFrameGap = mode === "pattern" && parts.length >= 3 && parts.at(-2) === "*" && isPreposition(parts.at(-1)) &&
      typeof parts[0] === "string" && Morphology.isVerbBase(lemma(parts[0]));
    const gapAt = hasFrameGap && items.at(-2) === null ? items.length - 2 : -1;
    if (gapAt >= 0) {
      const sourceWords = mode === "pattern" ? tokenize(entry.text || "").map(token => token.word) : [];
      const sourceAt = BE_FORMS.has(sourceWords[0]) ? 1 : 0;
      const between = sourceWords.slice(sourceAt + 1, -1);
      const participleSource = sourceWords[sourceAt] && Morphology.lemma(sourceWords[sourceAt]) !== sourceWords[sourceAt] && !/(?:ing)$/.test(sourceWords[sourceAt]);
      const pronounSlot = !entry.genericGap && (isPronounWords(between) || (between.length === 0 && (sourceAt === 1 || participleSource)));
      if (pronounSlot) items[gapAt] = { kind: "pronoun" };
    }
    // Voice bridge: a selected active phrase with a direct person pronoun
    // ("threw him to the lions") also matches its passive ("was thrown to
    // the lions"), and a selected passive matches the active. The object is
    // present exactly when no be form precedes the verb, so objectless
    // actives like "threw to second base" never match. Wildcard patterns
    // keep the existing frame machinery instead.
    let bridged = false;
    const headVerb = mode === "pattern" && typeof parts[0] === "string" && !CLOSED.has(parts[0]) && Morphology.isVerbBase(lemma(parts[0]));
    if (headVerb && !parts.includes("*") && typeof parts[1] === "string" && (PERSON_OBJECTS.has(parts[1]) || PERSON_REFLEXIVES.has(parts[1]))) {
      const objectAt = items.findIndex(item => item === PERSON_OBJECTS || item === PERSON_REFLEXIVES);
      if (objectAt > 0) { items[objectAt] = { kind: "voice", words: items[objectAt] }; items.unshift({ kind: "be" }); bridged = true; }
    } else if (mode === "pattern" && !parts.includes("*") && typeof parts[0] === "string" && BE_FORMS.has(parts[0]) &&
      typeof parts[1] === "string" && !CLOSED.has(parts[1]) && Morphology.lemma(parts[1]) !== parts[1] && !/(?:ing)$/.test(parts[1]) && Morphology.isVerbBase(lemma(parts[1]))) {
      const verbAt = items.findIndex(item => item instanceof Set && item.has(parts[1]));
      if (verbAt > 0) { items[0] = { kind: "be" }; items.splice(verbAt + 1, 0, { kind: "voice", words: PERSON_ANY }); bridged = true; }
    }
    if (optionalBe) items.unshift({ kind: "be" });
    return { entry, items, separators, prefix, suffix, optionalBe, bridged, weight: items.filter(item => item instanceof Set).length, maxGap: gapLimit(entry.maxGap) };
  }
  const CLAUSE = new Set("and but or because although whereas however therefore which who whom whose if unless while when whether".split(" "));
  const SUBJECT_WORDS = new Set("i you he she it we they who which".split(" "));
  function clauseBarrier(tokens, index) {
    const word = tokens[index].word;
    if (CLAUSE.has(word)) return true;
    if (word !== "that") return false;
    const next = tokens[index + 1]?.word;
    return !!next && (SUBJECT_WORDS.has(next) || AUXILIARIES.has(next));
  }
  function compileEntries(entries) {
    const index = new Map();
    for (const entry of entries) {
      if (entry.learned === true) continue;
      try {
        const rule = compile(entry);
        const firstFixed = rule.items.find(item => item instanceof Set);
        for (const word of firstFixed || []) {
          if (!index.has(word)) index.set(word, []);
          index.get(word).push(rule);
        }
        if (rule.optionalBe || rule.bridged) for (const word of BE_FORMS) {
          if (!index.has(word)) index.set(word, []);
          index.get(word).push(rule);
        }
      } catch { /* Bad legacy data must not disable every other highlight. */ }
    }
    return index;
  }
  function contractionOf(token) {
    const word = token.word;
    if (!word.includes("'")) return null;
    if (word === "i'm") return { words: ["am"], start: token.end - 2, end: token.end, splitBefore: true, splitAfter: false };
    if (word.endsWith("'re") && word.length > 3) return { words: ["are"], start: token.end - 3, end: token.end, splitBefore: true, splitAfter: false };
    if (word.endsWith("'ve") && word.length > 3) return { words: ["have"], start: token.end - 3, end: token.end, splitBefore: true, splitAfter: false };
    if (S_CONTRACTIONS.has(word)) return { words: ["is", "has"], start: token.end - 2, end: token.end, splitBefore: true, splitAfter: false, auxOnlyHas: S_AUX_ONLY_HAS.has(word) };
    const neg = NEG_CONTRACTIONS.get(word);
    if (neg) return { words: [neg], start: token.start, end: token.end - 3, splitBefore: false, splitAfter: true };
    return null;
  }
  function findMatches(text, entriesOrIndex) {
    const index = entriesOrIndex instanceof Map ? entriesOrIndex : compileEntries(entriesOrIndex);
    const tokens = tokenize(text);
    const result = [];
    const joined = (a, b) => /^\s*$/.test(text.slice(tokens[a].end, tokens[b].start));
    function firstNonAdverbAfter(pos) {
      for (let i = pos + 1; i < tokens.length && i <= pos + 4; i++) {
        if (!joined(i - 1, i)) return "";
        const word = tokens[i].word;
        if (word === "not" || (!DETERMINERS.has(word) && isAdverb(word))) continue;
        return word;
      }
      return "";
    }
    function hasAuxiliaryFollower(pos) {
      const word = firstNonAdverbAfter(pos);
      if (!word) return false;
      if (S_FORCE_HAS.has(word)) return true;
      const base = lemma(word);
      return Morphology.isVerbBase(base) && base !== word && !/(?:ing|s)$/.test(word);
    }
    function matchToken(rule, pos, predicate) {
      const token = tokens[pos];
      if (predicate(token.word)) return { pos, start: token.start, end: token.end, splitBefore: false, splitAfter: false, contracted: false };
      if (rule.entry.mode === "exact") return null;
      const c = contractionOf(token);
      if (!c) return null;
      for (const word of c.words) {
        if (!predicate(word)) continue;
        if (word === "is" && S_FORCE_HAS.has(firstNonAdverbAfter(pos))) continue;
        if (word === "has" && c.auxOnlyHas && !hasAuxiliaryFollower(pos)) continue;
        return { pos, start: c.start, end: c.end, splitBefore: c.splitBefore, splitAfter: c.splitAfter, contracted: true };
      }
      return null;
    }
    function walk(rule, part, pos, fixed, voice = false) {
      if (part === rule.items.length) {
        if (rule.entry.mode === "exact" && (normalize(text.slice(Math.max(0, tokens[fixed[0].pos].start - rule.prefix.length), tokens[fixed[0].pos].start)) !== normalize(rule.prefix) || normalize(text.slice(tokens[pos - 1].end, tokens[pos - 1].end + rule.suffix.length)) !== normalize(rule.suffix))) return null;
        return { end: pos, fixed, contracted: fixed.reduce((n, item) => n + (item.contracted ? 1 : 0), 0) };
      }
      if (pos >= tokens.length) return null;
      const item = rule.items[part];
      if (item?.kind === "be") {
        const withoutBe = walk(rule, part + 1, pos, fixed, voice);
        if (withoutBe) return withoutBe;
        const hit = matchToken(rule, pos, word => BE_FORMS.has(word));
        if (hit) return walk(rule, part + 1, pos + 1, [...fixed, hit], true);
        return null;
      }
      // With a consumed be form the object has become the subject of a
      // passive clause and is absent; without one the person object is
      // required, which keeps objectless actives out of the match.
      if (item?.kind === "voice") {
        if (voice) return walk(rule, part + 1, pos, fixed, voice);
        const token = tokens[pos];
        if (item.words.has(token.word)) return walk(rule, part + 1, pos + 1, [...fixed, { pos, start: token.start, end: token.end, splitBefore: false, splitAfter: false, contracted: false }], voice);
        return null;
      }
      if (item?.kind === "pronoun") {
        const withoutObject = walk(rule, part + 1, pos, fixed, voice);
        if (withoutObject) return withoutObject;
        const end = tokenPronounEnd(tokens, pos);
        if (end > pos) return walk(rule, part + 1, end, [...fixed, ...Array.from({ length: end - pos }, (_, index) => ({ pos: pos + index, start: tokens[pos + index].start, end: tokens[pos + index].end, splitBefore: false, splitAfter: false, contracted: false }))], voice);
        return null;
      }
      if (item instanceof Set) {
        const hit = matchToken(rule, pos, word => item.has(word));
        if (!hit) return null;
        if (fixed.length && rule.entry.mode === "exact") {
          if (normalize(text.slice(tokens[pos - 1].end, tokens[pos].start)) !== rule.separators[part - 1]) return null;
        } else if (fixed.length && pos > fixed[0].pos && !joined(pos - 1, pos)) return null;
        return walk(rule, part + 1, pos + 1, [...fixed, hit], voice);
      }
      for (let gap = 0; gap <= rule.maxGap && pos + gap < tokens.length; gap++) {
        if (gap > 0 && (clauseBarrier(tokens, pos + gap - 1) || (pos + gap - 1 > 0 && !joined(pos + gap - 2, pos + gap - 1)))) break;
        if (gap > 0 && item?.kind === "adverbs" && !isAdverb(tokens[pos + gap - 1].word)) break;
        if (gap > 0 && item?.kind === "modifiers" && !isModifier(tokens[pos + gap - 1].word)) break;
        // The object slot of a verb frame is not a fixed word; do not paint it.
        const match = walk(rule, part + 1, pos + gap, fixed, voice);
        if (match) return match;
      }
      return null;
    }
    // Longest fixed phrase wins at a shared start. A matched object's own terms may still highlight.
    const occupied = new Set();
    for (let start = 0; start < tokens.length; start++) {
      if (occupied.has(start)) continue;
      const c = contractionOf(tokens[start]);
      let rules = index.get(tokens[start].word) || [];
      if (c) {
        const merged = new Set(rules);
        for (const word of c.words) for (const rule of index.get(word) || []) if (rule.entry.mode !== "exact") merged.add(rule);
        rules = [...merged];
      }
      const matches = rules.map(rule => ({ rule, match: walk(rule, 0, start, []) })).filter(x => x.match);
      matches.sort((a, b) => b.rule.weight - a.rule.weight || a.match.contracted - b.match.contracted || a.match.end - b.match.end || String(a.rule.entry.id).localeCompare(String(b.rule.entry.id)));
      const best = matches.find(x => x.match.fixed.every(item => !occupied.has(item.pos)));
      if (!best) continue;
      const ranges = [];
      for (const item of best.match.fixed) {
        occupied.add(item.pos);
        const previous = ranges.at(-1);
        if (previous && previous.tokenEnd === item.pos - 1 && !previous.splitAfter && !item.splitBefore) {
          previous.end = item.end; previous.tokenEnd = item.pos; previous.splitAfter = item.splitAfter;
        } else {
          ranges.push({ start: item.start, end: item.end, tokenEnd: item.pos, splitAfter: item.splitAfter });
        }
      }
      ranges[0].start -= best.rule.prefix.length;
      ranges.at(-1).end += best.rule.suffix.length;
      result.push({ id: best.rule.entry.id, start: ranges[0].start, end: ranges.at(-1).end, ranges: ranges.map(({ start, end }) => ({ start, end })) });
    }
    return result;
  }
  function contextAround(text, start, end, limit = 1600) {
    const spans = [];
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
    for (const s of segmenter.segment(text)) spans.push({ start: s.index, end: s.index + s.segment.length });
    let first = spans.findIndex(s => s.end > start);
    let last = spans.findIndex(s => s.end >= end);
    if (first < 0) first = 0;
    if (last < 0) last = spans.length - 1;
    const left = spans[Math.max(0, first - 1)]?.start || 0;
    const right = spans[Math.min(spans.length - 1, last + 1)]?.end || text.length;
    let a = left, b = right;
    if (b - a > limit) {
      a = Math.max(left, start - Math.floor((limit - (end - start)) / 2));
      b = Math.min(right, a + limit);
      a = Math.max(left, b - limit);
    }
    let sentenceStart = spans[first]?.start ?? start, sentenceEnd = spans[last]?.end ?? end;
    if (sentenceEnd - sentenceStart > limit) {
      sentenceStart = Math.max(sentenceStart, start - Math.max(0, Math.floor((limit - (end - start)) / 2)));
      sentenceEnd = Math.min(sentenceEnd, sentenceStart + limit);
    }
    return { context: text.slice(a, b).trim(), sentence: text.slice(sentenceStart, sentenceEnd).trim() };
  }
  function safeUrl(value) {
    try { const url = new URL(value); return ["http:", "https:", "file:"].includes(url.protocol) ? url.href : ""; } catch { return ""; }
  }
  function sanitizeSettings(input = {}) {
    input = input && typeof input === "object" ? input : {};
    return { enabled: input.enabled !== false, selectionButton: input.selectionButton !== false,
      defaultMatchMode: ["exact", "inflect", "pattern"].includes(input.defaultMatchMode) ? input.defaultMatchMode : DEFAULT_SETTINGS.defaultMatchMode,
      autoSeparablePhrasal: input.autoSeparablePhrasal === true,
      autoGeneralObject: input.autoGeneralObject === true,
      autoWildcardGap: Math.min(12, Math.max(1, Math.floor(Number(input.autoWildcardGap)) || DEFAULT_SETTINGS.autoWildcardGap)),
      color: /^#[0-9a-f]{6}$/i.test(input.color) ? input.color : DEFAULT_SETTINGS.color,
      highlightStyle: ["background", "solid", "dotted", "dashed", "wavy", "text"].includes(input.highlightStyle) ? input.highlightStyle : DEFAULT_SETTINGS.highlightStyle,
      textColor: /^#[0-9a-f]{6}$/i.test(input.textColor) ? input.textColor : DEFAULT_SETTINGS.textColor,
      customTextColor: input.customTextColor === true,
      theme: normalizeTheme(input.theme),
      disabledHosts: [...new Set((Array.isArray(input.disabledHosts) ? input.disabledHosts : []).map(normalize).filter(h => /^(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?$/.test(h)))].slice(0, 500),
      showCardBase: input.showCardBase !== false,
      showCardPos: input.showCardPos !== false,
      showCardGenerality: input.showCardGenerality !== false,
      showCardInflections: input.showCardInflections !== false,
      showCardTags: input.showCardTags !== false };
  }
  function highlightCss(input) {
    const settings = sanitizeSettings(input);
    let css = "background-color:transparent;text-decoration-line:none;";
    if (settings.highlightStyle === "background") css += `background-color:${settings.color};color:#172c28;`;
    else if (settings.highlightStyle !== "text") css += `text-decoration-line:underline;text-decoration-style:${settings.highlightStyle};text-decoration-color:${settings.color};text-decoration-thickness:1.5px;text-underline-position:under;text-decoration-skip-ink:none;`;
    if (settings.highlightStyle === "text" || settings.customTextColor) css += `color:${settings.textColor};`;
    return css;
  }
  function validateEntry(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(tr("coreEntryDataInvalid", "英語の登録データが正しくありません。", []));
    const text = displayText(input.text);
    if (!text || text.length > 200 || !/[a-z]/i.test(text)) throw new Error(tr("coreEntryTextLength", "登録する英語は1〜200文字にしてください。", [String(1), String(200)]));
    if (!tokenize(text).length) throw new Error(tr("coreEntryTextWords", "英単語または英語のフレーズを選択してください。", []));
    const mode = ["exact", "inflect", "pattern"].includes(input.mode) ? input.mode : "pattern";
    const pattern = normalize(input.pattern || text);
    if (mode !== "exact") validatePattern(pattern);
    if (mode === "inflect" && pattern.includes("*")) throw new Error(tr("coreInflectWildcard", "* を使う場合は「フレーズ変形」を選んでください。", []));
    if (input.learned !== undefined && typeof input.learned !== "boolean") throw new Error(tr("coreLearnedStateInvalid", "学習状態が正しくありません。", []));
    const note = String(input.note || "");
    if (note.length > ENTRY_NOTE_LIMIT) throw new Error(tr("coreEntryNoteTooLong", `メモは${ENTRY_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(ENTRY_NOTE_LIMIT.toLocaleString("ja-JP"))]));
    return { text, mode, pattern, maxGap: gapLimit(input.maxGap), ...(input.genericGap === true ? { genericGap: true } : {}), note, tags: cleanTags(input.tags), ...(input.learned === true ? { learned: true } : {}) };
  }
  function cleanTags(input = []) {
    if (!Array.isArray(input)) throw new Error(tr("coreTagsNotArray", "タグは配列で指定してください。", []));
    const result = [], seen = new Set();
    for (const value of input) {
      if (typeof value !== "string") throw new Error(tr("coreTagNotString", "タグは文字列で指定してください。", []));
      const tag = displayText(value);
      if (!tag) continue;
      if (tag.length > 50 || /[,、，]/.test(tag)) throw new Error(tr("coreTagTooLongOrComma", "タグは1つ50文字以内にし、カンマは区切りとして使ってください。", [String(50)]));
      const key = normalize(tag);
      if (!seen.has(key)) { result.push(tag); seen.add(key); }
    }
    if (result.length > 30) throw new Error(tr("coreTagLimit", "タグは1項目につき30個まで設定できます。", [String(30)]));
    return result;
  }
  // Over-limit values are rejected, never silently truncated, matching the
  // documented limits; page capture caps its own output before validation.
  const ENTRY_NOTE_LIMIT = 2000;
  const EXAMPLE_NOTE_LIMIT = 1000;
  const EXAMPLE_SELECTED_LIMIT = 200;
  const EXAMPLE_TEXT_LIMIT = 1600;
  const EXAMPLE_TITLE_LIMIT = 500;
  const FAVORITE_NOTE_LIMIT = 2000;
  const FAVORITE_TITLE_LIMIT = 500;
  function exampleKey(example) {
    return JSON.stringify([safeUrl(example?.url), normalize(example?.context || ""), normalize(example?.selected || "")]);
  }
  function combineExample(existing, incoming, { combineNotes = false } = {}) {
    if (!existing) return incoming;
    const merged = { ...existing };
    // Editing a note on one device must not be overwritten by an older copy.
    for (const field of ["selected", "context", "sentence", "url", "title"]) if (!merged[field] && incoming[field]) merged[field] = incoming[field];
    if (!merged.note && incoming.note) merged.note = incoming.note;
    else if (combineNotes && incoming.note && incoming.note !== merged.note) {
      const note = `${merged.note}\n\n${incoming.note}`;
      if (note.length > EXAMPLE_NOTE_LIMIT) throw new Error(tr("coreMergedExampleNoteTooLong", `統合後の使用例メモが${EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP")}文字を超えます。先にメモを整理してください。`, [String(EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP"))]));
      merged.note = note;
    }
    if ((Date.parse(incoming.createdAt) || 0) > (Date.parse(merged.createdAt) || 0)) merged.createdAt = incoming.createdAt;
    return merged;
  }
  function cleanExample(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(tr("coreExampleDataInvalid", "使用例のデータが正しくありません。", []));
    const note = String(input.note ?? "");
    if (note.length > EXAMPLE_NOTE_LIMIT) throw new Error(tr("coreNoteTooLong", `使用例のメモは${EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(EXAMPLE_NOTE_LIMIT.toLocaleString("ja-JP"))]));
    const selected = displayText(input.selected), context = String(input.context || ""), sentence = String(input.sentence || ""), title = String(input.title || "");
    if (selected.length > EXAMPLE_SELECTED_LIMIT) throw new Error(tr("coreExampleSelectedTooLong", `使用例の選択文字列は${EXAMPLE_SELECTED_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(EXAMPLE_SELECTED_LIMIT.toLocaleString("ja-JP"))]));
    if (context.length > EXAMPLE_TEXT_LIMIT) throw new Error(tr("coreExampleContextTooLong", `使用例の文脈は${EXAMPLE_TEXT_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(EXAMPLE_TEXT_LIMIT.toLocaleString("ja-JP"))]));
    if (sentence.length > EXAMPLE_TEXT_LIMIT) throw new Error(tr("coreExampleSentenceTooLong", `使用例の文は${EXAMPLE_TEXT_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(EXAMPLE_TEXT_LIMIT.toLocaleString("ja-JP"))]));
    if (title.length > EXAMPLE_TITLE_LIMIT) throw new Error(tr("coreExampleTitleTooLong", `使用例の出典タイトルは${EXAMPLE_TITLE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(EXAMPLE_TITLE_LIMIT.toLocaleString("ja-JP"))]));
    return {
      id: typeof input.id === "string" && input.id.length > 0 && input.id.length <= 100 ? input.id : crypto.randomUUID(),
      selected, context, sentence, url: safeUrl(input.url), title, note, createdAt: cleanDate(input.createdAt)
    };
  }
  function cleanDate(value, fallback = new Date().toISOString()) {
    return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : fallback;
  }
  function importData(input) {
    if (!input || input.version !== VERSION || !Array.isArray(input.entries)) throw new Error(tr("coreBackupInvalid", "EnHighlighterの対応するJSONバックアップを選んでください。", []));
    if (input.entries.length > 20000) throw new Error(tr("coreImportEntriesLimit", "一度に読み込める登録数は20,000件です。", [String((20000).toLocaleString("ja-JP"))]));
    if (input.favorites !== undefined && (!Array.isArray(input.favorites) || input.favorites.length > 20000)) throw new Error(tr("coreFavoritesInvalid", "お気に入りの形式が正しくありません。", []));
    // Validate the entire backup before the caller writes anything. Preserve
    // source dates so importing does not reorder every item as newly edited.
    const entries = input.entries.map(entry => {
      const clean = validateEntry(entry);
      if (entry.examples !== undefined && !Array.isArray(entry.examples)) throw new Error(tr("coreExamplesNotArray", "使用例は配列で指定してください。", []));
      const createdAt = cleanDate(entry.createdAt);
      return {
        ...clean,
        ...(entry.patternSource === "manual" || entry.patternSource === "auto" ? { patternSource: entry.patternSource } : {}),
        id: crypto.randomUUID(), createdAt, updatedAt: cleanDate(entry.updatedAt, createdAt),
        examples: newestExamples((entry.examples || []).map(cleanExample))
      };
    });
    const favorites = (input.favorites || []).map(favorite => {
      const clean = cleanFavorite(favorite);
      return { ...clean, id: crypto.randomUUID(), updatedAt: cleanDate(favorite.updatedAt, clean.createdAt) };
    });
    return { version: VERSION, settings: sanitizeSettings(input.settings), favorites, entries };
  }
  function newestExamples(examples) {
    return examples.map((example, at) => ({ example, at })).sort((a, b) => (Date.parse(a.example.createdAt) || 0) - (Date.parse(b.example.createdAt) || 0) || a.at - b.at).slice(-100).map(row => row.example);
  }
  function cleanFavorite(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(tr("coreFavoriteDataInvalid", "お気に入りのデータが正しくありません。", []));
    const text = String(input.text || "").trim();
    if (!text || text.length > 4000) throw new Error(tr("coreFavoriteTextLength", "文は1〜4,000文字で入力してください。", [String(1), String((4000).toLocaleString("ja-JP"))]));
    const note = String(input.note || ""), title = String(input.title || "");
    if (note.length > FAVORITE_NOTE_LIMIT) throw new Error(tr("coreFavoriteNoteTooLong", `お気に入りのメモは${FAVORITE_NOTE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(FAVORITE_NOTE_LIMIT.toLocaleString("ja-JP"))]));
    if (title.length > FAVORITE_TITLE_LIMIT) throw new Error(tr("coreFavoriteTitleTooLong", `お気に入りの出典タイトルは${FAVORITE_TITLE_LIMIT.toLocaleString("ja-JP")}文字以内にしてください。`, [String(FAVORITE_TITLE_LIMIT.toLocaleString("ja-JP"))]));
    const now = new Date().toISOString();
    return { text, note, tags: cleanTags(input.tags), url: safeUrl(input.url), title, createdAt: cleanDate(input.createdAt, now), updatedAt: now };
  }
  function similarKey(entry) {
    if (!entry || typeof entry.text !== "string" || !entry.text.trim()) return "";
    return tokenize(entry.text).map(token => {
      if (POSSESSIVES.has(token.word)) return "possessive";
      if (VARIABLE_DETERMINERS.has(token.word)) return "modifier";
      return Morphology.matchingLemma(token.word);
    }).join(" ");
  }
  function entryKey(entry) {
    const mode = entry.mode || "pattern";
    const raw = normalize(mode === "exact" ? entry.text : entry.pattern || entry.text);
    if (mode !== "pattern") return `${mode}:${raw}:`;
    const words = raw.split(" ").filter(Boolean);
    const normalized = words.map((word, at) => {
      const next = words[at + 1];
      return POSSESSIVES.has(word) && next && next !== "*" && Morphology.isNounBase(lemma(next)) ? "one's" : word;
    }).join(" ");
    return `${mode}:${normalized}:${gapLimit(entry.maxGap)}${entry.genericGap === true ? ":generic" : ""}`;
  }
  // Selection-time duplicate lookups run on every text selection, so each
  // entry's rule key and the learned-only index are cached. Entry objects and
  // their arrays are replaced wholesale on every storage load — the same
  // assumption the notebook's prepared rows make — so nothing outlives a
  // reload and reloads can never reuse a stale key.
  const registrationKeys = new WeakMap();
  const registrationLearned = new WeakMap();
  function registrationKey(entry) {
    let keys = registrationKeys.get(entry);
    if (keys === undefined) registrationKeys.set(entry, keys = [entryKey(entry), normalize(entry?.text)]);
    return keys;
  }
  function registrationEntry(entries, text, indexOrOptions, maybeOptions) {
    const index = indexOrOptions instanceof Map ? indexOrOptions : undefined;
    const options = indexOrOptions instanceof Map ? maybeOptions : indexOrOptions;
    let clean;
    if (options && typeof options === "object") {
      const suggestion = registrationSuggestion(text, options.defaultMatchMode, {
        autoSeparablePhrasal: options.autoSeparablePhrasal,
        autoGeneralObject: options.autoGeneralObject
      });
      clean = validateEntry({
        ...suggestion,
        text,
        ...(options.autoGeneralObject && suggestion.pattern.includes("*") ? { genericGap: true } : {}),
        ...(suggestion.pattern.includes("*") && options.autoWildcardGap !== undefined ? { maxGap: options.autoWildcardGap } : {})
      });
    } else {
      clean = validateEntry({ ...suggest(text), text });
    }
    const cleanKey = entryKey(clean);
    const textKey = normalize(text);
    for (const learned of [false, true]) {
      const candidates = entries.filter(entry => (entry.learned === true) === learned);
      let direct = null;
      for (const entry of candidates) if (registrationKey(entry)[0] === cleanKey) { direct = entry; break; }
      if (!direct) for (const entry of candidates) if (registrationKey(entry)[1] === textKey) { direct = entry; break; }
      if (direct) return direct;
      if (!candidates.length) continue;
      // The content script already compiles the non-learned rules for page
      // matching. `index` must be compileEntries over the same entries and is
      // trusted as-is instead of rebuilding the library on every selection.
      let matchIndex;
      if (!learned) matchIndex = index instanceof Map ? index : compileEntries(candidates.map(entry => ({ ...entry, learned: false })));
      else {
        matchIndex = registrationLearned.get(entries);
        if (matchIndex === undefined) registrationLearned.set(entries, matchIndex = compileEntries(candidates.map(entry => ({ ...entry, learned: false }))));
      }
      const match = findMatches(clean.text, matchIndex).find(match => match.start === 0 && match.end === clean.text.length);
      if (match) return entries.find(entry => entry.id === match.id);
    }
    return undefined;
  }
  function similarGroups(entries) {
    // Entries with different first lemmas cannot share a similar-key; bucket
    // them first so a large library does not run suggest() for every entry.
    const buckets = new Map();
    for (const entry of entries) {
      if (!entry || typeof entry.text !== "string" || !entry.text.trim()) continue;
      const first = normalize(entry.text).split(" ")[0] || "";
      const bucket = Morphology.matchingLemma(first) || first;
      if (!buckets.has(bucket)) buckets.set(bucket, []);
      buckets.get(bucket).push(entry);
    }
    const groups = [];
    for (const bucket of buckets.values()) {
      if (bucket.length < 2) continue;
      const keyed = new Map();
      for (const entry of bucket) {
        const key = similarKey(entry);
        if (!keyed.has(key)) keyed.set(key, []);
        keyed.get(key).push(entry);
      }
      for (const group of keyed.values()) if (group.length > 1) groups.push(group);
    }
    return groups;
  }
  function mergeEntries(entries, targetId) {
    const target = entries.find(entry => entry.id === targetId);
    if (!target || entries.length < 2 || entries.length > 100 || !entries.every(entry => similarKey(entry) === similarKey(target))) throw new Error(tr("coreMergeCandidates", "同じ候補の2〜100件を選んでください。", [String(2), String(100)]));
    const ordered = [target, ...entries.filter(entry => entry.id !== targetId)];
    const notes = [...new Set(ordered.map(entry => entry.note || "").filter(note => note.trim()))].join("\n\n");
    if (notes.length > 2000) throw new Error(tr("coreMergedNoteTooLong", "統合後のメモが2,000文字を超えます。先にメモを整理してください。", [String((2000).toLocaleString("ja-JP"))]));
    const tags = cleanTags(ordered.flatMap(entry => entry.tags || []));
    const examples = new Map();
    for (const entry of ordered) for (const example of entry.examples || []) {
      const key = exampleKey(example), old = examples.get(key);
      examples.set(key, combineExample(old, example, { combineNotes: true }));
    }
    const dates = ordered.map(entry => entry.createdAt).filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(b) - Date.parse(a));
    return { ...target, note: notes, tags, examples: newestExamples([...examples.values()]), learned: ordered.every(entry => entry.learned === true), createdAt: dates[0] || target.createdAt, updatedAt: new Date().toISOString() };
  }
  return { VERSION, setTranslator, DEFAULT_SETTINGS, DEFAULT_THEME, THEMES, themeOf, themeVariables, themeCss, ENTRY_NOTE_LIMIT, EXAMPLE_NOTE_LIMIT, EXAMPLE_TITLE_LIMIT, normalize, displayText, gapLimit, tokenize, lemma, forms, posCodes, partsOfSpeech, generalitySize, wordDetails, isKnown, suggest, registrationSuggestion, validatePattern, compileEntries, findMatches, contextAround, safeUrl, sanitizeSettings, highlightCss, validateEntry, cleanTags, exampleKey, combineExample, cleanExample, cleanFavorite, newestExamples, importData, similarGroups, mergeEntries, entryKey, registrationEntry };
});
