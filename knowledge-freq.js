/**
 * 408 计算机考研大纲、历年真题考频与王道课后题分布知识库
 * Supports automatic subject/chapter inference + syllabus/exam frequency lookup.
 */
(function (global) {
  'use strict';

  const KNOWLEDGE_BASE = [
    // ================= 操作系统 =================
    {
      id: 'os_paging_addr',
      subject: '操作系统',
      chapter: '王道 3.1 内存管理',
      topic: '页式存储与地址变换 / 多级页表',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 12+ 次',
      examYears: '2009/2010/2013/2014/2017/2019/2021/2023 等',
      examStars: 5,
      wangdaoFreq: '王道 3.1 课后约 22 题（计算母题集中）',
      keywords: ['分页', '页表', '多级页表', '二级页表', '三级页表', '页目录', '页框', '物理地址', '逻辑地址', 'ptbr', '快表', 'tlb', '地址变换'],
      tip: '注意区分「字节」与「页」单位、是否含快表 TLB、以及 PTBR 永远存一级页表物理起始地址。'
    },
    {
      id: 'os_mem_alloc',
      subject: '操作系统',
      chapter: '王道 3.1 内存管理',
      topic: '连续分配、碎片与重定位 / 编译链接',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题中高频 · 历年出现 7 次',
      examYears: '2011/2015/2018/2020/2022 等',
      examStars: 4,
      wangdaoFreq: '王道 3.1 课后约 16 题',
      keywords: ['重定位', '动态分区', '固定分区', '最佳适应', '首次适应', '内部碎片', '外部碎片', '空闲分区', '编译', '链接', '装入', '段页式', '分段', '页面共享'],
      tip: '牢记口诀：固定/分页/段页式「有内无外」，动态分区/分段「无内有外」；段页式无快表访存 3 次。'
    },
    {
      id: 'os_virtual_mem',
      subject: '操作系统',
      chapter: '王道 3.2 虚拟内存',
      topic: '请求分页、页面置换与抖动（工作集）',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 14+ 次',
      examYears: '2010/2012/2015/2016/2019/2020/2022/2024 等',
      examStars: 5,
      wangdaoFreq: '王道 3.2 课后约 25 题（选择+综合大题）',
      keywords: ['虚拟内存', '缺页', '页面置换', 'lru', 'fifo', 'opt', 'clock', '抖动', '工作集', '驻留集', '请求分页', 'belady'],
      tip: '区分全局/局部置换，掌握 Clock/改进型 Clock 扫描规则及缺页中断重新执行指令的机制。'
    },
    {
      id: 'os_sync_mutex',
      subject: '操作系统',
      chapter: '王道 2.3 同步与互斥',
      topic: '进程同步与互斥（PV 操作 / 管程）',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题必考大题级 · 历年出现 15+ 次',
      examYears: '2009–2024 几乎年年考（PV大题核心）',
      examStars: 5,
      wangdaoFreq: '王道 2.3 课后约 30+ 题',
      keywords: ['信号量', 'pv', '同步', '互斥', '管程', '临界区', '生产者', '消费者', '哲学家', '读者', '信号灯', '原子操作', '自旋锁'],
      tip: '注意互斥信号量与同步信号量 P 操作顺序不能颠倒，否则易引发死锁。'
    },
    {
      id: 'os_process_sched',
      subject: '操作系统',
      chapter: '王道 2.2 处理机调度',
      topic: '进程线程状态转换与处理机调度',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题高频 · 历年出现 11 次',
      examYears: '2011/2014/2016/2018/2021/2023 等',
      examStars: 5,
      wangdaoFreq: '王道 2.1–2.2 课后约 28 题',
      keywords: ['进程', '线程', '调度', '周转时间', '带权周转', '响应比', '时间片', '就绪', '阻塞', '挂起', '用户级线程', '内核级线程', 'pcb', '上下文切换'],
      tip: '关注内核级线程才是处理机调度基本单位；区分周转时间与等待时间。'
    },
    {
      id: 'os_deadlock',
      subject: '操作系统',
      chapter: '王道 2.4 死锁',
      topic: '死锁条件、银行家算法与资源分配图',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题中高频 · 历年出现 8 次',
      examYears: '2009/2012/2015/2019/2022 等',
      examStars: 4,
      wangdaoFreq: '王道 2.4 课后约 18 题',
      keywords: ['死锁', '银行家', '安全序列', '资源分配图', '环路', '剥夺', '占有并等待'],
      tip: '死锁定理与安全状态区分：不安全状态不一定立即死锁，但安全状态一定不会死锁。'
    },
    {
      id: 'os_file_io',
      subject: '操作系统',
      chapter: '王道 4.1 文件管理',
      topic: '文件系统索引结构、目录与磁盘 I/O 调度',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 13+ 次',
      examYears: '2010/2013/2016/2018/2020/2022/2024 等',
      examStars: 5,
      wangdaoFreq: '王道 4.1 & 5.1 课后约 32 题',
      keywords: ['文件', 'inode', '索引节点', '混合索引', '软链接', '硬链接', 'fcb', 'fat', '磁盘', '寻道', 'scan', 'cscan', 'sstf', 'dma', '中断', '缓冲区', 'spooling'],
      tip: '常考混合索引最大文件大小计算、软硬链接引用计数、以及 DMA 与中断次数对比。'
    },

    // ================= 数据结构 =================
    {
      id: 'ds_complexity',
      subject: '数据结构',
      chapter: '王道 1.1 绪论',
      topic: '算法时间与空间复杂度分析',
      syllabusLevel: '基础必考 (A级)',
      examFreqLabel: '真题高频 · 历年出现 9 次',
      examYears: '2011/2013/2017/2019/2022 等（常考第1题）',
      examStars: 4,
      wangdaoFreq: '王道 1.1 课后约 12 题',
      keywords: ['复杂度', '时间复杂度', '空间复杂度', '渐近', 'o(n', '原地工作', '逻辑结构', '存储结构'],
      tip: '留意循环步长倍增（log n）与递归栈空间占用。'
    },
    {
      id: 'ds_linear_stack_queue',
      subject: '数据结构',
      chapter: '王道 3.1 栈和队列',
      topic: '线性表、栈、队列与特殊矩阵压缩',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题高频 · 历年出现 12+ 次',
      examYears: '2009–2024 选择+大题常考',
      examStars: 5,
      wangdaoFreq: '王道 2.1 & 3.1 课后约 35 题',
      keywords: ['顺序表', '链表', '双链表', '循环链表', '栈', '队列', '循环队列', '卡特兰', '出栈序列', '后缀表达式', '中缀', '稀疏矩阵', '三元组', '对称矩阵', 'kmp', 'next'],
      tip: '出栈序列合法性（卡特兰数）、循环队列队空/队满判别、矩阵压缩下标换算必熟。'
    },
    {
      id: 'ds_tree',
      subject: '数据结构',
      chapter: '王道 5.1 树与二叉树',
      topic: '二叉树遍历、线索树、哈夫曼与并查集',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 几乎年年考',
      examStars: 5,
      wangdaoFreq: '王道 5.1 课后约 38 题',
      keywords: ['二叉树', '先序', '中序', '后序', '层序', '线索', '哈夫曼', 'huffman', 'wpl', '森林', '并查集', '完全二叉树', '满二叉树', '结点', '度为2'],
      tip: 'n0 = n2 + 1、树/森林与二叉树转换（左孩子右兄弟）、并查集路径压缩是高频得分点。'
    },
    {
      id: 'ds_graph',
      subject: '数据结构',
      chapter: '王道 6.1 图',
      topic: '图遍历、最小生成树、最短路径与拓扑/AOE',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 14+ 次',
      examYears: '2010–2024 每年必有选择或大题',
      examStars: 5,
      wangdaoFreq: '王道 6.1 课后约 34 题',
      keywords: ['邻接矩阵', '邻接表', 'dfs', 'bfs', 'prim', 'kruskal', '最小生成树', 'dijkstra', 'floyd', '最短路径', '拓扑排序', '关键路径', 'aoe', 'aov', '强连通'],
      tip: '关注 Dijkstra 不能处理负权边、关键路径删去/缩短活动的影响、以及有向/无向图边数与度关系。'
    },
    {
      id: 'ds_search',
      subject: '数据结构',
      chapter: '王道 7.1 查找',
      topic: '折半查找、BST / AVL / B树 / 散列表',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 14+ 次',
      examYears: '2009–2024 每年必考',
      examStars: 5,
      wangdaoFreq: '王道 7.1 课后约 32 题',
      keywords: ['折半查找', '二分查找', '判定树', '二叉排序树', 'bst', '平衡二叉树', 'avl', '红黑树', 'b树', 'b+树', '散列', '哈希', '装填因子', 'asl', '线性探测'],
      tip: 'AVL 最少结点递推 Fn、B 树关键字数范围 ⌈m/2⌉−1 到 m−1、哈希失败 ASL 分母是表长而非元素数！'
    },
    {
      id: 'ds_sort',
      subject: '数据结构',
      chapter: '王道 8.1 排序',
      topic: '内部排序算法性能、稳定性与外部排序',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 每年必考 1~2 题',
      examStars: 5,
      wangdaoFreq: '王道 8.1 课后约 30 题',
      keywords: ['排序', '快排', '快速排序', '堆排序', '归并排序', '希尔排序', '基数排序', '插入排序', '冒泡', '稳定性', '败者树', '置换选择', '最佳归并树'],
      tip: '牢记各排序最好/最坏/平均时间复杂度、空间复杂度、稳定性及每一趟元素位置特征。'
    },

    // ================= 计算机组成原理 =================
    {
      id: 'co_data_alu',
      subject: '计算机组成原理',
      chapter: '王道 2.1 数据表示',
      topic: '定点数补码、IEEE 754 浮点数与溢出判断',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 14+ 次',
      examYears: '2009–2024 年年考选择或大题',
      examStars: 5,
      wangdaoFreq: '王道 2.1 课后约 30 题',
      keywords: ['补码', '原码', '反码', '移码', 'ieee', '754', '浮点数', '阶码', '尾数', '溢出', '双符号位', '对齐', '大端', '小端', 'c语言类型转换'],
      tip: '重点掌握 IEEE 754 单精度 1+8+23 转换、无符号/有符号 C 语言隐式转换与溢出标志 OF/CF。'
    },
    {
      id: 'co_memory_cache',
      subject: '计算机组成原理',
      chapter: '王道 3.1 存储系统',
      topic: '主存扩展、Cache 映射与虚拟存储器联合',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 大题与选择双核心',
      examStars: 5,
      wangdaoFreq: '王道 3.1 课后约 35 题',
      keywords: ['cache', '直接映射', '组相联', '全相联', 'tag', '标记位', '脏位', '写回', '写直达', '交叉编址', 'sram', 'dram', '刷新', '命中率', '主存扩展'],
      tip: 'Cache 总容量 = 数据区 + Tag + 有效位 + 替换位 + 脏位；注意按字节编址与按字编址区别。'
    },
    {
      id: 'co_instruction_cpu',
      subject: '计算机组成原理',
      chapter: '王道 4.1 指令系统',
      topic: '指令格式、寻址方式、流水线与数据通路',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 压轴大题核心',
      examStars: 5,
      wangdaoFreq: '王道 4.1 & 5.1 课后约 36 题',
      keywords: ['指令', '寻址方式', '相对寻址', '基址寻址', '变址寻址', 'risc', 'cisc', '流水线', '数据冒险', '控制冒险', '结构冒险', '转发', '旁路', 'cpi', '微指令', '数据通路'],
      tip: '注意相对寻址偏移量以当前 PC（已自增后）为基准；流水线加速比与阻塞周期计算是常考点。'
    },
    {
      id: 'co_bus_io',
      subject: '计算机组成原理',
      chapter: '王道 7.1 I/O系统',
      topic: '总线仲裁/带宽与 I/O 接口、中断和 DMA',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题中高频 · 历年出现 9 次',
      examYears: '2011/2014/2017/2019/2021/2023 等',
      examStars: 4,
      wangdaoFreq: '王道 6.1 & 7.1 课后约 22 题',
      keywords: ['总线', '仲裁', '突发传输', '总线带宽', '中断', '中断隐指令', '中断屏蔽', 'dma', '程序查询', '通道'],
      tip: '区分中断响应与中断处理保存的内容（PC/PSW 由中断隐指令保存，通用寄存器由中断服务程序保存）。'
    },

    // ================= 计算机网络 =================
    {
      id: 'cn_arch_phys',
      subject: '计算机网络',
      chapter: '王道 2.1 物理层',
      topic: 'OSI/TCP-IP 模型、奈奎斯特与香农定理',
      syllabusLevel: '基础高频 (B级)',
      examFreqLabel: '真题高频 · 历年出现 11 次',
      examYears: '2009–2024 选择前2题常考',
      examStars: 4,
      wangdaoFreq: '王道 1.1 & 2.1 课后约 24 题',
      keywords: ['osi', '体系结构', '奈奎斯特', '香农', '波特率', '比特率', '曼彻斯特', '电路交换', '分组交换', '传播时延', '发送时延'],
      tip: '分清「信道带宽×2 log2 V」与「W log2(1+S/N)」，不要把发送时延和传播时延算反。'
    },
    {
      id: 'cn_datalink',
      subject: '计算机网络',
      chapter: '王道 3.1 数据链路层',
      topic: '滑窗协议(GBN/SR)、CSMA/CD、VLAN 与以太网交换',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 14+ 次',
      examYears: '2009–2024 年年考',
      examStars: 5,
      wangdaoFreq: '王道 3.1 课后约 30 题',
      keywords: ['滑动窗口', 'gbn', 'sr', '停止等待', '信道利用率', 'csma/cd', 'csma/ca', '争用期', '最小帧长', '二进制指数退避', '交换机', '自学习', 'mac', 'vlan', '802.11'],
      tip: '最小帧长 = 2 × 传播时延 × 带宽；GBN 发送窗口 ≤ 2^n − 1，SR 发送/接收窗口 ≤ 2^(n−1)。'
    },
    {
      id: 'cn_network',
      subject: '计算机网络',
      chapter: '王道 4.1 网络层',
      topic: 'IPv4 子网划分/CIDR、路由聚合、ARP 与路由协议',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 综合大题核心',
      examStars: 5,
      wangdaoFreq: '王道 4.1 课后约 32 题',
      keywords: ['ip', '子网', 'cidr', '路由聚合', '最长前缀匹配', 'arp', 'dhcp', 'icmp', 'nat', 'rip', 'ospf', 'bgp', '分组转发', '分片', 'ttl'],
      tip: 'IP 分片偏移量单位为 8 B（总长前两片必须是 8 的倍数）；路由表查表按最长前缀匹配。'
    },
    {
      id: 'cn_transport_app',
      subject: '计算机网络',
      chapter: '王道 5.1 传输层',
      topic: 'TCP 三次握手/四次挥手、流量与拥塞控制、DNS/HTTP',
      syllabusLevel: '核心必考 (A级)',
      examFreqLabel: '真题极高频 · 历年出现 15+ 次',
      examYears: '2009–2024 年年考选择或大题',
      examStars: 5,
      wangdaoFreq: '王道 5.1 & 6.1 课后约 32 题',
      keywords: ['tcp', 'udp', '三次握手', '四次挥手', 'seq', 'ack', 'cwnd', '拥塞控制', '慢开始', '拥塞避免', '快重传', '快恢复', 'ssthresh', 'dns', 'http', 'smtp', 'cookie'],
      tip: '快重传收到 3 个重复 ACK 后 ssthresh = cwnd/2，快恢复直接从新 ssthresh 开始线性增长。'
    }
  ];

  const SUBJECT_FALLBACK = {
    '操作系统': {
      topic: '操作系统综合考点',
      chapter: '操作系统综合章节',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题常考模块',
      examYears: '408 操作系统统考范围',
      examStars: 4,
      wangdaoFreq: '王道《操作系统》对应章节习题',
      tip: '结合进程、内存、文件与 I/O 四大管理机制理解底层硬件与 OS 分工。'
    },
    '计算机组成原理': {
      topic: '计算机组成原理综合考点',
      chapter: '计组综合章节',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题常考模块',
      examYears: '408 计组统考范围',
      examStars: 4,
      wangdaoFreq: '王道《计算机组成原理》对应章节习题',
      tip: '紧扣数据表示、存储层次、指令执行与总线 I/O 链路做定量计算。'
    },
    '数据结构': {
      topic: '数据结构综合考点',
      chapter: '数据结构综合章节',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题常考模块',
      examYears: '408 数据结构统考范围',
      examStars: 4,
      wangdaoFreq: '王道《数据结构》对应章节习题',
      tip: '注意边界条件、时间空间复杂度与手写模拟过程验证。'
    },
    '计算机网络': {
      topic: '计算机网络综合考点',
      chapter: '计算机网络综合章节',
      syllabusLevel: '重点掌握 (B级)',
      examFreqLabel: '真题常考模块',
      examYears: '408 计网统考范围',
      examStars: 4,
      wangdaoFreq: '王道《计算机网络》对应章节习题',
      tip: '按五层协议栈自下而上梳理封装头部字段与协议状态机。'
    }
  };

  function matchKnowledgeProfile(q) {
    if (!q) return SUBJECT_FALLBACK['操作系统'];
    if (q.knowledgeProfile && q.knowledgeProfile.topic) {
      return q.knowledgeProfile;
    }

    const text = [q.chapter, q.tag, q.stem, q.explanation]
      .filter(Boolean)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .toLowerCase();

    let best = null;
    let bestScore = 0;

    for (const item of KNOWLEDGE_BASE) {
      let score = 0;
      if (q.subject && item.subject === q.subject) score += 2;
      for (const kw of item.keywords) {
        if (text.includes(kw.toLowerCase())) {
          const inMeta = ((q.tag || '') + ' ' + (q.chapter || '')).toLowerCase().includes(kw.toLowerCase());
          score += inMeta ? 5 : 2;
        }
      }
      if (score > bestScore && score > 2) {
        bestScore = score;
        best = item;
      }
    }

    if (best) return best;
    return SUBJECT_FALLBACK[q.subject] || SUBJECT_FALLBACK['操作系统'];
  }

  function shortenChapterName(rawChapter, subject, matchedProfile, fallbackText) {
    const raw = String(rawChapter || '').trim();
    if (!raw) return '未分章节';

    const isWeakTag = /薄弱项巩固|错题查缺补漏|薄弱巩固|查缺补漏/.test(raw);
    if (!isWeakTag && raw.length <= 14 && !/[：:\/]/.test(raw)) {
      return raw;
    }

    const wdRaw = raw.match(/王道\s*\d+(?:\.\d+)?/);
    if (isWeakTag) {
      const kp = matchedProfile || matchKnowledgeProfile({
        subject: subject || '',
        chapter: raw,
        tag: raw,
        stem: fallbackText || '',
        explanation: ''
      });
      const kpWd = (kp && kp.chapter) ? String(kp.chapter).match(/王道\s*\d+(?:\.\d+)?/) : null;
      const wdPrefix = (wdRaw && wdRaw[0]) || (kpWd && kpWd[0]);
      if (wdPrefix) {
        return `${wdPrefix.replace(/\s+/g, ' ').trim()} 巩固`;
      }
      const cleaned = raw
        .replace(/^(?:薄弱项巩固|错题查缺补漏专项|错题查缺补漏|薄弱巩固)[：:\s]*/, '')
        .split(/[\/｜|（(：:]/)[0]
        .trim();
      return cleaned ? `${cleaned.slice(0, 8)}·巩固` : '错题巩固';
    }

    if (wdRaw) {
      return raw.replace(/\s+/g, ' ').trim().slice(0, 14);
    }

    const firstPart = raw.split(/[\/｜|（(：:—–]/)[0].trim();
    if (firstPart && firstPart.length <= 14) {
      return firstPart;
    }
    return (firstPart || raw).slice(0, 12);
  }

  /**
   * Automatically detect Subject & Chapter from raw text / page title / parsed questions.
   */
  function inferSubjectAndChapter(rawText, pageTitle, parsedItems) {
    // 1. If JSON items themselves explicitly carry subject & chapter, check them first
    if (Array.isArray(parsedItems) && parsedItems.length > 0) {
      const explicitSubj = parsedItems.find((i) => i._explicitSubject)?._explicitSubject;
      const explicitChap = parsedItems.find((i) => i._explicitChapter)?._explicitChapter;
      if (explicitSubj && explicitChap) {
        return {
          subject: explicitSubj,
          chapter: shortenChapterName(explicitChap, explicitSubj, null, rawText),
          source: 'json-meta'
        };
      }
    }

    const corpus = [
      pageTitle || '',
      String(rawText || '').slice(0, 2500),
      ...(Array.isArray(parsedItems) ? parsedItems.slice(0, 5).map((i) => `${i.tag || ''} ${i.stem || ''}`) : [])
    ].join('\n');

    // 2. Check explicit subject name in title/header
    const subjectNames = ['操作系统', '计算机组成原理', '数据结构', '计算机网络'];
    let detectedSubject = '';
    for (const s of subjectNames) {
      if (corpus.includes(s)) {
        detectedSubject = s;
        break;
      }
    }
    if (!detectedSubject && /计组/.test(corpus)) detectedSubject = '计算机组成原理';
    if (!detectedSubject && /计网/.test(corpus)) detectedSubject = '计算机网络';

    // 3. Check explicit "王道 X.Y ..." chapter pattern in text or title
    const wdMatch = corpus.match(/王道\s*\d+(?:\.\d+)?\s*[\u4e00-\u9fa5A-Za-z0-9、/]+/);
    if (wdMatch && detectedSubject) {
      return {
        subject: detectedSubject,
        chapter: shortenChapterName(wdMatch[0].trim(), detectedSubject),
        source: 'title-pattern'
      };
    }

    // 4. Score against KNOWLEDGE_BASE keywords across all parsed items + corpus
    const combinedLower = corpus.replace(/<[^>]+>/g, '').toLowerCase();
    let bestItem = null;
    let bestScore = 0;

    for (const item of KNOWLEDGE_BASE) {
      let score = 0;
      if (detectedSubject && item.subject === detectedSubject) score += 4;
      for (const kw of item.keywords) {
        if (combinedLower.includes(kw.toLowerCase())) {
          score += 2;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }

    if (bestItem && bestScore >= 2) {
      return {
        subject: detectedSubject || bestItem.subject,
        chapter: wdMatch ? shortenChapterName(wdMatch[0].trim(), detectedSubject || bestItem.subject) : bestItem.chapter,
        source: 'keyword-infer'
      };
    }

    const cleanTitle = pageTitle ? pageTitle.replace(/^Gemini\s*[-–—|]\s*/i, '').trim() : '';
    return {
      subject: detectedSubject || '操作系统',
      chapter: cleanTitle ? shortenChapterName(cleanTitle, detectedSubject || '操作系统') : 'Gemini 导入',
      source: 'fallback'
    };
  }

  function renderStars(n) {
    const count = Math.max(1, Math.min(5, Number(n) || 3));
    return '★'.repeat(count) + '☆'.repeat(5 - count);
  }

  global.QuizKnowledge = {
    KNOWLEDGE_BASE,
    matchKnowledgeProfile,
    shortenChapterName,
    inferSubjectAndChapter,
    renderStars
  };
})(window);
