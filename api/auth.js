/**
 * Vercel serverless function: POST /api/auth (email sign-up / sign-in).
 * Logic lives in lib/accounts.js so the local server runs the same code.
 */

import { handleAuth } from "../lib/accounts.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: { code: "method_not_allowed" } });
  }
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

  const { status, json } = await handleAuth(body, { ip, authorization: req.headers.authorization || "" });
  return res.status(status).json(json);
}
