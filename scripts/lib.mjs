import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import MarkdownIt from 'markdown-it';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const STATUS = { 'source-marked': 'Отмечено в источнике', 'needs-review': 'Требует проверки', verified: 'Проверено автором' };
export const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
export const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const sha256 = async bytes => (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex');

export async function filesBelow(dir) {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist'].includes(entry.name)) continue;
    if (entry.isSymbolicLink()) throw new Error(`Символические ссылки не поддерживаются: ${dir}/${entry.name}`);
    const name = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await filesBelow(name));
    else files.push(name);
  }
  return files.sort();
}

export function plainText(tokens) {
  return tokens.map(token => {
    if (token.type === 'image') return token.content;
    if (token.children) return plainText(token.children);
    if (['text', 'code_inline', 'fence', 'code_block'].includes(token.type)) return token.content;
    if (['softbreak', 'hardbreak'].includes(token.type) || token.block) return '\n';
    return '';
  }).join('');
}

export function sectionTokens(tokens, name) {
  let start = -1;
  let end = tokens.length;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'heading_open' || tokens[i].tag !== 'h2') continue;
    if (start >= 0) { end = i; break; }
    if (tokens[i + 1]?.content === name) start = i + 3;
  }
  if (start < 0) throw new Error(`Нет раздела «${name}»`);
  return tokens.slice(start, end);
}

export function localPath(from, link) {
  let pathname;
  try { pathname = decodeURIComponent(link.split('#')[0]); } catch { throw new Error(`Некорректная ссылка: ${link}`); }
  const target = path.resolve(path.dirname(from), pathname);
  if (!target.startsWith(ROOT) || target === ROOT.slice(0, -1)) throw new Error(`Ссылка вне репозитория: ${link}`);
  return target;
}

function nested(tokens) {
  return tokens.flatMap(t => [t, ...nested(t.children ?? [])]);
}

