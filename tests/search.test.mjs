import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, prepare, search } from '../web/search.mjs';
import { loadRecords, markdown } from '../scripts/lib.mjs';

const { records } = await loadRecords();
const prepared = prepare(records);
test('полная формулировка находится первой, фрагмент и слова в другом порядке находятся', () => {
  const r = records.find(r => r.source?.sheet === 'Операционный риск. Базовый курс' && r.source.cells.includes('A2'));
  assert.equal(search(prepared, { query: r.title })[0].id, r.id);
  assert(search(prepared, { query: 'какой сумме фиксируются' }).some(x => x.id === r.id));
  assert(search(prepared, { query: 'МОШЕННИЧЕСТВА сумма' }).length === 0); // No invented stemming.
  assert(search(prepared, { query: 'МОШЕННИЧЕСТВА сумме' }).some(x => x.id === r.id));
});
test('регистр, пробелы, пунктуация и е/ё нормализуются', () => {
  assert.equal(normalize('  ЗАЁМЩИК,   СЧЁТ! '), 'заемщик счет');
  const a = search(prepared, { query: 'заёмщик' }).map(x => x.id);
  assert(a.length > 0);
  assert.deepEqual(a, search(prepared, { query: ' ЗАЕМЩИК ' }).map(x => x.id));
});
test('поиск по ответу, примечаниям и aliases; вопрос приоритетнее текста', () => {
  const data = prepare([
    { id: 'q-0001', title: 'Другая тема', aliases: [], text: 'Запасной ключ', topic: 'a', test: 'x' },
    { id: 'q-0002', title: 'Запасной ключ', aliases: ['дубликат'], text: 'Ответ', topic: 'a', test: 'x' },
  ]);
  assert.equal(search(data, { query: 'запасной ключ' })[0].id, 'q-0002');
  assert.equal(search(data, { query: 'дубликат' })[0].id, 'q-0002');
  assert(search(prepared, { query: 'Независимо от суммы' }).length > 0);
  assert(search(prepared, { query: 'Правильность структуры' }).length > 0);
});
test('фильтры направления, конкретного теста и проверки совместимы', () => {
  const annual = search(prepared, { topic: 'information-security', test: 'information-security/annual', review: true });
  assert(annual.length > 0);
  assert(annual.every(r => r.topic === 'information-security' && r.test === 'annual' && r.answer_status === 'needs-review'));
  assert.equal(search(prepared, { query: 'несуществующийзапрос123456' }).length, 0);
  assert.equal(search(prepared).length, records.length);
});
test('исходные повторные вопросы остаются раздельными', () => {
  const rows = search(prepared, { query: 'личную почту' }).filter(r => r.topic === 'information-security');
  assert(rows.some(r => r.test === 'basic'));
  assert(rows.some(r => r.test === 'annual'));
});
test('HTML и опасные ссылки не становятся исполняемым содержимым', () => {
  const html = markdown.render('<script>alert(1)</script>\n[ссылка](javascript:alert(1))\n<img src=x onerror=alert(1)>');
  assert(!html.includes('<script>'));
  assert(!html.includes('<img'));
  assert(!html.includes('href="javascript:'));
});
