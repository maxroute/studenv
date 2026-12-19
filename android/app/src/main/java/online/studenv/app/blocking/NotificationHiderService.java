package online.studenv.app.blocking;

import android.app.Notification;
import android.os.Build;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * While a block lasts, holds other apps' notifications back and lets Android
 * show them when it ends. Their text is never read. Calls, alarms and anything
 * that can't be dismissed (music, navigation) are left alone.
 */
public class NotificationHiderService extends NotificationListenerService {
    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        BlockStore store = new BlockStore(this);
        if (!store.on(BlockStore.NOTIFICATIONS)) return;
        long left = store.left();
        if (left <= 0 || !sbn.isClearable()) return;
        String app = sbn.getPackageName();
        String kind = sbn.getNotification().category;
        if (Notification.CATEGORY_CALL.equals(kind) || Notification.CATEGORY_ALARM.equals(kind)) return;
        if (store.on(BlockStore.TEXTS_THROUGH) && app.equals(Phone.textsApp(this))) return;
        if (Phone.alwaysOpen(this).contains(app)) return;

        // Android 8 and later can hold a notification; before that it can only be removed.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) snoozeNotification(sbn.getKey(), left);
        else cancelNotification(sbn.getKey());
    }
}
