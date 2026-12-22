'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV_ITEMS = [
  { href: '/', label: 'Analyze' },
  { href: '/rulebook', label: 'Rulebook' },
  { href: '/method', label: 'Method & Limits' },
  { href: '/accuracy', label: 'Accuracy' },
];

export function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--rule-strong)] bg-[var(--paper)]">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6 sm:py-3">
        <Link href="/" className="mx-auto flex min-w-0 items-center gap-2 focus-visible:rounded sm:mx-0 sm:gap-3">
          <svg
            width="22"
            height="28"
            viewBox="0 0 22 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <line
              x1="11"
              y1="1"
              x2="11"
              y2="18"
              stroke="#16181D"
              strokeWidth="1.5"
              strokeDasharray="3 2.5"
            />
            <circle cx="11" cy="5" r="3" fill="#F4F1EA" stroke="#16181D" strokeWidth="1.5" />
            <polygon points="11,26 6,19 16,19" fill="#16181D" />
          </svg>
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-bold tracking-[0.12em] text-[var(--ink)]">
              Plumb
            </div>
            <div className="font-mono-num text-[9px] tracking-wide text-[var(--ink-muted)] sm:text-[10px]">
              Squat analysis that shows its proof.
            </div>
          </div>
        </Link>

        <nav
          aria-label="Primary"
          className="grid w-full grid-cols-4 gap-1 sm:w-auto sm:flex sm:shrink-0 sm:items-center sm:gap-1.5"
        >
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`min-w-0 rounded-sm border px-1 py-1.5 text-center text-[10px] font-medium leading-tight tracking-wide transition-opacity sm:px-2.5 sm:text-xs ${
                  active
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:border-[var(--rule-strong)] hover:text-[var(--ink)]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
