import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadRecords, markdown, plainText, sha256, localPath, filesBelow, publicRecord } from './lib.mjs';

export async function auditImport() {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration/manifest.json'), 'utf8'));
  if (await sha256(await fs.readFile(path.join(ROOT, manifest.source))) !== manifest.sha256) throw new Error('Архив Excel изменён');
  const sums = await fs.readFile(path.join(ROOT, 'sources/SHA256SUMS'), 'utf8');
  if (sums !== `${manifest.sha256}  raiffeisen-tests.original.xlsx\n`) throw new Error('Не совпадает SHA256SUMS');
  const cache = new Map();
  const rendered = async file => {
    if (!cache.has(file)) {
      const content = await fs.readFile(path.join(ROOT, file), 'utf8');
      cache.set(file, plainText(markdown.parse(content.replace(/^---\n[\s\S]*?\n---\n/, ''), {})));
    }
    return cache.get(file);
  };
  const compact = value => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  let cells = 0;
  for (const sheet of manifest.sheets) {
    const seen = new Set();
    for (const cell of sheet.cells) {
      if (seen.has(cell.address) || !cell.destination?.path) throw new Error(`Потерянная/повторная ячейка: ${sheet.name}!${cell.address}`);
      seen.add(cell.address); cells++;
      const target = compact(await rendered(cell.destination.path));
      if (!target.includes(compact(cell.text))) throw new Error(`Текст ячейки не найден в Markdown: ${sheet.name}!${cell.address} → ${cell.destination.path}`);
    }
  }
  for (const image of manifest.images) {
    if (await sha256(await fs.readFile(path.join(ROOT, image.path))) !== image.sha256) throw new Error(`Изображение изменено: ${image.path}`);
    const record = manifest.records.find(r => r.images.includes(image.path));
    if (!record || !(await fs.readFile(path.join(ROOT, record.path), 'utf8')).includes(path.basename(image.path))) throw new Error(`Изображение не связано с вопросом: ${image.path}`);
  }
  for (const record of manifest.records) {
    const actual = manifest.sheets.find(s => s.name === record.sheet).cells.filter(c => c.destination.id === record.id).map(c => c.address);
    if (JSON.stringify(actual) !== JSON.stringify(record.cells)) throw new Error(`Не совпадают исходные ячейки: ${record.id}`);
  }
  return { manifest, cells };
}

export async function check() {
  const { records } = await loadRecords();
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration/manifest.json'), 'utf8'));
  for (const r of manifest.records) if (!records.some(a => a.id === r.id)) throw new Error(`Импортированная запись исчезла: ${r.id}. Сохраните её или явно обновите учёт переноса.`);
  // Check all local documentation links, including generated tables of contents.
  for (const file of (await filesBelow(ROOT)).filter(p => p.endsWith('.md') && !p.includes('/node_modules/') && !p.includes('/.git/'))) {
    const tokens = markdown.parse(await fs.readFile(file, 'utf8'), {});
    const visit = async tokens => {
      for (const token of tokens) {
        if (token.type === 'link_open' || token.type === 'image') {
          const href = token.attrGet(token.type === 'image' ? 'src' : 'href');
          if (!/^(https?:|mailto:|#)/i.test(href)) await fs.access(localPath(file, href));
        }
        if (token.children) await visit(token.children);
      }
    };
    await visit(tokens);
  }
  const html = await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
  const data = JSON.parse(html.match(/<script id="records" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  if (JSON.stringify(data) !== JSON.stringify(records.map(publicRecord))) throw new Error('Страница устарела. Выполните npm run build.');
  if (html.includes('/* DATA */') || html.includes('/* APP */') || /<(?:script|link)[^>]+(?:src|href)=["']https?:/i.test(html)) throw new Error('Незавершённая или сетевая сборка');
  console.log(`Проверены ${records.length} записей, метаданные, ссылки и актуальность страницы.`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  await check();
  if (process.argv.includes('--audit-import')) {
    const { manifest, cells } = await auditImport();
    console.log(`Первичный перенос: ${manifest.sheets.length} листов, ${cells} непустых ячеек и ${manifest.images.length} изображения — без потерь.`);
  }
}
