'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { rulebookResponseSchema } from './rulebookConfig';
import type { RuleDefinition, RuleTolerance } from './types';

const STORAGE_KEY = 'plumbline.rulebook.overrides.v1';
const CHANGE_EVENT = 'plumbline:rulebook-overrides-changed';

const overrideSchema = z
  .object({
    enabled: z.boolean().optional(),
    tolerance: z
      .object({
        value: z.number().finite().optional(),
        maxValue: z.number().finite().optional(),
        warmupValue: z.number().finite().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const overridesSchema = z.record(z.string(), overrideSchema);
type RuleOverrides = z.infer<typeof overridesSchema>;

function readOverrides(): RuleOverrides {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) return {};
  return overridesSchema.parse(JSON.parse(stored));
}

function applyOverrides(
  baseRules: RuleDefinition[],
  overrides: RuleOverrides
): RuleDefinition[] {
  return baseRules.map((rule) => {
    const override = overrides[rule.id];
    if (!override) return rule;
    return {
      ...rule,
      ...(override.enabled === undefined ? {} : { enabled: override.enabled }),
      ...(override.tolerance && rule.ourTolerance
        ? { ourTolerance: { ...rule.ourTolerance, ...override.tolerance } }
        : {}),
    };
  });
}

function saveOverrides(rules: RuleDefinition[], baseRules: RuleDefinition[]): void {
  const baseById = new Map(baseRules.map((rule) => [rule.id, rule]));
  const overrides: RuleOverrides = {};
  for (const rule of rules) {
    const base = baseById.get(rule.id);
    if (!base) continue;
    const override: RuleOverrides[string] = {};
    if (rule.enabled !== base.enabled) override.enabled = rule.enabled;
    if (base.ourTolerance && rule.ourTolerance) {
      const tolerance: NonNullable<RuleOverrides[string]['tolerance']> = {};
      if (rule.ourTolerance.value !== base.ourTolerance.value) {
        tolerance.value = rule.ourTolerance.value;
      }
      if (rule.ourTolerance.maxValue !== base.ourTolerance.maxValue) {
        tolerance.maxValue = rule.ourTolerance.maxValue;
      }
      if (rule.ourTolerance.warmupValue !== base.ourTolerance.warmupValue) {
        tolerance.warmupValue = rule.ourTolerance.warmupValue;
      }
      if (Object.keys(tolerance).length > 0) override.tolerance = tolerance;
    }
    if (Object.keys(override).length > 0) overrides[rule.id] = override;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
}

function applyStoredOverrides(baseRules: RuleDefinition[]): {
  rules: RuleDefinition[];
  staleIds: string[];
} {
  const overrides = readOverrides();
  const knownIds = new Set(baseRules.map((rule) => rule.id));
  const staleIds = Object.keys(overrides).filter((id) => !knownIds.has(id));
  return {
    rules: applyOverrides(baseRules, overrides),
    staleIds,
  };
}

export function useRulebook() {
  const [baseRules, setBaseRules] = useState<RuleDefinition[]>([]);
  const [rules, setRules] = useState<RuleDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/rules', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Rulebook request failed (${response.status}).`);
      const parsedBase = rulebookResponseSchema.parse(await response.json());
      const base: RuleDefinition[] = parsedBase;
      setBaseRules(base);
      const { rules: effective, staleIds } = applyStoredOverrides(base);
      setRules(effective);
      setError(
        staleIds.length > 0
          ? `Saved overrides refer to removed rules: ${staleIds.join(', ')}. Reset overrides to clear them.`
          : null
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load the squat rulebook.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onLocalChange = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      const parsed = rulebookResponseSchema.safeParse(detail);
      if (parsed.success) setRules(parsed.data);
    };
    const onStorageChange = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) void load();
    };
    window.addEventListener(CHANGE_EVENT, onLocalChange);
    window.addEventListener('storage', onStorageChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onLocalChange);
      window.removeEventListener('storage', onStorageChange);
    };
  }, [load]);

  const updateRule = useCallback(
    (ruleId: string, update: { enabled?: boolean; ourTolerance?: RuleTolerance }): boolean => {
      const current = rules.find((rule) => rule.id === ruleId);
      if (!current) {
        setError(`Rule "${ruleId}" is not present in the loaded rulebook.`);
        return false;
      }
      const nextRules = rules.map((rule) =>
        rule.id === ruleId
          ? {
              ...rule,
              ...(update.enabled === undefined ? {} : { enabled: update.enabled }),
              ...(update.ourTolerance === undefined
                ? {}
                : { ourTolerance: update.ourTolerance }),
            }
          : rule
      );
      try {
        saveOverrides(nextRules, baseRules);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to save rulebook changes.');
        return false;
      }
      setRules(nextRules);
      setError(null);
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: nextRules }));
      return true;
    },
    [baseRules, rules]
  );

  const resetOverrides = useCallback((): boolean => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reset rulebook overrides.');
      return false;
    }
    setRules(baseRules);
    setError(null);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: baseRules }));
    return true;
  }, [baseRules]);

  return { rules, loading, error, updateRule, resetOverrides };
}
