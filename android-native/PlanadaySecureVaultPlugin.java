package com.dayplana.planner;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.AtomicFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Map;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "PlanadaySecureVault")
public class PlanadaySecureVaultPlugin extends Plugin {
    private static final String ALIAS = "planaday_vault_aes_v1";

    private String entryKey(PluginCall call) {
        String scope = call.getString("scope", "");
        String name = call.getString("name", "");
        if (!scope.matches("dayplana-v2(?:\\.guest|\\.account\\.[a-zA-Z0-9_-]+\\.[a-zA-Z0-9_-]+)?")
                || !name.matches("[a-zA-Z0-9_-]{1,200}")) throw new IllegalArgumentException("Invalid vault identifier");
        return scope + ":" + name;
    }

    private AtomicFile vaultFile() {
        return new AtomicFile(new File(getContext().getNoBackupFilesDir(), "planaday_device_secrets_v1.json"));
    }

    private JSONObject readStorage() throws Exception {
        try {
            return new JSONObject(new String(vaultFile().readFully(), StandardCharsets.UTF_8));
        } catch (FileNotFoundException missing) {
            SharedPreferences legacy = getContext().getSharedPreferences("planaday_device_secrets_v1", Context.MODE_PRIVATE);
            JSONObject entries = new JSONObject();
            for (Map.Entry<String, ?> entry : legacy.getAll().entrySet()) {
                if (entry.getValue() instanceof String) entries.put(entry.getKey(), entry.getValue());
            }
            if (entries.length() > 0) saveStorage(entries);
            return entries;
        }
    }

    private void saveStorage(JSONObject entries) throws Exception {
        AtomicFile file = vaultFile();
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(entries.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(stream);
        } catch (Exception error) {
            file.failWrite(stream);
            throw error;
        }
    }

    private SecretKey key() throws Exception {
        KeyStore keystore = KeyStore.getInstance("AndroidKeyStore");
        keystore.load(null);
        SecretKey key = (SecretKey) keystore.getKey(ALIAS, null);
        if (key != null) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private String decrypt(String entry, String saved) throws Exception {
        String[] parts = saved.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        cipher.updateAAD(entry.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public synchronized void readSecret(PluginCall call) {
        try {
            String entry = entryKey(call);
            String saved = readStorage().optString(entry, null);
            call.resolve(new JSObject().put("found", saved != null).put("value", saved == null ? "" : decrypt(entry, saved)));
        } catch (Exception error) {
            call.reject("Couldn't read the Android vault");
        }
    }

    @PluginMethod
    public synchronized void deleteSecret(PluginCall call) {
        try {
            String entry = entryKey(call);
            JSONObject storage = readStorage();
            boolean existed = storage.remove(entry) != null;
            if (existed) saveStorage(storage);
            call.resolve(new JSObject().put("deleted", existed));
        } catch (Exception error) {
            call.reject("Couldn't update the Android vault");
        }
    }

    @PluginMethod
    public synchronized void writeSecret(PluginCall call) {
        try {
            String entry = entryKey(call);
            String value = call.getString("value", "");
            JSONObject storage = readStorage();
            String saved = storage.optString(entry, null);
            if (Boolean.TRUE.equals(call.getBoolean("ifMissing", false)) && saved != null) {
                call.resolve(new JSObject().put("value", decrypt(entry, saved)));
                return;
            }
            if (value.length() > 32_768) throw new IllegalArgumentException("Vault value is too large");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            cipher.updateAAD(entry.getBytes(StandardCharsets.UTF_8));
            String stored = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":"
                    + Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            storage.put(entry, stored);
            saveStorage(storage);
            call.resolve(new JSObject().put("value", value));
        } catch (Exception error) {
            call.reject("Couldn't write the Android vault");
        }
    }
}
