import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AutoContinueSettingsView } from "@/runtime/auto-continue-query";
import {
	autoContinueSettingsKey,
	clearAutoContinueSettingsStore,
	getAutoContinueSettingsEntry,
	loadAutoContinueSettingsOnce,
	saveAutoContinueSettingsForProject,
	subscribeAutoContinueSettings,
} from "@/stores/auto-continue-settings-store";

const { fetchAutoContinueSettingsMock, saveAutoContinueSettingsMock } = vi.hoisted(() => ({
	fetchAutoContinueSettingsMock: vi.fn(),
	saveAutoContinueSettingsMock: vi.fn(),
}));

vi.mock("@/runtime/auto-continue-query", () => ({
	fetchAutoContinueSettings: fetchAutoContinueSettingsMock,
	saveAutoContinueSettings: saveAutoContinueSettingsMock,
}));

function createSettings(overrides: Partial<AutoContinueSettingsView> = {}): AutoContinueSettingsView {
	return {
		enabled: false,
		judgeConfirmationEnabled: true,
		provider: "openrouter",
		openRouterApiKeyConfigured: false,
		openRouterApiKeyShared: false,
		typeSafeApiKeyConfigured: false,
		model: "~typesafe/jev-latest",
		finishedThreshold: 0.7,
		nudgeBudget: 3,
		...overrides,
	};
}

describe("auto-continue settings store", () => {
	beforeEach(() => {
		clearAutoContinueSettingsStore();
		fetchAutoContinueSettingsMock.mockReset();
		saveAutoContinueSettingsMock.mockReset();
	});

	it("notifies every subscriber when one surface saves", async () => {
		const key = autoContinueSettingsKey("project-1");
		const first = vi.fn();
		const second = vi.fn();
		subscribeAutoContinueSettings(key, first);
		subscribeAutoContinueSettings(key, second);

		saveAutoContinueSettingsMock.mockResolvedValue(createSettings({ enabled: true }));
		await saveAutoContinueSettingsForProject("project-1", { enabled: true });

		expect(getAutoContinueSettingsEntry(key).settings?.enabled).toBe(true);
		expect(first).toHaveBeenCalled();
		expect(second).toHaveBeenCalled();
	});

	it("loads once and shares the snapshot", async () => {
		fetchAutoContinueSettingsMock.mockResolvedValue(createSettings());

		await Promise.all([loadAutoContinueSettingsOnce("project-1"), loadAutoContinueSettingsOnce("project-1")]);
		await loadAutoContinueSettingsOnce("project-1");

		expect(fetchAutoContinueSettingsMock).toHaveBeenCalledTimes(1);
		expect(getAutoContinueSettingsEntry(autoContinueSettingsKey("project-1")).settings).not.toBeNull();
	});

	it("keeps the feature off when loading fails", async () => {
		fetchAutoContinueSettingsMock.mockRejectedValue(new Error("offline"));

		await loadAutoContinueSettingsOnce("project-1");

		expect(getAutoContinueSettingsEntry(autoContinueSettingsKey("project-1")).settings).toBeNull();
	});
});
