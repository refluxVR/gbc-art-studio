// GBC Art Studio — Shared Style Seed & Cross-Stage Project State
(function () {
  'use strict';

  function snap5(v) {
    return (Math.max(0, Math.min(255, Math.round(v))) >> 3) << 3;
  }

  function snapRgb(rgb) {
    return [snap5(rgb[0]), snap5(rgb[1]), snap5(rgb[2])];
  }

  function rgbToHex(rgb) {
    return (
      '#' +
      rgb
        .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }

  // Curated hardware-authentic RGB555 3-color GBC palettes [dark/outline, mid/primary, light/highlight]
  const CURATED_PALETTES = [
    {
      id: 'poke_gold',
      name: '金银冒险',
      desc: '经典暖红+象牙白+深靛轮廓',
      colors: [[16, 24, 48], [216, 64, 56], [248, 224, 168]],
      accent: [[16, 24, 48], [56, 136, 216], [240, 248, 248]]
    },
    {
      id: 'links_island',
      name: '织梦森绿',
      desc: '翡翠绿+暖米黄+墨绿轮廓',
      colors: [[16, 40, 24], [56, 168, 80], [240, 232, 160]],
      accent: [[24, 32, 48], [208, 128, 56], [248, 240, 216]]
    },
    {
      id: 'cyber_teal',
      name: '霓虹赛博',
      desc: '深紫黑+电光青+冷白高光',
      colors: [[16, 16, 40], [40, 200, 184], [232, 248, 248]],
      accent: [[24, 16, 40], [224, 56, 152], [248, 224, 240]]
    },
    {
      id: 'amber_ruin',
      name: '废土琥珀',
      desc: '焦褐轮廓+锈橙+沙金高光',
      colors: [[32, 24, 16], [200, 112, 40], [248, 216, 128]],
      accent: [[24, 24, 32], [112, 136, 152], [224, 232, 232]]
    },
    {
      id: 'deep_ocean',
      name: '深海幽蓝',
      desc: '海渊蓝黑+钴蓝+泡沫青白',
      colors: [[16, 24, 48], [48, 120, 208], [184, 240, 248]],
      accent: [[24, 24, 48], [232, 144, 80], [248, 240, 200]]
    },
    {
      id: 'dungeon_crimson',
      name: '暗黑地牢',
      desc: '纯黑+血绯+骨白高光',
      colors: [[16, 8, 16], [176, 40, 64], [232, 216, 200]],
      accent: [[16, 16, 24], [128, 104, 168], [224, 224, 240]]
    },
    {
      id: 'pastel_cozy',
      name: '物语粉彩',
      desc: '可可棕+蜜桃粉+奶油白',
      colors: [[48, 32, 32], [232, 128, 136], [248, 240, 216]],
      accent: [[32, 48, 40], [112, 192, 144], [240, 248, 224]]
    },
    {
      id: 'dmg_pocket',
      name: '经典四灰绿',
      desc: 'Game Boy 经典液晶三阶绿',
      colors: [[16, 56, 16], [88, 144, 56], [184, 216, 112]],
      accent: [[16, 56, 16], [48, 96, 48], [152, 184, 88]]
    }
  ];

  // Active Style Seed shared across Stage 1 (Inspiration), Stage 2 (Studio), Stage 3 (Editor)
  const seedState = {
    id: 'poke_gold',
    name: '金银冒险',
    theme: 'hero',
    outline: 'black1px',   // black1px | tinted | none
    shading: 'flat3',      // flat3 | bayer2 | contrast
    targetMode: 'obj8x16', // obj8x16 | obj8x8 | bg8x8 | hybrid8x8
    primaryPalette: CURATED_PALETTES[0].colors.map(snapRgb),
    accentPalette: CURATED_PALETTES[0].accent.map(snapRgb),
    refDataUrl: null,
    refWidth: 0,
    refHeight: 0,
    listeners: []
  };

  function notify() {
    seedState.listeners.forEach((fn) => {
      try {
        fn(getSeed());
      } catch (err) {
        console.error('StyleSeed listener error:', err);
      }
    });
  }

  function getSeed() {
    return {
      id: seedState.id,
      name: seedState.name,
      theme: seedState.theme,
      outline: seedState.outline,
      shading: seedState.shading,
      targetMode: seedState.targetMode,
      primaryPalette: seedState.primaryPalette.map((c) => [...c]),
      accentPalette: seedState.accentPalette.map((c) => [...c]),
      refDataUrl: seedState.refDataUrl,
      refWidth: seedState.refWidth,
      refHeight: seedState.refHeight
    };
  }

  function updateSeed(patch) {
    if (patch.id !== undefined) seedState.id = patch.id;
    if (patch.name !== undefined) seedState.name = patch.name;
    if (patch.theme !== undefined) seedState.theme = patch.theme;
    if (patch.outline !== undefined) seedState.outline = patch.outline;
    if (patch.shading !== undefined) seedState.shading = patch.shading;
    if (patch.targetMode !== undefined) seedState.targetMode = patch.targetMode;
    if (patch.primaryPalette) seedState.primaryPalette = patch.primaryPalette.map(snapRgb);
    if (patch.accentPalette) seedState.accentPalette = patch.accentPalette.map(snapRgb);
    if (patch.refDataUrl !== undefined) seedState.refDataUrl = patch.refDataUrl;
    if (patch.refWidth !== undefined) seedState.refWidth = patch.refWidth;
    if (patch.refHeight !== undefined) seedState.refHeight = patch.refHeight;
    notify();
  }

  function subscribe(fn) {
    seedState.listeners.push(fn);
    return () => {
      const idx = seedState.listeners.indexOf(fn);
      if (idx >= 0) seedState.listeners.splice(idx, 1);
    };
  }

  // Generate a random harmonious RGB555 3-color + accent palette
  function generateRandomPalette(rng) {
    const r = rng || Math.random;
    const h = r() * 360;
    const h2 = (h + 135 + r() * 90) % 360;

    function hslToRgb555(hue, sat, lit) {
      const c = (1 - Math.abs(2 * lit - 1)) * sat;
      const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
      const m = lit - c / 2;
      let rr = 0, gg = 0, bb = 0;
      if (hue < 60) [rr, gg, bb] = [c, x, 0];
      else if (hue < 120) [rr, gg, bb] = [x, c, 0];
      else if (hue < 180) [rr, gg, bb] = [0, c, x];
      else if (hue < 240) [rr, gg, bb] = [0, x, c];
      else if (hue < 300) [rr, gg, bb] = [x, 0, c];
      else [rr, gg, bb] = [c, 0, x];
      return snapRgb([(rr + m) * 255, (gg + m) * 255, (bb + m) * 255]);
    }

    const dark = hslToRgb555((h + 240) % 360, 0.35 + r() * 0.25, 0.08 + r() * 0.06);
    const mid = hslToRgb555(h, 0.58 + r() * 0.3, 0.45 + r() * 0.12);
    const light = hslToRgb555((h + 30) % 360, 0.45 + r() * 0.35, 0.82 + r() * 0.12);

    const accMid = hslToRgb555(h2, 0.55 + r() * 0.3, 0.48 + r() * 0.12);
    const accLight = hslToRgb555((h2 + 20) % 360, 0.4 + r() * 0.3, 0.86 + r() * 0.1);

    return {
      id: 'rand_' + Math.floor(r() * 99999),
      name: '随机灵感色板',
      desc: `${rgbToHex(dark)} · ${rgbToHex(mid)} · ${rgbToHex(light)}`,
      colors: [dark, mid, light],
      accent: [dark, accMid, accLight]
    };
  }

  // Build 8-palette GBC bank from current Style Seed (P0=primary, P1=accent, P2..P7 derived variants)
  function buildGbc8Palettes(seed) {
    const s = seed || getSeed();
    const p0 = s.primaryPalette.map(snapRgb);
    const p1 = s.accentPalette.map(snapRgb);
    const dark = p0[0];
    const mix = (a, b, t) => snapRgb([
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ]);
    return [
      p0,
      p1,
      [dark, mix(p0[1], p1[1], 0.5), p0[2]],
      [dark, mix(p0[1], dark, 0.35), mix(p0[1], p0[2], 0.55)],
      [dark, mix(p1[1], dark, 0.35), mix(p1[1], p1[2], 0.55)],
      [dark, snapRgb([128, 128, 136]), snapRgb([232, 232, 240])],
      [dark, mix(p0[1], [248, 224, 144], 0.4), snapRgb([248, 240, 200])],
      [dark, mix(p1[1], [160, 232, 200], 0.4), snapRgb([240, 248, 248])]
    ];
  }

  // Export Palette-Anchored Style Card (with 3 color swatches on top + scaled reference) for external AI tools
  function renderStyleSeedCard(seed, scale = 12) {
    const s = seed || getSeed();
    const pad = 16;
    const swH = 36;
    const c = document.createElement('canvas');
    const baseW = Math.max(16, s.refWidth || 16);
    const baseH = Math.max(16, s.refHeight || 16);
    const w = Math.max(256, baseW * scale + pad * 2);
    const h = swH + 28 + baseH * scale + pad * 2;
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FF00FF';
    ctx.fillRect(0, 0, w, h);

    // Top swatch bar (black background strip so AI sees exact 3 colors clearly)
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, w, swH + 20);
    const cols = s.primaryPalette;
    const swW = Math.floor((w - pad * 2 - 12) / cols.length);
    cols.forEach((rgb, i) => {
      const x = pad + i * (swW + 6);
      ctx.fillStyle = rgbToHex(rgb);
      ctx.fillRect(x, 8, swW, swH - 8);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, 8.5, swW - 1, swH - 9);
      ctx.fillStyle = '#e5e9f0';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(rgbToHex(rgb), x + 4, swH + 14);
    });
    return { canvas: c, topOffset: swH + 20 };
  }

  window.GBCStyleSeed = {
    CURATED_PALETTES,
    snap5,
    snapRgb,
    rgbToHex,
    getSeed,
    updateSeed,
    subscribe,
    generateRandomPalette,
    buildGbc8Palettes,
    renderStyleSeedCard
  };
})();
