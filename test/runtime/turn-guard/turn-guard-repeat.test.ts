import { describe, expect, it } from "vitest";

import {
	createToolCallSignature,
	detectRepeatedToolCall,
	LOOP_SIGNATURE_WINDOW,
	pushToolCallSignature,
} from "../../../src/turn-guard/turn-guard-repeat";

describe("createToolCallSignature", () => {
	it("is stable for the same tool and input summary", () => {
		expect(createToolCallSignature("editor", "README.md")).toBe("editor::README.md");
	});

	it("is null when there is nothing to compare", () => {
		expect(createToolCallSignature(null, "README.md")).toBeNull();
		expect(createToolCallSignature("editor", null)).toBeNull();
		expect(createToolCallSignature("editor", "   ")).toBeNull();
	});
});

describe("detectRepeatedToolCall", () => {
	it("fires when one call repeats inside the window", () => {
		let history: string[] = [];
		for (let index = 0; index < 5; index += 1) {
			history = pushToolCallSignature(history, "editor::README.md");
		}
		expect(detectRepeatedToolCall(history, 5)).toEqual({
			signature: "editor::README.md",
			toolName: "editor",
			detail: "README.md",
			repeats: 5,
		});
	});

	it("catches the two-call alternation a stuck agent produces", () => {
		let history: string[] = [];
		for (let index = 0; index < 4; index += 1) {
			history = pushToolCallSignature(history, "editor::README.md");
			history = pushToolCallSignature(history, "run_commands::python3 -");
		}
		// Each signature appears four times in the eight calls: threshold 4 fires.
		expect(detectRepeatedToolCall(history, 4)?.repeats).toBe(4);
	});

	it("does not fire on a task that keeps doing different things", () => {
		let history: string[] = [];
		for (let index = 0; index < 12; index += 1) {
			history = pushToolCallSignature(history, `read_files::src/file-${index}.ts`);
		}
		expect(detectRepeatedToolCall(history, 5)).toBeNull();
	});

	it("stays inside its window", () => {
		let history: string[] = [];
		history = pushToolCallSignature(history, "editor::a.ts");
		for (let index = 0; index < 30; index += 1) {
			history = pushToolCallSignature(history, `read_files::b-${index}.ts`);
		}
		expect(history).toHaveLength(LOOP_SIGNATURE_WINDOW);
		expect(detectRepeatedToolCall(history, 2)).toBeNull();
	});
});
