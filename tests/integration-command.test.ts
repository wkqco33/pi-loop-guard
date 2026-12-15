/**
 * Integration tests: the `/loop-guard` command surface.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { boot } from "./harness.ts";

test("the command switches modes and reset restores counters", async () => {
	const harness = await boot();
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	assert.equal(harness.abortCount(), 1);

	await harness.invoke("loop-guard", "observe");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("mode: observe"),
		),
	);

	await harness.invoke("loop-guard", "on");
	await harness.invoke("loop-guard", "reset");
	// After a reset a single error must not immediately re-trip.
	await harness.emit("tool_execution_end", {
		toolName: "bash",
		isError: true,
		result: { content: "boom" },
	});
	assert.equal(
		harness.abortCount(),
		1,
		"reset clears the tripped flag and counters",
	);
});

test("the mode override survives a later agent start", async () => {
	const harness = await boot();
	await harness.invoke("loop-guard", "observe");
	await harness.emit("agent_start");
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = await harness.emit("tool_call", { toolName: "read", input });
	assert.equal(third, undefined);
	assert.equal(harness.abortCount(), 0);
});

test("the command reports an unknown option", async () => {
	const harness = await boot();
	await harness.invoke("loop-guard", "nope");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("unknown option"),
		),
	);
});

test("the command exposes argument completions", async () => {
	const harness = await boot();
	const command = harness.commands.get("loop-guard");
	assert.ok(command);
	const completions = command?.getArgumentCompletions?.("o") as
		| { value: string }[]
		| null;
	assert.deepEqual(
		completions?.map((entry) => entry.value),
		["on", "off", "observe"],
	);
	const inspectCompletions = command?.getArgumentCompletions?.("i") as
		| { value: string }[]
		| null;
	assert.deepEqual(
		inspectCompletions?.map((entry) => entry.value),
		["inspect"],
	);
	assert.equal(command?.getArgumentCompletions?.("zzz"), null);
});

test("the inspect command reports history or empty state", async () => {
	const harness = await boot();
	await harness.invoke("loop-guard", "inspect");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("no tool calls recorded yet"),
		),
	);

	await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts" },
	});
	await harness.emit("tool_call", {
		toolName: "bash",
		input: { command: "ls" },
	});

	await harness.invoke("loop-guard", "inspect");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("recent tool calls (2): read -> bash"),
		),
	);

	await harness.emit("agent_settled");
	await harness.invoke("loop-guard", "inspect");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("LoopGuard on | idle"),
		),
	);
});

test("the status command reports an idle guard when no run is active", async () => {
	const harness = await boot();
	await harness.emit("agent_settled");
	await harness.invoke("loop-guard", "status");
	assert.ok(
		harness.notifications.some(
			(entry) => entry.message === "LoopGuard on | idle",
		),
	);
});

test("the status command reports the active run", async () => {
	const harness = await boot();
	await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts" },
	});
	await harness.invoke("loop-guard", "");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.startsWith("LoopGuard on | turns 0/12 | tool 1/3"),
		),
	);
});
