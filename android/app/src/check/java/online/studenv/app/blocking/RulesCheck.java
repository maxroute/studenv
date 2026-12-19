package online.studenv.app.blocking;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Run by every Android build ("checkRules"). No phone needed. */
public final class RulesCheck {
    private static int failed = 0;
    private static int passed = 0;

    private static final List<String> NONE = Collections.emptyList();

    public static void main(String[] args) throws Exception {
        Set<String> list = new HashSet<>(Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8));
        is("the adult list is there", list.size() > 40000, true);

        WebRules mine = new WebRules(
                Arrays.asList("youtube.com", "instagram.com/reels", "phono.cc"),
                Arrays.asList("facebook", "sex", "cock", "cricket score", "गेम"),
                Arrays.asList("music.youtube.com", "facebook.com/groups/physics"), null);

        // Sites, on every address form a browser shows.
        stops(mine, "youtube.com");
        stops(mine, "https://www.youtube.com/watch?v=abc");
        stops(mine, "m.youtube.com/shorts/x1");
        stops(mine, "YouTube.com:443/");
        stops(mine, "http://phono.cc./a");
        stops(mine, "instagram.com/reels/");
        stops(mine, "instagram.com/reels/123?igsh=1");
        opens(mine, "instagram.com/direct/inbox");
        opens(mine, "instagram.com/reelsandmore");
        opens(mine, "notyoutube.com");
        opens(mine, "youtube.com.example.org");
        opens(mine, "music.youtube.com/playlist?list=1");
        opens(mine, "studenv-online.vercel.app/dashboard?q=facebook");

        // Words: any ending, and what was searched for.
        stops(mine, "facebook.com");
        stops(mine, "facebook.co.in/me");
        stops(mine, "m.facebook.net");
        stops(mine, "google.com/search?q=facebook+login&hl=en");
        stops(mine, "facebook login");
        stops(mine, "google.com/search?q=live%20cricket%20score%20today");
        stops(mine, "google.com/search?q=%E0%A4%97%E0%A5%87%E0%A4%AE");
        opens(mine, "facebook.com/groups/physics/posts/1");
        opens(mine, "news.example.com/story?utm_source=facebook");
        opens(mine, "essex.ac.uk/study");
        opens(mine, "google.com/search?q=sussex+university");
        opens(mine, "google.com/search?q=airplane+cockpit");
        opens(mine, "cricket.example.com/teams");
        opens(mine, "example.com/a%zz");
        opens(mine, "");
        opens(mine, null);

        // Adult sites.
        WebRules adult = new WebRules(NONE, NONE, Arrays.asList("health.example.porn"), list);
        stops(adult, "pornhub.com");
        stops(adult, "de.pornhub.org/view");
        stops(adult, "xvideos5.example-mirror.net");
        stops(adult, "xnxx.any");
        stops(adult, "something.xxx");
        stops(adult, "google.com/search?q=sex+video");
        stops(adult, "bing.com/search?q=porn");
        opens(adult, "health.example.porn");
        opens(adult, "google.com/search?q=how+to+quit+porn");
        opens(adult, "nhs.uk/live-well/sexual-health");
        opens(adult, "google.com/search?q=sex+education+biology");
        opens(adult, "bbc.co.uk/news/porn-age-check-law");
        for (String everyday : new String[] {"google.com", "youtube.com", "wikipedia.org/wiki/Reproduction", "reddit.com",
                "mail.google.com", "amazon.in", "flipkart.com", "ncert.nic.in", "khanacademy.org", "github.com", "x.com",
                "instagram.com", "whatsapp.com", "irctc.co.in", "onlinesbi.sbi", "blogspot.com", "wordpress.com", "tumblr.com",
                "essex.ac.uk", "middlesex.mass.edu", "web.telegram.org", "discord.com", "medium.com", "archive.org"}) {
            opens(adult, everyday);
        }
        opens(new WebRules(NONE, NONE, NONE, null), "pornhub.com");

        // What people type into the box.
        is("site", WebRules.looksLikeSite("Reddit.com"), true);
        is("word", WebRules.looksLikeSite("reddit"), false);
        is("words", WebRules.looksLikeSite("cricket score"), false);
        is("clean site", WebRules.cleanSite(" https://www.Reddit.com/ "), "reddit.com");
        is("phone site", WebRules.cleanSite("m.youtube.com/shorts"), "youtube.com/shorts");
        is("page link", WebRules.cleanSite("https://www.youtube.com/watch?v=abc"), "youtube.com");
        is("clean word", WebRules.cleanWord("  Cricket-Score "), "cricket score");
        is("too short", WebRules.cleanWord("x"), null);
        is("too short", WebRules.cleanWord("of"), null);
        is("hindi word", WebRules.cleanWord("गेम"), "गेम");

        // Short videos: in a browser...
        WebRules shorts = new WebRules(ShortVideos.SITES, NONE, NONE, null);
        for (String video : new String[] {"m.youtube.com/shorts/abc?si=1", "youtube.com/shorts", "instagram.com/reel/abc/",
                "instagram.com/reels/", "m.facebook.com/reel/123", "snapchat.com/spotlight", "tiktok.com/@a/video/1"}) {
            stops(shorts, video);
        }
        for (String rest : new String[] {"youtube.com/watch?v=abc", "youtube.com/@shorts", "instagram.com/direct/inbox",
                "instagram.com/p/abc", "facebook.com/groups/1", "snapchat.com/add/a", "google.com/search?q=youtube+shorts"}) {
            opens(shorts, rest);
        }
        // ...and in the apps. Sizes of Facebook's are ones measured on a phone.
        is("a full player", ShortVideos.fills(1080, 2148, 1080, 2400), true);
        is("a row of previews", ShortVideos.fills(1080, 700, 1080, 2400), false);
        is("no window", ShortVideos.fills(0, 0, 0, 0), false);
        is("facebook reels tab", ShortVideos.facebookPlayer("Reel", 1080, 2054, 1080), true);
        is("facebook reel from the feed", ShortVideos.facebookPlayer("Reel by A", 1080, 1920, 1080), true);
        is("facebook feed card", ShortVideos.facebookPlayer("Reel", 1080, 1619, 1080), false);
        is("facebook other", ShortVideos.facebookPlayer("Reelection news", 1080, 2054, 1080), false);
        is("facebook no label", ShortVideos.facebookPlayer(null, 1080, 2054, 1080), false);

        // The clock.
        long min = 60_000;
        is("running", BlockClock.left(true, 10 * min, 35 * min, 0, 0, 25 * min), 25 * min);
        is("clock moved on a week", BlockClock.left(true, 11 * min, 35 * min, 10_000 * min, 25 * min, 25 * min), 24 * min);
        is("over", BlockClock.left(true, 36 * min, 35 * min, 0, 99 * min, 25 * min), 0L);
        is("restarted", BlockClock.left(false, 1, 35 * min, 105 * min, 125 * min, 25 * min), 20 * min);
        is("restarted, clock set back", BlockClock.left(false, 1, 35 * min, 0, 125 * min, 25 * min), 25 * min);

        System.out.println("Blocking rules: " + passed + " passed, " + failed + " failed");
        if (failed > 0) System.exit(1);
    }

    private static void stops(WebRules rules, String address) { is("stops " + address, rules.check(address) != null, true); }
    private static void opens(WebRules rules, String address) { is("opens " + address, rules.check(address) == null, true); }

    private static void is(String name, Object got, Object want) {
        if (want == null ? got == null : want.equals(got)) { passed++; return; }
        failed++;
        System.out.println("FAILED: " + name + " (got " + got + ", want " + want + ")");
    }
}
