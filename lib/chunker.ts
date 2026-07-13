import { createHash } from 'node:crypto';
import { pool } from '@/lib/db';
import { CARD_TYPE_META } from '@/lib/card-colors';

// R-2 切塊：卡＝逐事實條（檢索精準到一條事實）；章＝段落塊 ~600 字；參考＝滑窗。
export type ChunkRow = {
  source_type: 'card' | 'chapter' | 'ref';
  source_id: string;
  chunk_no: number;
  text: string;
  hash: string;
  meta: any;
};

const sha = (t: string) => createHash('sha256').update(t).digest('hex');

export async function collectChunks(projectId: string): Promise<ChunkRow[]> {
  const rows: ChunkRow[] = [];

  // 卡：只有 canon 進索引（C-4）；每事實條一塊
  const facts = await pool.query(
    `select f.id as fact_id, f.text, f.tags, f.card_id, c.title, c.type
     from card_facts f join cards c on c.id=f.card_id
     where c.project_id=$1 and c.status='canon' and f.status='active'
     order by f.card_id, f.sort_key`,
    [projectId],
  );
  const perCard = new Map<string, number>();
  for (const f of facts.rows) {
    const no = (perCard.get(f.card_id) ?? 0) + 1;
    perCard.set(f.card_id, no);
    const label = CARD_TYPE_META[f.type]?.label ?? f.type;
    const text = `【${f.title}·${label}】${f.text}`;
    rows.push({
      source_type: 'card', source_id: f.card_id, chunk_no: no, text, hash: sha(text),
      meta: { fact_id: f.fact_id, tags: f.tags, card_title: f.title, card_type: f.type },
    });
  }

  // 章：正文按空行段落聚成 ~600 字塊；沒正文就索引大綱+拍（草稿以上；R-1）
  const chapters = await pool.query(
    `select *, row_number() over (order by sort_key)::int as display_no
     from chapters where project_id=$1 and status<>'archived' order by sort_key`,
    [projectId],
  );
  for (const ch of chapters.rows) {
    const head = `【第${ch.display_no}章 ${ch.title}】`;
    let no = 0;
    if (ch.body_md?.trim()) {
      let buf = '';
      const flush = () => {
        if (!buf.trim()) return;
        const text = head + buf.trim();
        rows.push({
          source_type: 'chapter', source_id: ch.id, chunk_no: ++no, text, hash: sha(text),
          meta: { display_no: ch.display_no, status: ch.status, title: ch.title },
        });
        buf = '';
      };
      for (const para of ch.body_md.split(/\n\s*\n/)) {
        buf += (buf ? '\n' : '') + para;
        if (buf.length >= 600) flush();
      }
      flush();
    } else if (ch.outline_md?.trim() || (ch.beats?.length ?? 0) > 0) {
      const beatsTxt = (ch.beats ?? []).map((b: any) => `${ch.display_no}-${b.no} ${b.summary}`).join('；');
      const text = `${head}大綱：${ch.outline_md ?? ''}${beatsTxt ? '｜拍：' + beatsTxt : ''}`;
      rows.push({
        source_type: 'chapter', source_id: ch.id, chunk_no: 1, text, hash: sha(text),
        meta: { display_no: ch.display_no, status: ch.status, title: ch.title, outline_only: true },
      });
    }
  }

  // 參考文件：~800 字滑窗（重疊 100）
  const refs = await pool.query(`select id, title, body from ref_docs where project_id=$1`, [projectId]);
  for (const rd of refs.rows) {
    let no = 0;
    for (let i = 0; i < rd.body.length; i += 700) {
      const text = `【參考·${rd.title}】` + rd.body.slice(i, i + 800);
      rows.push({
        source_type: 'ref', source_id: rd.id, chunk_no: ++no, text, hash: sha(text), meta: { title: rd.title },
      });
    }
  }
  return rows;
}
