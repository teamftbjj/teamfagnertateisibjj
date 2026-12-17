// Configuração do cliente Supabase utilizando as chaves do config.js
const supabaseUrl = window.SUPABASE_URL;
const supabaseKey = window.SUPABASE_ANON_KEY;
const client = supabase.createClient(supabaseUrl, supabaseKey);



// ==========================================
// PRÉ-VALIDAÇÃO DE REDE, SESSÃO E PERMISSÕES
// ==========================================
function obterConfigApp() {
  return window.APP_CONFIG || {};
}

function usuarioEhAdmin() {
  return perfilAtualCache?.role === 'admin';
}

function validarRedeOnline(mensagem = 'Sem conexão com a internet. Verifique o sinal e tente novamente.') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (typeof showToast === 'function') {
      showToast(mensagem, 'error');
    }
    return false;
  }
  return true;
}

async function validarAcaoCritica({
  requerSessao = true,
  requerAdmin = false,
  rotuloAcao = 'executar esta ação',
  mensagemOffline = 'Sem conexão com a internet para ' + rotuloAcao + '.'
} = {}) {
  if (!validarRedeOnline(mensagemOffline)) {
    return { ok: false, motivo: 'offline', session: null };
  }

  let session = null;
  if (requerSessao || requerAdmin) {
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session) {
      if (typeof showToast === 'function') {
        showToast('Sessão expirada ou inválida. Faça login novamente.', 'error');
      }
      return { ok: false, motivo: 'sem_sessao', session: null };
    }
    session = data.session;

    if (!perfilAtualCache || String(perfilAtualCache.id) !== String(session.user.id)) {
      if (typeof carregarPerfil === 'function') {
        await carregarPerfil(session.user.id);
      }
    }
  }

  if (requerAdmin && !usuarioEhAdmin()) {
    if (typeof showToast === 'function') {
      showToast('Você não tem permissão de administrador para ' + rotuloAcao + '.', 'error');
    }
    return { ok: false, motivo: 'sem_permissao', session };
  }

  return { ok: true, motivo: null, session };
}

// ==========================================
// FEEDBACK VISUAL (CARREGAMENTO + TOAST) E ANTI-CLIQUE DUPLO
// ==========================================
function setButtonLoading(button, isLoading, loadingText = "Processando...") {
  if (!button) return;

  if (isLoading) {
    if (!button.dataset.originalHtml) {
      button.dataset.originalHtml = button.innerHTML;
    }
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.classList.add("btn-loading");
    button.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${loadingText}</span>`;
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.classList.remove("btn-loading");
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

function showToast(message, type = "info", duration = 3500) {
  let container = document.getElementById("ux-toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "ux-toast-container";
    container.setAttribute("aria-live", "polite");
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = `ux-toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add("show");
  });

  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 220);
  }, duration);
}

// ==========================================
// CACHE LOCAL DE DADOS RECENTES (RESILIÊNCIA OFFLINE)
// ==========================================
const CACHE_DADOS_PREFIXO = "ftbjj_recent_v1_";
const CACHE_DADOS_TTL_PADRAO_MS = 1000 * 60 * 60 * 24; // 24 horas

function montarChaveCacheDados(chave, userId = null) {
  const escopoUsuario = userId ? String(userId) : (perfilAtualCache?.id ? String(perfilAtualCache.id) : "anon");
  return `${CACHE_DADOS_PREFIXO}${escopoUsuario}_${String(chave)}`;
}

function salvarDadosRecentesCache(chave, dados, { userId = null } = {}) {
  if (typeof localStorage === "undefined") return;
  try {
    const payload = {
      savedAt: Date.now(),
      data: dados
    };
    localStorage.setItem(montarChaveCacheDados(chave, userId), JSON.stringify(payload));
  } catch (err) {
    console.warn("[Cache] Não foi possível salvar dados recentes:", chave, err);
  }
}

function lerDadosRecentesCache(chave, { userId = null, maxAgeMs = CACHE_DADOS_TTL_PADRAO_MS } = {}) {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(montarChaveCacheDados(chave, userId));
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.savedAt !== "number" || !("data" in parsed)) {
      return null;
    }

    const expirado = maxAgeMs > 0 && (Date.now() - parsed.savedAt) > maxAgeMs;
    return {
      data: parsed.data,
      savedAt: parsed.savedAt,
      expirado
    };
  } catch (err) {
    console.warn("[Cache] Falha ao ler dados recentes:", chave, err);
    return null;
  }
}

async function consultarComCacheRecente({
  chave,
  fetcher,
  userId = null,
  maxAgeMs = CACHE_DADOS_TTL_PADRAO_MS,
  onCacheHit = null,
  avisoOffline = "A mostrar dados guardados recentemente (sem ligação estável)."
}) {
  const cacheEntry = lerDadosRecentesCache(chave, { userId, maxAgeMs });

  if (typeof navigator !== "undefined" && navigator.onLine === false && cacheEntry && !cacheEntry.expirado) {
    if (typeof onCacheHit === "function") onCacheHit(cacheEntry.data, { fromCache: true, offline: true });
    if (typeof showToast === "function") showToast(avisoOffline, "info", 3000);
    return cacheEntry.data;
  }

  try {
    const dadosFrescos = await fetcher();
    salvarDadosRecentesCache(chave, dadosFrescos, { userId });
    return dadosFrescos;
  } catch (err) {
    if (cacheEntry && !cacheEntry.expirado) {
      if (typeof onCacheHit === "function") onCacheHit(cacheEntry.data, { fromCache: true, offline: true });
      if (typeof showToast === "function") showToast(avisoOffline, "info", 3000);
      return cacheEntry.data;
    }
    throw err;
  }
}

// ==========================================
// LOCALIDADES DO BRASIL (IBGE - ESTADOS E CIDADES)
// ==========================================
const ESTADOS_BRASIL_FALLBACK = [
  { id: 12, sigla: 'AC', nome: 'Acre' },
  { id: 27, sigla: 'AL', nome: 'Alagoas' },
  { id: 16, sigla: 'AP', nome: 'Amapá' },
  { id: 13, sigla: 'AM', nome: 'Amazonas' },
  { id: 29, sigla: 'BA', nome: 'Bahia' },
  { id: 23, sigla: 'CE', nome: 'Ceará' },
  { id: 53, sigla: 'DF', nome: 'Distrito Federal' },
  { id: 32, sigla: 'ES', nome: 'Espírito Santo' },
  { id: 52, sigla: 'GO', nome: 'Goiás' },
  { id: 21, sigla: 'MA', nome: 'Maranhão' },
  { id: 51, sigla: 'MT', nome: 'Mato Grosso' },
  { id: 50, sigla: 'MS', nome: 'Mato Grosso do Sul' },
  { id: 31, sigla: 'MG', nome: 'Minas Gerais' },
  { id: 15, sigla: 'PA', nome: 'Pará' },
  { id: 25, sigla: 'PB', nome: 'Paraíba' },
  { id: 41, sigla: 'PR', nome: 'Paraná' },
  { id: 26, sigla: 'PE', nome: 'Pernambuco' },
  { id: 22, sigla: 'PI', nome: 'Piauí' },
  { id: 33, sigla: 'RJ', nome: 'Rio de Janeiro' },
  { id: 24, sigla: 'RN', nome: 'Rio Grande do Norte' },
  { id: 43, sigla: 'RS', nome: 'Rio Grande do Sul' },
  { id: 11, sigla: 'RO', nome: 'Rondônia' },
  { id: 14, sigla: 'RR', nome: 'Roraima' },
  { id: 42, sigla: 'SC', nome: 'Santa Catarina' },
  { id: 35, sigla: 'SP', nome: 'São Paulo' },
  { id: 28, sigla: 'SE', nome: 'Sergipe' },
  { id: 17, sigla: 'TO', nome: 'Tocantins' }
];

async function obterEstadosIBGE() {
  if (typeof cacheEstadosIBGE !== 'undefined' && Array.isArray(cacheEstadosIBGE) && cacheEstadosIBGE.length > 0) {
    return cacheEstadosIBGE;
  }

  const chaveStorage = 'ibge_estados_v1';

  for (const storage of [
    typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    typeof localStorage !== 'undefined' ? localStorage : null
  ]) {
    if (!storage) continue;
    try {
      const raw = storage.getItem(chaveStorage);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          cacheEstadosIBGE = parsed;
          return parsed;
        }
      }
    } catch (_) {}
  }

  try {
    const resp = await fetch(IBGE_ESTADOS_URL);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const dados = await resp.json();
    if (Array.isArray(dados) && dados.length > 0) {
      cacheEstadosIBGE = dados;
      for (const storage of [
        typeof sessionStorage !== 'undefined' ? sessionStorage : null,
        typeof localStorage !== 'undefined' ? localStorage : null
      ]) {
        if (!storage) continue;
        try {
          storage.setItem(chaveStorage, JSON.stringify(dados));
        } catch (_) {}
      }
      return dados;
    }
    throw new Error('Lista de estados vazia');
  } catch (err) {
    console.warn('IBGE estados indisponível, usando lista local de contingência:', err?.message || err);
    cacheEstadosIBGE = ESTADOS_BRASIL_FALLBACK;
    return ESTADOS_BRASIL_FALLBACK;
  }
}

if (typeof cacheCidadesIBGE === 'undefined' || !(cacheCidadesIBGE instanceof Map)) {
  var cacheCidadesIBGE = new Map();
}

const CIDADES_FALLBACK_POR_UF = {
  SP: [
    'Adamantina', 'Álvares Machado', 'Americana', 'Araçatuba', 'Araraquara', 'Araras',
    'Assis', 'Atibaia', 'Avaré', 'Barueri', 'Bauru', 'Birigui', 'Botucatu',
    'Bragança Paulista', 'Caiabu', 'Campinas', 'Carapicuíba', 'Catanduva', 'Cotia',
    'Cubatão', 'Diadema', 'Dracena', 'Embu das Artes', 'Fernandópolis', 'Ferraz de Vasconcelos',
    'Franca', 'Francisco Morato', 'Franco da Rocha', 'Guarujá', 'Guarulhos', 'Hortolândia',
    'Indaiatuba', 'Itapecerica da Serra', 'Itapetininga', 'Itapevi', 'Itaquaquecetuba',
    'Itu', 'Jacareí', 'Jandira', 'Jaú', 'Jundiaí', 'Leme', 'Limeira', 'Lins',
    'Lorena', 'Marília', 'Martinópolis', 'Mauá', 'Mogi das Cruzes', 'Mogi Guaçu',
    'Osasco', 'Ourinhos', 'Paulínia', 'Piracicaba', 'Poá', 'Praia Grande',
    'Presidente Bernardes', 'Presidente Epitácio', 'Presidente Prudente', 'Presidente Venceslau',
    'Rancharia', 'Regente Feijó', 'Ribeirão Pires', 'Ribeirão Preto', 'Rio Claro',
    'Salto', 'Santa Bárbara d\'Oeste', 'Santana de Parnaíba', 'Santo André', 'Santos',
    'São Bernardo do Campo', 'São Caetano do Sul', 'São Carlos', 'São João da Boa Vista',
    'São José do Rio Preto', 'São José dos Campos', 'São Paulo', 'São Vicente',
    'Sertãozinho', 'Sorocaba', 'Sumaré', 'Suzano', 'Taboão da Serra', 'Tatuí',
    'Taubaté', 'Teodoro Sampaio', 'Tupã', 'Valinhos', 'Várzea Paulista', 'Votorantim'
  ],
  PR: ['Curitiba', 'Londrina', 'Maringá', 'Ponta Grossa', 'Cascavel', 'Foz do Iguaçu'],
  MG: ['Belo Horizonte', 'Uberlândia', 'Contagem', 'Juiz de Fora', 'Betim', 'Montes Claros'],
  RJ: ['Rio de Janeiro', 'São Gonçalo', 'Duque de Caxias', 'Nova Iguaçu', 'Niterói', 'Campos dos Goytacazes'],
  MS: ['Campo Grande', 'Dourados', 'Três Lagoas', 'Corumbá', 'Ponta Porã', 'Naviraí']
};

async function obterCidadesIBGEPorUF(siglaUF) {
  const ufLimpa = String(siglaUF || '').trim().toUpperCase();
  if (!ufLimpa) return [];

  if (cacheCidadesIBGE.has(ufLimpa)) {
    const cachedMap = cacheCidadesIBGE.get(ufLimpa);
    if (Array.isArray(cachedMap) && cachedMap.length > 0) {
      return cachedMap;
    }
  }

  const sessionKey = `ibge_cidades_${ufLimpa}_v1`;
  for (const storage of [
    typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    typeof localStorage !== 'undefined' ? localStorage : null
  ]) {
    if (!storage) continue;
    try {
      const raw = storage.getItem(sessionKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          cacheCidadesIBGE.set(ufLimpa, parsed);
          return parsed;
        }
      }
    } catch (_) {}
  }

  try {
    const url = `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${encodeURIComponent(ufLimpa)}/municipios?orderBy=nome`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Falha ao consultar municípios no IBGE (HTTP ${resp.status})`);
    const dados = await resp.json();
    const lista = Array.isArray(dados) ? dados : [];

    if (lista.length > 0) {
      cacheCidadesIBGE.set(ufLimpa, lista);
      for (const storage of [
        typeof sessionStorage !== 'undefined' ? sessionStorage : null,
        typeof localStorage !== 'undefined' ? localStorage : null
      ]) {
        if (!storage) continue;
        try {
          storage.setItem(sessionKey, JSON.stringify(lista));
        } catch (_) {}
      }
      return lista;
    }

    throw new Error('Lista de municípios vazia');
  } catch (err) {
    console.warn(`IBGE cidades indisponível para ${ufLimpa}, usando fallback local:`, err?.message || err);
    const fallbackLista = (CIDADES_FALLBACK_POR_UF[ufLimpa] || []).map((nome) => ({ nome }));
    if (fallbackLista.length > 0) {
      cacheCidadesIBGE.set(ufLimpa, fallbackLista);
    }
    return fallbackLista;
  }
}

function extrairUFDeCidadeSalva(valorCidade) {
  if (!valorCidade || typeof valorCidade !== 'string') return '';
  const match = valorCidade.match(/[-/]\s*([A-Za-z]{2})\s*$/);
  return match ? match[1].toUpperCase() : '';
}

function limparNomeCidadeSalva(valorCidade) {
  if (!valorCidade || typeof valorCidade !== 'string') return '';
  return valorCidade.replace(/\s*[-/]\s*[A-Za-z]{2}\s*$/, '').trim();
}

async function popularSelectEstado(selectEstado, estadoSelecionado = '') {
  if (!selectEstado || selectEstado.tagName !== 'SELECT') return '';

  const valorAtual = estadoSelecionado || selectEstado.value || '';
  selectEstado.innerHTML = '<option value="">Carregando estados...</option>';
  let ufFinal = '';

  try {
    const estados = await obterEstadosIBGE();
    selectEstado.innerHTML = '<option value="">Selecione o estado (UF)</option>';

    estados.forEach((uf) => {
      const opt = document.createElement('option');
      opt.value = uf.sigla;
      opt.dataset.estadoNome = uf.nome;
      opt.textContent = `${uf.sigla} - ${uf.nome}`;
      if (valorAtual && valorAtual.trim().toUpperCase() === uf.sigla.toUpperCase()) {
        opt.selected = true;
        ufFinal = uf.sigla;
      }
      selectEstado.appendChild(opt);
    });

    if (!ufFinal && valorAtual) {
      const encontradaPorNome = estados.find(
        (uf) => uf.nome.toLowerCase() === valorAtual.trim().toLowerCase()
      );
      if (encontradaPorNome) {
        selectEstado.value = encontradaPorNome.sigla;
        ufFinal = encontradaPorNome.sigla;
      }
    }

    return ufFinal;
  } catch (err) {
    console.error('Erro ao carregar estados IBGE:', err);
    selectEstado.innerHTML = '<option value="">Selecione o estado (UF)</option>';
    const ufsFallback = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
    ufsFallback.forEach((sigla) => {
      const opt = document.createElement('option');
      opt.value = sigla;
      opt.textContent = sigla;
      if (valorAtual && valorAtual.trim().toUpperCase() === sigla) {
        opt.selected = true;
        ufFinal = sigla;
      }
      selectEstado.appendChild(opt);
    });
    return ufFinal;
  }
}

async function popularSelectCidade(selectCidade, siglaUF, cidadeSelecionada = '') {
  if (!selectCidade) return;

  if (selectCidade.tagName !== 'SELECT') {
    if (cidadeSelecionada) selectCidade.value = cidadeSelecionada;
    return;
  }

  const ufLimpa = String(siglaUF || '').trim().toUpperCase();
  const cidadeLimpa = String(limparNomeCidadeSalva(cidadeSelecionada) || '').trim();

  if (!ufLimpa) {
    selectCidade.innerHTML = '<option value="">Selecione o estado primeiro</option>';
    selectCidade.disabled = true;
    return;
  }

  selectCidade.disabled = true;
  selectCidade.innerHTML = '<option value="">Carregando cidades...</option>';

  try {
    const rawMunicipios = await obterCidadesIBGEPorUF(ufLimpa);
    const municipios = Array.isArray(rawMunicipios) ? rawMunicipios : [];

    selectCidade.innerHTML = '<option value="">Selecione a cidade</option>';

    let valorParaSelecionar = '';
    municipios.forEach((mun) => {
      const nomeMun = String(mun?.nome || '').trim();
      if (!nomeMun) return;

      const opt = document.createElement('option');
      opt.value = nomeMun;
      opt.textContent = nomeMun;
      if (cidadeLimpa && nomeMun.toLowerCase() === cidadeLimpa.toLowerCase()) {
        valorParaSelecionar = nomeMun;
      }
      selectCidade.appendChild(opt);
    });

    if (cidadeLimpa && !valorParaSelecionar) {
      const optExtra = document.createElement('option');
      optExtra.value = cidadeLimpa;
      optExtra.textContent = cidadeLimpa;
      selectCidade.prepend(optExtra);
      valorParaSelecionar = cidadeLimpa;
    }

    if (valorParaSelecionar) {
      selectCidade.value = valorParaSelecionar;
    }

    selectCidade.disabled = false;
  } catch (err) {
    console.warn('Falha ao carregar cidades IBGE, mantendo fallback:', err);
    selectCidade.innerHTML = '<option value="">Selecione a cidade</option>';
    if (cidadeLimpa) {
      const optFallback = document.createElement('option');
      optFallback.value = cidadeLimpa;
      optFallback.textContent = cidadeLimpa;
      selectCidade.appendChild(optFallback);
      selectCidade.value = cidadeLimpa;
    }
    selectCidade.disabled = false;
  }
}

async function definirEstadoECidade(selectEstado, selectCidade, estadoValor = '', cidadeValor = '') {
  const estadoNormalizado = String(estadoValor || '').trim().toUpperCase();
  const ufDetectada = estadoNormalizado || String(extrairUFDeCidadeSalva(cidadeValor) || '').trim().toUpperCase();
  const cidadeLimpa = String(limparNomeCidadeSalva(cidadeValor) || '').trim();

  if (selectEstado && selectEstado.tagName === 'SELECT') {
    let ufAplicada = ufDetectada;
    try {
      const aplicada = await popularSelectEstado(selectEstado, ufDetectada);
      if (aplicada) {
        ufAplicada = String(aplicada).trim().toUpperCase();
      }
    } catch (err) {
      console.warn('Falha ao popular select de estados:', err);
    }

    if (selectCidade) {
      if (selectCidade.tagName === 'SELECT') {
        try {
          await popularSelectCidade(selectCidade, ufAplicada || ufDetectada, cidadeLimpa);
        } catch (err) {
          console.warn('Falha ao popular select de cidades:', err);
          if (cidadeLimpa) {
            selectCidade.disabled = false;
            selectCidade.innerHTML = `<option value="${escapeHtml(cidadeLimpa)}">${escapeHtml(cidadeLimpa)}</option>`;
            selectCidade.value = cidadeLimpa;
          } else {
            selectCidade.innerHTML = '<option value="">Selecione o estado primeiro</option>';
            selectCidade.disabled = true;
          }
        }
      } else {
        selectCidade.value = cidadeLimpa;
      }
    }
    return;
  }

  if (selectCidade) {
    if (selectCidade.tagName === 'SELECT') {
      if (ufDetectada) {
        try {
          await popularSelectCidade(selectCidade, ufDetectada, cidadeLimpa);
        } catch (err) {
          console.warn('Falha ao popular select de cidades:', err);
          if (cidadeLimpa) {
            selectCidade.disabled = false;
            selectCidade.innerHTML = `<option value="${escapeHtml(cidadeLimpa)}">${escapeHtml(cidadeLimpa)}</option>`;
            selectCidade.value = cidadeLimpa;
          }
        }
      } else if (cidadeLimpa) {
        selectCidade.disabled = false;
        selectCidade.innerHTML = `<option value="${escapeHtml(cidadeLimpa)}">${escapeHtml(cidadeLimpa)}</option>`;
        selectCidade.value = cidadeLimpa;
      } else {
        selectCidade.innerHTML = '<option value="">Selecione o estado primeiro</option>';
        selectCidade.disabled = true;
      }
    } else {
      selectCidade.value = cidadeLimpa;
    }
  }
}

function vincularSeletorEstadoCidade(estadoId, cidadeId) {
  const estadoEl = estadoId ? document.getElementById(estadoId) : null;
  const cidadeEl = cidadeId ? document.getElementById(cidadeId) : null;

  if (estadoEl && estadoEl.tagName === 'SELECT') {
    Promise.resolve(popularSelectEstado(estadoEl, estadoEl.value || ''))
      .then((ufInicial) => {
        if (cidadeEl && cidadeEl.tagName === 'SELECT') {
          return Promise.resolve(
            popularSelectCidade(cidadeEl, ufInicial || estadoEl.value || '', cidadeEl.value || '')
          );
        }
        return null;
      })
      .catch((err) => {
        console.warn('Falha ao inicializar estado/cidade:', err);
      });

    if (!estadoEl.dataset.boundCidadeSync) {
      estadoEl.dataset.boundCidadeSync = 'true';
      estadoEl.addEventListener('change', () => {
        if (cidadeEl && cidadeEl.tagName === 'SELECT') {
          Promise.resolve(popularSelectCidade(cidadeEl, estadoEl.value, '')).catch((err) => {
            console.warn('Falha ao atualizar cidades ao trocar estado:', err);
          });
        }
      });
    }
  } else if (cidadeEl && cidadeEl.tagName === 'SELECT') {
    cidadeEl.disabled = false;
  }
}

// ==========================================
// CONTROLE UNIFORME DE MODAIS E ESTADO
// ==========================================
function exibirModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.remove('hidden');
  modalEl.style.display = 'flex';
}

function ocultarModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.add('hidden');
  modalEl.style.display = 'none';
}

// ==========================================
// HIERARQUIA, CORES E LISTRAS DAS FAIXAS
// ==========================================
const listaFaixasOrdenadas = [
  'Branca',
  'Cinza e Branca',
  'Cinza',
  'Cinza e Preta',
  'Amarela e Branca',
  'Amarela',
  'Amarela e Preta',
  'Laranja e Branca',
  'Laranja',
  'Laranja e Preta',
  'Verde e Branca',
  'Verde',
  'Verde e Preta',
  'Azul',
  'Roxa',
  'Marrom',
  'Preta',
  'Coral',
  'Vermelha'
];

const ordemFaixas = {
  'Vermelha': 1,
  'Coral': 2,
  'Preta': 3,
  'Marrom': 4,
  'Roxa': 5,
  'Azul': 6,
  'Verde e Preta': 7,
  'Verde': 8,
  'Verde e Branca': 9,
  'Laranja e Preta': 10,
  'Laranja': 11,
  'Laranja e Branca': 12,
  'Amarela e Preta': 13,
  'Amarela': 14,
  'Amarela e Branca': 15,
  'Cinza e Preta': 16,
  'Cinza': 17,
  'Cinza e Branca': 18,
  'Branca': 19
};

const coresFaixas = {
  'Branca': '#ffffff',
  'Cinza e Branca': '#9ca3af',
  'Cinza': '#9ca3af',
  'Cinza e Preta': '#9ca3af',
  'Amarela e Branca': '#ffcc00',
  'Amarela': '#ffcc00',
  'Amarela e Preta': '#ffcc00',
  'Laranja e Branca': '#ff7f00',
  'Laranja': '#ff7f00',
  'Laranja e Preta': '#ff7f00',
  'Verde e Branca': '#4cd137',
  'Verde': '#4cd137',
  'Verde e Preta': '#4cd137',
  'Azul': 'rgba(0, 0, 255, 0.2)',
  'Roxa': 'rgba(128, 0, 128, 0.3)',
  'Marrom': 'rgba(139, 69, 19, 0.3)',
  'Preta': 'rgba(50, 50, 50, 0.4)',
  'Coral': 'rgba(255, 127, 80, 0.25)',
  'Vermelha': 'rgba(220, 20, 60, 0.25)'
};

const faixasClaras = [
  'Branca',
  'Cinza e Branca', 'Cinza', 'Cinza e Preta',
  'Amarela e Branca', 'Amarela', 'Amarela e Preta',
  'Laranja e Branca', 'Laranja', 'Laranja e Preta',
  'Verde e Branca', 'Verde', 'Verde e Preta'
];

function normalizarFaixa(valor) {
  if (!valor) return 'Branca';

  const limpo = String(valor)
    .trim()
    .replace(/^faixa\s+/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

  const mapaNormalizacao = {
    'branca': 'Branca',
    'cinza e branca': 'Cinza e Branca',
    'cinza': 'Cinza',
    'cinza e preta': 'Cinza e Preta',
    'amarela e branca': 'Amarela e Branca',
    'amarela': 'Amarela',
    'amarela e preta': 'Amarela e Preta',
    'laranja e branca': 'Laranja e Branca',
    'laranja': 'Laranja',
    'laranja e preta': 'Laranja e Preta',
    'verde e branca': 'Verde e Branca',
    'verde': 'Verde',
    'verde e preta': 'Verde e Preta',
    'azul': 'Azul',
    'roxa': 'Roxa',
    'marrom': 'Marrom',
    'preta': 'Preta',
    'coral': 'Coral',
    'vermelha': 'Vermelha'
  };

  return mapaNormalizacao[limpo] || 'Branca';
}

function inicializarSeletoresFaixa(selectElements) {
  selectElements.forEach((selectEl) => {
    if (!selectEl) return;
    const valorNormalizado = normalizarFaixa(selectEl.value);
    selectEl.innerHTML = '';

    listaFaixasOrdenadas.forEach((faixa) => {
      const opt = document.createElement('option');
      opt.value = faixa;
      opt.textContent = faixa;
      selectEl.appendChild(opt);
    });

    selectEl.value = valorNormalizado;
  });
}

function renderizarFaixaComListras(faixaNome) {
  const faixa = normalizarFaixa(faixaNome);
  const bgColor = coresFaixas[faixa] || '#ffffff';
  const textoEscuro = faixasClaras.includes(faixa);
  const corTexto = textoEscuro ? '#000000' : '#ffffff';
  const bordaPill = textoEscuro ? '1px solid rgba(0, 0, 0, 0.28)' : '1px solid rgba(255, 255, 255, 0.2)';

  let corListra = null;
  if (faixa.endsWith('e Branca')) {
    corListra = '#ffffff';
  } else if (faixa.endsWith('e Preta')) {
    corListra = '#111111';
  }

  const listrasHtml = corListra
    ? `<span style="display: inline-flex; align-items: center; gap: 3px; margin-right: 7px; vertical-align: middle;">
        <span style="display: inline-block; width: 3.5px; height: 14px; background: ${corListra}; border: 1px solid rgba(0,0,0,0.55); transform: skewX(-28deg); border-radius: 1px;"></span>
        <span style="display: inline-block; width: 3.5px; height: 14px; background: ${corListra}; border: 1px solid rgba(0,0,0,0.55); transform: skewX(-28deg); border-radius: 1px;"></span>
        <span style="display: inline-block; width: 3.5px; height: 14px; background: ${corListra}; border: 1px solid rgba(0,0,0,0.55); transform: skewX(-28deg); border-radius: 1px;"></span>
      </span>`
    : '';

  return `
    <span class="belt-pill" style="display: inline-flex; align-items: center; background-color: ${bgColor}; color: ${corTexto}; border: ${bordaPill}; font-weight: 700; padding: 3px 8px; border-radius: 999px; font-size: 0.78rem;">
      ${listrasHtml}<span>${escapeHtml(faixa)}</span>
    </span>
  `;
}

// ==========================================
// FUNÇÃO DE WHATSAPP PARA MENORES
// ==========================================
window.enviarTermosWhatsApp = function(nomeAluno, nomeResponsavel, telefone) {
  if (!telefone) {
    alert('Telefone do responsável não cadastrado para este aluno.');
    return;
  }

  const foneLimpo = telefone.replace(/\D/g, '');
  if (!foneLimpo) {
    alert('Telefone do responsável inválido.');
    return;
  }

  const numeroFinal = foneLimpo.startsWith('55') ? foneLimpo : '55' + foneLimpo;

  const mensagem = `Olá ${nomeResponsavel || 'Responsável'}, tudo bem? Aqui é da Fagner Tateisi Jiu-Jitsu. Estamos enviando os documentos necessários para a matrícula/fichamento do(a) atleta *${nomeAluno}*:

` +
    `📄 *Termo de Responsabilidade:* 
${window.location.origin}/termo_responsabilidade_fagner_tateisi.pdf

` +
    `📋 *Ficha de Anamnese:* 
${window.location.origin}/ficha_anamnese_fagner_tateisi.pdf

` +
    `Por favor, preencha, assine e nos devolva assim que possível. Oss! 🥋`;

  const urlWhatsApp = `https://wa.me/${numeroFinal}?text=${encodeURIComponent(mensagem)}`;
  window.open(urlWhatsApp, '_blank');
};

// ==========================================
// MODAL E VALIDAÇÃO DO REGULAMENTO DO APP
// ==========================================
const appTermsModal = document.getElementById('appTermsModal');
const closeAppTermsModalBtn = document.getElementById('closeAppTermsModalBtn');
const openAppTermsBtns = document.querySelectorAll('.open-app-terms-btn');

function abrirModalTermosApp() {
  exibirModal(appTermsModal);
}

function fecharModalTermosApp() {
  ocultarModal(appTermsModal);
}

if (openAppTermsBtns.length) {
  openAppTermsBtns.forEach((btn) => {
    btn.addEventListener('click', abrirModalTermosApp);
  });
}

if (closeAppTermsModalBtn) {
  closeAppTermsModalBtn.addEventListener('click', fecharModalTermosApp);
}

if (appTermsModal) {
  appTermsModal.addEventListener('click', (e) => {
    if (e.target === appTermsModal) fecharModalTermosApp();
  });
}

window.validarAceiteTermosApp = function(checkboxId) {
  const el = document.getElementById(checkboxId);
  if (!el || !el.checked) {
    alert('Você precisa ler e aceitar o Regulamento, Condições de Uso e Orientações Iniciais do Aplicativo para concluir o cadastro.');
    return false;
  }
  return true;
};

// ==========================================
// TABELA IBJJF - CATEGORIAS DE PESO COM KIMONO
// ==========================================
function calcularCategoriaPeso(peso, sexo) {
  const p = parseFloat(peso);
  if (isNaN(p) || p <= 0 || !sexo) return '';

  if (sexo === 'Masculino') {
    if (p <= 57.5) return 'Galo (até 57,50 kg)';
    if (p <= 64.0) return 'Pluma (até 64,00 kg)';
    if (p <= 70.0) return 'Pena (até 70,00 kg)';
    if (p <= 76.0) return 'Leve (até 76,00 kg)';
    if (p <= 82.3) return 'Médio (até 82,30 kg)';
    if (p <= 88.3) return 'Meio-Pesado (até 88,30 kg)';
    if (p <= 94.3) return 'Pesado (até 94,30 kg)';
    if (p <= 100.5) return 'Super-Pesado (até 100,50 kg)';
    return 'Pesadíssimo (acima de 100,50 kg)';
  }

  if (sexo === 'Feminino') {
    if (p <= 48.5) return 'Galo (até 48,50 kg)';
    if (p <= 53.5) return 'Pluma (até 53,50 kg)';
    if (p <= 58.5) return 'Pena (até 58,50 kg)';
    if (p <= 64.0) return 'Leve (até 64,00 kg)';
    if (p <= 69.0) return 'Médio (até 69,00 kg)';
    if (p <= 74.0) return 'Meio-Pesado (até 74,00 kg)';
    if (p <= 79.3) return 'Pesado (até 79,30 kg)';
    return 'Super-Pesado (acima de 79,30 kg)';
  }

  return '';
}

