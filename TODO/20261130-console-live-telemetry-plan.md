# Console live telemetry

**Last Updated**: 2026-11-30
**Level**: 3 - browser panels and published data

## 0. Operating contract

**Table A. Delivery rules**

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Show recent measured work on every eligible Console route, correctly name both current model calls, and let an operator find source dates in one place. |
| A2 | Hard scope - in | Bounded packed-to-live handoff; Hardware call kinds and native readings; freshness, refresh and consistent source notes; Pipelines, Summaries, Voices, Judgement and Operations native reads; Data explorer provenance. |
| A3 | Contracts | No persisted shape, writer, publication consent or config key changes. Reuse the registered `CompactIndex`, `LiveIndex`, `ItemHealthRow` and `CallKind` contracts. Panel source coverage is transient browser data. |
| A4 | ESCALATE triggers | 1. A persisted contract, publication grant or trust-boundary change is needed. 2. A route cannot retain its measurement meaning, or the handoff does not fit the existing read limits. 3. Scope changes, a persona conflict remains unresolved, or a row costs three times its estimate. Use [scope change](../docs/how-to/handle-scope-change.md); do not silently widen or drop a source. |
| A5 | Chosen strategy | Keep staged history primary, bridge only the recent missing packed span and append the validated provisional tail through one panel reader (Fowler); use one bottom source disclosure per route. |
| A6 | Delivery record | One PR per numbered row. Update its Reckoner line with the delivery; dependents start only after their prerequisites land on `main`. Use the selected CI gates and merge workflow; do not dispatch a workflow to produce test data. |
| A7 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 4 once the shared stages land. |

**Table B. Hard scope - out**

| ID | What is out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Streaming, polling, or changing the snapshot schedule | An open tab stays on its current snapshot until Refresh or reload; no report is promised before the producer publishes it. | Evidence that the existing producer cadence or operator-initiated refresh cannot meet a named operational need. |
| B2 | Publishing private inputs, raw files, or replacing staged history with remote archive history | Build-time-only evidence stays at its own date; a handoff outside the existing limits is shown as a gap. | A separately reviewed publication or delivery contract with measured file cost and explicit consent. |
| B3 | New chart types, writer rewrites, or a different Data explorer query policy | Current comparisons, axes, SQL and producer measurements remain; no new claim about an unmeasured call or workflow attempt. | A named comparison that current, consented evidence cannot answer. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

**Table C. Pull request sequence**

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Close the packed-to-live handoff | - | A | DONE | console-telemetry-handoff | - | - |
| 2 | Draw Hardware prompt cache by call kind | 1 | B | DONE | hardware-prompt-cache | - | Hardware prompt cache |
| 3 | Put source dates and refresh in one place | 2 | C | DONE | console-source-notes-refresh | - | Console source notes and refresh |
| 4 | Use live evidence across Hardware | 3 | D | DONE | hardware-live-evidence | - | Hardware live evidence |
| 5 | Use live evidence across Pipelines | 3 | D | DONE | pipelines-live-evidence | - | Pipelines live evidence |
| 6 | Use live evidence across Summaries | 3 | D | DONE | summaries-live-evidence | - | Summaries live evidence |
| 7 | Use live article evidence in Voices | 3 | D | DONE | voices-live-evidence | - | Voices live evidence |
| 8 | Use live judge evidence in Judgement | 3 | D | DONE | judgement-live-evidence | - | Judgement live evidence |
| 9 | Use live Council and Gardener reports in Operations | 3 | D | DONE | operations-live-reports | - | Operations live reports |

## 2. Row 1 - Close the packed-to-live handoff

