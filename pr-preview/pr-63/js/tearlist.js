/* The printable artificial tear recommendations (templates/tear-recommendations.html).
 * The answers come from the picker (static/js/tearpicker.js) in the part of
 * the address after the "#", which the browser does not send anywhere; the
 * advice and products come from the same rules and product list
 * (tearpicker-rules.js, static/data/artificial-tears.json). Prints as large
 * print on one Letter page.
 */
(function () {
  'use strict';
  var sheet = document.getElementById('jk-tearlist');
  var out = document.getElementById('jk-tearlist-out');
  var R = window.JKTearPicker;
  if (!sheet || !out || !R) return;
  var DATA = new URL(sheet.getAttribute('data-products'), window.location.href).href;
  var PHOTOS = new URL('../images/drops/', DATA).href;
  var PACK = { bottle: 'bottle', vials: 'single-use vials', tube: 'tube' };
  var answers = R.fromHash(window.location.hash);
  var foot = sheet.querySelector('.jk-handout__foot');
  var res = R.pick(answers);
  // How much is on the sheet decides its print layout (custom.css): one kind
  // with few notes gets six examples in large type; one or two kinds with
  // room to spare get bigger photos and wider margins; anything more uses the
  // compact layout that fits three kinds on one page.
  var n = res.picks.length, notes = res.notes.length;
  var size = n === 1 && notes <= 3 ? 'one' : n <= 2 && notes <= 3 + (2 - n) * 2 ? 'roomy' : 'compact';
  var SHOWN = size === 'one' ? 6 : 4;
  // the QR code (drawn by handout.js, which loads after this) reopens this
  // same page, answers included, on the patient's phone
  var qr = sheet.querySelector('[data-qr]');
  if (qr) qr.setAttribute('data-qr', window.location.href);

  document.getElementById('jk-tearlist-date').textContent = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // how to spot the kind on the shelf
  var LOOK = {
    preserved: 'Look for "artificial tears" or "lubricant eye drops" on the box.',
    pf: 'The box says "preservative free", or it comes as single-use vials.',
    oil: 'Choose one of the examples below, or ask the pharmacist for a drop with oil.',
    gel: 'The name usually has "gel" in it.',
    ointment: 'Usually named "nighttime" or "P.M."; it comes in a small tube.'
  };
  function product(x) {
    var bits = [PACK[x.pack] || x.pack, x.pf ? 'preservative-free' : 'with preservative'];
    if (answers.contacts && x.lenses === 'ok') bits.push('OK with lenses in');
    return '<li>' + (x.photo ? '<img src="' + PHOTOS + encodeURIComponent(x.photo) + '" alt="">' : '<i class="jk-tearlist__ph"></i>') + '<span><strong>' + esc(x.name) + '</strong><br>' + esc(bits.join(', ')) + '</span></li>';
  }
  function render(list) {
    var o = '';
    res.picks.forEach(function (p, i) {
      var k = R.KINDS[p.kind], ex = R.products(list, p, answers).slice(0, SHOWN);
      // the standard bottle's reason already says "up to four times a day"
      var how = p.kind === 'preserved' ? '' : k.how + ' ';
      o += '<section class="jk-tearlist__pick"><p class="jk-tearlist__when">' + (i + 1) + '. ' + esc(p.when) + '</p><h2>' + esc(k.name) + '</h2><p>' + esc(how) + esc(p.why) + '</p><p class="jk-tearlist__look">' + esc(LOOK[p.kind]) + '</p>';
      if (ex.length) o += '<p class="jk-tearlist__eg">Examples:</p><ul class="jk-tearlist__prods">' + ex.map(product).join('') + '</ul>';
      o += '</section>';
    });
    o += '<div class="jk-tearlist__end"><section class="jk-tearlist__notes"><h2>Good to know</h2><ul>' + res.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></section></div>';
    out.innerHTML = o;
    // the footer goes with the notes, so a printout that spills onto a second
    // page never leaves it there on its own
    if (foot) out.querySelector('.jk-tearlist__end').appendChild(foot);
    var box = sheet.closest('.jk-tearlist');
    if (box) box.setAttribute('data-size', size);
  }
  render([]);
  fetch(DATA).then(function (r) { return r.json(); }).then(render).catch(function () {});
})();
