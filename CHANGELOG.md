# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-09-11

### Added

- Consecutive repeated tool-call detection (`A A A`).
- Repeating tool-cycle detection (`ABAB`, `ABCABC`) with configurable cycle length.
- Consecutive repeated tool-error detection with digit-normalized error keys.
- Consecutive repeated assistant-response detection.
- Soft turn-count and elapsed-time warnings that never stop a run.
- `on` / `observe` / `off` modes, switchable at runtime via `/loop-guard`.
- `/loop-guard reset` to clear counters and the tripped flag for the current run.
- Configuration through `.pi/loop-guard.json` (project overrides global) and
  `PI_LOOP_GUARD_*` environment variables, with documented precedence.
- English and Korean notification locales.
- Pure, dependency-free detector module with unit and integration tests using the
  Node.js built-in test runner.

[Unreleased]: https://github.com/wkqco33/pi-loop-guard/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/wkqco33/pi-loop-guard/releases/tag/v0.1.0
