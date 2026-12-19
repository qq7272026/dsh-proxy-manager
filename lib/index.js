/**
 * dsh-proxy-manager — DeepSeek Harness 代理管理插件（Host 侧）。
 *
 * 能力：
 *  - 全局代理：给 DSH 主机进程装一个可随时热开关的 undici 全局代理调度器，
 *    优先复用宿主自带的 @deepseek-ai/dsh-http-proxy（与 dsh-web-fetch 等联动），
 *    找不到时退回内置 undici Agent + ProxyAgent 实现。
 *  - 插件独立代理：管理个别插件自己的代理环境变量（如 Codex 订阅的
 *    DSH_CODEX_SSE_PROXY、agy-link 的 DSH_AGY_PROXY_URL），只影响该插件。
 *  - 重启助手：一键关闭并自动重新打开 DeepSeek Harness（Windows）。
 *  - HTTP API（同源，供浏览器端 bundle 调用）：
 *      GET  /api/dsh-proxy-manager/state
 *      POST /api/dsh-proxy-manager/config   (header: x-dsh-proxy-manager: 1)
 *      POST /api/dsh-proxy-manager/restart  (header: x-dsh-proxy-manager: 1, body: {confirm:true})
 *  - 状态持久化：$DSH_HOME/state/dsh-proxy-manager/config.json
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const name = "dsh-proxy-manager";
export const inject = ["webServer"];

const API_BASE = "/api/dsh-proxy-manager";
const PROXY_ENV_NAMES = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY"];
const AMBIENT_ENV_NAMES = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY", "no_proxy", "NO_PROXY"];
const LOOPBACK_NO_PROXY = ["localhost", "127.0.0.1", "::1", "[::1]"];
const DEFAULT_NO_PROXY = LOOPBACK_NO_PROXY.join(",");
const DEFAULT_PROXY_URL = "http://127.0.0.1:7897";
const BODY_LIMIT = 64 * 1024;

/** 支持「独立代理」的插件清单：每项对应一个插件自己读取的环境变量。 */
export const PROXY_PRESETS = Object.freeze([
  {
    id: "codex-sse",
    env: "DSH_CODEX_SSE_PROXY",
    plugin: "dsh-codex-subscription",
    label: "Codex 订阅 · 模型请求",
    hint: "只作用于 Codex 模型请求的 SSE / requestFetch 通道（chatgpt.com/backend-api/codex/responses）；登录与刷新 token 不走它，会跟随全局代理或系统代理。",
  },
  {
    id: "agy",
    env: "DSH_AGY_PROXY_URL",
    plugin: "dsh-agy-link",
    label: "Antigravity（agy-link）",
    hint: "覆盖 agy-link 的 proxyUrl 配置，只影响 agy 自己发出的请求及其子进程。",
  },
]);

/* -------------------------------------------------------------------------- */
/* 运行时状态                                                                  */
/* -------------------------------------------------------------------------- */

const state = {
  paths: null,
  config: null,
  queue: Promise.resolve(),
  ready: null,
  bootError: null,
  configLoadError: null,
  global: { disposer: null, key: "", runtime: { active: false, url: "", error: null, warnings: [] } },
  entryBook: new Map(), // env 名 -> { had: boolean, prev: string | undefined }
  entryRuntime: {},
  hostHttpProxy: undefined, // undefined=未探测, null=不可用, module=已加载
  hostModuleNote: "",
  restartScheduled: false,
  ambient: null,
};

/**
 * 抓取「插件接管之前」进程里已有的代理环境变量。
 * DSH 核心启动时会先按启动环境安装一层代理（HTTP_PROXY / HTTPS_PROXY 等），
 * 插件关闭自己的开关只是撤掉插件这一层，恢复的正是这些启动值——它们仍会让流量走代理。
 */
export function captureAmbientEnv(env = process.env) {
  const values = {};
  for (const envName of AMBIENT_ENV_NAMES) {
    const raw = env[envName];
    if (typeof raw === "string" && raw.trim()) values[envName] = raw.trim();
  }
  const pick = (...names) => {
    for (const envName of names) {
      if (values[envName]) return values[envName];
    }
    return null;
  };
  const httpsProxy = pick("HTTPS_PROXY", "https_proxy");
  const httpProxy = pick("HTTP_PROXY", "http_proxy");
  const allProxy = pick("ALL_PROXY", "all_proxy");
  const effectiveUrl = httpsProxy || httpProxy || allProxy || null;
  const unique = [];
  for (const envName of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) {
    const value = values[envName];
    if (value && !unique.some((item) => item.value === value)) unique.push({ name: envName, value });
  }
  const entries = {};
  for (const preset of PROXY_PRESETS) {
    const raw = env[preset.env];
    entries[preset.id] = typeof raw === "string" && raw.trim() ? { env: preset.env, value: raw.trim() } : null;
  }
  return {
    active: Boolean(effectiveUrl),
    url: effectiveUrl,
    summary: unique.map((item) => `${item.name}=${item.value}`).join("  "),
    values,
    entries,
  };
}

