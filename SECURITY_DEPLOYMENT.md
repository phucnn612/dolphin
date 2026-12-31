# Triển khai backend bảo vệ đáp án

Bản này thay đổi giao thức làm bài và cấu trúc dữ liệu. Chỉ deploy frontend hoặc
chỉ deploy Rules sẽ khiến luồng cũ không hoạt động. Không còn cơ chế quay về chấm
điểm trên trình duyệt khi API gặp lỗi.

## Chuẩn bị

- Dự án Firebase: `azota-c0e26`, gói Spark miễn phí là đủ. Backend chạy trên Vercel
  tại `/api/exam/<method>` ([api/exam/[method].js](api/exam/[method].js)), dùng
  Firebase Admin SDK để đọc/ghi Firestore, xác minh ID token và App Check; không
  dùng Cloud Functions. Thay đổi dự án thật cần chủ dự án quyết định.
- `regions: ["sin1"]` trong `vercel.json` đặt API ở Singapore, cạnh Firestore (`asia-southeast1`).
  Mỗi lệnh API hỏi Firestore nhiều lượt nối tiếp, nên đặt xa nhau là chậm hẳn. Đừng bỏ dòng này.
- Hồ sơ `users` chứa email nên Rules chỉ cho mỗi người đọc hồ sơ của mình. Tìm bạn đi qua API
  `findUser`. Khi nâng cấp từ bản cũ: đưa web lên trước, rồi mới deploy Rules.
