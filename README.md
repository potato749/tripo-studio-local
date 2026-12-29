# Tripo Studio Local

> 把你**自己已登录的 Tripo Studio 网页会话**变成一个本地 3D 生成工作流 —— 命令行 + AI Agent 技能（SKILL.md），不需要官方 API Key，没有前端页面。

用一句话或一张图生成 3D 模型，导出 `GLB / FBX / OBJ / STL / USDZ / 3MF` 到本地。给 AI Agent（DSH、Claude Code 等支持 `SKILL.md` 的工具）用，也可以直接在终端里敲。

<p align="center"><img src="docs/preview.png" width="520" alt="示例输出：由本工具生成并导出的 PBR 模型（GLB，Blender 渲染）"></p>

![终端流程示意（命令与输出格式以实际运行结果为准）](docs/demo.svg)

## 特性

- **文生 3D / 图生 3D**：`t2m`、`i2m`（自动上传参考图 → 审核 → 提交）
- **一个命令跑完全程**：`--wait` 提交、轮询、下载一步到位；也可分步 `status` / `wait` / `result`
- **多格式导出**：`export --format glb|gltf|fbx|obj|stl|usdz|3mf`
- **额度与资产查询**：`quota`、`profile`、`assets`、`history`
- **会话续期**：`live-sync --watch` 通过 CDP 接住网页自己刷新出的 JWT，调试窗口开着就能长期用
- **零依赖**：纯 Node.js 22+（内置 `fetch` / `WebSocket` / `crypto`），没有 `npm install` 步骤
- **Agent 友好**：仓库根目录的 [SKILL.md](SKILL.md) 就是技能说明，DSH 等工具可直接加载

## 工作原理

```
调试版 Edge（端口 9333，已登录 studio.tripo3d.com）
        │  CDP：读取 Cookie / 监听网页自己发出的 Bearer JWT
        ▼
scripts/live-sync.mjs ──▶ ~/.tripo-workflow/session.json（jwt + cookie + deviceId，仅本机）
        │
        ▼
src/tripo.mjs  TripoClient ──▶ https://api-cn.tripo3d.com/v2/studio/...（网页端同款接口）
        │
        ▼
src/cli.mjs  ──▶ 下载模型文件到 ./tripo-out/ 或 --out 指定路径
```

会话文件里的 JWT 由网页端自己维护；`live-sync --watch` 只做“旁听”和落盘，不碰你的密码。

## 环境要求

- **Node.js ≥ 22**（需要全局 `WebSocket`）
- Windows（PowerShell 脚本）或 macOS / Linux（bash 脚本）
- 一个已登录 Tripo Studio 的浏览器会话（推荐用本仓库的 `debug-edge` 脚本启动独立配置的调试 Edge）

## 安装

### 方式 A：作为 Agent 技能（推荐）

把仓库放进技能目录即可（DSH 默认 `~/.dsh/skills/`）：

```powershell
# PowerShell
git clone https://github.com/potato749/tripo-studio-local "$HOME\.dsh\skills\tripo-studio-local"
```

```bash
# bash
git clone https://github.com/potato749/tripo-studio-local ~/.dsh/skills/tripo-studio-local
```

之后对 Agent 说“用本地 Tripo 生成一个低多边形宝箱”之类的话，它会读取 `SKILL.md` 并调用下面的命令。
其它支持 `SKILL.md` 的 agent（Claude Code 等）同理，放进对应 skills 目录。

### 方式 B：当普通 CLI 用

```bash
git clone https://github.com/potato749/tripo-studio-local
cd tripo-studio-local
node src/cli.mjs help
```

可选：`npm link` 后可直接用 `tripo-local` 命令（与官方 `tripo` CLI 不重名）。

## 快速开始

```powershell
# 1) 启动调试 Edge（独立配置目录，端口 9333），在弹出的窗口里登录 studio.tripo3d.com
powershell -ExecutionPolicy Bypass -File scripts/debug-edge.ps1

# 2) 抓取并持续同步会话（保持这个终端/调试窗口开着）
node scripts/live-sync.mjs --watch

# 3) 另一个终端：确认会话与额度（不消耗额度）
node src/cli.mjs quota

# 4) 文生 3D：提交 → 等待 → 下载
node src/cli.mjs t2m --prompt "a low-poly treasure chest, stylized" --wait --out out/chest.glb

# 5) 图生 3D
node src/cli.mjs i2m --image .\ref.png --wait --out out/ref.glb

# 6) 导出其它格式
node src/cli.mjs export <project-or-operator-id> --format fbx --out out/model.fbx
```

> macOS / Linux 用 `bash scripts/debug-edge.sh` 启动调试浏览器（需要本机装有 Edge/Chromium）。
> 首次抓取也可以只跑一次 `node scripts/capture-session.mjs`；日常使用推荐 `live-sync.mjs --watch`。

## 命令参考

