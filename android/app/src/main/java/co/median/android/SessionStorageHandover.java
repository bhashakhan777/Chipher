package co.median.android;

import android.webkit.WebView;

import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.net.URI;
import java.util.Collections;
import java.util.Iterator;
import java.util.Locale;

import co.median.core.util.GNLog;

final class SessionStorageHandover {
    static final String SESSION_STORAGE_CAPTURE_SCRIPT = "(function () {\n"
            + "  var items = {};\n"
            + "  for (var i = 0; i < sessionStorage.length; i++) {\n"
            + "    var key = sessionStorage.key(i);\n"
            + "    items[key] = sessionStorage.getItem(key);\n"
            + "  }\n"
            + "  return items;\n"
            + "})()";

    private SessionStorageHandover() {
    }

    static String sessionStorageRestoreScript(String sessionStorageJson) {
        return "(function (saved) {\n"
                + "  if (window !== window.top) return;\n"
                + "  if (!saved || !saved.items || location.origin !== saved.origin) return;\n"
                + "  Object.keys(saved.items).forEach(function (key) {\n"
                + "    try { sessionStorage.setItem(key, saved.items[key]); } catch (e) {}\n"
                + "  });\n"
                + "})(" + sessionStorageJson + ");";
    }

    // The caller removes the returned script after the first page load, so a reload keeps the page's own values.
    static ScriptHandler installSessionStorageRestore(WebView webview, String sessionStorageJson) {
        if (sessionStorageJson == null || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return null;
        try {
            String origin = new JSONObject(sessionStorageJson).getString("origin");
            return WebViewCompat.addDocumentStartJavaScript(webview, sessionStorageRestoreScript(sessionStorageJson), Collections.singleton(origin));
        } catch (Exception e) {
            GNLog.getInstance().logError("SessionStorageHandover", "sessionStorage restore not installed", e);
            return null;
        }
    }

    // The values are the page's, so the restore JSON is rebuilt here: plain strings only, and the origin of the page's URL.
    static String sessionStorageJson(String evaluatedItems, String pageUrl) {
        String origin = originOf(pageUrl);
        if (origin == null || evaluatedItems == null) return null;
        try {
            JSONTokener tokener = new JSONTokener(evaluatedItems);
            Object parsed = tokener.nextValue();
            if (!(parsed instanceof JSONObject) || tokener.more()) return null;
            JSONObject items = (JSONObject) parsed;
            JSONObject stringItems = new JSONObject();
            for (Iterator<String> keys = items.keys(); keys.hasNext(); ) {
                String key = keys.next();
                Object value = items.get(key);
                if (value instanceof String) stringItems.put(key, value);
            }
            return new JSONObject().put("origin", origin).put("items", stringItems).toString();
        } catch (JSONException e) {
            return null;
        }
    }

    static String originOf(String url) {
        if (url == null) return null;
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost();
            if (host == null || !(scheme.equals("http") || scheme.equals("https"))) return null;
            int defaultPort = scheme.equals("https") ? 443 : 80;
            boolean showsPort = uri.getPort() != -1 && uri.getPort() != defaultPort;
            return scheme + "://" + host.toLowerCase(Locale.ROOT) + (showsPort ? ":" + uri.getPort() : "");
        } catch (Exception e) {
            return null;
        }
    }
}