- Biến môi trường trên Vercel:
  - `FIREBASE_SERVICE_ACCOUNT`: toàn bộ JSON khóa service account (Firebase Console →
    Project settings → Service accounts). Chỉ đặt trên Vercel, không đưa vào Git hay
    frontend; không có biến này API trả lỗi 500.
  - `VITE_APPCHECK_SITE_KEY`: site key reCAPTCHA Enterprise cho bản build frontend.
  - `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: kho Cloudflare R2
    chứa PDF của mục Tài liệu và ảnh đề thi. Khóa chỉ cần quyền Object Read & Write trên đúng bucket đó.
    Bucket để riêng tư, có CORS cho `GET`/`PUT` (header `range`, `content-type`) và quy tắc
    tự xóa `uploading/` sau 1 ngày. Thiếu một trong bốn biến thì PDF và ảnh mới lưu trong Firestore;
    đã có tài liệu hoặc ảnh trên R2 thì không gỡ các biến này.
  - Không đặt `APP_CHECK_REQUIRED` trên production; giá trị `false` chỉ dùng khi chạy
    Emulator.
- Đăng ký App Check cho web app hiện có bằng reCAPTCHA Enterprise, khai báo đúng
  domain website. API bắt buộc App Check trong production; thiếu cấu hình sẽ bị từ chối.
- Node 22, Java 21 trở lên cho Emulator, Firebase CLI và thông tin đăng nhập có
  quyền triển khai Rules. Script migration dùng Application Default Credentials hoặc
  service account qua `GOOGLE_APPLICATION_CREDENTIALS`; không đưa khóa vào Git.
- Cài phụ thuộc: `pnpm install` (gồm `firebase-admin` cho API và script migration).

## Cấp 2 và phiên thi

Triển khai Firestore Rules trước, rồi cập nhật frontend và API cùng đợt ngoài giờ thi.
Trang cũ thiếu mã phiên hoặc mã trang hiện tại
nên học sinh phải tải lại trước khi làm tiếp. Không cần di chuyển dữ liệu cho thay
đổi này. Cấu hình của giáo viên được kiểm tra lại khi mở hoặc tiếp tục lượt thi.

- Mỗi lượt cấp 2 có một cửa sổ được phép lưu và nộp. API gia hạn quyền ghi trong
  45 giây khi bắt đầu, lưu đáp án hoặc xác nhận phiên định kỳ mỗi 15 giây.
  Chọn **Lưu và thoát** để chuyển thiết bị ngay. Đóng đột ngột có thể phải chờ
  hết 45 giây kể từ lần xác nhận cuối. Sau 40 giây chưa xác nhận, trang ẩn đề
  cho tới khi kết nối lại. Đồng hồ thi vẫn chạy theo hạn trên máy chủ.
- Trên máy tính, con trỏ ra ngoài cửa sổ sẽ che đề ngay. Rời từ 350 mili giây
  sẽ khóa bài. Mất tiêu điểm hoặc chuyển tab sẽ khóa ngay. Khi cho phép điện
  thoại, một số thiết bị chỉ hỗ trợ theo dõi trạng thái hiển thị của trang.
- Với chuột, trang che đề ngay khi nhận nút phải và khóa sau 1 giây. Giữ nút
  trái hoặc giữa 3 giây trên đề mà không di chuyển đáng kể cũng khóa bài.
  Trình duyệt chỉ báo một số tổ hợp phím. Hệ thống lưu loại sự kiện, không
  ghi lại nội dung bàn phím hoặc ảnh màn hình.
- Bảo mật cấp cao (trong mã nguồn: Cấp 2, `strict`) dùng bộ chuyển từng câu có sẵn, kể cả đề cấu hình hiển thị toàn bộ
  hoặc theo nhóm. Đề không cho quay lại chỉ được chuyển tới câu liền sau.
  Máy chủ lưu câu trả lời và chuyển trang trong cùng giao dịch. Với đề nguyên
  bản, mỗi lần máy chủ cấp một ảnh trang và các câu bắt đầu trên trang đó.
  Câu cũ được giữ trên máy chủ. Bài thi có dấu nhận diện theo học sinh và lượt thi.
- Mở **Bài nộp** để nhận cảnh báo trực tiếp qua Firestore. Khung cảnh báo
  hiển thị sự kiện mới nhất của tối đa 30 lượt trong 15 phút qua. Chỉ giáo
  viên phụ trách được đọc. Thời điểm hiển thị là lúc máy chủ nhận tín hiệu.
  Tài liệu trong `exams/{examId}/alerts/{attemptId}` được cập nhật theo lượt.
  Khoảng hiển thị không phải thời hạn xóa dữ liệu trên máy chủ.
- Nhật ký lưu tối đa 200 sự kiện chi tiết do trình duyệt báo. Máy chủ ghi riêng
  số lần khôi phục phiên sau gián đoạn. Giáo viên cần xem xét bối cảnh trước
  khi kết luận. Các sự kiện không làm thay đổi điểm. Trang web không kiểm soát
  thiết bị khác hay phần mềm chụp màn hình của hệ điều hành.

## Cấp 2.1: toàn vẹn phiên, nhật ký giám sát, biến thể và câu xác minh

Chi tiết trong `SECURITY_LEVEL_2_1_REPORT.md`. Khi triển khai:

1. Deploy Rules trước (`firebase deploy --project azota-c0e26 --only firestore:rules`): thêm
   `integrityReports/{attemptId}` chỉ giáo viên phụ trách đọc, không client nào ghi.
2. Bật TTL cho dữ liệu giám sát (180 ngày, trường `expireAt`), nếu gói dự án hỗ trợ:

   ```sh
   gcloud firestore fields ttls update expireAt --collection-group=integrityReports --enable-ttl --project azota-c0e26
   gcloud firestore fields ttls update expireAt --collection-group=alerts --enable-ttl --project azota-c0e26
   ```

   Không bật được TTL thì API vẫn tự xóa tối đa 25 báo cáo hết hạn mỗi lần giáo viên mở Bài nộp.
3. Deploy frontend và API cùng đợt ngoài giờ thi. Không cần chuyển dữ liệu: lượt thi cũ không có
   `timeline`, `lastSeen`, `behavior` vẫn tiếp tục; dòng thời gian bắt đầu từ yêu cầu kế tiếp.
   Trang thi cũ đang mở vẫn gửi được dữ liệu như trước; thông tin mới chỉ có khi tải lại trang.
4. Không có index mới. Truy vấn cảnh báo dùng index một trường mặc định của `alerts.receivedAt`.

Quay lại bản trước: deploy lại frontend/API cũ. Rules mới chỉ thêm quyền đọc cho giáo viên nên
giữ được. Trường mới trên `attempts`, `exams` và `integrityReports` bị bản cũ bỏ qua. Đề đã xuất
bản có câu tham số hoặc câu xác minh cần xuất bản lại sau khi quay lại bản cũ, vì bản cũ chấm cả
câu xác minh và hiển thị nguyên `[[...]]` trong câu tham số.

## Bổ sung cho cấp 2.2 trên web

Xem [báo cáo](SECURITY_LEVEL_2_2_REPORT.md), [checklist](SECURITY_LEVEL_2_2_CHECKLIST.md) và [giới hạn](SECURITY_LEVEL_2_2_LIMITATIONS.md). Không cần cài thêm ứng dụng trên thiết bị học sinh. Các công cụ dưới đây dành cho máy kiểm thử đã có phụ thuộc của dự án, Node.js, Java, Firebase CLI, Edge và Playwright.

### Chạy cục bộ

- `npm run local:l22` tạo tài khoản và 10 đề mẫu. Mở các liên kết `teacher` và `student1` cùng mã đề ở hai cửa sổ. Liên kết được in ra và ghi trong `.firebase-emulators.local/l21-local.json` để tương thích với lệnh cũ. Dùng Ctrl+C để dừng.
- Dừng môi trường thử thủ công trước khi chạy kiểm thử tự động. Hai bộ E2E xóa và nạp lại dữ liệu trong emulator `demo-dolphin-local`. Chạy nối tiếp trên các cổng 8080, 9099 và 5174. Không dùng tài khoản hoặc khóa dịch vụ thật.
- Với Playwright đã có trong đường dẫn tìm gói của Node, dùng các lệnh sau từ thư mục gốc. Nếu dùng gói ở nơi khác, thay `npm run test:l22:e2e` bằng `firebase emulators:exec --project demo-dolphin-local --only firestore,auth "node tests/l22-e2e.browser.mjs DUONG_DAN_GOI_PLAYWRIGHT"`. Cách truyền đối số tương tự áp dụng cho 2.1 và sáu tệp kiểm thử trình duyệt trong checklist.

```sh
npm run test:l22
npm run test:l21
npm run test:import
firebase emulators:exec --project demo-dolphin-access --only firestore,auth "node tests/secure-emulator.mjs && node functions/tests/keys.emulator.mjs && node functions/tests/media.emulator.mjs"
npm run test:l22:e2e
npm run test:l21:e2e
npx eslint .
npm run build
```

### Trợ lý và nhập đề bằng AI

Trợ lý dùng `POST /api/import/askAssistant` với Firebase Auth và chính sách App Check như API nhập đề. Học sinh cần đăng nhập để nhắn tin. Chat và nhập tài liệu có hai hạn mức độc lập, mỗi chức năng 6 yêu cầu/phút/tài khoản. Chat gửi tối đa 21 tin văn bản gần nhất. Máy chủ kiểm tra lượt giám sát cả trước khi gọi mô hình và trước khi trả tin.

Để dùng AI ngoài kỳ thi, đặt `GEMINI_API_KEY` ở máy chủ, bỏ `VITE_GEMINI_API_KEY` khỏi môi trường build và thay khóa từng dùng trên client nếu đã phát hành bản cũ. Dùng bản frontend mới cùng API mới. Không đưa khóa thật vào emulator. Các tính năng giám sát không cần Gemini. Trong phiên thử `local:l22`, API kiểm tra quyền bình thường và không gọi Gemini, nên khi hết lượt sẽ báo dịch vụ chưa sẵn sàng. Kiểm tra định mức và chi phí nhà cung cấp trước khi bật AI thật.

### Triển khai thử và quay lại

1. Giữ quyền đọc `alerts` và `integrityReports` của giáo viên phụ trách theo mục 2.1. Xác nhận chỉ mục đơn mặc định cho `receivedAt`, `status` và `traceCode`. Kiểm tra TTL `expireAt` cho cả hai nhóm dữ liệu theo chính sách lưu của đơn vị.
2. Triển khai API, giao diện và `vercel.json` cùng đợt trên môi trường thử. Tránh đổi phiên bản khi có lượt đang thi. Kiểm tra trực tiếp đường dẫn `/student/exam/<id>` và điều hướng từ trang học sinh. Kiểm tra CSP, Permissions-Policy, no-store, đăng nhập Firebase bằng popup, ảnh đề và toàn màn hình. Cấu hình theo đường dẫn áp dụng tại thời điểm tải tài liệu HTTP.
3. Thử một lớp nhỏ trước. Theo dõi lượt khóa nhầm, đồng bộ đáp án, chi phí đọc/ghi, trường hợp trình duyệt thiếu API và độ trễ nhật ký. Dữ liệu hành vi 2.1 dạng 10 trường vẫn được nhận. Báo cáo lịch sử chưa có mã có thể không tra được bằng watermark.
4. Nếu cần quay lại, ngừng mở lượt mới, xử lý bài đang làm, giữ dữ liệu và khôi phục **cùng phiên bản** API, giao diện và cấu hình header đã kiểm chứng. Giữ quyền đọc giới hạn. Rà soát và xuất bản lại trên phiên bản phù hợp trước khi dùng các đề có ngân hàng xác minh, tham số kế thừa hoặc điều kiện đúng/sai mới. Không chấm lại đề mới bằng máy chủ cũ.

## Kiểm thử cục bộ

```sh
npm --prefix functions test
firebase emulators:exec --project demo-dolphin-access --only firestore,auth "node tests/secure-emulator.mjs"
node --test tests/exam-progress.test.mjs tests/exam-security.test.mjs tests/runtime-safety.test.mjs
node tests/exam-progress.browser.mjs <đường-dẫn-gói-playwright>
npm run test:l21
firebase emulators:exec --project demo-dolphin-local --only firestore,auth "node tests/l21-e2e.browser.mjs <đường-dẫn-gói-playwright>"
pnpm build
```

Môi trường thử thủ công: `npm run local:l21` (emulator, tài khoản, đề mẫu và web tại cổng 5173).

Emulator dùng dữ liệu giả, không được đổi project demo thành project production
trong các script kiểm thử. Khi gọi API trên production, UID được lấy từ Firebase
Auth, không nhận từ payload. App Check không thay thế việc kiểm tra quyền.

## Chuyển hệ thống trong thời gian bảo trì

1. Thông báo và chọn thời điểm không có bài đang thi. Lưu bản Rules đang chạy và
   phiên bản frontend hiện tại để đối chiếu. Đáp án từng tải xuống thiết bị cũ không
   thể thu hồi; với đề có yêu cầu bảo mật cao, thay bộ câu hỏi đã bị lộ.
2. Deploy **Rules mới trước**, trước cả khi push code lên Vercel, để chặn đọc/ghi
   trực tiếp secrets, điểm và document bài thi cũ từ học sinh. Rules cũ có wildcard
   cho mọi tài khoản đăng nhập đọc/ghi các collection ngoài `exams`/`submissions`,
   nên `examSecrets`/`submissionSecrets` do API hoặc migration tạo ra sẽ bị lộ nếu
   Rules cũ còn hiệu lực:

   ```sh
   firebase deploy --project azota-c0e26 --only firestore:rules
   ```

3. Kiểm tra dữ liệu trước khi chuyển (mặc định chỉ đọc):

   ```sh
   node functions/migrate.js --project azota-c0e26
   ```

   Nếu thiếu snapshot/đáp án, thiếu giáo viên của đề đã xóa hoặc không xác định
   duy nhất học sinh trong danh sách hạn chế, script báo ID và dừng. Không tự đoán
   chủ sở hữu. Có thể cung cấp `--owner-map PATH` với mapping `{examId: teacherUid}`
   đã được chủ dự án xác minh cho các đề đã xóa.
   Thời gian cũ không có timezone được hiểu là UTC+7 (Việt Nam); nếu dữ liệu cũ
   dùng múi giờ khác, truyền `--legacy-offset` với offset đã xác minh.

4. Sau khi báo cáo không còn lỗi, chuyển dữ liệu:

   ```sh
   node functions/migrate.js --project azota-c0e26 --apply
   ```

   Script khóa API và chỉnh sửa đề/kết quả, lưu backup vào
   `security-backups.local/` rồi tách đáp án khỏi document được đọc. Backup chứa
   thông tin riêng và đáp án: giữ ngoài Git. Điểm, bài ẩn và số lượt cũ được giữ.
   Script có thể chạy lại; không ghi đè secrets của dữ liệu đã chuyển xong.
   Nếu lỗi giữa chừng, bảo trì vẫn giữ bật để tiếp tục xử lý.

5. Đặt biến môi trường trên Vercel (mục Chuẩn bị) rồi push để Vercel build frontend
   và API. Khi đang bảo trì, API trả thông báo "Bài thi đang được bảo trì": điều đó
   cho thấy API đã chạy và đọc được Firestore. Sau đó mở lại API:

   ```sh
   node functions/migrate.js --project azota-c0e26 --resume
   ```

6. Xác minh bài hạn chế chỉ nhận đúng UID được cấp quyền, không còn đáp án trong
   Network/localStorage trước công bố, học sinh không ghi được điểm/hạn giờ, và
   giáo viên vẫn xem/chấm lại được bài. Kiểm tra đồng thời các luồng kết bạn.

## Bài dở và mất mạng

Lượt mới có mã, thứ tự câu hỏi và hạn giờ do server giữ. Bản nháp cấp 2 lưu câu trả lời và vị trí làm bài, không lưu nội dung đề.
Các cấp khác giữ câu hỏi đã loại đáp án. Thay đổi được đồng bộ sau 600 ms.
Khi còn giờ, bản nháp chưa đồng bộ được khôi phục để gửi lại. Khi đã hết giờ,
backend chỉ chấm câu trả lời nhận được trước hạn, không tin deadline/localStorage
của trình duyệt. Không thể bảo đảm chấm câu trả lời chỉ lưu offline sau hạn giờ.

Bản làm dở từ hệ thống cũ không có thời gian/thứ tự được server xác nhận. Frontend
giữ một bản sao đã loại đáp án ở `exam_legacy_progress_<examId>_<uid>` để hỗ trợ
khôi phục với giáo viên; không tự nhập nó thành lượt hợp lệ hoặc gia hạn bài.
Các cache và extension đã giữ đáp án từ phiên bản cũ không thể được website xóa.

## Khôi phục dữ liệu

`functions/restore-migration.js --project PROJECT --backup PATH` mặc định chỉ
kiểm tra; thêm `--apply` để ghi lại các document có trong backup. Script giữ bảo
trì bật, không xóa các lượt thi mới và không tự đưa Rules cũ trở lại. Sau khi khôi
phục, xử lý nguyên nhân và chạy lại migration trước khi mở API. Nếu quay lại
frontend/Rules cũ, lỗ hổng đọc đáp án sẽ trở lại.

## Giới hạn

Giới hạn API hiện là 120 yêu cầu/phút/tài khoản, được thực thi bằng transaction.
Log chỉ chứa loại thao tác, UID và mã lỗi, không chứa đáp án hoặc mật khẩu.
Đồng hồ hiển thị và phát hiện rời tab chỉ hỗ trợ giao diện; quyết định hạn giờ,
lượt thi và điểm nằm ở backend. Công cụ đọc dữ liệu không nhận được đáp án chưa
công bố; việc chụp câu hỏi rồi dùng AI tự giải không thể bị ngăn tuyệt đối bằng web.
