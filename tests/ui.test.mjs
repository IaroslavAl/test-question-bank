import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import jsdom from 'jsdom';
import { ROOT } from '../scripts/lib.mjs';
const { JSDOM, VirtualConsole, requestInterceptor } = jsdom;

// This is an isolated DOM test, not browser/file:// verification. No real browser
// is launched. All resource loading is denied, including the synthetic .invalid origin.
function createDom(html, hash = '') {
  const errors = [];
  const requests = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(html, {
    url: `https://kb.invalid/${hash}`, runScripts: 'dangerously', virtualConsole,
    resources: { interceptors: [requestInterceptor(request => { requests.push(request.url); return new Response('', { status: 403 }); })] },
    beforeParse(window) { window.HTMLElement.prototype.scrollIntoView = function () {}; },
  });
  return { dom, window: dom.window, document: dom.window.document, errors, requests };
}

const html = await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
let importedImages = 0;
for (const file of (await fs.readdir(path.join(ROOT, 'migration'))).filter(f => f.endsWith('.json'))) {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'migration', file), 'utf8'));
  importedImages += manifest.images?.length ?? 0;
}
const waitInput = window => new Promise(resolve => window.setTimeout(resolve, 170));

test('DOM: поиск, фильтры, пустые результаты, сброс, раскрытие, изображения и копирование без сети', async () => {
  const { dom, window, document, errors, requests } = createDom(html);
  try {
    const data = JSON.parse(document.getElementById('records').textContent);
    assert.equal(document.querySelectorAll('.card').length, data.length);
    const query = document.getElementById('query');
    query.value = 'При какой сумме фиксируются';
    query.dispatchEvent(new window.Event('input'));
    await waitInput(window);
    assert.equal(document.querySelectorAll('.card').length, 1);
    assert(document.querySelector('.answer').textContent.includes('Независимо от суммы'));
    assert(document.querySelector('mark'));
    const details = document.querySelector('details');
    assert.equal(details.open, false);
    document.querySelector('summary').click();
    assert.equal(details.open, true);
    document.querySelector('.copy').click();
    assert(window.getSelection().toString().includes('Независимо от суммы'));
    query.value = 'zzzzнесуществующий123'; query.dispatchEvent(new window.Event('input'));
    await waitInput(window);
    assert.equal(document.getElementById('empty').hidden, false);
    document.getElementById('reset').click();
    assert.equal(document.querySelectorAll('.card').length, data.length);
    const topic = document.getElementById('topic'); topic.value = 'information-security'; topic.dispatchEvent(new window.Event('change'));
    const testSelect = document.getElementById('test'); testSelect.value = 'information-security/annual'; testSelect.dispatchEvent(new window.Event('change'));
    const review = document.getElementById('review'); review.checked = true; review.dispatchEvent(new window.Event('change'));
    const ids = [...document.querySelectorAll('.card')].map(c => c.id);
    assert(ids.length > 0);
    assert(ids.every(id => data.some(r => r.id === id && r.test === 'annual' && r.topic === 'information-security' && r.answer_status === 'needs-review')));
    document.getElementById('reset').click();
    const image = document.querySelector('.full img');
    assert(image.src.startsWith('data:image/png;base64,'));
    assert.equal(document.querySelectorAll('.full img').length, importedImages);
    assert.equal(requests.length, 0);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('DOM: прямая ссылка раскрывает вопрос и снимает мешающие фильтры', async () => {
  const { dom, window, document, errors, requests } = createDom(html, '#q-0001');
  try {
    assert.equal(document.querySelector('#q-0001 details').open, true);
    const topic = document.getElementById('topic'); topic.value = 'fire-safety'; topic.dispatchEvent(new window.Event('change'));
    assert.equal(document.getElementById('q-0001'), null);
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    assert.equal(document.getElementById('topic').value, '');
    assert.equal(document.querySelector('#q-0001 details').open, true);
    assert.deepEqual(errors, []); assert.equal(requests.length, 0);
  } finally { dom.window.close(); }
});

test('цикл обновления: создать, изменить, пересобрать; удалить только тестовую запись и восстановить сборку', async () => {
  const before = await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
  const original = JSON.parse(before.match(/<script id="records" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const id = `q-${String(Math.max(...original.filter(r => r.id.startsWith('q-')).map(r => Number(r.id.slice(2)))) + 1).padStart(4, '0')}`;
  const file = path.join(ROOT, 'content/information-security/annual', `${id}.md`);
  await assert.rejects(fs.access(file));
  let created = false;
  try {
    execFileSync(process.execPath, ['scripts/new-question.mjs', 'information-security', 'annual', 'Пробный вопрос пересборки'], { cwd: ROOT });
    created = true;
    let content = await fs.readFile(file, 'utf8');
    content = content.replace('Требует проверки. Заполните ответ и укажите, на чём он основан.', 'Первый пробный ответ.');
    await fs.writeFile(file, content);
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: ROOT });
    let page = await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
    assert(page.includes('Первый пробный ответ.'));
    assert((await fs.readFile(path.join(ROOT, 'content/information-security/annual/README.md'), 'utf8')).includes(id));
    content = content.replace('Первый пробный ответ.', 'Обновлённый пробный ответ.\n\n<script>window.pwned = true</script>');
    await fs.writeFile(file, content);
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: ROOT });
    page = await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
    const { dom, document, window, errors } = createDom(page, `#${id}`);
    try {
      assert(document.querySelector(`#${id} .answer`).textContent.includes('Обновлённый пробный ответ.'));
      assert.equal(window.pwned, undefined);
      assert.deepEqual(errors, []);
    } finally { dom.window.close(); }
  } finally {
    if (created) await fs.unlink(file);
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: ROOT });
  }
  assert.equal(await fs.readFile(path.join(ROOT, 'dist/index.html'), 'utf8'), before);
});
