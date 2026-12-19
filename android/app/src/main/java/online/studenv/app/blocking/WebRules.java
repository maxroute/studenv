package online.studenv.app.blocking;

import java.net.IDN;
import java.net.URLDecoder;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Decides whether the address a browser shows is blocked. Plain Java with no
 * Android in it, so every build checks it (src/check).
 *
 * Words match whole words only, and only in the site's name, the page's path
 * and what was searched for. "sex" never stops Sussex, and a link that merely
 * carries "utm_source=facebook" isn't Facebook.
 */
final class WebRules {
    enum Kind { SITE, WORD, ADULT }

    static final class Match {
        final Kind kind;
        final String what;
        Match(Kind kind, String what) { this.kind = kind; this.what = what; }
    }

    /** Studenv itself, where the "blocked" page lives. Never blocked. */
    static final String HOME = "studenv-online.vercel.app";

    private static final Set<String> SEARCH_FIELDS = new HashSet<>(Arrays.asList(
            "q", "query", "search_query", "search", "keyword", "keywords", "k", "p", "s", "text", "term", "wd"));

    /** Parts of a site's name that mark it as adult whatever its ending is. */
    private static final List<String> ADULT_NAMES = Arrays.asList(
            "porn", "xvideo", "xnxx", "xxnx", "xhamster", "hentai", "redtube", "chaturbate", "brazzers",
            "stripchat", "bongacams", "spankbang");
    private static final List<String> ADULT_ENDINGS = Arrays.asList("xxx", "sex", "porn", "adult");
    private static final List<String> ADULT_SEARCHES = Arrays.asList(
            "porn", "porno", "pornhub", "xvideos", "xnxx", "xhamster", "hentai", "sex video", "sex videos",
            "xxx video", "xxx videos", "पोर्न", "सेक्स वीडियो", "পর্ন", "সেক্স ভিডিও");
    /** Someone looking for a way out must be able to find it. */
    private static final List<String> HELP = Arrays.asList(
            "addiction", "addicted", "quit", "quitting", "stop", "recovery", "nofap");

    private final Set<String> sites;
    private final Set<String> words;
    private final Set<String> allowed;
    private final Set<String> adultSites;

    /** adultSites is null when the adult switch is off. */
    WebRules(Collection<String> sites, Collection<String> words, Collection<String> allowed, Set<String> adultSites) {
        this.sites = new HashSet<>(sites);
        this.words = new HashSet<>(words);
        this.allowed = new HashSet<>(allowed);
        this.adultSites = adultSites;
    }

    /** What blocks this address, or null. */
    Match check(String shown) {
        Address at = Address.parse(shown);
        if (at == null || HOME.equals(at.host)) return null;

        String site = longest(sites, at);
        String free = longest(allowed, at);
        // The closer rule wins: music.youtube.com can stay open while youtube.com is blocked.
        if (site != null && (free == null || site.length() > free.length())) return new Match(Kind.SITE, site);
        if (free != null) return null;

        for (String word : words) {
            if (has(at.words, word)) return new Match(Kind.WORD, word);
        }
        if (adultSites != null && adult(at)) return new Match(Kind.ADULT, "");
        return null;
    }

    private boolean adult(Address at) {
        if (at.host != null) {
            for (String rest = at.host; ; ) {
                if (adultSites.contains(rest)) return true;
                int dot = rest.indexOf('.');
                if (dot < 0) {
                    if (ADULT_ENDINGS.contains(rest)) return true;
                    break;
                }
                rest = rest.substring(dot + 1);
            }
            for (String name : ADULT_NAMES) if (at.host.contains(name)) return true;
        }
        for (String word : HELP) if (has(at.search, word)) return false;
        for (String word : ADULT_SEARCHES) if (has(at.search, word)) return true;
        return false;
    }

    private static String longest(Set<String> entries, Address at) {
        if (at.host == null) return null;
        String best = null;
        for (String entry : entries) {
            int slash = entry.indexOf('/');
            String host = slash < 0 ? entry : entry.substring(0, slash);
            String path = slash < 0 ? "" : entry.substring(slash);
            boolean hostFits = at.host.equals(host) || at.host.endsWith("." + host);
            boolean pathFits = path.isEmpty() || at.path.equals(path) || at.path.startsWith(path + "/");
            if (hostFits && pathFits && (best == null || entry.length() > best.length())) best = entry;
        }
        return best;
    }

    private static boolean has(String spaced, String word) {
        String clean = spaced(word);
        return clean.length() > 2 && spaced.contains(clean);
    }

