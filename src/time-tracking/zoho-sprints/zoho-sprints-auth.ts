// The OAuth half of the Zoho Sprints integration.
//
// Zoho issues an hour-long access token plus a long-lived refresh token, and (unlike most providers)
// it does **not** return a new refresh token on refresh — losing the stored one means the user has to
// authorise again, so it is carried forward rather than overwritten.
//
// The grant flow is deliberately the paste-the-code one: Kanban runs on machines that are not
// reachable from the internet, so an authorization URL whose redirect lands on `localhost` can never
// be completed. The user opens the URL, approves, and copies the `code` value out of the address bar
// of the page that failed to load.
import { z } from "zod";

import type { ZohoHosts } from "./zoho-sprints-host";

/**
 * The scopes this integration uses, and nothing else. `AaaServer.profile.READ` is how the granting
 * account is identified; Sprints has no "current user" endpoint of its own.
 */
export const ZOHO_SPRINTS_SCOPES = [
	"ZohoSprints.teams.READ",
	"ZohoSprints.projects.READ",
	"ZohoSprints.projectusers.READ",
	"ZohoSprints.items.READ",
	"ZohoSprints.timesheets.READ",
	"ZohoSprints.timesheets.CREATE",
	"ZohoSprints.timesheets.DELETE",
	"AaaServer.profile.READ",
] as const;

/** Refresh a minute early: an access token that expires in flight fails the call it was fetched for. */
export const ZOHO_TOKEN_SKEW_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 15_000;

export interface ZohoTokenSet {
	accessToken: string;
	/** Null only when Zoho answered without one. */
	refreshToken: string | null;
	expiresAt: number;
}

/** One error type for auth and API failures, so callers can map an outcome instead of parsing text. */
export class ZohoSprintsError extends Error {
	readonly code: string | null;
	readonly status: number | null;

	constructor(message: string, code: string | null = null, status: number | null = null) {
		super(message);
		this.name = "ZohoSprintsError";
		this.code = code;
		this.status = status;
	}
}

const tokenResponseSchema = z.object({
	access_token: z.string().optional(),
	refresh_token: z.string().optional(),
	expires_in: z.union([z.number(), z.string()]).optional(),
	error: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
	error_description: z.string().optional(),
});

function describeTokenError(payload: z.infer<typeof tokenResponseSchema>, fallback: string): ZohoSprintsError {
	const code = typeof payload.error === "string" ? payload.error : null;
	const description = payload.error_description?.trim() ?? "";
	return new ZohoSprintsError(description.length > 0 ? description : (code ?? fallback), code);
}

export interface ZohoAuthOptions {
	hosts: ZohoHosts;
	clientId: string;
	clientSecret: string;
	fetchImpl?: typeof globalThis.fetch;
	now?: number;
}

/** Only the client id and the host are needed to *build* the URL; the secret is used at exchange. */
export interface BuildAuthorizeUrlInput {
	hosts: ZohoHosts;
	clientId: string;
	/** Omit for a Self Client app: the console itself hands out the grant code. */
	redirectUri?: string;
	state?: string;
}

export function buildZohoAuthorizeUrl(input: BuildAuthorizeUrlInput): string {
	const params = new URLSearchParams({
		response_type: "code",
		client_id: input.clientId,
		scope: ZOHO_SPRINTS_SCOPES.join(","),
		access_type: "offline",
		// Without `consent` a re-authorisation silently reuses the old grant, so a scope added since
		// (timesheet access) would never be requested.
		prompt: "consent",
	});
	if (input.redirectUri) {
		params.set("redirect_uri", input.redirectUri);
	}
	if (input.state) {
		params.set("state", input.state);
	}
	return `${input.hosts.accountsBase}/oauth/v2/auth?${params.toString()}`;
}

