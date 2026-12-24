import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { parseInline } from "@skryba/core";
import { type FormatKind, formatSpec } from "../src/lib/format.ts";

/**
 * Treść z zaznaczeniem zapisanym w tekście: `|` to kursor, `[` i `]` to brzegi zaznaczenia.
 * Wynik wraca w tym samym zapisie, więc test czyta się jak to, co autor widzi w edytorze.
 */
function run(marked: string, ...kinds: FormatKind[]): string {
  let anchor = marked.indexOf("[");
  let head: number;
  let doc: string;
  if (anchor >= 0) {
    doc = marked.replace("[", "");
    head = doc.indexOf("]");
    doc = doc.replace("]", "");
  } else {
    anchor = head = marked.indexOf("|");
    doc = marked.replace("|", "");
  }
  let state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
  for (const kind of kinds) state = state.update(formatSpec(state, kind)).state;
  const { from, to, empty } = state.selection.main;
  const text = state.doc.toString();
  return empty ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
}

describe("pogrubienie i kursywa", () => {
  it("wyróżnia zaznaczenie i zdejmuje wyróżnienie drugim naciśnięciem", () => {
    expect(run("To [ważne] słowo.", "bold")).toBe("To **[ważne]** słowo.");
    expect(run("To [ważne] słowo.", "bold", "bold")).toBe("To [ważne] słowo.");
    expect(run("To [ważne] słowo.", "italic")).toBe("To *[ważne]* słowo.");
    expect(run("To [ważne] słowo.", "italic", "italic")).toBe("To [ważne] słowo.");
    // Zaznaczenie razem ze znacznikami też je zdejmuje.
    expect(run("To [**ważne**] słowo.", "bold")).toBe("To [ważne] słowo.");
    expect(run("To [_ważne_] słowo.", "italic")).toBe("To [ważne] słowo.");
  });

  it("łączy oba kroje i rozdziela je z powrotem", () => {
    expect(run("To [ważne] słowo.", "bold", "italic")).toBe("To ***[ważne]*** słowo.");
    expect(run("To ***[ważne]*** słowo.", "bold")).toBe("To *[ważne]* słowo.");
    expect(run("To ***[ważne]*** słowo.", "italic")).toBe("To **[ważne]** słowo.");
    expect(run("To [***ważne***] słowo.", "italic")).toBe("To **[ważne]** słowo.");
  });

  it("znaczniki przylegają do słów, a nie do odstępów w zaznaczeniu", () => {
    expect(run("To[ ważne słowo ]tutaj.", "bold")).toBe("To **[ważne słowo]** tutaj.");
    expect(run("[   ]", "bold")).toBe("[   ]");
  });

  it("w zaznaczeniu z kilku wierszy każdy wiersz dostaje własne znaczniki, a znaczniki początku wiersza zostają na miejscu", () => {
    expect(run("[# Tytuł\n\n> cytat\n- punkt\n2. drugi\nzwykły]", "italic")).toBe("# *[Tytuł*\n\n> *cytat*\n- *punkt*\n2. *drugi*\n*zwykły]*");
    // Gdy część wierszy jest już wyróżniona, skrót dopełnia resztę; gdy wszystkie, zdejmuje.
    expect(run("[**raz**\ndwa]", "bold")).toBe("**[raz**\n**dwa]**");
    expect(run("[**raz**\n**dwa**]", "bold")).toBe("[raz\ndwa]");
    // Drugie naciśnięcie cofa pierwsze także wtedy, gdy zaznaczenie obejmuje kilka wierszy.
    expect(run("[raz\ndwa]", "bold", "bold")).toBe("[raz\ndwa]");
    expect(run("[raz\ndwa\ntrzy]", "italic", "italic")).toBe("[raz\ndwa\ntrzy]");
    expect(run("[raz\ndwa]", "bold", "italic", "bold", "italic")).toBe("[raz\ndwa]");
  });

  it("wyróżnienia w środku zaznaczenia zlewają się w jedno", () => {
    expect(run("[**raz** i **dwa**]", "bold")).toBe("**[raz i dwa]**");
    // Kroje nie są zagnieżdżane: każdy kawałek ma własne znaczniki, które składanie czyta jednoznacznie.
    expect(run("[raz *dwa* trzy]", "bold")).toBe("**[raz** ***dwa*** **trzy]**");
    expect(run("**raz**[ i dwa]", "bold")).toBe("**raz [i dwa]**");
  });

  it("fragment dłuższego wyróżnienia wychodzi z niego, a reszta zostaje wyróżniona", () => {
    expect(run("**mocne [słowa] tutaj**", "bold")).toBe("**mocne** [słowa] **tutaj**");
    expect(run("**[mocne] słowa tutaj**", "bold")).toBe("[mocne] **słowa tutaj**");
    expect(run("**mocne słowa [tutaj]**", "bold")).toBe("**mocne słowa** [tutaj]");
    // Podkreślniki w przepisanym fragmencie stają się gwiazdkami: w środku słowa podkreślnik nie jest znacznikiem.
    expect(run("__mocne [słowa] tutaj__", "bold")).toBe("**mocne** [słowa] **tutaj**");
    expect(run("**abc[de]fgh**", "bold")).toBe("**abc**[de]**fgh**");
  });

  /** Kroje kolejnych kawałków wiersza tak, jak odczyta je składanie do pliku. */
  const read = (text: string) => parseInline(text.replace(/[[\]|]/g, "")).map((inline) => `${inline.bold ? "B" : ""}${inline.italic ? "I" : ""}:${inline.text}`);

  it("pogrubienie w kursywie i kursywa w pogrubieniu dają zapis, który składanie czyta tak samo jak autor", () => {
    expect(run("*List pisany [ważne] kursywą.*", "bold")).toBe("*List pisany* ***[ważne]*** *kursywą.*");
    expect(read(run("*List pisany [ważne] kursywą.*", "bold"))).toEqual(["I:List pisany", ": ", "BI:ważne", ": ", "I:kursywą."]);
    expect(run("*[List] pisany kursywą.*", "bold")).toBe("***[List]*** *pisany kursywą.*");
    expect(read(run("*[List] pisany kursywą.*", "bold"))).toEqual(["BI:List", ": ", "I:pisany kursywą."]);
    expect(run("**Mocne słowo [tutaj.]**", "italic")).toBe("**Mocne słowo** ***[tutaj.]***");
    expect(read(run("**Mocne słowo [tutaj.]**", "italic"))).toEqual(["B:Mocne słowo", ": ", "BI:tutaj."]);
    // Zaznaczenie, które wychodzi poza brzeg wyróżnienia, rozszerza je zamiast wstawiać drugie do środka.
    expect(run("To *bardzo [ważne* słowo]", "italic")).toBe("To *bardzo [ważne słowo]*");
    expect(read(run("To *bardzo [ważne* słowo]", "italic"))).toEqual([":To ", "I:bardzo ważne słowo"]);
    // Część fragmentu o obu krojach traci jeden z nich, reszta zostaje, jak była.
    expect(run("***mocne [słowa] tutaj***", "bold")).toBe("***mocne*** *[słowa]* ***tutaj***");
    expect(read(run("***mocne [słowa] tutaj***", "bold"))).toEqual(["BI:mocne", ": ", "I:słowa", ": ", "BI:tutaj"]);
  });

  it("przerwa między scenami w zaznaczeniu zostaje przerwą", () => {
    expect(run("[Scena pierwsza.\n\n---\n\nScena druga.]", "italic")).toBe("*[Scena pierwsza.*\n\n---\n\n*Scena druga.]*");
    expect(run("[*Scena pierwsza.*\n\n***\n\n*Scena druga.*]", "italic")).toBe("[Scena pierwsza.\n\n***\n\nScena druga.]");
    expect(run("[***]", "italic")).toBe("[***]");
    expect(run("[___]", "bold")).toBe("[___]");
    expect(run("[Raz.\n\n***\n\nDwa.]", "heading")).toBe("[# Raz.\n\n***\n\n# Dwa.]");
    expect(run("[Raz.\n\n***\n\nDwa.]", "quote")).toBe("[> Raz.\n\n***\n\n> Dwa.]");
    expect(run("[Raz.\n\n* * *\n\nDwa.]", "list")).toBe("[- Raz.\n\n* * *\n\n- Dwa.]");
    expect(run("**|*", "list")).toBe("**|*");
  });

  it("bez zaznaczenia: słowo pod kursorem, pusta para albo wyjście za znacznik", () => {
    expect(run("To waż|ne słowo.", "bold")).toBe("To **waż|ne** słowo.");
    expect(run("To waż|ne słowo.", "bold", "bold")).toBe("To waż|ne słowo.");
    expect(run("To | słowo.", "bold")).toBe("To **|** słowo.");
    expect(run("To | słowo.", "bold", "bold")).toBe("To | słowo.");
    expect(run("To | słowo.", "bold", "italic")).toBe("To ***|*** słowo.");
    expect(run("To | słowo.", "bold", "italic", "italic")).toBe("To **|** słowo.");
    expect(run("To **ważne|** słowo.", "bold")).toBe("To **ważne**| słowo.");
    expect(run("To ***ważne|*** słowo.", "italic")).toBe("To ***ważne***| słowo.");
    // Gwiazdka listy na początku wiersza nie jest znacznikiem, za który można wyjść.
    expect(run("|* punkt", "italic")).toBe("*|** punkt");
    expect(run("|", "italic")).toBe("*|*");
  });
});

