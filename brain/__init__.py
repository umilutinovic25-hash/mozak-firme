"""Mozak firme: company knowledge assistant built on the DocuMind RAG core."""
import os
import sys

# DocuMind is reused as a library (retrieval, abstention, cited answers, verification),
# not copied. Point DOCUMIND_PATH elsewhere if the repo lives in another folder.
_DOCUMIND = os.path.expanduser(os.getenv("DOCUMIND_PATH", "~/documind"))
if _DOCUMIND not in sys.path:
    sys.path.append(_DOCUMIND)  # appended so our own packages (tests/) are never shadowed
