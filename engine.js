// GBC Art Studio — Core Hardware-Faithful Optimization & Export Engine
// Zero external dependencies. Runs 100% locally in the browser.

(function (global) {
  'use strict';

  // ---- Color Space & GBC RGB555 Utilities ----

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function to5Bit(c) {
    return clamp(Math.round(c / 8), 0, 31);
  }

  function from5Bit(c5) {
    return clamp(c5, 0, 31) * 8;
  }

  function snap555(r, g, b) {
    return [to5Bit(r) * 8, to5Bit(g) * 8, to5Bit(b) * 8];
  }

  function rgbToHex(rgb) {
    return (
      '#' +
      rgb[0].toString(16).padStart(2, '0') +
      rgb[1].toString(16).padStart(2, '0') +
      rgb[2].toString(16).padStart(2, '0')
    ).toUpperCase();
  }

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return [0, 0, 0];
    return snap555(
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16)
    );
  }

  function rgbToGbcWord(rgb) {
    const r5 = to5Bit(rgb[0]);
    const g5 = to5Bit(rgb[1]);
    const b5 = to5Bit(rgb[2]);
    return r5 | (g5 << 5) | (b5 << 10);
  }

  // Authentic GBC LCD color simulation (Gambatte / SameBoy style)
  function gbcLcdSimulate(r, g, b) {
    const nr = (26 * r + 4 * g + 2 * b) / 32;
    const ng = (24 * g + 8 * b) / 32;
    const nb = (6 * r + 4 * g + 22 * b) / 32;
    // Slight LCD gamma curve
    const gamma = (v) => Math.round(Math.pow(clamp(v / 255, 0, 1), 0.92) * 255);
    return [gamma(nr), gamma(ng), gamma(nb)];
  }

  // sRGB -> OKLab
  const LIN_LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    LIN_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function rgbToOklab(r, g, b) {
    const lr = LIN_LUT[clamp(r | 0, 0, 255)];
    const lg = LIN_LUT[clamp(g | 0, 0, 255)];
    const lb = LIN_LUT[clamp(b | 0, 0, 255)];
    const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
    const l_ = l > 0 ? Math.cbrt(l) : 0;
    const m_ = m > 0 ? Math.cbrt(m) : 0;
    const s_ = s > 0 ? Math.cbrt(s) : 0;
    return [
      0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
      1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
      0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    ];
  }

  function oklabDist2(a, b, lumW = 1.25) {
    const dL = a[0] - b[0];
    const da = a[1] - b[1];
    const db = a[2] - b[2];
    return lumW * dL * dL + da * da + db * db;
  }

  // ---- Mode Specs ----

  const MODES = {
    obj8x16: {
      id: 'obj8x16',
      label: '8×16 OBJ',
      tw: 8,
      th: 16,
      colsPerPal: 3,
      transparent: true,
      maxPalettes: 8,
      maxOam: 40,
      maxPerScanline: 10
    },
    obj8x8: {
      id: 'obj8x8',
      label: '8×8 OBJ',
      tw: 8,
      th: 8,
      colsPerPal: 3,
      transparent: true,
      maxPalettes: 8,
      maxOam: 40,
      maxPerScanline: 10
    },
    bg8x8: {
      id: 'bg8x8',
      label: '8×8 BG',
      tw: 8,
      th: 8,
      colsPerPal: 4,
      transparent: false,
      hybrid: false,
      maxPalettes: 8,
      maxOam: 0,
      maxPerScanline: 0
    },
    hybrid8x8: {
      id: 'hybrid8x8',
      label: '8×8 混排',
      tw: 8,
      th: 8,
      colsPerPal: 4,
      transparent: true,
      hybrid: true,
      maxPalettes: 8,
      maxOam: 40,
      maxPerScanline: 10
    }
  };

  // ---- GIMP .gpl Palette Parser & Serializer ----

  function parseGpl(text, colsPerPal = 3) {
    const lines = text.split(/\r?\n/);
    const colors = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith('GIMP') || line.startsWith('Name:') || line.startsWith('Columns:')) {
        continue;
      }
      const m = line.match(/^(\d+)\s+(\d+)\s+(\d+)/);
      if (m) {
        colors.push(snap555(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)));
      }
    }
    const palettes = [];
    // Detect if source GPL has 3 cols/pal or 4 cols/pal
    const colMatch = text.match(/Columns:\s*(\d+)/i);
    const srcCols = colMatch ? parseInt(colMatch[1], 10) : (colors.length === 24 ? 3 : 4);
    for (let p = 0; p < 8; p++) {
      const pal = [];
      for (let c = 0; c < colsPerPal; c++) {
        const idx = p * srcCols + c;
        if (idx < colors.length && c < srcCols) {
          pal.push([...colors[idx]]);
        } else if (pal.length > 0) {
          // Fill extra slot (e.g. loading 3-col GPL into 4-col BG mode)
          pal.push([248, 248, 232]);
        } else {
          pal.push([16, 24, 48]);
        }
      }
      palettes.push(pal);
    }
    return palettes;
  }

  function serializeGpl(palettes, name, colsPerPal) {
    const out = [
      'GIMP Palette',
      `Name: ${name || 'GBC Art Studio'}`,
      `Columns: ${colsPerPal}`,
      colsPerPal === 3 ? '# Index 0 is transparent and omitted.' : '# 4 opaque colors per BG palette.'
    ];
    for (let p = 0; p < palettes.length; p++) {
      for (let c = 0; c < colsPerPal; c++) {
        const [r, g, b] = palettes[p][c] || [0, 0, 0];
        const rStr = String(r).padStart(3, ' ');
        const gStr = String(g).padStart(3, ' ');
        const bStr = String(b).padStart(3, ' ');
        out.push(`${rStr} ${gStr} ${bStr}  P${p}-${c + (colsPerPal === 3 ? 1 : 0)}`);
      }
    }
    return out.join('\n') + '\n';
  }

  // ---- Auto Saliency & Feature Detection ----

  function analyzeSourceImage(imageData) {
    const { width: w, height: h, data } = imageData;
    const labs = new Array(w * h);
    const opaque = new Uint8Array(w * h);
    const colorMap = new Map();

    for (let i = 0; i < w * h; i++) {
      const a = data[i * 4 + 3];
      if (a > 128) {
        opaque[i] = 1;
        const r = data[i * 4];
        const g = data[i * 4 + 1];
        const b = data[i * 4 + 2];
        labs[i] = rgbToOklab(r, g, b);
        const s = snap555(r, g, b);
        const key = (s[0] << 16) | (s[1] << 8) | s[2];
        colorMap.set(key, (colorMap.get(key) || 0) + 1);
      } else {
        opaque[i] = 0;
        labs[i] = null;
      }
    }

    // Detect most frequent dark color (candidate shared outline)
    let sharedDark = [16, 24, 48];
    let bestDarkScore = -1;
    for (const [key, count] of colorMap.entries()) {
      const r = (key >> 16) & 255;
      const g = (key >> 8) & 255;
      const b = key & 255;
      const lab = rgbToOklab(r, g, b);
      if (lab[0] < 0.30) {
        const score = count * (0.35 - lab[0]);
        if (score > bestDarkScore) {
          bestDarkScore = score;
          sharedDark = [r, g, b];
        }
      }
    }

    // Compute per-pixel automatic saliency weight
    const autoWeights = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!opaque[idx]) continue;
        const lb = labs[idx];
        let maxD = 0;
        let darkNeighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
            const nIdx = ny * w + nx;
            if (!opaque[nIdx]) continue;
            const nlb = labs[nIdx];
            const d = Math.sqrt(oklabDist2(lb, nlb));
            if (d > maxD) maxD = d;
            if (nlb[0] < 0.30) darkNeighbors++;
          }
        }
        const s = snap555(data[idx * 4], data[idx * 4 + 1], data[idx * 4 + 2]);
        const key = (s[0] << 16) | (s[1] << 8) | s[2];
        const count = colorMap.get(key) || 1;
        const rarity = 1.0 / (1.0 + count / 110.0);
        let wt = 1.0 + 1.6 * maxD + 0.85 * rarity;
        // High-contrast bright pixels adjacent to dark (eyes, teeth, crisp speculars)
        if (lb[0] > 0.82 && maxD > 0.38 && darkNeighbors >= 1) {
          wt *= 2.4;
        }
        // Distinct saturated mid-accents (e.g. red tongue inside dark mouth)
        const chroma = Math.hypot(lb[1], lb[2]);
        if (chroma > 0.14 && darkNeighbors >= 2 && rarity > 0.45) {
          wt *= 1.5;
        }
        autoWeights[idx] = wt;
      }
    }

    // Candidate RGB555 pool: all snapped source colors + perceptual mid-bridges for top colors
    const sortedColors = Array.from(colorMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255]);

    const candSet = new Set();
    const candidates = [];
    const addCand = (rgb) => {
      const s = snap555(rgb[0], rgb[1], rgb[2]);
      const k = (s[0] << 16) | (s[1] << 8) | s[2];
      if (!candSet.has(k)) {
        candSet.add(k);
        candidates.push(s);
      }
    };
    for (const c of sortedColors) addCand(c);
    // Add subtle midpoint blends among top 14 colors for smart compromise tones
    const topN = Math.min(sortedColors.length, 14);
    for (let i = 0; i < topN; i++) {
      for (let j = i + 1; j < topN; j++) {
        addCand([
          (sortedColors[i][0] + sortedColors[j][0]) * 0.5,
          (sortedColors[i][1] + sortedColors[j][1]) * 0.5,
          (sortedColors[i][2] + sortedColors[j][2]) * 0.5
        ]);
      }
    }
    // Cap candidate pool to keep JS optimization ultra-snappy
    const maxCand = 64;
    if (candidates.length > maxCand) candidates.length = maxCand;
    const candidateLabs = candidates.map((c) => rgbToOklab(c[0], c[1], c[2]));

    return {
      w,
      h,
      data,
      labs,
      opaque,
      autoWeights,
      sharedDark,
      colorMap,
      candidates,
      candidateLabs
    };
  }

  // ---- Auto Grid Offset Finder ----

  function findBestOffset(src, modeId) {
    const mode = MODES[modeId];
    const { w, h, data, opaque, autoWeights } = src;
    let best = null;

    for (let oy = 0; oy < mode.th; oy++) {
      for (let ox = 0; ox < mode.tw; ox++) {
        const cols = Math.ceil((w + ox) / mode.tw);
        const rows = Math.ceil((h + oy) / mode.th);
        let conflictScore = 0;
        let nonEmptyTiles = 0;
        for (let tr = 0; tr < rows; tr++) {
          for (let tc = 0; tc < cols; tc++) {
            const tileCols = new Map();
            let hasPx = false;
            for (let dy = 0; dy < mode.th; dy++) {
              const y = tr * mode.th + dy - oy;
              if (y < 0 || y >= h) continue;
              for (let dx = 0; dx < mode.tw; dx++) {
                const x = tc * mode.tw + dx - ox;
                if (x < 0 || x >= w) continue;
                const idx = y * w + x;
                if (!opaque[idx]) continue;
                hasPx = true;
                const s = snap555(data[idx * 4], data[idx * 4 + 1], data[idx * 4 + 2]);
                const k = (s[0] << 16) | (s[1] << 8) | s[2];
                tileCols.set(k, (tileCols.get(k) || 0) + autoWeights[idx]);
              }
            }
            if (!hasPx) continue;
            nonEmptyTiles++;
            if (tileCols.size > mode.colsPerPal) {
              // Sum weights of colors beyond the top colsPerPal
              const wts = Array.from(tileCols.values()).sort((a, b) => b - a);
              for (let i = mode.colsPerPal; i < wts.length; i++) {
                conflictScore += wts[i];
              }
            }
          }
        }
        // Slight preference for fewer total tiles (so we don't accidentally add an extra scanline column)
        const totalScore = conflictScore + nonEmptyTiles * 1.5;
        if (!best || totalScore < best.score) {
          best = { ox, oy, cols, rows, nonEmptyTiles, score: totalScore };
        }
      }
    }
    return best;
  }

  // ---- Main GBC Joint Palette & Tile Optimizer ----

  function optimizeGBC(src, options) {
    const mode = MODES[options.mode || 'obj8x16'];
    const ox = options.offsetX || 0;
    const oy = options.offsetY || 0;
    const nPal = options.numPalettes || 8;
    const colsPerPal = mode.colsPerPal;
    const focusMask = options.focusMask || null; // Float32Array(w*h), values 0..8
    const featureBoost = options.featureBoost !== undefined ? options.featureBoost : 1.0;
    const seamWeight = options.seamWeight !== undefined ? options.seamWeight : 0.7;
    const useSharedDark = options.useSharedDark !== false;
    const sharedDark = options.sharedDark || src.sharedDark;
    const lockedPalettes = options.lockedPalettes || new Array(8).fill(false);
    const existingPalettes = options.palettes || null;
    const lockedTiles = options.lockedTiles || {}; // "tc,tr" -> palIdx

    const { w, h, data, labs, opaque, autoWeights, candidates, candidateLabs } = src;
    const cols = Math.ceil((w + ox) / mode.tw);
    const rows = Math.ceil((h + oy) / mode.th);

    // Effective pixel weight
    const pxWeight = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!opaque[i]) continue;
      const base = 1.0 + (autoWeights[i] - 1.0) * featureBoost;
      const user = focusMask ? focusMask[i] : 0;
      pxWeight[i] = base * (1.0 + user * 1.5);
    }

    // Build tile structures
    const tiles = [];
    for (let tr = 0; tr < rows; tr++) {
      for (let tc = 0; tc < cols; tc++) {
        const pixels = [];
        let hasTransparent = false;
        for (let dy = 0; dy < mode.th; dy++) {
          const y = tr * mode.th + dy - oy;
          for (let dx = 0; dx < mode.tw; dx++) {
            const x = tc * mode.tw + dx - ox;
            if (x < 0 || x >= w || y < 0 || y >= h) {
              hasTransparent = true;
              continue;
            }
            const idx = y * w + x;
            if (!opaque[idx]) {
              hasTransparent = true;
              continue;
            }
            pixels.push({
              x,
              y,
              idx,
              lab: labs[idx],
              wt: pxWeight[idx],
              rgb: snap555(data[idx * 4], data[idx * 4 + 1], data[idx * 4 + 2])
            });
          }
        }
        // In hybrid8x8: fully opaque tiles -> BG/Window (4 colors, 0 OAM); partially transparent tiles -> OBJ (3 colors + trans)
        const isObjTile = mode.hybrid ? (pixels.length > 0 && hasTransparent) : mode.transparent;
        tiles.push({
          ti: tr * cols + tc,
          tc,
          tr,
          key: `${tc},${tr}`,
          pixels,
          isObjTile
        });
      }
    }

    const nonEmptyTiles = tiles.filter((t) => t.pixels.length > 0);
    const darkLab = rgbToOklab(sharedDark[0], sharedDark[1], sharedDark[2]);

    function tileErrorForPalLab(tPixels, palLab, isObjHybrid) {
      const limit = isObjHybrid ? Math.min(3, palLab.length) : palLab.length;
      let err = 0;
      for (let i = 0; i < tPixels.length; i++) {
        const p = tPixels[i];
        let best = 1e18;
        for (let k = 0; k < limit; k++) {
          const d = oklabDist2(p.lab, palLab[k]);
          if (d < best) best = d;
        }
        err += p.wt * best;
      }
      return err;
    }

    // Initialize palettes
    const palettes = new Array(8);
    const palLabs = new Array(8);

    // Keep locked palettes first
    const seededLabs = [];
    for (let p = 0; p < 8; p++) {
      if (lockedPalettes[p] && existingPalettes && existingPalettes[p]) {
        palettes[p] = existingPalettes[p].slice(0, colsPerPal).map((c) => [...c]);
        while (palettes[p].length < colsPerPal) palettes[p].push([...sharedDark]);
        palLabs[p] = palettes[p].map((c) => rgbToOklab(c[0], c[1], c[2]));
        seededLabs.push(palLabs[p]);
      }
    }

    // Greedily seed unlocked palettes using farthest-error tile (k-means++ style)
    for (let p = 0; p < 8; p++) {
      if (palettes[p]) continue;
      if (p >= nPal) {
        palettes[p] = Array.from({ length: colsPerPal }, () => [...sharedDark]);
        palLabs[p] = palettes[p].map((c) => rgbToOklab(c[0], c[1], c[2]));
        continue;
      }
      let targetTile = nonEmptyTiles[0];
      if (seededLabs.length > 0 && nonEmptyTiles.length > 0) {
        let worstErr = -1;
        for (const t of nonEmptyTiles) {
          let bestE = 1e18;
          for (const sl of seededLabs) {
            const e = tileErrorForPalLab(t.pixels, sl);
            if (e < bestE) bestE = e;
          }
          if (bestE > worstErr) {
            worstErr = bestE;
            targetTile = t;
          }
        }
      }

      // Build greedy best palette for targetTile
      const pal = [];
      const plab = [];
      if (useSharedDark) {
        pal.push([...sharedDark]);
        plab.push(darkLab);
      }
      // Unique colors in targetTile
      const tCandMap = new Map();
      if (targetTile) {
        for (const px of targetTile.pixels) {
          const k = (px.rgb[0] << 16) | (px.rgb[1] << 8) | px.rgb[2];
          if (!tCandMap.has(k)) tCandMap.set(k, px.rgb);
        }
      }
      const localCands = tCandMap.size >= colsPerPal ? Array.from(tCandMap.values()) : candidates.slice(0, 24);
      const localLabs = localCands.map((c) => rgbToOklab(c[0], c[1], c[2]));

      while (pal.length < colsPerPal) {
        let bestC = localCands[0] || sharedDark;
        let bestL = localLabs[0] || darkLab;
        let bestE = 1e18;
        for (let ci = 0; ci < localCands.length; ci++) {
          const testLabs = plab.concat([localLabs[ci]]);
          const e = targetTile ? tileErrorForPalLab(targetTile.pixels, testLabs) : 0;
          if (e < bestE) {
            bestE = e;
            bestC = localCands[ci];
            bestL = localLabs[ci];
          }
        }
        pal.push([...bestC]);
        plab.push(bestL);
      }
      palettes[p] = pal;
      palLabs[p] = plab;
      seededLabs.push(plab);
    }

    // Tile assignment array
    const tileAssign = new Int8Array(tiles.length);

    function assignTiles(includeSeams) {
      for (let ti = 0; ti < tiles.length; ti++) {
        const t = tiles[ti];
        if (!t.pixels.length) {
          tileAssign[ti] = 0;
          continue;
        }
        if (lockedTiles[t.key] !== undefined) {
          tileAssign[ti] = lockedTiles[t.key];
          continue;
        }
        let bestP = 0;
        let bestCost = 1e18;
        for (let pi = 0; pi < nPal; pi++) {
          let cost = tileErrorForPalLab(t.pixels, palLabs[pi], mode.hybrid && t.isObjTile);
          if (includeSeams && seamWeight > 0) {
            cost += seamWeight * computeTileSeamCost(t, pi, tileAssign, tiles, cols, rows, mode, ox, oy, src, palLabs);
          }
          if (cost < bestCost) {
            bestCost = cost;
            bestP = pi;
          }
        }
        tileAssign[ti] = bestP;
      }
    }

    // Coordinate descent iterations
    const iters = 10;
    for (let it = 0; it < iters; it++) {
      assignTiles(it >= 2);
      // Refine unlocked palettes
      for (let pi = 0; pi < nPal; pi++) {
        if (lockedPalettes[pi]) continue;
        const assignedPx = [];
        for (let ti = 0; ti < tiles.length; ti++) {
          if (tileAssign[ti] === pi && tiles[ti].pixels.length > 0) {
            const tp = tiles[ti].pixels;
            for (let j = 0; j < tp.length; j++) assignedPx.push(tp[j]);
          }
        }
        if (assignedPx.length === 0) continue;

        const cur = palettes[pi].map((c) => [...c]);
        const curL = palLabs[pi].slice();
        for (let slot = 0; slot < colsPerPal; slot++) {
          if (slot === 0 && useSharedDark) {
            cur[0] = [...sharedDark];
            curL[0] = darkLab;
            continue;
          }
          // Precompute min distance to all OTHER slots
          const otherBest = new Float32Array(assignedPx.length);
          for (let j = 0; j < assignedPx.length; j++) {
            const lb = assignedPx[j].lab;
            let best = 1e18;
            for (let s = 0; s < colsPerPal; s++) {
              if (s === slot) continue;
              const d = oklabDist2(lb, curL[s]);
              if (d < best) best = d;
            }
            otherBest[j] = best;
          }
          let bestC = cur[slot];
          let bestL = curL[slot];
          let bestE = 1e18;
          for (let ci = 0; ci < candidates.length; ci++) {
            const cl = candidateLabs[ci];
            let e = 0;
            for (let j = 0; j < assignedPx.length; j++) {
              const d = oklabDist2(assignedPx[j].lab, cl);
              e += assignedPx[j].wt * (d < otherBest[j] ? d : otherBest[j]);
            }
            if (e < bestE) {
              bestE = e;
              bestC = candidates[ci];
              bestL = cl;
            }
          }
          cur[slot] = [...bestC];
          curL[slot] = bestL;
        }
        palettes[pi] = cur;
        palLabs[pi] = curL;
      }
    }

    // Final seam-aware assignment pass (2 sweeps for convergence)
    assignTiles(true);
    assignTiles(true);

    // Optional Accent Overlay OBJ Sprites (only for OBJ modes)
    let overlays = options.manualOverlays ? options.manualOverlays.map((o) => ({ ...o })) : [];
    const autoOverlayCount = mode.transparent ? (options.autoOverlays || 0) : 0;
    if (autoOverlayCount > 0) {
      const autoGenerated = generateAutoOverlays(
        src,
        tiles,
        tileAssign,
        palettes,
        palLabs,
        mode,
        ox,
        oy,
        pxWeight,
        autoOverlayCount,
        nPal
      );
      overlays = overlays.concat(autoGenerated);
    }

    // Render pixel index buffer & RGBA buffer
    const rendered = renderResult(src, tiles, tileAssign, palettes, palLabs, mode, ox, oy, {
      dither: options.dither || 'clean',
      despeckle: !!options.despeckle,
      overlays
    });

    const stats = analyzeHardware(src, tiles, tileAssign, palettes, palLabs, rendered, overlays, mode, ox, oy, pxWeight);

    return {
      mode: mode.id,
      ox,
      oy,
      cols,
      rows,
      palettes,
      tileAssign: Array.from(tileAssign),
      tileIsObj: tiles.map((t) => (t.isObjTile ? 1 : 0)),
      overlays,
      rgba: rendered.rgba,
      indices: rendered.indices, // per-pixel palette color index (-1 transparent, 0..colsPerPal-1)
      tileMapPerPx: rendered.tileMapPerPx, // per-pixel tile index
      overlayMask: rendered.overlayMask,
      stats
    };
  }

  function nearestPalLab(lb, palLab) {
    let bestK = 0;
    let bestD = 1e18;
    for (let k = 0; k < palLab.length; k++) {
      const d = oklabDist2(lb, palLab[k]);
      if (d < bestD) {
        bestD = d;
        bestK = k;
      }
    }
    return palLab[bestK];
  }

  function computeTileSeamCost(t, pi, tileAssign, tiles, cols, rows, mode, ox, oy, src, palLabs) {
    const { w, h, opaque, labs } = src;
    const myPal = palLabs[pi];
    let penalty = 0;
    const x0 = t.tc * mode.tw - ox;
    const y0 = t.tr * mode.th - oy;

    // Check left neighbor
    if (t.tc > 0) {
      const nTi = t.tr * cols + (t.tc - 1);
      const nPal = palLabs[tileAssign[nTi]];
      const x = x0;
      if (x > 0 && x < w) {
        for (let dy = 0; dy < mode.th; dy++) {
          const y = y0 + dy;
          if (y < 0 || y >= h) continue;
          const idx1 = y * w + x;
          const idx2 = y * w + (x - 1);
          if (!opaque[idx1] || !opaque[idx2]) continue;
          const origD = oklabDist2(labs[idx1], labs[idx2]);
          if (origD < 0.012) {
            const q1 = nearestPalLab(labs[idx1], myPal);
            const q2 = nearestPalLab(labs[idx2], nPal);
            const qD = oklabDist2(q1, q2);
            if (qD > 0.025) penalty += qD * 2.2;
          }
        }
      }
    }
    // Check top neighbor
    if (t.tr > 0) {
      const nTi = (t.tr - 1) * cols + t.tc;
      const nPal = palLabs[tileAssign[nTi]];
      const y = y0;
      if (y > 0 && y < h) {
        for (let dx = 0; dx < mode.tw; dx++) {
          const x = x0 + dx;
          if (x < 0 || x >= w) continue;
          const idx1 = y * w + x;
          const idx2 = (y - 1) * w + x;
          if (!opaque[idx1] || !opaque[idx2]) continue;
          const origD = oklabDist2(labs[idx1], labs[idx2]);
          if (origD < 0.012) {
            const q1 = nearestPalLab(labs[idx1], myPal);
            const q2 = nearestPalLab(labs[idx2], nPal);
            const qD = oklabDist2(q1, q2);
            if (qD > 0.025) penalty += qD * 2.2;
          }
        }
      }
    }
    return penalty;
  }

  // ---- Smart Accent Overlay OBJ Sprite Solver ----

  function generateAutoOverlays(src, tiles, tileAssign, palettes, palLabs, mode, ox, oy, pxWeight, count, nPal) {
    const { w, h, opaque, labs } = src;
    // Compute residual error per pixel
    const baseErr = new Float32Array(w * h);
    for (const t of tiles) {
      const pl = palLabs[tileAssign[t.ti]];
      for (const px of t.pixels) {
        let best = 1e18;
        for (let k = 0; k < pl.length; k++) {
          const d = oklabDist2(px.lab, pl[k]);
          if (d < best) best = d;
        }
        baseErr[px.idx] = best;
      }
    }

    const overlays = [];
    const curErr = new Float32Array(baseErr);

    for (let o = 0; o < count; o++) {
      let bestGain = 0;
      let bestSpec = null;

      // Scan candidate overlay positions (step 2px for speed)
      for (let sy = 0; sy <= Math.max(0, h - mode.th); sy += 2) {
        for (let sx = 0; sx <= Math.max(0, w - mode.tw); sx += 2) {
          // Quickly check if there's meaningful error in this box
          let boxErr = 0;
          for (let dy = 0; dy < mode.th; dy++) {
            const y = sy + dy;
            if (y >= h) break;
            for (let dx = 0; dx < mode.tw; dx++) {
              const x = sx + dx;
              if (x >= w) break;
              const idx = y * w + x;
              boxErr += curErr[idx] * pxWeight[idx];
            }
          }
          if (boxErr <= bestGain) continue;

          // Test each existing palette as the overlay palette
          for (let pi = 0; pi < nPal; pi++) {
            const pl = palLabs[pi];
            let gain = 0;
            for (let dy = 0; dy < mode.th; dy++) {
              const y = sy + dy;
              if (y >= h) break;
              for (let dx = 0; dx < mode.tw; dx++) {
                const x = sx + dx;
                if (x >= w) break;
                const idx = y * w + x;
                if (!opaque[idx]) continue;
                let best = 1e18;
                for (let k = 0; k < pl.length; k++) {
                  const d = oklabDist2(labs[idx], pl[k]);
                  if (d < best) best = d;
                }
                if (best < curErr[idx] * 0.72) {
                  gain += (curErr[idx] - best) * pxWeight[idx];
                }
              }
            }
            if (gain > bestGain) {
              bestGain = gain;
              bestSpec = { x: sx, y: sy, w: mode.tw, h: mode.th, palIdx: pi, auto: true };
            }
          }
        }
      }

      if (!bestSpec || bestGain < 0.35) break;
      overlays.push(bestSpec);
      // Update residual error
      const pl = palLabs[bestSpec.palIdx];
      for (let dy = 0; dy < bestSpec.h; dy++) {
        const y = bestSpec.y + dy;
        if (y < 0 || y >= h) continue;
        for (let dx = 0; dx < bestSpec.w; dx++) {
          const x = bestSpec.x + dx;
          if (x < 0 || x >= w) continue;
          const idx = y * w + x;
          if (!opaque[idx]) continue;
          let best = 1e18;
          for (let k = 0; k < pl.length; k++) {
            const d = oklabDist2(labs[idx], pl[k]);
            if (d < best) best = d;
          }
          if (best < curErr[idx]) curErr[idx] = best;
        }
      }
    }

    return overlays;
  }

  // ---- Dithering, Rendering & Stray-Pixel Cleanup ----

  const BAYER2 = [
    [0, 2],
    [3, 1]
  ];
  const BAYER4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5]
  ];

  function renderResult(src, tiles, tileAssign, palettes, palLabs, mode, ox, oy, opts) {
    const { w, h, data, labs, opaque } = src;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const indices = new Int8Array(w * h).fill(-1);
    const tileMapPerPx = new Int16Array(w * h).fill(-1);
    const overlayMask = new Uint8Array(w * h);

    const dither = opts.dither || 'clean';

    for (const t of tiles) {
      const pi = tileAssign[t.ti];
      const pal = palettes[pi];
      const plab = palLabs[pi];
      const kLimit = (mode.hybrid && t.isObjTile) ? Math.min(3, plab.length) : plab.length;
      const x0 = t.tc * mode.tw - ox;
      const y0 = t.tr * mode.th - oy;

      if (dither === 'floyd') {
        // Tile-local bounded Floyd-Steinberg
        const errR = new Float32Array(mode.tw * mode.th);
        const errG = new Float32Array(mode.tw * mode.th);
        const errB = new Float32Array(mode.tw * mode.th);
        for (let dy = 0; dy < mode.th; dy++) {
          const y = y0 + dy;
          if (y < 0 || y >= h) continue;
          for (let dx = 0; dx < mode.tw; dx++) {
            const x = x0 + dx;
            if (x < 0 || x >= w) continue;
            const idx = y * w + x;
            tileMapPerPx[idx] = t.ti;
            if (!opaque[idx]) continue;
            const li = dy * mode.tw + dx;
            const r = clamp(data[idx * 4] + errR[li], 0, 255);
            const g = clamp(data[idx * 4 + 1] + errG[li], 0, 255);
            const b = clamp(data[idx * 4 + 2] + errB[li], 0, 255);
            const lb = rgbToOklab(r, g, b);
            let bestK = 0;
            let bestD = 1e18;
            for (let k = 0; k < kLimit; k++) {
              const d = oklabDist2(lb, plab[k]);
              if (d < bestD) {
                bestD = d;
                bestK = k;
              }
            }
            const chosen = pal[bestK];
            indices[idx] = bestK;
            rgba[idx * 4] = chosen[0];
            rgba[idx * 4 + 1] = chosen[1];
            rgba[idx * 4 + 2] = chosen[2];
            rgba[idx * 4 + 3] = 255;
            // Clamp diffused error so flat areas don't get noisy speckles
            const eR = clamp(r - chosen[0], -36, 36) * 0.55;
            const eG = clamp(g - chosen[1], -36, 36) * 0.55;
            const eB = clamp(b - chosen[2], -36, 36) * 0.55;
            const spread = [
              [1, 0, 7 / 16],
              [-1, 1, 3 / 16],
              [0, 1, 5 / 16],
              [1, 1, 1 / 16]
            ];
            for (const [sx, sy, f] of spread) {
              const nx = dx + sx;
              const ny = dy + sy;
              if (nx >= 0 && nx < mode.tw && ny >= 0 && ny < mode.th) {
                const ni = ny * mode.tw + nx;
                errR[ni] += eR * f;
                errG[ni] += eG * f;
                errB[ni] += eB * f;
              }
            }
          }
        }
      } else {
        for (const px of t.pixels) {
          const { x, y, idx } = px;
          tileMapPerPx[idx] = t.ti;
          let lb = px.lab;
          if (dither === 'bayer2' || dither === 'bayer4') {
            const bVal = dither === 'bayer2' ? (BAYER2[y & 1][x & 1] / 4 - 0.375) * 0.09 : (BAYER4[y & 3][x & 3] / 16 - 0.468) * 0.11;
            lb = [clamp(lb[0] + bVal, 0, 1), lb[1], lb[2]];
          }
          let bestK = 0;
          let bestD = 1e18;
          for (let k = 0; k < kLimit; k++) {
            const d = oklabDist2(lb, plab[k]);
            if (d < bestD) {
              bestD = d;
              bestK = k;
            }
          }
          const chosen = pal[bestK];
          indices[idx] = bestK;
          rgba[idx * 4] = chosen[0];
          rgba[idx * 4 + 1] = chosen[1];
          rgba[idx * 4 + 2] = chosen[2];
          rgba[idx * 4 + 3] = 255;
        }
      }
    }

    // Optional stray-pixel despeckle (only cleans isolated wrong-color pixels inside same tile)
    if (opts.despeckle) {
      const copyIdx = new Int8Array(indices);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!opaque[i]) continue;
          const ti = tileMapPerPx[i];
          const cur = copyIdx[i];
          // Don't touch high-contrast bright pixels (eyes/text)
          if (labs[i][0] > 0.80) continue;
          const nb = [
            (y - 1) * w + x,
            (y + 1) * w + x,
            y * w + (x - 1),
            y * w + (x + 1)
          ];
          const counts = new Map();
          let sameTileNb = 0;
          for (const ni of nb) {
            if (opaque[ni] && tileMapPerPx[ni] === ti) {
              sameTileNb++;
              counts.set(copyIdx[ni], (counts.get(copyIdx[ni]) || 0) + 1);
            }
          }
          if (sameTileNb === 4 && !counts.has(cur)) {
            let maj = cur;
            let majC = 0;
            for (const [k, c] of counts.entries()) {
              if (c > majC) {
                majC = c;
                maj = k;
              }
            }
            if (majC >= 3) {
              const pi = tileAssign[ti];
              const chosen = palettes[pi][maj];
              indices[i] = maj;
              rgba[i * 4] = chosen[0];
              rgba[i * 4 + 1] = chosen[1];
              rgba[i * 4 + 2] = chosen[2];
            }
          }
        }
      }
    }

    // Composite Accent Overlay OBJ Sprites on top (only where overlay significantly improves accuracy)
    if (opts.overlays && opts.overlays.length > 0) {
      for (const ov of opts.overlays) {
        const pal = palettes[ov.palIdx];
        const plab = palLabs[ov.palIdx];
        for (let dy = 0; dy < ov.h; dy++) {
          const y = ov.y + dy;
          if (y < 0 || y >= h) continue;
          for (let dx = 0; dx < ov.w; dx++) {
            const x = ov.x + dx;
            if (x < 0 || x >= w) continue;
            const idx = y * w + x;
            if (!opaque[idx]) continue;
            const baseLab = rgbToOklab(rgba[idx * 4], rgba[idx * 4 + 1], rgba[idx * 4 + 2]);
            const baseD = oklabDist2(labs[idx], baseLab);
            let bestK = 0;
            let bestD = 1e18;
            for (let k = 0; k < plab.length; k++) {
              const d = oklabDist2(labs[idx], plab[k]);
              if (d < bestD) {
                bestD = d;
                bestK = k;
              }
            }
            if (bestD < baseD * 0.72) {
              const chosen = pal[bestK];
              rgba[idx * 4] = chosen[0];
              rgba[idx * 4 + 1] = chosen[1];
              rgba[idx * 4 + 2] = chosen[2];
              rgba[idx * 4 + 3] = 255;
              overlayMask[idx] = 1;
            }
          }
        }
      }
    }

    return { rgba, indices, tileMapPerPx, overlayMask };
  }

  // ---- Hardware Compliance & Quality Metrics ----

  function analyzeHardware(src, tiles, tileAssign, palettes, palLabs, rendered, overlays, mode, ox, oy, pxWeight) {
    const { w, h, opaque, labs } = src;
    const { rgba, indices } = rendered;

    let sumErr = 0;
    let sumWt = 0;
    const tileErrors = new Float32Array(tiles.length);
    const palUsage = new Int32Array(8);
    let nonEmptyTiles = 0;
    let objTileCount = 0;

    // Scanline OBJ counter
    const scanlines = new Int16Array(h);

    for (const t of tiles) {
      if (t.pixels.length === 0) continue;
      nonEmptyTiles++;
      palUsage[tileAssign[t.ti]]++;

      if (t.isObjTile) {
        objTileCount++;
        const y0 = t.tr * mode.th - oy;
        for (let dy = 0; dy < mode.th; dy++) {
          const y = y0 + dy;
          if (y >= 0 && y < h) scanlines[y]++;
        }
      }

      let tErr = 0;
      let tWt = 0;
      for (const px of t.pixels) {
        const qLab = rgbToOklab(rgba[px.idx * 4], rgba[px.idx * 4 + 1], rgba[px.idx * 4 + 2]);
        const d = oklabDist2(px.lab, qLab);
        tErr += d * px.wt;
        tWt += px.wt;
        sumErr += d * px.wt;
        sumWt += px.wt;
      }
      tileErrors[t.ti] = tWt > 0 ? Math.sqrt(tErr / tWt) : 0;
    }

    // Add overlays to OAM & scanline counts
    if (mode.transparent && overlays) {
      for (const ov of overlays) {
        for (let dy = 0; dy < ov.h; dy++) {
          const y = ov.y + dy;
          if (y >= 0 && y < h) scanlines[y]++;
        }
      }
    }

    let maxPerScanline = 0;
    for (let y = 0; y < h; y++) {
      if (scanlines[y] > maxPerScanline) maxPerScanline = scanlines[y];
    }

    // Count unique 8x8 tiles (with flip dedup)
    const uniqueTileHashes = new Set();
    for (const t of tiles) {
      if (t.pixels.length === 0) continue;
      const x0 = t.tc * mode.tw - ox;
      const y0 = t.tr * mode.th - oy;
      const subRows = mode.th / 8;
      for (let sr = 0; sr < subRows; sr++) {
        let sNorm = '';
        let sFlipH = '';
        for (let dy = 0; dy < 8; dy++) {
          const y = y0 + sr * 8 + dy;
          for (let dx = 0; dx < 8; dx++) {
            const x = x0 + dx;
            const c = x >= 0 && x < w && y >= 0 && y < h ? indices[y * w + x] : -1;
            sNorm += String(c + 1);
            const xf = x0 + (7 - dx);
            const cf = xf >= 0 && xf < w && y >= 0 && y < h ? indices[y * w + xf] : -1;
            sFlipH += String(cf + 1);
          }
        }
        uniqueTileHashes.add(sNorm < sFlipH ? sNorm : sFlipH);
      }
    }

    const totalOam = mode.transparent ? objTileCount + (overlays ? overlays.length : 0) : 0;
    const rmse = sumWt > 0 ? Math.sqrt(sumErr / sumWt) : 0;
    const fidelityPct = clamp(Math.round((1 - rmse * 2.6) * 100), 0, 100);

    return {
      nonEmptyTiles,
      unique8x8Tiles: uniqueTileHashes.size,
      totalOam,
      maxPerScanline,
      scanlines,
      oamExceeded: mode.transparent && totalOam > mode.maxOam,
      scanlineExceeded: mode.transparent && maxPerScanline > mode.maxPerScanline,
      palUsage: Array.from(palUsage),
      tileErrors: Array.from(tileErrors),
      rmse,
      fidelityPct
    };
  }

  // ---- Annotated Tile Grid Sheet Exporter ----

  function renderAnnotatedGridCanvas(result, title, lcdSim) {
    const mode = MODES[result.mode];
    const scale = 6;
    const padX = 18;
    const padTop = 38;
    const gridW = result.cols * mode.tw * scale;
    const gridH = result.rows * mode.th * scale;
    const legendH = 152;
    const minCanvasW = mode.colsPerPal === 4 ? 680 : 580;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(gridW + padX * 2, minCanvasW);
    canvas.height = padTop + gridH + legendH + 20;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#1b2230';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header
    ctx.fillStyle = '#e5e9f0';
    ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`${title || 'GBC Asset'} / ${mode.label} cell map (${result.cols}×${result.rows} tiles, offset ${result.ox},${result.oy})`, padX, 24);

    // Draw scaled pixels centered horizontally if canvas is wider than grid
    const w = result.width;
    const h = result.height;
    const offX = Math.floor((canvas.width - gridW) / 2);
    const offY = padTop;

    // Subtle tile interior background
    ctx.fillStyle = '#141a24';
    ctx.fillRect(offX, offY, gridW, gridH);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (result.rgba[i + 3] < 128) continue;
        let r = result.rgba[i], g = result.rgba[i + 1], b = result.rgba[i + 2];
        if (lcdSim) [r, g, b] = gbcLcdSimulate(r, g, b);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(offX + (x + result.ox) * scale, offY + (y + result.oy) * scale, scale, scale);
      }
    }

    // Tile borders, palette badges, and bottom mini swatches
    for (let tr = 0; tr < result.rows; tr++) {
      for (let tc = 0; tc < result.cols; tc++) {
        const ti = tr * result.cols + tc;
        const pi = result.tileAssign[ti];
        const tx = offX + tc * mode.tw * scale;
        const ty = offY + tr * mode.th * scale;
        const twPx = mode.tw * scale;
        const thPx = mode.th * scale;

        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(tx + 0.5, ty + 0.5, twPx - 1, thPx - 1);

        // Badge
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.fillRect(tx + 2, ty + 2, 22, 13);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(`P${pi}`, tx + 5, ty + 12);

        // Mini swatches at bottom of tile
        const pal = result.palettes[pi];
        const sw = Math.floor((twPx - 8) / mode.colsPerPal) - 2;
        for (let c = 0; c < mode.colsPerPal; c++) {
          const [r, g, b] = pal[c];
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(tx + 4 + c * (sw + 2), ty + thPx - 10, sw, 7);
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.strokeRect(tx + 4 + c * (sw + 2) + 0.5, ty + thPx - 10 + 0.5, sw - 1, 6);
        }
      }
    }

    // Overlay sprite dashed boxes
    if (result.overlays && result.overlays.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 2]);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      for (const ov of result.overlays) {
        ctx.strokeRect(
          offX + (ov.x + result.ox) * scale,
          offY + (ov.y + result.oy) * scale,
          ov.w * scale,
          ov.h * scale
        );
      }
      ctx.restore();
    }

    // Palette legend (2 columns × 4 rows)
    const legY = offY + gridH + 22;
    const colGap = 20;
    const colW = Math.floor((canvas.width - padX * 2 - colGap) / 2);
    const slotStep = Math.floor((colW - 28) / mode.colsPerPal);
    for (let p = 0; p < 8; p++) {
      const col = p % 2;
      const row = Math.floor(p / 2);
      const lx = padX + col * (colW + colGap);
      const ly = legY + row * 30;
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 12px ui-monospace, monospace';
      ctx.fillText(`P${p}`, lx, ly + 13);

      const pal = result.palettes[p];
      for (let c = 0; c < mode.colsPerPal; c++) {
        const sx = lx + 26 + c * slotStep;
        const [r, g, b] = pal[c];
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(sx, ly, 14, 16);
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.strokeRect(sx + 0.5, ly + 0.5, 13, 15);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(rgbToHex(pal[c]).slice(1), sx + 18, ly + 12);
      }
    }

    return canvas;
  }

  // ---- GBC 2bpp C Header Exporter (GBDK-2020 compatible) ----

  // ---- Frame-Aware Sprite Sheet Hardware Analysis ----
  function analyzeSpriteSheetFrames(result, frameW, frameH) {
    const mode = MODES[result.mode];
    const w = result.width;
    const h = result.height;
    const fw = Math.max(8, Math.min(w, frameW || w));
    const fh = Math.max(8, Math.min(h, frameH || h));
    const frameCols = Math.max(1, Math.floor(w / fw));
    const frameRows = Math.max(1, Math.floor(h / fh));
    const frames = [];
    let maxFrameOam = 0;
    let maxFrameScanline = 0;

    for (let fr = 0; fr < frameRows; fr++) {
      for (let fc = 0; fc < frameCols; fc++) {
        const fx0 = fc * fw;
        const fy0 = fr * fh;
        const fx1 = fx0 + fw;
        const fy1 = fy0 + fh;
        let fOam = 0;
        const scan = new Int16Array(fh);

        for (let tr = 0; tr < result.rows; tr++) {
          for (let tc = 0; tc < result.cols; tc++) {
            const ti = tr * result.cols + tc;
            const isObj = mode.hybrid
              ? (result.tileIsObj ? result.tileIsObj[ti] === 1 : true)
              : mode.transparent;
            if (!isObj) continue;

            const tx0 = tc * mode.tw - result.ox;
            const ty0 = tr * mode.th - result.oy;
            const tx1 = tx0 + mode.tw;
            const ty1 = ty0 + mode.th;
            if (tx1 <= fx0 || tx0 >= fx1 || ty1 <= fy0 || ty0 >= fy1) continue;

            // Check if this tile has any opaque pixel inside the frame
            let hasOpaque = false;
            const yStart = Math.max(fy0, ty0);
            const yEnd = Math.min(fy1, ty1);
            const xStart = Math.max(fx0, tx0);
            const xEnd = Math.min(fx1, tx1);
            for (let y = yStart; y < yEnd && !hasOpaque; y++) {
              for (let x = xStart; x < xEnd; x++) {
                if (result.indices[y * w + x] >= 0) {
                  hasOpaque = true;
                  break;
                }
              }
            }
            if (!hasOpaque) continue;

            fOam++;
            for (let y = yStart; y < yEnd; y++) {
              scan[y - fy0]++;
            }
          }
        }

        if (mode.transparent && result.overlays) {
          for (const ov of result.overlays) {
            if (ov.x + ov.w <= fx0 || ov.x >= fx1 || ov.y + ov.h <= fy0 || ov.y >= fy1) continue;
            fOam++;
            const yStart = Math.max(fy0, ov.y);
            const yEnd = Math.min(fy1, ov.y + ov.h);
            for (let y = yStart; y < yEnd; y++) {
              scan[y - fy0]++;
            }
          }
        }

        let fMaxScan = 0;
        for (let y = 0; y < fh; y++) {
          if (scan[y] > fMaxScan) fMaxScan = scan[y];
        }
        frames.push({ index: frames.length, fc, fr, oam: fOam, maxScanline: fMaxScan });
        if (fOam > maxFrameOam) maxFrameOam = fOam;
        if (fMaxScan > maxFrameScanline) maxFrameScanline = fMaxScan;
      }
    }

    return {
      frameW: fw,
      frameH: fh,
      frameCols,
      frameRows,
      frameCount: frames.length,
      maxFrameOam,
      maxFrameScanline,
      oamExceeded: mode.transparent && maxFrameOam > mode.maxOam,
      scanlineExceeded: mode.transparent && maxFrameScanline > mode.maxPerScanline,
      frames
    };
  }

  function exportGBCCHeader(result, assetName, sheetOpts) {
    const mode = MODES[result.mode];
    const safe = (assetName || 'gbc_asset').replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
    const isSheet = !!(sheetOpts && sheetOpts.enabled);
    const lines = [
      `/* Generated by GBC Art Studio */`,
      `/* Mode: ${mode.label} | Grid: ${result.cols}x${result.rows} tiles | Offset: (${result.ox}, ${result.oy}) */`,
      `#ifndef __${safe.toUpperCase()}_H__`,
      `#define __${safe.toUpperCase()}_H__`,
      `#include <stdint.h>`,
      ...(isSheet ? [`#include <gb/metasprites.h>`] : []),
      ``,
      `#define ${safe.toUpperCase()}_COLS ${result.cols}`,
      `#define ${safe.toUpperCase()}_ROWS ${result.rows}`,
      `#define ${safe.toUpperCase()}_TILE_W ${mode.tw}`,
      `#define ${safe.toUpperCase()}_TILE_H ${mode.th}`,
      ``,
      `/* 8 GBC Palettes (15-bit RGB555: 0bbbbbgggggrrrrr) */`,
      `static const uint16_t ${safe}_palettes[8][4] = {`
    ];

    for (let p = 0; p < 8; p++) {
      const pal = result.palettes[p];
      const words = [];
      if (mode.transparent) {
        words.push('0x0000 /* transparent */');
        for (let c = 0; c < 3; c++) {
          words.push('0x' + rgbToGbcWord(pal[c]).toString(16).padStart(4, '0').toUpperCase());
        }
      } else {
        for (let c = 0; c < 4; c++) {
          words.push('0x' + rgbToGbcWord(pal[c]).toString(16).padStart(4, '0').toUpperCase());
        }
      }
      lines.push(`  { ${words.join(', ')} }${p < 7 ? ',' : ''} /* P${p} */`);
    }
    lines.push(`};`, ``);

    // Tile palette attribute map
    lines.push(`/* Per-tile palette index (0..7) in row-major order */`);
    lines.push(`static const uint8_t ${safe}_tile_palettes[${result.cols * result.rows}] = {`);
    for (let tr = 0; tr < result.rows; tr++) {
      const rowVals = [];
      for (let tc = 0; tc < result.cols; tc++) {
        rowVals.push(result.tileAssign[tr * result.cols + tc]);
      }
      lines.push(`  ${rowVals.join(', ')}${tr < result.rows - 1 ? ',' : ''}`);
    }
    lines.push(`};`, ``);

    // 2bpp planar tile data (16 bytes per 8x8 tile)
    const tileBytes = [];
    const w = result.width;
    const h = result.height;
    const subRows = mode.th / 8;

    for (let tr = 0; tr < result.rows; tr++) {
      for (let tc = 0; tc < result.cols; tc++) {
        const x0 = tc * mode.tw - result.ox;
        const y0 = tr * mode.th - result.oy;
        for (let sr = 0; sr < subRows; sr++) {
          for (let dy = 0; dy < 8; dy++) {
            let lo = 0;
            let hi = 0;
            const y = y0 + sr * 8 + dy;
            for (let dx = 0; dx < 8; dx++) {
              const x = x0 + dx;
              let colorIdx = 0;
              if (x >= 0 && x < w && y >= 0 && y < h) {
                const rawIdx = result.indices[y * w + x];
                if (mode.transparent) {
                  colorIdx = rawIdx < 0 ? 0 : rawIdx + 1;
                } else {
                  colorIdx = rawIdx < 0 ? 0 : rawIdx;
                }
              }
              const bit = 7 - dx;
              if (colorIdx & 1) lo |= 1 << bit;
              if (colorIdx & 2) hi |= 1 << bit;
            }
            tileBytes.push(lo, hi);
          }
        }
      }
    }

    lines.push(`/* 2bpp planar Game Boy tile data (${tileBytes.length} bytes, ${tileBytes.length / 16} 8x8 tiles) */`);
    lines.push(`static const uint8_t ${safe}_tiles[${tileBytes.length}] = {`);
    for (let i = 0; i < tileBytes.length; i += 16) {
      const chunk = tileBytes
        .slice(i, i + 16)
        .map((b) => '0x' + b.toString(16).padStart(2, '0').toUpperCase())
        .join(', ');
      lines.push(`  ${chunk}${i + 16 < tileBytes.length ? ',' : ''}`);
    }
    lines.push(`};`, ``);

    if (mode.hybrid && result.tileIsObj) {
      lines.push(`/* Hybrid BG/OBJ mask: 0 = 4-color BG/Window tile, 1 = 3-color+transparent OBJ tile */`);
      lines.push(`static const uint8_t ${safe}_tile_is_obj[${result.tileIsObj.length}] = {`);
      for (let tr = 0; tr < result.rows; tr++) {
        const rowVals = result.tileIsObj.slice(tr * result.cols, (tr + 1) * result.cols);
        lines.push(`  ${rowVals.join(', ')}${tr < result.rows - 1 ? ',' : ''}`);
      }
      lines.push(`};`, ``);
    }

    if (result.overlays && result.overlays.length > 0) {
      lines.push(`/* Accent Overlay OBJ Sprites: { x_offset, y_offset, palette_idx } */`);
      lines.push(`#define ${safe.toUpperCase()}_OVERLAY_COUNT ${result.overlays.length}`);
      lines.push(`static const uint8_t ${safe}_overlays[${result.overlays.length}][3] = {`);
      result.overlays.forEach((ov, idx) => {
        lines.push(`  { ${ov.x}, ${ov.y}, ${ov.palIdx} }${idx < result.overlays.length - 1 ? ',' : ''}`);
      });
      lines.push(`};`, ``);
    }

    // GBDK-2020 metasprite_t animation frame arrays when Sprite Sheet mode is enabled
    if (isSheet) {
      const fw = Math.max(8, Math.min(w, sheetOpts.frameW || w));
      const fh = Math.max(8, Math.min(h, sheetOpts.frameH || h));
      const fCols = Math.max(1, Math.floor(w / fw));
      const fRows = Math.max(1, Math.floor(h / fh));
      const fCount = fCols * fRows;
      const pivotX = Math.floor(fw / 2);
      const pivotY = fh;

      lines.push(`/* GBDK-2020 Metasprite Animation Frames (${fw}x${fh}, ${fCount} frames, bottom-center pivot) */`);
      lines.push(`#define ${safe.toUpperCase()}_FRAME_W ${fw}`);
      lines.push(`#define ${safe.toUpperCase()}_FRAME_H ${fh}`);
      lines.push(`#define ${safe.toUpperCase()}_FRAME_COUNT ${fCount}`, ``);

      const frameNames = [];
      let fIdx = 0;
      for (let fr = 0; fr < fRows; fr++) {
        for (let fc = 0; fc < fCols; fc++) {
          const fx0 = fc * fw;
          const fy0 = fr * fh;
          const fx1 = fx0 + fw;
          const fy1 = fy0 + fh;
          const fname = `${safe}_frame_${fIdx}`;
          frameNames.push(fname);
          lines.push(`static const metasprite_t ${fname}[] = {`);

          let prevX = 0;
          let prevY = 0;
          for (let tr = 0; tr < result.rows; tr++) {
            for (let tc = 0; tc < result.cols; tc++) {
              const ti = tr * result.cols + tc;
              const tx0 = tc * mode.tw - result.ox;
              const ty0 = tr * mode.th - result.oy;
              if (tx0 + mode.tw <= fx0 || tx0 >= fx1 || ty0 + mode.th <= fy0 || ty0 >= fy1) continue;

              // Skip completely transparent tiles inside this frame
              let hasOpaque = false;
              for (let y = Math.max(fy0, ty0); y < Math.min(fy1, ty0 + mode.th) && !hasOpaque; y++) {
                for (let x = Math.max(fx0, tx0); x < Math.min(fx1, tx0 + mode.tw); x++) {
                  if (result.indices[y * w + x] >= 0) {
                    hasOpaque = true;
                    break;
                  }
                }
              }
              if (!hasOpaque) continue;

              const relX = (tx0 - fx0) - pivotX;
              const relY = (ty0 - fy0) - pivotY;
              const dx = relX - prevX;
              const dy = relY - prevY;
              prevX = relX;
              prevY = relY;

              const tileId = ti * subRows;
              const props = result.tileAssign[ti] & 0x07;
              lines.push(`  METASPR_ITEM(${dy}, ${dx}, ${tileId}, ${props}),`);
            }
          }
          lines.push(`  METASPR_TERM`);
          lines.push(`};`, ``);
          fIdx++;
        }
      }

      lines.push(`static const metasprite_t* const ${safe}_metasprites[${fCount}] = {`);
      lines.push(`  ${frameNames.join(', ')}`);
      lines.push(`};`, ``);
    }

    lines.push(`#endif`);
    return lines.join('\n');
  }

  global.GBCEngine = {
    MODES,
    to5Bit,
    from5Bit,
    snap555,
    rgbToHex,
    hexToRgb,
    rgbToGbcWord,
    gbcLcdSimulate,
    rgbToOklab,
    oklabDist2,
    parseGpl,
    serializeGpl,
    analyzeSourceImage,
    findBestOffset,
    optimizeGBC,
    analyzeSpriteSheetFrames,
    renderAnnotatedGridCanvas,
    exportGBCCHeader
  };
})(window);
