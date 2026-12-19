import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

/*
 * 这组测试直接驱动 lib/index.js：
 *  - 用一个假 ctx 收集 webServer.register / ctx.effect
 *  - 用本机回环上的两个“假代理服务器”和一个直连目标服务器验证全局代理切换真的改写了 fetch 流量
 *  - 依赖宿主安装里的 @deepseek-ai/dsh-http-proxy 与 undici（路径由环境变量 DSH_TEST_RUNTIME_DIR 指定，缺省用本机路径）
 */

const tmpHome = mkdtempSync(path.join(os.tmpdir(), "dsh-proxy-manager-test-"));
process.env.DSH_HOME = tmpHome;

const runtimeDir = process.env.DSH_TEST_RUNTIME_DIR || "F:\\DeepSeekHarness\\resources\\app\\dsh";
if (existsSync(runtimeDir) && !process.argv.includes(runtimeDir)) process.argv.push(runtimeDir);

const mod = await import("../lib/index.js");

const GUARD = { "x-dsh-proxy-manager": "1" };

function makeCtx() {
  const routes = new Map();
  const disposers = [];
  const ctx = {
    webServer: {
      register(route) {
        assert.equal(route.kind, "exact");
        assert.equal(routes.has(route.path), false, `重复路由 ${route.path}`);
        routes.set(route.path, route.handler);
        return () => routes.delete(route.path);
      },
    },
    effect(fn, label) {
      const dispose = fn();
      if (typeof dispose === "function") disposers.push({ label, dispose });
    },
  };
  return { ctx, routes, disposers };
}

async function call(handler, { method = "GET", body, rawBody, headers = {} } = {}) {
  const chunks = rawBody !== undefined ? [Buffer.from(rawBody)] : body !== undefined ? [Buffer.from(JSON.stringify(body))] : [];
  const req = Readable.from(chunks);
  req.method = method;
  req.headers = headers;
  let status = 0;
  let payload = "";
  const res = {
    writeHead(code) {
      status = code;
    },
    end(data) {
      if (data) payload += data.toString();
    },
  };
  await handler(req, res);
  let parsed = null;
  try {
    parsed = payload ? JSON.parse(payload) : null;
  } catch {
    parsed = payload;
  }
  return { status, body: parsed };
}

/** 极简转发代理：HTTP 绝对 URI 直接回显，CONNECT 只回 200 后关闭（测试只用 http）。 */
function startProxy() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`proxied:${req.url}`);
  });
  server.on("connect", (req, socket) => {
    hits.push(`CONNECT ${req.url}`);
    socket.end("HTTP/1.1 200 Connection Established\r\n\r\n");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, hits }));
  });
}

function startTarget() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`direct:${req.url}`);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const close = (server) => new Promise((resolve) => server.close(() => resolve()));

