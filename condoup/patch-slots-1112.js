// Patch do staging FREjT3 (Condo UP), 11/12/2026: qualificação com slots, sem trava no transbordo, buffer no hall.
// Lê o workflow vindo do nó anterior (n8n API: get), aplica trocas exatas e falha se alguma âncora não existir.
const wf = $input.first().json;
const ALVO = 'FREjT3Kbc6vyJA2k';
if (wf.id !== ALVO) throw new Error('workflow errado: ' + wf.id);
const nodes = JSON.parse(JSON.stringify(wf.nodes));
const conns = JSON.parse(JSON.stringify(wf.connections));
const relatorio = [];
const no = (nome) => { const n = nodes.find((x) => x.name === nome); if (!n) throw new Error('nó não achado: ' + nome); return n; };
const troca = (texto, velho, novo, rotulo) => {
  const vezes = texto.split(velho).length - 1;
  if (vezes !== 1) throw new Error('âncora ' + rotulo + ' achada ' + vezes + 'x');
  relatorio.push('ok ' + rotulo);
  return texto.replace(velho, () => novo);
};
if (nodes.some((x) => x.name === 'CONTEXTO: Ler slots')) throw new Error('patch já aplicado');

// 1. ESTADO: Comando e reset ganha a chave dos slots.
{
  const n = no('ESTADO: Comando e reset');
  n.parameters.jsonOutput = troca(n.parameters.jsonOutput, "    chave_turno: chave('turno'),",
    "    chave_turno: chave('turno'),\n    // Slots da conversa (local da Condo UP, 11/12): o que a pessoa já informou, em JSON. Escrito por CRM: Gravar slots.\n    chave_slots: chave('slots'),", 'comando-chave');
}

// 2. BUFFER: Esperar vale também no hall (o hall entra como eval, mas é conversa de WhatsApp de verdade).
{
  const n = no('BUFFER: Esperar');
  n.parameters.amount = troca(n.parameters.amount, 'if (c.eval.ativo === true) return 0;',
    "// Hall 3455 entra como eval, mas é WhatsApp de verdade: o buffer vale (11/12).\n  if (c.eval.ativo === true && c.msg.canal !== 'hall') return 0;", 'buffer-hall');
}

// 3. ENVIO: Montar envio descarta resposta superada também no hall.
{
  const n = no('ENVIO: Montar envio');
  n.parameters.jsonOutput = troca(n.parameters.jsonOutput, 'const descartado = !emEval && (mensagens.length',
    "const descartado = (!emEval || c.msg.canal === 'hall') && (mensagens.length", 'envio-descarte-hall');
}

// 4. Schema de saída: slots e passar_para_larissa.
{
  const n = no('AGENTE: Modelo');
  const sc = JSON.parse(n.parameters.options.textFormat.textOptions.schema);
  const CAMPOS = ['condominio', 'bloco', 'unidade', 'nome', 'papel', 'local', 'ocorrencia', 'desde_quando', 'afeta_outros', 'gravidade', 'fotos', 'contato'];
  const props = {};
  CAMPOS.forEach((k) => { props[k] = { type: 'string' }; });
  props.outros = { type: 'array', items: { type: 'string' } };
  sc.properties.slots = { type: 'object', additionalProperties: false, required: CAMPOS.concat(['outros']), properties: props,
    description: 'Tudo o que a pessoa já informou nesta conversa (R-116). Campo sem informação fica vazio. Nunca apague dado já coletado, salvo correção da pessoa.' };
  sc.properties.passar_para_larissa = { type: 'boolean', description: 'true só no turno da passagem para a Larissa (R-115).' };
  sc.required = sc.required.concat(['slots', 'passar_para_larissa']);
  n.parameters.options.textFormat.textOptions.schema = JSON.stringify(sc);
  relatorio.push('ok schema');
}

