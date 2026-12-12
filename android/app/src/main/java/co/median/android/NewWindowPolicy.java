package co.median.android;

import co.median.core.util.LeanUtils;

final class NewWindowPolicy {

    static final class Facts {
        boolean isMainFrame;
        String method;
        boolean hasGesture;
        boolean isRedirect;
        boolean isInitialLoad;
        boolean isCurrentDocument;
        boolean staysInApp;
        boolean matchesRule;
    }

    private NewWindowPolicy() {
    }

    static boolean shouldOpenInNewWindow(Facts facts) {
        boolean isGet = facts.method == null || "GET".equalsIgnoreCase(facts.method);
        return facts.isMainFrame && isGet && facts.hasGesture && !facts.isRedirect
                && !facts.isInitialLoad && !facts.isCurrentDocument
                && facts.staysInApp && facts.matchesRule;
    }

    // A link whose click handler also navigates reports the second navigation without a gesture.
    static boolean repeatsOpeningWindow(String url, String openingWindowUrl) {
        return openingWindowUrl != null && withoutFragment(url).equals(withoutFragment(openingWindowUrl));
    }

    static boolean isStartUrl(String url, String startUrl) {
        return startUrl != null && LeanUtils.urlsMatchIgnoreTrailing(withoutFragment(url), withoutFragment(startUrl));
    }

    static String withoutFragment(String url) {
        if (url == null) return "";
        int fragmentStart = url.indexOf('#');
        return fragmentStart < 0 ? url : url.substring(0, fragmentStart);
    }
}
