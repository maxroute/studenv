"use client";

import { to12Hour } from "@/lib/utils/clock-time";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { ArrowRight, ChevronLeft, ChevronRight, Clock, Flame, Moon, Pause, Play, Sun } from "lucide-react";
import { useDashboardNavigation } from "@/app/(dashboard)/dashboard-navigation";
import { FocusClock } from "@/components/shell/focus-clock";
import { PageLoader } from "@/components/ui/page-loader";
import { TaskCheck } from "@/components/ui/task-check";
import { useFocusHistory } from "@/hooks/use-focus-history";
import { useFocusStore } from "@/hooks/useFocusStore";
import { useItems } from "@/hooks/useItems";
import { usePlannerTasks } from "@/hooks/use-planner-tasks";
import { prepareFocusOnTask } from "@/lib/client/focus-task";
import { focusTotals, oldestOverdueLabel, weekSoFar } from "@/lib/client/home-summary";
import { openItemPage } from "@/lib/client/open-item-page";
import { groupOpenTasks } from "@/lib/client/planner-tasks";
import { dayKey, focusLabel } from "@/lib/client/study-calendar";
import { CardPreview, type PreviewSource } from "./card-preview";
import { TimerArt } from "./timer-art";
import styles from "./home.module.css";

type HomeTask = {
  id: string;
  title: string;
  category: string;
  status: string;
  dueDate: string | null;
  dueTime: string | null;
  estimatedDuration: number | null;
};

type ContinueEntry = { key: string; kind: "Page" | "Board" | "PDF" | "Video" | "Link"; title: string; updatedAt: string; open: () => void; source: PreviewSource };

const CONTINUE_LIMIT = 8;
const TODAY_LIMIT = 8;
const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * A row that scrolls sideways with no scrollbar: swipe it, turn the mouse wheel
 * over it, or use the arrows. At either end the wheel goes back to the page.
 */
