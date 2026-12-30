import { env } from "cloudflare:workers";
import * as cheerio from "cheerio";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "~/db/schema";
import type { QueueMessage } from "~/schema";
import { weFavKey, weImgKey } from "./constants";
import {
	imageSize,
	mimeType,
	safeFallbackFaviconMimeTypes,
	supportedImageMimeTypes,
	validateImageDimensions,
} from "./image.server";
import { optimizeImageBuffer } from "./image-optimization.server";
import { isSafePublicHttpUrl } from "./url";

const userAgent =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:158.0) Gecko/20100101 Firefox/158.0";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FETCH_TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FAVICON_BYTES = 1 * 1024 * 1024;

const readResponseBytesWithLimit = async (
	response: Response,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> => {
	const contentLength = response.headers.get("content-length");
	if (contentLength) {
		const declaredSize = Number(contentLength);
		if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
			await response.body?.cancel();
			throw new Error(
				`Response Content-Length (${declaredSize}) exceeds limit (${maxBytes})`,
			);
		}
	}

	if (!response.body) {
		return new Uint8Array(0);
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel();
				throw new Error(`Response body exceeds size limit (${maxBytes} bytes)`);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const result = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		result.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return result;
};

const unescapeHtml = (str: string) => {
	const $ = cheerio.load(str);
	return $("body").text();
};

const resolveSafeUrl = (
	raw: string | undefined,
	baseUrl: string,
): string | undefined => {
	if (!raw) return undefined;
	const cleaned = unescapeHtml(raw).trim();
	if (!cleaned) return undefined;
	try {
		const resolved = new URL(cleaned, baseUrl);
		if (!isSafePublicHttpUrl(resolved)) return undefined;
		return resolved.toString();
	} catch {
		return undefined;
	}
};

const safeFetch = async (
	inputUrl: string,
): Promise<{ response: Response; finalUrl: string }> => {
	let currentUrl = inputUrl;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		let parsed: URL;
		try {
			parsed = new URL(currentUrl);
		} catch {
			throw new Error(`Invalid URL: ${currentUrl}`);
		}
		if (!isSafePublicHttpUrl(parsed) || parsed.username || parsed.password) {
			throw new Error(`Blocked unsafe URL: ${currentUrl}`);
		}

		const response = await fetch(parsed.toString(), {
			headers: {
				"User-Agent": userAgent,
			},
			redirect: "manual",
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});

		if (REDIRECT_STATUSES.has(response.status)) {
			const location = response.headers.get("location");
			if (!location) {
				return { response, finalUrl: currentUrl };
			}
			await response.body?.cancel();
			if (hop === MAX_REDIRECTS) {
				throw new Error(`Too many redirects for URL: ${inputUrl}`);
			}
			currentUrl = new URL(location, parsed).toString();
			continue;
		}

		return { response, finalUrl: currentUrl };
	}

	throw new Error(`Too many redirects for URL: ${inputUrl}`);
};

const parseHtmlEntities = async (url: string, response: Response) => {
	const urlObj = new URL(url);
	const defaultFavicon = `${urlObj.origin}/favicon.ico`;

	const resp = {
		title: url,
		description: undefined as string | undefined,
		image: undefined as string | undefined,
		favicon: defaultFavicon,
	};

	const htmlBytes = await readResponseBytesWithLimit(response, MAX_HTML_BYTES);

	const res = new HTMLRewriter()
		.on("meta", {
			element(el) {
				const property = el.getAttribute("property");
				const name = el.getAttribute("name");
				const content = el.getAttribute("content");
				switch (property) {
					case "og:title":
						if (resp.title === url) resp.title = content ?? url;
						break;
					case "og:description":
						resp.description ??= content ?? undefined;
						break;
					case "og:image":
						resp.image ??= content ?? undefined;
						break;
				}
				switch (name) {
					case "title":
						if (resp.title === url) resp.title = content ?? url;
						break;
					case "description":
						resp.description ??= content ?? undefined;
						break;
					case "image":
						resp.image ??= content ?? undefined;
						break;
				}
			},
		})
		.on("link", {
			element(el) {
				const rel = el.getAttribute("rel");
				const href = el.getAttribute("href");
				if (rel === "icon" || rel === "shortcut icon")
					resp.favicon = href ?? defaultFavicon;
			},
		})
		.transform(
			new Response(htmlBytes, {
				headers: {
					"Content-Type": response.headers.get("content-type") ?? "text/html",
				},
			}),
		);

	await res.text();

	// もし og:title がなかったら title タグから取得する
	if (resp.title === url) {
		const htmlText = new TextDecoder().decode(htmlBytes);
		const $ = cheerio.load(htmlText);
		const titleTag = $("title").first();
		if (titleTag.length > 0) {
			resp.title = titleTag.text() || url;
		}
	}

	resp.title = unescapeHtml(resp.title);
	resp.description = resp.description
		? // タグが含まれているかもなので 2 回 unescape する
			unescapeHtml(unescapeHtml(resp.description))
		: undefined;
	resp.image = resolveSafeUrl(resp.image, url);
	resp.favicon =
		resolveSafeUrl(resp.favicon, url) ??
		resolveSafeUrl(defaultFavicon, url) ??
		"";

	return resp;
};

