# Khảo sát map 3D và hướng phát triển (nhánh `improve-3d-map`, 2026-12-04)

Tài liệu cho PO. Gồm: map 3D hiện tại được làm thế nào, các vấn đề thấy được khi chơi thử, cách các game
khác làm map, và lộ trình đề xuất. Ảnh trong `docs/research/3d-map/` được chụp từ bản build của `dev`
(commit 5b320cf), màn hình 1440x900 và điện thoại 390x844, dùng các replay trong `packages/e2e/fixtures/`.

## 1. Tóm tắt

- Map "3D" hiện tại thực chất là **2.5D**: bàn cờ vẫn là tranh 2D (SVG + ảnh vẽ tay `.webp`) được CSS
  nghiêng/xoay trong phối cảnh, chỉ có **quân cờ** là model 3D thật (three.js). Cách này rẻ, chắc, click
  2D/3D giống hệt nhau. Board Game Arena cũng làm 3D đúng theo cách này.
- Điểm yếu lớn nhất: **mặt bàn mỏng như tờ giấy**. Ô không có độ dày, núi/rừng không nhô lên, biển và đảo
  nằm cùng một mặt phẳng. Quân cờ 3D bằng nhựa đứng trên một bức tranh phẳng nên hai phong cách lệch nhau.
  Khi xoay bàn, **số trên token bị nghiêng hoặc lộn ngược** (6 và 9 dễ nhầm). Ánh sáng của quân cờ không
  xoay theo bàn.
- Đề xuất: làm theo 3 giai đoạn.
  1. **Sửa nhanh** trên kiến trúc hiện tại (khoảng 1 tuần): token luôn đứng thẳng, bước xoay 60°, ánh
     sáng và bóng xoay theo bàn, tự canh zoom trên điện thoại, mờ dần về phía chân trời.
  2. **Địa hình 3D thật** trong three.js: ô lục giác có độ dày (vẫn dùng tranh hiện có làm mặt trên),
     biển hạ thấp hơn, sóng vỗ quanh đảo. Mẹo quan trọng: **giữ mặt trên của ô đất ở đúng mặt phẳng
     hiện tại**, nhờ vậy toàn bộ phần click, highlight và e2e không phải viết lại.
  3. **Diorama**: cây, đá, cừu, lúa làm bằng Forma (cùng pipeline với quân cờ), thêm chuyển động nền nhẹ.
     Có nút tắt bớt hiệu ứng.
- Nguyên tắc rút ra từ các game khác: **dễ đọc trước, đẹp sau**. Bản console của Catan có map 3D động và
  nhiều góc camera nhưng bị chê là "khó thấy nhà, đường và kẻ cướp". Bàn 2D hiện có vẫn giữ làm "chế độ
  chiến lược", giống Strategic View của Civ VI.

## 2. Hiện trạng: map 3D đang được làm thế nào

| Lớp (dưới lên trên) | Là gì | File |
|---|---|---|
| SVG nền `.board-svg-base` | biển (pattern ảnh), lớp cát làm khe giữa ô, ô đất (ảnh `art2d/terrain/*.webp`), vòng biển, token số, bến cảng | `board/Board.tsx`, `HexTile.tsx`, `Token.tsx`, `Harbor.tsx` |
| Canvas WebGL `.board-3d` | quân cờ 3D (`.glb` từ Forma), bóng mờ dưới chân, hiệu ứng rơi xuống | `board/pieces3d/Pieces3D.tsx` |
| SVG trên `.board-svg` | highlight, vùng click, huy hiệu | `Board.tsx`, `Highlights.tsx` |
| Canvas `.board-3d-ghost` | quân xem trước khi rê chuột | `Pieces3D.tsx` |

- Hai lớp SVG nhận `rotateX(tilt) rotateZ(spin) scale(1.25)` dưới `perspective: 1600px`
  (`board/projection.ts`). Camera three.js được dựng để khớp chính xác với phối cảnh CSS, nhờ vậy model
  đứng đúng chỗ của quân 2D.
