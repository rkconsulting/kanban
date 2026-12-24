import { describe, expect, it } from "vitest";

import {
	buildZohoAuthorizeUrl,
	exchangeZohoGrantCode,
	readZohoAccount,
	refreshZohoAccessToken,
	ZOHO_TOKEN_SKEW_MS,
	ZohoSprintsError,
} from "../../../src/time-tracking/zoho-sprints/zoho-sprints-auth";
import { resolveZohoHosts } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-host";
import { createZohoFetchStub } from "./zoho-sprints-harness";

const hosts = resolveZohoHosts("eu");
const credentials = { hosts, clientId: "cid", clientSecret: "secret" };

describe("the authorization URL", () => {
	it("asks for the timesheet scopes, offline, with consent", () => {
		const url = new URL(buildZohoAuthorizeUrl(credentials));
		expect(`${url.origin}${url.pathname}`).toBe("https://accounts.zoho.eu/oauth/v2/auth");
		const scope = url.searchParams.get("scope") ?? "";
		expect(scope).toContain("ZohoSprints.timesheets.CREATE");
		expect(scope).toContain("ZohoSprints.timesheets.READ");
		expect(scope).toContain("ZohoSprints.timesheets.DELETE");
		expect(scope).toContain("AaaServer.profile.READ");
		expect(url.searchParams.get("access_type")).toBe("offline");
		expect(url.searchParams.get("prompt")).toBe("consent");
		expect(url.searchParams.get("response_type")).toBe("code");
	});

	it("sends no redirect URI unless one is configured, because none can be reached", () => {
		expect(new URL(buildZohoAuthorizeUrl(credentials)).searchParams.get("redirect_uri")).toBeNull();
		expect(
			new URL(buildZohoAuthorizeUrl({ ...credentials, redirectUri: "http://localhost:8000/cb" })).searchParams.get(
				"redirect_uri",
			),
		).toBe("http://localhost:8000/cb");
	});
});

describe("the grant exchange", () => {
	it("posts the code form-encoded and takes a minute off the expiry", async () => {
		const stub = createZohoFetchStub(() => ({
			body: { access_token: "at", refresh_token: "rt", expires_in: 3600 },
		}));
		const tokens = await exchangeZohoGrantCode({
			...credentials,
			grantCode: "  code  ",
			fetchImpl: stub.fetchImpl,
			now: 1_000_000,
		});
		expect(tokens).toEqual({
			accessToken: "at",
			refreshToken: "rt",
			expiresAt: 1_000_000 + 3_600_000 - ZOHO_TOKEN_SKEW_MS,
		});
		const request = stub.requests[0];
		expect(request?.url.toString()).toBe("https://accounts.zoho.eu/oauth/v2/token");
		expect(request?.contentType).toContain("application/x-www-form-urlencoded");
		// The pasted code is trimmed: a trailing newline from a copy/paste is the common failure.
		expect(stub.lastForm()).toMatchObject({
			grant_type: "authorization_code",
			client_id: "cid",
			client_secret: "secret",
			code: "code",
		});
	});

	it("reports Zoho's own description instead of a generic failure", async () => {
		const stub = createZohoFetchStub(() => ({
			body: { error: "invalid_code", error_description: "Invalid oauth code" },
		}));
		const failure = exchangeZohoGrantCode({ ...credentials, grantCode: "x", fetchImpl: stub.fetchImpl });
		await expect(failure).rejects.toBeInstanceOf(ZohoSprintsError);
		await expect(failure).rejects.toMatchObject({ code: "invalid_code", message: "Invalid oauth code" });
	});

	it("fails closed on a 200 that carries no token at all", async () => {
		const stub = createZohoFetchStub(() => ({ body: {} }));
		await expect(
			exchangeZohoGrantCode({ ...credentials, grantCode: "x", fetchImpl: stub.fetchImpl }),
		).rejects.toMatchObject({ name: "ZohoSprintsError" });
	});
});

describe("refreshing", () => {
	it("keeps the stored refresh token when Zoho does not send a new one", async () => {
		const stub = createZohoFetchStub(() => ({ body: { access_token: "at2", expires_in: 3600 } }));
		const tokens = await refreshZohoAccessToken({
			...credentials,
			refreshToken: "rt-old",
			fetchImpl: stub.fetchImpl,
			now: 0,
		});
		expect(tokens.accessToken).toBe("at2");
		expect(tokens.refreshToken).toBe("rt-old");
	});

	it("replaces it when Zoho rotates it", async () => {
		const stub = createZohoFetchStub(() => ({
			body: { access_token: "at2", refresh_token: "rt-new", expires_in: 3600 },
		}));
		const tokens = await refreshZohoAccessToken({
			...credentials,
			refreshToken: "rt-old",
			fetchImpl: stub.fetchImpl,
		});
		expect(tokens.refreshToken).toBe("rt-new");
	});
});

describe("the granting account", () => {
	it("reads the email and the display name", async () => {
		const stub = createZohoFetchStub(() => ({ body: { Email: "me@example.com", FirstName: "Rob", LastName: "K" } }));
		await expect(readZohoAccount({ hosts, accessToken: "at", fetchImpl: stub.fetchImpl })).resolves.toEqual({
			email: "me@example.com",
			zuid: null,
			displayName: "Rob K",
		});
		expect(stub.requests[0]?.url.toString()).toBe("https://accounts.zoho.eu/oauth/user/info");
	});

	it("names a missing profile scope instead of reporting an empty account", async () => {
		const stub = createZohoFetchStub(() => ({
			status: 401,
			body: { error: "INVALID_OAUTHSCOPE" },
		}));
		await expect(readZohoAccount({ hosts, accessToken: "at", fetchImpl: stub.fetchImpl })).rejects.toMatchObject({
			code: "INVALID_OAUTHSCOPE",
		});
	});
});
