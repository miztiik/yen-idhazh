/** How are saved generation, faithfulness, UniEval, hardware, and server outcomes rendered as escaped Markdown? */
import type { EvaluateFaithfulnessResult, FaithfulnessCallerSettings } from "./contracts/faithfulness-wire.schema";
import { isMeasurementComplete } from "./contracts/summary-eval-artifacts.schema";
import type {
  FaithfulnessScorerEvidence,
  PhaseEvidence,
  PhaseName,
  PipelineError,
  PipelineEvidence,
  UnievalScorerEvidence,
} from "./contracts/summary-eval-artifacts.schema";
import { UNIEVAL_INPUT_SIZE_CODES } from "./contracts/unieval-wire.schema";
import type { UnievalError } from "./contracts/unieval-wire.schema";
import type { ManualInputs } from "./read-dispatch-inputs";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#x27;");
}

function diagnosticText(value: string): string {
  return `<code>${escapeHtml(value.replaceAll(/[\r\n]+/g, " "))}</code>`;
}

export function formatSecondsCeiling(milliseconds: number | null): string {
  if (milliseconds === null) return "Not available";
  const roundedMillis = Math.ceil(milliseconds);
  return (roundedMillis / 1000).toFixed(3);
}

function renderCell(value: unknown): string {
  if (value === null || value === undefined) return "Not available";
  return escapeHtml(String(value)).replaceAll("|", "&#124;").replaceAll("\n", "<br>");
}

function renderTable(
  letter: string,
  headings: readonly string[],
  rows: readonly (readonly unknown[])[],
): string {
  const lines = [
    `**Table ${letter}**`,
    "",
    `| ID | ${headings.join(" | ")} |`,
    `| --- | ${headings.map(() => "---").join(" | ")} |`,
    ...rows.map(
      (row, idx) => `| ${letter}${idx + 1} | ${row.map(renderCell).join(" | ")} |`,
    ),
  ];
  return lines.join("\n");
}

function describePipelineError(
  error: PipelineError,
  task?: PhaseName,
  scorer?: string,
): string {
  const location: string[] = [];
  if (task !== undefined) location.push(task);
  if (scorer !== undefined) location.push(scorer);
  if (error.phase !== task) location.push(error.phase);
  if (error.service !== scorer) location.push(error.service);
  if (error.http_status !== null) location.push(`HTTP ${error.http_status}`);
  const cause = error.source_code !== null ? ` (cause ${error.source_code})` : "";
  return `- ${location.join(" / ")}: ${error.code}${cause} - ${diagnosticText(error.message)}`;
}

function describeEvaluatorStatus(
  status: string | undefined,
  phase: PhaseEvidence | null,
  service: "faithfulness-scorer" | "unieval",
): string {
  if (status !== undefined) return status;
  const failures: PipelineError[] = [];
  if (phase !== null) {
    failures.push(...phase.errors.filter(err => err.service === service));
    for (const api of phase.scorer_apis) {
      if (api.scorer === service) failures.push(...api.errors);
    }
  }
  if (failures.some(err => err.code === "TASK_CANCELLED")) {
    return "Cancelled - no result";
  }
  return failures.length > 0 ? "Failed - no valid result" : "Not run";
}

function describeFaithfulnessSummary(result: EvaluateFaithfulnessResult | null): string {
  if (result === null) return "-";
  const score = result.hhem !== null
    ? `${result.hhem} source support (0-1)`
    : "Score unavailable";
  const windows = result.windows.primary;
  const work = windows !== null
    ? `${windows.scored} / ${windows.planned} source windows complete`
    : "Source windows not planned";
  return `${score}; ${work}`;
}

function describeUnievalInputSize(error: UnievalError): string {
  if (error.code === "WINDOW_BUDGET_INSUFFICIENT") {
    return "Window geometry; no oversized-input measurement";
  }
  if (!UNIEVAL_INPUT_SIZE_CODES.has(error.code)) {
    return "-";
  }
  if (error.input_tokens === null || error.allowed_tokens === null) {
    return "Not recorded";
  }
  return `Index ${error.index}: ${error.input_tokens} input / ${error.allowed_tokens} allowed (${error.input_tokens - error.allowed_tokens} over)`;
}

