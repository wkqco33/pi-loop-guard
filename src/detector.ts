/**
 * Pure loop-detection state machine.
 *
 * Signals, in increasing subtlety:
 *   1. consecutive identical tool calls            A A A
 *   2. repeating tool cycles                       A B A B A B / A B C A B C ...
 *   3. consecutive identical tool errors
 *   4. consecutive identical assistant responses
 *
 * The detector never touches the pi runtime, which keeps it trivially testable.
 */

export type DetectionKind =
	| "tool-repeat"
	| "tool-cycle"
	| "error-repeat"
	| "assistant-repeat";

export interface Detection {
	kind: DetectionKind;
	/** Number of consecutive repeats (tool-repeat/error-repeat/assistant-repeat) or full cycles. */
	count: number;
	/** Tool name for tool-related detections. */
	toolName?: string;
	/** Cycle length for `tool-cycle` (2 = ABAB). */
	cycleLength?: number;
	/** Human-readable cycle pattern such as `read -> bash`. */
	pattern?: string;
	/** Normalized error key for `error-repeat`. */
	errorKey?: string;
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
}

export interface DetectorSnapshot {
	consecutiveToolCalls: number;
	consecutiveErrors: number;
	consecutiveAssistantMessages: number;
	toolHistoryLength: number;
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
		this.pushHistory(record);

		if (record.signature === this.lastToolSignature) {
			this.consecutiveToolCalls += 1;
		} else {
			this.lastToolSignature = record.signature;
			this.consecutiveToolCalls = 1;
		}

		if (this.consecutiveToolCalls >= this.options.repeatToolThreshold) {
			return {
				kind: "tool-repeat",
				count: this.consecutiveToolCalls,
				toolName: record.toolName,
			};
		}
		return this.detectCycle();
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
		if (this.consecutiveAssistantMessages >= this.options.repeatAssistantThreshold) {
			return { kind: "assistant-repeat", count: this.consecutiveAssistantMessages };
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
		};
	}

	private pushHistory(record: ToolCallRecord): void {
		this.toolHistory.push(record);
		const maxWindow = Math.max(
			this.options.repeatToolThreshold,
			this.options.maxCycleLength * this.options.cycleRepeats,
		);
		if (this.toolHistory.length > maxWindow) {
			this.toolHistory.splice(0, this.toolHistory.length - maxWindow);
		}
	}

	/**
	 * Look for `N` full repetitions of a cycle of length 2..maxCycleLength at the
	 * tail of the tool history. Consecutive repeats (length 1) are handled by
	 * `repeatToolThreshold` so they can use a tighter bound.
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
}
