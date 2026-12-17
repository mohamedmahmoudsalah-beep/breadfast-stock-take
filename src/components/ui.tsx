'use client';

import type { ButtonHTMLAttributes } from 'react';

export const fmt = (n: number | null | undefined, d = 2) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(n);

export const card = 'rounded-2xl bg-white p-5 shadow-sm';

export function Btn({
  variant = 'primary',
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'soft' | 'danger' | 'ghost' }) {
  const styles = {
    primary: 'bg-brand text-white shadow-[0_8px_18px_-10px_rgba(170,0,130,0.9)] hover:bg-brand-600',
    soft: 'bg-mist text-ink ring-1 ring-black/5 hover:bg-black/[0.06]',
    danger: 'bg-red-600 text-white shadow-[0_8px_18px_-10px_rgba(220,38,38,0.9)] hover:bg-red-700',
    ghost: 'bg-brand-50 text-brand ring-1 ring-brand/10 hover:bg-brand-100',
  }[variant];
  return (
    <button
      {...p}
      className={`inline-flex h-12 min-w-12 items-center justify-center gap-2 rounded-2xl px-5 text-center text-base font-bold leading-tight transition duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none focus-visible:outline focus-visible:outline-4 focus-visible:outline-brand/40 ${styles} ${className}`}
    />
  );
}

export function ErrorBox({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
      {children}
    </p>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'good' | 'bad' | 'warn' }) {
  const color = tone === 'good' ? 'text-emerald-600' : tone === 'bad' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-ink';
  return (
    <div className={card}>
      <p className="text-sm font-bold text-ink/60">{label}</p>
      <p dir="ltr" className={`mt-1 text-start text-3xl font-extrabold ${color}`}>{value}</p>
      {sub ? <p className="mt-1 text-sm text-ink/60">{sub}</p> : null}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; badge?: number | string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 rounded-2xl bg-white p-1.5 shadow-sm">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`flex h-12 min-w-[30%] flex-1 items-center justify-center gap-2 rounded-xl px-3 text-center text-base font-bold ${value === t.id ? 'bg-brand text-white' : 'text-ink/70 hover:bg-mist'}`}
        >
          {t.label}
          {t.badge !== undefined ? (
            <span dir="ltr" className={`rounded-full px-2 text-sm ${value === t.id ? 'bg-white/25' : 'bg-brand-50 text-brand'}`}>{t.badge}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function ProgressBar({ pct }: { pct: number }) {
  return (
    <div className="h-4 w-full overflow-hidden rounded-full bg-brand-50" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
}

export function timeAgo(iso: string | number, lang: 'ar' | 'en' = 'ar') {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  const [v, u] = s < 60 ? [s, lang === 'ar' ? 'ث' : 's'] : s < 3600 ? [Math.round(s / 60), lang === 'ar' ? 'د' : 'm'] : [Math.round(s / 3600), lang === 'ar' ? 'س' : 'h'];
  return lang === 'ar' ? `منذ ${v}${u}` : `${v}${u} ago`;
}
