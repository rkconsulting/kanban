import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { toLoggableValue } from "./cline-log-serializer.js";
import { type ClineSdkBasicLogger as BasicLogger, resolveClineSdkDataDir } from "./sdk-runtime-boundary.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
	debug: 10,
	info: 20,
	warn: 30,
	error: 40,
};

const DEFAULT_LOG_NAME = "kanban";
const DEFAULT_LOG_PATH = join(resolveClineSdkDataDir(), "logs", `${DEFAULT_LOG_NAME}.log`);

function normalizeLogLevel(value: string | undefined): LogLevel {
	const normalized = value?.trim().toLowerCase();
	if (normalized === "debug" || normalized === "info" || normalized === "warn" || normalized === "error") {
		return normalized;
	}
	return "info";
}

/**
 * `@clinebot/llms` reports its `streamText` failures through `logger.log`, tagging them with
 * `severity`. A `severity: "error"` line filed as `info` reads as harmless chatter, which is
 * exactly how a stream failure gets skimmed past.
 */
export function resolveSeverityLevel(severity: string | undefined): LogLevel {
	if (severity === "error") {
		return "error";
	}
	if (severity === "warn" || severity === "warning") {
		return "warn";
	}
	return "info";
}

/**
 * True when the process is a test runner. Tests mount the session runtime with a fake SDK
 * host and then call its logger by hand with canned provider failures, so writing them to
 * the default path would drop fabricated "Model not found" / context-window errors into the
 * log of the Kanban instance the developer is running — indistinguishable from a real turn.
 */
function isTestRun(): boolean {
	const vitest = process.env.VITEST?.trim().toLowerCase();
	if (vitest !== undefined && vitest !== "" && vitest !== "0" && vitest !== "false") {
		return true;
	}
	return process.env.NODE_ENV === "test";
}

/**
 * Where a log line goes. An explicit `CLINE_LOG_PATH` always wins (a test that wants a log
 * asks for one), and a test run with no explicit path gets `null` so it cannot touch the
 * runtime's own file.
 */
export function resolveLogDestination(input: {
	configuredPath?: string | undefined;
	isTestRun: boolean;
}): string | null {
	const configured = input.configuredPath?.trim();
	if (configured && configured.length > 0) {
		return configured;
	}
	return input.isTestRun ? null : DEFAULT_LOG_PATH;
}

function currentLogDestination(): string | null {
	return resolveLogDestination({ configuredPath: process.env.CLINE_LOG_PATH, isTestRun: isTestRun() });
}

function isLoggingEnabled(): boolean {
	const configured = process.env.CLINE_LOG_ENABLED?.trim().toLowerCase();
	if (configured === undefined) {
		return false;
	}
	return configured === "1" || configured === "true" || configured === "yes" || configured === "on";
}

function writeLogLine(level: LogLevel, message: string, metadata?: Record<string, unknown>): void {
	if (!isLoggingEnabled()) {
		return;
	}
	const line = JSON.stringify({
		ts: new Date().toISOString(),
		level,
		message,
		...(metadata ? { metadata: toLoggableValue(metadata) } : {}),
	});
	const destination = currentLogDestination();
	if (!destination) {
		return;
	}
	try {
		mkdirSync(dirname(destination), { recursive: true });
		appendFileSync(destination, `${line}\n`, "utf8");
	} catch {
		// Best-effort logging only.
	}
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function logToConsole(_level: LogLevel, _message: string, _metadata?: Record<string, unknown>): void {
	// Console logging intentionally disabled; re-enable by routing to console.debug/info/warn/error.
}

export interface KanbanClineLoggerOptions {
	/**
	 * Observes the error value the SDK reports through its logger. The SDK
	 * collapses provider HTTP bodies into a one-line message before it emits an
	 * `error` agent event, so this is the only point where the raw payload (an
	 * AI SDK `APICallError` with `responseBody` / `data` / `cause`) is still
	 * reachable.
	 */
	onError?: (error: unknown) => void;
}

export function createKanbanClineLogger(
	bindings?: Record<string, unknown>,
	options: KanbanClineLoggerOptions = {},
): BasicLogger {
	const minLevel = normalizeLogLevel(process.env.CLINE_LOG_LEVEL);
	const shouldLog = (level: LogLevel) => LOG_LEVEL_PRIORITY[level] >= LOG_LEVEL_PRIORITY[minLevel];
	const emit = (level: LogLevel, message: string, metadata?: Record<string, unknown>) => {
		if (!shouldLog(level)) {
			return;
		}
		const mergedMetadata =
			bindings || metadata
				? {
						...(bindings ?? {}),
						...(metadata ?? {}),
					}
				: undefined;
		writeLogLine(level, message, mergedMetadata);
		logToConsole(level, message, mergedMetadata);
	};

	const reportError = (metadata?: Record<string, unknown>) => {
		const error = metadata?.error;
		if (!options.onError || error === undefined) {
			return;
		}
		// Observing an SDK error must never break the log call itself.
		try {
			options.onError(error);
		} catch {
			// Best-effort observation only.
		}
	};

	return {
		debug: (message: string, metadata?: Record<string, unknown>) => emit("debug", message, metadata),
		log: (message: string, metadata?: Record<string, unknown>) => {
			const severity = (metadata as { severity?: string } | undefined)?.severity;
			emit(resolveSeverityLevel(severity), message, metadata);
		},
		error: (message: string, metadata?: Record<string, unknown>) => {
			reportError(metadata);
			emit("error", message, metadata);
		},
	};
}
