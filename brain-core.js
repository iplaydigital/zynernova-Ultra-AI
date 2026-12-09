'use strict';

const DEFAULT_RELATIONS = Object.freeze({
  relates_to: 'เกี่ยวข้องกับ',
  part_of: 'เป็นส่วนหนึ่งของ',
  follows: 'อ่านต่อ',
  uses: 'ใช้ร่วมกับ',
  depends_on: 'ขึ้นกับ',
  requires: 'ต้องใช้ร่วมกับ',
  informs: 'ให้ข้อมูลแก่',
  protects: 'ป้องกัน',
  verifies: 'ตรวจสอบ',
  escalates_to: 'ส่งต่อให้',
  hands_off_to: 'ส่งต่องานให้',
  documents: 'บันทึกไว้ใน',
  maintains: 'ดูแลต่อเนื่องโดย',
  governs: 'กำกับดูแล',
  supports: 'สนับสนุน'
});

const DEFAULT_BRAINS = Object.freeze([
  { id: 'ultra-core', name: 'สมองกลางน้อง Ultra', role: 'router', description: 'รับโจทย์ จัดเส้นทางไปยังสมองเฉพาะทาง และสรุปคำตอบพร้อมแหล่งอ้างอิง', lobe: 'core', visibility: 'public' },
  { id: 'solar-sales', name: 'ฝ่ายขายเชิงที่ปรึกษา', role: 'specialist', description: 'ค้นหาความต้องการ อธิบายทางเลือก และส่งต่องานขายอย่างไม่กดดัน', lobe: 'sales', visibility: 'public' },
  { id: 'pv-engineering', name: 'ออกแบบระบบ PV', role: 'specialist', description: 'หลักคิดระบบ แผง อินเวอร์เตอร์ โหลด แบตเตอรี่ และการประเมินผลผลิต', lobe: 'design', visibility: 'public' },
  { id: 'installation-ops', name: 'สำรวจและติดตั้ง', role: 'specialist', description: 'สำรวจหน้างาน วางแผนติดตั้ง ทดสอบ และส่งมอบ', lobe: 'installation', visibility: 'public' },
  { id: 'safety-quality', name: 'ความปลอดภัยและคุณภาพ', role: 'guardian', description: 'คุ้มครองผู้ใช้และช่าง ยกระดับความปลอดภัยและการตรวจสอบ', lobe: 'safety', visibility: 'public' },
  { id: 'service-care', name: 'บริการหลังติดตั้ง', role: 'specialist', description: 'ติดตามผลผลิต บำรุงรักษา คัดกรองปัญหา และส่งต่อช่าง', lobe: 'service', visibility: 'public' },
  { id: 'solar-finance', name: 'ความคุ้มค่าและการเงิน', role: 'specialist', description: 'อธิบายต้นทุน ผลประหยัด และสมมติฐานโดยไม่รับประกันผลตอบแทน', lobe: 'finance', visibility: 'public' },
  { id: 'th-compliance', name: 'ข้อกำหนดและการไฟฟ้า', role: 'verifier', description: 'ชี้จุดตรวจสอบข้อกำหนด PEA/MEA อาคาร และประกาศที่อาจเปลี่ยนแปลง', lobe: 'compliance', visibility: 'public' }
]);

const THAI_SEGMENTER = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('th', { granularity: 'word' })
  : null;
const STOP_WORDS = new Set([
  'ที่', 'ของ', 'มี', 'เป็น', 'และ', 'หรือ', 'แต่', 'ให้', 'ได้', 'ไหม', 'ครับ', 'ค่ะ', 'คะ', 'ผม', 'ฉัน', 'เรา',
  'อยาก', 'ช่วย', 'หน่อย', 'ขอ', 'ใน', 'กับ', 'คือ', 'ไม่', 'ว่า', 'ยัง', 'แล้ว', 'อะไร', 'การ', 'จาก', 'ต้อง',
  'the', 'and', 'for', 'with', 'what', 'how', 'can', 'does', 'this', 'that'
]);

function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('th-TH').replace(/[\u200b\ufeff]/g, '').trim();
}

function compactPhrase(value) {
  return normalizeText(value).replace(/[^\p{L}\p{N}]/gu, '');
}

function tokenize(value) {
  const text = normalizeText(value);
  const found = text.match(/[a-z0-9_]+|[\u0e00-\u0e7f]+/gu) || [];
  if (THAI_SEGMENTER) {
    for (const part of THAI_SEGMENTER.segment(text)) {
      if (part.isWordLike) found.push(...(part.segment.match(/[\p{L}\p{N}]{2,}/gu) || []));
    }
  }
  for (const run of text.match(/[\u0e00-\u0e7f]{3,}/gu) || []) {
    const chars = [...run];
    for (let index = 0; index < chars.length - 1; index += 1) found.push(chars[index] + chars[index + 1]);
  }
  return found.filter((token) => [...token].length >= 2 && !STOP_WORDS.has(token));
}

