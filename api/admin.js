/**
 * Vercel serverless function: POST /api/admin (the admin panel's API).
 * Logic lives in lib/admin.js so the local server runs the same code.
 * Needs ADMIN_PASSWORD (and, for stats/users, the Upstash Redis store).
 */

import { handleAdmin } from "../lib/admin.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: { code: "method_not_allowed", message: "Use POST." } });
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

  const { status, json } = await handleAdmin({ authorization: req.headers.authorization || "", body, ip });
  return res.status(status).json(json);
}
