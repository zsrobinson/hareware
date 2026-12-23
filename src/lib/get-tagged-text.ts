/*
  An article as an InDesign tagged text file. From Adobe's Tagged Text User
  Guide (CS3, the newest found; www.adobe.com/go/learn_id_taggedtext):

  - a paragraph begins on a new line with <ParaStyle:>;
  - anything outside the angle brackets, spaces included, lands on the page;
  - a character can be given as its code: <0x000D> is a paragraph return. The
    guide escapes characters in a tag with a backslash, so one of the article's
    own goes as its code.

  A list's numbers and bullets are typed out rather than made InDesign's own:
  its list tags change between versions, and an unknown one lands as text.
*/

const HEADER = `<ASCII-MAC>
<Version:21.2><FeatureSet:InDesign-Roman><ColorTable:=<Black:COLOR:CMYK:Process:0,0,0,1>>
`;
const PARAGRAPH =
  "<ParaStyle:><pSpaceAfter:9.000000><pTextAlignment:JustifyLeft>";
const RETURN = "<0x000D>";
/** the diamond that ends every article */
const FOOTER =
  " <cLigatures:0><cOTFContAlt:0><0x25C6><cLigatures:><cOTFContAlt:>";

/* what starts a paragraph and ends the one before it */
const BLOCK =
  /^(P|H[1-6]|PRE|BLOCKQUOTE|[OU]L|LI|DL|DT|DD|TABLE|TR|CAPTION|DIV)$/;
/* carried over whole, so not worth a warning */
const CARRIED = new Set(["P", "STRONG", "EM", "BR"]);

export function getTaggedText(body: Element[]) {
  const paragraphs: string[] = [];
  const unprocessed = new Set<string>();
  let line = "";
  /** a list item's number or bullet, until its text comes */
  let marker = "";
  /** at the start of a line or after a space, where html drops another */
  let spaced = true;

  const endParagraph = () => {
    if (line.trim()) {
      paragraphs.push(PARAGRAPH + marker + line.trimEnd());
      marker = "";
    }
    line = "";
    spaced = true;
  };

  function addText(text: string, typeface: string, verse: boolean) {
    const kept = verse
      ? text
      : text.replace(/[ \t\r\n]+/g, " ").replace(spaced ? /^ / : "", "");
    if (!kept) return;
    line += typeface
      ? `<cTypeface:${typeface}>${encode(kept)}<cTypeface:>`
      : encode(kept);
    spaced = !verse && kept.endsWith(" ");
  }

  function walk(node: Node, bold: boolean, italic: boolean, verse: boolean) {
    const name = node.nodeName;
    if (name === "#text") {
      const typeface = [bold && "Bold", italic && "Italic"];
      return addText(
        node.nodeValue ?? "",
        typeface.filter(Boolean).join(" "),
        verse,
      );
    }
    if (!CARRIED.has(name)) unprocessed.add(name);

    if (BLOCK.test(name)) endParagraph();
    if (name === "LI") marker = markerOf(node as Element);
    const nextCell =
      /^T[HD]$/.test(name) && (node as Element).previousElementSibling;
    if (name === "BR" || nextCell) {
      line += name === "BR" ? RETURN : "\t";
      spaced = true;
    }
    for (const child of node.childNodes)
      walk(
        child,
        bold || name === "STRONG",
        italic || name === "EM",
        verse || name === "PRE",
      );
    if (BLOCK.test(name)) endParagraph();
  }
  for (const el of body) walk(el, false, false, false);

  return { output: HEADER + paragraphs.join("\n") + FOOTER, unprocessed };
}

/** what a list prints before an item: "3. ", "C. " or a bullet */
function markerOf(item: Element): string {
  const list = item.parentElement;
  if (list?.nodeName !== "OL") return `${encode("•")} `;

  const items = [...list.children].filter((el) => el.nodeName === "LI");
  const down = list.hasAttribute("reversed");
  const first = Number(list.getAttribute("start") ?? (down ? items.length : 1));
  const number = first + items.indexOf(item) * (down ? -1 : 1);

  const [, letters] =
    /(upper|lower)-alpha/.exec(list.getAttribute("style") ?? "") ?? [];
  if (!letters || number < 1 || number > 26) return `${number}. `;
  const letter = String.fromCharCode(64 + number);
  return `${letters === "upper" ? letter : letter.toLowerCase()}. `;
}

/* UTF-16 code units, so an emoji goes as its surrogate pair,
   <0xD83D><0xDE00> */
function encode(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a) out += RETURN;
    else if (code >= 0x20 && code <= 0x7e && !"<>\\".includes(text[i]!))
      out += text[i];
    else out += `<0x${code.toString(16).toUpperCase().padStart(4, "0")}>`;
  }
  return out;
}
