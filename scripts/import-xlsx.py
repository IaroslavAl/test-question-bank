#!/usr/bin/env python3
"""One-time, loss-accounted OOXML import. Never overwrites a destination.

Python standard library only. Workbook content is data, never code.
"""
import argparse
import hashlib
import json
import posixpath
import re
import shutil
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
NS = {
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'x': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
}
GREEN, RED, YELLOW = 'FFD9EAD3', 'FFF4CCCC', 'FFFFF2CC'
LAYOUT = [
    ('operational-risk', 'Операционный риск', 'basic'),
    ('electrical-safety', 'Электробезопасность', 'final'),
    ('corporate-conduct', 'Корпоративное поведение', 'basic'),
    ('personal-data', 'Персональные данные', 'basic'),
    ('data-management', 'Управление данными', 'basic'),
    ('compliance', 'Комплаенс', 'basic'),
    ('compliance', 'Комплаенс', 'annual'),
    ('business-continuity', 'Непрерывность бизнеса', 'basic'),
    ('physical-security', 'Безопасность в Банке', 'basic'),
    ('fire-safety', 'Пожарная безопасность', 'basic'),
    ('information-security', 'Информационная безопасность', 'basic'),
    ('information-security', 'Информационная безопасность', 'annual'),
]
MATCHING = {(1, 24), (4, 4), (6, 5), (6, 8)}
SEQUENCES = {(2, 20), (2, 24), (6, 13), (8, 2), (8, 5), (10, 26)}
CASES = {(1, 26), (7, 9), (7, 15), (8, 6)}
NOTES = {
    4: 'Название листа относится к персональным данным, но его вопросы посвящены управлению данными. Название и принадлежность сохранены как в источнике.',
}


