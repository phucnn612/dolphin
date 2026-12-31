# Dolphin

Ứng dụng React dành cho giáo viên và học sinh: tạo đề, làm bài, quản lý kết quả,
kết nối bạn bè và trợ lý AI. Sử dụng Vite, Tailwind CSS, Firebase và Gemini.

## Xử lý đề thi giai đoạn 8

Trong **Nhập tài liệu → Tùy chọn đọc tệp và nhập nhiều đề**, giáo viên có thể lưu mẫu theo tài khoản, bật lưu trang OCR để đọc tiếp hoặc xóa tiến trình. Khi đối chiếu PDF và ảnh, dùng **Kết hợp** để giữ ảnh cho các trường khó đọc. Xem [hướng dẫn, cách chạy và giới hạn phép đo](AZOTA_IMPORT_ANALYSIS.md#giai-đoạn-8).

## Xử lý đề thi giai đoạn 7

Xem [cách đối chiếu công thức, sửa nhóm câu, ghép mã đề, chấm lại và kết quả kiểm thử](AZOTA_IMPORT_ANALYSIS.md#giai-đoạn-7--17122026).

## Xử lý đề thi giai đoạn 6

Xem [cách nhập nhiều tệp, kiểm tra đáp án, chia điểm, tạo mã đề và kết quả thử trên 361 tệp Word](AZOTA_IMPORT_ANALYSIS.md#giai-đoạn-6--17122026).

## Chạy dự án

```sh
pnpm install
pnpm dev
pnpm build
pnpm preview
pnpm lint
```

Trợ lý dành cho tài khoản đã đăng nhập và chức năng nhập đề bằng AI dùng `GEMINI_API_KEY` trên máy chủ. Không đưa khóa Gemini vào biến `VITE_`. Đọc OCR trên máy không gửi tệp tới Gemini. Ảnh đề mới không cần khóa ImgBB. Thiết lập Firebase nằm tại
`src/shared/config/firebase.js`. File `.env` được Git bỏ qua.

## Chỉnh giao diện

Trang chủ nằm tại [LandingPage.jsx](src/features/home/pages/LandingPage.jsx). Thay đổi màu, chữ, nút và khoảng cách chung trong [index.css](src/app/styles/index.css). Thanh điều hướng chung ở [Navigation.jsx](src/app/layouts/Navigation.jsx), danh mục giáo viên ở [TeacherSidebar.jsx](src/features/exams/components/TeacherSidebar.jsx). Khung cắt và trang đề nguyên bản có CSS riêng bên cạnh các thành phần tương ứng.

## Nhập đề thi từ file

Vào **Không gian giáo viên → Tạo đề thi → Nhập tài liệu**. Kéo thả hoặc chọn file tối đa 20 MB. Đề thi có tối đa 500 câu.

- **Excel** dùng [file mẫu](public/mau-de-thi.xlsx). Mỗi câu chiếm một dòng. Giữ tiêu đề cột, thay các ví dụ và lưu dưới dạng `.xlsx`. Dolphin đọc các trang tính hiển thị có bảng câu hỏi, theo thứ tự trong file. Với công thức, lưu lại file trong Excel để có giá trị đã tính. Hình vẽ và định dạng ô không được nhập.
- **LaTeX** dùng [file mẫu `.tex`](public/mau-de-thi.tex). Mỗi câu đặt trong một khối `ex`, `cau` hoặc `bt`. Dùng `\choice` và đánh dấu `\True` cho một hoặc nhiều phương án đúng, `\choiceTF` cho đúng sai, `\shortans{...}` cho trả lời ngắn và `\loigiai{...}` cho lời giải. Với câu đúng sai mà tất cả các ý đều sai, hãy chọn từng ý ở bản xem trước. Dolphin không thực thi TeX, tải hình bên ngoài hay biên dịch TikZ.
- **Word, PDF có văn bản, TXT, Markdown** (có [file Word mẫu](public/mau-de-thi.docx) đủ các loại câu) dùng dòng mở đầu như `Câu 1.` hoặc `Question 1:`. Đặt các lựa chọn `A.`, `B.` trên cùng dòng hoặc riêng dòng. Trong Word có thể gạch chân chữ cái đúng. Với đề nhiều phần, dùng tiêu đề như `PHẦN II. Đúng sai` và `PHẦN III. Trả lời ngắn`.
- **Công thức Word** hỗ trợ Equation của Word (OMML), MathML và một số dạng MathType nhúng (MTEF 5). Dolphin chuyển công thức đọc được sang LaTeX. Nếu chỉ còn ảnh xem trước hoặc hiện cảnh báo, hãy kiểm tra lại từng câu. Tệp MathType cũ chỉ có ảnh WMF/EMF có thể cần đổi sang Equation trong Word trước khi nhập.
- **Ảnh và PDF scan** có nút **Đọc trên máy**. Lần đầu dùng cần tải khoảng 8,4 MB dữ liệu OCR tiếng Việt và tiếng Anh từ Dolphin. Tệp đề ở trong trình duyệt. PDF hỗn hợp chỉ dùng OCR cho trang có dưới 20 ký tự. Hãy kiểm tra thứ tự, hình, dòng toán và đáp án, nhất là đề hai cột hoặc ảnh mờ. Nút **Trích xuất bằng AI** gửi tệp đến dịch vụ AI đã cấu hình ở máy chủ. Chọn cách đọc trước khi sửa bản xem trước.

- **Đọc vùng bằng AI** trong phần **Đối chiếu và cắt đề** cho PDF và ảnh. Chọn hoặc vẽ một khung, chọn văn bản, LaTeX, phương án hoặc tách câu. Kiểm tra rồi áp dụng. Cần máy chủ phục vụ `/api/import/extractDocument`, tài khoản giáo viên hoặc quản trị viên và `GEMINI_API_KEY` đặt ở máy chủ. Giới hạn 6 lần/phút dùng chung với tính năng đọc cả tệp.
- **Nhận diện trang bằng AI** trong **Đối chiếu và cắt đề** đọc từ 1 đến 6 trang PDF hoặc ảnh liên tiếp. Chọn cả hai trang khi một câu bị ngắt trang. Mỗi trang dùng một lượt AI. Kiểm tra nội dung trước khi xác nhận gửi vì tính năng này gửi cả trang, kể cả phần có đáp án. Có thể chọn đọc riêng một vùng để giới hạn dữ liệu gửi đi.
- **Đối chiếu kết quả** với trang gốc, nhất là đề nhiều cột, ảnh nghiêng, biểu thức phức tạp và đáp án đánh dấu màu. Điểm nhận diện 0–100 kết hợp thông tin từ bộ đọc với quy tắc kiểm tra. Đây là gợi ý ưu tiên rà soát, không phải xác suất đúng. Với bảng nhiều mã đề, chọn đúng mã rồi kiểm tra các câu có dấu mâu thuẫn.
- **Chỉnh sửa hàng loạt** cho phép chọn khoảng câu, sửa loại, số và đáp án, tạo nhóm đọc chung, cố định câu hoặc phương án. Dùng tách và ghép để sửa chỗ ngắt câu sai. Khi đảo đề, các nhóm liền nhau được giữ cùng nhau trong từng phần. Đề nguyên bản luôn giữ thứ tự.
- **Đề nguyên bản** dùng PDF hoặc ảnh. Xác nhận thêm câu từ bản xem trước hoặc dùng **Tạo phiếu theo số câu** và dán đáp án. Chọn **Duyệt đề nguyên bản**. Kiểm tra vùng che, bỏ trang đáp án, gán trang cho câu và duyệt từng trang. Giới hạn 200 trang. Ảnh xuất bản có thể chứa đáp án nếu bỏ sót vùng cần che.
- **Khôi phục nháp** trên cùng trình duyệt và tài khoản. Chờ **Đã lưu nháp** trước khi đóng. IndexedDB lưu cả tệp gốc, nội dung đề, vùng cắt, vùng che và tiến độ duyệt, trừ mật khẩu đề. Dữ liệu có thể mất nếu xóa bộ nhớ trình duyệt hoặc hết dung lượng. Trên máy dùng chung, xóa nháp khi hoàn tất.
- **Lưu ảnh** cần triển khai giao diện cùng API `/api/exam/storeExamImage` và `/api/exam/getExamImage`. Giáo viên hoặc quản trị viên tải tối đa 490 ảnh mỗi đề, mỗi ảnh tối đa 4 triệu ký tự data URL (khoảng 3 MB). Máy chủ lưu ảnh mới trong Cloudflare R2 (hoặc Firestore khi chưa cấu hình R2) và kiểm tra quyền đọc theo đề, lượt thi và quyền xem lại trước khi cấp link có hạn 1 phút. Các liên kết ImgBB cũ vẫn công khai và chưa được chuyển sang kho mới.
- **Kiểm tra đề** hiển thị các câu lỗi và cảnh báo ở bản xem trước và danh sách đã thêm. Chọn một dòng để sửa. Xem thêm [phân tích và giới hạn](AZOTA_IMPORT_ANALYSIS.md).

Ví dụ cho phần đúng sai và trả lời ngắn

```text
PHẦN II. Đúng sai
Câu 1. Xét từng phép tính.
a) 2 + 3 = 5
b) 3 × 4 = 10
c) 6 : 2 = 3
d) 7 − 2 = 6
Đáp án: ĐSĐS

PHẦN III. Trả lời ngắn
Câu 1. Thủ đô Việt Nam là gì?
Đáp án: Hà Nội | Ha Noi
```

Với trắc nghiệm, dùng `Đáp án: B` sau mỗi câu hoặc đặt bảng cuối đề dưới dòng `ĐÁP ÁN`, chẳng hạn `1-B 2-A 3-D`. Khi đánh số lại, ghi tên phần tương ứng trước từng nhóm đáp án. Nếu có phần lời giải đánh số, đặt tiêu đề `LỜI GIẢI CHI TIẾT` sau bảng đáp án.

Ở **Xem trước**, dùng **Sửa câu đầu tiên** để đi tới lỗi hoặc **Dán đáp án còn thiếu** để điền nhanh câu chọn một đáp án. Số câu khi dán là số hiển thị trong bản xem trước. Kiểm tra các câu rồi xác nhận thêm vào đề.

### Đối chiếu trước khi nhập

1. Trong **Nhập tài liệu**, chọn **Đối chiếu Word** để đọc theo đoạn hoặc **Đối chiếu và cắt đề** để xem trang PDF, ảnh và vùng nhận diện. Bấm **Đối chiếu** bên cạnh một câu để đến thẳng vị trí của câu đó.
2. Chọn câu và mục cần sửa. Kéo bên trong khung để di chuyển, kéo góc để thay đổi kích thước, hoặc kéo trên chỗ trống của trang để tạo vùng mới. Nếu chưa có câu nào, vẽ vùng thủ công rồi chọn đáp án.
3. Chọn **Thay bằng ảnh** hoặc **Chèn thêm ảnh** để giữ hình cạnh văn bản. **Giữ ảnh cả câu** và **Giữ ảnh toàn đề** xử lý từng mục có khung riêng để phương án vẫn có thể đảo thứ tự. Kiểm tra kỹ vùng chứa dấu đáp án hay lời giải và phần đọc chung của nhóm câu.
4. Bấm **Áp dụng** để cập nhật bản xem trước. Kiểm tra lại trước khi xác nhận thêm câu. Tệp gốc và tọa độ không lưu cùng đề. Ảnh đã chọn được xử lý như hình minh họa khi xuất bản.


## Bảo vệ đáp án và bài nộp

Backend chạy trên Vercel (`/api/exam/<method>`, mã nguồn ở `api/` và `functions/`)
quản lý lượt thi, hạn giờ, lưu câu trả lời và chấm điểm qua Firebase Admin SDK.
Đáp án/lời giải nằm trong examSecrets và submissionSecrets, học sinh không đọc
trực tiếp được. API xem lại chỉ trả đáp án theo quyền và lịch công bố của đề.
Chủ sở hữu đề vẫn xem và chấm lại bài qua API. Trình duyệt không tự ghi điểm.

Lượt đang làm dở được khôi phục theo mã và hạn giờ máy chủ; khi hết giờ chỉ chấm
câu trả lời đã đồng bộ trước hạn. Bản nháp không chứa đáp án/lời giải. Lượt hết giờ mà
học sinh chưa nộp được máy chủ tự nộp (`finishExpiredAttempts`) khi học sinh mở trang
chủ/đề thi hoặc giáo viên mở danh sách bài nộp; bài nộp đó có cờ `autoSubmitted`.

Xem [SECURITY_DEPLOYMENT.md](SECURITY_DEPLOYMENT.md) để cài backend, thiết lập App
Check, chạy Emulator, kiểm tra/chuyển dữ liệu cũ và triển khai đồng bộ. Firebase
gói Spark là đủ; bản mới cần `FIREBASE_SERVICE_ACCOUNT` trên Vercel và site key App
Check. Chỉ push Git hoặc chỉ deploy Rules chưa đủ.

## Cấu trúc

```text
src/
├── main.jsx                     # Entry point, CSS và providers
├── app/                         # Ghép các tính năng thành ứng dụng
│   ├── App.jsx
│   ├── layouts/                 # AppLayout, Navigation
│   ├── providers/               # AppProviders
│   ├── router/                  # Route và lazy loading
│   └── styles/                  # CSS toàn cục
├── features/
│   ├── auth/                    # Đăng nhập, context, hook và bảo vệ route
│   │   ├── components/
│   │   ├── context/
│   │   ├── hooks/
│   │   ├── pages/
│   │   └── providers/
│   ├── exams/                   # Tạo đề, quản lý, làm bài và kết quả
│   │   ├── components/          # TeacherSidebar
│   │   ├── pages/
│   │   └── parsers/             # Đọc đề, xử lý công thức Word, PDF và OCR
│   ├── assistant/
│   │   ├── components/          # Chat và nút mở trợ lý
│   │   └── services/            # Tích hợp Gemini
│   ├── friends/pages/
│   └── home/
│       ├── pages/               # LandingPage
│       └── content/             # Nội dung footer
└── shared/                      # Mã dùng chung
    ├── components/              # Modal, MathText, RichTextRenderer
    ├── config/                  # Firebase
    ├── hooks/                   # useDocumentTitle
    ├── math/                    # ASCII Math, MathML, MathType, chuẩn hóa LaTeX
    └── utils/                   # Văn bản, tô màu mã nguồn, xử lý lỗi

api/exam/[method].js             # Route Vercel: xác minh token/App Check rồi gọi backend
functions/                       # Backend đề thi (examService), chính sách, migration
tests/                           # Unit, trình duyệt (Playwright + Edge) và Emulator
public/                          # Logo và tệp đề mẫu
archive/                         # Snapshot, template và chat cũ để tra cứu
```

## Quy ước phát triển

- `app` quản lý router, layout và providers; logic nghiệp vụ nằm trong `features`.
- Mã riêng của một tính năng nằm trong thư mục tính năng đó. Chỉ tạo thư mục
  `components`, `hooks`, `services`, `parsers` khi có mã cần đặt vào.
- `shared` không import từ `features` hoặc `app`.
- Khi cần dùng một tính năng khác, ưu tiên API nhỏ có tên rõ ràng (ví dụ `useAuth`);
  tránh import page của tính năng khác.
- Import nội bộ cùng tính năng dùng đường dẫn tương đối. Import giữa các phần
  dùng alias `@/`, được khai báo trong `vite.config.js` và `jsconfig.json`.
- Các trang nặng được lazy-load tại `app/router/AppRoutes.jsx`.
- Mã trong `archive` được loại khỏi ESLint và không được import vào `src`.
  Muốn phục hồi, chuyển mã về tính năng phù hợp và cập nhật import trước.

Các trang đề thi lớn hiện vẫn giữ nguyên logic. Khi bổ sung chức năng, tách UI
thành component, state/effect thành hook và truy cập dữ liệu thành service trong
`features/exams`, thay vì tiếp tục mở rộng page.
