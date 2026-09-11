/**
 * Unit tests for text and signature helpers.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	errorText,
	normalizeErrorKey,
	normalizeText,
	stableJson,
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

test("errorText prefers content, then details", () => {
	assert.equal(errorText({ content: "boom" }), "boom");
	assert.equal(errorText({ details: "det" }), "det");
	assert.equal(errorText({ details: { code: 1 } }), '{"code":1}');
	assert.equal(errorText({}), "");
	assert.equal(errorText(undefined), "");
	assert.equal(errorText({ content: [{ text: "part" }] }), "part");
});
