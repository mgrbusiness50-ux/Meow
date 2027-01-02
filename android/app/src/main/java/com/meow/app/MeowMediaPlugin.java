package com.meow.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native MediaStore gallery saver for Meow Android App.
 * Saves images permanently to Pictures/Meow on Android 10+ (API 29+) without
 * requesting broad storage permissions, and streams bytes in 16 KB chunks to
 * stay safe on low-RAM Android devices.
 */
@CapacitorPlugin(name = "MeowMedia")
public class MeowMediaPlugin extends Plugin {

    private static final String LOG_TAG = "MeowMedia";
    private static final long MAX_IMAGE_BYTES = 25L * 1024L * 1024L;
    private static final int IO_BUFFER_SIZE = 16 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 12_000;
    private static final int READ_TIMEOUT_MS = 30_000;

    private static final Set<String> ALLOWED_IMAGE_MIMES = new HashSet<>(
        Arrays.asList(
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
            "image/heic",
            "image/heif",
            "image/avif"
        )
    );

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void saveImageToGallery(PluginCall call) {
        final Context context = getContext();
        if (context == null) {
            call.reject("تعذر الوصول إلى تخزين الجهاز حاليًا.");
            return;
        }
        final String rawUrl = call.getString("url", "");
        final String rawName = call.getString("fileName", "");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("رابط الصورة غير صالح.");
            return;
        }

        final String trimmedUrl = rawUrl.trim();
        executor.execute(() -> {
            HttpURLConnection conn = null;
            InputStream inputStream = null;
            Uri insertedUri = null;
            OutputStream out = null;

            try {
                String mimeType = "image/jpeg";

                if (trimmedUrl.startsWith("data:")) {
                    int commaIdx = trimmedUrl.indexOf(',');
                    if (commaIdx <= 5) {
                        call.reject("بيانات الصورة غير صالحة.");
                        return;
                    }
                    String header = trimmedUrl.substring(5, commaIdx).toLowerCase(Locale.ROOT);
                    if (!header.contains(";base64")) {
                        call.reject("صيغة بيانات الصورة غير مدعومة.");
                        return;
                    }
                    String declaredMime = normalizeImageMime(header.split(";")[0]);
                    if (!ALLOWED_IMAGE_MIMES.contains(declaredMime)) {
                        call.reject("صيغة الصورة غير مدعومة للحفظ.");
                        return;
                    }
                    mimeType = declaredMime;
                    String base64Payload = trimmedUrl.substring(commaIdx + 1).replaceAll("\\s+", "");
                    if (base64Payload.length() > 35_000_000) {
                        call.reject("حجم الصورة أكبر من الحد المسموح (25 ميجابايت).");
                        return;
                    }
                    byte[] decoded = Base64.decode(base64Payload, Base64.DEFAULT);
                    if (decoded.length == 0 || decoded.length > MAX_IMAGE_BYTES) {
                        call.reject("حجم الصورة غير صالح للحفظ.");
                        return;
                    }
                    inputStream = new ByteArrayInputStream(decoded);
                } else {
                    URL parsed = new URL(trimmedUrl);
                    String protocol = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase(Locale.ROOT);
                    if (!"https".equals(protocol) && !"http".equals(protocol)) {
                        call.reject("رابط الصورة غير آمن.");
                        return;
                    }
                    if (isBlockedHost(parsed.getHost())) {
                        call.reject("مصدر الصورة غير مسموح به.");
                        return;
                    }
                    conn = (HttpURLConnection) parsed.openConnection();
                    conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                    conn.setReadTimeout(READ_TIMEOUT_MS);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.connect();

                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) {
                        call.reject(
                            code == 401 || code == 403
                                ? "انتهت صلاحية رابط الصورة، افتح الصورة مرة أخرى وحاول الحفظ."
                                : "تعذر تنزيل الصورة من السيرفر."
                        );
                        return;
                    }
                    String contentMime = normalizeImageMime(conn.getContentType());
                    if (contentMime != null && ALLOWED_IMAGE_MIMES.contains(contentMime)) {
                        mimeType = contentMime;
                    } else if (contentMime != null && !contentMime.isEmpty() && !"application/octet-stream".equals(contentMime)) {
                        call.reject("الملف الذي تم تنزيله ليس صورة مدعومة.");
                        return;
                    }
                    long declaredLength = conn.getContentLengthLong();
                    if (declaredLength > MAX_IMAGE_BYTES) {
                        call.reject("حجم الصورة أكبر من الحد المسموح (25 ميجابايت).");
                        return;
                    }
                    inputStream = conn.getInputStream();
                }

                String safeName = buildSafeImageFileName(rawName, mimeType);
                long writtenBytes = 0L;
                byte[] buffer = new byte[IO_BUFFER_SIZE];

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = context.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
                    values.put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        Environment.DIRECTORY_PICTURES + File.separator + "Meow"
                    );
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);

