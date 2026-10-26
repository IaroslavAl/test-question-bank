export function normalize(value) {
  return String(value).normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function prepare(records) {
  return records.map(r => ({ ...r, searchTitle: normalize(r.title), searchAliases: normalize(r.aliases.join(' ')), searchBody: normalize(r.text) }));
}

export function search(records, { query = '', topic = '', test = '', review = false } = {}) {
  const phrase = normalize(query);
  const terms = phrase.split(' ').filter(Boolean);
  return records.flatMap(r => {
    if ((topic && r.topic !== topic) || (test && `${r.topic}/${r.test}` !== test) || (review && r.answer_status !== 'needs-review')) return [];
    let rank = 0;
    if (phrase) {
      if (r.searchTitle === phrase) rank = 0;
      else if (r.searchTitle.includes(phrase)) rank = 1;
      else if (terms.every(t => r.searchTitle.includes(t))) rank = 2;
      else if (terms.every(t => `${r.searchTitle} ${r.searchAliases}`.includes(t))) rank = 3;
      else if (terms.every(t => `${r.searchTitle} ${r.searchAliases} ${r.searchBody}`.includes(t))) rank = 4;
      else return [];
    }
    return [{ record: r, rank }];
  }).sort((a, b) => a.rank - b.rank || a.record.id.localeCompare(b.record.id)).map(x => x.record);
}
