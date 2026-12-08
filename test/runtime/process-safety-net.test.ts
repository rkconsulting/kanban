import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isExpectedBackgroundError } from "../../src/core/expected-background-errors";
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

	it("never escalates an expected error, however often it repeats", () => {
		const onFatal = vi.fn();
		let clock = 0;
		dispose = installProcessSafetyNet({
			onFatal,
			maxRepeats: 3,
			windowMs: 10_000,
			now: () => clock,
			isExpectedError: isExpectedBackgroundError,
		});

		// Pausing a turn aborts the provider stream, which rejects once per pause. Ten of those in
		// a row are normal use, not a crash loop.
		for (let index = 0; index < 10; index += 1) {
			clock += 100;
			process.emit("unhandledRejection", new Error("Run aborted"), Promise.resolve());
		}

		expect(onFatal).not.toHaveBeenCalled();
		// Reported once, so a real failure hiding behind the same wording is not invisible.
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("Run aborted");
	});

	it("still escalates a real error while expected ones repeat", () => {
		const onFatal = vi.fn();
		const clock = 0;
		dispose = installProcessSafetyNet({
			onFatal,
			maxRepeats: 3,
			windowMs: 10_000,
			now: () => clock,
			isExpectedError: isExpectedBackgroundError,
		});

		process.emit("unhandledRejection", new Error("Run aborted"), Promise.resolve());
		process.emit("uncaughtException", new Error("disk on fire"));
		process.emit("uncaughtException", new Error("disk on fire"));
		expect(onFatal).not.toHaveBeenCalled();
		process.emit("uncaughtException", new Error("disk on fire"));

		expect(onFatal).toHaveBeenCalledTimes(1);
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
