/**
 * Sprawdzenie pliku Worda bez Worda: czy części paczki są poprawnym XML-em, czy elementy stoją w kolejności,
 * której wymaga schemat WordprocessingML (Word odmawia otwarcia pliku, gdy np. `w:jc` stoi przed `w:spacing`),
 * i czy paczka jest spójna: każda część ma typ treści, każde powiązanie wskazuje istniejącą część, a każdy
 * styl użyty w akapicie jest zdefiniowany. Używają tego testy składania; to nie jest pełna walidacja schematu.
 */
import assert from "node:assert/strict";

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Tekst bezpośrednio w elemencie, po rozwinięciu encji. */
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string, where: string): string {
  return text.replace(/&([^;&\s]*);?/g, (all, name: string) => {
    if (!all.endsWith(";")) throw new Error(`${where}: znak & poza encją`);
    if (name in ENTITIES) return ENTITIES[name] as string;
    const code = /^#x([0-9a-fA-F]+)$/.exec(name)?.[1];
    const decimal = /^#(\d+)$/.exec(name)?.[1];
    if (code) return String.fromCodePoint(Number.parseInt(code, 16));
    if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10));
    throw new Error(`${where}: nieznana encja ${all}`);
  });
}

/** Czyta XML w kształcie, jaki piszą `docxFiles` i `epubFiles`; rzuca błąd przy pierwszej niepoprawności. */
export function parseXml(source: string, where = "xml"): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const token = /<\?xml[^?]*\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*="[^"<]*")*)\s*(\/?)>|([^<]+)/y;
  let at = 0;
  while (at < source.length) {
    token.lastIndex = at;
    const hit = token.exec(source);
    if (!hit) throw new Error(`${where}: niepoprawny XML przy znaku ${at}: ${JSON.stringify(source.slice(at, at + 60))}`);
    at = token.lastIndex;
    const top = stack[stack.length - 1] as XmlNode;
    const [, closing, name, attributes, selfClosing, text] = hit;
    if (text !== undefined) {
      if (text.includes(">") && text.includes("]]>")) throw new Error(`${where}: „]]>” w tekście`);
      top.text += decode(text, where);
      continue;
    }
    if (name === undefined) continue; // deklaracja XML albo DOCTYPE
    if (closing) {
      if (stack.length < 2 || top.name !== name) throw new Error(`${where}: </${name}> zamyka <${top.name}>`);
      stack.pop();
      continue;
    }
    const node: XmlNode = { name, attrs: {}, children: [], text: "" };
    for (const [, key, value] of (attributes ?? "").matchAll(/([A-Za-z_][\w:.-]*)="([^"<]*)"/g)) {
      if (key === undefined || key in node.attrs) throw new Error(`${where}: powtórzony atrybut ${key} w <${name}>`);
      node.attrs[key] = decode(value ?? "", where);
    }
    top.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1) throw new Error(`${where}: niezamknięty <${(stack[stack.length - 1] as XmlNode).name}>`);
  const elements = root.children;
  if (elements.length !== 1 || root.text.trim() !== "") throw new Error(`${where}: dokument ma mieć jeden element główny`);
  return elements[0] as XmlNode;
}

/** Wszystkie elementy o tej nazwie, w kolejności dokumentu. */
export function all(node: XmlNode, name: string): XmlNode[] {
  const found: XmlNode[] = [];
  const walk = (current: XmlNode) => {
    if (current.name === name) found.push(current);
    current.children.forEach(walk);
  };
  walk(node);
  return found;
}

/** Cały tekst elementu razem z potomkami. */
export function textOf(node: XmlNode): string {
  return node.text + node.children.map(textOf).join("");
}

/** Kolejność dzieci według schematu (ECMA-376, wml.xsd); element spoza listy jest błędem. */
const ORDER: Record<string, string[]> = {
  "w:pPr": [
    "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr", "w:widowControl", "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd", "w:tabs",
    "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd", "w:snapToGrid",
    "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment", "w:textboxTightWrap", "w:outlineLvl",
    "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
  ],
  "w:rPr": [
    "w:rStyle", "w:rFonts", "w:b", "w:bCs", "w:i", "w:iCs", "w:caps", "w:smallCaps", "w:strike", "w:dstrike", "w:outline", "w:shadow", "w:emboss", "w:imprint", "w:noProof",
    "w:snapToGrid", "w:vanish", "w:webHidden", "w:color", "w:spacing", "w:w", "w:kern", "w:position", "w:sz", "w:szCs", "w:highlight", "w:u", "w:effect", "w:bdr", "w:shd",
    "w:fitText", "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout", "w:specVanish", "w:oMath",
  ],
  "w:sectPr": [
    "w:headerReference", "w:footerReference", "w:footnotePr", "w:endnotePr", "w:type", "w:pgSz", "w:pgMar", "w:paperSrc", "w:pgBorders", "w:lnNumType", "w:pgNumType",
    "w:cols", "w:formProt", "w:vAlign", "w:noEndnote", "w:titlePg", "w:textDirection", "w:bidi", "w:rtlGutter", "w:docGrid", "w:printerSettings", "w:sectPrChange",
  ],
  "w:style": [
    "w:name", "w:aliases", "w:basedOn", "w:next", "w:link", "w:autoRedefine", "w:hidden", "w:uiPriority", "w:semiHidden", "w:unhideWhenUsed", "w:qFormat", "w:locked",
    "w:personal", "w:personalCompose", "w:personalReply", "w:rsid", "w:pPr", "w:rPr", "w:tblPr", "w:trPr", "w:tcPr", "w:tblStylePr",
  ],
  "w:docDefaults": ["w:rPrDefault", "w:pPrDefault"],
};

