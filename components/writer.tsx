'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';
import { diffLines, type DiffLine } from '@/lib/diff';
import { computeWrittenBeats } from '@/lib/beat-state';
import { translate, useLang, useT, type Lang } from '@/lib/i18n';
import { formatCharCount } from '@/lib/i18n/format';

// 寫作頁（Plan 05）：左=拍側欄（逐拍生成）、中=正文（圈選修訂）、提案卡 inline 接受/拒、版本抽屜。
// AI 永不直寫：生成→提案→你按接受才入文（全提案制）。
// Plan 09 A：生成走 SSE 串流即時看字；09 B：版本抽屜可挑兩版看差異。

type Beat = { no: number; summary: string; recap?: string };
type Chapter = {
  id: string; project_id: string; title: string; outline_md: string; beats: Beat[]; body_md: string;
  status: string; version: number; flags?: { outline_confirmed?: boolean };
};
type CheckFinding = { factId: string; card: string; verdict: 'violation' | 'evolution' | 'ok' | 'notice'; quote: string; reason: string };
type Checks = { findings: CheckFinding[] } | { error: string } | null | undefined;
type Proposal = { id: string; kind: string; target_id?: string; payload: any; author: string; status: string; at?: string; checks?: Checks };

/** S7：checks 裡是否有硬約束矛盾——跟 lib/consistency-check.ts hasHardViolation 同語意，
 * 前端只用來決定要不要跳確認對話框，真正擋 accept 的判斷仍在後端。 */
function hasViolation(checks: Checks): boolean {
  return !!checks && 'findings' in checks && checks.findings.some((f) => f.verdict === 'violation');
}
type Revision = { id: string; author: string; at: string; chars: number; preview: string; base_version: number; scope: 'full' | 'body' };
type RevisionFull = { id: string; author: string; at: string; snapshot: { body_md: string } | null; snapshot_body: string };

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error?.message ?? String(r.status));
  return j;
}

function revBody(r: RevisionFull): string {
  return r.snapshot?.body_md ?? r.snapshot_body ?? '';
}

/** 串流生成（Plan 09 A）：POST ?stream=1，逐段呼叫 onDelta、回傳最終 proposal。
 * content-type 若不是 text/event-stream（deploy skew 等）→ 當一般 JSON 解析，行為不變。 */
type GenResult = { proposal: Proposal; fallback?: { reason: string } };

async function streamGenerate(chapterId: string, body: any, onDelta: (chunk: string) => void, lang: Lang): Promise<GenResult> {
  const r = await fetch(`/api/chapters/${chapterId}/generate?stream=1`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.headers.get('content-type')?.includes('text/event-stream')) {
    const j = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ?? String(r.status));
    return { proposal: j.data.proposal, fallback: j.data.fallback };
  }
  const reader = r.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const line = raw.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      const evt = JSON.parse(line.slice(5).trim());
      if (evt.error) throw new Error(evt.error);
      if (evt.delta) onDelta(evt.delta);
      if (evt.done) return { proposal: evt.proposal, fallback: evt.fallback };
    }
  }
  throw new Error(translate(lang, 'writer.streamInterrupted'));
}

