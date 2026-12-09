"""Runtime records in one SQLite file per data folder (data/mozak.db).

The web app, the Telegram bot and the MCP server are separate processes that write the same question log; the old
JSONL files were guarded by threading locks that only work inside one process, so a rating rewrite dropped questions
another process appended meanwhile. SQLite in WAL mode with a busy timeout serialises writers across processes.

Rows stay JSON dicts (same shapes as before), stored per table with an optional `id` column for updates.
A legacy `<name>.jsonl` next to the database is imported once and renamed to `<name>.jsonl.uvezeno`.
Backup: scripts/backup.sh (SQLite online backup, safe while the app runs).
"""
from __future__ import annotations

import json
import logging
import os
import re
import sqlite3
import threading
from typing import Callable, Iterable

DB_NAME = "mozak.db"
_LOCAL = threading.local()


def db_path_for(path: str) -> str:
    """The database that lives next to a legacy file or folder path (data/pitanja.jsonl -> data/mozak.db)."""
    return os.path.join(os.path.dirname(os.path.abspath(path)), DB_NAME)


def _connect(path: str) -> sqlite3.Connection:
    cache = getattr(_LOCAL, "conns", None)
    if cache is None:
        cache = _LOCAL.conns = {}
    conn = cache.get((os.getpid(), path))
    if conn is None:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        conn = sqlite3.connect(path, timeout=30, isolation_level=None)  # autocommit; explicit BEGIN for updates
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=30000")
        cache[(os.getpid(), path)] = conn
    return conn


class JsonTable:
    """Append-ordered list of JSON rows; `update` runs read-modify-write in one write transaction."""

    def __init__(self, legacy_path: str, table: str | None = None):
        self.db = db_path_for(legacy_path)
        name = table or os.path.splitext(os.path.basename(legacy_path))[0]
        self.table = "t_" + re.sub(r"\W", "_", name)
        conn = _connect(self.db)
        conn.execute(f"CREATE TABLE IF NOT EXISTS {self.table} (rid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, data TEXT NOT NULL)")
        conn.execute(f"CREATE INDEX IF NOT EXISTS {self.table}_id ON {self.table}(id)")
        self._import_legacy(legacy_path)

    def _conn(self) -> sqlite3.Connection:
        return _connect(self.db)

    def _import_legacy(self, path: str) -> None:
        if not (path.endswith(".jsonl") and os.path.isfile(path)):
            return
        conn = self._conn()
        conn.execute("BEGIN IMMEDIATE")
        try:
            if not os.path.isfile(path):  # another process imported it while we waited for the lock
                conn.execute("ROLLBACK")
                return
            with open(path, encoding="utf-8") as f:
                rows = _parse_lines(f, path)
            conn.executemany(f"INSERT INTO {self.table}(id, data) VALUES (?, ?)",
                             [(r.get("id"), json.dumps(r, ensure_ascii=False)) for r in rows])
            os.replace(path, free_name(path + ".uvezeno"))
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise

    def append(self, row: dict) -> None:
        self._conn().execute(f"INSERT INTO {self.table}(id, data) VALUES (?, ?)", (row.get("id"), json.dumps(row, ensure_ascii=False)))

    def rows(self) -> list[dict]:
        return [json.loads(d) for (d,) in self._conn().execute(f"SELECT data FROM {self.table} ORDER BY rid")]

    def get(self, rid_id: str) -> dict | None:
        r = self._conn().execute(f"SELECT data FROM {self.table} WHERE id = ? ORDER BY rid DESC LIMIT 1", (rid_id,)).fetchone()
        return json.loads(r[0]) if r else None

    def update(self, ids: Iterable[str], change: Callable[[dict], bool]) -> int:
        """Apply `change` to rows with these ids; it returns True when it changed the row. Returns rows changed."""
        ids = list(ids)
        if not ids:
            return 0
        conn = self._conn()
        conn.execute("BEGIN IMMEDIATE")
        try:
            marks = ",".join("?" * len(ids))
            n = 0
            for rid, data in conn.execute(f"SELECT rid, data FROM {self.table} WHERE id IN ({marks})", ids).fetchall():
                row = json.loads(data)
                if change(row):
                    conn.execute(f"UPDATE {self.table} SET data = ? WHERE rid = ?", (json.dumps(row, ensure_ascii=False), rid))
                    n += 1
            conn.execute("COMMIT")
            return n
        except BaseException:
            conn.execute("ROLLBACK")
            raise


def _parse_lines(lines, path: str) -> list[dict]:
    """JSON lines; a broken line is logged and skipped so one bad row never stops the app from starting."""
    rows = []
    for n, x in enumerate(lines, 1):
        if not x.strip():
            continue
        try:
            r = json.loads(x)
        except ValueError:
            logging.getLogger("mozak").warning("uvoz %s: red %d nije JSON, preskočen", path, n)
            continue
        if isinstance(r, dict):
            rows.append(r)
    return rows


def free_name(target: str) -> str:
    """target, or target.2, target.3 ... if an earlier import already used the name."""
    n, name = 1, target
    while os.path.exists(name):
        n += 1
        name = f"{target}.{n}"
    return name


def backup(db: str, dest: str) -> None:
    """Consistent copy while writers are active (SQLite online backup API). A missing database is an error: connecting
    would create an empty one and the "backup" would silently hold nothing."""
    if not os.path.isfile(db):
        raise FileNotFoundError(f"nema baze: {db}")
    src = sqlite3.connect(db, timeout=30)  # existence checked above; a plain path is safe with spaces, "#" or "?"
    out = sqlite3.connect(dest)
    try:
        src.backup(out)
    finally:
        out.close()
        src.close()
