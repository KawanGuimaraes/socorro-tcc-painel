"""Per-page PDF text extractor (no external libs).

Usage: python pdftext.py input.pdf output.txt
Writes '=== PAGE n ===' blocks (n = 1-based PDF page index).
Handles FlateDecode, object streams, ToUnicode CMaps, Type0 (2-byte) and simple fonts.
"""
import re
import sys
import zlib

OBJ_RE = re.compile(rb'(\d+)\s+(\d+)\s+obj\b(.*?)\bendobj', re.S)


def inflate(raw):
    raw = raw.lstrip(b'\r\n')
    for cand in (raw, raw[1:], raw[2:]):
        try:
            return zlib.decompress(cand)
        except Exception:
            pass
    try:
        return zlib.decompressobj().decompress(raw)
    except Exception:
        return None


def stream_data(body):
    j = body.find(b'stream')
    if j < 0:
        return None
    k = body.rfind(b'endstream')
    raw = body[j + 6:k]
    if b'FlateDecode' in body[:j]:
        return inflate(raw)
    return raw.lstrip(b'\r\n')


def load_objects(data):
    objs = {}
    for m in OBJ_RE.finditer(data):
        objs[int(m.group(1))] = m.group(3)
    for n, b in list(objs.items()):
        if b'/ObjStm' in b:
            try:
                N = int(re.search(rb'/N\s+(\d+)', b).group(1))
                F = int(re.search(rb'/First\s+(\d+)', b).group(1))
                s = stream_data(b)
                hdr = list(map(int, s[:F].split()))
                pairs = [(hdr[i], hdr[i + 1]) for i in range(0, 2 * N, 2)]
                for i, (on, off) in enumerate(pairs):
                    end = pairs[i + 1][1] if i + 1 < len(pairs) else len(s) - F
                    objs.setdefault(on, s[F + off:F + end])
            except Exception:
                pass
    return objs


def ref_of(body, key):
    m = re.search(rb'/' + key + rb'\s+(\d+)\s+0\s+R', body)
    return int(m.group(1)) if m else None


def page_list(objs):
    root = None
    for n, b in objs.items():
        if re.search(rb'/Type\s*/Catalog', b):
            root = n
            break
    out = []
    seen = set()

    def walk(n):
        if n in seen or n not in objs:
            return
        seen.add(n)
        b = objs[n]
        if re.search(rb'/Type\s*/Pages\b', b):
            kids = re.search(rb'/Kids\s*\[(.*?)\]', b, re.S)
            if kids:
                for k in re.findall(rb'(\d+)\s+0\s+R', kids.group(1)):
                    walk(int(k))
        elif re.search(rb'/Type\s*/Page\b', b):
            out.append(n)

    if root is not None:
        pr = ref_of(objs[root], b'Pages')
        if pr:
            walk(pr)
    if not out:  # fallback: all page objects in file order
        out = [n for n, b in sorted(objs.items()) if re.search(rb'/Type\s*/Page\b', b)]
    return out


def parse_cmap(cm):
    mp = {}
    for blk in re.findall(rb'beginbfchar(.*?)endbfchar', cm, re.S):
        for s, d in re.findall(rb'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>', blk):
            try:
                mp[int(s, 16)] = bytes.fromhex(d.decode()).decode('utf-16-be', 'ignore')
            except Exception:
                pass
    for blk in re.findall(rb'beginbfrange(.*?)endbfrange', cm, re.S):
        for lo, hi, rest in re.findall(
                rb'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]+>)', blk):
            lo_i, hi_i = int(lo, 16), int(hi, 16)
            if rest.startswith(b'['):
                for i, it in enumerate(re.findall(rb'<([0-9A-Fa-f]+)>', rest)):
                    try:
                        mp[lo_i + i] = bytes.fromhex(it.decode()).decode('utf-16-be', 'ignore')
                    except Exception:
                        pass
            else:
                base_b = bytes.fromhex(rest.strip(b'<>').decode())
                try:
                    base_s = base_b.decode('utf-16-be')
                    base = ord(base_s[-1])
                    prefix = base_s[:-1]
                except Exception:
                    continue
                for c in range(lo_i, hi_i + 1):
                    try:
                        mp[c] = prefix + chr(base + (c - lo_i))
                    except Exception:
                        pass
    return mp


