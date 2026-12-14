# Town Square: the plan

One static page, live at https://town-square-concept.vercel.app. No build step, no packages.

- `plan.html`: the page. It is also the home page (see `vercel.json`).
- `assets/plan/`: its pictures. `assets/*.css` and `assets/ts.js`: its styles and scroll effects.
- `vercel.json`: sends the addresses of the old pages to the plan.

## See it on your computer

Run `python3 -m http.server 3000` in this folder and open http://localhost:3000/plan.html.

## Putting changes live

A push or merge to `main` deploys the live site, whoever made the commit. Other branches and pull requests get their own preview link.

Keep this repo public. The Vercel project is on the free plan, and while the repo was private Vercel blocked commits by anyone except the project's owner.

## The old site

The other pages, the creator room, the ops console and the API were removed on 14 December 2026. Their last version is commit `6703781`.
