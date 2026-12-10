// 学科隔离与特色能力注册表：各科批分口径与特色工具互不污染，公共能力统一复用
export const SUBJECT_PROFILES = Object.freeze({
  math: {
    family: 'math',
    totalScore: 150,
    objectiveKinds: ['选择题', '单选题', '多选题', '填空题'],
    strongTierKinds: ['解答题', '计算题', '证明题'],
    features: ['katex', 'stepGrading', 'mockPapers'],
    paperQuota: { 选择题: 10, 填空题: 6, 解答题: 6 },
    rubricHint: '选填每题 5 分；解答题按步给分（0.5 分步长），含高数/线代/概率。',
  },
  math2: {
    family: 'math',
    totalScore: 150,
    objectiveKinds: ['选择题', '单选题', '多选题', '填空题'],
    strongTierKinds: ['解答题', '计算题', '证明题'],
    features: ['katex', 'stepGrading', 'mockPapers'],
    paperQuota: { 选择题: 10, 填空题: 6, 解答题: 6 },
    rubricHint: '数二考纲（不含级数与概率）：选填 5 分，解答题按步给分（0.5 分步长）。',
  },
  math3: {
    family: 'math',
    totalScore: 150,
    objectiveKinds: ['选择题', '单选题', '多选题', '填空题'],
    strongTierKinds: ['解答题', '计算题', '证明题'],
    features: ['katex', 'stepGrading', 'mockPapers'],
    paperQuota: { 选择题: 10, 填空题: 6, 解答题: 6 },
    rubricHint: '数三考纲（含经济应用与差分方程）：选填 5 分，解答题按步给分（0.5 分步长）。',
  },
  mechanics: {
    family: 'mechanics',
    totalScore: 150,
    objectiveKinds: ['选择题', '单选题', '多选题', '填空题'],
    strongTierKinds: ['计算题', '证明题', '简答题'],
    features: ['katex', 'stepGrading', 'diagramSupport'],
    paperQuota: { 计算题: 6, 简答题: 2 },
    rubricHint: '807 材料力学：按平衡方程、变形协调、物理关系与单位量纲分步给分。',
  },
  english: {
    family: 'english',
    totalScore: 100,
    objectiveKinds: ['完形', '阅读', '新题型', '选择题'],
    strongTierKinds: ['大作文', '翻译'],
    features: ['vocab', 'wordLookup', 'essayRubric'],
    paperQuota: { 完形: 20, 阅读: 20, 新题型: 5, 翻译: 5, 小作文: 1, 大作文: 1 },
    rubricHint: '英一：完形 0.5 分/题、阅读与新题型 2 分/题、翻译 10 分、小作文 10 分、大作文 20 分。',
  },
  english2: {
    family: 'english',
    totalScore: 100,
    objectiveKinds: ['完形', '阅读', '新题型', '选择题'],
    strongTierKinds: ['大作文', '翻译'],
    features: ['vocab', 'wordLookup', 'essayRubric'],
    paperQuota: { 完形: 20, 阅读: 20, 新题型: 5, 翻译: 1, 小作文: 1, 大作文: 1 },
    rubricHint: '英二：完形 0.5 分/题、阅读与新题型 2 分/题、段落翻译 15 分、小作文 10 分、大作文 15 分。',
  },
  politics: {
    family: 'politics',
    totalScore: 100,
    objectiveKinds: ['单选题', '多选题', '选择题'],
    strongTierKinds: ['分析题', '材料分析题', '论述题'],
    features: ['timeline', 'strictMultiChoice', 'pointRubric'],
    paperQuota: { 单选题: 16, 多选题: 17, 分析题: 5 },
    rubricHint: '政治：单选 1 分/题，多选 2 分/题（全对才得分），分析题 10 分/题采点结合材料。',
  },
});

const DEFAULT_OBJECTIVE = new Set(['选择题', '单选题', '多选题', '阅读', '完形', '新题型']);
const DEFAULT_STRONG = new Set(['解答题', '证明题', '综合题', '计算题', '论述题', '材料分析题', '大作文']);

