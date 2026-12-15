'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { usePrefs } from '@/components/Prefs';
import { Btn, ErrorBox, ProgressBar, card, fmt } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { openWorkbook, type Workbook } from '@/lib/excel';
import { PRODUCT_FIELDS, autoMap, missingRequired, type Mapping, type ParsedTable } from '@/lib/mapping';
import { normalizeBarcode, normalizeProductId, splitBarcodes } from '@/lib/barcode';

export default function ProductsPage() {
  return (
    <AppShell roles={['admin', 'accountant']}>
      <Products />
    </AppShell>
  );
}

function Products() {
  const { t } = usePrefs();
  const [total, setTotal] = useState<number | null>(null);
  const [wb, setWb] = useState<Workbook | null>(null);
  const [sheet, setSheet] = useState('');
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function count() {
    const { count: c } = await supabase.from('products').select('product_id', { count: 'exact', head: true });
    setTotal(c ?? 0);
  }
  useEffect(() => { void count(); }, []);

  function selectSheet(w: Workbook, name: string) {
    const parsed = w.read(name, PRODUCT_FIELDS);
    setSheet(name); setTable(parsed); setMapping(autoMap(parsed.headers, PRODUCT_FIELDS));
  }
  async function onFile(f?: File) {
    if (!f) return;
    setErr(null); setDone(null);
    try {
      const w = await openWorkbook(f);
      setWb(w);
      selectSheet(w, w.sheetNames.find((n) => /product/i.test(n)) ?? w.sheetNames[0]);
    } catch (e) { setErr((e as Error).message); }
  }

  function prepare() {
    const products = new Map<string, { product_id: string; barcode: string | null; name: string; internal_category: string | null; active: boolean }>();
    const barcodes = new Map<string, string>();
    const costs = new Map<string, { product_id: string; cost: number | null; price: number | null }>();
    const images = new Map<string, string>();
    let skipped = 0;
    if (!table) return { products: [], barcodes: [], costs: [], images: [] as { product_id: string; image_url: string }[], skipped };
    const g = (r: Record<string, unknown>, k: string) => (mapping[k] ? r[mapping[k] as string] : undefined);
    for (const r of table.rows) {
      const pid = normalizeProductId(g(r, 'product_id'));
      const name = String(g(r, 'name') ?? '').trim();
      if (!pid || !name) { skipped++; continue; }
      const codes = splitBarcodes(g(r, 'barcode'));
      products.set(pid, {
        product_id: pid, barcode: codes[0] ?? normalizeBarcode(g(r, 'barcode')), name,
        internal_category: String(g(r, 'internal_category') ?? '').trim() || null, active: true,
      });
      for (const c of codes) barcodes.set(c, pid);
      const img = String(g(r, 'image_url') ?? '').trim();
      if (/^https?:\/\//i.test(img)) images.set(pid, img);
      const price = Number(g(r, 'price')); const cost = Number(g(r, 'cost'));
      const hasP = mapping.price && g(r, 'price') !== null && g(r, 'price') !== undefined && g(r, 'price') !== '' && Number.isFinite(price);
      const hasC = mapping.cost && g(r, 'cost') !== null && g(r, 'cost') !== undefined && g(r, 'cost') !== '' && Number.isFinite(cost);
      if (hasP || hasC) costs.set(pid, { product_id: pid, cost: hasC ? cost : null, price: hasP ? price : null });
    }
    return {
      products: [...products.values()],
      barcodes: [...barcodes.entries()].map(([barcode, product_id]) => ({ barcode, product_id })),
      costs: [...costs.values()],
      images: [...images.entries()].map(([product_id, image_url]) => ({ product_id, image_url })),
      skipped,
    };
  }

  async function upload() {
    const { products, barcodes, costs, images } = prepare();
    if (!products.length) return setErr(t('مفيش صفوف صالحة في الملف.'));
    setBusy(true); setErr(null); setDone(null); setPct(0);
    try {
      const CH = 1000;
      const steps = Math.ceil(products.length / CH) + Math.ceil(barcodes.length / CH) + Math.ceil(costs.length / CH) + Math.ceil(images.length / CH);
      let step = 0;
      const tick = () => setPct(Math.round((++step / Math.max(1, steps)) * 100));
      for (let i = 0; i < products.length; i += CH) {
        const { error } = await supabase.from('products').upsert(products.slice(i, i + CH), { onConflict: 'product_id' });
        if (error) throw error; tick();
      }
      for (let i = 0; i < barcodes.length; i += CH) {
        const { error } = await supabase.from('product_barcodes').upsert(barcodes.slice(i, i + CH), { onConflict: 'barcode' });
        if (error) throw error; tick();
      }
      for (let i = 0; i < costs.length; i += CH) {
        const { error } = await supabase.rpc('upsert_costs', { p_items: costs.slice(i, i + CH) });
        if (error) throw error; tick();
      }
      for (let i = 0; i < images.length; i += CH) {
        const { error } = await supabase.rpc('set_product_images', { p_items: images.slice(i, i + CH) });
        if (error) throw error; tick();
      }
      setDone(`${fmt(products.length, 0)} ${t('صنف اتحدّثوا.')} ${t('الأجهزة هتسحب التغييرات لوحدها.')}`);
      setTable(null); setWb(null);
      await count();
    } catch (e) {
      setErr((e as { message?: string }).message ?? 'upload failed');
    } finally { setBusy(false); }
  }

  const missing = table ? missingRequired(mapping, PRODUCT_FIELDS) : [];
  const p = table ? prepare() : null;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{t('المنتجات')}</h1>
      <div className={`${card} flex items-center justify-between`}>
        <p className="font-bold">{t('عدد المنتجات في النظام')}</p>
        <p dir="ltr" className="text-3xl font-extrabold text-brand">{total === null ? '…' : fmt(total, 0)}</p>
      </div>
      <div className={`${card} space-y-4`}>
        <h2 className="text-xl font-extrabold">{t('رفع / تحديث قايمة المنتجات')}</h2>
        <p className="text-sm text-ink/70">{t('الأصناف الموجودة بتتحدّث والجديدة بتتضاف. مفيش حاجة بتتمسح.')}</p>
        <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={(e) => void onFile(e.target.files?.[0])} className="block w-full rounded-xl border border-black/10 p-3 text-base file:me-3 file:rounded-lg file:border-0 file:bg-brand file:px-4 file:py-2 file:font-bold file:text-white" />
        {wb && table ? (
          <div className="space-y-4">
            {wb.sheetNames.length > 1 ? (
              <select value={sheet} onChange={(e) => selectSheet(wb, e.target.value)} className="h-12 w-full rounded-xl border border-black/10 px-3">
                {wb.sheetNames.map((n) => <option key={n}>{n}</option>)}
              </select>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              {PRODUCT_FIELDS.map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-sm font-bold text-ink/70">{f.label}{f.required ? ' *' : ''}</span>
                  <select dir="ltr" value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })} className="h-12 w-full rounded-xl border border-black/10 px-3">
                    <option value="">—</option>
                    {table.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {missing.length ? <ErrorBox>{t('لازم تختار العمود:')} {missing.join('، ')}</ErrorBox> : null}
            {p ? <p className="text-sm font-semibold text-ink/80">{fmt(p.products.length, 0)} {t('صنف')} · {fmt(p.barcodes.length, 0)} {t('باركود')} · {fmt(p.costs.length, 0)} {t('سعر/تكلفة')} · {fmt(p.images.length, 0)} {t('صورة')} · {fmt(p.skipped, 0)} {t('صف متخطى')}</p> : null}
            {busy ? <ProgressBar pct={pct} /> : null}
            <Btn className="h-14 w-full text-lg" disabled={busy || missing.length > 0} onClick={() => void upload()}>{busy ? '…' : t('تأكيد ورفع')}</Btn>
          </div>
        ) : null}
        <ErrorBox>{err}</ErrorBox>
        {done ? <p className="rounded-xl bg-emerald-50 px-4 py-3 font-bold text-emerald-700">{done}</p> : null}
      </div>
    </div>
  );
}