function buildModelConfigurationRows(
  evidence: PipelineEvidence,
  faithfulnessSettings: FaithfulnessCallerSettings,
): (readonly unknown[])[] {
  const { prepared, generation, evaluation_phase: evalPhase } = evidence;
  const faithfulnessResult = evalPhase?.evaluation ?? null;
  const unievalResult = evalPhase?.unieval ?? null;
  const selected = prepared?.selected ?? null;
  const loaded = generation?.loaded ?? null;

  const faithfulnessApi = evalPhase?.scorer_apis.find(
    (api): api is FaithfulnessScorerEvidence => api.scorer === "faithfulness-scorer",
  ) ?? null;
  const unievalApi = evalPhase?.scorer_apis.find(
    (api): api is UnievalScorerEvidence => api.scorer === "unieval",
  ) ?? null;

  const faithfulnessModel = faithfulnessResult?.model ?? faithfulnessApi?.health?.model ?? null;
  const unievalModel = unievalResult?.model
    ?? (unievalApi?.health?.unieval.status === "ready" ? unievalApi.health.unieval.model : null);
  const controls = unievalResult?.effective_settings ?? null;
  const work = unievalResult?.work ?? null;

  return [
    ["Summarizer declaration (relative to config/)", selected?.models_file ?? null],
    ["Declared summarizer", selected?.model_id ?? "Not selected"],
    ["Loaded summarizer", loaded?.model_id ?? "Not loaded"],
    ["Native process ID (PID)", loaded?.pid ?? null],
    ["Weight repository", selected?.repo ?? null],
    ["Weight revision", selected?.revision ?? null],
    ["Weight file", selected?.filename ?? null],
    ["Weight SHA-256 (content identity)", loaded?.sha256 ?? null],
    ["Declaration SHA-256 (settings identity)", selected?.declaration_sha256 ?? null],
    ["Source SHA-256 (exact input)", generation?.source_sha256 ?? null],
    ["Answer SHA-256 (accepted summary)", generation?.summary_sha256 ?? null],
    [
      "Independent reference SHA-256 (captured before generation)",
      prepared !== null ? (prepared.reference_summary_sha256 ?? "Not supplied") : null,
    ],
    [
      "Relevance selection",
      prepared !== null ? (prepared.evaluate_relevance ? "Enabled" : "Disabled") : "Not resolved",
    ],
    [
      "Relevance skip reason",
      unievalResult !== null && unievalResult.effective_settings !== null
        ? (unievalResult.relevance_skip_reason ?? "Not skipped")
        : "Not recorded",
    ],
    ["HHEM checkpoint", faithfulnessModel?.checkpoint ?? "Not loaded"],
    ["HHEM ONNX conversion", faithfulnessModel?.conversion ?? "Not loaded"],
    ["HHEM foundation", faithfulnessModel?.foundation ?? "Not loaded"],
    ["HHEM revision", faithfulnessModel?.revision ?? "Not loaded"],
    ["HHEM weights SHA-256", faithfulnessModel?.weights_sha256 ?? "Not loaded"],
    ["HHEM graph SHA-256", faithfulnessModel?.graph_sha256 ?? "Not loaded"],
    ["HHEM tokenizer SHA-256", faithfulnessModel?.tokenizer_sha256 ?? "Not loaded"],
    [
      "HHEM runtime",
      faithfulnessModel !== null
        ? `Bun ${faithfulnessModel.runtime_versions.bun}; ONNX Runtime ${faithfulnessModel.runtime_versions.onnxruntime}; Tokenizers ${faithfulnessModel.runtime_versions.tokenizers}`
        : "Not loaded",
    ],
    ["HHEM source window", `${faithfulnessSettings.scoring.chunk_words} words`],
    ["HHEM overlap", `${faithfulnessSettings.scoring.chunk_overlap_words} words`],
    ["UniEval model", unievalModel?.reference ?? "Not loaded"],
    ["UniEval loaded revision", unievalModel?.loaded_revision ?? null],
    ["UniEval tokenizer revision", unievalModel?.tokenizer_revision ?? null],
    ["UniEval reference-code revision", unievalModel?.reference_code_revision ?? null],
    [
      "UniEval runtime",
      unievalModel !== null
        ? `Python ${unievalModel.runtime_versions.python}; PyTorch ${unievalModel.runtime_versions.pytorch}; Transformers ${unievalModel.runtime_versions.transformers}; Tokenizers ${unievalModel.runtime_versions.tokenizers}; NLTK ${unievalModel.runtime_versions.nltk}`
        : "Not loaded",
    ],
    ["UniEval consistency mode", controls?.consistency_source_mode ?? "Not resolved"],
    [
      "UniEval consistency comparisons",
      controls === null
        ? "Not resolved"
        : controls.consistency_source_mode === "full_source_prompt"
        ? "Each summary sentence against the complete source"
        : "Each summary sentence against every source window",
    ],
    ["UniEval complete-prompt allowance (tokens)", controls?.max_input_tokens ?? null],
    [
      "UniEval effective source budget (tokens)",
      controls === null
        ? null
        : controls.source_budget_tokens !== null
        ? controls.source_budget_tokens
        : controls.consistency_source_mode === "full_source_prompt"
        ? "Not used for complete-source comparisons"
        : null,
    ],
    [
      "UniEval source span count",
      work !== null && work.source_spans.length > 0 ? work.source_spans.length : null,
    ],
    ["UniEval summary sentences", work?.summary_sentences ?? null],
    ["UniEval source characters", work?.source_characters ?? null],
    [
      "UniEval source spans (zero-based character offsets, end excluded)",
      work !== null && work.source_spans.length > 0
        ? work.source_spans.map(span => `[${span.start}, ${span.end})`).join("; ")
        : null,
    ],
  ];
}