async function requestToken(input: ZohoAuthOptions, body: Record<string, string>, context: string) {
	const fetchImpl = input.fetchImpl ?? globalThis.fetch;
	const response = await fetchImpl(`${input.hosts.accountsBase}/oauth/v2/token`, {
		method: "POST",
		// Form-encoded on purpose: Zoho answers a JSON body with an empty 200 and no token.
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: new URLSearchParams(body).toString(),
		signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
	});
	const text = await response.text();
	let payload: unknown;
	try {
		payload = text.length > 0 ? JSON.parse(text) : {};
	} catch {
		throw new ZohoSprintsError(`Zoho ${context} returned a non-JSON response`, null, response.status);
	}
	const parsed = tokenResponseSchema.safeParse(payload);
	if (!parsed.success) {
		throw new ZohoSprintsError(`Zoho ${context} returned an unexpected response`, null, response.status);
	}
	const expiresIn = Number(parsed.data.expires_in ?? 3600);
	if (!parsed.data.access_token || !Number.isFinite(expiresIn)) {
		throw describeTokenError(parsed.data, `Zoho ${context} failed`);
	}
	const now = input.now ?? Date.now();
	return {
		accessToken: parsed.data.access_token,
		refreshToken: parsed.data.refresh_token ?? null,
		expiresAt: now + Math.max(0, expiresIn * 1000 - ZOHO_TOKEN_SKEW_MS),
	} satisfies ZohoTokenSet;
}

export async function exchangeZohoGrantCode(
	input: ZohoAuthOptions & { grantCode: string; redirectUri?: string },
): Promise<ZohoTokenSet> {
	const body: Record<string, string> = {
		grant_type: "authorization_code",
		client_id: input.clientId,
		client_secret: input.clientSecret,
		// Grant codes are single-use and short-lived; a stray space from a copy/paste is the most
		// common failure, so it is trimmed here rather than at every call site.
		code: input.grantCode.trim(),
	};
	if (input.redirectUri) {
		body.redirect_uri = input.redirectUri;
	}
	return await requestToken(input, body, "token exchange");
}

const accountInfoSchema = z
	.object({
		Email: z.string().optional(),
		ZUID: z.union([z.string(), z.number()]).optional(),
		FirstName: z.string().optional(),
		LastName: z.string().optional(),
	})
	.passthrough();

export interface ZohoAccount {
	email: string | null;
	/** Zoho's own account id — *not* the Sprints user id a log entry carries. */
	zuid: string | null;
	displayName: string | null;
}

/**
 * Which Zoho account granted the tokens. Needs `AaaServer.profile.READ`; a token issued before that
 * scope was added answers `INVALID_OAUTHSCOPE`, which is reported rather than swallowed.
 */
export async function readZohoAccount(input: {
	hosts: ZohoHosts;
	accessToken: string;
	fetchImpl?: typeof globalThis.fetch;
}): Promise<ZohoAccount> {
	const fetchImpl = input.fetchImpl ?? globalThis.fetch;
	const response = await fetchImpl(`${input.hosts.accountsBase}/oauth/user/info`, {
		headers: { Authorization: `Zoho-oauthtoken ${input.accessToken}`, Accept: "application/json" },
		signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
	});
	const text = await response.text();
	if (text.includes("INVALID_OAUTHSCOPE")) {
		throw new ZohoSprintsError(
			"The token was issued without the AaaServer.profile.READ scope — authorise again.",
			"INVALID_OAUTHSCOPE",
			response.status,
		);
	}
	let payload: unknown = {};
	try {
		payload = text.length > 0 ? JSON.parse(text) : {};
	} catch {
		throw new ZohoSprintsError("Zoho user info returned a non-JSON response", null, response.status);
	}
	const parsed = accountInfoSchema.safeParse(payload);
	if (!parsed.success) {
		throw new ZohoSprintsError("Zoho user info returned an unexpected response", null, response.status);
	}
	const { Email, ZUID, FirstName, LastName } = parsed.data;
	const name = [FirstName, LastName].filter((part) => typeof part === "string" && part.length > 0).join(" ");
	return {
		email: Email ?? null,
		zuid: ZUID === undefined ? null : String(ZUID),
		displayName: name.length > 0 ? name : null,
	};
}

export async function refreshZohoAccessToken(input: ZohoAuthOptions & { refreshToken: string }): Promise<ZohoTokenSet> {
	const tokens = await requestToken(
		input,
		{
			grant_type: "refresh_token",
			client_id: input.clientId,
			client_secret: input.clientSecret,
			refresh_token: input.refreshToken,
		},
		"token refresh",
	);
	return { ...tokens, refreshToken: tokens.refreshToken ?? input.refreshToken };
}
