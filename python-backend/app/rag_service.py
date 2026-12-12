from __future__ import annotations

import json
import re
from typing import Iterator, Optional

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI

from .config import GEMINI_API_KEY, GENERATION_MODEL, LITE_MODEL
from .rag_utils import (
    NOT_FOUND_RESPONSE,
    RAG_SYSTEM_PROMPT,
    RankedChunk,
    build_context_prompt,
    correct_query_with_vocabulary,
    has_meaningful_query_change,
)


def _is_quota_error(exc: Exception) -> bool:
    msg = str(exc)
    return "429" in msg or "RESOURCE_EXHAUSTED" in msg or "quota" in msg.lower()


class RagService:
    """LangChain-powered spell/meaning normalizer and zero-hallucination RAG generator."""

    def __init__(self) -> None:
        if not GEMINI_API_KEY:
            raise RuntimeError("GEMINI_API_KEY is required in python-backend/.env.")
        self.primary_llm = ChatGoogleGenerativeAI(
            model=GENERATION_MODEL,
            google_api_key=GEMINI_API_KEY,
            temperature=0.0,
        )
        self.lite_llm = ChatGoogleGenerativeAI(
            model=LITE_MODEL,
            google_api_key=GEMINI_API_KEY,
            temperature=0.0,
        )

    def normalize_query_intent(
        self, raw_question: str, vocabulary_hints: Optional[list[str]] = None
    ) -> tuple[str, bool]:
        trimmed = raw_question.strip()
        hints = vocabulary_hints or []
        if not trimmed:
            return trimmed, False

        hints_line = (
            f"\nDocument domain terms (use ONLY if a misspelled word closely resembles one of these): "
            f"{', '.join(hints[:75])}"
            if hints
            else ""
        )

        system = (
            "You are a strict spell-checker and query intent normalizer for a document Q&A system. "
            'Return ONLY valid JSON: {"correctedQuestion": "...", "hadSpellingOrIntentFix": true|false}. '
            "Fix spelling errors, typos, phonetic misspellings, and shorthand into the nearest clear English meaning. "
            "NEVER answer the question. NEVER turn an out-of-scope topic into a document topic. "
            "If the question is already clear and spelled properly, return it unchanged with hadSpellingOrIntentFix=false."
        )

        try:
            res = self.lite_llm.invoke(
                [
                    SystemMessage(content=system),
                    HumanMessage(content=f'User question: "{trimmed}"{hints_line}'),
                ]
            )
            raw_text = str(res.content or "").strip()
            raw_text = re.sub(r"^```(?:json)?\s*", "", raw_text, flags=re.IGNORECASE)
            raw_text = re.sub(r"\s*```$", "", raw_text).strip()
            parsed = json.loads(raw_text)
            candidate = str(parsed.get("correctedQuestion") or "").strip()
            changed = bool(parsed.get("hadSpellingOrIntentFix")) and has_meaningful_query_change(
                trimmed, candidate
            )
            return (candidate if changed else trimmed), changed
        except Exception:
            return correct_query_with_vocabulary(trimmed, hints)

    def stream_answer(
        self,
        chunks: list[RankedChunk],
        question: str,
        interpreted_query: Optional[str] = None,
    ) -> Iterator[str]:
        if not chunks:
            yield NOT_FOUND_RESPONSE
            return

        prompt = build_context_prompt(chunks, question, interpreted_query)
        messages = [SystemMessage(content=RAG_SYSTEM_PROMPT), HumanMessage(content=prompt)]

        try:
            for piece in self.primary_llm.stream(messages):
                text = str(piece.content or "")
                if text:
                    yield text
        except Exception as exc:
            if _is_quota_error(exc):
                for piece in self.lite_llm.stream(messages):
                    text = str(piece.content or "")
                    if text:
                        yield text
            else:
                raise

    def generate_answer(
        self,
        chunks: list[RankedChunk],
        question: str,
        interpreted_query: Optional[str] = None,
    ) -> str:
        if not chunks:
            return NOT_FOUND_RESPONSE

        prompt = build_context_prompt(chunks, question, interpreted_query)
        messages = [SystemMessage(content=RAG_SYSTEM_PROMPT), HumanMessage(content=prompt)]

        try:
            res = self.primary_llm.invoke(messages)
            return str(res.content or "").strip() or NOT_FOUND_RESPONSE
        except Exception as exc:
            if _is_quota_error(exc):
                res = self.lite_llm.invoke(messages)
                return str(res.content or "").strip() or NOT_FOUND_RESPONSE
            raise
