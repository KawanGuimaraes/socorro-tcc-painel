"""
Detector de texto de IA do painel Socorro TCC (Binoculars, roda só no computador).

O painel abre este script sozinho quando o Kawan pede uma medição no Medidor de IA e conversa com ele por
linhas JSON no stdin/stdout:
    entrada: {"id": 1, "blocos": ["trecho 1", "trecho 2"]}
    saída:   {"id": 1, "pontuacoes": [0.91, 1.02]}
Pontuação menor = mais parecida com texto de IA. Os limiares ficam no painel (src/medidor-ia.ts).

Método: Binoculars (Hans et al., 2024). Compara a perplexidade do texto para um modelo com a
"perplexidade cruzada" entre dois modelos parentes. Não precisa de treino e funciona em português.
Modelos: Qwen2.5-1.5B (observador) e Qwen2.5-1.5B-Instruct (executor), baixados do Hugging Face na
primeira vez (cerca de 6 GB). Nenhum texto sai do computador.

Uso direto:
    python detector.py --servir         (o que o painel usa)
    python detector.py --testar         (confere a instalação com dois trechos de exemplo)
    python detector.py arquivo.txt      (pontua cada parágrafo de um .txt)

Aviso: nenhum detector é confiável o bastante em português para dizer quanto de um texto é IA.
Isto serve só como alerta para revisar, nunca como prova.
"""
import json
import os
import sys

os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

OBSERVADOR = os.environ.get("DETECTOR_OBSERVADOR", "Qwen/Qwen2.5-1.5B")
EXECUTOR = os.environ.get("DETECTOR_EXECUTOR", "Qwen/Qwen2.5-1.5B-Instruct")
MAX_TOKENS = 512


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def carregar():
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    dispositivo = "cuda" if torch.cuda.is_available() else "cpu"
    if dispositivo == "cpu":
        torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
    tipo = torch.bfloat16
    log(f"Carregando {OBSERVADOR} e {EXECUTOR} em {dispositivo} (na primeira vez baixa os modelos)...")
    tok = AutoTokenizer.from_pretrained(OBSERVADOR)
    obs = AutoModelForCausalLM.from_pretrained(OBSERVADOR, torch_dtype=tipo).to(dispositivo).eval()
    exe = AutoModelForCausalLM.from_pretrained(EXECUTOR, torch_dtype=tipo).to(dispositivo).eval()
    return torch, tok, obs, exe, dispositivo


def pontuar(ctx, texto):
    torch, tok, obs, exe, dispositivo = ctx
    e = tok(texto, return_tensors="pt", truncation=True, max_length=MAX_TOKENS).to(dispositivo)
    if e["input_ids"].shape[1] < 16:
        return None
    with torch.no_grad():
        lo = obs(**e).logits[0, :-1].float()
        le = exe(**e).logits[0, :-1].float()
    y = e["input_ids"][0, 1:]
    log_ppl = torch.nn.functional.cross_entropy(le, y)
    x_ppl = -(torch.softmax(lo, -1) * torch.log_softmax(le, -1)).sum(-1).mean()
    return round(float(log_ppl / x_ppl), 5)


def servir():
    try:
        ctx = carregar()
    except ModuleNotFoundError as e:
        log(f"ModuleNotFoundError: {e}. Rode: pip install -r detector-ia/requirements.txt")
        sys.exit(2)
    print(json.dumps({"pronto": True, "modelo": f"Binoculars ({OBSERVADOR} + {EXECUTOR})", "dispositivo": ctx[4]}), flush=True)
    for linha in sys.stdin:  # termina quando o painel fecha o stdin
        linha = linha.strip()
        if not linha:
            continue
        pid = None
        try:
            pedido = json.loads(linha)
            pid = pedido.get("id")
            notas = [pontuar(ctx, str(b)) for b in pedido.get("blocos", [])]
            print(json.dumps({"id": pid, "pontuacoes": notas}), flush=True)
        except Exception as e:  # noqa: BLE001 - devolve o erro para o painel mostrar
            print(json.dumps({"id": pid, "erro": f"{type(e).__name__}: {e}"}), flush=True)


EXEMPLOS = [
    "Este estudo tem como objetivo analisar a percepção de professores da educação básica acerca do uso de "
    "tecnologias digitais em sala de aula. Trata-se de uma pesquisa qualitativa, de caráter exploratório, "
    "realizada por meio de entrevistas semiestruturadas com docentes de escolas públicas. Os resultados indicam "
    "que, embora reconheçam o potencial pedagógico dessas ferramentas, os participantes enfrentam desafios "
    "relacionados à infraestrutura e à formação continuada. Conclui-se que políticas públicas são fundamentais.",
    "Fui pra escola naquela segunda meio atrasado, chovia, e a professora já tinha começado a falar da prova de "
    "quinta. Eu nem lembrava que tinha prova. O Pedro me cutucou e mostrou o caderno dele todo rabiscado, cheio "
    "de setas e uns desenhos esquisitos que ele jurava que eram o ciclo da água.",
]


def main():
    args = sys.argv[1:]
    if args[:1] == ["--servir"]:
        servir()
    elif args[:1] == ["--testar"]:
        ctx = carregar()
        for t in EXEMPLOS:
            print(f"{pontuar(ctx, t)}\t{t[:70]}...")
        print("Instalação ok. Pontuação menor = mais parecida com IA (alerta abaixo de 0,8855).")
    elif args:
        ctx = carregar()
        with open(args[0], encoding="utf-8") as f:
            for p in f.read().split("\n"):
                if len(p.split()) >= 15:
                    print(f"{pontuar(ctx, p)}\t{p[:70]}...")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