export function renderEvaluationReport(
  evidence: PipelineEvidence,
  inputs: ManualInputs,
  faithfulnessSettings: FaithfulnessCallerSettings,
  configUrl: string,
): string {
  const { generation, evaluation_phase: evalPhase } = evidence;
  const faithfulness = evalPhase?.evaluation ?? null;
  const unieval = evalPhase?.unieval ?? null;
  const relevanceSkip = unieval?.relevance_skip_reason ?? null;
  const applicableCount = relevanceSkip === null ? 4 : 3;
  const completedUnievalCount = unieval === null
    ? 0
    : (["fluency", "coherence", "consistency", "relevance"] as const)
      .filter(dim => unieval.scores[dim] !== null)
      .length;

  const workRows: (readonly unknown[])[] = [
    ["Preparation", evidence.prepared?.status ?? "Not run", "-", "-"],
    [
      "Generation",
      generation?.status ?? "Not run",
      generation?.status === "complete" ? "Saved final answer" : "-",
      formatSecondsCeiling(null),
    ],
    [
      "HHEM",
      describeEvaluatorStatus(faithfulness?.status, evalPhase, "faithfulness-scorer"),
      describeFaithfulnessSummary(faithfulness),
      formatSecondsCeiling(faithfulness?.timings_ms.total ?? null),
    ],
    [
      "UniEval",
      describeEvaluatorStatus(unieval?.status, evalPhase, "unieval"),
      unieval !== null ? `${completedUnievalCount} of ${applicableCount} applicable dimensions complete` : "-",
      formatSecondsCeiling(unieval?.timings_ms.total ?? null),
    ],
  ];

  const dimensionDefinitions = [
    ["fluency", "Natural wording; mean across summary sentences."],
    ["coherence", "Logical flow of the complete summary with the complete source."],
    ["consistency", "Support for summary claims under the recorded source mode."],
    ["relevance", "Agreement with the independent reference, not source coverage."],
  ] as const;

  const scoreRows: (readonly unknown[])[] = dimensionDefinitions.map(([dimension, meaning]) => {
    const dimWork = unieval?.work[dimension] ?? null;
    const score = unieval?.scores[dimension] ?? null;
    const dimErrors = unieval?.errors.filter(err => err.dimension === dimension) ?? [];
    const measurements = dimErrors
      .map(describeUnievalInputSize)
      .filter(text => text !== "-");
    const skipReason = relevanceSkip ?? (!inputs.evaluate_relevance
      ? "disabled"
      : inputs.reference_summary_text === undefined ? "reference_not_supplied" : null);
    const state = dimension === "relevance" && skipReason === "disabled"
      ? "Skipped - disabled"
      : dimension === "relevance" && skipReason === "reference_not_supplied"
      ? "Skipped - reference not supplied"
      : score !== null
      ? "Complete"
      : dimErrors.length > 0
      ? `Failed - ${dimErrors.map(e => e.code).join(", ")}`
      : unieval?.errors.some(err => err.dimension === null)
      ? "No result - request failed"
      : "No result";
    return [
      dimension,
      score,
      state,
      meaning,
      dimWork !== null && dimWork.planned !== null ? `${dimWork.completed} / ${dimWork.planned}` : "Not planned",
      measurements.length > 0 ? measurements.join("; ") : "-",
    ];
  });

  const hardwareReadings: (readonly unknown[])[] = [];
  const serverRows: (readonly unknown[])[] = [];
  const errorLines: string[] = evidence.errors.map(err => describePipelineError(err));

  if (evidence.prepared !== null) {
    errorLines.push(...evidence.prepared.errors.map(err => describePipelineError(err)));
  }
  if (generation !== null) {
    errorLines.push(...generation.errors.map(err => describePipelineError(err, "generation")));
  }

  for (const phase of [evidence.generation_phase, evalPhase]) {
    if (phase === null) continue;
    errorLines.push(...phase.errors.map(err => describePipelineError(err, phase.phase)));
    const { hardware, machine } = phase;
    hardwareReadings.push(
      [phase.phase, "CPU model", hardware?.cpu_model ?? "Not available"],
      [phase.phase, "Logical CPUs", hardware?.cpu_logical_processors ?? "Not available"],
      [phase.phase, "Physical cores", hardware?.cpu_physical_cores ?? "Not available"],
      [phase.phase, "Total RAM (MiB)", hardware?.machine_memory_total_mib ?? "Not available"],
    );
    if (phase.evaluation !== null) {
      hardwareReadings.push([
        phase.phase,
        "HHEM scorer process",
        `process ID ${phase.evaluation.pid}; instance ${phase.evaluation.service_instance_id}`,
      ]);
    }
    if (phase.unieval !== null && phase.unieval.worker !== null) {
      const worker = phase.unieval.worker;
      hardwareReadings.push([
        phase.phase,
        "UniEval worker",
        `process ID ${worker.pid}; worker start number ${worker.generation}; kernel start ticks ${worker.start_ticks}`,
      ]);
    }
    for (const api of phase.scorer_apis) {
      if (api.health !== null) {
        const stateLabel = api.scorer === "faithfulness-scorer"
          ? api.health.status
          : api.health.unieval.status;
        hardwareReadings.push([phase.phase, `${api.scorer} startup state`, stateLabel]);
      }
    }

    const closingMemory = machine?.samples[1]?.memory_kb ?? null;
    hardwareReadings.push(
      [
        phase.phase,
        "Whole-machine CPU",
        machine === null
          ? "Not available"
          : machine.cpu.reason === null
          ? `${(machine.cpu.value.user + machine.cpu.value.system).toFixed(3)} percent`
          : `Unavailable - ${machine.cpu.reason}`,
      ],
      [
        phase.phase,
        "Closing RAM in use",
        closingMemory !== null && closingMemory.total !== null && closingMemory.available !== null
          ? `${((closingMemory.total - closingMemory.available) / 1024).toFixed(3)} MiB`
          : "Not available",
      ],
      [phase.phase, "Measurement time (seconds)", formatSecondsCeiling(machine?.elapsed_ms ?? null)],
      [phase.phase, "Measurement start (UTC)", machine?.started_at ?? "Not available"],
      [phase.phase, "Measurement end (UTC)", machine?.finished_at ?? "Not available"],
      [
        phase.phase,
        "Measurement coverage",
        isMeasurementComplete(machine)
          ? "Complete"
          : machine !== null
          ? `Incomplete - ${machine.end_reason}`
          : "Not available",
      ],
    );

    for (const api of phase.scorer_apis) {
      errorLines.push(...api.errors.map(err => describePipelineError(err, phase.phase, api.scorer)));
      if (api.outcome.error_code !== null) {
        errorLines.push(`- ${phase.phase} / ${api.scorer} / api: ${renderCell(api.outcome.error_code)}`);
      }
      if (api.outcome.cleanup_error_code !== null) {
        errorLines.push(`- ${phase.phase} / ${api.scorer} / cleanup: ${renderCell(api.outcome.cleanup_error_code)}`);
      }
      const workerDesc = api.scorer === "unieval" && api.health?.unieval.status === "ready" && api.health.unieval.worker !== null
        ? `Worker PID ${api.health.unieval.worker.pid}`
        : "-";
      serverRows.push([
        phase.phase,
        `${api.scorer} API`,
        api.pid !== null ? `PID ${api.pid}` : "Not recorded",
        api.service_instance_id ?? "Not recorded",
        api.outcome.startup,
        formatSecondsCeiling(api.outcome.startup_ms),
        api.outcome.shutdown,
        api.outcome.exit_code,
        workerDesc,
        api.outcome.log_filename ?? "Not recorded",
        api.outcome.log_available ? "Available" : "Unavailable",
      ]);
    }

    for (const server of phase.servers) {
      if (server.error_code !== null) {
        errorLines.push(`- ${phase.phase} / ${server.server_name}: ${renderCell(server.error_code)}`);
      }
      if (server.cleanup_error_code !== null) {
        errorLines.push(`- ${phase.phase} / cleanup / ${server.server_name}: ${renderCell(server.cleanup_error_code)}`);
      }
      const isHono = "group" in server;
      serverRows.push([
        phase.phase,
        isHono ? `${server.group} API (${server.listener.hostname}:${server.listener.port})` : server.server_name,
        isHono ? (server.pid !== null ? `PID ${server.pid}` : "Not recorded") : "-",
        isHono ? (server.identity?.nonce ?? "Not recorded") : "-",
        server.startup,
        formatSecondsCeiling(server.startup_ms),
        server.shutdown,
        server.exit_code,
        "-",
        server.log_filename ?? "Not available",
        server.log_available ? "Available" : "Unavailable",
      ]);
    }
  }

  if (faithfulness !== null) {
    errorLines.push(
      ...faithfulness.errors.map(
        err => `- evaluation / faithfulness-scorer / ${err.phase}: ${err.code} - ${diagnosticText(err.message)}`,
      ),
    );
  }
  if (unieval !== null) {
    errorLines.push(
      ...unieval.errors.map(
        err => `- evaluation / unieval / ${err.dimension ?? "request"}: ${err.code} - ${diagnosticText(err.message)}`,
      ),
    );
  }

  const uniqueErrors = [...new Set(errorLines)];

  const sections: string[] = [
    "# summary-eval-tests",
    `**Result:** ${evidence.status}`,
    "## Actual work",
    renderTable("A", ["Task", "Status", "Result", "Time (seconds)"], workRows),
    "HHEM reports source support from zero to one: the best completed source window, not proof that every claim is true.",
  ];

  if (uniqueErrors.length > 0) {
    sections.push("## Errors", uniqueErrors.join("\n"));
  }

  const referenceDisclosure = inputs.reference_summary_text === undefined
    ? "Not supplied; relevance has no reference to evaluate."
    : evidence.prepared !== null && !evidence.prepared.evaluate_relevance
    ? "Supplied but unused; relevance is disabled."
    : "Supplied before generation; available only to UniEval relevance.";

  sections.push(
    "## UniEval scores",
    renderTable(
      "B",
      [
        "Dimension",
        "Score (0-1)",
        "Status",
        "Meaning",
        "Completed / planned comparisons",
        "Complete input / allowance (tokens; index zero-based)",
      ],
      scoreRows,
    ),
    "Every applicable score is required. Skipped relevance is not a failure or zero. Missing required work is not zero. Segmented consistency checks every source window for every summary sentence, then averages each sentence's best score. It cannot join evidence across windows and may miss contradictions outside the best match. Coherence and relevance each use one complete prompt, not window averages. Longer prompts do not establish judging accuracy.",
    "## Model configuration",
    renderTable("C", ["Setting", "Value"], buildModelConfigurationRows(evidence, faithfulnessSettings)),
    `[Committed evaluator settings](${configUrl})`,
    "## Hardware",
    "CPU and RAM readings cover the whole machine, including background work.",
    renderTable("D", ["Phase", "Reading", "Value"], hardwareReadings),
    "## Owned servers",
    serverRows.length > 0
      ? "For failed or cancelled runs, open this run's **Artifacts -> summary-eval-tests-server-logs** and choose the matching filename from **Log file** in Table E."
      : "No server log files were recorded. The server-log artifact is absent when no server starts.",
    renderTable(
      "E",
      [
        "Phase",
        "Server",
        "API process / start pin",
        "Application identity",
        "Startup",
        "Startup (seconds)",
        "Shutdown",
        "Exit status",
        "Model worker",
        "Log file",
        "Log mirror",
      ],
      serverRows,
    ),
    "## Texts",
    `<details>\n<summary>Source text</summary>\n\n<pre>${escapeHtml(inputs.source_text)}</pre>\n</details>`,
    `<details>\n<summary>Generated summary</summary>\n\n<pre>${
      generation !== null && generation.summary_text !== null
        ? escapeHtml(generation.summary_text)
        : "Not generated"
    }</pre>\n</details>`,
    `<details>\n<summary>Independent reference summary</summary>\n\n${referenceDisclosure} Never sent to generation or HHEM.\n\n<pre>${
      inputs.reference_summary_text !== undefined
        ? escapeHtml(inputs.reference_summary_text)
        : "Not supplied"
    }</pre>\n</details>`,
  );

  return `${sections.join("\n\n")}\n`;
}
