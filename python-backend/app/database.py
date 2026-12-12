from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

from .config import SQLITE_DB_PATH, UPLOADS_DIR


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_conn(db_path: Path = SQLITE_DB_PATH) -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path = SQLITE_DB_PATH) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                file_path TEXT,
                status TEXT NOT NULL DEFAULT 'processing',
                error_message TEXT,
                page_count INTEGER NOT NULL DEFAULT 0,
                chunk_count INTEGER NOT NULL DEFAULT 0,
                uploaded_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS document_pages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                page_number INTEGER NOT NULL,
                content TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS conversations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                citations_json TEXT,
                confidence_score REAL,
                interpreted_query TEXT,
                created_at TEXT NOT NULL
            );
            """
        )


def serialize_document(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "mimeType": row["mime_type"],
        "fileSize": row["file_size"],
        "status": row["status"],
        "errorMessage": row["error_message"],
        "pageCount": row["page_count"],
        "chunkCount": row["chunk_count"],
        "uploadedAt": row["uploaded_at"],
        "hasPdfBinary": bool(row["file_path"] and row["mime_type"] == "application/pdf"),
    }


def list_documents() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM documents ORDER BY id DESC").fetchall()
        return [serialize_document(r) for r in rows]


def get_document(doc_id: int) -> Optional[sqlite3.Row]:
    with get_conn() as conn:
        return conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()


def create_document(
    filename: str,
    mime_type: str,
    file_size: int,
    stored_file_key: Optional[str] = None,
) -> dict:
    now = utc_now_iso()
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO documents (filename, mime_type, file_size, file_path, status, uploaded_at)
            VALUES (?, ?, ?, ?, 'processing', ?)
            """,
            (filename, mime_type, file_size, stored_file_key, now),
        )
        row = conn.execute("SELECT * FROM documents WHERE id = ?", (cur.lastrowid,)).fetchone()
        return serialize_document(row)


def save_document_pages_and_mark_ready(doc_id: int, pages: list[dict], chunk_count: int) -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM document_pages WHERE document_id = ?", (doc_id,))
        conn.executemany(
            "INSERT INTO document_pages (document_id, page_number, content) VALUES (?, ?, ?)",
            [(doc_id, p["pageNumber"], p["content"]) for p in pages],
        )
        conn.execute(
            """
            UPDATE documents
            SET status = 'ready', error_message = NULL, page_count = ?, chunk_count = ?
            WHERE id = ?
            """,
            (len(pages), chunk_count, doc_id),
        )


def mark_document_failed(doc_id: int, error_message: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE documents SET status = 'failed', error_message = ? WHERE id = ?",
            (error_message[:400], doc_id),
        )


def get_document_pages(doc_id: int) -> Optional[dict]:
    with get_conn() as conn:
        doc = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not doc:
            return None
        pages = conn.execute(
            "SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number ASC",
            (doc_id,),
        ).fetchall()
        return {
            "document": serialize_document(doc),
            "pages": [{"pageNumber": p["page_number"], "content": p["content"]} for p in pages],
        }


def get_ready_pages_for_vocab(document_ids: Optional[list[int]] = None) -> list[str]:
    with get_conn() as conn:
        if document_ids:
            placeholders = ",".join("?" for _ in document_ids)
            rows = conn.execute(
                f"""
                SELECT d.filename, p.content
                FROM document_pages p
                JOIN documents d ON d.id = p.document_id
                WHERE d.status = 'ready' AND d.id IN ({placeholders})
                LIMIT 40
                """,
                tuple(document_ids),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT d.filename, p.content
                FROM document_pages p
                JOIN documents d ON d.id = p.document_id
                WHERE d.status = 'ready'
                LIMIT 40
                """
            ).fetchall()
        texts: list[str] = []
        seen_names: set[str] = set()
        for r in rows:
            if r["filename"] not in seen_names:
                seen_names.add(r["filename"])
                texts.append(r["filename"].replace("_", " ").replace("-", " "))
            texts.append(r["content"])
        return texts


def safe_resolve_pdf_path(stored_key: str) -> Optional[Path]:
    clean = Path(stored_key).name
    resolved = (UPLOADS_DIR / clean).resolve()
    if not str(resolved).startswith(str(UPLOADS_DIR.resolve()) + "/"):
        return None
    return resolved if resolved.exists() else None


def delete_document_record(doc_id: int) -> bool:
    with get_conn() as conn:
        row = conn.execute("SELECT file_path FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not row:
            return False
        conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        if row["file_path"]:
            pdf_path = safe_resolve_pdf_path(row["file_path"])
            if pdf_path:
                pdf_path.unlink(missing_ok=True)
        return True


def list_conversations() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM conversations ORDER BY updated_at DESC").fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]


def create_or_get_conversation(conversation_id: Optional[int], fallback_title: str) -> dict:
    now = utc_now_iso()
    with get_conn() as conn:
        if conversation_id:
            existing = conn.execute(
                "SELECT * FROM conversations WHERE id = ?", (conversation_id,)
            ).fetchone()
            if existing:
                conn.execute(
                    "UPDATE conversations SET updated_at = ? WHERE id = ?",
                    (now, conversation_id),
                )
                return {"id": existing["id"], "title": existing["title"]}

        clean_title = fallback_title.strip()[:72] or "New Document Chat"
        cur = conn.execute(
            "INSERT INTO conversations (title, created_at, updated_at) VALUES (?, ?, ?)",
            (clean_title, now, now),
        )
        return {"id": cur.lastrowid, "title": clean_title}


def get_conversation_messages(conversation_id: int) -> Optional[list[dict]]:
    with get_conn() as conn:
        conv = conn.execute(
            "SELECT id FROM conversations WHERE id = ?", (conversation_id,)
        ).fetchone()
        if not conv:
            return None
        rows = conn.execute(
            "SELECT * FROM messages WHERE conversation_id = ? ORDER BY id ASC",
            (conversation_id,),
        ).fetchall()
        result = []
        for m in rows:
            citations = []
            if m["citations_json"]:
                try:
                    citations = json.loads(m["citations_json"])
                except json.JSONDecodeError:
                    citations = []
            result.append(
                {
                    "id": m["id"],
                    "conversationId": m["conversation_id"],
                    "role": m["role"],
                    "content": m["content"],
                    "citations": citations,
                    "confidenceScore": m["confidence_score"],
                    "interpretedQuery": m["interpreted_query"],
                    "createdAt": m["created_at"],
                }
            )
        return result


def save_message(
    conversation_id: int,
    role: str,
    content: str,
    citations: Optional[list[dict]] = None,
    confidence_score: Optional[float] = None,
    interpreted_query: Optional[str] = None,
) -> dict:
    now = utc_now_iso()
    citations_list = citations or []
    citations_json = json.dumps(citations_list) if citations_list else None
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO messages (conversation_id, role, content, citations_json, confidence_score, interpreted_query, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                conversation_id,
                role,
                content,
                citations_json,
                confidence_score,
                interpreted_query,
                now,
            ),
        )
        conn.execute(
            "UPDATE conversations SET updated_at = ? WHERE id = ?",
            (now, conversation_id),
        )
        return {
            "id": cur.lastrowid,
            "conversationId": conversation_id,
            "role": role,
            "content": content,
            "citations": citations_list,
            "confidenceScore": confidence_score,
            "interpretedQuery": interpreted_query,
            "createdAt": now,
        }


def delete_conversation_record(conversation_id: int) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
        return cur.rowcount > 0
