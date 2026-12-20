# Breadfast Stock Take — ملخص المشروع (اتكلم معايا بالعامية المصرية)

## القواعد معايا
- رد بالعامية المصرية. نفّذ قبل الشرح والشرح مختصر.
- أي قرار مش واضح: اسألني كسؤال صريح بدل ما تقرره (وحط الافتراض اللي ماشي عليه).
- كل دفعة: تأكد إن `tsc` و`next build` و`npm test` وملف الـ SQL (`bash supabase/tests/run.sh` على Postgres مؤقت) عدّوا، وسلّمني ZIP.
- مجاني فقط (Supabase Free + Cloudflare Workers/Assets).

## إيه هو
PWA لجرد فروع Breadfast (FPs) بديل Google Sheets/Apps Script. حوالي 7 فروع/يوم × 11 شخص (10 جاردين + محاسب). عربي RTL + English، Dark mode، شغال أوفلاين.

## الستاك
Next.js 14 (App Router، `output: 'export'` → فولدر `out/`) + TypeScript + Tailwind 3 + Supabase (Postgres/RLS/Realtime/Google OAuth) + idb (IndexedDB) + SheetJS (xlsx) + jsPDF/autotable + @zxing/browser + vitest.
Supabase project: `breadfast-stock-take` (ref `zviuulifscvmqmtkalqa`, eu-west-1). الـ client بيستخدم publishable key بس.
النشر: Cloudflare Workers + Static Assets. `wrangler.jsonc` بيرفع `out/`. Build `npm run build` و Deploy `npx wrangler deploy`. متغيرات `NEXT_PUBLIC_SUPABASE_*` لازم تتحط في إعدادات الـ build على Cloudflare.

## الأدوار
admin / accountant / counter. Super Admin ثابت: mohamed.mahmoudsalah@breadfast.com (محمي بـ trigger: مينفعش يتحذف/يتغير دوره).
- الدخول بـ Google. أي حد مش مسجل بيروح لـ **قايمة انتظار**؛ الأدمن بيوافق ويحدد الدور والفرع (صفحة المستخدمين).
- الجارد مبيشوفش system qty ولا cost ولا variance (بالـ RLS). بيشوف بس فرعه.
- الأدمن يقدر يحذف أي مستخدم (جرده القديم بيفضل باسمه).

## قاعدة البيانات (migrations بالترتيب في `supabase/migrations`)
- 0001–0005: الجداول الأساسية (branches, users, user_branches, products, product_costs, product_barcodes, sessions, snapshots + snapshot_items, counts append-only, round_items, unknown_barcodes, audit_log) + RLS + RPCs (claim_profile, product_count_info, session_results, round_compare, start_next_round, close_session, session_progress, upsert_costs).
- 0006: قايمة الجولة: `products.image_url`، `round_items.kind`، `item_claims` (القفل)، `count_resolutions`، RPCs: `recount_items`, `recount_state`, `claim_item`, `release_item`, `round_conflicts`, `resolve_conflict`, `set_product_images`.
- 0007: `access_requests` (طابور الموافقة: `request_access`, `approve_request`, `reject_request`)، `count_schedules` + `start_session_from_schedule`، `sessions.day_no`، `counter_performance`، `app_settings` (باسورد المسح مخزّن SHA-256)، `set_wipe_password`، `round_items.dir`، القفل 5 دقايق.
- 0008: تعديل ALL DATA (`edit_system_qty`, `edit_counted_qty`)، `counts.is_admin_edit` (تعديلات الأدمن مش بتتحسب شغل جارد)، `delete_user`، FKs المستخدمين بقت `on delete set null`، و`wipe_session` (بيمسح الجلسة كلها من غير أي أرشيف).
- 0009: `counter_people` (أكتر من شخص على إيميل واحد: اسم + PIN، الـ PIN متخزن sha256 بـ `<user id>:<pin>`)، `counts/unknown_barcodes.person_id`، RPCs: `add_counter_person`, `set_person_pin`, `remove_counter_person`, `list_counter_people`, `my_people`. الهوية (مين جرد/القفل/التعارض/الأداء) بقت `coalesce(person_id, counter_id)`. `claim_item/release_item/recount_state` ليهم `p_person` اختياري. **وفيه إصلاح**: تسجيل "باركود غير معروف" كان بيفشل من 0008 (الـ trigger بيكتب `is_admin_edit` على جدول مالوش العمود).
- اختبار الـ DB: `bash supabase/tests/run.sh` بيعمل Postgres مؤقت + stub لـ `auth.jwt()/auth.uid()` + يطبّق كل الـ migrations + يشغّل `full.sql`؛ كل سطر PASS أو FAIL (آخر نتيجة 190/190).

