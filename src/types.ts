export type ViewportPreset = 'desktop' | 'mobile';
export type ColorScheme = 'light' | 'dark' | 'no-preference';

export interface ViewportSize {
  width: number;
  height: number;
}

export const VIEWPORT_PRESETS: Record<ViewportPreset, ViewportSize> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

export type RuleLevel = 'blocker' | 'warning';
export type RuleFailWhen = 'true' | 'false';
export type ImageResolution = 'low' | 'medium' | 'high' | 'ultra_high';

export interface NoulRuleCriteria {
  true_description?: string;
  false_description?: string;
}

export interface NoulRule {
  id: string;
  type: 'noul';
  level: RuleLevel;
  question: string;
  criteria?: NoulRuleCriteria;
  /**
   * "true": defect-check rule (fails when P(true) >= threshold)
   * "false": assertion rule (fails when P(true) < threshold)
   */
  failWhen: RuleFailWhen;
}

export interface ScoreRule {
  id: string;
  type: 'score';
  level: RuleLevel;
  question: string;
  /**
   * Ordered 0-based rubric descriptions (index i maps to numeric score i).
   */
  criteria: string[];
  /**
   * Triggers a warning/failure when expected score <= warnAtOrBelow.
   */
  warnAtOrBelow: number;
}

export type AuditRule = NoulRule | ScoreRule;

export interface CustomCheckInput {
  id?: string;
  question: string;
  failWhen?: RuleFailWhen;
  level?: RuleLevel;
  criteria?: NoulRuleCriteria;
}

export interface BrokenImageHint {
  src: string;
  alt: string;
}

export interface DomHints {
  brokenImages: BrokenImageHint[];
  horizontalOverflowPx: number;
  consoleErrors: string[];
}

export type BrowserChannel = 'chrome' | 'chrome-beta' | 'msedge' | 'chromium';

export interface CookieInput {
  name: string;
  value: string;
}

export interface CaptureOptions {
  url: string;
  viewports?: ViewportPreset[];
  colorSchemes?: ColorScheme[];
  locales?: string[];
  localStorage?: Record<string, string>;
  cookies?: CookieInput[];
  queryParams?: Record<string, string>;
  selector?: string;
  scrollSlices?: boolean;
  sliceOverlapPx?: number;
  maxSlices?: number;
  outputDir?: string;
  waitMs?: number;
  navigationTimeoutMs?: number;
  networkIdleTimeoutMs?: number;
  storageStatePath?: string;
  browserChannel?: BrowserChannel;
  executablePath?: string;
}

export interface CaptureArtifact {
  url: string;
  viewport: ViewportPreset;
  viewportSize: ViewportSize;
  colorScheme?: ColorScheme;
  locale?: string;
  selector?: string;
  sliceIndex?: number;
  totalSlices?: number;
  scrollY?: number;
  screenshotPath: string;
  screenshotBase64: string;
  mimeType: 'image/png';
  domHints: DomHints;
  captureLatencyMs: number;
}

export interface NoulEvaluation {
  id: string;
  type: 'noul';
  level: RuleLevel;
  question: string;
  failWhen: RuleFailWhen;
  probability: number;
  confidence: number;
  triggered: boolean;
}

export interface ScoreEvaluation {
  id: string;
  type: 'score';
  level: RuleLevel;
  question: string;
  score: number;
  maxScore: number;
  confidence: number;
  probabilities: Record<string, number>;
  legend: Record<string, string>;
  warnAtOrBelow: number;
  triggered: boolean;
}

export type RuleEvaluation = NoulEvaluation | ScoreEvaluation;

export interface DecisionUsage {
  totalInputTokens?: number;
  initialInputTokens?: number;
  totalCachedTokens?: number;
}

export interface DecisionEvaluateOptions {
  apiKey?: string;
  model?: string;
  resolution?: ImageResolution;
  includeDomHintsInPrompt?: boolean;
  extraContextText?: string;
  threshold?: number;
}

export interface DecisionEvaluateResult {
  evaluations: RuleEvaluation[];
  usage?: DecisionUsage;
  decisionLatencyMs: number;
}