// 5. System prompt.
{
  const n = no('AGENTE: Agente');
  let p = n.parameters.options.systemMessage;
  p = troca(p, 'R-11 Transbordo: quando for passar para a equipe (pedido de pessoa ou sem_informacao = true), avise o lead e termine a resposta com a frase de prazo que vier no CONTEXTO DO TURNO (dentro ou fora do horário). Não faça pergunta nesse turno, nem depois da frase: a partir daí quem responde é a equipe.',
    'R-11 Transbordo: quando for passar para a equipe (pedido de pessoa, ou passar_para_larissa = true pela R-115), avise o lead e termine a resposta com a frase de prazo que vier no CONTEXTO DO TURNO (dentro ou fora do horário). Não faça pergunta nesse turno nem depois da frase. Depois da passagem a conversa continua com você até a Larissa responder: se a pessoa escrever de novo, responda, guarde nos slots o que ela trouxer e diga que vai junto para a Larissa.', 'R-11');
  p = troca(p, 'sem_informacao (R-02, com R-11); depois as demais.', 'passagem para a Larissa (R-115, com R-11); depois as demais.', 'R-22');
  p = troca(p, 'Relato de problema: agradeça o aviso e diga em uma frase curta que vai repassar para a Larissa, com o local (ex.:',
    'Relato de problema: agradeça o aviso e qualifique pela R-114; só na passagem (R-115) diga que vai repassar para a Larissa, com o local (ex.:', 'R-106a');
  p = troca(p, 'Só pergunte o que faltar para localizar.', 'Pergunte o que faltar pela R-114.', 'R-106b');
  p = troca(p, 'Se a pessoa continuar falando da urgência, siga orientando pela base.',
    'Se a pessoa continuar falando da urgência, siga orientando pela base. A urgência já sai marcada para a Larissa no primeiro turno; depois da orientação, complete pela R-114 o que a Larissa precisa (local exato, se há alguém em risco, desde quando), uma pergunta por resposta, e passe pela R-115.', 'R-107');
  p = troca(p, '\nR-110 Tipo de contato',
    '\nR-114 Qualificação antes de passar para a Larissa: em relato de problema, reclamação, urgência ou pedido que a Larissa decide, colete antes de passar o que ela precisa para agir, uma pergunta por resposta (R-17), pulando o que os DADOS JÁ COLETADOS, a mensagem ou o histórico já trazem (R-15): condomínio; bloco e unidade (ou se é área comum); o que está acontecendo e o local exato; desde quando ou se é agora; se afeta outras unidades, a área comum ou se alguém corre risco; foto ou vídeo quando ajudar a Larissa a ver o problema (peça uma vez só, é opcional). No máximo 4 perguntas por situação. Se a pessoa não souber, não quiser responder ou mostrar pressa ou irritação, pare de perguntar e siga com o que tem. Nome: pergunte uma vez, junto de outra pergunta, só se ainda não souber. Várias mensagens seguidas sobre a mesma situação são uma situação só. Dúvida que você responde pela ficha ou pela base não precisa de qualificação: responda.\n'
    + 'R-115 Fechamento e passagem: com os dados da R-114 completos (ou quando a pessoa parar de responder às perguntas), confirme em uma frase o que vai para a Larissa (ex.: "Anotei: vazamento no teto do banheiro do 302, bloco B, desde ontem, vindo do apartamento de cima.") e pergunte se há mais alguma informação ou outro assunto. Só quando a pessoa disser que é só isso, ou responder sem nada novo, marque passar_para_larissa = true, diga que vai repassar para a Larissa e termine com a frase de prazo (R-11). Se ela trouxer outro assunto, trate-o antes de passar (com a R-114 se for outro problema). Pedido claro de pessoa (R-06) passa na hora, sem fechamento. sem_informacao = true marca a dúvida que só a Larissa responde: ela vai junto na mesma passagem, depois da coleta, e não passa a conversa sozinha.\n'
    + 'R-116 Slots: em todo turno, devolva em slots tudo o que a pessoa já informou na conversa (os DADOS JÁ COLETADOS mais o que chegou agora), resumido com as palavras dela: condominio, bloco, unidade, nome, papel (morador, inquilino, prestador, conselheiro, funcionário...), local, ocorrencia (o que está acontecendo), desde_quando, afeta_outros, gravidade (o que a pessoa disse sobre risco ou pressa), fotos (recebida, pedida, não tem), contato (outro telefone ou melhor horário, se ela der). Campo sem informação fica vazio. Em outros, guarde em frases curtas qualquer outra informação útil para a Larissa que não cabe nos campos (ex.: "vizinho do 402 não responde", "já reclamou na administradora"). Nunca apague um dado já coletado; se a pessoa corrigir, vale a correção. Os slots não aparecem para a pessoa.\nR-110 Tipo de contato', 'R-114-116');
  p = troca(p, 'perfil_contato: o tipo de contato da R-110, ou vazio.',
    'perfil_contato: o tipo de contato da R-110, ou vazio.\nslots: os dados da conversa (R-116), em todo turno.\npassar_para_larissa: true só no turno da passagem da R-115 (ou do pedido de pessoa); fora disso, false.', 'SAIDA');
  n.parameters.options.systemMessage = p;

  // Prompt do usuário: DADOS JÁ COLETADOS antes da MENSAGEM DO LEAD.
  n.parameters.text = troca(n.parameters.text, "={{ $('CONTEXTO: Mensagem do turno').first().json.texto }}{{ $('ESTADO: Decisão').first().json.furou_trava === true",
    "={{ (() => {\n  // Slots da conversa (local da Condo UP, 11/12): entram antes da MENSAGEM DO LEAD para o agente não perguntar de novo.\n  const base = $('CONTEXTO: Mensagem do turno').first().json.texto;\n  const limpar = $('ESTADO: Comando e reset').first().json.limpar === true;\n  let slots = {};\n  try {\n    const v = !limpar && $('CONTEXTO: Ler slots').isExecuted ? $('CONTEXTO: Ler slots').first().json.slots : '';\n    slots = typeof v === 'string' && v !== '' ? JSON.parse(v) : (v && typeof v === 'object' ? v : {});\n  } catch (erro) { slots = {}; }\n  const linhas = Object.entries(slots || {}).filter(([k, v]) => (Array.isArray(v) ? v.length > 0 : String(v || '').trim() !== '')).map(([k, v]) => '- ' + k + ': ' + (Array.isArray(v) ? v.join('; ') : String(v)));\n  const jaComLarissa = $('ESTADO: Ler ficha').first().json.estado_atendimento === 'aguardando_humano';\n  const bloco = 'DADOS JÁ COLETADOS NESTA CONVERSA (slots; não pergunte de novo):\\n' + (linhas.length > 0 ? linhas.join('\\n') : 'nenhum')\n    + (jaComLarissa ? '\\nSituação: esta conversa já foi passada para a Larissa. Continue atendendo: responda, guarde nos slots o que a pessoa trouxer de novo e diga que vai junto para a Larissa, sem repetir a frase de prazo e sem marcar passar_para_larissa de novo para o mesmo assunto.' : '');\n  return base.includes('\\nMENSAGEM DO LEAD\\n') ? base.replace('\\nMENSAGEM DO LEAD\\n', '\\n' + bloco + '\\n\\nMENSAGEM DO LEAD\\n') : base + '\\n\\n' + bloco;\n})() }}{{ $('ESTADO: Decisão').first().json.furou_trava === true", 'agente-texto');
}

