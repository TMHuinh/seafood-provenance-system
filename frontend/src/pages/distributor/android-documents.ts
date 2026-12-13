import { Capacitor, registerPlugin } from '@capacitor/core'

export const distributorAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
// ponytail: A single bridge message fits current label batches. Stream chunks if supported exports outgrow this cap.
export const androidPdfLimit = 8 * 1024 * 1024
const androidSvgLimit = 256 * 1024
const documents = registerPlugin<{
  save(options: { name: string; type: string; base64: string }): Promise<{ saved: boolean }>
}>('DistributorDocuments')

export async function saveAndroidDocument(blob: Blob, name: string) {
  const pdf = blob.type === 'application/pdf'
  if ((!pdf && blob.type !== 'image/svg+xml') || !blob.size) throw new Error('Loại hoặc nội dung tệp không hợp lệ.')
  if (blob.size > (pdf ? androidPdfLimit : androidSvgLimit)) {
    throw new Error(pdf ? 'PDF vượt giới hạn lưu 8 MiB trên Android. Hãy xuất đầy đủ số bản bằng trình duyệt web.'
      : 'Ảnh QR SVG vượt giới hạn lưu 256 KiB trên Android.')
  }
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const readFailed = () => reject(new Error('Không đọc được tệp để lưu.'))
    reader.onload = () => {
      const prefix = `data:${blob.type};base64,`
      if (typeof reader.result !== 'string' || !reader.result.startsWith(prefix)) return readFailed()
      resolve(reader.result.slice(prefix.length))
    }
    reader.onerror = readFailed
    reader.onabort = readFailed
    reader.readAsDataURL(blob)
  })
  const { saved } = await documents.save({ name, type: blob.type, base64 })
  return saved
}
