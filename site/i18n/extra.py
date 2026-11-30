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