test("dsh-proxy-manager 宿主端到端", async (t) => {
  const envKeys = ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "ALL_PROXY", "all_proxy", "DSH_CODEX_SSE_PROXY", "DSH_AGY_PROXY_URL"];
  const baseline = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const proxyA = await startProxy();
  const proxyB = await startProxy();
  const target = await startTarget();
  let boot = makeCtx();

  t.after(async () => {
    for (const item of boot.disposers.reverse()) {
      await item.dispose();
    }
    await close(proxyA.server);
    await close(proxyB.server);
    await close(target.server);
    for (const key of envKeys) {
      if (baseline[key] === undefined) delete process.env[key];
      else process.env[key] = baseline[key];
    }
    rmSync(tmpHome, { recursive: true, force: true });
  });

  await t.test("apply 注册三条路由并完成启动", async () => {
    mod.apply(boot.ctx);
    assert.deepEqual([...boot.routes.keys()].sort(), [
      "/api/dsh-proxy-manager/config",
      "/api/dsh-proxy-manager/restart",
      "/api/dsh-proxy-manager/state",
    ]);
    const { status, body } = await call(boot.routes.get("/api/dsh-proxy-manager/state"));
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.runtime.global.active, false);
    assert.equal(body.config.global.enabled, false);
    assert.equal(body.config.global.url, "http://127.0.0.1:7897");
    assert.equal(body.runtime.restartSupported, process.platform === "win32");
    if (existsSync(runtimeDir)) assert.equal(body.runtime.hostModule, "host", body.runtime.hostModuleNote);
    assert.equal(body.host.pid, process.pid);
    assert.ok(body.host.configFile.startsWith(tmpHome));
  });

  await t.test("写接口守卫与参数校验", async () => {
    const config = boot.routes.get("/api/dsh-proxy-manager/config");
    const noGuard = await call(config, { method: "POST", body: { global: { enabled: true } } });
    assert.equal(noGuard.status, 403);
    const badJson = await call(config, { method: "POST", rawBody: "{bad", headers: GUARD });
    assert.equal(badJson.status, 400);
    const wrongMethod = await call(config, { method: "GET" });
    assert.equal(wrongMethod.status, 405);
    const emptyUrl = await call(config, { method: "POST", headers: GUARD, body: { global: { enabled: true, url: "" } } });
    assert.equal(emptyUrl.status, 400);
    assert.match(emptyUrl.body.error, /代理地址/);
    const socks = await call(config, {
      method: "POST",
      headers: GUARD,
      body: { global: { enabled: true, url: "socks5://127.0.0.1:7897" } },
    });
    assert.equal(socks.status, 400);
    const state = await call(boot.routes.get("/api/dsh-proxy-manager/state"));
    assert.equal(state.body.config.global.enabled, false);
  });

  await t.test("开启全局代理 + 独立插件代理后，fetch 走代理且回环直连", async () => {
    const config = boot.routes.get("/api/dsh-proxy-manager/config");
    const url = `http://127.0.0.1:${proxyA.port}`;
    const res = await call(config, {
      method: "POST",
      headers: GUARD,
      body: {
        global: { enabled: true, url, noProxy: "example.org" },
        entries: {
          agy: { enabled: true, url: "" },
          "codex-sse": { enabled: true, url: "127.0.0.1:1" },
        },
      },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.runtime.global.active, true, JSON.stringify(res.body.runtime.global));
    assert.equal(res.body.runtime.entries.agy.active, true);
    assert.equal(res.body.runtime.entries.agy.value, url);
    assert.equal(res.body.runtime.entries["codex-sse"].value, "http://127.0.0.1:1");
    assert.equal(process.env.DSH_AGY_PROXY_URL, url);
    assert.equal(process.env.DSH_CODEX_SSE_PROXY, "http://127.0.0.1:1");

    const viaProxy = await fetch("http://example.invalid/probe");
    assert.equal(await viaProxy.text(), "proxied:http://example.invalid/probe");
    assert.equal(proxyA.hits.length, 1);

    const direct = await fetch(`http://127.0.0.1:${target.port}/direct`);
    assert.equal(await direct.text(), "direct:/direct");
    assert.equal(proxyA.hits.length, 1, "回环地址不应进代理");

    const directLocalhost = await fetch(`http://localhost:${target.port}/direct2`);
    assert.equal(await directLocalhost.text(), "direct:/direct2");
    assert.equal(proxyA.hits.length, 1, "localhost 不应进代理");
  });

  await t.test("关掉全局代理后立即恢复直连并还原环境变量", async () => {
    const config = boot.routes.get("/api/dsh-proxy-manager/config");
    const res = await call(config, {
      method: "POST",
      headers: GUARD,
      body: {
        global: { enabled: false, url: `http://127.0.0.1:${proxyA.port}`, noProxy: "" },
        entries: { agy: { enabled: false, url: "" }, "codex-sse": { enabled: false, url: "" } },
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.runtime.global.active, false);
    assert.equal(res.body.runtime.entries.agy.active, false);
    assert.equal(process.env.DSH_AGY_PROXY_URL, baseline.DSH_AGY_PROXY_URL);
    assert.equal(process.env.DSH_CODEX_SSE_PROXY, baseline.DSH_CODEX_SSE_PROXY);
    for (const key of ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"]) {
      assert.equal(process.env[key], baseline[key], `${key} 应恢复为启动前`);
    }
    const before = proxyA.hits.length;
    await assert.rejects(fetch("http://example.invalid/after-off", { signal: AbortSignal.timeout(3000) }));
    assert.equal(proxyA.hits.length, before, "关闭后不应再命中代理");
  });

  await t.test("热切换代理地址：旧代理不再命中、新代理生效", async () => {
    const config = boot.routes.get("/api/dsh-proxy-manager/config");
    await call(config, {
      method: "POST",
      headers: GUARD,
      body: { global: { enabled: true, url: `http://127.0.0.1:${proxyA.port}`, noProxy: "" } },
    });
    assert.equal(await (await fetch("http://example.invalid/a")).text(), "proxied:http://example.invalid/a");
    const hitsA = proxyA.hits.length;
    const switchRes = await call(config, {
      method: "POST",
      headers: GUARD,
      body: { global: { enabled: true, url: `127.0.0.1:${proxyB.port}`, noProxy: "" } },
    });
    assert.equal(switchRes.status, 200);
    assert.equal(switchRes.body.config.global.url, `http://127.0.0.1:${proxyB.port}`);
    assert.equal(await (await fetch("http://example.invalid/b")).text(), "proxied:http://example.invalid/b");
    assert.equal(proxyA.hits.length, hitsA, "旧代理不应再被使用");
    assert.ok(proxyB.hits.includes("http://example.invalid/b"));
  });

  await t.test("配置落盘，重启式重新 apply 能自动恢复代理", async () => {
    const state = await call(boot.routes.get("/api/dsh-proxy-manager/state"));
    const configFile = state.body.host.configFile;
    assert.ok(existsSync(configFile));
    const stored = JSON.parse(readFileSync(configFile, "utf8"));
    assert.equal(stored.global.enabled, true);
    assert.equal(stored.global.url, `http://127.0.0.1:${proxyB.port}`);

    for (const item of boot.disposers.reverse()) await item.dispose();
    boot = makeCtx();
    mod.apply(boot.ctx);
    const after = await call(boot.routes.get("/api/dsh-proxy-manager/state"));
    assert.equal(after.body.config.global.enabled, true);
    assert.equal(after.body.runtime.global.active, true, JSON.stringify(after.body.runtime.global));
    const beforeB = proxyB.hits.length;
    assert.equal(await (await fetch("http://example.invalid/again")).text(), "proxied:http://example.invalid/again");
    assert.equal(proxyB.hits.length, beforeB + 1);
  });

  await t.test("重启接口需要守卫与确认，未确认时不重启", async () => {
    const restart = boot.routes.get("/api/dsh-proxy-manager/restart");
    assert.equal((await call(restart, { method: "POST", body: { confirm: true } })).status, 403);
    assert.equal((await call(restart, { method: "POST", headers: GUARD, body: {} })).status, 400);
    assert.equal((await call(restart, { method: "GET" })).status, 405);
  });

  await t.test("重启脚本参数用 -AppExe（powershell.exe 会把 -Exe 当成 -ExecutionPolicy 前缀吞掉）", () => {
    const { helper, launcher } = mod.__restartScripts;
    assert.match(helper, /\[string\]\$AppExe\b/);
    assert.match(launcher, /\[string\]\$AppExe\b/);
    assert.match(launcher, /-HostPid \{0\} -MainPid \{1\} -AppExe "\{2\}"/);
    assert.equal(/\$Exe\b/.test(helper), false);
    assert.equal(/\$Exe\b/.test(launcher), false);
    const helperArgsLine = launcher.split(/\r?\n/).find((line) => line.includes("$helperArgs =")) || "";
    assert.equal(helperArgsLine.includes('-Exe "'), false);
    assert.equal(helperArgsLine.includes('-AppExe "{2}"'), true);
    assert.match(launcher, /Invoke-CimMethod -ClassName Win32_Process -MethodName Create/);
    assert.match(helper, /Start-Process -FilePath \$AppExe/);
  });

  await t.test("captureAmbientEnv 识别启动环境里的代理变量", () => {
    const ambient = mod.captureAmbientEnv({
      HTTPS_PROXY: " http://127.0.0.1:7897 ",
      HTTP_PROXY: "http://127.0.0.1:7897",
      NO_PROXY: "localhost",
      DSH_CODEX_SSE_PROXY: "http://127.0.0.1:7897",
    });
    assert.equal(ambient.active, true);
    assert.equal(ambient.url, "http://127.0.0.1:7897");
    assert.match(ambient.summary, /HTTPS_PROXY=http:\/\/127\.0\.0\.1:7897/);
    assert.equal(ambient.summary.split("  ").length, 1, "同一地址只展示一次");
    assert.equal(ambient.entries["codex-sse"].value, "http://127.0.0.1:7897");
    assert.equal(ambient.entries.agy, null);
    const clean = mod.captureAmbientEnv({});
    assert.equal(clean.active, false);
    assert.equal(clean.summary, "");
  });

  await t.test("state 接口暴露 ambient，重启脚本清掉代理环境变量", async () => {
    const state = await call(boot.routes.get("/api/dsh-proxy-manager/state"));
    assert.ok(state.body.runtime.ambient && typeof state.body.runtime.ambient.summary === "string");
    assert.ok(typeof state.body.runtime.ambient.active === "boolean");
    const { helper } = mod.__restartScripts;
    assert.match(helper, /SetEnvironmentVariable\(\$envName, \$null, 'Process'\)/);
    assert.match(helper, /'HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy'/);
  });
});
