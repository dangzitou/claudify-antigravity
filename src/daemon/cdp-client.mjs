// cdp-client.mjs — Zero-dependency CDP WebSocket client for Antigravity / Chromium
import { get as httpGet } from 'node:http';
import { createConnection } from 'node:net';

export const DEFAULT_CDP_PORT = 9333;

function httpGetJsonLocal({ host, port, path, timeoutMs = 1500 }) {
  return new Promise((resolve, reject) => {
    const req = httpGet({ host, port, path, timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
          reject(new Error(`CDP HTTP ${res.statusCode}`));
          return;
        }
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`CDP timeout on ${host}:${port}${path}`));
    });
    req.on('error', reject);
  });
}

export function isTcpPortOpen({ host = '127.0.0.1', port = DEFAULT_CDP_PORT, timeoutMs = 500 } = {}) {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port });
    let done = false;
    const finish = (open) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      resolve(open);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

export async function discoverTargets({ host = '127.0.0.1', port = DEFAULT_CDP_PORT, timeoutMs = 1500 } = {}) {
  const list = await httpGetJsonLocal({ host, port, path: '/json/list', timeoutMs });
  if (!Array.isArray(list)) return [];
  return list.filter((t) => {
    if (!t || !t.webSocketDebuggerUrl) return false;
    const targetUrl = String(t.url || '');
    if (
      targetUrl.startsWith('devtools://') ||
      targetUrl.startsWith('chrome-extension://') ||
      targetUrl.startsWith('data:')
    ) {
      return false;
    }
    const isLocalApp =
      targetUrl.includes('127.0.0.1') ||
      targetUrl.includes('localhost') ||
      targetUrl.startsWith('file://') ||
      targetUrl.startsWith('app://') ||
      targetUrl.startsWith('vscode-');
    if (!isLocalApp) return false;
    return t.type === 'page' || t.type === 'webview' || t.type === 'app';
  });
}

