// Process-level safety net.
//
// A stray rejection or an exception thrown out of a background timer (e.g. a lock
// library firing `onCompromised`) must not kill the running runtime and lose the board
// and live chat. These handlers log the problem and keep the process alive. Because an
// "uncaught exception, keep going" policy is only safe while the failure stays isolated,
// a crash loop is the exception: the same error repeating many times within a short
// window escalates to `onFatal` (a graceful shutdown) instead of spinning forever.
import { reportRuntimeWarning } from "./runtime-logger";

const DEFAULT_MAX_REPEATS = 5;
const DEFAULT_WINDOW_MS = 10_000;

export interface ProcessSafetyNetOptions {
	/** Called when one error repeats past the threshold. The caller decides how to stop. */
	onFatal: (error: unknown) => void;
	/** Identical errors allowed within `windowMs` before escalating. Default 5. */
	maxRepeats?: number;
	/** Rolling window for the crash-loop guard. Default 10s. */
	windowMs?: number;
	/**
	 * Errors this runtime produces on purpose (an aborted provider stream, say). They are reported
	 * once and never counted by the crash-loop guard: pausing and resuming a turn repeatedly must
	 * not read as a crash loop and shut the runtime down.
	 */
	isExpectedError?: (error: unknown) => boolean;
	/** Injectable clock for tests. */
	now?: () => number;
}

function describe(error: unknown): string {
	if (error instanceof Error) {
		return error.stack ?? error.message;
	}
	return String(error);
}

function signatureOf(error: unknown): string {
	if (error instanceof Error) {
		return `${error.name}:${error.message}`;
	}
	return String(error);
}

/**
 * Install the safety-net handlers. Returns a disposer that removes them.
 */
export function installProcessSafetyNet(options: ProcessSafetyNetOptions): () => void {
	const maxRepeats = options.maxRepeats ?? DEFAULT_MAX_REPEATS;
	const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
	const now = options.now ?? Date.now;
	const onFatal = options.onFatal;
	const isExpectedError = options.isExpectedError ?? (() => false);
	const seen = new Map<string, { count: number; firstAt: number }>();
	const reportedExpected = new Set<string>();

	const handle = (kind: "uncaughtException" | "unhandledRejection", error: unknown): void => {
		if (isExpectedError(error)) {
			// Reported once so a real problem hiding behind a known artifact is not invisible, but
			// never counted: an expected rejection repeating is the normal case, not a crash loop.
			const expectedSignature = signatureOf(error);
			if (!reportedExpected.has(expectedSignature)) {
				reportedExpected.add(expectedSignature);
				reportRuntimeWarning(`ignored expected ${kind}: ${error instanceof Error ? error.message : String(error)}`);
			}
			return;
		}
		reportRuntimeWarning(`unhandled ${kind}: ${describe(error)}`);

		const signature = signatureOf(error);
		const timestamp = now();
		const entry = seen.get(signature);
		if (!entry || timestamp - entry.firstAt > windowMs) {
			seen.set(signature, { count: 1, firstAt: timestamp });
			return;
		}
		entry.count += 1;
		if (entry.count >= maxRepeats) {
			reportRuntimeWarning(`the same ${kind} repeated ${entry.count}x; shutting down instead of looping`);
			onFatal(error);
		}
	};

	const onUncaught = (error: unknown): void => handle("uncaughtException", error);
	const onRejection = (reason: unknown): void => handle("unhandledRejection", reason);

	process.on("uncaughtException", onUncaught);
	process.on("unhandledRejection", onRejection);

	return () => {
		process.off("uncaughtException", onUncaught);
		process.off("unhandledRejection", onRejection);
	};
}
