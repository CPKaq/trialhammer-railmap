# TRIALHAMMER-RAILMAP

Minecraft 服务器 TRIALHAMMER 的轨道交通线网图。纯前端单页应用，无构建、无依赖：拖拽平移、滚轮缩放、点击车站查看 MC 坐标并跳转到网页地图。

## 快速开始

页面通过 `fetch` 读取 `metro-data.json`，需要 HTTP 环境（直接双击打开 `index.html` 会被浏览器的跨域策略拦截）。任选一种：

```bash
# 有 Python
python -m http.server 8000

# 只有 Node.js（首次运行需联网下载 serve 包）
npx serve -l 8000
```

两者效果相同：都以当前目录为静态根目录，`fetch` 能正常读到 JSON。差别只在细节——`serve` 默认端口是 3000（`-l` 可指定），且会把 `/index.html` 重定向到 `/`。启动后打开 `http://localhost:8000`。

## 操作

| 操作 | 效果 |
| --- | --- |
| 拖拽画布 | 平移视图 |
| 滚轮 | 以光标为中心缩放 |
| 点击车站 | 右侧打开详情；已填坐标的车站可点「地图」跳转到网页地图 |
| 点击图例标题 | 折叠 / 展开线路列表，折叠状态会记住 |
| 右下角 `+` `−` `⟲` | 放大 / 缩小 / 复位视角 |

## URL 参数

| 参数 | 作用 |
| --- | --- |
| `?debug=1` | 显示 24 px 网格（每 4 格加深一次）；点击空白处可在左下角读取该处吸附到的格点坐标 |
| `?watch=1` | 每秒轮询 `metro-data.json`，保存后自动重绘且保持当前视角 |

两者可叠加：`?debug=1&watch=1`。

## 修改线网

站点、线路、配色全部写在 `metro-data.json` 里，无需改代码：

* 改数据 → `doc/edit.md`
* 视觉规范（线宽、圆角、车站环、线色） → `doc/design.md`
* 改渲染逻辑 → `doc/dev.md`

## 文件结构

```
index.html         页面骨架、样式、图例与交互胶水
metro-engine.js    渲染引擎：SVG 生成、缩放拖拽、自适应视图
metro-data.json    线网数据（唯一需要编辑的文件）
doc/               设计规范与开发文档
```
