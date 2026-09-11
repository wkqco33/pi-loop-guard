/**
 * Configuration resolution: defaults -> config file -> environment -> runtime.
 *
 * Node built-in imports (`node:fs`, `node:os`, `node:path`) are typed through
 * `@types/node`, which is declared in `tsconfig.json` via `"types": ["node"]`.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, ENV_KEYS, type Locale, type LoopGuardConfig, type Mode } from "./types.ts";

const MODES: readonly Mode[] = ["on", "off", "observe"];
const LOCALES: readonly Locale[] = ["en", "ko"];

const NUMERIC_KEYS = [
	"maxTurns",
	"turnTimeoutMs",
	"repeatToolThreshold",
	"repeatErrorThreshold",
	"repeatAssistantThreshold",
	"cycleRepeats",
	"maxCycleLength",
] as const;

type NumericKey = (typeof NUMERIC_KEYS)[number];

function isMode(value: unknown): value is Mode {
	return typeof value === "string" && (MODES as readonly string[]).includes(value);
}

function isLocale(value: unknown): value is Locale {
	return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

function positiveInt(value: unknown): number | undefined {
	const parsed = typeof value === "string" ? Number(value) : value;
	if (typeof parsed !== "number" || !Number.isFinite(parsed) || parsed <= 0) return undefined;
	return Math.floor(parsed);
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
		const value = positiveInt(source[key]);
		if (value !== undefined) result[key] = value;
	}
	return result;
}

/** Candidate config file locations, lowest priority first. */
export function configFileCandidates(cwd: string, home: string = homedir()): string[] {
	return [join(home, ".pi", "loop-guard.json"), join(cwd, ".pi", "loop-guard.json")];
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
export function resolveConfig(options: ResolveConfigOptions = {}): LoopGuardConfig {
	const env = options.env ?? process.env;
	const cwd = options.cwd ?? process.cwd();
	const configFiles =
		options.configFiles ?? configFileCandidates(cwd, options.home ?? homedir());

	const config: LoopGuardConfig = { ...DEFAULT_CONFIG, ...readConfigFiles(configFiles) };

	const envMode = env[ENV_KEYS.mode];
	if (isMode(envMode)) config.mode = envMode;
	const envLocale = env[ENV_KEYS.locale];
	if (isLocale(envLocale)) config.locale = envLocale;

	for (const key of NUMERIC_KEYS) {
		const value = positiveInt(env[ENV_KEYS[key as NumericKey]]);
		if (value !== undefined) config[key] = value;
	}

	// A cycle needs at least two repeats to mean anything, and a cycle length of
	// at least two entries; clamp nonsense instead of silently mis-detecting.
	if (config.cycleRepeats < 2) config.cycleRepeats = 2;
	if (config.maxCycleLength < 2) config.maxCycleLength = 2;
	return config;
}
