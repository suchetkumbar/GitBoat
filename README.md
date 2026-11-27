# GitBoat ⛵

**Your GitHub story, told at sea.** Enter any GitHub username and GitBoat builds a procedurally generated 3D boat from that profile, sailing on an animated Gerstner-wave ocean.

Built with [Three.js](https://threejs.org/), [GSAP](https://gsap.com/) and [Vite](https://vite.dev/). No backend: the app talks directly to the public GitHub REST API from the browser.

## How your stats become a boat

| GitHub stat        | Boat feature              | Mapping                                      |
| ------------------ | ------------------------- | -------------------------------------------- |
| Public commits     | Hull size                 | Root curve, saturates at 3,000 commits       |
| Public repos       | Number of sails           | 1 per 4 repos, 1–6                           |
| Stars (non-fork)   | Deck lanterns             | 1 per 10 stars, 0–10                         |
| Followers          | Crew members              | 1 per 2 followers, 0–8                       |
| Following          | Fleet (companion boats)   | 1 per 2 following, 0–5                       |
| Account age        | Hull patina / rust        | Weathering starts after 5 years, full at 10  |
| Top language       | Hull shape & material     | e.g. JS/TS sleek, Rust/Go/C angular metal    |
| Avatar             | Flag                      | Flies from the tallest mast                  |

The same username always produces the same boat: random placement is seeded from the login.

**About the commit count:** it comes from GitHub's commit search, scoped to commits the user authored **in repositories they own** (`author:<user> user:<user>`). An unscoped `author:` search counts the same commit once per fork that contains it, which inflates popular projects by orders of magnitude. The trade-off: commits to other people's or organisations' repositories aren't counted. That search has a stricter rate limit; when it is unavailable, GitBoat falls back to an estimate from repository size and labels it **Commits (est.)**.

## Features

- **Compare mode:** pit two sailors head-to-head (`/?user=octocat&vs=torvalds`), with boats side by side, name tags, and a stat-by-stat verdict
- Shareable links: `/?user=octocat` opens that boat directly; browser Back/Forward work
- Hover or keyboard-focus a stat to highlight the matching part of the boat
- Day and night themes, ambient ocean audio, and a PNG snapshot with a name/stats caption
- Respects `prefers-reduced-motion`

## Running locally

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # unit tests (Vitest)
npm run lint      # ESLint
npm run build     # production build in dist/
```

## Deployment

Every push to `main` runs `.github/workflows/ci.yml`: lint → tests → build, then deploys `dist/` to GitHub Pages at **https://suchetkumbar.github.io/GitBoat/**. Pull requests run the checks but don't deploy.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

The build uses relative asset paths (`base: './'`), so it works under the Pages subpath without hardcoding the repo name.

## Rate limits

Unauthenticated requests are limited to about 60 per hour per IP (one search uses 3–7; a comparison twice that). If you hit the limit, open **"Hitting rate limits? Add a GitHub token"** on the landing page and paste a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) with **no permissions** (public data only). The token is stored only in your browser's `localStorage` and sent only to `api.github.com`.

## Project layout

```
src/
  main.js               App state machine, UI, URL routing, compare mode, snapshot
  compare.js            Stat definitions and head-to-head scoring (unit tested)
  api/github.js         GitHub fetching, caching, stats calculation
  boat/BoatBuilder.js   Stats → 3D geometry (pure mapping functions are unit tested)
  boat/BoatAnimator.js  Buoyancy, sails, flag, wake, entrance/exit, highlights
  scene/OceanScene.js   Renderer, camera, lights, sky, ocean; WAVES definition
  scene/shaders/        Gerstner-wave ocean shaders
tests/                  Vitest unit tests
```
