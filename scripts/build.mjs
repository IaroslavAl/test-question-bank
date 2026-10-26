import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, STATUS, loadRecords, publicRecord } from './lib.mjs';

const { catalog, records } = await loadRecords();
const mdLabel = text => text.replace(/([\\\[\]])/g, '\\$1').replace(/\n/g, ' ');
const write = async (file, content) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content.trimEnd() + '\n'); };
const groups = new Map();
for (const test of catalog.tests) {
  const group = records.filter(r => r.topic === test.topic && r.test === test.id);
  groups.set(`${test.topic}/${test.id}`, group);
  const lines = [`# ${mdLabel(test.title)}`, '', '[Все направления](../../../CATALOG.md) · [Направление](../README.md)', '', '<!-- Оглавление создаётся npm run build; редактируйте файлы вопросов. -->', ''];
  let section = null;
  for (const r of group) {
    if (r.section !== section && r.section) lines.push(`## ${mdLabel(r.section)}`, '');
    section = r.section;
    lines.push(`- [${mdLabel(r.title)}](${r.id}.md) — ${STATUS[r.answer_status]}`);
  }
  // Preserve section header cells even if a section has no remaining questions.
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration/manifest.json'), 'utf8'));
  for (const s of manifest.sheets.find(s => s.name === test.source_sheet)?.sections ?? []) {
    if (!group.some(r => r.section === s.title)) lines.push('', `## ${mdLabel(s.title)}`, '', 'Пока нет вопросов.');
  }
  await write(path.join(ROOT, 'content', test.topic, test.id, 'README.md'), lines.join('\n') + '\n');
}
const index = ['# Оглавление базы знаний', '', '[Как пользоваться и обновлять](README.md)', '', 'Ответы перенесены из Excel и скриншотов. «Отмечено в источнике» не означает проверку актуальности.', ''];
for (const [topic, title] of Object.entries(catalog.topics)) {
  const lines = [`# ${title}`, '', '[Все направления](../../CATALOG.md)', ''];
  index.push(`## [${title}](content/${topic}/README.md)`, '');
  for (const test of catalog.tests.filter(t => t.topic === topic)) {
    const group = groups.get(`${topic}/${test.id}`);
    const review = group.filter(r => r.answer_status === 'needs-review').length;
    lines.push(`- [${mdLabel(test.title)}](${test.id}/README.md) — записей: ${group.length}; требуют проверки: ${review}`);
    index.push(`- [${mdLabel(test.title)}](content/${topic}/${test.id}/README.md) — ${group.length}`);
  }
  index.push('');
  await write(path.join(ROOT, 'content', topic, 'README.md'), lines.join('\n') + '\n');
}
await write(path.join(ROOT, 'CATALOG.md'), index.join('\n') + '\n');
const [template, css, app, search] = await Promise.all(['index.html', 'style.css', 'app.js', 'search.mjs'].map(n => fs.readFile(path.join(ROOT, 'web', n), 'utf8')));
const data = JSON.stringify(records.map(publicRecord)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const html = template.replace('/* STYLES */', () => css).replace('/* SEARCH */', () => search.replace(/^export /gm, '')).replace('/* APP */', () => app).replace('/* DATA */', () => data);
await write(path.join(ROOT, 'dist/index.html'), html);
console.log(`Собрано ${records.length} записей. Откройте ${path.join(ROOT, 'dist/index.html')}`);