function brainIdOf(entry) {
  return typeof entry?.brainId === 'string' && entry.brainId ? entry.brainId : 'ultra-core';
}

function visibleEntries(knowledge, includeInternal = false, brainId = '') {
  const entries = Array.isArray(knowledge?.entries) ? knowledge.entries : [];
  const brainVisibility = new Map(brainRegistry(knowledge).map((brain) => [brain.id, brain.visibility]));
  return entries.filter((entry) => entry && typeof entry === 'object' &&
    (includeInternal || (entry.visibility === 'public' && brainVisibility.get(brainIdOf(entry)) !== 'internal')) &&
    (!brainId || brainIdOf(entry) === brainId));
}

function brainRegistry(knowledge) {
  const configured = Array.isArray(knowledge?.brains) ? knowledge.brains : [];
  const list = configured.length ? configured : DEFAULT_BRAINS;
  return list.filter((brain) => brain && typeof brain === 'object' && /^[a-z0-9_-]{2,64}$/.test(String(brain.id || '')))
    .map((brain) => ({ ...brain, id: String(brain.id), name: String(brain.name || brain.id) }));
}

function rankKnowledge(entries, query, limit = 4, options = {}) {
  if (!Array.isArray(entries) || !Number.isFinite(Number(limit)) || Number(limit) <= 0) return [];
  const queryText = normalizeText(query);
  const queryPhrase = compactPhrase(queryText);
  const queryTokens = [...new Set(tokenize(queryText))];
  if (!queryPhrase) return [];

  const docs = entries.filter((entry) => entry && typeof entry === 'object' &&
    (!options.brainId || brainIdOf(entry) === options.brainId));
  const tokenized = docs.map((entry) => {
    const fields = [
      [entry.title, 3.2],
      [Array.isArray(entry.aliases) ? entry.aliases.join(' ') : '', 3],
      [Array.isArray(entry.tags) ? entry.tags.join(' ') : '', 2.7],
      [Array.isArray(entry.keywords) ? entry.keywords.join(' ') : '', 2.8],
      [entry.summary, 1.8],
      [entry.content, 1]
    ];
    const weightedTerms = new Map();
    let length = 0;
    const normalizedFields = [];
    for (const [value, weight] of fields) {
      const text = normalizeText(value);
      normalizedFields.push(text);
      const fieldTokens = tokenize(text);
      length += fieldTokens.length * weight;
      for (const token of fieldTokens) weightedTerms.set(token, (weightedTerms.get(token) || 0) + weight);
    }
    return { entry, weightedTerms, length, normalizedFields };
  });

  const documentFrequency = new Map();
  let totalLength = 0;
  for (const doc of tokenized) {
    totalLength += doc.length;
    for (const token of doc.weightedTerms.keys()) documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
  }
  const averageLength = totalLength / Math.max(tokenized.length, 1) || 1;
  const k1 = 1.35;
  const b = 0.72;

  const ranked = tokenized.map((doc, index) => {
    let score = 0;
    for (const token of queryTokens) {
      const tf = doc.weightedTerms.get(token) || 0;
      if (!tf) continue;
      const df = documentFrequency.get(token) || 0;
      const idf = Math.log(1 + (tokenized.length - df + 0.5) / (df + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.length / averageLength))));
    }

    const phrases = [
      ...(Array.isArray(doc.entry.aliases) ? doc.entry.aliases : []),
      ...(Array.isArray(doc.entry.tags) ? doc.entry.tags : []),
      ...(Array.isArray(doc.entry.keywords) ? doc.entry.keywords : []),
      doc.entry.title
    ].filter(Boolean);
    let phraseMatches = 0;
    for (const phrase of phrases) {
      const compact = compactPhrase(phrase);
      if (compact.length >= 2 && queryPhrase.includes(compact)) {
        score += compact === queryPhrase ? 12 : 7;
        phraseMatches += 1;
      } else if (compact.length >= 4 && compact.includes(queryPhrase) && queryPhrase.length >= 4) {
        score += 4;
        phraseMatches += 1;
      }
    }
    return { entry: doc.entry, score, phraseMatches, index };
  });

  return ranked.filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || right.phraseMatches - left.phraseMatches || left.index - right.index)
    .slice(0, Math.floor(Number(limit)))
    .map((item) => item.entry);
}

