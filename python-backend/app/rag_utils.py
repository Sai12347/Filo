from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, Optional

NOT_FOUND_RESPONSE = "I couldn't find this in the uploaded documents."

RAG_SYSTEM_PROMPT = (
    "You are a zero-hallucination, source-cited document assistant. "
    "If the user's question contains spelling mistakes, typos, or shorthand, interpret the nearest intended meaning "
    "and answer strictly using ONLY the numbered context below. Cite every factual claim with [n]. "
    "If the context does not directly contain the answer, reply verbatim: "
    f"'{NOT_FOUND_RESPONSE}' Never use outside knowledge."
)

STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "could", "did", "do",
    "does", "for", "from", "had", "has", "have", "how", "i", "if", "in", "into",
    "is", "it", "its", "me", "my", "of", "on", "or", "our", "should", "so", "that",
    "the", "their", "them", "then", "there", "these", "they", "this", "to", "us",
    "was", "we", "were", "what", "when", "where", "which", "who", "why", "will",
    "with", "would", "you", "your", "about", "tell", "explain", "give", "list",
}


@dataclass
class RankedChunk:
    doc_id: int
    filename: str
    page_number: int
    chunk_index: int
    content: str
    semantic_score: float
    keyword_score: float
    score: float


def damerau_levenshtein(a: str, b: str) -> int:
    """Optimal String Alignment distance supporting insertions, deletions, substitutions, and transpositions."""
    if a == b:
        return 0
    len_a, len_b = len(a), len(b)
    if len_a == 0:
        return len_b
    if len_b == 0:
        return len_a

    dp = [[0] * (len_b + 1) for _ in range(len_a + 1)]
    for i in range(len_a + 1):
        dp[i][0] = i
    for j in range(len_b + 1):
        dp[0][j] = j

    for i in range(1, len_a + 1):
        for j in range(1, len_b + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            val = min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost,
            )
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                val = min(val, dp[i - 2][j - 2] + 1)
            dp[i][j] = val
    return dp[len_a][len_b]


def max_allowed_typo_distance(word_length: int) -> int:
    if word_length <= 3:
        return 0
    if word_length <= 5:
        return 1
    if word_length <= 9:
        return 2
    return 3


def find_fuzzy_term_similarity(query_token: str, candidate_token: str) -> float:
    a = query_token.lower()
    b = candidate_token.lower()
    if a == b:
        return 1.0
    max_len = max(len(a), len(b))
    min_len = min(len(a), len(b))
    if min_len < 4:
        return 0.0
    max_dist = max_allowed_typo_distance(max_len)
    if max_dist == 0 or abs(len(a) - len(b)) > max_dist:
        return 0.0
    if max_len <= 5 and a[0] != b[0] and a[-1] != b[-1]:
        return 0.0
    dist = damerau_levenshtein(a, b)
    if dist > max_dist:
        return 0.0
    sim = 1.0 - (dist / max_len)
    return round(sim, 4) if sim >= 0.65 else 0.0


def tokenize_query(text: str) -> list[str]:
    cleaned = re.sub(r"[^a-z0-9\s-]", " ", text.lower())
    seen: list[str] = []
    for tok in cleaned.split():
        if len(tok) >= 2 and tok not in STOP_WORDS and tok not in seen:
            seen.append(tok)
    return seen


def compute_keyword_score(query: str, chunk_text: str) -> float:
    """Bounded lexical score in [0, 1] with exact, prefix, and fuzzy typo matching."""
    query_tokens = tokenize_query(query)
    if not query_tokens:
        return 0.0

    lower_chunk = chunk_text.lower()
    words = [w for w in re.sub(r"[^a-z0-9\s-]", " ", lower_chunk).split() if w]
    if not words:
        return 0.0

    tf_map: dict[str, int] = {}
    for w in words:
        tf_map[w] = tf_map.get(w, 0) + 1

    matched_terms = 0
    tf_score_sum = 0.0
    k1 = 1.5

    for qt in query_tokens:
        freq = float(tf_map.get(qt, 0))
        if freq == 0.0 and len(qt) >= 4:
            for w, count in tf_map.items():
                if w.startswith(qt) or (len(w) >= 4 and qt.startswith(w)):
                    freq += count * 0.65
        if freq == 0.0 and len(qt) >= 4:
            best_sim = 0.0
            best_count = 0
            for w, count in tf_map.items():
                sim = find_fuzzy_term_similarity(qt, w)
                if sim > best_sim:
                    best_sim = sim
                    best_count = count
            if best_sim >= 0.65 and best_count > 0:
                freq = best_count * best_sim * 0.82
        if freq > 0.0:
            matched_terms += 1
            tf_score_sum += (freq * (k1 + 1.0)) / (freq + k1)

    if matched_terms == 0:
        return 0.0

    coverage = matched_terms / len(query_tokens)
    saturated_tf = tf_score_sum / (len(query_tokens) * (k1 + 1.0))

    phrase_bonus = 0.0
    if len(query_tokens) >= 2:
        for i in range(len(query_tokens) - 1):
            if f"{query_tokens[i]} {query_tokens[i + 1]}" in lower_chunk:
                phrase_bonus = 0.12
                break

    return min(1.0, round(coverage * 0.62 + saturated_tf * 0.30 + phrase_bonus, 4))


