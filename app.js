console.log('KL\'s Watch Cabinet PWA loaded');

let watches = [];
let sortedWatches = [];
let currentImageIndex = 0;
let currentImages = [];
let editingWatchId = null;
let currentWatchId = null;
let sortField = 'brandModel'; 
let sortOrder = 'asc';
let activeFilters = {
    brand: '',
    battery: '',
    module: '',
    material: '',
    movement: '',
    location: '',
    status: ''
};
let searchQuery = '';
let lastDeletedWatch = null;
let undoTimer = null;

// Escape user/imported text before injecting into innerHTML.
function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Only http/https URLs become clickable links.
function safeHttpUrl(value) {
    try {
        const u = new URL(String(value || '').trim());
        return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
    } catch (e) {
        return '';
    }
}

function parseMoney(value) {
    const n = parseFloat(String(value == null ? '' : value).replace(/[^0-9.-]+/g, ''));
    return isNaN(n) ? 0 : n;
}

// Local inline placeholder (works offline, no external request).
const PLACEHOLDER_IMG = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">' +
    '<rect width="400" height="300" fill="#1a1a2e"/>' +
    '<text x="200" y="155" fill="#C1A981" font-family="sans-serif" font-size="22" text-anchor="middle">No Image</text></svg>');

const DB_NAME = 'KLWatchCabinetDB';
const DB_VERSION = 1;
const STORE_NAME = 'watches';

let db = null;

// --- EXCHANGE RATE LOGIC ---
let rateCache = {}; // per currency: { JPY: { rate, timestamp }, ... }
const CACHE_DURATION = 3600000; // 1 hour

async function getExchangeRate(currency) {
    if (currency === 'HKD') return 1;
    
    const now = Date.now();
    const cached = rateCache[currency];
    if (cached && (now - cached.timestamp) < CACHE_DURATION) {
        return cached.rate;
    }

    try {
        const response = await fetch(`https://api.exchangerate-api.com/v4/latest/${encodeURIComponent(currency)}`);
        const data = await response.json();
        const rate = data && data.rates ? data.rates['HKD'] : null;
        if (rate) rateCache[currency] = { rate: rate, timestamp: now };
        return rate || null;
    } catch (error) {
        console.error('Error fetching exchange rate:', error);
        return null;
    }
}

async function calculateFinalPrice() {
    const priceInput = document.getElementById('price').value;
    const shippingInput = document.getElementById('shippingFees');
    const shipping = shippingInput ? parseMoney(shippingInput.value) : 0;
    let currency = document.getElementById('currency').value;
    if (currency === 'other') {
        currency = document.getElementById('currencyOther').value.trim().toUpperCase();
    }
    const finalPriceField = document.getElementById('finalPriceHKD');
    const rateInfo = document.getElementById('rateInfo');

    if (!finalPriceField) return; // Safety check

    const cleanPrice = parseFloat(priceInput.replace(/[^0-9.-]+/g, ""));
    
    if (isNaN(cleanPrice) || !currency) {
        finalPriceField.value = '';
        if(rateInfo) rateInfo.textContent = '';
        return;
    }

    if (currency === 'HKD') {
        finalPriceField.value = (cleanPrice + shipping).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
        if(rateInfo) rateInfo.textContent = shipping ? 'Price + shipping/fees, no conversion needed' : 'No conversion needed';
        return;
    }

    if(rateInfo) rateInfo.textContent = 'Fetching rate...';
    const rate = await getExchangeRate(currency);

    if (rate) {
        const finalPrice = (cleanPrice + shipping) * rate;
        finalPriceField.value = finalPrice.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
        if(rateInfo) rateInfo.textContent = `Rate: 1 ${currency} = ${rate.toFixed(4)} HKD` + (shipping ? ' (incl. shipping/fees)' : '');
    } else {
        finalPriceField.value = 'Error';
        if(rateInfo) rateInfo.textContent = 'Could not fetch rate';
    }
}
// ---------------------------

// Initialize IndexedDB
function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            db = request.result;
            console.log('Database opened');
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const database = event.target.result;
            if (!database.objectStoreNames.contains(STORE_NAME)) {
                database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                console.log('Database created');
            }
        };
    });
}

// Load all watches
async function loadWatches() {
    if (!db) await initDB();
    
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.getAll();

        request.onsuccess = () => {
            watches = request.result || [];
            console.log('Loaded', watches.length, 'watches');
            resolve(watches);
        };
        request.onerror = () => reject(request.error);
    });
}

// Save watch
async function saveWatch(watch) {
    if (!db) await initDB();
    
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        
        let request;
        if (watch.id) {
            request = store.put(watch);
        } else {
            watch.savedDate = new Date().toLocaleDateString();
            request = store.add(watch);
        }

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Delete watch
async function deleteWatch(id) {
    if (!db) await initDB();
    
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.delete(id);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// Get watch by ID
async function getWatch(id) {
    if (!db) await initDB();
    
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(id);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Resize/compress an image file to max 1200px JPEG (quality 0.82)
// so IndexedDB and JSON exports stay small. Falls back to the
// original file if decoding/canvas fails.
async function fileToCompressedDataUrl(file) {
    try {
        let bitmap = null;
        if (window.createImageBitmap) {
            bitmap = await createImageBitmap(file);
        } else {
            const dataUrl = await fileToBase64(file);
            bitmap = await new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = dataUrl;
            });
        }
        const srcW = bitmap.width, srcH = bitmap.height;
        const scale = Math.min(1, 1200 / Math.max(srcW, srcH));
        const w = Math.max(1, Math.round(srcW * scale));
        const h = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        if (bitmap.close) bitmap.close();
        return canvas.toDataURL('image/jpeg', 0.82);
    } catch (e) {
        console.warn('Image compression failed, storing original', e);
        return fileToBase64(file);
    }
}

// Convert file to base64 (fallback)
function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function parseDate(dateStr) {
    if (!dateStr) return new Date(0); // Returns Jan 1, 1970 for empty dates
    
    // Handle YYYY-MM-DD (from <input type="date">)
    if (dateStr.includes('-')) {
        const parts = dateStr.split('-');
        // Ensure we treat it as local time, not UTC, to avoid timezone shifts
        return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
    }
    
    // Handle MM/DD/YYYY (legacy format)
    if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        if (parts.length === 3) {
            return new Date(parseInt(parts[2]), parseInt(parts[0]) - 1, parseInt(parts[1]));
        }
    }
    
    // Fallback: Try native parsing (less reliable but safe fallback)
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? new Date(0) : d;
}

