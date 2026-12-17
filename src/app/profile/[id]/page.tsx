"use client";

import { use } from "react";
import { PublicProfileClient } from "../PublicProfileClient";

export default function PublicProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  return <PublicProfileClient userId={resolvedParams.id} />;
}
