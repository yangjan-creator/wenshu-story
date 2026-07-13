-- 005：原子事實治理（SPEC_原子事實治理_v1_2026-07-12 §11）
-- checks：一致性審查站（§5）結果 {findings,checkedAt,model,factUpdateProposalIds} 或 {error,checkedAt}。
-- superseded_by：fact-update 接受後舊事實指向取代它的新事實（§6）；status 加 'superseded' 值
-- （status 是 text 無 enum，免改型）。
alter table proposals add column checks jsonb;
alter table card_facts add column superseded_by uuid references card_facts(id);
