# Implementation Plan — UX/UI cho đơn vị nuôi trồng

**Trạng thái** · Đề xuất chờ phê duyệt, ngày 30/11/2026.

**Mục tiêu** · Chủ đơn vị theo dõi và điều hành từ tổng quan đến hồ sơ cần xử lý. Nhân viên mở được ao, vụ và thao tác được giao ngay tại hiện trường. Hai trải nghiệm dùng chung mô hình thông tin và Design System.

**Kiến trúc** · Shell theo tài khoản `FARMER`, menu dựa trên tư cách thành viên và quyền hiện hành. Giữ các URL nghiệp vụ làm đích điều hướng. Thay màn hình chỉ có bộ chọn bằng danh sách hoặc hồ sơ có ngữ cảnh. Định nghĩa thiết kế và nhiệm vụ nằm trong tài liệu này.

**Stack** · Vue 3, Vue Router, Pinia, TypeScript, Vuestic UI 1.10, CSS variables, Material Icons, Be Vietnam Pro, Node test runner và Playwright tích hợp hiện có.

## 1. Phạm vi và bằng chứng khảo sát

- Mốc mã nguồn `56c2d5e`. Khoanh vùng theo `frontend/src/router/index.ts`, gồm trang chính, route sâu, route tương thích cũ, trang tài khoản và nhánh dùng chung. Đọc template, trạng thái, handler và store liên quan. Đối chiếu `FARMING-ORGANIZATION.md`, `FARMING-LOG-BLOCKCHAIN-FLOW.md`, service/repository Node, và kịch bản tích hợp.
- Codebase Memory project `home-vantuong-project-seafood-provenance-system`, generation `2026-11-29T09:54:38Z`. Kiểm tra độ phủ trên 122 đường dẫn ứng viên, truy vấn 13 kết quả, truy vết hai chiều một bước và đối chiếu snippet. Chỉ mục cũ hơn mã hiện tại ở nhiều file, và snippet `requirePondAction` lệch dòng trong khi `requireOwner` vắng. Các kết luận về quyền và danh sách route dựa trên mã đọc trực tiếp. Dùng `pond-access.js`, `organizations.service.js` và repository hiện hành làm nguồn ưu tiên.
- Dùng Brainstorming để so sánh cấu trúc theo vai trò, UI/UX Pro Max để rà điều hướng, mật độ, chạm và khả năng tiếp cận, UI Styling để xác định hành vi của primitive, Design System để định nghĩa token ba lớp, Writing Plans để chia task và cổng nghiệm thu. Chọn Vuestic và font tiếng Việt có sẵn.
- Khảo sát Playwright trên giao diện hiện có với phản hồi đọc giả lập trong phiên trình duyệt riêng. Kiểm tra 8 lượt mở trang: chủ ở 1440 px xem tổng quan, Cơ sở và Nhân viên; nhân viên ở 390 px xem tổng quan, điểm vào Nhật ký và danh sách ao; nhân viên chưa có ao xem tổng quan và thông tin nơi làm việc. Xác nhận bộ chọn cơ sở/ao/vụ được hiển thị ngay cả khi nhân viên chỉ có một cơ sở. Các lượt kiểm này chỉ xác nhận cách render. Kiểm thử đăng nhập thật, thao tác ghi và dữ liệu đầy đủ là cổng đầu của giai đoạn triển khai.
- Baseline ban đầu từ `frontend` bằng `node --test` đạt 9/9 tệp kiểm thử. Giai đoạn khảo sát chưa chạy suite toàn luồng có Supabase/Auth/PostgREST và blockchain. Các giả thuyết về thói quen làm việc tại ao được gắn với bài kiểm tra thao tác ở phase cuối.

### Hiện trạng và cơ hội

| Bằng chứng hiện tại | Tác động và quyết định |
| --- | --- |
| `App.vue` chọn dashboard FARMER tại `/`. `AppNavbar.vue` chung chứa logo, nhóm menu, đổi đơn vị, breadcrumbs và tài khoản. | Tạo shell nuôi trồng riêng. Giữ nguồn xác định phiên và phạm vi trong App/store, ưu tiên cấp trang hoặc hồ sơ trong tiêu đề. |
| `FarmWorkspace.vue` yêu cầu chọn cơ sở, rồi ao, rồi vụ ở các luồng tương ứng, sau đó bấm mở. | Vào thẳng ao/vụ từ danh sách hoặc liên kết công việc. Chọn tiếp khi thật sự có nhiều khả năng. |
| Dashboard chung trộn biến thể chủ/nhân viên. Kết quả chi tiết lấy tối đa 8 vụ ở dashboard. Chi tiết cơ sở lấy tối đa 12 vụ. | Hai bố cục ưu tiên công việc khác nhau. Ghi rõ phạm vi trên số đếm, hàng chờ và liên kết xem thêm. |
| Cơ sở/ao dùng card kèm nhiều nút, nhân sự dùng bảng, nhật ký và vụ có cả danh sách, menu, dialog và drawer. | Chuẩn hóa khung danh sách và cách mở hồ sơ, giữ cách trình bày từng miền theo nhu cầu đọc. Công việc lặp tại ao dùng hàng/thẻ bấm được bằng một thao tác có nhãn. |
| `HarvestModal.vue` chứa biểu mẫu, lịch sử, lô, QR và một modal vận chuyển nữa. Một số xác nhận dùng `window.confirm`. | Mở một bề mặt thu hoạch theo vụ, chuyển nội dung giữa các phần. Xác nhận nghiệp vụ lớn nêu rõ đối tượng và tác động. Giữ một lớp tương tác có focus tại một thời điểm. |
| `LotsPage.vue` phân trang phía server, `ProductionPage.vue` tổng hợp theo tháng/loài/cơ sở/ao, `LotReportPage.vue` dùng chung bản quản lý và bản công khai. | Đặt tra cứu và thống kê vào nhóm Báo cáo. Cải thiện bản xem quản lý bằng phần bao có điều kiện, giữ nội dung và ngắt trang in. |

### Quyền hiện hành và ranh giới UX

