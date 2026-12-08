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
    question: '页面主布局是否出现内容明显超出右侧视口或意外的横向截断？',
    criteria: {
      true_description:
        '正文、导航栏、表格或卡片明显顶出屏幕右边缘，或出现本不应存在的页面级横向溢出与截断。',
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

export function buildRules(options: {
  includeDefaultRules?: boolean;
  customChecks?: CustomCheckInput[];
}): AuditRule[] {
  const { includeDefaultRules = true, customChecks = [] } = options;
  const rules: AuditRule[] = includeDefaultRules ? [...DEFAULT_RULES] : [];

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
