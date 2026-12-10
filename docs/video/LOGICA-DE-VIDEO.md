# Fluxo de vídeo do CAIYUAN 财源

Leia antes de alterar tutorial, VSL ou material audiovisual do produto. O repositório e os arquivos existentes são a fonte de verdade para nomes, vozes, comandos e recursos. Esta orientação não autoriza mudanças em pastas reservadas; siga as proteções de `AGENTS.md` e o escopo da tarefa.

## Princípios

- Edite a fonte existente quando o conteúdo atual precisar mudar. Não recrie um vídeo do zero sem pedido explícito.
- Revise os quatro idiomas juntos (`pt-BR`, `en`, `zh-CN`, `es`) quando a fonte tiver conteúdo localizado.
- Preserve cenas e narração que ainda estejam corretas. No PR, liste roteiros/cenas afetados e o que precisa ser renderizado novamente.
- Nunca use dados de clientes em capturas ou exemplos públicos. Identifique valores ilustrativos como “exemplo”. Não prometa resultado financeiro.
- Antes de gravar uma tela, confirme que o fluxo existe no produto atual. Não use mock ou roteiro planejado como prova de funcionalidade entregue.
- Consulte `docs/GLOSSARIO.md` para termos chineses; termos ausentes ficam marcados para validação por falante nativo.

## Tutoriais do produto

- O catálogo e os metadados ficam em `apps/web/public/tutorials/catalog.json`; fontes dos roteiros ficam em `scripts/tutorials/scripts/<id>.json`.
- Os JSON têm `id` e `scenes`; cada cena descreve um tipo (`title`, `screen`, `why`, `steps`, `tips`, `code`), navegação/realces e textos de narração por idioma, conforme o tipo. Use os roteiros atuais como esquema válido.
- Capturas de tela: `python3 -I scripts/tutorials/capture.py <roteiro.json> <locale> <prints_dir>`.
- Render de um idioma: `python3 -I -W ignore scripts/tutorials/render.py <roteiro.json> <locale> <prints_dir> <saida_dir>`.
- Render dos quatro idiomas de um tutorial: `scripts/tutorials/build-all.sh <id>`. Sem ID, o script tenta todos os roteiros. Ele pula MP4s já existentes; `FORCE=1` permite regravar e deve ser usado somente quando a tarefa pedir a substituição.
- As saídas do render são `<locale>.mp4`, `<locale>.vtt` e a capa `<locale>.jpg` em `apps/web/public/tutorials/<id>/`. O arquivo WebVTT é legenda separada; não é legenda queimada na imagem.
- O render atual usa Piper para pt-BR (`pt_BR-jeff-medium`) e espanhol (`es_MX-ald-medium`) e Kokoro para inglês (`am_michael`) e chinês (`zm_yunjian`). Diretórios de modelos são configuráveis por `PIPER_DIR` e `TTS_DIR`; os padrões apontam para diretórios externos. Nunca copie modelos ou segredos para o repositório.
- `build-all.sh` depende do ambiente demo, Playwright/Chrome, FFmpeg e arquivos locais das vozes. Não afirme que um render foi feito até verificar o artefato de saída.
- Na auditoria de 10/12/2026, o catálogo tinha 64 IDs e havia 256 MP4s e 256 VTTs (64 por idioma). Isso comprova cobertura dos itens catalogados naquele checkout, não que cada funcionalidade do produto tenha tutorial. Reconte antes de usar esses números como estado atual.

## VSL da página de vendas

- A VSL é construída como capítulos HTML interativos com áudio MP3, não como um único MP4. Fontes: `vsl-src/caps/`, `vsl-src/strings/`, `vsl-src/timing/`, `vsl-src/base.html` e `vsl-src/build.py`.
- Comando de build: `python3 vsl-src/build.py [--audio DIR_COM_capN/<lang>/vo.wav] [cap1 cap2 cap3 cap4]`. Sem capítulos, o script constrói cap1–cap4 nos idiomas `pt`, `en`, `zh` e `es`. `--audio` copia os timings e gera MP3 a partir dos WAVs fornecidos; os WAVs masterizados não estão versionados no repositório.
- Saídas: `site/vsl/<idioma>/capN.html`, e, quando fornecido áudio, `capN.mp3`; os assets comuns são copiados para `site/vsl/assets/`.
- Tempos somados dos quatro arquivos de timing no checkout auditado em 10/12/2026: pt 5:07, en 6:22, zh 5:30, es 6:33. A duração é derivada dos JSONs de timing e pode mudar; não descreva a VSL como 4–5 minutos sem recalcular.
- A ferramenta `scripts/tutorials/render.py` chama os vídeos de tutorial de “mesma voz da VSL”, mas o repositório não registra a voz usada nas fontes masterizadas da VSL. “faber” e a versão “v2.4” não foram encontrados nas fontes atuais; não os trate como fatos sem evidência atual.
- Verifique limites de hospedagem vigentes para cada arquivo antes de publicar. O limite de 25 MiB documentado pelo [Cloudflare Pages](https://developers.cloudflare.com/pages/platform/limits/) se aplica ao tamanho de cada asset, não a um suposto MP4 por capítulo; confira a documentação do provedor na data da publicação.

## Fluxo quando uma tela ou função muda

1. Confirme a mudança no código e identifique a tela/rota e as quatro traduções relevantes.
2. Busque os roteiros existentes que mencionam o fluxo e altere somente os trechos afetados.
3. Compare os quatro idiomas e valide termos chineses no glossário.
4. Registre no PR os IDs/trechos alterados e os arquivos que precisam de novo render. Preserve saídas já existentes até confirmar uma substituição correta.
5. Renderize somente quando estiver no escopo e as dependências/vozes estiverem disponíveis. Depois confira idioma, legenda, duração, codecs, dimensões e reprodução de amostras representativas.
6. Para a VSL, preserve o formato HTML/MP3 existente, confira oferta vigente e timings localizados e não altere partes reservadas sem liberação expressa.

## Não presumir

- Que cada função do produto tem vídeo ou que todos os vídeos exibem a versão mais recente da interface.
- Que o player transforma a VSL em MP4: o build atual gera páginas HTML e MP3.
- Que capturas, modelos de voz, arquivos externos ou sincronização publicados estão disponíveis só porque o código prevê seu uso.
- Que uma versão da VSL, voz específica ou promessa comercial está atual sem confirmar a fonte atual.
