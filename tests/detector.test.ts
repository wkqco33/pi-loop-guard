/**
 * Unit tests for the pure loop detector.
 * Run: node --test tests/
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	LoopDetector,
	type DetectorOptions,
	type ToolCallRecord,
} from "../src/detector.ts";

const OPTIONS: DetectorOptions = {
	repeatToolThreshold: 3,
	repeatErrorThreshold: 3,
	repeatAssistantThreshold: 3,
	cycleRepeats: 3,
	maxCycleLength: 3,
};

function record(toolName: string, input: unknown): ToolCallRecord {
	return { toolName, signature: `${toolName}:${JSON.stringify(input)}` };
}

function makeDetector(overrides: Partial<DetectorOptions> = {}): LoopDetector {
	return new LoopDetector({ ...OPTIONS, ...overrides });
}

test("consecutive identical tool calls trip at the threshold", () => {
	const detector = makeDetector();
	const call = record("read", { path: "a.ts" });
	assert.equal(detector.recordToolCall(call), undefined);
	assert.equal(detector.recordToolCall(call), undefined);
	const detection = detector.recordToolCall(call);
	assert.equal(detection?.kind, "tool-repeat");
	assert.equal(detection?.count, 3);
	assert.equal(detection?.toolName, "read");
});

test("a different tool call resets the consecutive streak", () => {
	const detector = makeDetector();
	const call = record("read", { path: "a.ts" });
	detector.recordToolCall(call);
	detector.recordToolCall(call);
	detector.recordToolCall(record("read", { path: "b.ts" }));
	assert.equal(detector.recordToolCall(call), undefined);
	assert.equal(detector.snapshot().consecutiveToolCalls, 1);
});

test("alternating ABAB cycles trip after the configured number of cycles", () => {
	const detector = makeDetector();
	const a = record("read", { path: "a.ts" });
	const b = record("bash", { command: "ls" });
	const results = [a, b, a, b, a, b].map((call) =>
		detector.recordToolCall(call),
	);
	assert.deepEqual(
		results.map((detection) => detection?.kind),
		[undefined, undefined, undefined, undefined, undefined, "tool-cycle"],
	);
	const detection = results.at(-1);
	assert.equal(detection?.cycleLength, 2);
	assert.equal(detection?.count, 3);
	assert.equal(detection?.pattern, "read -> bash");
});

test("an incomplete alternating cycle does not trip", () => {
	const detector = makeDetector();
	const a = record("read", { path: "a.ts" });
	const b = record("bash", { command: "ls" });
	const results = [a, b, a, b, a].map((call) => detector.recordToolCall(call));
	assert.ok(results.every((detection) => detection === undefined));
});

test("three-step cycles trip after three repetitions", () => {
	const detector = makeDetector();
	const calls = [
		record("read", { path: "a.ts" }),
		record("bash", { command: "ls" }),
		record("grep", { pattern: "x" }),
	];
	const sequence = [...calls, ...calls, ...calls];
	const detection = sequence
		.map((call) => detector.recordToolCall(call))
		.filter((entry) => entry !== undefined)
		.at(-1);
	assert.equal(detection?.kind, "tool-cycle");
	assert.equal(detection?.cycleLength, 3);
	assert.equal(detection?.pattern, "read -> bash -> grep");
});

test("cycle detection can be disabled with maxCycleLength below 2", () => {
	const detector = makeDetector({ maxCycleLength: 1, cycleRepeats: 3 });
	const a = record("read", { path: "a.ts" });
	const b = record("bash", { command: "ls" });
	const results = [a, b, a, b, a, b].map((call) =>
		detector.recordToolCall(call),
	);
	assert.ok(results.every((detection) => detection === undefined));
});

test("consecutive identical errors trip and a different error resets the streak", () => {
	const detector = makeDetector();
	assert.equal(detector.recordToolError("bash:boom"), undefined);
	assert.equal(detector.recordToolError("bash:boom"), undefined);
	const detection = detector.recordToolError("bash:boom");
	assert.equal(detection?.kind, "error-repeat");
	assert.equal(detection?.count, 3);

	assert.equal(detector.recordToolError("bash:other"), undefined);
	assert.equal(detector.snapshot().consecutiveErrors, 1);
});

test("a successful tool execution clears the error streak", () => {
	const detector = makeDetector();
	detector.recordToolError("bash:boom");
	detector.recordToolError("bash:boom");
	detector.recordToolSuccess();
	assert.equal(detector.recordToolError("bash:boom"), undefined);
	assert.equal(detector.snapshot().consecutiveErrors, 1);
});

test("only a success from the failing tool clears the error streak", () => {
	const detector = makeDetector();
	const failure = record("bash", { command: "false" });
	detector.recordToolCall(failure);
	detector.recordToolError("bash:boom", "bash");
	detector.recordToolError("bash:boom", "bash");
	detector.recordToolSuccess("read");
	assert.equal(detector.snapshot().consecutiveErrors, 2);
	const detection = detector.recordToolError("bash:boom", "bash");
	assert.equal(detection?.kind, "error-repeat");
	assert.equal(detection?.toolName, "bash");
});

test("ignored tools never affect error streaks", () => {
	const detector = makeDetector({ ignoreTools: ["sleep"] });
	for (let index = 0; index < 5; index += 1) {
		assert.equal(detector.recordToolError("sleep:timeout"), undefined);
		assert.equal(detector.recordToolError("sleep:timeout", "sleep"), undefined);
	}
	assert.equal(detector.snapshot().consecutiveErrors, 0);
});

test("a per-tool override below 2 is clamped to 2", () => {
	const detector = makeDetector({ toolThresholdOverrides: { bash: 1 } });
	const call = record("bash", { command: "ls" });
	assert.equal(detector.recordToolCall(call), undefined);
	const detection = detector.recordToolCall(call);
	assert.equal(detection?.kind, "tool-repeat");
	assert.equal(detection?.count, 2);
});

test("a state-changing tool breaks a tool-frequency streak", () => {
	const detector = makeDetector({
		repeatToolThreshold: 5,
		repeatFrequencyThreshold: 3,
		frequencyWindowSize: 10,
	});
	const target = record("read", { path: "a.ts" });
	const editor = (index: number) => record("edit", { n: index });
	for (let index = 0; index < 4; index += 1) {
		assert.equal(detector.recordToolCall(target), undefined);
		assert.equal(detector.recordToolCall(editor(index)), undefined);
	}
	assert.equal(detector.recordToolCall(target), undefined);
});

test("consecutive identical assistant responses trip", () => {
	const detector = makeDetector();
	assert.equal(detector.recordAssistantText("same"), undefined);
	assert.equal(detector.recordAssistantText("same"), undefined);
	const detection = detector.recordAssistantText("same");
	assert.equal(detection?.kind, "assistant-repeat");
	assert.equal(detection?.count, 3);
});

test("reset clears every counter and the tool history", () => {
	const detector = makeDetector();
	const call = record("read", { path: "a.ts" });
	detector.recordToolCall(call);
	detector.recordToolCall(call);
	detector.recordToolError("bash:boom");
	detector.recordAssistantText("same");
	detector.reset();
	assert.deepEqual(detector.snapshot(), {
		consecutiveToolCalls: 0,
		consecutiveErrors: 0,
		consecutiveAssistantMessages: 0,
		toolHistoryLength: 0,
		recentTools: [],
	});
	assert.equal(detector.recordToolCall(call), undefined);
});

test("tool history stays bounded", () => {
	const detector = makeDetector();
	for (let index = 0; index < 100; index += 1) {
		detector.recordToolCall(record("read", { path: `f${index}.ts` }));
	}
	const maxWindow = Math.max(
		OPTIONS.repeatToolThreshold,
		OPTIONS.maxCycleLength * OPTIONS.cycleRepeats,
	);
	assert.ok(detector.snapshot().toolHistoryLength <= maxWindow);
});

test("a large consecutive repeat threshold does not grow tool history", () => {
	const detector = makeDetector({ repeatToolThreshold: 100_000 });
	for (let index = 0; index < 50; index += 1) {
		detector.recordToolCall(record("read", index));
	}
	assert.equal(detector.snapshot().toolHistoryLength, 9);
});

test("ignoreTools bypasses detection without tripping", () => {
	const detector = makeDetector({ ignoreTools: ["sleep"] });
	const call = record("sleep", { ms: 1000 });
	for (let i = 0; i < 10; i += 1) {
		assert.equal(detector.recordToolCall(call), undefined);
	}
	assert.equal(detector.snapshot().consecutiveToolCalls, 0);
	assert.equal(detector.snapshot().toolHistoryLength, 0);
});

test("toolThresholdOverrides customizes the threshold for specific tools", () => {
	const detector = makeDetector({
		repeatToolThreshold: 3,
		toolThresholdOverrides: { bash: 2, read: 4 },
	});
	const bashCall = record("bash", { command: "ls" });
	assert.equal(detector.recordToolCall(bashCall), undefined);
	const bashDetection = detector.recordToolCall(bashCall);
	assert.equal(bashDetection?.kind, "tool-repeat");
	assert.equal(bashDetection?.count, 2);

	const readCall = record("read", { path: "a.ts" });
	assert.equal(detector.recordToolCall(readCall), undefined);
	assert.equal(detector.recordToolCall(readCall), undefined);
	assert.equal(detector.recordToolCall(readCall), undefined);
	const readDetection = detector.recordToolCall(readCall);
	assert.equal(readDetection?.kind, "tool-repeat");
	assert.equal(readDetection?.count, 4);
});

test("interleaved tool calls trip tool-frequency detection in a sliding window", () => {
	const detector = makeDetector({
		repeatToolThreshold: 3,
		repeatFrequencyThreshold: 4,
		frequencyWindowSize: 10,
	});
	const target = record("read", { path: "a.ts" });
	const results = [
		detector.recordToolCall(target), // 1
		detector.recordToolCall(record("bash", { c: "1" })),
		detector.recordToolCall(target), // 2
		detector.recordToolCall(record("bash", { c: "2" })),
		detector.recordToolCall(target), // 3
		detector.recordToolCall(record("bash", { c: "3" })),
		detector.recordToolCall(target), // 4 -> should trip tool-frequency
	];
	assert.deepEqual(
		results.slice(0, 6).map((r) => r?.kind),
		[undefined, undefined, undefined, undefined, undefined, undefined],
	);
	const last = results.at(-1);
	assert.equal(last?.kind, "tool-frequency");
	assert.equal(last?.count, 4);
	assert.equal(last?.toolName, "read");
	assert.equal(last?.windowSize, 7);
});

test("tool-frequency detection is bypassed when repeatFrequencyThreshold is 0", () => {
	const detector = makeDetector({
		repeatToolThreshold: 3,
		repeatFrequencyThreshold: 0,
		frequencyWindowSize: 10,
	});
	const target = record("read", { path: "a.ts" });
	const results = [
		detector.recordToolCall(target),
		detector.recordToolCall(record("bash", { c: "1" })),
		detector.recordToolCall(target),
		detector.recordToolCall(record("bash", { c: "2" })),
		detector.recordToolCall(target),
		detector.recordToolCall(record("bash", { c: "3" })),
		detector.recordToolCall(target),
	];
	assert.ok(results.every((r) => r === undefined));
});
