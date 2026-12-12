package co.median.android;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class GoNativeWindowManager {
    private final LinkedHashMap<String, ActivityWindow> windows;
    private String currentActiveWindowId = null;

    public GoNativeWindowManager() {
        windows = new LinkedHashMap<>();
    }

    public void addNewWindow(MainActivity activity, String activityId, boolean isRoot) {
        this.windows.put(activityId, new ActivityWindow(activity, activityId, isRoot));
    }

    // Windows that are not finishing, in stack order (root first).
    public List<MainActivity> openWindowsOldestFirst() {
        List<MainActivity> openWindows = new ArrayList<>();
        for (ActivityWindow window : windows.values()) {
            MainActivity activity = window.activity.get();
            if (activity != null && !activity.isFinishing()) openWindows.add(activity);
        }
        return openWindows;
    }

    public void removeWindow(String activityId) {
        this.windows.remove(activityId);
    }

    // Closes the oldest windows above the root until at most windowCap remain.
    public void closeOldestWindowsBeyond(int windowCap) {
        while (windows.size() > windowCap) {
            String excessWindowId = getExcessWindow();
            if (excessWindowId == null) return;
            MainActivity activity = windows.get(excessWindowId).activity.get();
            windows.remove(excessWindowId);
            if (activity != null) {
                WindowStateStore.delete(activity, excessWindowId);
                activity.finish();
            }
        }
    }

    // The root window loads url; every other window closes.
    public void returnToRoot(String url) {
        for (MainActivity activity : openWindowsOldestFirst()) {
            if (isRoot(activity.getActivityId())) {
                activity.showRestoredWebview();
                activity.loadUrl(url);
            } else {
                activity.finish();
            }
        }
    }

    public boolean isRoot(String activityId) {
        ActivityWindow window = windows.get(activityId);
        if (window != null) {
            return window.isRoot;
        }
        return false;
    }

    public void setCurrentActiveWindowId(String activityId) {
        this.currentActiveWindowId = activityId;
    }

    public String getCurrentActiveWindowId() {
        return this.currentActiveWindowId;
    }

    public int getWindowCount() {
        return windows.size();
    }

    // Returns ID of the next window after root as Excess window
    public String getExcessWindow() {
        for (Map.Entry<String, ActivityWindow> entry : windows.entrySet()) {
            ActivityWindow window = entry.getValue();
            if (window.isRoot) continue;
            return window.id;
        }
        return null;
    }

    public static class ActivityWindow {
        private final WeakReference<MainActivity> activity;
        private final String id;
        private final boolean isRoot;

        ActivityWindow(MainActivity activity, String id, boolean isRoot) {
            this.activity = new WeakReference<>(activity);
            this.id = id;
            this.isRoot = isRoot;
        }

        @Override
        public String toString() {
            return "id=" + id + "\n" +
                    "isRoot=" + isRoot;
        }
    }
}
