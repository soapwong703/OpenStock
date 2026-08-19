Phase 1: Stage 2 condition

這套 **Stage 2 動能突破股票篩選器（Stage 2 Screener Plan）** 完全剔除低估值迷思，專注於「趨勢、動能與資金流向」，可直接套用於 Finviz 或 [OpenStock](http://localhost:3000/screener) 等篩選工具：

| 篩選範疇 | 設定指標 (Filter Parameter) | 門檻條件 (Criteria) | 篩選目的 / 邏輯 |
| --- | --- | --- | --- |
| **核心技術趨勢** | 均線排列 (MA Stack) | 現價 > 20MA > 50MA > 200MA | 確保短、中、長期趨勢完全一致向上 |
|  | 長期均線方向 | 200-Day MA 向上傾斜（維持至少 1 個月） | 確認股票處於真正的 Stage 2 主升段 |
|  | 相對強勢 (RS Rating) | RS $\ge 90$（最佳為 $\ge 95$） | 鎖定跑贏大市 90% 以上的市場領頭羊 |
|  | 距離 52 週高位 | 距離高位 5% 至 15% 以內 | 尋找接近或正在刷新新高的強勢股 |
| **價量行為** | 突破日成交量 | 成交量 $\ge$ 日均量 1.5 倍至 2 倍 | 確認機構資金（Smart Money）強勢進場 |
|  | 日常量能特徵 | 上漲增量、下跌縮量（VCP 特徵） | 確保回調時無恐慌性拋壓 |
|  | 流動性門檻 | 日均成交額 $\ge \$20\text{M}$（或 1 個月成交額 $\ge \$900\text{M}$） | 確保市場深度足夠，便於大資金進出 |
| **基本面催化劑** | 近期盈利增長 (EPS Growth) | 最近 1-2 季 YoY $> 20\%$（甚至 $> 40\%$） | 提供股價持續狂飆的業績基本面動力 |
|  | 近期營收增長 (Sales Growth) | 最近 1-2 季 YoY $> 15\%$ | 確保公司業務正在實質擴張 |
|  | 估值限制 (Valuation) | **不設限** (完全排除 P/E、P/S、P/B 限制) | 避免錯失溢價高但動能極強的爆升股 |
| **市場過濾** | 市值 (Market Cap) | $\ge \$2\text{B}$ | 避開容易被操縱的細價股及細市值股 |
|  | 波動率 (Beta) | $> 1.0$ | 確保股價具備高於大市的彈性與爆發力 |
|  | 大盤總體環境 | S&P 500 / Nasdaq 股價 $> 200\text{MA}$ | 順應大市趨勢，提高突破成功率 |

---

**執行與實戰流程**

* **Step 1（量化初篩）：** 每日或每週執行上述指標，過濾出約 10–30 隻候選標的。
* **Step 2（圖表形態複核）：** 觀察候選股是否出現 VCP（波動率收縮）、High Tight Flag（高位旗形）或突破後回測（Retest）等經典買入形態。
* **Step 3（觸發進場與風控）：** 僅在股價大成交量突破盤整區頸線或於 20MA/50MA 獲有效支撐時進場，並嚴格執行 5%–8% 硬性止蝕。

Phase 2: What the LLM Rating should looks for

LLM Agent 在完成硬性技術篩選（如 [OpenStock 篩選器](http://localhost:3000/screener) 的 Stage 2、MA 多頭排列、RS $\ge 95$ 等）後，主要負責進行**定性分析 (Qualitative Analysis)**、**新聞催化劑解讀**與**風險回報比 (Risk/Reward)** 的二次加權評估。

**LLM Agent 核心評分維度**

* **新聞與業績催化劑 (Catalyst & Sentiment Analysis) [權重 35%]**
* **正面加分：** 剛發布超預期季報（Earnings Beat）、上調全年指引、獲機構上調評級、取得重大新合約或處於熱門產業風口（如 AI、半導體）。
* **負面扣分：** 高管減持、監管調查、供應鏈中斷或利好盡出後的利淡隱憂。


* **圖表形態與進場位置 (Chart Pattern & Entry Quality) [權重 30%]**
* **高分設置：** 剛完成 VCP (波動率收縮) 形態突破、出現黃金交叉 (如 `GC-20/50`)，或於 20MA/50MA 獲支撐做關鍵回測（如 [FROG](https://www.google.com/search?q=http://localhost:3000/stocks/FROG) 的 Retest）。
* **扣分項目：** 股價已由突破點大幅拉升（Overextended，例如高於 20MA 超過 25%），追高風險極高。


* **相對強勢與行業領頭地位 (RS & Sector Leadership) [權重 20%]**
* **優先考慮：** RS 評分達 98–99 的絕對領頭羊（例如 [AEHR](https://www.google.com/search?q=http://localhost:3000/stocks/AEHR) 或 [IOVA](https://www.google.com/search?q=http://localhost:3000/stocks/IOVA)），且所屬板塊正處於資金淨流入狀態。
* **次要考慮：** 跟隨同業上漲的次級跟風股（Sympathy plays）。


* **流動性與防守止蝕位 (Liquidity & Risk Control) [權重 15%]**
* 評估當前波動率 (ATR/Beta) 是否允許設定合理的止蝕位 (5%–8% 以內)，且成交量足以讓大資金順暢進出。



---

**AI 信心評分等級標準 (Confidence Rating Matrix)**

| 信心評分等級 | 典型形態特徵 | 催化劑與新聞 | 建議操作策略 |
| --- | --- | --- | --- |
| **90% – 100%** (極高信心) | 剛大量突破關鍵頸線/VCP，RS $\ge 98$，貼近 20MA 或 52 週高位 | 近期有強勁業績或熱門產業催化劑 | 優先買入 / 設關鍵突破點止蝕 |
| **85% – 89%** (中高信心) | Stage 2 結構完整，正進行健康量縮回調或 20MA 回測 | 基本面良好，市場情緒中性偏好 | 觀察回測支撐，分段建倉 |
| **75% – 84%** (中等信心) | 股價已離均線過遠 (Overextended) 或接近上方強阻力 | 無新催化劑，主要靠板塊輪動帶動 | 暫不追高，等待下一次橫整整固 |
| **< 75%** (低信心/剔除) | 突破失敗 (False Breakout) 或成交量異常放大下跌 | 出現負面新聞或指引不佳 | 排除出觀察名單 |

---

**LLM Agent 實踐執行流程**

1. **數據接駁：** 讀取量化篩選清單（如 [OpenStock](http://localhost:3000/screener) 的 30 隻符合標的）。
2. **新聞擷取與語意分析：** 針對每隻股票抓取最新 24–48 小時財經新聞與研報，計算情緒得分。
3. **形態風險檢測：** 計算現價與 20MA / 52 週高位的距離，扣減「過度延伸」標的之分數。
4. **輸出加權分數：** 綜合生成如 [AEHR](https://www.google.com/search?q=http://localhost:3000/stocks/AEHR) (90%)、[MU](https://www.google.com/search?q=http://localhost:3000/stocks/MU) (95%) 等最終 AI 信心指數及一句話摘要評語。

Phase 3: How should the LLM Rate the stocks by structures

這是一套可以直接作為 **System Prompt** 或 Prompt Protocol 輸入給 LLM Agent 的結構化股票評估方法論，包含評分權重、一票否決機制與 JSON 輸出格式：

**LLM Agent 結構化評估協議 (Evaluation Protocol)**

**1. 評分維度與權重 (Scoring Rubric - 總分 100)**

* **催化劑與新聞情緒 (Catalyst & Sentiment) [權重 35%]**
* 季報超預期 (Earnings Beat) / 營收指引上調：+25 至 +35 分
* 處於熱門產業風口 / 機構上調評級：+15 至 +25 分
* 無特別新聞 / 消息面平淡：+5 至 +10 分
* 高管大幅減持 / 監管利淡：-15 至 -30 分


* **進場形態與位置 (Technical Entry Quality) [權重 30%]**
* 完成 VCP (波動率收縮) 突破 / 剛出現黃金交叉 (`GC-20/50`) / 20MA 健康回測：+20 至 +30 分
* 均線多頭排列但尚未突破：+10 至 +20 分
* 股價過度延伸 (Overextended，偏離 20MA > 20%)：-15 分


* **相對強勢與行業領頭 (RS & Sector Leadership) [權重 20%]**
* RS >= 98 且為板塊第一梯隊領頭羊：+18 至 +20 分
* RS 90 - 97：+10 至 +15 分


* **風控與流動性 (Risk & Liquidity) [權重 15%]**
* 距離 52 週高位 < 10% 且日均成交額 > $20M：+10 至 +15 分
* 波動率極高導致無法設定 < 8% 的合理止蝕位：-10 分



**2. 一票否決機制 (Red Flags - 評分直接降至 < 75% 並標註 AVOID)**

* **假突破 (False Breakout)：** 突破當天放量下挫並收長上影線。
* **基本面暴雷：** 最新財報大幅虧損或管理層下調年度營運指引。
* **監管與法律風險：** 涉及財務造假、遭監管機構調查或主要客戶流失。

**3. LLM Agent 結構化 JSON 輸出格式 (Output Schema)**

```json
{
  "symbol": "TICKER",
  "confidence_score": 92,
  "action_recommendation": "BUY_ON_BREAKOUT | WATCH_FOR_RETEST | AVOID",
  "score_breakdown": {
    "catalyst_score": 32,
    "technical_score": 28,
    "rs_leadership_score": 18,
    "risk_liquidity_score": 14
  },
  "key_catalyst": "簡短說明最新消息與業績催化劑",
  "entry_setup": "說明進場形態（例：VCP 突破 / 20MA 關鍵支撐回測）",
  "risk_control": {
    "stop_loss_price": 132.50,
    "stop_loss_pct": "-5.6%",
    "is_overextended": false
  },
  "reasoning_summary": "一句話總結給予此評級的核心邏輯"
}

```

Phase 4: Output the summarization for the stocks

LLM Agent 應採用「四段式精煉結構」生成情況摘要，以 3-4 句精簡文字覆蓋所有關鍵決策資訊：

**LLM 摘要四大核心要素**

* **現況與評級 (Rating & Status)：** 標的代號、AI 信心評分、當前 Stage 2 狀態（如：突破、回測、過度延伸）。
* **催化劑與板塊 (Catalyst & Sector)：** 最新業績/新聞動向、所屬板塊資金流向。
* **技術形態與位置 (Technical Setup)：** 相對強勢 (RS) 水平、關鍵均線位置（如 20MA/50MA）、距離 52 週高位距離。
* **執行與風控 (Action & Risk Control)：** 建議進場位、明確止蝕價位/百分比、是否過度延伸警告。

---

**標準摘要輸出模板 (Standard Summary Template)**

> **[TICKER] [評分%] - [操作建議 (如：強烈買入 / 等待回測 / 暫勿追高)]**
> * **動能與催化劑：** [最新業績/新聞催化劑]，帶動 [板塊名稱] 資金持續流入。
> * **技術面位置：** 現價處於 Stage 2 [突破 / VCP 收縮]，RS 高達 [RS分數]，距 52 週高位 [X%]，均線呈多頭排列。
> * **風控與策略：** 建議於 [進場區間] 建倉，止蝕位設於 $[止蝕價] ([-%])。[若偏離 20MA 過遠則提示等待拉回]。
> 
> 

---

**實戰範例 (參考 [OpenStock](http://localhost:3000/screener) 數據)**

**[AEHR](https://www.google.com/search?q=http://localhost:3000/stocks/AEHR) 90% 信心評級 — 強烈關注 (BUY ON BREAKOUT)**

* **動能與催化劑：** 半導體測試設備需求強勁，機構資金持續顯著流入。
* **技術面位置：** 完美 Stage 2 多頭排列（20MA $95.88 / 50MA $93.43），RS 高達 99，距 52 週高位僅 -4.8%，出現 `GC-20/50` 黃金交叉並完成放量突破。
* **風控與策略：** 形態結構完整且未偏離均線過遠，建議於 $140 突破點附近建倉，止蝕位嚴格設於 $132 (-6%)。
