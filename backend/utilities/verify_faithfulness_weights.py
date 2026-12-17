"""Does an ONNX model graph contain exactly the official floating-point weights?"""

import hashlib
from collections import defaultdict
from pathlib import Path

import numpy as np
import onnx
from numpy.typing import NDArray
from safetensors import safe_open

WeightFingerprint = tuple[tuple[int, ...], bytes]


def _fingerprint(weight: NDArray[np.float32]) -> WeightFingerprint:
    if weight.dtype != np.float32:
        raise ValueError("Faithfulness weights must use the publisher's FP32 precision")
    return weight.shape, hashlib.sha256(np.ascontiguousarray(weight)).digest()


def verify_faithfulness_weights(graph: Path, checkpoint: Path) -> None:
    converted = onnx.load(graph, load_external_data=False)
    if (
        converted.functions
        or converted.training_info
        or converted.graph.sparse_initializer
        or any(
            node.domain
            or any(
                attribute.type in (
                    onnx.AttributeProto.GRAPH,
                    onnx.AttributeProto.GRAPHS,
                    onnx.AttributeProto.SPARSE_TENSOR,
                    onnx.AttributeProto.SPARSE_TENSORS,
                )
                or onnx.external_data_helper.uses_external_data(attribute.t)
                or any(
                    onnx.external_data_helper.uses_external_data(item)
                    for item in attribute.tensors
                )
                for attribute in node.attribute
            )
            for node in converted.graph.node
        )
        or any(
            onnx.external_data_helper.uses_external_data(weight)
            for weight in converted.graph.initializer
        )
    ):
        raise ValueError("The converted graph must contain only standard, self-contained ONNX")
    onnx.checker.check_model(converted)
    by_weight: dict[WeightFingerprint, set[str]] = defaultdict(set)
    with safe_open(checkpoint, framework="numpy") as original:
        for name in original.keys():
            weight = original.get_tensor(name)
            by_weight[_fingerprint(weight)].add(name)
            if weight.ndim == 2:
                by_weight[_fingerprint(weight.T)].add(name)
        matched: set[str] = set()
        for initializer in converted.graph.initializer:
            names = by_weight.get(_fingerprint(onnx.numpy_helper.to_array(initializer)), set())
            if len(names) != 1 or not names.isdisjoint(matched):
                raise ValueError("A converted initializer does not identify one original weight")
            matched.update(names)
        if not matched or matched != set(original.keys()):
            raise ValueError("The converted graph does not contain all original weights")
