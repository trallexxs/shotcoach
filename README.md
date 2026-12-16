# ShotCoach 🎬

**Your AI director for every shot.**

ShotCoach is a mobile-first web app. It watches your phone camera and tells you out loud how to fix the shot: *"Go lower, shoot upward."* *"Step left, sun behind them."* *"Closer to the face."* When the framing is right, it says **"Perfect — hold it"**, shows a green frame, and stays quiet until you move the camera.

- Works in **iPhone Safari** and **Android Chrome** (no app install)
- Video types: Cinematic B-roll, Workout / Fitness, Talking to Camera, Product Shot, Portrait, Walking Shot, or a custom description
- Voice directions in **English, Russian or Uzbek**
- Rule-of-thirds grid, shot score (0–100), mic noise warning, front/rear camera switch
- **Record button** that works at any time, plus **auto-record** once the shot scores **60+**
- **My recordings**: watch, save to the phone's gallery, share or delete your clips
- Quiet while you film: no tips, voice or AI calls during a recording
- AI: **Google Gemini** (free tier) or **Anthropic Claude** (paid). You choose by which key you add.

---

## How it works

```
 Phone (browser)                               Your server (Vercel)            AI provider
 ───────────────                               ────────────────────            ───────────
 camera ─▶ every few seconds: 9:16 frame,
          512 px JPEG; skip if the picture
          barely changed
          ───── POST /api/direct ────────────▶ adds the director prompt ──────▶ Google Gemini
                                               (API key lives ONLY here)        or Anthropic Claude
          ◀──── { instruction, direction, ──── validates the JSON ◀──────────── structured JSON
                  score, reason }
 shows the text + arrow, speaks it with the
 browser's built-in speechSynthesis
```

