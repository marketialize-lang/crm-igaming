# Textos que o extract.py não pega sozinho (palavras soltas dentro dos scripts): pt -> (en, zh, es)
EXTRA = {
 'Novo': ('New', '新会员', 'Nuevo'), 'Quente': ('Hot', '热', 'Caliente'), 'Morno': ('Warm', '温', 'Tibio'), 'Frio': ('Cold', '冷', 'Frío'), 'Congelado': ('Frozen', '冷冻', 'Congelado'),
 '→ ação: conceder_rodadas_gratis': ('→ action: conceder_rodadas_gratis', '→ 动作:conceder_rodadas_gratis', '→ acción: conceder_rodadas_gratis'),
 'Depositou': ('Deposited', '已充值', 'Depositó'), 'Gatilho': ('Trigger', '触发', 'Disparador'),
 'hoje': ('today', '今天', 'hoy'), 'Com GGR de R$ ': ('With GGR of R$ ', '月 GGR 为 R$ ', 'Con GGR de R$ '),
}
# Trocas de código bruto, por idioma (quando a ordem das palavras muda)
RAW = {'zh': [], 'en': [], 'es': []}
EXTRA.update({
 'CPA de R$ 10': ('R$ 10 CPA', 'CPA R$ 10', 'CPA de R$ 10'),
 'Brasil': ('Brazil', '巴西', 'Brasil'), 'México': ('Mexico', '墨西哥', 'México'), 'Peru': ('Peru', '秘鲁', 'Perú'), 'Nigéria': ('Nigeria', '尼日利亚', 'Nigeria'), 'Filipinas': ('Philippines', '菲律宾', 'Filipinas'),
 'English': ('English', '英语', 'Inglés'),
 'moeda local no painel': ('local currency on the panel', '面板显示当地币种', 'moneda local en el panel'),
 'zero: não fez diferença': ('zero: made no difference', '零:没有差别', 'cero: no hizo diferencia'),
 'lucro real a mais por jogador (R$), com a faixa de incerteza': ('extra real profit per player (R$), with the uncertainty band', '每个会员多出的真实利润(R$),含不确定区间', 'ganancia real extra por jugador (R$), con la franja de incertidumbre'),
 'Efeito do bônus por grupo · medido com grupo de controle': ('Bonus effect by group · measured with a control group', '各人群彩金效果 · 用对照组测得', 'Efecto del bono por grupo · medido con grupo de control'),
 'medindo': ('measuring', '测量中', 'midiendo'), 'ao vivo': ('live', '实时', 'en vivo'),
 'Bônus que deixa de sair por mês': ('Bonus no longer paid out per month', '每月不再白发的彩金', 'Bono que deja de salir por mes'),
 'Mesma oferta, dois custos': ('Same offer, two costs', '同一个优惠,两种成本', 'Misma oferta, dos costos'),
 'jogador: #51325': ('player: #51325', '会员:#51325', 'jugador: #51325'),
 'R$ 20 de bônus em dinheiro': ('R$ 20 cash bonus', 'R$ 20 现金彩金', 'R$ 20 de bono en dinero'),
 'Valor dado': ('Amount given', '发放金额', 'Valor entregado'), 'Royalty do provedor': ('Provider royalty', '厂商分成', 'Royalty del proveedor'), 'Custo para a casa': ('Cost to the house', '平台成本', 'Costo para la casa'),
 '20 rodadas de R$ 1 no jogo do criador': ('20 spins of R$ 1 on the creator’s game', '创作者游戏 20 次 R$ 1 旋转', '20 giros de R$ 1 en el juego del creador'),
 'Retorno esperado pelo RTP': ('Expected return by RTP', '按 RTP 的预期返还', 'Retorno esperado por el RTP'), 'Parte que volta em apostas': ('Share that comes back in bets', '回流到下注的部分', 'Parte que vuelve en apuestas'), 'Taxa de rodada ao provedor': ('Spin fee to the provider', '给厂商的旋转费', 'Tarifa de giro al proveedor'),
 'Valores ilustrativos. O custo real sai do RTP e da aposta de cada jogo cadastrado, e o jogo do criador não paga taxa de rodada ao provedor.': ('Illustrative values. The real cost comes from the RTP and bet of each registered game, and the creator’s game pays no spin fee to a provider.', '示例数值。真实成本按每款游戏的 RTP 和下注额计算,创作者游戏不向厂商支付旋转费。', 'Valores ilustrativos. El costo real sale del RTP y la apuesta de cada juego registrado, y el juego del creador no paga tarifa de giro al proveedor.'),
 '✓ rodadas concedidas. Economia nesta oferta: R$ 12,30': ('✓ spins granted. Savings on this offer: R$ 12.30', '✓ 旋转已发放。本次优惠节省:R$ 12.30', '✓ giros otorgados. Ahorro en esta oferta: R$ 12,30'),
 'Fila de dinheiro · hoje': ('Money queue · today', '资金队列 · 今天', 'Fila de dinero · hoy'), 'aprovado hoje': ('approved today', '今日已批准', 'aprobado hoy'), 'Aprovar': ('Approve', '批准', 'Aprobar'),
 'Saldo do canal x saques previstos para 24h': ('Channel balance vs. withdrawals forecast for 24h', '通道余额 vs 24 小时预计提现', 'Saldo del canal vs. retiros previstos para 24 h'),
 'atualiza a cada saque': ('updates on every withdrawal', '每笔提现都更新', 'se actualiza con cada retiro'),
 'A linha branca é o total de saques previstos para as próximas 24 horas.': ('The white line is the total withdrawals forecast for the next 24 hours.', '白线是未来 24 小时预计提现总额。', 'La línea blanca es el total de retiros previstos para las próximas 24 horas.'),
 'GCash: o saldo cruza o piso por volta das 18h. Recarga sugerida: ₱ 200 mil. O radar só avisa: nenhum saque é segurado nem atrasado.': ('GCash: the balance crosses the floor around 6pm. Suggested top-up: ₱ 200k. The radar only warns: no withdrawal is held or delayed.', 'GCash:余额大约 18 点跌破底线。建议补充:₱ 20 万。雷达只提醒,不会扣住或拖延任何提现。', 'GCash: el saldo cruza el piso cerca de las 18 h. Recarga sugerida: ₱ 200 mil. El radar solo avisa: ningún retiro se retiene ni se atrasa.'),
 'Jogos do mês · em mil R$': ('Games this month · in R$ thousands', '本月游戏 · 单位:千 R$', 'Juegos del mes · en miles de R$'), 'ordenado por GGR': ('sorted by GGR', '按 GGR 排序', 'ordenado por GGR'), 'Jogo': ('Game', '游戏', 'Juego'),
 'Valores ilustrativos. Lucro real aqui é o GGR menos o royalty do provedor. Na sua casa entram também bônus, taxas e impostos.': ('Illustrative values. Real profit here is GGR minus the provider royalty. At your house, bonuses, fees and taxes also count.', '示例数值。这里的真实利润 = GGR 减厂商分成。在你的平台上还会扣除彩金、通道费和税。', 'Valores ilustrativos. Aquí la ganancia real es el GGR menos el royalty del proveedor. En tu casa entran también bonos, comisiones e impuestos.'),
 'criador': ('creator', '创作者', 'creador'), 'Próximo jogo sugerido para #50030': ('Next game suggested for #50030', '为 #50030 推荐的下一款游戏', 'Próximo juego sugerido para #50030'), 'gosta de slots de fruta': ('likes fruit slots', '喜欢水果老虎机', 'le gustan los slots de frutas'),
 'Com royalty': ('With royalty', '有分成', 'Con royalty'), 'Sem royalty': ('No royalty', '免分成', 'Sin royalty'), 'Fruit Party de provedor': ('Provider’s Fruit Party', '厂商的 Fruit Party', 'Fruit Party de proveedor'),
 'Afinidade com o jogador': ('Affinity with the player', '与会员的匹配度', 'Afinidad con el jugador'), 'Jogo do criador do CAIYUAN': ('CAIYUAN creator’s game', 'CAIYUAN 创作者游戏', 'Juego del creador de CAIYUAN'),
 'Lucro real a mais por mês com a prioridade ligada': ('Extra real profit per month with priority on', '开启优先后每月多出的真实利润', 'Ganancia real extra por mes con la prioridad activada'),
 'Regra fixa no código: nunca sugere um jogo com RTP menor que o de uma alternativa equivalente. O selo é visível e a prioridade se liga e desliga por casa.': ('A fixed rule in the code: it never suggests a game with a lower RTP than an equivalent alternative. The badge is visible and the priority is turned on or off per house.', '代码里的固定规则:绝不推荐 RTP 低于同类游戏的游戏。标识公开可见,优先级按站点开关。', 'Regla fija en el código: nunca sugiere un juego con RTP menor que el de una alternativa equivalente. El sello es visible y la prioridad se activa y desactiva por casa.'),
 'lucro real': ('real profit', '真实利润', 'ganancia real'), 'Dia ': ('Day ', '第 ', 'Día '), ' de ': (' of ', ' 天 / 共 ', ' de '), 'agora': ('now', '刚刚', 'ahora'),
})
RAW['en'] += [("'+dt[j]+' jogadores</text>", "'+dt[j]+' players</text>"), ("'+s.t+' depositantes</text>", "'+s.t+' depositors</text>")]
RAW['zh'] += [("'+dt[j]+' jogadores</text>", "'+dt[j]+' 个会员</text>"), ("'+s.t+' depositantes</text>", "'+s.t+' 个首充</text>"), ("(m?'mês '+m:'hoje')", "(m?m+' 月':'今天')"), ("'+D;", "'+D+' 天';")]
RAW['es'] += [("'+dt[j]+' jogadores</text>", "'+dt[j]+' jugadores</text>"), ("'+s.t+' depositantes</text>", "'+s.t+' depositantes</text>")]

