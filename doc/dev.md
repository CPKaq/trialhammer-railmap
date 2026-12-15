# 开发说明

面向修改渲染逻辑的人。视觉规范见 `design.md`，数据字段见 `edit.md`。

## 技术取舍

原生 ES module + 手写 SVG，零依赖、零构建，`python -m http.server` 即可运行。之所以不用框架：线网图只有「数据 → 静态 SVG」一次转换，交互仅缩放平移，框架带来的体积和构建成本都不划算。

## 数据流

```
metro-data.json ──fetch──> index.html ──engine.render(data)──> SVG
                              │
                              └── onSelectStation(station) ──> #inspector
```

* `index.html` 负责取数据、渲染图例、绑定按钮与详情面板，不含图形逻辑。
* `metro-engine.js` 只做几何与 DOM，不认识业务字段之外的东西（`mcCoords`、`description` 由页面自己消费）。

## 坐标系与图层

* 数据里的 `pos: [x, y]` 是**格坐标**，乘以 `meta.gridSize`（默认 24，等于一个车站格）得到用户坐标 px。
* 视图变换只作用在 `#metro-viewport` 一个 `<g>` 上（`translate` + `scale`），内部元素始终用绝对用户坐标，缩放平移不会改动几何。
* 图层顺序即 z 序：`layer-grid` → `layer-lines` → `layer-stations` → `layer-labels` → `layer-badges`。车站压在线上，所以线路可以放心画到车站中心；编号标签在最上层，避免被站名的白色描边切掉。

## render() 流程

1. `_resolveStyle(meta)`：把 `meta` 合并到 `DEFAULTS`，非法值回落到默认。
2. 逐条线路用 `_resolvePathPoints` 解析 `path`（圆站 1 个锚点、拉长站 2 个锚点、`point` 直接用），交给 `_buildRoundedPath` 生成 `d`。
3. 统计每条线路经过哪些车站，得到「车站 → 经过线路」映射。
4. 逐站画环（`_renderStationNode`）与站名（`_renderStationLabel`），几何统一由 `_stationGeometry` 给出。
5. 画编号标签（`_renderBadge`）。

## 车站几何

`_stationGeometry` 返回 `{ cx, cy, halfW, halfH, anchors, span, horizontal }`，站名定位与线路接驳都基于它。

**圆站**：1 个锚点 = 车站坐标；`halfW = halfH = outer/2 = 12`。

**拉长站**（`pos2` 存在）：2 个锚点 = `pos` 与 `pos2`，即两个相邻车站格的中心，格坐标相差 1（24 px），`cx/cy` 取中点。

```js
r         = (outer + inner) / 4     // 中心线半径，默认 (24+16)/4 = 10
ringWidth = (outer - inner) / 2     // 默认 4
long      = span + 2 * r            // 中心线长度，默认 24 + 20 = 44
```

用 `<rect width=long height=2r rx=r>` 画：`rx = r` 使两端半圆的圆心正好落在两个锚点上，因此直线段 = `span` = 24，外框 = `44 + 4 = 48 × 24`。线路从锚点穿过时正好经过圆弧圆心，与圆站的表现完全一致。

站名按轴分别让位：长轴方向 `halfW = span/2 + r + ringWidth/2 = 24`，短轴方向 `halfW = outer/2 = 12`，所以横躺站的左右标签会比上下标签多让 12 px。

## 拉长站的路径接驳

一条线路对同一个拉长站**只写一个节点**（不写「进 A 出 B」）。`_resolvePathPoints` 用相邻节点决定取哪一端：

* 非首节点 → 取离**前一个已解析点**更近的锚点；
* 首节点 → 向后找第一个单锚点节点当参考；
* 都找不到 → 用 `pos` 端。

车身是白色填充、画在线路之上，所以「穿过去」的那段自然被遮住，不需要额外裁剪。

## 固定圆角折线

`_buildRoundedPath` 在每个中间节点按夹角生成圆弧，核心是切点退让距离：

```
cutDist = R / tan(θ / 2)      // θ 为两段线之间的夹角
cutDist = min(cutDist, 0.45 × min(lenIn, lenOut))   // 防止短线段上圆弧反转
```

被截断时同步按 `cutDist` 反算 `effectiveR`，保证圆弧与直线仍然相切。顺逆时针由 `vIn × vOut` 的叉积符号决定 `sweep-flag`。

