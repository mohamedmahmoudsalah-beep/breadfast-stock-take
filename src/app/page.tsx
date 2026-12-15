'use client';

import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { usePrefs } from '@/components/Prefs';

export default function HomePage() {
  return (
    <AppShell>
      <Home />
    </AppShell>
  );
}

function Home() {
  const { profile } = useAuth();
  const { t } = usePrefs();
  if (!profile) return null;
  const staff = profile.role !== 'counter';
  const cards = [
    { href: '/count/', title: 'ابدأ الجرد', hint: 'سكان الباركود والكميات', show: true, primary: !staff },
    { href: '/sessions/', title: 'الجلسات ولوحة المتابعة', hint: 'فتح جلسة، النتايج، الجولات، التصدير', show: staff, primary: staff },
    { href: '/products/', title: 'المنتجات', hint: 'رفع وتحديث قايمة الأصناف', show: staff, primary: false },
    { href: '/admin/users/', title: 'المستخدمين', hint: 'إضافة وتعديل الصلاحيات', show: profile.role === 'admin', primary: false },
    { href: '/admin/branches/', title: 'الفروع', hint: 'إضافة وتعديل الفروع', show: profile.role === 'admin', primary: false },
  ].filter((c) => c.show);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">{t('أهلاً')} {profile.name} 👋</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className={`flex min-h-24 flex-col justify-center rounded-2xl p-5 shadow-sm transition active:scale-[0.99] ${c.primary ? 'bg-brand text-white' : 'bg-white'}`}>
            <span className="text-xl font-extrabold">{t(c.title)}</span>
            <span className={`text-sm ${c.primary ? 'text-white/85' : 'text-ink/60'}`}>{t(c.hint)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
