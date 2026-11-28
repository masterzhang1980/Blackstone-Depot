package net.blkstone.radio;

import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;

/** JVM contract test. Fake storage only; uses actual SharedPreferences and Capacitor JSObject APIs. */
public final class PlaybackStoreTest {
    private static int assertions;
    public static void main(String[] args) throws Exception {
        Map<String, Object> values = new HashMap<>();
        SharedPreferences prefs = preferences(values);
        PlaybackStore original = new PlaybackStore(prefs);
        JSObject empty = original.coldState();
        check(empty.isNull("episodeId"));
        check(!empty.getBoolean("loaded"));
        check(empty.getBoolean("paused"));
        check(empty.getDouble("position") == 0);
        String first = "123e4567-e89b-12d3-a456-426614174000";
        String second = "123e4567-e89b-12d3-a456-426614174001";
        original.save(first, "First", "Channel A", 123.456, 1800.321, false, .6f);
        original.setDeadline(1800000000000L);
        // A new store instance reads bookmarks without an ExoPlayer, request URL or token.
        PlaybackStore reopened = new PlaybackStore(prefs);
        JSObject cold = reopened.coldState();
        check(first.equals(cold.getString("episodeId")));
        check(cold.getDouble("position") == 123.456);
        check(cold.getDouble("duration") == 1800.321);
        check(!cold.getBoolean("loaded"));
        check(cold.getBoolean("paused"));
        check(!cold.getBoolean("buffering"));
        check(!cold.getBoolean("ended"));
        check(!cold.has("error"));
        check(cold.getString("title").equals("First"));
        check(cold.getString("channel").equals("Channel A"));
        check(cold.getLong("sleepDeadline") == 1800000000000L);
        reopened.save(second, "Second", "Channel B", 500.125, 500.125, true, .4f);
        JSObject ended = reopened.coldState();
        check(ended.getBoolean("ended") && ended.getBoolean("paused") && !ended.getBoolean("loaded"));
        check(reopened.position(first) == 123.456);
        check(reopened.position(second) == 500.125);
        reopened.setDeadline(0);
        reopened.save(null, "", "", 0, 0, false, .4f);
        JSObject stopped = reopened.coldState();
        check(stopped.isNull("episodeId"));
        check(stopped.getDouble("position") == 0 && stopped.getDouble("duration") == 0);
        check(stopped.getString("title").isEmpty() && stopped.getString("channel").isEmpty());
        check(stopped.getLong("sleepDeadline") == 0);
        check(reopened.position(first) == 123.456 && reopened.position(second) == 500.125);
        check(values.keySet().stream().noneMatch(key -> key.contains("authorization") || key.contains("url")));
        System.out.println("PlaybackStore cold-state assertions passed: " + assertions);
    }

    private static SharedPreferences preferences(Map<String, Object> values) {
        return (SharedPreferences) Proxy.newProxyInstance(PlaybackStoreTest.class.getClassLoader(),
                new Class<?>[]{SharedPreferences.class}, (proxy, method, args) -> {
                    switch (method.getName()) {
                        case "edit": return editor(values);
                        case "getAll": return new HashMap<>(values);
                        case "contains": return values.containsKey(args[0]);
                        case "getString": case "getLong": case "getFloat": case "getBoolean":
                            return values.getOrDefault(args[0], args[1]);
                        default: throw new AssertionError("Unexpected preferences call: " + method.getName());
                    }
                });
    }

    private static SharedPreferences.Editor editor(Map<String, Object> values) {
        Map<String, Object> pending = new HashMap<>();
        return (SharedPreferences.Editor) Proxy.newProxyInstance(PlaybackStoreTest.class.getClassLoader(),
                new Class<?>[]{SharedPreferences.Editor.class}, (proxy, method, args) -> {
                    switch (method.getName()) {
                        case "putString": case "putLong": case "putFloat": case "putBoolean":
                            pending.put((String) args[0], args[1]); return proxy;
                        case "apply": values.putAll(pending); return null;
                        default: throw new AssertionError("Unexpected editor call: " + method.getName());
                    }
                });
    }

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Cold bookmark assertion " + (assertions + 1));
        assertions++;
    }
}
