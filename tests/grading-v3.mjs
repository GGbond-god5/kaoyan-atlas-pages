// 批改引擎 v3.0 全学科与试卷结构专项回归测试
import assert from 'node:assert/strict';
import { allocatePaperDetailed, questionScore } from '../functions/_lib/scoring.js';
import { getCanonicalDimensions, selectGradeTier } from '../functions/_lib/subjects.js';
import { gradeSystemFor } from '../functions/_lib/prompts.js';
import {
  GRADING_VERSION,
  matchFillBlank,
  isDeterministicObjective,
  buildPreCheck,
  normalizeDimensions,
  reconcileGradeResult,
  gradeWithAi,
} from '../functions/_lib/grading.js';

// 1) 试卷结构分值（scoring.js）
assert.equal(questionScore('mechanics', '选择题'), 5);
assert.equal(questionScore('mechanics', '填空题'), 5);
assert.equal(questionScore('mechanics', '计算题', '中'), 20);
assert.equal(questionScore('english2', '翻译'), 15);
assert.equal(selectGradeTier('english2', '翻译', 15), 'strong');

const eng2Paper = [
  ...Array.from({ length: 20 }, () => ({ kind: '完形', difficulty: '中' })),
  ...Array.from({ length: 20 }, () => ({ kind: '阅读', difficulty: '中' })),
  ...Array.from({ length: 5 }, () => ({ kind: '新题型', difficulty: '中' })),
  { kind: '翻译', difficulty: '中' },
  { kind: '小作文', difficulty: '中' },
  { kind: '大作文', difficulty: '中' },
];
const eng2Alloc = allocatePaperDetailed('english2', eng2Paper, 'paper');
assert.equal(eng2Alloc.assigned, 100, '英语二整卷配分应精确为 100 分');
assert.equal(eng2Alloc.issues.length, 0);

const mechMixedPaper = [
  ...Array.from({ length: 6 }, () => ({ kind: '选择题', difficulty: '中' })), // 30
  ...Array.from({ length: 6 }, () => ({ kind: '计算题', difficulty: '中' })), // 120
];
const mechAlloc = allocatePaperDetailed('mechanics', mechMixedPaper, 'paper');
assert.equal(mechAlloc.assigned, 150, '807 混合选择与计算题整卷配分应为 150 分');
assert.equal(mechAlloc.issues.length, 0);

// 2) Tier 0: 807 前缀选择答案 + 政治多选题细化诊断（0 AI 调用）
let aiCallCount = 0;
const fakeAi = async () => { aiCallCount++; throw new Error('unexpected AI call'); };

const mechChoiceRes = await gradeWithAi(fakeAi, {}, {
  subject: 'mechanics',
  kind: '选择题',
  question: '由卡氏定理求位移...',
  answer: '（D）由卡氏定理，偏导数等于对应广义位移。',
  steps: ['步骤1'],
  selected: ['D'],
  maxScore: 5,
  reviewStatus: 'user_verified',
});
assert.equal(aiCallCount, 0);
assert.equal(mechChoiceRes.score, 5);
assert.equal(mechChoiceRes.grader, 'deterministic');
assert.equal(mechChoiceRes.gradingVersion, GRADING_VERSION);
assert.deepEqual(mechChoiceRes.errorTags, []);

const polMultiMiss = await gradeWithAi(fakeAi, {}, {
  subject: 'politics',
  kind: '多选题',
  question: '关于唯物辩证法，下列说法正确的是',
  answer: 'ABC',
  steps: ['解析'],
  selected: ['A', 'B'],
  maxScore: 2,
  reviewStatus: 'user_verified',
});
assert.equal(aiCallCount, 0);
assert.equal(polMultiMiss.score, 0);
assert.ok(polMultiMiss.missing.includes('漏选 C'), '政治多选漏选应明确提示漏选字母');
assert.ok(polMultiMiss.errorTags.includes('多选漏选'));
assert.deepEqual(Object.keys(polMultiMiss.dimensions), getCanonicalDimensions('politics', '多选题').dims.map((d) => d.name));