                    insertedUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (insertedUri == null) {
                        call.reject("تعذر إنشاء ملف الصورة داخل المعرض.");
                        return;
                    }

                    out = resolver.openOutputStream(insertedUri);
                    if (out == null) {
                        resolver.delete(insertedUri, null, null);
                        insertedUri = null;
                        call.reject("تعذر الكتابة إلى معرض الصور.");
                        return;
                    }

                    int read;
                    while ((read = inputStream.read(buffer)) != -1) {
                        if (writtenBytes == 0L && read > 0 && isSuspiciousNonImageHeader(buffer, read)) {
                            closeQuietly(out);
                            out = null;
                            resolver.delete(insertedUri, null, null);
                            insertedUri = null;
                            call.reject("الملف الذي تم تنزيله ليس صورة آمنة.");
                            return;
                        }
                        writtenBytes += read;
                        if (writtenBytes > MAX_IMAGE_BYTES) {
                            closeQuietly(out);
                            out = null;
                            resolver.delete(insertedUri, null, null);
                            insertedUri = null;
                            call.reject("حجم الصورة أكبر من الحد المسموح (25 ميجابايت).");
                            return;
                        }
                        out.write(buffer, 0, read);
                    }
                    out.flush();
                    closeQuietly(out);
                    out = null;
                    if (writtenBytes == 0L) {
                        resolver.delete(insertedUri, null, null);
                        insertedUri = null;
                        call.reject("ملف الصورة فارغ أو غير مكتمل.");
                        return;
                    }

                    ContentValues readyValues = new ContentValues();
                    readyValues.put(MediaStore.Images.Media.IS_PENDING, 0);
                    resolver.update(insertedUri, readyValues, null, null);

