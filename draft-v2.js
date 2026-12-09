/* ============================================================
   DRAFT v2 — behaviour for the four ideas.
   Draft pages only. Nothing here touches the live site.
   ============================================================ */
(function () {
  'use strict';

  var isDanish = function () { return document.documentElement.lang === 'da'; };

  // The overlay pushes the project's url into history, which permanently moves
  // location.href. Every later project link is relative to the WORK page, so
  // the real page url has to be captured once, before any of that happens —
  // otherwise the second open resolves to /projects/projects/… and 404s.
  var PAGE_URL = location.href;

  // A drawn arrow rather than the &rarr; character: Lato has no proper arrow
  // glyph, so the browser substituted one from a fallback face and it sat at
  // the wrong weight and baseline. This one inherits colour and lines up.
  var ARROW = '<svg class="dv-arrow" width="14" height="10" viewBox="0 0 14 10" ' +
    'fill="none" aria-hidden="true" focusable="false">' +
    '<path d="M8.6 1 12.6 5 8.6 9M12.6 5H1.4" stroke="currentColor" ' +
    'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // Where both calls to action go. Absolute on purpose: the overlay pushes the
  // project's url into history, so a relative "contact.html" clicked from an
  // open panel would resolve to /projects/contact.html and 404.
  function contactHref() {
    return '/contact.html';
  }

  // lang.js sweeps the whole document on load, so anything injected before it
  // runs is translated for free. Nodes built later — the overlay's contents —
  // have to be swapped by hand, which is all this does.
  function localise(root) {
    if (!isDanish() || !root) return;
    root.querySelectorAll('[data-da]').forEach(function (el) {
      el.textContent = el.getAttribute('data-da');
    });
  }

  /* ── 2 · PERSISTENT BOOKING PILL ──────────────────────────── */

  function buildPill() {
    var a = document.createElement('a');
    a.className = 'dv-pill';
    a.href = contactHref();
    a.innerHTML =
      '<span data-da="Book 15 min">Let\'s create</span>' +
      '<span class="dv-pill-arrow">' + ARROW + '</span>';
    document.body.appendChild(a);

    // On the home page the pill holds back until you have scrolled halfway
    // from the top down to the DAKE VISUALS block, so it never sits over the
    // showreel; it slides back out if you return to the top. Elsewhere there
    // is no such block, so it keeps the timed entrance.
    var gate = document.querySelector('.definition');
    if (gate) {
      var reveal = function () {
        // measured fresh each time: the hero's height is viewport-relative,
        // so a resize or a late-loading asset moves the mark
        var mark = (gate.getBoundingClientRect().top + window.pageYOffset) / 2;
        a.classList.toggle('is-in', window.pageYOffset >= mark);
      };
      // scroll fires far more often than the screen repaints
      var ticking = false;
      window.addEventListener('scroll', function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () { reveal(); ticking = false; });
      }, { passive: true });
      window.addEventListener('resize', reveal);
      reveal();
    } else {
      setTimeout(function () { a.classList.add('is-in'); }, 900);
    }

    // step aside while the mobile menu is open
    var menu = document.getElementById('mobileMenu');
    if (menu && window.MutationObserver) {
      new MutationObserver(function () {
        document.body.classList.toggle('menu-is-open', menu.classList.contains('open'));
      }).observe(menu, { attributes: true, attributeFilter: ['class'] });
    }
  }

  /* ── 8 · FULL-BLEED DISPLAY TYPE ──────────────────────────── */

  // Measure the word and solve for the font size that fills the width,
  // rather than guessing a vw number that only works at one breakpoint.
  function fitBleed(el, fill) {
    if (!el) return;
    var parentW = el.parentNode.getBoundingClientRect().width;
    if (!parentW) return;
    // The element has to shrink-wrap the word while it is measured — a block
    // that fills its container reports the container's width, not the text's.
    var prevDisplay = el.style.display, prevWidth = el.style.width;
    el.style.display = 'inline-block';
    el.style.width = 'auto';
    el.style.fontSize = '100px';
    var natural = el.getBoundingClientRect().width;
    el.style.display = prevDisplay;
    el.style.width = prevWidth;
    if (!natural) return;
    el.style.fontSize = (100 * (parentW * fill) / natural) + 'px';
  }

  function bleedHome() {
    var def = document.querySelector('.definition');
    var name = document.querySelector('.definition-name');
    if (!def || !name) return;

    var band = document.createElement('div');
    band.className = 'dv-bleed';
    band.appendChild(name);
    def.parentNode.insertBefore(band, def);
    document.body.classList.add('dv-bleed-host');

    var refit = function () { fitBleed(name, 0.995); };
    refit();
    window.addEventListener('resize', refit);
    document.addEventListener('dv:lang', refit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
  }

  function bleedContact() {
    var hero = document.querySelector('.contact-hero');
    var h1 = document.querySelector('.contact-headline');
    if (!hero || !h1) return;
    hero.classList.add('dv-bleed');

    // Not edge-to-edge: "Contact" is a short word, so filling the line made it
    // read as a shout rather than a heading. Sized to sit left, a little above
    // the original 7rem cap, with its left edge on the same 4% gutter as the
    // form below it.
    var refit = function () { fitBleed(h1, 0.42); };
    refit();
    window.addEventListener('resize', refit);
    document.addEventListener('dv:lang', refit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
  }

  /* ── 7 · PROJECT OVERLAY ──────────────────────────────────── */

  var ov, ovScroll, ovBody, lastFocus;

  function buildOverlay() {
    ov = document.createElement('div');
    ov.className = 'dv-ov';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.innerHTML =
      '<div class="dv-ov-card">' +
        '<div class="dv-ov-scroll">' +
          '<div class="dv-ov-bar">' +
            '<button class="dv-ov-close" type="button">' +
              '<span data-da="Luk">Close</span><span aria-hidden="true">&#10005;</span>' +
            '</button>' +
          '</div>' +
          '<div class="dv-ov-body"></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);

    ovScroll = ov.querySelector('.dv-ov-scroll');
    ovBody = ov.querySelector('.dv-ov-body');
    // wrapped, not passed straight through: as a listener the click event
    // would arrive as the fromPop argument and suppress the history restore
    ov.querySelector('.dv-ov-close').addEventListener('click', function () { closeOverlay(); });
    // the grid stays visible around the card, so clicking it closes
    ov.addEventListener('mousedown', function (e) {
      if (!e.target.closest('.dv-ov-card')) closeOverlay();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && ov.classList.contains('is-open')) closeOverlay();
    });
    window.addEventListener('popstate', function () {
      if (ov.classList.contains('is-open')) closeOverlay(true);
    });
  }

  function openOverlay(href) {
    // Resolve before touching history: pushState moves document.baseURI, and a
    // relative fetch issued afterwards would resolve against the NEW url.
    var url = new URL(href, PAGE_URL).href;

    lastFocus = document.activeElement;
    ovBody.innerHTML = '<div class="dv-ov-loading">Loading…</div>';
    ovScroll.scrollTop = 0;
    ov.classList.add('is-open');
    document.body.classList.add('dv-locked');
    ov.querySelector('.dv-ov-close').focus();

    try { history.pushState({ dvOverlay: 1 }, '', url); } catch (e) {}

    fetch(url)
      .then(function (r) { return r.text(); })
      .then(function (html) { render(html, url); })
      .catch(function () { location.href = url; });
  }

  function render(html, href) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var base = new URL(href, location.href);
    var abs = function (u) { try { return new URL(u, base).href; } catch (e) { return u; } };

    var title = doc.querySelector('.project-hero-title');
    var metaItems = doc.querySelectorAll('.project-meta-item');
    // Some projects are not one wide film. The ad pages carry six or nine
    // 9:16 verticals laid out in rows of three (.project-hero-trio), and
    // taking only the first and boxing it 16:9 both dropped most of the
    // work and turned the rest on its side.
    var players = doc.querySelectorAll('.project-hero iframe');
    var isVertical = !!doc.querySelector('.project-hero-trio');
    // Every still the project page carries, in its own order — the overlay
    // shows the same set, not a selection.
    var frames = doc.querySelectorAll('.project-frames img, .frames-grid img');

    var out = '<div class="dv-ov-head">';
    out += '<h2 class="dv-ov-title">' + (title ? title.textContent.trim() : '') + '</h2>';

    if (metaItems.length) {
      out += '<div class="dv-ov-meta">';
      [].forEach.call(metaItems, function (m) {
        var l = m.querySelector('label'), s = m.querySelector('span');
        out += '<div><label>' + (l ? l.textContent.trim() : '') + '</label>' +
               '<span>' + (s ? s.textContent.trim() : '') + '</span></div>';
      });
      out += '</div>';
    }
    out += '</div>';

    if (players.length) {
      // the overlay is a preview, so a film waits for a tap rather than
      // autoplaying the moment the panel lands
      out += isVertical ? '<div class="dv-ov-players">' : '';
      [].forEach.call(players, function (f) {
        out += '<div class="dv-ov-player"><iframe src="' + abs(f.getAttribute('src')) +
               '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>';
      });
      out += isVertical ? '</div>' : '';
    }

    if (!players.length && !frames.length) {
      // a placeholder project — the page carries a heading and nothing else,
      // so say so rather than opening an empty panel
      out += '<p class="dv-ov-empty" data-da="Dette projekt er på vej.">' +
             'This project is on its way.</p>';
    }

    if (frames.length) {
      out += '<div class="dv-ov-frames"><span class="dv-ov-label" data-da="Billeder">Frames</span>' +
             '<div class="dv-ov-grid">';
      [].forEach.call(frames, function (f) {
        out += '<img loading="lazy" src="' + abs(f.getAttribute('src')) + '" alt="">';
      });
      out += '</div></div>';
    }

    ovBody.innerHTML = out;
    localise(ovBody);
  }

  function closeOverlay(fromPop) {
    ov.classList.remove('is-open');
    document.body.classList.remove('dv-locked');
    // kill the Vimeo player so audio never outlives the panel
    setTimeout(function () { ovBody.innerHTML = ''; }, 450);
    if (!fromPop) { try { history.back(); } catch (e) {} }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function wireWorkGrid() {
    var grid = document.querySelector('.work-grid');
    if (!grid) return;
    buildOverlay();

    grid.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      var card = e.target.closest ? e.target.closest('.project-card') : null;
      if (!card) return;
      var href = card.getAttribute('href') || '';
      if (href.indexOf('projects/') !== 0) return;

      e.preventDefault();
      e.stopPropagation();
      // the card's category is not passed through: the panel already shows
      // Category and Industry from the project page, under the title
      openOverlay(href);
    }, true);
  }

  /* ── boot ─────────────────────────────────────────────────── */

  // The pill points at the contact page, so on the contact page itself it
  // would only point at where you already are.
  function wantsPill() { return !document.getElementById('contactForm'); }

  function init() {
    // Daniel's call: the front page keeps its original nav and headline. The
    // booking pill is the only thing from this draft that stays there.
    if (document.body.getAttribute('data-dv') === 'pill-only') {
      if (wantsPill()) buildPill();
      return;
    }
    if (wantsPill()) buildPill();
    if (document.querySelector('.definition-name')) bleedHome();
    wireWorkGrid();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
