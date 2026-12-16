/**
 * Vercel serverless function: POST /api/direct
 *
 * Receives one camera snapshot from the phone and returns one directing
 * instruction. All the real work lives in lib/director.js so the local dev
 * server (server.js) runs exactly the same code.
 *
 * Set GEMINI_API_KEY (or ANTHROPIC_API_KEY) in Vercel → Project → Settings →
 * Environment Variables. Never commit or upload your .env file.
 */

import { handleDirect } from "../lib/director.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: { code: "method_not_allowed", message: "Use POST." } });
  }

  // Vercel parses JSON bodies automatically when Content-Type is application/json.
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }

  const forwarded = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded || "").split(",")[0].trim() || "unknown";

  const { status, json } = await handleDirect(body, { ip });
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(json);
}