                    JSObject result = new JSObject();
                    result.put("saved", true);
                    result.put("uri", insertedUri.toString());
                    result.put("fileName", safeName);
                    result.put("location", "Pictures/Meow");
                    call.resolve(result);
                    return;
                }

                // Android 7.0 - 9.0 fallback without requesting broad WRITE_EXTERNAL_STORAGE
                File baseDir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                if (baseDir == null) {
                    baseDir = new File(context.getFilesDir(), "Pictures");
                }
                File meowDir = new File(baseDir, "Meow");
                if (!meowDir.exists() && !meowDir.mkdirs()) {
                    call.reject("تعذر إنشاء مجلد حفظ الصور.");
                    return;
                }
                File outFile = new File(meowDir, safeName);
                out = new FileOutputStream(outFile);
                int read;
                while ((read = inputStream.read(buffer)) != -1) {
                    if (writtenBytes == 0L && read > 0 && isSuspiciousNonImageHeader(buffer, read)) {
                        closeQuietly(out);
                        out = null;
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        call.reject("الملف الذي تم تنزيله ليس صورة آمنة.");
                        return;
                    }
                    writtenBytes += read;
                    if (writtenBytes > MAX_IMAGE_BYTES) {
                        closeQuietly(out);
                        out = null;
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        call.reject("حجم الصورة أكبر من الحد المسموح (25 ميجابايت).");
                        return;
                    }
                    out.write(buffer, 0, read);
                }
                out.flush();
                closeQuietly(out);
                out = null;
                if (writtenBytes == 0L) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                    call.reject("ملف الصورة فارغ أو غير مكتمل.");
                    return;
                }

                MediaScannerConnection.scanFile(
                    context,
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { mimeType },
                    null
                );

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("uri", Uri.fromFile(outFile).toString());
                result.put("fileName", safeName);
                result.put("location", "Meow");
                call.resolve(result);
            } catch (Exception err) {
                Log.w(LOG_TAG, "saveImageToGallery failed: " + err.getClass().getSimpleName() + ": " + err.getMessage());
                if (insertedUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        context.getContentResolver().delete(insertedUri, null, null);
                    } catch (Exception ignored) {
                        // Best-effort cleanup
                    }
                }
                call.reject("تعذر حفظ الصورة على الجهاز، تأكد من الاتصال والمساحة المتاحة.");
            } finally {
                closeQuietly(out);
                closeQuietly(inputStream);
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private static boolean isSuspiciousNonImageHeader(byte[] bytes, int length) {
        if (bytes == null || length < 2) return false;
        // MZ (PE), ELF, DEX executables
        if (bytes[0] == 0x4d && bytes[1] == 0x5a) return true;
        if (length >= 4 && bytes[0] == 0x7f && bytes[1] == 0x45 && bytes[2] == 0x4c && bytes[3] == 0x46) return true;
        if (length >= 4 && bytes[0] == 0x64 && bytes[1] == 0x65 && bytes[2] == 0x78 && bytes[3] == 0x0a) return true;
        // Active web/script content (HTML, SVG, XML, PHP)
        int limit = Math.min(length, 64);
        StringBuilder sb = new StringBuilder(limit);
        for (int i = 0; i < limit; i++) {
            int v = bytes[i] & 0xFF;
            sb.append(v >= 0x20 && v <= 0x7e ? (char) v : ' ');
        }
        String prefix = sb.toString().trim().toLowerCase(Locale.ROOT);
        return (
            prefix.startsWith("<!doctype html") ||
            prefix.startsWith("<html") ||
            prefix.startsWith("<script") ||
            prefix.startsWith("<svg") ||
            prefix.startsWith("<?xml") ||
            prefix.startsWith("<?php")
        );
    }

    private static boolean isBlockedHost(String host) {
        if (host == null || host.trim().isEmpty()) return true;
        String lower = host.trim().toLowerCase(Locale.ROOT);
        if ("localhost".equals(lower) || lower.endsWith(".local")) return true;
        try {
            InetAddress[] addresses = InetAddress.getAllByName(lower);
            if (addresses == null || addresses.length == 0) return true;
            for (InetAddress addr : addresses) {
                if (
                    addr.isAnyLocalAddress() ||
                    addr.isLoopbackAddress() ||
                    addr.isLinkLocalAddress() ||
                    addr.isSiteLocalAddress()
                ) {
                    return true;
                }
                byte[] raw = addr.getAddress();
                if (raw.length == 4) {
                    int b0 = raw[0] & 0xFF;
                    int b1 = raw[1] & 0xFF;
                    // Block CGNAT 100.64.0.0/10
                    if (b0 == 100 && b1 >= 64 && b1 <= 127) {
                        return true;
                    }
                } else if (raw.length == 16) {
                    int b0 = raw[0] & 0xFF;
                    // Block IPv6 Unique Local Address (fc00::/7)
                    if ((b0 & 0xFE) == 0xFC) {
                        return true;
                    }
                }
            }
            return false;
        } catch (Exception err) {
            return true;
        }
    }

    private static String normalizeImageMime(String raw) {
        if (raw == null) return "";
        String clean = raw.split(";")[0].trim().toLowerCase(Locale.ROOT);
        if ("image/jpg".equals(clean)) return "image/jpeg";
        return clean;
    }

    private static String buildSafeImageFileName(String rawName, String mimeType) {
        String ext = "jpg";
        if ("image/png".equals(mimeType)) ext = "png";
        else if ("image/webp".equals(mimeType)) ext = "webp";
        else if ("image/gif".equals(mimeType)) ext = "gif";
        else if ("image/avif".equals(mimeType)) ext = "avif";
        else if ("image/heic".equals(mimeType)) ext = "heic";
        else if ("image/heif".equals(mimeType)) ext = "heif";

        String clean = rawName == null ? "" : rawName.trim()
            .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_")
            .replaceAll("\\.{2,}", "_")
            .replaceAll("_{2,}", "_");
        if (clean.isEmpty()) {
            return "meow-" + System.currentTimeMillis() + "." + ext;
        }
        int dot = clean.lastIndexOf('.');
        String base = dot > 0 ? clean.substring(0, dot) : clean;
        if (base.length() > 64) {
            base = base.substring(0, 64);
        }
        return base + "." + ext;
    }

    private static void closeQuietly(java.io.Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
            // Ignore close errors
        }
    }
}