- **Scope:** Give opted-in panel reach and slices one bounded, gap-aware staged/archive/live read plan without changing compact-only panels or Data explorer SQL reads.
- **Files touched:** `frontend/src/lib/data/panel-handoff.ts` (new), `frontend/src/lib/data/ledger.ts`, `frontend/src/lib/data/ledger-reach.ts`, `frontend/src/lib/data/live-overlay.ts`, `frontend/src/lib/data/slice-reader.ts`, `frontend/src/lib/data/slice-query.ts`, `frontend/src/lib/data/slice-shapes.ts`, `frontend/src/lib/console/explorer/registry.ts`, `frontend/src/lib/console/queries/window.ts`, `frontend/src/lib/console/voices/record.ts`, `frontend/src/lib/console/operations/operation-reads.svelte.ts`, `frontend/src/lib/server/config.ts`, `frontend/src/app.d.ts`, `frontend/vite.config.ts`, `frontend/tests/ledger-door.spec.ts`, `frontend/tests/live-telemetry.spec.ts`, `docs/architecture/publishing/how-the-query-door-answers-a-panel.md`, `docs/architecture/publishing/live-telemetry.md`.
- **Acceptance gates:** Local: from `frontend`, select `ledger-door.spec.ts` and `live-telemetry.spec.ts` with `npm run test:changed -- --spec`; cover no configured live source, no first pack, missing archive/live inputs, a month straddling staged coverage, a row-bearing yearly pack, budget refusal, and file failure after reach. Verify the existing Operations panels against the changed reader. CI: selected application and site gates.
- **Oracle:** For a staged end, one newer packed archive day and a later live day, the real reader answers each day exactly once; a stale live copy of the archive day is not fetched, and losing the archive file leaves a named gap without removing the covered days. This does not establish when the producer will publish the next snapshot.

**Table D. Handoff decisions**

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | Require the panel opt-in and registered `raw-and-compact` publication consent before remote reads. Reuse one validated archive registry read per session when the archive is enabled; require matching name, prefix and consent there. Compose paths from that catalog and validated dates. Keep existing configured origins, fixture behavior and byte registration; no repository URL enters DuckDB. | Guardrails 1 and 11; Fowler |
| D2 | Use staged coverage through its indexed watermark, including empty and lost days; do not use the bridge to repair historical staged holes. The archive's three validated named compact indexes establish the current packed watermark, not the live manifest's reported watermark. Only read archive days past staged coverage, intersected with the asked span and the latest configured `ledger.live_max_tail_days` ending at the archive watermark. Live owns only manifest-listed days strictly after both packed watermarks. Reuse the plan for reach and slice; reach never opens Parquet. | Fowler; query-door contract |
| D3 | Respect coarsest packed coverage and bind each source's owned dates before unioning. Price unique remote files at full indexed bytes against the existing explorer file and byte caps before downloading any remote Parquet. A row-bearing yearly pack is authority for coverage, not a bulk fallback. Report days excluded by the day cap, budget or unreadable files as unserved; never promote stale live to fill them. | Fowler; Guardrail 12 |
| D4 | With a disabled archive, use staged and live only when its manifest does not claim packed coverage beyond staged. When an enabled archive is inconsistent or unreadable, keep staged and qualify the tail, without promoting unverifiable live days. An entirely unpacked ledger can use live when neither staged nor the manifest claims compaction and all three archive indexes are absent. An absent live manifest is not a fault; a refused manifest is. Preserve explicit lost and set-aside differences. | Fowler; live-telemetry contract |
| D5 | Keep row availability separate from coverage: optional browser evidence on opted-in results includes actual staged/archive/live UTC spans, provisional snapshot generation time when live spans were served, and bounded issue spans with a source and reason. A usable subset has explicit partial coverage visible beside the affected reading; it is not cached as a complete answer. No rows after an expected failed read is unavailable, not quiet. Do not claim advertised dates were served. | Query-door contract |

**Table E. Rejected handoff**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Only blend staged packs with the live manifest, or replace staged history wholesale | The former skips the day already packed but not deployed; the latter turns every opted-in panel into a remote history reader. | Silent gaps for the former; more traffic, a remote dependency on ordinary history and new performance evidence for the latter. | Fowler |

## 3. Row 2 - Draw Hardware prompt cache by call kind

- **Scope:** Make the Hardware chart show the current Summary and optional Visual planning calls from live item data, with historical purposes kept separate.
- **Files touched:** `frontend/src/lib/console/queries/machine.ts`, `frontend/src/lib/console/machine/query-groups.ts`, `frontend/src/lib/console/machine/prompt-reuse.ts`, `frontend/src/lib/console/machine/PromptReusePanel.svelte`, `frontend/src/routes/console/machine/+page.svelte`, `frontend/tests/prompt-reuse.spec.ts`, `frontend/tests/console-item-cost.spec.ts`, `frontend/tests/console-machine.spec.ts`, `frontend/tests/console-pipelines-retained-item-cost.spec.ts`, `frontend/tests/console-machine-journey.spec.ts`, `backend/tests/contracts/test_frontend_console_lists.py`, `backend/tests/contracts/test_panel_queries.py`, `docs/architecture/publishing/console-machine.md`.
- **Acceptance gates:** Local: select `prompt-reuse.spec.ts` and the dependent existing reducer and Hardware journey specs; cover a mixed UTC day, unknown kind, skipped visual call, invalid counters and measured zero. Run the named backend query/field and vocabulary bindings for the TypeScript copy. Review the changed Hardware chart and an adjacent route with the integrated browser, including partial data. CI: selected application and site gates.
- **Oracle:** In a settled live slice, `summarize` and `visual_plan` produce separate bars over their own measured prompts, while a historical `label` record on the same UTC day never contributes to Visual planning; an absent optional call never adds to its sample. This does not measure reuse on a request that returned no counters.

