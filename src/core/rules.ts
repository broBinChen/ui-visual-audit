import type { AuditRule, CustomCheckInput, NoulRule, ScoreRule } from '../types.js';

export const DEFAULT_NOUL_RULES: NoulRule[] = [
  {
    id: 'broken_image',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '页面中是否存在加载失败的图片、裂图图标或异常空白的图片占位框？',
    criteria: {
      true_description:
        '可见浏览器默认裂图图标、仅显示替代文字(alt)的破损图片框，或本应展示内容但明显加载失败的空白图片区域。',
      false_description:
        '所有可见图片均已正常渲染；不包含刻意设计的纯色装饰块、占位骨架屏或无图纯文字排版。',
    },
  },
  {
    id: 'text_overlap',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '页面中是否存在文字相互重叠、文字溢出容器边界或被非预期硬裁切的情况？',
    criteria: {
      true_description:
        '两段文字直接叠压在一起导致难以阅读，或文字冲出按钮/卡片/容器边框，或文字边缘被容器生硬切掉一半。',
      false_description:
        '文字排版清晰无重叠；不包含刻意设计的单行省略号(...)截断或正常的图文叠加卡片标题。',
    },
  },
  {
    id: 'horizontal_overflow',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '页面主布局是否出现内容明显超出视口左右边界或意外的横向截断？',
    criteria: {
      true_description:
        '正文、导航栏、表格或卡片明显顶出屏幕左边缘或右边缘（含 RTL 布局），或出现本不应存在的页面级横向溢出与截断。',
      false_description:
        '页面主布局完整适配当前视口宽度；不包含明确作为横向轮播、可滑动标签栏或代码块的局部横向滚动组件。',
    },
  },
  {
    id: 'low_contrast',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '页面中是否存在正文或关键交互文字与背景颜色过于接近、导致肉眼难以辨认的情况？',
    criteria: {
      true_description:
        '标题、正文、按钮文案或表单标签的颜色与背景几乎融为一体（例如浅灰字配白底、深灰字配黑底），阅读困难。',
      false_description:
        '主要文字与交互元素清晰易读；不包含刻意弱化的禁用态按钮、辅助提示文案或背景装饰水印。',
    },
  },
  {
    id: 'modal_clipping',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '如果页面当前展示了弹窗、下拉菜单、气泡提示或悬浮层，它是否被父容器错误裁切或被其他元素异常遮挡？',
    criteria: {
      true_description:
        '存在打开的弹窗、下拉框或悬浮菜单，但其边缘被父容器 overflow 意外截断，或被错误的 z-index 层级遮挡内容。',
      false_description:
        '页面当前没有打开的悬浮层，或者已打开的弹窗、下拉菜单与悬浮层显示完整且层级正确。',
    },
  },
];

export const DEFAULT_SCORE_RULES: ScoreRule[] = [
  {
    id: 'layout_alignment',
    type: 'score',
    level: 'warning',
    question: '请综合评估当前页面的元素对齐工整度、间距一致性以及视觉层级清晰度。',
    criteria: [
      '0 - 极差：元素严重错位、间距杂乱无章，缺乏基本视觉结构。',
      '1 - 较差：多处明显对齐偏差或拥挤失衡，影响阅读体验。',
      '2 - 一般：整体可用，但存在局部对齐不齐、留白不均或层级不够清晰的问题。',
      '3 - 良好：布局整齐、间距协调、主次视觉层级明确，仅有极轻微瑕疵。',
      '4 - 极佳：对齐精准、留白节奏克制统一、视觉层级非常清晰专业。',
    ],
    warnAtOrBelow: 1.5,
  },
];

export const DEFAULT_RULES: AuditRule[] = [...DEFAULT_NOUL_RULES, ...DEFAULT_SCORE_RULES];

