/**
 * Pure loop-detection state machine. No pi runtime, so it is directly testable.
 *
 * Signals: consecutive tool calls (A A A), repeating tool cycles (ABAB, ABCABC),
 * consecutive tool errors, consecutive assistant responses.
 */

export type DetectionKind =
	| "tool-repeat"
	| "tool-cycle"
	| "tool-frequency"
	| "error-repeat"
	| "assistant-repeat";

export interface Detection {
	kind: DetectionKind;
	/** Repeats, or full cycles for `tool-cycle`. */
	count: number;
	/** Tool name for tool-related detections. */
	toolName?: string;
	/** Cycle length for `tool-cycle` (2 = ABAB). */
	cycleLength?: number;
	/** Display pattern such as `read -> bash`. */
	pattern?: string;
	/** Normalized key for `error-repeat`. */
	errorKey?: string;
	/** Effective window size for `tool-frequency`. */
	windowSize?: number;
}

export interface ToolCallRecord {
	toolName: string;
	signature: string;
}

export interface DetectorOptions {
	repeatToolThreshold: number;
	repeatErrorThreshold: number;
	repeatAssistantThreshold: number;
	cycleRepeats: number;
	maxCycleLength: number;
	ignoreTools?: readonly string[];
	toolThresholdOverrides?: Record<string, number>;
	repeatFrequencyThreshold?: number;
	frequencyWindowSize?: number;
}

export interface DetectorSnapshot {
	consecutiveToolCalls: number;
	consecutiveErrors: number;
	consecutiveAssistantMessages: number;
	toolHistoryLength: number;
	recentTools: readonly string[];
}

export class LoopDetector {
	private readonly options: DetectorOptions;
	private toolHistory: ToolCallRecord[] = [];
	private lastToolSignature: string | undefined;
	private consecutiveToolCalls = 0;
	private lastErrorKey: string | undefined;
	private consecutiveErrors = 0;
	private lastAssistantText: string | undefined;
	private consecutiveAssistantMessages = 0;

	constructor(options: DetectorOptions) {
		this.options = options;
	}

	/** Record a tool call and return a detection when a loop is recognised. */
	recordToolCall(record: ToolCallRecord): Detection | undefined {
		if (this.options.ignoreTools?.includes(record.toolName)) {
			return undefined;
		}

		this.pushHistory(record);

		if (record.signature === this.lastToolSignature) {
			this.consecutiveToolCalls += 1;
		} else {
			this.lastToolSignature = record.signature;
			this.consecutiveToolCalls = 1;
		}

		const threshold =
			this.options.toolThresholdOverrides?.[record.toolName] ??
			this.options.repeatToolThreshold;

		if (this.consecutiveToolCalls >= threshold) {
			return {
				kind: "tool-repeat",
				count: this.consecutiveToolCalls,
				toolName: record.toolName,
			};
		}
		const cycle = this.detectCycle();
		if (cycle) return cycle;
		return this.detectFrequency(record);
	}

	/** Record a failed tool execution. */
	recordToolError(key: string): Detection | undefined {
		if (key === this.lastErrorKey) {
			this.consecutiveErrors += 1;
		} else {
			this.lastErrorKey = key;
			this.consecutiveErrors = 1;
		}
		if (this.consecutiveErrors >= this.options.repeatErrorThreshold) {
			return {
				kind: "error-repeat",
				count: this.consecutiveErrors,
				toolName: key.split(":", 1)[0],
				errorKey: key,
			};
		}
		return undefined;
	}

	/** Record a successful tool execution, which breaks an error streak. */
	recordToolSuccess(): void {
		this.lastErrorKey = undefined;
		this.consecutiveErrors = 0;
	}

	/** Record a finalized assistant message. */
	recordAssistantText(text: string): Detection | undefined {
		if (text === this.lastAssistantText) {
			this.consecutiveAssistantMessages += 1;
		} else {
			this.lastAssistantText = text;
			this.consecutiveAssistantMessages = 1;
		}
		if (
			this.consecutiveAssistantMessages >= this.options.repeatAssistantThreshold
		) {
			return {
				kind: "assistant-repeat",
				count: this.consecutiveAssistantMessages,
			};
		}
		return undefined;
	}

	reset(): void {
		this.toolHistory = [];
		this.lastToolSignature = undefined;
		this.consecutiveToolCalls = 0;
		this.lastErrorKey = undefined;
		this.consecutiveErrors = 0;
		this.lastAssistantText = undefined;
		this.consecutiveAssistantMessages = 0;
	}

	snapshot(): DetectorSnapshot {
		return {
			consecutiveToolCalls: this.consecutiveToolCalls,
			consecutiveErrors: this.consecutiveErrors,
			consecutiveAssistantMessages: this.consecutiveAssistantMessages,
			toolHistoryLength: this.toolHistory.length,
			recentTools: this.toolHistory.map((entry) => entry.toolName),
		};
	}

	private pushHistory(record: ToolCallRecord): void {
		this.toolHistory.push(record);
		const maxThreshold = Math.max(
			this.options.repeatToolThreshold,
			...Object.values(this.options.toolThresholdOverrides ?? {}),
		);
		const maxWindow = Math.max(
			maxThreshold,
			this.options.maxCycleLength * this.options.cycleRepeats,
			this.options.frequencyWindowSize ?? 0,
		);
		if (this.toolHistory.length > maxWindow) {
			this.toolHistory.splice(0, this.toolHistory.length - maxWindow);
		}
	}

	/**
	 * Match `cycleRepeats` full repetitions of a cycle of length 2..maxCycleLength
	 * at the tail of the history. Length 1 is `repeatToolThreshold`.
	 */
	private detectCycle(): Detection | undefined {
		const history = this.toolHistory;
		const { cycleRepeats, maxCycleLength } = this.options;

		for (let length = 2; length <= maxCycleLength; length += 1) {
			const span = length * cycleRepeats;
			if (history.length < span) continue;
			const tail = history.slice(history.length - span);
			const pattern = tail.slice(0, length);
			let matches = true;
			for (let index = 0; index < span; index += 1) {
				if (tail[index]?.signature !== pattern[index % length]?.signature) {
					matches = false;
					break;
				}
			}
			if (matches) {
				return {
					kind: "tool-cycle",
					count: cycleRepeats,
					cycleLength: length,
					toolName: pattern[0]?.toolName,
					pattern: pattern.map((entry) => entry.toolName).join(" -> "),
				};
			}
		}
		return undefined;
	}

	/**
	 * Match tool repetitions within the configured sliding window.
	 */
	private detectFrequency(record: ToolCallRecord): Detection | undefined {
		const freqThreshold = this.options.repeatFrequencyThreshold ?? 0;
		const winSize = this.options.frequencyWindowSize ?? 0;
		if (freqThreshold <= 0 || winSize <= 0) return undefined;

		const window = this.toolHistory.slice(-winSize);
		let matchCount = 0;
		for (const entry of window) {
			if (entry.signature === record.signature) {
				matchCount += 1;
			}
		}
		if (matchCount >= freqThreshold) {
			return {
				kind: "tool-frequency",
				count: matchCount,
				toolName: record.toolName,
				windowSize: window.length,
			};
		}
		return undefined;
	}
}
