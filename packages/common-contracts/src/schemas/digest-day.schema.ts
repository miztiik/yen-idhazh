/** Pydantic-owned validation schemas copied for native publication checks. */

export const DigestDayJsonSchema = {
  "$defs": {
    "BandReason": {
      "enum": [
        "unsupported_number",
        "not_scored",
        "lead_missing",
        "hedge_dropped",
        "faithfulness"
      ],
      "type": "string"
    },
    "ConfidenceBand": {
      "enum": [
        "high",
        "medium",
        "low"
      ],
      "type": "string"
    },
    "DigestEmbeddings": {
      "additionalProperties": false,
      "properties": {
        "model_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "dimensions": {
          "minimum": 1,
          "type": "integer"
        },
        "dtype": {
          "const": "int8",
          "type": "string"
        },
        "vectors": {
          "additionalProperties": {
            "type": "string"
          },
          "type": "object"
        }
      },
      "required": [
        "model_id",
        "dimensions",
        "dtype"
      ],
      "type": "object"
    },
    "DigestItem": {
      "additionalProperties": false,
      "properties": {
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "vertical": {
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
        "desk": {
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
        "secondary_desk": {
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
        "section_id": {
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
        "tags": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "source_url": {
          "maxLength": 2048,
          "pattern": "^https?://[^\\s\\\"'<>\\\\]+$",
          "type": "string"
        },
        "source_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "source_name": {
          "minLength": 1,
          "type": "string"
        },
        "source_kind": {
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
        "published_at": {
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
        "time_source": {
          "anyOf": [
            {
              "$ref": "#/$defs/TimeSource"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "summary": {
          "minLength": 1,
          "type": "string"
        },
        "article_kind": {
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
        "sentiment": {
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
        "stances": {
          "anyOf": [
            {
              "items": {
                "$ref": "#/$defs/DigestStance"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "lenses": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "events": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "entities": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "band": {
          "$ref": "#/$defs/ConfidenceBand"
        },
        "band_reason": {
          "anyOf": [
            {
              "$ref": "#/$defs/BandReason"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "source_form": {
          "$ref": "#/$defs/SourceForm",
          "default": "unknown"
        },
        "reader_note": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "truncated": {
          "default": false,
          "type": "boolean"
        },
        "visual": {
          "anyOf": [
            {
              "$ref": "#/$defs/DigestVisual"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "carried_by": {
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
        "watchlist_hit": {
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
        "on_front_page": {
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
        "rank_score": {
          "anyOf": [
            {
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "also_covered_by": {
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
        "same_story_as": {
          "anyOf": [
            {
              "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "also_ran_earlier": {
          "default": [],
          "items": {
            "$ref": "#/$defs/EarlierStory"
          },
          "maxItems": 3,
          "type": "array"
        },
        "introduced_by_run": {
          "minimum": 1,
          "type": "integer"
        },
        "updated_at": {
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
        "updated_by_run": {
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
        }
      },
      "required": [
        "item_id",
        "title",
        "source_url",
        "source_id",
        "source_name",
        "summary",
        "band",
        "introduced_by_run"
      ],
      "type": "object"
    },
    "DigestLead": {
      "additionalProperties": false,
      "properties": {
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "reason": {
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "item_id",
        "reason"
      ],
      "type": "object"
    },
    "DigestRunRef": {
      "additionalProperties": false,
      "properties": {
        "n": {
          "minimum": 1,
          "type": "integer"
        },
        "at": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
          "type": "string"
        },
        "items_added": {
          "minimum": 0,
          "type": "integer"
        },
        "run_id": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}-[0-9]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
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
        }
      },
      "required": [
        "n",
        "at",
        "items_added"
      ],
      "type": "object"
    },
    "DigestStance": {
      "additionalProperties": false,
      "properties": {
        "axis": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "value": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        }
      },
      "required": [
        "axis",
        "value"
      ],
      "type": "object"
    },
    "DigestVerticalRef": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "display_name": {
          "minLength": 1,
          "type": "string"
        },
        "count": {
          "minimum": 0,
          "type": "integer"
        },
        "desk_count": {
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
        "considered": {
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
        "too_old": {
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
        "below_feed_floor": {
          "anyOf": [
            {
              "type": "boolean"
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
        "display_name",
        "count"
      ],
      "type": "object"
    },
    "DigestVisual": {
      "additionalProperties": false,
      "properties": {
        "kind": {
          "$ref": "#/$defs/VisualKind",
          "default": "chart"
        },
        "state": {
          "$ref": "#/$defs/VisualState"
        },
        "data_path": {
          "anyOf": [
            {
              "maxLength": 512,
              "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "alt": {
          "anyOf": [
            {
              "maxLength": 500,
              "minLength": 1,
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
        "state"
      ],
      "type": "object"
    },
    "EarlierStory": {
      "additionalProperties": false,
      "properties": {
        "date": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "type": "string"
        },
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "source_name": {
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "date",
        "item_id",
        "source_name"
      ],
      "type": "object"
    },
    "SourceForm": {
      "enum": [
        "article",
        "abstract",
        "unknown"
      ],
      "type": "string"
    },
    "TimeSource": {
      "enum": [
        "feed",
        "first_seen",
        "unknown"
      ],
      "type": "string"
    },
    "VisualKind": {
      "enum": [
        "chart",
        "whowhat",
        "none"
      ],
      "type": "string"
    },
    "VisualState": {
      "enum": [
        "absent",
        "rendered",
        "render_failed"
      ],
      "type": "string"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-12-08"
    },
    "date": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
      "type": "string"
    },
    "generated_at": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
      "type": "string"
    },
    "partial": {
      "type": "boolean"
    },
    "items_planned": {
      "minimum": 0,
      "type": "integer"
    },
    "items_failed": {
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
    "retention_window_months": {
      "default": -1,
      "minimum": -1,
      "type": "integer"
    },
    "runs": {
      "items": {
        "$ref": "#/$defs/DigestRunRef"
      },
      "minItems": 1,
      "type": "array"
    },
    "verticals": {
      "anyOf": [
        {
          "items": {
            "$ref": "#/$defs/DigestVerticalRef"
          },
          "type": "array"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "items": {
      "items": {
        "$ref": "#/$defs/DigestItem"
      },
      "type": "array"
    },
    "leads": {
      "items": {
        "$ref": "#/$defs/DigestLead"
      },
      "type": "array"
    },
    "embeddings": {
      "anyOf": [
        {
          "$ref": "#/$defs/DigestEmbeddings"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    }
  },
  "readCompatibility": "additive; absent article_kind, sentiment, and stances default to null; historical visual metadata remains readable; absent/null kinds are charts; retired actor pointers project to no visual without rewriting stored days; historical confidence decisions remain readable without regrading items; historical source forms are read as recorded and absent form is unknown; historical source_kind is inert, and new items omit it; current labels are present as a pair; absent keys retain historical labels; vertical statistics cover only legacy membership; the wrapper version is not item-level scoring provenance",
  "required": [
    "date",
    "generated_at",
    "partial",
    "items_planned",
    "runs",
    "items"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "digest-day.schema.json",
  "version": "2026-12-08",
  "changelog": [
    {
      "version": "2026-12-08",
      "change": "Read current content labels alongside historical digest items.",
      "why": "Item membership can change without rekeying an already shared address."
    },
    {
      "version": "2026-12-03",
      "change": "Use observed source form and omit publisher kind on new digest items.",
      "why": "Article metadata comes from the page, not the feed that linked to it."
    },
    {
      "version": "2026-11-28",
      "change": "Add optional article_kind, sentiment, and gated stances to DigestItem.",
      "why": "Published stories carry Turn 1 classifications while older days stay valid."
    },
    {
      "version": "2026-11-15",
      "change": "Fresh confidence uses faithfulness alone; historical decisions stay readable.",
      "why": "Retired number and hedge checks must not surface as current reader warnings."
    },
    {
      "version": "2026-08-21",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;

export const DigestViewJsonSchema = {
  "$defs": {
    "BandReason": {
      "enum": [
        "unsupported_number",
        "not_scored",
        "lead_missing",
        "hedge_dropped",
        "faithfulness"
      ],
      "type": "string"
    },
    "ConfidenceBand": {
      "enum": [
        "high",
        "medium",
        "low"
      ],
      "type": "string"
    },
    "DigestCoverage": {
      "additionalProperties": false,
      "properties": {
        "source_name": {
          "minLength": 1,
          "type": "string"
        },
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        }
      },
      "required": [
        "source_name",
        "item_id"
      ],
      "type": "object"
    },
    "DigestLead": {
      "additionalProperties": false,
      "properties": {
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "reason": {
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "item_id",
        "reason"
      ],
      "type": "object"
    },
    "DigestRunRef": {
      "additionalProperties": false,
      "properties": {
        "n": {
          "minimum": 1,
          "type": "integer"
        },
        "at": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
          "type": "string"
        },
        "items_added": {
          "minimum": 0,
          "type": "integer"
        },
        "run_id": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}-[0-9]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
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
        }
      },
      "required": [
        "n",
        "at",
        "items_added"
      ],
      "type": "object"
    },
    "DigestStance": {
      "additionalProperties": false,
      "properties": {
        "axis": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "value": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        }
      },
      "required": [
        "axis",
        "value"
      ],
      "type": "object"
    },
    "DigestVerticalRef": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "display_name": {
          "minLength": 1,
          "type": "string"
        },
        "count": {
          "minimum": 0,
          "type": "integer"
        },
        "desk_count": {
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
        "considered": {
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
        "too_old": {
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
        "below_feed_floor": {
          "anyOf": [
            {
              "type": "boolean"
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
        "display_name",
        "count"
      ],
      "type": "object"
    },
    "DigestViewItem": {
      "additionalProperties": false,
      "properties": {
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "vertical": {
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
        "desk": {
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
        "section_id": {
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
        "tags": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "summary": {
          "minLength": 1,
          "type": "string"
        },
        "reader_note": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "band": {
          "$ref": "#/$defs/ConfidenceBand"
        },
        "band_reason": {
          "anyOf": [
            {
              "$ref": "#/$defs/BandReason"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "truncated": {
          "default": false,
          "type": "boolean"
        },
        "visual": {
          "anyOf": [
            {
              "$ref": "#/$defs/DigestViewVisual"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "source_name": {
          "minLength": 1,
          "type": "string"
        },
        "source_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "source_url": {
          "maxLength": 2048,
          "pattern": "^https?://[^\\s\\\"'<>\\\\]+$",
          "type": "string"
        },
        "published_at": {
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
        "time_source": {
          "anyOf": [
            {
              "$ref": "#/$defs/TimeSource"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "carried_by": {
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
        "watchlist_hit": {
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
        "on_front_page": {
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
        "rank_score": {
          "anyOf": [
            {
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "also_covered_by": {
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
        "introduced_by_run": {
          "minimum": 1,
          "type": "integer"
        },
        "lenses": {
          "items": {
            "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            "type": "string"
          },
          "type": "array"
        },
        "same_story_as": {
          "anyOf": [
            {
              "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "covered_by": {
          "items": {
            "$ref": "#/$defs/DigestCoverage"
          },
          "maxItems": 3,
          "type": "array"
        },
        "also_ran_earlier": {
          "default": [],
          "items": {
            "$ref": "#/$defs/EarlierStory"
          },
          "maxItems": 3,
          "type": "array"
        },
        "article_kind": {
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
        "sentiment": {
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
        "stances": {
          "anyOf": [
            {
              "items": {
                "$ref": "#/$defs/DigestStance"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "required": [
        "item_id",
        "title",
        "summary",
        "band",
        "source_name",
        "source_id",
        "source_url",
        "introduced_by_run"
      ],
      "type": "object"
    },
    "DigestViewVisual": {
      "additionalProperties": false,
      "properties": {
        "state": {
          "$ref": "#/$defs/VisualState"
        },
        "data_path": {
          "anyOf": [
            {
              "maxLength": 512,
              "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "alt": {
          "anyOf": [
            {
              "maxLength": 500,
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "kind": {
          "anyOf": [
            {
              "$ref": "#/$defs/VisualKind"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        }
      },
      "required": [
        "state"
      ],
      "type": "object"
    },
    "EarlierStory": {
      "additionalProperties": false,
      "properties": {
        "date": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "type": "string"
        },
        "item_id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$",
          "type": "string"
        },
        "source_name": {
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "date",
        "item_id",
        "source_name"
      ],
      "type": "object"
    },
    "SectionMembership": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "count": {
          "exclusiveMinimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "id",
        "count"
      ],
      "type": "object"
    },
    "TimeSource": {
      "enum": [
        "feed",
        "first_seen",
        "unknown"
      ],
      "type": "string"
    },
    "VisualKind": {
      "enum": [
        "chart",
        "whowhat",
        "none"
      ],
      "type": "string"
    },
    "VisualState": {
      "enum": [
        "absent",
        "rendered",
        "render_failed"
      ],
      "type": "string"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-12-08"
    },
    "date": {
      "anyOf": [
        {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "generated_at": {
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
    "partial": {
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
    "items_planned": {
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
    "items_failed": {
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
    "retention_window_months": {
      "anyOf": [
        {
          "minimum": -1,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "runs": {
      "anyOf": [
        {
          "items": {
            "$ref": "#/$defs/DigestRunRef"
          },
          "minItems": 1,
          "type": "array"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "verticals": {
      "anyOf": [
        {
          "items": {
            "$ref": "#/$defs/DigestVerticalRef"
          },
          "type": "array"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "sections": {
      "anyOf": [
        {
          "items": {
            "$ref": "#/$defs/SectionMembership"
          },
          "type": "array"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "leads": {
      "anyOf": [
        {
          "items": {
            "$ref": "#/$defs/DigestLead"
          },
          "type": "array"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "items": {
      "items": {
        "$ref": "#/$defs/DigestViewItem"
      },
      "type": "array"
    }
  },
  "readCompatibility": "source_kind is not projected from stored days; absent article_kind, sentiment, and stances default to null; retired visual kinds project to null; absent/null historical kinds retain the chart path; cached-day ingestion applies the same rule; absent current labels preserve legacy filing, while null section_id with tags is unsectioned; older views may omit the derived sections",
  "required": [
    "items"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "digest-view.schema.json",
  "version": "2026-12-08",
  "changelog": [
    {
      "version": "2026-12-08",
      "change": "Carry current labels and derived section counts alongside legacy items.",
      "why": "A mixed edition keeps the recorded label variant for each article."
    },
    {
      "version": "2026-12-03",
      "change": "Remove publisher kind from the reader view.",
      "why": "Story cards use content-derived article kind without feed-label fallbacks."
    },
    {
      "version": "2026-11-28",
      "change": "Project optional article_kind, sentiment, and gated stances to reader view.",
      "why": "Reader cards render editorial classifiers while older served days keep null."
    },
    {
      "version": "2026-11-11",
      "change": "Project retired visual kinds to no visual while retaining legacy charts.",
      "why": "Old actor pointers must not reach a chart reader or a retired renderer."
    },
    {
      "version": "2026-08-31",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;

export const ConsoleBandJsonSchema = {
  "$defs": {
    "BandCheckerMoved": {
      "additionalProperties": false,
      "properties": {
        "compared_from": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "changes": {
          "items": {
            "$ref": "#/$defs/CheckerMove"
          },
          "type": "array"
        }
      },
      "required": [
        "compared_from"
      ],
      "type": "object"
    },
    "BandRun": {
      "additionalProperties": false,
      "properties": {
        "health": {
          "$ref": "#/$defs/Health"
        },
        "label": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "health",
        "label"
      ],
      "type": "object"
    },
    "BandSettingsMoved": {
      "additionalProperties": false,
      "properties": {
        "compared_from": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "changes": {
          "items": {
            "$ref": "#/$defs/SettingsMove"
          },
          "type": "array"
        }
      },
      "required": [
        "compared_from"
      ],
      "type": "object"
    },
    "BandSize": {
      "additionalProperties": false,
      "properties": {
        "bytes": {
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
        "cap_fraction": {
          "anyOf": [
            {
              "minimum": 0.0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "left_mb": {
          "anyOf": [
            {
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "articles_to_cap": {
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
        "measured_days": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        },
        "sentence": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "sentence"
      ],
      "type": "object"
    },
    "BandVerdict": {
      "additionalProperties": false,
      "properties": {
        "date": {
          "anyOf": [
            {
              "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "sentence": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        },
        "health": {
          "$ref": "#/$defs/Health"
        },
        "runs": {
          "items": {
            "$ref": "#/$defs/BandRun"
          },
          "type": "array"
        },
        "more_runs": {
          "default": 0,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "sentence",
        "health"
      ],
      "type": "object"
    },
    "BandWorst": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/RouteId"
        },
        "label": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        },
        "href": {
          "maxLength": 128,
          "pattern": "^/[a-z0-9-]+(?:/[a-z0-9-]+)*/$",
          "type": "string"
        },
        "sentence": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "id",
        "label",
        "href",
        "sentence"
      ],
      "type": "object"
    },
    "CheckerMove": {
      "additionalProperties": false,
      "properties": {
        "date": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "type": "string"
        },
        "score_moved": {
          "type": "boolean"
        }
      },
      "required": [
        "date",
        "score_moved"
      ],
      "type": "object"
    },
    "ConsoleRoute": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/RouteId"
        },
        "label": {
          "maxLength": 64,
          "minLength": 1,
          "type": "string"
        },
        "href": {
          "maxLength": 128,
          "pattern": "^/[a-z0-9-]+(?:/[a-z0-9-]+)*/$",
          "type": "string"
        },
        "worst": {
          "anyOf": [
            {
              "maxLength": 240,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null
        },
        "severity": {
          "maximum": 3,
          "minimum": 0,
          "type": "integer"
        },
        "carries": {
          "maxLength": 240,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "id",
        "label",
        "href",
        "description",
        "severity",
        "carries"
      ],
      "type": "object"
    },
    "Health": {
      "enum": [
        "green",
        "amber",
        "red"
      ],
      "type": "string"
    },
    "RouteId": {
      "enum": [
        "pipelines",
        "model",
        "machine",
        "judgement",
        "voices",
        "data-explorer"
      ],
      "type": "string"
    },
    "SettingsMove": {
      "additionalProperties": false,
      "properties": {
        "date": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "type": "string"
        },
        "inputs": {
          "items": {
            "maxLength": 64,
            "pattern": "^[a-z][a-z0-9_]*(\\.[A-Za-z0-9_-]+)?$",
            "type": "string"
          },
          "minItems": 1,
          "type": "array"
        }
      },
      "required": [
        "date",
        "inputs"
      ],
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-10-11T21:00"
    },
    "generated_at": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$",
      "type": "string"
    },
    "settings_moved": {
      "anyOf": [
        {
          "$ref": "#/$defs/BandSettingsMoved"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "checker_moved": {
      "anyOf": [
        {
          "$ref": "#/$defs/BandCheckerMoved"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "verdict": {
      "$ref": "#/$defs/BandVerdict"
    },
    "worst": {
      "anyOf": [
        {
          "$ref": "#/$defs/BandWorst"
        },
        {
          "type": "null"
        }
      ],
      "default": null
    },
    "size": {
      "$ref": "#/$defs/BandSize"
    },
    "routes": {
      "items": {
        "$ref": "#/$defs/ConsoleRoute"
      },
      "type": "array"
    },
    "compaction_lag_days": {
      "default": 0,
      "minimum": 0,
      "type": "integer"
    },
    "rows_uncompacted": {
      "default": 0,
      "minimum": 0,
      "type": "integer"
    },
    "covers_through": {
      "anyOf": [
        {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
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
    "generated_at",
    "verdict",
    "size"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "console-band.schema.json",
  "version": "2026-10-11T21:00",
  "changelog": [
    {
      "version": "2026-10-11T21:00",
      "change": "Removes months; native ledger indexes own the reachable dates.",
      "why": "Pipelines no longer reads the monthly public projections."
    },
    {
      "version": "2026-10-11",
      "change": "Adds settings_moved and checker_moved: days a setting or the checker moved.",
      "why": "Item-health cannot see the prompt or the checker; the run record and evals can."
    },
    {
      "version": "2026-10-02",
      "change": "RouteId gains the route id data-explorer.",
      "why": "Additive: an older payload names five of the six and validates unchanged."
    },
    {
      "version": "2026-09-23",
      "change": "The two lag readings are fixed at 0 and covers_through is the run's own day.",
      "why": "Every writer files its own day, so no run finds a backlog to fold."
    },
    {
      "version": "2026-09-09",
      "change": "Earlier changes are in this file's git history.",
      "why": "A changelog says what moved lately; git is the archive."
    }
  ]
} as const;
