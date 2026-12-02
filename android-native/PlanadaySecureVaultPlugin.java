package com.dayplana.planner;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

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

    private SharedPreferences storage() {
        return getContext().getSharedPreferences("planaday_device_secrets_v1", Context.MODE_PRIVATE);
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
            String saved = storage().getString(entry, null);
            call.resolve(new JSObject().put("found", saved != null).put("value", saved == null ? "" : decrypt(entry, saved)));
        } catch (Exception error) {
            call.reject("Couldn't read the Android vault");
        }
    }

    @PluginMethod
    public synchronized void deleteSecret(PluginCall call) {
        try {
            String entry = entryKey(call);
            boolean existed = storage().contains(entry);
            if (existed && !storage().edit().remove(entry).commit()) throw new IllegalStateException("Could not remove vault entry");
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
            String saved = storage().getString(entry, null);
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
            if (!storage().edit().putString(entry, stored).commit()) throw new IllegalStateException("Could not save vault entry");
            call.resolve(new JSObject().put("value", value));
        } catch (Exception error) {
            call.reject("Couldn't write the Android vault");
        }
    }
}
