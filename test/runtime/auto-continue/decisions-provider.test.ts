import { describe, expect, it } from "vitest";

import {
	DECISIONS_PROVIDER_PROFILES,
	defaultDecisionsModel,
	normalizeDecisionsModel,
} from "../../../src/auto-continue/decisions-provider";

describe("DECISIONS_PROVIDER_PROFILES", () => {
	it("points OpenRouter at its alpha decisions proxy", () => {
		expect(DECISIONS_PROVIDER_PROFILES.openrouter.endpoint).toBe("https://openrouter.ai/api/alpha/decisions");
		expect(DECISIONS_PROVIDER_PROFILES.openrouter.acceptsSessionId).toBe(true);
		expect(DECISIONS_PROVIDER_PROFILES.openrouter.attributionTitle).toBe("Kanban");
	});

	it("points TypeSafe at its System One API", () => {
		expect(DECISIONS_PROVIDER_PROFILES.typesafe.endpoint).toBe("https://api.typesafe.ai/v1/systemone");
		expect(DECISIONS_PROVIDER_PROFILES.typesafe.acceptsSessionId).toBe(false);
		expect(DECISIONS_PROVIDER_PROFILES.typesafe.attributionTitle).toBeNull();
	});

	it("names the environment fallback for each provider", () => {
		expect(DECISIONS_PROVIDER_PROFILES.openrouter.envVar).toBe("OPENROUTER_API_KEY");
		expect(DECISIONS_PROVIDER_PROFILES.typesafe.envVar).toBe("TYPESAFE_API_KEY");
	});
});

describe("normalizeDecisionsModel", () => {
	it("falls back to the provider default for an empty model", () => {
		expect(normalizeDecisionsModel("openrouter", "  ")).toBe(defaultDecisionsModel("openrouter"));
		expect(normalizeDecisionsModel("typesafe", "")).toBe(defaultDecisionsModel("typesafe"));
	});

	it("unwraps the OpenRouter namespace for the direct TypeSafe API", () => {
		expect(normalizeDecisionsModel("typesafe", "~typesafe/jev-latest")).toBe("jev-latest");
		expect(normalizeDecisionsModel("typesafe", "typesafe/jev-1.13")).toBe("jev-1.13");
	});

	it("keeps an already-bare TypeSafe model", () => {
		expect(normalizeDecisionsModel("typesafe", "jev-1.13")).toBe("jev-1.13");
	});

	it("adds the namespace a bare Jev name needs on OpenRouter", () => {
		expect(normalizeDecisionsModel("openrouter", "jev-latest")).toBe("~typesafe/jev-latest");
		expect(normalizeDecisionsModel("openrouter", "jev-1.13")).toBe("typesafe/jev-1.13");
	});

	it("keeps a fully qualified OpenRouter model untouched", () => {
		expect(normalizeDecisionsModel("openrouter", "typesafe/jev-1.13")).toBe("typesafe/jev-1.13");
	});
});