function buildBrainGraph(knowledge, options = {}) {
  const includeInternal = options.includeInternal === true;
  const brainId = String(options.brainId || '');
  const entries = visibleEntries(knowledge, includeInternal, brainId);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const edgeMap = new Map();
  for (const entry of entries) {
    const connections = Array.isArray(entry.connections) ? entry.connections : [];
    for (const connection of connections) {
      if (!connection || typeof connection.target !== 'string' || !byId.has(connection.target)) continue;
      if (connection.target === entry.id) continue;
      const relation = Object.hasOwn(DEFAULT_RELATIONS, connection.relation) ? connection.relation : 'relates_to';
      const key = `${entry.id}\0${relation}\0${connection.target}`;
      if (edgeMap.has(key)) continue;
      edgeMap.set(key, {
        source: entry.id,
        target: connection.target,
        relation,
        label: String(knowledge?.relations?.[relation] || DEFAULT_RELATIONS[relation]).slice(0, 80)
      });
    }
  }
  const edges = [...edgeMap.values()];
  const degree = new Map();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
  }
  const nodes = entries.map((entry) => ({
    id: entry.id,
    title: String(entry.title || entry.id),
    brainId: brainIdOf(entry),
    category: String(entry.category || 'general'),
    reviewStatus: String(entry.reviewStatus || 'needs-review'),
    visibility: entry.visibility || 'internal',
    summary: String(entry.summary || '').slice(0, 600),
    aliases: Array.isArray(entry.aliases) ? entry.aliases.slice(0, 12) : [],
    connectionsCount: degree.get(entry.id) || 0
  }));
  const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 250)));
  const limitedNodes = nodes.slice(0, limit);
  const visibleIds = new Set(limitedNodes.map((node) => node.id));
  const limitedEdges = edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target));
  return { nodes: limitedNodes, edges: limitedEdges };
}

function listBrains(knowledge, options = {}) {
  const graph = buildBrainGraph(knowledge, { includeInternal: options.includeInternal === true, limit: 500 });
  const counts = new Map();
  for (const node of graph.nodes) counts.set(node.brainId, (counts.get(node.brainId) || 0) + 1);
  const connections = new Map();
  for (const edge of graph.edges) {
    const from = graph.nodes.find((node) => node.id === edge.source)?.brainId;
    const to = graph.nodes.find((node) => node.id === edge.target)?.brainId;
    if (!from || !to || from === to) continue;
    if (!connections.has(from)) connections.set(from, new Set());
    if (!connections.has(to)) connections.set(to, new Set());
    connections.get(from).add(to);
    connections.get(to).add(from);
  }
  return brainRegistry(knowledge)
    .filter((brain) => options.includeInternal === true || brain.visibility !== 'internal')
    .map((brain) => ({
      id: brain.id,
      name: brain.name,
      role: brain.role || 'specialist',
      lobe: brain.lobe || 'general',
      description: brain.description || '',
      noteCount: counts.get(brain.id) || 0,
      connectedBrains: [...(connections.get(brain.id) || [])].sort()
    }));
}

function getBrainStats(knowledge, options = {}) {
  const graph = buildBrainGraph(knowledge, { ...options, limit: 500 });
  const brains = listBrains(knowledge, options);
  return {
    brainCount: brains.length,
    noteCount: graph.nodes.length,
    connectionCount: graph.edges.length,
    isolatedNodeCount: graph.nodes.filter((node) => node.connectionsCount === 0).length,
    averageConnectionsPerNode: graph.nodes.length ? Number((graph.edges.length * 2 / graph.nodes.length).toFixed(2)) : 0,
    lobes: Object.fromEntries(brains.map((brain) => [brain.id, brain.noteCount]))
  };
}

function traverseKnowledge(knowledge, startId, options = {}) {
  const depthLimit = Math.max(1, Math.min(4, Math.floor(Number(options.depth) || 2)));
  const resultLimit = Math.max(1, Math.min(100, Math.floor(Number(options.limit) || 30)));
  const graph = buildBrainGraph(knowledge, { includeInternal: options.includeInternal === true, brainId: options.brainId, limit: 500 });
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  if (!byId.has(startId)) return { start: startId, found: false, steps: [] };
  const adjacency = new Map();
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, []);
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, []);
    adjacency.get(edge.source).push({ ...edge, nextId: edge.target, direction: 'outgoing' });
    adjacency.get(edge.target).push({ ...edge, nextId: edge.source, direction: 'incoming' });
  }
  const seen = new Set([startId]);
  const steps = [];
  let frontier = [startId];
  for (let depth = 1; depth <= depthLimit && frontier.length && steps.length < resultLimit; depth += 1) {
    const next = [];
    for (const currentId of frontier) {
      for (const edge of adjacency.get(currentId) || []) {
        if (seen.has(edge.nextId)) continue;
        seen.add(edge.nextId);
        const node = byId.get(edge.nextId);
        steps.push({
          depth,
          from: currentId,
          relation: edge.relation,
          relationLabel: edge.label,
          direction: edge.direction,
          to: edge.nextId,
          title: node?.title || edge.nextId,
          brainId: node?.brainId || 'ultra-core'
        });
        next.push(edge.nextId);
        if (steps.length >= resultLimit) break;
      }
      if (steps.length >= resultLimit) break;
    }
    frontier = next;
  }
  return { start: startId, found: true, steps };
}

