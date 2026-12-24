// Performing a publish plan: token → client → current timesheet → plan → delete → add → receipt.
//
// Deliberately explicit and runtime-side. Writing billable hours into someone else's timesheet is
// not something a background pass may decide to do, and Zoho's approval flow makes a wrong entry
// annoying to unwind — so this only ever runs for a click (or an explicit tRPC call), and it refuses
// with a named outcome instead of guessing.
import type { RuntimeTaskTimeRecord, RuntimeZohoPublishResponse, ZohoSprintsMapping } from "../../core/api-contract";
import { readTaskTimeRecord, resolveLatestTaskTimeReport, saveTaskTimePublish } from "../time-tracking-store";
import { refreshZohoAccessToken, ZohoSprintsError } from "./zoho-sprints-auth";
import { createZohoSprintsClient } from "./zoho-sprints-client";
import { resolveZohoHosts } from "./zoho-sprints-host";
import { readZohoSprintsMapping } from "./zoho-sprints-mappings";
import type { ZohoPublishPlan } from "./zoho-sprints-publish-plan";
import { planZohoTimePublish, zohoPublishMarker } from "./zoho-sprints-publish-plan";
import type { ZohoSprintsSettings } from "./zoho-sprints-settings";
import { hasFreshZohoAccessToken, loadZohoSprintsSettings, saveZohoSprintsTokens } from "./zoho-sprints-settings";

/** Zoho's "Number of API calls exceeded" — 30 requests/minute per account. */
export const ZOHO_RATE_LIMIT_CODE = "7421";
const AUTH_ERROR_CODES = new Set(["INVALID_TOKEN", "INVALID_OAUTHSCOPE", "AUTHENTICATION_FAILURE"]);

export interface PublishZohoTimeInput {
	workspaceId: string;
	workspacePath: string;
	taskId: string;
	billable?: boolean;
	dryRun?: boolean;
	fetchImpl?: typeof globalThis.fetch;
	now?: number;
	/** Test seams; the defaults read and write the machine-local files. */
	settings?: ZohoSprintsSettings;
	mapping?: ZohoSprintsMapping;
	record?: RuntimeTaskTimeRecord;
	settingsPath?: string;
	mappingsPath?: string;
}

function emptyResponse(
	outcome: RuntimeZohoPublishResponse["outcome"],
	error: string | null,
): RuntimeZohoPublishResponse {
	return {
		ok: false,
		outcome,
		hours: null,
		durationLabel: null,
		entryCount: 0,
		removedLogIds: [],
		logIds: [],
		itemId: null,
		itemName: null,
		at: null,
		error,
	};
}

function refused(plan: ZohoPublishPlan, itemId: string | null, itemName: string | null): RuntimeZohoPublishResponse {
	return {
		...emptyResponse(plan.outcome, plan.error),
		hours: plan.hours,
		durationLabel: plan.durationLabel,
		removedLogIds: plan.deleteLogIds,
		itemId,
		itemName,
	};
}

/** A provider failure is an outcome, not an exception: the caller has to be able to act on it. */
export function describeZohoPublishFailure(error: unknown): RuntimeZohoPublishResponse {
	if (error instanceof ZohoSprintsError) {
		if (error.code === ZOHO_RATE_LIMIT_CODE) {
			return emptyResponse(
				"rate_limited",
				"Zoho Sprints allows 30 API calls per minute and this account has used them. Try again in a minute.",
			);
		}
		if (error.status === 401 || (error.code !== null && AUTH_ERROR_CODES.has(error.code))) {
			return emptyResponse("auth_failed", "Zoho rejected the stored credentials — authorise again.");
		}
		return emptyResponse("api_error", error.code === null ? error.message : `${error.message} (${error.code})`);
	}
	return emptyResponse("api_error", error instanceof Error ? error.message : "Zoho Sprints call failed");
}

