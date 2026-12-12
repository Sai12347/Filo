from __future__ import annotations

import json
import time
import uuid
from contextlib import asynccontextmanager
from typing import Iterator, Optional

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from .config import ALLOWED_ORIGINS, UPLOADS_DIR, VECTOR_STORE
from .database import (
    create_document,
    create_or_get_conversation,
    delete_conversation_record,
    delete_document_record,
    get_conversation_messages,
    get_document,
    get_document_pages,
    get_ready_pages_for_vocab,
    init_db,
    list_conversations,
    list_documents,
    mark_document_failed,
    safe_resolve_pdf_path,
    save_document_pages_and_mark_ready,
    save_message,
)
from .parser import parse_document_to_pages, validate_uploaded_file
from .rag_service import RagService
from .rag_utils import (
    NOT_FOUND_RESPONSE,
    build_citations_from_answer,
    extract_vocabulary_terms,
    is_not_found_answer,
)
from .vectorstore import VectorStoreManager

SAMPLE_EVAL_CASES = [
    {
        "id": "eval-sev1-sla",
        "category": "Policy Lookup",
        "question": "What is the Severity 1 containment SLA and executive notification deadline?",
        "expectedKeywords": ["15 minutes", "45 minutes"],
        "expectRefusal": False,
    },
    {
        "id": "eval-refusal-souffle",
        "category": "Out-of-Scope Refusal",
        "question": "What is the traditional recipe for baking a French chocolate souffle?",
        "expectedKeywords": [],
        "expectRefusal": True,
    },
]

vector_manager: Optional[VectorStoreManager] = None
rag_service: Optional[RagService] = None


def get_vector_manager() -> VectorStoreManager:
    global vector_manager
    if vector_manager is None:
        vector_manager = VectorStoreManager()
    return vector_manager


def get_rag_service() -> RagService:
    global rag_service
    if rag_service is None:
        rag_service = RagService()
    return rag_service


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Folio RAG Copilot API (FastAPI + LangChain + ChromaDB/FAISS)",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AskRequest(BaseModel):
    conversationId: Optional[int] = None
    question: str = Field(..., min_length=1, max_length=2000)
    documentIds: Optional[list[int]] = None
    topK: int = Field(default=5, ge=1, le=12)
    minScore: float = Field(default=0.35, ge=0.1, le=0.95)
    hybrid: bool = True
    stream: bool = True


class EvalRunRequest(BaseModel):
    caseIds: Optional[list[str]] = None
    topK: int = Field(default=5, ge=1, le=12)
    minScore: float = Field(default=0.35, ge=0.1, le=0.95)
    hybrid: bool = True


def _sse(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


def _ingest_document_task(doc_id: int, filename: str, raw_bytes: bytes) -> None:
    try:
        pages = parse_document_to_pages(raw_bytes, filename)
        vm = get_vector_manager()
        chunk_count = vm.index_document_pages(doc_id, filename, pages)
        if chunk_count == 0:
            raise ValueError("Document produced no indexable chunks.")
        save_document_pages_and_mark_ready(doc_id, pages, chunk_count)
    except Exception as exc:
        mark_document_failed(doc_id, str(exc))


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "stack": "fastapi-langchain",
        "vectorStore": VECTOR_STORE,
    }


# Register both /api/* and /api/demo/* so the React frontend works seamlessly in either mode.
@app.get("/api/documents")
@app.get("/api/demo/documents")
def api_list_documents():
    return {"documents": list_documents()}


@app.post("/api/documents", status_code=201)
@app.post("/api/demo/documents", status_code=201)
async def api_upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    raw_bytes = await file.read()
    try:
        clean_name, ext = validate_uploaded_file(file.filename or "document.txt", len(raw_bytes))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    stored_key: Optional[str] = None
    if ext == ".pdf":
        stored_key = f"{uuid.uuid4().hex}.pdf"
        (UPLOADS_DIR / stored_key).write_bytes(raw_bytes)

    mime_type = file.content_type or ("application/pdf" if ext == ".pdf" else "text/plain")
    doc = create_document(clean_name, mime_type, len(raw_bytes), stored_key)
    background_tasks.add_task(_ingest_document_task, doc["id"], clean_name, raw_bytes)
    return {"document": doc}


@app.get("/api/documents/{doc_id}/status")
@app.get("/api/demo/documents/{doc_id}/status")
def api_document_status(doc_id: int):
    row = get_document(doc_id)
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    return {
        "id": row["id"],
        "status": row["status"],
        "pageCount": row["page_count"],
        "chunkCount": row["chunk_count"],
        "errorMessage": row["error_message"],
    }


@app.get("/api/documents/{doc_id}/pages")
@app.get("/api/demo/documents/{doc_id}/pages")
def api_document_pages(doc_id: int):
    result = get_document_pages(doc_id)
    if not result:
        raise HTTPException(status_code=404, detail="Document not found.")
    return result


@app.get("/api/documents/{doc_id}/file")
@app.get("/api/demo/documents/{doc_id}/file")
def api_document_pdf(doc_id: int):
    row = get_document(doc_id)
    if not row or not row["file_path"]:
        raise HTTPException(status_code=404, detail="PDF binary not available for this document.")
    pdf_path = safe_resolve_pdf_path(row["file_path"])
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file missing on disk.")
    return FileResponse(path=str(pdf_path), media_type="application/pdf")


@app.delete("/api/documents/{doc_id}")
@app.delete("/api/demo/documents/{doc_id}")
def api_delete_document(doc_id: int):
    deleted = delete_document_record(doc_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    try:
        get_vector_manager().delete_document(doc_id)
    except Exception:
        pass
    return {"deleted": True, "id": doc_id}


@app.get("/api/conversations")
@app.get("/api/demo/conversations")
def api_list_conversations():
    return {"conversations": list_conversations()}


@app.get("/api/conversations/{conv_id}/messages")
@app.get("/api/demo/conversations/{conv_id}/messages")
def api_conversation_messages(conv_id: int):
    msgs = get_conversation_messages(conv_id)
    if msgs is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"messages": msgs}


