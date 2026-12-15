/**
 * Unit tests for localized messages and detection descriptions.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { describeDetection, messages } from "../src/messages.ts";
import {
	DEFAULT_CONFIG,
	type Locale,
	type LoopGuardConfig,
} from "../src/types.ts";

test("each locale has a distinct system prompt", () => {
	assert.ok(messages("en").systemPrompt.includes("Do not repeat"));
	assert.ok(messages("ko").systemPrompt.includes("반복하지 마십시오"));
});

test("an unknown locale falls back to English", () => {
	const fallback = messages("fr" as Locale);
	assert.equal(fallback.systemPrompt, messages("en").systemPrompt);
});

test("describeDetection renders every detection kind", () => {
	const dictionary = messages("en");
	assert.equal(
		describeDetection(dictionary, {
			kind: "tool-repeat",
			count: 3,
			toolName: "read",
		}),
		"identical read call repeated 3 times",
	);
	assert.equal(
		describeDetection(dictionary, {
			kind: "tool-cycle",
			count: 3,
			cycleLength: 2,
			pattern: "read -> bash",
		}),
		"tool cycle repeated 3 times (length 2): read -> bash",
	);
	assert.equal(
		describeDetection(dictionary, {
			kind: "error-repeat",
			count: 3,
			toolName: "bash",
			errorKey: "bash:boom",
		}),
		"identical bash error repeated 3 times: boom",
	);
	assert.equal(
		describeDetection(dictionary, {
			kind: "tool-frequency",
			count: 4,
			toolName: "read",
			windowSize: 10,
		}),
		"identical read call repeated 4 times within 10 turns",
	);
	assert.equal(
		describeDetection(dictionary, { kind: "assistant-repeat", count: 3 }),
		"identical assistant response repeated 3 times",
	);
});

test("describeDetection uses the Korean dictionary when selected", () => {
	const dictionary = messages("ko");
	assert.ok(
		describeDetection(dictionary, {
			kind: "tool-repeat",
			count: 2,
			toolName: "read",
		}).includes("동일한 read 호출 2회 반복"),
	);
	assert.ok(
		describeDetection(dictionary, {
			kind: "tool-frequency",
			count: 4,
			toolName: "read",
			windowSize: 10,
		}).includes("최근 10회 중 동일한 read 호출 4회 발생"),
	);
	assert.ok(
		describeDetection(dictionary, {
			kind: "assistant-repeat",
			count: 2,
		}).includes("동일한 assistant 응답"),
	);
});

test("describeDetection tolerates missing optional fields", () => {
	const dictionary = messages("en");
	assert.ok(
		describeDetection(dictionary, { kind: "tool-repeat", count: 1 }).includes(
			"tool",
		),
	);
	assert.ok(
		describeDetection(dictionary, { kind: "tool-cycle", count: 1 }).includes(
			"?",
		),
	);
	assert.ok(
		describeDetection(dictionary, { kind: "error-repeat", count: 1 }).includes(
			"tool",
		),
	);
});

test("describeDetection truncates long error text and flags unknown kinds", () => {
	const dictionary = messages("en");
	const longSummary = describeDetection(dictionary, {
		kind: "error-repeat",
		count: 2,
		toolName: "bash",
		errorKey: `bash:${"y".repeat(300)}`,
	});
	assert.ok(longSummary.endsWith("…"));
	assert.ok(longSummary.length < 130);
	const unknown = describeDetection(dictionary, {
		kind: "bogus" as never,
		count: 1,
	});
	assert.ok(unknown.startsWith("unknown detection:"));
});

test("status lines reflect the active config", () => {
	const config: LoopGuardConfig = {
		...DEFAULT_CONFIG,
		mode: "observe",
		locale: "en",
		maxTurns: 7,
		turnTimeoutMs: 1_000,
		repeatToolThreshold: 2,
		repeatErrorThreshold: 3,
		repeatAssistantThreshold: 3,
		cycleRepeats: 3,
		maxCycleLength: 3,
	};
	assert.equal(
		messages("en").statusLine(config, 4, 1),
		"LoopGuard observe | turns 4/7 | tool 1/2",
	);
	assert.equal(
		messages("ko").statusLine(config, 4, 1),
		"LoopGuard observe | turns 4/7 | tool 1/2",
	);
	assert.equal(messages("ko").statusIdle("off"), "LoopGuard off | idle");
	assert.ok(messages("ko").unknownCommand("x").includes("알 수 없는 옵션"));
	assert.ok(messages("en").inspectEmpty.includes("no tool calls"));
	assert.ok(
		messages("ko").inspectEmpty.includes("기록된 도구 호출이 아직 없습니다"),
	);
	assert.equal(
		messages("en").inspectHistory(["read", "bash"]),
		"recent tool calls (2): read -> bash",
	);
	assert.equal(
		messages("ko").inspectHistory(["read", "bash"]),
		"최근 도구 호출 (2건): read -> bash",
	);
});
