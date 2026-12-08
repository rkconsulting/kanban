import { describe, expect, it } from "vitest";
import { type SteerReceipt, selectDroppedSteerReceipts } from "../../../src/cline-sdk/cline-steer-recovery";
import type { ClineSdkPendingPrompt } from "../../../src/cline-sdk/sdk-runtime-boundary";

function receipt(prompt: string): SteerReceipt {
	return { prompt, settled: Promise.resolve() };
}

function pending(prompt: string, delivery: ClineSdkPendingPrompt["delivery"] = "steer"): ClineSdkPendingPrompt {
	return {
		id: `pending_${prompt}`,
		prompt,
		delivery,
		attachmentCount: 0,
	};
}

describe("selectDroppedSteerReceipts", () => {
	it("reports a receipt the SDK no longer holds", () => {
		const dropped = selectDroppedSteerReceipts([receipt("One more thing")], []);

		expect(dropped.map((entry) => entry.prompt)).toEqual(["One more thing"]);
	});

	it("keeps a receipt the SDK still has queued", () => {
		const dropped = selectDroppedSteerReceipts([receipt("One more thing")], [pending("One more thing")]);

		expect(dropped).toEqual([]);
	});

	it("ignores queued prompts that are not steer deliveries", () => {
		const dropped = selectDroppedSteerReceipts([receipt("One more thing")], [pending("One more thing", "queue")]);

		expect(dropped.map((entry) => entry.prompt)).toEqual(["One more thing"]);
	});

	it("matches one pending entry per receipt so identical replies are not collapsed", () => {
		const dropped = selectDroppedSteerReceipts([receipt("Carry on"), receipt("Carry on")], [pending("Carry on")]);

		expect(dropped).toHaveLength(1);
		expect(dropped[0]?.prompt).toBe("Carry on");
	});

	it("reports nothing when there is nothing to verify", () => {
		expect(selectDroppedSteerReceipts([], [pending("Something else")])).toEqual([]);
	});
});
