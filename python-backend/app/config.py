import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data"))).resolve()
SQLITE_DB_PATH = Path(os.getenv("SQLITE_DB_PATH", str(DATA_DIR / "folio.db"))).resolve()
CHROMA_PERSIST_DIR = Path(os.getenv("CHROMA_PERSIST_DIR", str(DATA_DIR / "chroma_db"))).resolve()
FAISS_INDEX_DIR = Path(os.getenv("FAISS_INDEX_DIR", str(DATA_DIR / "faiss_index"))).resolve()
UPLOADS_DIR = Path(os.getenv("UPLOADS_DIR", str(DATA_DIR / "uploads"))).resolve()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
VECTOR_STORE = os.getenv("VECTOR_STORE", "chroma").strip().lower()
if VECTOR_STORE not in ("chroma", "faiss"):
    VECTOR_STORE = "chroma"

EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "models/gemini-embedding-2")
GENERATION_MODEL = os.getenv("GENERATION_MODEL", "gemini-4-hydrogen")
LITE_MODEL = os.getenv("LITE_MODEL", "gemini-3.1-flash-lite")

MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024  # 15 MB
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",")
    if origin.strip()
]

for directory in (DATA_DIR, CHROMA_PERSIST_DIR, FAISS_INDEX_DIR, UPLOADS_DIR):
    directory.mkdir(parents=True, exist_ok=True)
