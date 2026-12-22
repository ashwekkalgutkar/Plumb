import { z } from 'zod';
import { parse } from 'yaml';
import type { RuleDefinition, RuleTolerance } from './types';

const toleranceSchema = z
  .object({
    label: z.string().min(1),
    metric: z.enum(['min', 'max', 'abs_max', 'range', 'advisory_range', 'ascent_max_increase']),
    value: z.number().finite(),
    max_value: z.number().finite().optional(),
    warmup_value: z.number().finite().optional(),
    unit: z.string().min(1),
    reason: z.string().min(1),
    heavy_only: z.boolean().optional(),
  })
  .strict()
  .transform(
    ({ max_value, warmup_value, heavy_only, ...tolerance }): RuleTolerance => ({
      ...tolerance,
      ...(max_value === undefined ? {} : { maxValue: max_value }),
      ...(warmup_value === undefined ? {} : { warmupValue: warmup_value }),
      ...(heavy_only === undefined ? {} : { heavyOnly: heavy_only }),
    })
  );

const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    title: z.string().min(1),
    ref_pages: z.array(z.number().int().min(1).max(35)).min(1),
    paraphrase: z.string(),
    required_landmarks: z.array(z.string()),
    assessable: z.enum(['yes', 'partly', 'no']),
    measurement_key: z.string().nullable(),
    source_value: z.string(),
    our_tolerance: toleranceSchema.optional(),
    advisory: z.boolean().optional(),
    feedback_meet: z.string(),
    feedback_miss: z.string(),
    feedback_cannot_assess: z.string(),
    enabled: z.boolean(),
  })
  .strict()
  .transform(
    ({
      ref_pages,
      required_landmarks,
      measurement_key,
      source_value,
      our_tolerance,
      feedback_meet,
      feedback_miss,
      feedback_cannot_assess,
      ...rule
    }): RuleDefinition => ({
      ...rule,
      refPages: ref_pages,
      requiredLandmarks: required_landmarks,
      measurementKey: measurement_key,
      sourceValue: source_value,
      ...(our_tolerance === undefined ? {} : { ourTolerance: our_tolerance }),
      feedbackMeet: feedback_meet,
      feedbackMiss: feedback_miss,
      feedbackCannotAssess: feedback_cannot_assess,
    })
  );

const documentSchema = z
  .object({
    version: z.string().min(1),
    reference_note: z.string().min(1),
    rules: z.array(ruleSchema),
  })
  .strict();

const normalizedToleranceSchema = z
  .object({
    label: z.string().min(1),
    metric: z.enum(['min', 'max', 'abs_max', 'range', 'advisory_range', 'ascent_max_increase']),
    value: z.number().finite(),
    maxValue: z.number().finite().optional(),
    warmupValue: z.number().finite().optional(),
    unit: z.string().min(1),
    reason: z.string().min(1),
    heavyOnly: z.boolean().optional(),
  })
  .strict();

export const rulebookResponseSchema = z.array(
  z
    .object({
      id: z.string().regex(/^[a-z][a-z0-9_]*$/),
      title: z.string().min(1),
      refPages: z.array(z.number().int().min(1).max(35)).min(1),
      paraphrase: z.string(),
      requiredLandmarks: z.array(z.string()),
      assessable: z.enum(['yes', 'partly', 'no']),
      measurementKey: z.string().nullable(),
      sourceValue: z.string(),
      ourTolerance: normalizedToleranceSchema.optional(),
      advisory: z.boolean().optional(),
      feedbackMeet: z.string(),
      feedbackMiss: z.string(),
      feedbackCannotAssess: z.string(),
      enabled: z.boolean(),
    })
    .strict()
);

export function parseRulebookYaml(source: string): RuleDefinition[] {
  const document = documentSchema.parse(parse(source));
  const ids = new Set<string>();
  for (const rule of document.rules) {
    if (ids.has(rule.id)) throw new Error(`Duplicate rule id "${rule.id}" in rules.yaml.`);
    ids.add(rule.id);
  }
  return document.rules;
}
