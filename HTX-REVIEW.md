# Rà soát phân hệ hợp tác xã

Mốc khảo sát là commit `d49041a`. Mốc này đã có workspace nhiều tổ chức và luồng hộ chủ động xin gia nhập. Phân hệ sử dụng Vue 3, TypeScript, Vuestic UI, Express và PostgreSQL qua Supabase. API gắn người thực hiện từ phiên xác thực. RPC tổ chức kiểm tra quyền bằng hồ sơ hiện hành. Luồng xin gia nhập xử lý bằng giao dịch PostgreSQL.

## A. Đánh giá ban đầu

| Chức năng | Cách hoạt động và dữ liệu trước thay đổi | Vấn đề, ảnh hưởng | Xử lý |
|---|---|---|---|
| Quản lý HTX và hộ | Quản lý HTX và đại diện hộ cập nhật thông tin của đơn vị mình. Người nuôi đủ điều kiện tạo hồ sơ hộ và liên kết cơ sở theo lựa chọn. Workspace đổi ngữ cảnh theo quyền từng đơn vị. | Thấp. Vai trò và ngữ cảnh đã có ranh giới riêng. | Tận dụng workspace, hồ sơ và điều hướng hiện có. |
| HTX mời hộ | Quản lý tìm tên từ 2 ký tự. Kết quả gồm mã, tên, địa chỉ. Gửi lời mời khóa hộ, kiểm tra quan hệ hiện hành và tái sử dụng lời mời đang hiệu lực. | Trung bình. Khó xác định hộ trùng tên. Kết quả gồm cả hộ đã liên kết. Nút gửi thực hiện ngay. | Tra cứu mã chính xác hoặc tên. Chỉ trả hộ chưa liên kết. Hiển thị mã và xác nhận đích gửi. |
| Hộ xin gia nhập | Đại diện chọn HTX đang hoạt động và phạm vi chia sẻ. Quản lý HTX duyệt hoặc từ chối. Quyết định lưu cùng lịch sử lời mời. | Cao. API xem trước và API phản hồi có thể trả định danh vụ nuôi vượt quá phạm vi cần thiết để xét yêu cầu. | Quản lý HTX xem lựa chọn nhật ký và số vụ. Người đại diện hộ vẫn xem mã vụ của hộ mình. |
| Mời nhân sự HTX và hộ | Quản lý hoặc đại diện tìm đúng một tài khoản người nuôi đang hoạt động theo email. Quyền thành viên STAFF chỉ có sau khi người nhận chấp nhận. Phân công ao cấp phạm vi vận hành. | Trung bình. Biểu mẫu gửi thiếu thông tin về vai trò và điều kiện tài khoản. | Hiển thị điều kiện, thời điểm hiệu lực và quyền theo phân công trước khi gửi. |
| Vòng đời và thông báo | Danh sách đọc từ lời mời tổ chức. Có đang chờ, chấp nhận, từ chối, thu hồi và hết hạn. Hộ hoặc HTX thấy việc cần phản hồi trong workspace. | Trung bình. Danh sách trộn việc đến, việc đã gửi và lịch sử. | Lọc theo loại và trạng thái xử lý. Dùng đúng tên đối tượng khi hủy lời mời hoặc yêu cầu. |
| Danh sách hộ | Liệt kê quan hệ hiệu lực và quan hệ kết thúc. HTX có trang xem phần hồ sơ được chia sẻ. | Trung bình. Khó lọc hộ và tra cứu lịch sử theo tên. | Thêm tìm theo tên và chọn trạng thái. |
| Ao và phân công | Hộ đề xuất bàn giao, HTX xác nhận. Khoảng vận hành và phân công có thời điểm bắt đầu, kết thúc. Kiểm tra quyền trên ao theo thời điểm. | Trung bình. Phải phân biệt đơn vị sở hữu với đơn vị vận hành khi đọc lịch sử. | Giữ quy trình hai bên và dữ liệu lịch sử hiện có. |
| Chia sẻ và rời HTX | Một hộ có tối đa một quan hệ HTX hiệu lực. Hộ chọn chia sẻ nhật ký chi tiết và vụ cũ. Đại diện hộ rời HTX sau khi phần vận hành đang bàn giao đã kết thúc. | Cao nếu thay quy tắc. Truy xuất, lô đã phát sinh và quyền sở hữu có liên kết độc lập. | Giữ điều kiện kết thúc quan hệ và lịch sử. Thay đổi giới hạn ở dữ liệu xem trước. |

## B. Nghiệp vụ và phân quyền

Lời mời HTX → hộ do quản lý HTX gửi. Đại diện hộ có thể chấp nhận cùng phạm vi chia sẻ hoặc từ chối. Với yêu cầu hộ → HTX, hộ chọn phạm vi khi gửi và quản lý HTX quyết định trên phạm vi đã chọn. Trạng thái chờ chỉ phục vụ xét duyệt. Quan hệ sử dụng cho quản lý nuôi trồng và truy xuất được tạo khi chấp nhận hợp lệ. Thủ tục kết nạp theo quy định HTX được thực hiện riêng.