export default function Writer({ chapterId }: { chapterId: string }) {
  const t = useT();
  const lang = useLang();
  const [ch, setCh] = useState<Chapter | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busyBeat, setBusyBeat] = useState<number | null>(null);
  const [sel, setSel] = useState('');
  const [reviseIns, setReviseIns] = useState('');
  const [revising, setRevising] = useState(false);
  const [revs, setRevs] = useState<Revision[] | null>(null);
  const [toast, setToast] = useState('');
  const [streamText, setStreamText] = useState<string | null>(null); // null=沒在串流；string=累積中的字
  const [compareIds, setCompareIds] = useState<string[]>([]); // 最多選 2 個版本 id 對比
  const [compare, setCompare] = useState<{ older: RevisionFull; newer: RevisionFull; lines: DiffLine[] } | null>(null);
  // 2026-07-13 老爹「點不進去看」：提案卡滿版把正文擠走——限高內捲＋可收合＋標第幾拍
  const [propCollapsed, setPropCollapsed] = useState(false);
  const [pendingCount, setPendingCount] = useState(0); // 本章 pending 總數——卡頭標「1/N」防誤會
  const [revisingByFindings, setRevisingByFindings] = useState(false); // 「照矛盾修正重寫」忙碌態
  const [feedbackText, setFeedbackText] = useState(''); // 「照反饋修正重寫」輸入欄
  const [revisingByFeedback, setRevisingByFeedback] = useState(false); // 「照反饋修正重寫」忙碌態
  // 2026-07-17 老爹「我還是需要可以直接編輯文字的功能」：SPEC E-7 手動直改——存檔即一版
  // （author=user），走既有 PATCH /api/chapters/:id（樂觀鎖/版本快照/漂移偵測全沿用，不開新後端）。
  const [editingBody, setEditingBody] = useState(false);
  const [bodyDraft, setBodyDraft] = useState('');
  const [savingBody, setSavingBody] = useState(false);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  // 高度自適應：textarea 內容變動就重算 scrollHeight 貼上去，不用手動拉把手。
  useEffect(() => {
    const el = bodyTextareaRef.current;
    if (!editingBody || !el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [editingBody, bodyDraft]);

  const load = useCallback(async () => {
    const j = await api(`/api/chapters/${chapterId}`);
    setCh(j.data);
  }, [chapterId]);
  useEffect(() => { load(); }, [load]);

  // 2026-07-13 老爹「我找不到」事故修：外部提案門（墨經 API）交回的提案原本網頁看不到——
  // proposal state 只在「當場按生成」時被設。開章時撈本章 pending 文字提案，最新一張直接上卡。
  // 同日老爹「逐拍沒有標註」：一併撈 applied 提案的 beat_no，已入文的拍掛「✓ 已入文」。
  const [writtenBeats, setWrittenBeats] = useState<Set<number>>(new Set());
  // 2026-07-13 老爹「各處都補上字數」：拍字數＝已套用 text-append 提案 payload.text 加總（近似值，
  // 修訂會使實際偏移，不逐字重算正文）。
  const [beatChars, setBeatChars] = useState<Map<number, number>>(new Map());
  const loadProposalState = useCallback(async () => {
    if (!ch?.project_id) return;
    const [pend, appl] = await Promise.all([
      api(`/api/projects/${ch.project_id}/proposals?status=pending`),
      api(`/api/projects/${ch.project_id}/proposals?status=applied`),
    ]);
    const mine = (pend.data ?? []).filter(
      (p: Proposal) => p.target_id === chapterId && (p.kind === 'text-append' || p.kind === 'text-revision'),
    );
    setProposal(mine[0] ?? null); // 撈不到＝已被收/退（如 dock 套用），清掉殘卡防重複接受
    setPendingCount(mine.length);
    // 已入文以「正文目前是否還逐字含有這段文字」為準，不是提案曾經被接受過就算——
    // 正文被清空/改寫過的舊提案不再計入，防幽靈徽章（見 computeWrittenBeats）。
    // API 回傳的 applied 是 at desc（最新在前）——computeWrittenBeats 沿修訂鏈演算要靠序列順序
    // 等於實際發生順序，這裡必須先按 at 升冪重排（2026-07-16 圈選修訂徽章滅修法的前提）。
    const mineApplied = (appl.data ?? [])
      .filter((p: Proposal) => p.target_id === chapterId)
      .sort((a: Proposal, b: Proposal) => new Date(a.at ?? 0).getTime() - new Date(b.at ?? 0).getTime());
    const { writtenBeats, beatChars } = computeWrittenBeats(mineApplied, ch.body_md ?? '');
    setWrittenBeats(writtenBeats);
    setBeatChars(beatChars);
  }, [ch?.project_id, ch?.body_md, chapterId]);
  useEffect(() => { loadProposalState().catch(() => {}); }, [loadProposalState]); // 撈不到不擋開章
  // dock（AI 工作框）套用修訂後廣播——這裡收到就重載主文＋提案狀態，畫面即時同步
  useEffect(() => {
    const on = (e: Event) => {
      const cid = (e as CustomEvent).detail?.chapterId;
      if (!cid || cid === chapterId) { load(); loadProposalState().catch(() => {}); }
    };
    window.addEventListener('story:chapter-updated', on);
    return () => window.removeEventListener('story:chapter-updated', on);
  }, [chapterId, load, loadProposalState]);

  function say(m: string) { setToast(m); setTimeout(() => setToast(''), 3000); }

  // S1/S7：確認大綱（SPEC §3）——確認後才能生成拍；beats/outline_md 之後真的變動，
  // 伺服器端 patchChapter 會自動撤銷確認，這裡只要每次 load() 就會看到最新狀態。
  async function confirmOutline() {
    if (!ch) return;
    try {
      await api(`/api/chapters/${chapterId}`, {
        method: 'PATCH', body: JSON.stringify({ baseVersion: ch.version, flags: { outline_confirmed: true } }),
      });
      await load();
      say(t('writer.outlineConfirmedToast'));
    } catch (e: any) { say(t('writer.confirmOutlineFailedPrefix') + e.message); }
  }

  async function genBeat(no: number, replaceBeat = false) {
    setBusyBeat(no);
    setStreamText('');
    try {
      const { proposal: p, fallback } = await streamGenerate(
        chapterId, { mode: 'draft-beat', beatNo: no, replaceBeat }, (d) => setStreamText((t) => (t ?? '') + d), lang,
      );
      setProposal(p);
      if (fallback) say(t('writer.fallbackTextNotFound'));
    } catch (e: any) { say(t('writer.genFailedPrefix') + e.message); }
    setStreamText(null);
    setBusyBeat(null);
  }

  async function genRevise() {
    if (!sel || !reviseIns.trim()) return;
    setRevising(true);
    setStreamText('');
    try {
      const { proposal: p } = await streamGenerate(
        chapterId, { mode: 'revise-span', span: sel, instruction: reviseIns.trim() },
        (d) => setStreamText((t) => (t ?? '') + d), lang,
      );
      setProposal(p);
      setReviseIns('');
    } catch (e: any) {
      say(t('writer.reviseFailedPrefix') + e.message);
      if (e.message.includes('SPAN_NOT_FOUND') || e.message.includes('圈選段不在正文')) {
        await load(); // 圈選段已不在最新正文裡：拉回最新版並清掉舊圈選
        setSel('');
      }
    }
    setStreamText(null);
    setRevising(false);
  }

  async function accept(force = false) {
    if (!proposal) return;
    // S7：本地先判斷有沒有硬約束矛盾，跳確認對話框——避免每次都先打一次 API 才知道要不要問。
    if (!force && hasViolation(proposal.checks)) {
      if (!window.confirm(t('writer.confirmForceAccept'))) return;
      return accept(true);
    }
    try {
      await api(`/api/proposals/${proposal.id}/accept${force ? '?force=1' : ''}`, { method: 'POST' });
      setProposal(null); setSel('');
      await load();
      await loadProposalState().catch(() => {}); // 拍側欄「✓ 已入文」即時亮起
      say(t('writer.acceptedToast'));
    } catch (e: any) {
      // 後端仍判定矛盾（例如審查在本地判斷之後才落庫）→ 補問一次再重試，而不是直接判失敗
      if (!force && e.message.includes('CHECK_VIOLATION')) {
        if (window.confirm(t('writer.confirmForceAccept'))) return accept(true);
        return;
      }
      say(t('writer.applyFailedPrefix') + e.message + t('writer.applyFailedSuffix'));
      setProposal(null);
      await load(); // 撞版：把目前正文拉回最新，不留舊版文字在畫面上
    }
  }
  async function reject() {
    if (!proposal) return;
    await api(`/api/proposals/${proposal.id}/reject`, { method: 'POST' });
    setProposal(null);
  }

  // 比對矛盾一鍵回爐：把上一版草稿＋矛盾清單送回 AI 重寫該拍，成功即換上新提案（舊提案伺服端已自動退場）。
  async function reviseByFindings() {
    if (!proposal) return;
    setRevisingByFindings(true);
    try {
      const j = await api(`/api/proposals/${proposal.id}/revise-by-findings`, { method: 'POST' });
      setProposal(j.data.proposal);
      say(t('writer.revisedByFindingsToast'));
    } catch (e: any) { say(t('writer.reviseFailedGenericPrefix') + e.message); }
    setRevisingByFindings(false);
  }

  // 2026-07-16「照反饋修正重寫」：不用等審查揪出矛盾——老爹看了提案就能直接寫哪裡要改，
  // 送出後 AI 針對這拍回爐重寫一版，舊提案伺服端已自動退場（先立後破，失敗不吞不留兩頭空）。
  async function reviseByFeedback() {
    if (!proposal || !feedbackText.trim()) return;
    setRevisingByFeedback(true);
    try {
      const j = await api(`/api/proposals/${proposal.id}/revise-by-feedback`, {
        method: 'POST', body: JSON.stringify({ feedback: feedbackText.trim() }),
      });
      setProposal(j.data.proposal);
      setFeedbackText('');
      say(t('writer.revisedByFeedbackToast'));
    } catch (e: any) { say(t('writer.reviseFailedGenericPrefix') + e.message); }
    setRevisingByFeedback(false);
  }

  // 直接編輯正文：進入編輯模式時清掉圈選修訂殘留狀態，兩種入口不同時開。
  function startEditBody() {
    if (!ch) return;
    setBodyDraft(ch.body_md ?? '');
    setSel(''); setReviseIns('');
    setEditingBody(true);
  }
  function cancelEditBody() {
    if (bodyDraft !== (ch?.body_md ?? '') && !window.confirm(t('writer.confirmDiscardEdit'))) return;
    setEditingBody(false);
  }
  async function saveBody() {
    if (!ch) return;
    setSavingBody(true);
    try {
      const j = await api(`/api/chapters/${chapterId}`, {
        method: 'PATCH', body: JSON.stringify({ baseVersion: ch.version, bodyMd: bodyDraft }),
      });
      setCh(j.data);
      setEditingBody(false);
      await loadProposalState().catch(() => {}); // 正文變了，拍側欄「✓ 已入文」徽章跟著重算
      say(t('writer.bodySavedToast'));
    } catch (e: any) {
      // conflict() 回傳的訊息固定是「版本已前進，請取回最新內容合併」——樂觀鎖被別處搶先。
      // 不覆蓋、不清空輸入，讓使用者能先複製自己剛打的字，改用重新整理拿最新版再重貼。
      if (e.message.includes('版本已前進')) say(t('writer.bodyConflictToast'));
      else say(t('writer.saveFailedPrefix') + e.message);
    }
    setSavingBody(false);
  }

  async function openRevs() {
    const j = await api(`/api/chapters/${chapterId}/revisions`);
    setRevs(j.data);
    setCompareIds([]); setCompare(null);
  }
  async function restore(id: string) {
    try {
      await api(`/api/revisions/${id}/restore`, { method: 'POST' });
      setRevs(null); await load(); say(t('writer.restoredToast'));
    } catch (e: any) { say(t('writer.restoreFailedPrefix') + e.message); }
  }

  function toggleCompare(id: string) {
    setCompareIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < 2 ? [...cur, id] : cur));
  }
  async function runCompare() {
    if (compareIds.length !== 2) return;
    try {
      const [a, b] = await Promise.all(compareIds.map((id) => api(`/api/revisions/${id}`)));
      const [older, newer]: RevisionFull[] = new Date(a.data.at) <= new Date(b.data.at) ? [a.data, b.data] : [b.data, a.data];
      setCompare({ older, newer, lines: diffLines(revBody(older), revBody(newer)) });
    } catch (e: any) { say(t('writer.compareFailedPrefix') + e.message); }
  }

  function onMouseUp() {
    const s = window.getSelection()?.toString() ?? '';
    if (s.trim().length >= 4) setSel(s);
  }

  if (!ch) return <p className="hint p-8">{t('common.loading')}</p>;

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr] items-start">
      {/* 左：拍側欄 */}
      <div className="grid gap-2">
        {toast && <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>{toast}</div>}

        {/* S1/S7 大綱閘門：確認過才能生成拍；改了 beats/大綱會被伺服器自動撤銷確認 */}
        <div className="panel p-3 flex items-center justify-between gap-2">
          <span className="label">{t('writer.outlineLabel')}</span>
          {ch.flags?.outline_confirmed ? (
            <span className="tag-chip" style={{ color: 'var(--verd-deep)' }}>{t('writer.outlineConfirmedChip')}</span>
          ) : (
            <button className="btn-primary text-sm py-1" onClick={confirmOutline}>{t('writer.confirmOutlineButton')}</button>
          )}
        </div>

        <div className="label">{t('writer.perBeatGenLabel')}</div>
        {/* 2026-07-13 老爹「點了第一拍後面都不能點」：鎖住原因要明講，不能只靠按鈕變灰＋tooltip */}
        {!ch.flags?.outline_confirmed && (
          <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--amber, #d9a24a)', border: '1px solid var(--amber, #d9a24a)', borderRadius: 8 }}>
            {t('writer.outlineNotConfirmedWarning')}
          </div>
        )}
        {busyBeat !== null && (
          <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>
            {t('writer.aiWritingBeatBanner', { n: busyBeat })}
          </div>
        )}
        {(ch.beats ?? []).map((b) => {
          const locked = !ch.flags?.outline_confirmed;
          const written = writtenBeats.has(b.no);
          return (
            <div key={b.no} className="panel p-3 grid gap-1.5">
              <span className="text-sm">
                <b className="meta-num">{b.no}</b>
                {written && <span className="tag-chip ml-1.5" style={{ color: 'var(--verd-deep)', fontWeight: 700 }}>{t('writer.writtenChip')}</span>}
                {written && !!beatChars.get(b.no) && (
                  <span className="hint meta-num ml-1.5">≈{formatCharCount(beatChars.get(b.no)!, lang)}</span>
                )}
                　{b.summary}
              </span>
              {/* 拍後摘要（2026-07-14）：接受後背景生成，比原拍摘要豐富——收合成 hint，預設不擋畫面 */}
              {b.recap && (
                <details className="text-xs">
                  <summary className="hint cursor-pointer">{t('writer.recapSummary')}</summary>
                  <p className="hint mt-1" style={{ opacity: 0.85 }}>{b.recap}</p>
                </details>
              )}
              {written ? (
                <div className="flex gap-1.5">
                  <button className="btn-primary text-sm py-1.5 flex-1" disabled={busyBeat !== null || locked || editingBody}
                    title={editingBody ? t('writer.editingBodyTooltip') : locked ? t('writer.outlineLockedTooltip') : busyBeat !== null && busyBeat !== b.no ? t('writer.busyOtherBeatTooltip', { n: busyBeat }) : t('writer.replaceBeatTooltip')}
                    onClick={() => genBeat(b.no, true)}>
                    {busyBeat === b.no ? t('writer.aiWritingButton') : t('writer.replaceBeatButton')}
                  </button>
                  <button className="icon-btn text-sm py-1.5" disabled={busyBeat !== null || locked || editingBody}
                    title={editingBody ? t('writer.editingBodyTooltip') : t('writer.continueBeatTooltip')}
                    onClick={() => genBeat(b.no, false)}>
                    {t('writer.continueBeatButton')}
                  </button>
                </div>
              ) : (
                <button className="btn-primary text-sm py-1.5" disabled={busyBeat !== null || locked || editingBody}
                  title={editingBody ? t('writer.editingBodyTooltip') : locked ? t('writer.outlineLockedTooltip') : busyBeat !== null && busyBeat !== b.no ? t('writer.busyOtherBeatTooltip', { n: busyBeat }) : undefined}
                  onClick={() => genBeat(b.no)}>
                  {busyBeat === b.no ? t('writer.aiWritingButton') : t('writer.generateBeatButton')}
                </button>
              )}
            </div>
          );
        })}
        {(ch.beats ?? []).length === 0 && <p className="hint">{t('writer.noBeatsHint')}</p>}
        <button className="icon-btn text-left" onClick={openRevs}>{t('writer.openRevisionsButton')}</button>
      </div>

      {/* 中：正文＋提案 */}
      <div className="grid gap-4">
        {streamText !== null && !proposal && (
          <div className="panel p-5" style={{ borderLeft: '4px solid var(--bronze)' }}>
            <div className="label mb-2" style={{ color: 'var(--bronze)' }}>{t('writer.aiWritingButton')}</div>
            <div className="text-[15px] leading-loose whitespace-pre-wrap">
              {streamText}<span className="animate-pulse">▍</span>
            </div>
          </div>
        )}

        {proposal && (
          <div className="panel p-5" style={{ borderLeft: '4px solid var(--bronze)' }}>
            <div className="label mb-2" style={{ color: 'var(--bronze)' }}>
              {t('writer.proposalHeader', {
                part: proposal.kind === 'text-append'
                  ? proposal.payload?.beat_no != null ? t('writer.proposalPartNewBeat', { n: proposal.payload.beat_no }) : t('writer.proposalPartNewBeatNoNum')
                  : t('writer.proposalPartRevision'),
              })}
              {pendingCount > 1 && <span className="tag-chip ml-2" style={{ color: 'var(--amber, #d9a24a)' }}>{t('writer.pendingCountChip', { n: pendingCount })}</span>}
              <button className="icon-btn ml-2 text-xs" onClick={() => setPropCollapsed(!propCollapsed)}>
                {propCollapsed ? t('writer.expandButton') : t('writer.collapseButton')}
              </button>
            </div>
            {proposal.kind === 'text-append' && proposal.payload?.beat_no != null && writtenBeats.has(proposal.payload.beat_no) && (
              <div className="panel-wash p-2.5 mb-2 text-sm" style={{ color: 'var(--amber, #d9a24a)', border: '1px solid var(--amber, #d9a24a)', borderRadius: 8 }}>
                {t('writer.duplicateBeatWarningPrefix', { n: proposal.payload.beat_no })}<b>{t('writer.duplicateBeatWarningBold')}</b>{t('writer.duplicateBeatWarningSuffix')}
              </div>
            )}
            {proposal.kind === 'text-revision' && (
              <div className="panel-wash p-3 mb-2 text-sm" style={{ textDecoration: 'line-through', opacity: 0.7 }}>
                {proposal.payload.anchor_quote}
              </div>
            )}
            {!propCollapsed && (
              <div className="text-[15px] leading-loose whitespace-pre-wrap mb-3 overflow-y-auto" style={{ maxHeight: '40vh' }}>
                {proposal.kind === 'text-append' ? proposal.payload.text : proposal.payload.replacement}
              </div>
            )}

            {/* S7：一致性審查結果——紅底列矛盾清單、綠燈直接可接受、失敗不擋提案 */}
            {proposal.checks && 'findings' in proposal.checks && (
              hasViolation(proposal.checks) ? (
                <div className="panel-wash p-3 mb-3 text-sm" style={{ borderLeft: '3px solid var(--danger)' }}>
                  <div className="label mb-1.5" style={{ color: 'var(--danger)' }}>{t('writer.violationHeader')}</div>
                  {proposal.checks.findings.filter((f) => f.verdict === 'violation').map((f, i) => (
                    <p key={i} className="text-xs mb-1">{t('writer.violationLine', { card: f.card, quote: f.quote, reason: f.reason })}</p>
                  ))}
                  {proposal.kind === 'text-append' && proposal.payload?.beat_no != null && (
                    <button className="icon-btn text-xs mt-1.5" disabled={revisingByFindings} onClick={reviseByFindings}>
                      {revisingByFindings ? t('writer.aiRevisingButton') : t('writer.reviseByFindingsButton')}
                    </button>
                  )}
                </div>
              ) : (
                <div className="tag-chip mb-3" style={{ color: 'var(--verd-deep)' }}>{t('writer.checksOkChip')}</div>
              )
            )}
            {proposal.checks && 'error' in proposal.checks && (
              <p className="hint text-xs mb-3">{t('writer.checksErrorHint')}</p>
            )}

            {/* 2026-07-16「照反饋修正重寫」：不用等審查揪出矛盾，看到問題直接寫給 AI 重寫這拍——
                跟上面「照矛盾修正重寫」並存，各自獨立按鈕。 */}
            {proposal.kind === 'text-append' && proposal.payload?.beat_no != null && (
              <div className="flex gap-2 mb-3">
                <input className="input flex-1" placeholder={t('writer.feedbackPlaceholder')} value={feedbackText}
                  disabled={revisingByFeedback}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !isCompositionEnter(e) && reviseByFeedback()} />
                <button className="icon-btn shrink-0 text-sm" disabled={revisingByFeedback || !feedbackText.trim()}
                  onClick={reviseByFeedback}>
                  {revisingByFeedback ? t('writer.aiRevisingButton') : t('writer.reviseByFeedbackButton')}
                </button>
              </div>
            )}

            <div className="flex gap-2">
              <button className="btn-primary" disabled={revisingByFindings || revisingByFeedback} onClick={() => accept()}>{t('writer.acceptButton')}</button>
              <button className="icon-btn" disabled={revisingByFindings || revisingByFeedback} onClick={reject}>{t('common.reject')}</button>
            </div>
          </div>
        )}

        {sel && !proposal && !editingBody && (
          <div className="panel p-4" style={{ borderLeft: '4px solid var(--verd)' }}>
            <div className="label mb-1.5">{t('writer.reviseSelectionLabel')}<span className="hint font-normal">「{sel.slice(0, 40)}…」</span></div>
            <div className="flex gap-2">
              <input className="input flex-1" placeholder={t('writer.reviseInstructionPlaceholder')} value={reviseIns}
                onChange={(e) => setReviseIns(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !isCompositionEnter(e) && genRevise()} autoFocus />
              <button className="btn-primary shrink-0" disabled={revising || !reviseIns.trim()} onClick={genRevise}>
                {revising ? t('writer.revisingButton') : t('writer.proposeButton')}
              </button>
              <button className="icon-btn shrink-0" onClick={() => setSel('')}>✕</button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          {!!ch.body_md?.length && <p className="hint meta-num">{t('writer.chapterCharsPrefix')}{formatCharCount(ch.body_md.length, lang)}</p>}
          {!editingBody && (
            <button className="icon-btn text-xs shrink-0 ml-auto" onClick={startEditBody}>{t('writer.editBodyButton')}</button>
          )}
        </div>

        {editingBody ? (
          <div className="grid gap-2">
            <textarea
              ref={bodyTextareaRef}
              className="input w-full text-[16px] whitespace-pre-wrap"
              style={{ fontFamily: 'var(--font-serif)', lineHeight: 1.9, minHeight: '50vh', overflow: 'hidden', resize: 'none' }}
              value={bodyDraft}
              disabled={savingBody}
              autoFocus
              onChange={(e) => setBodyDraft(e.target.value)}
            />
            <div className="flex gap-2">
              <button className="btn-primary" disabled={savingBody} onClick={saveBody}>
                {savingBody ? t('writer.savingButton') : t('writer.saveButton')}
              </button>
              <button className="icon-btn" disabled={savingBody} onClick={cancelEditBody}>{t('common.cancel')}</button>
            </div>
          </div>
        ) : (
          <>
            <article className="panel p-8 min-h-[50vh] text-[16px] leading-loose whitespace-pre-wrap select-text"
              style={{ fontFamily: 'var(--font-serif)' }} onMouseUp={onMouseUp}>
              {ch.body_md || <span className="hint" style={{ fontFamily: 'inherit' }}>{t('writer.emptyBodyHint')}</span>}
            </article>
            <p className="hint text-xs">{t('writer.selectToReviseHint')}</p>
          </>
        )}
      </div>

      {/* 版本抽屜 */}
      {revs && (
        <div className="fixed inset-0 grid place-items-center p-6" style={{ background: 'rgba(0,0,0,.5)' }}
          onClick={() => { setRevs(null); setCompare(null); }}>
          <div className="panel p-6 w-full max-w-2xl max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            {compare ? (
              <>
                <div className="flex items-center justify-between mb-3">
                  <div className="label">
                    {t('writer.compareHeaderPrefix')}{new Date(compare.older.at).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { hour12: false })}
                    　→　{new Date(compare.newer.at).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { hour12: false })}
                  </div>
                  <button className="icon-btn shrink-0" onClick={() => setCompare(null)}>{t('writer.backToListButton')}</button>
                </div>
                <div className="grid gap-0.5 text-sm" style={{ fontFamily: 'var(--font-serif)' }}>
                  {compare.lines.map((l, i) => (
                    <div key={i}
                      className={l.type === 'del' ? 'panel-wash px-2 py-0.5' : undefined}
                      style={
                        l.type === 'del' ? { textDecoration: 'line-through', color: 'var(--danger)' }
                        : l.type === 'add' ? { background: 'var(--verd-soft)', color: 'var(--verd-deep)', padding: '2px 8px', borderRadius: 'var(--r-sm)' }
                        : { color: 'var(--muted)', padding: '2px 8px' }
                      }>
                      {l.text || ' '}
                    </div>
                  ))}
                </div>
                <button className="btn-primary mt-3" onClick={() => restore(compare.older.id)}>{t('writer.restoreOlderButton')}</button>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between mb-3">
                  <div className="label">{t('writer.revisionsPanelHeader')}</div>
                  {compareIds.length === 2 && <button className="btn-primary text-sm py-1" onClick={runCompare}>{t('writer.compareButton')}</button>}
                </div>
                {revs.map((r) => (
                  <div key={r.id} className="fact-row items-center">
                    <input type="checkbox" className="shrink-0" checked={compareIds.includes(r.id)}
                      disabled={!compareIds.includes(r.id) && compareIds.length >= 2}
                      onChange={() => toggleCompare(r.id)} />
                    <span className="hint meta-num shrink-0 w-40">{new Date(r.at).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { hour12: false })}</span>
                    <span className="hint shrink-0 w-16">{r.author}</span>
                    <span className="hint shrink-0 w-12">{r.scope === 'full' ? t('writer.scopeFullChapter') : t('writer.scopeBodyOnly')}</span>
                    <span className="flex-1 min-w-0 truncate text-sm">{r.preview || t('writer.emptyBodyPlaceholder')}</span>
                    <span className="hint meta-num shrink-0">{formatCharCount(r.chars, lang)}</span>
                    <button className="icon-btn shrink-0" onClick={() => restore(r.id)}>{t('writer.restoreButton')}</button>
                  </div>
                ))}
                {revs.length === 0 && <p className="hint">{t('writer.noRevisionsHint')}</p>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