/** Nagłówek i stopka w `w:sectPr` mogą się przeplatać: w schemacie to jedna grupa na początku. */
const rank = (parent: string, child: string) => {
  const order = ORDER[parent] as string[];
  const index = order.indexOf(child);
  return parent === "w:sectPr" && child === "w:footerReference" ? order.indexOf("w:headerReference") : index;
};

/** Sprawdza część dokumentu Worda: kolejność właściwości i to, co musi stać na początku albo na końcu. */
export function checkWordPart(root: XmlNode, where: string): void {
  const walk = (node: XmlNode) => {
    if (node.name in ORDER) {
      let last = -1;
      const seen = new Set<string>();
      for (const child of node.children) {
        const at = rank(node.name, child.name);
        assert.ok(at >= 0, `${where}: <${child.name}> nie należy do <${node.name}>`);
        assert.ok(at >= last, `${where}: <${child.name}> stoi w <${node.name}> za późno (kolejność schematu)`);
        const repeatable = child.name === "w:headerReference" || child.name === "w:footerReference";
        assert.ok(repeatable || !seen.has(child.name), `${where}: <${child.name}> powtórzony w <${node.name}>`);
        seen.add(child.name);
        last = at;
      }
    }
    if (node.name === "w:p") assert.ok(node.children.findIndex((child) => child.name === "w:pPr") <= 0, `${where}: <w:pPr> nie jest pierwszym dzieckiem akapitu`);
    if (node.name === "w:r") assert.ok(node.children.findIndex((child) => child.name === "w:rPr") <= 0, `${where}: <w:rPr> nie jest pierwszym dzieckiem <w:r>`);
    if (node.name === "w:t") assert.equal(node.attrs["xml:space"], "preserve", `${where}: <w:t> bez xml:space="preserve" gubi spacje na brzegach`);
    if (node.name === "w:body") {
      const sections = node.children.filter((child) => child.name === "w:sectPr");
      assert.equal(sections.length, 1, `${where}: <w:body> ma mieć jedno własne <w:sectPr>`);
      assert.equal(node.children[node.children.length - 1]?.name, "w:sectPr", `${where}: <w:sectPr> ma być ostatnie w <w:body>`);
    }
    for (const [key, value] of Object.entries(node.attrs)) {
      // Miary w dokumencie są liczbami całkowitymi: ułamek albo „NaN” Word odrzuca.
      if (/^w:(w|h|top|right|bottom|left|header|footer|gutter|line|before|after|firstLine|hanging|pos|start)$/.test(key) || (key === "w:val" && /^w:(sz|outlineLvl)$/.test(node.name))) {
        assert.match(value, /^-?\d+$/, `${where}: ${key}="${value}" w <${node.name}> nie jest liczbą całkowitą`);
      }
    }
    node.children.forEach(walk);
  };
  walk(root);
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** Adres części wskazanej przez powiązanie, względem części, do której plik powiązań należy. */
function resolve(relsPath: string, target: string): string {
  const owner = relsPath.replace(/_rels\/([^/]*)\.rels$/, "$1");
  const parts = (target.startsWith("/") ? target.slice(1) : dirOf(owner) + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && part !== "") out.push(part);
  }
  return out.join("/");
}

/**
 * Sprawdza całą paczkę DOCX (ścieżka → treść) i oddaje jej części po przeczytaniu. Części binarne
 * (obraz) wystarczy podać w `binary`: liczą się do spójności paczki, ale nikt ich nie czyta jako XML.
 */
