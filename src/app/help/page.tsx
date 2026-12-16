'use client';

import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { usePrefs } from '@/components/Prefs';
import { card } from '@/components/ui';

export default function HelpPage() {
  return (
    <AppShell roles={['admin', 'accountant']}>
      <Help />
    </AppShell>
  );
}

interface Step { title: [string, string]; where?: [string, string, string]; body: [string, string][] }

const STEPS: Step[] = [
  {
    title: ['١) جهّز قايمة المنتجات (مرة وكل ما تتغير)', '1) Prepare the product list (once, and whenever it changes)'],
    where: ['/products/', 'المنتجات', 'Products'],
    body: [
      ['ارفع ملف Excel فيه: Product ID، الاسم، الباركود، الكاتيجوري، التكلفة.', 'Upload an Excel file with Product ID, name, barcode, category, cost.'],
      ['الفروع: من صفحة الفروع حمّل التمبليت واملاه وارفعه، أو ضيف فرع فرع.', 'Branches: on the Branches page download the template, fill it and upload it, or add branches one by one.'],
      ['لو عاوز صورة للصنف، ضيف عمود اسمه Image URL فيه لينك الصورة (لينك Google Drive شغال).', 'For a product image add a column named Image URL with the picture link (Google Drive links work).'],
      ['الرفع بيضيف ويحدّث بس، مبيمسحش حاجة.', 'Uploading only adds and updates, it never deletes.'],
    ],
  },
  {
    title: ['٢) حدد مواعيد الجرد وابدأ الجلسة', '2) Plan the count dates and start the session'],
    where: ['/sessions/', 'الجلسات', 'Sessions'],
    body: [
      ['الأدمن بيضيف ميعاد (الفرع + التاريخ + Day 1 أو Day 2) أو يرفع شيت فيه ٣ أعمدة: الفرع، التاريخ، اليوم.', 'The admin adds a date (branch + date + Day 1/2) or uploads a sheet with 3 columns: branch, date, day.'],
      ['لما ييجي اليوم اضغط "ابدأ الجلسة" جنب الميعاد.', 'When the day comes press "Start session" next to the date.'],
      ['الفرع اللي بيجرد على يومين: اعمل جلسة لكل يوم (كاتيجوري مختلفة في كل يوم) وإنت اللي بتجمعهم.', 'A branch counted over two days gets one session per day (different categories each day); you combine them yourself.'],
    ],
  },
  {
    title: ['٣) ارفع سحبة السيستم', '3) Upload the system stock pull'],
    where: ['/sessions/', 'الجلسات ← السيستم', 'Sessions → System'],
    body: [
      ['افتح الجلسة ← تاب "السيستم" ← ارفع ملف FP Stock (Product ID + الكمية).', 'Open the session → System tab → upload the FP Stock file (Product ID + qty).'],
      ['تحت الرفع هيظهر كارت "أصناف ليها رصيد ومالهاش باركود": اكتب لها باركود عشان الجاردين يسكانوها.', 'Below it you will see "items with stock but no barcode": type a barcode so the counters can scan them.'],
    ],
  },
  {
    title: ['٤) الجاردين يجردوا', '4) Counters count'],
    where: ['/count/', 'الجرد', 'Count'],
    body: [
      ['كل جارد يدخل بحساب Google بتاعه. أول مرة بيروح لقايمة الانتظار لحد ما توافق عليه (خطوة ٩).', 'Each counter signs in with Google. The first time they wait in the queue until you approve (step 9).'],
      ['الجارد بيسكان بالكاميرا أو الاسكانر، يكتب الكمية ويحفظ. الشغل بيمشي أوفلاين وبيترفع لما النت يرجع.', 'The counter scans with the camera or scanner, types the quantity and saves. Works offline and uploads when the connection returns.'],
      ['من تاب "لوحة المتابعة" هتشوف التقدم وأداء كل جارد (UPH و QPH).', 'The dashboard tab shows progress and every counter’s performance (UPH and QPH).'],
    ],
  },
  {
    title: ['٥) راجع النتايج', '5) Review the results'],
    where: ['/sessions/', 'الجلسة ← النتايج', 'Session → Results'],
    body: [
      ['هتلاقي الأصناف متقسمة: زيادات، نواقص، ما اتجردش، ومجرود وملوش سيستم.', 'Items are split into excess, shortage, not counted and counted-without-system.'],
      ['من نفس التاب تقدر تحمّل أي قايمة منهم Excel أو PDF.', 'From the same tab you can download any of those lists as Excel or PDF.'],
    ],
  },
  {
    title: ['٦) ابعت الزيادات والنواقص والميسنج للجاردين', '6) Send excess, shortage and missing items back to the counters'],
    where: ['/sessions/', 'الجلسة ← الجولات', 'Session → Rounds'],
    body: [
      ['اختار اللي عاوزه (زيادات / نواقص / مجرود وملوش سيستم / ما اتجردش) وهتشوف عدد كل نوع.', 'Tick what you want (excess / shortage / counted-without-system / not counted); each shows its count.'],
      ['اضغط "ابدأ الجولة". الجاردين هيلاقوا "قايمة الجولة" مقسّمة بالكاتيجوري وفيها صورة الصنف.', 'Press "Start round". Counters get a "Round list" grouped by category, with the product image.'],
      ['الجارد بيشوف الصنف زيادة ولا نقص وآخر عدد اتجرد (للقراءة بس)، ومبيشوفش كمية السيستم.', 'The counter sees whether it is excess or shortage and the last counted quantity (read-only), never the system quantity.'],
      ['أول ما جارد يفتح صنف بيتقفل على الباقي، ولما يحفظ الصنف بيختفي من القايمة عند الكل.', 'When a counter opens an item it is locked for the others; after saving it disappears from everyone’s list.'],
      ['لو اتنين جردوا نفس الصنف، هيظهر لك كارت "أصناف اتجردت مرتين" وانت تختار الكمية الصح.', 'If two people counted the same item a card appears and you pick the right quantity.'],
    ],
  },
  {
    title: ['٧) حمّل الداتا', '7) Download the data'],
    where: ['/sessions/', 'الجلسة ← ALL DATA', 'Session → ALL DATA'],
    body: [
      ['تاب ALL DATA فيه كل الأصناف بنفس أعمدة الشيت المرجعي، وتقدر تحمله Excel أو PDF (والـ PDF عليه اللوجو وعلامة مائية).', 'The ALL DATA tab holds every item with the reference sheet columns, as Excel or PDF (the PDF carries the logo and a watermark).'],
      ['اضغط على التكلفة أو كمية السيستم أو الكمية المجرودة عشان تعدلها. تعديل التكلفة بيأثر على كل الجلسات.', 'Tap the cost, system qty or counted qty to edit it. Editing the cost affects every session.'],
      ['الفلاتر فوق (الحالة، الكاتيجوري، الجارد، اللي فيه فرق بس، بحث) والتحميل بيشمل اللي ظاهر بعد الفلتر.', 'Use the filters on top (status, category, counter, only differences, search); downloads include what the filters show.'],
      ['زرار "تحميل Excel" فوق بيطلع كل الشيتات: Increase, Decrease, Missing PHY, Missing SYS, All Data, SUM.', 'The Excel button on top exports all sheets: Increase, Decrease, Missing PHY, Missing SYS, All Data, SUM.'],
    ],
  },
  {
    title: ['٨) اقفل الجلسة', '8) Close the session'],
    body: [
      ['بعد ما تحمّل وتراجع، اقفل الجلسة من تاب الجولات. بعد القفل مفيش جرد جديد.', 'After downloading and reviewing, close the session from the Rounds tab. No new counts after that.'],
      ['السوبر أدمن: من تاب "السيستم" زرار "حمّل الداتا وامسح الجلسة" بيحمّل كل الشيتات وبعدها يمسح الجلسة بالكامل (السحبة والجولات والكميات) بالباسورد. مفيش حاجة بتفضل منها.', 'Super admin: the "Download and wipe session" button on the System tab downloads every sheet, then deletes the whole session (system pull, rounds, counts) with the password. Nothing is kept.'],
    ],
  },
  {
    title: ['٩) وافق على الناس الجداد (الأدمن)', '9) Approve new people (admin)'],
    where: ['/admin/users/', 'المستخدمين', 'Users'],
    body: [
      ['أي حد يسجل بحساب Google بيظهر في "طلبات بانتظار الموافقة".', 'Anyone who signs in with Google shows up under "requests waiting for approval".'],
      ['اختار الدور والفرع واضغط موافقة. الجارد مش هيشوف غير فرعه.', 'Pick the role and branch and press approve. A counter only sees their branch.'],
      ['تقدر تحذف أي مستخدم بزرار 🗑 (جرده القديم بيفضل باسمه)، وتضيفه تاني من القايمة.', 'You can delete any user with the 🗑 button (their old counts keep their name) and add them again later.'],
    ],
  },
];

function Help() {
  const { lang } = usePrefs();
  const i = lang === 'ar' ? 0 : 1;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{lang === 'ar' ? 'مساعدة — إزاي أشغّل الجرد' : 'Help — how to run a count'}</h1>
      <p className="text-ink/70">{lang === 'ar' ? 'خطوات بالترتيب من أول رفع المنتجات لحد قفل الجلسة.' : 'Step by step, from uploading products to closing the session.'}</p>
      {STEPS.map((s) => (
        <section key={s.title[0]} className={`${card} space-y-2`}>
          <h2 className="text-lg font-extrabold text-brand">{s.title[i]}</h2>
          {s.where ? (
            <Link href={s.where[0]} className="inline-flex h-10 items-center rounded-xl bg-brand-50 px-4 font-bold text-brand">
              {lang === 'ar' ? 'روح لـ' : 'Go to'} {s.where[i + 1]} →
            </Link>
          ) : null}
          <ul className="list-disc space-y-1 ps-6 text-base leading-relaxed">
            {s.body.map((b) => <li key={b[0]}>{b[i]}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}