function obterCategoriaIdade(idade) {
  if (idade === null || idade === undefined || idade === '' || isNaN(idade)) return '';
  if (idade >= 4 && idade <= 6) return 'Pré-Mirim';
  if (idade >= 7 && idade <= 9) return 'Mirim';
  if (idade >= 10 && idade <= 12) return 'Infantil';
  if (idade >= 13 && idade <= 15) return 'Infanto-Juvenil';
  if (idade >= 16 && idade <= 17) return 'Juvenil';
  if (idade >= 18 && idade <= 29) return 'Adulto';
  if (idade >= 30 && idade <= 35) return 'Master 1';
  if (idade >= 36 && idade <= 40) return 'Master 2';
  if (idade >= 41 && idade <= 45) return 'Master 3';
  if (idade >= 46 && idade <= 50) return 'Master 4';
  if (idade >= 51 && idade <= 55) return 'Master 5';
  if (idade >= 56 && idade <= 60) return 'Master 6';
  if (idade >= 61 && idade <= 65) return 'Master 7';
  if (idade >= 66) return 'Master 8';
  return '';
}

function mapearGrupoCategoriaIdade(idadeNum) {
  if (idadeNum === '' || idadeNum === null || idadeNum === undefined || isNaN(idadeNum)) return '';
  if (idadeNum >= 4 && idadeNum <= 15) return 'Infantil';
  if (idadeNum >= 16 && idadeNum <= 17) return 'Juvenil';
  if (idadeNum >= 18 && idadeNum <= 29) return 'Adulto';
  if (idadeNum >= 30) return 'Master';
  return '';
}

function inicializarSeletorPeso(selectElement) {
  if (!selectElement) return;
  selectElement.innerHTML = '<option value="">Selecione o peso</option>';
  for (let w = 0; w <= 150; w += 0.5) {
    const opt = document.createElement('option');
    opt.value = w.toFixed(1);
    opt.textContent = `${w.toFixed(1).replace('.', ',')} kg`;
    selectElement.appendChild(opt);
  }
}

function calcularIdade(dataNascimento) {
  if (!dataNascimento) return '';
  const hoje = new Date();
  const nascimento = new Date(dataNascimento + 'T00:00:00');
  let idade = hoje.getFullYear() - nascimento.getFullYear();
  const m = hoje.getMonth() - nascimento.getMonth();
  if (m < 0 || (m === 0 && hoje.getDate() < nascimento.getDate())) {
    idade--;
  }
  return isNaN(idade) ? '' : idade;
}

function verificarMenorIdade(dataNascimento, elementosWrap) {
  const idade = calcularIdade(dataNascimento);
  const isMenor = idade !== '' && idade < 18;
  elementosWrap.forEach(el => {
    if (!el) return;
    if (isMenor) {
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

function verificarSaude(valorSelect, wrapElement) {
  if (!wrapElement) return;
  if (valorSelect === 'true' || valorSelect === true) {
    wrapElement.classList.remove('hidden');
  } else {
    wrapElement.classList.add('hidden');
  }
}

// ==========================================
// RECORTE DE AVATAR VIA CANVAS
// ==========================================
let imagemOriginal = null;
let escala = 1;
let offsetX = 0;
let offsetY = 0;
let arrastando = false;
let inicioX = 0;
let inicioY = 0;
let arquivoFinalBlob = null;

function atualizarExibicaoAvatar(avatarUrl, fullName) {
  const iniciais = (fullName || 'FT').substring(0, 2).toUpperCase();
  const topAvatar = document.getElementById('avatar');
  const previewImg = document.getElementById('profileAvatarPreview');
  const fallbackDiv = document.getElementById('profileAvatarFallback');

  if (avatarUrl) {
    if (topAvatar) {
      topAvatar.innerHTML = `<img src="${escapeHtml(avatarUrl)}" alt="Foto" style="width: 100%; height: 100%; object-fit: cover; border-radius: inherit;">`;
    }
    if (previewImg && fallbackDiv) {
      previewImg.src = avatarUrl;
      previewImg.classList.remove('hidden');
      fallbackDiv.classList.add('hidden');
    }
  } else {
    if (topAvatar) topAvatar.textContent = iniciais;
    if (previewImg && fallbackDiv) {
      previewImg.classList.add('hidden');
      fallbackDiv.classList.remove('hidden');
      fallbackDiv.textContent = iniciais;
    }
  }
}

const pAvatarInput = document.getElementById('pAvatarInput');
const cropModal = document.getElementById('cropModal');
const cropCanvas = document.getElementById('cropCanvas');
const cropCtx = cropCanvas ? cropCanvas.getContext('2d') : null;

if (cropModal) {
  ocultarModal(cropModal);
}

function desenharCanvas() {
  if (!cropCtx || !cropCanvas || !imagemOriginal) return;
  cropCtx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
  cropCtx.drawImage(
    imagemOriginal,
    offsetX,
    offsetY,
    imagemOriginal.width * escala,
    imagemOriginal.height * escala
  );
}

if (pAvatarInput) {
  pAvatarInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file || !cropCanvas) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      imagemOriginal = new Image();
      imagemOriginal.onload = () => {
        escala = Math.max(cropCanvas.width / imagemOriginal.width, cropCanvas.height / imagemOriginal.height);
        offsetX = (cropCanvas.width - imagemOriginal.width * escala) / 2;
        offsetY = (cropCanvas.height - imagemOriginal.height * escala) / 2;

        desenharCanvas();
        exibirModal(cropModal);
      };
      imagemOriginal.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

if (cropCanvas) {
  cropCanvas.addEventListener('mousedown', (e) => {
    arrastando = true;
    inicioX = e.clientX - offsetX;
    inicioY = e.clientY - offsetY;
    cropCanvas.style.cursor = 'grabbing';
  });

  window.addEventListener('mousemove', (e) => {
    if (!arrastando) return;
    offsetX = e.clientX - inicioX;
    offsetY = e.clientY - inicioY;
    desenharCanvas();
  });

  window.addEventListener('mouseup', () => {
    arrastando = false;
    if (cropCanvas) cropCanvas.style.cursor = 'grab';
  });

  cropCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const zoomIntensity = 0.1;
    if (e.deltaY < 0) {
      escala *= (1 + zoomIntensity);
    } else {
      escala /= (1 + zoomIntensity);
    }
    desenharCanvas();
  });
}

document.getElementById('cancelCrop')?.addEventListener('click', () => {
  ocultarModal(cropModal);
  if (pAvatarInput) pAvatarInput.value = '';
  arquivoFinalBlob = null;
});

document.getElementById('confirmCrop')?.addEventListener('click', () => {
  if (!cropCanvas) return;
  cropCanvas.toBlob((blob) => {
    if (!blob) return;
    arquivoFinalBlob = blob;

    const previewImg = document.getElementById('profileAvatarPreview');
    const fallbackDiv = document.getElementById('profileAvatarFallback');
    const urlTemp = URL.createObjectURL(blob);

    if (previewImg && fallbackDiv) {
      previewImg.src = urlTemp;
      previewImg.classList.remove('hidden');
      fallbackDiv.classList.add('hidden');
    }

    ocultarModal(cropModal);
  }, 'image/jpeg', 0.9);
});

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    if (target === 'login') {
      document.getElementById('loginForm')?.classList.remove('hidden');
      document.getElementById('signupForm')?.classList.add('hidden');
    } else {
      document.getElementById('loginForm')?.classList.add('hidden');
      document.getElementById('signupForm')?.classList.remove('hidden');
      document.getElementById('signupStepAgeCheck')?.classList.remove('hidden');
      document.getElementById('signupFormMajor')?.classList.add('hidden');
      document.getElementById('signupFormMinor')?.classList.add('hidden');
    }
  });
});

document.querySelectorAll('.nav-tab').forEach(nav => {
  nav.addEventListener('click', () => {
    document.querySelectorAll('.nav-tab').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.view-section').forEach(s => s.classList.add('hidden'));
    nav.classList.add('active');
    const view = nav.dataset.view;
    if (view === 'home') {
      document.getElementById('homeSection')?.classList.remove('hidden');
      carregarCheckinsHoje();
      carregarBibliotecaTecnicas();
    }
    if (view === 'profile') document.getElementById('profileSection')?.classList.remove('hidden');
    if (view === 'credential') {
      document.getElementById('credentialSection')?.classList.remove('hidden');
      atualizarCarteirinhaDigital();
    }
    if (view === 'students') {
      document.getElementById('studentsSection')?.classList.remove('hidden');
      carregarAlunos();
    }
    if (view === 'adminRegister') document.getElementById('adminRegisterSection')?.classList.remove('hidden');
    if (view === 'manage') {
      document.getElementById('manageSection')?.classList.remove('hidden');
      carregarRelatorioMensalCheckins();
      carregarBibliotecaTecnicas();
    }
    if (view === 'finance') {
      document.getElementById('financeSection')?.classList.remove('hidden');
      if (typeof carregarFinanceiro === 'function') carregarFinanceiro();
    }
    if (view === 'about') document.getElementById('aboutSection')?.classList.remove('hidden');
  });
});

function mostrarMensagem(elementId, texto, tipo = 'error') {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = texto;
  el.className = `message ${tipo}`;
  setTimeout(() => { el.textContent = ''; el.className = 'message'; }, 5000);
}

const aboutWhatsappBtn = document.getElementById('aboutWhatsappBtn');
if (aboutWhatsappBtn) {
  aboutWhatsappBtn.addEventListener('click', () => {
    const telefoneEquipe = '5518981192924';
    const texto = encodeURIComponent('Olá! Gostaria de falar com a equipe Fagner Tateisi Jiu-Jitsu.');
    window.open(`https://wa.me/${telefoneEquipe}?text=${texto}`, '_blank');
  });
}

// ==========================================
// 1. OFENSIVA (STREAK) & METAS MENSAIS DE TREINO
// ==========================================
const META_TREINOS_MENSAL_PADRAO = 12;

function calcularEstatisticasOfensiva(datasCheckinISO = [], metaMensal = META_TREINOS_MENSAL_PADRAO) {
  const datasUnicas = [...new Set(
    (Array.isArray(datasCheckinISO) ? datasCheckinISO : [])
      .map(d => String(d || '').slice(0, 10))
      .filter(Boolean)
  )].sort();

  const mesAtual = obterMesAtualISO();
  const treinosNoMes = datasUnicas.filter(d => d.startsWith(mesAtual)).length;
  const metaSegura = Math.max(1, parseInt(metaMensal, 10) || META_TREINOS_MENSAL_PADRAO);
  const percentualMeta = Math.min(100, Math.round((treinosNoMes / metaSegura) * 100));

  let recordeStreak = 0;
  let streakAtual = 0;

  if (datasUnicas.length > 0) {
    recordeStreak = 1;
    let run = 1;

    for (let i = 1; i < datasUnicas.length; i++) {
      const prev = new Date(datasUnicas[i - 1] + 'T00:00:00');
      const curr = new Date(datasUnicas[i] + 'T00:00:00');
      const diffDias = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));

      // Considera sequência consecutiva (1 dia) ou intervalo curto de treino (até 2 dias) sem quebrar ofensiva
      if (diffDias >= 1 && diffDias <= 2) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > recordeStreak) recordeStreak = run;
    }

    const hojeStr = obterDataLocalISO();
    const hojeDate = new Date(hojeStr + 'T00:00:00');
    const ultimoStr = datasUnicas[datasUnicas.length - 1];
    const ultimoDate = new Date(ultimoStr + 'T00:00:00');
    const diasDesdeUltimo = Math.round((hojeDate.getTime() - ultimoDate.getTime()) / (1000 * 60 * 60 * 24));

    if (diasDesdeUltimo <= 2) {
      streakAtual = 1;
      for (let i = datasUnicas.length - 1; i > 0; i--) {
        const curr = new Date(datasUnicas[i] + 'T00:00:00');
        const prev = new Date(datasUnicas[i - 1] + 'T00:00:00');
        const diff = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
        if (diff >= 1 && diff <= 2) {
          streakAtual += 1;
        } else {
          break;
        }
      }
    } else {
      streakAtual = 0;
    }
  }

  return {
    treinosNoMes,
    metaMensal: metaSegura,
    percentualMeta,
    streakAtual,
    recordeStreak,
    totalTreinos: datasUnicas.length
  };
}

function renderizarCardOfensivaNoHome(stats) {
  const checkinPanel = document.getElementById('checkinTodayPanel');
  if (!checkinPanel) return;

  let box = document.getElementById('trainingStreakBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'trainingStreakBox';
    box.style.cssText = 'margin: 10px 0 12px; padding: 12px; border-radius: 10px; background: rgba(255,255,255,0.04); border: 1px solid rgba(212,175,55,0.28);';
    const msgEl = document.getElementById('checkinMessage');
    if (msgEl && msgEl.parentNode === checkinPanel) {
      msgEl.insertAdjacentElement('afterend', box);
    } else {
      checkinPanel.appendChild(box);
    }
  }

  const faltam = Math.max(0, stats.metaMensal - stats.treinosNoMes);
  const statusMeta = faltam === 0
    ? '🎯 Meta mensal concluída! Mandou muito no tatame!'
    : `Faltam ${faltam} ${faltam === 1 ? 'treino' : 'treinos'} para bater a meta da equipe (${stats.metaMensal}/mês).`;

  box.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
      <strong style="color:#d4af37; font-size:0.95rem;">🔥 Minha Constância no Mês</strong>
      <span class="muted small">${escapeHtml(statusMeta)}</span>
    </div>
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap:8px; margin-bottom:10px;">
      <div style="background:rgba(0,0,0,0.22); padding:8px 10px; border-radius:8px;">
        <span class="muted small" style="display:block;">Treinos no mês</span>
        <strong style="font-size:1.05rem; color:#fff;">${stats.treinosNoMes} / ${stats.metaMensal}</strong>
      </div>
      <div style="background:rgba(0,0,0,0.22); padding:8px 10px; border-radius:8px;">
        <span class="muted small" style="display:block;">Ofensiva atual</span>
        <strong style="font-size:1.05rem; color:#ff9f43;">${stats.streakAtual} ${stats.streakAtual === 1 ? 'treino' : 'treinos'}</strong>
      </div>
      <div style="background:rgba(0,0,0,0.22); padding:8px 10px; border-radius:8px;">
        <span class="muted small" style="display:block;">Recorde de sequência</span>
        <strong style="font-size:1.05rem; color:#2ecc71;">${stats.recordeStreak} ${stats.recordeStreak === 1 ? 'treino' : 'treinos'}</strong>
      </div>
    </div>
    <div style="width:100%; height:9px; background:rgba(255,255,255,0.12); border-radius:999px; overflow:hidden;">
      <div style="width:${stats.percentualMeta}%; height:100%; background:linear-gradient(90deg, #d4af37, #2ecc71); transition:width 0.3s ease;"></div>
    </div>
    <div style="display:flex; justify-content:space-between; font-size:0.78rem; margin-top:4px;" class="muted">
      <span>Progresso da meta mensal</span>
      <strong>${stats.percentualMeta}%</strong>
    </div>
  `;
}

async function carregarMinhaOfensivaTreinos() {
  const { data: { session } } = await client.auth.getSession();
  if (!session?.user?.id) return;

  const { data, error } = await client
    .from('check_ins')
    .select('checkin_date')
    .eq('user_id', session.user.id)
    .order('checkin_date', { ascending: true });

  if (error) {
    console.warn('Aviso ao carregar ofensiva de treinos:', error.message);
    return;
  }

  const datas = (data || []).map(r => r.checkin_date).filter(Boolean);
  const stats = calcularEstatisticasOfensiva(datas, META_TREINOS_MENSAL_PADRAO);
  renderizarCardOfensivaNoHome(stats);

  const credMonthEl = document.getElementById('credMonthCheckins');
  if (credMonthEl) {
    credMonthEl.textContent = String(stats.treinosNoMes);
  }
}

// ==========================================
// 2. BIBLIOTECA DE TÉCNICAS E POSIÇÕES DO MÊS
// ==========================================
let filtroCategoriaTecnicaAtual = 'all';
let cacheTecnicasMes = [];

const ROTULOS_CATEGORIA_TECNICA = {
  posicao_semana: 'Posição da Semana',
  raspagem: 'Raspagem',
  passagem: 'Passagem de Guarda',
  finalizacao: 'Finalização',
  defesa: 'Defesa / Fuga',
  queda: 'Queda / Takedown'
};

function normalizarUrlVideo(urlRaw) {
  if (!urlRaw) return '';
  const limpo = String(urlRaw).trim();
  if (!/^https?:\/\//i.test(limpo)) return '';
  return limpo;
}

function renderizarBlocoBibliotecaTecnicas() {
  const homeSection = document.getElementById('homeSection');
  if (!homeSection) return;

  let panel = document.getElementById('techniqueLibraryPanel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'techniqueLibraryPanel';
    panel.className = 'panel';
    panel.style.cssText = 'margin-bottom:14px; border-color: rgba(212,175,55,0.32);';

    const anunciosPanel = document.getElementById('announcements')?.closest('.panel');
    if (anunciosPanel && anunciosPanel.parentNode === homeSection) {
      anunciosPanel.insertAdjacentElement('afterend', panel);
    } else {
      homeSection.appendChild(panel);
    }
  }

  const isAdmin = perfilAtualCache?.role === 'admin';
  const categorias = ['all', ...Object.keys(ROTULOS_CATEGORIA_TECNICA)];

  const botoesFiltroHtml = categorias.map((cat) => {
    const ativo = filtroCategoriaTecnicaAtual === cat;
    const label = cat === 'all' ? 'Todas' : (ROTULOS_CATEGORIA_TECNICA[cat] || cat);
    return `
      <button type="button" class="${ativo ? 'primary' : 'ghost'} tech-filter-btn" data-tech-filter="${escapeHtml(cat)}" style="padding:5px 10px; font-size:0.8rem;">
        ${escapeHtml(label)}
      </button>
    `;
  }).join('');

  const itensFiltrados = filtroCategoriaTecnicaAtual === 'all'
    ? cacheTecnicasMes
    : cacheTecnicasMes.filter(t => String(t.category || '') === filtroCategoriaTecnicaAtual);

  const cardsHtml = itensFiltrados.length === 0
    ? '<div class="empty">Nenhuma posição ou técnica cadastrada para este filtro no mês.</div>'
    : itensFiltrados.map((item) => {
      const catLabel = ROTULOS_CATEGORIA_TECNICA[item.category] || item.category || 'Técnica';
      const semanaTxt = item.week_label ? `<span class="badge">${escapeHtml(item.week_label)}</span>` : '';
      const faixaTxt = item.belt_focus ? `<span class="badge">${escapeHtml(normalizarFaixa(item.belt_focus))}</span>` : '';
      const videoUrl = normalizarUrlVideo(item.video_url);
      const linkVideoHtml = videoUrl
        ? `<a href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex; align-items:center; gap:6px; margin-top:8px; padding:6px 11px; border-radius:6px; background:rgba(212,175,55,0.16); border:1px solid rgba(212,175,55,0.45); color:#d4af37; text-decoration:none; font-weight:700; font-size:0.82rem;">▶️ Assistir vídeo / referência</a>`
        : '';

      const btnExcluirAdmin = isAdmin && item.id
        ? `<button type="button" onclick="excluirTecnicaBiblioteca('${escapeHtml(item.id)}')" style="background:rgba(231,76,60,0.18); color:#ff8a80; border:1px solid rgba(231,76,60,0.45); border-radius:6px; padding:2px 8px; font-size:0.74rem; cursor:pointer;">🗑️ Excluir</button>`
        : '';

      return `
        <article style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.09); border-radius:8px; padding:12px; margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <span class="badge" style="background:rgba(212,175,55,0.18); color:#d4af37;">${escapeHtml(catLabel)}</span>
              ${semanaTxt}
              ${faixaTxt}
            </div>
            ${btnExcluirAdmin}
          </div>
          <h3 style="margin:8px 0 4px 0; font-size:1rem;">${escapeHtml(item.title || 'Posição do mês')}</h3>
          ${item.summary ? `<p style="margin:0; font-size:0.88rem; line-height:1.5; color:#d4d4d8;">${escapeHtml(item.summary)}</p>` : ''}
          ${linkVideoHtml}
        </article>
      `;
    }).join('');

  const formProfHtml = isAdmin ? `
    <form id="techniqueLibraryForm" class="auth-form" style="margin-top:12px; padding-top:12px; border-top:1px solid var(--line); background:rgba(255,255,255,0.02); border-radius:8px; padding:12px;">
      <strong style="display:block; margin-bottom:8px; color:#d4af37; font-size:0.9rem;">➕ Publicar posição / revisão para os alunos</strong>
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:8px;">
        <label>Tipo
          <select id="techCategoryInput">
            <option value="posicao_semana">Posição da Semana</option>
            <option value="raspagem">Raspagem</option>
            <option value="passagem">Passagem de Guarda</option>
            <option value="finalizacao">Finalização</option>
            <option value="defesa">Defesa / Fuga</option>
            <option value="queda">Queda / Takedown</option>
          </select>
        </label>
        <label>Semana / Foco
          <input id="techWeekLabelInput" maxlength="40" placeholder="Ex: Semana 2 • Guarda Fechada">
        </label>
        <label>Foco de faixa
          <select id="techBeltFocusInput">
            <option value="">Todas as faixas</option>
            ${listaFaixasOrdenadas.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}
          </select>
        </label>
      </div>
      <label>Título da posição / técnica *
        <input id="techTitleInput" maxlength="120" required placeholder="Ex: Raspagem Tesoura + Armlock">
      </label>
      <label>Resumo dos detalhes principais
        <textarea id="techSummaryInput" rows="2" maxlength="400" placeholder="Pegadas, quadril, ajuste e ponto de atenção..."></textarea>
      </label>
      <label>Link do vídeo (YouTube ou referência)
        <input id="techVideoUrlInput" type="url" placeholder="https://...">
      </label>
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:8px;">
        <button type="submit" class="primary" style="padding:7px 14px; font-size:0.85rem;">Salvar na biblioteca</button>
        <div id="techniqueLibraryMessage" class="message" role="status"></div>
      </div>
    </form>
  ` : '';

  panel.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
      <div>
        <h2 style="margin:0;">📚 Biblioteca de Técnicas e Posições do Mês</h2>
        <p class="muted small" style="margin:4px 0 0 0;">Revise posições da semana, raspagens e defesas para estudar fora do tatame.</p>
      </div>
    </div>
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
      ${botoesFiltroHtml}
    </div>
    <div id="techniqueLibraryList">${cardsHtml}</div>
    ${formProfHtml}
  `;

  panel.querySelectorAll('.tech-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      filtroCategoriaTecnicaAtual = btn.dataset.techFilter || 'all';
      renderizarBlocoBibliotecaTecnicas();
    });
  });

  const formEl = panel.querySelector('#techniqueLibraryForm');
  if (formEl) {
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { data: { session } } = await client.auth.getSession();
      if (!session) return;

      const title = (panel.querySelector('#techTitleInput')?.value || '').trim();
      if (!title) return;

      const category = panel.querySelector('#techCategoryInput')?.value || 'posicao_semana';
      const week_label = (panel.querySelector('#techWeekLabelInput')?.value || '').trim() || null;
      const belt_focus = panel.querySelector('#techBeltFocusInput')?.value || null;
      const summary = (panel.querySelector('#techSummaryInput')?.value || '').trim() || null;
      const video_url = normalizarUrlVideo(panel.querySelector('#techVideoUrlInput')?.value || '') || null;

      const { error } = await client.from('technique_library').insert([{
        title,
        category,
        week_label,
        belt_focus,
        summary,
        video_url,
        reference_month: obterMesAtualISO(),
        created_by: session.user.id
      }]);

      if (error) {
        mostrarMensagem('techniqueLibraryMessage', 'Erro ao salvar técnica: ' + error.message, 'error');
        return;
      }

      formEl.reset();
      mostrarMensagem('techniqueLibraryMessage', 'Técnica adicionada à biblioteca do mês!', 'success');
      enviarNotificacaoOneSignal({
        title: `Nova técnica: ${title}`,
        message: `${ROTULOS_CATEGORIA_TECNICA[category] || 'Técnica'}${week_label ? ' • ' + week_label : ''}${summary ? ' — ' + summary.slice(0, 110) : ''}`,
        data: { type: 'technique', category }
      });
      await carregarBibliotecaTecnicas();
    });
  }
}

window.excluirTecnicaBiblioteca = async function(techId) {
  if (!techId || perfilAtualCache?.role !== 'admin') return;
  if (!confirm('Deseja excluir esta técnica da biblioteca?')) return;

  const { error } = await client.from('technique_library').delete().eq('id', techId);
  if (error) {
    alert('Erro ao excluir técnica: ' + error.message);
    return;
  }
  await carregarBibliotecaTecnicas();
};

async function carregarBibliotecaTecnicas() {
  const mesRef = obterMesAtualISO();
  const { data, error } = await client
    .from('technique_library')
    .select('*')
    .eq('reference_month', mesRef)
    .order('created_at', { ascending: false });

  if (!error && Array.isArray(data)) {
    cacheTecnicasMes = data;
  } else {
    cacheTecnicasMes = [];
  }

  renderizarBlocoBibliotecaTecnicas();
}

// ==========================================
// CHECK-IN DO DIA, CARD PARA INSTAGRAM E RELATÓRIO MENSAL
// ==========================================
let ultimoCheckinHojeObj = null;

function obterDataLocalISO() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, '0');
  const dia = String(agora.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function obterMesAtualISO() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, '0');
  return `${ano}-${mes}`;
}

function atualizarVisibilidadeShareCheckin(checkinObj) {
  const shareBox = document.getElementById('checkinShareBox');
  if (!shareBox) return;

  if (checkinObj) {
    ultimoCheckinHojeObj = checkinObj;
    shareBox.classList.remove('hidden');
  } else {
    ultimoCheckinHojeObj = null;
    shareBox.classList.add('hidden');
  }
}

function carregarImagemLocal(caminhos) {
  const lista = Array.isArray(caminhos) ? caminhos : [caminhos];

  return new Promise((resolve) => {
    let idx = 0;

    function tentarProximo() {
      if (idx >= lista.length) {
        resolve(null);
        return;
      }

      const srcAtual = lista[idx++];
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => tentarProximo();
      img.src = srcAtual;
    }

    tentarProximo();
  });
}

function obterCorFaixaCanvas(faixaNome) {
  const faixa = normalizarFaixa(faixaNome);
  const mapaCores = {
    'Branca': '#ffffff',
    'Cinza e Branca': '#9ca3af',
    'Cinza': '#9ca3af',
    'Cinza e Preta': '#9ca3af',
    'Amarela e Branca': '#ffcc00',
    'Amarela': '#ffcc00',
    'Amarela e Preta': '#ffcc00',
    'Laranja e Branca': '#ff7f00',
    'Laranja': '#ff7f00',
    'Laranja e Preta': '#ff7f00',
    'Verde e Branca': '#4cd137',
    'Verde': '#4cd137',
    'Verde e Preta': '#4cd137',
    'Azul': '#1d4ed8',
    'Roxa': '#7e22ce',
    'Marrom': '#78350f',
    'Preta': '#18181b',
    'Coral': '#f97316',
    'Vermelha': '#dc2626'
  };
  return mapaCores[faixa] || '#ffffff';
}

function desenharFaixaNoCard(ctx, faixaNome, centroX, topoY) {
  const faixa = normalizarFaixa(faixaNome);
  const corFaixa = obterCorFaixaCanvas(faixa);
  const larguraFaixa = 620;
  const alturaFaixa = 76;
  const x = centroX - larguraFaixa / 2;

  ctx.save();
  ctx.fillStyle = corFaixa;
  ctx.fillRect(x, topoY, larguraFaixa, alturaFaixa);
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, topoY, larguraFaixa, alturaFaixa);

  const larguraPonta = 130;
  const xPonta = x + larguraFaixa - larguraPonta;
  ctx.fillStyle = '#111111';
  ctx.fillRect(xPonta, topoY, larguraPonta, alturaFaixa);

  let corListra = null;
  if (faixa.endsWith('e Branca')) {
    corListra = '#ffffff';
  } else if (faixa.endsWith('e Preta')) {
    corListra = '#d4af37';
  }

  if (corListra) {
    ctx.fillStyle = corListra;
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(xPonta + 24 + i * 28, topoY + 10, 10, alturaFaixa - 20);
    }
  }

  const textoEscuro = faixasClaras.includes(faixa);
  ctx.fillStyle = textoEscuro ? '#111111' : '#ffffff';
  ctx.font = 'bold 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `FAIXA ${faixa.toUpperCase()}`,
    x + (larguraFaixa - larguraPonta) / 2,
    topoY + alturaFaixa / 2
  );
  ctx.restore();
}

async function gerarBlobCardCheckin(checkinObj) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');

  const tema = document.getElementById('checkinCardTheme')?.value || 'gold';
  const paletas = {
    gold: { bgTop: '#141416', bgBot: '#09090b', accent: '#d4af37', hashtag: '#JiuJitsu #BJJ #FagnerTateisi #TreinoPago' },
    nogi: { bgTop: '#101820', bgBot: '#070b0f', accent: '#38bdf8', hashtag: '#NoGi #Submission #FagnerTateisi #Tatame' },
    comp: { bgTop: '#1e1014', bgBot: '#0b0608', accent: '#f97316', hashtag: '#Competicao #FocoNoObjetivo #FagnerTateisi #BJJ' }
  };
  const estilo = paletas[tema] || paletas.gold;

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, estilo.bgTop);
  grad.addColorStop(1, estilo.bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = estilo.accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);

  const logoImg = await carregarImagemLocal([
    './fagnertateise_logo.png',
    './fagnertateise_logo.jpeg'
  ]);

  if (logoImg) {
    const tamanhoLogo = 250;
    const logoX = canvas.width / 2 - tamanhoLogo / 2;
    const logoY = 95;

    ctx.save();
    ctx.beginPath();
    ctx.arc(canvas.width / 2, logoY + tamanhoLogo / 2, tamanhoLogo / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(logoImg, logoX, logoY, tamanhoLogo, tamanhoLogo);
    ctx.restore();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, logoY + tamanhoLogo / 2, tamanhoLogo / 2, 0, Math.PI * 2);
    ctx.strokeStyle = estilo.accent;
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  const nomeAluno = (checkinObj?.student_name || perfilAtualCache?.full_name || 'Atleta').toUpperCase();
  const faixaAluno = normalizarFaixa(checkinObj?.belt || perfilAtualCache?.belt || 'Branca');
  const dataHora = checkinObj?.checked_in_at
    ? new Date(checkinObj.checked_in_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = estilo.accent;
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('FAGNER TATEISI JIU-JITSU', canvas.width / 2, 420);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 68px sans-serif';
  ctx.fillText('CHECK-IN CONFIRMADO', canvas.width / 2, 515);

  ctx.fillStyle = estilo.accent;
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText('OSS! 🥋', canvas.width / 2, 580);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 60px sans-serif';
  ctx.fillText(nomeAluno, canvas.width / 2, 690);

  desenharFaixaNoCard(ctx, faixaAluno, canvas.width / 2, 730);

  ctx.fillStyle = '#d1d5db';
  ctx.font = '34px sans-serif';
  ctx.fillText(`Treino registrado em ${dataHora}`, canvas.width / 2, 895);

  ctx.fillStyle = estilo.accent;
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(estilo.hashtag, canvas.width / 2, 1210);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png', 0.95);
  });
}

let previewCardUrlAtual = null;

function obterOuCriarModalPreviewCardCheckin() {
  let modal = document.getElementById('modalPreviewCardCheckin');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modalPreviewCardCheckin';
    modal.className = 'modal hidden';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px;';
    modal.innerHTML = `
      <div style="background:#18181b;border:1px solid #27272a;border-radius:16px;max-width:420px;width:100%;padding:16px;text-align:center;">
        <h3 style="margin:0 0 12px;color:#fff;font-size:16px;">Card de Check-in</h3>
        <img id="imgPreviewCardCheckin" alt="Card de Check-in" style="width:100%;max-height:65vh;object-fit:contain;border-radius:12px;background:#09090b;" />
        <div style="display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap;">
          <button id="btnCompartilharNativoCard" type="button" class="primary" style="padding:8px 14px;border-radius:8px;cursor:pointer;">Compartilhar</button>
          <a id="btnBaixarCardCheckin" download="checkin.png" class="ghost" style="padding:8px 14px;border-radius:8px;text-decoration:none;border:1px solid rgba(255,255,255,0.2);color:#fff;">Baixar</a>
          <button id="btnFecharPreviewCard" type="button" class="ghost" style="padding:8px 14px;border-radius:8px;cursor:pointer;">Fechar</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  }
  return modal;
}