- **One instruction at a time.** The app waits for the current sentence to finish, plus a short moment to react, before it looks again. It never says the same sentence twice in a row.
- **Saves requests.** A tiny grayscale thumbnail is compared with the last frame sent. If the scene barely changed, nothing is sent. After "Perfect — hold it", nothing is sent until the camera moves significantly.
- **Privacy.** Videos you record stay **on your phone**, in the browser's storage, and are never uploaded. While you're *not* recording, small snapshots go to the AI provider for analysis. Each provider has its own data policy: see the notes under [About the AI call](#about-the-ai-call). The microphone is used for the noise meter and for your recordings' sound. Mic audio is never sent to the AI.

### Project layout

```
public/              static front end (no build step)
  index.html         marketing homepage at /  (how it works, features, about, questions)
  credits.html       photo credits for the homepage
  share.jpg          link-preview image
  assets/            homepage design kit (system.css/js, motion, moments, photos in assets/img)
  app.html           the app itself, served at /app: both screens + permission and error sheets
  styles.css         dark cinematic theme
  js/app.js          screens, camera, the directing loop, recording + auto-record
  js/recorder.js     MediaRecorder wrapper (MP4 where supported, else WebM)
  js/library.js      saves clips on the phone (IndexedDB)
  js/library-ui.js   "My recordings" list + player (save to phone, share, delete)
  js/frames.js       9:16 crop, 512 px JPEG, change detection, clip thumbnails
  js/voice.js        speechSynthesis queue (no repeats, no overlap)
  js/mic.js          mic loudness meter → "Too noisy" warning
  js/i18n.js         English / Russian / Uzbek text
  js/icons.js        inline SVG icons
  admin.html         password-protected admin page (+ admin.css, js/admin.js)
api/direct.js        Vercel serverless function (POST /api/direct)
api/admin.js         admin stats API (GET/POST /api/admin)
api/event.js         anonymous app events (POST /api/event)
lib/director.js      prompt, validation, provider choice (shared by both servers)
lib/stats.js         anonymous usage counts in Upstash Redis
lib/admin.js         admin password check + stats
lib/events.js        session / video events
lib/gemini.js        Google Gemini call (Interactions API)
lib/errors.js        shared error type
server.js            zero-dependency local dev server
```

---

## 1. Get an API key (pick one)

### Option A: Google Gemini (free)

1. Go to <https://aistudio.google.com/apikey> and sign in with a Google account.
2. Click **Create API key** and copy it.

You don't need a credit card. The free tier has per-minute and per-day limits, which you can see at <https://aistudio.google.com/rate-limit>. The daily limit resets at midnight Pacific time.

### Option B: Anthropic Claude (paid, small starter credit)

1. Go to <https://console.anthropic.com/settings/keys> and create a key.
2. New accounts may get a small starter credit. After that, add credit under **Billing**.

> 🔒 Keys are read on the server from environment variables (`GEMINI_API_KEY` or `ANTHROPIC_API_KEY`). They are never sent to or stored in the browser.

## 2. Run it locally

Requires **Node.js 18+**.

```bash
npm install
```

Create a `.env` file next to `package.json` by copying `.env.example`. Then fill in **one** key:

```bash
GEMINI_API_KEY=your-gemini-key
```

Start the dev server:

```bash
npm run dev
```

Open <http://localhost:3000>. Desktop browsers allow the camera on `localhost`, so you can try it with a webcam. The terminal shows which AI is in use, for example `AI: Google Gemini (gemini-3.5-flash-lite)`.

**No key yet?** Run the UI with fake directions:

```bash
npm run mock
```

### Testing on your phone

Phones only allow the camera on **https://** pages, so `http://192.168.x.x:3000` won't work. You can either:

- **Deploy to Vercel** (below). This is the simplest option, and you get a permanent https URL.
- **Use a temporary HTTPS tunnel** to your local server. For example:
  ```bash
  ssh -R 80:localhost:3000 nokey@localhost.run
  ```
  Open the `https://….lhr.life` link it prints. Free links expire when idle, so make a new one each time. If your network allows it, `npx cloudflared tunnel --url http://localhost:3000` also works.

## 3. Deploy to Vercel

### Option A: from GitHub (recommended)

1. Push this folder to a GitHub repository. `.env` is already in `.gitignore`, so your key won't be committed.
2. In Vercel, click **Add New → Project** and import the repo. You don't need to change any settings: there's no build step, `public/` is served as the site, and `api/direct.js` becomes a serverless function.
3. Before deploying, open **Environment Variables** and add your key:
   - **Name:** `GEMINI_API_KEY`, or `ANTHROPIC_API_KEY` for Claude
   - **Value:** your key
   - **Environments:** Production (and Preview if you want)
4. Click **Deploy**, then open the `https://your-project.vercel.app` URL on your phone.

### Option B: from your computer

```bash
npm i -g vercel
vercel                                  # first deploy, links the project
vercel env add GEMINI_API_KEY           # paste your key, choose Production
vercel --prod                           # redeploy with the key
```

> If you change an environment variable later, redeploy so the function picks it up.

### Optional settings

| Variable | Default | What it does |
|---|---|---|
| `GEMINI_API_KEY` | (one key required) | Your Google Gemini API key (free tier) |
| `ANTHROPIC_API_KEY` | (one key required) | Your Anthropic API key (paid) |
| `SHOTCOACH_PROVIDER` | `gemini`, or `anthropic` if only that key is set | Forces which AI is used |
| `SHOTCOACH_GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model. Flash-Lite is Google's fastest, lowest-cost model |
| `SHOTCOACH_MODEL` | `claude-haiku-5-5` | Claude model: `claude-haiku-5-5` (cheapest) or `claude-sonnet-5-5` (more considered, about 20× the cost) |
| `SHOTCOACH_EFFORT` | `low` | How much Claude thinks per frame: `low` (fastest), `medium` or `high` |
| `SHOTCOACH_MIN_INTERVAL_MS` | `4000` for Gemini, `0` for Claude | Slowest pace between AI calls. 4000 ms means at most 15 calls a minute, to stay within Gemini's free per-minute limit |
| `SHOTCOACH_RATE_LIMIT` | `45` | Max requests per minute per IP address |
| `ADMIN_PASSWORD` | (none) | Password for the `/admin` page. Without it the admin page stays locked |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | (added by Vercel) | Stats database for the admin page (also accepts `KV_REST_API_URL` / `_TOKEN`) |
| `SHOTCOACH_TIMEZONE` | `Asia/Tashkent` | Time zone used for "today" on the admin page |
| `SHOTCOACH_MOCK` | `0` | Set to `1` to return fake directions without calling the AI |

---

## Using the app

1. Pick what you're filming, or choose **Custom** and describe it.
2. Pick the voice language.
3. Tap **Start Directing**. The first time, ShotCoach explains why it needs the camera and mic, and then your browser asks for permission.
4. Point the camera at the scene and follow the voice. Each tip shows for about 5 seconds and then fades away, so the screen stays clear. The score in the corner rises as the shot improves.
5. **Record:**
   - **Any time:** tap the big red button, even if the score is low. Tap it again to stop.
   - **Automatically (Auto, on by default):** when the score reaches **60**, a **3-2-1 countdown** starts. Tap the countdown to cancel it. After a clip, auto-record waits until you move to a new framing before it can start again.
   - The red button **glows green** once the score is 60+, as a hint that the shot is good enough.
   - **While recording**, ShotCoach stays out of the way. There are no tips, voice, score or AI calls, just the picture, a REC timer and a thin red edge.
   - Clips are limited to 5 minutes each.
6. **My recordings:** tap the thumbnail at the bottom left (or **My recordings** on the start screen) to:
   - **watch** a clip
   - **Save to phone**: on iPhone this opens the share menu, where you tap **Save Video** to put it in Photos. On Android it downloads the file to Downloads / Gallery.
   - **Share** it
   - **Delete** it

Controls: **✕** (close the camera; a clip being recorded is saved first), **Auto** (auto-record on/off), **Mute** (text-only tips), **Pause** (pause coaching), **Grid** (rule-of-thirds overlay), **Flip** (front/rear camera).

## Install it as an app

ShotCoach is a **Progressive Web App**. It installs from the website, with no app store needed. Once installed, it gets its own icon, runs full screen, opens even offline (AI tips need internet; recording works without it), and keeps "My recordings" safe from Safari's storage clean-up.

- **iPhone (Safari):** open the site, then tap **Share** → **Add to Home Screen** → **Add**. The **Install app** button on the start screen shows these steps.
- **Android (Chrome):** tap **Install app** on the start screen, or use the browser menu **⋮** → **Install app**.

Under the hood:
- `public/manifest.webmanifest` sets the app name, colours and icons.
- `public/sw.js` handles offline support. It fetches from the network first, so updates show up right away.
- `public/js/install.js` runs the install button.
- The icons come from `node scripts/make-icons.mjs`.

**App stores (optional):** to list ShotCoach on Google Play, you can wrap this same site with [PWABuilder](https://www.pwabuilder.com) (needs a Google Play developer account, one-time $25). The Apple App Store needs a native wrapper (e.g. Capacitor), a Mac with Xcode, and an Apple developer account ($99/year).

## Guest or email sign-in

The first time someone opens the website, they choose:

- **Continue as guest:** no account. They're counted anonymously by a random device id.
- **Sign in with email:**
  - **Create account** asks for a name (optional), a username (3–20 letters, numbers, `_` or `.`, unique), email and password (8+ characters).
  - **Sign in** accepts the email or the username.
  - Every user, guests included, gets an ID (#1001, #1002, …). Guests get a username like `guest1004`.
  - Passwords are stored only as salted scrypt hashes. Nobody can read them, the admin included. The admin can only set a new one.
  - Sign-ins last 90 days on that device.
  - After 10 wrong tries from one connection, sign-in locks for 15 minutes.

The choice is remembered. The start screen shows "Using as guest · Sign in with email" or "Signed in as … · Sign out". Everything in the app works the same either way, and videos always stay on the device.

The app counts each **visit** (opening the website; coming back after 30+ minutes away counts as a new visit) and the **time on site** (time the page is open on screen, sent about once a minute). These show per user on the admin page.

Accounts need the same Upstash database as the admin stats. Without it, only guest mode works. There's no "forgot password" email yet, since that needs an email-sending service. Code: `lib/accounts.js` + `api/auth.js` (server), `public/js/account.js` (welcome screen, visits, time).

## Admin page

A separate control panel for the owner at **`/admin`** (e.g. `https://shotcoach-three.vercel.app/admin`). It never shows the app's guest/email screen.

**Signing in:** you need your email and `ADMIN_PASSWORD`.
- If `ADMIN_EMAIL` is set in Vercel, only that email works.
- Otherwise, **the email you use at your first successful sign-in becomes the only admin email.**
- Sessions last 12 hours.
- After 10 wrong tries, sign-in locks for 15 minutes.

**Sidebar sections:**
- **Dashboard:** today (visits by email/guest, people, time on site, AI tips and videos), all-time totals, the free AI limit gauge, latest activity, and visits and AI tips over 14 days.
- **Users:** every user with ID, username, name, email, sign-in type, visits, time on site, last visit and joined date.
  - Filter by All / Email / Guests, search by ID, username, name or email, and sort.
  - Tap a user for full details, **Reset password** (email users), or **Move to trash**.
- **Analytics:** time on site today, last 7 days, last 30 days and all time (hours and minutes); minutes per day; top 10 users by time; time by sign-in type; visits, AI tips and videos per day (30 days); languages, video types and problems.
- **Activity monitoring:** a timeline of sign-ups, sign-ins, new guests, admin actions (trash, restore, delete, password reset) and problems, with filters.
- **Trash:** removed users. **Restore**, **Delete forever**, or **Empty trash**.
  - Trashed email users can't sign in and are signed out everywhere.
  - Deleting forever removes the account, so the email and username can be used again.
- **Settings:** daily free-limit number, admin account info, and database status.
- **Help:** short explanations of everything.

**Passwords can't be viewed.** They're stored only as one-way hashes, so nobody can read them, the admin included. **Reset password** either creates a strong one or uses one you type. It's shown to you once, and the user is signed out on all devices.

**All numbers are real**, counted from actual app usage. Nothing is estimated or filled in; an empty view means nothing has happened yet. "All time" boxes count current users, so deleted users aren't included, while daily charts keep the full history.

**One-time setup on Vercel:**
1. **Database:** project **shotcoach** → **Storage** → **Create Database** → **Upstash for Redis** (free plan) → connect it to the project. This adds `UPSTASH_REDIS_REST_URL`/`_TOKEN` (or `KV_REST_API_URL`/`_TOKEN`) automatically.
2. **Password:** **Settings → Environment Variables** → add `ADMIN_PASSWORD` (type Secret, Production) with a long password only you know.
3. **Redeploy** (`npx vercel deploy --prod`) so the new settings take effect.

Without the database the app works exactly the same; the admin page just explains how to connect it. Days are counted in `Asia/Tashkent` time; change it with `SHOTCOACH_TIMEZONE` (e.g. `Europe/Moscow`).

Code: `lib/stats.js` (counting, Upstash REST), `lib/admin.js` + `api/admin.js` (password-checked stats API, 10 wrong tries = 15-minute lock), `lib/events.js` + `api/event.js` (session/video events from the app), `public/admin.html`, `public/admin.css`, `public/js/admin.js`.

## Managing the live app

| What | Where |
|---|---|
| Usage stats, free-limit gauge, recent problems | Your site's **`/admin`** page (see above) |
| Deployments, logs, settings, the `GEMINI_API_KEY` / `ADMIN_PASSWORD`, password protection, database | [Vercel dashboard](https://vercel.com/dashboard) → project **shotcoach** |
| Your Gemini key, request limits and usage | [Google AI Studio](https://aistudio.google.com/apikey) (limits: [rate-limit page](https://aistudio.google.com/rate-limit)) |

To publish a new version after changing the code, run `npx vercel deploy --prod` in this folder (on Windows PowerShell: `npx.cmd vercel deploy --prod`).

## Error handling

| Situation | What the user sees |
|---|---|
| Camera permission denied | A screen explaining how to re-enable it (iPhone Settings / Android lock icon), with a *Try again* button |
| No camera / camera busy | A "No camera found" or "Couldn't start the camera" screen |
| Page not on https | A "Secure connection needed" screen |
| Mic denied | The app keeps working without the noise meter |
| No internet | "No internet — reconnect to keep directing". It resumes automatically when you're back online |
| AI or server error | "AI is having trouble — retrying…", with automatic retries that back off |
| AI per-minute limit hit | "Too many requests — slowing down", then retries more slowly |
| Free daily AI limit used up (Gemini) | "Today's free AI limit is used up — try again tomorrow". The app checks again once a minute |
| API key missing or invalid | "Server isn't set up — check the API key" |

---

## About the AI call

Both providers get the same director prompt and one 512×910 JPEG per frame, and must reply in the same JSON shape (*structured output*). The server also clamps the score to 0–100 and checks that the direction is valid.

### Google Gemini (default, free tier)

- **Model:** `gemini-3.5-flash-lite`, which Google describes as its fastest, most cost-effective model for high-volume use. Thinking is set to `minimal` for speed.
- **API:** Google's Interactions API (`POST /v1beta/interactions`), called with plain `fetch` and `store: false`, so Google doesn't keep the conversation for later retrieval.
- **Free tier:**
  - Free of charge, within per-minute and per-day limits that depend on your project.
  - ShotCoach paces itself to at most 15 calls a minute. How long you can use it each day depends on your daily limit.
  - ⚠️ **On the free tier, Google says it may use the content you send (your camera snapshots) to improve its products.** Paid Gemini usage does not. Don't point the camera at anything private.

### Anthropic Claude (paid)

- **Model:** `claude-haiku-5-5` by default. This is Claude's fast, low-cost model, and it can see images. For more considered feedback, set `SHOTCOACH_MODEL=claude-sonnet-5-5`.
- **Speed:** `effort: "low"` keeps each reply fast.
- **Declined frames:** if a safety classifier declines a frame, the phone shows "couldn't read that frame" and tries the next one. On Sonnet, the request is first retried on Anthropic's recommended fallback model (`fallbacks: "default"`, a beta feature). Haiku has no server-side fallback, so ShotCoach doesn't send that option for Haiku.
- **Prompt caching:** the system prompt is the same for every frame in a session, so it is marked cacheable.
- **Cost:** about 1,500 input tokens and a few hundred output tokens per analysed frame. Rough estimates:

  | Model | Per frame | Per minute of directing (~15 frames) |
  |---|---|---|
  | Haiku 5.5 (default) | ~$0.0003 | ~$0.005 |
  | Sonnet 5.5 | ~$0.005 | ~$0.08 |

  See <https://www.anthropic.com/pricing> for current prices.

> ⚠️ **Your endpoint is public.** Anyone who finds your URL can use your AI quota or credits. The built-in per-IP rate limit is a safety net, not real protection. For anything beyond personal use, turn on **Vercel → Settings → Deployment Protection** (password or Vercel Authentication). If you use a paid key, set a monthly spend limit.

## Known limitations

- **Where "My recordings" are kept:** clips are stored in the browser, for the exact web address you opened.
  - A different address, such as a new temporary tunnel link, starts with an empty library. A permanent Vercel URL keeps them.
  - On iPhone, Safari may delete a site's stored data after about 7 days without use, unless you add ShotCoach to the Home Screen (Share → Add to Home Screen).
  - Clearing the browser's site data also deletes them.
  - **Save clips you care about to Photos/Gallery.**
- **What gets recorded:** the camera's full picture at up to 1080p, as MP4 where the browser supports it (iPhone Safari, recent Chrome), otherwise WebM. Some WebM files don't open in every phone gallery. If the camera gives a slightly wider picture than the 9:16 preview, the clip includes those edges.
- **Recording needs the screen on:** if you switch apps or lock the phone, recording stops and the clip so far is saved.
- **If the phone can't store a clip** (storage full, private browsing), ShotCoach opens it right away so you can save it to the phone.
- **Gemini free-tier limits:** once the daily limit is used up, the AI stops until it resets at midnight Pacific time. Free limits are per Google project, so everyone using your link shares them.
- **Uzbek voice:** iPhones and most Android phones don't include an Uzbek text-to-speech voice. ShotCoach falls back to the closest available voice (Turkish) and shows a note. The on-screen text is always correct Uzbek.
- **iPhone audio with the mic on:** while a web page is using the microphone, iOS can play speech more quietly. If the voice is too quiet, turn the volume up, or deny the microphone (you'll only lose the noise warning).
- **The screen must stay open.** Browsers pause the camera when you switch apps.
