import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { parseInline } from "@skryba/core";
import { type FormatKind, formatPlan, formatSpec, imageRefusal, imageSpec, linkRefusal, linkSpec } from "../src/lib/format.ts";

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

describe("uwaga na marginesie", () => {
  it("bez zaznaczenia wstawia pustą uwagę z kursorem w środku i odstępem tam, gdzie go brakuje", () => {
    expect(run("|", "note")).toBe("%% | %%");
    expect(run("Latarnik liczył fale.|", "note")).toBe("Latarnik liczył fale. %% | %%");
    expect(run("Latarnik |liczył fale.", "note")).toBe("Latarnik %% | %% liczył fale.");
    expect(run("Latarnik| liczył fale.", "note")).toBe("Latarnik %% | %% liczył fale.");
    expect(run("Latarnik liczył fale|.", "note")).toBe("Latarnik liczył fale %% | %%.");
    expect(run("(|tekst)", "note")).toBe("(%% | %% tekst)");
  });

  it("drugie naciśnięcie zdejmuje pustą uwagę, a z uwagi z treścią zostawia samą treść", () => {
    // Pusta uwaga znika razem z odstępem, który z nią przyszedł: wiersz wraca do postaci sprzed skrótu.
    for (const line of ["|", "Latarnik liczył fale.|", "Latarnik |liczył fale.", "Latarnik liczył fale|.", "(|tekst)"]) expect(run(line, "note", "note")).toBe(line);
    expect(run("Latarnik| liczył fale.", "note", "note")).toBe("Latarnik |liczył fale.");
    expect(run("Latarnik %% spraw|dzić %% liczył fale.", "note")).toBe("Latarnik spraw|dzić liczył fale.");
    expect(run("Latarnik %%|%% liczył.", "note")).toBe("Latarnik |liczył.");
    // Kursor tuż przed uwagą albo tuż za nią nie jest w niej: powstaje nowa.
    expect(run("|%% a %%", "note")).toBe("%% | %% %% a %%");
    expect(run("%% a %%|", "note")).toBe("%% a %% %% | %%");
  });

  it("zaznaczenie staje się uwagą, a zaznaczona uwaga wraca do treści", () => {
    expect(run("Latarnik [liczył fale].", "note")).toBe("Latarnik [%% liczył fale %%].");
    expect(run("Latarnik [liczył fale].", "note", "note")).toBe("Latarnik [liczył fale].");
    expect(run("Latarnik[ liczył fale ]jutro.", "note")).toBe("Latarnik [%% liczył fale %%] jutro.");
    // Zaznaczenie w środku uwagi też ją zdejmuje: to ta sama uwaga.
    expect(run("Latarnik %% liczył [fale] dziś %%.", "note")).toBe("Latarnik [liczył fale dziś].");
  });

  it("uwaga nie wychodzi poza wiersz: każdy wiersz zaznaczenia dostaje własną, a znaczniki bloków zostają", () => {
    expect(run("[# Tytuł\n\n> cytat\n- punkt\nzwykły]", "note")).toBe("# [%% Tytuł %%\n\n> %% cytat %%\n- %% punkt %%\n%% zwykły %%]");
    expect(run("[# Tytuł\n\n> cytat\n- punkt\nzwykły]", "note", "note")).toBe("# [Tytuł\n\n> cytat\n- punkt\nzwykły]");
    // Przerwa między scenami nie jest zdaniem: zostaje sobą.
    expect(run("[raz\n\n***\n\ndwa]", "note")).toBe("[%% raz %%\n\n***\n\n%% dwa %%]");
  });

  it("uwagi objęte zaznaczeniem tylko w części zlewają się z nim w jedną", () => {
    expect(run("[raz %% dwa %% trzy]", "note")).toBe("[%% raz dwa trzy %%]");
    expect(run("raz %% dwa [trzy %% cztery] pięć", "note")).toBe("raz [%% dwa trzy cztery %%] pięć");
    expect(run("[%% raz %% i %% dwa %%]", "note")).toBe("[%% raz i dwa %%]");
  });

  it("nie kasuje treści: po dowolnej kolejności działań zostają te same litery", () => {
    const letters = (text: string) => text.replace(/[[\]|]/g, "").replace(/[*_#>%\s-]/g, "");
    let seed = 20261224;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const WORDS = ["raz", "**dwa**", "%% trzy %%", "%%cztery%%", "%%", "%% %%", "- punkt", "> cytat", "# Tytuł", "***", "50%", "`%% kod %%`", "zdanie,", "(nawias)"];
    const KINDS: FormatKind[] = ["note", "bold", "italic", "quote", "list", "note"];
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

describe("przypis", () => {
  /** Jak `run`, ale tylko z kursorem `|`: nawiasy kwadratowe należą tu do treści. */
  function press(marked: string, times = 1): string {
    const at = marked.indexOf("|");
    let state = EditorState.create({ doc: marked.replace("|", ""), selection: EditorSelection.single(at) });
    for (let index = 0; index < times; index++) state = state.update(formatSpec(state, "footnote")).state;
    const text = state.doc.toString();
    const head = state.selection.main.head;
    return `${text.slice(0, head)}|${text.slice(head)}`;
  }

  it("wstawia odsyłacz za kursorem i treść na końcu tekstu, z kursorem w treści", () => {
    expect(press("Latarnik liczył stopnie|. Było ich dużo.")).toBe("Latarnik liczył stopnie[^1]. Było ich dużo.\n\n[^1]: |");
    expect(press("Zdanie|.\n")).toBe("Zdanie[^1].\n\n[^1]: |");
    expect(press("Zdanie|.\n\n")).toBe("Zdanie[^1].\n\n[^1]: |");
    expect(press("|")).toBe("[^1]\n\n[^1]: |");
  });

  it("drugie naciśnięcie w treści przypisu wraca za jego odsyłacz, zamiast wstawiać przypis w przypis", () => {
    expect(press("Latarnik liczył stopnie|. Było ich dużo.", 2)).toBe("Latarnik liczył stopnie[^1]|. Było ich dużo.\n\n[^1]: ");
    // Także z wiersza, który tylko ciągnie treść przypisu, i sprzed samego znacznika.
    expect(press("Zdanie[^a] i dalej.\n\n[^a]: Pierwszy wiersz\ndrugi| wiersz.")).toBe("Zdanie[^a]| i dalej.\n\n[^a]: Pierwszy wiersz\ndrugi wiersz.");
    expect(press("Zdanie[^a] i dalej.\n\n|[^a]: Treść.")).toBe("Zdanie[^a]| i dalej.\n\n[^a]: Treść.");
    // Kilka odsyłaczy do jednego przypisu: powrót prowadzi do pierwszego.
    expect(press("Raz[^a], dwa[^A].\n\n[^a]: Treść|.")).toBe("Raz[^a]|, dwa[^A].\n\n[^a]: Treść.");
  });

  it("w treści przypisu, do którego nic nie prowadzi, niczego nie zmienia", () => {
    expect(press("Zdanie.\n\n[^a]: Sama treść|.")).toBe("Zdanie.\n\n[^a]: Sama treść|.");
    // Odsyłacz stojący w treści innego przypisu nie jest miejscem, do którego da się wrócić.
    expect(press("Zdanie.\n\n[^a]: Treść|.\n\n[^b]: Zobacz[^a].")).toBe("Zdanie.\n\n[^a]: Treść|.\n\n[^b]: Zobacz[^a].");
  });

  it("w uwadze na marginesie odsyłacz staje za uwagą", () => {
    expect(press("Zdanie %% spraw|dzić %% dalej.")).toBe("Zdanie %% sprawdzić %%[^1] dalej.\n\n[^1]: |");
  });

  it("w kodzie niczego nie wstawia: znacznik zostałby tam dosłownym tekstem", () => {
    expect(press("Polecenie `ls -|la` i tyle.")).toBe("Polecenie `ls -|la` i tyle.");
    expect(press("```\nkod|\n```\n\nTekst.")).toBe("```\nkod|\n```\n\nTekst.");
  });

  it("z kursorem w środku odsyłacza prowadzi do treści przypisu, a gdy jej nie ma, zakłada ją", () => {
    expect(press("Zdanie[^|a] i dalej.\n\n[^a]: Treść.\n\nPotem.")).toBe("Zdanie[^a] i dalej.\n\n[^a]: Treść.|\n\nPotem.");
    // Treść na kilka wierszy: kursor staje na jej końcu.
    expect(press("Zdanie[^a|] i dalej.\n\n[^a]: Pierwszy wiersz\ndrugi wiersz.")).toBe("Zdanie[^a] i dalej.\n\n[^a]: Pierwszy wiersz\ndrugi wiersz.|");
    expect(press("Zdanie[^br|ak] i dalej.")).toBe("Zdanie[^brak] i dalej.\n\n[^brak]: |");
    // Tuż za odsyłaczem autor chce już następny przypis, nie powrót do poprzedniego.
    expect(press("Zdanie[^a]| i dalej.\n\n[^a]: Treść.")).toBe("Zdanie[^a][^1] i dalej.\n\n[^a]: Treść.\n\n[^1]: |");
  });

  it("w środku odnośnika do tekstu odsyłacz staje za odnośnikiem, żeby go nie rozerwać", () => {
    expect(press("Zobacz [roz|dział](skryba:tekst/kp1) i dalej.")).toBe("Zobacz [rozdział](skryba:tekst/kp1)[^1] i dalej.\n\n[^1]: |");
    expect(press("Zobacz [rozdział](skryba:te|kst/kp1) i dalej.")).toBe("Zobacz [rozdział](skryba:tekst/kp1)[^1] i dalej.\n\n[^1]: |");
  });

  it("przycisk, który nic nie zmieni, mówi dlaczego", () => {
    const plan = (marked: string) => {
      const at = marked.indexOf("|");
      return formatPlan(EditorState.create({ doc: marked.replace("|", ""), selection: EditorSelection.single(at) }), "footnote");
    };
    expect(plan("Polecenie `ls -|la` i tyle.")).toBe("W tym miejscu przypis byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i naciśnij jeszcze raz.");
    expect(plan("```\nkod|\n```")).toMatch(/^W tym miejscu przypis byłby zwykłym tekstem/);
    expect(plan("Zdanie.\n\n[^mapy]: Sama treść|.")).toBe("Ten przypis nie ma odsyłacza w tekście, więc nie ma dokąd wrócić. Dopisz w zdaniu [^mapy].");
    // Zwykłe miejsce: zmiana, nie zdanie.
    expect(typeof plan("Zdanie|.")).toBe("object");
  });

  it("numer jest o jeden większy od największej liczby wśród etykiet, także gdy etykiety są słowami", () => {
    expect(press("Raz[^7], dwa[^mapy]|.\n\n[^7]: Siedem.\n\n[^mapy]: Mapy.")).toBe("Raz[^7], dwa[^mapy][^8].\n\n[^7]: Siedem.\n\n[^mapy]: Mapy.\n\n[^8]: |");
  });
});

describe("odnośnik do tekstu", () => {
  /** Treść z kursorem `|` albo zaznaczeniem między `‹` i `›`: nawiasy kwadratowe należą tu do treści. */
  function state(marked: string): EditorState {
    const open = marked.indexOf("‹");
    if (open < 0) return EditorState.create({ doc: marked.replace("|", ""), selection: EditorSelection.single(marked.indexOf("|")) });
    const doc = marked.replace("‹", "");
    return EditorState.create({ doc: doc.replace("›", ""), selection: EditorSelection.single(open, doc.indexOf("›")) });
  }
  function link(marked: string, workId = "kp1", title = "Kurs dnia"): string {
    const before = state(marked);
    const plan = linkSpec(before, workId, title);
    if (typeof plan === "string") return plan;
    const after = before.update(plan).state;
    const text = after.doc.toString();
    const head = after.selection.main.head;
    expect(after.selection.main.empty).toBe(true);
    return `${text.slice(0, head)}|${text.slice(head)}`;
  }
  const PLAIN = "W tym miejscu odnośnik byłby zwykłym tekstem (tak jest w kodzie). Postaw kursor w zdaniu i wstaw odnośnik jeszcze raz.";

  it("bez zaznaczenia wstawia odnośnik z tytułem tekstu i stawia kursor za nim", () => {
    expect(link("Zobacz |.")).toBe("Zobacz [Kurs dnia](skryba:tekst/kp1)|.");
    expect(link("|")).toBe("[Kurs dnia](skryba:tekst/kp1)|");
    // Tytuł z nawiasem kwadratowym nie zamyka odnośnika przed czasem.
    expect(link("Zobacz |.", "kp1", "Kurs [roboczy]")).toBe("Zobacz [Kurs (roboczy)](skryba:tekst/kp1)|.");
    // Identyfikator bywa dowolnym napisem: w adresie stoi zakodowany.
    expect(link("Zobacz |.", "a b(1)", "Szkic")).toBe("Zobacz [Szkic](skryba:tekst/a%20b%281%29)|.");
  });

  it("zaznaczone słowa stają się tekstem odnośnika i żadne nie znika", () => {
    expect(link("Wraca do ‹tamtego kursu› po latach.")).toBe("Wraca do [tamtego kursu](skryba:tekst/kp1)| po latach.");
    // Wyróżnienie w zaznaczeniu zostaje w tekście odnośnika.
    expect(link("Wraca do ‹**tamtego** kursu› po latach.")).toBe("Wraca do [**tamtego** kursu](skryba:tekst/kp1)| po latach.");
    // W uwadze na marginesie odnośnik też działa.
    expect(link("Zdanie %% por. ‹kurs› %% dalej.")).toBe("Zdanie %% por. [kurs](skryba:tekst/kp1)| %% dalej.");
  });

  it("zaznaczenie, które nie może być tekstem odnośnika, zostaje nietknięte, a odnośnik z tytułem staje za nim", () => {
    expect(link("Zdanie ‹z [nawiasem]› dalej.")).toBe("Zdanie z [nawiasem][Kurs dnia](skryba:tekst/kp1)| dalej.");
    expect(link("‹Pierwszy wiersz\ndrugi› wiersz.")).toBe("Pierwszy wiersz\ndrugi[Kurs dnia](skryba:tekst/kp1)| wiersz.");
    expect(link("Zdanie‹   ›dalej.")).toBe("Zdanie   [Kurs dnia](skryba:tekst/kp1)|dalej.");
    // Zaznaczenie, które zaczyna się od „^”, dałoby odsyłacz do przypisu, nie odnośnik.
    expect(link("Wzór ‹^2› dalej.")).toBe("Wzór ^2[Kurs dnia](skryba:tekst/kp1)| dalej.");
    // Zaznaczenie zaczęte w kodzie: nawias otwierający zostałby w nim zwykłym znakiem.
    expect(link("Polecenie `ls ‹-la` i› tyle.")).toBe("Polecenie `ls -la` i[Kurs dnia](skryba:tekst/kp1)| tyle.");
    // Grawis w samym zaznaczeniu nie przeszkadza: odnośnik zaczyna się przed nim, tak samo czyta go składanie.
    expect(link("Polecenie ‹ls `-la› i `tyle`.")).toBe("Polecenie [ls `-la](skryba:tekst/kp1)| i `tyle`.");
  });

  it("w środku innego odnośnika nowy staje za nim", () => {
    expect(link("Zobacz [roz|dział](skryba:tekst/a) i dalej.")).toBe("Zobacz [rozdział](skryba:tekst/a)[Kurs dnia](skryba:tekst/kp1)| i dalej.");
    expect(link("Zobacz [rozdział](skryba:te|kst/a) i dalej.")).toBe("Zobacz [rozdział](skryba:tekst/a)[Kurs dnia](skryba:tekst/kp1)| i dalej.");
  });

  it("w kodzie niczego nie wstawia i mówi dlaczego, także zanim autor zacznie wybierać tekst", () => {
    expect(link("Polecenie `ls -|la` i tyle.")).toBe(PLAIN);
    expect(link("```\nkod|\n```\n\nTekst.")).toBe(PLAIN);
    expect(link("Polecenie `ls ‹-la›` i tyle.")).toBe(PLAIN);
    expect(linkRefusal(state("Polecenie `ls -|la` i tyle."))).toBe(PLAIN);
    expect(linkRefusal(state("Polecenie `ls -la` i |tyle."))).toBeNull();
    expect(linkRefusal(state("Zdanie ‹zaznaczone› dalej."))).toBeNull();
    expect(linkRefusal(state("|"))).toBeNull();
  });
});

describe("obraz", () => {
  const MAPA = "a1".repeat(32);
  const PORT = "b2".repeat(32);
  /** Treść z kursorem `|` albo zaznaczeniem między `‹` i `›`. */
  function state(marked: string): EditorState {
    const open = marked.indexOf("‹");
    if (open < 0) return EditorState.create({ doc: marked.replace("|", ""), selection: EditorSelection.single(marked.indexOf("|")) });
    const doc = marked.replace("‹", "");
    return EditorState.create({ doc: doc.replace("›", ""), selection: EditorSelection.single(open, doc.indexOf("›")) });
  }
  /** Stan po wstawieniu obrazu; napis, gdy w tym miejscu obraz nie byłby obrazem. */
  function insert(before: EditorState, sha = MAPA, description = ""): EditorState | string {
    const plan = imageSpec(before, sha, description);
    return typeof plan === "string" ? plan : before.update(plan).state;
  }
  /** Treść po wstawieniu, z kursorem jako `|` i skrótem pliku zapisanym krótko, żeby było widać układ. */
  function image(marked: string, description = ""): string {
    const after = insert(state(marked), MAPA, description);
    if (typeof after === "string") return after;
    expect(after.selection.main.empty).toBe(true);
    const text = after.doc.toString();
    const head = after.selection.main.head;
    return `${text.slice(0, head)}|${text.slice(head)}`.replaceAll(`skryba:obraz/${MAPA}`, "MAPA");
  }
  const PLAIN = "W tym miejscu obraz byłby zwykłym tekstem (tak jest w bloku kodu). Postaw kursor poza kodem i wstaw obraz jeszcze raz.";

  it("staje własnym akapitem pod wierszem z kursorem, a kursor czeka między nawiasami na opis", () => {
    expect(image("Rano wy|szli.\n\nWieczorem wrócili.")).toBe("Rano wyszli.\n\n![|](MAPA)\n\nWieczorem wrócili.");
    // Na końcu tekstu powstaje od razu pusty akapit na ciąg dalszy.
    expect(image("Rano wyszli.|")).toBe("Rano wyszli.\n\n![|](MAPA)\n\n");
    expect(image("|")).toBe("![|](MAPA)\n\n");
    // Pusty wiersz z kursorem jest miejscem na obraz; odstępów wokół nie przybywa.
    expect(image("Rano.\n\n|\n\nWieczorem.")).toBe("Rano.\n\n![|](MAPA)\n\nWieczorem.");
    expect(image("Rano.\n|")).toBe("Rano.\n\n![|](MAPA)\n\n");
    expect(image("Rano.\n   |\nWieczorem.")).toBe("Rano.\n\n![|](MAPA)\n\nWieczorem.");
  });

  it("kursor na początku wiersza stawia obraz nad nim: tylko tak obraz trafia na początek tekstu", () => {
    expect(image("|Rano wyszli.\n\nWieczorem wrócili.")).toBe("![|](MAPA)\n\nRano wyszli.\n\nWieczorem wrócili.");
    expect(image("Rano wyszli.\n\n|Wieczorem wrócili.")).toBe("Rano wyszli.\n\n![|](MAPA)\n\nWieczorem wrócili.");
    // Wiersz bez odstępu nad sobą dostaje go: obraz jest własnym akapitem.
    expect(image("pierwszy wiersz\n|drugi wiersz")).toBe("pierwszy wiersz\n\n![|](MAPA)\n\ndrugi wiersz");
    // Zaznaczony cały wiersz razem z końcem wiersza (trzy kliknięcia) kończy się na początku następnego.
    expect(image("‹Pierwszy.\n›Drugi.")).toBe("Pierwszy.\n\n![|](MAPA)\n\nDrugi.");
    // Nad nagłówkiem, punktem listy i blokiem kodu obraz też jest obrazem.
    expect(image("|# Tytuł\n\nTekst.")).toBe("![|](MAPA)\n\n# Tytuł\n\nTekst.");
    expect(image("Wstęp.\n\n|- punkt\n- drugi")).toBe("Wstęp.\n\n![|](MAPA)\n\n- punkt\n- drugi");
    expect(image("|```\nkod\n```")).toBe("![|](MAPA)\n\n```\nkod\n```");
    // W bloku kodu początek wiersza niczego nie zmienia: obraz byłby tam zwykłym tekstem.
    expect(image("```\n|kod\n```")).toBe(PLAIN);
  });

  it("nie rozrywa zdania i niczego nie zastępuje: zaznaczenie zostaje, a akapit z kilku wierszy dzieli się między wierszami", () => {
    expect(image("Rano ‹wyszli› z portu.\n\nKoniec.")).toBe("Rano wyszli z portu.\n\n![|](MAPA)\n\nKoniec.");
    expect(image("pierwszy wi|ersz\ndrugi wiersz")).toBe("pierwszy wiersz\n\n![|](MAPA)\n\ndrugi wiersz");
    // Zaznaczenie przez kilka wierszy: obraz staje pod ostatnim z nich.
    expect(image("‹Pierwszy.\n\nDrugi› akapit.\n\nTrzeci.")).toBe("Pierwszy.\n\nDrugi akapit.\n\n![|](MAPA)\n\nTrzeci.");
    // Pod punktem listy, pod nagłówkiem i pod treścią przypisu obraz jest już własnym akapitem.
    expect(image("- punkt|\n- drugi")).toBe("- punkt\n\n![|](MAPA)\n\n- drugi");
    expect(image("# Tytu|ł\n\nTekst.")).toBe("# Tytuł\n\n![|](MAPA)\n\nTekst.");
    expect(image("Zdanie[^1].\n\n[^1]: Treść przypi|su.")).toBe("Zdanie[^1].\n\n[^1]: Treść przypisu.\n\n![|](MAPA)\n\n");
  });

  it("opis podany z góry staje między nawiasami jednym wierszem, a kursor za nim", () => {
    expect(image("Rano.|", "mapa portu")).toBe("Rano.\n\n![mapa portu|](MAPA)\n\n");
    // Nawias kwadratowy zamknąłby opis przed czasem, a nowy wiersz rozerwałby znacznik.
    expect(image("Rano.|", "  mapa [starego]\nportu ")).toBe("Rano.\n\n![mapa (starego) portu|](MAPA)\n\n");
  });

  it("kolejne obrazy stają jeden pod drugim, w kolejności wstawiania", () => {
    const first = insert(state("Rano.|\n\nWieczorem."), MAPA);
    const second = insert(first as EditorState, PORT);
    expect((second as EditorState).doc.toString()).toBe(`Rano.\n\n![](skryba:obraz/${MAPA})\n\n![](skryba:obraz/${PORT})\n\nWieczorem.`);
  });

  it("w bloku kodu niczego nie wstawia i mówi dlaczego, także zanim autor zacznie wybierać plik", () => {
    expect(image("```\nkod|\n```\n\nTekst.")).toBe(PLAIN);
    expect(image("```\nkod\n\n|\n```")).toBe(PLAIN);
    expect(imageRefusal(state("```\nkod|\n```"))).toBe(PLAIN);
    expect(imageRefusal(state("Zdanie.|"))).toBeNull();
    expect(imageRefusal(state("|"))).toBeNull();
    // Kod w zdaniu i uwaga na marginesie kończą się w swoim wierszu, więc obraz pod wierszem jest obrazem.
    expect(image("Polecenie `ls -|la` i tyle.")).toBe("Polecenie `ls -la` i tyle.\n\n![|](MAPA)\n\n");
    expect(image("Zdanie %% uwa|ga %% dalej.")).toBe("Zdanie %% uwaga %% dalej.\n\n![|](MAPA)\n\n");
    // Za zamkniętym blokiem kodu też.
    expect(image("```\nkod\n```|")).toBe("```\nkod\n```\n\n![|](MAPA)\n\n");
  });
});
