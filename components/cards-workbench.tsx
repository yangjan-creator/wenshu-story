'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CARD_TYPE_META, CARD_TYPE_ORDER } from '@/lib/card-colors';
import { isCompositionEnter } from '@/lib/ime';
import { sortCards, type SortMode } from '@/lib/card-sort';
import { useLang, useT } from '@/lib/i18n';
import type { DictKey } from '@/lib/i18n';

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

const CALIBRATE_VERDICT_KEY: Record<CalibrateFinding['verdict'], DictKey> = {
  ok: 'cards.verdictOk', violation: 'cards.verdictViolation', stale: 'cards.verdictStale', unanchored: 'cards.verdictUnanchored',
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
  const t = useT();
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
      <span className="hint select-none cursor-grab pt-0.5" title={t('cards.dragToSortTooltip')}>⠿</span>
      <div className="flex-1 min-w-0">
        {editing ? (
          <InlineEdit value={f.text} multiline autoFocus onSave={(t) => { setEditing(false); props.onEdit(t); }} onCancel={() => setEditing(false)} />
        ) : (
          <p className="text-[15px] leading-relaxed cursor-text" onClick={() => setEditing(true)} title={t('common.clickToEditTooltip')}>
            {f.text}
            {f.evidence?.drifting === true && (
              <span className="tag-chip ml-1.5" style={{ color: 'var(--danger)' }} title={t('cards.driftedTooltip')}>
                {t('cards.driftedChip')}
              </span>
            )}
            {f.tags.map((tag) => (<span key={tag} className="tag-chip ml-1.5">{tag}</span>))}
          </p>
        )}
      </div>
      <div className="flex gap-0.5 shrink-0">
        <button className="icon-btn" title={t('cards.moveUpTooltip')} disabled={props.index === 0} onClick={() => props.onMove(-1)}>↑</button>
        <button className="icon-btn" title={t('cards.moveDownTooltip')} disabled={props.index === props.total - 1} onClick={() => props.onMove(1)}>↓</button>
        <button className="icon-btn" title={t('common.archiveTooltip')} onClick={props.onArchive}>🗄</button>
      </div>
    </div>
  );
}