**Table F. Prompt-cache decisions**

| ID | Decision | Authority |
| --- | --- | --- |
| F1 | Project `label_kind` and `summary_kind` with each slot's existing prompt and cached counts; group both slots by the recorded `CallKind`, never the column prefix or a rollout date. The writer puts current `summarize` in `summary_*` and current `visual_plan` in `label_*`. Historical `label` and `summarize_and_plan` remain separate, shown only when measured in the requested span. Unknown kind is unclassified, not a historical Label measurement. | `CallKind`; item-health writer |
| F2 | Use one item-health-only live window, independent of host and shard arrival. Keep the two current call plots on one UTC calendar, show an unmeasured optional call as such, and retain the existing token-weighted share and measured count. Provisional and missing evidence follow the shared reader and later footer. | Hardware chart contract |

**Table G. Rejected chart shortcut**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Rename Label to Visual planning without reading the kind | The same slot held real historical label calls. | Historical comparisons would silently change meaning, including on mixed days. | Item-health contract |

## 4. Row 3 - Put source dates and refresh in one place

- **Scope:** Put routine source and date information once after the content on every Console route, including the Data explorer, and expose an explicit fresh read without moving each route's controls.
- **Files touched:** `frontend/src/routes/console/+layout.svelte`, `frontend/src/lib/console/window-slot.ts`, `frontend/src/lib/console/source-notes.ts` (new), `frontend/src/lib/components/WindowControlSource.svelte`, `frontend/src/lib/components/WindowStatus.svelte`, `frontend/src/lib/console/window-coverage.ts`, `frontend/src/routes/console/+page.svelte`, `frontend/src/routes/console/machine/+page.svelte`, `frontend/src/routes/console/model/+page.svelte`, `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/lib/console/voices/FeedsFailedPanel.svelte`, `frontend/src/routes/console/judgement/+page.svelte`, `frontend/src/routes/console/operations/+page.svelte`, `frontend/src/routes/console/data-explorer/+page.svelte`, `frontend/src/lib/console/explorer/status.ts`, `frontend/src/lib/console/explorer/AnswerTable.svelte`, `frontend/src/lib/console/explorer/ShapePanel.svelte`, `frontend/src/lib/console/explorer/LedgerList.svelte`, `frontend/tests/console-window.spec.ts`, `frontend/tests/console-nav.spec.ts`, `frontend/tests/console-machine-journey.spec.ts`, `frontend/tests/console-data-explorer-still.spec.ts`, `docs/architecture/publishing/what-sits-above-every-console-route.md`, `docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md`, `docs/architecture/publishing/data-explorer-state.md`, `docs/concepts/console-design/how-the-data-explorer-shares-the-window.md`.
- **Acceptance gates:** Local: select `console-window.spec.ts` and one representative Console journey; cover settled and partially missing records and Refresh picking up a same-day changed snapshot. Use the existing explorer journey for its independent workbench/refresh behavior. In the integrated browser review one chart page plus the workbench, checking placement, keyboard operation and missing-data behavior. CI: selected application and site gates.
- **Oracle:** The same returned window is named once below the content, not again above it or in both explorer result tabs; Refresh gets a newer snapshot for unchanged UTC bounds without resetting the chosen preset or running explorer SQL. This does not make private build-time inputs current.

**Table H. Placement and refresh**

