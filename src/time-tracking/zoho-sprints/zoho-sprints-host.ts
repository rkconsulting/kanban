// Where one Zoho data centre lives.
//
// Zoho runs fully separate regional deployments: an account created on `.eu` cannot be reached on
// `.com`, and the OAuth token is issued by the accounts host of that same region. Both hosts move
// together, so they are derived from one small enum rather than configured separately — a wrong
// pair is the classic "INVALID_TOKEN on a token that works in the browser" bug.
import type { ZohoDataCenter } from "../../core/api-contract";

export interface ZohoHosts {
	/** OAuth: `/oauth/v2/auth`, `/oauth/v2/token`, `/oauth/user/info`. */
	accountsBase: string;
	/** Sprints API root, including the `/zsapi` segment every path hangs off. */
	sprintsApiBase: string;
}

const HOST_SUFFIX: Record<ZohoDataCenter, string> = {
	com: "zoho.com",
	eu: "zoho.eu",
	in: "zoho.in",
	jp: "zoho.jp",
	au: "zoho.com.au",
	ca: "zoho.ca",
	sa: "zoho.sa",
	cn: "zoho.com.cn",
};

export function resolveZohoHosts(dataCenter: ZohoDataCenter): ZohoHosts {
	const suffix = HOST_SUFFIX[dataCenter];
	return {
		accountsBase: `https://accounts.${suffix}`,
		sprintsApiBase: `https://sprintsapi.${suffix}/zsapi`,
	};
}

/** The console where the OAuth app is registered, per data centre. */
export function resolveZohoApiConsoleUrl(dataCenter: ZohoDataCenter): string {
	return `https://api-console.${HOST_SUFFIX[dataCenter]}`;
}
