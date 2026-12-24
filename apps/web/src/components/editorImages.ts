import { type EditorView, WidgetType } from "@codemirror/view";
import { type OpenImage, imageState, openImage, watchImages } from "../lib/images.ts";

/** Napisy pod obrazem w edytorze; te same czyta podgląd (`TextImage.tsx`), żeby oba miejsca mówiły jednym głosem. */
export const IMAGE_NOTES = {
  failed: "Nie udało się wczytać obrazu. Plik leży na serwerze: sprawdź połączenie. Jeśli wstawiono go przed chwilą na innym urządzeniu, mógł jeszcze tam nie dotrzeć. Zdjęcia HEIC z dziennika pokaże tylko Safari.",
  waiting: "Czeka na wysłanie na serwer. Na tym urządzeniu już jest.",
  refused: "Serwer nie przyjął tego pliku: obraz jest tylko na tym urządzeniu.",
  undescribed: "Bez opisu. Wpisz go między nawiasami [ ]: w złożonym pliku będzie tekstem zastępczym.",
  retry: "Spróbuj ponownie",
} as const;

/** Element obrazu w edytorze razem z tym, czym widżet nim steruje po narysowaniu. */
type ImageBox = HTMLDivElement & { cleanup?: () => void; describeAs?: (alt: string) => void };

/**
 * Obraz pod wierszem, w którym stoi jego znacznik. Zwykły DOM, bo żyje wewnątrz CodeMirror: sam pyta
 * o plik (kopia z urządzenia albo serwer), sam mówi, że pliku nie dało się wczytać, i sam słucha, czy
 * obraz dotarł już na serwer. Edytor odtwarza wyróżnienia przy każdej zmianie treści, więc ten sam
 * obraz z tym samym opisem zostaje tym samym elementem (`eq`) i nie mruga przy pisaniu.
 */
export class ImageWidget extends WidgetType {
  readonly sha: string;
  readonly alt: string;
  constructor(sha: string, alt: string) {
    super();
    this.sha = sha;
    this.alt = alt;
  }

  override eq(other: ImageWidget) {
    return other.sha === this.sha && other.alt === this.alt;
  }

  // Zanim obraz się wczyta, edytor liczy z taką wysokością: mniej skakania przy przewijaniu długiego tekstu.
  override get estimatedHeight() {
    return 180;
  }

  toDOM(view: EditorView) {
    const sha = this.sha;
    // Opis zmienia się przy pisaniu, a obraz zostaje ten sam: `updateDOM` podmienia tylko opis.
    let alt = this.alt;
    const box = document.createElement("div") as ImageBox;
    box.className = "cm-image";
    box.dataset.sha = sha;
    // Czytnik ekranu ma tu obraz z opisem, nie fragment pola tekstowego.
    box.contentEditable = "false";
    const note = document.createElement("div");
    note.className = "cm-image-note";
    let opened: OpenImage | null = null;
    let gone = false;
    let failed = false;
    let picture: HTMLImageElement | null = null;

    const measure = () => {
      if (!gone) view.requestMeasure();
    };
    const describe = () => {
      note.textContent = "";
      note.removeAttribute("role");
      let state: "sent" | "waiting" | "refused" = "sent";
      try {
        state = imageState(sha);
      } catch {
        /* edytor poza aplikacją: nie ma kolejki obrazów, zostaje sam obraz albo komunikat o błędzie */
      }
      const lines: string[] = [];
      if (failed) lines.push(IMAGE_NOTES.failed);
      else if (state === "waiting") lines.push(IMAGE_NOTES.waiting);
      else if (state === "refused") lines.push(IMAGE_NOTES.refused);
      if (!alt && !failed) lines.push(IMAGE_NOTES.undescribed);
      for (const line of lines) {
        const row = document.createElement("span");
        row.textContent = line;
        note.append(row);
      }
      if (failed) {
        note.setAttribute("role", "status");
        const again = document.createElement("button");
        again.type = "button";
        again.className = "cm-image-retry";
        again.textContent = IMAGE_NOTES.retry;
        // Naciśnięcie nie zabiera tekstowi fokusu ani kursora.
        again.addEventListener("mousedown", (event) => event.preventDefault());
        again.addEventListener("click", (event) => {
          event.preventDefault();
          void load();
        });
        note.append(again);
      }
      note.hidden = note.childNodes.length === 0;
      box.dataset.state = failed ? "failed" : state;
    };
    const load = async () => {
      failed = false;
      picture?.remove();
      picture = null;
      opened?.release();
      opened = null;
      describe();
      let image: OpenImage;
      try {
        image = await openImage(sha);
      } catch {
        failed = true;
        describe();
        measure();
        return;
      }
      if (gone) return image.release();
      opened = image;
      const element = document.createElement("img");
      element.className = "cm-image-picture";
      element.alt = alt;
      element.decoding = "async";
      element.draggable = false;
      element.addEventListener("load", measure);
      element.addEventListener("error", () => {
        if (picture !== element) return;
        element.remove();
        picture = null;
        failed = true;
        describe();
        measure();
      });
      element.src = image.url;
      picture = element;
      box.prepend(element);
      measure();
    };

    box.append(note);
    describe();
    void load();
    let stop = () => {};
    try {
      // Obraz dotarł na serwer albo serwer go odrzucił: napis pod obrazem zmienia się bez ruszania treści.
      stop = watchImages(() => {
        describe();
        measure();
      });
    } catch {
      /* jak wyżej: bez kolejki obrazów nie ma czego słuchać */
    }
    box.cleanup = () => {
      gone = true;
      stop();
      opened?.release();
    };
    box.describeAs = (next) => {
      if (next === alt) return;
      const wasHidden = note.hidden;
      alt = next;
      if (picture) picture.alt = next;
      describe();
      // Wysokość bloku zmienia się tylko wtedy, gdy napis o braku opisu pojawia się albo znika.
      if (note.hidden !== wasHidden) measure();
    };
    return box;
  }

  /**
   * Autor pisze opis: obraz zostaje tym samym elementem i tylko opis się zmienia. Bez tego każda litera
   * opisu rysowałaby obraz od nowa (mruganie i skaczący tekst pod spodem).
   */
  override updateDOM(dom: HTMLElement) {
    const box = dom as ImageBox;
    if (box.dataset.sha !== this.sha || !box.describeAs) return false;
    box.describeAs(this.alt);
    return true;
  }

  override destroy(dom: HTMLElement) {
    (dom as ImageBox).cleanup?.();
  }

  // Dotknięcie obrazu i przycisku pod nim należy do nich, nie do pola tekstu.
  override ignoreEvent() {
    return true;
  }
}
