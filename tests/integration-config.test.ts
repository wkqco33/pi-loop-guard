/**
 * Integration tests: configuration sources and project trust gating.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ENV_KEYS } from "../src/types.ts";
import { boot, warnings } from "./harness.ts";

function projectDir(config: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "loop-guard-integration-"));
	mkdirSync(join(dir, ".pi"), { recursive: true });
	writeFileSync(
		join(dir, ".pi", "loop-guard.json"),
		JSON.stringify(config),
		"utf8",
	);
	return dir;
}

test("an untrusted project config cannot disable the guard", async () => {
	const cwd = projectDir({ mode: "off", repeatToolThreshold: 99 });
	const harness = await boot({}, { cwd, trusted: false });
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = (await harness.emit("tool_call", {
		toolName: "read",
		input,
	})) as { block?: boolean } | undefined;
	assert.equal(third?.block, true);
	assert.equal(harness.abortCount(), 1);

	const injected = (await harness.emit("before_agent_start", {
		systemPrompt: "BASE",
	})) as { systemPrompt?: string } | undefined;
	assert.ok(injected?.systemPrompt?.includes("[LoopGuard]"));
});

test("a trusted project config is applied", async () => {
	const cwd = projectDir({ mode: "observe" });
	const harness = await boot({}, { cwd, trusted: true });
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	await harness.emit("tool_call", { toolName: "read", input });
	const third = await harness.emit("tool_call", {
		toolName: "read",
		input,
	});
	assert.equal(third, undefined);
	assert.equal(harness.abortCount(), 0);
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("observe mode"),
		),
	);
});

test("a trusted project threshold override is applied", async () => {
	const cwd = projectDir({ repeatToolThreshold: 2 });
	const harness = await boot({}, { cwd, trusted: true });
	const input = { path: "same.ts" };
	await harness.emit("tool_call", { toolName: "read", input });
	const second = (await harness.emit("tool_call", {
		toolName: "read",
		input,
	})) as { block?: boolean } | undefined;
	assert.equal(second?.block, true);
});

test("a frequency threshold above the window is clamped with a warning", async () => {
	const harness = await boot({
		[ENV_KEYS.repeatFrequencyThreshold]: "20",
		[ENV_KEYS.frequencyWindowSize]: "5",
	});
	assert.ok(
		warnings(harness).some((entry) =>
			entry.message.includes("frequencyWindowSize"),
		),
	);
});