| Trải nghiệm | Quy tắc phải bảo toàn |
| --- | --- |
| Chủ nông hộ hoặc doanh nghiệp | Đăng ký nhánh nuôi trồng tạo `OWNER` của `FARMING_UNIT`. Hai nhóm dùng chung mô hình quản lý đơn vị. Chủ quản lý hồ sơ đơn vị, cơ sở, ao, nhân viên, toàn bộ tác vụ sản xuất trong phạm vi được cấp và thấy menu báo cáo. `MANAGE` và `can_manage` là tín hiệu nghiệp vụ ở hồ sơ, không suy ra từ nhãn giao diện. |
| Nhân viên | Cùng role hệ thống `FARMER`, có tối đa một việc làm đang hoạt động, một cơ sở và quyền theo từng ao. `READ` là cơ sở của grant. Không có ao được giao vẫn thấy thông tin nơi làm việc/tài khoản. Kết thúc việc làm đồng thời kết thúc phân công của giai đoạn đó. |
| Hành động theo ao | Giữ danh sách `READ`, `BATCH_CREATE`, `BATCH_EDIT`, `LOG_CREATE`, `LOG_EDIT`, `LOG_CONFIRM`, `HARVEST_CREATE`, `HARVEST_EDIT`, `HARVEST_CONFIRM`, `TRANSPORT_CREATE`. Có quyền trên ao A không tạo nút ở ao B. Xóa vụ và quản trị ao theo `MANAGE`. |
| Nhật ký | Chỉnh nháp cần `LOG_EDIT` và là tác giả hoặc quản lý ao. Đính chính hồ sơ đã xác nhận cần quản lý ao cùng `LOG_EDIT` và `LOG_CONFIRM`. Thu hồi cần quản lý ao và `LOG_CONFIRM`. Xác nhận nháp, upload, kiểm tra Blockchain và lịch sử giữ các điều kiện hiện có. |
| Thu hoạch, chuyến, QR | Tạo nháp/sửa/xác nhận theo từng quyền. Xác nhận ngay cần quyền tạo và xác nhận. Trạng thái vụ và phiên bản bản nháp ràng buộc thao tác. Tạo chuyến dùng cờ `can_create_transport` trả về, gán bên nhận theo quyền/trạng thái và người tạo chuyến hiện có. Hiển thị nút QR theo `canIssue`, `canReissue`, `canRevoke`; thao tác đã cho phép được giữ. |
| Báo cáo và URL trực tiếp | Menu hiện tại chỉ hiện cho chủ và ADMIN. Router cho cả `FARMER`/ADMIN vào ba route quản lý lô/thống kê/báo cáo. Backend `lots.validation.js` chấp nhận `FARMER`/ADMIN, `lots.repository.js` lọc theo `READ` của ao. Giữ khả năng vào trực tiếp và dữ liệu theo phạm vi cho nhân viên; menu nhân viên không thêm mục báo cáo quản trị. Không thắt/chuyển quyền trong đợt này. |
| Mất quyền và đổi phiên | Giữ cơ chế `App.vue` chọn membership theo route, đổi đơn vị, reset domain store, xử lý 401, nhận sự kiện mất scope 403/404 và đăng xuất qua tab. Khi quyền thay đổi, đóng bề mặt trên bản ghi ngoài phạm vi, xóa cache giao diện thuộc phạm vi cũ và đưa về liên kết an toàn. |
| Các role khác và khách | Giữ trải nghiệm admin, vận chuyển, phân phối, home công khai, truy xuất công khai và PDF công khai. Render khác biệt ở đường dẫn dùng chung bằng điều kiện hiện có; giữ route, redirect, API và hợp đồng dữ liệu cho mọi role. |

### Hợp đồng cần chụp ở baseline

Các đường dẫn sau tính từ `/api`. Đối chiếu URL thực tế của từng store/handler khi kiểm. Dùng bộ hợp đồng này khi tách presentation khỏi logic ghi.

| Miền | Hợp đồng hiện hành cần giữ |
| --- | --- |
| Đơn vị và nhân sự | `GET /organizations/workspace`, `PATCH /organizations/:orgId`, `GET/POST /organizations/:orgId/staff`. POST thêm giữ header `Idempotency-Key`. `PUT .../staff/:membershipId/ponds` gửi toàn bộ `grants`; `PATCH .../staff/:membershipId` gửi `active: false`. Gửi lại bằng POST suffix `/resend`; hủy bằng DELETE activation. |
| Xác nhận nơi làm việc | `POST /auth/staff-setup` theo loại thông tin xác thực hiện có; `POST /organizations/staff-activation/preview` và `/confirm` giữ token theo hợp đồng. |
| Cơ sở, ao, vụ | Giữ GET/POST ở danh sách và PATCH/DELETE bản ghi ở đường dẫn lồng `/farms/:farmId/ponds/:pondId/batches` và các cấp cha tương ứng; giữ GET lịch sử vụ. Đính chính dùng phiên bản và lý do hiện tại; mã ao/mã vụ sinh tự động, số liệu thực tế của vụ trong form đính chính chỉ đọc. |
| Nhật ký | Giữ `GET /farming-logs/batch/:batchId`, GET `/verify` và POST multipart `/images` tại scope vụ. Tạo bằng POST `/farming-logs`, sửa nháp PATCH và xác nhận/đính chính/thu hồi bằng POST trên bản ghi, lịch sử bằng GET. Giữ trạng thái nghiệp vụ và kết quả xác minh riêng biệt. |
| Thu hoạch và vận chuyển | Dưới URL vụ theo ao, giữ GET/POST `/harvests`, POST `/harvests/drafts`, PATCH bản nháp và POST `/confirm`. Giữ GET/POST `/lots/:lotId/transports`, GET `/transports/recipients`, PATCH `/transports/:transportId/recipient`. Giữ URL QR mà panel nhận và điều kiện endpoint cũ cho thu hồi/cấp lại. |
| Báo cáo | Giữ GET `/lots/options`, `/lots`, `/lots/production`, `/lots/:id/report` và API riêng của bản công khai. Giữ tải theo bộ lọc, query phân trang và phân biệt trạng thái lô/QR. |

## 2. Thiết kế được đề xuất

### Kiến trúc thông tin và shell

So sánh ba cấu trúc. Một dashboard đồng nhất có lợi khi bảo trì nhưng kéo ưu tiên báo cáo vào luồng thao tác tại ao. Hai ứng dụng tách biệt tạo khác biệt mạnh nhưng nhân đôi route, biểu mẫu và xử lý quyền. Chọn **hai trang vào, một shell nuôi trồng và một bộ hồ sơ dùng chung**. Chủ ưu tiên vận hành nhiều cơ sở, nhân viên ưu tiên đối tượng đang thao tác và ghi dữ liệu từ điện thoại.

