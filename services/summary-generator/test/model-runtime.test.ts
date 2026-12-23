/** Prove that model declarations and native answer parsing remain independent of model names. */
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { THINKING_SWITCH_KEY } from "@idhazh/common-contracts/reasoning-request-fields";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { stageCandidateConfig } from "../../llama-serving/src/stage-candidate-config.js";
import { loadModelRuntime } from "../src/config/load-model-runtime.js";
import { buildModelRequest, readModelContent } from "../src/services/model-request.service.js";
import { SUMMARY_RESPONSE_FORMAT } from "../src/schemas/declare-summary-response-format.js";
import {
  committedConfig, readJson, readRecordedBinding, readRecordedRuntime, withConfig, writeEntry, type RecordedNativeReply,
} from "./model-recordings.js";

test("a previously unseen declaration supplies all sampling and template values", { timeout: 120000 }, () =>
  withConfig(async (root, entry) => {
    entry.id = "independent-substitution";
    entry.arch = "previously-unseen-architecture";
    entry.thinking_close = "[/analysis]";
    entry.chat_template_kwargs = { response_style: "concise", nested_option: { level: 2 } };
    entry.reasoning_delimiters = ["[analysis]", "[/analysis]"];
    entry.request_timeout_minutes = 0.25;
    entry.sampling = { temperature: 0.73, top_p: 0.61, max_tokens: 123, xtc_probability: 0.42 };
    writeEntry(root, entry);
    const binding = await readRecordedBinding(root);
    const runtime = await loadModelRuntime(binding, root);
    const request = buildModelRequest(runtime, "System instruction", "Article text", SUMMARY_RESPONSE_FORMAT);
    assert.equal(request.model, entry.id);
    for (const [key, value] of Object.entries(entry.sampling)) {
      assert.deepEqual((request as Record<string, unknown>)[key], value);
    }
    assert.equal(THINKING_SWITCH_KEY, "enable_thinking");
    assert.deepEqual(request.chat_template_kwargs, { ...entry.chat_template_kwargs, enable_thinking: true });
    assert.deepEqual(runtime.reasoning_delimiters, entry.reasoning_delimiters);
    assert.equal(binding.timeout_ms, 15_000);
    assert.deepEqual(request.messages, [
      { role: "system", content: "System instruction" }, { role: "user", content: "Article text" },
    ]);
    assert.deepEqual(request.response_format, SUMMARY_RESPONSE_FORMAT);
    assert.equal(request.stream, false);
    entry.sampling.temperature = 0.5;
    writeEntry(root, entry);
    await assert.rejects(() => loadModelRuntime(binding, root), /observation does not match/);
  }));

test("every template is asked for thinking through llama-server's own switch, and a file still naming one is refused", { timeout: 120000 }, () =>
  withConfig(async (root, entry) => {
    entry.chat_template_kwargs = {};
    entry.reasoning_delimiters = null;
    for (const [close, thinking] of [["[/analysis]", true], [null, false]] as const) {
      entry.thinking_close = close;
      writeEntry(root, entry);
      assert.deepEqual((await readRecordedRuntime(root)).request.chat_template_kwargs, { enable_thinking: thinking });
    }
    entry.thinking_kwarg = "reasoning_mode";
    writeEntry(root, entry);
    await assert.rejects(() => readRecordedRuntime(root), /thinking_kwarg/);
  }));

test("native controls cannot overwrite this caller's messages or decoding control", { timeout: 120000 }, () =>
  withConfig(async (root, entry) => {
    for (const key of ["messages", "response_format", "model", "stream", "chat_template_kwargs"]) {
      entry.sampling = { [key]: {} };
      writeEntry(root, entry);
      await assert.rejects(() => readRecordedRuntime(root), new RegExp(key));
    }
    entry.sampling = { not_a_serving_control: 1 };
    writeEntry(root, entry);
    const runtime = await readRecordedRuntime(root);
    assert.throws(() => buildModelRequest(runtime, "system", "article", { type: "json_object" }), /INVALID_REQUEST/);
  }));

