// The Zoho Sprints endpoints this integration uses, and nothing else.
//
// Three traps are baked in here because each one fails *silently* or misleadingly:
//  - writes must be `application/x-www-form-urlencoded`; a JSON body is accepted, answered with
//    `{"status":"success"}` and ignored entirely;
//  - several GET listings answer `404 "Given URL is wrong"` unless an explicit `action` is sent,
//    which reads like a wrong path rather than a missing parameter;
//  - the user listings reject the request without both `index` and `range`, and their `index` is
//    1-based while other listings are not.
//
// The hard ceiling is 30 requests/minute per account (Zoho answers `errorCode` 7421 beyond it), so
// every call here is worth counting: a publish is 2–4 calls, and no code path loops unboundedly.
import type { ZohoOption } from "../../core/api-contract";
import { ZohoSprintsError } from "./zoho-sprints-auth";
import type { ZohoLogEntry } from "./zoho-sprints-records";
import { readZohoLogEntries, readZohoOptions } from "./zoho-sprints-records";

export type { ZohoLogEntry };

/** Zoho caps a listing at 250 records. */
export const ZOHO_MAX_PAGE_SIZE = 250;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface AddZohoLogInput {
	teamId: string;
	projectId: string;
	/** The sprint **or backlog** id; Zoho addresses an item through whichever holds it. */
	sprintId: string;
	itemId: string;
	/** e.g. `1h`, `1.5h` — the format the docs only ever show as a whole hour. */
	duration: string;
	/** ISO with offset, e.g. `2026-12-23T00:00:00+01:00`. */
	date: string;
	notes: string;
	/** Sprints user id the hours are attributed to. */
	userId: string;
	billable: boolean;
}

export interface ZohoSprintsClient {
	listTeams(): Promise<ZohoOption[]>;
	listProjects(teamId: string): Promise<ZohoOption[]>;
	listProjectUsers(teamId: string, projectId: string): Promise<ZohoOption[]>;
	listSprints(teamId: string, projectId: string): Promise<ZohoOption[]>;
	listItems(teamId: string, projectId: string, sprintId: string): Promise<ZohoOption[]>;
	getLogEntries(teamId: string, projectId: string, maxPages?: number): Promise<ZohoLogEntry[]>;
	addItemLogHours(input: AddZohoLogInput): Promise<void>;
	deleteLogEntries(teamId: string, projectId: string, logIds: readonly string[]): Promise<void>;
}

export interface ZohoSprintsClientOptions {
	sprintsApiBase: string;
	accessToken: string;
	fetchImpl?: typeof globalThis.fetch;
	timeoutMs?: number;
}

interface ZohoRequest {
	method?: "GET" | "POST" | "DELETE";
	query?: Record<string, string>;
	/** Form fields. Sends `application/x-www-form-urlencoded`, which is the only encoding Zoho honours. */
	form?: Record<string, string>;
}

function errorCodeOf(text: string): string | null {
	const match = /"?errorCode"?\s*:\s*"?([A-Za-z0-9_]+)/u.exec(text);
	return match?.[1] ?? null;
}

/** Page arguments, `index` being 1-based for the user listings and 0-based elsewhere. */
function page(index: number, range = ZOHO_MAX_PAGE_SIZE): Record<string, string> {
	return { index: String(index), range: String(range) };
}

