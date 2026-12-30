# -*- coding: utf-8 -*-
"""Conferência mecânica de um trabalho .docx: TCC, monografia ou artigo (somente leitura).

Uso:
    python verificar_trabalho.py "<arquivo.docx>" "<pasta de saída>" [--paginas]

Gera em <pasta de saída>:
    texto.txt      texto integral, um parágrafo por linha (tabelas marcadas com [TABELA])
    relatorio.txt  o mesmo relatório impresso na tela
    trabalho.pdf     (com --paginas) PDF exportado pelo Word, para conferir layout
"""
import os, re, sys, zipfile, subprocess, unicodedata
from collections import Counter

if len(sys.argv) < 3:
    print(__doc__); sys.exit(1)
DOCX, OUT = sys.argv[1], sys.argv[2]
WANT_PAGES = '--paginas' in sys.argv
os.makedirs(OUT, exist_ok=True)
try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

z = zipfile.ZipFile(DOCX)
xml = z.read('word/document.xml').decode('utf-8')
body = re.search(r'<w:body>(.*)</w:body>', xml, re.S).group(1)

def ptext(p):
    p = re.sub(r'<w:tab/>', '\t', p)
    return ''.join(re.findall(r'<w:t(?: [^>]*)?>([^<]*)</w:t>', p)).replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>').replace('&quot;', '"')

# ---- parágrafos e tabelas em ordem
blocks = re.findall(r'<w:tbl>.*?</w:tbl>|<w:p[ >].*?</w:p>|<w:p/>', body, re.S)
paras = []   # (texto, xml, em_tabela)
for b in blocks:
    if b.startswith('<w:tbl>'):
        for row in re.findall(r'<w:tr[ >].*?</w:tr>', b, re.S):
            cells = [' '.join(ptext(p) for p in re.findall(r'<w:p[ >].*?</w:p>', c, re.S))
                     for c in re.findall(r'<w:tc>.*?</w:tc>', row, re.S)]
            paras.append(('[TABELA] ' + ' | '.join(cells), row, True))
    else:
        paras.append((ptext(b), b, False))

with open(os.path.join(OUT, 'texto.txt'), 'w', encoding='utf-8') as f:
    f.write('\n'.join(t for t, _, _ in paras))

R = []
def out(s=''):
    R.append(s); print(s)

def norm(s):
    return unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().upper()

def words(s):
    return len(re.findall(r'[\wÀ-ú]+(?:-[\wÀ-ú]+)*', s))

out('=== ARQUIVO: ' + os.path.basename(DOCX))

# ---- página e margens
sect = re.findall(r'<w:sectPr.*?</w:sectPr>', xml, re.S)
for s in sect:
    pg = re.search(r'<w:pgSz [^>]*>', s); mar = re.search(r'<w:pgMar [^>]*>', s)
    def att(tag, a):
        m = re.search(r'w:%s="(\d+)' % a, tag or '') if tag else None
        return int(m.group(1)) if m else None
    if mar:
        cm = lambda v: '%.2f cm' % (v / 567) if v is not None else '?'
        out('Página %s x %s | margens: sup %s, inf %s, esq %s, dir %s' % (
            cm(att(pg.group(0), 'w') if pg else None), cm(att(pg.group(0), 'h') if pg else None),
            cm(att(mar.group(0), 'top')), cm(att(mar.group(0), 'bottom')), cm(att(mar.group(0), 'left')), cm(att(mar.group(0), 'right'))))

# ---- localizar seções
# O sumário repete "INTRODUÇÃO ... 13" e "REFERÊNCIAS ... 45": linha que termina em número de página não é título.
def titulos(padrao):
    return [i for i, (t, _, tb) in enumerate(paras) if not tb and re.match(padrao, t.strip(), re.I)]
refs_t = titulos(r'^(\d+\.?\s*)?REFER[ÊE]NCIAS(\s+BIBLIOGR[ÁA]FICAS)?\s*:?$')
idx_ref = refs_t[-1] if refs_t else None
intro_t = [i for i in titulos(r'^(\d+\.?\s*)?INTRODU[ÇC][ÃA]O\s*:?$') if idx_ref is None or i < idx_ref]
idx_intro = intro_t[-1] if intro_t else None
estilo_titulo = re.compile(r'<w:pStyle w:val="(?:Ttulo|Heading|T[ií]tulo)\s?\d"')
heading_re = re.compile(r'^\s*(\d+(?:\.\d+)*)\.?\s+\S')
out('Introdução no parágrafo %s; Referências no parágrafo %s' % (idx_intro, idx_ref))

