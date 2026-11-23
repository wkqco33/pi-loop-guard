/**
 * Pi LoopGuard — detects and stops runaway agent loops.
 *
 * Detects: consecutive identical tool calls, repeating tool cycles (ABAB/ABCABC),
 * consecutive identical tool errors, and consecutive identical assistant responses.
 * Turn count and elapsed time are soft signals that only warn.
 */

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resolveConfig } from "../src/config.ts";
import { LoopDetector, type Detection } from "../src/detector.ts";
import { digestSignature } from "../src/digest.ts";
import { describeDetection, messages, type Messages } from "../src/messages.ts";
import {
	errorText,
	normalizeErrorKey,
	normalizeText,
	textFromContent,
	toolSignature,
} from "../src/text.ts";
import type { LoopGuardConfig, Mode } from "../src/types.ts";

/** Re-warn every N turns after the soft turn limit is crossed. */
const TURN_WARN_INTERVAL = 5;
/** Floor for the elapsed-time warning interval so a bad config cannot spam. */
const MIN_TIMER_INTERVAL_MS = 1000;

const MODE_OPTIONS: readonly Mode[] = ["on", "off", "observe"];

interface State {
	turnCount: number;
	startedAt: number;
	tripped: boolean;
	timer: ReturnType<typeof setTimeout> | undefined;
	lastTurnWarnAt: number | undefined;
}

function createState(): State {
	return {
		turnCount: 0,
		startedAt: Date.now(),
		tripped: false,
		timer: undefined,
		lastTurnWarnAt: undefined,
	};
}

