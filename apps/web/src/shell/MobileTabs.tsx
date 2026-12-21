import { BookOpenText, CalendarDays, Inbox, PenLine, Sun } from "lucide-react";
import { type Route, href } from "../lib/router.ts";
import { useShell } from "./context.ts";

type Tab = "home" | "writing" | "journal" | "inbox";

/** Dolne zakładki na telefonie: cztery miejsca i przycisk zapisku pośrodku. */
export function MobileTabs({ active, inboxCount }: { active: Tab | null; inboxCount: number }) {
  const shell = useShell();
  const tab = (name: Tab, route: Route, label: string, Icon: typeof Sun, badge = 0) => (
    <a
      href={href(route)}
      aria-current={active === name ? "page" : undefined}
      className={`relative flex min-w-0 flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[0.6875rem] font-medium ${active === name ? "text-primary" : "text-muted-foreground"}`}
    >
      <span className="relative">
        <Icon className="size-[1.375rem]" aria-hidden />
        {badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] leading-4 font-semibold text-primary-foreground">
            {badge}
          </span>
        )}
      </span>
      {label}
    </a>
  );
  return (
    <nav aria-label="Główne" className="flex shrink-0 items-stretch border-t bg-sidebar safe-bottom md:hidden">
      {tab("home", { name: "home" }, "Dziś", Sun)}
      {tab("writing", { name: "writing" }, "Pisanie", BookOpenText)}
      <div className="flex flex-1 items-center justify-center">
        <button
          type="button"
          onClick={shell.capture}
          aria-label="Nowy zapisek"
          className="grid size-12 -translate-y-2 place-items-center rounded-full bg-primary text-primary-foreground shadow-md shadow-black/20 ring-4 ring-sidebar transition-transform active:scale-95"
        >
          <PenLine className="size-5" aria-hidden />
        </button>
      </div>
      {tab("journal", { name: "journal" }, "Dziennik", CalendarDays)}
      {tab("inbox", { name: "inbox" }, "Zebrane", Inbox, inboxCount)}
    </nav>
  );
}