// --- NEW: POPULATE FILTER DROPDOWNS ---
function populateFilterDropdowns() {
    const fields = [
        { key: 'brand', id: 'filterBrand' },
        { key: 'battery', id: 'filterBattery' },
        { key: 'moduleNumber', id: 'filterModule' },
        { key: 'caseMaterial', id: 'filterMaterial' },
        { key: 'movement', id: 'filterMovement' },
        { key: 'location', id: 'filterLocation' },
        { key: 'status', id: 'filterStatus' }
    ];

    fields.forEach(field => {
        const select = document.getElementById(field.id);
        if (!select) return;
        
        const values = new Set();
        watches.forEach(w => {
            let val = w[field.key];
            if (field.key === 'status' && !val) val = 'Owned'; // old records
            if (val != null && String(val).trim() !== '') {
                values.add(String(val).trim());
            }
        });
        if (field.key === 'status') {
            ['Owned', 'Sold', 'Wishlist'].forEach(v => values.add(v));
        }

        const currentVal = select.value;
        select.innerHTML = '<option value="">All</option>';
        Array.from(values).sort().forEach(val => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = val;
            select.appendChild(opt);
        });

        if (Array.from(values).includes(currentVal)) {
            select.value = currentVal;
        } else {
            select.value = '';
            const filterKey = field.key === 'moduleNumber' ? 'module'
                : field.key === 'caseMaterial' ? 'material' : field.key;
            if (filterKey in activeFilters) activeFilters[filterKey] = '';
        }
    });
}

// --- NEW: APPLY FILTERS ---
function applyFilters() {
    let filtered = watches.filter(w => {
        if (activeFilters.brand && w.brand !== activeFilters.brand) return false;
        if (activeFilters.battery && w.battery !== activeFilters.battery) return false;
        if (activeFilters.module && w.moduleNumber !== activeFilters.module) return false;
        if (activeFilters.material && w.caseMaterial !== activeFilters.material) return false;
        if (activeFilters.movement && w.movement !== activeFilters.movement) return false;
        if (activeFilters.location && w.location !== activeFilters.location) return false;
        if (activeFilters.status && (w.status || 'Owned') !== activeFilters.status) return false;
        if (searchQuery) {
            const haystack = [w.brand, w.modelName, w.moduleNumber, w.serialNumber,
                w.description, w.seller, w.location, w.movement, w.battery, w.status]
                .filter(Boolean).join(' ').toLowerCase();
            if (!haystack.includes(searchQuery)) return false;
        }
        return true;
    });
    return filtered;
}

// --- MODIFIED: SORT WATCHES (Now accepts a list) ---
function sortWatches(listToSort) {
    const list = [...listToSort];
    list.sort((a, b) => {
        let valA, valB;
        let result = 0;
        
        if (sortField === 'brandModel') {
            const brandA = (a.brand || '').toLowerCase();
            const brandB = (b.brand || '').toLowerCase();
            if (brandA < brandB) result = -1;
            else if (brandA > brandB) result = 1;
            else {
                const modelA = (a.modelName || '').toLowerCase();
                const modelB = (b.modelName || '').toLowerCase();
                if (modelA < modelB) result = -1;
                else if (modelA > modelB) result = 1;
                else result = 0;
            }
        } 
        else if (sortField === 'finalPriceHKD') {
            const parsePrice = (p) => {
                if (!p) return 0;
                return parseFloat(p.toString().replace(/[^0-9.-]+/g, "")) || 0;
            };
            valA = parsePrice(a.finalPriceHKD);
            valB = parsePrice(b.finalPriceHKD);
            if (valA < valB) result = -1;
            else if (valA > valB) result = 1;
            else result = 0;
        } 
        else if (sortField === 'purchasedDate') {
            const dateA = parseDate(a.purchasedDate);
            const dateB = parseDate(b.purchasedDate);
            valA = dateA.getTime(); 
            valB = dateB.getTime();
            if (valA < valB) result = -1;
            else if (valA > valB) result = 1;
            else result = 0;
        } 
        else if (sortField === 'year') {
            valA = parseInt(a.year) || 0;
            valB = parseInt(b.year) || 0;
            if (valA < valB) result = -1;
            else if (valA > valB) result = 1;
            else result = 0;
        } 
        else {
            const dateA = parseDate(a.savedDate);
            const dateB = parseDate(b.savedDate);
            valA = dateA.getTime();
            valB = dateB.getTime();
            if (valA < valB) result = -1;
            else if (valA > valB) result = 1;
            else result = 0;
        }
        return sortOrder === 'asc' ? result : -result;
    });
    return list;
}

// DOM Elements
const watchGrid = document.getElementById('watchGrid');
const emptyState = document.getElementById('emptyState');
const statsBar = document.getElementById('statsBar');
const watchCount = document.getElementById('watchCount');
const filterActiveCount = document.getElementById('filterActiveCount');
const noResultsState = document.getElementById('noResultsState');
const addWatchBtn = document.getElementById('addWatchBtn');
const emptyAddBtn = document.getElementById('emptyAddBtn');
const watchModal = document.getElementById('watchModal');
const detailModal = document.getElementById('detailModal');
const watchForm = document.getElementById('watchForm');
const imagePreview = document.getElementById('imagePreview');
const imagesInput = document.getElementById('images');
const sortFieldSelect = document.getElementById('sortField');
const sortOrderBtn = document.getElementById('sortOrderBtn');