export const DEFAULT_COMPARE_NOUL_RULES: NoulRule[] = [
  {
    id: 'layout_consistency',
    type: 'noul',
    level: 'blocker',
    failWhen: 'false',
    question: '右侧 Actual 实际页面的整体布局结构、模块排布和主次层级是否与左侧 Design 设计稿基本一致？',
    criteria: {
      true_description:
        '左右两侧的页面骨架、栏数、卡片排布顺序、对齐方式与核心区域占比基本一致；允许存在轻微像素级差异或真实数据长度不同。',
      false_description:
        '右侧实际页面的布局结构发生明显变化（例如多栏变单栏、模块顺序错乱、对齐方式跑偏或主要区块比例严重失真）。',
    },
  },
  {
    id: 'style_deviation',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '右侧 Actual 实际页面的主题配色、按钮风格或字体视觉层级是否明显偏离左侧 Design 设计稿？',
    criteria: {
      true_description:
        '品牌主色、背景色、主按钮样式（填充/描边/圆角）或标题与正文的大小对比明显不符合设计稿规范。',
      false_description:
        '整体配色、按钮形态、边框圆角与字号层级与设计稿风格一致；忽略操作系统字体渲染微差。',
    },
  },
  {
    id: 'missing_elements',
    type: 'noul',
    level: 'blocker',
    failWhen: 'true',
    question: '对比左侧 Design 设计稿，右侧 Actual 实际页面是否遗漏了核心功能模块、关键按钮、图标或重要结构文案？',
    criteria: {
      true_description:
        '设计稿中的重要组件、主操作按钮、导航项、关键标签或价格/标题区域在右侧实际页面中缺失或未渲染。',
      false_description:
        '设计稿中的所有核心结构元素在右侧实际页面均已呈现；不包含正常的业务真实数据差异（如动态日期、用户头像或列表实时文案不同于占位符）。',
    },
  },
];

export const DEFAULT_COMPARE_SCORE_RULES: ScoreRule[] = [
  {
    id: 'design_fidelity',
    type: 'score',
    level: 'warning',
    question: '对比左侧 Design 设计稿与右侧 Actual 实际页面，请综合评估视觉还原度。',
    criteria: [
      '0 - 极低：布局、配色与核心元素均严重偏离设计稿，几乎不可识别为同一页面。',
      '1 - 较低：存在明显结构错位、关键组件缺失或主题风格大幅偏离。',
      '2 - 一般：主干结构相近，但多处间距、配色、字号或组件细节与设计稿有明显差距。',
      '3 - 较高：整体布局、配色与组件形态高度还原，仅存在轻微细节或动态数据差异。',
      '4 - 极高：布局、配色、字体层级与组件细节几乎精准复刻设计稿。',
    ],
    warnAtOrBelow: 2.0,
  },
];

export const DEFAULT_COMPARE_RULES: AuditRule[] = [
  ...DEFAULT_COMPARE_NOUL_RULES,
  ...DEFAULT_COMPARE_SCORE_RULES,
];

export function buildRules(options: {
  includeDefaultRules?: boolean;
  customChecks?: CustomCheckInput[];
}): AuditRule[] {
  return mergeRules(DEFAULT_RULES, options);
}

export function buildCompareRules(options: {
  includeDefaultRules?: boolean;
  customChecks?: CustomCheckInput[];
}): AuditRule[] {
  return mergeRules(DEFAULT_COMPARE_RULES, options);
}

function mergeRules(
  defaults: AuditRule[],
  options: {
    includeDefaultRules?: boolean;
    customChecks?: CustomCheckInput[];
  },
): AuditRule[] {
  const { includeDefaultRules = true, customChecks = [] } = options;
  const rules: AuditRule[] = includeDefaultRules ? [...defaults] : [];

  customChecks.forEach((check, index) => {
    const id = check.id?.trim() || `custom_check_${index + 1}`;
    rules.push({
      id,
      type: 'noul',
      level: check.level ?? 'blocker',
      question: check.question,
      // Custom checks default to positive assertions ("Yes" = pass, "No" = fail).
      failWhen: check.failWhen ?? 'false',
      criteria: check.criteria,
    });
  });

  if (rules.length === 0) {
    throw new Error('At least one audit rule must be enabled.');
  }

  return rules;
}
