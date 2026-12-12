import unittest

from app.rag_utils import (
    NOT_FOUND_RESPONSE,
    RankedChunk,
    build_citations_from_answer,
    build_context_prompt,
    compute_keyword_score,
    correct_query_with_vocabulary,
    damerau_levenshtein,
    extract_cited_indices,
    extract_vocabulary_terms,
    is_not_found_answer,
)


class TestRagUtils(unittest.TestCase):
    def test_damerau_levenshtein_and_fuzzy_keyword_scoring(self):
        self.assertEqual(damerau_levenshtein("sevrity", "severity"), 1)
        self.assertEqual(damerau_levenshtein("contanment", "containment"), 1)

        score = compute_keyword_score(
            "wat is sevrity 1 contanment sla and exective notifcation?",
            "Severity 1 (Critical): Containment SLA is strictly 15 minutes. Executive leadership notification within 45 minutes.",
        )
        self.assertGreaterEqual(score, 0.5)

        unrelated = compute_keyword_score(
            "how to bke choclate soufle recpe?",
            "Severity 1 (Critical): Containment SLA is strictly 15 minutes.",
        )
        self.assertEqual(unrelated, 0.0)

    def test_vocabulary_correction(self):
        vocab = extract_vocabulary_terms(
            [
                "Meridian Systems Q4 Operations Report: Annual Recurring Revenue and gross margin reached 81.4%."
            ]
        )
        resolved, changed = correct_query_with_vocabulary(
            "what was meridien Q4 revnue and gross mrgin?", vocab
        )
        self.assertTrue(changed)
        self.assertIn("Meridian", resolved)
        self.assertIn("Revenue", resolved)
        self.assertIn("margin", resolved.lower())

    def test_citations_and_refusal_guardrail(self):
        chunks = [
            RankedChunk(
                doc_id=1,
                filename="Acme_Policy.pdf",
                page_number=4,
                chunk_index=2,
                content="Severity 1 containment SLA is strictly 15 minutes.",
                semantic_score=0.88,
                keyword_score=0.82,
                score=0.86,
            )
        ]

        self.assertEqual(extract_cited_indices("SLA is 15 minutes [1] and verified [1, 2].", 1), [1])
        citations, confidence = build_citations_from_answer("Containment SLA is 15 minutes [1].", chunks)
        self.assertEqual(len(citations), 1)
        self.assertEqual(citations[0]["page"], 4)
        self.assertGreater(confidence, 0.8)

        refused_cites, refused_conf = build_citations_from_answer(NOT_FOUND_RESPONSE, chunks)
        self.assertEqual(refused_cites, [])
        self.assertEqual(refused_conf, 0.0)
        self.assertTrue(is_not_found_answer(NOT_FOUND_RESPONSE))

        prompt = build_context_prompt(chunks, "wat is sevrity 1 sla", "What is Severity 1 SLA?")
        self.assertIn("RESOLVED NEAREST MEANING", prompt)
        self.assertIn("Acme_Policy.pdf (Page 4", prompt)


if __name__ == "__main__":
    unittest.main()