def extract_vocabulary_terms(texts: Iterable[str], limit: int = 200) -> list[str]:
    counts: dict[str, list] = {}
    for text in texts:
        for raw in re.findall(r"[A-Za-z][A-Za-z0-9-]{2,}", text):
            lower = raw.lower()
            if lower in STOP_WORDS or len(lower) < 3:
                continue
            if lower in counts:
                counts[lower][1] += 1
                if counts[lower][0] == lower and raw != lower:
                    counts[lower][0] = raw
            else:
                counts[lower] = [raw, 1]

    ranked = sorted(
        counts.values(),
        key=lambda item: (1 if item[0] != item[0].lower() else 0, item[1]),
        reverse=True,
    )
    return [item[0] for item in ranked[:limit]]


def has_meaningful_query_change(original: str, corrected: str) -> bool:
    norm = lambda s: re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", s.lower())).strip()
    a, b = norm(original), norm(corrected)
    return bool(b) and a != b


def correct_query_with_vocabulary(query: str, vocabulary: list[str]) -> tuple[str, bool]:
    trimmed = query.strip()
    if not trimmed or not vocabulary:
        return trimmed, False

    vocab_lower: dict[str, str] = {}
    for term in vocabulary:
        low = term.lower()
        if low not in vocab_lower:
            vocab_lower[low] = term

    def replace_token(match: re.Match[str]) -> str:
        token = match.group(0)
        low = token.lower()
        if len(low) < 4 or low in STOP_WORDS or low in vocab_lower:
            return token
        best_term: Optional[str] = None
        best_sim = 0.0
        for cand_low, cand_display in vocab_lower.items():
            sim = find_fuzzy_term_similarity(low, cand_low)
            if sim > best_sim:
                best_sim = sim
                best_term = cand_display
        return best_term if best_term and best_sim >= 0.72 else token

    resolved = re.sub(r"[A-Za-z][A-Za-z0-9-]*", replace_token, trimmed).strip()
    return resolved, has_meaningful_query_change(trimmed, resolved)


def is_not_found_answer(answer: str) -> bool:
    normalized = answer.strip().lower()
    return (
        "couldn't find this in the uploaded documents" in normalized
        or "could not find this in the uploaded documents" in normalized
    )


def extract_cited_indices(answer: str, max_index: int) -> list[int]:
    indices: set[int] = set()
    for match in re.finditer(r"\[(\d+(?:\s*,\s*\d+)*)\]", answer):
        for part in match.group(1).split(","):
            n = int(part.strip())
            if 1 <= n <= max_index:
                indices.add(n)
    return sorted(indices)


def build_snippet(content: str, max_length: int = 340) -> str:
    compact = re.sub(r"\s+", " ", content).strip()
    if len(compact) <= max_length:
        return compact
    sliced = compact[:max_length]
    last_space = sliced.rfind(" ")
    return f"{(sliced[:last_space] if last_space > max_length * 0.6 else sliced).strip()}..."


def build_context_prompt(
    chunks: list[RankedChunk],
    question: str,
    interpreted_query: Optional[str] = None,
) -> str:
    numbered_blocks = [
        f"[{idx + 1}] Source: {chunk.filename} (Page {chunk.page_number}, Chunk {chunk.chunk_index + 1})\n{chunk.content}"
        for idx, chunk in enumerate(chunks)
    ]
    numbered_context = "\n\n---\n\n".join(numbered_blocks)

    if interpreted_query and interpreted_query.strip() and interpreted_query.strip() != question.strip():
        q_block = (
            f"ORIGINAL USER QUESTION (may contain spelling mistakes):\n{question}\n\n"
            f"RESOLVED NEAREST MEANING:\n{interpreted_query}"
        )
    else:
        q_block = f"USER QUESTION:\n{question}"

    return (
        f"NUMBERED CONTEXT:\n\n{numbered_context}\n\n"
        f"{q_block}\n\n"
        "INSTRUCTIONS:\n"
        "- Answer the user's intended question strictly using ONLY the numbered context above.\n"
        "- Attach inline citations like [1] or [2] immediately after every factual claim.\n"
        f'- If the context does not directly answer the intended question, respond verbatim with: "{NOT_FOUND_RESPONSE}"'
    )


def build_citations_from_answer(
    answer: str,
    chunks: list[RankedChunk],
) -> tuple[list[dict], float]:
    if not chunks or is_not_found_answer(answer):
        return [], 0.0

    cited = extract_cited_indices(answer, len(chunks))
    target_indices = cited if cited else list(range(1, min(3, len(chunks)) + 1))

    citations = []
    for one_based in target_indices:
        chunk = chunks[one_based - 1]
        citations.append(
            {
                "index": one_based,
                "docId": chunk.doc_id,
                "filename": chunk.filename,
                "page": chunk.page_number,
                "chunkIndex": chunk.chunk_index,
                "snippet": build_snippet(chunk.content),
                "score": chunk.score,
                "semanticScore": chunk.semantic_score,
                "keywordScore": chunk.keyword_score,
            }
        )

    avg_score = sum(c["score"] for c in citations) / max(1, len(citations))
    factor = 1.0 if cited else 0.78
    confidence = round(min(0.99, avg_score * factor), 2)
    return citations, confidence