注意：45° 转弯时 θ = 135°，切点距离只有约 10 px，圆弧很短，视觉上是个"软角"而不是明显的大圆角——这是几何必然，不是 bug。

## 车站圆环颜色

环色推导：经过线路 ≥ 2 条 → `meta.stationRingColor`（黑）；1 条 → 该线路色；0 条 → 同为黑。`stations[].strokeColor` 可单站强制覆盖。拉长站与圆站同一套规则（按「有几条线经过该站」计，不按锚点数）。

## 编号标签

`_renderBadge` 画一个 `<circle r=12>` 加居中的白色数字，位置直接取 `badges[].pos`，与线路几何无关。

* 底色取所属线路色，数字取 `badge.text ?? line.number`。
* 两位数按 0.78、三位数按 0.6 缩字号，保证仍在圆内。
* 已挂 `click` → `onSelectLine(line, badge)`，构造函数里可传入；目前 `index.html` 没接，点了没反应，属于预留。

## 视图

* `setView(scale, tx, ty)` / `zoomBy(factor)`：scale 钳制在 0.25 ~ 4。
* `fitView(padding = 72, maxScale = 1.6)`：取 `lines / stations / labels / badges` 四层的包围盒并集（**故意排除 grid 层**，否则调试网格会把视口撑大），等比缩放并居中。首屏与复位按钮都走这里。
* 滚轮缩放以光标为锚点：`t' = p - (p - t) × (s'/s)`。

## 调试取坐标

`cellAt(clientX, clientY)` 把屏幕坐标反算成**最近的整数格点**（`Math.round`），只有 `debug` 为真时才由 SVG 的 `click` 调用：

```
user = (client - rect.left - translate) / scale
cell = round(user / gridSize)
```

结果通过 `onPickCell(cell)` 回调交给页面渲染到左下角的 `#cell-readout`，同时 `console.log` 一份。车站与编号标签的点击会 `stopPropagation`，所以点它们不会触发取坐标。拖拽超过 3 px 时不触发，避免平移结束时的误报。

## 指针捕获的坑

`pointerdown` 时**不能**立刻 `setPointerCapture`：桌面端 Chrome 会把随后的 `click` 重定向到捕获元素（这里是 `<svg>`），车站 `<g>` 上的点击监听就永远收不到；触屏因为隐式捕获的目标本来就是按下的元素，所以手机上表现正常。现在的做法是移动超过 3 px、确认是拖拽后才捕获，拖出画布仍能继续平移。

## 扩展指引

**加一个样式参数**（例如站名描边宽度）需要同步四处：

1. `metro-engine.js` 的 `DEFAULTS` 加默认值；
2. `_resolveStyle` 里读取并做类型兜底；
3. `metro-data.json` 的 `meta` 写显式值；
4. `edit.md` 参数表补一行。

**加一种图形元素**（如机场/码头图标）：在 `_initLayers` 里插新图层，`render()` 中按数据渲染即可，不要塞进 `layer-stations`，否则会被车站的点击事件和层级关系干扰。

## 已知限制

* 只支持折线（水平 / 垂直 / 45°），没有贝塞尔或圆弧线路。
* 站名不会自动避让，`label.dir` 需要人工指定；白色描边只是兜底。
* `?watch=1` 是每秒轮询 + 文本比对，不是文件监听。
* 两个相邻节点距离应大于 `2 × cornerRadius`，否则圆角会被压缩成小圆角。
* 拉长站的两个锚点应相距 1 格；写成 2 格会得到更长的胶囊，斜向或其它距离也不会报错，只会按两点连线算。
* 拉长站沿长轴共 48 px，占两格；与它相邻一格的圆站只隔 12 px，站名要放在另一侧。

## 待办

**深色模式**（尚未开发，此处仅记录需求）

* 画布背景与车站内部填充改为深色；
* 换乘站圆环与站名文字改为白色；
* 涉及位置：`meta.stationFill`、`meta.stationRingColor`，以及 `index.html` 里 `body` 的背景色、`.station-label` 的 `fill` 与描边 `stroke`（现在的白色描边是为了压在浅色底上，深色模式下要换成背景色，否则文字会糊成一团）；
* 线路色板与单线车站的环色保持不变。
