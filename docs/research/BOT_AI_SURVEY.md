# Nghiên cứu bot cho game chiến thuật và cải thiện bot Boschtan (2026-12-05)

Tài liệu cho PO. Gồm: bot hiện tại chạy thế nào và yếu ở đâu (có số đo), các game và nghiên cứu khác làm
bot ra sao, những gì đã áp dụng vào nhánh này, kết quả đo, và hướng đi tiếp theo.

## 1. Tóm tắt

- **Bot cũ yếu thật, có số đo:** bot "Khó" cũ thắng **29%** khi gặp 3 bot "Vừa" (chia đều là 25%), tức gần
  như không hơn gì "Vừa". Nguyên nhân: mọi mức (trừ "Siêu khó") dùng chung một bộ luật cố định, mức khó chỉ
  giảm phần "nhiễu ngẫu nhiên". Bot không có kế hoạch dài hạn: nó gom bài cho công trình *thiếu ít lá nhất*,
  không tính mình sản xuất được gì, đổi được với tỉ lệ nào, nên hay ôm bài chờ thứ mình không sản xuất
  ("sa lầy") và mất trung bình **5 lá/ván** khi bị 7.
- **Cách các game khác làm:** có 4 trường phái: (1) luật + **kế hoạch theo thời gian xây** (JSettlers),
  (2) **hàm đánh giá thế cờ** + tìm kiếm nông (Catanatron), (3) **Monte Carlo / MCTS** chơi thử nhiều
  tương lai (Szita và cộng sự, ISMCTS), (4) học máy (RL, mạng nơ-ron). Các game thương mại (Civilization,
  Total War) thì nhấn mạnh: bot phải **vui và có cá tính**, không chỉ thắng.
- **Đã làm:** bot mới tính **"bao lâu nữa xây được"** cho từng mục tiêu (ý tưởng của JSettlers), lên kế hoạch
  **đường đi nhiều bước** và né chỗ đối thủ tới trước, **robber nhắm người dẫn đầu**, bỏ bài khi bị 7 sao cho
  ít thiệt nhất, đổi bài theo lợi ích thật, đổi 2:1 khi cần, và **6 tính cách** (Thợ xây, Đại gia, Tướng quân,
  Thương nhân, Vua đường, Cân bằng) hiện ngay dưới tên bot. Mức **"Khó" giờ cũng suy nghĩ trước** (tìm kiếm Monte
  Carlo trong khoảng 1/4 thời gian của "Siêu khó").
- **Kết quả (1 bot mới đấu với 3 bot "Khó" cũ, chia đều = 25%):** bot luật mới 29%, **"Khó" mới như trong
  game 41%**, "Siêu khó" mới 37,5-43% tùy thời gian suy nghĩ. "Siêu khó" chưa mạnh hơn "Khó" một cách rõ ràng:
  đó là việc tiếp theo (mục 6).

## 2. Bot hiện tại (trước khi sửa)

Mã: `packages/engine/src/bot/`. Bot chỉ thấy `PlayerView` của chính nó (không gian lận: không thấy bài đối
thủ, thứ tự bộ thẻ hay hạt giống xúc xắc). Có 4 mức:

| Mức | Cách chơi |
|---|---|
| Dễ / Vừa / Khó | `heuristic.ts`: chấm điểm từng nước đi hợp lệ theo luật cố định, đi nước điểm cao nhất. Các mức chỉ khác nhau ở độ nhiễu (6 / 1.5 / 0.2) và độ chịu đổi bài. |
| Siêu khó | `search.ts`: lấy 8 nước tốt nhất theo luật, mỗi nước chơi thử hàng trăm lần 2 vòng tới (đoán ngẫu nhiên bài ẩn của đối thủ), chọn nước có kết quả trung bình tốt nhất. |

Số đo (công cụ `pnpm --filter @hexgame/engine arena`, mỗi dòng là 400 ván 4 người, bàn cơ bản):

| Trận | Tỉ lệ thắng của bot đầu tiên | Chia đều |
|---|---|---|
| Khó cũ vs 3 Vừa | 29% | 25% |
| Siêu khó (200 ms) vs 3 Khó cũ | 35% (60 ván) | 25% |

Điểm yếu thấy được khi đọc mã và log ván:

1. **Mục tiêu tham lam:** chọn công trình "thiếu ít lá nhất", không quan tâm mình có sản xuất loại thiếu hay
   không, có cảng hay không. Ví dụ: thiếu 1 đá nhưng không có mỏ đá và không có cảng thì vẫn "chờ đá" nhiều
   vòng, ôm bài và bị 7 lấy mất nửa tay.
2. **Đường đi chỉ nhìn 1-2 cạnh:** không thấy vị trí đẹp cách 3 cạnh, không biết đối thủ đang tới gần hơn.
3. **Robber:** chỉ cộng nhẹ điểm của nạn nhân, không ưu tiên chặn người sắp thắng.
4. **Đổi bài:** chỉ đề nghị đổi 1-1, chấp nhận theo giá trị từng lá chứ không theo việc trao đổi có giúp xây
   nhanh hơn hay không.
5. **Đơn điệu:** mọi bot cùng mức chơi y hệt nhau (cùng luật, cùng trọng số).

## 3. Các tựa game và nghiên cứu khác làm bot thế nào

### 3.1. JSettlers: bot theo kế hoạch và "thời gian xây"

JSettlers là bản Catan mã nguồn mở viết bằng Java, được giới nghiên cứu dùng làm chuẩn so sánh. Bot của nó
(luận án của R. Thomas, 2003: *Real-time Decision Making for Adversarial Environments Using a Plan-based
Heuristic*) không chấm từng nước rời rạc mà **lập kế hoạch**: với mỗi công trình có thể xây, nó ước tính *bao
nhiêu lượt nữa* mới đủ bài, dựa trên sản lượng hiện có và tỉ lệ đổi qua cảng ("building speed estimate"),
rồi chọn kế hoạch đưa nó tới 10 điểm nhanh nhất. Các nghiên cứu sau (Guhe & Lascarides, Dobre & Lascarides)
dùng bot này làm đối thủ chuẩn; chỉ riêng việc cải thiện cách đổi bài đã giúp bot sửa đổi thắng **43%** khi
gặp 3 bot JSettlers gốc.

**Bài học:** chọn mục tiêu theo *giá trị chia cho thời gian chờ*, không phải theo "thiếu ít lá nhất".

### 3.2. Catanatron: hàm đánh giá thế cờ + tìm kiếm nông

Catanatron là bản Catan viết bằng Python, rất nhanh, có nhiều bot. Theo tài liệu của dự án, bot mạnh nhất
là **Alpha-Beta độ sâu 2** với một **hàm đánh giá viết tay** (điểm, sản lượng, độ đa dạng tài nguyên, số chỗ
xây được, đường dài, quân hiệp sĩ, phạt khi cầm quá 7 lá...). Bản "ValueFunction" chỉ nhìn 1 nước đã rất
mạnh. Tác giả cũng kể đã thử học hàm đánh giá bằng mạng nơ-ron nhưng vẫn thua hàm viết tay. Năm 2025 một nhóm
nghiên cứu cho các agent LLM đấu với Catanatron: agent chơi theo kiểu hỏi LLM từng lượt thua xa; chỉ agent
tự viết lại code bot mới thắng được bot Alpha-Beta (54%).

**Bài học:** một hàm đánh giá tốt + nhìn trước 1-2 nước đã đủ mạnh; học máy không tự động hơn luật tốt.

### 3.3. Monte Carlo và MCTS

- **Szita, Chaslot, Spronck (2009), "Monte-Carlo Tree Search in Settlers of Catan":** MCTS (họ thuật toán
  từng thành công với cờ vây) áp dụng cho Catan nhiều người, có xúc xắc; agent đạt sức mạnh đáng kể trước bot
  luật (bản thí nghiệm bỏ phần đổi bài và coi thông tin là công khai).
- **Cowling, Powley, Whitehouse (2012), ISMCTS:** với game có thông tin ẩn (bài trên tay đối thủ), thay vì
  tìm trên từng "thế giới đoán" riêng lẻ (determinization, cách bot "Siêu khó" của ta đang làm), cây tìm kiếm
  được dựng trên *tập thông tin*. Cách này tránh lỗi "chiến lược ghép" (mỗi thế giới đoán gợi ý một nước khác
  nhau) và chia ngân sách tính toán tốt hơn.
- **Dobre & Lascarides:** MCTS có xét niềm tin (belief) về bài ẩn, cộng thêm sở thích học từ dữ liệu người
  chơi thật để định hướng cây tìm kiếm; đây là agent học trực tuyến đầu tiên chơi được toàn bộ luật Catan
  (kể cả đổi bài).