// 3) Tier 0: 数学 / 力学填空题标准等价快判（含真假阴性防护）
assert.equal(matchFillBlank('\\(\\dfrac{1}{4}\\)', '0.25'), true);
assert.equal(matchFillBlank('\\(\\frac{1}{4}\\)', '1/4'), true);
assert.equal(matchFillBlank('\\(\\dfrac23\\)', '2/3'), true);
assert.equal(matchFillBlank('\\(-4\\pi\\)', '-4π'), true);
assert.equal(matchFillBlank('\\(y = 2x\\)', 'y=2x'), true);
assert.equal(matchFillBlank('\\(\\frac{e-1}{e}\\)', '1-e^{-1}'), true, '纯常数表达式 1-e^{-1} 与 (e-1)/e 精确等价');
assert.equal(matchFillBlank('\\(\\ln(x+1)\\)', '\\ln|x+1|'), false, '含未知数的复杂符号变形交由 AI 判定，不武断判错');

const fillPayload = {
  subject: 'math',
  kind: '填空题',
  question: '求积分的值',
  answer: '\\(\\frac{4\\pi}{15}\\)',
  work: '4π/15',
  maxScore: 5,
  reviewStatus: 'user_verified',
};
assert.equal(isDeterministicObjective(fillPayload), true);
const fillRes = await gradeWithAi(fakeAi, {}, fillPayload);
assert.equal(aiCallCount, 0);
assert.equal(fillRes.score, 5);
assert.equal(fillRes.grader, 'deterministic-math');
assert.equal(fillRes.breakdown[0].point, '填空结果核对');

// 4) Tier 1 & Tier 2: 807 照片强制带图进二阶段 + 英语大小作文/翻译提示词与预处理差异
const captured = [];
const mockAi = (responses) => async (env, messages, jsonMode, userCfg, tier) => {
  captured.push({ messages, tier });
  const next = responses.shift();
  if (!next) throw new Error('no more mock responses');
  return next;
};

const fakeImg = 'data:image/jpeg;base64,' + Buffer.from('mech-diagram').toString('base64');
captured.length = 0;
const mechPhotoRes = await gradeWithAi(mockAi([
  { transcript: '列平衡方程 Fy=0', illegible: [], diagrams: ['绘制了简支梁受力图，标出了支座反力 FA、FB'] },
  { score: 16, level: '良好', comments: '受力分析清晰', breakdown: [
    { point: '受力分析', max: 5, score: 4, comment: 'ok' },
    { point: '变形协调', max: 5, score: 4, comment: 'ok' },
    { point: '公式计算', max: 10, score: 8, comment: 'ok' },
  ], dimensions: { '受力分析': '4/5', '变形协调': '4/5' }, errorTags: ['计算失误'], grammar: [{ original: 'should strip', corrected: 'ok', reason: 'test' }] },
]), {}, {
  subject: 'mechanics',
  kind: '计算题',
  question: '求图示超静定梁的支座反力，并作弯矩图。',
  answer: 'FA=10kN',
  maxScore: 20,
  images: [fakeImg],
  reviewStatus: 'user_verified',
});
assert.equal(captured.length, 2);
assert.ok(String(captured[0].messages[0].content).includes('转写员'), 'Stage 1 必须保留转写员关键字');
assert.ok(String(captured[0].messages[1].content[0].text).includes('807 材料力学'), 'Stage 1 应附带科目上下文');
const stage2Images = captured[1].messages[1].content.filter((p) => p.type === 'image_url');
assert.equal(stage2Images.length, 1, '807 力学习题即使字迹全清晰，Stage 2 也必须保留原图核查受力图/弯矩图');
assert.equal(captured[1].tier, 'vision');
assert.deepEqual(mechPhotoRes.grammar, [], '非英语科目必须剥离 grammar 字段');
assert.deepEqual(mechPhotoRes.upgrades, [], '非英语科目必须剥离 upgrades 字段');
assert.equal(Object.keys(mechPhotoRes.dimensions).length, 6);
assert.equal(mechPhotoRes.dimensions['受力分析与平衡方程'], '3/4');

