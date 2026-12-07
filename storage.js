/**
 * Multi-layer persistence engine for 408 Quiz & Trace Studio.
 * All disk data resides on D:\408-quiz-app\data\408-store.json when launched via server.
 */
(function (global) {
  'use strict';

  const LS_KEY = '408_quiz_state_v4';
  const IDB_NAME = '408QuizStudioDB';
  const IDB_VERSION = 1;
  const IDB_STORE = 'kv';
  const IDB_KEY = 'app_state_v4';
  const PROGRESS_PREFIX = '408SITE3:';

  let serverMode = false;
  let serverSyncTimer = null;
  let idbPromise = null;
  let statusCallback = null;

  function setStatusCallback(fn) {
    statusCallback = fn;
  }

  function emitStatus(info) {
    if (typeof statusCallback === 'function') {
      statusCallback(info);
    }
  }

  function createEmptyTrace() {
    return {
      currentAnswer: null,
      attempts: [],
      note: '',
      folders: []
    };
  }

  function createDefaultState() {
    const traces = {};
    const builtins = (global.QuizData && global.QuizData.BUILTIN_QUESTIONS) || [];
    for (const q of builtins) {
      traces[q.id] = createEmptyTrace();
    }
    const folders = JSON.parse(
      JSON.stringify((global.QuizData && global.QuizData.DEFAULT_FOLDERS) || [])
    );
    return {
      version: 4,
      customQuestions: [],
      deletedBuiltinIds: [],
      deletedCustomIds: [],
      deletedFolderIds: [],
      folders,
      traces,
      currentQuestionId: builtins[0] ? builtins[0].id : null,
      currentFontSize: 'large',
      examTargetDate: '2027-12-18',
      lastFilter: {
        subject: 'all',
        chapter: 'all',
        folderId: '',
        status: 'all'
      },
      updatedAt: 0
    };
  }

  function normalizeQuestion(raw, fallbackIdx) {
    if (!raw || typeof raw !== 'object') return null;
    const stem = String(raw.stem || raw.question || '').trim();
    if (!stem) return null;

    let options = { A: '', B: '', C: '', D: '' };
    if (raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options)) {
      options = {
        A: String(raw.options.A ?? raw.options.a ?? '').trim(),
        B: String(raw.options.B ?? raw.options.b ?? '').trim(),
        C: String(raw.options.C ?? raw.options.c ?? '').trim(),
        D: String(raw.options.D ?? raw.options.d ?? '').trim()
      };
    } else if (Array.isArray(raw.options)) {
      const keys = ['A', 'B', 'C', 'D'];
      keys.forEach((k, i) => {
        if (raw.options[i] !== undefined) {
          options[k] = String(raw.options[i]).replace(/^[A-Da-d][\.\、\)\s]+/, '').trim();
        }
      });
    }

    const answer = String(raw.answer || raw.correct || 'A').trim().toUpperCase().slice(0, 1);
    const validAnswer = ['A', 'B', 'C', 'D'].includes(answer) ? answer : 'A';

    return {
      id: raw.id ? String(raw.id) : 'custom_' + Date.now() + '_' + (fallbackIdx || 0),
      builtin: Boolean(raw.builtin),
      subject: String(raw.subject || '操作系统').trim() || '操作系统',
      chapter: String(raw.chapter || raw.source || '未分章节').trim() || '未分章节',
      tag: String(raw.tag || raw.topic || '自定义习题').trim() || '自定义习题',
      stem,
      options,
      answer: validAnswer,
      explanation: String(raw.explanation || raw.analysis || '暂无解析').trim() || '暂无解析',
      createdAt: raw.createdAt || Date.now()
    };
  }

  function normalizeState(raw) {
    const base = createDefaultState();
    if (!raw || typeof raw !== 'object') return base;

    const state = {
      version: 4,
      customQuestions: [],
      deletedBuiltinIds: Array.isArray(raw.deletedBuiltinIds) ? Array.from(new Set(raw.deletedBuiltinIds.map(String))) : [],
      deletedCustomIds: Array.isArray(raw.deletedCustomIds) ? Array.from(new Set(raw.deletedCustomIds.map(String))) : [],
      deletedFolderIds: Array.isArray(raw.deletedFolderIds) ? Array.from(new Set(raw.deletedFolderIds.map(String))) : [],
      folders: [],
      traces: {},
      currentQuestionId: raw.currentQuestionId || base.currentQuestionId,
      currentFontSize: ['standard', 'large', 'xlarge'].includes(raw.currentFontSize)
        ? raw.currentFontSize
        : 'large',
      examTargetDate: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.examTargetDate || ''))
        ? String(raw.examTargetDate)
        : '2027-12-18',
      lastFilter: {
        subject: (raw.lastFilter && raw.lastFilter.subject) || 'all',
        chapter: (raw.lastFilter && raw.lastFilter.chapter) || 'all',
        folderId: (raw.lastFilter && raw.lastFilter.folderId) || '',
        status: (raw.lastFilter && raw.lastFilter.status) || 'all'
      },
      updatedAt: Number(raw.updatedAt) || 0
    };

    const deletedFoldersSet = new Set(state.deletedFolderIds);
    const folderMap = new Map();
    for (const df of base.folders) {
      folderMap.set(df.id, { ...df });
    }
    if (Array.isArray(raw.folders)) {
      for (const f of raw.folders) {
        if (f && f.id && f.name && !deletedFoldersSet.has(String(f.id))) {
          folderMap.set(String(f.id), {
            id: String(f.id),
            name: String(f.name).slice(0, 30),
            color: ['amber', 'rose', 'indigo', 'emerald', 'violet'].includes(f.color) ? f.color : 'indigo',
            builtin: Boolean(f.builtin)
          });
        }
      }
    }
    state.folders = Array.from(folderMap.values());

    const deletedCustomSet = new Set(state.deletedCustomIds);
    if (Array.isArray(raw.customQuestions)) {
      const seenIds = new Set();
      raw.customQuestions.forEach((cq, idx) => {
        const norm = normalizeQuestion(cq, idx);
        if (norm && !norm.builtin && !seenIds.has(norm.id) && !deletedCustomSet.has(norm.id)) {
          seenIds.add(norm.id);
          state.customQuestions.push(norm);
        }
      });
    }

    const rawTraces = raw.traces && typeof raw.traces === 'object' ? raw.traces : {};
    for (const [qid, tr] of Object.entries(rawTraces)) {
      if (!tr || typeof tr !== 'object') continue;
      const attempts = Array.isArray(tr.attempts)
        ? tr.attempts
            .filter((a) => a && ['A', 'B', 'C', 'D'].includes(String(a.choice || '').toUpperCase()))
            .map((a) => ({
              choice: String(a.choice).toUpperCase(),
              correct: Boolean(a.correct),
              time: Number(a.time) || Date.now()
            }))
        : [];
      const curAns = tr.currentAnswer && ['A', 'B', 'C', 'D'].includes(String(tr.currentAnswer).toUpperCase())
        ? String(tr.currentAnswer).toUpperCase()
        : null;
      state.traces[qid] = {
        currentAnswer: curAns,
        attempts,
        note: typeof tr.note === 'string' ? tr.note : '',
        folders: Array.isArray(tr.folders) ? Array.from(new Set(tr.folders.map(String))) : [],
        resetAt: Number(tr.resetAt) || 0
      };
    }

    const builtins = (global.QuizData && global.QuizData.BUILTIN_QUESTIONS) || [];
    for (const q of builtins) {
      if (!state.deletedBuiltinIds.includes(q.id) && !state.traces[q.id]) {
        state.traces[q.id] = createEmptyTrace();
      }
    }
    for (const q of state.customQuestions) {
      if (!state.traces[q.id]) {
        state.traces[q.id] = createEmptyTrace();
      }
    }

    return state;
  }

  function hasMeaningfulData(state) {
    if (!state) return false;
    if (state.customQuestions && state.customQuestions.length > 0) return true;
    if (state.folders && state.folders.some((f) => !f.builtin)) return true;
    for (const tr of Object.values(state.traces || {})) {
      if (tr.currentAnswer || (tr.attempts && tr.attempts.length > 0) || (tr.note && tr.note.trim()) || (tr.folders && tr.folders.length > 0)) {
        return true;
      }
    }
    return false;
  }

  function openIDB() {
    if (idbPromise) return idbPromise;
    if (!global.indexedDB) {
      idbPromise = Promise.resolve(null);
      return idbPromise;
    }
    idbPromise = new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => resolve(null);
      } catch (_err) {
        resolve(null);
      }
    });
    return idbPromise;
  }

  async function readIDB() {
    const db = await openIDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(IDB_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_err) {
        resolve(null);
      }
    });
  }

  async function writeIDB(state) {
    const db = await openIDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const req = store.put(state, IDB_KEY);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      } catch (_err) {
        resolve(false);
      }
    });
  }

  function readLocalStorage() {
    try {
      const raw = global.localStorage.getItem(LS_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_err) {
      return null;
    }
  }

  function writeLocalStorage(state) {
    try {
      global.localStorage.setItem(LS_KEY, JSON.stringify(state));
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function readServerState() {
    if (!global.location || global.location.protocol === 'file:') {
      return { available: false, data: null };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch('/api/state', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) return { available: false, data: null };
      const json = await res.json();
      return { available: true, data: json && json.state ? json.state : null };
    } catch (_err) {
      return { available: false, data: null };
    }
  }

  async function writeServerState(state, keepalive) {
    if (!serverMode) return false;
    try {
      const res = await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
        keepalive: Boolean(keepalive)
      });
      return res.ok;
    } catch (_err) {
      return false;
    }
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function decodeBase64Utf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function encodeProgressCode(state) {
    return PROGRESS_PREFIX + encodeBase64Utf8(JSON.stringify(state));
  }

  function decodeProgressCode(codeStr) {
    const trimmed = String(codeStr || '').trim();
    if (!trimmed) throw new Error('进度码为空');

    let payload = trimmed;
    if (trimmed.startsWith('408SITE3:') || trimmed.startsWith('408SITE4:')) {
      payload = trimmed.slice(9).trim();
    } else if (trimmed.startsWith('408MEM1:') || trimmed.startsWith('408MEM2:')) {
      payload = trimmed.slice(8).trim();
    } else if (trimmed.startsWith('{')) {
      return normalizeState(JSON.parse(trimmed));
    } else {
      throw new Error('无法识别的进度码格式，请检查是否完整复制');
    }

    const jsonStr = decodeBase64Utf8(payload);
    const parsed = JSON.parse(jsonStr);
    return normalizeState(parsed);
  }

  async function initStorage() {
    const [srv, idbRaw, lsRaw] = await Promise.all([
      readServerState(),
      readIDB(),
      Promise.resolve(readLocalStorage())
    ]);

    serverMode = srv.available;

    const candidates = [];
    if (srv.data) candidates.push({ source: 'server', state: normalizeState(srv.data) });
    if (idbRaw) candidates.push({ source: 'idb', state: normalizeState(idbRaw) });
    if (lsRaw) candidates.push({ source: 'ls', state: normalizeState(lsRaw) });

    let chosen = createDefaultState();
    let chosenSource = 'default';

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const aMean = hasMeaningfulData(a.state) ? 1 : 0;
        const bMean = hasMeaningfulData(b.state) ? 1 : 0;
        if (aMean !== bMean) return bMean - aMean;
        return (b.state.updatedAt || 0) - (a.state.updatedAt || 0);
      });
      chosen = candidates[0].state;
      chosenSource = candidates[0].source;
    }

    writeLocalStorage(chosen);
    await writeIDB(chosen);
    if (serverMode && chosenSource !== 'server' && hasMeaningfulData(chosen)) {
      await writeServerState(chosen, false);
    }

    emitStatus({
      serverMode,
      savedAt: chosen.updatedAt || Date.now(),
      initial: true
    });

    return chosen;
  }

  function saveState(state, options) {
    const opts = options || {};
    state.updatedAt = Date.now();
    writeLocalStorage(state);
    writeIDB(state);

    if (serverMode) {
      if (opts.immediate) {
        if (serverSyncTimer) clearTimeout(serverSyncTimer);
        writeServerState(state, opts.keepalive).then((ok) => {
          emitStatus({ serverMode, savedAt: state.updatedAt, serverOk: ok });
        });
      } else {
        if (serverSyncTimer) clearTimeout(serverSyncTimer);
        serverSyncTimer = setTimeout(() => {
          writeServerState(state, false).then((ok) => {
            emitStatus({ serverMode, savedAt: state.updatedAt, serverOk: ok });
          });
        }, 250);
      }
    }

    emitStatus({
      serverMode,
      savedAt: state.updatedAt,
      initial: false
    });
  }

  function isServerMode() {
    return serverMode;
  }

  global.QuizStorage = {
    createEmptyTrace,
    createDefaultState,
    normalizeQuestion,
    normalizeState,
    initStorage,
    saveState,
    encodeProgressCode,
    decodeProgressCode,
    setStatusCallback,
    isServerMode
  };
})(window);
