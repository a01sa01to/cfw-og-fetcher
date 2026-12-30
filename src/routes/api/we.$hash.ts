import { env, waitUntil } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "~/db/schema";
import { hashSchema, type OgApiResponse } from "~/schema";

const LAST_REFERENCE_UPDATE_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export const Route = createFileRoute("/api/we/$hash")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const { hash } = params;

				const headers = new Headers();
				headers.set("Access-Control-Allow-Origin", "*");

				const parsed = v.safeParse(hashSchema, hash);
				if (!parsed.success) {
					headers.set("Cache-Control", "no-store");
					return Response.json(
						{ error: "Invalid hash format" },
						{ status: 400, headers },
					);
				}

				const db = drizzle(env.DB, { schema });
				const item = await db.query.og.findFirst({
					where: (og, { eq }) => eq(og.hash, hash),
					columns: {
						url: true,
						title: true,
						description: true,
						originalImageWidth: true,
						lastReference: true,
					},
				});

				if (!item) {
					headers.set("Cache-Control", "no-store");
					return Response.json(
						{ error: "Not found" },
						{ status: 404, headers },
					);
				}

				const { lastReference, ...responseBody } = item;
				const body = responseBody satisfies OgApiResponse;

				const now = new Date();
				if (
					!lastReference ||
					now.getTime() - lastReference.getTime() >=
						LAST_REFERENCE_UPDATE_INTERVAL_MS
				) {
					waitUntil(
						db
							.update(schema.og)
							.set({ lastReference: now })
							.where(eq(schema.og.hash, hash))
							.catch(console.error),
					);
				}

				headers.set("Cache-Control", "public, max-age=86400, s-maxage=86400");
				return Response.json(body, { status: 200, headers });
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