// Initialize App
async function init() {
    try {
        await initDB();
        await loadWatches();
        
        // ✅ FIX: Migration code MOVED INSIDE init()
        const conditionMap = {
            'New': 'Brand New',
            'Like New': 'NOS',
            'Excellent': 'Used-Excellent',
            'Very Good': 'Used-Very Good',
            'Good': 'Used-Good',
            'Pre-owned': 'Used-Fair' 
        };
        
        let needsUpdate = false;
        for (let watch of watches) {
            if (conditionMap[watch.condition]) {
                watch.condition = conditionMap[watch.condition];
                needsUpdate = true;
            }
        }
        
        if (needsUpdate) {
            const transaction = db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            for (let watch of watches) {
                store.put(watch);
            }
            console.log('Condition values migrated');
            // Reload to ensure UI has updated data
            await loadWatches(); 
        }
        // ---------------------------------------------

        refreshView(); 
        setupEventListeners();

        const sortSelect = document.getElementById('sortField');
        if (sortSelect) {
            sortSelect.value = sortField; 
        }
        
        console.log('App initialized successfully'); // Debug log
    } catch (error) {
        console.error('Init error:', error);
        alert('Error starting app: ' + error.message);
    }
}

// NEW: Unified Refresh Function
function refreshView() {
    populateFilterDropdowns();
    const filteredList = applyFilters();
    sortedWatches = sortWatches(filteredList);
    render();
    updateFilterUI();
}

// NEW: Update Filter UI State
function updateFilterUI() {
    const hasFilters = Object.values(activeFilters).some(v => v !== '') || searchQuery !== '';
    const clearBtn = document.getElementById('clearFiltersBtn');
    if (clearBtn) clearBtn.style.display = hasFilters ? 'block' : 'none';
}

// MODIFIED: Render Function
function render() {
    if (sortedWatches.length === 0) {
        watchGrid.style.display = 'none';
        statsBar.style.display = 'none';
        
        if (watches.length === 0) {
            emptyState.style.display = 'block';
            noResultsState.style.display = 'none';
        } else {
            emptyState.style.display = 'none';
            noResultsState.style.display = 'block';
        }
    } else {
        watchGrid.style.display = 'grid';
        emptyState.style.display = 'none';
        noResultsState.style.display = 'none';
        statsBar.style.display = 'block';
        
        const total = watches.length;
        const shown = sortedWatches.length;
        watchCount.textContent = shown + ' watch' + (shown !== 1 ? 'es' : '');
        
        if (shown < total) {
            filterActiveCount.style.display = 'inline';
            filterActiveCount.textContent = `(of ${total})`;
        } else {
            filterActiveCount.style.display = 'none';
        }

        const totalHKD = sortedWatches.reduce((sum, w) => sum + parseMoney(w.finalPriceHKD), 0);
        const formattedTotal = totalHKD > 0
            ? 'HK$ ' + totalHKD.toLocaleString(undefined, {maximumFractionDigits: 0})
            : '';
        const summaryEl = document.getElementById('statsSummaryValue');
        if (summaryEl) {
            summaryEl.textContent = formattedTotal ? ' · ' + formattedTotal : '';
        }
        const totalEl = document.getElementById('totalValue');
        if (totalEl) {
            totalEl.textContent = formattedTotal ? 'Total value: ' + formattedTotal : '';
        }
        const byBrand = {};
        sortedWatches.forEach(w => {
            const b = w.brand || 'Unknown';
            if (!byBrand[b]) byBrand[b] = { count: 0, value: 0 };
            byBrand[b].count += 1;
            byBrand[b].value += parseMoney(w.finalPriceHKD);
        });
        const brandEl = document.getElementById('brandCounts');
        if (brandEl) {
            brandEl.innerHTML = Object.entries(byBrand)
                .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
                .map(([brand, s]) =>
                    '<div class="stats-brand-row">' +
                    '<span class="stats-brand-name">' + escapeHtml(brand) + ' × ' + s.count + ' —</span>' +
                    '<span class="stats-brand-value">' +
                    (s.value > 0 ? 'HK$ ' + s.value.toLocaleString(undefined, {maximumFractionDigits: 0}) : '—') +
                    '</span></div>').join('');
        }
    }

    watchGrid.innerHTML = sortedWatches.map(watch => {
        const rawImg = watch.images && watch.images.length > 0 ? String(watch.images[0]) : '';
        const imgUrl = (rawImg.startsWith('data:image/') || safeHttpUrl(rawImg)) ? rawImg : PLACEHOLDER_IMG;
        const brand = watch.brand || 'Unknown';
        const model = watch.modelName || 'Unknown';
        const status = watch.status || 'Owned';
        const badge = status !== 'Owned' ? `<span class="card-status">${escapeHtml(status)}</span>` : '';
        return `
            <div class="card" data-id="${escapeHtml(watch.id)}">
                <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(brand + ' ' + model)}" loading="lazy">
                <div class="card-info">
                    <div class="card-brand">${escapeHtml(brand)}</div>
                    <div class="card-model">${escapeHtml(model)}</div>
                    ${badge}
                </div>
            </div>
        `;
    }).join('');

    document.querySelectorAll('.card').forEach(card => {
        card.addEventListener('click', () => {
            const id = parseInt(card.getAttribute('data-id'));
            openDetail(id);
        });
    });
}

