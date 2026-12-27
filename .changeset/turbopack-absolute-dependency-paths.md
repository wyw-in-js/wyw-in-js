---
'@wyw-in-js/turbopack-loader': patch
---

Styles that read a value imported from another module compile again under Next.js 15 with Turbopack. The build and the dev server could fail with `server relative imports are not implemented yet`. The generated code and CSS are the same as before.

On Next.js 15.3 to 16.1, the first `next build --turbopack` after a style file is added, as in a clean checkout, still fails: it does not find the `*.wyw-in-js.module.css` file that was generated during that build. Run the build again and it passes. In `next dev --turbopack` on Next.js 15.4, an edit of the imported value shows only after the file with the style is saved.
