/**
 * Unit tests for configuration resolution.
 */

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	configFileCandidates,
	parseConfigFile,
	resolveConfig,
} from "../src/config.ts";
import { DEFAULT_CONFIG, ENV_KEYS } from "../src/types.ts";

function emptyEnv(): NodeJS.ProcessEnv {
	return {};
}

function tempConfigDir(files: Record<string, unknown>): string {
	const dir = mkdtempSync(join(tmpdir(), "loop-guard-"));
	mkdirSync(join(dir, ".pi"), { recursive: true });
	for (const [name, body] of Object.entries(files)) {
		writeFileSync(join(dir, ".pi", name), JSON.stringify(body), "utf8");
	}
	return dir;
}

test("defaults are used when nothing is configured", () => {
	assert.deepEqual(
		resolveConfig({ env: emptyEnv(), configFiles: [] }),
		DEFAULT_CONFIG,
	);
});

test("environment variables override defaults", () => {
	const config = resolveConfig({
		env: {
			[ENV_KEYS.mode]: "observe",
			[ENV_KEYS.locale]: "ko",
			[ENV_KEYS.maxTurns]: "7",
			[ENV_KEYS.repeatToolThreshold]: "2",
			[ENV_KEYS.cycleRepeats]: "4",
		},
		configFiles: [],
	});
	assert.equal(config.mode, "observe");
	assert.equal(config.locale, "ko");
	assert.equal(config.maxTurns, 7);
	assert.equal(config.repeatToolThreshold, 2);
	assert.equal(config.cycleRepeats, 4);
});

test("invalid environment values fall back to defaults", () => {
	const config = resolveConfig({
		env: {
			[ENV_KEYS.mode]: "bogus",
			[ENV_KEYS.locale]: "fr",
			[ENV_KEYS.maxTurns]: "-3",
			[ENV_KEYS.repeatToolThreshold]: "abc",
		},
		configFiles: [],
	});
	assert.equal(config.mode, DEFAULT_CONFIG.mode);
	assert.equal(config.locale, DEFAULT_CONFIG.locale);
	assert.equal(config.maxTurns, DEFAULT_CONFIG.maxTurns);
	assert.equal(config.repeatToolThreshold, DEFAULT_CONFIG.repeatToolThreshold);
});

test("integer bounds reject fractional thresholds and oversized history and timers", () => {
	const config = resolveConfig({
		env: {
			[ENV_KEYS.repeatToolThreshold]: "0.9",
			[ENV_KEYS.maxCycleLength]: "10000000",
			[ENV_KEYS.cycleRepeats]: "10000000",
			[ENV_KEYS.frequencyWindowSize]: "10000000",
			[ENV_KEYS.turnTimeoutMs]: "2147483648",
		},
		configFiles: [],
	});
	assert.deepEqual(config, DEFAULT_CONFIG);

	const fromFile = parseConfigFile(
		'{"repeatAssistantThreshold": 2.5, "maxTurns": 9007199254740992, "toolThresholdOverrides": {"read": 0.5}}',
	);
	assert.deepEqual(fromFile, { toolThresholdOverrides: {} });
});

test("explicit zero disables the timer and frequency detection", () => {
	const config = resolveConfig({
		env: {
			[ENV_KEYS.turnTimeoutMs]: "  ",
			[ENV_KEYS.repeatFrequencyThreshold]: "0",
		},
		configFiles: [],
	});
	assert.equal(config.turnTimeoutMs, DEFAULT_CONFIG.turnTimeoutMs);
	assert.equal(config.repeatFrequencyThreshold, 0);
	assert.equal(parseConfigFile('{"turnTimeoutMs": 0}').turnTimeoutMs, 0);
});

test("config file values are applied and env wins over the file", () => {
	const dir = tempConfigDir({
		"loop-guard.json": {
			mode: "observe",
			maxTurns: 30,
			repeatToolThreshold: 5,
		},
	});
	const files = configFileCandidates(dir, join(dir, "home"), true);
	const fromFile = resolveConfig({ env: emptyEnv(), configFiles: files });
	assert.equal(fromFile.mode, "observe");
	assert.equal(fromFile.maxTurns, 30);
	assert.equal(fromFile.repeatToolThreshold, 5);

	const overridden = resolveConfig({
		env: { [ENV_KEYS.maxTurns]: "9" },
		configFiles: files,
	});
	assert.equal(overridden.maxTurns, 9);
	assert.equal(overridden.mode, "observe");
});

test("project config overrides global config", () => {
	const dir = tempConfigDir({ "loop-guard.json": { maxTurns: 5 } });
	const home = join(dir, "home");
	mkdirSync(join(home, ".pi"), { recursive: true });
	writeFileSync(
		join(home, ".pi", "loop-guard.json"),
		JSON.stringify({ maxTurns: 50 }),
		"utf8",
	);
	const config = resolveConfig({
		env: emptyEnv(),
		configFiles: configFileCandidates(dir, home, true),
	});
	assert.equal(config.maxTurns, 5);
});