// Setup event listeners
function setupEventListeners() {
    const statsToggle = document.getElementById('statsToggle');
    const statsDetails = document.getElementById('statsDetails');
    const statsChevron = document.getElementById('statsChevron');
    if (statsToggle && statsDetails) {
        statsToggle.addEventListener('click', () => {
            const expanded = statsToggle.getAttribute('aria-expanded') === 'true';
            statsToggle.setAttribute('aria-expanded', String(!expanded));
            statsDetails.hidden = expanded;
            if (statsChevron) statsChevron.textContent = expanded ? '▾' : '▴';
        });
    }

    addWatchBtn.addEventListener('click', () => openAddModal());
    emptyAddBtn.addEventListener('click', () => openAddModal());
    document.getElementById('closeModal').addEventListener('click', closeAddModal);
    document.getElementById('cancelBtn').addEventListener('click', closeAddModal);
    document.getElementById('closeDetail').addEventListener('click', closeDetailModal);
    document.getElementById('editWatchBtn').addEventListener('click', editCurrentWatch);
    document.getElementById('deleteWatchBtn').addEventListener('click', deleteCurrentWatch);
    document.getElementById('galleryPrev').addEventListener('click', prevImage);
    document.getElementById('galleryNext').addEventListener('click', nextImage);

    watchForm.addEventListener('submit', handleFormSubmit);
    imagesInput.addEventListener('change', handleImageSelect);

    sortFieldSelect.addEventListener('change', function() {
        sortField = this.value;
        refreshView();
    });

    sortOrderBtn.addEventListener('click', function() {
        sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
        this.textContent = sortOrder === 'asc' ? '↑' : '↓';
        refreshView();
    });

    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', function() {
            searchQuery = this.value.trim().toLowerCase();
            refreshView();
        });
    }

    // Filter Modal Events
    const openFilterBtn = document.getElementById('openFilterBtn');
    const closeFilterBtn = document.getElementById('closeFilterBtn');
    const applyFiltersBtn = document.getElementById('applyFiltersBtn');
    const resetFiltersBtn = document.getElementById('resetFiltersBtn');
    const clearFiltersBtn = document.getElementById('clearFiltersBtn');
    const clearFiltersFromEmpty = document.getElementById('clearFiltersFromEmpty');

    if (clearFiltersFromEmpty) clearFiltersFromEmpty.addEventListener('click', resetFilters);

    if (openFilterBtn) {
        openFilterBtn.addEventListener('click', () => {
            document.getElementById('filterBrand').value = activeFilters.brand || '';
            document.getElementById('filterBattery').value = activeFilters.battery || '';
            document.getElementById('filterModule').value = activeFilters.module || '';
            document.getElementById('filterMaterial').value = activeFilters.material || '';
            document.getElementById('filterMovement').value = activeFilters.movement || '';
            document.getElementById('filterLocation').value = activeFilters.location || '';
            document.getElementById('filterStatus').value = activeFilters.status || '';
            filterModal.classList.add('active');
        });
    }
    if (closeFilterBtn) {
        closeFilterBtn.addEventListener('click', () => filterModal.classList.remove('active'));
    }
    if (applyFiltersBtn) {
        applyFiltersBtn.addEventListener('click', () => {
            activeFilters.brand = document.getElementById('filterBrand').value;
            activeFilters.battery = document.getElementById('filterBattery').value;
            activeFilters.module = document.getElementById('filterModule').value;
            activeFilters.material = document.getElementById('filterMaterial').value;
            activeFilters.movement = document.getElementById('filterMovement').value;
            activeFilters.location = document.getElementById('filterLocation').value;
            activeFilters.status = document.getElementById('filterStatus').value;
            filterModal.classList.remove('active');
            refreshView();
        });
    }
    if (resetFiltersBtn) {
        resetFiltersBtn.addEventListener('click', resetFilters);
    }
    if (clearFiltersBtn) {
        clearFiltersBtn.addEventListener('click', resetFilters);
    }
    if (filterModal) {
        filterModal.addEventListener('click', (e) => {
            if (e.target === filterModal) filterModal.classList.remove('active');
        });
    }

    // NEW: Reset Filters Function (Add this helper function inside setupEventListeners or globally)
    function resetFilters() {
        activeFilters = { brand: '', battery: '', module: '', material: '', movement: '', location: '', status: '' };
        searchQuery = '';
        const si = document.getElementById('searchInput');
        if (si) si.value = '';
        filterModal.classList.remove('active');
        refreshView();
    }

    // Brand other input toggle
    document.getElementById('brand').addEventListener('change', function() {
        const otherInput = document.getElementById('brandOther');
        if (this.value === 'Others (Specify)') {
            otherInput.classList.remove('hidden');
            otherInput.required = true;
        } else {
            otherInput.classList.add('hidden');
            otherInput.required = false;
            otherInput.value = '';
        }
    });

    // Currency other input toggle
    document.getElementById('currency').addEventListener('change', function() {
        document.getElementById('currencyOther').classList.toggle('hidden', this.value !== 'other');
        calculateFinalPrice(); // Trigger calculation on currency change
    });

    // Trigger calculation on price / shipping / custom currency input
    document.getElementById('price').addEventListener('input', calculateFinalPrice);
    document.getElementById('shippingFees').addEventListener('input', calculateFinalPrice);
    document.getElementById('currencyOther').addEventListener('input', calculateFinalPrice);

    // Case Material other input toggle
    // Case Material other input toggle
    document.getElementById('caseMaterial').addEventListener('change', function() {
        const otherInput = document.getElementById('caseMaterialOther');
        if (this.value === 'Other (Specify)') {
            otherInput.classList.remove('hidden');
            otherInput.required = true;
        } else {
            otherInput.classList.add('hidden');
            otherInput.required = false;
            otherInput.value = '';
        }
    });

    // Battery other input toggle
    document.getElementById('battery').addEventListener('change', function() {
        document.getElementById('batteryOther').classList.toggle('hidden', this.value !== 'Other');
    });

    // Movement other input toggle
    document.getElementById('movement').addEventListener('change', function() {
        const otherInput = document.getElementById('movementOther');
        if (this.value === 'Others (Specify)') {
            otherInput.classList.remove('hidden');
            otherInput.required = true;
        } else {
            otherInput.classList.add('hidden');
            otherInput.required = false;
            otherInput.value = '';
        }
    });

    // Close modal on outside click
    watchModal.addEventListener('click', (e) => {
        if (e.target === watchModal) closeAddModal();
    });
    detailModal.addEventListener('click', (e) => {
        if (e.target === detailModal) closeDetailModal();
    });
    // Sync modal
    const syncMenuBtn = document.getElementById('syncMenuBtn');
    const syncModal = document.getElementById('syncModal');
    const closeSyncModal = document.getElementById('closeSyncModal');
    const exportPWADataBtn = document.getElementById('exportPWADataBtn');
    const importPWAFile = document.getElementById('importPWAFile');
    
    if (syncMenuBtn) {
        syncMenuBtn.addEventListener('click', () => {
            updateLastExportInfo();
            syncModal.classList.add('active');
        });
    }
    if (closeSyncModal) {
        closeSyncModal.addEventListener('click', () => syncModal.classList.remove('active'));
    }
    if (exportPWADataBtn) {
        exportPWADataBtn.addEventListener('click', exportPWAData);
    }
    if (importPWAFile) {
        importPWAFile.addEventListener('change', (e) => {
            const file = e.target.files[0];
            e.target.value = ''; // allow re-importing the same file
            if (file) importPWAData(file);
        });
    }
    
    // Close sync modal on outside click
    if (syncModal) {
        syncModal.addEventListener('click', (e) => {
            if (e.target === syncModal) syncModal.classList.remove('active');
        });
    }
}

