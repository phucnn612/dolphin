# Cấu hình trình duyệt và thiết bị cho kỳ thi Dolphin (dành cho quản trị viên nhà trường)

Tài liệu tổng hợp ngày 21/12/2026 từ tài liệu chính thức của Google Chrome Enterprise và
Microsoft Learn (danh sách nguồn ở cuối). Tên và giá trị chính sách có thể thay đổi theo phiên
bản trình duyệt. Hãy kiểm tra trang chính sách tương ứng trước khi áp dụng, và thử trên một
nhóm máy nhỏ trước kỳ thi.

Dolphin **không** thay đổi Registry, Group Policy hay cài phần mềm trên máy học sinh. Mọi cấu hình
dưới đây do quản trị viên áp dụng bằng công cụ quản lý của nhà trường.

## 1. Website làm được gì, chính sách thiết bị làm được gì

| Nhu cầu | Dolphin (trang web) tự làm | Cần chính sách trình duyệt/thiết bị |
|---|---|---|
| Toàn màn hình, phát hiện thoát | Yêu cầu toàn màn hình (Cấp 1, Cấp 2), khóa bài khi thoát (Cấp 2) | Chế độ kiosk để không thoát được |
| Màn hình phụ | Kiểm tra bằng Window Management API (Chrome/Edge máy tính) | Khóa cấu hình hiển thị trên thiết bị |
| Chuyển tab, cửa sổ, mất tiêu điểm | Che đề ngay, khóa bài, ghi nhận và báo giáo viên | Kiosk / Take a Test để không chuyển được |
| Phím Esc, phím Windows khi toàn màn hình | Keyboard Lock API giữ Esc, Meta (cần giữ Esc để thoát) | Không chặn được Ctrl+Alt+Del, Alt+Tab trên mọi hệ điều hành |
| Sao chép, dán, kéo thả, in | Chặn và ghi nhận trong trang thi | `PrintingEnabled`, chính sách clipboard |
| Chụp màn hình | Chỉ nhận một số phím (PrintScreen, Win+Shift+S trên một số máy); che đề khi rời trang | `ScreenCaptureAllowed`, `WebCaptureEnabled` (Edge), Take a Test, `DisableScreenshots` (ChromeOS) |
| Chia sẻ màn hình | Không thấy được | `ScreenCaptureAllowed` và các danh sách `*CaptureAllowedByOrigins` |
| Tiện ích mở rộng | Không thấy được | `ExtensionSettings`, `ExtensionInstallBlocklist`, `ExtensionInstallAllowlist` |
| Trợ lý AI tích hợp đọc nội dung trang | Không thấy được, không chặn được | Chrome: `GeminiSettings`, `GenAiDefaultSettings`; Edge: `EdgeEntraCopilotPageContext`, `Microsoft365CopilotChatIconEnabled`, `HubsSidebarEnabled` |
| Công cụ nhà phát triển | Chặn phím tắt F12, Ctrl+Shift+I/J/K, Ctrl+U trong trang | `DeveloperToolsAvailability` |
| Thiết bị được quản lý | Báo nếu trình duyệt cung cấp Device Attributes API (kiosk, ứng dụng web do chính sách cài) | Kiosk / managed guest session |
| Điều khiển tự động (WebDriver) | Ghi nhận `navigator.webdriver` cho giáo viên, không tự từ chối | — |

Trang thi Cấp 2 có mục **Kiểm tra trình duyệt** ở sảnh chờ: HTTPS, không nằm trong khung trang
khác, hỗ trợ kiểm tra màn hình, toàn màn hình, Keyboard Lock, dấu hiệu điều khiển tự động và thiết
bị được quản lý (nếu trình duyệt cho biết). Kết quả gửi kèm lượt thi để giáo viên xem trong báo cáo
giám sát. Dolphin không đọc được danh sách tiện ích, trợ lý AI, phần mềm quay màn hình hay chương
trình khác ngoài trình duyệt.

## 2. Google Chrome (Windows, macOS, ChromeOS)

Cách áp dụng: Google Admin console (Chrome Browser Cloud Management hoặc ChromeOS), mẫu ADMX của
Chrome qua Group Policy/Intune. Kiểm tra trên máy học sinh tại `chrome://policy`.

