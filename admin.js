(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const API_BASE = new URL('../api/', document.baseURI).href;
  const loginView = $('#loginView');
  const dashboard = $('#dashboard');
  const loginMessage = $('#loginMessage');
  const toast = $('#adminToast');
  let leads = [];
  let activeLeadId = '';
  let providers = [];
  let providerPresets = [];
  let providerSettings = {};
  let skills = [];
  let brainDashboard = { brains: [], graph: { nodes: [], edges: [] }, connectors: [], stats: {} };
  let lastPresetBaseUrl = '';
  let toastTimer;

  async function api(path, options = {}) {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
    const response = await fetch(new URL(path, API_BASE), {
      credentials: 'same-origin',
      ...options,
      headers
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || `Request failed (${response.status})`);
    return payload;
  }

  function setMessage(element, message, type = '') {
    element.textContent = message;
    element.className = `form-message${type ? ` ${type}` : ''}`;
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add('show');
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2600);
  }

  function showLogin(configured) {
    loginView.hidden = false;
    dashboard.hidden = true;
    $('#logoutButton').hidden = true;
    $('#adminSetupNote').hidden = configured;
    if (!configured) {
      loginMessage.textContent = 'หลังบ้านยังไม่ได้เปิดใช้งาน';
    }
  }

  async function showDashboard() {
    loginView.hidden = true;
    dashboard.hidden = false;
    $('#logoutButton').hidden = false;
    await Promise.all([loadLeads(), loadProviders(), loadSkills(), loadSettings(), loadKnowledge(), loadBrainDashboard(), loadHealth()]);
  }

  async function checkSession() {
    try {
      const session = await api('admin/session');
      if (!session.adminConfigured) return showLogin(false);
      if (session.authenticated) return showDashboard();
      return showLogin(true);
    } catch (error) {
      showLogin(true);
      setMessage(loginMessage, error.message, 'error');
    }
  }

  async function loadHealth() {
    try {
      const health = await api('health');
      const status = $('#modelStatus');
      status.classList.toggle('ready', Boolean(health.aiConfigured));
      status.querySelector('i').setAttribute('aria-hidden', 'true');
      status.lastChild.textContent = health.aiConfigured ? ' AI พร้อมใช้งาน' : ' ยังไม่ได้ตั้งค่า AI';
    } catch (_) {
      const status = $('#modelStatus');
      status.classList.remove('ready');
      status.lastChild.textContent = ' ไม่พบ API';
    }
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'ไม่ระบุเวลา';
    return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 }).format(number) : '—';
  }

  function leadSearchText(lead) {
    return [lead.customer?.name, lead.customer?.phone, lead.customer?.location, lead.id, lead.score]
      .join(' ').toLocaleLowerCase('th-TH');
  }

  function renderLeadList() {
    const list = $('#leadList');
    const query = $('#leadSearch').value.trim().toLocaleLowerCase('th-TH');
    const filtered = leads.filter((lead) => !query || leadSearchText(lead).includes(query));
    $('#leadCount').textContent = String(filtered.length);
    list.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.padding = '38px 14px';
      empty.textContent = leads.length ? 'ไม่พบ Lead ที่ตรงกับคำค้นหา' : 'ยังไม่มี Lead ที่บันทึก';
      list.appendChild(empty);
      return;
    }

    filtered.forEach((lead) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `lead-row${lead.id === activeLeadId ? ' active' : ''}`;
      const name = document.createElement('strong');
      name.textContent = lead.customer?.name || 'ไม่ระบุชื่อ';
      const meta = document.createElement('small');
      meta.textContent = `${lead.customer?.phone || '—'} · ${formatDate(lead.createdAt)}`;
      const badge = document.createElement('span');
      badge.className = 'lead-badge';
      badge.textContent = lead.score || 'Lead';
      button.append(name, meta, badge);
      button.addEventListener('click', () => {
        activeLeadId = lead.id;
        renderLeadList();
        renderLeadDetail(lead);
      });
      list.appendChild(button);
    });
  }

  async function loadLeads() {
    const list = $('#leadList');
    list.textContent = 'กำลังโหลดรายการ…';
    try {
      const response = await api('admin/leads?limit=500');
      leads = Array.isArray(response.leads) ? response.leads : [];
      if (!leads.some((lead) => lead.id === activeLeadId)) activeLeadId = '';
      renderLeadList();
      if (activeLeadId) renderLeadDetail(leads.find((lead) => lead.id === activeLeadId));
      else {
        const detail = $('#leadDetail');
        detail.classList.add('empty-detail');
        detail.replaceChildren();
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.innerHTML = '<span>↖</span><b>เลือก Lead เพื่อดูรายละเอียด</b><p>ประวัติคำตอบ ผลประเมิน และไฟล์แนบจะแสดงที่นี่</p>';
        detail.appendChild(empty);
      }
    } catch (error) {
      list.textContent = `โหลดรายการไม่สำเร็จ: ${error.message}`;
    }
  }

  function createDetailSection(title) {
    const section = document.createElement('section');
    section.className = 'detail-section';
    const heading = document.createElement('h4');
    heading.textContent = title;
    section.appendChild(heading);
    return section;
  }

  function addDetailStat(container, label, value) {
    const card = document.createElement('div');
    card.className = 'detail-stat';
    const name = document.createElement('span');
    name.textContent = label;
    const content = document.createElement('b');
    content.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
    card.append(name, content);
    container.appendChild(card);
  }

  function addTableRow(tableBody, label, value) {
    const row = document.createElement('tr');
    const head = document.createElement('th');
    const cell = document.createElement('td');
    head.textContent = label;
    cell.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
    row.append(head, cell);
    tableBody.appendChild(row);
  }

  function renderLeadDetail(lead) {
    const detail = $('#leadDetail');
    if (!lead) return;
    detail.classList.remove('empty-detail');
    detail.replaceChildren();

    const header = document.createElement('div');
    header.className = 'detail-head';
    const identity = document.createElement('div');
    const heading = document.createElement('h3');
    heading.textContent = lead.customer?.name || 'ไม่ระบุชื่อ';
    const meta = document.createElement('p');
    meta.textContent = `${lead.id} · ${formatDate(lead.createdAt)}`;
    identity.append(heading, meta);
    const badge = document.createElement('span');
    badge.className = 'lead-badge';
    badge.textContent = lead.score || 'Lead';
    header.append(identity, badge);
    detail.appendChild(header);

    const stats = document.createElement('div');
    stats.className = 'detail-grid';
    addDetailStat(stats, 'ค่าไฟ / เดือน', `${formatNumber(lead.qualification?.monthlyBill)} บาท`);
    addDetailStat(stats, 'ระบบแนะนำ', `${formatNumber(lead.result?.size)} kW`);
    addDetailStat(stats, 'ประหยัด / เดือน', `${formatNumber(lead.result?.savings)} บาท`);
    addDetailStat(stats, 'สถานะ', lead.status || 'New');
    detail.appendChild(stats);

    const customerSection = createDetailSection('ข้อมูลติดต่อและการคัดกรอง');
    const customerTable = document.createElement('table');
    customerTable.className = 'detail-table';
    const customerBody = document.createElement('tbody');
    addTableRow(customerBody, 'โทรศัพท์', lead.customer?.phone);
    addTableRow(customerBody, 'พื้นที่', lead.customer?.location);
    addTableRow(customerBody, 'ช่วงใช้ไฟ', lead.qualification?.usage);
    addTableRow(customerBody, 'พื้นที่หลังคา', lead.qualification?.roofArea);
    addTableRow(customerBody, 'ฐานภาษี', lead.qualification?.taxBracket === undefined ? '' : `${lead.qualification.taxBracket}%`);
    addTableRow(customerBody, 'การชำระ', lead.qualification?.paymentPreference);
    addTableRow(customerBody, 'กำหนดติดตั้ง', lead.qualification?.timeline);
    customerTable.appendChild(customerBody);
    customerSection.appendChild(customerTable);
    detail.appendChild(customerSection);

    const attachments = Array.isArray(lead.attachments) ? lead.attachments : [];
    const fileSection = createDetailSection(`ไฟล์แนบ (${attachments.length})`);
    if (attachments.length) {
      attachments.forEach((file) => {
        const anchor = document.createElement('a');
        anchor.className = 'attachment-link';
        anchor.href = new URL(`admin/attachments/${encodeURIComponent(file.id)}`, API_BASE).href;
        anchor.textContent = `${file.name || 'ไฟล์แนบ'} · ${formatNumber(file.size / 1024)} KB`;
        anchor.setAttribute('download', file.name || 'attachment');
        fileSection.appendChild(anchor);
        if (file.analysis?.summary) {
          const summary = document.createElement('p');
          summary.className = 'muted';
          summary.textContent = file.analysis.summary;
          fileSection.appendChild(summary);
        }
      });
    } else {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'ไม่มีไฟล์แนบ';
      fileSection.appendChild(empty);
    }
    detail.appendChild(fileSection);

    const conversation = Array.isArray(lead.conversation) ? lead.conversation : [];
    const conversationSection = createDetailSection(`ประวัติการสนทนา (${conversation.length})`);
    const conversationList = document.createElement('div');
    conversationList.className = 'conversation-list';
    if (conversation.length) {
      conversation.forEach((message) => {
        const entry = document.createElement('div');
        entry.className = `conversation-entry ${message.role === 'assistant' ? 'assistant' : 'user'}`;
        const label = document.createElement('small');
        label.textContent = `${message.role === 'assistant' ? 'น้อง Ultra' : 'ลูกค้า'} · ${message.step || ''}`;
        const content = document.createElement('div');
        content.textContent = message.content || '';
        entry.append(label, content);
        conversationList.appendChild(entry);
      });
    } else {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'ไม่มีประวัติข้อความเพิ่มเติม';
      conversationList.appendChild(empty);
    }
    conversationSection.appendChild(conversationList);
    detail.appendChild(conversationSection);
  }

  async function loadSettings() {
    try {
      const response = await api('admin/settings');
      const settings = response.settings;
      $('#systemPrompt').value = settings.systemPrompt || '';
      const summary = $('#activeProviderSummary');
      summary.textContent = settings.activeProviderId
        ? `Provider ที่ใช้งาน: ${settings.activeProviderName} · ${settings.model} · ${settings.baseUrl}${settings.apiKeySource === 'environment' ? ' · ใช้ API key จาก Environment' : ''}`
        : `ยังไม่ได้เลือก Provider เฉพาะ${settings.apiKeyConfigured ? ' · ใช้การตั้งค่า AI เดิมหรือ Environment' : ' · AI ยังไม่มี API key ที่ตั้งค่าไว้'}`;
    } catch (error) {
      setMessage($('#settingsMessage'), error.message, 'error');
    }
  }

  function getProviderLabel(type) {
    return providerPresets.find((preset) => preset.type === type)?.label || type || 'Custom';
  }

  function createProviderButton(label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `button ${className}`;
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
  }

  function renderProviders() {
    const list = $('#providerList');
    list.replaceChildren();
    if (!providers.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state provider-empty';
      empty.textContent = 'ยังไม่มี Provider ที่บันทึกไว้ เพิ่ม Provider เพื่อเลือก Model และเชื่อมต่อ API';
      list.appendChild(empty);
    }

    providers.forEach((provider) => {
      const card = document.createElement('article');
      card.className = `provider-card${provider.active ? ' active' : ''}`;
      const heading = document.createElement('div');
      heading.className = 'provider-card-heading';
      const identity = document.createElement('div');
      const name = document.createElement('h3');
      name.textContent = provider.name;
      const type = document.createElement('p');
      type.className = 'muted';
      type.textContent = getProviderLabel(provider.type);
      identity.append(name, type);
      const badge = document.createElement('span');
      badge.className = `provider-badge${provider.active ? ' selected' : ''}`;
      badge.textContent = provider.active ? 'กำลังใช้งาน' : 'ไม่ได้เลือก';
      heading.append(identity, badge);

      const details = document.createElement('div');
      details.className = 'provider-details';
      [
        ['Model', provider.model],
        ['Base URL', provider.baseUrl],
        ['API key', provider.apiKeyConfigured ? `${provider.apiKeySource === 'environment' ? 'Environment' : 'ตั้งค่าแล้ว'}${provider.apiKeyLast4 ? ` · ลงท้าย ${provider.apiKeyLast4}` : ''}` : 'ยังไม่ได้ตั้งค่า']
      ].forEach(([label, value]) => {
        const item = document.createElement('div');
        const caption = document.createElement('small');
        caption.textContent = label;
        const content = document.createElement('span');
        content.textContent = value || '—';
        item.append(caption, content);
        details.appendChild(item);
      });

      const actions = document.createElement('div');
      actions.className = 'provider-actions';
      if (!provider.active) {
        actions.appendChild(createProviderButton('ใช้ Provider นี้', 'button-primary', () => activateProvider(provider.id)));
      }
      const testStatus = document.createElement('span');
      testStatus.className = 'provider-test-status';
      testStatus.setAttribute('role', 'status');
      const testButton = createProviderButton('ทดสอบ', 'button-subtle', () => testProvider(provider.id, testStatus));
      testButton.disabled = !provider.apiKeyConfigured;
      if (!provider.apiKeyConfigured) testButton.title = 'ตั้งค่า API key ก่อนทดสอบ';
      actions.append(testButton, testStatus);
      actions.appendChild(createProviderButton('แก้ไข', 'button-subtle', () => editProvider(provider)));
      actions.appendChild(createProviderButton('ลบ', 'button-danger', () => deleteProvider(provider)));
      card.append(heading, details, actions);
      list.appendChild(card);
    });
  }

  async function loadProviders() {
    try {
      const response = await api('admin/providers');
      providers = Array.isArray(response.providers) ? response.providers : [];
      providerPresets = Array.isArray(response.presets) ? response.presets : [];
      providerSettings = response;
      const notice = $('#providerEnvironmentNotice');
      const overrides = [];
      if (response.apiKeyEnvironmentOverride) overrides.push('API key');
      if (response.modelEnvironmentOverride) overrides.push('Model');
      if (response.baseUrlEnvironmentOverride) overrides.push('Base URL');
      notice.hidden = overrides.length === 0;
      notice.textContent = overrides.length
        ? `ค่าจาก Environment (${overrides.join(', ')}) มีลำดับความสำคัญสูงกว่าค่าของ Provider ที่เลือก`
        : '';
      $('#providerApiKey').disabled = Boolean(response.apiKeyEnvironmentOverride || !response.keyManagementAvailable);
      $('#providerKeyStatus').textContent = response.apiKeyEnvironmentOverride
        ? 'API key ถูกกำหนดจาก Environment; แก้ไขจากหน้าเว็บไม่ได้'
        : response.keyManagementAvailable ? 'กรอก key เพื่อเพิ่มหรือเปลี่ยน key ที่เก็บไว้อย่างปลอดภัย' : 'ต้องตั้งค่า APP_SECRET อย่างน้อย 24 ตัวอักษรก่อนจัดเก็บ API key';
      renderProviders();
    } catch (error) {
      setMessage($('#providerMessage'), error.message, 'error');
    }
  }

  function resetProviderForm() {
    $('#providerForm').reset();
    $('#providerId').value = '';
    $('#providerFormHeading').textContent = 'เพิ่ม Provider';
    $('#providerForm').hidden = true;
    $('#testProvider').hidden = true;
    $('#clearProviderKeyRow').hidden = true;
    $('#providerApiKey').disabled = Boolean(providerSettings.apiKeyEnvironmentOverride || !providerSettings.keyManagementAvailable);
    setMessage($('#providerMessage'), '');
  }

  function openNewProviderForm() {
    resetProviderForm();
    $('#providerForm').hidden = false;
    $('#providerType').value = 'openai';
    const preset = providerPresets.find((item) => item.type === 'openai');
    $('#providerBaseUrl').value = preset?.baseUrl || '';
    lastPresetBaseUrl = preset?.baseUrl || '';
    $('#providerFormHeading').textContent = 'เพิ่ม Provider';
    $('#providerForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#providerName').focus();
  }

  function editProvider(provider) {
    resetProviderForm();
    $('#providerForm').hidden = false;
    $('#providerId').value = provider.id;
    $('#providerName').value = provider.name;
    $('#providerType').value = provider.type;
    $('#providerBaseUrl').value = provider.baseUrl;
    $('#providerModel').value = provider.model;
    $('#providerFormHeading').textContent = `แก้ไข ${provider.name}`;
    $('#providerKeyStatus').textContent = provider.apiKeyConfigured
      ? `${provider.apiKeySource === 'environment' ? 'ใช้ API key จาก Environment' : `ตั้งค่า key แล้ว${provider.apiKeyLast4 ? ` (ลงท้าย ${provider.apiKeyLast4})` : ''}`} · กรอกค่าใหม่เพื่อเปลี่ยน`
      : 'ยังไม่ได้ตั้งค่า API key';
    $('#clearProviderKeyRow').hidden = !provider.apiKeyConfigured || provider.apiKeySource === 'environment';
    $('#testProvider').hidden = false;
    lastPresetBaseUrl = providerPresets.find((item) => item.type === provider.type)?.baseUrl || '';
    $('#providerForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function activateProvider(providerId) {
    try {
      await api('admin/providers/active', { method: 'PUT', body: JSON.stringify({ providerId }) });
      await Promise.all([loadProviders(), loadSettings(), loadHealth()]);
      showToast('เปลี่ยน Provider ที่ใช้งานแล้ว');
    } catch (error) {
      showToast(error.message);
    }
  }

  async function testProvider(providerId, statusElement = $('#providerMessage')) {
    setMessage(statusElement, 'กำลังทดสอบการเชื่อมต่อ…');
    try {
      const result = await api(`admin/providers/${encodeURIComponent(providerId)}/test`, { method: 'POST', body: '{}' });
      setMessage(statusElement, result.message || 'เชื่อมต่อสำเร็จ', 'success');
    } catch (error) {
      setMessage(statusElement, error.message, 'error');
    }
  }

  async function deleteProvider(provider) {
    if (!window.confirm(`ต้องการลบ Provider “${provider.name}” หรือไม่?`)) return;
    try {
      await api(`admin/providers/${encodeURIComponent(provider.id)}`, { method: 'DELETE' });
      await Promise.all([loadProviders(), loadSettings(), loadHealth()]);
      showToast('ลบ Provider แล้ว');
    } catch (error) {
      showToast(error.message);
    }
  }

  function makeSkillField(labelText, name, value, options = {}) {
    const label = document.createElement('label');
    label.textContent = labelText;
    const control = options.multiline ? document.createElement('textarea') : document.createElement('input');
    control.name = name;
    control.value = value || '';
    control.maxLength = options.maxLength;
    if (options.multiline) control.rows = 4;
    label.appendChild(control);
    return label;
  }

  function createSkillCard(skill) {
    const card = document.createElement('article');
    card.className = 'skill-card';
    const heading = document.createElement('div');
    heading.className = 'skill-card-heading';
    const enabledLabel = document.createElement('label');
    enabledLabel.className = 'checkbox-row skill-enabled';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.name = 'enabled';
    enabled.checked = Boolean(skill.enabled);
    enabledLabel.append(enabled, document.createTextNode('เปิดใช้ Skill นี้'));
    const remove = createProviderButton('ลบ Skill', 'button-danger', () => card.remove());
    heading.append(enabledLabel, remove);
    const fields = document.createElement('div');
    fields.className = 'skill-fields';
    fields.append(
      makeSkillField('Skill ID', 'id', skill.id, { maxLength: 80 }),
      makeSkillField('ชื่อ Skill', 'name', skill.name, { maxLength: 120 }),
      makeSkillField('คำอธิบาย', 'description', skill.description, { maxLength: 400 }),
      makeSkillField('Instructions', 'instructions', skill.instructions, { maxLength: 3000, multiline: true })
    );
    card.append(heading, fields);
    return card;
  }

  function renderSkills() {
    const list = $('#skillList');
    list.replaceChildren();
    if (!skills.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state provider-empty';
      empty.textContent = 'ยังไม่มี Skill เพิ่มรายการเพื่อกำหนดคำแนะนำให้ผู้ช่วย AI';
      list.appendChild(empty);
      return;
    }
    skills.forEach((skill) => list.appendChild(createSkillCard(skill)));
  }

  async function loadSkills() {
    try {
      const response = await api('admin/skills');
      skills = Array.isArray(response.skills) ? response.skills : [];
      renderSkills();
    } catch (error) {
      setMessage($('#skillsMessage'), error.message, 'error');
    }
  }

  function collectSkills() {
    return [...document.querySelectorAll('.skill-card')].map((card) => ({
      id: card.querySelector('[name="id"]').value.trim(),
      name: card.querySelector('[name="name"]').value.trim(),
      description: card.querySelector('[name="description"]').value.trim(),
      instructions: card.querySelector('[name="instructions"]').value.trim(),
      enabled: card.querySelector('[name="enabled"]').checked
    }));
  }

  function addBrainStat(label, value, icon) {
    const card = document.createElement('article');
    card.className = 'brain-stat-card';
    const mark = document.createElement('span');
    mark.className = 'brain-stat-mark';
    mark.textContent = icon;
    const number = document.createElement('b');
    number.textContent = new Intl.NumberFormat('th-TH').format(Number(value) || 0);
    const caption = document.createElement('small');
    caption.textContent = label;
    card.append(mark, number, caption);
    return card;
  }

  function renderBrainStats() {
    const stats = $('#brainStats');
    stats.replaceChildren(
      addBrainStat('สมองเฉพาะทาง', brainDashboard.stats.brainCount, '◈'),
      addBrainStat('โน้ตความรู้', brainDashboard.stats.noteCount, '⌘'),
      addBrainStat('จุดเชื่อมโยง', brainDashboard.stats.connectionCount, '↔'),
      addBrainStat('โน้ตโดดเดี่ยว', brainDashboard.stats.isolatedNodeCount, '◎')
    );
  }

  function renderBrainMap() {
    const svg = $('#brainMap');
    const brains = brainDashboard.brains;
    svg.replaceChildren();
    if (!brains.length) return;
    const center = { x: 430, y: 252 };
    const radius = 185;
    const positions = new Map();
    const coreIndex = brains.findIndex((brain) => brain.id === 'ultra-core');
    const ordered = coreIndex >= 0
      ? [brains[coreIndex], ...brains.filter((brain) => brain.id !== 'ultra-core')]
      : brains;
    ordered.forEach((brain, index) => {
      if (index === 0 && brain.id === 'ultra-core') positions.set(brain.id, center);
      else {
        const ringIndex = brain.id === 'ultra-core' ? index : index - (coreIndex >= 0 ? 1 : 0);
        const ringCount = Math.max(ordered.length - (coreIndex >= 0 ? 1 : 0), 1);
        const angle = -Math.PI / 2 + (ringIndex * 2 * Math.PI / ringCount);
        positions.set(brain.id, { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
      }
    });
    const names = new Map(brains.map((brain) => [brain.id, brain.name]));
    const edgeCounts = new Map();
    brainDashboard.graph.edges.forEach((edge) => {
      const source = brainDashboard.graph.nodes.find((node) => node.id === edge.source)?.brainId;
      const target = brainDashboard.graph.nodes.find((node) => node.id === edge.target)?.brainId;
      if (!source || !target || source === target) return;
      const [first, second] = [source, target].sort();
      const key = `${first}:${second}`;
      edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
    });
    edgeCounts.forEach((count, key) => {
      const [first, second] = key.split(':');
      const a = positions.get(first);
      const b = positions.get(second);
      if (!a || !b) return;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(a.x));
      line.setAttribute('y1', String(a.y));
      line.setAttribute('x2', String(b.x));
      line.setAttribute('y2', String(b.y));
      line.setAttribute('stroke-width', String(Math.min(7, 1 + Math.log2(count + 1))));
      line.setAttribute('class', 'brain-map-edge');
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = `${names.get(first)} ↔ ${names.get(second)} · ${count} จุดเชื่อม`;
      line.appendChild(title);
      svg.appendChild(line);
    });

    const palette = ['#2339ba', '#7c3aed', '#007f74', '#be5a15', '#b93864', '#526b16', '#a33b30', '#2265a1'];
    ordered.forEach((brain, index) => {
      const position = positions.get(brain.id);
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.setAttribute('class', `brain-map-node${brain.id === 'ultra-core' ? ' core' : ''}`);
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `${brain.name}, ${brain.noteCount} โน้ต`);
      group.addEventListener('click', () => selectBrain(brain.id));
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectBrain(brain.id); }
      });
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', String(position.x));
      circle.setAttribute('cy', String(position.y));
      circle.setAttribute('r', brain.id === 'ultra-core' ? '37' : '31');
      circle.setAttribute('fill', palette[index % palette.length]);
      const nodeTitle = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      nodeTitle.textContent = `${brain.name} · ${brain.noteCount} โน้ต · เชื่อมกับ ${brain.connectedBrains.length} สมอง`;
      circle.appendChild(nodeTitle);
      const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', String(position.x));
      label.setAttribute('y', String(position.y + (brain.id === 'ultra-core' ? 54 : 47)));
      label.setAttribute('text-anchor', 'middle');
      label.textContent = brain.name.replace('สมองกลาง', '').replace('สมอง', '').slice(0, 18);
      const noteCount = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      noteCount.setAttribute('x', String(position.x));
      noteCount.setAttribute('y', String(position.y + 4));
      noteCount.setAttribute('text-anchor', 'middle');
      noteCount.setAttribute('class', 'brain-map-count');
      noteCount.textContent = String(brain.noteCount);
      group.append(circle, noteCount, label);
      svg.appendChild(group);
    });
  }

  function renderBrainCards() {
    const container = $('#brainCards');
    const scope = $('#brainSearchScope');
    const selected = scope.value;
    scope.replaceChildren();
    const allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = 'ทุกสมอง';
    scope.appendChild(allOption);
    brainDashboard.brains.forEach((brain) => {
      const option = document.createElement('option');
      option.value = brain.id;
      option.textContent = brain.name;
      scope.appendChild(option);
    });
    scope.value = brainDashboard.brains.some((brain) => brain.id === selected) ? selected : '';
    container.replaceChildren();
    brainDashboard.brains.forEach((brain) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `brain-card${scope.value === brain.id ? ' selected' : ''}`;
      card.addEventListener('click', () => selectBrain(scope.value === brain.id ? '' : brain.id));
      const name = document.createElement('strong');
      name.textContent = brain.name;
      const meta = document.createElement('small');
      meta.textContent = `${brain.noteCount} โน้ต · เชื่อม ${brain.connectedBrains.length} สมอง`;
      const description = document.createElement('span');
      description.textContent = brain.description;
      const links = document.createElement('small');
      links.className = 'brain-card-links';
      links.textContent = brain.connectedBrains.map((id) => brainDashboard.brains.find((item) => item.id === id)?.name.replace('สมองกลาง', '').replace('สมอง', '') || id).join(' · ') || 'ยังไม่มีสมองที่เชื่อม';
      card.append(name, meta, description, links);
      container.appendChild(card);
    });
  }

  function renderBrainConnectors() {
    const list = $('#brainConnectors');
    list.replaceChildren();
    brainDashboard.connectors.forEach((connector) => {
      const card = document.createElement('article');
      card.className = 'brain-connector-card';
      const header = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = connector.name;
      const method = document.createElement('span');
      method.className = 'connector-method';
      method.textContent = connector.method;
      header.append(name, method);
      const path = document.createElement('code');
      path.textContent = connector.path;
      const purpose = document.createElement('p');
      purpose.textContent = connector.purpose;
      const access = document.createElement('small');
      access.textContent = `การเข้าถึง: ${connector.access}`;
      card.append(header, path, purpose, access);
      list.appendChild(card);
    });
    const mcpPath = brainDashboard.connectors.find((connector) => connector.id === 'brain-mcp')?.path || '/mcp';
    $('#brainMcpAddress').textContent = new URL(mcpPath, window.location.origin).href;
  }

  function renderBrainSearchResults(results, label = '') {
    const container = $('#brainSearchResults');
    container.replaceChildren();
    const summary = document.createElement('p');
    summary.className = 'brain-result-summary';
    summary.textContent = label || `พบ ${results.length} หัวข้อความรู้`;
    container.appendChild(summary);
    if (!results.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state provider-empty';
      empty.textContent = 'ไม่พบหัวข้อที่ตรงกัน ลองใช้คำค้นอื่นหรือเลือกทุกสมอง';
      container.appendChild(empty);
      return;
    }
    results.forEach((result) => {
      const card = document.createElement('article');
      card.className = 'brain-result-card';
      const heading = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = result.title;
      const brain = brainDashboard.brains.find((item) => item.id === result.brainId);
      const meta = document.createElement('small');
      meta.textContent = `${brain?.name || result.brainId} · ${result.category || 'general'} · ${result.reviewStatus || ''}`;
      heading.append(title, meta);
      const summaryText = document.createElement('p');
      summaryText.textContent = result.summary || '';
      const relationship = document.createElement('p');
      relationship.className = 'brain-result-relationship';
      if (result.via?.length) {
        const via = result.via.map((path) => {
          const source = brainDashboard.graph.nodes.find((node) => node.id === path.id)?.title || path.id;
          return `เชื่อมจาก “${source}” · ${path.relationLabel || path.relation}`;
        });
        relationship.textContent = via.join(' | ');
      } else {
        relationship.textContent = `${result.connections?.length ?? result.connectionsCount ?? 0} จุดเชื่อมจากหัวข้อนี้`;
      }
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'button button-subtle';
      action.textContent = 'เดินดูเส้นเชื่อม';
      action.addEventListener('click', async () => {
        try {
          const traverse = await api(`brain/traverse?id=${encodeURIComponent(result.id)}&depth=2&limit=10`);
          relationship.textContent = traverse.steps.length
            ? traverse.steps.map((step) => `${'·'.repeat(step.depth)} ${step.relationLabel} → ${step.title} (${step.brainId})`).join(' | ')
            : 'หัวข้อนี้ยังไม่มีเส้นเชื่อมในกราฟ';
        } catch (error) { relationship.textContent = error.message; }
      });
      card.append(heading, summaryText, relationship, action);
      container.appendChild(card);
    });
  }

  async function runBrainSearch() {
    const query = $('#brainSearchQuery').value.trim();
    const brainId = $('#brainSearchScope').value;
    const suffix = brainId ? `&brainId=${encodeURIComponent(brainId)}` : '';
    try {
      if (query) {
        const response = await api(`brain/search?q=${encodeURIComponent(query)}&limit=12${suffix}`);
        renderBrainSearchResults(response.results, `“${query}” · ${response.results.length} หัวข้อ (รวมจุดเชื่อม)`);
      } else {
        const response = await api(`brain/graph?limit=250${brainId ? `&brainId=${encodeURIComponent(brainId)}` : ''}`);
        renderBrainSearchResults(response.nodes, `${response.nodes.length} หัวข้อ · ${response.edges.length} เส้นเชื่อม`);
      }
    } catch (error) { renderBrainSearchResults([], error.message); }
  }

  function selectBrain(brainId) {
    $('#brainSearchScope').value = brainId;
    renderBrainCards();
    runBrainSearch();
  }

  async function loadBrainDashboard() {
    try {
      const [brainResponse, stats, graph, connectors] = await Promise.all([
        api('brain/brains'), api('brain/stats'), api('brain/graph?limit=250'), api('brain/connectors')
      ]);
      brainDashboard = {
        brains: Array.isArray(brainResponse.brains) ? brainResponse.brains : [],
        stats,
        graph,
        connectors: Array.isArray(connectors.connectors) ? connectors.connectors : []
      };
      renderBrainStats();
      renderBrainMap();
      renderBrainCards();
      renderBrainConnectors();
      await runBrainSearch();
    } catch (error) {
      renderBrainSearchResults([], error.message);
    }
  }

  async function loadKnowledge() {
    try {
      const response = await api('admin/knowledge');
      $('#knowledgeEditor').value = JSON.stringify(response.knowledge, null, 2);
    } catch (error) {
      setMessage($('#knowledgeMessage'), error.message, 'error');
    }
  }

  function activatePanel(panelId) {
    document.querySelectorAll('.nav-item').forEach((button) => {
      button.classList.toggle('active', button.dataset.panel === panelId);
    });
    document.querySelectorAll('.panel').forEach((panel) => {
      const active = panel.id === panelId;
      panel.classList.toggle('active', active);
      panel.hidden = !active;
    });
  }

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const passwordInput = $('#loginPassword');
    setMessage(loginMessage, 'กำลังตรวจสอบ…');
    try {
      await api('admin/login', { method: 'POST', body: JSON.stringify({ password: passwordInput.value }) });
      passwordInput.value = '';
      setMessage(loginMessage, '');
      await showDashboard();
    } catch (error) {
      setMessage(loginMessage, error.message, 'error');
      passwordInput.select();
    }
  });

  $('#logoutButton').addEventListener('click', async () => {
    try { await api('admin/logout', { method: 'POST', body: '{}' }); } catch (_) { /* session may have expired */ }
    showLogin(true);
    showToast('ออกจากระบบแล้ว');
  });

  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => activatePanel(button.dataset.panel));
  });
  $('#refreshLeads').addEventListener('click', loadLeads);
  $('#leadSearch').addEventListener('input', renderLeadList);
  $('#refreshBrain').addEventListener('click', loadBrainDashboard);
  $('#brainSearchForm').addEventListener('submit', (event) => {
    event.preventDefault();
    runBrainSearch();
  });
  $('#brainSearchScope').addEventListener('change', () => {
    renderBrainCards();
    runBrainSearch();
  });
  $('#copyBrainMcp').addEventListener('click', async () => {
    const address = $('#brainMcpAddress').textContent;
    try {
      await navigator.clipboard.writeText(address);
      showToast('คัดลอก MCP URL แล้ว');
    } catch (_) {
      window.prompt('คัดลอก MCP URL', address);
    }
  });

  $('#addProvider').addEventListener('click', openNewProviderForm);
  $('#cancelProvider').addEventListener('click', resetProviderForm);
  $('#providerType').addEventListener('change', () => {
    const current = $('#providerBaseUrl').value.trim();
    const preset = providerPresets.find((item) => item.type === $('#providerType').value);
    if (preset && (!current || current === lastPresetBaseUrl)) $('#providerBaseUrl').value = preset.baseUrl;
    lastPresetBaseUrl = preset?.baseUrl || '';
  });
  $('#providerForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = $('#providerMessage');
    setMessage(message, 'กำลังบันทึก Provider…');
    const providerId = $('#providerId').value;
    try {
      await api(providerId ? `admin/providers/${encodeURIComponent(providerId)}` : 'admin/providers', {
        method: providerId ? 'PUT' : 'POST',
        body: JSON.stringify({
          name: $('#providerName').value.trim(),
          type: $('#providerType').value,
          baseUrl: $('#providerBaseUrl').value.trim(),
          model: $('#providerModel').value.trim(),
          apiKey: $('#providerApiKey').value,
          clearApiKey: $('#clearProviderApiKey').checked
        })
      });
      resetProviderForm();
      await Promise.all([loadProviders(), loadSettings(), loadHealth()]);
      showToast('บันทึก Provider แล้ว');
    } catch (error) {
      setMessage(message, error.message, 'error');
    }
  });
  $('#testProvider').addEventListener('click', () => {
    const providerId = $('#providerId').value;
    if (providerId) testProvider(providerId);
  });

  $('#addSkill').addEventListener('click', () => {
    const uniqueId = `skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    $('#skillList').appendChild(createSkillCard({ id: uniqueId, name: '', description: '', instructions: '', enabled: false }));
  });
  $('#saveSkills').addEventListener('click', async () => {
    const message = $('#skillsMessage');
    setMessage(message, 'กำลังบันทึก Skills…');
    try {
      const response = await api('admin/skills', {
        method: 'PUT',
        body: JSON.stringify({ skills: collectSkills() })
      });
      skills = response.skills;
      renderSkills();
      setMessage(message, 'บันทึก Skills แล้ว', 'success');
      showToast('บันทึก Skills แล้ว');
    } catch (error) {
      setMessage(message, error.message, 'error');
    }
  });

  $('#settingsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = $('#settingsMessage');
    setMessage(message, 'กำลังบันทึก…');
    try {
      await api('admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ systemPrompt: $('#systemPrompt').value })
      });
      setMessage(message, 'System Prompt ถูกบันทึกแล้ว', 'success');
      showToast('บันทึกการตั้งค่าแล้ว');
    } catch (error) {
      setMessage(message, error.message, 'error');
    }
  });

  $('#saveKnowledge').addEventListener('click', async () => {
    const message = $('#knowledgeMessage');
    setMessage(message, 'กำลังตรวจสอบ JSON…');
    try {
      const knowledge = JSON.parse($('#knowledgeEditor').value);
      const response = await api('admin/knowledge', {
        method: 'PUT',
        body: JSON.stringify({ entries: knowledge.entries, brains: knowledge.brains, relations: knowledge.relations })
      });
      $('#knowledgeEditor').value = JSON.stringify(response.knowledge, null, 2);
      setMessage(message, 'บันทึกคลังความรู้แล้ว', 'success');
      showToast('บันทึกคลังความรู้แล้ว');
    } catch (error) {
      setMessage(message, error instanceof SyntaxError ? 'JSON ไม่ถูกต้อง กรุณาตรวจสอบวงเล็บและเครื่องหมายคำพูด' : error.message, 'error');
    }
  });

  checkSession();
})();