    /** " lower case words with single spaces ", so a whole word is " word ". */
    static String spaced(String text) {
        StringBuilder out = new StringBuilder(" ");
        String lower = text.toLowerCase(Locale.ROOT);
        for (int i = 0; i < lower.length(); ) {
            int c = lower.codePointAt(i);
            i += Character.charCount(c);
            int type = Character.getType(c);
            // Vowel signs are marks, not letters: without them Hindi and Bengali words would fall apart.
            boolean inWord = Character.isLetterOrDigit(c) || type == Character.NON_SPACING_MARK
                    || type == Character.COMBINING_SPACING_MARK;
            if (inWord) out.appendCodePoint(c);
            else if (out.charAt(out.length() - 1) != ' ') out.append(' ');
        }
        if (out.charAt(out.length() - 1) != ' ') out.append(' ');
        return out.toString();
    }

    /** True when the person typed a site ("reddit.com"), false for a word ("reddit"). */
    static boolean looksLikeSite(String typed) {
        Address at = Address.parse(typed);
        return at != null && at.host != null;
    }

    /** A typed site in the form it is kept, or null. A link to one page means its whole site. */
    static String cleanSite(String typed) {
        Address at = Address.parse(typed);
        if (at == null || at.host == null) return null;
        String host = at.host.startsWith("m.") && at.host.indexOf('.', 2) > 0 ? at.host.substring(2) : at.host;
        return at.hasQuery ? host : host + at.path;
    }

    /** A typed word in the form it is kept, or null when it is too short to be safe. */
    static String cleanWord(String typed) {
        String word = spaced(typed).trim();
        boolean latin = word.matches("[\\x00-\\x7F]*");
        return word.length() < (latin ? 3 : 2) ? null : word;
    }

    static final class Address {
        /** Null when the bar shows a search, not an address. */
        String host;
        String path = "";
        String words;
        String search = " ";
        boolean hasQuery;

        static Address parse(String shown) {
            if (shown == null) return null;
            String text = shown.trim();
            if (text.isEmpty()) return null;
            Address at = new Address();

            String rest = text.replaceFirst("^(?i)(view-source:)?[a-z][a-z0-9+.-]*://", "");
            int end = rest.length();
            for (int i = 0; i < rest.length(); i++) {
                char c = rest.charAt(i);
                if (c == '/' || c == '?' || c == '#') { end = i; break; }
            }
            String host = host(rest.substring(0, end));
            if (host == null) {
                at.search = at.words = spaced(text);
                return at;
            }
            at.host = host;
            rest = rest.substring(end);
            int hash = rest.indexOf('#');
            if (hash >= 0) rest = rest.substring(0, hash);
            int mark = rest.indexOf('?');
            String query = mark < 0 ? "" : rest.substring(mark + 1);
            at.hasQuery = !query.isEmpty();
            at.path = decode(mark < 0 ? rest : rest.substring(0, mark)).toLowerCase(Locale.ROOT);
            while (at.path.endsWith("/")) at.path = at.path.substring(0, at.path.length() - 1);

            StringBuilder search = new StringBuilder();
            for (String pair : query.split("&")) {
                int eq = pair.indexOf('=');
                if (eq > 0 && SEARCH_FIELDS.contains(pair.substring(0, eq).toLowerCase(Locale.ROOT))) {
                    search.append(' ').append(decode(pair.substring(eq + 1)));
                }
            }
            at.search = spaced(search.toString());
            at.words = spaced(readable(host) + " " + at.path + " " + search);
            return at;
        }

        private static String host(String part) {
            String host = part.substring(part.lastIndexOf('@') + 1).replaceFirst(":\\d*$", "");
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            int dot = host.lastIndexOf('.');
            if (dot <= 0 || dot == host.length() - 1 || host.matches(".*\\s.*")) return null;
            try {
                host = IDN.toASCII(host, IDN.ALLOW_UNASSIGNED).toLowerCase(Locale.ROOT);
            } catch (IllegalArgumentException e) {
                return null;
            }
            return host.startsWith("www.") && host.indexOf('.', 4) > 0 ? host.substring(4) : host;
        }

        private static String readable(String host) {
            return IDN.toUnicode(host, IDN.ALLOW_UNASSIGNED);
        }

        private static String decode(String part) {
            try {
                return URLDecoder.decode(part, "UTF-8");
            } catch (java.io.UnsupportedEncodingException | IllegalArgumentException e) {
                return part; // A stray % sign: use it as it is.
            }
        }
    }
}