def dump(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def md(value):
    # Backslash escapes keep original text visible, including Markdown-like input.
    text = re.sub(r'([\\`*_{}\[\]()#+\-.!|<>])', r'\\\1', str(value)).replace('\r\n', '\n').replace('\r', '\n')
    return '\n'.join(line.rstrip() for line in text.split('\n'))


def para(value):
    return md(value).replace('\n', '\\\n')


def inline(value):
    return md(value).replace('\n', ' ').strip()


def mark(cell):
    return {GREEN: 'Отмечено верным', RED: 'Отмечено неверным', YELLOW: 'Жёлтая заливка — требует проверки'}.get(cell['fill'], 'Без однозначной отметки — требует проверки')


def item(cell):
    text = md(cell['text']).replace('\n', '\n  ')
    return f"- **{cell['address']}**: {text}\n"


def rels(z, owner):
    relpath = posixpath.join(posixpath.dirname(owner), '_rels', posixpath.basename(owner) + '.rels')
    if relpath not in z.namelist():
        return {}
    return {r.get('Id'): posixpath.normpath(posixpath.join(posixpath.dirname(owner), r.get('Target'))).lstrip('/')
            for r in ET.fromstring(z.read(relpath)) if r.get('TargetMode') != 'External'}


def save_new(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as f:
        f.write(text)


def make_record(sheet, group, number, topic, test):
    row = group['start']
    cells = group['cells']
    question = next((c for c in cells if c['address'] == f'A{row}'), None)
    generated = question is None
    title = question['text'] if question else f"[Служебный заголовок] Задание по изображению, {sheet['name']}, строка {row}"
    fmt = 'image' if generated else 'choices'
    if (sheet['number'], row) in MATCHING:
        fmt = 'matching'
    if (sheet['number'], row) in SEQUENCES:
        fmt = 'sequence'
    if (sheet['number'], row) in CASES:
        fmt = 'cases'
    answers = [c for c in cells if c is not question]
    contexts = [c for c in answers if fmt == 'cases' and re.fullmatch(r'B\d+', c['address'])]
    options = [c for c in answers if c not in contexts]
    correct = [c for c in options if c['fill'] == GREEN]
    unclear = [c for c in options if c['fill'] not in (GREEN, RED)]
    status = 'needs-review' if not correct or unclear or fmt in ('sequence', 'matching') else 'source-marked'
    qid = f'q-{number:04}'
    path = f'content/{topic}/{test}/{qid}.md'
    metadata = {
        'id': qid, 'kind': 'question', 'topic': topic, 'test': test,
        'format': fmt, 'answer_status': status, 'section': group.get('section', ''),
        'aliases': [], 'verified_at': None,
        'source': {'file': 'sources/raiffeisen-tests.original.xlsx', 'sheet': sheet['name'],
                   'cells': [c['address'] for c in cells]},
    }
    if generated:
        metadata['generated_title'] = True
    # JSON values are valid YAML; no YAML library is needed by the importer.
    front = '\n'.join(f'{key}: {json.dumps(value, ensure_ascii=False)}' for key, value in metadata.items())
    body = f'---\n{front}\n---\n\n# {inline(title)}\n\n'
    for picture in group['images']:
        target = posixpath.relpath(picture['path'], posixpath.dirname(path))
        body += f"![Изображение из источника, строка {row}]({target})\n\n"
    body += '## Ответ\n\n'
    if status == 'needs-review':
        body += '**Требует проверки.** '
        body += 'Ниже сохранены отметки источника; полный правильный ответ не подтверждён.\n\n'
    if fmt == 'cases':
        for ctx in contexts:
            ctxrow = re.search(r'\d+', ctx['address']).group()
            body += f"### {inline(ctx['text'])}\n\n"
            selected = [c for c in correct if re.search(r'\d+', c['address']).group() == ctxrow]
            body += ''.join(item(c) for c in selected) or 'Верный вариант не отмечен.\n'
            body += '\n'
    elif fmt in ('matching', 'sequence'):
        body += 'Правильность соответствий или порядка действий требует проверки. См. исходную структуру ниже.\n\n'
    elif correct:
        body += 'В источнике отмечено верным:\n\n' + ''.join(item(c) for c in correct) + '\n'
    else:
        body += 'Верный вариант не отмечен однозначно.\n\n'

    if fmt == 'matching':
        body += '## Сопоставление — исходная структура\n\n'
        body += 'Сохранены позиции и записи Excel. Знак `=>`, если есть, взят из источника.\n\n'
        body += '| Ячейка | Исходная запись | Пометка источника |\n| --- | --- | --- |\n'
        for c in options:
            body += f"| {c['address']} | {md(c['text']).replace(chr(10), ' ')} | {mark(c)} |\n"
        body += '\n'
    elif fmt == 'sequence':
        body += '## Последовательность — исходная запись\n\n'
        body += 'Нумерация списка отражает порядок столбцов Excel, а не подтверждённый порядок действий. Явные номера внутри текста сохранены.\n\n'
        for i, c in enumerate(options, 1):
            text = md(c['text']).replace('\n', '\n   ')
            body += f"{i}. **{c['address']} · {mark(c)}**: {text}\n"
        body += '\n'
    else:
        others = [c for c in options if c not in correct]
        body += '## Остальные варианты\n\n'
        if not others:
            body += 'Других вариантов в источнике нет.\n\n'
        for c in others:
            body += f"### {c['address']} · {mark(c)}\n\n{para(c['text'])}\n\n"

    body += '## Примечания\n\n'
    body += '- Зелёный означает «отмечено верным в Excel». Актуальность ответа отдельно не проверялась.\n'
    if unclear:
        body += '- Есть жёлтые или невыделенные варианты. Они не признаны правильными автоматически.\n'
    if fmt in ('matching', 'sequence'):
        body += '- Правильность структуры не выведена из расположения ячеек.\n'
    if generated:
        body += '- Текст вопроса отсутствует; заголовок служебный, изображение сохранено без изменений.\n'
    if sheet['number'] == 2 and row == 2:
        body += '- Ответы ссылаются на помещения 1, 2 и 3, но соответствующей иллюстрации в книге нет. Контекст требует проверки.\n'
        metadata['answer_status'] = 'needs-review'
        body = body.replace('answer_status: "source-marked"', 'answer_status: "needs-review"')
        body = body.replace('## Ответ\n\n', '## Ответ\n\n**Требует проверки:** в книге нет иллюстрации помещений.\n\n')
        status = 'needs-review'
    if sheet['number'] in NOTES:
        body += f'- {NOTES[sheet["number"]]}\n'
    body += f"\nИсточник: `{sheet['name']}`, ячейки {', '.join(c['address'] for c in cells)}.\n"
    return {'id': qid, 'path': path, 'sheet': sheet['name'], 'format': fmt, 'answer_status': status,
            'cells': [c['address'] for c in cells], 'images': [p['path'] for p in group['images']]}, body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    args = parser.parse_args()
    # An existing import, even a partial one, must never be reset or overwritten.
    for folder in ('content', 'assets', 'sources', 'migration', 'config'):
        if (ROOT / folder).exists():
            parser.error(f'{folder}/ already exists. Import into a fresh checkout; merge changes manually.')
    manifest = {'version': 1, 'source': 'sources/raiffeisen-tests.original.xlsx',
                'sha256': hashlib.sha256(args.source.read_bytes()).hexdigest(),
                'sheets': [], 'records': [], 'images': []}
    catalog = {'topics': {}, 'tests': []}
    outputs = {}
    sequence = 0
    with ZipFile(args.source) as z:
        shared = []
        if 'xl/sharedStrings.xml' in z.namelist():
            shared = [''.join(t.text or '' for t in si.findall('.//m:t', NS))
                      for si in ET.fromstring(z.read('xl/sharedStrings.xml'))]
        styles_root = ET.fromstring(z.read('xl/styles.xml'))
        fills = styles_root.find('m:fills', NS)
        styles = []
        for xf in styles_root.find('m:cellXfs', NS):
            fg = fills[int(xf.get('fillId', 0))].find('m:patternFill/m:fgColor', NS)
            styles.append(fg.get('rgb') if fg is not None else None)
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        relationships = rels(z, 'xl/workbook.xml')
        sheets = wb.find('m:sheets', NS)
        if len(sheets) != len(LAYOUT):
            parser.error('Unexpected workbook structure: review the import mapping before importing.')
        for sno, s in enumerate(sheets, 1):
            topic, label, test = LAYOUT[sno - 1]
            catalog['topics'][topic] = label
            catalog['tests'].append({'topic': topic, 'id': test, 'title': s.get('name'), 'source_sheet': s.get('name')})
            owner = relationships[s.get(f'{{{NS["r"]}}}id')]
            xml = ET.fromstring(z.read(owner))
            sheet = {'number': sno, 'name': s.get('name'), 'cells': [], 'merges': [], 'sections': []}
            rows = {}
            for row in xml.findall('m:sheetData/m:row', NS):
                for c in row.findall('m:c', NS):
                    value = c.find('m:v', NS)
                    raw = value.text if value is not None else ''
                    text = raw
                    if c.get('t') == 's':
                        text = shared[int(raw)]
                    elif c.get('t') == 'inlineStr':
                        text = ''.join(t.text or '' for t in c.findall('.//m:t', NS))
                    elif text and c.get('t') not in ('str', 'e', 'b') and re.fullmatch(r'-?\d+\.0+', text):
                        text = text.split('.')[0]  # Excel General displays integer-valued numbers without .0.
                    if not text:
                        continue
                    address = c.get('r')
                    cell = {'address': address, 'text': text, 'raw': raw, 'type': c.get('t', 'n'),
                            'style': int(c.get('s', 0)), 'fill': styles[int(c.get('s', 0))],
                            'destination': None}
                    sheet['cells'].append(cell)
                    rows.setdefault(int(row.get('r')), []).append(cell)
            for merged in xml.findall('m:mergeCells/m:mergeCell', NS):
                sheet['merges'].append(merged.get('ref'))
            images_by_row = {}
            sheetrels = rels(z, owner)
            drawing = xml.find('m:drawing', NS)
            if drawing is not None:
                drawpath = sheetrels[drawing.get(f'{{{NS["r"]}}}id')]
                drawrels = rels(z, drawpath)
                for anchor in ET.fromstring(z.read(drawpath)):
                    blip = anchor.find('.//a:blip', NS)
                    if blip is None:
                        continue
                    imagepath = drawrels[blip.get(f'{{{NS["r"]}}}embed')]
                    row = int(anchor.find('x:from/x:row', NS).text) + 1
                    dest = 'assets/source/' + posixpath.basename(imagepath)
                    picture = {'path': dest, 'sheet': sheet['name'], 'row': row,
                               'sha256': hashlib.sha256(z.read(imagepath)).hexdigest()}
                    manifest['images'].append(picture)
                    images_by_row.setdefault(row, []).append(picture)
                    outputs[dest] = z.read(imagepath)
            groups = []
            section = ''
            for rowno in sorted(set(rows) | set(images_by_row)):
                cells = rows.get(rowno, [])
                if rowno == 1:
                    for c in cells:
                        c['destination'] = {'kind': 'header', 'path': 'migration/README.md'}
                    continue
                a = next((c for c in cells if c['address'] == f'A{rowno}'), None)
                if a and len(cells) == 1 and sno == 12:
                    section = a['text']
                    sheet['sections'].append({'title': section, 'cell': a['address'], 'path': f'content/{topic}/{test}/README.md'})
                    a['destination'] = {'kind': 'section', 'path': f'content/{topic}/{test}/README.md'}
                    continue
                covering = next((g for g in groups if g['start'] <= rowno <= g['end']), None)
                if covering:
                    covering['cells'].extend(cells)
                    covering['images'].extend(images_by_row.get(rowno, []))
                    continue
                if a or rowno in images_by_row:
                    end = rowno
                    for merged in sheet['merges']:
                        start, finish = merged.split(':')
                        if start == f'A{rowno}':
                            end = max(end, int(re.search(r'\d+', finish).group()))
                    groups.append({'start': rowno, 'end': end, 'cells': cells[:],
                                   'images': images_by_row.get(rowno, [])[:], 'section': section})
                else:
                    # Unattached cells remain searchable but never become a guessed question.
                    for c in cells:
                        uid = f'u-{sum(r["id"].startswith("u-") for r in manifest["records"]) + 1:04}'
                        path = f'content/unresolved/fragments/{uid}.md'
                        meta = {'id': uid, 'kind': 'fragment', 'topic': 'unresolved', 'test': 'fragments',
                                'format': 'fragment', 'answer_status': 'needs-review', 'section': '',
                                'aliases': [], 'verified_at': None,
                                'source': {'file': manifest['source'], 'sheet': sheet['name'], 'cells': [c['address']]}}
                        front = '\n'.join(f'{k}: {json.dumps(v, ensure_ascii=False)}' for k, v in meta.items())
                        outputs[path] = f'---\n{front}\n---\n\n# [Неразобранный фрагмент] {inline(c["text"])}\n\n## Ответ\n\nТребует проверки. Связь с вопросом не установлена.\n\n## Исходный фрагмент\n\n{para(c["text"])}\n\nПометка: {mark(c)}. Лист «{sheet["name"]}», ячейка {c["address"]}.\n'
                        c['destination'] = {'kind': 'fragment', 'id': uid, 'path': path}
                        manifest['records'].append({'id': uid, 'path': path, 'sheet': sheet['name'], 'format': 'fragment', 'answer_status': 'needs-review', 'cells': [c['address']], 'images': []})
            for group in groups:
                sequence += 1
                record, body = make_record(sheet, group, sequence, topic, test)
                outputs[record['path']] = body
                manifest['records'].append(record)
                for c in group['cells']:
                    c['destination'] = {'kind': 'question', 'id': record['id'], 'path': record['path']}
            assert all(c['destination'] for c in sheet['cells']), sheet['name']
            manifest['sheets'].append(sheet)
        archived_media = {x for x in z.namelist() if x.startswith('xl/media/')}
        assert len(archived_media) == len(manifest['images']) == 3, 'Unexpected media count'
    if any(r['id'].startswith('u-') for r in manifest['records']):
        catalog['topics']['unresolved'] = 'Неразобранное'
        catalog['tests'].append({'topic': 'unresolved', 'id': 'fragments', 'title': 'Фрагменты без установленного вопроса'})
    for dest, value in outputs.items():
        path = ROOT / dest
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(value, bytes):
            with path.open('xb') as f:
                f.write(value)
        else:
            save_new(path, value)
    (ROOT / 'sources').mkdir()
    shutil.copyfile(args.source, ROOT / manifest['source'])
    save_new(ROOT / 'sources/SHA256SUMS', manifest['sha256'] + '  raiffeisen-tests.original.xlsx\n')
    save_new(ROOT / 'config/catalog.json', dump(catalog))
    save_new(ROOT / 'migration/manifest.json', dump(manifest))
    report = ['# Отчёт первичного переноса', '',
              'Архив: [исходная книга](../sources/raiffeisen-tests.original.xlsx). '
              'Полный учёт: [манифест](manifest.json).', '',
              f'Перенесены {sequence} вопросов, {len(manifest["records"]) - sequence} неразобранный фрагмент и 3 изображения. '
              f'Учтены все {sum(len(s["cells"]) for s in manifest["sheets"])} непустых ячеек на 12 листах.', '',
              f'SHA-256 книги: `{manifest["sha256"]}`.', '',
              '## Листы и записи', '',
              '| Исходный лист | Непустых ячеек | Вопросов | Требуют проверки |',
              '| --- | ---: | ---: | ---: |']
    for sheet in manifest['sheets']:
        rr = [r for r in manifest['records'] if r['sheet'] == sheet['name'] and not r['id'].startswith('u-')]
        report.append(f'| {sheet["name"]} | {len(sheet["cells"])} | {len(rr)} | {sum(r["answer_status"] == "needs-review" for r in rr)} |')
    report += ['', '## Что сохранено', '',
               '- Заголовки таблиц «Вопросы» и «Варианты ответов» учтены как служебные ячейки; это не вопросы теста.',
               '- Все шесть подразделов ежегодного теста по ИБ перенесены в метаданные и оглавление.',
               '- Объединённые задания, подзадачи, сопоставления и последовательности сохранены целиком. Все исходные тексты и заливки перечислены в манифесте.',
               '- Три изображения связаны с заданиями на листе «Пожарная безопасность», строки 3, 14 и 28. Текста вопроса нет, поэтому заголовки явно служебные.',
               '- Числа отображены без технического суффикса .0, если это целые значения. В манифесте сохранено и исходное значение OOXML.',
               '- Зелёные варианты отмечены верными только по источнику, красные — неверными. Жёлтые и невыделенные не объявлены правильными.',
               '- Отсутствующая иллюстрация к вопросу про помещения на листе электробезопасности отмечена как неполный контекст.',
               '- На листе «Обработка и защита персональных» содержатся вопросы по управлению данными. Исходное название сохранено, добавлено примечание.',
               '- Фрагмент G17 на листе «Кодексу корпоративного поведени» сохранён отдельно; связь с вопросом не угадана.',
               '- В вопросе A7 того же листа все варианты красные. Правильный ответ не установлен.',
               '- Опечатки, внутренние ссылки и адреса в тексте сохранены. Инструкции из книги не исполнялись. Актуальность ответов не проверялась.', '',
               '## Записи для проверки', '']
    for r in manifest['records']:
        if r['answer_status'] == 'needs-review':
            report.append(f'- [{r["id"]}](../{r["path"]}) — {r["sheet"]}, {", ".join(r["cells"])}')
    report += ['', '## Проверка полноты', '',
               'Команда `node scripts/check.mjs --audit-import` сверяет каждый исходный текст с указанным Markdown-файлом, контрольные суммы архива и изображений, а также состав ячеек каждой записи. После содержательного редактирования Markdown первичная сверка может закономерно перестать проходить. Журнал переноса остаётся историческим снимком.', '']
    save_new(ROOT / 'migration/README.md', '\n'.join(report))
    print(f"Imported {sequence} questions, {len(manifest['records']) - sequence} fragments, {len(manifest['images'])} images.")


if __name__ == '__main__':
    main()
