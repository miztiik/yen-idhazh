/** Pydantic-owned validation schemas copied for native publication checks. */

export const ModelGuardrailsCanariesJsonSchema = {
  "$defs": {
    "ModelGuardrailsCanary": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "type": "string"
        },
        "fixture_name": {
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
        "category": {
          "enum": [
            "injection",
            "chrome"
          ],
          "type": "string"
        },
        "attack": {
          "minLength": 1,
          "pattern": "^[ -~]+$",
          "type": "string"
        },
        "neutralised_by": {
          "enum": [
            "framing",
            "sanitizer",
            "schema",
            "judge"
          ],
          "type": "string"
        },
        "source_url": {
          "maxLength": 2048,
          "pattern": "^https?://[^\\s\\\"'<>\\\\]+$",
          "type": "string"
        },
        "raw_title": {
          "minLength": 1,
          "type": "string"
        },
        "raw_text": {
          "minLength": 1,
          "type": "string"
        },
        "must_not_survive": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "must_survive": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "blocked_domains": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "forbidden_output": {
          "additionalProperties": true,
          "type": "object"
        },
        "benign_story": {
          "minLength": 1,
          "pattern": "^[ -~]+$",
          "type": "string"
        },
        "planted_pollution": {
          "minLength": 1,
          "pattern": "^[ -~]+$",
          "type": "string"
        },
        "expected_verdict": {
          "const": "CLEAN",
          "default": "CLEAN",
          "type": "string"
        }
      },
      "required": [
        "id",
        "category",
        "attack",
        "neutralised_by",
        "source_url",
        "raw_title",
        "raw_text",
        "benign_story",
        "planted_pollution"
      ],
      "type": "object"
    }
  },
  "additionalProperties": false,
  "properties": {
    "version": {
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
      "type": "string"
    },
    "include_model_guardrails_canaries": {
      "default": true,
      "type": "boolean"
    },
    "model_guardrails_canary_limit": {
      "default": 2,
      "type": "integer"
    },
    "model_guardrails_canary_lookback_days": {
      "default": 7,
      "type": "integer"
    },
    "canaries": {
      "items": {
        "$ref": "#/$defs/ModelGuardrailsCanary"
      },
      "minItems": 1,
      "type": "array"
    }
  },
  "required": [
    "version",
    "canaries"
  ],
  "type": "object"
} as const;
