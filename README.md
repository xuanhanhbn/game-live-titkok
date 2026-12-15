# Đại chiến Đỏ – Xanh (TikTok LIVE)

Game chia phe cho livestream TikTok, màn hình dọc 9:16. Người xem comment để chọn phe và gọi lính, thả tim để phe mình cuồng nộ, tặng quà để gọi lính mạnh, pháo kích hoặc mưa thiên thạch. Mỗi ván kéo dài 4 phút. Hết ván, game vinh danh những người tặng quà nhiều nhất.

## Chạy

```bash
npm install
npm run assets   # chép hình từ assets-src/Tiny Swords (Free Pack) vào public/assets/ts
npm run dev
```

**Hình ảnh:** game dùng bộ [Tiny Swords (Free Pack)](https://pixelfrog-assets.itch.io/tiny-swords) của Pixel Frog. Bộ hình được phép dùng thương mại nhưng **cấm phân phối lại**, nên file hình không nằm trong repo (`assets-src/` và `public/assets/ts/` đã được đưa vào `.gitignore`). Máy mới thì tải gói Free Pack về, giải nén vào `assets-src/`, rồi chạy `npm run assets`.

- **Game:** http://localhost:5173/. Thêm link này làm *Browser Source* trong OBS hoặc TikTok LIVE Studio, kích thước **720 × 1280**.
- **Bảng điều khiển:** http://localhost:5173/admin.html. Ở đây bạn nối tới phòng live, giả lập comment, tim, follow, share và quà, test tải và điều khiển ván.

Khi chưa nối TikTok, game chạy ở chế độ demo, có lính tự động hai bên.

Chạy bản build: `npm run build`, sau đó `npm start`. Game sẽ ở http://localhost:3001/ và bảng điều khiển ở `/admin.html`.

## Luật chơi

| Hành động của người xem | Hiệu ứng |
|---|---|
| Comment `1` / `đỏ` hoặc `2` / `xanh` | Vào phe đó và giữ phe đến hết ván |
| Comment bất kỳ | 1 Chiến binh, tối đa 1 lần mỗi 3 giây mỗi người. Ai chưa chọn phe được xếp vào phe ít người hơn |
| Thả tim | Đủ 100 tim thì cả phe cuồng nộ: mạnh và nhanh hơn ×1,3 trong 8 giây |
| Follow, Share | 1 Cung thủ bắn từ xa. Share giới hạn 1 lần mỗi 15 giây |
| Quà 1–9 xu | Mỗi quà 1 Thương binh |
| Quà 10–29 xu | Chiến binh khổng lồ |
| Quà 30–99 xu | Máy bắn đá: ném đá vào cụm địch gần căn cứ mình nhất |
| Quà từ 100 xu | Mưa thiên thạch: trúng toàn bộ lính địch, quả cuối đánh mất 12% máu căn cứ địch |

- **Lật kèo:** khi căn cứ còn dưới 25% máu, quà tặng cho phe đó có hiệu quả ×2.
- **Thắng ván:** phá được căn cứ địch, hoặc còn nhiều máu căn cứ hơn khi hết giờ.
- **Quà tặng giữa hai ván** không bị mất. Game giữ lại và áp dụng khi ván mới bắt đầu.
- **Giới hạn lính:** mỗi phe tối đa 60 lính. Khi đã đủ, lính mới được cộng dồn vào lính sẵn có, làm lính đó to và khỏe hơn.

Quà được xếp bậc theo **giá trị xu**, không theo tên quà, nên quà mới TikTok thêm vào vẫn tự có tác dụng. Mọi con số cân bằng game nằm trong `src/game/config.ts`. Muốn gán hiệu ứng riêng cho một món quà thì dùng `giftOverrides`.

## Cấu trúc

```
server/index.ts        Express + WebSocket: API cho bảng điều khiển, proxy avatar, phát sự kiện tới game
server/tiktok.ts       Nối TikTok qua tiktok-live-connector, tự kết nối lại, chuẩn hóa sự kiện, xử lý quà tặng liên tục (streak)
src/shared/protocol.ts Định dạng sự kiện chung. Game chỉ biết định dạng này nên dễ đổi nguồn sự kiện
src/game/              Phaser 3: BattleScene (luật và giao diện), Unit, sprites.ts (nạp hình, hoạt ảnh, chọn nhân vật cho từng bậc lính), âm thanh tự tổng hợp
scripts/import-assets.mjs  Chép hình cần dùng từ bộ Tiny Swords
src/admin/             Bảng điều khiển
```

## Lưu ý quan trọng

- **Không có API chính thức.** Game đọc sự kiện qua thư viện không chính thức `tiktok-live-connector`. Thư viện này dùng máy chủ ký của Euler Stream, gói miễn phí cho khoảng 1.500 lượt gọi và 100 phòng mỗi ngày. Thư viện có thể hỏng khi TikTok đổi giao thức. Khi đó game vẫn chạy với lính tự động và hiện cảnh báo mất kết nối, còn bạn vẫn dùng được bảng điều khiển.
- **Chính sách TikTok.** Không thêm vòng quay, hộp quà ngẫu nhiên hay phần thưởng ngoài đời thật cho người tặng, vì TikTok xếp những thứ đó vào dạng cờ bạc. Nên có người dẫn trực tiếp, đừng treo máy không người.
- **Âm thanh:** trong trình duyệt thường phải bấm vào màn hình một lần mới có tiếng. Trong OBS, nhớ bật "Control audio via OBS" cho Browser Source.
