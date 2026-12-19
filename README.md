# dsh-proxy-manager · DeepSeek Harness 代理管理插件

给 DeepSeek Harness（DSH）加一个「进程内」代理总控：

- **输入框旁一键开关全局代理**：不用开系统 TUN，也不用改系统代理设置；输入框左下角的「🌐 代理」胶囊里带一个迷你开关，点一下打开，DSH 进程内所有走宿主 HTTP 层的请求立刻通过代理发出；再点一下立刻恢复直连。**无需重启**。
- **一键重启 DSH**：输入框旁 `↻` 按钮（或设置页里的大按钮）——点一下变成红色「确认重启」胶囊，再点一次确认重启，桌面端会自动退出并重新打开。
- **设置 → 代理管理**：统一配置「全局代理」、「各插件独立代理」、`NO_PROXY`、保存/回读、重启。
- **插件独立代理**：只让指定插件的流量走代理，其它流量直连。已内置两个确认真实支持独立代理的入口：
  - **Codex 订阅**（`dsh-codex-subscription`）→ `DSH_CODEX_SSE_PROXY`（仅模型请求）
  - **Antigravity**（`dsh-agy-link`）→ `DSH_AGY_PROXY_URL`
- 配置持久化到 `$DSH_HOME/state/dsh-proxy-manager/config.json`，重启后自动恢复生效。

> 所有代理设置只作用于 **DSH 进程树**（宿主插件与它派生的子进程），不影响系统代理、浏览器或其它软件；也不会在本机开 TUN。

## 界面

| 位置 | 内容 |
|---|---|
| 输入框左下（composer） | 「代理」胶囊（地球图标 + 迷你开关滑块，开启为绿色；带当前代理地址提示，悬停可见）+ 圆形 `↻` 重启按钮（悬停显形、确认态变红并显示「确认重启」、重启中旋转） |
| 设置 → 左侧「代理管理」 | 代理导航图标 + 设置页：全局代理卡片、插件独立代理卡片、保存栏、重启卡片、运行信息（配置路径 / PID / 调度方式） |

- 输入框胶囊读的是服务端实时状态，任何标签页改了配置，其它标签页会跟着刷新。
- 重启按钮是**两段式确认**：第一次点击变成红色「确认重启」（5 秒内有效），第二次点击才真正触发重启；15 秒内窗口仍未关闭会在按钮提示里给出「重启未生效」提示，不会再永久卡在「重启中」。
- 样式表由客户端模块在加载时注入到 `document.head`（`#dsh-pm-style`），不需要打开设置页；图标为手绘内联 SVG（地球 / 刷新），随主题 `currentColor` 着色。

## 工作原理

1. **全局代理**：宿主插件动态加载 DSH 自带的 `@deepseek-ai/dsh-http-proxy`，调用 `installProxyFromEnvironment(env, report)`：
   - 向宿主环境写入 `HTTP_PROXY / HTTPS_PROXY / http_proxy / https_proxy / NO_PROXY / no_proxy`（关闭时恢复原值）；
   - 安装 undici 全局 dispatcher（`setGlobalDispatcher`），让 DSH 进程内 `fetch` 等出站请求走代理；
   - 插件卸载时自动还原，不污染其它进程。
   - 若宿主里找不到该模块，退回到本插件内置的 undici `Agent + ProxyAgent` 实现（同样支持回环绕过与热切换）。
2. **Codex 独立代理**：`dsh-codex-subscription` 在每次发起模型 SSE 请求时实时读取 `DSH_CODEX_SSE_PROXY`，因此写入该环境变量即可热生效；只影响 `chatgpt.com/backend-api/codex/responses` 这条模型链路，登录/刷新 token 不受影响。
3. **Antigravity 独立代理**：`dsh-agy-link` 实时读取 `DSH_AGY_PROXY_URL`（空值 = 未设置 = 跟随通用解析）。
4. **重启**（Windows）：宿主同步拉起一个 PowerShell 启动器，启动器用 `Win32_Process.Create` 把真正的重启助手挂到 WMI 服务（`WmiPrvSE`）名下 —— 这样 DSH 主进程被杀时助手不会被一起带走。助手等待约 0.8 秒让 HTTP 响应返回后，结束当前 Electron 主进程、宿主进程及其子孙进程，等待退出后再启动 `DeepSeek Harness.exe`（轮询新进程 PID 确认拉起成功），日志在状态目录的 `restart.log`。
   - 踩坑记录：① Node `detached:true` 起的 PowerShell 在 Windows 上会立即退出、脚本一行不跑；② WMI 上下文下给 `powershell.exe` 传 `-ExecutionPolicy Bypass` 会静默退出；③ 脚本参数不能叫 `-Exe` —— `powershell.exe` 会把它当成自带参数 `-ExecutionPolicy` 的前缀缩写直接报错退出，所以统一用 `-AppExe`。
   - 助手退出后若 15 秒内窗口仍在，输入框按钮会给出「重启未生效：窗口仍在运行，请手动重启或查看 restart.log」的提示。

## 安装

插件为纯 ESM、零额外运行时依赖（`react` 由 DSH 客户端提供 `require`）。安装到 DSH 桌面端 profile：

1. 把本仓库复制到 `%DSH_HOME%\profiles\<profile>\node_modules\dsh-proxy-manager`（`DSH_HOME` 默认 `C:\Users\<你>\.dsh`）。
2. 编辑 `%DSH_HOME%\profiles\<profile>\package.json`：
   - `dependencies` 里加一行，例如（把路径换成你本机的仓库位置）：
     ```json
     "dsh-proxy-manager": "file:G:/path/to/dsh-proxy-manager"
     ```
   - `dsh.profile.bundles` 数组末尾追加 `"dsh-proxy-manager"`。