function abrirPreviewCardCheckin(blob, nomeArquivo = 'checkin.png') {
  if (previewCardUrlAtual) {
    URL.revokeObjectURL(previewCardUrlAtual);
    previewCardUrlAtual = null;
  }

  const url = URL.createObjectURL(blob);
  previewCardUrlAtual = url;

  const modal = obterOuCriarModalPreviewCardCheckin();
  const img = document.getElementById('imgPreviewCardCheckin');
  const btnBaixar = document.getElementById('btnBaixarCardCheckin');
  const btnCompartilhar = document.getElementById('btnCompartilharNativoCard');
  const btnFechar = document.getElementById('btnFecharPreviewCard');

  if (img) img.src = url;
  if (btnBaixar) {
    btnBaixar.href = url;
    btnBaixar.download = nomeArquivo;
  }

  modal.classList.remove('hidden');
  modal.style.display = 'flex';

  const fecharModal = () => {
    modal.style.display = 'none';
    modal.classList.add('hidden');
    if (previewCardUrlAtual) {
      URL.revokeObjectURL(previewCardUrlAtual);
      previewCardUrlAtual = null;
    }
  };

  if (btnCompartilhar) {
    btnCompartilhar.onclick = async () => {
      const file = new File([blob], nomeArquivo, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: 'Check-in de Treino — Fagner Tateisi Jiu-Jitsu',
            text: 'Check-in feito hoje no tatame! Oss! 🥋'
          });
        } catch (err) {
          if (err && err.name !== 'AbortError') {
            btnBaixar?.click();
          }
        }
      } else {
        btnBaixar?.click();
        mostrarMensagem('checkinMessage', 'Card baixado! Agora é só abrir o Instagram e postar no Story ou feed.', 'success');
      }
    };
  }

  if (btnFechar) {
    btnFechar.onclick = fecharModal;
  }

  modal.onclick = (e) => {
    if (e.target === modal) fecharModal();
  };
}

document.getElementById('btnShareCheckinCard')?.addEventListener('click', async () => {
  if (!ultimoCheckinHojeObj) {
    mostrarMensagem('checkinMessage', 'Faça o check-in de hoje primeiro para gerar o card.', 'error');
    return;
  }

  const blob = await gerarBlobCardCheckin(ultimoCheckinHojeObj);
  if (!blob) {
    mostrarMensagem('checkinMessage', 'Não foi possível gerar a imagem do check-in.', 'error');
    return;
  }

  abrirPreviewCardCheckin(blob, `checkin-${obterDataLocalISO()}.png`);
});

async function carregarCheckinsHoje() {
  const container = document.getElementById('checkinsTodayList');
  const btnCheckin = document.getElementById('btnDoCheckin');
  const countEl = document.getElementById('checkinTodayCount');
  const searchInput = document.getElementById('checkinTodaySearch');
  const beltFilter = document.getElementById('checkinTodayBeltFilter');
  const hojeISO = typeof obterDataLocalISO === 'function'
    ? obterDataLocalISO()
    : new Date().toISOString().slice(0, 10);

  let session = null;
  try {
    const { data: sessionData } = await client.auth.getSession();
    session = sessionData?.session || null;
  } catch (_) {
    session = null;
  }

  const currentUserId = session?.user?.id || (typeof perfilAtualCache !== 'undefined' ? perfilAtualCache?.id : null) || null;

  let lista = [];
  try {
    const dados = await consultarComCacheRecente({
      chave: `ftbjj_cache_checkins_hoje_${hojeISO}`,
      userId: currentUserId,
      fetcher: async () => {
        const { data: rows, error } = await client
          .from('check_ins')
          .select('*')
          .eq('checkin_date', hojeISO)
          .order('checked_in_at', { ascending: false });

        if (error) {
          throw new Error(error.message || 'Erro ao carregar check_ins de hoje');
        }
        return Array.isArray(rows) ? rows : [];
      },
      avisoOffline: 'Exibindo check-ins de hoje salvos recentemente.'
    });

    lista = Array.isArray(dados) ? dados : [];
  } catch (err) {
    console.warn('Aviso ao carregar check_ins de hoje:', err?.message || err);
    if (container) {
      container.innerHTML = '<div class="empty">Não foi possível carregar os check-ins de hoje.</div>';
    }
    return;
  }

  const meuCheckinHoje = currentUserId
    ? lista.find((item) => String(item.user_id) === String(currentUserId)) || null
    : null;

  if (typeof atualizarVisibilidadeShareCheckin === 'function') {
    atualizarVisibilidadeShareCheckin(meuCheckinHoje);
  }

  if (btnCheckin) {
    if (meuCheckinHoje) {
      btnCheckin.textContent = '✅ Check-in feito hoje';
      btnCheckin.disabled = true;
    } else {
      btnCheckin.textContent = '🥋 Fazer Check-in de Hoje';
      btnCheckin.disabled = false;
    }
  }

  if (typeof carregarMinhaOfensivaTreinos === 'function') {
    await carregarMinhaOfensivaTreinos();
  }

  if (!container) return;

  if (lista.length === 0) {
    if (countEl) countEl.textContent = '0 presenças';
    container.innerHTML = '<div class="empty">Nenhum check-in registrado hoje ainda. Seja o primeiro!</div>';
    return;
  }

  const normalizarTexto = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  function renderListaHoje() {
    const termo = normalizarTexto(searchInput?.value || '');
    const faixaFiltro = beltFilter?.value || '';

    const filtrados = lista.filter((chk) => {
      const faixaNorm = typeof normalizarFaixa === 'function'
        ? normalizarFaixa(chk.belt || 'Branca')
        : (chk.belt || 'Branca');
      const bateFaixa = !faixaFiltro || faixaNorm === faixaFiltro;
      const bateBusca = !termo || normalizarTexto(`${chk.student_name || ''} ${faixaNorm}`).includes(termo);
      return bateFaixa && bateBusca;
    });

    if (countEl) {
      countEl.textContent = `${filtrados.length} ${filtrados.length === 1 ? 'presença' : 'presenças'}`;
    }

    if (filtrados.length === 0) {
      container.innerHTML = '<div class="empty">Nenhum check-in encontrado para este filtro.</div>';
      return;
    }

    container.innerHTML = filtrados.map((chk) => {
      const horaFmt = chk.checked_in_at
        ? new Date(chk.checked_in_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '';
      const nomeSeg = typeof escapeHtml === 'function'
        ? escapeHtml(chk.student_name || 'Atleta')
        : (chk.student_name || 'Atleta');
      const faixaHtml = typeof renderizarFaixaComListras === 'function'
        ? renderizarFaixaComListras(chk.belt || 'Branca')
        : (chk.belt || 'Branca');
      const horaSeg = typeof escapeHtml === 'function' ? escapeHtml(horaFmt) : horaFmt;

      return `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 8px 12px; margin-bottom: 6px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <strong>${nomeSeg}</strong>
            ${faixaHtml}
          </div>
          <small class="muted">${horaSeg}</small>
        </div>
      `;
    }).join('');
  }

  if (searchInput) searchInput.oninput = renderListaHoje;
  if (beltFilter) beltFilter.onchange = renderListaHoje;

  renderListaHoje();
}

const btnDoCheckinEl = document.getElementById('btnDoCheckin');
if (btnDoCheckinEl) {
  if (!btnDoCheckinEl.dataset.labelOriginal) {
    btnDoCheckinEl.dataset.labelOriginal = btnDoCheckinEl.textContent.trim() || '🥋 Fazer Check-in de Hoje';
  }

  btnDoCheckinEl.addEventListener('click', async () => {
    const labelOriginal = btnDoCheckinEl.dataset.labelOriginal || '🥋 Fazer Check-in de Hoje';

    let session = null;
    try {
      const { data: sessionData } = await client.auth.getSession();
      session = sessionData?.session || null;
    } catch (_) {
      session = null;
    }

    if (!session) {
      mostrarMensagem('checkinMessage', 'Você precisa estar logado para fazer check-in.', 'error');
      return;
    }

    const hojeISO = obterDataLocalISO();
    const agoraIso = new Date().toISOString();
    const nomeAtleta = perfilAtualCache?.full_name || session.user.email || 'Atleta';
    const faixaAtleta = normalizarFaixa(perfilAtualCache?.belt || 'Branca');

    btnDoCheckinEl.disabled = true;
    btnDoCheckinEl.textContent = 'Registrando...';

    try {
      const { data: existentesHoje, error: errBusca } = await client
        .from('check_ins')
        .select('id, checked_in_at, checkin_date, student_name, belt, user_id')
        .eq('user_id', session.user.id)
        .eq('checkin_date', hojeISO)
        .limit(1);

      if (!errBusca && Array.isArray(existentesHoje) && existentesHoje.length > 0) {
        if (typeof atualizarVisibilidadeShareCheckin === 'function') {
          atualizarVisibilidadeShareCheckin(existentesHoje[0]);
        }
        mostrarMensagem('checkinMessage', 'Você já registrou seu check-in hoje!', 'success');
        if (typeof carregarCheckinsHoje === 'function') await carregarCheckinsHoje();
        return;
      }

      const { data: inserido, error } = await client
        .from('check_ins')
        .insert([{
          user_id: session.user.id,
          student_name: nomeAtleta,
          belt: faixaAtleta,
          checkin_date: hojeISO,
          checked_in_at: agoraIso
        }])
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Erro ao registrar check-in');
      }

      try {
        [sessionStorage, localStorage].forEach((storage) => {
          if (!storage) return;
          Object.keys(storage).forEach((k) => {
            if (k.startsWith('ftbjj_cache_') && k.includes('checkin')) {
              storage.removeItem(k);
            }
          });
        });
      } catch (_) {}

      const registroFinal = inserido || {
        user_id: session.user.id,
        student_name: nomeAtleta,
        belt: faixaAtleta,
        checkin_date: hojeISO,
        checked_in_at: agoraIso
      };

      if (typeof atualizarVisibilidadeShareCheckin === 'function') {
        atualizarVisibilidadeShareCheckin(registroFinal);
      }

      mostrarMensagem('checkinMessage', 'Check-in confirmado! Agora você já pode compartilhar no Instagram.', 'success');

      if (typeof carregarCheckinsHoje === 'function') {
        await carregarCheckinsHoje();
      }
      if (perfilAtualCache?.role === 'admin' && typeof carregarRelatorioMensalCheckins === 'function') {
        await carregarRelatorioMensalCheckins();
      }
    } catch (err) {
      console.error('Erro ao registrar check-in:', err);
      mostrarMensagem('checkinMessage', 'Erro ao registrar check-in: ' + (err?.message || err), 'error');
    } finally {
      btnDoCheckinEl.disabled = false;
      btnDoCheckinEl.textContent = labelOriginal;
    }
  });
}

