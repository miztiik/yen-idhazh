/** Pydantic-owned validation schemas copied for native publication checks. */

export const AppConfigJsonSchema = {
  "$defs": {
    "AssembleConfig": {
      "additionalProperties": false,
      "properties": {
        "top_stories_api": {
          "$ref": "#/$defs/TopStoriesApiConfig"
        }
      },
      "type": "object"
    },
    "AssistConfig": {
      "additionalProperties": false,
      "properties": {
        "max_tokens": {
          "default": 256,
          "maximum": 512,
          "minimum": 16,
          "type": "integer"
        },
        "min_readable_letter_share": {
          "default": 0.5,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "model_base_url": {
          "default": "https://huggingface.co/Xenova/all-MiniLM-L6-v2",
          "pattern": "^https://[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:/[A-Za-z0-9._-]+)*$",
          "type": "string"
        },
        "model_cdn_origins": {
          "default": [
            "https://us.aws.cdn.hf.co"
          ],
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "model_revision": {
          "default": "751bff37182d3f1213fa05d7196b954e230abad9",
          "pattern": "^[0-9a-f]{40}$",
          "type": "string"
        },
        "model_digests": {
          "additionalProperties": {
            "type": "string"
          },
          "type": "object"
        },
        "model_fetch_deadline_ms": {
          "default": 120000,
          "maximum": 600000,
          "minimum": 1000,
          "type": "integer"
        },
        "similarity_floor": {
          "default": 0.35,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "result_limit": {
          "default": 10,
          "minimum": 1,
          "type": "integer"
        },
        "search_months": {
          "default": 1,
          "maximum": 12,
          "minimum": 1,
          "type": "integer"
        },
        "archive_search_months": {
          "anyOf": [
            {
              "const": -1,
              "type": "integer"
            },
            {
              "minimum": 1,
              "type": "integer"
            }
          ],
          "default": -1
        },
        "search_min_days": {
          "default": 7,
          "maximum": 366,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ClassificationEncodingConfig": {
      "additionalProperties": false,
      "properties": {
        "model_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "model_revision": {
          "pattern": "^[0-9a-f]{40}$",
          "type": "string"
        },
        "asset_directory": {
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "model_file": {
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "tokenizer_file": {
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "model_digests": {
          "minProperties": 1,
          "patternProperties": {
            "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$": {
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            }
          },
          "type": "object"
        },
        "dimensions": {
          "minimum": 1,
          "type": "integer"
        },
        "max_tokens": {
          "minimum": 1,
          "type": "integer"
        },
        "pooling": {
          "const": "attention-mask-mean",
          "type": "string"
        },
        "normalization": {
          "const": "l2",
          "type": "string"
        },
        "comparison_groups": {
          "items": {
            "$ref": "#/$defs/ComparisonGroup"
          },
          "minItems": 1,
          "type": "array"
        }
      },
      "required": [
        "model_id",
        "model_revision",
        "asset_directory",
        "model_file",
        "tokenizer_file",
        "model_digests",
        "dimensions",
        "max_tokens",
        "pooling",
        "normalization",
        "comparison_groups"
      ],
      "type": "object"
    },
    "CollectConfig": {
      "additionalProperties": false,
      "properties": {
        "availability_strikes_before_rest": {
          "default": 5,
          "minimum": 1,
          "type": "integer"
        },
        "source_yield_min_complete_days": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        },
        "source_yield_alarm_point": {
          "default": 0.5,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "source_yield_alarm_min_decisions": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        },
        "source_quality_dwell_days": {
          "default": 14,
          "minimum": 1,
          "type": "integer"
        },
        "source_quality_auto_retire": {
          "default": false,
          "type": "boolean"
        },
        "settled_failure_codes": {
          "default": [
            "robots_denied",
            "robots_unreachable",
            "blocked_address",
            "http_client_error",
            "paywalled",
            "no_text",
            "not_prose",
            "boilerplate",
            "contaminated",
            "too_short",
            "unsupported_form"
          ],
          "items": {
            "$ref": "#/$defs/FailureCode"
          },
          "type": "array"
        },
        "reliability_window_days": {
          "default": 30,
          "minimum": 30,
          "type": "integer"
        },
        "reliability_floor": {
          "default": 0.5,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "max_future_hours": {
          "default": 6.0,
          "minimum": 0.0,
          "type": "number"
        },
        "seen_window_days": {
          "default": 90,
          "minimum": 1,
          "type": "integer"
        },
        "published_window_days": {
          "default": -1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ComparisonGroup": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "source": {
          "pattern": "^config/[a-z0-9]+(?:[._-][a-z0-9]+)*\\.json$",
          "type": "string"
        },
        "entries_key": {
          "pattern": "^[a-z][a-z0-9_]*$",
          "type": "string"
        },
        "id_field": {
          "pattern": "^[a-z][a-z0-9_]*$",
          "type": "string"
        },
        "text_fields": {
          "items": {
            "pattern": "^[a-z][a-z0-9_]*$",
            "type": "string"
          },
          "minItems": 1,
          "type": "array"
        },
        "match": {
          "patternProperties": {
            "^[a-z][a-z0-9_]*$": {
              "minLength": 1,
              "type": "string"
            }
          },
          "type": "object"
        },
        "destination": {
          "enum": [
            "desk",
            "lenses",
            "events",
            "entities",
            "comparison_only"
          ],
          "type": "string"
        },
        "minimum_similarity": {
          "anyOf": [
            {
              "maximum": 1.0,
              "minimum": -1.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "ambiguity_margin": {
          "anyOf": [
            {
              "maximum": 2.0,
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "required": [
        "id",
        "source",
        "entries_key",
        "id_field",
        "text_fields",
        "match",
        "destination"
      ],
      "type": "object"
    },
    "Compression": {
      "enum": [
        "snappy",
        "zstd",
        "none"
      ],
      "type": "string"
    },
    "ConsoleConfig": {
      "additionalProperties": false,
      "properties": {
        "tile_min_px": {
          "default": 6,
          "minimum": 6,
          "type": "integer"
        },
        "default_window_days": {
          "default": 14,
          "minimum": 1,
          "type": "integer"
        },
        "window_presets": {
          "items": {
            "type": "integer"
          },
          "minItems": 2,
          "type": "array"
        },
        "today_anchor": {
          "$ref": "#/$defs/TodayAnchor",
          "default": "right"
        },
        "completeness_grace_days": {
          "default": 1,
          "minimum": 1,
          "type": "integer"
        },
        "min_window_days": {
          "default": 1,
          "minimum": 1,
          "type": "integer"
        },
        "max_window_days": {
          "default": 366,
          "minimum": 1,
          "type": "integer"
        },
        "min_attempts_for_rate": {
          "default": 5,
          "minimum": 1,
          "type": "integer"
        },
        "faithfulness_axis_step": {
          "default": 5,
          "maximum": 25,
          "minimum": 1,
          "type": "integer"
        },
        "faithfulness_axis_floor_max": {
          "default": 75,
          "maximum": 95,
          "minimum": 10,
          "type": "integer"
        },
        "chart_height": {
          "default": 220,
          "minimum": 120,
          "type": "integer"
        },
        "chart_width": {
          "default": 760,
          "minimum": 240,
          "type": "integer"
        },
        "shimmer_after_ms": {
          "default": 400,
          "maximum": 5000,
          "minimum": 0,
          "type": "integer"
        },
        "failure_list_max": {
          "default": 25,
          "minimum": 1,
          "type": "integer"
        },
        "source_rows": {
          "default": 10,
          "minimum": 1,
          "type": "integer"
        },
        "feed_rows": {
          "default": 10,
          "minimum": 1,
          "type": "integer"
        },
        "timeline_bars": {
          "default": 120,
          "minimum": 1,
          "type": "integer"
        },
        "chart_rule_days": {
          "default": 14,
          "minimum": 1,
          "type": "integer"
        },
        "chart_minutes_target": {
          "default": 6.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "chart_coverage_pct": {
          "default": 5.0,
          "exclusiveMinimum": 0.0,
          "maximum": 100.0,
          "type": "number"
        },
        "fleet_min_rows": {
          "default": 160,
          "minimum": 1,
          "type": "integer"
        },
        "fleet_top_kinds": {
          "default": 4,
          "maximum": 6,
          "minimum": 1,
          "type": "integer"
        },
        "bandwidth_min_kinds": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "machine_colour_stops": {
          "default": 5,
          "maximum": 7,
          "minimum": 1,
          "type": "integer"
        },
        "machine_colour_floor_share": {
          "default": 0.4,
          "exclusiveMaximum": 1.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "absent_hatch_degrees": {
          "default": 45,
          "exclusiveMaximum": 180,
          "minimum": 0,
          "type": "integer"
        },
        "fleet_dot_max_px": {
          "default": 8,
          "maximum": 24,
          "minimum": 2,
          "type": "integer"
        },
        "processor_lost_pct_marked": {
          "default": 1.0,
          "exclusiveMinimum": 0.0,
          "maximum": 100.0,
          "type": "number"
        },
        "processor_lost_pct_named": {
          "default": 10.0,
          "exclusiveMinimum": 0.0,
          "maximum": 100.0,
          "type": "number"
        },
        "model_disk_reads_marked": {
          "default": 1,
          "minimum": 1,
          "type": "integer"
        },
        "model_disk_reads_named": {
          "default": 1,
          "minimum": 1,
          "type": "integer"
        },
        "context_high_percentile": {
          "default": 99.0,
          "exclusiveMaximum": 100.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "context_cut_off_reason": {
          "default": "length",
          "minLength": 1,
          "type": "string"
        },
        "explorer_chrome": {
          "default": "workbench",
          "enum": [
            "console",
            "workbench"
          ],
          "type": "string"
        },
        "explorer_row_page": {
          "default": 50,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_max_rows": {
          "default": 1000,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_max_files": {
          "default": 128,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_max_fetch_bytes": {
          "default": 67108864,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_query_max_chars": {
          "default": 5790,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_link_max_bytes": {
          "default": 8192,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_reach_days": {
          "default": 365,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_chart_min_rows": {
          "default": 3,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_rank_max": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_saved_max": {
          "default": 20,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_history_max": {
          "default": 10,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_save_name_max_chars": {
          "default": 40,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_series_floor_share": {
          "default": 0.05,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "explorer_readout_lines": {
          "default": [
            4,
            3,
            4,
            3
          ],
          "maxItems": 4,
          "minItems": 4,
          "prefixItems": [
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            }
          ],
          "type": "array"
        },
        "explorer_role_slots_per_line": {
          "default": [
            1,
            2,
            3,
            4
          ],
          "maxItems": 4,
          "minItems": 4,
          "prefixItems": [
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            }
          ],
          "type": "array"
        },
        "explorer_chart_note_lines": {
          "default": [
            2,
            2,
            1,
            1
          ],
          "maxItems": 4,
          "minItems": 4,
          "prefixItems": [
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            },
            {
              "type": "integer"
            }
          ],
          "type": "array"
        },
        "explorer_notice_ms": {
          "default": 6000,
          "minimum": 0,
          "type": "integer"
        },
        "explorer_editor_lines_shown": {
          "default": [
            8,
            4
          ],
          "maxItems": 2,
          "minItems": 2,
          "prefixItems": [
            {
              "type": "integer"
            },
            {
              "type": "integer"
            }
          ],
          "type": "array"
        },
        "explorer_strip_shown": {
          "default": [
            0,
            6
          ],
          "maxItems": 2,
          "minItems": 2,
          "prefixItems": [
            {
              "type": "integer"
            },
            {
              "type": "integer"
            }
          ],
          "type": "array"
        },
        "explorer_cell_max_ch": {
          "default": 40,
          "minimum": 1,
          "type": "integer"
        },
        "explorer_bar_spread_share": {
          "default": 0.5,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "explorer_counter_from_share": {
          "default": 0.9,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "explorer_examples": {
          "items": {
            "additionalProperties": true,
            "type": "object"
          },
          "type": "array"
        }
      },
      "type": "object"
    },
    "DriftConfig": {
      "additionalProperties": false,
      "properties": {
        "month_over_month_pct": {
          "default": 10.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "year_over_year_pct": {
          "default": 5.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "quarterly_refresh_fraction": {
          "default": 0.5,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "min_domain_rows": {
          "default": 20,
          "minimum": 2,
          "type": "integer"
        },
        "source_word_count_drop": {
          "default": 0.4,
          "exclusiveMaximum": 1.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "min_window_rows": {
          "default": 20,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ElementsConfig": {
      "additionalProperties": false,
      "properties": {
        "max_per_article": {
          "default": 256,
          "minimum": 1,
          "type": "integer"
        },
        "label_kinds": {
          "additionalProperties": {
            "$ref": "#/$defs/MentionUse"
          },
          "type": "object"
        }
      },
      "type": "object"
    },
    "EvaluationConfig": {
      "additionalProperties": false,
      "properties": {
        "chunk_words": {
          "default": 900,
          "minimum": 1,
          "type": "integer"
        },
        "chunk_overlap_words": {
          "default": 150,
          "minimum": 0,
          "type": "integer"
        },
        "band_high_min": {
          "default": 0.8,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "band_medium_min": {
          "default": 0.5,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "spot_checks_per_week": {
          "default": 10,
          "minimum": 0,
          "type": "integer"
        },
        "labellers": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "label_draw_per_decile": {
          "default": 6,
          "minimum": 1,
          "type": "integer"
        },
        "label_min_run_days": {
          "default": 10,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ExtractConfig": {
      "additionalProperties": false,
      "properties": {
        "truncation_cap_tokens": {
          "default": 2500,
          "minimum": 256,
          "type": "integer"
        },
        "min_source_words": {
          "default": 60,
          "minimum": 1,
          "type": "integer"
        },
        "prose_sentence_min": {
          "default": 3,
          "minimum": 1,
          "type": "integer"
        },
        "prose_sentence_words_min": {
          "default": 8,
          "minimum": 1,
          "type": "integer"
        },
        "prose_line_count_min": {
          "default": 12,
          "minimum": 1,
          "type": "integer"
        },
        "prose_line_ratio_min": {
          "default": 0.5,
          "maximum": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "reject_not_prose": {
          "default": false,
          "type": "boolean"
        },
        "reject_too_short": {
          "default": false,
          "type": "boolean"
        },
        "reject_boilerplate": {
          "default": false,
          "type": "boolean"
        },
        "boilerplate_ratio_max": {
          "default": 0.4,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "corroboration_ratio_max": {
          "default": 2.0,
          "exclusiveMinimum": 1.0,
          "type": "number"
        },
        "corroboration_min_words": {
          "default": 100,
          "minimum": 1,
          "type": "integer"
        },
        "reject_contaminated": {
          "default": false,
          "type": "boolean"
        },
        "paywall_markers": {
          "items": {
            "type": "string"
          },
          "minItems": 1,
          "type": "array"
        },
        "max_body_bytes": {
          "default": 2000000,
          "minimum": 1024,
          "type": "integer"
        },
        "max_retries": {
          "default": 3,
          "minimum": 0,
          "type": "integer"
        },
        "backoff_initial_seconds": {
          "default": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "backoff_multiplier": {
          "default": 2.0,
          "minimum": 1.0,
          "type": "number"
        },
        "request_timeout_seconds": {
          "default": 20.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "user_agent": {
          "default": "yen-idhazh/1.0 (+https://github.com/miztiik/yen-idhazh)",
          "type": "string"
        }
      },
      "type": "object"
    },
    "FailureCode": {
      "enum": [
        "not_attempted",
        "robots_denied",
        "robots_unreachable",
        "blocked_address",
        "http_client_error",
        "http_rate_limited",
        "http_server_error",
        "network_error",
        "no_text",
        "no_title",
        "too_short",
        "not_prose",
        "boilerplate",
        "contaminated",
        "paywalled",
        "unsupported_form",
        "model_unreachable",
        "model_refused",
        "model_timed_out",
        "context_exceeded",
        "output_truncated",
        "labels_truncated",
        "bad_shape",
        "summary_too_short",
        "length_out_of_range",
        "copied_source",
        "leaked_address",
        "shard_out_of_time",
        "unknown"
      ],
      "type": "string"
    },
    "Format": {
      "enum": [
        "parquet",
        "json"
      ],
      "type": "string"
    },
    "LedgerConfig": {
      "additionalProperties": false,
      "properties": {
        "format": {
          "$ref": "#/$defs/Format",
          "default": "parquet"
        },
        "compression_raw": {
          "$ref": "#/$defs/Compression",
          "default": "snappy"
        },
        "compression_compact": {
          "$ref": "#/$defs/Compression",
          "default": "zstd"
        },
        "archive_base_url": {
          "default": "",
          "type": "string"
        },
        "live_base_url": {
          "default": "",
          "type": "string"
        },
        "live_branch": {
          "default": "live-telemetry",
          "type": "string"
        },
        "live_max_tail_days": {
          "default": 7,
          "maximum": 31,
          "minimum": 1,
          "type": "integer"
        },
        "engine_extension_repository": {
          "default": "https://extensions.duckdb.org",
          "type": "string"
        }
      },
      "type": "object"
    },
    "LensWeightsConfig": {
      "additionalProperties": false,
      "properties": {
        "counterfactual_multiplier": {
          "default": 1.25,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "counterfactual_refused_per_desk": {
          "default": 20,
          "minimum": 0,
          "type": "integer"
        },
        "window_days": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "LogLevel": {
      "enum": [
        "DEBUG",
        "INFO",
        "WARNING",
        "ERROR"
      ],
      "type": "string"
    },
    "LoggingConfig": {
      "additionalProperties": false,
      "properties": {
        "level": {
          "$ref": "#/$defs/LogLevel",
          "default": "INFO"
        },
        "item_lines": {
          "default": true,
          "type": "boolean"
        },
        "stage_lines": {
          "default": true,
          "type": "boolean"
        },
        "waiting_heartbeat_seconds": {
          "default": 30,
          "minimum": 0,
          "type": "integer"
        },
        "capture_prompts": {
          "default": true,
          "type": "boolean"
        },
        "capture_replies": {
          "default": true,
          "type": "boolean"
        }
      },
      "type": "object"
    },
    "MentionUse": {
      "enum": [
        "entity",
        "place",
        "not_quantity"
      ],
      "type": "string"
    },
    "ModelServerConfig": {
      "additionalProperties": false,
      "properties": {
        "base_url": {
          "default": "http://127.0.0.1:8080",
          "type": "string"
        }
      },
      "type": "object"
    },
    "NumberFormatConfig": {
      "additionalProperties": false,
      "properties": {
        "locale": {
          "default": "en-GB",
          "pattern": "^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$",
          "type": "string"
        },
        "si_prefix_from": {
          "default": 1000,
          "exclusiveMinimum": 0,
          "type": "number"
        },
        "significant_digits": {
          "default": 3,
          "maximum": 21,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ObservabilityConfig": {
      "additionalProperties": false,
      "properties": {
        "evaluation_enabled": {
          "default": true,
          "type": "boolean"
        },
        "host_fingerprint": {
          "default": true,
          "type": "boolean"
        },
        "host_fingerprint_placement_enabled": {
          "default": true,
          "type": "boolean"
        },
        "memory_profiling_enabled": {
          "default": true,
          "type": "boolean"
        },
        "host_fingerprint_frequency_enabled": {
          "default": false,
          "type": "boolean"
        },
        "host_fingerprint_bandwidth_jobs": {
          "default": [],
          "items": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[a-z][a-z0-9_-]*$",
            "type": "string"
          },
          "type": "array"
        },
        "host_fingerprint_bandwidth_floor_mib": {
          "default": 512,
          "minimum": 0,
          "type": "integer"
        },
        "host_fingerprint_bandwidth_cache_multiple": {
          "default": 2,
          "minimum": 1,
          "type": "integer"
        },
        "sample_rate": {
          "default": 1.0,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "tracing_enabled": {
          "default": true,
          "type": "boolean"
        },
        "cost_currency": {
          "default": "USD",
          "pattern": "^[A-Z]{3}$",
          "type": "string"
        },
        "cost_input_per_million": {
          "default": 0.2,
          "minimum": 0.0,
          "type": "number"
        },
        "cost_output_per_million": {
          "default": 0.6,
          "minimum": 0.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "PageWeightConfig": {
      "additionalProperties": false,
      "properties": {
        "ceilings_bytes": {
          "additionalProperties": {
            "type": "integer"
          },
          "type": "object"
        },
        "payload_ceilings_bytes": {
          "additionalProperties": {
            "type": "integer"
          },
          "type": "object"
        },
        "cold_console_load_bytes": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "PlacementConfig": {
      "additionalProperties": false,
      "properties": {
        "head_items": {
          "default": 20,
          "minimum": 0,
          "type": "integer"
        },
        "max_desk_in_head": {
          "default": 5,
          "minimum": 1,
          "type": "integer"
        },
        "head_no_repeat": {
          "default": 10,
          "minimum": 0,
          "type": "integer"
        },
        "freshness_offset_hours": {
          "default": 6.0,
          "minimum": 0.0,
          "type": "number"
        },
        "freshness_scale_hours": {
          "default": 24.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "freshness_decay_at_scale": {
          "default": 0.5,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "PromptFilesConfig": {
      "additionalProperties": false,
      "properties": {
        "write_digest_summary": {
          "default": "prompts/write-digest-summary.txt",
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "plan_visual": {
          "default": "prompts/plan-visual.txt",
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "summarize_article": {
          "default": "prompts/generate-summary.txt",
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "compare_articles": {
          "default": "prompts/compare-articles.txt",
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "classify_digest_editorial": {
          "default": "prompts/classify/digest-editorial.txt",
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        }
      },
      "type": "object"
    },
    "ReferenceDatasetConfig": {
      "additionalProperties": false,
      "properties": {
        "rows_per_split_min": {
          "default": 200,
          "minimum": 1,
          "type": "integer"
        },
        "domains_per_split_min": {
          "default": 20,
          "minimum": 1,
          "type": "integer"
        },
        "rows_per_domain_max": {
          "default": 7,
          "minimum": 1,
          "type": "integer"
        },
        "article_words_min": {
          "default": 120,
          "minimum": 1,
          "type": "integer"
        },
        "request_delay_seconds": {
          "default": 1.0,
          "minimum": 0.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "RetentionConfig": {
      "additionalProperties": false,
      "properties": {
        "image_months": {
          "default": -1,
          "minimum": -1,
          "type": "integer"
        },
        "pages_hard_cap_mb": {
          "default": 1024,
          "maximum": 1024,
          "minimum": 1,
          "type": "integer"
        },
        "site_budget_mb": {
          "default": 800,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "RunConfig": {
      "additionalProperties": false,
      "properties": {
        "safety_ceiling_per_run": {
          "default": 80,
          "minimum": 1,
          "type": "integer"
        },
        "safety_ceiling_per_day": {
          "default": 640,
          "minimum": 1,
          "type": "integer"
        },
        "shard_timeout_minutes": {
          "default": 200,
          "minimum": 1,
          "type": "integer"
        },
        "shard_wrap_up_minutes": {
          "default": 12,
          "minimum": 0,
          "type": "integer"
        },
        "success_floor_pct": {
          "default": 70,
          "maximum": 100,
          "minimum": 0,
          "type": "integer"
        },
        "trial_state_dirname": {
          "anyOf": [
            {
              "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "trial_case_dirname": {
          "anyOf": [
            {
              "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "type": "object"
    },
    "SimilarityConfig": {
      "additionalProperties": false,
      "properties": {
        "holdout_reach_days": {
          "default": 730,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "SummarizeConfig": {
      "additionalProperties": false,
      "properties": {
        "min_summary_chars": {
          "default": 60,
          "minimum": 0,
          "type": "integer"
        },
        "max_verbatim_words": {
          "default": 20,
          "minimum": 1,
          "type": "integer"
        },
        "max_title_words": {
          "default": 15,
          "minimum": 1,
          "type": "integer"
        },
        "max_paragraphs": {
          "default": 3,
          "minimum": 1,
          "type": "integer"
        },
        "min_sentences_per_paragraph": {
          "default": 2,
          "minimum": 2,
          "type": "integer"
        },
        "max_sentences_per_paragraph": {
          "default": 4,
          "minimum": 2,
          "type": "integer"
        },
        "target_max_words": {
          "default": 180,
          "minimum": 40,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "TextAnalysisConfig": {
      "additionalProperties": false,
      "properties": {
        "base_url": {
          "default": "http://127.0.0.1:3020",
          "type": "string"
        },
        "language": {
          "default": "en",
          "pattern": "^[a-z]{2,3}$",
          "type": "string"
        },
        "request_timeout_seconds": {
          "default": 15.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ThemeChoice": {
      "enum": [
        "light",
        "dark"
      ],
      "type": "string"
    },
    "TodayAnchor": {
      "enum": [
        "right",
        "centre"
      ],
      "type": "string"
    },
    "TopStoriesApiConfig": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "default": false,
          "type": "boolean"
        },
        "request_timeout_seconds": {
          "default": 10.0,
          "exclusiveMinimum": 0.0,
          "maximum": 60.0,
          "type": "number"
        },
        "max_response_bytes": {
          "default": 1048576,
          "minimum": 4096,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "UiConfig": {
      "additionalProperties": false,
      "properties": {
        "sections": {
          "items": {
            "type": "string"
          },
          "minItems": 1,
          "type": "array"
        },
        "theme_default": {
          "$ref": "#/$defs/ThemeChoice",
          "default": "dark"
        },
        "visual_side": {
          "$ref": "#/$defs/VisualSide",
          "default": "trailing"
        },
        "source_mark": {
          "default": true,
          "type": "boolean"
        },
        "draw_same_story": {
          "default": true,
          "type": "boolean"
        },
        "show_filter": {
          "default": true,
          "type": "boolean"
        },
        "filter_min_chars": {
          "default": 2,
          "maximum": 8,
          "minimum": 1,
          "type": "integer"
        },
        "filter_settle_ms": {
          "default": 120,
          "maximum": 2000,
          "minimum": 0,
          "type": "integer"
        },
        "items_per_topic": {
          "default": 3,
          "deprecated": true,
          "minimum": 1,
          "type": "integer"
        },
        "leading_stories": {
          "default": 5,
          "minimum": 1,
          "type": "integer"
        },
        "leading_per_desk": {
          "default": 2,
          "minimum": 1,
          "type": "integer"
        },
        "leading_min": {
          "default": 3,
          "minimum": 1,
          "type": "integer"
        },
        "lead_cluster_floor": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "lead_shared_subject_weight": {
          "default": 0.2,
          "minimum": 0.0,
          "type": "number"
        },
        "lead_max_yesterday": {
          "default": 1,
          "minimum": 0,
          "type": "integer"
        },
        "lead_rank_weight": {
          "default": 1.0,
          "minimum": 0.0,
          "type": "number"
        },
        "lead_also_covered_weight": {
          "default": 0.0,
          "minimum": 0.0,
          "type": "number"
        },
        "lead_multi_outlet_floor": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "lead_multi_outlet_weight": {
          "default": 0.0,
          "minimum": 0.0,
          "type": "number"
        },
        "lead_multi_outlet_cap": {
          "default": 1.5,
          "minimum": 0.0,
          "type": "number"
        },
        "lead_cluster_min_summary_words": {
          "default": 10,
          "minimum": 0,
          "type": "integer"
        },
        "topic_pills_max": {
          "default": 5,
          "minimum": 1,
          "type": "integer"
        },
        "pill_move_min": {
          "default": 2,
          "maximum": 3,
          "minimum": 1,
          "type": "integer"
        },
        "desk_thin_max": {
          "default": 12,
          "minimum": 1,
          "type": "integer"
        },
        "shell_seed_items": {
          "default": 15,
          "minimum": 1,
          "type": "integer"
        },
        "payload_slow_ms": {
          "default": 1200,
          "maximum": 30000,
          "minimum": 250,
          "type": "integer"
        },
        "repo_url": {
          "default": "https://github.com/miztiik/yen-idhazh",
          "minLength": 1,
          "type": "string"
        },
        "site_title": {
          "default": "yen-idhazh",
          "minLength": 1,
          "type": "string"
        },
        "tagline": {
          "default": "Daily news summaries, with links to their sources.",
          "minLength": 1,
          "type": "string"
        },
        "read_mark_days": {
          "default": 14,
          "minimum": 1,
          "type": "integer"
        },
        "archive_page_size": {
          "default": 25,
          "minimum": 1,
          "type": "integer"
        },
        "archive_top_viewports": {
          "default": 1.0,
          "maximum": 8.0,
          "minimum": 0.5,
          "type": "number"
        },
        "archive_recent_days": {
          "default": 14,
          "maximum": 31,
          "minimum": 1,
          "type": "integer"
        },
        "archive_window_days": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        },
        "offline_version": {
          "default": 1,
          "minimum": 1,
          "type": "integer"
        },
        "offline_retired_through": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "offline_days_kept": {
          "default": 14,
          "maximum": 366,
          "minimum": 1,
          "type": "integer"
        },
        "offline_bytes_kept": {
          "default": 20000000,
          "maximum": 100000000,
          "minimum": 2000000,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "VisualKind": {
      "enum": [
        "chart",
        "whowhat",
        "none"
      ],
      "type": "string"
    },
    "VisualSide": {
      "enum": [
        "above",
        "leading",
        "trailing"
      ],
      "type": "string"
    },
    "VisualType": {
      "enum": [
        "bar",
        "dot",
        "line",
        "area",
        "scatter",
        "bubble",
        "slope",
        "stacked_bar",
        "pie",
        "histogram",
        "timeline",
        "table",
        "flow",
        "comparison",
        "callout",
        "quotecard",
        "whowhat",
        "keyfacts"
      ],
      "type": "string"
    },
    "VisualsConfig": {
      "additionalProperties": false,
      "properties": {
        "enabled_kinds": {
          "items": {
            "$ref": "#/$defs/VisualKind"
          },
          "type": "array"
        },
        "type_selection_enabled": {
          "default": false,
          "type": "boolean"
        },
        "enabled_types": {
          "items": {
            "$ref": "#/$defs/VisualType"
          },
          "maxItems": 18,
          "minItems": 1,
          "type": "array"
        },
        "downgrade_enabled": {
          "default": false,
          "type": "boolean"
        },
        "downgrade_lookback_days": {
          "default": 30,
          "minimum": 1,
          "type": "integer"
        },
        "downgrade_max_samples_per_type": {
          "default": 256,
          "minimum": 1,
          "type": "integer"
        },
        "min_chart_points": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "max_chart_points": {
          "default": 8,
          "minimum": 2,
          "type": "integer"
        },
        "evidence_max_chars": {
          "default": 3200,
          "minimum": 1,
          "type": "integer"
        },
        "evidence_max_readings": {
          "default": 24,
          "minimum": 2,
          "type": "integer"
        },
        "max_pie_parts": {
          "default": 5,
          "maximum": 5,
          "minimum": 2,
          "type": "integer"
        },
        "number_format": {
          "$ref": "#/$defs/NumberFormatConfig"
        },
        "histogram_bins": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "min_diagram_steps": {
          "default": 3,
          "minimum": 2,
          "type": "integer"
        },
        "max_diagram_steps": {
          "default": 6,
          "minimum": 2,
          "type": "integer"
        },
        "downgrade_floor_percentiles": {
          "items": {
            "type": "integer"
          },
          "type": "array"
        },
        "max_output_tokens": {
          "default": 400,
          "minimum": 1,
          "type": "integer"
        },
        "max_facts": {
          "default": 16,
          "minimum": 2,
          "type": "integer"
        },
        "max_label_characters": {
          "default": 40,
          "minimum": 4,
          "type": "integer"
        },
        "lead_words": {
          "default": 150,
          "minimum": 1,
          "type": "integer"
        },
        "request_timeout_minutes": {
          "default": 2.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "asset_base_url": {
          "default": "",
          "type": "string"
        }
      },
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-12-15"
    },
    "run": {
      "$ref": "#/$defs/RunConfig"
    },
    "collect": {
      "$ref": "#/$defs/CollectConfig"
    },
    "extract": {
      "$ref": "#/$defs/ExtractConfig"
    },
    "elements": {
      "$ref": "#/$defs/ElementsConfig"
    },
    "models_file": {
      "pattern": "^models/[a-z0-9]+(?:[.-][a-z0-9]+)*\\.json$",
      "type": "string"
    },
    "summarize": {
      "$ref": "#/$defs/SummarizeConfig"
    },
    "prompt_files": {
      "$ref": "#/$defs/PromptFilesConfig"
    },
    "evaluation": {
      "$ref": "#/$defs/EvaluationConfig"
    },
    "drift": {
      "$ref": "#/$defs/DriftConfig"
    },
    "retention": {
      "$ref": "#/$defs/RetentionConfig"
    },
    "visuals": {
      "$ref": "#/$defs/VisualsConfig"
    },
    "assemble": {
      "$ref": "#/$defs/AssembleConfig"
    },
    "placement": {
      "$ref": "#/$defs/PlacementConfig"
    },
    "lens_weights": {
      "$ref": "#/$defs/LensWeightsConfig"
    },
    "similarity": {
      "$ref": "#/$defs/SimilarityConfig"
    },
    "ui": {
      "$ref": "#/$defs/UiConfig"
    },
    "assist": {
      "$ref": "#/$defs/AssistConfig"
    },
    "classification_encoding": {
      "anyOf": [
        {
          "$ref": "#/$defs/ClassificationEncodingConfig"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "console": {
      "$ref": "#/$defs/ConsoleConfig"
    },
    "page_weight": {
      "$ref": "#/$defs/PageWeightConfig"
    },
    "reference_dataset": {
      "$ref": "#/$defs/ReferenceDatasetConfig"
    },
    "ledger": {
      "$ref": "#/$defs/LedgerConfig"
    },
    "logging": {
      "$ref": "#/$defs/LoggingConfig"
    },
    "model_server": {
      "$ref": "#/$defs/ModelServerConfig"
    },
    "text_analysis": {
      "$ref": "#/$defs/TextAnalysisConfig"
    },
    "observability": {
      "$ref": "#/$defs/ObservabilityConfig"
    }
  },
  "readCompatibility": "additive; absent assemble.top_stories_api and ui multi-outlet lead knobs use declared defaults; absent archive controls use defaults; absent live telemetry ledger fields use the declared defaults; the retired master host-collection setting is discarded; absent summarize length guides and min_summary_chars use defaults; absent visual evidence bounds use the declared defaults; absent prompt_files or task paths use the declared defaults; absent text_analysis and elements.label_kinds use the declared defaults; retired summarize.asks_for_a_visual_plan and prompt_files.generate_labels are refused by name; retired visual type/kind tokens remain readable but never enable production choices; retired console.doubt_rows and drift.extractiveness_rise are discarded; retired finetune and evaluation training-only settings are discarded from configurations dated before 2026-12-06; the retired collect.vertical_feed_floors is discarded from configurations dated before 2026-12-08; the retired run.shard_size and run.max_parallel are discarded from configurations dated before 2026-12-11; the retired collect and assemble story-clustering settings are discarded from configurations dated before 2026-12-13; the retired prompt_files.verify_story_event is discarded from configurations dated before 2026-12-15",
  "required": [
    "models_file"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "app-config.schema.json",
  "version": "2026-12-15",
  "changelog": [
    {
      "version": "2026-12-15",
      "change": "Remove retired prompt_files.verify_story_event.",
      "why": "Stage-2 occurrence verification runs on the native ONNX cross-encoder."
    },
    {
      "version": "2026-12-13",
      "change": "Retire Python plan collect and assemble story-clustering settings.",
      "why": "Feed planning and story clustering own those rules in their own configs."
    },
    {
      "version": "2026-12-11",
      "change": "Remove retired run shard knobs and add prompt_files.verify_story_event.",
      "why": "Feed planning owns worker count, and event verification uses its own prompt."
    },
    {
      "version": "2026-12-08",
      "change": "Remove the retired feed-floor setting.",
      "why": "The production planner selects articles without a feed-to-section assignment."
    },
    {
      "version": "2026-12-06",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;
