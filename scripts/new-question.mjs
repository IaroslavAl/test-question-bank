import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadRecords } from './lib.mjs';

const [topic, test, ...words] = process.argv.slice(2);
const { catalog, records } = await loadRecords();
if (!topic || !test || !words.length || !catalog.tests.some(t => t.topic === topic && t.id === test)) {
  console.error('Использование: npm run new -- <направление> <тест> "Текст вопроса"\nНапример: npm run new -- information-security annual "Новый вопрос"');
  process.exitCode = 1;
} else {
  const next = Math.max(0, ...records.filter(r => r.id.startsWith('q-')).map(r => Number(r.id.slice(2)))) + 1;
  const id = `q-${String(next).padStart(4, '0')}`;
  const title = words.join(' ');
  const template = await fs.readFile(path.join(ROOT, 'templates/question.md'), 'utf8');
  const output = template.replace('"q-0000"', () => JSON.stringify(id)).replace('"TOPIC"', () => JSON.stringify(topic)).replace('"TEST"', () => JSON.stringify(test)).replace('# Текст вопроса', () => '# ' + title.replace(/([\\`*_{}\[\]()#+\-.!|<>])/g, '\\$1').replace(/\n/g, ' '));
  const file = path.join(ROOT, 'content', topic, test, `${id}.md`);
  await fs.writeFile(file, output, { flag: 'wx' });
  console.log(`Создано ${file}\nЗаполните ответ, затем выполните npm run build и npm run check.`);
}
