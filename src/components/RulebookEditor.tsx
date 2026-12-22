'use client';

import { useState } from 'react';
import { useRulebook } from '@/lib/useRulebook';

const NUMERIC_FIELDS = [
  { key: 'value', label: 'Primary threshold' },
  { key: 'maxValue', label: 'Upper bound' },
  { key: 'warmupValue', label: 'Warm-up threshold' },
] as const;

export function RulebookEditor() {
  const { rules, loading, error, updateRule, resetOverrides } = useRulebook();
  const [notice, setNotice] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const updateNumber = (
    ruleId: string,
    field: (typeof NUMERIC_FIELDS)[number]['key'],
    rawValue: string
  ) => {
    const rule = rules.find((item) => item.id === ruleId);
    if (!rule?.ourTolerance || rawValue.trim() === '') {
      setNotice('Enter a finite number to update an engineering tolerance.');
      return;
    }
    const value = Number(rawValue);
    if (!Number.isFinite(value)) {
      setNotice('Enter a finite number to update an engineering tolerance.');
      return;
    }
    const saved = updateRule(ruleId, {
      ourTolerance: { ...rule.ourTolerance, [field]: value },
    });
    if (saved) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[`${ruleId}:${field}`];
        return next;
      });
    }
    setNotice(saved ? 'Saved. Open analysis results to see reps re-judged immediately.' : null);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-2xl space-y-1 text-sm leading-relaxed text-[var(--ink-muted)]">
          <p>
            Each rule shows its plain-language meaning, reference page, side-view assessability,
            source value, and separate engineering tolerance.
          </p>
          <p>
            Edits and enable/disable changes are stored in this browser. In the results page, every
            change immediately re-judges cached reps; changes made here apply to the next analysis.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setDrafts({});
            setNotice(resetOverrides() ? 'Rulebook overrides reset.' : null);
          }}
          disabled={loading}
          className="rounded-sm border border-[var(--rule-strong)] bg-[var(--paper-elevated)] px-3 py-2 text-xs font-medium text-[var(--ink)] disabled:opacity-50"
        >
          Reset all overrides
        </button>
      </div>

      {loading ? <p className="mt-5 text-sm text-[var(--ink-muted)]">Loading rules.yaml…</p> : null}
      {error ? (
        <p role="alert" className="mt-4 border-l-2 border-[#B3261E] pl-3 text-sm text-[#B3261E]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p aria-live="polite" className="mt-3 text-xs text-[var(--ink-muted)]">
          {notice}
        </p>
      ) : null}

      <div className="mt-6 space-y-4">
        {rules.map((rule) => (
          <section
            key={rule.id}
            className="rounded-sm border border-[var(--rule)] bg-[var(--paper-elevated)] p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink)]">{rule.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-[var(--ink-muted)]">
                  {rule.paraphrase}
                </p>
                <p className="mt-2 text-xs font-medium text-[var(--ink)]">
                  Side-view assessability:{' '}
                  {rule.assessable === 'yes'
                    ? 'Yes'
                    : rule.assessable === 'partly'
                      ? 'Partly'
                      : 'No'}
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(event) =>
                    updateRule(rule.id, { enabled: event.currentTarget.checked })
                  }
                  disabled={loading}
                />
                Enabled
              </label>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <div className="min-w-0 border-l-2 border-[var(--rule-strong)] pl-3">
                <h3 className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Book value / stated criterion
                </h3>
                <p className="mt-1 break-words font-citation text-sm leading-relaxed text-[var(--ink)]">
                  {rule.sourceValue}
                </p>
              </div>
              <div className="min-w-0 border-l-2 border-[var(--ink-muted)] pl-3">
                <h3 className="font-mono-num text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                  Our engineering tolerance
                </h3>
                {rule.ourTolerance ? (
                  <>
                    <p className="mt-1 text-xs font-medium text-[var(--ink)]">
                      {rule.ourTolerance.label}
                    </p>
                    <p className="mt-1 break-words text-xs leading-relaxed text-[var(--ink-muted)]">
                      {rule.ourTolerance.reason}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    None — no numeric engineering tolerance is set.
                  </p>
                )}
              </div>
            </div>
            <p className="mt-2 font-citation text-xs text-[var(--ink-muted)]">
              Reference page{rule.refPages.length === 1 ? '' : 's'}: {rule.refPages.join(', ')}
            </p>

            {rule.ourTolerance ? (
              <div className="mt-4 border-t border-[var(--rule)] pt-4">
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {NUMERIC_FIELDS.filter(({ key }) => rule.ourTolerance?.[key] !== undefined).map(
                    ({ key, label }) => (
                      <label key={key} className="block text-xs text-[var(--ink)]">
                        {label} ({rule.ourTolerance?.unit})
                        <input
                          type="number"
                          step="any"
                          value={drafts[`${rule.id}:${key}`] ?? rule.ourTolerance?.[key] ?? ''}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            setDrafts((current) => ({
                              ...current,
                              [`${rule.id}:${key}`]: value,
                            }));
                          }}
                          onBlur={(event) => {
                            const keyName = `${rule.id}:${key}`;
                            if (keyName in drafts) {
                              updateNumber(rule.id, key, event.currentTarget.value);
                            }
                          }}
                          disabled={loading || !rule.enabled}
                          aria-label={`${rule.title} ${label}`}
                          className="mt-1 block w-full rounded-sm border border-[var(--rule-strong)] bg-[var(--paper)] px-2 py-1.5 font-mono-num text-sm text-[var(--ink)] disabled:opacity-50"
                        />
                      </label>
                    )
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-4 border-t border-[var(--rule)] pt-3 text-xs text-[var(--ink-muted)]">
                No matching measurement is implemented; enabled findings return “Cannot assess”.
              </p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
