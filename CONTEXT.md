# CONTEXT

## Site map
- `/` (`pricing.html`): Temporary home URL — Pricing cards with Play Preview popup video reels and "Join for an early access" CTA
- `/app` (`pricing.html`): Aliased to Pricing so forwarded `/app/` links land on Pricing first
- `/beta` (`index.html`): Lorraine 24/7 Run main app (Gemini-style minimalist chat UI, left nav containers, single Run trigger, and Pricing icon link)
- `/landing` (`landing.html`): Landing page
- `/pricing` (`pricing.html`): Pricing page
- `/api/lorraine/[action]` (`api/lorraine/[action].js` -> `lib/lorraine/router.js`): Backend API routes + daily cron (`/api/lorraine/cron`)

## URLs
- GitHub: https://github.com/NewFrontier042826/lorraine-24-7-run
- Vercel: https://lorraine-24-7-run.vercel.app

## Status
- Extracted from `flicker-app-store-web` into standalone independent repository `NewFrontier042826/lorraine-24-7-run` and deployed to Vercel.
- Fixed Telegram approval link route collision (`?tgDecide=1`) and added Telegram credential validation + error reporting in `lib/lorraine/trial.js`.
- Added "View registered" admin passcode flow (`admin-registered`) to display registered emails and nicknames on the access gate, plus optional Nickname field on Early Access signup.
- Removed the `admin-panel` ("Expiring Single-User Codes") page from `js/w0-auth.js` so admin login enters the workspace directly (one code per user only).
- Added `kmnnt77@gmail.com` and `gc.creatorofficial@gmail.com` as built-in Gmail admins/owners (`lib/lorraine/gemini-guard.js`, `auth.js`, `trial.js`, `oauth-callback.js`) with automatic admin/trial session issuance, unlimited quota, and free tier switching across Basic/Pro/Enterprise/Millions.
- Fixed admin workspace entry so `admin-login` (`enterWorkspace`) and `admin-enter` issue a valid user session (`lorraine_sid`) alongside admin/trial cookies, unblocking direct workspace access from Admin Door, Sign-in Admin Access, and Pricing Admin Access.
- Removed `CRM` from the `pricing.html` page `<title>` (`Pricing — Lorraine`).
- Renamed `Filters` to `Batches` in `index.html`, `js/orchestrator.js`, and `js/w3-filters-tab.js`, rendered organized profiling batch cards per run, and added batch cards with per-batch automation buttons (`Run Auto Msg`, `Run Auto Email`, `Run Auto Call`) in `Work While You (Sleep Mode)`.
- Updated OAuth default return/fallback routes from `/lorraine/app/` and `flicker-app-store-web.vercel.app` to `/beta/` and `lorraine-24-7-run.vercel.app`, and added `Continue with Google` to the access gate (`js/w0-auth.js`).

## Next tasks
- Add `https://lorraine-24-7-run.vercel.app/api/lorraine/oauth-callback` to **Authorized redirect URIs** in Google Cloud Console (`client_id`: `164496468746-di06972u2kr35jbst1m2qelp3po1sqij.apps.googleusercontent.com`) to clear `Error 400: redirect_uri_mismatch`.
- Replace placeholder `[SENSITIVE]` values for `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in Vercel (`lorraine-24-7-run` -> Settings -> Environment Variables) and redeploy.
