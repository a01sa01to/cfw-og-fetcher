import { env } from "cloudflare:workers";
import { createMiddleware } from "@tanstack/react-start";
import { createRemoteJWKSet, jwtVerify } from "jose";

export const cfAccessAuthMiddleware = createMiddleware({
	type: "request",
}).server(async ({ request, next }) => {
	const url = new URL(request.url);
	if (url.hostname === "localhost") return next();

	// ref: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
	if (!env.CF_ACCESS_AUD) {
		return new Response("Missing required audience", {
			status: 403,
			headers: { "Content-Type": "text/plain" },
		});
	}

	const token = request.headers.get("cf-access-jwt-assertion");
	if (!token) {
		return new Response("Missing required CF Access JWT", {
			status: 403,
			headers: { "Content-Type": "text/plain" },
		});
	}

	const teamDomain = "https://a01sa01to.cloudflareaccess.com";

	try {
		const JWKS = createRemoteJWKSet(
			new URL(`${teamDomain}/cdn-cgi/access/certs`),
		);

		// validate
		await jwtVerify(token, JWKS, {
			issuer: teamDomain,
			audience: env.CF_ACCESS_AUD,
		});

		// ok
		return next();
	} catch (error) {
		// failed
		const message = error instanceof Error ? error.message : "Unknown error";
		return new Response(`Invalid token: ${message}`, {
			status: 403,
			headers: { "Content-Type": "text/plain" },
		});
	}
});
