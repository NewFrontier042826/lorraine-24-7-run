# CONTEXT

## Site map
- `/` (`pricing.html`): Temporary home URL — Pricing cards with Play Preview popup video reels and "Join for an early access" CTA
- `/app` (`index.html`): Lorraine 24/7 Run main app (Gemini-style minimalist chat UI, left nav containers, single Run trigger, and Pricing icon link)
- `/landing` (`landing.html`): Landing page
- `/pricing` (`pricing.html`): Pricing page
- `/api/lorraine/[action]` (`api/lorraine/[action].js` -> `lib/lorraine/router.js`): Backend API routes + daily cron (`/api/lorraine/cron`)

## URLs
- GitHub: https://github.com/NewFrontier042826/lorraine-24-7-run
- Vercel: https://lorraine-24-7-run.vercel.app

## Status
- Extracted from `flicker-app-store-web` into standalone independent repository `NewFrontier042826/lorraine-24-7-run` and deployed to Vercel.

## Next tasks
- Verify environment variables (Upstash KV, Gemini API, Twilio, Google OAuth) in the `lorraine-24-7-run` Vercel project if needed.
