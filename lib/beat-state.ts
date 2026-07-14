// 拍字數／已入文狀態（2026-07-15）：純函式抽出，供 writer 頁算左側拍側欄「✓ 已入文」徽章與字數，
// 也供測試覆蓋 present/absent/empty-body 三態，不用真的跑 React。
// 只採信「payload.text 目前仍逐字存在於正文」的 applied text-append——正文被清空/改寫過的舊提案
// 不算數（2026-07-14 老爹「已入文還在」事故：清空正文後徽章沒跟著消失，即幽靈 7,309 字）。
//
// 2026-07-16 補洞：圈選修訂（text-revision，無 beat_no）改掉某拍部分文字後，該拍原本 base 文字
// 整段就對不上正文了，徽章跟著滅掉、按鈕退回「生成此拍」。修法＝沿修訂鏈演算——把序列中位於
// base 之後的每一筆 text-revision（不論有無 beat_no）依序套用在 base 文字上，錨句唯一命中才代表
// 「這筆修訂真的改到這個 base」，用演算後的文字去比對正文，取代原本的逐字原文比對。
// 呼叫端必須把 applied 依接受時間（`at`）升冪排序後再餵進來，序列順序才等於實際修訂順序。

export type AppliedProposalLike = {
  kind: string;
  payload?: { beat_no?: number; text?: string; replacement?: string; anchor_quote?: string };
};

export function computeWrittenBeats(
  applied: AppliedProposalLike[],
  bodyMd: string,
): { writtenBeats: Set<number>; beatChars: Map<number, number> } {
  const writtenBeats = new Set<number>();
  const beatChars = new Map<number, number>();
  applied.forEach((p, i) => {
    if (p.payload?.beat_no == null) return;
    // base 文字：append 的 text／revision 的 replacement——兩種 kind 都採信（2026-07-15 補洞：
    // 取代成功徽章反而消失）。
    const base = p.kind === 'text-append' ? p.payload.text : p.kind === 'text-revision' ? p.payload.replacement : undefined;
    if (!base) return;
    const no = p.payload.beat_no;

    // 演算：序列中位於本 base 之後的每筆 text-revision 依序試套用；anchor_quote 在目前演算結果中
    // 恰出現一次才算命中（跟 acceptProposal 的錨點唯一規則一致），出現 0 次或多次都跳過該筆——
    // 不屬於這個 base 的修訂，或已經找不到唯一落點（正文被別的改動弄糊了），都不強套。
    let evolved = base;
    for (let j = i + 1; j < applied.length; j++) {
      const rev = applied[j];
      if (rev.kind !== 'text-revision') continue;
      const anchor = rev.payload?.anchor_quote;
      const replacement = rev.payload?.replacement;
      if (!anchor || replacement == null) continue;
      const first = evolved.indexOf(anchor);
      if (first < 0 || evolved.indexOf(anchor, first + 1) >= 0) continue;
      evolved = evolved.slice(0, first) + replacement + evolved.slice(first + anchor.length);
    }

    if (!bodyMd.includes(evolved)) return; // 幽靈防護不變：演算後仍對不上正文＝不亮
    writtenBeats.add(no);
    beatChars.set(no, (beatChars.get(no) ?? 0) + evolved.length);
  });
  return { writtenBeats, beatChars };
}
