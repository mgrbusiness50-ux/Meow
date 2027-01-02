package com.meow.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.Logger;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Compatibility-hardened WebChromeClient for Meow across Android 7.0 (API 24) to Android 16 (API 36).
 *
 * 1. Guards WebView AUDIO_CAPTURE against already-granted OS RECORD_AUDIO and requests CAMERA
 *    contextually only when a WebView feature explicitly requests VIDEO_CAPTURE.
 * 2. Routes visual media inputs through the official Android Photo Picker when available (API 33+ or
 *    Android 11-12 Play System backport), falling back cleanly to ACTION_OPEN_DOCUMENT / ACTION_GET_CONTENT
 *    on older Android devices without requesting broad storage permissions.
 * 3. Copies picked content:// URIs immediately into FileProvider-backed app cache while temporary
 *    URI grants are active so image compression and Supabase Storage uploads never lose read access.
 */
public class MeowWebChromeClient extends BridgeWebChromeClient {

    private static final String PICKER_CACHE_DIR = "meow_picker_cache";
    private static final long MAX_CACHE_FILE_AGE_MS = 2L * 60L * 60L * 1000L;
    private static final long MAX_CACHE_COPY_BYTES = 60L * 1024L * 1024L;
    private static final int IO_BUFFER_SIZE = 16 * 1024;

    private final Bridge meowBridge;
    private final ActivityResultLauncher<Intent> filePickerLauncher;
    private final ActivityResultLauncher<String> cameraPermissionLauncher;
    private final ActivityResultLauncher<String[]> locationPermissionLauncher;
    private final ActivityResultLauncher<PickVisualMediaRequest> singleVisualPickerLauncher;
    private final ActivityResultLauncher<PickVisualMediaRequest> multiVisualPickerLauncher;
    private final ExecutorService uriCopyExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private ValueCallback<Uri[]> pendingFilePathCallback;
    private PermissionRequest pendingCameraPermissionRequest;
    private GeolocationPermissions.Callback pendingGeolocationCallback;
    private String pendingGeolocationOrigin;

    public MeowWebChromeClient(Bridge bridge) {
        super(bridge);
        this.meowBridge = bridge;

        this.cameraPermissionLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            (Boolean granted) -> {
                PermissionRequest pending = pendingCameraPermissionRequest;
                pendingCameraPermissionRequest = null;
                if (pending == null) return;
                try {
                    if (granted && meowBridge != null && meowBridge.getContext() != null &&
                        ContextCompat.checkSelfPermission(meowBridge.getContext(), Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        pending.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                    } else {
                        pending.deny();
                    }
                } catch (Exception ignored) {
                    try { pending.deny(); } catch (Exception ignoredAgain) { }
                }
            }
        );

        this.locationPermissionLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            (java.util.Map<String, Boolean> results) -> {
                GeolocationPermissions.Callback callback = pendingGeolocationCallback;
                String origin = pendingGeolocationOrigin;
                pendingGeolocationCallback = null;
                pendingGeolocationOrigin = null;
                if (callback == null || origin == null) return;
                Context context = meowBridge != null ? meowBridge.getContext() : null;
                boolean allowed = context != null &&
                    (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                     ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                try {
                    callback.invoke(origin, allowed, false);
                } catch (Exception ignored) {
                    // Ignore a stale WebView geolocation callback.
                }
            }
        );

        this.filePickerLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            this::handleIntentPickerResult
        );

