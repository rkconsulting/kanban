import { describe, expect, it } from "vitest";
import { toLoggableValue } from "../../../src/cline-sdk/cline-log-serializer";

describe("toLoggableValue", () => {
	it("renders a bare error that JSON.stringify flattens to nothing", () => {
		const plainError = new Error("Provider returned error");

		expect(JSON.stringify({ error: plainError })).toBe(`{"error":{}}`);
		expect(toLoggableValue({ error: plainError })).toEqual({
			error: { name: "Error", message: "Provider returned error" },
		});
	});

	it("keeps the provider payload and the non-enumerable message of an API call error", () => {
		class ApiCallError extends Error {
			override name = "AI_APICallError";
			statusCode = 400;
			responseBody = JSON.stringify({ error: { message: "Model not found" } });
		}
		const apiCallError = new ApiCallError("Provider returned error");

		// `message` lives on the prototype chain, so the payload alone survives JSON.stringify.
		expect(JSON.stringify(apiCallError)).not.toContain("Provider returned error");

		expect(toLoggableValue({ runtime: "kanban", error: apiCallError })).toEqual({
			runtime: "kanban",
			error: {
				name: "AI_APICallError",
				message: "Provider returned error",
				statusCode: 400,
				responseBody: JSON.stringify({ error: { message: "Model not found" } }),
			},
		});
	});

	it("serializes an error nested inside a plain object by reference", () => {
		const cause = new Error("socket hang up");

		expect(toLoggableValue({ error: { cause } })).toEqual({
			error: { cause: { name: "Error", message: "socket hang up" } },
		});
	});

	it("marks a cycle instead of recursing forever", () => {
		const circular: Record<string, unknown> = { taskId: "task-1" };
		circular.self = circular;

		expect(toLoggableValue(circular)).toEqual({ taskId: "task-1", self: "[circular]" });
	});

	it("stops at the depth limit", () => {
		expect(toLoggableValue({ a: { b: { c: { d: { e: 1 } } } } })).toEqual({
			a: { b: { c: { d: "[depth]" } } },
		});
	});

	it("leaves primitives, arrays and null alone", () => {
		expect(toLoggableValue({ count: 2, ok: true, none: null, list: ["a", 1] })).toEqual({
			count: 2,
			ok: true,
			none: null,
			list: ["a", 1],
		});
	});
});