/** A cached access token is reused; otherwise the refresh token buys a new one and is persisted. */
async function resolveAccessToken(settings: ZohoSprintsSettings, input: PublishZohoTimeInput): Promise<string> {
	if (hasFreshZohoAccessToken(settings, input.now)) {
		return settings.accessToken ?? "";
	}
	const tokens = await refreshZohoAccessToken({
		hosts: resolveZohoHosts(settings.dataCenter),
		clientId: settings.clientId ?? "",
		clientSecret: settings.clientSecret ?? "",
		refreshToken: settings.refreshToken ?? "",
		...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
		...(input.now === undefined ? {} : { now: input.now }),
	});
	await saveZohoSprintsTokens(tokens, input.settingsPath);
	return tokens.accessToken;
}

export async function publishTaskTimeToZohoSprints(input: PublishZohoTimeInput): Promise<RuntimeZohoPublishResponse> {
	const now = input.now ?? Date.now();
	const settings = input.settings ?? loadZohoSprintsSettings(input.settingsPath);
	const mapping = input.mapping ?? readZohoSprintsMapping(input.workspaceId, input.taskId, input.mappingsPath);
	const record = input.record ?? (await readTaskTimeRecord(input.workspacePath, input.taskId));
	const basePlan = {
		report: resolveLatestTaskTimeReport(record),
		mapping,
		userId: settings.userId,
		billable: input.billable ?? settings.billable,
		marker: zohoPublishMarker(input.taskId),
		existingLogs: [],
		alreadyPublished: record.published.length > 0,
		now,
	};

	if (!settings.clientId || !settings.clientSecret || !settings.refreshToken) {
		return emptyResponse("not_connected", "Connect Zoho Sprints in Settings → Time tracking first.");
	}
	// The team is part of being connected: every Sprints path hangs off it, and without it the call
	// would fail as an api_error that names nothing the user can act on.
	if (!settings.teamId) {
		return emptyResponse("not_connected", "Choose the Zoho Sprints team in Settings → Time tracking first.");
	}

	// Everything decidable without the network — no report, no mapping, a zero total — is decided
	// first, so a refusal never spends one of the thirty calls per minute.
	const cheap = planZohoTimePublish({ ...basePlan, dryRun: input.dryRun === true });
	if (cheap.outcome !== "published" && cheap.outcome !== "preview") {
		return refused(cheap, mapping.itemId, mapping.itemName);
	}

	try {
		const accessToken = await resolveAccessToken(settings, input);
		const client = createZohoSprintsClient({
			sprintsApiBase: resolveZohoHosts(settings.dataCenter).sprintsApiBase,
			accessToken,
			...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
		});
		const teamId = settings.teamId ?? "";
		const projectId = mapping.projectId ?? "";
		const existingLogs = await client.getLogEntries(teamId, projectId);
		const plan = planZohoTimePublish({ ...basePlan, existingLogs, dryRun: input.dryRun === true });

		if (plan.outcome !== "published" && plan.outcome !== "replaced" && plan.outcome !== "preview") {
			return refused(plan, mapping.itemId, mapping.itemName);
		}
		if (plan.outcome === "preview") {
			return { ...refused(plan, mapping.itemId, mapping.itemName), ok: true, entryCount: 1 };
		}

		await client.deleteLogEntries(teamId, projectId, plan.deleteLogIds);
		await client.addItemLogHours({
			teamId,
			projectId,
			sprintId: mapping.sprintId ?? "",
			itemId: mapping.itemId ?? "",
			duration: plan.durationLabel ?? "",
			date: plan.date ?? "",
			notes: plan.notes ?? "",
			userId: plan.userId ?? "",
			billable: plan.billable,
		});

		await saveTaskTimePublish(input.workspacePath, input.taskId, {
			target: "zoho-sprints",
			at: now,
			hours: plan.hours ?? 0,
			itemId: mapping.itemId,
			itemName: mapping.itemName,
			// Zoho answers the write with no id, so the receipt cannot name the entry it created.
			logIds: [],
			error: null,
		});
		return {
			ok: true,
			outcome: plan.outcome,
			hours: plan.hours,
			durationLabel: plan.durationLabel,
			entryCount: 1,
			removedLogIds: plan.deleteLogIds,
			logIds: [],
			itemId: mapping.itemId,
			itemName: mapping.itemName,
			at: now,
			error: null,
		};
	} catch (error) {
		return describeZohoPublishFailure(error);
	}
}
