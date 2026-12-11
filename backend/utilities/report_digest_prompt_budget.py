"""Report what the configured digest calls cost before any article is added."""

from __future__ import annotations

import argparse
import json
import logging
from collections.abc import Mapping
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request

from idhazh import config
from idhazh.classify import calls
from idhazh.classify.dag import response_tokens, summary_reply_budget
from idhazh.classify.plan_visual_request import chart_capabilities
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.llm.server import (
    ProbeRefusedError,
    caches_the_prompt,
    derive_turn_markers,
    props,
    request_payload,
    request_timeout_seconds,
    resolve_endpoint,
    tokenize_url,
)
from idhazh.open_without_proxy import open_without_proxy

LOG = logging.getLogger(__name__)


def _tokenized_prompt_length(prompt: str, *, endpoint: str, timeout: float) -> int:
    # Count the reconstructed chat scaffold, including its template control tokens.
    outbound = Request(
        tokenize_url(endpoint),
        data=json.dumps({"content": prompt, "add_special": True, "parse_special": True}).encode(
            "utf-8"
        ),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with open_without_proxy(outbound, timeout=timeout) as response:
        body = json.load(response)
    tokens = body.get("tokens") if isinstance(body, dict) else None
    if not isinstance(tokens, list) or not tokens or any(
        type(token) is not int or token < 0 for token in tokens
    ):
        raise ValueError("the tokenizer did not return token IDs for the rendered prompt")
    return len(tokens)


def report_call_budget(
    variant: str,
    request: Mapping[str, object],
    *,
    prompt: str,
    model: ModelEntry,
    endpoint: str,
    context_window: int,
    nominal_article_tokens: int,
) -> None:
    """Count one rendered request against its receiving model, without decoding it."""
    reply_limit = response_tokens(request)
    input_tokens = _tokenized_prompt_length(
        prompt, endpoint=endpoint, timeout=request_timeout_seconds(model)
    )
    remaining = context_window - input_tokens - reply_limit
    allowance_fits = nominal_article_tokens <= remaining
    LOG.log(
        logging.INFO if allowance_fits else logging.WARNING,
        "digest_prompt_budget variant=%s model=%s scaffold_input_tokens=%d reply_limit_tokens=%d "
        "context_window_tokens=%d remaining_article_tokens=%d nominal_article_tokens=%d%s",
        variant, model.id, input_tokens, reply_limit, context_window, remaining,
        nominal_article_tokens,
        "" if allowance_fits else " warning=nominal_article_allowance_does_not_fit",
    )


def report_digest_budgets(settings: config.Settings) -> None:
    app = settings.app
    model = settings.models.summarizer
    endpoint = resolve_endpoint(app.model_server.base_url)
    timeout = request_timeout_seconds(model)
    generation = props(endpoint, timeout=timeout).get("default_generation_settings")
    context_window = generation.get("n_ctx") if isinstance(generation, dict) else None
    if type(context_window) is not int or context_window < 1:
        raise ProbeRefusedError("the server did not report its slot context window")
    markers = derive_turn_markers(endpoint, entry=model, timeout=timeout)
    budget = summary_reply_budget(
        0, server=model.server, sampling=model.sampling, thinking_close=markers.thinking_close,
    )
    if budget is None:
        raise ProbeRefusedError("the Digest summary answer does not fit even without an article")
    summary = calls.build_digest_summary_request(
        "", "", settings=settings, markers=markers, budget=budget,
    )
    report_call_budget(
        "summary_only",
        summary.body,
        prompt=summary.rendered_prompt,
        model=model,
        endpoint=endpoint,
        context_window=context_window,
        nominal_article_tokens=app.extract.truncation_cap_tokens,
    )
    if forms := chart_capabilities(app.visuals):
        visual_user = calls.visual_user_turn(
            forms, (), prompt_files=app.prompt_files, config_dir=settings.config_dir,
        )
        messages = summary.body["messages"]
        request = request_payload(
            model_id=model.id,
            system=messages[0]["content"],
            history=[messages[1], {"role": "assistant", "content": "{}"}],
            user=visual_user,
            output_schema=calls.visual_plan_schema(forms=forms),
            sampling=model.sampling,
            markers=markers,
            cache_prompt=caches_the_prompt(model.server),
        )
        visual_prompt = (
            markers.conversation(system=messages[0]["content"], user=messages[1]["content"])
            + markers.turn("assistant", "{}")
            + markers.turn("user", visual_user)
            + markers.opening()
        )
        report_call_budget(
            "visual_plan",
            request,
            prompt=visual_prompt,
            model=model,
            endpoint=endpoint,
            context_window=context_window,
            nominal_article_tokens=app.extract.truncation_cap_tokens,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-root", type=Path, default=Path("config"))
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        report_digest_budgets(config.load(args.config_root))
    except (OSError, HTTPException, ValueError, KeyError, ProbeRefusedError) as error:
        # A server or renderer error can quote its input. Log only the failure type.
        LOG.warning("digest_prompt_budget_unavailable error_type=%s", type(error).__name__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
