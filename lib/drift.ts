import { pool } from '@/lib/db';

// SPEC_原子事實治理 §8 證據漂移偵測（純程式零模型費）：章 body_md 變動的 patch 成功後，
// 掃 evidence.kind='anchored' 且 evidence.chapterId=本章 的事實，quote 不再出現在新正文 →
// evidence.drifting=true；quote 重新出現 → drifting=false。由 lib/repos/chapters.ts
// patchChapter 單一呼叫點觸發（涵蓋手動 PATCH 與提案 applier 兩條路徑，不必兩份程式碼）。

export async function detectDrift(projectId: string, chapterId: string, newBodyMd: string): Promise<void> {
  const rows = (
    await pool.query(
      `select cf.id, cf.evidence from card_facts cf
       join cards c on c.id = cf.card_id
       where c.project_id=$1 and cf.status='active'
         and cf.evidence->>'kind'='anchored' and cf.evidence->>'chapterId'=$2`,
      [projectId, chapterId],
    )
  ).rows;
  for (const row of rows) {
    const quote: string = row.evidence?.quote ?? '';
    const stillThere = !!quote && newBodyMd.includes(quote);
    const wasDrifting = row.evidence?.drifting === true;
    if (!stillThere && !wasDrifting) {
      await pool.query(`update card_facts set evidence=jsonb_set(evidence,'{drifting}','true'::jsonb) where id=$1`, [row.id]);
    } else if (stillThere && wasDrifting) {
      await pool.query(`update card_facts set evidence=jsonb_set(evidence,'{drifting}','false'::jsonb) where id=$1`, [row.id]);
    }
  }
}
