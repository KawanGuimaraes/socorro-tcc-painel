/**
 * .docx sem biblioteca: um .docx é um ZIP com XML dentro. Aqui só o necessário para
 * (1) ler o texto dos parágrafos de word/document.xml e (2) gravar um documento simples.
 */
import zlib from "node:zlib";

import type { Trecho } from "./abnt.js";

// ------------------------------------------------------------------ leitura

/** Extrai um arquivo de dentro do ZIP (método 0 = guardado, 8 = deflate). */
export function lerDoZip(zip: Buffer, nome: string): Buffer | null {
  // Fim do diretório central: assinatura 0x06054b50, nos últimos 64 KB.
  let fim = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) if (zip.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) return null;
  const total = zip.readUInt16LE(fim + 10);
  let p = zip.readUInt32LE(fim + 16);
  for (let n = 0; n < total && p + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) return null;
    const metodo = zip.readUInt16LE(p + 10);
    const tamComp = zip.readUInt32LE(p + 20);
    const lenNome = zip.readUInt16LE(p + 28), lenExtra = zip.readUInt16LE(p + 30), lenCom = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const esse = zip.subarray(p + 46, p + 46 + lenNome).toString("utf8");
    if (esse === nome) {
      const ini = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const dados = zip.subarray(ini, ini + tamComp);
      if (metodo === 0) return Buffer.from(dados);
      if (metodo === 8) return zlib.inflateRawSync(dados);
      return null;
    }
    p += 46 + lenNome + lenExtra + lenCom;
  }
  return null;
}

const entidades = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

/** Parágrafos de texto de um .docx (um por linha). */
export function paragrafosDocx(arquivo: Buffer): string[] {
  const xml = lerDoZip(arquivo, "word/document.xml");
  if (!xml) throw new Error("não consegui abrir o .docx (arquivo corrompido ou não é Word)");
  const s = xml.toString("utf8");
  const out: string[] = [];
  for (const m of s.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const p = m[0].replace(/<w:tab\/>/g, "\t").replace(/<w:br\/>/g, " ");
    const texto = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((t) => entidades(t[1]!)).join("");
    out.push(texto.trim());
  }
  return out;
}

/** Separa corpo e lista de referências pelo título "REFERÊNCIAS" (o último, para pular o sumário). */
export function separarCorpoEReferencias(paragrafos: string[]) {
  const titulo = (l: string) => /^(\d+(\.\d+)*\s*)?refer[eê]ncias(\s+bibliogr[aá]ficas)?\s*$/i.test(l.trim());
  let i = -1;
  paragrafos.forEach((l, k) => { if (titulo(l)) i = k; });
  if (i < 0) return { corpo: paragrafos.join("\n"), referencias: "" };
  let f = paragrafos.length;
  for (let k = i + 1; k < paragrafos.length; k++) if (/^(ap[eê]ndice|anexo|gloss[aá]rio)s?\b/i.test(paragrafos[k]!.trim())) { f = k; break; }
  // Cada parágrafo do Word já é uma referência: separa com linha em branco.
  return { corpo: paragrafos.slice(0, i).join("\n"), referencias: paragrafos.slice(i + 1, f).filter(Boolean).join("\n\n") };
}

// ------------------------------------------------------------------ escrita

function zipGuardado(arquivos: { nome: string; dados: Buffer }[]) {
  const partes: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, "utf8");
    const crc = zlib.crc32(a.dados);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(0, 8);
    loc.writeUInt32LE(0, 10); loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(a.dados.length, 18); loc.writeUInt32LE(a.dados.length, 22);
    loc.writeUInt16LE(nome.length, 26); loc.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(0, 10);
    cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(a.dados.length, 20); cen.writeUInt32LE(a.dados.length, 24);
    cen.writeUInt16LE(nome.length, 28); cen.writeUInt32LE(off, 42);
    partes.push(loc, nome, a.dados);
    central.push(cen, nome);
    off += loc.length + nome.length + a.dados.length;
  }
  const tamCentral = central.reduce((s, b) => s + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(off, 16);
  return Buffer.concat([...partes, ...central, fim]);
}

const x = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

export type Paragrafo = { trechos: Trecho[]; estilo?: "titulo" | "subtitulo" | "referencia" | "nota" };

function paragrafoXml(p: Paragrafo) {
  const pPr = p.estilo === "titulo" ? '<w:pPr><w:spacing w:after="240"/></w:pPr>'
    : p.estilo === "subtitulo" ? '<w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>'
    : p.estilo === "referencia" ? '<w:pPr><w:spacing w:before="240" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    : '<w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr>';
  const tam = p.estilo === "titulo" ? 32 : p.estilo === "subtitulo" ? 26 : p.estilo === "nota" ? 20 : 24;
  const runs = p.trechos.map((t) => {
    const negrito = t.negrito || p.estilo === "titulo" || p.estilo === "subtitulo";
    return `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${negrito ? "<w:b/>" : ""}${p.estilo === "nota" ? '<w:color w:val="555555"/>' : ""}<w:sz w:val="${tam}"/></w:rPr><w:t xml:space="preserve">${x(t.t)}</w:t></w:r>`;
  }).join("");
  return `<w:p>${pPr}${runs}</w:p>`;
}

/** Documento Word simples: A4, margens ABNT (3/2 cm), Arial 12. */
export function gerarDocx(paragrafos: Paragrafo[], titulo = "Documento") {
  const corpo = paragrafos.map(paragrafoXml).join("");
  const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${corpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1701" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const arquivos = [
    { nome: "[Content_Types].xml", dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { nome: "_rels/.rels", dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { nome: "docProps/core.xml", dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(titulo)}</dc:title><dc:creator>Socorro TCC</dc:creator><dc:language>pt-BR</dc:language></cp:coreProperties>` },
    { nome: "word/document.xml", dados: documento },
  ];
  return zipGuardado(arquivos.map((a) => ({ nome: a.nome, dados: Buffer.from(a.dados, "utf8") })));
}
