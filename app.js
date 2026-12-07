/**
 * Main application logic for 408 刷题与知识点查缺补漏库.
 */
(function (global) {
  'use strict';

  const { DEFAULT_SUBJECTS, CHAPTER_PRESETS, BUILTIN_QUESTIONS } = global.QuizData;
  const Knowledge = global.QuizKnowledge;
  const Storage = global.QuizStorage;
  const CloudSync = global.QuizCloudSync;
  const Importer = global.QuizImporter;
  let cloudSyncTimer = null;

  let appState = Storage.createDefaultState();
  let currentView = 'practice';
  let selectedFolderDetailId = 'f_mistake';
  let practiceFilter = { subject: 'all', chapter: 'all', folderId: '', status: 'all' };
  let traceFilter = { subject: 'all', chapter: 'all', status: 'all' };
  let clearTraceConfirmUntil = 0;
  let resetWrongConfirmUntil = 0;
  let clearChapterConfirmKey = '';
  let clearChapterConfirmUntil = 0;
  let parsedPreviewItems = [];
  let parsedPreviewMode = 'none';
  let folderPopoverOpen = false;
  let lastSaveInfo = { serverMode: false, savedAt: Date.now() };

  // --- Utilities ---
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderRichHtml(html) {
    return Importer.sanitizeHtml(html);
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatClock(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function showToast(msg, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    container.innerHTML = '';
    container.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2800);
  }

  // --- Derived Data ---
  function getAllQuestions() {
    const deleted = new Set(appState.deletedBuiltinIds || []);
    const builtins = BUILTIN_QUESTIONS.filter((q) => !deleted.has(q.id));
    return builtins.concat(appState.customQuestions || []);
  }

  function getQuestionById(qid) {
    return getAllQuestions().find((q) => q.id === qid) || null;
  }

  function getTrace(qid) {
    if (!appState.traces[qid]) {
      appState.traces[qid] = Storage.createEmptyTrace();
    }
    return appState.traces[qid];
  }

  function getQuestionLatestStatus(q) {
    const tr = getTrace(q.id);
    if (!tr.attempts || tr.attempts.length === 0) return 'unanswered';
    const last = tr.attempts[tr.attempts.length - 1];
    return last.correct ? 'correct' : 'wrong';
  }

  function getAllSubjects() {
    const set = new Set(DEFAULT_SUBJECTS);
    for (const q of getAllQuestions()) {
      if (q.subject) set.add(q.subject);
    }
    return Array.from(set);
  }

  function getChaptersForSubject(subject) {
    const map = new Map();
    const questions = getAllQuestions().filter((q) => subject === 'all' || q.subject === subject);
    for (const q of questions) {
      const chap = q.chapter || '未分章节';
      const value = subject === 'all' ? `${q.subject}|||${chap}` : chap;
      if (!map.has(value)) {
        const shortChap = (Knowledge && typeof Knowledge.shortenChapterName === 'function')
          ? Knowledge.shortenChapterName(chap, q.subject, null, `${q.tag || ''} ${q.stem || ''}`)
          : chap;
        map.set(value, {
          value,
          label: subject === 'all' ? `${q.subject} · ${shortChap}` : shortChap,
          subject: q.subject,
          chapter: chap,
          total: 0,
          done: 0,
          correct: 0
        });
      }
      const entry = map.get(value);
      entry.total += 1;
      const st = getQuestionLatestStatus(q);
      if (st !== 'unanswered') entry.done += 1;
      if (st === 'correct') entry.correct += 1;
    }
    return Array.from(map.values());
  }

  function getFilteredQuestions(filter) {
    const all = getAllQuestions();
    return all.filter((q) => {
      if (filter.subject && filter.subject !== 'all' && q.subject !== filter.subject) return false;
      if (filter.chapter && filter.chapter !== 'all') {
        if (filter.chapter.includes('|||')) {
          const [s, c] = filter.chapter.split('|||');
          if (q.subject !== s || (q.chapter || '未分章节') !== c) return false;
        } else if ((q.chapter || '未分章节') !== filter.chapter) {
          return false;
        }
      }
      const tr = getTrace(q.id);
      if (filter.folderId && (!tr.folders || !tr.folders.includes(filter.folderId))) return false;
      const st = getQuestionLatestStatus(q);
      if (filter.status === 'unanswered' && st !== 'unanswered') return false;
      if (filter.status === 'wrong' && st !== 'wrong') return false;
      if (filter.status === 'done' && st === 'unanswered') return false;
      return true;
    });
  }

  /**
   * Aggregate per-knowledge-point statistics + 408 syllabus & exam frequency.
   */
  function buildKnowledgeStats(questions) {
    const map = new Map();
    for (const q of questions) {
      const kp = Knowledge.matchKnowledgeProfile(q);
      const key = kp.id || `${q.subject}__${kp.topic}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          subject: q.subject,
          topic: kp.topic,
          syllabusLevel: kp.syllabusLevel,
          examFreqLabel: kp.examFreqLabel,
          examYears: kp.examYears,
          examStars: kp.examStars || 4,
          wangdaoFreq: kp.wangdaoFreq,
          tip: kp.tip,
          total: 0,
          correct: 0,
          wrong: 0,
          unanswered: 0,
          wrongQuestions: [],
          allQuestions: []
        });
      }
      const entry = map.get(key);
      entry.total += 1;
      entry.allQuestions.push(q);
      const st = getQuestionLatestStatus(q);
      if (st === 'correct') entry.correct += 1;
      else if (st === 'wrong') {
        entry.wrong += 1;
        entry.wrongQuestions.push(q);
      } else {
        entry.unanswered += 1;
      }
    }

    const rows = Array.from(map.values()).map((r) => {
      const done = r.correct + r.wrong;
      const accuracy = done > 0 ? Math.round((r.correct / done) * 100) : null;
      const errorRate = done > 0 ? r.wrong / done : 0;
      const urgencyScore = r.wrong * 10 + errorRate * r.examStars * 5;
      let priority = { label: '⚪ 待练习', badgeClass: 'badge-slate' };
      if (done > 0) {
        if (r.wrong > 0 && (accuracy < 60 || r.examStars >= 5)) {
          priority = { label: '🔴 紧急补漏', badgeClass: 'badge-rose' };
        } else if (r.wrong > 0) {
          priority = { label: '🟡 重点巩固', badgeClass: 'badge-amber' };
        } else {
          priority = { label: '🟢 掌握良好', badgeClass: 'badge-emerald' };
        }
      }
      return { ...r, done, accuracy, urgencyScore, priority };
    });

    // Sort: wrong/weakest & high-frequency first, then done, then unanswered
    rows.sort((a, b) => {
      if (b.wrong !== a.wrong) return b.wrong - a.wrong;
      if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
      if (b.done !== a.done) return b.done - a.done;
      return b.examStars - a.examStars;
    });

    return rows;
  }

  function computeStats(questions) {
    const list = questions || getAllQuestions();
    let done = 0;
    let correct = 0;
    let wrong = 0;
    let attempts = 0;
    for (const q of list) {
      const tr = getTrace(q.id);
      const st = getQuestionLatestStatus(q);
      if (st !== 'unanswered') done += 1;
      if (st === 'correct') correct += 1;
      if (st === 'wrong') wrong += 1;
      attempts += (tr.attempts || []).length;
    }
    const accuracy = done > 0 ? Math.round((correct / done) * 100) + '%' : '--';
    return { total: list.length, done, correct, wrong, attempts, accuracy };
  }

  function persist(options) {
    appState.lastFilter = { ...practiceFilter };
    Storage.saveState(appState, options);
    scheduleAutoCloudSync();
  }

  function scheduleAutoCloudSync() {
    if (!CloudSync) return;
    const cfg = CloudSync.loadConfig();
    if (!cfg.token || !cfg.autoOnSave) return;
    if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(() => {
      syncNowMerge(true);
    }, 2500);
  }

  function updateCloudSyncBadge(textOverride) {
    const btn = document.getElementById('btn-cloud-sync');
    if (!btn || !CloudSync) return;
    const cfg = CloudSync.loadConfig();
    if (textOverride) {
      btn.textContent = textOverride;
      return;
    }
    if (!cfg.token) {
      btn.textContent = '☁️ 云同步';
    } else if (cfg.lastSyncAt) {
      btn.textContent = `☁️ 已同步 ${formatClock(cfg.lastSyncAt)}`;
    } else {
      btn.textContent = '☁️ 云同步已配置';
    }
  }

  function updateSaveStatusBadge(info) {
    lastSaveInfo = info || lastSaveInfo;
    const badge = document.getElementById('save-status');
    if (!badge) return;
    const timeStr = lastSaveInfo.savedAt ? formatClock(lastSaveInfo.savedAt) : '';
    if (lastSaveInfo.serverMode) {
      badge.className = 'save-badge disk-mode';
      badge.textContent = timeStr ? `✓ 已自动保存至 D 盘 ${timeStr}` : '✓ D 盘自动留痕已连接';
    } else {
      badge.className = 'save-badge';
      badge.textContent = timeStr ? `✓ 已保留痕迹 ${timeStr}` : '✓ 自动留痕已开启';
    }
  }

  // --- Font & View ---
  function setFontSize(size, skipSave) {
    const valid = ['standard', 'large', 'xlarge'].includes(size) ? size : 'large';
    document.body.classList.remove('font-scale-standard', 'font-scale-large', 'font-scale-xlarge');
    document.body.classList.add('font-scale-' + valid);
    ['standard', 'large', 'xlarge'].forEach((s) => {
      const btn = document.getElementById('btn-font-' + s);
      if (btn) btn.classList.toggle('active', s === valid);
    });
    appState.currentFontSize = valid;
    if (!skipSave) persist();
  }

  function switchView(view) {
    currentView = view;
    ['practice', 'import', 'analytics', 'library'].forEach((v) => {
      const el = document.getElementById('view-' + v);
      const tab = document.getElementById('tab-' + v);
      if (el) el.classList.toggle('hidden', v !== view);
      if (tab) tab.classList.toggle('active', v === view);
    });

    if (view === 'practice') renderPracticeView();
    if (view === 'import') renderImportView();
    if (view === 'analytics') renderAnalyticsView();
    if (view === 'library') renderLibraryView();
  }

  // --- Practice View ---
  function startPracticeWithFilter(filter) {
    practiceFilter = {
      subject: filter.subject || 'all',
      chapter: filter.chapter || 'all',
      folderId: filter.folderId || '',
      status: filter.status || 'all'
    };
    const list = getFilteredQuestions(practiceFilter);
    if (list.length > 0 && !list.some((q) => q.id === appState.currentQuestionId)) {
      appState.currentQuestionId = list[0].id;
    }
    persist();
    switchView('practice');
  }

  function openQuestionInPractice(qid) {
    const q = getQuestionById(qid);
    if (!q) return;
    practiceFilter = { subject: 'all', chapter: 'all', folderId: '', status: 'all' };
    appState.currentQuestionId = qid;
    persist();
    switchView('practice');
  }

  function populatePracticeSelects() {
    const subjSelect = document.getElementById('practice-subject-select');
    const chapSelect = document.getElementById('practice-chapter-select');
    const folderSelect = document.getElementById('practice-folder-select');

    const subjects = getAllSubjects();
    subjSelect.innerHTML = `<option value="all">全部科目 (${getAllQuestions().length})</option>` +
      subjects.map((s) => {
        const cnt = getAllQuestions().filter((q) => q.subject === s).length;
        return `<option value="${escapeHtml(s)}">${escapeHtml(s)} (${cnt})</option>`;
      }).join('');
    subjSelect.value = subjects.includes(practiceFilter.subject) ? practiceFilter.subject : 'all';

    const chapters = getChaptersForSubject(subjSelect.value);
    chapSelect.innerHTML = `<option value="all">全部章节</option>` +
      chapters.map((ch) => `<option value="${escapeHtml(ch.value)}">${escapeHtml(ch.label)} (${ch.done}/${ch.total})</option>`).join('');
    const hasChap = chapters.some((c) => c.value === practiceFilter.chapter);
    chapSelect.value = hasChap ? practiceFilter.chapter : 'all';
    practiceFilter.chapter = chapSelect.value;

    const all = getAllQuestions();
    folderSelect.innerHTML = `<option value="">全部收藏夹</option>` +
      appState.folders.map((f) => {
        const cnt = all.filter((q) => (getTrace(q.id).folders || []).includes(f.id)).length;
        return `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${cnt})</option>`;
      }).join('');
    folderSelect.value = appState.folders.some((f) => f.id === practiceFilter.folderId) ? practiceFilter.folderId : '';

    ['all', 'unanswered', 'wrong', 'done'].forEach((st) => {
      const btn = document.getElementById('pfilter-' + st);
      if (btn) btn.classList.toggle('active', practiceFilter.status === st);
    });
  }

  function onPracticeSubjectChange() {
    practiceFilter.subject = document.getElementById('practice-subject-select').value;
    practiceFilter.chapter = 'all';
    onPracticeFilterChange();
  }

  function onPracticeFilterChange() {
    practiceFilter.subject = document.getElementById('practice-subject-select').value;
    practiceFilter.chapter = document.getElementById('practice-chapter-select').value;
    practiceFilter.folderId = document.getElementById('practice-folder-select').value;
    const list = getFilteredQuestions(practiceFilter);
    if (list.length > 0 && !list.some((q) => q.id === appState.currentQuestionId)) {
      appState.currentQuestionId = list[0].id;
    }
    persist();
    renderPracticeView();
  }

  function setPracticeStatusFilter(status) {
    practiceFilter.status = status;
    const list = getFilteredQuestions(practiceFilter);
    if (list.length > 0 && !list.some((q) => q.id === appState.currentQuestionId)) {
      appState.currentQuestionId = list[0].id;
    }
    persist();
    renderPracticeView();
  }

  function countTodayAttempts() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();
    let count = 0;
    for (const tr of Object.values(appState.traces || {})) {
      for (const a of (tr.attempts || [])) {
        if ((Number(a.time) || 0) >= startMs) count += 1;
      }
    }
    return count;
  }

  function renderExamCountdown() {
    const targetDateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(appState.examTargetDate || ''))
      ? appState.examTargetDate
      : '2027-12-18';
    const [yy, mm, dd] = targetDateStr.split('-').map(Number);
    const targetMs = new Date(yy, mm - 1, dd, 8, 30, 0).getTime();
    const diffMs = targetMs - Date.now();

    const badgeEl = document.getElementById('exam-countdown-badge');
    const bannerTextEl = document.getElementById('countdown-banner-text');
    const todayEl = document.getElementById('today-done-count');

    if (diffMs <= 0) {
      if (badgeEl) badgeEl.textContent = '🎯 28 考研已开考';
      if (bannerTextEl) bannerTextEl.textContent = `🎯 28 考研初试（${targetDateStr}）已到，全力以赴！`;
    } else {
      const totalHours = Math.floor(diffMs / 3600000);
      const days = Math.floor(totalHours / 24);
      const hours = totalHours % 24;
      if (badgeEl) badgeEl.textContent = `⏳ 距 28 考研 ${days} 天`;
      if (bannerTextEl) bannerTextEl.textContent = `距离 28 考研初试（${targetDateStr}）还有 ${days} 天 ${hours} 小时`;
    }
    if (todayEl) {
      todayEl.textContent = `今日已作答 ${countTodayAttempts()} 次`;
    }
  }

  function editExamCountdownDate() {
    const cur = appState.examTargetDate || '2027-12-18';
    const next = global.prompt('设置 28 考研初试日期（格式 YYYY-MM-DD，预计为 2027-12-18）：', cur);
    if (!next) return;
    const trimmed = next.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      showToast('日期格式不正确，请使用 YYYY-MM-DD（如 2027-12-18）', 'error');
      return;
    }
    appState.examTargetDate = trimmed;
    persist({ immediate: true });
    renderExamCountdown();
    showToast(`已更新 28 考研目标日期为 ${trimmed}`, 'success');
  }

  function renderPracticeView() {
    renderExamCountdown();
    populatePracticeSelects();
    const list = getFilteredQuestions(practiceFilter);
    const navEl = document.getElementById('question-nav');
    const cardEl = document.getElementById('question-card');
    const emptyEl = document.getElementById('practice-empty');
    const footerEl = document.getElementById('practice-footer');

    const doneInList = list.filter((q) => getQuestionLatestStatus(q) !== 'unanswered').length;
    const correctInList = list.filter((q) => getQuestionLatestStatus(q) === 'correct').length;
    const pct = list.length > 0 ? Math.round((doneInList / list.length) * 100) : 0;
    document.getElementById('practice-progress-text').textContent = `进度 ${doneInList} / ${list.length}`;
    document.getElementById('practice-accuracy-text').textContent =
      doneInList > 0 ? `正确率：${Math.round((correctInList / doneInList) * 100)}%` : '正确率：--';
    document.getElementById('practice-progress-bar').style.width = pct + '%';

    if (list.length === 0) {
      navEl.innerHTML = '';
      cardEl.classList.add('hidden');
      footerEl.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      return;
    }

    cardEl.classList.remove('hidden');
    footerEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');

    let curIdx = list.findIndex((q) => q.id === appState.currentQuestionId);
    if (curIdx === -1) {
      curIdx = 0;
      appState.currentQuestionId = list[0].id;
    }
    const q = list[curIdx];
    const tr = getTrace(q.id);

    navEl.innerHTML = list.map((item, i) => {
      const st = getQuestionLatestStatus(item);
      const itemTr = getTrace(item.id);
      const isBookmarked = itemTr.folders && itemTr.folders.length > 0;
      let cls = 'q-nav-btn';
      if (st === 'correct') cls += ' status-correct';
      if (st === 'wrong') cls += ' status-wrong';
      if (i === curIdx) cls += ' current';
      return `
        <button type="button" onclick="selectPracticeQuestion('${escapeHtml(item.id)}')" class="${cls}" title="${escapeHtml(item.tag || '')}">
          <span>${i + 1}</span>
          ${isBookmarked ? '<span class="q-nav-dot"></span>' : ''}
        </button>
      `;
    }).join('');

    document.getElementById('q-index-badge').textContent = `第 ${curIdx + 1} 题 / 共 ${list.length} 题`;
    document.getElementById('q-subject-badge').textContent = `${q.subject} · ${q.chapter || '未分章节'}`;
    document.getElementById('q-tag-badge').textContent = q.tag || '综合练习';

    const statusBadge = document.getElementById('q-status-badge');
    const latestStatus = getQuestionLatestStatus(q);
    if (tr.currentAnswer) {
      if (tr.currentAnswer === q.answer) {
        statusBadge.textContent = '✓ 已答对';
        statusBadge.style.color = 'var(--emerald)';
      } else {
        statusBadge.textContent = '✗ 已答错';
        statusBadge.style.color = 'var(--rose)';
      }
    } else if (latestStatus !== 'unanswered') {
      statusBadge.textContent = '↻ 重做中（保留历史痕迹）';
      statusBadge.style.color = 'var(--indigo)';
    } else {
      statusBadge.textContent = '未作答';
      statusBadge.style.color = 'var(--text-faint)';
    }

    const folderCount = (tr.folders || []).length;
    document.getElementById('folder-picker-icon').textContent = folderCount > 0 ? '★' : '☆';
    document.getElementById('folder-picker-label').textContent = folderCount > 0 ? `已收藏 (${folderCount})` : '收藏';
    renderFolderPopover(q.id);

    document.getElementById('q-stem').innerHTML = renderRichHtml(q.stem);

    const optContainer = document.getElementById('options-container');
    const isAnswered = Boolean(tr.currentAnswer);
    optContainer.innerHTML = ['A', 'B', 'C', 'D'].map((key) => {
      let cls = 'option-btn';
      if (isAnswered) {
        if (key === q.answer) cls += ' opt-correct';
        else if (key === tr.currentAnswer) cls += ' opt-wrong';
        else cls += ' opt-dim';
      }
      return `
        <button type="button" ${isAnswered ? 'disabled' : ''} onclick="submitAnswer('${key}')" class="${cls}">
          <span class="option-letter">${key}</span>
          <span class="opt-text" style="font-weight:500; flex:1; word-break:break-word;">${renderRichHtml(q.options[key] || '')}</span>
        </button>
      `;
    }).join('');

    const tracePanel = document.getElementById('trace-panel');
    if (tr.attempts && tr.attempts.length > 0) {
      tracePanel.classList.remove('hidden');
      const okCount = tr.attempts.filter((a) => a.correct).length;
      document.getElementById('trace-count-badge').textContent = `共作答 ${tr.attempts.length} 次 · 对 ${okCount} 次`;
      document.getElementById('btn-redo-question').classList.toggle('hidden', !isAnswered);
      document.getElementById('trace-history-list').innerHTML = tr.attempts.map((a, idx) => {
        const cls = a.correct ? 'trace-pill-ok' : 'trace-pill-err';
        const icon = a.correct ? '✓' : '✗';
        return `<span class="${cls}">第${idx + 1}次：选 ${a.choice} ${icon} (${formatTime(a.time)})</span>`;
      }).join('');
    } else {
      tracePanel.classList.add('hidden');
    }

    const expBox = document.getElementById('explanation-box');
    if (isAnswered) {
      expBox.classList.remove('hidden');
      const isRight = tr.currentAnswer === q.answer;
      const banner = document.getElementById('result-banner');
      banner.className = 'result-banner ' + (isRight ? 'ok' : 'err');
      banner.innerHTML = isRight
        ? `<span>🎉 回答正确！</span><span>正确答案：${q.answer}</span>`
        : `<span>❌ 回答错误，你选了 ${tr.currentAnswer}</span><span>正确答案：${q.answer}</span>`;
      document.getElementById('explanation-text').innerHTML = renderRichHtml(q.explanation);

      // Render 408 Syllabus & Exam Frequency card
      const kp = Knowledge.matchKnowledgeProfile(q);
      document.getElementById('q-freq-box').innerHTML = `
        <div class="flex-between" style="margin-bottom:0.35rem;">
          <strong style="color:#312e81;">📌 408 大纲与真题考频统计：${escapeHtml(kp.topic)}</strong>
          <span class="badge badge-indigo">${escapeHtml(kp.syllabusLevel)}</span>
        </div>
        <div class="flex-row" style="margin-bottom:0.35rem; font-size:0.78rem;">
          <span class="badge badge-violet">历年真题：${escapeHtml(kp.examFreqLabel)} (${Knowledge.renderStars(kp.examStars)})</span>
          <span class="badge badge-amber">王道分布：${escapeHtml(kp.wangdaoFreq)}</span>
        </div>
        <div style="font-size:0.76rem; color:var(--text-muted);">
          <strong>真题年份参考：</strong>${escapeHtml(kp.examYears)} ｜ <strong>避坑提示：</strong>${escapeHtml(kp.tip)}
        </div>
      `;
    } else {
      expBox.classList.add('hidden');
    }

    const noteEl = document.getElementById('q-note-input');
    if (noteEl.value !== (tr.note || '')) {
      noteEl.value = tr.note || '';
    }

    document.getElementById('btn-prev').disabled = curIdx <= 0;
    document.getElementById('btn-next').disabled = curIdx >= list.length - 1;
  }

  function selectPracticeQuestion(qid) {
    folderPopoverOpen = false;
    appState.currentQuestionId = qid;
    persist();
    renderPracticeView();
  }

  function prevQuestion() {
    const list = getFilteredQuestions(practiceFilter);
    const idx = list.findIndex((q) => q.id === appState.currentQuestionId);
    if (idx > 0) selectPracticeQuestion(list[idx - 1].id);
  }

  function nextQuestion() {
    const list = getFilteredQuestions(practiceFilter);
    const idx = list.findIndex((q) => q.id === appState.currentQuestionId);
    if (idx >= 0 && idx < list.length - 1) selectPracticeQuestion(list[idx + 1].id);
  }

  function submitAnswer(choice) {
    const q = getQuestionById(appState.currentQuestionId);
    if (!q) return;
    const tr = getTrace(q.id);
    if (tr.currentAnswer) return;

    const listBefore = getFilteredQuestions(practiceFilter);
    const remainingUnansweredBefore = listBefore.filter((item) => getQuestionLatestStatus(item) === 'unanswered').length;

    const correct = choice === q.answer;
    tr.currentAnswer = choice;
    tr.attempts.push({ choice, correct, time: Date.now() });

    persist({ immediate: true });
    renderPracticeView();

    // Auto-show summary when finishing the very last unanswered question of a multi-question set!
    if (listBefore.length >= 2 && remainingUnansweredBefore === 1) {
      const remainingAfter = getFilteredQuestions(practiceFilter).filter((item) => getQuestionLatestStatus(item) === 'unanswered').length;
      if (remainingAfter === 0) {
        setTimeout(() => {
          openSummaryModal(true);
        }, 450);
      }
    }
  }

  function redoCurrentQuestion() {
    const q = getQuestionById(appState.currentQuestionId);
    if (!q) return;
    const tr = getTrace(q.id);
    tr.currentAnswer = null;
    persist({ immediate: true });
    renderPracticeView();
  }

  function resetCurrentQuestionTrace(qidOverride) {
    const q = getQuestionById(qidOverride || appState.currentQuestionId);
    if (!q) return;
    const tr = getTrace(q.id);
    tr.currentAnswer = null;
    tr.attempts = [];
    tr.resetAt = Date.now();
    persist({ immediate: true });
    if (currentView === 'practice') renderPracticeView();
    if (currentView === 'analytics') renderAnalyticsView();
    showToast('已重置本题作答记录，恢复为未作答', 'success');
  }

  function handleNoteInput() {
    const q = getQuestionById(appState.currentQuestionId);
    if (!q) return;
    const tr = getTrace(q.id);
    tr.note = document.getElementById('q-note-input').value;
    persist();
  }

  function toggleFolderPopover(force) {
    folderPopoverOpen = typeof force === 'boolean' ? force : !folderPopoverOpen;
    const pop = document.getElementById('folder-popover');
    if (pop) pop.classList.toggle('hidden', !folderPopoverOpen);
  }

  function renderFolderPopover(qid) {
    const pop = document.getElementById('folder-popover');
    const listEl = document.getElementById('folder-checkbox-list');
    if (!pop || !listEl) return;
    pop.classList.toggle('hidden', !folderPopoverOpen);
    const tr = getTrace(qid);
    const selected = new Set(tr.folders || []);
    listEl.innerHTML = appState.folders.map((f) => {
      const isIn = selected.has(f.id);
      return `
        <button type="button" onclick="toggleQuestionFolder('${escapeHtml(qid)}', '${escapeHtml(f.id)}')" class="btn btn-sm ${isIn ? 'btn-primary' : 'btn-outline'}">
          ${isIn ? '✓ ' : '+ '}${escapeHtml(f.name)}
        </button>
      `;
    }).join('');
  }

  function toggleQuestionFolder(qid, folderId) {
    const tr = getTrace(qid);
    const set = new Set(tr.folders || []);
    if (set.has(folderId)) set.delete(folderId);
    else set.add(folderId);
    tr.folders = Array.from(set);
    persist({ immediate: true });
    renderPracticeView();
  }

  // --- Post-Quiz Summary & Weak-Point Diagnosis Modal ---
  function openSummaryModal(autoTriggered) {
    const scopeFilter = (currentView === 'practice')
      ? practiceFilter
      : { subject: 'all', chapter: 'all', folderId: '', status: 'all' };
    const questions = getFilteredQuestions(scopeFilter);
    const stats = computeStats(questions);
    const kpRows = buildKnowledgeStats(questions);
    const weakRows = kpRows.filter((r) => r.wrong > 0);
    const wrongQs = questions.filter((q) => getQuestionLatestStatus(q) === 'wrong');

    const scopeLabel = [
      scopeFilter.subject === 'all' ? '全部科目' : scopeFilter.subject,
      scopeFilter.chapter === 'all' ? '全部章节' : scopeFilter.chapter.replace('|||', ' · ')
    ].join(' · ');

    document.getElementById('summary-scope-text').textContent =
      (autoTriggered ? '🎉 你已完成本组全部题目！' : '') + `统计范围：${scopeLabel}（共 ${stats.total} 题）`;

    const body = document.getElementById('summary-modal-body');

    const weakHtml = weakRows.length > 0
      ? weakRows.map((r) => `
          <div style="padding:0.8rem; border-radius:0.75rem; background:var(--rose-50); border:1px solid var(--rose-200);">
            <div class="flex-between" style="margin-bottom:0.35rem;">
              <strong style="color:#881337; font-size:0.9rem;">${escapeHtml(r.topic)}</strong>
              <div class="flex-row">
                <span class="badge ${r.priority.badgeClass}">${r.priority.label}</span>
                <span class="badge badge-rose">错 ${r.wrong} / ${r.done} 题</span>
              </div>
            </div>
            <div style="font-size:0.76rem; color:#9f1239; margin-bottom:0.35rem;">
              <strong>408 考纲：</strong>${escapeHtml(r.syllabusLevel)} ｜ <strong>真题考频：</strong>${escapeHtml(r.examFreqLabel)} ｜ <strong>王道分布：</strong>${escapeHtml(r.wangdaoFreq)}
            </div>
            <div style="font-size:0.76rem; color:var(--text-body);">
              <strong>查缺补漏建议：</strong>${escapeHtml(r.tip)}
            </div>
          </div>
        `).join('')
      : `<div style="padding:0.9rem; border-radius:0.75rem; background:var(--emerald-50); border:1px solid var(--emerald-200); color:#065f46; font-size:0.875rem; font-weight:600;">
           ${stats.done === 0 ? '当前范围还未作答题目，做完题后再查看薄弱诊断。' : '👏 本轮已做题目全部答对，暂无薄弱错题！可以继续导入新章节或挑战下一章。'}
         </div>`;

    const wrongListHtml = wrongQs.length > 0
      ? `<div>
          <div style="font-weight:700; font-size:0.875rem; color:var(--text-main); margin-bottom:0.45rem;">需要重点复盘的错题（${wrongQs.length} 道）：</div>
          <div class="section-stack" style="gap:0.45rem;">
            ${wrongQs.map((q) => {
              const plain = q.stem.replace(/<[^>]+>/g, '');
              return `
                <div class="flex-between" style="padding:0.55rem 0.75rem; border-radius:0.65rem; background:var(--bg-page); border:1px solid var(--border-light); font-size:0.8rem;">
                  <div style="flex:1; min-width:180px;">
                    <span class="badge badge-slate">${escapeHtml(q.tag)}</span>
                    <span style="margin-left:0.35rem; color:var(--text-body);">${escapeHtml(plain.slice(0, 48))}${plain.length > 48 ? '...' : ''}</span>
                  </div>
                  <button type="button" onclick="closeSummaryModal(); openQuestionInPractice('${escapeHtml(q.id)}')" class="btn btn-sm btn-soft-indigo">去复盘 →</button>
                </div>
              `;
            }).join('')}
          </div>
        </div>`
      : '';

    body.innerHTML = `
      <div class="kpi-grid">
        <div style="background:var(--indigo-50); border-radius:0.75rem; padding:0.75rem;">
          <div style="font-size:0.72rem; color:#4338ca; font-weight:600;">已完成</div>
          <div style="font-size:1.3rem; font-weight:700; color:#312e81;">${stats.done} / ${stats.total}</div>
        </div>
        <div style="background:var(--emerald-50); border-radius:0.75rem; padding:0.75rem;">
          <div style="font-size:0.72rem; color:#047857; font-weight:600;">当前正确率</div>
          <div style="font-size:1.3rem; font-weight:700; color:#065f46;">${stats.accuracy}</div>
        </div>
        <div style="background:var(--rose-50); border-radius:0.75rem; padding:0.75rem;">
          <div style="font-size:0.72rem; color:#be123c; font-weight:600;">薄弱错题数</div>
          <div style="font-size:1.3rem; font-weight:700; color:#9f1239;">${stats.wrong} 题</div>
        </div>
        <div style="background:var(--amber-50); border-radius:0.75rem; padding:0.75rem;">
          <div style="font-size:0.72rem; color:#b45309; font-weight:600;">薄弱知识点</div>
          <div style="font-size:1.3rem; font-weight:700; color:#92400e;">${weakRows.length} 个</div>
        </div>
      </div>

      <div>
        <div style="font-weight:700; font-size:0.9rem; color:var(--text-main); margin-bottom:0.5rem;">薄弱知识点诊断（按错题数与 408 真题考频排序）</div>
        <div class="section-stack" style="gap:0.55rem;">${weakHtml}</div>
      </div>

      ${wrongListHtml}

      <div class="flex-between" style="padding-top:0.5rem; border-top:1px solid var(--border-light);">
        <div class="flex-row">
          ${wrongQs.length > 0 ? `<button type="button" onclick="bookmarkCurrentWrongQuestions()" class="btn btn-sm btn-outline">★ 错题加入「高频易错」</button>` : ''}
          ${weakRows.length > 0 ? `<button type="button" onclick="copyWeakPointGeminiPrompt()" class="btn btn-sm btn-soft-indigo">📋 复制薄弱考点让 Gemini 再出巩固题</button>` : ''}
        </div>
        <div class="flex-row">
          ${wrongQs.length > 0 ? `<button type="button" onclick="closeSummaryModal(); startPracticeWithFilter({ subject: '${escapeHtml(scopeFilter.subject)}', chapter: '${escapeHtml(scopeFilter.chapter)}', folderId: '${escapeHtml(scopeFilter.folderId)}', status: 'wrong' })" class="btn btn-primary">专刷本轮错题 →</button>` : `<button type="button" onclick="closeSummaryModal()" class="btn btn-primary">继续刷题</button>`}
        </div>
      </div>
    `;

    document.getElementById('summary-modal').classList.remove('hidden');
  }

  function closeSummaryModal() {
    document.getElementById('summary-modal').classList.add('hidden');
  }

  function handleSummaryBackdropClick(event) {
    if (event.target && event.target.id === 'summary-modal') closeSummaryModal();
  }

  function bookmarkCurrentWrongQuestions() {
    const questions = getFilteredQuestions(practiceFilter);
    const wrongQs = questions.filter((q) => getQuestionLatestStatus(q) === 'wrong');
    wrongQs.forEach((q) => {
      const tr = getTrace(q.id);
      const set = new Set(tr.folders || []);
      set.add('f_mistake');
      tr.folders = Array.from(set);
    });
    persist({ immediate: true });
    renderPracticeView();
    showToast(`已将 ${wrongQs.length} 道错题加入「高频易错」收藏夹`, 'success');
  }

  function copyWeakPointGeminiPrompt() {
    closeSummaryModal();
    openWeakPromptModal();
  }

  function buildSmartWeakPrompt(scope, count) {
    const all = getAllQuestions();
    const kpRows = buildKnowledgeStats(all);

    // Collect wrong questions (either currently wrong, or historically missed)
    const wrongQuestions = all.filter((q) => {
      const tr = getTrace(q.id);
      const st = getQuestionLatestStatus(q);
      if (scope === 'wrong_only') return st === 'wrong';
      return st === 'wrong' || (tr.attempts || []).some((a) => !a.correct);
    });

    let targetWeakRows = kpRows.filter((r) => r.wrong > 0);
    if (scope === 'high_freq') {
      targetWeakRows = targetWeakRows.filter((r) => r.examStars >= 5).length > 0
        ? targetWeakRows.filter((r) => r.examStars >= 5)
        : targetWeakRows;
    }

    if (wrongQuestions.length === 0 && targetWeakRows.length === 0) {
      return {
        meta: '当前暂无错题记录，已为你生成「408 高频易错知识点」综合强化提示词',
        prompt: Importer.buildGeminiPrompt({
          subject: '操作系统',
          chapter: '高频考点巩固',
          count,
          style: '高频真题同源变式 + 防踩坑辨析'
        })
      };
    }

    const subjects = Array.from(new Set(
      (wrongQuestions.length > 0 ? wrongQuestions : all).map((q) => q.subject)
    )).join('、');

    const weakSummaryLines = targetWeakRows.slice(0, 6).map((r, i) =>
      `${i + 1}. 【${r.subject} - ${r.topic}】当前正确率 ${r.accuracy !== null ? r.accuracy + '%' : '0%'}（错 ${r.wrong}/${r.done} 题；${r.syllabusLevel}；${r.examFreqLabel}）`
    );

    const sampleWrongLines = wrongQuestions.slice(0, 6).map((q, i) => {
      const tr = getTrace(q.id);
      const lastWrong = (tr.attempts || []).slice().reverse().find((a) => !a.correct);
      const chosen = lastWrong ? lastWrong.choice : '未知';
      const plainStem = q.stem.replace(/<[^>]+>/g, '').slice(0, 75);
      return `${i + 1}. [${q.subject} · ${q.chapter} · ${q.tag}] ${plainStem}...（我误选了 ${chosen}，正确答案 ${q.answer}）`;
    });

    const primarySubject = targetWeakRows[0] ? targetWeakRows[0].subject : wrongQuestions[0].subject;
    const rawWeakLabel = targetWeakRows[0]
      ? `薄弱项巩固：${targetWeakRows[0].topic}`
      : '错题巩固';
    const chapterLabel = (Knowledge && typeof Knowledge.shortenChapterName === 'function')
      ? Knowledge.shortenChapterName(rawWeakLabel, primarySubject)
      : (targetWeakRows[0] ? `${targetWeakRows[0].topic.slice(0, 10)}·巩固` : '错题巩固');

    const prompt = `请作为考研 408 命题与辅导专家，根据我最近的刷题错题与薄弱知识点，为我针对性地出 ${count} 道「查缺补漏巩固变式题」（请直接在聊天框中输出，不要开启 Canvas 网页）。

【我的薄弱知识点诊断】
${weakSummaryLines.length > 0 ? weakSummaryLines.join('\n') : `涉及科目：${subjects}`}

【我最近做错的典型题目与踩坑点】
${sampleWrongLines.length > 0 ? sampleWrongLines.join('\n') : '请围绕上述薄弱知识点出防踩坑题目'}

出题要求：
1. 针对我上面犯错的思维误区（如概念混淆、单位/边界条件踩坑、公式套用错误）设计同源变式题与进阶辨析题，帮助我彻底掌握。
2. 数学幂次或下标请使用 HTML 标签（如 2<sup>16</sup>、O(n<sup>2</sup>)），加粗重点用 <strong>...</strong>，不要使用 LaTeX 的 $ 符号。
3. 严格只输出一个 \`\`\`json 代码块（JSON 数组），每道题格式如下：
\`\`\`json
[
  {
    "subject": "${primarySubject}",
    "chapter": "${chapterLabel}",
    "tag": "对应核心考点名称",
    "stem": "题干内容（含（　　）括号）",
    "options": {
      "A": "选项A内容",
      "B": "选项B内容",
      "C": "选项C内容",
      "D": "选项D内容"
    },
    "answer": "B",
    "explanation": "<strong>防踩坑解析：</strong>指出本题针对的常见误区，并给出详细推导步骤..."
  }
]
\`\`\`
4. 确保 \`answer\` 只能是 "A"、"B"、"C"、"D" 之一。
5. 输出后我将直接把本对话分享链接一键导入刷题网站。`;

    return {
      meta: `已自动带入 ${wrongQuestions.length} 道错题与 ${targetWeakRows.length} 个薄弱知识点`,
      prompt
    };
  }

  function openWeakPromptModal() {
    document.getElementById('weak-prompt-modal').classList.remove('hidden');
    refreshWeakPromptContent();
  }

  function closeWeakPromptModal() {
    document.getElementById('weak-prompt-modal').classList.add('hidden');
  }

  function handleWeakPromptBackdropClick(event) {
    if (event.target && event.target.id === 'weak-prompt-modal') closeWeakPromptModal();
  }

  function refreshWeakPromptContent() {
    const scope = document.getElementById('weak-prompt-scope').value;
    const count = Number(document.getElementById('weak-prompt-count').value) || 10;
    const res = buildSmartWeakPrompt(scope, count);
    document.getElementById('weak-prompt-meta').textContent = res.meta;
    document.getElementById('weak-prompt-textarea').value = res.prompt;
  }

  async function copyWeakPromptFromModal() {
    const ta = document.getElementById('weak-prompt-textarea');
    try {
      await navigator.clipboard.writeText(ta.value);
      showToast('已复制薄弱项巩固提示词！发给 Gemini 后把分享链接贴回网站即可', 'success');
    } catch (_e) {
      ta.select();
      document.execCommand('copy');
      showToast('已复制薄弱项巩固提示词', 'success');
    }
  }

  // --- Link & Batch Importer View ---
  function renderImportView() {
    const folderOpts = `<option value="">暂不加入收藏夹</option>` +
      appState.folders.map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`).join('');
    const addFolderEl = document.getElementById('add-folder');
    if (addFolderEl) addFolderEl.innerHTML = folderOpts;
    onPromptConfigChange(false);
    renderChapterPresets();
  }

  function renderChapterPresets() {
    const subj = document.getElementById('prompt-subject').value;
    const container = document.getElementById('prompt-presets');
    if (!container) return;
    const presets = CHAPTER_PRESETS[subj] || [];
    container.innerHTML = presets.map((ch) => `
      <button type="button" onclick="applyChapterPreset('${escapeHtml(ch)}')" class="chapter-pill">${escapeHtml(ch)}</button>
    `).join('');
  }

  function applyChapterPreset(chapterName) {
    document.getElementById('prompt-chapter').value = chapterName;
    document.getElementById('link-subject').value = document.getElementById('prompt-subject').value;
    document.getElementById('link-chapter').value = chapterName;
    onPromptConfigChange(false);
  }

  function onPromptConfigChange(subjectChanged) {
    const subj = document.getElementById('prompt-subject').value;
    if (subjectChanged) {
      const presets = CHAPTER_PRESETS[subj] || [];
      if (presets[0]) document.getElementById('prompt-chapter').value = presets[0];
      renderChapterPresets();
    }
    const prompt = Importer.buildGeminiPrompt({
      subject: subj,
      chapter: document.getElementById('prompt-chapter').value.trim(),
      count: document.getElementById('prompt-count').value
    });
    document.getElementById('prompt-output').value = prompt;
  }

  async function copyGeminiPrompt() {
    const promptEl = document.getElementById('prompt-output');
    onPromptConfigChange(false);
    try {
      await navigator.clipboard.writeText(promptEl.value);
      showToast('已复制给 Gemini 的出题提示词', 'success');
    } catch (_err) {
      promptEl.select();
      document.execCommand('copy');
      showToast('已复制出题提示词', 'success');
    }
  }

  function showLinkStatus(msg, isError) {
    const box = document.getElementById('link-status-msg');
    box.classList.remove('hidden');
    if (isError) {
      box.style.background = 'var(--rose-50)';
      box.style.border = '1px solid var(--rose-200)';
      box.style.color = '#9f1239';
    } else {
      box.style.background = 'var(--indigo-50)';
      box.style.border = '1px solid var(--indigo-200)';
      box.style.color = '#312e81';
    }
    box.textContent = msg;
  }

  function onLinkDetectModeChange() {
    const autoDetect = document.getElementById('link-auto-detect').checked;
    const subjEl = document.getElementById('link-subject');
    const chapEl = document.getElementById('link-chapter');
    if (autoDetect) {
      subjEl.placeholder = '留空则自动识别（如：数据结构）';
      chapEl.placeholder = '留空则自动识别（如：王道 5.1 树与二叉树）';
    } else {
      subjEl.placeholder = '请输入科目（如：操作系统）';
      chapEl.placeholder = '请输入章节（如：王道 3.2 虚拟内存）';
    }
  }

  async function handleOneClickClipboardImport() {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        showLinkStatus('当前浏览器不支持自动读取剪贴板，请展开下方「备选方式」直接粘贴文本或 JSON。', true);
        return;
      }
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        showToast('剪贴板里还没有内容，请先去 Gemini 复制题目', 'error');
        return;
      }
      importParsedTextFlow(clipText, '', '剪贴板内容');
    } catch (_err) {
      showLinkStatus('未能读取剪贴板（浏览器可能拦截了剪贴板权限），请展开下方「备选方式」手动粘贴导入。', true);
    }
  }

  function importParsedTextFlow(rawText, pageTitle, sourceLabel) {
    const manualSubject = document.getElementById('link-subject').value.trim();
    const manualChapter = document.getElementById('link-chapter').value.trim();
    const autoDetect = document.getElementById('link-auto-detect').checked;
    const autoConfirm = document.getElementById('link-auto-confirm').checked;

    const res = Importer.parseGeminiInput(rawText || '', {
      subject: manualSubject,
      chapter: manualChapter,
      autoDetect: autoDetect || (!manualSubject && !manualChapter),
      forceDefaultChapter: !autoDetect && Boolean(manualSubject || manualChapter),
      pageTitle: pageTitle || '',
      existingQuestions: getAllQuestions()
    });

    parsedPreviewItems = res.items;
    parsedPreviewMode = res.mode;

    if (parsedPreviewItems.length === 0) {
      document.getElementById('batch-import-input').value = rawText || '';
      showLinkStatus(`已读取到${sourceLabel}，但未识别出标准选择题（须包含题干、A-D 选项与答案）。已放入下方文本框供核对。`, true);
      return;
    }

    const detectedSubj = parsedPreviewItems[0].subject;
    const detectedChap = parsedPreviewItems[0].chapter;
    if (autoDetect || !manualSubject) document.getElementById('link-subject').value = detectedSubj;
    if (autoDetect || !manualChapter) document.getElementById('link-chapter').value = detectedChap;

    const totalParsed = parsedPreviewItems.length;
    const validNew = parsedPreviewItems.filter((i) => i.selected && i.isValid);
    if (autoConfirm && validNew.length > 0) {
      confirmBatchImport();
      const skipped = Math.max(0, totalParsed - validNew.length);
      const skipNote = skipped > 0 ? `（已自动跳过 ${skipped} 道重复或异常题）` : '';
      showLinkStatus(`已自动识别归类到「${detectedSubj} · ${detectedChap}」，并成功导入 ${validNew.length} 道新题！${skipNote}`, false);
    } else {
      document.getElementById('import-preview-panel').classList.remove('hidden');
      renderImportPreviewList();
      showLinkStatus(`已自动识别为「${detectedSubj} · ${detectedChap}」（共 ${totalParsed} 题），请在下方确认导入。`, false);
    }
  }

  async function handleOneClickLinkImport() {
    const urlInput = document.getElementById('link-import-url');
    const url = urlInput.value.trim();
    if (!url) {
      showToast('请先粘贴 Gemini 分享链接', 'error');
      return;
    }
    if (!Storage.isServerMode()) {
      showLinkStatus('当前是云端静态页面（如 iPad / 手机浏览器），受浏览器跨域安全限制无法直接抓外链。请直接用上方「方式 B：读取剪贴板一键导入」（在 Gemini 点复制即可 1 秒导入），或在电脑端使用链接导入！', true);
      return;
    }

    const btn = document.getElementById('btn-fetch-link');
    btn.disabled = true;
    btn.textContent = '正在读取链接...';
    document.getElementById('import-success-banner').classList.add('hidden');
    showLinkStatus('正在读取 Gemini 分享页面并自动识别科目、章节与题目（约 5~15 秒）...', false);

    try {
      const fetched = await Importer.fetchGeminiShareLink(url);
      importParsedTextFlow(fetched.text || '', fetched.title || '', '链接内容');
      if (parsedPreviewItems.length === 0 && document.getElementById('import-success-banner').classList.contains('hidden') === false) {
        urlInput.value = '';
      }
    } catch (err) {
      showLinkStatus(err.message || '读取链接失败', true);
      showToast(err.message || '读取链接失败', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔗 一键从链接导入';
    }
  }

  function fillImportSample() {
    const subj = document.getElementById('link-subject').value || '操作系统';
    const chap = document.getElementById('link-chapter').value || '王道 3.2 虚拟内存管理';
    document.getElementById('batch-import-input').value = `\`\`\`json
[
  {
    "subject": "${subj}",
    "chapter": "${chap}",
    "tag": "缺页中断处理",
    "stem": "在请求分页存储管理系统中，若访问的页面不在内存中而产生缺页中断，则操作系统在将其从外存调入内存后，接下来应（　　）。",
    "options": {
      "A": "继续执行下一条指令",
      "B": "重新执行产生缺页中断的那条指令",
      "C": "终止当前进程",
      "D": "直接修改程序计数器 PC 加 1"
    },
    "answer": "B",
    "explanation": "缺页中断属于故障（Fault）类内中断，页面调入内存并修改页表后，必须<strong>重新执行产生缺页的那条指令</strong>。"
  }
]
\`\`\``;
    parseAndPreviewImport();
  }

  function handleImportFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      document.getElementById('batch-import-input').value = String(e.target.result || '');
      parseAndPreviewImport();
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  }

  function parseAndPreviewImport() {
    const rawText = document.getElementById('batch-import-input').value.trim();
    document.getElementById('import-success-banner').classList.add('hidden');
    if (!rawText) {
      showToast('请先粘贴题目文本或上传文件', 'error');
      return;
    }

    const manualSubject = document.getElementById('link-subject').value.trim();
    const manualChapter = document.getElementById('link-chapter').value.trim();
    const autoDetect = document.getElementById('link-auto-detect').checked;

    const res = Importer.parseGeminiInput(rawText, {
      subject: manualSubject,
      chapter: manualChapter,
      autoDetect: autoDetect || (!manualSubject && !manualChapter),
      forceDefaultChapter: !autoDetect && Boolean(manualSubject || manualChapter),
      existingQuestions: getAllQuestions()
    });

    parsedPreviewItems = res.items;
    parsedPreviewMode = res.mode;
    const panel = document.getElementById('import-preview-panel');
    if (parsedPreviewItems.length === 0) {
      panel.classList.add('hidden');
      showToast('未识别出有效的选择题，请确认包含题干、A-D选项与答案', 'error');
      return;
    }
    panel.classList.remove('hidden');
    renderImportPreviewList();
  }

  function renderImportPreviewList() {
    const total = parsedPreviewItems.length;
    const validCount = parsedPreviewItems.filter((i) => i.isValid).length;
    const dupCount = parsedPreviewItems.filter((i) => i.isDuplicate).length;
    const selectedCount = parsedPreviewItems.filter((i) => i.selected).length;

    const modeLabel = parsedPreviewMode === 'json' ? 'JSON 智能解析' : 'Markdown / 纯文本智能解析';
    document.getElementById('import-preview-summary').innerHTML =
      `识别模式：<strong style="color:var(--indigo);">${modeLabel}</strong> · 共 ${total} 题 · 有效 ${validCount} 题 · 重复 ${dupCount} 题 · 已选 <strong>${selectedCount}</strong> 题`;

    const confirmBtn = document.getElementById('btn-confirm-import');
    confirmBtn.textContent = `✅ 确认导入 (${selectedCount} 题)`;
    confirmBtn.disabled = selectedCount === 0;

    document.getElementById('import-preview-list').innerHTML = parsedPreviewItems.map((item, idx) => {
      const cls = ['preview-item'];
      if (item.selected) cls.push('selected');
      if (!item.isValid) cls.push('has-error');
      else if (item.isDuplicate) cls.push('is-dup');

      return `
        <div class="${cls.join(' ')}">
          <div class="flex-between" style="margin-bottom:0.4rem;">
            <label class="flex-row" style="cursor:pointer;">
              <input type="checkbox" ${item.selected ? 'checked' : ''} ${!item.isValid ? 'disabled' : ''} onchange="togglePreviewItem(${idx})">
              <strong style="font-size:0.85rem;">第 ${idx + 1} 题</strong>
              <span class="badge badge-violet">${escapeHtml(item.subject)} · ${escapeHtml(item.chapter)}</span>
              <span class="badge badge-slate">${escapeHtml(item.tag)}</span>
            </label>
            <div class="flex-row">
              ${!item.isValid ? `<span class="badge badge-rose">⚠️ ${escapeHtml(item.errors.join('、'))}</span>` : ''}
              ${item.isDuplicate ? `<span class="badge badge-amber">已存在相似题（默认跳过）</span>` : ''}
              <span class="badge badge-emerald">答案：${escapeHtml(item.answer)}</span>
            </div>
          </div>
          <div style="font-size:0.88rem; color:var(--text-main); margin-bottom:0.35rem;">${renderRichHtml(item.stem)}</div>
          <div class="grid-2" style="gap:0.3rem; font-size:0.78rem; color:var(--text-body);">
            <div><strong>A.</strong> ${renderRichHtml(item.options.A)}</div>
            <div><strong>B.</strong> ${renderRichHtml(item.options.B)}</div>
            <div><strong>C.</strong> ${renderRichHtml(item.options.C)}</div>
            <div><strong>D.</strong> ${renderRichHtml(item.options.D)}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function togglePreviewItem(idx) {
    if (!parsedPreviewItems[idx] || !parsedPreviewItems[idx].isValid) return;
    parsedPreviewItems[idx].selected = !parsedPreviewItems[idx].selected;
    renderImportPreviewList();
  }

  function toggleAllPreviewSelection(checked) {
    parsedPreviewItems.forEach((item) => {
      if (item.isValid) item.selected = checked;
    });
    renderImportPreviewList();
  }

  function confirmBatchImport() {
    const toImport = parsedPreviewItems.filter((i) => i.selected && i.isValid);
    if (toImport.length === 0) return;

    const baseTs = Date.now();
    const addedIds = [];
    let lastSubject = toImport[0].subject;
    let lastChapter = toImport[0].chapter;

    toImport.forEach((item, idx) => {
      const qid = `q_${baseTs}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      appState.customQuestions.push({
        id: qid,
        builtin: false,
        subject: item.subject,
        chapter: item.chapter,
        tag: item.tag,
        stem: item.stem,
        options: { ...item.options },
        answer: item.answer,
        explanation: item.explanation,
        createdAt: baseTs + idx
      });
      appState.traces[qid] = Storage.createEmptyTrace();
      addedIds.push(qid);
      lastSubject = item.subject;
      lastChapter = item.chapter;
    });

    appState.currentQuestionId = addedIds[0];
    persist({ immediate: true });

    document.getElementById('import-preview-panel').classList.add('hidden');
    document.getElementById('batch-import-input').value = '';
    parsedPreviewItems = [];

    const banner = document.getElementById('import-success-banner');
    banner.classList.remove('hidden');
    document.getElementById('import-success-title').textContent = `🎉 成功导入 ${addedIds.length} 道新题到「${lastSubject} · ${lastChapter}」`;
    document.getElementById('import-success-desc').textContent = '已自动保存到本地 D 盘，原有做题痕迹完整保留。';
    document.getElementById('btn-go-imported-chapter').onclick = () => {
      appState.currentQuestionId = addedIds[0];
      startPracticeWithFilter({ subject: lastSubject, chapter: lastChapter, status: 'all', folderId: '' });
    };

    showToast(`成功导入 ${addedIds.length} 道新题`, 'success');
  }

  function handleAddQuestionSubmit(event) {
    event.preventDefault();
    const subject = document.getElementById('add-subject').value.trim() || '操作系统';
    const chapter = document.getElementById('add-chapter').value.trim() || '未分章节';
    const tag = document.getElementById('add-tag').value.trim() || '自录习题';
    const stem = document.getElementById('add-stem').value.trim();
    const optA = document.getElementById('add-opt-a').value.trim();
    const optB = document.getElementById('add-opt-b').value.trim();
    const optC = document.getElementById('add-opt-c').value.trim();
    const optD = document.getElementById('add-opt-d').value.trim();
    const answer = document.getElementById('add-answer').value;
    const folderId = document.getElementById('add-folder').value;
    const explanation = document.getElementById('add-explanation').value.trim();

    const qid = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    appState.customQuestions.push({
      id: qid,
      builtin: false,
      subject,
      chapter,
      tag,
      stem,
      options: { A: optA, B: optB, C: optC, D: optD },
      answer,
      explanation,
      createdAt: Date.now()
    });
    appState.traces[qid] = { currentAnswer: null, attempts: [], note: '', folders: folderId ? [folderId] : [] };
    appState.currentQuestionId = qid;
    persist({ immediate: true });

    event.target.reset();
    document.getElementById('add-subject').value = subject;
    document.getElementById('add-chapter').value = chapter;
    showToast(`已保存到「${subject} · ${chapter}」`, 'success');
  }

  // --- Analytics, Knowledge Chart & Traces View ---
  function onTraceSubjectChange() {
    traceFilter.subject = document.getElementById('trace-subject-select').value;
    traceFilter.chapter = 'all';
    renderAnalyticsView();
  }

  function setTraceReportFilter(status) {
    traceFilter.status = status;
    renderAnalyticsView();
  }

  function renderSvgAnalyticsCharts(all, stats, kpRows) {
    // 1. Left Box: Donut Mastery Gauge + 408 Four-Subject Digital Bars
    const overviewEl = document.getElementById('svg-overview-box');
    const total = stats.total || 1;
    const accNum = stats.done > 0 ? Math.round((stats.correct / stats.done) * 100) : 0;
    const accDisplay = stats.done > 0 ? `${accNum}%` : '--';

    const r = 42;
    const circ = 2 * Math.PI * r;
    const okLen = (stats.correct / total) * circ;
    const errLen = (stats.wrong / total) * circ;
    const noneLen = Math.max(0, circ - okLen - errLen);

    const subjectBars = getAllSubjects().map((subj) => {
      const qs = all.filter((q) => q.subject === subj);
      const done = qs.filter((q) => getQuestionLatestStatus(q) !== 'unanswered').length;
      const ok = qs.filter((q) => getQuestionLatestStatus(q) === 'correct').length;
      const err = qs.filter((q) => getQuestionLatestStatus(q) === 'wrong').length;
      const pct = done > 0 ? Math.round((ok / done) * 100) : 0;
      const color = done === 0 ? '#cbd5e1' : pct >= 85 ? '#059669' : pct >= 60 ? '#d97706' : '#e11d48';
      const label = done > 0 ? `${pct}% (对${ok}/错${err}/共${qs.length})` : `未做 (${qs.length}题)`;
      return { subj, pct, color, label, done };
    });

    overviewEl.innerHTML = `
      <div style="font-size:0.85rem; font-weight:700; color:var(--text-main); margin-bottom:0.65rem;">综合掌握率与 408 科目对比</div>
      <div style="display:flex; align-items:center; gap:1rem; margin-bottom:0.9rem;">
        <svg width="110" height="110" viewBox="0 0 110 110" style="flex-shrink:0;">
          <circle cx="55" cy="55" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="12" />
          ${okLen > 0 ? `<circle cx="55" cy="55" r="${r}" fill="none" stroke="#10b981" stroke-width="12" stroke-dasharray="${okLen.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="0" transform="rotate(-90 55 55)" />` : ''}
          ${errLen > 0 ? `<circle cx="55" cy="55" r="${r}" fill="none" stroke="#f43f5e" stroke-width="12" stroke-dasharray="${errLen.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-okLen).toFixed(1)}" transform="rotate(-90 55 55)" />` : ''}
          <text x="55" y="53" text-anchor="middle" font-size="18" font-weight="700" fill="#0f172a">${accDisplay}</text>
          <text x="55" y="70" text-anchor="middle" font-size="10" fill="#64748b">已做掌握率</text>
        </svg>
        <div style="font-size:0.8rem; display:flex; flex-direction:column; gap:0.32rem;">
          <div><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#10b981;margin-right:6px;"></span>答对：<strong>${stats.correct}</strong> 题</div>
          <div><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#f43f5e;margin-right:6px;"></span>答错：<strong>${stats.wrong}</strong> 题</div>
          <div><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#cbd5e1;margin-right:6px;"></span>未做：<strong>${stats.total - stats.done}</strong> 题</div>
        </div>
      </div>
      <div style="display:flex; flex-direction:column; gap:0.45rem;">
        ${subjectBars.map((b) => `
          <div>
            <div class="flex-between" style="font-size:0.75rem; margin-bottom:0.15rem;">
              <strong style="color:var(--text-body);">${escapeHtml(b.subj)}</strong>
              <span style="color:${b.done > 0 ? b.color : 'var(--text-muted)'}; font-weight:600;">${b.label}</span>
            </div>
            <div style="width:100%; height:8px; border-radius:9999px; background:#f1f5f9; overflow:hidden;">
              <div style="width:${b.done > 0 ? Math.max(4, b.pct) : 0}%; height:100%; background:${b.color}; border-radius:9999px;"></div>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    // 2. Right Box: Digital Knowledge-Point Mastery Horizontal Bar Chart (SVG)
    const kpBoxEl = document.getElementById('svg-knowledge-box');
    const topRows = kpRows.slice(0, 8);
    const rowH = 34;
    const svgH = Math.max(120, topRows.length * rowH + 34);
    const labelW = 148;
    const barMaxW = 190;
    const chartStartX = labelW + 8;

    const barsSvg = topRows.map((rItem, idx) => {
      const y = 24 + idx * rowH;
      const pct = rItem.accuracy !== null ? rItem.accuracy : 0;
      const barW = rItem.done > 0 ? Math.max(6, Math.round((pct / 100) * barMaxW)) : 0;
      const fill = rItem.done === 0 ? '#cbd5e1' : pct >= 85 ? '#10b981' : pct >= 60 ? '#f59e0b' : '#f43f5e';
      const shortName = rItem.topic.length > 11 ? rItem.topic.slice(0, 11) + '…' : rItem.topic;
      const numLabel = rItem.done > 0 ? `${pct}% (对${rItem.correct} 错${rItem.wrong})` : `未做 (${rItem.total}题)`;
      return `
        <g>
          <text x="0" y="${y + 13}" font-size="11.5" font-weight="600" fill="#334155">${escapeHtml(shortName)}</text>
          <rect x="${chartStartX}" y="${y + 2}" width="${barMaxW}" height="14" rx="4" fill="#f1f5f9" />
          ${barW > 0 ? `<rect x="${chartStartX}" y="${y + 2}" width="${barW}" height="14" rx="4" fill="${fill}" />` : ''}
          <text x="${chartStartX + barMaxW + 8}" y="${y + 13}" font-size="11" font-weight="600" fill="${rItem.done > 0 ? fill : '#64748b'}">${numLabel}</text>
        </g>
      `;
    }).join('');

    const x60 = chartStartX + Math.round(0.6 * barMaxW);
    const x85 = chartStartX + Math.round(0.85 * barMaxW);

    kpBoxEl.innerHTML = `
      <div class="flex-between" style="margin-bottom:0.5rem;">
        <span style="font-size:0.85rem; font-weight:700; color:var(--text-main);">考点掌握率数字化柱状图（按薄弱优先）</span>
        <span style="font-size:0.72rem; color:var(--text-muted);">虚线：60% 达标 / 85% 稳分</span>
      </div>
      <div style="overflow-x:auto;">
        <svg viewBox="0 0 470 ${svgH}" width="100%" style="min-width:390px; display:block;">
          <line x1="${x60}" y1="16" x2="${x60}" y2="${svgH - 8}" stroke="#f59e0b" stroke-width="1" stroke-dasharray="3 3" />
          <line x1="${x85}" y1="16" x2="${x85}" y2="${svgH - 8}" stroke="#10b981" stroke-width="1" stroke-dasharray="3 3" />
          <text x="${x60}" y="11" text-anchor="middle" font-size="9.5" fill="#d97706">60%</text>
          <text x="${x85}" y="11" text-anchor="middle" font-size="9.5" fill="#059669">85%</text>
          ${barsSvg}
        </svg>
      </div>
    `;
  }

  function renderAnalyticsView() {
    const all = getAllQuestions();
    const stats = computeStats(all);
    const kpRows = buildKnowledgeStats(all);
    const weakCount = kpRows.filter((r) => r.wrong > 0).length;

    document.getElementById('ana-done').textContent = `${stats.done} / ${stats.total}`;
    document.getElementById('ana-attempts').textContent = `累计作答 ${stats.attempts} 次`;
    document.getElementById('ana-accuracy').textContent = stats.accuracy;
    document.getElementById('ana-correct').textContent = `当前答对 ${stats.correct} 题`;
    document.getElementById('ana-wrong').textContent = stats.wrong;
    document.getElementById('ana-weak-count').textContent = `${weakCount} 个考点`;

    const ctaDesc = document.getElementById('weak-cta-desc');
    if (ctaDesc) {
      ctaDesc.textContent = stats.wrong > 0
        ? `当前检测到 ${stats.wrong} 道错题、${weakCount} 个薄弱考点，点击即可一键生成针对性巩固出题指令`
        : '暂未产生错题，也可一键生成 408 高频考点的综合巩固出题指令';
    }

    renderSvgAnalyticsCharts(all, stats, kpRows);

    // Render detailed diagnostic cards below SVG charts
    const chartEl = document.getElementById('knowledge-chart-list');
    chartEl.innerHTML = kpRows.map((r) => {
      const okPct = r.total > 0 ? Math.round((r.correct / r.total) * 100) : 0;
      const errPct = r.total > 0 ? Math.round((r.wrong / r.total) * 100) : 0;
      const nonePct = Math.max(0, 100 - okPct - errPct);
      const accText = r.accuracy !== null ? `正确率 ${r.accuracy}%` : '暂未作答';

      return `
        <div class="chart-row">
          <div class="flex-between">
            <div class="flex-row">
              <span class="badge badge-violet">${escapeHtml(r.subject)}</span>
              <strong style="font-size:0.9rem; color:var(--text-main);">${escapeHtml(r.topic)}</strong>
              <span class="badge ${r.priority.badgeClass}">${r.priority.label}</span>
            </div>
            <div class="flex-row" style="font-size:0.78rem;">
              <span style="color:var(--emerald); font-weight:600;">对 ${r.correct}</span>
              <span style="color:var(--rose); font-weight:600;">错 ${r.wrong}</span>
              <span style="color:var(--text-muted);">未做 ${r.unanswered}</span>
              <strong style="color:var(--text-main);">${accText}</strong>
              ${r.wrong > 0 ? `<button type="button" onclick="practiceWeakQuestion('${escapeHtml(r.wrongQuestions[0].id)}')" class="btn btn-sm btn-soft-rose">刷错题 →</button>` : ''}
            </div>
          </div>

          <div class="stacked-bar" title="答对 ${r.correct} / 答错 ${r.wrong} / 未做 ${r.unanswered}">
            <div class="bar-seg-ok" style="width:${okPct}%;"></div>
            <div class="bar-seg-err" style="width:${errPct}%;"></div>
            <div class="bar-seg-none" style="width:${nonePct}%;"></div>
          </div>

          <div class="flex-between" style="font-size:0.75rem; color:var(--text-muted);">
            <div>
              <strong>408大纲：</strong>${escapeHtml(r.syllabusLevel)} ｜
              <strong>历年真题：</strong>${escapeHtml(r.examFreqLabel)} (${Knowledge.renderStars(r.examStars)}) ｜
              <strong>王道分布：</strong>${escapeHtml(r.wangdaoFreq)}
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Traces list
    const subjSel = document.getElementById('trace-subject-select');
    const chapSel = document.getElementById('trace-chapter-select');
    const subjects = getAllSubjects();
    subjSel.innerHTML = `<option value="all">全部科目</option>` +
      subjects.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    subjSel.value = subjects.includes(traceFilter.subject) ? traceFilter.subject : 'all';

    const chapters = getChaptersForSubject(subjSel.value);
    chapSel.innerHTML = `<option value="all">全部章节</option>` +
      chapters.map((c) => `<option value="${escapeHtml(c.value)}">${escapeHtml(c.label)} (${c.done}/${c.total})</option>`).join('');
    traceFilter.chapter = chapSel.value = chapters.some((c) => c.value === traceFilter.chapter) ? traceFilter.chapter : 'all';

    ['all', 'done', 'wrong'].forEach((st) => {
      const btn = document.getElementById('trace-filter-' + st);
      if (btn) btn.classList.toggle('active', traceFilter.status === st);
    });

    const filtered = all.filter((q) => {
      if (traceFilter.subject !== 'all' && q.subject !== traceFilter.subject) return false;
      if (traceFilter.chapter !== 'all') {
        if (traceFilter.chapter.includes('|||')) {
          const [s, c] = traceFilter.chapter.split('|||');
          if (q.subject !== s || (q.chapter || '未分章节') !== c) return false;
        } else if ((q.chapter || '未分章节') !== traceFilter.chapter) {
          return false;
        }
      }
      const st = getQuestionLatestStatus(q);
      if (traceFilter.status === 'done' && st === 'unanswered') return false;
      if (traceFilter.status === 'wrong' && st === 'correct') return false;
      return true;
    });

    const reviewEl = document.getElementById('review-list');
    if (filtered.length === 0) {
      reviewEl.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:1rem;">当前筛选下暂无做题记录。</div>`;
      return;
    }

    reviewEl.innerHTML = filtered.map((q, idx) => {
      const tr = getTrace(q.id);
      const st = getQuestionLatestStatus(q);
      const kp = Knowledge.matchKnowledgeProfile(q);
      const stBadge = st === 'correct'
        ? '<span class="badge badge-emerald">✓ 最新答对</span>'
        : st === 'wrong'
        ? '<span class="badge badge-rose">✗ 最新答错</span>'
        : '<span class="badge badge-slate">未作答</span>';

      const attemptsHtml = tr.attempts && tr.attempts.length > 0
        ? `<div class="flex-row" style="margin-bottom:0.5rem;">
            ${tr.attempts.map((a, i) => `<span class="${a.correct ? 'trace-pill-ok' : 'trace-pill-err'}">第${i + 1}次：选 ${a.choice} ${a.correct ? '✓' : '✗'} (${formatTime(a.time)})</span>`).join('')}
           </div>`
        : '';

      return `
        <div style="border:1px solid var(--border-light); border-radius:0.8rem; padding:1rem; background:var(--bg-page);">
          <div class="flex-between" style="margin-bottom:0.45rem;">
            <div class="flex-row">
              <strong style="color:#4338ca; font-size:0.85rem;">#${idx + 1}</strong>
              <span class="badge badge-violet">${escapeHtml(q.subject)} · ${escapeHtml(q.chapter)}</span>
              <span class="badge badge-indigo">${escapeHtml(kp.topic)}</span>
            </div>
            <div class="flex-row">
              ${stBadge}
              ${st !== 'unanswered' ? `<button type="button" onclick="resetCurrentQuestionTrace('${escapeHtml(q.id)}')" style="font-size:0.75rem; font-weight:600; color:var(--rose);" title="清除误选记录恢复未作答">↺ 重置</button>` : ''}
              <button type="button" onclick="openQuestionInPractice('${escapeHtml(q.id)}')" style="font-size:0.78rem; font-weight:600; color:var(--indigo);">去此题 →</button>
            </div>
          </div>
          <div class="q-stem" style="margin-bottom:0.5rem;">${renderRichHtml(q.stem)}</div>
          ${attemptsHtml}
          <div style="font-size:0.8rem; color:var(--text-body);">
            <strong style="color:#4338ca;">答案 ${q.answer}：</strong>${renderRichHtml(q.explanation)}
          </div>
        </div>
      `;
    }).join('');
  }

  function practiceWeakQuestion(qid) {
    openQuestionInPractice(qid);
  }

  function handleResetWrongTracesClick() {
    const btn = document.getElementById('btn-reset-wrong-traces');
    const all = getAllQuestions();
    const wrongQs = all.filter((q) => getQuestionLatestStatus(q) === 'wrong');
    if (wrongQs.length === 0) {
      showToast('当前没有需要重置的错题');
      return;
    }

    const now = Date.now();
    if (now > resetWrongConfirmUntil) {
      resetWrongConfirmUntil = now + 4500;
      btn.textContent = `确认重置 ${wrongQs.length} 道错题？`;
      setTimeout(() => {
        if (Date.now() > resetWrongConfirmUntil) {
          btn.textContent = '↺ 重置错题';
        }
      }, 4600);
      return;
    }

    resetWrongConfirmUntil = 0;
    btn.textContent = '↺ 重置错题';
    const resetTs = Date.now();
    wrongQs.forEach((q) => {
      const tr = getTrace(q.id);
      tr.currentAnswer = null;
      tr.attempts = [];
      tr.resetAt = resetTs;
    });
    persist({ immediate: true });
    renderAnalyticsView();
    showToast(`已将 ${wrongQs.length} 道错题重置为未作答（已答对题目保留）`, 'success');
  }

  function handleClearAllTracesClick() {
    const btn = document.getElementById('btn-clear-all-traces');
    const now = Date.now();
    if (now > clearTraceConfirmUntil) {
      clearTraceConfirmUntil = now + 4500;
      btn.textContent = '再点一次确认清空';
      btn.className = 'btn btn-sm btn-soft-rose';
      setTimeout(() => {
        if (Date.now() > clearTraceConfirmUntil) {
          btn.textContent = '清空痕迹';
          btn.className = 'btn btn-sm btn-danger-outline';
        }
      }, 4600);
      return;
    }
    clearTraceConfirmUntil = 0;
    btn.textContent = '清空痕迹';
    btn.className = 'btn btn-sm btn-danger-outline';
    const resetTs = Date.now();
    for (const tr of Object.values(appState.traces)) {
      tr.currentAnswer = null;
      tr.attempts = [];
      tr.resetAt = resetTs;
    }
    persist({ immediate: true });
    renderAnalyticsView();
    showToast('已清空所有作答痕迹（题库与笔记均保留）');
  }

  // --- Library View (Chapters + Collections) ---
  function renderLibraryView() {
    renderChaptersManager();
    renderCollectionsView();
  }

  function renderChaptersManager() {
    const container = document.getElementById('chapters-manager-list');
    const all = getAllQuestions();
    const chapters = getChaptersForSubject('all');
    if (chapters.length === 0) {
      container.innerHTML = `<div style="color:var(--text-muted); font-size:0.85rem;">题库暂无题目。</div>`;
      return;
    }

    container.innerHTML = chapters.map((ch) => {
      const qs = all.filter((q) => q.subject === ch.subject && (q.chapter || '未分章节') === ch.chapter);
      const customCount = qs.filter((q) => !q.builtin).length;
      const key = `${ch.subject}|||${ch.chapter}`;
      return `
        <div class="flex-between" style="border:1px solid var(--border-light); border-radius:0.75rem; padding:0.85rem 1rem; background:var(--bg-page);">
          <div>
            <div class="flex-row">
              <span class="badge badge-violet">${escapeHtml(ch.subject)}</span>
              <strong style="font-size:0.92rem; color:var(--text-main);">${escapeHtml(ch.chapter)}</strong>
            </div>
            <div style="font-size:0.76rem; color:var(--text-muted); margin-top:0.2rem;">
              共 ${ch.total} 题 · 已做 ${ch.done} 题 · 当前答对 ${ch.correct} 题
            </div>
          </div>
          <div class="flex-row">
            <button type="button" onclick="startPracticeWithFilter({ subject: '${escapeHtml(ch.subject)}', chapter: '${escapeHtml(ch.chapter)}', status: 'all', folderId: '' })" class="btn btn-sm btn-primary">刷本章 →</button>
            <button type="button" onclick="exportChapterJson('${escapeHtml(ch.subject)}', '${escapeHtml(ch.chapter)}')" class="btn btn-sm btn-outline">导出</button>
            <button type="button" onclick="renameChapter('${escapeHtml(ch.subject)}', '${escapeHtml(ch.chapter)}')" class="btn btn-sm btn-outline">重命名</button>
            ${customCount > 0 ? `<button type="button" onclick="deleteChapterCustomQuestions('${escapeHtml(key)}', '${escapeHtml(ch.subject)}', '${escapeHtml(ch.chapter)}')" class="btn btn-sm btn-danger-outline">删除导入(${customCount})</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function exportChapterJson(subject, chapter) {
    const qs = getAllQuestions().filter((q) => q.subject === subject && (q.chapter || '未分章节') === chapter);
    const blob = new Blob([JSON.stringify(qs, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `408-${subject}-${chapter}.json`.replace(/[\\/:*?"<>|]/g, '_');
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(`已导出「${chapter}」`, 'success');
  }

  function renameChapter(subject, oldChapter) {
    const newName = global.prompt(`将「${subject} · ${oldChapter}」重命名为：`, oldChapter);
    if (!newName || !newName.trim() || newName.trim() === oldChapter) return;
    const trimmed = newName.trim();
    let changed = 0;
    appState.customQuestions.forEach((q) => {
      if (q.subject === subject && (q.chapter || '未分章节') === oldChapter) {
        q.chapter = trimmed;
        changed += 1;
      }
    });
    if (changed === 0) {
      showToast('内置示范题章节不可重命名');
      return;
    }
    persist({ immediate: true });
    renderLibraryView();
    showToast(`已重命名为「${trimmed}」`, 'success');
  }

  function deleteChapterCustomQuestions(key, subject, chapter) {
    const now = Date.now();
    if (clearChapterConfirmKey !== key || now > clearChapterConfirmUntil) {
      clearChapterConfirmKey = key;
      clearChapterConfirmUntil = now + 4500;
      showToast(`再点一次确认删除「${chapter}」导入的题目`, 'error');
      return;
    }
    clearChapterConfirmKey = '';
    const removedIds = new Set();
    appState.customQuestions = appState.customQuestions.filter((q) => {
      const match = q.subject === subject && (q.chapter || '未分章节') === chapter;
      if (match) removedIds.add(q.id);
      return !match;
    });
    appState.deletedCustomIds = appState.deletedCustomIds || [];
    for (const id of removedIds) {
      delete appState.traces[id];
      if (!appState.deletedCustomIds.includes(id)) appState.deletedCustomIds.push(id);
    }
    persist({ immediate: true });
    renderLibraryView();
    showToast(`已删除 ${removedIds.size} 道题目`);
  }

  function getFolderDotColor(color) {
    return ({ amber: '#f59e0b', rose: '#f43f5e', indigo: '#6366f1', emerald: '#10b981', violet: '#8b5cf6' })[color] || '#6366f1';
  }

  function renderCollectionsView() {
    const all = getAllQuestions();
    const grid = document.getElementById('collections-grid');
    if (!appState.folders.some((f) => f.id === selectedFolderDetailId)) {
      selectedFolderDetailId = appState.folders[0] ? appState.folders[0].id : '';
    }

    grid.innerHTML = appState.folders.map((f) => {
      const count = all.filter((q) => (getTrace(q.id).folders || []).includes(f.id)).length;
      const isSel = f.id === selectedFolderDetailId;
      return `
        <div onclick="selectFolderDetail('${escapeHtml(f.id)}')" class="folder-card ${isSel ? 'selected' : ''}">
          <div class="flex-between" style="margin-bottom:0.45rem;">
            <div class="flex-row">
              <span style="width:10px; height:10px; border-radius:9999px; background:${getFolderDotColor(f.color)};"></span>
              <strong style="font-size:0.95rem; color:var(--text-main);">${escapeHtml(f.name)}</strong>
            </div>
            ${f.builtin ? '<span style="font-size:0.72rem; color:var(--text-faint);">内置</span>' : `<button type="button" onclick="event.stopPropagation(); deleteCustomFolder('${escapeHtml(f.id)}')" style="font-size:0.72rem; color:var(--rose);">删除</button>`}
          </div>
          <div class="flex-between">
            <span style="font-size:1.25rem; font-weight:700; color:var(--text-main);">${count} <span style="font-size:0.74rem; font-weight:400; color:var(--text-muted);">题</span></span>
            <button type="button" onclick="event.stopPropagation(); startPracticeWithFilter({ subject: 'all', chapter: 'all', status: 'all', folderId: '${escapeHtml(f.id)}' })" class="btn btn-sm btn-soft-indigo">去刷题 →</button>
          </div>
        </div>
      `;
    }).join('');

    const panel = document.getElementById('collection-detail-panel');
    const folder = appState.folders.find((f) => f.id === selectedFolderDetailId);
    if (!folder) { panel.innerHTML = ''; return; }
    const items = all.filter((q) => (getTrace(q.id).folders || []).includes(folder.id));
    panel.innerHTML = items.length === 0
      ? `<p style="margin:0; font-size:0.84rem; color:var(--text-muted);">「${escapeHtml(folder.name)}」暂无题目。</p>`
      : `<div class="section-stack" style="gap:0.55rem;">
          ${items.map((q) => `
            <div class="flex-between" style="padding:0.65rem 0.85rem; border-radius:0.7rem; background:var(--bg-page); border:1px solid var(--border-light); font-size:0.84rem;">
              <div style="flex:1; min-width:200px;">
                <span class="badge badge-violet">${escapeHtml(q.subject)} · ${escapeHtml(q.chapter)}</span>
                <span style="margin-left:0.35rem;">${renderRichHtml(q.stem)}</span>
              </div>
              <div class="flex-row">
                <button type="button" onclick="toggleQuestionFolder('${escapeHtml(q.id)}', '${escapeHtml(folder.id)}'); renderCollectionsView();" class="btn btn-sm btn-outline">移出</button>
                <button type="button" onclick="openQuestionInPractice('${escapeHtml(q.id)}')" class="btn btn-sm btn-soft-indigo">去做题 →</button>
              </div>
            </div>
          `).join('')}
        </div>`;
  }

  function selectFolderDetail(folderId) {
    selectedFolderDetailId = folderId;
    renderCollectionsView();
  }

  function createCustomFolder() {
    const input = document.getElementById('new-folder-name');
    const colorSel = document.getElementById('new-folder-color');
    const name = input.value.trim();
    if (!name) return showToast('请输入收藏夹名称', 'error');
    if (appState.folders.some((f) => f.name === name)) return showToast('已存在同名收藏夹', 'error');
    const newId = 'f_custom_' + Date.now();
    appState.folders.push({ id: newId, name, color: colorSel.value || 'indigo', builtin: false });
    selectedFolderDetailId = newId;
    input.value = '';
    persist({ immediate: true });
    renderLibraryView();
    showToast(`已创建收藏夹「${name}」`, 'success');
  }

  function deleteCustomFolder(folderId) {
    const f = appState.folders.find((item) => item.id === folderId);
    if (!f || f.builtin) return;
    appState.folders = appState.folders.filter((item) => item.id !== folderId);
    appState.deletedFolderIds = appState.deletedFolderIds || [];
    if (!appState.deletedFolderIds.includes(folderId)) appState.deletedFolderIds.push(folderId);
    for (const tr of Object.values(appState.traces)) {
      if (Array.isArray(tr.folders)) tr.folders = tr.folders.filter((id) => id !== folderId);
    }
    persist({ immediate: true });
    renderLibraryView();
    showToast(`已删除「${f.name}」`);
  }

  // --- Edit & Backup Modals ---
  function openEditModalForCurrent() {
    const q = getQuestionById(appState.currentQuestionId);
    if (!q) return;
    document.getElementById('edit-q-id').value = q.id;
    document.getElementById('edit-subject').value = q.subject;
    document.getElementById('edit-chapter').value = q.chapter || '';
    document.getElementById('edit-tag').value = q.tag || '';
    document.getElementById('edit-stem').value = q.stem;
    document.getElementById('edit-opt-a').value = q.options.A || '';
    document.getElementById('edit-opt-b').value = q.options.B || '';
    document.getElementById('edit-opt-c').value = q.options.C || '';
    document.getElementById('edit-opt-d').value = q.options.D || '';
    document.getElementById('edit-answer').value = q.answer;
    document.getElementById('edit-explanation').value = q.explanation;
    document.getElementById('btn-delete-in-edit').classList.remove('hidden');
    document.getElementById('edit-modal').classList.remove('hidden');
  }

  function closeEditModal() { document.getElementById('edit-modal').classList.add('hidden'); }
  function handleEditBackdropClick(event) { if (event.target && event.target.id === 'edit-modal') closeEditModal(); }

  function saveEditedQuestion(event) {
    event.preventDefault();
    const qid = document.getElementById('edit-q-id').value;
    const cq = appState.customQuestions.find((q) => q.id === qid);
    if (!cq) {
      appState.deletedBuiltinIds = appState.deletedBuiltinIds || [];
      if (!appState.deletedBuiltinIds.includes(qid)) appState.deletedBuiltinIds.push(qid);
      const cloned = {
        id: 'custom_' + Date.now(),
        builtin: false,
        subject: document.getElementById('edit-subject').value.trim(),
        chapter: document.getElementById('edit-chapter').value.trim(),
        tag: document.getElementById('edit-tag').value.trim(),
        stem: document.getElementById('edit-stem').value.trim(),
        options: {
          A: document.getElementById('edit-opt-a').value.trim(),
          B: document.getElementById('edit-opt-b').value.trim(),
          C: document.getElementById('edit-opt-c').value.trim(),
          D: document.getElementById('edit-opt-d').value.trim()
        },
        answer: document.getElementById('edit-answer').value,
        explanation: document.getElementById('edit-explanation').value.trim(),
        createdAt: Date.now()
      };
      appState.customQuestions.push(cloned);
      appState.traces[cloned.id] = appState.traces[qid] || Storage.createEmptyTrace();
      appState.currentQuestionId = cloned.id;
    } else {
      cq.subject = document.getElementById('edit-subject').value.trim();
      cq.chapter = document.getElementById('edit-chapter').value.trim();
      cq.tag = document.getElementById('edit-tag').value.trim();
      cq.stem = document.getElementById('edit-stem').value.trim();
      cq.options = {
        A: document.getElementById('edit-opt-a').value.trim(),
        B: document.getElementById('edit-opt-b').value.trim(),
        C: document.getElementById('edit-opt-c').value.trim(),
        D: document.getElementById('edit-opt-d').value.trim()
      };
      cq.answer = document.getElementById('edit-answer').value;
      cq.explanation = document.getElementById('edit-explanation').value.trim();
    }
    persist({ immediate: true });
    closeEditModal();
    renderPracticeView();
    showToast('已更新题目内容', 'success');
  }

  function deleteQuestionFromEditModal() {
    const qid = document.getElementById('edit-q-id').value;
    const idx = appState.customQuestions.findIndex((q) => q.id === qid);
    if (idx !== -1) {
      appState.customQuestions.splice(idx, 1);
      appState.deletedCustomIds = appState.deletedCustomIds || [];
      if (!appState.deletedCustomIds.includes(qid)) appState.deletedCustomIds.push(qid);
    } else {
      appState.deletedBuiltinIds = appState.deletedBuiltinIds || [];
      if (!appState.deletedBuiltinIds.includes(qid)) appState.deletedBuiltinIds.push(qid);
    }
    delete appState.traces[qid];

    const remaining = getAllQuestions();
    if (appState.currentQuestionId === qid) {
      appState.currentQuestionId = remaining[0] ? remaining[0].id : null;
    }

    persist({ immediate: true });
    closeEditModal();
    renderPracticeView();
    showToast('已彻底删除该题目（云同步后也不会再回流）', 'success');
  }

  function openBackupModal() {
    document.getElementById('backup-modal').classList.remove('hidden');
    document.getElementById('export-code-input').value = Storage.encodeProgressCode(appState);
    const banner = document.getElementById('storage-mode-banner');
    if (Storage.isServerMode()) {
      banner.style.background = '#ecfeff';
      banner.style.border = '1px solid #a5f3fc';
      banner.style.color = '#155e75';
      banner.innerHTML = '<strong>✓ D 盘纯本地自动留痕模式：</strong> 每次作答、笔记和导入的章节都实时写入 <code class="mono">D:\\408-quiz-app\\data\\408-store.json</code>，不占用 C 盘空间，下次打开自动恢复！';
    } else {
      banner.style.background = '#eef2ff';
      banner.style.border = '1px solid #c7d2fe';
      banner.style.color = '#3730a3';
      banner.innerHTML = '<strong>✓ 浏览器自动留痕模式：</strong> 双击 <code class="mono">D:\\408-quiz-app\\启动刷题网站.bat</code> 启动可同时开启 D 盘 JSON 存档与 Gemini 分享链接一键导入。';
    }
  }

  function closeBackupModal() { document.getElementById('backup-modal').classList.add('hidden'); }
  function handleModalBackdropClick(event) { if (event.target && event.target.id === 'backup-modal') closeBackupModal(); }

  function exportJsonFile() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const blob = new Blob([JSON.stringify(appState, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `408-quiz-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已导出 JSON 备份文件', 'success');
  }

  function mergeStates(current, incoming) {
    const merged = Storage.normalizeState(current);
    const inc = Storage.normalizeState(incoming);

    // Union deletion tombstones so deleted questions/folders never resurrect on cloud sync
    merged.deletedBuiltinIds = Array.from(new Set([...(merged.deletedBuiltinIds || []), ...(inc.deletedBuiltinIds || [])]));
    merged.deletedCustomIds = Array.from(new Set([...(merged.deletedCustomIds || []), ...(inc.deletedCustomIds || [])]));
    merged.deletedFolderIds = Array.from(new Set([...(merged.deletedFolderIds || []), ...(inc.deletedFolderIds || [])]));

    const deletedCustomSet = new Set(merged.deletedCustomIds);
    const deletedBuiltinSet = new Set(merged.deletedBuiltinIds);
    const deletedFolderSet = new Set(merged.deletedFolderIds);

    merged.customQuestions = merged.customQuestions.filter((q) => !deletedCustomSet.has(q.id));
    merged.folders = merged.folders.filter((f) => f.builtin || !deletedFolderSet.has(f.id));

    const folderIds = new Set(merged.folders.map((f) => f.id));
    for (const f of inc.folders) {
      if (!deletedFolderSet.has(f.id) && !folderIds.has(f.id)) {
        merged.folders.push(f);
        folderIds.add(f.id);
      }
    }

    const mergedAllQuestions = BUILTIN_QUESTIONS
      .filter((q) => !deletedBuiltinSet.has(q.id))
      .concat(merged.customQuestions);
    const existingIds = new Set(mergedAllQuestions.map((q) => q.id));
    const existingStems = new Set(mergedAllQuestions.map((q) => Importer.normalizeStemForDedup(q.stem)));
    const idRemap = new Map();
    for (const q of inc.customQuestions) {
      if (deletedCustomSet.has(q.id)) continue;
      const stemKey = Importer.normalizeStemForDedup(q.stem);
      if (existingIds.has(q.id)) { idRemap.set(q.id, q.id); continue; }
      if (stemKey && existingStems.has(stemKey)) {
        const matched = mergedAllQuestions.find((eq) => Importer.normalizeStemForDedup(eq.stem) === stemKey);
        if (matched) idRemap.set(q.id, matched.id);
        continue;
      }
      merged.customQuestions.push(q);
      mergedAllQuestions.push(q);
      existingIds.add(q.id);
      if (stemKey) existingStems.add(stemKey);
    }
    for (const [rawQid, incTr] of Object.entries(inc.traces || {})) {
      if (deletedCustomSet.has(rawQid) || deletedBuiltinSet.has(rawQid)) continue;
      const targetId = idRemap.get(rawQid) || rawQid;
      if (deletedCustomSet.has(targetId) || deletedBuiltinSet.has(targetId)) continue;
      if (!merged.traces[targetId]) merged.traces[targetId] = Storage.createEmptyTrace();
      const curTr = merged.traces[targetId];
      const prevCurResetAt = Number(curTr.resetAt) || 0;
      const incResetAt = Number(incTr.resetAt) || 0;
      const effectiveResetAt = Math.max(prevCurResetAt, incResetAt);
      if (effectiveResetAt > 0) curTr.resetAt = effectiveResetAt;

      const combinedRaw = [...(curTr.attempts || []), ...(incTr.attempts || [])]
        .filter((a) => (Number(a.time) || 0) > effectiveResetAt);
      const seenAtt = new Set();
      const deduped = [];
      for (const a of combinedRaw) {
        const key = `${a.time}_${a.choice}`;
        if (!seenAtt.has(key)) {
          deduped.push(a);
          seenAtt.add(key);
        }
      }
      deduped.sort((a, b) => (a.time || 0) - (b.time || 0));
      curTr.attempts = deduped;

      if (deduped.length === 0) {
        curTr.currentAnswer = null;
      } else if (incResetAt > prevCurResetAt) {
        curTr.currentAnswer = incTr.currentAnswer || null;
      } else if (!curTr.currentAnswer && incTr.currentAnswer) {
        curTr.currentAnswer = incTr.currentAnswer;
      }

      if (incTr.note && incTr.note.trim()) {
        if (!curTr.note || !curTr.note.trim()) curTr.note = incTr.note;
        else if (!curTr.note.includes(incTr.note.trim())) curTr.note = curTr.note.trim() + '\n' + incTr.note.trim();
      }
      curTr.folders = Array.from(new Set([...(curTr.folders || []), ...(incTr.folders || [])]));
    }
    return Storage.normalizeState(merged);
  }

  function applyImportedState(incomingRaw, mergeMode) {
    const normalized = Storage.normalizeState(incomingRaw);
    appState = mergeMode ? mergeStates(appState, normalized) : normalized;
    setFontSize(appState.currentFontSize || 'large', true);
    persist({ immediate: true });
    closeBackupModal();
    switchView(currentView);
    showToast(mergeMode ? '已智能合并迁移做题痕迹' : '已覆盖恢复备份数据', 'success');
  }

  function handleJsonBackupUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const mergeMode = document.getElementById('import-merge-mode').checked;
    const reader = new FileReader();
    reader.onload = (e) => {
      try { applyImportedState(JSON.parse(String(e.target.result || '')), mergeMode); }
      catch (err) { showToast('JSON 解析失败：' + err.message, 'error'); }
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  }

  async function copyProgressCode() {
    const input = document.getElementById('export-code-input');
    input.value = Storage.encodeProgressCode(appState);
    try { await navigator.clipboard.writeText(input.value); showToast('进度码已复制', 'success'); }
    catch (_err) { input.select(); document.execCommand('copy'); showToast('进度码已复制', 'success'); }
  }

  function importProgressCode(mergeMode) {
    const raw = document.getElementById('import-code-input').value.trim();
    if (!raw) return showToast('请先粘贴进度码', 'error');
    try {
      const decoded = Storage.decodeProgressCode(raw);
      document.getElementById('import-code-input').value = '';
      applyImportedState(decoded, mergeMode);
    } catch (err) {
      showToast('进度码无效：' + err.message, 'error');
    }
  }

  // --- Cloud Sync Modal & Actions ---
  function openSyncModal() {
    const cfg = CloudSync.loadConfig();
    document.getElementById('sync-token').value = cfg.token || '';
    document.getElementById('sync-gist-id').value = cfg.gistId || '';
    document.getElementById('sync-auto-load').checked = cfg.autoOnLoad !== false;
    document.getElementById('sync-auto-save').checked = Boolean(cfg.autoOnSave);
    refreshSyncStatusBanner(cfg);
    document.getElementById('sync-modal').classList.remove('hidden');
  }

  function closeSyncModal() {
    document.getElementById('sync-modal').classList.add('hidden');
  }

  function handleSyncBackdropClick(event) {
    if (event.target && event.target.id === 'sync-modal') closeSyncModal();
  }

  function refreshSyncStatusBanner(cfg) {
    const banner = document.getElementById('sync-status-banner');
    if (!banner) return;
    if (!cfg.token) {
      banner.innerHTML = '尚未配置云同步。填写 GitHub Token（仅需 gist 权限）或粘贴其他设备生成的 <code>408SYNC:...</code> 配对码即可开启三端同步。';
    } else if (cfg.lastSyncAt) {
      banner.innerHTML = `<strong>✓ 云同步已就绪</strong> · Gist ID：<code class="mono">${escapeHtml(cfg.gistId || '首次同步自动创建')}</code> · 上次同步：${formatTime(cfg.lastSyncAt)}`;
    } else {
      banner.innerHTML = `<strong>✓ 已保存 Token</strong> · 点击「立即智能合并同步」即可与云端互通数据。`;
    }
  }

  function readSyncFormConfig() {
    const prev = CloudSync.loadConfig();
    return CloudSync.saveConfig({
      token: document.getElementById('sync-token').value.trim(),
      gistId: document.getElementById('sync-gist-id').value.trim(),
      autoOnLoad: document.getElementById('sync-auto-load').checked,
      autoOnSave: document.getElementById('sync-auto-save').checked,
      lastSyncAt: prev.lastSyncAt
    });
  }

  function saveSyncSettings() {
    const cfg = readSyncFormConfig();
    refreshSyncStatusBanner(cfg);
    updateCloudSyncBadge();
    showToast('云同步配置已保存', 'success');
  }

  async function syncNowMerge(silent) {
    const cfg = document.getElementById('sync-modal').classList.contains('hidden')
      ? CloudSync.loadConfig()
      : readSyncFormConfig();
    if (!cfg.token) {
      if (!silent) showToast('请先填写 GitHub Token 或粘贴配对码', 'error');
      return;
    }
    const btn = document.getElementById('btn-sync-now');
    if (btn && !silent) { btn.disabled = true; btn.textContent = '同步中...'; }
    updateCloudSyncBadge('☁️ 同步中...');

    try {
      const cloudRaw = await CloudSync.pullCloudState(cfg);
      if (cloudRaw) {
        appState = mergeStates(appState, Storage.normalizeState(cloudRaw));
      }
      const pushed = await CloudSync.pushCloudState(appState, cfg);
      if (document.getElementById('sync-gist-id')) {
        document.getElementById('sync-gist-id').value = pushed.gistId;
      }
      Storage.saveState(appState, { immediate: true });
      setFontSize(appState.currentFontSize || 'large', true);
      refreshSyncStatusBanner(pushed.config);
      updateCloudSyncBadge();
      switchView(currentView);
      if (!silent) showToast('☁️ 云端与本地数据已智能合并同步！', 'success');
    } catch (err) {
      updateCloudSyncBadge('☁️ 同步失败');
      if (!silent) showToast(err.message || '云同步失败', 'error');
    } finally {
      if (btn && !silent) { btn.disabled = false; btn.textContent = '☁️ 立即智能合并同步'; }
    }
  }

  async function syncForcePush() {
    const cfg = readSyncFormConfig();
    if (!cfg.token) return showToast('请先填写 GitHub Token', 'error');
    try {
      const pushed = await CloudSync.pushCloudState(appState, cfg);
      document.getElementById('sync-gist-id').value = pushed.gistId;
      refreshSyncStatusBanner(pushed.config);
      updateCloudSyncBadge();
      showToast('已将当前设备数据上传覆盖到云端', 'success');
    } catch (err) {
      showToast(err.message || '上传失败', 'error');
    }
  }

  async function syncForcePull() {
    const cfg = readSyncFormConfig();
    if (!cfg.token || !cfg.gistId) return showToast('请先填写 Token 和 Gist ID', 'error');
    try {
      const cloudRaw = await CloudSync.pullCloudState(cfg);
      if (!cloudRaw) return showToast('云端存档为空', 'error');
      appState = Storage.normalizeState(cloudRaw);
      const updated = CloudSync.saveConfig({ ...cfg, lastSyncAt: Date.now() });
      Storage.saveState(appState, { immediate: true });
      setFontSize(appState.currentFontSize || 'large', true);
      refreshSyncStatusBanner(updated);
      updateCloudSyncBadge();
      switchView(currentView);
      showToast('已拉取云端数据覆盖当前设备', 'success');
    } catch (err) {
      showToast(err.message || '拉取失败', 'error');
    }
  }

  async function copySyncPairingCode() {
    const cfg = readSyncFormConfig();
    if (!cfg.token) return showToast('请先填写 GitHub Token', 'error');
    try {
      const code = CloudSync.encodePairingCode(cfg);
      await navigator.clipboard.writeText(code);
      showToast('已复制配对码！在 iPad/手机上打开「云同步」粘贴即可完成配置', 'success');
    } catch (err) {
      showToast(err.message || '复制失败', 'error');
    }
  }

  async function applySyncPairingCode() {
    const raw = document.getElementById('sync-pairing-input').value.trim();
    if (!raw) return showToast('请先粘贴 408SYNC:... 配对码', 'error');
    try {
      const decoded = CloudSync.decodePairingCode(raw);
      document.getElementById('sync-token').value = decoded.token;
      document.getElementById('sync-gist-id').value = decoded.gistId;
      document.getElementById('sync-pairing-input').value = '';
      saveSyncSettings();
      await syncNowMerge(false);
    } catch (err) {
      showToast(err.message || '配对码无效', 'error');
    }
  }

  document.addEventListener('keydown', (e) => {
    if (currentView !== 'practice') return;
    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (!document.getElementById('backup-modal').classList.contains('hidden')) return;
    if (!document.getElementById('edit-modal').classList.contains('hidden')) return;
    if (!document.getElementById('summary-modal').classList.contains('hidden')) return;
    if (!document.getElementById('weak-prompt-modal').classList.contains('hidden')) return;
    if (!document.getElementById('sync-modal').classList.contains('hidden')) return;

    const k = e.key.toUpperCase();
    if (['A', 'B', 'C', 'D'].includes(k)) submitAnswer(k);
    else if (['1', '2', '3', '4'].includes(k)) submitAnswer(['A', 'B', 'C', 'D'][Number(k) - 1]);
    else if (e.key === 'ArrowLeft') prevQuestion();
    else if (e.key === 'ArrowRight') nextQuestion();
    else if (k === 'R') redoCurrentQuestion();
  });

  global.addEventListener('pagehide', () => {
    Storage.saveState(appState, { immediate: true, keepalive: true });
  });

  async function init() {
    Storage.setStatusCallback(updateSaveStatusBadge);
    appState = await Storage.initStorage();
    setFontSize(appState.currentFontSize || 'large', true);
    if (appState.lastFilter) practiceFilter = { ...appState.lastFilter };
    updateCloudSyncBadge();
    renderExamCountdown();
    setInterval(renderExamCountdown, 60000);
    switchView('practice');

    if (CloudSync) {
      const cfg = CloudSync.loadConfig();
      if (cfg.token && cfg.gistId && cfg.autoOnLoad) {
        syncNowMerge(true);
      }
    }
  }

  Object.assign(global, {
    setFontSize,
    editExamCountdownDate,
    switchView,
    startPracticeWithFilter,
    openQuestionInPractice,
    onPracticeSubjectChange,
    onPracticeFilterChange,
    setPracticeStatusFilter,
    selectPracticeQuestion,
    prevQuestion,
    nextQuestion,
    submitAnswer,
    redoCurrentQuestion,
    resetCurrentQuestionTrace,
    handleNoteInput,
    toggleFolderPopover,
    toggleQuestionFolder,
    openSummaryModal,
    closeSummaryModal,
    handleSummaryBackdropClick,
    bookmarkCurrentWrongQuestions,
    copyWeakPointGeminiPrompt,
    openWeakPromptModal,
    closeWeakPromptModal,
    handleWeakPromptBackdropClick,
    refreshWeakPromptContent,
    copyWeakPromptFromModal,
    onPromptConfigChange,
    applyChapterPreset,
    copyGeminiPrompt,
    onLinkDetectModeChange,
    handleOneClickLinkImport,
    handleOneClickClipboardImport,
    openSyncModal,
    closeSyncModal,
    handleSyncBackdropClick,
    saveSyncSettings,
    syncNowMerge,
    syncForcePush,
    syncForcePull,
    copySyncPairingCode,
    applySyncPairingCode,
    fillImportSample,
    handleImportFileUpload,
    parseAndPreviewImport,
    togglePreviewItem,
    toggleAllPreviewSelection,
    confirmBatchImport,
    handleAddQuestionSubmit,
    onTraceSubjectChange,
    setTraceReportFilter,
    renderAnalyticsView,
    practiceWeakQuestion,
    handleResetWrongTracesClick,
    handleClearAllTracesClick,
    exportChapterJson,
    renameChapter,
    deleteChapterCustomQuestions,
    selectFolderDetail,
    createCustomFolder,
    deleteCustomFolder,
    openEditModalForCurrent,
    closeEditModal,
    handleEditBackdropClick,
    saveEditedQuestion,
    deleteQuestionFromEditModal,
    openBackupModal,
    closeBackupModal,
    handleModalBackdropClick,
    exportJsonFile,
    handleJsonBackupUpload,
    copyProgressCode,
    importProgressCode
  });

  document.addEventListener('DOMContentLoaded', init);
})(window);
