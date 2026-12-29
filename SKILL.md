---
name: tripo-studio-local
description: 用本机已登录的 Tripo Studio 网页会话（调试 Edge + CDP，非官方 API Key）生成 3D 模型：文生 3D、图生 3D、查询进度、导出并下载 GLB/FBX/OBJ/STL/USDZ/3MF。当用户要“生成/制作 3D 模型、文生 3D、图生 3D、把图片转成 3D、导出/转换 3D 格式、用 Tripo Studio 本地工作流”，且本机已登录 Studio 会话时使用。Requires Node 22+ and a captured Tripo Studio session.
---

# Tripo Studio Local（本地 3D 工作流）

用本机浏览器会话调用 Tripo Studio 网页端自带的接口，把提示词或参考图变成 3D 模型文件。
不依赖官方 API Key，但依赖本机已登录的 Studio 会话；**生成会消耗该账号的额度**。

## 前置条件（缺一不可）

1. Node.js 22+（需要全局 `fetch` 与 `WebSocket`）。
2. 调试版 Edge（端口 9333）开着，且已登录 <https://studio.tripo3d.com>。
3. 本地会话文件 `~/.tripo-workflow/session.json` 存在且未过期。

下文 `<skill>` 指本 SKILL.md 所在目录（仓库根目录）。命令在任意工作目录执行都可以，只需写对 `<skill>` 的路径。

## 命令

```powershell
node <skill>/src/cli.mjs help                       # 全部命令与参数
node <skill>/src/cli.mjs login                      # 会话捕获步骤说明
node <skill>/src/cli.mjs quota                      # 账号额度（不消耗额度）
node <skill>/src/cli.mjs profile                    # 账号资料
node <skill>/src/cli.mjs assets [--size 20]         # 资产列表
node <skill>/src/cli.mjs models                     # 可用模型版本
node <skill>/src/cli.mjs t2m --prompt "..." [opts]  # 文生 3D
node <skill>/src/cli.mjs i2m --image x.png [opts]   # 图生 3D（上传参考图 → 审核 → 提交）
node <skill>/src/cli.mjs status <id>                # 查一次进度
node <skill>/src/cli.mjs wait <id> [--timeout 600]  # 阻塞到任务结束
node <skill>/src/cli.mjs result <id> [--format glb] [--out file]   # 下载已完成模型
node <skill>/src/cli.mjs export <id> --format glb|gltf|fbx|obj|stl|usdz|3mf [--out file]
node <skill>/src/cli.mjs history <id>               # 任务历史 / 版本
```

`t2m` / `i2m` 的选项：

```
--model <version>            默认 v3.1-20260211；可选见 models
--face-limit <n>             默认 2000000
--no-pbr / --no-texture / --quad / --parts / --smart-poly
--geometry-quality detailed|standard
--texture-quality detailed|standard
--texture-alignment original_image|geometry
--negative "..."
--image-autofix / --seed <n>
--wait                       等待完成并下载结果
--out <file>                 输出文件（配合 --wait；默认 ./tripo-out/<id>.glb）
```

## 典型流程

```powershell
# 先确认会话与额度（免费）
node <skill>/src/cli.mjs quota

# 文生 3D：提交 + 等待 + 下载 GLB（通常 1–5 分钟）
node <skill>/src/cli.mjs t2m --prompt "a low-poly treasure chest, stylized" --wait --out out/chest.glb

# 图生 3D：上传参考图，审核通过后生成
node <skill>/src/cli.mjs i2m --image .\ref.png --wait --out out/ref.glb

# 异步：先提交，稍后再取
node <skill>/src/cli.mjs t2m --prompt "..."
node <skill>/src/cli.mjs wait <operator-id> --timeout 900
node <skill>/src/cli.mjs result <operator-id> --out out/model.glb

# 导出其它格式（会请求服务端导出并下载）
node <skill>/src/cli.mjs export <id> --format fbx --out out/model.fbx
```

## 使用规则

- **额度**：每次提交都消耗用户 Tripo 账号额度。提交前先 `quota`；不要为了试错反复提交，不要并发批量提交，一次一个任务。
- **等待**：优先带 `--wait` 一次跑完；`wait` 内部每 3 秒轮询一次。命令超时或中断后用 `status <id>` / `wait <id>` / `result <id>` 续上，**不要重新提交**（会再扣一次额度）。
- **ID**：进度与导出轮询用 operator id；项目详情用 project id。CLI 的 `resolveIds` 两种 id 都能解析，拿不准就把用户给的 id 原样传入。
- **会话过期**（`SessionExpiredError` / 401）：让用户确认调试 Edge 窗口仍停在已登录的 studio 页面，然后运行
  `node <skill>/scripts/live-sync.mjs`（一次性）或 `--watch`（常驻续期），再重试命令。
  不要让用户在对话里贴密码、Cookie 或 JWT；不要读取/打印 `session.json` 的内容。
- **参考图**：`i2m` 会走 Tripo 的图片审核，未通过会报错；换图或重试，不要绕过。
- **输出**：默认写到当前目录的 `./tripo-out/`，可用 `--out` 指定。完成后报告绝对路径、格式与文件大小；GLB 适合直接交给 Blender / Three.js / Unity 等下游。

## 会话维护

| 操作 | 命令 |
|---|---|
| 启动调试 Edge（独立配置，端口 9333） | `powershell -ExecutionPolicy Bypass -File <skill>/scripts/debug-edge.ps1` |
| 一次性抓 Cookie/JWT | `node <skill>/scripts/capture-session.mjs` |
| 常驻续期（推荐，调试窗口保持打开即可） | `node <skill>/scripts/live-sync.mjs --watch` |
| 单次同步当前 JWT | `node <skill>/scripts/live-sync.mjs` |
| 定期刷新 JWT（Cookie 仍在时） | `node <skill>/scripts/keepalive.mjs [--loop --interval 1800]` |

首次使用：`debug-edge.ps1` → 在弹出的 Edge 里登录 Studio → `live-sync.mjs --watch` → 重试命令。
数据目录默认 `~/.tripo-workflow`（可用 `TRIPO_DATA_DIR` 改）。会话文件含 JWT/Cookie，**绝不能提交到仓库或分享给别人**。

## 限制

- 接口是 Studio 网页端自用的私有接口：没有公开文档，没有稳定性承诺，字段可能随时变化（变化时改 `src/tripo.mjs`）。
- 不绕过计费、审核与配额，只使用自己账号的额度与权益。
- 仅面向个人本地使用，请自行遵守 Tripo 的服务条款；长期稳定 / 多机部署请改用官方 API Key（<https://developers.tripo3d.com>）。
