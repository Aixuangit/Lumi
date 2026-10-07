"""Read-only import of a content-library project into a publish draft."""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

from fastapi import HTTPException

TEXT = {'.md', '.txt'}
IMAGES = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'}
VIDEOS = {'.mp4', '.mov', '.webm', '.m4v'}
SECTION = re.compile(r'^(?:小红书|抖音|快手|视频号|知乎|B站|公众号)?(?:发布)?(?:文案|正文|笔记正文)(?:[（(].*[）)])?$')


def natural_key(value: str):
    return [int(part) if part.isdigit() else part.casefold() for part in re.split(r'(\d+)', value)]


def safe_path(root: Path, rel: str, *, directory=False) -> Path:
    path = (root / rel).resolve()
    if root.resolve() not in path.parents:
        raise HTTPException(403, '内容路径必须位于内容库内')
    if not (path.is_dir() if directory else path.is_file()):
        raise HTTPException(404, '内容文件或项目不存在，请刷新内容库')
    return path


def plain_markdown(text: str) -> str:
    text = re.sub(r'!\[[^\]]*\]\([^\n]*?\)', '', text)
    text = re.sub(r'^\s*\[[^\]]+\]:\s*\S+.*$', '', text, flags=re.M)
    text = re.sub(r'\[([^\]]+)\]\([^\n]*?\)', r'\1', text)
    text = re.sub(r'^\s*#{1,6}\s+', '', text, flags=re.M)
    text = re.sub(r'^\s*>\s?', '', text, flags=re.M)
    text = re.sub(r'^\s*(?:[-*_]\s*){3,}$', '', text, flags=re.M)
    text = re.sub(r'^\s*```[^\n]*\n?|^\s*```\s*$', '', text, flags=re.M)
    text = re.sub(r'(\*\*|__)(.*?)\1', r'\2', text)
    text = re.sub(r'(?<!\w)(\*|_)([^\n]+?)\1(?!\w)', r'\2', text)
    text = re.sub(r'`([^`\n]+)`', r'\1', text)
    text = re.sub(r'<[^>]+>', '', text)
    return re.sub(r'\n[ \t]*\n(?:[ \t]*\n)+', '\n\n', html.unescape(text)).strip()


def extract_document(text: str, markdown: bool = True) -> tuple[str, str, str]:
    if not markdown:
        return '', text.strip(), ''
    lines = text.splitlines()
    title = next((m.group(1).strip() for line in lines if (m := re.match(r'^#\s+(.+)', line)) and not SECTION.fullmatch(m.group(1).strip())), '')
    start, end, section = 0, len(lines), ''
    for i, line in enumerate(lines):
        match = re.match(r'^(#{1,6})\s+(.+?)\s*#*$', line)
        if match and SECTION.fullmatch(match.group(2).strip()):
            start, level, section = i + 1, len(match.group(1)), match.group(2).strip()
            end = next((j for j in range(start, len(lines)) if (m := re.match(r'^(#{1,6})\s+', lines[j])) and len(m.group(1)) <= level), len(lines))
            break
    if not section:
        # Remove only the initial document heading; retain substantive subheadings.
        first = next((i for i, line in enumerate(lines) if line.strip()), None)
        if first is not None and re.match(r'^#\s+', lines[first]):
            start = first + 1
    return plain_markdown(title), plain_markdown('\n'.join(lines[start:end])), section


