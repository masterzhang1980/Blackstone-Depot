package net.blkstone.radio;

/** No Android or test framework required: run with integration/test-boundary.sh. */
public final class PlaybackRequestTest {
    private static final String ID = "123e4567-e89b-12d3-a456-426614174000";
    private static int assertions;
    public static void main(String[] args) {
        PlaybackRequest good = request(PlaybackRequest.BASE + ID, ID, null, 0.5, "Bearer abc.def_-123");
        check(good.authorization.equals("Bearer abc.def_-123"));
        check(good.position == null);
        check(good.title.equals("黑石电台"));
        check(request(PlaybackRequest.BASE + ID.toUpperCase(), ID, 0d, 1, "abc.def").url.equals(PlaybackRequest.BASE + ID));
        check(request(PlaybackRequest.BASE + ID, ID, 0d, 1, "abc.def").authorization.equals("Bearer abc.def"));
        for (String url : new String[]{
                "http://blkstone.net/api/native/radio/episode/" + ID,
                "https://evil.example/api/native/radio/episode/" + ID,
                "https://blkstone.net.evil.example/api/native/radio/episode/" + ID,
                "https://user:password@blkstone.net/api/native/radio/episode/" + ID,
                "https://blkstone.net:443/api/native/radio/episode/" + ID,
                PlaybackRequest.BASE + ID + "?token=secret", PlaybackRequest.BASE + ID + "#fragment",
                PlaybackRequest.BASE + ID + "/", PlaybackRequest.BASE + "%31" + ID.substring(1),
                PlaybackRequest.BASE + ID + "/../" + ID,
                "file:///tmp/" + ID, "content://media/" + ID, "data:audio/mpeg;base64,abcd",
                "https://blkstone.net/api/native/radio/episode/123e4567-e89b-12d3-a456-426614174001"}) {
            rejects(() -> request(url, ID, 0d, 1, null));
        }
        for (String id : new String[]{"", "abc", ID + "x", "../" + ID})
            rejects(() -> request(PlaybackRequest.BASE + id, id, 0d, 1, null));
        for (String auth : new String[]{"Bearer ", "Basic secret", "Bearer abc\r\nX-Foo: secret", "abc secret", "秘密"})
            rejects(() -> request(PlaybackRequest.BASE + ID, ID, 0d, 1, auth));
        rejects(() -> request(PlaybackRequest.BASE + ID, ID, 0d, 1, "a".repeat(16385)));
        for (double value : new double[]{-1, Double.NaN, Double.POSITIVE_INFINITY, Double.MAX_VALUE})
            rejects(() -> PlaybackRequest.requirePosition(value));
        for (double value : new double[]{-0.1, 1.1, Double.NaN, Double.NEGATIVE_INFINITY})
            rejects(() -> PlaybackRequest.requireVolume(value));
        for (double value : new double[]{-1, 1.5, Double.NaN, Double.POSITIVE_INFINITY, 9007199254740992d})
            rejects(() -> PlaybackRequest.requireDeadline(value));
        check(PlaybackRequest.requireDeadline(0) == 0);
        check(PlaybackRequest.requireDeadline(1800000000000d) == 1800000000000L);
        check(PlaybackRequest.requirePosition(123.456) == 123.456);
        check(PlaybackRequest.requireVolume(0) == 0);
        System.out.println("PlaybackRequest boundary assertions passed: " + assertions);
    }
    private static PlaybackRequest request(String url, String id, Double position, double volume, String auth) {
        return new PlaybackRequest(url, id, null, null, position, volume, auth);
    }
    private static void rejects(Runnable action) {
        try { action.run(); throw new AssertionError("Expected validation rejection"); }
        catch (IllegalArgumentException expected) { assertions++; }
    }
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Boundary check failed");
        assertions++;
    }
}
