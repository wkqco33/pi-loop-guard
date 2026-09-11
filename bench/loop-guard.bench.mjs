/**
 * Micro-benchmarks for the hot paths that run on every tool call and message.
 *
 * Run: npm run bench
 *
 * Not published (excluded by the `files` whitelist in package.json).
 */

import { digestSignature } from "../src/digest.ts";
import { LoopDetector } from "../src/detector.ts";
import { normalizeText, stableJson, textFromContent } from "../src/text.ts";

function bench(label, fn, iterations = 1000) {
	fn();
	const started = process.hrtime.bigint();
	for (let index = 0; index < iterations; index += 1) fn();
	const ms = Number(process.hrtime.bigint() - started) / 1e6;
	console.log(
		`${label.padEnd(44)} ${(ms / iterations).toFixed(4).padStart(9)} ms/op`,
	);
}

const small = { path: "src/app.ts" };
const medium = {
	path: "src/app.ts",
	oldText: "x".repeat(2_000),
	newText: "y".repeat(2_000),
};
const large = { path: "big.log", content: "z".repeat(1_000_000) };
const deep = {
	a: { b: { c: { d: { e: [1, 2, 3, { f: "g" }] } } } },
	list: Array.from({ length: 500 }, (_, index) => ({ index, s: `v${index}` })),
};

console.log("--- signature building (runs on every tool_call) ---");
bench("stableJson small", () => stableJson(small), 100_000);
bench("stableJson medium (4 KB)", () => stableJson(medium), 20_000);
bench("stableJson deep (500 items)", () => stableJson(deep), 5_000);
bench("stableJson large (1 MB)", () => stableJson(large), 200);
bench("digestSignature small", () => digestSignature("read:{}"), 100_000);
bench(
	"digestSignature large (1 MB)",
	() => digestSignature(stableJson(large)),
	200,
);

console.log("\n--- detector history memory (9 distinct 1 MB tool inputs) ---");
function retainedBytes(buildSignature) {
	const detector = new LoopDetector({
		repeatToolThreshold: 3,
		repeatErrorThreshold: 3,
		repeatAssistantThreshold: 3,
		cycleRepeats: 3,
		maxCycleLength: 3,
	});
	const signatures = [];
	for (let index = 0; index < 9; index += 1) {
		// Distinct payloads, as separate model turns would produce.
		signatures.push(buildSignature(`payload-${index}-`.repeat(80_000)));
	}
	globalThis.gc?.();
	const before = process.memoryUsage().heapUsed;
	for (const signature of signatures) {
		detector.recordToolCall({ toolName: "write", signature });
	}
	globalThis.gc?.();
	return process.memoryUsage().heapUsed - before;
}

const rawRetained = retainedBytes((payload) => `write:${payload}`);
const digestRetained = retainedBytes((payload) =>
	digestSignature(`write:${payload}`),
);
console.log(
	`raw signatures retained                 ${(rawRetained / 1024 / 1024).toFixed(2).padStart(9)} MB`,
);
console.log(
	`digested signatures retained            ${(digestRetained / 1024 / 1024).toFixed(2).padStart(9)} MB`,
);

console.log("\n--- assistant message normalization ---");
const parts = Array.from({ length: 50 }, () => ({ text: "w".repeat(2_000) }));
bench("textFromContent 100 KB parts", () => textFromContent(parts), 5_000);
bench("normalizeText(100 KB)", () => normalizeText("w".repeat(100_000)), 5_000);
bench(
	"normalizeText(textFromContent(100 KB))",
	() => normalizeText(textFromContent(parts)),
	5_000,
);
