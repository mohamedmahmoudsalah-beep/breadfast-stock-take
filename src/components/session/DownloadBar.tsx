'use client';

import { useState } from 'react';
import { Btn, ErrorBox, card } from '../ui';
import { usePrefs } from '../Prefs';
import { buildDataset, DATASETS, type DatasetId, type ExportInput } from '@/lib/export';
import { downloadWorkbook } from '@/lib/excel';
import { downloadSheetPdf } from '@/lib/pdf';

/** Excel / PDF download of one dataset (ALL DATA, increase, decrease, missing…) in the reference workbook's layout. */
export function DownloadBar({ input, filename, only }: { input: () => Promise<ExportInput>; filename: string; only?: DatasetId[] }) {
  const { t } = usePrefs();
  const list = DATASETS.filter((d) => !only || only.includes(d.id));
  const [id, setId] = useState<DatasetId>(list[0].id);
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function go(kind: 'xlsx' | 'pdf') {
    setBusy(kind); setErr(null);
    try {
      const data = await input();
      const sheet = buildDataset(id, data);
      const base = `${filename} - ${sheet.name}`;
      if (kind === 'xlsx') await downloadWorkbook([sheet], `${base}.xlsx`);
      else await downloadSheetPdf(sheet, `${data.branchName} — ${sheet.name}${data.dateLabel ? ` — ${data.dateLabel}` : ''}`, `${base}.pdf`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={`${card} space-y-3 p-4`}>
      {list.length > 1 ? (
        <select value={id} onChange={(e) => setId(e.target.value as DatasetId)} className="h-12 w-full rounded-xl border border-black/10 bg-white px-3 text-base font-bold">
          {list.map((d) => <option key={d.id} value={d.id}>{t(d.label)}</option>)}
        </select>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Btn className="h-12" disabled={busy !== null} onClick={() => void go('xlsx')}>{busy === 'xlsx' ? '…' : '⬇ Excel'}</Btn>
        <Btn variant="soft" className="h-12" disabled={busy !== null} onClick={() => void go('pdf')}>{busy === 'pdf' ? '…' : '⬇ PDF'}</Btn>
      </div>
      <ErrorBox>{err}</ErrorBox>
    </div>
  );
}
