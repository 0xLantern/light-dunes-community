# Light Dunes Community

*Many grains, one dune.*

A tech community for Christians and churches in the UAE: developers, AI
engineers, IT, digital marketing, software and apps. Members build together,
see what churches need, offer their skills and stay connected. It runs as a non-profit:
everything is free, and members pay or donate what they can.

Brand assets (icon, wordmark, colours, voice) live in `brand/`; the shareable
brand guide is `brand/guide.html`, published privately at
https://claude.ai/artifact/Nru1LbfBzSF8FHZa54m3Dv. Anything seen
before sign-in, emails included, stays free of faith language; see
`brand/voice.md`.

Laid out like Kape Tools (kape.tools/workspace), with BrewedOps' permission.
None of their files are served; the screens are rebuilt in this repo and backed
by its own API. Keep the written permission on file.

## What's in it

- `/workspace` — the members' app: announcements home, desk (task board,
  time tracker, sheet, calendar, links, snippets, clients and invoices),
  Needs (what churches ask for; members offer to help), community feed, chat
  and leaderboard, mini tools, AI writing tools, profile, and the Support page.
  Job boards, the application tracker and clients/invoices are off the menu
  (the app now serves a Christian tech community); their pages still exist.
- `/admin` — the owner's page: announcements, needs (post, close, see who
  offered), feed and chat moderation,
  donations to confirm, and the "How to donate" text.
- `api/community.ts` — the API; each `api/_*.ts` part answers its own
  `?action=`. Data in Upstash Redis under `community:v1:`.
- Hosted on Vercel (hack.xerxesduane.com): `api/community.ts` runs as a
  function; everything else is the built app (`dist/`). The single-page
  fallback and security headers are in `vercel.json`.

Members sign in with an emailed link (no passwords). A donation is reported by
the member and confirmed by the owner, which shows a Supporter badge for a
year. No money moves in code, and nothing is locked behind donating.

## Bible study helper

`/workspace/study` (no menu item yet). A member asks a Bible question; Claude Sonnet 5.5 returns a short answer and a list of references, never verse text. `api/_refs.ts` checks each reference against `api/bible-index.json`, and the page shows the verses from `public/bible/<VERSION>/<book>.json`. It shares the 20-a-day AI allowance with the writing tools and stores nothing about the question.

The texts are the Berean Standard Bible (public domain since 2023) and the King James Version (public domain), exported from Nerem's database:

```
python scripts/export-bible.py
python scripts/export-bible.py --check
```

The export opens the database read-only and needs the machine that holds Nerem. The output is committed, so the app never needs it.

## Environment variables (Vercel)

| Variable | What |
|---|---|
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST (any `*_UPSTASH_REDIS_REST_*` or `*_KV_REST_API_*` pair works) |
| `RESEND_API_KEY` | Sign-in and notification emails |
| `COMMUNITY_FROM` | Sender, on a domain verified in Resend, e.g. `Light Dunes <hello@hack.xerxesduane.com>` |
| `OWNER_PASSWORD` | Password for `/admin` |
| `OWNER_EMAIL` | Where donation notices go |
| `ANTHROPIC_API_KEY` | AI tools on Claude Sonnet 5.5 (20 requests per member per day, `src/community/plans.ts`) |

Set them in the Vercel project's Environment Variables, then redeploy.
For local runs, `vercel env pull` writes them to `.env.local` (ignored by git).

## Develop

```
npm install
npm run dev        # then open http://localhost:5173/workspace?demo for sample data
npm test
npm run build
vercel dev         # the app and the API together, locally
```

Pushing to `main` deploys to production on Vercel.

`?demo` only works on the dev server; it is not in production builds.
