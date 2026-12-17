package de.lucabose.anipulse.widget;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;

public final class WidgetExecutors {
    private WidgetExecutors() {}

    public static final ExecutorService WIDGET_IO = Executors.newSingleThreadExecutor(
        namedFactory("anipulse-widget-io")
    );

    public static final ExecutorService COVER_FETCH = Executors.newSingleThreadExecutor(
        namedFactory("anipulse-cover-fetch")
    );

    private static ThreadFactory namedFactory(final String name) {
        return runnable -> {
            Thread thread = new Thread(runnable, name);
            thread.setDaemon(true);
            return thread;
        };
    }
}