# ---- resumo / abstract / palavras-chave
def find_after(label):
    for i, (t, _, tb) in enumerate(paras):
        if not tb and t.strip().rstrip(':').lower() == label:
            for j in range(i + 1, min(i + 6, len(paras))):
                tt = paras[j][0].strip()
                if words(tt) > 40:
                    return tt
    return None
res = find_after('resumo'); abs_ = find_after('abstract')
out('Resumo: %s palavras | Abstract: %s palavras' % (words(res) if res else 'não encontrado', words(abs_) if abs_ else 'não encontrado'))
for lab in ['Palavras-chave', 'Keywords']:
    t = next((t for t, _, _ in paras if t.strip().lower().startswith(lab.lower())), None)
    if t:
        termos = [x for x in re.split(r';', t.split(':', 1)[1]) if x.strip(' .')]
        out('%s: %d termos -> %s' % (lab, len(termos), t.split(':', 1)[1].strip()))
    else:
        out('%s: não encontrado' % lab)

# ---- palavras por seção
out('\n--- Palavras por seção (corpo, sem tabelas) ---')
if idx_intro is not None:
    end = idx_ref if idx_ref is not None else len(paras)
    cur, cnt, order = 'antes', Counter(), []
    for t, p, tb in paras[idx_intro:end]:
        st = t.strip()
        if not tb and st and words(st) <= 20 and (heading_re.match(st) or estilo_titulo.search(p) or st == paras[idx_intro][0].strip()):
            cur = st[:60]; order.append(cur); continue
        if not tb:
            cnt[cur] += words(st)
    for h in order:
        out('%6d  %s' % (cnt[h], h))
    out('%6d  TOTAL do corpo' % sum(cnt.values()))

# ---- parágrafos longos
longos = [(words(t), t[:70]) for t, _, tb in paras[(idx_intro or 0):(idx_ref or len(paras))] if not tb and words(t) > 170]
out('\nParágrafos com mais de 170 palavras: %d' % len(longos))
for n, t in longos:
    out('  %d palavras: "%s..."' % (n, t))

# ---- formatação dos parágrafos do corpo
fonts, sizes, lines, firsts, jcs = Counter(), Counter(), Counter(), Counter(), Counter()
for t, p, tb in paras[(idx_intro or 0):(idx_ref or len(paras))]:
    if tb or words(t) < 25:
        continue
    for f in re.findall(r'<w:rFonts [^>]*w:ascii="([^"]+)"', p): fonts[f] += 1
    for s in re.findall(r'<w:sz w:val="(\d+)"', p): sizes[int(s) / 2] += 1
    m = re.search(r'<w:spacing [^>]*w:line="(\d+)"', p); lines[{'240': 'simples', '360': '1,5', '480': 'duplo'}.get(m.group(1), m.group(1)) if m else 'herdado do estilo'] += 1
    m = re.search(r'w:firstLine="(\d+)"', p); firsts['%.2f cm' % (int(m.group(1)) / 567) if m else 'sem recuo'] += 1
    m = re.search(r'<w:jc w:val="(\w+)"', p); jcs[m.group(1) if m else 'herdado'] += 1
out('\n--- Formatação dos parágrafos de texto (corpo) ---')
out('Fontes: %s' % dict(fonts)); out('Tamanhos (pt): %s' % dict(sizes))
out('Citações longas (recuo de 4 cm gravado no parágrafo): %d' % len(re.findall(r'w:(?:left|start)="22(?:6[5-9]|7[0-5])"', body)))
out('Entrelinha: %s' % dict(lines)); out('Recuo 1ª linha: %s' % dict(firsts)); out('Alinhamento: %s' % dict(jcs))
styles = z.read('word/styles.xml').decode('utf-8')
dflt = re.search(r'<w:docDefaults>.*?</w:docDefaults>', styles, re.S)
if dflt:
    f = re.search(r'w:ascii="([^"]+)"', dflt.group(0)); s = re.search(r'<w:sz w:val="(\d+)"', dflt.group(0))
    out('Padrão do documento (estilos): fonte %s, %s pt' % (f.group(1) if f else '?', int(s.group(1)) / 2 if s else '?'))

# ---- ilustrações
out('\n--- Ilustrações e tabelas ---')
caps = [t.strip() for t, _, tb in paras[(idx_intro or 0):] if not tb and re.match(r'^(Quadro|Tabela|Figura|Gráfico|Gr[aá]fico)\s+\d+\s*[–-]', t.strip())]
fontes = [t.strip() for t, _, tb in paras if not tb and re.match(r'^Fonte\s*:', t.strip())]
for c in caps: out('  ' + c[:110])
out('Legendas: %d | Linhas "Fonte:": %d | Tabelas no XML: %d' % (len(caps), len(fontes), body.count('<w:tbl>')))
corpo_txt = ' '.join(t for t, _, tb in paras[(idx_intro or 0):(idx_ref or len(paras))] if not tb)
for c in caps:
    m = re.match(r'^(\w+\s+\d+)', c)
    refs_no_texto = len(re.findall(re.escape(m.group(1)) + r'\b', corpo_txt)) - 1
    if refs_no_texto < 1:
        out('  ATENÇÃO: "%s" não é mencionado no texto' % m.group(1))

