package online.studenv.app.blocking;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** Facts about this phone: its browsers, the apps that must always open, and what was allowed. */
final class Phone {
    /** Browsers whose address bar we know how to find: app, then the name of the bar. */
    static final Map<String, String> BROWSERS = new LinkedHashMap<>();
    static {
        for (String app : new String[] {"com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
                "com.brave.browser", "com.brave.browser_beta", "com.microsoft.emmx", "com.vivaldi.browser",
                "com.kiwibrowser.browser"}) {
            BROWSERS.put(app, "url_bar");
        }
        BROWSERS.put("com.sec.android.app.sbrowser", "location_bar_edit_text");
        BROWSERS.put("org.mozilla.firefox", "mozac_browser_toolbar_url_view");
        BROWSERS.put("org.mozilla.firefox_beta", "mozac_browser_toolbar_url_view");
        BROWSERS.put("org.mozilla.focus", "mozac_browser_toolbar_url_view");
        BROWSERS.put("com.opera.browser", "url_field");
        BROWSERS.put("com.opera.mini.native", "url_field");
        BROWSERS.put("com.duckduckgo.mobile.android", "omnibarTextInput");
    }

    private Phone() {}

    /** Every installed browser, including ones we can't check. */
    static Set<String> browsers(Context context) {
        Intent any = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE);
        Set<String> found = new HashSet<>();
        for (ResolveInfo info : context.getPackageManager().queryIntentActivities(any, PackageManager.MATCH_ALL)) {
            found.add(info.activityInfo.packageName);
        }
        found.remove(context.getPackageName());
        return found;
    }

    /** Calls, settings and the Home screen: never blocked, whatever was chosen. */
    static Set<String> alwaysOpen(Context context) {
        Set<String> open = new HashSet<>(Arrays.asList(
                context.getPackageName(), "com.android.systemui", "com.android.settings", "com.android.phone",
                "com.android.server.telecom", "com.android.incallui", "com.samsung.android.incallui",
                "com.android.emergency"));
        TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
        if (telecom != null && telecom.getDefaultDialerPackage() != null) open.add(telecom.getDefaultDialerPackage());
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        for (ResolveInfo info : context.getPackageManager().queryIntentActivities(home, 0)) {
            open.add(info.activityInfo.packageName);
        }
        return open;
    }

    static String textsApp(Context context) { return Telephony.Sms.getDefaultSmsPackage(context); }

    static boolean watchingAllowed(Context context) {
        return listed(context, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, AppBlockerService.class);
    }

    static boolean notificationsAllowed(Context context) {
        return listed(context, "enabled_notification_listeners", NotificationHiderService.class);
    }

    static boolean warningsAllowed(Context context) {
        return Build.VERSION.SDK_INT < 33
                || context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean listed(Context context, String setting, Class<?> service) {
        String all = Settings.Secure.getString(context.getContentResolver(), setting);
        if (all == null) return false;
        ComponentName ours = new ComponentName(context, service);
        for (String one : all.split(":")) if (ours.equals(ComponentName.unflattenFromString(one))) return true;
        return false;
    }
}