function searchConnectedKnowledge(knowledge, query, options = {}) {
  const includeInternal = options.includeInternal === true;
  const limit = Math.max(1, Math.min(20, Math.floor(Number(options.limit) || 8)));
  const selected = visibleEntries(knowledge, includeInternal, String(options.brainId || ''));
  const direct = rankKnowledge(selected, query, Math.min(6, limit), { brainId: options.brainId });
  const directScore = new Map(direct.map((entry, index) => [entry.id, Math.max(1, direct.length - index)]));
  const graph = buildBrainGraph(knowledge, { includeInternal, limit: 500 });
  const linked = new Map();
  const seedIds = new Set(direct.map((entry) => entry.id));
  for (const edge of graph.edges) {
    let otherId = '';
    let seedId = '';
    if (seedIds.has(edge.source) && !seedIds.has(edge.target)) { seedId = edge.source; otherId = edge.target; }
    else if (seedIds.has(edge.target) && !seedIds.has(edge.source)) { seedId = edge.target; otherId = edge.source; }
    if (!otherId) continue;
    const target = graph.nodes.find((node) => node.id === otherId);
    if (options.brainId && target?.brainId !== options.brainId) continue;
    const previous = linked.get(otherId);
    const candidate = { seedId, relation: edge.relation, relationLabel: edge.label, score: directScore.get(seedId) || 1 };
    if (!previous || candidate.score > previous.score) linked.set(otherId, candidate);
  }
  const directResults = direct.map((entry, index) => ({ entry, score: direct.length - index, match: 'direct', via: [] }));
  const linkedResults = [...linked.entries()].map(([id, meta]) => ({
    entry: selected.find((entry) => entry.id === id),
    score: meta.score * 0.45,
    match: 'connected',
    via: [{ id: meta.seedId, relation: meta.relation, relationLabel: meta.relationLabel }]
  })).filter((item) => item.entry);
  const seen = new Set();
  return [...directResults, ...linkedResults].filter((item) => {
    if (!item.entry || seen.has(item.entry.id)) return false;
    seen.add(item.entry.id);
    return true;
  }).slice(0, limit).map(({ entry, score, match, via }) => ({ entry, score, match, via }));
}

function connectorCatalog(basePath = '/ai') {
  const prefix = String(basePath || '').replace(/\/+$/, '');
  const url = (path) => `${prefix}${path}` || path;
  return [
    { id: 'brain-rest', name: 'REST · Brain registry', method: 'GET', path: url('/api/brain/brains'), purpose: 'รายชื่อสมองเฉพาะทางและจำนวนจุดเชื่อมต่อ', access: 'public / optional bearer token' },
    { id: 'brain-search', name: 'REST · Hybrid search', method: 'GET', path: url('/api/brain/search?q=...'), purpose: 'ค้นหาความรู้พร้อมขยายผลไปยังโน้ตที่เชื่อมโยง', access: 'public / optional bearer token' },
    { id: 'brain-graph', name: 'REST · Knowledge graph', method: 'GET', path: url('/api/brain/graph'), purpose: 'ส่งออก nodes และ relation edges สำหรับแผนภาพ/ระบบอื่น', access: 'public / optional bearer token' },
    { id: 'brain-traverse', name: 'REST · Synapse traversal', method: 'GET', path: url('/api/brain/traverse?id=...'), purpose: 'เดินความสัมพันธ์ข้ามหัวข้อและสมองเฉพาะทาง', access: 'public / optional bearer token' },
    { id: 'brain-events', name: 'SSE · Live updates', method: 'GET', path: url('/api/brain/events'), purpose: 'ติดตามเมื่อคลังความรู้ถูกอัปเดต', access: 'public events only' },
    { id: 'brain-mcp', name: 'MCP · Tool server', method: 'POST', path: url('/mcp'), purpose: 'เชื่อม AI agents ผ่าน JSON-RPC และ tools/list, tools/call', access: 'public tools / optional bearer token' },
    { id: 'assistant-chat', name: 'REST · Ultra chat', method: 'POST', path: url('/api/chat'), purpose: 'เรียกผู้ช่วยสนทนาโดยต้องส่ง consent=true', access: 'consent required' }
  ];
}

module.exports = {
  DEFAULT_BRAINS,
  DEFAULT_RELATIONS,
  brainRegistry,
  buildBrainGraph,
  connectorCatalog,
  getBrainStats,
  listBrains,
  rankKnowledge,
  searchConnectedKnowledge,
  traverseKnowledge,
  visibleEntries
};