export class CdpClient {
  constructor(wsUrl, { connectTimeoutMs = 4000 } = {}) {
    this.wsUrl = wsUrl;
    this.connectTimeoutMs = connectTimeoutMs;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.pageErrors = [];
    this.eventHandlers = new Map();
    this.docScriptIds = [];
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error(`CDP connect timeout: ${this.wsUrl}`));
      }, this.connectTimeoutMs);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });

      ws.addEventListener('error', (err) => {
        if (settled) {
          settled = true;
          clearTimeout(timer);
          reject(err?.error || new Error(`CDP socket error: ${this.wsUrl}`));
        }
      });

      ws.addEventListener('close', () => {
        for (const [, p] of this.pending.entries()) {
          clearTimeout(p.timer);
          p.reject(new Error('CDP WebSocket closed'));
        }
        this.pending.clear();
      });

      ws.addEventListener('message', (evt) => {
        let msg;
        try {
          msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data));
        } catch {
          return;
        }
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) {
            p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            p.resolve(msg.result || {});
          }
        } else if (msg.method) {
          if (msg.method === 'Runtime.exceptionThrown') {
            const desc =
              msg.params?.exceptionDetails?.exception?.description ||
              msg.params?.exceptionDetails?.text ||
              'Unknown exception';
            this.pageErrors.push(desc);
          }
          const listeners = this.eventHandlers.get(msg.method);
          if (listeners) {
            for (const fn of listeners) {
              try { fn(msg.params || {}); } catch {}
            }
          }
        }
      });
    });

    await this.send('Runtime.enable').catch(() => {});
    await this.send('Page.enable').catch(() => {});
  }

  on(method, handler) {
    if (!this.eventHandlers.has(method)) this.eventHandlers.set(method, new Set());
    this.eventHandlers.get(method).add(handler);
    return () => this.eventHandlers.get(method)?.delete(handler);
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP WebSocket not connected'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const text =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Runtime.evaluate exception';
      throw new Error(text);
    }
    return res.result ? res.result.value : undefined;
  }

  async injectSkin({
    css,
    js,
    preset = 'auto',
    disabled = false,
    analyticsData = null,
    localFontsCss = '',
    localFontsHash = '',
  }) {
    if (localFontsCss && localFontsHash) {
      const hashJson = JSON.stringify(String(localFontsHash));
      const fontsLoaded = await this.evaluate(`(function() {
        var el = document.getElementById('ag-claude-local-fonts');
        if (!el || el.getAttribute('data-ag-font-hash') !== ${hashJson}) return false;
        var head = document.head || document.documentElement;
        var skinEl = document.getElementById('ag-claude-skin-css');
        if (skinEl && skinEl.parentNode === head && el.previousElementSibling !== skinEl) {
          head.appendChild(el);
        }
        return true;
      })()`);
      if (!fontsLoaded) {
        const fontPayload = JSON.stringify({ css: String(localFontsCss), hash: String(localFontsHash) });
        await this.evaluate(`(function() {
          var fp = ${fontPayload};
          var head = document.head || document.documentElement;
          var fontEl = document.getElementById('ag-claude-local-fonts');
          if (!fontEl) {
            fontEl = document.createElement('style');
            fontEl.id = 'ag-claude-local-fonts';
            fontEl.setAttribute('data-ag-plugin-ui', '1');
            fontEl.setAttribute('data-ag-no-i18n', '1');
          }
          fontEl.setAttribute('data-ag-font-hash', fp.hash);
          if (fontEl.textContent !== fp.css) {
            fontEl.textContent = fp.css;
          }
          // Append AFTER ag-claude-skin-css so real local 100..900 variable fonts take precedence over fallback local(...) @font-face declarations
          head.appendChild(fontEl);
        })()`);
      }
    }

    // Strip local()-only @font-face rules for Serif/Sans when real local Claude TTFs are loaded so they never shadow weight matching
    const effectiveCss =
      localFontsCss && localFontsHash
        ? String(css || '').replace(
            /@font-face\s*\{\s*font-family:\s*'(?:Anthropic Sans|Anthropic Serif|Anthropic Serif Display)'[\s\S]*?\}/g,
            '',
          )
        : String(css || '');

    const payloadJson = JSON.stringify({
      css: effectiveCss,
      preset: String(preset || 'auto'),
      disabled: Boolean(disabled),
      analyticsData,
    });

    await this.evaluate(`(function() {
      var cfg = ${payloadJson};
      var root = document.documentElement;
      if (cfg.disabled) {
        root.setAttribute('data-ag-disabled', '1');
      } else {
        root.removeAttribute('data-ag-disabled');
      }
      if (!cfg.preset || cfg.preset === 'auto') {
        root.removeAttribute('data-ag-preset');
      } else {
        root.setAttribute('data-ag-preset', cfg.preset);
      }
      var styleEl = document.getElementById('ag-claude-skin-css');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'ag-claude-skin-css';
        styleEl.setAttribute('data-ag-plugin-ui', '1');
        styleEl.setAttribute('data-ag-no-i18n', '1');
        (document.head || document.documentElement).appendChild(styleEl);
      }
      if (styleEl.textContent !== cfg.css) {
        styleEl.textContent = cfg.css;
      }
      if (cfg.analyticsData) {
        window.__agClaudeSkinData = cfg.analyticsData;
      }
    })()`);

    if (js) {
      await this.evaluate(js);
    }
    if (analyticsData) {
      await this.pushAnalytics(analyticsData);
    }
  }

  async pushAnalytics(analyticsData) {
    const json = JSON.stringify(analyticsData);
    await this.evaluate(`(function() {
      var d = ${json};
      window.__agClaudeSkinData = d;
      if (typeof window.__ag_on_token_analytics === 'function') {
        window.__ag_on_token_analytics('ag_claude_skin_' + Date.now(), d);
      } else if (window.__agClaudeSkin && typeof window.__agClaudeSkin.setData === 'function') {
        window.__agClaudeSkin.setData(d);
      }
    })()`);
  }

  async setPreset(preset) {
    const pJson = JSON.stringify(String(preset || 'auto'));
    await this.evaluate(`(function() {
      var p = ${pJson};
      if (window.__agClaudeSkin && typeof window.__agClaudeSkin.setPreset === 'function') {
        window.__agClaudeSkin.setPreset(p);
      } else {
        var root = document.documentElement;
        if (p === 'disabled') {
          root.setAttribute('data-ag-disabled', '1');
        } else {
          root.removeAttribute('data-ag-disabled');
          if (!p || p === 'auto') root.removeAttribute('data-ag-preset');
          else root.setAttribute('data-ag-preset', p);
        }
      }
    })()`);
  }

  async removeSkin() {
    await this.evaluate(`(function() {
      if (window.__agClaudeSkin && typeof window.__agClaudeSkin.cleanup === 'function') {
        window.__agClaudeSkin.cleanup();
      }
      var styleEl = document.getElementById('ag-claude-skin-css');
      if (styleEl) styleEl.remove();
      var fontEl = document.getElementById('ag-claude-local-fonts');
      if (fontEl) fontEl.remove();
      var root = document.documentElement;
      root.removeAttribute('data-ag-disabled');
      root.removeAttribute('data-ag-preset');
      root.removeAttribute('data-ag-theme');
      root.removeAttribute('data-ag-window-hidden');
    })()`).catch(() => {});
  }

  close() {
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }
}