for _c, _l in (('en', 'EN'), ('zh', 'EN'), ('es', 'ES')):
    RAW[_c] += [('<span class="cb-lg">PT</span>', '<span class="cb-lg">' + _l + '</span>'), ("lg.textContent=lang==='pt'?'PT':'中文'", "lg.textContent=lang==='pt'?'" + _l + "':'中文'")]
# Controles do player da página de vendas.
EXTRA.update({
 'Assista antes de decidir': ('Watch before you decide', '决定前先看视频', 'Vea el vídeo antes de decidir'),
 'Assistir com som': ('Watch with sound', '开启声音观看', 'Ver con sonido'),
 'Reproduzir': ('Play', '播放', 'Reproducir'),
 'Pausar': ('Pause', '暂停', 'Pausar'),
 'Progresso do vídeo': ('Video progress', '视频进度', 'Progreso del vídeo'),
 'Legendas': ('Captions', '字幕', 'Subtítulos'),
 'Toque para continuar': ('Tap to continue', '轻触继续', 'Toque para continuar'),
 'Carregando vídeo…': ('Loading video…', '正在加载视频…', 'Cargando vídeo…'),
 'Tentar novamente': ('Try again', '重试', 'Reintentar'),
 'Não foi possível carregar o vídeo.': ('The video could not be loaded.', '无法加载视频。', 'No se pudo cargar el vídeo.'),
 'Tela cheia': ('Full screen', '全屏', 'Pantalla completa'),
 'Sair da tela cheia': ('Exit full screen', '退出全屏', 'Salir de pantalla completa'),
})

