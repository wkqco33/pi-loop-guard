/**
 * Text helpers shared by the detector and the extension entry point.
 * Pure functions only — safe to unit test without a pi runtime.
 */

/** Deterministic JSON serialization so key order cannot hide a repeated call. */
export function stableJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	const record = value as Record<string, unknown>;
	return `{${Object.keys(record)
		.sort()
		.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
		.join(",")}}`;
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
 * Build a stable key for an error so near-identical failures (differing only in
 * line numbers, counters or paths) group together.
 */
export function normalizeErrorKey(toolName: string, text: string): string {
	const normalized = normalizeText(text)
		.replace(/\d+/g, "#")
		.toLowerCase()
		.slice(0, 300);
	return `${toolName}:${normalized}`;
}

/** Best-effort error text extraction from a `tool_execution_end` result. */
export function errorText(result: unknown): string {
	const payload = result as { content?: unknown; details?: unknown } | undefined;
	const fromContent = normalizeText(textFromContent(payload?.content));
	if (fromContent) return fromContent;
	if (typeof payload?.details === "string") return normalizeText(payload.details);
	if (payload?.details && typeof payload.details === "object") {
		return normalizeText(stableJson(payload.details)).slice(0, 400);
	}
	return "";
}
