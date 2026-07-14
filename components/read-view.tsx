'use client';
import { useState } from 'react';

// 閱讀視圖（純顯示）：左＝話目錄，右＝選中話正文。話由 lib/read-slices 伺服端算好傳入，此處只負責選取/呈現。

type SlicePart = { chapterId: string; chapterTitle: string; text: string };
type Slice = { no: number; chars: number; parts: SlicePart[] };

function sourceHint(parts: SlicePart[]): string {
  const titles = [...new Set(parts.map((p) => p.chapterTitle))];
  return titles.length > 1 ? `〈${titles[0]}〉…〈${titles[titles.length - 1]}〉` : `〈${titles[0]}〉`;
}

export default function ReadView({ slices }: { slices: Slice[] }) {
  const [selIdx, setSelIdx] = useState(0);

  if (slices.length === 0) {
    return <p className="hint">還沒有已完成的正文</p>;
  }

  const sel = slices[selIdx];
  // 2026-07-14 老爹拍：要有合計——已完成章數（去重來源章）＋總字數＋話數
  const totalChars = slices.reduce((n, s) => n + s.chars, 0);
  const chapterCount = new Set(slices.flatMap((s) => s.parts.map((p) => p.chapterId))).size;

  return (
    <div className="grid gap-4">
      <div className="panel-wash p-3 flex items-center gap-4 text-sm">
        <span className="meta-num"><b style={{ color: 'var(--bronze)' }}>{chapterCount}</b> 章已有正文</span>
        <span className="meta-num">合計 <b style={{ color: 'var(--bronze)' }}>{(totalChars / 10000).toFixed(2)}</b> 萬字</span>
        <span className="meta-num">切成 <b style={{ color: 'var(--bronze)' }}>{slices.length}</b> 話</span>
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
                <div className="text-sm font-bold meta-num">第 {s.no} 話 · {s.chars} 字</div>
                <div className="text-xs" style={{ color: i === selIdx ? 'var(--bg)' : 'var(--muted)', opacity: i === selIdx ? 0.85 : 1 }}>
                  來源：{sourceHint(s.parts)}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section>
        <h2 className="h-display text-xl mb-4 meta-num">
          第 {sel.no} 話（約 {sel.chars} 字）· 來源{sourceHint(sel.parts)}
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
            ← 上一話
          </button>
          <button
            className="btn-primary"
            disabled={selIdx === slices.length - 1}
            style={selIdx === slices.length - 1 ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
            onClick={() => setSelIdx((v) => v + 1)}
          >
            下一話 →
          </button>
        </div>
      </section>
    </div>
    </div>
  );
}