# Design system Nhà phân phối

Giao diện lấy sáu mockup trong `design-references/` làm tham chiếu. Kết quả **Data-Dense Dashboard** từ UI/UX Pro Max định hướng bố cục ưu tiên bảng, số liệu và thao tác. Màu đại dương, logo và Be Vietnam Pro theo nhận diện Thủy sản Xanh.

| Thành phần | Quy ước |
| --- | --- |
| Màu hành động | Teal `#0D9488`. Nền nút chữ trắng dùng `#0F766E`, hover `#115E59`. |
| Điều hướng | Sidebar `#06343D` đến `#07545C`, rộng 248 px hoặc 72 px khi thu gọn. Topbar cao 64 px. |
| Bề mặt | Canvas `#F3F8F9`, card trắng, viền `#DBE8ED`, bo góc 15 px và bóng nhẹ. |
| Kiểu chữ | Be Vietnam Pro, tiêu đề trang 28–36 px, tiêu đề khối 18–21 px, bảng 13 px, nội dung 14 px. |
| Tương tác | Trạng thái có chữ đi cùng màu, focus rõ, chuyển trạng thái 150–180 ms và hỗ trợ reduced motion. |
| Responsive | Drawer dưới 1024 px. Panel phụ xuống dưới khi vùng nội dung hẹp. Bảng nghiệp vụ cuộn trong vùng riêng. Label Studio về một cột khi thiếu chiều rộng. |

Token của role nằm trong `frontend/src/App.vue`. `workspace.css` dùng chung kiểu card, KPI, trường nhập, trạng thái, bảng và panel. `StatGrid.vue` và `SectionHeading.vue` chuẩn hóa các thành phần lặp lại. Sidebar và topbar dùng biến thể Nhà phân phối trong `AppNavbar.vue`.

Dùng số liệu và trạng thái từ API hiện hành. KPI công khai tính cả mã sắp hết hạn. Các lát biểu đồ phân bố dùng nhóm loại trừ nhau. Nhãn in lấy quy cách, kích thước và khối lượng từ cấu hình hoặc phiên bản người dùng chọn. Vùng QR dùng nền trắng và giữ vùng trống quanh mã.
