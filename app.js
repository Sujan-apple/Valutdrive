// ===================================================
//  VaultDrive – Frontend v3 (Photo-first + API)
// ===================================================
const API = 'http://localhost:3000/api';

function addEvent(id, event, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, fn);
}

// Default vehicle photos served from /images/
const DEFAULT_PHOTOS = {
    car: '/images/default_car.png',
    bike: '/images/default_bike.png',
    truck: '/images/default_truck.png',
    other: '/images/default_car.png',
};

// ── State ────────────────────────────────────────────
let vehicles = [];
let currentVid = null;   // selected vehicle id in detail view
let currentDocId = null;
let selectedColor = '#6366f1';
let activeFilter = 'all';
let deleteTargetId = null;
let newVehiclePhoto = null;  // File object for new vehicle photo
let authToken = localStorage.getItem('vaultdrive_token') || null;
let currentUser = null;
let currentAuthTab = 'login';

const DOC_TYPES = {
    insurance: { label: 'Insurance', icon: '🛡️' },
    pollution: { label: 'Pollution (PUC)', icon: '🌿' },
    rc: { label: 'RC Book', icon: '🏛️' },
    license: { label: 'Driving License', icon: '🪪' },
    fitness: { label: 'Fitness Certificate', icon: '✅' },
    tax: { label: 'Road Tax', icon: '🧾' },
    permit: { label: 'Permit', icon: '📜' },
    service: { label: 'Service Record', icon: '🔧' },
    other: { label: 'Other', icon: '📄' },
};
const VEHICLE_ICONS = { car: '🚗', bike: '🏍️', truck: '🚛', other: '🚐' };

// ===================================================
//  THEME
// ===================================================
function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('vaultdrive_theme', t);
}
function initTheme() { applyTheme(localStorage.getItem('vaultdrive_theme') || 'dark'); }
document.getElementById('themeToggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    showToast(`${next === 'light' ? '☀️ Light' : '🌙 Dark'} theme applied`, '🎨');
});

// ===================================================
//  API & UTILS
// ===================================================
async function apiFetch(url, opts = {}) {
    opts.headers = opts.headers || {};
    if (authToken) {
        opts.headers['Authorization'] = `Bearer ${authToken}`;
    }
    const res = await fetch(url, opts);
    if (res.status === 401) {
        logout();
        throw new Error('Session expired or unauthorized. Please sign in again.');
    }
    if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error || `HTTP ${res.status}`);
    }
    return res.json();
}

function showToast(msg, icon = '✅') {
    const t = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = msg;
    document.getElementById('toastIcon').textContent = icon;
    t.classList.remove('hidden'); t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.classList.add('hidden'), 350); }, 2600);
}

function setLoading(id, on, label) {
    const b = document.getElementById(id); if (!b) return;
    b.disabled = on;
    b.innerHTML = on ? `<span class="spinner"></span> Saving…` : label;
}

