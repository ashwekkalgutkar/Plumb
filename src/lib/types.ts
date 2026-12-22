export type Side = 'left' | 'right';
export type Verdict = 'meets' | 'misses' | 'cannot_assess';
export type Assessability = 'yes' | 'partly' | 'no';
export type BarLoadContext = 'warmup' | 'heavy' | 'unknown';

export const VERDICT_LABELS: Record<Verdict, string> = {
  meets: 'Meets standard',
  misses: 'Does not meet standard',
  cannot_assess: 'Cannot assess',
};

export interface Point2D {
  x: number;
  y: number;
}

export interface Landmark extends Point2D {
  z: number;
  visibility: number;
  observed: boolean; // visibility >= threshold; false = estimated/occluded (draw dashed)
}

/** Semantic landmark names extracted from MediaPipe 33-point pose. */
export type PoseLandmarkName =
  | 'nose'
  | 'left_eye'
  | 'right_eye'
  | 'left_ear'
  | 'right_ear'
  | 'left_shoulder'
  | 'right_shoulder'
  | 'left_elbow'
  | 'right_elbow'
  | 'left_wrist'
  | 'right_wrist'
  | 'left_hip'
  | 'right_hip'
  | 'left_knee'
  | 'right_knee'
  | 'left_ankle'
  | 'right_ankle'
  | 'left_heel'
  | 'right_heel'
  | 'left_foot_index'
  | 'right_foot_index';

export interface FramePose {
  frameIndex: number;
  timestampMs: number; // real decoded frame timestamp in milliseconds
  width: number;
  height: number;
  landmarks: Partial<Record<PoseLandmarkName, Landmark>>;
  personCount: number;
  allPersonLandmarks?: Array<Partial<Record<PoseLandmarkName, Landmark>>>;
}

export interface VideoMetadata {
  name: string;
  sizeBytes: number;
  mimeType: string;
  durationSec: number;
  width: number;
  height: number;
  estimatedFps: number;
}

export interface BarSample {
  frameIndex: number;
  timestampMs: number;
  x: number;
  y: number;
  radiusNorm?: number;
  confidence: number; // [0, 1] NCC template match score
  lost: boolean; // true => break bar path polyline, never invent
  source: 'auto' | 'user_seed' | 'tracked';
}

export interface RepSegment {
  repNumber: number;
  startFrame: number;
  bottomFrame: number;
  endFrame: number;
  startMs: number;
  bottomMs: number;
  endMs: number;
  romLegLengths: number;
  complete: boolean;
}

export interface IgnoredSegment {
  startFrame: number;
  endFrame: number;
  startMs: number;
  endMs: number;
  reason: 'walkout' | 'racking' | 'partial_rep';
  detail: string;
}

export interface MetricValue {
  value: number;
  unit: 'deg' | 'foot_lengths' | 'leg_lengths' | 'ratio' | 'norm_y';
  uncertainty: number; // ± propagated error in the same unit
  estimated: boolean; // true if any contributing landmark was low-visibility/proxied
  evidenceFrame: number;
  evidenceTimestampMs: number;
  geometryNote: string;
}

export interface RepMeasurements {
  repNumber: number;
  side: Side;
  midfootX: number; // dashed plumb line reference [0, 1]
  footY: number; // ground/sole baseline [0, 1]
  facingDir: -1 | 1; // -1 = facing left (toe.x < heel.x), +1 = facing right
  footLengthPx: number;
  legLengthPx: number;
  depthDiff?: MetricValue; // (hipY - kneeY) / legLength (+ = below parallel)
  barMidfootMean?: MetricValue; // mean signed or abs offset / footLength
  barMidfootMax?: MetricValue; // max abs offset / footLength
  barPathExcursion?: MetricValue; // (maxX - minX) / footLength
  backAngleBottom?: MetricValue; // torso angle vs horizontal floor (deg)
  ascentBackAngleDelta?: MetricValue; // ΔbackAngle over first 30% ascent (+ = chest rises first)
  heelLiftBottom?: MetricValue; // ΔheelY (upward positive) / footLength
  kneePastToeBottom?: MetricValue; // facing-normalized (kneeX - toeX) / footLength
  eyeGazePitch?: MetricValue; // ear→nose pitch vs horizontal (low confidence)
  barLostFraction: number;
  landmarkVisibility: Record<string, number>;
}

