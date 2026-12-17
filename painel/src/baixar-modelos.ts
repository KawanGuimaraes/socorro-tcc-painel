/**
 * Baixa os modelos e manuais da biblioteca (materiais/biblioteca-modelos/indice.csv) que ainda não estão
 * no computador. Os PDFs e DOCX ficam fora do git (são ~100 MB).   npm run baixar-modelos
 */
import fs from "node:fs";
import path from "node:path";

import { lerCsv, PASTA_MATERIAIS } from "./trabalho.js";

const base = path.join(PASTA_MATERIAIS, "biblioteca-modelos");
const lista = lerCsv(fs.readFileSync(path.join(base, "indice.csv"), "utf8"));
let ok = 0, ja = 0, falhou = 0;
for (const m of lista) {
  const local = m["Arquivo local"] ?? "";
  if (!local.startsWith("arquivos/") || !/^https?:\/\//.test(m["Link"] ?? "")) continue;
  const destino = path.join(base, local);
  if (!path.resolve(destino).startsWith(path.resolve(base) + path.sep)) continue;
  if (fs.existsSync(destino)) { ja++; continue; }
  try {
    const r = await fetch(m["Link"]!, { redirect: "follow", signal: AbortSignal.timeout(120_000), headers: { "user-agent": "Mozilla/5.0" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer()));
    ok++;
    console.log(`baixado: ${local}`);
  } catch (e) {
    falhou++;
    console.log(`falhou: ${m["Instituição"]} · ${m["Título"]} (${e instanceof Error ? e.message : e}) → ${m["Link"]}`);
  }
}
console.log(`\n${ok} baixados, ${ja} já estavam aqui, ${falhou} falharam (abra o link à mão e salve no caminho indicado).`);