export function checkDocx(files: Record<string, string>, binary: readonly string[] = []): Record<string, XmlNode> {
  const parsed: Record<string, XmlNode> = {};
  for (const [path, content] of Object.entries(files)) {
    assert.ok(content.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'), `${path}: brak deklaracji XML`);
    parsed[path] = parseXml(content, path);
  }
  const names = new Set([...Object.keys(files), ...binary]);
  const types = parsed["[Content_Types].xml"];
  assert.ok(types, "brak [Content_Types].xml");
  const defaults = new Set(all(types, "Default").map((node) => (node.attrs.Extension ?? "").toLowerCase()));
  const overrides = new Map(all(types, "Override").map((node) => [(node.attrs.PartName ?? "").replace(/^\//, ""), node.attrs.ContentType ?? ""]));
  for (const part of overrides.keys()) assert.ok(names.has(part), `[Content_Types].xml wymienia część, której nie ma: ${part}`);
  for (const name of names) {
    if (name === "[Content_Types].xml") continue;
    const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    assert.ok(overrides.has(name) || defaults.has(extension), `część bez typu treści: ${name}`);
  }
  // Domyślny typ „application/xml” nie wystarcza częściom dokumentu: Word uznaje wtedy plik za uszkodzony.
  const word = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  for (const name of names) {
    const part = /^word\/(document|styles|header|footer|footnotes|settings)\d*\.xml$/.exec(name)?.[1];
    if (part) assert.equal(overrides.get(name), `${word}.${part === "document" ? "document.main" : part}+xml`, `część bez typu treści: ${name}`);
  }

  // Powiązania: każde wskazuje istniejącą część, a identyfikatory w jednym pliku się nie powtarzają.
  const relations = new Map<string, Map<string, { type: string; target: string }>>();
  for (const path of Object.keys(files).filter((name) => name.endsWith(".rels"))) {
    const map = new Map<string, { type: string; target: string }>();
    for (const node of all(parsed[path] as XmlNode, "Relationship")) {
      const id = node.attrs.Id ?? "";
      assert.ok(id && !map.has(id), `${path}: powtórzony albo pusty identyfikator powiązania „${id}”`);
      const target = resolve(path, node.attrs.Target ?? "");
      if (node.attrs.TargetMode !== "External") assert.ok(names.has(target), `${path}: powiązanie ${id} wskazuje część, której nie ma: ${target}`);
      map.set(id, { type: node.attrs.Type ?? "", target });
    }
    relations.set(path, map);
  }
  const main = [...(relations.get("_rels/.rels")?.values() ?? [])].find((relation) => relation.type.endsWith("/officeDocument"));
  assert.equal(main?.target, "word/document.xml", "paczka nie wskazuje dokumentu głównego");

  const styles = new Set(all(parsed["word/styles.xml"] as XmlNode, "w:style").map((node) => node.attrs["w:styleId"] ?? ""));
  for (const [path, root] of Object.entries(parsed)) {
    if (!path.startsWith("word/") || path.endsWith(".rels")) continue;
    checkWordPart(root, path);
    for (const node of all(root, "w:pStyle")) assert.ok(styles.has(node.attrs["w:val"] ?? ""), `${path}: akapit używa stylu, którego nie ma: ${node.attrs["w:val"]}`);
    for (const node of all(root, "w:rStyle")) assert.ok(styles.has(node.attrs["w:val"] ?? ""), `${path}: znaki używają stylu, którego nie ma: ${node.attrs["w:val"]}`);
    // Odwołania r:id muszą mieć powiązanie właściwego rodzaju w pliku powiązań tej części.
    const own = relations.get(`${dirOf(path)}_rels/${path.slice(dirOf(path).length)}.rels`);
    const walk = (node: XmlNode) => {
      const id = node.attrs["r:id"] ?? node.attrs["r:embed"];
      if (id !== undefined) {
        assert.ok(root.attrs["xmlns:r"], `${path}: r:id bez deklaracji przestrzeni nazw r`);
        const relation = own?.get(id);
        assert.ok(relation, `${path}: odwołanie ${id} bez powiązania`);
        if (node.name === "w:headerReference") assert.ok(relation.type.endsWith("/header"), `${path}: ${id} nie jest nagłówkiem`);
        if (node.name === "w:footerReference") assert.ok(relation.type.endsWith("/footer"), `${path}: ${id} nie jest stopką`);
      }
      node.children.forEach(walk);
    };
    walk(root);
  }
  // Przypisy: każdy odsyłacz w dokumencie ma swoją treść, a treść bez odsyłacza byłaby niewidoczna.
  const wanted = all(parsed["word/document.xml"] as XmlNode, "w:footnoteReference").map((node) => node.attrs["w:id"] ?? "");
  const given = parsed["word/footnotes.xml"] ? all(parsed["word/footnotes.xml"], "w:footnote").filter((node) => node.attrs["w:type"] === undefined).map((node) => node.attrs["w:id"] ?? "") : [];
  assert.deepEqual([...wanted].sort(), [...given].sort(), "odsyłacze do przypisów i ich treści się nie zgadzają");
  for (const node of all(parsed["word/styles.xml"] as XmlNode, "w:basedOn")) assert.ok(styles.has(node.attrs["w:val"] ?? ""), `styl oparty na nieistniejącym: ${node.attrs["w:val"]}`);
  return parsed;
}
