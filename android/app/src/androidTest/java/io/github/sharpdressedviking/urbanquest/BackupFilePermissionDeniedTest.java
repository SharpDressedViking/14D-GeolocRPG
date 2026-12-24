package io.github.sharpdressedviking.urbanquest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.File;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Verifies DES-72 permission-denied row on API 26 (requires WRITE_EXTERNAL_STORAGE revoked).
 */
@RunWith(AndroidJUnit4.class)
public class BackupFilePermissionDeniedTest {

    @Test
    public void permissionDeniedThrowsPermissionAndWritesNoFile() {
        assumeTrue("API 26–28 only", Build.VERSION.SDK_INT <= Build.VERSION_CODES.P);
        Context context = ApplicationProvider.getApplicationContext();
        int state = ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE);
        assumeTrue("Run with WRITE_EXTERNAL_STORAGE revoked", state != PackageManager.PERMISSION_GRANTED);

        String install = "deny26";
        String name = "urban-quest-2026-06-25-" + install + ".json";
        File target = new File(BackupFilePlugin.getLegacyBackupDir(), name);
        try {
            BackupFilePlugin.writeToStorage(context, name, "{\"shouldFail\":true}", install, 3);
            fail("Expected BackupException with code 'permission'");
        } catch (BackupFilePlugin.BackupException e) {
            assertEquals("permission", e.code);
        }
        assertFalse("No file must be created when permission is denied", target.exists());
    }
}
