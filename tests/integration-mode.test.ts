/**
 * Integration tests: modes, timers, observe dedupe and lifecycle.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { ENV_KEYS } from "../src/types.ts";
import { boot, errors, sleep, warnings } from "./harness.ts";

test("soft turn limit warns without aborting or blocking tool calls", async () => {
	const harness = await boot({ [ENV_KEYS.maxTurns]: "3" });
	await harness.emit("turn_start", { turnIndex: 0 });
	await harness.emit("turn_start", { turnIndex: 1 });
	await harness.emit("turn_start", { turnIndex: 2 });
	assert.equal(
		warnings(harness).length,
		0,
		"no warning before crossing the limit",
	);

	await harness.emit("turn_start", { turnIndex: 3 });
	assert.equal(harness.abortCount(), 0);
	assert.ok(
		warnings(harness).some((entry) => entry.message.includes("exceeds")),
	);
	assert.equal(errors(harness).length, 0);

	const blocked = await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts" },
	});
	assert.equal(
		blocked,
		undefined,
		"tool calls stay allowed past the soft limit",
	);
});

test("the turn warning re-fires after the re-warn interval", async () => {
	const harness = await boot({ [ENV_KEYS.maxTurns]: "3" });
	for (let turnIndex = 0; turnIndex <= 8; turnIndex += 1) {
		await harness.emit("turn_start", { turnIndex });
	}
	const turnWarnings = harness.notifications.filter((entry) =>
		entry.message.includes("exceeds the soft limit"),
	);
	assert.equal(turnWarnings.length, 2);
	assert.equal(harness.abortCount(), 0);
});

test("elapsed-time warnings repeat without aborting", async () => {
	const harness = await boot({ [ENV_KEYS.turnTimeoutMs]: "100" });
	await sleep(2600);
	assert.equal(harness.abortCount(), 0);
	assert.ok(
		warnings(harness).filter((entry) => entry.message.includes("elapsed"))
			.length >= 2,
		"elapsed warning repeats",
	);
	assert.equal(errors(harness).length, 0);
});

test("elapsed warnings resume when the mode is re-enabled during a run", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const harness = await boot({ [ENV_KEYS.turnTimeoutMs]: "1000" });
	await harness.invoke("loop-guard", "off");
	t.mock.timers.tick(1_000);
	assert.equal(warnings(harness).length, 0);

	await harness.invoke("loop-guard", "observe");
	t.mock.timers.tick(1_000);
	assert.equal(warnings(harness).length, 1);

	await harness.invoke("loop-guard", "on");
	t.mock.timers.tick(1_000);
	assert.equal(warnings(harness).length, 2);
});

test("time spent disabled is excluded from the elapsed warning", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const harness = await boot({ [ENV_KEYS.turnTimeoutMs]: "1000" });
	t.mock.timers.tick(1_000);
	assert.ok(warnings(harness).some((entry) => entry.message.includes("1s")));

	await harness.invoke("loop-guard", "off");
	t.mock.timers.tick(5_000);
	await harness.invoke("loop-guard", "observe");
	t.mock.timers.tick(1_000);

	const elapsed = warnings(harness).at(-1)?.message ?? "";
	assert.ok(elapsed.includes("2s"), `expected 2s elapsed, got: ${elapsed}`);
});

test("observe mode reports loops without blocking", async () => {
	const harness = await boot({ [ENV_KEYS.mode]: "observe" });
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = await harness.emit("tool_call", { toolName: "read", input });
	assert.equal(third, undefined);
	assert.equal(harness.abortCount(), 0);
	assert.ok(
		harness.notifications.some(
			(entry) =>
				entry.level === "info" && entry.message.includes("observe mode"),
		),
	);
});

test("observe mode notifies once per detection streak", async () => {
	const harness = await boot({ [ENV_KEYS.mode]: "observe" });
	const input = { path: "same.ts" };
	for (let index = 0; index < 6; index += 1) {
		await harness.emit("tool_call", { toolName: "read", input });
	}
	const observeNotices = harness.notifications.filter(
		(entry) => entry.level === "info" && entry.message.includes("observe mode"),
	);
	assert.equal(observeNotices.length, 1);
});

test("observe mode also reports repeated assistant responses", async () => {
	const harness = await boot({ [ENV_KEYS.mode]: "observe" });
	const message = { role: "assistant", content: "same" };
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	assert.equal(harness.abortCount(), 0);
	assert.ok(
		harness.notifications.some(
			(entry) =>
				entry.level === "info" && entry.message.includes("assistant response"),
		),
	);
});

test("the system prompt is injected unless the mode is off", async () => {
	const on = await boot();
	const injected = (await on.emit("before_agent_start", {
		systemPrompt: "BASE",
	})) as { systemPrompt?: string } | undefined;
	assert.ok(injected?.systemPrompt?.startsWith("BASE"));
	assert.ok(injected?.systemPrompt?.includes("[LoopGuard]"));

	const off = await boot({ [ENV_KEYS.mode]: "off" });
	assert.equal(
		await off.emit("before_agent_start", { systemPrompt: "BASE" }),
		undefined,
	);
});

test("a new agent run resets state and the status line is cleared on settle", async () => {
	const harness = await boot();
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	assert.equal(harness.abortCount(), 1);

	await harness.emit("agent_settled");
	assert.equal(harness.statuses.at(-1), undefined);

	await harness.emit("agent_start");
	const first = await harness.emit("tool_call", { toolName: "read", input });
	assert.equal(first, undefined, "a new run starts with fresh counters");
});

test("a failing ctx.abort does not break the hard stop", async () => {
	const harness = await boot();
	harness.setAbortThrows(true);
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = await harness.emit("tool_call", { toolName: "read", input });
	assert.deepEqual(third, {
		block: true,
		reason: "identical read call repeated 3 times",
		terminate: true,
	});
	assert.equal(harness.abortCount(), 1);
});

test("session shutdown clears the run state", async () => {
	const harness = await boot();
	await harness.emit("session_shutdown");
	const result = await harness.emit("tool_call", {
		toolName: "read",
		input: { path: "a.ts" },
	});
	assert.equal(result, undefined);
});
