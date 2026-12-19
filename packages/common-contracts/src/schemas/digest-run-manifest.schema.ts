/** Pydantic-owned validation schemas copied for native publication checks. */

export const DigestRunManifestJsonSchema = {
  "$defs": {
    "ChartEvidence": {
      "additionalProperties": false,
      "properties": {
        "displayed_values": {
          "minimum": 0,
          "type": "integer"
        },
        "derived_values": {
          "minimum": 0,
          "type": "integer"
        },
        "trusted_values": {
          "minimum": 0,
          "type": "integer"
        },
        "derived_value_rate": {
          "anyOf": [
            {
              "maximum": 1.0,
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ]
        },
        "trusted_data_ratio": {
          "anyOf": [
            {
              "maximum": 1.0,
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "displayed_values",
        "derived_values",
        "trusted_values",
        "derived_value_rate",
        "trusted_data_ratio"
      ],
      "type": "object"
    },
    "CompanionFile": {
      "additionalProperties": false,
      "properties": {
        "repo": {
          "minLength": 1,
          "type": "string"
        },
        "revision": {
          "pattern": "^[0-9a-f]{40}$",
          "type": "string"
        },
        "file": {
          "minLength": 1,
          "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]*(?:/[A-Za-z0-9][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "byte_count": {
          "anyOf": [
            {
              "minimum": 1,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "flag": {
          "anyOf": [
            {
              "pattern": "^--[a-z0-9-]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "required": [
        "repo",
        "revision",
        "file",
        "sha256"
      ],
      "type": "object"
    },
    "ConfigDigest": {
      "additionalProperties": false,
      "properties": {
        "path": {
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        }
      },
      "required": [
        "path",
        "sha256"
      ],
      "type": "object"
    },
    "ModelRef": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "repo": {
          "minLength": 1,
          "type": "string"
        },
        "revision": {
          "anyOf": [
            {
              "pattern": "^[0-9a-f]{40}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "file": {
          "minLength": 1,
          "type": "string"
        },
        "quantisation": {
          "minLength": 1,
          "type": "string"
        },
        "sha256": {
          "anyOf": [
            {
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "byte_count": {
          "anyOf": [
            {
              "minimum": 1,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "hf_base_repo": {
          "anyOf": [
            {
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "inference": {
          "additionalProperties": true,
          "type": "object"
        },
        "server": {
          "additionalProperties": true,
          "type": "object"
        },
        "request": {
          "additionalProperties": true,
          "type": "object"
        },
        "companion_files": {
          "default": [],
          "items": {
            "$ref": "#/$defs/CompanionFile"
          },
          "type": "array"
        },
        "draft": {
          "anyOf": [
            {
              "additionalProperties": true,
              "type": "object"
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
        "repo",
        "file",
        "quantisation"
      ],
      "type": "object"
    },
    "ModelRole": {
      "enum": [
        "summarize",
        "route"
      ],
      "type": "string"
    },
    "ModelUse": {
      "additionalProperties": false,
      "properties": {
        "role": {
          "$ref": "#/$defs/ModelRole"
        },
        "model_ref": {
          "$ref": "#/$defs/ModelRef"
        }
      },
      "required": [
        "role",
        "model_ref"
      ],
      "type": "object"
    },
    "PipelineInputs": {
      "additionalProperties": false,
      "properties": {
        "model_sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "quantisation": {
          "minLength": 1,
          "type": "string"
        },
        "runtime_build": {
          "minLength": 1,
          "type": "string"
        },
        "chat_template_sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "prompt_sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "turn_markers_sha256": {
          "anyOf": [
            {
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "output_schema_sha256": {
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "truncation_cap_tokens": {
          "minimum": 1,
          "type": "integer"
        },
        "sampling": {
          "additionalProperties": {
            "type": "string"
          },
          "minProperties": 1,
          "type": "object"
        },
        "runtime_flags": {
          "additionalProperties": {
            "type": "string"
          },
          "minProperties": 1,
          "type": "object"
        },
        "n_ctx": {
          "minimum": 1,
          "type": "integer"
        },
        "n_batch": {
          "minimum": 1,
          "type": "integer"
        },
        "n_ubatch": {
          "minimum": 1,
          "type": "integer"
        },
        "n_threads": {
          "minimum": 1,
          "type": "integer"
        },
        "runner_class": {
          "minLength": 1,
          "type": "string"
        },
        "extractor_version": {
          "minLength": 1,
          "type": "string"
        },
        "sanitizer_version": {
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "model_sha256",
        "quantisation",
        "runtime_build",
        "chat_template_sha256",
        "prompt_sha256",
        "output_schema_sha256",
        "truncation_cap_tokens",
        "sampling",
        "runtime_flags",
        "n_ctx",
        "n_batch",
        "n_ubatch",
        "n_threads",
        "runner_class",
        "extractor_version",
        "sanitizer_version"
      ],
      "type": "object"
    },
    "RunRecord": {
      "additionalProperties": false,
      "properties": {
        "run_id": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}-[0-9]+$",
          "type": "string"
        },
        "n": {
          "minimum": 1,
          "type": "integer"
        },
        "started_at": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
          "type": "string"
        },
        "completed_at": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "status": {
          "$ref": "#/$defs/RunStatus"
        },
        "commit_sha": {
          "pattern": "^[0-9a-f]{40}$",
          "type": "string"
        },
        "runner": {
          "minLength": 1,
          "type": "string"
        },
        "source_list_stale": {
          "default": false,
          "type": "boolean"
        },
        "models": {
          "items": {
            "$ref": "#/$defs/ModelUse"
          },
          "type": "array"
        },
        "shards": {
          "anyOf": [
            {
              "minimum": 1,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "items_planned": {
          "minimum": 0,
          "type": "integer"
        },
        "items_succeeded": {
          "minimum": 0,
          "type": "integer"
        },
        "items_failed": {
          "minimum": 0,
          "type": "integer"
        },
        "items_skipped": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "items_routed": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "items_prefiltered": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "route_ms": {
          "anyOf": [
            {
              "minimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "charts_drafted": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "verticals": {
          "items": {
            "$ref": "#/$defs/VerticalCount"
          },
          "type": "array"
        },
        "chart_evidence": {
          "anyOf": [
            {
              "$ref": "#/$defs/ChartEvidence"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "inputs": {
          "anyOf": [
            {
              "$ref": "#/$defs/PipelineInputs"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "site_bytes": {
          "minimum": 0,
          "type": "integer"
        },
        "site_files": {
          "minimum": 0,
          "type": "integer"
        },
        "evaluation_enabled": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "evaluation_sample_rate": {
          "anyOf": [
            {
              "exclusiveMinimum": 0.0,
              "maximum": 1.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "evaluation_sampled": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "scorer_version": {
          "anyOf": [
            {
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "rank_version": {
          "anyOf": [
            {
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "config_digests": {
          "items": {
            "$ref": "#/$defs/ConfigDigest"
          },
          "type": "array"
        },
        "same_story_floor_applied": {
          "anyOf": [
            {
              "maximum": 1.0,
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "note": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "required": [
        "run_id",
        "n",
        "started_at",
        "status",
        "commit_sha",
        "runner",
        "items_planned",
        "items_succeeded",
        "items_failed",
        "site_bytes",
        "site_files"
      ],
      "type": "object"
    },
    "RunStatus": {
      "enum": [
        "completed",
        "partial",
        "failed"
      ],
      "type": "string"
    },
    "VerticalCount": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "planned": {
          "minimum": 0,
          "type": "integer"
        },
        "published": {
          "minimum": 0,
          "type": "integer"
        },
        "below_feed_floor": {
          "default": false,
          "type": "boolean"
        },
        "eligible_feeds": {
          "anyOf": [
            {
              "minimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "feed_floor": {
          "anyOf": [
            {
              "minimum": 0,
              "type": "integer"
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
        "planned",
        "published"
      ],
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-11-15"
    },
    "date": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
      "type": "string"
    },
    "runs": {
      "items": {
        "$ref": "#/$defs/RunRecord"
      },
      "minItems": 1,
      "type": "array"
    }
  },
  "readCompatibility": "discard historical run determinism_violations and pipeline_fingerprints; preserve run counts, clocks, outcomes and input manifests",
  "required": [
    "date",
    "runs"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "run-manifest.schema.json",
  "version": "2026-11-15",
  "changelog": [
    {
      "version": "2026-11-15",
      "change": "Remove run determinism_violations.",
      "why": "Historical counts are discarded without changing run provenance."
    },
    {
      "version": "2026-10-12",
      "change": "shards holds the count the plan decided and the matrix dispatched.",
      "why": "A recount at assembly missed an operator's dispatch count."
    },
    {
      "version": "2026-10-10",
      "change": "Added chart_evidence totals for published numeric figures.",
      "why": "Weighted rates need exact totals and must preserve historical unknown evidence."
    },
    {
      "version": "2026-09-23",
      "change": "The recorded sampling block is every key sent, not the three read by name.",
      "why": "Ten keys could move the decode with the record unchanged."
    },
    {
      "version": "2026-09-20",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;
