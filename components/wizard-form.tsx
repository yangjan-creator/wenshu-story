'use client';
import { useMemo, useState } from 'react';
import { deriveLengthPlan } from '@/lib/length-plan';

// 建專案精靈第一關＝篇幅計畫（SPEC P-5「展開設定」）：即時反推配額。
export default function WizardForm() {
  const [name, setName] = useState('');
  const [targetWan, setTargetWan] = useState(100);
  const [vols, setVols] = useState([
    { title: '第一幕', share: 0.33 },
    { title: '第二幕', share: 0.33 },
    { title: '第三幕', share: 0.34 },
  ]);
  const [busy, setBusy] = useState(false);

  const plan = useMemo(() => {
    try {
      return deriveLengthPlan({
        targetWords: targetWan * 10000,
        wordsPerChapter: [2500, 3000],
        beatsPerChapter: [2, 3],
        volumes: vols,
      });
    } catch {
      return null;
    }
  }, [targetWan, vols]);

  async function create() {
    setBusy(true);
    const r = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        lengthPlan: {
          targetWords: targetWan * 10000,
          wordsPerChapter: [2500, 3000],
          beatsPerChapter: [2, 3],
          volumes: vols,
        },
      }),
    });
    setBusy(false);
    if (r.ok) location.href = '/projects';
  }

  function setVol(i: number, patch: Partial<{ title: string; share: number }>) {
    setVols(vols.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  }

  return (
    <div className="grid gap-6">
      <label className="grid gap-1.5">
        <span className="label">書名</span>
        <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>

      <label className="grid gap-1.5">
        <span className="label">目標長度（萬字）</span>
        <input
          type="number"
          min={1}
          className="input w-40 meta-num"
          value={targetWan}
          onChange={(e) => setTargetWan(+e.target.value)}
        />
        <span className="hint">章固定 2,500–3,000 字、每章 2–3 拍（可日後於展開設定調整）</span>
      </label>

      <div className="grid gap-2">
        <span className="label">卷／幕 佔比（總和＝1）</span>
        {vols.map((v, i) => (
          <div key={i} className="flex gap-2">
            <input className="input flex-1" value={v.title} onChange={(e) => setVol(i, { title: e.target.value })} />
            <input
              type="number"
              step={0.01}
              min={0.01}
              max={1}
              className="input w-28 meta-num"
              value={v.share}
              onChange={(e) => setVol(i, { share: +e.target.value })}
            />
          </div>
        ))}
      </div>

      {plan ? (
        <div className="panel-wash p-4 text-sm meta-num">
          <div className="label mb-1" style={{ color: 'var(--bronze)' }}>反推配額（程式算的，AI 不參與）</div>
          約 <b>{plan.chaptersNeeded} 章</b>（2,500–3,000 字/章）· <b>{plan.beatsNeeded} 拍</b> · 每拍 ≈ {plan.wordsPerBeat} 字
          <br />
          {plan.perVolume.map((v) => `${v.title} ${v.chapters} 章`).join('｜')}
        </div>
      ) : (
        <p className="hint" style={{ color: 'var(--danger)' }}>卷佔比總和須等於 1</p>
      )}

      <button className="btn-primary" onClick={create} disabled={!name || !plan || busy}>
        {busy ? '建立中…' : '建立這本書'}
      </button>
    </div>
  );
}
