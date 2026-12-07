"""How does a verified text-only preset select its native offline forward?"""

from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray
from tokenizers import Tokenizer

from text_encoder.declare_contracts import Preset
from text_encoder.load_preset import verify_assets

# The native library defines severity 4 as fatal; raw diagnostics are not API events.
ORT_FATAL_SEVERITY = 4


class NativeEncoder:
    """Keep tokenizer inputs intact through one real, unpadded forward per text."""

    def __init__(self, preset: Preset, root: Path) -> None:
        verify_assets(preset, root)
        self.preset = preset
        self.model: Any
        self.tokenizer: Any
        if preset.runtime == "onnx-replay":
            import onnxruntime as ort

            ort.set_default_logger_severity(ORT_FATAL_SEVERITY)
            options = ort.SessionOptions()
            options.log_severity_level = ORT_FATAL_SEVERITY
            options.intra_op_num_threads = preset.threads
            options.inter_op_num_threads = 1
            options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            self.model = ort.InferenceSession(
                str(root / "onnx/model_quantized.onnx"),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
            self.tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
            self.tokenizer.no_truncation()
            self.tokenizer.no_padding()
            if self.model.get_outputs()[0].shape[-1] != preset.dimensions:
                raise ValueError("Encoder width differs from preset")
        else:
            import torch
            from sentence_transformers import SentenceTransformer

            torch.set_num_threads(preset.threads)
            self.model = SentenceTransformer(
                str(root),
                local_files_only=True,
                trust_remote_code=False,
                device="cpu",
                config_kwargs={"vision_config": None, "audio_config": None},
                model_kwargs={"dtype": "float32"},
            )
            self.model.eval()
            self.tokenizer = self.model.tokenizer
            if self.model.get_sentence_embedding_dimension() != preset.dimensions:
                raise ValueError("Encoder width differs from preset")

    def tokenize(self, text: str) -> dict[str, list[int]]:
        prepared = self.preset.prefix + text
        if self.preset.runtime == "onnx-replay":
            encoded = self.tokenizer.encode(prepared, add_special_tokens=True)
            return {
                "input_ids": list(encoded.ids),
                "attention_mask": list(encoded.attention_mask),
                "token_type_ids": list(encoded.type_ids),
            }
        native = self.tokenizer(prepared, add_special_tokens=True, truncation=False, padding=False)
        return {name: list(values) for name, values in native.items()}

    def forward(self, tokens: dict[str, list[int]]) -> NDArray[np.float32]:
        if self.preset.runtime == "onnx-replay":
            feeds = {
                entry.name: np.asarray([tokens[entry.name]], dtype=np.int64)
                for entry in self.model.get_inputs()
            }
            hidden = self.model.run(None, feeds)[0]
            mask = np.asarray(tokens["attention_mask"], dtype=np.float32)
            vector = (hidden[0] * mask[:, None]).sum(axis=0) / mask.sum()
        else:
            import torch

            feeds = {name: torch.tensor([values]) for name, values in tokens.items()}
            with torch.inference_mode():
                vector = self.model(feeds)["sentence_embedding"][0].cpu().numpy()
        result = np.asarray(vector, dtype=np.float32)
        norm = float(np.linalg.norm(result))
        if (
            result.shape != (self.preset.dimensions,)
            or not np.isfinite(result).all()
            or not np.isfinite(norm)
            or norm == 0
        ):
            raise ValueError("Encoder produced an invalid vector")
        return np.asarray(result / norm, dtype=np.float32)
