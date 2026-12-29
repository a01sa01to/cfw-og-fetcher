import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  accountId: "5741b1103c25c7a9e5fc1baa45a22584",
	worker: {
		name: "og-fetcher",
		compatibilityDate: "2026-12-10",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "src/server.ts",
		observability: {
			enabled: true,
		},
		triggers: [
			triggers.queue({
        // CPU time が timeout しかねないので 1 件ずつ処理
				maxBatchSize: 1,
				name: "og-queue",
			}),
		],
		env: {
			DB: bindings.d1({
				name: "og-data",
				id: "31a4e50f-c519-40ac-93cf-348129e41179",
			}),
			OG_BUCKET: bindings.r2({
				name: "og-img",
			}),
			OG_QUEUE: bindings.queue({
				name: "og-queue",
			}),
      CF_ACCESS_AUD: bindings.secret()
		},
	},
});