// Image handling
let selectedImages = [];

async function handleImageSelect(e) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    // Process new files
    for (let i = 0; i < files.length; i++) {
        const base64 = await fileToCompressedDataUrl(files[i]);
        // Only add if not already in the list (prevents accidental double selection)
        if (!selectedImages.includes(base64)) {
            selectedImages.push(base64);
        }
    }
    
    // Re-render the full preview (Existing + New)
    renderImagePreview();
    
    // Reset input so same file can be selected again if needed
    e.target.value = ''; 
}

// NEW HELPER FUNCTION: Render Preview with Reorder Logic
function renderImagePreview() {
    imagePreview.innerHTML = '';
    
    selectedImages.forEach((imgSrc, index) => {
        const container = document.createElement('div');
        container.style.position = 'relative';
        container.style.display = 'inline-block';
        
        const img = document.createElement('img');
        img.src = imgSrc;
        img.style.cursor = 'pointer';
        img.title = 'Click to move to front';
        
        // Click to move this image to the first position
        img.addEventListener('click', () => {
            if (index === 0) return; // Already first
            const moved = selectedImages.splice(index, 1)[0];
            selectedImages.unshift(moved);
            renderImagePreview();
        });

        // Add a small number badge
        const badge = document.createElement('span');
        badge.textContent = index + 1;
        badge.style.position = 'absolute';
        badge.style.top = '2px';
        badge.style.left = '2px';
        badge.style.background = 'rgba(0,0,0,0.7)';
        badge.style.color = 'white';
        badge.style.fontSize = '10px';
        badge.style.padding = '2px 6px';
        badge.style.borderRadius = '10px';
        badge.style.pointerEvents = 'none';

        const deleteBtn = document.createElement('button');
        deleteBtn.textContent = '×';
        deleteBtn.style.position = 'absolute';
        deleteBtn.style.top = '2px';
        deleteBtn.style.right = '2px';
        deleteBtn.style.background = '#F21E4A';
        deleteBtn.style.color = 'white';
        deleteBtn.style.border = 'none';
        deleteBtn.style.borderRadius = '50%';
        deleteBtn.style.width = '20px';
        deleteBtn.style.height = '20px';
        deleteBtn.style.cursor = 'pointer';
        deleteBtn.style.fontSize = '14px';
        deleteBtn.style.lineHeight = '1';
        
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation(); // Prevent triggering the move click
            selectedImages.splice(index, 1);
            renderImagePreview();
        });

        container.appendChild(img);
        container.appendChild(badge);
        container.appendChild(deleteBtn);
        imagePreview.appendChild(container);
    });
}

// Open Add Modal
function openAddModal() {
    editingWatchId = null;
    document.getElementById('modalTitle').textContent = 'Add Watch';
    watchForm.reset();
    
    // Reset for new watch
    selectedImages = []; 
    imagePreview.innerHTML = '';
    
    watchModal.classList.add('active');
}

// Close Add Modal
function closeAddModal() {
    watchModal.classList.remove('active');
    watchForm.reset();
    selectedImages = [];
    imagePreview.innerHTML = '';
    editingWatchId = null;
}

// Handle form submit
async function handleFormSubmit(e) {
    e.preventDefault();

    let brandValue = document.getElementById('brand').value;
    if (brandValue === 'Others (Specify)') {
        brandValue = document.getElementById('brandOther').value;
    }

    let currencyValue = document.getElementById('currency').value;
    if (currencyValue === 'other') {
        currencyValue = document.getElementById('currencyOther').value;
    }

    let caseMaterialValue = document.getElementById('caseMaterial').value;
    // Check for the exact string "Other (Specify)"
    if (caseMaterialValue === 'Other (Specify)') {
        caseMaterialValue = document.getElementById('caseMaterialOther').value;
    }

    let batteryValue = document.getElementById('battery').value;
    if (batteryValue === 'Other') {
        batteryValue = document.getElementById('batteryOther').value;
    }

    // Add Movement Logic
    let movementValue = document.getElementById('movement').value;
    if (movementValue === 'Others (Specify)') {
        movementValue = document.getElementById('movementOther').value;
    }
    
    const watch = {
        brand: brandValue,
        modelName: document.getElementById('modelName').value,
        moduleNumber: document.getElementById('moduleNumber').value,
        price: document.getElementById('price').value,
        currency: currencyValue,
        finalPriceHKD: document.getElementById('finalPriceHKD').value,
        caseSize: document.getElementById('caseSize').value,
        year: document.getElementById('year').value,
        caseMaterial: caseMaterialValue,
        movement: movementValue, // Use the variable instead of direct access
        condition: document.getElementById('condition').value,
        boxPapers: document.getElementById('boxPapers').value,
        battery: batteryValue,
        seller: document.getElementById('seller').value,
        location: document.getElementById('location').value,
        url: document.getElementById('url').value,
        description: document.getElementById('description').value,
        purchasedDate: document.getElementById('purchasedDate').value,
        status: document.getElementById('status').value || 'Owned',
        serialNumber: document.getElementById('serialNumber').value.trim(),
        shippingFees: document.getElementById('shippingFees').value,
        lugWidth: document.getElementById('lugWidth').value.trim(),
        strap: document.getElementById('strap').value.trim(),
        serviceDate: document.getElementById('serviceDate').value,
        images: selectedImages
    };

    if (editingWatchId) {
        watch.id = editingWatchId;
        const existing = watches.find(w => w.id === editingWatchId);
        if (existing && existing.savedDate) watch.savedDate = existing.savedDate;
        // selectedImages ALREADY contains existing + new images because of step 3 & 1
        // We just save the current state of selectedImages
        if (selectedImages.length > 0) {
            watch.images = selectedImages;
        } else {
            // If user deleted all images, save empty array
            watch.images = [];
        }
    }

    try {
        await saveWatch(watch);
        await loadWatches();
        refreshView();
        closeAddModal();
    } catch (error) {
        console.error('Save error:', error);
        alert('Error saving watch');
    }
}

