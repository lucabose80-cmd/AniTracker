"use client";

import { usePathname } from "next/navigation";
import { Header } from "@/components/layout/Header";
import { BottomNav } from "@/components/layout/BottomNav";
import { SplashScreen } from "@/components/ui/SplashScreen";
import { ServiceWorkerManager } from "@/components/ServiceWorkerManager";
import { NativeAppManager } from "@/components/NativeAppManager";
import { BreakReviewModal } from "@/components/BreakReviewModal";
import { ApkPromptModal } from "@/components/ApkPromptModal";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { ScrollToTop } from "@/components/ui/ScrollToTop";
import { FeedbackOverlay } from "@/components/ui/FeedbackOverlay";
import { isReviewOverlayPath } from "@/lib/nativeBubble";

export function AppChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // The floating review window runs next to the app: no navigation, and no second
  // copy of the background jobs (updates, notifications, widgets).
  if (isReviewOverlayPath(pathname)) {
    return (
      <>
        {children}
        <FeedbackOverlay />
      </>
    );
  }

  return (
    <SplashScreen>
      <Header />
      <OfflineBanner />
      <main className="flex-1 pb-24">{children}</main>
      <BottomNav />
      <ScrollToTop />
      <FeedbackOverlay />
      <ServiceWorkerManager />
      <NativeAppManager />
      <BreakReviewModal />
      <ApkPromptModal />
    </SplashScreen>
  );
}
