"use client";

import { useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { apiFetcher } from "@/lib/client/fetcher";
import { askConfirm } from "@/components/notes/note-dialogs";
import "@/components/notes/note-dialogs.css";

type FeedStatus = { enabled: boolean };
type NewFeed = { enabled: true; url: string };

const STATUS_KEY = "/api/user/calendar-feed";

/** The same feed address for calendar apps that subscribe through webcal. */
function webcalOf(url: string): string {
  return url.replace(/^https?:/, "webcal:");
}

function googleCalendarLink(url: string): string {
  return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalOf(url))}`;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Link copied.");
  } catch {
    toast.error("Couldn't copy. Select the link and copy it instead.");
  }
}

/** Settings ▸ Calendar: the private calendar feed of the planner's tasks. */
export function CalendarFeedSection() {
  const { data, error, isLoading, mutate } = useSWR<FeedStatus>(STATUS_KEY, apiFetcher);
  // The full link is shown only right after it is made: only its hash is kept.
  const [newUrl, setNewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = data?.enabled ?? false;

  const makeLink = async () => {
    if (enabled) {
      const sure = await askConfirm({
        title: "Make a new link?",
        message: "Calendars subscribed to the old link stop getting your tasks. You'll need to add the new link to them.",
        confirmText: "Make new link",
        danger: true,
      });
      if (!sure) return;
    }
    setBusy(true);
    try {
      const feed = await apiFetcher<NewFeed>(STATUS_KEY, { method: "POST", body: "{}" });
      setNewUrl(feed.url);
      await mutate({ enabled: true }, { revalidate: false });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't make the link. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    const sure = await askConfirm({
      title: "Turn off the calendar feed?",
      message: "Calendars subscribed to it stop getting your tasks. The tasks already in them may stay until the calendar refreshes.",
      confirmText: "Turn off",
      danger: true,
    });
    if (!sure) return;
    setBusy(true);
    try {
      await apiFetcher<FeedStatus>(STATUS_KEY, { method: "DELETE" });
      setNewUrl(null);
      await mutate({ enabled: false }, { revalidate: false });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't turn it off. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel settings-panel">
      <div className="panel-head">
        <h2>Calendar</h2>
        <p>
          See your planner tasks in Apple Calendar, Google Calendar or any calendar app. Tasks with a due date show up,
          and changes reach your calendar when it next refreshes. Google can take up to a day.
        </p>
      </div>

      {isLoading ? (
        <p className="field-hint">Loading…</p>
      ) : error ? (
        <div className="panel-actions settings-action-row">
          <p className="field-hint">We couldn&apos;t load your calendar settings.</p>
          <Button type="button" variant="ghost" onClick={() => void mutate()}>
            Try again
          </Button>
        </div>
      ) : newUrl ? (
        <div className="settings-form-grid">
          <label className="field-full field">
            <span>Your private calendar link</span>
            <input readOnly value={newUrl} onFocus={(event) => event.currentTarget.select()} />
            <p className="field-hint">
              Anyone with this link can see your tasks, so keep it private. It is shown only now: copy it or add it
              to your calendar before leaving this page.
            </p>
          </label>
          <div className="field-full panel-actions settings-action-row">
            <a className="sb-button" href={webcalOf(newUrl)}>
              Add to Apple Calendar
            </a>
            <a
              className="sb-button sb-button-ghost"
              href={googleCalendarLink(newUrl)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Add to Google Calendar
            </a>
            <Button type="button" variant="ghost" onClick={() => void copyText(newUrl)}>
              Copy link
            </Button>
          </div>
        </div>
      ) : enabled ? (
        <div className="settings-form-grid">
          <p className="field-full field-hint" role="status">
            Your calendar feed is on. For your privacy the link can&apos;t be shown again. To add it to another
            calendar, make a new link; the old one then stops working.
          </p>
          <div className="field-full panel-actions settings-action-row">
            <Button type="button" onClick={() => void makeLink()} disabled={busy}>
              Make a new link
            </Button>
            <Button type="button" variant="ghost" onClick={() => void turnOff()} disabled={busy}>
              Turn off
            </Button>
          </div>
        </div>
      ) : (
        <div className="panel-actions settings-action-row">
          <Button type="button" onClick={() => void makeLink()} disabled={busy}>
            {busy ? "Making link…" : "Make my calendar link"}
          </Button>
        </div>
      )}
    </section>
  );
}
