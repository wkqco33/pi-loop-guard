/**
 * LoopGuard configuration model.
 *
 * Precedence (lowest to highest):
 *   built-in defaults < config file < environment variables < runtime command
 */

export type Mode = "on" | "off" | "observe";
export type Locale = "en" | "ko";

export interface LoopGuardConfig {
	/** Runtime behaviour: `on` blocks, `observe` only notifies, `off` disables. */
	mode: Mode;
	/** Language for user-facing notifications. */
	locale: Locale;
	/** Soft threshold: warn once the agent run exceeds this many turns. */
	maxTurns: number;
	/** Soft threshold: warn every N ms while an agent run is in flight. */
	turnTimeoutMs: number;
	/** Consecutive identical tool calls (A A A) before a hard stop. */
	repeatToolThreshold: number;
	/** Consecutive identical tool errors before a hard stop. */
	repeatErrorThreshold: number;
	/** Consecutive identical assistant responses before a hard stop. */
	repeatAssistantThreshold: number;
	/** Full repetitions of an alternating/cyclic tool pattern (AB AB AB) before a hard stop. */
	cycleRepeats: number;
	/** Longest repeating cycle length to look for (2 = ABAB, 3 = ABCABC). */
	maxCycleLength: number;
}

export const DEFAULT_CONFIG: LoopGuardConfig = {
	mode: "on",
	locale: "en",
	maxTurns: 12,
	turnTimeoutMs: 180_000,
	repeatToolThreshold: 3,
	repeatErrorThreshold: 3,
	repeatAssistantThreshold: 3,
	cycleRepeats: 3,
	maxCycleLength: 3,
};

export const ENV_KEYS = {
	mode: "PI_LOOP_GUARD_MODE",
	locale: "PI_LOOP_GUARD_LOCALE",
	maxTurns: "PI_LOOP_GUARD_MAX_TURNS",
	turnTimeoutMs: "PI_LOOP_GUARD_TURN_TIMEOUT_MS",
	repeatToolThreshold: "PI_LOOP_GUARD_REPEAT_TOOL",
	repeatErrorThreshold: "PI_LOOP_GUARD_REPEAT_ERROR",
	repeatAssistantThreshold: "PI_LOOP_GUARD_REPEAT_ASSISTANT",
	cycleRepeats: "PI_LOOP_GUARD_CYCLE_REPEATS",
	maxCycleLength: "PI_LOOP_GUARD_MAX_CYCLE_LENGTH",
} as const;
