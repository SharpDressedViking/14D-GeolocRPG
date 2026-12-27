package io.github.sharpdressedviking.urbanquest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumented tests for BackupFilePlugin covering DES-72 on API 26 and API 29.
 */
@RunWith(AndroidJUnit4.class)
public class BackupFilePluginTest {

    private Context context;
    private String installMain;
    private String installOther;

    @Before
    public void setUp() {
        context = ApplicationProvider.getApplicationContext();
        installMain = "t" + (Build.VERSION.SDK_INT) + "a1b";
        installOther = "t" + (Build.VERSION.SDK_INT) + "oth";
        cleanupInstall(installMain);
        cleanupInstall(installOther);
    }

    @After
    public void tearDown() {
        cleanupInstall(installMain);
        cleanupInstall(installOther);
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
    public void noPermissionRequestedOnApi29() throws Exception {
        assumeTrue("API 29+ only", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        String name = "urban-quest-2026-06-20-" + installMain + ".json";
        String payload = "{\"api29\":true}";
        String written = BackupFilePlugin.writeToStorage(context, name, payload, installMain, 3);
        assertEquals(name, written);
        assertEquals(payload, readBackupText(name));
        assertFalse(
            "WRITE_EXTERNAL_STORAGE must not be granted on API 29+",
            context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == android.content.pm.PackageManager.PERMISSION_GRANTED
        );
    }

    private String readBackupText(String name) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String[] projection = { MediaStore.Downloads._ID };
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " = ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] args = { name, Environment.DIRECTORY_DOWNLOADS + "/" + BackupFilePlugin.FOLDER_NAME + "%" };
            try (Cursor cursor = resolver.query(collection, projection, selection, args, null)) {
                assertTrue("Expected file in MediaStore: " + name, cursor != null && cursor.moveToFirst());
                long id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID));
                Uri uri = ContentUris.withAppendedId(collection, id);
                try (InputStream in = resolver.openInputStream(uri)) {
                    return readAllUtf8(in);
                }
            }
        }
        File f = new File(BackupFilePlugin.getLegacyBackupDir(), name);
        assertTrue("Expected legacy file: " + f.getAbsolutePath(), f.exists());
        try (FileInputStream fis = new FileInputStream(f)) {
            return readAllUtf8(fis);
        }
    }

    private List<String> listBackupNames(String install) {
        List<String> names = new ArrayList<>();
        String suffix = "-" + install + ".json";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String[] projection = { MediaStore.Downloads.DISPLAY_NAME };
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] args = {
                "urban-quest-%" + suffix,
                Environment.DIRECTORY_DOWNLOADS + "/" + BackupFilePlugin.FOLDER_NAME + "%"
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
        File dir = BackupFilePlugin.getLegacyBackupDir();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().startsWith("urban-quest-") && f.getName().endsWith(suffix)) {
                    names.add(f.getName());
                }
            }
        }
        return names;
    }

    private void cleanupInstall(String install) {
        String suffix = "-" + install + ".json";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] args = {
                "urban-quest-%" + suffix,
                Environment.DIRECTORY_DOWNLOADS + "/" + BackupFilePlugin.FOLDER_NAME + "%"
            };
            resolver.delete(collection, selection, args);
            return;
        }
        File dir = BackupFilePlugin.getLegacyBackupDir();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().startsWith("urban-quest-") && f.getName().endsWith(suffix)) {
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
