/* Verified dictionary matching, with suffix inference for unlisted words. */
(function(root,factory){
  const node=typeof module==="object"&&module.exports;
  const api=factory(node?require('./lexicon.js'):root.EnHighlighterLexicon,node?require('./morphology-rules.js'):root.EnHighlighterMorphologyRules);
  if(node)module.exports=api;else root.EnHighlighterMorphology=api;
})(globalThis,function(Lexicon,Rules){
  "use strict";
  const normalize=value=>String(value||'').normalize('NFKC').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
  const get=(table,key)=>Object.hasOwn(table,key)?table[key]:undefined;
  const verbs=new Set(Rules.verbBases),closed=new Set(Rules.closedWords),invariant=new Set(Rules.invariantWords),singular=new Set(Rules.singularNouns);
  function inferLemma(word){
    if(verbs.has(word)||closed.has(word)||invariant.has(word)||singular.has(word))return word;
    const candidates=[];
    if(/i(?:es|ed)$/.test(word))candidates.push(word.slice(0,-3)+'y');
    if(/ing$/.test(word)&&word.length>5||/ed$/.test(word)&&word.length>4){
      const stem=word.slice(0,word.endsWith('ing')?-3:-2);
      candidates.push(stem+'e',stem,/([b-df-hj-np-tv-z])\1$/.test(stem)&&!/ss$/.test(stem)?stem.slice(0,-1):stem);
    }
    if(/es$/.test(word))candidates.push(word.slice(0,-2));
    if(/s$/.test(word)&&!/(ss|us|is)$/.test(word))candidates.push(word.slice(0,-1));
    const known=candidates.find(base=>verbs.has(base)||singular.has(base));
    if(known)return known;
    if(/i(?:es|ed)$/.test(word)&&word.length>4)return word.slice(0,-3)+'y';
    if(/(ches|shes|xes|zzes|sses)$/.test(word))return word.slice(0,-2);
    if(/(ing|ed)$/.test(word)&&word.length>5){
      let stem=word.slice(0,word.endsWith('ing')?-3:-2);
      if(/([b-df-hj-np-tv-z])\1$/.test(stem)&&!/(ss|ll|zz)$/.test(stem))stem=stem.slice(0,-1);
      return /(?:[cg]|iz|at|iv|ur|bl)$/.test(stem)?stem+'e':stem;
    }
    return /s$/.test(word)&&word.length>3&&!/(ss|us|is|ous|ics)$/.test(word)?word.slice(0,-1):word;
  }
  function isAdjectiveOnly(word){
    // Adjective and verb flags come from the compact core rows, so content
    // scripts and the notebook agree; the morphology baseline pins this
    // equivalence to the detail-coded parts of speech.
    return Lexicon.isAdjectiveBase(word)&&!Lexicon.isVerbBase(word);
  }
  function lemma(value){
    const word=normalize(value);
    const known=get(Rules.lemmaOverrides,word)??Lexicon.lemma(word);
    if(known)return known;
    if(isAdjectiveOnly(word))return word;
    return inferLemma(word);
  }
  function matchingLemma(value){
    const word=normalize(value);
    const known=get(Rules.lemmaOverrides,word)??Lexicon.lemma(word)??Lexicon.regionalLemma(word);
    if(known)return known;
    if(isAdjectiveOnly(word))return word;
    return inferLemma(word);
  }
  function forms(value){
    const word=normalize(value),base=lemma(word);
    if(invariant.has(base))return new Set([base]);
    const override=get(Rules.formOverrides,word)??get(Rules.formOverrides,base);
    if(override)return new Set([word,...override]);
    const verified=Lexicon.forms(base);
    if(verified){verified.add(word);for(const form of get(Rules.extraForms,base)||[])verified.add(form);return verified;}
    const result=new Set([word,base]);
    if(closed.has(base))return result;
    result.add(/[^aeiou]y$/.test(base)?base.slice(0,-1)+'ies':/(s|sh|ch|x|z)$/.test(base)?base+'es':base+'s');
    result.add(/[^aeiou]y$/.test(base)?base.slice(0,-1)+'ied':/e$/.test(base)?base+'d':base+'ed');
    result.add(/ie$/.test(base)?base.slice(0,-2)+'ying':/[^e]e$/.test(base)?base.slice(0,-1)+'ing':base+'ing');
    return result;
  }
  function matchingForms(value){
    const word=normalize(value),base=matchingLemma(word),degree=Lexicon.degreeForms(word),regional=Lexicon.regionalForms(word,base);
    const result=!Lexicon.forms(base)&&(degree||regional.size)?new Set([...(degree||[]),...regional]):forms(value);
    if(degree)for(const form of degree)result.add(form);
    for(const form of regional)result.add(form);
    // One hop only: homographs must not transitively join unrelated paradigms.
    for(const word of [...result])for(const variant of Lexicon.spellingVariants(word))result.add(variant);
    return result;
  }
  const posCodes=value=>Lexicon.posCodes(normalize(value));
  const partsOfSpeech=value=>Lexicon.partsOfSpeech(normalize(value));
  const isVerbBase=value=>verbs.has(value)||Lexicon.isVerbBase(value);
  const isNounBase=value=>Lexicon.isNounBase(value);
  const isAdjectiveBase=value=>Lexicon.isAdjectiveBase(value);
  const isAdverbBase=value=>Lexicon.isAdverbBase(value);
  const isDeterminerBase=value=>Lexicon.isDeterminerBase(value);
  const isPrepositionBase=value=>Lexicon.isPrepositionBase(normalize(value));
  const isKnown=value=>Lexicon.isKnown(value);
  const generalitySize=value=>Lexicon.generalitySize(normalize(value));
  function wordDetails(value){
    const word=normalize(value);
    if(!/^[a-z]+(?:[ -][a-z]+)*$/.test(word))return {word,paradigms:[],variants:[],inferred:[]};
    const single=/^[a-z]+$/.test(word),paradigms=single?Lexicon.paradigms(word):[],variants=Lexicon.variants(word);
    return {word,paradigms,variants,inferred:paradigms.length||!single?[]:[...forms(word)].sort()};
  }
  return {lemma,forms,matchingLemma,matchingForms,posCodes,partsOfSpeech,generalitySize,wordDetails,isVerbBase,isNounBase,isAdjectiveBase,isAdverbBase,isDeterminerBase,isPrepositionBase,isKnown,closedWords:Object.freeze([...closed])};
});
