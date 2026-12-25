// GBC Art Studio — Interactive Workbench Controller
(function () {
  'use strict';

  const E = window.GBCEngine;

  const state = {
    assetName: 'DEMO-GBC',
    rawImage: null,       // HTMLImageElement of source
    srcImageData: null,   // Fitted to target canvas size
    srcAnalysis: null,    // Output of E.analyzeSourceImage
    focusMask: null,      // Float32Array(w*h)

    // Hardware & Solver Settings
    mode: 'obj8x16',
    canvasPreset: '80x48',
    customW: 80,
    customH: 48,
    offsetX: 0,
    offsetY: 0,
    sheetMode: false,
    sheetFrameW: 24,
    sheetFrameH: 24,
    featureBoost: 1.2,
    seamWeight: 0.8,
    dither: 'clean',
    useSharedDark: true,
    despeckle: true,
    autoOverlays: 0,

    // Palette & Tile Overrides
    palettes: null,
    lockedPalettes: new Array(8).fill(false),
    lockedTiles: {},      // "tc,tr" -> palIdx
    manualOverlays: [],   // [{x,y,w,h,palIdx}]

    // Current Result & Manual Pixel Edits
    result: null,
    undoStack: [],
    redoStack: [],

    // UI & Viewport State
    tool: 'inspect',
    viewMode: 'split',    // split | side | edit | grid | vsbad
    zoom: 6,
    showGrid: true,
    showLabels: false,
    showHeatmap: false,
    lcdSim: false,
    splitRatio: 0.5,
    selectedPal: 0,
    selectedSlot: 0,      // -1 transparent, 0..colsPerPal-1
    isPointerDown: false,
    pointerBtn: 0
  };

  // ---- DOM References ----
  const $ = (id) => document.getElementById(id);
  const canvas = $('mainCanvas');
  const ctx = canvas.getContext('2d');
  const splitHandle = $('splitHandle');

  const TOOL_DESCS = {
    inspect: '拖动绿色中线对比原图与 GBC 结果；切换到「重点保护」涂抹眼睛与嘴巴后再点优化，可显著保留人物神态。',
    pencil: '左键用右侧选中的色槽修补像素（自动锁定在当前 Tile 合法色盘内，100% 合规）；右键擦除为透明。',
    eyedropper: '点击画布任意像素，快速定位并选中该 Tile 的色盘与对应色槽。',
    tilepal: '左键点击任意 Tile 强制指定并锁定为右侧选中的色盘 (P0–P7)；右键解锁该 Tile。',
    focus: '左键在人物眼睛、嘴部、高光处涂抹橙色保护区，右键擦除；涂完后点击「智能优化」生效。',
    overlay: '左键在当前位置放置一个补色叠加 OBJ 精灵（使用右侧选中的色盘）；右键移除叠加精灵。'
  };

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ---- Image Loading & Canvas Fitting ----

  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  function getTargetDimensions(rawImg) {
    if (state.canvasPreset === 'native') {
      return { w: rawImg.width, h: rawImg.height };
    }
    if (state.canvasPreset === '80x48') return { w: 80, h: 48 };
    if (state.canvasPreset === '72x48') return { w: 72, h: 48 };
    if (state.canvasPreset === '64x48') return { w: 64, h: 48 };
    if (state.canvasPreset === '160x144') return { w: 160, h: 144 };
    return {
      w: Math.max(8, Math.min(512, parseInt(state.customW, 10) || rawImg.width)),
      h: Math.max(8, Math.min(512, parseInt(state.customH, 10) || rawImg.height))
    };
  }

  function fitImageToCanvas(img, targetW, targetH) {
    const off = document.createElement('canvas');
    off.width = targetW;
    off.height = targetH;
    const octx = off.getContext('2d');
    octx.imageSmoothingEnabled = false;
    octx.clearRect(0, 0, targetW, targetH);

    // If image is close to target size, bottom-center align cleanly without blurry scaling
    if (img.width <= targetW + 2 && img.height <= targetH + 2) {
      const dx = Math.floor((targetW - img.width) / 2);
      const dy = targetH - img.height;
      octx.drawImage(img, dx, dy);
    } else {
      // Nearest-neighbor contain fit
      const scale = Math.min(targetW / img.width, targetH / img.height);
      const dw = Math.max(1, Math.round(img.width * scale));
      const dh = Math.max(1, Math.round(img.height * scale));
      const dx = Math.floor((targetW - dw) / 2);
      const dy = Math.floor((targetH - dh) / 2);
      octx.drawImage(img, dx, dy, dw, dh);
    }
    return octx.getImageData(0, 0, targetW, targetH);
  }

  function rebuildSourceData(resetFocus = false) {
    if (!state.rawImage) return;
    const { w, h } = getTargetDimensions(state.rawImage);
    state.srcImageData = fitImageToCanvas(state.rawImage, w, h);
    state.srcAnalysis = E.analyzeSourceImage(state.srcImageData);
    if (resetFocus || !state.focusMask || state.focusMask.length !== w * h) {
      state.focusMask = new Float32Array(w * h);
    }
    $('stSize').textContent = `${w}×${h}`;
  }

  // ---- Undo / Redo ----

  function pushUndo() {
    if (!state.result) return;
    state.undoStack.push({
      rgba: new Uint8ClampedArray(state.result.rgba),
      indices: new Int8Array(state.result.indices),
      tileAssign: state.result.tileAssign.slice(),
      palettes: state.result.palettes.map((p) => p.map((c) => [...c])),
      lockedTiles: { ...state.lockedTiles },
      manualOverlays: state.manualOverlays.map((o) => ({ ...o }))
    });
    if (state.undoStack.length > 35) state.undoStack.shift();
    state.redoStack.length = 0;
  }

  function applySnapshot(snap) {
    if (!state.result) return;
    state.result.rgba.set(snap.rgba);
    state.result.indices.set(snap.indices);
    state.result.tileAssign = snap.tileAssign.slice();
    state.result.palettes = snap.palettes.map((p) => p.map((c) => [...c]));
    state.palettes = state.result.palettes.map((p) => p.map((c) => [...c]));
    state.lockedTiles = { ...snap.lockedTiles };
    state.manualOverlays = snap.manualOverlays.map((o) => ({ ...o }));
    renderAll();
  }

  function undo() {
    if (!state.undoStack.length) return;
    const cur = {
      rgba: new Uint8ClampedArray(state.result.rgba),
      indices: new Int8Array(state.result.indices),
      tileAssign: state.result.tileAssign.slice(),
      palettes: state.result.palettes.map((p) => p.map((c) => [...c])),
      lockedTiles: { ...state.lockedTiles },
      manualOverlays: state.manualOverlays.map((o) => ({ ...o }))
    };
    state.redoStack.push(cur);
    applySnapshot(state.undoStack.pop());
    showToast('已撤销');
  }

  function redo() {
    if (!state.redoStack.length) return;
    const cur = {
      rgba: new Uint8ClampedArray(state.result.rgba),
      indices: new Int8Array(state.result.indices),
      tileAssign: state.result.tileAssign.slice(),
      palettes: state.result.palettes.map((p) => p.map((c) => [...c])),
      lockedTiles: { ...state.lockedTiles },
      manualOverlays: state.manualOverlays.map((o) => ({ ...o }))
    };
    state.undoStack.push(cur);
    applySnapshot(state.redoStack.pop());
    showToast('已重做');
  }

  // ---- Run Optimization ----

  function runOptimize(saveUndo = true) {
    if (!state.srcAnalysis) return;
    if (saveUndo && state.result) pushUndo();

    const res = E.optimizeGBC(state.srcAnalysis, {
      mode: state.mode,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      numPalettes: 8,
      focusMask: state.focusMask,
      featureBoost: state.featureBoost,
      seamWeight: state.seamWeight,
      useSharedDark: state.useSharedDark,
      sharedDark: state.srcAnalysis.sharedDark,
      lockedPalettes: state.lockedPalettes,
      palettes: state.palettes,
      lockedTiles: state.lockedTiles,
      dither: state.dither,
      despeckle: state.despeckle,
      autoOverlays: state.autoOverlays,
      manualOverlays: state.manualOverlays
    });

    res.width = state.srcAnalysis.w;
    res.height = state.srcAnalysis.h;
    state.result = res;
    state.palettes = res.palettes.map((p) => p.map((c) => [...c]));
    renderAll();
  }

  // Live repaint when user edits a palette color in RGB555 sliders (instant feedback)
  function repaintFromCurrentIndices() {
    const res = state.result;
    if (!res) return;
    const mode = E.MODES[res.mode];
    const w = res.width;
    const h = res.height;
    for (let i = 0; i < w * h; i++) {
      const ci = res.indices[i];
      if (ci < 0) {
        res.rgba[i * 4 + 3] = 0;
        continue;
      }
      const ti = res.tileMapPerPx[i];
      if (ti < 0) continue;
      const pi = res.tileAssign[ti];
      const rgb = res.palettes[pi][Math.min(ci, mode.colsPerPal - 1)];
      res.rgba[i * 4] = rgb[0];
      res.rgba[i * 4 + 1] = rgb[1];
      res.rgba[i * 4 + 2] = rgb[2];
      res.rgba[i * 4 + 3] = 255;
    }
    renderCanvas();
  }

  // ---- Canvas Rendering ----

  function putBufferScaled(targetCtx, rgba, w, h, destX, destY, scale, lcdSim) {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext('2d');
    const imgData = tctx.createImageData(w, h);
    if (lcdSim) {
      for (let i = 0; i < w * h; i++) {
        const a = rgba[i * 4 + 3];
        if (a < 128) continue;
        const [r, g, b] = E.gbcLcdSimulate(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
        imgData.data[i * 4] = r;
        imgData.data[i * 4 + 1] = g;
        imgData.data[i * 4 + 2] = b;
        imgData.data[i * 4 + 3] = 255;
      }
    } else {
      imgData.data.set(rgba);
    }
    tctx.putImageData(imgData, 0, 0);
    targetCtx.imageSmoothingEnabled = false;
    targetCtx.drawImage(tmp, destX, destY, w * scale, h * scale);
  }

  function drawOverlaysOnRect(oxPx, oyPx, scale) {
    const res = state.result;
    if (!res) return;
    const mode = E.MODES[res.mode];
    const w = res.width;
    const h = res.height;

    // Focus mask overlay (when using focus tool or mask has values)
    if (state.focusMask && (state.tool === 'focus')) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const fv = state.focusMask[y * w + x];
          if (fv > 0.05) {
            ctx.fillStyle = `rgba(245, 158, 11, ${Math.min(0.65, fv * 0.14)})`;
            ctx.fillRect(oxPx + x * scale, oyPx + y * scale, scale, scale);
          }
        }
      }
    }

    // Conflict heatmap
    if (state.showHeatmap) {
      for (let tr = 0; tr < res.rows; tr++) {
        for (let tc = 0; tc < res.cols; tc++) {
          const ti = tr * res.cols + tc;
          const err = res.stats.tileErrors[ti] || 0;
          if (err > 0.035) {
            const alpha = Math.min(0.55, (err - 0.03) * 3.2);
            ctx.fillStyle = `rgba(239, 68, 68, ${alpha})`;
            const rx = oxPx + (tc * mode.tw - res.ox) * scale;
            const ry = oyPx + (tr * mode.th - res.oy) * scale;
            ctx.fillRect(rx, ry, mode.tw * scale, mode.th * scale);
          }
        }
      }
    }

    // Tile Grid
    if (state.showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      for (let tr = 0; tr < res.rows; tr++) {
        for (let tc = 0; tc < res.cols; tc++) {
          const rx = oxPx + (tc * mode.tw - res.ox) * scale;
          const ry = oyPx + (tr * mode.th - res.oy) * scale;
          ctx.strokeRect(rx + 0.5, ry + 0.5, mode.tw * scale, mode.th * scale);
          if (state.lockedTiles[`${tc},${tr}`] !== undefined) {
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
            ctx.strokeRect(rx + 1.5, ry + 1.5, mode.tw * scale - 2, mode.th * scale - 2);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
          }
        }
      }
      ctx.restore();
    }

    // Palette Labels
    if (state.showLabels && scale >= 4) {
      ctx.save();
      ctx.font = 'bold 10px ui-monospace, monospace';
      for (let tr = 0; tr < res.rows; tr++) {
        for (let tc = 0; tc < res.cols; tc++) {
          const ti = tr * res.cols + tc;
          const rx = oxPx + (tc * mode.tw - res.ox) * scale;
          const ry = oyPx + (tr * mode.th - res.oy) * scale;
          if (rx + mode.tw * scale < oxPx || ry + mode.th * scale < oyPx) continue;
          const locked = state.lockedTiles[`${tc},${tr}`] !== undefined;
          ctx.fillStyle = locked ? 'rgba(245, 158, 11, 0.88)' : 'rgba(12, 16, 24, 0.76)';
          ctx.fillRect(rx + 2, ry + 2, 20, 12);
          ctx.fillStyle = locked ? '#111' : '#e2e8f0';
          ctx.fillText(`P${res.tileAssign[ti]}`, rx + 4, ry + 11);
        }
      }
      ctx.restore();
    }

    // Sprite Sheet Frame Dividers
    if (state.sheetMode && state.sheetFrameW >= 8 && state.sheetFrameH >= 8) {
      ctx.save();
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.82)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      const fw = state.sheetFrameW;
      const fh = state.sheetFrameH;
      for (let fx = 0; fx <= res.width; fx += fw) {
        ctx.beginPath();
        ctx.moveTo(oxPx + fx * scale + 0.5, oyPx);
        ctx.lineTo(oxPx + fx * scale + 0.5, oyPx + res.height * scale);
        ctx.stroke();
      }
      for (let fy = 0; fy <= res.height; fy += fh) {
        ctx.beginPath();
        ctx.moveTo(oxPx, oyPx + fy * scale + 0.5);
        ctx.lineTo(oxPx + res.width * scale, oyPx + fy * scale + 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (scale >= 3) {
        ctx.font = 'bold 10px ui-monospace, monospace';
        let fi = 0;
        for (let fy = 0; fy + fh <= res.height; fy += fh) {
          for (let fx = 0; fx + fw <= res.width; fx += fw) {
            const lx = oxPx + fx * scale + 3;
            const ly = oyPx + fy * scale + 12;
            ctx.fillStyle = 'rgba(9, 19, 20, 0.8)';
            ctx.fillRect(lx - 1, ly - 10, 22, 12);
            ctx.fillStyle = '#2dd4bf';
            ctx.fillText(`F${fi}`, lx + 1, ly);
            fi++;
          }
        }
      }
      ctx.restore();
    }

    // Accent Overlay OBJ Boxes
    if (res.overlays && res.overlays.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 2]);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      for (const ov of res.overlays) {
        ctx.strokeRect(oxPx + ov.x * scale + 1, oyPx + ov.y * scale + 1, ov.w * scale - 2, ov.h * scale - 2);
      }
      ctx.restore();
    }
  }

  function renderCanvas() {
    const res = state.result;
    if (!res || !state.srcImageData) return;
    const w = res.width;
    const h = res.height;
    const z = state.zoom;

    splitHandle.style.display = 'none';

    if (state.viewMode === 'grid') {
      const gridCanvas = E.renderAnnotatedGridCanvas(res, state.assetName, state.lcdSim);
      canvas.width = gridCanvas.width;
      canvas.height = gridCanvas.height;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(gridCanvas, 0, 0);
      return;
    }

    if (state.viewMode === 'side') {
      const gap = 16;
      const headH = 22;
      const availW = Math.max(320, $('stageArea').clientWidth - 56);
      const fitZ = Math.max(2, Math.min(z, Math.floor((availW - gap) / (w * 2))));
      state._sideZoom = fitZ;
      canvas.width = w * fitZ * 2 + gap;
      canvas.height = h * fitZ + headH;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#181c23';
      ctx.fillRect(0, 0, canvas.width, headH);
      ctx.fillStyle = '#9aa4b5';
      ctx.font = '600 11px ui-monospace, monospace';

      ctx.fillText('原图参考 (Source)', 6, 15);
      ctx.fillStyle = '#2dd4bf';
      ctx.fillText(`GBC Art Studio (${E.MODES[res.mode].label})`, w * fitZ + gap + 6, 15);

      putBufferScaled(ctx, state.srcImageData.data, w, h, 0, headH, fitZ, false);
      putBufferScaled(ctx, res.rgba, w, h, w * fitZ + gap, headH, fitZ, state.lcdSim);
      drawOverlaysOnRect(w * fitZ + gap, headH, fitZ);
      return;
    }

    // Split or Edit view
    canvas.width = w * z;
    canvas.height = h * z;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (state.viewMode === 'split') {
      const splitX = Math.round(canvas.width * state.splitRatio);
      // Left: Original
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvas.height);
      ctx.clip();
      putBufferScaled(ctx, state.srcImageData.data, w, h, 0, 0, z, false);
      ctx.restore();

      // Right: GBC Output
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, canvas.width - splitX, canvas.height);
      ctx.clip();
      putBufferScaled(ctx, res.rgba, w, h, 0, 0, z, state.lcdSim);
      drawOverlaysOnRect(0, 0, z);
      ctx.restore();

      splitHandle.style.display = 'block';
      splitHandle.style.left = `${splitX}px`;
    } else {
      putBufferScaled(ctx, res.rgba, w, h, 0, 0, z, state.lcdSim);
      drawOverlaysOnRect(0, 0, z);
    }
  }

  // ---- Right Dock UI Rendering ----

  function renderHardwareStats() {
    const res = state.result;
    if (!res) return;
    const s = res.stats;
    const mode = E.MODES[res.mode];

    $('hwModeBadge').textContent = state.sheetMode ? `${mode.label} · 精灵表` : mode.label;
    $('hwFidelity').textContent = `${s.fidelityPct}%`;
    $('hwUnique').textContent = `${s.unique8x8Tiles}`;
    $('stFidelity').textContent = `还原度: ${s.fidelityPct}%`;

    const oamLbl = $('cardOam').querySelector('.hw-stat-label');
    const scanLbl = $('cardScanline').querySelector('.hw-stat-label');

    if (mode.transparent) {
      if (state.sheetMode && E.analyzeSpriteSheetFrames) {
        const fs = E.analyzeSpriteSheetFrames(res, state.sheetFrameW, state.sheetFrameH);
        if (oamLbl) oamLbl.textContent = `单帧最高 OAM (${fs.frameCount}帧)`;
        if (scanLbl) scanLbl.textContent = '单帧最高行 OBJ';
        $('hwOam').textContent = `${fs.maxFrameOam} / ${mode.maxOam}`;
        $('hwScanline').textContent = `${fs.maxFrameScanline} / ${mode.maxPerScanline}`;
        $('stScanline').textContent = `单帧OBJ: ${fs.maxFrameScanline}/${mode.maxPerScanline} (${fs.frameCount}帧)`;
        $('cardOam').classList.toggle('alert', fs.oamExceeded);
        $('cardScanline').classList.toggle('alert', fs.scanlineExceeded);
        $('stScanline').className = fs.scanlineExceeded ? 'status-err' : 'status-ok';
      } else {
        if (oamLbl) oamLbl.textContent = 'OAM 精灵数';
        if (scanLbl) scanLbl.textContent = '单行最高 OBJ';
        $('hwOam').textContent = `${s.totalOam} / ${mode.maxOam}`;
        $('hwScanline').textContent = `${s.maxPerScanline} / ${mode.maxPerScanline}`;
        $('stScanline').textContent = `单行OBJ: ${s.maxPerScanline}/${mode.maxPerScanline}`;
        $('cardOam').classList.toggle('alert', s.oamExceeded);
        $('cardScanline').classList.toggle('alert', s.scanlineExceeded);
        $('stScanline').className = s.scanlineExceeded ? 'status-err' : 'status-ok';
      }
    } else {
      if (oamLbl) oamLbl.textContent = 'OAM 精灵数';
      if (scanLbl) scanLbl.textContent = '单行最高 OBJ';
      $('hwOam').textContent = 'BG 层 (无限制)';
      $('hwScanline').textContent = 'BG 层 (无限制)';
      $('stScanline').textContent = 'BG 模式 (4色/Tile)';
      $('cardOam').classList.remove('alert');
      $('cardScanline').classList.remove('alert');
      $('stScanline').className = 'status-ok';
    }
  }

  function renderPaletteRack() {
    const list = $('paletteList');
    const res = state.result;
    if (!res) return;
    const mode = E.MODES[res.mode];
    list.innerHTML = '';

    for (let p = 0; p < 8; p++) {
      const row = document.createElement('div');
      row.className = 'pal-row' + (state.selectedPal === p ? ' selected' : '');

      const idEl = document.createElement('span');
      idEl.className = 'pal-id';
      idEl.textContent = `P${p}`;
      row.appendChild(idEl);

      const swWrap = document.createElement('div');
      swWrap.className = 'pal-swatches';

      if (mode.transparent) {
        const trSw = document.createElement('div');
        trSw.className = 'swatch swatch-trans' + (state.selectedPal === p && state.selectedSlot === -1 ? ' active-swatch' : '');
        trSw.title = '透明 (Index 0)';
        trSw.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedPal = p;
          state.selectedSlot = -1;
          renderPaletteRack();
          renderRgb555Editor();
        });
        swWrap.appendChild(trSw);
      }

      const pal = res.palettes[p];
      for (let c = 0; c < mode.colsPerPal; c++) {
        const sw = document.createElement('div');
        sw.className = 'swatch' + (state.selectedPal === p && state.selectedSlot === c ? ' active-swatch' : '');
        sw.style.background = E.rgbToHex(pal[c]);
        sw.title = `P${p}-${c + (mode.transparent ? 1 : 0)} ${E.rgbToHex(pal[c])}`;
        sw.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedPal = p;
          state.selectedSlot = c;
          renderPaletteRack();
          renderRgb555Editor();
        });
        swWrap.appendChild(sw);
      }
      row.appendChild(swWrap);

      const meta = document.createElement('div');
      meta.className = 'pal-meta';

      const cnt = document.createElement('span');
      cnt.className = 'pal-count';
      cnt.textContent = `${res.stats.palUsage[p]}t`;
      cnt.title = `当前被 ${res.stats.palUsage[p]} 个 Tile 使用`;
      meta.appendChild(cnt);

      const lockBtn = document.createElement('button');
      lockBtn.className = 'lock-btn' + (state.lockedPalettes[p] ? ' locked' : '');
      lockBtn.textContent = state.lockedPalettes[p] ? '🔒' : '🔓';
      lockBtn.title = state.lockedPalettes[p] ? '已锁定（优化时保持不变）' : '点击锁定此色盘';
      lockBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.lockedPalettes[p] = !state.lockedPalettes[p];
        renderPaletteRack();
      });
      meta.appendChild(lockBtn);

      row.appendChild(meta);

      row.addEventListener('click', () => {
        state.selectedPal = p;
        if (state.selectedSlot >= mode.colsPerPal) state.selectedSlot = 0;
        renderPaletteRack();
        renderRgb555Editor();
      });

      list.appendChild(row);
    }
  }

  function renderRgb555Editor() {
    const res = state.result;
    if (!res) return;
    const mode = E.MODES[res.mode];
    const p = state.selectedPal;
    const s = Math.max(0, Math.min(state.selectedSlot, mode.colsPerPal - 1));
    const rgb = res.palettes[p][s];

    const r5 = E.to5Bit(rgb[0]);
    const g5 = E.to5Bit(rgb[1]);
    const b5 = E.to5Bit(rgb[2]);
    const hex = E.rgbToHex(rgb);
    const word = E.rgbToGbcWord(rgb).toString(16).padStart(4, '0').toUpperCase();

    $('editSlotLabel').textContent = `P${p} · 色槽 ${s + (mode.transparent ? 1 : 0)}`;
    $('rgbChip').style.background = hex;
    $('rgbHex').textContent = hex;
    $('rgbWord').textContent = `GBC: 0x${word} (${r5}, ${g5}, ${b5})`;
    $('slR5').value = r5;
    $('slG5').value = g5;
    $('slB5').value = b5;
    $('valR5').textContent = r5;
    $('valG5').textContent = g5;
    $('valB5').textContent = b5;
  }

  function renderAll() {
    renderHardwareStats();
    renderPaletteRack();
    renderRgb555Editor();
    renderCanvas();
  }

  // ---- Canvas Pointer Interactions ----

  function canvasEventToPixel(e) {
    const res = state.result;
    if (!res) return null;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const z = state.zoom;

    let px, py;
    if (state.viewMode === 'side' || state.viewMode === 'vsbad') {
      const fz = state._sideZoom || z;
      const gap = 16;
      const headH = 22;
      const rightStart = res.width * fz + gap;
      if (cx >= rightStart && cy >= headH) {
        px = Math.floor((cx - rightStart) / fz);
        py = Math.floor((cy - headH) / fz);
      } else {
        return null;
      }
    } else if (state.viewMode === 'grid') {
      return null;
    } else {
      px = Math.floor(cx / z);
      py = Math.floor(cy / z);
    }

    if (px < 0 || px >= res.width || py < 0 || py >= res.height) return null;
    const mode = E.MODES[res.mode];
    const tc = Math.floor((px + res.ox) / mode.tw);
    const tr = Math.floor((py + res.oy) / mode.th);
    const ti = tr * res.cols + tc;
    return { x: px, y: py, tc, tr, ti, cx, cy };
  }

  function applyToolAt(info, isRightClick) {
    const res = state.result;
    if (!res || !info) return;
    const mode = E.MODES[res.mode];
    const { x, y, tc, tr, ti } = info;
    const idx = y * res.width + x;

    if (state.tool === 'pencil') {
      const pi = res.tileAssign[ti];
      if (isRightClick || state.selectedSlot < 0) {
        if (mode.transparent) {
          res.indices[idx] = -1;
          res.rgba[idx * 4 + 3] = 0;
        }
      } else {
        // Constrain strictly to THIS tile's active palette!
        const slot = Math.min(state.selectedSlot, mode.colsPerPal - 1);
        const rgb = res.palettes[pi][slot];
        res.indices[idx] = slot;
        res.rgba[idx * 4] = rgb[0];
        res.rgba[idx * 4 + 1] = rgb[1];
        res.rgba[idx * 4 + 2] = rgb[2];
        res.rgba[idx * 4 + 3] = 255;
      }
      renderCanvas();
    } else if (state.tool === 'eyedropper') {
      const pi = res.tileAssign[ti];
      const ci = res.indices[idx];
      state.selectedPal = pi;
      state.selectedSlot = ci >= 0 ? ci : -1;
      renderPaletteRack();
      renderRgb555Editor();
      showToast(`已吸取 P${pi} 色槽 ${ci >= 0 ? ci + (mode.transparent ? 1 : 0) : '透明'}`);
    } else if (state.tool === 'tilepal') {
      const key = `${tc},${tr}`;
      if (isRightClick) {
        delete state.lockedTiles[key];
        showToast(`已解锁 Tile (${tc},${tr})`);
      } else {
        state.lockedTiles[key] = state.selectedPal;
        showToast(`已锁定 Tile (${tc},${tr}) -> P${state.selectedPal}`);
      }
      runOptimize(false);
    } else if (state.tool === 'focus') {
      // Paint soft 3x3 brush on focusMask
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= res.width || ny < 0 || ny >= res.height) continue;
          const ni = ny * res.width + nx;
          if (isRightClick) {
            state.focusMask[ni] = 0;
          } else {
            state.focusMask[ni] = Math.min(6, state.focusMask[ni] + (dx === 0 && dy === 0 ? 1.8 : 0.9));
          }
        }
      }
      renderCanvas();
    } else if (state.tool === 'overlay') {
      if (!mode.transparent) {
        showToast('BG 模式无需叠加精灵（每个 8×8 Tile 已有 4 色）');
        return;
      }
      if (isRightClick) {
        const before = state.manualOverlays.length;
        state.manualOverlays = state.manualOverlays.filter(
          (ov) => !(x >= ov.x && x < ov.x + ov.w && y >= ov.y && y < ov.y + ov.h)
        );
        if (state.manualOverlays.length < before) {
          runOptimize(false);
          showToast('已移除叠加精灵');
        }
      } else {
        const ox = Math.max(0, Math.min(res.width - mode.tw, x - Math.floor(mode.tw / 2)));
        const oy = Math.max(0, Math.min(res.height - mode.th, y - Math.floor(mode.th / 2)));
        state.manualOverlays.push({ x: ox, y: oy, w: mode.tw, h: mode.th, palIdx: state.selectedPal });
        runOptimize(false);
        showToast(`已添加叠加补色 OBJ (P${state.selectedPal})`);
      }
    }
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    state.isPointerDown = true;
    state.pointerBtn = e.button;
    canvas.setPointerCapture(e.pointerId);

    if (state.tool === 'inspect' && state.viewMode === 'split') {
      const rect = canvas.getBoundingClientRect();
      state.splitRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      renderCanvas();
      return;
    }

    const info = canvasEventToPixel(e);
    if (!info) return;
    if (state.tool === 'pencil' || state.tool === 'tilepal' || state.tool === 'overlay') {
      pushUndo();
    }
    applyToolAt(info, e.button === 2);
  });

  canvas.addEventListener('pointermove', (e) => {
    const info = canvasEventToPixel(e);
    if (info && state.result) {
      const pi = state.result.tileAssign[info.ti];
      $('stCoord').textContent = `XY: ${info.x},${info.y}`;
      $('stTile').textContent = `Tile: (${info.tc},${info.tr})`;
      $('stPal').textContent = `Palette: P${pi}`;
    }

    if (!state.isPointerDown) return;
    if (state.tool === 'inspect' && state.viewMode === 'split') {
      const rect = canvas.getBoundingClientRect();
      state.splitRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      renderCanvas();
      return;
    }
    if (state.tool === 'pencil' || state.tool === 'focus') {
      applyToolAt(info, state.pointerBtn === 2);
    }
  });

  canvas.addEventListener('pointerup', () => {
    state.isPointerDown = false;
  });

  // ---- File Import & Drag-Drop ----

  async function handleImageFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImageFromUrl(url);
      state.assetName = file.name.replace(/\.[^.]+$/, '');
      state.rawImage = img;
      state.canvasPreset = 'native';
      $('canvasSizePreset').value = 'native';
      $('customSizeRow').style.display = 'none';
      state.lockedTiles = {};
      state.manualOverlays = [];
      state.offsetX = 0;
      state.offsetY = 0;
      $('offsetX').value = 0;
      $('offsetY').value = 0;
      rebuildSourceData(true);
      runOptimize(false);
      showToast(`已导入 ${file.name} (${img.width}×${img.height})`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function handleGplFile(file) {
    const text = await file.text();
    const mode = E.MODES[state.mode];
    state.palettes = E.parseGpl(text, mode.colsPerPal);
    state.lockedPalettes = new Array(8).fill(true);
    runOptimize(true);
    showToast(`已导入色盘 ${file.name}（已自动锁定 8 组色盘，可单独解锁微调）`);
  }

  const stageWrap = $('stageWrap');
  const dropOverlay = $('dropOverlay');

  stageWrap.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropOverlay.classList.add('visible');
  });
  stageWrap.addEventListener('dragleave', () => dropOverlay.classList.remove('visible'));
  stageWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    dropOverlay.classList.remove('visible');
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.gpl')) {
      handleGplFile(file);
    } else if (file.type.startsWith('image/')) {
      handleImageFile(file);
    }
  });

  // ---- Exporters ----

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportPng() {
    const res = state.result;
    if (!res) return;
    const c = document.createElement('canvas');
    c.width = res.width;
    c.height = res.height;
    const cctx = c.getContext('2d');
    const id = cctx.createImageData(res.width, res.height);
    id.data.set(res.rgba);
    cctx.putImageData(id, 0, 0);
    c.toBlob((blob) => {
      triggerDownload(blob, `${state.assetName}_${res.mode}.png`);
      showToast('已导出 1× GBC PNG');
    });
  }

  function exportGridPng() {
    const res = state.result;
    if (!res) return;
    const c = E.renderAnnotatedGridCanvas(res, state.assetName, state.lcdSim);
    c.toBlob((blob) => {
      triggerDownload(blob, `${state.assetName}_${res.mode}_grid.png`);
      showToast('已导出 Tile 网格标注图');
    });
  }

  function exportGpl() {
    const res = state.result;
    if (!res) return;
    const text = E.serializeGpl(res.palettes, state.assetName, E.MODES[res.mode].colsPerPal);
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${state.assetName}_${res.mode}.gpl`);
    showToast('已导出 GIMP .gpl 色盘');
  }

  function exportCHeader() {
    const res = state.result;
    if (!res) return;
    const sheetOpts = state.sheetMode
      ? { enabled: true, frameW: state.sheetFrameW, frameH: state.sheetFrameH }
      : null;
    const text = E.exportGBCCHeader(res, state.assetName, sheetOpts);
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${state.assetName}_${res.mode}.h`);
    showToast(state.sheetMode ? '已导出 GBDK 2bpp + metasprite_t 动画头文件' : '已导出 GBDK 2bpp C 头文件');
  }

  // ---- Load Built-in Sample 80×48 Preset ----

  async function loadSamplePreset() {
    const preset = window.GBC_PRESETS && window.GBC_PRESETS.samplePortrait;
    if (!preset) return;
    state.assetName = preset.name || 'DEMO-GBC';
    state.rawImage = await loadImageFromUrl(preset.approvedDataUrl);
    state.canvasPreset = '80x48';
    $('canvasSizePreset').value = '80x48';
    $('customSizeRow').style.display = 'none';
    state.offsetX = 0;
    state.offsetY = 0;
    $('offsetX').value = 0;
    $('offsetY').value = 0;
    state.lockedPalettes = new Array(8).fill(false);
    state.lockedTiles = {};
    state.manualOverlays = [];
    rebuildSourceData(true);

    // Pre-seed gentle focus weight on sample character eyes & mouth region
    const w = state.srcAnalysis.w;
    const h = state.srcAnalysis.h;
    for (let y = 18; y <= 35; y++) {
      for (let x = 18; x <= 36; x++) {
        if (x < w && y < h && state.srcAnalysis.opaque[y * w + x]) {
          state.focusMask[y * w + x] = 2.0;
        }
      }
    }

    runOptimize(false);
    showToast('已载入内置 80×48 示例，可直接拖放你的 PNG 原图与 .gpl 色盘开始处理');
  }

  // ---- Wire Controls ----

  function setTool(toolId) {
    state.tool = toolId;
    document.querySelectorAll('#toolGrid .tool-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === toolId);
    });
    $('toolDescBox').textContent = TOOL_DESCS[toolId] || '';
    const labels = {
      inspect: '拖动对比线',
      pencil: '左键修像素 · 右键透明',
      eyedropper: '点击吸取色盘',
      tilepal: '左键锁盘 · 右键解锁',
      focus: '左键涂抹 · 右键擦除',
      overlay: '左键添加 · 右键移除'
    };
    $('activeToolHint').textContent = labels[toolId] || '';
    if (toolId !== 'inspect' && state.viewMode === 'split') {
      setViewMode('edit');
    } else {
      renderCanvas();
    }
  }

  function setViewMode(vm) {
    state.viewMode = vm;
    document.querySelectorAll('#viewSwitch .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === vm);
    });
    renderCanvas();
  }

  function setMode(modeId) {
    state.mode = modeId;
    document.querySelectorAll('#modeSwitch .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === modeId);
    });
    const mode = E.MODES[modeId];
    $('offsetY').max = mode.th - 1;
    if (state.offsetY >= mode.th) {
      state.offsetY = 0;
      $('offsetY').value = 0;
    }
    $('overlaySliderBlock').style.display = mode.transparent ? 'block' : 'none';
    if (state.selectedSlot >= mode.colsPerPal) state.selectedSlot = 0;
    // Reset locked palettes if switching between 3-col and 4-col so new slot gets optimized
    state.lockedPalettes = new Array(8).fill(false);
    runOptimize(true);
  }

  // Bind UI events
  $('btnLoadImg').addEventListener('click', () => $('fileImgInput').click());
  $('btnLoadGpl').addEventListener('click', () => $('fileGplInput').click());
  $('btnLoadPreset').addEventListener('click', loadSamplePreset);
  $('fileImgInput').addEventListener('change', (e) => {
    if (e.target.files[0]) handleImageFile(e.target.files[0]);
    e.target.value = '';
  });
  $('fileGplInput').addEventListener('change', (e) => {
    if (e.target.files[0]) handleGplFile(e.target.files[0]);
    e.target.value = '';
  });

  document.querySelectorAll('#modeSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });
  document.querySelectorAll('#viewSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setViewMode(btn.dataset.view));
  });
  document.querySelectorAll('#toolGrid .tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  $('btnOptimize').addEventListener('click', () => {
    runOptimize(true);
    showToast('已完成 GBC 色盘与 Tile 联合优化');
  });

  $('canvasSizePreset').addEventListener('change', (e) => {
    state.canvasPreset = e.target.value;
    $('customSizeRow').style.display = state.canvasPreset === 'custom' ? 'flex' : 'none';
    rebuildSourceData(true);
    runOptimize(true);
  });

  ['customW', 'customH'].forEach((id) => {
    $(id).addEventListener('change', () => {
      state.customW = parseInt($('customW').value, 10) || 80;
      state.customH = parseInt($('customH').value, 10) || 48;
      rebuildSourceData(true);
      runOptimize(true);
    });
  });

  $('offsetX').addEventListener('change', () => {
    state.offsetX = Math.max(0, Math.min(7, parseInt($('offsetX').value, 10) || 0));
    runOptimize(true);
  });
  $('offsetY').addEventListener('change', () => {
    const maxY = E.MODES[state.mode].th - 1;
    state.offsetY = Math.max(0, Math.min(maxY, parseInt($('offsetY').value, 10) || 0));
    runOptimize(true);
  });
  $('btnAutoOffset').addEventListener('click', () => {
    if (!state.srcAnalysis) return;
    const best = E.findBestOffset(state.srcAnalysis, state.mode);
    if (best) {
      state.offsetX = best.ox;
      state.offsetY = best.oy;
      $('offsetX').value = best.ox;
      $('offsetY').value = best.oy;
      runOptimize(true);
      showToast(`已自动对齐至最佳偏移 (${best.ox}, ${best.oy})`);
    }
  });

  $('rngFeatureBoost').addEventListener('input', (e) => {
    state.featureBoost = parseFloat(e.target.value);
    $('valFeatureBoost').textContent = `${state.featureBoost.toFixed(1)}×`;
  });
  $('rngFeatureBoost').addEventListener('change', () => runOptimize(true));

  $('rngSeamWeight').addEventListener('input', (e) => {
    state.seamWeight = parseFloat(e.target.value);
    $('valSeamWeight').textContent = state.seamWeight.toFixed(1);
  });
  $('rngSeamWeight').addEventListener('change', () => runOptimize(true));

  $('selDither').addEventListener('change', (e) => {
    state.dither = e.target.value;
    runOptimize(true);
  });

  $('chkSharedDark').addEventListener('change', (e) => {
    state.useSharedDark = e.target.checked;
    runOptimize(true);
  });
  $('chkDespeckle').addEventListener('change', (e) => {
    state.despeckle = e.target.checked;
    runOptimize(true);
  });

  $('rngAutoOverlays').addEventListener('input', (e) => {
    state.autoOverlays = parseInt(e.target.value, 10);
    $('valAutoOverlays').textContent = state.autoOverlays;
  });
  $('rngAutoOverlays').addEventListener('change', () => runOptimize(true));

  $('btnClearFocus').addEventListener('click', () => {
    if (state.focusMask) state.focusMask.fill(0);
    runOptimize(true);
    showToast('已清空重点保护区');
  });
  $('btnClearLocks').addEventListener('click', () => {
    state.lockedTiles = {};
    runOptimize(true);
    showToast('已解锁全部 Tile');
  });

  $('btnToggleGrid').addEventListener('click', (e) => {
    state.showGrid = !state.showGrid;
    e.currentTarget.classList.toggle('active-toggle', state.showGrid);
    renderCanvas();
  });
  $('btnToggleLabels').addEventListener('click', (e) => {
    state.showLabels = !state.showLabels;
    e.currentTarget.classList.toggle('active-toggle', state.showLabels);
    renderCanvas();
  });
  $('btnToggleHeatmap').addEventListener('click', (e) => {
    state.showHeatmap = !state.showHeatmap;
    e.currentTarget.classList.toggle('active-toggle', state.showHeatmap);
    renderCanvas();
  });
  $('btnToggleLcd').addEventListener('click', (e) => {
    state.lcdSim = !state.lcdSim;
    e.currentTarget.classList.toggle('active-toggle', state.lcdSim);
    renderCanvas();
  });

  $('selZoom').addEventListener('change', (e) => {
    state.zoom = parseInt(e.target.value, 10) || 6;
    renderCanvas();
  });
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);

  $('btnLockAllPal').addEventListener('click', () => {
    state.lockedPalettes.fill(true);
    renderPaletteRack();
    showToast('已锁定全部 8 组色盘');
  });
  $('btnUnlockAllPal').addEventListener('click', () => {
    state.lockedPalettes.fill(false);
    renderPaletteRack();
    showToast('已解锁全部色盘');
  });

  // RGB555 live sliders
  function onRgb555Input() {
    const res = state.result;
    if (!res) return;
    const mode = E.MODES[res.mode];
    const p = state.selectedPal;
    const s = Math.max(0, Math.min(state.selectedSlot, mode.colsPerPal - 1));
    const r5 = parseInt($('slR5').value, 10);
    const g5 = parseInt($('slG5').value, 10);
    const b5 = parseInt($('slB5').value, 10);
    const rgb = [E.from5Bit(r5), E.from5Bit(g5), E.from5Bit(b5)];
    res.palettes[p][s] = rgb;
    state.palettes[p][s] = [...rgb];
    state.lockedPalettes[p] = true; // Auto-lock manually tuned palette
    renderRgb555Editor();
    renderPaletteRack();
    repaintFromCurrentIndices();
  }
  ['slR5', 'slG5', 'slB5'].forEach((id) => $(id).addEventListener('input', onRgb555Input));

  // Exports
  $('btnExpPng').addEventListener('click', exportPng);
  $('btnExpGrid').addEventListener('click', exportGridPng);
  $('btnExpGpl').addEventListener('click', exportGpl);
  $('btnExpC').addEventListener('click', exportCHeader);

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'v') setTool('inspect');
    else if (k === 'b') setTool('pencil');
    else if (k === 'i') setTool('eyedropper');
    else if (k === 't') setTool('tilepal');
    else if (k === 'w') setTool('focus');
    else if (k === 'o') setTool('overlay');
    else if (k === 'g') $('btnToggleGrid').click();
  });

  // ---- Sprite Sheet Mode Controls ----
  function syncSheetUi() {
    const chk = $('chkSheetMode');
    const row = $('sheetFrameRow');
    const fw = $('sheetFrameW');
    const fh = $('sheetFrameH');
    if (chk) chk.checked = !!state.sheetMode;
    if (row) row.style.display = state.sheetMode ? 'flex' : 'none';
    if (fw) fw.value = state.sheetFrameW;
    if (fh) fh.value = state.sheetFrameH;
  }

  if ($('chkSheetMode')) {
    $('chkSheetMode').addEventListener('change', (e) => {
      state.sheetMode = e.target.checked;
      syncSheetUi();
      renderHardwareStats();
      renderCanvas();
    });
  }
  ['sheetFrameW', 'sheetFrameH'].forEach((id) => {
    if ($(id)) {
      $(id).addEventListener('change', () => {
        state.sheetFrameW = Math.max(8, Math.min(160, parseInt($('sheetFrameW').value, 10) || 24));
        state.sheetFrameH = Math.max(8, Math.min(144, parseInt($('sheetFrameH').value, 10) || 24));
        renderHardwareStats();
        renderCanvas();
      });
    }
  });

  // ---- Cross-Stage Bridge (Stage 1 / Stage 2 <-> Stage 3 Editor) ----
  async function importCanvasIntoEditor(srcCanvas, options = {}) {
    if (!srcCanvas) return;
    const dataUrl = srcCanvas.toDataURL('image/png');
    state.assetName = options.assetName || 'GBC_ASSET';
    state.rawImage = await loadImageFromUrl(dataUrl);

    if (options.mode && E.MODES[options.mode]) {
      state.mode = options.mode;
      document.querySelectorAll('#modeSwitch .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === state.mode);
      });
      $('overlaySliderBlock').style.display = E.MODES[state.mode].transparent ? 'block' : 'none';
    }

    state.canvasPreset = options.canvasPreset || 'native';
    $('canvasSizePreset').value = state.canvasPreset;
    $('customSizeRow').style.display = state.canvasPreset === 'custom' ? 'flex' : 'none';
    state.offsetX = 0;
    state.offsetY = 0;
    $('offsetX').value = 0;
    $('offsetY').value = 0;
    state.sheetMode = !!options.sheetMode;
    if (options.frameW) state.sheetFrameW = options.frameW;
    if (options.frameH) state.sheetFrameH = options.frameH;
    syncSheetUi();

    // Auto-select sensible zoom for large high-detail sheets
    const maxDim = Math.max(srcCanvas.width, srcCanvas.height);
    if (maxDim >= 192) {
      state.zoom = 2;
      $('selZoom').value = '2';
    } else if (maxDim >= 128) {
      state.zoom = 4;
      $('selZoom').value = '4';
    }

    state.lockedTiles = {};
    state.manualOverlays = [];

    if (options.palettes && Array.isArray(options.palettes) && options.palettes.length) {
      const modeCols = E.MODES[state.mode].colsPerPal;
      const padded = [];
      for (let p = 0; p < 8; p++) {
        const src = options.palettes[p] || options.palettes[0];
        const pal = [];
        for (let c = 0; c < modeCols; c++) {
          pal.push([...(src[Math.min(c, src.length - 1)] || [16, 24, 48])]);
        }
        padded.push(pal);
      }
      state.palettes = padded;
      state.lockedPalettes = new Array(8).fill(false);
      const lockCount = options.lockPaletteCount || 0;
      for (let i = 0; i < Math.min(8, lockCount); i++) {
        state.lockedPalettes[i] = true;
      }
    } else {
      state.lockedPalettes = new Array(8).fill(false);
    }

    rebuildSourceData(true);
    runOptimize(false);

    if (typeof window.switchStudioStage === 'function') {
      window.switchStudioStage('editor');
    }
    showToast(
      options.toast ||
        `已载入 ${state.assetName} (${srcCanvas.width}×${srcCanvas.height}${state.sheetMode ? ` · 单帧 ${state.sheetFrameW}×${state.sheetFrameH}` : ''}) 至精修编辑器`
    );
  }

  function pushCurrentPaletteToStyleSeed() {
    if (!window.GBCStyleSeed || !state.result || !state.result.palettes) return;
    const p0 = state.result.palettes[0];
    const p1 = state.result.palettes[1] || p0;
    const c = document.createElement('canvas');
    c.width = state.result.width;
    c.height = state.result.height;
    const cctx = c.getContext('2d');
    const id = cctx.createImageData(c.width, c.height);
    id.data.set(state.result.rgba);
    cctx.putImageData(id, 0, 0);
    window.GBCStyleSeed.updateSeed({
      id: 'from_editor_' + Date.now(),
      name: `${state.assetName} 基准`,
      targetMode: state.mode,
      primaryPalette: p0.slice(0, 3),
      accentPalette: p1.slice(0, 3),
      refDataUrl: c.toDataURL('image/png'),
      refWidth: c.width,
      refHeight: c.height
    });
    showToast('已将当前色盘与画布提取为全局美学基准 (Style Seed)');
  }

  const btnPushSeed = $('btnPushSeedFromEditor');
  if (btnPushSeed) {
    btnPushSeed.addEventListener('click', pushCurrentPaletteToStyleSeed);
  }

  window.GBCEditorBridge = {
    importCanvasIntoEditor,
    pushCurrentPaletteToStyleSeed,
    showToast
  };

  // Boot with built-in 80×48 sample preset
  loadSamplePreset();
})();
