'use client';
import { useEffect, useState } from 'react';

type Episode = {
  id?: string;
  episode_no: number;
  title: string;
  body_md: string;
  source_chapter_ids: string[];
  chars?: number;
  updated_at?: string;
};

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error?.message ?? String(r.status));
  return j;
}

export default function PublishPanel({ projectId }: { projectId: string }) {
  const [preview, setPreview] = useState<Episode[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [published, setPublished] = useState<Episode[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function loadPublished() {
    const j = await api(`/api/projects/${projectId}/publications`);
    setPublished(j.data ?? []);
  }

  useEffect(() => { loadPublished().catch(() => {}); }, [projectId]);

  async function makePreview() {
    setBusy(true);
    setMsg('');
    try {
      const j = await api(`/api/projects/${projectId}/publish-preview`, { method: 'POST' });
      const eps = j.data.episodes ?? [];
      setPreview(eps);
      setSelected(new Set(eps.map((ep: Episode) => ep.episode_no)));
      setMsg(eps.length ? `已切出 ${eps.length} 話，確認後可發佈。` : '目前沒有可發佈的正文。');
    } catch (e: any) {
      setMsg('建立預覽失敗：' + e.message);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    const episodes = preview.filter((ep) => selected.has(ep.episode_no));
    if (episodes.length === 0) return;
    setBusy(true);
    setMsg('');
    try {
      const j = await api(`/api/projects/${projectId}/publish`, { method: 'POST', body: JSON.stringify({ episodes }) });
      setMsg(`已發佈 ${j.data.episodes.length} 話。公開書頁可以讀了。`);
      await loadPublished();
    } catch (e: any) {
      setMsg('發佈失敗：' + e.message);
    } finally {
      setBusy(false);
    }
  }

  function toggle(no: number) {
    const next = new Set(selected);
    if (next.has(no)) next.delete(no);
    else next.add(no);
    setSelected(next);
  }

  function patchTitle(no: number, title: string) {
    setPreview((eps) => eps.map((ep) => (ep.episode_no === no ? { ...ep, title } : ep)));
  }

  return (
    <section className="panel p-5 grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="h-display text-xl">公開發佈</h2>
          <p className="hint mt-1">發佈會凍結正文快照；之後修改寫作台不會改動已公開話。</p>
        </div>
        <div className="flex gap-2">
          <a className="btn-ghost" href={`/read/${projectId}`} target="_blank" rel="noreferrer">看公開書頁</a>
          <button className="btn-primary" onClick={makePreview} disabled={busy}>建立發佈預覽</button>
        </div>
      </div>

      {msg && <p className="panel-wash p-3 text-sm">{msg}</p>}

      {published.length > 0 && (
        <div className="panel-wash p-4">
          <div className="label mb-2">已發佈</div>
          <div className="grid gap-1.5">
            {published.map((ep) => (
              <a key={ep.episode_no} href={`/read/${projectId}/${ep.episode_no}`} target="_blank" rel="noreferrer" className="publish-row">
                <span className="meta-num">第 {ep.episode_no} 話</span>
                <b>{ep.title}</b>
                <span className="hint meta-num">{ep.body_md?.length?.toLocaleString('zh-TW') ?? ep.chars?.toLocaleString('zh-TW')} 字</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {preview.length > 0 && (
        <div className="grid gap-3">
          <div className="flex items-center justify-between">
            <div className="label">本次預覽</div>
            <button className="btn-primary" onClick={publish} disabled={busy || selected.size === 0}>
              發佈勾選的 {selected.size} 話
            </button>
          </div>
          {preview.map((ep) => (
            <article key={ep.episode_no} className="publish-episode">
              <label className="flex items-start gap-3">
                <input type="checkbox" checked={selected.has(ep.episode_no)} onChange={() => toggle(ep.episode_no)} className="mt-2" />
                <div className="grid gap-2 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tag-chip meta-num">第 {ep.episode_no} 話</span>
                    <span className="hint meta-num">{ep.body_md.length.toLocaleString('zh-TW')} 字 · 來源章 {ep.source_chapter_ids.length}</span>
                  </div>
                  <input
                    className="input w-full font-bold"
                    value={ep.title}
                    onChange={(e) => patchTitle(ep.episode_no, e.target.value)}
                    aria-label={`第 ${ep.episode_no} 話標題`}
                  />
                  <p className="publish-excerpt">{ep.body_md.slice(0, 180)}{ep.body_md.length > 180 ? '…' : ''}</p>
                </div>
              </label>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
