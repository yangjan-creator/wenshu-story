'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CARD_TYPE_META, CARD_TYPE_ORDER } from '@/lib/card-colors';
import { isCompositionEnter } from '@/lib/ime';
import { sortCards, type SortMode } from '@/lib/card-sort';

// 卡庫工作台（Plan 02）：左=過濾+卡列表、右=卡詳情（就地編輯/事實條拖排/封存/tag/別名/升正典）。
// §18.4：就地編輯 Enter 存 Esc 退；拖曳=HTML5 drag＋↑↓鍵盤備援（手機用按鈕）。

type Fact = { id: string; text: string; tags: string[]; status: string; evidence?: any };
type Card = {
  id: string; type: string; title: string; aliases: string[]; tags: string[];
  status: string; version: number; fact_count?: number; facts?: Fact[]; fields?: any;
};
type CalibrateFinding = { factId: string; verdict: 'ok' | 'violation' | 'stale' | 'unanchored'; reason?: string };
type CalibrateReport = { report: CalibrateFinding[]; checkedAt: string; factUpdateProposalIds: string[] };
type FactUpdateProposal = { id: string; payload: { cardId: string; factId: string | null; newText: string; evidence?: { quote?: string } } };

const CALIBRATE_VERDICT_LABEL: Record<CalibrateFinding['verdict'], string> = {
  ok: '✓ 相符', violation: '✗ 矛盾', stale: '△ 過時', unanchored: '？找不到佐證',
};
const CALIBRATE_VERDICT_COLOR: Record<CalibrateFinding['verdict'], string> = {
  ok: 'var(--verd-deep)', violation: 'var(--danger)', stale: 'var(--bronze)', unanchored: 'var(--muted)',
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  if (!r.ok && r.status !== 204) throw new Error(`${r.status}`);
  return r.status === 204 ? null : r.json();
}

/* ── 就地編輯輸入（Enter 存 / Esc 退）── */
function InlineEdit(props: {
  value: string; multiline?: boolean; className?: string; placeholder?: string;
  onSave: (v: string) => void; onCancel?: () => void; autoFocus?: boolean;
}) {
  const [v, setV] = useState(props.value);
  const ref = useRef<any>(null);
  useEffect(() => { if (props.autoFocus) ref.current?.focus(); }, [props.autoFocus]);
  const commit = () => { if (v.trim() && v !== props.value) props.onSave(v.trim()); else props.onCancel?.(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !isCompositionEnter(e) && !props.multiline) { e.preventDefault(); commit(); }
    if (e.key === 'Enter' && !isCompositionEnter(e) && props.multiline && (e.metaKey || e.ctrlKey)) commit();
    if (e.key === 'Escape') props.onCancel?.();
  };
  return props.multiline ? (
    <textarea ref={ref} className={`input w-full ${props.className ?? ''}`} rows={2} value={v}
      placeholder={props.placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} onBlur={commit} />
  ) : (
    <input ref={ref} className={`input w-full ${props.className ?? ''}`} value={v}
      placeholder={props.placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} onBlur={commit} />
  );
}

