import test from "node:test";
import assert from "node:assert/strict";
import {
  PROXY_PRESETS,
  defaultConfig,
  normalizeConfig,
  normalizeNoProxyList,
  normalizeProxyUrl,
} from "../lib/index.js";

test("PROXY_PRESETS 包含 Codex 与 agy 两个独立代理环境变量", () => {
  const envs = PROXY_PRESETS.map((item) => item.env).sort();
  assert.deepEqual(envs, ["DSH_AGY_PROXY_URL", "DSH_CODEX_SSE_PROXY"]);
  for (const preset of PROXY_PRESETS) {
    assert.ok(preset.id && preset.label && preset.hint && preset.plugin);
  }
});

test("normalizeProxyUrl 接受省略协议的地址并去掉尾部斜杠", () => {
  assert.equal(normalizeProxyUrl("127.0.0.1:7897"), "http://127.0.0.1:7897");
  assert.equal(normalizeProxyUrl("  http://127.0.0.1:7897/  "), "http://127.0.0.1:7897");
  assert.equal(normalizeProxyUrl("https://proxy.example.com:8443"), "https://proxy.example.com:8443");
  assert.equal(normalizeProxyUrl("http://user:pass@127.0.0.1:7897"), "http://user:pass@127.0.0.1:7897");
});

test("normalizeProxyUrl 拒绝 SOCKS 与非法输入", () => {
  assert.throws(() => normalizeProxyUrl("socks5://127.0.0.1:7897"), /仅支持 http/);
  assert.throws(() => normalizeProxyUrl(""), /为空/);
  assert.throws(() => normalizeProxyUrl("http://"), /缺少主机名|格式无效/);
});

test("normalizeNoProxyList 去重、转小写并追加回环地址", () => {
  const list = normalizeNoProxyList("Example.com, .internal ,, LOCALHOST");
  assert.deepEqual(list.slice(0, 2), ["example.com", ".internal"]);
  for (const host of ["localhost", "127.0.0.1", "::1", "[::1]"]) {
    assert.equal(list.filter((item) => item === host).length, 1, host);
  }
  assert.equal(normalizeNoProxyList("").length, 4);
});

test("defaultConfig 为关闭状态，默认代理为 7897", () => {
  const config = defaultConfig();
  assert.equal(config.global.enabled, false);
  assert.equal(config.global.url, "http://127.0.0.1:7897");
  for (const preset of PROXY_PRESETS) {
    assert.deepEqual(config.entries[preset.id], { enabled: false, url: "" });
  }
});

test("normalizeConfig 校验开关与地址组合", () => {
  assert.throws(() => normalizeConfig({ global: { enabled: true, url: "" } }), /代理地址/);

  const ok = normalizeConfig({
    global: { enabled: true, url: "127.0.0.1:7897", noProxy: "example.com" },
    entries: {
      agy: { enabled: true, url: "" },
      "codex-sse": { enabled: true, url: "http://127.0.0.1:7999/" },
      unknown: { enabled: true, url: "http://127.0.0.1:1" },
    },
  });
  assert.equal(ok.global.url, "http://127.0.0.1:7897");
  assert.ok(ok.global.noProxy.startsWith("example.com,"));
  assert.ok(ok.global.noProxy.includes("127.0.0.1"));
  assert.deepEqual(ok.entries.agy, { enabled: true, url: "" });
  assert.deepEqual(ok.entries["codex-sse"], { enabled: true, url: "http://127.0.0.1:7999" });
  assert.equal("unknown" in ok.entries, false);

  // 只开插件独立代理、全局关闭：插件必须自带地址
  assert.throws(
    () => normalizeConfig({ global: { enabled: false, url: "" }, entries: { agy: { enabled: true, url: "" } } }),
    /未填写代理地址/,
  );
  const own = normalizeConfig({ global: { enabled: false, url: "" }, entries: { agy: { enabled: true, url: "127.0.0.1:7897" } } });
  assert.equal(own.entries.agy.url, "http://127.0.0.1:7897");
});

test("normalizeConfig 拒绝非对象输入", () => {
  assert.throws(() => normalizeConfig(null), /对象/);
  assert.throws(() => normalizeConfig([]), /对象/);
});
