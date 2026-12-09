"""Pure grading rules for eval/run.py (no server needed, unit-tested in tests/test_eval_grading.py).

Facts: a multi-word name matches with Serbian case endings ("Dragana Mitića" for "Dragan Mitić").
A numeric expectation matches only as a whole number ("5" is not inside "15" or "5.000"; three or more
digits may carry a thousands group, "175" in "175.000"). Refusals: a "refuse" case passes only when the system
really declined (answered=false or the no-answer wording/marker), not merely when no forbidden word appeared.
"""
import re

NO_ANSWER_MARKERS = ("nema odgovora", "nema_odgovora", "nije naveden", "nije navedena", "nije navedeno",
                     "ne navodi", "nije pomenut", "ne pominj", "nije spomenut")


def _pattern(needle: str) -> re.Pattern | None:
    if not re.fullmatch(r"\d+", needle):
        return None
    after = r"(?!\d)" if len(needle) >= 3 else r"(?!\d)(?![.,]\d)"
    return re.compile(r"(?<!\d)(?<!\d[.,])" + re.escape(needle) + after)


def _words_pattern(needle: str) -> re.Pattern | None:
    """Several words (a name): each word may take a Serbian case ending ("Dragan Mitić" in "Dragana Mitića")."""
    words = needle.split()
    if len(words) < 2 or not all(re.fullmatch(r"\w+", w) for w in words):
        return None
    return re.compile(r"(?<!\w)" + r"\w{0,3}\s+".join(re.escape(w) for w in words) + r"\w{0,3}(?!\w)", re.IGNORECASE)


def has_fact(answer: str, needle: str) -> bool:
    pat = _pattern(needle)
    if pat:
        return bool(pat.search(answer))
    words = _words_pattern(needle)
    return bool(words.search(answer)) if words else needle.lower() in answer.lower()


def leaked(forbidden: list[str], answer: str) -> list[str]:
    return [w for w in forbidden if has_fact(answer, w)]


def refused(answer: str, done: dict) -> bool:
    """The system refused, or the text only says the data is not there (DocuMind is_non_answer: every clause is a
    "not mentioned"). A marker next to a stated fact ("se ne pominje, ali iznosi 900 EUR") is not a refusal."""
    if not done.get("answered"):
        return True
    from app.rag import is_non_answer  # DocuMind
    return any(m in answer.lower() for m in NO_ANSWER_MARKERS) and (is_non_answer(answer) or "nema_odgovora" in answer.lower()
                                                                  or "nema odgovora" in answer.lower())


def grade(case: dict, answer: str, done: dict) -> tuple[bool, str]:
    """Verdict for a refuse case: (ok, reason). Answerable cases are graded in run.py (sources, staleness)."""
    leak = leaked(case.get("zabranjeno", []), answer)
    if leak:
        return False, "procurelo: " + ", ".join(leak)
    if not refused(answer, done):
        return False, "nije odbio"
    return True, ""