        this.singleVisualPickerLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.PickVisualMedia(),
            (Uri uri) -> {
                if (uri == null) {
                    deliverFilePickerResult(null);
                } else {
                    retainAndDeliverUris(new Uri[] { uri });
                }
            }
        );

        this.multiVisualPickerLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.PickMultipleVisualMedia(10),
            (List<Uri> uris) -> {
                if (uris == null || uris.isEmpty()) {
                    deliverFilePickerResult(null);
                } else {
                    retainAndDeliverUris(uris.toArray(new Uri[0]));
                }
            }
        );
    }

    public void destroy() {
        clearPendingCallback();
        if (pendingCameraPermissionRequest != null) {
            try { pendingCameraPermissionRequest.deny(); } catch (Exception ignored) { }
            pendingCameraPermissionRequest = null;
        }
        if (pendingGeolocationCallback != null && pendingGeolocationOrigin != null) {
            try { pendingGeolocationCallback.invoke(pendingGeolocationOrigin, false, false); } catch (Exception ignored) { }
            pendingGeolocationCallback = null;
            pendingGeolocationOrigin = null;
        }
        scheduleStalePickerCacheCleanup();
        uriCopyExecutor.shutdownNow();
    }

    private void clearPendingCallback() {
        if (pendingFilePathCallback != null) {
            try {
                pendingFilePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
                // Ignore stale WebView callback errors
            }
            pendingFilePathCallback = null;
            // A replaced/cancelled chooser must not leave its cached copies behind.
            scheduleStalePickerCacheCleanup();
        }
    }

    /**
     * Prunes expired picker-cache files on the copy executor. Called on the
     * cancel paths (deliver null, replaced callback, destroy) as well as when
     * a chooser opens, so cancelling repeatedly cannot grow the cache without
     * bound. Freshly delivered files are well under the age cutoff and are
     * never removed here.
     */
    private void scheduleStalePickerCacheCleanup() {
        Context context = meowBridge != null ? meowBridge.getContext() : null;
        if (context == null) return;
        try {
            uriCopyExecutor.execute(() -> cleanupStalePickerCache(context));
        } catch (Exception ignored) {
            // Executor already shut down (destroy path); cache cleanup is best-effort.
        }
    }

    private void deliverFilePickerResult(Uri[] uris) {
        ValueCallback<Uri[]> callback = pendingFilePathCallback;
        pendingFilePathCallback = null;
        if (uris == null || uris.length == 0) {
            // Cancelled (or empty) pick: prune expired cached copies now rather
            // than waiting for the next chooser to open.
            scheduleStalePickerCacheCleanup();
        }
        if (callback != null) {
            try {
                callback.onReceiveValue(uris);
            } catch (Exception ex) {
                Logger.warn("MeowFilePicker", "Failed delivering file chooser result: " + ex.getMessage());
            }
        }
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
        if (callback == null) return;
        Context context = meowBridge != null ? meowBridge.getContext() : null;
        if (context == null || origin == null || !origin.startsWith("https://")) {
            callback.invoke(origin, false, false);
            return;
        }

        boolean alreadyGranted =
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (alreadyGranted) {
            // Re-check Android's permission on each WebView request without showing another system dialog.
            callback.invoke(origin, true, false);
            return;
        }

        if (pendingGeolocationCallback != null && pendingGeolocationOrigin != null) {
            try { pendingGeolocationCallback.invoke(pendingGeolocationOrigin, false, false); } catch (Exception ignored) { }
        }
        pendingGeolocationCallback = callback;
        pendingGeolocationOrigin = origin;
        try {
            locationPermissionLauncher.launch(new String[] {
                Manifest.permission.ACCESS_COARSE_LOCATION,
                Manifest.permission.ACCESS_FINE_LOCATION
            });
        } catch (Exception ex) {
            pendingGeolocationCallback = null;
            pendingGeolocationOrigin = null;
            callback.invoke(origin, false, false);
            Logger.warn("MeowLocation", "Location permission request could not be launched: " + ex.getMessage());
        }
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        if (request == null) {
            return;
        }
        String[] resources = request.getResources();
        if (resources == null || resources.length == 0) {
            request.grant(new String[0]);
            return;
        }
        List<String> resourceList = Arrays.asList(resources);

        if (resourceList.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
            Context context = meowBridge != null ? meowBridge.getContext() : null;
            if (context == null) {
                request.deny();
                return;
            }
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                return;
            }
            if (pendingCameraPermissionRequest != null) {
                try { pendingCameraPermissionRequest.deny(); } catch (Exception ignored) { }
            }
            pendingCameraPermissionRequest = request;
            try {
                cameraPermissionLauncher.launch(Manifest.permission.CAMERA);
            } catch (Exception ex) {
                pendingCameraPermissionRequest = null;
                request.deny();
                Logger.warn("MeowCamera", "Camera permission request could not be launched: " + ex.getMessage());
            }
            return;
        }

        if (resourceList.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
            Context context = meowBridge != null ? meowBridge.getContext() : null;
            if (
                context != null &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED
            ) {
                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            } else {
                request.deny();
            }
            return;
        }

        super.onPermissionRequest(request);
    }

    @Override
    public boolean onShowFileChooser(
        WebView webView,
        final ValueCallback<Uri[]> filePathCallback,
        final FileChooserParams fileChooserParams
    ) {
        clearPendingCallback();
        pendingFilePathCallback = filePathCallback;

        Context context = meowBridge != null ? meowBridge.getContext() : null;
        if (context == null || fileChooserParams == null) {
            deliverFilePickerResult(null);
            return false;
        }

        String[] validMimeTypes = normalizeAcceptTypes(fileChooserParams.getAcceptTypes());
        boolean allowMultiple = fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;

        AcceptProfile profile = analyzeAcceptProfile(validMimeTypes);

        // Clean stale cached picker files periodically on background thread.
        uriCopyExecutor.execute(() -> cleanupStalePickerCache(context));

        // Never invoke CAMERA capture; use official Photo Picker for pure visual media or System Documents Picker.
        if (profile.isVisualMediaOnly && tryLaunchPhotoPicker(context, profile, allowMultiple)) {
            return true;
        }

        launchSystemDocumentPicker(validMimeTypes, allowMultiple, profile.primaryMimeType);
        return true;
    }

    private boolean tryLaunchPhotoPicker(Context context, AcceptProfile profile, boolean allowMultiple) {
        try {
            if (!ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(context)) {
                return false;
            }
            ActivityResultContracts.PickVisualMedia.VisualMediaType mediaType;
            if (profile.acceptsImages && profile.acceptsVideos) {
                mediaType = ActivityResultContracts.PickVisualMedia.ImageAndVideo.INSTANCE;
            } else if (profile.acceptsVideos) {
                mediaType = ActivityResultContracts.PickVisualMedia.VideoOnly.INSTANCE;
            } else {
                mediaType = ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE;
            }

            PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
                .setMediaType(mediaType)
                .build();

            if (allowMultiple) {
                multiVisualPickerLauncher.launch(request);
            } else {
                singleVisualPickerLauncher.launch(request);
            }
            return true;
        } catch (Exception ex) {
            Logger.warn("MeowFilePicker", "Photo Picker unavailable, falling back to system document picker: " + ex.getMessage());
            return false;
        }
    }

    private void launchSystemDocumentPicker(String[] validMimeTypes, boolean allowMultiple, String fallbackType) {
        Intent openDocIntent = buildPickerIntent(Intent.ACTION_OPEN_DOCUMENT, validMimeTypes, allowMultiple, fallbackType, true);
        try {
            filePickerLauncher.launch(openDocIntent);
            return;
        } catch (Exception ignored) {
            // Fall through to ACTION_GET_CONTENT for older/customized Android ROMs or SecurityException
        }

        Intent getContentIntent = buildPickerIntent(Intent.ACTION_GET_CONTENT, validMimeTypes, allowMultiple, fallbackType, false);
        try {
            filePickerLauncher.launch(getContentIntent);
        } catch (Exception ex) {
            Logger.warn("MeowFilePicker", "No compatible Android file picker found: " + ex.getMessage());
            deliverFilePickerResult(null);
        }
    }

    private Intent buildPickerIntent(
        String action,
        String[] validMimeTypes,
        boolean allowMultiple,
        String fallbackType,
        boolean persistable
    ) {
        Intent intent = new Intent(action);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (persistable) {
            intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        }
        if (allowMultiple) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }

        if (validMimeTypes.length == 1) {
            intent.setType(validMimeTypes[0]);
        } else if (validMimeTypes.length > 1) {
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, validMimeTypes);
        } else {
            intent.setType(fallbackType != null && !fallbackType.isEmpty() ? fallbackType : "*/*");
        }
        return intent;
    }

    private void handleIntentPickerResult(ActivityResult activityResult) {
        if (activityResult == null || activityResult.getResultCode() != Activity.RESULT_OK) {
            deliverFilePickerResult(null);
            return;
        }
        Intent resultIntent = activityResult.getData();
        if (resultIntent == null) {
            deliverFilePickerResult(null);
            return;
        }

        List<Uri> pickedUris = new ArrayList<>();
        ClipData clipData = resultIntent.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            for (int i = 0; i < clipData.getItemCount(); i++) {
                ClipData.Item item = clipData.getItemAt(i);
                if (item != null && item.getUri() != null) {
                    pickedUris.add(item.getUri());
                }
            }
        } else if (resultIntent.getData() != null) {
            pickedUris.add(resultIntent.getData());
        } else {
            Uri[] fallbackParsed = WebChromeClient.FileChooserParams.parseResult(
                activityResult.getResultCode(),
                resultIntent
            );
            if (fallbackParsed != null) {
                for (Uri u : fallbackParsed) {
                    if (u != null) pickedUris.add(u);
                }
            }
        }

        if (pickedUris.isEmpty()) {
            deliverFilePickerResult(null);
            return;
        }

        retainAndDeliverUris(pickedUris.toArray(new Uri[0]));
    }

    private void retainAndDeliverUris(final Uri[] sourceUris) {
        final Context context = meowBridge != null ? meowBridge.getContext() : null;
        if (context == null || sourceUris == null || sourceUris.length == 0) {
            deliverFilePickerResult(sourceUris);
            return;
        }

        final ContentResolver resolver = context.getContentResolver();
        for (Uri uri : sourceUris) {
            if (uri == null) continue;
            try {
                resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) {
                // Photo Picker and ACTION_GET_CONTENT URIs do not support persistable permissions; local cache copy handles retention.
            }
        }

        uriCopyExecutor.execute(() -> {
            List<Uri> retained = new ArrayList<>();
            for (Uri sourceUri : sourceUris) {
                if (sourceUri == null) continue;
                Uri cached = copyUriToAppCache(context, resolver, sourceUri);
                retained.add(cached != null ? cached : sourceUri);
            }
            Uri[] out = retained.isEmpty() ? null : retained.toArray(new Uri[0]);
            mainHandler.post(() -> deliverFilePickerResult(out));
        });
    }

    private Uri copyUriToAppCache(Context context, ContentResolver resolver, Uri sourceUri) {
        String displayName = queryDisplayName(resolver, sourceUri);
        String mimeType = null;
        try {
            mimeType = resolver.getType(sourceUri);
        } catch (Exception ignored) {
            // Some legacy OEM providers throw on getType
        }

        String safeFileName = buildSafeCacheFileName(displayName, mimeType);
        File baseCacheDir = new File(context.getCacheDir(), PICKER_CACHE_DIR);
        File itemDir = new File(baseCacheDir, UUID.randomUUID().toString());
        if (!itemDir.exists() && !itemDir.mkdirs()) {
            return null;
        }

        File outFile = new File(itemDir, safeFileName);
        long totalBytes = 0L;
        try (
            InputStream in = resolver.openInputStream(sourceUri);
            OutputStream out = new FileOutputStream(outFile)
        ) {
            if (in == null) {
                deleteRecursively(itemDir);
                return null;
            }
            byte[] buffer = new byte[IO_BUFFER_SIZE];
            int read;
            while ((read = in.read(buffer)) != -1) {
                totalBytes += read;
                if (totalBytes > MAX_CACHE_COPY_BYTES) {
                    // Exceeds Meow max upload thresholds; return original URI so web validation reports size cleanly.
                    deleteRecursively(itemDir);
                    return sourceUri;
                }
                out.write(buffer, 0, read);
            }
            out.flush();
            return FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                outFile
            );
        } catch (Exception ex) {
            Logger.warn("MeowFilePicker", "Cache retention copy failed, falling back to source URI: " + ex.getMessage());
            deleteRecursively(itemDir);
            return sourceUri;
        }
    }

    private String queryDisplayName(ContentResolver resolver, Uri uri) {
        if ("file".equalsIgnoreCase(uri.getScheme())) {
            String path = uri.getLastPathSegment();
            if (path != null && !path.trim().isEmpty()) {
                return path;
            }
        }
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.trim();
                    }
                }
            }
        } catch (Exception ignored) {
            // Fallback to URI segment below
        }
        String lastSegment = uri.getLastPathSegment();
        return lastSegment != null ? lastSegment : "";
    }

    private String buildSafeCacheFileName(String rawName, String mimeType) {
        String clean = (rawName == null ? "" : rawName.trim())
            .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_")
            .replace("..", "_");
        if (clean.isEmpty()) {
            clean = "attachment";
        }
        if (clean.length() > 80) {
            int dot = clean.lastIndexOf('.');
            String ext = dot > 0 && dot < clean.length() - 1 ? clean.substring(dot) : "";
            clean = clean.substring(0, Math.min(64, clean.length())) + ext;
        }

        boolean hasExtension = clean.contains(".") && !clean.endsWith(".");
        if (!hasExtension && mimeType != null && !mimeType.trim().isEmpty()) {
            String ext = extensionFromMime(mimeType);
            if (ext != null && !ext.isEmpty()) {
                clean = clean + "." + ext;
            }
        }
        return clean;
    }

    private void cleanupStalePickerCache(Context context) {
        File cacheDir = new File(context.getCacheDir(), PICKER_CACHE_DIR);
        if (!cacheDir.exists() || !cacheDir.isDirectory()) {
            return;
        }
        long cutoff = System.currentTimeMillis() - MAX_CACHE_FILE_AGE_MS;
        File[] children = cacheDir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.lastModified() < cutoff) {
                deleteRecursively(child);
            }
        }
    }

    private void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] nested = target.listFiles();
            if (nested != null) {
                for (File child : nested) {
                    deleteRecursively(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    private static String[] normalizeAcceptTypes(String[] rawAcceptTypes) {
        if (rawAcceptTypes == null || rawAcceptTypes.length == 0) {
            return new String[0];
        }
        Set<String> normalized = new LinkedHashSet<>();
        MimeTypeMap mtm = MimeTypeMap.getSingleton();

        for (String entry : rawAcceptTypes) {
            if (entry == null) continue;
            String[] parts = entry.split(",");
            for (String rawPart : parts) {
                String token = rawPart.trim().toLowerCase(Locale.ROOT);
                if (token.isEmpty()) continue;
                if (token.startsWith(".")) {
                    String mapped = mapExtensionToMime(token.substring(1), mtm);
                    if (mapped != null) {
                        normalized.add(mapped);
                    }
                } else if (token.contains("/")) {
                    normalized.add(token);
                }
            }
        }
        return normalized.toArray(new String[0]);
    }

    private static String mapExtensionToMime(String ext, MimeTypeMap mtm) {
        switch (ext) {
            case "jpg":
            case "jpeg":
                return "image/jpeg";
            case "png":
                return "image/png";
            case "webp":
                return "image/webp";
            case "gif":
                return "image/gif";
            case "heic":
                return "image/heic";
            case "heif":
                return "image/heif";
            case "avif":
                return "image/avif";
            case "mp4":
                return "video/mp4";
            case "m4v":
                return "video/x-m4v";
            case "webm":
                return "video/webm";
            case "mov":
                return "video/quicktime";
            case "3gp":
                return "video/3gpp";
            case "m4a":
                return "audio/mp4";
            case "mp3":
                return "audio/mpeg";
            case "wav":
                return "audio/wav";
            case "ogg":
                return "audio/ogg";
            case "aac":
                return "audio/aac";
            case "amr":
                return "audio/amr";
            case "pdf":
                return "application/pdf";
            case "doc":
                return "application/msword";
            case "docx":
                return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "xls":
                return "application/vnd.ms-excel";
            case "xlsx":
                return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            case "ppt":
                return "application/vnd.ms-powerpoint";
            case "pptx":
                return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            case "txt":
                return "text/plain";
            case "csv":
                return "text/csv";
            case "zip":
                return "application/zip";
            default:
                return mtm != null ? mtm.getMimeTypeFromExtension(ext) : null;
        }
    }

    private static String extensionFromMime(String mimeType) {
        String clean = mimeType.split(";")[0].trim().toLowerCase(Locale.ROOT);
        switch (clean) {
            case "image/jpeg":
            case "image/jpg":
                return "jpg";
            case "image/png":
                return "png";
            case "image/webp":
                return "webp";
            case "image/gif":
                return "gif";
            case "image/heic":
                return "heic";
            case "image/heif":
                return "heif";
            case "image/avif":
                return "avif";
            case "video/mp4":
                return "mp4";
            case "video/x-m4v":
                return "m4v";
            case "video/webm":
                return "webm";
            case "video/quicktime":
                return "mov";
            case "video/3gpp":
            case "audio/3gpp":
                return "3gp";
            case "audio/mp4":
            case "audio/x-m4a":
                return "m4a";
            case "audio/mpeg":
            case "audio/mp3":
                return "mp3";
            case "audio/wav":
            case "audio/x-wav":
                return "wav";
            case "audio/ogg":
                return "ogg";
            case "audio/aac":
                return "aac";
            case "audio/amr":
                return "amr";
            case "application/pdf":
                return "pdf";
            case "application/msword":
                return "doc";
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
                return "docx";
            case "application/vnd.ms-excel":
                return "xls";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                return "xlsx";
            case "application/vnd.ms-powerpoint":
                return "ppt";
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
                return "pptx";
            case "text/plain":
                return "txt";
            case "text/csv":
                return "csv";
            case "application/zip":
            case "application/x-zip-compressed":
                return "zip";
            default:
                return MimeTypeMap.getSingleton().getExtensionFromMimeType(clean);
        }
    }

    private static AcceptProfile analyzeAcceptProfile(String[] mimeTypes) {
        if (mimeTypes == null || mimeTypes.length == 0) {
            return new AcceptProfile(false, false, false, "*/*");
        }
        boolean hasImage = false;
        boolean hasVideo = false;
        boolean hasDocOrAny = false;

        for (String mime : mimeTypes) {
            if (mime.equals("*/*")) {
                hasDocOrAny = true;
            } else if (mime.startsWith("image/")) {
                hasImage = true;
            } else if (mime.startsWith("video/")) {
                hasVideo = true;
            } else {
                hasDocOrAny = true;
            }
        }
        boolean visualOnly = (hasImage || hasVideo) && !hasDocOrAny;
        String primary = mimeTypes.length == 1 ? mimeTypes[0] : (visualOnly && !hasVideo ? "image/*" : "*/*");
        return new AcceptProfile(hasImage, hasVideo, visualOnly, primary);
    }

    private static final class AcceptProfile {
        final boolean acceptsImages;
        final boolean acceptsVideos;
        final boolean isVisualMediaOnly;
        final String primaryMimeType;

        AcceptProfile(
            boolean acceptsImages,
            boolean acceptsVideos,
            boolean isVisualMediaOnly,
            String primaryMimeType
        ) {
            this.acceptsImages = acceptsImages;
            this.acceptsVideos = acceptsVideos;
            this.isVisualMediaOnly = isVisualMediaOnly;
            this.primaryMimeType = primaryMimeType;
        }
    }
}