- **Chủ đơn vị**: Tổng quan → Sản xuất (Cơ sở, Ao, Vụ, Nhật ký) → Thu hoạch và vận chuyển (Thu hoạch, Vận chuyển) → Báo cáo (Lô thu hoạch, Sản lượng) → Đơn vị (Thông tin đơn vị, Nhân viên). Điều hướng đặt tên theo nghiệp vụ, group có thể thu gọn trên desktop. Trên mobile dùng một menu mở từ header.
- **Nhân viên**: Việc của tôi (`/`) → Ao được giao → Vụ nuôi và Nhật ký → Thu hoạch/Vận chuyển khi quyền hiện tại cho phép. Thông tin nơi làm việc và Hồ sơ cá nhân ở tài khoản. Trên mobile, thanh dưới có Việc của tôi, Ao, Nhật ký, Thêm. Mục không khả dụng bị bỏ khỏi thanh. Thêm chứa đích phụ theo quyền và có thể đổi nhãn thành Tài khoản khi chỉ còn đích cá nhân/nơi làm việc.
- **Header**: hàng đầu có tên đơn vị/cơ sở, nút mở menu ở màn hình hẹp, tài khoản và đăng xuất. Đổi đơn vị chỉ khi có nhiều membership hiện hành. Hàng tiêu đề thuộc trang, chứa tên hồ sơ, mã, trạng thái, breadcrumb theo ngữ cảnh và một hành động chính. Breadcrumb của nhân viên trỏ về Ao được giao thay vì bắt đi qua danh sách Cơ sở quản trị. Chọn đơn vị đưa về trang vào tương ứng, xóa bộ lọc sản xuất thuộc đơn vị cũ.
- **Desktop ≥ 1024 px**: sidebar khoảng 240 px, dạng thu gọn 72 px có nhãn cho bàn phím; nội dung tối đa 1440 px. Tablet 768–1023 px dùng điều hướng nổi mở theo yêu cầu, lưới hai cột khi đủ rộng. Mobile < 768 px dùng một cột, thao tác chạm thuận tay, vùng an toàn cuối màn hình, thanh điều hướng nhường chỗ khi mở form toàn màn hình. Sidebar/header/CTA sticky có offset dựa trên chiều cao thực và không che focus.
- **Ngữ cảnh sản xuất**: dùng tên cơ sở · ao · vụ cùng mã thay cho ID. Đọc lựa chọn từ route params/query, chỉ chọn trước khi có đúng một lựa chọn hợp lệ trong danh sách đã tải. Nếu nhiều lựa chọn, hiện danh sách có tên, mã, loài/trạng thái khi dữ liệu có sẵn. Chọn cấp cha xóa cấp con. Khi URL chứa ID ngoài phạm vi, hiển thị lỗi chung và liên kết an toàn. Các route cũ, alias, browser Back và các query đã có như `view`, `harvest`, `create=log`, `farm`, `pond`, `organizationId` tiếp tục hoạt động.

### Design System

| Lớp | Quyết định triển khai |
| --- | --- |
| Primitive | Giữ Be Vietnam Pro đã có subset tiếng Việt và Material Icons có sẵn. Nhịp 4 px với 4/8/12/16/24/32/48 px. Văn bản 16/24 px, metadata 14/20 px, tiêu đề phần 20/28 px, tiêu đề trang 28/36 px desktop và 24/32 px mobile. Số thống kê dùng tabular nums. Radius 8 px cho control, 12 px cho panel, 16 px cho overlay. |
| Semantic | Nền `#F1F6F5`, surface `#FFFFFF`, chữ `#132F3A`, chữ phụ `#4B626B`, primary `#08766B`, primary-pressed `#065B53`, border trang trí `#D9E5E3`, border control `#667E82`, focus/info `#2563A6`, success `#24754F`, warning `#916117`, danger `#B64242`. Ghép với nền tương ứng sau khi đo tương phản. Trạng thái nháp, đã xác nhận, thu hồi, lỗi/đang chờ Blockchain có nhãn riêng, có thể đồng xuất hiện. |
| Component | Khai báo token phạm vi nuôi trồng cho chiều rộng/gutter, dòng bảng, vùng chạm ≥ 44 px, focus ring ≥ 2 px và lớp overlay. Đặt alias của Vuestic dưới wrapper và gắn phạm vi tương ứng trên bề mặt dialog teleport. Dùng hover/pressed/disabled/pending rõ ràng. Giảm motion theo hệ điều hành. |
| Trang và dữ liệu | Tái sử dụng `PageHeader`, `CollectionToolbar`, `ProductionFilters`, `EmptyState`, `LoadingState`, `DecimalField`, `LotQrPanel`, `LotPackagingDetails` và `ReceiptSummary`. Primary là hành động hoàn tất mục tiêu hiện tại. Đặt hành động phụ vào menu có nhãn, vùng nguy hiểm tách khỏi hành động mặc định. Dùng bảng HTML có caption/header, số căn phải, giữ phân trang. Mobile dùng danh sách thẻ theo cùng dữ liệu và hành động; bảng đối chiếu cần cột giữ cuộn trong vùng riêng có nhãn. |
| Biểu mẫu | Label cố định, đơn vị ở cạnh giá trị, required/error có văn bản. Thông báo gần trường và focus lỗi đầu hoặc nhóm lỗi có liên kết. Giữ giá trị khi server từ chối, giữ ID yêu cầu cho lần gửi lại phù hợp. Hiện pending ở nút, chặn gửi lặp, tránh che trường khi bàn phím mở. Không lưu dữ liệu biểu mẫu nhạy cảm vào localStorage. |
| Modal, drawer và form dài | Vuestic modal cho xác nhận và form ngắn. Tái dùng `<dialog>` cho chi tiết bên phải trên desktop, toàn màn hình trên mobile. Form phủ màn hình có tên hồ sơ, nút hủy/lưu và bảo vệ khi chỉnh sửa dở. Ưu tiên một overlay, trap focus và trả focus về trigger, Esc/Back có hành vi phù hợp. Dùng `overlay-dismiss.ts` cho luồng đang có bảo vệ; thêm bảo vệ để tránh mất dữ liệu khi đổi mục trong cùng biểu mẫu. |
| Trạng thái hệ thống | Có skeleton, rỗng thật, hết kết quả do lọc, chưa có phân công, lỗi và thử lại. Chỉ hiển thị dữ liệu đã tải thuộc scope hiện tại. Lỗi mạng báo tại khu vực và duy trì dữ liệu nhập. Khi thao tác nghiệp vụ đã ghi xong và Blockchain đang chờ, hiện hai trạng thái độc lập. Ngày dùng format Việt Nam, giữ cách chuyển đổi múi giờ của từng API và chính xác thập phân theo miền. |

### Thiết kế từng trang và bề mặt tương tác

Trong bảng, đường dẫn file tương đối với `frontend/src/`. Cột cuối là phase đi vào giao diện.

