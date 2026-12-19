# ALD CoreLedger — Modern Responsive Redesign

A clean, mobile-first redesign prototype for **ALD CoreLedger — Property & Land Transfer Financial Management**, using a cohesive **Deep Forest Emerald + Warm Ivory** palette, modern typography (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`), and WCAG-friendly touch targets (`>= 44×44px`).

## Files Included
- [`index.html`](./index.html) — Complete responsive UI with:
  - **Branded Loading Splash** (replaces plain unstyled `"Loading ALD CoreLedger..."`)
  - **Sign In** view (`#login-username`, `#login-password`)
  - **Forgot Password** view (`#rec-username`, `#rec-pin`, `#rec-new-password`) with staff guidance note
  - **Create Account** view (`#reg-fullname`, `#reg-username`, `#reg-password`, `#reg-confirm-password`)
  - **Sample Dashboard Theme Preview** (`.ald-sidebar`, `.ald-topbar`, `.ald-main`, KPI cards, horizontally scrollable ledger table, mobile drawer) — *illustrative data only, because the live authenticated dashboard could not be reached due to network connection resets (`ERR_CONNECTION_RESET`).*
- [`styles.css`](./styles.css) — Reusable CSS custom properties (`--ald-*`) and component classes ready to port into your Vite + Tailwind v4 + Cloudflare Workers codebase.
- [`app.js`](./app.js) — Pure vanilla JS for view switching, accessible password toggles (`aria-pressed`), digits-only 4-digit PIN input, inline validation alerts, mobile drawer toggle, and sample table search.

## What Improved vs. Current Live Auth Screen
1. **Unified Palette:** Replaced clashing neon-lime, coral, violet, and blue styles with cohesive Deep Forest (`#0f3d33`), Emerald focus (`#10b981`), Warm Gold accent (`#c8a96a`), and Warm Ivory (`#f5f6f2`).
2. **Consistent Focus States:** All inputs share a single emerald focus ring (`--shadow-focus`).
3. **Desktop Split-Screen & Shorter Laptop Fit:** Two-column layout on `>= 1024px` screens with tightened spacing so all 3 forms fit comfortably without awkward scrolling.
4. **Mobile-Friendly Touch Targets:** Upgraded `Forgot Password`, `Sign Up`, `Back to Sign In`, and password visibility buttons to `>= 44px` tap targets, used `16px` input text on mobile to prevent iOS auto-zoom, and added `safe-area-inset` padding.
5. **Clearer Recovery UX:** Added explicit guidance for non-admin staff on the Administrator PIN recovery screen.

## How to Open & Preview
Open [`index.html`](./index.html) directly in any browser (desktop or mobile device simulator). Click **Preview Theme** beneath the auth card to test the responsive dashboard shell and mobile sidebar drawer.

## Next Steps to Apply to Your Live App
1. Share your **source code / repository folder** (or copy the `:root` tokens from `styles.css` into your existing Vite/Tailwind CSS entry file and replace the legacy `.ald-auth` overrides).
2. If you want the **real inner dashboard modules** redesigned 1:1, share screenshots or the frontend source files so we can match every actual route, chart, table, and action.
3. Since `admin` credentials were shared in chat during review, consider changing that password once your redesign is finished.
