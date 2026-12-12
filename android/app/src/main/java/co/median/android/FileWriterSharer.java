package co.median.android;

import android.Manifest;
import android.content.ContentValues;
import android.content.ContentResolver;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import co.median.core.util.GNLog;
import co.median.core.util.LeanUtils;

public class FileWriterSharer {
    private static final String TAG = FileWriterSharer.class.getSimpleName();
    private static final long MAX_SIZE = 1024 * 1024 * 1024; // 1 gigabyte
    private static final String BASE64TAG = ";base64,";
    private final FileDownloader.DownloadLocation defaultDownloadLocation;
    private String callback;

    private static class FileInfo{
        public String id;
        public String name;
        public long size;
        public String mimetype;
        public String extension;
        public File savedFile;
        public Uri savedUri;
        public OutputStream fileOutputStream;
        public long bytesWritten;
        public String callback;
        public boolean open;
        public boolean saveToChiperFolder;
    }

    private class JavascriptBridge {
        @JavascriptInterface
        public void postMessage(String jsonMessage) {
            Log.d(TAG, "got message " + jsonMessage);
            JSONObject json = null;
            try {
                json = new JSONObject(jsonMessage);
                String event = LeanUtils.optString(json, "event");
                if ("fileStart".equals(event)) {
                    onFileStart(json);
                } else if ("fileChunk".equals(event)) {
                    onFileChunk(json);
                } else if ("fileEnd".equals(event)) {
                    onFileEnd(json);
                } else {
                    GNLog.getInstance().logError(TAG, "Invalid event " + event);
                }
            } catch (JSONException e) {
                GNLog.getInstance().logError(TAG, "Error parsing message as json", e);
                failEncryptedSave(json, e);
            } catch (Exception e) {
                GNLog.getInstance().logError(TAG, "File bridge operation failed", e);
                failEncryptedSave(json, e);
            }
        }

        private void failEncryptedSave(JSONObject message, Exception error) {
            if (message == null) return;
            String identifier = LeanUtils.optString(message, "id");
            FileInfo info = idToFileInfo.get(identifier);
            if (info == null || !info.saveToChiperFolder) return;
            discardPartialFile(info);
            idToFileInfo.remove(identifier);
            FileDownloader.runErrorCallback(context, info.callback,
                    "Android could not save the encrypted PNG: " + error.getMessage());
        }
    }

    private final JavascriptBridge javascriptBridge;
    private final MainActivity context;
    private final Map<String, FileInfo> idToFileInfo;

    public FileWriterSharer(MainActivity context) {
        this.javascriptBridge = new JavascriptBridge();
        this.context = context;
        this.idToFileInfo = new HashMap<>();

        if (MedianConfig.get().getConfigRoot().getPermissions().getAndroidDownloadToPublicStorage()) {
            this.defaultDownloadLocation = FileDownloader.DownloadLocation.PUBLIC_DOWNLOADS;
        } else {
            this.defaultDownloadLocation = FileDownloader.DownloadLocation.PRIVATE_INTERNAL;
        }
    }

    public JavascriptBridge getJavascriptBridge() {
        return javascriptBridge;
    }

    public void downloadBlobUrl(String url, String filename, boolean open, String callback) {
        downloadBlobUrl(url, filename, open, callback, false);
    }

    public void saveEncryptedImage(String url, String filename, String callback) {
        if (url == null || !url.startsWith("blob:") || filename == null ||
                !filename.matches("CHiPER_\\d{8}_\\d{6}\\.png")) {
            FileDownloader.runErrorCallback(context, callback, "Invalid encrypted PNG request.");
            return;
        }
        downloadBlobUrl(url, filename, false, callback, true);
    }

