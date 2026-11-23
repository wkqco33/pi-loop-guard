/**
 * Integration tests: drive the real extension entry point through a fake pi host.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { ENV_KEYS } from "../src/types.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

interface FakeNotification {
	message: string;
	level: string;
}

interface RegisteredCommand {
	description?: string;
	getArgumentCompletions?: (prefix: string) => unknown;
	handler: (args: string, ctx: unknown) => Promise<void>;
}

interface Harness {
	emit: (name: string, event?: unknown) => Promise<unknown>;
	notifications: FakeNotification[];
	abortCount: () => number;
	statuses: (string | undefined)[];
	commands: Map<string, RegisteredCommand>;
	invoke: (name: string, args: string) => Promise<void>;
	/** Make `ctx.abort()` throw, to exercise the best-effort catch. */
	setAbortThrows: (value: boolean) => void;
	/** Present so the real factory can be called with the fake host. */
	pi: unknown;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

const { default: loopGuard } = await import("../extensions/loop-guard.ts");

function applyEnv(overrides: Record<string, string> = {}): void {
	for (const key of Object.values(ENV_KEYS)) delete process.env[key];
	Object.assign(process.env, overrides);
}

function makeHarness(): Harness {
	const handlers = new Map<string, Handler[]>();
	const notifications: FakeNotification[] = [];
	const statuses: (string | undefined)[] = [];
	const commands = new Map<string, RegisteredCommand>();
	let aborted = 0;
	let abortThrows = false;

	const fakeCtx = {
		hasUI: true,
		abort: () => {
			aborted += 1;
			if (abortThrows) throw new Error("abort failed");
		},
		ui: {
			notify: (message: string, level: string) => {
				notifications.push({ message, level });
			},
			setStatus: (_key: string, text: string | undefined) => {
				statuses.push(text);
			},
		},
	};

	const fakePi = {
		on: (name: string, handler: Handler) => {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
		},
		registerCommand: (name: string, command: RegisteredCommand) => {
			commands.set(name, command);
		},
	};

	const emit = async (name: string, event: unknown = {}): Promise<unknown> => {
		let result: unknown;
		for (const handler of handlers.get(name) ?? []) {
			result = await handler(event, fakeCtx);
			if (result) break;
		}
		return result;
	};

	return {
		emit,
		notifications,
		abortCount: () => aborted,
		statuses,
		commands,
		setAbortThrows: (value: boolean) => {
			abortThrows = value;
		},
		pi: fakePi,
		invoke: async (name: string, args: string) => {
			const command = commands.get(name);
			if (!command) throw new Error(`command ${name} is not registered`);
			await command.handler(args, fakeCtx);
		},
	};
}

/** Re-read config from the current env, register the extension, and start a run. */
async function boot(overrides: Record<string, string> = {}): Promise<Harness> {
	applyEnv(overrides);
	const harness = makeHarness();
	loopGuard(harness.pi as never);
	await harness.emit("agent_start");
	return harness;
}

function warnings(harness: Harness): FakeNotification[] {
	return harness.notifications.filter((entry) => entry.level === "warning");
}

function errors(harness: Harness): FakeNotification[] {
	return harness.notifications.filter((entry) => entry.level === "error");
}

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

test("a successful execution resets the error streak", async () => {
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

test("repeated identical assistant responses stop the run", async () => {
	const harness = await boot();
	const message = { role: "assistant", content: "the same answer" };
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	await harness.emit("message_end", { message });
	assert.equal(harness.abortCount(), 1);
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

test("the command reports an unknown option", async () => {
	const harness = await boot();
	await harness.invoke("loop-guard", "nope");
	assert.ok(
		harness.notifications.some((entry) =>
			entry.message.includes("unknown option"),
		),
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

test("ignoreTools bypasses tool call blocking in integration", async () => {
	const harness = await boot({ [ENV_KEYS.ignoreTools]: "sleep" });
	const input = { ms: 1000 };
	for (let i = 0; i < 5; i += 1) {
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
