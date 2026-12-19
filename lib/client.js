/*
 * dsh-proxy-manager — 浏览器端 bundle（由 DeepSeek Harness client-modules 加载）。
 * 注册三处 UI：
 *   1) settings.section      「代理管理」设置页（全局代理 / 插件独立代理 / 重启 DSH）
 *   2) settings.section.icon 设置导航栏图标
 *   3) conversation.input.left 输入框左侧的「代理 开/关」开关 + 重启按钮
 */
window.__ModuleLoader__.load({
  id: "dsh-proxy-manager",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    const React = require("react");
    const h = React.createElement;
    const API_BASE = "/api/dsh-proxy-manager";
    const CHANGED_EVENT = "dsh-proxy-manager:changed";

    const COLORS = {
      green: "#16a34a",
      greenSoft: "rgba(22,163,74,.12)",
      greenBorder: "rgba(22,163,74,.5)",
      red: "#dc2626",
      amber: "#d97706",
      muted: "rgba(127,127,127,.95)",
      border: "rgba(127,127,127,.26)",
      borderStrong: "rgba(127,127,127,.42)",
      dotOff: "rgba(127,127,127,.55)",
    };

    const STYLE_TEXT = [
      /* —— 设置页控件 —— */
      ".dsh-pm-input{box-sizing:border-box;width:100%;height:32px;padding:0 10px;border-radius:8px;border:1px solid rgba(127,127,127,.32);background:transparent;color:inherit;font:inherit;font-size:13px;outline:none;transition:border-color .15s,box-shadow .15s;}",
      ".dsh-pm-input::placeholder{color:rgba(127,127,127,.75);}",
      ".dsh-pm-input:focus{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.18);}",
      ".dsh-pm-btn{font:inherit;font-size:13px;line-height:1;height:32px;padding:0 14px;border-radius:8px;border:1px solid rgba(127,127,127,.32);background:transparent;color:inherit;cursor:pointer;transition:background-color .15s,opacity .15s;}",
      ".dsh-pm-btn:hover:not(:disabled){background-color:rgba(127,127,127,.10);}",
      ".dsh-pm-btn:disabled{opacity:.45;cursor:default;}",
      ".dsh-pm-btn-primary{background:#2563eb;border-color:#2563eb;color:#fff;}",
      ".dsh-pm-btn-primary:hover:not(:disabled){background:#1d4ed8;}",
      ".dsh-pm-btn-danger{background:#dc2626;border-color:#dc2626;color:#fff;}",
      ".dsh-pm-btn-danger:hover:not(:disabled){background:#b91c1c;}",
      ".dsh-pm-pill{font:inherit;font-size:12px;line-height:1;height:26px;padding:0 10px;border-radius:999px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;transition:background-color .15s,opacity .15s;}",
      ".dsh-pm-pill:hover:not(:disabled){background-color:rgba(127,127,127,.10);}",
      ".dsh-pm-pill:disabled{opacity:.5;cursor:default;}",
      ".dsh-pm-pill-on{border-color:rgba(22,163,74,.5);background:rgba(22,163,74,.12);}",
      ".dsh-pm-pill-on:hover:not(:disabled){background:rgba(22,163,74,.18);}",

      /* —— 输入框左侧控件 —— */
      ".dsh-pm-composer{display:inline-flex;align-items:center;gap:2px;}",
      ".dsh-pm-chip{appearance:none;-webkit-appearance:none;box-sizing:border-box;font:inherit;font-size:12px;line-height:1;height:26px;padding:0 9px 0 9px;margin:0;border-radius:999px;border:1px solid rgba(127,127,127,.28);background:transparent;color:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;transition:background-color .18s,border-color .18s,color .18s,opacity .18s;}",
      ".dsh-pm-chip:hover:not(:disabled){background:rgba(127,127,127,.10);}",
      ".dsh-pm-chip:focus-visible{outline:none;box-shadow:0 0 0 2px rgba(37,99,235,.28);}",
      ".dsh-pm-chip:disabled{opacity:.55;cursor:default;}",
      ".dsh-pm-chip-on{border-color:rgba(22,163,74,.45);background:rgba(22,163,74,.10);color:#15803d;}",
      ".dsh-pm-chip-on:hover:not(:disabled){background:rgba(22,163,74,.16);}",
      ".dsh-pm-chip-warn{border-color:rgba(217,119,6,.5);background:rgba(217,119,6,.10);color:#b45309;}",
      ".dsh-pm-chip-warn:hover:not(:disabled){background:rgba(217,119,6,.16);}",
      ".dsh-pm-chip-err{border-color:rgba(220,38,38,.5);background:rgba(220,38,38,.08);color:#dc2626;}",
      ".dsh-pm-switch{position:relative;width:22px;height:12px;border-radius:999px;background:rgba(127,127,127,.35);flex:none;transition:background-color .18s;}",
      ".dsh-pm-chip-on .dsh-pm-switch{background:#16a34a;}",
      ".dsh-pm-switch-knob{position:absolute;top:1.5px;left:1.5px;width:9px;height:9px;border-radius:50%;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.2);transition:transform .18s;}",
      ".dsh-pm-chip-on .dsh-pm-switch-knob{transform:translateX(10px);}",
      ".dsh-pm-rbtn{appearance:none;-webkit-appearance:none;box-sizing:border-box;font:inherit;font-size:12px;line-height:1;height:26px;min-width:26px;padding:0 6px;margin:0;border-radius:999px;border:1px solid transparent;background:transparent;color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;transition:background-color .18s,border-color .18s,color .18s,opacity .18s;}",
      ".dsh-pm-rbtn:hover:not(:disabled){background:rgba(127,127,127,.10);}",
      ".dsh-pm-rbtn:focus-visible{outline:none;box-shadow:0 0 0 2px rgba(37,99,235,.28);}",
      ".dsh-pm-rbtn:disabled{opacity:.5;cursor:default;}",
      ".dsh-pm-rbtn-armed{border-color:rgba(220,38,38,.5);background:rgba(220,38,38,.09);color:#dc2626;padding:0 9px;}",
      ".dsh-pm-rbtn-armed:hover:not(:disabled){background:rgba(220,38,38,.15);}",
      ".dsh-pm-ic{width:14px;height:14px;flex:none;display:block;}",
      ".dsh-pm-rbtn .dsh-pm-ic{width:15px;height:15px;}",
      ".dsh-pm-err-dot{width:7px;height:7px;border-radius:50%;background:#dc2626;flex:none;}",
      "@keyframes dsh-pm-spin{to{transform:rotate(360deg);}}",
      ".dsh-pm-spin{animation:dsh-pm-spin .9s linear infinite;}",
    ].join("\n");

    function ensureStyle() {
      if (typeof document === "undefined" || !document.head) return;
      if (document.getElementById("dsh-pm-style")) return;
      const el = document.createElement("style");
      el.id = "dsh-pm-style";
      el.textContent = STYLE_TEXT;
      document.head.appendChild(el);
    }

    /* ------------------------------ 基础工具 ------------------------------ */

    function errText(error) {
      if (!error) return "未知错误";
      return error.message ? String(error.message) : String(error);
    }

    function cloneConfig(config) {
      return JSON.parse(JSON.stringify(config));
    }

    async function apiGet() {
      const res = await fetch(API_BASE + "/state", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (error) {
          throw new Error("状态接口返回了非 JSON 内容（HTTP " + res.status + "）");
        }
      }
      if (!res.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || "读取状态失败（HTTP " + res.status + "）");
      }
      return data;
    }

    async function apiPost(pathname, body) {
      const res = await fetch(API_BASE + pathname, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-proxy-manager": "1" },
        body: JSON.stringify(body || {}),
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (error) {
          throw new Error("接口返回了非 JSON 内容（HTTP " + res.status + "）");
        }
      }
      if (!res.ok || (data && data.ok === false)) {
        throw new Error((data && data.error) || "请求失败（HTTP " + res.status + "）");
      }
      return data;
    }

    function notifyChanged() {
      try {
        window.dispatchEvent(new Event(CHANGED_EVENT));
      } catch (error) {
        /* 忽略 */
      }
    }

    /* ------------------------------ 小部件 ------------------------------ */

    function Dot(props) {
      return h("span", {
        style: {
          width: 7,
          height: 7,
          borderRadius: "50%",
          flex: "none",
          background: props.on ? (props.tone === "danger" ? COLORS.red : COLORS.green) : COLORS.dotOff,
        },
      });
    }

    function Muted(props) {
      return h(
        "span",
        { style: Object.assign({ fontSize: 12, color: COLORS.muted, lineHeight: 1.55 }, props.style || null) },
        props.children,
      );
    }

    function Card(props) {
      return h(
        "div",
        {
          style: {
            boxSizing: "border-box",
            border: "1px solid " + COLORS.border,
            borderRadius: 12,
            padding: "14px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            background: "transparent",
          },
        },
        props.children,
      );
    }

    function Row(props) {
      return h(
        "div",
        {
          style: Object.assign(
            { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
            props.style || null,
          ),
        },
        props.children,
      );
    }

    function TogglePill(props) {
      return h(
        "button",
        {
          type: "button",
          className: "dsh-pm-pill" + (props.on ? " dsh-pm-pill-on" : ""),
          "aria-pressed": props.on ? "true" : "false",
          title: props.title || "",
          disabled: !!props.disabled,
          onClick: props.onClick,
        },
        h(Dot, { on: props.on }),
        props.on ? props.onText || "已开启" : props.offText || "已关闭",
      );
    }

    function Svg(props) {
      const size = (props && props.size) || 14;
      return h(
        "svg",
        {
          className: "dsh-pm-ic" + (props && props.className ? " " + props.className : ""),
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.6,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
          style: { width: size, height: size },
        },
        props && props.children,
      );
    }

    function GlobeGlyph(props) {
      return h(
        Svg,
        { size: props && props.size },
        h("circle", { key: "c", cx: 12, cy: 12, r: 8.6 }),
        h("path", { key: "m", d: "M3.4 12h17.2" }),
        h("path", {
          key: "g",
          d: "M12 3.4c2.5 2.4 3.8 5.3 3.8 8.6s-1.3 6.2-3.8 8.6c-2.5-2.4-3.8-5.3-3.8-8.6S9.5 5.8 12 3.4z",
        }),
      );
    }

    function RefreshGlyph(props) {
      return h(
        Svg,
        { size: props && props.size, className: props && props.className },
        h("path", { key: "a", d: "M20.5 12a8.5 8.5 0 1 1-2.5-6.02" }),
        h("path", { key: "b", d: "M20.5 3.5v5.5h-5.5" }),
      );
    }

    function ProxyNavIcon(props) {
      return h(GlobeGlyph, { size: (props && props.size) || 16 });
    }

    /* ------------------------------ 输入框左侧：全局代理开关 + 重启 ------------------------------ */

    function ComposerProxyControls() {
      const [snap, setSnap] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState("");
      const [confirmRestart, setConfirmRestart] = React.useState(false);
      const [restarting, setRestarting] = React.useState(false);
      const alive = React.useRef(true);
      const confirmTimer = React.useRef(null);
      const restartTimer = React.useRef(null);

      const refresh = React.useCallback(async () => {
        try {
          const next = await apiGet();
          if (!alive.current) return;
          setSnap(next);
          setError((current) => (current && current.indexOf("操作失败") === 0 ? current : ""));
        } catch (error) {
          if (alive.current) setError("操作失败：" + errText(error));
        }
      }, []);

      React.useEffect(
        () => {
          alive.current = true;
          ensureStyle();
          refresh();
          const onFocus = () => {
            refresh();
          };
          window.addEventListener("focus", onFocus);
          window.addEventListener(CHANGED_EVENT, onFocus);
          return () => {
            alive.current = false;
            window.removeEventListener("focus", onFocus);
            window.removeEventListener(CHANGED_EVENT, onFocus);
            if (confirmTimer.current) clearTimeout(confirmTimer.current);
            if (restartTimer.current) clearTimeout(restartTimer.current);
          };
        },
        [refresh],
      );

      const onToggle = React.useCallback(async () => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          const fresh = await apiGet();
          const payload = {
            global: Object.assign({}, fresh.config.global, { enabled: !fresh.config.global.enabled }),
            entries: fresh.config.entries,
          };
          const next = await apiPost("/config", payload);
          if (alive.current) {
            setSnap(next);
            setError("");
          }
          notifyChanged();
        } catch (error) {
          if (alive.current) setError("操作失败：" + errText(error));
        } finally {
          if (alive.current) setBusy(false);
        }
      }, [busy]);

      const onRestart = React.useCallback(async () => {
        if (restarting) return;
        if (!confirmRestart) {
          setConfirmRestart(true);
          if (confirmTimer.current) clearTimeout(confirmTimer.current);
          confirmTimer.current = setTimeout(() => {
            if (alive.current) setConfirmRestart(false);
          }, 5000);
          return;
        }
        if (confirmTimer.current) clearTimeout(confirmTimer.current);
        setConfirmRestart(false);
        setRestarting(true);
        setError("");
        try {
          await apiPost("/restart", { confirm: true });
          // 兜底：重启助手没把窗口带走时给出明确提示，而不是一直停在“重启中”
          if (restartTimer.current) clearTimeout(restartTimer.current);
          restartTimer.current = setTimeout(() => {
            if (!alive.current) return;
            setRestarting(false);
            setError("重启未生效：窗口仍在运行，请手动重启或查看 restart.log");
          }, 15000);
        } catch (error) {
          if (alive.current) {
            setRestarting(false);
            setError("操作失败：" + errText(error));
          }
        }
      }, [confirmRestart, restarting]);

      const enabled = !!(snap && snap.config && snap.config.global && snap.config.global.enabled);
      const runtimeError = snap && snap.runtime && snap.runtime.global && snap.runtime.global.error;
      const ambient = (snap && snap.runtime && snap.runtime.ambient) || null;
      const ambientActive = !!(ambient && ambient.active);
      const restartSupported = !snap || !snap.runtime || snap.runtime.restartSupported !== false;
      const failed = !!(error || runtimeError);

      let tip;
      if (error) tip = error;
      else if (runtimeError) tip = "全局代理应用失败：" + runtimeError;
      else if (!snap) tip = "读取代理状态中…";
      else if (enabled) tip = "全局代理已开启：" + snap.config.global.url + " · 点击关闭（立即生效，无需重启）";
      else if (ambientActive)
        tip =
          "插件开关已关闭，但检测到启动时继承的环境变量代理仍在生效：" +
          (ambient.summary || ambient.url) +
          " · 实际流量仍走代理；从用户环境变量里删掉它们并重启 DSH 后才真正直连";
      else tip = "全局代理已关闭（直连） · 点击开启（立即生效，无需重启）";

      const restartTip = restarting
        ? "正在重启 DeepSeek Harness…"
        : confirmRestart
          ? "再点一次确认重启 DeepSeek Harness"
          : "重启 DeepSeek Harness（窗口自动关闭并重新打开）";

      return h(
        "div",
        { className: "dsh-pm-composer" },
        h(
          "button",
          {
            type: "button",
            className:
              "dsh-pm-chip" +
              (enabled ? " dsh-pm-chip-on" : "") +
              (!enabled && !failed && ambientActive ? " dsh-pm-chip-warn" : "") +
              (failed ? " dsh-pm-chip-err" : ""),
            title: tip,
            "aria-label": tip,
            "aria-pressed": enabled ? "true" : "false",
            disabled: busy || !snap,
            onClick: onToggle,
          },
          failed
            ? h("span", { className: "dsh-pm-err-dot", "aria-hidden": "true" })
            : h(GlobeGlyph, { size: 14 }),
          h("span", null, "代理"),
          h(
            "span",
            { className: "dsh-pm-switch", "aria-hidden": "true" },
            h("span", { className: "dsh-pm-switch-knob" }),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            className: "dsh-pm-rbtn" + (confirmRestart ? " dsh-pm-rbtn-armed" : ""),
            title: restartTip,
            "aria-label": restartTip,
            disabled: restarting || !restartSupported,
            onClick: onRestart,
          },
          h(RefreshGlyph, { size: 15, className: restarting ? "dsh-pm-spin" : undefined }),
          confirmRestart
            ? h("span", null, "确认重启")
            : restarting
              ? h("span", null, "重启中")
              : null,
        ),
      );
    }

    /* ------------------------------ 设置页：代理管理 ------------------------------ */

    function SettingsSection() {
      const [snap, setSnap] = React.useState(null);
      const [draft, setDraft] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState(null);
      const [confirmRestart, setConfirmRestart] = React.useState(false);
      const [restarting, setRestarting] = React.useState(false);
      const alive = React.useRef(true);
      const confirmTimer = React.useRef(null);
      const snapRef = React.useRef(null);
      const draftRef = React.useRef(null);
      snapRef.current = snap;
      draftRef.current = draft;

      const syncFromServer = React.useCallback(async (forceDraft) => {
        try {
          const next = await apiGet();
          if (!alive.current) return next;
          const prevSnap = snapRef.current;
          const prevDraft = draftRef.current;
          const clean =
            !prevSnap || !prevDraft || JSON.stringify(prevDraft) === JSON.stringify(prevSnap.config);
          setSnap(next);
          if (forceDraft || clean) {
            setDraft(cloneConfig(next.config));
            setMessage(null);
          }
          return next;
        } catch (error) {
          if (alive.current) setMessage({ kind: "err", text: "读取状态失败：" + errText(error) });
          return null;
        }
      }, []);

      React.useEffect(
        () => {
          alive.current = true;
          ensureStyle();
          syncFromServer(true);
          const onSync = () => {
            syncFromServer(false);
          };
          window.addEventListener("focus", onSync);
          window.addEventListener(CHANGED_EVENT, onSync);
          return () => {
            alive.current = false;
            window.removeEventListener("focus", onSync);
            window.removeEventListener(CHANGED_EVENT, onSync);
            if (confirmTimer.current) clearTimeout(confirmTimer.current);
          };
        },
        [syncFromServer],
      );

      const patchDraft = React.useCallback((updater) => {
        setDraft((prev) => {
          if (!prev) return prev;
          return updater(prev);
        });
      }, []);

      const save = React.useCallback(async () => {
        if (busy || !draft) return;
        setBusy(true);
        setMessage(null);
        try {
          const next = await apiPost("/config", { global: draft.global, entries: draft.entries });
          if (!alive.current) return;
          setSnap(next);
          setDraft(cloneConfig(next.config));
          const globalError = next.runtime && next.runtime.global && next.runtime.global.error;
          let entryError = null;
          if (next.runtime && next.runtime.entries) {
            for (const key of Object.keys(next.runtime.entries)) {
              const item = next.runtime.entries[key];
              if (item && item.error) {
                entryError = item.error;
                break;
              }
            }
          }
          if (globalError || entryError) {
            setMessage({ kind: "err", text: "已保存，但应用时出错：" + (globalError || entryError) });
          } else {
            setMessage({ kind: "ok", text: "已保存并生效" });
          }
          notifyChanged();
        } catch (error) {
          if (alive.current) setMessage({ kind: "err", text: "保存失败：" + errText(error) });
        } finally {
          if (alive.current) setBusy(false);
        }
      }, [busy, draft]);

      const reload = React.useCallback(async () => {
        if (busy) return;
        setBusy(true);
        setMessage(null);
        try {
          await syncFromServer(true);
          if (alive.current) setMessage({ kind: "ok", text: "已重新读取" });
        } finally {
          if (alive.current) setBusy(false);
        }
      }, [busy, syncFromServer]);

      const onRestartClick = React.useCallback(async () => {
        if (restarting) return;
        if (!confirmRestart) {
          setConfirmRestart(true);
          if (confirmTimer.current) clearTimeout(confirmTimer.current);
          confirmTimer.current = setTimeout(() => {
            if (alive.current) setConfirmRestart(false);
          }, 5000);
          return;
        }
        if (confirmTimer.current) clearTimeout(confirmTimer.current);
        setConfirmRestart(false);
        setRestarting(true);
        setMessage(null);
        try {
          const res = await apiPost("/restart", { confirm: true });
          if (alive.current) {
            setMessage({ kind: "ok", text: (res && res.message) || "重启助手已启动，窗口会自动关闭并重新打开" });
          }
        } catch (error) {
          if (alive.current) {
            setRestarting(false);
            setMessage({ kind: "err", text: "重启失败：" + errText(error) });
          }
        }
      }, [confirmRestart, restarting]);

      if (!snap || !draft) {
        return h(
          "div",
          { style: { padding: "8px 2px", fontSize: 13, color: COLORS.muted } },
          message && message.kind === "err" ? h("div", { style: { color: COLORS.red } }, message.text) : "加载中…",
        );
      }

      const dirty = JSON.stringify(draft) !== JSON.stringify(snap.config);
      const runtimeGlobal = snap.runtime.global || {};
      const runtimeEntries = snap.runtime.entries || {};
      const ambient = snap.runtime.ambient || null;
      const ambientEntries = (ambient && ambient.entries) || {};
      const supported = snap.runtime.restartSupported !== false;

      const inputsDisabled = busy;

      const renderGlobalStatus = () => {
        const out = [];
        if (runtimeGlobal.active) {
          out.push(
            h(
              Row,
              { key: "ok", style: { gap: 8 } },
              h("span", { style: { fontSize: 12, color: COLORS.green, fontWeight: 500 } }, "\u25CF 生效中"),
              h(Muted, null, runtimeGlobal.url + " · 仅作用于 DSH 进程内 fetch / undici 与子进程，不改系统代理"),
            ),
          );
        } else if (runtimeGlobal.error) {
          out.push(
            h("div", { key: "err", style: { fontSize: 12, color: COLORS.red, lineHeight: 1.55 } }, "\u2715 应用失败：" + runtimeGlobal.error),
          );
        } else if (ambient && ambient.active) {
          out.push(
            h(
              "div",
              { key: "ambient", style: { fontSize: 12, color: COLORS.amber, lineHeight: 1.55, wordBreak: "break-all" } },
              "\u25CF 插件开关未启用，但检测到启动时继承的环境变量代理仍在生效：" +
                (ambient.summary || ambient.url) +
                "\u3000关闭开关不会清除它，实际流量仍走这个代理；从用户环境变量里删掉并重启 DSH 后才真正直连",
            ),
          );
        } else {
          out.push(h(Muted, { key: "off" }, "\u25CB 未启用 · 当前直连"));
        }
        if (runtimeGlobal.warnings && runtimeGlobal.warnings.length) {
          for (const warning of runtimeGlobal.warnings) {
            out.push(
              h("div", { key: "w-" + String(warning).slice(0, 40), style: { fontSize: 12, color: COLORS.amber, lineHeight: 1.55 } }, "\u26A0 " + warning),
            );
          }
        }
        if (snap.runtime.hostModuleNote) {
          out.push(h(Muted, { key: "how" }, "调度方式：" + (snap.runtime.hostModule === "host" ? "宿主 dsh-http-proxy" : "内置 undici") + "（" + snap.runtime.hostModuleNote + "）"));
        }
        return out;
      };

      const renderPreset = (preset) => {
        const entry = draft.entries[preset.id] || { enabled: false, url: "" };
        const runtime = runtimeEntries[preset.id] || {};
        return h(
          "div",
          {
            key: preset.id,
            style: {
              border: "1px solid " + COLORS.border,
              borderRadius: 10,
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            },
          },
          h(
            Row,
            null,
            h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 1, flex: "1 1 220px", minWidth: 0 } },
              h("span", { style: { fontSize: 13, fontWeight: 600 } }, preset.label),
              h(
                "code",
                { style: { fontSize: 11, color: COLORS.muted, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" } },
                preset.env + "  ·  " + preset.plugin,
              ),
            ),
            h(TogglePill, {
              on: entry.enabled,
              disabled: busy,
              title: "只对 " + preset.label + " 生效；点击后需「保存并应用」",
              onText: "将启用",
              offText: "将停用",
              onClick: () => {
                patchDraft((prev) => {
                  const entries = Object.assign({}, prev.entries);
                  entries[preset.id] = Object.assign({}, entries[preset.id] || { enabled: false, url: "" }, { enabled: !entry.enabled });
                  return Object.assign({}, prev, { entries });
                });
              },
            }),
          ),
          h("input", {
            className: "dsh-pm-input",
            type: "text",
            value: entry.url,
            spellCheck: false,
            disabled: inputsDisabled,
            placeholder: "留空 = 复用全局地址" + (draft.global.url ? "（" + draft.global.url + "）" : "（未设置）"),
            onChange: (event) => {
              const value = event.target.value;
              patchDraft((prev) => {
                const entries = Object.assign({}, prev.entries);
                entries[preset.id] = Object.assign({}, entries[preset.id] || { enabled: false, url: "" }, { url: value });
                return Object.assign({}, prev, { entries });
              });
            },
          }),
          h(Muted, null, preset.hint),
          runtime.error
            ? h("div", { style: { fontSize: 12, color: COLORS.red, lineHeight: 1.55 } }, "\u2715 " + runtime.error)
            : runtime.active
              ? h(
                  "div",
                  { style: { fontSize: 12, color: COLORS.green, lineHeight: 1.55, wordBreak: "break-all" } },
                  "\u25CF 生效中：" + preset.env + " = " + runtime.value,
                )
              : ambientEntries[preset.id]
                ? h(
                    "div",
                    { style: { fontSize: 12, color: COLORS.amber, lineHeight: 1.55, wordBreak: "break-all" } },
                    "\u25CB 插件未启用，但启动环境里已有 " +
                      ambientEntries[preset.id].env +
                      " = " +
                      ambientEntries[preset.id].value +
                      "（外部继承），实际仍生效",
                  )
                : h(Muted, null, "\u25CB 未启用"),
        );
      };

      return h(
        "div",
        {
          style: {
            boxSizing: "border-box",
            width: "100%",
            maxWidth: 920,
            display: "flex",
            flexDirection: "column",
            gap: 14,
            fontSize: 13,
            lineHeight: 1.6,
            color: "inherit",
            padding: "2px 2px 28px",
          },
        },
        // 标题
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 2 } },
          h("div", { style: { fontSize: 18, fontWeight: 650, letterSpacing: 0.2 } }, "代理管理"),
          h(Muted, null, "一键开关 DSH 全局代理；为支持独立代理的插件单独设置代理；一键重启 DSH。所有设置保存后立即生效，重启后仍保留。"),
        ),

        // 全局代理
        h(
          Card,
          null,
          h(
            Row,
            null,
            h("span", { style: { fontSize: 14, fontWeight: 600 } }, "全局代理"),
            h(Muted, null, "影响 DSH 主机进程的全部 HTTP(S) 出站请求"),
            h("div", { style: { flex: "1 1 auto" } }),
            h(TogglePill, {
              on: draft.global.enabled,
              disabled: busy,
              title: "先改草稿，再点下方「保存并应用」",
              onText: "将开启",
              offText: "将关闭",
              onClick: () => {
                patchDraft((prev) => Object.assign({}, prev, { global: Object.assign({}, prev.global, { enabled: !prev.global.enabled }) }));
              },
            }),
          ),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 4 } },
            h("label", { style: { fontSize: 12, color: COLORS.muted } }, "代理地址（HTTP / HTTPS 代理，例如 Clash 混合端口）"),
            h("input", {
              className: "dsh-pm-input",
              type: "text",
              value: draft.global.url,
              spellCheck: false,
              disabled: inputsDisabled,
              placeholder: "http://127.0.0.1:7897",
              onChange: (event) => {
                const value = event.target.value;
                patchDraft((prev) => Object.assign({}, prev, { global: Object.assign({}, prev.global, { url: value }) }));
              },
            }),
          ),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 4 } },
            h("label", { style: { fontSize: 12, color: COLORS.muted } }, "NO_PROXY（直连地址，逗号分隔；回环地址始终直连）"),
            h("input", {
              className: "dsh-pm-input",
              type: "text",
              value: draft.global.noProxy,
              spellCheck: false,
              disabled: inputsDisabled,
              placeholder: "localhost,127.0.0.1,::1",
              onChange: (event) => {
                const value = event.target.value;
                patchDraft((prev) => Object.assign({}, prev, { global: Object.assign({}, prev.global, { noProxy: value }) }));
              },
            }),
          ),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 4 } },
            ...renderGlobalStatus(),
          ),
        ),

        // 插件独立代理
        h(
          Card,
          null,
          h(
            Row,
            null,
            h("span", { style: { fontSize: 14, fontWeight: 600 } }, "插件独立代理"),
            h(Muted, null, "只给单个插件自己的代理环境变量，不影响其它流量"),
          ),
          ...snap.presets.map((preset) => renderPreset(preset)),
        ),

        // 保存栏
        h(
          Row,
          { style: { gap: 8 } },
          h(
            "button",
            {
              type: "button",
              className: "dsh-pm-btn dsh-pm-btn-primary",
              disabled: busy || !dirty,
              onClick: save,
            },
            busy ? "保存中…" : "保存并应用",
          ),
          h(
            "button",
            { type: "button", className: "dsh-pm-btn", disabled: busy, onClick: reload },
            "重新读取",
          ),
          message
            ? h("span", { style: { fontSize: 12, color: message.kind === "err" ? COLORS.red : COLORS.green } }, message.text)
            : null,
          h("div", { style: { flex: "1 1 auto" } }),
          dirty ? h(Muted, null, "有未保存的修改") : h(Muted, null, "已与服务端同步"),
        ),

        // 重启 DSH
        h(
          Card,
          null,
          h(
            Row,
            null,
            h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 2, flex: "1 1 260px", minWidth: 0 } },
              h("span", { style: { fontSize: 14, fontWeight: 600 } }, "重启 DeepSeek Harness"),
              h(Muted, null, "关闭并重新打开桌面端（约 5–15 秒）。窗口会短暂消失后自动回来；本页也会随之中断。"),
            ),
            h("div", { style: { flex: "1 1 auto" } }),
            confirmRestart
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "dsh-pm-btn dsh-pm-btn-danger",
                    disabled: restarting,
                    onClick: onRestartClick,
                  },
                  "再点一次确认重启",
                )
              : h(
                  "button",
                  {
                    type: "button",
                    className: "dsh-pm-btn",
                    disabled: restarting || !supported,
                    onClick: onRestartClick,
                  },
                  restarting ? "重启中…" : "重启 DSH",
                ),
          ),
          supported ? null : h(Muted, null, "自动重启目前仅在 Windows 上可用；请手动退出并重新打开应用。"),
          restarting ? h(Muted, null, "重启助手已启动，等待窗口自动重新打开…") : null,
        ),

        // 页脚信息
        h(
          Muted,
          { style: { wordBreak: "break-all" } },
          "配置文件：" + snap.host.configFile + "  ·  Host PID " + snap.host.pid + "  ·  Node " + snap.host.node +
            (snap.runtime.bootError ? "  ·  启动错误：" + snap.runtime.bootError : "") +
            (snap.runtime.configLoadError ? "  ·  " + snap.runtime.configLoadError : ""),
        ),
      );
    }

    /* ------------------------------ 插件注册 ------------------------------ */

    const name = "dsh-proxy-manager";
    const inject = ["slots"];

    function apply(ctx) {
      ensureStyle();
      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: "dsh-proxy-manager",
            order: 60,
            label: () => "代理管理",
          },
          SettingsSection,
        ),
      );
      ctx.slots.inject("settings.section.icon", () =>
        ctx.slots.register(
          {
            name: "settings.section.icon",
            id: "dsh-proxy-manager",
          },
          ProxyNavIcon,
        ),
      );
      ctx.slots.inject("plugins.bundle.config", () =>
        ctx.slots.register(
          {
            name: "plugins.bundle.config",
            key: "dsh-proxy-manager",
          },
          (ownerProps) => {
            if (ownerProps && ownerProps.view === "summary") return null;
            return h(SettingsSection, null);
          },
        ),
      );
      ctx.slots.inject("conversation.input.left", () =>
        ctx.slots.register(
          {
            name: "conversation.input.left",
            id: "dsh-proxy-toggle",
            order: 12,
          },
          ComposerProxyControls,
        ),
      );
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    // 供调试/测试：
    exports.SettingsSection = SettingsSection;
    exports.ComposerProxyControls = ComposerProxyControls;
    return module.exports;
  },
});
