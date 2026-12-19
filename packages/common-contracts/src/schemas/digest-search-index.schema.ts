/** Pydantic-owned validation schemas copied for native publication checks. */

export const DigestSearchIndexJsonSchema = {
  "$defs": {
    "SearchIndexEntry": {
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
        "vector": {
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
        "date",
        "item_id",
        "title"
      ],
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-12-08"
    },
    "month": {
      "pattern": "^\\d{4}-\\d{2}$",
      "type": "string"
    },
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
    "scale": {
      "exclusiveMinimum": 0.0,
      "type": "number"
    },
    "entries": {
      "items": {
        "$ref": "#/$defs/SearchIndexEntry"
      },
      "type": "array"
    }
  },
  "readCompatibility": "Historical cohorts remain bound to the recorded item prefix; current entries omit the cohort and keep their original item address.",
  "required": [
    "month",
    "model_id",
    "dimensions",
    "dtype",
    "scale",
    "entries"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "search-index.schema.json",
  "version": "2026-12-08",
  "changelog": [
    {
      "version": "2026-12-08",
      "change": "Allow current search entries without the historical feed cohort.",
      "why": "An index names a story and its address without copying its current labels."
    },
    {
      "version": "2026-09-12T18:40",
      "change": "item_id accepts a second shape: sixteen Crockford base32 symbols.",
      "why": "Ten decimal digits is 33 bits of an address, which collides on a busy day."
    },
    {
      "version": "2026-09-10T09:00",
      "change": "model_id keeps its type and its writer and gains a sentence on its meaning.",
      "why": "The browser may now fetch the encoder from a second origin."
    },
    {
      "version": "2026-08-26",
      "change": "Initial shape: one month of published items in published order.",
      "why": "The archive page inlined every committed day so on-device search could see it."
    }
  ]
} as const;
