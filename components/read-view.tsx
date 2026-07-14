'use client';
import { useState } from 'react';
import { useLang, useT } from '@/lib/i18n';
import { formatWanChars } from '@/lib/i18n/format';

// 閱讀視圖（純顯示）：左＝話目錄，右＝選中話正文。話由 lib/read-slices 伺服端算好傳入，此處只負責選取/呈現。

type SlicePart = { chapterId: string; chapterTitle: string; text: string };
type Slice = { no: number; chars: number; parts: SlicePart[] };

function sourceHint(parts: SlicePart[]): string {
  const titles = [...new Set(parts.map((p) => p.chapterTitle))];
  return titles.length > 1 ? `〈${titles[0]}〉…〈${titles[titles.length - 1]}〉` : `〈${titles[0]}〉`;
}

export default function ReadView({ slices }: { slices: Slice[] }) {
  const t = useT();
  const lang = useLang();
  const [selIdx, setSelIdx] = useState(0);

  if (slices.length === 0) {
    return <p className="hint">{t('readView.emptyHint')}</p>;
  }

  const sel = slices[selIdx];
  // 2026-07-14 老爹拍：要有合計——已完成章數（去重來源章）＋總字數＋話數
  const totalChars = slices.reduce((n, s) => n + s.chars, 0);
  const chapterCount = new Set(slices.flatMap((s) => s.parts.map((p) => p.chapterId))).size;

  return (
    <div className="grid gap-4">
      <div className="panel-wash p-3 flex items-center gap-4 text-sm">
        <span className="meta-num"><b style={{ color: 'var(--bronze)' }}>{chapterCount}</b>{t('readView.chaptersWithTextSuffix')}</span>
        <span className="meta-num">{t('readView.totalPrefix')}<b style={{ color: 'var(--bronze)' }}>{formatWanChars(totalChars, lang, 2).value}</b> {formatWanChars(totalChars, lang, 2).unit}</span>
        <span className="meta-num">{t('readView.splitIntoPrefix')}<b style={{ color: 'var(--bronze)' }}>{slices.length}</b>{t('readView.episodesSplitSuffix')}</span>
      </div>
    <div className="grid gap-6 lg:grid-cols-[260px_1fr] items-start">
      <aside className="panel-wash p-3 overflow-y-auto" style={{ maxHeight: '75vh' }}>
        <ul className="flex flex-col gap-1">
          {slices.map((s, i) => (
            <li key={s.no}>
              <button
                onClick={() => setSelIdx(i)}
                className="w-full text-left px-3 py-2 rounded-[var(--r-sm)]"
                style={
                  i === selIdx
                    ? { background: 'var(--verd)', color: 'var(--bg)' }
                    : { background: 'transparent', color: 'var(--ink)' }
                }
              >
                <div className="text-sm font-bold meta-num">{t('readView.sidebarEpisodeLine', { no: s.no, chars: s.chars })}</div>
                <div className="text-xs" style={{ color: i === selIdx ? 'var(--bg)' : 'var(--muted)', opacity: i === selIdx ? 0.85 : 1 }}>
                  {t('readView.sidebarSourcePrefix')}{sourceHint(s.parts)}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section>
        <h2 className="h-display text-xl mb-4 meta-num">
          {t('readView.episodeHeading', { no: sel.no, chars: sel.chars, source: sourceHint(sel.parts) })}
        </h2>
        <article className="panel p-8 text-[16px] leading-loose" style={{ fontFamily: 'var(--font-serif)' }}>
          {sel.parts.map((p, i) => (
            <div key={i} className="mb-6">
              {p.text.split('\n\n').map((para, j) => (
                <p key={j} className="mb-4 whitespace-pre-wrap">{para}</p>
              ))}
            </div>
          ))}
        </article>
        <div className="flex justify-between mt-6">
          <button
            className="btn-primary"
            disabled={selIdx === 0}
            style={selIdx === 0 ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
            onClick={() => setSelIdx((v) => v - 1)}
          >
            {t('readView.prevEpisode')}
          </button>
          <button
            className="btn-primary"
            disabled={selIdx === slices.length - 1}
            style={selIdx === slices.length - 1 ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
            onClick={() => setSelIdx((v) => v + 1)}
          >
            {t('readView.nextEpisode')}
          </button>
        </div>
      </section>
    </div>
    </div>
  );
}