# Player da VSL
EXTRA.update({
 'Vídeo · 4 capítulos curtos': ('Video · 4 short chapters', '视频 · 4 个短章节', 'Video · 4 capítulos cortos'),
 'Em poucos minutos você vê onde a sua casa perde dinheiro e como o CAIYUAN recupera.': ('In a few minutes you\'ll see where your house loses money and how CAIYUAN gets it back.', '几分钟看懂:你的平台在哪里漏钱,CAIYUAN 怎么把钱找回来。', 'En pocos minutos ves dónde tu casa pierde dinero y cómo CAIYUAN lo recupera.'),
 'Atendimento direto comigo · teste de 2 dias': ('Direct support from me · 2-day trial', '我本人直接对接 · 2 天试用', 'Atención directa conmigo · prueba de 2 días'),
})

# Diagnóstico da casa e índices após o simulador.
EXTRA.update({
 "09 / Diagnóstico da sua casa": ('09 / Diagnose your operation', '09 / 站点诊断', '09 / Diagnóstico de su casa'),
 "Diagnóstico da sua casa": ('Diagnose your operation', '站点诊断', 'Diagnóstico de su casa'),
 "Veja onde sua casa deixa dinheiro na mesa usando seus próprios números.": ('See where your operation leaves money on the table using your own numbers.', '用您自己的数据找出站点的资金流失点。', 'Vea dónde su casa pierde dinero usando sus propias cifras.'),
 "Cadastros por mês": ('Monthly sign-ups', '每月注册数', 'Registros al mes'),
 "Quantos fazem o 1º depósito (% dos cadastros)": ('First deposits (% of sign-ups)', '首次充值（占注册数的百分比）', 'Primer depósito (% de los registros)'),
 "Depósito médio": ('Average deposit', '平均充值金额', 'Depósito promedio'),
 "Quantos voltam para o 2º depósito (% de quem fez o 1º)": ('Second deposits (% of first-time depositors)', '第二次充值（占首次充值会员的百分比）', 'Segundo depósito (% de quienes hicieron el primero)'),
 "Gasto com bônus por mês": ('Monthly bonus spending', '每月彩金支出', 'Gasto mensual en bonos'),
 "Jogadores sem depositar há mais de 30 dias": ('Players who last deposited over 30 days ago', '超过 30 天未充值的会员', 'Jugadores que llevan más de 30 días sin depositar'),
 "Moeda": ('Currency', '币种', 'Moneda'),
 "Recuperar cadastros sem depósito": ('Recover sign-ups without deposits', '挽回未充值的注册会员', 'Recuperar registros sin depósito'),
 "Trazer de volta para o 2º depósito": ('Bring players back for a second deposit', '促成第二次充值', 'Recuperar jugadores para el segundo depósito'),
 "Economizar bônus desperdiçado": ('Save wasted bonuses', '节省浪费的彩金', 'Ahorrar bonos desperdiciados'),
 "Reativar jogadores parados": ('Reactivate inactive players', '召回沉默会员', 'Reactivar jugadores inactivos'),
 "Premissas ajustáveis. Mexa para ver outros cenários. O número real a gente mede com os dados da sua casa.": ('Adjustable assumptions. Change them to see other scenarios. We measure the actual figures using your operation’s data.', '可调整假设。拖动滑块查看其他情景。实际结果用您站点的数据测量。', 'Supuestos ajustables. Muévalos para ver otros escenarios. Medimos la cifra real con los datos de su casa.'),
 "Estimativa por mês": ('Monthly estimate', '月度估算', 'Estimación mensual'),
 "Estimativa por ano": ('Annual estimate', '年度估算', 'Estimación anual'),
 "Cadastros que nunca depositaram": ('Sign-ups who never deposited', '从未充值的注册会员', 'Registros que nunca depositaron'),
 "Quem não voltou para o 2º depósito": ('Players who never made a second deposit', '未进行第二次充值的会员', 'Jugadores que no hicieron un segundo depósito'),
 "Bônus para quem depositaria de qualquer jeito": ('Bonuses for players who would deposit anyway', '发给本来就会充值的会员的彩金', 'Bonos para quienes depositarían de todas formas'),
 "Jogadores parados há mais de 30 dias": ('Players inactive for over 30 days', '沉默超过 30 天的会员', 'Jugadores inactivos durante más de 30 días'),
 "Recuperação de PIX": ('PIX recovery', 'PIX 支付挽回', 'Recuperación de PIX'),
 "Régua do 2º depósito": ('Second deposit flow', '第二次充值流程', 'Flujo del segundo depósito'),
 "Detector de bônus desperdiçado com grupo de controle": ('Wasted bonus detector with a control group', '使用对照组的彩金浪费检测器', 'Detector de bonos desperdiciados con grupo de control'),
 "Reativação por temperatura": ('Reactivation by player temperature', '按会员温度召回', 'Reactivación por temperatura'),
 "Seu maior vazamento está em": ('Your largest leak is in', '您的最大资金流失项是', 'Su mayor fuga está en'),
 "Quero o diagnóstico com os dados reais da minha casa": ('I want a diagnosis using my operation’s real data', '我想用站点的真实数据做诊断', 'Quiero el diagnóstico con los datos reales de mi casa'),
 "Quero o diagnóstico da minha casa.": ('I want a diagnosis of my operation.', '我想做站点诊断。', 'Quiero un diagnóstico de mi casa.'),
 "10 / Tráfego e afiliados": ('10 / Traffic and affiliates', '10 / 流量与代理', '10 / Tráfico y afiliados'),
 "11 / Equipe e financeiro": ('11 / Staff and finance', '11 / 团队与财务', '11 / Equipo y finanzas'),
 "12 / IA e chefe no bolso": ('12 / AI and boss in your pocket', '12 / AI 与口袋老板', '12 / IA y jefe en el bolsillo'),
 "13 / Como você começa": ('13 / How you start', '13 / 怎么开始', '13 / Cómo empiezas'),
 "14 / Licença e segurança": ('14 / License and security', '14 / 授权与安全', '14 / Licencia y seguridad'),
 "15 / Perguntas": ('15 / Questions', '15 / 常见问题', '15 / Preguntas'),
})

