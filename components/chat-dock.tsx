'use client';
import { useEffect, useRef, useState } from 'react';
import { isCompositionEnter } from '@/lib/ime';
import { useT } from '@/lib/i18n';
import type { DictKey } from '@/lib/i18n';

// AI 工作框（Plan 06）：右下角可收合對話面板。輸入指令 → 後端 router 判模式 → 生成類落提案卡，
// 接受才入文（沿用 writer.tsx 全提案制）；ask 模式直接回答＋來源引句。

type Msg = {
  id: string;
  role: 'user' | 'ai';
  text: string;
  liveProposals?: Proposal[];
  sources?: { text: string }[];
  clarify?: string | null;
};
type Proposal = { id: string; kind: string; payload: any; author: string; status: string };

const KIND_KEY: Record<string, DictKey> = {
  'text-append': 'chat.kindTextAppend',
  'text-revision': 'chat.kindTextRevision',
  'chapter-split': 'chat.kindChapterSplit',
  'chapter-insert': 'chat.kindChapterInsert',
  'chapter-restructure': 'chat.kindChapterRestructure',
  'card-create': 'chat.kindCardCreate',
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error?.message ?? String(r.status));
  return j;
}

export default function ChatDock({ projectId, chapterId, chapterTitle }: { projectId: string; chapterId?: string; chapterTitle?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) { setVisible(false); return; }
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    window.addEventListener('keydown', onKey);
    inputRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function openPanel() {
    setOpen(true);
    if (loaded) return;
    try {
      const j = await api(`/api/projects/${projectId}/chat`);
      setMessages((j.data ?? []).map((m: any) => ({ id: m.id, role: m.role, text: m.text })));
    } catch { /* 歷史載入失敗不擋開框 */ }
    setLoaded(true);
  }

  async function send() {
    const text = input.trim();
    if (!text || pending) return;
    setInput('');
    setMessages((m) => [...m, { id: `local-${Date.now()}-u`, role: 'user', text }]);
    setPending(true);
    try {
      const j = await api(`/api/projects/${projectId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text, context: chapterId ? { chapterId } : {} }),
      });
      const { reply, proposals, clarify, sources } = j.data;
      setMessages((m) => [...m, { id: `local-${Date.now()}-a`, role: 'ai', text: reply, liveProposals: proposals, clarify, sources }]);
    } catch (e: any) {
      setMessages((m) => [...m, { id: `local-${Date.now()}-err`, role: 'ai', text: t('chat.errorReplyPrefix') + e.message }]);
    }
    setPending(false);
  }

  const reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!open) {
    return (
      <button className="btn-primary fixed z-50" style={{ bottom: 24, right: 24, boxShadow: 'var(--shadow-lg)' }} onClick={openPanel}>
        {t('chat.openButton')}
      </button>
    );
  }

  return (
    <div
      className="panel fixed z-50 inset-x-0 bottom-0 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[400px] w-full flex flex-col"
      style={{
        maxHeight: '70vh',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(8px)',
        transition: reduceMotion ? 'none' : 'opacity .15s ease, transform .15s ease',
      }}
    >
      <div className="flex items-center gap-2 p-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <span className="label flex-1">{t('chat.panelTitle')}</span>
        {chapterId && chapterTitle && <span className="tag-chip">＠{chapterTitle}</span>}
        <button className="icon-btn" aria-label={t('chat.closeAriaLabel')} onClick={() => setOpen(false)}>✕</button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 grid gap-2.5" aria-live="polite">
        {messages.length === 0 && (
          <p className="hint p-1">{chapterId ? t('chat.emptyHintWithChapter') : t('chat.emptyHintNoChapter')}</p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
            <div className={m.role === 'user' ? 'panel-wash p-2.5 text-sm max-w-[85%]' : 'text-sm max-w-[92%] grid gap-2'}>
              <span className="whitespace-pre-wrap">{m.clarify ? '🤔 ' : ''}{m.text}</span>
              {m.sources && m.sources.length > 0 && (
                <div className="grid gap-1">
                  {m.sources.map((s, i) => (
                    <div key={i} className="panel-wash p-1.5" style={{ fontSize: '12.5px', color: 'var(--muted)' }}>「{s.text}」</div>
                  ))}
                </div>
              )}
              {m.liveProposals?.map((p) => <ProposalCard key={p.id} p={p} />)}
            </div>
          </div>
        ))}
      </div>

      <div className="p-3" style={{ borderTop: '1px solid var(--line)' }}>
        {pending && <p className="hint mb-1.5">{t('chat.thinking')}</p>}
        <div className="flex gap-2">
          <input ref={inputRef} className="input flex-1" value={input} disabled={pending}
            placeholder={chapterId ? t('chat.inputPlaceholderWithChapter') : t('chat.emptyHintNoChapter')}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !isCompositionEnter(e)) send(); }} />
          <button className="btn-primary shrink-0" aria-label={t('chat.sendAriaLabel')} disabled={pending || !input.trim()} onClick={send}>↑</button>
        </div>
      </div>
    </div>
  );
}

function ProposalCard({ p }: { p: Proposal }) {
  const t = useT();
  const [state, setState] = useState<'pending' | 'applied' | 'rejected' | 'error'>('pending');
  const [err, setErr] = useState('');

  async function accept() {
    try {
      await api(`/api/proposals/${p.id}/accept`, { method: 'POST' });
      setState('applied');
      // 2026-07-13 老爹「寫已套用但左邊主文看不到」：dock 與寫作頁是兩個元件，套用後廣播讓寫作頁重載
      window.dispatchEvent(new CustomEvent('story:chapter-updated', { detail: { chapterId: (p as any).target_id } }));
      if (p.kind === 'chapter-split' || p.kind === 'chapter-insert' || p.kind === 'chapter-restructure') setTimeout(() => location.reload(), 500);
    } catch (e: any) { setState('error'); setErr(e.message); }
  }
  async function reject() {
    await api(`/api/proposals/${p.id}/reject`, { method: 'POST' });
    setState('rejected');
  }

  return (
    <div className="panel p-3" style={{ borderLeft: '4px solid var(--bronze)' }}>
      <div className="label mb-1.5" style={{ color: 'var(--bronze)' }}>{t('chat.proposalHeader', { kind: KIND_KEY[p.kind] ? t(KIND_KEY[p.kind]) : p.kind })}</div>

      {p.kind === 'chapter-split' ? (
        <div className="grid gap-1 text-sm">
          <div><b>{p.payload.chapter_a.title}</b><span className="hint">{t('chat.beatsCountSuffix', { n: p.payload.chapter_a.beats.length })}</span></div>
          <div><b>{p.payload.chapter_b.title}</b><span className="hint">{t('chat.beatsCountSuffix', { n: p.payload.chapter_b.beats.length })}</span></div>
          {p.payload.new_plot_points?.length > 0 && <div className="hint">{t('chat.newForeshadowsCount', { n: p.payload.new_plot_points.length })}</div>}
          {p.payload.seam_note && <div className="hint">{p.payload.seam_note}</div>}
        </div>
      ) : p.kind === 'chapter-insert' ? (
        <div className="grid gap-1 text-sm">
          <div><b>{t('chat.newChapterPrefix')}{p.payload.title}</b><span className="hint">{t('chat.beatsCountSuffix', { n: p.payload.beats?.length ?? 0 })}</span></div>
          <div className="hint whitespace-pre-wrap">{p.payload.outline_md}</div>
        </div>
      ) : p.kind === 'chapter-restructure' ? (
        <div className="grid gap-1 text-sm">
          <div><b>{p.payload.title}</b><span className="hint">{t('chat.beatsCountSuffix', { n: p.payload.beats?.length ?? 0 })}</span></div>
          <div className="hint">{p.payload.reason}</div>
          <div className="hint whitespace-pre-wrap">{p.payload.outline_md}</div>
        </div>
      ) : p.kind === 'card-create' ? (
        <div className="grid gap-1 text-sm">
          <div><b>{p.payload.name}</b>{p.payload.aliases?.length > 0 && <span className="hint">{t('common.aliasesPrefix')}{p.payload.aliases.join('、')}</span>}</div>
          <ul className="grid gap-1 pl-4 list-disc">
            {(p.payload.facts ?? []).map((f: any, i: number) => <li key={i}>{f.text}</li>)}
          </ul>
        </div>
      ) : p.kind === 'text-revision' ? (
        <>
          <div className="panel-wash p-2 mb-1.5 text-sm" style={{ textDecoration: 'line-through', opacity: 0.7 }}>{p.payload.anchor_quote}</div>
          <div className="text-sm whitespace-pre-wrap">{p.payload.replacement}</div>
        </>
      ) : (
        <div className="text-sm whitespace-pre-wrap">{p.payload.text}</div>
      )}

      {state === 'pending' && (
        <div className="flex gap-2 mt-2.5">
          <button className="btn-primary text-sm py-1.5" onClick={accept}>{t('common.accept')}</button>
          <button className="icon-btn" onClick={reject}>{t('common.reject')}</button>
        </div>
      )}
      {state === 'applied' && <p className="hint mt-2" style={{ color: 'var(--verd)' }}>{t('chat.appliedToast')}</p>}
      {state === 'rejected' && <p className="hint mt-2">{t('chat.rejectedToast')}</p>}
      {state === 'error' && <p className="hint mt-2" style={{ color: 'var(--danger)' }}>{t('chat.applyFailedPrefix')}{err}</p>}
    </div>
  );
}
