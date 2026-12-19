package online.studenv.app.blocking;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** While a block lasts, removes other apps' notifications as they arrive. Their text is never read. */
public class NotificationHiderService extends NotificationListenerService {
    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        BlockStore store = new BlockStore(this);
        if (!store.notificationsOn() || !store.active()) return;
        if (sbn.getPackageName().equals(getPackageName()) || sbn.isOngoing()) return;
        cancelNotification(sbn.getKey());
    }
}
