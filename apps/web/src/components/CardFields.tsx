import { type CardKind, MAX_ALIAS, MAX_ALIASES, type Work, boundedAliases, cleanAliases } from "@skryba/core";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Inne nazwy wpisane w jednym polu, po przecinku. `cut` mówi, że karta nie zmieściła wszystkiego,
 * co autor wpisał: nazw jest za dużo albo któraś jest za długa.
 */
export function aliasesFrom(field: string): { aliases: string[]; cut: boolean } {
  const typed = cleanAliases(field.split(","));
  const aliases = boundedAliases(typed);
  return { aliases, cut: aliases.length !== typed.length || aliases.some((name, index) => name !== typed[index]) };
}

export const ALIAS_BOUNDS = `Karta mieści najwyżej ${MAX_ALIASES} innych nazw, każdą do ${MAX_ALIAS} znaków.`;

/** To, co okno szczegółów trzyma o karcie: wybór autora i stan z chwili otwarcia okna. */
export interface CardDraft {
  kind: CardKind | "none";
  aliases: string;
  was: { kind: CardKind | "none"; aliases: string };
}

export function cardDraft(work: Pick<Work, "card" | "aliases">): CardDraft {
  const was = { kind: work.card ?? ("none" as const), aliases: (work.aliases ?? []).join(", ") };
  return { ...was, was };
}

/**
 * Pola zdarzenia `work.updated`, które autor zmienił w tym bloku; `null`, gdy innych nazw jest za dużo
 * albo któraś jest za długa (uwaga stoi wtedy przy polu, a okno się nie zamyka).
 */
export function cardChanges(draft: CardDraft): { card?: CardKind | null; aliases?: string[] } | null {
  const card = draft.kind !== draft.was.kind ? { card: draft.kind === "none" ? null : draft.kind } : {};
  // Inne nazwy widać tylko przy karcie, więc tylko wtedy autor mógł je zmienić.
  if (draft.kind === "none" || draft.aliases === draft.was.aliases) return card;
  const { aliases, cut } = aliasesFrom(draft.aliases);
  return cut ? null : { ...card, aliases };
}

const KINDS: { value: CardDraft["kind"]; label: string }[] = [
  { value: "none", label: "Zwykła notatka" },
  { value: "character", label: "Karta postaci" },
  { value: "place", label: "Karta miejsca" },
];

/**
 * Pola okna „Szczegóły tekstu” dla notatki książki: czy jest kartą postaci albo miejsca i pod jakimi nazwami.
 * To komórki siatki tego okna, nie osobny blok: rodzaj staje obok „Miejsca w książce”, a okno z kartą
 * mieści się w ekranie komputera bez przewijania do przycisków.
 */
export function CardFields({ value, onChange }: { value: CardDraft; onChange(next: CardDraft): void }) {
  const over = value.kind !== "none" && aliasesFrom(value.aliases).cut;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="work-card">Rodzaj notatki</Label>
        <Select value={value.kind} onValueChange={(kind) => onChange({ ...value, kind: kind as CardDraft["kind"] })}>
          <SelectTrigger id="work-card" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {value.kind !== "none" && (
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="work-aliases">Inne nazwy</Label>
          <Input id="work-aliases" value={value.aliases} onChange={(e) => onChange({ ...value, aliases: e.target.value })} placeholder="np. Witek, pan Kowalski" aria-invalid={over || undefined} aria-describedby="work-aliases-hint" />
          <p id="work-aliases-hint" className={over ? "text-xs leading-relaxed text-destructive" : "text-xs leading-relaxed text-muted-foreground"} role={over ? "alert" : undefined}>
            {over ? ALIAS_BOUNDS : "Nazwą karty jest tytuł tekstu; tu dopisz inne, po przecinku. Odmianę Skryba rozpoznaje sam, a wielka litera ma znaczenie: „Róża” to nie „róża”."}
          </p>
        </div>
      )}
    </>
  );
}