| Mục tiêu | Chính sách | Giá trị đề xuất trong phòng thi |
|---|---|---|
| Chặn mọi tiện ích, chỉ cho phép tiện ích nhà trường | `ExtensionSettings` | `{"*": {"installation_mode": "blocked"}, "<id tiện ích được phép>": {"installation_mode": "allowed"}}` |
| (cách cũ, tương đương) | `ExtensionInstallBlocklist` / `ExtensionInstallAllowlist` | `*` / danh sách ID được phép |
| Tắt chế độ nhà phát triển tiện ích | `ExtensionDeveloperModeSettings` | Không cho phép |
| Tắt Gemini trong Chrome | `GeminiSettings` | `1` (không khả dụng) |
| Tắt mặc định các tính năng AI tạo sinh | `GenAiDefaultSettings` | `2` (tắt); chỉ đặt được trong Admin console theo tài liệu Google |
| Tắt AI trong DevTools | `DevToolsGenAiSettings` | `2` |
| Tắt chia sẻ nội dung trang với AI Mode/Lens | `SearchContentSharingSettings` | Giá trị “không cho phép” theo trang chính sách |
| Chặn chia sẻ màn hình từ trang web | `ScreenCaptureAllowed` | `false`; chỉ thêm trang cần thiết vào `ScreenCaptureAllowedByOrigins`, `WindowCaptureAllowedByOrigins`, `TabCaptureAllowedByOrigins`, `SameOriginTabCaptureAllowedByOrigins` |
| Chặn chụp màn hình (ChromeOS) | `DisableScreenshots` | `true` |
| Chặn công cụ nhà phát triển | `DeveloperToolsAvailability` | `2`; thêm `view-source:*` vào `URLBlocklist` |
| Tắt cửa sổ ẩn danh (để chính sách tiện ích luôn áp dụng) | `IncognitoModeAvailability` | `1` |
| Chặn in | `PrintingEnabled` | `false` |

Lưu ý: khi đã đặt `ExtensionSettings`, chính sách này ghi đè `ExtensionInstallBlocklist` và
`ExtensionInstallAllowlist`. Tiện ích đã cài sẽ bị vô hiệu hóa khi bị chặn.

Chế độ thi tập trung trên ChromeOS: dùng **Kiosk** (ứng dụng web một trang, mở URL thi Dolphin)
hoặc **managed guest session** có các chính sách trên. Theo ghi chú phát hành của Google, Chrome Apps
không còn chạy trong phiên kiosk từ ChromeOS 151; hãy dùng kiosk ứng dụng web. Chế độ khóa
(“locked mode”) của Google Forms chỉ áp dụng cho Google Forms, không áp dụng cho Dolphin.

## 3. Microsoft Edge (Windows, macOS)

Cách áp dụng: Intune (Settings catalog), Group Policy với mẫu ADMX của Edge, hoặc Microsoft 365
admin center cho Copilot. Kiểm tra tại `edge://policy`.

| Mục tiêu | Chính sách | Giá trị đề xuất trong phòng thi |
|---|---|---|
| Chặn mọi tiện ích, chỉ cho phép tiện ích nhà trường | `ExtensionSettings` hoặc `ExtensionInstallBlocklist` = `*` kèm `ExtensionInstallAllowlist` | Như Chrome |
| Copilot không đọc nội dung trang (tài khoản Entra) | `EdgeEntraCopilotPageContext` | Tắt |
| Ẩn biểu tượng Copilot Chat | `Microsoft365CopilotChatIconEnabled` | Tắt (ưu tiên hơn `HubsSidebarEnabled` khi đặt cả hai) |
| Tắt thanh bên (kèm ứng dụng thanh bên) | `HubsSidebarEnabled` | Tắt |
| Chặn chia sẻ màn hình từ trang web | `ScreenCaptureAllowed` | Tắt; danh sách `*CaptureAllowedByOrigins` để trống trừ trang cần thiết |
| Tắt công cụ chụp trang của Edge | `WebCaptureEnabled` | Tắt |
| Chặn công cụ nhà phát triển | `DeveloperToolsAvailability` | `DeveloperToolsDisallowed` (2) |
| Tắt InPrivate | `InPrivateModeAvailability` | `1` (tắt) |
| Chặn in | `PrintingEnabled` | Tắt |

Lưu ý theo ghi chú phát hành Edge năm 2026: chính sách thanh bên và tiện ích có thể không còn ẩn
Copilot Chat. Hãy dùng chính sách Copilot riêng ở trên và kiểm tra thực tế trên máy thi.

Chế độ thi tập trung trên Windows:

- **Take a Test** (Windows Education): ứng dụng khóa máy, chạy trên màn hình khóa Windows, in và
  chụp màn hình tắt theo mặc định, thoát bằng Ctrl+Alt+Del. Cấu hình bằng Intune (mẫu hồ sơ
  *Secure assessment (Education)*), CSP, gói cấu hình hoặc Settings. Có thể mở bằng liên kết
  `ms-edu-secureassessment:<URL>#enforceLockdown`; chỉ khóa máy khi mở qua ứng dụng Take a Test.
- **Edge kiosk mode** với Assigned Access (một ứng dụng, mở URL Dolphin).

