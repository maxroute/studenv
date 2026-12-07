"use client";

import dynamic from "next/dynamic";
import { FileNote } from "./file-note";

const StudyPdfViewer = dynamic(() => import("@/components/pdf/study-pdf-viewer").then((mod) => mod.StudyPdfViewer), { ssr: false });

type Props = {
  assetId: string;
  title: string;
  /** Pins a page into the note; the viewer stays open so more pages can be pinned. */
  onPin?: (page: number) => void;
  onClose: () => void;
  initialPage?: number;
  /** Opened from a page: the Study button (Rangan) sits over the reader. */
  study?: boolean;
};

/** A PDF opened from a page or from Rangan: the study reader, with pen, highlighter, notes, search and pinning. */
export function NotePdfViewer({ study = false, ...props }: Props) {
  return (
    <>
      <StudyPdfViewer {...props} layer={study ? "page" : "top"} />
      {/* No Notes here: the page is already open behind the reader. */}
      {study ? <FileNote fileRef={`asset:${props.assetId}`} title={props.title} notes={false} /> : null}
    </>
  );
}
