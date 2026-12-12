package co.median.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;

public class WindowStateStoreTest {
    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    @Test
    public void stashedSessionStorageIsHandedOverOnce() throws Exception {
        File directory = temporaryFolder.newFolder("windows");
        String sessionStorageJson = "{\"origin\":\"https://x.com\",\"items\":{\"token\":\"T\"}}";
        String token = WindowStateStore.stashSessionStorage(directory, sessionStorageJson);
        assertEquals(sessionStorageJson, WindowStateStore.takeSessionStorage(directory, token));
        assertNull(WindowStateStore.takeSessionStorage(directory, token));
    }

    @Test
    public void nothingToStashGivesNoToken() throws Exception {
        assertNull(WindowStateStore.stashSessionStorage(temporaryFolder.newFolder("windows"), null));
        assertNull(WindowStateStore.takeSessionStorage(temporaryFolder.getRoot(), null));
    }
}
