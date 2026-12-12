package co.median.android;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

// Stack indexes count from the root (0); the top liveLimit windows keep a live webview.
final class WindowLiveSet {

    private WindowLiveSet() {
    }

    private static int firstLiveIndex(int count, int liveLimit) {
        return Math.max(0, count - liveLimit);
    }

    static List<Integer> indexesToDiscard(int count, Set<Integer> discarded, int liveLimit) {
        List<Integer> toDiscard = new ArrayList<>();
        for (int index = 0; index < firstLiveIndex(count, liveLimit); index++) {
            if (!discarded.contains(index)) toDiscard.add(index);
        }
        return toDiscard;
    }

    static List<Integer> indexesToRestore(int count, Set<Integer> discarded, int liveLimit) {
        List<Integer> toRestore = new ArrayList<>();
        for (int index = firstLiveIndex(count, liveLimit); index < count; index++) {
            if (discarded.contains(index)) toRestore.add(index);
        }
        return toRestore;
    }
}
