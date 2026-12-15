/**
 * Integration tests: detector signals driven through the real extension entry.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { ENV_KEYS } from "../src/types.ts";
import { boot, errors } from "./harness.ts";

test("repeated identical tool calls are blocked and terminate the run", async () => {
	const harness = await boot();
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = (await harness.emit("tool_call", {
		toolName: "read",
		input,
	})) as { block?: boolean; terminate?: boolean; reason?: string } | undefined;
	assert.equal(third?.block, true);
	assert.equal(third?.terminate, true);
	assert.equal(harness.abortCount(), 1);
});

test("tool calls whose volatile arguments vary are still detected", async () => {
	const harness = await boot();
	await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts", offset: 10, limit: 100 },
	});
	await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts", offset: 20, limit: 200 },
	});
	const third = (await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts", offset: 30, limit: 300 },
	})) as { block?: boolean } | undefined;
	assert.equal(third?.block, true);
	assert.equal(harness.abortCount(), 1);
});

test("alternating tool cycles are blocked", async () => {
	const harness = await boot();
	const sequence = ["read", "bash", "read", "bash", "read", "bash"];
	let last: unknown;
	for (const toolName of sequence) {
		last = await harness.emit("tool_call", {
			toolName,
			input: { n: toolName },
		});
	}
	assert.deepEqual(last, {
		block: true,
		reason: "tool cycle repeated 3 times (length 2): read -> bash",
		terminate: true,
	});
	assert.equal(harness.abortCount(), 1);
});

test("repeated identical tool errors stop the run", async () => {
	const harness = await boot();
	const event = {
		toolName: "bash",
		isError: true,
		result: { content: "boom" },
	};
	await harness.emit("tool_execution_end", event);
	await harness.emit("tool_execution_end", event);
	await harness.emit("tool_execution_end", event);
	assert.equal(harness.abortCount(), 1);
	assert.ok(
		errors(harness).some((entry) => entry.message.includes("error repeated")),
	);
});

test("a successful execution of the same tool resets the error streak", async () => {
	const harness = await boot();
	const failure = {
		toolName: "bash",
		isError: true,
		result: { content: "boom" },
	};
	await harness.emit("tool_execution_end", failure);
	await harness.emit("tool_execution_end", {
		toolName: "bash",
		isError: false,
		result: {},
	});
	await harness.emit("tool_execution_end", failure);
	await harness.emit("tool_execution_end", failure);
	assert.equal(harness.abortCount(), 0);
});

test("success of an unrelated tool does not reset the error streak", async () => {
	const harness = await boot();
	const failure = {
		toolName: "bash",
		isError: true,
		result: { content: "boom" },
	};
	await harness.emit("tool_execution_end", failure);
	await harness.emit("tool_execution_end", {
		toolName: "read",
		isError: false,
		result: {},
	});
	await harness.emit("tool_execution_end", failure);
	await harness.emit("tool_execution_end", failure);
	assert.equal(harness.abortCount(), 1);
});

test("ignored tools never affect the error streak", async () => {
	const harness = await boot({ [ENV_KEYS.ignoreTools]: "sleep" });
	const failure = {
		toolName: "sleep",
		isError: true,
		result: { content: "timeout" },
	};
	for (let index = 0; index < 5; index += 1) {
		await harness.emit("tool_execution_end", failure);
	}
	assert.equal(harness.abortCount(), 0);
});

test("repeated identical assistant responses stop the run", async () => {
	const harness = await boot();
	const message = { role: "assistant", content: "the same answer" };
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	assert.equal(harness.abortCount(), 1);
});

test("ignoreTools bypasses tool call blocking in integration", async () => {
	const harness = await boot({ [ENV_KEYS.ignoreTools]: "sleep" });
	const input = { ms: 1000 };
	for (let index = 0; index < 5; index += 1) {
		const result = await harness.emit("tool_call", {
			toolName: "sleep",
			input,
		});
		assert.equal(result, undefined);
	}
	assert.equal(harness.abortCount(), 0);
});

test("toolThresholdOverrides customizes tool threshold in integration", async () => {
	const harness = await boot({
		[ENV_KEYS.toolThresholdOverrides]: "bash=2",
	});
	const input = { command: "ls" };
	await harness.emit("tool_call", { toolName: "bash", input });
	const second = (await harness.emit("tool_call", {
		toolName: "bash",
		input,
	})) as { block?: boolean } | undefined;
	assert.equal(second?.block, true);
	assert.equal(harness.abortCount(), 1);
});

test("toolThresholdOverrides of 1 is rejected so one call cannot trip", async () => {
	const harness = await boot({
		[ENV_KEYS.toolThresholdOverrides]: "bash=1",
	});
	const input = { command: "ls" };
	await harness.emit("tool_call", { toolName: "bash", input });
	const second = await harness.emit("tool_call", { toolName: "bash", input });
	assert.equal(second, undefined);
	const third = (await harness.emit("tool_call", {
		toolName: "bash",
		input,
	})) as { block?: boolean } | undefined;
	assert.equal(third?.block, true);
});

test("interleaved tool calls are blocked by tool-frequency in integration", async () => {
	const harness = await boot({
		[ENV_KEYS.repeatFrequencyThreshold]: "3",
		[ENV_KEYS.frequencyWindowSize]: "6",
	});
	const target = { toolName: "read", input: { path: "a.ts" } };
	await harness.emit("tool_call", target);
	await harness.emit("tool_call", { toolName: "bash", input: { c: "1" } });
	await harness.emit("tool_call", target);
	await harness.emit("tool_call", { toolName: "bash", input: { c: "2" } });
	const fifth = (await harness.emit("tool_call", target)) as
		| { block?: boolean; reason?: string }
		| undefined;
	assert.equal(fifth?.block, true);
	assert.ok(fifth?.reason?.includes("within 5 turns"));
	assert.equal(harness.abortCount(), 1);
});

test("state-changing tools break a frequency streak", async () => {
	const harness = await boot({
		[ENV_KEYS.repeatFrequencyThreshold]: "3",
		[ENV_KEYS.frequencyWindowSize]: "10",
	});
	const read = { toolName: "read", input: { path: "a.ts" } };
	for (let index = 0; index < 5; index += 1) {
		const result = await harness.emit("tool_call", read);
		assert.equal(result, undefined);
		await harness.emit("tool_call", {
			toolName: "edit",
			input: { path: `f${index}.ts`, oldText: "a", newText: "b" },
		});
	}
	assert.equal(harness.abortCount(), 0);
});