function serializeError(error) {
  if (error instanceof Error) return error.message || error.name || "Error";
  const text = String(error ?? "");
  return text || "未知错误";
}

function resolvePaths() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  const stateDir = path.join(home, "state", "dsh-proxy-manager");
  return { home, stateDir, configFile: path.join(stateDir, "config.json") };
}

/* -------------------------------------------------------------------------- */
/* 配置读写与校验                                                              */
/* -------------------------------------------------------------------------- */

export function defaultConfig() {
  return {
    global: { enabled: false, url: DEFAULT_PROXY_URL, noProxy: DEFAULT_NO_PROXY },
    entries: Object.fromEntries(PROXY_PRESETS.map((preset) => [preset.id, { enabled: false, url: "" }])),
  };
}

/** 规范化代理地址；只接受 http:// 或 https://（无协议时补 http://）。 */
export function normalizeProxyUrl(raw) {
  let text = String(raw ?? "").trim();
  if (!text) throw new Error("代理地址为空");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`代理地址格式无效：${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`仅支持 http:// 或 https:// 代理（不支持 ${url.protocol.replace(/:$/, "")}）`);
  }
  if (!url.hostname) throw new Error(`代理地址缺少主机名：${raw}`);
  let href = url.href;
  if (url.pathname === "/" && !url.search && !url.hash) href = href.slice(0, -1);
  return href;
}

/** 规范化 NO_PROXY：去重、小写，并始终附加本机回环地址。 */
export function normalizeNoProxyList(value) {
  const parts = String(value ?? "")
    .split(/[,\s]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const merged = [];
  for (const part of [...parts, ...LOOPBACK_NO_PROXY]) {
    if (!merged.includes(part)) merged.push(part);
  }
  return merged;
}

export function normalizeConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("配置内容必须是对象");
  const base = defaultConfig();
  const globalIn = raw.global && typeof raw.global === "object" ? raw.global : {};
  const globalEnabled = globalIn.enabled === true;
  let globalUrl = typeof globalIn.url === "string" ? globalIn.url.trim() : "";
  if (globalUrl) globalUrl = normalizeProxyUrl(globalUrl);
  if (globalEnabled && !globalUrl) throw new Error("开启全局代理前请先填写代理地址（例如 http://127.0.0.1:7897）");
  const noProxy = normalizeNoProxyList(typeof globalIn.noProxy === "string" ? globalIn.noProxy : base.global.noProxy).join(",");

  const entries = {};
  for (const preset of PROXY_PRESETS) {
    const entryIn = raw.entries && typeof raw.entries === "object" && raw.entries[preset.id] && typeof raw.entries[preset.id] === "object" ? raw.entries[preset.id] : {};
    const enabled = entryIn.enabled === true;
    let url = typeof entryIn.url === "string" ? entryIn.url.trim() : "";
    if (url) url = normalizeProxyUrl(url);
    if (enabled && !url && !globalUrl) {
      throw new Error(`${preset.label} 已开启但未填写代理地址，且全局代理地址也为空`);
    }
    entries[preset.id] = { enabled, url };
  }
  return { global: { enabled: globalEnabled, url: globalUrl, noProxy }, entries };
}

function loadStoredConfig() {
  try {
    const text = readFileSync(state.paths.configFile, "utf8");
    return normalizeConfig(JSON.parse(text));
  } catch (error) {
    if (error && error.code === "ENOENT") return defaultConfig();
    state.configLoadError = `配置文件读取失败，已使用默认配置：${serializeError(error)}`;
    return defaultConfig();
  }
}

