export const recordingStatuses = new Set<string>(['GROWING', 'READY_FOR_HARVEST'])
export function startRecordingHint(canStart: boolean) {
  return canStart ? 'Chọn Bắt đầu nuôi trong danh sách vụ để ghi nhật ký và thu hoạch.'
    : 'Nhờ người phụ trách bắt đầu vụ trước khi ghi nhật ký hoặc thu hoạch.'
}