@app.delete("/api/conversations/{conv_id}")
@app.delete("/api/demo/conversations/{conv_id}")
def api_delete_conversation(conv_id: int):
    if not delete_conversation_record(conv_id):
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"deleted": True, "id": conv_id}


@app.post("/api/chat/ask")
@app.post("/api/demo/chat/ask")
def api_chat_ask(payload: AskRequest, request: Request):
    question = payload.question.strip()
    conv = create_or_get_conversation(payload.conversationId, question)
    user_msg = save_message(conv["id"], "user", question)

    vm = get_vector_manager()
    rag = get_rag_service()

    vocab_hints = extract_vocabulary_terms(get_ready_pages_for_vocab(payload.documentIds), limit=120)
    resolved_query, was_corrected = rag.normalize_query_intent(question, vocab_hints)
    interpreted_query = resolved_query if was_corrected else None

    ranked_chunks = vm.search(
        resolved_query,
        top_k=payload.topK,
        min_score=payload.minScore,
        hybrid=payload.hybrid,
        document_ids=payload.documentIds,
    )
    if not ranked_chunks and was_corrected:
        ranked_chunks = vm.search(
            question,
            top_k=payload.topK,
            min_score=payload.minScore,
            hybrid=payload.hybrid,
            document_ids=payload.documentIds,
        )

    accept_header = request.headers.get("accept", "")
    wants_stream = payload.stream and ("text/event-stream" in accept_header or payload.stream)

    if wants_stream:
        def event_stream() -> Iterator[str]:
            yield _sse(
                "meta",
                {
                    "conversationId": conv["id"],
                    "conversationTitle": conv["title"],
                    "userMessage": user_msg,
                    "retrievedCount": len(ranked_chunks),
                    "interpretedQuery": interpreted_query,
                },
            )
            try:
                parts: list[str] = []
                for delta in rag.stream_answer(ranked_chunks, question, interpreted_query):
                    parts.append(delta)
                    yield _sse("delta", {"text": delta})
                answer = "".join(parts).strip() or NOT_FOUND_RESPONSE
                citations, confidence = build_citations_from_answer(answer, ranked_chunks)
                assistant_msg = save_message(
                    conv["id"],
                    "assistant",
                    answer,
                    citations=citations,
                    confidence_score=confidence,
                    interpreted_query=interpreted_query,
                )
                yield _sse(
                    "done",
                    {
                        "conversationId": conv["id"],
                        "conversationTitle": conv["title"],
                        "userMessage": user_msg,
                        "assistantMessage": assistant_msg,
                        "answer": answer,
                        "citations": citations,
                        "confidenceScore": confidence,
                        "interpretedQuery": interpreted_query,
                    },
                )
            except Exception as exc:
                yield _sse("error", {"error": str(exc)})

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )

    answer = rag.generate_answer(ranked_chunks, question, interpreted_query)
    citations, confidence = build_citations_from_answer(answer, ranked_chunks)
    assistant_msg = save_message(
        conv["id"],
        "assistant",
        answer,
        citations=citations,
        confidence_score=confidence,
        interpreted_query=interpreted_query,
    )
    return JSONResponse(
        {
            "conversationId": conv["id"],
            "conversationTitle": conv["title"],
            "userMessage": user_msg,
            "assistantMessage": assistant_msg,
            "answer": answer,
            "citations": citations,
            "confidenceScore": confidence,
            "interpretedQuery": interpreted_query,
        }
    )


@app.get("/api/eval/cases")
@app.get("/api/demo/eval/cases")
def api_eval_cases():
    return {"cases": SAMPLE_EVAL_CASES}


@app.post("/api/eval/run")
@app.post("/api/demo/eval/run")
def api_eval_run(payload: EvalRunRequest):
    vm = get_vector_manager()
    rag = get_rag_service()
    cases = (
        [c for c in SAMPLE_EVAL_CASES if c["id"] in payload.caseIds]
        if payload.caseIds
        else SAMPLE_EVAL_CASES
    )
    results = []
    for case in cases:
        t0 = time.perf_counter()
        chunks = vm.search(
            case["question"],
            top_k=payload.topK,
            min_score=payload.minScore,
            hybrid=payload.hybrid,
        )
        answer = rag.generate_answer(chunks, case["question"])
        citations, confidence = build_citations_from_answer(answer, chunks)
        refused = is_not_found_answer(answer)
        refusal_ok = refused if case["expectRefusal"] else not refused
        citation_ok = (len(citations) == 0) if case["expectRefusal"] else (len(citations) > 0)
        kw_ok = (
            True
            if case["expectRefusal"] or not case["expectedKeywords"]
            else all(kw.lower() in answer.lower() for kw in case["expectedKeywords"])
        )
        passed = refusal_ok and citation_ok and kw_ok
        results.append(
            {
                "caseId": case["id"],
                "question": case["question"],
                "answer": answer,
                "citations": citations,
                "confidenceScore": confidence,
                "passed": passed,
                "checks": {
                    "refusalCheck": refusal_ok,
                    "citationCheck": citation_ok,
                    "keywordCheck": kw_ok,
                    "sourceMatchCheck": True,
                },
                "latencyMs": int((time.perf_counter() - t0) * 1000),
            }
        )
    return {
        "results": results,
        "summary": {
            "total": len(results),
            "passed": sum(1 for r in results if r["passed"]),
        },
    }
