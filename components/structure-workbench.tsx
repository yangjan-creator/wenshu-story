'use client';
import { useCallback, useEffect, useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';

// 章節結構工作台（Plan 03）：左=章樹（顯示號動態/插章/拖排/改名/封存）、右=章面板（大綱+拍+狀態）。
// 樂觀鎖：每次 PATCH 帶 baseVersion；409 → 提示重載（你或 Claude 誰先改誰贏，後到合併）。

type Beat = { no: number; summary: string; scene?: string; tags?: string[] };
type Chapter = {
  id: string; volume_id: string | null; title: string; outline_md: string;
  beats: Beat[]; body_md: string; status: string; version: number; display_no: number; body_chars?: number;
};
type Volume = { id: string; title: string; kind: string };

const STATUS_META: Record<string, { label: string; color: string }> = {
  outline: { label: '大綱', color: 'var(--muted)' },
  draft: { label: '草稿', color: 'var(--c-location)' },
  revising: { label: '修訂', color: 'var(--bronze)' },
  final: { label: '定稿', color: 'var(--verd)' },
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  if (r.status === 409) throw new Error('CONFLICT');
  if (r.status === 423) throw new Error('FINAL_LOCKED');
  if (!r.ok && r.status !== 204) throw new Error(String(r.status));
  return r.status === 204 ? null : r.json();
}

export default function StructureWorkbench({ projectId }: { projectId: string }) {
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
    say('已復原為草稿');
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
      if (e.message === 'CONFLICT') { say('⚠ 這章剛被別的入口改過，已載入最新版'); await selectChapter(sel.id); }
      else if (e.message === 'FINAL_LOCKED') say('🔒 定稿章已鎖：先把狀態改回「修訂」再編輯');
      else say('儲存失敗');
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
    say('已插章：後面章的顯示號自動 +1，所有引用不動');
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
                  <span className="flex-1 min-w-0 truncate">{c.title || <span className="hint">（未命名）</span>}</span>
                  <button className="icon-btn shrink-0" title="復原為草稿" onClick={() => restoreChapter(c.id)}>復原</button>
                </div>
              ))}
              {archivedChapters.length === 0 && <p className="hint p-3">封存區是空的。</p>}
            </div>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(false)}>← 回章節</button>
          </>
        ) : (
          <>
            <div className="grid gap-1 max-h-[68vh] overflow-y-auto pr-1">
              {chapters.map((c) => {
                const st = STATUS_META[c.status] ?? STATUS_META.outline;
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
                    <span className="type-dot shrink-0" style={{ ['--tc' as any]: st.color }} title={st.label} />
                    {pendingByChapter[c.id] > 0 && (
                      <span className="tag-chip shrink-0" title={`有 ${pendingByChapter[c.id]} 張提案待審——點進寫作頁處理`}
                        style={{ color: 'var(--amber, #d9a24a)', borderColor: 'var(--amber, #d9a24a)', fontWeight: 700 }}>
                        ✍ {pendingByChapter[c.id]}
                      </span>
                    )}
                    <span className="flex-1 min-w-0 truncate">{c.title || <span className="hint">（未命名）</span>}</span>
                    {!!c.body_chars && <span className="hint meta-num shrink-0">{c.body_chars.toLocaleString('zh-TW')} 字</span>}
                    <button className="icon-btn shrink-0" title="在此章之後插一章"
                      onClick={(e) => { e.stopPropagation(); insertAfter(c.id); }}>＋插</button>
                    <button className="icon-btn shrink-0" title="封存（可復原）"
                      onClick={(e) => { e.stopPropagation(); archive(c.id); }}>🗄</button>
                  </div>
                );
              })}
              {chapters.length === 0 && <p className="hint p-3">還沒有章——按「＋ 新章」開始排骨架。</p>}
            </div>
            <button className="btn-primary" onClick={addChapter}>＋ 新章（加在最後）</button>
            <p className="hint text-xs">顯示章號＝排序位置自動算；插章/拖排後全書自動位移，伏筆與隱線引用永不跑位。</p>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(true)}>🗄 封存區</button>
          </>
        )}
      </div>

      {/* 右：章面板 */}
      {sel ? (
        <div className="panel p-6 grid gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="hint mb-1">
                第 {sel.display_no} 章 · v{sel.version}
                {!!sel.body_md?.length && ` · 本章 ${sel.body_md.length.toLocaleString('zh-TW')} 字`} ·{' '}
                <a href={`/chapters/${sel.id}`} style={{ color: 'var(--verd)', fontWeight: 700 }}>✒ 開寫作頁 →</a>
                {pendingByChapter[sel.id] > 0 && (
                  <a href={`/chapters/${sel.id}`} className="tag-chip ml-2"
                    style={{ color: 'var(--amber, #d9a24a)', borderColor: 'var(--amber, #d9a24a)', fontWeight: 700 }}>
                    ✍ 有 {pendingByChapter[sel.id]} 張提案待審 →
                  </a>
                )}
              </div>
              <input className="input w-full text-xl font-black" style={{ fontFamily: 'var(--font-serif)' }}
                value={sel.title} placeholder="章名"
                onChange={(e) => setSel({ ...sel, title: e.target.value })}
                onBlur={(e) => patchSel({ title: e.target.value })} />
            </div>
            <select className="input w-28 shrink-0" value={sel.status}
              onChange={(e) => patchSel({ status: e.target.value })}>
              {Object.entries(STATUS_META).map(([k, v]) => (<option key={k} value={k}>{v.label}</option>))}
            </select>
          </div>

          {insertProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                ✍ 插章提案：在本章{p.payload.afterChapterId === sel.id ? '之後' : '附近'}插入新章（接受才會建章）
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>〈{p.payload.title}〉</b>
              <p className="text-sm hint whitespace-pre-wrap">{p.payload.outline_md}</p>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.beats ?? []).map((b: any) => <li key={b.no}>{b.summary}</li>)}
              </ul>
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say('✓ 新章已插入'); await load(); }
                  catch (e: any) { say('插入失敗：' + e.message); }
                }}>接受（插入新章）</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say('已退回'); await load();
                }}>拒絕</button>
              </div>
            </div>
          ))}

          {restructureProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                ✍ 結構重整提案：{p.payload.reason}
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>〈{p.payload.title}〉</b>
              <p className="text-sm hint whitespace-pre-wrap">{p.payload.outline_md}</p>
              <p className="hint text-xs">舊拍 {sel.beats.length} 條 → 新拍 {(p.payload.beats ?? []).length} 條</p>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.beats ?? []).map((b: any) => <li key={b.no}>{b.summary}</li>)}
              </ul>
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say('✓ 結構已調整'); await load(); }
                  catch (e: any) { say('套用失敗：' + e.message); }
                }}>接受（套用新結構）</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say('已退回'); await load();
                }}>拒絕</button>
              </div>
            </div>
          ))}

          {cardCreateProposals.filter((p) => p.target_id === sel.id).map((p) => (
            <div key={p.id} className="panel p-4 grid gap-2" style={{ borderLeft: '3px solid var(--amber, #d9a24a)' }}>
              <div className="label" style={{ color: 'var(--amber, #d9a24a)' }}>
                ✍ 新人物卡提案：本章正文出現的新角色（接受才會建卡）
              </div>
              <b style={{ fontFamily: 'var(--font-serif)' }}>
                {p.payload.name}
                {p.payload.aliases?.length > 0 && <span className="hint"> · 別名：{p.payload.aliases.join('、')}</span>}
              </b>
              <ul className="text-sm grid gap-1 pl-4 list-disc">
                {(p.payload.facts ?? []).map((f: any, i: number) => <li key={i}>{f.text}</li>)}
              </ul>
              {(p.payload.facts ?? []).length === 0 && <p className="hint text-xs">（正文只帶出名字，暫無可佐證的事實）</p>}
              <div className="flex gap-2">
                <button className="btn-primary text-sm py-1.5" onClick={async () => {
                  try { await api(`/api/proposals/${p.id}/accept`, { method: 'POST' }); say('✓ 人物卡已建立'); await load(); }
                  catch (e: any) { say('建卡失敗：' + e.message); }
                }}>接受（建立人物卡）</button>
                <button className="icon-btn text-sm" onClick={async () => {
                  await api(`/api/proposals/${p.id}/reject`, { method: 'POST' }); say('已退回'); await load();
                }}>拒絕</button>
              </div>
            </div>
          ))}

          <label className="grid gap-1.5">
            <span className="label">本章大綱</span>
            <textarea className="input w-full" rows={4} value={sel.outline_md}
              placeholder="這一章要發生什麼（AI 排綱之後也會寫進這裡）"
              onChange={(e) => setSel({ ...sel, outline_md: e.target.value })}
              onBlur={(e) => patchSel({ outlineMd: e.target.value })} />
          </label>

          <div className="grid gap-1">
            <div className="flex items-center justify-between">
              <span className="label">拍（beats · 每拍一場戲 ≈2,000 字）</span>
              <button className="icon-btn text-sm" title="以本章大綱為準，AI 重出整套拍（出提案，接受才換）"
                onClick={async () => {
                  say('⟳ AI 依大綱重生拍中…');
                  try {
                    const j = await api(`/api/chapters/${sel.id}/regen-beats`, { method: 'POST' });
                    say(j.data.proposals?.length ? '✓ 重生拍提案已出——下方審核卡收/退' : 'AI 認為現有拍已符合大綱，未出提案');
                    await load();
                    await selectChapter(sel.id);
                  } catch (e: any) { say('重生失敗：' + e.message); }
                }}>⟳ 重生各拍（依大綱）</button>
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
                title="拖曳可調整拍的順序">
                <span className="hint meta-num w-10 shrink-0 pt-0.5" style={{ cursor: 'grab' }}>⠿ {sel.display_no}-{b.no}</span>
                <input className="input w-full flex-1" value={b.summary}
                  onChange={(e) => setSel({ ...sel, beats: sel.beats.map((x, j) => j === i ? { ...x, summary: e.target.value } : x) })}
                  onBlur={(e) => setBeat(i, { summary: e.target.value })} />
                <button className="icon-btn shrink-0" title="刪拍" onClick={() => removeBeat(i)}>✕</button>
              </div>
            ))}
            <NewBeatInput onAdd={addBeat} />
          </div>
        </div>
      ) : (
        <div className="panel-wash p-12 text-center hint">
          左邊選一章，或建新章。<br />之後 AI 排綱、逐拍生成正文都在這骨架上長肉。
        </div>
      )}
    </div>
  );
}

function NewBeatInput({ onAdd }: { onAdd: (t: string) => void }) {
  const [v, setV] = useState('');
  function submit() {
    if (!v.trim()) return;
    onAdd(v);
    setV('');
  }
  return (
    <div className="fact-row">
      <span className="hint pt-2">＋</span>
      <input className="input w-full" placeholder="新增一拍（一句劇情，Enter 送出）" value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !isCompositionEnter(e)) submit(); }} />
      <button className="btn-primary shrink-0" aria-label="新增一拍" onClick={submit}>＋</button>
    </div>
  );
}