// 6. CRM: Decisão.
{
  const n = no('CRM: Decisão');
  let j = n.parameters.jsonOutput;
  j = troca(j, '  // Tabela de etiquetas (etiquetas_condoup_v2)',
    "  // Slots da conversa (local da Condo UP, 11/12): o que a pessoa já informou, lido do Redis por CONTEXTO: Ler slots.\n"
    + "  // O agente devolve os slots completos a cada turno; aqui eles se juntam aos anteriores (vazio não apaga) e saem para CRM: Gravar slots.\n"
    + "  const limparSlots = $('ESTADO: Comando e reset').first().json.limpar === true;\n"
    + "  const lerSlots = (v) => { try { const o = typeof v === 'string' && v !== '' ? JSON.parse(v) : (v && typeof v === 'object' ? v : {}); return o && typeof o === 'object' ? o : {}; } catch (erro) { return {}; } };\n"
    + "  const slotsAntes = !limparSlots && $('CONTEXTO: Ler slots').isExecuted ? lerSlots($('CONTEXTO: Ler slots').first().json.slots) : {};\n"
    + "  const CAMPOS_SLOT = ['condominio', 'bloco', 'unidade', 'nome', 'papel', 'local', 'ocorrencia', 'desde_quando', 'afeta_outros', 'gravidade', 'fotos', 'contato'];\n"
    + "  const slotsNovos = e.origem === 'agente' && s && s.slots && typeof s.slots === 'object' ? s.slots : {};\n"
    + "  const outrosAntes = Array.isArray(slotsAntes.outros) ? slotsAntes.outros.map((x) => String(x || '').trim()).filter((x) => x !== '') : [];\n"
    + "  const slots = {};\n"
    + "  CAMPOS_SLOT.forEach((k) => { const novo = String(slotsNovos[k] || '').trim(); slots[k] = novo !== '' ? novo : String(slotsAntes[k] || ''); });\n"
    + "  slots.outros = Array.from(new Set(outrosAntes.concat((Array.isArray(slotsNovos.outros) ? slotsNovos.outros : []).map((x) => String(x || '').trim()).filter((x) => x !== '')))).slice(-12);\n"
    + "  const mudouSlots = CAMPOS_SLOT.filter((k) => slots[k] !== String(slotsAntes[k] || '')).concat(slots.outros.length !== outrosAntes.length ? ['outros'] : []);\n"
    + "  // Conversa já passada para a Larissa: o agente segue atendendo e o que chegar de novo vira complemento da mesma nota.\n"
    + "  const jaComLarissa = lido.estado_atendimento === 'aguardando_humano';\n"
    + "  // Trava no transbordo (padrão do template) fica desligada na Condo UP: só a fala da Larissa cala o agente (config trava_no_transbordo).\n"
    + "  const travaNoTransbordo = String(c.cfg.trava_no_transbordo || '') === 'true';\n\n"
    + '  // Tabela de etiquetas (etiquetas_condoup_v2)', 'crm-slots');
  j = troca(j, "      transbordo = 'pedido_pessoa';", "      transbordo = jaComLarissa ? '' : 'pedido_pessoa';", 'crm-pedido');
  j = troca(j, "    } else if (s.sem_informacao === true || linhasAgente.some((l) => l.passaParaHumano === true)) {\n      // Dado que falta, ou intenção que a tabela manda passar para a Larissa (urgência, decisão do Augusto 29/11).\n      decisao = { estado_atendimento: 'aguardando_humano' };\n      transbordo = s.sem_informacao === true ? 'sem_informacao' : 'urgencia';\n    }",
    "    } else if (s.passar_para_larissa === true && !jaComLarissa) {\n      // Passagem depois da qualificação e do fechamento (R-114 e R-115, 11/12). Dado que falta (sem_informacao) e urgência\n      // não passam mais a conversa sozinhos: a urgência avisa a Larissa na hora pela linha avisaEquipe e o agente segue coletando.\n      decisao = { estado_atendimento: 'aguardando_humano' };\n      transbordo = s.sem_informacao === true ? 'sem_informacao' : (linhasAgente.some((l) => l.passaParaHumano === true) || String(s.intencao_atual || '') === 'urgencia') ? 'urgencia' : 'relato';\n    } else if (jaComLarissa) {\n      // Já passada para a Larissa: continua marcada para ela, sem nova passagem.\n      decisao = { estado_atendimento: 'aguardando_humano' };\n    }", 'crm-decisao');
  j = troca(j, "if (decisao.estado_atendimento === 'aguardando_humano' && !furouTrava) trava = criar('aguardando_humano', horas('trava_humana_horas', 24));",
    "if (decisao.estado_atendimento === 'aguardando_humano' && !furouTrava && travaNoTransbordo) trava = criar('aguardando_humano', horas('trava_humana_horas', 24));", 'crm-trava');
  j = troca(j, "fora_de_tema: 'o assunto não é do atendimento automático' };",
    "fora_de_tema: 'o assunto não é do atendimento automático', relato: 'relato completo para a Larissa avaliar', urgencia: 'situação urgente para a Larissa' };", 'crm-rotulos');
  j = troca(j, 'const temNota = notaTransbordo || notaAviso;',
    "// Complemento (11/12): conversa já com a Larissa e a pessoa trouxe dado novo. Uma nota curta, só com o que mudou no resumo.\n  const notaComplemento = grava && !notaTransbordo && !notaAviso && jaComLarissa && e.origem === 'agente' && mudouSlots.length > 0;\n  const temNota = notaTransbordo || notaAviso || notaComplemento;", 'crm-temnota');
  j = troca(j, 'const linhaMotivo = avisaLinha !== null ? textoAviso',
    "const linhaMotivo = notaComplemento ? 'Complemento: novas informações desta conversa' : avisaLinha !== null ? textoAviso", 'crm-motivo');
  j = troca(j, "  const partes = [\n    ['👤 Nome', s.lead_nome || fichaLida.nome],\n    ['🎯 Assunto', s.lead_interesse || fichaLida.interesse],\n    ['📝 Resumo', s.resumo_conversa || fichaLida.resumo],\n    ['💬 Sua última mensagem', ultima],\n  ]",
    "  // Resumo rico (11/12): os slots da conversa entram campo a campo; campo vazio não aparece.\n  const sx = s || {};\n  const unidadeTxt = [slots.bloco ? 'bloco ' + slots.bloco : '', slots.unidade].filter((x) => x).join(', ');\n  const partes = [\n    ['👤 Nome', sx.lead_nome || slots.nome || fichaLida.nome],\n    ['🙋 Quem é', slots.papel],\n    ['🏢 Condomínio', slots.condominio],\n    ['🚪 Unidade', unidadeTxt],\n    ['🎯 Assunto', sx.lead_interesse || fichaLida.interesse],\n    ['📍 Local', slots.local],\n    ['❗ O que acontece', slots.ocorrencia],\n    ['⏱️ Desde quando', slots.desde_quando],\n    ['⚠️ Risco ou alcance', [slots.afeta_outros, slots.gravidade].filter((x) => x).join('; ')],\n    ['📷 Fotos', slots.fotos],\n    ['📞 Contato', slots.contato],\n    ['➕ Outras informações', slots.outros.join('; ')],\n    ['📝 Resumo', sx.resumo_conversa || fichaLida.resumo],\n    ['💬 Sua última mensagem', ultima],\n  ]", 'crm-partes');
  j = troca(j, "  if (notaAviso) acoes.push('aviso_equipe');", "  if (notaAviso) acoes.push('aviso_equipe');\n  if (notaComplemento) acoes.push('complemento_larissa');", 'crm-acoes');
  j = troca(j, "    etapa_crm_id: String(linha.etapaCrmId || ''),\n    acoes,",
    "    etapa_crm_id: String(linha.etapaCrmId || ''),\n    // Slots (11/12): grava no Redis quando mudaram ou no reset. 30 dias de validade.\n    slots,\n    slots_json: JSON.stringify(slots),\n    grava_slots: limparSlots || (e.origem === 'agente' && mudouSlots.length > 0),\n    slots_mudaram: mudouSlots,\n    acoes,", 'crm-saida');
  n.parameters.jsonOutput = j;
}

