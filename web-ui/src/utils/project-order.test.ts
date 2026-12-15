import { describe, expect, it } from "vitest";

import { sortProjectsByName } from "@/utils/project-order";

function project(name: string, path: string): { name: string; path: string } {
	return { name, path };
}

describe("sortProjectsByName", () => {
	it("sorts by display name, not by the parent directory of the path", () => {
		// Path order would put `zulu` first; the names say otherwise.
		const sorted = sortProjectsByName([project("alpha", "/zz-projects/alpha"), project("zulu", "/aa-projects/zulu")]);

		expect(sorted.map((item) => item.name)).toEqual(["alpha", "zulu"]);
	});

	it("keeps a repo outside the common workspace root in name order", () => {
		const sorted = sortProjectsByName([
			project("bts-mcp", "/Users/dev/bts-mcp"),
			project("awts-nextjs-portal", "/Users/dev/projects/awts-nextjs-portal"),
			project("scripts", "/Users/dev/scripts"),
		]);

		expect(sorted.map((item) => item.name)).toEqual(["awts-nextjs-portal", "bts-mcp", "scripts"]);
	});

	it("breaks a name collision by path so the order stays deterministic", () => {
		const sorted = sortProjectsByName([project("kanban", "/b/kanban"), project("kanban", "/a/kanban")]);

		expect(sorted.map((item) => item.path)).toEqual(["/a/kanban", "/b/kanban"]);
	});

	it("does not mutate the list it was given", () => {
		const projects = [project("zulu", "/a/zulu"), project("alpha", "/a/alpha")];

		sortProjectsByName(projects);

		expect(projects.map((item) => item.name)).toEqual(["zulu", "alpha"]);
	});
});
