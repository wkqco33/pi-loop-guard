/**
 * Shared fake pi host for integration tests.
 */

import { ENV_KEYS } from "../src/types.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

export interface FakeNotification {
	message: string;
	level: string;
}

export interface RegisteredCommand {
	description?: string;
	getArgumentCompletions?: (prefix: string) => unknown;
	handler: (args: string, ctx: unknown) => Promise<void>;
}

export interface Harness {
	emit: (name: string, event?: unknown) => Promise<unknown>;
	notifications: FakeNotification[];
	abortCount: () => number;
	statuses: (string | undefined)[];
	commands: Map<string, RegisteredCommand>;
	invoke: (name: string, args: string) => Promise<void>;
	/** Make `ctx.abort()` throw, to exercise the best-effort catch. */
	setAbortThrows: (value: boolean) => void;
	/** Change what `ctx.isProjectTrusted()` reports mid-session. */
	setTrusted: (value: boolean) => void;
	/** Present so the real factory can be called with the fake host. */
	pi: unknown;
}

export interface HarnessOptions {
	trusted?: boolean;
	cwd?: string;
}

export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

const { default: loopGuard } = await import("../extensions/loop-guard.ts");

export function applyEnv(overrides: Record<string, string> = {}): void {
	for (const key of Object.values(ENV_KEYS)) delete process.env[key];
	Object.assign(process.env, overrides);
}

export function makeHarness(options: HarnessOptions = {}): Harness {
	const handlers = new Map<string, Handler[]>();
	const notifications: FakeNotification[] = [];
	const statuses: (string | undefined)[] = [];
	const commands = new Map<string, RegisteredCommand>();
	let aborted = 0;
	let abortThrows = false;
	let trusted = options.trusted ?? true;

	const fakeCtx = {
		hasUI: true,
		cwd: options.cwd ?? process.cwd(),
		isProjectTrusted: () => trusted,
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
		setTrusted: (value: boolean) => {
			trusted = value;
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
export async function boot(
	overrides: Record<string, string> = {},
	options: HarnessOptions = {},
): Promise<Harness> {
	applyEnv(overrides);
	const harness = makeHarness(options);
	loopGuard(harness.pi as never);
	await harness.emit("agent_start");
	return harness;
}

export function warnings(harness: Harness): FakeNotification[] {
	return harness.notifications.filter((entry) => entry.level === "warning");
}

export function errors(harness: Harness): FakeNotification[] {
	return harness.notifications.filter((entry) => entry.level === "error");
}
