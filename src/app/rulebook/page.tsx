import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { RulebookEditor } from '@/components/RulebookEditor';

export const metadata: Metadata = { title: 'Rulebook' };

export default function RulebookPage() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="font-mono-num text-[11px] uppercase tracking-[0.14em] text-[var(--ink-muted)]">
          Plumb · Rulebook · Source: skills/squat/rules.yaml
        </div>
        <h1 className="mt-1 text-2xl font-semibold text-[var(--ink)]">Rules and evidence</h1>
        <div className="mt-5">
          <RulebookEditor />
        </div>
      </main>
    </div>
  );
}