function saveStoredConfig(config) {
  mkdirSync(state.paths.stateDir, { recursive: true });
  const tempFile = `${state.paths.configFile}.tmp-${process.pid}`;
  writeFileSync(tempFile, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  renameSync(tempFile, state.paths.configFile);
}

/* -------------------------------------------------------------------------- */
/* 全局代理：优先复用宿主 @deepseek-ai/dsh-http-proxy                          */
/* -------------------------------------------------------------------------- */

let undiciPromise = null;
function undiciAnchors() {
  const dirs = [];
  const push = (dir) => {
    if (typeof dir !== "string" || dir.length < 3 || !path.isAbsolute(dir)) return;
    try {
      const real = statSync(dir).isDirectory() ? dir : path.dirname(dir);
      if (!dirs.includes(real)) dirs.push(real);
    } catch {
      /* 忽略不存在的路径 */
    }
  };
  for (const arg of process.argv.slice(1)) push(arg);
  push(path.dirname(process.execPath));
  push(path.join(path.dirname(process.execPath), "resources", "app", "dsh"));
  if (state.paths) push(state.paths.home);
  return dirs;
}

/**
 * 取 undici：优先按插件自身位置 import；若插件以 link/file 方式装在别处导致裸解析失败，
 * 再从宿主进程参数（runtimeDir / profileDir）与安装目录逐级 require。
 */
function loadUndici() {
  if (!undiciPromise) {
    undiciPromise = (async () => {
      let firstError = null;
      try {
        return await import("undici");
      } catch (error) {
        firstError = error;
      }
      for (const dir of undiciAnchors()) {
        try {
          const req = createRequire(path.join(dir, "package.json"));
          const mod = req("undici");
          if (mod && typeof mod === "object") return mod;
        } catch {
          /* 换下一个锚点 */
        }
      }
      throw new Error(`无法加载 undici：${serializeError(firstError)}`);
    })();
  }
  return undiciPromise;
}

async function discoverHostHttpProxy() {
  const candidates = [];
  const seen = new Set();
  const add = (dir) => {
    if (typeof dir !== "string" || dir.length < 3) return;
    let full;
    try {
      full = path.resolve(dir);
    } catch {
      return;
    }
    if (seen.has(full)) return;
    seen.add(full);
    candidates.push(full);
  };
  for (const arg of process.argv.slice(1)) {
    if (typeof arg !== "string" || arg.length > 2048 || !path.isAbsolute(arg)) continue;
    add(arg);
    add(path.dirname(arg));
  }
  const exeDir = path.dirname(process.execPath);
  add(path.join(exeDir, "resources", "app", "dsh"));
  add(path.join(exeDir, "app", "dsh"));
  add(path.join(exeDir, "resources", "app"));

  const relPaths = [
    "node_modules/@deepseek-ai/dsh-http-proxy/package.json",
    "dsh/node_modules/@deepseek-ai/dsh-http-proxy/package.json",
    "resources/app/dsh/node_modules/@deepseek-ai/dsh-http-proxy/package.json",
  ];
  const notes = [];
  for (const dir of candidates) {
    for (const rel of relPaths) {
      const pkgFile = path.join(dir, ...rel.split("/"));
      if (!existsSync(pkgFile)) continue;
      let entry = "lib/index.js";
      try {
        const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
        const pick = typeof pkg.exports === "string" ? pkg.exports : pkg.exports?.["."] ?? pkg.main;
        if (typeof pick === "string") entry = pick;
        else if (pick && typeof pick === "object") entry = pick.import ?? pick.node ?? pick.default ?? entry;
      } catch (error) {
        notes.push(`读取 ${pkgFile} 失败：${serializeError(error)}`);
        continue;
      }
      const file = path.resolve(path.dirname(pkgFile), entry);
      if (!existsSync(file)) {
        notes.push(`入口不存在：${file}`);
        continue;
      }
      try {
        const mod = await import(pathToFileURL(file).href);
        if (mod && typeof mod.installProxyFromEnvironment === "function") {
          state.hostModuleNote = `复用宿主模块：${file}`;
          return mod;
        }
        notes.push(`${file} 未导出 installProxyFromEnvironment`);
      } catch (error) {
        notes.push(`加载 ${file} 失败：${serializeError(error)}`);
      }
    }
  }
  state.hostModuleNote = notes.length
    ? `${notes[notes.length - 1]}；使用内置 undici 调度器`
    : "未找到宿主 @deepseek-ai/dsh-http-proxy，使用内置 undici 调度器";
  return null;
}

function ensureHostHttpProxy() {
  if (state.hostHttpProxy !== undefined) return Promise.resolve(state.hostHttpProxy);
  if (!state.hostHttpProxyPromise) {
    state.hostHttpProxyPromise = discoverHostHttpProxy()
      .then((mod) => {
        state.hostHttpProxy = mod;
        return mod;
      })
      .catch((error) => {
        state.hostModuleNote = `探测宿主模块出错：${serializeError(error)}；使用内置 undici 调度器`;
        state.hostHttpProxy = null;
        return null;
      });
  }
  return state.hostHttpProxyPromise;
}

function isBypassedHost(hostname, noProxyList) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host === "::1" || host === "0.0.0.0" || host.endsWith(".localhost")) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  for (const entry of noProxyList) {
    if (entry === "*") return true;
    const normalized = entry.replace(/^\[|\]$/g, "").replace(/^\*?\./, "");
    if (!normalized) continue;
    if (host === normalized || host.endsWith(`.${normalized}`)) return true;
  }
  return false;
}