## الشاشات
- `/count` الجرد: لو الإيميل عليه أشخاص (من `/admin/users` زرار 👥) لازم الجارد يكتب الـ PIN الأول والاسم بيظهر ويتسجل. خانة باركود كاملة فوق (الرقم بيفضل ظاهر وانت بتكتب الكمية)، تحتها كاميرا + كتابة، تحتهم الكمية. كاميرا بتقرا كل الباركودات (EAN/UPC/Code128… + QR) بالـ BarcodeDetector أو ZXing، 1080p، فلاش. UPC/EAN بيتطابقوا.
- `/recount` قايمة الجولة (من الجولة 2): تابين "الزيادات والنواقص" و"لسه ما اتجردش"، مقسّمة بالكاتيجوري، صورة الصنف، بيظهر زيادة/نقص (مش كمية السيستم) وآخر عدد اتجرد واضح للقراءة بس. أول ما جارد يفتح صنف بيتقفل (5 دقايق، بيتجدد) وباسم الجارد، والحفظ بيشيله من عند الكل. بتشتغل أوفلاين (القايمة بتتخزن، القفل بس اللي مش شغال أوفلاين).
- `/sessions`: الجلسات + مواعيد الجرد (أدمن يضيف أو يرفع شيت: الفرع/التاريخ/اليوم) و"ابدأ الجلسة" من الميعاد. Day 1/2/3.
- `/session?s=`: تابات: لوحة المتابعة (+أداء الجاردين UPH/QPH)، النتايج (تحميل زيادات/نواقص/ميسنج Excel/PDF)، **ALL DATA** (كل الأصناف بأعمدة التمبليت، فلاتر، تعديل التكلفة/كمية السيستم/الكمية المجرودة، تحميل الظاهر بعد الفلتر)، الجولات (اختيار زيادات/نواقص/مجرود وملوش سيستم/ما اتجردش، حالة الجولة، التعارضات)، SUM، السيستم (رفع السحبة + أصناف ليها رصيد ومالهاش باركود + زرار السوبر أدمن "حمّل الداتا وامسح الجلسة").
- `/products`: رفع المنتجات (عمود Image URL اختياري، لينكات Drive شغالة). `/admin/branches` فيها تمبليت واستيراد Excel. `/admin/users` فيها الموافقات والحذف وإدارة أشخاص كل إيميل (اسم + PIN). `/help` خطوات للأدمن.
- PDF: أعمدة متظبطة على عرض الصفحة، لوجو في كل صفحة وعلامة مائية.

## قرارات اتاخدت
- Snapshot مخزون لكل جلسة/فرع؛ Cost وProducts ثابتين وعامين (تعديل التكلفة بيأثر على كل الجلسات).
- الكتالوج بيتنزّل كامل أول مرة وبعدها بالفرق (updated_at).
- النتيجة النهائية للصنف = كمية أعلى جولة جرّدته. تعديل الأدمن للكمية المجرودة = سجل `set` جديد في الجولة الحالية.
- مسح الجلسة (سوبر أدمن + باسورد): بيحمّل كل الشيتات الأول، وبعدين يمسح الجلسة بالكامل (السحبة والجولات والكميات وأثرها في الـ audit)، المنتجات والفروع والمواعيد بتفضل (الميعاد بيرجع "جاي").
- باسورد المسح اتحدد في الشات؛ يتغير بـ `select set_wipe_password('القديم','الجديد')`. حماية ضد الغلط مش أمان قوي.
- Stand Number = رقم الاستاند، Name = اسم الجارد. Double counted = أكتر من جارد في آخر جولة.

## افتراضات لسه محتاجة تأكيد
- Accuracy % = 1 − (Loss+Gain)/System Amount؛ Phy vs Sys % = Physical/System Amount.
- Not Counted = صنف سيستمه ≠ 0 ولسه ما اتجردش.
- UPH/QPH من أول سكان لآخر سكان من غير استثناء فترات الوقوف.
- جلسة منفصلة لكل يوم لو الفرع بيجرد على يومين، والتجميع بيتعمل يدويًا.
- "تسجيل كغير معروف" للمحاسب/الأدمن بس. رفع المنتجات بيضيف/يحدّث ومابيمسحش.

