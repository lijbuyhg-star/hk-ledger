# Project memory

## Product intent & audience

- Static multi-page website, source files under `hk-finance/` folder (appears to be a Hong Kong finance-themed site).
- Intended to be deployed via Bolt's Publish flow.

## Brand personality & voice

- Not yet established; no explicit branding guidance received so far.

## Visual design & UX direction

- Pure HTML/CSS/JS site with multiple pages, stylesheets, and icon assets (icons confirmed present in build output).
- No framework or bundler; plain static assets.

## Decisions, constraints & rationale

- Project is pure HTML/JS with no build tooling, which caused Bolt's "no build configuration" publish error.
- Added a Node build script that copies the `hk-finance/` site files into `dist/` so Bolt's publish pipeline can find the build output; build verified locally.
- Second publish failure ("could not find build output directory") traced to `.gitignore` excluding `dist` — Bolt relies on the gitignore list to see project files. Removed `dist` from `.gitignore` and rebuilt; `dist` contents verified.
- Treat all future changes as requiring the copy-to-`dist` build step before publishing, and ensure `dist` stays un-ignored.

## Open questions & assumptions

- Assume the site needs no transpilation or asset processing — only static copying.
- Unconfirmed: full site structure/feature set, target audience details, deployment domain.
- Publish success after the `.gitignore` fix has not yet been confirmed by the user.