class Font:
    def __init__(self, cmap, two_byte, codec='cp1252'):
        self.cmap = cmap
        self.two_byte = two_byte
        self.codec = codec

    def decode(self, raw):
        if self.two_byte:
            out = []
            for i in range(0, len(raw) - 1, 2):
                code = (raw[i] << 8) | raw[i + 1]
                out.append(self.cmap.get(code, ''))
            return ''.join(out)
        if self.cmap:
            return ''.join(self.cmap.get(b, chr(b) if 32 <= b < 127 else '') for b in raw)
        return raw.decode(self.codec, 'ignore')


def build_font(objs, fnum, cache):
    if fnum in cache:
        return cache[fnum]
    b = objs.get(fnum, b'')
    two = b'/Type0' in b
    cmap = {}
    tu = ref_of(b, b'ToUnicode')
    if tu and tu in objs:
        cm = stream_data(objs[tu])
        if cm:
            cmap = parse_cmap(cm)
    enc = b
    er = ref_of(b, b'Encoding')
    if er and er in objs:
        enc = b + objs[er]
    codec = 'mac_roman' if b'MacRomanEncoding' in enc else 'cp1252'
    f = Font(cmap, two, codec)
    cache[fnum] = f
    return f


def resources_for(objs, pnum):
    n = pnum
    for _ in range(20):
        b = objs.get(n, b'')
        m = re.search(rb'/Resources\s+(\d+)\s+0\s+R', b)
        if m:
            return objs.get(int(m.group(1)), b'')
        i = b.find(b'/Resources')
        if i >= 0:
            return b[i:]
        par = ref_of(b, b'Parent')
        if not par:
            return b''
        n = par
    return b''


def font_map(objs, res, cache):
    fm = {}
    m = re.search(rb'/Font\s+(\d+)\s+0\s+R', res)
    fdict = objs.get(int(m.group(1)), b'') if m else None
    if fdict is None:
        m2 = re.search(rb'/Font\s*<<(.*?)>>', res, re.S)
        fdict = m2.group(1) if m2 else b''
    for name, num in re.findall(rb'/([^\s/<>\[\]()]+)\s+(\d+)\s+0\s+R', fdict):
        fm[name.decode('latin-1')] = build_font(objs, int(num), cache)
    return fm


ESC = {ord('n'): 10, ord('r'): 13, ord('t'): 9, ord('b'): 8, ord('f'): 12,
       ord('('): 40, ord(')'): 41, 92: 92}


def tokenize(s):
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c in b' \t\r\n\x00\x0c':
            i += 1
        elif c == 0x25:  # %
            while i < n and s[i] not in b'\r\n':
                i += 1
        elif c == 0x28:  # (
            depth, i, buf = 1, i + 1, bytearray()
            while i < n and depth:
                ch = s[i]
                if ch == 92:
                    i += 1
                    if i >= n:
                        break
                    e = s[i]
                    if 48 <= e <= 55:
                        o = bytes([e])
                        for _ in range(2):
                            if i + 1 < n and 48 <= s[i + 1] <= 55:
                                i += 1
                                o += bytes([s[i]])
                        buf.append(int(o, 8) & 255)
                    elif e in (10, 13):
                        pass
                    else:
                        buf.append(ESC.get(e, e))
                elif ch == 40:
                    depth += 1
                    buf.append(ch)
                elif ch == 41:
                    depth -= 1
                    if depth:
                        buf.append(ch)
                else:
                    buf.append(ch)
                i += 1
            yield ('str', bytes(buf))
        elif c == 0x3C and i + 1 < n and s[i + 1] == 0x3C:
            yield ('op', '<<')
            i += 2
        elif c == 0x3E and i + 1 < n and s[i + 1] == 0x3E:
            yield ('op', '>>')
            i += 2
        elif c == 0x3C:
            j = s.find(b'>', i)
            hx = re.sub(rb'\s', b'', s[i + 1:j])
            if len(hx) % 2:
                hx += b'0'
            try:
                yield ('str', bytes.fromhex(hx.decode()))
            except Exception:
                pass
            i = j + 1
        elif c == 0x5B:
            yield ('[', None)
            i += 1
        elif c == 0x5D:
            yield (']', None)
            i += 1
        elif c == 0x2F:
            j = i + 1
            while j < n and s[j] not in b' \t\r\n/[]()<>{}%':
                j += 1
            yield ('name', s[i + 1:j].decode('latin-1'))
            i = j
        else:
            j = i
            while j < n and s[j] not in b' \t\r\n/[]()<>{}%':
                j += 1
            tok = s[i:j].decode('latin-1')
            i = j if j > i else i + 1
            try:
                yield ('num', float(tok))
            except ValueError:
                yield ('op', tok)