EXTRA.update({
 "Enquanto você está nesta página, sua casa deixou na mesa um valor estimado de": (
     'While you have been on this page, your operation has left an estimated amount on the table:',
     '自您打开此页面以来，您的站点错失的金额估算为',
     'Desde que abrió esta página, su casa ha dejado sobre la mesa un importe estimado de'),
 "Estimativa mensal ÷ 30 ÷ 24 ÷ 3.600 × segundos desde que a página abriu": (
     'Monthly estimate ÷ 30 ÷ 24 ÷ 3,600 × seconds since the page opened',
     '月度估算 ÷ 30 ÷ 24 ÷ 3,600 × 页面打开后的秒数',
     'Estimación mensual ÷ 30 ÷ 24 ÷ 3.600 × segundos desde que abrió la página'),
 "Baixar meu diagnóstico": ('Download my diagnosis', '下载我的诊断报告', 'Descargar mi diagnóstico'),
})
EXTRA.update({
 "Referência ilustrativa na Europa: bônus de 12 a 15% do GGR (PwC/BGC, 2025)": (
     'Illustrative European reference: bonuses at 12–15% of GGR (PwC/BGC, 2025)',
     '欧洲示例参考：彩金占博彩总收入的 12% 至 15%（PwC/BGC，2025 年）',
     'Referencia ilustrativa de Europa: bonos del 12 al 15% del GGR (PwC/BGC, 2025)'),
})