const MATH_DIM_SPEC = {
  primary: '推导与计算准确',
  dims: [
    { name: '概念与定理理解', weight: 0.20 },
    { name: '方法与思路选择', weight: 0.20 },
    { name: '推导与计算准确', weight: 0.25 },
    { name: '审题与条件运用', weight: 0.10 },
    { name: '步骤规范与结论', weight: 0.15 },
    { name: '综合迁移与创新', weight: 0.10 },
  ],
  aliases: {
    '概念理解': '概念与定理理解',
    '概念与定理': '概念与定理理解',
    '概念': '概念与定理理解',
    '方法选择': '方法与思路选择',
    '思路选择': '方法与思路选择',
    '方法': '方法与思路选择',
    '计算准确': '推导与计算准确',
    '推导计算': '推导与计算准确',
    '计算': '推导与计算准确',
    '审题转化': '审题与条件运用',
    '审题': '审题与条件运用',
    '条件运用': '审题与条件运用',
    '表达规范': '步骤规范与结论',
    '步骤规范': '步骤规范与结论',
    '结论': '步骤规范与结论',
    '综合运用': '综合迁移与创新',
    '综合迁移': '综合迁移与创新',
    '综合': '综合迁移与创新',
  },
};

export const CANONICAL_DIMENSIONS = Object.freeze({
  math: MATH_DIM_SPEC,
  math2: MATH_DIM_SPEC,
  math3: MATH_DIM_SPEC,
  mechanics: {
    primary: '公式与计算',
    dims: [
      { name: '受力分析与平衡方程', weight: 0.20 },
      { name: '协调与几何关系', weight: 0.25 },
      { name: '公式与计算', weight: 0.25 },
      { name: '边界与约束判断', weight: 0.10 },
      { name: '量纲与量级', weight: 0.10 },
      { name: '校核与结论', weight: 0.10 },
    ],
    aliases: {
      '平衡分析': '受力分析与平衡方程',
      '受力分析': '受力分析与平衡方程',
      '平衡方程': '受力分析与平衡方程',
      '变形协调': '协调与几何关系',
      '协调方程': '协调与几何关系',
      '几何关系': '协调与几何关系',
      '公式运用': '公式与计算',
      '公式计算': '公式与计算',
      '计算': '公式与计算',
      '边界条件': '边界与约束判断',
      '约束判断': '边界与约束判断',
      '量纲单位': '量纲与量级',
      '单位量纲': '量纲与量级',
      '量纲': '量纲与量级',
      '结果校核': '校核与结论',
      '校核': '校核与结论',
      '结论': '校核与结论',
    },
  },
  politics: {
    primary: '采分点覆盖',
    dims: [
      { name: '知识点定位', weight: 0.20 },
      { name: '采分点覆盖', weight: 0.35 },
      { name: '材料结合', weight: 0.15 },
      { name: '理论阐释', weight: 0.10 },
      { name: '时政结合', weight: 0.05 },
      { name: '条理与表述', weight: 0.15 },
    ],
    aliases: {
      '定位': '知识点定位',
      '采分点': '采分点覆盖',
      '要点覆盖': '采分点覆盖',
      '结合材料': '材料结合',
      '材料分析': '材料结合',
      '原理阐释': '理论阐释',
      '理论准确性': '理论阐释',
      '时政': '时政结合',
      '逻辑条理': '条理与表述',
      '表达条理': '条理与表述',
    },
  },
  english_small_essay: {
    primary: '内容要点',
    dims: [
      { name: '内容要点', weight: 0.35 },
      { name: '格式与语域', weight: 0.20 },
      { name: '语言准确性', weight: 0.25 },
      { name: '连贯与衔接', weight: 0.20 },
    ],
    aliases: {
      '内容': '内容要点',
      '格式': '格式与语域',
      '语域': '格式与语域',
      '语言': '语言准确性',
      '语法与拼写': '语言准确性',
      '连贯': '连贯与衔接',
      '衔接': '连贯与衔接',
      '结构': '连贯与衔接',
    },
  },
  english_big_essay: {
    primary: '内容',
    dims: [
      { name: '内容', weight: 0.35 },
      { name: '结构', weight: 0.20 },
      { name: '语言丰富度', weight: 0.25 },
      { name: '语法与拼写', weight: 0.20 },
    ],
    aliases: {
      '内容要点': '内容',
      '立意与内容': '内容',
      '篇章结构': '结构',
      '连贯与衔接': '结构',
      '语言表达': '语言丰富度',
      '词汇句式': '语言丰富度',
      '语言准确性': '语法与拼写',
      '语法': '语法与拼写',
    },
  },
  english_translation: {
    primary: '意群理解',
    dims: [
      { name: '意群理解', weight: 0.35 },
      { name: '句法处理', weight: 0.25 },
      { name: '词义准确', weight: 0.25 },
      { name: '表达通顺', weight: 0.15 },
    ],
    aliases: {
      '理解': '意群理解',
      '句法': '句法处理',
      '长难句': '句法处理',
      '词义': '词义准确',
      '忠实度': '词义准确',
      '通顺度': '表达通顺',
      '流畅度': '表达通顺',
    },
  },
  english_other: {
    primary: '定位与理解',
    dims: [
      { name: '定位与理解', weight: 0.35 },
      { name: '推理与排除', weight: 0.30 },
      { name: '篇章与逻辑', weight: 0.15 },
      { name: '语言基础', weight: 0.20 },
    ],
    aliases: {
      '定位': '定位与理解',
      '理解': '定位与理解',
      '推理': '推理与排除',
      '篇章': '篇章与逻辑',
      '逻辑': '篇章与逻辑',
      '语言': '语言基础',
      '词汇与长难句': '语言基础',
    },
  },
  generic: {
    primary: '知识理解',
    dims: [
      { name: '知识理解', weight: 0.25 },
      { name: '概念辨析', weight: 0.15 },
      { name: '方法运用', weight: 0.25 },
      { name: '分析推理', weight: 0.15 },
      { name: '表达规范', weight: 0.10 },
      { name: '综合应用', weight: 0.10 },
    ],
    aliases: {
      '理解': '知识理解',
      '辨析': '概念辨析',
      '方法': '方法运用',
      '推理': '分析推理',
      '表达': '表达规范',
      '综合': '综合应用',
    },
  },
});

