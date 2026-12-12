from __future__ import annotations

import math
from typing import Optional

from langchain_core.documents import Document
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter

from .config import (
    CHROMA_PERSIST_DIR,
    EMBEDDING_MODEL,
    FAISS_INDEX_DIR,
    GEMINI_API_KEY,
    VECTOR_STORE,
)
from .rag_utils import RankedChunk, compute_keyword_score


class VectorStoreManager:
    """
    Unified LangChain vector store supporting both ChromaDB and FAISS.
    Select backend via VECTOR_STORE=chroma (default) or VECTOR_STORE=faiss.
    """

    def __init__(self) -> None:
        if not GEMINI_API_KEY:
            raise RuntimeError("GEMINI_API_KEY is required in python-backend/.env.")

        self.backend = VECTOR_STORE
        self.embeddings = GoogleGenerativeAIEmbeddings(
            model=EMBEDDING_MODEL,
            google_api_key=GEMINI_API_KEY,
        )
        # ~600-token chunks (~2400 chars) with ~100-token overlap (~400 chars)
        self.splitter = RecursiveCharacterTextSplitter(
            chunk_size=2400,
            chunk_overlap=400,
            separators=["\n\n", "\n", ". ", " ", ""],
        )

        self._chroma = None
        self._faiss = None

        if self.backend == "chroma":
            from langchain_chroma import Chroma

            self._chroma = Chroma(
                collection_name="folio_documents",
                embedding_function=self.embeddings,
                persist_directory=str(CHROMA_PERSIST_DIR),
            )
        else:
            self._load_faiss_if_exists()

    def _load_faiss_if_exists(self) -> None:
        index_file = FAISS_INDEX_DIR / "index.faiss"
        if index_file.exists():
            from langchain_community.vectorstores import FAISS

            self._faiss = FAISS.load_local(
                str(FAISS_INDEX_DIR),
                self.embeddings,
                allow_dangerous_deserialization=True,
            )

    def _save_faiss(self) -> None:
        if self._faiss is not None:
            self._faiss.save_local(str(FAISS_INDEX_DIR))

    def index_document_pages(self, doc_id: int, filename: str, pages: list[dict]) -> int:
        lc_docs: list[Document] = []
        chunk_idx = 0
        for page in pages:
            page_num = int(page["pageNumber"])
            splits = self.splitter.split_text(page["content"])
            for text in splits:
                cleaned = text.strip()
                if not cleaned:
                    continue
                lc_docs.append(
                    Document(
                        page_content=cleaned,
                        metadata={
                            "doc_id": doc_id,
                            "filename": filename,
                            "page_number": page_num,
                            "chunk_index": chunk_idx,
                        },
                    )
                )
                chunk_idx += 1

        if not lc_docs:
            return 0

        ids = [f"doc-{doc_id}-chunk-{d.metadata['chunk_index']}" for d in lc_docs]

        if self.backend == "chroma":
            assert self._chroma is not None
            self._chroma.add_documents(lc_docs, ids=ids)
        else:
            from langchain_community.vectorstores import FAISS

            if self._faiss is None:
                self._faiss = FAISS.from_documents(lc_docs, self.embeddings, ids=ids)
            else:
                self._faiss.add_documents(lc_docs, ids=ids)
            self._save_faiss()

        return len(lc_docs)

    def delete_document(self, doc_id: int) -> None:
        if self.backend == "chroma" and self._chroma is not None:
            self._chroma.delete(where={"doc_id": doc_id})
        elif self.backend == "faiss" and self._faiss is not None:
            ids_to_delete = [
                doc_key
                for doc_key, doc in self._faiss.docstore._dict.items()
                if doc.metadata.get("doc_id") == doc_id
            ]
            if ids_to_delete:
                self._faiss.delete(ids_to_delete)
                self._save_faiss()

    def search(
        self,
        query: str,
        top_k: int = 5,
        min_score: float = 0.35,
        hybrid: bool = True,
        document_ids: Optional[list[int]] = None,
    ) -> list[RankedChunk]:
        fetch_k = max(20, top_k * 4)
        raw_hits: list[tuple[Document, float]] = []

        if self.backend == "chroma" and self._chroma is not None:
            where_filter = None
            if document_ids:
                where_filter = (
                    {"doc_id": document_ids[0]}
                    if len(document_ids) == 1
                    else {"doc_id": {"$in": document_ids}}
                )
            try:
                results = self._chroma.similarity_search_with_relevance_scores(
                    query, k=fetch_k, filter=where_filter
                )
                raw_hits = [(doc, max(0.0, min(1.0, float(score)))) for doc, score in results]
            except Exception:
                return []
        elif self.backend == "faiss" and self._faiss is not None:
            results = self._faiss.similarity_search_with_score(query, k=fetch_k)
            for doc, l2_dist in results:
                if document_ids and doc.metadata.get("doc_id") not in document_ids:
                    continue
                # Convert L2 distance into bounded [0, 1] similarity score
                sim = max(0.0, min(1.0, 1.0 / (1.0 + math.sqrt(max(0.0, float(l2_dist))))))
                raw_hits.append((doc, sim))

        ranked: list[RankedChunk] = []
        for doc, sem_score in raw_hits:
            kw_score = compute_keyword_score(query, doc.page_content)
            if hybrid:
                combined = sem_score * 0.72 + kw_score * 0.28
                if kw_score >= 0.55 and sem_score >= 0.30:
                    combined = min(1.0, combined + 0.06)
            else:
                combined = sem_score

            if combined >= min_score:
                ranked.append(
                    RankedChunk(
                        doc_id=int(doc.metadata.get("doc_id", 0)),
                        filename=str(doc.metadata.get("filename", "document")),
                        page_number=int(doc.metadata.get("page_number", 1)),
                        chunk_index=int(doc.metadata.get("chunk_index", 0)),
                        content=doc.page_content,
                        semantic_score=round(sem_score, 4),
                        keyword_score=round(kw_score, 4),
                        score=round(combined, 4),
                    )
                )

        ranked.sort(key=lambda c: c.score, reverse=True)
        return ranked[:top_k]