/** 内置实现：直接用 undici 全局调度器，不依赖宿主模块。 */
async function installWithOwnUndici(url, noProxyList, warnings) {
  const undici = await loadUndici();
  const Agent = undici.Agent ?? undici.default?.Agent;
  const Pool = undici.Pool ?? undici.default?.Pool;
  const ProxyAgent = undici.ProxyAgent ?? undici.default?.ProxyAgent;
  const getGlobalDispatcher = undici.getGlobalDispatcher ?? undici.default?.getGlobalDispatcher;
  const setGlobalDispatcher = undici.setGlobalDispatcher ?? undici.default?.setGlobalDispatcher;
  if (!Agent || !Pool || !ProxyAgent || !getGlobalDispatcher || !setGlobalDispatcher) {
    throw new Error("undici 包缺少 Agent/Pool/ProxyAgent/getGlobalDispatcher/setGlobalDispatcher");
  }
  const agent = new Agent({
    factory(origin, options) {
      let parsed;
      try {
        parsed = new URL(origin);
      } catch {
        return new Pool(origin, options);
      }
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || isBypassedHost(parsed.hostname, noProxyList)) {
        return new Pool(origin, options);
      }
      return new ProxyAgent({ ...options, uri: url });
    },
  });
  const previousDispatcher = getGlobalDispatcher();
  setGlobalDispatcher(agent);

  const savedEnv = new Map(PROXY_ENV_NAMES.map((envName) => [envName, process.env[envName]]));
  const noProxyValue = noProxyList.join(",");
  for (const envName of ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY"]) process.env[envName] = url;
  for (const envName of ["no_proxy", "NO_PROXY"]) process.env[envName] = noProxyValue;

  warnings.push("本次使用内置 undici 调度器：DSH 进程内 fetch / undici 客户端已走代理；dsh-web-fetch 自己的代理判定不联动。");
  return async () => {
    try {
      setGlobalDispatcher(previousDispatcher);
    } finally {
      for (const [envName, value] of savedEnv) {
        if (value === undefined) delete process.env[envName];
        else process.env[envName] = value;
      }
      try {
        await agent.close();
      } catch {
        /* 忽略关闭异常 */
      }
    }
  };
}

async function installGlobalPolicy(url, noProxy, warnings) {
  const list = normalizeNoProxyList(noProxy);
  const hostModule = await ensureHostHttpProxy();
  if (hostModule) {
    const values = new Map([
      ["http_proxy", url],
      ["https_proxy", url],
      ["no_proxy", list.join(",")],
    ]);
    const envLike = {
      get(key) {
        const value = values.get(key);
        return value === undefined || value === "" ? undefined : { value };
      },
    };
    const dispose = await hostModule.installProxyFromEnvironment(envLike, (message) => {
      if (message) warnings.push(typeof message === "string" ? message : String(message.message ?? message));
    });
    if (typeof dispose === "function") return dispose;
    warnings.push("宿主 dsh-http-proxy 未返回恢复函数，改用内置 undici 调度器。");
  }
  return installWithOwnUndici(url, list, warnings);
}

async function disposeGlobal() {
  const disposer = state.global.disposer;
  state.global.disposer = null;
  state.global.key = "";
  state.global.runtime = { active: false, url: "", error: null, warnings: [] };
  if (!disposer) return;
  try {
    await disposer();
  } catch (error) {
    state.global.runtime = { active: false, url: "", error: `恢复原网络调度器失败：${serializeError(error)}`, warnings: [] };
  }
}

