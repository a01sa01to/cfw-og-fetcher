import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import normalizeUrl from "normalize-url";
import * as v from "valibot";
import * as schema from "~/db/schema";
import { cfAccessAuthMiddleware } from "~/middlewares/cf-access";
import { absUrlSchema, hashSchema, type QueueMessage } from "~/schema";
import { OG_IMAGE_WIDTHS, weFavKey, weImgKey } from "~/utils/constants";
import { generateHash } from "~/utils/hash";

export const getAllData = createServerFn()
	.middleware([cfAccessAuthMiddleware])
	.handler(async () => {
		const db = drizzle(env.DB, { schema });
		return db.query.og.findMany({
			columns: {
				hash: true,
				url: true,
				title: true,
				createdAt: true,
				fetchedAt: true,
				lastCrawlStatus: true,
				lastReference: true,
			},
			orderBy: (og, { desc }) => [desc(og.fetchedAt)],
		});
	});

export const getAllData$$key = (): unknown[] => ["admin", "we", "all"];

export const getDataByHash = createServerFn()
	.middleware([cfAccessAuthMiddleware])
	.validator((data) => v.parse(hashSchema, data))
	.handler(async ({ data }) => {
		const db = drizzle(env.DB, { schema });
		const result = await db.query.og.findFirst({
			where: (og, { eq }) => eq(og.hash, data),
		});
		return result;
	});

export const getDataByHash$$key = (hash: string): unknown[] => [
	"admin",
	"we",
	hash,
];

export const createNewData = createServerFn({ method: "POST" })
	.middleware([cfAccessAuthMiddleware])
	.validator((data) => v.parse(absUrlSchema, data))
	.handler(async ({ data }) => {
		const url = normalizeUrl(data, {
			defaultProtocol: "https",
			normalizeProtocol: true,
			stripAuthentication: true,
			stripHash: true,
			stripWWW: false,
			sortQueryParameters: true,
		});

		const db = drizzle(env.DB, { schema });

		const existing = await db.query.og.findFirst({
			where: (og, { eq }) => eq(og.url, url),
		});
		if (existing) {
			return { alreadyExists: true, url };
		}

		const now = new Date();
		const result = await db.insert(schema.og).values({
			hash: await generateHash(url),
			url,
			title: null,
			description: null,
			createdAt: now,
			fetchedAt: null,
			lastReference: null,
			lastCrawlStatus: null,
		});
		if (!result.success) {
			console.error("Insert failed:", result.error);
			throw new Error(`Insert failed: ${result.error}`);
		}
		return { alreadyExists: false, url };
	});

export const deleteDataByHash = createServerFn({ method: "POST" })
	.middleware([cfAccessAuthMiddleware])
	.validator((data) => v.parse(hashSchema, data))
	.handler(async ({ data }) => {
		const db = drizzle(env.DB, { schema });

		const result = await db
			.delete(schema.og)
			.where(eq(schema.og.hash, data))
			.run();

		if (!result.success) {
			console.error("Delete failed:", result.error);
			throw new Error(`Delete failed: ${result.error}`);
		}

		await env.OG_BUCKET.delete([
			weImgKey(data),
			...OG_IMAGE_WIDTHS.map((width) => `${weImgKey(data)}/${width}`),
			weFavKey(data),
		]).catch(console.error);

		return { hash: data };
	});

export const fetchDataByHash = createServerFn({ method: "POST" })
	.middleware([cfAccessAuthMiddleware])
	.validator((data) => v.parse(hashSchema, data))
	.handler(async ({ data }) => {
		const que = env.OG_QUEUE as Queue<QueueMessage>;
		await que.send({ type: "fetch", hash: data }).catch(console.error);
	});
