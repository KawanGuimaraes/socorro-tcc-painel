# Detector de IA (alerta da tela IA e edital)

Roda no computador do Kawan, sem mandar texto para fora. O painel abre o `detector.py` sozinho quando
alguém pede um alerta e fecha depois de 15 minutos parado.

## Instalar (uma vez)

1. Instale o Python 3.10 ou mais novo (python.org; no Windows marque "Add python.exe to PATH").
2. Na pasta do painel: `pip install -r detector-ia/requirements.txt` (uns 2 GB com o PyTorch).
3. Confira: `python detector-ia/detector.py --testar`. Na primeira vez ele baixa uns 6 GB de modelos
   do Hugging Face (Qwen2.5-1.5B e Qwen2.5-1.5B-Instruct).
4. Se o comando do Python não for `python`, ajuste em Conexões → Detector de IA (ex.: `py -3`).

## O que ele faz e o que não faz

Método Binoculars: pontua cada trecho de 120 a 350 palavras. Abaixo de 0,8855 vira alerta, abaixo de
0,9219 vira atenção. Esses limiares vêm de um teste em 18/12/2026 com 377 resumos de artigos brasileiros
de 2015 a 2020 (escritos antes do ChatGPT) e 29 textos de IA: o alerta errou em 1% dos textos humanos e
pegou cerca de metade dos textos de IA; a atenção errou em 5% e pegou cerca de dois terços.

Por isso é só alerta para revisar. Não é prova, não vira porcentagem para o cliente e não serve para
reescrever texto até "passar" no detector. Os editais pedem uso permitido e declaração: isso fica no
registro de uso de IA e na declaração, na mesma tela.

Leva cerca de 3 segundos por trecho no processador (mais rápido com placa de vídeo NVIDIA).
