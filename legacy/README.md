# Legacy Text Archive and ID Crosswalk

This directory preserves all **1,324** prior text-only exercise records from `exercises-dataset` so existing apps and workout logs can migrate cleanly to the canonical catalog in [`data/exercises.json`](../data/exercises.json).

- **`legacy/exercises.json`**: All 1,324 prior text-only records (`id`, `name`, `category`, `body_part`, `equipment`, `target`, `muscle_group`, `secondary_muscles`, `instructions`, `instruction_steps`, `created_at`). The four legacy media fields (`image`, `gif_url`, `media_id`, `attribution`) have been removed and em/en dashes were normalized to plain ASCII punctuation.
- **`legacy/crosswalk.json`**: Muscle-, equipment-, posture-, and variant-guarded ID map linking legacy 4-digit string IDs (**1,324 non-contiguous IDs from `"0001"` to `"5201"`**, including 526 IDs above `"1324"`) to canonical MoveKit `id` and `slug` keys: **227** of 1,324 matched (**17.1%**, leaving **1097** unmatched) across **210** canonical exercises (126 exact, 76 alias, 25 close).

## Namespace Warning (Do Not Cast Legacy IDs to Integers)

Always keep legacy IDs as 4-digit strings in their own namespace (`legacyId`). Never parse legacy IDs as integers and mix them with canonical MoveKit numeric-string IDs: 652 numeric IDs overlap across the two catalogs (for example, legacy `"0025"` is Barbell Bench Press, while canonical MoveKit `"25"` is Barbell Drag Curl). Keep the original legacy ID for any unmatched record and review `close` matches before migrating saved user workout histories.

## License (Summary; Root LICENSE Controls)

- Original text records in `legacy/exercises.json`: MIT License, Copyright (c) 2026 Hasan Emir Yıldırım (see root [`LICENSE`](../LICENSE)). MoveKit claims no rights in `legacy/exercises.json` and gives no assurance about it.
- Crosswalk metadata in `legacy/crosswalk.json`: CC BY 4.0, © MoveKit (https://movekit.com).