## تحديثات الدفعة 4
- الباركود فاضل ظاهر بعد السكان. الـ PDF كان بيتبني من غير ما يتحفظ (اتصلح، `lib/download.ts`). زرار 📲 تحميل التطبيق (Android: نافذة المتصفح، iPhone: خطوات Safari). كلمة "الجولة/Round" بقت "Check" في الواجهة. علامة مائية بالشعار (`public/watermark.png`). شريط التنقل بيملا العرض من غير سحب. أشخاص متعددين على إيميل واحد بـ PIN.

## تحديثات الدفعة 5
- migration `0010`: الباركود غير المعروف بقى قايمة مراجعة (`unknown_barcodes.status`)، `link_unknown` (بيربط الباركود بصنف والكمية بتتضاف عليه في Check اللي الصنف اتجرد فيه) و`delete_unknown`؛ `delete_branch` (أدمن لفرع من غير جلسات، سوبر أدمن + تأكيد لو عليه جلسات)؛ `update_snapshot_items` (تعديل السحبة الحالية بملف: بيحدّث/بيضيف اللي في الملف بس) و`list_categories`.
- `/count`: أي جارد لو الباركود مش موجود يكتب الكمية ويحفظ (بيتسجل للمراجعة). `/session` تاب جديد "منتجات اسكانت بس ملهاش داتا" (ربط بصنف / مسح / سيبه). تصدير Missing SYS بيشمل المفتوح بس.
- `/admin/branches`: زرار 🗑 مسح الفرع. `/sessions`: اتشال "مواعيد جرد الفروع" (الجدول لسه في الـ DB)، وبقى فيه فلتر باليوم (النهارده افتراضي) والفرع والحالة وعدد الفروع الشغالة.
- تاب Snapshot: وضعين (استبدال السحبة كلها / تعديل السحبة بملف) + بحث بالكود/الاسم/الباركود/الكاتيجوري وتعديل كمية السيستم لكل صنف. التابات بقت بتلف سطر تاني من غير سحب.

## تحديثات الدفعة 6
- migration `0011`: الكاتيجوري بتيجي من **سحبة السيستم** (`snapshot_items.internal_category`، وبترجع لـ products لو السحبة مفيهاش). `session_results/round_compare/recount_items/round_conflicts/update_snapshot_items` اتحدّثوا، و`list_categories(p_session)` و`search_stock` جداد. عمود الكاتيجوري بيتعمله auto-map (Internal Category Name / Category) في رفع السحبة.
- تاب Checks: كل مجموعة (زيادات/نواقص/مجرود وملوش سيستم/لسه ما اتجردش) فيها سهم ▾ بيفتح الأصناف مرتبة الأكبر قيمة ثم كمية (أو الأكبر كمية)، مع بحث وتحديد صنف صنف؛ "ابدأ Check" بيبعت المحدد بس.
- `/count` و`/recount`: اختيار **الجلسة** (الفرع + التاريخ + Day) بدل الفرع بس؛ نفس الفرع يوم 1 ويوم 2 بيظهروا كخيارين (`bf_session` في الجهاز).
- أداء الجاردين جدول (الاسم + باقي الأعمدة) مرتب بالـ UPH من الأكبر. الصفحات بقت عرض كامل تقريباً (1800px). الأزرار متوسّطة النص بشكل أحسن.

