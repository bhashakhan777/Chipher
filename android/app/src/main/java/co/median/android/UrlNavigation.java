package co.median.android;

import static android.app.Activity.RESULT_OK;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.location.LocationManager;
import android.net.Uri;
import android.net.http.SslError;
import android.os.AsyncTask;
import android.os.Build;
import android.os.Handler;
import android.os.Message;
import android.provider.Settings;
import android.security.KeyChain;
import android.security.KeyChainAliasCallback;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Log;
import android.util.Pair;
import android.webkit.ClientCertRequest;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URISyntaxException;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

import co.median.core.util.GNLog;
import co.median.core.webview.GoNativeWebviewInterface;
import co.median.core.util.LeanUtils;
import co.median.core.config.CameraConfig;

enum WebviewLoadState {
    STATE_UNKNOWN,
    STATE_START_LOAD, // we have decided to load the url in this webview in shouldOverrideUrlLoading
    STATE_PAGE_STARTED, // onPageStarted has been called
    STATE_DONE // onPageFinished has been called
}

public class UrlNavigation {
    private static final String TAG = UrlNavigation.class.getName();

    private static final String ASSET_URL = "file:///android_asset/";
    public static final String OFFLINE_PAGE_URL = "file:///android_asset/offline.html";
    public static final String OFFLINE_PAGE_URL_RAW = "file:///offline.html";

    public static final int DEFAULT_HTML_SIZE = 10 * 1024; // 10 kilobytes

    private MainActivity mainActivity;
    private String currentWebviewUrl;
    private String jsBridgeScript;
    private HtmlIntercept htmlIntercept;
    private Handler startLoadTimeout = new Handler();

    private WebviewLoadState state = WebviewLoadState.STATE_UNKNOWN;
    private boolean finishOnExternalUrl = false;
    private double connectionOfflineTime;

    private String interceptedRedirectUrl = "";
    private boolean isCustomCSSInjected = false;
    private final String customCSS;
    private final String customJS;
    private boolean isFirstLaunch = false;
    private ValueCallback<Uri[]> uploadCallback;

    UrlNavigation(MainActivity activity) {
        this.mainActivity = activity;
        this.htmlIntercept = new HtmlIntercept(activity);

        if (this.mainActivity.getUrlLoader() != null)
            this.mainActivity.getUrlLoader().setUrlNavigation(this);

        if (mainActivity.getIntent().getBooleanExtra(MainActivity.EXTRA_WEBVIEW_WINDOW_OPEN, false)) {
            finishOnExternalUrl = true;
        }

        Double offlineTime = MedianConfig.get().getConfigRoot().getNavigation().getAndroidConnectionOfflineTime();
        connectionOfflineTime = offlineTime != null ? offlineTime : 0;

        this.customCSS = ((GoNativeApplication) mainActivity.getApplication()).getCustomCss();
        this.customJS = ((GoNativeApplication) mainActivity.getApplication()).getCustomJs();

        this.isFirstLaunch = ((GoNativeApplication) mainActivity.getApplication()).isFirstLaunch();
    }

    void onFileUploadResult(FileUploadResult result) {
        if (result.getSuccess()) {

            if (result.getShouldResizeCameraImage()) {
                Uri cameraImageUri = Objects.requireNonNull(result.getResult())[0];
                MediaFileHelper.resizeJpgUriTo480p(mainActivity, cameraImageUri, new FileCallback() {
                    @Override
                    public void onSuccess(@NonNull Uri uri) {
                        if (uploadCallback != null) {
                            uploadCallback.onReceiveValue(new Uri[]{uri});
                            uploadCallback = null;
                        }
                    }

                    @Override
                    public void onFailure(@NonNull Exception ex) {
                        Log.e(TAG, "onFailure: ", ex);
                        cancelFileUpload();
                    }
                });
                return;
            }

            if (uploadCallback != null) {
                uploadCallback.onReceiveValue(result.getResult());
                uploadCallback = null;
            }

        } else {
            cancelFileUpload();
        }
    }

    // Internal/external routing mode for a URL, or "internal" when no rule matches.
    // median-core resolves this against route rules once the app config has been
    // migrated, and against the V1 regexes until then.
    private String urlMode(String url) {
        String mode = MedianConfig.get().linkModeForUrl(url);
        return mode != null ? mode : "internal";
    }