async function carregarRelatorioMensalCheckins() {
  const tbody = document.getElementById('checkinMonthlyReportTable');
  const monthInput = document.getElementById('checkinReportMonth');
  if (!tbody) return;

  if (monthInput && !monthInput.value) {
    monthInput.value = obterMesAtualISO();
  }
  const mesRef = monthInput?.value || obterMesAtualISO();

  let session = null;
  try {
    const { data: sessionData } = await client.auth.getSession();
    session = sessionData?.session || null;
  } catch (_) {
    session = null;
  }

  if (!session) return;

  const isAdmin = perfilAtualCache?.role === 'admin';
  if (!isAdmin) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="padding: 10px;">Acesso restrito a professor/administrador.</td></tr>';
    return;
  }

  const [anoStr, mesStr] = String(mesRef).split('-');
  const ano = parseInt(anoStr, 10);
  const mes = parseInt(mesStr, 10);
  const inicioMes = `${anoStr}-${mesStr}-01`;
  const ultimoDia = new Date(ano, mes, 0).getDate();
  const fimMes = `${anoStr}-${mesStr}-${String(ultimoDia).padStart(2, '0')}`;

  tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="padding: 10px;">Carregando relatório de presenças...</td></tr>';

  let alunosRows = [];
  let checkinsRows = [];

  try {
    const pacote = await consultarComCacheRecente({
      chave: `ftbjj_cache_checkins_mensal_${mesRef}`,
      userId: session.user.id,
      fetcher: async () => {
        const [resAlunos, resCheckins] = await Promise.all([
          client
            .from('profiles')
            .select('id, full_name, belt, is_active')
            .neq('is_active', false)
            .order('full_name', { ascending: true }),
          client
            .from('check_ins')
            .select('user_id, student_name, belt, checkin_date, checked_in_at')
            .gte('checkin_date', inicioMes)
            .lte('checkin_date', fimMes)
        ]);

        if (resAlunos.error || resCheckins.error) {
          throw new Error(resAlunos.error?.message || resCheckins.error?.message || 'Erro ao carregar relatório mensal de check-ins.');
        }

        return {
          alunos: Array.isArray(resAlunos.data) ? resAlunos.data : [],
          checkins: Array.isArray(resCheckins.data) ? resCheckins.data : []
        };
      },
      avisoOffline: `Exibindo relatório de check-ins de ${mesRef} salvo em cache.`
    });

    alunosRows = Array.isArray(pacote?.alunos) ? pacote.alunos : [];
    checkinsRows = Array.isArray(pacote?.checkins) ? pacote.checkins : [];
  } catch (err) {
    console.error('Erro em carregarRelatorioMensalCheckins:', err);
    tbody.innerHTML = '<tr><td colspan="4" style="padding: 10px; color: #ff6b6b;">Erro ao carregar relatório mensal de check-ins.</td></tr>';
    return;
  }

  const resumoPorAluno = new Map();

  alunosRows.forEach((aluno) => {
    resumoPorAluno.set(String(aluno.id), {
      studentName: aluno.full_name || 'Atleta',
      belt: normalizarFaixa(aluno.belt || 'Branca'),
      count: 0,
      lastCheckin: null
    });
  });

  checkinsRows.forEach((chk) => {
    const key = String(chk.user_id);
    if (!resumoPorAluno.has(key)) {
      resumoPorAluno.set(key, {
        studentName: chk.student_name || 'Atleta',
        belt: normalizarFaixa(chk.belt || 'Branca'),
        count: 0,
        lastCheckin: null
      });
    }
    const atual = resumoPorAluno.get(key);
    atual.count += 1;
    const dataRef = chk.checked_in_at || chk.checkin_date;
    if (!atual.lastCheckin || new Date(dataRef) > new Date(atual.lastCheckin)) {
      atual.lastCheckin = dataRef;
    }
  });

  const todasLinhas = [...resumoPorAluno.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.studentName.localeCompare(b.studentName, 'pt-BR');
  });

  const searchInput = document.getElementById('checkinReportSearch');
  const beltFilter = document.getElementById('checkinReportBeltFilter');
  const summaryEl = document.getElementById('checkinReportSummary');
  const exportBtn = document.getElementById('exportCheckinsCsvBtn');

  const normalizarBusca = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  let linhasFiltradasAtual = [...todasLinhas];

  function renderRelatorio() {
    const termo = normalizarBusca(searchInput?.value || '');
    const faixaFiltro = beltFilter?.value || '';

    linhasFiltradasAtual = todasLinhas.filter((item) => {
      const bateNome = !termo || normalizarBusca(`${item.studentName} ${item.belt}`).includes(termo);
      const bateFaixa = !faixaFiltro || item.belt === faixaFiltro;
      return bateNome && bateFaixa;
    });

    if (summaryEl) {
      const totalTreinos = linhasFiltradasAtual.reduce((acc, i) => acc + (Number(i.count) || 0), 0);
      const ativosComTreino = linhasFiltradasAtual.filter((i) => i.count > 0).length;
      summaryEl.textContent = `${linhasFiltradasAtual.length} atletas • ${ativosComTreino} com treino • ${totalTreinos} check-ins`;
    }

    if (linhasFiltradasAtual.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="padding: 10px;">Nenhum registro encontrado para o filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = linhasFiltradasAtual.map((item) => {
      const ultimoFmt = item.lastCheckin
        ? new Date(item.lastCheckin).toLocaleDateString('pt-BR')
        : '-';
      return `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
          <td style="padding: 9px 8px;"><strong>${escapeHtml(item.studentName)}</strong></td>
          <td style="padding: 9px 8px;">${renderizarFaixaComListras(item.belt)}</td>
          <td style="padding: 9px 8px;"><span class="badge">${item.count} ${item.count === 1 ? 'treino' : 'treinos'}</span></td>
          <td style="padding: 9px 8px;">${escapeHtml(ultimoFmt)}</td>
        </tr>
      `;
    }).join('');
  }

  if (searchInput) searchInput.oninput = renderRelatorio;
  if (beltFilter) beltFilter.onchange = renderRelatorio;

  if (exportBtn) {
    exportBtn.onclick = () => {
      if (!linhasFiltradasAtual.length) return;
      const escapar = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const cabecalho = ['Atleta', 'Faixa', 'Treinos no Mes', 'Ultimo Check-in'].map(escapar).join(';');
      const corpo = linhasFiltradasAtual.map((item) => {
        const ultimoFmt = item.lastCheckin
          ? new Date(item.lastCheckin).toLocaleDateString('pt-BR')
          : '-';
        return [item.studentName, item.belt, item.count, ultimoFmt].map(escapar).join(';');
      });
      const blob = new Blob(['\uFEFF' + [cabecalho, ...corpo].join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `checkins-mensal-${mesRef}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };
  }

  renderRelatorio();
}

async function carregarRelatorioMensalCheckins() {
  const tbody = document.getElementById('checkinMonthlyReportTable');
  const monthInput = document.getElementById('checkinReportMonth');
  if (!tbody) return;

  if (monthInput && !monthInput.value) {
    monthInput.value = obterMesAtualISO();
  }
  const mesRef = monthInput?.value || obterMesAtualISO();

  const { data: { session } } = await client.auth.getSession();
  if (!session) return;

  const isAdmin = perfilAtualCache?.role === 'admin';
  if (!isAdmin) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="padding: 10px;">Acesso restrito a professor/administrador.</td></tr>';
    return;
  }

  const [anoStr, mesStr] = mesRef.split('-');
  const ano = parseInt(anoStr, 10);
  const mes = parseInt(mesStr, 10);
  const inicioMes = `${anoStr}-${mesStr}-01`;
  const ultimoDia = new Date(ano, mes, 0).getDate();
  const fimMes = `${anoStr}-${mesStr}-${String(ultimoDia).padStart(2, '0')}`;

  const [resAlunos, resCheckins] = await Promise.all([
    client.from('profiles').select('id, full_name, belt, is_active').neq('is_active', false).order('full_name', { ascending: true }),
    client.from('check_ins').select('user_id, student_name, belt, checkin_date, checked_in_at').gte('checkin_date', inicioMes).lte('checkin_date', fimMes)
  ]);

  if (resAlunos.error || resCheckins.error) {
    tbody.innerHTML = '<tr><td colspan="4" style="padding: 10px; color: #ff6b6b;">Erro ao carregar relatório mensal de check-ins.</td></tr>';
    return;
  }

  const resumoPorAluno = new Map();

  (resAlunos.data || []).forEach((aluno) => {
    resumoPorAluno.set(String(aluno.id), {
      studentName: aluno.full_name || 'Atleta',
      belt: normalizarFaixa(aluno.belt || 'Branca'),
      count: 0,
      lastCheckin: null
    });
  });

  (resCheckins.data || []).forEach((chk) => {
    const key = String(chk.user_id);
    if (!resumoPorAluno.has(key)) {
      resumoPorAluno.set(key, {
        studentName: chk.student_name || 'Atleta',
        belt: normalizarFaixa(chk.belt || 'Branca'),
        count: 0,
        lastCheckin: null
      });
    }
    const atual = resumoPorAluno.get(key);
    atual.count += 1;
    const dataRef = chk.checked_in_at || chk.checkin_date;
    if (!atual.lastCheckin || new Date(dataRef) > new Date(atual.lastCheckin)) {
      atual.lastCheckin = dataRef;
    }
  });

  const linhas = [...resumoPorAluno.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.studentName.localeCompare(b.studentName, 'pt-BR');
  });

  if (linhas.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="padding: 10px;">Nenhum aluno encontrado.</td></tr>';
    return;
  }

  tbody.innerHTML = linhas.map((item) => {
    const ultimoFmt = item.lastCheckin
      ? new Date(item.lastCheckin).toLocaleDateString('pt-BR')
      : '-';
    return `
      <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
        <td style="padding: 9px 8px;"><strong>${escapeHtml(item.studentName)}</strong></td>
        <td style="padding: 9px 8px;">${renderizarFaixaComListras(item.belt)}</td>
        <td style="padding: 9px 8px;"><span class="badge">${item.count} ${item.count === 1 ? 'treino' : 'treinos'}</span></td>
        <td style="padding: 9px 8px;">${escapeHtml(ultimoFmt)}</td>
      </tr>
    `;
  }).join('');
}

document.getElementById('checkinReportMonth')?.addEventListener('change', carregarRelatorioMensalCheckins);
document.getElementById('btnRefreshCheckinReport')?.addEventListener('click', carregarRelatorioMensalCheckins);

document.addEventListener('DOMContentLoaded', () => {
  const suMajorWeight = document.getElementById('suMajorWeight');
  const suMinorWeight = document.getElementById('suMinorWeight');
  const profileWeight = document.getElementById('pWeight');
  const admRegWeight = document.getElementById('admRegWeight');
  const editWeight = document.getElementById('editWeight');

  inicializarSeletorPeso(suMajorWeight);
  inicializarSeletorPeso(suMinorWeight);
  inicializarSeletorPeso(profileWeight);
  inicializarSeletorPeso(admRegWeight);
  inicializarSeletorPeso(editWeight);

  inicializarSeletoresFaixa([
    document.getElementById('suMajorBelt'),
    document.getElementById('suMinorBelt'),
    document.getElementById('pBelt'),
    document.getElementById('admRegBelt'),
    document.getElementById('editBelt')
  ]);

  vincularSeletorEstadoCidade('suMajorState', 'suMajorCity');
  vincularSeletorEstadoCidade('suMinorState', 'suMinorCity');
  vincularSeletorEstadoCidade('admRegState', 'admRegCity');
  vincularSeletorEstadoCidade('pState', 'pCity');
  vincularSeletorEstadoCidade('editState', 'editCity');

  const btnMajorYes = document.getElementById('btnMajorYes');
  const btnMajorNo = document.getElementById('btnMajorNo');
  const signupStepAgeCheck = document.getElementById('signupStepAgeCheck');
  const signupFormMajor = document.getElementById('signupFormMajor');
  const signupFormMinor = document.getElementById('signupFormMinor');

  if (btnMajorYes && btnMajorNo) {
    btnMajorYes.addEventListener('click', () => {
      signupStepAgeCheck?.classList.add('hidden');
      signupFormMajor?.classList.remove('hidden');
      signupFormMinor?.classList.add('hidden');
    });

    btnMajorNo.addEventListener('click', () => {
      signupStepAgeCheck?.classList.add('hidden');
      signupFormMinor?.classList.remove('hidden');
      signupFormMajor?.classList.add('hidden');
    });

    document.querySelectorAll('.btnBackToAge').forEach(btn => {
      btn.addEventListener('click', () => {
        signupFormMajor?.classList.add('hidden');
        signupFormMinor?.classList.add('hidden');
        signupStepAgeCheck?.classList.remove('hidden');
      });
    });
  }

  function normalizarSexoCadastro(valor) {
    if (valor === 'M' || valor === 'm') return 'Masculino';
    if (valor === 'F' || valor === 'f') return 'Feminino';
    return valor;
  }

  const suMajorSex = document.getElementById('suMajorSex');
  const suMajorCategory = document.getElementById('suMajorCategory');
  function catMajor() {
    if (suMajorWeight && suMajorSex && suMajorCategory) {
      suMajorCategory.value = calcularCategoriaPeso(
        suMajorWeight.value,
        normalizarSexoCadastro(suMajorSex.value)
      );
    }
  }
  if (suMajorSex) suMajorSex.addEventListener('change', catMajor);
  if (suMajorWeight) suMajorWeight.addEventListener('change', catMajor);

  const admRegSex = document.getElementById('admRegSex');
  const admRegCategory = document.getElementById('admRegCategory');

  function normalizarSexoAdmin(valor) {
    if (valor === 'M') return 'Masculino';
    if (valor === 'F') return 'Feminino';
    return valor;
  }

  function catAdminReg() {
    if (admRegWeight && admRegSex && admRegCategory) {
      admRegCategory.value = calcularCategoriaPeso(
        admRegWeight.value,
        normalizarSexoAdmin(admRegSex.value)
      );
    }
  }

  if (admRegSex) admRegSex.addEventListener('change', catAdminReg);
  if (admRegWeight) admRegWeight.addEventListener('change', catAdminReg);

  const suMinorSex = document.getElementById('suMinorSex');
  const suMinorCategory = document.getElementById('suMinorCategory');
  function catMinor() {
    if (suMinorWeight && suMinorSex && suMinorCategory) {
      suMinorCategory.value = calcularCategoriaPeso(
        suMinorWeight.value,
        normalizarSexoCadastro(suMinorSex.value)
      );
    }
  }
  if (suMinorSex) suMinorSex.addEventListener('change', catMinor);
  if (suMinorWeight) suMinorWeight.addEventListener('change', catMinor);

  const suMajorHealth = document.getElementById('suMajorHealthIssue');
  if (suMajorHealth) suMajorHealth.addEventListener('change', () => verificarSaude(suMajorHealth.value, document.getElementById('suMajorHealthDetailsWrap')));
  const suMajorDis = document.getElementById('suMajorDisability');
  if (suMajorDis) suMajorDis.addEventListener('change', () => verificarSaude(suMajorDis.value, document.getElementById('suMajorDisabilityDetailsWrap')));

  const suMinorHealth = document.getElementById('suMinorHealthIssue');
  if (suMinorHealth) suMinorHealth.addEventListener('change', () => verificarSaude(suMinorHealth.value, document.getElementById('suMinorHealthDetailsWrap')));
  const suMinorDis = document.getElementById('suMinorDisability');
  if (suMinorDis) suMinorDis.addEventListener('change', () => verificarSaude(suMinorDis.value, document.getElementById('suMinorDisabilityDetailsWrap')));

  const pSex = document.getElementById('pSex');
  const pCategory = document.getElementById('pCategory');
  function atualizarCatPerfil() {
    if (profileWeight && pSex && pCategory) {
      pCategory.value = calcularCategoriaPeso(profileWeight.value, pSex.value);
    }
  }
  if (pSex) pSex.addEventListener('change', atualizarCatPerfil);
  if (profileWeight) profileWeight.addEventListener('change', atualizarCatPerfil);

  const pBirth = document.getElementById('pBirth');
  const pAge = document.getElementById('pAge');
  if (pBirth) {
    pBirth.addEventListener('change', () => {
      if (pAge) pAge.value = calcularIdade(pBirth.value);
      verificarMenorIdade(pBirth.value, [
        document.getElementById('pGuardianNameWrap'),
        document.getElementById('pGuardianPhoneWrap')
      ]);
    });
  }

  const pHealthIssue = document.getElementById('pHealthIssue');
  if (pHealthIssue) {
    pHealthIssue.addEventListener('change', () => {
      verificarSaude(pHealthIssue.value, document.getElementById('pHealthDetailsWrap'));
    });
  }

  const admRegBirth = document.getElementById('admRegBirth');
  if (admRegBirth) {
    admRegBirth.addEventListener('change', () => {
      verificarMenorIdade(admRegBirth.value, [
        document.getElementById('admRegGuardianNameWrap'),
        document.getElementById('admRegGuardianPhoneWrap')
      ]);
    });
  }

  const admRegHealthIssue = document.getElementById('admRegHealthIssue');
  if (admRegHealthIssue) {
    admRegHealthIssue.addEventListener('change', () => {
      verificarSaude(admRegHealthIssue.value, document.getElementById('admRegHealthDetailsWrap'));
    });
  }

  const editSex = document.getElementById('editSex');
  const editCategory = document.getElementById('editCategory');
  function atualizarCatEdit() {
    if (editWeight && editSex && editCategory) {
      editCategory.value = calcularCategoriaPeso(editWeight.value, editSex.value);
    }
  }
  if (editSex) editSex.addEventListener('change', atualizarCatEdit);
  if (editWeight) editWeight.addEventListener('change', atualizarCatEdit);

  const editBirth = document.getElementById('editBirth');
  if (editBirth) {
    editBirth.addEventListener('change', () => {
      verificarMenorIdade(editBirth.value, [
        document.getElementById('editGuardianNameWrap'),
        document.getElementById('editGuardianPhoneWrap')
      ]);
    });
  }

  const editHealthIssue = document.getElementById('editHealthIssue');
  if (editHealthIssue) {
    editHealthIssue.addEventListener('change', () => {
      verificarSaude(editHealthIssue.value, document.getElementById('editHealthDetailsWrap'));
    });
  }

  document.getElementById('btnPrintCredential')?.addEventListener('click', () => {
    window.print();
  });

  const modal = document.getElementById('adminEditModal');
  if (modal) {
    const closeModal = () => {
      modal.classList.add('hidden');
      const delMsg = document.getElementById('adminDeleteStudentMessage');
      const editMsg = document.getElementById('editModalMessage');
      if (delMsg) { delMsg.textContent = ''; delMsg.className = 'message'; }
      if (editMsg) { editMsg.textContent = ''; editMsg.className = 'message'; }
    };
    document.getElementById('closeEditModal')?.addEventListener('click', closeModal);
    document.getElementById('cancelEditModal')?.addEventListener('click', closeModal);
  }
});

const signupFormMajorEl = document.getElementById('signupFormMajor');
if (signupFormMajorEl) {
  signupFormMajorEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!window.validarAceiteTermosApp('acceptAppTermsMajor')) return;
    const birthDate = document.getElementById('suMajorBirth').value;
    const idade = calcularIdade(birthDate);

    if (idade === '' || idade < 18) {
      mostrarMensagem('authMessage', 'Cadastro somente para maiores de 18 anos. A data de nascimento informada indica menoridade.', 'error');
      return;
    }

    const inviteCode = document.getElementById('suMajorInviteCode')?.value.trim() || '';
    const { data: conviteValido, error: conviteError } = await client.rpc('validar_e_consumir_convite', { p_code: inviteCode });
    if (conviteError || !conviteValido) {
      mostrarMensagem('authMessage', 'Código de convite inválido, expirado ou já utilizado. Solicite um código ao professor.', 'error');
      return;
    }

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    const email = document.getElementById('suMajorEmail').value;
    const password = document.getElementById('suMajorPassword').value;
    const full_name = document.getElementById('suMajorName').value;
    const phone = document.getElementById('suMajorPhone').value;
    const state = document.getElementById('suMajorState')?.value || null;
    const city = document.getElementById('suMajorCity').value;
    const sex = document.getElementById('suMajorSex').value || null;
    const belt = normalizarFaixa(document.getElementById('suMajorBelt').value);
    const degree = parseInt(document.getElementById('suMajorDegree').value) || 0;
    const weight = parseFloat(document.getElementById('suMajorWeight').value) || null;
    const weight_category = document.getElementById('suMajorCategory').value || null;

    const has_health_issue = document.getElementById('suMajorHealthIssue').value === 'true';
    const health_issue_details = has_health_issue ? (document.getElementById('suMajorHealthDetails').value || null) : null;
    const has_disability = document.getElementById('suMajorDisability').value === 'true';
    const disability_details = has_disability ? (document.getElementById('suMajorDisabilityDetails').value || null) : null;
    const photo_authorization = document.getElementById('suMajorPhotoAuth').value === 'true';
    const due_day = parseInt(document.getElementById('suMajorDueDay')?.value) || 10;

    const { error } = await client.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name, phone, state, city, birth_date: birthDate, sex, belt, degree, weight, weight_category,
          has_health_issue, health_issue_details, has_disability, disability_details, photo_authorization,
          due_day
        }
      }
    });

    if (btnSubmit) btnSubmit.disabled = false;

    if (error) {
      mostrarMensagem('authMessage', error.message, 'error');
    } else {
      mostrarMensagem('authMessage', 'Cadastro realizado com sucesso! Faça login para entrar.', 'success');
      signupFormMajorEl.reset();
      signupFormMajorEl.classList.add('hidden');
      document.getElementById('signupStepAgeCheck')?.classList.remove('hidden');
      document.getElementById('suMajorHealthDetailsWrap')?.classList.add('hidden');
      document.getElementById('suMajorDisabilityDetailsWrap')?.classList.add('hidden');
      await definirEstadoECidade(document.getElementById('suMajorState'), document.getElementById('suMajorCity'), '', '');
    }
  });
}

const signupFormMinorEl = document.getElementById('signupFormMinor');
if (signupFormMinorEl) {
  signupFormMinorEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!window.validarAceiteTermosApp('acceptAppTermsMinor')) return;
    const birthDate = document.getElementById('suMinorBirth').value;
    const idade = calcularIdade(birthDate);

    if (idade >= 18) {
      mostrarMensagem('authMessage', 'A data de nascimento informada indica que o atleta é maior de 18 anos. Use o cadastro para maiores.', 'error');
      return;
    }

    const inviteCode = document.getElementById('suMinorInviteCode')?.value.trim() || '';
    const { data: conviteValido, error: conviteError } = await client.rpc('validar_e_consumir_convite', { p_code: inviteCode });
    if (conviteError || !conviteValido) {
      mostrarMensagem('authMessage', 'Código de convite inválido, expirado ou já utilizado. Solicite um código ao professor.', 'error');
      return;
    }

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    const guardian_email = document.getElementById('suMinorGuardianEmail').value;
    const email = guardian_email;
    const password = document.getElementById('suMinorPassword').value;

    const full_name = document.getElementById('suMinorName').value;
    const phone = document.getElementById('suMinorPhone').value;
    const state = document.getElementById('suMinorState')?.value || null;
    const city = document.getElementById('suMinorCity').value;
    const sex = document.getElementById('suMinorSex').value || null;
    const belt = normalizarFaixa(document.getElementById('suMinorBelt').value);
    const degree = parseInt(document.getElementById('suMinorDegree').value) || 0;
    const weight = parseFloat(document.getElementById('suMinorWeight').value) || null;
    const weight_category = document.getElementById('suMinorCategory').value || null;

    const guardian_name = document.getElementById('suMinorGuardianName').value || null;
    const guardian_phone = document.getElementById('suMinorGuardianPhone').value || null;

    const has_health_issue = document.getElementById('suMinorHealthIssue').value === 'true';
    const health_issue_details = has_health_issue ? (document.getElementById('suMinorHealthDetails').value || null) : null;
    const has_disability = document.getElementById('suMinorDisability').value === 'true';
    const disability_details = has_disability ? (document.getElementById('suMinorDisabilityDetails').value || null) : null;
    const photo_authorization = document.getElementById('suMinorPhotoAuth').value === 'true';
    const due_day = parseInt(document.getElementById('suMinorDueDay')?.value) || 10;

    const { error } = await client.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name, phone, state, city, birth_date: birthDate, sex, belt, degree, weight, weight_category,
          guardian_name, guardian_phone, guardian_email,
          has_health_issue, health_issue_details, has_disability, disability_details, photo_authorization,
          due_day
        }
      }
    });

    if (btnSubmit) btnSubmit.disabled = false;

    if (error) {
      mostrarMensagem('authMessage', error.message, 'error');
    } else {
      mostrarMensagem('authMessage', 'Cadastro do menor realizado! Baixe os termos abaixo ou envie para o seu WhatsApp.', 'success');

      const msgEl = document.getElementById('authMessage');
      if (msgEl) {
        msgEl.innerHTML += `
          <div style="margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap;">
            <a href="termo_responsabilidade_fagner_tateisi.pdf" target="_blank" style="background: #d4af37; color: #000; padding: 6px 12px; border-radius: 4px; text-decoration: none; font-weight: bold; font-size: 0.85rem;">📄 Baixar Termo de Responsabilidade</a>
            <a href="ficha_anamnese_fagner_tateisi.pdf" target="_blank" style="background: #d4af37; color: #000; padding: 6px 12px; border-radius: 4px; text-decoration: none; font-weight: bold; font-size: 0.85rem;">📋 Baixar Ficha de Anamnese</a>
          </div>
        `;
      }

      signupFormMinorEl.reset();
      signupFormMinorEl.classList.add('hidden');
      document.getElementById('signupStepAgeCheck')?.classList.remove('hidden');
      document.getElementById('suMinorHealthDetailsWrap')?.classList.add('hidden');
      document.getElementById('suMinorDisabilityDetailsWrap')?.classList.add('hidden');
      await definirEstadoECidade(document.getElementById('suMinorState'), document.getElementById('suMinorCity'), '', '');

      if (guardian_phone && typeof window.enviarTermosWhatsApp === 'function') {
        if (confirm('Cadastro concluído! Deseja receber os links do Termo de Responsabilidade e da Ficha de Anamnese no WhatsApp agora?')) {
          window.enviarTermosWhatsApp(full_name, guardian_name, guardian_phone);
        }
      }
    }
  });
}

const adminRegisterForm = document.getElementById('adminRegisterForm');
if (adminRegisterForm) {
  adminRegisterForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    const email = document.getElementById('admRegEmail')?.value || '';
    const password = document.getElementById('admRegPassword')?.value || '';
    const full_name = document.getElementById('admRegName')?.value || '';
    const phone = document.getElementById('admRegPhone')?.value || '';
    const state = document.getElementById('admRegState')?.value || null;
    const city = document.getElementById('admRegCity')?.value || '';
    const birth_date = document.getElementById('admRegBirth')?.value || null;
    const sex = document.getElementById('admRegSex')?.value || null;
    const belt = normalizarFaixa(document.getElementById('admRegBelt')?.value || 'Branca');
    const degree = parseInt(document.getElementById('admRegDegree')?.value) || 0;
    const weight = parseFloat(document.getElementById('admRegWeight')?.value) || null;
    const weight_category = document.getElementById('admRegCategory')?.value || null;
    const guardian_name = document.getElementById('admRegGuardianName')?.value || null;
    const guardian_phone = document.getElementById('admRegGuardianPhone')?.value || null;
    const has_health_issue = document.getElementById('admRegHealthIssue')?.value === 'true';
    const health_issue_details = has_health_issue ? (document.getElementById('admRegHealthDetails')?.value || null) : null;
    const photo_authorization = document.getElementById('admRegPhotoAuth') ? document.getElementById('admRegPhotoAuth').value === 'true' : true;

    const { error } = await client.auth.signUp({
      email, password,
      options: {
        data: {
          full_name, phone, state, city, birth_date, sex, belt, degree, weight, weight_category,
          guardian_name, guardian_phone, has_health_issue, health_issue_details, photo_authorization, is_active: true
        }
      }
    });

    if (btnSubmit) btnSubmit.disabled = false;

    if (error) {
      console.error("Detalhes do erro no cadastro admin:", error);
      mostrarMensagem('admRegMessage', error.message, 'error');
    } else {
      mostrarMensagem('admRegMessage', 'Aluno cadastrado com sucesso!', 'success');

      const idadeAdm = birth_date ? calcularIdade(birth_date) : null;
      const foneResp = guardian_phone || phone;
      if (idadeAdm !== null && idadeAdm < 18 && foneResp && typeof window.enviarTermosWhatsApp === 'function') {
        if (confirm('Atleta menor de idade! Deseja enviar o Termo de Responsabilidade e a Ficha de Anamnese para o WhatsApp do responsável agora?')) {
          window.enviarTermosWhatsApp(full_name, guardian_name, foneResp);
        }
      }

      adminRegisterForm.reset();
      document.getElementById('admRegGuardianNameWrap')?.classList.add('hidden');
      document.getElementById('admRegGuardianPhoneWrap')?.classList.add('hidden');
      document.getElementById('admRegHealthDetailsWrap')?.classList.add('hidden');
      await definirEstadoECidade(document.getElementById('admRegState'), document.getElementById('admRegCity'), '', '');
      if (typeof carregarAlunos === 'function') carregarAlunos();
    }
  });
}

const loginFormEl = document.getElementById('loginForm');
if (loginFormEl) {
  loginFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;

    const { error } = await client.auth.signInWithPassword({ email, password });
    if (btnSubmit) btnSubmit.disabled = false;

    if (error) {
      mostrarMensagem('authMessage', error.message, 'error');
    } else {
      verificarSessao();
    }
  });
}

const logoutBtnEl = document.getElementById('logoutBtn');
if (logoutBtnEl) {
  logoutBtnEl.addEventListener('click', async () => {
    await client.auth.signOut();
    window.location.reload();
  });
}

async function verificarSessao() {
  try {
    const { data: { session } } = await client.auth.getSession();
    if (session) {
      document.getElementById('authView')?.classList.add('hidden');
      document.getElementById('appView')?.classList.remove('hidden');
      document.getElementById('logoutBtn')?.classList.remove('hidden');

      if (navigator.onLine === false && typeof showToast === 'function') {
        showToast('Sem conexão com a internet. Exibindo dados salvos recentemente.', 'info', 4000);
      }

      await carregarPerfil(session.user.id);
      sincronizarUsuarioOneSignal(session.user.id);
      carregarCheckinsHoje();
      carregarBibliotecaTecnicas();
      carregarMeusAvisosFinanceiros(session.user.id);
      carregarSubidasDeFaixa();
      carregarComunicados();
      carregarEnquetes();
      carregarAniversariantesDoMes();
      carregarOpcoesMarcacaoMural();
      carregarMuralPostagens();
    } else {
      document.getElementById('authView')?.classList.remove('hidden');
      document.getElementById('appView')?.classList.add('hidden');
      document.getElementById('logoutBtn')?.classList.add('hidden');
    }
  } catch (err) {
    console.warn('Erro ao verificar sessão:', err);
  }
}

async function carregarMeusAvisosFinanceiros(userId) {
  const container = document.getElementById('myPaymentNoticesContainer');
  const panel = document.getElementById('myPaymentNoticesPanel');
  if (!container || !userId) return;

  const { data, error } = await client
    .from('payment_notices')
    .select('*')
    .eq('student_id', userId)
    .order('created_at', { ascending: false });

  if (error || !data || data.length === 0) {
    container.innerHTML = '';
    panel?.classList.add('hidden');
    return;
  }

  panel?.classList.remove('hidden');
  container.innerHTML = data.map(aviso => `
    <div style="background: rgba(231, 76, 60, 0.1); border: 1px solid rgba(231, 76, 60, 0.4); border-radius: 8px; padding: 12px; margin-bottom: 10px;">
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
        <strong style="color: #ff6b6b;">${escapeHtml(aviso.title)}</strong>
        <span class="muted small">${new Date(aviso.created_at).toLocaleDateString('pt-BR')}</span>
      </div>
      <p style="margin: 6px 0 8px 0; font-size: 0.9rem;">${escapeHtml(aviso.message)}</p>
      ${!aviso.is_read ? `<button type="button" class="ghost" onclick="marcarAvisoComoLido('${aviso.id}')" style="padding: 4px 10px; font-size: 0.8rem;">Marcar como lido</button>` : '<span class="muted small">✓ Lido</span>'}
    </div>
  `).join('');
}

window.marcarAvisoComoLido = async function(noticeId) {
  const { data: { session } } = await client.auth.getSession();
  if (!session) return;
  await client.from('payment_notices').update({ is_read: true }).eq('id', noticeId).eq('student_id', session.user.id);
  carregarMeusAvisosFinanceiros(session.user.id);
};

// ==========================================
// SUBIDA DE FAIXA EM DESTAQUE (BELT_PROMOTIONS)
// ==========================================
async function registrarSubidaDeFaixaSeHouveMudanca({ userId, studentName, oldBelt, newBelt, oldDegree, newDegree }) {
  if (!userId) return;
  const faixaAntiga = normalizarFaixa(oldBelt || 'Branca');
  const faixaNova = normalizarFaixa(newBelt || 'Branca');
  const grauAntigo = parseInt(oldDegree, 10) || 0;
  const grauNovo = parseInt(newDegree, 10) || 0;

  const mudouFaixa = faixaAntiga !== faixaNova;
  const mudouGrau = grauAntigo !== grauNovo;
  if (!mudouFaixa && !mudouGrau) return;

  try {
    const { error } = await client.from('belt_promotions').insert([{
      user_id: userId,
      student_name: studentName || 'Atleta',
      from_belt: faixaAntiga,
      to_belt: faixaNova,
      degree: grauNovo,
      promoted_at: new Date().toISOString()
    }]);

    if (error) {
      console.warn('Aviso ao registrar subida de faixa em belt_promotions:', error.message);
    } else {
      await carregarSubidasDeFaixa();
    }
  } catch (err) {
    console.warn('Aviso inesperado ao registrar subida de faixa:', err);
  }
}

window.excluirSubidaDeFaixa = async function(promotionId) {
  if (!promotionId) return;

  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    alert('Você precisa estar logado para excluir uma graduação.');
    return;
  }

  if (!confirm('Deseja realmente excluir este registro de subida de faixa?')) return;

  const { data: removidos, error } = await client
    .from('belt_promotions')
    .delete()
    .eq('id', promotionId)
    .select();

  if (error) {
    alert('Erro ao excluir subida de faixa: ' + error.message);
    return;
  }

  if (!removidos || removidos.length === 0) {
    alert('Não foi possível excluir o registro. Verifique as permissões (RLS) de DELETE na tabela belt_promotions.');
    return;
  }

  await carregarSubidasDeFaixa();
};

async function carregarSubidasDeFaixa() {
  const container = document.getElementById('beltPromotionsContainer');
  if (!container) return;

  const { data: { session } } = await client.auth.getSession();
  const currentUserId = session?.user?.id || null;

  const { data, error } = await client
    .from('belt_promotions')
    .select('*')
    .order('promoted_at', { ascending: false })
    .limit(8);

  if (error) {
    console.warn('Aviso ao carregar belt_promotions:', error.message);
    return;
  }

  if (!data || data.length === 0) {
    container.innerHTML = '<div class="empty">Nenhuma subida de faixa registrada recentemente.</div>';
    return;
  }

  container.innerHTML = data.map((promo) => {
    const faixaOrigem = normalizarFaixa(promo.from_belt || 'Branca');
    const faixaDestino = normalizarFaixa(promo.to_belt || 'Branca');
    const grau = parseInt(promo.degree, 10) || 0;
    const dataFmt = promo.promoted_at
      ? new Date(promo.promoted_at).toLocaleDateString('pt-BR')
      : (promo.created_at ? new Date(promo.created_at).toLocaleDateString('pt-BR') : '');

    const podeExcluir = Boolean(
      currentUserId &&
      ((perfilAtualCache && perfilAtualCache.role === 'admin') || String(promo.user_id) === String(currentUserId))
    );

    const botaoExcluirHtml = podeExcluir
      ? `<button type="button" onclick="excluirSubidaDeFaixa('${escapeHtml(promo.id)}')" style="background: rgba(231, 76, 60, 0.18); color: #ff8a80; border: 1px solid rgba(231, 76, 60, 0.45); border-radius: 6px; padding: 2px 8px; font-size: 0.74rem; cursor: pointer;">🗑️ Excluir</button>`
      : '';

    return `
      <div style="background: rgba(255,255,255,0.04); border: 1px solid rgba(212,175,55,0.28); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
          <strong style="color: #fff;">${escapeHtml(promo.student_name || 'Atleta')}</strong>
          <div style="display: flex; align-items: center; gap: 8px;">
            <small class="muted">${escapeHtml(dataFmt)}</small>
            ${botaoExcluirHtml}
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; font-size: 0.85rem;">
          ${renderizarFaixaComListras(faixaOrigem)}
          <span style="color: #d4af37; font-weight: 700;">→</span>
          ${renderizarFaixaComListras(faixaDestino)}
          <span class="badge">${grau}º grau</span>
        </div>
      </div>
    `;
  }).join('');
}

let perfilAtualCache = null;

function atualizarCarteirinhaDigital() {
  const data = perfilAtualCache;
  if (!data) return;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText('credName', data.full_name || 'Atleta');
  const faixa = normalizarFaixa(data.belt);
  const grau = parseInt(data.degree, 10) || 0;
  setText('credBeltLine', `Faixa ${faixa} • ${grau}º Grau`);
  setText('credCategory', data.weight_category || obterCategoriaIdade(calcularIdade(data.birth_date)) || '—');

  const cidadeLimpa = limparNomeCidadeSalva(data.city || '');
  const ufLimpa = data.state || extrairUFDeCidadeSalva(data.city || '');
  setText('credLocation', cidadeLimpa && ufLimpa ? `${cidadeLimpa}/${ufLimpa}` : (cidadeLimpa || ufLimpa || '—'));
  setText('credIdCode', `ID: ${String(data.id || '').slice(0, 8).toUpperCase() || '—'}`);

  const badge = document.getElementById('credStatusBadge');
  if (badge) {
    const ativo = data.is_active !== false;
    badge.textContent = ativo ? 'ATIVO' : 'INATIVO';
    badge.className = `id-card-badge ${ativo ? 'active' : 'inactive'}`;
  }

  const photoImg = document.getElementById('credPhotoImg');
  const photoFallback = document.getElementById('credPhotoFallback');
  const iniciais = (data.full_name || 'FT').substring(0, 2).toUpperCase();
  if (photoImg && photoFallback) {
    if (data.avatar_url) {
      photoImg.src = data.avatar_url;
      photoImg.classList.remove('hidden');
      photoFallback.classList.add('hidden');
    } else {
      photoImg.classList.add('hidden');
      photoFallback.classList.remove('hidden');
      photoFallback.textContent = iniciais;
    }
  }

  carregarMinhaOfensivaTreinos();
}

async function carregarPerfil(userId) {
  const { data, error } = await client.from('profiles').select('*').eq('id', userId).single();
  if (error || !data) return;

  perfilAtualCache = data;
  const welcomeEl = document.getElementById('welcomeName');
  if (welcomeEl && data.full_name) {
    welcomeEl.textContent = data.full_name.split(' ')[0];
  }
  atualizarExibicaoAvatar(data.avatar_url, data.full_name);

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val !== null && val !== undefined ? val : '';
  };

  setVal('pName', data.full_name);
  setVal('pBirth', data.birth_date);
  setVal('pAge', calcularIdade(data.birth_date));
  setVal('pPhone', data.phone);

  try {
    await definirEstadoECidade(
      document.getElementById('pState'),
      document.getElementById('pCity'),
      data.state || '',
      data.city || ''
    );
  } catch (err) {
    console.warn('Falha ao carregar estado/cidade no perfil:', err);
  }

  setVal('pSex', data.sex);
  setVal('pBelt', normalizarFaixa(data.belt));
  setVal('pDegree', data.degree || 0);
  setVal('pWeight', data.weight);
  setVal('pCategory', data.weight_category);

  setVal('pGuardianName', data.guardian_name);
  setVal('pGuardianPhone', data.guardian_phone);
  verificarMenorIdade(data.birth_date, [
    document.getElementById('pGuardianNameWrap'),
    document.getElementById('pGuardianPhoneWrap')
  ]);

  const idadePerfil = calcularIdade(data.birth_date);
  const wrapTermo = document.getElementById('pTermoUploadWrap');
  const statusTermo = document.getElementById('termoStatusAtual');

  if (idadePerfil !== '' && idadePerfil < 18) {
    wrapTermo?.classList.remove('hidden');
    if (statusTermo) {
      if (data.termo_assinado_url) {
        statusTermo.innerHTML = `✅ Documento enviado! <a href="${escapeHtml(data.termo_assinado_url)}" target="_blank" style="color: #d4af37; text-decoration: underline;">Ver arquivo atual</a>`;
      } else {
        statusTermo.innerHTML = `<span style="color: #e74c3c;">⚠️ Nenhum termo assinado enviado ainda.</span>`;
      }
    }
  } else {
    wrapTermo?.classList.add('hidden');
  }

  const hasHealth = data.has_health_issue ? 'true' : 'false';
  setVal('pHealthIssue', hasHealth);
  setVal('pHealthDetails', data.health_issue_details);
  verificarSaude(hasHealth, document.getElementById('pHealthDetailsWrap'));

  setVal('pPhotoAuth', data.photo_authorization === false ? 'false' : 'true');

  atualizarCarteirinhaDigital();
  renderizarBlocoBibliotecaTecnicas();

  const adminElements = document.querySelectorAll('.admin-only');
  if (data.role === 'admin') {
    adminElements.forEach(el => el.classList.remove('hidden'));
    try {
      if (typeof carregarCodigosConvite === 'function') carregarCodigosConvite();
    } catch (err) {
      console.warn('Falha ao carregar códigos de convite:', err);
    }
    try {
      if (typeof carregarRelatorioMensalCheckins === 'function') carregarRelatorioMensalCheckins();
    } catch (err) {
      console.warn('Falha ao carregar relatório mensal de check-ins:', err);
    }
  } else {
    adminElements.forEach(el => el.classList.add('hidden'));
  }
}

const profileFormEl = document.getElementById('profileForm');
if (profileFormEl) {
  profileFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      mostrarMensagem('profileMessage', 'Sessão expirada. Faça login novamente.', 'error');
      return;
    }

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    const textoOriginalBtn = btnSubmit ? btnSubmit.textContent : 'Salvar perfil';
    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.textContent = 'Salvando...';
    }

    const restaurarBotao = () => {
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.textContent = textoOriginalBtn;
      }
    };

    let novaAvatarUrl = null;
    const fileInput = document.getElementById('pAvatarInput');
    const arquivoFotoRaw = fileInput?.files?.[0] || null;
    const payloadFoto = arquivoFinalBlob || arquivoFotoRaw;

    if (payloadFoto) {
      const extFoto = arquivoFinalBlob
        ? 'jpg'
        : (arquivoFotoRaw.name.split('.').pop() || 'jpg').toLowerCase();
      const contentTypeFoto = arquivoFinalBlob
        ? 'image/jpeg'
        : (arquivoFotoRaw.type || 'image/jpeg');
      const fileName = `${session.user.id}-${Date.now()}.${extFoto}`;

      const { error: uploadError } = await client.storage
        .from('avatars')
        .upload(fileName, payloadFoto, { upsert: true, contentType: contentTypeFoto });

      if (uploadError) {
        console.error('Erro upload avatar:', uploadError);
        mostrarMensagem('profileMessage', 'Erro ao enviar a foto: ' + uploadError.message, 'error');
        restaurarBotao();
        return;
      }

      const { data: publicUrlData } = client.storage.from('avatars').getPublicUrl(fileName);
      novaAvatarUrl = publicUrlData?.publicUrl || null;
    }

    let novaTermoUrl = null;
    const termoInput = document.getElementById('pTermoFile');
    const termoFile = termoInput?.files?.[0] || null;

    if (termoFile) {
      const termoExt = (termoFile.name.split('.').pop() || 'pdf').toLowerCase();
      const termoPath = `${session.user.id}/termo-${Date.now()}.${termoExt}`;

      const { error: termoUploadError } = await client.storage
        .from('Termos-assinados')
        .upload(termoPath, termoFile, {
          upsert: true,
          contentType: termoFile.type || 'application/octet-stream'
        });

      if (termoUploadError) {
        console.error('Erro upload termo:', termoUploadError);
        mostrarMensagem('profileMessage', 'Erro ao enviar o termo: ' + termoUploadError.message, 'error');
        restaurarBotao();
        return;
      }

      const { data: termoUrlData } = client.storage
        .from('Termos-assinados')
        .getPublicUrl(termoPath);

      novaTermoUrl = termoUrlData?.publicUrl || null;
    }

    const has_health_issue = document.getElementById('pHealthIssue')?.value === 'true';
    const faixaNova = normalizarFaixa(document.getElementById('pBelt')?.value || 'Branca');
    const grauNovo = parseInt(document.getElementById('pDegree')?.value, 10) || 0;
    const nomeNovo = document.getElementById('pName')?.value || '';

    const updates = {
      full_name: nomeNovo,
      birth_date: document.getElementById('pBirth')?.value || null,
      phone: document.getElementById('pPhone')?.value || null,
      city: document.getElementById('pCity')?.value || null,
      sex: document.getElementById('pSex')?.value || null,
      guardian_name: document.getElementById('pGuardianName')?.value || null,
      guardian_phone: document.getElementById('pGuardianPhone')?.value || null,
      belt: faixaNova,
      degree: grauNovo,
      weight: parseFloat(document.getElementById('pWeight')?.value) || null,
      weight_category: document.getElementById('pCategory')?.value || null,
      has_health_issue,
      health_issue_details: has_health_issue ? (document.getElementById('pHealthDetails')?.value || null) : null,
      photo_authorization: document.getElementById('pPhotoAuth')?.value === 'false' ? false : true,
      updated_at: new Date().toISOString()
    };

    const pStateVal = document.getElementById('pState')?.value;
    if (pStateVal !== undefined) updates.state = pStateVal || null;

    if (novaAvatarUrl) updates.avatar_url = novaAvatarUrl;
    if (novaTermoUrl) updates.termo_assinado_url = novaTermoUrl;

    const faixaAnterior = perfilAtualCache?.belt;
    const grauAnterior = perfilAtualCache?.degree;

    const { error } = await client
      .from('profiles')
      .update(updates)
      .eq('id', session.user.id);

    restaurarBotao();

    if (error) {
      console.error('Erro update profiles:', error);
      mostrarMensagem('profileMessage', 'Erro ao salvar perfil: ' + error.message, 'error');
    } else {
      await registrarSubidaDeFaixaSeHouveMudanca({
        userId: session.user.id,
        studentName: nomeNovo || perfilAtualCache?.full_name || 'Atleta',
        oldBelt: faixaAnterior,
        newBelt: faixaNova,
        oldDegree: grauAnterior,
        newDegree: grauNovo
      });
      mostrarMensagem('profileMessage', 'Perfil atualizado com sucesso!', 'success');
      if (fileInput) fileInput.value = '';
      if (termoInput) termoInput.value = '';
      arquivoFinalBlob = null;
      await carregarPerfil(session.user.id);
    }
  });
}

let listaComunicadosAtual = [];

async function carregarComunicados() {
  const container = document.getElementById('announcements');
  if (!container) return;

  let data = [];
  let falhouSemCache = false;

  try {
    const retornada = await consultarComCacheRecente({
      chave: 'ftbjj_cache_comunicados',
      fetcher: async () => {
        const { data: rows, error } = await client
          .from('announcements')
          .select('*')
          .order('created_at', { ascending: false });

        if (error) {
          throw new Error(error.message || 'Erro ao carregar comunicados');
        }
        return Array.isArray(rows) ? rows : [];
      },
      avisoOffline: 'Exibindo comunicados salvos recentemente (sem conexão estável).'
    });
    data = Array.isArray(retornada) ? retornada : [];
  } catch (err) {
    console.error('Erro em carregarComunicados:', err);
    falhouSemCache = true;
    data = [];
  }

  if (falhouSemCache && data.length === 0) {
    container.innerHTML = '<div class="empty">Não foi possível carregar os comunicados no momento.</div>';
    return;
  }

  if (data.length === 0) {
    listaComunicadosAtual = [];
    container.innerHTML = '<div class="empty">Nenhum comunicado publicado no momento.</div>';
    return;
  }

  listaComunicadosAtual = data;

  let isAdmin = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.role === 'admin';
  if (!isAdmin && navigator.onLine !== false) {
    try {
      const { data: authData } = await client.auth.getUser();
      const user = authData?.user;
      if (user) {
        const { data: profile } = await client
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .single();
        isAdmin = Boolean(profile && profile.role === 'admin');
      }
    } catch (_) {
      isAdmin = false;
    }
  }

  container.innerHTML = data.map(a => {
    const safeId = escapeHtml(String(a.id ?? ''));
    const botoesAdmin = isAdmin ? `
      <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; gap: 8px;">
        <button type="button" onclick="abrirModalEditarComunicado('${safeId}')" style="background: #f39c12; color: #fff; border: none; padding: 4px 10px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">✏️ Editar</button>
        <button type="button" onclick="deletarComunicado('${safeId}')" style="background: #e74c3c; color: #fff; border: none; padding: 4px 10px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">🗑️ Excluir</button>
      </div>
    ` : '';

    const imagemHtml = a.image_url
      ? `<img src="${escapeHtml(a.image_url)}" alt="${escapeHtml(a.title || 'Imagem do comunicado')}" style="width: 100%; max-height: 420px; object-fit: contain; border-radius: 8px; margin-top: 10px; display: block; background: rgba(0, 0, 0, 0.25);" loading="lazy">`
      : '';

    const dataFormatada = a.created_at ? new Date(a.created_at).toLocaleDateString('pt-BR') : '';

    return `
      <article class="announcement-card">
        <span class="badge">${escapeHtml(a.kind || 'Comunicado')}</span>
        <h3>${escapeHtml(a.title || '')}</h3>
        <p>${escapeHtml(a.body || '')}</p>
        ${imagemHtml}
        <small>${escapeHtml(dataFormatada)}</small>
        ${botoesAdmin}
      </article>
    `;
  }).join('');
}

async function carregarEnquetes() {
  const container = document.getElementById('pollsContainer');
  if (!container) return;

  let payload = { polls: [], votes: [] };
  let falhouSemCache = false;

  try {
    const retornada = await consultarComCacheRecente({
      chave: 'ftbjj_cache_enquetes_votos',
      fetcher: async () => {
        const { data: polls, error: pollsError } = await client
          .from('polls')
          .select('*')
          .order('created_at', { ascending: false });

        if (pollsError) {
          throw new Error(pollsError.message || 'Erro ao carregar enquetes');
        }

        const { data: votes, error: votesError } = await client
          .from('poll_votes')
          .select('*, profiles:user_id(full_name)');

        if (votesError) {
          throw new Error(votesError.message || 'Erro ao carregar votos das enquetes');
        }

        return {
          polls: Array.isArray(polls) ? polls : [],
          votes: Array.isArray(votes) ? votes : []
        };
      },
      avisoOffline: 'Exibindo enquetes salvas recentemente (sem conexão estável).'
    });

    if (retornada && typeof retornada === 'object') {
      payload = retornada;
    }
  } catch (err) {
    console.error('Erro em carregarEnquetes:', err);
    falhouSemCache = true;
    payload = { polls: [], votes: [] };
  }

  const polls = Array.isArray(payload.polls) ? payload.polls : [];
  const votes = Array.isArray(payload.votes) ? payload.votes : [];

  if (falhouSemCache && polls.length === 0) {
    container.innerHTML = '<div class="empty">Não foi possível carregar as enquetes no momento.</div>';
    return;
  }

  if (polls.length === 0) {
    listaEnquetesAtual = [];
    container.innerHTML = '<div class="empty">Nenhuma enquete ativa no momento.</div>';
    return;
  }

  listaEnquetesAtual = polls;

  let isAdmin = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.role === 'admin';
  let currentUserId = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.id ? perfilAtualCache.id : null;

  try {
    if (!currentUserId && navigator.onLine !== false) {
      const { data: authData } = await client.auth.getUser();
      currentUserId = authData?.user?.id || null;
    }
    if (!isAdmin && currentUserId && navigator.onLine !== false) {
      const { data: profile } = await client
        .from('profiles')
        .select('role')
        .eq('id', currentUserId)
        .single();
      isAdmin = Boolean(profile && profile.role === 'admin');
    }
  } catch (_) {}

  container.innerHTML = polls.map(poll => {
    const safePollId = escapeHtml(String(poll.id ?? ''));
    const pollVotes = votes.filter(v => String(v.poll_id) === String(poll.id));
    const totalVotos = pollVotes.length;
    const jaVotou = currentUserId
      ? pollVotes.some(v => String(v.user_id) === String(currentUserId))
      : false;

    const dataFormatada = poll.event_date
      ? new Date(poll.event_date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
      : 'Data a definir';

    let listaVotantesHtml = '';
    if (isAdmin) {
      const nomesVotantes = pollVotes
        .map(v => escapeHtml(v.profiles?.full_name || v.profiles?.name || 'Atleta'))
        .join(', ') || 'Nenhum voto ainda.';
      listaVotantesHtml = `
        <div style="margin-top: 10px; font-size: 0.85rem; background: rgba(255,255,255,0.05); padding: 8px; border-radius: 6px;">
          <strong>🛡️ Alunos confirmados (${totalVotos}):</strong> <span style="color: #ccc;">${nomesVotantes}</span>
        </div>
      `;
    }

    const botaoVoto = jaVotou ? `
      <button type="button" onclick="votarEnquete('${safePollId}', 'remover')" style="background: #e74c3c; color: #fff; border: none; padding: 8px 14px; border-radius: 6px; cursor: pointer; font-weight: 600;">❌ Cancelar minha presença</button>
    ` : `
      <button type="button" onclick="votarEnquete('${safePollId}', 'votar')" style="background: #2ecc71; color: #fff; border: none; padding: 8px 14px; border-radius: 6px; cursor: pointer; font-weight: 600;">✅ Confirmar Presença</button>
    `;

    const botoesAdminPoll = isAdmin ? `
      <div style="margin-top: 10px; display: flex; gap: 8px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 8px;">
        <button type="button" onclick="abrirModalEditarEnquete('${safePollId}')" style="background: #f39c12; color: #fff; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">✏️ Editar</button>
        <button type="button" onclick="deletarEnquete('${safePollId}')" style="background: #e74c3c; color: #fff; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">🗑️ Excluir</button>
      </div>
    ` : '';

    return `
      <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); padding: 15px; border-radius: 8px; margin-bottom: 12px;">
        <h3 style="margin: 0 0 5px 0; color: #fff;">${escapeHtml(poll.title || '')}</h3>
        <p style="margin: 0 0 10px 0; color: #d4af37; font-size: 0.9rem;">📅 ${escapeHtml(dataFormatada)}</p>
        <p style="margin: 0 0 12px 0; font-size: 0.9rem; color: #aaa;">Total de confirmações: <strong>${totalVotos}</strong></p>

        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          ${botaoVoto}
        </div>

        ${listaVotantesHtml}
        ${botoesAdminPoll}
      </div>
    `;
  }).join('');
}

async function carregarAniversariantesDoMes() {
  const container = document.getElementById('birthdaysContainer');
  if (!container) return;

  const mesAtual = new Date().getMonth() + 1;
  let data = [];
  let falhouSemCache = false;

  try {
    const retornada = await consultarComCacheRecente({
      chave: `ftbjj_cache_aniversariantes_mes_${mesAtual}`,
      fetcher: async () => {
        const { data: rows, error } = await client
          .from('profiles')
          .select('full_name, birth_date, belt, is_active')
          .eq('is_active', true);

        if (error) {
          throw new Error(error.message || 'Erro ao carregar aniversariantes');
        }
        return Array.isArray(rows) ? rows : [];
      },
      avisoOffline: 'Exibindo aniversariantes salvos recentemente (sem conexão estável).'
    });
    data = Array.isArray(retornada) ? retornada : [];
  } catch (err) {
    console.error('Erro em carregarAniversariantesDoMes:', err);
    falhouSemCache = true;
    data = [];
  }

  if (falhouSemCache && data.length === 0) {
    container.innerHTML = '<span class="muted small">Não foi possível carregar os aniversariantes no momento.</span>';
    return;
  }

  const aniversariantes = data.filter(p => {
    if (!p || p.is_active === false || !p.birth_date) return false;
    const partes = String(p.birth_date).split('-');
    const mesNascimento = parseInt(partes[1], 10);
    return mesNascimento === mesAtual;
  });

  if (aniversariantes.length === 0) {
    container.innerHTML = '<span class="muted small">Nenhum aniversariante este mês.</span>';
    return;
  }

  aniversariantes.sort((a, b) => {
    const diaA = parseInt(String(a.birth_date).split('-')[2], 10) || 0;
    const diaB = parseInt(String(b.birth_date).split('-')[2], 10) || 0;
    return diaA - diaB;
  });

  container.innerHTML = aniversariantes.map(p => {
    const dia = String(p.birth_date).split('-')[2]?.slice(0, 2) || '';
    const nome = escapeHtml(p.full_name || 'Aluno');
    const faixa = escapeHtml(normalizarFaixa(p.belt));

    return `
      <div style="background: rgba(255,255,255,0.06); padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); font-size: 0.9rem; margin-bottom: 6px;">
        <strong style="color: #d4af37;">Dia ${escapeHtml(dia)}</strong> • ${nome} <span class="muted small">(${faixa})</span>
      </div>
    `;
  }).join('');
}

window.abrirModalEditarComunicado = function(id) {
  const item = listaComunicadosAtual.find(a => String(a.id) === String(id));
  if (!item) return;

  document.getElementById('editAnnId').value = item.id;
  document.getElementById('editAnnTitle').value = item.title || '';
  document.getElementById('editAnnBody').value = item.body || '';
  document.getElementById('editAnnouncementModal')?.classList.remove('hidden');
};

document.getElementById('closeEditAnnModal')?.addEventListener('click', () => {
  document.getElementById('editAnnouncementModal')?.classList.add('hidden');
});

document.getElementById('editAnnouncementForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('editAnnId').value;
  const title = document.getElementById('editAnnTitle').value.trim();
  const body = document.getElementById('editAnnBody').value.trim();

  const { error } = await client.from('announcements').update({ title, body }).eq('id', id);

  if (error) {
    alert('Erro ao atualizar comunicado: ' + error.message);
    return;
  }

  document.getElementById('editAnnouncementModal')?.classList.add('hidden');
  carregarComunicados();
});

window.deletarComunicado = async function(id) {
  if (!confirm('Tem certeza de que deseja apagar este comunicado?')) return;

  const { error } = await client.from('announcements').delete().eq('id', id);

  if (error) {
    alert('Erro ao excluir comunicado: ' + error.message);
    return;
  }

  carregarComunicados();
};

const announcementFormEl = document.getElementById('announcementForm');
if (announcementFormEl) {
  announcementFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit?.disabled) return;

    const validacao = await validarAcaoCritica({
      requerSessao: true,
      requerAdmin: true, // troque para false se qualquer aluno puder publicar
      rotuloAcao: 'publicar comunicado'
    });
    if (!validacao.ok) return;

    const session = validacao.session;
    const title = (document.getElementById('announcementTitle')?.value || '').trim();
    const body = (document.getElementById('announcementBody')?.value || '').trim();
    const kind = document.getElementById('aType') ? document.getElementById('aType').value : 'Comunicado';

    if (!title || !body) {
      mostrarMensagem('announcementMessage', 'Preencha o título e o texto do comunicado.', 'error');
      showToast('Preencha o título e o texto do comunicado.', 'error');
      return;
    }

    setButtonLoading(btnSubmit, true, 'Publicando...');

    try {
      let imageUrl = null;
      const imageInput = document.getElementById('announcementImageInput');
      const imageFile = imageInput?.files?.[0] || null;

      if (imageFile) {
        const ext = (imageFile.name.split('.').pop() || 'jpg').toLowerCase();
        const filePath = `${session.user.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;

        const { error: uploadError } = await client.storage
          .from('announcements')
          .upload(filePath, imageFile, {
            upsert: false,
            contentType: imageFile.type || 'image/jpeg'
          });

        if (uploadError) {
          console.error('Erro upload imagem comunicado:', uploadError);
          mostrarMensagem('announcementMessage', 'Erro ao enviar a imagem: ' + uploadError.message, 'error');
          showToast('Erro ao enviar a imagem do comunicado.', 'error');
          return;
        }

        const { data: publicUrlData } = client.storage
          .from('announcements')
          .getPublicUrl(filePath);

        imageUrl = publicUrlData?.publicUrl || null;
      }

      const { error } = await client.from('announcements').insert([{
        title,
        body,
        kind,
        image_url: imageUrl,
        created_by: session.user.id
      }]);

      if (error) {
        mostrarMensagem('announcementMessage', error.message, 'error');
        showToast('Erro ao publicar comunicado.', 'error');
      } else {
        mostrarMensagem('announcementMessage', 'Comunicado publicado com sucesso!', 'success');
        showToast('Comunicado publicado com sucesso!', 'success');
        enviarNotificacaoOneSignal({
          title: `${kind || 'Comunicado'}: ${title}`,
          message: String(body || '').slice(0, 140),
          data: { type: 'announcement', kind }
        });
        announcementFormEl.reset();
        if (imageInput) imageInput.value = '';
        carregarComunicados();
      }
    } finally {
      setButtonLoading(btnSubmit, false);
    }
  });
}