## تحديثات الدفعة 7
- **محضر الجرد PDF** (`lib/minutes.ts` + `lib/arabicPdf.ts`): بيظهر في صفحة الجلسة بعد قفلها، بصيغة تمبليت الشركة: عنوان + اليوم والتاريخ + جدول الفئات اللي اتجردت (Day N / Internal Category) + كميات وقيمة الجرد الفعلي ورصيد السيستم + صافي (زياده/عجز/تطابق) + اللجنة، وصفحة 2 (أفقي) جدول SUM وتوقيع مدير المخزن. العربي بيتحط بخط Noto Naskh Arabic (`public/fonts`، ترخيص OFL) وبرسم يدوي للسطور المختلطة (عربي + أرقام + إنجليزي) لأن jsPDF مش بيرتبها لوحده. لوجو الهيدر `public/breadfast-logo.png` من التمبليت.
- **SUM** بنفس شكل شيت المرجع (FP Name + Grand Total ثم Internal Cat.) على الشاشة وفي Excel وPDF. التصدير كله (Excel وPDF) بقى بهيدر بنفسجي الشركة (#9D1F80) وحواف وصفوف إجمالي ملوّنة وتنسيق أرقام، والعلامة المائية في الـ PDF شفافة (`public/watermark.png`). Excel بيتكتب بـ `xlsx-js-style` (القراءة لسه SheetJS).
- جدول ALL DATA على الشاشة: هيدر بنفسجي وحواف.

## تحديثات الدفعة 8 (سرعة وثبات يوم الجرد + PDA)
- **السكان مبقاش بيستنى السيرفر**: الصنف بيتلاقى من كتالوج الموبايل والمؤشر بيروح لخانة الكمية فوراً، و"مين جرده قبل كده" بتيجي بعد لحظة (كانت بتبلّك الشاشة لحد 2.5 ثانية في كل سكان، ودي كانت سبب إن المؤشر مبيروحش للكمية في PDAs وسبب الهنج). مفاتيح الـ PDA: Enter / Tab / keyCode 13 / سطر جديد جوه الخانة / وأجهزة من غير suffix خالص (كشف السكان بالسرعة `lib/scanner.ts`).
- **migration `0012_performance.sql`** (اتقاست على بيانات بحجم يوم الجرد: 47 ألف صنف، 150 ألف جرد، 100 مستخدم): السياسات كانت بتنادي دالة لكل صف (صفحة الكتالوج 250ms ← ~1ms)، index للـ updated_at+product_id، `recount_state` من 313ms ← 39ms (عمود `round_items.counted_at` بدل عدّ كل الـ counts)، ورفع قايمة المنتجات من غير تغيير فعلي مبقاش بيخلي كل الموبايلات تنزل الكتالوج تاني (`updated_at` بيتحرك بس لو الصنف اتغير).
- التطبيق: الإرسال بيتجمّع (طلب واحد تقريباً كل ثانية للموبايل مهما سكان بسرعة)، كل الـ polling بيقف لما الصفحة مخفية وفيه jitter وتباطؤ لو فيه أخطاء (`lib/usePolling.ts`)، كتابة الكتالوج في الموبايل أسرع، وخدمة الـ service worker v4 (بتمسح الكاش القديم).
- أدوات القياس في `supabase/bench` (`README.md` فيه النتايج والأوامر).

## تحديثات الدفعة 9
- migration `0013`: **اقتراح باركودات قريبة** في تاب "منتجات اسكانت بس ملهاش داتا" (ناقص/زيادة/مختلف/مقلوبين رقم، مرتبة: اللي في السحبة وملوش جرد أولاً، مع تلوين الرقم المختلف). وتنضيف indexes (الجرد صف بقى ~337 بايت بدل 509). و`session_progress` بقت بترجع expected/counted فلوحة المتابعة مبقتش بتحمّل كل النتايج. و`public.ping()` للـ keep-alive.
- لوحة المتابعة والأداء بتتحدّث كل دقيقة. صفوف النتايج بتتحدّث بس في التابات اللي بتعرضها (كل 3 دقايق أو بزرار 🔄 تحديث).
- `keepalive/`: Worker صغير بيصحّي Supabase مرتين في الأسبوع عشان المشروع المجاني ميتوقفش بين فترات الجرد.

### حدود Supabase المجاني (من docs.supabase.com، ديسمبر 2026) ومقارنتها بالاستخدام
| الحد | القيمة | استخدامنا المتوقع (80 مستخدم، ~25 يوم/ربع) |
| --- | --- | --- |
| حجم الداتابيز | 500MB | ~337 بايت/صف جرد؛ لو الجلسات فضلت كلها ~1GB في الربع. **لازم تصدّر وتمسح الجلسة بعد كل فرع** |
| Egress (خارج من Supabase) | 5GB/شهر (+5GB cached) | تقدير 3–6GB/شهر قبل الضغط؛ راقب Usage بعد أول يوم |
| اتصالات الداتابيز | 60 مباشر / 200 pooler | الـ API بيستخدم pool صغير؛ مش مشكلة لـ 80 |
| Realtime | 200 اتصال، 100 رسالة/ث | بس المحاسبين/الأدمن بيشتركوا (قلة) |
| الـ CPU | مشترك (Nano) | القياس: 600+ عملية/ث على كور واحد؛ المطلوب ~33/ث |
| الإيقاف | بعد أسبوع من غير نشاط (الاستعادة من لوحة Supabase) | بين الفترات ~شهرين ← استخدم `keepalive/` |
| النسخ الاحتياطي | مفيش على المجاني | صدّر Excel + محضر PDF لكل جلسة |

## الحالة
كل اللي فوق متنفّذ ومتختبر (tsc، next build، 115 اختبار وحدة، 190 اختبار DB، `wrangler deploy --dry-run`).
المتبقي عندي: تشغيل migrations 0006→0013 على Supabase، إعداد Google OAuth، تجربة حقيقية بالـ PDA والكاميرا والأوفلاين على موبايل، ومراجعة الافتراضات فوق.