export async function loadRecords() {
  const catalog = JSON.parse(await fs.readFile(path.join(ROOT, 'config/catalog.json'), 'utf8'));
  const slug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  if (Object.entries(catalog.topics).some(([id, title]) => !slug.test(id) || typeof title !== 'string' || !title.trim())) throw new Error('Некорректные направления в config/catalog.json');
  const testKeys = new Set();
  for (const test of catalog.tests) {
    const key = `${test.topic}/${test.id}`;
    if (!Object.hasOwn(catalog.topics, test.topic) || !slug.test(test.id) || typeof test.title !== 'string' || !test.title.trim() || testKeys.has(key)) throw new Error(`Некорректный или повторный тест: ${key}`);
    testKeys.add(key);
  }
  const records = [];
  const ids = new Set();
  for (const file of await filesBelow(path.join(ROOT, 'content'))) {
    if (!file.endsWith('.md') || path.basename(file) === 'README.md') continue;
    const { data, content } = matter(await fs.readFile(file, 'utf8'));
    const name = path.relative(ROOT, file);
    if (!/^(q|u)-\d{4,}$/.test(data.id) || ids.has(data.id)) throw new Error(`Некорректный или повторный id: ${name}`);
    ids.add(data.id);
    if (!['question', 'fragment'].includes(data.kind) || !['choices', 'cases', 'matching', 'sequence', 'image', 'fragment'].includes(data.format)) throw new Error(`Некорректный тип: ${name}`);
    if (!Object.hasOwn(STATUS, data.answer_status)) throw new Error(`Некорректный статус: ${name}`);
    if (!Array.isArray(data.aliases) || data.aliases.some(x => typeof x !== 'string')) throw new Error(`aliases должен быть списком строк: ${name}`);
    if (!(data.verified_at === null || (typeof data.verified_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.verified_at) && !Number.isNaN(Date.parse(data.verified_at))))) throw new Error(`Некорректная дата проверки: ${name}`);
    if (data.answer_status === 'verified' && !data.verified_at) throw new Error(`Для проверенного ответа нужна дата: ${name}`);
    if (typeof data.section !== 'string') throw new Error(`Не указан section: ${name}`);
    const test = catalog.tests.find(t => t.topic === data.topic && t.id === data.test);
    if (!test || !catalog.topics[data.topic]) throw new Error(`Неизвестное направление или тест: ${name}`);
    if (path.dirname(name) !== `content/${data.topic}/${data.test}` || path.basename(name) !== `${data.id}.md`) throw new Error(`Папка/имя не соответствуют метаданным: ${name}`);
    if (data.source !== null) {
      const source = data.source;
      if (!source || typeof source !== 'object') throw new Error(`Некорректный источник: ${name}`);
      if (source.type === 'screenshot') {
        if (typeof source.archive_path !== 'string' || !source.archive_path.trim() || source.archive_path.startsWith('/') || source.archive_path.includes('\\') || source.archive_path.split('/').includes('..') || typeof source.image !== 'string' || !source.image.startsWith('assets/') || !/\.png$/i.test(source.image)) throw new Error(`Некорректный источник-скриншот: ${name}`);
        await fs.access(localPath(path.join(ROOT, 'README.md'), source.image));
      } else if (source.type !== undefined && source.type !== 'excel') {
        throw new Error(`Неизвестный тип источника: ${name}`);
      } else if (typeof source.sheet !== 'string' || !Array.isArray(source.cells) || !source.cells.every(x => /^[A-Z]+\d+$/.test(x))) {
        throw new Error(`Некорректный источник Excel: ${name}`);
      }
    }
    if (data.source) {
      if (typeof data.source.file !== 'string' || !data.source.file.startsWith('sources/')) throw new Error(`Некорректный файл источника: ${name}`);
      await fs.access(localPath(path.join(ROOT, 'README.md'), data.source.file));
    }
    const tokens = markdown.parse(content, {});
    const h1s = tokens.filter(t => t.type === 'heading_open' && t.tag === 'h1');
    const titleIndex = tokens.findIndex(t => t.type === 'heading_open' && t.tag === 'h1');
    if (h1s.length !== 1 || !tokens[titleIndex + 1]?.content.trim()) throw new Error(`Нужен один заголовок вопроса: ${name}`);
    const title = plainText([tokens[titleIndex + 1]]).trim();
    const answers = sectionTokens(tokens, 'Ответ');
    if (!plainText(answers).trim()) throw new Error(`Пустой ответ: ${name}`);
    for (const token of nested(tokens)) {
      if (token.type !== 'image' && token.type !== 'link_open') continue;
      const url = token.attrGet(token.type === 'image' ? 'src' : 'href');
      if (token.type === 'link_open' && /^(https?:|mailto:|#)/i.test(url)) continue;
      if (/^[a-z][a-z\d+.-]*:/i.test(url) || url.startsWith('//')) throw new Error(`Разрешены только локальные изображения: ${name}`);
      const target = localPath(file, url);
      await fs.access(target);
      if (token.type === 'image') {
        const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(target).toLowerCase()];
        if (!type) throw new Error(`Неподдерживаемое изображение: ${url}`);
        token.attrSet('src', `data:${type};base64,${(await fs.readFile(target)).toString('base64')}`);
      }
    }
    // Local links to question Markdown are rewritten to stable page anchors later.
    records.push({ ...data, title, path: name, topicTitle: catalog.topics[data.topic], testTitle: test.title,
      answer: plainText(answers).trim(), text: plainText(tokens).trim(),
      answerHtml: markdown.renderer.render(answers, markdown.options, {}),
      html: markdown.renderer.render(tokens, markdown.options, {}), tokens });
  }
  const byPath = new Map(records.map(r => [r.path, r.id]));
  for (const record of records) {
    for (const token of nested(record.tokens)) {
      if (token.type !== 'link_open') continue;
      const href = token.attrGet('href');
      if (/^(https?:|mailto:|#)/i.test(href)) continue;
      const target = path.relative(ROOT, localPath(path.join(ROOT, record.path), href));
      if (byPath.has(target)) token.attrSet('href', `#${byPath.get(target)}`);
      else {
        // Do not leave unusable links in a portable HTML file. Keep the label as text.
        token.tag = 'span'; token.attrs = [];
        const all = nested(record.tokens); const index = all.indexOf(token);
        let depth = 1;
        for (let i = index + 1; i < all.length; i++) {
          if (all[i].type === 'link_open') depth++;
          if (all[i].type === 'link_close' && --depth === 0) { all[i].tag = 'span'; break; }
        }
      }
    }
    record.html = markdown.renderer.render(record.tokens, markdown.options, {});
    record.answerHtml = markdown.renderer.render(sectionTokens(record.tokens, 'Ответ'), markdown.options, {});
    delete record.tokens;
  }
  return { catalog, records };
}

export function publicRecord(r) {
  const { id, title, topic, topicTitle, test, testTitle, section, kind, answer_status, aliases, answer, text, answerHtml, html, path: sourcePath, verified_at } = r;
  return { id, title, topic, topicTitle, test, testTitle, section, kind, answer_status, aliases, answer, text, answerHtml, html, sourcePath, verified_at };
}
