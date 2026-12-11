/**
 * Guias em texto dos tutoriais (por que usar, como usar, passo a passo, dicas) nos 4 idiomas.
 * Os ids sao os do catalogo (apps/web/public/tutorials/catalog.json). Termos em chines seguem docs/GLOSSARIO.md.
 */
export type GuideLocale = "pt-BR" | "en" | "zh-CN" | "es";
export interface Guide {
  why: string;
  how: string;
  steps: string[];
  tips: string[];
}

export const GUIDES: Record<string, Record<GuideLocale, Guide>> = {
  "payment-exceptions": {
    "pt-BR": { why: "A fila reúne depósitos pendentes, saques além do SLA da casa e chargebacks para a equipe acompanhar sem mudar o processamento do pagamento.", how: "Filtre por gateway, origem, tipo e estado. Defina o SLA de saque para cada casa.", steps: ["Escolha uma casa no seletor do painel.", "Revise o prazo e atribua cada exceção a uma pessoa.", "Investigue no gateway ou na plataforma e registre o motivo ao resolver."], tips: ["A fila só organiza e avisa; não retém nem atrasa saques.", "O agente de Operação pode criar itens para revisão humana.", "Confirme qualquer resolução na fonte de pagamento."] },
    en: { why: "The queue groups pending deposits, withdrawals past the brand SLA, and chargebacks so staff can follow up without changing payment processing.", how: "Filter by gateway, source, type, and status. Set the withdrawal SLA for each brand.", steps: ["Choose a brand in the dashboard selector.", "Review the deadline and assign each exception to a person.", "Check the gateway or platform and record the reason when resolving."], tips: ["The queue only organizes and alerts; it never holds or delays withdrawals.", "The Operations agent can create items for human review.", "Confirm every resolution in the payment source."] },
    "zh-CN": { why: "队列汇总待处理存款、超过品牌 SLA 的提款和拒付,方便员工跟进,不会改变支付处理。", how: "按支付网关、来源、类型和状态筛选。为每个品牌设置提款 SLA。", steps: ["在面板选择器中选择一个品牌。", "检查截止时间并将异常分配给负责人。", "在支付网关或平台核实,解决时记录原因。"], tips: ["队列只负责整理和提醒,不会扣留或延迟提款。", "运营智能体可以创建待人工审核的事项。", "在支付来源确认每项解决结果。"] },
    es: { why: "La cola agrupa depósitos pendientes, retiros que superan el SLA de la casa y contracargos para que el equipo les dé seguimiento sin cambiar el procesamiento del pago.", how: "Filtre por pasarela, origen, tipo y estado. Defina el SLA de retiros para cada casa.", steps: ["Elija una casa en el selector del panel.", "Revise el plazo y asigne cada excepción a una persona.", "Compruebe la pasarela o plataforma y registre el motivo al resolver."], tips: ["La cola solo organiza y avisa; nunca retiene ni retrasa retiros.", "El agente de Operaciones puede crear elementos para revisión humana.", "Confirme cada resolución en la fuente de pago."] },
  },
  "vip-service-queue": {
    "pt-BR": { why: "A fila reúne pedidos de atendimento e pagamentos pendentes de jogadores VIP, com responsável e prazo por nível.", how: "Selecione uma casa, ajuste os prazos de Ouro e Diamante e acompanhe a situação e o tempo de espera de cada item.", steps: ["Abra a fila VIP e selecione a casa.", "Crie um pedido de atendimento ou assuma um pagamento pendente.", "Confira a situação da conta, atribua um responsável e registre o que foi verificado ao resolver."], tips: ["A prioridade usa situação da conta e tempo de espera; perdas e receita não entram no cálculo.", "Jogadores com restrições de jogo responsável recebem atendimento humano sem ofertas.", "Uma oferta iniciada pela fila fica como rascunho para aprovação humana auditada. Consentimento e jogo responsável são conferidos ao criar a proposta; consentimento, jogo responsável e limites são verificados na aprovação e novamente antes do envio."] },
    en: { why: "The queue groups service requests and pending payments for VIP players, with an owner and deadline by tier.", how: "Choose a brand, set Gold and Diamond deadlines, then track each item’s situation and wait time.", steps: ["Open the VIP queue and select a brand.", "Create a service request or take ownership of a pending payment.", "Review the account situation, assign an owner, and record what you checked before resolving."], tips: ["Priority uses account situation and waiting time; losses and revenue are never part of the calculation.", "Players with responsible gaming restrictions receive human support without offers.", "An offer started from the queue remains a draft for audited human approval. Consent and responsible gaming are checked when creating the proposal; consent, responsible gaming, and limits are checked at approval and again before sending."] },
    "zh-CN": { why: "队列汇总 VIP 会员的客服请求和待处理支付，并按等级显示负责人和截止时间。", how: "选择站点，设置黄金和钻石等级的时限，然后查看事项情况和等待时间。", steps: ["打开 VIP 队列并选择站点。", "创建客服请求或接手待处理支付。", "查看账户情况，分配负责人，并在解决前记录核查内容。"], tips: ["优先级依据账户情况和等待时间；玩家损失和收入不会参与计算。", "受到负责任博彩限制的会员只接受人工客服，不提供优惠。", "从队列发起的优惠会保留为草稿，供人工审批并记录审计。创建提案时会检查同意状态和负责任博彩限制；审批时及发送前会再次检查同意状态、负责任博彩和限额。"] },
    es: { why: "La cola reúne solicitudes de atención y pagos pendientes de jugadores VIP, con responsable y plazo por nivel.", how: "Seleccione una casa, configure los plazos de Oro y Diamante y revise la situación y el tiempo de espera de cada elemento.", steps: ["Abra la cola VIP y seleccione una casa.", "Cree una solicitud de atención o hágase cargo de un pago pendiente.", "Revise la situación de la cuenta, asigne un responsable y registre lo verificado antes de resolver."], tips: ["La prioridad usa la situación de la cuenta y el tiempo de espera; las pérdidas y los ingresos nunca cuentan.", "Los jugadores con restricciones de juego responsable reciben atención humana sin ofertas.", "Una oferta iniciada desde la cola queda como borrador para aprobación humana auditada. Al crear la propuesta se comprueban el consentimiento y el juego responsable; en la aprobación y antes del envío se vuelven a comprobar el consentimiento, el juego responsable y los límites."] },
  },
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
    es: {
      why: "El CRM reúne todo lo que su casa sabe sobre cada jugador (registro, depósitos, tiempo sin depositar) y actúa solo para traer el dinero de vuelta. Como lo instaló en su propio servidor, el panel está hecho para explicarse solo.",
      how: "Siga el asistente de primera configuración (franja en la parte superior del panel) y luego use los tutoriales en el orden de la lista.",
      steps: [
        "Concluya el asistente de primera configuración: idioma, empresa, primera casa, licencia y clave de API.",
        "Pida al programador de la plataforma de la casa que envíe eventos (vea el tutorial \"Conectar la casa\"). Sin eventos, el panel queda vacío.",
        "Cuando llegue el primer evento, abra el Kanban y vea a los jugadores en las columnas de temperatura.",
        "Active un flujo automático simple (ej.: recordatorio para quien se registró y no depositó) en Flujos.",
        "Todos los días, empiece por la Cola del día y termine en el Informe diario.",
      ],
      tips: ["Use el botón \"?\" en la parte superior de cada página para abrir el tutorial de esa pantalla.", "Pruebe primero con la casa de demostración o con pocos jugadores antes de enviar mensajes a todos.", "Cambie el idioma en cualquier momento en el selector superior: pt-BR, English, 中文 o Español."],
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
    es: {
      why: "Sin la conexión, el CRM no recibe registros ni depósitos. La plataforma de la casa envía eventos firmados a su servidor, y eso alimenta todo lo demás.",
      how: "Integraciones (o el asistente de primera configuración) > Claves de API > Nueva clave.",
      steps: [
        "Elija la casa en el selector superior y abra Integraciones.",
        "Haga clic en Nueva clave, póngale un nombre (ej.: Plataforma) y, si quiere, limite las IP permitidas.",
        "Copie la clave pública, el secreto y la URL del webhook. El secreto aparece una sola vez: guárdelo en un lugar seguro.",
        "Entregue esos tres datos y el contrato de eventos (docs/CONTRATO-DE-EVENTOS-V1.md) al programador de la plataforma.",
        "Vuelva al panel y espere a que llegue el primer evento; el indicador en vivo confirma la conexión.",
      ],
      tips: ["Genere una clave por sistema. Si una se filtra, revoque solo esa.", "Los eventos repetidos no se duplican: el mismo event_id se acepta una sola vez.", "Si los eventos llegan rechazados, revise el reloj del servidor de la plataforma y la firma (HMAC)."],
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
        "O emoji de temperatura é o mesmo em todos os idiomas, para leitura rápida pela equipe.",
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
        "The temperature emoji is the same in every language for quick reading by your team.",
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
        "所有语言使用相同的热度图标,方便团队快速识别。",
      ],
    },
    es: {
      why: "El Kanban muestra de un vistazo quién está en llamas y quién se está enfriando. Las tarjetas cambian de columna solas según el jugador deposita o pasa tiempo sin depositar, así que siempre sabe sobre quién actuar.",
      how: "Menú Kanban. Ajuste las reglas en Configuración > Casa > Reglas de temperatura.",
      steps: [
        "Abra el Kanban y elija la casa. Las columnas van de Nuevo (se registró y no depositó) a Congelado.",
        "Haga clic en una tarjeta para abrir la ficha del jugador.",
        "Use los filtros y la búsqueda para encontrar a un jugador, o exporte la lista.",
        "Para actuar sobre una columna completa, cree una campaña para ella (tutorial \"Campañas y grupo de control\").",
        "Ajuste los días de cada temperatura en Configuración si su ciclo de juego es diferente.",
      ],
      tips: ["Los días deben crecer: Caliente < Tibio < Frío.", "Quien acaba de pasar de Caliente a Tibio está en el mejor momento para una oferta.", "El emoji de temperatura es el mismo en los cuatro idiomas, para lectura rápida por el equipo."],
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
    es: {
      why: "La ficha muestra toda la trayectoria del jugador en un solo lugar: cuándo se registró, si depositó, cuánto tardó, cuántas veces depositó y hace cuánto está detenido. Es lo que el agente necesita antes de hablar con él.",
      how: "Haga clic en cualquier jugador (Kanban, Cola del día, Conversaciones o la búsqueda Ctrl K).",
      steps: [
        "Abra la ficha y lea el resumen: temperatura, depósitos, ticket promedio y días sin depositar.",
        "Vea la línea de tiempo para entender qué pasó y qué mensajes ya se enviaron.",
        "Use el chat de la ficha para responder por WhatsApp, cuando haya una cuenta conectada.",
        "Si su permiso lo permite, ofrezca un bono al jugador.",
        "Para ver el celular completo, use la opción de revelar (queda registrada en la auditoría).",
      ],
      tips: ["El teléfono y el correo aparecen enmascarados por defecto, para proteger al jugador.", "Antes de ofrecer un bono, mire si el jugador tiene señales de multicuentas o de abuso de bonos.", "El jugador en autoexclusión no recibe mensajes automáticos."],
    },
  },

  "dashboard-risk": {
    "pt-BR": {
      why: "O Painel resume a operação no intervalo escolhido. O globo interativo reúne países configurados, depósitos do período e eventos recebidos nesta sessão, sem mostrar dados pessoais de jogadores.",
      how: "Menu Painel (primeira página). Use os filtros de período, agrupamento e fuso para consultar uma casa ou todas.",
      steps: [
        "Escolha a casa (ou \"todas as casas\") no seletor do topo.",
        "Escolha Hoje, Ontem, 7 dias, Semana, Mês passado ou um intervalo personalizado; confira o fuso e o agrupamento.",
        "Leia os cartões do período: depósitos, primeiros depósitos, cadastros e depósitos líquidos.",
        "Confira o escopo indicado nos outros blocos: receita em risco é estimativa atual e o funil é acumulado.",
        "Aja sobre esses jogadores com uma campanha ou pela Fila do dia.",
        "Gire o globo arrastando ou usando as setas do teclado; selecione um país no mapa ou na lista para ver as casas e os valores do período.",
        "Se um país não aparecer, configure o país principal da operação em Configurações da casa.",
        "Confira o status do canal em tempo real do CRM e veja no feed os cadastros e depósitos confirmados recebidos nesta sessão.",
      ],
      tips: [
        "O status do globo verifica a conexão deste painel com o CRM; ele não confirma a conexão da API ou do webhook da plataforma externa.",
        "O feed mostra eventos recebidos após a conexão desta sessão e não exibe nomes nem IDs de jogadores. Importações históricas não aparecem nele.",
        "Compare sempre com o dia anterior, não com um número isolado.",
        "Em chinês, as variações usam vermelho para alta e verde para queda; dá para trocar nas configurações.",
      ],
    },
    en: {
      why: "The dashboard summarizes operations for the selected period. The interactive globe combines configured countries, period deposits, and events received in this session without showing player personal data.",
      how: "Dashboard menu (first page). Use the period, grouping, and time-zone controls for one brand or all brands.",
      steps: [
        "Pick the brand (or \"all brands\") in the selector at the top.",
        "Choose Today, Yesterday, 7 days, Week, Last month, or a custom range; check the time zone and grouping.",
        "Read the period cards: deposits, first deposits, registrations, and net deposits.",
        "Check the scope on other blocks: revenue at risk is a current estimate and the funnel is cumulative.",
        "Act on those players with a campaign or through the Daily queue.",
        "Rotate the globe by dragging or using the arrow keys; select a country on the map or list to see its brands and period values.",
        "If a country is missing, set the brand’s primary operating country in its settings.",
        "Check the CRM real-time channel status and review registrations and confirmed deposits received in this session.",
      ],
      tips: [
        "The globe status checks this dashboard’s connection to the CRM; it does not confirm the external platform API or webhook connection.",
        "The feed shows events received after this session connected and hides player names and IDs. Historical imports are not included.",
        "Always compare with the previous day, not with a lone number.",
        "In Chinese, changes use red for up and green for down; you can switch this in settings.",
      ],
    },
    "zh-CN": {
      why: "仪表盘按所选周期汇总运营数据。交互式地球仪展示已配置的国家/地区、周期充值金额和本次会话收到的事件，不显示会员个人信息。",
      how: "菜单「仪表盘」(首页)。使用周期、分组和时区筛选查看单个或全部站点。",
      steps: [
        "在顶部选择站点(或「全部站点」)。",
        "选择今天、昨天、近 7 天、本周、上月或自定义区间，并核对时区与分组方式。",
        "查看周期卡片:充值、首充、注册和净充值。",
        "查看其他模块标注的范围:风险金额是当前估算,转化漏斗是累计数据。",
        "通过营销活动或「今日待办」对这些会员采取行动。",
        "拖动地球仪或使用键盘方向键旋转；点击地图或列表中的国家/地区，查看站点和周期金额。",
        "如果某个国家/地区未显示，请在站点设置中填写主要运营国家/地区。",
        "查看 CRM 实时通道状态，并在动态列表中查看本次会话收到的注册和已确认充值事件。",
      ],
      tips: [
        "地球仪状态只检查当前面板与 CRM 的连接，不代表外部平台 API 或 Webhook 已连接。",
        "动态列表仅显示本次会话连接后收到的事件，不显示会员姓名或 ID，也不包含历史导入。",
        "始终与前一天对比,而不是只看单个数字。",
        "中文界面下涨跌颜色为红涨绿跌,可在设置中切换。",
      ],
    },
    es: {
      why: "El panel resume la operación del período elegido. El globo interactivo reúne países configurados, depósitos del período y eventos recibidos en esta sesión, sin mostrar datos personales de jugadores.",
      how: "Menú Panel (primera página). Use el selector de casa para ver una casa o todas.",
      steps: [
        "Elija la casa (o \"todas las casas\") en el selector superior.",
        "Gire el globo arrastrándolo o con las flechas del teclado; seleccione un país en el mapa o en la lista para ver sus casas y valores del período.",
        "Si falta un país, configura el país principal de operación en los ajustes de la casa.",
        "Compruebe el estado del canal en tiempo real del CRM y consulte los registros y depósitos confirmados recibidos en esta sesión.",
      ],
      tips: ["El estado del globo comprueba la conexión de este panel con el CRM; no confirma la conexión de la API o el webhook de la plataforma externa.", "El feed solo muestra eventos recibidos en esta sesión y oculta nombres e IDs de jugadores. No incluye importaciones históricas.", "En chino, las variaciones usan rojo para alza y verde para baja; se puede cambiar en la configuración."],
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
        "Defina o texto nos idiomas dos seus jogadores, usando as variáveis (nome, bônus).",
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
        "Write the text in your players' languages, using variables (name, bonus).",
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
        "用会员的语言填写文案,可使用变量(姓名、彩金)。",
        "启用流程,并跟踪进入、收到消息和充值的会员数量。",
      ],
      tips: [
        "系统强制夜间静默时段:凌晨不会发送任何消息。",
        "每人每天有消息上限,跨所有站点合计。",
        "先只做一个流程,观察一周后再创建其他流程。",
      ],
    },
    es: {
      why: "Un flujo es una secuencia automática: disparador, espera, condición y acción. Atiende al jugador en el momento justo, todos los días, sin que nadie tenga que acordarse.",
      how: "Menú Flujos > Nuevo flujo (o empiece desde una plantilla lista).",
      steps: [
        "Elija el disparador: por ejemplo, registro sin depósito o caída de temperatura.",
        "Agregue los pasos: esperar, revisar una condición (¿ya depositó?) y enviar un mensaje o bono.",
        "Elija el canal de cada paso: WhatsApp o los canales gratis (correo, notificación, pop-up).",
        "Defina el texto en los idiomas de sus jugadores, usando las variables (nombre, bono).",
        "Active el flujo. Siga cuántos jugadores entraron, recibieron y depositaron.",
      ],
      tips: ["Hay un silencio nocturno obligatorio: no se envía nada de madrugada.", "Existe un límite diario de mensajes por persona, sumando todas las casas.", "Empiece con un solo flujo, mida durante una semana y luego cree los demás."],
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
    es: {
      why: "Una campaña envía una oferta a una columna del Kanban. El grupo de control separa una parte de los jugadores que NO recibe nada, para medir el dinero que la campaña realmente trajo, y no el que iba a entrar de todos modos.",
      how: "Menú Campañas > Nueva campaña.",
      steps: [
        "Elija la columna de destino (ej.: Frío) y el canal.",
        "Escriba el mensaje y, si lo hay, el bono. Revise la vista previa.",
        "Mantenga el grupo de control activado y defina el porcentaje (ej.: 10%).",
        "Envíe ahora o programe para un horario de buen resultado.",
        "Pasados algunos días, abra los resultados y compare los depósitos de quienes recibieron con los del grupo de control.",
      ],
      tips: ["Sin grupo de control usted mide ventas, pero no el efecto real de la campaña.", "Dé al menos 3 a 7 días antes de concluir si la campaña funcionó.", "Prefiera los canales gratis cuando la oferta no exija WhatsApp."],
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
    es: {
      why: "Para enviar en volumen por WhatsApp oficial, usted usa el Business Manager (BM) de su propia cuenta, con números y plantillas aprobados por Meta. El CRM solo orquesta: la cuenta y el gasto son suyos.",
      how: "Menú WhatsApp > Cuentas, Plantillas y BM.",
      steps: [
        "En Meta Business, cree o use un BM con una WhatsApp Business Account verificada.",
        "En WhatsApp > BM, conecte el BM con el token de acceso del sistema y revise los números.",
        "Registre las plantillas de mensaje y espere la aprobación de Meta.",
        "Use la plantilla aprobada en una campaña o flujo.",
        "Siga la calidad del número y los costos en la misma pantalla.",
      ],
      tips: ["Este paso es opcional: sin WhatsApp, use los canales gratis.", "Los números con calidad baja pierden límite de envío; envíe solo a quien aceptó recibir.", "Registre el token de verificación y el secreto de la app de Meta en el archivo .env del servidor."],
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
    es: {
      why: "Un mensaje pagado cuesta dinero; un mensaje dentro de una ventana gratuita de Meta no cuesta. Priorizar las ventanas gratis reduce el gasto sin reducir las conversaciones.",
      how: "Menú WhatsApp > Economía.",
      steps: [
        "Abra WhatsApp > Economía y elija la casa.",
        "Active \"Priorizar ventanas gratis\": quien tiene una ventana abierta (atención de 24 horas o anuncio de 72 horas) recibe primero.",
        "Si quiere llevar el gasto a cero, active \"Enviar solo en ventanas gratis\": lo demás queda esperando que se abra la ventana y sale solo.",
        "Siga el ahorro acumulado y el saldo de mensajes pagados.",
        "En los flujos de registro y primer depósito, deje que el mensaje espere la ventana gratis del jugador cuando exista.",
      ],
      tips: ["Los anuncios \"clic a WhatsApp\" abren una ventana gratis de 72 horas.", "Cuando el jugador responde, se abre una ventana de 24 horas: aproveche para conversar.", "Revise el saldo antes de campañas grandes; el mensaje pagado se devuelve si no sale."],
    },
  },

  "player-inbox": {
    "pt-BR": {
      why: "A caixa de mensagens mostra mensagens e ofertas na área do jogador no site da casa, com estado de leitura e expiração. O canal inbox tem custo zero e pode ser medido na Prova de lucro.",
      how: "Adicione inbox à régua e integre o SDK do site com token assinado gerado no servidor da casa. Confira consentimento, jogo responsável e exibição no site.",
      steps: ["Adicione o canal inbox à régua e prepare conteúdo nos idiomas da casa.", "Peça ao programador para integrar o SDK e obter o token assinado de um serviço do servidor; não exponha o segredo no navegador.", "Confira no site as mensagens, o estado de leitura e a expiração.", "Verifique consentimento e bloqueios de jogo responsável antes de ativar a régua.", "Use a Prova de lucro para medir o resultado incremental frente ao grupo de controle; o canal não tem custo."],
      tips: ["Mensagens promocionais dependem de consentimento e das regras de jogo responsável.", "Jogadores autoexcluídos ou em risco não devem receber comunicações promocionais.", "Respeite a expiração configurada para cada mensagem ou oferta."],
    },
    en: {
      why: "The player inbox shows messages and offers in the player's area on the brand site, with read status and expiration. The inbox channel costs zero and can be measured with Profit proof.",
      how: "Add inbox to a flow and integrate the site SDK with a signed token generated on the brand server. Check consent, responsible gaming, and the site display.",
      steps: ["Add the inbox channel to the flow and prepare content in the brand's languages.", "Ask the developer to integrate the SDK and obtain the signed token from a server-side service; do not expose the secret in the browser.", "Check messages, read status, and expiration on the site.", "Review consent and responsible gaming blocks before activating the flow.", "Use Profit proof to measure incremental results against the control group; the channel has no cost."],
      tips: ["Promotional messages require consent and must follow responsible gaming rules.", "Self-excluded or at-risk players must not receive promotional communication.", "Respect the expiration configured for each message or offer."],
    },
    "zh-CN": {
      why: "会员消息箱会在站点会员区域显示消息和优惠，并标记已读状态和过期时间。inbox 渠道零成本，可在「利润验证」中衡量效果。",
      how: "在自动化流程中添加 inbox，并集成站点 SDK；签名令牌应由站点服务器生成。核对同意状态、负责任博彩规则和站点显示效果。",
      steps: ["在流程中添加 inbox 渠道，并使用站点所需语言准备内容。", "请开发人员集成 SDK，并从服务器端服务获取签名令牌；不要在浏览器中暴露密钥。", "在站点上检查消息、已读状态和过期时间。", "启用流程前核对同意状态和负责任博彩拦截规则。", "使用「利润验证」与对照组比较，衡量增量效果；该渠道没有成本。"],
      tips: ["促销消息须取得同意并遵守负责任博彩规则。", "自我排除或有风险的会员不得收到促销信息。", "遵守每条消息或优惠设定的过期时间。"],
    },
    es: {
      why: "La bandeja del jugador muestra mensajes y ofertas en su área del sitio de la casa, con estado de lectura y vencimiento. El canal inbox no tiene costo y puede medirse en la Prueba de ganancia.",
      how: "Añada inbox a un flujo e integre el SDK del sitio con un token firmado generado en el servidor de la casa. Revise el consentimiento, el juego responsable y la visualización en el sitio.",
      steps: ["Añada el canal inbox al flujo y prepare contenido en los idiomas de la casa.", "Pida al programador que integre el SDK y obtenga el token firmado desde un servicio del servidor; no exponga el secreto en el navegador.", "Compruebe en el sitio los mensajes, el estado de lectura y el vencimiento.", "Revise el consentimiento y los bloqueos de juego responsable antes de activar el flujo.", "Use la Prueba de ganancia para medir el resultado incremental frente al grupo de control; el canal no tiene costo."],
      tips: ["Los mensajes promocionales requieren consentimiento y deben cumplir las reglas de juego responsable.", "Los jugadores autoexcluidos o en riesgo no deben recibir comunicaciones promocionales.", "Respete el vencimiento configurado para cada mensaje u oferta."],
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
        "Escreva o assunto e o texto do e-mail nos idiomas dos seus jogadores.",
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
        "Write the email subject and body in your players' languages.",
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
        "邮件主题和正文请用会员的语言填写。",
        "邮件域名请配置 SPF 和 DKIM,以免进入垃圾邮件。",
      ],
    },
    es: {
      why: "El correo, la notificación en el navegador y el pop-up en el sitio no tienen costo por mensaje. Sirven para lo que no necesita WhatsApp y como alternativa cuando una ventana pagada no vale la pena.",
      how: "Menú Canales. Elija la casa y configure cada canal.",
      steps: [
        "Correo: use el SMTP de la instalación o indique el SMTP propio de la casa, complete el remitente y guarde. Envíe una prueba.",
        "Notificación: active el canal; el sistema genera las claves VAPID de la instalación. El jugador debe aceptar la notificación en el sitio.",
        "Pop-up: active el canal y defina por cuántas horas el mensaje queda disponible.",
        "SDK del sitio (pop-up y notificación): siga las instrucciones del SDK en Canales (y apps/site-sdk/README.md) y pida al programador que lo coloque en las páginas de la casa.",
        "En los flujos y campañas, elija el orden de los canales; marque \"solo gratis\" para nunca gastar en WhatsApp.",
      ],
      tips: ["El pop-up solo aparece cuando el jugador vuelve al sitio; la notificación exige que la haya aceptado antes.", "Escriba el asunto y el texto del correo en los idiomas de sus jugadores.", "Use un dominio de correo con SPF y DKIM configurados para no caer en spam."],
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
    es: {
      why: "Los influencers y afiliados traen jugadores. Con enlaces rastreados, el sistema sabe quién trajo a quien deposita de verdad y calcula la comisión correcta, sin hoja de cálculo.",
      how: "Menús Influencers y Extractos.",
      steps: [
        "Registre al influencer y elija el acuerdo: CPA (por depositante), RevShare (participación en los ingresos) o ambos.",
        "Genere un enlace rastreado y envíelo al influencer. Solo se aceptan dominios permitidos de la casa.",
        "Siga el ranking: registros, primeros depósitos e ingresos de cada uno.",
        "Al final del período, abra Extractos: pendiente, aprobado y pagado.",
        "Apruebe y marque como pagado. Un período cerrado no cambia; un hecho tardío se convierte en ajuste del período siguiente.",
      ],
      tips: ["La pérdida acumulada del mes anterior descuenta el RevShare según el acuerdo.", "Use un subid por canal (YouTube, Instagram) para saber de dónde viene el mejor jugador.", "Revise el extracto antes de pagar; expórtelo para guardar la prueba."],
    },
  },

  "partner-close": {
    "pt-BR": {
      why: "O fechamento mensal deixa a comissão reproduzível e oferece ao parceiro um caminho seguro para apontar divergências sem compartilhar dados pessoais de jogadores.",
      how: "Comissões e Influenciadores > link do extrato do parceiro.",
      steps: ["Escolha a casa e o mês encerrado em Comissões.", "Revise comissão, atribuição, estornos e chargebacks no extrato fechado.", "Gere ou copie o link individual do parceiro em Influenciadores.", "O parceiro abre o link, escolhe o idioma e registra o motivo da divergência, se houver.", "A contestação aparece no histórico do extrato; revise e responda para devolver o estado a pendente.", "Após aprovação, registre o pagamento com referência para concluir o fluxo."],
      tips: ["O link não mostra nome, contato ou identificadores reais de jogadores.", "O fechamento e seu hash são imutáveis; fatos tardios entram como ajustes no período seguinte.", "Um extrato pago não pode ser contestado pelo link."],
    },
    en: {
      why: "Monthly closing keeps commission reproducible and gives partners a secure way to flag discrepancies without sharing personal player data.",
      how: "Commissions and Influencers > the partner's statement link.",
      steps: ["Choose the brand and closed month in Commissions.", "Review commission, attribution, refunds and chargebacks in the frozen statement.", "Create or copy the partner's individual link under Influencers.", "The partner opens the link, selects a language and records a reason for any discrepancy.", "The dispute appears in statement history; review it and respond to return the statement to pending.", "After approval, record the payment reference to complete the flow."],
      tips: ["The link shows no player names, contact details or real identifiers.", "The closing and its hash are immutable; late facts become adjustments in the next period.", "A paid statement cannot be disputed through the link."],
    },
    "zh-CN": {
      why: "月度结算可复核佣金，并为合作伙伴提供安全的差异反馈方式，无需共享玩家个人数据。",
      how: "佣金 > 合作伙伴账单链接；或在「主播」中管理链接。",
      steps: ["在「佣金」中选择站点和已结束的月份。", "检查冻结账单中的佣金、归因、退款和拒付。", "在「主播」中生成或复制该合作伙伴的专属链接。", "合作伙伴打开链接、选择语言，并为差异填写原因。", "异议会写入账单历史；核实并回复后，账单回到待处理状态。", "批准后填写付款参考信息，完成流程。"],
      tips: ["链接不会显示玩家姓名、联系方式或真实标识。", "结算及其哈希不可更改；迟到的数据会作为下一期调整。", "已付款的账单不能通过链接提出异议。"],
    },
    es: {
      why: "El cierre mensual permite reproducir las comisiones y ofrece al socio una forma segura de señalar discrepancias sin compartir datos personales de jugadores.",
      how: "Comisiones y Influencers > enlace del extracto del socio.",
      steps: ["Elija la casa y el mes cerrado en Comisiones.", "Revise comisión, atribución, reembolsos y contracargos en el extracto congelado.", "Genere o copie el enlace individual del socio en Influencers.", "El socio abre el enlace, elige el idioma y registra el motivo de la discrepancia.", "La reclamación aparece en el historial; revísela y responda para devolver el extracto a pendiente.", "Tras aprobarlo, registre la referencia del pago para completar el flujo."],
      tips: ["El enlace no muestra nombres, contactos ni identificadores reales de jugadores.", "El cierre y su hash son inmutables; los datos tardíos se ajustan en el período siguiente.", "Un extracto pagado no puede reclamarse desde el enlace."],
    },
  },
  "campaign-reach-preview": {
    "pt-BR": {
      why: "A prévia mostra quem pode receber uma campanha ou régua e separa os bloqueios antes da aprovação.",
      how: "Campanhas > Nova campanha; Réguas > Ativar.",
      steps: ["Configure público e canal da campanha.", "Revise elegíveis, grupo de controle e bloqueios por consentimento, autoexclusão, risco, contato e frequência.", "Confirme o envio; o servidor recalcula as regras no momento da fila.", "Ao ativar uma régua, veja a amostra de eventos frescos das últimas duas horas; nas réguas de ritmo, a amostra usa o atraso atual.", "Ative a régua; cada mensagem passa pelas supressões de novo ao ser enviada."],
      tips: ["A prévia da campanha é uma estimativa do momento e pode mudar.", "A prévia da régua mostra eventos recentes que poderiam iniciar o fluxo, não prevê eventos futuros.", "Autoexclusão, risco, falta de consentimento e limite de frequência continuam bloqueando o envio."],
    },
    en: {
      why: "The preview shows who can receive a campaign or journey and separates blocks before approval.",
      how: "Campaigns > New campaign; Journeys > Activate.",
      steps: ["Set the campaign audience and channel.", "Review eligible recipients, the control group, and blocks for consent, self-exclusion, risk, contact, and frequency.", "Confirm sending; the server recalculates the rules when it queues messages.", "When activating a journey, review fresh events from the last two hours; rhythm journeys use the current overdue cohort.", "Activate the journey; each message is checked again at send time."],
      tips: ["Campaign reach is an estimate and can change.", "Journey preview shows recent events that could start the flow; it does not predict future events.", "Self-exclusion, risk, missing consent, and frequency limits continue to block messages."],
    },
    "zh-CN": {
      why: "预览会在批准前展示活动或自动流程的可触达人数及各类拦截原因。",
      how: "「活动」> 新建活动；「自动流程」> 启用。",
      steps: ["设置活动受众和渠道。", "查看可接收人数、对照组以及同意状态、自我排除、风险、联系方式和频次限制的拦截数量。", "确认发送；服务器会在消息入队时重新计算规则。", "启用自动流程前，查看过去两小时的新鲜事件；节奏流程使用当前逾期用户样本。", "启用流程；每条消息发送时都会再次检查。"],
      tips: ["活动触达预览是当前估算，可能变化。", "自动流程预览展示近期可能触发流程的事件，不预测未来事件。", "自我排除、风险、缺少同意以及频次上限仍会拦截消息。"],
    },
    es: {
      why: "La vista previa muestra quién puede recibir una campaña o regla y separa los bloqueos antes de aprobar.",
      how: "Campañas > Nueva campaña; Reglas > Activar.",
      steps: ["Configure el público y el canal de la campaña.", "Revise los destinatarios elegibles, el grupo de control y los bloqueos por consentimiento, autoexclusión, riesgo, contacto y frecuencia.", "Confirme el envío; el servidor vuelve a calcular las reglas al poner los mensajes en cola.", "Al activar una regla, revise los eventos recientes de las últimas dos horas; las reglas de ritmo muestran el grupo actualmente atrasado.", "Active la regla; cada mensaje se verifica de nuevo al enviarse."],
      tips: ["El alcance de la campaña es una estimación y puede cambiar.", "La vista previa de la regla muestra eventos recientes que podrían iniciar el flujo; no predice eventos futuros.", "La autoexclusión, el riesgo, la falta de consentimiento y el límite de frecuencia siguen bloqueando mensajes."],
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
    es: {
      why: "El Pixel de Meta envía registros y depósitos del servidor a la Conversions API, para que los anuncios optimicen por quienes depositan de verdad, incluso con bloqueadores de rastreo.",
      how: "Configuración > Pixel de Meta.",
      steps: [
        "En el Administrador de eventos de Meta, copie el ID del conjunto de datos (pixel) y genere el token de acceso de la Conversions API.",
        "En Configuración > Pixel de Meta, pegue ambos y guarde.",
        "Elija qué eventos enviar (registro, primer depósito, depósito).",
        "Active el Modo de prueba, indique el test_event_code de Meta y use \"Probar registro\" y \"Probar depósito\"; verifique que los eventos aparezcan allí.",
        "Desactive el modo de prueba y siga la calidad de la coincidencia.",
      ],
      tips: ["El sistema envía datos del jugador con hash, nunca en texto abierto.", "Los menores, autoexcluidos y eventos históricos nunca se envían.", "Si el token vence, el panel muestra el error: genere otro en Meta."],
    },
  },

  "daily-queue": {
    "pt-BR": {
      why: "A Fila do dia mostra quem a equipe deveria contatar na data escolhida, em ordem de dinheiro em jogo, com os marcos do jogador e o tempo desde o último depósito.",
      how: "Menu Fila do dia. Selecione a data do retrato operacional; para analisar semana, mês ou intervalos, use o Painel e os relatórios.",
      steps: [
        "Escolha a data e abra a Fila do dia: a lista vem ordenada pelo valor em jogo de cada jogador.",
        "Confira cadastro, primeiro e último depósito e dias desde o último depósito no fuso da casa.",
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
      why: "The Daily queue shows whom the team should contact on the selected date, ordered by money at stake, with player milestones and time since the last deposit.",
      how: "Daily queue menu. Select a snapshot date; use the dashboard and reports for week, month, or custom-range analysis.",
      steps: [
        "Select a date and open the Daily queue: the list is sorted by each player's money at stake.",
        "Check registration, first and last deposit, and days since the last deposit in the brand's time zone.",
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
      why: "「今日待办」按所选日期显示团队应联系的会员,按涉及金额排序,并展示会员关键时间点及距上次充值的天数。",
      how: "菜单「今日待办」。选择每日快照日期；周、月或自定义区间请使用仪表盘和报表。",
      steps: [
        "选择日期并打开「今日待办」:名单已按每位会员涉及的金额排序。",
        "按站点时区查看注册、首充、最近一次充值和距最近充值的天数。",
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
    es: {
      why: "La Cola del día muestra a quién contactar en la fecha elegida, ordenado por el dinero en juego, con los hitos del jugador y el tiempo desde el último depósito.",
      how: "Menú Cola del día. Elija la fecha de la foto operativa; use el Panel y los informes para analizar semanas, meses o intervalos personalizados.",
      steps: [
        "Elija la fecha y abra la Cola del día: la lista se ordena por el valor en juego de cada jugador.",
        "Revise el registro, el primer y último depósito y los días sin depositar según la zona horaria de la casa.",
        "Haga clic en el jugador para abrir la ficha y ver por qué está en la cola.",
        "Hable con él por WhatsApp u ofrézcale un bono.",
        "Si es necesario, use Reasignar para pasar al jugador a otro agente.",
        "Al final del día, revise lo que sobró y lo que se volvió depósito.",
      ],
      tips: ["Con la división automática activada, cada agente ve solo su parte.", "Los VIP ignoran la automatización y aparecen en la cola para contacto humano.", "Combine la cola con el informe diario para cerrar el ciclo de seguimiento."],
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
    es: {
      why: "La capa de dinero muestra dónde entra el dinero, dónde se fuga y qué jugadores sostienen la casa, para decidir con números en lugar de intuición.",
      how: "Menú Dinero y sus pestañas.",
      steps: [
        "Concentración: vea cuánto de los ingresos viene de pocos jugadores. Alta concentración es riesgo.",
        "Salud del bono: revise cuánto bono se dio, se cumplió (rollover) y cuánto se volvió pérdida.",
        "Pagos: compare las pasarelas de pago y vea dónde los depósitos fallan o quedan pendientes.",
        "Retiros: siga solicitudes, plazos y picos de retiro.",
        "Cohorte: vea la retención (D1, D7, D30) por mes de registro. Juego responsable y Alertas cierran el análisis.",
      ],
      tips: ["Un depósito pendiente por mucho tiempo suele indicar un problema en la pasarela, no en el jugador.", "Compare cohortes de campañas distintas para ver cuál trae jugadores que se quedan.", "Los valores aparecen en la moneda de la casa y, donde se indica, en la moneda base de la empresa."],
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
    es: {
      why: "El informe diario resume ayer en pocos números, con la variación sobre el día anterior y un texto listo para pegar en el grupo de la dirección. Quien no abre el panel todos los días igual se mantiene al tanto.",
      how: "Menú Informe diario.",
      steps: [
        "Abra el informe y elija la casa o todas.",
        "Lea los números de ayer y las variaciones.",
        "Haga clic en copiar para tomar el texto listo y enviarlo por WhatsApp o correo.",
        "En Suscripciones, elija el horario (en la zona horaria del destinatario) y quién recibe.",
        "Consulte el historial para comparar días anteriores.",
      ],
      tips: ["El informe se genera todos los días a la hora elegida y queda guardado en el historial.", "La suscripción respeta la zona horaria del destinatario.", "En chino, los valores grandes aparecen en 万."],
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
    es: {
      why: "Equipos y colas organizan quién atiende a quién; la vista previa de comisión muestra, en el mes, cuánto gana cada agente según la regla de su propio equipo (el 提成 chino). Eso motiva y evita discusiones al cierre.",
      how: "Menús Equipos y Comisión del equipo.",
      steps: [
        "En Equipos, cree el equipo de Conversión (quienes aún no depositaron) y el de Retención (quienes ya depositan).",
        "Agregue los agentes y, si quiere, active la división automática de los jugadores.",
        "Defina la regla de comisión de cada equipo (por primer depósito, por valor depositado, escalonada, etc.).",
        "En Comisión del equipo, vea la vista previa mensual por agente.",
        "Al cierre, apruebe los valores y libere el pago.",
      ],
      tips: ["La vista previa usa los mismos hechos de los extractos: si cambia la regla, cambia el valor.", "El agente ve solo su propia comisión; quien tiene permiso de aprobación ve a todos.", "Revise las reglas antes de que empiece el mes, no a la mitad."],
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
    es: {
      why: "Cada persona del equipo debe tener su propio acceso y ver solo lo que necesita. La verificación en 2 pasos (2FA) protege la cuenta del dueño y de los administradores, que manejan dinero y datos de jugadores.",
      how: "Menú Usuarios y Configuración > Seguridad.",
      steps: [
        "En Usuarios, haga clic en Nuevo usuario, indique nombre y correo, elija el rol (admin, gerente, agente, etc.) y las casas que la persona puede ver.",
        "Entregue la contraseña temporal; la persona deberá cambiarla en el primer acceso.",
        "En Configuración > Seguridad, active el 2FA en su cuenta leyendo el código QR con una aplicación de autenticación.",
        "Guarde los códigos de recuperación en un lugar seguro.",
        "Después de activar el suyo, puede exigir 2FA a todos los administradores.",
      ],
      tips: ["Dé a cada persona el rol más pequeño que resuelva su trabajo.", "Desactive (no borre) a quien salió de la empresa: el historial se conserva.", "Solo el dueño desactiva la exigencia de 2FA, para que nadie quede bloqueado por error."],
    },
  },

  "real-profit": {
    "pt-BR": {
      why: "O GGR engana: depois de bônus, royalty dos jogos, taxas de pagamento, imposto e comissões, muito jogador \"lucrativo\" dá prejuízo. O Lucro real mostra o que sobra de verdade, por jogador, casa, país e jogo.",
      how: "Abra Lucro real no menu. Escolha o período e o país, veja a cascata do GGR até o lucro e use o controle deslizante para simular mover jogadores para jogos sem royalty. Os custos ficam em Configurações > Custos.",
      steps: [
        "Em Configurações > Custos, confira o royalty de cada provedor, as taxas de pagamento (% + fixo) e o imposto de cada país (com vigência e mínimo mensal).",
        "Peça à casa para enviar o by_game no resumo diário (contrato v1.1); sem ele, o royalty usa a taxa padrão.",
        "Em Lucro real, leia os cartões e o gráfico de cascata; alterne \"Com royalty / Sem royalty\" para ver quanto o royalty pesa.",
        "Arraste \"Mover X% para jogos sem royalty\" para ver o ganho por mês de empurrar o jogo para os jogos do criador do CAIYUAN.",
        "Na lista \"Jogadores que dão prejuízo\", marque quem quiser e aplique a tag sem_bonus para as réguas pularem essas pessoas.",
      ],
      tips: [
        "Priorizar um provedor é decisão sua: o painel só destaca; nada é trocado sozinho.",
        "Depois de mudar um custo, use \"Aplicar ao histórico\" para recalcular os últimos 90 dias.",
        "Nas réguas, a condição \"lucro real 30d\" pula quem está no prejuízo.",
      ],
    },
    en: {
      why: "GGR is misleading: after bonuses, game royalties, payment fees, tax and commissions, many \"profitable\" players actually lose you money. Real profit shows what is truly left, per player, brand, country and game.",
      how: "Open Real profit in the menu. Pick the period and country, read the waterfall from GGR to profit and use the slider to simulate moving play to royalty-free games. Costs live under Settings > Costs.",
      steps: [
        "Under Settings > Costs, check each provider's royalty, payment fees (% + fixed) and each country's tax (with validity dates and monthly minimum).",
        "Ask the brand to send by_game in the daily summary (contract v1.1); without it royalty uses the default rate.",
        "In Real profit, read the cards and the waterfall chart; toggle \"With royalty / Without royalty\" to see how much royalty weighs.",
        "Drag \"Move X% to royalty-free games\" to see the monthly gain from shifting play to the CAIYUAN creator's games.",
        "In the \"Players that lose you money\" list, tick who you want and apply the sem_bonus tag so flows skip them.",
      ],
      tips: [
        "Prioritizing a provider is your call: the panel only highlights it; nothing is switched automatically.",
        "After changing a cost, use \"Apply to history\" to recalculate the last 90 days.",
        "In flows, the \"real profit 30d\" condition skips players who are at a loss.",
      ],
    },
    "zh-CN": {
      why: "GGR 会误导:扣掉红利、游戏版税、支付手续费、税费和佣金后,很多「赚钱」的会员其实在亏钱。真实利润按会员、站点、国家和游戏显示真正剩下的钱。",
      how: "在菜单中打开「真实利润」。选择周期和国家,查看从 GGR 到利润的瀑布图,并用滑块模拟把投注转到零版税游戏。成本在「设置 > 成本」中维护。",
      steps: [
        "在「设置 > 成本」中核对每个服务商的版税、支付手续费(百分比+固定)以及各国税费(含有效期和每月最低额)。",
        "请站点在每日汇总中发送 by_game(合同 v1.1);否则版税按默认费率计算。",
        "在「真实利润」中查看卡片和瀑布图;切换「含版税 / 不含版税」,看版税占多大比重。",
        "拖动「转移 X% 到零版税游戏」,查看转到 CAIYUAN 创始人游戏后每月的增收。",
        "在「亏损会员」列表中勾选对象并打上 sem_bonus 标签,让自动化流程跳过他们。",
      ],
      tips: [
        "是否优先某个服务商由您决定:面板只做突出显示,不会自动切换。",
        "修改成本后,点击「应用到历史」重算最近 90 天。",
        "在自动化流程中,「30天真实利润」条件可以跳过亏损会员。",
      ],
    },
    es: {
      why: "El GGR engaña: después de bonos, regalías de los juegos, comisiones de pago, impuestos y comisiones, muchos jugadores \"rentables\" dan pérdida. La Ganancia real muestra lo que realmente queda, por jugador, casa, país y juego.",
      how: "Abra Ganancia real en el menú. Elija el período y el país, vea la cascada del GGR a la ganancia y use el control deslizante para simular mover jugadores a juegos sin regalías. Los costos están en Configuración > Costos.",
      steps: [
        "En Configuración > Costos, revise las regalías de cada proveedor, las comisiones de pago (% + fijo) y el impuesto de cada país (con vigencia y mínimo mensual).",
        "Pida a la casa que envíe by_game en el resumen diario (contrato v1.1); sin él, las regalías usan la tarifa estándar.",
        "En Ganancia real, lea las tarjetas y el gráfico de cascada; alterne \"Con regalías / Sin regalías\" para ver cuánto pesan las regalías.",
        "Arrastre \"Mover X% a juegos sin regalías\" para ver la ganancia mensual de empujar el juego hacia los juegos del creador de CAIYUAN.",
        "En la lista \"Jugadores que dan pérdida\", marque a quien quiera y aplique la etiqueta sem_bonus para que los flujos omitan a esas personas.",
      ],
      tips: ["Priorizar un proveedor es decisión suya: el panel solo destaca; nada se cambia solo.", "Después de cambiar un costo, use \"Aplicar al historial\" para recalcular los últimos 90 días.", "En los flujos, la condición \"ganancia real 30d\" omite a quien está en pérdida."],
    },
  },
  "ngr-waterfall": {
    "pt-BR": { why: "A cascata reúne GGR, NGR e os principais custos para explicar o lucro líquido com dados do próprio ledger e do Financeiro.", how: "Abra Lucro real, escolha período e país e selecione uma barra para consultar os lançamentos de origem.", steps: ["Confira os custos configurados antes de interpretar os valores.", "Leia o GGR, bônus e NGR; depois percorra imposto, taxas, royalties, comissões, chargebacks, mensagens, IA e folha.", "Clique em cada degrau para ver a consulta e a origem dos lançamentos.", "Compare com o período imediatamente anterior e com a meta mensal disponível.", "Configure a frequência, o idioma e os canais dos relatórios enviados."], tips: ["Mensagens e folha usam os lançamentos de competência do Financeiro.", "O WhatsApp e o Telegram precisam estar vinculados ao seu usuário; o e-mail usa o endereço da conta.", "Baixe CSV ou use Imprimir > Salvar como PDF no navegador."] },
    en: { why: "The waterfall combines GGR, NGR and the main costs to explain net profit using the profit ledger and Finance records.", how: "Open Real profit, choose a period and country, then select a bar to inspect source entries.", steps: ["Check configured costs before interpreting the figures.", "Read GGR, bonuses and NGR, then tax, fees, royalties, commissions, chargebacks, messaging, AI and payroll.", "Select each step to see its query and source entries.", "Compare it with the immediately previous period and the available monthly target.", "Configure delivery frequency, language and channels."], tips: ["Messaging and payroll use Finance competence entries.", "WhatsApp and Telegram must be linked to your user; email uses your account address.", "Download CSV or use Print > Save as PDF in your browser."] },
    "zh-CN": { why: "瀑布图汇总 GGR、NGR 和主要成本，使用利润台账与财务记录说明净利润。", how: "打开「真实利润」，选择周期和国家，再点击柱形查看来源记录。", steps: ["解读数字前先确认已配置的成本。", "依次查看 GGR、红利、NGR，以及税费、手续费、版税、佣金、拒付、消息、AI 和工资。", "点击各阶段查看查询和来源记录。", "与紧邻的上一期间和可用的月度目标比较。", "配置报告发送频率、语言和渠道。"], tips: ["消息与工资采用财务模块的应计记录。", "WhatsApp 和 Telegram 必须关联到您的用户；电子邮件使用账户邮箱。", "下载 CSV，或在浏览器中选择打印并另存为 PDF。"] },
    es: { why: "La cascada reúne GGR, NGR y los costos principales para explicar la ganancia neta con datos del ledger de ganancias y Finanzas.", how: "Abra Ganancia real, elija un período y país y seleccione una barra para consultar los asientos de origen.", steps: ["Revise los costos configurados antes de interpretar las cifras.", "Lea GGR, bonos y NGR; luego impuestos, pagos, regalías, comisiones, contracargos, mensajes, IA y nómina.", "Seleccione cada paso para ver su consulta y los asientos de origen.", "Compare con el período inmediatamente anterior y con la meta mensual disponible.", "Configure la frecuencia, el idioma y los canales de envío."], tips: ["Mensajes y nómina usan asientos de competencia de Finanzas.", "WhatsApp y Telegram deben estar vinculados a su usuario; el correo usa la dirección de su cuenta.", "Descargue CSV o use Imprimir > Guardar como PDF en el navegador."] },
  },
  "license-updates": {
    "pt-BR": {
      why: "A licença vitalícia inclui todos os módulos e casas sem limite. Todas as atualizações futuras são grátis; o script faz backup, verifica a saúde e volta sozinho se algo der errado.",
      how: "Abra Atualizações no menu do painel e execute infra/update.sh no servidor.",
      steps: [
        "Em Configurações > Licença, copie o ID da instalação e envie ao vendedor para receber o arquivo de licença.",
        "Carregue o arquivo de licença (ou cole o conteúdo). Sem licença, o sistema roda em modo demonstração ou de teste.",
        "Abra Atualizações no menu para ver a versão e ler as novidades. Todas as atualizações futuras são grátis.",
        "Na tela Atualizações, copie e rode no servidor: ./infra/update.sh --git.",
        "O script faz backup, aplica, migra, reinicia e verifica. Se falhar, restaura sozinho. Para desfazer depois: ./infra/update.sh --rollback",
      ],
      tips: [
        "Rode antes com --dry-run para só conferir o pacote.",
        "Os backups ficam na pasta backups/ do servidor: copie-os também para fora dele.",
        "Leia docs/ATUALIZACAO.md para o passo a passo completo e a restauração manual.",
      ],
    },
    en: {
      why: "The lifetime license includes every module and unlimited brands. All future updates are free; the script backs up, checks health and rolls back by itself if anything goes wrong.",
      how: "Open Updates from the panel menu, then run infra/update.sh on the server.",
      steps: [
        "In Settings > License, copy the installation ID and send it to the vendor to receive the license file.",
        "Load the license file (or paste its content). Without a license the system runs in demo or trial mode.",
        "Open Updates from the menu to see the installed version and read what is new. All future updates are free.",
        "On the Updates screen, copy and run this command on the server: ./infra/update.sh --git.",
        "The script backs up, applies, migrates, restarts and checks. If it fails it restores by itself. To undo later: ./infra/update.sh --rollback",
      ],
      tips: [
        "Run with --dry-run first to only check the package.",
        "Backups live in the server's backups/ folder: copy them off the server too.",
        "Read docs/en/UPDATING.md for the full steps and manual restore.",
      ],
    },
    "zh-CN": {
      why: "终身许可证包含全部模块，站点数量不限。未来更新永久免费；脚本会备份、检查健康状态，失败时自动回滚。",
      how: "从面板菜单打开“更新”，然后在服务器上运行 infra/update.sh。",
      steps: [
        "在 设置 > 授权 中复制安装 ID，发给卖方以获取许可证文件。",
        "上传授权文件(或粘贴其内容)。没有授权时,系统以演示或试用模式运行。",
        "从菜单打开“更新”查看已安装版本和版本说明。未来更新均免费。",
        "在“更新”页面复制命令，并在服务器上运行：./infra/update.sh --git。",
        "脚本会自动备份、应用、迁移、重启并检查;失败时自动恢复。之后如需撤销:./infra/update.sh --rollback",
      ],
      tips: [
        "可先加 --dry-run 参数,仅检查更新包而不做任何更改。",
        "备份保存在服务器的 backups/ 文件夹中,请同时复制一份到服务器之外。",
        "完整步骤和手动恢复请阅读 docs/zh/UPDATING.md。",
      ],
    },
    es: {
      why: "La licencia vitalicia incluye todos los módulos y casas ilimitadas. Todas las futuras actualizaciones son gratis; el script crea una copia de seguridad, comprueba la salud y revierte solo si algo falla.",
      how: "Abra Actualizaciones en el menú del panel y ejecute infra/update.sh en el servidor.",
      steps: [
        "En Configuración > Licencia, copie el ID de la instalación y envíelo al vendedor para recibir el archivo de licencia.",
        "Cargue el archivo de licencia (o pegue el contenido). Sin licencia, el sistema corre en modo demostración o de prueba.",
        "Abra Actualizaciones en el menú para ver la versión instalada y las novedades. Todas las futuras actualizaciones son gratis.",
        "En la pantalla Actualizaciones, copie y ejecute en el servidor: ./infra/update.sh --git.",
        "El script hace respaldo, aplica, migra, reinicia y verifica. Si falla, restaura solo. Para deshacer después: ./infra/update.sh --rollback",
      ],
      tips: ["Ejecute antes con --dry-run para solo revisar el paquete.", "Los respaldos quedan en la carpeta backups/ del servidor: cópielos también fuera de él.", "Lea docs/es/ACTUALIZACION.md para el paso a paso completo y la restauración manual."],
    },
  },
  "ai-token-balance": {
    "pt-BR": {
      "why": "Acompanhe o saldo estimado e receba um aviso antes que as chamadas de IA parem.",
      "how": "Configurações > IA, com acesso de dono ou administrador.",
      "steps": [
        "Selecione Tokens do vendedor se o instalador habilitou a opção. Informe o modelo e a sua chave. Use uma chave de demonstração na gravação.",
        "Informe o total disponível, incluindo o bônus de compra quando aplicável. O CRM apresenta uma estimativa baseada no consumo registrado. Ajuste os avisos de 20 e 10 por cento e salve.",
        "Clique em Testar e confira o consumo por função, modelo, casa e dia. Se o saldo acabar, novas chamadas de IA ficam suspensas. O saldo não altera a aprovação de ações.",
        "Recarregar tokens abre o contato do suporte. Depois da recarga com o vendedor, informe o novo total disponível no CRM."
      ],
      "tips": [
        "Recarregar tokens abre o contato do suporte. Depois da recarga com o vendedor, informe o novo total disponível no CRM."
      ]
    },
    "en": {
      "why": "Track your estimated balance and get a warning before AI requests stop.",
      "how": "Settings > AI, with owner or admin access.",
      "steps": [
        "Select Vendor tokens if your installer enabled the option. Enter your model and key. Use a demo key in the recording.",
        "Enter the available total, including the purchase bonus when applicable. The CRM estimates the balance from recorded usage. Adjust the 20 and 10 percent alerts and save.",
        "Click Test and check usage by function, model, operation and day. If the balance runs out, new AI requests pause. The balance does not change action approvals.",
        "Top up tokens opens the support contact. After topping up with the vendor, enter the new available total in the CRM."
      ],
      "tips": [
        "Top up tokens opens the support contact. After topping up with the vendor, enter the new available total in the CRM."
      ]
    },
    "zh-CN": {
      "why": "查看估算余额，在 AI 请求停止前收到提醒。",
      "how": "使用所有者或管理员账户打开设置 > AI。",
      "steps": [
        "如果安装时启用了供应商令牌，请选择该选项。输入模型和密钥，录制时使用演示密钥。",
        "输入可用总额；如果有购买赠送额度，也计入总额。CRM 根据已记录的用量估算余额。调整 20% 和 10% 的提醒阈值并保存。",
        "点击测试，按功能、模型、站点和日期查看用量。余额用完后，新 AI 请求将暂停。余额设置不影响操作审批。",
        "点击充值令牌可打开支持联系方式。通过供应商充值后，在 CRM 中填写新的可用总额。"
      ],
      "tips": [
        "点击充值令牌可打开支持联系方式。通过供应商充值后，在 CRM 中填写新的可用总额。"
      ]
    },
    "es": {
      "why": "Consulte el saldo estimado y reciba un aviso antes de que se detengan las solicitudes de IA.",
      "how": "Configuración > IA, con acceso de propietario o administrador.",
      "steps": [
        "Seleccione Tokens del vendedor si el instalador habilitó la opción. Introduzca el modelo y su clave. Use una clave de demostración al grabar.",
        "Introduzca el total disponible, incluido el bono de compra cuando corresponda. El CRM estima el saldo con el consumo registrado. Ajuste los avisos del 20 y del 10 por ciento y guarde.",
        "Pulse Probar y consulte el consumo por función, modelo, casa y día. Si se agota el saldo, se suspenden las nuevas solicitudes de IA. El saldo no cambia la aprobación de acciones.",
        "Recargar tokens abre el contacto de soporte. Después de recargar con el vendedor, introduzca el nuevo total disponible en el CRM."
      ],
      "tips": [
        "Recargar tokens abre el contacto de soporte. Después de recargar con el vendedor, introduzca el nuevo total disponible en el CRM."
      ]
    }
  },
  "ai-agent-creator": {
    "pt-BR": {
      "why": "Crie agentes para cada casa e controle quais ferramentas e limites cada um usa.",
      "how": "Configurações > IA > Agentes de IA.",
      "steps": [
        "Com permissão de configurações, escolha Criar agente. Configure o provedor e a chave de demonstração em IA antes de executar.",
        "Escolha a função, o modelo, os idiomas e as casas. Ajuste a autonomia e os tetos diário e mensal. Salve e confira a nova versão.",
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Create agents for each operation and control their tools and limits.",
      "how": "Settings > AI > AI agents.",
      "steps": [
        "With settings permission, choose Create agent. Configure the provider and demo key in AI before running it.",
        "Choose the function, model, languages and operations. Set autonomy and daily and monthly caps. Save and check the new version.",
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "为每个站点创建智能体，并管理它们的工具和用量上限。",
      "how": "设置 > AI > AI 智能体。",
      "steps": [
        "使用拥有设置权限的账户点击创建智能体。运行前在 AI 设置中配置服务商和演示密钥。",
        "选择功能、模型、语言和站点。设置自主程度以及每日和每月上限，保存后查看新版本。",
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ],
      "tips": [
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Cree agentes para cada casa y controle las herramientas y límites de cada uno.",
      "how": "Configuración > IA > Agentes de IA.",
      "steps": [
        "Con permiso de configuración, elija Crear agente. Configure el proveedor y la clave de demostración en IA antes de ejecutarlo.",
        "Elija la función, el modelo, los idiomas y las casas. Ajuste la autonomía y los límites diario y mensual. Guarde y compruebe la nueva versión.",
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-attendant-copilot": {
    "pt-BR": {
      "why": "Leia o resumo, identifique o assunto e revise uma resposta sugerida na conversa.",
      "how": "Abra uma conversa de demonstração na caixa de entrada.",
      "steps": [
        "Configure um copiloto ativo para a casa e o idioma da conversa. A função usa o provedor configurado e consome tokens.",
        "Com permissão de responder, escolha o copiloto e gere o resumo. Em Aprovação humana, leve a sugestão à caixa de resposta, revise e mostre o botão Enviar. Use somente a conversa fictícia.",
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Read a summary, identify the topic and review a suggested reply in the conversation.",
      "how": "Open a demo conversation in the inbox.",
      "steps": [
        "Enable a copilot for the operation and conversation language. It uses the configured provider and consumes tokens.",
        "With reply permission, choose the copilot and generate a summary. In Human approval mode, move the draft into the reply box, review it and show Send. Use only the fictional conversation.",
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "在会话中阅读摘要、识别主题并审核建议回复。",
      "how": "在收件箱中打开演示会话。",
      "steps": [
        "为会话所属站点和语言启用客服助手。该功能使用已配置的服务商并消耗令牌。",
        "使用有回复权限的账户选择客服助手并生成摘要。人工批准模式下，将建议放入回复框，审核后展示发送按钮。请仅使用虚构会话。",
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ],
      "tips": [
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Lea el resumen, identifique el tema y revise una respuesta sugerida en la conversación.",
      "how": "Abra una conversación de demostración en la bandeja de entrada.",
      "steps": [
        "Active un copiloto para la casa y el idioma de la conversación. Usa el proveedor configurado y consume tokens.",
        "Con permiso para responder, elija el copiloto y genere el resumen. En Aprobación humana, pase la sugerencia al cuadro de respuesta, revísela y muestre Enviar. Use solo la conversación ficticia.",
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-support-agent": {
    "pt-BR": {
      "why": "Use respostas aprovadas da casa para dúvidas frequentes e encaminhe exceções para a equipe.",
      "how": "Configurações > IA > Agentes de IA.",
      "steps": [
        "Com permissão de configurações, crie um artigo para a casa e o idioma desejados. Revise o conteúdo e marque Aprovado para o atendimento.",
        "Selecione o agente de suporte ativo. Mostre uma pergunta coberta pelo artigo e revise a sugestão. Mostre também uma pergunta sem artigo, que volta para a fila humana.",
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Confira o consumo no painel de IA. Se faltar saldo ou o agente atingir o teto, ajuste o limite autorizado ou abra Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Use approved answers for common questions and route exceptions to your team.",
      "how": "Settings > AI > AI agents.",
      "steps": [
        "With settings permission, create an article for the intended operation and language. Review the content and select Approved for support.",
        "Select the enabled support agent. Show a question covered by the article and review the suggestion. Then show an uncovered question routed to the human queue.",
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in the AI panel. If the balance or agent cap blocks the request, adjust the authorized cap or open Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "使用站点已批准的内容解答常见问题，并将例外转交团队。",
      "how": "设置 > AI > AI 智能体。",
      "steps": [
        "使用有设置权限的账户为指定站点和语言创建文章。审核内容后，勾选已批准用于客服。",
        "选择已启用的客服智能体。展示文章能解答的问题并审核建议，再展示转交人工队列的未覆盖问题。",
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ],
      "tips": [
        "在 AI 面板查看用量。如果余额不足或达到智能体上限，请调整授权上限，或点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Use respuestas aprobadas para preguntas frecuentes y derive las excepciones al equipo.",
      "how": "Configuración > IA > Agentes de IA.",
      "steps": [
        "Con permiso de configuración, cree un artículo para la casa y el idioma deseados. Revise el contenido y marque Aprobado para atención.",
        "Seleccione el agente de soporte activo. Muestre una pregunta cubierta por el artículo y revise la sugerencia. Luego muestre una pregunta sin artículo que vuelve a la cola humana.",
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Consulte el consumo en el panel de IA. Si falta saldo o se alcanza el límite del agente, ajuste el límite autorizado o abra Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-owner-analyst": {
    "pt-BR": {
      "why": "Compare depósitos confirmados com o período anterior.",
      "how": "Compare depósitos confirmados com o período anterior.",
      "steps": [
        "Com permissão de configurações, crie o agente Analista do dono para a casa de demonstração. Selecione o idioma e defina os tetos de tokens.",
        "Selecione uma casa e gere a análise de sete dias completos. Confira as datas, a moeda e a fonte. As sugestões ficam no painel para o gestor avaliar.",
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ],
      "tips": [
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ]
    },
    "en": {
      "why": "Compare confirmed deposits with the prior period.",
      "how": "Compare confirmed deposits with the prior period.",
      "steps": [
        "With settings permission, create the Owner analyst agent for the demo operation. Select the language and set token caps.",
        "Select an operation and analyze seven full days. Check the dates, currency and source. Suggestions stay on the dashboard for the manager to review.",
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ],
      "tips": [
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ]
    },
    "zh-CN": {
      "why": "将已确认充值与上一期间比较。",
      "how": "将已确认充值与上一期间比较。",
      "steps": [
        "使用有设置权限的账户为演示站点创建所有者分析助手。选择语言并设定令牌上限。",
        "选择站点并分析七个完整日。核对日期、币种和来源。建议保留在面板中供管理人员审核。",
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ],
      "tips": [
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ]
    },
    "es": {
      "why": "Compare los depósitos confirmados con el período anterior.",
      "how": "Compare los depósitos confirmados con el período anterior.",
      "steps": [
        "Con permiso de configuración, cree el agente Analista del propietario para la casa de demostración. Seleccione el idioma y fije los límites de tokens.",
        "Seleccione una casa y analice siete días completos. Compruebe fechas, moneda y fuente. Las sugerencias quedan en el panel para que las revise el gestor.",
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ],
      "tips": [
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ]
    }
  },
  "ai-influencer-analyst": {
    "pt-BR": {
      "why": "Revise o desempenho e a comissão por parceiro.",
      "how": "Revise o desempenho e a comissão por parceiro.",
      "steps": [
        "Com permissão de configurações, crie o agente Analista de influenciadores para a casa de demonstração. Selecione o idioma e defina os tetos de tokens.",
        "Abra a ficha de um parceiro fictício, escolha o mês e gere a análise. Mostre os cadastros, os depositantes, a comissão e o extrato disponível. Nenhum pagamento é executado.",
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ],
      "tips": [
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ]
    },
    "en": {
      "why": "Review performance and commission by partner.",
      "how": "Review performance and commission by partner.",
      "steps": [
        "With settings permission, create the Influencer analyst agent for the demo operation. Select the language and set token caps.",
        "Open a fictional partner profile, choose the month and generate the analysis. Show registrations, depositors, commission and the available statement. The analysis performs no payments.",
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ],
      "tips": [
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ]
    },
    "zh-CN": {
      "why": "按推广伙伴查看成效和佣金。",
      "how": "按推广伙伴查看成效和佣金。",
      "steps": [
        "使用有设置权限的账户为演示站点创建推广伙伴分析助手。选择语言并设定令牌上限。",
        "打开虚构推广伙伴资料，选择月份并生成分析。展示注册、充值会员、佣金和可用对账单。分析不会执行付款。",
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ],
      "tips": [
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ]
    },
    "es": {
      "why": "Revise el rendimiento y la comisión por socio.",
      "how": "Revise el rendimiento y la comisión por socio.",
      "steps": [
        "Con permiso de configuración, cree el agente Analista de influenciadores para la casa de demostración. Seleccione el idioma y fije los límites de tokens.",
        "Abra la ficha de un socio ficticio, elija el mes y genere el análisis. Muestre registros, depositantes, comisión y el extracto disponible. El análisis no ejecuta pagos.",
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ],
      "tips": [
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ]
    }
  },
  "ai-setup-assistant": {
    "pt-BR": {
      "why": "Consulte o guia da versão instalada enquanto conecta a casa.",
      "how": "Consulte o guia da versão instalada enquanto conecta a casa.",
      "steps": [
        "Com permissão de configurações, crie o agente Assistente de configuração para a casa de demonstração. Selecione o idioma e defina os tetos de tokens.",
        "Abra o assistente como dono ou admin, vá a Conexão e pergunte como confirmar o primeiro evento. Confira o contador e abra o contrato citado.",
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ],
      "tips": [
        "A análise usa tokens. Confira o saldo e o consumo em Configurações > IA. Recarregar tokens abre o contato de suporte."
      ]
    },
    "en": {
      "why": "Consult the installed version's guide while connecting the operation.",
      "how": "Consult the installed version's guide while connecting the operation.",
      "steps": [
        "With settings permission, create the Setup assistant agent for the demo operation. Select the language and set token caps.",
        "Open the wizard as owner or admin, go to Connection and ask how to confirm the first event. Check the counter and open the cited contract.",
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ],
      "tips": [
        "The analysis uses tokens. Check balance and usage in Settings > AI. Top up tokens opens the support contact."
      ]
    },
    "zh-CN": {
      "why": "连接站点时查阅当前安装版本的指南。",
      "how": "连接站点时查阅当前安装版本的指南。",
      "steps": [
        "使用有设置权限的账户为演示站点创建配置助手。选择语言并设定令牌上限。",
        "以所有者或管理员身份打开向导，进入连接步骤并询问如何确认第一条事件。查看计数并打开引用的协议。",
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ],
      "tips": [
        "分析会消耗令牌。在设置 > AI 中查看余额与用量。点击充值令牌可联系支持。"
      ]
    },
    "es": {
      "why": "Consulte la guía de la versión instalada mientras conecta la casa.",
      "how": "Consulte la guía de la versión instalada mientras conecta la casa.",
      "steps": [
        "Con permiso de configuración, cree el agente Asistente de configuración para la casa de demostración. Seleccione el idioma y fije los límites de tokens.",
        "Abra el asistente como propietario o administrador, vaya a Conexión y pregunte cómo confirmar el primer evento. Compruebe el contador y abra el contrato citado.",
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ],
      "tips": [
        "El análisis usa tokens. Consulte saldo y consumo en Configuración > IA. Recargar tokens abre el contacto de soporte."
      ]
    }
  },
  "ai-campaign-agent": {
    "pt-BR": {
      "why": "Gere e aprove textos por canal e idioma.",
      "how": "Gere e aprove textos por canal e idioma.",
      "steps": [
        "Com permissão de configurações, ative o agente para a casa de teste e selecione os canais e idiomas.",
        "Abra uma campanha fictícia, selecione e-mail e descreva a mensagem. Mostre as variantes e aprove a versão. O envio continua sujeito às regras do canal e consentimento.",
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Generate and approve copy by channel and language.",
      "how": "Generate and approve copy by channel and language.",
      "steps": [
        "With settings permission, enable the agent for the demo operation and select channels and languages.",
        "Open a fictional campaign, select email and describe the message. Show the variants and approve that version. Sending follows channel and consent rules.",
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "按渠道和语言生成并批准文案。",
      "how": "按渠道和语言生成并批准文案。",
      "steps": [
        "使用有设置权限的账户为测试站点启用智能体，选择渠道和语言。",
        "打开虚构营销活动，选择邮件并描述消息。展示各语言文案并批准版本。发送仍须遵守渠道和同意规则。",
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ],
      "tips": [
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Genere y apruebe textos por canal e idioma.",
      "how": "Genere y apruebe textos por canal e idioma.",
      "steps": [
        "Con permiso de configuración, active el agente para la casa de prueba y seleccione canales e idiomas.",
        "Abra una campaña ficticia, seleccione correo y describa el mensaje. Muestre las variantes y apruebe la versión. El envío sigue las reglas de canal y consentimiento.",
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-supervisor": {
    "pt-BR": {
      why: "Acompanhe a atividade dos agentes, gerencie a pausa geral e veja um resumo no relatório diário do Chefe no bolso.",
      how: "Use o Supervisor em Configurações > IA para revisar cada agente, consumo, falhas e aprovações.",
      steps: [
        "Abra Configurações > IA > Supervisor e revise consumo hoje e no mês, custo estimado, falhas recentes e última atividade por agente.",
        "Use Pausar todos os agentes durante uma investigação. A ação é auditada e bloqueia novas chamadas dos agentes; reative quando a revisão terminar.",
        "Usuários com permissão de gerenciar configurações veem no relatório diário do Chefe no bolso o estado dos agentes, tokens usados hoje e aprovações pendentes."
      ],
      tips: ["O escopo do relatório segue as casas que o usuário pode acessar. A pausa dos agentes não bloqueia as funções diretas de IA do dono."]
    },
    en: {
      why: "Monitor agent activity, manage the global pause and see a summary in the Pocket Boss daily report.",
      how: "Use the Supervisor in Settings > AI to review each agent, usage, failures and approvals.",
      steps: [
        "Open Settings > AI > Supervisor and review usage today and this month, estimated cost, recent failures and last activity per agent.",
        "Pause all agents during an investigation. The action is audited and blocks new agent calls; resume when the review is complete.",
        "Users who can manage settings see agent status, tokens used today and pending approvals in the Pocket Boss daily report."
      ],
      tips: ["The report follows the brands the user can access. Pausing agents does not block direct AI tools used by the owner."]
    },
    "zh-CN": {
      why: "查看智能体活动，管理全局暂停，并在 Chefe no bolso 日报中查看摘要。",
      how: "在设置 > AI 的总管中查看各智能体、用量、失败和待批准事项。",
      steps: [
        "打开设置 > AI > 总管，查看每个智能体今日及本月用量、估算费用、近期失败和最近活动。",
        "调查问题时可暂停所有智能体。此操作会留下审计记录并阻止新的智能体调用；审核完成后再恢复。",
        "有权管理设置的用户可在 Chefe no bolso 日报中查看智能体状态、今日 Tokens 用量和待批准事项。"
      ],
      tips: ["报告遵循用户可访问的站点范围。暂停智能体不会阻止所有者直接使用 AI 功能。"]
    },
    es: {
      why: "Supervise la actividad de los agentes, gestione la pausa general y vea un resumen en el informe diario de Chefe no bolso.",
      how: "Use el Supervisor en Configuración > IA para revisar cada agente, consumo, fallos y aprobaciones.",
      steps: [
        "Abra Configuración > IA > Supervisor y revise el consumo de hoy y del mes, el costo estimado, los fallos recientes y la última actividad por agente.",
        "Pause todos los agentes durante una investigación. La acción queda auditada y bloquea nuevas llamadas; reanude cuando termine la revisión.",
        "Los usuarios que pueden gestionar la configuración ven el estado de los agentes, los tokens usados hoy y las aprobaciones pendientes en el informe diario de Chefe no bolso."
      ],
      tips: ["El informe respeta las casas a las que puede acceder cada usuario. La pausa de agentes no bloquea las funciones de IA directas del propietario."]
    }
  },
  "ai-ready-agents": {
    "pt-BR": {
      why: "Ative os agentes da casa com uma configuração de IA compartilhada e limites visíveis.",
      how: "Configure a chave, valide texto e imagem separadamente e instale os agentes de fábrica.",
      steps: [
        "Em Configurações > IA, use uma única chave no modo Tokens do vendedor; sem VENDOR_AI_BASE_URL, configure seu provedor BYOK.",
        "Salve e clique em Testar. Confira os resultados de texto e imagem individualmente.",
        "Em Agentes de IA, escolha a casa e crie os agentes prontos. Eles começam em Aprovar; revise respostas-modelo do Suporte antes de aprová-las.",
        "Confira tetos e custo diário estimado por agente nesta etapa do onboarding e veja o consumo em Configurações > IA."
      ],
      tips: ["Uma falha no teste de imagem não impede o uso dos agentes de texto; resolva o endpoint de imagem antes de gerar artes."]
    },
    en: {
      why: "Activate the brand agents with shared AI settings and visible caps.",
      how: "Configure the key, validate text and images separately, and install the factory agents.",
      steps: [
        "In Settings > AI, use one key in Seller tokens mode; without VENDOR_AI_BASE_URL, configure your BYOK provider.",
        "Save and choose Test. Check the text and image results separately.",
        "In AI agents, choose the brand and create the ready-made agents. They start in Approve mode; review Support sample answers before approving them.",
        "Review caps and estimated daily cost per agent in this onboarding step, then check usage in Settings > AI."
      ],
      tips: ["An image test failure does not prevent text agents from working; fix the image endpoint before generating artwork."]
    },
    "zh-CN": {
      why: "使用共享 AI 配置和清晰的用量上限启用站点智能体。",
      how: "配置密钥，分别验证文本和图像，然后安装预置智能体。",
      steps: [
        "在设置 > AI 的卖家 Tokens 模式中使用一把密钥；未配置 VENDOR_AI_BASE_URL 时，请设置自己的 BYOK 服务商。",
        "保存后点击测试，分别查看文本和图像结果。",
        "在 AI 智能体中选择站点并创建预置项。智能体默认处于批准模式；客服示例答复需先审核再批准。",
        "在引导流程此步骤查看各智能体的用量上限和每日估算费用，然后在设置 > AI 中查看用量。"
      ],
      tips: ["图像测试失败不会影响文本智能体；生成图像前请先修复图像接口。"]
    },
    es: {
      why: "Active los agentes de la casa con una configuración de IA compartida y límites visibles.",
      how: "Configure la clave, valide texto e imágenes por separado e instale los agentes de fábrica.",
      steps: [
        "En Configuración > IA, use una sola clave en modo Tokens del vendedor; sin VENDOR_AI_BASE_URL, configure su proveedor BYOK.",
        "Guarde y pulse Probar. Revise por separado los resultados de texto e imagen.",
        "En Agentes de IA, elija la casa y cree los agentes listos. Empiezan en modo Aprobar; revise las respuestas de ejemplo de Soporte antes de aprobarlas.",
        "Consulte los límites y el costo diario estimado por agente en este paso del asistente y luego revise el consumo en Configuración > IA."
      ],
      tips: ["Un fallo en la prueba de imagen no impide usar los agentes de texto; corrija el endpoint de imagen antes de generar diseños."]
    }
  },
  "ai-image-agent": {
    "pt-BR": {
      "why": "Gere e revise imagens da identidade da casa.",
      "how": "Gere e revise imagens da identidade da casa.",
      "steps": [
        "Como dono, informe as cores e carregue um logotipo PNG de demonstração. Configure um agente de imagens com provedor compatível e modelo de revisão visual.",
        "Escolha pop-up e a proporção nove por dezesseis. Peça uma arte abstrata e confira a imagem liberada. Abra o editor de campanha e selecione a arte da biblioteca para e-mail ou pop-up.",
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Generate and review images using the operation's branding.",
      "how": "Generate and review images using the operation's branding.",
      "steps": [
        "As owner, enter colors and upload a demo PNG logo. Configure an image agent with a compatible provider and a model that can review images.",
        "Choose Pop-up and the nine-by-sixteen ratio. Request abstract artwork and inspect the cleared image. Open the campaign editor and select the asset for email or pop-up.",
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "生成并审核符合站点标识的图像。",
      "how": "生成并审核符合站点标识的图像。",
      "steps": [
        "以所有者身份输入颜色并上传演示 PNG 标志。使用兼容服务商和支持视觉审核的模型配置图像智能体。",
        "选择弹窗和九比十六比例。请求抽象图案并查看审核通过的图像。在活动编辑器中选择媒体库图片，用于邮件或弹窗。",
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ],
      "tips": [
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Genere y revise imágenes con la identidad de la casa.",
      "how": "Genere y revise imágenes con la identidad de la casa.",
      "steps": [
        "Como propietario, indique los colores y cargue un logotipo PNG de demostración. Configure el agente con proveedor compatible y modelo de revisión visual.",
        "Elija ventana emergente y proporción nueve por dieciséis. Solicite una imagen abstracta y revise la imagen aprobada. Abra el editor y seleccione la imagen para correo o ventana emergente.",
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-operations-agent": {
    "pt-BR": {
      "why": "Verifique filas, transações pendentes e atrasos de integração.",
      "how": "Verifique filas, transações pendentes e atrasos de integração.",
      "steps": [
        "Ative um agente de operação para a casa de teste. Selecione Aprovação humana para registrar tarefas de revisão interna.",
        "Na Fila do dia, selecione a casa e revise a operação. Mostre uma pendência fictícia e a tarefa registrada. O agente apenas encaminha a revisão e não movimenta dinheiro.",
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ],
      "tips": [
        "Veja o consumo em Configurações > IA depois da demonstração. Se o saldo acabar, use Recarregar tokens para falar com o suporte."
      ]
    },
    "en": {
      "why": "Check queues, pending transactions and integration delays.",
      "how": "Check queues, pending transactions and integration delays.",
      "steps": [
        "Enable an operations agent for the demo operation. Select Human approval to log internal review tasks.",
        "In the daily queue, select the operation and run the review. Show a fictional pending issue and the resulting task. The agent routes issues for review and does not move money.",
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ],
      "tips": [
        "Check usage in Settings > AI after the demo. If you run out, use Top up tokens to contact support."
      ]
    },
    "zh-CN": {
      "why": "检查队列、待处理交易与集成延迟。",
      "how": "检查队列、待处理交易与集成延迟。",
      "steps": [
        "为测试站点启用运营智能体。选择人工批准以记录内部审核任务。",
        "在每日队列选择站点并运行检查。展示虚构待办事项与相应任务。智能体只安排审核，不会划转资金。",
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ],
      "tips": [
        "演示后在设置 > AI 中查看用量。余额耗尽时，点击充值令牌联系支持。"
      ]
    },
    "es": {
      "why": "Revise colas, transacciones pendientes y retrasos de integración.",
      "how": "Revise colas, transacciones pendientes y retrasos de integración.",
      "steps": [
        "Active un agente de operaciones para la casa de prueba. Seleccione Aprobación humana para registrar tareas de revisión interna.",
        "En la cola diaria, seleccione la casa y revise la operación. Muestre una incidencia ficticia y la tarea registrada. El agente deriva la revisión y no mueve dinero.",
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ],
      "tips": [
        "Revise el consumo en Configuración > IA después de la demostración. Si se agota el saldo, use Recargar tokens para contactar con soporte."
      ]
    }
  },
  "ai-agent": {
    "pt-BR": {
      why: "A IA resume o dia, responde perguntas sobre os seus números e escreve mensagens em vários idiomas. Você usa a sua própria chave, então paga direto ao provedor e controla o gasto.",
      how: "Abra Configurações > IA, escolha o provedor, cole a chave, defina o limite mensal e o nível de autonomia.",
      steps: [
        "Escolha Anthropic, OpenAI ou compatível com OpenAI (informe a URL base) e digite o modelo.",
        "Cole a chave e salve. Ela é guardada criptografada e só os 4 últimos caracteres aparecem.",
        "Defina o limite mensal estimado e a autonomia: sugerir, aprovar (padrão) ou piloto com limite diário.",
        "Clique em Testar. Depois use o Gerente do dia no início, Pergunte aos dados e Escrever com IA no editor.",
        "Sem chave, o botão \"Quero comprar créditos de IA\" abre o contato de suporte.",
      ],
      tips: [
        "Nada vai ao jogador sem a sua aprovação, exceto no modo piloto e dentro do limite diário.",
        "A IA nunca recebe telefone nem e-mail, só códigos anônimos de jogadores.",
        "As regras de jogo responsável valem sempre: sem urgência falsa, sem promessa de ganho, sem foco em quem está perdendo.",
      ],
    },
    en: {
      why: "AI summarizes the day, answers questions about your numbers and writes messages in several languages. You use your own key, so you pay the provider directly and control spending.",
      how: "Open Settings > AI, pick the provider, paste the key, set the monthly cap and the autonomy level.",
      steps: [
        "Choose Anthropic, OpenAI or OpenAI-compatible (enter the base URL) and type the model.",
        "Paste the key and save. It is stored encrypted and only the last 4 characters are shown.",
        "Set the estimated monthly cap and autonomy: suggest, approve (default) or pilot with a daily cap.",
        "Click Test. Then use the Daily manager at the start, Ask your data and Write with AI in the editor.",
        "With no key, the \"I want to buy AI credits\" button opens the support contact.",
      ],
      tips: [
        "Nothing reaches a player without your approval, except in pilot mode and within the daily cap.",
        "The AI never receives phone numbers or emails, only anonymous player codes.",
        "Responsible-gaming rules always apply: no false urgency, no win promises, no targeting players who are losing.",
      ],
    },
    "zh-CN": {
      why: "AI 可总结当天情况、回答关于数据的问题,并用多种语言撰写消息。使用您自己的密钥,直接向服务商付费并自行控制费用。",
      how: "打开「设置 > AI」,选择服务商,粘贴密钥,设置月度上限和自主程度。",
      steps: [
        "选择 Anthropic、OpenAI 或兼容 OpenAI 的服务(填写基础网址),并输入模型名称。",
        "粘贴密钥并保存。密钥加密保存,仅显示最后 4 位。",
        "设置预估月度上限和自主程度:仅建议、需批准(默认)或带每日上限的自动驾驶。",
        "点击「测试」。然后使用首页的每日经理、数据问答,以及编辑器中的「用 AI 撰写」。",
        "没有密钥时,「我想购买 AI 额度」按钮会打开客服联系方式。",
      ],
      tips: [
        "未经您批准,任何内容都不会发给会员,自动驾驶模式且在每日上限内除外。",
        "AI 不会收到手机号或邮箱,只会收到匿名的会员代号。",
        "负责任博彩规则始终生效:不制造虚假紧迫感、不承诺赢钱、不针对正在亏损的会员。",
      ],
    },
    es: {
      why: "La IA resume el día, responde preguntas sobre sus números y escribe mensajes en varios idiomas. Usted usa su propia clave, así que paga directo al proveedor y controla el gasto.",
      how: "Abra Configuración > IA, elija el proveedor, pegue la clave, defina el límite mensual y el nivel de autonomía.",
      steps: [
        "Elija Anthropic, OpenAI o compatible con OpenAI (indique la URL base) y escriba el modelo.",
        "Pegue la clave y guarde. Se guarda cifrada y solo aparecen los últimos 4 caracteres.",
        "Defina el límite mensual estimado y la autonomía: sugerir, aprobar (estándar) o piloto con límite diario.",
        "Haga clic en Probar. Luego use el Gerente del día al inicio, Pregunte a los datos y Escribir con IA en el editor.",
        "Sin clave, el botón \"Quiero comprar créditos de IA\" abre el contacto de soporte.",
      ],
      tips: ["Nada llega al jugador sin su aprobación, salvo en modo piloto y dentro del límite diario.", "La IA nunca recibe teléfono ni correo, solo códigos anónimos de jugadores.", "Las reglas de juego responsable valen siempre: sin urgencia falsa, sin promesa de ganancias, sin enfocarse en quien está perdiendo."],
    },
  },
  sms: {
    "pt-BR": {
      why: "O SMS alcança quem não usa WhatsApp ou e-mail. Você usa o seu próprio provedor e vê o custo estimado antes de enviar.",
      how: "Abra Canais, aba SMS, escolha Twilio, Vonage ou HTTP próprio, cole as credenciais e preencha a tabela de custo por país.",
      steps: [
        "Escolha o provedor e informe as credenciais (guardadas criptografadas).",
        "No HTTP próprio, informe URL, método, cabeçalhos, corpo com '{to}' e '{text}' e o caminho de sucesso.",
        "Preencha o custo por segmento de cada país. O sistema conta segmentos (GSM-7 ou UCS-2) e estima o gasto.",
        "Configure o webhook assinado de recibos de entrega no painel do provedor.",
        "Em campanhas e réguas, inclua SMS e confirme a estimativa antes de enviar.",
      ],
      tips: [
        "Quem responder PARAR ou STOP entra na lista de bloqueio e nunca mais recebe SMS.",
        "Horário silencioso e limite diário valem também para SMS.",
        "Acentos e emojis fazem a mensagem usar UCS-2 (70 caracteres por segmento) e custar mais.",
      ],
    },
    en: {
      why: "SMS reaches players who do not use WhatsApp or email. You use your own provider and see the estimated cost before sending.",
      how: "Open Channels, SMS tab, pick Twilio, Vonage or your own HTTP gateway, paste the credentials and fill in the per-country cost table.",
      steps: [
        "Pick the provider and enter the credentials (stored encrypted).",
        "For a custom HTTP gateway, set the URL, method, headers, a body with '{to}' and '{text}', and the success path.",
        "Fill in the cost per segment for each country. The system counts segments (GSM-7 or UCS-2) and estimates spend.",
        "Set the signed delivery-receipt webhook in your provider's dashboard.",
        "In campaigns and flows, include SMS and confirm the estimate before sending.",
      ],
      tips: [
        "Anyone who replies STOP goes on the block list and never receives SMS again.",
        "Quiet hours and the daily cap also apply to SMS.",
        "Accents and emojis switch the message to UCS-2 (70 characters per segment) and cost more.",
      ],
    },
    "zh-CN": {
      why: "短信可触达不使用 WhatsApp 或邮箱的会员。使用您自己的服务商,发送前即可看到预估费用。",
      how: "打开「渠道」的 SMS 标签,选择 Twilio、Vonage 或自有 HTTP 网关,填入凭证并填写各国费用表。",
      steps: [
        "选择服务商并填写凭证(加密保存)。",
        "自有 HTTP 网关需填写网址、方法、请求头、含 '{to}' 与 '{text}' 的请求体,以及成功判断路径。",
        "填写各国每条分段的费用。系统会统计分段(GSM-7 或 UCS-2)并预估花费。",
        "在服务商后台配置带签名的送达回执回调地址。",
        "在活动和流程中加入短信,并在发送前确认费用预估。",
      ],
      tips: [
        "回复 STOP 或「退订」的会员会进入屏蔽名单,不再收到短信。",
        "静默时段和每日上限同样适用于短信。",
        "带重音字符或表情的内容会使用 UCS-2(每段 70 字符),费用更高。",
      ],
    },
    es: {
      why: "El SMS llega a quien no usa WhatsApp ni correo. Usted usa su propio proveedor y ve el costo estimado antes de enviar.",
      how: "Abra Canales, pestaña SMS, elija Twilio, Vonage o HTTP propio, pegue las credenciales y complete la tabla de costo por país.",
      steps: [
        "Elija el proveedor e indique las credenciales (se guardan cifradas).",
        "En HTTP propio, indique URL, método, encabezados, cuerpo con '{to}' y '{text}' y la ruta de éxito.",
        "Complete el costo por segmento de cada país. El sistema cuenta segmentos (GSM-7 o UCS-2) y estima el gasto.",
        "Configure el webhook firmado de recibos de entrega en el panel del proveedor.",
        "En campañas y flujos, incluya SMS y confirme la estimación antes de enviar.",
      ],
      tips: ["Quien responda PARAR o STOP entra en la lista de bloqueo y nunca más recibe SMS.", "El horario silencioso y el límite diario valen también para SMS.", "Los acentos y emojis hacen que el mensaje use UCS-2 (70 caracteres por segmento) y cueste más."],
    },
  },
  "next-best-action": {
    "pt-BR": {
      why: "A próxima melhor ação usa a Prova de lucro e grupos de controle para estimar o lucro incremental de uma mensagem, oferta ou ligação VIP, já descontando o custo. Não fazer nada também é uma opção válida.",
      how: "Abra a recomendação no perfil do jogador ou na Fila do dia. Confira o motivo em linguagem simples, o lucro incremental esperado e o custo, depois encaminhe a proposta para aprovação humana.",
      steps: ["Abra a recomendação no perfil ou na Fila do dia.", "Leia o motivo, o incremental esperado e o custo; considere a incerteza e a base da Prova de lucro.", "Escolha uma ação se fizer sentido ou mantenha não fazer nada, especialmente quando o incremental esperado for negativo.", "Envie a proposta para aprovação humana; a recomendação não dispara mensagens nem concede ofertas."],
      tips: ["Jogadores autoexcluídos ou em risco não recebem recomendações de ação.", "A estimativa compara resultados com grupos de controle e não garante resultado futuro.", "Jogo responsável vem primeiro; não use a recomendação para incentivar mais atividade de jogo."],
    },
    en: {
      why: "Next best action uses Profit proof and control groups to estimate the incremental profit of a message, offer, or VIP call after subtracting its cost. Doing nothing is also a valid option.",
      how: "Open the recommendation in the player profile or Daily queue. Review the plain-language reason, expected incremental profit, and cost, then submit the proposal for human approval.",
      steps: ["Open the recommendation in the profile or Daily queue.", "Read the reason, expected incremental profit, and cost; consider uncertainty and the Profit proof basis.", "Choose an action if it makes sense, or keep no action selected, especially when expected incremental profit is negative.", "Submit the proposal for human approval; the recommendation does not send messages or grant offers."],
      tips: ["Self-excluded or at-risk players receive no action recommendations.", "The estimate compares results with control groups and does not guarantee future results.", "Responsible gaming comes first; do not use a recommendation to encourage more gambling activity."],
    },
    "zh-CN": {
      why: "下一最佳行动使用「利润验证」和对照组，估算消息、优惠或 VIP 回访的增量利润，并扣除成本。不采取行动也是有效选项。",
      how: "在会员档案或今日待办中打开建议。查看简单明了的原因、预期增量利润和成本，然后将提案提交人工审批。",
      steps: ["在档案或今日待办中打开建议。", "阅读原因、预期增量利润和成本，并考虑估算的不确定性及「利润验证」依据。", "合适时再选择行动；也可以不采取行动，尤其是预期增量利润为负时。", "将提案提交人工审批；建议不会自行发送消息或发放优惠。"],
      tips: ["自我排除或被判定为有风险的会员不会收到行动建议。", "估算通过对照组比较结果，不保证未来结果。", "负责任博彩优先；不要利用建议鼓励增加博彩活动。"],
    },
    es: {
      why: "La próxima mejor acción usa la Prueba de ganancia y grupos de control para estimar la ganancia incremental de un mensaje, una oferta o una llamada VIP, descontando su costo. No hacer nada también es una opción válida.",
      how: "Abra la recomendación en el perfil del jugador o en la Cola del día. Revise el motivo en lenguaje sencillo, la ganancia incremental esperada y el costo; después envíe la propuesta a aprobación humana.",
      steps: ["Abra la recomendación en el perfil o en la Cola del día.", "Lea el motivo, la ganancia incremental esperada y el costo; considere la incertidumbre y la base de la Prueba de ganancia.", "Elija una acción si tiene sentido o mantenga la opción de no actuar, especialmente si la ganancia incremental esperada es negativa.", "Envíe la propuesta a aprobación humana; la recomendación no envía mensajes ni concede ofertas."],
      tips: ["Los jugadores autoexcluidos o en riesgo no reciben recomendaciones de acción.", "La estimación compara resultados con grupos de control y no garantiza resultados futuros.", "El juego responsable es lo primero; no use una recomendación para fomentar más actividad de juego."],
    },
  },
  "profit-proof": {
    "pt-BR": {
      why: "Bônus que só parece lucrativo custa caro. A Prova de lucro compara quem recebeu a automação com um grupo de controle sorteado e mostra o lucro incremental real, com intervalo de confiança válido para olhar todo dia.",
      how: "Abra Prova de lucro no menu. Cada régua e campanha mostra o estado: aprendendo, provado lucro, sem prova ou prejuízo provado. Com prejuízo provado e amostra mínima, a automação é pausada sozinha e você é avisado.",
      steps: [
        "Em Configurações da própria página, defina o controle global (padrão 5%, de 0 a 20%) e o controle por automação (padrão 10%, mínimo 2%).",
        "Defina o orçamento mensal de bônus, o retorno mínimo e os mínimos de dias e jogadores por braço.",
        "Acompanhe a tabela: lucro incremental por jogador com intervalo, custo de bônus e retorno.",
        "Se uma automação for pausada pelo piloto, veja o registro e use Desfazer para reativar.",
        "Em campanhas com variantes de oferta, o piloto realoca o tráfego todo dia (Thompson sampling) mantendo exploração mínima de 5%.",
        "Quando uma automação estiver com \"provado lucro\", use \"Levar para outras casas\": escolha as casas, veja a prévia (idioma, moeda do bônus, teto da casa, canais) e crie os rascunhos. Cada cópia mede de novo, com holdout próprio.",
      ],
      tips: [
        "O controle global nunca recebe bônus automático e é fixo por jogador.",
        "Antes de qualquer modelo, o jogo responsável bloqueia autoexcluídos, risco de dano e gatilhos de perda.",
        "Depois de Desfazer, o piloto não pausa a mesma automação por 14 dias.",
      ],
    },
    en: {
      why: "A bonus that merely looks profitable is expensive. Profit proof compares who received the automation against a randomized control group and shows the real incremental profit, with a confidence interval that is valid to check every day.",
      how: "Open Profit proof in the menu. Each flow and campaign shows its state: learning, profit proven, no proof or loss proven. With a proven loss and the minimum sample, the automation is paused by itself and you are notified.",
      steps: [
        "In the page's Settings, set the global holdout (default 5%, 0 to 20%) and the control per automation (default 10%, minimum 2%).",
        "Set the monthly bonus budget, the minimum return and the minimum days and players per arm.",
        "Read the table: incremental profit per player with interval, bonus cost and return.",
        "If the autopilot pauses an automation, check the log and use Undo to reactivate it.",
        "In campaigns with offer variants, the autopilot reallocates traffic daily (Thompson sampling) keeping at least 5% exploration.",
        "When an automation is \"profit proven\", use \"Take to other brands\": pick the brands, check the preview (language, bonus currency, brand cap, channels) and create the drafts. Each copy is measured again with its own holdout.",
      ],
      tips: [
        "The global holdout never receives automatic bonuses and is fixed per player.",
        "Before any model, responsible gaming blocks self-excluded players, harm risk and loss triggers.",
        "After Undo, the autopilot will not pause the same automation for 14 days.",
      ],
    },
    "zh-CN": {
      why: "看起来盈利的红利其实很贵。利润验证把收到自动化的玩家与随机对照组比较，显示真实的增量利润，置信区间可每天查看而不失效。",
      how: "在菜单中打开「利润验证」。每个流程和活动显示状态：学习中、已证明盈利、无证据、已证明亏损。证明亏损且样本达标时，自动化会被自动暂停并通知您。",
      steps: [
        "在本页设置中设定全局对照组（默认 5%，0 到 20%）和每个自动化的对照组（默认 10%，最低 2%）。",
        "设定每月红利预算、最低回报以及每组最少天数和玩家数。",
        "查看表格：每位玩家的增量利润及区间、红利成本和回报。",
        "若自动驾驶暂停了某个自动化，查看记录并用「撤销」重新启用。",
        "对有优惠变体的活动，自动驾驶每天重新分配流量（汤普森采样），并保持至少 5% 探索。",
        "当某个自动化达到「已证明盈利」时,点击「复制到其他站点」:选择站点,查看预览(语言、红利币种、站点上限、渠道)并创建草稿。每个副本使用自己的对照组重新测量。",
      ],
      tips: [
        "全局对照组永不接收自动红利，且按玩家固定。",
        "在任何模型之前，负责任博彩会拦截自我排除、伤害风险和因亏损触发的玩家。",
        "撤销后，自动驾驶 14 天内不会再次暂停同一自动化。",
      ],
    },
    es: {
      why: "Un bono que solo parece rentable sale caro. La Prueba de ganancia compara a quienes recibieron la automatización con un grupo de control sorteado y muestra la ganancia incremental real, con un intervalo de confianza válido para mirar todos los días.",
      how: "Abra Prueba de ganancia en el menú. Cada flujo y campaña muestra el estado: aprendiendo, ganancia probada, sin prueba o pérdida probada. Con pérdida probada y muestra mínima, la automatización se pausa sola y usted recibe un aviso.",
      steps: [
        "En Configuración de la propia página, defina el control global (estándar 5%, de 0 a 20%) y el control por automatización (estándar 10%, mínimo 2%).",
        "Defina el presupuesto mensual de bonos, el retorno mínimo y los mínimos de días y jugadores por brazo.",
        "Siga la tabla: ganancia incremental por jugador con intervalo, costo de bono y retorno.",
        "Si el piloto pausa una automatización, vea el registro y use Deshacer para reactivarla.",
        "En campañas con variantes de oferta, el piloto reasigna el tráfico todos los días (Thompson sampling) manteniendo una exploración mínima de 5%.",
        "Cuando una automatización esté con \"ganancia probada\", use \"Llevar a otras casas\": elija las casas, vea la vista previa (idioma, moneda del bono, tope de la casa, canales) y cree los borradores. Cada copia mide de nuevo, con su propio holdout.",
      ],
      tips: ["El control global nunca recibe bono automático y es fijo por jugador.", "Antes de cualquier modelo, el juego responsable bloquea a autoexcluidos, riesgo de daño y disparadores de pérdida.", "Después de Deshacer, el piloto no pausa la misma automatización por 14 días."],
    },
  },

  "profit-by-game": {
    "pt-BR": {
      why: "Nem todo jogo deixa o mesmo lucro: o royalty muda por provedor. Lucro por jogo mostra, por jogo e provedor, quanto foi apostado, o GGR, o royalty, o lucro real e o RTP configurado, com o selo \"Jogo do criador do CAIYUAN\".",
      how: "Abra Lucro por jogo no menu. Em cada casa você liga ou desliga \"Priorizar jogos sem royalty\" e ajusta a tolerância de RTP (padrão 0,5 p.p.). A recomendação de jogo para o jogador usa a afinidade (jogos, provedor, categoria, popularidade); a margem só desempata entre jogos de RTP equivalente.",
      steps: [
        "Cadastre os jogos, o RTP e a categoria em Configurações > Custos, e envie o by_game no resumo diário.",
        "Em Lucro por jogo, leia as tabelas de provedores e jogos (stake, GGR, royalty, lucro real, RTP).",
        "Ligue \"Priorizar jogos sem royalty\" na casa que quiser; desligado, só a afinidade do jogador decide.",
        "Use {jogo_recomendado} em mensagens, réguas e campanhas: o texto sai com o RTP, por exemplo \"Fortune Tiger (RTP 96.8%)\".",
        "No site, o site-sdk traz o ranking pelo endpoint public/site/games/recommended para a vitrine ou o pop-up.",
        "Siga o link para o Lucro real e simule quanto ganha migrando X% para jogos sem royalty.",
      ],
      tips: [
        "Regra dura: a margem nunca coloca na frente um jogo com RTP menor que o de uma alternativa equivalente.",
        "Quem está autoexcluído, é menor de idade ou está com trava de risco não recebe recomendação.",
        "O jogador vê o RTP e o selo do jogo do criador; o royalty nunca aparece para ele.",
      ],
    },
    en: {
      why: "Not every game leaves the same profit: royalty changes by provider. Profit by game shows, per game and provider, the stake, GGR, royalty, real profit and configured RTP, with the \"CAIYUAN creator game\" badge.",
      how: "Open Profit by game in the menu. Per brand you switch \"Prioritize royalty-free games\" on or off and set the RTP tolerance (default 0.5 p.p.). The game recommendation for a player uses affinity (games, provider, category, popularity); margin only breaks ties between games with equivalent RTP.",
      steps: [
        "Register games, RTP and category under Settings > Costs, and send by_game in the daily summary.",
        "In Profit by game, read the provider and game tables (stake, GGR, royalty, real profit, RTP).",
        "Turn on \"Prioritize royalty-free games\" for the brands you want; when off, only the player's affinity decides.",
        "Use {jogo_recomendado} in messages, flows and campaigns: the text comes out with the RTP, e.g. \"Fortune Tiger (RTP 96.8%)\".",
        "On the site, the site-sdk gets the ranking from public/site/games/recommended for the showcase or pop-up.",
        "Follow the link to Real profit and simulate the gain from moving X% to royalty-free games.",
      ],
      tips: [
        "Hard rule: margin never puts a game ahead of an equivalent alternative with higher RTP.",
        "Self-excluded players, minors and players under a risk lock get no recommendation.",
        "The player sees the RTP and the creator-game badge; royalty is never shown to them.",
      ],
    },
    "zh-CN": {
      why: "并非每个游戏利润相同:版税因服务商而异。「按游戏利润」按游戏和服务商显示投注额、GGR、版税、真实利润和已配置的 RTP,并带有「CAIYUAN 创始人游戏」标识。",
      how: "在菜单中打开「按游戏利润」。按站点开关「优先零版税游戏」并设置 RTP 容差(默认 0.5 个百分点)。给会员的游戏推荐按偏好(游戏、服务商、类别、热度)排序;利润率只在 RTP 相当的游戏之间作为平局依据。",
      steps: [
        "在「设置 > 成本」中登记游戏、RTP 和类别,并在每日汇总中发送 by_game。",
        "在「按游戏利润」中查看服务商和游戏表(投注额、GGR、版税、真实利润、RTP)。",
        "为所需站点开启「优先零版税游戏」;关闭时只按会员偏好排序。",
        "在消息、自动化流程和活动中使用 {jogo_recomendado}:文案会带上 RTP,例如「Fortune Tiger (RTP 96.8%)」。",
        "在站点上,site-sdk 通过 public/site/games/recommended 获取排序,用于橱窗或弹窗。",
        "点击链接进入「真实利润」,模拟转移 X% 到零版税游戏能多赚多少。",
      ],
      tips: [
        "硬规则:利润率绝不会把 RTP 更低的游戏排在 RTP 相当的更高者前面。",
        "已自我排除、未成年或处于风险锁定的会员不会收到推荐。",
        "会员能看到 RTP 和创始人游戏标识;版税绝不会向其显示。",
      ],
    },
    es: {
      why: "No todos los juegos dejan la misma ganancia: las regalías cambian según el proveedor. Ganancia por juego muestra, por juego y proveedor, cuánto se apostó, el GGR, las regalías, la ganancia real y el RTP configurado, con el sello \"Juego del creador de CAIYUAN\".",
      how: "Abra Ganancia por juego en el menú. En cada casa usted activa o desactiva \"Priorizar juegos sin regalías\" y ajusta la tolerancia de RTP (estándar 0,5 p. p.). La recomendación de juego para el jugador usa la afinidad (juegos, proveedor, categoría, popularidad); el margen solo desempata entre juegos de RTP equivalente.",
      steps: [
        "Registre los juegos, el RTP y la categoría en Configuración > Costos, y envíe by_game en el resumen diario.",
        "En Ganancia por juego, lea las tablas de proveedores y juegos (stake, GGR, regalías, ganancia real, RTP).",
        "Active \"Priorizar juegos sin regalías\" en la casa que quiera; desactivado, solo decide la afinidad del jugador.",
        "Use {jogo_recomendado} en mensajes, flujos y campañas: el texto sale con el RTP, por ejemplo \"Fortune Tiger (RTP 96.8%)\".",
        "En el sitio, el site-sdk trae el ranking por el endpoint public/site/games/recommended para la vitrina o el pop-up.",
        "Siga el enlace a Ganancia real y simule cuánto gana migrando X% a juegos sin regalías.",
      ],
      tips: ["Regla dura: el margen nunca pone adelante a un juego con RTP menor que el de una alternativa equivalente.", "Quien está autoexcluido, es menor de edad o tiene bloqueo de riesgo no recibe recomendación.", "El jugador ve el RTP y el sello del juego del creador; las regalías nunca aparecen para él."],
    },
  },

  "wasted-bonus": {
    "pt-BR": {
      why: "Parte do bônus vai para quem compraria de qualquer jeito. Este relatório mede, por segmento, o lucro incremental e mostra em dinheiro quanto foi desperdiçado.",
      how: "Abra Bônus desperdiçado. Cada segmento (temperatura × faixa de valor × país) é classificado: persuadível, compraria igual, não responde, reage mal ou sem dados suficientes.",
      steps: [
        "Veja o cartão com o dinheiro que foi para quem compraria igual.",
        "Confira a tabela: custo de bônus, lucro incremental com intervalo e classe de cada segmento.",
        "Clique em Parar bônus para estes segmentos (ou em um segmento) para criar regras de supressão.",
        "Edite ou desligue regras na lista; tudo pode ser desfeito no registro do piloto.",
      ],
      tips: ["Segmentos com amostra pequena ficam como sem dados suficientes: nada é parado sem prova.", "O filtro de jogo responsável vale sempre, com ou sem regra."],
    },
    en: {
      why: "Part of the bonus goes to people who would buy anyway. This report measures incremental profit per segment and shows in money how much was wasted.",
      how: "Open Wasted bonus. Each segment (temperature × value band × country) is classified: persuadable, would buy anyway, no response, reacts badly or not enough data.",
      steps: [
        "Read the card with the money that went to people who would buy anyway.",
        "Check the table: bonus cost, incremental profit with interval and each segment's class.",
        "Click Stop bonus for these segments (or for one segment) to create suppression rules.",
        "Edit or turn off rules in the list; everything can be undone in the autopilot log.",
      ],
      tips: ["Segments with a small sample stay as not enough data: nothing is stopped without proof.", "The responsible gaming filter always applies, with or without a rule."],
    },
    "zh-CN": {
      why: "一部分红利发给了本来就会消费的人。本报告按细分衡量增量利润，并以金额显示浪费了多少。",
      how: "打开「浪费红利」。每个细分（温度 × 价值段 × 国家）被分类：可说服、本来就会买、无反应、反应负面或数据不足。",
      steps: [
        "查看显示发给本来就会买的人的金额的卡片。",
        "查看表格：红利成本、带区间的增量利润以及每个细分的类别。",
        "点击「对这些细分停发红利」（或单个细分）以创建抑制规则。",
        "在列表中编辑或关闭规则；一切都可在自动驾驶记录中撤销。",
      ],
      tips: ["样本小的细分保持「数据不足」：没有证据不会停发。", "负责任博彩过滤始终生效，无论是否有规则。"],
    },
    es: {
      why: "Parte del bono va a quien compraría de todos modos. Este informe mide, por segmento, la ganancia incremental y muestra en dinero cuánto se desperdició.",
      how: "Abra Bono desperdiciado. Cada segmento (temperatura × rango de valor × país) se clasifica: persuadible, compraría igual, no responde, reacciona mal o sin datos suficientes.",
      steps: [
        "Vea la tarjeta con el dinero que fue a quien compraría igual.",
        "Revise la tabla: costo de bono, ganancia incremental con intervalo y clase de cada segmento.",
        "Haga clic en Detener bonos para estos segmentos (o en un segmento) para crear reglas de supresión.",
        "Edite o desactive reglas en la lista; todo se puede deshacer en el registro del piloto.",
      ],
      tips: ["Los segmentos con muestra pequeña quedan como sin datos suficientes: nada se detiene sin prueba.", "El filtro de juego responsable vale siempre, con o sin regla."],
    },
  },

  "free-rounds": {
    "pt-BR": {
      why: "Rodadas grátis em jogos do criador não pagam taxa de provedor, então custam menos que as mesmas rodadas em jogo de terceiro.",
      how: "Em Bônus, crie um bônus do tipo Rodadas grátis, escolha o jogo, o número de rodadas e o valor por rodada. A tela mostra o custo esperado e a economia contra um jogo de terceiro.",
      steps: [
        "Em Configurações > Custos, cadastre o jogo com o RTP (50% a 99,9%) e a taxa de rodada grátis do provedor (0 para jogos do criador).",
        "Em Bônus, escolha o tipo Rodadas grátis e o jogo; jogos do criador aparecem com ★ se a prioridade estiver ligada.",
        "Confira: custo esperado = rodadas × valor × RTP + rodadas × valor × taxa do provedor.",
        "Cadastre a URL da plataforma da casa para receber a ação assinada conceder_rodadas_gratis (veja o contrato de ações de saída).",
      ],
      tips: ["Cada concessão tem chave de idempotência: reenvios não duplicam as rodadas.", "A prioridade dos jogos do criador é transparente e você liga ou desliga."],
    },
    en: {
      why: "Free rounds on creator games pay no provider fee, so they cost less than the same rounds on a third-party game.",
      how: "Under Bonuses, create a Free rounds bonus, pick the game, number of rounds and value per round. The screen shows the expected cost and the saving against a third-party game.",
      steps: [
        "Under Settings > Costs, register the game with its RTP (50% to 99.9%) and the provider's free-round fee (0 for creator games).",
        "Under Bonuses, pick the Free rounds type and the game; creator games show ★ when priority is on.",
        "Check: expected cost = rounds × value × RTP + rounds × value × provider fee.",
        "Register the brand platform URL to receive the signed conceder_rodadas_gratis action (see the outbound actions contract).",
      ],
      tips: ["Each grant has an idempotency key: retries never duplicate the rounds.", "Creator-game priority is transparent and you can turn it on or off."],
    },
    "zh-CN": {
      why: "创作者游戏的免费轮次不收供应商费用，因此比第三方游戏的相同轮次成本更低。",
      how: "在「红利」中创建「免费轮次」类型红利，选择游戏、轮数和每轮金额。页面会显示预期成本以及相对第三方游戏的节省。",
      steps: [
        "在「设置 > 成本」中登记游戏的 RTP（50% 到 99.9%）和供应商的免费轮次费用（创作者游戏为 0）。",
        "在「红利」中选择「免费轮次」类型和游戏；开启优先时创作者游戏显示 ★。",
        "核对：预期成本 = 轮数 × 金额 × RTP + 轮数 × 金额 × 供应商费用。",
        "登记站点平台 URL 以接收签名的 conceder_rodadas_gratis 动作（见出站动作合同）。",
      ],
      tips: ["每次发放都有幂等键：重试不会重复发放轮次。", "创作者游戏的优先级是透明的，可随时开关。"],
    },
    es: {
      why: "Los giros gratis en juegos del creador no pagan comisión de proveedor, así que cuestan menos que los mismos giros en un juego de terceros.",
      how: "En Bonos, cree un bono del tipo Giros gratis, elija el juego, el número de giros y el valor por giro. La pantalla muestra el costo esperado y el ahorro frente a un juego de terceros.",
      steps: [
        "En Configuración > Costos, registre el juego con el RTP (50% a 99,9%) y la comisión de giro gratis del proveedor (0 para juegos del creador).",
        "En Bonos, elija el tipo Giros gratis y el juego; los juegos del creador aparecen con ★ si la prioridad está activada.",
        "Verifique: costo esperado = giros × valor × RTP + giros × valor × comisión del proveedor.",
        "Registre la URL de la plataforma de la casa para recibir la acción firmada conceder_rodadas_gratis (vea el contrato de acciones de salida).",
      ],
      tips: ["Cada concesión tiene clave de idempotencia: los reenvíos no duplican los giros.", "La prioridad de los juegos del creador es transparente y usted la activa o desactiva."],
    },
  },
  "withdrawal-radar": {
    "pt-BR": {
      why: "Saque que não sai porque o canal ficou sem saldo derruba a confiança do jogador e o redepósito. O radar prevê, por canal, quando o saldo vai chegar ao piso e quanto recarregar para aguentar o pior caso até a próxima janela.",
      how: "Cadastre os canais da casa (PIX, e-wallet, USDT…), informe o saldo e registre as recargas. O radar só avisa e sugere: nunca segura, atrasa nem reordena saques.",
      steps: [
        "Abra o Radar de saque e clique em \"Criar canais padrão\" (ou \"Novo canal\"). Em cada canal, liste os métodos/gateways como chegam nos eventos de saque (ex.: pix, gcash).",
        "Defina o piso de alerta e informe o saldo atual. Se a plataforma enviar o evento saldo_canal, o saldo se atualiza sozinho; sem ele, o painel estima: último saldo + recargas − saques pagos.",
        "Leia o card: hora prevista de zerar (esperado e pior caso p90), saída das próximas 24 h e 7 dias e a recarga sugerida.",
        "Clique em \"Registrar recarga\" assim que recarregar o canal para o saldo estimado acompanhar.",
        "Teste cenários de estresse: +% de saques numa promoção/jackpot ou um canal fora do ar redistribuindo para os outros.",
        "Ajuste em \"Ajustes do radar\": janela do alerta, janela de recarga, semanas da média e histórico mínimo (14 dias).",
      ],
      tips: [
        "Com menos de 14 dias de histórico o canal mostra \"dados insuficientes\" e não gera alerta.",
        "Os indicadores de redepósito comparam quem foi pago no prazo e atrasado: é descritivo, não prova causa.",
        "Se vários canais cruzarem o piso juntos, use o roteamento sugerido para ver quem tem folga.",
      ],
    },
    en: {
      why: "A withdrawal that stalls because the channel ran dry hurts player trust and redeposits. The radar forecasts, per channel, when the balance will reach its floor and how much to top up to survive the worst case until the next window.",
      how: "Add the brand's channels (PIX, e-wallet, USDT…), enter the balance and log top-ups. The radar only warns and suggests: it never holds, delays or reorders withdrawals.",
      steps: [
        "Open the Withdrawal radar and click \"Create default channels\" (or \"New channel\"). For each channel, list the methods/gateways as they arrive in withdrawal events (e.g. pix, gcash).",
        "Set the alert floor and enter the current balance. If the platform sends the saldo_canal event the balance updates itself; without it the panel estimates: last balance + top-ups − paid withdrawals.",
        "Read the card: expected time to run out (expected and worst-case p90), outflow for the next 24 h and 7 days, and the suggested top-up.",
        "Click \"Log top-up\" as soon as you fund the channel so the estimate keeps up.",
        "Try stress scenarios: +% withdrawals during a promotion/jackpot, or a channel going down and spilling into the others.",
        "Tune \"Radar settings\": alert window, top-up window, moving-average weeks and minimum history (14 days).",
      ],
      tips: [
        "With under 14 days of history a channel shows \"not enough data\" and raises no alert.",
        "The redeposit indicators compare players paid on time vs late: descriptive, not proof of cause.",
        "If several channels cross the floor together, use the suggested routing to see who has room.",
      ],
    },
    "zh-CN": {
      why: "通道没钱导致提款卡住,会损害会员信任和再充值。雷达按通道预测余额何时到达警戒线,以及要充值多少才能扛住到下一窗口的最坏情况。",
      how: "添加站点的支付通道(PIX、电子钱包、USDT…),填写余额并登记充值。雷达只做提醒和建议:绝不扣留、延迟或调整提款顺序。",
      steps: [
        "打开「提款流动性雷达」,点击「创建默认通道」(或「新建通道」)。为每个通道填写与提款事件一致的方式/通道(如 pix、gcash)。",
        "设置警戒线并填写当前余额。若平台发送 saldo_canal 事件,余额会自动更新;否则面板按「最近余额 + 充值 − 已付提款」估算。",
        "查看卡片:预计耗尽时间(预期与最坏情况 p90)、未来24小时和7天的出款预测,以及建议充值额。",
        "为通道充值后,立即点击「登记充值」,让估算余额保持准确。",
        "尝试压力情景:活动/奖池期间提款增加 %,或某个通道停用并分流给其他通道。",
        "在「雷达设置」中调整:提醒时间窗、充值窗口、移动平均周数和最少历史天数(14天)。",
      ],
      tips: [
        "历史不足14天时,通道显示「数据不足」,不会产生提醒。",
        "再充值指标对比按时与超时到账的会员:仅为描述性对比,不证明因果。",
        "多个通道同时跌破警戒线时,用建议分流查看哪个通道还有余量。",
      ],
    },
    es: {
      why: "Un retiro que no sale porque el canal quedó sin saldo destruye la confianza del jugador y el redepósito. El radar prevé, por canal, cuándo el saldo llegará al piso y cuánto recargar para soportar el peor caso hasta la próxima ventana.",
      how: "Registre los canales de la casa (transferencia, e-wallet, USDT…), indique el saldo y registre las recargas. El radar solo avisa y sugiere: nunca retiene, retrasa ni reordena retiros.",
      steps: [
        "Abra el Radar de retiros y haga clic en \"Crear canales estándar\" (o \"Nuevo canal\"). En cada canal, liste los métodos/pasarelas tal como llegan en los eventos de retiro (ej.: pix, gcash).",
        "Defina el piso de alerta e indique el saldo actual. Si la plataforma envía el evento saldo_canal, el saldo se actualiza solo; sin él, el panel estima: último saldo + recargas − retiros pagados.",
        "Lea la tarjeta: hora prevista de agotarse (esperado y peor caso p90), salida de las próximas 24 h y 7 días y la recarga sugerida.",
        "Haga clic en \"Registrar recarga\" apenas recargue el canal para que el saldo estimado lo acompañe.",
        "Pruebe escenarios de estrés: +% de retiros en una promoción/jackpot o un canal fuera de servicio redistribuyendo a los demás.",
        "Ajuste en \"Ajustes del radar\": ventana de la alerta, ventana de recarga, semanas del promedio e historial mínimo (14 días).",
      ],
      tips: ["Con menos de 14 días de historial el canal muestra \"datos insuficientes\" y no genera alerta.", "Los indicadores de redepósito comparan a quien fue pagado a tiempo y atrasado: es descriptivo, no prueba causa.", "Si varios canales cruzan el piso a la vez, use el enrutamiento sugerido para ver quién tiene margen."],
    },
  },
  "money-queue": {
    "pt-BR": {
      "why": "Você não precisa caçar o que fazer. A fila lista as ações que mais valem dinheiro, com faixa de valor esperado, ordenadas por valor × confiança.",
      "how": "Abra Fila de dinheiro no menu. Cada linha tem o valor esperado e um botão: Executar (aplica na hora) ou Abrir preenchido (leva à tela certa). Sempre há confirmação e log.",
      "steps": [
        "Informe o custo da licença em Custo da licença e premissas para ver o 'se pagou N vezes'.",
        "Ajuste as porcentagens das heurísticas (baleias, saque travado, migração para jogos sem royalty).",
        "Confirme a ação; o log mostra quem fez e quando."
      ],
      "tips": [
        "Valor provado por holdout pesa mais que previsão e heurística.",
        "Se a ação sumir antes de confirmar, a fila foi atualizada: reabra."
      ]
    },
    "en": {
      "why": "You do not have to hunt for what to do. The queue lists the actions worth the most money, with an expected-value range, ranked by value × confidence.",
      "how": "Open Money queue in the menu. Each row has its expected value and a button: Run (applies now) or Open pre-filled (takes you to the right screen). There is always a confirmation and a log.",
      "steps": [
        "Enter the licence cost under Licence cost and assumptions to see 'paid for itself N times'.",
        "Adjust the heuristic percentages (whales, stalled withdrawals, moving to royalty-free games).",
        "Confirm the action; the log shows who did it and when."
      ],
      "tips": [
        "Value proven by holdout weighs more than forecasts and heuristics.",
        "If an action disappears before you confirm, the queue was refreshed: reopen it."
      ]
    },
    "zh-CN": {
      "why": "您无需自己找该做什么。队列按预期价值 × 置信度列出最值钱的行动,并给出价值区间。",
      "how": "在菜单中打开「资金行动队列」。每行都有预期价值和按钮:执行(立即生效)或打开(跳转到已预填的页面)。始终有确认和日志。",
      "steps": [
        "在「许可证成本与假设」中填写许可证成本,即可看到「已回本 N 倍」。",
        "调整经验规则的百分比(大户、提款卡住、迁移到免版税游戏)。",
        "确认操作;日志会显示谁在何时操作。"
      ],
      "tips": [
        "holdout 已证明的价值权重高于预测和经验规则。",
        "若确认前行动消失,说明队列已刷新,请重新打开。"
      ]
    },
    es: {
      why: "No necesita buscar qué hacer. La cola lista las acciones que más dinero valen, con rango de valor esperado, ordenadas por valor × confianza.",
      how: "Abra Cola de dinero en el menú. Cada fila tiene el valor esperado y un botón: Ejecutar (aplica al instante) o Abrir completado (lleva a la pantalla correcta). Siempre hay confirmación y registro.",
      steps: [
        "Indique el costo de la licencia en Costo de la licencia y supuestos para ver el 'si se pagó N veces'.",
        "Ajuste los porcentajes de las heurísticas (ballenas, retiro trabado, migración a juegos sin regalías).",
        "Confirme la acción; el registro muestra quién la hizo y cuándo.",
      ],
      tips: ["El valor probado por holdout pesa más que el pronóstico y la heurística.", "Si la acción desaparece antes de confirmar, la cola se actualizó: vuelva a abrirla."],
    },
  },
  "profit-simulator": {
    "pt-BR": {
      "why": "Enviar sem saber o resultado custa caro. O simulador mostra a faixa de lucro real incremental (p10 a p90) antes do disparo, com base no histórico da sua casa.",
      "how": "No assistente de campanha, no disparo BM e no editor de régua, clique em Simular lucro. Autoexcluídos e risco de dano ficam fora antes da conta.",
      "steps": [
        "Veja público, retornos, depósitos, custo do bônus (rodadas grátis com RTP e taxa do provedor) e custo das mensagens.",
        "Sem histórico suficiente aparece 'estimativa fraca' e vale um prior conservador, ajustável na Fila de dinheiro.",
        "Salve como prometido; depois do envio, Prova de lucro mostra prometido x entregue."
      ],
      "tips": [
        "Use controle maior para a previsão melhorar mais rápido.",
        "A faixa cobre 80% dos cenários; a prova final vem do holdout."
      ]
    },
    "en": {
      "why": "Sending blind is expensive. The simulator shows the incremental real-profit range (p10 to p90) before sending, based on your house's own history.",
      "how": "In the campaign wizard, the BM send and the journey editor, click Simulate profit. Self-excluded and harm-risk players are removed before the calculation.",
      "steps": [
        "See audience, returners, deposits, bonus cost (free rounds with RTP and provider fee) and message cost.",
        "Without enough history it shows 'weak estimate' and uses a conservative prior, adjustable in the Money queue.",
        "Save it as promised; after sending, Profit proof shows promised vs delivered."
      ],
      "tips": [
        "Use a larger control group to improve the forecast faster.",
        "The range covers 80% of scenarios; the final proof comes from the holdout."
      ]
    },
    "zh-CN": {
      "why": "盲目发送代价高昂。模拟器基于您自己站点的历史,在发送前给出增量真实利润区间(p10 至 p90)。",
      "how": "在活动向导、BM 发送和流程编辑器中点击「模拟利润」。自我排除和有伤害风险的会员在计算前先被剔除。",
      "steps": [
        "查看人群、回流、充值、红利成本(免费轮次含 RTP 与供应商费用)和消息成本。",
        "历史不足时显示「弱估计」,并使用保守先验,可在「资金行动队列」中调整。",
        "保存为承诺值;发送后在「利润证明」中查看承诺与实际对比。"
      ],
      "tips": [
        "使用更大的对照组可更快提升预测。",
        "区间涵盖 80% 的情形;最终证明来自 holdout。"
      ]
    },
    es: {
      why: "Enviar sin saber el resultado sale caro. El simulador muestra el rango de ganancia real incremental (p10 a p90) antes del envío, con base en el historial de su casa.",
      how: "En el asistente de campaña, en el envío por BM y en el editor de flujo, haga clic en Simular ganancia. Los autoexcluidos y el riesgo de daño quedan fuera antes del cálculo.",
      steps: [
        "Vea audiencia, retornos, depósitos, costo del bono (giros gratis con RTP y comisión del proveedor) y costo de los mensajes.",
        "Sin historial suficiente aparece 'estimación débil' y vale un prior conservador, ajustable en la Cola de dinero.",
        "Guarde como prometido; después del envío, Prueba de ganancia muestra prometido x entregado.",
      ],
      tips: ["Use un control mayor para que el pronóstico mejore más rápido.", "El rango cubre el 80% de los escenarios; la prueba final viene del holdout."],
    },
  },
  "hr-employees": {
    "pt-BR": {
      why: "Reúne o cadastro da equipe, o ponto, o espelho do mês e a folha em um lugar só, com as regras que VOCÊ define. O sistema não traz lei trabalhista de nenhum país: confirme tudo com seu contador.",
      how: "Configure as regras em Configurações de RH, cadastre os funcionários e as escalas, acompanhe o ponto durante o mês e, no fim, calcule e feche a folha.",
      steps: [
        "Em Configurações de RH, defina tolerâncias, adicional noturno, multiplicador das extras e se as extras vão para a folha ou para o banco de horas.",
        "Cadastre os encargos e impostos do seu país como % ou valor fixo (Configurações de RH > Encargos).",
        "Crie as escalas (turnos que viram o dia são aceitos) e cadastre cada funcionário, com moeda, salário e escala.",
        "Quem tem login bate o ponto na aba Ponto; quem não tem usa a página com matrícula + PIN (link nas Configurações de RH).",
        "Ajustes de ponto são feitos pelo gestor, com justificativa; o registro original nunca é apagado.",
        "Em Folha, escolha a competência, lance bônus ou adiantamentos, clique em Calcular, confira e feche. Reabrir exige motivo e fica na auditoria.",
      ],
      tips: [
        "Folha fechada é imutável: para corrigir, reabra com justificativa.",
        "A comissão (提成) entra sozinha na folha do funcionário vinculado a um usuário do sistema.",
        "O holerite abre em HTML pronto para imprimir ou salvar como PDF, em português, inglês ou chinês.",
      ],
    },
    "en": {
      why: "Keeps your team records, time clock, monthly timesheet and payroll in one place, using rules YOU define. The system embeds no country's labor law: confirm everything with your accountant.",
      how: "Set the rules under HR settings, register employees and schedules, follow the time clock through the month and finally calculate and close payroll.",
      steps: [
        "Under HR settings, define tolerances, night differential, overtime multiplier and whether overtime goes to payroll or to the time bank.",
        "Register your country's charges and taxes as a % or fixed amount (HR settings > Charges).",
        "Create schedules (overnight shifts are supported) and register each employee with currency, salary and schedule.",
        "People with a login clock in on the Time clock tab; others use the ID + PIN page (link in HR settings).",
        "Punch adjustments are made by a manager with a reason; the original record is never deleted.",
        "In Payroll, pick the period, add bonuses or advances, click Calculate, review and close. Reopening requires a reason and is audited.",
      ],
      tips: [
        "A closed payroll is immutable: to fix it, reopen with a reason.",
        "Commission (提成) flows into the payroll of the employee linked to a system user.",
        "The payslip opens as HTML ready to print or save as PDF, in Portuguese, English or Chinese.",
      ],
    },
    "zh-CN": {
      why: "把员工档案、打卡、月度考勤表和工资放在一处,规则全部由您自己设置。系统不内置任何国家的劳动法规:请与您的会计师确认。",
      how: "先在「人事设置」里配置规则,登记员工和排班,月中查看打卡,月底计算并结账。",
      steps: [
        "在「人事设置」中设定容忍时间、夜班津贴、加班倍数,以及加班计入工资还是调休。",
        "把您所在国家的费用与税款按百分比或固定金额登记(人事设置 > 费用与税款)。",
        "创建排班(支持跨天夜班),并登记每位员工的币种、工资和排班。",
        "有账号的员工在「打卡」页打卡;没有账号的使用工号+PIN页面(链接在人事设置中)。",
        "打卡调整由主管填写理由后进行,原始记录永不删除。",
        "在「工资」中选择月份,添加奖金或预支,点击计算,核对后结账。重新打开须填写原因并留痕。",
      ],
      tips: [
        "已结账的工资不可修改:如需更正,请填写原因后重新打开。",
        "提成会自动计入已关联系统用户的员工工资。",
        "工资条为可打印/另存为PDF的HTML,支持葡语、英语、中文。",
      ],
    },
    es: {
      why: "Reúne el registro del equipo, el control horario, la hoja de asistencia del mes y la nómina en un solo lugar, con las reglas que USTED define. El sistema no trae legislación laboral de ningún país: confirme todo con su contador.",
      how: "Configure las reglas en Configuración de RR. HH., registre a los empleados y los turnos, siga el control horario durante el mes y, al final, calcule y cierre la nómina.",
      steps: [
        "En Configuración de RR. HH., defina tolerancias, adicional nocturno, multiplicador de las extras y si las extras van a la nómina o a la bolsa de horas.",
        "Registre las cargas e impuestos de su país como % o valor fijo (Configuración de RR. HH. > Cargas).",
        "Cree los turnos (se aceptan turnos que cruzan el día) y registre a cada empleado, con moneda, salario y turno.",
        "Quien tiene inicio de sesión marca en la pestaña Control horario; quien no, usa la página con n.º de empleado + PIN (enlace en la Configuración de RR. HH.).",
        "Los ajustes de marcación los hace el gestor, con justificación; el registro original nunca se borra.",
        "En Nómina, elija el período, cargue bonos o adelantos, haga clic en Calcular, revise y cierre. Reabrir exige motivo y queda en la auditoría.",
      ],
      tips: ["La nómina cerrada es inmutable: para corregir, reabra con justificación.", "La comisión (提成) entra sola en la nómina del empleado vinculado a un usuario del sistema.", "El recibo de pago se abre en HTML listo para imprimir o guardar como PDF, en portugués, inglés, chino o español."],
    },
  },
  "pocket-boss": {
    "pt-BR": {
      why: "Você acompanha o negócio e age mesmo longe do computador: o 日报, os alertas e as melhores ações da fila chegam no seu Telegram ou WhatsApp.",
      how: "O dono configura o canal (bot do Telegram ou número da BM), cada gestor vincula o próprio celular com um código de 6 dígitos e escolhe horário, idioma e alertas.",
      steps: [
        "Em Configurações > Chefe no bolso, cole o token do bot do Telegram (ou os dados da BM do WhatsApp) e salve.",
        "Clique em Vincular, e envie o código de 6 dígitos ao bot/número.",
        "Escolha o horário do 日报, o idioma e quais alertas quer receber.",
        "Envie hoje, ontem, alertas, fila ou saque. Em fila, cada ação executável vem com um código: aprovar CODIGO ou recusar CODIGO.",
        "Opcional: configure um serviço de voz (ex.: Kokoro local) para receber respostas em áudio.",
      ],
      tips: [
        "O código de aprovação vale 15 minutos e só funciona uma vez.",
        "No WhatsApp, fora da janela de 24h só o modelo aprovado é enviado; o texto chega quando você responder.",
        "As mensagens nunca trazem nome, telefone ou e-mail de jogador.",
      ],
    },
    en: {
      why: "Keep an eye on the business and act even away from the computer: the daily report, alerts and the best queue actions arrive on your Telegram or WhatsApp.",
      how: "The owner sets up the channel (Telegram bot or BM number); each manager links their own phone with a 6-digit code and picks time, language and alerts.",
      steps: [
        "Under Settings > Pocket boss, paste the Telegram bot token (or the WhatsApp BM details) and save.",
        "Click Link, then send the 6-digit code to the bot/number.",
        "Pick the report time, language and which alerts you want.",
        "Send today, yesterday, alerts, queue or withdrawals. With queue, each executable action carries a code: approve CODE or reject CODE.",
        "Optional: set up a voice service (e.g. local Kokoro) to get audio replies.",
      ],
      tips: [
        "The approval code lasts 15 minutes and works once.",
        "On WhatsApp, outside the 24h window only the approved template is sent; the text arrives when you reply.",
        "Messages never carry a player's name, phone or e-mail.",
      ],
    },
    "zh-CN": {
      why: "即使不在电脑前也能掌握业务并采取行动:日报、警报和队列中最好的操作会发到您的 Telegram 或 WhatsApp。",
      how: "老板配置渠道(Telegram 机器人或 BM 号码),每位主管用 6 位代码绑定自己的手机,并选择时间、语言和警报。",
      steps: [
        "在 设置 > 口袋老板 粘贴 Telegram 机器人令牌(或 WhatsApp BM 信息)并保存。",
        "点击「绑定」,把 6 位代码发给机器人/号码。",
        "选择日报时间、语言和要接收的警报。",
        "发送 今天、昨天、警报、队列 或 提款。发送队列后,每个可执行操作带一个代码:批准 代码 或 拒绝 代码。",
        "可选:配置语音服务(如本地 Kokoro)以接收语音回复。",
      ],
      tips: [
        "批准代码 15 分钟内有效,仅限一次。",
        "WhatsApp 在 24 小时窗口外只发送已审核模板,您回复后文本才会送达。",
        "消息中绝不包含玩家姓名、电话或邮箱。",
      ],
    },
    es: {
      why: "Usted sigue el negocio y actúa incluso lejos de la computadora: el 日报, las alertas y las mejores acciones de la cola llegan a su Telegram o WhatsApp.",
      how: "El dueño configura el canal (bot de Telegram o número de la BM), cada gestor vincula su propio celular con un código de 6 dígitos y elige horario, idioma y alertas.",
      steps: [
        "En Configuración > Jefe en el bolsillo, pegue el token del bot de Telegram (o los datos de la BM de WhatsApp) y guarde.",
        "Haga clic en Vincular y envíe el código de 6 dígitos al bot/número.",
        "Elija el horario del 日报, el idioma y qué alertas quiere recibir.",
        "Envíe hoy, ayer, alertas, cola o retiros. En cola, cada acción ejecutable viene con un código: aprobar CODIGO o rechazar CODIGO.",
        "Opcional: configure un servicio de voz (ej.: Kokoro local) para recibir respuestas en audio.",
      ],
      tips: ["El código de aprobación vale 15 minutos y solo funciona una vez.", "En WhatsApp, fuera de la ventana de 24 h solo se envía la plantilla aprobada; el texto llega cuando usted responda.", "Los mensajes nunca traen nombre, teléfono ni correo de jugadores."],
    },
  },
  finance: {
    "pt-BR": {
      why: "Mostra quanto a operação realmente ganha: receita de jogo, custos, despesas, contas a pagar e a receber e caixa, tudo com as categorias que VOCÊ define. É gestão gerencial; não substitui a contabilidade oficial.",
      how: "Confira as fontes automáticas em Configurações, cadastre contas financeiras, lance o que é manual e acompanhe o resultado na DRE e no fluxo de caixa.",
      steps: [
        "Em Configurações, escolha quais fontes entram sozinhas (resultado de jogo, folha, influenciadores, 提成, mensagens) e ajuste o plano de contas.",
        "Cadastre as contas financeiras (bancos, carteiras, canais de pagamento, cripto) com moeda e saldo inicial.",
        "Em A pagar e A receber, crie contas com vencimento, parcelas ou recorrência; use Pagar/Receber para dar baixa total ou parcial.",
        "Veja o Fluxo de caixa (realizado e previsto) e a DRE por mês, casa ou país; defina o Orçamento para comparar com o realizado.",
        "Importe o extrato CSV em Conciliação e aceite as sugestões de casamento.",
        "Feche o mês em Configurações > Períodos; reabrir exige motivo e fica na auditoria.",
      ],
      tips: ["O 提成 vem desligado: quem tem funcionário vinculado já o recebe pela folha.", "Resultado de jogo e mensagens pré-pagas contam na DRE, mas não no caixa.", "Sem câmbio cadastrado a moeda é recusada: cadastre em Câmbio."],
    },
    en: {
      why: "Shows what the operation really earns: gaming revenue, costs, expenses, payables, receivables and cash, using categories YOU define. Management accounting only; it does not replace official accounting.",
      how: "Check the automatic sources in Settings, register financial accounts, enter what is manual and follow results in the P&L and cash flow.",
      steps: [
        "In Settings, choose which sources flow in automatically (game result, payroll, influencers, 提成, messaging) and adjust the chart of accounts.",
        "Register financial accounts (banks, wallets, payment channels, crypto) with currency and opening balance.",
        "In Payables and Receivables, create items with due date, installments or recurrence; use Pay/Receive for full or partial settlement.",
        "See Cash flow (realized and forecast) and the P&L by month, brand or country; set the Budget to compare with actuals.",
        "Import the CSV statement under Reconciliation and accept the suggested matches.",
        "Close the month under Settings > Periods; reopening requires a reason and is audited.",
      ],
      tips: ["提成 is off by default: employees linked to a user already get it through payroll.", "Game results and prepaid messaging count in the P&L but not in cash.", "Without a registered FX rate the currency is refused: add it under FX."],
    },
    "zh-CN": {
      why: "展示运营的真实盈利:游戏收入、成本、费用、应付应收与现金,科目由您自己定义。仅为管理性财务,不能替代正式会计。",
      how: "先在设置中确认自动来源,登记资金账户,录入手工项目,并通过利润表和现金流跟踪结果。",
      steps: [
        "在「设置」中选择自动入账的来源(游戏结果、工资、网红、提成、消息),并调整会计科目。",
        "登记资金账户(银行、钱包、支付渠道、加密货币),填写币种和期初余额。",
        "在「应付」「应收」中创建带到期日、分期或周期的记录;用付款/收款进行全额或部分结清。",
        "查看现金流(已实现与预测)以及按月、品牌或国家的利润表;设置预算与实际对比。",
        "在「对账」导入CSV对账单并接受匹配建议。",
        "在「设置 > 期间」结账;重新打开须填写原因并留痕。",
      ],
      tips: ["提成默认关闭:已关联用户的员工提成已通过工资发放。", "游戏结果和预付消息计入利润表,但不计入现金。", "未登记汇率的币种会被拒绝:请在「汇率」中添加。"],
    },
    es: {
      why: "Muestra cuánto gana realmente la operación: ingresos de juego, costos, gastos, cuentas por pagar y por cobrar y caja, todo con las categorías que USTED define. Es gestión gerencial; no sustituye la contabilidad oficial.",
      how: "Revise las fuentes automáticas en Configuración, registre cuentas financieras, cargue lo manual y siga el resultado en el estado de resultados y en el flujo de caja.",
      steps: [
        "En Configuración, elija qué fuentes entran solas (resultado de juego, nómina, influencers, 提成, mensajes) y ajuste el plan de cuentas.",
        "Registre las cuentas financieras (bancos, billeteras, canales de pago, cripto) con moneda y saldo inicial.",
        "En Por pagar y Por cobrar, cree cuentas con vencimiento, cuotas o recurrencia; use Pagar/Cobrar para dar de baja total o parcialmente.",
        "Vea el Flujo de caja (realizado y previsto) y el estado de resultados por mes, casa o país; defina el Presupuesto para comparar con lo realizado.",
        "Importe el extracto CSV en Conciliación y acepte las sugerencias de coincidencia.",
        "Cierre el mes en Configuración > Períodos; reabrir exige motivo y queda en la auditoría.",
      ],
      tips: ["El 提成 viene desactivado: quien tiene empleado vinculado ya lo recibe por la nómina.", "El resultado de juego y los mensajes prepagados cuentan en el estado de resultados, pero no en la caja.", "Sin tipo de cambio registrado la moneda se rechaza: regístrela en Cambio."],
    },
  },
  "installation": {
    "pt-BR": {
      why: "O CAIYUAN roda no seu servidor: os dados dos jogadores ficam com você. A instalação leva cerca de 30 minutos e não exige programador.",
      how: "No terminal do servidor: Docker, copiar o sistema e rodar infra/install.sh. Depois, o assistente de primeira configuração no painel.",
      steps: ["Separe um servidor Linux (Ubuntu 22.04/24.04, 2 vCPU, 4 GB, 40 GB), uma conta grátis na Cloudflare e acesso SSH.", "Instale o Docker: curl -fsSL https://get.docker.com | sh e sudo usermod -aG docker $USER (saia e entre de novo).", "Copie o sistema: git clone <seu-repositório> crm e cd crm.", "Crie o túnel na Cloudflare (Zero Trust > Networks > Tunnels), copie só o token e aponte o Public Hostname para proxy:80.", "Rode ./infra/install.sh --tunnel --host crm.suacasa.com. Quando o instalador pedir, cole o token no prompt oculto; nunca o inclua no comando. Anote o endereço e o administrador.", "Entre no painel, troque a senha e siga o assistente: idioma, empresa, primeira casa, licença e chave de API."],
      tips: ["Guarde uma cópia do .env e as chaves do backup fora do servidor.", "Ligue o backup automático no Cloudflare R2 e teste a restauração uma vez por mês.", "Para atualizar use ./infra/update.sh: ele faz backup e volta sozinho se algo falhar."],
    },
    en: {
      why: "CAIYUAN runs on your server: player data stays with you. Installing takes about 30 minutes and needs no programmer.",
      how: "In the server terminal: Docker, copy the system and run infra/install.sh. Then the first-setup assistant in the panel.",
      steps: ["Get a Linux server (Ubuntu 22.04/24.04, 2 vCPU, 4 GB, 40 GB), a free Cloudflare account and SSH access.", "Install Docker: curl -fsSL https://get.docker.com | sh and sudo usermod -aG docker $USER (log out and back in).", "Copy the system: git clone <your-repository> crm and cd crm.", "Create the tunnel in Cloudflare (Zero Trust > Networks > Tunnels), copy only the token and point the Public Hostname to proxy:80.", "Run ./infra/install.sh --tunnel --host crm.yourhouse.com. Paste the token only when the installer asks in its hidden prompt; never put it in the command. Note the address and admin user.", "Sign in, change the password and follow the assistant: language, company, first house, license and API key."],
      tips: ["Keep a copy of .env and the backup keys off the server.", "Turn on automatic backup to Cloudflare R2 and test a restore once a month.", "To update, use ./infra/update.sh: it backs up and rolls back by itself if anything fails."],
    },
    "zh-CN": {
      why: "CAIYUAN 运行在你自己的服务器上,会员数据由你掌控。安装大约 30 分钟,不需要程序员。",
      how: "在服务器终端:安装 Docker、复制系统、运行 infra/install.sh。然后在面板里完成首次配置向导。",
      steps: ["准备一台 Linux 服务器(Ubuntu 22.04/24.04,2 vCPU,4 GB,40 GB)、一个免费 Cloudflare 账号和 SSH 访问。", "安装 Docker:curl -fsSL https://get.docker.com | sh,再运行 sudo usermod -aG docker $USER(退出后重新登录)。", "复制系统:git clone <你的仓库> crm,然后 cd crm。", "在 Cloudflare 创建隧道(Zero Trust > Networks > Tunnels),只复制 token,把 Public Hostname 指向 proxy:80。", "运行 ./infra/install.sh --tunnel --host crm.你的域名。安装程序提示时,在隐藏输入框中粘贴 token;不要把 token 写进命令。记下面板地址和管理员账号。", "登录面板,修改密码,按向导完成:语言、公司、第一个站点、授权和 API 密钥。"],
      tips: ["把 .env 和备份密钥复制一份,保存在服务器以外。", "打开 Cloudflare R2 自动备份,每月测试一次恢复。", "升级用 ./infra/update.sh:会先备份,出错自动回滚。"],
    },
    es: {
      why: "CAIYUAN corre en su servidor: los datos de los jugadores quedan con usted. La instalación toma unos 30 minutos y no requiere programador.",
      how: "En el terminal del servidor: Docker, copiar el sistema y ejecutar infra/install.sh. Después, el asistente de primera configuración en el panel.",
      steps: ["Tenga un servidor Linux (Ubuntu 22.04/24.04, 2 vCPU, 4 GB, 40 GB), una cuenta gratis en Cloudflare y acceso SSH.", "Instale Docker: curl -fsSL https://get.docker.com | sh y sudo usermod -aG docker $USER (salga y vuelva a entrar).", "Copie el sistema: git clone <su-repositorio> crm y cd crm.", "Cree el túnel en Cloudflare (Zero Trust > Networks > Tunnels), copie solo el token y apunte el Public Hostname a proxy:80.", "Ejecute ./infra/install.sh --tunnel --host crm.sucasa.com. Pegue el token solo cuando el instalador lo solicite en la entrada oculta; nunca lo incluya en el comando. Anote la dirección y el administrador.", "Entre al panel, cambie la contraseña y siga el asistente: idioma, empresa, primera casa, licencia y clave de API."],
      tips: ["Guarde una copia del .env y las claves del respaldo fuera del servidor.", "Active el respaldo automático en Cloudflare R2 y pruebe la restauración una vez al mes.", "Para actualizar use ./infra/update.sh: hace respaldo y vuelve solo si algo falla."],
    },
  },
  "connect-platform": {
    "pt-BR": {
      why: "Quando a casa oferece uma API de leitura compatível, o dono pode testar a conexão na própria instalação do CAIYUAN, sem enviar dados ou credenciais ao fornecedor.",
      how: "Integrações > Conectar minha API. Para dados reais, use uma instalação própria com licença ativa; a trial hospedada não consulta a API da casa.",
      steps: ["Informe uma base HTTPS pública e uma credencial somente de leitura. Importe um perfil CAIYUAN ou OpenAPI JSON, ou configure as rotas GET.", "Confirme o formato da resposta, o tipo de cada evento e o mapeamento de IDs, datas, moedas e estados. Se necessário, envie as datas da consulta em ISO 8601 ou Unix.", "Escolha o período, confira o fuso da casa e execute a prévia. Ela mostra até 20 linhas por rota; uma amostra não comprova que o histórico inteiro foi retornado.", "Se a API usa páginas numéricas, offset ou cursor, configure o parâmetro, o caminho do próximo cursor e o tamanho da página. Confirme a sincronização e, se quiser, continue após o fim da janela.", "A importação histórica não dispara automações. Autorize isso separadamente apenas para eventos novos, se a casa realmente desejar."],
      tips: ["A API precisa responder JSON por HTTPS público, sem redirecionar. Cada página pode ter até 500 registros e uma consulta pode ler até dez páginas antes de continuar depois.", "APIs com paginação por link de próxima página ou formatos fora do perfil precisam de adaptação; nesse caso, use o webhook assinado.", "A credencial e os eventos ficam nesta instalação. Exporte o perfil sem a credencial; confira a cobertura da origem antes de operar. Sem parâmetros de data inicial e final, o CRM filtra só o que a API devolver."]
    },
    en: {
      why: "When a brand offers a compatible read API, its owner can test the connection on their own CAIYUAN installation without sending data or credentials to the vendor.",
      how: "Integrations > Connect my API. Real data requires a self-hosted installation with an active license; the hosted trial does not query the brand API.",
      steps: ["Enter a public HTTPS base URL and a read-only credential. Import a CAIYUAN or OpenAPI JSON profile, or configure GET routes.", "Confirm the response format, the event type for each route, and the mapping for IDs, dates, currencies and states. If needed, send query dates in ISO 8601 or Unix format.", "Choose a period, check the brand time zone and run the preview. It shows up to 20 rows per route; a sample does not prove the full history was returned.", "If the API uses page numbers, offset or a cursor, configure the parameter, next-cursor path and page size. Confirm synchronization and optionally continue after the selected window.", "Historical import does not trigger automations. Authorize that separately for new events only, if the brand chooses to."],
      tips: ["The API must return JSON over public HTTPS without redirects. Each page can contain up to 500 records; one run makes up to ten GET requests before continuing later.", "Next-link pagination and unsupported response formats need adaptation; use the signed webhook if needed.", "Credentials and events stay on this installation. Export the profile without credentials and verify source coverage before operating. Without start and end parameters, CAIYUAN can only filter the rows the API returned."]
    },
    "zh-CN": {
      why: "如果站点提供兼容的只读 API，站点所有者可以在自己的 CAIYUAN 安装中测试连接，无需向供应方发送数据或凭据。",
      how: "集成 > 连接我的 API。真实数据需要自托管安装并启用有效许可证；供应方托管的试用版不会查询站点 API。",
      steps: ["填写公开的 HTTPS 基础地址和只读凭据。导入 CAIYUAN 或 OpenAPI JSON 配置，也可以手动设置 GET 接口。", "核实响应格式、每个接口对应的事件类型，以及编号、日期、币种和状态的映射。必要时可将查询日期设为 ISO 8601 或 Unix 格式。", "选择数据期间，核实站点时区并运行预览。每个接口最多显示 20 行；样例不代表全部历史数据均已返回。", "如果 API 使用页码、offset 或 cursor，请配置参数、下一个 cursor 路径和每页条数。确认同步，并可选择在所选期间之后继续同步。", "历史导入不会触发自动流程。如站点需要，可单独授权新事件触发自动流程。"],
      tips: ["API 必须通过公开 HTTPS 返回 JSON，且不能重定向。每页最多 500 条；每轮最多发起十次 GET 查询，之后会继续。", "通过 next-link 分页或使用不支持的响应格式时，需要调整配置；必要时使用签名 Webhook。", "凭据和事件保存在本机安装中。导出配置不含凭据；正式使用前请核实来源数据覆盖范围。若未设置开始和结束参数，CAIYUAN 只能筛选 API 已返回的记录。"]
    },
    es: {
      why: "Si la casa ofrece una API de lectura compatible, su dueño puede probar la conexión en su propia instalación de CAIYUAN sin enviar datos ni credenciales al proveedor.",
      how: "Integraciones > Conectar mi API. Los datos reales requieren una instalación propia con licencia activa; la prueba alojada no consulta la API de la casa.",
      steps: ["Indique una URL base HTTPS pública y una credencial de solo lectura. Importe un perfil CAIYUAN u OpenAPI JSON, o configure las rutas GET.", "Confirme el formato de respuesta, el tipo de evento de cada ruta y el mapeo de IDs, fechas, monedas y estados. Si hace falta, envíe las fechas de consulta en formato ISO 8601 o Unix.", "Elija el período, confirme la zona horaria de la casa y ejecute la vista previa. Muestra hasta 20 filas por ruta; una muestra no demuestra que se haya devuelto todo el historial.", "Si la API usa páginas numéricas, offset o cursor, configure el parámetro, la ruta del siguiente cursor y el tamaño. Confirme la sincronización y, si quiere, continúe después del intervalo elegido.", "La importación histórica no dispara automatizaciones. Autorice esa opción por separado y solo para eventos nuevos, si la casa lo desea."],
      tips: ["La API debe responder JSON mediante HTTPS público y sin redirecciones. Cada página admite hasta 500 registros; una ejecución realiza hasta diez consultas GET antes de continuar más tarde.", "La paginación mediante un enlace a la página siguiente y los formatos no compatibles requieren adaptación; si hace falta, use el webhook firmado.", "Las credenciales y los eventos permanecen en esta instalación. Exporte el perfil sin credenciales y compruebe la cobertura del origen antes de operar. Sin parámetros de inicio y fin, CAIYUAN solo puede filtrar las filas que haya devuelto la API."]
    },
  },
  "event-integration": {
    "pt-BR": {
      why: "Os eventos são o combustível do CRM: sem cadastro e depósito chegando, nada se move. Este guia é para o programador da plataforma.",
      how: "Use POST assinado para https://<seu-crm>/api/v1/events ou, se a casa oferece uma API de leitura HTTPS/JSON, consulte o tutorial Conectar a plataforma. Contrato completo do webhook e exemplos em Go, Java, Node, PHP e Python.",
      steps: ["Gere a chave em Integrações > Nova chave e guarde o segredo no cofre do servidor da plataforma.", "Assine com HMAC-SHA256: sha256= + hex(HMAC(segredo, timestamp + \".\" + corpo exato)).", "Mande cadastro e depósito com event_id único, type, occurred_at com fuso e player_id.", "Envie valores como texto decimal (\"200.00\") e o consentimento de mensagens no cadastro.", "Teste pelo botão de evento de teste e acompanhe o registro de eventos ao vivo.", "Depois ligue os recomendados: depósito iniciado, saques, resumo de apostas, bônus e autoexclusão."],
      tips: ["Reenvie só em 5xx, 429 (respeite Retry-After) ou falha de rede; 400/401/403 se corrigem, não se reenviam.", "Relógio fora por mais de 5 minutos recusa a requisição: use NTP.", "Para volume alto, use lotes de até 500 eventos."],
    },
    en: {
      why: "Events are the CRM's fuel: without sign-ups and deposits arriving, nothing moves. This guide is for the platform developer.",
      how: "Use a signed POST to https://<your-crm>/api/v1/events or, if the brand offers an HTTPS/JSON read API, see Connect the platform. Full webhook contract and examples in Go, Java, Node, PHP and Python.",
      steps: ["Generate the key under Integrations > New key and keep the secret in the platform server's vault.", "Sign with HMAC-SHA256: sha256= + hex(HMAC(secret, timestamp + \".\" + exact body)).", "Send sign-up and deposit with a unique event_id, type, occurred_at with time zone and player_id.", "Send amounts as decimal strings (\"200.00\") and messaging consent on sign-up.", "Test with the test-event button and watch the live event log.", "Then add the recommended ones: deposit started, withdrawals, bet summary, bonuses and self-exclusion."],
      tips: ["Retry only on 5xx, 429 (respect Retry-After) or network failure; 400/401/403 must be fixed, not retried.", "A clock off by more than 5 minutes gets the request refused: use NTP.", "For high volume, send batches of up to 500 events."],
    },
    "zh-CN": {
      why: "事件是 CRM 的燃料:注册和充值事件没进来,一切都不会动。本指南给平台开发人员。",
      how: "可向 https://<你的CRM>/api/v1/events 发送带签名的 POST；如果站点提供 HTTPS/JSON 只读 API，请参阅「连接平台」教程。Webhook 完整协议附 Go、Java、Node、PHP、Python 示例。",
      steps: ["在 集成 > 新建密钥 生成凭证,把密钥保存在平台服务器的密钥库里。", "用 HMAC-SHA256 签名:sha256= + hex(HMAC(密钥, 时间戳 + \".\" + 原样请求体))。", "发送注册和充值事件,带唯一的 event_id、type、带时区的 occurred_at 和 player_id。", "金额用十进制字符串(\"200.00\"),注册时带上消息授权 consent。", "用测试事件按钮测试,并在事件日志里实时查看。", "之后接入推荐事件:充值发起、提现、投注汇总、彩金和自我排除。"],
      tips: ["只在 5xx、429(遵守 Retry-After)或网络故障时重发;400/401/403 要修正,不要重发。", "时间偏差超过 5 分钟会被拒绝:请用 NTP 同步。", "流量大时批量发送,每批最多 500 个事件。"],
    },
    es: {
      why: "Los eventos son el combustible del CRM: sin registro y depósito llegando, nada se mueve. Esta guía es para el programador de la plataforma.",
      how: "Use un POST firmado a https://<su-crm>/api/v1/events o, si la casa ofrece una API de lectura HTTPS/JSON, consulte Conectar la plataforma. Contrato completo del webhook y ejemplos en Go, Java, Node, PHP y Python.",
      steps: ["Genere la clave en Integraciones > Nueva clave y guarde el secreto en el gestor del servidor de la plataforma.", "Firme con HMAC-SHA256: sha256= + hex(HMAC(secreto, timestamp + \".\" + cuerpo exacto)).", "Envíe registro y depósito con event_id único, type, occurred_at con huso horario y player_id.", "Envíe los montos como texto decimal (\"200.00\") y el consentimiento de mensajes en el registro.", "Pruebe con el botón de evento de prueba y siga el registro de eventos en vivo.", "Después conecte los recomendados: depósito iniciado, retiros, resumen de apuestas, bonos y autoexclusión."],
      tips: ["Reenvíe solo con 5xx, 429 (respete Retry-After) o falla de red; 400/401/403 se corrigen, no se reenvían.", "Un reloj desfasado más de 5 minutos hace rechazar la solicitud: use NTP.", "Para volumen alto, envíe lotes de hasta 500 eventos."],
    },
  },
  "integration-validation": {
    "pt-BR": {
      why: "Valide o conector antes de operar e encontre lacunas de contrato, duplicidades e atrasos numa janela recente.",
      how: "Integrações > Validar minha integração.",
      steps: ["Escolha a casa que deseja conferir.", "Execute a validação para analisar os últimos 30 dias.", "Confira a nota de prontidão, eventos obrigatórios ausentes e tipos recomendados ainda não recebidos.", "Revise rejeições e contagens de campos, moeda, timestamps, atrasos e duplicidades.", "Corrija o mapeamento ou o emissor na plataforma e valide de novo."],
      tips: ["O relatório é agregado e não exibe payloads ou dados pessoais.", "A nota resume contagens e não substitui os testes de conexão por amostra.", "Timestamps sem fuso e eventos com mais de duas horas de atraso exigem revisão do relógio e da origem."],
    },
    en: {
      why: "Validate the connector before operating and find contract gaps, duplicates and delays in a recent window.",
      how: "Integrations > Validate my integration.",
      steps: ["Choose the brand to check.", "Run validation to analyze the last 30 days.", "Review the readiness score, missing required events and recommended event types not yet received.", "Check rejection and field, currency, timestamp, delay and duplicate counts.", "Fix the platform mapping or sender, then run validation again."],
      tips: ["The report is aggregated and does not show payloads or personal data.", "The score summarizes counts and does not replace sample connection tests.", "Timestamps without a time zone and events delayed by more than two hours call for a clock and source review."],
    },
    "zh-CN": {
      why: "上线前验证连接器，及时发现近期数据中的协议缺口、重复项和延迟。",
      how: "集成 > 验证我的集成。",
      steps: ["选择要检查的站点。", "运行验证，分析过去 30 天的数据。", "查看就绪度评分、缺少的必需事件以及尚未收到的推荐事件类型。", "检查拒绝、字段、币种、时间戳、延迟和重复项的数量。", "修正平台映射或发送端，然后重新验证。"],
      tips: ["报告仅提供汇总，不显示原始载荷或个人数据。", "评分是数量汇总，不能替代样例连接测试。", "缺少时区的时间戳以及延迟超过两小时的事件需要检查时钟和来源。"],
    },
    es: {
      why: "Valide el conector antes de operar y encuentre brechas del contrato, duplicados y retrasos en una ventana reciente.",
      how: "Integraciones > Validar mi integración.",
      steps: ["Elija la casa que desea revisar.", "Ejecute la validación para analizar los últimos 30 días.", "Revise la nota de preparación, los eventos obligatorios faltantes y los tipos recomendados aún no recibidos.", "Compruebe los conteos de rechazos, campos, moneda, marcas de tiempo, retrasos y duplicados.", "Corrija el mapeo o el emisor de la plataforma y vuelva a validar."],
      tips: ["El informe es agregado y no muestra payloads ni datos personales.", "La nota resume conteos y no sustituye las pruebas de conexión con muestras.", "Las marcas de tiempo sin zona horaria y los eventos con más de dos horas de retraso requieren revisar el reloj y el origen."],
    },
  },
};
