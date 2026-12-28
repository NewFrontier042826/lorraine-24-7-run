# CONTEXT

## Site map
- `/` (`index.html`, with 308 redirects from `/beta` and `/app` -> `/`): Master URL — Lorraine 24/7 Run main app (radial filter wheel, deduplicated sidebar nav & footer, topbar `About` and `Pricing` page tabs, and single Run trigger)
- `/about` (`about.html`, with 308 redirect from `/landing` -> `/about`): About page — Hero (headline, concise value prop, Early Access CTA + live Beta slots pill) -> inline Live Preview (`LorrainePreview.mountInline`, non-looping)
- `/pricing` (`pricing.html`): Pricing tiers page (`Tens`, `Hundreds`, `Thousands`, `Millions`) with Own SIM / Managed Cloud toggle and live Beta slots badge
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
- Updated OAuth default return/fallback routes from `/lorraine/app/` and `flicker-app-store-web.vercel.app` to `/beta/` and `lorraine-24-7-run.vercel.app`, added `Continue with Google` to the access gate (`js/w0-auth.js`), added `https://lorraine-24-7-run.vercel.app/api/lorraine/oauth-callback` to Google Cloud Console (`Lorraine Web` OAuth client), enabled Gmail, Sheets, Drive, Calendar, Generative Language APIs + all 8 OAuth Data Access scopes in `My Project 39328` (`circular-ally-514210-c9`), and added `SEMAPHORE_API_KEY` in Vercel for PH SMS.
- Added per-user **BYO Carrier Keys** (`save-byo-telecom` in `lib/lorraine/auth.js`, `js/w0-auth.js`, prioritized over env vars in `sms.js` & `call.js`) and **Native SMS** (`sms:` link in `js/w2-outreach.js`).
- Enabled automatic `tel:` dialer launch on Basic tier (`!ent.voip`) when `startActiveLeadOutreach` runs in `js/orchestrator.js`.
- Fixed `BGC` / PH preset disambiguation (`Bonifacio Global City (BGC), Taguig, Metro Manila, Philippines`), Nominatim `countrycodes=ph` scoping, `+63` phone country validation, and Basic native dialer foreign-number guard (`lib/lorraine-core.js`, `pipeline.js`, `scrape.js`, `call.js`, `js/orchestrator.js`).
- Added `Remove` button on lead rows in container views (`The Leads`, `For Follow-Up`, `Cold Clients`) backed by `remove-lead` in `lib/lorraine/pipeline.js`.
- Replaced Follow-Up Rules inputs with a giant date/time text display per lead, Ascending/Descending sort toggle, and `Run` button in `For Follow-Up` (`js/orchestrator.js`).
- Renamed `For Follow-Up` to `Follow-ups` across `index.html`, `js/orchestrator.js`, and `js/pricing-preview.js`.
- Added `"How to use this?"` button (`#howToUseBtn`) beside `#themeToggleBtn` in `index.html` / `css/app.css`, wired to a 5-step animated sales cycle navigation popup video (`js/howto-video.js`).
- Grouped `Call`, `SMS`, and `Email` buttons under a `"Follow-up:"` label row below the `"Decide:"` row on Decision Board lead cards (`js/orchestrator.js`).
- Added per-user special quota override (`SPECIAL_USER_OVERRIDES` / `getUserLimits` in `lib/lorraine/gemini-guard.js` and daily VoIP call cap in `lib/lorraine/call.js`) granting `artistonthejob@gmail.com` 25 daily Gemini calls, 20 daily research runs (200 trial), 6 RPM, and 25 daily VoIP calls.
- Restructured `pricing.html` (`/` and `/pricing`) into a Hero-first -> Live Preview -> Pricing below layout, adding `LorrainePreview.mountInline` in `js/pricing-preview.js`.
- Removed and merged redundant text displays and redirections: deleted stale `landing.html`, consolidated `/`, `/pricing`, `/app`, and `/landing` routes in `vercel.json`, updated `index.html` Pricing link to `/#pricing`, removed duplicate hero eyebrow/`Watch Live Demo`/beta note/slots pill, removed duplicate step pills/bottom scrubber/fullscreen preview modal and card `Play Preview` buttons, removed duplicate tier badges/redundant feature bullets, and removed duplicate footer nav links.
- Promoted the main app (`index.html`, former `/beta`) to own the master root URL `/` in `vercel.json` (keeping `/beta` aliased to `index.html` and `/pricing`, `/app`, `/landing` serving `pricing.html`), updated `index.html` Pricing link to `/pricing#pricing`, and updated OAuth defaults and `pricing.html`/`js/pricing-preview.js` CTAs from `/beta/` to `/`.
- Moved Hero and inline Live Preview to `/about` (`about.html`, routed in `vercel.json`) with `About` / `Pricing` header nav links across both pages, keeping `/pricing` (`pricing.html`) focused on pricing tiers.
- Removed redundant navigations and closed user-flow loops (`about.html`, `pricing.html`, `js/pricing-preview.js`, `vercel.json`, `index.html`, `css/app.css`, `js/w0-auth.js`, `js/orchestrator.js`, `js/howto-video.js`): removed duplicate `/` brand links and current-page self-links on `/about` and `/pricing`, closed endless preview playback loop, 308-redirected `/beta` and `/app` -> `/` and `/landing` -> `/about`, deduplicated sidebar brand/New Run and Account/tier pill buttons, added topbar `Pricing` link on unauthenticated gate, added 1-click `Unlock Workspace Now` on early-access approval, fixed signed-in `?invite=1` gate trap and slots counter mismatch, fixed `cleanPrompt` and Materials lock/title checks, removed dead views (`appointments`, `the_leads`), and synced `js/howto-video.js` sidebar labels.
- Replaced the sidebar icon-only Pricing link and gate-only Pricing back link in `index.html` / `css/app.css` / `js/orchestrator.js` with always-visible topbar clickable page tabs (`About` -> `/about`, `Pricing` -> `/pricing`).
- Matched reference screenshot UI (`index.html`, `css/app.css`, `js/w1-radial-filters.js`, `js/orchestrator.js`): sidebar collapse `<` toggle, `+ New Lead Research`, `Sign In` sidebar footer button (bypassed when logged in), wheel visible by default on `/`, uncolored slices by default with lavender fill + checkmark icon on tap/selection, `Start here` header + `Research Leads` center + progress bar & estimated match, `Presentation Materials` and `Clones` kept locked for all users (incl. admin/dev), topbar `About` + `How to use this?` + Moon/Sun theme toggle (`lorraine_theme`).

## Next tasks
- Replace placeholder `[SENSITIVE]` values for `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in Vercel (`lorraine-24-7-run` -> Settings -> Environment Variables) and redeploy.
- Optional third-party keys in Vercel when needed: `TWILIO_*` / `TELNYX_*` (VoIP/Call/Intl SMS), `ZOOM_ACCOUNT_ID` / `ZOOM_CLIENT_ID` / `ZOOM_CLIENT_SECRET` (Enterprise/Millions Zoom), and `CRON_SECRET`.
