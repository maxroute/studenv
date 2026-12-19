package online.studenv.app.blocking;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;
import java.util.Set;

/**
 * While a block lasts, sends the person back to the Home screen when a blocked
 * app comes to the front. It reads only which app is in front, never what is in it.
 */
public class AppBlockerService extends AccessibilityService {
    private BlockStore store;

    @Override
    protected void onServiceConnected() {
        store = new BlockStore(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (store == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null || !store.appsOn() || !store.active()) return;
        String pkg = name.toString();
        if (pkg.equals(getPackageName())) return;
        Set<String> blocked = store.packages();
        if (blocked.contains(pkg)) performGlobalAction(GLOBAL_ACTION_HOME);
    }

    @Override
    public void onInterrupt() {}
}
