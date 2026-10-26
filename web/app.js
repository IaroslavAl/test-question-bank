const rawRecords = JSON.parse(document.getElementById('records').textContent);
const records = prepare(rawRecords);
const labels = { 'source-marked': 'Отмечено в источнике', 'needs-review': 'Требует проверки', verified: 'Проверено автором' };
const $ = id => document.getElementById(id);
const queryInput = $('query'), topicSelect = $('topic'), testSelect = $('test'), reviewInput = $('review');
const topics = new Map(records.map(r => [r.topic, r.topicTitle]));
const tests = new Map(records.map(r => [`${r.topic}/${r.test}`, { title: r.testTitle, topic: r.topic }]));
const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
for (const [value, title] of topics) topicSelect.add(new Option(title, value));
function updateTests() {
  const previous = testSelect.value;
  testSelect.replaceChildren(new Option('Все тесты', ''));
  for (const [value, test] of tests) if (!topicSelect.value || test.topic === topicSelect.value) testSelect.add(new Option(`${topics.get(test.topic)} · ${test.title}`, value));
  if ([...testSelect.options].some(o => o.value === previous)) testSelect.value = previous;
}
updateTests();
function selectTopic(value) {
  topicSelect.value = value;
  testSelect.value = '';
  updateTests();
  draw();
}
for (const [value, title] of [['', 'Все направления'], ...topics]) {
  const button = el('button', '', title);
  button.type = 'button'; button.dataset.topic = value;
  button.append(el('span', '', String(records.filter(r => !value || r.topic === value).length)));
  button.addEventListener('click', () => selectTopic(value));
  $('navigation').append(button);
}
function highlight(container) {
  const words = queryInput.value.trim().split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return;
  const pattern = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/gi, '[её]')).join('|');
  const regex = new RegExp(pattern, 'giu');
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = []; let node;
  while ((node = walker.nextNode())) if (!['SCRIPT', 'STYLE', 'MARK'].includes(node.parentElement.tagName)) nodes.push(node);
  for (const node of nodes) {
    const fragment = document.createDocumentFragment(); let previous = 0; let found = false;
    for (const match of node.textContent.matchAll(regex)) {
      found = true;
      fragment.append(document.createTextNode(node.textContent.slice(previous, match.index)), el('mark', '', match[0]));
      previous = match.index + match[0].length;
    }
    if (found) { fragment.append(document.createTextNode(node.textContent.slice(previous))); node.replaceWith(fragment); }
  }
}
function card(r) {
  const node = el('article', 'card'); node.id = r.id;
  const meta = el('div', 'card-meta');
  meta.append(el('span', '', r.topicTitle), el('span', '', '›'), el('span', '', r.testTitle));
  if (r.section) meta.append(el('span', '', `· ${r.section}`));
  meta.append(el('span', `badge ${r.answer_status === 'needs-review' ? 'review' : r.answer_status === 'verified' ? 'verified' : ''}`, labels[r.answer_status]));
  const title = el('h3', '', r.title);
  const answer = el('div', 'answer'); answer.innerHTML = r.answerHtml;
  const actions = el('div', 'card-actions');
  const link = el('a', '', `Ссылка · ${r.id}`); link.href = `#${r.id}`;
  const copy = el('button', 'copy', 'Копировать ответ'); copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(r.answer); copy.textContent = 'Скопировано';
    } catch {
      const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(answer); selection.removeAllRanges(); selection.addRange(range); copy.textContent = 'Ответ выделен — нажмите ⌘C / Ctrl+C';
    }
  });
  actions.append(link, copy);
  const details = el('details', 'details');
  details.append(el('summary', '', 'Вопрос целиком и все варианты'));
  const full = el('div', 'full'); full.innerHTML = r.html;
  const source = el('p', 'source-path', 'Markdown: '); source.append(el('code', '', r.sourcePath));
  if (r.verified_at) source.append(document.createTextNode(` · Проверено: ${r.verified_at}`));
  details.append(full, source);
  node.append(meta, title, answer, actions, details);
  highlight(title); highlight(answer); highlight(full);
  return node;
}
function draw() {
  const matches = search(records, { query: queryInput.value, topic: topicSelect.value, test: testSelect.value, review: reviewInput.checked });
  $('results').replaceChildren(...matches.map(card));
  $('empty').hidden = matches.length > 0;
  $('count').textContent = `${matches.length} из ${records.length}`;
  $('result-title').textContent = queryInput.value.trim() ? 'Результаты поиска' : topicSelect.value ? topics.get(topicSelect.value) : 'Все вопросы';
  for (const button of $('navigation').children) button.setAttribute('aria-current', String(button.dataset.topic === topicSelect.value));
}
let timer;
queryInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 100); });
topicSelect.addEventListener('change', () => { updateTests(); draw(); });
testSelect.addEventListener('change', draw);
reviewInput.addEventListener('change', draw);
$('reset').addEventListener('click', () => { clearTimeout(timer); queryInput.value = ''; topicSelect.value = ''; testSelect.value = ''; reviewInput.checked = false; updateTests(); draw(); queryInput.focus(); });
document.addEventListener('keydown', event => {
  if (event.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { event.preventDefault(); queryInput.focus(); }
  if (event.key === 'Escape' && document.activeElement === queryInput) { queryInput.value = ''; draw(); }
});
function openHash() {
  const id = location.hash.slice(1);
  if (!records.some(r => r.id === id)) return;
  if (!document.getElementById(id)) { queryInput.value = ''; topicSelect.value = ''; testSelect.value = ''; reviewInput.checked = false; updateTests(); draw(); }
  const node = document.getElementById(id);
  node.querySelector('details').open = true;
  node.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', openHash);
draw(); openHash();
