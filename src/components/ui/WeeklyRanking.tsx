"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Trophy } from "lucide-react";
import { CalendarOverride } from "@/lib/db/calendar";
import { workHref } from "@/lib/platform";
import { useAppStore } from "@/lib/store";
import { loadWeeklyRanking, WeeklyRankingData } from "@/lib/weeklyRankingData";
import { getAniListTitle } from "@/types/anilist";
import type { EpisodeFeedback } from "@/types/database";

const COLLAPSED_COUNT = 3;

const RANK_CLASSES = [
  "bg-amber-400/20 text-amber-300 border-amber-400/50",
  "bg-slate-300/15 text-slate-200 border-slate-300/40",
  "bg-orange-700/25 text-orange-300 border-orange-600/50",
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

export function WeeklyRanking({
  feedback,
  calendarOverrides,
}: WeeklyRankingProps) {
  const contentType = useAppStore((s) => s.contentType);
  const setContentType = useAppStore((s) => s.setContentType);
  const [data, setData] = useState<WeeklyRankingData | null>(null);
  const [failed, setFailed] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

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
  const visibleItems = isExpanded ? items : items.slice(0, COLLAPSED_COUNT);
  const missing = isManga ? data?.mangaWithoutSchedule ?? [] : [];

  return (
    <section className="flex flex-col gap-3">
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
        <div className="h-32 rounded-2xl bg-surface border border-white/5 animate-pulse" />
      ) : !data ? (
        <p className="bg-surface/70 border border-white/10 rounded-2xl p-3.5 text-xs text-gray-400">
          Ranking konnte nicht geladen werden.
        </p>
      ) : (
        <div className="bg-surface border border-white/10 rounded-2xl p-2 flex flex-col gap-1">
          {items.length === 0 ? (
            <p className="p-1.5 text-xs text-gray-400">
              Noch keine Bewertungen für{" "}
              {isManga
                ? "Kapitel, die diese Woche erschienen sind."
                : "Folgen, die diese Woche erschienen sind."}
            </p>
          ) : (
            <ol className="flex flex-col gap-1">
              {visibleItems.map((item, idx) => {
                const cover =
                  item.media.coverImage?.medium || item.media.coverImage?.large;
                return (
                  <li key={`${item.work_id}_${item.episode}`}>
                    <Link
                      href={workHref(item.work_id)}
                      className="flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-white/5 transition-colors"
                    >
                      <span
                        className={`w-7 h-7 rounded-full border text-xs font-bold flex items-center justify-center shrink-0 ${
                          RANK_CLASSES[idx] ??
                          "bg-white/5 text-gray-400 border-white/10"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      {cover ? (
                        <img
                          src={cover}
                          alt=""
                          className="w-9 h-12 rounded-lg object-cover bg-gray-800 shrink-0"
                        />
                      ) : (
                        <span className="w-9 h-12 rounded-lg bg-gray-800 shrink-0" />
                      )}
                      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                        <span className="text-xs font-bold text-white truncate">
                          {getAniListTitle(item.media, `Werk #${item.work_id}`)}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          {isManga ? "Kapitel" : "Folge"} {item.episode} ·{" "}
                          {item.count}{" "}
                          {item.count === 1 ? "Bewertung" : "Bewertungen"}
                        </span>
                      </span>
                      <span className="flex flex-col items-end shrink-0">
                        <span className="text-sm font-bold text-accent-text">
                          {formatScore(item.score)}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          Ø {formatScore(item.average)}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}

          {items.length > COLLAPSED_COUNT && (
            <button
              type="button"
              onClick={() => setIsExpanded((open) => !open)}
              aria-expanded={isExpanded}
              className="flex items-center justify-center gap-1 py-1.5 text-xs font-bold text-accent-text hover:text-accent-light transition-colors"
            >
              {isExpanded ? "Weniger anzeigen" : `Alle ${items.length} anzeigen`}
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  isExpanded ? "rotate-180" : ""
                }`}
              />
            </button>
          )}

          {items.length > 0 && (
            <p className="px-1.5 pb-1 text-[11px] text-gray-500 leading-snug">
              Je mehr Leute bewerten, desto näher liegt die Punktzahl am
              Durchschnitt (Ø).
            </p>
          )}
          {missing.length > 0 && (
            <p className="px-1.5 pb-1 text-[11px] text-amber-300/80 leading-snug">
              Nicht dabei, weil der Release-Rhythmus fehlt:{" "}
              {missing.map((m) => getAniListTitle(m)).join(", ")}.{" "}
              <Link href="/calendar" className="underline">
                Im Kalender einstellen
              </Link>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
