"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function SocialRedirectInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const query = new URLSearchParams();
    const activityId = searchParams?.get("activity_id");
    const commentId = searchParams?.get("comment_id");
    if (activityId) query.set("activity_id", activityId);
    if (commentId) query.set("comment_id", commentId);
    const qs = query.toString();
    router.replace(qs ? `/?${qs}` : "/");
  }, [router, searchParams]);

  return null;
}

export default function SocialPage() {
  return (
    <Suspense fallback={null}>
      <SocialRedirectInner />
    </Suspense>
  );
}
