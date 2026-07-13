'use client';
import { useCallback, useEffect, useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';
import { diffLines, type DiffLine } from '@/lib/diff';

// 寫作頁（Plan 05）：左=拍側欄（逐拍生成）、中=正文（圈選修訂）、提案卡 inline 接受/拒、版本抽屜。
// AI 永不直寫：生成→提案→你按接受才入文（全提案制）。
// Plan 09 A：生成走 SSE 串流即時看字；09 B：版本抽屜可挑兩版看差異。

type Beat = { no: number; summary: string };
type Chapter = {
  id: string; project_id: string; title: string; outline_md: string; beats: Beat[]; body_md: string;
  status: string; version: number; flags?: { outline_confirmed?: boolean };
};
type CheckFinding = { factId: string; card: string; verdict: 'violation' | 'evolution' | 'ok' | 'notice'; quote: string; reason: string };
type Checks = { findings: CheckFinding[] } | { error: string } | null | undefined;
type Proposal = { id: string; kind: string; target_id?: string; payload: any; author: string; status: string; checks?: Checks };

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
async function streamGenerate(chapterId: string, body: any, onDelta: (chunk: string) => void): Promise<Proposal> {
  const r = await fetch(`/api/chapters/${chapterId}/generate?stream=1`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.headers.get('content-type')?.includes('text/event-stream')) {
    const j = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ?? String(r.status));
    return j.data.proposal;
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
      if (evt.done) return evt.proposal;
    }
  }
  throw new Error('串流中斷（沒收到結束事件）');
}

