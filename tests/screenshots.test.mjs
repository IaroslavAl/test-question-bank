import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, loadRecords } from '../scripts/lib.mjs';
import { prepare, search } from '../web/search.mjs';

const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration/screenshots-2026-10-26.json'), 'utf8'));
const { records } = await loadRecords();

test('35 PNG из архива сохранены без изменения, все источники привязаны к Markdown', () => {
  execFileSync('python3', [path.join(ROOT, 'scripts/audit-screenshots.py')], { stdio: 'pipe' });
  assert.equal(manifest.records.length, 35);
  for (const original of manifest.records) {
    const r = records.find(r => r.id === original.id);
    assert.equal(r.source.type, 'screenshot');
    assert.equal(r.source.file, manifest.source);
    assert.equal(r.source.image, original.image);
    assert.equal(r.source.archive_path, original.archive_path);
    assert(r.html.includes('data:image/png;base64,'));
  }
});

test('неверная попытка: красный выбранный вариант не становится правильным ответом', () => {
  const r = records.find(r => r.id === 'q-0247');
  const snapshot = manifest.records.find(r => r.id === 'q-0247');
  assert.equal(snapshot.source_result, 'incorrect');
  assert(snapshot.options.every(o => o.selected));
  assert.equal(snapshot.options.filter(o => o.mark === 'green').length, 3);
  assert(r.answer.includes('Блокировка доступа в личный кабинет'));
  assert(r.answer.includes('Выдача кредита клиенту'));
  assert(r.answer.includes('Генерация шаблона писем для клиентов'));
  assert(!r.answer.includes('Перевод внутренней инструкции на другие языки'));
  assert(r.text.includes('Неверно!'));
  assert(r.text.includes('Перевод внутренней инструкции на другие языки'));
});

test('обрезанный источник остаётся явно неполным, без выдуманной даты проверки', () => {
  const r = records.find(r => r.id === 'q-0252');
  const snapshot = manifest.records.find(entry => entry.id === r.id);
  assert.equal(snapshot.source_result, 'not-visible');
  assert.equal(snapshot.options.length, 7);
  if (r.answer_status !== 'verified') {
    assert.equal(r.answer_status, 'needs-review');
    assert(r.answer.includes('итог попытки не виден'));
    assert.equal(r.verified_at, null);
  }
});

test('новые направления, разделы курса и ответы участвуют в поиске', () => {
  const prepared = prepare(records);
  const imported = new Set(manifest.records.map(r => r.id));
  assert.equal(search(prepared, { topic: 'artificial-intelligence' }).filter(r => imported.has(r.id)).length, 14);
  assert.equal(search(prepared, { test: 'secure-development/course' }).filter(r => imported.has(r.id)).length, 21);
  assert(search(prepared, { query: 'галлюцинации' }).some(r => r.id === 'q-0238'));
  assert(search(prepared, { query: 'SAST', topic: 'secure-development' }).some(r => r.id === 'q-0257'));
  assert(search(prepared, { query: 'Semgrep' }).some(r => r.id === 'q-0258'));
  const course = records.filter(r => r.topic === 'secure-development');
  assert.deepEqual([...new Set(course.map(r => r.section))].sort(), ['AppSec Assessment', 'Bug bounty', 'CRQ', 'Архитектура и требования ИБ'].sort());
});
