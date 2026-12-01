// clawd-mascot.js — 1:1 Procedural 52x36 Pixel Clawd Crab Mascot (MIT pure Canvas)
// Exact geometry, glyphs, 16+ animations, props, and 48x32 hit-box interactions adapted
// from Nwflower/dsh-claude-style (MIT License, scripts/art/draw-crab.py & crab.ts).
// Zero proprietary PNGs bundled; all frames are drawn procedurally on 2D Canvas.

function createClawdMascot(registry) {
  const GRID_W = 52;
  const GRID_H = 36;
  const SCALE = 2;
  const FRAME_MS = 80;
  const C0 = 28;
  const R0 = 20;
  const LIFT_PX = 4;
  const TICKLE_GAP_MS = 450;
  const TICKLE_CLICKS = 4;

  const CLAW_ROWS = { rest: 0, up: -6, high: -9, down: 3, mid: -3 };
  const CLAW_JOINTS = { up: [-2, 2], high: [-5, 5], mid: [1, 1] };

  const GLYPHS = {
    z: ['####', '..#.', '.#..', '####'],
    Z: ['#####', '...#.', '..#..', '.#...', '#####'],
    '!': ['##', '##', '##', '##', '..', '##'],
    '?': ['.###.', '#...#', '...#.', '..#..', '.....', '..#..'],
    note: ['.###', '.#.#', '.#..', '.#..', '##..', '##..'],
    'note-small': ['.#', '.#', '##'],
    spark: ['.#.', '###', '.#.'],
    dot: ['##', '##'],
    small: ['#'],
    x: ['#.#', '.#.', '#.#'],
    wand: ['####', '#..#', '#..#', '####'],
    bubble3: ['.#.', '#.#', '.#.'],
    bubble4: ['.##.', '#..#', '#..#', '.##.'],
    bubble5: ['.###.', '#...#', '#...#', '#...#', '.###.'],
    bubble7: ['..###..', '.#...#.', '#.#...#', '#.....#', '#.....#', '.#...#.', '..###..'],
    'bubble7-wide': ['..####..', '.#....#.', '#.#....#', '#......#', '.#....#.', '..####..'],
    'bubble7-tall': ['..##..', '.#..#.', '#.#..#', '#....#', '#....#', '#....#', '.#..#.', '..##..'],
    pop: ['....#....', '.#.....#.', '.........', '.........', '#.......#', '.........', '.........', '.#.....#.', '....#....'],
    'pop-wide': ['.....#.....', '...........', '#.........#', '...........', '.....#.....'],
  };

  const host = document.createElement('div');
  host.id = 'ag-clawd-mascot';
  markPluginEl(host);
  host.classList.add('ag-clawd-hidden');

  const canvas = document.createElement('canvas');
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  host.appendChild(canvas);

  const hit = document.createElement('div');
  hit.className = 'ag-clawd-hit';
  hit.setAttribute('role', 'button');
  hit.setAttribute('aria-label', 'Clawd mascot');
  host.appendChild(hit);

  document.body.appendChild(host);
  registry.onCleanup(function () {
    host.remove();
  });

  const ctx = canvas.getContext('2d');
  if (ctx) ctx.imageSmoothingEnabled = false;

  const state = {
    mode: 'idle',
    frame: 0,
    lastActivityAt: Date.now(),
    happyUntil: 0,
    reactionMode: '',
    reactionUntil: 0,
    extraMode: '',
    extraUntil: 0,
    nextExtraAt: Date.now() + 11000,
    pointerDown: false,
    didDrag: false,
    startX: 0,
    startY: 0,
    dragActive: false,
    clickTimes: [],
    observedComposer: null,
    composerRo: null,
    lastLeft: -9999,
    lastTop: -9999,
    lastDrawKey: '',
  };

  function isDarkTheme() {
    return (
      document.documentElement.getAttribute('data-ag-theme') === 'dark' ||
      document.documentElement.getAttribute('data-ag-preset') === 'claude-warm'
    );
  }

  function getPalette() {
    const dark = isDarkTheme();
    return {
      A: '#D97757',
      B: '#141413',
      C: '#B9603F',
      INK: dark ? '#9C9A92' : '#91888A',
      KEY: dark ? '#D97757' : '#C6613F',
    };
  }

  function put(x, y, color) {
    if (!ctx || x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return;
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  }

  function rect(x, y, w, h, color) {
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function glyph(x, y, rows, color) {
    for (let dy = 0; dy < rows.length; dy++) {
      const row = rows[dy];
      for (let dx = 0; dx < row.length; dx++) {
        if (row[dx] === '#') put(x + dx, y + dy, color);
      }
    }
  }

  function glyphAt(name, cx, cy, color) {
    const rows = GLYPHS[name];
    if (!rows) return;
    const gx = cx - Math.floor((rows[0].length - 1) / 2);
    const gy = cy - Math.floor((rows.length - 1) / 2);
    glyph(gx, gy, rows, color);
  }

  function clawAt(side, pose, dx, dy, squish, puff) {
    const c = C0 + (dx || 0);
    const r = R0 + (dy || 0);
    const spread = (squish || 0) + (puff || 0);
    const x = side === 'left' ? c - 4 - spread : c + 16 + spread;
    const y = r + 4 + Math.floor((squish || 0) / 2) + CLAW_ROWS[pose || 'rest'];
    return [x, y];
  }

  function drawCrab(pal, opts) {
    const dx = opts.dx || 0;
    const dy = opts.dy || 0;
    const eyes = opts.eyes || 'open';
    const left = opts.left || 'rest';
    const right = opts.right || 'rest';
    const legs = opts.legs || 'stand';
    const squish = opts.squish || 0;
    const puff = opts.puff || 0;
    const turn = opts.turn || null;

    const c = C0 + dx;
    const r = R0 + dy;
    const top = r + squish - puff;
    const spread = squish + puff;
    const height = 12 - squish + puff;

    // 16x12 boxy shell
    rect(c - spread, top, 16 + 2 * spread, height, pal.A);
    if (turn === 'left') {
      rect(c + 14 + spread, top, 2, height, pal.C);
    } else if (turn === 'right') {
      rect(c - spread, top, 2, height, pal.C);
    }

    // 4x4 claws with 2px joints when raised
    const armRow = r + 4 + Math.floor(squish / 2);
    const sides = [
      ['left', left],
      ['right', right],
    ];
    for (let i = 0; i < sides.length; i++) {
      const side = sides[i][0];
      const pose = sides[i][1];
      const pos = clawAt(side, pose, dx, dy, squish, puff);
      const x = pos[0];
      const y = pos[1];
      rect(x, y, 4, 4, pal.A);
      let bottom = y + 4;
      if (CLAW_JOINTS[pose]) {
        const jTop = CLAW_JOINTS[pose][0];
        const jH = CLAW_JOINTS[pose][1];
        rect(side === 'left' ? x + 2 : x, armRow + jTop, 2, jH, pal.A);
        if (armRow + jTop + jH > bottom) bottom = armRow + jTop + jH;
      }
      if (turn !== null && (side === 'right') === (turn === 'left')) {
        rect(side === 'left' ? x + 3 : x, y, 1, bottom - y, pal.C);
      }
    }

    // 2x2 eyes (all 10 expressions)
    const ey = r + 2 + squish;
    const shift = turn === 'left' ? -1 : turn === 'right' ? 1 : 0;
    const eyeCols = [c + 2 + shift, c + 12 + shift];
    for (let i = 0; i < eyeCols.length; i++) {
      const ex = eyeCols[i];
      if (eyes === 'open') rect(ex, ey, 2, 2, pal.B);
      else if (eyes === 'shut') rect(ex, ey + 1, 2, 1, pal.B);
      else if (eyes === 'up') rect(ex, ey - 1, 2, 2, pal.B);
      else if (eyes === 'upleft') rect(ex - 1, ey - 1, 2, 2, pal.B);
      else if (eyes === 'upright') rect(ex + 1, ey - 1, 2, 2, pal.B);
      else if (eyes === 'left') rect(ex - 1, ey, 2, 2, pal.B);
      else if (eyes === 'right') rect(ex + 1, ey, 2, 2, pal.B);
      else if (eyes === 'wide') rect(ex, ey - 1, 2, 3, pal.B);
      else if (eyes === 'happy') {
        put(ex - 1, ey + 1, pal.B);
        put(ex, ey, pal.B);
        put(ex + 1, ey, pal.B);
        put(ex + 2, ey + 1, pal.B);
      } else if (eyes === 'x') {
        const xOff = ex > c + 6 ? 1 : 0;
        const pts = [
          [0, 0],
          [2, 0],
          [1, 1],
          [0, 2],
          [2, 2],
        ];
        for (let p = 0; p < pts.length; p++) {
          put(ex - 1 + pts[p][0] + xOff, ey - 1 + pts[p][1], pal.B);
        }
      }
    }

    // Four legs cleanly rooted at shell bottom
    const legTop = r + 12;
    const columns =
      legs === 'dangle'
        ? [c - 1, c + 4, c + 10, c + 15]
        : [c, c + 4, c + 10, c + 14];
    let lengths = [4, 4, 4, 4];
    if (legs === 'tuck') lengths = [2, 2, 2, 2];
    else if (legs === 'dangle') lengths = [4, 5, 5, 4];
    else if (legs === 'stepA') lengths = [4, 3, 4, 3];
    else if (legs === 'stepB') lengths = [3, 4, 3, 4];

    for (let i = 0; i < 4; i++) {
      const far = (turn === 'left' && i === 3) || (turn === 'right' && i === 0);
      rect(columns[i], legTop, 2, lengths[i], far ? pal.C : pal.A);
    }
  }

  function drawHeadphones(pal, dx, dy) {
    const c = C0 + (dx || 0);
    const r = R0 + (dy || 0);
    for (let x = c + 1; x < c + 15; x++) put(x, r - 2, pal.INK);
    put(c, r - 1, pal.INK);
    put(c + 15, r - 1, pal.INK);
    glyph(c - 1, r, ['##', '##', '##', '##'], pal.INK);
    glyph(c + 15, r, ['##', '##', '##', '##'], pal.INK);
  }

  function drawHardHat(pal, x0, top, width) {
    for (let x = x0 + 2; x < x0 + width - 2; x++) put(x, top, pal.INK);
    for (let x = x0 + 1; x < x0 + width - 1; x++) put(x, top + 1, pal.INK);
    for (let x = x0 - 1; x < x0 + width + 1; x++) put(x, top + 2, pal.INK);
  }

  function drawMiniLaptop(pal, tapPhase) {
    // Original procedural pixel laptop/terminal to the left of the crab in quiet INK
    const lx = C0 - 12;
    const ly = R0 + 3;
    // Open angled screen
    rect(lx, ly, 7, 1, pal.INK);
    rect(lx, ly + 1, 1, 5, pal.INK);
    rect(lx + 6, ly + 1, 1, 5, pal.INK);
    // Glow code line on screen
    if (tapPhase % 3 !== 2) rect(lx + 2, ly + 2, 3, 1, pal.KEY);
    if (tapPhase % 2 === 0) rect(lx + 2, ly + 4, 2, 1, pal.KEY);
    // Base keyboard resting in front
    rect(lx - 1, ly + 6, 9, 2, pal.INK);
  }

  function drawBubbleWand(pal, claw) {
    const x = claw[0];
    const y = claw[1];
    glyph(x + 2, y - 2, ['#', '#'], pal.INK);
    glyph(x, y - 6, GLYPHS.wand, pal.INK);
    return [y - 6, x + 2];
  }

  function drawBaton(pal, claw, pose) {
    const x = claw[0];
    const y = claw[1];
    if (pose === 'rest') {
      glyph(x - 3, y + 1, ['###'], pal.INK);
    } else {
      glyph(x - 3, y - 3, ['#..', '.#.', '..#'], pal.INK);
    }
  }

  function drawFrame(mode, step) {
    if (!ctx) return;
    const key = mode + ':' + step + ':' + (isDarkTheme() ? 'd' : 'l');
    if (key === state.lastDrawKey) return;
    state.lastDrawKey = key;

    ctx.clearRect(0, 0, GRID_W, GRID_H);
    const pal = getPalette();

    if (mode === 'idle') {
      const f = step % 24;
      drawCrab(pal, { eyes: f === 20 || f === 21 ? 'shut' : 'open' });
      return;
    }

    if (mode === 'idle-look') {
      const seq = [].concat(
        Array(4).fill('open'),
        Array(10).fill('left'),
        Array(3).fill('open'),
        Array(10).fill('right'),
        Array(4).fill('open')
      );
      drawCrab(pal, { eyes: seq[step % seq.length] });
      return;
    }

    if (mode === 'idle-wave') {
      const seq = ['rest', 'mid', 'up', 'high', 'up', 'high', 'up', 'high', 'up', 'mid', 'rest', 'rest'];
      drawCrab(pal, { right: seq[step % seq.length] });
      return;
    }

    if (mode === 'music') {
      const s = step % 16;
      const bob = Math.floor(s / 2) % 2 ? 1 : 0;
      drawCrab(pal, {
        dy: bob,
        eyes: s % 8 < 4 ? 'shut' : 'happy',
        left: s % 4 < 2 ? 'mid' : 'rest',
        right: s % 4 < 2 ? 'rest' : 'mid',
        turn: s % 8 < 4 ? 'left' : 'right',
      });
      drawHeadphones(pal, 0, bob);
      const notes = [
        [C0 - 7, R0 - 6, -1],
        [C0 + 16, R0 - 7, 1],
      ];
      for (let i = 0; i < notes.length; i++) {
        const phase = (s + i * 8) % 16;
        if (phase >= 12) continue;
        const nx = notes[i][0] + notes[i][2] * Math.floor(phase / 4);
        const ny = notes[i][1] - Math.floor(phase / 2);
        if (phase < 2 || phase >= 10) glyph(nx + 1, ny + 3, GLYPHS['note-small'], pal.INK);
        else glyph(nx, ny, GLYPHS.note, pal.INK);
      }
      return;
    }

    if (mode === 'thinking') {
      // 48-frame bubble-wand routine matching draw-crab.py thinking()
      const s = step % 48;
      const eyes = [].concat(
        Array(4).fill('upleft'),
        Array(12).fill('shut'),
        Array(6).fill('up'),
        Array(8).fill('happy'),
        Array(6).fill('upright'),
        Array(2).fill('wide'),
        Array(6).fill('happy'),
        Array(4).fill('upleft')
      );
      const puffMap = { 4: 1, 5: 1, 6: 2, 7: 2, 8: 2, 9: 1, 10: 1, 11: 1 };
      const squishMap = { 14: 1, 36: 1 };
      const hopMap = { 22: 0, 23: -1, 24: -2, 25: -1, 26: 0, 27: -1, 28: -2, 29: -1, 38: 0, 39: -1, 40: -2, 41: -1, 42: 0, 43: 0 };
      const dx = s >= 19 && s < 44 ? 1 : 0;
      const dy = hopMap[s] !== undefined ? hopMap[s] : 0;
      const p = puffMap[s] || 0;
      const sq = squishMap[s] || 0;
      const far = hopMap[s] !== undefined ? (dy < 0 ? 'up' : 'mid') : s === 37 ? 'up' : 'rest';

      drawCrab(pal, {
        dx: dx,
        dy: dy,
        squish: sq,
        puff: p,
        eyes: eyes[s],
        left: 'up',
        right: far,
        legs: dy <= -2 ? 'dangle' : 'stand',
        turn: 'left',
      });
      const loopPos = drawBubbleWand(pal, clawAt('left', 'up', dx, dy, sq, p));
      const loopTop = loopPos[0];
      const loopX = loopPos[1];

      const swell = { 8: 'bubble3', 9: 'bubble3', 10: 'bubble5', 11: 'bubble5', 12: 'bubble7', 13: 'bubble7', 14: 'bubble7', 15: 'bubble7' };
      const wobble = ['bubble7', 'bubble7', 'bubble7-wide', 'bubble7-wide', 'bubble7', 'bubble7', 'bubble7-tall', 'bubble7-tall'];
      const floatPath = [
        [27, 7], [28, 7], [29, 6], [29, 6], [30, 6], [31, 5], [32, 5], [32, 5], [33, 5], [34, 4],
        [35, 4], [35, 4], [36, 4], [37, 4], [38, 3], [38, 3], [39, 4], [40, 4], [41, 4], [41, 4],
      ];
      const smallPath = [
        [21, 9], [21, 8], [22, 7], [22, 6], [22, 5], [21, 4], [21, 3], [21, 2], [22, 2], [22, 1], [22, 1],
      ];

      if (swell[s]) {
        const name = swell[s];
        const lift = s === 15 ? 1 : 0;
        glyphAt(name, loopX, loopTop - 1 - Math.floor(GLYPHS[name].length / 2) - lift, pal.INK);
      } else if (s >= 16 && s < 36) {
        const pt = floatPath[s - 16];
        glyphAt(wobble[(s - 16) % wobble.length], pt[0], pt[1], pal.INK);
      } else if (s === 36) {
        glyphAt('pop', 41, 4, pal.INK);
      } else if (s === 37) {
        glyphAt('pop-wide', 41, 4, pal.INK);
      } else if (s === 38) {
        glyph(36, 4, GLYPHS.small, pal.INK);
        glyph(46, 4, GLYPHS.small, pal.INK);
      }

      if (s >= 17 && s < 28) {
        const sp = smallPath[s - 17];
        glyphAt('bubble4', sp[0], sp[1], pal.INK);
      } else if (s === 28) {
        glyphAt('spark', 23, 1, pal.INK);
      }
      return;
    }

    if (mode === 'conducting') {
      const s = step % 24;
      const beats = [
        ['high', 'rest'],
        ['up', 'mid'],
        ['mid', 'rest'],
        ['up', 'mid'],
        ['high', 'rest'],
        ['mid', 'mid'],
      ];
      const pair = beats[Math.floor(s / 4) % beats.length];
      const near = pair[0];
      const far = pair[1];
      const pf = near === 'high' && s % 4 < 2 ? 1 : 0;
      const sq = near === 'mid' && s % 4 < 2 ? 1 : 0;
      drawCrab(pal, {
        eyes: s % 12 < 6 ? 'happy' : 'open',
        left: near,
        right: far,
        turn: 'left',
        puff: pf,
        squish: sq,
      });
      drawBaton(pal, clawAt('left', near, 0, 0, sq, pf), near);
      return;
    }

    if (mode === 'typing' || mode === 'building') {
      const s = step % 12;
      const tap = s % 4;
      const leftPose = tap === 0 || tap === 1 ? 'down' : 'mid';
      const rightPose = tap === 2 || tap === 3 ? 'down' : 'rest';
      const dy = tap === 1 ? 1 : 0;
      drawCrab(pal, {
        dx: -1,
        dy: dy,
        eyes: s === 9 ? 'shut' : 'left',
        left: leftPose,
        right: rightPose,
        turn: 'left',
      });
      drawMiniLaptop(pal, s);
      if (mode === 'building') {
        drawHardHat(pal, C0 - 1, R0 - 3 + dy, 16);
      }
      return;
    }

    if (mode === 'happy') {
      const hops = [0, -2, -4, -5, -4, -2, 0, 0, 0, -2, -4, -5, -4, -2, 0, 0];
      const s = step % 32;
      const lift = hops[s % hops.length];
      const up = lift < 0;
      drawCrab(pal, {
        dy: lift,
        eyes: 'happy',
        left: up ? 'high' : 'up',
        right: up ? 'high' : 'up',
        legs: lift <= -4 ? 'dangle' : 'stand',
      });
      const ly = Math.floor(lift / 2);
      if (s % 4 < 2) {
        glyph(C0 - 8, R0 - 6 + ly, GLYPHS.spark, pal.INK);
        glyph(C0 + 21, R0 - 10 + ly, GLYPHS.spark, pal.INK);
      } else {
        glyph(C0 - 10, R0 - 11 + ly, GLYPHS.spark, pal.INK);
        glyph(C0 + 22, R0 - 4 + ly, GLYPHS.spark, pal.INK);
      }
      return;
    }

    if (mode === 'notification') {
      const s = step % 16;
      const bounce = [0, -1, -2, -1][Math.floor(s / 2) % 4];
      drawCrab(pal, { eyes: 'wide', right: s % 8 < 4 ? 'up' : 'mid' });
      glyph(C0 + 7, R0 - 10 + bounce, GLYPHS['!'], pal.INK);
      return;
    }

    if (mode === 'compacting') {
      const seq = [0, 1, 2, 3, 3, 2, 1, 0, 0, 0];
      const s = step % 20;
      const sq = seq[s % seq.length];
      drawCrab(pal, { squish: sq, eyes: sq >= 2 ? 'shut' : 'open' });
      if (sq === 3) {
        glyph(C0 - 7, R0 + 13, GLYPHS.small, pal.INK);
        glyph(C0 + 22, R0 + 12, GLYPHS.small, pal.INK);
        glyph(C0 - 5, R0 + 9, GLYPHS.small, pal.INK);
        glyph(C0 + 21, R0 + 8, GLYPHS.small, pal.INK);
      }
      return;
    }

    if (mode === 'error') {
      const s = step % 24;
      const shake = s < 16 ? [0, -1, 0, 1][s % 4] : 0;
      drawCrab(pal, { dx: shake, eyes: 'x', left: 'down', right: 'down' });
      if (s % 8 < 6) {
        glyph(C0 + 7 + shake, R0 - 9, GLYPHS['!'], pal.INK);
      }
      return;
    }

    if (mode === 'sleeping') {
      const s = step % 32;
      const breathe = s % 16 >= 8 ? 1 : 0;
      drawCrab(pal, {
        dy: 2,
        eyes: 'shut',
        legs: 'tuck',
        left: 'down',
        right: 'down',
        puff: breathe,
        turn: 'left',
      });
      for (let i = 0; i < 3; i++) {
        const phase = (s - i * 8 + 32) % 32;
        if (phase >= 24) continue;
        const zx = C0 + 4 - Math.floor((phase * 2) / 3) + [0, 1, 0, -1][Math.floor(phase / 4) % 4];
        const zy = R0 - 2 - Math.floor((phase * 3) / 4);
        const g = phase < 2 || phase >= 22 ? 'dot' : phase < 12 ? 'z' : 'Z';
        glyph(zx, zy, GLYPHS[g], pal.INK);
      }
      return;
    }

    if (mode === 'waking') {
      const lifts = [2, 2, 0, -3, -5, -6, -5, -3, 0, 0, 0, 0];
      const s = Math.min(lifts.length - 1, step);
      const lift = lifts[s];
      const asleep = s < 2;
      const claws = asleep ? 'down' : lift < 0 ? 'high' : 'rest';
      drawCrab(pal, {
        dy: lift,
        eyes: asleep ? 'shut' : 'wide',
        left: claws,
        right: claws,
        legs: asleep ? 'tuck' : lift <= -5 ? 'dangle' : 'stand',
        turn: asleep ? 'left' : null,
      });
      if (s >= 2 && s < 9) {
        glyph(C0 + 7, R0 - 10 + lift, GLYPHS['!'], pal.INK);
      }
      return;
    }

    if (mode === 'poke-left' || mode === 'poke-right') {
      const raw = [0, 2, 3, 3, 3, 2, 1, 0, 0, 0];
      const s = Math.min(raw.length - 1, step);
      const dx = mode === 'poke-left' ? raw[s] : -raw[s];
      drawCrab(pal, {
        dx: dx,
        eyes: s >= 1 && s <= 4 ? 'shut' : 'open',
        left: dx > 0 ? 'mid' : 'rest',
        right: dx < 0 ? 'mid' : 'rest',
      });
      return;
    }

    if (mode === 'tickle') {
      const s = step % 16;
      const dx = [0, -1, 0, 1][s % 4];
      drawCrab(pal, {
        dx: dx,
        eyes: 'happy',
        left: s % 2 ? 'up' : 'mid',
        right: s % 2 ? 'mid' : 'up',
        legs: s % 2 ? 'stepA' : 'stepB',
        turn: s % 4 < 2 ? 'left' : 'right',
      });
      return;
    }

    if (mode === 'drag') {
      const s = step % 8;
      const sway = [0, 1, 0, -1][Math.floor(s / 2) % 4];
      drawCrab(pal, {
        dx: sway,
        dy: -3,
        eyes: 'wide',
        left: 'high',
        right: 'high',
        legs: 'dangle',
      });
      return;
    }

    drawCrab(pal, {});
  }

  function inferStateFromDom() {
    const now = Date.now();
    if (state.dragActive) return 'drag';
    if (state.reactionMode && now < state.reactionUntil) return state.reactionMode;
    state.reactionMode = '';
    if (now < state.happyUntil) return 'happy';

    const hasActiveWait = document.querySelector('.animate-shimmer-text[data-ag-wait-target="1"]');
    const hasSpinner = document.querySelector('[data-testid="status-loading-spinner"]');
    if (hasActiveWait) return 'thinking';
    if (hasSpinner) return 'conducting';

    const activeEl = document.activeElement;
    if (
      activeEl &&
      (activeEl.tagName === 'TEXTAREA' ||
        activeEl.getAttribute('contenteditable') === 'true' ||
        activeEl.getAttribute('data-lexical-editor') === 'true')
    ) {
      if (now - state.lastActivityAt < 2500) return 'typing';
    }
    if (document.querySelector('[data-testid="notification-dot"], .agy-unread-badge')) {
      return 'notification';
    }
    if (now - state.lastActivityAt > 90000) return 'sleeping';

    if (state.extraMode && now < state.extraUntil) return state.extraMode;
    state.extraMode = '';
    if (now >= state.nextExtraAt) {
      const extras = ['idle-look', 'idle-wave', 'music'];
      const chosen = extras[Math.floor(Math.random() * extras.length)];
      state.extraMode = chosen;
      state.extraUntil = now + (chosen === 'idle-wave' ? 960 : chosen === 'music' ? 2560 : 2480);
      state.nextExtraAt = now + 10000 + Math.floor(Math.random() * 8000);
      return chosen;
    }
    return 'idle';
  }

  function triggerReaction(mode, durationMs) {
    state.reactionMode = mode;
    state.reactionUntil = Date.now() + durationMs;
    state.mode = mode;
    state.frame = 0;
    drawFrame(mode, 0);
  }

  function syncPosition() {
    if (!isSkinActive() || document.hidden || isModalOpen()) {
      host.classList.add('ag-clawd-hidden');
      return;
    }

    const composer = findActiveComposer();
    if (!composer || !composer.rect) {
      host.classList.add('ag-clawd-hidden');
      return;
    }

    if (state.observedComposer !== composer.el) {
      if (state.composerRo) state.composerRo.disconnect();
      state.observedComposer = composer.el;
      if (typeof ResizeObserver !== 'undefined') {
        state.composerRo = new ResizeObserver(function () {
          safeRun('clawdResize', syncPosition);
        });
        state.composerRo.observe(composer.el);
      }
    }

    host.classList.remove('ag-clawd-hidden');
    const w = GRID_W * SCALE;
    const h = GRID_H * SCALE;

    // Exact crab.css alignment: anchored right=0 on card (right claw 8px inset), row 35 flush on top border
    let left = composer.rect.right - w;
    let top = composer.rect.top - h;

    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(8, window.innerHeight - h - 8);
    left = Math.round(Math.min(maxLeft, Math.max(8, left)));
    top = Math.round(Math.min(maxTop, Math.max(8, top)));

    if (left !== state.lastLeft || top !== state.lastTop) {
      state.lastLeft = left;
      state.lastTop = top;
      host.style.left = left + 'px';
      host.style.top = top + 'px';
    }
  }

  registry.onCleanup(function () {
    if (state.composerRo) state.composerRo.disconnect();
  });

  // Pointer interactions isolated strictly to the 48x32 crab body hit-box
  // In-place lift on >= 4px drag matching official/dsh-claude-style (no relocation)
  registry.addListener(hit, 'pointerdown', function (e) {
    if (e.button !== 0) return;
    state.pointerDown = true;
    state.didDrag = false;
    state.startX = e.clientX;
    state.startY = e.clientY;
    state.lastActivityAt = Date.now();
  });

  registry.addListener(window, 'pointermove', function (e) {
    if (!state.pointerDown || state.didDrag) return;
    if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) < LIFT_PX) return;
    state.didDrag = true;
    state.dragActive = true;
    state.clickTimes = [];
    host.classList.add('ag-clawd-dragging');
    state.mode = 'drag';
    state.frame = 0;
    drawFrame('drag', 0);
  });

  function cancelLift() {
    if (!state.pointerDown) return;
    state.pointerDown = false;
    if (state.didDrag) {
      state.didDrag = false;
      state.dragActive = false;
      host.classList.remove('ag-clawd-dragging');
    }
  }

  registry.addListener(window, 'pointercancel', cancelLift);

  registry.addListener(window, 'pointerup', function (e) {
    if (!state.pointerDown) return;
    const wasLifted = state.didDrag;
    cancelLift();
    if (wasLifted) return;

    const now = Date.now();
    const wasSleeping = state.mode === 'sleeping';
    state.lastActivityAt = now;
    if (wasSleeping) {
      triggerReaction('waking', 12 * FRAME_MS);
      return;
    }

    state.clickTimes = state.clickTimes.filter(function (ts) {
      return now - ts < TICKLE_GAP_MS;
    });
    state.clickTimes.push(now);

    if (state.clickTimes.length >= TICKLE_CLICKS) {
      state.clickTimes = [];
      state.happyUntil = now + 16 * FRAME_MS + 32 * FRAME_MS;
      triggerReaction('tickle', 16 * FRAME_MS);
    } else {
      const hitRect = hit.getBoundingClientRect();
      const sideMode = e.clientX < hitRect.left + hitRect.width / 2 ? 'poke-left' : 'poke-right';
      triggerReaction(sideMode, 10 * FRAME_MS);
    }
  });

  registry.addListener(window, 'keydown', function () {
    state.lastActivityAt = Date.now();
  });

  registry.addListener(window, 'resize', syncPosition);

  function tickFrame() {
    if (!isSkinActive() || document.hidden || isModalOpen()) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      drawFrame('idle', 0);
      return;
    }
    const nextMode = inferStateFromDom();
    if (nextMode !== state.mode) {
      state.mode = nextMode;
      state.frame = 0;
    } else {
      state.frame += 1;
    }
    drawFrame(state.mode, state.frame);
  }

  registry.setIntervalTracked(tickFrame, FRAME_MS);
  registry.setIntervalTracked(syncPosition, 350);

  syncPosition();
  drawFrame('idle', 0);

  return {
    sync: syncPosition,
    setMode: function (m) {
      state.mode = m || 'idle';
      state.frame = 0;
      drawFrame(state.mode, 0);
    },
    getElement: function () { return host; },
  };
}
