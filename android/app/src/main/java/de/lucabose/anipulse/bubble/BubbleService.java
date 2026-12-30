package de.lucabose.anipulse.bubble;

import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.view.ViewCompat;

import java.util.Collections;

import de.lucabose.anipulse.MainActivity;
import de.lucabose.anipulse.R;

/** Keeps the floating review button on screen while another app is in front. */
public class BubbleService extends Service {
    private static final String CHANNEL_ID = "anipulse_bubble";
    private static final String ACTION_STOP = "de.lucabose.anipulse.bubble.STOP";
    private static final int NOTIFICATION_ID = 73021;

    private static BubbleService instance;

    private WindowManager windowManager;
    private ImageView bubble;
    private WindowManager.LayoutParams bubbleParams;
    private TextView closeTarget;
    private ValueAnimator snapAnimator;

    static boolean isRunning() {
        return instance != null;
    }

    static void refreshVisibility() {
        if (instance != null) instance.updateBubble();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            // Must come first: Android kills the app if a started foreground service skips this.
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                buildNotification(),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                    : 0
            );
        } catch (RuntimeException e) {
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean stopRequested = intent != null && ACTION_STOP.equals(intent.getAction());
        if (stopRequested || !BubbleController.isEnabled(this) || !BubbleController.hasPermission(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        updateBubble();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        removeBubble();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (bubble != null) bubble.post(this::snapToEdge);
    }

    private Notification buildNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                getString(R.string.bubble_channel_name),
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }

        PendingIntent open = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        PendingIntent stop = PendingIntent.getService(
            this,
            NOTIFICATION_ID,
            new Intent(this, BubbleService.class).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_anipulse)
            .setColor(getColor(R.color.colorAccent))
            .setContentTitle(getString(R.string.bubble_notification_title))
            .setContentText(getString(R.string.bubble_notification_text))
            .setContentIntent(open)
            .addAction(0, getString(R.string.bubble_notification_stop), stop)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void updateBubble() {
        if (BubbleController.shouldShow() && BubbleController.hasPermission(this)) {
            showBubble();
        } else {
            removeBubble();
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private Point screenSize() {
        Point size = new Point();
        windowManager.getDefaultDisplay().getSize(size);
        return size;
    }

    private WindowManager.LayoutParams overlayParams(int size, int extraFlags) {
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            size,
            size,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | extraFlags,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;
        return params;
    }

    private void showBubble() {
        if (bubble != null) return;

        ImageView view = new ImageView(this);
        view.setImageResource(R.mipmap.ic_launcher_round);
        view.setContentDescription(getString(R.string.bubble_open));
        view.setAlpha(0.92f);
        view.setElevation(dp(6));

        // The button sits at the screen edge, where a drag would otherwise be the back gesture.
        ViewCompat.setSystemGestureExclusionRects(
            view,
            Collections.singletonList(new Rect(0, 0, dp(56), dp(56)))
        );

        WindowManager.LayoutParams params = overlayParams(dp(56), 0);
        Point screen = screenSize();
        int[] saved = BubbleController.loadPosition(this);
        params.x = saved != null ? saved[0] : screen.x;
        params.y = saved != null ? saved[1] : screen.y / 3;
        clampToScreen(params, screen);

        attachTouchHandling(view, params);
        view.setOnClickListener(v -> openReviewWindow());

        try {
            windowManager.addView(view, params);
            bubble = view;
            bubbleParams = params;
        } catch (RuntimeException ignored) {
            // Permission was withdrawn in the meantime.
        }
    }

    private void removeBubble() {
        if (snapAnimator != null) snapAnimator.cancel();
        hideCloseTarget();
        if (bubble != null) {
            windowManager.removeView(bubble);
            bubble = null;
            bubbleParams = null;
        }
    }

    private void openReviewWindow() {
        startActivity(
            new Intent(this, ReviewOverlayActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        );
    }

    private void clampToScreen(WindowManager.LayoutParams params, Point screen) {
        params.x = Math.max(0, Math.min(params.x, screen.x - params.width));
        params.y = Math.max(0, Math.min(params.y, screen.y - params.height));
    }

    @SuppressLint("ClickableViewAccessibility")
    private void attachTouchHandling(View view, WindowManager.LayoutParams params) {
        final int touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        view.setOnTouchListener(new View.OnTouchListener() {
            private float downX;
            private float downY;
            private int startX;
            private int startY;
            private boolean dragging;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        if (snapAnimator != null) snapAnimator.cancel();
                        downX = event.getRawX();
                        downY = event.getRawY();
                        startX = params.x;
                        startY = params.y;
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = event.getRawX() - downX;
                        float dy = event.getRawY() - downY;
                        if (!dragging && Math.hypot(dx, dy) < touchSlop) return true;
                        if (!dragging) {
                            dragging = true;
                            showCloseTarget();
                        }
                        params.x = startX + Math.round(dx);
                        params.y = startY + Math.round(dy);
                        clampToScreen(params, screenSize());
                        windowManager.updateViewLayout(v, params);
                        highlightCloseTarget(isOverCloseTarget(event));
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!dragging) {
                            v.performClick();
                            return true;
                        }
                        boolean close = isOverCloseTarget(event);
                        hideCloseTarget();
                        if (close) {
                            stopSelf();
                        } else {
                            snapToEdge();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        hideCloseTarget();
                        if (dragging) snapToEdge();
                        return true;
                    default:
                        return false;
                }
            }
        });
    }

    private void snapToEdge() {
        if (bubble == null) return;
        final View view = bubble;
        final WindowManager.LayoutParams params = bubbleParams;
        Point screen = screenSize();
        clampToScreen(params, screen);
        int targetX = params.x + params.width / 2 < screen.x / 2 ? 0 : screen.x - params.width;
        BubbleController.savePosition(this, targetX, params.y);

        snapAnimator = ValueAnimator.ofInt(params.x, targetX);
        snapAnimator.setDuration(160);
        snapAnimator.addUpdateListener(animation -> {
            if (bubble != view) return;
            params.x = (int) animation.getAnimatedValue();
            windowManager.updateViewLayout(view, params);
        });
        snapAnimator.start();
    }

    private void showCloseTarget() {
        if (closeTarget != null) return;
        TextView target = new TextView(this);
        target.setText("✕");
        target.setTextColor(Color.WHITE);
        target.setTextSize(24);
        target.setGravity(Gravity.CENTER);
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(Color.parseColor("#CC1F2937"));
        target.setBackground(circle);

        WindowManager.LayoutParams params = overlayParams(
            dp(64),
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        );
        params.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        params.y = dp(48);
        windowManager.addView(target, params);
        closeTarget = target;
    }

    private boolean isOverCloseTarget(MotionEvent event) {
        if (closeTarget == null) return false;
        int[] location = new int[2];
        closeTarget.getLocationOnScreen(location);
        float centerX = location[0] + closeTarget.getWidth() / 2f;
        float centerY = location[1] + closeTarget.getHeight() / 2f;
        return Math.hypot(event.getRawX() - centerX, event.getRawY() - centerY) < dp(64);
    }

    private void highlightCloseTarget(boolean active) {
        if (closeTarget == null) return;
        ((GradientDrawable) closeTarget.getBackground()).setColor(
            Color.parseColor(active ? "#E6E11D48" : "#CC1F2937")
        );
    }

    private void hideCloseTarget() {
        if (closeTarget == null) return;
        windowManager.removeView(closeTarget);
        closeTarget = null;
    }
}
