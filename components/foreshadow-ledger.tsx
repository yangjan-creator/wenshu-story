'use client';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { DictKey } from '@/lib/i18n';

// 伏筆帳本（Plan 07A）：埋→收全生命週期一覽。computed_status 由後端 SQL 現算（真相來源）。
// 展開一列＝埋點/回收點管理（加/刪 ref）；就地編輯名稱/真相/回收章。

type Chapter = { id: string; display_no: number; title: string };
type Foreshadow = {
  id: string; name: string; truth_md: string; payoff_chapter_id: string | null;
  plants: number; computed_status: 'planned' | 'planted' | 'paid' | 'orphan';
};
type Ref = { foreshadow_id: string; chapter_id: string; beat_no: number; kind: 'plant' | 'payoff'; excerpt: string };

const STATUS_KEY: Record<string, { labelKey: DictKey; color: string }> = {
  planned: { labelKey: 'foreshadow.statusPlanned', color: 'var(--muted)' },
  planted: { labelKey: 'foreshadow.statusPlanted', color: 'var(--bronze)' },
  paid: { labelKey: 'foreshadow.statusPaid', color: 'var(--verd)' },
  orphan: { labelKey: 'foreshadow.statusOrphan', color: 'var(--danger)' },
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  if (!r.ok && r.status !== 204) throw new Error(`${r.status}`);
  return r.status === 204 ? null : r.json();
}

