// GBC Art Studio — Stage 1: Inspiration (Brainstorm & Aesthetic Standard Workbench)
(function () {
  'use strict';

  const S = window.GBCStyleSeed;

  // Deterministic PRNG (Mulberry32) so every brainstormed card has a reproducible seed
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- Semantic Procedural GBC Sprite Generators ----
  // Grid values: 0 = transparent, 1 = dark/outline, 2 = mid/primary, 3 = light/highlight, 4 = accent mid, 5 = accent light

  function makeGrid(w, h) {
    return { w, h, data: new Uint8Array(w * h) };
  }

  function setPx(g, x, y, v) {
    if (x >= 0 && x < g.w && y >= 0 && y < g.h) g.data[y * g.w + x] = v;
  }

  function getPx(g, x, y) {
    if (x < 0 || x >= g.w || y < 0 || y >= g.h) return 0;
    return g.data[y * g.w + x];
  }

  function mirrorHorizontal(g) {
    const half = Math.floor(g.w / 2);
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < half; x++) {
        const v = getPx(g, x, y);
        setPx(g, g.w - 1 - x, y, v);
      }
    }
  }

  function applyOutline(g, outlineMode) {
    if (outlineMode === 'none') return;
    const copy = new Uint8Array(g.data);
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        if (copy[y * g.w + x] !== 0) continue;
        const n =
          (y > 0 && copy[(y - 1) * g.w + x] > 1) ||
          (y < g.h - 1 && copy[(y + 1) * g.w + x] > 1) ||
          (x > 0 && copy[y * g.w + (x - 1)] > 1) ||
          (x < g.w - 1 && copy[y * g.w + (x + 1)] > 1);
        if (n) g.data[y * g.w + x] = 1;
      }
    }
  }

  function applyShading(g, shadingMode) {
    if (shadingMode === 'bayer2') {
      for (let y = 1; y < g.h - 1; y++) {
        for (let x = 1; x < g.w - 1; x++) {
          const v = getPx(g, x, y);
          if (v === 2 && getPx(g, x, y - 1) === 3 && ((x + y) & 1) === 0) {
            setPx(g, x, y, 3);
          }
        }
      }
    } else if (shadingMode === 'contrast') {
      // Crisp top-left highlight edge
      for (let y = 1; y < g.h - 1; y++) {
        for (let x = 1; x < g.w - 1; x++) {
          if (getPx(g, x, y) === 2 && getPx(g, x, y - 1) === 1 && getPx(g, x, y + 1) === 2) {
            setPx(g, x, y, 3);
          }
        }
      }
    }
  }

  function genHero(w, h, rng, useAccent) {
    const g = makeGrid(w, h);
    const cx = Math.floor(w / 2);
    const headTop = h >= 24 ? 3 : 2;
    const headH = h >= 24 ? 8 : 6;
    const headR = w >= 24 ? 5 : 4;

    // Hair / helmet style
    const hatStyle = Math.floor(rng() * 5); // 0: spiky, 1: hood/bob, 2: wizard/pointy, 3: knight helm, 4: cat/elf ears
    const bodyCol = useAccent ? 4 : 2;
    const bodyHi = useAccent ? 5 : 3;

    // Head base (face light)
    for (let y = headTop + 2; y < headTop + headH; y++) {
      for (let x = cx - headR + 1; x < cx; x++) {
        setPx(g, x, y, 3);
      }
    }
    // Hair top
    for (let y = headTop; y < headTop + 3; y++) {
      for (let x = cx - headR; x < cx; x++) {
        if (y === headTop && x === cx - headR && hatStyle !== 3) continue;
        setPx(g, x, y, 2);
      }
    }
    // Side hair / bangs
    if (hatStyle === 0) {
      setPx(g, cx - headR, headTop + 2, 2);
      setPx(g, cx - 2, headTop - 1, 2);
    } else if (hatStyle === 1) {
      for (let y = headTop + 2; y < headTop + headH; y++) setPx(g, cx - headR, y, 2);
    } else if (hatStyle === 2) {
      for (let x = cx - headR - 1; x < cx; x++) setPx(g, x, headTop + 1, 2);
      setPx(g, cx - 2, headTop - 1, 2);
      setPx(g, cx - 1, headTop - 2, 2);
    } else if (hatStyle === 3) {
      for (let y = headTop; y < headTop + headH; y++) setPx(g, cx - headR, y, 2);
      setPx(g, cx - 1, headTop - 1, 3);
    } else {
      setPx(g, cx - headR + 1, headTop - 1, 2);
      setPx(g, cx - headR, headTop, 3);
    }

    // Crisp 1px or 1x2 eye
    const eyeY = headTop + Math.floor(headH * 0.55);
    setPx(g, cx - 2, eyeY, 1);
    if (h >= 24) setPx(g, cx - 2, eyeY + 1, 1);

    // Torso
    const bodyTop = headTop + headH;
    const bodyH = h >= 24 ? 7 : 4;
    const bodyW = 3 + Math.floor(rng() * 2);
    for (let y = bodyTop; y < bodyTop + bodyH; y++) {
      for (let x = cx - bodyW; x < cx; x++) {
        const isHi = y === bodyTop || x === cx - 1;
        setPx(g, x, y, isHi ? bodyHi : bodyCol);
      }
    }
    // Arms
    for (let y = bodyTop + 1; y < bodyTop + Math.max(2, bodyH - 1); y++) {
      setPx(g, cx - bodyW - 1, y, y === bodyTop + bodyH - 2 ? 3 : bodyCol);
    }
    // Legs
    const legTop = bodyTop + bodyH;
    const legH = Math.max(2, h - legTop - 2);
    for (let y = legTop; y < Math.min(h - 1, legTop + legH); y++) {
      setPx(g, cx - 2, y, y === legTop + legH - 1 ? 1 : 2);
      if (w >= 24) setPx(g, cx - 3, y, 2);
    }

    mirrorHorizontal(g);

    // Asymmetric prop (sword / staff / shield) on one side
    if (rng() > 0.35) {
      const propX = cx + bodyW + 1;
      for (let y = bodyTop - 3; y < bodyTop + bodyH; y++) {
        setPx(g, propX, y, y < bodyTop ? 3 : 2);
      }
      setPx(g, propX - 1, bodyTop, 3);
    }
    return g;
  }

  function genMonster(w, h, rng, useAccent) {
    const g = makeGrid(w, h);
    const half = Math.floor(w / 2);
    const padX = Math.max(2, Math.floor(w * 0.14));
    const padY = Math.max(2, Math.floor(h * 0.14));
    const coreCol = 2;
    const hiCol = 3;
    const accCol = useAccent ? 4 : 3;

    // Cellular-style organic creature body (left half, then mirrored)
    for (let y = padY; y < h - padY; y++) {
      const ny = (y - h / 2) / (h / 2 - padY);
      for (let x = padX; x < half; x++) {
        const nx = (x - half) / (half - padX);
        const dist = Math.sqrt(nx * nx * 1.1 + ny * ny * 1.0);
        const prob = 1.08 - dist * 0.92;
        if (rng() < prob) {
          setPx(g, x, y, ny < -0.15 ? hiCol : coreCol);
        }
      }
    }
    // Smooth 1 pass to avoid isolated specks
    const next = new Uint8Array(g.data);
    for (let y = padY; y < h - padY; y++) {
      for (let x = padX; x < half; x++) {
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (getPx(g, x + dx, y + dy) > 0) cnt++;
          }
        }
        if (cnt >= 5) next[y * w + x] = getPx(g, x, y) || coreCol;
        else if (cnt <= 2) next[y * w + x] = 0;
      }
    }
    g.data.set(next);

    // Add horns / ears / wings
    if (rng() > 0.35) {
      const hx = padX + 1 + Math.floor(rng() * Math.max(1, half - padX - 2));
      setPx(g, hx, padY - 1, accCol);
      setPx(g, hx - 1, padY - 2, accCol);
    }

    // Crisp expressive eyes
    const eyeY = Math.floor(h * 0.42);
    const eyeX = Math.max(padX + 1, half - 2 - Math.floor(rng() * 2));
    setPx(g, eyeX, eyeY, 1);
    setPx(g, eyeX, eyeY - 1, 3);
    if (w >= 24) setPx(g, eyeX - 1, eyeY, 1);

    mirrorHorizontal(g);
    return g;
  }

  function genMecha(w, h, rng, useAccent) {
    const g = makeGrid(w, h);
    const half = Math.floor(w / 2);
    const cockpitCol = useAccent ? 5 : 3;
    const wingCol = useAccent ? 4 : 2;
    const isShip = rng() > 0.4;

    if (isShip) {
      // Spaceship / Fighter
      for (let y = 2; y < h - 2; y++) {
        const t = (y - 2) / (h - 4);
        const span = Math.max(1, Math.floor((0.15 + t * 0.75) * (half - 1)));
        for (let x = half - span; x < half; x++) {
          const isNose = y < h * 0.42 && x >= half - 2;
          setPx(g, x, y, isNose ? cockpitCol : x === half - span ? wingCol : 2);
        }
      }
      // Thruster glow at bottom
      setPx(g, half - 2, h - 2, 3);
      setPx(g, half - 1, h - 2, 3);
    } else {
      // Compact Mecha
      const headH = Math.floor(h * 0.3);
      for (let y = 2; y < 2 + headH; y++) {
        for (let x = half - 3; x < half; x++) setPx(g, x, y, 2);
      }
      setPx(g, half - 2, 2 + Math.floor(headH / 2), cockpitCol);
      setPx(g, half - 1, 2 + Math.floor(headH / 2), cockpitCol);
      // Pauldrons + chest
      for (let y = 2 + headH; y < h - 4; y++) {
        for (let x = half - 5; x < half; x++) {
          setPx(g, x, y, x < half - 3 ? wingCol : y === 2 + headH ? 3 : 2);
        }
      }
      // Legs
      for (let y = h - 4; y < h - 1; y++) {
        setPx(g, half - 4, y, 2);
        setPx(g, half - 3, y, 3);
      }
    }
    mirrorHorizontal(g);
    return g;
  }

  function genItem(w, h, rng, useAccent) {
    const g = makeGrid(w, h);
    const cx = Math.floor(w / 2);
    const cy = Math.floor(h / 2);
    const kind = Math.floor(rng() * 4); // 0: sword, 1: potion, 2: shield, 3: gem
    const accent = useAccent ? 4 : 2;

    if (kind === 0) {
      // Diagonal RPG Sword
      const len = Math.min(w, h) - 4;
      for (let i = 0; i < len; i++) {
        const x = 2 + i;
        const y = h - 3 - i;
        setPx(g, x, y, i > 3 ? 3 : accent);
        if (i > 3 && i < len - 1) setPx(g, x, y + 1, 2);
      }
      // Crossguard
      setPx(g, 4, h - 7, accent);
      setPx(g, 5, h - 6, 3);
      setPx(g, 6, h - 5, accent);
    } else if (kind === 1) {
      // Potion flask
      for (let y = cy - 1; y < h - 2; y++) {
        const r = Math.floor(w * 0.28);
        for (let x = cx - r; x < cx; x++) {
          setPx(g, x, y, y < cy + 1 ? 3 : accent);
        }
      }
      setPx(g, cx - 1, cy - 3, 2);
      setPx(g, cx - 1, cy - 2, 3);
      setPx(g, cx - 2, cy - 4, 3);
      setPx(g, cx - 1, cy - 4, 3);
      mirrorHorizontal(g);
    } else if (kind === 2) {
      // Crest Shield
      for (let y = 3; y < h - 3; y++) {
        const t = (y - 3) / (h - 6);
        const r = Math.max(1, Math.round((1 - Math.max(0, t - 0.5) * 1.4) * (cx - 3)));
        for (let x = cx - r; x < cx; x++) {
          setPx(g, x, y, x === cx - r || y === 3 ? 3 : accent);
        }
      }
      setPx(g, cx - 1, cy, 3);
      mirrorHorizontal(g);
    } else {
      // Crystal Gem
      for (let y = 2; y < h - 2; y++) {
        const dy = Math.abs(y - cy) / (cy - 2);
        const r = Math.max(1, Math.round((1 - dy) * (cx - 3)));
        for (let x = cx - r; x < cx; x++) {
          setPx(g, x, y, y < cy ? 3 : accent);
        }
      }
      mirrorHorizontal(g);
    }
    return g;
  }

  function genProp(w, h, rng, useAccent) {
    const g = makeGrid(w, h);
    const cx = Math.floor(w / 2);
    const kind = Math.floor(rng() * 3); // 0: tree, 1: chest/crate, 2: lantern/crystal
    const acc = useAccent ? 4 : 2;

    if (kind === 0) {
      // Pixel Tree
      for (let y = 2; y < Math.floor(h * 0.68); y++) {
        const r = Math.max(2, Math.floor((cx - 2) * (1 - Math.abs(y - h * 0.35) / (h * 0.5))));
        for (let x = cx - r; x < cx; x++) {
          setPx(g, x, y, y < h * 0.34 ? 3 : 2);
        }
      }
      for (let y = Math.floor(h * 0.68); y < h - 2; y++) {
        setPx(g, cx - 2, y, acc);
        setPx(g, cx - 1, y, acc);
      }
    } else if (kind === 1) {
      // Treasure Chest
      for (let y = Math.floor(h * 0.3); y < h - 2; y++) {
        for (let x = 2; x < cx; x++) {
          const isBand = y === Math.floor(h * 0.52) || x === 3;
          setPx(g, x, y, isBand ? 3 : acc);
        }
      }
      setPx(g, cx - 1, Math.floor(h * 0.52), 3);
    } else {
      // Lantern / Obelisk
      for (let y = 3; y < h - 2; y++) {
        const r = y < 5 || y > h - 5 ? 3 : 2;
        for (let x = cx - r; x < cx; x++) {
          setPx(g, x, y, y >= 6 && y <= h - 6 ? 3 : acc);
        }
      }
    }
    mirrorHorizontal(g);
    return g;
  }

  function renderGridToCanvas(g, palObj, outlineMode) {
    const c = document.createElement('canvas');
    c.width = g.w;
    c.height = g.h;
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(g.w, g.h);
    const p = palObj.colors;
    const a = palObj.accent || palObj.colors;
    const outlineRgb = outlineMode === 'black1px' ? [16, 16, 24] : p[0];

    for (let i = 0; i < g.w * g.h; i++) {
      const v = g.data[i];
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

  const THEME_LABELS = {
    hero: '角色/冒险者',
    monster: '怪物/宠物',
    mecha: '机甲/飞船',
    item: '道具/武器',
    prop: '场景/物件'
  };

  function generateCard(opts) {
    const seedNum = opts.seedNum || Math.floor(Math.random() * 999999);
    const rng = mulberry32(seedNum);
    const themes = ['hero', 'monster', 'mecha', 'item', 'prop'];
    const theme = opts.theme === 'any' ? themes[Math.floor(rng() * themes.length)] : opts.theme;

    let palObj;
    if (opts.paletteMode === 'random_curated') {
      palObj = S.CURATED_PALETTES[Math.floor(rng() * S.CURATED_PALETTES.length)];
    } else if (opts.paletteMode === 'random_harmonious') {
      palObj = S.generateRandomPalette(rng);
    } else {
      palObj = S.CURATED_PALETTES.find((p) => p.id === opts.paletteMode) || S.CURATED_PALETTES[0];
    }

    const w = opts.w || 16;
    const h = opts.h || 16;
    const useAccent = !!opts.dualPalette;

    let g;
    if (theme === 'hero') g = genHero(w, h, rng, useAccent);
    else if (theme === 'monster') g = genMonster(w, h, rng, useAccent);
    else if (theme === 'mecha') g = genMecha(w, h, rng, useAccent);
    else if (theme === 'item') g = genItem(w, h, rng, useAccent);
    else g = genProp(w, h, rng, useAccent);

    applyShading(g, opts.shading);
    applyOutline(g, opts.outline);

    const canvas = renderGridToCanvas(g, palObj, opts.outline);
    return {
      seedNum,
      theme,
      themeLabel: THEME_LABELS[theme] || theme,
      w,
      h,
      outline: opts.outline,
      shading: opts.shading,
      dualPalette: useAccent,
      palette: palObj,
      canvas,
      dataUrl: canvas.toDataURL('image/png')
    };
  }

  // ---- Stage 1 UI Controller ----
  const state = {
    cards: [],
    selectedIdx: -1,
    theme: 'any',
    paletteMode: 'random_curated',
    size: '16x16',
    outline: 'black1px',
    shading: 'flat3',
    dualPalette: false
  };

  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg) {
    if (window.GBCEditorBridge && window.GBCEditorBridge.showToast) {
      window.GBCEditorBridge.showToast(msg);
    }
  }

  function parseSize(sz) {
    const [w, h] = sz.split('x').map((n) => parseInt(n, 10) || 16);
    return { w, h };
  }

  function brainstormBatch() {
    const { w, h } = parseSize(state.size);
    state.cards = [];
    for (let i = 0; i < 12; i++) {
      state.cards.push(
        generateCard({
          theme: state.theme,
          paletteMode: state.paletteMode,
          w,
          h,
          outline: state.outline,
          shading: state.shading,
          dualPalette: state.dualPalette
        })
      );
    }
    state.selectedIdx = 0;
    renderGallery();
    renderInspector();
  }

  function renderGallery() {
    const grid = $('inspGalleryGrid');
    if (!grid) return;
    grid.innerHTML = '';

    state.cards.forEach((card, idx) => {
      const el = document.createElement('div');
      el.className = 'insp-card' + (idx === state.selectedIdx ? ' selected' : '');
      el.innerHTML = `
        <div class="insp-card-preview"></div>
        <div class="insp-card-meta">
          <span class="insp-card-tag">${card.themeLabel}</span>
          <span class="insp-card-seed">#${card.seedNum % 10000}</span>
        </div>
        <div class="insp-card-swatches">
          ${card.palette.colors.map((c) => `<span style="background:${S.rgbToHex(c)}"></span>`).join('')}
        </div>
      `;
      const prev = el.querySelector('.insp-card-preview');
      const disp = document.createElement('canvas');
      const scale = card.h >= 24 ? 4 : 5;
      disp.width = card.w * scale;
      disp.height = card.h * scale;
      const dctx = disp.getContext('2d');
      dctx.imageSmoothingEnabled = false;
      dctx.drawImage(card.canvas, 0, 0, disp.width, disp.height);
      prev.appendChild(disp);

      el.addEventListener('click', () => {
        state.selectedIdx = idx;
        renderGallery();
        renderInspector();
      });
      grid.appendChild(el);
    });
  }

  function renderInspector() {
    const card = state.cards[state.selectedIdx];
    const previewBox = $('inspDetailPreview');
    const swBox = $('inspDetailSwatches');
    const metaEl = $('inspDetailMeta');
    if (!card || !previewBox) return;

    previewBox.innerHTML = '';
    const disp = document.createElement('canvas');
    const scale = card.h >= 24 ? 6 : 8;
    disp.width = card.w * scale;
    disp.height = card.h * scale;
    const dctx = disp.getContext('2d');
    dctx.imageSmoothingEnabled = false;
    dctx.drawImage(card.canvas, 0, 0, disp.width, disp.height);
    previewBox.appendChild(disp);

    metaEl.textContent = `${card.themeLabel} · ${card.w}×${card.h} · ${card.palette.name}`;
    swBox.innerHTML = card.palette.colors
      .map(
        (c) => `
      <div class="insp-sw-pill">
        <span class="insp-sw-dot" style="background:${S.rgbToHex(c)}"></span>
        <span>${S.rgbToHex(c)}</span>
      </div>`
      )
      .join('');
  }

  function lockSelectedAsSeed(goToStudio = false) {
    const card = state.cards[state.selectedIdx];
    if (!card) return;
    S.updateSeed({
      id: card.palette.id,
      name: `${card.palette.name} · ${card.themeLabel}`,
      theme: card.theme,
      outline: card.outline,
      shading: card.shading,
      targetMode: card.h === 24 ? 'obj8x16' : 'obj8x8',
      primaryPalette: card.palette.colors,
      accentPalette: card.palette.accent || card.palette.colors,
      refDataUrl: card.dataUrl,
      refWidth: card.w,
      refHeight: card.h
    });
    if (goToStudio && typeof window.switchStudioStage === 'function') {
      window.switchStudioStage('studio');
      toast('已锁定美学基准并进入「工作台」量产');
    } else {
      toast(`已将「${card.palette.name}」锁定为全局美学基准 (Style Seed)`);
    }
  }

  function sendSelectedToEditor() {
    const card = state.cards[state.selectedIdx];
    if (!card || !window.GBCEditorBridge) return;
    const pals = S.buildGbc8Palettes({
      primaryPalette: card.palette.colors,
      accentPalette: card.palette.accent || card.palette.colors
    });
    window.GBCEditorBridge.importCanvasIntoEditor(card.canvas, {
      assetName: `insp_${card.theme}_${card.seedNum % 1000}`,
      mode: card.h >= 24 ? 'obj8x16' : 'obj8x8',
      canvasPreset: 'native',
      palettes: pals,
      lockPaletteCount: card.dualPalette ? 2 : 1
    });
  }

  // Extract 3-color GBC Style Seed from user-uploaded reference PNG
  function handleCustomRefUpload(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        const tw = Math.min(64, img.width);
        const th = Math.min(64, img.height);
        c.width = tw;
        c.height = th;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, tw, th);
        const id = ctx.getImageData(0, 0, tw, th).data;

        // Collect opaque RGB555 colors by luminance buckets (dark, mid, light)
        const buckets = [[], [], []];
        for (let i = 0; i < id.length; i += 4) {
          if (id[i + 3] < 128) continue;
          const rgb = S.snapRgb([id[i], id[i + 1], id[i + 2]]);
          const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
          if (lum < 85) buckets[0].push(rgb);
          else if (lum < 175) buckets[1].push(rgb);
          else buckets[2].push(rgb);
        }
        const avg = (arr, fallback) => {
          if (!arr.length) return fallback;
          let r = 0, g = 0, b = 0;
          arr.forEach((p) => { r += p[0]; g += p[1]; b += p[2]; });
          return S.snapRgb([r / arr.length, g / arr.length, b / arr.length]);
        };
        const pal = [
          avg(buckets[0], [16, 24, 48]),
          avg(buckets[1], [184, 88, 72]),
          avg(buckets[2], [240, 232, 184])
        ];
        S.updateSeed({
          id: 'custom_ref_' + Date.now(),
          name: file.name.replace(/\.[^.]+$/, ''),
          primaryPalette: pal,
          accentPalette: pal,
          refDataUrl: reader.result,
          refWidth: img.width,
          refHeight: img.height
        });
        toast(`已从参考图提取 RGB555 美学基准：${pal.map(S.rgbToHex).join(' / ')}`);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function init() {
    const selPal = $('inspPaletteMode');
    if (selPal) {
      S.CURATED_PALETTES.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `固定：${p.name}`;
        selPal.appendChild(opt);
      });
      selPal.addEventListener('change', (e) => {
        state.paletteMode = e.target.value;
        brainstormBatch();
      });
    }

    const bind = (id, key, isCheck = false) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', (e) => {
        state[key] = isCheck ? e.target.checked : e.target.value;
        brainstormBatch();
      });
    };

    bind('inspTheme', 'theme');
    bind('inspSize', 'size');
    bind('inspOutline', 'outline');
    bind('inspShading', 'shading');
    bind('inspDualPal', 'dualPalette', true);

    const btnRoll = $('btnInspRoll');
    if (btnRoll) btnRoll.addEventListener('click', brainstormBatch);

    const btnLock = $('btnInspLockSeed');
    if (btnLock) btnLock.addEventListener('click', () => lockSelectedAsSeed(false));

    const btnToStudio = $('btnInspToStudio');
    if (btnToStudio) btnToStudio.addEventListener('click', () => lockSelectedAsSeed(true));

    const btnToEditor = $('btnInspToEditor');
    if (btnToEditor) btnToEditor.addEventListener('click', sendSelectedToEditor);

    const btnImportRef = $('btnInspImportRef');
    const fileRefInput = $('fileInspRefInput');
    if (btnImportRef && fileRefInput) {
      btnImportRef.addEventListener('click', () => fileRefInput.click());
      fileRefInput.addEventListener('change', (e) => {
        if (e.target.files[0]) handleCustomRefUpload(e.target.files[0]);
        e.target.value = '';
      });
    }

    brainstormBatch();
  }

  window.GBCInspiration = { init, brainstormBatch };
})();
