// Runtime-facing handlers for the Zoho Sprints connection and for publishing a task's time report.
//
// Same split as `time-tracking-api`: this module owns the wiring (which file, which token, which
// client) while the decisions live in `src/time-tracking/zoho-sprints/`. Publishing returns a named
// outcome instead of throwing, because "rate limited" and "choose an item first" are different things
// to tell the user; only a picker failing is an error.
import type {
	RuntimeZohoPublishRequest,
	RuntimeZohoPublishResponse,
	ZohoSprintsAuthorizeUrl,
	ZohoSprintsConnection,
	ZohoSprintsConnectionSaveRequest,
	ZohoSprintsConnectRequest,
	ZohoSprintsConnectResponse,
} from "../core/api-contract";
import {
	buildZohoAuthorizeUrl,
	exchangeZohoGrantCode,
	readZohoAccount,
} from "../time-tracking/zoho-sprints/zoho-sprints-auth";
import { resolveZohoHosts } from "../time-tracking/zoho-sprints/zoho-sprints-host";
import { publishTaskTimeToZohoSprints } from "../time-tracking/zoho-sprints/zoho-sprints-publish";
import type { ZohoSprintsRuntimeOptions } from "../time-tracking/zoho-sprints/zoho-sprints-runtime";
import { createZohoSprintsRuntime } from "../time-tracking/zoho-sprints/zoho-sprints-runtime";
import {
	saveZohoSprintsSettings,
	saveZohoSprintsTokens,
	toZohoSprintsConnection,
} from "../time-tracking/zoho-sprints/zoho-sprints-settings";

export interface ZohoSprintsScope {
	workspaceId: string;
	workspacePath: string;
}

export interface ZohoSprintsApi {
	getConnection(): Promise<ZohoSprintsConnection>;
	saveConnection(input: ZohoSprintsConnectionSaveRequest): Promise<ZohoSprintsConnection>;
	getAuthorizeUrl(): Promise<ZohoSprintsAuthorizeUrl>;
	connect(input: ZohoSprintsConnectRequest): Promise<ZohoSprintsConnectResponse>;
	publish(scope: ZohoSprintsScope, input: RuntimeZohoPublishRequest): Promise<RuntimeZohoPublishResponse>;
}

export type ZohoSprintsApiOptions = ZohoSprintsRuntimeOptions;

export function createZohoSprintsApi(options: ZohoSprintsApiOptions = {}): ZohoSprintsApi {
	const runtime = createZohoSprintsRuntime(options);
	const fetchOptions = options.fetchImpl ? { fetchImpl: options.fetchImpl } : {};

	return {
		async getConnection() {
			return toZohoSprintsConnection(runtime.settings());
		},

		async saveConnection(input) {
			const saved = await saveZohoSprintsSettings(
				{
					...(input.dataCenter === undefined ? {} : { dataCenter: input.dataCenter }),
					...(input.clientId === undefined ? {} : { clientId: input.clientId }),
					...(input.clientSecret === undefined ? {} : { clientSecret: input.clientSecret }),
					...(input.teamId === undefined ? {} : { teamId: input.teamId }),
					...(input.teamName === undefined ? {} : { teamName: input.teamName }),
					...(input.userId === undefined ? {} : { userId: input.userId }),
					...(input.userName === undefined ? {} : { userName: input.userName }),
				},
				runtime.settingsPath,
			);
			return toZohoSprintsConnection(saved);
		},

		async getAuthorizeUrl() {
			const settings = runtime.settings();
			if (!settings.clientId) {
				return { url: null, error: "Save the client ID first." };
			}
			// No redirect URI on purpose: the account cannot be reached from the internet, so the
			// user copies the grant code out of the address bar of the page Zoho fails to load.
			return {
				url: buildZohoAuthorizeUrl({
					hosts: resolveZohoHosts(settings.dataCenter),
					clientId: settings.clientId,
				}),
				error: null,
			};
		},

		async connect(input) {
			const settings = runtime.settings();
			const connection = toZohoSprintsConnection(settings);
			if (!settings.clientId || !settings.clientSecret) {
				return { ok: false, connection, error: "Save the client ID and secret first." };
			}
			const hosts = resolveZohoHosts(settings.dataCenter);
			try {
				const tokens = await exchangeZohoGrantCode({
					hosts,
					clientId: settings.clientId,
					clientSecret: settings.clientSecret,
					grantCode: input.grantCode,
					...fetchOptions,
				});
				const account = await readZohoAccount({ hosts, accessToken: tokens.accessToken, ...fetchOptions });
				await saveZohoSprintsTokens(tokens, runtime.settingsPath);
				const saved = await saveZohoSprintsSettings({ accountEmail: account.email }, runtime.settingsPath);
				return { ok: true, connection: toZohoSprintsConnection(saved), error: null };
			} catch (error) {
				const current = toZohoSprintsConnection(runtime.settings());
				return {
					ok: false,
					connection: current,
					error: error instanceof Error ? error.message : "Zoho authorisation failed.",
				};
			}
		},

		async publish(scope, input) {
			return await publishTaskTimeToZohoSprints({
				workspaceId: scope.workspaceId,
				workspacePath: scope.workspacePath,
				taskId: input.taskId,
				...(input.billable === undefined ? {} : { billable: input.billable }),
				...(input.dryRun === undefined ? {} : { dryRun: input.dryRun }),
				settingsPath: runtime.settingsPath,
				mappingsPath: runtime.mappingsPath,
				...fetchOptions,
			});
		},
	};
}