// 7. Nós novos: CONTEXTO: Ler slots (clone de ESTADO: Ler trava), CRM: Grava slots? (clone de CRM: Cria trava?), CRM: Gravar slots (clone de CRM: Criar trava).
const clonar = (origem, nome, dx, dy) => {
  const o = no(origem);
  const n = JSON.parse(JSON.stringify(o));
  n.name = nome;
  n.id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : (o.id + '-s' + Math.floor(Math.random() * 1e9));
  n.position = [o.position[0] + dx, o.position[1] + dy];
  delete n.webhookId;
  return n;
};
const original = { lerTrava: JSON.parse(JSON.stringify(no('ESTADO: Ler trava').parameters)), criaTravaIf: JSON.parse(JSON.stringify(no('CRM: Cria trava?').parameters)), criarTrava: JSON.parse(JSON.stringify(no('CRM: Criar trava').parameters)) };
const lerSlots = clonar('ESTADO: Ler trava', 'CONTEXTO: Ler slots', 0, 0);
const fichaHist = no('CONTEXTO: Ler ficha e histórico');
lerSlots.position = [fichaHist.position[0] + 100, fichaHist.position[1] + 220];
lerSlots.parameters.key = "={{ $('ESTADO: Comando e reset').first().json.chave_slots }}";
lerSlots.parameters.propertyName = 'slots';
const gravar = clonar('CRM: Criar trava', 'CRM: Gravar slots', 0, 0);
const gravaIf = clonar('CRM: Cria trava?', 'CRM: Grava slots?', 0, 0);
const gf = no('CRM: Gravar ficha');
gravaIf.position = [gf.position[0] + 100, gf.position[1] + 220];
gravar.position = [gf.position[0] + 320, gf.position[1] + 220];
gravar.parameters.key = "={{ $('ESTADO: Comando e reset').first().json.chave_slots }}";
gravar.parameters.value = "={{ $('CRM: Decisão').first().json.slots_json }}";
if ('ttl' in gravar.parameters) gravar.parameters.ttl = 2592000;
if ('expire' in gravar.parameters) gravar.parameters.expire = true;
// Condição do IF: grava_slots.
const cond = gravaIf.parameters.conditions && Array.isArray(gravaIf.parameters.conditions.conditions) ? gravaIf.parameters.conditions.conditions : null;
if (!cond || cond.length !== 1) throw new Error('IF clonado inesperado: ' + JSON.stringify(gravaIf.parameters));
cond[0].leftValue = "={{ $('CRM: Decisão').first().json.grava_slots === true }}";
cond[0].id = 'crm-grava-slots';
nodes.push(lerSlots, gravaIf, gravar);