| Trang / route | Thiết kế và luồng | File | Phase |
| --- | --- | --- | --- |
| `/` · Chủ | Header có phạm vi cơ sở; trên cùng là các hồ sơ cần xác nhận gần đây, sau đó cơ sở/ao/vụ, nhân viên và sản lượng theo tháng khi có dữ liệu. Liên kết từng nháp đến đúng vụ và đúng loại hồ sơ. Gắn nhãn “trong tối đa 8 vụ gần nhất” cho kết luận dựa trên mẫu. Rỗng lần đầu mở lối tạo cơ sở, thêm ao, tạo vụ theo từng bước hiện có. | `pages/organizations/OrganizationDashboard.vue` | 5 |
| `/` · Nhân viên | Hiện cơ sở cố định và ao ưu tiên; nút Ghi nhật ký chọn ao/vụ hợp lệ rồi vào form. Tiếp theo nháp của tôi, nhật ký hôm nay, vụ được xem và hồ sơ cần xác nhận nếu được cấp quyền. Hai trạng thái riêng cho chưa có việc làm và đã nhận việc nhưng chưa có ao. Dùng tên trạng thái nghiệp vụ thay vì số tổng không rõ phạm vi. | `pages/organizations/OrganizationDashboard.vue` | 5 |
| `/organizations` · Thông tin đơn vị/nơi làm việc | Chủ thấy hồ sơ liên hệ và lối sửa/quản lý nhân viên. Nhân viên thấy tên đơn vị, cơ sở, các ao được giao và đường dẫn phù hợp. Hồ sơ đơn vị và tài khoản cá nhân có tiêu đề, hành động riêng. | `pages/organizations/OrganizationWorkspace.vue`, `OrganizationOverview.vue` | 2 |
| `/organizations/:orgId/profile` | Chủ sửa tên đơn vị, địa chỉ, người đại diện, số điện thoại, email, mã số thuế hoặc đăng ký kinh doanh. Nhóm địa chỉ và liên hệ, giữ các trường khi lỗi, điều hướng về thông tin đơn vị sau thành công theo hành vi hiện tại. | `pages/organizations/OrganizationProfile.vue` | 2 |
| `/organizations/:orgId/staff` | Thanh tìm tên/email/cơ sở và các trạng thái Đang làm việc, Chờ xác nhận, Cần gửi lại, Đã nghỉ. Bảng chủ và thẻ mobile hiển thị tên, cơ sở, trạng thái, số ao. Modal thêm dùng tên/email/cơ sở, có trạng thái đang gửi/gửi lỗi/chờ xác nhận. Gửi lại và hủy yêu cầu tại dòng liên quan. | `pages/organizations/OrganizationStaff.vue` | 2 |
| `/organizations/:orgId/staff/:memberId` | Trang chi tiết riêng, header người/cơ sở/trạng thái, hành động quản lý cạnh phần quyền. Chọn ao, nhóm checkbox Xem/Vụ/Nhật ký/Thu hoạch/Vận chuyển. Có tóm tắt quyền theo ao, lưu hoặc hoàn tác toàn bộ thay đổi. Desktop chia danh sách ao và chi tiết, mobile xếp dọc. Xóa READ giải thích hệ quả và gỡ toàn bộ grant của ao theo helper. Kết thúc việc làm dùng modal nêu tên nhân viên và tóm tắt hệ quả. Hồ sơ đã nghỉ chỉ xem. | `pages/organizations/OrganizationStaff.vue`, `PondPermissionsEditor.vue`, `staff-permissions.ts` | 2 |
| `/staff-activation` | Layout gọn theo trạng thái hiện hành: kiểm tra link, đặt mật khẩu khi cần, đăng nhập đúng tài khoản, xem đơn vị/cơ sở và xác nhận. Lỗi/gửi lại từ chủ, thử lại link khi khả dụng, hủy và quay về. Giữ xử lý hash/query, session storage, bước xác nhận và chuyển đến trang vào sau thành công. | `pages/organizations/StaffActivationPage.vue`, `staff-activation.ts`, `router/index.ts` | 2 |
| `/profile`, `/register` | Hồ sơ FARMER đọc thông tin tài khoản và bối cảnh việc làm hiện tại khi đã tải; ảnh hưởng thiết kế giới hạn theo role. Đăng ký nhánh FARMER nhóm Thông tin tài khoản, Bảo mật và Đơn vị, giải thích luồng nhân viên từ email mời. Giữ selector role, nhánh transport/distribution và dữ liệu đang nhập khi đổi role. | `pages/auth/PersonalProfilePage.vue`, `RegisterPage.vue`, `assets/auth.css` (đối chiếu) | 2 |
| `/login`, `/forgot-password`, `/reset-password` | Trang dùng chung tiếp tục đảm nhiệm đăng nhập, khôi phục và đặt lại mật khẩu. Với link xác nhận, chỉ ra bước đăng nhập rồi quay lại đúng trang xác nhận khi redirect hợp lệ, bằng copy dành riêng cho ngữ cảnh này. Khôi phục tiếp tục tới đích hiện tại; ghi nghiệm thu chuỗi email và back. | `pages/auth/LoginPage.vue`, `ForgotPasswordPage.vue`, `ResetPasswordPage.vue`, `stores/auth.store.ts` (đối chiếu) | 2 |
| `/farms` | Cơ sở có tên/trạng thái/địa chỉ/quy mô/chứng nhận, tìm trên tập đã tải. Dòng hoặc thẻ dẫn tới Chi tiết, thao tác sửa và xóa trong menu. Form tạo/sửa nhóm tên cơ sở bắt buộc, địa chỉ, diện tích ha, chứng nhận và trạng thái khi sửa; giữ giá trị số thập phân. Xác nhận xóa chỉ rõ cơ sở và thông báo API nếu có dữ liệu phụ thuộc. | `pages/farms/FarmsPage.vue`, `stores/farms.store.ts` | 3 |
| `/farms/:farmId` · Chi tiết cơ sở | Header cấp cơ sở, tab Tổng quan/Ao/Vụ/Nhật ký/Nhân viên/Thu hoạch theo quyền. Ưu tiên lối vào Ao. Hồ sơ chủ có số ao, trạng thái và nhân viên. Liên kết phân quyền giữ lọc theo cơ sở/ao. Các vụ hiện theo giới hạn 12 có nhãn. Dữ liệu bị lược cho nhân viên tiếp tục bị lược. | `pages/farms/ProductionScopeDetail.vue` | 3 |
| `/management/ponds`, `/farms/:farmId/ponds` | Điểm vào chủ chọn cơ sở hoặc tìm ao trong tập membership khả dụng; nhân viên thấy ngay ao thuộc cơ sở được giao. Trang theo cơ sở có tên/mã, trạng thái, diện tích, độ sâu, loại nước đã trả về. Chi tiết làm hành động chính. Form tạo/sửa và xác nhận xóa theo `can_manage`/`MANAGE`. | `pages/farms/FarmWorkspace.vue`, `pages/ponds/PondsPage.vue`, `stores/ponds.store.ts` | 3 |
| `/farms/:farmId/ponds/:pondId` · Chi tiết ao | Định danh và trạng thái ở đầu. Ưu tiên vụ đang nuôi và lối vào ghi nhật ký/xem nhật ký tùy quyền. Tab Tổng quan/Vụ/Nhật ký/Thu hoạch và Nhân viên phụ trách khi được phép. Hiện lối mở danh sách vụ nếu ao có nhiều vụ đủ điều kiện. Giữ `view` và ngữ cảnh quay lại. | `pages/farms/ProductionScopeDetail.vue` | 3 |
| `/management/batches`, `/farms/:farmId/ponds/:pondId/batches` | Trang vào ưu tiên ao hợp lệ và đường dẫn đến vụ tại ao. Danh sách theo ao ưu tiên vụ đang nuôi, giữ bộ lọc hiện tại và đường dẫn sang Nhật ký/Thu hoạch/Lịch sử. Chi tiết gồm thông tin vụ, tiến độ, nhật ký, thu/lô và phiên bản. Tách form Tạo vụ và Đính chính về tiêu đề/nhóm trường, giữ rule trạng thái, khóa số liệu sau thu, lý do, dữ liệu phiên bản và xác nhận xóa. | `pages/farms/FarmWorkspace.vue`, `pages/batches/PondBatchesPage.vue`, `BatchDetailDrawer.vue`, `BatchVersionList.vue` | 3 |
| `/management/logs`, `/farms/:farmId/ponds/:pondId/batches/:batchId/logs` | Điểm vào chọn từ ao/vụ được đọc. Nhật ký theo vụ giữ lọc, cảnh báo sau 3 ngày theo lịch Việt Nam, dữ liệu cần sửa và từng trạng thái. Danh sách nhóm ngày, hiển thị loại/người ghi/trạng thái. Form ưu tiên loại và thời điểm, chỉ hiện trường theo loại. Giữ upload/xem/gỡ ảnh, chi tiết, xác nhận, đính chính, thu hồi với lý do, lịch sử phiên bản và màn kiểm tra Blockchain. | `pages/farms/FarmWorkspace.vue`, `pages/batches/FarmingLogsPage.vue`, `farming-log-details.ts`, `farming-log-permissions.ts`, `stores/farming-logs.store.ts` | 4 |
| `/management/harvest` và `?harvest=:batchId` | Điểm vào theo ao có hành động thu hoạch. Mở hồ sơ vụ với ba mục Phiếu chờ xác nhận, Lịch sử thu, Lô đã tạo. Form giữ ngày, kg, thu một phần/kết thúc, ghi chú. Xác nhận cho thấy trạng thái vụ thay đổi và lô được tạo; tách nút Lưu nháp với Xác nhận ngay. Từ phiếu đã ghi có thể mở đúng lô. Vẫn truy cập lịch sử qua đường dẫn có sẵn trong chi tiết vụ khi được đọc. | `pages/farms/FarmWorkspace.vue`, `pages/batches/PondBatchesPage.vue`, `HarvestModal.vue` | 4 |
| `/management/transports`, `?harvest=:batchId&view=lots` | Điểm vào theo ao cho phép tạo chuyến, tới danh sách lô của vụ. Bề mặt vận chuyển của lô có khối lượng còn lại, form thời gian/điểm đi/điểm đến/nhà phân phối/kg, bảng hoặc thẻ chuyến, bộ lọc trạng thái, timeline, chứng từ giao hàng/nhận hàng/đóng gói. Gán người nhận giữ điều kiện từng chuyến. QR là mục cạnh thông tin lô, có phát hành/cấp lại/thu hồi/copy/tải/xem theo cờ server. | `pages/farms/FarmWorkspace.vue`, `pages/batches/HarvestModal.vue`, `components/LotQrPanel.vue`, `pages/transports/ReceiptSummary.vue` (tái dùng) | 4 |
| `/lots` | Thanh tìm lô/mã vụ/nguồn gốc; bộ lọc nâng cao gồm trạng thái, cơ sở, ao, loài, khoảng ngày. Hiện chip đã áp dụng và số kết quả. Bảng lô có hai trạng thái tách biệt cho lô và QR. Mobile là thẻ có link Báo cáo và menu mở hồ sơ thu/QR. Giữ URL lọc, phân trang server và thứ tự tìm kiếm. | `pages/lots/LotsPage.vue`, `components/ProductionFilters.vue`, `pages/lots/lot-utils.ts` | 5 |
| `/statistics/production` | Header có phạm vi/ngày lập, thẻ tổng kg/lần thu/vụ/cơ sở. Sản lượng theo tháng dùng biểu đồ cột hoặc thanh CSS có số rõ và bảng đọc kèm. Bảng loài/cơ sở/ao và filter hiện tại. Tháng thiếu dữ liệu không tự coi là 0. Hiện lỗi phạm vi quá lớn và hướng dẫn thu hẹp bộ lọc theo phản hồi hiện có. | `pages/lots/ProductionPage.vue`, `components/ProductionFilters.vue` | 5 |
| `/lots/:lotId/report` | Bản quản lý có toolbar trở về, in/lưu PDF và điều hướng mục trên màn hình. Dữ liệu nguồn gốc, bằng chứng, log, vận chuyển, lịch sử và đóng gói trong tài liệu hiện có; không hiện toolbar trong bản in. Route `/trace/:traceCode/report` tiếp tục dùng bản công khai với cách hiển thị/ẩn dữ liệu tương ứng. | `pages/lots/LotReportPage.vue`, `report-print.css`, `components/LotPackagingDetails.vue` | 5 |