export default function ForeshadowLedger({ projectId }: { projectId: string }) {
  const t = useT();
  const [items, setItems] = useState<Foreshadow[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refs, setRefs] = useState<Ref[]>([]);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const [f, c] = await Promise.all([
      api(`/api/projects/${projectId}/foreshadows`),
      api(`/api/projects/${projectId}/chapters`),
    ]);
    setItems(f.data);
    setChapters(c.data);
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  const chapterLabel = useCallback(
    (id: string | null) => {
      if (!id) return t('common.unspecified');
      const c = chapters.find((x) => x.id === id);
      return c ? t('foreshadow.chapterLabel', { n: c.display_no, title: c.title }) : t('foreshadow.chapterDeleted');
    },
    [chapters, t],
  );

  async function loadRefs(id: string) {
    const j = await api(`/api/foreshadows/${id}/refs`);
    setRefs(j.data);
  }
  async function toggleExpand(id: string) {
    if (expandedId === id) { setExpandedId(null); return; }
    await loadRefs(id);
    setExpandedId(id);
  }
  async function refreshExpanded(id: string) {
    await load();
    await loadRefs(id);
  }

  async function createForeshadow(name: string, truthMd: string, payoffChapterId: string) {
    if (!name.trim()) return;
    await api(`/api/projects/${projectId}/foreshadows`, {
      method: 'POST',
      body: JSON.stringify({ name: name.trim(), ...(truthMd ? { truthMd } : {}), ...(payoffChapterId ? { payoffChapterId } : {}) }),
    });
    setCreating(false);
    await load();
  }
  async function saveMeta(id: string, patch: { name?: string; truthMd?: string; payoffChapterId?: string | null }) {
    await api(`/api/foreshadows/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
    await load();
  }
  async function archiveItem(id: string) {
    await api(`/api/foreshadows/${id}`, { method: 'DELETE' });
    if (expandedId === id) setExpandedId(null);
    await load();
  }
  async function addRef(id: string, chapterId: string, kind: 'plant' | 'payoff', beatNo: string, excerpt: string) {
    if (!chapterId) return;
    await api(`/api/foreshadows/${id}/refs`, {
      method: 'POST',
      body: JSON.stringify({ chapterId, kind, ...(beatNo ? { beatNo: Number(beatNo) } : {}), ...(excerpt ? { excerpt } : {}) }),
    });
    await refreshExpanded(id);
  }
  async function removeRef(id: string, chapterId: string, kind: 'plant' | 'payoff', beatNo: number) {
    await api(`/api/foreshadows/${id}/refs`, { method: 'DELETE', body: JSON.stringify({ chapterId, kind, beatNo }) });
    await refreshExpanded(id);
  }

  return (
    <div className="grid gap-3">
      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b" style={{ borderColor: 'var(--line)' }}>
              <th className="p-3 label">{t('foreshadow.tableHeadName')}</th>
              <th className="p-3 label">{t('foreshadow.tableHeadStatus')}</th>
              <th className="p-3 label">{t('foreshadow.tableHeadPlants')}</th>
              <th className="p-3 label">{t('foreshadow.tableHeadPayoff')}</th>
              <th className="p-3 label"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((f) => (
              <LedgerRow key={f.id} f={f} chapters={chapters} chapterLabel={chapterLabel}
                expanded={expandedId === f.id} refs={expandedId === f.id ? refs : []}
                onToggle={() => toggleExpand(f.id)}
                onSaveMeta={(patch) => saveMeta(f.id, patch)}
                onArchive={() => archiveItem(f.id)}
                onAddRef={(chapterId, kind, beatNo, excerpt) => addRef(f.id, chapterId, kind, beatNo, excerpt)}
                onRemoveRef={(chapterId, kind, beatNo) => removeRef(f.id, chapterId, kind, beatNo)} />
            ))}
            {items.length === 0 && (
              <tr><td colSpan={5} className="hint p-4">{t('foreshadow.emptyHint')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {creating ? (
        <NewForeshadowForm chapters={chapters} onAdd={createForeshadow} onCancel={() => setCreating(false)} />
      ) : (
        <button className="btn-primary" onClick={() => setCreating(true)}>{t('foreshadow.newButton')}</button>
      )}
    </div>
  );
}

function LedgerRow(props: {
  f: Foreshadow; chapters: Chapter[]; chapterLabel: (id: string | null) => string;
  expanded: boolean; refs: Ref[];
  onToggle: () => void;
  onSaveMeta: (patch: { name?: string; truthMd?: string; payoffChapterId?: string | null }) => void;
  onArchive: () => void;
  onAddRef: (chapterId: string, kind: 'plant' | 'payoff', beatNo: string, excerpt: string) => void;
  onRemoveRef: (chapterId: string, kind: 'plant' | 'payoff', beatNo: number) => void;
}) {
  const t = useT();
  const { f } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(f.name);
  const [truthMd, setTruthMd] = useState(f.truth_md);
  const [payoffChapterId, setPayoffChapterId] = useState(f.payoff_chapter_id ?? '');
  const meta = STATUS_KEY[f.computed_status] ?? STATUS_KEY.planned;

  function commit() {
    setEditing(false);
    props.onSaveMeta({ name: name.trim() || f.name, truthMd, payoffChapterId: payoffChapterId || null });
  }
  function cancel() {
    setEditing(false);
    setName(f.name); setTruthMd(f.truth_md); setPayoffChapterId(f.payoff_chapter_id ?? '');
  }

  return (
    <>
      <tr className="border-b" style={{ borderColor: 'var(--line)' }}>
        <td className="p-3 align-top">
          {editing ? (
            <div className="grid gap-1.5 min-w-[220px]">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('foreshadow.namePlaceholder')} />
              <textarea className="input" rows={2} value={truthMd} onChange={(e) => setTruthMd(e.target.value)}
                placeholder={t('foreshadow.truthPlaceholder')} />
            </div>
          ) : (
            <button className="font-semibold text-left cursor-text" onClick={() => setEditing(true)} title={t('common.clickToEditTooltip')}>{f.name}</button>
          )}
        </td>
        <td className="p-3 align-top">
          <span className="tag-chip" style={{ background: 'transparent', border: `1px solid ${meta.color}`, color: meta.color }}>
            {t(meta.labelKey)}
          </span>
        </td>
        <td className="p-3 align-top hint meta-num">{f.plants}</td>
        <td className="p-3 align-top">
          {editing ? (
            <select className="input" value={payoffChapterId} onChange={(e) => setPayoffChapterId(e.target.value)}>
              <option value="">{t('common.unspecified')}</option>
              {props.chapters.map((c) => (<option key={c.id} value={c.id}>{t('foreshadow.chapterLabel', { n: c.display_no, title: c.title })}</option>))}
            </select>
          ) : (
            <span className="hint">{props.chapterLabel(f.payoff_chapter_id)}</span>
          )}
        </td>
        <td className="p-3 align-top">
          <div className="flex gap-1.5 justify-end">
            {editing ? (
              <>
                <button className="icon-btn" title={t('foreshadow.saveTooltip')} onClick={commit}>✓</button>
                <button className="icon-btn" title={t('common.cancel')} onClick={cancel}>×</button>
              </>
            ) : (
              <>
                <button className="icon-btn" title={t('foreshadow.manageTooltip')} onClick={props.onToggle}>{props.expanded ? t('foreshadow.collapseButton') : t('foreshadow.expandButton')}</button>
                <button className="icon-btn" title={t('common.archiveTooltip')} onClick={props.onArchive}>🗄</button>
              </>
            )}
          </div>
        </td>
      </tr>
      {props.expanded && (
        <tr>
          <td colSpan={5} className="p-3 pt-0">
            <RefsPanel refs={props.refs} chapters={props.chapters} chapterLabel={props.chapterLabel}
              onAddRef={props.onAddRef} onRemoveRef={props.onRemoveRef} />
          </td>
        </tr>
      )}
    </>
  );
}

function RefsPanel(props: {
  refs: Ref[]; chapters: Chapter[]; chapterLabel: (id: string | null) => string;
  onAddRef: (chapterId: string, kind: 'plant' | 'payoff', beatNo: string, excerpt: string) => void;
  onRemoveRef: (chapterId: string, kind: 'plant' | 'payoff', beatNo: number) => void;
}) {
  const t = useT();
  const [chapterId, setChapterId] = useState('');
  const [kind, setKind] = useState<'plant' | 'payoff'>('plant');
  const [beatNo, setBeatNo] = useState('');
  const [excerpt, setExcerpt] = useState('');

  return (
    <div className="panel-wash p-3 grid gap-2">
      {props.refs.length === 0 && <p className="hint">{t('foreshadow.noRefsHint')}</p>}
      {props.refs.map((r) => (
        <div key={`${r.chapter_id}-${r.kind}-${r.beat_no}`} className="fact-row">
          <span className="tag-chip">{r.kind === 'plant' ? t('foreshadow.kindPlantChip') : t('foreshadow.kindPayoffChip')}</span>
          <span className="flex-1 min-w-0">
            {props.chapterLabel(r.chapter_id)}{r.beat_no ? t('foreshadow.refBeatSuffix', { n: r.beat_no }) : ''}{r.excerpt ? t('foreshadow.refExcerptSuffix', { excerpt: r.excerpt }) : ''}
          </span>
          <button className="icon-btn" title={t('foreshadow.removeRefTooltip')} onClick={() => props.onRemoveRef(r.chapter_id, r.kind, r.beat_no)}>🗄</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5 items-center">
        <select className="input w-auto" value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
          <option value="">{t('foreshadow.selectChapterPlaceholder')}</option>
          {props.chapters.map((c) => (<option key={c.id} value={c.id}>{t('foreshadow.chapterLabel', { n: c.display_no, title: c.title })}</option>))}
        </select>
        <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value as 'plant' | 'payoff')}>
          <option value="plant">{t('foreshadow.kindPlantChip')}</option>
          <option value="payoff">{t('foreshadow.kindPayoffChip')}</option>
        </select>
        <input className="input w-20" placeholder={t('foreshadow.beatNumberPlaceholder')} value={beatNo} onChange={(e) => setBeatNo(e.target.value)} />
        <input className="input flex-1 min-w-[140px]" placeholder={t('foreshadow.excerptPlaceholder')} value={excerpt} onChange={(e) => setExcerpt(e.target.value)} />
        <button className="btn-primary"
          onClick={() => { if (chapterId) { props.onAddRef(chapterId, kind, beatNo, excerpt); setChapterId(''); setBeatNo(''); setExcerpt(''); } }}>
          {t('foreshadow.addRefButton')}
        </button>
      </div>
    </div>
  );
}

function NewForeshadowForm(props: {
  chapters: Chapter[]; onAdd: (name: string, truthMd: string, payoffChapterId: string) => void; onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [truthMd, setTruthMd] = useState('');
  const [payoffChapterId, setPayoffChapterId] = useState('');
  return (
    <div className="panel p-3 grid gap-2">
      <input className="input" placeholder={t('foreshadow.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <textarea className="input" rows={2} placeholder={t('foreshadow.truthPlaceholder')} value={truthMd} onChange={(e) => setTruthMd(e.target.value)} />
      <select className="input" value={payoffChapterId} onChange={(e) => setPayoffChapterId(e.target.value)}>
        <option value="">{t('foreshadow.payoffUnspecifiedOption')}</option>
        {props.chapters.map((c) => (<option key={c.id} value={c.id}>{t('foreshadow.chapterLabel', { n: c.display_no, title: c.title })}</option>))}
      </select>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={() => props.onAdd(name, truthMd, payoffChapterId)}>{t('foreshadow.createButton')}</button>
        <button className="icon-btn" onClick={props.onCancel}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}
