package com.nepsesathi.debug;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import org.json.JSONArray;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String URL = "https://" + HOST + "/index.html";
    private static final int OPEN = 100, SAVE = 101, FOLDER = 102, SAVE_EXCEL = 103;
    private static final Set<String> ALLOWED = new HashSet<>(Arrays.asList(
            HOST, "api.github.com", "raw.githubusercontent.com", "fonts.googleapis.com", "fonts.gstatic.com", "cdn.jsdelivr.net"));
    private WebView web;
    private ValueCallback<Uri[]> upload;
    private String pendingBackup;
    private String pendingExcelPath;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) { pendingBackup = state.getString("pendingBackup"); pendingExcelPath = state.getString("pendingExcelPath"); }
        web = new WebView(this);
        setContentView(web, new ViewGroup.LayoutParams(-1, -1));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Android's document picker returns content:// URIs.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new BackupBridge(), "NepseAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                        && ("/index.html".equals(uri.getPath()) || "/charts.html".equals(uri.getPath()) || "/technical-analysis.html".equals(uri.getPath()))) return false;
                if ("https".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!"https".equals(uri.getScheme()) || !ALLOWED.contains(uri.getHost())) return blocked();
                if (HOST.equals(uri.getHost())) {
                    String path = uri.getPath();
                    if (!"/index.html".equals(path) && !"/charts.html".equals(path) && !"/technical-analysis.html".equals(path)) return blocked();
                    String asset = path.substring(1);
                    try (InputStream input = getAssets().open(asset)) {
                        byte[] bytes = new byte[input.available()];
                        int offset = 0, n;
                        while (offset < bytes.length && (n = input.read(bytes, offset, bytes.length - offset)) > 0) offset += n;
                        String html = new String(bytes, 0, offset, StandardCharsets.UTF_8);
                        String csp = "/charts.html".equals(path)
                                ? "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; img-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'\">"
                                : "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src https://api.github.com https://raw.githubusercontent.com; img-src data:; frame-src 'self'; base-uri 'none'; form-action 'none'\">";
                        html = html.replace("<head>", "<head>" + csp);
                        return new WebResourceResponse("text/html", "UTF-8", new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                    } catch (Exception e) { return blocked(); }
                }
                return null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setPositiveButton(android.R.string.ok, (d,w)->result.confirm()).setOnCancelListener(d->result.cancel()).show(); return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setPositiveButton(android.R.string.ok,(d,w)->result.confirm()).setNegativeButton(android.R.string.cancel,(d,w)->result.cancel()).setOnCancelListener(d->result.cancel()).show(); return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                EditText input = new EditText(MainActivity.this); input.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setView(input).setPositiveButton(android.R.string.ok,(d,w)->result.confirm(input.getText().toString())).setNegativeButton(android.R.string.cancel,(d,w)->result.cancel()).setOnCancelListener(d->result.cancel()).show(); return true;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (upload != null) upload.onReceiveValue(null);
                upload = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { startActivityForResult(intent, OPEN); return true; }
                catch (Exception e) { upload = null; return false; }
            }
        });
        web.loadUrl(URL);
    }
    private static String hexDigest(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) result.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
        return result.toString();
    }
    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
    }
    private final class BackupBridge {
        @JavascriptInterface public void shareWatchlist(String text) {
            if (text == null || text.length() > 2000 || text.indexOf('\n') >= 0) return;
            main.post(() -> {
                if (!URL.equals(web.getUrl())) return;
                Intent share = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
                try { startActivity(Intent.createChooser(share, "Share watchlist")); }
                catch (Exception e) { Toast.makeText(MainActivity.this, "Unable to share", Toast.LENGTH_SHORT).show(); }
            });
        }
        @JavascriptInterface public void chooseBackupFolder() {
            main.post(() -> {
                if (!URL.equals(web.getUrl())) return;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try { startActivityForResult(intent, FOLDER); }
                catch (Exception e) { Toast.makeText(MainActivity.this, "Folder picker unavailable", Toast.LENGTH_LONG).show(); }
            });
        }
        @JavascriptInterface public void clearBackupFolder() {
            getPreferences(MODE_PRIVATE).edit().remove("autoFolder").apply();
        }
        @JavascriptInterface public synchronized String writeAutomaticBackup(String name, String json) {
            try {
                if (json == null || !"nepse-sathi".equals(new JSONObject(json).optString("app"))) throw new IllegalArgumentException("Invalid backup");
                return writeAutomaticBytes(name, json.getBytes(StandardCharsets.UTF_8), false);
            } catch (Exception e) { return backupError(e); }
        }
        @JavascriptInterface public synchronized String writeAutomaticWorkbook(String name, String encoded) {
            try {
                if (encoded == null || encoded.length() > 45_000_000) throw new IllegalArgumentException("Workbook too large");
                return writeAutomaticBytes(name, Base64.decode(encoded, Base64.DEFAULT), true);
            } catch (Exception e) { return backupError(e); }
        }
        private String backupError(Exception error) {
            try { return new JSONObject().put("ok", false).put("error", error.getMessage() == null ? "Backup failed" : error.getMessage()).toString(); }
            catch (Exception ignored) { return "{\"ok\":false}"; }
        }
        private String writeAutomaticBytes(String name, byte[] bytes, boolean excel) {
            try {
                if (name == null || !name.matches("nepse-sathi-auto-[0-9]{8}T[0-9]{9}Z-[a-f0-9]{16}\\." + (excel ? "xlsx" : "json"))) throw new IllegalArgumentException("Invalid backup name");
                if (bytes.length > 33_554_432) throw new IllegalArgumentException("Backup exceeds size limit");
                String saved = getPreferences(MODE_PRIVATE).getString("autoFolder", null);
                if (saved == null) throw new IllegalStateException("Choose a backup folder first");
                Uri tree = Uri.parse(saved);
                Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
                Uri created = DocumentsContract.createDocument(getContentResolver(), parent, excel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/json", name);
                if (created == null) throw new IllegalStateException("Could not create backup");
                try (OutputStream out = getContentResolver().openOutputStream(created, "w")) {
                    if (out == null) throw new IllegalStateException("Cannot write backup");
                    out.write(bytes);
                } catch (Exception error) {
                    try { DocumentsContract.deleteDocument(getContentResolver(), created); } catch (Exception ignored) { }
                    throw error;
                }
                // Only URIs created by this app in this selected folder are eligible for removal.
                String key = "autoOwned:" + saved;
                JSONArray prior = new JSONArray(getPreferences(MODE_PRIVATE).getString(key, "[]"));
                prior.put(new JSONObject().put("uri", created.toString()).put("format", excel ? "xlsx" : "json").put("sha256", hexDigest(MessageDigest.getInstance("SHA-256").digest(bytes))));
                // Persist ownership before pruning; on failure, an orphan is safer than deleting user files.
                if (!getPreferences(MODE_PRIVATE).edit().putString(key, prior.toString()).commit()) throw new IllegalStateException("Could not record backup ownership");
                JSONArray keep = new JSONArray();
                int jsonCount = 0, excelCount = 0;
                for (int i = 0; i < prior.length(); i++) {
                    JSONObject entry = prior.optJSONObject(i);
                    if (entry != null && "xlsx".equals(entry.optString("format"))) excelCount++; else jsonCount++;
                }
                for (int i = 0; i < prior.length(); i++) {
                    JSONObject entry = prior.optJSONObject(i);
                    boolean oldExcel = entry != null && "xlsx".equals(entry.optString("format"));
                    if (entry != null && (oldExcel ? excelCount : jsonCount) > 45) {
                        try {
                            Uri oldUri = Uri.parse(entry.getString("uri"));
                            MessageDigest digest = MessageDigest.getInstance("SHA-256");
                            try (InputStream input = getContentResolver().openInputStream(oldUri)) {
                                if (input == null) throw new IllegalStateException("Cannot read old backup");
                                byte[] buffer = new byte[8192]; int count;
                                while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
                            }
                            if (!hexDigest(digest.digest()).equals(entry.getString("sha256"))) { if (oldExcel) excelCount--; else jsonCount--; continue; }
                            if (DocumentsContract.deleteDocument(getContentResolver(), oldUri)) { if (oldExcel) excelCount--; else jsonCount--; continue; }
                        } catch (Exception ignored) { }
                    }
                    keep.put(prior.get(i));
                }
                getPreferences(MODE_PRIVATE).edit().putString(key, keep.toString()).commit();
                return new JSONObject().put("ok", true).toString();
            } catch (Exception error) { return backupError(error); }
        }
        @JavascriptInterface public void saveExcelBackup(String name, String encoded) {
            if (name == null || !name.matches("nepse-sathi-backup-[0-9TZ-]+\\.xlsx") || encoded == null || encoded.length() > 45_000_000) return;
            try {
                byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                if (bytes.length > 33_554_432) throw new IllegalArgumentException("Workbook too large");
                File file = File.createTempFile("nepse-excel-", ".xlsx", getCacheDir());
                try (OutputStream out = new FileOutputStream(file)) { out.write(bytes); }
                main.post(() -> {
                    if (!URL.equals(web.getUrl()) || pendingExcelPath != null) { file.delete(); return; }
                    pendingExcelPath = file.getAbsolutePath();
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").putExtra(Intent.EXTRA_TITLE, name);
                    try { startActivityForResult(intent, SAVE_EXCEL); }
                    catch (Exception e) { file.delete(); pendingExcelPath = null; Toast.makeText(MainActivity.this, "Unable to open file picker", Toast.LENGTH_LONG).show(); }
                });
            } catch (Exception e) { main.post(() -> Toast.makeText(MainActivity.this, "Could not prepare workbook", Toast.LENGTH_LONG).show()); }
        }
        @JavascriptInterface public void saveBackup(String json) {
            if (json == null || json.length() > 2_000_000) return;
            try { if (!"nepse-sathi".equals(new JSONObject(json).optString("app"))) return; }
            catch (Exception e) { return; }
            main.post(() -> {
                if (!URL.equals(web.getUrl()) || pendingBackup != null) return;
                pendingBackup = json;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE, "nepse-sathi-backup.json");
                try { startActivityForResult(intent, SAVE); }
                catch (Exception e) { pendingBackup = null; Toast.makeText(MainActivity.this, "Unable to open file picker", Toast.LENGTH_LONG).show(); }
            });
        }
    }
    @Override protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (pendingBackup != null) outState.putString("pendingBackup", pendingBackup);
        if (pendingExcelPath != null) outState.putString("pendingExcelPath", pendingExcelPath);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == OPEN && upload != null) { upload.onReceiveValue(uri == null ? null : new Uri[]{uri}); upload = null; }
        if (request == FOLDER) {
            boolean chosen = false;
            if (uri != null) {
                try {
                    int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    if ((flags & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == 0) throw new IllegalStateException("Write access required");
                    getContentResolver().takePersistableUriPermission(uri, flags);
                    getPreferences(MODE_PRIVATE).edit().putString("autoFolder", uri.toString()).commit();
                    chosen = true;
                } catch (Exception e) { Toast.makeText(this, "Unable to retain folder permission", Toast.LENGTH_LONG).show(); }
            }
            web.evaluateJavascript("typeof autoBackup !== 'undefined' && autoBackup.folderChosen(" + (chosen ? "true" : "false") + ")", null);
        }
        if (request == SAVE_EXCEL && pendingExcelPath != null) {
            File file = new File(pendingExcelPath);
            if (uri != null) {
                try (InputStream input = new FileInputStream(file); OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("No output stream");
                    byte[] buffer = new byte[8192]; int count;
                    while ((count = input.read(buffer)) != -1) out.write(buffer, 0, count);
                    Toast.makeText(this, "Excel backup saved", Toast.LENGTH_SHORT).show();
                } catch (Exception e) { Toast.makeText(this, "Could not save Excel backup", Toast.LENGTH_LONG).show(); }
            }
            file.delete(); pendingExcelPath = null;
        }
        if (request == SAVE) {
            if (uri != null && pendingBackup != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("No output stream");
                    out.write(pendingBackup.getBytes(StandardCharsets.UTF_8));
                    Toast.makeText(this, "Backup saved", Toast.LENGTH_SHORT).show();
                } catch (Exception e) { Toast.makeText(this, "Could not save backup", Toast.LENGTH_LONG).show(); }
            }
            pendingBackup = null;
        }
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]');if(d){d.close();return true}return false})()", result -> {
            if (!"true".equals(result)) { if (web.canGoBack()) web.goBack(); else MainActivity.super.onBackPressed(); }
        });
    }
    @Override protected void onDestroy() { if (upload != null) upload.onReceiveValue(null); web.destroy(); super.onDestroy(); }
}
