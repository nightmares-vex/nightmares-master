export function ruleKey(text) {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('it');
}

export function searchRules(rules,query,category='') {
    const words=ruleKey(query.trim()).split(/\s+/).filter(Boolean);
    return rules.filter(rule=>(!category||rule.category===category)&&words.every(word=>
        ruleKey([rule.title,rule.keywords,rule.answer,rule.category].join(' ')).includes(word)));
}