// Open Detail Modal
async function openDetail(id) {
    currentWatchId = id;
    const watch = await getWatch(id);
    
    if (!watch) return;

    document.getElementById('detailTitle').textContent = (watch.brand || '') + ' ' + (watch.modelName || '');

    currentImages = watch.images || [];
    currentImageIndex = 0;

    const gallery = document.getElementById('detailGallery');
    if (currentImages.length > 0) {
        gallery.style.display = 'block';
        updateGallery();
    } else {
        gallery.style.display = 'none';
    }

    const fields = [
        { label: 'Brand', value: watch.brand },
        { label: 'Model', value: watch.modelName },
        { label: 'Module', value: watch.moduleNumber },
        { label: 'Price', value: (watch.currency || '') + ' ' + (watch.price || '') },
        { label: 'Final Price (HKD)', value: watch.finalPriceHKD ? `HK$ ${watch.finalPriceHKD}` : '-' }, // Added
        { label: 'Case Size', value: watch.caseSize },
        { label: 'Material', value: watch.caseMaterial },
        { label: 'Movement', value: watch.movement },
        { label: 'Condition', value: watch.condition },
        { label: 'Release Year', value: watch.year },
        { label: 'Box & Papers', value: watch.boxPapers },
        { label: 'Battery', value: watch.battery },
        { label: 'Seller', value: watch.seller },
        { label: 'Location', value: watch.location },
        { label: 'URL', value: watch.url, full: true },
        { label: 'Description', value: watch.description, full: true, long: true },
        { label: 'Status', value: watch.status || 'Owned' },
        { label: 'Serial Number', value: watch.serialNumber },
        { label: 'Shipping / Fees', value: watch.shippingFees ? ((watch.currency || '') + ' ' + watch.shippingFees) : '' },
        { label: 'Strap / Lug Width', value: watch.lugWidth },
        { label: 'Strap', value: watch.strap },
        { label: 'Battery / Service Date', value: watch.serviceDate },
        { label: 'Purchased', value: watch.purchasedDate },
        { label: 'Saved Date', value: watch.savedDate }
    ];

    const grid = document.getElementById('detailGrid');
    grid.innerHTML = fields.map(f => {
        if (!f.value || String(f.value).trim() === '') return '';
        const fullClass = f.full ? ' detail-full' : '';
        const longClass = f.long ? ' long' : '';
        let valueHtml = escapeHtml(f.value);
        if (f.label === 'URL') {
            const href = safeHttpUrl(f.value);
            if (href) valueHtml = '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(f.value) + '</a>';
        }
        return `
            <div class="detail-row${fullClass}">
                <div class="detail-label">${escapeHtml(f.label)}</div>
                <div class="detail-value${longClass}">${valueHtml}</div>
            </div>
        `;
    }).join('');

    detailModal.classList.add('active');
}

// Close Detail Modal
function closeDetailModal() {
    detailModal.classList.remove('active');
    currentWatchId = null;
}

// Update gallery
function updateGallery() {
    if (currentImages.length === 0) return;

    document.getElementById('galleryMain').src = currentImages[currentImageIndex];
    document.getElementById('imageCount').textContent = 
        'Image ' + (currentImageIndex + 1) + ' of ' + currentImages.length;

    const thumbs = document.getElementById('galleryThumbnails');
    thumbs.innerHTML = currentImages.map((img, i) =>
        '<img src="' + escapeHtml(img) + '" alt="" loading="lazy" class="' + (i === currentImageIndex ? 'active' : '') + '" data-index="' + i + '">'
    ).join('');

    thumbs.querySelectorAll('img').forEach(thumb => {
        thumb.addEventListener('click', () => {
            currentImageIndex = parseInt(thumb.getAttribute('data-index'));
            updateGallery();
        });
    });

    const showNav = currentImages.length > 1;
    document.getElementById('galleryPrev').style.display = showNav ? 'block' : 'none';
    document.getElementById('galleryNext').style.display = showNav ? 'block' : 'none';
}

function prevImage() {
    if (currentImages.length > 1) {
        currentImageIndex = (currentImageIndex - 1 + currentImages.length) % currentImages.length;
        updateGallery();
    }
}

function nextImage() {
    if (currentImages.length > 1) {
        currentImageIndex = (currentImageIndex + 1) % currentImages.length;
        updateGallery();
    }
}