| 命令 | 说明 |
|---|---|
| `node src/cli.mjs help` | 查看全部命令与选项 |
| `node src/cli.mjs login` | 打印会话捕获步骤 |
| `node src/cli.mjs profile` | 账号资料 |
| `node src/cli.mjs quota` | 额度（智能网格生成 / UV 编辑等） |
| `node src/cli.mjs assets [--size 20] [--offset 0]` | 资产列表 |
| `node src/cli.mjs models` | 已知模型版本列表 |
| `node src/cli.mjs t2m --prompt "..." [opts]` | 文生 3D |
| `node src/cli.mjs i2m --image x.png [opts]` | 图生 3D |
| `node src/cli.mjs status <id>` | 查一次进度 |
| `node src/cli.mjs wait <id> [--timeout 600]` | 阻塞轮询直到完成 |
| `node src/cli.mjs result <id> [--format gltf] [--out file]` | 下载已完成模型 |
| `node src/cli.mjs export <id> --format glb\|gltf\|fbx\|obj\|stl\|usdz\|3mf [--out file]` | 服务端导出并下载 |
| `node src/cli.mjs history <id>` | 任务历史 / 版本 |

### `t2m` / `i2m` 选项

| 选项 | 默认 | 说明 |
|---|---|---|
| `--model <version>` | `v3.1-20260211` | 模型版本（见 `models`） |
| `--face-limit <n>` | `2000000` | 面数上限 |
| `--no-pbr` / `--no-texture` | PBR、贴图开启 | 关闭 PBR 材质 / 贴图 |
| `--quad` | 关 | 四边面 |
| `--parts` | 关 | 生成分件 |
| `--smart-poly` | 关 | 智能减面 |
| `--geometry-quality` | `detailed` | `detailed` / `standard` |
| `--texture-quality` | `detailed` | `detailed` / `standard` |
| `--texture-alignment` | `original_image` | `original_image` / `geometry` |
| `--negative "..."` | 空 | 负向提示词 |
| `--image-autofix` | 关 | 参考图自动修复（i2m） |
| `--seed <n>` | 无 | 随机种子 |
| `--wait` | 关 | 等待完成并下载结果 |
| `--out <file>` | `./tripo-out/<id>.glb` | 输出文件（配合 `--wait`） |
| `--timeout <sec>` | `600` | 等待超时 |

> `GLB` 在导出接口里的 `format` 是 `gltf`，CLI 已自动换算。
> 进度轮询用 **operator id**，项目详情用 **project id**；CLI 的 `resolveIds` 两种 id 都能解析。

## 会话维护

| 操作 | 命令 |
|---|---|
| 启动调试 Edge（端口 9333，独立配置） | `powershell -ExecutionPolicy Bypass -File scripts/debug-edge.ps1`（Win）/ `bash scripts/debug-edge.sh`（macOS/Linux） |
| 一次性抓 Cookie + JWT | `node scripts/capture-session.mjs [port]` |
| 常驻续期（推荐） | `node scripts/live-sync.mjs --watch` |
| 单次同步当前 JWT | `node scripts/live-sync.mjs` |
| 定时用 Cookie 刷新 JWT | `node scripts/keepalive.mjs [--loop --interval 1800]` |

**会话是怎么维持的**

- 网页端登录后持有 `ory_kratos_session` Cookie（约 30 天）和短期 Bearer JWT（约 30 分钟）。
- `capture-session.mjs` 通过 CDP 读取 Cookie，并重载 Studio 标签页监听网页自己请求里的 `Authorization: Bearer ...`，把 `{jwt, cookie, deviceId}` 写到 `~/.tripo-workflow/session.json`。
- `live-sync.mjs --watch` 常驻监听页面流量：网页自己刷新 JWT 时顺手落盘；页面闲置导致 token 快过期时自动重载页面让网页重新换取 JWT。
- 所以：**调试 Edge 窗口保持打开、停在 Studio 页面即可长期使用**。服务端仍可随时吊销会话（改密码、风控、接口改版）；此时在调试窗口重新登录，再跑一次 `live-sync.mjs`，CLI 不用重启。

**安全提醒**

- `~/.tripo-workflow/session.json` 等同你的登录态：不要提交、不要外发、不要贴到对话里。
- 调试端口 9333 只绑定本机；用完可关掉调试窗口。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `TRIPO_DATA_DIR` | `~/.tripo-workflow` | 会话与 Edge 配置目录 |
| `TRIPO_SESSION_FILE` | `<DATA_DIR>/session.json` | 会话文件路径 |
| `TRIPO_WORK_DIR` | `./tripo-out` | 默认输出目录 |
| `TRIPO_CDP_PORT` | `9333` | 调试端口 |
| `TRIPO_API_BASE` | `https://api-cn.tripo3d.com` | 接口地址（默认国内站） |
| `TRIPO_AUTH_BASE` | `https://auth-cn.tripo3d.com` | 刷新 JWT 的地址 |
| `TRIPO_APP_VERSION` | `1.0.0` | 请求头 `x-tripo-app-version` |

## 接口速查（逆向自 Studio 前端 + 实测）