    private boolean hasManifestPermission(String permission) {
        try {
            android.content.pm.PackageInfo info = mainActivity.getPackageManager()
                    .getPackageInfo(mainActivity.getPackageName(), android.content.pm.PackageManager.GET_PERMISSIONS);
            if (info.requestedPermissions != null) {
                for (String p : info.requestedPermissions) if (permission.equals(p)) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    static boolean isInternalUri(Uri uri) {
        String scheme = uri.getScheme();
        if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
            return false;
        }

        // null means no rule matched; Android then keeps the URL in the webview.
        String mode = MedianConfig.get().linkModeForUrl(uri.toString());
        return mode == null || mode.equals("internal");
    }

    public boolean shouldOverrideUrlLoading(GoNativeWebviewInterface view, String url) {
        return shouldOverrideUrlLoading(view, url, false, false);
    }

    // noAction to skip stuff like opening url in external browser, higher nav levels, etc.
    public boolean shouldOverrideUrlLoadingNoIntercept(final GoNativeWebviewInterface view, final String url,
                                                        @SuppressWarnings("SameParameterValue") final boolean noAction) {
//		Log.d(TAG, "shouldOverrideUrl: " + url);

        // return if url is null (can happen if clicking refresh when there is no page loaded)
        if (url == null)
            return false;

        // return if loading from local assets
        if (url.startsWith(ASSET_URL)) return false;

        if (url.startsWith("blob:")) return false;

        if (url.startsWith("about:blank")) return false;

        view.setCheckLoginSignup(true);

        Uri uri = Uri.parse(url);

        if (uri.getScheme() != null && uri.getScheme().equals("gonative-bridge")) {
            if (noAction) return true;

            try {
                String json = uri.getQueryParameter("json");

                JSONArray parsedJson = new JSONArray(json);
                for (int i = 0; i < parsedJson.length(); i++) {
                    JSONObject entry = parsedJson.optJSONObject(i);
                    if (entry == null) continue;

                    String command = entry.optString("command");
                    if (command.isEmpty()) continue;

                    if (command.equals("pop")) {
                        if (mainActivity.isNotRoot()) mainActivity.finish();
                    } else if (command.equals("clearPools")) {
                        mainActivity.getGNApplication().getWebViewPool().flushAll();
                    }
                }
            } catch (Exception e) {
                // do nothing
            }

            return true;
        }

        // Check native bridge urls
        if (("median".equals(uri.getScheme()) || "gonative".equals(uri.getScheme())) && currentWebviewUrl != null &&
                !LeanUtils.checkNativeBridgeUrls(currentWebviewUrl, mainActivity)) {
            GNLog.getInstance().logError(TAG, "URL not authorized for native bridge: " + currentWebviewUrl);
            return true;
        }

        if ("median".equals(uri.getScheme()) || "gonative".equals(uri.getScheme())) {
            if (noAction) return true;
            // Give plugins a chance to handle their own median:// commands first.
            java.util.Map<String, Object> params = new java.util.HashMap<>();
            for (String name : uri.getQueryParameterNames()) {
                params.put(name, uri.getQueryParameter(name));
            }
            boolean handledByPlugin = mainActivity.getGNApplication().getActivityHost()
                    .shouldOverrideUrlLoading(mainActivity, uri.toString(), params, currentWebviewUrl);
            if (!handledByPlugin) {
                mainActivity.handleMessage(uri.toString());
            }
            return true;
        }

        // check redirects
        String to = MedianConfig.get().redirectTargetForUrl(url);
        if (to != null && !LeanUtils.urlsMatchIgnoreTrailing(to, url)) {
            if (noAction) return true;

            final String destination = to;
            mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    mainActivity.loadUrl(destination);
                }
            });
            return true;
        }