/* -------------------------------------------------------------------------- */
/* 插件独立代理（环境变量按需覆盖、退出恢复）                                  */
/* -------------------------------------------------------------------------- */

function setManagedEnv(envName, value) {
  if (!state.entryBook.has(envName)) {
    const had = Object.prototype.hasOwnProperty.call(process.env, envName);
    state.entryBook.set(envName, { had, prev: had ? process.env[envName] : undefined });
  }
  process.env[envName] = value;
}

function clearManagedEnv(envName) {
  const book = state.entryBook.get(envName);
  if (!book) return;
  state.entryBook.delete(envName);
  if (book.had && book.prev !== undefined) process.env[envName] = book.prev;
  else delete process.env[envName];
}

async function applyConfig(config) {
  state.entryRuntime = {};
  for (const preset of PROXY_PRESETS) {
    const entry = config.entries[preset.id] ?? { enabled: false, url: "" };
    const runtime = { id: preset.id, env: preset.env, active: false, value: null, error: null };
    try {
      if (entry.enabled) {
        const value = entry.url || config.global.url;
        if (!value) throw new Error("未填写代理地址，且全局代理地址为空");
        setManagedEnv(preset.env, value);
        runtime.active = true;
        runtime.value = value;
      } else {
        clearManagedEnv(preset.env);
      }
    } catch (error) {
      runtime.error = serializeError(error);
      try {
        clearManagedEnv(preset.env);
      } catch {
        /* 忽略 */
      }
    }
    state.entryRuntime[preset.id] = runtime;
  }

  if (!config.global.enabled) {
    await disposeGlobal();
    return;
  }
  const key = `${config.global.url}\u0000${normalizeNoProxyList(config.global.noProxy).join(",")}`;
  if (state.global.disposer && state.global.key === key) {
    state.global.runtime = { active: true, url: config.global.url, error: null, warnings: state.global.runtime.warnings ?? [] };
    return;
  }
  await disposeGlobal();
  const warnings = [];
  try {
    const disposer = await installGlobalPolicy(config.global.url, config.global.noProxy, warnings);
    state.global.disposer = disposer;
    state.global.key = key;
    state.global.runtime = { active: true, url: config.global.url, error: null, warnings };
  } catch (error) {
    state.global.runtime = { active: false, url: config.global.url, error: serializeError(error), warnings };
  }
}

function snapshot() {
  const entries = {};
  for (const preset of PROXY_PRESETS) {
    entries[preset.id] = state.entryRuntime[preset.id] ?? { id: preset.id, env: preset.env, active: false, value: null, error: null };
  }
  return {
    ok: true,
    config: state.config,
    presets: PROXY_PRESETS,
    runtime: {
      global: state.global.runtime,
      entries,
      restartSupported: process.platform === "win32",
      hostModule: state.hostHttpProxy ? "host" : state.hostHttpProxy === null ? "own-undici" : "unknown",
      hostModuleNote: state.hostModuleNote || null,
      ambient: state.ambient,
      bootError: state.bootError,
      configLoadError: state.configLoadError,
    },
    host: {
      pid: process.pid,
      ppid: process.ppid,
      platform: process.platform,
      node: process.version,
      execPath: process.execPath,
      configFile: state.paths?.configFile ?? null,
      stateDir: state.paths?.stateDir ?? null,
    },
    env: {
      DSH_CODEX_SSE_PROXY: process.env.DSH_CODEX_SSE_PROXY ?? null,
      DSH_AGY_PROXY_URL: process.env.DSH_AGY_PROXY_URL ?? null,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* HTTP 工具                                                                   */
/* -------------------------------------------------------------------------- */

class BodyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(data.length),
    "cache-control": "no-store",
  });
  res.end(data);
}

async function readJsonBody(req, limit = BODY_LIMIT) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > limit) throw new BodyError(413, "请求体过大");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BodyError(400, "请求体不是合法 JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new BodyError(400, "请求体必须是 JSON 对象");
  return parsed;
}

function hasWriteGuard(req) {
  return req.headers["x-dsh-proxy-manager"] === "1";
}

/* -------------------------------------------------------------------------- */
/* HTTP 路由处理                                                               */
/* -------------------------------------------------------------------------- */

async function handleState(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { ok: false, error: "method-not-allowed" });
    return;
  }
  try {
    await state.ready;
  } catch {
    /* bootError 已记录 */
  }
  sendJson(res, 200, snapshot());
}