/* ── 單條事實 ── */
function FactRow(props: {
  fact: Fact; index: number; total: number;
  onEdit: (text: string) => void; onArchive: () => void; onMove: (dir: -1 | 1) => void;
  onDragStart: () => void; onDragOver: (e: React.DragEvent) => void; onDrop: () => void; dragging: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const f = props.fact;
  return (
    <div
      className={`fact-row ${props.dragging ? 'dragging' : ''}`}
      draggable={!editing}
      onDragStart={props.onDragStart}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
    >
      <span className="hint select-none cursor-grab pt-0.5" title="拖曳排序">⠿</span>
      <div className="flex-1 min-w-0">
        {editing ? (
          <InlineEdit value={f.text} multiline autoFocus onSave={(t) => { setEditing(false); props.onEdit(t); }} onCancel={() => setEditing(false)} />
        ) : (
          <p className="text-[15px] leading-relaxed cursor-text" onClick={() => setEditing(true)} title="點擊編輯">
            {f.text}
            {f.evidence?.drifting === true && (
              <span className="tag-chip ml-1.5" style={{ color: 'var(--danger)' }} title="正文佐證句已找不到，待校準">
                ⚠ 證據已漂移
              </span>
            )}
            {f.tags.map((t) => (<span key={t} className="tag-chip ml-1.5">{t}</span>))}
          </p>
        )}
      </div>
      <div className="flex gap-0.5 shrink-0">
        <button className="icon-btn" title="上移" disabled={props.index === 0} onClick={() => props.onMove(-1)}>↑</button>
        <button className="icon-btn" title="下移" disabled={props.index === props.total - 1} onClick={() => props.onMove(1)}>↓</button>
        <button className="icon-btn" title="封存（可復原）" onClick={props.onArchive}>🗄</button>
      </div>
    </div>
  );
}

/* ── 主工作台 ── */
export default function CardsWorkbench({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('stars');
  const [sel, setSel] = useState<Card | null>(null);
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState('character');
  const [dragId, setDragId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [archiveMode, setArchiveMode] = useState(false);
  const [archivedCards, setArchivedCards] = useState<Card[]>([]);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrateReport, setCalibrateReport] = useState<CalibrateReport | null>(null);
  const [cardProposals, setCardProposals] = useState<FactUpdateProposal[]>([]);

  function say(msg: string) { setToast(msg); setTimeout(() => setToast(''), 2500); }

  const loadList = useCallback(async () => {
    const p = new URLSearchParams();
    if (typeFilter) p.set('type', typeFilter);
    if (q) p.set('q', q);
    const j = await api(`/api/projects/${projectId}/cards?${p}`);
    setCards(j.data);
  }, [projectId, typeFilter, q]);

  const loadCard = useCallback(async (id: string) => {
    const j = await api(`/api/cards/${id}`);
    setSel(j.data);
    setCalibrateReport(null); // 換卡＝上一張卡的校準報告不該留著
  }, []);

  // S7：本卡待審的 fact-update 提案（S6 校準或 S3 一致性審查演進自動開的）——
  // 用既有 GET /api/projects/:id/proposals 撈全案 pending 清單，前端過濾出屬本卡的。
  const loadCardProposals = useCallback(async () => {
    if (!sel) { setCardProposals([]); return; }
    const j = await api(`/api/projects/${projectId}/proposals?status=pending`);
    setCardProposals((j.data ?? []).filter((p: any) => p.kind === 'fact-update' && p.payload.cardId === sel.id));
  }, [projectId, sel?.id]);
  useEffect(() => { loadCardProposals(); }, [loadCardProposals]);

  const loadArchived = useCallback(async () => {
    const j = await api(`/api/projects/${projectId}/cards?status=archived`);
    setArchivedCards(j.data);
  }, [projectId]);

  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { if (archiveMode) loadArchived(); }, [archiveMode, loadArchived]);

  async function restoreCard(id: string) {
    await api(`/api/cards/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'draft' }) });
    say('已復原為草稿');
    await Promise.all([loadArchived(), loadList()]);
  }

  async function createCard(title: string) {
    if (!title.trim()) return;
    const j = await api(`/api/projects/${projectId}/cards`, { method: 'POST', body: JSON.stringify({ type: newType, title: title.trim() }) });
    setCreating(false);
    await loadList();
    await loadCard(j.data.id);
  }
  async function patchCard(patch: any) {
    if (!sel) return;
    await api(`/api/cards/${sel.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
    await Promise.all([loadCard(sel.id), loadList()]);
  }
  // 星級：點同一顆星再點一次＝清除（設 0）；先樂觀更新畫面，失敗回退＋提示。
  async function setStars(n: number) {
    if (!sel) return;
    const cur = sel.fields?.stars ?? 0;
    const next = n === cur ? 0 : n;
    const prevFields = sel.fields;
    const nextFields = { ...(sel.fields ?? {}), stars: next };
    setSel({ ...sel, fields: nextFields });
    try {
      await api(`/api/cards/${sel.id}`, { method: 'PATCH', body: JSON.stringify({ fields: nextFields }) });
      say(next > 0 ? `重要度設為 ${next} 星` : '已清除重要度');
      await loadList();
    } catch (e: any) {
      setSel((s) => (s ? { ...s, fields: prevFields } : s));
      say('設定星級失敗：' + e.message);
    }
  }
  async function addFact(text: string): Promise<boolean> {
    if (!sel || !text.trim()) return false;
    // #tag 語法：行內 #xx 摘出成 tags
    const tags = [...text.matchAll(/#[^\s#]+/g)].map((m) => m[0]);
    const clean = text.replace(/#[^\s#]+/g, '').trim();
    try {
      await api(`/api/cards/${sel.id}/facts`, { method: 'POST', body: JSON.stringify({ text: clean || text.trim(), ...(tags.length ? { tags } : {}) }) });
      await Promise.all([loadCard(sel.id), loadList()]);
      return true;
    } catch {
      say('新增事實條失敗，再試一次');
      return false;
    }
  }
  async function editFact(id: string, text: string) {
    await api(`/api/facts/${id}`, { method: 'PATCH', body: JSON.stringify({ text }) });
    if (sel) await loadCard(sel.id);
  }
  async function archiveFact(id: string) {
    await api(`/api/facts/${id}`, { method: 'DELETE' });
    if (sel) await Promise.all([loadCard(sel.id), loadList()]);
  }
  async function reorderTo(factId: string, afterFactId: string | null) {
    await api(`/api/facts/${factId}/reorder`, { method: 'POST', body: JSON.stringify({ afterFactId }) });
    if (sel) await loadCard(sel.id);
  }
  async function moveByStep(idx: number, dir: -1 | 1) {
    const facts = sel?.facts ?? [];
    const target = idx + dir;
    if (target < 0 || target >= facts.length) return;
    // 上移一格＝落在 target-1 之後；下移一格＝落在 target 之後
    const after = dir === -1 ? (target === 0 ? null : facts[target - 1].id) : facts[target].id;
    await reorderTo(facts[idx].id, after);
  }

  // S7：校準（SPEC §9）——人工觸發、一次一卡；violation/stale 後端已自動開 fact-update 提案。
  async function calibrate() {
    if (!sel) return;
    setCalibrating(true);
    try {
      const j = await api(`/api/cards/${sel.id}/calibrate`, { method: 'POST' });
      setCalibrateReport(j.data);
      await loadCardProposals();
      say(j.data.factUpdateProposalIds.length
        ? `校準完成，新增 ${j.data.factUpdateProposalIds.length} 個更新提案待審`
        : '校準完成，沒有發現問題');
    } catch (e: any) { say('校準失敗：' + e.message); }
    setCalibrating(false);
  }

  async function acceptFactUpdate(id: string) {
    try {
      await api(`/api/proposals/${id}/accept`, { method: 'POST' });
      say('✓ 已接受，卡片事實已更新');
      if (sel) await Promise.all([loadCard(sel.id), loadCardProposals(), loadList()]);
    } catch (e: any) { say('接受失敗：' + e.message); }
  }
  async function rejectFactUpdate(id: string) {
    await api(`/api/proposals/${id}/reject`, { method: 'POST' });
    await loadCardProposals();
  }

  const facts = sel?.facts ?? [];
  const meta = sel ? CARD_TYPE_META[sel.type] : null;
  const sortedCards = useMemo(() => sortCards(cards, sortMode), [cards, sortMode]);

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_1fr] items-start">
      {/* 左欄：過濾＋列表 */}
      <div className="grid gap-3">
        {toast && <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>{toast}</div>}
        {archiveMode ? (
          <>
            <div className="grid gap-1.5 max-h-[62vh] overflow-y-auto pr-1">
              {archivedCards.map((c) => {
                const m = CARD_TYPE_META[c.type];
                return (
                  <div key={c.id} className="panel card-item p-3 flex items-center gap-2.5 opacity-60">
                    <span className="type-dot" style={{ ['--tc' as any]: m.cssVar }} />
                    <span className="flex-1 min-w-0 truncate font-semibold">{c.title}</span>
                    {c.fields?.stars > 0 && (
                      <span className="shrink-0 meta-num" title={`重要度 ${c.fields.stars} 星（頻率+重要度）`} style={{ color: 'var(--amber, #d9a24a)', fontSize: 12 }}>
                        {'★'.repeat(Math.min(5, c.fields.stars))}
                      </span>
                    )}
                    <span className="hint meta-num shrink-0">{c.fact_count} 條</span>
                    <button className="icon-btn shrink-0" title="復原為草稿" onClick={() => restoreCard(c.id)}>復原</button>
                  </div>
                );
              })}
              {archivedCards.length === 0 && <p className="hint p-3">封存區是空的。</p>}
            </div>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(false)}>← 回卡庫</button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {CARD_TYPE_ORDER.map((t) => {
                const m = CARD_TYPE_META[t];
                return (
                  <button key={t} className={`type-chip ${typeFilter === t ? 'on' : ''}`}
                    style={{ ['--tc' as any]: m.cssVar }}
                    onClick={() => setTypeFilter(typeFilter === t ? null : t)}>
                    {m.icon} {m.label}
                  </button>
                );
              })}
            </div>
            <input className="input w-full" placeholder="搜卡名 / 別名 / 事實條…" value={q}
              onChange={(e) => setQ(e.target.value)} />
            <div className="flex items-center gap-1.5">
              <label htmlFor="card-sort-mode" className="hint">排序</label>
              <select id="card-sort-mode" className="input" style={{ width: 'auto' }}
                value={sortMode} onChange={(e) => setSortMode(e.target.value as SortMode)}>
                <option value="stars">星數</option>
                <option value="type">種類</option>
                <option value="title">首字</option>
              </select>
            </div>
            <div className="grid gap-1.5 max-h-[62vh] overflow-y-auto pr-1">
              {sortedCards.map((c) => {
                const m = CARD_TYPE_META[c.type];
                return (
                  <button key={c.id}
                    className={`panel card-item p-3 text-left flex items-center gap-2.5 ${sel?.id === c.id ? 'ring-2' : ''}`}
                    style={sel?.id === c.id ? { boxShadow: `0 0 0 2px ${m.cssVar}` } : undefined}
                    onClick={() => loadCard(c.id)}>
                    <span className="type-dot" style={{ ['--tc' as any]: m.cssVar }} />
                    <span className="flex-1 min-w-0 truncate font-semibold">{c.title}</span>
                    <span className="hint meta-num shrink-0">{c.fact_count} 條</span>
                    {c.status === 'canon' && <span className="tag-chip shrink-0" title="正典：會進 AI 上下文">典</span>}
                  </button>
                );
              })}
              {cards.length === 0 && <p className="hint p-3">沒有卡——按下面「＋ 新卡」開第一張。</p>}
            </div>
            {creating ? (
              <div className="panel p-3 grid gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {CARD_TYPE_ORDER.map((t) => {
                    const m = CARD_TYPE_META[t];
                    return (
                      <button key={t} className={`type-chip ${newType === t ? 'on' : ''}`}
                        style={{ ['--tc' as any]: m.cssVar }} onClick={() => setNewType(t)}>
                        {m.icon} {m.label}
                      </button>
                    );
                  })}
                </div>
                <InlineEdit value="" placeholder="卡名（Enter 建立 / Esc 取消）" autoFocus
                  onSave={createCard} onCancel={() => setCreating(false)} />
              </div>
            ) : (
              <button className="btn-primary" onClick={() => setCreating(true)}>＋ 新卡</button>
            )}
            <button className="icon-btn text-left" onClick={() => setArchiveMode(true)}>🗄 封存區</button>
          </>
        )}
      </div>

      {/* 右欄：卡詳情 */}
      {sel && meta ? (
        <div className="panel p-6 grid gap-5" style={{ borderTop: `3px solid ${meta.cssVar}` }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="hint mb-1">{meta.icon} {meta.label} · v{sel.version}</div>
              <EditableTitle title={sel.title} onSave={(t) => patchCard({ title: t })} />
              <AliasEditor aliases={sel.aliases} onSave={(a) => patchCard({ aliases: a })} />
              <StarPicker stars={sel.fields?.stars ?? 0} onSet={setStars} />
            </div>
            <div className="flex gap-2 shrink-0">
              {sel.status === 'draft' ? (
                <button className="btn-primary" title="升正典後才進 AI 上下文與檢索" onClick={() => patchCard({ status: 'canon' })}>升正典</button>
              ) : (
                <span className="tag-chip self-center">正典</span>
              )}
              <button className="icon-btn" disabled={calibrating}
                title="校準：RAG 撈提及本卡的正文，逐條核對事實是否仍相符" onClick={calibrate}>
                {calibrating ? '校準中…' : '校準'}
              </button>
              <button className="icon-btn" title="封存整卡（可復原）"
                onClick={async () => { await api(`/api/cards/${sel.id}`, { method: 'DELETE' }); setSel(null); loadList(); }}>🗄</button>
            </div>
          </div>

          {/* S7：校準報告——verdict 逐條標色，violation/stale 已自動開提案（見下方待審提案） */}
          {calibrateReport && (
            <div className="panel-wash p-3 grid gap-1.5 text-sm">
              <div className="label">
                校準報告　{new Date(calibrateReport.checkedAt).toLocaleString('zh-TW', { hour12: false })}
              </div>
              {calibrateReport.report.length === 0 && <p className="hint">沒有相關正文可比對，或本卡沒有事實條。</p>}
              {calibrateReport.report.map((f, i) => {
                const fact = facts.find((x) => x.id === f.factId);
                return (
                  <div key={i} className="flex items-start gap-2">
                    <span className="tag-chip shrink-0" style={{ color: CALIBRATE_VERDICT_COLOR[f.verdict] }}>
                      {CALIBRATE_VERDICT_LABEL[f.verdict]}
                    </span>
                    <span className="flex-1 min-w-0 text-xs">{fact?.text ?? f.factId}{f.reason ? `　— ${f.reason}` : ''}</span>
                  </div>
                );
              })}
              {calibrateReport.factUpdateProposalIds.length > 0 && (
                <p className="hint text-xs">已新增 {calibrateReport.factUpdateProposalIds.length} 個更新提案，見下方「待審提案」。</p>
              )}
            </div>
          )}

          <div className="grid gap-1">
            <div className="label mb-1">原子事實條（{facts.length}）<span className="hint font-normal ml-2">點文字編輯 · ⠿ 拖曳排序 · 行內 #tag 自動摘取</span></div>
            {facts.map((f, i) => (
              <FactRow key={f.id} fact={f} index={i} total={facts.length}
                dragging={dragId === f.id}
                onDragStart={() => setDragId(f.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragId && dragId !== f.id) reorderTo(dragId, f.id); setDragId(null); }}
                onEdit={(t) => editFact(f.id, t)}
                onArchive={() => archiveFact(f.id)}
                onMove={(dir) => moveByStep(i, dir)} />
            ))}
            <div className="fact-row" onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragId && facts.length) reorderTo(dragId, facts[facts.length - 1].id); setDragId(null); }}>
              <span className="hint pt-2">＋</span>
              <NewFactInput onAdd={addFact} />
            </div>
          </div>

          {/* S7：fact-update 提案卡（SPEC §6）——演進走提案不直改卡，這裡逐條接受/拒絕 */}
          {cardProposals.length > 0 && (
            <div className="grid gap-2">
              <div className="label">待審提案（{cardProposals.length}）</div>
              {cardProposals.map((p) => {
                const oldFact = facts.find((f) => f.id === p.payload.factId);
                return (
                  <div key={p.id} className="panel p-3 grid gap-1.5" style={{ borderLeft: '3px solid var(--bronze)' }}>
                    {oldFact && (
                      <p className="text-xs" style={{ textDecoration: 'line-through', opacity: 0.6 }}>{oldFact.text}</p>
                    )}
                    <p className="text-sm">{p.payload.newText}</p>
                    {p.payload.evidence?.quote && <p className="hint text-xs">佐證：「{p.payload.evidence.quote}」</p>}
                    <div className="flex gap-2">
                      <button className="btn-primary text-sm py-1" onClick={() => acceptFactUpdate(p.id)}>接受</button>
                      <button className="icon-btn text-sm" onClick={() => rejectFactUpdate(p.id)}>拒絕</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="panel-wash p-12 text-center hint">
          {projectName}｜左邊選一張卡，或建新卡。<br />每條事實＝一個原子事實點，AI 生成時逐條注入。
        </div>
      )}
    </div>
  );
}

function EditableTitle({ title, onSave }: { title: string; onSave: (t: string) => void }) {
  const [editing, setEditing] = useState(false);
  return editing ? (
    <InlineEdit value={title} autoFocus onSave={(t) => { setEditing(false); onSave(t); }} onCancel={() => setEditing(false)} />
  ) : (
    <h2 className="text-2xl font-black cursor-text" style={{ fontFamily: 'var(--font-serif)' }}
      onClick={() => setEditing(true)} title="點擊改名">{title}</h2>
  );
}

/* ── 星級（可點擊 1-5 星；再點同一顆＝清除）── */
function StarPicker({ stars, onSet }: { stars: number; onSet: (n: number) => void }) {
  return (
    <div className="flex items-center gap-0.5 mt-1.5" title="重要度（點擊設定）">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className="icon-btn px-0.5" aria-label={`設為 ${n} 星`}
          style={{ color: 'var(--amber, #d9a24a)' }} onClick={() => onSet(n)}>
          {n <= stars ? '★' : '☆'}
        </button>
      ))}
    </div>
  );
}

