'use client';
import { useMemo, useState } from 'react';
import { deriveLengthPlan } from '@/lib/length-plan';
import { useT } from '@/lib/i18n';

// 建專案精靈第一關＝篇幅計畫（SPEC P-5「展開設定」）：即時反推配額。
export default function WizardForm() {
  const t = useT();
  const [name, setName] = useState('');
  const [targetWan, setTargetWan] = useState(100);
  const [vols, setVols] = useState([
    { title: t('wizard.defaultVolume1'), share: 0.33 },
    { title: t('wizard.defaultVolume2'), share: 0.33 },
    { title: t('wizard.defaultVolume3'), share: 0.34 },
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
        <span className="label">{t('wizard.bookNameLabel')}</span>
        <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>

      <label className="grid gap-1.5">
        <span className="label">{t('wizard.targetLengthLabel')}</span>
        <input
          type="number"
          min={1}
          className="input w-40 meta-num"
          value={targetWan}
          onChange={(e) => setTargetWan(+e.target.value)}
        />
        <span className="hint">{t('wizard.targetLengthHint')}</span>
      </label>

      <div className="grid gap-2">
        <span className="label">{t('wizard.volumeShareLabel')}</span>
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
          <div className="label mb-1" style={{ color: 'var(--bronze)' }}>{t('wizard.planHeader')}</div>
          {t('wizard.planAbout')}<b>{t('wizard.planChaptersBold', { n: plan.chaptersNeeded })}</b>
          {t('wizard.planMid')}<b>{t('wizard.planBeatsBold', { n: plan.beatsNeeded })}</b>
          {t('wizard.planTail', { n: plan.wordsPerBeat })}
          <br />
          {plan.perVolume.map((v) => t('wizard.perVolumeLine', { title: v.title, chapters: v.chapters })).join('｜')}
        </div>
      ) : (
        <p className="hint" style={{ color: 'var(--danger)' }}>{t('wizard.shareErrorHint')}</p>
      )}

      <button className="btn-primary" onClick={create} disabled={!name || !plan || busy}>
        {busy ? t('wizard.creatingButton') : t('wizard.createButton')}
      </button>
    </div>
  );
}
