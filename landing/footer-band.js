// Footer band: Mailbag's own things in a row (envelope, bag, folder, tick, paper plane, archive box), cut like a line engraving in plain 2D canvas,
// sliding slowly. The same engine as Echo's; only the glyphs differ.
// loops: it is drawn once per size and theme, and CSS moves it (band-slide), so nothing is redrawn while it runs. Same engine as the Hermes landing; only the glyphs differ.
(function () {
  var band = document.querySelector('.word-band'), canvas = band && band.querySelector('canvas');
  if (!canvas) return;

  // Each glyph is drawn white on a 100 unit square.
  var GLYPHS = [
    function (c) { // an envelope
      c.lineWidth = 7; c.lineJoin = 'round'; c.strokeRect(14, 28, 72, 46); c.beginPath(); c.moveTo(16, 30); c.lineTo(50, 56); c.lineTo(84, 30); c.stroke();
    },
    function (c) { // the bag
      c.beginPath(); c.roundRect(20, 40, 60, 46, 14); c.fill(); c.fillRect(16, 34, 68, 10);
      c.lineWidth = 7; c.beginPath(); c.arc(50, 34, 18, Math.PI, 0); c.stroke();
    },
    function (c) { // a folder
      c.beginPath(); c.moveTo(12, 26); c.lineTo(40, 26); c.lineTo(49, 36); c.lineTo(88, 36); c.lineTo(88, 78); c.lineTo(12, 78); c.closePath(); c.fill();
    },
    function (c) { // done
      c.lineWidth = 8; c.beginPath(); c.arc(50, 50, 34, 0, 7); c.stroke(); c.lineCap = 'round'; c.beginPath(); c.moveTo(34, 51); c.lineTo(46, 63); c.lineTo(68, 39); c.stroke();
    },
    function (c) { // sent on its way
      c.beginPath(); c.moveTo(12, 46); c.lineTo(88, 16); c.lineTo(64, 84); c.lineTo(48, 58); c.closePath(); c.fill();
    },
    function (c) { // the archive box
      c.fillRect(14, 24, 72, 16); c.fillRect(20, 44, 60, 36); c.globalCompositeOperation = 'destination-out'; c.fillRect(38, 52, 24, 8);
    }
  ];
  // One row of glyphs, evenly spaced. `step` is whole pixels so one full set lands on a pixel and the loop has no seam.
  function grid(h) {
    var cell = h * 0.8, step = Math.round(cell * 1.35);
    return { cell: cell, step: step, set: step * GLYPHS.length };
  }
  function paint(c, w, h, colour) {
    var g = grid(h);
    for (var i = 0; i * g.step < w; i++) {
      c.save(); c.translate(i * g.step + (g.step - g.cell) / 2, (h - g.cell) / 2); c.scale(g.cell / 100, g.cell / 100);
      c.fillStyle = c.strokeStyle = colour; GLYPHS[i % GLYPHS.length](c); c.restore();
    }
  }

  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  function layer(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  // Horizontal rules `t` px thick, one every `pitch` px, kept only where `mask` is drawn (everywhere when null).
  function rules(w, h, pitch, t, colour, mask) {
    var c = layer(w, h), x = c.getContext('2d');
    x.fillStyle = colour;
    for (var y = 0; y < h; y += pitch) x.fillRect(0, Math.round(y + (pitch - t) / 2), w, Math.max(1, Math.round(t)));
    if (mask) { x.globalCompositeOperation = 'destination-in'; x.drawImage(mask, 0, 0); }
    return c;
  }
  var drawnW = 0;
  function draw() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2), view = Math.round(band.clientWidth * dpr), h = Math.round(band.clientHeight * dpr);
    if (!view || !h) return;
    var set = grid(h).set, w = view + set;
    drawnW = view; canvas.width = w; canvas.height = h;
    canvas.style.width = w / dpr + 'px';
    band.style.setProperty('--band-set', -set / dpr + 'px');
    var colour = getComputedStyle(band).color, pitch = Math.min(5 * dpr, Math.max(3 * dpr, grid(h).cell / 22)), s = Math.max(2, h * 0.014);
    var glyphs = layer(w, h); paint(glyphs.getContext('2d'), w, h, '#fff');
    // the shadow side: glyph pixels whose neighbour down and right is outside the glyph (light from the top left)
    var shade = layer(w, h), sc = shade.getContext('2d');
    sc.drawImage(glyphs, 0, 0); sc.globalCompositeOperation = 'destination-out'; sc.drawImage(glyphs, -s, -s);
    ctx.globalAlpha = 0.28; ctx.drawImage(rules(w, h, pitch, dpr * 0.75, colour, null), 0, 0);
    ctx.globalAlpha = 1; ctx.drawImage(rules(w, h, pitch, pitch * 0.32, colour, glyphs), 0, 0);
    ctx.drawImage(rules(w, h, pitch, pitch * 0.6, colour, shade), 0, 0);
    // fade out toward the legal line
    var g = ctx.createLinearGradient(0, h * 0.88, 0, h);
    g.addColorStop(0, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  band.classList.add('live');
  draw();
  // iOS fires resize as the toolbar slides; only a width change needs a redraw
  window.addEventListener('resize', function () { if (Math.round(band.clientWidth * Math.min(window.devicePixelRatio || 1, 2)) !== drawnW) draw(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
})();
