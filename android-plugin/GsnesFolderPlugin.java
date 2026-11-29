package com.gsnes.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

@CapacitorPlugin(
    name = "GsnesFolder",
    permissions = {
        @Permission(
            alias = "storage",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        )
    }
)
public class GsnesFolderPlugin extends Plugin {
    private static final String PREFS = "gsnes_folder_prefs";
    private static final String KEY_URI = "tree_uri";

    private Uri getSavedTreeUri() {
        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String s = sp.getString(KEY_URI, null);
        return s != null ? Uri.parse(s) : null;
    }

    private File getPersistentDataDir() {
        File base = getContext().getExternalFilesDir("GSNES");
        if (base == null) base = new File(getContext().getFilesDir(), "GSNES");
        if (!base.exists()) base.mkdirs();
        return base;
    }

    private String sanitizeKey(String key) {
        return key.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private DocumentFile getSafBackupDir(boolean create) {
        Uri treeUri = getSavedTreeUri();
        if (treeUri == null) return null;
        try {
            DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
            if (root == null || !root.isDirectory()) return null;
            DocumentFile sub = root.findFile("GSNES_Data");
            if (sub == null && create) sub = root.createDirectory("GSNES_Data");
            return sub;
        } catch (Exception ignored) {
            return null;
        }
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        call.resolve();
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(act::finishAndRemoveTask);
        }
    }

    @PluginMethod
    public void getStorageInfo(PluginCall call) {
        File dir = getPersistentDataDir();
        Uri treeUri = getSavedTreeUri();
        JSObject ret = new JSObject();
        ret.put("dataPath", dir.getAbsolutePath());
        ret.put("hasFolder", treeUri != null);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStoragePermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("dataPath", getPersistentDataDir().getAbsolutePath());
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("storage", call, "onStoragePermResult");
    }

    @PermissionCallback
    private void onStoragePermResult(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", true);
        ret.put("dataPath", getPersistentDataDir().getAbsolutePath());
        call.resolve(ret);
    }

    // Save to BOTH persistent app dir AND user-visible SAF folder (survives even full APK uninstall!)
    @PluginMethod
    public void saveAppData(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("Chave ou valor ausente.");
            return;
        }
        String safe = sanitizeKey(key);
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        try {
            File target = new File(getPersistentDataDir(), safe);
            try (FileOutputStream fos = new FileOutputStream(target)) {
                fos.write(bytes);
            }
            // Mirror into user-visible SAF folder/GSNES_Data if linked
            DocumentFile safDir = getSafBackupDir(true);
            if (safDir != null) {
                try {
                    DocumentFile ex = safDir.findFile(safe);
                    DocumentFile df = ex != null ? ex : safDir.createFile("application/json", safe);
                    if (df != null) {
                        try (OutputStream os = getContext().getContentResolver().openOutputStream(df.getUri(), "wt")) {
                            if (os != null) os.write(bytes);
                        }
                    }
                } catch (Exception ignored) {}
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", target.getAbsolutePath());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao salvar dados persistentes: " + e.getMessage());
        }
    }

    @PluginMethod
    public void loadAppData(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("Chave ausente.");
            return;
        }
        String safe = sanitizeKey(key);
        try {
            File target = new File(getPersistentDataDir(), safe);
            if (target.exists()) {
                try (FileInputStream fis = new FileInputStream(target);
                     ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = fis.read(buf)) > 0) out.write(buf, 0, n);
                    JSObject ret = new JSObject();
                    ret.put("value", out.toString("UTF-8"));
                    call.resolve(ret);
                    return;
                }
            }
            // Fallback: restore from user-visible SAF folder/GSNES_Data after a fresh reinstall!
            DocumentFile safDir = getSafBackupDir(false);
            if (safDir != null) {
                DocumentFile df = safDir.findFile(safe);
                if (df != null && df.isFile()) {
                    try (InputStream in = getContext().getContentResolver().openInputStream(df.getUri());
                         ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        if (in != null) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                            JSObject ret = new JSObject();
                            ret.put("value", out.toString("UTF-8"));
                            call.resolve(ret);
                            return;
                        }
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("value", (Object) null);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao carregar dados persistentes: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION |
                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Seleção de pasta cancelada.");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("URI da pasta inválida.");
            return;
        }
        int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, flags);
        } catch (Exception ignored) {}

        SharedPreferences sp = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit().putString(KEY_URI, uri.toString()).apply();

        DocumentFile dir = DocumentFile.fromTreeUri(getContext(), uri);
        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        ret.put("name", dir != null && dir.getName() != null ? dir.getName() : "Jogos SNES");
        call.resolve(ret);
    }

    @PluginMethod
    public void listRoms(PluginCall call) {
        Uri treeUri = getSavedTreeUri();
        if (treeUri == null) {
            JSObject empty = new JSObject();
            empty.put("files", new JSArray());
            call.resolve(empty);
            return;
        }
        DocumentFile dir = DocumentFile.fromTreeUri(getContext(), treeUri);
        JSArray arr = new JSArray();
        if (dir != null && dir.isDirectory()) {
            for (DocumentFile f : dir.listFiles()) {
                if (!f.isFile() || f.getName() == null) continue;
                String lower = f.getName().toLowerCase(Locale.ROOT);
                if (lower.endsWith(".sfc") || lower.endsWith(".smc") || lower.endsWith(".zip") || lower.endsWith(".fig") || lower.endsWith(".swc")) {
                    JSObject item = new JSObject();
                    item.put("name", f.getName());
                    item.put("uri", f.getUri().toString());
                    arr.put(item);
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void readRom(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) { call.reject("URI ausente."); return; }
        try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (in == null) { call.reject("Não foi possível abrir o arquivo."); return; }
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            JSObject ret = new JSObject();
            ret.put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao ler ROM: " + e.getMessage());
        }
    }

    @PluginMethod
    public void writeRom(PluginCall call) {
        Uri treeUri = getSavedTreeUri();
        String name = call.getString("name");
        String b64 = call.getString("base64");
        if (treeUri == null || name == null || b64 == null) {
            call.reject("Pasta não configurada ou dados inválidos.");
            return;
        }
        try {
            DocumentFile dir = DocumentFile.fromTreeUri(getContext(), treeUri);
            if (dir == null) { call.reject("Pasta indisponível."); return; }
            DocumentFile existing = dir.findFile(name);
            DocumentFile target = existing != null ? existing : dir.createFile("application/octet-stream", name);
            if (target == null) { call.reject("Não foi possível criar arquivo na pasta."); return; }
            byte[] data = Base64.decode(b64, Base64.DEFAULT);
            try (OutputStream os = getContext().getContentResolver().openOutputStream(target.getUri(), "wt")) {
                if (os == null) { call.reject("Falha ao abrir escrita."); return; }
                os.write(data);
            }
            JSObject ret = new JSObject();
            ret.put("uri", target.getUri().toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao salvar ROM na pasta: " + e.getMessage());
        }
    }
}
