/**
 * Configuration resolution: defaults -> config file -> environment -> runtime.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_CONFIG,
	ENV_KEYS,
	type Locale,
	type LoopGuardConfig,
	type Mode,
} from "./types.ts";

const MODES: readonly Mode[] = ["on", "off", "observe"];
const LOCALES: readonly Locale[] = ["en", "ko"];

const NUMERIC_LIMITS = {
	maxTurns: Number.MAX_SAFE_INTEGER,
	turnTimeoutMs: 2_147_483_647,
	repeatToolThreshold: Number.MAX_SAFE_INTEGER,
	repeatErrorThreshold: Number.MAX_SAFE_INTEGER,
	repeatAssistantThreshold: Number.MAX_SAFE_INTEGER,
	cycleRepeats: 64,
	maxCycleLength: 64,
	repeatFrequencyThreshold: Number.MAX_SAFE_INTEGER,
	frequencyWindowSize: 4_096,
} as const;

type NumericKey = keyof typeof NUMERIC_LIMITS;
const NUMERIC_KEYS = Object.keys(NUMERIC_LIMITS) as NumericKey[];

function isMode(value: unknown): value is Mode {
	return (
		typeof value === "string" && (MODES as readonly string[]).includes(value)
	);
}

function isLocale(value: unknown): value is Locale {
	return (
		typeof value === "string" && (LOCALES as readonly string[]).includes(value)
	);
}

function boundedInt(
	value: unknown,
	minimum = 1,
	maximum = Number.MAX_SAFE_INTEGER,
): number | undefined {
	if (typeof value === "string" && value.trim() === "") return undefined;
	const parsed = typeof value === "string" ? Number(value) : value;
	if (
		typeof parsed !== "number" ||
		!Number.isSafeInteger(parsed) ||
		parsed < minimum ||
		parsed > maximum
	)
		return undefined;
	return parsed;
}

function numericValue(key: NumericKey, value: unknown): number | undefined {
	const minimum =
		key === "turnTimeoutMs" || key === "repeatFrequencyThreshold" ? 0 : 1;
	return boundedInt(value, minimum, NUMERIC_LIMITS[key]);
}

/** Parse a JSON config file body. Invalid or unknown fields are ignored. */
export function parseConfigFile(raw: string): Partial<LoopGuardConfig> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return {};
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	const source = parsed as Record<string, unknown>;
	const result: Partial<LoopGuardConfig> = {};

	// `enabled: false` is accepted as a friendlier alias for `mode: "off"`.
	if (source.enabled === false) result.mode = "off";
	if (isMode(source.mode)) result.mode = source.mode;
	if (isLocale(source.locale)) result.locale = source.locale;

	for (const key of NUMERIC_KEYS) {
		const value = numericValue(key, source[key]);
		if (value !== undefined) result[key] = value;
	}

	if (Array.isArray(source.ignoreTools)) {
		result.ignoreTools = source.ignoreTools.filter(
			(tool): tool is string =>
				typeof tool === "string" && tool.trim().length > 0,
		);
	}

	if (
		source.toolThresholdOverrides &&
		typeof source.toolThresholdOverrides === "object" &&
		!Array.isArray(source.toolThresholdOverrides)
	) {
		const overrides: Record<string, number> = {};
		for (const [tool, threshold] of Object.entries(
			source.toolThresholdOverrides as Record<string, unknown>,
		)) {
			const value = boundedInt(threshold);
			if (value !== undefined) overrides[tool] = value;
		}
		result.toolThresholdOverrides = overrides;
	}

	return result;
}

/** Candidate config file locations, lowest priority first. */
export function configFileCandidates(
	cwd: string,
	home: string = homedir(),
): string[] {
	return [
		join(home, ".pi", "loop-guard.json"),
		join(cwd, ".pi", "loop-guard.json"),
	];
}

function readConfigFiles(paths: readonly string[]): Partial<LoopGuardConfig> {
	let merged: Partial<LoopGuardConfig> = {};
	for (const path of paths) {
		try {
			merged = { ...merged, ...parseConfigFile(readFileSync(path, "utf8")) };
		} catch {
			// Missing or unreadable file: keep whatever we already have.
		}
	}
	return merged;
}

export interface ResolveConfigOptions {
	env?: NodeJS.ProcessEnv;
	/** Explicit config file paths, lowest priority first. */
	configFiles?: readonly string[];
	/** Working directory used to discover `.pi/loop-guard.json` when configFiles is omitted. */
	cwd?: string;
	home?: string;
}

/** Resolve the effective configuration. Pure with respect to its inputs. */
export function resolveConfig(
	options: ResolveConfigOptions = {},
): LoopGuardConfig {
	const env = options.env ?? process.env;
	const cwd = options.cwd ?? process.cwd();
	const configFiles =
		options.configFiles ?? configFileCandidates(cwd, options.home ?? homedir());

	const config: LoopGuardConfig = {
		...DEFAULT_CONFIG,
		...readConfigFiles(configFiles),
	};

	const envMode = env[ENV_KEYS.mode];
	if (isMode(envMode)) config.mode = envMode;
	const envLocale = env[ENV_KEYS.locale];
	if (isLocale(envLocale)) config.locale = envLocale;

	for (const key of NUMERIC_KEYS) {
		const value = numericValue(key, env[ENV_KEYS[key]]);
		if (value !== undefined) config[key] = value;
	}

	const envIgnore = env[ENV_KEYS.ignoreTools];
	if (typeof envIgnore === "string") {
		config.ignoreTools = envIgnore
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry) => entry.length > 0);
	}

	const envOverrides = env[ENV_KEYS.toolThresholdOverrides];
	if (typeof envOverrides === "string") {
		const parsedOverrides: Record<string, number> = {};
		if (envOverrides.trim().startsWith("{")) {
			try {
				const parsed = JSON.parse(envOverrides);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					for (const [tool, threshold] of Object.entries(
						parsed as Record<string, unknown>,
					)) {
						const value = boundedInt(threshold);
						if (value !== undefined) parsedOverrides[tool] = value;
					}
				}
			} catch {
				// Malformed JSON is ignored
			}
		} else {
			for (const pair of envOverrides.split(",")) {
				const [tool, threshold] = pair.split("=").map((part) => part.trim());
				if (tool && threshold) {
					const value = boundedInt(threshold);
					if (value !== undefined) parsedOverrides[tool] = value;
				}
			}
		}
		config.toolThresholdOverrides = {
			...config.toolThresholdOverrides,
			...parsedOverrides,
		};
	}

	// Clamp nonsense so a cycle always needs at least two entries and two repeats.
	if (config.cycleRepeats < 2) config.cycleRepeats = 2;
	if (config.maxCycleLength < 2) config.maxCycleLength = 2;
	if (config.frequencyWindowSize < 2) config.frequencyWindowSize = 2;
	return config;
}
