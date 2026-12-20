import type { Metadata } from "next";
import Link from "next/link";
import { BrandLockup } from "@/components/ui/brand-logo";
import { RELEASE_NAME } from "@/lib/downloads/release";
import { BetaDownloads } from "./beta-downloads";
import styles from "./beta.module.css";

// For invited testers: nothing links here, it isn't in the sitemap, and search
// engines are asked to leave it out. That keeps it quiet, not locked: anyone
// with the address can use it.
export const metadata: Metadata = {
  title: "Studenv Beta",
  description: "Beta apps for Studenv testers.",
  robots: { index: false, follow: false },
};

export default function BetaPage() {
  return (
    <main className={styles.page}>
      <div className={styles.wrap}>
        <Link href="/" aria-label="Studenv home">
          <BrandLockup variant="badge" width={32} height={32} textClassName={styles.name} className={styles.brand} />
        </Link>
        <p className={styles.kicker}>{RELEASE_NAME} · for testers</p>
        <h1>Get the Studenv app.</h1>
        <p className={styles.intro}>
          You use the same account and see the same work as on the website. The apps need the internet. This is a beta, so
          expect some rough edges. Please don’t pass this page on, and <Link href="/contact">tell us what goes wrong</Link>:
          your device, what you did and what happened.
        </p>
        <BetaDownloads />
        <p className={styles.foot}>
          Your device may warn you, because Studenv isn’t registered with the paid app-signing programmes. Download it
          only from this page.
        </p>
      </div>
    </main>
  );
}