export function createZohoSprintsClient(options: ZohoSprintsClientOptions): ZohoSprintsClient {
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const base = options.sprintsApiBase.replace(/\/+$/u, "");

	async function request(path: string, init: ZohoRequest = {}): Promise<unknown> {
		const url = new URL(`${base}${path}`);
		for (const [key, value] of Object.entries(init.query ?? {})) {
			url.searchParams.set(key, value);
		}
		const headers: Record<string, string> = {
			Authorization: `Zoho-oauthtoken ${options.accessToken}`,
			Accept: "application/json",
		};
		const requestInit: RequestInit = {
			method: init.method ?? "GET",
			headers,
			signal: AbortSignal.timeout(timeoutMs),
		};
		if (init.form) {
			headers["Content-Type"] = "application/x-www-form-urlencoded";
			requestInit.body = new URLSearchParams(init.form).toString();
		}
		const response = await fetchImpl(url.toString(), requestInit);
		const text = await response.text();
		const code = errorCodeOf(text);
		if (!response.ok) {
			throw new ZohoSprintsError(
				`Zoho Sprints ${init.method ?? "GET"} ${path} failed (${response.status})`,
				code,
				response.status,
			);
		}
		if (text.trim().length === 0) {
			return {};
		}
		let payload: unknown;
		try {
			payload = JSON.parse(text);
		} catch {
			throw new ZohoSprintsError(`Zoho Sprints answered ${path} with non-JSON`, code, response.status);
		}
		// A 200 with `{"status":"error"}` is how Zoho reports most refusals, 7421 included.
		if (
			code !== null ||
			(typeof payload === "object" && payload !== null && "status" in payload && payload.status === "error")
		) {
			throw new ZohoSprintsError(`Zoho Sprints refused ${path}`, code, response.status);
		}
		return payload;
	}

	return {
		async listTeams() {
			return readZohoOptions(await request("/teams/"));
		},

		async listProjects(teamId) {
			return readZohoOptions(await request(`/team/${teamId}/projects/`, { query: { action: "allprojects" } }));
		},

		async listProjectUsers(teamId, projectId) {
			return readZohoOptions(
				await request(`/team/${teamId}/projects/${projectId}/users/`, {
					query: { action: "data", ...page(1) },
				}),
			);
		},

		async listSprints(teamId, projectId) {
			return readZohoOptions(
				await request(`/team/${teamId}/projects/${projectId}/sprints/`, {
					// 4 is the backlog, which is where a card starts life before anyone plans it.
					query: { action: "data", type: "[1,2,3,4]" },
				}),
			);
		},

		async listItems(teamId, projectId, sprintId) {
			return readZohoOptions(
				await request(`/team/${teamId}/projects/${projectId}/sprints/${sprintId}/item/`, {
					query: { action: "sprintitems", subitem: "true", ...page(1) },
				}),
			);
		},

		async getLogEntries(teamId, projectId, maxPages = 2) {
			const entries: ZohoLogEntry[] = [];
			for (let index = 1; index <= Math.max(1, maxPages); index += 1) {
				const payload = await request(`/team/${teamId}/projects/${projectId}/timesheet/`, {
					query: {
						action: "data",
						// 0 = item log hours; general project hours are not ours to touch.
						logtypes: "[0]",
						listviewtype: "1",
						...page(index),
					},
				});
				const pageEntries = readZohoLogEntries(payload);
				entries.push(...pageEntries);
				if (pageEntries.length < ZOHO_MAX_PAGE_SIZE) {
					break;
				}
			}
			return entries;
		},

		async addItemLogHours(input) {
			await request(
				`/team/${input.teamId}/projects/${input.projectId}/sprints/${input.sprintId}/item/${input.itemId}/timesheet/`,
				{
					method: "POST",
					form: {
						action: "additemlog",
						duration: input.duration,
						date: input.date,
						notes: input.notes,
						users: input.userId,
						isbillable: input.billable ? "1" : "0",
					},
				},
			);
		},

		async deleteLogEntries(teamId, projectId, logIds) {
			if (logIds.length === 0) {
				return;
			}
			await request(`/team/${teamId}/projects/${projectId}/timesheet/`, {
				method: "DELETE",
				// In the query string rather than a body: a DELETE with a JSON array body is the shape
				// that gets a 400 here, and Zoho's own examples write these params as URL parameters.
				query: { action: "deletelogs", logidarr: JSON.stringify(logIds) },
			});
		},
	};
}