# ---- placeholders
out('\n--- Marcadores / pendências ---')
hl = re.findall(r'<w:highlight w:val="(\w+)"/>', xml)
out('Trechos com realce (highlight): %s' % dict(Counter(hl)))
pend = [t.strip()[:90] for t, _, _ in paras if re.search(r'\b(AUTOR \(|XXX|xxx|TODO|\[inserir|\[preencher|Lorem)', t)]
for p in pend: out('  ' + p)
for part in ['word/header1.xml', 'word/header2.xml', 'word/footer1.xml', 'word/footer2.xml']:
    if part in z.namelist():
        out('%s: "%s"' % (part, ptext(z.read(part).decode('utf-8'))[:120]))

# ---- citações x referências
out('\n--- Citações x referências ---')
refs = []
if idx_ref is not None:
    for t, _, tb in paras[idx_ref + 1:]:
        t = t.strip()
        if t and not tb and re.search(r'\b(1[89]\d\d|20\d\d)\b', t):
            refs.append(t)
out('Referências encontradas: %d' % len(refs))

def ref_key(r):
    k = re.split(r'[,.]', r, maxsplit=1)[0]
    k = re.sub(r'\s*\(.*?\)', '', k)
    return norm(k).strip()

ref_info = [(ref_key(r), set(re.findall(r'\b(1[89]\d\d|20\d\d)[a-z]?\b', r)), r) for r in refs]
# ordem alfabética
keys = [norm(r) for r in refs]
fora = [refs[i][:50] for i in range(1, len(keys)) if keys[i] < keys[i - 1]]
out('Fora de ordem alfabética: %s' % (fora if fora else 'nenhuma'))

corpo_n = norm(corpo_txt + ' ' + ' '.join(t for t, _, tb in paras[(idx_intro or 0):(idx_ref or len(paras))] if tb))
nao_citadas = []
for k, yrs, r in ref_info:
    ok = any(re.search(re.escape(k) + r'.{0,160}?' + y, corpo_n) for y in yrs) if k else False
    if not ok:
        nao_citadas.append(r[:100])
out('Referências que parecem NÃO citadas no texto: %d' % len(nao_citadas))
for r in nao_citadas: out('  - ' + r)

# citações no texto sem referência: cada ano entre parênteses / após nome
sem_ref = []
for m in re.finditer(r'(\b(?:1[89]\d\d|20\d\d)[a-z]?\b)(?=[),;:]|\s*,\s*p\.)', corpo_txt):
    y = m.group(1)[:4]
    janela = norm(corpo_txt[max(0, m.start() - 160):m.start()])
    cand = [k for k, yrs, _ in ref_info if y in yrs and k and k in janela]
    if not cand:
        trecho = corpo_txt[max(0, m.start() - 60):m.end() + 1].replace('\n', ' ')
        sem_ref.append(trecho)
out('Citações no texto sem referência correspondente (conferir à mão; pode haver falso positivo): %d' % len(sem_ref))
for s in sem_ref: out('  - "...%s"' % s)

# DOIs
dois = re.findall(r'10\.\d{4,9}/[^\s]+?(?=\.?(?:\s|$))', '\n'.join(refs))
out('\nDOIs nas referências (%d):' % len(dois))
for d in dois: out('  ' + d)

# ---- páginas via Word
if WANT_PAGES:
    pdf = os.path.abspath(os.path.join(OUT, 'trabalho.pdf'))
    ps = ("$w = New-Object -ComObject Word.Application; $w.Visible = $false; $w.DisplayAlerts = 0; $w.AutomationSecurity = 3; "  # 3 = macros desligadas
          "try { $d = $w.Documents.Open('%s', $false, $true); $n = $d.ComputeStatistics(2); "
          "$d.SaveAs2('%s', 17); $d.Close($false); Write-Output $n } finally { $w.Quit() }") % (
        os.path.abspath(DOCX).replace("'", "''"), pdf.replace("'", "''"))
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-Command', ps], capture_output=True, text=True, timeout=180)
        out('\nPáginas (Word): %s | PDF: %s' % (r.stdout.strip() or r.stderr.strip()[:200], pdf))
    except Exception as e:
        out('\nPáginas: falhou (%s)' % e)

with open(os.path.join(OUT, 'relatorio.txt'), 'w', encoding='utf-8') as f:
    f.write('\n'.join(R))
