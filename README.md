# PDFSmith

A complete PDF toolkit that runs entirely in the browser. Thirteen tools, no server, no uploads, no accounts — and it installs as an app on Android, iPhone and desktop, then keeps working with the internet off.

**Tagline:** Every PDF job, right here.

---

## What's inside

| Tool | What it does |
|---|---|
| Images to PDF | Photos and scans → one PDF. A4/Letter/Legal/A5/A3 or fit-to-image, auto orientation, margins, optional downscaling for small files. Reorder pages before building. |
| PDF to Images | Every page (or a range) as JPG or PNG at 72/150/300 dpi. ZIP download for multi-page. |
| Compress PDF | Three levels. Tries a lossless repack first, then re-renders pages as JPEG, and keeps whichever file is smallest — so a text PDF never gets bigger. |
| Merge PDFs | Combine any number of PDFs in the order you choose. |
| Split PDF | Custom ranges (`1-3, 4, 7-`), every N pages, or single pages. ZIP download. |
| Organise Pages | Thumbnail grid: reorder, rotate or delete pages, then save. |
| Rotate PDF | 90° / 180° / 270° on all pages or a selected range. |
| Protect PDF | AES-256 (or AES-128) password, plus printing / copying / editing permissions. |
| Unlock PDF | Remove a password you already know. |
| Watermark | Text watermark — centred or tiled, size, opacity, angle and colour. |
| Page Numbers | Six positions, three formats (`1`, `1 / 12`, `Page 1 of 12`), start number, skip-cover option. |
| Extract Text | Pull selectable text out to a `.txt` file, with an on-screen preview. |
| PDF Details | Edit title, author, subject and keywords. |

Everything runs on-device with [pdf-lib](https://pdf-lib.js.org/) (the `@cantoo` fork, which adds AES encryption/decryption), [PDF.js](https://mozilla.github.io/pdf.js/) for rendering and [JSZip](https://stuk.github.io/jszip/) for archives. No analytics, no third-party requests, no backend.

---

## Deploy it

It is a plain static site — there is no build step and no dependencies to install. Upload the folder as-is.

**Netlify** — go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag the folder in. Done.

**Vercel** — `vercel --prod` from this folder, or import the folder in the dashboard. Framework preset: *Other*.

**Cloudflare Pages** — create a project, choose *Direct upload*, drop the folder in.

**GitHub Pages** — push the contents to a repo, then Settings → Pages → deploy from branch, root folder.

**Your own server** — copy the files to any directory served over **HTTPS**. The only hard requirement is HTTPS: service workers (and therefore installability and offline mode) do not run on plain `http://` except on `localhost`.

### Try it locally

```bash
cd pdfsmith
python3 -m http.server 8080
# open http://localhost:8080
```

Do not open `index.html` directly from the filesystem (`file://`) — the service worker, the PDF.js worker and the install prompt all need a real HTTP origin.

---

## Install as an app

- **Android / Chrome / Edge:** open the site, then tap **Install** in the top bar (or ⋮ → *Install app*). It lands on the home screen and opens full screen.
- **iPhone / iPad:** open in **Safari** → Share → **Add to Home Screen**.
- **Desktop:** the install icon in the address bar, or the **Install** button in the app.

The first visit caches the whole app (about 3 MB). After that it opens instantly and works with no connection — you can convert files on a flight or in a basement.

---

## Customising

- **Name / colours:** `manifest.webmanifest` (`name`, `short_name`, `theme_color`) and the `:root` variables at the top of `css/app.css`.
- **Icons:** replace the files in `icons/`. Keep the same filenames and sizes (192, 512, maskable 512, apple-touch 180, favicon). `icons/logo.svg` is the vector source.
- **Tools:** `js/app.js` holds a `TOOLS` array. Each entry declares its fields and a `run()` function; the UI builds itself from that. `js/engine.js` holds the document logic.
- **Version bump:** change `VERSION` in `sw.js` whenever you deploy new files, otherwise returning visitors keep the cached copy for one more load.

---

## Honest limits

- **Compression is lossy** when it uses the re-render path: text stops being selectable. The app always tells you which path it used, and never returns a file bigger than the original.
- **Unlock removes protection you know the password for.** It cannot guess or crack a password — no browser tool can.
- **HEIC/HEIF photos** (iPhone default) can't be decoded by browsers. Export as JPG first.
- **Scanned PDFs have no text layer**, so Extract Text will say so instead of returning an empty file.
- Very large files (100 MB+) work but are limited by the device's memory — a phone will struggle sooner than a laptop.

---

## Structure

```
index.html              app shell + SVG icon sprite
manifest.webmanifest    PWA manifest, icons, shortcuts
sw.js                   service worker: precache + offline
css/app.css             design system, light + dark
js/engine.js            all PDF operations
js/app.js               tools, routing, UI, PWA wiring
vendor/                 pdf-lib, PDF.js (+ worker, cmaps, fonts), JSZip
fonts/                  self-hosted woff2 (works offline)
icons/                  app icons and logo
```

## Tested

Verified end-to-end in headless Chromium: all 13 tools produce valid output, encrypted files open only with the right password, page counts/rotations/metadata are correct, invalid input is rejected with a readable message, the app boots with the network switched off, and the layout holds from 320 px to desktop with no console errors.

Browser support: Chrome/Edge 90+, Safari 15+, Firefox 90+, Samsung Internet 15+.
