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

const UUID_REGEX =
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_DATE_REGEX =
	/\d{4}-\d{2}-\d{2}[t\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?/gi;
const HEX_ADDR_REGEX = /0x[0-9a-f]+/gi;
const DIGITS_REGEX = /\d+/g;
const TEMP_PATH_REGEX = /\/(?:private\/)?(?:var\/)?tmp\/[^\s"'`\\]+/g;

/** Argument keys whose values are expected to vary between otherwise identical calls. */
const VOLATILE_ARG_KEYS = new Set([
	"offset",
	"limit",
	"cursor",
	"page",
	"index",
	"timestamp",
	"time",
	"now",
	"nonce",
	"requestId",
	"sessionId",
]);

const VOLATILE_MARKER = "#";

function normalizeVolatileString(value: string): string {
	return value
		.replace(UUID_REGEX, "#uuid#")
		.replace(ISO_DATE_REGEX, "#time#")
		.replace(HEX_ADDR_REGEX, "#hex#")
		.replace(TEMP_PATH_REGEX, "/tmp/#");
}

function normalizeVolatileValue(value: unknown, depth: number): unknown {
	if (depth >= MAX_JSON_DEPTH) return "[deep]";
	if (typeof value === "string") return normalizeVolatileString(value);
	if (Array.isArray(value)) {
		return value.map((entry) => normalizeVolatileValue(entry, depth + 1));
	}
	if (value && typeof value === "object") {
		const record = value as Record<string, unknown>;
		const normalized: Record<string, unknown> = {};
		for (const key of Object.keys(record)) {
			normalized[key] = VOLATILE_ARG_KEYS.has(key)
				? VOLATILE_MARKER
				: normalizeVolatileValue(record[key], depth + 1);
		}
		return normalized;
	}
	return value;
}

/**
 * Mask volatile argument fields and dynamic tokens so a loop that changes only
 * offsets, counters, timestamps or temp paths still shares one signature.
 */
export function normalizeToolInput(input: unknown): unknown {
	return normalizeVolatileValue(input, 0);
}

/** Comparison signature for a tool call. Never throws, whatever the input. */
export function toolSignature(toolName: string, input: unknown): string {
	try {
		return `${toolName}:${stableJson(normalizeToolInput(input))}`;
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
 * Error key that groups near-identical failures: dynamic tokens like UUIDs,
 * timestamps, hex addresses, and digits collapse so transient differences
 * share a key.
 */
export function normalizeErrorKey(toolName: string, text: string): string {
	const normalized = normalizeText(text)
		.toLowerCase()
		.replace(UUID_REGEX, "#uuid#")
		.replace(ISO_DATE_REGEX, "#time#")
		.replace(HEX_ADDR_REGEX, "#hex#")
		.replace(DIGITS_REGEX, "#")
		.slice(0, 300);
	return `${toolName}:${normalized}`;
}

/** Short display summary of a normalized error key, tool prefix removed. */
export function summarizeErrorKey(key: string, maxLength = 80): string {
	const separator = key.indexOf(":");
	const body = (separator >= 0 ? key.slice(separator + 1) : key).trim();
	if (body.length <= maxLength) return body;
	return `${body.slice(0, maxLength - 1)}…`;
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
