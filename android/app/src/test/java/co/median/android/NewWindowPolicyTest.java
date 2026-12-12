package co.median.android;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;

public class NewWindowPolicyTest {

    private static NewWindowPolicy.Facts ruleLinkFacts() {
        NewWindowPolicy.Facts facts = new NewWindowPolicy.Facts();
        facts.isMainFrame = true;
        facts.method = "GET";
        facts.hasGesture = true;
        facts.isRedirect = false;
        facts.isInitialLoad = false;
        facts.isCurrentDocument = false;
        facts.staysInApp = true;
        facts.matchesRule = true;
        return facts;
    }

    @Test
    public void linkToRuleUrlOpens() {
        assertTrue(NewWindowPolicy.shouldOpenInNewWindow(ruleLinkFacts()));
    }

    @Test
    public void eachConditionBlocks() {
        Map<String, Consumer<NewWindowPolicy.Facts>> blockers = new LinkedHashMap<>();
        blockers.put("sub frame", facts -> facts.isMainFrame = false);
        blockers.put("redirect", facts -> facts.isRedirect = true);
        blockers.put("initial load", facts -> facts.isInitialLoad = true);
        blockers.put("current document", facts -> facts.isCurrentDocument = true);
        blockers.put("leaves the app", facts -> facts.staysInApp = false);
        blockers.put("no rule", facts -> facts.matchesRule = false);
        blockers.forEach((name, block) -> {
            NewWindowPolicy.Facts facts = ruleLinkFacts();
            block.accept(facts);
            assertFalse(name, NewWindowPolicy.shouldOpenInNewWindow(facts));
        });
    }

    @Test
    public void noGestureStaysInPlace() {
        NewWindowPolicy.Facts facts = ruleLinkFacts();
        facts.hasGesture = false;
        assertFalse(NewWindowPolicy.shouldOpenInNewWindow(facts));
    }

    @Test
    public void postStaysInPlace() {
        NewWindowPolicy.Facts facts = ruleLinkFacts();
        facts.method = "POST";
        assertFalse(NewWindowPolicy.shouldOpenInNewWindow(facts));
    }

    @Test
    public void sameUrlRepeatsTheOpeningWindow() {
        assertTrue(NewWindowPolicy.repeatsOpeningWindow("https://example.com/post/1", "https://example.com/post/1"));
        assertTrue(NewWindowPolicy.repeatsOpeningWindow("https://example.com/post/1#top", "https://example.com/post/1"));
        assertFalse(NewWindowPolicy.repeatsOpeningWindow("https://example.com/post/2", "https://example.com/post/1"));
        assertFalse(NewWindowPolicy.repeatsOpeningWindow("https://example.com/post/1", null));
    }

    @Test
    public void startUrlMatchIgnoresTrailingSlashAndFragments() {
        assertTrue(NewWindowPolicy.isStartUrl("https://example.com/", "https://example.com"));
        assertTrue(NewWindowPolicy.isStartUrl("https://example.com/#top", "https://example.com"));
        assertTrue(NewWindowPolicy.isStartUrl("https://example.com/#home", "https://example.com/#home"));
        assertTrue(NewWindowPolicy.isStartUrl("https://example.com/index.html", "https://example.com/index.html#top"));
        assertFalse(NewWindowPolicy.isStartUrl("https://example.com/other", "https://example.com/#home"));
        assertFalse(NewWindowPolicy.isStartUrl("https://example.com/", null));
    }
}