## 3. Kế hoạch triển khai theo phase

Đường dẫn bên dưới tính từ gốc dự án. File “Tạo” là đề xuất cho sau khi duyệt. Mỗi phase kết thúc bằng chạy test liên quan, kiểm tra role khác và một lát cắt có thể review. Dùng các fixture Playwright và các bài `node --test` sẵn có trước khi thêm test cho hồi quy mới.

### Phase 0 · Chốt baseline chức năng và phân quyền

**Đối chiếu** `frontend/src/router/index.ts`, `frontend/src/App.vue`, `frontend/src/stores/{auth,organizations,farms,ponds,pond-batches,farming-logs,batches}.store.ts`, `frontend/src/stores/request-guard.ts`, `frontend/src/api/client.ts`, `backend/src/modules/{organizations,farms,ponds,batches,farming-logs,harvests,lots,transports,trace}/`, `backend/integration/run-system.js`, `frontend/test/`.

- [ ] Lấy baseline route và alias, tập query có sẵn, ẩn/hiện menu và hành động theo tổ hợp OWNER, EMPLOYEE không ao, READ, ghi nhật ký, xác nhận, thu hoạch, vận chuyển. Chạy ADMIN, TRANSPORTER, DISTRIBUTOR, khách. Dùng ít nhất hai ao có grant khác nhau cho cùng nhân viên.
- [ ] Chạy bộ integration cô lập theo README và lấy baseline trình duyệt trước khi sửa. Ghi URL, số bước, bảng/CTA, các request (method/path/query/body shape và status, không lưu token), popup hiện hành và giới hạn dữ liệu của từng luồng. Chụp nội bộ nếu phục vụ so sánh lúc triển khai.
- [ ] Gắn ca hồi quy cụ thể vào `frontend/test/organization-access.test.mjs`, `production-permissions.test.mjs`, `staff-permissions.test.mjs`, `staff-activation.test.mjs`, `batch-correction.test.mjs`, `lot-qr.test.mjs`, `lot-report.test.mjs` hoặc `backend/integration/run-system.js` theo lớp cần kiểm I/O và UI. Trường hợp đầu tiên là nhân viên có READ vào được lô được phân công qua link trực tiếp và không thấy menu Báo cáo.

