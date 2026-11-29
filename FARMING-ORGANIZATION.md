# Chuyển đổi mô hình quản lý đơn vị nuôi trồng

## Mô hình sau migration `011`

`FARMING_UNIT` dùng chung cho đơn vị nuôi trồng. Người đăng ký luồng nuôi trồng
trở thành `OWNER` và có đầy đủ quyền trong đơn vị. Nhân viên có một nơi làm việc
đang hoạt động, một cơ sở và danh sách quyền trên từng ao. Hồ sơ tài khoản và
giai đoạn việc làm tách biệt. Khi nghỉ việc, giao dịch kết thúc việc làm cũng
kết thúc các phân công ao của giai đoạn đó.

Supabase Auth gửi email nhân viên. Người mới đặt mật khẩu sau khi mở liên kết.
Người đã có tài khoản có thể đăng nhập bằng Magic Link. Quyền lao động chỉ được
kích hoạt sau khi người đó bấm **Xác nhận nơi làm việc**.

```mermaid
flowchart LR
  A[Đăng ký chủ đơn vị] --> B[Đơn vị nuôi trồng]
  B --> C[Cơ sở và ao]
  B --> D[Thêm nhân viên theo email và cơ sở]
  D --> E[Đặt mật khẩu hoặc đăng nhập]
  E --> F[Xác nhận nơi làm việc một lần]
  F --> G[Chủ cấp quyền từng ao]
  C --> H[Vụ nuôi, nhật ký và thu hoạch]
  G --> H
  H --> I[Vận chuyển, nhận hàng, đóng gói và QR]
```

Node.js kiểm quyền và ghi dữ liệu cùng giao dịch PostgreSQL. PostgreSQL bảo vệ
quan hệ và tính bất biến của lịch sử, phiên bản, sản lượng đã thu và bằng chứng.
Vai trò vận chuyển, phân phối và trang quét QR công khai tiếp tục dùng các luồng
riêng của hệ thống. Quy trình nâng cấp database đã có dữ liệu nằm trong [hướng dẫn Supabase](supabase/README.md#nâng-cấp-mô-hình-đơn-vị-nuôi-trồng-và-nhân-viên).