def import_preview(root: Path, project: str, document: str = '', media_group: str = '') -> dict:
    root = root.resolve()
    folder = safe_path(root, project, directory=True)
    canonical = folder.relative_to(root).as_posix()
    manifest = folder / '.lumi.json'
    meta = {}
    if manifest.exists():
        manifest = safe_path(root, manifest.relative_to(root).as_posix())
        try:
            parsed = json.loads(manifest.read_text(encoding='utf-8'))
            meta = parsed if isinstance(parsed, dict) else {}
        except (ValueError, UnicodeError):
            pass
    declared = meta.get('deliverables', [])
    declared = declared if isinstance(declared, list) else []
    declared_paths = []
    for name in declared:
        if not isinstance(name, str):
            continue
        path = (folder / name).resolve()
        if folder not in path.parents:
            raise HTTPException(403, '成品清单中包含项目之外的路径')
        if path.is_file():
            declared_paths.append(path)
    documents = list(dict.fromkeys([p for p in declared_paths if p.suffix.lower() in TEXT] +
                                  [safe_path(root, p.relative_to(root).as_posix()) for p in folder.iterdir() if p.is_file() and p.suffix.lower() in TEXT]))
    if any(folder not in p.parents for p in documents):
        raise HTTPException(403, '文案必须属于当前项目')
    documents.sort(key=lambda p: (0 if p in declared_paths else 1, 0 if re.search('文案|正文|发布', p.name) else 1, natural_key(p.name)))
    options = [{'path': p.relative_to(root).as_posix(), 'name': p.name} for p in documents]
    if document and document not in {o['path'] for o in options}:
        raise HTTPException(400, '所选文案不属于此项目，或文件已删除')
    selected = next((p for p in documents if p.relative_to(root).as_posix() == document), documents[0] if documents else None)
    title = meta.get('title') if isinstance(meta.get('title'), str) else ''
    body, section = '', ''
    warnings = []
    if selected:
        if selected.stat().st_size > 2 * 1024 * 1024:
            raise HTTPException(400, '文案文件超过 2 MB，请选择发布正文文件')
        try:
            doc_title, body, section = extract_document(selected.read_text(encoding='utf-8-sig'), selected.suffix.lower() == '.md')
            title = title or doc_title
        except UnicodeError as exc:
            raise HTTPException(400, '文案需使用 UTF-8 编码，请转换后重试') from exc
        if not section:
            warnings.append('没有明确的发布文案章节，已提取全文；请检查是否含制作说明。')
    else:
        warnings.append('项目没有 Markdown/TXT 文案，可以导入素材后补写正文。')
    title = title or folder.name
    groups = []

    def add_group(paths: list[Path], label: str, group_id: str):
        if not paths:
            return
        files = []
        for p in paths:
            path = safe_path(root, p.relative_to(root).as_posix())
            if folder not in path.parents:
                raise HTTPException(403, '素材必须属于当前项目')
            files.append({'path': path.relative_to(root).as_posix(), 'name': path.name,
                          'type': 'file', 'kind': 'image' if path.suffix.lower() in IMAGES else 'video'})
        groups.append({'id': group_id, 'label': label, 'files': files})

    declared_media = [p for p in declared_paths if p.suffix.lower() in IMAGES | VIDEOS]
    if declared_media:
        add_group([p for p in declared_media if p.suffix.lower() in IMAGES], '成品配图（按清单顺序）', 'deliverables:images')
        for p in declared_media:
            if p.suffix.lower() in VIDEOS:
                add_group([p], '成品视频 · ' + p.name, 'deliverables:' + p.relative_to(root).as_posix())
    else:
        # One directory per group; never mix assets/intermediates with final cards.
        folders = [folder] + sorted([p for p in folder.rglob('*') if p.is_dir() and not any(part.startswith('.') or part.lower() in {'assets', 'materials', '素材', '过程文件', 'intermediate'} for part in p.relative_to(folder).parts)], key=lambda p: natural_key(str(p)))
        for parent in folders:
            files = sorted([p for p in parent.iterdir() if p.is_file() and p.suffix.lower() in IMAGES | VIDEOS], key=lambda p: natural_key(p.name))
            rel = parent.relative_to(root).as_posix()
            label = '项目配图' if parent == folder else parent.relative_to(folder).as_posix()
            add_group([p for p in files if p.suffix.lower() in IMAGES], label, rel + ':images')
            for p in files:
                if p.suffix.lower() in VIDEOS:
                    add_group([p], label + ' · ' + p.name, p.relative_to(root).as_posix() + ':video')
    if media_group and media_group not in {g['id'] for g in groups}:
        raise HTTPException(400, '所选素材组不存在，请刷新后重试')
    chosen = next((g for g in groups if g['id'] == media_group), groups[0] if groups else None)
    tags = [t for t in meta.get('tags', []) if isinstance(t, str)] if isinstance(meta.get('tags'), list) else []
    return {'project': canonical, 'projectTitle': title, 'title': title, 'body': body, 'tags': ','.join(tags),
            'document': selected.relative_to(root).as_posix() if selected else '', 'documents': options,
            'section': section, 'mediaGroup': chosen['id'] if chosen else '', 'mediaGroups': groups,
            'media': chosen['files'] if chosen else [], 'warnings': warnings}
