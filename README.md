# Breadfast Stock Take (جرد بريد فاست)

PWA لجرد الفروع. **المرحلة 1**: المشروع + قاعدة البيانات + RLS + الدخول بـ Google + Super Admin + إدارة المستخدمين والفروع.

## الستاك
Next.js 14 (static export) · Supabase Free · Cloudflare Workers (Static Assets) · Tailwind

## تشغيل محلي
```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck && npm run build
```
`.env.local` فيه رابط Supabase والـ publishable key (آمنين للـ client). الـ service key مش مستخدم في أي مكان.

## قاعدة البيانات
مشروع Supabase: `breadfast-stock-take`. الـ migrations متطبّقة بالفعل، والملفات في `supabase/migrations/` للمرجع وإعادة البناء بالترتيب (0001 → 0003).

الأمان:
- كل الجداول عليها RLS. الـ counter مفيش له أي وصول لـ `snapshot_items` / `product_costs` / `audit_log`.
- `counts` و`unknown_barcodes` للإضافة فقط (مفيش update ولا delete حتى على مستوى الصلاحيات).
- اسم الجارد بيتثبّت من حسابه في الـ DB، والـ client مايقدرش ينتحل. لو الإيميل عليه أشخاص (اسم + PIN) الـ DB بيتأكد إن الشخص تابع لنفس الإيميل؛ الـ PIN حماية مسؤولية (مش أمان قوي).
- الـ Super Admin (`mohamed.mahmoudsalah@breadfast.com`) محمي بـ trigger: مينفعش يتحذف أو يتغيّر دوره أو إيميله أو يتوقف.

## النشر على Cloudflare Workers
- Build command: `npm run build` · Deploy command: `npx wrangler deploy` (بيرفع فولدر `out`)
- Environment variables: `NEXT_PUBLIC_SUPABASE_URL` و `NEXT_PUBLIC_SUPABASE_ANON_KEY`

## الدخول بـ Google (لسه محتاج إعداد)
الواجهة جاهزة. باقي تفعيل Google Provider في Supabase (Authentication → Providers → Google) وإضافة الـ redirect URLs (رابط Cloudflare Pages و`http://localhost:3000`) في Authentication → URL Configuration. التفاصيل في الخطوة الجاية.

## المراحل (كلها متنفّذة)
1. ✅ الإعداد + Schema + RLS + Auth + Super Admin + Users
2. ✅ الهوية البصرية + PWA (manifest + service worker + أيقونات)
3. ✅ رفع المنتجات + Snapshot (ربط أعمدة + معاينة) + كتالوج محلي بـ IndexedDB (تحديث بالفرق)
4. ✅ شاشة الجرد + الأوفلاين + المزامنة (idempotent + backoff + Background Sync)
5. ✅ Dashboard لايف + Not Counted / Increase / Decrease / Matched / Missing SYS
6. ✅ جولات إعادة الجرد + التوزيع حسب الكاتيجوري + مقارنة الجولات + قفل الجلسة
7. ✅ SUM + التقارير + تصدير Excel بنفس شكل الشيت
8. ✅ Dark mode + English + تعريب كامل + build نهائي (النشر بإيدك: تحت)

## الاختبارات
```bash
npm run typecheck && npm test && npm run build
```
120 اختبار (و195 اختبار DB بـ `bash supabase/tests/run.sh`): الحسابات (variance / accuracy / add-set / التوزيع)، تطبيع الباركود وربط الأعمدة، الـ Sync Queue (أوفلاين، تكرار، backoff، صف سام، undo، استمرار بعد إعادة التشغيل)، كتالوج 47 ألف صنف (delta، حذف، باركودات متعددة)، التصدير، وتغطية الترجمة.
اختبارات الـ DB (RLS، الجولات، النتايج، upsert_costs) اتعملت على Supabase بـ rollback ونتايجها في ملخص التسليم.

## افتراضات محتاجة مراجعة (الشيت الأصلي خاص ومقدرتش أقراه)
- **Not Counted** = صنف في الـ Snapshot كميته ≠ 0 ولم يُجرد (الأصناف بسيستم 0 غير المجرودة مش بتظهر).
- **Accuracy %** = 1 − (Loss Amount + Gain Amount) / System Amount، و**Phy vs Sys %** = Physical Amount / System Amount.
- **النتيجة النهائية** للصنف = كمية أعلى جولة جرّدته.
- Loss = الفروق السالبة (تشمل Not Counted)، وGain = الموجبة (تشمل Missing SYS).

## Migrations (run in order in the Supabase SQL editor)
0001–0005 original schema · 0006 recount list (images, locks, conflicts) · 0007 approvals queue, count schedules, counter performance · 0008 ALL DATA edits, delete users, full session wipe (replaces the 0007 wipe).
Wipe password: stored hashed in `app_settings`; change it with `select set_wipe_password('old','new')` as super admin.

## Tests
- `npm test` — unit tests (vitest)
- `supabase/tests/full.sql` — DB/RLS tests; run on a scratch Postgres after the migrations (needs the Supabase `auth.jwt()` / `auth.uid()` stub). Every line prints PASS or FAIL.