| ID | Decision | Authority |
| --- | --- | --- |
| H1 | Top: page identity and requested UTC window controls only, apart from actionable status. Bottom: reuse the shared `Data sources and build time` disclosure and active-route slot; collect distinct source spans from returned evidence, with staged/bridged packs, provisional live days and snapshot UTC generation, and build-time evidence or band timestamp when available. Do not show guessed dates before evidence arrives. Preserve meaningful local exceptions such as a newest run, independent comparison window, missing days or partial data; remove repeated packed-window boilerplate. | Console shell and window contract |
| H2 | Chart pages use one `Refresh telemetry` control in that disclosure. Start a fresh panel-reader generation, release the previous keepers and forget successful and failed answers; re-read the mounted route under the same preset and ignore late answers. Retry remains for failed parts, not a refresh. Do not reload or republish build-time data. | Reader lifecycle |
| H3 | Data explorer registers its provenance in the same bottom location. Before an answer, show planned repository coverage only as planned; after an answer, use executed dates and the snapshot from that answer, not the draft. Costs, faults and chart-specific omissions stay at their point of use. Move rather than duplicate its existing registry Refresh; retain its local-table warning, custom dates, stored questions and explicit Run. Do not make it use the panel bridge. | Data explorer workbench contract |

**Table I. Rejected placement**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Repeat provenance in the toolbar and each panel, or treat a newer snapshot as a newer site build | The selected window, read coverage and build timestamp are different facts. | More space ahead of the first chart and misleading claims on mixed routes. | Console shell |

## 5. Row 4 - Use live evidence across Hardware

- **Scope:** Enable live source reach and slices for the remaining Hardware readings while keeping genuine joins and token-history comparisons valid.
- **Files touched:** `frontend/src/routes/console/machine/+page.svelte`, `frontend/src/lib/console/queries/machine.ts`, `frontend/src/lib/console/machine/query-groups.ts`, `frontend/src/lib/console/machine/records.ts`, `frontend/src/lib/console/machine/PlatformMixPanel.svelte`, `frontend/src/lib/data/ledger.ts`, `frontend/src/lib/data/panel-handoff.ts`, `frontend/src/lib/data/slice-reader.ts`, `frontend/src/lib/console/queries/token-deviations.ts`, `frontend/tests/console-machine-data.spec.ts`, `frontend/tests/console-machine-split.spec.ts`, `frontend/tests/live-telemetry.spec.ts`, `frontend/tests/console-machine-journey.spec.ts`, `backend/tests/contracts/test_panel_queries.py`, `tests/fixtures/console/machine/articleCostHostsQuery.json`, `tests/fixtures/console/machine/slowerMachinesQuery.json`, `docs/architecture/publishing/console-machine.md`, `docs/architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md`.
- **Acceptance gates:** Local: select `console-machine-data.spec.ts` and `console-machine-split.spec.ts`; exercise independent item coverage, lagging host and count records, exact-attempt serving enrichment and fixed-history flags. Inspect Hardware and one cross-page smoke with missing data in the integrated browser. CI: selected application and site gates.
- **Oracle:** With newer item rows than host/count rows, the article memory, context and token readings reach the newer day, but no host absence, CPU comparison or run count claims complete joined evidence for it. This cannot infer measurements for an unfinished or unreported job.

**Table J. Hardware coverage**

| ID | Decision | Authority |
| --- | --- | --- |
| J1 | Item-led readings use item reach: fixed workload trend, nearest memory, newest memory snapshot, context, and read/written tokens. Read/written display and independent widest history use the same live-aware item evidence; partial history or settings not recorded through a run leaves it unassessed. Keep recorded run counts/refusals on the item/host/shard common window. | Hardware contract |
| J2 | Host mix uses host reach; exact unit/run/attempt serving enrichment never changes this window. Keep CPU/L3 and article-cost host additions as optional matching evidence, not proof for a newer item with no host reading. Derive recording-gap assertions only from the dates the relevant sources actually cover. Preserve the widest host palette population. | Hardware join and window rules |

**Table K. Rejected Hardware endpoint**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Set every Hardware panel to the same newest date | Independent measurements and joined comparisons need different evidence. | Either suppress current item readings or present incomplete joins as measured. | Hardware contract |

## 6. Row 5 - Use live evidence across Pipelines

