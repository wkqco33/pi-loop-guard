/**
 * Text and signature helpers. Pure functions; no pi runtime required.
 */

/**
 * Depth cap for `stableJson`. Beyond this a fixed marker is emitted, because
 * both our recursion and native `JSON.stringify` overflow the stack at roughly
 * 5k nesting levels.
 */
const MAX_JSON_DEPTH = 64;
const DEPTH_MARKER = '"[deep]"';

function stableJsonAt(value: unknown, depth: number): string {
	if (value === null || typeof value !== "object") {
		return JSON.stringify(value) ?? "null";
	}
	if (depth >= MAX_JSON_DEPTH) return DEPTH_MARKER;
	if (Array.isArray(value)) {
		return `[${value.map((entry) => stableJsonAt(entry, depth + 1)).join(",")}]`;
	}
	const record = value as Record<string, unknown>;
	return `{${Object.keys(record)
		.sort()
		.map(
			(key) => `${JSON.stringify(key)}:${stableJsonAt(record[key], depth + 1)}`,
		)
		.join(",")}}`;
}

/** Deterministic JSON with sorted keys, so key order cannot hide a repeated call. */
export function stableJson(value: unknown): string {
	return stableJsonAt(value, 0);
}

/** Comparison signature for a tool call. Never throws, whatever the input. */
export function toolSignature(toolName: string, input: unknown): string {
	try {
		return `${toolName}:${stableJson(input)}`;
	} catch {
		return `${toolName}:[unserializable]`;
	}
}

/** Extract plain text from a pi message/content payload. */
export function textFromContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (typeof part === "string") return part;
			if (part && typeof part === "object" && "text" in part) {
				return String((part as { text?: unknown }).text ?? "");
			}
			return "";
		})
		.join(" ");
}

/** Collapse whitespace and cap length so comparisons stay cheap and stable. */
export function normalizeText(value: string): string {
	return value.replace(/\s+/g, " ").trim().slice(0, 4000);
}

/**
 * Error key that groups near-identical failures: digits collapse, so
 * `error at line 12` and `error at line 47` share a key.
 */
export function normalizeErrorKey(toolName: string, text: string): string {
	const normalized = normalizeText(text)
		.replace(/\d+/g, "#")
		.toLowerCase()
		.slice(0, 300);
	return `${toolName}:${normalized}`;
}

/** Best-effort error text from a `tool_execution_end` result. */
export function errorText(result: unknown): string {
	const payload = result as
		| { content?: unknown; details?: unknown }
		| undefined;
	const fromContent = normalizeText(textFromContent(payload?.content));
	if (fromContent) return fromContent;
	if (typeof payload?.details === "string")
		return normalizeText(payload.details);
	if (payload?.details && typeof payload.details === "object") {
		return normalizeText(stableJson(payload.details)).slice(0, 400);
	}
	return "";
}