test("the scratch candidate changes the pointer and trial root, not committed controls or preset bytes", () =>
  withConfig(async root => {
    const configRoot = join(root, "config");
    const modelsFile = "models/independent-substitution.json";
    mkdirSync(join(configRoot, "models"), { recursive: true });
    const app = readJson<{ models_file: string; run: Record<string, unknown> }>("config/idhazh.json");
    writeFileSync(join(configRoot, "idhazh.json"), JSON.stringify(app));
    copyFileSync(join(committedConfig, "llama-serving.json"), join(configRoot, "llama-serving.json"));
    copyFileSync(join(root, modelsFile), join(configRoot, modelsFile));
    await assert.rejects(() => stageCandidateConfig(root, modelsFile, "../production"));
    await stageCandidateConfig(root, modelsFile, "pipeline-tests");
    const scratch = join(root, "backend/var/candidate-config");
    assert.deepEqual(JSON.parse(readFileSync(join(scratch, "idhazh.json"), "utf8")), {
      ...app, models_file: modelsFile, run: { ...app.run, trial_state_dirname: "pipeline-tests" },
    });
    assert.deepEqual(readFileSync(join(scratch, modelsFile)), readFileSync(join(configRoot, modelsFile)));
    assert.equal(existsSync(join(scratch, "llama-serving.json")), false);
    assert.equal(existsSync(join(scratch, app.models_file)), false);
    assert.equal((await readServingPreset({ configRoot: scratch, authorityRoot: configRoot })).models_file, modelsFile);
    assert.deepEqual(JSON.parse(readFileSync(join(configRoot, "idhazh.json"), "utf8")), app);
  }));

test("a scratch preset cannot change the committed native origin or application reasoning switch", () =>
  withConfig(async (root, entry) => {
    entry.thinking_close = "</think>";
    writeEntry(root, entry);
    const binding = await readRecordedBinding(root);
    const app = JSON.parse(readFileSync(join(root, "idhazh.json"), "utf8"));
    const authorityRoot = join(root, "authority");
    mkdirSync(authorityRoot);
    copyFileSync(join(committedConfig, "llama-serving.json"), join(authorityRoot, "llama-serving.json"));
    writeFileSync(join(authorityRoot, "idhazh.json"), JSON.stringify({ ...app, summarizer_reasoning: { mode: "off" } }));
    writeFileSync(join(root, "idhazh.json"), JSON.stringify({ ...app, summarizer_reasoning: { mode: "on" } }));
    const runtime = await loadModelRuntime(binding, root, authorityRoot);
    assert.equal(runtime.request.chat_template_kwargs?.enable_thinking, false);
    writeFileSync(join(root, "idhazh.json"), JSON.stringify({ ...app, model_server: { base_url: "http://127.0.0.1:7654" } }));
    await assert.rejects(() => loadModelRuntime(binding, root, authorityRoot), /cannot change the committed model server address/);
  }));

test("recorded replies use the native reasoning channel before explicit inline delimiters", () => {
  const split = readJson<RecordedNativeReply>("tests/fixtures/completions/reasoning-channel.json");
  const inline = readJson<RecordedNativeReply>("tests/fixtures/completions/reasoned-anyway.json");
  const declared = { reasoning_delimiters: ["<think>", "</think>"] as [string, string] };
  assert.equal(readModelContent(split, declared), split.choices[0].message.content);
  assert.equal(readModelContent(inline, { reasoning_delimiters: null }), inline.choices[0].message.content);
  assert.equal(JSON.parse(readModelContent(inline, declared)).title,
    "Example Lab publishes smaller inference model under a permissive licence");
  const emptyChannel = structuredClone(inline);
  emptyChannel.choices[0].message.reasoning_content = "";
  assert.equal(readModelContent(emptyChannel, declared), readModelContent(inline, declared));
  assert.equal(emptyChannel.choices[0].message.content, inline.choices[0].message.content);
  assert.equal(readModelContent(
    readJson<RecordedNativeReply>("tests/fixtures/completions/misfiled-into-reasoning.json"), declared,
  ), "");
  const quoted = '{"summary": "The article quotes <think> as ordinary text."}';
  assert.equal(readModelContent({ choices: [{ message: { content: quoted } }] }, declared), quoted);
  assert.throws(() => readModelContent({
    choices: [{ message: { content: "<think>unfinished" } }],
  }, declared), /unfinished reasoning block/);
});