- Camera: nghiêng mặc định 40°, cho phép từ 10° đến 62°. Xoay tự do bằng kéo chuột, hoặc 45° mỗi lần bấm
  nút. Cuộn chuột để zoom, Shift + kéo để dời bàn; trên màn hình cảm ứng thì xoay bằng hai ngón.
- Ánh sáng: một đèn trời (hemisphere) và một đèn hướng, **cố định theo màn hình** (từ trên-trái). Mỗi quân
  có viền mực (vỏ mặt sau) và bóng tròn mờ dưới chân, không có bóng đổ theo hướng đèn.
- three.js là chunk lazy 570 KB (147 KB gzip), chỉ tải khi bật 3D. Không có WebGL thì tự về 2D.

**Điểm mạnh nên giữ:** 2D và 3D dùng chung một hệ toạ độ và một bộ vùng click; quân 2D vẫn nằm trong DOM
(cho tooltip và test); model được build lại từ script Forma; có fallback 2D; chỉ vẽ lại khi có thay đổi
(không chạy vòng lặp liên tục).

## 3. Khảo sát: những gì thấy được

| Ảnh | |
|---|---|
| ![mặc định 40°](3d-map/01-default-40deg.jpg) | **Mặc định (nghiêng 40°).** Nhìn tổng thể đẹp và rõ. Quân cờ đọc tốt nhờ có viền mực. |
| ![nghiêng 62°](3d-map/02-tilt-62deg.jpg) | **Nghiêng tối đa 62°.** Bàn trông như một tấm poster đặt trên mặt nước: không có độ dày, không có cạnh, không có chân trời. Hàng ô xa bị ép dẹt và số khó đọc. |
| ![xoay 180°](3d-map/03-spin-180.jpg) | **Xoay 180°.** Mọi số, tỉ lệ cảng ("2:1") và icon đều lộn ngược; **6 và 9 dễ nhầm**. Đường nằm dọc theo hướng nhìn trông giống cột đứng. |
| ![zoom gần](3d-map/04-zoom-close.jpg) | **Zoom gần sau khi xoay 45°.** Lộ rõ mặt tranh phẳng: núi, rừng, ruộng là ảnh chụp từ trên xuống, không nhô lên. Token méo thành elip và chữ nghiêng. |
| ![Tidelands](3d-map/05-tidelands.jpg) | **Tidelands (map lớn).** Biển bên trong map được vẽ thành từng ô có khe cát như ô đất, nên đảo không tách khỏi biển. Hình dạng các đảo khó đọc. |
| ![điện thoại](3d-map/06-phone.jpg) | **Điện thoại 390 px.** Hệ số zoom 3D cố định là 1.25, nên các bến cảng ở rìa trái/phải bị cắt (đảo vẫn nằm vừa: 26..364 px). |

Danh sách vấn đề, xếp theo mức ảnh hưởng:

1. **Không có độ dày và độ cao.** Ô đất, vòng biển và biển ngoài nằm trên cùng một mặt phẳng, nên khi
   nghiêng mạnh thì cảm giác 3D biến mất. Các bản Catan vật lý (3D Edition, khung biển) và mọi game 4X
   đều dựa vào chênh cao giữa đất và nước để đảo "nổi" lên.
2. **Hai phong cách lệch nhau.** Quân cờ là khối nhựa 3D, còn địa hình là tranh vẽ phối cảnh từ trên
   xuống. Càng nghiêng và zoom gần thì càng lộ.
3. **Chữ trên token và cảng xoay theo bàn.** Ở 90° chữ nằm ngang, ở 180° chữ lộn ngược. Ghi chú từ thời bàn 3D cũ
   (`docs/HANDOFF.md` mục 5, ý 3) cũng đã nêu "emblems are small at full-board zoom".
4. **Ánh sáng không khớp với bàn.** Đèn của quân cờ cố định theo màn hình, nhưng tranh ô có sẵn bóng vẽ
   và bóng của ô (`drop-shadow` trong SVG) lại xoay theo bàn. Xoay 180° thì hai nguồn sáng ngược nhau.
   Không có bóng đổ nên quân như "dán" lên bàn, và đường nằm dọc hướng nhìn trông như cột.
