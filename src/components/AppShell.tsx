'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from './AuthProvider';
import { usePrefs } from './Prefs';
import { useSync } from './SyncProvider';
import { usePerson } from './PersonProvider';
import { ar, roleLabel } from '@/lib/i18n';
import { Splash } from './Splash';
import { LoginScreen } from './LoginScreen';
import { DeniedScreen } from './DeniedScreen';
import { PendingScreen } from './PendingScreen';
import { InstallButton } from './InstallButton';
import type { Role } from '@/lib/types';

export function SyncBadge({ compact = false }: { compact?: boolean }) {
  const { state, online, flushNow } = useSync();
  const { t } = usePrefs();
  let tone = 'bg-emerald-500';
  let text = t('✅ تم المزامنة');
  if (!online) {
    tone = 'bg-amber-500';
    text = `🟠 ${t('أوفلاين')}${state.pending ? ` (${state.pending} ${t('عملية بانتظار الرفع')})` : ''}`;
  } else if (state.pending > 0 || state.syncing) {
    tone = 'bg-sky-500';
    text = `🟢 ${t('متصل')} — ${state.pending} ${t('عملية بانتظار الرفع')}`;
  } else {
    text = `🟢 ${t('متصل')} · ${t('✅ تم المزامنة')}`;
  }
  return (
    <div className="flex items-center gap-2">
      <span className={`h-3 w-3 shrink-0 rounded-full ${tone}`} aria-hidden="true" />
      <span className={`${compact ? 'text-xs' : 'text-sm'} font-semibold`}>{text}</span>
      {state.failed > 0 ? <span className="rounded-full bg-red-600 px-2 text-xs font-bold text-white">{state.failed} {t('فشلت')}</span> : null}
      {online && state.pending > 0 ? (
        <button onClick={() => void flushNow()} className="h-9 rounded-lg bg-white/20 px-3 text-xs font-bold">
          {t('مزامنة الآن')}
        </button>
      ) : null}
    </div>
  );
}

/** Gate + chrome. Pages inside only render for a registered, active user (optionally with a given role). */
export function AppShell({ children, roles }: { children: React.ReactNode; roles?: Role[] }) {
  const { status, profile, signOut } = useAuth();
  const { t, lang, toggleLang, dark, toggleDark } = usePrefs();
  const { state } = useSync();
  const { person } = usePerson();
  const path = usePathname();

  if (status === 'loading') return <Splash label={t(ar.loading)} />;
  if (status === 'signed-out') return <LoginScreen />;
  if (status === 'pending') return <PendingScreen />;
  if (status === 'denied' || !profile) return <DeniedScreen />;

  const allowed = !roles || roles.includes(profile.role);
  const staff = profile.role !== 'counter';
  const links = [
    { href: '/', label: ar.home, show: true },
    { href: '/count/', label: 'الجرد', show: true },
    { href: '/recount/', label: 'قايمة Check', show: true },
    { href: '/sessions/', label: 'الجلسات', show: staff },
    { href: '/products/', label: 'المنتجات', show: staff },
    { href: '/help/', label: 'مساعدة', show: staff },
    { href: '/admin/users/', label: ar.users, show: profile.role === 'admin' },
    { href: '/admin/branches/', label: ar.branches, show: profile.role === 'admin' },
  ].filter((l) => l.show);

  async function logout() {
    if (state.pending > 0 && !window.confirm(`${t('فيه عمليات لسه ما اترفعتش')} (${state.pending}). ${t('لو خرجت دلوقتي هتفضل محفوظة على الجهاز لحد ما تدخل تاني وترفعها. تخرج؟')}`)) return;
    await signOut();
  }

  return (
    <div className="min-h-screen bg-mist text-ink">
      <header className="sticky top-0 z-10 bg-brand pt-[env(safe-area-inset-top)] text-white shadow-sm">
        <div className="mx-auto flex max-w-[1800px] items-center gap-2 px-3 py-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" className="h-9 w-9 rounded-xl" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-bold">{person ? `👤 ${person.name}` : profile.name}</p>
            <p className="text-xs text-white/80">{t(roleLabel[profile.role])}</p>
          </div>
          <InstallButton />
          <button onClick={toggleLang} aria-label="language" className="h-10 w-10 rounded-xl bg-white/15 text-xs font-extrabold hover:bg-white/25">
            {lang === 'ar' ? 'EN' : 'عربي'}
          </button>
          <button onClick={toggleDark} aria-label="dark mode" className="h-10 w-10 rounded-xl bg-white/15 text-base hover:bg-white/25">
            {dark ? '☀️' : '🌙'}
          </button>
          <button onClick={logout} className="h-10 rounded-xl bg-white/15 px-3 text-xs font-bold hover:bg-white/25">
            {t(ar.signOut)}
          </button>
        </div>
        <nav className="mx-auto flex max-w-[1800px] flex-wrap gap-1 px-2 pb-1.5">
          {links.map((l) => {
            const active = l.href === '/' ? path === '/' : path.startsWith(l.href.replace(/\/$/, ''));
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`flex h-10 min-w-[22%] flex-1 items-center justify-center rounded-xl px-2 text-center text-sm font-bold ${active ? 'bg-white text-brand' : 'text-white/90 hover:bg-white/15'}`}
              >
                {t(l.label)}
              </Link>
            );
          })}
        </nav>
        <div className="mx-auto max-w-[1800px] px-4 pb-2"><SyncBadge compact /></div>
      </header>
      <main className="mx-auto w-full max-w-[1800px] px-2.5 py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-6 lg:px-8">
        {allowed ? children : <p className="rounded-2xl bg-white p-6 text-center text-lg font-bold">{t('مش مسموحلك تفتح الصفحة دي.')}</p>}
      </main>
    </div>
  );
}
