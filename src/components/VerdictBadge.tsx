import { CheckCircle2, HelpCircle, XCircle } from 'lucide-react';
import { VERDICT_LABELS, type Verdict } from '@/lib/types';

interface VerdictBadgeProps {
  verdict: Verdict | null;
  compact?: boolean;
}

const STYLES: Record<Verdict, { color: string; bg: string; border: string }> = {
  meets: {
    color: '#1F7A4D',
    bg: '#F4F1EA',
    border: '#1F7A4D',
  },
  misses: {
    color: '#B3261E',
    bg: '#F4F1EA',
    border: '#B3261E',
  },
  cannot_assess: {
    color: '#7A5F14',
    bg: '#F4F1EA',
    border: '#7A5F14',
  },
};

/**
 * Verdict badge rendered ONLY on paper backgrounds (never on the dark video stage).
 * Always pairs icon + exact label + verdict color.
 */
export function VerdictBadge({ verdict, compact = false }: VerdictBadgeProps) {
  if (verdict === null) {
    return (
      <span className="inline-flex items-center rounded-sm border border-[var(--rule-strong)] px-2.5 py-1 text-xs font-medium text-[var(--ink-muted)]">
        Advisory only
      </span>
    );
  }
  const s = STYLES[verdict];
  const Icon =
    verdict === 'meets' ? CheckCircle2 : verdict === 'misses' ? XCircle : HelpCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border font-medium ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
      style={{
        color: s.color,
        backgroundColor: s.bg,
        borderColor: s.border,
      }}
    >
      <Icon className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
      <span>{VERDICT_LABELS[verdict]}</span>
    </span>
  );
}
