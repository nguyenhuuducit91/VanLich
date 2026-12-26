(function worker(version, shell, due) {
	const STATIC = `vl-static-${version}`;
	const PAGES = `vl-pages-${version}`;
	const ASSETS = `vl-assets-${version}`;
	/** Dữ liệu của người dùng (lịch nhắc): giữ qua các phiên bản. */
	const USER = "vl-user";
	const SCHEDULE = "/__vl/nhac.json";
	const CURRENT = [
		STATIC,
		PAGES,
		ASSETS,
		USER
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
	/** Ngày (ISO) và giờ hiện tại theo giờ Việt Nam. */
	const vnNow = () => {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone: "Asia/Ho_Chi_Minh",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			hourCycle: "h23"
		}).formatToParts(/* @__PURE__ */ new Date());
		const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
		return {
			iso: `${get("year")}-${get("month")}-${get("day")}`,
			hour: Number(get("hour"))
		};
	};
	/** Hiện các lời nhắc đến hạn hôm nay, mỗi mốc một lần. */
	const remind = async () => {
		const c = await caches.open(USER);
		const res = await c.match(SCHEDULE);
		if (!res) return;
		const data = await res.json();
		const now = vnNow();
		const list = due(data.notes ?? [], now.iso, now.hour, data.shown ?? []);
		if (!list.length) return;
		for (const n of list) await sw.registration.showNotification(n.title, {
			body: n.body,
			tag: n.group,
			icon: "/brand/icon-192.png",
			data: { url: n.url }
		});
		data.shown = [...data.shown ?? [], ...list.map((n) => n.group)].slice(-200);
		await c.put(SCHEDULE, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }));
	};
	sw.addEventListener("periodicsync", (e) => {
		if (e.tag === "vl-nhac") e.waitUntil(remind().catch(() => void 0));
	});
	sw.addEventListener("notificationclick", (e) => {
		e.notification.close();
		const url = new URL(e.notification.data?.url ?? "/", sw.location.origin).href;
		e.waitUntil((async () => {
			const wins = await sw.clients.matchAll({
				type: "window",
				includeUncontrolled: true
			});
			const same = wins.find((w) => w.url === url);
			if (same) return same.focus();
			const any = wins[0];
			if (any?.navigate) return any.navigate(url).then(() => any.focus());
			return sw.clients.openWindow(url);
		})());
	});
	/** Trang gửi danh sách tài nguyên đang dùng (sau lần đầu đăng ký) để xem lại được khi mất mạng. */
	sw.addEventListener("message", (e) => {
		if (e.data?.type === "check-reminders") return e.waitUntil(remind().catch(() => void 0));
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
})("my4jth3z", ["/","/offline","/fa.svg","/manifest.webmanifest","/brand/logo.svg","/brand/icon-192.png"], function dueNotes(notes, todayIso, hour, shown, max = 3) {
	if (hour < 6) return [];
	const seen = new Set(shown);
	const out = [];
	for (const n of notes) {
		if (n.date !== todayIso || seen.has(n.group)) continue;
		seen.add(n.group);
		out.push(n);
		if (out.length === max) break;
	}
	return out;
});
