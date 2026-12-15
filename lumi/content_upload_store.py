"""Durable project upload receipts; serialize the check and remote upload."""
import json
from contextlib import closing
import sqlite3
import time
from pathlib import Path

from lumi.content_upload import ContentUploadError


class AlreadyUploaded(ContentUploadError):
    pass


class ContentUploadStore:
    def __init__(self, path: Path):
        self.path = path

    def db(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=200)
        db.execute('CREATE TABLE IF NOT EXISTS uploads (project TEXT PRIMARY KEY, receipt TEXT NOT NULL, uploaded_at INTEGER NOT NULL)')
        db.commit()
        return db

    def projects(self):
        with closing(self.db()) as db:
            return {row[0] for row in db.execute('SELECT project FROM uploads')}

    def upload(self, project, send):
        db = self.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM uploads WHERE project=?', (project,)).fetchone():
                raise AlreadyUploaded('此内容已上传到领用网站，不可再次上传')
            result = send()
            db.execute('INSERT INTO uploads VALUES(?,?,?)', (project, json.dumps(result, ensure_ascii=False), int(time.time())))
            db.commit()
            return result
        finally:
            db.close()

    def record_existing(self, project, receipt):
        with closing(self.db()) as db:
            db.execute('INSERT OR IGNORE INTO uploads VALUES(?,?,?)', (project, json.dumps(receipt, ensure_ascii=False), int(time.time())))
            db.commit()
