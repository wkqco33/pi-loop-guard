/**
 * Configuration model. Precedence: defaults < config file < env < runtime command.
 */

export type Mode = "on" | "off" | "observe";
export type Locale = "en" | "ko";

export interface LoopGuardConfig {
	/** `on` blocks, `observe` only notifies, `off` disables. */
	mode: Mode;
	/** Notification language. */
	locale: Locale;
	/** Soft threshold: warn past this many turns in a run. */
	maxTurns: number;
	/** Soft threshold: warn every N ms while a run is in flight. 0 disables. */
	turnTimeoutMs: number;
	/** Consecutive identical tool calls (A A A) before a hard stop. */
	repeatToolThreshold: number;
	/** Consecutive identical tool errors before a hard stop. */
	repeatErrorThreshold: number;
	/** Consecutive identical assistant responses before a hard stop. */
	repeatAssistantThreshold: number;
	/** Full repetitions of a cycle (AB AB AB) before a hard stop. */
	cycleRepeats: number;
	/** Longest cycle length to look for (2 = ABAB, 3 = ABCABC). */
	maxCycleLength: number;
	/** Tools that bypass repeat and cycle detection. */
	ignoreTools: readonly string[];
	/** Custom repeat thresholds per tool name. */
	toolThresholdOverrides: Record<string, number>;
	/** Repetitions of an identical tool call in the frequency window. 0 disables. */
	repeatFrequencyThreshold: number;
	/** Sliding window size for tool frequency detection. */
	frequencyWindowSize: number;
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
	ignoreTools: [],
	toolThresholdOverrides: {},
	repeatFrequencyThreshold: 4,
	frequencyWindowSize: 10,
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
	ignoreTools: "PI_LOOP_GUARD_IGNORE_TOOLS",
	toolThresholdOverrides: "PI_LOOP_GUARD_TOOL_OVERRIDES",
	repeatFrequencyThreshold: "PI_LOOP_GUARD_REPEAT_FREQUENCY",
	frequencyWindowSize: "PI_LOOP_GUARD_FREQUENCY_WINDOW",
} as const;
