package co.median.android

import co.median.core.webview.GoNativeWebviewInterface
import org.json.JSONObject

class UrlLoader(
    private val mainActivity: MainActivity,
    private val usingNpmPackage: Boolean
) {
    private val mWebView: GoNativeWebviewInterface get() = mainActivity.getWebView()
    lateinit var urlNavigation: UrlNavigation
    private var hasCalledOnPageStarted: Boolean = false

    fun loadUrl(url: String?) {
        loadUrl(url, enableNpmCallback = false, isFromTab = false)
    }

    fun loadUrl(url: String?, enableNpmCallback: Boolean) {
        loadUrl(url, enableNpmCallback = enableNpmCallback, isFromTab = false);
    }

    fun loadUrl(url: String?, enableNpmCallback: Boolean, isFromTab: Boolean) {
        if (url == null) return
        // A URL the page's own router handles stays in this window, like an SPA route change.
        if (!handsUrlToPageRouter(enableNpmCallback) && mainActivity.shouldReturnToRoot(url)) {
            mainActivity.returnToRoot(url)
            return
        }
        mainActivity.postLoadJavascript = null
        mainActivity.postLoadJavascriptForRefresh = null
        if (url.equals("median_logout", ignoreCase = true) || url.equals("gonative_logout", ignoreCase = true))
            mainActivity.logout()
        else
            this.load(url, enableNpmCallback, isFromTab)
        if (!isFromTab && mainActivity.tabManager != null) mainActivity.tabManager.selectTab(url, null)
    }

    fun loadUrlAndJavascript(url: String?, javascript: String, enableNpmCallback: Boolean, isFromTab: Boolean) {
        val currentUrl: String? = this.mWebView.getUrl()
        if (url.isNullOrBlank() && currentUrl.isNullOrBlank() && url == currentUrl) {
            mainActivity.runJavascript(javascript)
            mainActivity.postLoadJavascriptForRefresh = javascript
        } else {
            mainActivity.postLoadJavascript = javascript
            mainActivity.postLoadJavascriptForRefresh = javascript
            load(url, enableNpmCallback, isFromTab)
        }
        if (!isFromTab && mainActivity.tabManager != null) mainActivity.tabManager.selectTab(url, javascript)
    }

    private fun handsUrlToPageRouter(enableNpmCallback: Boolean): Boolean =
        usingNpmPackage && enableNpmCallback && mainActivity.eventsManager.hasCallbackEvent(NPM_CALLBACK)

    private fun load(url: String?, enableNpmCallback: Boolean, ignoreOverride: Boolean = false) {
        if (url.isNullOrBlank()) return
        if (handsUrlToPageRouter(enableNpmCallback)) {
            // intercept and execute if javascript
            if (url.startsWith("javascript:")) {
                mWebView.loadUrlDirect(url)
                return
            }

            if (!ignoreOverride && urlNavigation.shouldOverrideUrlLoadingNoIntercept(mWebView, url, false))
                // intercepted by the app
                return

            runUrlChangedEvent(url)
        } else {
            mWebView.loadUrl(url)
        }
    }

    // For single-page apps, onPageStarted() is usually not called on load.
    // Check hasCalledOnPageStarted on onHistoryUpdated()
    // and trigger UrlNavigation.onPageStarted() manually for necessary setup.

    fun notifyOnPageStartedCalled() {
        hasCalledOnPageStarted = true
    }

    fun notifyOnPageFinishedCalled() {
        // page finished loading, reset
        hasCalledOnPageStarted = false
    }

    fun onHistoryUpdated(url: String?) {
        if (usingNpmPackage && !hasCalledOnPageStarted) urlNavigation.onPageStarted(url)
    }

    private fun runUrlChangedEvent(url: String?) {
        if (url.isNullOrBlank()) return
        mainActivity.invokeCallback(NPM_CALLBACK, JSONObject().put("url", url))
    }

    companion object {
        private const val NPM_CALLBACK = "_median_url_changed"
    }
}