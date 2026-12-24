// The Zoho Sprints connection, machine-wide.
//
// Its own file rather than more fields in `runtime-config.ts`, for the same reason as auto-continue:
// it holds a client secret and a refresh token, and `runtime-config.ts` rebuilds `config.json` from a
// fixed key list on every save. The file is written under a lock and chmod 600, because a refresh
// token is a standing grant to write billable hours into someone's timesheet.
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import type { ZohoDataCenter, ZohoSprintsConnection } from "../../core/api-contract";
import { zohoDataCenterSchema } from "../../core/api-contract";
import { lockedFileSystem } from "../../fs/locked-file-system";
import type { ZohoTokenSet } from "./zoho-sprints-auth";
import { ZOHO_TOKEN_SKEW_MS } from "./zoho-sprints-auth";

/**
 * European data centre by default: it is the one this install's account lives on, and a wrong data
 * centre fails as `INVALID_TOKEN` on a token that plainly works in a browser.
 */
export const DEFAULT_ZOHO_DATA_CENTER: ZohoDataCenter = "eu";

/** Billable is a deliberate choice per log entry, never a default we invent. */
export const DEFAULT_ZOHO_BILLABLE = false;

const storedSettingsSchema = z.object({
	dataCenter: zohoDataCenterSchema.optional(),
	clientId: z.string().nullable().optional(),
	clientSecret: z.string().nullable().optional(),
	refreshToken: z.string().nullable().optional(),
	accessToken: z.string().nullable().optional(),
	accessExpiresAt: z.number().nullable().optional(),
	accountEmail: z.string().nullable().optional(),
	teamId: z.string().nullable().optional(),
	teamName: z.string().nullable().optional(),
	userId: z.string().nullable().optional(),
	userName: z.string().nullable().optional(),
	billable: z.boolean().optional(),
});

export type StoredZohoSprintsSettings = z.infer<typeof storedSettingsSchema>;

export interface ZohoSprintsSettings extends Required<Omit<StoredZohoSprintsSettings, "accessExpiresAt">> {
	accessExpiresAt: number | null;
}

export const DEFAULT_ZOHO_SPRINTS_SETTINGS: ZohoSprintsSettings = {
	dataCenter: DEFAULT_ZOHO_DATA_CENTER,
	clientId: null,
	clientSecret: null,
	refreshToken: null,
	accessToken: null,
	accessExpiresAt: null,
	accountEmail: null,
	teamId: null,
	teamName: null,
	userId: null,
	userName: null,
	billable: DEFAULT_ZOHO_BILLABLE,
};

export function resolveZohoSprintsSettingsPath(): string {
	const configured = process.env.KANBAN_ZOHO_SPRINTS_SETTINGS_PATH?.trim();
	if (configured) {
		return resolve(configured);
	}
	return join(homedir(), ".cline", "kanban", "zoho-sprints.json");
}

function clean(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	return trimmed.length > 0 ? trimmed : null;
}

export function normalizeZohoSprintsSettings(persisted: StoredZohoSprintsSettings): ZohoSprintsSettings {
	return {
		dataCenter: persisted.dataCenter ?? DEFAULT_ZOHO_DATA_CENTER,
		clientId: clean(persisted.clientId),
		clientSecret: clean(persisted.clientSecret),
		refreshToken: clean(persisted.refreshToken),
		accessToken: clean(persisted.accessToken),
		accessExpiresAt: persisted.accessExpiresAt ?? null,
		accountEmail: clean(persisted.accountEmail),
		teamId: clean(persisted.teamId),
		teamName: clean(persisted.teamName),
		userId: clean(persisted.userId),
		userName: clean(persisted.userName),
		billable: persisted.billable ?? DEFAULT_ZOHO_BILLABLE,
	};
}

export function loadZohoSprintsSettings(path = resolveZohoSprintsSettingsPath()): ZohoSprintsSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_ZOHO_SPRINTS_SETTINGS };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt file must not block publishing; it just means "not connected" again.
		return { ...DEFAULT_ZOHO_SPRINTS_SETTINGS };
	}
	const parsed = storedSettingsSchema.safeParse(payload);
	return normalizeZohoSprintsSettings(parsed.success ? parsed.data : {});
}

export async function saveZohoSprintsSettings(
	patch: StoredZohoSprintsSettings,
	path = resolveZohoSprintsSettingsPath(),
): Promise<ZohoSprintsSettings> {
	const current = loadZohoSprintsSettings(path);
	const merged: StoredZohoSprintsSettings = {
		...current,
		...patch,
		dataCenter: patch.dataCenter ?? current.dataCenter,
	};
	const next = normalizeZohoSprintsSettings(merged);
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	try {
		// Credentials only this user may read. Best-effort: a filesystem without POSIX modes must
		// not make the integration unusable.
		chmodSync(path, 0o600);
	} catch {
		// ignore
	}
	return next;
}

export async function saveZohoSprintsTokens(
	tokens: ZohoTokenSet,
	path = resolveZohoSprintsSettingsPath(),
): Promise<ZohoSprintsSettings> {
	return await saveZohoSprintsSettings(
		{ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.expiresAt },
		path,
	);
}

/** True when the stored access token is still usable; a minute of skew already sits inside `expiresAt`. */
export function hasFreshZohoAccessToken(settings: ZohoSprintsSettings, now = Date.now()): boolean {
	return (
		settings.accessToken !== null &&
		settings.accessExpiresAt !== null &&
		settings.accessExpiresAt - now > ZOHO_TOKEN_SKEW_MS
	);
}

/** What the browser may see: no secret, no token. */
export function toZohoSprintsConnection(settings: ZohoSprintsSettings): ZohoSprintsConnection {
	return {
		dataCenter: settings.dataCenter,
		clientId: settings.clientId,
		hasClientSecret: settings.clientSecret !== null,
		connected: settings.refreshToken !== null,
		accountEmail: settings.accountEmail,
		userId: settings.userId,
		userName: settings.userName,
		teamId: settings.teamId,
		teamName: settings.teamName,
		accessExpiresAt: settings.accessExpiresAt,
	};
}