**Qua phase** · Có kết quả đối chiếu cho hai vai trò và độ rộng 390/768/1440 px, ma trận quyền khớp backend, baseline test hoặc lỗi môi trường được ghi riêng trước khi kết luận về thay đổi UI.

### Phase 1 · Shell và Design System

**Tạo** `frontend/src/components/farming/FarmingShell.vue`, `FarmingNavigation.vue`, `FarmingDialog.vue`, `farming-navigation.ts`, `frontend/src/assets/farming-workspace.css`. **Sửa** `frontend/src/App.vue`. **Tái dùng/đối chiếu** `AppNavbar.vue`, `PageHeader.vue`, `CollectionToolbar.vue`, `EmptyState.vue`, `LoadingState.vue`, `DecimalField.vue`, `overlay-dismiss.ts` trong `frontend/src/components/` và `frontend/src/assets/{base,main,fonts}.css`.

- [ ] Tạo `farming-navigation.ts` từ các route names và `organizationCapabilities`; giữ điều kiện ẩn/hiện dựa trên active membership. Tách hook vỏ cho FARMER tại nhánh workspace của App, để route view, key phiên, event và retry hiện có tiếp tục đi qua App. Dùng sidebar, mobile overflow, breadcrumb theo ngữ cảnh, nút skip tới nội dung đúng một lần và account menu có focus restore.
- [ ] Định nghĩa token phạm vi .farming-workspace, panel, header, các hàng, badge và phản hồi. Dùng CSS có scope trên trang dùng chung. Tạo `FarmingDialog` dùng theo hợp đồng `modelValue: boolean`, `title: string`, `busy?: boolean`, `variant?: 'confirm' | 'form' | 'detail'` với event `update:modelValue` và slot body/actions. Component quản layout và focus, caller quyết định ghi dữ liệu và dirty guard.
- [ ] Dùng một trang shell mẫu là `/organizations` để kiểm navigation và CSS scope. Giữ giao diện các vai trò khác qua AppNavbar hiện có.

**Qua phase** · Menu đúng role/permitted, route sâu báo active đúng, account actions hoạt động, desktop/tablet/mobile không tràn ngang body; guest/ADMIN/TRANSPORTER/DISTRIBUTOR giữ shell và CSS hiện hành. Keyboard tab qua menu và dialog, focus trở lại trigger.

### Phase 2 · Đơn vị, nhân sự, onboarding và tài khoản

**Sửa** `frontend/src/pages/organizations/{OrganizationWorkspace,OrganizationOverview,OrganizationProfile,OrganizationStaff,PondPermissionsEditor,StaffActivationPage}.vue`, CSS phạm vi trong `frontend/src/pages/organizations/`, `frontend/src/pages/auth/{PersonalProfilePage,RegisterPage,LoginPage}.vue`. **Đối chiếu** `frontend/src/pages/auth/{ForgotPasswordPage,ResetPasswordPage}.vue`, `frontend/src/pages/organizations/{model,access,staff-permissions,staff-activation,useOrganizationData}.ts`, `frontend/src/router/index.ts`.

- [ ] Hoàn thiện overview và form hồ sơ theo bảng thiết kế, dùng nhãn role tại đơn vị ngoài vai trò hệ thống. Đưa bảng/danh sách nhân sự về đơn vị và giữ query lọc `farm`/`pond` từ liên kết chi tiết cơ sở/ao.
- [ ] Triển khai form mời, gửi lại, hủy, kết thúc và editor quyền. Gọi đúng các handler và hàm ID hiện có. Khi bỏ READ, xác nhận thay đổi trong bản nháp quyền trước khi lưu; Hoàn tác nạp từ dữ liệu đã tải. Khi lỗi server, giữ quyền đang sửa và cho tải lại nếu snapshot đã thay đổi.
- [ ] Cập nhật activation, profile, nhánh đăng ký FARMER và ngữ cảnh đăng nhập từ activation. Kiểm soát các state đã đặt mật khẩu, tài khoản đã có, link hết hạn/đã dùng, sai tài khoản, reload và browser Back. Đối chiếu reset password và giao diện đăng ký các role còn lại.

**Qua phase** · Chủ mời → nhân viên xác nhận → chủ cấp đúng quyền → nhân viên chỉ thấy ao tương ứng → kết thúc việc làm → link sâu bị chặn theo baseline. Gửi lại/hủy đúng loại yêu cầu. Không thay JSON API, phát sinh kích hoạt lặp hoặc ghi mật khẩu/token ra log.

### Phase 3 · Cơ sở, ao, vụ và nền điều hướng nghiệp vụ

**Tạo** `frontend/src/components/farming/ProductionScopePicker.vue`, `frontend/src/pages/farms/production-scope-navigation.ts`. **Sửa** `frontend/src/pages/farms/{FarmsPage,FarmWorkspace,ProductionScopeDetail}.vue`, `frontend/src/pages/ponds/PondsPage.vue`, `frontend/src/pages/batches/{PondBatchesPage,BatchDetailDrawer,BatchVersionList}.vue`. **Đối chiếu** `frontend/src/stores/{farms,ponds,pond-batches,batches}.store.ts`, `frontend/src/router/index.ts`.