def page_text(content, fonts):
    out = []
    stack = []
    cur = Font({}, False)
    arr = None
    for kind, val in tokenize(content):
        if kind == '[':
            arr = []
        elif kind == ']':
            stack.append(('arr', arr))
            arr = None
        elif arr is not None:
            arr.append((kind, val))
        elif kind == 'op':
            if val == 'Tf' and len(stack) >= 2 and stack[-2][0] == 'name':
                cur = fonts.get(stack[-2][1], cur)
            elif val in ('Tj', "'", '"'):
                if val != 'Tj':
                    out.append('\n')
                strs = [v for k, v in stack if k == 'str']
                if strs:
                    out.append(cur.decode(strs[-1]))
            elif val == 'TJ':
                arrs = [v for k, v in stack if k == 'arr']
                if arrs:
                    for k2, v2 in arrs[-1]:
                        if k2 == 'str':
                            out.append(cur.decode(v2))
                        elif k2 == 'num' and v2 < -200:
                            out.append(' ')
            elif val in ('Td', 'TD', 'Tm'):
                out.append('\x01')
            elif val == 'T*':
                out.append('\n')
            elif val == 'ET':
                out.append('\n')
            stack = []
        else:
            stack.append((kind, val))
    txt = ''.join(out)
    # Glyph-by-glyph pages (one Td per character, word breaks carried by real
    # space glyphs): positioning moves are not word breaks. Otherwise they are.
    segs = [s for s in txt.split('\x01') if s.strip()]
    single = sum(1 for s in segs if len(s.strip()) <= 1)
    glyph_mode = segs and single / len(segs) > 0.5
    txt = txt.replace('\x01', '' if glyph_mode else ' ')
    txt = re.sub(r'[ \t]+', ' ', txt)
    txt = re.sub(r'\n\s*\n+', '\n', txt)
    return txt.strip()


def main(src, dst):
    data = open(src, 'rb').read()
    objs = load_objects(data)
    pages = page_list(objs)
    cache = {}
    with open(dst, 'w', encoding='utf-8') as fh:
        for idx, pnum in enumerate(pages, 1):
            pb = objs.get(pnum, b'')
            res = resources_for(objs, pnum)
            fonts = font_map(objs, res, cache)
            cont = b''
            m = re.search(rb'/Contents\s*\[(.*?)\]', pb, re.S)
            refs = re.findall(rb'(\d+)\s+0\s+R', m.group(1)) if m else []
            if not refs:
                r = ref_of(pb, b'Contents')
                refs = [str(r).encode()] if r else []
            for r in refs:
                sd = stream_data(objs.get(int(r), b''))
                if sd:
                    cont += sd + b'\n'
            try:
                t = page_text(cont, fonts)
            except Exception as e:  # keep going on odd pages
                t = '[erro: %s]' % e
            fh.write('=== PAGE %d ===\n%s\n' % (idx, t))
    print('pages:', len(pages))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