let listaEnquetesAtual = [];

async function carregarEnquetes() {
  const container = document.getElementById('pollsContainer');
  if (!container) return;

  const resultado = await consultarComCacheRecente({
    chaveCache: 'ftbjj_cache_enquetes_votos',
    fetcher: async () => {
      const { data: polls, error: pollsError } = await client
        .from('polls')
        .select('*')
        .order('created_at', { ascending: false });

      if (pollsError) {
        throw new Error(pollsError.message || 'Erro ao carregar enquetes');
      }

      const { data: votes, error: votesError } = await client
        .from('poll_votes')
        .select('*, profiles:user_id(full_name)');

      if (votesError) {
        throw new Error(votesError.message || 'Erro ao carregar votos das enquetes');
      }

      return {
        polls: Array.isArray(polls) ? polls : [],
        votes: Array.isArray(votes) ? votes : []
      };
    },
    aoUsarCache: () => {
      if (typeof showToast === 'function') {
        showToast('Sem conexão com o servidor. Exibindo enquetes salvas recentemente.', 'info', 3500);
      }
    }
  });

  const payload = resultado?.data || {};
  const polls = Array.isArray(payload.polls) ? payload.polls : [];
  const votes = Array.isArray(payload.votes) ? payload.votes : [];

  if (!resultado?.ok && polls.length === 0) {
    container.innerHTML = '<div class="empty">Não foi possível carregar as enquetes no momento.</div>';
    return;
  }

  if (polls.length === 0) {
    listaEnquetesAtual = [];
    container.innerHTML = '<div class="empty">Nenhuma enquete ativa no momento.</div>';
    return;
  }

  listaEnquetesAtual = polls;

  let isAdmin = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.role === 'admin';
  let currentUserId = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.id ? perfilAtualCache.id : null;

  try {
    if (!currentUserId && navigator.onLine !== false) {
      const { data: authData } = await client.auth.getUser();
      currentUserId = authData?.user?.id || null;
    }
    if (!isAdmin && currentUserId && navigator.onLine !== false) {
      const { data: profile } = await client
        .from('profiles')
        .select('role')
        .eq('id', currentUserId)
        .single();
      isAdmin = Boolean(profile && profile.role === 'admin');
    }
  } catch (_) {
    // Mantém valores em cache/sessão local se houver falha de rede
  }

  container.innerHTML = polls.map(poll => {
    const safePollId = escapeHtml(String(poll.id ?? ''));
    const pollVotes = votes.filter(v => String(v.poll_id) === String(poll.id));
    const totalVotos = pollVotes.length;
    const jaVotou = currentUserId
      ? pollVotes.some(v => String(v.user_id) === String(currentUserId))
      : false;

    const dataFormatada = poll.event_date
      ? new Date(poll.event_date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
      : 'Data a definir';

    let listaVotantesHtml = '';
    if (isAdmin) {
      const nomesVotantes = pollVotes
        .map(v => escapeHtml(v.profiles?.full_name || v.profiles?.name || 'Atleta'))
        .join(', ') || 'Nenhum voto ainda.';
      listaVotantesHtml = `
        <div style="margin-top: 10px; font-size: 0.85rem; background: rgba(255,255,255,0.05); padding: 8px; border-radius: 6px;">
          <strong>🛡️ Alunos confirmados (${totalVotos}):</strong> <span style="color: #ccc;">${nomesVotantes}</span>
        </div>
      `;
    }

    const botaoVoto = jaVotou ? `
      <button type="button" onclick="votarEnquete('${safePollId}', 'remover')" style="background: #e74c3c; color: #fff; border: none; padding: 8px 14px; border-radius: 6px; cursor: pointer; font-weight: 600;">❌ Cancelar minha presença</button>
    ` : `
      <button type="button" onclick="votarEnquete('${safePollId}', 'votar')" style="background: #2ecc71; color: #fff; border: none; padding: 8px 14px; border-radius: 6px; cursor: pointer; font-weight: 600;">✅ Confirmar Presença</button>
    `;

    const botoesAdminPoll = isAdmin ? `
      <div style="margin-top: 10px; display: flex; gap: 8px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 8px;">
        <button type="button" onclick="abrirModalEditarEnquete('${safePollId}')" style="background: #f39c12; color: #fff; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">✏️ Editar</button>
        <button type="button" onclick="deletarEnquete('${safePollId}')" style="background: #e74c3c; color: #fff; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;">🗑️ Excluir</button>
      </div>
    ` : '';

    return `
      <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); padding: 15px; border-radius: 8px; margin-bottom: 12px;">
        <h3 style="margin: 0 0 5px 0; color: #fff;">${escapeHtml(poll.title || '')}</h3>
        <p style="margin: 0 0 10px 0; color: #d4af37; font-size: 0.9rem;">📅 ${escapeHtml(dataFormatada)}</p>
        <p style="margin: 0 0 12px 0; font-size: 0.9rem; color: #aaa;">Total de confirmações: <strong>${totalVotos}</strong></p>

        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          ${botaoVoto}
        </div>

        ${listaVotantesHtml}
        ${botoesAdminPoll}
      </div>
    `;
  }).join('');
}

window.votarEnquete = async function(pollId, acao) {
  const { data: { user } } = await client.auth.getUser();
  if (!user) {
    alert('Você precisa estar logado para votar.');
    return;
  }

  if (acao === 'votar') {
    const { error } = await client.from('poll_votes').insert([{ poll_id: pollId, user_id: user.id }]);
    if (error) {
      alert('Erro ao registrar voto: ' + error.message);
      return;
    }
  } else {
    const { error } = await client.from('poll_votes').delete().eq('poll_id', pollId).eq('user_id', user.id);
    if (error) {
      alert('Erro ao cancelar voto: ' + error.message);
      return;
    }
  }

  carregarEnquetes();
};

const pollFormEl = document.getElementById('pollForm');
if (pollFormEl) {
  pollFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      alert('Sessão expirada. Faça login novamente.');
      return;
    }

    const title = document.getElementById('pollTitle').value.trim();
    const event_date = document.getElementById('pollEventDate').value;

    if (!title || !event_date) {
      alert('Preencha o título e a data da enquete!');
      return;
    }

    const { error } = await client.from('polls').insert([{ title, event_date, created_by: session.user.id }]);

    if (error) {
      alert('Erro ao publicar enquete: ' + error.message);
      return;
    }

    const dataEnqueteFmt = event_date ? new Date(event_date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Data a definir';
    enviarNotificacaoOneSignal({
      title: `Nova enquete: ${title}`,
      message: `Confirme sua presença! Evento em ${dataEnqueteFmt}.`,
      data: { type: 'poll' }
    });
    pollFormEl.reset();
    alert('Enquete publicada com sucesso!');
    carregarEnquetes();
  });
}

window.deletarEnquete = async function(id) {
  if (!id) return;

  const validacao = await validarAcaoCritica({
    requerSessao: true,
    requerAdmin: true,
    rotuloAcao: 'excluir esta enquete'
  });
  if (!validacao.ok) return;

  if (!confirm('Deseja realmente apagar esta enquete?')) return;

  const { error: errVotes } = await client.from('poll_votes').delete().eq('poll_id', id);
  if (errVotes) {
    if (typeof showToast === 'function') {
      showToast('Erro ao remover votos da enquete: ' + errVotes.message, 'error');
    } else {
      alert('Erro ao remover votos da enquete: ' + errVotes.message);
    }
    return;
  }

  const { data, error } = await client.from('polls').delete().eq('id', id).select();

  if (error) {
    if (typeof showToast === 'function') {
      showToast('Erro ao apagar enquete: ' + error.message, 'error');
    } else {
      alert('Erro ao apagar enquete: ' + error.message);
    }
    return;
  }

  if (!data || data.length === 0) {
    const msgRls = 'Permissão negada no Supabase! É necessário liberar a política de DELETE na tabela polls.';
    if (typeof showToast === 'function') {
      showToast(msgRls, 'error', 5000);
    } else {
      alert(msgRls);
    }
    return;
  }

  if (typeof showToast === 'function') {
    showToast('Enquete excluída com sucesso!', 'success');
  }
  carregarEnquetes();
};

window.abrirModalEditarEnquete = function(id) {
  const item = listaEnquetesAtual.find(p => String(p.id) === String(id));
  if (!item) return;

  document.getElementById('editPollId').value = item.id;
  document.getElementById('editPollTitle').value = item.title || '';
  if (item.event_date) {
    document.getElementById('editPollEventDate').value = item.event_date.slice(0, 16);
  }
  document.getElementById('editPollModal')?.classList.remove('hidden');
};

document.getElementById('closeEditPollModal')?.addEventListener('click', () => {
  document.getElementById('editPollModal')?.classList.add('hidden');
});

document.getElementById('editPollForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('editPollId').value;
  const title = document.getElementById('editPollTitle').value.trim();
  const event_date = document.getElementById('editPollEventDate').value;

  const { error } = await client.from('polls').update({ title, event_date }).eq('id', id);

  if (error) {
    alert('Erro ao atualizar enquete: ' + error.message);
    return;
  }

  document.getElementById('editPollModal')?.classList.add('hidden');
  carregarEnquetes();
});

const btnTabComunicado = document.getElementById('tabManageAnnouncement');
const btnTabEnquete = document.getElementById('tabManagePoll');
const formComunicado = document.getElementById('announcementForm');
const formEnquete = document.getElementById('pollForm');

if (btnTabComunicado && btnTabEnquete && formComunicado && formEnquete) {
  btnTabEnquete.addEventListener('click', () => {
    btnTabEnquete.classList.remove('ghost');
    btnTabEnquete.classList.add('primary');
    btnTabComunicado.classList.remove('primary');
    btnTabComunicado.classList.add('ghost');

    formComunicado.classList.add('hidden');
    formEnquete.classList.remove('hidden');
  });

  btnTabComunicado.addEventListener('click', () => {
    btnTabComunicado.classList.remove('ghost');
    btnTabComunicado.classList.add('primary');
    btnTabEnquete.classList.remove('primary');
    btnTabEnquete.classList.add('ghost');

    formComunicado.classList.remove('hidden');
    formEnquete.classList.add('hidden');
  });
}

async function carregarAniversariantesDoMes() {
  const container = document.getElementById('birthdaysContainer');
  if (!container) return;

  const mesAtual = new Date().getMonth() + 1;

  const resultado = await consultarComCacheRecente({
    chaveCache: `ftbjj_cache_aniversariantes_mes_${mesAtual}`,
    fetcher: async () => {
      const { data, error } = await client
        .from('profiles')
        .select('full_name, birth_date, belt, is_active')
        .eq('is_active', true);

      if (error) {
        throw new Error(error.message || 'Erro ao carregar aniversariantes');
      }
      return Array.isArray(data) ? data : [];
    },
    aoUsarCache: () => {
      if (typeof showToast === 'function') {
        showToast('Sem conexão com o servidor. Exibindo aniversariantes salvos recentemente.', 'info', 3500);
      }
    }
  });

  const data = Array.isArray(resultado?.data) ? resultado.data : [];

  if (!resultado?.ok && data.length === 0) {
    container.innerHTML = '<span class="muted small">Não foi possível carregar os aniversariantes no momento.</span>';
    return;
  }

  const aniversariantes = data.filter(p => {
    if (!p || p.is_active === false || !p.birth_date) return false;
    const partes = String(p.birth_date).split('-');
    const mesNascimento = parseInt(partes[1], 10);
    return mesNascimento === mesAtual;
  });

  if (aniversariantes.length === 0) {
    container.innerHTML = '<span class="muted small">Nenhum aniversariante este mês.</span>';
    return;
  }

  aniversariantes.sort((a, b) => {
    const diaA = parseInt(String(a.birth_date).split('-')[2], 10) || 0;
    const diaB = parseInt(String(b.birth_date).split('-')[2], 10) || 0;
    return diaA - diaB;
  });

  container.innerHTML = aniversariantes.map(p => {
    const dia = String(p.birth_date).split('-')[2]?.slice(0, 2) || '';
    const nome = escapeHtml(p.full_name || 'Aluno');
    const faixa = escapeHtml(normalizarFaixa(p.belt));

    return `
      <div style="background: rgba(255,255,255,0.06); padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); font-size: 0.9rem; margin-bottom: 6px;">
        <strong style="color: #d4af37;">Dia ${escapeHtml(dia)}</strong> • ${nome} <span class="muted small">(${faixa})</span>
      </div>
    `;
  }).join('');
}

