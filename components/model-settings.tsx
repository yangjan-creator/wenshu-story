'use client';
import { useEffect, useState } from 'react';

// 後台模型選擇（老爹 2026-07-12 拍）：主力（真正生成）＋小分類（調度/機械）各自可選。
// 讀取順序：本頁存的 settings > Railway env 預設。
const MAIN_OPTIONS = ['gemini-3.5-flash', 'gemini-3.5-pro', 'gemini-3-flash-preview', 'gemini-2.5-flash'];
const LITE_OPTIONS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3.5-flash'];
const CUSTOM = '__custom__';

function ModelPicker(props: {
  label: string;
  hint: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  const isCustom = !props.options.includes(props.value);
  const [customOn, setCustomOn] = useState(isCustom);
  useEffect(() => setCustomOn(!props.options.includes(props.value)), [props.value, props.options]);
  return (
    <div className="grid gap-1.5">
      <span className="label">{props.label}</span>
      <p className="hint">{props.hint}</p>
      <select
        className="input w-full"
        value={customOn ? CUSTOM : props.value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) setCustomOn(true);
          else {
            setCustomOn(false);
            props.onChange(e.target.value);
          }
        }}
      >
        {props.options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        <option value={CUSTOM}>自訂模型名…</option>
      </select>
      {customOn && (
        <input
          className="input w-full"
          value={props.value}
          placeholder="輸入完整模型名（例：gemini-4-flash）"
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </div>
  );
}

export default function ModelSettings() {
  const [main, setMain] = useState('');
  const [lite, setLite] = useState('');
  const [state, setState] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'error'>('loading');

  useEffect(() => {
    fetch('/api/settings/models')
      .then((r) => r.json())
      .then((j) => {
        setMain(j.data.main);
        setLite(j.data.lite);
        setState('idle');
      })
      .catch(() => setState('error'));
  }, []);

  async function save() {
    setState('saving');
    const r = await fetch('/api/settings/models', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ main, lite }),
    });
    setState(r.ok ? 'saved' : 'error');
    if (r.ok) setTimeout(() => setState('idle'), 1800);
  }

  if (state === 'loading') return <p className="hint">載入中…</p>;
  return (
    <div className="grid gap-6">
      <ModelPicker
        label="主力生成模型"
        hint="真正寫正文、排綱、審稿的模型——文筆與長上下文吃這顆"
        options={MAIN_OPTIONS}
        value={main}
        onChange={setMain}
      />
      <ModelPicker
        label="調度小模型"
        hint="小分類工作：意圖路由、tag 標註、機械比對——快而便宜"
        options={LITE_OPTIONS}
        value={lite}
        onChange={setLite}
      />
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={!main || !lite || state === 'saving'}>
          {state === 'saving' ? '儲存中…' : '儲存'}
        </button>
        {state === 'saved' && <span className="hint" style={{ color: 'var(--verd)' }}>✓ 已儲存，之後生成即用新模型</span>}
        {state === 'error' && <span className="hint" style={{ color: 'var(--danger)' }}>儲存失敗，再試一次</span>}
      </div>
    </div>
  );
}
