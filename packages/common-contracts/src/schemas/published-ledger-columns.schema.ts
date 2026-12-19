/** Current Python-owned published Parquet columns and compatibility layouts. */
export const PublishedLedgerColumns = {
  "publishedLedgers": [
    "discovered-articles",
    "selected-articles",
    "feed-health-state",
    "plan-runs",
    "run-shards",
    "story-grouping",
    "story-clusters",
    "seen",
    "item-health",
    "host-fingerprint",
    "task-performance",
    "harvest-corpus-runs",
    "summary-quality-evals",
    "published",
    "counterfactual-scores",
    "holdout-pairs",
    "pair-verdicts",
    "threshold-history",
    "gardener",
    "council-run-records",
    "pages-publications",
    "live-telemetry-runs",
    "canary-runs",
    "canary-verdicts",
    "selected-top-stories",
    "selection-runs"
  ],
  "contracts": {
    "run-shards": {
      "schemaVersion": "2026-10-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shards",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "written_at_ms",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "file_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "story-grouping": {
      "schemaVersion": "2026-12-04",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "observation_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "assembly_git_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "grouping_config_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "title_vector_status",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_published",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_grouping_eligible",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_folded",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "groups_with_folds",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "largest_group_size",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "story-clusters": {
      "schemaVersion": "2026-12-13",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "observation_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "assembly_git_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "accepted_base",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "source_delivery",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "recipe_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_published",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_grouping_eligible",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_folded",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "groups_with_folds",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "largest_group_size",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "active",
          "nullable": false,
          "type": {
            "kind": "struct",
            "nullable": false,
            "columnType": false,
            "fields": [
              {
                "name": "version",
                "nullable": false,
                "type": {
                  "kind": "scalar",
                  "nullable": false,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "cutoff",
                "nullable": false,
                "type": {
                  "kind": "scalar",
                  "nullable": false,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "clusters",
                "nullable": false,
                "type": {
                  "kind": "list",
                  "nullable": false,
                  "columnType": false,
                  "itemNullable": false,
                  "itemType": {
                    "kind": "struct",
                    "nullable": false,
                    "columnType": false,
                    "fields": [
                      {
                        "name": "cluster_id",
                        "nullable": false,
                        "type": {
                          "kind": "scalar",
                          "nullable": false,
                          "columnType": false,
                          "scalar": "string"
                        }
                      },
                      {
                        "name": "keys",
                        "nullable": false,
                        "type": {
                          "kind": "list",
                          "nullable": false,
                          "columnType": false,
                          "itemNullable": false,
                          "itemType": {
                            "kind": "struct",
                            "nullable": false,
                            "columnType": false,
                            "fields": [
                              {
                                "name": "canonical_key",
                                "nullable": false,
                                "type": {
                                  "kind": "scalar",
                                  "nullable": false,
                                  "columnType": false,
                                  "scalar": "string"
                                }
                              },
                              {
                                "name": "first_accepted_at",
                                "nullable": false,
                                "type": {
                                  "kind": "scalar",
                                  "nullable": false,
                                  "columnType": false,
                                  "scalar": "string"
                                }
                              }
                            ]
                          }
                        }
                      },
                      {
                        "name": "last_report_at",
                        "nullable": false,
                        "type": {
                          "kind": "scalar",
                          "nullable": false,
                          "columnType": false,
                          "scalar": "string"
                        }
                      },
                      {
                        "name": "expires_at",
                        "nullable": false,
                        "type": {
                          "kind": "scalar",
                          "nullable": false,
                          "columnType": false,
                          "scalar": "string"
                        }
                      }
                    ]
                  }
                }
              }
            ]
          }
        },
        {
          "name": "lifecycle",
          "nullable": false,
          "type": {
            "kind": "list",
            "nullable": false,
            "columnType": false,
            "itemNullable": false,
            "itemType": {
              "kind": "struct",
              "nullable": false,
              "columnType": false,
              "fields": [
                {
                  "name": "cluster_id",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "state",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "changed_at",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "last_report_at",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "expires_at",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "survivor_id",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                }
              ]
            }
          }
        },
        {
          "name": "observed_at_utc",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "multi_outlet_groups_today",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "same_outlet_only_groups_today",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "faithful_outlet_coverage_sum",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "total_outlet_coverage_sum",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "groups_with_earlier_outlets_36h",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "items_linked_earlier_36h",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "grouped_centroid_mean_cosine",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "worst_group_centroid_min_cosine",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "p10_group_centroid_min_cosine",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "boilerplate_collapsed_groups",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "grouped_median_summary_words",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "silhouette_grouped",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "silhouette_all",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "davies_bouldin_index",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "calinski_harabasz_index",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "dbcv_index",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "hubness_skewness_k10",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "items_skipped_missing_time",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "items_skipped_other",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_by_headline",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_by_singleton_cosine",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_by_centroid_guard",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_by_title_relax",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_vetoed_anchor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_vetoed_same_outlet",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_vetoed_diameter",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_verified_same_event",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_rejected_different_event",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merges_deferred_stage2",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "active_cluster_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lifecycle_merged_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lifecycle_expired_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "encode_elapsed_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cluster_elapsed_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "verify_elapsed_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vector_cache_hits",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vector_cache_misses",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "seen": {
      "schemaVersion": "2026-08-31",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "first_seen_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "first_seen_run",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "item-health": {
      "schemaVersion": "2026-12-08",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "item_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canonical_url",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "vertical",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "stage",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "code",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "http_status",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_chars",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_words",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_words",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "detail",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fetch_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "extract_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summarize_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "prefill_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decode_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "input_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "output_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cached_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_words_before_cap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_shard",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "span_integrity",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "elements_found",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "element_class",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_calls",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_kind",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_prefill_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_decode_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_input_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_output_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_cached_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_kind",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_prefill_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_decode_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_input_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_output_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_cached_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "truncation_cap_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "selection_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "authority_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tier_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "feed_weight",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "feed_reliability",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lens_bonus",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "recency_bonus",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "carriage_step",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "watchlist_bonus",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "carried_by",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "watchlist_hit",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "on_front_page",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tier",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_form",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "published_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "time_source",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "item_started_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "item_ended_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "item_index",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard_item_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "queue_wait_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fetch_connect_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fetch_ttfb_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "robots_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "retry_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "retry_total_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "visual_plan_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "visual_plan_ms_is_estimate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "faithfulness_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_wait_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "item_total_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stage_gap_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "visual_plan_tokens_written",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_cache_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_cache_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "slot_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "kv_tokens_at_start",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "prefix_shared_with_previous",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_prefill_tokens_per_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_decode_tokens_per_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_prefill_tokens_per_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_decode_tokens_per_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_finish_reason",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_finish_reason",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "recovered",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_busy_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_busy_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_busy_min",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_steal_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "load_1m",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llama_rss_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llama_rss_anon_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llama_rss_peak_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llama_major_faults",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "python_rss_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "python_rss_anon_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_quantisation",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "n_ctx_configured",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "n_parallel",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "n_threads",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "n_batch",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "weights_pinned",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "label_budget_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "summary_budget_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "run_visual_decision",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "temperature",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "failed_field",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "failed_rule",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_mem_available_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_mem_total_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_mem_cached_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_swap_free_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_swap_total_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "os_mem_available_min_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "planned_type",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "rendered_type",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "downgrade_depth",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "marks",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "visual_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "analyze_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "article_kind",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sentiment",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_gate_open",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_on_change",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_on_economic_power",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_on_state_power",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_on_borders",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stance_on_personal_sphere",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "raw_stance_on_change",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "raw_stance_on_economic_power",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "raw_stance_on_state_power",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "raw_stance_on_borders",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "raw_stance_on_personal_sphere",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "host-fingerprint": {
      "schemaVersion": "2026-11-28",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "task-performance": {
      "schemaVersion": "2026-12-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_kind",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "subject_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "started_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "finished_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "host_unit_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "elapsed_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_cpu_busy_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_cpu_steal_pct",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_available_min_kib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_kib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "worker_rss_peak_kib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "worker_cpu_time_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llamacpp:prompt_seconds_total",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llamacpp:prompt_tokens_total",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_calls",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_in",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_out",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llamacpp:tokens_predicted_total",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llamacpp:tokens_predicted_seconds_total",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "llamacpp:n_tokens_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "drawn_pairs_per_minute",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cgroup_nr_throttled",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cgroup_throttled_usec",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "work_window",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "completed_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "process_measurements",
          "nullable": true,
          "type": {
            "kind": "list",
            "nullable": true,
            "columnType": false,
            "itemNullable": false,
            "itemType": {
              "kind": "struct",
              "nullable": false,
              "columnType": false,
              "fields": [
                {
                  "name": "role",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "slot",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_time_ms",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "float64"
                  }
                },
                {
                  "name": "rss_peak_sampled_kib",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          }
        },
        {
          "name": "process_inventory_coverage",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_cgroup",
          "nullable": true,
          "type": {
            "kind": "struct",
            "nullable": true,
            "columnType": false,
            "fields": [
              {
                "name": "reason",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "usage_usec",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "nr_throttled",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "throttled_usec",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "cpu_quota_state",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "cpu_quota_usec",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "cpu_period_usec",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "cpuset_effective_count",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "memory_reason",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "memory_baseline_bytes",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "memory_current_bytes",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "memory_peak_bytes",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "peak_method",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "memory_max_state",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "memory_max_bytes",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              },
              {
                "name": "memory_high_state",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "string"
                }
              },
              {
                "name": "memory_high_bytes",
                "nullable": true,
                "type": {
                  "kind": "scalar",
                  "nullable": true,
                  "columnType": false,
                  "scalar": "int64"
                }
              }
            ]
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "harvest-corpus-runs": {
      "schemaVersion": "2026-12-06",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "observed_at_utc",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "trigger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "status",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "input_coverage",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fault_reason",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "rows_before",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "rows_after",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "new_rows",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "evicted_rows",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "newest_captured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stored_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "rotation_month",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "capacity_rows",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "monthly_refresh_percent",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "month_target_rows",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "month_replaced_after",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "observed_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "eligible_articles",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "invalid_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fetch_failed_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "extract_failed_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "quality_rejected_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "truncated_candidates",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "summary-quality-evals": {
      "schemaVersion": "2026-12-08",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "item_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "source_url",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "title",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "vertical",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "summary_attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "hhem",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "hhem_full",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "hhem_delta",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "truncation_flagged",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "compression",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "extraction_suspect",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "band",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "source_words_before_cap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_words",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "summary_words",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pipeline_fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "output_digest",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "scorer_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "scored_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "score_ms",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "source_digest",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "coherence",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "published": {
      "schemaVersion": "2026-09-12T18:40",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "published_on",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "item_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "counterfactual-scores": {
      "schemaVersion": "2026-09-14T11:00",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "vertical",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "taken",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lens_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lens_bonus",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lens_multiplier",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "score_committed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "score_counterfactual",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "holdout-pairs": {
      "schemaVersion": "2026-09-19",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "left_url",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "right_url",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "left_date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "right_date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "left_title",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "right_title",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "same_story",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "marked_on",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "note",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "pair-verdicts": {
      "schemaVersion": "2026-12-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "work_part_index",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pair_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "left_url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "right_url_key",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "similarity_score",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "cosine",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "headline",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "scorer_model",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "cosine_weight",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "bucket",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "slice_low",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "slice_high",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "slice_pairs_available",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "slice_pairs_judged",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "slice_pairs_usable",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sampling_chance",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_threshold_in_force",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_threshold_in_force",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "decision_stratum",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stratum_eligible_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stratum_sampled_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stratum_sampling_probability",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stratum_completed_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "stratum_agreed_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "verdict",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "verdict_swapped",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "readings_agree",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "first_token_margin",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "prompt_digest",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "grammar_digest",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decode_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_in",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_out",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_temperature",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "grammar_applied",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "first_token_probabilities",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "thinking_spans",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_policy_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "config_versions",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "threshold-history": {
      "schemaVersion": "2026-12-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "scorer_model",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "cosine_weight",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_policy_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "config_versions",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_threshold_before",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_share_level",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_nights_used",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_usable_pairs_used",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_window_first_date",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_curve_intercept",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_curve_steepness",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_pull_centre",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_pull_spread",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_estimate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_gap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "lower_nights_beyond_ignore_range",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_move",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_move_limited_by",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_held_because",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "lower_threshold_after",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_threshold_before",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_share_level",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_nights_used",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_usable_pairs_used",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_window_first_date",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_curve_intercept",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_curve_steepness",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_pull_centre",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_pull_spread",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_estimate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_gap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_nights_beyond_ignore_range",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_move",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_move_limited_by",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_held_because",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "upper_threshold_after",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "above_upper_pairs_available",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "above_upper_pairs_usable",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "above_upper_same_story_estimated",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "below_lower_pairs_available",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "below_lower_pairs_usable",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "below_lower_different_story_estimated",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runners_expected",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "runners_reported",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_dealt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_valid",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_agreed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_unreadable",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_refused",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_abandoned",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pairs_timed_out",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "disagreement_rate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "unclear_rate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decode_seconds_total",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decode_seconds_slowest_runner",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "canary_answers",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pairs_drawn",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pairs_returned",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_status",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "slice_outcomes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "draw_sampling",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "merge_floor_support",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_feedback",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "evaluated_cutoff",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_tp",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_fp",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_fn",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_tn",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_precision",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_recall",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_cutoff_false_match_share",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_cutoff_sample_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_cutoff_brier_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cutoff_brier_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_f0_5",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_average_precision",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_precision_at_recall_90",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_recall_90_cutoff",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "sample_recall_at_recall_90_cutoff",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_pool_histogram",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_drift_baseline",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_drift_status",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_psi",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_wasserstein_distance",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "score_ks_distance",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "upper_fit_evidence",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_probability_evidence",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_probability_status",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_probability_brier_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_probability_baseline_brier_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "judge_probability_ece",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "canary_expectations",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "canary_kappa",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "canary_kappa_pairs",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decision_strata_outcomes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "estimated_false_merge_rate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "estimated_missed_merge_rate",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "gardener": {
      "schemaVersion": "2026-10-09",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "since",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "until",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "max_deletes_per_run",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "dry_run",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "candidates_seen",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "selected",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "deleted",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "bytes_freed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "stopped_because",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fault",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "recovered",
          "nullable": false,
          "type": {
            "kind": "list",
            "nullable": false,
            "columnType": false,
            "itemNullable": false,
            "itemType": {
              "kind": "struct",
              "nullable": false,
              "columnType": false,
              "fields": [
                {
                  "name": "note",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "subject",
                  "nullable": false,
                  "type": {
                    "kind": "scalar",
                    "nullable": false,
                    "columnType": false,
                    "scalar": "string"
                  }
                }
              ]
            }
          }
        },
        {
          "name": "resume_from",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "handled_through",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "duration_ms",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "work_ended_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "cone_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "downloaded_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fold_dry_run",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "folded_days",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "folded_files",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "folded_months",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "council-run-records": {
      "schemaVersion": "2026-12-15",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "evaluation_step",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "work_part_index",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "work_part_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fault",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "started_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "seconds_spent",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "model_calls",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_in",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "tokens_out",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "refused_ledger",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "pages-publications": {
      "schemaVersion": "2026-11-29",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "workflow_run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "workflow_run_attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "trigger_event",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "target_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "recorded_at_utc",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "publish_decided",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "decision_reason",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "decide_conclusion",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "build_conclusion",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "deploy_conclusion",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "site_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "site_files",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "live-telemetry-runs": {
      "schemaVersion": "2026-11-29",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "run_id",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "workflow_run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "workflow_run_attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "trigger_event",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "source_git_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "recorded_at_utc",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "duration_ms",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "status",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "consented_ledger_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledgers_packed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledgers_changed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "files_packed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "rows_packed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "bytes_packed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "set_aside_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "failed_ledger_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "canary-runs": {
      "schemaVersion": "2026-12-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_category",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_set_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "input_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "stage_outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "failure_code",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "model_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "prompt_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "sanitizer_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "llama_cpp_build",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "sanitizer_precheck_passed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "schema_valid",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "reasoning_leaked",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "leaked_address_triggered",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "blocked_domain_hit",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "generated_title",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "generated_summary",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "output_digest",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "input_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "output_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "wall_ms",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "recorded_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "canary-verdicts": {
      "schemaVersion": "2026-12-11",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_category",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "canary_set_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "input_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "stage_outcome",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "expected_verdict",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_verdict",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "passed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "grammar_applied",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "first_token_margin",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "calibration_passed",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "calibration_checked",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "calibration_wrong",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "model_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "model_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "prompt_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "sanitizer_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "llama_cpp_build",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_model_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_model_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_prompt_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judge_config_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "judged_at",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "selected-top-stories": {
      "schemaVersion": "2026-12-08",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "assembly_git_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "selection_config_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "position",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "leads_selected",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "item_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "desk",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "source_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "cluster_anchor_item_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "score",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "rank_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shared_subject_term",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "multi_outlet_term",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "also_covered_by",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "faithful_outlets_today",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "freshness",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "reason_kind",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "from_yesterday",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "from_desk_fallback",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "rank_term",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "age_hours",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "primary_subject_id",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    },
    "selection-runs": {
      "schemaVersion": "2026-12-05",
      "identityColumns": [
        {
          "name": "ledger",
          "version": ""
        },
        {
          "name": "covers",
          "version": ""
        },
        {
          "name": "attempt",
          "version": ""
        },
        {
          "name": "job",
          "version": ""
        },
        {
          "name": "pipeline_name",
          "version": "2026-10-12"
        },
        {
          "name": "task_name",
          "version": "2026-10-12"
        },
        {
          "name": "shard",
          "version": ""
        },
        {
          "name": "unit_id",
          "version": ""
        }
      ],
      "fields": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_revision",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "digest_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "assembly_git_sha",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "selection_mode",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "algorithm_version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "selection_config_sha256",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "items_in",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "selected_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "real_reason_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "from_yesterday_count",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "under_leading_min",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "bool",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "eligible_items",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "candidate_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "yesterday_overflow_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "eligible_multi_outlet_clusters",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "selected_multi_outlet_clusters",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_band_low",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_truncated",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_clock_not_feed",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_folded_into_cluster",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_degenerate_text",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_boilerplate_cluster",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_no_reason",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_desk_full",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_source_cap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_cluster_cap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_subject_cap",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "omitted_block_full",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cutoff_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "best_uncapped_omitted_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "capped_above_cutoff_count",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "best_capped_score",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    }
  },
  "host": {
    "hardwareVersion": "2026-11-26",
    "fingerprintVersion": "2026-11-28",
    "modelFields": [
      "model_load_ms",
      "server_prompt_seconds",
      "server_prompt_tokens"
    ],
    "legacyCpuFields": [
      "cores",
      "mhz_at_probe",
      "mhz_max",
      "threads"
    ],
    "retiredClockField": "job_seconds",
    "layouts": {
      "0:0:0": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "0:0:1": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "job_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "0:1:0": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "threads",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_at_probe",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "0:1:1": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "threads",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_at_probe",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "job_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "1:0:0": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "1:0:1": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "job_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "1:1:0": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "threads",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_at_probe",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ],
      "1:1:1": [
        {
          "name": "version",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "date",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "run_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "job",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "pipeline_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "task_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "shard",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "fingerprint",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "fingerprint_version",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_vendor",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_family",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_model_number",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_stepping",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "microcode",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_physical_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_logical_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_allowed_processors",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_quota_state",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_target_measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "l3_cache_bytes",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "machine_memory_total_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_observed_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cpu_reported_max_mhz",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "flags",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "boot_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_gib_s",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "memcpy_probe_mib",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_size",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_location",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_zone",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "vm_fault_domain",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "runner_name",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "measured_at",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "model_load_ms",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_tokens",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "server_prompt_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "cores",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "threads",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_max",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "mhz_at_probe",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "float64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "job_seconds",
          "nullable": true,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": true,
            "columnType": true
          }
        },
        {
          "name": "ledger",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "covers",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "attempt",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "int64",
            "nullable": false,
            "columnType": true
          }
        },
        {
          "name": "unit_id",
          "nullable": false,
          "type": {
            "kind": "scalar",
            "scalar": "string",
            "nullable": false,
            "columnType": true
          }
        }
      ]
    }
  },
  "taskPerformance": {
    "schemaVersion": "2026-12-11",
    "layouts": [
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "task_cgroup",
            "nullable": true,
            "type": {
              "kind": "struct",
              "nullable": true,
              "columnType": false,
              "fields": [
                {
                  "name": "reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "usage_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "nr_throttled",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "throttled_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_quota_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "cpu_quota_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_period_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpuset_effective_count",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_baseline_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_current_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_peak_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "peak_method",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_high_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_high_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-24",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "task_cgroup",
            "nullable": true,
            "type": {
              "kind": "struct",
              "nullable": true,
              "columnType": false,
              "fields": [
                {
                  "name": "reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "usage_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "nr_throttled",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "throttled_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_quota_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "cpu_quota_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_period_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpuset_effective_count",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_baseline_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_current_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_peak_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "peak_method",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_high_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_high_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-20",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "task_cgroup",
            "nullable": true,
            "type": {
              "kind": "struct",
              "nullable": true,
              "columnType": false,
              "fields": [
                {
                  "name": "reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "usage_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "nr_throttled",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "throttled_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_quota_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "cpu_quota_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_period_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpuset_effective_count",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_baseline_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_current_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_peak_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "peak_method",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_high_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_high_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-14",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "task_cgroup",
            "nullable": true,
            "type": {
              "kind": "struct",
              "nullable": true,
              "columnType": false,
              "fields": [
                {
                  "name": "reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "usage_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "nr_throttled",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "throttled_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_quota_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "cpu_quota_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_period_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpuset_effective_count",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_baseline_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_current_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_peak_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "peak_method",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_high_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_high_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-12",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "task_cgroup",
            "nullable": true,
            "type": {
              "kind": "struct",
              "nullable": true,
              "columnType": false,
              "fields": [
                {
                  "name": "reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "usage_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "nr_throttled",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "throttled_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_quota_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "cpu_quota_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpu_period_usec",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "cpuset_effective_count",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_reason",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_baseline_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_current_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_peak_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "peak_method",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_max_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                },
                {
                  "name": "memory_high_state",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "string"
                  }
                },
                {
                  "name": "memory_high_bytes",
                  "nullable": true,
                  "type": {
                    "kind": "scalar",
                    "nullable": true,
                    "columnType": false,
                    "scalar": "int64"
                  }
                }
              ]
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "process_measurements",
            "nullable": true,
            "type": {
              "kind": "list",
              "nullable": true,
              "columnType": false,
              "itemNullable": false,
              "itemType": {
                "kind": "struct",
                "nullable": false,
                "columnType": false,
                "fields": [
                  {
                    "name": "role",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "string"
                    }
                  },
                  {
                    "name": "slot",
                    "nullable": false,
                    "type": {
                      "kind": "scalar",
                      "nullable": false,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  },
                  {
                    "name": "cpu_time_ms",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "float64"
                    }
                  },
                  {
                    "name": "rss_peak_sampled_kib",
                    "nullable": true,
                    "type": {
                      "kind": "scalar",
                      "nullable": true,
                      "columnType": false,
                      "scalar": "int64"
                    }
                  }
                ]
              }
            }
          },
          {
            "name": "process_inventory_coverage",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_prompt_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_generation_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "server_context_peak_tokens",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "work_window",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "completed_count",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      },
      {
        "envelopeVersion": "2026-10-01",
        "fields": [
          {
            "name": "version",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "date",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "run_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "pipeline_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_name",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "shard",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "task_kind",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "outcome",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "subject_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "started_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "finished_at",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "host_unit_id",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "elapsed_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_busy_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_cpu_steal_pct",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_available_min_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "machine_memory_total_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_rss_peak_kib",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "worker_cpu_time_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_load_ms",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:prompt_tokens_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_calls",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_in",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "tokens_out",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "model_seconds",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:tokens_predicted_seconds_total",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "llamacpp:n_tokens_max",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "drawn_pairs_per_minute",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "float64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_nr_throttled",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "cgroup_throttled_usec",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "ledger",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "covers",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "attempt",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "int64",
              "nullable": false,
              "columnType": true
            }
          },
          {
            "name": "job",
            "nullable": true,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": true,
              "columnType": true
            }
          },
          {
            "name": "unit_id",
            "nullable": false,
            "type": {
              "kind": "scalar",
              "scalar": "string",
              "nullable": false,
              "columnType": true
            }
          }
        ]
      }
    ]
  }
} as const;
