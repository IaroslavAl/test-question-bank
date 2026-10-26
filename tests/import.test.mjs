import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, loadRecords, sha256 } from '../scripts/lib.mjs';

test('архив и журнал переноса сохраняют исходную структуру и контрольные суммы', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration/manifest.json'), 'utf8'));
  const records = manifest.records;
  const cells = manifest.sheets.reduce((n, s) => n + s.cells.length, 0);
  assert.equal(manifest.sheets.length, 12);
  assert.equal(manifest.images.length, 3);
  assert.equal(await sha256(await fs.readFile(path.join(ROOT, manifest.source))), manifest.sha256);
  assert.equal(records.filter(r => r.id.startsWith('q-')).length, 235);
  assert.equal(records.filter(r => r.id.startsWith('u-')).length, 1);
  assert.equal(cells, 1167);
  const multi = records.find(r => r.sheet === 'Операционный риск. Базовый курс' && r.cells.includes('A26'));
  assert(multi.cells.includes('B30'));
  assert.equal(multi.format, 'cases');
  const images = records.filter(r => r.format === 'image');
  assert.equal(images.length, 3);
  for (const image of manifest.images) assert.equal(await sha256(await fs.readFile(path.join(ROOT, image.path))), image.sha256);
  const ambiguous = records.find(r => r.sheet === 'Кодексу корпоративного поведени' && r.cells.includes('A7'));
  assert.equal(ambiguous.answer_status, 'needs-review');
});

test('повторный импорт завершается до записи и оставляет Markdown нетронутым', async () => {
  const file = path.join(ROOT, 'content/operational-risk/basic/q-0001.md');
  const before = await fs.readFile(file, 'utf8');
  assert.throws(() => execFileSync('python3', [path.join(ROOT, 'scripts/import-xlsx.py'), path.join(ROOT, 'sources/raiffeisen-tests.original.xlsx')], { stdio: 'pipe' }));
  assert.equal(await fs.readFile(file, 'utf8'), before);
});
