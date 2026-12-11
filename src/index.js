import path, { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { createServer } from "node:http";
import express from "express";
import wisp from "wisp-server-node";

import { uvPath } from "@titaniumnetwork-dev/ultraviolet";
import { epoxyPath } from "@mercuryworkshop/epoxy-transport";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbotApiOrigin = process.env.DBOT_API_ORIGIN;
let dbotApiBase = null;
if (dbotApiOrigin) {
	const parsedOrigin = new URL(dbotApiOrigin);
	const localHttp = parsedOrigin.protocol === "http:" &&
		["localhost", "127.0.0.1", "::1"].includes(parsedOrigin.hostname);
	if (
		(parsedOrigin.protocol !== "https:" && !localHttp) ||
		parsedOrigin.username ||
		parsedOrigin.password ||
		parsedOrigin.pathname !== "/" ||
		parsedOrigin.search ||
		parsedOrigin.hash
	)
		throw new Error("DBOT_API_ORIGIN must be an HTTPS origin (HTTP is allowed only for localhost).");
	dbotApiBase = parsedOrigin.origin;
}

const dbotApiPaths = new Map([
	["GET /health", true],
	["GET /rooms", true],
	["GET /events", true],
	["GET /history", true],
	["GET /search", true],
	["POST /message/send", true],
]);

app.get("/dbot-api/config", (_req, res) => {
	res.json({ enabled: !!dbotApiBase, origin: dbotApiBase });
});

app.use(
	"/dbot-api",
	express.raw({ type: "application/json", limit: "64kb" }),
	async (req, res) => {
		if (!dbotApiBase) {
			res.status(503).json({ ok: false, error: "dbot_api_not_configured" });
			return;
		}

		const target = new URL(req.url, dbotApiBase);
		if (target.origin !== dbotApiBase) {
			res.status(400).json({ ok: false, error: "dbot_api_origin_not_allowed" });
			return;
		}
		if (!dbotApiPaths.has(`${req.method} ${target.pathname}`)) {
			res.status(404).json({ ok: false, error: "dbot_api_path_not_allowed" });
			return;
		}

		const token = req.get("x-dbot-token");
		if (!token || token.length > 512) {
			res.status(401).json({ ok: false, error: "dbot_token_required" });
			return;
		}

		try {
			const upstream = await fetch(target, {
				method: req.method,
				headers: {
					"X-DBot-Token": token,
					...(req.method === "POST"
						? { "Content-Type": "application/json" }
						: {}),
				},
				body: req.method === "POST" ? req.body.toString("utf8") : undefined,
				redirect: "manual",
				signal: AbortSignal.timeout(40_000),
			});
			const contentType = upstream.headers.get("content-type");
			const body = Buffer.from(await upstream.arrayBuffer());
			if (body.length === 0) {
				console.error(
					`DBot API returned an empty response for ${req.method} ${target.pathname} (HTTP ${upstream.status})`,
				);
				res.status(502).json({
					ok: false,
					error: "dbot_empty_response",
					upstreamStatus: upstream.status,
				});
				return;
			}
			if (contentType) res.setHeader("Content-Type", contentType);
			res.status(upstream.status).send(body);
		} catch (error) {
			console.error("DBot API upstream request failed:", error.message);
			res.status(502).json({ ok: false, error: "dbot_upstream_failed" });
		}
	},
);

// Load our publicPath first and prioritize it over UV.
app.use(express.static(join(__dirname, "../public")));
// Load vendor files last.
// The vendor's uv.config.js won't conflict with our uv.config.js inside the publicPath directory.
app.use("/uv/", express.static(uvPath));
app.use("/epoxy/", express.static(epoxyPath));
app.use("/baremux/", express.static(baremuxPath));

// Error for everything else
app.use((req, res) => {
    res.status(404);
    res.sendFile(join(__dirname, "../public/404.html"));
});

const server = createServer();

server.on("request", (req, res) => {
	res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
	res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
	app(req, res);
});
server.on("upgrade", (req, socket, head) => {
	if (req.url.endsWith("/wisp/")) {
		wisp.routeRequest(req, socket, head);
		return;
	} 
	socket.end();
});

let port = parseInt(process.env.PORT || "");

if (isNaN(port)) port = 8080;

server.on("listening", () => {
	const address = server.address();

	// by default we are listening on 0.0.0.0 (every interface)
	// we just need to list a few
	console.log("Listening on:");
	console.log(`\thttp://localhost:${address.port}`);
	console.log(`\thttp://${hostname()}:${address.port}`);
	console.log(
		`\thttp://${
			address.family === "IPv6" ? `[${address.address}]` : address.address
		}:${address.port}`
	);
});

// https://expressjs.com/en/advanced/healthcheck-graceful-shutdown.html
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function shutdown() {
	console.log("SIGTERM signal received: closing HTTP server");
	server.close();
	process.exit(0);
}

server.listen({
	port,
});
