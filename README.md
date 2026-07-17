# Sổ Biểu Quyết Điện Tử — hướng dẫn cài đặt & đưa lên Internet

## Tính năng bản này
- **Mật khẩu riêng từng thành viên**: mỗi ủy viên đăng nhập bằng tên + mật khẩu riêng do chủ trì cấp (không còn chọn tên suông).
- **Đính kèm tài liệu**: khi thêm nội dung biểu quyết, chủ trì có thể đính kèm file (đơn xin vào Đảng, lý lịch, biên bản chi bộ...) để ủy viên xem trước khi bấm biểu quyết. Giới hạn ~8MB/file.
- **Biểu quyết kín**: khi mở phiên họp, chủ trì chọn "Kín" — lúc đó chỉ chủ trì (người có mã ADMIN_KEY) xem được tỷ lệ/kết quả chi tiết; ủy viên khác chỉ biết "đã có bao nhiêu người bỏ phiếu", không biết ai chọn gì hay tỷ lệ ra sao. Việc ẩn này được chặn ngay tại máy chủ (không phải chỉ ẩn trên giao diện), nên không thể xem lén qua công cụ kiểm tra mạng của trình duyệt.


App này chạy hoàn toàn độc lập, không phụ thuộc Claude hay bất kỳ trang web nào khác.
Không cần cài thêm thư viện gì (không cần `npm install`), chỉ cần Node.js.

---

## PHẦN 1 — Chạy thử trên máy tính của mình

### Bước 1: Cài Node.js
1. Vào trang **https://nodejs.org**
2. Bấm tải bản **LTS** (bản khuyến nghị, có chữ "LTS" to ở giữa trang).
3. Mở file vừa tải, bấm Next liên tục để cài (giống cài phần mềm bình thường).
4. Cài xong, mở **Command Prompt** (Windows: bấm Start, gõ "cmd", Enter) và gõ:
   ```
   node -v
   ```
   Nếu hiện ra số phiên bản (VD `v20.11.0`) là cài thành công.

### Bước 2: Chạy app
1. Giải nén thư mục app này ra Desktop (hoặc bất kỳ đâu dễ tìm).
2. Mở Command Prompt, gõ `cd ` rồi kéo thả thư mục app vào cửa sổ (tự động điền đường dẫn), Enter. Ví dụ:
   ```
   cd C:\Users\Ten-May-Tinh\Desktop\standalone-app
   ```
3. Gõ:
   ```
   node server.js
   ```
4. Thấy dòng chữ `Sổ biểu quyết điện tử đang chạy: http://localhost:3000` là app đã chạy.
5. Mở trình duyệt (Chrome/Edge), vào địa chỉ: **http://localhost:3000**

Mã chủ trì mặc định để bật quyền quản trị là: `doimatkhaunay123`
(Bấm ô "Chủ trì / Thư ký" ở góc trên app → nhập mã này. **Nên đổi mã này trước khi đưa lên Internet thật**, xem Bước 3 Phần 2.)

Để tắt app: quay lại cửa sổ Command Prompt, bấm `Ctrl + C`.

---

## PHẦN 2 — Đưa app lên Internet thật (để truy cập từ xa, mọi nơi)

Cách dễ nhất cho người mới, **miễn phí**, không cần biết lập trình sâu: dùng dịch vụ **Render.com**.

### Bước 1: Tạo tài khoản GitHub (nơi lưu code)
1. Vào **https://github.com** → **Sign up** → tạo tài khoản miễn phí.
2. Bấm nút **+** góc trên phải → **New repository**.
3. Đặt tên VD `so-bieu-quyet`, để **Public**, bấm **Create repository**.
4. Trong trang repo vừa tạo, bấm **uploading an existing file** (hoặc "Add file" → "Upload files").
5. Kéo thả **toàn bộ nội dung bên trong thư mục app** (server.js, package.json, thư mục public, thư mục data, README.md) vào ô upload, bấm **Commit changes**.

### Bước 2: Tạo tài khoản Render và triển khai
1. Vào **https://render.com** → **Get Started** → chọn đăng ký bằng tài khoản GitHub (dễ nhất, chỉ 1 lần bấm).
2. Sau khi vào Dashboard, bấm **New +** → **Web Service**.
3. Chọn repo `so-bieu-quyet` vừa tạo ở Bước 1.
4. Điền cấu hình:
   - **Name**: tên tùy ý, VD `so-bieu-quyet-dang`
   - **Region**: Singapore (gần Việt Nam nhất)
   - **Build Command**: để trống (không cần)
   - **Start Command**: `node server.js`
   - **Instance Type**: chọn **Free**
5. Kéo xuống mục **Environment Variables** → bấm **Add Environment Variable**:
   - Key: `ADMIN_KEY`
   - Value: đặt một mã bí mật riêng, VD `chibo2026dangbo` (đừng dùng mã mặc định nữa)
6. Bấm **Create Web Service**. Chờ khoảng 1-2 phút để Render dựng app.
7. Khi thấy chữ **"Live"** màu xanh, Render sẽ cấp cho đồng chí một đường link dạng:
   ```
   https://so-bieu-quyet-dang.onrender.com
   ```
   Gửi link này qua Zalo/nhóm chat cho các đồng chí trong BCH/BTV — ai bấm vào cũng dùng được, dữ liệu dùng chung cho tất cả.

