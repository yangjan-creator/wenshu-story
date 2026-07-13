'use client';
import { useCallback, useEffect, useState } from 'react';

// 伏筆帳本（Plan 07A）：埋→收全生命週期一覽。computed_status 由後端 SQL 現算（真相來源）。
// 展開一列＝埋點/回收點管理（加/刪 ref）；就地編輯名稱/真相/回收章。

type Chapter = { id: string; display_no: number; title: string };
type Foreshadow = {
  id: string; name: string; truth_md: string; payoff_chapter_id: string | null;
  plants: number; computed_status: 'planned' | 'planted' | 'paid' | 'orphan';
};
type Ref = { foreshadow_id: string; chapter_id: string; beat_no: number; kind: 'plant' | 'payoff'; excerpt: string };

const STATUS_META: Record<string, { label: string; color: string }> = {
  planned: { label: '未埋', color: 'var(--muted)' },
  planted: { label: '已埋', color: 'var(--bronze)' },
  paid: { label: '已收', color: 'var(--verd)' },
  orphan: { label: '孤兒', color: 'var(--danger)' },
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  if (!r.ok && r.status !== 204) throw new Error(`${r.status}`);
  return r.status === 204 ? null : r.json();
}

export default function ForeshadowLedger({ projectId }: { projectId: string }) {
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
      if (!id) return '（未指定）';
      const c = chapters.find((x) => x.id === id);
      return c ? `第 ${c.display_no} 章〈${c.title}〉` : '（章已刪）';
    },
    [chapters],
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
              <th className="p-3 label">伏筆</th>
              <th className="p-3 label">狀態</th>
              <th className="p-3 label">埋點</th>
              <th className="p-3 label">回收章</th>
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
              <tr><td colSpan={5} className="hint p-4">還沒有伏筆——按下面「＋ 新伏筆」開第一條。</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {creating ? (
        <NewForeshadowForm chapters={chapters} onAdd={createForeshadow} onCancel={() => setCreating(false)} />
      ) : (
        <button className="btn-primary" onClick={() => setCreating(true)}>＋ 新伏筆</button>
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
  const { f } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(f.name);
  const [truthMd, setTruthMd] = useState(f.truth_md);
  const [payoffChapterId, setPayoffChapterId] = useState(f.payoff_chapter_id ?? '');
  const meta = STATUS_META[f.computed_status] ?? STATUS_META.planned;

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
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="伏筆名" />
              <textarea className="input" rows={2} value={truthMd} onChange={(e) => setTruthMd(e.target.value)}
                placeholder="真相（AI 回收用，讀者不可見）" />
            </div>
          ) : (
            <button className="font-semibold text-left cursor-text" onClick={() => setEditing(true)} title="點擊編輯">{f.name}</button>
          )}
        </td>
        <td className="p-3 align-top">
          <span className="tag-chip" style={{ background: 'transparent', border: `1px solid ${meta.color}`, color: meta.color }}>
            {meta.label}
          </span>
        </td>
        <td className="p-3 align-top hint meta-num">{f.plants}</td>
        <td className="p-3 align-top">
          {editing ? (
            <select className="input" value={payoffChapterId} onChange={(e) => setPayoffChapterId(e.target.value)}>
              <option value="">（未指定）</option>
              {props.chapters.map((c) => (<option key={c.id} value={c.id}>第 {c.display_no} 章〈{c.title}〉</option>))}
            </select>
          ) : (
            <span className="hint">{props.chapterLabel(f.payoff_chapter_id)}</span>
          )}
        </td>
        <td className="p-3 align-top">
          <div className="flex gap-1.5 justify-end">
            {editing ? (
              <>
                <button className="icon-btn" title="存" onClick={commit}>✓</button>
                <button className="icon-btn" title="取消" onClick={cancel}>×</button>
              </>
            ) : (
              <>
                <button className="icon-btn" title="埋點/回收管理" onClick={props.onToggle}>{props.expanded ? '收合' : '埋點'}</button>
                <button className="icon-btn" title="封存（可復原）" onClick={props.onArchive}>🗄</button>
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
  const [chapterId, setChapterId] = useState('');
  const [kind, setKind] = useState<'plant' | 'payoff'>('plant');
  const [beatNo, setBeatNo] = useState('');
  const [excerpt, setExcerpt] = useState('');

  return (
    <div className="panel-wash p-3 grid gap-2">
      {props.refs.length === 0 && <p className="hint">還沒有埋點或回收點</p>}
      {props.refs.map((r) => (
        <div key={`${r.chapter_id}-${r.kind}-${r.beat_no}`} className="fact-row">
          <span className="tag-chip">{r.kind === 'plant' ? '埋' : '收'}</span>
          <span className="flex-1 min-w-0">
            {props.chapterLabel(r.chapter_id)}{r.beat_no ? `・第 ${r.beat_no} 拍` : ''}{r.excerpt ? `：${r.excerpt}` : ''}
          </span>
          <button className="icon-btn" title="移除" onClick={() => props.onRemoveRef(r.chapter_id, r.kind, r.beat_no)}>🗄</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5 items-center">
        <select className="input w-auto" value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
          <option value="">選章…</option>
          {props.chapters.map((c) => (<option key={c.id} value={c.id}>第 {c.display_no} 章〈{c.title}〉</option>))}
        </select>
        <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value as 'plant' | 'payoff')}>
          <option value="plant">埋</option>
          <option value="payoff">收</option>
        </select>
        <input className="input w-20" placeholder="拍#" value={beatNo} onChange={(e) => setBeatNo(e.target.value)} />
        <input className="input flex-1 min-w-[140px]" placeholder="摘錄（選填）" value={excerpt} onChange={(e) => setExcerpt(e.target.value)} />
        <button className="btn-primary"
          onClick={() => { if (chapterId) { props.onAddRef(chapterId, kind, beatNo, excerpt); setChapterId(''); setBeatNo(''); setExcerpt(''); } }}>
          ＋ 加點
        </button>
      </div>
    </div>
  );
}

function NewForeshadowForm(props: {
  chapters: Chapter[]; onAdd: (name: string, truthMd: string, payoffChapterId: string) => void; onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [truthMd, setTruthMd] = useState('');
  const [payoffChapterId, setPayoffChapterId] = useState('');
  return (
    <div className="panel p-3 grid gap-2">
      <input className="input" placeholder="伏筆名" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <textarea className="input" rows={2} placeholder="真相（AI 回收用，讀者不可見）" value={truthMd} onChange={(e) => setTruthMd(e.target.value)} />
      <select className="input" value={payoffChapterId} onChange={(e) => setPayoffChapterId(e.target.value)}>
        <option value="">回收章（未指定）</option>
        {props.chapters.map((c) => (<option key={c.id} value={c.id}>第 {c.display_no} 章〈{c.title}〉</option>))}
      </select>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={() => props.onAdd(name, truthMd, payoffChapterId)}>建立</button>
        <button className="icon-btn" onClick={props.onCancel}>取消</button>
      </div>
    </div>
  );
}
