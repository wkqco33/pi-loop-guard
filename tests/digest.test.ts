/**
 * Unit tests for signature digests.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { digestSignature } from "../src/digest.ts";

test("short signatures are kept verbatim", () => {
	const short = "read:{}";
	assert.equal(digestSignature(short), short);
	assert.equal(digestSignature("x".repeat(256)).length, 256);
});

test("long signatures are replaced by a fixed-size digest", () => {
	const long = "x".repeat(257);
	const digest = digestSignature(long);
	assert.ok(digest.startsWith("sha256:"));
	assert.equal(digest.length, "sha256:".length + 64);
	assert.ok(digest.length < long.length);
});

test("digests are stable and distinguish different inputs", () => {
	const first = "y".repeat(1_000);
	const second = "z".repeat(1_000);
	assert.equal(digestSignature(first), digestSignature(first));
	assert.notEqual(digestSignature(first), digestSignature(second));
});
