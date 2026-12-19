/** Pydantic-owned validation schemas copied for native publication checks. */

export const AppearanceConfigJsonSchema = {
  "$defs": {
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
    "ChartConfig": {
      "additionalProperties": false,
      "properties": {
        "height_px": {
          "default": 220,
          "maximum": 520,
          "minimum": 120,
          "type": "integer"
        },
        "width_px": {
          "default": 760,
          "maximum": 2000,
          "minimum": 240,
          "type": "integer"
        },
        "hover_readout": {
          "default": true,
          "type": "boolean"
        },
        "readout_max_share": {
          "default": 1.0,
          "exclusiveMinimum": 0.0,
          "maximum": 1.0,
          "type": "number"
        },
        "palette": {
          "$ref": "#/$defs/ChartPalette",
          "default": "categorical"
        },
        "tick_density": {
          "default": 6,
          "maximum": 12,
          "minimum": 3,
          "type": "integer"
        },
        "sparkline_height_px": {
          "default": 36,
          "maximum": 96,
          "minimum": 16,
          "type": "integer"
        },
        "story_geometry": {
          "$ref": "#/$defs/StoryChartGeometryConfig"
        }
      },
      "type": "object"
    },
    "ChartPalette": {
      "enum": [
        "categorical",
        "spectral",
        "piyg",
        "sequential"
      ],
      "type": "string"
    },
    "ConsoleChartDescriptionType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.5,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": 0,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleChartStyle": {
      "additionalProperties": false,
      "properties": {
        "axis_width_px": {
          "default": 1,
          "maximum": 2,
          "minimum": 0.5,
          "type": "number"
        },
        "grid_width_px": {
          "default": 1,
          "maximum": 2,
          "minimum": 0.5,
          "type": "number"
        },
        "line_width_px": {
          "default": 2,
          "maximum": 4,
          "minimum": 0.5,
          "type": "number"
        },
        "grid_opacity": {
          "default": 1,
          "exclusiveMinimum": 0,
          "maximum": 1,
          "type": "number"
        },
        "grid_dash_px": {
          "anyOf": [
            {
              "items": {
                "maximum": 16,
                "minimum": 0.5,
                "type": "number"
              },
              "maxItems": 2,
              "minItems": 2,
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "linecap": {
          "default": "round",
          "enum": [
            "butt",
            "round",
            "square"
          ],
          "type": "string"
        }
      },
      "type": "object"
    },
    "ConsoleChartTitleType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1.0625,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.4,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.01,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleColorModes": {
      "additionalProperties": false,
      "properties": {
        "light": {
          "$ref": "#/$defs/ConsoleColors"
        },
        "dark": {
          "$ref": "#/$defs/DarkConsoleColors"
        }
      },
      "type": "object"
    },
    "ConsoleColors": {
      "additionalProperties": false,
      "properties": {
        "canvas": {
          "default": "#eceae4",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "inset": {
          "default": "#e4e1d9",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "surface": {
          "default": "#fffefa",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "raised": {
          "default": "#ffffff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text": {
          "default": "#25251f",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text_secondary": {
          "default": "#5d5950",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text_tertiary": {
          "default": "#757065",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "rule": {
          "default": "#d6d1c5",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "rule_strong": {
          "default": "#aca595",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "accent": {
          "default": "#276419",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "accent_hover": {
          "default": "#1b4612",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "on_accent": {
          "default": "#ffffff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "focus": {
          "default": "#8e0152",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "selected": {
          "default": "#e6f5d0",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_axis": {
          "default": "#b6afa0",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_grid": {
          "default": "#dad6cb",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_measure": {
          "default": "#086bd1",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_published": {
          "default": "#007a64",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_type_proposed": {
          "default": "#24539c",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_stage_extract": {
          "default": "#263967",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_failure_fetch": {
          "default": "#00758f",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_failure_extract": {
          "default": "#527b08",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_planned": {
          "default": "#258e64",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_published": {
          "default": "#086bd1",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_failed": {
          "default": "#cd4b59",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_share": {
          "default": "#193b66",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_warning": {
          "default": "#c48349",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_input_cut_feeds": {
          "default": [
            "#258eb4",
            "#086bd1",
            "#9f1853",
            "#c48349",
            "#cd4b59"
          ],
          "maxItems": 5,
          "minItems": 5,
          "prefixItems": [
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            }
          ],
          "type": "array"
        },
        "chart_parked_wait": {
          "default": "#a64f2a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_hardware_read": {
          "default": "#23804a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_hardware_written": {
          "default": "#9f1853",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_timing_faster": {
          "default": "#25864e",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_timing_slower": {
          "default": "#e0523a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_ice": {
          "default": "#4093e2",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_blue": {
          "default": "#347ada",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_violet": {
          "default": "#7858c5",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_yellow": {
          "default": "#e1b830",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_context_limit": {
          "default": "#c33442",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_lower": {
          "default": "#267d75",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_middle": {
          "default": "#777fad",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_upper": {
          "default": "#c35088",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_baseline_brier": {
          "default": "#a64f2a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_quiet": {
          "default": "#faf8f4",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_moderate": {
          "default": "#f8f1e0",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_significant": {
          "default": "#fceee8",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_unclear": {
          "default": "#e8ce24",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_split": {
          "default": "#78cbee",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_written": {
          "default": "#258e64",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_partial": {
          "default": "#e2b019",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_deferred": {
          "default": "#d97f14",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_limit": {
          "default": "#3b769c",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_failed": {
          "default": "#dc3626",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_no_run": {
          "default": "#c9522b",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_crosshair": {
          "default": "#1f6f4a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "headline_delta_good": {
          "default": "#148329",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "headline_delta_bad": {
          "default": "#c81e1e",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "categorical": {
          "items": {
            "pattern": "^#[0-9a-f]{6}$",
            "type": "string"
          },
          "maxItems": 8,
          "minItems": 8,
          "type": "array"
        }
      },
      "type": "object"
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
    "ConsoleControlType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 0.875,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.25,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 500,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": 0,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleDarkElevation": {
      "additionalProperties": false,
      "properties": {
        "panel": {
          "$ref": "#/$defs/ConsoleDarkPanelShadow"
        },
        "floating": {
          "$ref": "#/$defs/ConsoleDarkFloatingShadow"
        }
      },
      "type": "object"
    },
    "ConsoleDarkFloatingShadow": {
      "additionalProperties": false,
      "properties": {
        "y_px": {
          "default": 10,
          "maximum": 16,
          "minimum": 0,
          "type": "number"
        },
        "blur_px": {
          "default": 26,
          "maximum": 32,
          "minimum": 0,
          "type": "number"
        },
        "alpha": {
          "default": 0.54,
          "maximum": 0.6,
          "minimum": 0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleDarkPanelShadow": {
      "additionalProperties": false,
      "properties": {
        "y_px": {
          "default": 2,
          "maximum": 16,
          "minimum": 0,
          "type": "number"
        },
        "blur_px": {
          "default": 8,
          "maximum": 32,
          "minimum": 0,
          "type": "number"
        },
        "alpha": {
          "default": 0.42,
          "maximum": 0.6,
          "minimum": 0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleElevation": {
      "additionalProperties": false,
      "properties": {
        "light": {
          "$ref": "#/$defs/ConsoleLightElevation"
        },
        "dark": {
          "$ref": "#/$defs/ConsoleDarkElevation"
        }
      },
      "type": "object"
    },
    "ConsoleFloatingShadow": {
      "additionalProperties": false,
      "properties": {
        "y_px": {
          "default": 8,
          "maximum": 16,
          "minimum": 0,
          "type": "number"
        },
        "blur_px": {
          "default": 20,
          "maximum": 32,
          "minimum": 0,
          "type": "number"
        },
        "alpha": {
          "default": 0.16,
          "maximum": 0.6,
          "minimum": 0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleGroupType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1.25,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.6,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.015,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleLayout": {
      "additionalProperties": false,
      "properties": {
        "rail_width_rem": {
          "default": 12.75,
          "maximum": 18,
          "minimum": 8,
          "type": "number"
        },
        "rail_collapsed_width_rem": {
          "default": 3.35,
          "maximum": 5,
          "minimum": 2.75,
          "type": "number"
        },
        "header_min_height_rem": {
          "default": 3.25,
          "maximum": 5,
          "minimum": 3,
          "type": "number"
        },
        "rail_padding_rem": {
          "default": 1,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "rail_gap_rem": {
          "default": 0.5,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "content_gap_rem": {
          "default": 1.5,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "control_min_height_rem": {
          "default": 2.75,
          "maximum": 4,
          "minimum": 2.75,
          "type": "number"
        },
        "control_padding_inline_rem": {
          "default": 0.75,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "control_padding_block_rem": {
          "default": 0.25,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "control_gap_rem": {
          "default": 0.5,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "panel_padding_rem": {
          "default": 1,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "panel_gap_rem": {
          "default": 1,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "group_gap_rem": {
          "default": 1.5,
          "maximum": 4,
          "minimum": 0,
          "type": "number"
        },
        "columns_wide": {
          "default": 2,
          "maximum": 2,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "ConsoleLightElevation": {
      "additionalProperties": false,
      "properties": {
        "panel": {
          "$ref": "#/$defs/ConsolePanelShadow"
        },
        "floating": {
          "$ref": "#/$defs/ConsoleFloatingShadow"
        }
      },
      "type": "object"
    },
    "ConsolePageType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1.75,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 2.15,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.02,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsolePanelShadow": {
      "additionalProperties": false,
      "properties": {
        "y_px": {
          "default": 1,
          "maximum": 16,
          "minimum": 0,
          "type": "number"
        },
        "blur_px": {
          "default": 4,
          "maximum": 32,
          "minimum": 0,
          "type": "number"
        },
        "alpha": {
          "default": 0.09,
          "maximum": 0.6,
          "minimum": 0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsolePanelType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1.0625,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.4,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.01,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleRadii": {
      "additionalProperties": false,
      "properties": {
        "control_rem": {
          "default": 0.25,
          "maximum": 2,
          "minimum": 0,
          "type": "number"
        },
        "panel_rem": {
          "default": 0.5,
          "maximum": 2,
          "minimum": 0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleSmallType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 0.75,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": 0,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleStyleConfig": {
      "additionalProperties": false,
      "properties": {
        "colors": {
          "$ref": "#/$defs/ConsoleColorModes"
        },
        "hardware_l3": {
          "patternProperties": {
            "^[1-9][0-9]{0,14}$": {
              "$ref": "#/$defs/HardwareL3Paint"
            }
          },
          "type": "object"
        },
        "typography": {
          "$ref": "#/$defs/ConsoleTypography"
        },
        "layout": {
          "$ref": "#/$defs/ConsoleLayout"
        },
        "radii": {
          "$ref": "#/$defs/ConsoleRadii"
        },
        "elevation": {
          "$ref": "#/$defs/ConsoleElevation"
        },
        "chart": {
          "$ref": "#/$defs/ConsoleChartStyle"
        }
      },
      "type": "object"
    },
    "ConsoleSubpanelType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 0.9375,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.3,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.005,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 0.875,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 1.25,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 400,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": 0,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "ConsoleTypography": {
      "additionalProperties": false,
      "properties": {
        "ui_face": {
          "default": "inter",
          "enum": [
            "inter",
            "system-sans",
            "system-mono",
            "system-serif"
          ],
          "type": "string"
        },
        "heading_face": {
          "default": "inter",
          "enum": [
            "inter",
            "system-sans",
            "system-mono",
            "system-serif"
          ],
          "type": "string"
        },
        "data_face": {
          "default": "inter",
          "enum": [
            "inter",
            "system-sans",
            "system-mono",
            "system-serif"
          ],
          "type": "string"
        },
        "chart_title_face": {
          "default": "inter",
          "enum": [
            "inter",
            "system-sans",
            "system-mono",
            "system-serif"
          ],
          "type": "string"
        },
        "chart_description_face": {
          "default": "inter",
          "enum": [
            "inter",
            "system-sans",
            "system-mono",
            "system-serif"
          ],
          "type": "string"
        },
        "small": {
          "$ref": "#/$defs/ConsoleSmallType"
        },
        "body": {
          "$ref": "#/$defs/ConsoleType"
        },
        "control": {
          "$ref": "#/$defs/ConsoleControlType"
        },
        "subpanel_title": {
          "$ref": "#/$defs/ConsoleSubpanelType"
        },
        "panel_title": {
          "$ref": "#/$defs/ConsolePanelType"
        },
        "group_title": {
          "$ref": "#/$defs/ConsoleGroupType"
        },
        "page_title": {
          "$ref": "#/$defs/ConsolePageType"
        },
        "value": {
          "$ref": "#/$defs/ConsoleValueType"
        },
        "chart_title": {
          "$ref": "#/$defs/ConsoleChartTitleType"
        },
        "chart_description": {
          "$ref": "#/$defs/ConsoleChartDescriptionType"
        }
      },
      "type": "object"
    },
    "ConsoleValueType": {
      "additionalProperties": false,
      "properties": {
        "size_rem": {
          "default": 1.75,
          "maximum": 4,
          "minimum": 0.75,
          "type": "number"
        },
        "leading_rem": {
          "default": 2,
          "maximum": 8,
          "minimum": 0.75,
          "type": "number"
        },
        "weight": {
          "default": 600,
          "maximum": 900,
          "minimum": 100,
          "type": "integer"
        },
        "tracking_em": {
          "default": -0.02,
          "maximum": 0.2,
          "minimum": -0.1,
          "type": "number"
        }
      },
      "type": "object"
    },
    "DarkConsoleColors": {
      "additionalProperties": false,
      "properties": {
        "canvas": {
          "default": "#151513",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "inset": {
          "default": "#11110f",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "surface": {
          "default": "#21211e",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "raised": {
          "default": "#2b2b27",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text": {
          "default": "#f0ede5",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text_secondary": {
          "default": "#c1bcb1",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text_tertiary": {
          "default": "#969084",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "rule": {
          "default": "#34342e",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "rule_strong": {
          "default": "#58554a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "accent": {
          "default": "#b8e186",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "accent_hover": {
          "default": "#e6f5d0",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "on_accent": {
          "default": "#122722",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "focus": {
          "default": "#de77ae",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "selected": {
          "default": "#1b4612",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_axis": {
          "default": "#565348",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_grid": {
          "default": "#393932",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_measure": {
          "default": "#6eaeff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_published": {
          "default": "#4dd8b2",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_type_proposed": {
          "default": "#8bb8ff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_stage_extract": {
          "default": "#8097d9",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_failure_fetch": {
          "default": "#48cae6",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_failure_extract": {
          "default": "#b6de4f",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_planned": {
          "default": "#48c99b",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_published": {
          "default": "#6eaeff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_failed": {
          "default": "#e9697c",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_share": {
          "default": "#daebff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_run_warning": {
          "default": "#e5b77f",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_input_cut_feeds": {
          "default": [
            "#258eb4",
            "#086bd1",
            "#9f1853",
            "#c48349",
            "#cd4b59"
          ],
          "maxItems": 5,
          "minItems": 5,
          "prefixItems": [
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            },
            {
              "pattern": "^#[0-9a-f]{6}$",
              "type": "string"
            }
          ],
          "type": "array"
        },
        "chart_parked_wait": {
          "default": "#f3a579",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_hardware_read": {
          "default": "#54cf83",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_hardware_written": {
          "default": "#ff7eb6",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_timing_faster": {
          "default": "#64cc88",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_timing_slower": {
          "default": "#e0523a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_ice": {
          "default": "#8bcaff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_blue": {
          "default": "#5599ed",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_violet": {
          "default": "#b098f2",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_thermal_yellow": {
          "default": "#f8d659",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_context_limit": {
          "default": "#fa6f7a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_lower": {
          "default": "#5cc3b3",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_middle": {
          "default": "#8b97c9",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_draw_upper": {
          "default": "#e986b8",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_baseline_brier": {
          "default": "#f3a579",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_quiet": {
          "default": "#262622",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_moderate": {
          "default": "#392f20",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_psi_significant": {
          "default": "#392924",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_unclear": {
          "default": "#ffe252",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "judge_split": {
          "default": "#78cbee",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_written": {
          "default": "#48c99b",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_partial": {
          "default": "#f7ce46",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_deferred": {
          "default": "#f2b54b",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_limit": {
          "default": "#74b6de",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_failed": {
          "default": "#ff5a52",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "operation_no_run": {
          "default": "#f0836c",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "chart_crosshair": {
          "default": "#48c99b",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "headline_delta_good": {
          "default": "#38d954",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "headline_delta_bad": {
          "default": "#ff5a52",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "categorical": {
          "items": {
            "pattern": "^#[0-9a-f]{6}$",
            "type": "string"
          },
          "maxItems": 8,
          "minItems": 8,
          "type": "array"
        }
      },
      "type": "object"
    },
    "DarkReaderPaletteTheme": {
      "additionalProperties": false,
      "properties": {
        "sentiment": {
          "$ref": "#/$defs/SentimentPalette"
        },
        "stance_pairs": {
          "items": {
            "$ref": "#/$defs/StancePair"
          },
          "maxItems": 12,
          "minItems": 5,
          "type": "array"
        },
        "label_ramp": {
          "$ref": "#/$defs/OklchRampConfig"
        },
        "source_ramp": {
          "$ref": "#/$defs/OklchRampConfig"
        }
      },
      "type": "object"
    },
    "DarkStoryComparisonColors": {
      "additionalProperties": false,
      "properties": {
        "measure": {
          "default": "#a56eff",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "above_zero": {
          "default": "#64bb88",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "below_zero": {
          "default": "#bb4e5a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        }
      },
      "type": "object"
    },
    "FrameConfig": {
      "additionalProperties": false,
      "properties": {
        "reading_max_px": {
          "default": 1280,
          "maximum": 1600,
          "minimum": 960,
          "type": "integer"
        },
        "console_max_px": {
          "anyOf": [
            {
              "maximum": 2000,
              "minimum": 1100,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "measure_ch": {
          "default": 68,
          "maximum": 80,
          "minimum": 52,
          "type": "integer"
        },
        "gutter_min_px": {
          "default": 16,
          "maximum": 32,
          "minimum": 8,
          "type": "integer"
        },
        "gutter_max_px": {
          "default": 32,
          "maximum": 64,
          "minimum": 16,
          "type": "integer"
        },
        "breakpoints_px": {
          "items": {
            "type": "integer"
          },
          "maxItems": 3,
          "minItems": 3,
          "type": "array"
        },
        "zone_mark_rem": {
          "default": 1.75,
          "maximum": 4.0,
          "minimum": 1.0,
          "type": "number"
        },
        "zone_rail_rem": {
          "default": 14.0,
          "maximum": 24.0,
          "minimum": 8.0,
          "type": "number"
        },
        "zone_aside_rem": {
          "default": 18.0,
          "maximum": 27.0,
          "minimum": 12.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "HardwareL3Paint": {
      "additionalProperties": false,
      "properties": {
        "light": {
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "dark": {
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        }
      },
      "required": [
        "light",
        "dark"
      ],
      "type": "object"
    },
    "IconsConfig": {
      "additionalProperties": false,
      "properties": {
        "size_px": {
          "default": 16,
          "maximum": 32,
          "minimum": 12,
          "type": "integer"
        },
        "stroke_px": {
          "default": 1.5,
          "maximum": 3.0,
          "minimum": 0.5,
          "type": "number"
        },
        "tint_mode": {
          "$ref": "#/$defs/TintMode",
          "default": "semantic"
        },
        "topic_icons_enabled": {
          "default": true,
          "type": "boolean"
        }
      },
      "type": "object"
    },
    "LightStoryComparisonColors": {
      "additionalProperties": false,
      "properties": {
        "measure": {
          "default": "#6929c4",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "above_zero": {
          "default": "#206e49",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "below_zero": {
          "default": "#a02b43",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        }
      },
      "type": "object"
    },
    "MotionConfig": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "default": true,
          "type": "boolean"
        },
        "duration_fast_ms": {
          "default": 120,
          "maximum": 400,
          "minimum": 0,
          "type": "integer"
        },
        "duration_base_ms": {
          "default": 200,
          "maximum": 600,
          "minimum": 0,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "OklchRampConfig": {
      "additionalProperties": false,
      "properties": {
        "count": {
          "default": 8,
          "maximum": 24,
          "minimum": 6,
          "type": "integer"
        },
        "hue_start_deg": {
          "default": 240.0,
          "exclusiveMaximum": 360.0,
          "minimum": 0.0,
          "type": "number"
        },
        "hue_step_deg": {
          "default": 45.0,
          "exclusiveMaximum": 360.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "bg_lightness": {
          "default": 0.94,
          "exclusiveMaximum": 1.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "bg_chroma": {
          "default": 0.026,
          "maximum": 0.25,
          "minimum": 0.0,
          "type": "number"
        },
        "text_lightness": {
          "default": 0.36,
          "exclusiveMaximum": 1.0,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "text_chroma": {
          "default": 0.072,
          "maximum": 0.25,
          "minimum": 0.0,
          "type": "number"
        },
        "min_text_contrast": {
          "default": 4.5,
          "maximum": 12.0,
          "minimum": 4.5,
          "type": "number"
        },
        "min_surface_contrast": {
          "default": 1.15,
          "maximum": 5.0,
          "minimum": 1.0,
          "type": "number"
        }
      },
      "type": "object"
    },
    "PillTone": {
      "additionalProperties": false,
      "properties": {
        "bg": {
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "text": {
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "border": {
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        }
      },
      "required": [
        "bg",
        "text",
        "border"
      ],
      "type": "object"
    },
    "ReaderPaletteConfig": {
      "additionalProperties": false,
      "properties": {
        "light": {
          "$ref": "#/$defs/ReaderPaletteTheme"
        },
        "dark": {
          "$ref": "#/$defs/DarkReaderPaletteTheme"
        }
      },
      "type": "object"
    },
    "ReaderPaletteTheme": {
      "additionalProperties": false,
      "properties": {
        "sentiment": {
          "$ref": "#/$defs/SentimentPalette"
        },
        "stance_pairs": {
          "items": {
            "$ref": "#/$defs/StancePair"
          },
          "maxItems": 12,
          "minItems": 5,
          "type": "array"
        },
        "label_ramp": {
          "$ref": "#/$defs/OklchRampConfig"
        },
        "source_ramp": {
          "$ref": "#/$defs/OklchRampConfig"
        }
      },
      "type": "object"
    },
    "SentimentPalette": {
      "additionalProperties": false,
      "properties": {
        "positive": {
          "$ref": "#/$defs/PillTone"
        },
        "negative": {
          "$ref": "#/$defs/PillTone"
        },
        "neutral": {
          "$ref": "#/$defs/PillTone"
        }
      },
      "type": "object"
    },
    "StancePair": {
      "additionalProperties": false,
      "properties": {
        "a": {
          "$ref": "#/$defs/PillTone"
        },
        "b": {
          "$ref": "#/$defs/PillTone"
        }
      },
      "required": [
        "a",
        "b"
      ],
      "type": "object"
    },
    "StoryChartGeometryConfig": {
      "additionalProperties": false,
      "properties": {
        "row_height_px": {
          "default": 44,
          "maximum": 64,
          "minimum": 32,
          "type": "integer"
        },
        "row_padding_share": {
          "default": 0.16,
          "exclusiveMinimum": 0.0,
          "maximum": 0.4,
          "type": "number"
        },
        "bar_height_share": {
          "default": 0.42,
          "exclusiveMinimum": 0.0,
          "maximum": 0.8,
          "type": "number"
        },
        "axis_band_px": {
          "default": 26,
          "maximum": 64,
          "minimum": 16,
          "type": "integer"
        },
        "axis_line_width_px": {
          "default": 1.0,
          "exclusiveMinimum": 0.0,
          "maximum": 3.0,
          "type": "number"
        },
        "axis_label_offset_px": {
          "default": 16,
          "maximum": 32,
          "minimum": 8,
          "type": "integer"
        },
        "mark_outline_width_px": {
          "default": 1.0,
          "exclusiveMinimum": 0.0,
          "maximum": 3.0,
          "type": "number"
        },
        "value_gutter_share": {
          "default": 0.16,
          "exclusiveMinimum": 0.0,
          "maximum": 0.4,
          "type": "number"
        },
        "value_gap_px": {
          "default": 8,
          "maximum": 24,
          "minimum": 2,
          "type": "integer"
        },
        "bar_corner_radius_px": {
          "default": 3,
          "maximum": 12,
          "minimum": 0,
          "type": "integer"
        },
        "dot_radius_px": {
          "default": 4.0,
          "maximum": 10.0,
          "minimum": 2.0,
          "type": "number"
        },
        "dot_category_label_share": {
          "default": 0.22,
          "exclusiveMinimum": 0.0,
          "maximum": 0.5,
          "type": "number"
        },
        "slope_header_band_px": {
          "default": 32,
          "maximum": 64,
          "minimum": 20,
          "type": "integer"
        },
        "slope_footer_band_px": {
          "default": 28,
          "maximum": 64,
          "minimum": 16,
          "type": "integer"
        },
        "slope_min_height_px": {
          "default": 128,
          "maximum": 320,
          "minimum": 80,
          "type": "integer"
        },
        "slope_column_share": {
          "default": 0.3,
          "maximum": 0.45,
          "minimum": 0.25,
          "type": "number"
        },
        "slope_line_width_px": {
          "default": 2.0,
          "exclusiveMinimum": 0.0,
          "maximum": 5.0,
          "type": "number"
        },
        "slope_highlight_line_width_px": {
          "default": 3.0,
          "exclusiveMinimum": 0.0,
          "maximum": 6.0,
          "type": "number"
        },
        "line_min_height_px": {
          "default": 176,
          "maximum": 320,
          "minimum": 120,
          "type": "integer"
        },
        "line_axis_margin_left_px": {
          "default": 48,
          "maximum": 96,
          "minimum": 32,
          "type": "integer"
        },
        "line_axis_margin_top_px": {
          "default": 24,
          "maximum": 64,
          "minimum": 16,
          "type": "integer"
        },
        "line_width_px": {
          "default": 2.0,
          "exclusiveMinimum": 0.0,
          "maximum": 5.0,
          "type": "number"
        },
        "scatter_height_px": {
          "default": 220,
          "maximum": 400,
          "minimum": 160,
          "type": "integer"
        },
        "scatter_margin_left_px": {
          "default": 56,
          "maximum": 96,
          "minimum": 32,
          "type": "integer"
        },
        "scatter_margin_right_px": {
          "default": 24,
          "maximum": 64,
          "minimum": 16,
          "type": "integer"
        },
        "scatter_margin_top_px": {
          "default": 32,
          "maximum": 64,
          "minimum": 24,
          "type": "integer"
        },
        "scatter_margin_bottom_px": {
          "default": 48,
          "maximum": 96,
          "minimum": 32,
          "type": "integer"
        },
        "bubble_max_radius_share": {
          "default": 0.25,
          "exclusiveMaximum": 0.5,
          "exclusiveMinimum": 0.0,
          "type": "number"
        },
        "line_series_dash_arrays": {
          "default": [
            "none",
            "8 4",
            "2 3",
            "8 2 2 2",
            "1 3",
            "12 3",
            "4 2 1 2",
            "3 1 1 1"
          ],
          "items": {
            "type": "string"
          },
          "maxItems": 8,
          "minItems": 8,
          "type": "array"
        }
      },
      "type": "object"
    },
    "StoryComparisonColors": {
      "additionalProperties": false,
      "properties": {
        "light": {
          "$ref": "#/$defs/LightStoryComparisonColors"
        },
        "dark": {
          "$ref": "#/$defs/DarkStoryComparisonColors"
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
    "ThemeConfig": {
      "additionalProperties": false,
      "properties": {
        "gradient_enabled": {
          "default": true,
          "type": "boolean"
        },
        "elevation_enabled": {
          "default": true,
          "type": "boolean"
        },
        "display_face_enabled": {
          "default": true,
          "type": "boolean"
        },
        "surface_tint_alpha": {
          "default": 0.07,
          "maximum": 0.15,
          "minimum": 0.0,
          "type": "number"
        },
        "movement_good_light": {
          "default": "#2f6f5e",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "movement_bad_light": {
          "default": "#96453a",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "movement_good_dark": {
          "default": "#7fc9ae",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        },
        "movement_bad_dark": {
          "default": "#e3a396",
          "pattern": "^#[0-9a-f]{6}$",
          "type": "string"
        }
      },
      "type": "object"
    },
    "TintMode": {
      "enum": [
        "semantic",
        "mono"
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
    "VisualSide": {
      "enum": [
        "above",
        "leading",
        "trailing"
      ],
      "type": "string"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-12-15"
    },
    "digest": {
      "$ref": "#/$defs/UiConfig"
    },
    "console": {
      "$ref": "#/$defs/ConsoleConfig"
    },
    "console_style": {
      "$ref": "#/$defs/ConsoleStyleConfig"
    },
    "assist": {
      "$ref": "#/$defs/AssistConfig"
    },
    "frame": {
      "$ref": "#/$defs/FrameConfig"
    },
    "theme": {
      "$ref": "#/$defs/ThemeConfig"
    },
    "chart": {
      "$ref": "#/$defs/ChartConfig"
    },
    "story_comparison_colors": {
      "$ref": "#/$defs/StoryComparisonColors"
    },
    "reader_palette": {
      "$ref": "#/$defs/ReaderPaletteConfig"
    },
    "icons": {
      "$ref": "#/$defs/IconsConfig"
    },
    "motion": {
      "$ref": "#/$defs/MotionConfig"
    }
  },
  "readCompatibility": "additive; absent digest multi-outlet lead knobs use declared defaults; absent archive controls and console_style blocks/leaves use declared defaults, including measurement, published count, chart-type proposal, Extract, failure stages, Run health, Operations, Hardware L3, judge draw, outcome, calibration and PSI, and the thermal ramp; retired Hardware-specific pressure palettes and room stops are discarded; Hardware token flow, timing colors, and Summaries chart type and paint roles; absent group_title and subpanel_title typography roles, rail_collapsed_width_rem, dark elevation defaults, and headline_delta colors inherit declared defaults; absent story comparison color and reader_palette settings use declared defaults; style arrays replace whole; numeric console frame maxima retain their caps and null selects the full window; chart.palette adds spectral and piyg while prior choices remain accepted; retired console.doubt_rows is discarded on read",
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "appearance-config.schema.json",
  "version": "2026-12-15",
  "changelog": [
    {
      "version": "2026-12-15",
      "change": "Add Console chart_crosshair color for green guides and side-outlined bands.",
      "why": "Older appearance files inherit theme-tuned botanical green crosshair defaults."
    },
    {
      "version": "2026-12-14",
      "change": "Add Operations partial, limit, and no-run colors and refine deferred/failed.",
      "why": "Older appearance files inherit distinct Gardener and Operations status defaults."
    },
    {
      "version": "2026-12-09",
      "change": "Add Console headline delta good/bad colors for HeadlineMetric pills.",
      "why": "Older appearance files inherit headline delta defaults without repainting charts."
    },
    {
      "version": "2026-12-08",
      "change": "Add Console heading roles, collapsible rail width, and panel elevation.",
      "why": "Older appearance files inherit new heading, rail, and elevation defaults."
    },
    {
      "version": "2026-09-30",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;

export const AppearanceConfigDefaults = {
  "version": "2026-12-15",
  "digest": {
    "sections": [
      "notice",
      "topics",
      "leads",
      "items"
    ],
    "theme_default": "dark",
    "visual_side": "trailing",
    "source_mark": true,
    "draw_same_story": true,
    "show_filter": true,
    "filter_min_chars": 2,
    "filter_settle_ms": 120,
    "items_per_topic": 3,
    "leading_stories": 5,
    "leading_per_desk": 2,
    "leading_min": 3,
    "lead_cluster_floor": 3,
    "lead_shared_subject_weight": 0.2,
    "lead_max_yesterday": 1,
    "lead_rank_weight": 1.0,
    "lead_also_covered_weight": 0.0,
    "lead_multi_outlet_floor": 3,
    "lead_multi_outlet_weight": 0.0,
    "lead_multi_outlet_cap": 1.5,
    "lead_cluster_min_summary_words": 10,
    "topic_pills_max": 5,
    "pill_move_min": 2,
    "desk_thin_max": 12,
    "shell_seed_items": 15,
    "payload_slow_ms": 1200,
    "repo_url": "https://github.com/miztiik/yen-idhazh",
    "site_title": "yen-idhazh",
    "tagline": "Daily news summaries, with links to their sources.",
    "read_mark_days": 14,
    "archive_page_size": 25,
    "archive_top_viewports": 1.0,
    "archive_recent_days": 14,
    "archive_window_days": 30,
    "offline_version": 1,
    "offline_retired_through": 0,
    "offline_days_kept": 14,
    "offline_bytes_kept": 20000000
  },
  "console": {
    "tile_min_px": 6,
    "default_window_days": 14,
    "window_presets": [
      1,
      7,
      14,
      30,
      90
    ],
    "today_anchor": "right",
    "completeness_grace_days": 1,
    "min_window_days": 1,
    "max_window_days": 366,
    "min_attempts_for_rate": 5,
    "faithfulness_axis_step": 5,
    "faithfulness_axis_floor_max": 75,
    "chart_height": 220,
    "chart_width": 760,
    "shimmer_after_ms": 400,
    "failure_list_max": 25,
    "source_rows": 10,
    "feed_rows": 10,
    "timeline_bars": 120,
    "chart_rule_days": 14,
    "chart_minutes_target": 6.0,
    "chart_coverage_pct": 5.0,
    "fleet_min_rows": 160,
    "fleet_top_kinds": 4,
    "bandwidth_min_kinds": 3,
    "machine_colour_stops": 5,
    "machine_colour_floor_share": 0.4,
    "absent_hatch_degrees": 45,
    "fleet_dot_max_px": 8,
    "processor_lost_pct_marked": 1.0,
    "processor_lost_pct_named": 10.0,
    "model_disk_reads_marked": 1,
    "model_disk_reads_named": 1,
    "context_high_percentile": 99.0,
    "context_cut_off_reason": "length",
    "explorer_chrome": "workbench",
    "explorer_row_page": 50,
    "explorer_max_rows": 1000,
    "explorer_max_files": 128,
    "explorer_max_fetch_bytes": 67108864,
    "explorer_query_max_chars": 5790,
    "explorer_link_max_bytes": 8192,
    "explorer_reach_days": 365,
    "explorer_chart_min_rows": 3,
    "explorer_rank_max": 30,
    "explorer_saved_max": 20,
    "explorer_history_max": 10,
    "explorer_save_name_max_chars": 40,
    "explorer_series_floor_share": 0.05,
    "explorer_readout_lines": [
      4,
      3,
      4,
      3
    ],
    "explorer_role_slots_per_line": [
      1,
      2,
      3,
      4
    ],
    "explorer_chart_note_lines": [
      2,
      2,
      1,
      1
    ],
    "explorer_notice_ms": 6000,
    "explorer_editor_lines_shown": [
      8,
      4
    ],
    "explorer_strip_shown": [
      0,
      6
    ],
    "explorer_cell_max_ch": 40,
    "explorer_bar_spread_share": 0.5,
    "explorer_counter_from_share": 0.9,
    "explorer_examples": [
      {
        "id": "throughput-by-machine",
        "title": "Prompt throughput by machine kind",
        "ledgers": [
          "host-fingerprint",
          "task-performance"
        ],
        "days": 14,
        "sql": "WITH hosts AS (\n  SELECT * FROM \"host-fingerprint\"\n  UNION ALL BY NAME\n  SELECT NULL::BIGINT AS server_prompt_tokens, NULL::DOUBLE AS server_prompt_seconds WHERE FALSE\n), serving AS (\n  SELECT host_unit_id, run_id, attempt, count(*) AS observations,\n         max(\"llamacpp:prompt_tokens_total\") AS tokens, max(\"llamacpp:prompt_seconds_total\") AS seconds\n  FROM \"task-performance\"\n  WHERE pipeline_name = 'digest' AND task_name = 'serve-summarizer'\n    AND task_kind = 'model-serving' AND host_unit_id IS NOT NULL\n  GROUP BY host_unit_id, run_id, attempt\n), paired AS (\n  SELECT h.cpu_model,\n    CASE WHEN s.observations = 1 THEN s.tokens\n         WHEN s.observations IS NULL AND h.version >= '2026-09-19' THEN h.server_prompt_tokens END AS tokens,\n    CASE WHEN s.observations = 1 THEN s.seconds\n         WHEN s.observations IS NULL AND h.version >= '2026-09-19' THEN h.server_prompt_seconds END AS seconds\n  FROM hosts h LEFT JOIN serving s\n    ON h.unit_id = s.host_unit_id AND h.run_id = s.run_id AND h.attempt = s.attempt\n)\nSELECT cpu_model, sum(tokens) / sum(seconds) AS prompt_tokens_per_second, count(*) AS jobs\nFROM paired WHERE tokens >= 0 AND isfinite(seconds) AND seconds > 0\nGROUP BY cpu_model ORDER BY prompt_tokens_per_second DESC"
      },
      {
        "id": "feeds-gone-quiet",
        "title": "Feeds with no good fetch in the span",
        "ledgers": [
          "feed-health"
        ],
        "days": 14,
        "sql": "SELECT feed_id, count(*) AS checks, max(CAST(checked_at AS TIMESTAMP)) AS latest_recorded_lower_bound_utc FROM \"feed-health\" GROUP BY feed_id HAVING count(*) FILTER (WHERE outcome = 'ok') = 0 ORDER BY checks DESC"
      },
      {
        "id": "why-items-failed",
        "title": "What failed to summarize, and why",
        "ledgers": [
          "item-health"
        ],
        "days": 14,
        "sql": "SELECT stage, code, count(*) AS items FROM \"item-health\" WHERE outcome = 'failed' GROUP BY stage, code ORDER BY items DESC"
      },
      {
        "id": "scored-per-day",
        "title": "Summaries scored, day by day",
        "ledgers": [
          "summary-quality-evals"
        ],
        "days": 14,
        "sql": "SELECT date, count(*) AS scored FROM \"summary-quality-evals\" GROUP BY date ORDER BY date"
      }
    ]
  },
  "console_style": {
    "colors": {
      "light": {
        "canvas": "#eceae4",
        "inset": "#e4e1d9",
        "surface": "#fffefa",
        "raised": "#ffffff",
        "text": "#25251f",
        "text_secondary": "#5d5950",
        "text_tertiary": "#757065",
        "rule": "#d6d1c5",
        "rule_strong": "#aca595",
        "accent": "#276419",
        "accent_hover": "#1b4612",
        "on_accent": "#ffffff",
        "focus": "#8e0152",
        "selected": "#e6f5d0",
        "chart_axis": "#b6afa0",
        "chart_grid": "#dad6cb",
        "chart_measure": "#086bd1",
        "chart_published": "#007a64",
        "chart_type_proposed": "#24539c",
        "chart_stage_extract": "#263967",
        "chart_failure_fetch": "#00758f",
        "chart_failure_extract": "#527b08",
        "chart_run_planned": "#258e64",
        "chart_run_published": "#086bd1",
        "chart_run_failed": "#cd4b59",
        "chart_run_share": "#193b66",
        "chart_run_warning": "#c48349",
        "chart_input_cut_feeds": [
          "#258eb4",
          "#086bd1",
          "#9f1853",
          "#c48349",
          "#cd4b59"
        ],
        "chart_parked_wait": "#a64f2a",
        "chart_hardware_read": "#23804a",
        "chart_hardware_written": "#9f1853",
        "chart_timing_faster": "#25864e",
        "chart_timing_slower": "#e0523a",
        "chart_thermal_ice": "#4093e2",
        "chart_thermal_blue": "#347ada",
        "chart_thermal_violet": "#7858c5",
        "chart_thermal_yellow": "#e1b830",
        "chart_context_limit": "#c33442",
        "judge_draw_lower": "#267d75",
        "judge_draw_middle": "#777fad",
        "judge_draw_upper": "#c35088",
        "judge_baseline_brier": "#a64f2a",
        "judge_psi_quiet": "#faf8f4",
        "judge_psi_moderate": "#f8f1e0",
        "judge_psi_significant": "#fceee8",
        "judge_unclear": "#e8ce24",
        "judge_split": "#78cbee",
        "operation_written": "#258e64",
        "operation_partial": "#e2b019",
        "operation_deferred": "#d97f14",
        "operation_limit": "#3b769c",
        "operation_failed": "#dc3626",
        "operation_no_run": "#c9522b",
        "chart_crosshair": "#1f6f4a",
        "headline_delta_good": "#148329",
        "headline_delta_bad": "#c81e1e",
        "categorical": [
          "#126e81",
          "#1746a2",
          "#9f1853",
          "#343a3f",
          "#2773ad",
          "#8b538e",
          "#243d72",
          "#6a7078"
        ]
      },
      "dark": {
        "canvas": "#151513",
        "inset": "#11110f",
        "surface": "#21211e",
        "raised": "#2b2b27",
        "text": "#f0ede5",
        "text_secondary": "#c1bcb1",
        "text_tertiary": "#969084",
        "rule": "#34342e",
        "rule_strong": "#58554a",
        "accent": "#b8e186",
        "accent_hover": "#e6f5d0",
        "on_accent": "#122722",
        "focus": "#de77ae",
        "selected": "#1b4612",
        "chart_axis": "#565348",
        "chart_grid": "#393932",
        "chart_measure": "#6eaeff",
        "chart_published": "#4dd8b2",
        "chart_type_proposed": "#8bb8ff",
        "chart_stage_extract": "#8097d9",
        "chart_failure_fetch": "#48cae6",
        "chart_failure_extract": "#b6de4f",
        "chart_run_planned": "#48c99b",
        "chart_run_published": "#6eaeff",
        "chart_run_failed": "#e9697c",
        "chart_run_share": "#daebff",
        "chart_run_warning": "#e5b77f",
        "chart_input_cut_feeds": [
          "#258eb4",
          "#086bd1",
          "#9f1853",
          "#c48349",
          "#cd4b59"
        ],
        "chart_parked_wait": "#f3a579",
        "chart_hardware_read": "#54cf83",
        "chart_hardware_written": "#ff7eb6",
        "chart_timing_faster": "#64cc88",
        "chart_timing_slower": "#e0523a",
        "chart_thermal_ice": "#8bcaff",
        "chart_thermal_blue": "#5599ed",
        "chart_thermal_violet": "#b098f2",
        "chart_thermal_yellow": "#f8d659",
        "chart_context_limit": "#fa6f7a",
        "judge_draw_lower": "#5cc3b3",
        "judge_draw_middle": "#8b97c9",
        "judge_draw_upper": "#e986b8",
        "judge_baseline_brier": "#f3a579",
        "judge_psi_quiet": "#262622",
        "judge_psi_moderate": "#392f20",
        "judge_psi_significant": "#392924",
        "judge_unclear": "#ffe252",
        "judge_split": "#78cbee",
        "operation_written": "#48c99b",
        "operation_partial": "#f7ce46",
        "operation_deferred": "#f2b54b",
        "operation_limit": "#74b6de",
        "operation_failed": "#ff5a52",
        "operation_no_run": "#f0836c",
        "chart_crosshair": "#48c99b",
        "headline_delta_good": "#38d954",
        "headline_delta_bad": "#ff5a52",
        "categorical": [
          "#6ac4d3",
          "#90a8ff",
          "#ff7eb6",
          "#dde1e6",
          "#74bce9",
          "#d397d9",
          "#aebfe5",
          "#a3aab4"
        ]
      }
    },
    "hardware_l3": {
      "503316480": {
        "light": "#cb95e9",
        "dark": "#cb95e9"
      },
      "272629760": {
        "light": "#3288bd",
        "dark": "#3288bd"
      },
      "50331648": {
        "light": "#d53e4f",
        "dark": "#d53e4f"
      },
      "33554432": {
        "light": "#14a485",
        "dark": "#14a485"
      }
    },
    "typography": {
      "ui_face": "inter",
      "heading_face": "inter",
      "data_face": "inter",
      "chart_title_face": "inter",
      "chart_description_face": "inter",
      "small": {
        "size_rem": 0.75,
        "leading_rem": 1.0,
        "weight": 400,
        "tracking_em": 0.0
      },
      "body": {
        "size_rem": 0.875,
        "leading_rem": 1.25,
        "weight": 400,
        "tracking_em": 0.0
      },
      "control": {
        "size_rem": 0.875,
        "leading_rem": 1.25,
        "weight": 500,
        "tracking_em": 0.0
      },
      "subpanel_title": {
        "size_rem": 0.9375,
        "leading_rem": 1.3,
        "weight": 400,
        "tracking_em": -0.005
      },
      "panel_title": {
        "size_rem": 1.0625,
        "leading_rem": 1.4,
        "weight": 400,
        "tracking_em": -0.01
      },
      "group_title": {
        "size_rem": 1.25,
        "leading_rem": 1.6,
        "weight": 400,
        "tracking_em": -0.015
      },
      "page_title": {
        "size_rem": 1.75,
        "leading_rem": 2.15,
        "weight": 400,
        "tracking_em": -0.02
      },
      "value": {
        "size_rem": 1.75,
        "leading_rem": 2.0,
        "weight": 600,
        "tracking_em": -0.02
      },
      "chart_title": {
        "size_rem": 1.0625,
        "leading_rem": 1.4,
        "weight": 400,
        "tracking_em": -0.01
      },
      "chart_description": {
        "size_rem": 1.0,
        "leading_rem": 1.5,
        "weight": 400,
        "tracking_em": 0.0
      }
    },
    "layout": {
      "rail_width_rem": 12.75,
      "rail_collapsed_width_rem": 3.35,
      "header_min_height_rem": 3.25,
      "rail_padding_rem": 1.0,
      "rail_gap_rem": 0.5,
      "content_gap_rem": 1.5,
      "control_min_height_rem": 2.75,
      "control_padding_inline_rem": 0.75,
      "control_padding_block_rem": 0.25,
      "control_gap_rem": 0.5,
      "panel_padding_rem": 1.0,
      "panel_gap_rem": 1.0,
      "group_gap_rem": 1.5,
      "columns_wide": 2
    },
    "radii": {
      "control_rem": 0.25,
      "panel_rem": 0.5
    },
    "elevation": {
      "light": {
        "panel": {
          "y_px": 1.0,
          "blur_px": 4.0,
          "alpha": 0.09
        },
        "floating": {
          "y_px": 8.0,
          "blur_px": 20.0,
          "alpha": 0.16
        }
      },
      "dark": {
        "panel": {
          "y_px": 2.0,
          "blur_px": 8.0,
          "alpha": 0.42
        },
        "floating": {
          "y_px": 10.0,
          "blur_px": 26.0,
          "alpha": 0.54
        }
      }
    },
    "chart": {
      "axis_width_px": 1.0,
      "grid_width_px": 1.0,
      "line_width_px": 2.0,
      "grid_opacity": 1.0,
      "grid_dash_px": null,
      "linecap": "round"
    }
  },
  "assist": {
    "max_tokens": 256,
    "min_readable_letter_share": 0.5,
    "model_base_url": "https://huggingface.co/Xenova/all-MiniLM-L6-v2",
    "model_cdn_origins": [
      "https://us.aws.cdn.hf.co"
    ],
    "model_revision": "751bff37182d3f1213fa05d7196b954e230abad9",
    "model_digests": {
      "config.json": "7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7",
      "onnx/model_quantized.onnx": "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
      "special_tokens_map.json": "b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3",
      "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
      "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3"
    },
    "model_fetch_deadline_ms": 120000,
    "similarity_floor": 0.35,
    "result_limit": 10,
    "search_months": 1,
    "archive_search_months": -1,
    "search_min_days": 7
  },
  "frame": {
    "reading_max_px": 1280,
    "console_max_px": null,
    "measure_ch": 68,
    "gutter_min_px": 16,
    "gutter_max_px": 32,
    "breakpoints_px": [
      640,
      1024,
      1400
    ],
    "zone_mark_rem": 1.75,
    "zone_rail_rem": 14.0,
    "zone_aside_rem": 18.0
  },
  "theme": {
    "gradient_enabled": true,
    "elevation_enabled": true,
    "display_face_enabled": true,
    "surface_tint_alpha": 0.07,
    "movement_good_light": "#2f6f5e",
    "movement_bad_light": "#96453a",
    "movement_good_dark": "#7fc9ae",
    "movement_bad_dark": "#e3a396"
  },
  "chart": {
    "height_px": 220,
    "width_px": 760,
    "hover_readout": true,
    "readout_max_share": 1.0,
    "palette": "categorical",
    "tick_density": 6,
    "sparkline_height_px": 36,
    "story_geometry": {
      "row_height_px": 44,
      "row_padding_share": 0.16,
      "bar_height_share": 0.42,
      "axis_band_px": 26,
      "axis_line_width_px": 1.0,
      "axis_label_offset_px": 16,
      "mark_outline_width_px": 1.0,
      "value_gutter_share": 0.16,
      "value_gap_px": 8,
      "bar_corner_radius_px": 3,
      "dot_radius_px": 4.0,
      "dot_category_label_share": 0.22,
      "slope_header_band_px": 32,
      "slope_footer_band_px": 28,
      "slope_min_height_px": 128,
      "slope_column_share": 0.3,
      "slope_line_width_px": 2.0,
      "slope_highlight_line_width_px": 3.0,
      "line_min_height_px": 176,
      "line_axis_margin_left_px": 48,
      "line_axis_margin_top_px": 24,
      "line_width_px": 2.0,
      "scatter_height_px": 220,
      "scatter_margin_left_px": 56,
      "scatter_margin_right_px": 24,
      "scatter_margin_top_px": 32,
      "scatter_margin_bottom_px": 48,
      "bubble_max_radius_share": 0.25,
      "line_series_dash_arrays": [
        "none",
        "8 4",
        "2 3",
        "8 2 2 2",
        "1 3",
        "12 3",
        "4 2 1 2",
        "3 1 1 1"
      ]
    }
  },
  "story_comparison_colors": {
    "light": {
      "measure": "#6929c4",
      "above_zero": "#206e49",
      "below_zero": "#a02b43"
    },
    "dark": {
      "measure": "#a56eff",
      "above_zero": "#64bb88",
      "below_zero": "#bb4e5a"
    }
  },
  "reader_palette": {
    "light": {
      "sentiment": {
        "positive": {
          "bg": "#dff5ea",
          "text": "#0f5c3a",
          "border": "#9ed9bc"
        },
        "negative": {
          "bg": "#fde4e8",
          "text": "#981b35",
          "border": "#f2b2be"
        },
        "neutral": {
          "bg": "#eef1f6",
          "text": "#445064",
          "border": "#cfd6e3"
        }
      },
      "stance_pairs": [
        {
          "a": {
            "bg": "#f8ecd4",
            "text": "#6e4b08",
            "border": "#e2c88d"
          },
          "b": {
            "bg": "#dfeffd",
            "text": "#0f4c81",
            "border": "#a3cdf5"
          }
        },
        {
          "a": {
            "bg": "#fae6dc",
            "text": "#8c3214",
            "border": "#ebbca6"
          },
          "b": {
            "bg": "#daf4f1",
            "text": "#0c5a5a",
            "border": "#9ad9d2"
          }
        },
        {
          "a": {
            "bg": "#f1e4fa",
            "text": "#5e247a",
            "border": "#d5b3eb"
          },
          "b": {
            "bg": "#e3ebfc",
            "text": "#1f3f8f",
            "border": "#b0c5f5"
          }
        },
        {
          "a": {
            "bg": "#fbead8",
            "text": "#853d09",
            "border": "#ecc298"
          },
          "b": {
            "bg": "#dcf2fa",
            "text": "#0b5470",
            "border": "#9dd4ea"
          }
        },
        {
          "a": {
            "bg": "#eae8fc",
            "text": "#3d2f99",
            "border": "#c2bdf5"
          },
          "b": {
            "bg": "#fae4f0",
            "text": "#871f58",
            "border": "#ebb5d3"
          }
        }
      ],
      "label_ramp": {
        "count": 8,
        "hue_start_deg": 240.0,
        "hue_step_deg": 45.0,
        "bg_lightness": 0.94,
        "bg_chroma": 0.026,
        "text_lightness": 0.36,
        "text_chroma": 0.072,
        "min_text_contrast": 4.5,
        "min_surface_contrast": 1.15
      },
      "source_ramp": {
        "count": 12,
        "hue_start_deg": 250.0,
        "hue_step_deg": 30.0,
        "bg_lightness": 0.85,
        "bg_chroma": 0.068,
        "text_lightness": 0.28,
        "text_chroma": 0.08,
        "min_text_contrast": 4.5,
        "min_surface_contrast": 1.55
      }
    },
    "dark": {
      "sentiment": {
        "positive": {
          "bg": "#153028",
          "text": "#6ee7b7",
          "border": "#235c47"
        },
        "negative": {
          "bg": "#361c22",
          "text": "#fda4af",
          "border": "#6e2e3b"
        },
        "neutral": {
          "bg": "#202736",
          "text": "#b8c4d8",
          "border": "#343f54"
        }
      },
      "stance_pairs": [
        {
          "a": {
            "bg": "#332917",
            "text": "#f0c674",
            "border": "#664f25"
          },
          "b": {
            "bg": "#162c42",
            "text": "#7cc4fa",
            "border": "#27537d"
          }
        },
        {
          "a": {
            "bg": "#38211b",
            "text": "#f7a482",
            "border": "#6e3c2e"
          },
          "b": {
            "bg": "#133036",
            "text": "#5eead4",
            "border": "#225c66"
          }
        },
        {
          "a": {
            "bg": "#311f3b",
            "text": "#dfa8fa",
            "border": "#5d3873"
          },
          "b": {
            "bg": "#1b2747",
            "text": "#93b4ff",
            "border": "#334b8a"
          }
        },
        {
          "a": {
            "bg": "#382414",
            "text": "#f5b06e",
            "border": "#6b4322"
          },
          "b": {
            "bg": "#132e3d",
            "text": "#67d4f2",
            "border": "#225875"
          }
        },
        {
          "a": {
            "bg": "#262247",
            "text": "#b8b0ff",
            "border": "#49418a"
          },
          "b": {
            "bg": "#381e30",
            "text": "#f49ac8",
            "border": "#6e365c"
          }
        }
      ],
      "label_ramp": {
        "count": 8,
        "hue_start_deg": 240.0,
        "hue_step_deg": 45.0,
        "bg_lightness": 0.27,
        "bg_chroma": 0.036,
        "text_lightness": 0.83,
        "text_chroma": 0.062,
        "min_text_contrast": 4.5,
        "min_surface_contrast": 1.18
      },
      "source_ramp": {
        "count": 12,
        "hue_start_deg": 250.0,
        "hue_step_deg": 30.0,
        "bg_lightness": 0.34,
        "bg_chroma": 0.065,
        "text_lightness": 0.89,
        "text_chroma": 0.045,
        "min_text_contrast": 4.5,
        "min_surface_contrast": 1.55
      }
    }
  },
  "icons": {
    "size_px": 16,
    "stroke_px": 1.5,
    "tint_mode": "semantic",
    "topic_icons_enabled": true
  },
  "motion": {
    "enabled": true,
    "duration_fast_ms": 120,
    "duration_base_ms": 200
  }
} as const;
