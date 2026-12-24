"""Fit one BERTopic model over precomputed story vectors.

The parent process embeds every text. Protocol: one JSON request on stdin, then
for each {"embed": [...]} line this process writes, one {"vectors": [...]} line
back on stdin, until a {"result": ...} or {"error": ...} line ends the exchange.
"""

from __future__ import annotations

import json
import sys
import traceback
from pathlib import Path

PROTOCOL = sys.stdout
sys.stdout = sys.stderr  # Library output must never reach the protocol pipe.

import numpy as np  # noqa: E402
from bertopic import BERTopic  # noqa: E402
from bertopic.backend import BaseEmbedder  # noqa: E402
from bertopic.representation import KeyBERTInspired, MaximalMarginalRelevance  # noqa: E402
from bertopic.vectorizers import ClassTfidfTransformer  # noqa: E402
from hdbscan import HDBSCAN  # noqa: E402
from sklearn.feature_extraction.text import CountVectorizer  # noqa: E402
from umap import UMAP  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from score_fit import score_fit  # noqa: E402


def send(message):
    PROTOCOL.write(json.dumps(message) + "\n")
    PROTOCOL.flush()


def receive():
    line = sys.stdin.readline()
    if not line:
        raise RuntimeError("The parent closed the protocol pipe")
    return json.loads(line)


class ParentEmbedder(BaseEmbedder):
    """Look up known vectors and ask the parent process for the rest."""

    def __init__(self, known):
        super().__init__()
        self.known = known

    def embed(self, documents, verbose=False):
        texts = [documents] if isinstance(documents, str) else [str(text) for text in documents]
        missing = [text for text in dict.fromkeys(texts) if text not in self.known]
        if missing:
            send({"embed": missing})
            vectors = receive()["vectors"]
            if len(vectors) != len(missing):
                raise RuntimeError("The parent returned the wrong number of vectors")
            self.known.update(
                (text, np.asarray(vector, dtype=np.float32))
                for text, vector in zip(missing, vectors, strict=True)
            )
        return np.vstack([self.known[text] for text in texts])


class FixedReduction:
    """Hand BERTopic the one UMAP projection every clustering variant shares."""

    def __init__(self, reduced):
        self.reduced = reduced

    def fit(self, embeddings, y=None):
        return self

    def transform(self, embeddings):
        if len(embeddings) != len(self.reduced):
            raise RuntimeError("The projection was computed for another input")
        return self.reduced


def clusterer(params, base):
    return HDBSCAN(
        min_cluster_size=params["min_cluster_size"],
        min_samples=params["min_samples"],
        metric=base["metric"],
        cluster_selection_method=base["cluster_selection_method"],
        prediction_data=True,
        gen_min_span_tree=True,
    )


def describe(model, params):
    labels = np.asarray(model.labels_)
    sizes = [int((labels == label).sum()) for label in set(labels.tolist()) if label >= 0]
    validity = float(model.relative_validity_)
    return {
        "min_cluster_size": params["min_cluster_size"],
        "min_samples": params["min_samples"],
        "topics": len(sizes),
        "outlier_share": float((labels == -1).mean()),
        "largest_share": max(sizes, default=0) / len(labels),
        "relative_validity": validity if np.isfinite(validity) else None,
    }


def build_vectorizer(documents, settings):
    # BERTopic counts one joined document per topic, so a min_df there would drop every
    # single-topic term. The frequency floor is applied over stories, and the vectorizer gets
    # the resulting vocabulary.
    shared = {
        "stop_words": settings["stop_words"],
        "ngram_range": (settings["ngram_min"], settings["ngram_max"]),
        "token_pattern": settings["token_pattern"],
    }
    vocabulary = CountVectorizer(min_df=settings["min_df"], **shared).fit(documents).vocabulary_
    return CountVectorizer(vocabulary=vocabulary, **shared)


def fit(request):
    documents = json.loads(Path(request["documents_file"]).read_text(encoding="utf-8"))
    vectors = np.fromfile(request["vectors_file"], dtype=np.float32)
    vectors = vectors.reshape(len(documents), request["dimensions"])
    settings = request["topics"]
    words = settings["keywords"]
    reduced = UMAP(**settings["umap"]).fit_transform(vectors)
    sweep = [
        describe(clusterer(params, settings["hdbscan"]).fit(reduced), params)
        for params in settings["sweep"]
    ]
    model = BERTopic(
        language="multilingual",  # "english" strips hyphens and accents before counting terms.
        embedding_model=ParentEmbedder(dict(zip(documents, vectors, strict=True))),
        umap_model=FixedReduction(reduced),
        hdbscan_model=clusterer(settings["hdbscan"], settings["hdbscan"]),
        vectorizer_model=build_vectorizer(documents, settings["vectorizer"]),
        ctfidf_model=ClassTfidfTransformer(**settings["ctfidf"]),
        # Passed as a list: a lone KeyBERTInspired reads representative vectors by the wrong
        # index in 0.17.
        representation_model=[
            KeyBERTInspired(
                top_n_words=words["top_n"],
                nr_repr_docs=words["representative_docs"],
                nr_candidate_words=words["candidates"],
            ),
            MaximalMarginalRelevance(diversity=words["mmr_diversity"], top_n_words=words["top_n"]),
        ],
        top_n_words=words["top_n"],
        calculate_probabilities=False,
    )
    topics, probabilities = model.fit_transform(documents, embeddings=vectors)
    model.save(
        request["model_dir"],
        serialization="safetensors",
        save_ctfidf=True,
        save_embedding_model=False,
    )
    main = describe(model.hdbscan_model, settings["hdbscan"])
    keywords = {
        str(topic): [[term, float(score)] for term, score in (model.get_topic(topic) or []) if term]
        for topic in sorted({int(topic) for topic in topics})
        if topic >= 0
    }
    position = {document: index for index, document in enumerate(documents)}
    representative_docs = model.get_representative_docs() or {}
    return {
        "topics": [int(topic) for topic in topics],
        "probabilities": [float(np.clip(value, 0.0, 1.0)) for value in probabilities],
        "keywords": keywords,
        "representatives": {
            topic: [position[doc] for doc in representative_docs.get(int(topic), [])]
            for topic in keywords
        },
        "scores": score_fit(
            reduced,
            model.hdbscan_model.labels_,
            documents,
            model.vectorizer_model.build_analyzer(),
            [[term for term, _ in terms[: words["top_n"]]] for terms in keywords.values()],
        ),
        "sweep": [main, *sweep],
    }


def main():
    try:
        send({"result": fit(receive())})
    except Exception as error:  # The parent needs a closed failure; the log keeps the detail.
        traceback.print_exc()
        send({"error": type(error).__name__})
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
