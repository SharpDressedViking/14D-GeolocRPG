package io.github.sharpdressedviking.urbanquest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.FileObserver;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumented tests for BackupFilePlugin covering DES-72 and R3/R-7, R3/R-10 on API 26 and API 29.
 */
@RunWith(AndroidJUnit4.class)
public class BackupFilePluginTest {

    // Deliberately hardcoded rather than referencing BackupFilePlugin.FOLDER_NAME (R3/R-7).
    private static final String EXPECTED_FOLDER_NAME = "Urban Quest";

    private Context context;
    private String installMain;
    private String installOther;

    @Before
    public void setUp() throws IOException {
        context = ApplicationProvider.getApplicationContext();
        installMain = "t" + (Build.VERSION.SDK_INT) + "a1b";
        installOther = "t" + (Build.VERSION.SDK_INT) + "oth";

        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            // Grant both WRITE_EXTERNAL_STORAGE and READ_EXTERNAL_STORAGE (state left by "Allow" on API 26-28, DES-30/DES-72).
            runShellCommand("pm grant " + context.getPackageName() + " " + Manifest.permission.WRITE_EXTERNAL_STORAGE);
            runShellCommand("pm grant " + context.getPackageName() + " " + Manifest.permission.READ_EXTERNAL_STORAGE);
            int writeState = context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            int readState = context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE);
            assertEquals("WRITE_EXTERNAL_STORAGE must be granted on API 26-28", PackageManager.PERMISSION_GRANTED, writeState);
            assertEquals("READ_EXTERNAL_STORAGE must be granted on API 26-28", PackageManager.PERMISSION_GRANTED, readState);
        }

        cleanupInstall(installMain);
        cleanupInstall(installOther);
    }

    @After
    public void tearDown() {
        cleanupInstall(installMain);
        cleanupInstall(installOther);
    }

    static void runShellCommand(String command) throws IOException {
        ParcelFileDescriptor pfd = InstrumentationRegistry.getInstrumentation()
            .getUiAutomation()
            .executeShellCommand(command);
        try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(pfd)) {
            byte[] buf = new byte[1024];
            while (in.read(buf) != -1) {
                // Drain stream so the shell command completes before continuing.
            }
        }
    }

    private static File expectedLegacyDir() {
        File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        return new File(downloads, EXPECTED_FOLDER_NAME);
    }

    @Test
    public void writeCreatesAndRereadsAccentedLargeFile() throws Exception {
        StringBuilder sb = new StringBuilder(205000);
        String chunk = "{\"note\":\"Città èéìòùçñü € — Urban Quest! \",\"pad\":\"0123456789\"}\n";
        while (sb.length() < 200000) {
            sb.append(chunk);
        }
        String payload = sb.toString();
        assertTrue("Payload must be >= 200,000 chars", payload.length() >= 200000);

        String name = "urban-quest-2026-06-15-" + installMain + ".json";
        String written = BackupFilePlugin.writeToStorage(context, name, payload, installMain, 3);
        assertEquals(name, written);

        String readBack = readBackupText(name);
        assertEquals(payload, readBack);
    }

    @Test
    public void secondWriteSameDayReplacesSingleFile() throws Exception {
        String name = "urban-quest-2026-06-16-" + installMain + ".json";
        String first = "{\"run\":1,\"msg\":\"prima scrittura è\"}";
        String second = "{\"run\":2,\"msg\":\"seconda scrittura àòù\"}";

        BackupFilePlugin.writeToStorage(context, name, first, installMain, 3);
        BackupFilePlugin.writeToStorage(context, name, second, installMain, 3);

        List<String> files = listBackupNames(installMain);
        assertEquals("Expected exactly 1 file for same-day overwrite", 1, files.size());
        assertEquals(name, files.get(0));
        assertEquals(second, readBackupText(name));
    }

    @Test
    public void fourthDayKeepsThreeNewestAndLeavesOtherInstall() throws Exception {
        String otherName = "urban-quest-2026-06-10-" + installOther + ".json";
        String otherPayload = "{\"other\":true}";
        BackupFilePlugin.writeToStorage(context, otherName, otherPayload, installOther, 3);

        String[] days = { "2026-06-11", "2026-06-12", "2026-06-13", "2026-06-14" };
        for (String day : days) {
            String name = "urban-quest-" + day + "-" + installMain + ".json";
            BackupFilePlugin.writeToStorage(context, name, "{\"day\":\"" + day + "\"}", installMain, 3);
        }

        List<String> mainFiles = listBackupNames(installMain);
        assertEquals("Expected 3 newest files to remain", 3, mainFiles.size());
        assertFalse(mainFiles.contains("urban-quest-2026-06-11-" + installMain + ".json"));
        assertTrue(mainFiles.contains("urban-quest-2026-06-12-" + installMain + ".json"));
        assertTrue(mainFiles.contains("urban-quest-2026-06-13-" + installMain + ".json"));
        assertTrue(mainFiles.contains("urban-quest-2026-06-14-" + installMain + ".json"));

        List<String> otherFiles = listBackupNames(installOther);
        assertEquals("Other install file must remain untouched", 1, otherFiles.size());
        assertEquals(otherPayload, readBackupText(otherName));
    }

    @Test
    public void registeredPluginWritesAndRejectsWithErrorCode() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        // Launch real MainActivity and verify BackupFile is registered before super.onCreate (R3/R-7, FIND-128).
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<BackupFilePlugin> pluginRef = new AtomicReference<>();
            AtomicReference<Bridge> bridgeRef = new AtomicReference<>();
            scenario.onActivity(activity -> {
                Bridge bridge = activity.getBridge();
                bridgeRef.set(bridge);
                if (bridge != null) {
                    PluginHandle handle = bridge.getPlugin("BackupFile");
                    if (handle != null && handle.getInstance() instanceof BackupFilePlugin) {
                        pluginRef.set((BackupFilePlugin) handle.getInstance());
                    }
                }
            });
            BackupFilePlugin plugin = pluginRef.get();
            assertNotNull("BackupFilePlugin must be registered in MainActivity", plugin);

            String name = "urban-quest-2026-06-21-" + installMain + ".json";
            String payload = "{\"via\":\"registeredPlugin\"}";

            CountDownLatch writeLatch = new CountDownLatch(1);
            AtomicReference<String> resolvedName = new AtomicReference<>();
            AtomicReference<String> writeErr = new AtomicReference<>();

            JSObject args = new JSObject();
            args.put("name", name);
            args.put("text", payload);
            args.put("install", installMain);
            args.put("keep", 3);

            PluginCall okCall = new PluginCall(
                null,
                "BackupFile",
                "test-ok",
                "write",
                args
            ) {
                @Override
                public void resolve(JSObject data) {
                    resolvedName.set(data.getString("name"));
                    writeLatch.countDown();
                }

                @Override
                public void reject(String msg, String code, Exception ex) {
                    writeErr.set(code + ":" + msg);
                    writeLatch.countDown();
                }
            };
            plugin.write(okCall);
            assertTrue("Plugin write timed out", writeLatch.await(10, TimeUnit.SECONDS));
            assertEquals("Unexpected plugin error: " + writeErr.get(), null, writeErr.get());
            assertEquals(name, resolvedName.get());
            assertEquals(payload, readBackupText(name));

            // Also verify error code propagation through plugin.write (R3/R-7).
            CountDownLatch errLatch = new CountDownLatch(1);
            AtomicReference<String> errCode = new AtomicReference<>();
            JSObject badArgs = new JSObject();
            badArgs.put("name", "../invalid.json");
            badArgs.put("text", "{}");
            badArgs.put("install", installMain);
            badArgs.put("keep", 3);
            PluginCall badCall = new PluginCall(
                null,
                "BackupFile",
                "test-bad",
                "write",
                badArgs
            ) {
                @Override
                public void resolve(JSObject data) {
                    errLatch.countDown();
                }

                @Override
                public void reject(String msg, String code, Exception ex) {
                    errCode.set(code);
                    errLatch.countDown();
                }
            };
            plugin.write(badCall);
            assertTrue("Plugin reject timed out", errLatch.await(10, TimeUnit.SECONDS));
            assertEquals("io", errCode.get());
        }
    }

    @Test
    public void classifyIoErrorDistinguishesSpaceFromIo() {
        assertEquals("space", BackupFilePlugin.classifyIoError(new IOException("write failed: ENOSPC (No space left on device)")));
        assertEquals("space", BackupFilePlugin.classifyIoError(new IOException("No space available")));
        assertEquals("io", BackupFilePlugin.classifyIoError(new IOException("generic disk failure")));
    }

    @Test
    public void writeUsesTempFileOnLegacyAndroid() throws Exception {
        assumeTrue("API 26–28 only", Build.VERSION.SDK_INT <= Build.VERSION_CODES.P);
        File dir = expectedLegacyDir();
        if (!dir.exists()) {
            assertTrue(dir.mkdirs());
        }
        String name = "urban-quest-2026-06-22-" + installMain + ".json";
        String expectedTmp = name + ".tmp";
        AtomicBoolean sawTmp = new AtomicBoolean(false);
        FileObserver observer = new FileObserver(dir.getAbsolutePath(), FileObserver.CREATE | FileObserver.MOVED_FROM) {
            @Override
            public void onEvent(int event, String path) {
                if (expectedTmp.equals(path)) {
                    sawTmp.set(true);
                }
            }
        };
        observer.startWatching();
        try {
            BackupFilePlugin.writeToStorage(context, name, "{\"tmpCheck\":true}", installMain, 3);
        } finally {
            observer.stopWatching();
        }
        assertTrue("Expected temp file " + expectedTmp + " to be used on API 26-28", sawTmp.get());
        assertFalse("Temp file must not remain after write", new File(dir, expectedTmp).exists());
    }

    @Test
    public void staleTempFileCleanedUpOnLegacyAndroid() throws Exception {
        assumeTrue("API 26–28 only", Build.VERSION.SDK_INT <= Build.VERSION_CODES.P);
        File dir = expectedLegacyDir();
        if (!dir.exists()) {
            assertTrue(dir.mkdirs());
        }
        File staleTmp = new File(dir, "urban-quest-2026-06-10-" + installMain + ".json.tmp");
        assertTrue(staleTmp.createNewFile());
        assertTrue(staleTmp.exists());

        BackupFilePlugin.writeToStorage(context, "urban-quest-2026-06-23-" + installMain + ".json", "{\"ok\":true}", installMain, 3);
        assertFalse("Stale .tmp file from earlier crashed write must be removed (R3/R-10)", staleTmp.exists());
    }

    @Test
    public void pendingAndDuplicateFilesReplacedOnApi29() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        String name = "urban-quest-2026-06-24-" + installMain + ".json";
        ContentResolver resolver = context.getContentResolver();
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;

        // Simulate a crashed first write left with IS_PENDING=1 (R3/R-10).
        ContentValues pending = new ContentValues();
        pending.put(MediaStore.Downloads.DISPLAY_NAME, name);
        pending.put(MediaStore.Downloads.MIME_TYPE, "application/json");
        pending.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + EXPECTED_FOLDER_NAME + "/");
        pending.put(MediaStore.Downloads.IS_PENDING, 1);
        assertNotNull(resolver.insert(collection, pending));

        String payload = "{\"recoveredFromPending\":true}";
        String written = BackupFilePlugin.writeToStorage(context, name, payload, installMain, 3);
        assertEquals(name, written);

        List<String> files = listBackupNames(installMain);
        assertEquals("Pending entry must be replaced without creating ' (1).json'", 1, files.size());
        assertEquals(name, files.get(0));
        assertEquals(payload, readBackupText(name));
    }

    @Test
    public void rereadMismatchThrowsIoAndDoesNotPruneOlderFiles() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        String[] oldDays = { "2026-06-11", "2026-06-12", "2026-06-13" };
        for (String day : oldDays) {
            BackupFilePlugin.writeToStorage(
                context,
                "urban-quest-" + day + "-" + installMain + ".json",
                "{\"day\":\"" + day + "\"}",
                installMain,
                3
            );
        }
        assertEquals(3, listBackupNames(installMain).size());

        try {
            BackupFilePlugin.writeMediaStore(
                context,
                "urban-quest-2026-06-14-" + installMain + ".json",
                "{\"day\":\"2026-06-14\"}",
                installMain,
                3,
                (r, u) -> new java.io.ByteArrayInputStream("CORRUPTED".getBytes(StandardCharsets.UTF_8))
            );
            fail("Expected BackupException with code 'io' on re-read mismatch");
        } catch (BackupFilePlugin.BackupException e) {
            assertEquals("io", e.code);
        }

        // Older 3 files MUST still exist because pruning must not run when re-read fails (R3/R-7).
        List<String> after = listBackupNames(installMain);
        assertTrue(after.contains("urban-quest-2026-06-11-" + installMain + ".json"));
        assertTrue(after.contains("urban-quest-2026-06-12-" + installMain + ".json"));
        assertTrue(after.contains("urban-quest-2026-06-13-" + installMain + ".json"));
    }

    @Test
    public void rereadMismatchThrowsIoAndDoesNotPruneOlderFilesOnLegacyAndroid() throws Exception {
        assumeTrue("API 26–28 only", Build.VERSION.SDK_INT <= Build.VERSION_CODES.P);
        String[] oldDays = { "2026-06-11", "2026-06-12", "2026-06-13" };
        for (String day : oldDays) {
            BackupFilePlugin.writeToStorage(
                context,
                "urban-quest-" + day + "-" + installMain + ".json",
                "{\"day\":\"" + day + "\"}",
                installMain,
                3
            );
        }
        assertEquals(3, listBackupNames(installMain).size());

        try {
            BackupFilePlugin.writeDirectFile(
                context,
                "urban-quest-2026-06-14-" + installMain + ".json",
                "{\"day\":\"2026-06-14\"}",
                installMain,
                3,
                f -> new java.io.ByteArrayInputStream("CORRUPTED".getBytes(StandardCharsets.UTF_8))
            );
            fail("Expected BackupException with code 'io' on re-read mismatch");
        } catch (BackupFilePlugin.BackupException e) {
            assertEquals("io", e.code);
        }

        // Older 3 files MUST still exist because pruning must not run when re-read fails (R3/R-7).
        List<String> after = listBackupNames(installMain);
        assertTrue(after.contains("urban-quest-2026-06-11-" + installMain + ".json"));
        assertTrue(after.contains("urban-quest-2026-06-12-" + installMain + ".json"));
        assertTrue(after.contains("urban-quest-2026-06-13-" + installMain + ".json"));
    }

    @Test
    public void noPermissionRequestedOnApi29() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        PackageInfo info = context.getPackageManager().getPackageInfo(
            context.getPackageName(),
            PackageManager.GET_PERMISSIONS
        );
        List<String> requested = info.requestedPermissions != null
            ? Arrays.asList(info.requestedPermissions)
            : new ArrayList<>();
        assertFalse(
            "WRITE_EXTERNAL_STORAGE must have maxSdkVersion=28 and not be requested on API 29+",
            requested.contains(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        );

        String name = "urban-quest-2026-06-20-" + installMain + ".json";
        String payload = "{\"api29\":true}";
        String written = BackupFilePlugin.writeToStorage(context, name, payload, installMain, 3);
        assertEquals(name, written);
        assertEquals(payload, readBackupText(name));
        assertFalse(
            "WRITE_EXTERNAL_STORAGE must not be granted on API 29+",
            context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED
        );
    }

    private String readBackupText(String name) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String[] projection = { MediaStore.Downloads._ID };
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " = ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " = ?";
            String[] args = { name, Environment.DIRECTORY_DOWNLOADS + "/" + EXPECTED_FOLDER_NAME + "/" };
            try (Cursor cursor = resolver.query(collection, projection, selection, args, null)) {
                assertTrue("Expected file in MediaStore: " + name, cursor != null && cursor.moveToFirst());
                long id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID));
                Uri uri = ContentUris.withAppendedId(collection, id);
                try (InputStream in = resolver.openInputStream(uri)) {
                    return readAllUtf8(in);
                }
            }
        }
        File f = new File(expectedLegacyDir(), name);
        assertTrue("Expected legacy file: " + f.getAbsolutePath(), f.exists());
        try (FileInputStream fis = new FileInputStream(f)) {
            return readAllUtf8(fis);
        }
    }

    private List<String> listBackupNames(String install) {
        List<String> names = new ArrayList<>();
        String suffix = "-" + install;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.setIncludePending(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
            String[] projection = { MediaStore.Downloads.DISPLAY_NAME };
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " = ?";
            String[] args = {
                "urban-quest-%" + suffix + "%",
                Environment.DIRECTORY_DOWNLOADS + "/" + EXPECTED_FOLDER_NAME + "/"
            };
            try (Cursor cursor = resolver.query(collection, projection, selection, args, null)) {
                if (cursor != null) {
                    int col = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME);
                    while (cursor.moveToNext()) {
                        names.add(cursor.getString(col));
                    }
                }
            }
            return names;
        }
        File dir = expectedLegacyDir();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().startsWith("urban-quest-") && f.getName().contains(suffix)) {
                    names.add(f.getName());
                }
            }
        }
        return names;
    }

    private void cleanupInstall(String install) {
        String suffix = "-" + install;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.setIncludePending(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " = ?";
            String[] args = {
                "urban-quest-%" + suffix + "%",
                Environment.DIRECTORY_DOWNLOADS + "/" + EXPECTED_FOLDER_NAME + "/"
            };
            resolver.delete(collection, selection, args);
            return;
        }
        File dir = expectedLegacyDir();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().startsWith("urban-quest-") && f.getName().contains(suffix)) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
    }

    private static String readAllUtf8(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
