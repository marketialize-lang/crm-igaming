/**
 * Guias em texto dos tutoriais (por que usar, como usar, passo a passo, dicas) nos 3 idiomas.
 * Os ids sao os do catalogo (apps/web/public/tutorials/catalog.json). Termos em chines seguem docs/GLOSSARIO.md.
 */
export type GuideLocale = "pt-BR" | "en" | "zh-CN";
export interface Guide {
  why: string;
  how: string;
  steps: string[];
  tips: string[];
}

export const GUIDES: Record<string, Record<GuideLocale, Guide>> = {
  "getting-started": {
    "pt-BR": {
      why: "O CRM junta tudo o que a sua casa sabe sobre cada jogador (cadastro, depósitos, tempo sem depositar) e age sozinho para trazer o dinheiro de volta. Como você instalou no seu próprio servidor, o painel foi feito para se explicar sozinho.",
      how: "Siga o assistente de primeira configuração (faixa no topo do painel) e depois use os tutoriais na ordem da lista.",
      steps: [
        "Conclua o assistente de primeira configuração: idioma, empresa, primeira casa, licença e chave de API.",
        "Peça ao programador da plataforma da casa para enviar eventos (veja o tutorial \"Conectar a casa\"). Sem eventos, o painel fica vazio.",
        "Quando o primeiro evento chegar, abra o Kanban e veja os jogadores nas colunas de temperatura.",
        "Ative uma régua automática simples (ex.: lembrete de quem cadastrou e não depositou) em Réguas.",
        "Todo dia, comece pela Fila do dia e termine no Relatório diário.",
      ],
      tips: [
        "Use o botão \"?\" no topo de cada página para abrir o tutorial daquela tela.",
        "Teste primeiro com a casa de demonstração ou com poucos jogadores antes de disparar mensagens para todos.",
        "Troque o idioma a qualquer momento no seletor do topo: pt-BR, English ou 中文.",
      ],
    },
    en: {
      why: "The CRM gathers everything your brand knows about each player (registration, deposits, time since last deposit) and acts on its own to bring money back. Because you installed it on your own server, the panel is built to explain itself.",
      how: "Follow the first-setup assistant (the banner at the top of the panel), then use the tutorials in list order.",
      steps: [
        "Finish the first-setup assistant: language, company, first brand, license and API key.",
        "Ask your platform developer to send events (see the \"Connect your brand\" tutorial). Without events the panel stays empty.",
        "When the first event arrives, open the board and watch players appear in the temperature columns.",
        "Turn on one simple automation flow (e.g. a reminder for players who registered but did not deposit) under Flows.",
        "Every day, start with the Daily queue and finish with the Daily report.",
      ],
      tips: [
        "Use the \"?\" button at the top of each page to open that screen's tutorial.",
        "Try with the demo brand or a few players before sending messages to everyone.",
        "Change the language any time from the selector at the top: pt-BR, English or 中文.",
      ],
    },
    "zh-CN": {
      why: "CRM 汇总站点掌握的每位会员的全部信息(注册、充值、未充值天数),并自动行动把资金拉回来。系统部署在您自己的服务器上,面板被设计为可以自我说明。",
      how: "先完成首次配置向导(面板顶部的横幅),再按列表顺序观看教程。",
      steps: [
        "完成首次配置向导:语言、公司、第一个站点、授权和 API密钥。",
        "请平台开发人员发送事件(见教程「接入站点」)。没有事件,面板是空的。",
        "第一个事件到达后,打开看板,查看会员出现在各个热度列中。",
        "在「自动化流程」中开启一个简单的流程(例如提醒已注册但未充值的会员)。",
        "每天先看「今日待办」,最后查看「日报」。",
      ],
      tips: [
        "每个页面顶部的「?」按钮会打开该页面对应的教程。",
        "先用演示站点或少量会员测试,再向所有人群发消息。",
        "可随时在顶部切换语言:pt-BR、English 或 中文。",
      ],
    },
  },

  "connect-brand": {
    "pt-BR": {
      why: "Sem a conexão, o CRM não recebe cadastros nem depósitos. A plataforma da casa envia eventos assinados para o seu servidor, e é isso que alimenta tudo o mais.",
      how: "Integrações (ou o assistente de primeira configuração) > Chaves de API > Nova chave.",
      steps: [
        "Escolha a casa no seletor do topo e abra Integrações.",
        "Clique em Nova chave, dê um nome (ex.: Plataforma) e, se quiser, limite os IPs permitidos.",
        "Copie a chave pública, o segredo e a URL do webhook. O segredo aparece só uma vez: guarde em local seguro.",
        "Entregue essas três informações e o contrato de eventos (docs/CONTRATO-DE-EVENTOS-V1.md) ao programador da plataforma.",
        "Volte ao painel e espere o primeiro evento chegar; o indicador ao vivo confirma a conexão.",
      ],
      tips: [
        "Gere uma chave por sistema. Se uma vazar, revogue só ela.",
        "Eventos repetidos não duplicam: o mesmo event_id é aceito uma única vez.",
        "Se os eventos chegarem recusados, confira o relógio do servidor da plataforma e a assinatura (HMAC).",
      ],
    },
    en: {
      why: "Without the connection the CRM receives no registrations or deposits. Your brand's platform sends signed events to your server, and everything else is built on them.",
      how: "Integrations (or the first-setup assistant) > API keys > New key.",
      steps: [
        "Pick the brand in the selector at the top and open Integrations.",
        "Click New key, give it a name (e.g. Platform) and, optionally, restrict the allowed IPs.",
        "Copy the public key, the secret and the webhook URL. The secret is shown only once: store it safely.",
        "Hand these three items and the event contract (docs/en/EVENT-CONTRACT-V1.md) to your platform developer.",
        "Go back to the panel and wait for the first event; the live indicator confirms the connection.",
      ],
      tips: [
        "Create one key per system. If one leaks, revoke only that one.",
        "Repeated events do not duplicate: the same event_id is accepted only once.",
        "If events arrive rejected, check the platform server clock and the signature (HMAC).",
      ],
    },
    "zh-CN": {
      why: "没有接入,CRM 就收不到注册和充值。站点平台把签名事件发送到您的服务器,其他一切功能都基于这些事件。",
      how: "「接口对接」(或首次配置向导)> API密钥 > 新建密钥。",
      steps: [
        "在顶部选择站点,打开「接口对接」。",
        "点击「新建密钥」,填写名称(例如:平台),也可限制允许的 IP。",
        "复制公钥、密钥(secret)和回调地址。密钥只显示一次,请妥善保存。",
        "把这三项信息和事件契约(docs/zh/EVENT-CONTRACT-V1.md)交给平台开发人员。",
        "回到面板等待第一个事件到达;实时指示灯会确认接入成功。",
      ],
      tips: [
        "每个系统使用一个密钥。泄露时只需撤销该密钥。",
        "重复事件不会重复入库:同一个 event_id 只接收一次。",
        "如果事件被拒绝,请检查平台服务器时间和签名(HMAC)。",
      ],
    },
  },

  "temperature-board": {
    "pt-BR": {
      why: "O Kanban mostra, de relance, quem está pegando fogo e quem está esfriando. Os cards mudam de coluna sozinhos conforme o jogador deposita ou fica sem depositar, então você sempre sabe em quem agir.",
      how: "Menu Kanban. Ajuste as regras em Configurações > Casa > Regras de temperatura.",
      steps: [
        "Abra o Kanban e escolha a casa. As colunas vão de Novo (cadastrou e não depositou) a Congelado.",
        "Clique em um card para abrir a ficha do jogador.",
        "Use os filtros e a busca para achar um jogador, ou exporte a lista.",
        "Para agir em uma coluna inteira, crie uma campanha para ela (tutorial \"Campanhas e grupo de controle\").",
        "Ajuste os dias de cada temperatura em Configurações se o seu ciclo de jogo for diferente.",
      ],
      tips: [
        "Os dias precisam crescer: Quente < Morno < Frio.",
        "Quem acabou de cair de Quente para Morno é o melhor momento para uma oferta.",
        "O emoji de temperatura é o mesmo nos três idiomas, para leitura rápida pela equipe.",
      ],
    },
    en: {
      why: "The board shows at a glance who is on fire and who is cooling down. Cards move between columns by themselves as players deposit or stay away, so you always know whom to act on.",
      how: "Board menu. Adjust the rules in Settings > Brand > Temperature rules.",
      steps: [
        "Open the board and choose the brand. Columns run from New (registered, no deposit) to Frozen.",
        "Click a card to open the player card.",
        "Use filters and search to find a player, or export the list.",
        "To act on a whole column, create a campaign for it (see \"Campaigns and control group\").",
        "Tune the days of each temperature in Settings if your play cycle is different.",
      ],
      tips: [
        "Days must grow: Hot < Warm < Cold.",
        "A player who just dropped from Hot to Warm is the best moment for an offer.",
        "The temperature emoji is the same in all three languages for quick reading by your team.",
      ],
    },
    "zh-CN": {
      why: "看板让您一眼看出谁「火爆」、谁在变冷。会员充值或久未充值时,卡片会自动移动到对应的列,您始终知道该联系谁。",
      how: "菜单「热度看板」。规则在 设置 > 站点 > 热度规则 中调整。",
      steps: [
        "打开看板并选择站点。列从「新会员」(注册未充值)到「沉睡」。",
        "点击卡片打开会员档案。",
        "使用筛选和搜索查找会员,或导出名单。",
        "要对整列采取行动,为该列创建营销活动(见教程「营销活动与对照组」)。",
        "如果会员的游戏周期不同,请在设置中调整各热度对应的天数。",
      ],
      tips: [
        "天数必须递增:热 < 温 < 冷。",
        "刚从「热」降到「温」的会员,是发放优惠的最佳时机。",
        "三种语言使用相同的热度图标,方便团队快速识别。",
      ],
    },
  },

  "player-card": {
    "pt-BR": {
      why: "A ficha mostra toda a trajetória do jogador em um só lugar: quando cadastrou, se depositou, quanto tempo levou, quantas vezes depositou e há quanto tempo está parado. É o que o atendente precisa antes de falar com ele.",
      how: "Clique em qualquer jogador (Kanban, Fila do dia, Conversas ou a busca Ctrl K).",
      steps: [
        "Abra a ficha e leia o resumo: temperatura, depósitos, ticket médio e dias sem depositar.",
        "Veja a linha do tempo para entender o que aconteceu e quais mensagens já foram enviadas.",
        "Use o chat da ficha para responder pelo WhatsApp, quando houver conta conectada.",
        "Se a sua permissão permitir, ofereça um bônus ao jogador.",
        "Para ver o celular completo, use a opção de revelar (fica registrada na auditoria).",
      ],
      tips: [
        "Telefone e e-mail aparecem mascarados por padrão, para proteger o jogador.",
        "Antes de oferecer bônus, olhe se o jogador tem sinal de multicontas ou de bônus abusado.",
        "Jogador em autoexclusão não recebe mensagens automáticas.",
      ],
    },
    en: {
      why: "The card shows the player's whole journey in one place: when they registered, whether they deposited, how long it took, how many times and how long they have been idle. It is what an agent needs before reaching out.",
      how: "Click any player (Board, Daily queue, Inbox or the Ctrl K search).",
      steps: [
        "Open the card and read the summary: temperature, deposits, average deposit and days since last deposit.",
        "Check the timeline to see what happened and which messages were already sent.",
        "Use the card chat to reply on WhatsApp when an account is connected.",
        "If your permission allows, offer the player a bonus.",
        "To see the full phone number, use the reveal option (it is recorded in the audit log).",
      ],
      tips: [
        "Phone and email are masked by default to protect the player.",
        "Before offering a bonus, check for signs of multi-accounting or bonus abuse.",
        "Self-excluded players do not receive automatic messages.",
      ],
    },
    "zh-CN": {
      why: "档案把会员的完整轨迹集中在一处:何时注册、是否充值、用了多久、充值几次、已经多久没充值。客服联系会员之前最需要这些信息。",
      how: "点击任意会员(看板、今日待办、会话或 Ctrl K 搜索)。",
      steps: [
        "打开档案,查看概览:热度、充值次数、平均充值金额、未充值天数。",
        "查看时间线,了解发生过什么以及已发送的消息。",
        "已连接账号时,可在档案内的聊天窗口通过 WhatsApp 回复。",
        "在权限允许时,可向会员发放彩金。",
        "需要查看完整手机号时,使用「显示」功能(会记录在审计日志中)。",
      ],
      tips: [
        "手机号和邮箱默认脱敏,以保护会员隐私。",
        "发放彩金前,先确认该会员是否有一人多号或羊毛党迹象。",
        "已自我排除的会员不会收到自动消息。",
      ],
    },
  },

  "dashboard-risk": {
    "pt-BR": {
      why: "O dashboard responde, logo ao abrir, \"como está o dia?\". A receita em risco soma o dinheiro de jogadores que costumavam depositar e estão esfriando: é o seu alvo mais lucrativo.",
      how: "Menu Painel (primeira página). Use o seletor de casa para ver uma casa ou todas.",
      steps: [
        "Escolha a casa (ou \"todas as casas\") no seletor do topo.",
        "Leia os cartões do dia: cadastros, primeiros depósitos, depósitos e valor.",
        "Veja o bloco de receita em risco e quantos jogadores o compõem.",
        "Aja sobre esses jogadores com uma campanha ou pela Fila do dia.",
        "Acompanhe o feed ao vivo para ver cadastros e depósitos chegando.",
      ],
      tips: [
        "Se o feed ao vivo está parado, a conexão com a plataforma pode ter caído: veja Integrações.",
        "Compare sempre com o dia anterior, não com um número isolado.",
        "Em chinês, as variações usam vermelho para alta e verde para queda; dá para trocar nas configurações.",
      ],
    },
    en: {
      why: "The dashboard answers \"how is today going?\" the moment you open it. Revenue at risk adds up the money from players who used to deposit and are now cooling down: your most profitable target.",
      how: "Dashboard menu (first page). Use the brand selector to see one brand or all of them.",
      steps: [
        "Pick the brand (or \"all brands\") in the selector at the top.",
        "Read today's cards: registrations, first deposits, deposits and amount.",
        "Check the revenue at risk block and how many players make it up.",
        "Act on those players with a campaign or through the Daily queue.",
        "Watch the live feed to see registrations and deposits arriving.",
      ],
      tips: [
        "If the live feed is still, the platform connection may be down: check Integrations.",
        "Always compare with the previous day, not with a lone number.",
        "In Chinese, changes use red for up and green for down; you can switch this in settings.",
      ],
    },
    "zh-CN": {
      why: "打开仪表盘就能回答「今天怎么样?」。风险收入汇总了原本经常充值、现在正在变冷的会员的资金,是最有价值的跟进目标。",
      how: "菜单「仪表盘」(首页)。用站点选择器查看单个站点或全部站点。",
      steps: [
        "在顶部选择站点(或「全部站点」)。",
        "查看今日卡片:注册、首充、充值笔数和金额。",
        "查看风险收入模块及构成它的会员数量。",
        "通过营销活动或「今日待办」对这些会员采取行动。",
        "关注实时动态,查看注册和充值陆续到达。",
      ],
      tips: [
        "如果实时动态停止更新,可能是与平台的连接中断,请检查「接口对接」。",
        "始终与前一天对比,而不是只看单个数字。",
        "中文界面下涨跌颜色为红涨绿跌,可在设置中切换。",
      ],
    },
  },

  journeys: {
    "pt-BR": {
      why: "Uma régua é uma sequência automática: gatilho, espera, condição e ação. Ela cuida do jogador no momento certo, todos os dias, sem ninguém precisar lembrar.",
      how: "Menu Réguas > Nova régua (ou comece de um modelo pronto).",
      steps: [
        "Escolha o gatilho: por exemplo, cadastro sem depósito ou queda de temperatura.",
        "Adicione os passos: esperar, conferir uma condição (já depositou?) e enviar uma mensagem ou bônus.",
        "Escolha o canal de cada passo: WhatsApp ou os canais grátis (e-mail, notificação, pop-up).",
        "Defina o texto nos três idiomas, usando as variáveis (nome, bônus).",
        "Ative a régua. Acompanhe quantos jogadores entraram, receberam e depositaram.",
      ],
      tips: [
        "Há um silêncio noturno obrigatório: nada é enviado de madrugada.",
        "Existe um limite diário de mensagens por pessoa, somando todas as casas.",
        "Comece com uma régua só, meça por uma semana e então crie as outras.",
      ],
    },
    en: {
      why: "A flow is an automatic sequence: trigger, wait, condition and action. It looks after the player at the right moment, every day, with nobody needing to remember.",
      how: "Flows menu > New flow (or start from a ready-made template).",
      steps: [
        "Choose the trigger: for example, registered without deposit or a temperature drop.",
        "Add the steps: wait, check a condition (did they deposit?) and send a message or bonus.",
        "Choose the channel of each step: WhatsApp or the free channels (email, push, pop-up).",
        "Write the text in the three languages, using variables (name, bonus).",
        "Activate the flow. Track how many players entered, received and deposited.",
      ],
      tips: [
        "There is a mandatory night-time quiet period: nothing is sent overnight.",
        "There is a daily message limit per person, across all brands.",
        "Start with one flow, measure for a week, then create the others.",
      ],
    },
    "zh-CN": {
      why: "自动化流程是一连串自动执行的步骤:触发条件、等待、判断条件和动作。它在合适的时机自动跟进会员,无需任何人记得去做。",
      how: "菜单「自动化流程」> 新建流程(或从现成模板开始)。",
      steps: [
        "选择触发条件:例如注册未充值,或热度下降。",
        "添加步骤:等待、判断条件(是否已充值?)、发送消息或彩金。",
        "为每个步骤选择渠道:WhatsApp 或免费渠道(邮件、通知、弹窗)。",
        "用三种语言填写文案,可使用变量(姓名、彩金)。",
        "启用流程,并跟踪进入、收到消息和充值的会员数量。",
      ],
      tips: [
        "系统强制夜间静默时段:凌晨不会发送任何消息。",
        "每人每天有消息上限,跨所有站点合计。",
        "先只做一个流程,观察一周后再创建其他流程。",
      ],
    },
  },

  "campaigns-control": {
    "pt-BR": {
      why: "Uma campanha dispara uma oferta para uma coluna do Kanban. O grupo de controle separa uma parte dos jogadores que NÃO recebe nada, para você medir o dinheiro que a campanha realmente trouxe, e não o que já ia entrar de qualquer jeito.",
      how: "Menu Campanhas > Nova campanha.",
      steps: [
        "Escolha a coluna de destino (ex.: Frio) e o canal.",
        "Escreva a mensagem e, se houver, o bônus. Revise a prévia.",
        "Mantenha o grupo de controle ligado e defina a porcentagem (ex.: 10%).",
        "Envie agora ou agende para um horário de bom resultado.",
        "Depois de alguns dias, abra os resultados e compare os depósitos de quem recebeu com os do grupo de controle.",
      ],
      tips: [
        "Sem grupo de controle você mede vendas, mas não o efeito real da campanha.",
        "Dê pelo menos 3 a 7 dias antes de concluir se a campanha funcionou.",
        "Prefira os canais grátis quando a oferta não exigir WhatsApp.",
      ],
    },
    en: {
      why: "A campaign sends an offer to a board column. The control group keeps a share of the players who receive NOTHING, so you can measure the money the campaign truly brought in, not what would have come anyway.",
      how: "Campaigns menu > New campaign.",
      steps: [
        "Choose the target column (e.g. Cold) and the channel.",
        "Write the message and, if any, the bonus. Check the preview.",
        "Keep the control group on and set the percentage (e.g. 10%).",
        "Send now or schedule for a time that works well.",
        "After a few days, open the results and compare deposits of those who received it against the control group.",
      ],
      tips: [
        "Without a control group you measure sales, but not the campaign's real effect.",
        "Give it at least 3 to 7 days before deciding whether the campaign worked.",
        "Prefer free channels when the offer does not require WhatsApp.",
      ],
    },
    "zh-CN": {
      why: "营销活动向看板的某一列发送优惠。对照组会保留一部分「什么都不发」的会员,这样您才能衡量活动真正带来的收入,而不是本来就会发生的充值。",
      how: "菜单「营销活动」> 新建活动。",
      steps: [
        "选择目标列(例如「冷」)和发送渠道。",
        "编写消息,如有彩金一并设置,并检查预览。",
        "保持对照组开启并设置比例(例如 10%)。",
        "立即发送,或安排在效果较好的时间。",
        "几天后打开结果,比较收到消息的会员与对照组的充值情况。",
      ],
      tips: [
        "没有对照组只能看到销量,无法知道活动的真实效果。",
        "至少观察 3 到 7 天,再判断活动是否有效。",
        "若优惠无需 WhatsApp,优先使用免费渠道。",
      ],
    },
  },

  "bm-broadcast": {
    "pt-BR": {
      why: "Para disparar em volume pelo WhatsApp oficial, você usa o Business Manager (BM) da sua própria conta, com números e modelos aprovados pela Meta. O CRM só orquestra: a conta e o gasto são seus.",
      how: "Menu WhatsApp > Contas, Modelos e BMs.",
      steps: [
        "No Meta Business, crie ou use um BM com uma WhatsApp Business Account verificada.",
        "Em WhatsApp > BMs, conecte o BM com o token de acesso do sistema e confira os números.",
        "Cadastre os modelos de mensagem e aguarde a aprovação da Meta.",
        "Use o modelo aprovado em uma campanha ou régua.",
        "Acompanhe a qualidade do número e os custos na mesma tela.",
      ],
      tips: [
        "Esta etapa é opcional: sem WhatsApp, use os canais grátis.",
        "Números com qualidade baixa perdem limite de envio; envie só para quem aceitou receber.",
        "Cadastre o token de verificação e o segredo do app da Meta no arquivo .env do servidor.",
      ],
    },
    en: {
      why: "To broadcast in volume on official WhatsApp you use the Business Manager (BM) of your own account, with numbers and templates approved by Meta. The CRM only orchestrates: the account and the spend are yours.",
      how: "WhatsApp menu > Accounts, Templates and BMs.",
      steps: [
        "In Meta Business, create or use a BM with a verified WhatsApp Business Account.",
        "In WhatsApp > BMs, connect the BM with the system access token and check the numbers.",
        "Register your message templates and wait for Meta's approval.",
        "Use the approved template in a campaign or flow.",
        "Track number quality and costs on the same screen.",
      ],
      tips: [
        "This step is optional: without WhatsApp, use the free channels.",
        "Low-quality numbers lose sending limits; message only people who agreed to receive.",
        "Set the verify token and Meta app secret in the server's .env file.",
      ],
    },
    "zh-CN": {
      why: "要通过官方 WhatsApp 大规模群发,需要使用您自己账号的 Business Manager(BM),搭配 Meta 审核通过的号码和模板。CRM 只负责编排,账号和费用都归您所有。",
      how: "菜单「WhatsApp」> 账号、模板与 BM。",
      steps: [
        "在 Meta Business 中创建或使用已有 BM,并拥有已验证的 WhatsApp Business 账号。",
        "在 WhatsApp > BM 中,用系统访问令牌连接 BM 并核对号码。",
        "登记消息模板,等待 Meta 审核通过。",
        "在营销活动或自动化流程中使用已通过的模板。",
        "在同一页面跟踪号码质量与费用。",
      ],
      tips: [
        "此步骤为可选:不用 WhatsApp 时可使用免费渠道。",
        "质量低的号码会被降低发送额度,只向同意接收的会员发送。",
        "请在服务器的 .env 文件中填写验证令牌和 Meta 应用密钥。",
      ],
    },
  },

  "economy-windows": {
    "pt-BR": {
      why: "Mensagem paga custa dinheiro; mensagem dentro de uma janela gratuita da Meta não custa. Priorizar as janelas grátis reduz o gasto sem reduzir as conversas.",
      how: "Menu WhatsApp > Economia.",
      steps: [
        "Abra WhatsApp > Economia e escolha a casa.",
        "Ligue \"Priorizar janelas grátis\": quem tem janela aberta (atendimento de 24 horas ou anúncio de 72 horas) recebe primeiro.",
        "Se quiser zerar o gasto, ligue \"Enviar somente em janelas grátis\": o resto fica aguardando a janela abrir e sai sozinho.",
        "Acompanhe a economia acumulada e o saldo de mensagens pagas.",
        "Nas réguas de cadastro e primeiro depósito, deixe a mensagem esperar a janela grátis do jogador quando existir.",
      ],
      tips: [
        "Anúncios \"clique para WhatsApp\" abrem uma janela grátis de 72 horas.",
        "Quando o jogador responde, abre-se uma janela de 24 horas: aproveite para conversar.",
        "Confira o saldo antes de campanhas grandes; a mensagem paga é devolvida se não sair.",
      ],
    },
    en: {
      why: "A paid message costs money; a message inside a free Meta window does not. Prioritizing free windows cuts spend without cutting conversations.",
      how: "WhatsApp menu > Savings.",
      steps: [
        "Open WhatsApp > Savings and choose the brand.",
        "Turn on \"Prioritize free windows\": players with an open window (24-hour service or 72-hour ad window) receive first.",
        "To spend nothing, turn on \"Send only inside free windows\": the rest waits for the window to open and goes out by itself.",
        "Track the accumulated savings and the paid-message balance.",
        "In the registration and first-deposit flows, let the message wait for the player's free window when there is one.",
      ],
      tips: [
        "\"Click to WhatsApp\" ads open a free 72-hour window.",
        "When the player replies, a 24-hour window opens: use it to talk.",
        "Check the balance before big campaigns; a paid message is refunded if it is not sent.",
      ],
    },
    "zh-CN": {
      why: "付费消息要花钱,而 Meta 免费窗口内的消息不收费。优先使用免费窗口,可以在不减少沟通的前提下降低成本。",
      how: "菜单「WhatsApp」>「节省成本」。",
      steps: [
        "打开 WhatsApp > 节省成本,选择站点。",
        "开启「优先免费窗口」:拥有有效窗口的会员(24小时客服窗口或72小时广告窗口)优先收到消息。",
        "若要零花费,开启「只在免费窗口内发送」:其余消息会等待窗口开启后自动发出。",
        "查看累计节省金额和付费消息余额。",
        "在注册和首充流程中,让消息等待会员的免费窗口(如果有)。",
      ],
      tips: [
        "「点击跳转 WhatsApp」广告会开启 72 小时免费窗口。",
        "会员回复后会开启 24 小时窗口,趁机沟通。",
        "大型活动前先检查余额;付费消息若未发出会退回。",
      ],
    },
  },

  "free-channels": {
    "pt-BR": {
      why: "E-mail, notificação no navegador e pop-up no site não têm custo por mensagem. Servem para o que não precisa de WhatsApp e como alternativa quando uma janela paga não vale a pena.",
      how: "Menu Canais. Escolha a casa e configure cada canal.",
      steps: [
        "E-mail: use o SMTP da instalação ou informe o SMTP próprio da casa, preencha remetente e salve. Envie um teste.",
        "Notificação: ligue o canal; o sistema gera as chaves VAPID da instalação. O jogador precisa aceitar a notificação no site.",
        "Pop-up: ligue o canal e defina por quantas horas a mensagem fica disponível.",
        "SDK do site (pop-up e notificação): siga as instruções do SDK em Canais (e apps/site-sdk/README.md) e peça ao programador para colocá-lo nas páginas da casa.",
        "Nas réguas e campanhas, escolha a ordem dos canais; marque \"somente grátis\" para nunca gastar com WhatsApp.",
      ],
      tips: [
        "O pop-up só aparece quando o jogador volta ao site; a notificação exige que ele tenha aceitado antes.",
        "Escreva o assunto e o texto do e-mail nos três idiomas.",
        "Use um domínio de e-mail com SPF e DKIM configurados para não cair no spam.",
      ],
    },
    en: {
      why: "Email, browser notifications and the on-site pop-up have no per-message cost. Use them for what does not need WhatsApp and as an alternative when a paid window is not worth it.",
      how: "Channels menu. Pick the brand and set up each channel.",
      steps: [
        "Email: use the installation's SMTP or the brand's own SMTP, fill in the sender and save. Send a test.",
        "Push: turn the channel on; the system generates the installation's VAPID keys. The player must accept notifications on the site.",
        "Pop-up: turn the channel on and set for how many hours the message stays available.",
        "Site SDK (pop-up and push): follow the SDK instructions in Channels (and apps/site-sdk/README.md) and ask your developer to add it to the brand's pages.",
        "In flows and campaigns, choose the channel order; tick \"free only\" to never spend on WhatsApp.",
      ],
      tips: [
        "The pop-up only appears when the player returns to the site; push requires prior acceptance.",
        "Write the email subject and body in the three languages.",
        "Use an email domain with SPF and DKIM set up to stay out of spam.",
      ],
    },
    "zh-CN": {
      why: "邮件、浏览器通知和站内弹窗没有单条消息费用。适合不需要 WhatsApp 的场景,也可在付费窗口不划算时作为替代。",
      how: "菜单「渠道」。选择站点并配置各渠道。",
      steps: [
        "邮件:使用系统 SMTP 或站点自己的 SMTP,填写发件人并保存,然后发送测试邮件。",
        "通知:开启渠道,系统会生成本安装的 VAPID 密钥。会员需要在站点上允许通知。",
        "弹窗:开启渠道,并设置消息保留的小时数。",
        "站点 SDK(弹窗与通知):按「渠道」页面(及 apps/site-sdk/README.md)中的说明操作,请开发人员加到站点页面中。",
        "在自动化流程和营销活动中选择渠道顺序;勾选「仅免费」可确保不使用 WhatsApp 产生费用。",
      ],
      tips: [
        "弹窗只在会员再次访问站点时出现;通知需要会员事先允许。",
        "邮件主题和正文请用三种语言填写。",
        "邮件域名请配置 SPF 和 DKIM,以免进入垃圾邮件。",
      ],
    },
  },

  influencers: {
    "pt-BR": {
      why: "Influenciadores e afiliados trazem jogadores. Com links rastreados, o sistema sabe quem trouxe quem deposita de verdade e calcula a comissão certa, sem planilha.",
      how: "Menus Influenciadores e Extratos.",
      steps: [
        "Cadastre o influenciador e escolha o acordo: CPA (por depositante), RevShare (participação na receita) ou os dois.",
        "Gere um link rastreado e envie ao influenciador. Só domínios permitidos da casa são aceitos.",
        "Acompanhe o ranking: cadastros, primeiros depósitos e receita de cada um.",
        "No fim do período, abra Extratos: pendente, aprovado e pago.",
        "Aprove e marque como pago. Período fechado não muda; um fato atrasado vira ajuste no período seguinte.",
      ],
      tips: [
        "O prejuízo acumulado do mês anterior abate o RevShare conforme o acordo.",
        "Use um subid por canal (YouTube, Instagram) para saber de onde vem o melhor jogador.",
        "Confira o extrato antes de pagar; exporte para guardar a prova.",
      ],
    },
    en: {
      why: "Influencers and affiliates bring players. With tracked links the system knows who brought players who really deposit and calculates the right commission, with no spreadsheet.",
      how: "Influencers and Statements menus.",
      steps: [
        "Register the influencer and choose the deal: CPA (per depositor), RevShare (revenue share) or both.",
        "Create a tracked link and send it to the influencer. Only the brand's allowed domains are accepted.",
        "Follow the ranking: registrations, first deposits and revenue per person.",
        "At the end of the period, open Statements: pending, approved and paid.",
        "Approve and mark as paid. A closed period does not change; a late fact becomes an adjustment in the next period.",
      ],
      tips: [
        "Last month's negative carryover reduces the RevShare according to the deal.",
        "Use one subid per channel (YouTube, Instagram) to learn where the best players come from.",
        "Check the statement before paying; export it to keep proof.",
      ],
    },
    "zh-CN": {
      why: "主播和代理会带来会员。通过追踪链接,系统知道谁带来了真正充值的会员,并准确计算佣金,不再需要表格。",
      how: "菜单「主播」与「佣金账单」。",
      steps: [
        "登记主播并选择协议:CPA(按首充计佣)、负盈利分成,或两者结合。",
        "生成追踪链接并发给主播。只接受站点允许的域名。",
        "查看排行榜:每人的注册、首充和收入。",
        "周期结束时打开「佣金账单」:待审核、已批准、已支付。",
        "批准并标记为已支付。已关闭的周期不会改变;迟到的数据会作为下一周期的调整项。",
      ],
      tips: [
        "上月的亏损结转会按协议抵扣负盈利分成。",
        "每个渠道(YouTube、Instagram)使用一个 subid,就能知道优质会员来自哪里。",
        "付款前核对佣金账单,并导出留档。",
      ],
    },
  },

  "meta-pixel": {
    "pt-BR": {
      why: "O Pixel da Meta envia cadastros e depósitos do servidor para a Conversions API, para que os anúncios otimizem por quem deposita de verdade, mesmo com bloqueadores de rastreamento.",
      how: "Configurações > Pixel da Meta.",
      steps: [
        "No Gerenciador de Eventos da Meta, copie o ID do conjunto de dados (pixel) e gere o token de acesso da Conversions API.",
        "Em Configurações > Pixel da Meta, cole os dois e salve.",
        "Escolha quais eventos enviar (cadastro, primeiro depósito, depósito).",
        "Ligue o Modo teste, informe o test_event_code da Meta e use \"Testar cadastro\" e \"Testar depósito\"; confira que os eventos aparecem lá.",
        "Desligue o modo de teste e acompanhe a qualidade da correspondência.",
      ],
      tips: [
        "O sistema envia dados do jogador com hash, nunca em texto aberto.",
        "Menores, autoexcluídos e eventos históricos nunca são enviados.",
        "Se o token expirar, o painel mostra o erro: gere outro na Meta.",
      ],
    },
    en: {
      why: "The Meta Pixel sends registrations and deposits from the server to the Conversions API, so ads optimize for players who really deposit, even with tracking blockers.",
      how: "Settings > Meta Pixel.",
      steps: [
        "In Meta Events Manager, copy the dataset (pixel) ID and generate the Conversions API access token.",
        "In Settings > Meta Pixel, paste both and save.",
        "Choose which events to send (registration, first deposit, deposit).",
        "Turn on Test mode, enter Meta's test_event_code and use \"Test sign-up\" and \"Test deposit\"; confirm the events show up there.",
        "Turn test mode off and watch the match quality.",
      ],
      tips: [
        "The system sends player data hashed, never in clear text.",
        "Minors, self-excluded players and historical events are never sent.",
        "If the token expires, the panel shows the error: generate a new one on Meta.",
      ],
    },
    "zh-CN": {
      why: "Meta 像素把注册和充值从服务器发送到转化 API,让广告针对真正充值的会员优化,即使遇到屏蔽追踪的工具也不受影响。",
      how: "设置 > Meta像素。",
      steps: [
        "在 Meta 事件管理工具中,复制数据集(像素)ID,并生成转化 API 访问令牌。",
        "在 设置 > Meta像素 中粘贴两项并保存。",
        "选择要发送的事件(注册、首充、充值)。",
        "开启测试模式,填写 Meta 的 test_event_code,使用「测试注册」和「测试充值」,并确认事件已显示在 Meta 中。",
        "关闭测试模式,并关注匹配质量。",
      ],
      tips: [
        "系统发送的会员数据经过哈希处理,不会以明文发送。",
        "未成年人、已自我排除的会员以及历史事件永远不会被发送。",
        "令牌过期时面板会显示错误:请在 Meta 重新生成。",
      ],
    },
  },

  "daily-queue": {
    "pt-BR": {
      why: "A fila do dia diz à equipe quem contatar hoje, em ordem de dinheiro em jogo. Em vez de decidir na hora, cada atendente abre a fila e começa pelo topo.",
      how: "Menu Fila do dia.",
      steps: [
        "Abra a Fila do dia: a lista já vem ordenada pelo valor em jogo de cada jogador.",
        "Clique no jogador para abrir a ficha e ver o motivo de ele estar na fila.",
        "Fale com ele pelo WhatsApp ou ofereça um bônus.",
        "Se precisar, use Reatribuir para passar o jogador a outro atendente.",
        "No fim do dia, confira o que sobrou e o que virou depósito.",
      ],
      tips: [
        "Com a divisão automática ligada, cada atendente vê só a sua parte.",
        "VIPs ignoram a automação e aparecem na fila para contato humano.",
        "Combine a fila com o relatório diário para fechar o ciclo de acompanhamento.",
      ],
    },
    en: {
      why: "The daily queue tells your team whom to contact today, ordered by money at stake. Instead of deciding on the spot, each agent opens the queue and starts at the top.",
      how: "Daily queue menu.",
      steps: [
        "Open the Daily queue: the list is already sorted by each player's money at stake.",
        "Click a player to open the card and see why they are in the queue.",
        "Talk to them on WhatsApp or offer a bonus.",
        "If needed, use Reassign to hand the player to another agent.",
        "At the end of the day, check what is left and what became a deposit.",
      ],
      tips: [
        "With automatic assignment on, each agent sees only their share.",
        "VIPs skip the automation and show up in the queue for human contact.",
        "Pair the queue with the daily report to close the follow-up loop.",
      ],
    },
    "zh-CN": {
      why: "「今日待办」告诉团队今天该联系谁,并按涉及金额排序。客服无需临时判断,打开待办从最上面开始即可。",
      how: "菜单「今日待办」。",
      steps: [
        "打开「今日待办」:名单已按每位会员涉及的金额排序。",
        "点击会员打开档案,查看其进入待办的原因。",
        "通过 WhatsApp 联系,或发放彩金。",
        "如有需要,使用「重新分配」把会员转给其他客服。",
        "当天结束时,查看剩余名单以及转化为充值的数量。",
      ],
      tips: [
        "开启自动分配后,每位客服只会看到自己负责的部分。",
        "VIP 会员不走自动化,会出现在待办中,由人工联系。",
        "把待办与日报结合使用,形成完整的跟进闭环。",
      ],
    },
  },

  money: {
    "pt-BR": {
      why: "A camada de dinheiro mostra onde o dinheiro entra, onde vaza e quais jogadores sustentam a casa, para decidir com números em vez de intuição.",
      how: "Menu Dinheiro e suas abas.",
      steps: [
        "Concentração: veja quanto da receita vem de poucos jogadores. Alta concentração é risco.",
        "Saúde do bônus: confira quanto bônus foi dado, cumprido (rollover) e quanto virou prejuízo.",
        "Pagamentos: compare os gateways de pagamento e veja onde os depósitos falham ou ficam pendentes.",
        "Saques: acompanhe pedidos, prazos e picos de saque.",
        "Cohort: veja a retenção (D1, D7, D30) por mês de cadastro. Jogo responsável e Alertas fecham a análise.",
      ],
      tips: [
        "Depósito pendente por muito tempo costuma indicar problema no gateway, não no jogador.",
        "Compare cohorts de campanhas diferentes para ver qual traz jogador que fica.",
        "Valores aparecem na moeda da casa e, onde indicado, na moeda base da empresa.",
      ],
    },
    en: {
      why: "The money layer shows where money comes in, where it leaks and which players carry the brand, so you decide with numbers instead of gut feeling.",
      how: "Money menu and its tabs.",
      steps: [
        "Concentration: see how much revenue comes from a few players. High concentration is a risk.",
        "Bonus health: check how much bonus was given, wagered (rollover) and how much turned into loss.",
        "Payments: compare payment gateways and see where deposits fail or stay pending.",
        "Withdrawals: follow requests, lead times and withdrawal peaks.",
        "Cohort: see retention (D1, D7, D30) by registration month. Responsible gaming and Alerts complete the analysis.",
      ],
      tips: [
        "A deposit pending for a long time usually points to a gateway problem, not a player problem.",
        "Compare cohorts from different campaigns to see which brings players who stay.",
        "Amounts show in the brand currency and, where indicated, in the company base currency.",
      ],
    },
    "zh-CN": {
      why: "资金模块展示资金从哪里进来、从哪里流失,以及哪些会员支撑着站点,帮助您用数据而不是直觉做决策。",
      how: "菜单「资金」及其标签页。",
      steps: [
        "集中度:查看有多少收入来自少数会员。集中度高意味着风险。",
        "彩金健康度:查看发放的彩金、已完成的流水(打码量)以及转化为亏损的部分。",
        "支付:比较各支付通道,查看充值失败或待支付的情况。",
        "提款:跟踪提款申请、处理时长和提款高峰。",
        "同期群:按注册月份查看留存(次日/7日/30日)。负责任博彩与预警完成整体分析。",
      ],
      tips: [
        "待支付订单长时间不变,通常是支付通道的问题,而不是会员的问题。",
        "比较不同营销活动的同期群,看哪种能带来留存的会员。",
        "金额按站点币种显示,标明处则按公司基础币种显示。",
      ],
    },
  },

  "daily-report": {
    "pt-BR": {
      why: "O relatório diário resume ontem em poucos números, com a variação sobre o dia anterior e um texto pronto para colar no grupo da diretoria. Quem não abre o painel todo dia ainda fica por dentro.",
      how: "Menu Relatório diário.",
      steps: [
        "Abra o relatório e escolha a casa ou todas.",
        "Leia os números de ontem e as variações.",
        "Clique em copiar para pegar o texto pronto e enviar por WhatsApp ou e-mail.",
        "Em Assinaturas, escolha o horário (no fuso do destinatário) e quem recebe.",
        "Consulte o histórico para comparar dias anteriores.",
      ],
      tips: [
        "O relatório é gerado todo dia na hora escolhida e fica guardado no histórico.",
        "A assinatura respeita o fuso horário do destinatário.",
        "Em chinês, os valores grandes aparecem em 万.",
      ],
    },
    en: {
      why: "The daily report sums up yesterday in a few numbers, with the change against the day before and a ready text to paste in the management group. Even people who do not open the panel daily stay informed.",
      how: "Daily report menu.",
      steps: [
        "Open the report and choose a brand or all.",
        "Read yesterday's numbers and changes.",
        "Click copy to get the ready text and send it by WhatsApp or email.",
        "Under Subscriptions, choose the time (in the recipient's time zone) and who receives it.",
        "Check the history to compare previous days.",
      ],
      tips: [
        "The report is generated every day at the chosen time and kept in the history.",
        "The subscription follows the recipient's time zone.",
        "In Chinese, large amounts appear in 万.",
      ],
    },
    "zh-CN": {
      why: "日报用几个数字概括昨天,附带与前一天的变化,以及可直接粘贴到管理层群组的文字。即使不是每天打开面板的人也能随时掌握情况。",
      how: "菜单「日报」。",
      steps: [
        "打开报告并选择站点或全部站点。",
        "查看昨日数据和变化。",
        "点击复制,获取现成文字,通过 WhatsApp 或邮件发送。",
        "在「订阅」中选择发送时间(按收件人时区)和接收人。",
        "查看历史记录,对比之前的日期。",
      ],
      tips: [
        "报告每天在所选时间生成,并保存在历史记录中。",
        "订阅按收件人所在时区发送。",
        "中文界面下,大额数字以「万」显示。",
      ],
    },
  },

  "team-commission": {
    "pt-BR": {
      why: "Equipes e filas organizam quem atende quem; a prévia de comissão mostra, no mês, quanto cada atendente ganha pela regra da própria equipe (o 提成 chinês). Isso motiva e evita discussão no fechamento.",
      how: "Menus Equipes e Comissão da equipe.",
      steps: [
        "Em Equipes, crie a equipe de Conversão (quem ainda não depositou) e a de Manutenção (quem já deposita).",
        "Adicione os atendentes e, se quiser, ligue a divisão automática dos jogadores.",
        "Defina a regra de comissão de cada equipe (por primeiro depósito, por valor depositado, escalonada etc.).",
        "Em Comissão da equipe, veja a prévia mensal por atendente.",
        "No fechamento, aprove os valores e libere o pagamento.",
      ],
      tips: [
        "A prévia usa os mesmos fatos dos extratos: se mudar a regra, o valor muda.",
        "Atendente vê só a própria comissão; quem tem permissão de aprovação vê todos.",
        "Revise as regras antes do mês começar, não no meio dele.",
      ],
    },
    en: {
      why: "Teams and queues organize who handles whom; the commission preview shows, during the month, how much each agent earns under their team's rule (the Chinese 提成). It motivates people and avoids arguments at closing.",
      how: "Teams and Team commission menus.",
      steps: [
        "Under Teams, create the Conversion team (players who have not deposited) and the Retention team (players who already deposit).",
        "Add the agents and, if you want, turn on automatic player assignment.",
        "Set each team's commission rule (per first deposit, per amount deposited, tiered, etc.).",
        "Under Team commission, see the monthly preview per agent.",
        "At closing, approve the amounts and release payment.",
      ],
      tips: [
        "The preview uses the same facts as the statements: if the rule changes, the amount changes.",
        "An agent sees only their own commission; people with approval permission see everyone.",
        "Review the rules before the month starts, not in the middle of it.",
      ],
    },
    "zh-CN": {
      why: "团队和队列决定谁负责哪些会员;提成预览则显示本月每位客服按所在团队规则能拿到多少提成。这既能激励员工,也能避免结算时的争议。",
      how: "菜单「团队」与「团队提成」。",
      steps: [
        "在「团队」中创建转化组(尚未充值的会员)和维护组(已经在充值的会员)。",
        "添加客服,如有需要可开启会员自动分配。",
        "设置每个团队的提成规则(按首充、按充值金额、阶梯式等)。",
        "在「团队提成」中查看每位客服的月度预览。",
        "月底结算时,审核金额并放行发放。",
      ],
      tips: [
        "预览与佣金账单使用同样的数据:规则一改,金额随之变化。",
        "客服只能看到自己的提成;有审批权限的人可看到所有人。",
        "请在月初之前检查规则,不要在月中修改。",
      ],
    },
  },

  "users-security": {
    "pt-BR": {
      why: "Cada pessoa da equipe deve ter o seu acesso e só o que precisa ver. A verificação em 2 etapas (2FA) protege a conta do dono e dos administradores, que mexem em dinheiro e em dados de jogadores.",
      how: "Menu Usuários e Configurações > Segurança.",
      steps: [
        "Em Usuários, clique em Novo usuário, informe nome e e-mail, escolha o papel (admin, gerente, atendente etc.) e as casas que a pessoa pode ver.",
        "Entregue a senha temporária; a pessoa será obrigada a trocá-la no primeiro acesso.",
        "Em Configurações > Segurança, ative o 2FA na sua conta lendo o QR Code com um aplicativo autenticador.",
        "Guarde os códigos de recuperação em local seguro.",
        "Depois de ativar o seu, você pode exigir 2FA de todos os administradores.",
      ],
      tips: [
        "Dê a cada pessoa o menor papel que resolve o trabalho dela.",
        "Desative (não apague) quem saiu da empresa: o histórico fica preservado.",
        "Só o dono desliga a exigência de 2FA, para ninguém ficar trancado por engano.",
      ],
    },
    en: {
      why: "Each team member should have their own access and see only what they need. Two-step verification (2FA) protects the owner and admin accounts, which handle money and player data.",
      how: "Users menu and Settings > Security.",
      steps: [
        "Under Users, click New user, enter name and email, choose the role (admin, manager, agent, etc.) and the brands the person can see.",
        "Hand over the temporary password; the person must change it on first login.",
        "In Settings > Security, turn on 2FA for your account by scanning the QR code with an authenticator app.",
        "Store the recovery codes somewhere safe.",
        "Once yours is on, you can require 2FA from all admins.",
      ],
      tips: [
        "Give each person the smallest role that does the job.",
        "Deactivate (do not delete) people who leave: the history is preserved.",
        "Only the owner can turn the 2FA requirement off, so nobody gets locked out by mistake.",
      ],
    },
    "zh-CN": {
      why: "每位团队成员都应拥有自己的账号,且只能看到工作所需的内容。两步验证(2FA)保护负责资金和会员数据的所有者与管理员账号。",
      how: "菜单「用户」与 设置 > 安全。",
      steps: [
        "在「用户」中点击「新增用户」,填写姓名和邮箱,选择角色(管理员、经理、客服等)以及可查看的站点。",
        "把临时密码交给对方;对方首次登录时必须修改密码。",
        "在 设置 > 安全 中,用验证器应用扫描二维码,为您的账号开启 2FA。",
        "把恢复码保存在安全的地方。",
        "您自己开启后,即可要求所有管理员都使用 2FA。",
      ],
      tips: [
        "给每个人满足工作所需的最小角色。",
        "离职人员请停用而不要删除:历史记录会保留。",
        "只有所有者可以关闭 2FA 强制要求,以免有人被误锁在系统外。",
      ],
    },
  },

  "license-updates": {
    "pt-BR": {
      why: "A licença libera o uso no seu servidor, e as atualizações trazem melhorias e correções. Como não há suporte do vendedor, a atualização é um script que faz backup, migra, confere a saúde e volta sozinho se algo der errado.",
      how: "Configurações > Licença e atualizações, e o script infra/update.sh no servidor.",
      steps: [
        "Em Configurações > Licença e atualizações, copie o ID da instalação e envie ao vendedor para receber o arquivo de licença.",
        "Carregue o arquivo de licença (ou cole o conteúdo). Sem licença, o sistema roda em modo demonstração ou de teste.",
        "Veja ali a versão instalada e até quando você tem direito a atualizações.",
        "Para atualizar, baixe o pacote .tar.gz e rode no servidor: ./infra/update.sh pacote.tar.gz",
        "O script faz backup, aplica, migra, reinicia e verifica. Se falhar, restaura sozinho. Para desfazer depois: ./infra/update.sh --rollback",
      ],
      tips: [
        "Rode antes com --dry-run para só conferir o pacote.",
        "Os backups ficam na pasta backups/ do servidor: copie-os também para fora dele.",
        "Leia docs/ATUALIZACAO.md para o passo a passo completo e a restauração manual.",
      ],
    },
    en: {
      why: "The license unlocks use on your server, and updates bring improvements and fixes. Since there is no vendor support, the update is a script that backs up, migrates, checks health and rolls back by itself if something goes wrong.",
      how: "Settings > License and updates, and the infra/update.sh script on the server.",
      steps: [
        "In Settings > License and updates, copy the installation ID and send it to the vendor to receive the license file.",
        "Load the license file (or paste its content). Without a license the system runs in demo or trial mode.",
        "Check there the installed version and until when you are entitled to updates.",
        "To update, download the .tar.gz package and run on the server: ./infra/update.sh package.tar.gz",
        "The script backs up, applies, migrates, restarts and checks. If it fails it restores by itself. To undo later: ./infra/update.sh --rollback",
      ],
      tips: [
        "Run with --dry-run first to only check the package.",
        "Backups live in the server's backups/ folder: copy them off the server too.",
        "Read docs/en/UPDATING.md for the full steps and manual restore.",
      ],
    },
    "zh-CN": {
      why: "授权允许您在自己的服务器上使用系统,更新则带来改进和修复。由于卖方不提供支持,更新由脚本完成:自动备份、迁移、检查健康状态,出问题时自动回滚。",
      how: "设置 > 授权与更新,以及服务器上的 infra/update.sh 脚本。",
      steps: [
        "在 设置 > 授权与更新 中复制安装 ID,发给卖方以获取授权文件。",
        "上传授权文件(或粘贴其内容)。没有授权时,系统以演示或试用模式运行。",
        "在同一页面查看已安装的版本以及可更新的截止日期。",
        "更新时下载 .tar.gz 包,在服务器上运行:./infra/update.sh package.tar.gz",
        "脚本会自动备份、应用、迁移、重启并检查;失败时自动恢复。之后如需撤销:./infra/update.sh --rollback",
      ],
      tips: [
        "可先加 --dry-run 参数,仅检查更新包而不做任何更改。",
        "备份保存在服务器的 backups/ 文件夹中,请同时复制一份到服务器之外。",
        "完整步骤和手动恢复请阅读 docs/zh/UPDATING.md。",
      ],
    },
  },
};