3. **重启一次 DSH**（首次安装还没有插件界面，需要手动退出重开；之后就可以用插件自带的 `↻` 按钮重启了）。

> 也可以按 DSH 插件管理器的常规方式安装本地 bundle（`pnpm add` + `dsh.profile.bundles`），效果相同。

## 使用

- **开/关全局代理**：点输入框左侧「代理」胶囊。默认代理地址 `http://127.0.0.1:7897`（Clash 混合端口），可在设置页改成任意 `http://` / `https://` 代理；`socks5://` 不在此插件支持范围（undici 与 `dsh-http-proxy` 均按 HTTP CONNECT 代理工作）。
- **单独给某个插件开代理**：设置 → 代理管理 → 「插件独立代理」→ 打开该插件开关并填地址（留空 = 复用全局地址），点「保存并应用」。两个预设可同时开启，互不影响。
- **改全局地址**：设置页「全局代理」卡片填地址 → 「保存并应用」。开着全局代理时改地址会立刻换新代理（旧代理不再命中）。
- **`NO_PROXY`**：在设置页「全局代理」卡片中填写，默认 `localhost,127.0.0.1,::1`，回环流量永远直连（避免把 DSH 自己的本地 Web 服务送进代理）。
- **环境变量代理提醒**：如果 DSH 是从带 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 的环境里启动的（例如 Windows「用户环境变量」里留着代理），DSH 核心自己会在启动时按这些变量装一层代理，插件开关关掉后它仍然生效。此时设置页全局代理卡片、对应插件卡片以及输入框胶囊都会给出黄色提醒并列出具体变量；把用户环境变量里的这些条目删掉并重启 DSH，状态就会回到「当前直连」。
- **一键重启**：输入框右侧或设置页底部的重启按钮会关闭 DeepSeek Harness 并自动重新打开；重启前插件会清掉进程里继承的代理环境变量，让新进程从干净环境起步（是否走代理由插件开关决定）。

### 关于 `DSH_CODEX_SSE_PROXY` 的边界

- 只对「当前会话的模型 SSE 请求」生效（插件源码只在 `area === "model" && requestFetch === true` 时读取该变量）；Codex 的登录 / token 刷新 / WebSocket 模式不走它。
- 若 Codex 的其它链路也需要代理，可把全局代理打开（或给 DSH 启动环境设置 `HTTPS_PROXY`）。
- 值必须是 `http://` 或 `https://` 开头的代理 URL，否则 Codex 插件会报 `Invalid DSH_CODEX_SSE_PROXY`。

## HTTP API

所有请求由宿主插件在同一个 DSH Web 服务上提供：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/dsh-proxy-manager/state` | 读取当前配置、运行时状态、环境变量生效情况（含 `runtime.ambient` 启动环境代理）、宿主模块来源 |
| POST | `/api/dsh-proxy-manager/config` | 保存并热应用配置；需要请求头 `x-dsh-proxy-manager: 1`，请求体直接是下面的配置对象 |
| POST | `/api/dsh-proxy-manager/restart` | 重启桌面端；需要请求头 `x-dsh-proxy-manager: 1`，请求体 `{ "confirm": true }` |

配置对象：

```json
{
  "global": {
    "enabled": true,
    "url": "http://127.0.0.1:7897",
    "noProxy": "localhost,127.0.0.1,::1"
  },
  "entries": {
    "codex-sse": { "enabled": true, "url": "http://127.0.0.1:7897" },
    "agy": { "enabled": false, "url": "" }
  }
}
```

- `global.noProxy` 会强制附加 `localhost,127.0.0.1,::1,[::1]`，不需要手写。
- `entries["codex-sse"].url` / `entries.agy.url` 留空表示复用 `global.url`。
- 写接口带自定义头 `x-dsh-proxy-manager: 1`（跨站表单无法伪造该头），并校验 JSON 结构；不合法直接 4xx，不落盘。
- 代理地址省略协议时自动补 `http://`。配置文件（`config.json`）为本机明文；若地址里带 `user:pass@`，请自行注意本机访问权限。

## 文件布局

```
dsh-proxy-manager/
├─ lib/index.js       # 宿主插件：环境变量/undici 全局代理、插件独立代理预设、配置持久化、重启
├─ lib/client.js      # 客户端模块：输入框胶囊、重启按钮、设置页（React，无构建步骤）
├─ cordis.patch.yml   # bundle patch：把 dsh-proxy-manager 插入插件图
├─ test/unit.test.js  # 单元测试（纯函数）
├─ test/host.test.js  # 端到端测试（临时 DSH_HOME + 真实 HTTP 代理桩 + 真实 dsh-http-proxy）
└─ package.json
```

## 开发与测试

要求 Node.js ≥ 20（使用内置 `node:test`）。

```powershell
cd dsh-proxy-manager
node --test
```

端到端测试不联网、不触碰真实 DSH 数据：启动两个本机假代理和一个本机目标服务，验证 `fetch` 真实经代理、回环直连、热切换、持久化恢复、卸载还原、重启守卫等。

## 已知限制

- 自动重启仅支持 Windows 桌面端；其它平台调用重启接口返回 501，请手动重启。
- 全局代理覆盖面 = DSH 进程内走宿主 HTTP 层（undici / fetch）的请求；插件若自己用别的网络栈（如直接起子进程且未透传环境变量）需要单独配置。
- 插件独立代理只对已内置且确认支持环境变量注入的插件生效（Codex 订阅、Antigravity）；新增插件需要在该插件源码确认读取的环境变量名后，在 `lib/index.js` 的 `PRESETS` 里补一项。
- 首次安装（或升级 bundle 代码）后需要重启一次 DSH 才会加载。之后由插件内 `↻` 负责重启。

## 许可

MIT © 2026 YG
