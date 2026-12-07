/**
 * Gemini Share Link Fetcher + Prompt Generator + Multi-format Batch Question Importer.
 */
(function (global) {
  'use strict';

  function buildGeminiPrompt(opts) {
    const subject = (opts && opts.subject) || '操作系统';
    const chapter = (opts && opts.chapter) || '王道 3.2 虚拟内存管理';
    const count = Number(opts && opts.count) || 10;
    const style = (opts && opts.style) || '真题难度 + 计算与概念易错点结合';
    const extra = (opts && opts.extra ? String(opts.extra).trim() : '');
    const extraLine = extra ? `\n6. 额外要求：${extra}` : '';

    return `请作为考研 408 命题与辅导专家，针对【${subject} - ${chapter}】这一章节，为我生成 ${count} 道高质量单项选择题（请直接在对话回复中输出，不要开启 Canvas 网页）。

要求：
1. 题型风格：${style}，贴近考研 408 真题和王道课后习题思路。
2. 数学幂次或下标请用 HTML 标签（如 2<sup>16</sup>、O(n<sup>2</sup>)），加粗用 <strong>...</strong>，不要使用 LaTeX 的 $ 符号。
3. 严格只输出一个 \`\`\`json 代码块（JSON 数组），每道题格式如下：
\`\`\`json
[
  {
    "subject": "${subject}",
    "chapter": "${chapter}",
    "tag": "考点简短标签（4-10字）",
    "stem": "题干内容（含（　　）括号）",
    "options": {
      "A": "选项A内容",
      "B": "选项B内容",
      "C": "选项C内容",
      "D": "选项D内容"
    },
    "answer": "B",
    "explanation": "<strong>第一步：</strong>详细解题步骤与选项逐一辨析..."
  }
]
\`\`\`
4. 确保 \`answer\` 只能是 "A"、"B"、"C"、"D" 之一。
5. 输出后我将直接把本对话分享链接一键导入刷题网站。${extraLine}`;
  }

  function sanitizeHtml(html) {
    if (!html) return '';
    const str = String(html);
    const tpl = document.createElement('template');
    tpl.innerHTML = str;
    const allowedTags = new Set(['STRONG', 'B', 'EM', 'I', 'SUP', 'SUB', 'CODE', 'BR', 'P', 'UL', 'OL', 'LI', 'SPAN']);

    function walk(node) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === 1) {
          if (!allowedTags.has(child.tagName)) {
            const text = document.createTextNode(child.textContent || '');
            node.replaceChild(text, child);
          } else {
            for (const attr of Array.from(child.attributes)) {
              child.removeAttribute(attr.name);
            }
            walk(child);
          }
        } else if (child.nodeType === 8) {
          node.removeChild(child);
        }
      }
    }
    walk(tpl.content);
    return tpl.innerHTML;
  }

  function normalizeStemForDedup(stem) {
    return String(stem || '')
      .replace(/<[^>]+>/g, '')
      .replace(/[\s\u3000（）()【】\[\].,，。：:；;？！?!]/g, '')
      .toLowerCase();
  }

  function extractJsonCandidates(text) {
    const candidates = [];
    const fenceRe = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
    let m;
    while ((m = fenceRe.exec(text)) !== null) {
      if (m[1] && m[1].trim()) candidates.push(m[1].trim());
    }

    const firstArr = text.indexOf('[');
    const lastArr = text.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      candidates.push(text.slice(firstArr, lastArr + 1).trim());
    }

    const firstObj = text.indexOf('{');
    const lastObj = text.lastIndexOf('}');
    if (firstObj !== -1 && lastObj > firstObj) {
      candidates.push(text.slice(firstObj, lastObj + 1).trim());
    }

    candidates.push(text.trim());
    return candidates;
  }

  function tryParseLenientJson(str) {
    try {
      return JSON.parse(str);
    } catch (_e) {
      const cleaned = str
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/[\u201c\u201d]/g, '"');
      try {
        return JSON.parse(cleaned);
      } catch (_e2) {
        return null;
      }
    }
  }

  function extractQuestionArrayFromJson(parsed) {
    if (!parsed) return null;
    if (Array.isArray(parsed)) return parsed;
    if (typeof parsed === 'object') {
      if (Array.isArray(parsed.questions)) return parsed.questions;
      if (Array.isArray(parsed.customQuestions)) return parsed.customQuestions;
      if (Array.isArray(parsed.items)) return parsed.items;
      if (Array.isArray(parsed.data)) return parsed.data;
      if (parsed.stem || parsed.question) return [parsed];
    }
    return null;
  }

  function cleanOptionPrefix(text) {
    return String(text || '')
      .trim()
      .replace(/^\*{0,2}\(?[A-Da-d][\.\、\)\s：:]+\*{0,2}\s*/, '')
      .trim();
  }

  function mapRawItem(raw, defaults, forceDefaultChapter) {
    const rawSubj = String(raw.subject || '').trim();
    const rawChap = String(raw.chapter || raw.source || '').trim();
    const subj = forceDefaultChapter
      ? defaults.subject
      : (rawSubj || defaults.subject || '操作系统');
    const chap = forceDefaultChapter
      ? defaults.chapter
      : (rawChap || defaults.chapter || '未分章节');
    const tag = String(raw.tag || raw.topic || raw.point || defaults.tag || '章节练习').trim();

    const stem = String(raw.stem || raw.question || raw.title || '').trim();
    let options = { A: '', B: '', C: '', D: '' };

    if (raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options)) {
      options = {
        A: cleanOptionPrefix(raw.options.A ?? raw.options.a ?? ''),
        B: cleanOptionPrefix(raw.options.B ?? raw.options.b ?? ''),
        C: cleanOptionPrefix(raw.options.C ?? raw.options.c ?? ''),
        D: cleanOptionPrefix(raw.options.D ?? raw.options.d ?? '')
      };
    } else if (Array.isArray(raw.options)) {
      ['A', 'B', 'C', 'D'].forEach((k, idx) => {
        options[k] = cleanOptionPrefix(raw.options[idx] ?? '');
      });
    } else {
      options = {
        A: cleanOptionPrefix(raw.optionA ?? raw.A ?? ''),
        B: cleanOptionPrefix(raw.optionB ?? raw.B ?? ''),
        C: cleanOptionPrefix(raw.optionC ?? raw.C ?? ''),
        D: cleanOptionPrefix(raw.optionD ?? raw.D ?? '')
      };
    }

    const ansRaw = String(raw.answer || raw.correct || raw.ans || '').toUpperCase();
    const ansMatch = ansRaw.match(/[A-D]/);
    const answer = ansMatch ? ansMatch[0] : '';
    const explanation = String(raw.explanation || raw.analysis || raw.detail || '').trim();

    const errors = [];
    if (!stem) errors.push('缺少题干');
    if (!options.A || !options.B || !options.C || !options.D) errors.push('选项 A-D 不完整');
    if (!answer) errors.push('缺少正确答案 (A-D)');

    return {
      subject: subj,
      chapter: chap,
      _explicitSubject: rawSubj,
      _explicitChapter: rawChap,
      tag,
      stem,
      options,
      answer: answer || 'A',
      hasValidAnswer: Boolean(answer),
      explanation: explanation || '暂无解析',
      errors
    };
  }

  function parseMarkdownTextQuizzes(text, defaults, forceDefaultChapter) {
    const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!normalized) return [];

    const lines = normalized.split('\n');
    const blocks = [];
    let current = [];
    const startRe = /^\s*(?:#{1,4}\s*)?(?:\*{1,2})?(?:第\s*\d+\s*题|\d{1,3}[\.\、\)](?!\d))(?:\*{1,2})?\s+/;

    for (const line of lines) {
      if (startRe.test(line) && current.length > 0) {
        const joined = current.join('\n');
        if (/[A-D][\.\、\)]/.test(joined)) {
          blocks.push(joined);
          current = [line];
          continue;
        }
      }
      current.push(line);
    }
    if (current.length > 0) blocks.push(current.join('\n'));

    const results = [];
    for (const block of blocks) {
      if (!/[A-D][\.\、\)]/.test(block)) continue;
      const item = parseSingleTextBlock(block, defaults, forceDefaultChapter);
      if (item && item.stem) results.push(item);
    }
    return results;
  }

  function parseSingleTextBlock(block, defaults, forceDefaultChapter) {
    let text = block.trim();
    text = text.replace(/^\s*(?:#{1,4}\s*)?(?:\*{1,2})?(?:第\s*\d+\s*题[\s：:]?|\d{1,3}[\.\、\)])(?:\*{1,2})?\s*/, '');

    let tag = '';
    const tagMatch = text.match(/(?:【(?:考点|标签)】|考点[：:]|标签[：:])\s*([^\n【】]+)/);
    if (tagMatch) tag = tagMatch[1].trim().slice(0, 24);

    let explanation = '';
    const expRe = /(?:^|\n)\s*(?:\*{1,2})?(?:【?(?:解析|详解|题目解析|解答|分析)】?)[：:\s\*]*([\s\S]*)$/;
    const expMatch = text.match(expRe);
    if (expMatch) {
      explanation = expMatch[1].trim();
      text = text.slice(0, expMatch.index).trim();
    }

    let answer = '';
    const ansRe = /(?:^|\n)\s*(?:\*{1,2})?(?:【?(?:正确)?答案】?|Answer)[：:\s\*]*([A-Da-d])(?:\*{1,2})?(?:[^\n]*)/i;
    const ansMatch = text.match(ansRe);
    if (ansMatch) {
      answer = ansMatch[1].toUpperCase();
      text = (text.slice(0, ansMatch.index) + '\n' + text.slice(ansMatch.index + ansMatch[0].length)).trim();
    }

    const expanded = text.replace(/\s+(?=\*{0,2}(?:\([A-D]\)|[A-D][\.\、\)]))/g, '\n');
    const optStartRe = /^\s*\*{0,2}(?:\(([A-D])\)|([A-D])[\.\、\)])\*{0,2}\s*(.*)$/;
    const stemLines = [];
    const options = { A: '', B: '', C: '', D: '' };
    let activeOpt = null;

    for (const line of expanded.split('\n')) {
      const m = line.match(optStartRe);
      if (m) {
        activeOpt = (m[1] || m[2]).toUpperCase();
        options[activeOpt] = (m[3] || '').trim();
      } else if (activeOpt) {
        const inlineAns = line.match(/^(?:答案|正确答案)[：:]\s*([A-Da-d])/i);
        if (inlineAns && !answer) {
          answer = inlineAns[1].toUpperCase();
        } else if (line.trim()) {
          options[activeOpt] = (options[activeOpt] + ' ' + line.trim()).trim();
        }
      } else {
        stemLines.push(line.trim());
      }
    }

    const stem = stemLines.join('\n').trim();
    return mapRawItem(
      {
        subject: '',
        chapter: '',
        tag: tag || defaults.tag || '章节导入',
        stem,
        options,
        answer,
        explanation
      },
      defaults,
      forceDefaultChapter
    );
  }

  function parseGeminiInput(rawText, options) {
    const opts = options || {};
    const autoDetect = Boolean(opts.autoDetect) || (!opts.subject && !opts.chapter);
    const forceDefaultChapter = Boolean(opts.forceDefaultChapter) && !autoDetect;
    const existingQuestions = Array.isArray(opts.existingQuestions) ? opts.existingQuestions : [];

    const existingSet = new Set(existingQuestions.map((q) => normalizeStemForDedup(q.stem)));
    const batchSeen = new Set();

    let rawItems = null;
    let mode = 'none';

    const candidates = extractJsonCandidates(rawText);
    for (const cand of candidates) {
      const parsed = tryParseLenientJson(cand);
      const arr = extractQuestionArrayFromJson(parsed);
      if (arr && arr.length > 0) {
        rawItems = arr;
        mode = 'json';
        break;
      }
    }

    // Preliminary defaults before auto-inference
    const tempDefaults = {
      subject: String(opts.subject || '').trim() || '操作系统',
      chapter: String(opts.chapter || '').trim() || '未分章节',
      tag: String(opts.tag || '').trim()
    };

    let items = [];
    if (rawItems) {
      items = rawItems.map((r) => mapRawItem(r, tempDefaults, forceDefaultChapter));
    } else {
      items = parseMarkdownTextQuizzes(rawText, tempDefaults, forceDefaultChapter);
      if (items.length > 0) mode = 'text';
    }

    // Auto-detect subject & chapter when autoDetect is enabled or fields were left empty
    let detectedMeta = null;
    if (items.length > 0 && global.QuizKnowledge && typeof global.QuizKnowledge.inferSubjectAndChapter === 'function') {
      detectedMeta = global.QuizKnowledge.inferSubjectAndChapter(rawText, opts.pageTitle || '', items);
      items = items.map((item) => {
        const finalSubj = forceDefaultChapter
          ? tempDefaults.subject
          : (item._explicitSubject || (opts.subject && !autoDetect ? opts.subject : detectedMeta.subject));
        const rawChap = forceDefaultChapter
          ? tempDefaults.chapter
          : (item._explicitChapter || (opts.chapter && !autoDetect ? opts.chapter : detectedMeta.chapter));
        const shouldShorten = typeof global.QuizKnowledge.shortenChapterName === 'function'
          && !forceDefaultChapter
          && (autoDetect || !opts.chapter || rawChap.length > 14 || /薄弱项巩固|错题查缺补漏/.test(rawChap));
        const finalChap = shouldShorten
          ? global.QuizKnowledge.shortenChapterName(rawChap, finalSubj, null, `${item.tag || ''} ${item.stem || ''}`)
          : rawChap;
        return {
          ...item,
          subject: finalSubj,
          chapter: finalChap
        };
      });
    }

    const annotated = items.map((item, idx) => {
      const normKey = normalizeStemForDedup(item.stem);
      const isDuplicateInBank = normKey.length > 4 && existingSet.has(normKey);
      const isDuplicateInBatch = normKey.length > 4 && batchSeen.has(normKey);
      if (normKey) batchSeen.add(normKey);

      const isDuplicate = isDuplicateInBank || isDuplicateInBatch;
      const isValid = item.errors.length === 0;

      return {
        ...item,
        previewIndex: idx,
        isDuplicate,
        isDuplicateInBank,
        isDuplicateInBatch,
        isValid,
        selected: isValid && !isDuplicate
      };
    });

    return { mode, items: annotated, detectedMeta };
  }

  async function fetchGeminiShareLink(url) {
    const res = await fetch('/api/fetch-gemini-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error((data && data.error) || '读取链接失败');
    }
    return data;
  }

  global.QuizImporter = {
    buildGeminiPrompt,
    parseGeminiInput,
    fetchGeminiShareLink,
    sanitizeHtml,
    normalizeStemForDedup
  };
})(window);
