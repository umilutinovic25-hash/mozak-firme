"""Fingerprint of everything an eval answer depends on: answer-path code, DocuMind, corpus, eval cases and grading.

eval/run.py stores it in eval/rezultat.json and eval/gate.py recomputes it, so a result from older code fails the gate.
The server reports its own (from startup) in /api/info, so run.py refuses to grade a server still running old code.
Unrelated modules (bot, MCP, insights UI) are left out on purpose: changing them does not need a new eval run.
"""
from __future__ import annotations

import hashlib
import os

ANSWER_FILES = ("brain/core.py", "brain/sources.py", "brain/ranges.py",
                "eval/pitanja.json", "eval/grading.py", "eval/run.py")
SKIP = {"originali", "__pycache__", ".DS_Store"}


def _files(root: str, documind: str) -> list[tuple[str, str]]:
    out = [(f, os.path.join(root, f)) for f in ANSWER_FILES]
    for base, label in ((os.path.join(root, "corpus"), "corpus"), (os.path.join(documind, "app"), "documind")):
        for d, dirs, names in os.walk(base):
            dirs[:] = sorted(x for x in dirs if x not in SKIP)
            for n in sorted(names):
                if n not in SKIP and not n.endswith(".pyc"):
                    p = os.path.join(d, n)
                    out.append((label + "/" + os.path.relpath(p, base), p))
    return out


def compute(root: str, documind: str) -> str:
    h = hashlib.sha256()
    for label, path in _files(root, documind):
        h.update(label.encode() + b"\0")
        try:
            with open(path, "rb") as f:
                h.update(f.read())
        except FileNotFoundError:
            h.update(b"<nema>")
        h.update(b"\0")
    return h.hexdigest()[:16]


def current() -> str:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return compute(root, os.path.expanduser(os.getenv("DOCUMIND_PATH", "~/documind")))
