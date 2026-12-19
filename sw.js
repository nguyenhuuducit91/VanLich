(function worker(version, shell) {
	const STATIC = `vl-static-${version}`;
	const PAGES = `vl-pages-${version}`;
	const ASSETS = `vl-assets-${version}`;
	const CURRENT = [
		STATIC,
		PAGES,
		ASSETS
	];
	const MAX_PAGES = 80;
	const MAX_ASSETS = 300;
	const sw = self;
	const trim = async (name, max) => {
		const c = await caches.open(name);
		const keys = await c.keys();
		for (let i = 0; i < keys.length - max; i += 1) await c.delete(keys[i]);
	};
	/** Response bị chuyển hướng không dùng được cho điều hướng: tạo bản sạch trước khi lưu. */
	const clean = async (res) => res.redirected ? new Response(await res.blob(), {
		status: res.status,
		statusText: res.statusText,
		headers: res.headers
	}) : res;
	sw.addEventListener("install", (e) => {
		e.waitUntil(caches.open(STATIC).then((c) => c.addAll(shell.map((u) => new Request(u, { cache: "reload" })))).then(() => sw.skipWaiting()));
	});
	sw.addEventListener("activate", (e) => {
		e.waitUntil((async () => {
			for (const k of await caches.keys()) if (!CURRENT.includes(k)) await caches.delete(k);
			await sw.registration.navigationPreload?.enable().catch(() => void 0);
			await sw.clients.claim();
		})());
	});
	const page = async (e) => {
		const req = e.request;
		try {
			const res = await e.preloadResponse ?? await fetch(req, { cache: "no-cache" });
			if (res.ok && res.type === "basic") {
				const copy = await clean(res.clone());
				caches.open(PAGES).then((c) => c.put(req.url.split("#")[0], copy)).then(() => trim(PAGES, MAX_PAGES));
			}
			return res;
		} catch {
			const pages = await caches.open(PAGES);
			return await pages.match(req) ?? await pages.match(req, { ignoreSearch: true }) ?? await caches.match(req) ?? await caches.match("/offline") ?? Response.error();
		}
	};
	const cacheFirst = async (req) => {
		const hit = await caches.match(req);
		if (hit) return hit;
		const res = await fetch(req);
		if (res.ok) {
			const copy = res.clone();
			caches.open(ASSETS).then((c) => c.put(req, copy));
		}
		return res;
	};
	const swr = async (e) => {
		const req = e.request;
		const hit = await caches.match(req);
		const net = fetch(req).then(async (res) => {
			if (res.ok && res.type === "basic") {
				await (await caches.open(ASSETS)).put(req, res.clone());
				await trim(ASSETS, MAX_ASSETS);
			}
			return res;
		}).catch(() => void 0);
		e.waitUntil(net);
		return hit ?? await net ?? Response.error();
	};
	sw.addEventListener("fetch", (e) => {
		const req = e.request;
		if (req.method !== "GET") return;
		const url = new URL(req.url);
		if (url.origin !== sw.location.origin || url.pathname === "/sw.js") return;
		if (req.mode === "navigate") return e.respondWith(page(e));
		if (/^\/(_astro|fonts)\//.test(url.pathname) || url.pathname === "/fa.svg") return e.respondWith(cacheFirst(req));
		e.respondWith(swr(e));
	});
	/** Trang gửi danh sách tài nguyên đang dùng (sau lần đầu đăng ký) để xem lại được khi mất mạng. */
	sw.addEventListener("message", (e) => {
		if (e.data?.type !== "cache-urls" || !Array.isArray(e.data.urls)) return;
		e.waitUntil((async () => {
			const [pages, assets] = await Promise.all([caches.open(PAGES), caches.open(ASSETS)]);
			for (const u of e.data.urls) {
				const url = new URL(u, sw.location.href);
				if (url.origin !== sw.location.origin || await caches.match(url.href)) continue;
				await (!/\.[a-z0-9]+$/i.test(url.pathname) || url.pathname.endsWith(".html") ? pages : assets).add(url.href).catch(() => void 0);
			}
		})());
	});
})("mxul55zw", ["/","/offline","/fa.svg","/manifest.webmanifest","/brand/logo.svg","/brand/icon-192.png"]);