export const ogCrawler = async (hash: string) => {
	const db = drizzle(env.DB, { schema });

	const item = await db.query.og.findFirst({
		where: (og, { eq }) => eq(og.hash, hash),
	});

	if (!item) {
		throw new Error(`Item with hash ${hash} not found`);
	}

	console.log("Fetching OG data for URL:", item.url);

	const res: Partial<typeof item> = {
		fetchedAt: new Date(),
	};

	const que = env.OG_QUEUE as Queue<QueueMessage>;

	try {
		const { response, finalUrl } = await safeFetch(item.url);

		res.lastCrawlStatus = response.status;

		if (!response.ok) {
			await response.body?.cancel();
			return; // Memo: finally は early return しても実行される
		}

		const parsed = await parseHtmlEntities(finalUrl, response);
		res.title = parsed.title;
		res.description = parsed.description;

		if (parsed.image) {
			console.log("Fetching OG image:", parsed.image);
			const { response: imgRes } = await safeFetch(parsed.image);
			if (imgRes.ok) {
				const key = weImgKey(hash);
				const u8buf = await readResponseBytesWithLimit(imgRes, MAX_IMAGE_BYTES);
				const mime = await mimeType(u8buf);

				if (supportedImageMimeTypes.includes(mime ?? "")) {
					const siz = validateImageDimensions(imageSize(u8buf));
					res.originalImageWidth = siz.width;

					if (mime === "image/svg+xml") {
						const opt = await optimizeImageBuffer(u8buf, siz.width, siz.height);
						await env.OG_BUCKET.put(key, opt.data, {
							httpMetadata: {
								contentType: opt.contentType,
							},
						});
					} else {
						await env.OG_BUCKET.put(key, u8buf, {
							httpMetadata: {
								contentType: mime,
							},
						});
					}

					// Twitter, Facebook などは 1200x628 なので ÷4 して 300x157 から開始したい
					for (let i = 300; i <= 1200; i += 300) {
						if (i <= siz.width) {
							await que.send({
								type: "img-opt",
								hash,
								width: i,
								height: Math.ceil((i / siz.width) * siz.height),
							});
							console.log("Enqueued image optimization for width:", i);
						}
					}
				}
			} else {
				await imgRes.body?.cancel();
			}
		}
		if (parsed.favicon) {
			console.log("Fetching favicon:", parsed.favicon);
			const { response: favRes } = await safeFetch(parsed.favicon);
			if (favRes.ok) {
				const key = weFavKey(hash);
				const u8buf = await readResponseBytesWithLimit(
					favRes,
					MAX_FAVICON_BYTES,
				);
				const mime = await mimeType(u8buf);
				if (
					supportedImageMimeTypes.includes(mime ?? "") ||
					safeFallbackFaviconMimeTypes.includes(mime ?? "")
				) {
					try {
						const opt = await optimizeImageBuffer(u8buf, 32, 32);
						if (opt) {
							await env.OG_BUCKET.put(key, opt.data, {
								httpMetadata: {
									contentType: opt.contentType,
								},
							});
						}
					} catch (err) {
						console.error("Favicon optimization failed:", err);
						// svg 除く画像であればそのまま保存する
						if (safeFallbackFaviconMimeTypes.includes(mime ?? "")) {
							await env.OG_BUCKET.put(key, u8buf, {
								httpMetadata: {
									contentType: mime,
								},
							});
						}
					}
				}
			} else {
				await favRes.body?.cancel();
			}
		}
	} catch (err) {
		console.error(err);
		res.lastCrawlStatus = -1;
	} finally {
		await db
			.update(schema.og)
			.set(res)
			.where(eq(schema.og.hash, hash))
			.run()
			.catch(console.error);
		console.log("OG data fetch completed:", item.url, res);
	}
};
