package vn.seafoodprovenance.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "DistributorDocuments")
public class DistributorDocuments extends Plugin {
    private static final int PDF_LIMIT = 8 * 1024 * 1024;
    private static final int SVG_LIMIT = 256 * 1024;
    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]++={0,2}");
    private static final Pattern PDF_END = Pattern.compile("startxref\\s+(\\d{1,8})\\s+%%EOF\\s*\\z");
    private static final Pattern PDF_XREF_STREAM = Pattern.compile("\\d+\\s+\\d+\\s+obj\\s*<<[\\s\\S]*?/Type\\s*/XRef\\b");
    // The QR renderer emits two static paths. Exclude scripts, entities, links and foreign elements.
    private static final Pattern QR_SVG = Pattern.compile(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ([1-9][0-9]{1,2}) \\1\" shape-rendering=\"crispEdges\">"
        + "<path fill=\"#ffffff\" d=\"M0 0h\\1v\\1H0z\"/><path stroke=\"#000000\" d=\"[Mmh0-9. ]++\"/></svg>\\s*\\z"
    );

    // Both save and result processing run on the Capacitor bridge thread.
    private record PendingDocument(String callbackId, byte[] bytes) {}
    private PendingDocument pending;

    @PluginMethod
    public void save(PluginCall call) {
        String type = call.getString("type", "");
        String name = call.getString("name", "");
        String base64 = call.getString("base64", "");
        // Capacitor serializes picker options into Android saved state. Keep the payload out of that Bundle.
        call.getData().remove("base64");
        if (pending != null) {
            call.reject("Đang lưu một tệp khác. Hãy hoàn tất thao tác trước.");
            return;
        }
        boolean pdf = "application/pdf".equals(type) && "nhan-thuy-san-xanh.pdf".equals(name);
        boolean svg = "image/svg+xml".equals(type) && name.matches("qr-[a-zA-Z0-9-]+\\.svg");
        if ((!pdf && !svg) || base64.isEmpty()) {
            call.reject("Tên, loại hoặc nội dung tệp không hợp lệ.");
            return;
        }
        int limit = pdf ? PDF_LIMIT : SVG_LIMIT;
        if (base64.length() > 4 * ((limit + 2) / 3)) {
            rejectSize(call, pdf);
            return;
        }
        byte[] bytes;
        try {
            if (base64.length() % 4 != 0 || !BASE64.matcher(base64).matches()) throw new IllegalArgumentException();
            bytes = Base64.decode(base64, Base64.NO_WRAP);
        } catch (IllegalArgumentException error) {
            call.reject("Dữ liệu Base64 của tệp không hợp lệ.");
            return;
        }
        if (bytes.length > limit) {
            rejectSize(call, pdf);
            return;
        }
        if (pdf ? !isPdf(bytes) : !QR_SVG.matcher(new String(bytes, StandardCharsets.UTF_8)).matches()) {
            call.reject(pdf ? "Nội dung PDF không hợp lệ." : "Nội dung SVG của mã QR không hợp lệ.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type)
            .putExtra(Intent.EXTRA_TITLE, name);
        pending = new PendingDocument(call.getCallbackId(), bytes);
        try {
            startActivityForResult(call, intent, "writeDocument");
        } catch (RuntimeException error) {
            pending = null;
            call.reject("Không mở được trình lưu tệp Android.", error);
        }
    }

    @ActivityCallback
    private void writeDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        getBridge().execute(() -> {
            boolean restored = PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId());
            PendingDocument document = pending;
            if (!restored && (document == null || !document.callbackId().equals(call.getCallbackId()))) return;
            if (!restored) pending = null;
            if (result.getResultCode() != Activity.RESULT_OK) {
                call.resolve(new JSObject().put("saved", false));
                return;
            }
            Uri uri = result.getData() == null ? null : result.getData().getData();
            if (uri == null || !"content".equals(uri.getScheme())) {
                call.reject("Không nhận được vị trí lưu tệp.");
                return;
            }
            if (restored) {
                boolean removed = discard(uri);
                call.reject(removed ? "Phiên lưu đã kết thúc. Hãy xuất lại tệp."
                    : "Phiên lưu đã kết thúc. Hãy kiểm tra tệp ở vị trí đã chọn rồi xuất lại.");
                return;
            }
            try {
                try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException("Cannot open output stream");
                    output.write(document.bytes());
                }
            } catch (IOException | RuntimeException error) {
                boolean removed = discard(uri);
                call.reject(removed ? "Không lưu được tệp vào vị trí đã chọn."
                    : "Không lưu được tệp. Hãy kiểm tra và xóa tệp ghi dở ở vị trí đã chọn.", error);
                return;
            }
            call.resolve(new JSObject().put("saved", true));
        });
    }

    private static boolean isPdf(byte[] bytes) {
        if (bytes.length < 32) return false;
        String header = new String(bytes, 0, 8, StandardCharsets.US_ASCII);
        if (!header.matches("%PDF-[12]\\.[0-9]")) return false;
        int tailLength = Math.min(bytes.length, 128);
        var footer = PDF_END.matcher(new String(bytes, bytes.length - tailLength, tailLength, StandardCharsets.US_ASCII));
        if (!footer.find()) return false;
        int offset = Integer.parseInt(footer.group(1));
        if (offset <= 8 || offset >= bytes.length - 5) return false;
        String xref = new String(bytes, offset, Math.min(512, bytes.length - offset), StandardCharsets.US_ASCII);
        return xref.startsWith("xref\n") || xref.startsWith("xref\r") || PDF_XREF_STREAM.matcher(xref).lookingAt();
    }

    private static void rejectSize(PluginCall call, boolean pdf) {
        call.reject(pdf ? "PDF vượt giới hạn lưu 8 MiB trên Android. Hãy xuất đầy đủ số bản bằng trình duyệt web."
            : "Ảnh QR SVG vượt giới hạn lưu 256 KiB trên Android.");
    }

    private boolean discard(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        try {
            return DocumentsContract.isDocumentUri(getContext(), uri)
                ? DocumentsContract.deleteDocument(resolver, uri)
                : resolver.delete(uri, null, null) > 0;
        } catch (IOException | RuntimeException error) {
            return false;
        }
    }
}
