// SPEC P-5 篇幅計畫：程式反推配額（確定性計算＝程式管帳，AI 不參與）。
export type LengthPlanInput = {
  targetWords: number;
  wordsPerChapter: [number, number];
  beatsPerChapter: [number, number];
  volumes: { title: string; share: number }[];
};

export type LengthPlan = LengthPlanInput & {
  chaptersNeeded: number;
  beatsNeeded: number;
  wordsPerBeat: number;
  perVolume: { title: string; chapters: number }[];
};

export function deriveLengthPlan(input: LengthPlanInput): LengthPlan {
  const shareSum = input.volumes.reduce((s, v) => s + v.share, 0);
  if (Math.abs(shareSum - 1) > 1e-6) throw new Error(`volume share must sum to 1, got ${shareSum}`);
  const midWords = (input.wordsPerChapter[0] + input.wordsPerChapter[1]) / 2;
  const midBeats = (input.beatsPerChapter[0] + input.beatsPerChapter[1]) / 2;
  const chaptersNeeded = Math.round(input.targetWords / midWords);
  const beatsNeeded = Math.round(chaptersNeeded * midBeats);
  const wordsPerBeat = Math.round(midWords / midBeats);
  // 各卷配額：先取整、餘數給最後一卷（總和守恆）
  const perVolume = input.volumes.map((v) => ({ title: v.title, chapters: Math.floor(chaptersNeeded * v.share) }));
  const used = perVolume.reduce((s, v) => s + v.chapters, 0);
  perVolume[perVolume.length - 1].chapters += chaptersNeeded - used;
  return { ...input, chaptersNeeded, beatsNeeded, wordsPerBeat, perVolume };
}