**Bài học:** tìm kiếm "chơi thử tương lai" là cách tăng sức mạnh hiệu quả nhất; chất lượng của chính sách
chơi thử và nước ứng viên quyết định chất lượng tìm kiếm.

### 3.4. Học máy (Reinforcement Learning, mạng nơ-ron)

- **Gendre & Kaneko (2020):** mạng nơ-ron "cross-dimensional" giúp RL trên Catan tốt lên nhiều.
- **Driss & Cazenave, "Deep Catan":** MCTS thuần sau 10.000 lần mô phỏng vẫn chưa tốt; họ huấn luyện mạng
  đánh giá giá trị cục bộ từ các ván MCTS tự chơi, rồi Expert Iteration để cải thiện tiếp.

**Bài học:** hướng này mạnh nhưng tốn công huấn luyện (GPU, hàng triệu ván), khó giải thích và khó chỉnh cá
tính. Hợp làm bước sau, khi đã có hàm đánh giá và mô phỏng nhanh (ta đã có `sim/`).

### 3.5. Game thương mại: bot phải vui, có cá tính

- **Total War:** nhà phát triển nói nhiệm vụ của AI là *giải trí* hơn là thắng, khác với AI học thuật.
- **Civilization:** mỗi lãnh đạo AI có "personality flavors" (thiên về quân sự, mở rộng, khoa học...) và
  thiên hướng ngoại giao. Civ V bị chê vì các lãnh đạo chơi na ná nhau; Civ VI được khen vì lãnh đạo khác
  biệt rõ. Bài "Personality parameters" trên Game Developer đề xuất cùng một bộ máy AI với các tệp tham số
  tính cách khác nhau.
- **Nguyên tắc chung:** người chơi thích bị thử thách nhưng không thích thua liên tục; bot có thể "khai thác
  được" theo cách hợp với chủ đề game; bot ăn gian chỉ chấp nhận được nếu người chơi không nhận ra hoặc
  được báo trước (bot của ta **không ăn gian**).

## 4. Đã áp dụng gì vào Boschtan

Mã: `packages/engine/src/bot/plan.ts` (mới) và `heuristic.ts`, `index.ts`.

| Thay đổi | Lấy ý tưởng từ | Chi tiết |
|---|---|---|
| Chọn mục tiêu theo thời gian xây | JSettlers | `etaRounds`: số vòng tới khi đủ bài, tính cả sản lượng (mỗi vòng mọi người đều tung xúc xắc) và tỉ lệ đổi qua ngân hàng/cảng. Mục tiêu = giá trị ÷ (thời gian + 1). Không còn "chờ đá" khi không có đá; nếu dư bài thì đổi hoặc mua thẻ. |
| Kế hoạch đường nhiều bước | JSettlers, người chơi giỏi | Tìm đường (BFS) tới 4 cạnh; mỗi vị trí trống được chấm theo giá trị, khoảng cách và **ai tới trước** (đối thủ gần hơn thì giảm mạnh). Khi hết chỗ xây, bot gom bài cho cả "đường + nhà" như một kế hoạch. |
| Chọn chỗ đặt nhà tốt hơn | Kinh nghiệm người chơi | Tài nguyên hiếm trên bàn có giá trị cao hơn; thưởng cặp **gỗ+gạch** (mở rộng) và **lúa+đá** (thành phố, thẻ); trừ nhẹ khi trùng số. |
| Robber và cướp bài nhắm người dẫn | Catanatron, người chơi giỏi | Mức đe dọa = điểm công khai + đoán điểm ẩn (số thẻ chưa lật) + tay to; tăng mạnh khi đối thủ còn ≤ 2,5 điểm là thắng. |
| Bỏ bài khi bị 7 | Hàm đánh giá | Bỏ từng lá sao cho phần còn lại gần các công trình nhất. Khi cầm quá 7 lá cuối lượt: ưu tiên mua thẻ hoặc đổi sang lá cần sau này. |
| Đổi bài với người | Guhe & Lascarides | Chấp nhận khi trao đổi giúp mình xây nhanh hơn, trừ khi giúp người dẫn đầu; tự đề nghị 1-1 hoặc 2-1 (khi vẫn rẻ hơn ngân hàng/cảng). |
| 6 tính cách | Civilization | Cân bằng, Thợ xây (nhà, đường), Đại gia (thành phố), Tướng quân (thẻ hiệp sĩ, robber gắt), Thương nhân (đổi bài nhiều), Vua đường (đường dài). Chọn cố định theo bàn + ghế; hiện ngay dưới tên bot trên bàn chơi. Đo được: tính cách không làm bot yếu đi (28,0% khi ép mọi bot "Cân bằng" so với 28,2% khi để ngẫu nhiên). |
| "Khó" cũng suy nghĩ | MCTS | Trong game (server và chơi cùng máy), "Khó" dùng tìm kiếm Monte Carlo với 1/4 thời gian của "Siêu khó" (mặc định 375 ms mỗi quyết định). "Dễ" và "Vừa" vẫn dùng luật, trả lời ngay. |

