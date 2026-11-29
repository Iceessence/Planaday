# Planaday Visual & UX Verification Report (Chrome 158 CDP)

**Browser:** `Chrome/158.0.8127.88` (Headless CDP)  
**Server:** Isolated ephemeral Fastify + SQLite instance serving production `dist/`  
**Evidence Folders:** `evidence/before/` (16 PNGs) & `evidence/after/` (29 PNGs)  

## 1. Visual Defects Found & Fixed Through Direct Inspection

1. **Mobile `Decor` / `Ink` Toolbar Overlapping `Planned View` (MR-011)**:
   - **Before (`evidence/before/mobile-390-00-landing.png` / `mobile-390-05-daily.png`)**: Mobile `.dp-paper-sheet { padding: 12px !important; }` collapsed the top clearance of `.dp-book-page`, placing the floating `Decor` and `Ink` buttons directly on top of `Planned View`.
   - **After (`evidence/after/mobile-390-05b-daily-book.png`)**: Added `.dp-decor-toolbar` class and `padding-top: 52px !important` clearance. Measured bounding rectangles confirm `decorBottom: 92.45 px < plannedTop: 108.45 px` (`overlapsPlanned: false`, `overlapsHeading: false`).
2. **Sticky Topbar vs. Scrolled `Decor`/`Ink` Z-Index Tie (MR-011)**:
   - **Observed during first AFTER inspection**: `.dp-topbar` (`z-index: 15`) tied with `.dp-decor-toolbar` (`zIndex: 15`), letting scrolled page controls paint over the `Synced` pill.
   - **Fix & Re-verification**: Raised `.dp-topbar` to `z-index: 30` and set `scroll-padding-top: calc(56px + env(safe-area-inset-top, 0px))`. Re-captured `mobile-390-05b-daily-book.png` visually confirms crisp separation below the topbar.
3. **Mobile `More` Drawer Tile Truncation at 390px (MR-010)**:
   - **Observed during first AFTER inspection**: Adding favorite ★ toggles beside 2-column `.dp-mobile-tile-grid` tiles truncated labels (`Quick Gl...`, `Today S...`, `Flow Cal...`).
   - **Fix & Re-verification**: Updated `.dp-mobile-tile-grid` to `repeat(auto-fit, minmax(min(100%, 220px), 1fr))`. Re-captured `evidence/after/mobile-390-more-drawer.png` shows full, crisp labels (`Quick Glance`, `Home`, `Today Spread`) with full-size touch star buttons.

## 2. Verified AFTER Screenshots Inventory

| Screenshot | Viewport & Theme | Verified Elements |
| --- | --- | --- |
| `evidence/after/desktop-1440-00-landing.png` | 1440×900 Light | Flow Calendar startup hub, shared PeriodNavToolbar (`Calendar/Day/Week/Month/Year`), reordered Plan sidebar |
| `evidence/after/desktop-1440-dark-calendar.png` | 1440×900 Dark (`Midnight Studio`) | High-contrast dark surfaces, crisp gridlines, readable pills & buttons |
| `evidence/after/desktop-1440-02-daily.png` | 1440×900 Light | Unified Today Spread with Open-Book 2-page layout, Decor/Ink margin clearance, Daily Journal + Other Notes |
| `evidence/after/desktop-1440-planner-week.png` | 1440×900 Light | Weekly 7-day spread, KPI strip, Period Priorities, canonical Period Notes |
| `evidence/after/desktop-1440-planner-month.png` | 1440×900 Light | 6×7 Month grid with muted outside-month padding cells & isolated this-month KPIs |
| `evidence/after/desktop-1440-planner-year.png` | 1440×900 Light | 365-day mosaic + 12 monthly summary cards + year reflection & notes |
| `evidence/after/desktop-1440-settings-mobilenav.png` | 1440×900 Light | Startup View, Calendar Click Action, Android Bottom Nav Live Preview (`Flow Calendar | Notes | Tasks | Chores | More (Locked)`), reorder/label/scope controls |
| `evidence/after/mobile-390-00-landing.png` | 390×844 Light | Clean 5-column bottom bar (`Calendar / Notes / Tasks / Chores / More`), zero overflow |
| `evidence/after/mobile-390-more-drawer.png` | 390×844 Light | Pinned Settings & Quick Capture, searchable drawer, full-width non-truncated module tiles with ★ Favorites |
| `evidence/after/mobile-390-05b-daily-book.png` | 390×844 Light | Scrolled Daily Spread proving topbar z-index clearance & zero `Decor`/`Ink` overlap |
| `evidence/after/mobile-360-02-daily.png` | 360×800 Light | Narrow-phone zero horizontal overflow (`docOverflow: false`) |
| `evidence/after/desktop-1920-01-calendar.png` | 1920×1080 Light | Wide-desktop balanced max-width layout, zero overflow |
