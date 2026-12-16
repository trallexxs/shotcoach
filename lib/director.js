/**
 * ShotCoach — the "AI director" core.
 *
 * This module is shared by:
 *   - api/direct.js  (the Vercel serverless function used in production)
 *   - server.js      (the zero-config local dev server)
 *
 * It validates the request coming from the phone, builds the cinematographer
 * prompt, sends the snapshot to the AI, and returns a small, validated JSON
 * object: { instruction, direction, score, reason }.
 *
 * Two AI providers are supported:
 *   - "gemini"    Google Gemini (has a free tier) — see lib/gemini.js
 *   - "anthropic" Anthropic Claude (paid, small starter credit)
 *
 * API keys are read ONLY on the server, from the GEMINI_API_KEY /
 * ANTHROPIC_API_KEY environment variables. They are never sent to the browser.
 */

import Anthropic from "@anthropic-ai/sdk";
import { DirectorError } from "./errors.js";
import { askGemini, GEMINI_MODEL } from "./gemini.js";
import { recordAiCall, cleanId } from "./stats.js";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * Which AI provider directs. Set SHOTCOACH_PROVIDER to "gemini" or
 * "anthropic"; if it isn't set, Gemini is used unless only an Anthropic key
 * is present.
 */
export const PROVIDER = (
  process.env.SHOTCOACH_PROVIDER ||
  (process.env.ANTHROPIC_API_KEY && !process.env.GEMINI_API_KEY ? "anthropic" : "gemini")
).toLowerCase() === "anthropic"
  ? "anthropic"
  : "gemini";

/**
 * Slowest pace the phone should keep between AI calls, in ms. Gemini's free
 * tier allows only a limited number of requests per minute, so we ask the
 * phone to look every 4 s instead of every 2 s (at most 15 calls a minute).
 */
const MIN_INTERVAL_MS = Number(
  process.env.SHOTCOACH_MIN_INTERVAL_MS || (PROVIDER === "gemini" ? 4000 : 0),
);

/**
 * Which Claude model looks at the frames. Both options can see images.
 *   - "claude-haiku-5-5"  (default) Claude's fast, low-cost model: roughly 20x
 *                         cheaper per frame, plenty for one-line directions.
 *   - "claude-sonnet-5-5" More considered feedback, at a higher price.
 * Override with the SHOTCOACH_MODEL environment variable.
 */
export const MODEL = process.env.SHOTCOACH_MODEL || "claude-haiku-5-5";

/**
 * Server-side refusal fallback: if a safety classifier declines a frame, the
 * API can re-run it on Anthropic's recommended fallback model. Haiku has no
 * server-side fallback (the option would do nothing), so we only send it for
 * the bigger models.
 */
const USE_REFUSAL_FALLBACK = !MODEL.startsWith("claude-haiku");

/** Human-readable name of the AI in use (printed by the local server). */
export const AI_LABEL =
  PROVIDER === "gemini" ? `Google Gemini (${GEMINI_MODEL})` : `Anthropic Claude (${MODEL})`;

/** Name of the environment variable that holds the key for the current provider. */
export const API_KEY_NAME = PROVIDER === "gemini" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY";

/**
 * Effort controls how much the model "thinks" before answering.
 * "low" keeps each call fast (we call it every ~2 seconds) and is plenty for
 * a one-line camera direction. Raise to "medium" if you want more careful
 * (but slower and pricier) feedback.
 */
const EFFORT = process.env.SHOTCOACH_EFFORT || "low";

/** Largest base64 image we accept (~1.5 MB). A 512px JPEG is usually 30–80 KB. */
const MAX_IMAGE_BASE64_CHARS = 2_000_000;

/** Best-effort per-IP rate limit (protects your API bill from runaway clients). */
const RATE_LIMIT_PER_MINUTE = Number(process.env.SHOTCOACH_RATE_LIMIT || 45);

