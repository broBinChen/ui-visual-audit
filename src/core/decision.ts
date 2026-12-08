import { GoogleGenAI, type ImageContent, type TextContent } from '@google/genai';
import type {
  AuditRule,
  CaptureArtifact,
  DecisionEvaluateOptions,
  DecisionEvaluateResult,
  NoulEvaluation,
  RuleEvaluation,
  ScoreEvaluation,
} from '../types.js';

export const DEFAULT_DECISION_MODEL = 'gemini-decision-1';
export const DEFAULT_THRESHOLD = 0.8;

export async function evaluateVisualRules(
  artifact: CaptureArtifact,
  rules: AuditRule[],
  options: DecisionEvaluateOptions = {},
): Promise<DecisionEvaluateResult> {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY. Set GEMINI_API_KEY in environment or pass apiKey option.');
  }

  const model = options.model ?? DEFAULT_DECISION_MODEL;
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const resolution = options.resolution ?? 'high';
  const includeDomHintsInPrompt = options.includeDomHintsInPrompt ?? true;

  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
  });

  const imageBlock: ImageContent = {
    type: 'image',
    data: artifact.screenshotBase64,
    mime_type: artifact.mimeType,
    resolution,
  };

  const inputBlocks: Array<ImageContent | TextContent> = [imageBlock];

  if (options.extraContextText) {
    inputBlocks.push({
      type: 'text',
      text: options.extraContextText,
    });
  }

  if (includeDomHintsInPrompt) {
    const contextText = formatDomContextText(artifact);
    inputBlocks.push({
      type: 'text',
      text: contextText,
    });
  }

  const questions: Record<
    string,
    | {
        type: 'noul';
        instructions: string;
        criteria?: { true_description?: string; false_description?: string };
      }
    | {
        type: 'score';
        instructions: string;
        criteria: string[];
      }
  > = {};

  for (const rule of rules) {
    if (rule.type === 'noul') {
      questions[rule.id] = {
        type: 'noul',
        instructions: rule.question,
        criteria: rule.criteria,
      };
    } else {
      questions[rule.id] = {
        type: 'score',
        instructions: rule.question,
        criteria: rule.criteria,
      };
    }
  }

  const startedAt = Date.now();
  const response = await ai.decisions.create({
    model,
    input: inputBlocks,
    questions,
  });
  const decisionLatencyMs = Date.now() - startedAt;

  const answers = response.answers ?? {};
  const evaluations: RuleEvaluation[] = rules.map((rule) => {
    const rawAnswer = answers[rule.id];
    if (!rawAnswer) {
      throw new Error(`Model did not return an answer for rule "${rule.id}".`);
    }

    if (rule.type === 'noul') {
      if (rawAnswer.type !== 'noul') {
        throw new Error(`Expected noul answer for rule "${rule.id}", got "${rawAnswer.type}".`);
      }

      const probability = roundNumber(rawAnswer.noul);
      const confidence = roundNumber(rawAnswer.confidence);
      const triggered =
        rule.failWhen === 'true' ? probability >= threshold : probability < threshold;

      const evaluation: NoulEvaluation = {
        id: rule.id,
        type: 'noul',
        level: rule.level,
        question: rule.question,
        failWhen: rule.failWhen,
        probability,
        confidence,
        triggered,
      };
      return evaluation;
    }

    if (rawAnswer.type !== 'score') {
      throw new Error(`Expected score answer for rule "${rule.id}", got "${rawAnswer.type}".`);
    }

    const score = roundNumber(rawAnswer.score);
    const confidence = roundNumber(rawAnswer.confidence);
    const evaluation: ScoreEvaluation = {
      id: rule.id,
      type: 'score',
      level: rule.level,
      question: rule.question,
      score,
      maxScore: Math.max(0, rule.criteria.length - 1),
      confidence,
      probabilities: rawAnswer.probabilities,
      legend: rawAnswer.legend,
      warnAtOrBelow: rule.warnAtOrBelow,
      triggered: score <= rule.warnAtOrBelow,
    };
    return evaluation;
  });

  return {
    evaluations,
    usage: response.usage
      ? {
          totalInputTokens: response.usage.total_input_tokens,
          initialInputTokens: response.usage.initial_input_tokens,
          totalCachedTokens: response.usage.total_cached_tokens,
        }
      : undefined,
    decisionLatencyMs,
  };
}

function formatDomContextText(artifact: CaptureArtifact): string {
  const {
    viewport,
    viewportSize,
    colorScheme,
    locale,
    selector,
    sliceIndex,
    totalSlices,
    scrollY,
    domHints,
  } = artifact;
  const lines = [
    `Viewport: ${viewport} (${viewportSize.width}x${viewportSize.height})`,
    colorScheme ? `Color scheme: ${colorScheme}` : null,
    locale ? `Locale: ${locale}` : null,
    selector ? `Target selector: ${selector}` : 'Target: viewport',
    sliceIndex && totalSlices
      ? `Scroll slice: ${sliceIndex}/${totalSlices} (scrollY=${scrollY ?? 0}px). Note: fixed/sticky headers or navbars repeating across scrolled slices are normal layout behavior.`
      : null,
    `DOM broken images in current viewport: ${domHints.brokenImages.length}`,
    `DOM horizontal overflow px: ${domHints.horizontalOverflowPx}`,
    `Console errors count: ${domHints.consoleErrors.length}`,
  ].filter((line): line is string => Boolean(line));

  if (domHints.brokenImages.length > 0) {
    lines.push(
      `Broken image sources: ${domHints.brokenImages
        .slice(0, 5)
        .map((item) => item.src || '(empty src)')
        .join(', ')}`,
    );
  }

  return `Auxiliary browser DOM diagnostics (use together with visual evidence in the screenshot):\n${lines.join('\n')}`;
}

function roundNumber(value: number): number {
  return Math.round(value * 10000) / 10000;
}
