package co.median.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class SessionStorageHandoverTest {

    @Test
    public void restoreScriptRunsInTheTopFrameOnly() {
        assertTrue(SessionStorageHandover.sessionStorageRestoreScript("{}").contains("if (window !== window.top) return;"));
    }

    @Test
    public void restoreScriptChecksOrigin() {
        String script = SessionStorageHandover.sessionStorageRestoreScript("{\"origin\":\"https://x.com\",\"items\":{}}");
        assertTrue(script.contains("location.origin"));
        assertTrue(script.contains("https://x.com"));
    }

    @Test
    public void sessionStorageKeepsOnlyStringsAndTakesTheOriginFromTheUrl() throws Exception {
        String json = SessionStorageHandover.sessionStorageJson("{\"token\":\"T1\",\"count\":2}", "https://X.com:443/feed");
        JSONObject saved = new JSONObject(json);
        assertEquals("https://x.com", saved.getString("origin"));
        assertEquals("T1", saved.getJSONObject("items").getString("token"));
        assertFalse(saved.getJSONObject("items").has("count"));
    }

    @Test
    public void sessionStorageOriginKeepsANonDefaultPort() throws Exception {
        assertEquals("http://localhost:8000", new JSONObject(SessionStorageHandover.sessionStorageJson("{}", "http://localhost:8000/")).getString("origin"));
    }

    @Test
    public void aPageValueStaysDataInTheRestoreScript() throws Exception {
        String hostile = "\"}});pwned = true;(function(){({\"a\":\"";
        JSONObject items = new JSONObject().put(hostile, hostile);
        String json = SessionStorageHandover.sessionStorageJson(items.toString(), "https://x.com/");
        JSONObject saved = new JSONObject(json);
        assertEquals(2, saved.length());
        assertEquals(1, saved.getJSONObject("items").length());
        assertEquals(hostile, saved.getJSONObject("items").getString(hostile));
        assertTrue(SessionStorageHandover.sessionStorageRestoreScript(json).endsWith("})(" + json + ");"));
    }

    @Test
    public void trailingTextAfterTheItemsIsRefused() {
        assertNull(SessionStorageHandover.sessionStorageJson("{\"a\":\"1\"});pwned = true;({", "https://x.com/"));
    }

    @Test
    public void sessionStorageNeedsAWebPageAndAnObject() {
        assertNull(SessionStorageHandover.sessionStorageJson("{}", "file:///android_asset/x.html"));
        assertNull(SessionStorageHandover.sessionStorageJson("{}", null));
        assertNull(SessionStorageHandover.sessionStorageJson("\"{}\"", "https://x.com/"));
        assertNull(SessionStorageHandover.sessionStorageJson("null", "https://x.com/"));
    }
}
