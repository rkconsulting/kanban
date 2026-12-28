import { describe, expect, it } from "vitest";

import {
	createToolCallSignature,
	detectRepeatedToolCall,
	isWaitToolCall,
	LOOP_SIGNATURE_WINDOW,
	pushToolCallSignature,
	type RepeatSignature,
	repeatSignatureWindow,
} from "../../../src/turn-guard/turn-guard-repeat";

/** One comparable signature per call, built the way the adapter builds it. */
function signatureOf(toolName: string, toolInput: unknown, detail: string | null = null): RepeatSignature {
	const signature = createToolCallSignature({ toolName, toolInput, detail });
	if (!signature) {
		throw new Error("expected a comparable signature");
	}
	return signature;
}

describe("createToolCallSignature", () => {
	it("is stable for the same tool and the same complete input", () => {
		const first = signatureOf("editor", { command: "str_replace", path: "README.md", old_text: "a", new_text: "b" });
		const again = signatureOf("editor", { command: "str_replace", path: "README.md", old_text: "a", new_text: "b" });
		expect(first.key).toBe(again.key);
	});

	it("does not care about the key order of the input", () => {
		const first = signatureOf("editor", { path: "README.md", command: "create" });
		const second = signatureOf("editor", { command: "create", path: "README.md" });
		expect(first.key).toBe(second.key);
	});

	it("distinguishes calls whose display labels are identical", () => {
		// The display summary of an `editor` call is `command path` — five different edits of one
		// file read as the same label, and used to be counted as the same step.
		const first = signatureOf(
			"editor",
			{ command: "str_replace", path: "src/app.ts", old_text: "a", new_text: "b" },
			"str_replace src/app.ts",
		);
		const second = signatureOf(
			"editor",
			{ command: "str_replace", path: "src/app.ts", old_text: "a", new_text: "c" },
			"str_replace src/app.ts",
		);
		expect(first.detail).toBe(second.detail);
		expect(first.key).not.toBe(second.key);
	});

	it("distinguishes two heredoc scripts that share their first line", () => {
		const first = signatureOf(
			"run_commands",
			{ commands: ["python3 - <<'EOF'\nprint(1)\nEOF"] },
			"python3 - <<'EOF'",
		);
		const second = signatureOf(
			"run_commands",
			{ commands: ["python3 - <<'EOF'\nprint(2)\nEOF"] },
			"python3 - <<'EOF'",
		);
		expect(first.key).not.toBe(second.key);
	});

	it("keys on the tool, so the same input in another tool is another call", () => {
		const read = signatureOf("read_files", { path: "src/app.ts" });
		const edit = signatureOf("editor", { path: "src/app.ts" });
		expect(read.key).not.toBe(edit.key);
	});

	it("prefers the display label for the message, and falls back to the input", () => {
		expect(signatureOf("editor", { path: "a.ts" }, "create a.ts").detail).toBe("create a.ts");
		expect(signatureOf("editor", { path: "a.ts" }).detail).toBe('{"path":"a.ts"}');
	});

	it("is null when there is nothing to compare", () => {
		expect(createToolCallSignature({ toolName: null, toolInput: { path: "a.ts" } })).toBeNull();
		expect(createToolCallSignature({ toolName: "editor", toolInput: null })).toBeNull();
		expect(createToolCallSignature({ toolName: "editor", toolInput: undefined })).toBeNull();
		expect(createToolCallSignature({ toolName: "editor", toolInput: {} })).toBeNull();
		expect(createToolCallSignature({ toolName: "editor", toolInput: "" })).toBeNull();
	});
});

describe("isWaitToolCall", () => {
	it("recognises a polling loop: run_commands with a sleep", () => {
		expect(isWaitToolCall("run_commands", { commands: ["sleep 5"] })).toBe(true);
		expect(isWaitToolCall("run_commands", { commands: ["sleep 15 && gh pr view --json state"] })).toBe(true);
		expect(isWaitToolCall("run_commands", { commands: ["echo waiting", "sleep 30"] })).toBe(true);
		expect(isWaitToolCall("run_commands", "sleep 5")).toBe(true);
	});

	it("does not excuse real work that merely mentions sleep", () => {
		expect(isWaitToolCall("run_commands", { commands: ["npm test"] })).toBe(false);
		expect(isWaitToolCall("run_commands", { commands: ["grep -r sleep src"] })).toBe(false);
		expect(isWaitToolCall("editor", { path: "sleep.ts" })).toBe(false);
		expect(isWaitToolCall(null, { commands: ["sleep 5"] })).toBe(false);
	});
});

describe("repeatSignatureWindow", () => {
	it("grows with the threshold so an alternation can still reach it", () => {
		expect(repeatSignatureWindow(2)).toBe(LOOP_SIGNATURE_WINDOW);
		expect(repeatSignatureWindow(5)).toBe(LOOP_SIGNATURE_WINDOW);
		expect(repeatSignatureWindow(10)).toBe(20);
		expect(repeatSignatureWindow(1)).toBe(LOOP_SIGNATURE_WINDOW);
	});
});

describe("detectRepeatedToolCall", () => {
	it("fires when one call repeats inside the window", () => {
		let history: RepeatSignature[] = [];
		for (let index = 0; index < 5; index += 1) {
			history = pushToolCallSignature(history, signatureOf("editor", { path: "README.md" }, "create README.md"));
		}
		expect(detectRepeatedToolCall(history, 5)).toMatchObject({
			toolName: "editor",
			detail: "create README.md",
			repeats: 5,
		});
	});

	it("catches the two-call alternation a stuck agent produces", () => {
		let history: RepeatSignature[] = [];
		const first = signatureOf("editor", { command: "create", path: "README.md" });
		const second = signatureOf("run_commands", { commands: ["npm test"] });
		for (let index = 0; index < 4; index += 1) {
			history = pushToolCallSignature(history, first, repeatSignatureWindow(4));
			history = pushToolCallSignature(history, second, repeatSignatureWindow(4));
		}
		// Each signature appears four times in the eight calls: threshold 4 fires.
		expect(detectRepeatedToolCall(history, 4)?.repeats).toBe(4);
	});

	it("does not fire on a task that keeps doing different things", () => {
		let history: RepeatSignature[] = [];
		for (let index = 0; index < 12; index += 1) {
			history = pushToolCallSignature(history, signatureOf("read_files", { path: `src/file-${index}.ts` }));
		}
		expect(detectRepeatedToolCall(history, 5)).toBeNull();
	});

	it("does not fire on repeated edits of one file, because the content differs", () => {
		let history: RepeatSignature[] = [];
		for (let index = 0; index < 12; index += 1) {
			history = pushToolCallSignature(
				history,
				signatureOf(
					"editor",
					{ command: "str_replace", path: "src/app.ts", old_text: "x", new_text: `value-${index}` },
					"str_replace src/app.ts",
				),
			);
		}
		expect(detectRepeatedToolCall(history, 5)).toBeNull();
	});

	it("stays inside its window", () => {
		let history: RepeatSignature[] = [];
		history = pushToolCallSignature(history, signatureOf("editor", { path: "a.ts" }));
		for (let index = 0; index < 30; index += 1) {
			history = pushToolCallSignature(history, signatureOf("read_files", { path: `b-${index}.ts` }));
		}
		expect(history).toHaveLength(LOOP_SIGNATURE_WINDOW);
		expect(detectRepeatedToolCall(history, 2)).toBeNull();
	});
});
