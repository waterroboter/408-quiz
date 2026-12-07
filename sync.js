/**
 * Private Cloud Sync via GitHub Gist (zero backend server required).
 * Works across Cloudflare Pages / GitHub Pages (iPad/Phone) and PC localhost.
 * Config (token + gistId) stays in localStorage only and is never exported into quiz backups.
 */
(function (global) {
  'use strict';

  const SYNC_CFG_KEY = '408_cloud_sync_cfg_v1';
  const GIST_FILENAME = '408-quiz-sync.json';
  const SYNC_CODE_PREFIX = '408SYNC:';

  function loadConfig() {
    try {
      const raw = global.localStorage.getItem(SYNC_CFG_KEY);
      if (!raw) {
        return { token: '', gistId: '', autoOnLoad: true, autoOnSave: false, lastSyncAt: 0 };
      }
      const parsed = JSON.parse(raw);
      return {
        token: String(parsed.token || '').trim(),
        gistId: String(parsed.gistId || '').trim(),
        autoOnLoad: parsed.autoOnLoad !== false,
        autoOnSave: Boolean(parsed.autoOnSave),
        lastSyncAt: Number(parsed.lastSyncAt) || 0
      };
    } catch (_e) {
      return { token: '', gistId: '', autoOnLoad: true, autoOnSave: false, lastSyncAt: 0 };
    }
  }

  function saveConfig(cfg) {
    const clean = {
      token: String(cfg.token || '').trim(),
      gistId: String(cfg.gistId || '').trim(),
      autoOnLoad: cfg.autoOnLoad !== false,
      autoOnSave: Boolean(cfg.autoOnSave),
      lastSyncAt: Number(cfg.lastSyncAt) || 0
    };
    try {
      global.localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(clean));
    } catch (_e) {}
    return clean;
  }

  function isConfigured() {
    const cfg = loadConfig();
    return Boolean(cfg.token);
  }

  function encodePairingCode(cfg) {
    const c = cfg || loadConfig();
    if (!c.token) throw new Error('请先填写 GitHub Token');
    const payload = JSON.stringify({ t: c.token, g: c.gistId || '' });
    const bytes = new TextEncoder().encode(payload);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return SYNC_CODE_PREFIX + btoa(bin);
  }

  function decodePairingCode(code) {
    const trimmed = String(code || '').trim();
    if (!trimmed.startsWith(SYNC_CODE_PREFIX)) {
      throw new Error('设备同步配置码格式不正确（应以 408SYNC: 开头）');
    }
    const b64 = trimmed.slice(SYNC_CODE_PREFIX.length).trim();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || !parsed.t) throw new Error('配置码中缺少 Token');
    return { token: String(parsed.t).trim(), gistId: String(parsed.g || '').trim() };
  }

  async function githubRequest(url, token, method, bodyObj) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token
    };
    const init = { method: method || 'GET', headers };
    if (bodyObj !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(bodyObj);
    }
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data && data.message) ? data.message : `HTTP ${res.status}`;
      throw new Error(`GitHub 同步失败：${msg}`);
    }
    return data;
  }

  async function createPrivateGist(token, state) {
    const payload = {
      description: '408 刷题与知识点查缺补漏库 - 私有同步存档',
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(state)
        }
      }
    };
    const created = await githubRequest('https://api.github.com/gists', token, 'POST', payload);
    return created.id;
  }

  async function pullCloudState(cfgOverride) {
    const cfg = cfgOverride || loadConfig();
    if (!cfg.token) throw new Error('请先配置 GitHub Token');
    if (!cfg.gistId) return null;

    const gist = await githubRequest(`https://api.github.com/gists/${encodeURIComponent(cfg.gistId)}`, cfg.token, 'GET');
    const file = gist && gist.files && (gist.files[GIST_FILENAME] || Object.values(gist.files)[0]);
    if (!file) return null;

    let rawContent = file.content || '';
    if (file.truncated && file.raw_url) {
      const rawRes = await fetch(file.raw_url, {
        headers: { Authorization: 'Bearer ' + cfg.token }
      });
      if (!rawRes.ok) throw new Error('读取云端大文件失败');
      rawContent = await rawRes.text();
    }
    if (!rawContent.trim()) return null;
    return JSON.parse(rawContent);
  }

  async function pushCloudState(state, cfgOverride) {
    const cfg = cfgOverride || loadConfig();
    if (!cfg.token) throw new Error('请先配置 GitHub Token');

    if (!cfg.gistId) {
      const newId = await createPrivateGist(cfg.token, state);
      const updated = saveConfig({ ...cfg, gistId: newId, lastSyncAt: Date.now() });
      return { gistId: newId, config: updated };
    }

    await githubRequest(`https://api.github.com/gists/${encodeURIComponent(cfg.gistId)}`, cfg.token, 'PATCH', {
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(state)
        }
      }
    });
    const updated = saveConfig({ ...cfg, lastSyncAt: Date.now() });
    return { gistId: cfg.gistId, config: updated };
  }

  global.QuizCloudSync = {
    loadConfig,
    saveConfig,
    isConfigured,
    encodePairingCode,
    decodePairingCode,
    pullCloudState,
    pushCloudState
  };
})(window);
