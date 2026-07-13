# 文樞 STORY — AI 長篇小說創作系統

An AI-assisted long-form novel writing system: structured chapters, atomic fact cards, RAG-grounded generation, and a proposal-first workflow where AI never writes directly into your manuscript.

為百萬字長篇而生的線上寫作台：AI 的一切產出都是「提案」，經過事實比對、由作者拍板才入文。

## 核心概念

- **全提案制** — AI 產出（新寫、修訂、拆章、改設定卡）一律先進提案匣，作者接受才生效；接受前自動與設定卡比對。
- **原子事實卡** — 人物／物件／勢力／規則卡由一條條可獨立編修的「原子事實」組成，支援標籤橫切檢索、隱線閘（揭曉章之前不外洩）、出處分級與「已被取代」歷史鏈。
- **一致性審查站** — 每張提案自動對照出場角色的既定事實：矛盾標紅（硬闖需強制確認並留名）、劇情演進自動生成「更新事實」子提案附正文引句。
- **大綱閘門** — 章大綱（逐拍）未確認前不開放正文生成；改拍自動退回未確認。
- **結構穩定身分** — 章的顯示號由排序即時計算，插章／拖排不重編號；伏筆帳本、隱線引用一律綁章 ID，永不跑位。
- **RAG 檢索** — pgvector 向量＋關鍵詞＋標籤＋實體（卡名/別名）四路混合，增量索引。
- **版本快照** — 任何欄位變動存整章快照，任兩版可對比（行級 diff）、可全章還原；還原本身也是新版本，歷史永不被改寫。
- **串流生成** — 逐拍生成即時看字；意圖路由（小模型）自動判斷對話指令走哪條生成管線。

## 技術

Next.js 15（App Router）· PostgreSQL + pgvector · Google Gemini（生成／審查／embedding，模型可於後台設定頁切換）· zod 契約 · Vitest

## 起步

```bash
cp .env.example .env.local   # 填 DATABASE_URL、GEMINI_API_KEY、STORY_APP_TOKEN
docker compose -f docker-compose.dev.yml up -d   # 本地 Postgres（含 pgvector）
npm install
npm run migrate
npm run dev                   # http://localhost:3100
```

測試：

```bash
npm test
```

## 部署

任何支援 Node 的平台皆可（内建 Railway 設定檔）。`npm start` 會先跑 migrations 再啟動。
正式環境務必設定 `STORY_APP_TOKEN` 並關閉 `STORY_AUTH_OPEN`。

## License

MIT