export default function Writer({ chapterId }: { chapterId: string }) {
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

  const load = useCallback(async () => {
    const j = await api(`/api/chapters/${chapterId}`);
    setCh(j.data);
  }, [chapterId]);
  useEffect(() => { load(); }, [load]);

  // 2026-07-13 老爹「我找不到」事故修：外部提案門（墨經 API）交回的提案原本網頁看不到——
  // proposal state 只在「當場按生成」時被設。開章時撈本章 pending 文字提案，最新一張直接上卡。
  useEffect(() => {
    if (!ch?.project_id) return;
    (async () => {
      const j = await api(`/api/projects/${ch.project_id}/proposals?status=pending`);
      const mine = (j.data ?? []).filter(
        (p: Proposal) => p.target_id === chapterId && (p.kind === 'text-append' || p.kind === 'text-revision'),
      );
      if (mine.length) setProposal(mine[0]);
    })().catch(() => {}); // 撈不到不擋開章（提案匣是附加資訊）
  }, [ch?.project_id, chapterId]);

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
      say('✓ 大綱已確認');
    } catch (e: any) { say('確認失敗：' + e.message); }
  }

  async function genBeat(no: number) {
    setBusyBeat(no);
    setStreamText('');
    try {
      const p = await streamGenerate(chapterId, { mode: 'draft-beat', beatNo: no }, (d) => setStreamText((t) => (t ?? '') + d));
      setProposal(p);
    } catch (e: any) { say('生成失敗：' + e.message); }
    setStreamText(null);
    setBusyBeat(null);
  }

  async function genRevise() {
    if (!sel || !reviseIns.trim()) return;
    setRevising(true);
    setStreamText('');
    try {
      const p = await streamGenerate(
        chapterId, { mode: 'revise-span', span: sel, instruction: reviseIns.trim() },
        (d) => setStreamText((t) => (t ?? '') + d),
      );
      setProposal(p);
      setReviseIns('');
    } catch (e: any) {
      say('修訂失敗：' + e.message);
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
      if (!window.confirm('一致性審查發現與既定事實矛盾，確定要強制接受嗎？')) return;
      return accept(true);
    }
    try {
      await api(`/api/proposals/${proposal.id}/accept${force ? '?force=1' : ''}`, { method: 'POST' });
      setProposal(null); setSel('');
      await load();
      say('✓ 已入文（自動存版本快照）');
    } catch (e: any) {
      // 後端仍判定矛盾（例如審查在本地判斷之後才落庫）→ 補問一次再重試，而不是直接判失敗
      if (!force && e.message.includes('CHECK_VIOLATION')) {
        if (window.confirm('一致性審查發現與既定事實矛盾，確定要強制接受嗎？')) return accept(true);
        return;
      }
      say('套用失敗：' + e.message + '（原文可能已變，重生一次）');
      setProposal(null);
      await load(); // 撞版：把目前正文拉回最新，不留舊版文字在畫面上
    }
  }
  async function reject() {
    if (!proposal) return;
    await api(`/api/proposals/${proposal.id}/reject`, { method: 'POST' });
    setProposal(null);
  }

  async function openRevs() {
    const j = await api(`/api/chapters/${chapterId}/revisions`);
    setRevs(j.data);
    setCompareIds([]); setCompare(null);
  }
  async function restore(id: string) {
    try {
      await api(`/api/revisions/${id}/restore`, { method: 'POST' });
      setRevs(null); await load(); say('✓ 已還原成新版（歷史不變）');
    } catch (e: any) { say('還原失敗：' + e.message); }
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
    } catch (e: any) { say('對比失敗：' + e.message); }
  }

  function onMouseUp() {
    const s = window.getSelection()?.toString() ?? '';
    if (s.trim().length >= 4) setSel(s);
  }

  if (!ch) return <p className="hint p-8">載入中…</p>;

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr] items-start">
      {/* 左：拍側欄 */}
      <div className="grid gap-2">
        {toast && <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>{toast}</div>}

        {/* S1/S7 大綱閘門：確認過才能生成拍；改了 beats/大綱會被伺服器自動撤銷確認 */}
        <div className="panel p-3 flex items-center justify-between gap-2">
          <span className="label">大綱</span>
          {ch.flags?.outline_confirmed ? (
            <span className="tag-chip" style={{ color: 'var(--verd-deep)' }}>✓ 已確認</span>
          ) : (
            <button className="btn-primary text-sm py-1" onClick={confirmOutline}>✓ 確認大綱</button>
          )}
        </div>

        <div className="label">逐拍生成</div>
        {/* 2026-07-13 老爹「點了第一拍後面都不能點」：鎖住原因要明講，不能只靠按鈕變灰＋tooltip */}
        {!ch.flags?.outline_confirmed && (
          <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--amber, #d9a24a)', border: '1px solid var(--amber, #d9a24a)', borderRadius: 8 }}>
            ⚠ 大綱尚未確認（新章、或大綱/拍改過後會自動退回未確認）——按上方「✓ 確認大綱」解鎖生成
          </div>
        )}
        {busyBeat !== null && (
          <div className="panel-wash p-2.5 text-sm" style={{ color: 'var(--bronze)' }}>
            ✍ AI 正在寫第 {busyBeat} 拍——一次一拍，寫完其他拍就能按
          </div>
        )}
        {(ch.beats ?? []).map((b) => {
          const locked = !ch.flags?.outline_confirmed;
          return (
            <div key={b.no} className="panel p-3 grid gap-1.5">
              <span className="text-sm"><b className="meta-num">{b.no}</b>　{b.summary}</span>
              <button className="btn-primary text-sm py-1.5" disabled={busyBeat !== null || locked}
                title={locked ? '大綱尚未確認，請先確認大綱' : busyBeat !== null && busyBeat !== b.no ? `AI 正在寫第 ${busyBeat} 拍——一次一拍` : undefined}
                onClick={() => genBeat(b.no)}>
                {busyBeat === b.no ? 'AI 寫作中…' : '生成此拍'}
              </button>
            </div>
          );
        })}
        {(ch.beats ?? []).length === 0 && <p className="hint">本章還沒有拍——回「章節」頁先加拍。</p>}
        <button className="icon-btn text-left" onClick={openRevs}>🕘 版本瀏覽器</button>
      </div>

      {/* 中：正文＋提案 */}
      <div className="grid gap-4">
        {streamText !== null && !proposal && (
          <div className="panel p-5" style={{ borderLeft: '4px solid var(--bronze)' }}>
            <div className="label mb-2" style={{ color: 'var(--bronze)' }}>AI 寫作中…</div>
            <div className="text-[15px] leading-loose whitespace-pre-wrap">
              {streamText}<span className="animate-pulse">▍</span>
            </div>
          </div>
        )}

        {proposal && (
          <div className="panel p-5" style={{ borderLeft: '4px solid var(--bronze)' }}>
            <div className="label mb-2" style={{ color: 'var(--bronze)' }}>
              AI 提案（{proposal.kind === 'text-append' ? '新寫一拍' : '修訂一段'}）——接受才會入文
            </div>
            {proposal.kind === 'text-revision' && (
              <div className="panel-wash p-3 mb-2 text-sm" style={{ textDecoration: 'line-through', opacity: 0.7 }}>
                {proposal.payload.anchor_quote}
              </div>
            )}
            <div className="text-[15px] leading-loose whitespace-pre-wrap mb-3">
              {proposal.kind === 'text-append' ? proposal.payload.text : proposal.payload.replacement}
            </div>

            {/* S7：一致性審查結果——紅底列矛盾清單、綠燈直接可接受、失敗不擋提案 */}
            {proposal.checks && 'findings' in proposal.checks && (
              hasViolation(proposal.checks) ? (
                <div className="panel-wash p-3 mb-3 text-sm" style={{ borderLeft: '3px solid var(--danger)' }}>
                  <div className="label mb-1.5" style={{ color: 'var(--danger)' }}>⚠ 比對發現矛盾</div>
                  {proposal.checks.findings.filter((f) => f.verdict === 'violation').map((f, i) => (
                    <p key={i} className="text-xs mb-1">【{f.card}】「{f.quote}」— {f.reason}</p>
                  ))}
                </div>
              ) : (
                <div className="tag-chip mb-3" style={{ color: 'var(--verd-deep)' }}>✓ 比對通過</div>
              )
            )}
            {proposal.checks && 'error' in proposal.checks && (
              <p className="hint text-xs mb-3">（一致性審查未完成，不擋提案）</p>
            )}

            <div className="flex gap-2">
              <button className="btn-primary" onClick={() => accept()}>接受入文</button>
              <button className="icon-btn" onClick={reject}>拒絕</button>
            </div>
          </div>
        )}

        {sel && !proposal && (
          <div className="panel p-4" style={{ borderLeft: '4px solid var(--verd)' }}>
            <div className="label mb-1.5">圈選修訂：<span className="hint font-normal">「{sel.slice(0, 40)}…」</span></div>
            <div className="flex gap-2">
              <input className="input flex-1" placeholder="怎麼改？（例：這段情緒要更收斂）" value={reviseIns}
                onChange={(e) => setReviseIns(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !isCompositionEnter(e) && genRevise()} autoFocus />
              <button className="btn-primary shrink-0" disabled={revising || !reviseIns.trim()} onClick={genRevise}>
                {revising ? '修訂中…' : '出提案'}
              </button>
              <button className="icon-btn shrink-0" onClick={() => setSel('')}>✕</button>
            </div>
          </div>
        )}

        <article className="panel p-8 min-h-[50vh] text-[16px] leading-loose whitespace-pre-wrap select-text"
          style={{ fontFamily: 'var(--font-serif)' }} onMouseUp={onMouseUp}>
          {ch.body_md || <span className="hint" style={{ fontFamily: 'inherit' }}>正文還是空的——左邊點「生成此拍」，AI 寫完出提案、你按接受才入文。也可直接回章節頁手寫。</span>}
        </article>
        <p className="hint text-xs">用滑鼠圈選正文任一段＝啟動修訂；一切 AI 產出都是提案，不接受不生效。</p>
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
                    版本對比：{new Date(compare.older.at).toLocaleString('zh-TW', { hour12: false })}
                    　→　{new Date(compare.newer.at).toLocaleString('zh-TW', { hour12: false })}
                  </div>
                  <button className="icon-btn shrink-0" onClick={() => setCompare(null)}>‹ 返回列表</button>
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
                      {l.text || ' '}
                    </div>
                  ))}
                </div>
                <button className="btn-primary mt-3" onClick={() => restore(compare.older.id)}>還原到左版</button>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between mb-3">
                  <div className="label">版本瀏覽器（點「還原」＝另存新版，歷史不變；勾選兩版可對比）</div>
                  {compareIds.length === 2 && <button className="btn-primary text-sm py-1" onClick={runCompare}>對比</button>}
                </div>
                {revs.map((r) => (
                  <div key={r.id} className="fact-row items-center">
                    <input type="checkbox" className="shrink-0" checked={compareIds.includes(r.id)}
                      disabled={!compareIds.includes(r.id) && compareIds.length >= 2}
                      onChange={() => toggleCompare(r.id)} />
                    <span className="hint meta-num shrink-0 w-40">{new Date(r.at).toLocaleString('zh-TW', { hour12: false })}</span>
                    <span className="hint shrink-0 w-16">{r.author}</span>
                    <span className="hint shrink-0 w-12">{r.scope === 'full' ? '全章' : '僅正文'}</span>
                    <span className="flex-1 min-w-0 truncate text-sm">{r.preview || '（空正文）'}</span>
                    <span className="hint meta-num shrink-0">{r.chars}字</span>
                    <button className="icon-btn shrink-0" onClick={() => restore(r.id)}>還原</button>
                  </div>
                ))}
                {revs.length === 0 && <p className="hint">還沒有歷史版本。</p>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
