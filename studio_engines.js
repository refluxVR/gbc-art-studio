// GBC Art Studio — Stage 2: Constrained Style Engines (NB3 Character & PLY2D 3D Sprite-Stacking)
(function () {
  'use strict';

  const S = window.GBCStyleSeed;

  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg) {
    if (window.GBCEditorBridge && window.GBCEditorBridge.showToast) {
      window.GBCEditorBridge.showToast(msg);
    }
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Count unique 8x8 tiles (with H-flip dedup) to show real GBC VRAM impact
  function countUnique8x8Tiles(canvas) {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, w, h).data;
    const seen = new Set();
    let totalNonEmpty = 0;

    for (let ty = 0; ty < h; ty += 8) {
      for (let tx = 0; tx < w; tx += 8) {
        let nonEmpty = false;
        const fwd = [];
        const hflip = [];
        for (let py = 0; py < 8; py++) {
          for (let px = 0; px < 8; px++) {
            const x = tx + px;
            const y = ty + py;
            let k = '0';
            if (x < w && y < h) {
              const i = (y * w + x) * 4;
              if (data[i + 3] >= 128) {
                nonEmpty = true;
                k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
              }
            }
            fwd.push(k);
          }
          for (let px = 7; px >= 0; px--) {
            const x = tx + px;
            const y = ty + py;
            let k = '0';
            if (x < w && y < h) {
              const i = (y * w + x) * 4;
              if (data[i + 3] >= 128) k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
            }
            hflip.push(k);
          }
        }
        if (!nonEmpty) continue;
        totalNonEmpty++;
        const k1 = fwd.join(';');
        const k2 = hflip.join(';');
        if (!seen.has(k1) && !seen.has(k2)) seen.add(k1);
      }
    }
    return { unique: seen.size, total: totalNonEmpty };
  }

  // =========================================================================
  // ENGINE A: NB3 Character Pipeline (GBC-native 2-Bone IK + Virtual Grid)
  // =========================================================================

  const NB3_SPECS = {
    gbc_studio_64_side2: {
      label: 'GBC 64×64 顶配横版 2向 (studio_64 · 8列+2叠层)',
      cellW: 64,
      cellH: 64,
      dirs: ['R', 'L'],
      mirrorMap: { L: 'R' },
      frames: 4,
      gbcMode: 'obj8x16',
      highDetail: true
    },
    gbc_cozy_48_topdown4: {
      label: 'GBC 48×48 精致俯视 4向 (cozy_48 · 6列OBJ)',
      cellW: 48,
      cellH: 48,
      dirs: ['S', 'E', 'N', 'W'],
      mirrorMap: { W: 'E' },
      frames: 4,
      gbcMode: 'obj8x16',
      highDetail: true
    },
    gbc_hero_64_hybrid: {
      label: 'GBC 64×64 超精混排 4帧 (BG+OBJ 突破单行上限)',
      cellW: 64,
      cellH: 64,
      dirs: ['S'],
      mirrorMap: {},
      frames: 4,
      gbcMode: 'hybrid8x8',
      highDetail: true
    },
    gbc_16_topdown4: {
      label: 'GBC 16×16 俯视 4向 (宝可梦/织梦岛)',
      cellW: 16,
      cellH: 16,
      dirs: ['S', 'E', 'N', 'W'],
      mirrorMap: { W: 'E' },
      frames: 4,
      gbcMode: 'obj8x8'
    },
    gbc_16x24_topdown4: {
      label: 'GBC 16×24 俯视 4向 (8×16 OBJ RPG)',
      cellW: 16,
      cellH: 24,
      dirs: ['S', 'E', 'N', 'W'],
      mirrorMap: { W: 'E' },
      frames: 4,
      gbcMode: 'obj8x16'
    },
    gbc_16x24_side2: {
      label: 'GBC 16×24 横版 2向 (左右动作)',
      cellW: 16,
      cellH: 24,
      dirs: ['R', 'L'],
      mirrorMap: { L: 'R' },
      frames: 4,
      gbcMode: 'obj8x16'
    },
    gba_32_topdown4: {
      label: 'GBA/扩展 32×32 俯视 4向 (chibi_32)',
      cellW: 32,
      cellH: 32,
      dirs: ['S', 'E', 'N', 'W'],
      mirrorMap: { W: 'E' },
      frames: 4,
      gbcMode: 'obj8x16',
      highDetail: true
    }
  };

  const nb3State = {
    specId: 'gbc_16x24_topdown4',
    craftTier: 'rich_multipal', // rich_multipal | compact3
    cycle: 'walk',              // walk | idle | run
    headgear: 'hair',           // hair | hat | helmet | ears
    outfit: 'tunic',            // tunic | cape | armor
    weapon: 'none',             // none | sword | staff
    lockHead: true,
    dualPalette: false,
    showMannequin: false,
    showGrid: true,
    activeDirIdx: 0,
    animFrame: 0,
    fps: 6,
    playing: true,
    customExtractedSheet: null,
    sheetCanvas: null,
    animTimer: null
  };

  // Draw a single GBC character or 4-tone IK mannequin frame
  function renderNB3Frame(spec, dir, frameIdx, opts, seed) {
    const w = spec.cellW;
    const h = spec.cellH;
    const grid = new Uint8Array(w * h); // 0=trans, 1=outline/dark, 2=primary, 3=light, 4=accent mid, 5=accent light
    const set = (x, y, v) => {
      const ix = Math.round(x);
      const iy = Math.round(y);
      if (ix >= 0 && ix < w && iy >= 0 && iy < h) grid[iy * w + ix] = v;
    };
    const fillRect = (x0, y0, rw, rh, v) => {
      for (let y = y0; y < y0 + rh; y++) {
        for (let x = x0; x < x0 + rw; x++) set(x, y, v);
      }
    };

    const s = w / 16; // scale factor (1 for 16px, 2 for 32px)
    const tall = h / w >= 1.4; // 16x24 vs 16x16/32x32

    // 4-frame Richard Williams inspired gait phase: 0=passing, 1=strideL, 2=passing, 3=strideR
    let bobY = 0;
    let legL = 0;
    let legR = 0;
    let armSwing = 0;
    if (opts.cycle === 'walk') {
      bobY = frameIdx === 1 || frameIdx === 3 ? 1 : 0;
      legL = frameIdx === 1 ? -1 : frameIdx === 3 ? 1 : 0;
      legR = -legL;
      armSwing = legR;
    } else if (opts.cycle === 'run') {
      bobY = frameIdx === 1 || frameIdx === 3 ? 1 : -1;
      legL = frameIdx === 1 ? -2 : frameIdx === 3 ? 2 : 0;
      legR = -legL;
      armSwing = legR;
    } else {
      // idle subtle breathe
      bobY = frameIdx >= 2 ? 1 : 0;
    }

    const headBob = opts.lockHead ? 0 : bobY;
    const cx = Math.floor(w / 2);
    const footY = h - Math.max(1, Math.round(s));

    const headW = Math.round(8 * s);
    const headH = Math.round((tall ? 8 : 6) * s);
    const headY = Math.round((tall ? 3 : 2) * s) + headBob;
    const bodyY = headY + headH - (opts.lockHead ? 0 : 0) + (opts.lockHead ? bobY : 0);
    const bodyH = Math.round((tall ? 7 : 4) * s);
    const bodyW = Math.round((dir === 'E' || dir === 'R' ? 6 : 8) * s);
    const legH = Math.max(2, footY - (bodyY + bodyH));

    const cBody = opts.dualPalette ? 4 : 2;
    const cBodyHi = opts.dualPalette ? 5 : 3;
    const isSide = dir === 'E' || dir === 'R';
    const isBack = dir === 'N';

    // 1. Legs (with 4-tone near/far limb separation for mannequin readability)
    if (isSide) {
      // Far leg
      fillRect(cx - Math.round(1 * s) + Math.round(legR * s), bodyY + bodyH, Math.round(2 * s), legH, opts.showMannequin ? 2 : 1);
      // Near leg
      fillRect(cx - Math.round(1 * s) + Math.round(legL * s), bodyY + bodyH, Math.round(2 * s), legH, cBody);
    } else {
      const lOffY = legL < 0 ? -Math.round(1 * s) : 0;
      const rOffY = legR < 0 ? -Math.round(1 * s) : 0;
      fillRect(cx - Math.round(3 * s), bodyY + bodyH + lOffY, Math.round(2 * s), Math.max(1, legH + lOffY), cBody);
      fillRect(cx + Math.round(1 * s), bodyY + bodyH + rOffY, Math.round(2 * s), Math.max(1, legH + rOffY), opts.showMannequin ? 3 : cBody);
    }

    // 2. Torso & Outfit
    const bx = cx - Math.floor(bodyW / 2);
    fillRect(bx, bodyY, bodyW, bodyH, cBody);
    // Chest highlight / collar
    fillRect(bx + Math.round(1 * s), bodyY, Math.max(1, bodyW - Math.round(2 * s)), Math.max(1, Math.round(2 * s)), cBodyHi);
    if (opts.outfit === 'cape' && (isBack || isSide)) {
      const capeX = isSide ? bx - Math.round(2 * s) : bx - Math.round(1 * s);
      fillRect(capeX, bodyY + Math.round(1 * s), isSide ? Math.round(2 * s) : bodyW + Math.round(2 * s), bodyH + Math.round(1 * s), 2);
    } else if (opts.outfit === 'armor') {
      fillRect(bx, bodyY + Math.round(2 * s), bodyW, Math.round(1 * s), 3);
    }

    // 3. Arms
    if (isSide) {
      fillRect(cx + Math.round(armSwing * s), bodyY + Math.round(1 * s), Math.round(2 * s), Math.max(2, bodyH - Math.round(2 * s)), 3);
    } else {
      const lArmY = bodyY + Math.round(1 * s) + (armSwing > 0 ? Math.round(1 * s) : 0);
      const rArmY = bodyY + Math.round(1 * s) + (armSwing < 0 ? Math.round(1 * s) : 0);
      fillRect(bx - Math.round(1 * s), lArmY, Math.round(1 * s), Math.max(2, bodyH - Math.round(2 * s)), 3);
      fillRect(bx + bodyW, rArmY, Math.round(1 * s), Math.max(2, bodyH - Math.round(2 * s)), 3);
    }

    // 4. Head & Hair/Headgear
    const hx = cx - Math.floor(headW / 2);
    // Face base
    fillRect(hx, headY + Math.round(2 * s), headW, headH - Math.round(2 * s), isBack ? 2 : 3);
    // Hair top
    fillRect(hx, headY, headW, Math.round(3 * s), 2);
    if (isBack) {
      fillRect(hx, headY, headW, headH, 2);
      fillRect(hx + Math.round(1 * s), headY + Math.round(1 * s), headW - Math.round(2 * s), Math.round(1 * s), 3);
    } else if (isSide) {
      // Back of head hair on left (facing right)
      fillRect(hx, headY, Math.round(3 * s), headH, 2);
      // Side eye on right half
      fillRect(hx + headW - Math.round(2 * s), headY + Math.round((tall ? 4 : 3) * s), Math.round(1 * s), Math.round((tall ? 2 : 1) * s), 1);
    } else {
      // Front face (S): side bangs + 2 crisp eyes
      fillRect(hx, headY + Math.round(2 * s), Math.round(1 * s), Math.round(3 * s), 2);
      fillRect(hx + headW - Math.round(1 * s), headY + Math.round(2 * s), Math.round(1 * s), Math.round(3 * s), 2);
      const eyeY = headY + Math.round((tall ? 4 : 3) * s);
      const eyeH = Math.round((tall ? 2 : 1) * s);
      fillRect(cx - Math.round(2 * s), eyeY, Math.round(1 * s), eyeH, 1);
      fillRect(cx + Math.round(1 * s), eyeY, Math.round(1 * s), eyeH, 1);
    }

    // Headgear variation
    if (opts.headgear === 'hat') {
      fillRect(hx - Math.round(1 * s), headY + Math.round(1 * s), headW + Math.round(2 * s), Math.round(1 * s), 2);
      fillRect(hx + Math.round(1 * s), headY - Math.round(1 * s), headW - Math.round(2 * s), Math.round(2 * s), 2);
    } else if (opts.headgear === 'helmet') {
      fillRect(hx, headY - Math.round(1 * s), headW, Math.round(2 * s), 3);
      fillRect(cx - Math.round(1 * s), headY - Math.round(2 * s), Math.round(2 * s), Math.round(1 * s), cBody);
    } else if (opts.headgear === 'ears') {
      fillRect(hx + Math.round(1 * s), headY - Math.round(2 * s), Math.round(2 * s), Math.round(2 * s), 2);
      fillRect(hx + headW - Math.round(3 * s), headY - Math.round(2 * s), Math.round(2 * s), Math.round(2 * s), 2);
    }

    // 5. Weapon
    if (opts.weapon === 'sword') {
      const wx = isSide ? cx + Math.round(3 * s) : bx + bodyW + Math.round(1 * s);
      fillRect(wx, bodyY - Math.round(3 * s), Math.round(1 * s), Math.round(6 * s), 3);
      fillRect(wx - Math.round(1 * s), bodyY + Math.round(2 * s), Math.round(3 * s), Math.round(1 * s), 2);
    } else if (opts.weapon === 'staff') {
      const wx = isSide ? cx + Math.round(3 * s) : bx + bodyW + Math.round(1 * s);
      fillRect(wx, headY, Math.round(1 * s), bodyY + bodyH - headY, 2);
      fillRect(wx, headY - Math.round(1 * s), Math.round(2 * s), Math.round(2 * s), 3);
    }

    // 6. Crisp 1px GBC outline
    if (seed.outline !== 'none') {
      const copy = new Uint8Array(grid);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (copy[y * w + x] !== 0) continue;
          const adj =
            (y > 0 && copy[(y - 1) * w + x] > 1) ||
            (y < h - 1 && copy[(y + 1) * w + x] > 1) ||
            (x > 0 && copy[y * w + (x - 1)] > 1) ||
            (x < w - 1 && copy[y * w + (x + 1)] > 1);
          if (adj) grid[y * w + x] = 1;
        }
      }
    }

    // Render to canvas
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(w, h);
    const p = opts.showMannequin
      ? [[24, 24, 32], [112, 120, 136], [208, 216, 224]]
      : seed.primaryPalette;
    const a = opts.showMannequin ? p : seed.accentPalette;
    const outlineRgb = seed.outline === 'black1px' && !opts.showMannequin ? [16, 16, 24] : p[0];

    for (let i = 0; i < w * h; i++) {
      const v = grid[i];
      if (v === 0) continue;
      let rgb = p[1];
      if (v === 1) rgb = outlineRgb;
      else if (v === 2) rgb = p[1];
      else if (v === 3) rgb = p[2];
      else if (v === 4) rgb = a[1];
      else if (v === 5) rgb = a[2];
      id.data[i * 4] = rgb[0];
      id.data[i * 4 + 1] = rgb[1];
      id.data[i * 4 + 2] = rgb[2];
      id.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    return c;
  }

  function flipCanvasH(src) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.translate(src.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(src, 0, 0);
    return c;
  }

  function buildNB3Sheet() {
    const spec = NB3_SPECS[nb3State.specId];
    const seed = S.getSeed();
    const sheetW = spec.cellW * spec.frames;
    const sheetH = spec.cellH * spec.dirs.length;
    const sheet = document.createElement('canvas');
    sheet.width = sheetW;
    sheet.height = sheetH;
    const ctx = sheet.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const dirCanvases = {};
    spec.dirs.forEach((dir, rowIdx) => {
      const srcDir = spec.mirrorMap[dir];
      for (let f = 0; f < spec.frames; f++) {
        let frameC;
        if (srcDir && dirCanvases[srcDir]) {
          frameC = flipCanvasH(dirCanvases[srcDir][f]);
        } else {
          frameC = renderNB3Frame(spec, dir, f, nb3State, seed);
          if (!dirCanvases[dir]) dirCanvases[dir] = [];
          dirCanvases[dir].push(frameC);
        }
        ctx.drawImage(frameC, f * spec.cellW, rowIdx * spec.cellH);
      }
    });

    nb3State.sheetCanvas = sheet;
    return sheet;
  }

  // Port of nb3 extract_nb3_strip.py: optimal virtual-grid offset search + magenta defringe + binary alpha
  function extractRawNB3Image(img, spec) {
    const gw = spec.cellW * spec.frames;
    const gh = spec.cellH;
    const srcC = document.createElement('canvas');
    srcC.width = img.width;
    srcC.height = img.height;
    const sctx = srcC.getContext('2d');
    sctx.drawImage(img, 0, 0);
    const data = sctx.getImageData(0, 0, img.width, img.height).data;

    // Detect if top swatch bar exists (dark strip at y=0..~12% of height) and skip it automatically
    let cropY0 = 0;
    const isDarkBar = (y) => {
      let darkCnt = 0;
      for (let x = 0; x < img.width; x += 8) {
        const i = (y * img.width + x) * 4;
        if (data[i] < 45 && data[i + 1] < 45 && data[i + 2] < 55) darkCnt++;
      }
      return darkCnt > img.width / 12;
    };
    while (cropY0 < Math.floor(img.height * 0.22) && isDarkBar(cropY0)) cropY0++;
    const activeH = Math.max(gh, img.height - cropY0);

    const stepX = img.width / gw;
    const stepY = activeH / gh;

    // Find best sub-pixel virtual grid offset minimizing intra-cell gradient (edge-avoiding center sampling)
    let bestOx = 0.5;
    let bestOy = 0.5;
    let bestScore = Infinity;
    const probes = [0.35, 0.45, 0.5, 0.55, 0.65];
    for (const oy of probes) {
      for (const ox of probes) {
        let score = 0;
        let cnt = 0;
        for (let y = 0; y < gh; y += 2) {
          const sy = Math.min(img.height - 1, cropY0 + Math.floor((y + oy) * stepY));
          for (let x = 0; x < gw; x += 2) {
            const sx = Math.min(img.width - 1, Math.floor((x + ox) * stepX));
            const i = (sy * img.width + sx) * 4;
            const iR = (sy * img.width + Math.min(img.width - 1, sx + 1)) * 4;
            const iD = (Math.min(img.height - 1, sy + 1) * img.width + sx) * 4;
            score +=
              Math.abs(data[i] - data[iR]) +
              Math.abs(data[i + 1] - data[iR + 1]) +
              Math.abs(data[i + 2] - data[iR + 2]) +
              Math.abs(data[i] - data[iD]) +
              Math.abs(data[i + 1] - data[iD + 1]) +
              Math.abs(data[i + 2] - data[iD + 2]);
            cnt++;
          }
        }
        const avg = cnt > 0 ? score / cnt : Infinity;
        if (avg < bestScore) {
          bestScore = avg;
          bestOx = ox;
          bestOy = oy;
        }
      }
    }

    const out = document.createElement('canvas');
    out.width = gw;
    out.height = gh;
    const octx = out.getContext('2d');
    const oid = octx.createImageData(gw, gh);
    const keepFullRgb = nb3State.craftTier === 'rich_multipal';

    // Pink/magenta background + halo detector
    const isMagentaBg = (r, g, b) =>
      (r > 175 && b > 175 && g < 115 && r - g > 70 && b - g > 70) ||
      (r > 210 && b > 200 && g < 140 && r - g > 90);

    const alphaMap = new Uint8Array(gw * gh);
    const rgbBuf = new Uint8Array(gw * gh * 3);

    for (let y = 0; y < gh; y++) {
      const sy = Math.min(img.height - 1, cropY0 + Math.floor((y + bestOy) * stepY));
      for (let x = 0; x < gw; x++) {
        const sx = Math.min(img.width - 1, Math.floor((x + bestOx) * stepX));
        const si = (sy * img.width + sx) * 4;
        const r = data[si], g = data[si + 1], b = data[si + 2], a = data[si + 3];
        if (a < 128 || isMagentaBg(r, g, b)) continue;
        const snapped = keepFullRgb ? [r, g, b] : S.snapRgb([r, g, b]);
        const idx = y * gw + x;
        alphaMap[idx] = 1;
        rgbBuf[idx * 3] = snapped[0];
        rgbBuf[idx * 3 + 1] = snapped[1];
        rgbBuf[idx * 3 + 2] = snapped[2];
      }
    }

    // Outer magenta despill / defringe pass (cleans pink edge halos next to transparent background)
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const idx = y * gw + x;
        if (!alphaMap[idx]) continue;
        const r = rgbBuf[idx * 3], g = rgbBuf[idx * 3 + 1], b = rgbBuf[idx * 3 + 2];
        const nearTrans =
          x === 0 || y === 0 || x === gw - 1 || y === gh - 1 ||
          !alphaMap[idx - 1] || !alphaMap[idx + 1] || !alphaMap[idx - gw] || !alphaMap[idx + gw];
        if (nearTrans && r > 130 && b > 130 && r - g > 45 && b - g > 45) {
          // Drop weak pink fringe pixel
          alphaMap[idx] = 0;
          continue;
        }
        oid.data[idx * 4] = r;
        oid.data[idx * 4 + 1] = g;
        oid.data[idx * 4 + 2] = b;
        oid.data[idx * 4 + 3] = 255;
      }
    }

    octx.putImageData(oid, 0, 0);
    return out;
  }

  function exportNB3RefCard() {
    const spec = NB3_SPECS[nb3State.specId];
    const seed = S.getSeed();
    const isRich = nb3State.craftTier === 'rich_multipal';
    const dir = spec.dirs[Math.min(nb3State.activeDirIdx, spec.dirs.length - 1)];
    const scale = spec.cellW <= 16 ? 16 : spec.cellW <= 32 ? 12 : 8;
    const pad = 16;
    const swBar = 52;
    const stripW = spec.cellW * spec.frames * scale;
    const stripH = spec.cellH * scale;
    const c = document.createElement('canvas');
    c.width = stripW + pad * 2;
    c.height = swBar + stripH + pad * 2;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    ctx.fillStyle = '#FF00FF';
    ctx.fillRect(0, 0, c.width, c.height);

    // Top Palette Swatch Bar (3 colors in compact3, or 6+ multi-palette guide in rich_multipal)
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, c.width, swBar);
    const cols = isRich
      ? [...seed.primaryPalette, ...seed.accentPalette.slice(1), [248, 248, 248]]
      : seed.primaryPalette;
    const swW = Math.floor((c.width - pad * 2 - (cols.length - 1) * 6) / cols.length);
    cols.forEach((rgb, i) => {
      const x = pad + i * (swW + 6);
      ctx.fillStyle = S.rgbToHex(rgb);
      ctx.fillRect(x, 8, swW, 24);
      ctx.strokeStyle = '#ffffff';
      ctx.strokeRect(x + 0.5, 8.5, swW - 1, 23);
      ctx.fillStyle = '#e5e9f0';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(S.rgbToHex(rgb), x + 4, 44);
    });

    // Draw 4-frame mannequin row scaled up cleanly
    for (let f = 0; f < spec.frames; f++) {
      const man = renderNB3Frame(spec, dir, f, { ...nb3State, showMannequin: true }, seed);
      ctx.drawImage(man, pad + f * spec.cellW * scale, swBar + pad, spec.cellW * scale, spec.cellH * scale);
    }

    c.toBlob((blob) => {
      triggerDownload(blob, `gbc_nb3_ref2_${nb3State.specId}_${dir}.png`);
      toast(`已导出 ${isRich ? '精致多色盘' : '3色紧凑'} NB3 虚拟网格参考卡 (${c.width}×${c.height})`);
    });
  }

  function copyNB3Prompt() {
    const spec = NB3_SPECS[nb3State.specId];
    const seed = S.getSeed();
    const isRich = nb3State.craftTier === 'rich_multipal';
    const hexes = seed.primaryPalette.map(S.rgbToHex).join(', ');
    const accHexes = seed.accentPalette.map(S.rgbToHex).join(', ');

    const prompt = isRich
      ? [
          `STUDIO-GRADE GAME BOY COLOR (GBC) MULTI-PALETTE TRUE-PIXEL SPRITE SHEET (${spec.cellW}x${spec.cellH})`,
          `- Target cell: ${spec.cellW}x${spec.cellH} logical pixels, ${spec.frames}-frame ${nb3State.cycle} cycle (1x${spec.frames} horizontal strip, crisp pixel blocks aligned 1:1 to Image 2's virtual grid).`,
          `- Background: PURE SOLID MAGENTA #FF00FF everywhere outside the character. Zero drop shadow, zero ground, zero anti-aliasing.`,
          `- GBC MULTI-PALETTE CRAFT (up to 8 hardware palettes P0-P7): Build the character with rich studio pixel craft (${spec.cellW >= 48 ? 'expressive 2x3 jewel eyes with 1px white specular catchlight, layered hair highlights, crisp 1px dark outer outline' : 'clean anime eyes, crisp 1px dark outline'}).`,
          `- COLOR DISCIPLINE FOR GBC TILES: Use 10-16 clean flat colors anchored on primary [${hexes}] + accent [${accHexes}] + pure white #F8F8F8 highlights. Keep each 8x16 region cleanly grouped into 3 flat tones (zero soft gradients, zero blurry shading) so GBC Art Studio's OKLab 8-palette solver preserves 95%+ fidelity.`,
          `- Follow Image 2's exact 4-frame pose alignment. ${nb3State.lockHead ? 'Keep head & hair silhouette consistent across frames for GBC VRAM tile reuse.' : ''}`
        ].join('\n')
      : [
          `GAME BOY COLOR (GBC) TRUE-PIXEL SPRITE SHEET — STRICT 3-COLOR HARDWARE MODE`,
          `- Target cell: ${spec.cellW}x${spec.cellH} logical pixels, ${spec.frames}-frame ${nb3State.cycle} cycle (1x${spec.frames} horizontal strip).`,
          `- Background: PURE SOLID MAGENTA #FF00FF everywhere outside the character. Zero drop shadow, zero ground.`,
          `- STRICT PALETTE LOCK: Use ONLY these 3 exact flat colors shown in the top swatch bar: ${hexes}. ZERO gradients, ZERO anti-aliasing, ZERO extra colors.`,
          `- Outline: ${seed.outline === 'black1px' ? 'Crisp 1px solid dark outline' : 'Clean pixel edges'}. Shading: ${seed.shading === 'bayer2' ? '2x2 Bayer dither' : 'Flat 3-tone GBC blocks'}.`,
          `- Follow Image 2's exact 4-frame pose alignment and virtual pixel grid 1:1. ${nb3State.lockHead ? 'Keep head pixels rigidly locked across all 4 frames for GBC VRAM tile reuse.' : ''}`
        ].join('\n');

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(prompt).then(() =>
        toast(isRich ? '已复制「精致多色盘」NB3 顶配 Prompt' : '已复制「经典 3 色」NB3 Prompt')
      );
    } else {
      toast('Prompt 已生成');
    }
  }

  function renderNB3Views() {
    const spec = NB3_SPECS[nb3State.specId];
    const sheet = nb3State.customExtractedSheet || buildNB3Sheet();

    // Update VRAM tile metric + lock-head savings comparison
    const metricsEl = $('nb3MetricsBox');
    if (metricsEl) {
      const curTiles = countUnique8x8Tiles(sheet);
      let saveText = '';
      if (!nb3State.customExtractedSheet && nb3State.lockHead) {
        const unlockedSheet = (() => {
          const prev = nb3State.lockHead;
          nb3State.lockHead = false;
          const s = buildNB3Sheet();
          nb3State.lockHead = prev;
          nb3State.sheetCanvas = sheet;
          return s;
        })();
        const unlockedTiles = countUnique8x8Tiles(unlockedSheet);
        const saved = Math.max(0, unlockedTiles.unique - curTiles.unique);
        if (saved > 0) saveText = ` · 锁头省 ${saved} Tiles`;
      }
      metricsEl.textContent = `${sheet.width}×${sheet.height} (单帧 ${spec.cellW}×${spec.cellH}) · 唯一 8×8 Tiles: ${curTiles.unique}${saveText}`;
    }

    // 1. Render full sheet canvas
    const sheetDisp = $('nb3SheetCanvas');
    if (sheetDisp) {
      const zoom = spec.cellW >= 64 ? 2 : spec.cellW >= 48 ? 2 : spec.cellW >= 32 ? 3 : 4;
      sheetDisp.width = sheet.width * zoom;
      sheetDisp.height = sheet.height * zoom;
      const ctx = sheetDisp.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, sheetDisp.width, sheetDisp.height);
      ctx.drawImage(sheet, 0, 0, sheetDisp.width, sheetDisp.height);

      if (nb3State.showGrid) {
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.35)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= sheet.width; x += spec.cellW) {
          ctx.beginPath();
          ctx.moveTo(x * zoom + 0.5, 0);
          ctx.lineTo(x * zoom + 0.5, sheetDisp.height);
          ctx.stroke();
        }
        for (let y = 0; y <= sheet.height; y += spec.cellH) {
          ctx.beginPath();
          ctx.moveTo(0, y * zoom + 0.5);
          ctx.lineTo(sheetDisp.width, y * zoom + 0.5);
          ctx.stroke();
        }
      }
    }

    // 2. Render live animation preview canvas
    const animDisp = $('nb3AnimCanvas');
    if (animDisp) {
      const zoom = spec.cellW >= 64 ? 3 : spec.cellW >= 48 ? 3 : spec.cellW >= 32 ? 4 : 6;
      animDisp.width = spec.cellW * zoom;
      animDisp.height = spec.cellH * zoom;
      const ctx = animDisp.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, animDisp.width, animDisp.height);

      const dirIdx = nb3State.customExtractedSheet ? 0 : Math.min(nb3State.activeDirIdx, spec.dirs.length - 1);
      const fx = (nb3State.animFrame % spec.frames) * spec.cellW;
      const fy = dirIdx * spec.cellH;
      ctx.drawImage(sheet, fx, fy, spec.cellW, spec.cellH, 0, 0, animDisp.width, animDisp.height);

      if (nb3State.showGrid) {
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        for (let x = 8; x < spec.cellW; x += 8) {
          ctx.beginPath(); ctx.moveTo(x * zoom + 0.5, 0); ctx.lineTo(x * zoom + 0.5, animDisp.height); ctx.stroke();
        }
        for (let y = 8; y < spec.cellH; y += 8) {
          ctx.beginPath(); ctx.moveTo(0, y * zoom + 0.5); ctx.lineTo(animDisp.width, y * zoom + 0.5); ctx.stroke();
        }
      }
    }
  }

  // =========================================================================
  // ENGINE B: PLY2D 2D Sprite-Stacking 3D Engine (Voxel Slices -> 2D Sheet)
  // =========================================================================

  const plyState = {
    preset: 'car',
    size: 16,
    depth: 12,
    slices: [],         // Array<Uint8Array(size*size)>, z=0 bottom .. depth-1 top
    activeSlice: 4,
    paintVal: 2,        // 0=erase, 1=dark, 2=primary, 3=light, 4=accent
    angleDeg: 35,
    zStep: 1.0,
    autoSpin: true,
    autoOutline: true,
    heightShade: true,
    bakeDirs: 8,        // 4 | 8 | 16
    spinRaf: null,
    lastSpinTs: 0,
    slicePointerDown: false
  };

  function makeEmptySlices(size, depth) {
    const arr = [];
    for (let z = 0; z < depth; z++) arr.push(new Uint8Array(size * size));
    return arr;
  }

  function setVox(slices, size, x, y, z, v) {
    if (z < 0 || z >= slices.length || x < 0 || x >= size || y < 0 || y >= size) return;
    slices[z][y * size + x] = v;
  }

  function fillVoxBox(slices, size, x0, y0, z0, x1, y1, z1, v) {
    for (let z = z0; z <= z1; z++) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) setVox(slices, size, x, y, z, v);
      }
    }
  }

  function buildPlyPreset(name) {
    const sz = 16;
    const dp = 12;
    const sl = makeEmptySlices(sz, dp);

    if (name === 'car') {
      // Wheels (z=0..2)
      fillVoxBox(sl, sz, 3, 2, 0, 5, 4, 2, 1);
      fillVoxBox(sl, sz, 10, 2, 0, 12, 4, 2, 1);
      fillVoxBox(sl, sz, 3, 11, 0, 5, 13, 2, 1);
      fillVoxBox(sl, sz, 10, 11, 0, 12, 13, 2, 1);
      // Chassis (z=1..4)
      fillVoxBox(sl, sz, 4, 1, 1, 11, 14, 4, 2);
      // Headlights & Tail
      fillVoxBox(sl, sz, 5, 1, 2, 6, 1, 3, 3);
      fillVoxBox(sl, sz, 9, 1, 2, 10, 1, 3, 3);
      // Cabin / Windshield (z=5..8)
      fillVoxBox(sl, sz, 5, 5, 5, 10, 11, 7, 4);
      fillVoxBox(sl, sz, 5, 6, 8, 10, 10, 8, 3);
      // Roof spoiler
      fillVoxBox(sl, sz, 4, 13, 5, 11, 14, 6, 3);
    } else if (name === 'chest') {
      // Base box (z=0..5)
      fillVoxBox(sl, sz, 2, 4, 0, 13, 11, 5, 2);
      // Trim bands
      fillVoxBox(sl, sz, 2, 4, 0, 13, 11, 0, 1);
      fillVoxBox(sl, sz, 4, 4, 0, 4, 11, 8, 3);
      fillVoxBox(sl, sz, 11, 4, 0, 11, 11, 8, 3);
      // Arched lid (z=6..9)
      fillVoxBox(sl, sz, 2, 4, 6, 13, 11, 7, 2);
      fillVoxBox(sl, sz, 2, 5, 8, 13, 10, 8, 2);
      fillVoxBox(sl, sz, 2, 6, 9, 13, 9, 9, 3);
      // Lock clasp front
      fillVoxBox(sl, sz, 7, 3, 4, 8, 4, 6, 3);
    } else if (name === 'tower') {
      // Octagonal stone base (z=0..8)
      for (let z = 0; z <= 8; z++) {
        for (let y = 3; y <= 12; y++) {
          for (let x = 3; x <= 12; x++) {
            const dx = x - 7.5, dy = y - 7.5;
            if (dx * dx + dy * dy <= 22) setVox(sl, sz, x, y, z, z % 3 === 0 ? 1 : 2);
          }
        }
      }
      // Door
      fillVoxBox(sl, sz, 7, 2, 0, 8, 3, 3, 1);
      // Battlements (z=9..11)
      fillVoxBox(sl, sz, 2, 2, 9, 13, 13, 9, 3);
      fillVoxBox(sl, sz, 2, 2, 10, 4, 4, 11, 3);
      fillVoxBox(sl, sz, 11, 2, 10, 13, 4, 11, 3);
      fillVoxBox(sl, sz, 2, 11, 10, 4, 13, 11, 3);
      fillVoxBox(sl, sz, 11, 11, 10, 13, 13, 11, 3);
    } else if (name === 'ship') {
      // Swept Starfighter
      fillVoxBox(sl, sz, 6, 1, 2, 9, 13, 4, 2);
      fillVoxBox(sl, sz, 7, 0, 3, 8, 3, 3, 3);
      // Wings
      fillVoxBox(sl, sz, 1, 7, 2, 14, 11, 3, 2);
      fillVoxBox(sl, sz, 2, 6, 2, 13, 10, 2, 4);
      // Cockpit canopy
      fillVoxBox(sl, sz, 7, 4, 5, 8, 8, 6, 3);
      // Tail fin
      fillVoxBox(sl, sz, 7, 10, 5, 8, 13, 8, 3);
      // Twin thrusters
      fillVoxBox(sl, sz, 5, 13, 2, 6, 14, 3, 3);
      fillVoxBox(sl, sz, 9, 13, 2, 10, 14, 3, 3);
    } else {
      // Forest Cottage
      fillVoxBox(sl, sz, 3, 4, 0, 12, 11, 5, 3);
      fillVoxBox(sl, sz, 7, 3, 0, 8, 4, 3, 1); // door
      // Pitched Roof (z=6..11)
      for (let z = 6; z <= 11; z++) {
        const inset = z - 6;
        fillVoxBox(sl, sz, 2, 3 + inset, z, 13, 12 - inset, z, 2);
      }
      // Chimney
      fillVoxBox(sl, sz, 10, 6, 8, 11, 7, 11, 1);
    }

    plyState.size = sz;
    plyState.depth = dp;
    plyState.slices = sl;
    plyState.activeSlice = Math.min(plyState.activeSlice, dp - 1);
  }

  // Parse simple ASCII .ply voxel/point-cloud files into GBC slice stack!
  function parseAsciiPly(text) {
    const lines = text.split(/\r?\n/);
    let inHeader = true;
    let vertexCount = 0;
    const pts = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (inHeader) {
        if (line.startsWith('element vertex')) vertexCount = parseInt(line.split(/\s+/)[2], 10) || 0;
        if (line === 'end_header') inHeader = false;
        continue;
      }
      if (pts.length >= vertexCount && vertexCount > 0) break;
      const parts = line.split(/\s+/).map(Number);
      if (parts.length >= 3 && !Number.isNaN(parts[0])) {
        pts.push({ x: parts[0], y: parts[1], z: parts[2], r: parts[3], g: parts[4], b: parts[5] });
      }
    }
    if (!pts.length) return false;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    pts.forEach((p) => {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    });
    const sz = 16, dp = 12;
    const sl = makeEmptySlices(sz, dp);
    const rx = Math.max(1e-5, maxX - minX);
    const ry = Math.max(1e-5, maxY - minY);
    const rz = Math.max(1e-5, maxZ - minZ);
    pts.forEach((p) => {
      const ix = Math.min(sz - 1, Math.max(0, Math.round(((p.x - minX) / rx) * (sz - 3) + 1)));
      const iy = Math.min(sz - 1, Math.max(0, Math.round(((p.y - minY) / ry) * (sz - 3) + 1)));
      const iz = Math.min(dp - 1, Math.max(0, Math.round(((p.z - minZ) / rz) * (dp - 1))));
      let v = 2;
      if (typeof p.r === 'number' && !Number.isNaN(p.r)) {
        const lum = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
        v = lum < 85 ? 1 : lum > 175 ? 3 : 2;
      }
      setVox(sl, sz, ix, iy, iz, v);
    });
    plyState.size = sz;
    plyState.depth = dp;
    plyState.slices = sl;
    plyState.activeSlice = Math.min(plyState.activeSlice, dp - 1);
    return true;
  }

  // Render stacked 3D sprite at a given angle onto an exact 8px-aligned GBC canvas
  function renderPlyAngleCanvas(angleDeg, seed) {
    const sz = plyState.size;
    const dp = plyState.depth;
    const outW = 24;
    const outH = 24;
    const grid = new Uint8Array(outW * outH);
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const cx = (sz - 1) / 2;
    const cy = (sz - 1) / 2;
    const ocx = (outW - 1) / 2;
    const baseY = outH - 6;

    // Nearest-neighbor inverse rotation per slice from bottom (z=0) to top (z=dp-1)
    for (let z = 0; z < dp; z++) {
      const slice = plyState.slices[z];
      const yOff = Math.round(z * plyState.zStep);
      for (let oy = 0; oy < outH; oy++) {
        const dy = oy - (baseY - yOff);
        for (let ox = 0; ox < outW; ox++) {
          const dx = ox - ocx;
          // Squash Y slightly (0.72) for classic 3/4 top-down 2.5D projection
          const sy = dy / 0.72;
          const sx = dx;
          const rx = Math.round(sx * cosA + sy * sinA + cx);
          const ry = Math.round(-sx * sinA + sy * cosA + cy);
          if (rx < 0 || rx >= sz || ry < 0 || ry >= sz) continue;
          let v = slice[ry * sz + rx];
          if (v === 0) continue;
          // Height shading mapped strictly within GBC 3-color palette
          if (plyState.heightShade && v === 2) {
            if (z >= dp - 2) v = 3;
            else if (z === 0) v = 1;
          }
          grid[oy * outW + ox] = v;
        }
      }
    }

    // Crisp 1px GBC outline around stacked silhouette
    if (plyState.autoOutline && seed.outline !== 'none') {
      const copy = new Uint8Array(grid);
      for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
          if (copy[y * outW + x] !== 0) continue;
          const adj =
            (y > 0 && copy[(y - 1) * outW + x] > 0) ||
            (y < outH - 1 && copy[(y + 1) * outW + x] > 0) ||
            (x > 0 && copy[y * outW + (x - 1)] > 0) ||
            (x < outW - 1 && copy[y * outW + (x + 1)] > 0);
          if (adj) grid[y * outW + x] = 1;
        }
      }
    }

    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(outW, outH);
    const p = seed.primaryPalette;
    const a = seed.accentPalette;
    const outlineRgb = seed.outline === 'black1px' ? [16, 16, 24] : p[0];

    for (let i = 0; i < outW * outH; i++) {
      const v = grid[i];
      if (v === 0) continue;
      let rgb = p[1];
      if (v === 1) rgb = outlineRgb;
      else if (v === 2) rgb = p[1];
      else if (v === 3) rgb = p[2];
      else if (v === 4) rgb = a[1];
      id.data[i * 4] = rgb[0];
      id.data[i * 4 + 1] = rgb[1];
      id.data[i * 4 + 2] = rgb[2];
      id.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    return c;
  }

  function bakePlyTurntableSheet() {
    const seed = S.getSeed();
    const dirs = plyState.bakeDirs;
    const cols = dirs <= 4 ? 4 : dirs <= 8 ? 4 : 4;
    const rows = Math.ceil(dirs / cols);
    const cell = 24;
    const c = document.createElement('canvas');
    c.width = cols * cell;
    c.height = rows * cell;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    for (let i = 0; i < dirs; i++) {
      const ang = (i * 360) / dirs;
      const frame = renderPlyAngleCanvas(ang, seed);
      const col = i % cols;
      const row = Math.floor(i / cols);
      ctx.drawImage(frame, col * cell, row * cell);
    }
    return c;
  }

  function renderPlyViews() {
    const seed = S.getSeed();

    // 1. Live 3D stacked preview
    const prevC = $('ply3dCanvas');
    if (prevC) {
      const frame = renderPlyAngleCanvas(plyState.angleDeg, seed);
      const zoom = 8;
      prevC.width = frame.width * zoom;
      prevC.height = frame.height * zoom;
      const ctx = prevC.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, prevC.width, prevC.height);
      ctx.drawImage(frame, 0, 0, prevC.width, prevC.height);
    }

    // 2. Interactive Z-Slice Editor canvas
    const sliceC = $('plySliceCanvas');
    if (sliceC) {
      const sz = plyState.size;
      const zoom = 12;
      sliceC.width = sz * zoom;
      sliceC.height = sz * zoom;
      const ctx = sliceC.getContext('2d');
      ctx.clearRect(0, 0, sliceC.width, sliceC.height);

      // Onion-skin of slice below (z - 1)
      if (plyState.activeSlice > 0) {
        const below = plyState.slices[plyState.activeSlice - 1];
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        for (let y = 0; y < sz; y++) {
          for (let x = 0; x < sz; x++) {
            if (below[y * sz + x] > 0) ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
          }
        }
      }

      const cur = plyState.slices[plyState.activeSlice];
      const p = seed.primaryPalette;
      const a = seed.accentPalette;
      for (let y = 0; y < sz; y++) {
        for (let x = 0; x < sz; x++) {
          const v = cur[y * sz + x];
          if (v === 0) continue;
          const rgb = v === 1 ? p[0] : v === 2 ? p[1] : v === 3 ? p[2] : a[1];
          ctx.fillStyle = S.rgbToHex(rgb);
          ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
        }
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= sz; i++) {
        ctx.beginPath(); ctx.moveTo(i * zoom + 0.5, 0); ctx.lineTo(i * zoom + 0.5, sliceC.height); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * zoom + 0.5); ctx.lineTo(sliceC.width, i * zoom + 0.5); ctx.stroke();
      }
    }

    // 3. Baked sheet preview
    const bakeC = $('plyBakePreview');
    if (bakeC) {
      const sheet = bakePlyTurntableSheet();
      const zoom = 2;
      bakeC.width = sheet.width * zoom;
      bakeC.height = sheet.height * zoom;
      const ctx = bakeC.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, bakeC.width, bakeC.height);
      ctx.drawImage(sheet, 0, 0, bakeC.width, bakeC.height);

      const m = countUnique8x8Tiles(sheet);
      const lbl = $('plyMetricsBox');
      if (lbl) lbl.textContent = `烘焙精灵表 ${sheet.width}×${sheet.height} · 唯一 8×8 Tiles: ${m.unique}`;
    }
  }

  // =========================================================================
  // Stage 2 Engine Registry & Controller
  // =========================================================================

  let activeEngine = 'nb3-char';

  function switchEngine(engId) {
    activeEngine = engId;
    document.querySelectorAll('.engine-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.engine === engId);
    });
    document.querySelectorAll('.engine-pane').forEach((p) => {
      p.style.display = p.dataset.engine === engId ? 'grid' : 'none';
    });
    if (engId === 'nb3-char') renderNB3Views();
    else if (engId === 'ply2d-stack') renderPlyViews();
  }

  function startLoops() {
    // NB3 animation timer
    clearInterval(nb3State.animTimer);
    nb3State.animTimer = setInterval(() => {
      if (activeEngine === 'nb3-char' && nb3State.playing && $('stageStudio').classList.contains('active')) {
        nb3State.animFrame = (nb3State.animFrame + 1) % 4;
        renderNB3Views();
      }
    }, Math.round(1000 / nb3State.fps));

    // PLY2D spin loop
    function spinTick(ts) {
      if (activeEngine === 'ply2d-stack' && plyState.autoSpin && $('stageStudio').classList.contains('active')) {
        if (ts - plyState.lastSpinTs > 50) {
          plyState.lastSpinTs = ts;
          plyState.angleDeg = (plyState.angleDeg + 4) % 360;
          const sl = $('plyAngle');
          const vl = $('valPlyAngle');
          if (sl) sl.value = Math.round(plyState.angleDeg);
          if (vl) vl.textContent = `${Math.round(plyState.angleDeg)}°`;
          const prevC = $('ply3dCanvas');
          if (prevC) {
            const frame = renderPlyAngleCanvas(plyState.angleDeg, S.getSeed());
            const ctx = prevC.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, prevC.width, prevC.height);
            ctx.drawImage(frame, 0, 0, prevC.width, prevC.height);
          }
        }
      }
      plyState.spinRaf = requestAnimationFrame(spinTick);
    }
    if (!plyState.spinRaf) plyState.spinRaf = requestAnimationFrame(spinTick);
  }

  function init() {
    // Engine selector buttons
    document.querySelectorAll('.engine-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) {
          toast('该风格引擎为预留扩展接口，后续可直接通过 registerEngine() 接入');
          return;
        }
        switchEngine(btn.dataset.engine);
      });
    });

    // ---- Wire NB3 Engine Controls ----
    const bindNB3 = (id, key, isCheck = false) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', (e) => {
        nb3State[key] = isCheck ? e.target.checked : e.target.value;
        nb3State.customExtractedSheet = null;
        renderNB3Views();
      });
    };
    bindNB3('nb3Spec', 'specId');
    bindNB3('nb3CraftTier', 'craftTier');
    bindNB3('nb3Cycle', 'cycle');
    bindNB3('nb3Headgear', 'headgear');
    bindNB3('nb3Outfit', 'outfit');
    bindNB3('nb3Weapon', 'weapon');
    bindNB3('nb3LockHead', 'lockHead', true);
    bindNB3('nb3DualPal', 'dualPalette', true);
    bindNB3('nb3ShowMannequin', 'showMannequin', true);
    bindNB3('nb3ShowGrid', 'showGrid', true);

    const nb3DirSel = $('nb3DirBtns');
    if (nb3DirSel) {
      nb3DirSel.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => {
          nb3State.activeDirIdx = parseInt(b.dataset.diridx, 10) || 0;
          nb3DirSel.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
          renderNB3Views();
        });
      });
    }

    const nb3Fps = $('nb3Fps');
    if (nb3Fps) {
      nb3Fps.addEventListener('input', (e) => {
        nb3State.fps = parseInt(e.target.value, 10) || 6;
        $('valNb3Fps').textContent = `${nb3State.fps} FPS`;
        startLoops();
      });
    }

    const btnExportRef = $('btnNb3ExportRef');
    if (btnExportRef) btnExportRef.addEventListener('click', exportNB3RefCard);

    const btnCopyPrompt = $('btnNb3CopyPrompt');
    if (btnCopyPrompt) btnCopyPrompt.addEventListener('click', copyNB3Prompt);

    const btnImportRaw = $('btnNb3ImportRaw');
    const fileRaw = $('fileNb3RawInput');
    if (btnImportRaw && fileRaw) {
      btnImportRaw.addEventListener('click', () => fileRaw.click());
      fileRaw.addEventListener('change', (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const spec = NB3_SPECS[nb3State.specId];
            nb3State.customExtractedSheet = extractRawNB3Image(img, spec);
            renderNB3Views();
            toast(`已无损提取 NB3 网格精灵条 (${nb3State.customExtractedSheet.width}×${nb3State.customExtractedSheet.height})`);
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(f);
        e.target.value = '';
      });
    }

    const btnNb3ToEditor = $('btnNb3ToEditor');
    if (btnNb3ToEditor) {
      btnNb3ToEditor.addEventListener('click', () => {
        const spec = NB3_SPECS[nb3State.specId];
        const sheet = nb3State.customExtractedSheet || nb3State.sheetCanvas || buildNB3Sheet();
        const seed = S.getSeed();
        const isRichImport = nb3State.craftTier === 'rich_multipal' && !!nb3State.customExtractedSheet;
        window.GBCEditorBridge.importCanvasIntoEditor(sheet, {
          assetName: `nb3_${nb3State.specId}_${nb3State.cycle}`,
          mode: spec.gbcMode,
          canvasPreset: 'native',
          sheetMode: true,
          frameW: spec.cellW,
          frameH: spec.cellH,
          palettes: isRichImport ? null : S.buildGbc8Palettes(seed),
          lockPaletteCount: isRichImport ? 0 : (nb3State.dualPalette ? 2 : 1)
        });
      });
    }

    const btnNb3ExpPng = $('btnNb3ExportPng');
    if (btnNb3ExpPng) {
      btnNb3ExpPng.addEventListener('click', () => {
        const sheet = nb3State.customExtractedSheet || nb3State.sheetCanvas || buildNB3Sheet();
        sheet.toBlob((blob) => {
          triggerDownload(blob, `gbc_nb3_${nb3State.specId}_${nb3State.cycle}.png`);
          toast('已导出 1× GBC 精灵表 PNG');
        });
      });
    }

    // ---- Wire PLY2D Engine Controls ----
    buildPlyPreset('car');

    const plyPresetSel = $('plyPreset');
    if (plyPresetSel) {
      plyPresetSel.addEventListener('change', (e) => {
        plyState.preset = e.target.value;
        buildPlyPreset(plyState.preset);
        renderPlyViews();
      });
    }

    const plyAngle = $('plyAngle');
    if (plyAngle) {
      plyAngle.addEventListener('input', (e) => {
        plyState.autoSpin = false;
        const chk = $('plyAutoSpin');
        if (chk) chk.checked = false;
        plyState.angleDeg = parseInt(e.target.value, 10) || 0;
        $('valPlyAngle').textContent = `${plyState.angleDeg}°`;
        renderPlyViews();
      });
    }

    const plyZStep = $('plyZStep');
    if (plyZStep) {
      plyZStep.addEventListener('input', (e) => {
        plyState.zStep = parseFloat(e.target.value) || 1.0;
        $('valPlyZStep').textContent = `${plyState.zStep.toFixed(1)}px`;
        renderPlyViews();
      });
    }

    const plySliceIdx = $('plySliceIdx');
    if (plySliceIdx) {
      plySliceIdx.addEventListener('input', (e) => {
        plyState.activeSlice = parseInt(e.target.value, 10) || 0;
        $('valPlySliceIdx').textContent = `Z=${plyState.activeSlice}`;
        renderPlyViews();
      });
    }

    const bindPlyChk = (id, key) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', (e) => {
        plyState[key] = e.target.checked;
        renderPlyViews();
      });
    };
    bindPlyChk('plyAutoSpin', 'autoSpin');
    bindPlyChk('plyAutoOutline', 'autoOutline');
    bindPlyChk('plyHeightShade', 'heightShade');

    const plyBakeDirs = $('plyBakeDirs');
    if (plyBakeDirs) {
      plyBakeDirs.addEventListener('change', (e) => {
        plyState.bakeDirs = parseInt(e.target.value, 10) || 8;
        renderPlyViews();
      });
    }

    document.querySelectorAll('#plyPaintSwatches button').forEach((btn) => {
      btn.addEventListener('click', () => {
        plyState.paintVal = parseInt(btn.dataset.val, 10);
        document.querySelectorAll('#plyPaintSwatches button').forEach((x) => x.classList.toggle('active', x === btn));
      });
    });

    // Interactive Z-slice painting
    const sliceC = $('plySliceCanvas');
    if (sliceC) {
      const paintSliceAt = (e) => {
        const rect = sliceC.getBoundingClientRect();
        const x = Math.floor(((e.clientX - rect.left) / rect.width) * plyState.size);
        const y = Math.floor(((e.clientY - rect.top) / rect.height) * plyState.size);
        if (x < 0 || x >= plyState.size || y < 0 || y >= plyState.size) return;
        const val = e.buttons === 2 ? 0 : plyState.paintVal;
        plyState.slices[plyState.activeSlice][y * plyState.size + x] = val;
        renderPlyViews();
      };
      sliceC.addEventListener('contextmenu', (e) => e.preventDefault());
      sliceC.addEventListener('pointerdown', (e) => {
        plyState.slicePointerDown = true;
        paintSliceAt(e);
      });
      sliceC.addEventListener('pointermove', (e) => {
        if (plyState.slicePointerDown) paintSliceAt(e);
      });
      window.addEventListener('pointerup', () => {
        plyState.slicePointerDown = false;
      });
    }

    const btnImportPly = $('btnPlyImportFile');
    const filePly = $('filePlyInput');
    if (btnImportPly && filePly) {
      btnImportPly.addEventListener('click', () => filePly.click());
      filePly.addEventListener('change', (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          if (parseAsciiPly(reader.result)) {
            renderPlyViews();
            toast(`已导入 .ply 模型并切片为 ${plyState.depth} 层 GBC 堆叠栈`);
          } else {
            toast('未能解析该 .ply 文件（当前支持标准 ASCII PLY）');
          }
        };
        reader.readAsText(f);
        e.target.value = '';
      });
    }

    const btnPlyToEditor = $('btnPlyToEditor');
    if (btnPlyToEditor) {
      btnPlyToEditor.addEventListener('click', () => {
        const sheet = bakePlyTurntableSheet();
        const seed = S.getSeed();
        window.GBCEditorBridge.importCanvasIntoEditor(sheet, {
          assetName: `ply2d_${plyState.preset}_${plyState.bakeDirs}dir`,
          mode: 'obj8x8',
          canvasPreset: 'native',
          sheetMode: true,
          frameW: 24,
          frameH: 24,
          palettes: S.buildGbc8Palettes(seed),
          lockPaletteCount: 2
        });
      });
    }

    const btnPlyExportStack = $('btnPlyExportStack');
    if (btnPlyExportStack) {
      btnPlyExportStack.addEventListener('click', () => {
        const sheet = bakePlyTurntableSheet();
        sheet.toBlob((blob) => {
          triggerDownload(blob, `gbc_ply2d_${plyState.preset}_${plyState.bakeDirs}dir.png`);
          toast('已导出 PLY2D 烘焙多向精灵表 PNG');
        });
      });
    }

    // Re-render whenever global Style Seed changes
    S.subscribe(() => {
      renderNB3Views();
      renderPlyViews();
    });

    switchEngine('nb3-char');
    startLoops();
  }

  window.GBCStudioEngines = {
    init,
    switchEngine,
    renderNB3Views,
    renderPlyViews
  };
})();
