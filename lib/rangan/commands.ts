// Rangan's slash commands. Pure and client-safe.
//
// Rangan does things in the app (writes a page, draws a board, adds a task,
// plans revision, changes what's open) only when a command asks for it. A
// message without one is a question: the model thinks it through and answers,
// and nothing is guessed from its wording.

export const RANGAN_COMMANDS = [
  { name: "note", label: "Write a new page", example: "/note photosynthesis for class 10" },
  { name: "board", label: "Draw a board or mind map", example: "/board the French Revolution" },
  { name: "task", label: "Add tasks to the planner", example: "/task solve 5 problems before 9 pm" },
  { name: "plan", label: "Plan study over several days", example: "/plan my biology exam on Friday" },
  { name: "edit", label: "Change the open page or board", example: "/edit add 5 practice questions" },
  { name: "summarize", label: "Summarize a page or file", example: "/summarize" },
  { name: "quiz", label: "Quiz me on a page or file", example: "/quiz" },
  { name: "flashcards", label: "Make flashcards", example: "/flashcards" },
  { name: "explore", label: "What to study next", example: "/explore" },
] as const;

export type RanganCommand = (typeof RANGAN_COMMANDS)[number]["name"];
/** The commands the ask endpoint carries out; the rest run their own flows in the panel. */
export const ASK_COMMANDS = ["note", "board", "task", "edit"] as const satisfies readonly RanganCommand[];
export type AskCommand = (typeof ASK_COMMANDS)[number];

export function isAskCommand(value: string): value is AskCommand {
  return ASK_COMMANDS.some((name) => name === value);
}

/** "/note photosynthesis" → { command: "note", text: "photosynthesis" }; null when the message has no known command. */
export function parseCommand(message: string): { command: RanganCommand; text: string } | null {
  const match = /^\s*\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(message);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const command = RANGAN_COMMANDS.find((entry) => entry.name === name);
  return command ? { command: command.name, text: (match[2] ?? "").trim() } : null;
}

/** The commands a half-typed "/no" could mean, for the menu above the message box. */
export function matchingCommands(draft: string): Array<(typeof RANGAN_COMMANDS)[number]> {
  const match = /^\s*\/([a-z]*)$/i.exec(draft);
  if (!match) return [];
  const typed = match[1].toLowerCase();
  return RANGAN_COMMANDS.filter((entry) => entry.name.startsWith(typed));
}
