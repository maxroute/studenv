package online.studenv.app.blocking;

/** How long a block has left. Plain Java, checked by every build (src/check). */
final class BlockClock {
    private BlockClock() {}

    /**
     * Counted on the phone's running time, so changing the date or time zone
     * doesn't end or stretch a block. That count restarts with the phone; after
     * a restart the clock decides, for no longer than was asked for.
     */
    static long left(boolean samePhoneStart, long runningNow, long runningEnd, long clockNow, long clockEnd, long length) {
        long left = samePhoneStart ? runningEnd - runningNow : clockEnd - clockNow;
        return Math.max(0, Math.min(left, length));
    }
}