async function handleConfig(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "method-not-allowed" });
    return;
  }
  if (!hasWriteGuard(req)) {
    sendJson(res, 403, { ok: false, error: "缺少 x-dsh-proxy-manager: 1 请求头" });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    sendJson(res, error?.status ?? 400, { ok: false, error: serializeError(error) });
    return;
  }
  let next;
  try {
    next = normalizeConfig(body);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: serializeError(error) });
    return;
  }
  try {
    await enqueue(async () => {
      await state.ready;
      saveStoredConfig(next);
      await applyConfig(next);
      state.config = next;
      state.configLoadError = null;
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: serializeError(error) });
    return;
  }
  sendJson(res, 200, snapshot());
}

const RESTART_SCRIPT = String.raw`param(
  [Parameter(Mandatory=$true)][int]$HostPid,
  [Parameter(Mandatory=$true)][int]$MainPid,
  [Parameter(Mandatory=$true)][string]$AppExe
)
$ErrorActionPreference = 'SilentlyContinue'
$logDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $logDir 'restart.log'
function Log([string]$m) {
  Add-Content -LiteralPath $log -Value ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss.fff'), $m) -Encoding UTF8
}
function Get-Descendants([int]$rootPid, $allProcs) {
  $result = New-Object 'System.Collections.Generic.List[int]'
  $frontier = @($rootPid)
  for ($depth = 0; $depth -lt 24 -and $frontier.Count -gt 0; $depth++) {
    $next = @()
    foreach ($proc in $allProcs) {
      $procId = [int]$proc.ProcessId
      if ($procId -eq $PID) { continue }
      if (($frontier -contains [int]$proc.ParentProcessId) -and (-not $result.Contains($procId))) {
        $result.Add($procId)
        $next += $procId
      }
    }
    $frontier = $next
  }
  return $result
}

Log ("helper start host={0} main={1} exe={2} self={3}" -f $HostPid, $MainPid, $AppExe, $PID)

# 让 HTTP 响应先发回浏览器
Start-Sleep -Milliseconds 800

$allProcs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId)
$doomed = New-Object 'System.Collections.Generic.List[int]'
foreach ($rootPid in @($MainPid, $HostPid)) {
  foreach ($x in (Get-Descendants $rootPid $allProcs)) {
    if (-not $doomed.Contains($x)) { $doomed.Add($x) }
  }
}
Log ("stopping main={0} host={1} tree=[{2}]" -f $MainPid, $HostPid, (($doomed | ForEach-Object { $_ }) -join ','))

# 先结束 Electron 主进程（所有窗口随之关闭），再清掉残留的子孙进程
Stop-Process -Id $MainPid -Force
foreach ($x in $doomed) { Stop-Process -Id $x -Force }
Stop-Process -Id $HostPid -Force

# 等待旧进程真正退出
for ($i = 0; $i -lt 100; $i++) {
  $alive = @(Get-Process -Id @($MainPid, $HostPid) -ErrorAction SilentlyContinue)
  $still = 0
  foreach ($x in $doomed) { if (Get-Process -Id $x -ErrorAction SilentlyContinue) { $still++ } }
  if ($alive.Count -eq 0 -and $still -eq 0) { break }
  Start-Sleep -Milliseconds 150
}
Start-Sleep -Milliseconds 500

# 重新启动桌面端（旧实例释放单例锁后生效）
# 启动前抹掉本进程继承来的代理环境变量：重启后的 DSH 从干净环境起步，
# 想走代理由插件开关决定，而不是被启动环境悄悄带上。
foreach ($envName in @('HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy')) {
  try { [Environment]::SetEnvironmentVariable($envName, $null, 'Process') } catch { }
}
$exeDir = Split-Path -Parent $AppExe
$procName = [System.IO.Path]::GetFileNameWithoutExtension($AppExe)
$relaunched = $false
for ($attempt = 1; $attempt -le 10 -and (-not $relaunched); $attempt++) {
  $before = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  Log ("launch attempt {0}" -f $attempt)
  try { Start-Process -FilePath $AppExe -WorkingDirectory $exeDir } catch { Log ("Start-Process error: {0}" -f $_.Exception.Message) }
  for ($w = 0; $w -lt 18; $w++) {
    Start-Sleep -Milliseconds 400
    $now = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    $fresh = @($now | Where-Object { $before -notcontains $_ })
    if ($fresh.Count -gt 0) {
      Log ("relaunched ok pids={0}" -f ($fresh -join ','))
      $relaunched = $true
      break
    }
  }
}
if (-not $relaunched) { Log 'relaunch failed' }
Log "helper done"
`;

