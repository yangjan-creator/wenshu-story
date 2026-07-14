'use client';
import { useEffect, useState } from 'react';
import { useLang, useT } from '@/lib/i18n';
import { formatCharCount } from '@/lib/i18n/format';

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
  const t = useT();
  const lang = useLang();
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
      setMsg(eps.length ? t('publish.previewCreatedPrefix', { n: eps.length }) : t('publish.previewEmpty'));
    } catch (e: any) {
      setMsg(t('publish.previewFailedPrefix') + e.message);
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
      setMsg(t('publish.publishedPrefix', { n: j.data.episodes.length }));
      await loadPublished();
    } catch (e: any) {
      setMsg(t('publish.publishFailedPrefix') + e.message);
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
          <h2 className="h-display text-xl">{t('publish.title')}</h2>
          <p className="hint mt-1">{t('publish.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <a className="btn-ghost" href={`/read/${projectId}`} target="_blank" rel="noreferrer">{t('publish.viewPublicLink')}</a>
          <button className="btn-primary" onClick={makePreview} disabled={busy}>{t('publish.previewButton')}</button>
        </div>
      </div>

      {msg && <p className="panel-wash p-3 text-sm">{msg}</p>}

      {published.length > 0 && (
        <div className="panel-wash p-4">
          <div className="label mb-2">{t('publish.publishedHeader')}</div>
          <div className="grid gap-1.5">
            {published.map((ep) => (
              <a key={ep.episode_no} href={`/read/${projectId}/${ep.episode_no}`} target="_blank" rel="noreferrer" className="publish-row">
                <span className="meta-num">{t('publish.episodeLabel', { n: ep.episode_no })}</span>
                <b>{ep.title}</b>
                <span className="hint meta-num">{formatCharCount(ep.body_md?.length ?? ep.chars ?? 0, lang)}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {preview.length > 0 && (
        <div className="grid gap-3">
          <div className="flex items-center justify-between">
            <div className="label">{t('publish.previewHeader')}</div>
            <button className="btn-primary" onClick={publish} disabled={busy || selected.size === 0}>
              {t('publish.publishSelectedButton', { n: selected.size })}
            </button>
          </div>
          {preview.map((ep) => (
            <article key={ep.episode_no} className="publish-episode">
              <label className="flex items-start gap-3">
                <input type="checkbox" checked={selected.has(ep.episode_no)} onChange={() => toggle(ep.episode_no)} className="mt-2" />
                <div className="grid gap-2 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tag-chip meta-num">{t('publish.episodeLabel', { n: ep.episode_no })}</span>
                    <span className="hint meta-num">{formatCharCount(ep.body_md.length, lang)}{t('publish.sourceChaptersCount', { n: ep.source_chapter_ids.length })}</span>
                  </div>
                  <input
                    className="input w-full font-bold"
                    value={ep.title}
                    onChange={(e) => patchTitle(ep.episode_no, e.target.value)}
                    aria-label={t('publish.episodeTitleAriaLabel', { n: ep.episode_no })}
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
