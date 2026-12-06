// The models a student can pick as Rangan's brain. Pure and client-safe: the
// panel shows these labels, the server puts the chosen one first in its chain.

export const RANGAN_MODEL_CHOICES = [
  { id: "auto", label: "Auto", hint: "Best free model that's available" },
  { id: "groq-large", label: "GPT-OSS 120B", hint: "Strong reasoning, fast" },
  { id: "cloudflare", label: "Llama 3.3 70B", hint: "Meta's open model" },
] as const;

export type RanganModelChoice = (typeof RANGAN_MODEL_CHOICES)[number]["id"];
/** The choices that name a model, as sent to the server ("auto" sends none). */
export type RanganModelId = Exclude<RanganModelChoice, "auto">;
export const RANGAN_MODEL_IDS = ["groq-large", "cloudflare"] as const satisfies readonly RanganModelId[];

export function isRanganModelChoice(value: unknown): value is RanganModelChoice {
  return RANGAN_MODEL_CHOICES.some((choice) => choice.id === value);
}

const MODEL_KEY = "studenv-rangan-model";

/** The student's pick on this device; "auto" when none is saved or storage is unavailable. */
export function readModelChoice(): RanganModelChoice {
  try {
    const saved = typeof window === "undefined" ? null : window.localStorage.getItem(MODEL_KEY);
    return isRanganModelChoice(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

export function saveModelChoice(choice: RanganModelChoice) {
  try {
    if (choice === "auto") window.localStorage.removeItem(MODEL_KEY);
    else window.localStorage.setItem(MODEL_KEY, choice);
  } catch {
    // Private mode or full storage: the pick lasts until reload.
  }
}