export function getCanonicalDimensions(subject, kind) {
  const s = String(subject || '').trim();
  const k = String(kind || '').trim();
  if (s === 'math' || s === 'math2' || s === 'math3') return CANONICAL_DIMENSIONS[s];
  if (s === 'mechanics') return CANONICAL_DIMENSIONS.mechanics;
  if (s === 'politics') return CANONICAL_DIMENSIONS.politics;
  if (/^english/.test(s)) {
    if (k === '小作文') return CANONICAL_DIMENSIONS.english_small_essay;
    if (k === '大作文') return CANONICAL_DIMENSIONS.english_big_essay;
    if (k === '翻译') return CANONICAL_DIMENSIONS.english_translation;
    return CANONICAL_DIMENSIONS.english_other;
  }
  return CANONICAL_DIMENSIONS.generic;
}

export const ERROR_TAXONOMY = Object.freeze({
  math: ['概念不清', '方法不会', '计算失误', '审题偏差', '条件未验', '步骤跳跃', '公式误用'],
  mechanics: ['受力图遗漏', '协调方程错误', '公式适用越界', '量纲或数量级错', '正负号混淆', '计算失误', '校核缺失'],
  politics: ['原理定位偏', '未结合材料', '概念张冠李戴', '多选漏选', '多选错选', '逻辑条理弱', '术语不规范'],
  english: ['定位偏差', '长难句切分错', '核心词义误判', '语法与拼写错', '词数不足', '格式或语域偏差', '漏译意群'],
  generic: ['概念不清', '要点遗漏', '方法偏差', '审题不准', '表达不规范'],
});

export function getErrorTagsForSubject(subject) {
  const s = String(subject || '').trim();
  if (s === 'math' || s === 'math2' || s === 'math3') return ERROR_TAXONOMY.math;
  if (s === 'mechanics') return ERROR_TAXONOMY.mechanics;
  if (s === 'politics') return ERROR_TAXONOMY.politics;
  if (/^english/.test(s)) return ERROR_TAXONOMY.english;
  return ERROR_TAXONOMY.generic;
}

export function normalizeSubject(subject) {
  const s = String(subject || '').trim();
  return SUBJECT_PROFILES[s] ? s : '';
}

export function assertSubjectScope(expected, actual) {
  const e = normalizeSubject(expected);
  const a = normalizeSubject(actual);
  return Boolean(e && a && e === a);
}

export function getSubjectProfile(subject) {
  return SUBJECT_PROFILES[String(subject || '').trim()] || null;
}

export function isObjectiveKind(subject, kind) {
  const prof = getSubjectProfile(subject);
  if (prof) return prof.objectiveKinds.includes(kind);
  return DEFAULT_OBJECTIVE.has(kind);
}

export function selectGradeTier(subject, kind, maxScore) {
  const prof = getSubjectProfile(subject);
  if (prof) {
    if (prof.strongTierKinds.includes(kind) || (maxScore != null && maxScore >= 15)) return 'strong';
    if (prof.objectiveKinds.includes(kind)) return 'cheap';
    return 'mid';
  }
  if (DEFAULT_STRONG.has(kind) || (maxScore != null && maxScore >= 15)) return 'strong';
  if (DEFAULT_OBJECTIVE.has(kind)) return 'cheap';
  return 'mid';
}
