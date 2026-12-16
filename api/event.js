/**
 * Vercel serverless function: POST /api/event (anonymous app events for the
 * admin stats). Logic lives in lib/events.js.
 */

import { handleEvent } from "../lib/events.js";

export default async function handler(req, res) {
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

  const { status, json } = await handleEvent(body, { ip, authorization: req.headers.authorization || "" });
  res.setHeader("Cache-Control", "no-store");
  if (json == null) return res.status(status).end();
  return res.status(status).json(json);
}
