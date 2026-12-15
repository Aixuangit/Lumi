"""Content-addressed immutable originals, cached source identities and legacy aliases.

No automatic object deletion: manifests and legacy Agent transcripts can retain refs.
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import sqlite3
import tempfile
import time
import threading
from contextlib import contextmanager
from pathlib import Path

_PREVIEW_LIMIT = threading.BoundedSemaphore(2)


def file_hash(stream):
    """Streaming SHA-256, including Python 3.10 hosts."""
    digest = hashlib.sha256()
    while chunk := stream.read(1024*1024):
        digest.update(chunk)
    return digest.hexdigest()


class MediaStore:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS objects(id TEXT PRIMARY KEY, path TEXT NOT NULL,
                    size INTEGER NOT NULL, mime TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS sources(path TEXT PRIMARY KEY, signature TEXT NOT NULL,
                    object_id TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS aliases(path TEXT PRIMARY KEY, object_id TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS object_refs(kind TEXT, owner TEXT, object_id TEXT,
                    PRIMARY KEY(kind, owner, object_id));
            ''')

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.root/'media.sqlite3', timeout=60)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def signature(path):
        s = path.stat()
        return json.dumps([s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns])

    def object(self, id):
        with self.db() as db:
            row = db.execute('SELECT * FROM objects WHERE id=?', (id,)).fetchone()
        if row is None:
            raise FileNotFoundError('媒体对象不存在')
        out = dict(row)
        out['path'] = str(self.root/out['path'])
        if not Path(out['path']).is_file():
            raise FileNotFoundError('媒体原文件不存在')
        return out

    def ingest(self, source: Path, *, kind='', owner='', extension=''):
        source = source.parent.resolve()/source.name
        if self.root/'objects' in source.parents:
            with self.db() as db:
                row = db.execute('SELECT id FROM objects WHERE path=?', (str(source.relative_to(self.root)),)).fetchone()
            if row:
                obj = self.object(row[0])
                if kind and owner: self.retain(kind, owner, obj['id'])
                return obj
        signature = self.signature(source)
        with self.db() as db:
            row = db.execute('SELECT object_id FROM sources WHERE path=? AND signature=?',
                             (str(source), signature)).fetchone()
        if row:
            obj = self.object(row[0])
        else:
            # Hash once on first admission or source change, not on every chat import.
            with source.open('rb') as stream:
                digest = file_hash(stream)
            if signature != self.signature(source):
                raise ValueError('素材在读取期间发生变化，请重试')
            with self.db() as db:
                # Serialize publish across processes; never overwrite an existing object.
                db.execute('BEGIN IMMEDIATE')
                row = db.execute('SELECT * FROM objects WHERE id=?', (digest,)).fetchone()
                if row is None:
                    ext = extension or source.suffix.lower()
                    if ext not in ('.png', '.jpg', '.jpeg', '.webp', '.mp4', '.mov', '.mp3', '.wav', '.pdf', '.md', '.txt'):
                        ext = '.bin'
                    relative = Path('objects')/digest[:2]/(digest+ext)
                    dest = self.root/relative
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    fd, name = tempfile.mkstemp(dir=dest.parent, suffix='.part')
                    try:
                        copied = hashlib.sha256()
                        with os.fdopen(fd, 'wb') as target, source.open('rb') as stream:
                            while chunk := stream.read(1024*1024):
                                target.write(chunk); copied.update(chunk)
                            target.flush(); os.fsync(target.fileno())
                        if copied.hexdigest() != digest or signature != self.signature(source):
                            raise ValueError('素材在保存期间发生变化，请重试')
                        os.chmod(name, 0o444)
                        os.replace(name, dest)
                    finally:
                        Path(name).unlink(missing_ok=True)
                    db.execute('INSERT INTO objects VALUES(?,?,?,?,?)',
                               (digest, str(relative), dest.stat().st_size,
                                mimetypes.guess_type('media'+ext)[0] or 'application/octet-stream', time.time()))
                db.execute('INSERT OR REPLACE INTO sources VALUES(?,?,?)', (str(source), signature, digest))
            obj = self.object(digest)
        if kind and owner:
            self.retain(kind, owner, obj['id'])
        return obj

    def retain(self, kind, owner, object_id):
        with self.db() as db:
            db.execute('INSERT OR IGNORE INTO object_refs VALUES(?,?,?)', (kind, owner, object_id))

    def retained(self, kind, owner, object_id):
        with self.db() as db:
            return db.execute('SELECT 1 FROM object_refs WHERE kind=? AND owner=? AND object_id=?',
                              (kind, owner, object_id)).fetchone() is not None

    def alias(self, path: Path, obj):
        """Keep old absolute paths alive without duplicate bytes. Atomic and resumable."""
        path = path.parent.resolve()/path.name
        target = Path(obj['path'])
        if path == target:
            return
        # Register before replacement; interrupted migrations can safely retry.
        with self.db() as db:
            db.execute('INSERT OR REPLACE INTO aliases VALUES(?,?)', (str(path), obj['id']))
        name = path.parent/('.'+path.name+'.'+os.urandom(6).hex()+'.link')
        try:
            name.symlink_to(os.path.relpath(target, path.parent))
            os.replace(name, path)
        finally:
            name.unlink(missing_ok=True)

    def resolve_alias(self, path: Path):
        path = path.parent.resolve()/path.name
        with self.db() as db:
            row = db.execute('SELECT object_id FROM aliases WHERE path=?', (str(path),)).fetchone()
        if row:
            obj = self.object(row[0])
            if path.is_symlink() and path.resolve() == Path(obj['path']):
                return Path(obj['path'])
        return None

    def stats(self):
        with self.db() as db:
            count, size = db.execute('SELECT COUNT(*), COALESCE(SUM(size),0) FROM objects').fetchone()
            aliases = db.execute('SELECT COUNT(*) FROM aliases').fetchone()[0]
        preview_bytes = sum(p.stat().st_size for p in (self.root/'previews').glob('*.webp'))
        return {'objects': count, 'originalBytes': size, 'legacyAliases': aliases, 'previewBytes':preview_bytes,
                'automaticDeletion': False}

    def thumbnail(self, obj):
        with _PREVIEW_LIMIT:
            return self._thumbnail(obj)

    def _thumbnail(self, obj):
        from PIL import Image, ImageOps
        dest = self.root/'previews'/(obj['id']+'-360-v1.webp')
        if dest.is_file(): return dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(dir=dest.parent, suffix='.webp')
        os.close(fd)
        try:
            with Image.open(obj['path']) as image:
                image.draft('RGB', (360, 360))
                image.thumbnail((360, 360))
                ImageOps.exif_transpose(image).convert('RGB').save(name, format='WEBP', quality=75)
            os.replace(name, dest)
        finally:
            Path(name).unlink(missing_ok=True)
        return dest
