// The bits both runtime surfaces need: where the files are, whether we are connected, and a client
// whose access token is refreshed on demand.
//
// It exists so the connection/publish handlers and the picker handlers do not each grow their own
// copy of the token ladder — the same token cached twice is the classic way to hit the 30 calls per
// minute budget with refreshes alone.

import { refreshZohoAccessToken } from "./zoho-sprints-auth";
import type { ZohoSprintsClient } from "./zoho-sprints-client";
import { createZohoSprintsClient } from "./zoho-sprints-client";
import { resolveZohoHosts } from "./zoho-sprints-host";
import { resolveZohoSprintsMappingsPath } from "./zoho-sprints-mappings";
import type { ZohoSprintsSettings } from "./zoho-sprints-settings";
import {
	hasFreshZohoAccessToken,
	loadZohoSprintsSettings,
	resolveZohoSprintsSettingsPath,
	saveZohoSprintsTokens,
} from "./zoho-sprints-settings";

export const ZOHO_NOT_CONNECTED_MESSAGE = "Connect Zoho Sprints in Settings → Time tracking first.";

export interface ZohoSprintsRuntimeOptions {
	fetchImpl?: typeof globalThis.fetch;
	/** Test seams; the defaults resolve to `~/.cline/kanban/`. */
	settingsPath?: string;
	mappingsPath?: string;
}

export interface ZohoSprintsRuntime {
	settingsPath: string;
	mappingsPath: string;
	/** The stored settings, connected or not — for the readout the browser shows. */
	settings(): ZohoSprintsSettings;
	/** The stored settings, refusing when the connection is incomplete. */
	requireSettings(): ZohoSprintsSettings;
	withClient<T>(run: (client: ZohoSprintsClient, settings: ZohoSprintsSettings) => Promise<T>): Promise<T>;
}

export function createZohoSprintsRuntime(options: ZohoSprintsRuntimeOptions = {}): ZohoSprintsRuntime {
	const settingsPath = options.settingsPath ?? resolveZohoSprintsSettingsPath();
	const mappingsPath = options.mappingsPath ?? resolveZohoSprintsMappingsPath();
	const fetchOptions = options.fetchImpl ? { fetchImpl: options.fetchImpl } : {};

	const settings = () => loadZohoSprintsSettings(settingsPath);

	function requireSettings(): ZohoSprintsSettings {
		const current = settings();
		if (!current.clientId || !current.clientSecret || !current.refreshToken) {
			throw new Error(ZOHO_NOT_CONNECTED_MESSAGE);
		}
		return current;
	}

	async function withClient<T>(
		run: (client: ZohoSprintsClient, settings: ZohoSprintsSettings) => Promise<T>,
	): Promise<T> {
		const current = requireSettings();
		let accessToken = current.accessToken;
		if (!hasFreshZohoAccessToken(current)) {
			const tokens = await refreshZohoAccessToken({
				hosts: resolveZohoHosts(current.dataCenter),
				clientId: current.clientId ?? "",
				clientSecret: current.clientSecret ?? "",
				refreshToken: current.refreshToken ?? "",
				...fetchOptions,
			});
			await saveZohoSprintsTokens(tokens, settingsPath);
			accessToken = tokens.accessToken;
		}
		const client = createZohoSprintsClient({
			sprintsApiBase: resolveZohoHosts(current.dataCenter).sprintsApiBase,
			accessToken: accessToken ?? "",
			...fetchOptions,
		});
		return await run(client, current);
	}

	return { settingsPath, mappingsPath, settings, requireSettings, withClient };
}
