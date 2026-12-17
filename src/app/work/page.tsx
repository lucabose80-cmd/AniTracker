"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { WorkDetailClient } from "./WorkDetailClient";

function WorkQueryContent() {
  const searchParams = useSearchParams();
  const id = (searchParams?.get("id") || "").trim();

  if (!id) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-sm text-gray-400 mb-4">Kein Werk ausgewählt.</p>
        <Link
          href="/library"
          className="inline-flex items-center rounded-xl bg-accent px-4 py-2 text-xs font-bold text-white"
        >
          Zur Bibliothek
        </Link>
      </div>
    );
  }

  return <WorkDetailClient workId={id} />;
}

export default function WorkQueryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        </div>
      }
    >
      <WorkQueryContent />
    </Suspense>
  );
}