// 由 host 同步调用：通过 WMI Win32_Process.Create 把真正的重启助手挂到 WmiPrvSE 名下，
// 这样 DSH 主进程被杀时助手不会被一起带走（Node 的 detached:true 在 Windows 上
// 会让 powershell.exe 立刻退出而不执行脚本，所以这里不用它）。
const RESTART_LAUNCHER_SCRIPT = String.raw`param(
  [Parameter(Mandatory=$true)][string]$Helper,
  [Parameter(Mandatory=$true)][int]$HostPid,
  [Parameter(Mandatory=$true)][int]$MainPid,
  [Parameter(Mandatory=$true)][string]$AppExe
)
$ErrorActionPreference = 'Stop'
$logDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $logDir 'restart.log'
function Log([string]$m) {
  Add-Content -LiteralPath $log -Value ('[{0}] launcher: {1}' -f (Get-Date -Format 'HH:mm:ss.fff'), $m) -Encoding UTF8
}
Log ("launching helper={0} host={1} main={2}" -f $Helper, $HostPid, $MainPid)
$helperArgs = '-HostPid {0} -MainPid {1} -AppExe "{2}"' -f $HostPid, $MainPid, $AppExe
# 注意两条踩过的坑：
# 1) WMI 上下文下带 -ExecutionPolicy Bypass 会让 PowerShell 静默退出，这里不加；
#    本机 CurrentUser 执行策略为 RemoteSigned，本地生成的脚本可直接运行。
# 2) 参数不能叫 -Exe：powershell.exe 会把 -Exe 当成自带参数 -ExecutionPolicy 的前缀缩写，
#    直接报非法执行策略值并静默退出，脚本一行都不会跑。所以统一用 -AppExe。
$commandLine = 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" {1}' -f $Helper, $helperArgs
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $commandLine }
$rv = [int]$result.ReturnValue
$newPid = [int]$result.ProcessId
Log ("wmi create returnValue={0} pid={1}" -f $rv, $newPid)
Write-Output (([ordered]@{ returnValue = $rv; processId = $newPid }) | ConvertTo-Json -Compress)
if ($rv -ne 0 -or $newPid -le 0) { exit 3 }
exit 0
`;

function runRestartLauncher(launcherPath, helperPath) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-File",
          launcherPath,
          "-Helper",
          helperPath,
          "-HostPid",
          String(process.pid),
          "-MainPid",
          String(process.ppid),
          "-AppExe",
          process.execPath,
        ],
        { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
      );
    } catch (error) {
      resolve({ ok: false, error: serializeError(error) });
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      finish({ ok: false, error: "启动器超时（20 秒内没有返回）" });
    }, 20000);
    if (typeof timer.unref === "function") timer.unref();
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => finish({ ok: false, error: serializeError(error) }));
    child.on("close", (code) => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      let parsed = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const candidate = JSON.parse(lines[i]);
          if (candidate && typeof candidate === "object") {
            parsed = candidate;
            break;
          }
        } catch {
          /* not json */
        }
      }
      if (code === 0 && parsed && parsed.returnValue === 0 && parsed.processId > 0) {
        finish({ ok: true, helperPid: parsed.processId });
        return;
      }
      const detail = stderr.trim() || stdout.trim() || `exit ${code}`;
      finish({ ok: false, error: `启动器失败（exit ${code}）：${detail.slice(0, 300)}` });
    });
  });
}

