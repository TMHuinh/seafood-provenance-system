export const adminNavigation: { name: string; label: string; icon: string; group?: string }[] = [
  { name: 'admin-overview', label: 'Tổng quan', icon: 'dashboard', group: 'Quản trị hệ thống' },
  { name: 'admin-users', label: 'Quản lý tài khoản', icon: 'manage_accounts' },
  { name: 'admin-units', label: 'Quản lý đơn vị', icon: 'corporate_fare' },
  { name: 'admin-farming', label: 'Giám sát nuôi trồng', icon: 'water', group: 'Giám sát chuỗi' },
  { name: 'admin-lots', label: 'Giám sát lô thủy sản', icon: 'inventory_2' },
  { name: 'admin-trace', label: 'Truy xuất nguồn gốc', icon: 'qr_code_scanner' },
  { name: 'admin-blockchain', label: 'Giám sát Blockchain', icon: 'verified' },
  { name: 'admin-reports', label: 'Báo cáo & thống kê', icon: 'bar_chart', group: 'Phân tích' },
]
