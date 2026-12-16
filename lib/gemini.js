/**
 * Google Gemini provider (free tier available).
 *
 * Uses Google's Interactions API, which Google recommends for new projects:
 *   POST https://generativelanguage.googleapis.com/v1beta/interactions
 * Plain fetch, no extra package needed.
 *
 * The key is read ONLY here, on the server, from the GEMINI_API_KEY
 * environment variable. It is never sent to the browser.
 *
 * Free tier notes (from Google's docs):
 *   - Free of charge, within per-minute and per-day limits that depend on your
 *     project (see https://aistudio.google.com/rate-limit).
 *   - Daily limits reset at midnight Pacific time.
 *   - On the free tier, Google may use what you send to improve its products.
 */

import { DirectorError } from "./errors.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

/** Google's fastest, lowest-cost stable model with image input and a free tier. */
export const GEMINI_MODEL = process.env.SHOTCOACH_GEMINI_MODEL || "gemini-3.5-flash-lite";

const REQUEST_TIMEOUT_MS = 20_000;

/** Error codes Google uses when it blocks a generation for content reasons. */
const BLOCKED_CODES = new Set([
  "safety",
  "recitation",
  "language",
  "prohibited_content",
  "spii",
  "blocklist",
  "content_blocked",
]);

/**
 * Asks Gemini for one direction.
 * @param {{ system: string, userText: string, imageBase64: string, schema: object }} input
 * @returns {Promise<object>} the parsed JSON reply (not yet normalised)
 */
export async function askGemini({ system, userText, imageBase64, schema }) {
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "x-goog-api-key": process.env.GEMINI_API_KEY,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        model: GEMINI_MODEL,
        system_instruction: system,
        input: [
          { type: "image", data: imageBase64, mime_type: "image/jpeg" },
          { type: "text", text: userText },
        ],
        // "minimal" thinking = fastest replies; plenty for a one-line direction.
        generation_config: { thinking_level: "minimal", max_output_tokens: 1024 },
        // Structured output: the reply must match the JSON schema.
        response_format: { type: "text", mime_type: "application/json", schema },
        // Don't keep the conversation on Google's side; every frame stands alone.
        store: false,
      }),
    });
  } catch (error) {
    // Network failure or our own timeout.
    throw new DirectorError(502, "upstream_unreachable", "Couldn't reach the AI service.", String(error?.message || error));
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    /* non-JSON error page */
  }

  if (!response.ok) throw mapGeminiError(response.status, data);

  // A finished interaction is "completed"; "incomplete" means it was cut off.
  if (data?.status === "incomplete") {
    throw new DirectorError(502, "bad_ai_response", "The AI reply was cut off.", "status incomplete");
  }
  if (data?.status && data.status !== "completed") {
    const codes = (data.errors || []).map((e) => String(e?.code || "").toLowerCase());
    if (codes.some(isBlockedCode)) {
      throw new DirectorError(422, "refused", "The AI declined to analyse this frame.", codes.join(","));
    }
    throw new DirectorError(502, "upstream_error", "The AI service returned an error.", `status ${data.status} ${codes.join(",")}`);
  }

  const text = outputText(data);
  if (!text) {
    throw new DirectorError(502, "bad_ai_response", "The AI returned no text.", JSON.stringify(data?.errors || []));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new DirectorError(502, "bad_ai_response", "The AI reply was not valid JSON.", text.slice(0, 200));
  }
}

/** Collects the model's text from an Interaction: steps[type=model_output].content[type=text]. */
function outputText(interaction) {
  if (typeof interaction?.output_text === "string") return interaction.output_text;
  return (interaction?.steps || [])
    .filter((step) => step?.type === "model_output")
    .flatMap((step) => (Array.isArray(step.content) ? step.content : []))
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

function isBlockedCode(code) {
  return BLOCKED_CODES.has(code) || code.startsWith("image_");
}

/** Maps a Gemini HTTP error to a friendly code the phone understands. */
function mapGeminiError(httpStatus, body) {
  const err = body?.error || {};
  // New-style errors use string codes ("quota_exceeded"); older ones use
  // a numeric code plus a status such as "RESOURCE_EXHAUSTED".
  const code = (typeof err.code === "string" ? err.code : String(err.status || "")).toLowerCase();
  const message = String(err.message || "");
  const detail = `${httpStatus} ${code} ${message}`.trim();

  if (httpStatus === 401 || httpStatus === 403 || /api key not valid|api_key_invalid/i.test(message)) {
    return new DirectorError(500, "bad_api_key", "The server's Gemini API key is invalid.", detail);
  }
  if (httpStatus === 429) {
    if (code === "quota_exceeded" || /per.?day|daily/i.test(message)) {
      return new DirectorError(429, "daily_limit", "Today's free AI limit is used up.", detail);
    }
    return new DirectorError(429, "rate_limited", "The AI is rate limited. Slowing down.", detail);
  }
  if (isBlockedCode(code)) {
    return new DirectorError(422, "refused", "The AI declined to analyse this frame.", detail);
  }
  if (httpStatus === 408 || httpStatus >= 500) {
    return new DirectorError(503, "ai_busy", "The AI is busy. Retrying shortly.", detail);
  }
  // 400 (bad request, unsupported region…), 402, 404 (unknown model)…
  return new DirectorError(502, "upstream_error", "The AI service returned an error.", detail);
}