Hãy thử Dolphin trong Take a Test hoặc kiosk trước kỳ thi: nếu môi trường không có Window
Management API, học sinh không qua được bước kiểm tra màn hình của Cấp 2. Khi đó thiết bị đã bị
khóa ở mức hệ điều hành, giáo viên có thể bật “Cho phép điện thoại và máy tính bảng” để Dolphin
dùng mức kiểm tra phù hợp với khả năng trình duyệt.

## 4. Quy trình đề xuất trước kỳ thi

1. Tạo nhóm thiết bị (OU/nhóm Intune) “Phòng thi”, áp dụng chính sách mục 2–3 cho nhóm này.
2. Mở `chrome://policy` / `edge://policy` trên một máy thử, xác nhận chính sách có trạng thái OK.
3. Đăng nhập tài khoản học sinh thử nghiệm, mở một đề Cấp 2, xem mục **Kiểm tra trình duyệt**.
4. Thử: tiện ích bị chặn, nút Copilot/Gemini không xuất hiện, chia sẻ màn hình bị từ chối,
   PrintScreen bị chặn (ChromeOS/Take a Test), thoát toàn màn hình khóa bài.
5. Sau kỳ thi, gỡ nhóm “Phòng thi” nếu các chính sách không cần cho học tập hằng ngày.

Ví dụ minh họa giá trị Registry do Group Policy tạo ra (để quản trị viên đối chiếu, **không**
dùng để chạy trên máy học sinh):

```
HKLM\SOFTWARE\Policies\Google\Chrome    ScreenCaptureAllowed (DWORD) = 0
HKLM\SOFTWARE\Policies\Google\Chrome    GeminiSettings (DWORD) = 1
HKLM\SOFTWARE\Policies\Microsoft\Edge   ScreenCaptureAllowed (DWORD) = 0
HKLM\SOFTWARE\Policies\Microsoft\Edge   WebCaptureEnabled (DWORD) = 0
```

## 5. Giới hạn còn lại

- Không trang web nào kiểm soát được điện thoại hoặc máy thứ hai, máy ảnh, hay người ngồi cạnh.
- Phần mềm chụp/quay màn hình của hệ điều hành và phím tắt hệ thống chỉ chặn được bằng chính sách
  thiết bị hoặc ứng dụng khóa máy.
- Học sinh có thể đọc đề rồi hỏi AI trên thiết bị khác. Dolphin giảm rủi ro bằng đề từng câu,
  dấu nhận diện, biến thể riêng, câu xác minh hiểu bài và nhật ký giám sát; giáo viên quyết định
  sau khi xem xét bối cảnh.

## Nguồn

- Chrome Enterprise: [GeminiSettings](https://chromeenterprise.google/policies/gemini-settings/),
  [GenAiDefaultSettings](https://chromeenterprise.google/policies/gen-ai-default-settings/),
  [DevToolsGenAiSettings](https://chromeenterprise.google/intl/en_au/policies/dev-tools-gen-ai-settings/),
  [SearchContentSharingSettings](https://chromeenterprise.google/policies/search-content-sharing-settings/),
  [Gemini in Chrome](https://support.google.com/chrome/a/answer/16291696),
  [DeveloperToolsAvailability](https://chromeenterprise.google/policies/developer-tools-availability/),
  [ExtensionInstallBlocklist](https://chromeenterprise.google/policies/extension-install-blocklist/),
  [ExtensionSettings](https://support.google.com/chrome/a/answer/9867568),
  [ExtensionDeveloperModeSettings](https://chromeenterprise.google/intl/en_ca/policies/extension-developer-mode-settings/),
  [Kiosk trên ChromeOS](https://support.google.com/chrome/a/answer/7358722).
- Microsoft: [EdgeEntraCopilotPageContext](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/edgeentracopilotpagecontext),
  [Manage Copilot Chat](https://learn.microsoft.com/en-us/copilot/manage/manage-copilot-chat),
  [ScreenCaptureAllowed](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/screencaptureallowed),
  [DeveloperToolsAvailability](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/developertoolsavailability),
  [ExtensionInstallBlocklist](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/extensioninstallblocklist),
  [ExtensionSettings](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-manage-extensions-ref-guide),
  [Danh mục chính sách Edge](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies),
  [Ghi chú phát hành Edge](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-relnote-archive-stable-channel),
  [Take tests in Windows](https://learn.microsoft.com/en-us/education/windows/take-tests-in-windows),
  [Take a Test kiosk](https://learn.microsoft.com/en-us/education/windows/edu-take-a-test-kiosk-mode),
  [Take a Test technical reference](https://learn.microsoft.com/en-us/education/windows/take-a-test-app-technical).