test("project config is ignored unless the project is trusted", () => {
	const dir = tempConfigDir({
		"loop-guard.json": { mode: "off", maxTurns: 50 },
	});
	const home = join(dir, "home");
	const untrusted = resolveConfig({
		env: emptyEnv(),
		cwd: dir,
		home,
	});
	assert.equal(untrusted.mode, DEFAULT_CONFIG.mode);
	assert.equal(untrusted.maxTurns, DEFAULT_CONFIG.maxTurns);
	assert.deepEqual(configFileCandidates(dir, home), [
		join(home, ".pi", "loop-guard.json"),
	]);

	const trusted = resolveConfig({
		env: emptyEnv(),
		cwd: dir,
		home,
		projectTrusted: true,
	});
	assert.equal(trusted.mode, "off");
	assert.equal(trusted.maxTurns, 50);
});

test("enabled:false is an alias for mode off", () => {
	assert.equal(parseConfigFile('{"enabled": false}').mode, "off");
	assert.equal(parseConfigFile('{"enabled": true}').mode, undefined);
});

test("malformed config files are ignored", () => {
	assert.deepEqual(parseConfigFile("{ not json"), {});
	assert.deepEqual(parseConfigFile("[]"), {});
	assert.deepEqual(parseConfigFile("null"), {});
	assert.deepEqual(parseConfigFile('{"maxTurns": "many"}'), {});
});

test("cycle settings below the minimum fall back to defaults", () => {
	const config = resolveConfig({
		env: {
			[ENV_KEYS.cycleRepeats]: "1",
			[ENV_KEYS.maxCycleLength]: "1",
			[ENV_KEYS.frequencyWindowSize]: "1",
		},
		configFiles: [],
	});
	assert.equal(config.cycleRepeats, DEFAULT_CONFIG.cycleRepeats);
	assert.equal(config.maxCycleLength, DEFAULT_CONFIG.maxCycleLength);
	assert.equal(config.frequencyWindowSize, DEFAULT_CONFIG.frequencyWindowSize);
});

test("tool threshold overrides below 2 are rejected", () => {
	assert.deepEqual(parseConfigFile('{"toolThresholdOverrides": {"bash": 1}}'), {
		toolThresholdOverrides: {},
	});
	const fromEnv = resolveConfig({
		env: { [ENV_KEYS.toolThresholdOverrides]: "bash=1,read=2" },
		configFiles: [],
	});
	assert.deepEqual(fromEnv.toolThresholdOverrides, { read: 2 });
});

test("a frequency threshold above the window is clamped with a warning", () => {
	const warnings: string[] = [];
	const config = resolveConfig({
		env: {
			[ENV_KEYS.repeatFrequencyThreshold]: "20",
			[ENV_KEYS.frequencyWindowSize]: "5",
		},
		configFiles: [],
		warnings,
	});
	assert.equal(config.repeatFrequencyThreshold, 5);
	assert.equal(config.frequencyWindowSize, 5);
	assert.deepEqual(warnings, ["frequency-threshold-clamped"]);

	const noWarning: string[] = [];
	resolveConfig({
		env: {
			[ENV_KEYS.repeatFrequencyThreshold]: "4",
			[ENV_KEYS.frequencyWindowSize]: "10",
		},
		configFiles: [],
		warnings: noWarning,
	});
	assert.deepEqual(noWarning, []);
});

test("ignoreTools and toolThresholdOverrides can be parsed from file and env", () => {
	const fromFile = parseConfigFile(
		JSON.stringify({
			ignoreTools: ["sleep", "wait", 123],
			toolThresholdOverrides: { bash: 2, read: "5", bogus: -1 },
		}),
	);
	assert.deepEqual(fromFile.ignoreTools, ["sleep", "wait"]);
	assert.deepEqual(fromFile.toolThresholdOverrides, { bash: 2, read: 5 });

	const fromEnv = resolveConfig({
		env: {
			[ENV_KEYS.ignoreTools]: " sleep, wait , ",
			[ENV_KEYS.toolThresholdOverrides]: "bash=2, read=4",
		},
		configFiles: [],
	});
	assert.deepEqual(fromEnv.ignoreTools, ["sleep", "wait"]);
	assert.deepEqual(fromEnv.toolThresholdOverrides, { bash: 2, read: 4 });

	const fromEnvJson = resolveConfig({
		env: {
			[ENV_KEYS.toolThresholdOverrides]: '{"bash": 1, "invalid": -2}',
		},
		configFiles: [],
	});
	assert.deepEqual(fromEnvJson.toolThresholdOverrides, {});
});
