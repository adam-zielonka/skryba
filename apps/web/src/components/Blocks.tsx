import { Fragment, type ReactNode } from "react";
import { type Block, type Inline, itemMark } from "@skryba/core";

function spans(inlines: Inline[]): ReactNode {
  return inlines.map((part, index) => {
    let node: ReactNode = part.text;
    if (part.italic) node = <em>{node}</em>;
    if (part.bold) node = <strong>{node}</strong>;
    // biome-ignore lint/suspicious/noArrayIndexKey: fragmenty akapitu nie zmieniają kolejności
    return <Fragment key={index}>{node}</Fragment>;
  });
}

function lines(rows: Inline[][]): ReactNode {
  return rows.map((row, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: wiersze akapitu nie zmieniają kolejności
    <Fragment key={index}>
      {index > 0 && <br />}
      {spans(row)}
    </Fragment>
  ));
}

/** Tekst utworu złożony do czytania (ten sam zakres Markdownu co przy składaniu książki). */
export function Blocks({ blocks, sceneBreak = "* * *" }: { blocks: Block[]; sceneBreak?: string }) {
  return (
    <>
      {blocks.map((block, index) => {
        // biome-ignore lint/suspicious/noArrayIndexKey: bloki są wyliczane z tekstu w całości
        const key = index;
        switch (block.type) {
          case "heading":
            return <h3 key={key}>{spans(block.inlines)}</h3>;
          case "paragraph":
            return <p key={key}>{lines(block.lines)}</p>;
          case "quote":
            return <blockquote key={key}>{lines(block.lines)}</blockquote>;
          case "list": {
            // Lista numerowana zostaje przy liczbach autora („12. marca…”), tak jak w złożonym pliku.
            const items = block.items.map((item, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: pozycje listy nie zmieniają kolejności
              <li key={i} {...(block.ordered ? { value: Number.parseInt(itemMark(block, i), 10) } : {})}>
                {spans(item)}
              </li>
            ));
            return block.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
          }
          case "break":
            return (
              <p key={key} className="scene">
                {sceneBreak}
              </p>
            );
        }
      })}
    </>
  );
}
