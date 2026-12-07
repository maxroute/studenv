"use client";

import dynamic from "next/dynamic";

const StudyPdfViewer = dynamic(() => import("@/components/pdf/study-pdf-viewer").then((mod) => mod.StudyPdfViewer), { ssr: false });

type Props = {
  assetId: string;
  title: string;
  /** Pins a page into the note; the viewer stays open so more pages can be pinned. */
  onPin?: (page: number) => void;
  onClose: () => void;
  initialPage?: number;
};

/** A PDF opened from a page or from Rangan: the study reader, with pen, highlighter, notes, search and pinning. */
export function NotePdfViewer(props: Props) {
  return <StudyPdfViewer {...props} onTop />;
}
