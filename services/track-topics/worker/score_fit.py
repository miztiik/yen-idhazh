"""How good is one fitted topic model, measured on its own stories?"""

from __future__ import annotations

import numpy as np
from gensim.corpora import Dictionary
from gensim.models.coherencemodel import CoherenceModel
from hdbscan.validity import validity_index
from sklearn.metrics import silhouette_score


def score_fit(reduced, labels, documents, analyzer, topic_words):
    """Silhouette and DBCV on the clustering projection, C_v on the topic words."""
    labels = np.asarray(labels)
    clustered = labels >= 0
    separable = len(set(labels[clustered].tolist())) >= 2
    silhouette = None
    dbcv = None
    if separable:
        silhouette = float(silhouette_score(reduced[clustered], labels[clustered]))
        dbcv = float(validity_index(reduced.astype(np.float64), labels, metric="euclidean"))
    # Coherence reads documents the way the keywords were counted, so phrases are found.
    tokens = [analyzer(document) for document in documents]
    dictionary = Dictionary(tokens)
    words = [[word for word in topic if word in dictionary.token2id] for topic in topic_words]
    words = [topic for topic in words if len(topic) >= 2]
    coherence = None
    if words:
        model = CoherenceModel(
            topics=words, texts=tokens, dictionary=dictionary, coherence="c_v", processes=1
        )
        coherence = float(model.get_coherence())
    return {
        "silhouette": finite(silhouette),
        "dbcv": finite(dbcv),
        "coherence_cv": finite(coherence),
    }


def finite(value):
    return value if value is not None and np.isfinite(value) else None