describe("nagłówek, cytat i lista", () => {
  it("nagłówek przechodzi przez trzy stopnie i wraca do zwykłego wiersza", () => {
    expect(run("Tytuł|", "heading")).toBe("# Tytuł|");
    expect(run("Tytuł|", "heading", "heading")).toBe("## Tytuł|");
    expect(run("Tytuł|", "heading", "heading", "heading")).toBe("### Tytuł|");
    expect(run("Tytuł|", "heading", "heading", "heading", "heading")).toBe("Tytuł|");
    expect(run("|", "heading")).toBe("# |");
    expect(run("#### Głę|boki", "heading")).toBe("Głę|boki");
  });

  it("cytat i lista obejmują wszystkie zaznaczone wiersze i zdejmują się tak samo", () => {
    expect(run("Raz.\n[Dwa.\n\nTrzy.]\nCztery.", "quote")).toBe("Raz.\n[> Dwa.\n\n> Trzy.]\nCztery.");
    expect(run("Raz.\n[Dwa.\n\nTrzy.]\nCztery.", "quote", "quote")).toBe("Raz.\n[Dwa.\n\nTrzy.]\nCztery.");
    expect(run("[mleko\n- chleb\nmasło]", "list")).toBe("[- mleko\n- chleb\n- masło]");
    expect(run("[- mleko\n+ chleb\n* masło]", "list")).toBe("[mleko\nchleb\nmasło]");
    // Liczba z kropką na początku wiersza bywa rokiem albo dniem: przycisk listy nigdy jej nie kasuje.
    expect(run("|1945. Koniec wojny.", "list")).toBe("- |1945. Koniec wojny.");
    expect(run("|1945. Koniec wojny.", "list", "list")).toBe("|1945. Koniec wojny.");
    expect(run("[- mleko\n1. chleb\n* masło]", "list")).toBe("[- mleko\n- 1. chleb\n* masło]");
    expect(run("|", "list")).toBe("- |");
    expect(run("|", "quote")).toBe("> |");
    // Wiersz, na którego początku zaznaczenie tylko się kończy, nie należy do zaznaczenia.
    expect(run("[Raz.\n]Dwa.", "quote")).toBe("[> Raz.\n]Dwa.");
  });
});