- [ ] Scope picker nhận tập mà store đã tải, lựa chọn hiện hành và danh sách stage bắt buộc. Ánh xạ cùng route names/params và giữ query đã có. Nếu query/params hợp lệ, khôi phục lựa chọn; nếu một candidate đủ quyền thì tự chọn; nếu có nhiều, hiển thị danh sách để người dùng chọn. Đổi cha, bỏ con ngay. Chỉ đẩy route khi có đích hợp lệ.
- [ ] Làm lại các mục cơ sở và ao, form sửa, xác nhận xóa, chi tiết và tab. Trình bày phong cách chung cho đường dẫn trực tiếp của nhân viên. Mỗi tab dùng dữ liệu đã tải và ghi rõ giới hạn tối đa 12 vụ của chi tiết cơ sở.
- [ ] Làm lại vòng đời UI vụ, giữ drawer chi tiết/lịch sử và kiểm tra harvest khi đính chính. Ràng buộc form theo quy tắc trạng thái, phiên bản và sản lượng đã ghi. Dùng một nguồn chọn trạng thái và action menu cho bảng desktop/thẻ mobile. Xác nhận xóa trước khi gọi handler cũ.
- [ ] Dùng scope picker cho hai điểm vào Ao/Vụ ngay trong phase. Ba điểm vào Nhật ký/Thu hoạch/Vận chuyển dùng cùng primitive và được nghiệm thu ở phase 4 để mỗi file có một chủ triển khai chính.

**Qua phase** · Chủ đi từ cơ sở đến ao đến vụ và quản trị chức năng cũ; nhân viên một cơ sở mở danh sách ao từ menu mà không chọn lại cơ sở. Kiểm thử ao/vụ tên dài, không có quyền, nhiều cơ sở, nhiều ao, ao chưa có vụ, alias, back và query. Hai yêu cầu tải đến sai thứ tự không hiển thị kết quả thuộc cơ sở/ao trước.

### Phase 4 · Nhật ký, thu hoạch, lô và vận chuyển

**Sửa** `frontend/src/pages/batches/{FarmingLogsPage,HarvestModal}.vue`, tích hợp `frontend/src/pages/batches/PondBatchesPage.vue` và `frontend/src/pages/farms/FarmWorkspace.vue` thuộc phase 3. **Tạo** `frontend/src/pages/batches/LotTransportPanel.vue` cho bề mặt vận chuyển có sẵn khi tách từ HarvestModal. **Tái dùng** `frontend/src/components/{LotQrPanel,LotPackagingDetails,DecimalField}.vue`, `frontend/src/pages/transports/ReceiptSummary.vue`. **Đối chiếu** `frontend/src/pages/batches/{farming-log-details,farming-log-permissions}.ts`, `frontend/src/stores/farming-logs.store.ts`.

- [ ] Thay điểm vào Nhật ký bằng danh sách theo ao/vụ, kiểm link `create=log` tự mở đúng form một lần sau khi xác minh quyền và dữ liệu. Đưa nháp, cảnh báo và dòng nhật ký vào cấu trúc theo ngày. Làm lại form theo loại và tập trung thao tác sửa/xác nhận/thu hồi ở đúng phiên bản. Giữ ảnh, lịch sử, xác minh Blockchain và trạng thái đồng bộ. Các trường động gồm thức ăn/kg, nước (°C, ‰, pH, mg/L), thuốc/liều, số chết/nguyên nhân, hoặc mô tả theo loại hiện hành. Giữ JPG/PNG/WebP tối đa 10 MB và lý do cho đính chính hoặc thu hồi.
- [ ] Dựng bề mặt thu hoạch theo vụ với phiếu chờ, lịch sử và lô. Dùng panel dịch chuyển nội dung từ lô sang chuyến, quay lại giữ lô đã chọn. Tách panel chuyến khỏi template lớn bằng props scope gồm `farmId`, `pondId`, `batchId`, `lot`, cờ hiện có và event quay lại; cấu trúc API/guard giữ nguyên. Form, timeline, QR và giao nhận không tạo lớp modal lồng.
- [ ] Bảo toàn `requestId`, `expectedVersion`, phiên bản tải theo scope và cờ đang gửi. Lỗi xung đột yêu cầu đọc lại phiên bản hiện hành rồi tiếp tục bằng hành động rõ ràng, giữ bản nhập khi phù hợp. Khối lượng còn lại cập nhật theo dữ liệu chuyến và quy tắc số lẻ hiện tại. Đối chiếu các loại quyền ngoài trường hợp chỉ đọc và chỉ tạo. Kiểm trường hợp tạo/xác nhận đã thành công, Blockchain tạm lỗi.
- [ ] Kiểm tương tác nội bộ trên mobile cho form dài, input decimal, ảnh, lỗi mạng, bàn phím ảo, hủy nháp chưa gửi và back khỏi chuyến. Thử áp dụng form ở ao có quyền rồi chuyển sang ao chỉ đọc trong lúc request đang chạy.

**Qua phase** · Đi hết tạo nháp → xác nhận/đính chính/thu hồi nhật ký (theo từng quyền) và thu một phần/kết thúc → lô → chuyến → QR. Quyền/đích và lịch sử khớp hiện tại, không ghi trùng khi gửi lại, không tạo dữ liệu hoặc action lên scope cũ.

### Phase 5 · Dashboard và báo cáo

**Tạo** `frontend/src/pages/organizations/{OwnerDashboard,EmployeeDashboard}.vue`. **Sửa** `frontend/src/pages/organizations/OrganizationDashboard.vue`, `frontend/src/pages/lots/{LotsPage,ProductionPage,LotReportPage}.vue`, `frontend/src/components/ProductionFilters.vue` (thông qua prop/slot tương thích nếu cần). **Đối chiếu** `frontend/src/pages/lots/{lot-utils.ts,report-print.css}`, `frontend/src/types/lots.ts`.