async function carregarAlunos() {
  const tbody = document.getElementById('studentsTable');
  if (!tbody) return;

  let session = null;
  try {
    const { data: sessionData } = await client.auth.getSession();
    session = sessionData?.session || null;
  } catch (_) {
    session = null;
  }

  const userIdAtual = session?.user?.id || (typeof perfilAtualCache !== 'undefined' ? perfilAtualCache?.id : null) || null;

  let data = [];
  let falhouSemCache = false;

  try {
    const listaRetornada = await consultarComCacheRecente({
      chave: 'ftbjj_cache_alunos_lista',
      userId: userIdAtual,
      fetcher: async () => {
        const { data: rows, error } = await client.from('profiles').select('*');
        if (error) {
          throw new Error(error.message || 'Erro ao carregar alunos');
        }
        return Array.isArray(rows) ? rows : [];
      },
      avisoOffline: 'Exibindo lista de alunos salva recentemente (sem conexão estável).'
    });
    data = Array.isArray(listaRetornada) ? listaRetornada : [];
  } catch (err) {
    console.error('Erro em carregarAlunos:', err);
    falhouSemCache = true;
    data = [];
  }

  if (falhouSemCache && data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6">Erro ao carregar alunos.</td></tr>';
    return;
  }

  let isAdmin = typeof perfilAtualCache !== 'undefined' && perfilAtualCache?.role === 'admin';
  if (userIdAtual) {
    const perfilAtual = data.find(p => String(p.id) === String(userIdAtual));
    if (perfilAtual?.role === 'admin') {
      isAdmin = true;
    }
  }

  const tableEl = tbody.closest('table');
  const theadRow = tableEl?.querySelector('thead tr');
  if (theadRow) {
    if (isAdmin) {
      theadRow.innerHTML = `
        <th>Aluno</th>
        <th>Cidade</th>
        <th>Vencimento</th>
        <th>Faixa / Grau</th>
        <th>Idade</th>
        <th>Peso</th>
      `;
    } else {
      theadRow.innerHTML = `
        <th>Nome</th>
        <th>Cidade</th>
        <th>Faixa</th>
        <th>Idade</th>
        <th>Cat. Idade</th>
        <th>Cat. Peso</th>
      `;
    }
  }

  const filterCityEl = document.getElementById('filterStudentCity');
  const filterSexEl = document.getElementById('filterStudentSex');
  const filterWeightCatEl = document.getElementById('filterStudentWeightCategory');
  const filterAgeCatEl = document.getElementById('filterStudentAgeCategory');
  const clearFiltersBtn = document.getElementById('clearStudentFiltersBtn');
  const searchInput = document.getElementById('studentSearch');
  const exportCsvBtn = document.getElementById('exportStudentsCsvBtn');

  if (filterCityEl) {
    const cidadeSelecionada = filterCityEl.value;
    const cidades = [...new Set(
      data.map(s => String(s.city || '').trim()).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    filterCityEl.innerHTML = '<option value="">Todas as cidades</option>';
    cidades.forEach(cidade => {
      const opt = document.createElement('option');
      opt.value = cidade;
      opt.textContent = cidade;
      filterCityEl.appendChild(opt);
    });
    if (cidadeSelecionada && cidades.includes(cidadeSelecionada)) {
      filterCityEl.value = cidadeSelecionada;
    }
  }

  if (filterWeightCatEl) {
    const pesoCatSelecionada = filterWeightCatEl.value;
    const categoriasPeso = [...new Set(
      data.map(s => String(s.weight_category || '').trim()).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    filterWeightCatEl.innerHTML = '<option value="">Todas as categorias de peso</option>';
    categoriasPeso.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      filterWeightCatEl.appendChild(opt);
    });
    if (pesoCatSelecionada && categoriasPeso.includes(pesoCatSelecionada)) {
      filterWeightCatEl.value = pesoCatSelecionada;
    }
  }

  function normalizarTextoBusca(valor) {
    return String(valor || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function normalizarSexoFiltro(sexo) {
    const val = String(sexo || '').trim();
    if (val === 'M' || val.toLowerCase() === 'masculino') return 'Masculino';
    if (val === 'F' || val.toLowerCase() === 'feminino') return 'Feminino';
    return val;
  }

  function ordenarAlunos(lista) {
    return [...lista].sort((a, b) => {
      const faixaNormA = normalizarFaixa(a.belt);
      const faixaNormB = normalizarFaixa(b.belt);

      const faixaA = ordemFaixas[faixaNormA] || 99;
      const faixaB = ordemFaixas[faixaNormB] || 99;
      if (faixaA !== faixaB) return faixaA - faixaB;

      const grauA = parseInt(a.degree, 10) || 0;
      const grauB = parseInt(b.degree, 10) || 0;
      if (grauA !== grauB) return grauB - grauA;

      const nascA = a.birth_date ? new Date(a.birth_date + 'T00:00:00').getTime() : NaN;
      const nascB = b.birth_date ? new Date(b.birth_date + 'T00:00:00').getTime() : NaN;
      const validA = !isNaN(nascA);
      const validB = !isNaN(nascB);
      if (validA && validB && nascA !== nascB) return nascA - nascB;
      if (validA && !validB) return -1;
      if (!validA && validB) return 1;

      return (a.full_name || '').localeCompare(b.full_name || '', 'pt-BR');
    });
  }

  const studentCountEl = document.getElementById('studentCount');
  let listaFiltradaAtual = ordenarAlunos(data);

  function renderTable(lista) {
    const colspanCount = 6;
    const copiaLista = ordenarAlunos(lista);
    listaFiltradaAtual = copiaLista;

    if (studentCountEl) {
      const ativosCount = copiaLista.filter(s => s.is_active !== false).length;
      const resumoAdmin = isAdmin && copiaLista.length > 0
        ? ` (${ativosCount} ativos)`
        : '';
      studentCountEl.textContent = `${copiaLista.length} ${copiaLista.length === 1 ? 'aluno' : 'alunos'}${resumoAdmin}`;
    }

    if (copiaLista.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${colspanCount}">Nenhum aluno encontrado.</td></tr>`;
      return;
    }

    tbody.innerHTML = copiaLista.map(s => {
      const faixa = normalizarFaixa(s.belt);
      const bgColor = coresFaixas[faixa] || 'transparent';
      const idadeNum = s.birth_date ? calcularIdade(s.birth_date) : null;
      const idade = idadeNum !== null && idadeNum !== '' ? idadeNum + ' anos' : '-';
      const pesoStr = s.weight ? s.weight + ' kg' : '-';
      const categoriaIdade = obterCategoriaIdade(idadeNum) || '-';
      const categoriaPeso = s.weight_category || '-';
      const isActive = s.is_active !== false;
      const ledColor = isActive ? '#2ecc71' : '#7f8c8d';
      const ledShadow = isActive ? '0 0 8px #2ecc71' : 'none';
      const ledTitle = isActive ? 'Aluno Ativo' : 'Aluno Inativo';

      const precisaTextoPreto = faixasClaras.includes(faixa);
      const estiloTexto = precisaTextoPreto ? 'color: #000000 !important;' : '';

      if (!isAdmin) {
        return `
          <tr style="cursor: default; background-color: ${bgColor}; ${estiloTexto}" title="Somente visualização">
            <td style="${estiloTexto}">
              <strong style="${estiloTexto}">${escapeHtml(s.full_name || 'Sem nome')}</strong>
            </td>
            <td style="${estiloTexto}">${escapeHtml(s.city || '-')}</td>
            <td>${renderizarFaixaComListras(faixa)}</td>
            <td style="${estiloTexto}">${escapeHtml(idade)}</td>
            <td style="${estiloTexto}">${escapeHtml(categoriaIdade)}</td>
            <td style="${estiloTexto}">${escapeHtml(categoriaPeso)}</td>
          </tr>
        `;
      }

      const ehMenor = idadeNum !== null && idadeNum !== '' && idadeNum < 18;
      const foneResp = s.guardian_phone || s.phone || '';
      const argNomeAluno = escapeHtml(JSON.stringify(s.full_name || ''));
      const argNomeResp = escapeHtml(JSON.stringify(s.guardian_name || 'Responsável'));
      const argFoneResp = escapeHtml(JSON.stringify(String(foneResp)));
      const argStudentId = escapeHtml(JSON.stringify(String(s.id || '')));

      const botaoWhatsAppMenor = ehMenor ? `
        <button type="button"
          onclick='event.stopPropagation(); window.enviarTermosWhatsApp(${argNomeAluno}, ${argNomeResp}, ${argFoneResp})'
          style="margin-top: 4px; padding: 2px 8px; font-size: 0.72rem; background: #25D366; color: #fff; border: 1px solid rgba(0,0,0,0.2); border-radius: 4px; cursor: pointer; font-weight: bold; display: inline-flex; align-items: center; gap: 4px;"
          title="Enviar Termo e Anamnese no WhatsApp do responsável">
          📲 Enviar Termos
        </button>
      ` : '';

      return `
        <tr onclick='abrirModalEdicao(${argStudentId})' style="cursor: pointer; background-color: ${bgColor}; ${estiloTexto}" title="Clique para editar dados do aluno">
          <td style="${estiloTexto}">
            <span style="display: inline-block; width: 10px; height: 10px; background-color: ${ledColor}; border-radius: 50%; box-shadow: ${ledShadow}; margin-right: 8px;" title="${ledTitle}"></span>
            <strong style="${estiloTexto}">${escapeHtml(s.full_name || 'Sem nome')}</strong>
            ${s.has_health_issue ? '<span title="Possui observação de saúde" style="margin-left:4px;">⚕️</span>' : ''}
            ${s.photo_authorization === false ? '<span title="Não autoriza fotos nas redes sociais" style="margin-left:4px;">🚫📷</span>' : ''}
            <br><small style="${precisaTextoPreto ? 'color: #333333 !important;' : ''}" class="muted">${escapeHtml(s.sex || '')} ${s.role === 'admin' ? '• 🛡️ Prof' : ''}</small>
            ${botaoWhatsAppMenor ? `<br>${botaoWhatsAppMenor}` : ''}
          </td>
          <td style="${estiloTexto}">${escapeHtml(s.city || '-')}</td>
          <td style="${estiloTexto}">Dia ${escapeHtml(s.due_day || 10)}</td>
          <td>
            ${renderizarFaixaComListras(faixa)}
            <small style="${precisaTextoPreto ? 'color: #000000 !important; font-weight: 700;' : ''}">(${escapeHtml(s.degree || 0)}º)</small>
          </td>
          <td style="${estiloTexto}">${escapeHtml(idade)}</td>
          <td style="${estiloTexto}">${escapeHtml(pesoStr)}</td>
        </tr>
      `;
    }).join('');
  }

  function aplicarFiltrosAlunos() {
    const termo = normalizarTextoBusca(searchInput?.value || '');
    const cidadeFiltro = filterCityEl?.value || '';
    const sexoFiltro = filterSexEl?.value || '';
    const pesoCatFiltro = filterWeightCatEl?.value || '';
    const idadeCatFiltro = filterAgeCatEl?.value || '';

    const filtrados = data.filter(s => {
      const alvoBusca = normalizarTextoBusca([
        s.full_name,
        s.city,
        s.weight_category
      ].filter(Boolean).join(' '));

      const nomeOk = !termo || alvoBusca.includes(termo);
      const cidadeOk = !cidadeFiltro || String(s.city || '').trim() === cidadeFiltro;
      const sexoOk = !sexoFiltro || normalizarSexoFiltro(s.sex) === sexoFiltro;
      const pesoCatOk = !pesoCatFiltro || String(s.weight_category || '').trim() === pesoCatFiltro;
      const idadeNum = s.birth_date ? calcularIdade(s.birth_date) : null;
      const idadeCatOk = !idadeCatFiltro || mapearGrupoCategoriaIdade(idadeNum) === idadeCatFiltro;

      return nomeOk && cidadeOk && sexoOk && pesoCatOk && idadeCatOk;
    });

    renderTable(filtrados);
  }

  if (searchInput) searchInput.oninput = aplicarFiltrosAlunos;
  if (filterCityEl) filterCityEl.onchange = aplicarFiltrosAlunos;
  if (filterSexEl) filterSexEl.onchange = aplicarFiltrosAlunos;
  if (filterWeightCatEl) filterWeightCatEl.onchange = aplicarFiltrosAlunos;
  if (filterAgeCatEl) filterAgeCatEl.onchange = aplicarFiltrosAlunos;

  if (clearFiltersBtn) {
    clearFiltersBtn.onclick = () => {
      if (searchInput) searchInput.value = '';
      if (filterCityEl) filterCityEl.value = '';
      if (filterSexEl) filterSexEl.value = '';
      if (filterWeightCatEl) filterWeightCatEl.value = '';
      if (filterAgeCatEl) filterAgeCatEl.value = '';
      aplicarFiltrosAlunos();
    };
  }

  if (exportCsvBtn) {
    exportCsvBtn.onclick = () => {
      if (!listaFiltradaAtual.length) return;
      const escapar = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const linhas = listaFiltradaAtual.map(s => {
        const idadeNum = s.birth_date ? calcularIdade(s.birth_date) : '';
        return [
          s.full_name || '',
          s.city || '',
          s.sex || '',
          s.belt || '',
          s.degree ?? 0,
          idadeNum,
          s.weight || '',
          s.weight_category || '',
          s.due_day || 10,
          s.is_active !== false ? 'Ativo' : 'Inativo'
        ].map(escapar).join(';');
      });
      const cabecalho = ['Nome', 'Cidade', 'Sexo', 'Faixa', 'Grau', 'Idade', 'Peso (kg)', 'Categoria Peso', 'Dia Vencimento', 'Status']
        .map(escapar).join(';');
      const blob = new Blob(['\uFEFF' + [cabecalho, ...linhas].join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alunos-team-fagner-tateisi-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };
  }

  aplicarFiltrosAlunos();
}

// ==========================================
// FINANCEIRO — MENSALIDADES, GRAUS & LOJA, DESPESAS E CAIXA
// ==========================================
let dadosFinanceiroCache = [];
let receitasExtrasCache = [];
let despesasCache = [];
let filtroFinanceiroAtual = 'all';
let subAbaFinanceiroAtual = 'monthly';
let alunoFinanceiroSelecionado = null;

const ROTULOS_CATEGORIA_EXTRA = {
  grau: 'Cobrança de Grau',
  kimono: 'Kimono',
  rashguard: 'Rashguard',
  camiseta: 'Camiseta',
  bermuda: 'Bermuda',
  exame_faixa: 'Exame de Faixa',
  matricula: 'Matrícula / Adesão',
  outros: 'Outros'
};

const ROTULOS_CATEGORIA_DESPESA = {
  aluguel: 'Aluguel / Tatame',
  agua_luz: 'Água / Luz / Limpeza',
  material_treino: 'Material de Treino',
  fornecedor_loja: 'Fornecedor (Kimono/Loja)',
  federacao: 'Federação / Eventos',
  outros: 'Outros'
};

const ROTULOS_FORMA_PGTO = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  transferencia: 'Transferência'
};

function formatarMoedaBRL(valor) {
  const num = Number(valor) || 0;
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function obterMesReferenciaPadrao() {
  const hoje = new Date();
  const ano = hoje.getFullYear();
  const mes = String(hoje.getMonth() + 1).padStart(2, '0');
  return `${ano}-${mes}`;
}

function calcularInfoFinanceiraAluno(aluno, registroMes) {
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const [anoStr, mesStr] = mesRef.split('-');
  const ano = parseInt(anoStr, 10);
  const mes = parseInt(mesStr, 10);
  const dueDay = parseInt(aluno.due_day, 10) || 10;

  const dueDateObj = new Date(ano, mes - 1, dueDay, 0, 0, 0, 0);
  const hoje = new Date();
  const hojeZero = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 0, 0, 0, 0);

  const dueDateFormatada = `${String(dueDay).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${ano}`;
  const isentoGeral = aluno.is_fee_exempt === true;
  const isentoMes = registroMes?.status === 'exempt';
  const pagoMes = registroMes?.status === 'paid';
  const alertasAtivos = aluno.late_fee_alerts_enabled !== false;

  const feePadrao = Number(aluno.monthly_fee) || 0;
  const valorPagoRegistrado = registroMes?.amount_paid !== null && registroMes?.amount_paid !== undefined && registroMes?.amount_paid !== ''
    ? Number(registroMes.amount_paid)
    : feePadrao;
  const paymentMethod = registroMes?.payment_method || null;

  if (isentoGeral || isentoMes) {
    return {
      statusKey: 'exempt',
      statusLabel: isentoGeral ? 'Isento (Geral)' : 'Isento (No mês)',
      statusColor: '#bb8fce',
      dueDay,
      dueDateFormatada,
      delayDays: 0,
      delayText: 'Sem cobrança',
      expectedAmount: 0,
      paidAmount: 0,
      paymentMethod,
      paidAt: registroMes?.paid_at || null,
      lastRemindedAt: registroMes?.last_reminded_at || null,
      isentoGeral,
      isentoMes,
      pagoMes,
      alertasAtivos
    };
  }

  if (pagoMes) {
    return {
      statusKey: 'paid',
      statusLabel: 'Pago',
      statusColor: '#2ecc71',
      dueDay,
      dueDateFormatada,
      delayDays: 0,
      delayText: paymentMethod ? `Pago (${ROTULOS_FORMA_PGTO[paymentMethod] || paymentMethod})` : 'Em dia',
      expectedAmount: feePadrao,
      paidAmount: valorPagoRegistrado,
      paymentMethod,
      paidAt: registroMes?.paid_at || null,
      lastRemindedAt: registroMes?.last_reminded_at || null,
      isentoGeral,
      isentoMes,
      pagoMes,
      alertasAtivos
    };
  }

  const diffMs = hojeZero.getTime() - dueDateObj.getTime();
  const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDias > 0) {
    return {
      statusKey: 'overdue',
      statusLabel: 'Atrasado',
      statusColor: '#ff6b6b',
      dueDay,
      dueDateFormatada,
      delayDays: diffDias,
      delayText: `${diffDias} ${diffDias === 1 ? 'dia' : 'dias'} de atraso`,
      expectedAmount: feePadrao,
      paidAmount: 0,
      paymentMethod,
      paidAt: null,
      lastRemindedAt: registroMes?.last_reminded_at || null,
      isentoGeral,
      isentoMes,
      pagoMes,
      alertasAtivos
    };
  }

  return {
    statusKey: 'pending',
    statusLabel: 'A vencer',
    statusColor: '#d4af37',
    dueDay,
    dueDateFormatada,
    delayDays: 0,
    delayText: diffDias === 0 ? 'Vence hoje' : `Vence em ${Math.abs(diffDias)} ${Math.abs(diffDias) === 1 ? 'dia' : 'dias'}`,
    expectedAmount: feePadrao,
    paidAmount: 0,
    paymentMethod,
    paidAt: null,
    lastRemindedAt: registroMes?.last_reminded_at || null,
    isentoGeral,
    isentoMes,
    pagoMes,
    alertasAtivos
  };
}

function popularFiltroCidadeFinanceiro(alunos) {
  const selectCity = document.getElementById('financeCityFilter');
  if (!selectCity) return;

  const valorAtual = selectCity.value;
  const cidades = [...new Set(
    alunos.map(a => String(a.city || '').trim()).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  selectCity.innerHTML = '<option value="">Todas as cidades</option>';
  cidades.forEach(cidade => {
    const opt = document.createElement('option');
    opt.value = cidade;
    opt.textContent = cidade;
    selectCity.appendChild(opt);
  });

  if (valorAtual && cidades.includes(valorAtual)) {
    selectCity.value = valorAtual;
  }
}

function popularSelectAlunosExtra(alunos) {
  const selectAluno = document.getElementById('extraStudentId');
  if (!selectAluno) return;

  const valorAtual = selectAluno.value;
  selectAluno.innerHTML = '<option value="">Avulso / Sem vínculo</option>';
  alunos.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = a.full_name || 'Aluno';
    selectAluno.appendChild(opt);
  });

  if (valorAtual) {
    selectAluno.value = valorAtual;
  }
}

async function carregarFinanceiro() {
  const tbody = document.getElementById('financeStudentsTable');
  const monthInput = document.getElementById('financeMonthInput');
  const expenseDateInput = document.getElementById('expenseDate');
  const exportFinanceCsvBtn = document.getElementById('exportFinanceCsvBtn');
  if (!tbody) return;

  if (monthInput && !monthInput.value) {
    monthInput.value = obterMesReferenciaPadrao();
  }
  const mesRef = monthInput?.value || obterMesReferenciaPadrao();

  if (expenseDateInput && !expenseDateInput.value) {
    expenseDateInput.value = `${mesRef}-01`;
  }

  tbody.innerHTML = '<tr><td colspan="6" class="muted small" style="padding: 12px;">Carregando financeiro...</td></tr>';

  let session = null;
  try {
    const { data: sessionData } = await client.auth.getSession();
    session = sessionData?.session || null;
  } catch (_) {
    session = null;
  }
  const userIdAtual = session?.user?.id || (typeof perfilAtualCache !== 'undefined' ? perfilAtualCache?.id : null) || null;

  let alunosAtivos = [];
  try {
    const listaAlunos = await consultarComCacheRecente({
      chave: 'ftbjj_cache_alunos_ativos_financeiro',
      userId: userIdAtual,
      fetcher: async () => {
        const { data: rows, error } = await client
          .from('profiles')
          .select('*')
          .neq('is_active', false)
          .order('full_name', { ascending: true });
        if (error) throw new Error(error.message || 'Erro ao carregar alunos ativos');
        return Array.isArray(rows) ? rows : [];
      },
      avisoOffline: 'Exibindo alunos ativos do financeiro em cache.'
    });
    alunosAtivos = Array.isArray(listaAlunos) ? listaAlunos : [];
  } catch (err) {
    console.error('Erro ao carregar alunos ativos no financeiro:', err);
    tbody.innerHTML = '<tr><td colspan="6" style="padding: 12px; color: #ff6b6b;">Erro ao carregar alunos ativos.</td></tr>';
    return;
  }

  if (typeof popularFiltroCidadeFinanceiro === 'function') {
    popularFiltroCidadeFinanceiro(alunosAtivos);
  }
  if (typeof popularSelectAlunosExtra === 'function') {
    popularSelectAlunosExtra(alunosAtivos);
  }

  let pagamentosData = [];
  let extrasData = [];
  let despesasData = [];

  try {
    const pacoteFinanceiro = await consultarComCacheRecente({
      chave: `ftbjj_cache_financeiro_${mesRef}`,
      userId: userIdAtual,
      fetcher: async () => {
        const [resPagamentos, resExtras, resDespesas] = await Promise.all([
          client.from('monthly_payments').select('*').eq('reference_month', mesRef),
          client.from('extra_revenues').select('*').eq('reference_month', mesRef).order('created_at', { ascending: false }),
          client.from('expenses').select('*').eq('reference_month', mesRef).order('expense_date', { ascending: false })
        ]);

        if (resPagamentos.error) console.warn('Aviso ao carregar monthly_payments:', resPagamentos.error.message);
        if (resExtras.error) console.warn('Aviso ao carregar extra_revenues:', resExtras.error.message);
        if (resDespesas.error) console.warn('Aviso ao carregar expenses:', resDespesas.error.message);

        return {
          pagamentos: Array.isArray(resPagamentos.data) ? resPagamentos.data : [],
          extras: Array.isArray(resExtras.data) ? resExtras.data : [],
          despesas: Array.isArray(resDespesas.data) ? resDespesas.data : []
        };
      },
      avisoOffline: `Exibindo dados financeiros de ${mesRef} salvos recentemente.`
    });

    pagamentosData = Array.isArray(pacoteFinanceiro?.pagamentos) ? pacoteFinanceiro.pagamentos : [];
    extrasData = Array.isArray(pacoteFinanceiro?.extras) ? pacoteFinanceiro.extras : [];
    despesasData = Array.isArray(pacoteFinanceiro?.despesas) ? pacoteFinanceiro.despesas : [];
  } catch (err) {
    console.warn('Falha ao consultar dados financeiros do mês:', err?.message || err);
  }

  const mapaPagamentos = new Map();
  pagamentosData.forEach(p => {
    mapaPagamentos.set(String(p.student_id), p);
  });

  const mapaAlunos = new Map();
  alunosAtivos.forEach(a => mapaAlunos.set(String(a.id), a));

  dadosFinanceiroCache = alunosAtivos.map(aluno => {
    const registro = mapaPagamentos.get(String(aluno.id)) || null;
    const info = typeof calcularInfoFinanceiraAluno === 'function'
      ? calcularInfoFinanceiraAluno(aluno, registro)
      : {};
    return { aluno, registro, info };
  });

  receitasExtrasCache = extrasData.map(item => ({
    ...item,
    studentName: item.student_id ? (mapaAlunos.get(String(item.student_id))?.full_name || 'Aluno') : 'Avulso',
    studentCity: item.student_id ? (mapaAlunos.get(String(item.student_id))?.city || '') : ''
  }));

  despesasCache = despesasData;

  if (typeof atualizarResumoFinanceiro === 'function') atualizarResumoFinanceiro();
  if (typeof renderizarTabelaFinanceiro === 'function') renderizarTabelaFinanceiro();
  if (typeof renderizarTabelaReceitasExtras === 'function') renderizarTabelaReceitasExtras();
  if (typeof renderizarTabelaDespesas === 'function') renderizarTabelaDespesas();

  if (exportFinanceCsvBtn) {
    exportFinanceCsvBtn.onclick = () => {
      const escapar = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const linhas = [];

      linhas.push(['Tipo', 'Referencia/Data', 'Descricao/Aluno', 'Cidade', 'Status/Categoria', 'Valor'].map(escapar).join(';'));

      (Array.isArray(dadosFinanceiroCache) ? dadosFinanceiroCache : []).forEach(({ aluno, info }) => {
        linhas.push([
          'Mensalidade',
          mesRef,
          aluno?.full_name || '',
          aluno?.city || '',
          info?.statusLabel || info?.status || '',
          info?.valor ?? ''
        ].map(escapar).join(';'));
      });

      (Array.isArray(receitasExtrasCache) ? receitasExtrasCache : []).forEach(item => {
        linhas.push([
          'Receita Extra',
          item?.reference_month || mesRef,
          `${item?.description || ''} (${item?.studentName || 'Avulso'})`.trim(),
          item?.studentCity || '',
          item?.payment_method || '',
          item?.amount ?? ''
        ].map(escapar).join(';'));
      });

      (Array.isArray(despesasCache) ? despesasCache : []).forEach(item => {
        linhas.push([
          'Despesa',
          item?.expense_date || mesRef,
          item?.description || '',
          '',
          item?.category || '',
          item?.amount ?? ''
        ].map(escapar).join(';'));
      });

      const blob = new Blob(['\uFEFF' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `financeiro-team-fagner-tateisi-${mesRef}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };
  }
}

function atualizarResumoFinanceiro() {
  const cidadeFiltro = String(document.getElementById('financeCityFilter')?.value || '').trim();

  const alunosBase = Array.isArray(dadosFinanceiroCache) ? dadosFinanceiroCache : [];
  const extrasBase = Array.isArray(receitasExtrasCache) ? receitasExtrasCache : [];
  const despesasBase = Array.isArray(despesasCache) ? despesasCache : [];

  const normalizarCidade = (v) => String(v || '').trim().toLowerCase();

  const listaAlunos = cidadeFiltro
    ? alunosBase.filter(i => normalizarCidade(i?.aluno?.city) === normalizarCidade(cidadeFiltro))
    : alunosBase;

  const listaExtras = cidadeFiltro
    ? extrasBase.filter(r => !r?.student_id || normalizarCidade(r?.studentCity) === normalizarCidade(cidadeFiltro))
    : extrasBase;

  const total = listaAlunos.length;
  const pagos = listaAlunos.filter(i => i?.info?.statusKey === 'paid').length;
  const atrasados = listaAlunos.filter(i => i?.info?.statusKey === 'overdue').length;
  const aVencer = listaAlunos.filter(i => i?.info?.statusKey === 'pending').length;
  const isentos = listaAlunos.filter(i => i?.info?.statusKey === 'exempt').length;

  const somarNumero = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const formatarValor = typeof formatarMoedaBRL === 'function'
    ? formatarMoedaBRL
    : (v) => somarNumero(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const previstoMensalidades = listaAlunos.reduce((acc, i) => acc + somarNumero(i?.info?.expectedAmount), 0);
  const recebidoMensalidades = listaAlunos
    .filter(i => i?.info?.statusKey === 'paid')
    .reduce((acc, i) => acc + somarNumero(i?.info?.paidAmount), 0);
  const abertoMensalidades = listaAlunos
    .filter(i => i?.info?.statusKey === 'overdue' || i?.info?.statusKey === 'pending')
    .reduce((acc, i) => acc + somarNumero(i?.info?.expectedAmount), 0);

  const recebidoExtras = listaExtras
    .filter(r => r?.payment_status === 'paid')
    .reduce((acc, r) => acc + somarNumero(r?.amount), 0);

  const totalDespesas = despesasBase
    .reduce((acc, d) => acc + somarNumero(d?.amount), 0);

  const totalEntradas = recebidoMensalidades + recebidoExtras;
  const saldoLiquido = totalEntradas - totalDespesas;
  const taxaRecebimento = previstoMensalidades > 0
    ? Math.min(100, Math.round((recebidoMensalidades / previstoMensalidades) * 100))
    : 0;

  const setText = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  setText('financeActiveCount', `${total} ativos`);
  setText('financeSummaryExpected', formatarValor(previstoMensalidades));
  setText('financeSummaryTotal', `${total} ativos`);
  setText('financeSummaryPaidAmount', formatarValor(recebidoMensalidades));
  setText('financeSummaryPaid', `${pagos} pagos`);
  setText('financeSummaryOpenAmount', formatarValor(abertoMensalidades));
  setText('financeSummaryOverdue', `${atrasados} atrasados`);
  setText('financeSummaryPending', String(aVencer));
  setText('financeSummaryExtraAmount', formatarValor(recebidoExtras));
  setText('financeSummaryExemptCount', String(isentos));
  setText('financeSummaryExpensesAmount', formatarValor(totalDespesas));
  setText('financeSummaryIncomeTotal', formatarValor(totalEntradas));
  setText('financeSummaryCollectionRate', `${taxaRecebimento}% recebido`);

  const netEl = document.getElementById('financeSummaryNetBalance');
  if (netEl) {
    netEl.textContent = `Saldo: ${formatarValor(saldoLiquido)}`;
    netEl.style.color = saldoLiquido >= 0 ? '#2ecc71' : '#ff6b6b';
  }
}

function renderizarTabelaFinanceiro() {
  const tbody = document.getElementById('financeStudentsTable');
  if (!tbody) return;

  const normalizarTexto = (valor) =>
    String(valor || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const termo = normalizarTexto(document.getElementById('financeSearchInput')?.value || '');
  const cidadeFiltro = document.getElementById('financeCityFilter')?.value || '';
  const statusAtual = typeof filtroFinanceiroAtual !== 'undefined' ? filtroFinanceiroAtual : 'all';
  const listaBase = Array.isArray(dadosFinanceiroCache) ? dadosFinanceiroCache : [];

  const filtrados = listaBase.filter(item => {
    const aluno = item?.aluno || {};
    const info = item?.info || {};

    const bateCidade = !cidadeFiltro || String(aluno.city || '').trim() === cidadeFiltro;
    const bateStatus = statusAtual === 'all' || info.statusKey === statusAtual;
    const alvoBusca = normalizarTexto([
      aluno.full_name,
      aluno.city,
      aluno.guardian_name
    ].filter(Boolean).join(' '));
    const bateNome = !termo || alvoBusca.includes(termo);

    return bateCidade && bateStatus && bateNome;
  });

  const filteredCountEl = document.getElementById('financeFilteredCount');
  if (filteredCountEl) {
    const somaFiltrada = filtrados.reduce((acc, { info }) => {
      if (info?.statusKey === 'exempt') return acc;
      const val = info?.statusKey === 'paid' ? Number(info?.paidAmount || 0) : Number(info?.expectedAmount || 0);
      return acc + (Number.isFinite(val) ? val : 0);
    }, 0);
    const totalFmt = typeof formatarMoedaBRL === 'function' ? formatarMoedaBRL(somaFiltrada) : somaFiltrada.toFixed(2);
    filteredCountEl.textContent = `${filtrados.length} ${filtrados.length === 1 ? 'registro' : 'registros'} • ${totalFmt}`;
  }

  if (filtrados.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted small" style="padding: 12px;">Nenhum aluno ativo encontrado para este filtro.</td></tr>';
    return;
  }

  tbody.innerHTML = filtrados.map(({ aluno = {}, info = {} }) => {
    const idade = aluno.birth_date && typeof calcularIdade === 'function' ? calcularIdade(aluno.birth_date) : null;
    const ehMenor = idade !== '' && idade !== null && idade < 18;
    const alertaTag = info.alertasAtivos === false
      ? '<span class="muted small" style="margin-left: 6px;" title="Alertas de atraso desativados">🔕</span>'
      : '';
    const menorTag = ehMenor && aluno.guardian_name
      ? `<br><small class="muted">Resp.: ${escapeHtml(aluno.guardian_name)}</small>`
      : '';

    const formatarValor = typeof formatarMoedaBRL === 'function'
      ? formatarMoedaBRL
      : (v) => `R$ ${Number(v || 0).toFixed(2)}`;

    const valorExibido = info.statusKey === 'exempt'
      ? 'Isento'
      : info.statusKey === 'paid'
        ? formatarValor(info.paidAmount)
        : formatarValor(info.expectedAmount);

    const alunoIdSeguro = escapeHtml(JSON.stringify(String(aluno.id || '')));

    const botaoBaixaRapida = (info.statusKey === 'pending' || info.statusKey === 'overdue')
      ? `<button type="button" class="primary" onclick='event.stopPropagation(); darBaixaRapidaMensalidade(${alunoIdSeguro})' style="padding: 4px 10px; font-size: 0.78rem;">✓ Baixar</button>`
      : `<button type="button" class="ghost" onclick='event.stopPropagation(); abrirModalFinanceiro(${alunoIdSeguro})' style="padding: 4px 10px; font-size: 0.78rem;">Detalhes</button>`;

    return `
      <tr onclick='abrirModalFinanceiro(${alunoIdSeguro})' style="cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.06);" title="Clique para gerenciar mensalidade, valor, isenção ou avisos">
        <td style="padding: 10px 8px;">
          <strong>${escapeHtml(aluno.full_name || 'Sem nome')}</strong>${alertaTag}
          ${menorTag}
        </td>
        <td style="padding: 10px 8px;">${escapeHtml(valorExibido)}</td>
        <td style="padding: 10px 8px;">Dia ${escapeHtml(info.dueDay ?? 10)}</td>
        <td style="padding: 10px 8px;">
          <span style="color: ${escapeHtml(info.statusColor || 'inherit')}; font-weight: 700;">${escapeHtml(info.statusLabel || '')}</span>
        </td>
        <td style="padding: 10px 8px; color: ${(Number(info.delayDays) || 0) > 0 ? '#ff6b6b' : 'inherit'};">
          ${escapeHtml(info.delayText || '-')}
        </td>
        <td style="padding: 10px 8px;">${botaoBaixaRapida}</td>
      </tr>
    `;
  }).join('');
}

window.darBaixaRapidaMensalidade = async function(studentId) {
  const item = dadosFinanceiroCache.find(d => String(d.aluno.id) === String(studentId));
  if (!item) return;

  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const dueDay = parseInt(item.aluno.due_day, 10) || 10;
  const [anoStr, mesStr] = mesRef.split('-');
  const dueDateIso = `${anoStr}-${mesStr}-${String(dueDay).padStart(2, '0')}`;
  const valorPadrao = Number(item.aluno.monthly_fee) || 0;

  const { error } = await client
    .from('monthly_payments')
    .upsert({
      student_id: studentId,
      reference_month: mesRef,
      due_date: dueDateIso,
      status: 'paid',
      amount_paid: valorPadrao,
      payment_method: item.registro?.payment_method || 'pix',
      paid_at: new Date().toISOString()
    }, { onConflict: 'student_id,reference_month' });

  if (error) {
    mostrarMensagem('financeMessage', 'Erro ao dar baixa: ' + error.message, 'error');
    return;
  }

  mostrarMensagem('financeMessage', `Mensalidade de ${item.aluno.full_name || 'aluno'} marcada como paga!`, 'success');
  await carregarFinanceiro();
};

function renderizarTabelaReceitasExtras() {
  const tbody = document.getElementById('financeExtraRevenuesTable');
  if (!tbody) return;

  const cidadeFiltro = document.getElementById('financeCityFilter')?.value || '';
  const lista = cidadeFiltro
    ? receitasExtrasCache.filter(r => !r.student_id || String(r.studentCity || '').trim() === cidadeFiltro)
    : receitasExtrasCache;

  if (lista.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted small" style="padding: 12px;">Nenhum lançamento de grau ou loja no mês.</td></tr>';
    return;
  }

  tbody.innerHTML = lista.map(r => {
    const catLabel = ROTULOS_CATEGORIA_EXTRA[r.category] || r.category;
    const pgtoLabel = r.payment_method ? (ROTULOS_FORMA_PGTO[r.payment_method] || r.payment_method) : '-';
    const statusBadge = r.payment_status === 'paid'
      ? '<span style="color: #2ecc71; font-weight: 700;">Pago</span>'
      : '<span style="color: #d4af37; font-weight: 700;">Pendente</span>';

    const btnPagar = r.payment_status !== 'paid'
      ? `<button type="button" class="primary" onclick="marcarReceitaExtraPaga('${r.id}')" style="padding: 3px 8px; font-size: 0.75rem;">✓ Pagar</button>`
      : '';

    return `
      <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
        <td style="padding: 9px 8px;">
          <span class="badge" style="margin-right: 6px;">${escapeHtml(catLabel)}</span>
          <strong>${escapeHtml(r.description)}</strong>
        </td>
        <td style="padding: 9px 8px;">${escapeHtml(r.studentName)}</td>
        <td style="padding: 9px 8px;">${escapeHtml(r.quantity || 1)}</td>
        <td style="padding: 9px 8px;">
          <strong>${formatarMoedaBRL(r.amount)}</strong><br>
          <small>${statusBadge}</small>
        </td>
        <td style="padding: 9px 8px;">${escapeHtml(pgtoLabel)}</td>
        <td style="padding: 9px 8px; display: flex; gap: 6px; flex-wrap: wrap;">
          ${btnPagar}
          <button type="button" class="ghost" onclick="excluirReceitaExtra('${r.id}')" style="padding: 3px 8px; font-size: 0.75rem; color: #ff6b6b;">Excluir</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.marcarReceitaExtraPaga = async function(id) {
  const { error } = await client
    .from('extra_revenues')
    .update({ payment_status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', id);

  if (error) {
    mostrarMensagem('extraRevenueMessage', 'Erro ao atualizar: ' + error.message, 'error');
    return;
  }
  await carregarFinanceiro();
};

window.excluirReceitaExtra = async function(id) {
  if (!confirm('Deseja excluir este lançamento de grau/loja?')) return;
  const { error } = await client.from('extra_revenues').delete().eq('id', id);
  if (error) {
    mostrarMensagem('extraRevenueMessage', 'Erro ao excluir: ' + error.message, 'error');
    return;
  }
  await carregarFinanceiro();
};

function calcularTotalExtraForm() {
  const qtd = Math.max(1, parseInt(document.getElementById('extraQuantity')?.value, 10) || 1);
  const unit = Math.max(0, parseFloat(document.getElementById('extraUnitPrice')?.value) || 0);
  const totalInput = document.getElementById('extraTotalAmount');
  if (totalInput) {
    totalInput.value = (qtd * unit).toFixed(2);
  }
}

document.getElementById('extraQuantity')?.addEventListener('input', calcularTotalExtraForm);
document.getElementById('extraUnitPrice')?.addEventListener('input', calcularTotalExtraForm);

document.getElementById('extraRevenueForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { data: { session } } = await client.auth.getSession();
  if (!session) return;

  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const category = document.getElementById('extraCategory')?.value || 'outros';
  const student_id = document.getElementById('extraStudentId')?.value || null;
  const description = (document.getElementById('extraDescription')?.value || '').trim();
  const quantity = Math.max(1, parseInt(document.getElementById('extraQuantity')?.value, 10) || 1);
  const unit_price = Math.max(0, parseFloat(document.getElementById('extraUnitPrice')?.value) || 0);
  const amount = Number((quantity * unit_price).toFixed(2));
  const payment_method = document.getElementById('extraPaymentMethod')?.value || 'pix';
  const payment_status = document.getElementById('extraPaymentStatus')?.value || 'paid';

  if (!description) {
    mostrarMensagem('extraRevenueMessage', 'Informe a descrição do item ou cobrança.', 'error');
    return;
  }

  const { error } = await client.from('extra_revenues').insert([{
    student_id,
    category,
    description,
    quantity,
    unit_price,
    amount,
    payment_method,
    payment_status,
    paid_at: payment_status === 'paid' ? new Date().toISOString() : null,
    reference_month: mesRef,
    created_by: session.user.id
  }]);

  if (error) {
    mostrarMensagem('extraRevenueMessage', 'Erro ao salvar lançamento: ' + error.message, 'error');
    return;
  }

  e.target.reset();
  if (document.getElementById('extraQuantity')) document.getElementById('extraQuantity').value = '1';
  if (document.getElementById('extraTotalAmount')) document.getElementById('extraTotalAmount').value = '';
  mostrarMensagem('extraRevenueMessage', 'Lançamento salvo com sucesso!', 'success');
  await carregarFinanceiro();
});

function renderizarTabelaDespesas() {
  const tbody = document.getElementById('financeExpensesTable');
  if (!tbody) return;

  if (despesasCache.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted small" style="padding: 12px;">Nenhuma despesa registrada no mês.</td></tr>';
    return;
  }

  tbody.innerHTML = despesasCache.map(d => {
    const catLabel = ROTULOS_CATEGORIA_DESPESA[d.category] || d.category;
    const dataFmt = d.expense_date ? new Date(d.expense_date + 'T00:00:00').toLocaleDateString('pt-BR') : '-';
    return `
      <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
        <td style="padding: 9px 8px;">${escapeHtml(dataFmt)}</td>
        <td style="padding: 9px 8px;"><span class="badge">${escapeHtml(catLabel)}</span></td>
        <td style="padding: 9px 8px;"><strong>${escapeHtml(d.description)}</strong></td>
        <td style="padding: 9px 8px; color: #ff6b6b; font-weight: 700;">${formatarMoedaBRL(d.amount)}</td>
        <td style="padding: 9px 8px;">
          <button type="button" class="ghost" onclick="excluirDespesa('${d.id}')" style="padding: 3px 8px; font-size: 0.75rem; color: #ff6b6b;">Excluir</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.excluirDespesa = async function(id) {
  if (!confirm('Deseja excluir esta despesa?')) return;
  const { error } = await client.from('expenses').delete().eq('id', id);
  if (error) {
    mostrarMensagem('expenseMessage', 'Erro ao excluir despesa: ' + error.message, 'error');
    return;
  }
  await carregarFinanceiro();
};

document.getElementById('expenseForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { data: { session } } = await client.auth.getSession();
  if (!session) return;

  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const category = document.getElementById('expenseCategory')?.value || 'outros';
  const description = (document.getElementById('expenseDescription')?.value || '').trim();
  const amount = Math.max(0, parseFloat(document.getElementById('expenseAmount')?.value) || 0);
  const expense_date = document.getElementById('expenseDate')?.value || `${mesRef}-01`;
  const payment_method = document.getElementById('expensePaymentMethod')?.value || 'pix';

  if (!description) {
    mostrarMensagem('expenseMessage', 'Informe a descrição da despesa.', 'error');
    return;
  }

  const { error } = await client.from('expenses').insert([{
    category,
    description,
    amount,
    expense_date,
    payment_method,
    reference_month: expense_date.slice(0, 7) || mesRef,
    created_by: session.user.id
  }]);

  if (error) {
    mostrarMensagem('expenseMessage', 'Erro ao salvar despesa: ' + error.message, 'error');
    return;
  }

  e.target.reset();
  if (document.getElementById('expenseDate')) document.getElementById('expenseDate').value = `${mesRef}-01`;
  mostrarMensagem('expenseMessage', 'Despesa registrada com sucesso!', 'success');
  await carregarFinanceiro();
});

document.querySelectorAll('.finance-subtab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.finance-subtab-btn').forEach(b => {
      b.classList.remove('primary');
      b.classList.add('ghost');
    });
    btn.classList.remove('ghost');
    btn.classList.add('primary');

    subAbaFinanceiroAtual = btn.dataset.subtab || 'monthly';
    document.getElementById('financeSubTabPanelMonthly')?.classList.toggle('hidden', subAbaFinanceiroAtual !== 'monthly');
    document.getElementById('financeSubTabPanelExtra')?.classList.toggle('hidden', subAbaFinanceiroAtual !== 'extra');
    document.getElementById('financeSubTabPanelExpenses')?.classList.toggle('hidden', subAbaFinanceiroAtual !== 'expenses');
  });
});

document.getElementById('financeCityFilter')?.addEventListener('change', () => {
  atualizarResumoFinanceiro();
  renderizarTabelaFinanceiro();
  renderizarTabelaReceitasExtras();
});

document.getElementById('financeExportCsvBtn')?.addEventListener('click', () => {
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const linhas = [];

  linhas.push(['Tipo', 'Referencia', 'Nome/Descricao', 'Cidade', 'Vencimento/Data', 'Situacao', 'Valor_BRL', 'Atraso_Ou_Pgto'].join(';'));

  dadosFinanceiroCache.forEach(({ aluno, info }) => {
    const valor = info.statusKey === 'exempt' ? 0 : (info.statusKey === 'paid' ? info.paidAmount : info.expectedAmount);
    linhas.push([
      'Mensalidade',
      mesRef,
      aluno.full_name || '',
      aluno.city || '',
      info.dueDateFormatada,
      info.statusLabel,
      String(Number(valor || 0).toFixed(2)).replace('.', ','),
      info.delayText
    ].map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(';'));
  });

  receitasExtrasCache.forEach(r => {
    const catLabel = ROTULOS_CATEGORIA_EXTRA[r.category] || r.category;
    linhas.push([
      `Extra (${catLabel})`,
      mesRef,
      r.description || '',
      r.studentName || 'Avulso',
      mesRef,
      r.payment_status === 'paid' ? 'Pago' : 'Pendente',
      String(Number(r.amount || 0).toFixed(2)).replace('.', ','),
      r.payment_method || ''
    ].map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(';'));
  });

  despesasCache.forEach(d => {
    const catLabel = ROTULOS_CATEGORIA_DESPESA[d.category] || d.category;
    linhas.push([
      `Despesa (${catLabel})`,
      mesRef,
      d.description || '',
      '',
      d.expense_date || '',
      'Registrada',
      `-${String(Number(d.amount || 0).toFixed(2)).replace('.', ',')}`,
      d.payment_method || ''
    ].map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(';'));
  });

  const blob = new Blob(['\uFEFF' + linhas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `financeiro_${mesRef}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

window.abrirModalFinanceiro = async function(studentId) {
  const item = dadosFinanceiroCache.find(d => String(d.aluno.id) === String(studentId));
  if (!item) return;

  alunoFinanceiroSelecionado = item;
  const { aluno, registro, info } = item;
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();

  const idade = aluno.birth_date ? calcularIdade(aluno.birth_date) : null;
  const ehMenor = idade !== '' && idade !== null && idade < 18;
  const telefoneCobranca = ehMenor ? (aluno.guardian_phone || aluno.phone || '') : (aluno.phone || '');
  const nomeContato = ehMenor ? (aluno.guardian_name || 'Responsável') : (aluno.full_name || 'Aluno');

  const setText = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  const finMsgEl = document.getElementById('finModalMessage');
  if (finMsgEl) { finMsgEl.textContent = ''; finMsgEl.className = 'message'; }

  document.getElementById('finModalStudentId').value = aluno.id;
  setText('finModalStudentName', aluno.full_name || 'Aluno');
  setText('finModalSubInfo', `${normalizarFaixa(aluno.belt)} • ${ehMenor ? 'Menor de idade' : 'Maior de idade'}`);
  setText('finModalRefMonth', mesRef);
  setText('finModalDueDate', `Dia ${info.dueDay} (${info.dueDateFormatada})`);
  setText('finModalStatus', info.statusLabel);
  setText('finModalDelayInfo', info.delayText);
  setText('finModalPaidAt', info.paidAt ? new Date(info.paidAt).toLocaleString('pt-BR') : '-');
  setText('finModalLastReminded', info.lastRemindedAt ? new Date(info.lastRemindedAt).toLocaleString('pt-BR') : 'Nenhum aviso registrado');
  setText('finModalContactInfo', telefoneCobranca ? `${nomeContato} (${telefoneCobranca})` : `${nomeContato} (Sem telefone cadastrado)`);

  const amountInput = document.getElementById('finModalAmountPaid');
  if (amountInput) {
    const valorSugerido = registro?.amount_paid !== null && registro?.amount_paid !== undefined
      ? Number(registro.amount_paid)
      : (Number(aluno.monthly_fee) || 0);
    amountInput.value = valorSugerido.toFixed(2);
  }

  const methodSelect = document.getElementById('finModalPaymentMethod');
  if (methodSelect) {
    methodSelect.value = registro?.payment_method || 'pix';
  }

  const exemptGenEl = document.getElementById('finExemptGeneralCheckbox');
  const alertsEl = document.getElementById('finAlertsEnabledCheckbox');
  if (exemptGenEl) exemptGenEl.checked = aluno.is_fee_exempt === true;
  if (alertsEl) alertsEl.checked = aluno.late_fee_alerts_enabled !== false;

  const unmarkBtn = document.getElementById('finUnmarkPaidBtn');
  if (unmarkBtn) {
    if (registro) unmarkBtn.classList.remove('hidden');
    else unmarkBtn.classList.add('hidden');
  }

  const noticeWrap = document.getElementById('finNoticeActionsWrap');
  if (noticeWrap) {
    if (!info.alertasAtivos || info.isentoGeral || info.isentoMes) {
      noticeWrap.classList.add('hidden');
    } else {
      noticeWrap.classList.remove('hidden');
    }
  }

  const historyEl = document.getElementById('finModalHistory');
  if (historyEl) {
    historyEl.textContent = 'Carregando histórico...';
    const { data: hist } = await client
      .from('monthly_payments')
      .select('*')
      .eq('student_id', aluno.id)
      .order('reference_month', { ascending: false })
      .limit(6);

    if (!hist || hist.length === 0) {
      historyEl.innerHTML = '<span class="muted small">Nenhum registro financeiro anterior neste mês/histórico.</span>';
    } else {
      historyEl.innerHTML = hist.map(h => {
        const valorFmt = h.amount_paid !== null && h.amount_paid !== undefined ? ` — ${formatarMoedaBRL(h.amount_paid)}` : '';
        const pgtoFmt = h.payment_method ? ` (${ROTULOS_FORMA_PGTO[h.payment_method] || h.payment_method})` : '';
        const rotulo = h.status === 'paid'
          ? `Pago${valorFmt}${pgtoFmt} (${h.paid_at ? new Date(h.paid_at).toLocaleDateString('pt-BR') : 'confirmado'})`
          : h.status === 'exempt'
            ? 'Isento no mês'
            : h.status;
        return `<div style="padding: 4px 0; border-bottom: 1px solid rgba(255,255,255,0.06);"><strong>${escapeHtml(h.reference_month)}</strong>: ${escapeHtml(rotulo)}</div>`;
      }).join('');
    }
  }

  const modal = document.getElementById('financeDetailModal');
  if (modal) {
    exibirModal(modal);
  }
};

function fecharModalFinanceiro() {
  const modal = document.getElementById('financeDetailModal');
  if (!modal) return;
  ocultarModal(modal);
  alunoFinanceiroSelecionado = null;
}

async function salvarStatusMesFinanceiro(novoStatus) {
  if (!alunoFinanceiroSelecionado) return;
  const studentId = alunoFinanceiroSelecionado.aluno.id;
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const dueDay = parseInt(alunoFinanceiroSelecionado.aluno.due_day, 10) || 10;
  const [anoStr, mesStr] = mesRef.split('-');
  const dueDateIso = `${anoStr}-${mesStr}-${String(dueDay).padStart(2, '0')}`;

  const amountInputVal = parseFloat(document.getElementById('finModalAmountPaid')?.value);
  const amountPaid = !isNaN(amountInputVal) && amountInputVal >= 0
    ? amountInputVal
    : (Number(alunoFinanceiroSelecionado.aluno.monthly_fee) || 0);
  const paymentMethod = document.getElementById('finModalPaymentMethod')?.value || 'pix';

  const payload = {
    student_id: studentId,
    reference_month: mesRef,
    due_date: dueDateIso,
    status: novoStatus,
    amount_paid: novoStatus === 'paid' ? amountPaid : null,
    payment_method: novoStatus === 'paid' ? paymentMethod : null,
    paid_at: novoStatus === 'paid' ? new Date().toISOString() : null
  };

  const { error } = await client
    .from('monthly_payments')
    .upsert(payload, { onConflict: 'student_id,reference_month' });

  if (error) {
    mostrarMensagem('finModalMessage', 'Erro ao atualizar mês: ' + error.message, 'error');
    return;
  }

  mostrarMensagem('finModalMessage', 'Situação do mês atualizada!', 'success');
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(studentId);
}

document.getElementById('closeFinanceModalBtn')?.addEventListener('click', fecharModalFinanceiro);
document.getElementById('financeDetailModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'financeDetailModal') fecharModalFinanceiro();
});

document.getElementById('finMarkPaidBtn')?.addEventListener('click', () => salvarStatusMesFinanceiro('paid'));
document.getElementById('finToggleExemptMonthBtn')?.addEventListener('click', () => salvarStatusMesFinanceiro('exempt'));

document.getElementById('finUnmarkPaidBtn')?.addEventListener('click', async () => {
  if (!alunoFinanceiroSelecionado) return;
  const studentId = alunoFinanceiroSelecionado.aluno.id;
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();

  const { error } = await client
    .from('monthly_payments')
    .delete()
    .eq('student_id', studentId)
    .eq('reference_month', mesRef);

  if (error) {
    mostrarMensagem('finModalMessage', 'Erro ao desfazer: ' + error.message, 'error');
    return;
  }

  mostrarMensagem('finModalMessage', 'Status do mês redefinido.', 'success');
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(studentId);
});

document.getElementById('finExemptGeneralCheckbox')?.addEventListener('change', async (e) => {
  if (!alunoFinanceiroSelecionado) return;
  const studentId = alunoFinanceiroSelecionado.aluno.id;
  const isExempt = e.target.checked;

  const { error } = await client
    .from('profiles')
    .update({ is_fee_exempt: isExempt, updated_at: new Date() })
    .eq('id', studentId);

  if (error) {
    mostrarMensagem('finModalMessage', 'Erro ao salvar isenção geral: ' + error.message, 'error');
    return;
  }

  mostrarMensagem('finModalMessage', isExempt ? 'Aluno marcado como isento geral.' : 'Isenção geral removida.', 'success');
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(studentId);
});

document.getElementById('finAlertsEnabledCheckbox')?.addEventListener('change', async (e) => {
  if (!alunoFinanceiroSelecionado) return;
  const studentId = alunoFinanceiroSelecionado.aluno.id;
  const alertsEnabled = e.target.checked;

  const { error } = await client
    .from('profiles')
    .update({ late_fee_alerts_enabled: alertsEnabled, updated_at: new Date() })
    .eq('id', studentId);

  if (error) {
    mostrarMensagem('finModalMessage', 'Erro ao atualizar alertas: ' + error.message, 'error');
    return;
  }

  mostrarMensagem('finModalMessage', alertsEnabled ? 'Alertas de atraso ativados.' : 'Alertas de atraso desativados para este aluno.', 'success');
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(studentId);
});

document.getElementById('finSendWhatsappBtn')?.addEventListener('click', async () => {
  if (!alunoFinanceiroSelecionado) return;
  const { aluno, info } = alunoFinanceiroSelecionado;

  if (!info.alertasAtivos) {
    mostrarMensagem('finModalMessage', 'Os alertas de mensalidade atrasada estão desativados para este aluno.', 'error');
    return;
  }

  const idade = aluno.birth_date ? calcularIdade(aluno.birth_date) : null;
  const ehMenor = idade !== '' && idade !== null && idade < 18;
  const telefoneRaw = ehMenor ? (aluno.guardian_phone || aluno.phone || '') : (aluno.phone || '');
  const foneLimpo = telefoneRaw.replace(/\D/g, '');

  if (!foneLimpo) {
    mostrarMensagem('finModalMessage', 'Nenhum telefone válido encontrado para envio no WhatsApp.', 'error');
    return;
  }

  const numeroFinal = foneLimpo.startsWith('55') ? foneLimpo : '55' + foneLimpo;
  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const nomeDestinatario = ehMenor ? (aluno.guardian_name || 'Responsável') : (aluno.full_name || 'Aluno');
  const trechoAtraso = info.delayDays > 0 ? ` (${info.delayText})` : '';
  const valorTexto = info.expectedAmount > 0 ? ` no valor de *${formatarMoedaBRL(info.expectedAmount)}*` : '';

  const mensagem = `Olá ${nomeDestinatario}, tudo bem? Aqui é da equipe *Fagner Tateisi Jiu-Jitsu*. ` +
    `Passando para lembrar sobre a mensalidade referente a *${mesRef}* do(a) atleta *${aluno.full_name}*${valorTexto}, ` +
    `com vencimento em *${info.dueDateFormatada}*${trechoAtraso}. ` +
    `Em caso de dúvidas ou já tendo efetuado o pagamento, nos avise por aqui. Oss! 🥋`;

  const studentId = aluno.id;
  const dueDay = parseInt(aluno.due_day, 10) || 10;
  const [anoStr, mesStr] = mesRef.split('-');
  const dueDateIso = `${anoStr}-${mesStr}-${String(dueDay).padStart(2, '0')}`;
  const agoraIso = new Date().toISOString();

  await client
    .from('monthly_payments')
    .upsert({
      student_id: studentId,
      reference_month: mesRef,
      due_date: dueDateIso,
      status: alunoFinanceiroSelecionado.registro?.status || 'pending',
      amount_paid: alunoFinanceiroSelecionado.registro?.amount_paid ?? null,
      payment_method: alunoFinanceiroSelecionado.registro?.payment_method ?? null,
      paid_at: alunoFinanceiroSelecionado.registro?.paid_at || null,
      last_reminded_at: agoraIso
    }, { onConflict: 'student_id,reference_month' });

  window.open(`https://wa.me/${numeroFinal}?text=${encodeURIComponent(mensagem)}`, '_blank');
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(studentId);
});

document.getElementById('finSendAppNoticeBtn')?.addEventListener('click', async () => {
  if (!alunoFinanceiroSelecionado) return;
  const { data: { session } } = await client.auth.getSession();
  if (!session) return;

  const { aluno, info } = alunoFinanceiroSelecionado;
  if (!info.alertasAtivos) {
    mostrarMensagem('finModalMessage', 'Os alertas de mensalidade atrasada estão desativados para este aluno.', 'error');
    return;
  }

  const mesRef = document.getElementById('financeMonthInput')?.value || obterMesReferenciaPadrao();
  const titulo = `Aviso de Mensalidade — ${mesRef}`;
  const valorTexto = info.expectedAmount > 0 ? ` (${formatarMoedaBRL(info.expectedAmount)})` : '';
  const corpo = `Olá ${aluno.full_name || 'Atleta'}, consta pendência referente ao mês ${mesRef}${valorTexto}, com vencimento em ${info.dueDateFormatada} (${info.delayText}). Em caso de dúvida ou pagamento já realizado, fale com a equipe.`;

  const { error } = await client
    .from('payment_notices')
    .insert([{
      student_id: aluno.id,
      reference_month: mesRef,
      title: titulo,
      message: corpo,
      is_read: false,
      created_by: session.user.id
    }]);

  if (error) {
    mostrarMensagem('finModalMessage', 'Erro ao enviar aviso privado: ' + error.message, 'error');
    return;
  }

  const dueDay = parseInt(aluno.due_day, 10) || 10;
  const [anoStr, mesStr] = mesRef.split('-');
  const dueDateIso = `${anoStr}-${mesStr}-${String(dueDay).padStart(2, '0')}`;

  await client
    .from('monthly_payments')
    .upsert({
      student_id: aluno.id,
      reference_month: mesRef,
      due_date: dueDateIso,
      status: alunoFinanceiroSelecionado.registro?.status || 'pending',
      amount_paid: alunoFinanceiroSelecionado.registro?.amount_paid ?? null,
      payment_method: alunoFinanceiroSelecionado.registro?.payment_method ?? null,
      paid_at: alunoFinanceiroSelecionado.registro?.paid_at || null,
      last_reminded_at: new Date().toISOString()
    }, { onConflict: 'student_id,reference_month' });

  mostrarMensagem('finModalMessage', 'Aviso enviado exclusivamente para este aluno!', 'success');
  if (info.alertasAtivos) {
    enviarNotificacaoOneSignal({
      title: titulo,
      message: corpo,
      external_user_ids: [String(aluno.id)],
      data: { type: 'payment_notice', reference_month: mesRef }
    });
  }
  await carregarFinanceiro();
  await window.abrirModalFinanceiro(aluno.id);
});

document.getElementById('financeMonthInput')?.addEventListener('change', carregarFinanceiro);
document.getElementById('financeSearchInput')?.addEventListener('input', renderizarTabelaFinanceiro);

document.querySelectorAll('.finance-filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.finance-filter-btn').forEach(b => {
      b.classList.remove('primary');
      b.classList.add('ghost');
    });
    btn.classList.remove('ghost');
    btn.classList.add('primary');
    filtroFinanceiroAtual = btn.dataset.filter || 'all';
    renderizarTabelaFinanceiro();
  });
});

let alunoEdicaoCache = null;

window.abrirModalEdicao = async function(userId) {
  const { data, error } = await client.from('profiles').select('*').eq('id', userId).single();
  if (error || !data) {
    alert('Erro ao carregar dados do aluno.');
    return;
  }
  alunoEdicaoCache = data;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val !== null && val !== undefined ? val : '';
  };

  const pesoFormatado = (data.weight !== null && data.weight !== undefined && data.weight !== '')
    ? Number(data.weight).toFixed(1)
    : '';

  setVal('editUserId', data.id);
  setVal('editName', data.full_name);
  setVal('editEmail', data.email);
  setVal('editPhone', data.phone);
  await definirEstadoECidade(
    document.getElementById('editState'),
    document.getElementById('editCity'),
    data.state || '',
    data.city || ''
  );
  setVal('editBirth', data.birth_date);
  setVal('editSex', data.sex);
  setVal('editBelt', normalizarFaixa(data.belt));
  setVal('editDegree', data.degree || 0);
  setVal('editWeight', pesoFormatado);
  setVal('editCategory', data.weight_category);
  setVal('editRole', data.role || 'student');
  setVal('editIsActive', data.is_active !== false ? 'true' : 'false');
  setVal('editDueDay', data.due_day || 10);
  setVal('editGuardianName', data.guardian_name);
  setVal('editGuardianPhone', data.guardian_phone);

  if (typeof verificarMenorIdade === 'function') {
    verificarMenorIdade(data.birth_date, [
      document.getElementById('editGuardianNameWrap'),
      document.getElementById('editGuardianPhoneWrap')
    ]);
  }

  const editAvatarImg = document.getElementById('editAvatarPreview');
  const editAvatarFallback = document.getElementById('editAvatarFallback');
  const editAvatarStatus = document.getElementById('editAvatarStatus');
  const iniciaisAluno = (data.full_name || 'FT').substring(0, 2).toUpperCase();

  if (editAvatarImg && editAvatarFallback) {
    if (data.avatar_url) {
      editAvatarImg.src = data.avatar_url;
      editAvatarImg.classList.remove('hidden');
      editAvatarFallback.classList.add('hidden');
      if (editAvatarStatus) editAvatarStatus.textContent = 'Foto de perfil cadastrada';
    } else {
      editAvatarImg.src = '';
      editAvatarImg.classList.add('hidden');
      editAvatarFallback.textContent = iniciaisAluno;
      editAvatarFallback.classList.remove('hidden');
      if (editAvatarStatus) editAvatarStatus.textContent = 'Sem foto cadastrada';
    }
  }

  const minorDocsWrap = document.getElementById('editMinorDocsWrap');
  const minorDocsContent = document.getElementById('editMinorDocsContent');
  const idadeAluno = data.birth_date ? calcularIdade(data.birth_date) : null;
  const ehMenor = idadeAluno !== '' && idadeAluno !== null && idadeAluno < 18;

  if (minorDocsWrap && minorDocsContent) {
    if (ehMenor) {
      minorDocsWrap.classList.remove('hidden');

      if (data.termo_assinado_url) {
        minorDocsContent.innerHTML = `
          <div style="display: flex; flex-wrap: gap: 8px; align-items: center; margin-top: 6px;">
            <a href="${escapeHtml(data.termo_assinado_url)}" target="_blank" rel="noopener noreferrer" download style="background: #d4af37; color: #000; padding: 6px 12px; border-radius: 6px; text-decoration: none; font-weight: 700; font-size: 0.82rem;">
              ⬇️ Baixar termo enviado
            </a>
            <a href="${escapeHtml(data.termo_assinado_url)}" target="_blank" rel="noopener noreferrer" style="color: #d4af37; font-size: 0.82rem; text-decoration: underline;">
              Abrir em nova aba
            </a>
          </div>
        `;
      } else {
        minorDocsContent.innerHTML = `<span style="color: #fca5a5;">⚠️ Nenhum termo enviado pelo aluno até o momento.</span>`;
      }
    } else {
      minorDocsWrap.classList.add('hidden');
      minorDocsContent.innerHTML = '';
    }
  }

  const hasHealth = data.has_health_issue ? 'true' : 'false';
  setVal('editHealthIssue', hasHealth);
  setVal('editHealthDetails', data.health_issue_details);

  if (typeof verificarSaude === 'function') {
    verificarSaude(hasHealth, document.getElementById('editHealthDetailsWrap'));
  }

  setVal('editPhotoAuth', data.photo_authorization === false ? 'false' : 'true');

  const msgEl = document.getElementById('editModalMessage');
  if (msgEl) { msgEl.textContent = ''; msgEl.className = 'message'; }

  const delMsgEl = document.getElementById('adminDeleteStudentMessage');
  if (delMsgEl) { delMsgEl.textContent = ''; delMsgEl.className = 'message'; }

  const adminModal = document.getElementById('adminEditModal');
  if (adminModal) {
    adminModal.classList.remove('hidden');
  }
};

const adminEditForm = document.getElementById('adminEditForm');
if (adminEditForm) {
  adminEditForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.disabled = true;

    const userId = document.getElementById('editUserId')?.value;
    const has_health_issue = document.getElementById('editHealthIssue')?.value === 'true';
    const faixaNova = normalizarFaixa(document.getElementById('editBelt')?.value || 'Branca');
    const grauNovo = parseInt(document.getElementById('editDegree')?.value) || 0;
    const nomeNovo = document.getElementById('editName')?.value || '';

    const updates = {
      full_name: nomeNovo,
      phone: document.getElementById('editPhone')?.value || null,
      city: document.getElementById('editCity')?.value || null,
      birth_date: document.getElementById('editBirth')?.value || null,
      sex: document.getElementById('editSex')?.value || null,
      guardian_name: document.getElementById('editGuardianName')?.value || null,
      guardian_phone: document.getElementById('editGuardianPhone')?.value || null,
      belt: faixaNova,
      degree: grauNovo,
      weight: parseFloat(document.getElementById('editWeight')?.value) || null,
      weight_category: document.getElementById('editCategory')?.value || null,
      has_health_issue,
      due_day: parseInt(document.getElementById('editDueDay')?.value) || 10,
      health_issue_details: has_health_issue ? (document.getElementById('editHealthDetails')?.value || null) : null,
      photo_authorization: document.getElementById('editPhotoAuth') ? document.getElementById('editPhotoAuth').value === 'true' : true,
      is_active: document.getElementById('editIsActive')?.value === 'true',
      updated_at: new Date()
    };

    const editStateVal = document.getElementById('editState')?.value;
    if (editStateVal !== undefined) updates.state = editStateVal || null;

    const faixaAnterior = alunoEdicaoCache?.belt;
    const grauAnterior = alunoEdicaoCache?.degree;

    const { error } = await client.from('profiles').update(updates).eq('id', userId);
    if (btnSubmit) btnSubmit.disabled = false;

    if (error) {
      console.error("Detalhes do erro do Supabase:", error);
      mostrarMensagem('editModalMessage', error.message, 'error');
    } else {
      await registrarSubidaDeFaixaSeHouveMudanca({
        userId,
        studentName: nomeNovo || alunoEdicaoCache?.full_name || 'Atleta',
        oldBelt: faixaAnterior,
        newBelt: faixaNova,
        oldDegree: grauAnterior,
        newDegree: grauNovo
      });
      mostrarMensagem('editModalMessage', 'Dados do aluno atualizados com sucesso!', 'success');

      const idadeEdit = updates.birth_date ? calcularIdade(updates.birth_date) : null;
      const foneResp = updates.guardian_phone || updates.phone;
      if (idadeEdit !== null && idadeEdit < 18 && foneResp && typeof window.enviarTermosWhatsApp === 'function') {
        if (confirm('Deseja enviar os links do Termo e da Anamnese para o WhatsApp do responsável agora?')) {
          window.enviarTermosWhatsApp(updates.full_name, updates.guardian_name, foneResp);
        }
      }

      setTimeout(() => {
        document.getElementById('adminEditModal')?.classList.add('hidden');
        if (typeof carregarAlunos === 'function') carregarAlunos();
      }, 1200);
    }
  });
}

// ==========================================
// ALTERAR SENHA E EXCLUIR CADASTRO (PERFIL)
// ==========================================
const changePasswordFormEl = document.getElementById('changePasswordForm');
if (changePasswordFormEl) {
  changePasswordFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      mostrarMensagem('changePasswordMessage', 'Sessão expirada. Faça login novamente.', 'error');
      return;
    }

    const newPassword = document.getElementById('newPasswordInput')?.value || '';
    const confirmPassword = document.getElementById('confirmPasswordInput')?.value || '';

    if (newPassword.length < 6) {
      mostrarMensagem('changePasswordMessage', 'A nova senha deve ter pelo menos 6 caracteres.', 'error');
      return;
    }

    if (newPassword !== confirmPassword) {
      mostrarMensagem('changePasswordMessage', 'As senhas não conferem.', 'error');
      return;
    }

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.textContent = 'Atualizando...';
    }

    const { error } = await client.auth.updateUser({ password: newPassword });

    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Atualizar senha';
    }

    if (error) {
      mostrarMensagem('changePasswordMessage', 'Erro ao alterar senha: ' + error.message, 'error');
    } else {
      mostrarMensagem('changePasswordMessage', 'Senha alterada com sucesso!', 'success');
      changePasswordFormEl.reset();
    }
  });
}

