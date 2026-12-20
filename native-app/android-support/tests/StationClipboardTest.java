package net.blkstone.radio;

public final class StationClipboardTest {
    public static void main(String[] args) {
        String url = "https://blkstone.net/#radio?channel=blackstone&episode=001";
        for (String valid : new String[]{url, "https://blkstone.net/#radio?channel=retro",
            url + "\n黑石电台 · 黑石精选\n第001期 · 从秋天开始回忆\n幸好还有音乐，一起听十分钟，晚点再睡吧",
            url + "\nBlackstone Radio · Select\nEpisode 001 · Memories Begin in Autumn\nListen together"}) {
            if (!StationClipboard.accepts(valid)) throw new AssertionError(valid);
        }
        for (String invalid : new String[]{null, "", url + "&token=test", url + "\n", url.replace(".net", ".net.example"),
            "other text\n" + url, url + "\n黑石电台 · 精选\nhttps://example.com\n听歌", url + "\n黑石电台 · 精选\n" + "x".repeat(512) + "\n听歌"}) {
            if (StationClipboard.accepts(invalid)) throw new AssertionError(invalid);
        }
        for (String generated : args) if (!StationClipboard.accepts(generated)) throw new AssertionError(generated);
        System.out.println("PASS: Android station links, bilingual messages and invalid inputs; generated messages: " + args.length);
    }
}
