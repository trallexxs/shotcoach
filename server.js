/**
 * ShotCoach local dev server (no extra dependencies).
 *
 *   npm run dev           → real AI (needs ANTHROPIC_API_KEY in .env or your shell)
 *   npm run mock          → fake directions, no API key needed (UI testing)
 *
 * Serves the static app from /public and routes POST /api/direct to the same
 * handler the Vercel function uses.
 *
 * Note: phones only allow the camera on https:// pages (or localhost). To test
 * on a real phone, deploy to Vercel or use an HTTPS tunnel (see README).
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, "public");
const PORT = Number(process.env.PORT || 3000);
const MOCK = process.argv.includes("--mock");
const MAX_BODY_BYTES = 3 * 1024 * 1024;

// --- Load .env (tiny loader so we don't need the dotenv package) -------------
const envPath = path.join(here, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || line.trim().startsWith("#")) continue;
    const [, key, rawValue] = match;
    const value = rawValue.replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// Import after .env is loaded so the module sees the variables.
const { handleDirect, AI_LABEL, API_KEY_NAME } = await import("./lib/director.js");
const { handleAdmin } = await import("./lib/admin.js");
const { handleEvent } = await import("./lib/events.js");
const { handleAuth } = await import("./lib/accounts.js");
const { statsEnabled } = await import("./lib/stats.js");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function sendJson(res, status, json) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(json));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("too_large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const relative = urlPath === "/" ? "index.html" : urlPath === "/admin" ? "admin.html" : urlPath === "/app" ? "app.html" : urlPath.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, relative);

  // Block path traversal outside /public.
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith("/api/direct")) {
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use POST." } });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: { code: "bad_request", message: "Invalid or too large JSON body." } });
    }
    const ip = req.socket.remoteAddress || "local";
    const { status, json } = await handleDirect(body, { ip, mock: MOCK });
    return sendJson(res, status, json);
  }

  if (req.url.startsWith("/api/event")) {
    if (req.method !== "POST") return sendJson(res, 405, { error: { code: "method_not_allowed" } });
    let body = null;
    try {
      body = await readJsonBody(req);
    } catch {
      /* handled as a bad request below */
    }
    const { status, json } = await handleEvent(body, {
      ip: req.socket.remoteAddress || "local",
      authorization: req.headers.authorization || "",
    });
    if (json == null) return res.writeHead(status, { "Cache-Control": "no-store" }).end();
    return sendJson(res, status, json);
  }

  if (req.url.startsWith("/api/auth")) {
    if (req.method !== "POST") return sendJson(res, 405, { error: { code: "method_not_allowed" } });
    let body = null;
    try {
      body = await readJsonBody(req);
    } catch {
      /* handled as a bad request */
    }
    const { status, json } = await handleAuth(body, {
      ip: req.socket.remoteAddress || "local",
      authorization: req.headers.authorization || "",
    });
    return sendJson(res, status, json);
  }

  if (req.url.startsWith("/api/admin")) {
    let body = null;
    if (req.method === "POST") {
      try {
        body = await readJsonBody(req);
      } catch {
        /* treated as an empty body */
      }
    }
    const { status, json } = await handleAdmin({
      method: req.method,
      authorization: req.headers.authorization || "",
      body,
      ip: req.socket.remoteAddress || "local",
    });
    return sendJson(res, status, json);
  }

  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res);
  res.writeHead(405).end();
});

server.listen(PORT, () => {
  console.log(`\n  ShotCoach running at http://localhost:${PORT}`);
  if (MOCK) console.log("  Mock mode: fake directions, no AI calls.");
  else {
    console.log(`  AI: ${AI_LABEL}`);
    if (!process.env[API_KEY_NAME]) {
      console.log(`  ⚠  ${API_KEY_NAME} is not set — add it to .env, or run \`npm run mock\`.`);
    }
  }
  console.log(`  Admin page: http://localhost:${PORT}/admin  (stats ${statsEnabled ? "on" : "off — no Redis connected"})`);
  console.log("  Phones need HTTPS for the camera: deploy to Vercel or use a tunnel (see README).\n");
});
