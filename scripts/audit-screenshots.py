#!/usr/bin/env python3
"""Check immutable screenshot archives and their copied PNGs. No extraction or execution."""
import hashlib
import json
import unicodedata
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def local(name):
    path = (ROOT / name).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError(f'Path outside repository: {name}')
    return path


def decoded(name):
    try:
        name = name.encode('cp437').decode('utf8')
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass
    return unicodedata.normalize('NFC', name)


total = 0
for file in sorted((ROOT / 'migration').glob('*.json')):
    manifest = json.loads(file.read_text())
    if manifest.get('type') != 'screenshots':
        continue
    archive = local(manifest['source'])
    assert digest(archive.read_bytes()) == manifest['sha256'], f'Archive changed: {archive}'
    sums = (ROOT / 'sources/SHA256SUMS').read_text().splitlines()
    assert f'{manifest["sha256"]}  {archive.name}' in sums, 'Archive checksum not registered'
    with ZipFile(archive) as z:
        entries = {}
        for info in z.infolist():
            name = decoded(info.filename)
            if info.is_dir() or name.startswith('__MACOSX/') or not name.lower().endswith('.png'):
                continue
            assert not PurePosixPath(name).is_absolute() and '..' not in PurePosixPath(name).parts
            assert name not in entries, f'Duplicate archive path: {name}'
            entries[name] = info
        assert len(manifest['images']) == len(manifest['records']) == len(entries), 'Image count mismatch'
        assert {i['archive_path'] for i in manifest['images']} == set(entries), 'An archive image is missing'
        assert len({i['path'] for i in manifest['images']}) == len(entries), 'Duplicate image destination'
        assert len({r['id'] for r in manifest['records']}) == len(entries), 'Duplicate record ID'
        for image in manifest['images']:
            original = z.read(entries[image['archive_path']])
            assert original.startswith(b'\x89PNG\r\n\x1a\n'), 'Not a PNG'
            assert digest(original) == image['sha256'], 'Archive image checksum mismatch'
            assert local(image['path']).read_bytes() == original, 'Copied image differs from archive'
            record = next(r for r in manifest['records'] if r['id'] == image['record_id'])
            assert record['archive_path'] == image['archive_path'] and record['image'] == image['path']
            assert local(record['path']).is_file(), f'Missing Markdown: {record["id"]}'
            assert [o['number'] for o in record['options']] == list(range(1, len(record['options']) + 1))
    total += len(entries)
print(f'Сверены архивы и {total} PNG: все изображения учтены, байты и SHA-256 совпадают.')