        if (!isInternalUri(uri)) {
            if (noAction) return true;

            String mode = urlMode(uri.toString());
            if (mode.equals("appbrowser")) {
                mainActivity.openAppBrowser(uri);
            } else {
                Log.d(TAG, "processing dynamic link: " + uri);
                Intent intent = null;
                // launch browser
                try {
                    if ("intent".equals(uri.getScheme())) {
                        intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                        mainActivity.startActivity(intent);
                    } else if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) {
                        mainActivity.openExternalBrowser(uri);
                    } else {
                        intent = new Intent(Intent.ACTION_VIEW, uri);
                        mainActivity.startActivity(intent);
                    }
                } catch (ActivityNotFoundException ex) {
                    // Try loading fallback url if available
                    if (intent != null) {
                        String fallbackUrl = intent.getStringExtra("browser_fallback_url");
                        if (!TextUtils.isEmpty(fallbackUrl)) {
                            mainActivity.loadUrl(fallbackUrl);
                        } else {
                            Toast.makeText(mainActivity, R.string.app_not_installed, Toast.LENGTH_LONG).show();
                            GNLog.getInstance().logError(TAG, mainActivity.getString(R.string.app_not_installed), ex, GNLog.TYPE_TOAST_ERROR);
                        }
                    }
                } catch (URISyntaxException e) {
                    GNLog.getInstance().logError(TAG, e.getMessage(), e);
                }
            }

