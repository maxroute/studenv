"use client";

import type { ReactNode } from "react";
import useSWR from "swr";
import { ArrowLeft, CalendarPlus, ChevronRight, type LucideIcon } from "lucide-react";
import { apiFetcher } from "@/lib/client/fetcher";
import { CalendarFeedSection } from "@/components/settings/calendar-feed-section";
import { NotionImportSection } from "@/components/settings/notion-import-section";
import { ObsidianImportSection } from "@/components/settings/obsidian-import-section";
import { brandIcon } from "./brand-icons";
import styles from "./connectors-section.module.css";

export type ConnectorId = "obsidian" | "notion" | "calendar-feed";

/** A lucide icon or a brand mark. */
type Mark = LucideIcon | ReturnType<typeof brandIcon>;

type Ready = {
  id: ConnectorId;
  name: string;
  description: string;
  icon: Mark;
  panel: () => ReactNode;
};

type Soon = { name: string; description: string; icon: Mark };

const READY: Ready[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    description: "Import a vault: notes become pages, folders become collections.",
    icon: brandIcon("obsidian"),
    panel: () => <ObsidianImportSection />,
  },
  {
    id: "notion",
    name: "Notion",
    description: "Import an export: pages keep their sub-pages, databases become tables.",
    icon: brandIcon("notion"),
    panel: () => <NotionImportSection />,
  },
  {
    id: "calendar-feed",
    name: "Apple & Google Calendar",
    description: "See your planner tasks in your calendar app with a private link.",
    icon: brandIcon("googleCalendar"),
    panel: () => <CalendarFeedSection />,
  },
];

const SOON: Soon[] = [
  { name: "Calendar subscriptions", description: "Show a school timetable or any calendar link in your Planner.", icon: CalendarPlus },
  { name: "Google Calendar sync", description: "Keep events and tasks in step with your Google Calendar.", icon: brandIcon("googleCalendar") },
  { name: "Todoist", description: "Bring your Todoist tasks into the Planner.", icon: brandIcon("todoist") },
];

export const CONNECTOR_IDS: readonly ConnectorId[] = READY.map((connector) => connector.id);

export function isConnectorId(value: string | null): value is ConnectorId {
  return value !== null && (CONNECTOR_IDS as readonly string[]).includes(value);
}

/** What a card says about its connector. */
function useStatus(id: ConnectorId): { label: string; on: boolean } {
  // Same key as the calendar panel, so opening it reuses this answer.
  const { data } = useSWR<{ enabled: boolean }>(id === "calendar-feed" ? "/api/user/calendar-feed" : null, apiFetcher);
  if (id === "calendar-feed") return data?.enabled ? { label: "On", on: true } : { label: data ? "Off" : "…", on: false };
  return { label: "Import", on: false };
}

function ReadyCard({ connector, onOpen }: { connector: Ready; onOpen: (id: ConnectorId) => void }) {
  const status = useStatus(connector.id);
  const Icon = connector.icon;
  return (
    <li>
      <button type="button" className={styles.card} onClick={() => onOpen(connector.id)}>
        <span className={styles.icon} aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className={styles.text}>
          <span className={styles.nameRow}>
            <span className={styles.name}>{connector.name}</span>
            <span className={`${styles.status}${status.on ? ` ${styles.on}` : ""}`}>{status.label}</span>
          </span>
          <span className={styles.description}>{connector.description}</span>
        </span>
        <ChevronRight size={16} className={styles.chevron} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Settings ▸ Connectors: every outside tool in one place; each card opens its own panel. */
export function ConnectorsSection({ open, onOpen }: { open: ConnectorId | null; onOpen: (id: ConnectorId | null) => void }) {
  const current = READY.find((connector) => connector.id === open);
  if (current) {
    return (
      <>
        <button type="button" className={styles.back} onClick={() => onOpen(null)}>
          <ArrowLeft size={14} aria-hidden="true" />
          All connectors
        </button>
        {current.panel()}
      </>
    );
  }

  return (
    <section className="panel settings-panel">
      <div className="panel-head">
        <h2>Connectors</h2>
        <p>Bring in what you already have in other apps, and send your Studenv plans out to them.</p>
      </div>
      <ul className={styles.grid}>
        {READY.map((connector) => (
          <ReadyCard key={connector.id} connector={connector} onOpen={onOpen} />
        ))}
      </ul>
      <h3 className={styles.heading}>Coming soon</h3>
      <ul className={styles.grid}>
        {SOON.map((connector) => {
          const Icon = connector.icon;
          return (
            <li key={connector.name} className={`${styles.card} ${styles.soon}`}>
              <span className={styles.icon} aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className={styles.text}>
                <span className={styles.nameRow}>
                  <span className={styles.name}>{connector.name}</span>
                  <span className={styles.status}>Soon</span>
                </span>
                <span className={styles.description}>{connector.description}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
