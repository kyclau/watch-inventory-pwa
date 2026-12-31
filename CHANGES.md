# Watch Inventory PWA — review fixes

Prepared 2026-12-31 from `kyclau/watch-inventory-pwa` (main). Design and
data compatibility kept: IndexedDB name `KLWatchCabinetDB`, store
`watches`, and all existing fields unchanged, so existing records load
as before (missing new fields default sensibly, e.g. status = Owned).
Note: `logo.png` and `icons/` were not copied — keep the existing ones
in the repo when uploading these files.

## Bug fixes
1. **Service worker** — now registered (`./service-worker.js`, relative
   so it works under the GitHub Pages sub-path). Asset paths are
   relative (`./…`). Network-first for HTML/JS/CSS with cache fallback
   (updates picked up immediately, offline still works), cache-first
   for other same-origin assets, non-GET/cross-origin requests bypass
   the cache. Cache version bumped to `kl-watch-cabinet-v11`.
2. **Import safety + merge mode** — imported `id` is stripped, so an
   import can no longer overwrite an existing watch by id. Matches
   are detected by serial number, or by brand + model + module (all
   three present); a blank module number no longer makes watches
   "duplicates", and duplicates within the import file itself are
   handled too. The Sync modal gains an **"Update existing watches
   (merge)"** toggle (default off): off keeps the old behaviour
   (matches skipped); on updates a matching watch in place, keeping
   its existing id, with only the non-empty imported values
   overwriting (images replaced only if the import has images), so a
   partial file — e.g. dimensions filled in elsewhere — merges
   without wiping other fields. The result alert reports
   added / updated / skipped. Re-importing the same file now works
   (file input is reset after each pick).
3. **Exchange-rate cache** — rates are now actually stored per
   currency with a timestamp (1-hour cache), instead of refetching
   every time. Custom ("Other") currency codes are honoured.
4. **Duplicate `sortWatches`** — the first, dead definition removed.
5. **HTML escaping** — brand/model/status/detail fields/gallery are
   escaped before `innerHTML`; the URL field is a clickable link only
   for `http:`/`https:` URLs.

## Improvements
6. **Photos** — selected images are resized to max 1200px and stored
   as JPEG quality 0.82 (fallback to original on failure), grid and
   thumbnail images use `loading="lazy"`, and the external
   placehold.co placeholder is replaced with a local inline SVG.
7. **Search** — free-text search box across brand, model, module,
   serial, description, seller, location, movement, battery, status.
   Clear-filters also clears the search.
8. **Stats** — stats bar is a compact pull-down, collapsed by default
   to one line (watch count, filter indicator when active, total HK$
   value from Final Price HKD of the watches currently shown, and a
   chevron). Tapping expands it to show the total value and one brand
   per line (`Brand × count — HK$ value`, the brand's total Final
   Price HKD, right-aligned; sorted by count descending, then name).
   The expanded/collapsed state is not remembered between visits.
9. **New fields** — Status (Owned/Sold/Wishlist, with filter and a
   badge on non-Owned cards), Serial Number, Battery/Service Date,
   Shipping/Fees (same currency, included in the Final Price HKD
   conversion), Strap and Strap/Lug Width. Wired through form, edit,
   detail view, search and export/import.
10. **Backup & delete safety** — Export now works in the iOS
    standalone PWA (where `a.click()` downloads silently fail): it
    offers the JSON via the share sheet first
    (`navigator.canShare`/`navigator.share` with a `File`, so
    "Save to Files" works), falls back to a normal download, then to
    opening the blob URL. The last-export date is recorded only
    after a share/download actually succeeds — cancelling the share
    sheet does not count. Sync modal shows the last export date with
    a warning if never exported or over 30 days ago (stored in
    localStorage). Deleting a watch shows a 10-second
    Undo toast that restores the record with its original id.
    Editing a watch now preserves its original Saved Date.
11. **Accessibility** — removed `user-scalable=no`/`maximum-scale`,
    added `viewport-fit=cover`, `label for=` attributes, aria-labels
    on emoji/icon buttons, and safe-area padding (app container,
    modal actions, toast).
12. **Manifest** — theme/background unified to `#000000` (matching
    the app), `scope` changed to relative `./`.

## Files
- `index.html`, `app.js`, `styles.css`, `manifest.json`,
  `service-worker.js` — updated, ready to upload over the repo copies.
- `CHANGES.md` — this file (optional to upload).
