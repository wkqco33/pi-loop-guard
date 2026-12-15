/**
 * User-facing strings. English is the default; Korean is available through
 * `locale: "ko"` or `PI_LOOP_GUARD_LOCALE=ko`.
 */

import type { Detection } from "./detector.ts";
import { summarizeErrorKey } from "./text.ts";
import type { Locale, LoopGuardConfig, Mode } from "./types.ts";

export interface Messages {
	systemPrompt: string;
	stopped: (reason: string) => string;
	observeSuffix: string;
	toolRepeat: (tool: string, count: number) => string;
	toolCycle: (pattern: string, cycles: number, cycleLength: number) => string;
	toolFrequency: (tool: string, count: number, windowSize: number) => string;
	errorRepeat: (tool: string, count: number, message: string) => string;
	assistantRepeat: (count: number) => string;
	elapsedWarning: (seconds: number, intervalMs: number) => string;
	turnExceeded: (max: number, current: number) => string;
	modeChanged: (mode: Mode) => string;
	resetDone: string;
	statusIdle: (mode: Mode) => string;
	statusLine: (
		config: LoopGuardConfig,
		turns: number,
		streak: number,
	) => string;
	inspectEmpty: string;
	inspectHistory: (tools: readonly string[]) => string;
	unknownCommand: (arg: string) => string;
	frequencyThresholdClamped: string;
	help: string;
}

const en: Messages = {
	systemPrompt:
		"[LoopGuard]\n" +
		"Do not repeat the same tool call or the same failing command. " +
		"If you are not making progress, stop and report concisely: current state, what is blocking you, " +
		"and what you need from the user. When the task is complete, summarize the result without further exploration.",
	stopped: (reason) => `Agent run stopped — ${reason}`,
	observeSuffix: "(observe mode: not blocking)",
	toolRepeat: (tool, count) => `identical ${tool} call repeated ${count} times`,
	toolCycle: (pattern, cycles, cycleLength) =>
		`tool cycle repeated ${cycles} times (length ${cycleLength}): ${pattern}`,
	toolFrequency: (tool, count, windowSize) =>
		`identical ${tool} call repeated ${count} times within ${windowSize} turns`,
	errorRepeat: (tool, count, message) =>
		`identical ${tool} error repeated ${count} times: ${message}`,
	assistantRepeat: (count) =>
		`identical assistant response repeated ${count} times`,
	elapsedWarning: (seconds, intervalMs) =>
		`agent run elapsed ${seconds}s (interval ${intervalMs}ms) — continuing while it makes progress`,
	turnExceeded: (max, current) =>
		`turn count ${current} exceeds the soft limit of ${max} — continuing while it makes progress`,
	modeChanged: (mode) => `mode: ${mode}`,
	resetDone: "agent state and loop counters were reset.",
	statusIdle: (mode) => `LoopGuard ${mode} | idle`,
	statusLine: (config, turns, streak) =>
		`LoopGuard ${config.mode} | turns ${turns}/${config.maxTurns} | ` +
		`tool ${streak}/${config.repeatToolThreshold}`,
	inspectEmpty: "no tool calls recorded yet",
	inspectHistory: (tools) =>
		`recent tool calls (${tools.length}): ${tools.join(" -> ")}`,
	unknownCommand: (arg) => `unknown option "${arg}"`,
	frequencyThresholdClamped:
		"repeatFrequencyThreshold exceeds frequencyWindowSize; clamped to the window size",
	help: "usage: /loop-guard [on|off|observe|reset|status|inspect]",
};

const ko: Messages = {
	systemPrompt:
		"[LoopGuard]\n" +
		"동일한 도구 호출이나 동일한 오류를 반복하지 마십시오. " +
		"진전이 없으면 현재 상태, 막힌 이유, 다음에 필요한 사용자 입력을 간결하게 보고하고 중단하십시오. " +
		"작업이 완료되면 추가 탐색 없이 결과를 요약하십시오.",
	stopped: (reason) => `agent 실행을 중단했습니다 — ${reason}`,
	observeSuffix: "(관찰 모드: 차단하지 않음)",
	toolRepeat: (tool, count) => `동일한 ${tool} 호출 ${count}회 반복`,
	toolCycle: (pattern, cycles, cycleLength) =>
		`도구 순환 패턴 ${cycles}회 반복 (길이 ${cycleLength}): ${pattern}`,
	toolFrequency: (tool, count, windowSize) =>
		`최근 ${windowSize}회 중 동일한 ${tool} 호출 ${count}회 발생`,
	errorRepeat: (tool, count, message) =>
		`동일한 ${tool} 오류 ${count}회 반복: ${message}`,
	assistantRepeat: (count) => `동일한 assistant 응답 ${count}회 반복`,
	elapsedWarning: (seconds, intervalMs) =>
		`실행 시간 ${seconds}초 경과 (간격 ${intervalMs}ms) — 반복 없이 진행 중이면 계속합니다`,
	turnExceeded: (max, current) =>
		`최대 turn ${max}회 초과 (현재 ${current}) — 반복 없이 진행 중이면 계속합니다`,
	modeChanged: (mode) => `모드: ${mode}`,
	resetDone: "현재 agent 상태와 반복 카운터를 reset했습니다.",
	statusIdle: (mode) => `LoopGuard ${mode} | idle`,
	statusLine: (config, turns, streak) =>
		`LoopGuard ${config.mode} | turns ${turns}/${config.maxTurns} | ` +
		`tool ${streak}/${config.repeatToolThreshold}`,
	inspectEmpty: "기록된 도구 호출이 아직 없습니다",
	inspectHistory: (tools) =>
		`최근 도구 호출 (${tools.length}건): ${tools.join(" -> ")}`,
	unknownCommand: (arg) => `알 수 없는 옵션 "${arg}"`,
	frequencyThresholdClamped:
		"repeatFrequencyThreshold가 frequencyWindowSize보다 커서 윈도우 크기로 제한했습니다",
	help: "사용법: /loop-guard [on|off|observe|reset|status|inspect]",
};

const DICTIONARIES: Record<Locale, Messages> = { en, ko };

export function messages(locale: Locale): Messages {
	return DICTIONARIES[locale] ?? en;
}

/** Turn a detection into a localized, human-readable reason. */
export function describeDetection(
	dictionary: Messages,
	detection: Detection,
): string {
	switch (detection.kind) {
		case "tool-repeat":
			return dictionary.toolRepeat(
				detection.toolName ?? "tool",
				detection.count,
			);
		case "tool-cycle":
			return dictionary.toolCycle(
				detection.pattern ?? "?",
				detection.count,
				detection.cycleLength ?? 0,
			);
		case "tool-frequency":
			return dictionary.toolFrequency(
				detection.toolName ?? "tool",
				detection.count,
				detection.windowSize ?? 0,
			);
		case "error-repeat":
			return dictionary.errorRepeat(
				detection.toolName ?? "tool",
				detection.count,
				summarizeErrorKey(detection.errorKey ?? "") || "?",
			);
		case "assistant-repeat":
			return dictionary.assistantRepeat(detection.count);
		default: {
			const unexpected: never = detection.kind;
			return `unknown detection: ${String(unexpected)}`;
		}
	}
}