/** Directions the phone UI knows how to draw as an arrow icon. */
export const DIRECTIONS = [
  "up",
  "down",
  "left",
  "right",
  "closer",
  "back",
  "tilt_up",
  "tilt_down",
  "hold",
];

/** Languages offered in the app. Uzbek is requested in Latin script. */
const LANGUAGES = {
  en: "English",
  ru: "Russian (use the friendly informal 'ты' form)",
  uz: "Uzbek (Latin script, polite 'siz' form)",
};

/**
 * Video types offered on the start screen, with a few extra pointers that
 * help the model judge each kind of shot.
 */
const VIDEO_TYPES = {
  cinematic_broll: {
    label: "Cinematic B-roll",
    tips: "Look for depth (foreground, subject, background), leading lines, unusual low or high angles, and textured or directional light. Golden-hour backlight and silhouettes are fine here. Avoid flat, straight-on, eye-level framing.",
  },
  workout: {
    label: "a Workout / Fitness video",
    tips: "The whole body must stay in frame through the full range of motion, including feet, hands and any equipment. Camera around hip or chest height, usually at a 45-degree or side angle so form is visible. Clean floor and background, even light on the body.",
  },
  talking: {
    label: "a Talking-to-Camera video",
    tips: "Lens at eye level, eyes on the upper third line, small headroom, framed from mid-chest up. Face lit from the front or a side window; avoid a bright window behind the head. Background tidy with some depth, not a flat wall right behind them.",
  },
  product: {
    label: "a Product Shot",
    tips: "The product should fill a good part of the frame, be sharp and fully visible, with a clean uncluttered background. Soft side light, no harsh glare or reflections. Keep edges and horizon straight; slightly above or at product level works best.",
  },
  portrait: {
    label: "a Portrait",
    tips: "Camera at or slightly above eye level, eyes on the upper third. Soft, flattering light on the face with no harsh shadows; simple or distant background. Don't crop at joints (neck, elbows, knees).",
  },
  walking: {
    label: "a Walking Shot",
    tips: "Leave lead room in the direction the subject walks. Chest-height or low angle, subject on a third line, use paths or lines that lead into the frame. Keep the horizon level and the full body (or a consistent waist-up crop) in frame.",
  },
  custom: {
    label: "a custom shot",
    tips: "",
  },
};

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

/**
 * Builds the system prompt. It only depends on the video type and language,
 * so it stays identical for the whole session — which lets Anthropic's prompt
 * cache reuse it between frames.
 */
function buildSystemPrompt(videoTypeId, customPrompt, languageId) {
  const type = VIDEO_TYPES[videoTypeId];
  const language = LANGUAGES[languageId];

  const videoType =
    videoTypeId === "custom"
      ? `a custom shot. In their own words: """${customPrompt}"""`
      : type.label;

  return `You are a professional cinematographer and camera director standing next to the camera operator. You see one frame from their phone camera. The user is filming: ${videoType}.
Give ONE short, physical instruction (max 8 words) that most improves the shot right now. Focus on: camera height and angle, distance to subject, framing and rule of thirds, headroom, light direction (avoid harsh backlight on faces unless cinematic), background clutter, horizon level, and composition for the frame shape you are told (vertical 9:16 or horizontal 16:9).
Speak like a friendly director: 'Go lower, shoot upward', 'Step left, sun behind them', 'Closer to the face', 'Tilt down slightly'.
${type.tips ? `\nWhat matters most for this kind of shot: ${type.tips}\n` : ""}
How to answer:
- "instruction": the single most useful physical move, max 8 words, no punctuation at the end beyond a period. Never give two moves at once.
- "direction": the move as one of up, down, left, right, closer, back, tilt_up, tilt_down, hold. "up"/"down" mean raise or lower the phone; "left"/"right" mean step or move the phone that way, from the operator's point of view; "closer"/"back" mean walk toward or away from the subject; "tilt_up"/"tilt_down" mean angle the lens without moving. Use "hold" only when the shot is ready.
- "score": an honest 0-100 rating of how good this frame is right now for this kind of video. Most first frames land between 30 and 70. Give 85 or more only when there is nothing meaningful left to fix; then use direction "hold".
- "reason": one short sentence in English explaining what you saw (for logs; not spoken).
- If you are told the previous instruction, check whether it was followed. If it was, move on to the next most important fix instead of repeating it.
- If the frame is too dark, blurry or blocked to judge, say so as the instruction (for example: lens is covered, find more light).

Respond ONLY in valid JSON:
{ "instruction": "...", "direction": "up|down|left|right|closer|back|tilt_up|tilt_down|hold", "score": 0-100, "reason": "one short sentence" }
Write the instruction in ${language}.${languageId === "en" ? "" : " Never write the instruction in English, even though these rules are in English."}`;
}

