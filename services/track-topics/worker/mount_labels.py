"""Write topic names into a saved BERTopic model, so anyone who loads it sees them.

One JSON request on stdin names the model folder and a label per topic id; one
{"result": ...} or {"error": ...} line answers it.
"""

from __future__ import annotations

import json
import sys
import traceback

PROTOCOL = sys.stdout
sys.stdout = sys.stderr  # Library output must never reach the protocol pipe.


def mount(request):
    from bertopic import BERTopic

    model = BERTopic.load(request["model_dir"])
    model.set_topic_labels({int(topic): label for topic, label in request["labels"].items()})
    model.save(
        request["model_dir"],
        serialization="safetensors",
        save_ctfidf=True,
        save_embedding_model=False,
    )
    return {"labelled": len(request["labels"])}


def main():
    try:
        PROTOCOL.write(json.dumps({"result": mount(json.loads(sys.stdin.readline()))}) + "\n")
    except Exception as error:  # The parent needs a closed failure; the log keeps the detail.
        traceback.print_exc()
        PROTOCOL.write(json.dumps({"error": type(error).__name__}) + "\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
