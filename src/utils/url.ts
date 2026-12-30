import ipaddr from "ipaddr.js";

const isPrivateOrReservedHost = (hostname: string): boolean => {
	const host = hostname.toLowerCase().replace(/\.+$/, "");
	if (!host) return true;

	if (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal")
	) {
		return true;
	}

	const bareHost =
		host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

	if (ipaddr.isValid(bareHost)) {
		return ipaddr.process(bareHost).range() !== "unicast";
	}

	return false;
};

export const isSafePublicHttpUrl = (input: string | URL): boolean => {
	let parsed: URL;
	try {
		parsed = input instanceof URL ? input : new URL(input);
	} catch {
		return false;
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return false;
	}

	if (isPrivateOrReservedHost(parsed.hostname)) {
		return false;
	}

	return true;
};