    private void downloadBlobUrl(String url, String filename, boolean open, String callback, boolean saveToChiperFolder) {
        if (url == null || !url.startsWith("blob:")) {
            FileDownloader.runErrorCallback(context, callback, "Encrypted image data is unavailable.");
            return;
        }

        this.callback = callback;

        FileInfo fileInfo = new FileInfo();
        fileInfo.id = UUID.randomUUID().toString();
        fileInfo.name = filename;
        fileInfo.callback = callback;
        fileInfo.open = open;
        fileInfo.saveToChiperFolder = saveToChiperFolder;

        this.idToFileInfo.put(fileInfo.id, fileInfo);

        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            BufferedInputStream is = new BufferedInputStream(context.getAssets().open("BlobDownloader.js"));
            IOUtils.copy(is, baos);
            String js = baos.toString();
            context.runJavascript(js);
            js = String.format("medianDownloadBlobUrl(%s, '%s', '%s')", LeanUtils.jsWrapString(url), fileInfo.id, fileInfo.name);
            context.runJavascript(js);
        } catch (IOException e) {
            GNLog.getInstance().logError(TAG, e.getMessage(), e);
            FileDownloader.runErrorCallback(context, callback, "IO Error - " + e.getMessage());
        }
    }

    private void onFileStart(JSONObject message) throws IOException {
        String identifier = LeanUtils.optString(message, "id");
        if (TextUtils.isEmpty(identifier)) {
            GNLog.getInstance().logError(TAG, "Invalid file id");
            FileDownloader.runErrorCallback(context, callback, "Unable to retrieve download info on file start.");
            return;
        }

        FileInfo fileInfo = this.idToFileInfo.get(identifier);

        if (fileInfo == null) {
            FileDownloader.runErrorCallback(context, callback, "Unable to retrieve download info on file start.");
            return;
        }


        if (!TextUtils.isEmpty(fileInfo.name)) {
            fileInfo.extension = FileDownloader.getFilenameExtension(fileInfo.name);
            if (!TextUtils.isEmpty(fileInfo.extension)) {
                if (Objects.equals(fileInfo.extension, fileInfo.name)) {
                    fileInfo.name = "download";
                } else {
                    fileInfo.name = fileInfo.name.substring(0, fileInfo.name.length() - (fileInfo.extension.length() + 1));
                }
                fileInfo.mimetype = MimeTypeMap.getSingleton().getMimeTypeFromExtension(fileInfo.extension);
            }
        } else {
            fileInfo.name = LeanUtils.optString(message, "name");
            if (TextUtils.isEmpty(fileInfo.name)) {
                fileInfo.name = "download";
            }
        }

        long fileSize = message.optLong("size", -1);
        if (fileSize <= 0 || fileSize > MAX_SIZE) {
            GNLog.getInstance().logError(TAG, "Invalid file size");
            FileDownloader.runErrorCallback(context, fileInfo.callback, "Invalid file size.");
            return;
        }

        fileInfo.size = fileSize;

        if (TextUtils.isEmpty(fileInfo.mimetype)) {
            fileInfo.mimetype = LeanUtils.optString(message, "type");
            if (TextUtils.isEmpty(fileInfo.mimetype)) {
                GNLog.getInstance().logError(TAG, "Invalid file type");
                FileDownloader.runErrorCallback(context, fileInfo.callback, "Invalid file type.");
                return;
            }
        }

        if (TextUtils.isEmpty(fileInfo.extension)) {
            MimeTypeMap mimeTypeMap = MimeTypeMap.getSingleton();
            fileInfo.extension = mimeTypeMap.getExtensionFromMimeType(fileInfo.mimetype);
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
                (fileInfo.saveToChiperFolder || defaultDownloadLocation == FileDownloader.DownloadLocation.PUBLIC_DOWNLOADS)) {
            // request permissions
            context.getPermission(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, (permissions, grantResults) -> {
                boolean granted = grantResults[0] == PackageManager.PERMISSION_GRANTED;
                if (fileInfo.saveToChiperFolder && !granted) {
                    FileDownloader.runErrorCallback(context, fileInfo.callback, "Storage permission was denied.");
                    idToFileInfo.remove(fileInfo.id);
                } else {
                    try {
                        onFileStartAfterPermission(fileInfo, granted);
                    } catch (IOException e) {
                        discardPartialFile(fileInfo);
                        idToFileInfo.remove(fileInfo.id);
                        FileDownloader.runErrorCallback(context, fileInfo.callback, "Could not save to the Chiper folder: " + e.getMessage());
                    }
                }
                final String js = "medianGotStoragePermissions()";
                context.runOnUiThread(() -> context.runJavascript(js));
            });
        } else {
            try {
                onFileStartAfterPermission(fileInfo, true);
            } catch (IOException e) {
                discardPartialFile(fileInfo);
                idToFileInfo.remove(fileInfo.id);
                FileDownloader.runErrorCallback(context, fileInfo.callback, "Could not save to the Chiper folder: " + e.getMessage());
                return;
            }
            final String js = "medianGotStoragePermissions()";
            context.runOnUiThread(() -> context.runJavascript(js));
        }
    }

    private void onFileStartAfterPermission(FileInfo info, boolean granted) throws IOException {
        if (info.saveToChiperFolder) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, info.name + "." + info.extension);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Chiper/");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IOException("Could not create the Chiper image file.");
                info.savedUri = uri;
                info.fileOutputStream = resolver.openOutputStream(uri);
                if (info.fileOutputStream == null) throw new IOException("Could not open the Chiper image file.");
            } else {
                File directory = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Chiper");
                if (!directory.exists() && !directory.mkdirs()) throw new IOException("Could not create the Chiper folder.");
                info.savedFile = FileDownloader.createOutputFile(directory, info.name, info.extension);
                info.fileOutputStream = new BufferedOutputStream(new FileOutputStream(info.savedFile));
            }
        } else if (granted && defaultDownloadLocation == FileDownloader.DownloadLocation.PUBLIC_DOWNLOADS) {
            if (Build.VERSION.SDK_INT > Build.VERSION_CODES.P) {
                ContentResolver contentResolver = context.getApplicationContext().getContentResolver();
                Uri uri = FileDownloader.createExternalFileUri(contentResolver, info.name, info.mimetype, Environment.DIRECTORY_DOWNLOADS);
                if (uri != null) {
                    info.fileOutputStream = contentResolver.openOutputStream(uri);
                    info.savedUri = uri;
                }
            } else {
                info.savedFile = FileDownloader.createOutputFile(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), info.name, info.extension);
                info.fileOutputStream = new BufferedOutputStream(new FileOutputStream(info.savedFile));
            }
        } else {
            info.savedFile = FileDownloader.createOutputFile(context.getFilesDir(), info.name, info.extension);
            info.fileOutputStream = new BufferedOutputStream(new FileOutputStream(info.savedFile));
        }
        info.bytesWritten = 0;
        this.idToFileInfo.put(info.id, info);
    }

    private void onFileChunk(JSONObject message) throws IOException {
        String identifier = LeanUtils.optString(message, "id");
        if (TextUtils.isEmpty(identifier)) {
            return;
        }

        FileInfo fileInfo = this.idToFileInfo.get(identifier);
        if (fileInfo == null) {
            return;
        }

        String data = LeanUtils.optString(message, "data");
        if (data == null) {
            return;
        }

        int idx = data.indexOf(BASE64TAG);
        if (idx == -1) {
            return;
        }

        idx += BASE64TAG.length();
        byte[] chunk = Base64.decode(data.substring(idx), Base64.DEFAULT);

        if (fileInfo.bytesWritten + chunk.length > fileInfo.size) {
            discardPartialFile(fileInfo);
            this.idToFileInfo.remove(identifier);
            GNLog.getInstance().logError(TAG, "Received too many bytes. Expected " + fileInfo.size);
            FileDownloader.runErrorCallback(context, fileInfo.callback, "Received too many bytes. Expected " + fileInfo.size);
            return;
        }

        fileInfo.fileOutputStream.write(chunk);
        fileInfo.bytesWritten += chunk.length;
    }

    private void onFileEnd(JSONObject message) throws IOException {
        String identifier = LeanUtils.optString(message, "id");
        if (TextUtils.isEmpty(identifier)) {
            GNLog.getInstance().logError(TAG, "Invalid identifier " + identifier + " for fileEnd");
            FileDownloader.runErrorCallback(context, callback, "Unable to retrieve download info on file end.");
            return;
        }

        final FileInfo fileInfo = this.idToFileInfo.get(identifier);
        if (fileInfo == null) {
            GNLog.getInstance().logError(TAG, "Invalid identifier " + identifier + " for fileEnd");
            FileDownloader.runErrorCallback(context, callback, "Unable to retrieve download info on file end.");
            return;
        }

        if (fileInfo.fileOutputStream != null) {
            fileInfo.fileOutputStream.close();
            fileInfo.fileOutputStream = null;
        }

        String error = message.optString("error");
        if (!TextUtils.isEmpty(error)) {
            discardPartialFile(fileInfo);
            this.idToFileInfo.remove(identifier);
            FileDownloader.runErrorCallback(context, fileInfo.callback, error);
            return;
        }

        if (fileInfo.saveToChiperFolder && fileInfo.bytesWritten != fileInfo.size) {
            discardPartialFile(fileInfo);
            this.idToFileInfo.remove(identifier);
            FileDownloader.runErrorCallback(context, fileInfo.callback, "The encrypted PNG transfer was incomplete.");
            return;
        }

        if (fileInfo.saveToChiperFolder && fileInfo.savedUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            int updated = context.getContentResolver().update(fileInfo.savedUri, values, null, null);
            if (updated == 0) {
                discardPartialFile(fileInfo);
                this.idToFileInfo.remove(identifier);
                FileDownloader.runErrorCallback(context, fileInfo.callback, "Android could not publish the PNG in the Chiper folder.");
                return;
            }
        }

        if (fileInfo.open) {
            context.runOnUiThread(() -> {
                if (fileInfo.savedUri == null && fileInfo.savedFile != null) {
                    fileInfo.savedUri = FileProvider.getUriForFile(context, context.getApplicationContext().getPackageName() + ".fileprovider", fileInfo.savedFile);
                }
                if (fileInfo.savedUri == null) return;

                FileDownloader.viewFile(context, fileInfo.savedUri, fileInfo.mimetype, (defaultDownloadLocation == FileDownloader.DownloadLocation.PRIVATE_INTERNAL));
            });
        } else if (!fileInfo.saveToChiperFolder) {
            String downloadCompleteMessage = fileInfo.name != null && !fileInfo.name.isEmpty()
                    ? String.format(context.getString(R.string.file_download_finished_with_name), fileInfo.name + '.' + fileInfo.extension)
                    : context.getString(R.string.file_download_finished);
            Toast.makeText(context, downloadCompleteMessage, Toast.LENGTH_SHORT).show();
        }

        FileDownloader.runSuccessCallback(context, fileInfo.callback);
        this.idToFileInfo.remove(identifier);
    }

    private void discardPartialFile(FileInfo fileInfo) {
        try {
            if (fileInfo.fileOutputStream != null) {
                fileInfo.fileOutputStream.close();
                fileInfo.fileOutputStream = null;
            }
        } catch (IOException ignored) {
        }
        try {
            if (fileInfo.savedUri != null) {
                context.getContentResolver().delete(fileInfo.savedUri, null, null);
            } else if (fileInfo.savedFile != null) {
                fileInfo.savedFile.delete();
            }
        } catch (Exception ignored) {
        }
    }
}
