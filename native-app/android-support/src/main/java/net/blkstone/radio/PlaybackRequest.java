package net.blkstone.radio;

import java.util.Locale;
import java.util.regex.Pattern;

/** Pure Java boundary validation; never put credentials in a URI, exception or persistence. */
final class PlaybackRequest {
    static final String BASE = "https://blkstone.net/api/native/radio/episode/";
    private static final Pattern UUID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern BEARER = Pattern.compile("[A-Za-z0-9._~+/-]+=*");
    final String url;
    final String episodeId;
    final String title;
    final String channel;
    final Double position; // seconds; null restores this episode's last persisted position
    final float volume;
    final String authorization;

    PlaybackRequest(String url, String episodeId, String title, String channel,
                    Double position, double volume, String authorization) {
        if (episodeId == null || !UUID.matcher(episodeId).matches()) {
            throw new IllegalArgumentException("episodeId must be a UUID");
        }
        this.episodeId = episodeId.toLowerCase(Locale.ROOT);
        if (url == null || !url.startsWith(BASE)
                || !url.substring(BASE.length()).equalsIgnoreCase(this.episodeId)) {
            throw new IllegalArgumentException("url must be the exact HTTPS episode endpoint matching episodeId");
        }
        this.url = BASE + this.episodeId;
        this.title = cleanText(title, "黑石电台");
        this.channel = cleanText(channel, "");
        if (position != null) requirePosition(position);
        this.position = position;
        this.volume = requireVolume(volume);
        this.authorization = authorizationHeader(authorization);
    }

    static double requirePosition(double value) {
        if (!Double.isFinite(value) || value < 0 || value > Long.MAX_VALUE / 1000.0 - 1) {
            throw new IllegalArgumentException("position must be finite nonnegative seconds");
        }
        return value;
    }

    static float requireVolume(double value) {
        if (!Double.isFinite(value) || value < 0 || value > 1) {
            throw new IllegalArgumentException("volume must be between 0 and 1");
        }
        return (float) value;
    }

    static long requireDeadline(double value) {
        // JS safe integer, epoch milliseconds. Past deadlines are valid and pause immediately.
        if (!Double.isFinite(value) || value < 0 || value > 9007199254740991d
                || value != Math.floor(value)) {
            throw new IllegalArgumentException("deadline must be a nonnegative safe integer in epoch milliseconds");
        }
        return (long) value;
    }

    private static String authorizationHeader(String value) {
        if (value == null || value.isEmpty()) return null;
        String token = value.regionMatches(true, 0, "Bearer ", 0, 7) ? value.substring(7) : value;
        if (token.length() > 16384 || !BEARER.matcher(token).matches()) {
            throw new IllegalArgumentException("authorization must be a bearer token or Bearer header");
        }
        return "Bearer " + token;
    }

    private static String cleanText(String value, String fallback) {
        if (value == null || value.trim().isEmpty()) return fallback;
        String clean = value.replaceAll("[\\p{Cntrl}]", " ").trim();
        return clean.substring(0, Math.min(512, clean.length()));
    }
}
