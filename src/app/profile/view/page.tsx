"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PublicProfileClient } from "../PublicProfileClient";

function PublicProfileQueryContent() {
  const searchParams = useSearchParams();
  const id = (searchParams?.get("id") || "").trim();

  if (!id) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-sm text-gray-400 mb-4">Kein Profil ausgewählt.</p>
        <Link
          href="/"
          className="inline-flex items-center rounded-xl bg-accent px-4 py-2 text-xs font-bold text-white"
        >
          Zum Feed
        </Link>
      </div>
    );
  }

  return <PublicProfileClient userId={id} />;
}

export default function PublicProfileQueryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        </div>
      }
    >
      <PublicProfileQueryContent />
    </Suspense>
  );
}