async function handleRestart(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "method-not-allowed" });
    return;
  }
  if (!hasWriteGuard(req)) {
    sendJson(res, 403, { ok: false, error: "缺少 x-dsh-proxy-manager: 1 请求头" });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    sendJson(res, error?.status ?? 400, { ok: false, error: serializeError(error) });
    return;
  }
  if (body.confirm !== true) {
    sendJson(res, 400, { ok: false, error: "重启需要确认：请求体 { confirm: true }" });
    return;
  }
  if (process.platform !== "win32") {
    sendJson(res, 501, { ok: false, error: "自动重启目前仅支持 Windows；请手动退出并重新打开 DeepSeek Harness" });
    return;
  }
  if (state.restartScheduled) {
    sendJson(res, 409, { ok: false, error: "重启已在准备中" });
    return;
  }
  state.restartScheduled = true;
  try {
    mkdirSync(state.paths.stateDir, { recursive: true });
    const scriptPath = path.join(state.paths.stateDir, "restart-helper.ps1");
    const launcherPath = path.join(state.paths.stateDir, "restart-launch.ps1");
    writeFileSync(scriptPath, `\uFEFF${RESTART_SCRIPT}`, "utf8");
    writeFileSync(launcherPath, `\uFEFF${RESTART_LAUNCHER_SCRIPT}`, "utf8");
    const launched = await runRestartLauncher(launcherPath, scriptPath);
    if (!launched.ok) {
      state.restartScheduled = false;
      state.lastRestartError = launched.error;
      sendJson(res, 500, { ok: false, error: `重启助手启动失败：${launched.error}` });
      return;
    }
    // 助手正常情况下会杀掉本进程；万一没杀掉，30 秒后允许重试
    const timer = setTimeout(() => {
      state.restartScheduled = false;
    }, 30000);
    if (typeof timer.unref === "function") timer.unref();
  } catch (error) {
    state.restartScheduled = false;
    state.lastRestartError = serializeError(error);
    sendJson(res, 500, { ok: false, error: serializeError(error) });
    return;
  }
  sendJson(res, 202, {
    ok: true,
    restarting: true,
    hostPid: process.pid,
    mainPid: process.ppid,
    message: "重启助手已启动：窗口会短暂关闭后自动重新打开",
  });
}

// 供测试覆盖的钩子：返回路由表
export const __routes = {
  state: handleState,
  config: handleConfig,
  restart: handleRestart,
};

// 供测试覆盖的钩子：重启脚本源码
export const __restartScripts = {
  helper: RESTART_SCRIPT,
  launcher: RESTART_LAUNCHER_SCRIPT,
};

/* -------------------------------------------------------------------------- */
/* Cordis 插件入口                                                             */
/* -------------------------------------------------------------------------- */

function enqueue(task) {
  const run = state.queue.then(task);
  state.queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function apply(ctx) {
  state.paths = resolvePaths();
  state.queue = Promise.resolve();
  state.config = defaultConfig();
  state.global = { disposer: null, key: "", runtime: { active: false, url: "", error: null, warnings: [] } };
  state.entryBook = new Map();
  state.entryRuntime = {};
  state.hostHttpProxy = undefined;
  state.hostHttpProxyPromise = null;
  state.hostModuleNote = "";
  state.bootError = null;
  state.configLoadError = null;
  state.restartScheduled = false;
  // 必须在插件做任何 env 改动之前抓：这就是 DSH 核心启动时装入的代理环境。
  state.ambient = captureAmbientEnv(process.env);
  try {
    mkdirSync(state.paths.stateDir, { recursive: true });
    appendFileSync(
      path.join(state.paths.stateDir, "boot.log"),
      `${JSON.stringify({
        at: new Date().toISOString(),
        pid: process.pid,
        ppid: process.ppid,
        ambientActive: state.ambient.active,
        ambientSummary: state.ambient.summary,
        ambientEntries: Object.fromEntries(Object.entries(state.ambient.entries).filter(([, value]) => value)),
      })}\n`,
      "utf8",
    );
  } catch {
    /* 启动日志仅用于排查，写失败不影响功能 */
  }

  state.ready = enqueue(async () => {
    await ensureHostHttpProxy();
    const stored = loadStoredConfig();
    state.config = stored;
    await applyConfig(stored);
  });
  state.ready.catch((error) => {
    state.bootError = `启动时应用代理配置失败：${serializeError(error)}`;
  });

  const webServer = ctx.webServer;
  ctx.effect(
    () => webServer.register({ kind: "exact", path: `${API_BASE}/state`, handler: handleState }),
    "dsh-proxy-manager: state route",
  );
  ctx.effect(
    () => webServer.register({ kind: "exact", path: `${API_BASE}/config`, handler: handleConfig }),
    "dsh-proxy-manager: config route",
  );
  ctx.effect(
    () => webServer.register({ kind: "exact", path: `${API_BASE}/restart`, handler: handleRestart }),
    "dsh-proxy-manager: restart route",
  );

  ctx.effect(
    () => async () => {
      await disposeGlobal();
      for (const envName of [...state.entryBook.keys()]) {
        try {
          clearManagedEnv(envName);
        } catch {
          /* 忽略 */
        }
      }
    },
    "dsh-proxy-manager: restore on dispose",
  );
}