5. **Không có môi trường.** Biển là ảnh tĩnh lặp lại, không có chân trời, sương hay chuyển động. Catan VR
   và bản console lấy bầu không khí từ chính phần này.
6. **Biển trên map lớn (Tidelands) bị chia ô.** Khe cát đều nhau giữa các ô biển biến map thành một bàn
   lưới.
7. **Điện thoại:** zoom 3D cố định (`ZOOM_3D = 1.25` trong `Board.tsx`) không tính theo khung hình thật.
8. **Bước xoay 45°** không khớp với đối xứng 60° của lưới lục giác. Ở các góc 45°, 135°… lưới bị lệch và
   cạnh ô không song song với màn hình.
9. **Ảnh QA cũ.** `docs/qa/screenshots/pieces3d*.png` vẫn là bàn phẳng chưa nghiêng (chụp trước PR #21),
   cần chạy lại e2e để cập nhật.

Hiệu năng (đo bằng headless Chromium với GL phần mềm, nên chỉ để so sánh tương đối): xoay bàn Tidelands
cho median 16.7 ms/frame ở cả 2D và 3D, và 33 ms khi giả lập CPU chậm 4 lần, cũng như nhau ở cả hai chế độ.
Lớp 3D hiện tại không làm chậm thêm. Vẫn cần đo lại trên một điện thoại Android tầm trung thật trước giai
đoạn 2.

## 4. Đối chiếu với các game khác

Trích theo kết quả tìm kiếm (bài review, phỏng vấn, tài liệu dev). Máy này không mở trực tiếp được các
trang đó nên chưa đọc toàn văn.

| Game / tham khảo | Cách làm map | Bài học cho Boschtan |
|---|---|---|
| **CATAN 3D Edition** (bản vật lý, 2021) | 19 ô địa hình đắp nổi và sơn tay theo mẫu điêu khắc của Klaus Teuber, có 6 khung biển | Đây là "đích" về cảm giác. Review chê token và kẻ cướp nằm "lộn xộn" trên địa hình nhô cao, đường và nhà dễ trượt. **Phải chừa khoảng phẳng** ở tâm ô (chỗ token) và ở đỉnh/cạnh (chỗ nhà, đường). |
| **CATAN Console Edition** (2023) | Map 3D động trên biển động, nhiều góc camera, zoom gần thấy người làm ruộng | Được khen về không khí. Bị chê "hầu như không thấy nhà và đường", "map quá chi tiết nên khó thấy nhà, đường, kẻ cướp". **Trang trí không được lấn khả năng đọc**; camera điện ảnh chỉ nên là tuỳ chọn. |
| **Catan Universe** | Bàn minh hoạ, gần như phẳng | Bàn phẳng vẫn được khen là đúng chất board game. Chơi trên điện thoại khó thao tác, nên **mobile cần camera đơn giản**. |
| **Catan VR** (Experiment 7) | Bàn đặt trong một căn phòng, nhìn thấy đảo Catan qua cửa sổ; lúa đung đưa, mây trôi qua núi | Môi trường quanh bàn và **chuyển động nền nhẹ** tạo cảm giác ấm áp. Đặt UI sai chỗ trong 3D sẽ che mất bàn. |
| **Dorfromantik** | Ô lục giác như diorama nhỏ, lấy cảm hứng từ board game, tranh ấn tượng và đồ chơi gỗ | Họ làm **bảng quy chuẩn phong cách** (hình khối, tỉ lệ, ánh sáng) từ rất sớm, lấy tối giản và dễ đọc làm trụ cột. Quân cờ Forma của mình đã có chất "đồ chơi gỗ", nên địa hình nên đi theo đúng hướng đó. |
| **Civilization VI** | Thế giới 3D, thêm Strategic View 2D để chuyển qua lại | Người chơi phàn nàn khó nhận ra đồi và địa hình trong 3D, nên dùng 2D để nhìn cho rõ và để máy yếu chạy mượt. **Giữ nút 2D** làm chế độ chiến lược, như mình đang có. |
| **Board Game Arena** (chế độ 3D) | CSS `rotateX`/`rotateZ` trên vùng chơi, đúng như mình đang làm | Tài liệu của họ: "không phải 3D thật", và 3D chỉ là tuỳ chọn, giao diện phải tối ưu cho 2D trước. Bản 3D của mình hiện đang ở mức này; muốn vượt lên thì phải có địa hình thật. |
| **three.js hex map** (crempp/threejs-hex-map), Red Blob Games "Hex 3D", diễn đàn three.js | Ô có đồi, núi, sông, bờ biển theo texture atlas; một `InstancedMesh` cho mỗi loại ô; Red Blob so sánh "mặt phẳng + vách" với "heightmap" | Dạng **lăng trụ phẳng mặt trên + vách** hợp với board game (mặt trên phẳng nên vẫn đặt quân được). Vài trăm ô và vài nghìn đạo cụ instanced vẫn nằm xa giới hạn GPU. |
| **Nước stylized** (Codrops, three.js forum) | Shader nước hoạt hình, vẽ bọt sóng ở chỗ vật cản chạm nước | Bọt sóng quanh đảo làm được bằng một texture khoảng cách tính sẵn từ map hex, không cần depth buffer. |

## 5. Các hướng phát triển

### Hướng A: giữ 2.5D, đánh bóng (rủi ro thấp, làm ngay được)

| # | Việc | Ở đâu | Cỡ |
|---|---|---|---|
| A1 | Token số, huy hiệu cảng, icon hàng hoá **xoay ngược theo `spin`** để luôn đứng thẳng, và to lên một chút khi nghiêng nhiều | `Token.tsx`, `Harbor.tsx`, `HexTile.tsx` (badge), lấy `spin`/`tilt` từ context của Board | S |
| A2 | Bước xoay **60°** thay cho 45°. Thêm "góc nhìn theo ghế": mỗi người chơi online mặc định nhìn từ phía mình | `SPIN_STEP` trong `Board.tsx` | S |
| A3 | **Đèn xoay theo bàn** (nhân hướng đèn với `boardQ`) để khớp với bóng đã vẽ trong tranh. Thêm bóng đổ theo hướng đèn: bóng mờ kéo dài hoặc `ShadowMaterial` trên mặt phẳng bàn. Đường dọc hướng nhìn sẽ hết giống cột | `Pieces3D.tsx` | S–M |
| A4 | **Tự canh zoom 3D** theo hình chiếu thật của bàn (chiếu khung bàn qua `boardToScreen`, tìm hệ số vừa khung) thay cho hằng số 1.25. Sửa lỗi cảng bị cắt trên điện thoại | `Board.tsx`, `projection.ts` | S |
| A5 | **Chân trời**: lớp gradient/sương mờ phía xa, đậm dần theo `tilt`; biển trôi rất chậm (tắt khi `prefers-reduced-motion`) | CSS + `Board.tsx` | S |
| A6 | Tidelands: ô biển trong map **bỏ khe cát**, hoà vào biển nền, để đảo tách khỏi nước | `HexTile.tsx` (SeaTile), lớp cát trong `Board.tsx` | S |
| A7 | Chạy lại e2e để cập nhật ảnh QA 3D | `packages/e2e` | S |

Hướng A không tạo được độ dày và độ cao, vì tranh SVG là một mặt phẳng. Có một mẹo là hạ biển xuống bằng
`translateZ` rồi để three.js vẽ vách đảo, nhưng cách này dễ lỗi ở các vịnh lõm của Tidelands. Không nên đi
sâu theo mẹo này.

### Hướng B: địa hình 3D thật trong three.js (đề xuất chính)

- Mỗi ô đất là **một lăng trụ lục giác vát cạnh**, dày khoảng 0.12 `SIZE`, mặt trên **dán đúng tranh
  `.webp` hiện có**. Không cần vẽ lại art mà vẫn có ngay độ dày, vách ô, khe giữa ô và bóng thật.
- **Giữ mặt trên của ô đất ở đúng mặt phẳng z = 0 như bây giờ.** Biển và vách nằm dưới (z < 0), quân cờ và
  đạo cụ nằm trên (giống hiện nay). Khi đó lớp SVG trên (highlight, vùng click) và toàn bộ
  `projection.ts`, e2e, phần kéo-thả vẫn đúng mà không phải sửa. Đây là lý do nên đi tiếp từ kiến trúc
  hiện tại thay vì đập đi làm lại bằng raycast.
- **Biển** là một mặt nước three.js thấp hơn đất, có shader nước stylized (texture trôi, gợn sáng nhẹ) và
  **vòng bọt sóng quanh bờ**. Bọt lấy từ một texture khoảng cách sinh từ map hex, sinh một lần mỗi map.
  Biển trong map Tidelands thành nước thật, không còn chia ô.
- **Vòng biển hoặc khung bàn**: có thể làm thành khung gỗ như bàn Catan vật lý, cảng đặt trên khung.
- **Token** thành đồng xu có độ dày, chữ luôn quay về phía người xem (vẽ bằng `CanvasTexture` từ chính code
  vẽ token hiện tại). Cảng thành phao nổi; `docs/UI.md` đã mô tả ý này ("3D: buoy + floating icon/ratio").
- **Một canvas cho cả địa hình và quân cờ**, không thêm context WebGL mới. Lớp SVG nền chỉ còn làm
  fallback 2D.
- **Ánh sáng thống nhất** từ một đèn gắn với bàn, có bóng đổ thật (shadow map 1024 cho mặt bàn, tuỳ chọn
  chất lượng).
- Cỡ: M–L. Nên làm prototype trước sau cờ `?terrain3d=1`, chỉ cho map cơ bản, rồi mới mở rộng sang
  Tidelands và Highlands.

### Hướng C: diorama và môi trường (sau B, thiên về art)

- Đạo cụ địa hình **làm bằng Forma** (`tools/forma`), cùng quy tắc vát cạnh và viền mực với quân cờ:
  rừng (3–5 cây thông), núi đá (2–3 đỉnh), đồi đất sét (lò gạch), đồng cỏ (cừu), ruộng (luống lúa), sa
  mạc (đụn cát), mỏ vàng, rừng rậm… Vẽ bằng `InstancedMesh`. Đạo cụ chỉ đặt ở **vành giữa** của ô; tâm ô
  (token) và 6 đỉnh, 6 cạnh (chỗ đặt nhà, đường) để trống, theo bài học từ 3D Edition.
- Thay dần các ký hiệu placeholder (◆ ? ⌂ 🪶 🌿 🐟 🌴 trong `HexTile.tsx`) bằng đạo cụ 3D. Làm cách này
  rẻ hơn chờ tranh Tripo cho từng loại địa hình mới.
- Chuyển động nền nhẹ: sóng, bóng mây trôi qua bàn, cừu thỉnh thoảng quay đầu, ô vừa sản xuất loé sáng khi
  gieo xúc xắc (`docs/HANDOFF.md` cũng đã gợi ý hoạt ảnh xúc xắc và tài nguyên bay về tay).
- **Cài đặt chất lượng**: Tắt (2D) / Gọn (A) / Đầy đủ (B+C). Tự hạ mức khi FPS thấp. Tôn trọng
  `prefers-reduced-motion`.
- Xa hơn (tuỳ chọn): bàn gỗ trong một căn phòng như Catan VR, camera điện ảnh cho sự kiện lớn (kẻ cướp,
  con đường dài nhất). Tất cả đều tắt được.

## 6. Lộ trình đề xuất

| Giai đoạn | Nội dung | Kết quả đo được |
|---|---|---|
| **1. Sửa nhanh** | A1–A7 | Ở mọi góc xoay, số luôn đọc được và đứng thẳng; trên điện thoại 390 px không cảng nào bị cắt; đèn và bóng khớp với tranh |
| **2. Prototype địa hình** | B, chỉ map cơ bản, sau cờ `?terrain3d=1` | Có ô dày, biển thấp, bọt sóng; e2e hiện có vẫn qua mà không sửa test; frame time trên điện thoại tầm trung ≤ 33 ms |
| **3. Hoàn thiện B** | Tidelands, Highlands, khung bàn, token và cảng 3D, gộp thành một canvas | Bật làm mặc định; bỏ lớp SVG nền khỏi chế độ 3D |
| **4. Diorama** | C: bảng quy chuẩn phong cách trước, sau đó làm đạo cụ Forma và chuyển động nền | Có cài đặt chất lượng; nhìn ảnh chụp màn hình vẫn nhận ra được từng quân (kiểm tra tay) |

Tiêu chí "dễ đọc" cần giữ suốt các giai đoạn (đề xuất đưa vào e2e): ở góc nhìn mặc định trên 1440x900,
token cao ít nhất khoảng 28 px và nhà cao ít nhất khoảng 18 px; trên 390x844 thì cả map (kể cả cảng) nằm
trong màn hình; đổi qua lại 2D/3D không đổi vùng click.

## 7. Cần PO quyết

1. Có đi theo hướng B (địa hình 3D thật) không, hay chỉ làm giai đoạn 1 rồi dừng ở mức 2.5D?
2. Phong cách địa hình: **"đồ chơi gỗ" khớp với quân Forma** (đề xuất), hay giữ tranh vẽ tay và chỉ thêm
   độ dày?
3. Vòng biển quanh đảo: giữ là nước (có cảng), hay đổi thành **khung bàn** như bản vật lý?
4. 3D có tiếp tục là mặc định trên điện thoại không, hay điện thoại mặc định 2D (giống Civ VI và BGA: 2D
   trước)?
5. Bắt đầu bằng giai đoạn 1 ngay trên nhánh này được không?

## 8. Đã làm trên nhánh này (2026-12-04)

PO duyệt làm cả 3 giai đoạn. Các câu hỏi ở mục 7 lấy theo đề xuất: phong cách đồ chơi gỗ, vòng biển vẫn là
nước có cảng, 3D vẫn mặc định trên điện thoại, góc nhìn theo ghế chỉ áp dụng khi chơi online.

| Giai đoạn | Đã làm | File chính |
|---|---|---|
| 1. Sửa nhanh | Token số, huy hiệu cảng, nhãn và badge luôn đứng thẳng và đọc được ở mọi góc xoay (`upright`). Nút xoay bước 60°, khi chơi online mỗi ghế nhìn từ phía mình (`seatSpin`). Đèn gắn theo bàn, quân cờ đổ bóng thật lên mặt bàn. Zoom 3D tự canh theo hình chiếu của cả map kèm vòng biển, nên trên điện thoại 390 px không cảng nào bị cắt. Có lớp mờ chân trời đậm dần theo độ nghiêng | `board/orient.tsx`, `Board.tsx`, `projection.ts` (`fitZoom`), `pieces3d/Pieces3D.tsx`, `table/GameTable.tsx` |
| 2–3. Địa hình 3D | Đảo được vẽ bằng three.js trong một canvas nằm **dưới** lớp SVG: ô đất là lăng trụ lục giác vát cạnh (mặt trên dán đúng tranh `.webp`), đặt trên nền cát. Biển thấp hơn, có shader nước (hai lớp texture trôi, vùng nước nông sáng dần về phía bờ, bọt sóng quanh bờ). Áp dụng cho map cơ bản, Strongholds, Tidelands (biển trong map thành nước thật) và Highlands. Mặt trên ô đất nằm đúng mặt phẳng SVG, nên click, highlight và e2e cũ chạy nguyên. Thuyền nổi ở mực nước biển | `pieces3d/Terrain3D.tsx`, `pieces3d/terrainGeom.ts`, `pieces3d/frame.ts` |
| 4. Diorama | 5 loại đạo cụ là mô hình Tripo (`models/props/tripo/`): thông, cừu, bó lúa, tảng đá, chồng gạch. Bản Forma cũ vẫn giữ trong `tools/forma/props/`. Ô sa mạc để trống. Chúng được vẽ bằng `InstancedMesh` ở vành giữa của ô, vị trí cố định theo toạ độ ô. Đạo cụ nào vướng quân cờ (nhà, đường, kẻ cướp, xe hàng...) thì tự ẩn đi. Đạo cụ đổ bóng lên ô. Có bóng mây trôi chậm. Trong menu có mục **"Chi tiết bàn 3D: đầy đủ / gọn nhẹ"**; mức gọn nhẹ là bàn 2.5D của giai đoạn 1 | `pieces3d/props.ts`, `table/TopBar.tsx`, `pieces3d/mode.ts` |

Tự hạ cấp: máy không có WebGL thì dùng bàn gọn nhẹ. Máy không giữ nổi chuyển động (khung hình trung vị trên
55 ms) thì nước và mây đứng yên. Khi bật `prefers-reduced-motion` thì cũng không có chuyển động. Trong e2e có
thêm test `terrain board` và ảnh `docs/qa/screenshots/board3d-terrain.png`.

Thử nghiệm Tripo (PO 2026-12-04): dùng prompt chữ tạo ảnh một con cừu, rồi đưa ảnh đó cho Tripo image-to-3D.
File GLB Tripo trả về chỉ có hình khối, không có màu hay texture, và nặng 1,9 triệu tam giác (46 MB). Em đã
giảm còn khoảng 5 nghìn tam giác bằng glTF-Transform và meshoptimizer, tự tô màu theo vùng (lông kem, mặt và
chân xám đậm), rồi đưa về cùng cỡ với đạo cụ Forma. Bản thử này nặng 138 KB, nay đã thay bằng bản có texture bên dưới.
Ảnh so sánh: `docs/research/3d-map/07-sheep-forma-vs-tripo.jpg`.

Sau đó PO gửi bản GLB có texture: 5 triệu tam giác, 139 MB, gồm ảnh màu, normal map và roughness. Em thử
nguyên bản, không giảm tam giác. File này không đưa vào git vì GitHub chặn file trên 100 MB.
Đo trên máy ảo không có GPU: bộ nhớ JS lên 441 MB,
mỗi khung hình mất tới 8 giây, trang gần như đơ (bản Forma chỉ 14 MB và khoảng 6 khung/giây trên cùng máy).
Bản giảm còn 10 nghìn tam giác vẫn giữ texture và normal map (1,7 MB, tốc độ như Forma).
Nhìn trong bàn, bản này không khác bản nguyên bản. Cái làm con cừu đẹp hơn là texture, không phải số tam giác.
Ảnh: `docs/research/3d-map/08-sheep-tripo-full.jpg`.

Kết quả (PO 2026-12-04): PO chọn dùng Tripo cho cả 5 loại (thông, bó lúa, tảng đá, cừu, chồng gạch), bỏ hẳn cây tán tròn (ảnh tạo ra
cứ bị dẹt như miếng gỗ cắt hình), và để trống ô sa mạc. Rừng rậm và vườn cây dùng cây thông nhuộm màu. Script
`tools/art/tripo-prop.mjs` xử lý file GLB Tripo: giảm còn 5–8 nghìn tam giác, chỉ giữ ảnh màu 512 px (bỏ normal
map và roughness vì đạo cụ vẽ bằng vật liệu Lambert), đặt đứng trên mặt đất đúng cỡ, rồi nén toạ độ. Mỗi file
còn 130–185 KB. Quy trình và các prompt ở `tools/art/README.md`. Muốn so với bản
Forma cũ thì mở game với `?props=forma`. Ảnh so sánh: `docs/research/3d-map/09-props-forma-vs-tripo.jpg` và `10-bricks-forma-vs-tripo.jpg`.

Kinh đô mới (PO 2026-12-04, theo file `metropolis.glb` PO gửi): kinh đô không còn là con tốt vàng đứng trên nóc
thành phố, mà là một cái cổng hình chữ H úp lên thành phố: hai trụ vuông mái chóp nhọn, nối bằng một cây cầu, bên
dưới là lối đi. Dựng lại bằng Forma cho mượt: mọi cạnh bo tròn cùng bán kính với thành phố (cả cạnh chóp và đỉnh
chóp), mỗi trụ là một khối loft từ các hình chữ nhật bo góc. Cổng bắc ngang qua cánh thấp của thành phố (PO): cánh
thấp chui qua lối đi vừa khít, cầu tựa lên nó, một trụ đứng trước và một trụ đứng sau; khối nhà cao vẫn lộ ra nên
thấy màu người chơi. Trụ rộng bằng khối nhà cao, mặt cầu ngang mái hiên nhà cao; cổng mỏng hơn file gốc 15% (PO),
hai đầu cánh thấp ló ra hai bên. Khi thành phố có cả tường thành thì tường thành dời ra đứng trước cổng.
Cả cổng theo màu nhánh (Thương mại vàng đất, Chính sự xám xanh, Học thuật xanh lá, như xúc xắc sự kiện). File:
`tools/forma/pieces/capital.forma`; file gốc của PO để ngoài git ở `data/raw/metropolis/`. Ảnh: `docs/research/3d-map/11-capital.jpg`; e2e có thêm
fixture `strongholds-capitals.json` (ván có 2 kinh đô) và ảnh `docs/qa/screenshots/pieces3d-capitals.png`.

Chưa làm, để lần sau:
- Token và cảng 3D (đồng xu, phao nổi), khung bàn gỗ. Hiện token vẫn là SVG nằm trên địa hình, như vậy
  chữ luôn nét và không bị đạo cụ che.
- Gộp địa hình và quân cờ vào một canvas. Hiện có 2 canvas để token SVG nằm được ở giữa.
- Viền mực cho đạo cụ. Cừu quay đầu, ô loé sáng khi sản xuất.
- Đạo cụ riêng cho làng, sương mù (Tidelands) và ngư trường (Highlands). Các ký hiệu placeholder vẫn còn.
- Khi zoom rất gần, token SVG hơi mờ, vì trình duyệt phóng to lớp SVG đã bị biến đổi 3D. Lỗi này đã có từ
  trước nhánh này.

## Nguồn

- CATAN 3D Edition: https://www.catan.com/catan-3d-edition ; review: https://vapingunderground.com/threads/catan-3d-review.740348
- CATAN Console Edition: https://psu.com/reviews/catan-console-edition-review-ps5 , https://www.thexboxhub.com/catan-console-edition-review/ , https://tech-gaming.com/catan-console-edition
- Catan Universe: https://www.theboardgamefamily.com/2018/06/catans-digital-rebirth-catan-universe/
- Catan VR: https://developers.meta.com/horizon/blog/developer-perspective-experiment-7-and-catan-vr , https://store.steampowered.com/app/857680/Catan_VR/
- Dorfromantik: https://80.lv/articles/how-dorfromantik-expands-its-cozy-world-through-minimalist-design , https://www.gamedeveloper.com/disciplines/sparking-joy-through-tile-placement-in-idyllic-village-builder-i-dorfromantik-i- , https://www.gamespark.jp/article/2022/05/18/118598.html
- Civilization VI Strategic View: https://forums.civfanatics.com/threads/anyone-else-in-love-with-strategic-view-in-civ-6.604874 , https://forums.civfanatics.com/threads/hills-are-hard-to-recognize.576097
- Board Game Arena 3D: https://bg.boardgamearena.com/doc/3D
- three.js hex map: https://www.github.com/crempp/threejs-hex-map , https://discourse.threejs.org/t/best-rendering-optimization-strategy-for-25-000-hexagons/83602
- Red Blob Games, Hex 3D: https://redblobgames.com/x/2326-hex-3d
- Nước stylized: https://tympanus.net/codrops/2025/03/04/creating-stylized-water-effects-with-react-three-fiber/ , https://discourse.threejs.org/t/unlit-water-shader-with-foam/11641
