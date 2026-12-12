package co.median.android;

import android.content.Context;
import android.os.Bundle;
import android.os.Parcel;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import co.median.core.util.GNLog;

// One file per window: its webview state, the states of webviews it swapped out, and its sessionStorage.
final class WindowStateStore {
    private static final String TAG = WindowStateStore.class.getName();
    private static final String DIRECTORY = "windows";
    private static final String KEY_WEBVIEW_STATE = "webviewState";
    private static final String KEY_PREVIOUS_STATES = "previousStates";
    private static final String KEY_SESSION_STORAGE = "sessionStorage";
    private static final String SESSION_STORAGE_SUFFIX = ".sessionStorage";

    static final class Record {
        final Bundle webviewState;
        final List<Bundle> previousStates;
        final String sessionStorageJson;

        Record(Bundle webviewState, List<Bundle> previousStates, String sessionStorageJson) {
            this.webviewState = webviewState;
            this.previousStates = previousStates;
            this.sessionStorageJson = sessionStorageJson;
        }
    }

    private WindowStateStore() {
    }

    static File directory(Context context) {
        return new File(context.getNoBackupFilesDir(), DIRECTORY);
    }

    private static File file(Context context, String windowId) {
        return new File(directory(context), windowId + ".state");
    }

    static void write(Context context, String windowId, Bundle webviewState, List<Bundle> previousStates, String sessionStorageJson) {
        Bundle saved = new Bundle();
        saved.putBundle(KEY_WEBVIEW_STATE, webviewState);
        saved.putParcelableArrayList(KEY_PREVIOUS_STATES, new ArrayList<>(previousStates));
        saved.putString(KEY_SESSION_STORAGE, sessionStorageJson);
        Parcel parcel = Parcel.obtain();
        try {
            saved.writeToParcel(parcel, 0);
            directory(context).mkdirs();
            Files.write(file(context, windowId).toPath(), parcel.marshall());
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Could not save window state", e);
        } finally {
            parcel.recycle();
        }
    }

    static Record read(Context context, String windowId) {
        File stateFile = file(context, windowId);
        if (!stateFile.exists()) return null;
        Parcel parcel = Parcel.obtain();
        try {
            byte[] bytes = Files.readAllBytes(stateFile.toPath());
            parcel.unmarshall(bytes, 0, bytes.length);
            parcel.setDataPosition(0);
            Bundle saved = parcel.readBundle(WindowStateStore.class.getClassLoader());
            if (saved == null) return null;
            ArrayList<Bundle> previousStates = saved.getParcelableArrayList(KEY_PREVIOUS_STATES);
            return new Record(saved.getBundle(KEY_WEBVIEW_STATE),
                    previousStates != null ? previousStates : new ArrayList<>(),
                    saved.getString(KEY_SESSION_STORAGE));
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Could not read window state", e);
            return null;
        } finally {
            parcel.recycle();
        }
    }

    // An intent extra is limited by the binder, so the opener's sessionStorage reaches the new window through a file.
    static String stashSessionStorage(File directory, String sessionStorageJson) {
        if (sessionStorageJson == null) return null;
        String token = UUID.randomUUID().toString();
        try {
            directory.mkdirs();
            Files.write(new File(directory, token + SESSION_STORAGE_SUFFIX).toPath(), sessionStorageJson.getBytes(StandardCharsets.UTF_8));
            return token;
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Could not hand over sessionStorage", e);
            return null;
        }
    }

    static String takeSessionStorage(File directory, String token) {
        if (token == null) return null;
        File handoff = new File(directory, token + SESSION_STORAGE_SUFFIX);
        if (!handoff.exists()) return null;
        try {
            return new String(Files.readAllBytes(handoff.toPath()), StandardCharsets.UTF_8);
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Could not read handed over sessionStorage", e);
            return null;
        } finally {
            handoff.delete();
        }
    }

    static void delete(Context context, String windowId) {
        file(context, windowId).delete();
    }

    static void deleteAll(Context context) {
        File[] files = directory(context).listFiles();
        if (files == null) return;
        for (File stateFile : files) {
            stateFile.delete();
        }
    }
}