// 8. Ligações: Ler ficha e histórico -> Ler slots -> (sucessores); Gravar ficha -> Grava slots? -> true: Gravar slots -> (sucessores) / false: (sucessores).
const sucessores = (nome) => { const c = conns[nome]; if (!c || !c.main || c.main.length !== 1) throw new Error('ligação inesperada em ' + nome + ': ' + JSON.stringify(c)); return c.main[0]; };
const posFicha = sucessores('CONTEXTO: Ler ficha e histórico');
conns['CONTEXTO: Ler ficha e histórico'] = { main: [[{ node: 'CONTEXTO: Ler slots', type: 'main', index: 0 }]] };
conns['CONTEXTO: Ler slots'] = { main: [posFicha] };
const posGravar = sucessores('CRM: Gravar ficha');
conns['CRM: Gravar ficha'] = { main: [[{ node: 'CRM: Grava slots?', type: 'main', index: 0 }]] };
conns['CRM: Grava slots?'] = { main: [[{ node: 'CRM: Gravar slots', type: 'main', index: 0 }], posGravar] };
conns['CRM: Gravar slots'] = { main: [posGravar] };
relatorio.push('pos ficha: ' + JSON.stringify(posFicha), 'pos gravar ficha: ' + JSON.stringify(posGravar));

const settings = {};
['executionOrder', 'timezone', 'saveManualExecutions', 'callerPolicy', 'callerIds', 'errorWorkflow', 'saveDataErrorExecution', 'saveDataSuccessExecution', 'saveExecutionProgress', 'executionTimeout', 'availableInMCP'].forEach((k) => { if (wf.settings && wf.settings[k] !== undefined) settings[k] = wf.settings[k]; });
return [{ json: { relatorio, original, versao_lida: wf.versionId, novos: { lerSlots: lerSlots.parameters, gravaIf: gravaIf.parameters, gravar: gravar.parameters }, workflow: { name: wf.name, nodes, connections: conns, settings } } }];
