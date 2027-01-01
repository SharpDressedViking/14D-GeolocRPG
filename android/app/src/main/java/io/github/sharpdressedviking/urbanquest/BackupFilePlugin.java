package io.github.sharpdressedviking.urbanquest;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * External daily backup file plugin writing to Download/Urban Quest (DES-30).
 * - Android 10+ (API >= 29): MediaStore.Downloads, no runtime permission needed.
 * - Android 8–9 (API 26–28): direct file write with WRITE_EXTERNAL_STORAGE.
 */
@CapacitorPlugin(
    name = "BackupFile",
    permissions = {
        @Permission(
            alias = BackupFilePlugin.STORAGE_ALIAS,
            strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }
        )
    }
)
public class BackupFilePlugin extends Plugin {

    static final String STORAGE_ALIAS = "storage";
    public static final String FOLDER_NAME = "Urban Quest";
    private static final String MIME_JSON = "application/json";
    private static final String FILE_PREFIX = "urban-quest-";
    private static final String FILE_EXT = ".json";

    public static final class BackupException extends Exception {
        public final String code;

        public BackupException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
        }

        public BackupException(String code, String message) {
            this(code, message, null);
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject res = new JSObject();
        res.put("permission", resolvePermissionString());
        call.resolve(res);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            JSObject res = new JSObject();
            res.put("permission", "granted");
            call.resolve(res);
            return;
        }
        if (getPermissionState(STORAGE_ALIAS) == PermissionState.GRANTED) {
            JSObject res = new JSObject();
            res.put("permission", "granted");
            call.resolve(res);
            return;
        }
        requestPermissionForAlias(STORAGE_ALIAS, call, "storagePermsCallback");
    }

    @PermissionCallback
    private void storagePermsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("permission", resolvePermissionString());
        call.resolve(res);
    }

    @PluginMethod
    public void write(PluginCall call) {
        String name = call.getString("name");
        String text = call.getString("text");
        String install = call.getString("install");
        int keep = call.getInt("keep", 3);
        try {
            String written = writeToStorage(getContext(), name, text, install, keep);
            JSObject res = new JSObject();
            res.put("name", written);
            call.resolve(res);
        } catch (BackupException e) {
            call.reject(e.getMessage(), e.code, e);
        }
    }

    private String resolvePermissionString() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return "granted";
        }
        PermissionState state = getPermissionState(STORAGE_ALIAS);
        if (state == PermissionState.GRANTED) {
            return "granted";
        }
        if (state == PermissionState.DENIED) {
            return "denied";
        }
        return "prompt";
    }

    public static String writeToStorage(Context context, String name, String text, String install, int keep)
        throws BackupException {
        if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\")) {
            throw new BackupException("io", "Invalid backup file name");
        }
        if (text == null) {
            throw new BackupException("io", "Missing backup text");
        }
        if (install == null || install.isEmpty()) {
            throw new BackupException("io", "Missing install id");
        }
        if (keep < 1) {
            keep = 1;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return writeMediaStore(context, name, text, install, keep);
        }
        return writeDirectFile(context, name, text, install, keep);
    }

    private static boolean hasLegacyWritePermission(Context context) {
        return (
            ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
            PackageManager.PERMISSION_GRANTED
        );
    }

    private static String stripExtension(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    private static Pattern installFilePattern(String install) {
        return Pattern.compile(
            "^" + Pattern.quote(FILE_PREFIX) + "\\d{4}-\\d{2}-\\d{2}-" + Pattern.quote(install) +
            "(?: \\(\\d+\\))?" + Pattern.quote(FILE_EXT) + "$"
        );
    }

    private static Pattern installTempFilePattern(String install) {
        return Pattern.compile(
            "^" + Pattern.quote(FILE_PREFIX) + "\\d{4}-\\d{2}-\\d{2}-" + Pattern.quote(install) +
            Pattern.quote(FILE_EXT + ".tmp") + "$"
        );
    }

    static String classifyIoError(IOException e) {
        String msg = e.getMessage();
        if (msg != null) {
            String lower = msg.toLowerCase(Locale.ROOT);
            if (lower.contains("enospc") || lower.contains("no space")) {
                return "space";
            }
        }
        return "io";
    }

    private static String readAllUtf8(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    @FunctionalInterface
    interface InputOpener {
        InputStream open(ContentResolver resolver, Uri uri) throws IOException;
    }

    private static String writeMediaStore(Context context, String name, String text, String install, int keep)
        throws BackupException {
        return writeMediaStore(context, name, text, install, keep, ContentResolver::openInputStream);
    }

    static String writeMediaStore(Context context, String name, String text, String install, int keep, InputOpener opener)
        throws BackupException {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            throw new BackupException("io", "MediaStore.Downloads requires API 29+");
        }
        ContentResolver resolver = context.getContentResolver();
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        Uri queryCollection = MediaStore.setIncludePending(collection);
        String relativePath = Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER_NAME + "/";
        String basePrefix = stripExtension(name);
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);

        Uri targetUri = null;
        boolean newlyInserted = false;
        String writtenName = name;
        try {
            // Find existing entry owned by this app (including pending rows from a crashed write)
            // whose DISPLAY_NAME starts with name without extension.
            List<NamedUri> existingMatches = new ArrayList<>();
            String[] projection = new String[] {
                MediaStore.Downloads._ID,
                MediaStore.Downloads.DISPLAY_NAME
            };
            String selection =
                MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
                MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] selectionArgs = new String[] {
                basePrefix + "%",
                Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER_NAME + "%"
            };
            try (Cursor cursor = resolver.query(queryCollection, projection, selection, selectionArgs, null)) {
                if (cursor != null) {
                    int idCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID);
                    int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME);
                    while (cursor.moveToNext()) {
                        String displayName = cursor.getString(nameCol);
                        if (displayName != null && displayName.startsWith(basePrefix)) {
                            long id = cursor.getLong(idCol);
                            existingMatches.add(new NamedUri(displayName, ContentUris.withAppendedId(collection, id)));
                        }
                    }
                }
            }

            if (!existingMatches.isEmpty()) {
                // Prefer exact name without duplicate " (1)" suffix; delete extras.
                Collections.sort(existingMatches, (a, b) -> {
                    boolean aExact = name.equals(a.name);
                    boolean bExact = name.equals(b.name);
                    if (aExact != bExact) return aExact ? -1 : 1;
                    return b.name.compareTo(a.name);
                });
                targetUri = existingMatches.get(0).uri;
                writtenName = existingMatches.get(0).name;
                for (int i = 1; i < existingMatches.size(); i++) {
                    resolver.delete(existingMatches.get(i).uri, null, null);
                }
                try (OutputStream out = resolver.openOutputStream(targetUri, "wt")) {
                    if (out == null) {
                        throw new BackupException("io", "Failed to open existing backup file for writing");
                    }
                    out.write(bytes);
                    out.flush();
                }
                ContentValues doneValues = new ContentValues();
                doneValues.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(targetUri, doneValues, null, null);
            } else {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, MIME_JSON);
                values.put(MediaStore.Downloads.RELATIVE_PATH, relativePath);
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                targetUri = resolver.insert(collection, values);
                if (targetUri == null) {
                    throw new BackupException("io", "Failed to create backup entry in MediaStore");
                }
                newlyInserted = true;
                try (OutputStream out = resolver.openOutputStream(targetUri, "w")) {
                    if (out == null) {
                        throw new BackupException("io", "Failed to open new backup file for writing");
                    }
                    out.write(bytes);
                    out.flush();
                }
                ContentValues doneValues = new ContentValues();
                doneValues.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(targetUri, doneValues, null, null);
            }

            // Re-read and verify exact equality before pruning older files.
            String readBack;
            try (InputStream in = opener.open(resolver, targetUri)) {
                if (in == null) {
                    throw new BackupException("io", "Failed to re-read backup file");
                }
                readBack = readAllUtf8(in);
            }
            if (!text.equals(readBack)) {
                throw new BackupException("io", "Backup verification mismatch");
            }

            pruneMediaStore(resolver, collection, install, keep);
            return writtenName;
        } catch (BackupException e) {
            if (newlyInserted && targetUri != null) {
                try {
                    resolver.delete(targetUri, null, null);
                } catch (Exception ignored) {
                    /* ignore cleanup error */
                }
            }
            throw e;
        } catch (SecurityException e) {
            if (newlyInserted && targetUri != null) {
                try {
                    resolver.delete(targetUri, null, null);
                } catch (Exception ignored) {
                    /* ignore cleanup error */
                }
            }
            throw new BackupException("permission", e.getMessage(), e);
        } catch (IOException e) {
            if (newlyInserted && targetUri != null) {
                try {
                    resolver.delete(targetUri, null, null);
                } catch (Exception ignored) {
                    /* ignore cleanup error */
                }
            }
            throw new BackupException(classifyIoError(e), e.getMessage(), e);
        }
    }

    private static void pruneMediaStore(ContentResolver resolver, Uri collection, String install, int keep) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return;
        }
        Uri queryCollection = MediaStore.setIncludePending(collection);
        Pattern pattern = installFilePattern(install);
        String[] projection = new String[] {
            MediaStore.Downloads._ID,
            MediaStore.Downloads.DISPLAY_NAME
        };
        String selection =
            MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND " +
            MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
        String[] selectionArgs = new String[] {
            FILE_PREFIX + "%-" + install + "%",
            Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER_NAME + "%"
        };
        List<NamedUri> entries = new ArrayList<>();
        try (Cursor cursor = resolver.query(queryCollection, projection, selection, selectionArgs, null)) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID);
                int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME);
                while (cursor.moveToNext()) {
                    String displayName = cursor.getString(nameCol);
                    if (displayName != null && pattern.matcher(displayName).matches()) {
                        long id = cursor.getLong(idCol);
                        entries.add(new NamedUri(displayName, ContentUris.withAppendedId(collection, id)));
                    }
                }
            }
        }
        Collections.sort(entries, (a, b) -> b.name.compareTo(a.name));
        for (int i = keep; i < entries.size(); i++) {
            resolver.delete(entries.get(i).uri, null, null);
        }
    }

    private static final class NamedUri {
        final String name;
        final Uri uri;

        NamedUri(String name, Uri uri) {
            this.name = name;
            this.uri = uri;
        }
    }

    public static File getLegacyBackupDir() {
        File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        return new File(downloads, FOLDER_NAME);
    }

    @FunctionalInterface
    interface FileInputOpener {
        InputStream open(File file) throws IOException;
    }

    private static String writeDirectFile(Context context, String name, String text, String install, int keep)
        throws BackupException {
        return writeDirectFile(context, name, text, install, keep, FileInputStream::new);
    }

    static String writeDirectFile(Context context, String name, String text, String install, int keep, FileInputOpener opener)
        throws BackupException {
        if (!hasLegacyWritePermission(context)) {
            throw new BackupException("permission", "WRITE_EXTERNAL_STORAGE permission denied");
        }
        File dir = getLegacyBackupDir();
        if (!dir.exists() && !dir.mkdirs()) {
            throw new BackupException("io", "Failed to create backup directory: " + dir.getAbsolutePath());
        }
        File target = new File(dir, name);
        File tmp = new File(dir, name + ".tmp");
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);

        try {
            try (FileOutputStream fos = new FileOutputStream(tmp, false)) {
                fos.write(bytes);
                fos.flush();
                fos.getFD().sync();
            }
            if (!tmp.renameTo(target)) {
                if (target.exists() && !target.delete()) {
                    throw new BackupException("io", "Failed to replace existing backup file");
                }
                if (!tmp.renameTo(target)) {
                    throw new BackupException("io", "Failed to move temporary backup file into place");
                }
            }

            // Re-read and verify exact equality before pruning older files.
            String readBack;
            try (InputStream fis = opener.open(target)) {
                if (fis == null) {
                    throw new BackupException("io", "Failed to re-read backup file");
                }
                readBack = readAllUtf8(fis);
            }
            if (!text.equals(readBack)) {
                throw new BackupException("io", "Backup verification mismatch");
            }

            pruneDirectFiles(dir, install, keep);
            return name;
        } catch (BackupException e) {
            if (tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
            throw e;
        } catch (SecurityException e) {
            if (tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
            throw new BackupException("permission", e.getMessage(), e);
        } catch (IOException e) {
            if (tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
            throw new BackupException(classifyIoError(e), e.getMessage(), e);
        }
    }

    private static void pruneDirectFiles(File dir, String install, int keep) {
        Pattern pattern = installFilePattern(install);
        Pattern tempPattern = installTempFilePattern(install);
        File[] files = dir.listFiles();
        if (files == null) {
            return;
        }
        List<File> matching = new ArrayList<>();
        for (File file : files) {
            if (!file.isFile()) continue;
            if (tempPattern.matcher(file.getName()).matches()) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
                continue;
            }
            if (pattern.matcher(file.getName()).matches()) {
                matching.add(file);
            }
        }
        Collections.sort(matching, (a, b) -> b.getName().compareTo(a.getName()));
        for (int i = keep; i < matching.size(); i++) {
            //noinspection ResultOfMethodCallIgnored
            matching.get(i).delete();
        }
    }
}