- [ ] Giữ loader và kiểu dữ liệu tập trung tại OrganizationDashboard; truyền dữ liệu hiện hành vào hai view qua props cho member, scope, loading/error, records và actions. Chủ ưu tiên hồ sơ cần xác nhận. Nhân viên ưu tiên ao và CTA ghi nhật ký; các nháp và hồ sơ cần xử lý dẫn đến đúng bản ghi. Bổ sung query giao diện tùy chọn `logId` và `draftId` trên route hiện hữu cho nút Dashboard. Trang đích chỉ chọn ID sau khi tìm thấy trong dữ liệu trả về đúng ao/vụ. Nếu ID không còn hợp lệ, giữ danh sách trong phạm vi và hiện thông báo chung. Không gửi hai query này xuống API. Giới hạn 8 vụ và các state rỗng nói rõ phạm vi, không tăng số truy vấn theo số ao.
- [ ] Gắn dashboard vào các đích phase 3–4. Kiểm luồng mới của chủ đơn vị lần đầu và nhân viên chưa được giao ao. Bất kỳ lựa chọn ao/ngày hiển thị phải lấy dữ liệu thực, có nhãn phạm vi cụ thể.
- [ ] Cập nhật bộ lọc lô/sản lượng và responsive bảng. Dùng dữ liệu hiện có làm biểu đồ và bảng kèm, giữ trạng thái chính xác khi chưa có số liệu. Thêm toolbar nội bộ cho bản báo cáo FARMER có điều kiện, dùng print stylesheet hiện tại và xác nhận PDF A4 với nhiều trang.
- [ ] Chạy báo cáo với ADMIN, EMPLOYEE READ truy cập trực tiếp và khách mở QR public. So sánh dữ liệu, thông tin đóng gói, trạng thái QR, phân trang, hợp đồng lọc và bản in.

**Qua phase** · Cả hai dashboard hoạt động trên dữ liệu cùng phạm vi như baseline. Sản lượng, số đếm và đơn vị kg khớp response và báo cáo. Bản quản lý và công khai giữ đúng nội dung hiện hành.

### Phase 6 · Nghiệm thu tích hợp và dọn CSS theo phạm vi

**Rà soát** các tệp trong phase 1–5. **Bổ sung theo ca hồi quy** `frontend/test/` và `backend/integration/run-system.js`. Không cần phụ thuộc kiểm thử UI mới.

- [ ] Chạy `cd frontend && npm test && npm run build`, `cd backend && npm test`, `cd backend && npm run test:system` từ gốc cho từng dòng. Dùng npm của Node Linux/host phù hợp với yêu cầu trong package.json. Kiểm tra `git diff --check` và diff shared assets/branches ngoài FARMER.
- [ ] Test Playwright ở 320, 390, 768, 1024, 1440 px và điện thoại thật cho luồng ghi nhật ký, nhập decimal, ảnh và form dài. Test bàn phím, zoom 200%, thứ tự focus, Esc, back, reduced motion, label/aria-live, tương phản WCAG 2.2 AA. Cả bảng desktop và thẻ mobile có các hành động tương đương.
- [ ] Thử dữ liệu không có bản ghi, dữ liệu đã tạo trước migration, tên tiếng Việt dài, nhiều ao, khối lượng nhiều chữ số, ảnh lỗi, lỗi 401/403/404/409/422, mất mạng, đóng overlay trong khi chờ, đổi đơn vị, thu hồi grant giữa phiên, reload route sâu và phân trang. Kiểm trạng thái sau khi ghi và sau lỗi độc lập của Blockchain.
- [ ] Bỏ CSS cũ chỉ sau khi xác nhận đã hết consumer hoặc đã scope riêng. Tìm global selectors từ `organizations.css`, `workspace.css` và asset chung. Giữ nhánh dùng chung đã được kiểm thử qua role khác.
- [ ] So sánh ba nhiệm vụ với baseline: chủ mở nháp cần xác nhận từ trang vào; nhân viên một cơ sở mở ao được giao và ghi trong vụ đã chọn; chủ lọc lô và in báo cáo. Mục tiêu tương ứng: mở đúng hồ sơ từ một lựa chọn trên dashboard, bỏ chọn lại cơ sở đã biết, và giữ bộ lọc khi quay lại danh sách. Kiểm cả thiết bị nhỏ và keyboard-only.

**Qua phase** · Hoàn tất ma trận dưới đây và gắn kết quả với từng route hoặc bài test. Mọi thay đổi vượt ranh giới trình bày phải được xem lại trước khi nhập nhánh.

## 4. Tiêu chí nghiệm thu xuyên phase

| Ca | Điều kiện đạt |
| --- | --- |
| Chủ có nhiều cơ sở hoặc nhiều membership hợp lệ | Chọn đúng phạm vi, API và danh sách theo scope; trở lại từ chi tiết giữ lọc liên quan; đổi membership xóa ngữ cảnh cũ. Chủ nông hộ và doanh nghiệp dùng cùng luồng. |
| Nhân viên READ duy nhất | Thấy ao/vụ/nhật ký được phép, menu hồ sơ quản trị vắng. Thử URL báo cáo đúng ao và ao khác cho kết quả như baseline. Tài khoản chưa có ao hoặc sau khi nghỉ có trạng thái hướng dẫn đúng. |
| Nhân viên tác nghiệp một phần | Cấp quyền khác nhau giữa hai ao, kiểm đúng tác giả nhật ký, đúng trạng thái đã xác nhận, xác nhận thu hoạch và quyền tạo chuyến/QR theo từng response. Action thiếu quyền không được render từ quyền tổng hợp. |
| Form và đồng thời | Một lần bấm gây tối đa một mutation. Lỗi hoặc retry giữ ID/phiên bản theo quy tắc cũ. Khi đồng sửa, xung đột thể hiện rõ và không báo thành công giả. Dữ liệu đang nhập không mất khi lỗi xác thực nghiệp vụ. |
| Điện thoại, tablet, máy tính | Trang không tràn ngang toàn màn hình ở 320 px trở lên, trừ cuộn cục bộ có chủ đích. CTA và focus không bị bàn phím, sticky bar hoặc safe area che. Dùng được bằng bàn phím và trình đọc màn hình cho các luồng chính. |
| API và tương thích | Giữ method, path, query hiện có, payload, mã lỗi, quyền và chuyển trạng thái. Giữ liên kết bookmark, email activation, QR công khai, PDF. Luồng ADMIN/TRANSPORTER/DISTRIBUTOR giữ nguyên giao diện và nghiệp vụ. |
| Giới hạn dữ liệu | Chỉ số từ 8/12 vụ, kết quả phân trang và bộ lọc báo cáo có phạm vi rõ. Phân biệt 0, chưa có dữ liệu, đang tải, lỗi và bị thu hồi quyền. |

**Mốc phê duyệt** · Chốt hai trang vào theo vai trò, bố cục điều hướng mobile và cách tổ chức hồ sơ thu hoạch và vận chuyển trên một bề mặt trước khi bắt đầu Phase 0–6.
