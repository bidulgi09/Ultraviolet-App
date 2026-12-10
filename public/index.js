"use strict";
/**
 * @type {HTMLFormElement}
 */
const form = document.getElementById("uv-form");
/**
 * @type {HTMLInputElement}
 */
const address = document.getElementById("uv-address");
/**
 * @type {HTMLInputElement}
 */
const searchEngine = document.getElementById("uv-search-engine");
/**
 * @type {HTMLParagraphElement}
 */
const error = document.getElementById("uv-error");
/**
 * @type {HTMLPreElement}
 */
const errorCode = document.getElementById("uv-error-code");
const connection = new BareMux.BareMuxConnection("/baremux/worker.js");
let dbotApiConfig;

window.__dbotApiBridgeFetch = async (path, options = {}) => {
	const frame = document.getElementById("uv-frame");
	if (
		!frame ||
		!frame.contentWindow ||
		!path.startsWith("/") ||
		path.startsWith("//")
	)
		throw new Error("DBot API bridge is only available to the proxied page.");

	dbotApiConfig ??= fetch("/dbot-api/config")
		.then((response) => response.json())
		.then((config) => {
			if (!config.enabled || !config.origin)
				throw new Error("DBOT_API_ORIGIN is not configured in Ultraviolet-App.");
			return config;
		});
	const config = await dbotApiConfig;
	const prefix = __uv$config.prefix;
	const frameUrl = new URL(frame.src, location.href);
	if (!frameUrl.pathname.startsWith(prefix))
		throw new Error("The proxied page URL could not be verified.");
	const targetUrl = new URL(
		__uv$config.decodeUrl(frameUrl.pathname.slice(prefix.length)),
	);
	if (targetUrl.origin !== config.origin)
		throw new Error("DBot API bridge is restricted to the configured DBot origin.");

	const headers = new Headers(options.headers || {});
	const forwardedHeaders = new Headers();
	const token = headers.get("X-DBot-Token");
	if (token) forwardedHeaders.set("X-DBot-Token", token);
	if (options.body != null)
		forwardedHeaders.set("Content-Type", "application/json");
	const body = options.body == null ? undefined : String(options.body);

	return fetch("/dbot-api" + path, {
		method: options.method || "GET",
		headers: forwardedHeaders,
		body,
		cache: "no-store",
	});
};

form.addEventListener("submit", async (event) => {
	event.preventDefault();
	error.textContent = "";
	errorCode.textContent = "";
	const frame = document.getElementById("uv-frame");
	frame.style.display = "none";

	try {
		await registerSW();

		const url = search(address.value, searchEngine.value);
		const wispUrl =
			(location.protocol === "https:" ? "wss" : "ws") +
			"://" +
			location.host +
			"/wisp/";

		if ((await connection.getTransport()) !== "/epoxy/index.mjs") {
			await connection.setTransport("/epoxy/index.mjs", [
				{ wisp: wispUrl },
			]);
		}

		frame.src = __uv$config.prefix + __uv$config.encodeUrl(url);
		frame.style.display = "block";
	} catch (err) {
		frame.style.display = "none";
		error.textContent = "Failed to open the requested site.";
		errorCode.textContent = err?.stack || err?.toString() || String(err);
	}
});
