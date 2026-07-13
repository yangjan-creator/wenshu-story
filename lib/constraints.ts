import { pool } from '@/lib/db';
import { getCardWithFacts } from '@/lib/repos/cards';
import type { Beat } from '@/lib/repos/chapters';

// SPEC_原子事實治理 §4：約束包共用實作——事實選取＋隱線判定，供 assembler（§7 設定卡層）
// 與 GET /api/chapters/:id/constraints 單一實作共用，不得兩份（§4 明文）。

export type Tier = 'decree' | 'anchored' | 'inferred' | 'placeholder';

/** §7 出處分級：evidence.kind → tier。既有存量 {"kind":"manual"} 視同 decree（不做資料搬遷）。 */
export function tierOf(evidence: any): Tier {
  const kind = evidence?.kind;
  if (kind === 'anchored') return 'anchored';
  if (kind === 'inferred') return 'inferred';
  if (kind === 'placeholder') return 'placeholder';
  return 'decree';
}

export type GatedFact = {
  factId: string; cardId: string; card: string; type: string;
  text: string; tags: string[]; tier: Tier;
  gated: boolean; revealAtTitle?: string; // gated=true 時才有 revealAtTitle
};

/** 條級隱線判定（沿 assembler 舊 revealMark 排序邏輯）：揭曉章排序在本章之後 → gated。 */
async function isGated(revealChapterId: string | null, curSortKey: string): Promise<{ gated: boolean; revealAtTitle?: string }> {
  if (!revealChapterId) return { gated: false };
  const r = await pool.query(`select sort_key, title from chapters where id=$1`, [revealChapterId]);
  if (!r.rows[0]) return { gated: false };
  if (parseFloat(r.rows[0].sort_key) > parseFloat(curSortKey))
    return { gated: true, revealAtTitle: r.rows[0].title || '後章' };
  return { gated: false };
}

/** 事實選取：cardIds 由呼叫端決定（assembler＝單拍 card_refs 前 5 張；constraints API＝全章拍聯集），
 * 只收 canon 卡的 active 事實條（getCardWithFacts 已濾）。cardIds 內重複只取第一次。 */
export async function selectFacts(cardIds: string[], curSortKey: string): Promise<GatedFact[]> {
  const out: GatedFact[] = [];
  const seen = new Set<string>();
  for (const cardId of cardIds) {
    if (seen.has(cardId)) continue;
    seen.add(cardId);
    const card = await getCardWithFacts(cardId);
    if (!card || card.status !== 'canon') continue;
    for (const f of card.facts) {
      const gate = await isGated(f.reveal_at_chapter_id, curSortKey);
      out.push({
        factId: f.id, cardId: card.id, card: card.title, type: card.type,
        text: f.text, tags: f.tags, tier: tierOf(f.evidence),
        gated: gate.gated, revealAtTitle: gate.revealAtTitle,
      });
    }
  }
  return out;
}

/** 本章所有拍 card_refs 聯集去重（供 GET constraints 用；單拍生成用 beat.card_refs 本身，不走這裡）。 */
export function unionCardRefs(beats: Beat[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const b of beats) for (const c of b.card_refs ?? []) {
    if (!seen.has(c)) { seen.add(c); out.push(c); }
  }
  return out;
}

/** 名字/別名比對取卡：canon 卡的 title 或任一 alias 以整串出現在任一 texts 內 → 命中。
 * 2026-07-12 事故修：審查站原本只認拍上明掛的 card_refs——人工/匯入的拍多半沒掛，
 * 導致 0 事實可比、違規句「不受寵」空手放行進真書（靠 revision 快照救回）。
 * 取卡基礎改為 refs ∪ 名字比對（含提案正文本身），與 RAG entity 頻道同一比對語意。 */
export async function matchCardsByName(projectId: string, texts: (string | null | undefined)[]): Promise<string[]> {
  const hay = texts.filter(Boolean).join('\n');
  if (!hay.trim()) return [];
  const rows = (
    await pool.query(`select id, title, aliases from cards where project_id=$1 and status='canon'`, [projectId])
  ).rows;
  return rows
    .filter((c: any) => [c.title, ...(c.aliases ?? [])].some((n: string) => n && hay.includes(n)))
    .map((c: any) => c.id);
}