# Seção 10 · Agentes de IA (30/11)
EXTRA.update({
 "10 / Agentes de IA": ('10 / AI agents', '10 / AI 助手', '10 / Agentes de IA'),
 "11 / Tráfego e afiliados": ('11 / Traffic and affiliates', '11 / 流量和代理', '11 / Tráfico y afiliados'),
 "12 / Equipe e financeiro": ('12 / Team and finance', '12 / 团队和财务', '12 / Equipo y finanzas'),
 "13 / IA e chefe no bolso": ('13 / AI and pocket boss', '13 / AI 和口袋老板', '13 / IA y jefe de bolsillo'),
 "14 / Como você começa": ('14 / How you start', '14 / 如何开始', '14 / Cómo empieza'),
 "15 / Licença e segurança": ('15 / License and security', '15 / 授权和安全', '15 / Licencia y seguridad'),
 "16 / Perguntas": ('16 / Questions', '16 / 常见问题', '16 / Preguntas'),
 "8 agentes de IA trabalhando pela sua casa": ('8 AI agents working for your house', '8 个 AI 助手为你的平台工作', '8 agentes de IA trabajando para su casa'),
 "Cada agente faz um trabalho que hoje toma horas da sua equipe. Você cria quantos quiser, cada um com limite de gasto, e nada chega ao jogador sem a sua aprovação.": ('Each agent does work that takes your team hours today. You create as many as you want, each with a spending limit, and nothing reaches a player without your approval.', '每个助手都在做今天要花你团队好几个小时的工作。想建多少就建多少，每个都有花费上限，没有你的批准，任何内容都不会发给会员。', 'Cada agente hace un trabajo que hoy le quita horas a su equipo. Usted crea cuantos quiera, cada uno con límite de gasto, y nada llega al jugador sin su aprobación.'),
 "100 milhões de tokens de bônus na compra": ('100 million bonus tokens with your purchase', '购买即赠 1 亿个 Token', '100 millones de tokens de bono con la compra'),
 "Os tokens são o combustível dos agentes. O painel mostra o consumo de cada um e avisa antes de acabar.": ('Tokens are what the agents run on. The dashboard shows each one’s usage and warns you before they run out.', 'Token 是助手运行的燃料。后台会显示每个助手的消耗，并在用完之前提醒你。', 'Los tokens son el combustible de los agentes. El panel muestra el consumo de cada uno y avisa antes de que se acaben.'),
 "Suporte": ('Support', '客服', 'Soporte'),
 "Responde as dúvidas dos jogadores com o conteúdo aprovado pela casa e passa para um humano o que foge da regra.": ('Answers player questions using content approved by your house and hands off anything unusual to a human.', '用平台审核过的内容回答会员问题，超出规则的转给人工处理。', 'Responde las dudas de los jugadores con el contenido aprobado por la casa y pasa a un humano lo que se sale de la regla.'),
 "Copiloto do atendente": ('Agent copilot', '客服副驾', 'Copiloto del agente'),
 "Resume a conversa, identifica o assunto e sugere a resposta. O atendente aprova com um clique.": ('Summarizes the conversation, identifies the topic and suggests a reply. Your agent approves with one click.', '总结对话、识别主题并建议回复，客服一键批准。', 'Resume la conversación, identifica el tema y sugiere la respuesta. El agente aprueba con un clic.'),
 "Analista do dono": ('Owner’s analyst', '老板的数据分析', 'Analista del dueño'),
 "Explica por que um número subiu ou caiu, com período e fonte, e sugere o próximo passo.": ('Explains why a number went up or down, with period and source, and suggests the next step.', '解释某个数字为什么涨或跌，注明时间段和来源，并建议下一步。', 'Explica por qué un número subió o bajó, con período y fuente, y sugiere el próximo paso.'),
 "Campanhas": ('Campaigns', '营销文案', 'Campañas'),
 "Escreve, traduz e adapta mensagens para WhatsApp, e-mail, push e pop-up, sempre com aprovação.": ('Writes, translates and adapts messages for WhatsApp, email, push and pop-up, always with approval.', '为 WhatsApp、邮件、推送和弹窗撰写、翻译和改写消息，始终需要批准。', 'Escribe, traduce y adapta mensajes para WhatsApp, correo, push y pop-up, siempre con aprobación.'),
 "Imagens": ('Images', '活动图片', 'Imágenes'),
 "Cria a arte dos bônus e das campanhas com as cores e o logo da sua casa, em todos os formatos.": ('Creates bonus and campaign artwork with your house’s colors and logo, in every format.', '用你平台的颜色和标志制作彩金和活动图片，各种尺寸都有。', 'Crea el arte de los bonos y campañas con los colores y el logo de su casa, en todos los formatos.'),
 "Operação": ('Operations', '运营监控', 'Operación'),
 "Vigia filas, depósitos, saques e eventos atrasados e abre alerta ou tarefa antes de virar problema.": ('Watches queues, deposits, withdrawals and late events, and opens an alert or task before it becomes a problem.', '盯着队列、充值、提现和延迟事件，在出问题之前发出提醒或创建任务。', 'Vigila filas, depósitos, retiros y eventos atrasados, y abre una alerta o tarea antes de que sea un problema.'),
 "Influenciadores": ('Influencers', '主播代理', 'Influencers'),
 "Resume desempenho e comissões de cada parceiro e aponta divergências antes do pagamento.": ('Summarizes each partner’s performance and commissions and flags discrepancies before payout.', '汇总每个合作方的表现和佣金，在结算前指出差异。', 'Resume el desempeño y las comisiones de cada socio y señala diferencias antes del pago.'),
 "Configuração": ('Setup', '配置向导', 'Configuración'),
 "Guia a instalação, a conexão da casa e os canais, e explica erros com base na documentação.": ('Guides installation, connecting your house and channels, and explains errors based on the documentation.', '引导安装、对接平台和渠道，并根据文档解释错误。', 'Guía la instalación, la conexión de la casa y los canales, y explica errores con base en la documentación.'),
 "Supervisor": ('Supervisor', '总管', 'Supervisor'),
 "Coordena todos os agentes: limites, fila única de aprovação, histórico e custo de cada um.": ('Coordinates all agents: limits, a single approval queue, history and the cost of each one.', '统筹所有助手：上限、统一审批队列、历史记录和每个助手的成本。', 'Coordina todos los agentes: límites, fila única de aprobación, historial y costo de cada uno.'),
 "Chega na próxima atualização, incluída na licença": ('Coming in the next update, included in the license', '下次更新上线，授权已包含', 'Llega en la próxima actualización, incluida en la licencia'),
 "Quanto a sua casa economiza": ('How much your house saves', '你的平台能省多少', 'Cuánto ahorra su casa'),
 "Estimativa": ('Estimate', '估算', 'Estimación'),
 "Pessoas no atendimento e suporte": ('People in customer service and support', '客服和支持人员数', 'Personas en atención y soporte'),
 "Custo mensal por pessoa": ('Monthly cost per person', '每人每月成本', 'Costo mensual por persona'),
 "Horas por semana do gerente em campanhas e relatórios": ('Manager hours per week on campaigns and reports', '经理每周花在活动和报表上的小时数', 'Horas por semana del gerente en campañas e informes'),
 "Valor da hora do gerente": ('Manager’s hourly cost', '经理每小时成本', 'Valor de la hora del gerente'),
 "Parte do trabalho repetitivo que os agentes assumem": ('Share of repetitive work the agents take over', '助手接手的重复性工作比例', 'Parte del trabajo repetitivo que asumen los agentes'),
 "Premissa ajustável. Os agentes tiram o trabalho repetitivo; as pessoas continuam decidindo e aprovando.": ('Adjustable assumption. The agents take the repetitive work; people keep deciding and approving.', '可调整的假设。助手接手重复性工作，决定和批准仍由人来做。', 'Supuesto ajustable. Los agentes se llevan el trabajo repetitivo; las personas siguen decidiendo y aprobando.'),
 "Estimativa por mês": ('Estimate per month', '每月估算', 'Estimación por mes'),
 "Estimativa por ano": ('Estimate per year', '每年估算', 'Estimación por año'),
 "Equipe": ('Team', '团队', 'Equipo'),
 "Gerente": ('Manager', '经理', 'Gerente'),
 "Quero os agentes na minha casa": ('I want the agents in my house', '我想在平台上用这些助手', 'Quiero los agentes en mi casa'),
})
