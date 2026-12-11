"use client";

import { useParams } from "next/navigation";
import { WorkDetailClient } from "../WorkDetailClient";

export default function WorkDetailPage() {
  const params = useParams();
  const id = (params?.id as string) || "";
  return <WorkDetailClient workId={id} />;
}
