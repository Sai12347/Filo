# Folio Python Backend — FastAPI + LangChain + ChromaDB / FAISS

This directory provides a complete Python RAG backend implementing the exact same REST and SSE streaming API used by the Folio React frontend.

## Stack
- **API Framework:** FastAPI + Uvicorn (with Server-Sent Events streaming)
- **RAG Orchestration:** LangChain (`langchain-core`, `langchain-text-splitters`, `langchain-google-genai`)
- **Vector Store:** ChromaDB (`VECTOR_STORE=chroma`, default) or FAISS (`VECTOR_STORE=faiss`)
- **Document Parsing:** `pypdf` (preserves exact PDF page numbers), `python-docx`, TXT/Markdown
- **Guardrails:** Strict document-only grounding, clickable `[1]`, `[2]` page citations, similarity threshold gating, typo/nearest-meaning query resolution, and verbatim out-of-scope refusal

## Quick Start (Local Python)
```bash
cd python-backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Add your GEMINI_API_KEY in .env (and set VECTOR_STORE=chroma or VECTOR_STORE=faiss)
uvicorn app.main:app --reload --port 8000
```

Then start the React frontend from the project root pointing at FastAPI:
```bash
VITE_PYTHON_API_URL=http://localhost:8000 npx vite --port 3000
```

## Quick Start (Docker Compose)
From the project root:
```bash
export GEMINI_API_KEY="your-api-key"
export VECTOR_STORE="chroma"   # or "faiss"
docker compose up --build
```
- Frontend UI: `http://localhost:3000`
- FastAPI Docs (Swagger): `http://localhost:8000/docs`