function AliasEditor({ aliases, onSave }: { aliases: string[]; onSave: (a: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
      {aliases.map((a) => (
        <span key={a} className="tag-chip">
          {a} <button className="opacity-60 hover:opacity-100" title="移除別名" onClick={() => onSave(aliases.filter((x) => x !== a))}>×</button>
        </span>
      ))}
      {adding ? (
        <span className="w-36"><InlineEdit value="" placeholder="別名" autoFocus
          onSave={(v) => { setAdding(false); if (!aliases.includes(v)) onSave([...aliases, v]); }}
          onCancel={() => setAdding(false)} /></span>
      ) : (
        <button className="icon-btn" title="加別名（同一人多個名字歸同一張卡）" onClick={() => setAdding(true)}>＋別名</button>
      )}
    </div>
  );
}

function NewFactInput({ onAdd }: { onAdd: (t: string) => Promise<boolean> }) {
  const [v, setV] = useState('');
  async function submit() {
    if (!v.trim()) return;
    const ok = await onAdd(v);
    if (ok) setV('');
  }
  return (
    <div className="flex gap-2 w-full">
      <input className="input w-full" placeholder="新增事實條（一句一事實，可帶 #tag，Enter 送出）" value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !isCompositionEnter(e)) submit(); }} />
      <button className="btn-primary shrink-0" aria-label="新增事實條" onClick={submit}>＋</button>
    </div>
  );
}