Lời mời nhân sự thuộc từng đơn vị. Tài khoản có thể là đại diện của một hộ và là nhân sự HTX cùng lúc. Người nhận chưa có tài khoản phù hợp cần đăng ký trước. Quản lý có thể gửi lời mời mới sau khi lời cũ kết thúc. Lời đang hiệu lực được tái sử dụng khi gửi lại cùng đối tượng. Thông báo công việc nằm trong workspace và danh sách lời mời.

| Phạm vi | Quyền hiện hành |
|---|---|
| Hồ sơ đơn vị, nhân sự, lời mời | Quản lý HTX hoặc đại diện hộ quản lý đúng đơn vị mình. Người nhận xử lý lời mời thuộc phạm vi được cấp. Nhân sự có quan hệ và quyền riêng cho từng đơn vị. |
| Hồ sơ hộ thành viên | Quản lý HTX xem phần được chia sẻ trong quan hệ đang hiệu lực. Hộ khác không kế thừa quyền này. |
| Cơ sở và ao | Quyền cơ sở gắn với chủ sở hữu hoặc quản lý đơn vị sở hữu. Quyền vận hành ao căn cứ vào đơn vị vận hành và phân công hiện hành. |
| Vụ nuôi, nhật ký, thu hoạch | Backend kiểm tra thao tác theo quyền ao. Quyền xác nhận nhật ký và thu hoạch được cấp riêng. Chia sẻ qua quan hệ HTX cho phép đọc đúng phạm vi. |
| Lô, vận chuyển, truy xuất | Danh sách sản xuất dùng phạm vi đọc hiện hành. Tạo vận chuyển theo quyền chủ cơ sở, tiếp nhận theo vai trò của giao dịch. Tra cứu công khai theo quy tắc phát hành và thu hồi mã truy xuất. |
| Thu hồi quyền | Kết thúc quan hệ hoặc phân công thu hồi quyền phát sinh từ quan hệ đó. Hộ cần hoàn tất trả ao đang vận hành trước khi rời HTX. Bản ghi nghiệp vụ vẫn được lưu. |

## C. Giao diện

- Trang hộ thành viên có tra cứu mã hộ, xác nhận đúng đối tượng, tìm trong danh sách và lọc trạng thái.
- Trang lời mời có bộ lọc đến cần phản hồi, đã gửi đang chờ và lịch sử, kết hợp với loại lời mời hoặc yêu cầu.
- Trang mời nhân sự giải thích vai trò và quyền theo ao. Hai luồng đồng ý tham gia HTX có nội dung phân biệt quan hệ trong hệ thống với thủ tục kết nạp.
- Tổng quan, ao vận hành và cài đặt tiếp tục dùng workspace hiện có. Tổng quan lấy số liệu thực và công việc từ API. Phép đếm vụ hiện cần nhiều truy vấn khi dữ liệu tăng.

## D. Thay đổi kỹ thuật

- Migration `202611280011_household_directory.sql` thay truy vấn của RPC `org_household_search`, giữ giao diện gọi và cấu trúc kết quả. Mã hộ dùng định danh sẵn có. Migration giữ cấu trúc và dữ liệu hiện có.
- `join-requests.service.js` giảm trường trả về của `GET /organizations/join-requests/:id` theo quyền người xem. `POST /organizations/join-requests/:id/respond` trả `id` và `status`, kể cả khi xử lý lặp.
- Các component thay đổi gồm `OrganizationHouseholds`, `OrganizationInvitations`, `OrganizationInvitationReview`, `CooperativeJoinRequest` và `OrganizationStaff`.
- Fixture `api-organizations.cjs` và `browser-organizations.cjs` kiểm tra tra cứu, xác nhận gửi, quyền xem bản tóm tắt và luồng hiện có.

## E. Giới hạn kiểm chứng và quyết định còn mở

Bộ kiểm tra cục bộ dùng database riêng với fixture. Kiểm chứng triển khai thực tế, PostgreSQL nhiều kết nối và thiết bị di động thật cần môi trường tương ứng. Lịch sử bàn giao lưu khoảng vận hành và người thao tác. Từng sự kiện sản xuất hiện chưa có ảnh chụp bất biến của đơn vị vận hành tại thời điểm phát sinh. Việc chấm dứt quan hệ từ phía HTX và kênh thông báo ngoài ứng dụng cần quyết định nghiệp vụ riêng.

### Kết quả kiểm thử tại workspace

| Kiểm tra | Kết quả |
|---|---|
| Backend `node --test --test-isolation=none` | 43/43 đạt, gồm kiểm tra quyền sản xuất và truy xuất công khai. |
| Frontend `node --test` | 4/4 tệp test đạt. |
| Oxlint, ESLint và `vue-tsc --build` | Đạt. |
| Vite production build | Đạt khi xuất vào thư mục tạm. Thư mục `frontend/dist` hiện có bị từ chối quyền ghi. |
| SQL với PGlite | Áp dụng 32 migration, 8/8 fixture đạt. |
| API HTX và Chromium | 4/4 bài kiểm tra đạt, gồm luồng desktop, tablet và mobile giả lập, đổi vai trò giữa các đơn vị, gửi và nhận lời mời, duyệt gia nhập và tạo hồ sơ hộ. |

Kiểm tra nguồn dùng đọc file trực tiếp vì công cụ đồ thị của dự án không xuất hiện trong phiên làm việc.
