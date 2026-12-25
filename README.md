# GBC Art Studio (GBC 像素美术工坊)

> 🌐 **在线直用（GitHub Pages · 零下载即开即用）**：[https://refluxvr.github.io/gbc-art-studio/](https://refluxvr.github.io/gbc-art-studio/)

面向 **Game Boy Color (GBC)** 硬件限制打造的三段式像素美术创作与硬件优化工坊（**① 灵感 → ② 工作 → ③ 编辑**）。零依赖、纯本地运行，一键打包为单文件离线 HTML，帮助你在 15-bit RGB555 色域、每 Tile 3/4 色与单行 10 OBJ 的严苛硬件条件下，完成从灵感发散、风格限制量产到商业级像素精修的完整闭环。

---

## 三段式创作流

1. **① 灵感（头脑风暴 & 美学基准 `inspiration.js` + `style_seed.js`）**
   - 随机生成多题材（冒险者、怪物/宠物、机甲/飞船、道具、场景）的严格 RGB555 像素灵感卡片，或导入外部参考图提取硬件色板。
   - 一键锁定为全局 **美学基准 (Style Seed)**（RGB555 色板、描边与明暗规范），自动同步至工作台与编辑器。
2. **② 工作（可扩展风格限制引擎 `studio_engines.js`）**
   - **NB3 角色视角工作流**：参考 `nb3-pixel-character-craft` 原理，支持从经典小角色（`16×16` / `16×24`）到 **大面积精致多色盘角色（`48×48 cozy_48` / `64×64 studio_64` / `64×64 BG+OBJ 混排`）**；提供 **精致多色盘 (8×P0–P7)** 与 **经典 3 色** 双画质档位、**锁定头部 Tile（省 VRAM）**、自动镜像拼表，以及零 API 的 NB3 桥接（导出带色卡的 `#FF00FF` 虚拟网格参考卡、一键复制约束 Prompt、浏览器端最优偏移无损网格抽帧与去洋红粉边）。
   - **PLY2D 2D 堆叠模拟 3D 引擎**：支持内置体素预设与外部 ASCII `.ply` 文件导入，提供带洋葱皮的逐层 Z-Slice 像素编辑、纯最近邻 360° 实时堆叠旋转预览、GBC 1px 自动外描边与 3 色高度明暗映射，一键烘焙 4/8/16 向精灵表。
3. **③ 编辑（硬件合规精修工坊 `engine.js` + `app.js`）**
   - **精灵表帧感知（Sprite Sheet 模式）**：多帧继续共享全局 8 组 GBC 色盘（零闪烁），同时按单帧尺寸 `W×H` 精确检测真实 **单帧最高 OAM / 40** 与 **单帧最高行 OBJ / 10**，在画布叠加帧切分框（`F0`, `F1`...），并直接导出 **GBDK-2020 `<gb/metasprites.h>` `metasprite_t` 动画帧数组**。
   - 内置轻量 GitHub Actions CI 门禁（`.github/workflows/ci.yml`）：每次 push 自动校验 JS 语法、`gbc-art-studio.html` 打包一致性与隐私关键词扫描。

---

## 核心硬件优化特性（③ 编辑）

- **4 种真机硬件模式 + 实时合规检测**
  - `8×16 OBJ`：3 实色 + 透明 / Tile，实时监控 `OAM ≤ 40` 与 `单行 OBJ ≤ 10`
  - `8×8 OBJ`：3 实色 + 透明 / Tile，更细粒度的精灵分块
  - `8×8 BG`：4 实色 / Tile（适用于 BG / Window 层，无单行 OBJ 限制）
  - `8×8 混排 (BG+OBJ)`：自动将内部全不透明 8×8 格子分流至 4 色 BG/Window，将边缘带透明像素的格子分流至 3 色+透明 OBJ（适合 GBDK-2020 右上角 `Window + LYC` 悬浮通信框等场景）
- **特征感知的联合色盘优化引擎 (`engine.js`)**
  - **OKLab 感知色空间** + 严格 **15-bit RGB555** 量化
  - **自动五官/高光显著性检测 + 交互式「重点保护」画笔 (`W`)**：优先保住眼白、睫毛、嘴部与关键轮廓
  - **跨 Tile 色带连续性平滑** + **共享深色描边锁定** + **自动搜索最佳网格偏移 (`X/Y`)**
  - **叠加补色 OBJ 精灵 (`O`)**：在单行 OBJ 有余量时（支持 `72×48` / `64×48` 留叠层画布预设），为眼睛/嘴部等高冲突区域叠加补色精灵突破 3 色限制
- **约束下交互式像素修图与 RGB555 调色**
  - **像素画笔 (`B`)**：在当前 Tile 合法色盘约束内直接修图，100% 硬件合规，支持撤销/重做 (`Ctrl+Z` / `Ctrl+Y`)
  - **Tile 换盘 (`T`)** 与 **色盘锁定**：可导入任意 `.gpl` 色盘，支持单独锁定或解锁 `P0–P7`
  - **GBC LCD 真机色域模拟**、**滑动对比**、**并排对比**、**冲突热图** 与 **Tile 网格标注图**
- **一键导出生产资产**
  - `1× GBC PNG`
  - `Tile 网格标注图 PNG`（带 Tile 边框、`P0–P7` 编号与 8 组色卡图例）
  - `GIMP .gpl` 色盘（兼容 Aseprite / GIMP / GB Studio）
  - `GBDK-2020 2bpp .h` 头文件（含 RGB555 色盘、Tilemap 属性、`tile_is_obj[]` 混排掩码、`overlays[]` 叠层 OAM 坐标表与 2bpp 平面图块数据）

---

## 快速使用

### 方式 1：直接打开单文件版（推荐）
直接用任意现代浏览器打开仓库中的 [`gbc-art-studio.html`](./gbc-art-studio.html) 即可离线使用，支持直接拖放 PNG 原图与 `.gpl` 色盘文件至画布。

### 方式 2：开发与重新打包
修改源码（`index.html`、`styles.css`、`engine.js`、`app.js`、`presets.js`）后运行：

```bash
python3 build_standalone.py
```

即可重新生成单文件版 `gbc-art-studio.html`。

---

## Roadmap / 后续规划

- [ ] **整合上游像素角色生成工作流**：参考并结合 [cayden970207/nb3-pixel-character-craft](https://github.com/cayden970207/nb3-pixel-character-craft)（true-pixel 2D 角色生成、无损网格提取与自动镜像精灵表拼装），打通 **「AI/真像素角色生成 → 无损网格切片 → GBC Art Studio 色盘/Tile/OAM 硬件优化 → GBDK-2020 生产资产导出」** 端到端管线。
- [ ] **批量帧 / Sprite Sheet 共享色盘优化**：支持多帧动画共享同一套 8 组 GBC 色盘，防止帧间闪烁与色盘跳变。
- [ ] **RGBDS 汇编 (`.inc`) 与 `.2bpp` 二进制直出**。
- [ ] **单层 8×16 OBJ 极限表情重绘辅助**（像素级高光保留与抖动优化）。