export interface AuditOptions {
  url: string;
  viewport?: ViewportPreset;
  viewports?: ViewportPreset[];
  colorSchemes?: ColorScheme[];
  locales?: string[];
  localStorage?: Record<string, string>;
  cookies?: CookieInput[];
  queryParams?: Record<string, string>;
  selector?: string;
  scrollSlices?: boolean;
  sliceOverlapPx?: number;
  maxSlices?: number;
  outputDir?: string;
  keepScreenshot?: boolean;
  waitMs?: number;
  navigationTimeoutMs?: number;
  networkIdleTimeoutMs?: number;
  storageStatePath?: string;
  browserChannel?: BrowserChannel;
  executablePath?: string;
  threshold?: number;
  customChecks?: CustomCheckInput[];
  includeDefaultRules?: boolean;
  apiKey?: string;
  model?: string;
  resolution?: ImageResolution;
  includeDomHintsInPrompt?: boolean;
  checkDiff?: boolean;
  baseRef?: string;
  cwd?: string;
  concurrency?: number;
}

export interface DiffFilterOptions {
  cwd?: string;
  baseRef?: string;
  extraExtensions?: string[];
  extraPathPrefixes?: string[];
}

export interface DiffFilterResult {
  hasUiChanges: boolean;
  changedFiles: string[];
  matchedUiFiles: string[];
  mode: 'working-tree' | 'base-ref' | 'no-head' | 'not-git';
}

export interface AuditSummary {
  totalChecks: number;
  blockersFailed: number;
  warnings: number;
}

export type AuditStatus = 'passed' | 'failed' | 'skipped';

export interface AuditResult {
  status: AuditStatus;
  passed: boolean;
  url: string;
  viewport: ViewportPreset;
  colorScheme?: ColorScheme;
  locale?: string;
  selector?: string;
  sliceIndex?: number;
  totalSlices?: number;
  scrollY?: number;
  screenshotPath?: string;
  domHints?: DomHints;
  summary: AuditSummary;
  failures: RuleEvaluation[];
  warnings: RuleEvaluation[];
  checks: RuleEvaluation[];
  usage?: DecisionUsage;
  latencyMs: number;
  skipReason?: string;
  matchedUiFiles?: string[];
}

export interface MultiViewportAuditResult {
  status: AuditStatus;
  passed: boolean;
  url: string;
  viewports: ViewportPreset[];
  colorSchemes?: ColorScheme[];
  locales?: string[];
  scrollSlices?: boolean;
  selector?: string;
  summary: AuditSummary;
  results: AuditResult[];
  usage?: DecisionUsage;
  latencyMs: number;
  skipReason?: string;
  matchedUiFiles?: string[];
}

export interface DesignCompareOptions {
  designPath: string;
  url: string;
  viewport?: ViewportPreset;
  colorScheme?: ColorScheme;
  locale?: string;
  localStorage?: Record<string, string>;
  cookies?: CookieInput[];
  queryParams?: Record<string, string>;
  selector?: string;
  outputDir?: string;
  keepScreenshot?: boolean;
  waitMs?: number;
  navigationTimeoutMs?: number;
  networkIdleTimeoutMs?: number;
  storageStatePath?: string;
  browserChannel?: BrowserChannel;
  executablePath?: string;
  threshold?: number;
  customChecks?: CustomCheckInput[];
  includeDefaultRules?: boolean;
  apiKey?: string;
  model?: string;
  resolution?: ImageResolution;
  checkDiff?: boolean;
  baseRef?: string;
  cwd?: string;
}

export interface DesignCompareResult {
  status: AuditStatus;
  passed: boolean;
  designPath: string;
  url: string;
  viewport: ViewportPreset;
  colorScheme?: ColorScheme;
  locale?: string;
  selector?: string;
  comparisonImagePath?: string;
  domHints?: DomHints;
  summary: AuditSummary;
  failures: RuleEvaluation[];
  warnings: RuleEvaluation[];
  checks: RuleEvaluation[];
  usage?: DecisionUsage;
  latencyMs: number;
  skipReason?: string;
  matchedUiFiles?: string[];
}
