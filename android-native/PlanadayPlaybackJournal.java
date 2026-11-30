package com.dayplana.planner;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Local app-private delivery queue. Rows are removed only after the WebView commits them. */
final class PlanadayPlaybackJournal extends SQLiteOpenHelper {
    private static PlanadayPlaybackJournal instance;

    static synchronized PlanadayPlaybackJournal get(Context context) {
        if (instance == null) instance = new PlanadayPlaybackJournal(context.getApplicationContext());
        return instance;
    }

    private PlanadayPlaybackJournal(Context context) {
        super(context, "planaday_playback_journal.db", null, 1);
        setWriteAheadLoggingEnabled(true);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE journal (id TEXT PRIMARY KEY, scope TEXT NOT NULL, ready INTEGER NOT NULL, data TEXT NOT NULL)");
        db.execSQL("CREATE INDEX journal_scope ON journal(scope, ready)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {}

    void put(String id, String scope, boolean ready, JSONObject data) {
        ContentValues row = new ContentValues();
        row.put("id", id);
        row.put("scope", scope);
        row.put("ready", !ready ? 0 : "listening".equals(data.optString("kind")) ? 1 : 3);
        row.put("data", data.toString());
        getWritableDatabase().insertWithOnConflict("journal", null, row, SQLiteDatabase.CONFLICT_REPLACE);
    }

    void recoverInterruptedPlayback() {
        getWritableDatabase().execSQL("UPDATE journal SET ready = 2 WHERE ready = 0");
    }

    JSONArray read(String scope) throws JSONException {
        JSONArray rows = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT data, ready FROM journal WHERE scope = ? AND ready > 0 ORDER BY (ready = 3), rowid LIMIT 100", new String[]{scope})) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject(cursor.getString(0));
                if (cursor.getInt(1) == 2) row.put("interrupted", true);
                rows.put(row);
            }
        }
        return rows;
    }

    void acknowledge(String scope, JSONArray ids) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (int i = 0; i < ids.length(); i++) {
                db.delete("journal", "scope = ? AND id = ? AND ready > 0", new String[]{scope, ids.optString(i)});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
}