// 5) Tier 2 预处理：英语一/二作文词数、格式、分档与政治多小问拆分
const eng2EssayPre = buildPreCheck('english2', '大作文', 'Write an essay based on the chart.', 'The chart illustrates mobile growth.\n\nOverall it increased.', 15);
assert.equal(eng2EssayPre.essay.wordCount, 8);
assert.equal(eng2EssayPre.essay.paragraphCount, 2);
assert.equal(eng2EssayPre.essay.underLength, true);
assert.ok(gradeSystemFor('english2', '大作文').includes('13–15'));
assert.ok(gradeSystemFor('english', '大作文').includes('17–20'));
assert.ok(gradeSystemFor('english2', '翻译').includes('英语二段落翻译'));

const eng1SmallPre = buildPreCheck('english', '小作文', 'Write a letter of suggestion.', 'Dear Editor,\n\nI am writing to suggest.\n\nYours sincerely,\nLi Ming', 10);
assert.equal(eng1SmallPre.essay.hasSalutation, true);
assert.equal(eng1SmallPre.essay.hasSignOff, true);

const polPre = buildPreCheck('politics', '分析题', '（1）为什么说实践是检验真理的标准？（2）结合材料谈谈认识论启示。', '答：...', 10);
assert.equal(polPre.subQuestionCount, 2);

// 6) Tier 3 自洽校核与矛盾触发重算
captured.length = 0;
const repairedRes = await gradeWithAi(mockAi([
  // 首轮严重矛盾：breakdown 合计 3 分，但 score 写了 15 分（差 12 > 5）
  { score: 15, comments: '初稿矛盾', breakdown: [
    { point: '步骤一', max: 5, score: 2, comment: '一般' },
    { point: '步骤二', max: 15, score: 1, comment: '严重错误' },
  ], dimensions: {} },
  // 复核轮修复：总分与分点对齐为 11 分
  { score: 11, comments: '已复算各步得分', breakdown: [
    { point: '步骤一', max: 5, score: 4, comment: '方向正确' },
    { point: '步骤二', max: 15, score: 7, comment: '中间推导有瑕疵' },
  ], dimensions: { '方法选择': '3/4', '计算': '3/5' } },
]), {}, {
  subject: 'math',
  kind: '解答题',
  question: '求极值',
  answer: 'min=-1/e',
  work: '令导数为0得...',
  maxScore: 20,
  reviewStatus: 'user_verified',
});
assert.equal(captured.length, 2, '分点与总分偏差过大时应触发 1 次自洽复核');
assert.equal(repairedRes.score, 11);
assert.equal(repairedRes.confidence, 'medium');

// 小幅漂移直接校准到 breakdown 之和，维度总和精确等于 score
const calibrated = reconcileGradeResult({
  score: 9,
  comments: '整体较好',
  breakdown: [
    { point: '部分A', max: 4, score: 3, comment: 'ok' },
    { point: '部分B', max: 4, score: 4, comment: 'ok' },
  ],
  dimensions: {},
}, {
  subject: 'english2',
  kind: '大作文',
  max: 15,
  canScore: true,
  preCheck: { essay: { wordCount: 155, paragraphCount: 3, targetMin: 140, targetMax: 180, underLength: false } },
  isEnglishEssay: true,
});
// breakdown max=8 会等比例缩放到 15 (7.5 + 7.5), score 3/4 与 4/4 同步缩放到 5.5 + 7.5 = 13
assert.equal(calibrated.breakdown.reduce((s, x) => s + x.max, 0), 15);
assert.equal(calibrated.score, calibrated.breakdown.reduce((s, x) => s + x.score, 0));
assert.equal(calibrated.metrics.band, '第五档');
const dimEntries = Object.values(normalizeDimensions({}, 'math', '解答题', 12, 7.5));
const dimScoreSum = dimEntries.reduce((s, v) => s + Number(v.split('/')[0]), 0);
const dimMaxSum = dimEntries.reduce((s, v) => s + Number(v.split('/')[1]), 0);
assert.equal(dimMaxSum, 12, '六维满分之和应精确等于 12');
assert.equal(dimScoreSum, 7.5, '六维得分之和应精确等于 7.5');

console.log('grading v3 checks passed');
