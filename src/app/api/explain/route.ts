import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  buildExplanationPrompt,
  buildTemplateExplanation,
  explainPayloadSchema,
  validateModelExplanation,
} from '@/lib/explanation';
import { parseRulebookYaml, rulebookResponseSchema } from '@/lib/rulebookConfig';
import { evaluateMeasurements } from '@/lib/ruleEngine';
import type { ExplainRequest, RuleDefinition } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function staticRuleMetadata(rule: RuleDefinition) {
  const tolerance = rule.ourTolerance;
  return {
    id: rule.id,
    title: rule.title,
    refPages: rule.refPages,
    paraphrase: rule.paraphrase,
    requiredLandmarks: rule.requiredLandmarks,
    assessable: rule.assessable,
    measurementKey: rule.measurementKey,
    sourceValue: rule.sourceValue,
    advisory: Boolean(rule.advisory),
    feedbackMeet: rule.feedbackMeet,
    feedbackMiss: rule.feedbackMiss,
    feedbackCannotAssess: rule.feedbackCannotAssess,
    tolerance: tolerance
      ? {
          label: tolerance.label,
          metric: tolerance.metric,
          hasMaxValue: tolerance.maxValue !== undefined,
          hasWarmupValue: tolerance.warmupValue !== undefined,
          unit: tolerance.unit,
          reason: tolerance.reason,
          heavyOnly: tolerance.heavyOnly ?? null,
        }
      : null,
  };
}

function mergeClientSettings(
  canonicalRules: RuleDefinition[],
  clientRules: RuleDefinition[]
): RuleDefinition[] {
  const clientById = new Map(clientRules.map((rule) => [rule.id, rule]));
  if (clientById.size !== clientRules.length || clientById.size !== canonicalRules.length) {
    throw new Error('The submitted rule list does not match the canonical rulebook.');
  }

  return canonicalRules.map((canonical) => {
    const submitted = clientById.get(canonical.id);
    if (!submitted || !isDeepStrictEqual(staticRuleMetadata(canonical), staticRuleMetadata(submitted))) {
      throw new Error(`Rule metadata for "${canonical.id}" does not match rules.yaml.`);
    }
    if (Boolean(canonical.ourTolerance) !== Boolean(submitted.ourTolerance)) {
      throw new Error(`Tolerance configuration for "${canonical.id}" is invalid.`);
    }

    return {
      ...canonical,
      enabled: submitted.enabled,
      ...(canonical.ourTolerance && submitted.ourTolerance
        ? {
            ourTolerance: {
              ...canonical.ourTolerance,
              value: submitted.ourTolerance.value,
              ...(submitted.ourTolerance.maxValue === undefined
                ? {}
                : { maxValue: submitted.ourTolerance.maxValue }),
              ...(submitted.ourTolerance.warmupValue === undefined
                ? {}
                : { warmupValue: submitted.ourTolerance.warmupValue }),
            },
          }
        : {}),
    };
  });
}

function providerEndpoint(baseUrl: string | undefined): string {
  const base = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

async function explainWithModel(
  request: ExplainRequest,
  apiKey: string,
  model: string
): Promise<unknown> {
  const prompt = buildExplanationPrompt(request);
  const response = await fetch(providerEndpoint(process.env.LLM_BASE_URL), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`LLM request failed with status ${response.status}.`);

  const providerBody: unknown = await response.json();
  const content =
    providerBody &&
    typeof providerBody === 'object' &&
    'choices' in providerBody &&
    Array.isArray(providerBody.choices) &&
    providerBody.choices[0] &&
    typeof providerBody.choices[0] === 'object' &&
    'message' in providerBody.choices[0] &&
    providerBody.choices[0].message &&
    typeof providerBody.choices[0].message === 'object' &&
    'content' in providerBody.choices[0].message
      ? providerBody.choices[0].message.content
      : undefined;
  if (typeof content !== 'string') {
    throw new Error('LLM response did not contain JSON text.');
  }
  return JSON.parse(content) as unknown;
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const parsedPayload = explainPayloadSchema.safeParse(rawBody);
  if (!parsedPayload.success) {
    return Response.json(
      { error: 'Explanation request has an invalid shape.', issues: parsedPayload.error.issues.map((issue) => issue.path.join('.')) },
      { status: 400 }
    );
  }

  const { reps, measurements, barLoadContext, suitability, rules: submittedRules } = parsedPayload.data;
  const repNumbers = new Set(reps.map((rep) => rep.repNumber));
  if (
    repNumbers.size !== reps.length ||
    measurements.some((measurement) => !repNumbers.has(measurement.repNumber)) ||
    new Set(measurements.map((measurement) => measurement.repNumber)).size !== measurements.length ||
    reps.some(
      (rep) =>
        rep.startFrame > rep.bottomFrame ||
        rep.bottomFrame > rep.endFrame ||
        rep.startMs > rep.bottomMs ||
        rep.bottomMs > rep.endMs
    )
  ) {
    return Response.json(
      { error: 'Rep and measurement records are inconsistent.' },
      { status: 400 }
    );
  }

  let skillMarkdown: string;
  let canonicalRules: RuleDefinition[];
  try {
    [skillMarkdown, canonicalRules] = await Promise.all([
      readFile(path.join(process.cwd(), 'skills', 'squat', 'SKILL.md'), 'utf8'),
      readFile(path.join(process.cwd(), 'skills', 'squat', 'rules.yaml'), 'utf8').then(
        (source) => parseRulebookYaml(source)
      ),
    ]);
  } catch (error) {
    console.error(
      'Unable to load explanation skill or rulebook:',
      error instanceof Error ? error.message : 'Unknown file error.'
    );
    return Response.json(
      { error: 'The explanation skill or canonical rulebook could not be loaded.' },
      { status: 500 }
    );
  }

  let activeRules: RuleDefinition[];
  try {
    activeRules = mergeClientSettings(canonicalRules, submittedRules);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Submitted rule settings are invalid.' },
      { status: 400 }
    );
  }

  if (suitability.status === 'refused' && reps.length > 0) {
    return Response.json(
      { error: 'A refused clip cannot include analyzed repetitions.' },
      { status: 400 }
    );
  }

  const findings = evaluateMeasurements(activeRules, measurements, reps, barLoadContext);
  const explanationRequest: ExplainRequest = {
    skillMarkdown,
    barLoadContext,
    suitability,
    rules: activeRules,
    reps,
    measurements,
    findings,
  };

  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (suitability.status === 'refused') {
    return Response.json(buildTemplateExplanation(explanationRequest, 'suitability_refused'));
  }
  if (reps.length === 0) {
    return Response.json(buildTemplateExplanation(explanationRequest, 'no_complete_reps'));
  }
  if (!apiKey) {
    return Response.json(buildTemplateExplanation(explanationRequest, 'llm_api_key_missing'));
  }
  if (!model) {
    return Response.json(buildTemplateExplanation(explanationRequest, 'llm_model_missing'));
  }

  try {
    const candidate = await explainWithModel(explanationRequest, apiKey, model);
    const validated = validateModelExplanation(candidate, explanationRequest);
    return Response.json({ ...validated, model });
  } catch (error) {
    console.error(
      'LLM explanation failed validation or request:',
      error instanceof Error ? error.message : 'Unknown model error.'
    );
    return Response.json(
      buildTemplateExplanation(explanationRequest, 'llm_request_or_validation_failed')
    );
  }
}
