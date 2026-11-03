import os
import shutil

import pytest

os.environ["MOZAK_NO_AUTOLOAD"] = "1"

from brain.core import Brain  # noqa: E402
from app.providers import EchoLLM, HashEmbedder  # noqa: E402  (DocuMind test doubles)
from app.rag import Rag  # noqa: E402

CORPUS = os.path.join(os.path.dirname(os.path.dirname(__file__)), "corpus")


class FakeJson:
    def __init__(self, reply=None, fail=False):
        self.reply, self.fail, self.prompts = reply, fail, []

    def complete_json(self, prompt):
        self.prompts.append(prompt)
        if self.fail:
            raise RuntimeError("model down")
        return self.reply


@pytest.fixture
def corpus(tmp_path):
    dst = tmp_path / "corpus"
    shutil.copytree(CORPUS, dst)
    return str(dst)


@pytest.fixture
def brain(corpus):
    b = Brain(Rag(HashEmbedder(), EchoLLM(), min_score=0.0), corpus, FakeJson(fail=True))
    b.load()
    return b
