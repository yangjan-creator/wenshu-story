# 文樞 STORY

單人使用的全線上 AI 小說創作台 / A solo-author, browser-based AI novel writing platform. Next.js 15 + Postgres/pgvector + Gemini, deployed as a single Railway service.

每本書（project）都有自己的設定庫（人物/物件/勢力…卡＋原子事實）、章節大綱庫（卷→章→拍）與伏筆帳本；AI 逐拍生成正文，**一切 AI 產出先落「提案」，人接受才入文**——接受後系統自動用設定卡事實比對正文，矛盾要嘛擋下、要嘛開一張「事實已演進」的提案讓人審。

## 功能清單 / Features

- **篇幅計畫**：建書精靈輸入目標字數／每章字數／每卷佔比，程式反推章數/拍數配額。
- **設定庫**：8 種卡型（人物/物件/勢力/地點/術語/背景事件/鐵律/風格），內容以**原子事實條**為單位——可拖曳排序、掛標籤、設隱線閘（劇透保護）、看出處分級。
- **章節結構**：卷→章→拍三層，拖曳排序與插章不影響任何內部引用（全走 UUID，不吃顯示章號）；大綱確認閘門防止 AI 照舊表寫。
- **逐拍生成**：SSE 串流即時看字，圈選修訂、續接生成、取代重寫；每次生成自動跑一致性審查，矛盾清單直接顯示在提案卡上。
- **AI 對話框**：全站可用，白話下指令（拆章、插章、跨章重整、問答），意圖不明時反問而非亂猜。
- **提案匣治理**：AI 沒有任何直接寫入權；版本瀏覽器可對比任兩版、隨時還原（歷史永不覆寫）。
- **一致性審查 + 事實校準**：正文變動觸發證據漂移偵測；卡片可一鍵「校準」，AI 全書重新核對事實。
- **RAG 檢索**：向量 + 關鍵詞 + 標籤三路混合，設定卡/正文/參考文件三型配額分流。
- **伏筆帳本**：埋點/回收點狀態即時計算，孤兒伏筆自動標記。
- **匯出**：整書 Markdown 或含全表的 JSON 備份。

完整架構、API 目錄、生成管線與資料模型 → 見 [`docs/SYSTEM.md`](docs/SYSTEM.md)。

---

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
