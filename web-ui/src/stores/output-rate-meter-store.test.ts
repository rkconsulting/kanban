import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocalStorageKey } from "@/storage/local-storage-store";
import {
	clearOutputRateMeterStore,
	DEFAULT_OUTPUT_RATE_METER_ENABLED,
	readOutputRateMeterEnabled,
	setOutputRateMeterEnabled,
	subscribeOutputRateMeterEnabled,
} from "@/stores/output-rate-meter-store";

describe("output rate meter store", () => {
	beforeEach(() => {
		localStorage.removeItem(LocalStorageKey.OutputRateMeterEnabled);
		clearOutputRateMeterStore();
	});

	afterEach(() => {
		localStorage.removeItem(LocalStorageKey.OutputRateMeterEnabled);
		clearOutputRateMeterStore();
	});

	it("is off by default, so the readout is opt-in", () => {
		expect(DEFAULT_OUTPUT_RATE_METER_ENABLED).toBe(false);
		expect(readOutputRateMeterEnabled()).toBe(false);
	});

	it("persists the switch and tells every listener at once", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeOutputRateMeterEnabled(listener);

		setOutputRateMeterEnabled(true);

		// One shared snapshot: a Settings switch has to reach the already-mounted composer, which is
		// exactly what per-component `useLocalStorage` state failed to do.
		expect(localStorage.getItem(LocalStorageKey.OutputRateMeterEnabled)).toBe("true");
		expect(readOutputRateMeterEnabled()).toBe(true);
		expect(listener).toHaveBeenCalledTimes(1);

		setOutputRateMeterEnabled(true);
		expect(listener).toHaveBeenCalledTimes(1);

		setOutputRateMeterEnabled(false);
		expect(listener).toHaveBeenCalledTimes(2);

		unsubscribe();
		setOutputRateMeterEnabled(true);
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("follows another tab's write through the storage event", () => {
		const listener = vi.fn();
		subscribeOutputRateMeterEnabled(listener);

		localStorage.setItem(LocalStorageKey.OutputRateMeterEnabled, "true");
		window.dispatchEvent(new StorageEvent("storage", { key: LocalStorageKey.OutputRateMeterEnabled }));

		expect(readOutputRateMeterEnabled()).toBe(true);
		expect(listener).toHaveBeenCalled();
	});

	it("ignores unrelated storage keys", () => {
		const listener = vi.fn();
		subscribeOutputRateMeterEnabled(listener);
		// Warm the snapshot, so a later read cannot be satisfied by a fresh look at storage.
		expect(readOutputRateMeterEnabled()).toBe(false);

		localStorage.setItem(LocalStorageKey.OutputRateMeterEnabled, "true");
		window.dispatchEvent(new StorageEvent("storage", { key: LocalStorageKey.Theme }));

		expect(readOutputRateMeterEnabled()).toBe(false);
		expect(listener).not.toHaveBeenCalled();
	});
});
