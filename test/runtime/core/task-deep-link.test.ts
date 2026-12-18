import { describe, expect, it } from "vitest";

import { buildTaskDeepLink } from "../../../src/core/task-deep-link";

describe("buildTaskDeepLink", () => {
	it("puts the project in the path and the task in the query", () => {
		expect(buildTaskDeepLink({ origin: "http://127.0.0.1:3484", projectId: "ws-app", taskId: "abc123" })).toBe(
			"http://127.0.0.1:3484/ws-app?task=abc123",
		);
	});

	it("encodes both ids so a path-shaped project id still round-trips", () => {
		expect(
			buildTaskDeepLink({
				origin: "http://localhost:5000/",
				projectId: "/Users/dev/my project",
				taskId: "a b",
			}),
		).toBe("http://localhost:5000/%2FUsers%2Fdev%2Fmy%20project?task=a%20b");
	});

	it("carries no start flag: opening a link must not start work", () => {
		const url = buildTaskDeepLink({ origin: "http://host:1", projectId: "p", taskId: "t" });
		expect(url).not.toContain("start");
	});
});
