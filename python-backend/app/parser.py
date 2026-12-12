from __future__ import annotations

import io
from pathlib import Path
from typing import Tuple

from .config import ALLOWED_EXTENSIONS, MAX_FILE_SIZE_BYTES


def validate_uploaded_file(filename: str, size: int) -> Tuple[str, str]:
    clean_name = Path(filename or "document.txt").name.strip()
    ext = Path(clean_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f'Unsupported file type "{ext or "unknown"}". Please upload PDF, DOCX, TXT, or MD files.'
        )
    if size <= 0:
        raise ValueError("Uploaded file is empty.")
    if size > MAX_FILE_SIZE_BYTES:
        raise ValueError("File exceeds the 15 MB upload limit.")
    return clean_name, ext


def split_plain_text_into_pages(raw_text: str, chars_per_page: int = 3200) -> list[dict]:
    normalized = raw_text.replace("\r\n", "\n").strip()
    if not normalized:
        return []
    if "\f" in normalized:
        segments = [seg.strip() for seg in normalized.split("\f") if seg.strip()]
        return [{"pageNumber": idx + 1, "content": seg} for idx, seg in enumerate(segments)]

    paragraphs = [p.strip() for p in normalized.split("\n\n") if p.strip()]
    pages: list[dict] = []
    current = ""
    for para in paragraphs:
        if current and len(current) + len(para) + 2 > chars_per_page:
            pages.append({"pageNumber": len(pages) + 1, "content": current.strip()})
            current = para
        else:
            current = f"{current}\n\n{para}" if current else para
    if current.strip():
        pages.append({"pageNumber": len(pages) + 1, "content": current.strip()})
    return pages


def parse_document_to_pages(data: bytes, filename: str) -> list[dict]:
    """Extracts page-numbered text from PDF (pypdf), DOCX (python-docx), or TXT/MD."""
    ext = Path(filename).suffix.lower()

    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        pages: list[dict] = []
        for idx, page in enumerate(reader.pages):
            text = (page.extract_text() or "").strip()
            if text:
                pages.append({"pageNumber": idx + 1, "content": text})
        if not pages:
            raise ValueError("No extractable text found in PDF (scanned image-only PDFs are unsupported).")
        return pages

    if ext == ".docx":
        from docx import Document as DocxDocument

        doc = DocxDocument(io.BytesIO(data))
        text = "\n\n".join(p.text.strip() for p in doc.paragraphs if p.text and p.text.strip())
        pages = split_plain_text_into_pages(text)
        if not pages:
            raise ValueError("No extractable text found in DOCX file.")
        return pages

    # .txt / .md
    decoded = data.decode("utf-8", errors="replace")
    pages = split_plain_text_into_pages(decoded)
    if not pages:
        raise ValueError("Uploaded text document contains no readable content.")
    return pages