Công cụ đo mới:

- `fuzz/baseline/heuristic-v1.ts`: bản sao bot "Khó" trước khi sửa, dùng làm thước đo cố định (`legacy`
  trong arena), ví dụ `pnpm --filter @hexgame/engine arena 100 hard,legacy,legacy,legacy`.
- `fuzz/botStats.ts`: thống kê trung bình mỗi loại bot (nhà, thành phố, đường, thẻ, đổi bài, số lá bị bỏ
  khi 7...).

## 5. Kết quả đo

Mọi trận: 4 người, bàn cơ bản, ghế xoay vòng mỗi ván, chia đều = 25%.

| Bot (ghế 1) vs 3 bot "Khó" cũ | Số ván | Thắng |
|---|---|---|
| Khó cũ (theo định nghĩa) | — | 25% |
| Khó mới, chỉ luật (`botAct`, arena `hard`) | 600 | 29% |
| **Khó mới như trong game** (tìm kiếm 375 ms) | 100 | **41%** |
| Siêu khó mới (tìm kiếm 200 ms) | 100 | 43% |
| Siêu khó mới như trong game (1500 ms) | 120 | 37,5% |

Thống kê một bot "Khó" mới (luật) so với "Khó" cũ, trung bình mỗi ván (80 ván):

| | Điểm cuối ván | Thành phố | Thẻ mua | Lá bỏ khi 7 | Lượt xây thành phố đầu |
|---|---|---|---|---|---|
| Khó cũ | 6,9 | 1,1 | 2,6 | 5,1 | 51 |
| Khó mới | 7,6 | 1,9 | 4,7 | 4,4-4,6 | 41 |

Bot mới lên thành phố sớm hơn 10 lượt, đánh hiệp sĩ nhiều hơn (giữ "quân đội lớn nhất" 44% số ván so với 8%).
Bot mới xây ít nhà mới hơn (1,7 so với 2,6); thử tăng giá trị nhà/đường không giúp thắng nhiều hơn.

**Lưu ý thẳng thắn:** với bot mới, tăng thời gian suy nghĩ từ 0,2-0,4 giây lên 1,5 giây **không** cho thấy mạnh
hơn (37,5% so với 41-43%; chênh lệch nằm trong sai số của 100-120 ván). Tức là hiện "Siêu khó" chỉ ngang "Khó"
mới; muốn "Siêu khó" mạnh hơn hẳn thì phải sửa hàm đánh giá và chính sách chơi thử của tìm kiếm (mục 6, ý 2-3).
Bản trước (PLAN.md, 2026-11) thì thời gian càng dài càng mạnh, vì khi đó luật chọn ứng viên yếu hơn nên tìm
kiếm sửa được nhiều hơn. Trong ván mở rộng (Strongholds, Tidelands, Highlands) tìm kiếm không chạy (thông tin
ẩn của bản mở rộng chưa được mô phỏng), nên "Khó" và "Siêu khó" đều chơi bằng luật mới.

Mỗi lần đo 400 ván có sai số khoảng ±2 điểm phần trăm; 100 ván khoảng ±4-5 điểm. Các thử nghiệm tham số
(giá trị nhà, đường, thành phố, thẻ; nhìn trước 1, 2 hay 3 vòng) đều nằm trong sai số nên giữ cấu hình hiện
tại (nhìn trước 2 vòng).

## 6. Hướng đi tiếp theo (đề xuất, theo thứ tự lợi ích / công sức)