describe("przerwa między scenami", () => {
  it("staje jako osobny akapit i zostawia kursor na początku następnego", () => {
    expect(run("Koniec sceny.|", "scene")).toBe("Koniec sceny.\n\n***\n\n|");
    expect(run("Koniec sceny. |Początek następnej.", "scene")).toBe("Koniec sceny.\n\n***\n\n|Początek następnej.");
    expect(run("Koniec sceny.|\n\nPoczątek następnej.", "scene")).toBe("Koniec sceny.\n\n***\n\n|Początek następnej.");
    expect(run("Koniec sceny.\n|\nPoczątek następnej.", "scene")).toBe("Koniec sceny.\n\n***\n\n|Początek następnej.");
    expect(run("|", "scene")).toBe("***\n\n|");
    // Zaznaczony tekst zostaje: przerwa staje za nim.
    expect(run("[Koniec sceny.] Początek następnej.", "scene")).toBe("Koniec sceny.\n\n***\n\n|Początek następnej.");
    expect(run("[Cały akapit.]", "scene")).toBe("Cały akapit.\n\n***\n\n|");
    expect(run("|Od początku.", "scene")).toBe("***\n\n|Od początku.");
    expect(run("Koniec sceny.\n|Początek następnej.", "scene")).toBe("Koniec sceny.\n\n***\n\n|Początek następnej.");
  });

  it("w środku wyróżnienia zamyka je przed przerwą i otwiera za nią, zamiast zostawiać gołe gwiazdki", () => {
    expect(run("*Sen się skończył.|*", "scene")).toBe("*Sen się skończył.*\n\n***\n\n|");
    expect(run("*|Sen się skończył.*", "scene")).toBe("***\n\n|*Sen się skończył.*");
    expect(run("# Latarnik *liczył| fale.*", "scene")).toBe("# Latarnik *liczył*\n\n***\n\n|*fale.*");
    expect(run("**Raz, |dwa** i trzy.", "scene")).toBe("**Raz,**\n\n***\n\n|**dwa** i trzy.");
  });
});