            // If this URL launched the app initially via deeplink action,
            // load initialURL so the app does not show a blank page.
            if (AppLinksActivity.LAUNCH_SOURCE_APP_LINKS.equals(mainActivity.getLaunchSource()) && getCurrentWebviewUrl() == null) {
                mainActivity.loadUrl(MedianConfig.get().getInitialUrl());
            }
            return true;
        }

        if (!mainActivity.isRestoreBrightnessOnNavigation()) {
            mainActivity.setBrightness(-1);
            mainActivity.setRestoreBrightnessOnNavigation(false);
        }

        // Starting here, the request will be loaded in this activity.
        // nav title image
        if (!noAction) {
            mainActivity.runOnUiThread(() -> mainActivity.setupTitleDisplayForUrl(url, false));
        }

        // check to see if the webview exists in pool.
        WebViewPool webViewPool = mainActivity.getGNApplication().getWebViewPool();
        Pair<GoNativeWebviewInterface, WebViewPoolDisownPolicy> pair = webViewPool.webviewForUrl(url);
        final GoNativeWebviewInterface poolWebview = pair.first;
        WebViewPoolDisownPolicy poolDisownPolicy = pair.second;

        if (noAction && poolWebview != null) return true;

        if (poolWebview != null && poolDisownPolicy == WebViewPoolDisownPolicy.Always) {
            this.mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    mainActivity.switchToWebview(poolWebview, true, false);
                    mainActivity.checkNavigationForPage(url);
                }
            });
            webViewPool.disownWebview(poolWebview);
            webViewPool.onFinishedLoading(mainActivity);
            return true;
        }

        if (poolWebview != null && poolDisownPolicy == WebViewPoolDisownPolicy.Never) {
            this.mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    mainActivity.switchToWebview(poolWebview, true, false);
                    mainActivity.checkNavigationForPage(url);
                }
            });
            return true;
        }

        if (poolWebview != null && poolDisownPolicy == WebViewPoolDisownPolicy.Reload &&
                !LeanUtils.urlsMatchOnPath(url, this.currentWebviewUrl)) {
            this.mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    mainActivity.switchToWebview(poolWebview, true, false);
                    mainActivity.checkNavigationForPage(url);
                }
            });
            return true;
        }

        if (this.mainActivity.isPoolWebview) {
            // if we are here, either the policy is reload and we are reloading the page, or policy is never but we are going to a different page. So take ownership of the webview.
            webViewPool.disownWebview(view);
            this.mainActivity.isPoolWebview = false;
        }

        return false;
    }

    public boolean shouldOverrideUrlLoading(final GoNativeWebviewInterface view, String url,
                                            @SuppressWarnings("unused") boolean isReload, boolean isRedirect) {
        if (url == null) return false;

        // Detects a 1x1 pixel tracking image. Allows WebView to load it normally.
        if (url.startsWith("data:") && isTrackingPixelData(url)) {
            Log.d(TAG, "shouldOverrideUrlLoading: Detected 1x1 pixel tracking image. " +
                    "Allowing WebView to load. URL: " + url);
            return false;
        }

        boolean shouldOverride = shouldOverrideUrlLoadingNoIntercept(view, url, false);
        if (shouldOverride) {
            if (finishOnExternalUrl) {
                mainActivity.finish();
            }

            // Check if intercepted URL was a result of a server-side redirect.
            // Redirect URLs trigger redundant onPageFinished() calls.
            if (isRedirect) {
                interceptedRedirectUrl = url;

                // Cancel the offline countdown, as it was overridden/intercepted by the app.
                state = WebviewLoadState.STATE_DONE;
                startLoadTimeout.removeCallbacksAndMessages(null);
                mainActivity.showWebview();
            }
            return true;
        } else {
            finishOnExternalUrl = false;
        }

        // intercept html
        this.htmlIntercept.setInterceptUrl(url);
        mainActivity.hideWebview();
        state = WebviewLoadState.STATE_START_LOAD;
        // 10 second (default) delay to get to onPageStarted or doUpdateVisitedHistory
        if (!Double.isNaN(connectionOfflineTime) && !Double.isInfinite(connectionOfflineTime) &&
                connectionOfflineTime > 0) {
            startLoadTimeout.postDelayed(new Runnable() {
                @Override
                public void run() {
                    String url = view.getUrl();
                    if (MedianConfig.get().getConfigRoot().getNavigation().getAndroidShowOfflinePage() && !OFFLINE_PAGE_URL.equals(url)) {
                        view.loadUrlDirect(OFFLINE_PAGE_URL);
                    }
                }
            }, (long) (connectionOfflineTime * 1000));
        }

        mainActivity.slideInNavigationBars();
        return false;
    }

    public void onPageStarted(String url) {

        // Get page base scale, set current scale record
        mainActivity.getWebView().evaluateJavascript(
                "window.devicePixelRatio",
                value -> {
                    float baseScale = Float.parseFloat(value);
                    mainActivity.setBaseZoomScale(baseScale);

                    if (mainActivity.getCurrentWebViewZoomScale() < 0) {
                        mainActivity.setCurrentWebViewZoomScale(baseScale);
                    }
                }
        );

        // Checks if the URL was loaded from a recent offline page refresh
        // and force a reload to prevent the user from mistaking cached content for restored connectivity.
        try {
            if (mainActivity.getLeanWebView().shouldReloadPage(url))
                return;
        } catch (Exception e) {
            // ignore
        }

        // notify UrlLoader, for single-page apps
        if (this.mainActivity.getUrlLoader() != null) this.mainActivity.getUrlLoader().notifyOnPageStartedCalled();

        state = WebviewLoadState.STATE_PAGE_STARTED;
        startLoadTimeout.removeCallbacksAndMessages(null);
        htmlIntercept.setInterceptUrl(url);

        UrlInspector.getInstance().inspectUrl(url);

        // check ready status
        mainActivity.startCheckingReadyStatus();

        mainActivity.checkPreNavigationForPage(url);

        // send broadcast message
        mainActivity.getGNApplication().getWebViewPool().onStartedLoading();


        // enable swipe refresh controller if offline page
        if (OFFLINE_PAGE_URL.equals(url)) {
            mainActivity.enableSwipeRefresh();
        } else {
            mainActivity.restoreSwipRefreshDefault();
        }

        // reset to inject CSS on this new page
        isCustomCSSInjected = false;
    }

    @SuppressWarnings("unused")
    public void showWebViewImmediately() {
        mainActivity.runOnUiThread(() -> mainActivity.showWebviewImmediately());
    }

    @SuppressLint("ApplySharedPref")
    public void onPageFinished(GoNativeWebviewInterface view, String url) {
        // Catch intercepted Redirect URL to
        // prevent loading unnecessary components
        if (interceptedRedirectUrl.equals(url)) {
            interceptedRedirectUrl = "";
            return;
        }

        // notify UrlLoader, for single-page apps
        if (this.mainActivity.getUrlLoader() != null) this.mainActivity.getUrlLoader().notifyOnPageFinishedCalled();

        Log.d(TAG, "onpagefinished " + url);
        state = WebviewLoadState.STATE_DONE;
        setCurrentWebviewUrl(url);

        if (url != null) {
            for (String regex : MedianConfig.get().getConfigRoot().getNavigation().getIgnorePageFinishedRegexes()) {
                try {
                    if (Pattern.compile(regex).matcher(url).matches()) return;
                } catch (Exception ignored) {}
            }
        }

        // inject custom CSS and JS
        injectCSSviaJavascript();
        injectJSviaJavascript();

        // update CSS theme attribute
        mainActivity.setupCssTheme();

        mainActivity.runOnUiThread(() -> mainActivity.showWebview());

        UrlInspector.getInstance().inspectUrl(url);

        Uri uri = Uri.parse(url);
        if (isInternalUri(uri)) {
            AsyncTask.THREAD_POOL_EXECUTOR.execute(new Runnable() {
                @Override
                public void run() {
                    CookieManager.getInstance().flush();
                }
            });
        }

        overrideWindowPrint();

        // inject median library
        if (MedianConfig.get().getConfigRoot().getGeneral().getInjectMedianJS()) {
            injectJSBridgeLibrary(currentWebviewUrl);
        }

        // post-load javascript
        if (MedianConfig.get().getConfigRoot().getGeneral().getPostLoadJavascript() != null) {
            view.runJavascript(MedianConfig.get().getConfigRoot().getGeneral().getPostLoadJavascript());
        }

        // tabs
        mainActivity.checkNavigationForPage(url);

        // post-load javascript
        if (mainActivity.postLoadJavascript != null) {
            String js = mainActivity.postLoadJavascript;
            mainActivity.postLoadJavascript = null;
            mainActivity.runJavascript(js);
        }

        // send broadcast message
        mainActivity.getGNApplication().getWebViewPool().onFinishedLoading(mainActivity);

        boolean doNativeBridge = true;
        if (currentWebviewUrl != null) {
            doNativeBridge = LeanUtils.checkNativeBridgeUrls(currentWebviewUrl, mainActivity);
        }

        // send installation info
        if (doNativeBridge) {
            runGonativeDeviceInfo("median_device_info");
            runGonativeDeviceInfo("gonative_device_info");
        }

        mainActivity.getGNApplication().getActivityHost().onPageFinish(mainActivity, doNativeBridge);
    }

    public void onPageCommitVisible(String url) {
        if (interceptedRedirectUrl.equals(url)) return;

        // inject custom CSS
        injectCSSviaJavascript();
    }

    // Fallback for WebViews too old for DOCUMENT_START_SCRIPT
    private void overrideWindowPrint() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        mainActivity.runJavascript(MedianPrintManager.PRINT_OVERRIDE_JS);
    }

    private void injectJSBridgeLibrary(String currentWebviewUrl) {
        if(!LeanUtils.checkNativeBridgeUrls(currentWebviewUrl, mainActivity)) return;

        try {
            if(jsBridgeScript == null) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                InputStream is = new BufferedInputStream(mainActivity.getAssets().open("GoNativeJSBridgeLibrary.js"));
                IOUtils.copy(is, baos);
                jsBridgeScript = baos.toString();
            }
            mainActivity.runJavascript(jsBridgeScript);
            String pluginScripts = mainActivity.getPluginJSInjector().combinedScript();
            if (pluginScripts != null) mainActivity.runJavascript(pluginScripts);
            // call the user created function that needs library access on page finished.
            mainActivity.runJavascript(LeanUtils.createJsForCallback("median_library_ready", null));
            mainActivity.runJavascript(LeanUtils.createJsForCallback("gonative_library_ready", null));
            Log.d(TAG, "GoNative JSBridgeLibrary Injection Success");
        } catch (Exception e) {
            Log.d(TAG, "GoNative JSBridgeLibrary Injection Error:- " + e.getMessage());
        }
    }

    private void injectCSSviaJavascript() {
        if (TextUtils.isEmpty(this.customCSS) || isCustomCSSInjected) return;
        try {
            mainActivity.runJavascript(createInjectCssScript(), success -> {
                if (Boolean.parseBoolean(success)) {
                    isCustomCSSInjected = true;
                    Log.d(TAG, "Custom CSS Injection Success");
                } else {
                    Log.d(TAG, "Custom CSS Injection Failed");
                }
            });
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Error injecting customCSS via javascript", e);
        }
    }

    private String createInjectCssScript() {
        String uniqueId = "median-custom-css";
        return "(function() {" +
                "var parent = document.getElementsByTagName('head').item(0);" +
                "var style = document.createElement('style');" +
                "style.type = 'text/css';" +
                "style.id = '" + uniqueId + "';" +  // set the unique identifier
                "style.innerHTML = window.atob('" + this.customCSS + "');" +
                "parent.appendChild(style);" +
                "return document.getElementById('" + uniqueId + "') !== null;" +  // checks if the css was injected successfully
                "})()";
    }

    private void injectJSviaJavascript() {
        if (TextUtils.isEmpty(this.customJS)) return;

        try {
            String js = "javascript:(function() {" +
                    "var parent = document.getElementsByTagName('head').item(0);" +
                    "var script = document.createElement('script');" +
                    "script.type = 'text/javascript';" +
                    "script.innerHTML = window.atob('" + this.customJS + "');" +
                    "parent.appendChild(script)" +
                    "})()";
            mainActivity.runJavascript(js);
            Log.d(TAG, "Custom JS Injection Success");
        } catch (Exception e) {
            GNLog.getInstance().logError(TAG, "Error injecting customJS via javascript", e);
        }
    }

    public void onFormResubmission(GoNativeWebviewInterface view, Message dontResend, Message resend) {
        resend.sendToTarget();
    }

    private void runGonativeDeviceInfo(String callback) {
        Map<String, Object> installationInfo = Installation.getInfo(mainActivity);
        installationInfo.put("isFirstLaunch", isFirstLaunch);
        installationInfo.putAll(mainActivity.getGNApplication().getActivityHost().getExtraDeviceInfo(mainActivity));
        JSONObject jsonObject = new JSONObject(installationInfo);
        String js = LeanUtils.createJsForCallback(callback, jsonObject);
        mainActivity.runJavascript(js);
    }

    public void doUpdateVisitedHistory(@SuppressWarnings("unused") GoNativeWebviewInterface view, String url, boolean isReload) {
        if (mainActivity.getUrlLoader() != null) mainActivity.getUrlLoader().onHistoryUpdated(url);

        if (state == WebviewLoadState.STATE_START_LOAD) {
            state = WebviewLoadState.STATE_PAGE_STARTED;
            startLoadTimeout.removeCallbacksAndMessages(null);
        }

        if (!isReload && !url.equals(OFFLINE_PAGE_URL)) {
            mainActivity.addToHistory(url);
        }
    }

    public void onReceivedError(final GoNativeWebviewInterface view,
                                @SuppressWarnings("unused") int errorCode,
                                String errorDescription, String failingUrl) {
        if (errorDescription != null && errorDescription.contains("net::ERR_CACHE_MISS")) {
            mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    view.reload();
                }
            });
            return;
        }

        boolean showingOfflinePage = false;

        // show offline page if not connected to internet
        if (MedianConfig.get().getConfigRoot().getNavigation().getAndroidShowOfflinePage() &&
                (state == WebviewLoadState.STATE_PAGE_STARTED || state == WebviewLoadState.STATE_START_LOAD)) {

            if (mainActivity.isDisconnected() ||
                    (errorCode == WebViewClient.ERROR_HOST_LOOKUP &&
                            failingUrl != null &&
                            view.getUrl() != null &&
                            failingUrl.equals(view.getUrl()))) {

                showingOfflinePage = true;

                mainActivity.runOnUiThread(() -> {
                    view.stopLoading();
                    view.loadUrlDirect(OFFLINE_PAGE_URL);
                });
            }
        }

        if (!showingOfflinePage) {
            mainActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    mainActivity.showWebview();
                }
            });
        }
    }

    public void onReceivedSslError(SslError error, String webviewUrl) {
        int errorMessage;
        switch (error.getPrimaryError()) {
            case SslError.SSL_EXPIRED:
                errorMessage = R.string.ssl_error_expired;
                break;
            case SslError.SSL_DATE_INVALID:
            case SslError.SSL_IDMISMATCH:
            case SslError.SSL_NOTYETVALID:
            case SslError.SSL_UNTRUSTED:
                errorMessage = R.string.ssl_error_cert;
                break;
            case SslError.SSL_INVALID:
            default:
                errorMessage = R.string.ssl_error_generic;
                break;
        }

        if(MedianConfig.get().getConfigRoot().getGeneral().getSslToastErrorsEnabled())
            Toast.makeText(mainActivity, errorMessage, Toast.LENGTH_LONG).show();
        String finalErrorMessage = mainActivity.getString(errorMessage) + " - Error url: " + error.getUrl() + " - Source page: " + webviewUrl;
        GNLog.getInstance().logError(TAG, finalErrorMessage, new Exception(finalErrorMessage), GNLog.TYPE_TOAST_ERROR);
    }

    @SuppressWarnings("unused")
    public String getCurrentWebviewUrl() {
        return currentWebviewUrl;
    }

    public void setCurrentWebviewUrl(String currentWebviewUrl) {
        this.currentWebviewUrl = currentWebviewUrl;
    }

    public WebResourceResponse interceptHtml(LeanWebView view, String url) {
//        Log.d(TAG, "intercept " + url);
        return htmlIntercept.interceptHtml(mainActivity, view, url, this.currentWebviewUrl);
    }

    public void cancelFileUpload() {
        if (uploadCallback != null) {
            uploadCallback.onReceiveValue(null);
            uploadCallback = null;
        }
    }

    public void launchFileUpload(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        this.uploadCallback = callback;
        FileUploadOptions uploadOptions = new FileUploadOptions(params);

        if (params.isCaptureEnabled() || uploadOptions.canUploadImageOrVideo()) {
            ArrayList<String> permissionsToRequest = new ArrayList<>();

            // Request CAMERA permission if needed
            if (mainActivity.checkSelfPermission(Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.CAMERA);
            } else {
                uploadOptions.setCanUseCamera(true);
            }

            // Request WRITE_EXTERNAL_STORAGE permission if required
            boolean isAndroid10AndAbove = FileUploadContract.isAndroid10orAbove();
            boolean canSaveToPublicStorageAndroid= hasManifestPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE);
            boolean saveToGallery = CameraConfig.current(mainActivity).saveToGallery();

            if (isAndroid10AndAbove) {
                uploadOptions.setCanSaveToPublicStorage(true);
            } else {
                if (canSaveToPublicStorageAndroid && saveToGallery) {
                    permissionsToRequest.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
                } else {
                    uploadOptions.setCanSaveToPublicStorage(false);
                }
            }

            if (!permissionsToRequest.isEmpty()) {
                mainActivity.getPermission(permissionsToRequest.toArray(new String[0]), (permissions, grantResults) -> {
                    // check result camera

                    for (int i = 0; i < permissions.length; i++) {
                        String permission = permissions[i];
                        int result = grantResults[i];

                        if (Objects.equals(permission, Manifest.permission.CAMERA)) {
                            if (result == -1) {
                                if (params.isCaptureEnabled()) {
                                    Toast.makeText(mainActivity, R.string.upload_camera_permission_denied, Toast.LENGTH_SHORT).show();
                                    cancelFileUpload();
                                    return;
                                }

                                uploadOptions.setCanUseCamera(false);
                            } else if (result == 0) {
                                uploadOptions.setCanUseCamera(true);
                            }
                        }

                        if (Objects.equals(permission, Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                            if (result == -1) {
                                uploadOptions.setCanSaveToPublicStorage(false);
                            } else if (result == 0) {
                                uploadOptions.setCanSaveToPublicStorage(true);
                            }
                        }

                        mainActivity.launchFileUpload(this, uploadOptions);
                    }
                });
            } else {
                mainActivity.launchFileUpload(this, uploadOptions);
            }
        } else {
            mainActivity.launchFileUpload(this, uploadOptions);
        }
    }

    public void createNewWindow(Message resultMsg) {
        mainActivity.getGNApplication().setWebviewMessage(resultMsg);
        Intent intent = new Intent(mainActivity.getBaseContext(), MainActivity.class);
        intent.putExtra("isRoot", false);
        intent.putExtra(MainActivity.EXTRA_WEBVIEW_WINDOW_OPEN, true);

        // need to use startActivityForResult instead of startActivity because of singleTop launch mode
        mainActivity.startActivityForResult(intent, MainActivity.REQUEST_WEB_ACTIVITY);
    }

    public boolean isLocationServiceEnabled() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            LocationManager lm = mainActivity.getSystemService(LocationManager.class);
            return lm.isLocationEnabled();
        } else {
            // This is Deprecated in API 28
            int mode = Settings.Secure.getInt(mainActivity.getContentResolver(), Settings.Secure.LOCATION_MODE,
                    Settings.Secure.LOCATION_MODE_OFF);
            return (mode != Settings.Secure.LOCATION_MODE_OFF);
        }
    }

    protected void onDownloadStart() {
        startLoadTimeout.removeCallbacksAndMessages(null);
        state = WebviewLoadState.STATE_DONE;
    }


    private static class GetKeyTask extends AsyncTask<String, Void, Pair<PrivateKey, X509Certificate[]>> {
        private Activity activity;
        private ClientCertRequest request;

        public GetKeyTask(Activity activity, ClientCertRequest request) {
            this.activity = activity;
            this.request = request;
        }

        @Override
        protected Pair<PrivateKey, X509Certificate[]> doInBackground(String... strings) {
            String alias = strings[0];

            try {
                PrivateKey privateKey = KeyChain.getPrivateKey(activity, alias);
                X509Certificate[] certificates = KeyChain.getCertificateChain(activity, alias);
                return new Pair<>(privateKey, certificates);
            } catch (Exception e) {
                GNLog.getInstance().logError(TAG, "Error getting private key for alias " + alias, e);
                return null;
            }
        }

        @Override
        protected void onPostExecute(Pair<PrivateKey, X509Certificate[]> result) {
            if (result != null && result.first != null & result.second != null) {
                request.proceed(result.first, result.second);
            } else {
                request.ignore();
            }
        }
    }

    public void onReceivedClientCertRequest(String url, ClientCertRequest request) {
        Uri uri = Uri.parse(url);
        AtomicBoolean answered = new AtomicBoolean();
        KeyChainAliasCallback callback = alias -> {
            if (!answered.compareAndSet(false, true)) return;

            if (alias == null) {
                request.ignore();
                return;
            }

            new GetKeyTask(mainActivity, request).execute(alias);
        };

        KeyChain.choosePrivateKeyAlias(mainActivity, callback, request.getKeyTypes(), request.getPrincipals(), request.getHost(),
                request.getPort(), null);
    }

    // Cancels scheduled display of offline page after timeout
    public void cancelLoadTimeout() {
        if (startLoadTimeout == null && state != WebviewLoadState.STATE_START_LOAD) return;
        startLoadTimeout.removeCallbacksAndMessages(null);
        showWebViewImmediately();
    }

    /**
     * Checks whether the provided data URI represents a 1x1 pixel image.
     * This method is used to identify very small images, often used for tracking and analytics purposes,
     * and allows appropriate handling in the application.
     */
    private boolean isTrackingPixelData(String dataUri) {
        if (dataUri == null || !dataUri.startsWith("data:image/")) {
            return false;
        }

        try {
            int base64Start = dataUri.indexOf(",") + 1;
            String base64Data = dataUri.substring(base64Start).trim();
            byte[] decoded = Base64.decode(base64Data, Base64.DEFAULT);

            if (decoded.length < 10) return false;

            if (dataUri.startsWith("data:image/gif")) {
                // Check GIF
                String header = new String(decoded, 0, 6, "US-ASCII");
                if (!header.equals("GIF87a") && !header.equals("GIF89a")) return false;
                int width = (decoded[6] & 0xFF) | ((decoded[7] & 0xFF) << 8);
                int height = (decoded[8] & 0xFF) | ((decoded[9] & 0xFF) << 8);
                return width == 1 && height == 1;
            } else if (dataUri.startsWith("data:image/png")) {
                // Check PNG
                if (decoded.length < 24) return false;
                int width = ((decoded[16] & 0xFF) << 24) | ((decoded[17] & 0xFF) << 16) |
                        ((decoded[18] & 0xFF) << 8) | (decoded[19] & 0xFF);
                int height = ((decoded[20] & 0xFF) << 24) | ((decoded[21] & 0xFF) << 16) |
                        ((decoded[22] & 0xFF) << 8) | (decoded[23] & 0xFF);
                return width == 1 && height == 1;
            } else if (dataUri.startsWith("data:image/jpeg")) {
                // Check JPEG
                int index = 2;
                while (index < decoded.length) {
                    if ((decoded[index] & 0xFF) != 0xFF) {
                        break;
                    }
                    int marker = decoded[index + 1] & 0xFF;
                    if (marker == 0xC0 || marker == 0xC2) {
                        int height = ((decoded[index + 5] & 0xFF) << 8) | (decoded[index + 6] & 0xFF);
                        int width = ((decoded[index + 7] & 0xFF) << 8) | (decoded[index + 8] & 0xFF);
                        return width == 1 && height == 1;
                    } else {
                        int length = ((decoded[index + 2] & 0xFF) << 8) | (decoded[index + 3] & 0xFF);
                        index += 2 + length;
                    }
                }
            }
        } catch (Exception e) {
            return false;
        }
        return false;
    }
}
