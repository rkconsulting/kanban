import { describe, expect, it } from "vitest";
import { ZohoSprintsError } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-auth";
import { createZohoSprintsClient } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-client";
import { createZohoFetchStub, zohoRows } from "./zoho-sprints-harness";

const base = { sprintsApiBase: "https://sprintsapi.zoho.eu/zsapi", accessToken: "at" };

function clientWith(responder: Parameters<typeof createZohoFetchStub>[0]) {
	const stub = createZohoFetchStub(responder);
	return { client: createZohoSprintsClient({ ...base, fetchImpl: stub.fetchImpl }), stub };
}

describe("listings", () => {
	it("decodes teams from the positional envelope", async () => {
		const { client } = clientWith(() => ({
			body: zohoRows("teamJObj", "team_prop", { "t-1": ["Support", 7] }, { teamName: 0, userCount: 1 }),
		}));
		await expect(client.listTeams()).resolves.toEqual([{ id: "t-1", name: "Support", detail: null }]);
	});

	it("sends the `action` each listing needs, or Zoho answers 404", async () => {
		const { client, stub } = clientWith(() => ({ body: zohoRows("pJObj", "p_prop", {}, {}) }));
		await client.listProjects("t-1");
		await client.listSprints("t-1", "p-1");
		await client.listItems("t-1", "p-1", "s-1");
		expect(stub.requests.map((request) => request.url.searchParams.get("action"))).toEqual([
			"allprojects",
			"data",
			"sprintitems",
		]);
		// The backlog counts as a sprint type here; a card can live in it before it is planned.
		expect(stub.requests[1]?.url.searchParams.get("type")).toBe("[1,2,3,4]");
	});

	it("sends index and range for the user listing, which rejects the request without them", async () => {
		const { client, stub } = clientWith(() => ({ body: zohoRows("userJObj", "user_prop", {}, {}) }));
		await client.listProjectUsers("t-1", "p-1");
		expect(stub.requests[0]?.url.pathname).toBe("/zsapi/team/t-1/projects/p-1/users/");
		expect(stub.requests[0]?.url.searchParams.get("index")).toBe("1");
		expect(stub.requests[0]?.url.searchParams.get("range")).toBe("250");
	});
});

describe("log hours", () => {
	it("writes form-encoded with every documented field", async () => {
		const { client, stub } = clientWith(() => ({ body: { status: "success" } }));
		await client.addItemLogHours({
			teamId: "t-1",
			projectId: "p-1",
			sprintId: "s-1",
			itemId: "i-1",
			duration: "1.5h",
			date: "2026-12-23T00:00:00+01:00",
			notes: "[kanban:a]\nTask: x",
			userId: "u-1",
			billable: true,
		});
		const request = stub.requests[0];
		expect(request?.method).toBe("POST");
		expect(request?.url.pathname).toBe("/zsapi/team/t-1/projects/p-1/sprints/s-1/item/i-1/timesheet/");
		// A JSON body is accepted here and silently ignored, so this encoding is load-bearing.
		expect(request?.contentType).toContain("application/x-www-form-urlencoded");
		expect(stub.lastForm()).toEqual({
			action: "additemlog",
			duration: "1.5h",
			date: "2026-12-23T00:00:00+01:00",
			notes: "[kanban:a]\nTask: x",
			users: "u-1",
			isbillable: "1",
		});
	});

	it("reads item log hours back, one page at a time", async () => {
		const { client, stub } = clientWith(() => ({
			body: zohoRows(
				"logJObj",
				"log_prop",
				{ "log-1": ["s-1", "12", "Fix refund", "log-1", "u-1", "2026-12-23", "5400000", "i-1", 0] },
				{
					sprintId: 0,
					itemNo: 1,
					itemName: 2,
					tLogId: 3,
					Owner: 4,
					logDate: 5,
					logTime: 6,
					itemId: 7,
					billableType: 8,
				},
			),
		}));
		const entries = await client.getLogEntries("t-1", "p-1");
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ logId: "log-1", itemId: "i-1", durationMs: 5_400_000, billable: false });
		const query = stub.requests[0]?.url.searchParams;
		expect(query?.get("action")).toBe("data");
		// Only item logs: a general project hour is not ours to touch.
		expect(query?.get("logtypes")).toBe("[0]");
		expect(query?.get("index")).toBe("1");
		expect(query?.get("range")).toBe("250");
	});

	it("deletes by log id in the query string", async () => {
		const { client, stub } = clientWith(() => ({ body: { status: "success" } }));
		await client.deleteLogEntries("t-1", "p-1", ["log-1", "log-2"]);
		const query = stub.requests[0]?.url.searchParams;
		expect(stub.requests[0]?.method).toBe("DELETE");
		expect(query?.get("action")).toBe("deletelogs");
		expect(query?.get("logidarr")).toBe('["log-1","log-2"]');
	});

	it("does not call Zoho at all when there is nothing to delete", async () => {
		const { client, stub } = clientWith(() => ({ body: {} }));
		await client.deleteLogEntries("t-1", "p-1", []);
		expect(stub.requests).toHaveLength(0);
	});
});

describe("errors", () => {
	it("surfaces Zoho's errorCode from a 200 with `status: error`", async () => {
		const { client } = clientWith(() => ({
			body: { status: "error", errorCode: "7421", message: "Number of API calls exceeded" },
		}));
		await expect(client.listTeams()).rejects.toBeInstanceOf(ZohoSprintsError);
		await expect(client.listTeams()).rejects.toMatchObject({ code: "7421" });
	});

	it("carries the HTTP status of a failed request", async () => {
		const { client } = clientWith(() => ({ status: 401, body: { errorCode: "INVALID_TOKEN" } }));
		await expect(client.listTeams()).rejects.toMatchObject({ code: "INVALID_TOKEN", status: 401 });
	});
});