describe("żadne działanie paska nie kasuje treści", () => {
  /** Litery, cyfry i znaki przestankowe tekstu: wszystko poza znacznikami Markdownu i odstępami. */
  const letters = (text: string) => text.replace(/[[\]|]/g, "").replace(/[*_#>\s-]/g, "");
  // Stały ciąg „losowych” liczb, żeby test był powtarzalny.
  let seed = 20261223;
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % below;
  };
  const WORDS = ["raz", "**dwa**", "*trzy*", "***cztery***", "_pięć_", "__sześć__", "1945.", "- punkt", "> cytat", "# Tytuł", "***", "---", "a*b", "zdanie,", "(nawias)", "„cytat”"];
  const KINDS: FormatKind[] = ["bold", "italic", "heading", "quote", "list", "scene"];

  it("po każdym działaniu zostają te same znaki treści", () => {
    for (let round = 0; round < 3000; round++) {
      const parts = Array.from({ length: 1 + random(6) }, () => WORDS[random(WORDS.length)] as string);
      const doc = parts.map((part, index) => part + (index === parts.length - 1 ? "" : random(3) === 0 ? "\n\n" : random(4) === 0 ? "\n" : " ")).join("");
      const a = random(doc.length + 1);
      const b = random(3) === 0 ? a : random(doc.length + 1);
      let state = EditorState.create({ doc, selection: EditorSelection.single(Math.min(a, b), Math.max(a, b)) });
      const kinds = Array.from({ length: 1 + random(3) }, () => KINDS[random(KINDS.length)] as FormatKind);
      for (const kind of kinds) state = state.update(formatSpec(state, kind)).state;
      expect([doc, kinds, a, b, letters(state.doc.toString())]).toEqual([doc, kinds, a, b, letters(doc)]);
    }
  });
});
