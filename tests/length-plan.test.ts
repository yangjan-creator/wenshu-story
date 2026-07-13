import { describe, it, expect } from 'vitest';
import { deriveLengthPlan } from '@/lib/length-plan';

describe('deriveLengthPlan（SPEC P-5：目標字數反推配額）', () => {
  it('100萬字/章2500-3000/每章2-3拍 → 章≈364、拍≈910、每拍≈1100字', () => {
    const p = deriveLengthPlan({
      targetWords: 1_000_000,
      wordsPerChapter: [2500, 3000],
      beatsPerChapter: [2, 3],
      volumes: [
        { title: '第一幕', share: 0.2 },
        { title: '第二幕', share: 0.3 },
        { title: '第三幕', share: 0.5 },
      ],
    });
    expect(p.chaptersNeeded).toBe(364); // 1,000,000 / 2750(中值) 取整
    expect(p.beatsNeeded).toBe(910); // 364 × 2.5 取整
    expect(p.wordsPerBeat).toBe(1100); // 2750 / 2.5
    expect(p.perVolume.map((v) => v.chapters)).toEqual([72, 109, 183]); // 取整+餘數給末卷、總和守恆
    expect(p.perVolume.reduce((s, v) => s + v.chapters, 0)).toBe(364);
  });

  it('占比總和不為 1 時丟錯', () => {
    expect(() =>
      deriveLengthPlan({
        targetWords: 1,
        wordsPerChapter: [2500, 3000],
        beatsPerChapter: [2, 3],
        volumes: [{ title: 'a', share: 0.5 }],
      }),
    ).toThrow(/share/);
  });
});