export default function loopGuard(pi: ExtensionAPI): void {
	const config: LoopGuardConfig = resolveConfig();
	let detector = new LoopDetector(config);
	let state: State | undefined;

	const dictionary = (): Messages => messages(config.locale);

	const notify = (
		ctx: ExtensionContext,
		message: string,
		level: "info" | "warning" | "error" = "warning",
	): void => {
		if (ctx.hasUI) ctx.ui.notify(`LoopGuard: ${message}`, level);
	};

	const clearTimer = (): void => {
		if (state?.timer) clearTimeout(state.timer);
		if (state) state.timer = undefined;
	};

	const updateStatus = (ctx: ExtensionContext): void => {
		if (!ctx.hasUI || !state) return;
		const snapshot = detector.snapshot();
		ctx.ui.setStatus(
			"loop-guard",
			dictionary().statusLine(
				config,
				state.turnCount,
				snapshot.consecutiveToolCalls,
			),
		);
	};

	// Elapsed time is a soft signal: warn periodically, never abort.
	const armTimer = (ctx: ExtensionContext): void => {
		if (
			!state ||
			state.tripped ||
			config.mode === "off" ||
			config.turnTimeoutMs <= 0
		)
			return;
		const interval = Math.max(config.turnTimeoutMs, MIN_TIMER_INTERVAL_MS);
		state.timer = setTimeout(() => {
			if (!state || state.tripped || config.mode === "off") return;
			const elapsedSec = Math.round((Date.now() - state.startedAt) / 1000);
			notify(ctx, dictionary().elapsedWarning(elapsedSec, interval), "warning");
			armTimer(ctx);
		}, interval);
		state.timer.unref?.();
	};

	/** Hard stop: mark tripped, clear the timer, notify, and abort the run. */
	const trip = (ctx: ExtensionContext, reason: string): void => {
		if (!state || state.tripped) return;
		state.tripped = true;
		clearTimer();
		notify(ctx, dictionary().stopped(reason), "error");
		if (config.mode === "on") {
			try {
				ctx.abort();
			} catch {
				// Aborting is best-effort; the block/terminate result still applies.
			}
		}
	};

	/**
	 * Shared handling for non-tool-call detections. Returns true when the run was
	 * hard-stopped. In observe mode the detection is reported but never acted on.
	 */
	const handleDetection = (
		ctx: ExtensionContext,
		detection: Detection,
	): boolean => {
		const reason = describeDetection(dictionary(), detection);
		if (config.mode === "observe") {
			notify(ctx, `${reason} ${dictionary().observeSuffix}`, "info");
			return false;
		}
		trip(ctx, reason);
		return true;
	};

	pi.on("before_agent_start", async (event) => {
		if (config.mode === "off") return;
		return {
			systemPrompt: `${event.systemPrompt}\n\n${dictionary().systemPrompt}`,
		};
	});

	pi.on("agent_start", async (_event, ctx) => {
		clearTimer();
		detector.reset();
		state = createState();
		updateStatus(ctx);
		armTimer(ctx);
	});

	pi.on("turn_start", async (event, ctx) => {
		if (!state || state.tripped || config.mode === "off") return;
		state.turnCount = event.turnIndex + 1;
		updateStatus(ctx);
		// Long runs can still be productive: warn, do not stop.
		if (state.turnCount > config.maxTurns) {
			if (
				state.lastTurnWarnAt === undefined ||
				state.turnCount - state.lastTurnWarnAt >= TURN_WARN_INTERVAL
			) {
				state.lastTurnWarnAt = state.turnCount;
				notify(
					ctx,
					dictionary().turnExceeded(config.maxTurns, state.turnCount),
					"warning",
				);
			}
		}
	});

	pi.on("tool_call", async (event, ctx) => {
		if (!state || state.tripped || config.mode === "off") return;
		if (config.ignoreTools.includes(event.toolName)) return;
		// Keep a fixed-size digest because the signature embeds the full arguments.
		const signature = digestSignature(
			toolSignature(event.toolName, event.input),
		);
		const detection = detector.recordToolCall({
			toolName: event.toolName,
			signature,
		});
		updateStatus(ctx);
		if (!detection) return;

		const reason = describeDetection(dictionary(), detection);
		if (config.mode === "observe") {
			notify(ctx, `${reason} ${dictionary().observeSuffix}`, "info");
			return;
		}
		trip(ctx, reason);
		return { block: true, reason, terminate: true };
	});

	pi.on("tool_execution_end", async (event, ctx) => {
		if (!state || state.tripped || config.mode === "off") return;
		if (config.ignoreTools.includes(event.toolName)) return;
		if (!event.isError) {
			detector.recordToolSuccess();
			return;
		}
		const message = errorText(event.result);
		if (!message) return;
		const detection = detector.recordToolError(
			normalizeErrorKey(event.toolName, message),
		);
		if (!detection) return;
		handleDetection(ctx, detection);
	});

	pi.on("message_end", async (event, ctx) => {
		if (!state || state.tripped || config.mode === "off") return;
		if (event.message.role !== "assistant") return;
		const text = normalizeText(textFromContent(event.message.content));
		if (!text) return;
		const detection = detector.recordAssistantText(text);
		if (!detection) return;
		handleDetection(ctx, detection);
	});

	pi.on("agent_settled", async (_event, ctx) => {
		clearTimer();
		if (ctx.hasUI) ctx.ui.setStatus("loop-guard", undefined);
		state = undefined;
	});

	pi.on("session_shutdown", async () => {
		clearTimer();
		detector.reset();
		state = undefined;
	});

	pi.registerCommand("loop-guard", {
		description: "LoopGuard status, or on/off/observe/reset",
		getArgumentCompletions: (prefix: string) => {
			const options = [...MODE_OPTIONS, "reset", "status", "inspect"];
			const filtered = options
				.filter((option) => option.startsWith(prefix))
				.map((option) => ({ value: option, label: option }));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			const command = args.trim().toLowerCase();

			if ((MODE_OPTIONS as readonly string[]).includes(command)) {
				const previous = config.mode;
				config.mode = command as Mode;
				if (config.mode === "off") clearTimer();
				else if (previous === "off") armTimer(ctx);
				notify(ctx, dictionary().modeChanged(config.mode), "info");
				if (state) updateStatus(ctx);
				return;
			}

			if (command === "reset") {
				detector = new LoopDetector(config);
				clearTimer();
				if (state) {
					state.tripped = false;
					state.turnCount = 0;
					state.startedAt = Date.now();
					state.lastTurnWarnAt = undefined;
					updateStatus(ctx);
					armTimer(ctx);
				}
				notify(ctx, dictionary().resetDone, "info");
				return;
			}

			if (command === "" || command === "status") {
				if (!ctx.hasUI) return;
				if (!state) {
					ctx.ui.notify(dictionary().statusIdle(config.mode), "info");
					return;
				}
				const snapshot = detector.snapshot();
				ctx.ui.notify(
					`${dictionary().statusLine(config, state.turnCount, snapshot.consecutiveToolCalls)} | ` +
						`${Date.now() - state.startedAt}ms | errors ${snapshot.consecutiveErrors}`,
					"info",
				);
				return;
			}

			if (command === "inspect") {
				if (!ctx.hasUI) return;
				if (!state) {
					ctx.ui.notify(dictionary().statusIdle(config.mode), "info");
					return;
				}
				const snapshot = detector.snapshot();
				if (snapshot.recentTools.length === 0) {
					ctx.ui.notify(dictionary().inspectEmpty, "info");
				} else {
					ctx.ui.notify(
						dictionary().inspectHistory(snapshot.recentTools),
						"info",
					);
				}
				return;
			}

			notify(
				ctx,
				`${dictionary().unknownCommand(command)} — ${dictionary().help}`,
				"warning",
			);
		},
	});
}