const deleteAccountBtnEl = document.getElementById('deleteAccountBtn');
if (deleteAccountBtnEl) {
  deleteAccountBtnEl.addEventListener('click', async () => {
    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      mostrarMensagem('deleteAccountMessage', 'Sessão expirada. Faça login novamente.', 'error');
      return;
    }

    const confirmacao1 = confirm('Tem certeza de que deseja excluir seu cadastro? Seu perfil será desativado e você será desconectado.');
    if (!confirmacao1) return;

    const confirmacao2 = prompt('Para confirmar a exclusão, digite EXCLUIR:');
    if (confirmacao2 !== 'EXCLUIR') {
      mostrarMensagem('deleteAccountMessage', 'Exclusão cancelada. Digite EXCLUIR exatamente para confirmar.', 'error');
      return;
    }

    deleteAccountBtnEl.disabled = true;
    deleteAccountBtnEl.textContent = 'Excluindo...';

    const { error: updateError } = await client
      .from('profiles')
      .update({
        is_active: false,
        updated_at: new Date()
      })
      .eq('id', session.user.id);

    if (updateError) {
      deleteAccountBtnEl.disabled = false;
      deleteAccountBtnEl.textContent = '🗑️ Excluir meu cadastro';
      mostrarMensagem('deleteAccountMessage', 'Erro ao excluir cadastro: ' + updateError.message, 'error');
      return;
    }

    await client.auth.signOut();
    alert('Seu cadastro foi desativado e você foi desconectado.');
    window.location.reload();
  });
}

// ==========================================
// EXCLUIR CADASTRO DE ALUNO PELO ADMIN
// ==========================================
const adminDeleteStudentBtn = document.getElementById('adminDeleteStudentBtn');
if (adminDeleteStudentBtn) {
  adminDeleteStudentBtn.addEventListener('click', async () => {
    if (adminDeleteStudentBtn.disabled) return;

    const validacao = await validarAcaoCritica({
      requerSessao: true,
      requerAdmin: true,
      rotuloAcao: 'excluir cadastro de aluno'
    });
    if (!validacao.ok) return;

    const session = validacao.session;
    const userId = document.getElementById('editUserId')?.value;
    const nomeAluno = document.getElementById('editName')?.value || 'este aluno';

    if (!userId) {
      mostrarMensagem('adminDeleteStudentMessage', 'ID do aluno não encontrado.', 'error');
      if (typeof showToast === 'function') showToast('ID do aluno não encontrado.', 'error');
      return;
    }

    if (userId === session.user.id) {
      mostrarMensagem('adminDeleteStudentMessage', 'Para excluir sua própria conta, utilize a opção em Meu Perfil.', 'error');
      if (typeof showToast === 'function') showToast('Use Meu Perfil para gerenciar sua própria conta.', 'info');
      return;
    }

    const confirmacao1 = confirm(`Tem certeza de que deseja excluir o cadastro de "${nomeAluno}"? Esta ação removerá o perfil do aluno.`);
    if (!confirmacao1) return;

    const confirmacao2 = prompt(`Para confirmar a exclusão de ${nomeAluno}, digite EXCLUIR:`);
    if (confirmacao2 !== 'EXCLUIR') {
      mostrarMensagem('adminDeleteStudentMessage', 'Exclusão cancelada. Digite EXCLUIR exatamente para confirmar.', 'error');
      if (typeof showToast === 'function') showToast('Exclusão cancelada.', 'info');
      return;
    }

    setButtonLoading(adminDeleteStudentBtn, true, 'Excluindo...');

    try {
      const { error: errVotes } = await client.from('poll_votes').delete().eq('user_id', userId);
      if (errVotes) {
        mostrarMensagem('adminDeleteStudentMessage', 'Erro ao remover votos do aluno: ' + errVotes.message, 'error');
        if (typeof showToast === 'function') showToast('Erro ao remover votos do aluno.', 'error');
        return;
      }

      const { data: deletedRows, error: deleteError } = await client
        .from('profiles')
        .delete()
        .eq('id', userId)
        .select();

      if (deleteError) {
        console.error('Erro ao excluir cadastro do aluno:', deleteError);
        mostrarMensagem('adminDeleteStudentMessage', 'Erro ao excluir cadastro: ' + deleteError.message, 'error');
        if (typeof showToast === 'function') showToast('Erro ao excluir cadastro do aluno.', 'error');
        return;
      }

      if (!deletedRows || deletedRows.length === 0) {
        const msgRls = 'Nenhum registro excluído. Verifique as políticas (RLS) de DELETE na tabela profiles no Supabase.';
        mostrarMensagem('adminDeleteStudentMessage', msgRls, 'error');
        if (typeof showToast === 'function') showToast(msgRls, 'error', 5000);
        return;
      }

      mostrarMensagem('adminDeleteStudentMessage', 'Cadastro excluído com sucesso!', 'success');
      if (typeof showToast === 'function') showToast('Cadastro excluído com sucesso!', 'success');

      setTimeout(() => {
        document.getElementById('adminEditModal')?.classList.add('hidden');
        if (typeof carregarAlunos === 'function') carregarAlunos();
      }, 900);
    } finally {
      setButtonLoading(adminDeleteStudentBtn, false);
    }
  });
}