export type MeasurementKey =
  | 'depthDiff'
  | 'barMidfootMean'
  | 'barMidfootMax'
  | 'barPathExcursion'
  | 'backAngleBottom'
  | 'ascentBackAngleDelta'
  | 'heelLiftBottom'
  | 'kneePastToeBottom'
  | 'eyeGazePitch';

export interface RuleTolerance {
  label: string;
  metric: 'min' | 'max' | 'abs_max' | 'range' | 'advisory_range' | 'ascent_max_increase';
  value: number;
  maxValue?: number;
  unit: string;
  reason: string;
  heavyOnly?: boolean;
  warmupValue?: number;
}

export interface RuleDefinition {
  id: string;
  title: string;
  refPages: number[]; // reference pages 1–35 (PDF page - 3)
  paraphrase: string;
  requiredLandmarks: string[];
  assessable: Assessability;
  measurementKey: string | null; // unknown/null => Cannot assess
  sourceValue: string; // strictly what the PDF states
  ourTolerance?: RuleTolerance; // explicitly labelled engineering choice
  advisory?: boolean;
  feedbackMeet: string;
  feedbackMiss: string;
  feedbackCannotAssess: string;
  enabled: boolean;
  isCustom?: boolean;
}

export interface RuleFinding {
  repNumber: number;
  ruleId: string;
  title: string;
  refPages: number[];
  verdict: Verdict | null;
  advisory: boolean;
  measurement?: MetricValue;
  toleranceText?: string;
  reason: string;
  uncertaintyFlipped: boolean;
  actionableCue: string;
  sourceValue: string;
  evidenceFrame: number;
  evidenceTimestampMs: number;
}

export type SuitabilityIssueCode =
  | 'no_person'
  | 'multiple_people'
  | 'person_count_uncertain'
  | 'angled_or_front_view'
  | 'cropped_feet'
  | 'no_bar'
  | 'not_a_squat'
  | 'front_squat_suspected'
  | 'shoulder_occluded'
  | 'head_occluded';

export interface SuitabilityIssue {
  code: SuitabilityIssueCode;
  severity: 'refuse' | 'downgrade';
  message: string;
  evidence?: string;
}

export interface SuitabilityReport {
  status: 'ok' | 'downgraded' | 'refused';
  issues: SuitabilityIssue[];
}

export interface AnalysisResult {
  video: VideoMetadata;
  side: Side;
  facingDir: -1 | 1;
  poseBackend: 'worker-gpu' | 'worker-cpu' | 'main-gpu' | 'main-cpu';
  frames: FramePose[];
  barSamples: BarSample[];
  reps: RepSegment[];
  ignoredSegments: IgnoredSegment[];
  measurements: RepMeasurements[];
  suitability: SuitabilityReport;
  findings: RuleFinding[];
  barLoadContext: BarLoadContext;
  processedAtIso: string;
  processingMs: number;
}

export interface ExplainRequest {
  skillMarkdown: string;
  barLoadContext: BarLoadContext;
  suitability: SuitabilityReport;
  rules: RuleDefinition[];
  reps: RepSegment[];
  measurements: RepMeasurements[];
  findings: RuleFinding[];
}

export interface ExplainPayload {
  barLoadContext: BarLoadContext;
  suitability: SuitabilityReport;
  rules: RuleDefinition[];
  reps: RepSegment[];
  measurements: RepMeasurements[];
}

export interface ExplainResponse {
  source: 'llm' | 'template';
  model?: string;
  fallbackReason?: string;
  summary: string;
  topFix?: {
    ruleId: string;
    repNumber: number;
    title: string;
    explanation: string;
    cue: string;
    refPages: number[];
  };
  repNotes: Array<{
    repNumber: number;
    ruleId: string;
    explanation: string;
    cue: string;
    refPages: number[];
  }>;
}