// Simple XSS escaper
function escHtml(s = '') {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function formatDate(d) {
    if (!d) return '—';
    return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatSize(b) {
    if (!b) return '';
    if (b < 1024) return `${b} B`;
    if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1048576).toFixed(1)} MB`;
}

function getStatus(expiry) {
    if (!expiry) return 'unknown';
    const d = (new Date(expiry + 'T00:00:00') - new Date().setHours(0, 0, 0, 0)) / 86400000;
    if (d < 0) return 'expired';
    if (d <= 30) return 'expiring';
    return 'valid';
}
function statusLabel(s) {
    return { valid: 'Valid', expiring: 'Expiring Soon', expired: 'Expired', unknown: 'No Expiry' }[s] || 'Unknown';
}
function daysLeft(expiry) {
    if (!expiry) return null;
    return Math.round((new Date(expiry + 'T00:00:00') - new Date().setHours(0, 0, 0, 0)) / 86400000);
}

// ===================================================
//  STATS
// ===================================================
function updateStats() {
    let docs = 0, exp = 0;
    vehicles.forEach(v => (v.documents || []).forEach(d => { docs++; const s = getStatus(d.expiry); if (s === 'expiring' || s === 'expired') exp++; }));
    document.getElementById('vehicleCount').textContent = vehicles.length;
    document.getElementById('docCount').textContent = docs;
    document.getElementById('expiringCount').textContent = exp;
    exp > 0 ? document.getElementById('alertBanner').classList.remove('hidden')
        : document.getElementById('alertBanner').classList.add('hidden');
}

// ===================================================
//  LOAD
// ===================================================
async function loadVehicles() {
    try {
        vehicles = await apiFetch(`${API}/vehicles`);
        renderVehicles();
    } catch (e) { showServerError(e.message); }
}

function showServerError(msg) {
    document.getElementById('vehiclesGrid').innerHTML = `
    <div class="server-error">
      <div class="server-error-icon">⚠️</div>
      <h3>Cannot connect to server</h3>
      <p>${escHtml(msg)}</p>
      <p>Make sure the server is running:<br><code>node server.js</code></p>
      <button class="btn-primary" onclick="loadVehicles()" style="margin-top:1rem">Retry</button>
    </div>`;
}

// ===================================================
//  RENDER VEHICLES
// ===================================================
function renderVehicles() {
    const q = (document.getElementById('searchInput').value || '').toLowerCase();
    const grid = document.getElementById('vehiclesGrid');
    const emp = document.getElementById('emptyState');

    const list = vehicles.filter(v => {
        const mt = activeFilter === 'all' || v.type === activeFilter;
        const ms = !q || [v.name, v.make, v.model, v.reg || ''].some(s => s.toLowerCase().includes(q));
        return mt && ms;
    });

    grid.innerHTML = '';
    if (list.length === 0) { emp.classList.remove('hidden'); }
    else { emp.classList.add('hidden'); list.forEach((v, i) => grid.appendChild(mkVehicleCard(v, i))); }
    updateStats();
}

function mkVehicleCard(v, idx) {
    const div = document.createElement('div');
    div.className = 'vehicle-card';
    div.style.animationDelay = `${idx * 0.06}s`;

    const photoSrc = v.photoPath || DEFAULT_PHOTOS[v.type] || DEFAULT_PHOTOS.car;
    const docs = v.documents || [];

    const pills = docs.slice(0, 3).map(d => {
        const s = getStatus(d.expiry);
        const t = DOC_TYPES[d.type] || DOC_TYPES.other;
        const c = (s === 'valid' || s === 'unknown') ? '' : s;
        return `<span class="doc-pill ${c}"><span class="doc-pill-dot"></span>${t.icon} ${t.label}</span>`;
    }).join('');
    const more = docs.length > 3 ? `<span class="doc-pill">+${docs.length - 3} more</span>` : '';

    div.innerHTML = `
    <div class="vc-photo">
      <div class="vc-stripe" style="background:${v.color}"></div>
      <img src="${escHtml(photoSrc)}" alt="${escHtml(v.name)}"
           onerror="this.src='${DEFAULT_PHOTOS[v.type] || DEFAULT_PHOTOS.car}'">
      <div class="vc-photo-overlay"></div>
      <div class="vc-type-badge">${VEHICLE_ICONS[v.type] || '🚗'} ${v.type.charAt(0).toUpperCase() + v.type.slice(1)}</div>
      <button class="vc-delete-btn" onclick="event.stopPropagation();confirmDeleteVehicle('${v.id}')" title="Delete">🗑</button>
      ${v.reg ? `<div class="vc-reg">${escHtml(v.reg)}</div>` : ''}
    </div>
    <div class="vc-body">
      <div class="vc-name">${escHtml(v.name)}</div>
      <div class="vc-sub">${[v.make, v.model, v.year].filter(Boolean).map(escHtml).join(' · ')}</div>
      <div class="vc-docs">
        ${pills}${more}
        ${docs.length === 0 ? '<span style="font-size:0.72rem;color:var(--text-3)">No documents yet</span>' : ''}
      </div>
      <div class="vc-footer">
        <span class="vc-doc-count"><strong>${docs.length}</strong> document${docs.length !== 1 ? 's' : ''}</span>
        <span class="vc-arrow">→</span>
      </div>
    </div>`;

    div.addEventListener('click', () => openVehicleDetail(v.id));
    return div;
}

// ===================================================
//  VEHICLE DETAIL
// ===================================================
function openVehicleDetail(id) {
    currentVid = id;
    const v = vehicles.find(x => x.id === id); if (!v) return;

    document.getElementById('mainPage').classList.add('hidden');
    const detail = document.getElementById('vehicleDetail');
    detail.classList.remove('hidden');
    window.scrollTo(0, 0);

    // Hero image
    const img = document.getElementById('vehicleHeroImg');
    img.src = v.photoPath || DEFAULT_PHOTOS[v.type] || DEFAULT_PHOTOS.car;
    img.onerror = () => { img.src = DEFAULT_PHOTOS[v.type] || DEFAULT_PHOTOS.car; };

    document.getElementById('detailIcon').textContent = VEHICLE_ICONS[v.type] || '🚗';
    document.getElementById('detailName').textContent = v.name;
    document.getElementById('detailSub').textContent = [v.make, v.model, v.year].filter(Boolean).join(' · ') || 'No details';
    document.getElementById('detailReg').textContent = v.reg || 'No registration';
    document.getElementById('detailHeader').style.borderLeft = `4px solid ${v.color}`;

    renderDocs(v);
}

function closeVehicleDetail() {
    document.getElementById('vehicleDetail').classList.add('hidden');
    document.getElementById('mainPage').classList.remove('hidden');
    currentVid = null;
}

// Vehicle photo change from detail page
addEvent('vehiclePhotoInput', 'change', async function () {
    const file = this.files[0]; if (!file || !currentVid) return;
    if (file.size > 10 * 1024 * 1024) { showToast('File too large (max 10MB)', '⚠️'); return; }
    try {
        const fd = new FormData(); fd.append('photo', file);
        const r = await apiFetch(`${API}/vehicles/${currentVid}/photo`, { method: 'POST', body: fd });
        // Update local state & hero image
        const v = vehicles.find(x => x.id === currentVid);
        if (v) v.photoPath = r.photoPath;
        const img = document.getElementById('vehicleHeroImg');
        if (img) img.src = r.photoPath + '?t=' + Date.now(); // cache bust
        renderVehicles(); // refresh cards
        showToast('Vehicle photo updated!', '📷');
    } catch (e) { showToast(`Error: ${e.message}`, '❌'); }
});

// ===================================================
//  DOCS
// ===================================================
function renderDocs(v) {
    const grid = document.getElementById('docsGrid');
    const emp = document.getElementById('emptyDocs');
    grid.innerHTML = '';
    const docs = v.documents || [];
    if (docs.length === 0) { emp.classList.remove('hidden'); return; }
    emp.classList.add('hidden');
    docs.forEach((d, i) => grid.appendChild(mkDocCard(d, i)));
}

function mkDocCard(d, idx) {
    const div = document.createElement('div');
    const status = getStatus(d.expiry);
    const type = DOC_TYPES[d.type] || DOC_TYPES.other;
    div.className = `doc-card status-${status}`;
    div.style.animationDelay = `${idx * 0.06}s`;

    const dl = daysLeft(d.expiry);
    let expiryStr = 'No expiry date set';
    if (d.expiry) {
        if (dl < 0) expiryStr = `Expired ${Math.abs(dl)} days ago`;
        else if (dl === 0) expiryStr = 'Expires today!';
        else expiryStr = `Expires ${formatDate(d.expiry)} (${dl}d)`;
    }

    div.innerHTML = `
    <div class="doc-card-header">
      <div class="doc-type-icon">${type.icon}</div>
      <div style="display:flex;align-items:center;gap:5px;">
        ${d.filePath ? '<span class="file-attached-badge">📎</span>' : ''}
        <span class="doc-status-badge ${status}">${statusLabel(status)}</span>
      </div>
    </div>
    <div class="doc-card-name">${escHtml(d.name)}</div>
    <div class="doc-card-type">${type.label}</div>
    <div class="doc-card-expiry">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="3" y="4" width="18" height="18" rx="2"/>
        <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
        <line x1="3" y1="10" x2="21" y2="10"/>
      </svg>${expiryStr}
    </div>`;
    div.addEventListener('click', () => openDocDetail(d.id));
    return div;
}

// ===================================================
//  VALIDATION
// ===================================================
function showFE(id, msg) { const e = document.getElementById('err-' + id); if (e) { e.textContent = msg; e.classList.add('visible'); } }
function clearFE(id) { const e = document.getElementById('err-' + id); if (e) { e.textContent = ''; e.classList.remove('visible'); } }
function setIE(id, on) { const e = document.getElementById(id); if (e) e.classList.toggle('input-error', on); }
function clearVErr() { ['vehicleName', 'vehicleMake', 'vehicleModel', 'vehicleYear', 'vehicleReg'].forEach(id => { clearFE(id); setIE(id, false); }); }
function clearDErr() { ['docType', 'docName', 'docIssue', 'docExpiry', 'docNumber'].forEach(id => { clearFE(id); setIE(id, false); }); }

function validateVehicle() {
    clearVErr(); let ok = true;
    const name = gv('vehicleName'), make = gv('vehicleMake'), model = gv('vehicleModel');
    const year = gv('vehicleYear'), reg = gv('vehicleReg');
    if (!name || name.length < 2) { showFE('vehicleName', name ? 'Min 2 chars' : 'Vehicle name required'); setIE('vehicleName', true); ok = false; }
    if (!make) { showFE('vehicleMake', 'Brand/Make required'); setIE('vehicleMake', true); ok = false; }
    if (!model) { showFE('vehicleModel', 'Model required'); setIE('vehicleModel', true); ok = false; }
    if (year) { const y = parseInt(year, 10); if (isNaN(y) || y < 1886 || y > new Date().getFullYear() + 1) { showFE('vehicleYear', `Year 1886–${new Date().getFullYear() + 1}`); setIE('vehicleYear', true); ok = false; } }
    if (reg && !/^[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{1,4}$/i.test(reg.replace(/\s+/g, ''))) { showFE('vehicleReg', 'e.g. KA 01 AB 1234'); setIE('vehicleReg', true); ok = false; }
    return ok;
}
function validateDoc() {
    clearDErr(); let ok = true;
    const type = gv('docType'), name = gv('docName'), issue = gv('docIssue'), expiry = gv('docExpiry'), num = gv('docNumber');
    if (!type) { showFE('docType', 'Select a type'); setIE('docType', true); ok = false; }
    if (!name || name.length < 3) { showFE('docName', name ? 'Min 3 chars' : 'Name required'); setIE('docName', true); ok = false; }
    if (issue && expiry && new Date(expiry) <= new Date(issue)) { showFE('docExpiry', 'Must be after issue date'); setIE('docExpiry', true); ok = false; }
    if (issue && new Date(issue) > new Date()) { showFE('docIssue', 'Cannot be in the future'); setIE('docIssue', true); ok = false; }
    if (num && !/^[a-zA-Z0-9\s\-\/]+$/.test(num)) { showFE('docNumber', 'Letters, numbers, spaces, hyphens only'); setIE('docNumber', true); ok = false; }
    return ok;
}
function gv(id) { const e = document.getElementById(id); return e ? e.value.trim() : ''; }

// Real-time clear
['vehicleName', 'vehicleMake', 'vehicleModel', 'vehicleYear', 'vehicleReg'].forEach(id => {
    const e = document.getElementById(id); if (e) e.addEventListener('input', () => { clearFE(id); setIE(id, false); });
});
['docType', 'docName', 'docIssue', 'docExpiry', 'docNumber'].forEach(id => {
    const e = document.getElementById(id); if (e) { e.addEventListener('input', () => { clearFE(id); setIE(id, false); }); e.addEventListener('change', () => { clearFE(id); setIE(id, false); }); }
});
function openAddVehicleModal() {
    ['vehicleName', 'vehicleMake', 'vehicleModel', 'vehicleYear', 'vehicleReg'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const typeEl = document.getElementById('vehicleType');
    if (typeEl) typeEl.value = 'car';
    clearVErr();
    newVehiclePhoto = null;
    const placeholder = document.getElementById('vpuPlaceholder');
    if (placeholder) placeholder.classList.remove('hidden');
    const preview = document.getElementById('vpuPreview');
    if (preview) { preview.classList.add('hidden'); preview.src = ''; }
    const removeBtn = document.getElementById('vpuRemove');
    if (removeBtn) removeBtn.classList.add('hidden');
    selectedColor = '#6366f1';
    document.querySelectorAll('.color-chip').forEach(c => c.classList.toggle('active', c.dataset.color === selectedColor));
    const modal = document.getElementById('addVehicleModal');
    if (modal) modal.classList.remove('hidden');
}
function closeAddVehicleModal() {
    const modal = document.getElementById('addVehicleModal');
    if (modal) modal.classList.add('hidden');
    clearVErr();
    newVehiclePhoto = null;
}

addEvent('addVehicleBtn', 'click', openAddVehicleModal);
addEvent('emptyAddBtn', 'click', openAddVehicleModal);
addEvent('closeVehicleModal', 'click', closeAddVehicleModal);
addEvent('cancelVehicleModal', 'click', closeAddVehicleModal);

// Vehicle photo upload in modal
addEvent('vehiclePhotoUpload', 'click', () => {
    const fileInput = document.getElementById('vehiclePhotoFile');
    if (fileInput) fileInput.click();
});
addEvent('vehiclePhotoFile', 'change', function () {
    const file = this.files[0]; if (!file) return;
    if (file.size > 10 * 1024 * 1024) { showToast('Max 10MB', '⚠️'); return; }
    newVehiclePhoto = file;
    const url = URL.createObjectURL(file);
    const prev = document.getElementById('vpuPreview');
    if (prev) { prev.src = url; prev.classList.remove('hidden'); }
    const placeholder = document.getElementById('vpuPlaceholder');
    if (placeholder) placeholder.classList.add('hidden');
    const removeBtn = document.getElementById('vpuRemove');
    if (removeBtn) removeBtn.classList.remove('hidden');
});
addEvent('vpuRemove', 'click', e => {
    e.stopPropagation();
    newVehiclePhoto = null;
    const fileInput = document.getElementById('vehiclePhotoFile');
    if (fileInput) fileInput.value = '';
    const prev = document.getElementById('vpuPreview');
    if (prev) prev.classList.add('hidden');
    const placeholder = document.getElementById('vpuPlaceholder');
    if (placeholder) placeholder.classList.remove('hidden');
    const removeBtn = document.getElementById('vpuRemove');
    if (removeBtn) removeBtn.classList.add('hidden');
});

document.querySelectorAll('.color-chip').forEach(chip => {
    chip.addEventListener('click', () => {
        selectedColor = chip.dataset.color;
        document.querySelectorAll('.color-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
    });
});

document.getElementById('saveVehicleBtn').addEventListener('click', async () => {
    if (!validateVehicle()) return;
    setLoading('saveVehicleBtn', true, 'Save Vehicle');
    try {
        const v = await apiFetch(`${API}/vehicles`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: gv('vehicleName'), make: gv('vehicleMake'), model: gv('vehicleModel'),
                year: gv('vehicleYear'), reg: gv('vehicleReg').toUpperCase(),
                type: document.getElementById('vehicleType').value, color: selectedColor,
            }),
        });

        // Upload photo if selected
        if (newVehiclePhoto) {
            const fd = new FormData(); fd.append('photo', newVehiclePhoto);
            const r = await apiFetch(`${API}/vehicles/${v.id}/photo`, { method: 'POST', body: fd }).catch(() => null);
            if (r) v.photoPath = r.photoPath;
        }

        vehicles.push({ ...v, documents: [] });
        closeAddVehicleModal();
        renderVehicles();
        showToast(`${v.name} added!`, '🚗');
    } catch (e) { showToast(`Error: ${e.message}`, '❌'); }
    finally { setLoading('saveVehicleBtn', false, 'Save Vehicle'); }
});

// ===================================================
//  ADD DOCUMENT MODAL
// ===================================================
let selectedDocFile = null;

function openAddDocModal() {
    ['docType', 'docName', 'docIssue', 'docExpiry', 'docNumber', 'docProvider', 'docNotes'].forEach(id => {
        const e = document.getElementById(id); if (e) e.value = '';
    });
    document.getElementById('docFile').value = '';
    document.getElementById('fileDrop').classList.remove('hidden');
    document.getElementById('filePreview').classList.add('hidden');
    document.getElementById('notesCount').textContent = '0 / 300';
    document.getElementById('notesCount').className = 'char-count';
    clearDErr(); selectedDocFile = null;
    document.getElementById('addDocModal').classList.remove('hidden');
}
function closeAddDocModal() { document.getElementById('addDocModal').classList.add('hidden'); clearDErr(); selectedDocFile = null; }

document.getElementById('addDocBtn').addEventListener('click', openAddDocModal);
document.getElementById('closeDocModal').addEventListener('click', closeAddDocModal);
document.getElementById('cancelDocModal').addEventListener('click', closeAddDocModal);

document.getElementById('docNotes').addEventListener('input', function () {
    const n = this.value.length, c = document.getElementById('notesCount');
    c.textContent = `${n} / 300`;
    c.className = 'char-count' + (n >= 300 ? ' limit' : n >= 240 ? ' warn' : '');
});
document.getElementById('docType').addEventListener('change', function () {
    const t = DOC_TYPES[this.value];
    if (t && !document.getElementById('docName').value) { document.getElementById('docName').value = t.label; clearFE('docName'); setIE('docName', false); }
    clearFE('docType'); setIE('docType', false);
});

// File upload
const fileDrop = document.getElementById('fileDrop'), fileInput = document.getElementById('docFile');
fileDrop.addEventListener('click', () => fileInput.click());
fileDrop.addEventListener('dragover', e => { e.preventDefault(); fileDrop.style.borderColor = 'var(--accent)'; });
fileDrop.addEventListener('dragleave', () => { fileDrop.style.borderColor = ''; });
fileDrop.addEventListener('drop', e => { e.preventDefault(); fileDrop.style.borderColor = ''; handleDocFile(e.dataTransfer.files[0]); });
fileInput.addEventListener('change', () => handleDocFile(fileInput.files[0]));
document.getElementById('fileRemove').addEventListener('click', () => {
    selectedDocFile = null; fileInput.value = '';
    document.getElementById('fileDrop').classList.remove('hidden');
    document.getElementById('filePreview').classList.add('hidden');
});
function handleDocFile(file) {
    if (!file) return;
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { showToast('Only PDF, JPG, PNG', '⚠️'); return; }
    if (file.size > 10 * 1024 * 1024) { showToast('Max 10MB', '⚠️'); return; }
    selectedDocFile = file;
    document.getElementById('filePreviewName').textContent = `${file.name} (${formatSize(file.size)})`;
    document.getElementById('fileDrop').classList.add('hidden');
    document.getElementById('filePreview').classList.remove('hidden');
}

document.getElementById('saveDocBtn').addEventListener('click', async () => {
    if (!validateDoc()) return;
    setLoading('saveDocBtn', true, 'Save Document');
    try {
        const fd = new FormData();
        ['docType', 'docName', 'docIssue', 'docExpiry', 'docNumber', 'docProvider', 'docNotes'].forEach(id => {
            const el = document.getElementById(id); if (el) fd.append(id.replace('doc', '').toLowerCase(), el.value.trim());
        });
        // fix field names to match backend
        fd.set('type', document.getElementById('docType').value);
        fd.set('name', document.getElementById('docName').value.trim());
        fd.set('issue', document.getElementById('docIssue').value);
        fd.set('expiry', document.getElementById('docExpiry').value);
        fd.set('number', document.getElementById('docNumber').value.trim());
        fd.set('provider', document.getElementById('docProvider').value.trim());
        fd.set('notes', document.getElementById('docNotes').value.trim());
        if (selectedDocFile) fd.append('file', selectedDocFile);
        const doc = await apiFetch(`${API}/vehicles/${currentVid}/documents`, { method: 'POST', body: fd });
        const v = vehicles.find(x => x.id === currentVid); if (v) v.documents.push(doc);
        closeAddDocModal(); renderDocs(v); renderVehicles();
        showToast(`${doc.name} saved!`, '📄');
    } catch (e) { showToast(`Error: ${e.message}`, '❌'); }
    finally { setLoading('saveDocBtn', false, 'Save Document'); }
});

// ===================================================
//  DOCUMENT DETAIL
// ===================================================
function openDocDetail(docId) {
    const v = vehicles.find(x => x.id === currentVid); if (!v) return;
    const d = v.documents.find(x => x.id === docId); if (!d) return;
    currentDocId = docId;
    const type = DOC_TYPES[d.type] || DOC_TYPES.other, status = getStatus(d.expiry);

    const setElText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setElText('ddIcon', type.icon);
    setElText('ddName', d.name);
    setElText('ddType', type.label);
    setElText('ddNumber', d.number || '—');
    setElText('ddProvider', d.provider || '—');
    setElText('ddIssue', formatDate(d.issue));
    setElText('ddExpiry', d.expiry ? `${formatDate(d.expiry)} (${statusLabel(status)})` : '—');
    
    const statusEl = document.getElementById('ddStatus');
    if (statusEl) statusEl.innerHTML = `<span class="doc-status-badge ${status}">${statusLabel(status)}</span>`;
    setElText('ddNotes', d.notes || '—');

    const fs = document.getElementById('ddFileSection');
    if (fs) {
        if (d.filePath) {
            fs.classList.remove('hidden');
            fs.innerHTML = `
          <div class="file-info-row">
            <span class="file-info-name">📎 ${escHtml(d.fileName || 'Attached file')}</span>
            <span class="file-info-size">${formatSize(d.fileSize)}</span>
          </div>
          <div class="file-action-btns">
            <button class="btn-primary" onclick="window.open('${API.replace('/api', '')}/api/documents/${currentVid}/${d.id}/view?token=' + encodeURIComponent(authToken),'_blank')">👁 View</button>
            <button class="btn-ghost"   onclick="dlFile('${API.replace('/api', '')}/api/documents/${currentVid}/${d.id}/download?token=' + encodeURIComponent(authToken),'${escHtml(d.fileName || 'document')}')">⬇ Download</button>
          </div>`;
        } else { fs.classList.add('hidden'); fs.innerHTML = ''; }
    }

    const modal = document.getElementById('docDetailModal');
    if (modal) modal.classList.remove('hidden');
}
function dlFile(url, name) {
    const a = document.createElement('a'); a.href = url; a.download = name; a.target = '_blank';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
}
function closeDocDetail() {
    const modal = document.getElementById('docDetailModal');
    if (modal) modal.classList.add('hidden');
    currentDocId = null;
}
addEvent('closeDocDetail', 'click', closeDocDetail);
addEvent('closeDocDetail2', 'click', closeDocDetail);

addEvent('deleteDocBtn', 'click', async () => {
    if (!currentDocId || !currentVid) return;
    try {
        await apiFetch(`${API}/vehicles/${currentVid}/documents/${currentDocId}`, { method: 'DELETE' });
        const v = vehicles.find(x => x.id === currentVid); if (v) v.documents = v.documents.filter(d => d.id !== currentDocId);
        closeDocDetail(); renderDocs(v); renderVehicles(); showToast('Document deleted', '🗑️');
    } catch (e) { showToast(`Error: ${e.message}`, '❌'); }
});

// ===================================================
//  DELETE VEHICLE
// ===================================================
function confirmDeleteVehicle(id) {
    deleteTargetId = id;
    const v = vehicles.find(x => x.id === id); if (!v) return;
    document.getElementById('deleteVehicleName').textContent = v.name;
    document.getElementById('deleteVehicleModal').classList.remove('hidden');
}
document.getElementById('closeDeleteModal').addEventListener('click', () => document.getElementById('deleteVehicleModal').classList.add('hidden'));
document.getElementById('cancelDeleteVehicle').addEventListener('click', () => document.getElementById('deleteVehicleModal').classList.add('hidden'));
document.getElementById('btnConfirmDeleteVehicle').addEventListener('click', async () => {
    try {
        await apiFetch(`${API}/vehicles/${deleteTargetId}`, { method: 'DELETE' });
        vehicles = vehicles.filter(v => v.id !== deleteTargetId);
        document.getElementById('deleteVehicleModal').classList.add('hidden');
        renderVehicles(); showToast('Vehicle deleted', '🗑️'); deleteTargetId = null;
        // If we're in detail view, go back
        if (currentVid === deleteTargetId) closeVehicleDetail();
    } catch (e) { showToast(`Error: ${e.message}`, '❌'); }
});

// ===================================================
//  FILTERS + SEARCH + NAV
// ===================================================
document.querySelectorAll('.filter-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        activeFilter = tab.dataset.filter;
        document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active'); renderVehicles();
    });
});
document.getElementById('searchInput').addEventListener('input', renderVehicles);
document.getElementById('backBtn').addEventListener('click', closeVehicleDetail);
document.getElementById('closeAlert').addEventListener('click', () => document.getElementById('alertBanner').classList.add('hidden'));

document.querySelectorAll('.modal-overlay').forEach(o => {
    o.addEventListener('click', e => { if (e.target === o) o.classList.add('hidden'); });
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.querySelectorAll('.modal-overlay:not(.hidden)').forEach(m => m.classList.add('hidden'));
});

// ===================================================
//  AUTHENTICATION & SESSION
// ===================================================
function hideAuthError() {
    const errEl = document.getElementById('authError');
    if (errEl) errEl.classList.add('hidden');
}

function showAuthError(msg) {
    const errEl = document.getElementById('authError');
    const msgEl = document.getElementById('authErrorMsg');
    if (errEl && msgEl) {
        msgEl.textContent = msg;
        errEl.classList.remove('hidden');
    }
}

function updateAuthUI() {
    const authContainer = document.getElementById('authContainer');
    const mainPage = document.getElementById('mainPage');
    const userProfile = document.getElementById('userProfile');
    const logoutBtn = document.getElementById('logoutBtn');
    const addVehicleBtn = document.getElementById('addVehicleBtn');
    const navUsername = document.getElementById('navUsername');

    if (authToken) {
        authContainer.classList.add('hidden');
        if (mainPage && currentVid === null) mainPage.classList.remove('hidden');
        if (userProfile) userProfile.classList.remove('hidden');
        if (logoutBtn) logoutBtn.classList.remove('hidden');
        if (addVehicleBtn) addVehicleBtn.classList.remove('hidden');
        if (navUsername && currentUser) navUsername.textContent = currentUser.username;
    } else {
        authContainer.classList.remove('hidden');
        if (mainPage) mainPage.classList.add('hidden');
        const detailPage = document.getElementById('vehicleDetail');
        if (detailPage) detailPage.classList.add('hidden');
        if (userProfile) userProfile.classList.add('hidden');
        if (logoutBtn) logoutBtn.classList.add('hidden');
        if (addVehicleBtn) addVehicleBtn.classList.add('hidden');
    }
}

async function verifySession() {
    if (!authToken) {
        updateAuthUI();
        return;
    }
    try {
        const data = await apiFetch(`${API}/auth/me`);
        currentUser = data.user;
        updateAuthUI();
        loadVehicles();
    } catch (e) {
        console.error("Session verification failed", e);
        logout();
    }
}

function logout() {
    authToken = null;
    currentUser = null;
    localStorage.removeItem('vaultdrive_token');
    document.getElementById('authPassword').value = '';
    hideAuthError();
    updateAuthUI();
    showToast('Logged out successfully', '👋');
}

// Form submit handlers
document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAuthError();
    
    const username = document.getElementById('authUsername').value.trim();
    const password = document.getElementById('authPassword').value;
    const submitBtn = document.getElementById('authSubmitBtn');
    
    if (username.length < 3) {
        showAuthError('Username must be at least 3 characters');
        return;
    }
    if (password.length < 6) {
        showAuthError('Password must be at least 6 characters');
        return;
    }
    
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.innerHTML = `<span class="spinner"></span> Working…`;
    
    try {
        const endpoint = currentAuthTab === 'login' ? 'login' : 'register';
        const response = await fetch(`${API}/auth/${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        
        const res = await response.json();
        if (!response.ok) {
            throw new Error(res.error || 'Authentication failed');
        }
        
        authToken = res.token;
        currentUser = res.user;
        localStorage.setItem('vaultdrive_token', authToken);
        document.getElementById('authPassword').value = '';
        
        showToast(currentAuthTab === 'login' ? 'Signed in!' : 'Account created!', '🔑');
        updateAuthUI();
        loadVehicles();
    } catch (err) {
        showAuthError(err.message);
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
    }
});

// Switch tabs
const tabLogin = document.getElementById('tabLogin');
const tabRegister = document.getElementById('tabRegister');
const authSubmitBtn = document.getElementById('authSubmitBtn');

tabLogin.addEventListener('click', () => {
    currentAuthTab = 'login';
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
    authSubmitBtn.textContent = 'Sign In';
    hideAuthError();
});

tabRegister.addEventListener('click', () => {
    currentAuthTab = 'register';
    tabRegister.classList.add('active');
    tabLogin.classList.remove('active');
    authSubmitBtn.textContent = 'Create Account';
    hideAuthError();
});

// Toggle password visibility
const passwordToggle = document.getElementById('passwordToggle');
passwordToggle.addEventListener('click', () => {
    const pwInput = document.getElementById('authPassword');
    if (pwInput.type === 'password') {
        pwInput.type = 'text';
        passwordToggle.textContent = '🙈';
    } else {
        pwInput.type = 'password';
        passwordToggle.textContent = '👁️';
    }
});

// Logout button bind
document.getElementById('logoutBtn').addEventListener('click', logout);

// ===================================================
//  INIT
// ===================================================
initTheme();
verifySession();