/* ── 主工作台 ── */
export default function CardsWorkbench({ projectId, projectName }: { projectId: string; projectName: string }) {
  const t = useT();
  const lang = useLang();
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
    say(t('common.restoredToDraftToast'));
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
      say(next > 0 ? t('cards.starsSetToast', { n: next }) : t('cards.starsClearedToast'));
      await loadList();
    } catch (e: any) {
      setSel((s) => (s ? { ...s, fields: prevFields } : s));
      say(t('cards.starsFailedPrefix') + e.message);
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
      say(t('cards.addFactFailedToast'));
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
        ? t('cards.calibrateDonePrefix', { n: j.data.factUpdateProposalIds.length })
        : t('cards.calibrateDoneNone'));
    } catch (e: any) { say(t('cards.calibrateFailedPrefix') + e.message); }
    setCalibrating(false);
  }

  async function acceptFactUpdate(id: string) {
    try {
      await api(`/api/proposals/${id}/accept`, { method: 'POST' });
      say(t('cards.factUpdateAcceptedToast'));
      if (sel) await Promise.all([loadCard(sel.id), loadCardProposals(), loadList()]);
    } catch (e: any) { say(t('cards.acceptFailedPrefix') + e.message); }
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
                      <span className="shrink-0 meta-num" title={t('cards.importanceTooltip', { n: c.fields.stars })} style={{ color: 'var(--amber, #d9a24a)', fontSize: 12 }}>
                        {'★'.repeat(Math.min(5, c.fields.stars))}
                      </span>
                    )}
                    <span className="hint meta-num shrink-0">{t('cards.factCountLabel', { n: c.fact_count ?? 0 })}</span>
                    <button className="icon-btn shrink-0" title={t('common.restoreToDraftTooltip')} onClick={() => restoreCard(c.id)}>{t('common.restoreButton')}</button>
                  </div>
                );
              })}
              {archivedCards.length === 0 && <p className="hint p-3">{t('common.archiveEmpty')}</p>}
            </div>
            <button className="icon-btn text-left" onClick={() => setArchiveMode(false)}>{t('cards.backToLibraryList')}</button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {CARD_TYPE_ORDER.map((ct) => {
                const m = CARD_TYPE_META[ct];
                return (
                  <button key={ct} className={`type-chip ${typeFilter === ct ? 'on' : ''}`}
                    style={{ ['--tc' as any]: m.cssVar }}
                    onClick={() => setTypeFilter(typeFilter === ct ? null : ct)}>
                    {m.icon} {m.label}
                  </button>
                );
              })}
            </div>
            <input className="input w-full" placeholder={t('cards.searchPlaceholder')} value={q}
              onChange={(e) => setQ(e.target.value)} />
            <div className="flex items-center gap-1.5">
              <label htmlFor="card-sort-mode" className="hint">{t('cards.sortLabel')}</label>
              <select id="card-sort-mode" className="input" style={{ width: 'auto' }}
                value={sortMode} onChange={(e) => setSortMode(e.target.value as SortMode)}>
                <option value="stars">{t('cards.sortByStars')}</option>
                <option value="type">{t('cards.sortByType')}</option>
                <option value="title">{t('cards.sortByTitle')}</option>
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
                    <span className="hint meta-num shrink-0">{t('cards.factCountLabel', { n: c.fact_count ?? 0 })}</span>
                    {c.status === 'canon' && <span className="tag-chip shrink-0" title={t('cards.canonTooltip')}>{t('cards.canonChip')}</span>}
                  </button>
                );
              })}
              {cards.length === 0 && <p className="hint p-3">{t('cards.emptyCardsHint')}</p>}
            </div>
            {creating ? (
              <div className="panel p-3 grid gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {CARD_TYPE_ORDER.map((ct) => {
                    const m = CARD_TYPE_META[ct];
                    return (
                      <button key={ct} className={`type-chip ${newType === ct ? 'on' : ''}`}
                        style={{ ['--tc' as any]: m.cssVar }} onClick={() => setNewType(ct)}>
                        {m.icon} {m.label}
                      </button>
                    );
                  })}
                </div>
                <InlineEdit value="" placeholder={t('cards.newCardNamePlaceholder')} autoFocus
                  onSave={createCard} onCancel={() => setCreating(false)} />
              </div>
            ) : (
              <button className="btn-primary" onClick={() => setCreating(true)}>{t('cards.newCardButton')}</button>
            )}
            <button className="icon-btn text-left" onClick={() => setArchiveMode(true)}>{t('common.archiveSectionButton')}</button>
          </>
        )}
      </div>

      {/* 右欄：卡詳情 */}
      {sel && meta ? (
        <div className="panel p-6 grid gap-5" style={{ borderTop: `3px solid ${meta.cssVar}` }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="hint mb-1">{meta.icon} {meta.label} · v{sel.version}</div>
              <EditableTitle title={sel.title} onSave={(v) => patchCard({ title: v })} />
              <AliasEditor aliases={sel.aliases} onSave={(a) => patchCard({ aliases: a })} />
              <StarPicker stars={sel.fields?.stars ?? 0} onSet={setStars} />
            </div>
            <div className="flex gap-2 shrink-0">
              {sel.status === 'draft' ? (
                <button className="btn-primary" title={t('cards.promoteToCanonTooltip')} onClick={() => patchCard({ status: 'canon' })}>{t('cards.promoteToCanonButton')}</button>
              ) : (
                <span className="tag-chip self-center">{t('cards.canonBadge')}</span>
              )}
              <button className="icon-btn" disabled={calibrating}
                title={t('cards.calibrateTooltip')} onClick={calibrate}>
                {calibrating ? t('cards.calibratingButton') : t('cards.calibrateButton')}
              </button>
              <button className="icon-btn" title={t('cards.archiveCardTooltip')}
                onClick={async () => { await api(`/api/cards/${sel.id}`, { method: 'DELETE' }); setSel(null); loadList(); }}>🗄</button>
            </div>
          </div>

          {/* S7：校準報告——verdict 逐條標色，violation/stale 已自動開提案（見下方待審提案） */}
          {calibrateReport && (
            <div className="panel-wash p-3 grid gap-1.5 text-sm">
              <div className="label">
                {t('cards.calibrateReportHeader')}{new Date(calibrateReport.checkedAt).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { hour12: false })}
              </div>
              {calibrateReport.report.length === 0 && <p className="hint">{t('cards.calibrateReportEmpty')}</p>}
              {calibrateReport.report.map((f, i) => {
                const fact = facts.find((x) => x.id === f.factId);
                return (
                  <div key={i} className="flex items-start gap-2">
                    <span className="tag-chip shrink-0" style={{ color: CALIBRATE_VERDICT_COLOR[f.verdict] }}>
                      {t(CALIBRATE_VERDICT_KEY[f.verdict])}
                    </span>
                    <span className="flex-1 min-w-0 text-xs">{fact?.text ?? f.factId}{f.reason ? t('cards.calibrateReasonSuffix', { reason: f.reason }) : ''}</span>
                  </div>
                );
              })}
              {calibrateReport.factUpdateProposalIds.length > 0 && (
                <p className="hint text-xs">{t('cards.calibrateNewProposalsHint', { n: calibrateReport.factUpdateProposalIds.length })}</p>
              )}
            </div>
          )}

          <div className="grid gap-1">
            <div className="label mb-1">{t('cards.factsHeader', { n: facts.length })}<span className="hint font-normal ml-2">{t('cards.factsHeaderHint')}</span></div>
            {facts.map((f, i) => (
              <FactRow key={f.id} fact={f} index={i} total={facts.length}
                dragging={dragId === f.id}
                onDragStart={() => setDragId(f.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragId && dragId !== f.id) reorderTo(dragId, f.id); setDragId(null); }}
                onEdit={(v) => editFact(f.id, v)}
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
              <div className="label">{t('cards.pendingProposalsHeader', { n: cardProposals.length })}</div>
              {cardProposals.map((p) => {
                const oldFact = facts.find((f) => f.id === p.payload.factId);
                return (
                  <div key={p.id} className="panel p-3 grid gap-1.5" style={{ borderLeft: '3px solid var(--bronze)' }}>
                    {oldFact && (
                      <p className="text-xs" style={{ textDecoration: 'line-through', opacity: 0.6 }}>{oldFact.text}</p>
                    )}
                    <p className="text-sm">{p.payload.newText}</p>
                    {p.payload.evidence?.quote && <p className="hint text-xs">{t('cards.evidenceQuotePrefix', { quote: p.payload.evidence.quote })}</p>}
                    <div className="flex gap-2">
                      <button className="btn-primary text-sm py-1" onClick={() => acceptFactUpdate(p.id)}>{t('common.accept')}</button>
                      <button className="icon-btn text-sm" onClick={() => rejectFactUpdate(p.id)}>{t('common.reject')}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="panel-wash p-12 text-center hint">
          {t('cards.emptyStateLine1', { name: projectName })}<br />{t('cards.emptyStateLine2')}
        </div>
      )}
    </div>
  );
}

function EditableTitle({ title, onSave }: { title: string; onSave: (t: string) => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  return editing ? (
    <InlineEdit value={title} autoFocus onSave={(v) => { setEditing(false); onSave(v); }} onCancel={() => setEditing(false)} />
  ) : (
    <h2 className="text-2xl font-black cursor-text" style={{ fontFamily: 'var(--font-serif)' }}
      onClick={() => setEditing(true)} title={t('cards.renameTooltip')}>{title}</h2>
  );
}

/* ── 星級（可點擊 1-5 星；再點同一顆＝清除）── */
function StarPicker({ stars, onSet }: { stars: number; onSet: (n: number) => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-0.5 mt-1.5" title={t('cards.importanceGroupTooltip')}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className="icon-btn px-0.5" aria-label={t('cards.starAriaLabel', { n })}
          style={{ color: 'var(--amber, #d9a24a)' }} onClick={() => onSet(n)}>
          {n <= stars ? '★' : '☆'}
        </button>
      ))}
    </div>
  );
}

function AliasEditor({ aliases, onSave }: { aliases: string[]; onSave: (a: string[]) => void }) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
      {aliases.map((a) => (
        <span key={a} className="tag-chip">
          {a} <button className="opacity-60 hover:opacity-100" title={t('cards.removeAliasTooltip')} onClick={() => onSave(aliases.filter((x) => x !== a))}>×</button>
        </span>
      ))}
      {adding ? (
        <span className="w-36"><InlineEdit value="" placeholder={t('cards.aliasPlaceholder')} autoFocus
          onSave={(v) => { setAdding(false); if (!aliases.includes(v)) onSave([...aliases, v]); }}
          onCancel={() => setAdding(false)} /></span>
      ) : (
        <button className="icon-btn" title={t('cards.addAliasTooltip')} onClick={() => setAdding(true)}>{t('cards.addAliasButton')}</button>
      )}
    </div>
  );
}

function NewFactInput({ onAdd }: { onAdd: (t: string) => Promise<boolean> }) {
  const t = useT();
  const [v, setV] = useState('');
  async function submit() {
    if (!v.trim()) return;
    const ok = await onAdd(v);
    if (ok) setV('');
  }
  return (
    <div className="flex gap-2 w-full">
      <input className="input w-full" placeholder={t('cards.newFactPlaceholder')} value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !isCompositionEnter(e)) submit(); }} />
      <button className="btn-primary shrink-0" aria-label={t('cards.newFactAriaLabel')} onClick={submit}>＋</button>
    </div>
  );
}
