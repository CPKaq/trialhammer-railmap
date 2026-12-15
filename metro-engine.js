/**
 * TRIALHAMMER 轨道交通图渲染引擎
 *
 * 图形规范（详见 doc/design.md）：
 *  - 线路：粗细 8 px，仅允许水平 / 垂直 / 45° 走向，端点总在车站中心，转角圆角 24 px
 *  - 车站：正圆环形，外径 24 px、内径 16 px（等价于直径 20 px、线粗 4 px 的圆环）
 *          内部白色，圆环取经过线路的颜色；多条线路经过时为黑色
 *  - 拉长车站：两格的格点各放一段与圆站相同的圆弧，中间用直线连成胶囊
 *  - 站名：黑色文字，标在车站旁，尽量不与线路重叠
 *  - 线路编号：24 px 实心圆，底色取线路色，数字为白色
 *
 * 所有尺寸都可以在 metro-data.json 的 meta 中覆盖。
 */

const DEFAULTS = {
  gridSize: 24,
  lineWidth: 8,
  cornerRadius: 24,
  stationOuterDiameter: 24,
  stationInnerDiameter: 16,
  stationRingColor: "#000000",
  stationFill: "#FFFFFF",
  labelGap: 6, // 站名与车站外缘之间的额外留白
  badgeDiameter: 24,
  badgeFontSize: 13,
  badgeTextColor: "#FFFFFF",
  palette: ["#0096FF", "#FF8000", "#00F900", "#FF2600"]
};

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class MetroMapEngine {
  constructor(svgElement, options = {}) {
    this.svg = svgElement;
    this.onSelectStation = options.onSelectStation || (() => {});
    this.onSelectLine = options.onSelectLine || (() => {});
    this.onPickCell = options.onPickCell || (() => {});
    this.debug = Boolean(options.debug);

    this.scale = 1;
    this.translate = { x: 0, y: 0 };
    this.isDragging = false;
    this.captured = false;
    this.pointerId = null;
    this.dragStart = { x: 0, y: 0 };
    this.moved = false;
    this.data = null;
    this.style = { ...DEFAULTS };

    this._initLayers();
    this._bindEvents();
  }

  _initLayers() {
    this.svg.innerHTML = "";
    this.viewport = this._createEl("g", { id: "metro-viewport" });
    this.layerGrid = this._createEl("g", { id: "layer-grid", opacity: this.debug ? "1" : "0" });
    this.layerLines = this._createEl("g", { id: "layer-lines" });
    this.layerStations = this._createEl("g", { id: "layer-stations" });
    this.layerLabels = this._createEl("g", { id: "layer-labels" });
    this.layerBadges = this._createEl("g", { id: "layer-badges" });

    this.viewport.append(
      this.layerGrid,
      this.layerLines,
      this.layerStations,
      this.layerLabels,
      this.layerBadges
    );
    this.svg.appendChild(this.viewport);
    this._applyTransform();
  }

  render(data) {
    this.data = data;
    this.style = this._resolveStyle(data.meta);

    const { gridSize, lineWidth, cornerRadius } = this.style;

    this.layerGrid.innerHTML = "";
    this.layerLines.innerHTML = "";
    this.layerStations.innerHTML = "";
    this.layerLabels.innerHTML = "";
    this.layerBadges.innerHTML = "";

    const stationMap = new Map((data.stations || []).map((s) => [s.id, s]));
    const lines = data.lines || [];

    if (this.debug) {
      this._renderGrid(gridSize);
    }

    // 1. 线路：先算颜色，再按固定圆角生成 path
    const lineColors = new Map();
    const lineById = new Map();
    lines.forEach((line, index) => {
      lineColors.set(line.id, this._resolveLineColor(line, index));
      lineById.set(line.id, line);
    });

    for (const line of lines) {
      const points = this._resolvePathPoints(line.path || [], stationMap, gridSize);
      if (points.length < 2) continue;

      this.layerLines.appendChild(
        this._createEl("path", {
          d: this._buildRoundedPath(points, cornerRadius),
          fill: "none",
          stroke: lineColors.get(line.id),
          "stroke-width": lineWidth,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "data-line-id": line.id
        })
      );
    }

    // 2. 统计每个车站经过的线路（按线路 id 去重），决定圆环颜色
    const stationLines = new Map();
    for (const line of lines) {
      const color = lineColors.get(line.id);
      const seen = new Set();
      for (const node of line.path || []) {
        if (!node.stationId || seen.has(node.stationId)) continue;
        seen.add(node.stationId);
        const arr = stationLines.get(node.stationId) || [];
        arr.push({ id: line.id, color });
        stationLines.set(node.stationId, arr);
      }
    }

    // 3. 车站与站名
    for (const station of data.stations || []) {
      const geom = this._stationGeometry(station, gridSize);
      this._renderStationNode(station, geom, stationLines.get(station.id) || []);
      this._renderStationLabel(station, geom);
    }

    // 4. 线路编号标签（位置完全手动，与线路走向无关）
    for (const badge of data.badges || []) {
      this._renderBadge(badge, lineById, lineColors);
    }
  }

  _resolveStyle(meta = {}) {
    const m = meta || {};
    return {
      gridSize: toNumber(m.gridSize, DEFAULTS.gridSize),
      lineWidth: toNumber(m.lineWidth, DEFAULTS.lineWidth),
      cornerRadius: toNumber(m.cornerRadius, DEFAULTS.cornerRadius),
      stationOuterDiameter: toNumber(m.stationOuterDiameter, DEFAULTS.stationOuterDiameter),
      stationInnerDiameter: toNumber(m.stationInnerDiameter, DEFAULTS.stationInnerDiameter),
      stationRingColor: m.stationRingColor || DEFAULTS.stationRingColor,
      stationFill: m.stationFill || DEFAULTS.stationFill,
      labelGap: toNumber(m.labelGap, DEFAULTS.labelGap),
      badgeDiameter: toNumber(m.badgeDiameter, DEFAULTS.badgeDiameter),
      badgeFontSize: toNumber(m.badgeFontSize, DEFAULTS.badgeFontSize),
      badgeTextColor: m.badgeTextColor || DEFAULTS.badgeTextColor,
      palette: Array.isArray(m.palette) && m.palette.length ? m.palette : DEFAULTS.palette
    };
  }

  _resolveLineColor(line, index) {
    if (line && line.color) return line.color;
    const palette = this.style.palette;
    return palette[index % palette.length] || "#333333";
  }

  _toPx(pos, gridSize) {
    return { x: pos[0] * gridSize, y: pos[1] * gridSize };
  }

  /**
   * 固定圆角折线生成器：
   * 在每个中间拐点 P_i 按夹角计算切点退让距离 d = R / tan(theta / 2)，
   * 并对相邻线段长度做安全上限约束，防止圆弧反转。
   */
  _buildRoundedPath(pts, radius) {
    if (pts.length === 2) {
      return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
    }

    let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;

    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];

      const vIn = { x: prev.x - curr.x, y: prev.y - curr.y };
      const vOut = { x: next.x - curr.x, y: next.y - curr.y };

      const lenIn = Math.hypot(vIn.x, vIn.y);
      const lenOut = Math.hypot(vOut.x, vOut.y);

      if (lenIn < 1e-3 || lenOut < 1e-3) {
        d += ` L ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
        continue;
      }

      const uIn = { x: vIn.x / lenIn, y: vIn.y / lenIn };
      const uOut = { x: vOut.x / lenOut, y: vOut.y / lenOut };

      const dot = Math.max(-1, Math.min(1, uIn.x * uOut.x + uIn.y * uOut.y));
      const angle = Math.acos(dot);

      // 几乎共线（夹角接近 180° 或 0°）时直接走直线
      if (angle < 0.02 || Math.PI - angle < 0.02) {
        d += ` L ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
        continue;
      }

      const tanHalf = Math.tan(angle / 2);
      const maxAllowedCut = Math.min(lenIn, lenOut) * 0.45;
      const cutDist = Math.min(radius / tanHalf, maxAllowedCut);
      const effectiveR = Math.min(radius, cutDist * tanHalf);

      const startArc = {
        x: curr.x + uIn.x * cutDist,
        y: curr.y + uIn.y * cutDist
      };
      const endArc = {
        x: curr.x + uOut.x * cutDist,
        y: curr.y + uOut.y * cutDist
      };

      // 叉积判断顺/逆时针：vIn x vOut
      const cross = vIn.x * vOut.y - vIn.y * vOut.x;
      const sweepFlag = cross < 0 ? 1 : 0;

      d += ` L ${startArc.x.toFixed(2)} ${startArc.y.toFixed(2)}`;
      d += ` A ${effectiveR.toFixed(2)} ${effectiveR.toFixed(2)} 0 0 ${sweepFlag} ${endArc.x.toFixed(2)} ${endArc.y.toFixed(2)}`;
    }

    const last = pts[pts.length - 1];
    d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
    return d;
  }

  /**
   * 把 path 节点解析成像素坐标。
   * 圆站只有一个锚点；拉长站有两个锚点（两个车站格的中心），
   * 由相邻节点决定取哪一端——一条线路只声明一个节点，不写「进 A 出 B」。
   */
  _resolvePathPoints(pathNodes, stationMap, gridSize) {
    const entries = [];
    for (const node of pathNodes) {
      if (node.stationId) {
        const st = stationMap.get(node.stationId);
        if (!st) continue;
        entries.push(this._stationGeometry(st, gridSize).anchors);
      } else if (Array.isArray(node.point)) {
        entries.push([this._toPx(node.point, gridSize)]);
      }
    }

    const pts = [];
    for (let i = 0; i < entries.length; i++) {
      const anchors = entries[i];

      if (anchors.length === 1) {
        pts.push(anchors[0]);
        continue;
      }

      // 参考点：优先前一个已解析节点；首节点则向后找第一个固定点
      let ref = pts.length ? pts[pts.length - 1] : null;
      if (!ref) {
        for (let j = i + 1; j < entries.length; j++) {
          if (entries[j].length === 1) {
            ref = entries[j][0];
            break;
          }
        }
      }

      if (!ref) {
        pts.push(anchors[0]);
        continue;
      }

      const [a, b] = anchors;
      const da = Math.hypot(a.x - ref.x, a.y - ref.y);
      const db = Math.hypot(b.x - ref.x, b.y - ref.y);
      pts.push(da <= db ? a : b);
    }

    return pts;
  }

  /**
   * 车站几何：中心点、外缘半宽/半高（站名定位用）、锚点列表。
   * 圆站 → 1 个锚点；拉长站 → 2 个锚点（pos 与 pos2，两个车站格的中心），中心取两者中点。
   */
  _stationGeometry(station, gridSize) {
    const { stationOuterDiameter, stationInnerDiameter } = this.style;
    const outerR = stationOuterDiameter / 2;
    const ringWidth = Math.max(0.5, (stationOuterDiameter - stationInnerDiameter) / 2);
    const r = (stationOuterDiameter + stationInnerDiameter) / 4;
    const a = this._toPx(station.pos, gridSize);

    if (!station.pos2) {
      return { cx: a.x, cy: a.y, halfW: outerR, halfH: outerR, anchors: [a], span: 0, horizontal: null };
    }

    const b = this._toPx(station.pos2, gridSize);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const span = Math.hypot(dx, dy);
    const horizontal = Math.abs(dx) > Math.abs(dy);
    // 长轴方向的外缘 = 半个锚点距 + 圆弧半径 + 半个线宽
    const longHalf = span / 2 + r + ringWidth / 2;

    return {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      halfW: horizontal ? longHalf : outerR,
      halfH: horizontal ? outerR : longHalf,
      anchors: [a, b],
      span,
      horizontal
    };
  }

  /**
   * 车站：正圆环 / 拉长胶囊。
   * 胶囊占用两个 24 × 24 的车站格：两段半圆弧与圆站完全一致，圆心分别落在
   * 两个格的中心（即两个锚点，默认相距 24），中间用直线相连。
   * 因此 rect 中心线长度 = 锚点距 + 2r（默认 24 + 20 = 44），直线段 = 24，
   * 外框 = 44 + 4 = 48 × 24。线路从锚点穿过时正好经过圆弧圆心，与圆站一致。
   * 圆环颜色：经过线路色；多线经过或孤立车站时使用 stationRingColor（默认黑色）。
   */
  _renderStationNode(station, geom, passingLines = []) {
    const { stationOuterDiameter, stationInnerDiameter, stationRingColor, stationFill } = this.style;

    const outerR = stationOuterDiameter / 2;
    const innerR = stationInnerDiameter / 2;
    const r = (outerR + innerR) / 2;
    const ringWidth = Math.max(0.5, outerR - innerR);

    let stroke = station.strokeColor;
    if (!stroke) {
      stroke =
        passingLines.length > 1 ? stationRingColor : passingLines[0]?.color || stationRingColor;
    }

    const group = this._createEl("g", {
      class: "station-node",
      "data-station-id": station.id,
      style: "cursor: pointer",
      transform: `translate(${geom.cx}, ${geom.cy})`
    });

    if (geom.anchors.length > 1) {
      // 中心线长度 = 锚点距 + 2r，使 rx = r 的两段半圆圆心正好落在两个锚点上
      const long = geom.span + 2 * r;
      const short = 2 * r;
      const w = geom.horizontal ? long : short;
      const h = geom.horizontal ? short : long;

      group.appendChild(
        this._createEl("rect", {
          class: "station-ring",
          x: -w / 2,
          y: -h / 2,
          width: w,
          height: h,
          rx: r,
          fill: station.color || stationFill,
          stroke,
          "stroke-width": ringWidth
        })
      );
    } else {
      group.appendChild(
        this._createEl("circle", {
          class: "station-ring",
          cx: 0,
          cy: 0,
          r,
          fill: station.color || stationFill,
          stroke,
          "stroke-width": ringWidth
        })
      );
    }

    group.addEventListener("click", (e) => {
      e.stopPropagation();
      this.onSelectStation(station);
    });

    this.layerStations.appendChild(group);
  }

  /** 站名：黑色文字，按 dir 贴在车站外缘，横纵两个方向分别让位 */
  _renderStationLabel(station, geom) {
    const label = station.label || {};
    const dir = label.dir || "right";
    const [ox, oy] = label.offset || [0, 0];
    const gapX = geom.halfW + this.style.labelGap;
    const gapY = geom.halfH + this.style.labelGap;

    const hasLeft = dir.includes("left");
    const hasRight = dir.includes("right");
    const hasTop = dir.includes("top");
    const hasBottom = dir.includes("bottom");

    let dx = 0;
    let dy = 0;
    let anchor = "middle";
    let baseline = "central";

    if (hasLeft) {
      dx = -gapX;
      anchor = "end";
    } else if (hasRight) {
      dx = gapX;
      anchor = "start";
    }

    if (hasTop) {
      dy = -gapY;
      baseline = "auto";
    } else if (hasBottom) {
      dy = gapY;
      baseline = "hanging";
    }

    const textEl = this._createEl("text", {
      x: geom.cx + dx + ox,
      y: geom.cy + dy + oy,
      "text-anchor": anchor,
      "dominant-baseline": baseline,
      class: "station-label",
      "data-station-id": station.id
    });
    textEl.textContent = station.name;
    this.layerLabels.appendChild(textEl);
  }

  /** 线路编号：24 px 实心圆 + 白色数字，位置由数据给定，点击回调预留给后续功能 */
  _renderBadge(badge, lineById, lineColors) {
    const line = badge.lineId ? lineById.get(badge.lineId) : null;
    const text = String(badge.text ?? line?.number ?? "");
    const color = badge.color || (line ? lineColors.get(line.id) : null) || "#333333";
    const r = this.style.badgeDiameter / 2;
    const { x, y } = this._toPx(badge.pos || [0, 0], this.style.gridSize);

    const group = this._createEl("g", {
      class: "line-badge",
      "data-line-id": line?.id || badge.lineId || "",
      style: "cursor: pointer",
      transform: `translate(${x}, ${y})`
    });

    group.appendChild(this._createEl("circle", { class: "badge-body", cx: 0, cy: 0, r, fill: color }));

    // 两位数以上自动缩字，保证仍落在圆内
    const base = this.style.badgeFontSize;
    const fontSize = text.length >= 3 ? base * 0.6 : text.length === 2 ? base * 0.78 : base;

    const textEl = this._createEl("text", {
      x: 0,
      y: 0,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-size": fontSize.toFixed(1),
      "font-weight": "700",
      fill: this.style.badgeTextColor,
      class: "badge-text"
    });
    textEl.textContent = text;
    group.appendChild(textEl);

    group.addEventListener("click", (e) => {
      e.stopPropagation();
      this.onSelectLine(line, badge);
    });

    this.layerBadges.appendChild(group);
  }

  /** 数据占用的格坐标范围，用于铺满调试网格 */
  _cellExtent() {
    const data = this.data || {};
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const push = (p) => {
      if (!Array.isArray(p)) return;
      minX = Math.min(minX, p[0]);
      minY = Math.min(minY, p[1]);
      maxX = Math.max(maxX, p[0]);
      maxY = Math.max(maxY, p[1]);
    };

    for (const s of data.stations || []) {
      push(s.pos);
      push(s.pos2);
    }
    for (const l of data.lines || []) {
      for (const n of l.path || []) {
        if (Array.isArray(n.point)) push(n.point);
      }
    }
    for (const b of data.badges || []) push(b.pos);

    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 20, maxY: 12 };
    return { minX, minY, maxX, maxY };
  }

  /** 调试网格：铺满数据范围，每 4 格加深一次便于数格 */
  _renderGrid(gridSize) {
    const { minX, minY, maxX, maxY } = this._cellExtent();
    const x0 = Math.floor(minX) - 1;
    const x1 = Math.ceil(maxX) + 1;
    const y0 = Math.floor(minY) - 1;
    const y1 = Math.ceil(maxY) + 1;

    for (let gx = x0; gx <= x1; gx++) {
      this.layerGrid.appendChild(
        this._createEl("line", {
          x1: gx * gridSize,
          y1: y0 * gridSize,
          x2: gx * gridSize,
          y2: y1 * gridSize,
          stroke: "#94A3B8",
          "stroke-width": 1,
          opacity: gx % 4 === 0 ? 0.55 : 0.2
        })
      );
    }
    for (let gy = y0; gy <= y1; gy++) {
      this.layerGrid.appendChild(
        this._createEl("line", {
          x1: x0 * gridSize,
          y1: gy * gridSize,
          x2: x1 * gridSize,
          y2: gy * gridSize,
          stroke: "#94A3B8",
          "stroke-width": 1,
          opacity: gy % 4 === 0 ? 0.55 : 0.2
        })
      );
    }
  }

  setView(scale, tx, ty) {
    this.scale = Math.max(0.25, Math.min(4, scale));
    this.translate = { x: tx, y: ty };
    this._applyTransform();
  }

  /** 内容包围盒（不含调试网格），单位为用户坐标 */
  _contentBBox() {
    const layers = [this.layerLines, this.layerStations, this.layerLabels, this.layerBadges];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const layer of layers) {
      if (!layer.childNodes.length) continue;
      const b = layer.getBBox();
      if (!b || (b.width === 0 && b.height === 0)) continue;
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    }

    if (!Number.isFinite(minX)) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /** 自动缩放并居中，使线网图落在视口中央 */
  fitView(padding = 72, maxScale = 1.6) {
    const bbox = this._contentBBox();
    if (!bbox) return;

    const rect = this.svg.getBoundingClientRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    const availW = Math.max(1, w - padding * 2);
    const availH = Math.max(1, h - padding * 2);

    const scale = Math.max(
      0.25,
      Math.min(4, maxScale, availW / Math.max(bbox.width, 1), availH / Math.max(bbox.height, 1))
    );

    this.scale = scale;
    this.translate = {
      x: w / 2 - (bbox.x + bbox.width / 2) * scale,
      y: h / 2 - (bbox.y + bbox.height / 2) * scale
    };
    this._applyTransform();
  }

  zoomBy(factor) {
    const rect = this.svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextScale = Math.max(0.25, Math.min(4, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.translate = {
      x: cx - (cx - this.translate.x) * ratio,
      y: cy - (cy - this.translate.y) * ratio
    };
    this.scale = nextScale;
    this._applyTransform();
  }

  _applyTransform() {
    this.viewport.setAttribute(
      "transform",
      `translate(${this.translate.x.toFixed(2)}, ${this.translate.y.toFixed(2)}) scale(${this.scale.toFixed(3)})`
    );
  }

  /** 屏幕坐标 → 最近的整数格点，仅调试取坐标用 */
  cellAt(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const ux = (clientX - rect.left - this.translate.x) / this.scale;
    const uy = (clientY - rect.top - this.translate.y) / this.scale;
    const gs = this.style.gridSize;
    return [Math.round(ux / gs), Math.round(uy / gs)];
  }

  _bindEvents() {
    this.svg.addEventListener("pointerdown", (e) => {
      // 按下时不要立刻 setPointerCapture：捕获后桌面端 Chrome 会把随后的 click
      // 重定向到 <svg>，车站/编号标签上的点击监听就收不到了（触屏不受影响）。
      // 等移动超过阈值、确认是拖拽时再捕获，保证拖出画布也能继续平移。
      this.isDragging = true;
      this.captured = false;
      this.moved = false;
      this.pointerId = e.pointerId;
      this.dragStart = { x: e.clientX - this.translate.x, y: e.clientY - this.translate.y };
    });

    this.svg.addEventListener("pointermove", (e) => {
      if (!this.isDragging || e.pointerId !== this.pointerId) return;

      const nx = e.clientX - this.dragStart.x;
      const ny = e.clientY - this.dragStart.y;

      if (!this.captured) {
        if (Math.abs(nx - this.translate.x) <= 3 && Math.abs(ny - this.translate.y) <= 3) return;
        this.captured = true;
        this.moved = true;
        try {
          this.svg.setPointerCapture(e.pointerId);
        } catch (err) {
          /* 指针已失效时忽略 */
        }
      }

      this.translate.x = nx;
      this.translate.y = ny;
      this._applyTransform();
    });

    const endDrag = (e) => {
      if (e.pointerId !== this.pointerId) return;
      this.isDragging = false;
      this.captured = false;
    };
    this.svg.addEventListener("pointerup", endDrag);
    this.svg.addEventListener("pointercancel", endDrag);

    // 调试模式：点击空白处输出吸附到的整数格点（车站/标签会 stopPropagation，不受影响）
    this.svg.addEventListener("click", (e) => {
      if (!this.debug || this.moved) return;
      const cell = this.cellAt(e.clientX, e.clientY);
      this.onPickCell(cell);
      console.log(`格点 [${cell[0]}, ${cell[1]}]`);
    });

    this.svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const nextScale = Math.max(0.25, Math.min(4, this.scale * factor));
        const ratio = nextScale / this.scale;
        this.translate.x = px - (px - this.translate.x) * ratio;
        this.translate.y = py - (py - this.translate.y) * ratio;
        this.scale = nextScale;
        this._applyTransform();
      },
      { passive: false }
    );
  }

  _createEl(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }
}
