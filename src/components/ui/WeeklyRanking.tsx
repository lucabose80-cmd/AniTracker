"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Trophy } from "lucide-react";
import { CalendarOverride } from "@/lib/db/calendar";
import { workHref } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import {
  loadWeeklyRanking,
  WeeklyRankingData,
  WeeklyRankingItem,
} from "@/lib/weeklyRankingData";
import { getAniListTitle } from "@/types/anilist";
import type { EpisodeFeedback } from "@/types/database";

const RANK_CLASSES = [
  "bg-amber-400 text-black",
  "bg-slate-300 text-black",
  "bg-orange-600 text-white",
];

interface WeeklyRankingProps {
  /** null, solange die Bewertungen noch laden */
  feedback: EpisodeFeedback[] | null;
  calendarOverrides: Record<string, CalendarOverride>;
}

function formatDay(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Europe/Berlin",
  });
}

function formatScore(value: number): string {
  return value.toLocaleString("de-DE", { maximumFractionDigits: 2 });
}

function getItemKey(item: WeeklyRankingItem): string {
  return `${item.work_id}_${item.episode}`;
}

export function WeeklyRanking({
  feedback,
  calendarOverrides,
}: WeeklyRankingProps) {
  const contentType = useAppStore((s) => s.contentType);
  const setContentType = useAppStore((s) => s.setContentType);
  const [data, setData] = useState<WeeklyRankingData | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!feedback) return;
    let cancelled = false;
    loadWeeklyRanking(feedback, calendarOverrides)
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setFailed(false);
      })
      .catch((err) => {
        console.error("Failed to load weekly ranking:", err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [feedback, calendarOverrides]);

  const isManga = contentType === "MANGA";
  const items = (isManga ? data?.manga : data?.anime) ?? [];
  const selected = items.find((item) => getItemKey(item) === selectedKey);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-white flex items-center gap-2 min-w-0">
          <Trophy className="w-4 h-4 text-accent-text shrink-0" />
          <span>
            Wochen-Ranking
            {data && (
              <span className="ml-1.5 text-[11px] font-medium text-gray-400 whitespace-nowrap">
                {formatDay(data.week.startSec)} –{" "}
                {formatDay(data.week.startSec + 6.5 * 86400)}
              </span>
            )}
          </span>
        </h2>
        <div className="flex items-center rounded-full bg-surface-elevated border border-gray-800 p-0.5 shrink-0">
          {(["ANIME", "MANGA"] as const).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={contentType === type}
              onClick={() => setContentType(type)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition-colors ${
                contentType === type
                  ? "bg-accent text-white"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              {type === "ANIME" ? "Anime" : "Manga"}
            </button>
          ))}
        </div>
      </div>

      {!data && !failed ? (
        <div className="h-16 rounded-xl bg-surface border border-white/5 animate-pulse" />
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-400">
          {!data
            ? "Ranking konnte nicht geladen werden."
            : `Noch keine bewerteten ${isManga ? "Kapitel" : "Folgen"} aus der letzten Woche.`}
        </p>
      ) : (
        <ol className="flex gap-2 overflow-x-auto scrollbar-hide">
          {items.map((item, idx) => {
            const key = getItemKey(item);
            const isSelected = key === selectedKey;
            const cover =
              item.media.coverImage?.medium || item.media.coverImage?.large;
            return (
              <li key={key} className="shrink-0">
                <button
                  type="button"
                  aria-expanded={isSelected}
                  aria-label={`Platz ${idx + 1}: ${getAniListTitle(
                    item.media,
                    `Werk #${item.work_id}`
                  )}`}
                  onClick={() => setSelectedKey(isSelected ? null : key)}
                  className={`relative block w-12 h-16 rounded-lg overflow-hidden bg-gray-800 border transition-colors ${
                    isSelected ? "border-accent-border-strong" : "border-white/10"
                  }`}
                >
                  {cover && (
                    <img
                      src={cover}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  )}
                  <span
                    className={`absolute top-0 left-0 min-w-5 h-5 px-1 rounded-br-lg text-[11px] font-bold flex items-center justify-center ${
                      RANK_CLASSES[idx] ?? "bg-black/75 text-white"
                    }`}
                  >
                    {idx + 1}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {selected && (
        <Link
          href={workHref(selected.work_id)}
          className="flex items-center gap-1.5 text-[11px] text-gray-400 hover:text-gray-200 transition-colors"
        >
          <span className="font-bold text-white truncate">
            {getAniListTitle(selected.media, `Werk #${selected.work_id}`)}
          </span>
          <span className="whitespace-nowrap">
            {isManga ? "Kap." : "Folge"} {selected.episode} · Ø{" "}
            {formatScore(selected.average)} ({selected.count}{" "}
            {selected.count === 1 ? "Bewertung" : "Bewertungen"})
          </span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        </Link>
      )}
    </section>
  );
}