1. **Chơi thử với người thật** ở cả 4 mức và ghi nhận xét: bot có còn "sa lầy" không, đổi bài có khó chịu
   không, tính cách có thấy rõ không. Có thể chỉnh `SEARCH_TIME_SHARE` (độ khó của "Khó") và các hệ số tính
   cách trong `plan.ts`.
2. **Hàm đánh giá kiểu Catanatron cho tìm kiếm:** thay `evaluate()` trong `search.ts` bằng hàm có sản lượng
   theo độ đa dạng, cảng, số chỗ xây được, thời gian tới công trình kế tiếp. Chỉnh trọng số bằng tự đấu
   (arena) theo kiểu tối ưu tiến hóa (CMA-ES), mỗi bước 400+ ván.
3. **ISMCTS thay cho Monte Carlo phẳng:** cây tìm kiếm cho cả chuỗi nước trong một lượt (đổi, rồi xây, rồi
   mua thẻ) thay vì quyết từng nước rời.
4. **Theo dõi bài đối thủ** từ log công khai (sản lượng theo xúc xắc, lá bỏ, trao đổi) để đoán chính xác hơn
   khi dùng thẻ độc quyền và khi đoán bài trong tìm kiếm.
5. **Cho bot "nói chuyện":** dòng chat ngắn theo tính cách (khi bị cướp, khi từ chối đổi với người dẫn đầu,
   khi sắp thắng), giúp ván chơi có không khí hơn mà không đổi sức mạnh.
6. **Độ khó thích nghi (tùy chọn):** nếu người chơi thua nhiều ván liên tiếp thì giảm nhẹ thời gian suy nghĩ
   của bot, và ngược lại; phải báo rõ cho người chơi biết.
7. **Học máy (về sau):** dùng `sim/` để tự chơi hàng triệu ván, học hàm đánh giá (như Deep Catan) rồi dùng
   làm lá trong tìm kiếm.

## Nguồn

- Catanatron (B. Collazo): [README/leaderboard (PyPI)](https://pypi.org/project/catanatron/3.1.2),
  [5 Ways NOT to Build a Catan AI](https://medium.com/@bcollazo2010/5-ways-not-to-build-a-catan-ai-e01bc491af17)
- [Agents of Change: Self-Evolving LLM Agents for Strategic Planning (2025)](https://arxiv.org/abs/2506.04651)
- [Szita, Chaslot, Spronck, Monte-Carlo Tree Search in Settlers of Catan (ACG 2009)](https://link.springer.com/doi/10.1007/978-3-642-12993-3_3)
- [Cowling, Powley, Whitehouse, Information Set Monte Carlo Tree Search (2012)](https://eprints.whiterose.ac.uk/75048)
- [Dobre & Lascarides, POMCP with Human Preferences in Settlers of Catan (AAAI)](https://cdn.aaai.org/ojs/13014/13014-52-16531-1-2-20201228.pdf),
  [mã MCTS của họ](https://github.com/sorinMD/MCTS)
- Guhe & Lascarides, mô hình niềm tin và đổi bài trong Catan: [core.ac.uk](https://core.ac.uk/download/43714282.pdf)
- [Gendre & Kaneko, Playing Catan with Cross-dimensional Neural Network (2020)](https://arxiv.org/abs/2008.07079)
- [Driss & Cazenave, Deep Catan](https://www.lamsade.dauphine.fr/~cazenave/papers/DeepCatan.pdf)
- [Evolvers of Catan (Carleton, 2021) – cải thiện ước tính của bot JSettlers](https://cs.carleton.edu/cs_comps/2021/game-ai/Final-Results/Evolvers-of-Catan-Website/files/Evolvers-of-Catan-Presentation-Slides.pdf)
- [How Total War AI is evolving to be more fun](https://totalwar.com/?p=13725)
- [Personality Parameters: Flexibly and Extensibly Providing a Variety of AI Opponents' Behaviors (Game Developer)](https://gamedeveloper.com/design/personality-parameters-flexibly-and-extensibly-providing-a-variety-of-ai-opponents-behaviors)
- [Making AI Fun: When Good Enough Is Good Enough (Tuts+)](https://code.tutsplus.com/making-ai-fun-when-good-enough-is-good-enough--cms-23460a)
- [Vox Populi diplomacy guides (Civ V: personality flavors)](https://forums.civfanatics.com/threads/vox-populi-diplomacy-guides.683886/latest)