// Edit current watch
function editCurrentWatch() {
    if (!currentWatchId) return;
    
    const watch = watches.find(w => w.id === currentWatchId);
    if (!watch) return;

    editingWatchId = currentWatchId;
    closeDetailModal();

    document.getElementById('modalTitle').textContent = 'Edit Watch';
    
    // Set brand
    const brandSelect = document.getElementById('brand');
    const brandOtherInput = document.getElementById('brandOther');
    const knownBrands = ['G-Shock', 'Casio', 'Seiko', 'Alba', 'Citizen', 'Armitron', 'Others (Specify)'];
    
    if (knownBrands.includes(watch.brand)) {
        // If it's a known brand (including the literal string "Others (Specify)")
        brandSelect.value = watch.brand;
        if (watch.brand === 'Others (Specify)') {
            // Edge case: if they literally saved it as "Others (Specify)" without custom text
            brandOtherInput.classList.remove('hidden');
            brandOtherInput.required = true;
        } else {
            brandOtherInput.classList.add('hidden');
            brandOtherInput.required = false;
            brandOtherInput.value = '';
        }
    } else {
        // It's a custom brand not in the list
        brandSelect.value = 'Others (Specify)';
        brandOtherInput.value = watch.brand || '';
        brandOtherInput.classList.remove('hidden');
        brandOtherInput.required = true;
    }

    document.getElementById('modelName').value = watch.modelName || '';
    document.getElementById('moduleNumber').value = watch.moduleNumber || '';
    document.getElementById('price').value = watch.price || '';
    document.getElementById('finalPriceHKD').value = watch.finalPriceHKD || '';
    
    // Set currency
    const currencySelect = document.getElementById('currency');
    const knownCurrencies = ['HKD', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD'];
    if (knownCurrencies.includes(watch.currency)) {
        currencySelect.value = watch.currency;
        document.getElementById('currencyOther').classList.add('hidden');
    } else {
        currencySelect.value = 'other';
        document.getElementById('currencyOther').classList.remove('hidden');
        document.getElementById('currencyOther').value = watch.currency || '';
    }

    document.getElementById('caseSize').value = watch.caseSize || '';
    document.getElementById('year').value = watch.year || '';

    // Set case material
    const materialSelect = document.getElementById('caseMaterial');
    // Updated list to match new options
    const knownMaterials = ['Resin', 'Stainless Steel', 'Silver Plated', 'Gold Plated', 'Plastic', 'Carbon Fiber', 'Other (Specify)'];
    
    if (knownMaterials.includes(watch.caseMaterial)) {
        materialSelect.value = watch.caseMaterial;
        // If explicitly "Other (Specify)", show the input
        if (watch.caseMaterial === 'Other (Specify)') {
             document.getElementById('caseMaterialOther').classList.remove('hidden');
             document.getElementById('caseMaterialOther').required = true;
        } else {
             document.getElementById('caseMaterialOther').classList.add('hidden');
             document.getElementById('caseMaterialOther').required = false;
             document.getElementById('caseMaterialOther').value = '';
        }
    } else {
        // Custom value not in list -> Select "Other (Specify)" and fill input
        materialSelect.value = 'Other (Specify)';
        document.getElementById('caseMaterialOther').classList.remove('hidden');
        document.getElementById('caseMaterialOther').value = watch.caseMaterial || '';
        document.getElementById('caseMaterialOther').required = true;
    }

    // Handle Movement Logic
    const movementSelect = document.getElementById('movement');
    const movementOtherInput = document.getElementById('movementOther');
    const standardMovements = ['Quartz', 'Solar', 'Kinetic', 'Others (Specify)', ''];
    
    if (watch.movement && !standardMovements.includes(watch.movement)) {
        // It's a custom value
        movementSelect.value = 'Others (Specify)';
        movementOtherInput.value = watch.movement;
        movementOtherInput.classList.remove('hidden');
        movementOtherInput.required = true;
    } else {
        // It's a standard value
        movementSelect.value = watch.movement || '';
        movementOtherInput.classList.add('hidden');
        movementOtherInput.value = '';
        movementOtherInput.required = false;
        
        // Edge case: if saved literally as "Others (Specify)" without text
        if (watch.movement === 'Others (Specify)') {
            movementOtherInput.classList.remove('hidden');
            movementOtherInput.required = true;
        }
    }
    document.getElementById('condition').value = watch.condition || '';
    document.getElementById('boxPapers').value = watch.boxPapers || '';

    // Set battery
    const batterySelect = document.getElementById('battery');
    const knownBatteries = ['CR1616', 'CR1620', 'CR2016', 'CR2025', 'CR2032', 'CR2430', 'CR2450', 'CTL1616F', 'SR621SW', 'SR626SW', 'SR920SW', 'SR927W', 'SR936SW', 'Unknown'];
    if (knownBatteries.includes(watch.battery)) {
        batterySelect.value = watch.battery;
        document.getElementById('batteryOther').classList.add('hidden');
    } else {
        batterySelect.value = 'Other';
        document.getElementById('batteryOther').classList.remove('hidden');
        document.getElementById('batteryOther').value = watch.battery || '';
    }

    document.getElementById('seller').value = watch.seller || '';
    document.getElementById('location').value = watch.location || '';
    document.getElementById('url').value = watch.url || '';
    document.getElementById('description').value = watch.description || '';
    document.getElementById('purchasedDate').value = watch.purchasedDate || '';
    document.getElementById('status').value = watch.status || 'Owned';
    document.getElementById('serialNumber').value = watch.serialNumber || '';
    document.getElementById('shippingFees').value = watch.shippingFees || '';
    document.getElementById('lugWidth').value = watch.lugWidth || '';
    document.getElementById('strap').value = watch.strap || '';
    document.getElementById('serviceDate').value = watch.serviceDate || '';

    // FIX: Load existing images into the working array
    selectedImages = watch.images ? [...watch.images] : [];
    
    // Render them so the user sees them
    renderImagePreview();
    
    watchModal.classList.add('active');
}

// Delete current watch (with 10-second Undo)
async function deleteCurrentWatch() {
    if (!currentWatchId) return;

    if (confirm('Delete this watch?')) {
        try {
            const deleted = await getWatch(currentWatchId);
            await deleteWatch(currentWatchId);
            await loadWatches();
            refreshView();
            closeDetailModal();
            if (deleted) showUndoToast(deleted);
        } catch (error) {
            console.error('Delete error:', error);
            alert('Error deleting watch');
        }
    }
}

function showUndoToast(deletedWatch) {
    lastDeletedWatch = deletedWatch;
    const toast = document.getElementById('toast');
    const toastText = document.getElementById('toastText');
    const undoBtn = document.getElementById('toastUndoBtn');
    if (!toast || !toastText || !undoBtn) return;
    toastText.textContent = 'Deleted ' + ((deletedWatch.brand || '') + ' ' + (deletedWatch.modelName || '')).trim();
    toast.style.display = 'flex';
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
        toast.style.display = 'none';
        lastDeletedWatch = null;
    }, 10000);
    undoBtn.onclick = async () => {
        if (!lastDeletedWatch) return;
        const restore = lastDeletedWatch;
        lastDeletedWatch = null;
        if (undoTimer) clearTimeout(undoTimer);
        toast.style.display = 'none';
        try {
            await saveWatch(restore); // same id -> put() restores it
            await loadWatches();
            refreshView();
        } catch (error) {
            console.error('Undo delete error:', error);
            alert('Could not restore watch');
        }
    };
}

