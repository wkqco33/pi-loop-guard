# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-15

### Added

- 프로젝트 `.pi/loop-guard.json`은 pi가 해당 프로젝트를 신뢰할 때만 적용합니다. 신뢰하지 않는 저장소의 설정이 가드를 끄거나 임계값을 바꿀 수 없습니다.
- 도구 인자의 가변 필드(`offset`, `limit`, `cursor`, `page`, 타임스탬프, 요청 ID)와 동적 토큰(UUID, 타임스탬프, 16진수, `/tmp` 경로)을 비교 전에 마스킹해 가변 인자 루프를 감지합니다.

### Changed

- 윈도우 빈도 감지는 상태를 바꾸는 도구(`edit`, `write` 등) 이후의 반복만 계산해 생산적인 `edit -> read` 순환의 오탐을 줄입니다.
- 오류 반복 알림은 정규화 키 전체 대신 도구 접두사를 제거한 짧은 요약을 표시합니다.
- 오류 streak는 실패한 도구가 성공할 때만 초기화됩니다.
- `ignoreTools` 처리는 탐지기 단일 소유로 일원화했습니다.
- `observe` 모드에서는 같은 감지 streak를 한 번만 알립니다.
- `off` 모드로 보낸 시간은 경과 시간 경고에서 제외됩니다.

### Fixed

- `toolThresholdOverrides` 값 2 미만은 무시해 도구 호출 한 번으로 실행이 중단되지 않습니다.
- `cycleRepeats`, `maxCycleLength`, `frequencyWindowSize`의 최소값(2) 미만 값은 암묵적으로 보정하지 않고 무시합니다.
- `repeatFrequencyThreshold`가 `frequencyWindowSize`보다 크면 윈도우 크기로 제한하고 경고를 표시합니다.
- 감지 종류 설명에 exhaustiveness 검사를 추가했습니다.

## [0.3.0] - 2026-11-23

### Changed

- 타이머 경고와 도구 빈도 검사 설정에 `0`을 지정하면 해당 검사를 끕니다.

### Fixed

- 소수 임계값과 범위를 벗어난 타이머·히스토리 설정을 무시합니다.
- 실행 중 `off`에서 `on`이나 `observe`로 전환하면 경과 시간 경고를 다시 시작합니다.
- 순환 감지는 현재 기록으로 구성 가능한 길이만 검사합니다.

## [0.2.0] - 2026-09-12

### Added

- Interleaved tool-frequency loop detection (`tool-frequency`) within a sliding window.
- Tool exclusion whitelist (`ignoreTools`) to bypass detection for specified tools.
- Per-tool threshold overrides (`toolThresholdOverrides`) for custom repetition limits.
- Dynamic token masking in `normalizeErrorKey` (UUIDs, ISO timestamps, hex addresses).
- `/loop-guard inspect` command to display recent tool call history in the active window.

## [0.1.0] - 2026-09-11

### Added

- Consecutive repeated tool-call detection (`A A A`).
- Repeating tool-cycle detection (`ABAB`, `ABCABC`) with configurable cycle length.
- Consecutive repeated tool-error detection with digit-normalized error keys.
- Consecutive repeated assistant-response detection.
- Soft turn-count and elapsed-time warnings that never stop a run.
- `on` / `observe` / `off` modes, switchable at runtime via `/loop-guard`.
- `/loop-guard reset` that clears the tripped flag, counters and timer.
- Configuration through `.pi/loop-guard.json` (project overrides global) and
  `PI_LOOP_GUARD_*` environment variables, with documented precedence.
- English and Korean notification locales.
- `AGENTS.md` contributor and agent guide covering the TDD workflow, type-stripping
  constraints and packaging rules.

### Performance

- Tool-call signatures are digested before they reach the detector, so history
  holds fixed-size keys instead of raw serialized arguments. For a 1 MB `write`
  input this bounds retained history from megabytes to bytes.

### Fixed

- Deeply nested tool inputs no longer overflow the stack: `stableJson` caps
  recursion depth and `toolSignature` never throws.
- `observe` mode reports repeated assistant responses instead of ignoring them.
- A throwing `ctx.abort()` no longer escapes the hard-stop path.

### Changed

- Formatting is enforced by oxfmt (`.oxfmtrc.json`, `.editorconfig`) and checked
  in CI.

[0.4.0]: https://github.com/wkqco33/pi-loop-guard/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/wkqco33/pi-loop-guard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/wkqco33/pi-loop-guard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/wkqco33/pi-loop-guard/releases/tag/v0.1.0
