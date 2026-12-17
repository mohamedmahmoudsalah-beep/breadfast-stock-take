'use client';

import { useEffect, useState } from 'react';
import { Btn, ErrorBox, ProgressBar, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { openWorkbook, type Workbook } from '@/lib/excel';
import { SNAPSHOT_FIELDS, autoMap, missingRequired, type Mapping, type ParsedTable } from '@/lib/mapping';
import { normalizeProductId } from '@/lib/barcode';
import { SystemQtyEditor } from './SystemQtyEditor';

interface SnapRow { id: string; version: number; uploaded_at: string; row_count: number | null; source_filename: string | null }

export function SnapshotTab({ sessionId, closed, onUploaded }: { sessionId: string; closed: boolean; onUploaded: () => void }) {
  const { t } = usePrefs();
  const [wb, setWb] = useState<Workbook | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheet, setSheet] = useState('');
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [updateCosts, setUpdateCosts] = useState(true);
  const [mode, setMode] = useState<'replace' | 'merge'>('replace');
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [history, setHistory] = useState<SnapRow[]>([]);

  async function loadHistory() {
    const { data } = await supabase.from('snapshots').select('id,version,uploaded_at,row_count,source_filename').eq('session_id', sessionId).order('version', { ascending: false });
    setHistory((data ?? []) as SnapRow[]);
  }
  useEffect(() => { void loadHistory(); }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  function selectSheet(w: Workbook, name: string) {
    const parsed = w.read(name, SNAPSHOT_FIELDS);
    setSheet(name);
    setTable(parsed);
    setMapping(autoMap(parsed.headers, SNAPSHOT_FIELDS));
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setErr(null); setDone(null);
    try {
      const w = await openWorkbook(f);
      setWb(w); setFileName(f.name);
      const guess = w.sheetNames.find((n) => /snapshot/i.test(n)) ?? w.sheetNames[0];
      selectSheet(w, guess);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const missing = table ? missingRequired(mapping, SNAPSHOT_FIELDS) : [];

  function prepared() {
    if (!table) return { items: [] as { product_id: string; system_qty: number; internal_category?: string }[], costs: [] as { product_id: string; cost: number }[], skipped: 0, merged: 0 };
    const sum = new Map<string, number>();
    const costMap = new Map<string, number>();
    const catMap = new Map<string, string>();
    let skipped = 0, merged = 0;
    for (const r of table.rows) {
      const pid = normalizeProductId(r[mapping.product_id ?? '']);
      const q = Number(r[mapping.system_qty ?? '']);
      if (!pid || !Number.isFinite(q)) { skipped++; continue; }
      if (sum.has(pid)) merged++;
      sum.set(pid, (sum.get(pid) ?? 0) + q);
      if (mapping.internal_category) {
        const cat = String(r[mapping.internal_category] ?? '').trim();
        if (cat) catMap.set(pid, cat); // the pull's category is the accurate one
      }
      if (mapping.cost) {
        const c = Number(r[mapping.cost]);
        if (Number.isFinite(c)) costMap.set(pid, c);
      }
    }
    return {
      items: [...sum.entries()].map(([product_id, system_qty]) => (catMap.has(product_id) ? { product_id, system_qty, internal_category: catMap.get(product_id) } : { product_id, system_qty })),
      costs: [...costMap.entries()].map(([product_id, cost]) => ({ product_id, cost })),
      skipped, merged,
    };
  }

  async function upload() {
    if (!table) return;
    const { items, costs } = prepared();
    if (!items.length) return setErr(t('مفيش صفوف صالحة في الملف.'));
    setBusy(true); setErr(null); setDone(null); setPct(0);
    let snapId: string | null = null;
    try {
      if (mode === 'merge') {
        // edit the CURRENT pull in place: only the products in this file change
        const CHM = 1000;
        let updated = 0, added = 0;
        for (let i = 0; i < items.length; i += CHM) {
          const { data, error } = await supabase.rpc('update_snapshot_items', { p_session: sessionId, p_items: items.slice(i, i + CHM) });
          if (error) throw error;
          const r = data as { updated: number; added: number };
          updated += r.updated; added += r.added;
          setPct(Math.round(((i + CHM) / items.length) * 90));
        }
        if (updateCosts && costs.length) {
          for (let i = 0; i < costs.length; i += CHM) {
            const { error } = await supabase.rpc('upsert_costs', { p_items: costs.slice(i, i + CHM) });
            if (error) throw error;
          }
        }
        setPct(100);
        setDone(`${t('اتعدّل')} ${fmt(updated, 0)} ${t('صنف واتضاف')} ${fmt(added, 0)}. ${t('باقي السحبة زي ما هي.')}`);
        setTable(null); setWb(null);
        await loadHistory();
        onUploaded();
        return;
      }
      const { data: last } = await supabase.from('snapshots').select('version').eq('session_id', sessionId).order('version', { ascending: false }).limit(1);
      const version = ((last?.[0] as { version: number } | undefined)?.version ?? 0) + 1;
      const { data: snap, error: e1 } = await supabase.from('snapshots').insert({ session_id: sessionId, version, source_filename: fileName, row_count: items.length }).select('id').single();
      if (e1) throw e1;
      snapId = (snap as { id: string }).id;
      const CH = 1000;
      for (let i = 0; i < items.length; i += CH) {
        const chunk = items.slice(i, i + CH).map((x) => ({ snapshot_id: snapId, ...x }));
        const { error } = await supabase.from('snapshot_items').insert(chunk);
        if (error) throw error;
        setPct(Math.round(((i + chunk.length) / items.length) * 90));
      }
      if (updateCosts && costs.length) {
        for (let i = 0; i < costs.length; i += CH) {
          const { error } = await supabase.rpc('upsert_costs', { p_items: costs.slice(i, i + CH) });
          if (error) throw error;
        }
      }
      setPct(100);
      setDone(`${t('اترفع')} v${version}: ${fmt(items.length, 0)} ${t('صنف. النتايج اتحسبت من جديد.')}`);
      setTable(null); setWb(null);
      await loadHistory();
      onUploaded();
    } catch (e) {
      if (snapId) await supabase.from('snapshots').delete().eq('id', snapId); // never leave a half-uploaded version
      setErr((e as { message?: string }).message ?? 'upload failed');
    } finally {
      setBusy(false);
    }
  }

  const p = table ? prepared() : null;
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-4`}>
        <h2 className="text-xl font-extrabold">{t('رفع Snapshot المخزون (FP Stock Snapshot)')}</h2>
        <p className="text-sm text-ink/70">{t('ينفع ترفع أو تعيد الرفع في أي وقت. آخر نسخة هي اللي بتتحسب بيها النتايج.')}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button onClick={() => setMode('replace')} className={`rounded-xl p-3 text-start ${mode === 'replace' ? 'bg-brand text-white' : 'bg-mist'}`}>
            <span className="block font-extrabold">{t('استبدال السحبة كلها')}</span>
            <span className="block text-xs opacity-80">{t('نسخة جديدة بدل القديمة.')}</span>
          </button>
          <button disabled={history.length === 0} onClick={() => setMode('merge')} className={`rounded-xl p-3 text-start disabled:opacity-50 ${mode === 'merge' ? 'bg-brand text-white' : 'bg-mist'}`}>
            <span className="block font-extrabold">{t('تعديل السحبة بملف')}</span>
            <span className="block text-xs opacity-80">{t('بيحدّث أو يضيف الأصناف اللي في الملف بس، والباقي زي ما هو.')}</span>
          </button>
        </div>
        {closed ? <ErrorBox>{t('الجلسة مقفولة.')}</ErrorBox> : null}
        <input type="file" accept=".xlsx,.xls,.csv" disabled={busy || closed} onChange={(e) => void onFile(e.target.files?.[0])} className="block w-full rounded-xl border border-black/10 p-3 text-base file:me-3 file:rounded-lg file:border-0 file:bg-brand file:px-4 file:py-2 file:font-bold file:text-white" />

        {wb && table ? (
          <div className="space-y-4">
            {wb.sheetNames.length > 1 ? (
              <label className="block space-y-1">
                <span className="text-sm font-bold text-ink/70">{t('الشيت')}</span>
                <select value={sheet} onChange={(e) => selectSheet(wb, e.target.value)} className="h-12 w-full rounded-xl border border-black/10 px-3">
                  {wb.sheetNames.map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              {SNAPSHOT_FIELDS.map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-sm font-bold text-ink/70">{f.label}{f.required ? ' *' : ''}</span>
                  <select dir="ltr" value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })} className="h-12 w-full rounded-xl border border-black/10 px-3">
                    <option value="">—</option>
                    {table.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {mapping.cost ? (
              <label className="flex min-h-12 items-center gap-3">
                <input type="checkbox" checked={updateCosts} onChange={(e) => setUpdateCosts(e.target.checked)} className="h-5 w-5 accent-brand" />
                <span className="font-semibold">{t('حدّث التكلفة (Cost) من الملف')}</span>
              </label>
            ) : null}

            <div className="overflow-x-auto rounded-xl border border-black/10">
              <table dir="ltr" className="w-full text-sm">
                <thead className="bg-mist"><tr>{table.headers.slice(0, 8).map((h) => <th key={h} className="px-3 py-2 text-start">{h}</th>)}</tr></thead>
                <tbody>
                  {table.rows.slice(0, 5).map((r, i) => (
                    <tr key={i} className="border-t border-black/5">{table.headers.slice(0, 8).map((h) => <td key={h} className="px-3 py-2">{String(r[h] ?? '')}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>

            {missing.length ? <ErrorBox>{t('لازم تختار العمود:')} {missing.join('، ')}</ErrorBox> : null}
            {p ? (
              <p className="text-sm font-semibold text-ink/80">
                {fmt(p.items.length, 0)} {t('صنف صالح')} · {fmt(p.skipped, 0)} {t('صف متخطى')} · {fmt(p.merged, 0)} {t('صف مكرر اتجمع')}
              </p>
            ) : null}
            {busy ? <ProgressBar pct={pct} /> : null}
            <Btn className="h-14 w-full text-lg" disabled={busy || closed || missing.length > 0} onClick={() => void upload()}>
              {busy ? '…' : mode === 'merge' ? t('تأكيد وتعديل السحبة') : t('تأكيد ورفع')}
            </Btn>
          </div>
        ) : null}
        <ErrorBox>{err}</ErrorBox>
        {done ? <p className="rounded-xl bg-emerald-50 px-4 py-3 font-bold text-emerald-700">{done}</p> : null}
      </div>

      <SystemQtyEditor sessionId={sessionId} closed={closed} hasPull={history.length > 0} onEdited={onUploaded} />

      {history.length ? (
        <div className={card}>
          <h3 className="mb-2 font-extrabold">{t('النسخ المرفوعة')}</h3>
          <ul className="divide-y divide-black/5">
            {history.map((h, i) => (
              <li key={h.id} className="flex items-center gap-3 py-2 text-sm">
                <span dir="ltr" className="font-extrabold">v{h.version}</span>
                <span className="min-w-0 flex-1 truncate">{h.source_filename ?? '—'}</span>
                <span dir="ltr">{fmt(h.row_count, 0)}</span>
                <span dir="ltr" className="text-ink/60">{new Date(h.uploaded_at).toLocaleString('en-GB', { timeZone: 'Africa/Cairo' })}</span>
                {i === 0 ? <span className="rounded-full bg-brand-50 px-2 font-bold text-brand">{t('الحالية')}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
