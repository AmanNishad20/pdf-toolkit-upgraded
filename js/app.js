/* ==========================================================================
   PDFSmith — app shell, tools and UI
   ========================================================================== */
(function () {
  'use strict';

  var Engine = window.PDFSmithEngine;
  var view = document.getElementById('view');
  var toastBox = document.getElementById('toasts');
  var modal = document.getElementById('modal');
  var modalBody = document.getElementById('modalBody');

  var state = {
    files: [],
    values: {},
    busy: false,
    result: null,
    organize: null,
    toolId: null
  };

  var bytesCache = new WeakMap();

  /* ------------------------------------------------------------------ utils */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function icon(name, cls) {
    return '<svg class="ico ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function fmtBytes(n) {
    if (!n && n !== 0) { return ''; }
    if (n < 1024) { return n + ' B'; }
    if (n < 1024 * 1024) { return (n / 1024).toFixed(1) + ' KB'; }
    if (n < 1024 * 1024 * 1024) { return (n / (1024 * 1024)).toFixed(1) + ' MB'; }
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function baseName(name) {
    return String(name || 'document').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
  }

  function safeName(name, fallback) {
    var n = String(name || '').replace(/[\\/:*?"<>|\n\r]+/g, '-').trim();
    return n || fallback || 'pdfsmith-output';
  }

  function toast(message, kind) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind === 'err' ? 'err' : 'ok');
    el.innerHTML = icon(kind === 'err' ? 'close' : 'check') + '<span>' + esc(message) + '</span>';
    toastBox.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, 260);
    }, kind === 'err' ? 5200 : 3200);
  }

  function openModal(html) {
    modalBody.innerHTML = html;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    var focusable = modalBody.querySelector('button, [href]');
    if (focusable) { focusable.focus(); }
  }

  function closeModal() {
    modal.hidden = true;
    modalBody.innerHTML = '';
    document.body.style.overflow = '';
  }

  async function bytesFor(file) {
    if (bytesCache.has(file)) { return bytesCache.get(file); }
    var bytes = new Uint8Array(await file.arrayBuffer());
    bytesCache.set(file, bytes);
    return bytes;
  }

  function isPdfFile(file) {
    return /pdf$/i.test(file.type || '') || /\.pdf$/i.test(file.name || '');
  }

  function isImageFile(file) {
    return /^image\//i.test(file.type || '') || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name || '');
  }

  function triggerDownload(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
  }

  /* ------------------------------------------------------------------ tools */

  var ADV_PASSWORD = {
    type: 'password',
    name: 'pdfPassword',
    label: 'PDF password',
    value: '',
    hint: 'Only if this PDF is already locked.',
    advanced: true
  };

  var TOOLS = [
    {
      id: 'img2pdf',
      title: 'Images to PDF',
      blurb: 'Turn photos and scans into one tidy PDF.',
      icon: 'image',
      accept: 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif',
      hint: 'JPG, PNG, WebP · several files welcome',
      multiple: true,
      cta: 'Create PDF',
      fields: [
        { type: 'select', name: 'pageSize', label: 'Page size', value: 'a4', options: [
          { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' },
          { value: 'legal', label: 'Legal' }, { value: 'a5', label: 'A5' },
          { value: 'a3', label: 'A3' }, { value: 'fit', label: 'Fit to image' }
        ] },
        { type: 'select', name: 'orientation', label: 'Orientation', value: 'auto', options: [
          { value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' },
          { value: 'landscape', label: 'Landscape' }
        ] },
        { type: 'select', name: 'margin', label: 'Margin', value: 'small', options: [
          { value: 'none', label: 'None' }, { value: 'small', label: 'Small' },
          { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }
        ] },
        { type: 'select', name: 'maxDim', label: 'Image quality', value: 1800, options: [
          { value: 0, label: 'Original' }, { value: 2500, label: 'High (2500 px)' },
          { value: 1800, label: 'Balanced (1800 px)' }, { value: 1200, label: 'Small file (1200 px)' }
        ], hint: 'Downscaling big photos makes much smaller PDFs.' },
        { type: 'text', name: 'filename', label: 'File name', value: 'images.pdf' }
      ],
      run: async function (ctx) {
        var data = await Engine.imagesToPdf(ctx.files, ctx.values, ctx.progress);
        return {
          files: [{ name: ensureExt(ctx.values.filename, 'pdf', 'images.pdf'), data: data, mime: 'application/pdf' }]
        };
      }
    },

    {
      id: 'pdf2img',
      title: 'PDF to Images',
      blurb: 'Every page as a PNG or JPG you can share.',
      icon: 'images',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Convert to images',
      fields: [
        { type: 'select', name: 'format', label: 'Format', value: 'jpeg', options: [
          { value: 'jpeg', label: 'JPG (smaller)' }, { value: 'png', label: 'PNG (sharp text)' }
        ] },
        { type: 'select', name: 'dpi', label: 'Resolution', value: 150, options: [
          { value: 72, label: 'Screen (72 dpi)' }, { value: 150, label: 'Standard (150 dpi)' },
          { value: 300, label: 'Print (300 dpi)' }
        ] },
        { type: 'select', name: 'quality', label: 'JPG quality', value: 0.85, options: [
          { value: 0.92, label: 'High' }, { value: 0.85, label: 'Good' }, { value: 0.7, label: 'Compact' }
        ], showIf: function (v) { return v.format === 'jpeg'; } },
        { type: 'text', name: 'pages', label: 'Pages', value: 'all', placeholder: 'all, or 1-3, 5' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var out = await Engine.pdfToImages(bytes, ctx.values, ctx.progress);
        return {
          files: out,
          note: out.length + ' page' + (out.length > 1 ? 's' : '') + ' exported from “' + ctx.files[0].name + '”.',
          zipName: baseName(ctx.files[0].name) + '-pages'
        };
      }
    },

    {
      id: 'compress',
      title: 'Compress PDF',
      blurb: 'Shrink a heavy PDF without wrecking it.',
      icon: 'compress',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Compress',
      fields: [
        { type: 'select', name: 'level', label: 'How hard?', value: 'balanced', options: [
          { value: 'light', label: 'Light — keep it crisp' },
          { value: 'balanced', label: 'Balanced — recommended' },
          { value: 'strong', label: 'Strong — smallest file' }
        ], hint: 'Pages are re-rendered, so heavy scans shrink the most.' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var res = await Engine.compress(bytes, ctx.values, ctx.progress);
        var saved = res.before - res.after;
        var pct = res.before ? Math.round((saved / res.before) * 100) : 0;
        var note;
        if (res.mode === 'original') {
          note = 'This PDF is already well optimised — nothing we tried made it smaller, so you get an identical copy. Try “Strong” for a scanned file.';
        } else if (res.mode === 'repack') {
          note = 'Cleaned up the file structure. ' + fmtBytes(res.before) + ' → ' + fmtBytes(res.after) + ' (' + pct + '% smaller).';
        } else {
          note = fmtBytes(res.before) + ' → ' + fmtBytes(res.after) + ' (' + pct + '% smaller). Pages are now images — text is no longer selectable.';
        }
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-compressed.pdf', data: res.data, mime: 'application/pdf' }],
          note: note,
          pill: res.mode === 'original' ? null : { kind: 'ok', text: pct + '% smaller' }
        };
      }
    },

    {
      id: 'merge',
      title: 'Merge PDFs',
      blurb: 'Stitch several PDFs into one, in your order.',
      icon: 'merge',
      accept: 'application/pdf,.pdf',
      hint: 'Two or more PDFs',
      multiple: true,
      minFiles: 2,
      cta: 'Merge PDFs',
      fields: [
        { type: 'text', name: 'filename', label: 'File name', value: 'merged.pdf' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var items = [];
        for (var i = 0; i < ctx.files.length; i++) {
          items.push({ name: ctx.files[i].name, bytes: await bytesFor(ctx.files[i]), password: ctx.values.pdfPassword });
        }
        var data = await Engine.merge(items, ctx.values, ctx.progress);
        return {
          files: [{ name: ensureExt(ctx.values.filename, 'pdf', 'merged.pdf'), data: data, mime: 'application/pdf' }],
          note: ctx.files.length + ' files merged into one PDF.'
        };
      }
    },

    {
      id: 'split',
      title: 'Split PDF',
      blurb: 'Cut a long PDF into neat separate files.',
      icon: 'split',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Split PDF',
      fields: [
        { type: 'select', name: 'mode', label: 'Split by', value: 'ranges', options: [
          { value: 'ranges', label: 'Custom ranges' },
          { value: 'chunks', label: 'Every N pages' },
          { value: 'each', label: 'Single pages' }
        ] },
        { type: 'text', name: 'ranges', label: 'Ranges → one file each', value: '1-2, 3-5', placeholder: '1-3, 4, 7-',
          showIf: function (v) { return v.mode === 'ranges'; },
          hint: 'Commas separate files. “7-” means 7 to the end.' },
        { type: 'number', name: 'chunk', label: 'Pages per file', value: 2, min: 1, max: 500,
          showIf: function (v) { return v.mode === 'chunks'; } },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var out = await Engine.split(bytes, ctx.values, ctx.progress);
        return {
          files: out,
          note: 'Made ' + out.length + ' file' + (out.length > 1 ? 's' : '') + ' — download them one by one, or grab the ZIP.',
          zipName: baseName(ctx.files[0].name) + '-split'
        };
      }
    },

    {
      id: 'organize',
      title: 'Organise Pages',
      blurb: 'Reorder, rotate, delete and keep only what you need.',
      icon: 'grid',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      custom: 'organize',
      cta: 'Save PDF',
      fields: [ADV_PASSWORD],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var ops = (state.organize || []).map(function (p) { return { src: p.src, rotate: p.rotate }; });
        if (!ops.length) { throw new Error('Keep at least one page.'); }
        var data = await Engine.organise(bytes, { ops: ops, password: ctx.values.pdfPassword }, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-edited.pdf', data: data, mime: 'application/pdf' }],
          note: 'Rebuilt with ' + ops.length + ' page' + (ops.length > 1 ? 's' : '') + '.'
        };
      }
    },

    {
      id: 'rotate',
      title: 'Rotate PDF',
      blurb: 'Fix sideways scans in one go.',
      icon: 'rotate',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Rotate',
      fields: [
        { type: 'select', name: 'angle', label: 'Turn', value: 90, options: [
          { value: 90, label: '90° clockwise' }, { value: 180, label: '180°' },
          { value: 270, label: '90° anticlockwise' }
        ] },
        { type: 'text', name: 'pages', label: 'Pages', value: 'all', placeholder: 'all, or 1, 3-5' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var data = await Engine.rotate(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-rotated.pdf', data: data, mime: 'application/pdf' }],
          note: 'Pages turned ' + ctx.values.angle + '°.'
        };
      }
    },

    {
      id: 'lock',
      title: 'Protect PDF',
      blurb: 'Add a password and choose what readers may do.',
      icon: 'lock',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Protect PDF',
      fields: [
        { type: 'password', name: 'password', label: 'New password', value: '', placeholder: 'at least 4 characters' },
        { type: 'password', name: 'confirm', label: 'Repeat password', value: '' },
        { type: 'select', name: 'algorithm', label: 'Encryption', value: 'AES-256', options: [
          { value: 'AES-256', label: 'AES-256 (best)' }, { value: 'AES-128', label: 'AES-128 (older readers)' }
        ] },
        { type: 'check', name: 'allowPrint', label: 'Allow printing', value: true },
        { type: 'check', name: 'allowCopy', label: 'Allow copying text', value: false },
        { type: 'check', name: 'allowModify', label: 'Allow editing', value: false },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        if (!ctx.values.password) { throw new Error('Type the password you want to set.'); }
        if (ctx.values.password !== ctx.values.confirm) { throw new Error('The two passwords do not match.'); }
        var bytes = await bytesFor(ctx.files[0]);
        var data = await Engine.lock(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-protected.pdf', data: data, mime: 'application/pdf' }],
          note: 'Encrypted with ' + ctx.values.algorithm + '. Keep the password safe — without it this PDF cannot be opened by anyone, including you.'
        };
      }
    },

    {
      id: 'unlock',
      title: 'Unlock PDF',
      blurb: 'Remove a password you already know.',
      icon: 'unlock',
      accept: 'application/pdf,.pdf',
      hint: 'One locked PDF',
      multiple: false,
      cta: 'Unlock PDF',
      fields: [
        { type: 'password', name: 'password', label: 'Current password', value: '', hint: 'This removes protection. It cannot guess a password you do not know.' }
      ],
      run: async function (ctx) {
        if (!ctx.values.password) { throw new Error('Enter the PDF’s current password.'); }
        var bytes = await bytesFor(ctx.files[0]);
        var res = await Engine.unlock(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-unlocked.pdf', data: res.data, mime: 'application/pdf' }],
          note: res.wasEncrypted
            ? 'Password removed. This copy opens anywhere without a password.'
            : 'That PDF was not password protected, so you get a clean copy of it.'
        };
      }
    },

    {
      id: 'watermark',
      title: 'Watermark',
      blurb: 'Stamp text across every page.',
      icon: 'stamp',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Add watermark',
      fields: [
        { type: 'text', name: 'text', label: 'Text', value: 'CONFIDENTIAL' },
        { type: 'select', name: 'layout', label: 'Layout', value: 'center', options: [
          { value: 'center', label: 'One, in the middle' }, { value: 'tile', label: 'Tiled across the page' }
        ] },
        { type: 'range', name: 'size', label: 'Size', value: 48, min: 10, max: 120, step: 2, suffix: ' pt' },
        { type: 'range', name: 'opacity', label: 'Opacity', value: 0.18, min: 0.04, max: 0.8, step: 0.02 },
        { type: 'select', name: 'angle', label: 'Angle', value: 45, options: [
          { value: 45, label: 'Diagonal' }, { value: 0, label: 'Horizontal' },
          { value: 90, label: 'Vertical' }, { value: 315, label: 'Diagonal (other way)' }
        ] },
        { type: 'color', name: 'color', label: 'Colour', value: '#b42318' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        if (!String(ctx.values.text || '').trim()) { throw new Error('Type the watermark text.'); }
        var bytes = await bytesFor(ctx.files[0]);
        var data = await Engine.watermark(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-watermarked.pdf', data: data, mime: 'application/pdf' }],
          note: '“' + ctx.values.text + '” added to every page.'
        };
      }
    },

    {
      id: 'pagenum',
      title: 'Page Numbers',
      blurb: 'Add clean numbering to any PDF.',
      icon: 'hash',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Add page numbers',
      fields: [
        { type: 'select', name: 'position', label: 'Where', value: 'bottom-center', options: [
          { value: 'bottom-center', label: 'Bottom centre' }, { value: 'bottom-right', label: 'Bottom right' },
          { value: 'bottom-left', label: 'Bottom left' }, { value: 'top-center', label: 'Top centre' },
          { value: 'top-right', label: 'Top right' }, { value: 'top-left', label: 'Top left' }
        ] },
        { type: 'select', name: 'format', label: 'Format', value: '{n}', options: [
          { value: '{n}', label: '1' }, { value: '{n} / {total}', label: '1 / 12' },
          { value: 'Page {n} of {total}', label: 'Page 1 of 12' }
        ] },
        { type: 'number', name: 'start', label: 'Start at', value: 1, min: 0, max: 9999 },
        { type: 'number', name: 'size', label: 'Font size', value: 11, min: 5, max: 48 },
        { type: 'number', name: 'margin', label: 'Margin', value: 28, min: 4, max: 120 },
        { type: 'check', name: 'skipFirst', label: 'Skip the first page (cover)', value: false },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var data = await Engine.pageNumbers(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-numbered.pdf', data: data, mime: 'application/pdf' }],
          note: 'Numbers added.'
        };
      }
    },

    {
      id: 'text',
      title: 'Extract Text',
      blurb: 'Pull the words out of a PDF into a .txt file.',
      icon: 'text',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF with selectable text',
      multiple: false,
      cta: 'Extract text',
      fields: [
        { type: 'text', name: 'pages', label: 'Pages', value: 'all', placeholder: 'all, or 1-3, 5' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var text = await Engine.extractText(bytes, ctx.values, ctx.progress);
        var data = new TextEncoder().encode(text);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '.txt', data: data, mime: 'text/plain' }],
          note: text.length.toLocaleString('en-IN') + ' characters pulled out.',
          preview: text.slice(0, 4000)
        };
      }
    },

    {
      id: 'info',
      title: 'PDF Details',
      blurb: 'Edit the title, author and keywords.',
      icon: 'info',
      accept: 'application/pdf,.pdf',
      hint: 'One PDF',
      multiple: false,
      cta: 'Save details',
      fields: [
        { type: 'text', name: 'title', label: 'Title', value: '' },
        { type: 'text', name: 'author', label: 'Author', value: '' },
        { type: 'text', name: 'subject', label: 'Subject', value: '' },
        { type: 'text', name: 'keywords', label: 'Keywords', value: '', placeholder: 'comma, separated' },
        ADV_PASSWORD
      ],
      run: async function (ctx) {
        var bytes = await bytesFor(ctx.files[0]);
        var data = await Engine.setInfo(bytes, ctx.values, ctx.progress);
        return {
          files: [{ name: baseName(ctx.files[0].name) + '-details.pdf', data: data, mime: 'application/pdf' }],
          note: 'Document details updated.'
        };
      }
    }
  ];

  function ensureExt(name, ext, fallback) {
    var n = safeName(name, fallback);
    if (!new RegExp('\\.' + ext + '$', 'i').test(n)) { n += '.' + ext; }
    return n;
  }

  function toolById(id) {
    for (var i = 0; i < TOOLS.length; i++) {
      if (TOOLS[i].id === id) { return TOOLS[i]; }
    }
    return null;
  }

  /* ------------------------------------------------------------------ home */

  function renderHome() {
    state.toolId = null;
    state.files = [];
    state.organize = null;
    state.result = null;

    var cards = TOOLS.map(function (t) {
      return '<button class="tool-card" type="button" data-open="' + t.id + '">' +
        '<span class="tool-ico">' + icon(t.icon) + '</span>' +
        '<span class="tool-title">' + esc(t.title) + '</span>' +
        '<span class="tool-blurb">' + esc(t.blurb) + '</span>' +
        '</button>';
    }).join('');

    view.innerHTML =
      '<section class="hero">' +
        '<p class="eyebrow">' + TOOLS.length + ' tools · runs offline</p>' +
        '<h1>Every PDF job,<br><span class="mark">right here.</span></h1>' +
        '<p class="lede">Merge, split, compress, lock, watermark, convert. Everything happens inside your browser — no uploads, no accounts, no queue, and it keeps working with the internet off.</p>' +
        '<div class="hero-actions">' +
          '<button class="btn btn-primary" type="button" data-open="img2pdf">' + icon('image') + 'Images to PDF</button>' +
          '<button class="btn" type="button" data-open="compress">' + icon('compress') + 'Compress a PDF</button>' +
        '</div>' +
      '</section>' +
      '<div class="searchbar">' + icon('search') +
        '<input type="search" id="search" placeholder="Search tools — merge, lock, watermark…" aria-label="Search tools" autocomplete="off">' +
      '</div>' +
      '<p class="section-label">All tools</p>' +
      '<div class="tool-grid" id="grid">' + cards + '</div>' +
      '<section class="trust">' +
        '<h2>Private by design</h2>' +
        '<p>Most “free PDF” sites upload your file to a server, keep it for a while, and hope you do not read the fine print. PDFSmith has no server. The file is read from your disk, changed in memory, and handed straight back.</p>' +
        '<div class="trust-grid">' +
          '<div class="trust-item">' + icon('shield') + '<span>No uploads, no accounts, no tracking</span></div>' +
          '<div class="trust-item">' + icon('zap') + '<span>Instant — no queue, no waiting</span></div>' +
          '<div class="trust-item">' + icon('install') + '<span>Installable app that works offline</span></div>' +
        '</div>' +
      '</section>';

    bindOpeners(view);
    var search = $('#search', view);
    if (search) {
      search.addEventListener('input', function () {
        var q = search.value.trim().toLowerCase();
        var shown = 0;
        $$('.tool-card', view).forEach(function (card) {
          var t = toolById(card.getAttribute('data-open'));
          var hay = (t.title + ' ' + t.blurb + ' ' + t.id).toLowerCase();
          var hit = !q || hay.indexOf(q) !== -1;
          card.style.display = hit ? '' : 'none';
          if (hit) { shown++; }
        });
        var grid = $('#grid', view);
        var note = $('.empty-note', view);
        if (!shown && !note) {
          var div = document.createElement('div');
          div.className = 'empty-note';
          div.textContent = 'No tool matches “' + search.value + '”. Try “compress”, “split” or “lock”.';
          grid.parentNode.insertBefore(div, grid.nextSibling);
        } else if (shown && note) {
          note.remove();
        }
      });
    }
  }

  function bindOpeners(root) {
    $$('[data-open]', root).forEach(function (el) {
      el.addEventListener('click', function () {
        location.hash = '#/' + el.getAttribute('data-open');
      });
    });
  }

  /* ------------------------------------------------------------- tool view */

  function currentTool() {
    var id = String(location.hash || '').replace(/^#\/?/, '');
    return toolById(id);
  }

  function fieldHTML(tool, f, values) {
    var v = values[f.name] !== undefined ? values[f.name] : f.value;
    var id = 'f_' + f.name;
    var control = '';

    if (f.type === 'select') {
      control = '<select id="' + id + '" name="' + f.name + '">' + f.options.map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (String(o.value) === String(v) ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select>';
    } else if (f.type === 'check') {
      control = '<label class="check"><input id="' + id + '" name="' + f.name + '" type="checkbox"' + (v ? ' checked' : '') + '><span>' + esc(f.label) + '</span></label>';
    } else if (f.type === 'range') {
      control = '<div class="range-row"><input id="' + id + '" name="' + f.name + '" type="range" min="' + f.min + '" max="' + f.max +
        '" step="' + (f.step || 1) + '" value="' + esc(v) + '"><span class="range-val" data-for="' + f.name + '">' + esc(v) + (f.suffix || '') + '</span></div>';
    } else if (f.type === 'color') {
      control = '<input id="' + id + '" name="' + f.name + '" type="color" value="' + esc(v) + '">';
    } else {
      control = '<input id="' + id + '" name="' + f.name + '" type="' + f.type + '" value="' + esc(v) + '"' +
        (f.min != null ? ' min="' + f.min + '"' : '') +
        (f.max != null ? ' max="' + f.max + '"' : '') +
        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') +
        ' autocomplete="off" spellcheck="false">';
    }

    var label = f.type === 'check' ? '' : '<label for="' + id + '">' + esc(f.label) + '</label>';
    return '<div class="field' + (f.showIf && !f.showIf(values) ? ' hidden' : '') + '" data-field="' + f.name + '">' +
      label + control + (f.hint ? '<span class="hint">' + esc(f.hint) + '</span>' : '') + '</div>';
  }

  function renderTool(tool) {
    var isNew = state.toolId !== tool.id;
    state.toolId = tool.id;
    if (isNew) {
      state.files = [];
      state.result = null;
      state.organize = null;
    }
    var values = state.values[tool.id] || {};
    if (!state.values[tool.id]) {
      state.values[tool.id] = {};
      tool.fields.forEach(function (f) { state.values[tool.id][f.name] = f.value; });
      values = state.values[tool.id];
    }

    var basic = tool.fields.filter(function (f) { return !f.advanced; });
    var advanced = tool.fields.filter(function (f) { return f.advanced; });

    var acceptAttr = tool.accept ? ' accept="' + esc(tool.accept) + '"' : '';

    view.innerHTML =
      '<div class="tool-head">' +
        '<button class="btn btn-ghost back" type="button" data-back>' + icon('back') + 'All tools</button>' +
        '<h1>' + esc(tool.title) + '</h1>' +
        '<p>' + esc(tool.blurb) + '</p>' +
      '</div>' +
      '<div class="panel">' +
        '<label class="drop" id="drop" tabindex="0">' +
          '<input id="fileInput" type="file"' + acceptAttr + (tool.multiple ? ' multiple' : '') + '>' +
          '<span class="drop-ico">' + icon(tool.icon) + '</span>' +
          '<strong>' + (tool.multiple ? 'Choose files' : 'Choose a file') + '</strong>' +
          '<span class="hint">' + esc(tool.hint || 'Tap to browse, or drop here') + '</span>' +
        '</label>' +
        '<ul class="filelist" id="filelist" hidden></ul>' +
        '<div id="customArea"></div>' +
        (basic.length ? '<div class="opts" id="opts">' + basic.map(function (f) { return fieldHTML(tool, f, values); }).join('') + '</div>' : '') +
        (advanced.length ? '<details class="adv" id="adv"><summary>Password-protected PDF?</summary><div class="adv-body">' +
          '<div class="opts">' + advanced.map(function (f) { return fieldHTML(tool, f, values); }).join('') + '</div></div></details>' : '') +
        '<div class="runbar">' +
          '<span class="count" id="count">No files yet</span>' +
          '<button class="btn btn-primary" type="button" id="runBtn" disabled>' + icon(tool.icon) + esc(tool.cta) + '</button>' +
        '</div>' +
        '<div class="progress" id="prog" hidden><div class="bar"><i></i></div><span class="label">Working…</span></div>' +
        '<div id="resultArea"></div>' +
      '</div>';

    var back = $('[data-back]', view);
    if (back) { back.addEventListener('click', function () { location.hash = '#/'; }); }

    bindDropzone(tool);
    bindFields(tool);
    bindRun(tool);
    renderFileList(tool);
    if (state.files.length && tool.custom === 'organize') { loadOrganize(tool); }
    updateRunState(tool);
  }

  function bindDropzone(tool) {
    var drop = $('#drop', view);
    var input = $('#fileInput', view);
    if (!drop || !input) { return; }

    drop.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', function () {
      if (input.files && input.files.length) {
        addFiles(tool, Array.prototype.slice.call(input.files));
      }
      input.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) {
        e.preventDefault();
        e.stopPropagation();
        drop.classList.add('is-over');
      });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) {
        e.preventDefault();
        drop.classList.remove('is-over');
      });
    });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('is-over');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) { addFiles(tool, Array.prototype.slice.call(files)); }
    });
  }

  function addFiles(tool, incoming) {
    var accepted = [];
    var rejected = [];

    incoming.forEach(function (file) {
      if (tool.accept && /pdf/.test(tool.accept)) {
        if (isPdfFile(file)) { accepted.push(file); } else { rejected.push(file.name); }
      } else if (tool.accept && /image/.test(tool.accept)) {
        if (isImageFile(file)) { accepted.push(file); } else { rejected.push(file.name); }
      } else {
        accepted.push(file);
      }
    });

    if (rejected.length) {
      toast('Skipped ' + rejected.length + ' file' + (rejected.length > 1 ? 's' : '') + ' — wrong type for this tool.', 'err');
    }
    if (!accepted.length) { return; }

    var huge = accepted.filter(function (f) { return f.size > 120 * 1024 * 1024; });
    if (huge.length) {
      toast('That file is over 120 MB. It will probably work, but it may be slow.', 'err');
    }

    if (tool.multiple) {
      state.files = state.files.concat(accepted);
    } else {
      state.files = [accepted[accepted.length - 1]];
      state.organize = null;
    }

    if (state.files.length > 1 && !tool.multiple) {
      state.files = state.files.slice(0, 1);
    }

    state.result = null;
    var area = $('#resultArea', view);
    if (area) { area.innerHTML = ''; }

    renderFileList(tool);
    updateRunState(tool);

    if (tool.custom === 'organize') { loadOrganize(tool); }
    if (tool.id === 'info') { prefillInfo(tool); }
  }

  function renderFileList(tool) {
    var list = $('#filelist', view);
    if (!list) { return; }
    if (!state.files.length) {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }
    list.hidden = false;
    list.innerHTML = state.files.map(function (f, i) {
      var order = tool.multiple && state.files.length > 1
        ? '<button class="row-btn" type="button" data-move="up" data-i="' + i + '" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>' + icon('up') + '</button>' +
          '<button class="row-btn" type="button" data-move="down" data-i="' + i + '" aria-label="Move down"' + (i === state.files.length - 1 ? ' disabled' : '') + '>' + icon('down') + '</button>'
        : '';
      return '<li>' + icon('file') +
        '<span class="fmeta"><span class="fname">' + esc(f.name) + '</span>' +
        '<span class="fsize">' + fmtBytes(f.size) + '</span></span>' +
        '<span class="row-actions">' + order +
        '<button class="row-btn danger" type="button" data-remove="' + i + '" aria-label="Remove file">' + icon('close') + '</button>' +
        '</span></li>';
    }).join('');

    $$('[data-remove]', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.files.splice(Number(btn.getAttribute('data-remove')), 1);
        state.organize = null;
        state.result = null;
        var area = $('#resultArea', view);
        if (area) { area.innerHTML = ''; }
        var custom = $('#customArea', view);
        if (custom) { custom.innerHTML = ''; }
        renderFileList(tool);
        updateRunState(tool);
        if (tool.custom === 'organize' && state.files.length) { loadOrganize(tool); }
      });
    });

    $$('[data-move]', list).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = Number(btn.getAttribute('data-i'));
        var dir = btn.getAttribute('data-move') === 'up' ? -1 : 1;
        var j = i + dir;
        if (j < 0 || j >= state.files.length) { return; }
        var tmp = state.files[i];
        state.files[i] = state.files[j];
        state.files[j] = tmp;
        renderFileList(tool);
      });
    });
  }

  function updateRunState(tool) {
    var btn = $('#runBtn', view);
    var count = $('#count', view);
    if (!btn) { return; }
    var n = state.files.length;
    var min = tool.minFiles || 1;
    var ok = n >= min && !state.busy;
    btn.disabled = !ok;
    if (count) {
      if (!n) { count.textContent = 'No files yet'; }
      else { count.textContent = n + ' file' + (n > 1 ? 's' : '') + ' ready'; }
    }
  }

  function bindFields(tool) {
    var values = state.values[tool.id];

    function sync() {
      tool.fields.forEach(function (f) {
        var input = $('#f_' + f.name, view);
        if (!input) { return; }
        if (f.type === 'check') { values[f.name] = input.checked; }
        else if (f.type === 'number' || f.type === 'range') { values[f.name] = input.value === '' ? '' : Number(input.value); }
        else { values[f.name] = input.value; }

        if (f.type === 'range') {
          var out = $('[data-for="' + f.name + '"]', view);
          if (out) { out.textContent = input.value + (f.suffix || ''); }
        }
      });
      tool.fields.forEach(function (f) {
        if (!f.showIf) { return; }
        var wrap = $('[data-field="' + f.name + '"]', view);
        if (wrap) { wrap.classList.toggle('hidden', !f.showIf(values)); }
      });
    }

    $$('input, select', $('#opts', view) || view).forEach(function (el) {
      el.addEventListener('input', sync);
      el.addEventListener('change', sync);
    });
    $$('#adv input, #adv select', view).forEach(function (el) {
      el.addEventListener('input', sync);
      el.addEventListener('change', sync);
    });
    sync();
  }

  function collectValues(tool) {
    var values = state.values[tool.id] || {};
    tool.fields.forEach(function (f) {
      var el = $('#f_' + f.name, view);
      if (!el) { return; }
      if (f.type === 'check') { values[f.name] = el.checked; }
      else if (f.type === 'number' || f.type === 'range') { values[f.name] = el.value === '' ? '' : Number(el.value); }
      else { values[f.name] = el.value; }
    });
    return values;
  }

  /* ------------------------------------------------------------- run + UI */

  function bindRun(tool) {
    var btn = $('#runBtn', view);
    if (!btn) { return; }
    btn.addEventListener('click', function () { runTool(tool); });
  }

  function setBusy(on) {
    state.busy = on;
    var btn = $('#runBtn', view);
    if (btn) {
      btn.disabled = on;
      if (on) {
        btn.innerHTML = '<svg class="ico spin" aria-hidden="true"><use href="#i-refresh"></use></svg>Working…';
      } else {
        var tool = currentTool();
        if (tool) { btn.innerHTML = icon(tool.icon) + esc(tool.cta); }
      }
    }
    var drop = $('#drop', view);
    if (drop) { drop.style.pointerEvents = on ? 'none' : ''; drop.style.opacity = on ? '.6' : ''; }
  }

  function setProgress(fraction, label) {
    var prog = $('#prog', view);
    if (!prog) { return; }
    prog.hidden = false;
    var bar = $('.bar i', prog);
    var lab = $('.label', prog);
    if (typeof fraction === 'number' && isFinite(fraction)) {
      prog.classList.remove('indeterminate');
      bar.style.width = Math.max(4, Math.min(100, Math.round(fraction * 100))) + '%';
    } else {
      prog.classList.add('indeterminate');
    }
    if (lab) { lab.textContent = label || 'Working…'; }
  }

  function hideProgress() {
    var prog = $('#prog', view);
    if (prog) { prog.hidden = true; prog.classList.remove('indeterminate'); }
  }

  function clearResult() {
    if (state.result && state.result.urls) {
      state.result.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    }
    state.result = null;
    var area = $('#resultArea', view);
    if (area) { area.innerHTML = ''; }
  }

  async function runTool(tool) {
    if (state.busy) { return; }
    if (!state.files.length) { toast('Add a file first.', 'err'); return; }
    if (tool.minFiles && state.files.length < tool.minFiles) {
      toast('This tool needs at least ' + tool.minFiles + ' files.', 'err');
      return;
    }

    var values = collectValues(tool);
    clearResult();
    setBusy(true);
    setProgress(0, 'Starting…');

    try {
      var out = await tool.run({
        files: state.files.slice(),
        values: values,
        progress: setProgress
      });
      setProgress(1, 'Done');
      showResult(tool, out);
    } catch (err) {
      showError(tool, err);
    } finally {
      setBusy(false);
      hideProgress();
      updateRunState(tool);
    }
  }

  function showError(tool, err) {
    var area = $('#resultArea', view);
    if (!area) { return; }
    var message = (err && err.message) || 'Something went wrong. Please try again.';

    if (err && (err.needsPassword || err.badPassword)) {
      var adv = $('#adv', view);
      if (adv) {
        adv.open = true;
        adv.classList.add('needs-attention');
        var pw = $('#f_pdfPassword', view);
        if (pw) { pw.focus(); }
      }
    }

    area.innerHTML =
      '<div class="result">' +
        '<div class="result-head"><span class="warn-pill">' + icon('close') + 'Not done</span></div>' +
        '<p class="result-note">' + esc(message) + '</p>' +
      '</div>';
    toast(message, 'err');
  }

  function showResult(tool, out) {
    var area = $('#resultArea', view);
    if (!area) { return; }
    var files = out.files || [];
    if (!files.length) { throw new Error('Nothing was produced.'); }

    var urls = [];
    var rows = files.map(function (f, i) {
      var blob = f.data instanceof Blob ? f.data : new Blob([f.data], { type: f.mime || 'application/octet-stream' });
      var url = URL.createObjectURL(blob);
      urls.push(url);
      var size = f.data instanceof Blob ? f.data.size : f.data.length;
      return '<li>' + icon('file') +
        '<span class="fmeta"><span class="fname">' + esc(f.name) + '</span>' +
        '<span class="fsize">' + fmtBytes(size) + '</span></span>' +
        '<a class="btn btn-sm btn-primary" href="' + url + '" download="' + esc(f.name) + '">' + icon('download') + 'Save</a>' +
        '</li>';
    }).join('');

    state.result = {
      files: files,
      urls: urls,
      zipName: out.zipName || baseName(files[0].name)
    };

    var heading = files.length > 1 ? files.length + ' files ready' : 'Your file is ready';
    var pill = out.pill
      ? '<span class="' + (out.pill.kind === 'ok' ? 'saved-pill' : 'warn-pill') + '">' + esc(out.pill.text) + '</span>'
      : '';

    area.innerHTML =
      '<div class="result">' +
        '<div class="result-head"><span class="tick">' + icon('check') + '</span>' + esc(heading) + pill + '</div>' +
        (out.note ? '<p class="result-note">' + esc(out.note) + '</p>' : '') +
        '<ul class="result-list">' + rows + '</ul>' +
        (files.length > 1
          ? '<div class="result-actions"><button class="btn" type="button" id="zipBtn">' + icon('download') + 'Download all as ZIP</button></div>'
          : '') +
        (out.preview ? '<pre class="preview">' + esc(out.preview) + '</pre>' : '') +
        '<div class="result-actions">' +
          '<button class="btn btn-sm" type="button" id="againBtn">' + icon('refresh') + 'Start over</button>' +
        '</div>' +
      '</div>';

    var zipBtn = $('#zipBtn', view);
    if (zipBtn) {
      zipBtn.addEventListener('click', async function () {
        zipBtn.disabled = true;
        var old = zipBtn.innerHTML;
        zipBtn.innerHTML = '<svg class="ico spin" aria-hidden="true"><use href="#i-refresh"></use></svg>Zipping…';
        try {
          var zip = new JSZip();
          state.result.files.forEach(function (f) { zip.file(f.name, f.data); });
          var blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
          triggerDownload(blob, state.result.zipName + '.zip');
          toast('ZIP ready — check your downloads.');
        } catch (e) {
          toast('Could not build the ZIP file.', 'err');
        } finally {
          zipBtn.disabled = false;
          zipBtn.innerHTML = old;
        }
      });
    }

    var again = $('#againBtn', view);
    if (again) {
      again.addEventListener('click', function () {
        state.files = [];
        state.organize = null;
        clearResult();
        renderTool(tool);
        toast('Cleared — pick your next file.');
      });
    }

    try {
      area.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) { /* older browsers */ }

    toast(files.length > 1 ? files.length + ' files ready' : 'Done — your file is ready.');
  }

  /* ---------------------------------------------------------- info prefill */

  async function prefillInfo(tool) {
    if (!state.files.length) { return; }
    try {
      var bytes = await bytesFor(state.files[0]);
      var values = state.values[tool.id];
      var info = await Engine.readInfo(bytes, values.pdfPassword);
      [['title', info.title], ['author', info.author], ['subject', info.subject], ['keywords', info.keywords]]
        .forEach(function (pair) {
          var el = $('#f_' + pair[0], view);
          if (el && !el.value) { el.value = pair[1] || ''; values[pair[0]] = el.value; }
        });
    } catch (e) {
      if (e.needsPassword || e.badPassword) {
        var adv = $('#adv', view);
        if (adv) { adv.open = true; }
        toast(e.message, 'err');
      }
    }
  }

  /* -------------------------------------------------------------- organise */

  async function loadOrganize(tool) {
    var area = $('#customArea', view);
    if (!area || !state.files.length) { return; }
    area.innerHTML = '<div class="progress"><div class="bar"><i style="width:20%"></i></div><span class="label">Loading page previews…</span></div>';

    try {
      var bytes = await bytesFor(state.files[0]);
      var values = collectValues(tool);
      var thumbs = await Engine.thumbnails(bytes, { width: 190, password: values.pdfPassword }, function (p, label) {
        var bar = $('.bar i', area);
        var lab = $('.label', area);
        if (bar) { bar.style.width = Math.round(p * 100) + '%'; }
        if (lab) { lab.textContent = label || 'Building previews…'; }
      });
      state.organize = thumbs.map(function (t) {
        return { src: t.page - 1, page: t.page, rotate: 0, dataUrl: t.dataUrl };
      });
      renderOrganize(tool);
    } catch (e) {
      area.innerHTML = '';
      showError(tool, e);
    }
  }

  function renderOrganize(tool) {
    var area = $('#customArea', view);
    if (!area) { return; }
    if (!state.organize || !state.organize.length) {
      area.innerHTML = '';
      return;
    }
    area.innerHTML =
      '<div class="runbar" style="margin-top:16px;padding-top:0;border-top:0">' +
        '<span class="count">' + state.organize.length + ' page' + (state.organize.length > 1 ? 's' : '') + ' · use the arrows to reorder</span>' +
        '<button class="btn btn-sm" type="button" id="rotAll">' + icon('rotate') + 'Rotate all</button>' +
        '<button class="btn btn-sm" type="button" id="resetPages">' + icon('refresh') + 'Reset</button>' +
      '</div>' +
      '<div class="thumbs" id="thumbs">' + state.organize.map(function (p, i) {
        return '<div class="thumb" data-i="' + i + '">' +
          '<span class="thumb-img">' +
            '<img src="' + p.dataUrl + '" alt="Page ' + p.page + '" loading="lazy">' +
            '<span class="num">' + p.page + '</span>' +
            (p.rotate ? '<span class="rot-badge">' + p.rotate + '°</span>' : '') +
          '</span>' +
          '<span class="tacts">' +
            '<button type="button" data-act="left" data-i="' + i + '" aria-label="Move left"' + (i === 0 ? ' disabled' : '') + '>' + icon('back') + '</button>' +
            '<button type="button" data-act="rot" data-i="' + i + '" aria-label="Rotate page">' + icon('rotate') + '</button>' +
            '<button type="button" data-act="right" data-i="' + i + '" aria-label="Move right"' + (i === state.organize.length - 1 ? ' disabled' : '') + '>' + icon('back') + '</button>' +
            '<button type="button" data-act="del" data-i="' + i + '" aria-label="Remove page">' + icon('trash') + '</button>' +
          '</span>' +
        '</div>';
      }).join('') + '</div>';

    $$('[data-act]', area).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = Number(btn.getAttribute('data-i'));
        var act = btn.getAttribute('data-act');
        if (act === 'rot') {
          state.organize[i].rotate = (state.organize[i].rotate + 90) % 360;
        } else if (act === 'del') {
          state.organize.splice(i, 1);
        } else if (act === 'left' && i > 0) {
          var a = state.organize[i - 1];
          state.organize[i - 1] = state.organize[i];
          state.organize[i] = a;
        } else if (act === 'right' && i < state.organize.length - 1) {
          var b = state.organize[i + 1];
          state.organize[i + 1] = state.organize[i];
          state.organize[i] = b;
        }
        renderOrganize(tool);
        updateRunState(tool);
      });
    });

    var rotAll = $('#rotAll', area);
    if (rotAll) {
      rotAll.addEventListener('click', function () {
        state.organize.forEach(function (p) { p.rotate = (p.rotate + 90) % 360; });
        renderOrganize(tool);
      });
    }
    var reset = $('#resetPages', area);
    if (reset) {
      reset.addEventListener('click', function () { loadOrganize(tool); });
    }
    // right-arrow icon points left; flip it with a transform class
    $$('[data-act="right"]', area).forEach(function (b) { b.style.transform = 'rotate(180deg)'; });
  }

  /* ----------------------------------------------------------------- theme */

  var THEME_KEY = 'pdfsmith:theme';

  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    var btn = document.getElementById('themeBtn');
    if (btn) {
      btn.innerHTML = icon(mode === 'dark' ? 'sun' : 'moon');
      btn.setAttribute('aria-label', mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
    var meta = document.getElementById('themeColor');
    if (meta) { meta.setAttribute('content', mode === 'dark' ? '#141210' : '#f6f3ee'); }
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { saved = null; }
    var mode = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(mode);
    var btn = document.getElementById('themeBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode */ }
      });
    }
  }

  /* --------------------------------------------------------------- install */

  var deferredPrompt = null;

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function showInstallButton() {
    var btn = document.getElementById('installBtn');
    if (btn && !isStandalone()) { btn.hidden = false; }
  }

  function installInstructions() {
    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS) {
      return '<h2 id="modalTitle">Add PDFSmith to your iPhone</h2>' +
        '<p>Safari keeps this on your home screen and runs it offline.</p>' +
        '<ol><li>Tap the <b>Share</b> button in Safari’s toolbar.</li>' +
        '<li>Scroll and choose <b>Add to Home Screen</b>.</li>' +
        '<li>Tap <b>Add</b> — PDFSmith appears like any other app.</li></ol>';
    }
    return '<h2 id="modalTitle">Install PDFSmith</h2>' +
      '<p>On a computer, look for the install icon in your browser’s address bar. On Android Chrome, open the ⋮ menu and choose <b>Install app</b>.</p>' +
      '<p>Once installed it opens full screen and keeps working with no internet.</p>';
  }

  function initInstall() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      showInstallButton();
    });

    window.addEventListener('appinstalled', function () {
      deferredPrompt = null;
      var btn = document.getElementById('installBtn');
      if (btn) { btn.hidden = true; }
      toast('Installed. Open PDFSmith from your home screen any time.');
    });

    var btn = document.getElementById('installBtn');
    if (btn) {
      btn.addEventListener('click', async function () {
        if (deferredPrompt) {
          deferredPrompt.prompt();
          var choice = await deferredPrompt.userChoice;
          if (choice && choice.outcome === 'accepted') { toast('Installing…'); }
          deferredPrompt = null;
          return;
        }
        openModal(installInstructions() +
          '<button class="btn btn-primary" type="button" data-close>Got it</button>');
      });
    }

    if (isStandalone()) {
      if (btn) { btn.hidden = true; }
    } else if (!deferredPrompt) {
      // No prompt available yet — offer instructions anyway after first paint.
      setTimeout(function () { if (!deferredPrompt) { showInstallButton(); } }, 1200);
    }
  }

  /* ------------------------------------------------------------------- PWA */

  function initServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') { return; }
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        reg.addEventListener('updatefound', function () {
          var installing = reg.installing;
          if (!installing) { return; }
          installing.addEventListener('statechange', function () {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              toast('A new version is ready — reopen the app to update.');
            }
          });
        });
      }).catch(function () { /* offline install simply unavailable */ });
    });
  }

  /* ---------------------------------------------------------------- router */

  function render() {
    var tool = currentTool();
    if (tool) { renderTool(tool); } else { renderHome(); }
    window.scrollTo(0, 0);
    if (view) { view.focus({ preventScroll: true }); }
  }

  function init() {
    initTheme();
    initInstall();
    initServiceWorker();

    // Stop the browser from navigating away when a file is dropped outside the zone.
    ['dragover', 'drop'].forEach(function (ev) {
      window.addEventListener(ev, function (e) {
        if (e.target && e.target.closest && e.target.closest('.drop')) { return; }
        e.preventDefault();
      });
    });

    modal.addEventListener('click', function (e) {
      if (e.target === modal || (e.target.closest && e.target.closest('[data-close]'))) { closeModal(); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.hidden) { closeModal(); }
    });

    window.addEventListener('hashchange', render);
    render();

    var ver = document.getElementById('ver');
    if (ver) { ver.textContent = 'v1.0.0'; }
  }

  // Test hook: lets the automated suite read generated bytes without downloads.
  window.__pdfsmith = { state: state, tools: TOOLS, render: render };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
