# Town Square: the plan

One static page, live at https://town-square-concept.vercel.app. No build step, no packages.

- `plan.html`: the page. It is also the home page (see `vercel.json`).
- `assets/plan/`: its pictures. `assets/*.css` and `assets/ts.js`: its styles and scroll effects.
- `vercel.json`: sends the addresses of the old pages to the plan.

## See it on your computer

Run `python3 -m http.server 3000` in this folder and open http://localhost:3000/plan.html.

## Putting changes live

A push to `main` deploys the live site. The Vercel project is on the free plan, which has one member, so Vercel only deploys when the newest commit is by that member (GitHub account `Sxivam`). Anyone else's commits are safe on GitHub but not live until Sxivam adds a commit on top.

## The old site

The other pages, the creator room, the ops console and the API were removed on 14 December 2026. Their last version is commit `6703781`.