Base：`https://api-cn.tripo3d.com`；鉴权：`Authorization: Bearer <jwt>`；响应信封 `{code: 0, data}`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v2/studio/user/profile/detail` | 账号资料 |
| POST | `/v2/studio/operation/quota` | 额度 |
| GET | `/v2/studio/assets/v2?asset_type=mine&offset=0&size=20&type=all` | 资产列表（`projects[].id` = project id，`projects[].operator` = operator id） |
| POST | `/v2/studio/operation/text_to_model` | 文生 3D，body = `{prompt, …设置}` |
| POST | `/v2/studio/operation/image_to_model` | 图生 3D，body = `{image: {bucket, key}, …设置}` |
| POST | `/v2/studio/operation/multiview_to_model` | 多视图 |
| POST | `/v2/studio/progress` | `{ids: [operator_id…]}` 查进度 / 状态 |
| GET | `/v2/studio/project/detail/v3/{project_id}` | 项目详情（`model_url` 等） |
| GET | `/v2/studio/project/history/{id}` | 历史版本 |
| POST | `/v2/studio/operation/export` | 导出 `{project_id, operator_id, name, format}`（GLB 的 format 是 `gltf`；缺 `name` 报 `1004 field "name" is not set`） |
| POST | `/v2/studio/operation/download_with_name` | `{file_name, operator_id}` → `{model_url}` |
| POST | `/v2/studio/operation/free-retry/{id}` | 免费重试 |
| POST | `/v2/studio/storage/temporary_token` | `{client: 'baidu', format}` → 临时 STS 凭证（S3 上传参考图，SigV4） |
| POST | `/v2/studio/audit/image` | `{image: {bucket, key}}` 参考图审核 |

默认设置对象（与网页端一致）：

```json
{
  "model_version": "v3.1-20260211",
  "face_limit": 2000000,
  "geometry_quality": "detailed",
  "texture_quality": "detailed",
  "texture_alignment": "original_image",
  "pbr": true, "texture": true, "quad": false,
  "generate_parts": false, "smart_poly": false,
  "enable_image_autofix": false, "negative_prompt": ""
}
```

接口是网页端自用的私有接口，字段可能随前端改版变化；变动时改 `src/tripo.mjs` 即可，CLI 与 SKILL 不用动。

## 排错

| 现象 | 处理 |
|---|---|
| `No session file at …` | 还没抓会话：`debug-edge.ps1` → 登录 → `node scripts/live-sync.mjs --watch` |
| `SessionExpiredError` / 401 | 调试 Edge 窗口保持打开并停在 Studio 页面，跑 `node scripts/live-sync.mjs`；仍失败就重新登录 |
| `No studio.tripo3d.com page on debug port 9333` | 调试 Edge 没开或没打开 Studio 标签页；先跑 `debug-edge.ps1` |
| 图生 3D 报 `Image audit did not pass` | 参考图未过审，换一张图 |
| `export` 报 `field "name" is not set` | 旧版本问题，当前 CLI 已自动带 `name`；若自写调用记得传 `name` |
| `WebSocket is not defined` | Node 版本太低，升级到 22+ |
| 进度一直 `?` | 用 operator id 轮询；任务刚提交时稍等几秒再查 |
| 想换一个账号 | 关掉调试 Edge，删 `~/.tripo-workflow/edge-profile` 后重新启动并登录 |

## 合规与免责

- 这是**个人本地使用**的桥接工具：接口是 Studio 网页端自用的，没有公开文档，随时可能改或失效。
- 工具**不绕过**计费、审核与配额：消耗的是你账号的额度，参考图仍走 Tripo 的审核。
- 只使用**你自己**已登录的账号；请遵守 [Tripo 的服务条款](https://www.tripo3d.com/)。因使用本工具导致的账号问题由使用者自行承担。
- 官方给开发者的正规通道是 [developers.tripo3d.com](https://developers.tripo3d.com) 的 API Key（`tsk_…`）；需要长期稳定、多机部署或商用，请改用官方 API。
- 软件按 MIT 协议提供，不附带任何担保。

## 目录

```
tripo-studio-local/
  SKILL.md                    Agent 技能说明（DSH / Claude Code 等可直接加载）
  README.md
  LICENSE                    MIT
  package.json
  src/
    cli.mjs                  命令行入口（t2m / i2m / wait / result / export …）
    tripo.mjs                TripoClient：请求封装、参考图上传、提交、进度、详情、导出下载
    session.mjs              会话读写、JWT 刷新、SessionExpiredError
    config.mjs               接口地址、会话路径、默认设置、模型版本
  scripts/
    debug-edge.ps1 / .sh     启动调试 Edge（独立配置，端口 9333）
    capture-session.mjs      一次性抓 Cookie + JWT
    live-sync.mjs            从 CDP 流量接住 JWT；--watch 常驻续期
    keepalive.mjs            用 Cookie 定时刷新 JWT
  docs/
    preview.png              示例输出渲染图（由本工具生成的 GLB 在 Blender 中渲染）
    demo.svg                 终端流程示意卡
```

## License

[MIT](LICENSE)
