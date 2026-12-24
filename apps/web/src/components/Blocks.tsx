import { CornerUpLeft } from "lucide-react";
import { Fragment, type ReactNode, useId } from "react";
import { type Block, type Inline, NOTE_BACK, itemMark } from "@skryba/core";
import { TextImage } from "./TextImage.tsx";

/**
 * Przejście między odsyłaczem a przypisem: przewinięcie i fokus. Bez adresu po krzyżyku, bo ten należy
 * do nawigacji aplikacji; cel dostaje fokus, żeby czytnik ekranu i klawiatura poszły za wzrokiem.
 */
function jump(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" });
  target.focus({ preventScroll: true });
  // Po kliknięciu myszą albo palcem przeglądarka nie rysuje obrysu fokusu, a gdy cel był już na ekranie,
  // nic się też nie przewija: cel dostaje więc na chwilę tło, żeby było widać, dokąd prowadziło przejście.
  target.classList.add(TARGET);
  window.setTimeout(() => target.classList.remove(TARGET), 1800);
}

const TARGET = "fn-target";

/**
 * Tekst złożony do czytania (ten sam zakres Markdownu co przy składaniu książki). Dostaje bloki całego tekstu
 * naraz: przypis z końca ma ten sam numer i ten sam cel przejścia co jego odsyłacz w zdaniu. Kto potrzebuje
 * wokół każdego bloku własnej ramki (widok do czytania wyróżnia czytany akapit), podaje `wrap`.
 */
export function Blocks({ blocks, sceneBreak = "* * *", wrap }: { blocks: Block[]; sceneBreak?: string; wrap?(block: ReactNode, index: number): ReactNode }) {
  // Jeden tekst na stronie bywa obok drugiego (cała książka), a w każdym przypisy liczą się od jedynki.
  const scope = useId();
  // Do jednego przypisu może prowadzić kilka odsyłaczy; powrót z przypisu wskazuje pierwszy.
  const placed = new Set<number>();

  const spans = (inlines: Inline[]): ReactNode =>
    inlines.map((part, index) => {
      let node: ReactNode = part.text;
      if (part.note !== undefined) {
        const number = part.note;
        const first = !placed.has(number);
        placed.add(number);
        node = (
          <button type="button" className="fn-ref" {...(first ? { id: `${scope}-odsylacz-${number}` } : {})} aria-label={`Przypis ${number}`} onClick={() => jump(`${scope}-przypis-${number}`)}>
            {number}
          </button>
        );
      }
      if (part.italic) node = <em>{node}</em>;
      if (part.bold) node = <strong>{node}</strong>;
      // biome-ignore lint/suspicious/noArrayIndexKey: fragmenty akapitu nie zmieniają kolejności
      return <Fragment key={index}>{node}</Fragment>;
    });

  const lines = (rows: Inline[][]): ReactNode =>
    rows.map((row, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: wiersze akapitu nie zmieniają kolejności
      <Fragment key={index}>
        {index > 0 && <br />}
        {spans(row)}
      </Fragment>
    ));

  const drawn = (block: Block): ReactNode => {
    switch (block.type) {
      case "heading":
        return <h3>{spans(block.inlines)}</h3>;
      case "paragraph":
        return <p>{lines(block.lines)}</p>;
      case "quote":
        return <blockquote>{lines(block.lines)}</blockquote>;
      case "list": {
        // Lista numerowana zostaje przy liczbach autora („12. marca…”), tak jak w złożonym pliku.
        const items = block.items.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: pozycje listy nie zmieniają kolejności
          <li key={i} {...(block.ordered ? { value: Number.parseInt(itemMark(block, i), 10) } : {})}>
            {spans(item)}
          </li>
        ));
        return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
      }
      case "break":
        return <p className="scene">{sceneBreak}</p>;
      case "image":
        // Obraz stoi pod akapitem, w którym autor go wpisał, tak jak w złożonym pliku.
        return <TextImage sha={block.sha} alt={block.alt} />;
      case "footnotes":
        // Przypisy tekstu na jego końcu, z tymi samymi numerami co w zdaniach; numer daje sama lista.
        return (
          <section className="footnotes" aria-label="Przypisy">
            <ol>
              {block.items.map((item) => (
                <li key={item.number} id={`${scope}-przypis-${item.number}`} tabIndex={-1}>
                  {lines(item.lines)}
                  {/* Twarda spacja w nierozdzielnym odcinku: strzałka powrotu nie zostaje sama w nowym wierszu. */}
                  <span className="whitespace-nowrap">
                    {"\u00A0"}
                    <button type="button" className="fn-back" aria-label={`${NOTE_BACK}: przypis ${item.number}`} title={NOTE_BACK} onClick={() => jump(`${scope}-odsylacz-${item.number}`)}>
                      <CornerUpLeft className="size-3.5" aria-hidden />
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        );
    }
  };

  return (
    <>
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: bloki są wyliczane z tekstu w całości
        <Fragment key={index}>{wrap ? wrap(drawn(block), index) : drawn(block)}</Fragment>
      ))}
    </>
  );
}
