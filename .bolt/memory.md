# Project memory

## Product intent & audience

- Static multi-page website, source files under `hk-finance/` folder (Hong Kong finance-themed site), including PWA manifest.
- Intended to be deployed via Bolt's Publish flow.

## Brand personality & voice

- Not yet established; no explicit branding guidance received so far.

## Visual design & UX direction

- Pure HTML/CSS/JS site with multiple pages, stylesheets, icon assets, and PWA config (manifest/asset output confirmed in build).
- No framework; plain static assets served as-is.

## Decisions, constraints & rationale

- Bolt's publish pipeline requires a formal build configuration; a bare copy script without a standard project manifest was insufficient.
- Current setup: a `package.json` with a `build` step that copies `hk-finance/` site files into `dist/` (standard build config format Bolt detects). Build verified locally with pages, styles, scripts, icons, and PWA files output correctly.
- Earlier fix still relevant: `dist` must not be in `.gitignore` — Bolt uses the gitignore list to see project files; it was removed previously.
- Treat all future changes as requiring the copy-to-`dist` build before publishing; keep `dist` un-ignored.
- Agreed fallback if publish still fails: recommend Netlify drag-and-drop deployment.

## Open questions & assumptions

- Assume the site needs no transpilation or asset processing — only static copying.
- Unconfirmed: full site structure/feature set, target audience details, deployment domain.
- Publish success after the standard build-config rebuild has not yet been confirmed by the user.
- User communicates in Traditional Chinese; replies should be in Traditional Chinese.