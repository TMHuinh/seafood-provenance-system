# Supabase Cloud và migration

Để chuyển sang mô hình đơn vị nuôi trồng, áp dụng tuần tự các migration
`202611290001` đến `202611290004` sau khi môi trường đã có đến
`202611280012`. Chạy đối soát quyền sở hữu và thử trên bản sao dữ liệu
trước ngày chuyển đổi. Xem chính sách chuyển đổi, điều kiện dừng và phương án
khôi phục trong phần [nâng cấp mô hình đơn vị nuôi trồng và nhân viên](#nâng-cấp-mô-hình-đơn-vị-nuôi-trồng-và-nhân-viên).

Sau `202611290004`, migration `202611290005_owner_role_permissions.sql`
gắn quyền xác nhận nhật ký và thu hoạch với vai trò chủ đơn vị và gỡ RPC tự sửa quyền.

Áp dụng `202611240005_lot_packaging.sql` sau `202611240004_enqueue_batch_snapshot.sql`
trước khi triển khai backend và frontend có chức năng đóng gói. Migration thêm
hồ sơ đóng gói/kiểm định theo chuyến nhận, xếp hàng ghi hash cùng giao dịch xác
nhận DB và yêu cầu có hồ sơ trước khi phát hành hoặc cấp lại QR. QR cũ giữ nguyên
khả năng truy xuất.

Tiếp theo áp dụng `202611250001_qr_per_packaged_transport.sql` để mỗi chuyến đã
xác nhận đóng gói có thể phát hành QR riêng. Migration giữ nguyên mã đã phát hành
và áp dụng giới hạn một mã đang hoạt động cho mỗi chuyến. QR cũ cấp theo lô
chưa gắn chuyến vẫn truy xuất được và chủ cơ sở vẫn có thể thu hồi mã cũ.
Migration thay các RPC nghiệp vụ cũ bằng hai thao tác ghi nguyên tử dành cho
backend. Node.js dùng `supabase-js` để kiểm tra quyền và điều kiện nghiệp vụ.
PostgreSQL lưu hồ sơ cùng hàng đợi và kiểm tra trạng thái khi chèn QR đồng thời.

Thư mục này chỉ lưu cấu hình Supabase CLI và lịch sử schema của ứng dụng.
Ứng dụng dùng Supabase Cloud. Bộ kiểm thử toàn luồng có stack PostgreSQL/Auth/
PostgREST dùng riêng trong `backend/integration/`, không thay thế database ứng dụng.

## Thành phần

```text
supabase/
├── config.toml
└── migrations/
    └── 08092006_001_initial_schema.sql
```

Không lưu database password, API key hoặc connection string thật trong thư mục
này hay trong Git.

## Migration hiện tại

Migration ban đầu dùng định dạng cũ gồm hai phần:

```sql
-- migrate:up
-- câu lệnh tạo schema

-- migrate:down
-- câu lệnh rollback
```

Khi khởi tạo project cloud, chỉ chạy nội dung nằm giữa `-- migrate:up` và
`-- migrate:down` trong Supabase Dashboard → SQL Editor. Không chạy nguyên file
vì phần `migrate:down` sẽ xóa schema vừa tạo.

## Nâng cấp mô hình đơn vị nuôi trồng và nhân viên

Mốc nâng cấp là database hiện tại sau các migration lịch sử qua
`202611290005_owner_role_permissions.sql`. Dùng các migration tiến `006`–`011`.
Hai file lịch sử bắt đầu bằng `202611290001` được giữ nguyên. Khi tạo database
kiểm thử mới, runner bỏ qua riêng `202611290001_batch_harvest_integrity.sql` vì
`006` đã hợp nhất bản sửa này với kiểm tra phạm vi của `003`.

1. Dùng bản sao staging chạy [preflight chỉ đọc](checks/farming-employment-preflight.sql).
   Đối chiếu ledger hoặc nhật ký SQL Editor và định nghĩa đang chạy của
   `correct_batch`. Xác minh các trường hợp một người có hai nơi làm việc,
   giai đoạn thiếu cơ sở, lịch phân công tương lai và định danh Nguyễn A/B.
2. Áp dụng `006`–`008`. Xác minh role kết nối `seafood_api` do `008` tạo với
   `NOLOGIN`. Người quản trị đặt thông tin đăng nhập cho role giới hạn này,
   rồi cấu hình `DATABASE_URL` ở backend qua kho bí mật triển khai. Khi máy chủ
   cần CA riêng, cấu hình `DATABASE_SSL_CA_FILE`. Cấu hình gửi email trong Supabase Auth
   theo phần xác nhận nơi làm việc bên dưới.
3. Chụp dữ liệu và dừng API ghi cùng worker trước khi chạy `009`. Dùng các biến
   phiên trên **cùng kết nối PostgreSQL** khi có quyết định đã xác minh.

   | Biến phiên | Giá trị được duyệt |
   | --- | --- |
   | `seafood.employment_farm_map` | JSON object có khóa là ID giai đoạn nhân viên, giá trị là ID cơ sở thuộc đơn vị đó. |
   | `seafood.employment_end_ids` | JSON array chứa những ID giai đoạn nhân viên đã xác minh cần kết thúc. |
   | `seafood.verified_employment_53fb3260` | JSON chính xác từ `proposed_incident_tuple` sau khi đối chiếu người, membership, ao, cơ sở và chủ thực tế. |

   Đặt các biến bằng `SELECT set_config(tên_biến, giá_trị_json, false)` rồi
   chạy file `009` trong phiên đó. Kiểm tra lại snapshot, giữ cả bản sao và
   nhật ký thay đổi. Nếu có ngoại lệ chưa xử lý, migration dừng trong giao dịch.
4. Giữ API và worker cũ ở trạng thái dừng. Chạy `010` để gỡ bảng lời mời, bảng
   quyền cấp cơ sở, view và RPC nội bộ cũ. Chạy [kiểm tra phụ thuộc trước khi dọn](checks/farming-employment-cleanup-preflight.sql)
   ở mốc `010`, rồi chạy `011` để gỡ RPC nghiệp vụ,
   quyền ghi cũ và các cột nhân sự dư. Migration giữ trigger bảo vệ lịch sử,
   tính bất biến của bằng chứng, tổng thu hoạch và chủ cuối. Khởi động backend,
   worker và frontend mới sau `011`. Backend mới tự ghi phiên bản vụ và hàng
   đợi bằng chứng trong giao dịch. Diễn tập thứ tự này ở staging trước khi
   áp dụng trên môi trường thật.
5. So sánh ID, tác giả, snapshot, event ID, hash và URL QR trước và sau. Chạy
   thử đăng ký, email, xác nhận, cấp quyền, nghỉ việc và chuyển nơi làm trên
   staging. Kiểm thử cả luồng vận chuyển, nhận hàng, đóng gói và truy xuất.
   Sau khi chạy bản mới với dữ liệu thật, dùng migration sửa tiến nếu cần khắc
   phục và đối soát sự kiện đã ghi blockchain trước mọi quyết định khôi phục.

### Email xác nhận nơi làm việc

Backend gọi `signInWithOtp` của Supabase Auth để gửi email đến tài khoản đã có
trong dự án hoặc vừa được chủ đơn vị cấp. Người mới mở liên kết để đặt mật khẩu.
Người đã có tài khoản có thể đăng nhập bằng Magic Link. Cả hai xác nhận đơn vị
và cơ sở trên ứng dụng trước khi được kích hoạt.

- Trước khi triển khai backend mới, thêm `<FRONTEND_URL>/staff-activation**`
  vào Redirect URLs trong **Authentication → URL Configuration**. Giữ URL
  `/xac-nhan-noi-lam-viec**` nếu còn email cũ chưa dùng. Supabase giữ tham số
  `staff_token` khi chuyển hướng về frontend. Môi trường phát triển dùng
  `http://localhost:5173` hoặc `http://127.0.0.1:5173`.
- Mẫu **Magic Link** và **Confirm signup** của Supabase Auth cần dùng
  `{{ .ConfirmationURL }}` cho nút mở liên kết. Email được gửi bằng cấu hình Auth
  của dự án. Để gửi cho địa chỉ bên ngoài nhóm quản trị, thiết lập SMTP tùy chỉnh
  trong Supabase Auth và kiểm tra gửi thử trên staging.
- Thời hạn xác nhận nơi làm việc là 48 giờ. Liên kết đăng nhập trong email dùng
  thời hạn Email OTP của Supabase Auth. Chủ có thể gửi lại từ trang **Nhân viên**.

## Chuẩn hóa cho Supabase CLI

Trước khi dùng `supabase db push`, cần:

- Đổi tên migration sang `YYYYMMDDHHMMSS_ten_migration.sql`.
- Mỗi file chỉ chứa migration tiến, không chứa rollback trong cùng file.
- Bật `[db.migrations] enabled = true` trong `config.toml`.

Sau khi chuẩn hóa:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

Không chạy `supabase db push` với migration hiện tại khi chưa chuẩn hóa.

## Hàng đợi Blockchain bền vững

Sau toàn bộ migration hiện có đến `202611090001_transport_delivery_proof.sql`,
áp dụng `202611230001_blockchain_outbox.sql` trước khi khởi động backend mới.
Sau đó áp dụng `202611230002_business_conflicts.sql` để các RPC nghiệp vụ trả
`PT409` thay vì mã serialization `40001`, tránh vòng thử lại của PostgREST khi
điều kiện nghiệp vụ không thể tự thay đổi (như phát hành QR trước khi nhận hàng).
Sau `202611240002_qr_business_conflict.sql`, chạy
`202611240003_blockchain_records_access.sql` để chặn truy cập trực tiếp vào
`blockchain_records` từ vai trò `anon` và `authenticated`. API vẫn trả thông tin
bằng chứng cần thiết qua backend.

Triển khai backend có hỗ trợ `batch_version_v1` rồi mới áp dụng
`202611240004_enqueue_batch_snapshot.sql`. Trigger lưu snapshot cùng hàng đợi
trong transaction. Worker backend định dạng payload và ghi hash lên chain.
Backend vẫn xử lý được các công việc đã lưu theo định dạng cũ.
Chỉ áp dụng lên database thật khi đã chọn đúng môi trường và được phê duyệt.
Migration thêm outbox, lease ví ký, `blockchain_records.chain_id`, giao dịch đã ký, unique event
và RPC xác nhận/đính chính/thu hồi nhật ký theo transaction.

Kiểm tra event trùng trước khi triển khai:

```sql
SELECT event_id, count(*)
FROM public.blockchain_records
GROUP BY event_id HAVING count(*) > 1;
```

Nếu có trùng, migration dừng và rollback; cần đối soát từng bằng chứng, không
xóa tự động. Migration backfill từ snapshot thu hoạch chưa có proof SUCCESS,
không tái tạo payload batch/nhật ký cũ. Công việc đã gắn contract cũ không tự
chuyển sang contract mới. Dừng worker khi triển khai migration/đổi cấu hình,
đối soát công việc đang chờ trước khi mở lại ghi.
Các proof vụ/nhật ký cũ còn PENDING/FAILED nhưng không có payload gốc trong
outbox cần đối soát riêng; bản phát hành này không tự khôi phục chúng từ dữ liệu
hiện tại. Với nhật ký legacy còn DRAFT nhưng đã có version/proof từ một lần xác
nhận dở dang, cần giải quyết xung đột đó trước khi xác nhận tiếp.

Outbox chỉ dành cho `service_role`, có trigger bảo vệ payload, lease có thời
hạn và token để từ chối worker cũ. Nghiệp vụ, phiên bản, audit và công việc ghi
nhật ký được commit cùng nhau. Trạng thái `CONFIRMED` của nhật ký là xác nhận
nghiệp vụ; trạng thái proof SUCCESS chỉ có sau khi đối soát/giao dịch chain thành
công. Thu hồi không phải chờ RPC hoạt động. Các công việc lỗi được giữ và thử
lại với thời gian chờ tăng dần, không bỏ sau một số lần cố định.

Chạy `npm run test:system` từ `backend/` để kiểm tra chuỗi migration và workflow
trên database Docker riêng, có hủy dữ liệu test sau khi kết thúc. Không trỏ
stack này vào database staging/production.

## Thu hoạch và lô hàng

Sau migration `202609180001_batch_versions.sql`, chạy toàn bộ
`migrations/202610050001_harvest_lots.sql` trong SQL Editor trước khi dùng
chức năng thu hoạch mới. Sau đó chạy `migrations/202610170001_harvest_conflict_status.sql`
để xung đột nghiệp vụ trả HTTP 409, tránh bị thử lại như lỗi serialization.
Migration thu hoạch thêm `harvests.is_final`, `harvest_lots`,
RPC `record_batch_harvest` và trigger bảo vệ tổng sản lượng. RPC chỉ được
gọi bằng `service_role`; lưu thu hoạch, lô, tổng sản lượng và phiên bản vụ
trong cùng transaction. Bảng lô bật RLS; không mở truy cập công khai.
Các lần thu hoạch cũ được giữ nguyên, chưa có lô tương ứng và không được
tự coi là có bằng chứng blockchain. Tổng sản lượng khi ghi thu mới bao gồm
các lần thu cũ. Chức năng chưa hỗ trợ sửa/xóa lần thu đã ghi.

## Vận chuyển lô sau thu hoạch

Sau migration `202610190001_harvest_lot_transport.sql`, chạy tiếp
`migrations/202610190002_transporter_workflow.sql`, rồi chạy
`migrations/202610190003_transport_blockchain_events.sql` trong SQL Editor.
Migration thứ ba thêm lịch sử sự kiện vận chuyển bất biến, hàng đợi gửi lại
blockchain, mốc nhiệt độ/vị trí và báo giao của người vận chuyển. Migration kế
tiếp gắn quyền xác nhận với đúng nhà phân phối nhận hàng.

Sau đó chạy `migrations/202610260001_transport_recipient_confirmation.sql`.
Migration này gắn yêu cầu mới với tổ chức nhà phân phối nhận hàng và chuyển
quyền xác nhận `DELIVERED` từ cơ sở gửi sang tài khoản `DISTRIBUTOR` thuộc tổ
chức nhận. Chọn tổ chức nhận trong danh sách nhà phân phối đang có tài khoản;
các chuyến cũ chưa gắn người nhận có thể được cơ sở tạo yêu cầu gán nhà phân
phối từ lịch sử chuyến (việc gán được ghi thành sự kiện). Chuyến đã giao hoặc
đã hủy không thể gán lại.

Chạy tiếp `migrations/202610260002_transport_tracking_updates.sql` để bật các
mốc hành trình do người vận chuyển chủ động ghi: lấy hàng, đang trên đường,
đến/rời điểm trung chuyển, đang giao và giao chưa thành công. Mỗi mốc cần địa
điểm hiện tại, có thể kèm ghi chú. Sau đó chạy
`migrations/202610260003_transport_tracking_temperature.sql` để gộp nhiệt độ
vào cùng mốc cập nhật hành trình; mỗi lần lưu chỉ tạo một sự kiện và một lượt
đưa vào hàng đợi blockchain. Cuối cùng chạy
`migrations/202610260004_transport_delivery_report_simplified.sql`: người vận
chuyển chỉ báo đã tới điểm giao, còn nhà phân phối đã chọn xác nhận đã nhận.
Tên người nhận và mã biên nhận không còn bắt buộc. Cuối cùng chạy
`migrations/202610260005_transport_success_in_tracking.sql` để đưa trạng thái
giao thành công vào cùng form cập nhật hành trình và bỏ endpoint báo giao riêng.
Trạng thái này chỉ đánh dấu đang chờ nhà phân phối xác nhận; không tự đóng chuyến.

Sau khi chạy các migration QR `202611070001_lot_trace_codes.sql` và
`202611080001_distributor_qr.sql` ở mục QR bên dưới, chạy tiếp
`migrations/202611090001_transport_delivery_proof.sql` để yêu cầu ảnh bằng chứng
Cloudinary khi người vận chuyển báo giao thành công. URL ảnh được lưu trong
`delivery_report` và payload sự kiện để nhà phân phối, người vận chuyển và cơ sở
tạo chuyến có thể xem lại.

Các mốc được neo theo thứ tự, mỗi mốc dùng hash riêng và tham chiếu hash mốc
trước. Backend tự thử gửi lại khi blockchain lỗi; trạng thái giao diện chỉ là
`Đã xác nhận trên blockchain` sau khi có xác nhận từ contract. Bản ghi blockchain
chỉ chứa hash, còn nội dung chi tiết nằm trong Supabase. Cần cấu hình đủ
`BLOCKCHAIN_RPC_URL`, `BLOCKCHAIN_CONTRACT_ADDRESS` và `BLOCKCHAIN_PRIVATE_KEY`
trong `backend/.env`; thiếu cấu hình thì giao dịch sẽ ở trạng thái chờ và chưa
được ghi lên chain thật.

## Lịch sử phiên bản vụ nuôi

Chạy toàn bộ file `migrations/202609180001_batch_versions.sql` trong SQL Editor
sau các migration trước đó và trước khi khởi động backend mới. File bổ sung
`batches.current_version`, bảng `batch_versions`, sự kiện `BATCH_CORRECTED`
và hàm `correct_batch` chỉ cho backend gọi bằng quyền `service_role`.
Snapshot và cập nhật vụ được lưu trong cùng transaction; gửi blockchain diễn
ra sau transaction. Dữ liệu vụ có sẵn được lưu làm phiên bản nền tại thời điểm
migration, không phải lịch sử được khôi phục từ blockchain.

### Hoàn tác (DOWN)

Phần `-- migrate:down` nằm cuối file
[migrations/202609180001_batch_versions.sql](migrations/202609180001_batch_versions.sql),
trong khối chú thích `/* ... */`. Chạy toàn bộ file chỉ thực thi UP.
Để chạy DOWN, sao chép riêng nội dung bên trong khối chú thích (không lấy
`/*` và `*/`) sang truy vấn SQL Editor mới và chạy. Không chạy kèm phần UP.

Trước khi chạy, sao lưu `batch_versions` nếu cần giữ lịch sử và đưa ứng dụng
về phiên bản không phụ thuộc `current_version`, `batch_versions`, `correct_batch`.
DOWN xóa trigger, hai hàm, bảng lịch sử (toàn bộ dữ liệu) và cột phiên bản.
Nội dung hiện tại trong `batches`, bảng `blockchain_records` và dữ liệu trên
blockchain được giữ nguyên; thông tin đã sửa không tự trở về giá trị cũ.
Giá trị enum `BATCH_CORRECTED` cũng được giữ để bảo toàn các bản ghi tham chiếu.

Không chạy lại UP ngay sau DOWN nếu đã ghi sự kiện đính chính lên blockchain:
UP sẽ bắt đầu lại từ phiên bản 1, khiến các mã sự kiện của phiên bản tiếp theo
có thể trùng với mã đã ghi. Cần phục hồi lịch sử và số phiên bản phù hợp trước
khi bật lại chức năng đính chính. Phần DOWN không thay đổi lịch sử migration
của Supabase CLI.

## QR do nhà phân phối phát hành

Sau migration `202611070001_lot_trace_codes.sql`, áp dụng
`202611080001_distributor_qr.sql` trước khi đưa backend/frontend mới vào sử dụng.
Chỉ chạy trên database thật sau khi được phê duyệt riêng. Migration bổ sung
người/tổ chức/chuyến phát hành và hai RPC chỉ dành cho `service_role`:
`manage_received_lot_qr` và `revoke_legacy_lot_qr`. Quyền ghi trực tiếp bảng
`lot_trace_codes` của `service_role` bị thu hồi để backend cũ không phát hành
QR theo quyền chủ cơ sở.

Nhà phân phối chỉ xem/phát hành QR khi đúng tổ chức nhận, tài khoản và tổ chức
đang hoạt động, chuyến đã DELIVERED và có sự kiện xác nhận của bên nhận khớp
tổ chức. Báo giao của người vận chuyển hoặc trạng thái DELIVERED từ luồng cũ
không đủ điều kiện. Không tự gán hay tạo lại bằng chứng xác nhận cho dữ liệu cũ.

Áp dụng `202611240001_lot_trace_reissue.sql` sau
`202611220001_transport_receipts.sql`, trước khi triển khai luồng phát hành lại.
Chạy tiếp `202611240002_qr_business_conflict.sql`: migration phát hành lại đã
tạo lại RPC QR, nên cần giữ mã lỗi nghiệp vụ `PT409` trên phiên bản RPC mới.
File này không đổi lịch sử QR hoặc các quyền đã cấp; không chạy lại migration
`202611230002` nếu migration đó đã được áp dụng.

Mỗi lô dùng chung tối đa một mã đang hoạt động. Các tổ chức đã xác nhận nhận
cùng lô có thể tải mã. Tổ chức đã phát hành có thể thu hồi mã và chủ động phát
hành mã mới sau khi thu hồi. Bảng `lot_trace_codes` giữ lại lịch sử, nên tem
dùng mã đã thu hồi vẫn báo đã thu hồi khi quét.

QR đời cũ do chủ cơ sở phát hành giữ nguyên mã và trạng thái. Chủ cơ sở vẫn có
thể thu hồi QR đời cũ của mình.
Trang nhận hàng hiển thị chức năng QR sau khi xác nhận; trang thu hoạch giữ
quyền xem/tải của chủ cơ sở.

Kiểm thử RPC trong một database PostgreSQL **rỗng, dành riêng để hủy sau test**,
có tên `qr_disposable_<tên_duy_nhất>` và các role test `anon`, `authenticated`,
`service_role` đã được cấp trước:

```sh
psql -X --dbname=qr_disposable_<tên_duy_nhất> -f supabase/tests/distributor_qr.sql
```

Script từ chối database khác tên hoặc có sẵn bảng public, tạo fixture tối thiểu
và chạy hai migration QR thật. Script không kiểm chứng toàn bộ chuỗi migration
của ứng dụng. Không chạy trên database dùng chung, staging hay production.
Sau khi script SQL thành công, chạy kiểm thử hai kết nối đồng thời trên cùng
database fixture:

```sh
bash supabase/tests/distributor_qr-concurrency.sh qr_disposable_<tên_duy_nhất>
```

Harness yêu cầu marker của fixture và vùng UUID test chưa được sử dụng; kiểm
tra hai bên phát hành cùng lô, rồi thu hồi song song với yêu cầu phát hành lại.
Harness để lại fixture và log trong `/tmp` để kiểm tra; không xóa/reset dữ liệu.
Kết quả test tuần tự không thay thế kiểm thử concurrency. Nếu chưa có môi trường
test phù hợp, ghi rõ các kiểm tra SQL/concurrency chưa chạy.

Khi quay lui ứng dụng, giữ các cột và mã hiện có, tắt thao tác phát hành trước.
Không cấp lại quyền ghi trực tiếp hoặc đưa luồng chủ cơ sở phát hành trở lại
như cách hoàn tác tự động. Không xóa bảng/cột, đổi mã hay thu hồi hàng loạt QR.