- **Scope:** Move native stage, failure, cost, age and run readings onto live-aware windows and show the visual-planning call once in timing detail.
- **Files touched:** `frontend/src/routes/console/+page.svelte`, `frontend/src/lib/console/queries/pipelines.ts`, `frontend/src/lib/console/queries/shared.ts`, `frontend/src/lib/console/pipelines/query-groups.ts`, `frontend/src/lib/console/duration-cohort.ts`, `frontend/src/lib/console/pipelines/item-time-split.ts`, `frontend/src/lib/console/pipelines/run-timeline.ts`, `frontend/src/lib/console/pipelines/TimelineDetails.svelte`, `frontend/tests/console-pipelines-native.spec.ts`, `frontend/tests/console-pipelines-timeline-page.spec.ts`, `backend/idhazh/contracts/item_health.py`, `backend/tests/contracts/test_panel_queries.py`, `docs/architecture/publishing/what-the-pipelines-route-draws.md`.
- **Acceptance gates:** Local: select `console-pipelines-native.spec.ts` and the timeline case; verify the declared columns and inspect Pipelines plus one cross-page smoke with an absent or partial read. CI: selected application and site gates.
- **Oracle:** New live item rows advance item-only panels without moving the private published-count window or the write-cost window past its evaluation evidence. A measured visual-planning turn appears once in its item detail. This cannot advance private visual-attempt or published charts.

**Table L. Pipelines reading**

| ID | Decision | Authority |
| --- | --- | --- |
| L1 | Enable live for item reach and slices, and for evaluation reach when it anchors write cost. Keep timeline and slowest-article snapshots on their newest item day, and keep published counts, run health, site cost, chart counts and private visual attempts on their own recorded dates. | Pipelines window contracts |
| L2 | Use the recorded `label_kind` to distinguish a historical Label duration from the current Visual planning slot. Show current measured planning once, using `visual_plan_ms`; preserve historical estimated planning as labelled detail. Do not add detail clocks to stage totals. | Item-health writer and timing contract |

**Table M. Rejected Pipelines substitution**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Compute published totals or chart attempts from current item rows | Work in progress does not establish what was published or which visual attempt settled. | Different denominators and a new publication contract. | Pipelines contract |

## 7. Row 6 - Use live evidence across Summaries

- **Scope:** Let native Summaries charts use live item-health and evaluation records without changing the saved daily cards or their date basis.
- **Files touched:** `frontend/src/routes/console/model/+page.svelte`, `frontend/src/lib/console/queries/model.ts`, `frontend/src/lib/console/model/Query.svelte`, `frontend/tests/console-model-ledgers.spec.ts`, `docs/architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md`.
- **Acceptance gates:** Local: select `console-model-ledgers.spec.ts` and inspect the representative route plus a cross-page smoke with missing or partial evaluation data. CI: selected application and site gates.
- **Oracle:** Live item cost advances ahead of a lagging evaluation ledger, while the shared native group stays on the common end and build-time cards keep their own coverage. This does not measure summary quality before the evaluator records it.

**Table N. Summaries reading**

| ID | Decision | Authority |
| --- | --- | --- |
| N1 | Use live reach and slices for the declared throughput, item-cost, call-ending, faithfulness, checking cost and summary-length queries. Item cost stays item-only; the current common item/evaluation group and per-ledger first-day clamps stay intact. Retain private daily cards, coherence and publication facts. | Summaries window contract |

**Table O. Rejected Summaries substitution**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | Extend the saved cards by projecting unmatched live item rows | The cards require their retained item, score and publication evidence. | Incomplete cohorts would resemble completed measurements, or would need a separate card migration. | Summaries contract |

## 8. Row 7 - Use live article evidence in Voices

- **Scope:** Give Voices its latest article fetch, failure, truncation and ranking readings while preserving the separately recorded feed decisions.
- **Files touched:** `frontend/src/routes/console/voices/+page.svelte`, `frontend/src/lib/console/queries/voices.ts`, `frontend/src/lib/console/voices/FeedsFailedPanel.svelte`, `frontend/tests/console-voices-feeds.spec.ts`, `frontend/tests/console-voices-journey.spec.ts`, `docs/architecture/publishing/who-supplied-the-day-and-which-feeds-failed.md`.
- **Acceptance gates:** Local: select `console-voices-feeds.spec.ts` and the existing Voices journey as needed; inspect latest article data, mixed feed coverage and an absent native read in the integrated browser with a cross-page smoke. CI: selected application and site gates.
- **Oracle:** New live item days appear in item-only panels, but the paired feed/article failure view keeps its earlier observed overlap and names newer article evidence awaiting feed rows. This cannot count a feed that supplied no article row.

**Table P. Voices reading**

