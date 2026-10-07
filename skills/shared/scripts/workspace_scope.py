"""Brand-aware deterministic script helpers and cross-process JSON locks."""
from __future__ import annotations
import json
import re
import sqlite3
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

_held = ContextVar('lumi_json_locks', default=frozenset())

@contextmanager
def data_lock(path):
    path = Path(path).resolve()
    key = str(path)
    if key in _held.get():
        yield
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_name(path.name + '.lock').open('a+b') as file:
        try:
            import fcntl
            fcntl.flock(file.fileno(), fcntl.LOCK_EX)
            unlock = lambda: fcntl.flock(file.fileno(), fcntl.LOCK_UN)
        except ImportError:
            import msvcrt
            if file.tell() == 0:
                file.write(b'0'); file.flush()
            file.seek(0)
            msvcrt.locking(file.fileno(), msvcrt.LK_LOCK, 1)
            def unlock():
                file.seek(0); msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)
        token = _held.set(_held.get() | {key})
        try:
            yield
        finally:
            _held.reset(token)
            unlock()


def resolve_brand(root, brand_id=None, *, write=False):
    import os
    database = Path(os.environ.get('LUMI_BRAND_DIR', str(Path(root)/'data'/'brands'))) / 'brands.sqlite3'
    if not database.exists():
        if brand_id:
            raise ValueError('品牌数据库不存在')
        return None
    with sqlite3.connect(f'file:{database}?mode=ro', uri=True) as db:
        if not brand_id:
            exists=db.execute("SELECT 1 FROM sqlite_master WHERE name='workspace_meta'").fetchone()
            row=db.execute("SELECT value FROM workspace_meta WHERE key='defaultBrandId'").fetchone() if exists else None
            if not row:
                return None
            brand_id=row[0]
        if not re.fullmatch(r'[a-f0-9]{32}', brand_id):
            raise ValueError('品牌 ID 无效')
        row=db.execute('SELECT data FROM brands WHERE id=?', (brand_id,)).fetchone()
        if not row:
            raise ValueError('品牌不存在')
        if write and json.loads(row[0]).get('archived'):
            raise ValueError('品牌已归档，请恢复后写入')
    return brand_id
