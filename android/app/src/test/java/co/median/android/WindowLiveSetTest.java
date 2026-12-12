package co.median.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

public class WindowLiveSetTest {

    @Test
    public void sixthWindowDiscardsTheBottomOne() {
        assertEquals(Collections.singletonList(0), WindowLiveSet.indexesToDiscard(6, Collections.emptySet(), 5));
    }

    @Test
    public void poppingBackRestores() {
        assertEquals(Collections.singletonList(0), WindowLiveSet.indexesToRestore(5, Collections.singleton(0), 5));
    }

    @Test
    public void fiftyWindows() {
        List<Integer> expected = IntStream.range(0, 45).boxed().collect(Collectors.toList());
        assertEquals(expected, WindowLiveSet.indexesToDiscard(50, Collections.emptySet(), 5));
    }

    @Test
    public void alreadyDiscardedIsNotDiscardedAgain() {
        assertEquals(Collections.singletonList(1), WindowLiveSet.indexesToDiscard(7, Collections.singleton(0), 5));
    }

    @Test
    public void nothingToRestoreWhileStillBelowTheLiveSet() {
        assertTrue(WindowLiveSet.indexesToRestore(7, new HashSet<>(Arrays.asList(0, 1)), 5).isEmpty());
    }
}