| ID | Decision | Authority |
| --- | --- | --- |
| P1 | Enable `item-health` live reach and slices for the four declared article queries. Retain feed-only fallback, feed-wide counts, census, ranking discount and retirement on their current sources. The mixed failure chart uses only the common observed dates; source gaps are not clean days. | Voices coverage contract |

**Table Q. Rejected Voices substitution**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| Q1 | Infer feed-wide outcomes from items or turn on the private feed ledger | Neither an item sample nor a different registry ledger proves each feed's observed result. | Missing feeds in denominators or a new publication decision. | Voices and consent contracts |

## 9. Row 8 - Use live judge evidence in Judgement

- **Scope:** Show intraday judge observations and their exact-attempt drill-down without moving published grouping or labelled holdouts.
- **Files touched:** `frontend/src/routes/console/judgement/+page.svelte`, `frontend/src/routes/console/judgement/JudgeObservations.svelte`, `frontend/src/routes/console/judgement/JudgePairEvidence.svelte`, `frontend/src/lib/console/queries/judgement.ts`, `frontend/src/lib/console/judge-observations.ts`, `frontend/src/lib/console/judge-trial-read.svelte.ts`, `frontend/tests/console-judgement-nothings.spec.ts`, `frontend/tests/console-judge-visual-trial.spec.ts`, `docs/architecture/publishing/console.md`.
- **Acceptance gates:** Local: select `console-judgement-nothings.spec.ts` and `console-judge-visual-trial.spec.ts`; verify a live digest past published grouping and late or absent matching pair evidence. Inspect Judgement and a cross-page smoke with missing data in the integrated browser. CI: selected application and site gates.
- **Oracle:** A newer live threshold-history digest is selectable, but a pair verdict for another attempt on that same day cannot fill it; published merges and holdout comparison dates do not move. This cannot certify a verdict the judge did not record.

**Table R. Judgement reading**

| ID | Decision | Authority |
| --- | --- | --- |
| R1 | Anchor native judge history to its own eligible UTC digest dates and selected preset, not the build-time digest viewport. Enable live for threshold history, its exact selected attempt and its trial projections, and for pair verdicts. Keep existing trial bounds and require matching digest/run/attempt for drill-down. Leave published grouping and holdout reads unchanged. | Judgement coverage contract |

**Table S. Rejected Judgement endpoint**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| S1 | Anchor live observations to the last published merge or choose a nearby attempt for detail | Judging and publishing are different events; one attempt's answers cannot fill another's missing detail. | A hidden live digest or a chart of mismatched evidence. | Judgement contract |

## 10. Row 9 - Use live Council and Gardener reports in Operations

- **Scope:** Move Council and Gardener task reports onto the same live-aware reader as Pages publication and Live telemetry while keeping the pack-write calendar verified.
- **Files touched:** `frontend/src/lib/console/queries/operations.ts`, `frontend/src/lib/console/operations/operation-reads.svelte.ts`, `frontend/src/routes/console/operations/+page.svelte`, `frontend/src/routes/console/operations/CouncilRunsPanel.svelte`, `frontend/src/lib/console/operations/GardenerTaskReports.svelte`, `frontend/tests/console-operations-loading.spec.ts`, `docs/architecture/publishing/what-operations-draws.md`.
- **Acceptance gates:** Local: select `console-operations-loading.spec.ts` and inspect one Operations view plus a cross-page smoke with a missing report read and an available sibling. CI: selected application and site gates.
- **Oracle:** An unpacked Council step and Gardener task appear on their recorded UTC days while a missing pack footer supplies no write mark and the two already-live panels keep their readings. This cannot prove a workflow did not run or recover expired pack receipts.

**Table T. Operations reading**

| ID | Decision | Authority |
| --- | --- | --- |
| T1 | Opt in `council-run-records` and `gardener` through their existing reach and slice path. Read with their existing widest bound, clip drawn step/work days to the mounted UTC interval, and keep report and pack readiness independent. Retain the already-live Pages publication and Live telemetry panels and the verified staged compact index/footer path for writes. | Operations evidence contract |

**Table U. Rejected Operations substitution**

| ID | Option | Why rejected | Cost to take | Authority |
| --- | --- | --- | --- | --- |
| U1 | Use Gardener task reports as pack-write evidence | A task can defer or report work without leaving a retained file. | False receipts or a separate persisted write proof. | Operations contract |