### Lưu ý khi dùng gói miễn phí của Render
- Gói Free sẽ "ngủ" sau khoảng 15 phút không ai truy cập, lần mở lại đầu tiên có thể chậm khoảng 30-50 giây (bình thường, chỉ cần chờ) rồi hoạt động lại như thường.
- Ổ đĩa của gói Free **không lưu vĩnh viễn** — nếu Render khởi động lại instance (thường xảy ra khi đồng chí cập nhật code, hoặc thỉnh thoảng tự động), dữ liệu trong `data/db.json` có thể bị reset về rỗng. Vì đây là công cụ họp/biểu quyết theo từng phiên (dùng xong là kết thúc, in biên bản, lưu ra file), mức độ ảnh hưởng thường không lớn — nhưng **nên in/lưu biên bản (mục "Lịch sử" → "Xem/in biên bản") ngay sau mỗi phiên họp**, đừng để dữ liệu chỉ nằm trên server.
- Nếu cần lưu trữ chắc chắn lâu dài (nhiều tháng/năm), nên nâng cấp gói trả phí có "Persistent Disk" của Render, hoặc tôi có thể chuyển sang lưu bằng cơ sở dữ liệu thật (VD Postgres) — báo tôi nếu cần bước này.

---

## Cách dùng các tính năng mới

**Cấp mật khẩu cho ủy viên:**
1. Bật "Chủ trì / Thư ký" → vào tab "Thành viên".
2. Thêm tên, chức vụ, và **đặt mật khẩu** (tối thiểu 4 ký tự) cho từng người.
3. Báo mật khẩu cho từng đồng chí **qua kênh riêng** (gặp trực tiếp/Zalo cá nhân) — đừng gửi trong nhóm chung.
4. Nếu ai quên mật khẩu, chủ trì bấm "Đặt lại mật khẩu" ở thẻ tên người đó, cấp mật khẩu mới.
5. Mỗi ủy viên vào app, bấm "Đăng nhập" ở góc trên, chọn tên mình, nhập mật khẩu.

**Đính kèm tài liệu cho một nội dung biểu quyết:**
1. Trong tab "Chủ trì" (khi đang có phiên họp mở), lúc thêm nội dung, bấm "Chọn file" và chọn tài liệu (PDF/Word/ảnh/Excel, tối đa 8MB).
2. Tài liệu sẽ hiện thành đường link 📎 ngay trong nội dung biểu quyết đó, ai có tài khoản trong phiên đều xem/tải được.

**Mở phiên biểu quyết kín:**
1. Trong tab "Chủ trì" → mở phiên mới → ở mục "Hình thức biểu quyết", chọn **"Kín"**.
2. Trong suốt phiên đó, ủy viên chỉ thấy số người đã bỏ phiếu (VD "3/7 đã biểu quyết"), không thấy ai chọn gì, không thấy tỷ lệ Đồng ý/Không đồng ý.
3. Chỉ ai bật "Chủ trì" và nhập đúng mã ADMIN_KEY mới xem được đầy đủ kết quả, kể cả trong lịch sử và biên bản in ra sau này.

## Bảo mật cơ bản
- Mọi người có link đều **xem được giao diện** app, nhưng chỉ ai biết đúng **mã ADMIN_KEY** mới bật được quyền "Chủ trì" (tạo phiên họp, thêm nội dung, khóa/kết thúc phiên, xem đầy đủ kết quả biểu quyết kín).
- Mỗi ủy viên có **mật khẩu riêng** để bỏ phiếu — không ai bỏ phiếu thay được người khác nếu không biết mật khẩu của họ.
- **Lưu ý về việc đăng nhập trên máy dùng chung**: sau khi dùng xong, ủy viên nên bấm tên mình ở góc trên → "đăng xuất". Nếu chủ trì từng nhập mã ADMIN_KEY trên một máy/trình duyệt, máy đó sẽ "nhớ" quyền chủ trì cho các lần sau — nên cẩn trọng khi dùng chung máy tính, máy tính bảng.
- Vì server khởi động lại thì các phiên đăng nhập bị hủy (phải đăng nhập lại) — đây là đánh đổi để giữ code đơn giản, dễ tự triển khai.
- Không chia sẻ link công khai rộng rãi ngoài phạm vi BCH/BTV.

---

## Cấu trúc thư mục
```
standalone-app/
├── server.js          # Máy chủ (Node.js thuần, không cần cài thêm gì)
├── package.json
├── data/
│   ├── db.json          # Nơi lưu toàn bộ dữ liệu (thành viên, phiên họp, lịch sử)
│   └── uploads/          # Nơi lưu các tài liệu đính kèm
└── public/
    ├── index.html       # Giao diện
    ├── styles.css
    └── app.js           # Logic ứng dụng
```

## Đổi mã chủ trì mặc định (khuyến nghị làm ngay)
Mã mặc định `doimatkhaunay123` chỉ để chạy thử. Trước khi đưa lên Internet thật, đổi mã này bằng cách đặt biến môi trường `ADMIN_KEY` (xem hướng dẫn Render.com ở Phần 2, Bước 2, mục 5).
