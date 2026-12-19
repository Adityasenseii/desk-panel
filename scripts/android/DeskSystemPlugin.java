package __PACKAGE__;

import android.Manifest;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.AlarmClock;
import android.provider.CalendarContract;

import com.getcapacitor.JSArray;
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
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.TimeZone;

/**
 * Phone features the desk panel uses by voice: the phone's own calendar (read and add
 * events, which sync to Google Calendar), and the Clock app's alarms and timers.
 */
@CapacitorPlugin(
    name = "DeskSystem",
    permissions = {
        @Permission(alias = "calendar", strings = { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR })
    }
)
public class DeskSystemPlugin extends Plugin {

    /* ---------- Calendar permission ---------- */

    @PluginMethod
    public void calendarAccess(PluginCall call) {
        if (getPermissionState("calendar") == PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
        } else {
            requestPermissionForAlias("calendar", call, "calendarPermsDone");
        }
    }

    @PermissionCallback
    private void calendarPermsDone(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("calendar") == PermissionState.GRANTED);
        call.resolve(r);
    }

    private boolean hasCalendar(PluginCall call) {
        if (getPermissionState("calendar") != PermissionState.GRANTED) {
            call.reject("Calendar access was not given. Allow it in Settings › Today page › Use the phone's calendar.");
            return false;
        }
        return true;
    }

    /* ---------- Calendars ---------- */

    @PluginMethod
    public void listCalendars(PluginCall call) {
        if (!hasCalendar(call)) return;
        JSArray list = new JSArray();
        String[] proj = {
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.IS_PRIMARY,
            CalendarContract.Calendars.VISIBLE
        };
        try (Cursor c = getContext().getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, proj, null, null, null)) {
            while (c != null && c.moveToNext()) {
                JSObject o = new JSObject();
                o.put("id", c.getLong(0));
                o.put("name", c.getString(1));
                o.put("account", c.getString(2));
                o.put("type", c.getString(3));
                o.put("writable", c.getInt(4) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR);
                o.put("primary", c.getInt(5) == 1);
                o.put("visible", c.getInt(6) == 1);
                list.put(o);
            }
            JSObject r = new JSObject();
            r.put("calendars", list);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(msg(e));
        }
    }

    /** The calendar to add events to: the chosen one, else the main Google calendar. */
    private long pickCalendar(long wanted) {
        String[] proj = {
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.IS_PRIMARY,
            CalendarContract.Calendars.ACCOUNT_TYPE,
            CalendarContract.Calendars.VISIBLE
        };
        long best = -1;
        int bestScore = -1;
        try (Cursor c = getContext().getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, proj, null, null, null)) {
            while (c != null && c.moveToNext()) {
                long id = c.getLong(0);
                boolean writable = c.getInt(1) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR;
                if (!writable) continue;
                if (id == wanted) return id;
                int score = 0;
                if (c.getInt(2) == 1) score += 4;
                if ("com.google".equals(c.getString(3))) score += 2;
                if (c.getInt(4) == 1) score += 1;
                if (score > bestScore) { bestScore = score; best = id; }
            }
        }
        return best;
    }

    /* ---------- Events ---------- */

    @PluginMethod
    public void listEvents(PluginCall call) {
        if (!hasCalendar(call)) return;
        long from = num(call, "from", System.currentTimeMillis());
        long to = num(call, "to", from + 2L * 24 * 3600 * 1000);
        Uri.Builder b = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(b, from);
        ContentUris.appendId(b, to);
        String[] proj = {
            CalendarContract.Instances.EVENT_ID,
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.EVENT_LOCATION,
            CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
            CalendarContract.Instances.VISIBLE
        };
        JSArray list = new JSArray();
        try (Cursor c = getContext().getContentResolver().query(b.build(), proj, null, null, CalendarContract.Instances.BEGIN + " ASC")) {
            while (c != null && c.moveToNext()) {
                if (c.getInt(7) != 1) continue;   // hidden calendars
                JSObject o = new JSObject();
                o.put("id", c.getLong(0));
                o.put("title", c.getString(1));
                o.put("start", c.getLong(2));
                o.put("end", c.getLong(3));
                o.put("allDay", c.getInt(4) == 1);
                o.put("location", c.getString(5));
                o.put("calendar", c.getString(6));
                list.put(o);
            }
            JSObject r = new JSObject();
            r.put("events", list);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(msg(e));
        }
    }

    @PluginMethod
    public void addEvent(PluginCall call) {
        if (!hasCalendar(call)) return;
        String title = call.getString("title", "Event");
        long start = num(call, "start", -1);
        if (start < 0) { call.reject("Missing start time"); return; }
        long end = num(call, "end", start + 30L * 60 * 1000);
        boolean allDay = Boolean.TRUE.equals(call.getBoolean("allDay", false));
        int alert = (int) num(call, "alertMinutes", -1);
        String notes = call.getString("notes", null);
        String location = call.getString("location", null);
        try {
            long calId = pickCalendar(num(call, "calendarId", -1));
            if (calId < 0) { call.reject("No calendar on this phone can be written to. Add your Google account in Android settings."); return; }
            ContentResolver cr = getContext().getContentResolver();
            ContentValues v = new ContentValues();
            v.put(CalendarContract.Events.CALENDAR_ID, calId);
            v.put(CalendarContract.Events.TITLE, title);
            if (notes != null) v.put(CalendarContract.Events.DESCRIPTION, notes);
            if (location != null && !location.isEmpty()) v.put(CalendarContract.Events.EVENT_LOCATION, location);
            if (allDay) {
                v.put(CalendarContract.Events.ALL_DAY, 1);
                v.put(CalendarContract.Events.EVENT_TIMEZONE, "UTC");
            } else {
                v.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
            }
            v.put(CalendarContract.Events.DTSTART, start);
            v.put(CalendarContract.Events.DTEND, end);
            v.put(CalendarContract.Events.HAS_ALARM, alert >= 0 ? 1 : 0);
            Uri uri = cr.insert(CalendarContract.Events.CONTENT_URI, v);
            if (uri == null) { call.reject("The calendar did not accept the event."); return; }
            long eventId = Long.parseLong(uri.getLastPathSegment());
            if (alert >= 0) {
                ContentValues rv = new ContentValues();
                rv.put(CalendarContract.Reminders.EVENT_ID, eventId);
                rv.put(CalendarContract.Reminders.MINUTES, alert);
                rv.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
                cr.insert(CalendarContract.Reminders.CONTENT_URI, rv);
            }
            JSObject r = new JSObject();
            r.put("id", eventId);
            r.put("calendarId", calId);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(msg(e));
        }
    }

    /** Change an existing event: any of title, start, end, location. Only what is given is changed. */
    @PluginMethod
    public void updateEvent(PluginCall call) {
        if (!hasCalendar(call)) return;
        long id = num(call, "id", -1);
        if (id < 0) { call.reject("Missing id"); return; }
        try {
            ContentValues v = new ContentValues();
            String title = call.getString("title"), loc = call.getString("location");
            if (title != null && !title.trim().isEmpty()) v.put(CalendarContract.Events.TITLE, title);
            if (loc != null) v.put(CalendarContract.Events.EVENT_LOCATION, loc);
            long start = num(call, "start", -1), end = num(call, "end", -1);
            if (start >= 0) v.put(CalendarContract.Events.DTSTART, start);
            if (end >= 0) v.put(CalendarContract.Events.DTEND, end);
            if (v.size() == 0) { call.reject("Nothing to change"); return; }
            Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id);
            int n = getContext().getContentResolver().update(uri, v, null, null);
            JSObject r = new JSObject();
            r.put("updated", n);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(msg(e));
        }
    }

    @PluginMethod
    public void deleteEvent(PluginCall call) {
        if (!hasCalendar(call)) return;
        long id = num(call, "id", -1);
        if (id < 0) { call.reject("Missing id"); return; }
        try {
            Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id);
            int n = getContext().getContentResolver().delete(uri, null, null);
            JSObject r = new JSObject();
            r.put("deleted", n);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(msg(e));
        }
    }

    /* ---------- Clock app: alarms and timers (they ring even if this app is closed) ---------- */

    @PluginMethod
    public void setAlarm(PluginCall call) {
        int hour = (int) num(call, "hour", -1);
        int minute = (int) num(call, "minute", 0);
        if (hour < 0) { call.reject("Missing hour"); return; }
        Intent i = new Intent(AlarmClock.ACTION_SET_ALARM);
        i.putExtra(AlarmClock.EXTRA_HOUR, hour);
        i.putExtra(AlarmClock.EXTRA_MINUTES, minute);
        i.putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("label", "Desk panel"));
        i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        startClock(call, i);
    }

    @PluginMethod
    public void setTimer(PluginCall call) {
        int seconds = (int) num(call, "seconds", 0);
        if (seconds <= 0) { call.reject("Missing seconds"); return; }
        Intent i = new Intent(AlarmClock.ACTION_SET_TIMER);
        i.putExtra(AlarmClock.EXTRA_LENGTH, seconds);
        i.putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("label", "Desk panel"));
        i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        startClock(call, i);
    }

    private void startClock(PluginCall call, Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("The Clock app did not accept it: " + msg(e));
        }
    }

    /* ---------- Diagnostics ----------
       Why the app, or its voice process, last stopped: Android's own record of each exit (crash, native crash,
       out of memory, frozen), plus the notes this app writes itself (a Java crash's stack trace, a WebView
       renderer that died, what the voice engine was doing). Shown in Settings › About, so a failure on the
       phone can be read and fixed instead of guessed at. */

    private static String reasonName(int r) {
        switch (r) {
            case 1: return "Exited by itself";
            case 2: return "Killed by a signal";
            case 3: return "Out of memory";
            case 4: return "Crash";
            case 5: return "Native crash";
            case 6: return "Not responding";
            case 7: return "Failed to start";
            case 8: return "Permission changed";
            case 9: return "Used too many resources";
            case 10: return "Stopped by you";
            case 11: return "Stopped by you";
            case 12: return "A dependency stopped";
            case 13: return "Other";
            case 14: return "Frozen";
            case 15: return "Package changed";
            case 16: return "App updated";
            default: return "Unknown (" + r + ")";
        }
    }

    @PluginMethod
    public void diagnostics(PluginCall call) {
        JSObject r = new JSObject();
        JSArray exits = new JSArray();
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
                List<ApplicationExitInfo> list = am.getHistoricalProcessExitReasons(getContext().getPackageName(), 0, 10);
                for (ApplicationExitInfo e : list) {
                    JSObject o = new JSObject();
                    o.put("process", e.getProcessName());
                    o.put("reason", reasonName(e.getReason()));
                    o.put("code", e.getReason());
                    o.put("status", e.getStatus());
                    o.put("time", e.getTimestamp());
                    o.put("description", e.getDescription());
                    o.put("importance", e.getImportance());
                    o.put("pssKb", e.getPss());
                    if (e.getReason() == ApplicationExitInfo.REASON_ANR) {
                        try (InputStream in = e.getTraceInputStream()) { if (in != null) o.put("trace", readAll(in, 4000)); } catch (Throwable ignored) {}
                    }
                    exits.put(o);
                }
            }
        } catch (Throwable ignored) {}
        r.put("exits", exits);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        r.put("javaCrash", readNote("crash-java.txt"));
        r.put("voiceJavaCrash", readNote("crash-voice-java.txt"));
        r.put("webviewGone", readNote("crash-webview.txt"));
        r.put("voiceBreadcrumb", readNote("voice-breadcrumb.txt"));
        call.resolve(r);
    }

    @PluginMethod
    public void clearDiagnostics(PluginCall call) {
        for (String n : new String[] { "crash-java.txt", "crash-voice-java.txt", "crash-webview.txt" }) new File(getContext().getFilesDir(), n).delete();
        call.resolve();
    }

    private String readNote(String name) {
        File f = new File(getContext().getFilesDir(), name);
        if (!f.isFile()) return "";
        try (InputStream in = new FileInputStream(f)) { return readAll(in, 6000); } catch (Throwable e) { return ""; }
    }

    private static String readAll(InputStream in, int max) throws java.io.IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[4096]; int n;
        while ((n = in.read(b)) > 0 && o.size() < max) o.write(b, 0, n);
        String s = new String(o.toByteArray(), StandardCharsets.UTF_8);
        return s.length() > max ? s.substring(0, max) : s;
    }

    /** JSON numbers arrive as Integer, Long or Double depending on size; accept any of them. */
    private static long num(PluginCall call, String key, long def) {
        Object v = call.getData().opt(key);
        return v instanceof Number ? ((Number) v).longValue() : def;
    }

    private static String msg(Exception e) { return e.getMessage() == null ? e.toString() : e.getMessage(); }
}