// ==========================================
// GERADOR E GERENCIAMENTO DE CÓDIGOS DE CONVITE
// ==========================================
function gerarCodigoAleatorio() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'FT-';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

async function carregarCodigosConvite() {
  const listEl = document.getElementById('inviteCodesList');
  if (!listEl) return;

  const { data, error } = await client
    .from('invite_codes')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);

  if (error || !data) {
    listEl.innerHTML = '<span class="muted small">Não foi possível carregar os códigos.</span>';
    return;
  }

  if (data.length === 0) {
    listEl.innerHTML = '<span class="muted small">Nenhum código gerado ainda.</span>';
    return;
  }

  listEl.innerHTML = data.map(item => {
    const statusBadge = item.is_active
      ? '<span style="color: #2ecc71; font-weight: 700;">● Ativo</span>'
      : '<span style="color: #e74c3c; font-weight: 700;">● Usado/Inativo</span>';
    const tipoUso = item.single_use ? 'Uso único' : `Múltiplos (${item.used_count || 0} usos)`;
    const obs = item.label ? ` • ${escapeHtml(item.label)}` : '';

    return `
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); padding: 8px 12px; border-radius: 8px;">
        <div>
          <strong style="color: #d4af37; letter-spacing: 1px; font-size: 0.95rem;">${escapeHtml(item.code)}</strong>
          <span class="muted small" style="margin-left: 8px;">${escapeHtml(tipoUso)}${obs}</span>
          <div style="font-size: 0.78rem; margin-top: 2px;">${statusBadge}</div>
        </div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          <button type="button" onclick="copiarCodigoConvite('${escapeHtml(item.code)}')" style="background: rgba(255,255,255,0.12); color: #fff; border: none; padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.8rem;">📋 Copiar</button>
          ${item.is_active ? `<button type="button" onclick="desativarCodigoConvite('${item.id}')" style="background: #f39c12; color: #fff; border: none; padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.8rem;">Desativar</button>` : ''}
          <button type="button" onclick="excluirCodigoConvite('${item.id}')" style="background: #e74c3c; color: #fff; border: none; padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.8rem;">🗑️ Excluir</button>
        </div>
      </div>
    `;
  }).join('');
}

window.copiarCodigoConvite = function(code) {
  navigator.clipboard?.writeText(code);
  mostrarMensagem('inviteCodeMessage', `Código ${code} copiado!`, 'success');
};

window.desativarCodigoConvite = async function(id) {
  if (!confirm('Deseja desativar este código de convite?')) return;
  const { error } = await client.from('invite_codes').update({ is_active: false }).eq('id', id);
  if (error) {
    mostrarMensagem('inviteCodeMessage', 'Erro ao desativar: ' + error.message, 'error');
    return;
  }
  carregarCodigosConvite();
};

window.excluirCodigoConvite = async function(id) {
  if (!confirm('Tem certeza de que deseja excluir permanentemente este código de convite?')) return;

  const { data, error } = await client
    .from('invite_codes')
    .delete()
    .eq('id', id)
    .select();

  if (error) {
    mostrarMensagem('inviteCodeMessage', 'Erro ao excluir código: ' + error.message, 'error');
    return;
  }

  if (!data || data.length === 0) {
    mostrarMensagem('inviteCodeMessage', 'Nenhum código excluído. Verifique a permissão de DELETE (RLS) no Supabase.', 'error');
    return;
  }

  mostrarMensagem('inviteCodeMessage', 'Código excluído com sucesso!', 'success');
  carregarCodigosConvite();
};

const generateInviteCodeBtn = document.getElementById('generateInviteCodeBtn');
if (generateInviteCodeBtn) {
  generateInviteCodeBtn.addEventListener('click', async () => {
    const { data: { session } } = await client.auth.getSession();
    if (!session) return;

    const code = gerarCodigoAleatorio();
    const label = document.getElementById('inviteCodeLabel')?.value.trim() || null;
    const single_use = document.getElementById('inviteCodeSingleUse')?.value !== 'false';

    generateInviteCodeBtn.disabled = true;
    const { error } = await client.from('invite_codes').insert([{
      code,
      label,
      single_use,
      created_by: session.user.id
    }]);
    generateInviteCodeBtn.disabled = false;

    if (error) {
      mostrarMensagem('inviteCodeMessage', 'Erro ao gerar código: ' + error.message, 'error');
      return;
    }

    if (document.getElementById('inviteCodeLabel')) {
      document.getElementById('inviteCodeLabel').value = '';
    }
    navigator.clipboard?.writeText(code);
    mostrarMensagem('inviteCodeMessage', `Código ${code} gerado e copiado para a área de transferência!`, 'success');
    carregarCodigosConvite();
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"]/g,
    tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
  );
}

['cancelEditModal', 'closeEditModal'].forEach(id => {
  const btn = document.getElementById(id);
  if (btn) {
    btn.addEventListener('click', () => {
      const adminModal = document.getElementById('adminEditModal');
      if (adminModal) {
        adminModal.classList.add('hidden');
      }
    });
  }
});

verificarSessao();

// ==========================================
// REGISTO LIMPO DO SERVICE WORKER E AVISO DE NOTIFICAÇÕES
// ==========================================
function obterConfigServiceWorker() {
  const cfg = typeof obterConfigApp === "function" ? obterConfigApp() : (window.APP_CONFIG || {});
  return {
    swPath: cfg.swPath || "./sw.js",
    swScope: cfg.swScope || "./"
  };
}

function garantirBannerNotificacoes() {
  let banner = document.getElementById("notif-permission-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "notif-permission-banner";
    banner.className = "notif-banner hidden";
    banner.setAttribute("role", "status");
    banner.innerHTML = `
      <span id="notif-banner-text"></span>
      <div class="notif-banner-actions">
        <button type="button" id="notif-banner-action-btn" class="btn-secondary">Ativar notificações</button>
        <button type="button" id="notif-banner-dismiss-btn" class="btn-ghost" aria-label="Fechar aviso">✕</button>
      </div>
    `;
    document.body.prepend(banner);

    const dismissBtn = document.getElementById("notif-banner-dismiss-btn");
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        banner.classList.add("hidden");
      });
    }
  }
  return banner;
}

async function solicitarOuRevalidarNotificacoes() {
  if (typeof Notification === "undefined") {
    if (typeof showToast === "function") {
      showToast("Este navegador não suporta notificações push.", "info");
    }
    return;
  }

  if (Notification.permission === "denied") {
    if (typeof showToast === "function") {
      showToast(
        "As notificações estão bloqueadas no navegador. Abra as definições do site (ícone ao lado do endereço) e mude Notificações para Permitir.",
        "error",
        6000
      );
    }
    atualizarAvisoNotificacoesUI();
    return;
  }

  if (Notification.permission === "default") {
    try {
      const resultado = await Notification.requestPermission();
      atualizarAvisoNotificacoesUI();
      if (resultado === "granted" && typeof showToast === "function") {
        showToast("Notificações ativadas com sucesso!", "success");
      }
    } catch (err) {
      console.warn("Erro ao solicitar permissão de notificação:", err);
    }
    return;
  }

  atualizarAvisoNotificacoesUI();
}

function atualizarAvisoNotificacoesUI() {
  if (typeof Notification === "undefined") return;

  const banner = garantirBannerNotificacoes();
  const textoEl = document.getElementById("notif-banner-text");
  const actionBtn = document.getElementById("notif-banner-action-btn");
  if (!textoEl || !actionBtn) return;

  if (Notification.permission === "denied") {
    textoEl.textContent =
      "Notificações bloqueadas neste navegador. Para receber avisos do treino e comunicados, permita notificações nas configurações do site e clique em Verificar novamente.";
    actionBtn.textContent = "Verificar novamente";
    actionBtn.onclick = () => solicitarOuRevalidarNotificacoes();
    banner.classList.remove("hidden");
    return;
  }

  banner.classList.add("hidden");
}

function registrarServiceWorkerLimpo() {
  if (!("serviceWorker" in navigator)) return;

  const { swPath, swScope } = obterConfigServiceWorker();

  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register(swPath, { scope: swScope });

      if (reg.waiting && typeof reg.waiting.postMessage === "function") {
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      }
    } catch (err) {
      console.warn("Aviso ao registrar Service Worker:", err);
    }

    atualizarAvisoNotificacoesUI();
  });
}

registrarServiceWorkerLimpo();

const btnEsqueciSenha = document.getElementById("btnEsqueciSenha");
if (btnEsqueciSenha) {
  btnEsqueciSenha.addEventListener("click", async () => {
    const emailInput = document.getElementById("loginEmail");
    const email = emailInput ? emailInput.value.trim() : "";

    if (!email) {
      alert("Digite seu e-mail no campo acima antes de clicar em 'Esqueci minha senha'.");
      if (emailInput) emailInput.focus();
      return;
    }

    btnEsqueciSenha.disabled = true;
    btnEsqueciSenha.textContent = "Enviando...";

    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin
    });

    btnEsqueciSenha.disabled = false;
    btnEsqueciSenha.textContent = "Esqueci minha senha";

    if (error) {
      alert("Erro ao enviar e-mail de recuperação: " + error.message);
    } else {
      alert("Link de redefinição enviado! Verifique sua caixa de entrada e a pasta de spam.");
    }
  });
}

client.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") {
    const boxNovaSenha = document.getElementById("boxNovaSenha");
    if (boxNovaSenha) boxNovaSenha.classList.remove("hidden");
  }
});

const btnSalvarNovaSenha = document.getElementById("btnSalvarNovaSenha");
if (btnSalvarNovaSenha) {
  btnSalvarNovaSenha.addEventListener("click", async () => {
    const novaSenha = document.getElementById("inputNovaSenha")?.value || "";
    if (novaSenha.length < 6) {
      alert("A nova senha deve ter pelo menos 6 caracteres.");
      return;
    }

    const { error } = await client.auth.updateUser({ password: novaSenha });
    if (error) {
      alert("Erro ao atualizar senha: " + error.message);
    } else {
      alert("Senha alterada com sucesso!");
      document.getElementById("boxNovaSenha")?.classList.add("hidden");
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  });
}

// =====================================================================
// INTEGRAÇÃO AUXILIAR COM ONESIGNAL (OPCIONAL)
// =====================================================================
const ONESIGNAL_ALLOWED_HOSTS = ['teamfagnertateisibjj.teamftbjj.workers.dev'];

function isOneSignalDomainAllowed() {
  return ONESIGNAL_ALLOWED_HOSTS.includes(window.location.hostname);
}

function executarComOneSignal(callback) {
  if (!isOneSignalDomainAllowed()) return;
  window.OneSignalDeferred = window.OneSignalDeferred || [];
  window.OneSignalDeferred.push(async function(OneSignal) {
    if (!OneSignal || typeof OneSignal.login !== 'function') return;
    await callback(OneSignal);
  });
}

async function sincronizarUsuarioOneSignal(userId) {
  if (!userId || !isOneSignalDomainAllowed()) return;
  executarComOneSignal(async (OneSignal) => {
    try {
      await OneSignal.login(String(userId));
    } catch (err) {
      console.warn('Aviso ao vincular usuário no OneSignal:', err);
    }
  });
}

// Endpoint seguro (Cloudflare Worker) para disparo de push via OneSignal sem expor a REST API Key
const ONESIGNAL_PUSH_ENDPOINT = window.PUSH_ENDPOINT_URL || '';

async function enviarNotificacaoOneSignal({ title, message, url = '', external_user_ids = null, data = null }) {
  const endpoint = (window.PUSH_ENDPOINT_URL || ONESIGNAL_PUSH_ENDPOINT || '').trim();
  if (!endpoint) {
    console.info('[OneSignal] Defina window.PUSH_ENDPOINT_URL no config.js para disparar notificações push.');
    return { ok: false, skipped: true };
  }
  if (!title || !message) return { ok: false, skipped: true };

  if (typeof validarRedeOnline === 'function' && !validarRedeOnline('Sem conexão com a internet para enviar notificação push.')) {
    return { ok: false, skipped: true, reason: 'offline' };
  }

  try {
    const payload = {
      title: String(title),
      message: String(message),
      url: url || window.location.origin
    };
    if (Array.isArray(external_user_ids) && external_user_ids.length > 0) {
      payload.external_user_ids = external_user_ids.map(String);
    }
    if (data && typeof data === 'object') {
      payload.data = data;
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      console.warn('[OneSignal] Falha ao enviar notificação push:', result);
      if (typeof showToast === 'function') {
        showToast('Comunicado salvo, mas houve falha ao disparar a notificação push.', 'info', 4000);
      }
    }
    return { ok: resp.ok, result };
  } catch (err) {
    console.warn('[OneSignal] Erro ao chamar endpoint de push:', err);
    if (typeof showToast === 'function') {
      showToast('Comunicado salvo, mas não foi possível enviar a notificação push agora.', 'info', 4000);
    }
    return { ok: false, error: err?.message };
  }
}

// ==========================================
// 3. MURAL INTERATIVO & FILTRO "PARCEIROS COMPATÍVEIS" NO DRILL
// ==========================================
let filtroMuralAtual = 'all';
let filtroCompativelDrillAtual = 'all'; // 'all' | 'belt' | 'weight' | 'age_group' | 'all_compatible'
let mapaPerfisMuralCache = new Map();

const ROTULOS_TIPO_POST = {
  conquista: 'Conquista / Treino',
  drill: 'Parceiro de Drill',
  recado: 'Recado / Marcar colega'
};

async function carregarOpcoesMarcacaoMural() {
  const selectMention = document.getElementById('postMentionUserId');
  const { data, error } = await client
    .from('profiles')
    .select('id, full_name, belt, birth_date, weight_category')
    .neq('is_active', false)
    .order('full_name', { ascending: true });

  if (error || !data) return;

  mapaPerfisMuralCache = new Map();
  data.forEach((aluno) => {
    const idadeNum = aluno.birth_date ? calcularIdade(aluno.birth_date) : null;
    mapaPerfisMuralCache.set(String(aluno.id), {
      id: aluno.id,
      full_name: aluno.full_name || 'Atleta',
      belt: normalizarFaixa(aluno.belt),
      weight_category: aluno.weight_category || '',
      age_group: mapearGrupoCategoriaIdade(idadeNum) || obterCategoriaIdade(idadeNum) || ''
    });
  });

  if (!selectMention) return;
  const valorAtual = selectMention.value;
  selectMention.innerHTML = '<option value="">Ninguém marcado</option>';
  data.forEach((aluno) => {
    const opt = document.createElement('option');
    opt.value = aluno.id;
    const faixaTxt = aluno.belt ? ` (${normalizarFaixa(aluno.belt)})` : '';
    opt.textContent = `${aluno.full_name || 'Atleta'}${faixaTxt}`;
    selectMention.appendChild(opt);
  });

  if (valorAtual) {
    selectMention.value = valorAtual;
  }
}

function garantirBarraFiltroParceirosCompativeis() {
  const feedEl = document.getElementById('studentPostsFeed');
  if (!feedEl || !feedEl.parentNode) return;

  let bar = document.getElementById('drillCompatibleFilterBar');
  const mostrarBarra = filtroMuralAtual === 'drill';

  if (!mostrarBarra) {
    bar?.classList.add('hidden');
    return;
  }

  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'drillCompatibleFilterBar';
    bar.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; align-items:center; padding:8px 10px; margin-bottom:10px; border-radius:8px; background:rgba(212,175,55,0.08); border:1px solid rgba(212,175,55,0.28);';
    feedEl.parentNode.insertBefore(bar, feedEl);
  }

  bar.classList.remove('hidden');

  const minhaFaixa = normalizarFaixa(perfilAtualCache?.belt || 'Branca');
  const minhaCatPeso = perfilAtualCache?.weight_category || '';
  const minhaIdadeNum = perfilAtualCache?.birth_date ? calcularIdade(perfilAtualCache.birth_date) : null;
  const meuGrupoIdade = mapearGrupoCategoriaIdade(minhaIdadeNum) || obterCategoriaIdade(minhaIdadeNum) || '';

  const opcoes = [
    { key: 'all', label: 'Todos os drills' },
    { key: 'all_compatible', label: '🤝 Compatíveis comigo' },
    { key: 'belt', label: `Faixa (${minhaFaixa})` },
    { key: 'weight', label: minhaCatPeso ? `Peso (${minhaCatPeso})` : 'Mesma cat. peso' },
    { key: 'age_group', label: meuGrupoIdade ? `Idade (${meuGrupoIdade})` : 'Mesma faixa etária' }
  ];

  bar.innerHTML = `
    <span class="small" style="font-weight:700; color:#d4af37; margin-right:4px;">Parceiros compatíveis:</span>
    ${opcoes.map(op => {
      const ativo = filtroCompativelDrillAtual === op.key;
      return `
        <button type="button" class="${ativo ? 'primary' : 'ghost'} drill-compat-btn" data-drill-compat="${escapeHtml(op.key)}" style="padding:4px 9px; font-size:0.78rem;">
          ${escapeHtml(op.label)}
        </button>
      `;
    }).join('')}
  `;

  bar.querySelectorAll('.drill-compat-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      filtroCompativelDrillAtual = btn.dataset.drillCompat || 'all';
      await carregarMuralPostagens();
    });
  });
}

function postEhParceiroCompativel(post) {
  if (filtroMuralAtual !== 'drill' || filtroCompativelDrillAtual === 'all') {
    return true;
  }

  const autorPerfil = mapaPerfisMuralCache.get(String(post.user_id || '')) || {};
  const postFaixa = normalizarFaixa(post.author_belt || autorPerfil.belt || 'Branca');
  const postPesoCat = post.author_weight_category || autorPerfil.weight_category || '';
  const postIdadeGrupo = post.author_age_group || autorPerfil.age_group || '';

  const minhaFaixa = normalizarFaixa(perfilAtualCache?.belt || 'Branca');
  const minhaCatPeso = perfilAtualCache?.weight_category || '';
  const minhaIdadeNum = perfilAtualCache?.birth_date ? calcularIdade(perfilAtualCache.birth_date) : null;
  const meuGrupoIdade = mapearGrupoCategoriaIdade(minhaIdadeNum) || obterCategoriaIdade(minhaIdadeNum) || '';

  const matchFaixa = postFaixa === minhaFaixa;
  const matchPeso = Boolean(minhaCatPeso && postPesoCat && postPesoCat === minhaCatPeso);
  const matchIdade = Boolean(meuGrupoIdade && postIdadeGrupo && postIdadeGrupo === meuGrupoIdade);

  if (filtroCompativelDrillAtual === 'belt') return matchFaixa;
  if (filtroCompativelDrillAtual === 'weight') return matchPeso;
  if (filtroCompativelDrillAtual === 'age_group') return matchIdade;
  if (filtroCompativelDrillAtual === 'all_compatible') {
    return matchFaixa || matchPeso || matchIdade;
  }

  return true;
}

window.toggleMuralReaction = async function(postId, reactionType) {
  if (!postId || !reactionType) return;

  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    alert('Você precisa estar logado para reagir às postagens.');
    return;
  }

  const userId = session.user.id;
  const { data: existente, error: errBusca } = await client
    .from('student_post_reactions')
    .select('id')
    .eq('post_id', postId)
    .eq('user_id', userId)
    .eq('reaction', reactionType)
    .maybeSingle();

  if (errBusca) {
    console.warn('Erro ao verificar reação:', errBusca.message);
    return;
  }

  if (existente) {
    const { error: errDel } = await client
      .from('student_post_reactions')
      .delete()
      .eq('id', existente.id);
    if (errDel) {
      mostrarMensagem('studentPostMessage', 'Erro ao remover reação: ' + errDel.message, 'error');
      return;
    }
  } else {
    const { error: errIns } = await client
      .from('student_post_reactions')
      .insert([{ post_id: postId, user_id: userId, reaction: reactionType }]);
    if (errIns) {
      mostrarMensagem('studentPostMessage', 'Erro ao registrar reação: ' + errIns.message, 'error');
      return;
    }
  }

  await carregarMuralPostagens();
};

window.adicionarComentarioPostagem = async function(postId, inputId) {
  if (!postId) return;
  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    alert('Você precisa estar logado para comentar.');
    return;
  }

  const inputEl = document.getElementById(inputId);
  const texto = (inputEl?.value || '').trim();
  if (!texto) return;

  const autorNome = perfilAtualCache?.full_name || session.user.email || 'Atleta';

  const { error } = await client
    .from('student_post_comments')
    .insert([{
      post_id: postId,
      user_id: session.user.id,
      author_name: autorNome,
      comment_text: texto
    }]);

  if (error) {
    mostrarMensagem('studentPostMessage', 'Erro ao enviar comentário: ' + error.message, 'error');
    return;
  }

  if (inputEl) inputEl.value = '';
  await carregarMuralPostagens();
};

window.excluirPostagemMural = async function(postId) {
  if (!postId) return;

  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    alert('Você precisa estar logado para excluir uma publicação.');
    return;
  }

  const podeExcluir = Boolean(
    perfilAtualCache &&
    (perfilAtualCache.role === 'admin' || String(perfilAtualCache.id) === String(session.user.id))
  );

  if (!podeExcluir) {
    mostrarMensagem('studentPostMessage', 'Você não tem permissão para excluir esta publicação.', 'error');
    return;
  }

  if (!confirm('Deseja realmente excluir esta publicação do mural?')) return;

  const { data: removidos, error } = await client
    .from('student_posts')
    .delete()
    .eq('id', postId)
    .select();

  if (error) {
    mostrarMensagem('studentPostMessage', 'Erro ao excluir publicação: ' + error.message, 'error');
    return;
  }

  if (!removidos || removidos.length === 0) {
    mostrarMensagem('studentPostMessage', 'Não foi possível excluir. Verifique a política RLS de DELETE em student_posts.', 'error');
    return;
  }

  mostrarMensagem('studentPostMessage', 'Publicação excluída com sucesso!', 'success');
  await carregarMuralPostagens();
};

async function carregarMuralPostagens() {
  const feedEl = document.getElementById('studentPostsFeed');
  if (!feedEl) return;

  garantirBarraFiltroParceirosCompativeis();

  const { data: { session } } = await client.auth.getSession();
  const currentUserId = session?.user?.id || null;

  let query = client
    .from('student_posts')
    .select('*')
    .order('created_at', { ascending: false });

  if (filtroMuralAtual && filtroMuralAtual !== 'all') {
    query = query.eq('post_type', filtroMuralAtual);
  }

  const { data: postsRaw, error } = await query;

  if (error) {
    console.warn('Aviso ao carregar student_posts:', error.message);
    feedEl.innerHTML = '<div class="empty">Nenhuma postagem no mural no momento.</div>';
    return;
  }

  const posts = (postsRaw || []).filter(postEhParceiroCompativel);

  if (!posts || posts.length === 0) {
    const msgVazio = filtroMuralAtual === 'drill' && filtroCompativelDrillAtual !== 'all'
      ? 'Nenhum pedido de drill compatível encontrado para esse critério.'
      : 'Nenhuma postagem encontrada para este filtro.';
    feedEl.innerHTML = `<div class="empty">${escapeHtml(msgVazio)}</div>`;
    return;
  }

  const postIds = posts.map(p => p.id);
  const [resReacoes, resComentarios] = await Promise.all([
    client.from('student_post_reactions').select('*').in('post_id', postIds),
    client.from('student_post_comments').select('*').in('post_id', postIds).order('created_at', { ascending: true })
  ]);

  const reacoesPorPost = new Map();
  (resReacoes.data || []).forEach((r) => {
    const key = String(r.post_id);
    if (!reacoesPorPost.has(key)) reacoesPorPost.set(key, []);
    reacoesPorPost.get(key).push(r);
  });

  const comentariosPorPost = new Map();
  (resComentarios.data || []).forEach((c) => {
    const key = String(c.post_id);
    if (!comentariosPorPost.has(key)) comentariosPorPost.set(key, []);
    comentariosPorPost.get(key).push(c);
  });

  feedEl.innerHTML = posts.map((post) => {
    const listaReacoes = reacoesPorPost.get(String(post.id)) || [];
    const listaComentarios = comentariosPorPost.get(String(post.id)) || [];

    const ossList = listaReacoes.filter(r => r.reaction === 'oss');
    const clapList = listaReacoes.filter(r => r.reaction === 'clap');
    const fireList = listaReacoes.filter(r => r.reaction === 'fire');

    const ossActive = currentUserId ? ossList.some(r => String(r.user_id) === String(currentUserId)) : false;
    const clapActive = currentUserId ? clapList.some(r => String(r.user_id) === String(currentUserId)) : false;
    const fireActive = currentUserId ? fireList.some(r => String(r.user_id) === String(currentUserId)) : false;

    const podeExcluir = Boolean(
      currentUserId &&
      ((perfilAtualCache && perfilAtualCache.role === 'admin') || String(post.user_id) === String(currentUserId))
    );

    const botaoExcluirHtml = podeExcluir
      ? `<button type="button" onclick="excluirPostagemMural('${escapeHtml(post.id)}')" style="background: rgba(231, 76, 60, 0.18); color: #ff8a80; border: 1px solid rgba(231, 76, 60, 0.45); border-radius: 6px; padding: 3px 8px; font-size: 0.76rem; cursor: pointer;">🗑️ Excluir</button>`
      : '';

    const tipoLabel = ROTULOS_TIPO_POST[post.post_type] || post.post_type || 'Postagem';
    const autorNome = post.author_name || 'Atleta';
    const autorPerfil = mapaPerfisMuralCache.get(String(post.user_id || '')) || {};
    const autorFaixa = post.author_belt ? normalizarFaixa(post.author_belt) : (autorPerfil.belt || '');
    const autorPesoCat = post.author_weight_category || autorPerfil.weight_category || '';
    const autorIdadeGrupo = post.author_age_group || autorPerfil.age_group || '';
    const dataFmt = post.created_at ? new Date(post.created_at).toLocaleDateString('pt-BR') : '';
    const comentarioInputId = `commentInput_${post.id}`;

    const mencaoHtml = post.mentioned_user_name
      ? `<span class="badge" style="background: rgba(212,175,55,0.18); color: #d4af37;">@${escapeHtml(post.mentioned_user_name)}</span>`
      : '';

    const focoHtml = post.focus_tag
      ? `<span class="badge">#${escapeHtml(post.focus_tag)}</span>`
      : '';

    const compatTagsHtml = post.post_type === 'drill'
      ? [
          autorFaixa ? `<span class="badge">${escapeHtml(autorFaixa)}</span>` : '',
          autorPesoCat ? `<span class="badge">${escapeHtml(autorPesoCat)}</span>` : '',
          autorIdadeGrupo ? `<span class="badge">${escapeHtml(autorIdadeGrupo)}</span>` : ''
        ].filter(Boolean).join('')
      : '';

    const comentariosHtml = listaComentarios.map((c) => `
      <div style="background: rgba(255,255,255,0.03); border-left: 2px solid rgba(212,175,55,0.45); padding: 6px 10px; border-radius: 4px; margin-top: 6px; font-size: 0.84rem;">
        <strong>${escapeHtml(c.author_name || 'Atleta')}</strong>: ${escapeHtml(c.comment_text || '')}
        <span class="muted small" style="margin-left: 6px;">${c.created_at ? new Date(c.created_at).toLocaleDateString('pt-BR') : ''}</span>
      </div>
    `).join('');

    return `
      <article class="announcement-card" data-post-id="${escapeHtml(post.id)}" style="margin-bottom: 12px;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
          <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
            <span class="badge">${escapeHtml(tipoLabel)}</span>
            ${mencaoHtml}
            ${focoHtml}
            ${compatTagsHtml}
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <small>${escapeHtml(dataFmt)}</small>
            ${botaoExcluirHtml}
          </div>
        </div>
        <h3 style="margin-top: 8px;">${escapeHtml(post.title || 'Postagem')}</h3>
        ${post.note ? `<p>${escapeHtml(post.note)}</p>` : ''}
        <div class="muted small" style="margin-top: 6px;">
          <strong>${escapeHtml(autorNome)}</strong>${autorFaixa ? ` • ${escapeHtml(autorFaixa)}` : ''}
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
          <button type="button" onclick="toggleMuralReaction('${escapeHtml(post.id)}', 'oss')" style="padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.85rem; color: #fff; border: 1px solid ${ossActive ? '#d4af37' : 'rgba(255,255,255,0.16)'}; background: ${ossActive ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.05)'};">
            🥋 Oss <strong>${ossList.length}</strong>
          </button>
          <button type="button" onclick="toggleMuralReaction('${escapeHtml(post.id)}', 'clap')" style="padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.85rem; color: #fff; border: 1px solid ${clapActive ? '#d4af37' : 'rgba(255,255,255,0.16)'}; background: ${clapActive ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.05)'};">
            👏 <strong>${clapList.length}</strong>
          </button>
          <button type="button" onclick="toggleMuralReaction('${escapeHtml(post.id)}', 'fire')" style="padding: 5px 10px; border-radius: 6px; cursor: pointer; font-size: 0.85rem; color: #fff; border: 1px solid ${fireActive ? '#d4af37' : 'rgba(255,255,255,0.16)'}; background: ${fireActive ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255,255,255,0.05)'};">
            🔥 <strong>${fireList.length}</strong>
          </button>
        </div>

        <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.08);">
          <div style="display: flex; gap: 8px; align-items: center;">
            <input id="${escapeHtml(comentarioInputId)}" type="text" maxlength="200" placeholder="Escrever recado ou comentário..." style="flex: 1; padding: 6px 10px; border-radius: 6px; font-size: 0.84rem;">
            <button type="button" class="ghost" onclick="adicionarComentarioPostagem('${escapeHtml(post.id)}', '${escapeHtml(comentarioInputId)}')" style="padding: 6px 12px; font-size: 0.82rem;">Comentar</button>
          </div>
          ${comentariosHtml}
        </div>
      </article>
    `;
  }).join('');
}

const studentPostFormEl = document.getElementById('studentPostForm');
if (studentPostFormEl) {
  studentPostFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data: { session } } = await client.auth.getSession();
    if (!session) {
      mostrarMensagem('studentPostMessage', 'Você precisa estar logado para publicar.', 'error');
      return;
    }

    const post_type = document.getElementById('postTypeInput')?.value || 'conquista';
    const mentionedSelect = document.getElementById('postMentionUserId');
    const mentioned_user_id = mentionedSelect?.value || null;
    const mentioned_user_name = mentioned_user_id
      ? (mentionedSelect?.selectedOptions?.[0]?.textContent || '').replace(/\s*\([^)]*\)\s*$/, '').trim() || null
      : null;
    const focus_tag = (document.getElementById('postFocusTagInput')?.value || '').trim() || null;
    const title = (document.getElementById('postTitleInput')?.value || '').trim();
    const note = (document.getElementById('postNoteInput')?.value || '').trim() || null;

    if (!title) {
      mostrarMensagem('studentPostMessage', 'Preencha o título ou resumo curto da postagem.', 'error');
      return;
    }

    const author_name = perfilAtualCache?.full_name || session.user.email || 'Atleta';
    const author_belt = perfilAtualCache?.belt ? normalizarFaixa(perfilAtualCache.belt) : null;

    const { error } = await client.from('student_posts').insert([{
      user_id: session.user.id,
      author_name,
      author_belt,
      post_type,
      mentioned_user_id,
      mentioned_user_name,
      focus_tag,
      title,
      note
    }]);

    if (error) {
      mostrarMensagem('studentPostMessage', 'Erro ao publicar no mural: ' + error.message, 'error');
      return;
    }

    studentPostFormEl.reset();
    mostrarMensagem('studentPostMessage', 'Publicado no mural com sucesso!', 'success');
    await carregarOpcoesMarcacaoMural();
    await carregarMuralPostagens();
  });
}

document.querySelectorAll('.mural-filter-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.mural-filter-btn').forEach((b) => {
      b.classList.remove('primary');
      b.classList.add('ghost');
    });
    btn.classList.remove('ghost');
    btn.classList.add('primary');
    filtroMuralAtual = btn.dataset.muralFilter || 'all';
    if (filtroMuralAtual !== 'drill') {
      filtroCompativelDrillAtual = 'all';
    }
    await carregarMuralPostagens();
  });
});