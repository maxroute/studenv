package online.studenv.app.blocking;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * How the short-video screens inside bigger apps are recognised. Plain Java with
 * no Android in it, so every build checks it (src/check).
 *
 * The names are the apps' own names for parts of their screens, and an app's
 * update can change them. When that happens the screen is missed, never the
 * wrong one closed: anything not recognised stays open.
 */
final class ShortVideos {
    static final class App {
        /** What the person calls these videos there. */
        final String what;
        /** Parts of the screen that exist only while a short video plays. */
        final List<String> players;
        /** Tabs that lead out of them, best first. */
        final List<String> exits;

        App(String what, List<String> players, String... exits) {
            this.what = what;
            this.players = players;
            this.exits = Arrays.asList(exits);
        }
    }

    static final String FACEBOOK = "com.facebook.katana";
    /** YouTube's row of tabs. The tabs have no names, so the first one (Home) is used. */
    static final String YOUTUBE_TABS = "pivot_bar";

    static final Map<String, App> APPS = new LinkedHashMap<>();
    static {
        APPS.put("com.google.android.youtube", new App("Shorts", Arrays.asList(
                "reel_recycler", "reel_player_page_container", "reel_watch_player", "reel_watch_fragment_root"), YOUTUBE_TABS));
        APPS.put("com.instagram.android", new App("Reels", Arrays.asList("clips_viewer_view_pager"), "feed_tab", "direct_tab"));
        // Facebook hides the names of its parts, so its player is known by its label and shape.
        APPS.put(FACEBOOK, new App("Reels", Collections.<String>emptyList()));
        APPS.put("com.snapchat.android", new App("Spotlight", Arrays.asList("spotlight_container"),
                "ngs_chat_icon_container", "ngs_camera_icon_container"));
    }

    /** The same videos in a browser. */
    static final List<String> SITES = Arrays.asList("youtube.com/shorts", "instagram.com/reels", "instagram.com/reel",
            "facebook.com/reel", "facebook.com/reels", "snapchat.com/spotlight", "tiktok.com");

    private ShortVideos() {}

    /** A player fills its window. A row of small previews in a feed doesn't. */
    static boolean fills(int width, int height, int windowWidth, int windowHeight) {
        return windowWidth > 0 && windowHeight > 0
                && width >= windowWidth * 0.6 && height >= windowHeight * 0.5;
    }

    /** Facebook labels the player and the cards in its feed alike, but the cards are less tall. English only. */
    static boolean facebookPlayer(CharSequence label, int width, int height, int windowWidth) {
        if (label == null || windowWidth <= 0) return false;
        String text = label.toString();
        return (text.equals("Reel") || text.startsWith("Reel by "))
                && width >= windowWidth * 0.95 && height >= width * 1.65;
    }
}
