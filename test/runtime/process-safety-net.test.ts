import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installProcessSafetyNet } from "../../src/core/process-safety-net";
import { resetRuntimeWarningSink, setRuntimeWarningSink } from "../../src/core/runtime-logger";

describe("installProcessSafetyNet", () => {
	let warnings: string[];
	let dispose: (() => void) | null;

	beforeEach(() => {
		warnings = [];
		dispose = null;
		setRuntimeWarningSink((message) => warnings.push(message));
	});

	afterEach(() => {
		dispose?.();
		resetRuntimeWarningSink();
	});

	it("logs a stray rejection and keeps the process alive", () => {
		const onFatal = vi.fn();
		dispose = installProcessSafetyNet({ onFatal });

		process.emit("unhandledRejection", new Error("boom"), Promise.resolve());

		expect(onFatal).not.toHaveBeenCalled();
		expect(warnings.join("\n")).toContain("boom");
	});

	it("escalates to onFatal only when the same error keeps repeating", () => {
		const onFatal = vi.fn();
		let clock = 0;
		dispose = installProcessSafetyNet({ onFatal, maxRepeats: 3, windowMs: 10_000, now: () => clock });

		// Distinct fresh errors inside the window: logged, never fatal.
		process.emit("uncaughtException", new Error("once"));
		process.emit("uncaughtException", new Error("twice"));
		expect(onFatal).not.toHaveBeenCalled();

		// The same signature three times trips the crash-loop guard.
		const same = () => new Error("repeat");
		process.emit("uncaughtException", same());
		process.emit("uncaughtException", same());
		expect(onFatal).not.toHaveBeenCalled();
		process.emit("uncaughtException", same());
		expect(onFatal).toHaveBeenCalledTimes(1);

		// Time advancing past the window resets the counter.
		clock += 20_000;
		process.emit("uncaughtException", same());
		expect(onFatal).toHaveBeenCalledTimes(1);
	});
});
