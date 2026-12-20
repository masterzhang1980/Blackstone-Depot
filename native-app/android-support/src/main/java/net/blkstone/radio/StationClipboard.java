package net.blkstone.radio;

import java.util.regex.Pattern;

/** Allow the public station link by itself or as the first line of the bilingual share card. */
final class StationClipboard {
    private static final Pattern LINK = Pattern.compile(
        "https://blkstone\\.net/#radio\\?channel=(blackstone|jazz|hiphop|retro|instrumental)(?:&episode=[0-9]{1,6})?");

    static boolean accepts(String text) {
        if (text == null || text.length() > 512 || text.indexOf('\r') >= 0) return false;
        String[] lines = text.split("\n", -1);
        if (!LINK.matcher(lines[0]).matches()) return false;
        if (lines.length == 1) return true;
        if ((lines.length != 4 && lines.length != 3) || !(lines[1].startsWith("黑石电台 · ") || lines[1].startsWith("Blackstone Radio · "))) return false;
        for (int i = 1; i < lines.length; i++) {
            if (lines[i].trim().isEmpty() || lines[i].contains("://")) return false;
        }
        return true;
    }
}
