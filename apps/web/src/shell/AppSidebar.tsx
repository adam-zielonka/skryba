import { BookOpenText, CalendarDays, ChartColumn, CloudOff, Feather, FolderOpen, Inbox, LoaderCircle, Maximize, Minimize, PenLine, Plus, Search, Settings, Sun } from "lucide-react";
import type { ShelfKind, ShelfView } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { useFullscreen } from "../lib/fullscreen.ts";
import { type CommandId, keyHint, useKeys, withHint } from "../lib/keys.ts";
import { KIND_META, tintOf } from "../lib/meta.ts";
import { type Route, href } from "../lib/router.ts";
import type { SyncState } from "../sync.ts";
import { useShell } from "./context.ts";

const GROUP_ICON: Record<ShelfKind, typeof BookOpenText> = { book: BookOpenText, collection: FolderOpen, journal: CalendarDays };

/** Pełny ekran: tylko tam, gdzie przeglądarka to umie i gdzie jest po co (`useFullscreen`). */
function FullscreenItem() {
  const screen = useFullscreen();
  const keys = useKeys();
  if (!screen.offered) return null;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={screen.toggle} tooltip={withHint(screen.label, keyHint("fullscreen", keys))}>
        {screen.on ? <Minimize /> : <Maximize />} <span>{screen.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar({
  route,
  shelves,
  activeShelf,
  inboxCount,
  state,
}: {
  route: Route;
  shelves: ShelfView[];
  activeShelf: string | null;
  inboxCount: number;
  state: SyncState;
}) {
  const shell = useShell();

  const group = (kind: ShelfKind) => {
    const list = shelves.filter((s) => s.kind === kind);
    const Icon = GROUP_ICON[kind];
    return (
      <SidebarGroup>
        <SidebarGroupLabel>{KIND_META[kind].plural}</SidebarGroupLabel>
        <SidebarGroupAction title={`Dodaj: ${KIND_META[kind].label.toLowerCase()}`} onClick={() => shell.newShelf(kind)}>
          <Plus /> <span className="sr-only">Dodaj: {KIND_META[kind].label.toLowerCase()}</span>
        </SidebarGroupAction>
        <SidebarGroupContent>
          <SidebarMenu>
            {kind === "journal" && list.length > 1 && (
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={route.name === "journal"} tooltip="Wszystkie wpisy">
                  <a href={href({ name: "journal" })}>
                    <CalendarDays /> <span>Wszystkie wpisy</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {list.map((shelf) => (
              <SidebarMenuItem key={shelf.name}>
                <SidebarMenuButton asChild isActive={activeShelf === shelf.name} tooltip={shelf.name}>
                  <a href={href({ name: "shelf", shelf: shelf.name })}>
                    {kind === "journal" ? (
                      <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
                        <span className="size-2.5 rounded-full" style={{ background: tintOf(shelf) }} />
                      </span>
                    ) : (
                      <Icon />
                    )}
                    <span>{shelf.name}</span>
                  </a>
                </SidebarMenuButton>
                <SidebarMenuBadge>{kind === "book" ? shelf.works.filter((w) => (w.role ?? "manuscript") === "manuscript").length : shelf.works.length}</SidebarMenuBadge>
              </SidebarMenuItem>
            ))}
            {list.length === 0 && (
              <SidebarMenuItem>
                <SidebarMenuButton className="text-muted-foreground" onClick={() => shell.newShelf(kind)} tooltip={`Dodaj: ${KIND_META[kind].label.toLowerCase()}`}>
                  <Plus /> <span>Dodaj pierwszą pozycję</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  };

  // Dymki zwiniętego paska i przycisk szukania pokazują skróty, które autor ma teraz ustawione.
  const keys = useKeys();
  const tip = (label: string, command: CommandId) => withHint(label, keyHint(command, keys));
  const searchKey = keyHint("search", keys);

  const status =
    state.link === "auth"
      ? { icon: CloudOff, text: "Logowanie wygasło" }
      : state.link !== "online"
        ? // Serwer, który odpowiada, a kanału zmian nie otwiera, to nie brak sieci: napis ma się zgadzać z komunikatem.
          { icon: CloudOff, text: `${state.blocked ? "Brak połączenia" : "Bez sieci"} · ${state.pendingCount > 0 ? `czeka: ${state.pendingCount}` : "zapis lokalny"}` }
        : state.pendingCount > 0
          ? { icon: LoaderCircle, text: "Wysyłam zmiany…" }
          : null;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="gap-3">
        <a href={href({ name: "home" })} className="flex h-8 items-center gap-2 px-2 font-serif text-lg font-semibold group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <Feather className="size-5 shrink-0 text-primary" aria-hidden />
          <span className="group-data-[collapsible=icon]:hidden">Skryba</span>
        </a>
        <div className="flex flex-col gap-1.5 group-data-[collapsible=icon]:hidden">
          <Button onClick={shell.capture} className="justify-start">
            <PenLine data-icon="inline-start" /> Nowy zapisek
          </Button>
          <Button variant="outline" onClick={shell.search} className="justify-start bg-background text-muted-foreground">
            <Search data-icon="inline-start" /> <span className="flex-1 text-left">Szukaj…</span>
            {searchKey && <Kbd>{searchKey}</Kbd>}
          </Button>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem className="hidden group-data-[collapsible=icon]:block">
                <SidebarMenuButton onClick={shell.capture} tooltip={tip("Nowy zapisek", "capture")}>
                  <PenLine /> <span>Nowy zapisek</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem className="hidden group-data-[collapsible=icon]:block">
                <SidebarMenuButton onClick={shell.search} tooltip={tip("Szukaj", "search")}>
                  <Search /> <span>Szukaj</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={route.name === "home"} tooltip={tip("Dziś", "home")}>
                  <a href={href({ name: "home" })}>
                    <Sun /> <span>Dziś</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={route.name === "inbox"} tooltip={tip("Zebrane", "inbox")}>
                  <a href={href({ name: "inbox" })}>
                    <Inbox /> <span>Zebrane</span>
                  </a>
                </SidebarMenuButton>
                {inboxCount > 0 && <SidebarMenuBadge className="rounded-full bg-primary px-1.5 text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">{inboxCount}</SidebarMenuBadge>}
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {group("book")}
        {group("collection")}
        {group("journal")}
      </SidebarContent>
      <SidebarFooter>
        {status && (
          <p className="flex items-center gap-2 px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden" role="status">
            <status.icon className={`size-3.5 shrink-0 ${status.icon === LoaderCircle ? "animate-spin" : ""}`} aria-hidden /> {status.text}
          </p>
        )}
        <SidebarMenu>
          <FullscreenItem />
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={route.name === "stats"} tooltip={tip("Statystyki", "stats")}>
              <a href={href({ name: "stats" })}>
                <ChartColumn /> <span>Statystyki</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={route.name === "settings"} tooltip={tip("Ustawienia", "settings")}>
              <a href={href({ name: "settings" })}>
                <Settings /> <span>Ustawienia</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
