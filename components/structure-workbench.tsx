'use client';
import { useCallback, useEffect, useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';
import { useLang, useT } from '@/lib/i18n';
import { formatCharCount } from '@/lib/i18n/format';
import type { DictKey } from '@/lib/i18n';

// 章節結構工作台（Plan 03）：左=章樹（顯示號動態/插章/拖排/改名/封存）、右=章面板（大綱+拍+狀態）。
// 樂觀鎖：每次 PATCH 帶 baseVersion；409 → 提示重載（你或 Claude 誰先改誰贏，後到合併）。

type Beat = { no: number; summary: string; scene?: string; tags?: string[] };
type Chapter = {
  id: string; volume_id: string | null; title: string; outline_md: string;
  beats: Beat[]; body_md: string; status: string; version: number; display_no: number; body_chars?: number;
};
type Volume = { id: string; title: string; kind: string };

const STATUS_KEY: Record<string, { labelKey: DictKey; color: string }> = {
  outline: { labelKey: 'structure.statusOutline', color: 'var(--muted)' },
  draft: { labelKey: 'structure.statusDraft', color: 'var(--c-location)' },
  revising: { labelKey: 'structure.statusRevising', color: 'var(--bronze)' },
  final: { labelKey: 'structure.statusFinal', color: 'var(--verd)' },
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  if (r.status === 409) throw new Error('CONFLICT');
  if (r.status === 423) throw new Error('FINAL_LOCKED');
  if (!r.ok && r.status !== 204) throw new Error(String(r.status));
  return r.status === 204 ? null : r.json();
}

export default function StructureWorkbench({ projectId }: { projectId: string }) {
  const t = useT();
  const lang = useLang();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [sel, setSel] = useState<Chapter | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // 2026-07-13 老爹「大綱（拍）不能拖曳調整順序」：拍列表加拖排，放開重編號＋存檔
  const [dragBeat, setDragBeat] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [archiveMode, setArchiveMode] = useState(false);
  const [archivedChapters, setArchivedChapters] = useState<Chapter[]>([]);
  // 2026-07-13 老爹「要編修的章前面該有符號/顏色」：撈全書 pending 文字提案 → 章列表掛琥珀徽章
  const [pendingByChapter, setPendingByChapter] = useState<Record<string, number>>({});
  // 2026-07-13 老爹截圖抓漏：chapter-insert 提案原本全站無處可審（只在 dock 當場看得到）——章節頁補審核卡
  const [insertProposals, setInsertProposals] = useState<any[]>([]);
  // chapter-restructure（跨章結構重整）：同一批可能一次出多章提案，一樣要在章節頁能審，不能只在 dock 當場看
  const [restructureProposals, setRestructureProposals] = useState<any[]>([]);
  // card-create（入文自動萃取新角色 2026-07-14）：接受正文提案後系統背景自動出，掛在來源章底下審
  const [cardCreateProposals, setCardCreateProposals] = useState<any[]>([]);

  const load = useCallback(async () => {
    const [c, v, pp] = await Promise.all([
      api(`/api/projects/${projectId}/chapters`),
      api(`/api/projects/${projectId}/volumes`),
      api(`/api/projects/${projectId}/proposals?status=pending`).catch(() => ({ data: [] })),
    ]);
    setChapters(c.data);
    setVolumes(v.data);
    const badgeKinds = ['text-append', 'text-revision', 'chapter-insert', 'chapter-restructure', 'card-create'];
    const byCh: Record<string, number> = {};
    for (const p of pp.data ?? []) {
      if (!badgeKinds.includes(p.kind)) continue;
      byCh[p.target_id] = (byCh[p.target_id] ?? 0) + 1;
    }
    setPendingByChapter(byCh);
    setInsertProposals((pp.data ?? []).filter((p: any) => p.kind === 'chapter-insert'));
    setRestructureProposals((pp.data ?? []).filter((p: any) => p.kind === 'chapter-restructure'));
    setCardCreateProposals((pp.data ?? []).filter((p: any) => p.kind === 'card-create'));
    return c.data as Chapter[];
  }, [projectId]);

  const loadArchived = useCallback(async () => {
    const j = await api(`/api/projects/${projectId}/chapters?status=archived`);
    setArchivedChapters(j.data);
  }, [projectId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (archiveMode) loadArchived(); }, [archiveMode, loadArchived]);

  function say(msg: string) { setToast(msg); setTimeout(() => setToast(''), 2500); }

  async function restoreChapter(id: string) {
    await api(`/api/chapters/${id}/unarchive`, { method: 'POST' });
    say(t('common.restoredToDraftToast'));
    await Promise.all([loadArchived(), load()]);
  }

  async function selectChapter(id: string) {
    const j = await api(`/api/chapters/${id}`);
    const list = chapters.find((c) => c.id === id);
    setSel({ ...j.data, display_no: list?.display_no ?? 0 });
  }

  /** 樂觀鎖 PATCH：409 → 取回最新並提示。 */
  async function patchSel(patch: any) {
    if (!sel) return;
    try {
      const j = await api(`/api/chapters/${sel.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ baseVersion: sel.version, ...patch }),
      });
      setSel({ ...j.data, display_no: sel.display_no });
      await load();
    } catch (e: any) {
      if (e.message === 'CONFLICT') { say(t('structure.conflictToast')); await selectChapter(sel.id); }
      else if (e.message === 'FINAL_LOCKED') say(t('structure.finalLockedToast'));
      else say(t('structure.saveFailedToast'));
    }
  }

  async function addChapter() {
    const j = await api(`/api/projects/${projectId}/chapters`, { method: 'POST', body: JSON.stringify({ title: '' }) });
    await load();
    await selectChapter(j.data.id);
  }
  async function insertAfter(id: string) {
    const j = await api(`/api/chapters/${id}/insert-after`, { method: 'POST', body: JSON.stringify({}) });
    await load();
    await selectChapter(j.data.id);
    say(t('structure.insertedToast'));
  }
  async function archive(id: string) {
    await api(`/api/chapters/${id}`, { method: 'DELETE' });
    if (sel?.id === id) setSel(null);
    await load();
  }
  async function dropOn(targetId: string) {
    if (!dragId || dragId === targetId) return setDragId(null);
    await api(`/api/chapters/${dragId}/reorder`, { method: 'POST', body: JSON.stringify({ afterChapterId: targetId }) });
    setDragId(null);
    await load();
  }

  /* 拍編輯 */
  function setBeat(i: number, patch: Partial<Beat>) {
    if (!sel) return;
    const beats = sel.beats.map((b, j) => (j === i ? { ...b, ...patch } : b));
    patchSel({ beats });
  }
  function addBeat(summary: string) {
    if (!sel || !summary.trim()) return;
    patchSel({ beats: [...sel.beats, { no: sel.beats.length + 1, summary: summary.trim() }] });
  }
  function removeBeat(i: number) {
    if (!sel) return;
    patchSel({ beats: sel.beats.filter((_, j) => j !== i).map((b, j) => ({ ...b, no: j + 1 })) });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[380px_1fr] items-start">
      {/* 左：章樹 */}
      <div className="grid gap-2">
        {toast && <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>{toast}</div>}
        {archiveMode ? (
          <>
            <div className="grid gap-1 max-h-[68vh] overflow-y-auto pr-1">
              {archivedChapters.map((c) => (
                <div key={c.id} className="panel card-item p-2.5 flex items-center gap-2 opacity-60">
                  <span className="flex-1 min-w-0 truncate">{c.title || <span className="hint">{t('structure.unnamedChapter')}</span>}</span>
                  <button className="icon-btn shrink-0" title={t('common.restoreToDraftTooltip')} onClick={() => restoreChapter(c.id)}>{t('common.restoreButton')}</button>
                </div>
              ))}
              {archivedChapters.length === 0 && <p className="hint p-3">{t('common.archiveEmpty')}</p>}
            </div>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(false)}>{t('structure.backToChapters')}</button>
          </>
        ) : (
          <>
            <div className="grid gap-1 max-h-[68vh] overflow-y-auto pr-1">
              {chapters.map((c) => {
                const st = STATUS_KEY[c.status] ?? STATUS_KEY.outline;
                return (
                  <div key={c.id}
                    className={`panel card-item p-2.5 flex items-center gap-2 cursor-pointer ${dragId === c.id ? 'opacity-40' : ''}`}
                    style={sel?.id === c.id ? { boxShadow: '0 0 0 2px var(--verd)' } : undefined}
                    draggable
                    onDragStart={() => setDragId(c.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => dropOn(c.id)}
                    onClick={() => selectChapter(c.id)}>
                    <span className="meta-num hint w-9 shrink-0 text-right">{c.display_no}</span>
                    <span className="type-dot shrink-0" style={{ ['--tc' as any]: st.color }} title={t(st.labelKey)} />
                    {pendingByChapter[c.id] > 0 && (
                      <span className="tag-chip shrink-0" title={t('structure.pendingTooltip', { n: pendingByChapter[c.id] })}
                        style={{ color: 'var(--amber, #d9a24a)', borderColor: 'var(--amber, #d9a24a)', fontWeight: 700 }}>
                        ✍ {pendingByChapter[c.id]}
                      </span>
                    )}
                    <span className="flex-1 min-w-0 truncate">{c.title || <span className="hint">{t('structure.unnamedChapter')}</span>}</span>
                    {!!c.body_chars && <span className="hint meta-num shrink-0">{formatCharCount(c.body_chars, lang)}</span>}
                    <button className="icon-btn shrink-0" title={t('structure.insertAfterTooltip')}
                      onClick={(e) => { e.stopPropagation(); insertAfter(c.id); }}>{t('structure.insertAfterButton')}</button>
                    <button className="icon-btn shrink-0" title={t('common.archiveTooltip')}
                      onClick={(e) => { e.stopPropagation(); archive(c.id); }}>🗄</button>
                  </div>
                );
              })}
              {chapters.length === 0 && <p className="hint p-3">{t('structure.emptyChaptersHint')}</p>}
            </div>
            <button className="btn-primary" onClick={addChapter}>{t('structure.newChapterButton')}</button>
            <p className="hint text-xs">{t('structure.chapterNumberingHint')}</p>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(true)}>{t('common.archiveSectionButton')}</button>
          </>
        )}
      </div>

      {/* 右：章面板 */}
      {sel ? (
        <div className="panel p-6 grid gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="hint mb-1">
                {t('chapterPage.chapterHeading', { n: sel.display_no })} · v{sel.version}
                {!!sel.body_md?.length && ` · ${t('writer.chapterCharsPrefix')}${formatCharCount(sel.body_md.length, lang)}`} ·{' '}
                <a href={`/chapters/${sel.id}`} style={{ color: 'var(--verd)', fontWeight: 700 }}>{t('structure.openWriterLink')}</a>
                {pendingByChapter[sel.id] > 0 && (
                  <a href={`/chapters/${sel.id}`} className="tag-chip ml-2"
                    style={{ color: 'var(--amber, #d9a24a)', borderColor: 'var(--amber, #d9a24a)', fontWeight: 700 }}>
                    {t('structure.pendingReviewLink', { n: pendingByChapter[sel.id] })}
                  </a>
                )}
              </div>
              <input className="input w-full text-xl font-black" style={{ fontFamily: 'var(--font-serif)' }}
                value={sel.title} placeholder={t('structure.chapterTitlePlaceholder')}
                onChange={(e) => setSel({ ...sel, title: e.target.value })}
                onBlur={(e) => patchSel({ title: e.target.value })} />
            </div>
            <select className="input w-28 shrink-0" value={sel.status}
              onChange={(e) => patchSel({ status: e.target.value })}>
              {Object.entries(STATUS_KEY).map(([k, v]) => (<option key={k} value={k}>{t(v.labelKey)}</option>))}
            </select>
          </div>

          {insertProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                {t('structure.insertProposalHeader', { where: p.payload.afterChapterId === sel.id ? t('structure.insertProposalWhereAfter') : t('structure.insertProposalWhereNear') })}
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>〈{p.payload.title}〉</b>
              <p className="text-sm hint whitespace-pre-wrap">{p.payload.outline_md}</p>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.beats ?? []).map((b: any) => <li key={b.no}>{b.summary}</li>)}
              </ul>
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say(t('structure.insertedProposalToast')); await load(); }
                  catch (e: any) { say(t('structure.insertFailedPrefix') + e.message); }
                }}>{t('structure.acceptInsertButton')}</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say(t('structure.rejectedToast')); await load();
                }}>{t('common.reject')}</button>
              </div>
            </div>
          ))}

          {restructureProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                {t('structure.restructureProposalHeader', { reason: p.payload.reason })}
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>〈{p.payload.title}〉</b>
              <p className="text-sm hint whitespace-pre-wrap">{p.payload.outline_md}</p>
              <p className="hint text-xs">{t('structure.oldBeatsToNewBeats', { oldN: sel.beats.length, newN: (p.payload.beats ?? []).length })}</p>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.beats ?? []).map((b: any) => <li key={b.no}>{b.summary}</li>)}
              </ul>
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say(t('structure.restructuredToast')); await load(); }
                  catch (e: any) { say(t('structure.applyFailedPrefix') + e.message); }
                }}>{t('structure.acceptRestructureButton')}</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say(t('structure.rejectedToast')); await load();
                }}>{t('common.reject')}</button>
              </div>
            </div>
          ))}

          {cardCreateProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                {t('structure.cardCreateProposalHeader')}
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>
                {p.payload.name}
                {p.payload.aliases?.length > 0 && <span className="hint">{t('common.aliasesPrefix')}{p.payload.aliases.join('、')}</span>}
              </b>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.facts ?? []).map((f: any, i: number) => <li key={i}>{f.text}</li>)}
              </ul>
              {(p.payload.facts ?? []).length === 0 && <p className="hint text-xs">{t('structure.noFactsHint')}</p>}
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say(t('structure.cardCreatedToast')); await load(); }
                  catch (e: any) { say(t('structure.createFailedPrefix') + e.message); }
                }}>{t('structure.acceptCardButton')}</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say(t('structure.rejectedToast')); await load();
                }}>{t('common.reject')}</button>
              </div>
            </div>
          ))}

          <label className="grid gap-1.5">
            <span className="label">{t('structure.outlineLabel')}</span>
            <textarea className="input w-full" rows={4} value={sel.outline_md}
              placeholder={t('structure.outlinePlaceholder')}
              onChange={(e) => setSel({ ...sel, outline_md: e.target.value })}
              onBlur={(e) => patchSel({ outlineMd: e.target.value })} />
          </label>

          <div className="grid gap-1">
            <div className="flex items-center justify-between">
              <span className="label">{t('structure.beatsLabel')}</span>
              <button className="icon-btn text-sm" title={t('structure.regenBeatsTooltip')}
                onClick={async () => {
                  say(t('structure.regenBeatsProgressToast'));
                  try {
                    const j = await api(`/api/chapters/${sel.id}/regen-beats`, { method: 'POST' });
                    say(j.data.proposals?.length ? t('structure.regenBeatsDoneToast') : t('structure.regenBeatsNoneToast'));
                    await load();
                    await selectChapter(sel.id);
                  } catch (e: any) { say(t('structure.regenBeatsFailedPrefix') + e.message); }
                }}>{t('structure.regenBeatsButton')}</button>
            </div>
            {sel.beats.map((b, i) => (
              <div key={i} className={`fact-row ${dragBeat === i ? 'opacity-40' : ''}`} draggable
                onDragStart={() => setDragBeat(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragBeat === null || dragBeat === i) { setDragBeat(null); return; }
                  const arr = [...sel.beats];
                  const [moved] = arr.splice(dragBeat, 1);
                  arr.splice(i, 0, moved);
                  const renum = arr.map((x, j) => ({ ...x, no: j + 1 }));
                  setDragBeat(null);
                  patchSel({ beats: renum }); // 存檔＝拍表變動，大綱確認會自動退回（要重新確認）
                }}
                onDragEnd={() => setDragBeat(null)}
                title={t('structure.dragBeatTooltip')}>
                <span className="hint meta-num w-10 shrink-0 pt-0.5" style={{ cursor: 'grab' }}>⠿ {sel.display_no}-{b.no}</span>
                <input className="input w-full flex-1" value={b.summary}
                  onChange={(e) => setSel({ ...sel, beats: sel.beats.map((x, j) => j === i ? { ...x, summary: e.target.value } : x) })}
                  onBlur={(e) => setBeat(i, { summary: e.target.value })} />
                <button className="icon-btn shrink-0" title={t('structure.deleteBeatTooltip')} onClick={() => removeBeat(i)}>✕</button>
              </div>
            ))}
            <NewBeatInput onAdd={addBeat} />
          </div>
        </div>
      ) : (
        <div className="panel-wash p-12 text-center hint">
          {t('structure.emptyStateHint1')}<br />{t('structure.emptyStateHint2')}
        </div>
      )}
    </div>
  );
}

function NewBeatInput({ onAdd }: { onAdd: (t: string) => void }) {
  const t = useT();
  const [v, setV] = useState('');
  function submit() {
    if (!v.trim()) return;
    onAdd(v);
    setV('');
  }
  return (
    <div className="fact-row">
      <span className="hint pt-2">＋</span>
      <input className="input w-full" placeholder={t('structure.newBeatPlaceholder')} value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !isCompositionEnter(e)) submit(); }} />
      <button className="btn-primary shrink-0" aria-label={t('structure.newBeatAriaLabel')} onClick={submit}>＋</button>
    </div>
  );
}
