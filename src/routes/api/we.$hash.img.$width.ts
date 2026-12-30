import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";
import { NotFoundSvg } from "~/components/NotFoundSvg";
import { hashSchema } from "~/schema";
import { weImgKey } from "~/utils/constants";

export const Route = createFileRoute("/api/we/$hash/img/$width")({
	server: {
		handlers: {
			GET: async ({ params, request }) => {
				const { hash, width } = params;

				const headers = new Headers();
				headers.set("Access-Control-Allow-Origin", "*");
				headers.set("Content-Security-Policy", "default-src 'none'; sandbox");

				const parsed = v.safeParse(hashSchema, hash);
				if (!parsed.success) {
					headers.set("Cache-Control", "no-store");
					return new Response("Invalid hash format", { status: 400, headers });
				}

				const parsedWidth = v.safeParse(
					v.pipe(
						v.string(),
						v.digits(),
						v.toNumber(),
						v.integer(),
						v.check((n) => n > 0 && n % 300 === 0),
					),
					width,
				);
				if (!parsedWidth.success) {
					headers.set("Cache-Control", "no-store");
					return new Response("Invalid width format", { status: 400, headers });
				}

				const key = `${weImgKey(hash)}/${parsedWidth.output}`;
				const obj = await env.OG_BUCKET.get(key, {
					onlyIf: request.headers,
				});

				if (obj === null) {
					headers.set("Content-Type", "image/svg+xml");
					headers.set("Cache-Control", "no-store");
					return new Response(NotFoundSvg, {
						status: 404,
						headers,
					});
				}

				if (!("body" in obj)) {
					const isNotModified =
						!request.headers.has("if-match") &&
						!request.headers.has("if-unmodified-since") &&
						(request.headers.has("if-none-match") ||
							request.headers.has("if-modified-since"));
					headers.set("ETag", obj.httpEtag);
					headers.set(
						"Cache-Control",
						isNotModified
							? "public, max-age=86400, s-maxage=86400"
							: "no-store",
					);
					return new Response(null, {
						status: isNotModified ? 304 : 412,
						headers,
					});
				}

				obj.writeHttpMetadata(headers);
				headers.set("ETag", obj.httpEtag);
				headers.set("Cache-Control", "public, max-age=86400, s-maxage=86400");

				return new Response(obj.body, {
					status: 200,
					headers,
				});
			},
			OPTIONS: () => {
				const headers = new Headers();
				headers.set("Access-Control-Allow-Origin", "*");
				headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
				headers.set("Access-Control-Allow-Headers", "Content-Type");
				headers.set("Access-Control-Max-Age", "86400");

				return new Response(null, {
					status: 204,
					headers,
				});
			},
			ANY: () => {
				const headers = new Headers();
				headers.set("Access-Control-Allow-Origin", "*");
				return new Response("Method Not Allowed", {
					status: 405,
					headers,
				});
			},
		},
	},
});
