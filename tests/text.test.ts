/**
 * Unit tests for text and signature helpers.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	errorText,
	normalizeErrorKey,
	normalizeText,
	normalizeToolInput,
	stableJson,
	summarizeErrorKey,
	textFromContent,
	toolSignature,
} from "../src/text.ts";

test("stableJson serializes primitives like JSON", () => {
	assert.equal(stableJson(1), "1");
	assert.equal(stableJson("x"), '"x"');
	assert.equal(stableJson(true), "true");
	assert.equal(stableJson(null), "null");
	assert.equal(stableJson(undefined), "null");
});

test("stableJson sorts object keys so key order cannot hide a repeat", () => {
	assert.equal(stableJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
	assert.equal(stableJson({ a: 2, b: 1 }), stableJson({ b: 1, a: 2 }));
});

test("stableJson handles nesting and arrays", () => {
	assert.equal(stableJson([1, 2, 3]), "[1,2,3]");
	assert.equal(
		stableJson({ list: [1, { z: 1, y: 2 }] }),
		'{"list":[1,{"y":2,"z":1}]}',
	);
});

test("stableJson emits a marker instead of overflowing on deep nesting", () => {
	let nested: unknown = { leaf: 1 };
	for (let depth = 0; depth < 5_000; depth += 1) nested = { n: nested };
	assert.doesNotThrow(() => stableJson(nested));
	assert.ok(stableJson(nested).includes('"[deep]"'));
});

test("stableJson does not overflow on circular structures", () => {
	const circular: Record<string, unknown> = {};
	circular.self = circular;
	assert.doesNotThrow(() => stableJson(circular));
});

test("toolSignature includes the tool name and never throws", () => {
	assert.equal(toolSignature("read", { path: "a.ts" }), 'read:{"path":"a.ts"}');
	assert.doesNotThrow(() => toolSignature("bash", 1n));
	assert.equal(toolSignature("bash", 1n), "bash:[unserializable]");
});

test("toolSignature masks volatile argument fields and dynamic tokens", () => {
	assert.deepEqual(normalizeToolInput({ offset: 10, path: "a.ts" }), {
		offset: "#",
		path: "a.ts",
	});
	assert.equal(
		toolSignature("read", { path: "a.ts", offset: 10, limit: 50 }),
		toolSignature("read", { path: "a.ts", offset: 90, limit: 200 }),
	);
	assert.notEqual(
		toolSignature("read", { path: "a.ts" }),
		toolSignature("read", { path: "b.ts" }),
	);
	assert.equal(
		toolSignature("bash", { command: "cat /tmp/run-1/log.txt" }),
		toolSignature("bash", { command: "cat /tmp/run-2/log.txt" }),
	);
	assert.equal(
		toolSignature("bash", {
			command:
				"run 123e4567-e89b-12d3-a456-426614174000 at 2026-09-12T11:00:00Z",
		}),
		toolSignature("bash", {
			command:
				"run 987fcdeb-51a2-43f7-9876-ba0987654321 at 2026-09-12T12:30:45Z",
		}),
	);
	assert.deepEqual(normalizeToolInput([{ index: 1 }, [2]]), [
		{ index: "#" },
		[2],
	]);
});

test("textFromContent reads strings, string arrays and text parts", () => {
	assert.equal(textFromContent("hello"), "hello");
	assert.equal(textFromContent(["a", "b"]), "a b");
	assert.equal(textFromContent([{ text: "x" }, { text: "y" }]), "x y");
	assert.equal(textFromContent([{ type: "image" }]), "");
	assert.equal(textFromContent(42), "");
	assert.equal(textFromContent(undefined), "");
});

test("normalizeText collapses whitespace, trims and caps length", () => {
	assert.equal(normalizeText("  a \n\t b  "), "a b");
	assert.equal(normalizeText("x".repeat(5_000)).length, 4_000);
});

test("normalizeErrorKey collapses digits and lowercases", () => {
	assert.equal(
		normalizeErrorKey("bash", "Error at line 12"),
		"bash:error at line #",
	);
	assert.equal(
		normalizeErrorKey("bash", "Error at line 47"),
		normalizeErrorKey("bash", "Error at line 12"),
	);
	assert.ok(normalizeErrorKey("bash", "y".repeat(1_000)).length <= 306);
});

test("normalizeErrorKey masks UUIDs, timestamps, and hex addresses", () => {
	const err1 =
		"Task 123e4567-e89b-12d3-a456-426614174000 at 2026-09-12T11:00:00Z failed (ptr 0x7fff5fbff)";
	const err2 =
		"Task 987fcdeb-51a2-43f7-9876-ba0987654321 at 2026-09-12T12:30:45Z failed (ptr 0x1234abcd)";
	assert.equal(
		normalizeErrorKey("bash", err1),
		normalizeErrorKey("bash", err2),
	);
	assert.ok(normalizeErrorKey("bash", err1).includes("#uuid#"));
	assert.ok(normalizeErrorKey("bash", err1).includes("#time#"));
	assert.ok(normalizeErrorKey("bash", err1).includes("#hex#"));
});

test("summarizeErrorKey strips the tool prefix and truncates", () => {
	assert.equal(summarizeErrorKey("bash:boom"), "boom");
	assert.equal(summarizeErrorKey("bash:"), "");
	assert.equal(summarizeErrorKey("plain"), "plain");
	const long = `bash:${"x".repeat(200)}`;
	const summary = summarizeErrorKey(long);
	assert.equal(summary.length, 80);
	assert.ok(summary.endsWith("…"));
});

test("errorText prefers content, then details", () => {
	assert.equal(errorText({ content: "boom" }), "boom");
	assert.equal(errorText({ details: "det" }), "det");
	assert.equal(errorText({ details: { code: 1 } }), '{"code":1}');
	assert.equal(errorText({}), "");
	assert.equal(errorText(undefined), "");
	assert.equal(errorText({ content: [{ text: "part" }] }), "part");
});
