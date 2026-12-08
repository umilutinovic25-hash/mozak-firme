"""Amount-in-range rule: which row of a range table an amount from the question falls into.

A small model reads "50.000 do 500.000 RSD | Dragan Mitić" and "preko 500.000 RSD | Marko Kovač" and, asked
about 300.000, picks the row with the biggest number. Comparing numbers is not what it is good at, so the
rule does it and hands the model one extra line, stated as a fact next to the table it came from.

Rows are read as a partition: "do X" is (0, X], "X do Y" is (X, Y], "preko X" is (X, ∞). An amount equal
to a boundary therefore belongs to the lower row, the same way "do 50.000" reads in everyday speech.
"""
from __future__ import annotations

import re

_NUM = r"\d{1,3}(?:[. ]\d{3})+|\d+(?:,\d+)?"
_UNIT = r"(?P<unit>hiljad\w*|hilj\.?|miliona?|mil\.?|din\w*|rsd|eur\w*|€|k)"
# a number counts as money when it has a unit, or is grouped/long enough to be an amount on its own
_AMOUNT = re.compile(rf"(?<![\w-])(?P<num>{_NUM})(?:\s*{_UNIT}(?![\w]))?", re.IGNORECASE)


def _to_int(num: str, unit: str | None) -> int | None:
    unit = (unit or "").lower()
    plain = num.replace(".", "").replace(" ", "")
    if "," in plain:
        value = float(plain.replace(",", "."))
    else:
        value = float(plain)
    if unit.startswith("hilj") or unit == "k":
        value *= 1_000
    elif unit.startswith("mil"):
        value *= 1_000_000
    elif not unit and len(plain) < 4:
        return None  # "5 godina", "sprat 4": a bare small number is not an amount
    return int(round(value))


def amounts(text: str) -> list[int]:
    out = []
    for m in _AMOUNT.finditer(text):
        # "10. novembra", "P-101": a number followed by a dot+word is a date/ordinal, handled by the lookbehind
        # above; a bare number needs a unit or four digits to count (see _to_int)
        value = _to_int(m["num"], m["unit"])
        if value is not None:
            out.append(value)
    return out


def _fmt(n: int) -> str:
    return f"{n:,}".replace(",", ".")


_LOW = re.compile(r"^\s*(?:do|ispod|manje od)\s+(?P<hi>.+)$", re.IGNORECASE)
_HIGH = re.compile(r"^\s*(?:preko|iznad|više od|vise od)\s+(?P<lo>.+)$", re.IGNORECASE)
_BETWEEN = re.compile(r"^\s*(?:od\s+)?(?P<lo>.+?)\s+(?:do|-|–|—)\s+(?P<hi>.+)$", re.IGNORECASE)


def _bound(text: str) -> int | None:
    found = amounts(text)
    return found[0] if found else None


def _interval(cell: str) -> tuple[float, float] | None:
    """(low, high] of a first-column cell like "do 50.000 RSD", "50.000 do 500.000 RSD", "preko 500.000 RSD"."""
    if m := _LOW.match(cell):
        hi = _bound(m["hi"])
        return (0, hi) if hi is not None else None
    if m := _HIGH.match(cell):
        lo = _bound(m["lo"])
        return (lo, float("inf")) if lo is not None else None
    if m := _BETWEEN.match(cell):
        lo, hi = _bound(m["lo"]), _bound(m["hi"])
        return (lo, hi) if lo is not None and hi is not None and lo < hi else None
    return None


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _tables(text: str) -> list[list[list[str]]]:
    tables, cur = [], []
    for line in text.splitlines():
        if line.strip().startswith("|"):
            cur.append(_cells(line))
        elif cur:
            tables.append(cur)
            cur = []
    if cur:
        tables.append(cur)
    return tables


def range_notes(question: str, chunk_text: str) -> list[str]:
    """One note per (amount in the question, range table in the chunk) that has a matching row."""
    values = amounts(question)
    if not values:
        return []
    notes = []
    for table in _tables(chunk_text):
        rows = [r for r in table if not all(re.fullmatch(r":?-{2,}:?", c) for c in r if c)]
        if len(rows) < 3:
            continue
        head, body = rows[0], rows[1:]
        spans = [(_interval(r[0]), r) for r in body if r]
        if sum(i is not None for i, _ in spans) < 2:
            continue  # not a range table
        for value in values:
            for interval, row in spans:
                if interval and interval[0] < value <= interval[1]:
                    rest = "; ".join(f"{h}: {c}" for h, c in zip(head[1:], row[1:]) if h and c)
                    notes.append(f"NAPOMENA: iznos {_fmt(value)} RSD spada u red „{row[0]}“ ({head[0]}): {rest}.")
    return notes