function ScrollRow({ children }: { children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ left: false, right: false });

  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const look = () =>
      setEnds({ left: element.scrollLeft > 4, right: element.scrollLeft + element.clientWidth < element.scrollWidth - 4 });
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const room = event.deltaY > 0 ? element.scrollWidth - element.clientWidth - element.scrollLeft : element.scrollLeft;
      if (room <= 1) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    look();
    element.addEventListener("scroll", look, { passive: true });
    element.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(look);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", look);
      element.removeEventListener("wheel", onWheel);
      observer.disconnect();
    };
  }, [children]);

  const page = (way: 1 | -1) => row.current?.scrollBy({ left: way * row.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <div className={styles.rowWrap}>
      {ends.left ? (
        <button type="button" className={`${styles.arrow} ${styles.arrowLeft}`} onClick={() => page(-1)} aria-label="Scroll back">
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
      ) : null}
      <ul className={styles.scroller} ref={row}>
        {children}
      </ul>
      {ends.right ? (
        <button type="button" className={`${styles.arrow} ${styles.arrowRight}`} onClick={() => page(1)} aria-label="Scroll further">
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** The time now, to the second, on a 12-hour clock. It ticks on its own so the rest of Home doesn't redraw. */
function LiveClock() {
  const [time, setTime] = useState<Date | null>(null);
  useEffect(() => {
    setTime(new Date());
    const timer = window.setInterval(() => setTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const text = time?.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }) ?? "";
  const [digits, half] = text.split(/\s/);
  return (
    <p className={styles.clock} aria-label="Time now">
      {/* Every digit has the same slot, so the clock never shifts as it ticks. */}
      <span aria-hidden="true">
        {Array.from(digits || "--:--:--", (character, index) => (
          <i key={index} className={character === ":" ? styles.colon : styles.digit}>
            {character}
          </i>
        ))}
      </span>
      <span className="sr-only">{text}</span>
      <small>{half ?? ""}</small>
    </p>
  );
}

/** The student's first name and streak. The fuller numbers live on Focus and Achievements. */
async function viewerFetcher(url: string): Promise<{ viewer?: { firstName?: string }; stats?: { streak: number } }> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Not available");
  return response.json();
}

async function dataFetcher(url: string) {
  const response = await fetch(url);
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) throw new Error(json?.error ?? "Not available");
  return json.data;
}

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function ago(value: string, now: Date) {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return minutes < 2 ? "just now" : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  return days < 7 ? `${days} days ago` : new Date(value).toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

const taskDetail = (task: HomeTask) =>
  [task.dueTime ? to12Hour(task.dueTime) : null, task.estimatedDuration ? `${task.estimatedDuration} min` : null, task.category.charAt(0).toUpperCase() + task.category.slice(1)].filter(Boolean).join(" · ");

/** Home answers: what needs attention, and what should I do now? The Planner holds the rest. */
export function HomeScreen() {
  const router = useRouter();
  const { openScreen, openLink } = useDashboardNavigation();
  const viewer = useSWR("/api/dashboard", viewerFetcher);
  const tasks = usePlannerTasks<HomeTask>();
  const pages = useSWR<Array<{ id: string; title: string; updatedAt: string }>>("/api/notes", dataFetcher);
  const boards = useSWR<Array<{ id: string; title: string; updatedAt: string }>>("/api/library/boards", dataFetcher);
  const { items } = useItems({});
  const session = useFocusStore((state) => state.activeSession);
  // The date and greeting follow the student's clock, so they wait for the browser.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const week = weekSoFar(now ?? new Date());
  const history = useFocusHistory(week.from, week.to);

  const { next, today, overdue } = useMemo(() => {
    const groups = now ? groupOpenTasks(tasks.data ?? [], now) : [];
    const find = (key: string) => groups.find((group) => group.key === key)?.tasks ?? [];
    // An overdue task never stands in as the next one: it has its own line.
    const late = find("overdue");
    return { next: find("today")[0] ?? null, today: find("today").slice(0, TODAY_LIMIT), overdue: { count: late.length, since: now ? oldestOverdueLabel(late, now) : null } };
  }, [tasks.data, now]);

  const continueEntries = useMemo<ContinueEntry[]>(() => {
    const entries: ContinueEntry[] = [
      ...(pages.data ?? []).map((page) => ({ key: `page:${page.id}`, kind: "Page" as const, title: page.title || "Untitled", updatedAt: page.updatedAt, open: () => router.push(`/notes/${page.id}`), source: { type: "page" as const, id: page.id } })),
      ...(boards.data ?? []).map((board) => ({ key: `board:${board.id}`, kind: "Board" as const, title: board.title || "Untitled board", updatedAt: board.updatedAt, open: () => router.push(`/workspaces/${board.id}`), source: { type: "board" as const, id: board.id } })),
      // Pages are already listed above; these are the saved files and links.
      ...items
        .filter((item) => item.type !== "note")
        .map((item) => ({
          key: `item:${item.id}`,
          kind: item.type === "pdf" ? ("PDF" as const) : item.type === "video" ? ("Video" as const) : ("Link" as const),
          title: item.title || "Untitled",
          updatedAt: String(item.updatedAt ?? item.createdAt),
          open: () => void openItemPage(item, router.push),
          source: { type: "item" as const, id: item.id, itemType: item.type, url: item.url, excerpt: item.excerpt },
        })),
    ];
    return entries.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, CONTINUE_LIMIT);
  }, [pages.data, boards.data, items, router]);

  async function complete(task: HomeTask) {
    const previous = tasks.data;
    void tasks.mutate(previous?.map((entry) => (entry.id === task.id ? { ...entry, status: "completed" } : entry)), { revalidate: false });
    try {
      const response = await fetch(`/api/planner/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error ?? "The task could not be updated.");
      toast.success("Task completed!");
      void tasks.mutate();
    } catch (error) {
      void tasks.mutate(previous, { revalidate: false });
      toast.error(error instanceof Error ? error.message : "The task could not be updated.");
    }
  }

  /** Starts the timer, and shows it. */
  function start(task: HomeTask | null) {
    const focus = useFocusStore.getState();
    if (task ? !prepareFocusOnTask(task) : focus.activeSession) toast("A focus session is already running.");
    else {
      if (useFocusStore.getState().selectedType !== "focus") focus.switchType("focus");
      focus.startTimer();
    }
    openScreen("/dashboard/focus");
  }

  const name = viewer.data?.viewer?.firstName;
  const paused = Boolean(session?.pausedAt);
  const streak = viewer.data?.stats?.streak;
  // Shown only when every number is known, so none is ever a placeholder zero.
  const stats = now && streak !== undefined && !history.loading && !history.error ? { streak, ...focusTotals(history.days, now) } : null;

  const weekStart = week.from;
  const bars = DAY_LETTERS.map((letter, index) => {
    const day = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + index);
    return { letter, ms: history.days.get(dayKey(day)) ?? 0, isToday: now ? dayKey(day) === dayKey(now) : false };
  });
  const longest = Math.max(...bars.map((bar) => bar.ms), 1);
  const Greeting = now && now.getHours() >= 6 && now.getHours() < 18 ? Sun : Moon;

  return (
    <div className={styles.home}>
      <header className={styles.top}>
        <div>
          <h1>
            <Greeting size={28} aria-hidden="true" />
            {now ? greeting(now.getHours()) : "Welcome back"}
            {name ? `, ${name}` : ""}
          </h1>
          <p>{now ? now.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" }) : " "}</p>
        </div>
        <LiveClock />
      </header>

      <section aria-labelledby="homeToday" className={styles.today}>
        <div className={styles.sectionHead}>
          <h2 id="homeToday">Today</h2>
          {overdue.count > 0 ? (
            <Link href="/dashboard/planner" onClick={(event) => openLink(event, "/dashboard/planner")} className={styles.oldChip}>
              <Clock size={13} aria-hidden="true" />
              {overdue.count} old task{overdue.count === 1 ? "" : "s"}
              <ArrowRight size={13} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
        {tasks.error && !tasks.data ? (
          <div className={styles.card}>
            <p className={styles.quiet}>Your tasks could not be loaded.</p>
            <button type="button" className={styles.plain} onClick={() => void tasks.mutate()}>Try again</button>
          </div>
        ) : !tasks.data || !now ? (
          <div className={styles.loading}>
            <PageLoader label="Opening your day" />
          </div>
        ) : today.length ? (
          <ScrollRow>
            {today.map((task) => (
              <li key={task.id} className={styles.task}>
                <TaskCheck checked={false} label={`Mark done: ${task.title}`} onToggle={() => void complete(task)} />
                <strong>{task.title}</strong>
                <small>{taskDetail(task)}</small>
                <button type="button" onClick={() => start(task)} aria-label={`Start focus on ${task.title}`}>
                  <Play size={13} aria-hidden="true" /> Focus
                </button>
              </li>
            ))}
          </ScrollRow>
        ) : (
          <div className={styles.card}>
            <p className={styles.quiet}>Nothing is due today.</p>
            <Link href="/dashboard/planner?plan=1" onClick={(event) => openLink(event, "/dashboard/planner?plan=1")} className={styles.plain}>Plan my day</Link>
          </div>
        )}
      </section>

      <div className={styles.hero}>
        {session ? (
          <Link href="/dashboard/focus" className={styles.lock} onClick={(event) => openLink(event, "/dashboard/focus")}>
            <small>{paused ? "Focus paused" : "In focus"} · {session.goal}</small>
            <strong>
              <FocusClock /> left
            </strong>
            <TimerArt />
            <i aria-hidden="true">{paused ? <Pause size={22} /> : <ArrowRight size={22} />}</i>
          </Link>
        ) : (
          <button type="button" className={styles.lock} onClick={() => start(next)}>
            <small>{next ? next.title : "Focus session"}</small>
            <strong>Start focus</strong>
            <TimerArt />
            <i aria-hidden="true"><Play size={22} /></i>
          </button>
        )}

        <Link href="/dashboard/planner" onClick={(event) => openLink(event, "/dashboard/planner")} className={styles.week} aria-label="Your study progress. Opens the Planner.">
          <span className={styles.weekHead}>
            <b>
              <Flame size={22} aria-hidden="true" />
              {stats?.streak ?? "–"}
            </b>
            <small>{stats ? `${focusLabel(stats.weekMs)} this week` : ""}</small>
          </span>
          <span className={styles.bars} aria-hidden="true">
            {bars.map((bar, index) => (
              <span key={index} className={bar.isToday ? styles.todayBar : undefined}>
                <i style={{ height: `${bar.ms ? Math.max(12, Math.round((bar.ms / longest) * 100)) : 6}%` }} />
                <small>{bar.letter}</small>
              </span>
            ))}
          </span>
        </Link>
      </div>

      {continueEntries.length ? (
        <section aria-labelledby="homeContinue">
          <h2 id="homeContinue">Jump back in</h2>
          <ScrollRow>
            {continueEntries.map((entry) => {
              return (
                <li key={entry.key}>
                  <button type="button" className={styles.cover} data-kind={entry.kind} onClick={entry.open} title={now ? `${entry.kind} · ${ago(entry.updatedAt, now)}` : entry.kind}>
                    <i aria-hidden="true">
                      <CardPreview source={entry.source} title={entry.title} />
                    </i>
                    <span>{entry.title}</span>
                    <small>{now ? `${entry.kind} · ${ago(entry.updatedAt, now)}` : entry.kind}</small>
                  </button>
                </li>
              );
            })}
          </ScrollRow>
        </section>
      ) : null}
    </div>
  );
}
