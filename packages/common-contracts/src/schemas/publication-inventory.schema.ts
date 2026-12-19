/** Pydantic-owned validation schemas copied for native publication checks. */

export const PublicationInventoryJsonSchema = {
  "$defs": {
    "ChangelogEntry": {
      "additionalProperties": false,
      "properties": {
        "version": {
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
          "type": "string"
        },
        "change": {
          "type": "string"
        },
        "why": {
          "type": "string"
        }
      },
      "required": [
        "version",
        "change",
        "why"
      ],
      "type": "object"
    },
    "PublicationEntry": {
      "additionalProperties": false,
      "properties": {
        "root": {
          "default": "public",
          "enum": [
            "public",
            "state"
          ],
          "type": "string"
        },
        "path": {
          "maxLength": 512,
          "pattern": "^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*)*$",
          "type": "string"
        },
        "bytes": {
          "minimum": 0,
          "type": "integer"
        },
        "items": {
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "path",
        "bytes",
        "items"
      ],
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}(?::\\d{2})?)?$",
      "type": "string",
      "default": "2026-10-03T13:33"
    },
    "changelog": {
      "items": {
        "$ref": "#/$defs/ChangelogEntry"
      },
      "type": "array"
    },
    "dates": {
      "items": {
        "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
        "type": "string"
      },
      "type": "array"
    },
    "entries": {
      "items": {
        "$ref": "#/$defs/PublicationEntry"
      },
      "type": "array"
    },
    "total_bytes": {
      "default": 0,
      "minimum": 0,
      "type": "integer"
    },
    "total_items": {
      "default": 0,
      "minimum": 0,
      "type": "integer"
    }
  },
  "required": [
    "dates"
  ],
  "type": "object",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "publication-inventory.schema.json",
  "version": "2026-10-03T13:33",
  "changelog": [
    {
      "version": "2026-10-03T13:33",
      "change": "Use root-qualified entries as the only file list.",
      "why": "Readers filter one list instead of keeping duplicate path lists in step."
    },
    {
      "version": "2026-10-03T13:24",
      "change": "Include state-prefixed discovery paths in the shared files list.",
      "why": "The static reader uses one list to discover public and feed-health files."
    },
    {
      "version": "2026-10-03T13:18",
      "change": "Distinguish public files from named state files.",
      "why": "Feed-health day files need named discovery without mixing the two data roots."
    },
    {
      "version": "2026-10-03T13:10",
      "change": "Record bytes and items per file, with running publication totals.",
      "why": "Weight and item counters read one named inventory instead of historical payloads."
    },
    {
      "version": "2026-10-03",
      "change": "Declare published UTC days and public-root-relative file names.",
      "why": "Static builds read a named inventory instead of walking an archive."
    }
  ]
} as const;

export const PublicationInventoryDefaults = {
  "version": "2026-10-03T13:33",
  "changelog": [
    {
      "version": "2026-10-03T13:33",
      "change": "Use root-qualified entries as the only file list.",
      "why": "Readers filter one list instead of keeping duplicate path lists in step."
    },
    {
      "version": "2026-10-03T13:24",
      "change": "Include state-prefixed discovery paths in the shared files list.",
      "why": "The static reader uses one list to discover public and feed-health files."
    },
    {
      "version": "2026-10-03T13:18",
      "change": "Distinguish public files from named state files.",
      "why": "Feed-health day files need named discovery without mixing the two data roots."
    },
    {
      "version": "2026-10-03T13:10",
      "change": "Record bytes and items per file, with running publication totals.",
      "why": "Weight and item counters read one named inventory instead of historical payloads."
    },
    {
      "version": "2026-10-03",
      "change": "Declare published UTC days and public-root-relative file names.",
      "why": "Static builds read a named inventory instead of walking an archive."
    }
  ],
  "dates": [],
  "entries": [],
  "total_bytes": 0,
  "total_items": 0
} as const;
