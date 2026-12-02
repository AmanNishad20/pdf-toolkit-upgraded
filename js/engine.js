/* ==========================================================================
   PDFSmith — document engine
   Everything runs in this browser tab. No network calls, no uploads.
   Depends on: pdf-lib (with encryption), pdf.js, JSZip (used by the UI).
   ========================================================================== */
(function (global) {
  'use strict';

  var PDFLib = global.PDFLib;
  var pdfjsLib = global.pdfjsLib;
  if (!PDFLib || !pdfjsLib) {
    throw new Error('PDF libraries did not load');
  }

  var PDFDocument = PDFLib.PDFDocument;
  var StandardFonts = PDFLib.StandardFonts;
  var rgb = PDFLib.rgb;
  var degrees = PDFLib.degrees;

  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  var PAGE_SIZES = {
    a4: [595.28, 841.89],
    letter: [612, 792],
    legal: [612, 1008],
    a5: [419.53, 595.28],
    a3: [841.89, 1190.55]
  };

  var MARGINS = { none: 0, small: 18, medium: 36, large: 54 };

  /* A tool may carry the password as `pdfPassword` (shared advanced field)
     or `password` (dedicated field on Lock / Unlock). Accept both. */
  function pwOf(opts) {
    if (!opts) { return ''; }
    if (opts.pdfPassword !== undefined && opts.pdfPassword !== null && String(opts.pdfPassword) !== '') {
      return opts.pdfPassword;
    }
    return opts.password || '';
  }

  /* ------------------------------------------------------------------ utils */

  function copy(u8) { return new Uint8Array(u8); }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  function fail(message, extra) {
    var e = new Error(message);
    if (extra) { Object.keys(extra).forEach(function (k) { e[k] = extra[k]; }); }
    return e;
  }

  function noop() {}

  function rangeArr(a, b) {
    var out = [];
    for (var i = a; i <= b; i++) { out.push(i); }
    return out;
  }

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    if (!/^[0-9a-fA-F]{6}$/.test(h)) { return rgb(0.7, 0.14, 0.1); }
    return rgb(
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    );
  }

  function bytesToBlob(data, mime) {
    return new Blob([data], { type: mime || 'application/octet-stream' });
  }

  /* -------------------------------------------------------------- open docs */

  async function openPdf(bytes, password) {
    var opts = {};
    if (password !== undefined && password !== null && String(password) !== '') {
      opts.password = String(password);
    }
    try {
      return await PDFDocument.load(copy(bytes), opts);
    } catch (e) {
      var msg = String((e && e.message) || '');
      if (e && (e.name === 'EncryptedPDFError' || /encrypt/i.test(msg))) {
        throw fail('This PDF is password protected. Open “Password-protected PDF?” below and enter the password.', { needsPassword: true });
      }
      if (/password/i.test(msg)) {
        throw fail('That password did not work. Please check it and try again.', { badPassword: true });
      }
      throw fail('This file could not be read as a PDF. It may be damaged, or it may not be a PDF at all.', { badFile: true });
    }
  }

  async function openPdfJs(bytes, password) {
    var params = {
      data: copy(bytes),
      isEvalSupported: false,
      useSystemFonts: true,
      cMapUrl: 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'vendor/standard_fonts/'
    };
    if (password !== undefined && password !== null && String(password) !== '') {
      params.password = String(password);
    }
    try {
      return await pdfjsLib.getDocument(params).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') {
        if (e.code === 2) {
          throw fail('That password did not work. Please check it and try again.', { badPassword: true });
        }
        throw fail('This PDF is password protected. Open “Password-protected PDF?” below and enter the password.', { needsPassword: true });
      }
      if (e && e.name === 'InvalidPDFException') {
        throw fail('This file could not be read as a PDF. It may be damaged, or it may not be a PDF at all.', { badFile: true });
      }
      throw fail('Could not open this PDF: ' + ((e && e.message) || 'unknown error'));
    }
  }

  /* --------------------------------------------------------- page selection */

  function expandToken(token, total) {
    var t = String(token).trim().toLowerCase().replace(/^page(s)?\s*/, '');
    if (!t) { return []; }
    if (t === 'all' || t === '*') { return rangeArr(1, total); }
    if (t === 'odd') { return rangeArr(1, total).filter(function (n) { return n % 2 === 1; }); }
    if (t === 'even') { return rangeArr(1, total).filter(function (n) { return n % 2 === 0; }); }
    var m = t.match(/^(\d*)\s*(?:-|–|—|to)\s*(\d*)$/);
    if (m) {
      var a = m[1] === '' ? 1 : parseInt(m[1], 10);
      var b = m[2] === '' ? total : parseInt(m[2], 10);
      if (isNaN(a) || isNaN(b)) { return []; }
      if (a > b) { var tmp = a; a = b; b = tmp; }
      a = Math.max(1, a);
      b = Math.min(total, b);
      return a <= b ? rangeArr(a, b) : [];
    }
    var n = parseInt(t, 10);
    if (!isNaN(n) && n >= 1 && n <= total) { return [n]; }
    return [];
  }

  function parsePageList(spec, total) {
    if (spec === undefined || spec === null || String(spec).trim() === '') {
      return rangeArr(1, total);
    }
    var parts = String(spec).split(/[,;]+/).filter(function (s) { return s.trim(); });
    var seen = {};
    var out = [];
    parts.forEach(function (p) {
      expandToken(p, total).forEach(function (n) {
        if (!seen[n]) { seen[n] = 1; out.push(n); }
      });
    });
    if (!out.length) {
      throw fail('No valid pages in “' + spec + '”. This PDF has ' + total + ' page' + (total > 1 ? 's' : '') + '.');
    }
    return out;
  }

  function parseGroups(spec, total) {
    var parts = String(spec || '').split(/[,;]+/).filter(function (s) { return s.trim(); });
    if (!parts.length) {
      throw fail('Enter at least one page range, for example 1-3, 4, 7-');
    }
    var groups = parts.map(function (p) { return expandToken(p, total); })
      .filter(function (g) { return g.length; });
    if (!groups.length) {
      throw fail('None of those page ranges exist. This PDF has ' + total + ' page' + (total > 1 ? 's' : '') + '.');
    }
    return groups;
  }

  /* ------------------------------------------------------------- rendering */

  function canvasToBytes(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(fail('Could not encode that page as an image.')); return; }
        blob.arrayBuffer().then(function (buf) {
          resolve(new Uint8Array(buf));
        }).catch(reject);
      }, type, quality);
    });
  }

  async function renderPage(page, scale) {
    var viewport = page.getViewport({ scale: scale });
    var w = Math.max(1, Math.floor(viewport.width));
    var h = Math.max(1, Math.floor(viewport.height));
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    await page.render({ canvasContext: ctx, viewport: viewport, background: '#ffffff' }).promise;
    return canvas;
  }

  /* --------------------------------------------------------------- images */

  function decodeViaElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('decode failed'));
      };
      img.src = url;
    });
  }

  async function decodeImage(file) {
    var hasBitmap = typeof createImageBitmap === 'function';
    var bitmap = null;
    try {
      bitmap = hasBitmap
        ? await createImageBitmap(file, { imageOrientation: 'from-image' })
        : await decodeViaElement(file);
    } catch (e1) {
      try {
        bitmap = hasBitmap ? await createImageBitmap(file) : await decodeViaElement(file);
      } catch (e2) {
        var name = (file && file.name) || 'image';
        if (/\.(heic|heif)$/i.test(name) || /heic|heif/i.test(file.type || '')) {
          throw fail('“' + name + '” is a HEIC/HEIF photo. Browsers cannot decode those — export it as JPG first (Photos → Share → Save as JPG).');
        }
        try {
          bitmap = await decodeViaElement(file);
        } catch (e3) {
          throw fail('“' + name + '” could not be read as an image.');
        }
      }
    }
    if (!bitmap || !bitmap.width || !bitmap.height) {
      throw fail('“' + ((file && file.name) || 'image') + '” appears to be empty.');
    }
    return bitmap;
  }

  async function embedImage(doc, file, maxDim, quality) {
    var type = String(file.type || '').toLowerCase();
    var name = String(file.name || '');
    var isJpeg = type === 'image/jpeg' || /\.jpe?g$/i.test(name);
    var isPng = type === 'image/png' || /\.png$/i.test(name);

    var bmp = await decodeImage(file);
    var w = bmp.width;
    var h = bmp.height;
    var needsResize = maxDim > 0 && Math.max(w, h) > maxDim;

    if (!needsResize && (isJpeg || isPng)) {
      var raw = new Uint8Array(await file.arrayBuffer());
      var img = isJpeg ? await doc.embedJpg(raw) : await doc.embedPng(raw);
      if (bmp.close) { bmp.close(); }
      return { img: img, w: w, h: h };
    }

    var scale = needsResize ? maxDim / Math.max(w, h) : 1;
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    var keepAlpha = isPng || type === 'image/png';
    if (!keepAlpha) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.drawImage(bmp, 0, 0, cw, ch);
    if (bmp.close) { bmp.close(); }

    var bytes;
    var embedded;
    if (keepAlpha) {
      bytes = await canvasToBytes(canvas, 'image/png');
      embedded = await doc.embedPng(bytes);
    } else {
      bytes = await canvasToBytes(canvas, 'image/jpeg', quality);
      embedded = await doc.embedJpg(bytes);
    }
    canvas.width = canvas.height = 0;
    return { img: embedded, w: cw, h: ch };
  }

  function pageBox(opts, imgW, imgH) {
    var size = opts.pageSize || 'a4';
    if (size === 'fit') {
      var pt = 72 / 150; // treat the image as 150 dpi
      return [Math.max(72, imgW * pt), Math.max(72, imgH * pt)];
    }
    var dims = PAGE_SIZES[size] || PAGE_SIZES.a4;
    var pw = dims[0];
    var ph = dims[1];
    var orientation = opts.orientation || 'auto';
    var landscape = false;
    if (orientation === 'landscape') { landscape = true; }
    else if (orientation === 'auto') { landscape = imgW > imgH; }
    if (landscape && ph > pw) { return [ph, pw]; }
    return [pw, ph];
  }

  async function imagesToPdf(files, opts, progress) {
    progress = progress || noop;
    if (!files || !files.length) { throw fail('Add at least one image first.'); }
    var doc = await PDFDocument.create();
    doc.setProducer('PDFSmith');
    doc.setCreator('PDFSmith');
    doc.setCreationDate(new Date());
    doc.setModificationDate(new Date());

    var maxDim = Number(opts.maxDim) || 0;
    var quality = Number(opts.quality) || 0.9;
    var margin = MARGINS[opts.margin] === undefined ? 18 : MARGINS[opts.margin];

    for (var i = 0; i < files.length; i++) {
      progress(i / files.length, 'Adding ' + (i + 1) + ' of ' + files.length);
      var embedded = await embedImage(doc, files[i], maxDim, quality);
      var box = pageBox(opts, embedded.w, embedded.h);
      var page = doc.addPage([box[0], box[1]]);
      var availW = Math.max(1, box[0] - margin * 2);
      var availH = Math.max(1, box[1] - margin * 2);
      var scale = Math.min(availW / embedded.w, availH / embedded.h);
      var dw = embedded.w * scale;
      var dh = embedded.h * scale;
      page.drawImage(embedded.img, {
        x: (box[0] - dw) / 2,
        y: (box[1] - dh) / 2,
        width: dw,
        height: dh
      });
      await tick();
    }
    progress(0.98, 'Saving PDF');
    return doc.save({ useObjectStreams: true });
  }

  async function pdfToImages(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdfJs(bytes, pwOf(opts));
    try {
      var pages = parsePageList(opts.pages, doc.numPages);
      var dpi = Math.min(Math.max(Number(opts.dpi) || 150, 36), 400);
      var scale = dpi / 72;
      var format = opts.format === 'png' ? 'png' : 'jpeg';
      var type = format === 'png' ? 'image/png' : 'image/jpeg';
      var pad = String(doc.numPages).length;
      var out = [];
      for (var i = 0; i < pages.length; i++) {
        var pn = pages[i];
        progress(i / pages.length, 'Rendering page ' + pn + ' of ' + doc.numPages);
        var page = await doc.getPage(pn);
        var canvas = await renderPage(page, scale);
        var data = await canvasToBytes(canvas, type, Number(opts.quality) || 0.85);
        out.push({
          name: 'page-' + String(pn).padStart(pad, '0') + '.' + (format === 'png' ? 'png' : 'jpg'),
          data: data,
          mime: type
        });
        canvas.width = canvas.height = 0;
        page.cleanup();
        await tick();
      }
      return out;
    } finally {
      if (doc.destroy) { doc.destroy(); }
    }
  }

  async function thumbnails(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdfJs(bytes, pwOf(opts));
    try {
      var targetWidth = Number(opts.width) || 150;
      var out = [];
      for (var i = 1; i <= doc.numPages; i++) {
        var page = await doc.getPage(i);
        var base = page.getViewport({ scale: 1 });
        var scale = targetWidth / base.width;
        var canvas = await renderPage(page, scale);
        out.push({
          page: i,
          dataUrl: canvas.toDataURL('image/jpeg', 0.72),
          width: canvas.width,
          height: canvas.height
        });
        canvas.width = canvas.height = 0;
        page.cleanup();
        progress(i / doc.numPages, 'Building page previews');
        await tick();
      }
      return out;
    } finally {
      if (doc.destroy) { doc.destroy(); }
    }
  }

  /* ------------------------------------------------------------- compress */

  async function rasteriseToPdf(bytes, dpi, quality, password, progress) {
    var doc = await openPdfJs(bytes, password);
    try {
      var out = await PDFDocument.create();
      out.setProducer('PDFSmith');
      out.setCreator('PDFSmith');
      var scale = Math.min(dpi / 72, 3);
      for (var i = 1; i <= doc.numPages; i++) {
        var page = await doc.getPage(i);
        var base = page.getViewport({ scale: 1 });
        var canvas = await renderPage(page, scale);
        var jpg = await canvasToBytes(canvas, 'image/jpeg', quality);
        var img = await out.embedJpg(jpg);
        var p = out.addPage([base.width, base.height]);
        p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
        canvas.width = canvas.height = 0;
        page.cleanup();
        progress(i / doc.numPages);
        await tick();
      }
      return await out.save({ useObjectStreams: true });
    } finally {
      if (doc.destroy) { doc.destroy(); }
    }
  }

  async function compress(bytes, opts, progress) {
    progress = progress || noop;
    var presets = {
      light: [150, 0.86],
      balanced: [110, 0.72],
      strong: [80, 0.58]
    };
    var preset = presets[opts.level] || presets.balanced;
    var before = bytes.length;
    var best = copy(bytes);
    var mode = 'original';
    var firstError = null;

    // Pass 1 — lossless repack. Helps text-heavy PDFs without touching quality.
    try {
      var doc = await openPdf(bytes, pwOf(opts));
      var repacked = await doc.save({ useObjectStreams: true });
      if (repacked.length < best.length) {
        best = repacked;
        mode = 'repack';
      }
    } catch (e) {
      firstError = e;
      if (e.needsPassword || e.badPassword) { throw e; }
    }

    // Pass 2 — re-render every page as a JPEG. This is what really shrinks scans.
    try {
      progress(0.12, 'Optimising images');
      var raster = await rasteriseToPdf(bytes, preset[0], preset[1], pwOf(opts), function (p) {
        progress(0.12 + p * 0.83, 'Compressing pages');
      });
      if (raster.length < best.length) {
        best = raster;
        mode = 'raster';
      }
    } catch (e) {
      if (e.needsPassword || e.badPassword) { throw e; }
      if (!firstError) { firstError = e; }
    }

    if (mode === 'original' && firstError && firstError.badFile) { throw firstError; }

    return {
      data: best,
      before: before,
      after: best.length,
      mode: mode
    };
  }

  /* ------------------------------------------------------- merge and split */

  async function merge(items, opts, progress) {
    progress = progress || noop;
    if (!items || items.length < 2) { throw fail('Add at least two PDFs to merge.'); }
    var out = await PDFDocument.create();
    out.setProducer('PDFSmith');
    out.setCreator('PDFSmith');
    for (var i = 0; i < items.length; i++) {
      progress(i / items.length, 'Merging ' + (i + 1) + ' of ' + items.length);
      var src = await openPdf(items[i].bytes, items[i].password || pwOf(opts));
      var pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(function (p) { out.addPage(p); });
      await tick();
    }
    progress(0.97, 'Saving PDF');
    return out.save({ useObjectStreams: true });
  }

  async function split(bytes, opts, progress) {
    progress = progress || noop;
    var src = await openPdf(bytes, pwOf(opts));
    var total = src.getPageCount();
    var groups;

    if (opts.mode === 'each') {
      groups = rangeArr(1, total).map(function (n) { return [n]; });
    } else if (opts.mode === 'chunks') {
      var size = Math.max(1, parseInt(opts.chunk, 10) || 1);
      groups = [];
      for (var i = 1; i <= total; i += size) {
        groups.push(rangeArr(i, Math.min(total, i + size - 1)));
      }
    } else {
      groups = parseGroups(opts.ranges, total);
    }

    var out = [];
    var pad = String(groups.length).length;
    for (var g = 0; g < groups.length; g++) {
      progress(g / groups.length, 'Building file ' + (g + 1) + ' of ' + groups.length);
      var doc = await PDFDocument.create();
      var pages = await doc.copyPages(src, groups[g].map(function (n) { return n - 1; }));
      pages.forEach(function (p) { doc.addPage(p); });
      out.push({
        name: 'part-' + String(g + 1).padStart(pad, '0') + '.pdf',
        data: await doc.save({ useObjectStreams: true }),
        mime: 'application/pdf'
      });
      await tick();
    }
    return out;
  }

  /* ------------------------------------------------------- page arranging */

  async function buildFromPages(src, ops, opts) {
    var out = await PDFDocument.create();
    out.setProducer('PDFSmith');
    out.setCreator('PDFSmith');
    var pages = await out.copyPages(src, ops.map(function (o) { return o.src; }));
    pages.forEach(function (page, i) {
      out.addPage(page);
      var extra = (ops[i] && ops[i].rotate) || 0;
      if (extra) {
        var current = page.getRotation().angle || 0;
        page.setRotation(degrees(((current + extra) % 360 + 360) % 360));
      }
    });
    return out.save({ useObjectStreams: true });
  }

  async function organise(bytes, opts, progress) {
    progress = progress || noop;
    var src = await openPdf(bytes, pwOf(opts));
    var ops = opts.ops || [];
    if (!ops.length) { throw fail('Keep at least one page.'); }
    progress(0.5, 'Rebuilding PDF');
    return buildFromPages(src, ops, opts);
  }

  async function rotate(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdf(bytes, pwOf(opts));
    var total = doc.getPageCount();
    var targets = {};
    parsePageList(opts.pages, total).forEach(function (n) { targets[n] = 1; });
    var angle = Number(opts.angle) || 90;
    doc.getPages().forEach(function (page, i) {
      if (!targets[i + 1]) { return; }
      var current = page.getRotation().angle || 0;
      page.setRotation(degrees(((current + angle) % 360 + 360) % 360));
    });
    progress(0.8, 'Saving PDF');
    return doc.save({ useObjectStreams: true });
  }

  /* -------------------------------------------------------------- security */

  async function lock(bytes, opts, progress) {
    progress = progress || noop;
    var pw = String(opts.password || '');
    if (pw.length < 4) { throw fail('Choose a password with at least 4 characters.'); }
    if (opts.confirm !== undefined && opts.confirm !== pw) { throw fail('The two passwords do not match.'); }
    var doc = await openPdf(bytes, opts.pdfPassword);
    var allow = {
      printing: opts.allowPrint ? 'highResolution' : false,
      copying: !!opts.allowCopy,
      modifying: !!opts.allowModify,
      annotating: !!opts.allowModify,
      fillingForms: !!opts.allowModify,
      documentAssembly: !!opts.allowModify,
      contentAccessibility: true
    };
    doc.encrypt({
      userPassword: pw,
      ownerPassword: String(opts.ownerPassword || pw),
      permissions: allow,
      algorithm: opts.algorithm === 'AES-128' ? 'AES-128' : 'AES-256'
    });
    progress(0.7, 'Encrypting');
    return doc.save({ useObjectStreams: true });
  }

  async function unlock(bytes, opts, progress) {
    progress = progress || noop;
    var probe = null;
    try {
      probe = await PDFDocument.load(copy(bytes), { ignoreEncryption: true });
    } catch (e) {
      probe = null;
    }
    var wasEncrypted = !!(probe && probe.isEncrypted);
    var doc = await openPdf(bytes, pwOf(opts));
    progress(0.6, 'Removing protection');
    var data = await doc.save({ useObjectStreams: true });
    return { data: data, wasEncrypted: wasEncrypted };
  }

  /* ------------------------------------------------------------- decorate */

  async function watermark(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdf(bytes, pwOf(opts));
    var font = await doc.embedFont(StandardFonts.HelveticaBold);
    var text = String(opts.text || 'CONFIDENTIAL').slice(0, 200);
    var size = Math.min(Math.max(Number(opts.size) || 48, 6), 200);
    var opacity = Math.min(Math.max(Number(opts.opacity) || 0.15, 0.02), 1);
    var color = hexToRgb(opts.color || '#b42318');
    var angle = Number(opts.angle) || 0;
    var rad = angle * Math.PI / 180;
    var pages = doc.getPages();
    var tiled = opts.layout === 'tile';

    pages.forEach(function (page, i) {
      var box = page.getSize();
      var w = box.width;
      var h = box.height;
      var tw = font.widthOfTextAtSize(text, size);

      if (tiled) {
        var stepX = Math.max(tw + size * 1.8, 60);
        var stepY = Math.max(size * 3.2, 40);
        var row = 0;
        for (var y = stepY * 0.5; y < h + stepY; y += stepY) {
          for (var x = (row % 2 ? -stepX / 2 : 0); x < w + stepX; x += stepX) {
            page.drawText(text, {
              x: x, y: y, size: size, font: font, color: color,
              opacity: opacity, rotate: degrees(angle)
            });
          }
          row++;
        }
      } else {
        var px = w / 2 - Math.cos(rad) * tw / 2 + Math.sin(rad) * size * 0.36;
        var py = h / 2 - Math.sin(rad) * tw / 2 - Math.cos(rad) * size * 0.36;
        page.drawText(text, {
          x: px, y: py, size: size, font: font, color: color,
          opacity: opacity, rotate: degrees(angle)
        });
      }
      progress((i + 1) / pages.length, 'Stamping page ' + (i + 1));
    });

    return doc.save({ useObjectStreams: true });
  }

  async function pageNumbers(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdf(bytes, pwOf(opts));
    var font = await doc.embedFont(StandardFonts.Helvetica);
    var size = Math.min(Math.max(Number(opts.size) || 11, 5), 72);
    var margin = Math.min(Math.max(Number(opts.margin) || 28, 4), 200);
    var start = parseInt(opts.start, 10);
    if (isNaN(start)) { start = 1; }
    var fmt = String(opts.format || '{n}');
    var color = hexToRgb(opts.color || '#3f3a35');
    var pos = String(opts.position || 'bottom-center').split('-');
    var vertical = pos[0];
    var horizontal = pos[1] || 'center';
    var pages = doc.getPages();
    var last = start + pages.length - 1;

    pages.forEach(function (page, i) {
      if (opts.skipFirst && i === 0) { return; }
      var label = fmt.replace(/\{n\}/g, String(start + i)).replace(/\{total\}/g, String(last));
      var box = page.getSize();
      var tw = font.widthOfTextAtSize(label, size);
      var x = horizontal === 'left' ? margin
        : horizontal === 'right' ? box.width - margin - tw
          : (box.width - tw) / 2;
      var y = vertical === 'top' ? box.height - margin - size : margin;
      page.drawText(label, { x: x, y: y, size: size, font: font, color: color });
    });

    progress(0.8, 'Saving PDF');
    return doc.save({ useObjectStreams: true });
  }

  async function setInfo(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdf(bytes, pwOf(opts));
    if (opts.title !== undefined && opts.title !== '') { doc.setTitle(String(opts.title)); }
    if (opts.author !== undefined && opts.author !== '') { doc.setAuthor(String(opts.author)); }
    if (opts.subject !== undefined && opts.subject !== '') { doc.setSubject(String(opts.subject)); }
    if (opts.keywords !== undefined && opts.keywords !== '') { doc.setKeywords(String(opts.keywords).split(',').map(function (k) { return k.trim(); }).filter(Boolean)); }
    doc.setProducer('PDFSmith');
    doc.setModificationDate(new Date());
    progress(0.7, 'Saving PDF');
    return doc.save({ useObjectStreams: true });
  }

  async function readInfo(bytes, password) {
    var doc = await openPdf(bytes, password);
    var keywords = [];
    try { keywords = doc.getKeywords() ? String(doc.getKeywords()).split(',').map(function (s) { return s.trim(); }) : []; } catch (e) { keywords = []; }
    return {
      pages: doc.getPageCount(),
      title: doc.getTitle() || '',
      author: doc.getAuthor() || '',
      subject: doc.getSubject() || '',
      keywords: keywords.join(', '),
      size: bytes.length,
      encrypted: false
    };
  }

  /* ---------------------------------------------------------------- text */

  async function extractText(bytes, opts, progress) {
    progress = progress || noop;
    var doc = await openPdfJs(bytes, pwOf(opts));
    try {
      var pages = parsePageList(opts.pages, doc.numPages);
      var chunks = [];
      for (var k = 0; k < pages.length; k++) {
        var pn = pages[k];
        progress(k / pages.length, 'Reading page ' + pn);
        var page = await doc.getPage(pn);
        var content = await page.getTextContent();
        var lines = [];
        var line = '';
        var lastY = null;
        content.items.forEach(function (item) {
          if (typeof item.str !== 'string') { return; }
          var y = item.transform ? item.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 2.5) {
            if (line.trim()) { lines.push(line.trim()); }
            line = '';
          }
          line += item.str;
          if (item.hasEOL) {
            if (line.trim()) { lines.push(line.trim()); }
            line = '';
            lastY = null;
          } else {
            lastY = y;
          }
        });
        if (line.trim()) { lines.push(line.trim()); }
        chunks.push('--- Page ' + pn + ' ---\n' + lines.join('\n'));
        page.cleanup();
        await tick();
      }
      var text = chunks.join('\n\n').trim();
      if (!text.replace(/--- Page \d+ ---/g, '').trim()) {
        throw fail('No selectable text in those pages. This looks like a scanned PDF — try PDF to Images and read the pages as pictures.');
      }
      return text;
    } finally {
      if (doc.destroy) { doc.destroy(); }
    }
  }

  /* --------------------------------------------------------------- public */

  global.PDFSmithEngine = {
    imagesToPdf: imagesToPdf,
    pdfToImages: pdfToImages,
    thumbnails: thumbnails,
    compress: compress,
    merge: merge,
    split: split,
    organise: organise,
    rotate: rotate,
    lock: lock,
    unlock: unlock,
    watermark: watermark,
    pageNumbers: pageNumbers,
    setInfo: setInfo,
    readInfo: readInfo,
    extractText: extractText,
    parsePageList: parsePageList,
    pwOf: pwOf,
    bytesToBlob: bytesToBlob,
    openPdf: openPdf
  };
})(window);