/** JSON schema used with structured outputs, so replies always parse. */
const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    instruction: { type: "string" },
    direction: { type: "string", enum: DIRECTIONS },
    score: { type: "integer" },
    reason: { type: "string" },
  },
  required: ["instruction", "direction", "score", "reason"],
  additionalProperties: false,
};

/** Same schema for Gemini, keeping only the basic JSON Schema keywords. */
const GEMINI_OUTPUT_SCHEMA = {
  type: "object",
  properties: OUTPUT_SCHEMA.properties,
  required: OUTPUT_SCHEMA.required,
};

// ---------------------------------------------------------------------------
// Request validation & rate limiting
// ---------------------------------------------------------------------------

/** Validates and normalises the JSON body sent by the phone. */
function parseRequest(body) {
  if (!body || typeof body !== "object") {
    throw new DirectorError(400, "bad_request", "Expected a JSON body.");
  }

  let image = typeof body.image === "string" ? body.image : "";
  // Accept both raw base64 and a full data URL.
  image = image.replace(/^data:image\/jpeg;base64,/, "");
  if (!image || image.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    throw new DirectorError(400, "bad_request", "Missing or invalid JPEG snapshot.");
  }

  const videoType = VIDEO_TYPES[body.videoType] ? body.videoType : null;
  if (!videoType) {
    throw new DirectorError(400, "bad_request", "Unknown video type.");
  }

  const customPrompt = String(body.customPrompt || "")
    .replace(/"""/g, "'")
    .trim()
    .slice(0, 300);
  if (videoType === "custom" && !customPrompt) {
    throw new DirectorError(400, "bad_request", "Describe the custom shot.");
  }

  const language = LANGUAGES[body.language] ? body.language : "en";
  const camera = body.camera === "front" ? "front" : "rear";
  const orientation = body.orientation === "landscape" ? "landscape" : "portrait";
  const mode = body.mode === "photo" ? "photo" : "video";
  const previousInstruction = String(body.previousInstruction || "").trim().slice(0, 120);
  const deviceId = cleanId(body.deviceId); // random anonymous id, only for counting devices

  return { image, videoType, customPrompt, language, camera, orientation, mode, previousInstruction, deviceId };
}

const hits = new Map(); // ip -> array of timestamps (ms)

/**
 * Best-effort sliding-window rate limit. On serverless platforms each warm
 * instance keeps its own counter, so treat this as a safety net, not a wall.
 */
function checkRateLimit(ip) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (hits.get(ip) || []).filter((t) => t > windowStart);
  if (recent.length >= RATE_LIMIT_PER_MINUTE) {
    hits.set(ip, recent);
    throw new DirectorError(429, "rate_limited", "Too many requests. Slow down a little.");
  }
  recent.push(now);
  hits.set(ip, recent);

  // Keep the map from growing forever.
  if (hits.size > 5000) {
    for (const [key, times] of hits) {
      if (!times.some((t) => t > windowStart)) hits.delete(key);
    }
  }
}

// ---------------------------------------------------------------------------
// Claude call
// ---------------------------------------------------------------------------

let client = null;
function getClient() {
  // The SDK reads ANTHROPIC_API_KEY from the environment automatically.
  if (!client) client = new Anthropic({ timeout: 20_000, maxRetries: 1 });
  return client;
}

/** Turns the model output into a safe, predictable object for the UI. */
function normaliseResult(raw) {
  const instruction = String(raw.instruction || "").trim().slice(0, 100);
  const direction = DIRECTIONS.includes(raw.direction) ? raw.direction : "hold";
  let score = Math.round(Number(raw.score));
  if (!Number.isFinite(score)) score = 0;
  score = Math.max(0, Math.min(100, score));
  const reason = String(raw.reason || "").trim().slice(0, 200);
  if (!instruction) {
    throw new DirectorError(502, "bad_ai_response", "The AI returned an empty instruction.");
  }
  return { instruction, direction, score, reason };
}

/** The short per-frame message that goes next to the snapshot. */
function buildUserText(req) {
  const cameraNote =
    req.camera === "front"
      ? "Front (selfie) camera. The image is mirrored exactly as the person sees it on screen, and they are probably both filming and in the shot."
      : "Rear camera.";
  const previous = req.previousInstruction
    ? `The previous instruction you gave was: "${req.previousInstruction}".`
    : "This is the first frame of the session.";
  const shape =
    req.orientation === "landscape"
      ? "The phone is held horizontally: judge it as a 16:9 landscape frame."
      : "The phone is held vertically: judge it as a 9:16 portrait frame.";
  const kind = req.mode === "photo" ? "They are taking a still photo." : "They are recording video.";
  return `${cameraNote} ${shape} ${kind} ${previous} What is the one next move? Answer in ${LANGUAGES[req.language].split(" (")[0]}.`;
}

/** Sends the frame to whichever provider is configured. */
async function askAI(req) {
  const system = buildSystemPrompt(req.videoType, req.customPrompt, req.language);
  const userText = buildUserText(req);

  if (PROVIDER === "gemini") {
    const raw = await askGemini({ system, userText, imageBase64: req.image, schema: GEMINI_OUTPUT_SCHEMA });
    return normaliseResult(raw);
  }
  return askClaude(req, system, userText);
}

async function askClaude(req, system, userText) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 1024,
    // Fast, cheap reasoning for a 2-second loop.
    output_config: {
      effort: EFFORT,
      // Structured outputs: the reply is guaranteed to match OUTPUT_SCHEMA.
      format: { type: "json_schema", schema: OUTPUT_SCHEMA },
    },
    // If a safety classifier declines a request, let Anthropic retry it on its
    // recommended fallback model instead of failing the frame (not on Haiku).
    ...(USE_REFUSAL_FALLBACK
      ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }
      : {}),
    system: [
      // The system prompt is identical for every frame of a session, so mark
      // it cacheable. (Prompts under the model's minimum aren't cached — no harm.)
      { type: "text", text: system, cache_control: { type: "ephemeral" } },
    ],
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: req.image },
          },
          { type: "text", text: userText },
        ],
      },
    ],
  });

  // A declined frame comes back as a normal reply with stop_reason "refusal".
  // The phone shows a short notice and simply tries the next frame.
  if (response.stop_reason === "refusal") {
    throw new DirectorError(422, "refused", "The AI declined to analyse this frame.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new DirectorError(502, "bad_ai_response", "The AI reply was cut off.");
  }

  // Read blocks by type: the reply may also contain (empty) thinking blocks.
  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DirectorError(502, "bad_ai_response", "The AI reply was not valid JSON.");
  }
  return normaliseResult(parsed);
}

/** Maps Anthropic SDK errors to friendly codes the phone can show. */
function mapApiError(error) {
  if (error instanceof DirectorError) return error;

  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new DirectorError(500, "bad_api_key", "The server's Anthropic API key is invalid.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new DirectorError(429, "rate_limited", "The AI is rate limited. Slowing down.");
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new DirectorError(502, "upstream_error", "The AI rejected the request.");
  }
  if (error instanceof Anthropic.InternalServerError) {
    // Includes 529 "overloaded".
    return new DirectorError(503, "ai_busy", "The AI is busy. Retrying shortly.");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    // Also covers timeouts (APIConnectionTimeoutError extends it).
    return new DirectorError(502, "upstream_unreachable", "Couldn't reach the AI service.");
  }
  if (error instanceof Anthropic.APIError) {
    return new DirectorError(502, "upstream_error", "The AI service returned an error.");
  }
  return new DirectorError(500, "server_error", "Something went wrong on the server.");
}

// ---------------------------------------------------------------------------
// Mock mode (no API key needed) — for trying the UI end to end
// ---------------------------------------------------------------------------

const MOCK_STEPS = {
  en: [
    ["Go lower, shoot slightly upward", "down", 42],
    ["Step left, put the light beside them", "left", 55],
    ["A little closer to the subject", "closer", 68],
    ["Tilt down slightly to level horizon", "tilt_down", 78],
    ["Looks great, keep it there", "hold", 90],
  ],
  ru: [
    ["Опусти камеру, снимай чуть снизу", "down", 42],
    ["Шаг влево, свет сбоку", "left", 55],
    ["Чуть ближе к объекту", "closer", 68],
    ["Наклони чуть вниз, выровняй горизонт", "tilt_down", 78],
    ["Отлично, держи так", "hold", 90],
  ],
  uz: [
    ["Pastroq tushing, biroz pastdan oling", "down", 42],
    ["Chapga bir qadam, yorug'lik yon tomonda", "left", 55],
    ["Obyektga biroz yaqinroq", "closer", 68],
    ["Biroz pastga egib, ufqni tekislang", "tilt_down", 78],
    ["Zo'r, shunday turing", "hold", 90],
  ],
};
const mockCounters = new Map();

function mockAnswer(req, ip) {
  const steps = MOCK_STEPS[req.language] || MOCK_STEPS.en;
  const i = mockCounters.get(ip) || 0;
  mockCounters.set(ip, (i + 1) % steps.length);
  const [instruction, direction, score] = steps[i];
  return { instruction, direction, score, reason: "Mock mode — no AI was called." };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Handles one "direct my shot" request.
 * @param {object} body  Parsed JSON body from the phone.
 * @param {{ ip?: string, mock?: boolean }} context
 * @returns {Promise<{ status: number, json: object }>}
 */
export async function handleDirect(body, { ip = "unknown", mock = false } = {}) {
  const startedAt = Date.now();
  let req = null;
  try {
    req = parseRequest(body);
    checkRateLimit(ip);

    const useMock = mock || process.env.SHOTCOACH_MOCK === "1";
    let result;
    if (useMock) {
      await new Promise((resolve) => setTimeout(resolve, 600)); // feel like a real call
      result = { ...mockAnswer(req, ip), mock: true };
    } else {
      if (!process.env[API_KEY_NAME]) {
        throw new DirectorError(500, "missing_api_key", `${API_KEY_NAME} is not set on the server.`);
      }
      result = await askAI(req);
    }

    // Anonymous usage count for the admin page (no-op without a database).
    await recordAiCall({
      ok: true,
      language: req.language,
      videoType: req.videoType,
      ms: Date.now() - startedAt,
      score: result.score,
      deviceId: req.deviceId,
    });
    // minIntervalMs tells the phone the slowest pace to keep (free-tier limits).
    return { status: 200, json: { ...result, minIntervalMs: MIN_INTERVAL_MS } };
  } catch (error) {
    const mapped = mapApiError(error);
    if (mapped.status >= 500 || mapped.detail) {
      // Log the original error server-side (never sent to the browser).
      console.error("[shotcoach]", mapped.code, mapped.detail || `${error?.status ?? ""} ${error?.message ?? error}`);
    }
    await recordAiCall({
      ok: false,
      code: mapped.code,
      detail: mapped.detail || mapped.message,
      language: req?.language,
      videoType: req?.videoType,
      deviceId: req?.deviceId,
    });
    return { status: mapped.status, json: { error: { code: mapped.code, message: mapped.message } } };
  }
}