// Last-export tracking (localStorage; reminder after 30 days / never)
function updateLastExportInfo() {
    const el = document.getElementById('lastExportInfo');
    if (!el) return;
    const raw = localStorage.getItem('klWatchLastExportAt');
    if (!raw) {
        el.textContent = '⚠️ Never exported from this device — export a backup to keep your collection safe.';
        return;
    }
    const when = new Date(raw);
    const days = Math.floor((Date.now() - when.getTime()) / 86400000);
    el.textContent = 'Last export: ' + when.toLocaleDateString() +
        (days > 30 ? ' ⚠️ Over 30 days ago — time for a fresh backup.' : '');
}

// EXPORT DATA
// iOS standalone PWAs ignore a.click() downloads, so offer the file via
// the share sheet first ("Save to Files"), then fall back to a normal
// download, then to opening the blob URL. The last-export date is only
// recorded once one of those actually succeeds — cancelling the share
// sheet does not count as an export.
async function exportPWAData() {
    if (watches.length === 0) {
        alert('No watches to export!');
        return;
    }

    const exportData = {
        version: '2026.12.31.1',
        exportDate: new Date().toISOString(),
        platform: 'PWA-iOS',
        watches: watches
    };

    const filename = `watch-backup-pwa-${new Date().toISOString().split('T')[0]}.json`;
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });

    const markExported = (how) => {
        localStorage.setItem('klWatchLastExportAt', new Date().toISOString());
        updateLastExportInfo();
        alert(`Exported ${watches.length} watches (${how})!`);
    };

    // 1) Share sheet (iPhone/iPad PWA: Save to Files, AirDrop, Mail…)
    try {
        const file = new File([blob], filename, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: filename });
            markExported('shared');
            return;
        }
    } catch (error) {
        if (error && error.name === 'AbortError') {
            // User cancelled the share sheet — not an export.
            return;
        }
        console.warn('Share export failed, falling back to download', error);
    }

    // 2) Normal download (desktop / Android browsers)
    try {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Give the browser a moment to start the download before revoking.
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        markExported('downloaded');
        return;
    } catch (error) {
        console.warn('Download export failed, opening blob URL', error);
    }

    // 3) Last resort: open the JSON so it can be saved manually.
    try {
        const url = URL.createObjectURL(blob);
        const opened = window.open(url, '_blank');
        if (!opened) throw new Error('Popup blocked');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        markExported('opened — save the page as ' + filename);
    } catch (error) {
        console.error('Export failed:', error);
        alert('Export failed on this device. Try opening the page in Safari/Chrome and exporting there.');
    }
}

// IMPORT DATA
async function importPWAData(file) {
    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const importData = JSON.parse(e.target.result);
            
            if (!importData.watches || !Array.isArray(importData.watches)) {
                throw new Error('Invalid file format');
            }
            
            const importedWatches = importData.watches;
            let added = 0;
            let updated = 0;
            let skipped = 0;

            // Merge mode (Sync modal toggle, default off): a matching
            // existing watch is updated with the imported values instead
            // of being skipped as a duplicate.
            const mergeToggle = document.getElementById('importMergeToggle');
            const mergeMode = !!(mergeToggle && mergeToggle.checked);

            const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
            const findMatch = (candidate, pool) => pool.find(w => {
                // Same serial number = same watch.
                if (norm(candidate.serialNumber) && norm(candidate.serialNumber) === norm(w.serialNumber)) return true;
                // Brand + model + module all present and equal = same watch.
                // A blank module alone never makes two watches match.
                return norm(candidate.brand) && norm(candidate.modelName) && norm(candidate.moduleNumber) &&
                    norm(candidate.brand) === norm(w.brand) &&
                    norm(candidate.modelName) === norm(w.modelName) &&
                    norm(candidate.moduleNumber) === norm(w.moduleNumber);
            });

            for (const imported of importedWatches) {
                if (!imported || typeof imported !== 'object') { skipped++; continue; }
                const watch = Object.assign({}, imported);
                delete watch.id; // never overwrite an existing record by id
                if (!Array.isArray(watch.images)) watch.images = [];
                const existing = findMatch(watch, watches);
                if (existing && mergeMode) {
                    // Update in place, keeping the existing record's id.
                    // Only non-empty imported values overwrite, so a
                    // partial file (e.g. dimensions only) cannot wipe
                    // fields it does not carry; images are replaced
                    // only when the import actually has images.
                    const merged = Object.assign({}, existing);
                    Object.keys(watch).forEach((key) => {
                        const value = watch[key];
                        if (key === 'images') {
                            if (Array.isArray(value) && value.length > 0) merged.images = value;
                        } else if (value !== '' && value !== null && value !== undefined) {
                            merged[key] = value;
                        }
                    });
                    merged.id = existing.id;
                    await saveWatch(merged);
                    Object.assign(existing, merged); // keep pool current for later rows
                    updated++;
                } else if (existing) {
                    skipped++;
                } else {
                    if (!watch.status) watch.status = 'Owned';
                    const newId = await saveWatch(watch);
                    watch.id = newId;
                    watches.push(watch); // dedupe within the import file too
                    added++;
                }
            }

            await loadWatches();
            refreshView();

            alert(mergeMode
                ? `Import complete: ${added} added, ${updated} updated, ${skipped} skipped.`
                : `Imported ${added} new watches! (Skipped ${skipped} duplicates)`);
        } catch (error) {
            alert('Import failed: ' + error.message);
        }
    };
    reader.readAsText(file);
}

// Register service worker (relative path: works on GitHub Pages sub-path)
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js')
            .catch((err) => console.warn('Service worker registration failed', err));
    });
}

// Ask the browser to keep this app's storage (best effort; does not
// protect against deleting the home-screen icon — export backups too)
if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
}

// Start the app
init();
